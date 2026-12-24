"""Build YAVR apps with Xcode and use them on a simulated iPhone or iPad. Needs a Mac.

  python3 toolchain/ios_check.py --archive FILE [--device iPhone|iPad] [--pictures DIR]

On the iPhone, one app counts by itself and saves the count. It is closed and
opened again to see that the count goes on. Then toolchain/ios-touch/ taps and types in the
task list and Bounce, and Apple's audit looks for accessibility problems.
"""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
ID = "com.example.yavrcheck"
COUNTER = '''from ui import View, Event, elapsed

pub fn language() -> Text = "en"

pub fn start(saved: Text) -> Int:
    if saved == "":
        return 0
    return int(saved)

pub fn save(count: Int) -> Text = str(count)

pub fn view(count: Int) -> View = View.Column([
    View.Title("Counting"),
    View.Note("Count: " + str(count)),
    View.Clock("time", 200)
])

pub fn update(count: Int, event: Event) -> Int = count + 1
'''
failures = 0


def check(name, good, about=""):
    global failures
    failures += not good
    print(("PASS " if good else "FAIL ") + name + ("" if good else f"\n  {about!s:.9000}"), flush=True)
    return good


def run(*words, seconds=300, **more):
    words = [str(w) for w in words]
    try:
        return subprocess.run(words, capture_output=True, text=True, timeout=seconds, **more)
    except subprocess.TimeoutExpired as late:
        said = (late.stdout or b"").decode(errors="replace") + (late.stderr or b"").decode(errors="replace")
        return subprocess.CompletedProcess(words, 124, said, f"\nStopped after {seconds} seconds")


def simctl(*words, **more):
    return run("xcrun", "simctl", *words, **more)


def until(ask, seconds):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if ask():
            return True
        time.sleep(0.5)
    return False


def xcode(root, name):
    """Open the project the way a person does and build it for the simulator."""
    done = run("ditto", "-x", "-k", root / f"{name}-ios.zip", root)
    check(f"macOS opens the zip file of {name}", done.returncode == 0, done.stderr)
    out = root / f"{name}-out"
    done = run("xcodebuild", "-project", "App.xcodeproj", "-target", "App", "-sdk", "iphonesimulator",
               "SYMROOT=" + str(out), "CODE_SIGNING_ALLOWED=NO", cwd=root / f"{name}-ios", seconds=600)
    text = done.stdout + done.stderr
    if not check(f"Xcode builds {name}", done.returncode == 0, text[-3000:]):
        return None
    warnings = sorted(set(re.findall(r"main\.m:.*warning: .*", text)))
    check("without warnings", not warnings, "\n".join(warnings))
    return next(out.glob("*/App.app"))


def count_and_save(root, yavr, pictures, phone):
    """Close and open an app that counts, and damage what it saved."""
    (root / "counter.yavr").write_text(COUNTER)
    done = run(yavr, "build", "counter.yavr", "--target", "ios", "--id", ID, "--version", "2", cwd=root)
    check("writes the project of counter", done.returncode == 0, done.stdout + done.stderr)
    app = xcode(root, "counter")
    if not app:
        return
    simctl("bootstatus", phone, "-b", seconds=600)
    done = simctl("install", phone, app)
    check("iPhone installs counter", done.returncode == 0, done.stderr)
    data = simctl("get_app_container", phone, ID, "data").stdout.strip()
    saved = Path(data) / "Library/Application Support/saved.txt"
    count = lambda: int(saved.read_text()) if saved.exists() else 0
    done = simctl("launch", phone, ID)
    check("it starts", done.returncode == 0, done.stderr)
    check("it counts and saves", until(lambda: count() > 20, 120), count())
    simctl("io", phone, "screenshot", pictures / "iphone-counter.png")
    simctl("terminate", phone, ID)
    before = count()
    simctl("launch", phone, ID)
    check("it goes on from the saved count", until(lambda: count() > before, 60) and count() < before + 300,
          f"{before} then {count()}")
    simctl("terminate", phone, ID)
    saved.write_bytes(b"\xff\xfe damaged")
    simctl("launch", phone, ID)
    time.sleep(5)
    simctl("io", phone, "screenshot", pictures / "iphone-damaged.png")
    check("it leaves damaged data alone", saved.read_bytes() == b"\xff\xfe damaged")
    simctl("terminate", phone, ID)


def touch(root, yavr, pictures, kind, device):
    """Tap and type in the example apps."""
    source = (ROOT / "examples/apps/tasks.yavr").read_text("utf-8")
    newer = source.replace('Title("My tasks")', 'Title("All tasks")')
    if newer == source:
        raise SystemExit("Update the title used by this check")
    bounce = (ROOT / "examples/apps/bounce.yavr").read_text("utf-8")
    out = root / "touch"
    project = ["-project", ROOT / "toolchain/ios-touch/Touch.xcodeproj", "-scheme", "Touch", "-derivedDataPath", out]
    done = run("xcodebuild", "build-for-testing", *project, "-destination", "generic/platform=iOS Simulator", seconds=600)
    if not check("Xcode builds the touch tests", done.returncode == 0, (done.stdout + done.stderr)[-3000:]):
        return
    for name, text, app_id, test, about in (
            ("tasks", source, "com.example.yavrtasks", "testTasks", "adds, keeps, turns and ticks a task"),
            ("tasks", source, "com.example.yavrtasks", "testDark", "the dark theme works"),
            ("newer", newer, "com.example.yavrtasks", "testUpdated", "a new version keeps the tasks"),
            ("bounce", bounce, "com.example.yavrbounce", "testGame", "leaving a game keeps its score")):
        simctl("bootstatus", device, "-b", seconds=600)
        simctl("ui", device, "appearance", "dark" if test == "testDark" else "light")
        if not (root / (name + ".yavr")).exists():
            (root / (name + ".yavr")).write_text(text, "utf-8")
            done = run(yavr, "build", name + ".yavr", "--target", "ios", "--id", app_id, cwd=root)
            check("writes the project of " + name, done.returncode == 0, done.stdout + done.stderr)
            app = xcode(root, name)
            if not app:
                return
            done = simctl("install", device, app)
            check(f"{kind} installs {name}", done.returncode == 0, done.stderr)
        more = {"APP": app_id, "PICTURES": str(pictures), "PHONE": kind.lower()}
        done = run("xcodebuild", "test-without-building", *project, "-destination", "id=" + device,
                   "-only-testing:Touch/Touch/" + test, seconds=360,
                   env={**os.environ, **{"TEST_RUNNER_" + k: v for k, v in more.items()}})
        text = done.stdout + done.stderr
        found = re.findall(r"^.*(?:error: |AUDIT ).*(?:\n(?!\s*t =).*){0,60}", text, re.M)
        check(f"{kind}: {about}", done.returncode == 0, "\n".join(found)[:9000] or text[-6000:])


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--device", choices=["iPhone", "iPad"], default="iPhone")
    parser.add_argument("--pictures", type=Path, default=None)
    options = parser.parse_args()
    root = Path(tempfile.mkdtemp(prefix="yavr-ios-"))
    pictures = (options.pictures or root).resolve()
    pictures.mkdir(parents=True, exist_ok=True)
    shutil.unpack_archive(options.archive, root / "yavr")
    yavr = next(p for p in root.glob("yavr/*/yavr*") if p.stem == "yavr")
    # The newest one that this Mac can simulate.
    listed = json.loads(simctl("list", "devices", "available", "-j").stdout)["devices"]
    number = lambda system: [int(n) for n in re.findall(r"\d+", system.split("iOS")[-1])]
    systems = sorted((s for s in listed if "iOS" in s and listed[s]), key=number, reverse=True)
    phone = next(d["udid"] for s in systems for d in listed[s] if d["name"].startswith(options.device))
    simctl("boot", phone)
    try:
        if options.device == "iPhone":
            count_and_save(root, yavr, pictures, phone)
        touch(root, yavr, pictures, options.device, phone)
    finally:
        simctl("shutdown", phone)
        shutil.rmtree(root, ignore_errors=True)
    print("All checks passed" if not failures else f"{failures} failed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
