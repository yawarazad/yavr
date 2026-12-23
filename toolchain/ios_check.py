"""Build a YAVR app with Xcode and use it on a simulated iPhone. Needs a Mac.

  python3 toolchain/ios_check.py --archive FILE [--pictures DIR]

The app counts by itself and saves the count, so nothing has to touch the
screen. It is closed and opened again to see that the count goes on.
"""
import argparse
import json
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
    print(("PASS " if good else "FAIL ") + name + ("" if good else f"\n  {about!s:.3000}"), flush=True)
    return good


def run(*words, seconds=300, **more):
    return subprocess.run([str(w) for w in words], capture_output=True, text=True, timeout=seconds, **more)


def simctl(*words, **more):
    return run("xcrun", "simctl", *words, **more)


def until(ask, seconds):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if ask():
            return True
        time.sleep(0.5)
    return False


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--pictures", type=Path, default=None)
    options = parser.parse_args()
    root = Path(tempfile.mkdtemp(prefix="yavr-ios-"))
    pictures = (options.pictures or root).resolve()
    pictures.mkdir(parents=True, exist_ok=True)
    shutil.unpack_archive(options.archive, root / "yavr")
    yavr = next(p for p in root.glob("yavr/*/yavr*") if p.stem == "yavr")
    (root / "counter.yavr").write_text(COUNTER)
    done = run(yavr, "build", "counter.yavr", "--target", "ios", "--id", ID, "--version", "2", cwd=root)
    check("writes the project", done.returncode == 0, done.stdout + done.stderr)
    done = run("ditto", "-x", "-k", root / "counter-ios.zip", root)
    check("macOS opens the zip file", done.returncode == 0, done.stderr)
    # Any iPhone that this Mac can simulate.
    phones = json.loads(simctl("list", "devices", "available", "-j").stdout)["devices"]
    phone = next(d["udid"] for system, list_ in sorted(phones.items(), reverse=True) if "iOS" in system
                 for d in list_ if d["name"].startswith("iPhone"))
    simctl("boot", phone)
    try:
        done = run("xcodebuild", "-project", "App.xcodeproj", "-target", "App", "-sdk", "iphonesimulator",
                   "SYMROOT=" + str(root / "out"), "CODE_SIGNING_ALLOWED=NO", cwd=root / "counter-ios", seconds=600)
        text = done.stdout + done.stderr
        if not check("Xcode builds it", done.returncode == 0, text[-3000:]):
            return 1
        warnings = sorted(set(re.findall(r"main\.m:.*warning: .*", text)))
        check("without warnings", not warnings, "\n".join(warnings))
        app = next((root / "out").glob("*/App.app"))
        simctl("bootstatus", phone, "-b", seconds=600)
        done = simctl("install", phone, app)
        check("the iPhone installs it", done.returncode == 0, done.stderr)
        data = simctl("get_app_container", phone, ID, "data").stdout.strip()
        saved = Path(data) / "Library/Application Support/saved.txt"
        count = lambda: int(saved.read_text()) if saved.exists() else 0
        done = simctl("launch", phone, ID)
        check("it starts", done.returncode == 0, done.stderr)
        check("it counts and saves", until(lambda: count() > 20, 120), count())
        simctl("io", phone, "screenshot", pictures / "iphone.png")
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
    finally:
        simctl("shutdown", phone)
        shutil.rmtree(root, ignore_errors=True)
    print("All checks passed" if not failures else f"{failures} failed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
