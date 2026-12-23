"""Check that a built YAVR command behaves the same on this system as elsewhere.

  python3 toolchain/system_check.py COMMAND...   one line for each check
  --no-native   skip the checks that need a C compiler

Every program runs directly and, with a C compiler, as a native program. Uses
only Python's standard library, an empty temporary folder and this computer's
own network address.
"""
import argparse
from hashlib import sha256
from concurrent.futures import ThreadPoolExecutor
import http.server
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
NAME = "é 🌱 a&b"
FILES = r'''fn say(r: Result<Unit, Text>) -> Text:
    match r {
        Ok(_) => { return "ok" },
        Err(problem) => { return problem }
    }
fn show(r: Result<List<FileInfo>, Text>) -> Text:
    match r {
        Ok(items) => {
            var out: List<Text> = []
            for f in items:
                out = out.append(f.name + ":" + f.kind + ":" + str(f.size))
            return join(out, " ")
        },
        Err(problem) => { return problem }
    }
print say(make_folder("one/two")), say(make_folder("one")), say(make_folder("a.txt/x"))
print say(write_file("one/é 🌱.txt", "tea\n")), say(write_file("one/B", "")), say(write_file("one/a", "12"))
print show(list_folder("one"))
print show(list_folder("missing")), show(list_folder("a.txt"))
print say(move_file("one/a", "one/B")), say(move_file("one/a", "one/c")), say(move_file("nothing", "x"))
print say(delete_file("one")), say(delete_file("one/c")), say(delete_file("one/c"))
match read_file("one/é 🌱.txt") {
    Ok(text) => { print len(text), text },
    Err(problem) => { print problem }
}
match file_info("one/two/") {
    Ok(f) => { print f.name, f.kind, f.size, now() - f.modified < 100 },
    Err(problem) => { print problem }
}
'''
FILES_OUT = '''ok ok Cannot make a.txt/x
ok ok ok
B:file:0 a:file:2 two:folder:0 é 🌱.txt:file:4
Cannot open missing Cannot open a.txt
one/B already exists ok Cannot move nothing
Cannot delete one ok Cannot delete one/c
4 tea

two folder 0 true
'''
SUMS = '''fn deep(n: Int) -> Int:
    if n == 0:
        return 0
    return 1 + deep(n - 1)
fn primes(limit: Int) -> Int:
    count = 0
    for n in range(limit):
        found = true
        d = 2
        while d * d <= n:
            if n % d == 0:
                found = false
                break
            d += 1
        if found:
            count += 1
    return count
var items: List<Text> = []
for i in range(50000):
    items = items.append(str(i))
print deep(5000), primes(30000), len(join(items, ","))
print 9223372036854775807, -7 / 2, -7 % 2, 0.1 + 0.2, 0.1f + 0.2f, 1e300f * 1e5f
print format_time(951827696), split("a,é,🌱", ",")
'''
CLIENT = '''match http_get(arg(0, "") + "/tea?x=1") {
    Ok(r) => { print r.status, r.type, r.body },
    Err(problem) => { print problem }
}
match http_send("POST", arg(0, ""), {"x-name": "a \\\\ \\"b\\""}, "é 🌱\\nline") {
    Ok(r) => { print r.status, r.body },
    Err(problem) => { print problem }
}
for r in http_get_all([arg(0, "") + "/1", "nowhere", arg(0, "") + "/2", arg(0, "") + "/3"]):
    match r {
        Ok(reply) => { print reply.body },
        Err(problem) => { print problem }
    }
'''
SERVER = '''port = int(arg(0, "8080"))
running = true
while running:
    match next_request(port) {
        Ok(r) => {
            respond(200, "text/plain", r.method + " " + r.path + " " + r.body)
            running = r.path != "/stop"
        },
        Err(problem) => {
            print problem
            running = false
        }
    }
'''


class Echo(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        size = int(self.headers.get("content-length") or 0)
        text = self.command + " " + self.path + " " + (self.headers.get("x-name") or "-")
        data = text.encode() + b" " + self.rfile.read(size)
        self.send_response(200)
        self.send_header("content-type", "text/plain")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    do_POST = do_GET

    def log_message(self, *_):
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", nargs="*")
    parser.add_argument("--no-native", action="store_true")
    parser.add_argument("--archive", type=Path, help="Check this download instead of a command")
    options = parser.parse_args()
    command = options.command
    if options.archive:
        # The checksum beside it must match. The archive holds plain files only.
        expected = Path(str(options.archive) + ".sha256").read_text().split()[0]
        if sha256(options.archive.read_bytes()).hexdigest() != expected:
            raise SystemExit("The checksum does not match.")
        place = Path(tempfile.mkdtemp(prefix="yavr-download-"))
        shutil.unpack_archive(options.archive, place)
        command = [str(next(p for p in place.glob("*/yavr*") if p.stem == "yavr"))]
    if not command:
        parser.error("Name a command or --archive")
    if len(command) == 1:
        command = [str(Path(shutil.which(command[0]) or command[0]).resolve())]
    root = Path(tempfile.mkdtemp(prefix="yavr-check-"))
    environment = {**os.environ, "XDG_CACHE_HOME": str(root / "cache"), "XDG_CONFIG_HOME": str(root / "config"),
                   "APPDATA": str(root / "config"), "TZ": "UTC"}
    failures = 0

    def call(args, cwd=root, data="", before=None, seconds=100):
        done = subprocess.run([*(before or command), *args], cwd=cwd, input=data.encode(), env=environment,
                              capture_output=True, timeout=seconds)
        return done.returncode, done.stdout.decode(), done.stderr.decode()

    def check(name, got, wanted):
        nonlocal failures
        good = wanted(got) if callable(wanted) else got == wanted
        failures += not good
        print(("PASS " if good else "FAIL ") + name + ("" if good else f"\n  got    {got!r:.900}\n  wanted {wanted!r:.300}"),
              flush=True)

    def program(name, source, encoding="utf-8"):
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_bytes(source.encode(encoding))

    version = json.loads((ROOT / "package.json").read_text())["version"]
    check("version", call(["--version"]), (0, version + "\n", ""))
    code, out, err = call(["doctor"])
    compiler = "missing" not in out
    print(out.strip())
    if not compiler and not options.no_native:
        check("a C compiler is present", False, True)
    ways = [("direct", [])] + ([("native", ["--native"])] if compiler and not options.no_native else [])
    program("files.yavr", FILES)
    program("sums.yavr", SUMS)
    program("args.yavr", 'print len(args()), arg(0, "-"), arg(1, "-"), arg(2, "-")\n')
    program("lines.yavr", 'print lines()\n')
    program("crlf.yavr", 'fn double(n: Int) -> Int:\r\n    return n * 2\r\nprint double(4)\r\n')
    program("fault.yavr", 'print "before"\nprint 1 / int(arg(0, "0"))\n')
    program("endless.yavr", "fn f(n: Int) -> Int:\n    return 1 + f(n + 1)\nprint f(0)\n")
    program("wait.yavr", "a = now()\nsleep(1)\nprint now() - a >= 1 and now() - a < 5\n")
    program("client.yavr", CLIENT)
    program("server.yavr", SERVER)
    program(NAME + ".yavr", 'print "found"\n')
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Echo)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    address = f"http://127.0.0.1:{server.server_port}"
    sums = {}
    def programs(way, flags):
        folder = root / way
        folder.mkdir()
        (folder / "a.txt").write_text("x")
        run = lambda name, *args, **more: call([*flags, str(Path("..") / name), *args], cwd=folder, **more)
        check(way + ": folders and files", run("files.yavr"), (0, FILES_OUT, ""))
        got = run("sums.yavr")
        check(way + ": deep calls, lists and numbers", got, lambda r: r[0] == 0 and r[1].startswith("5000 3247 288889\n"))
        sums[way] = got
        words = [NAME, 'a "b" \\', ""]
        check(way + ": arguments", run("args.yavr", *words), (0, "3 " + " ".join(words) + "\n", ""))
        check(way + ": input lines", run("lines.yavr", data="a\né 🌱\n"), (0, "[a, é 🌱]\n", ""))
        check(way + ": Windows input lines", run("lines.yavr", data="a\r\nb\r\n"), (0, "[a, b]\n", ""))
        check(way + ": Windows source lines", run("crlf.yavr"), (0, "8\n", ""))
        check(way + ": Unicode file name", run(NAME + ".yavr"), (0, "found\n", ""))
        check(way + ": a stopped program", run("fault.yavr")[:2], (3, "before\n"))
        check(way + ": endless calls stop", run("endless.yavr"), lambda r: r[0] == 3 and "Recursion limit" in r[2])
        check(way + ": waiting", run("wait.yavr"), (0, "true\n", ""))
        check(way + ": web requests", run("client.yavr", address), (0,
              '200 text/plain GET /tea?x=1 - \n200 POST / a \\ "b" é 🌱\nline\n'
              "GET /1 - \nUse an http or https address without spaces\nGET /2 - \nGET /3 - \n", ""))
        with socket.create_server(("127.0.0.1", 0)) as free:
            port = str(free.getsockname()[1])
        child = subprocess.Popen([*command, *flags, str(root / "server.yavr"), port], env=environment,
                                 stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        answers = []
        # Say what went wrong instead of waiting for a service that has ended.
        limit = time.monotonic() + 60
        for path, data in (("/a%20b", None), ("/new", "é 🌱".encode() * 50000), ("/stop", None)):
            while child.poll() is None and time.monotonic() < limit:
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}{path}", data, 10) as reply:
                        answers.append(reply.read().decode())
                    break
                except OSError:
                    time.sleep(0.1)
        child.kill() if len(answers) < 3 else None
        said = child.communicate(timeout=20)[0].decode()
        check(way + ": a web service", (answers, said),
              (["GET /a b ", "POST /new " + "é 🌱" * 50000, "GET /stop "], ""))

    def tools():
        check("tests", call(["test", str(ROOT / "examples/apps/bounce.yavr")]), lambda r: r[0] == 0 and r[1].count("PASS") > 4)
        check("an app page", call(["build", str(ROOT / "examples/apps/bounce.yavr"), "--target", "app", "-o", "b.html"]),
              (0, "Built b.html\n", ""))
        for made in (True, False):
            check("an Android app" + ("" if made else " again with the same key"),
                  call(["build", str(ROOT / "examples/apps/bounce.yavr"), "--target", "android", "-o", "b.apk"]),
                  lambda r: r[0] == 0 and r[1].startswith("Built b.apk\n") and ("Made your signing key" in r[1]) == made)
        with zipfile.ZipFile(root / "b.apk") as package:
            check("the Android app holds the page", (package.testzip(), package.read("assets/app.html")),
                  (None, (root / "b.html").read_bytes()))
        for target, name in (("windows", "b.exe"), ("macos", "b.zip")):
            check(f"an app for {target}", call(["build", str(ROOT / "examples/apps/bounce.yavr"), "--target", target, "-o", name]),
                  (0, f"Built {name}\n", ""))
        with zipfile.ZipFile(root / "b.zip") as package:
            check("the Mac app holds the page", (package.testzip(), package.read("b.app/Contents/Resources/app.html")),
                  (None, (root / "b.html").read_bytes()))
        check("the Windows app holds the page", (root / "b.html").read_bytes() in (root / "b.exe").read_bytes(), True)
        check("the same page as the website", (root / "b.html").read_bytes() ==
              (ROOT / "docs/apps/bounce.html").read_bytes().replace(b"\r\n", b"\n"), True)
        if len(ways) > 1:
            ending = ".exe" if "windows" in out else ""
            check("build", call(["build", "sums.yavr", "-o", "sums"]), (0, f"Built sums{ending}\n", ""))
            # Under Wine the wrapper starts the program too.
            first = command[:-1] + [str(root / ("sums" + ending))]
            check("the built program", call([], before=first)[1], lambda text: text.startswith("5000 3247"))
        program("greet/greet.yavr", 'pub fn value() = "one"\n')
        program("app/main.yavr", "from greet import value\nprint value()\n")
        check("add a folder package", call(["add", "../greet"], cwd=root / "app")[0], 0)
        check("use the package", call(["main.yavr"], cwd=root / "app"), (0, "one\n", ""))
        git = shutil.which("git")
        if git:
            repo = root / "sized"
            program("sized/sized.yavr", 'pub fn size() = 7\n')
            for words in (["init", "-q"], ["add", "-A"], ["commit", "-qm", "x"], ["tag", "v1"]):
                subprocess.run([git, "-c", "user.name=x", "-c", "user.email=x@example.com", "-c", "core.autocrlf=false",
                                *words], cwd=repo, check=True, capture_output=True)
            address = repo.as_uri()
            check("add a git package", call(["add", address, "v1"], cwd=root / "app"), lambda r: r[0] == 0)
            program("app/two.yavr", "from sized import size\nprint size()\n")
            check("use the git package", call(["two.yavr"], cwd=root / "app"), (0, "7\n", ""))
        # The editor's address for a file must lead to the files beside it.
        program("editor/tea.yavr", "pub fn cups() = 2\n")
        page = (root / "editor/main.yavr").as_uri()
        if command[0].endswith("wine"):
            page = page.replace("file:///", "file:///z%3A/")
        text = "from tea import cups\nprint cups() + missing\n"
        messages = [{"id": 1, "method": "initialize", "params": {"capabilities": {}}},
                    {"method": "textDocument/didOpen", "params": {"textDocument":
                     {"uri": page, "languageId": "yavr", "version": 1, "text": text}}}]
        packed = [json.dumps({"jsonrpc": "2.0", **m}) for m in messages]
        reply = call(["lsp"], data="".join(f"Content-Length: {len(m)}\r\n\r\n{m}" for m in packed))[1]
        check("editor service", reply, lambda r: "renameProvider" in r and "\r\r" not in r)
        check("mistakes and other files in an editor", reply, lambda r: "E107" not in r
              and "Unknown name missing" in r and '"uri":"file:///' in r)
        # A program that never ends must still hear the debugger.
        program("editor/busy.yavr", "var n = 0\nwhile true:\n    n = (n + 1) % 10\n")
        busy = str(root / "editor/busy.yavr")
        if command[0].endswith("wine"):
            busy = "Z:" + busy.replace("/", "\\")
        with subprocess.Popen([*command, "dap"], cwd=root, env=environment, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL) as session:
            timer = threading.Timer(60, session.kill)
            timer.start()

            def ask(name, **given):
                body = json.dumps({"seq": 1, "type": "request", "command": name, "arguments": given}).encode()
                session.stdin.write(b"Content-Length: %d\r\n\r\n" % len(body) + body)
                session.stdin.flush()

            def until(wanted):
                while head := session.stdout.readline():
                    session.stdout.readline()
                    message = json.loads(session.stdout.read(int(head.split()[1])))
                    if wanted in (message.get("event"), message.get("command")):
                        return message
                return {}
            ask("launch", program=busy)
            ask("configurationDone")
            until("configurationDone")
            time.sleep(1)
            ask("pause")
            check("the debugger pauses a busy program", until("stopped").get("body", {}).get("reason"), "pause")
            ask("stackTrace")
            frame = (until("stackTrace").get("body", {}).get("stackFrames") or [{}])[0]
            check("the debugger names the file", frame.get("source", {}).get("path", "").lower(), busy.lower())
            ask("continue")
            ask("disconnect")
            check("the debugger ends a busy program", session.wait(), 0)
            timer.cancel()

    # The groups do not depend on each other.
    with ThreadPoolExecutor() as pool:
        for job in [pool.submit(programs, *way) for way in ways] + [pool.submit(tools)]:
            job.result()
    if len(sums) == 2:
        check("both ways give the same numbers", sums["native"], sums["direct"])
    server.shutdown()
    shutil.rmtree(root, ignore_errors=True)
    print("All checks passed" if not failures else f"{failures} failed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
