"""Use the example apps and the website's playground in Safari. Needs a Mac.

  sudo safaridriver --enable
  python3 toolchain/safari_check.py

It opens its own Safari window, which leaves your tabs and settings alone.
"""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import socket
from socketserver import TCPServer
import subprocess
from threading import Thread
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
ENTER, LEFT = "\ue007", "\ue012"
ELEMENT = "element-6066-11e4-a52e-4f735466cecf"


class Server(ThreadingHTTPServer):
    def server_bind(self):
        """Skip looking up this computer's name, or macOS may ask about finding devices, in front of Safari."""
        TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[:2]


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class Safari:
    """The few parts of the WebDriver protocol that this check needs."""

    def __init__(self):
        with socket.socket() as free:
            free.bind(("127.0.0.1", 0))
            port = free.getsockname()[1]
        self.driver = subprocess.Popen(["safaridriver", "-p", str(port)])
        self.base = f"http://127.0.0.1:{port}/session"
        for again in range(50):
            try:
                made = self.ask("", {"capabilities": {"alwaysMatch": {"browserName": "safari"}}})
                break
            except urllib.error.URLError as problem:
                if isinstance(problem, urllib.error.HTTPError) or again == 49:
                    raise
                time.sleep(0.2)
        self.base += "/" + made["sessionId"]
        self.version = made["capabilities"]["browserVersion"]

    def ask(self, path, data=None, method=None):
        body = None if data is None else json.dumps(data).encode()
        request = urllib.request.Request(self.base + path, body, {"Content-Type": "application/json"}, method=method)
        with urllib.request.urlopen(request, timeout=60) as answer:
            return json.loads(answer.read())["value"]

    def open(self, url):
        self.ask("/url", {"url": url})
        self.run("window.problems = []; addEventListener('error', (e) => problems.push(e.message))")

    def run(self, script, *words):
        return self.ask("/execute/sync", {"script": script, "args": words})

    def find(self, css):
        return "/element/" + self.ask("/element", {"using": "css selector", "value": css})[ELEMENT]

    def click(self, css):
        self.ask(self.find(css) + "/click", {})

    def type(self, text):
        """Press real keys, which go to whatever has the keyboard."""
        keys = [{"type": kind, "value": letter} for letter in text for kind in ("keyDown", "keyUp")]
        self.ask("/actions", {"actions": [{"type": "key", "id": "keys", "actions": keys}]})

    def until(self, name, script, *words, seconds=20):
        end = time.monotonic() + seconds
        while not (answer := self.run("return " + script, *words)):
            if time.monotonic() > end:
                raise SystemExit(f"FAIL {name}\n" + self.run("return document.body.innerText")[:3000])
            time.sleep(0.1)
        print("PASS " + name, flush=True)
        return answer

    def close(self):
        try:
            self.ask("", method="DELETE")
        finally:
            self.driver.terminate()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.parse_args()
    server = Server(("127.0.0.1", 0), partial(Quiet, directory=str(ROOT / "docs")))
    Thread(target=server.serve_forever, daemon=True).start()
    site = f"http://127.0.0.1:{server.server_port}/"
    safari = Safari()
    print("Safari " + safari.version)

    def sound(where):
        problems = safari.run("return problems")
        if problems:
            raise SystemExit(f"FAIL {where} has errors: {problems}")

    status = "document.querySelector('[role=status]').innerText"
    try:
        safari.open(site + "apps/tasks.html")
        safari.click("input:not([type=checkbox])")
        for task in ("Buy tea", "<img src=x>", "Écrire"):
            safari.type(task + ENTER)
        safari.until("typing and Enter add tasks", "document.querySelectorAll('input[type=checkbox]').length === 3")
        safari.type("mid" + LEFT + "X")
        safari.until("typing in the middle keeps the cursor",
                     "document.querySelector('input:not([type=checkbox])').value === 'miXd'")
        safari.click("input[type=checkbox]")
        safari.until("a click ticks a task", status + " === '2 of 3 left'")
        sound("the task list")
        safari.open(site + "apps/tasks.html")
        safari.until("the tasks are there after opening it again",
                     status + " === '2 of 3 left' && !document.querySelector('img')")
        safari.open(site + "apps/bounce.html")
        safari.type(" ")
        safari.until("Space starts the game", status + " === 'Playing'")
        safari.until("it scores", "/Score \\d*[1-9]/.test(document.body.innerText)")
        safari.type("p")
        safari.until("P pauses it", status + ".startsWith('Paused')")
        sound("the game")
        safari.open(site + "apps/lamps.html")
        safari.run("[...document.querySelectorAll('button')].find((b) => b.innerText === '5').focus()")
        safari.type(ENTER)
        safari.until("the puzzle works from the keyboard", status + " === 'Solved in 1 move'")
        sound("the puzzle")
        safari.open(site + "playground.html")
        safari.until("the playground is ready", "!document.querySelector('#run').disabled")
        output = "document.querySelector('#output').innerText"
        for name, source, wanted in (
                ("the playground runs a program", 'print "Hello from " + str(max(2, 40) + 2)', "Hello from 42"),
                ("and explains a mistake", "print missing", "missing")):
            safari.run("const p = document.querySelector('#program'); p.value = arguments[0];"
                       "p.dispatchEvent(new Event('input', {bubbles: true}))", source)
            safari.click("#run")
            safari.until(name, output + ".includes(arguments[0])", wanted)
        sound("the playground")
        for page in sorted((ROOT / "docs").glob("*.html")):
            safari.open(site + page.name)
            wide = safari.run("return document.documentElement.scrollWidth - innerWidth")
            if wide > 0 or not safari.run("return document.querySelector('h1')?.innerText"):
                raise SystemExit(f"FAIL {page.name} is {wide} pixels too wide or empty")
            sound(page.name)
        print("PASS every page of the website opens")
    finally:
        safari.close()
        server.shutdown()


if __name__ == "__main__":
    main()
