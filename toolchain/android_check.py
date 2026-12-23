"""Use a YAVR app on an Android phone or emulator as a person would.

  python3 toolchain/android_check.py --yavr .build/yavr --adb PATH --serial SERIAL

It installs the task list and Bounce, types, leaves, turns the phone, changes
the theme, updates and removes them. Android describes the screen the way
that a screen reader hears it. Only apps called yavr.app.yavrcheck... change.
"""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--yavr", nargs="+", required=True)
    parser.add_argument("--adb", default="adb")
    parser.add_argument("--serial", required=True)
    parser.add_argument("--pictures", type=Path)
    parser.add_argument("--report", type=Path)
    options = parser.parse_args()
    root = Path(tempfile.mkdtemp(prefix="yavr-android-"))
    yavr = [str(Path(w).resolve()) if Path(w).exists() else w for w in options.yavr]
    results = {}

    def adb(*words, check=True, seconds=60):
        done = subprocess.run([options.adb, "-s", options.serial, *words], capture_output=True, timeout=seconds)
        if check and done.returncode:
            raise SystemExit(f"adb {' '.join(words)}: {(done.stderr or done.stdout).decode()}")
        return done.stdout.decode(errors="replace") + done.stderr.decode(errors="replace")

    def shell(*words, **more):
        return adb("shell", *words, **more)

    def build(source, name, config="config"):
        environment = {**os.environ, "XDG_CONFIG_HOME": str(root / config)}
        subprocess.run([*yavr, "build", source, "--target", "android", "-o", name], cwd=root, check=True,
                       env=environment, stdout=subprocess.DEVNULL)
        return str(root / (name + ".apk"))

    def screen():
        shell("uiautomator", "dump", "/data/local/tmp/yavr.xml", check=False)
        found = []
        for node in re.findall(r"<node [^>]*>", shell("cat", "/data/local/tmp/yavr.xml", check=False)):
            item = dict(re.findall(r'([\w-]+)="([^"]*)"', node))
            box = [int(n) for n in re.findall(r"-?\d+", item["bounds"])]
            words = item["text"] or item["content-desc"]
            found.append((words, item, ((box[0] + box[2]) // 2, (box[1] + box[3]) // 2)))
        return found

    def wait(text, seconds=40, kind=""):
        end = time.time() + seconds
        while time.time() < end:
            for words, item, place in screen():
                if re.fullmatch(text, words) and kind in item["class"]:
                    return item, place
        raise SystemExit(f"FAIL {text} did not appear. The screen shows {[w for w, *_ in screen() if w]}")

    def tap(place):
        shell("input", "tap", *map(str, place))

    def picture(name):
        if options.pictures:
            options.pictures.mkdir(exist_ok=True)
            data = subprocess.run([options.adb, "-s", options.serial, "exec-out", "screencap", "-p"],
                                  capture_output=True, check=True, timeout=60).stdout
            (options.pictures / (name + ".png")).write_bytes(data)

    def open_app(app):
        # Android leaves the time out when a start takes more than ten seconds.
        took = re.search(r"TotalTime: (\d+)", shell("am", "start", "-W", "-n", app + "/yavr.shell.Main"))
        return int(took[1]) if took else None

    def passed(name):
        print("PASS " + name, flush=True)

    tasks, bounce = "yavr.app.yavrchecktasks", "yavr.app.yavrcheckbounce"
    for app in (tasks, bounce):
        adb("uninstall", app, check=False)
    source = (ROOT / "examples/apps/tasks.yavr").read_text()
    (root / "tasks.yavr").write_text(source)
    shutil.copy(ROOT / "examples/apps/bounce.yavr", root)
    results["android"] = shell("getprop", "ro.build.version.release").strip()
    try:
        first = build("tasks.yavr", "yavrchecktasks")
        results["tasks_bytes"] = os.path.getsize(first)
        adb("install", first)
        asked = re.search(r"requested permissions:(.*?)(?:install permissions|User 0)", shell("dumpsys", "package", tasks), re.S)
        if asked and "android.permission" in asked[1]:
            raise SystemExit("FAIL it asks for permissions: " + asked[1])
        passed("installs and asks for no permissions")
        results["first_open_ms"] = open_app(tasks)
        _, field = wait(".*", kind="EditText")
        tap(field)
        # Letters typed before the field is ready would be lost.
        end = time.time() + 40
        while not (any(item["focused"] == "true" and "EditText" in item["class"] for _, item, _ in screen())
                   and "mInputShown=true" in shell("dumpsys", "input_method")):
            if time.time() > end:
                raise SystemExit("FAIL the field is not ready for typing after a tap")
        time.sleep(1)
        shell("input", "text", "Buy%stea")
        wait("Buy tea.*", kind="EditText")
        picture("typing")
        shell("input", "keyevent", "ENTER")
        wait("Buy tea", kind="CheckBox")
        passed("typing and Enter add a task")
        shell("am", "force-stop", tasks)
        results["open_ms"] = open_app(tasks)
        item, place = wait("Buy tea", kind="CheckBox")
        passed("the task is there after the app was stopped")
        tap(place)
        wait("All done.*")
        passed("a tap ticks it")
        shell("settings", "put", "system", "accelerometer_rotation", "0")
        shell("settings", "put", "system", "user_rotation", "1")
        time.sleep(2)
        wait("Buy tea", kind="CheckBox")
        picture("turned")
        shell("settings", "put", "system", "user_rotation", "0")
        passed("turning the phone keeps it")
        shell("cmd", "uimode", "night", "yes")
        time.sleep(3)
        wait("Buy tea", kind="CheckBox")
        picture("dark")
        shell("cmd", "uimode", "night", "no")
        passed("the dark theme works")
        (root / "tasks.yavr").write_text(source.replace('Title("My tasks")', 'Title("All tasks")'))
        if (root / "tasks.yavr").read_text() == source:
            raise SystemExit("Update the title used by this check")
        adb("install", "-r", build("tasks.yavr", "yavrchecktasks"))
        open_app(tasks)
        wait("All tasks")
        wait("All done.*")
        picture("updated")
        passed("a new version keeps the tasks")
        shutil.move(root / "yavrchecktasks.apk", root / "mine.apk")
        other = adb("install", "-r", build("tasks.yavr", "yavrchecktasks", "stranger"), check=False)
        if "UPDATE_INCOMPATIBLE" not in other:
            raise SystemExit("FAIL another key replaced the app: " + other)
        passed("another person's key cannot replace it")

        adb("install", build("bounce.yavr", "yavrcheckbounce"))
        open_app(bounce)
        _, place = wait("Serve", kind="Button")
        tap(place)
        wait("Pause", kind="Button")
        _, status = wait("Score \\d*[1-9]\\d*0? .*|Score \\d+0 .*")
        shell("input", "keyevent", "HOME")
        time.sleep(3)
        shell("am", "force-stop", bounce)
        open_app(bounce)
        item, _ = wait("Score .* Best \\d*[1-9]\\d* .*")
        picture("game")
        passed("leaving a game keeps its score: " + item["text"])
    finally:
        shell("settings", "put", "system", "user_rotation", "0", check=False)
        for app in (tasks, bounce):
            adb("uninstall", app, check=False)
        shutil.rmtree(root, ignore_errors=True)
    if tasks in shell("pm", "list", "packages"):
        raise SystemExit("FAIL it is still installed")
    passed("uninstalling removes everything")
    print(json.dumps(results))
    if options.report:
        options.report.write_text(json.dumps(results, indent=2) + "\n")


if __name__ == "__main__":
    main()
