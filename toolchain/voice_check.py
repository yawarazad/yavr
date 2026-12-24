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
from socketserver import TCPServer
from tempfile import TemporaryDirectory
from threading import Event, Thread
import time

ROOT = Path(__file__).resolve().parents[1]
# VoiceOver's own keys are held together with Control and Option.
RIGHT, LEFT, SPACE = (("key down control", "key down option", key, "key up option", "key up control")
                for key in ("key code 124", "key code 123", "key code 49"))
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


class Server(ThreadingHTTPServer):
    def server_bind(self):
        """Skip looking up this computer's name, or macOS may ask about finding devices, in front of Safari."""
        TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[:2]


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
    server = Server(("127.0.0.1", 0), partial(Quiet, directory=str(ROOT / "docs")))
    Thread(target=server.serve_forever, daemon=True).start()
    taken = []

    def watch(stop):
        while not stop.is_set():
            picture = pictures / f"voice-{len(taken):03}.png"
            subprocess.run(["screencapture", "-x", str(picture)], check=True, timeout=40)
            taken.append(picture)
            time.sleep(0.1)

    def listen(name, wanted, *press, tries=1):
        """Press keys up to so many times, until VoiceOver says the wanted words."""
        heard = []
        # If a caption was missed on the way, go back and listen again.
        for step in [press] * tries + ([LEFT] * tries if press == RIGHT else []):
            # A caption can be gone in a second, so take pictures all the time and read them later.
            first, stop = len(taken), Event()
            watcher = Thread(target=watch, args=(stop,))
            watcher.start()
            try:
                keys(*step)
                # News about a change can come seconds later on a busy computer.
                time.sleep(2 if press == RIGHT else 6)
            finally:
                stop.set()
                watcher.join()
            lines = subprocess.run([root / "read", *taken[first:]], check=True, capture_output=True, text=True, timeout=120).stdout
            for said in lines.splitlines():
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
        listen("the title is a heading", "heading level 1.*My tasks", *RIGHT, tries=8)
        listen("the field has a name", "New task.*edit text", *RIGHT, tries=3)
        listen("the button has a name", "Add.*button", *RIGHT, tries=2)
        listen("the state can be read", "Nothing to do yet", *RIGHT, tries=2)
        back = "key code 48 using shift down"
        listen("Tab goes to the field", "New task.*edit text", back, "delay 0.5", back, "delay 0.5", "key code 48")
        listen("adding a task is announced", "1 of 1 left", 'keystroke "Buy tea"', "delay 0.5", "key code 36")
        listen("the task is a tick box", "Buy tea.*(tick ?box|check ?box)", *RIGHT, tries=6)
        # It says both, one after the other.
        listen("ticking it is announced", "^checked.*Buy tea|All done", *SPACE)
        listen("each Remove button names its task", "Remove Buy tea.*button", *RIGHT, tries=3)
    finally:
        subprocess.run(["pkill", "-x", "VoiceOver"])
        server.shutdown()
        folder.cleanup()


if __name__ == "__main__":
    main()
