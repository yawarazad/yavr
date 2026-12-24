"""Use a YAVR app in its own window on Windows or macOS, like a person would.

  python3 toolchain/window_check.py --archive FILE [--pictures DIR]

It builds the task list, types a task, closes the window, opens it again and
types another one. It moves the mouse and types, so leave the computer alone.
"""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
WINDOWS = sys.platform == "win32"
NAME = "yavrcheck"
ID = "yavr.app." + NAME
failures = 0


def check(name, good, about=""):
    global failures
    failures += not good
    print(("PASS " if good else "FAIL ") + name + ("" if good else f"\n  {about!r:.900}"), flush=True)
    return good


def until(ask, seconds=30):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        answer = ask()
        if answer:
            return answer
        time.sleep(0.2)
    return None


def script(*lines):
    words = [part for line in lines for part in ("-e", line)]
    done = subprocess.run(["osascript", *words], capture_output=True, text=True, timeout=40)
    return done.stdout.strip() if done.returncode == 0 else "problem: " + done.stderr.strip()


class Mac:
    def __init__(self, app):
        self.app = app
        self.program = str(app / "Contents/MacOS/app")

    def open(self):
        subprocess.run(["open", str(self.app)], check=True, timeout=60)

    def running(self):
        return subprocess.run(["pgrep", "-f", self.program], capture_output=True).returncode == 0

    def title(self):
        return script('tell application "System Events"', f'set p to first process whose bundle identifier is "{ID}"',
                      "set frontmost of p to true", "return name of front window of p", "end tell")

    def type(self, text):
        script('tell application "System Events"', "keystroke tab", "delay 0.5", f'keystroke "{text}"', "delay 0.5",
               "key code 36", "end tell")

    def interrupted(self):
        return False

    def close(self, again):
        # Both ways to leave must save.
        script(f'tell application "System Events" to keystroke "{"w" if again else "q"}" using command down')

    def picture(self, path):
        subprocess.run(["screencapture", "-x", str(path)], timeout=40)


class Windows:
    def __init__(self, app):
        import ctypes
        from ctypes import wintypes
        self.app, self.user, self.types = app, ctypes.windll.user32, wintypes
        self.c = ctypes
        self.user.FindWindowW.restype = wintypes.HWND
        self.user.GetForegroundWindow.restype = wintypes.HWND
        self.user.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
        self.child = None

    def open(self):
        self.child = subprocess.Popen([str(self.app)])

    def running(self):
        return self.child.poll() is None

    def window(self):
        return self.user.FindWindowW(ID, None)

    def title(self):
        text = self.c.create_unicode_buffer(300)
        window = self.types.HWND(self.window())
        self.user.GetWindowTextW(window, text, 300)
        self.user.SetForegroundWindow(window)
        return text.value

    def key(self, code, flags=0):
        self.user.keybd_event(code, 0, flags, 0)
        self.user.keybd_event(code, 0, flags | 2, 0)

    def front(self):
        """Something else, such as the Start menu, may cover the app or have the keyboard."""
        window = self.types.HWND(self.window())
        self.user.SetWindowPos(window, self.types.HWND(-1), 0, 0, 0, 0, 3)
        self.user.SetForegroundWindow(window)
        time.sleep(0.5)
        if self.user.GetForegroundWindow() == self.window():
            return True
        self.key(27)
        return False

    def interrupted(self):
        """Another program, such as an installer that starts by itself, has the keyboard."""
        return self.user.GetForegroundWindow() != self.window()

    def type(self, text):
        check("comes to the front", until(self.front, 40))
        area = self.types.RECT()
        self.user.GetWindowRect(self.types.HWND(self.window()), self.c.byref(area))
        # A click on empty space near the bottom gives the page the keyboard.
        self.user.SetCursorPos((area.left + area.right) // 2, area.bottom - 60)
        self.user.mouse_event(2, 0, 0, 0, 0)
        self.user.mouse_event(4, 0, 0, 0, 0)
        time.sleep(0.5)
        self.key(9)
        time.sleep(0.5)
        # Replace what an interrupted try left in the field.
        self.user.keybd_event(17, 0, 0, 0)
        self.key(65)
        self.user.keybd_event(17, 0, 2, 0)
        for letter in text:
            code = self.user.VkKeyScanW(ord(letter))
            if code & 256:
                self.user.keybd_event(16, 0, 0, 0)
            self.key(code & 255)
            if code & 256:
                self.user.keybd_event(16, 0, 2, 0)
            time.sleep(0.03)
        self.key(13)

    def close(self, again):
        self.user.PostMessageW(self.window(), 16, 0, 0)

    def picture(self, path):
        subprocess.run(["powershell", "-NoProfile", "-Command", "Add-Type -AssemblyName System.Windows.Forms,System.Drawing;"
                        "$s=[System.Windows.Forms.SystemInformation]::VirtualScreen;"
                        "$b=New-Object System.Drawing.Bitmap $s.Width,$s.Height;"
                        "[System.Drawing.Graphics]::FromImage($b).CopyFromScreen($s.Location,[System.Drawing.Point]::Empty,$s.Size);"
                        f"$b.Save('{path}')"], timeout=60)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--pictures", type=Path, default=None)
    options = parser.parse_args()
    root = Path(tempfile.mkdtemp(prefix="yavr window "))
    pictures = (options.pictures or root).resolve()
    pictures.mkdir(parents=True, exist_ok=True)
    shutil.unpack_archive(options.archive, root / "yavr")
    yavr = str(next(p for p in root.glob("yavr/*/yavr*") if p.stem == "yavr"))
    base = Path(os.environ["LOCALAPPDATA"]) if WINDOWS else Path.home() / "Library/Application Support"
    folder = base / "yavr-apps" / ID
    if folder.exists():
        raise SystemExit(f"{folder} already exists. Move it away first.")
    saved = folder / "saved.txt"
    build = lambda *words: subprocess.run([yavr, "build", str(ROOT / "examples/apps/tasks.yavr"), "--target", *words],
                                          cwd=root, capture_output=True, text=True)
    app = root / (NAME + (".exe" if WINDOWS else ".app"))
    for again in ("builds", "builds again over the old one"):
        done = build("desktop", "-o", str(app))
        check(again, done.returncode == 0, done.stdout + done.stderr)
    if not WINDOWS:
        done = subprocess.run(["codesign", "--verify", "--deep", "--strict", "-vvv", str(app)], capture_output=True, text=True)
        if not check("macOS accepts its signature", done.returncode == 0, done.stderr):
            for words in (["codesign", "-dvvv"], ["codesign", "--verify", "-vvv"], ["lipo", "-detailed_info"]):
                target = app / "Contents/MacOS/app" if words[0] == "lipo" else app
                done = subprocess.run([*words, str(target)], capture_output=True, text=True)
                print(words, done.returncode, done.stdout, done.stderr)
        done = build("macos", "-o", str(root / (NAME + ".zip")))
        check("writes the zip file", done.returncode == 0, done.stdout + done.stderr)
        done = subprocess.run(["ditto", "-x", "-k", str(root / (NAME + ".zip")), str(root / "sent")], capture_output=True, text=True)
        if check("macOS opens the zip file", done.returncode == 0, done.stderr):
            same = subprocess.run(["diff", "-r", str(app), str(root / "sent" / app.name)], capture_output=True, text=True)
            check("it holds the same app", same.returncode == 0, same.stdout + same.stderr)
            app = root / "sent" / app.name
    window = (Windows if WINDOWS else Mac)(app)
    take = window.picture

    def picture(path):
        # Pictures help people. A slow computer must not fail the check for one.
        try:
            take(path)
        except subprocess.TimeoutExpired:
            print("No picture for " + path.name, flush=True)

    window.picture = picture
    try:
        for again, task in enumerate(("Buy tea", "Call Ada")):
            window.open()
            shown = until(lambda: (lambda t: t if t == "My tasks" else None)(window.title()), 60)
            if not check("opens its window" + " again" * again, shown, window.title()):
                window.picture(pictures / f"problem-{again}.png")
                break
            time.sleep(2)
            for _ in range(3):
                window.type(task)
                # The page saves within a moment.
                text = until(lambda: saved.exists() and task in saved.read_text("utf-8") and saved.read_text("utf-8"), 15)
                if text or not window.interrupted():
                    break
                print("Another program took the keyboard. Trying again", flush=True)
            window.picture(pictures / f"window-{again + 1}.png")
            check(f"saves {task}", text, saved.read_text("utf-8") if saved.exists() else "nothing saved")
            window.close(again)
            check("closes" + " again" * again, until(lambda: not window.running(), 15))
        text = saved.read_text("utf-8") if saved.exists() else ""
        check("keeps both tasks", "Buy tea" in text and "Call Ada" in text, text)
        saved.write_bytes(b"\xff\xfe damaged")
        window.open()
        time.sleep(5)
        window.picture(pictures / "damaged.png")
        check("leaves damaged data alone", saved.read_bytes() == b"\xff\xfe damaged")
    finally:
        if WINDOWS and window.child and window.running():
            window.child.kill()
        elif not WINDOWS:
            subprocess.run(["pkill", "-f", window.program])
        time.sleep(1)
        shutil.rmtree(folder, ignore_errors=True)
        shutil.rmtree(root, ignore_errors=True)
    print("All checks passed" if not failures else f"{failures} failed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
