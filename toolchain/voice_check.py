"""Listen to the task list with VoiceOver in Safari. For a Mac that nobody uses.

  python3 toolchain/voice_check.py [--pictures DIR]

It moves with VoiceOver's own keys and reads the captions that VoiceOver shows
for everything it says. GitHub runs it on a new Mac. On your own Mac it would
turn on VoiceOver and type, so use VoiceOver by hand there.
"""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread
import time

ROOT = Path(__file__).resolve().parents[1]
RIGHT, SPACE = "key code 124", "key code 49"
# Finds the words in the caption, which is at the bottom left of the screen.
READER = '''import AppKit
import Vision
for name in CommandLine.arguments.dropFirst() {
  let words = VNRecognizeTextRequest()
  words.regionOfInterest = CGRect(x: 0.08, y: 0.08, width: 0.62, height: 0.16)
  try VNImageRequestHandler(url: URL(fileURLWithPath: name)).perform([words])
  print((words.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " "))
}
'''


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def keys(*lines):
    words = [part for line in ('tell application "System Events"', *lines, "end tell") for part in ("-e", line)]
    subprocess.run(["osascript", *words], check=True, timeout=40)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pictures", type=Path)
    options = parser.parse_args()
    if os.environ.get("GITHUB_ACTIONS") != "true":
        raise SystemExit("This check takes over the keyboard and VoiceOver. It runs only on GitHub's computers.")
    folder = TemporaryDirectory(prefix="yavr-voice-")
    root = Path(folder.name)
    pictures = (options.pictures or root).resolve()
    pictures.mkdir(parents=True, exist_ok=True)
    (root / "read.swift").write_text(READER)
    subprocess.run(["swiftc", "read.swift", "-o", "read"], cwd=root, check=True, timeout=120)
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(ROOT / "docs")))
    Thread(target=server.serve_forever, daemon=True).start()
    taken = []

    def listen(name, wanted, press=None, tries=1):
        """Press a VoiceOver key up to so many times, until it says the wanted words."""
        heard = []
        for _ in range(tries):
            if press:
                keys("key down control", "key down option", press, "key up option", "key up control")
            for _ in range(3):
                time.sleep(0.7)
                picture = pictures / f"voice-{len(taken):02}.png"
                taken.append(picture)
                subprocess.run(["screencapture", "-x", str(picture)], check=True, timeout=40)
                said = subprocess.run([root / "read", picture], check=True, capture_output=True, text=True, timeout=60).stdout
                # The first letter is the button that closes the caption.
                said = re.sub(r"^\W*[xX×]\W+", "", said.strip())
                if said and said not in heard:
                    heard.append(said)
                if re.search(wanted, said):
                    print(f"PASS {name}: {said}", flush=True)
                    return
        raise SystemExit(f"FAIL {name}. VoiceOver said {heard}")

    subprocess.run(["defaults", "write", "com.apple.VoiceOverTraining", "doNotShowSplashScreen", "-bool", "YES"], check=True)
    subprocess.run(["open", "-a", "Safari", f"http://127.0.0.1:{server.server_port}/apps/tasks.html"], check=True)
    time.sleep(5)
    subprocess.run(["/System/Library/CoreServices/VoiceOver.app/Contents/MacOS/VoiceOverStarter"],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60)
    time.sleep(8)
    try:
        listen("the title is a heading", "heading level 1.*My tasks", RIGHT, 8)
        listen("the field has a name", "New task.*edit text", RIGHT, 3)
        listen("the button has a name", "Add.*button", RIGHT, 2)
        listen("the state can be read", "Nothing to do yet", RIGHT, 2)
        keys("key code 48 using shift down", "delay 0.5", "key code 48 using shift down", "delay 0.5", "key code 48",
             "delay 0.5")
        listen("Tab goes to the field", "New task.*edit text", None, 2)
        keys('keystroke "Buy tea"', "delay 0.5", "key code 36")
        listen("adding a task is announced", "1 of 1 left", None, 3)
        listen("the task is a tick box", "Buy tea.*(tick ?box|check ?box)", RIGHT, 6)
        # It says both, and a picture may show either one.
        listen("ticking it is announced", "^checked.*Buy tea|All done", SPACE, 1)
        listen("each Remove button names its task", "Remove Buy tea.*button", RIGHT, 3)
    finally:
        subprocess.run(["pkill", "-x", "VoiceOver"])
        server.shutdown()
        folder.cleanup()


if __name__ == "__main__":
    main()
