"""Close Phase 3: build everything from a clean checkout and use it offline.

    python3 toolchain/acceptance.py [--seconds 60] [--working-tree] [--report FILE]

The first step copies the committed files to a new folder and fetches the two
pinned source archives, or reuses them from .build after checking them. All
later steps run without a network, in a namespace that has only loopback.
--working-tree includes changes that are not committed yet.
"""
import argparse
import http.client
import json
import os
from pathlib import Path
import platform
import shutil
import signal
import socket
import statistics
import subprocess
import sys
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
REPORT = {}


def note(name, **values):
    REPORT[name] = values
    print("PASS", name, *(f"{k}={v}" for k, v in values.items()), flush=True)


def run(*command, status=0, **options):
    p = subprocess.run([str(c) for c in command], capture_output=True, text=True, timeout=300, **options)
    if p.returncode != status:
        raise SystemExit(f"{command} returned {p.returncode}\n{p.stdout}{p.stderr}")
    return p.stderr if status else p.stdout


def checkout(target, working_tree):
    if not working_tree:
        run("git", "clone", "-q", "--no-hardlinks", ROOT, target)
        return run("git", "rev-parse", "HEAD", cwd=target).strip()
    names = run("git", "ls-files", "-co", "--exclude-standard", "-z", cwd=ROOT).split("\0")
    for name in filter(None, names):
        if (ROOT / name).exists():
            (target / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(ROOT / name, target / name)
    return "working tree"


class Service:
    def __init__(self, command, folder):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.process = subprocess.Popen([*map(str, command), str(self.port)], cwd=folder,
                                        stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        for _ in range(200):
            try:
                socket.create_connection(("127.0.0.1", self.port), 1).close()
                return
            except OSError:
                time.sleep(0.05)
        raise SystemExit("The service did not start")

    def send(self, method, path, body=None, timeout=20):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=timeout)
        try:
            c.request(method, path, body)
            r = c.getresponse()
            return r.status, r.read().decode()
        finally:
            c.close()

    def raw(self, data):
        with socket.create_connection(("127.0.0.1", self.port), 20) as s:
            s.sendall(data)
            s.shutdown(socket.SHUT_WR)
            answer = b""
            while chunk := s.recv(65536):
                answer += chunk
            return answer

    def memory(self):
        """Resident KiB of the service and any process under it."""
        total, wanted = 0, {self.process.pid}
        for path in sorted(Path("/proc").glob("[0-9]*"), key=lambda p: int(p.name)):
            try:
                fields = dict(l.split(":", 1) for l in (path / "status").read_text().splitlines() if ":" in l)
            except OSError:
                continue
            if int(path.name) in wanted or int(fields["PPid"]) in wanted:
                wanted.add(int(path.name))
                total += int(fields.get("VmRSS", "0 kB").split()[0])
        return total

    def stop(self, how=signal.SIGINT):
        self.process.send_signal(how)
        self.process.wait(10)


MALFORMED = [
    b"nonsense\r\n\r\n",
    b"GET /notes HTTP/1.1\r\nHost: x\r\nBad header\r\n\r\n",
    b"POST /notes HTTP/1.1\r\nHost: x\r\nContent-Length: -5\r\n\r\n",
    b"POST /notes HTTP/1.1\r\nHost: x\r\nContent-Length: 4\r\n\r\n\xff\xfe\xfd\xfc",
    b"GET /notes?find=%zz HTTP/1.1\r\nHost: x\r\n\r\n",
]


def load(service, seconds, workers=16):
    """Add, find and remove notes from many clients. Every tenth round is malformed."""
    problems, times, refused, lock = [], [], [0], threading.Lock()
    end = time.monotonic() + seconds

    def work(me):
        n = 0
        while time.monotonic() < end and not problems:
            n += 1
            try:
                if n % 10 == 0:
                    answer = service.raw(MALFORMED[n // 10 % len(MALFORMED)])
                    if not answer.startswith(b"HTTP/1.1 4"):
                        problems.append(("malformed", answer[:80]))
                    with lock:
                        refused[0] += 1
                word = f"w{me}x{n}"
                begun = time.perf_counter()
                status, body = service.send("POST", "/notes", (word + " é" * 60).encode())
                key = json.loads(body)["id"]
                found = json.loads(service.send("GET", "/notes?find=" + word)[1])
                gone = service.send("DELETE", f"/notes/{key}")[0]
                took = (time.perf_counter() - begun) * 1000 / 3
                if status != 201 or gone != 200 or [f["id"] for f in found if f["text"].startswith(word + " ")] != [key]:
                    problems.append((status, gone, found))
                with lock:
                    times.append(took)
            except Exception as e:
                problems.append(repr(e))

    threads = [threading.Thread(target=work, args=(i,)) for i in range(workers)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    if problems:
        raise SystemExit(f"Load failed: {problems[:3]}")
    return times, refused[0]


def sustained(name, command, client, folder, seconds):
    folder.mkdir()
    service = Service(command, folder)
    base = f"http://127.0.0.1:{service.port}"
    assert run(*client, "add", "Buy tea", base) == "Added\n"
    load(service, max(3, seconds / 6))
    warm = service.memory()
    times, refused = load(service, seconds)
    after = service.memory()
    assert max(times) < 1000, f"{name} kept a client waiting for {max(times)} ms"
    assert after < warm * 1.25 + 2048, f"{name} grew from {warm} to {after} KiB"
    assert run(*client, "list", "", base) == "1. Buy tea\n"
    service.stop()
    again = Service(command, folder)
    base = f"http://127.0.0.1:{again.port}"
    assert run(*client, "find", "TEA", base) == "1. Buy tea\n"
    assert run(*client, "remove", "9", base) == "No note 9\n"
    again.stop()
    note(name, requests=len(times) * 3, seconds=seconds, malformed=refused,
         median_ms=round(statistics.median(times), 2),
         p99_ms=round(statistics.quantiles(times, n=100)[98], 2),
         slowest_ms=round(max(times)), warm_kib=warm, after_kib=after)


def offline(tree, seconds):
    for host in ("1.1.1.1", "140.82.121.4"):
        try:
            socket.create_connection((host, 443), 2)
        except OSError:
            continue
        raise SystemExit("This step must run without a network")
    note("no network")
    begun = time.monotonic()
    run(sys.executable, "toolchain/build.py", cwd=tree)
    yavr = tree / ".build/yavr"
    note("command line built from the checkout", seconds=round(time.monotonic() - begun, 1),
         version=run(yavr, "--version").strip())
    work = tree / ".build/acceptance"
    work.mkdir()
    os.environ["XDG_CACHE_HOME"] = str(work / "cache")

    # Packages come from the lock file. An edited copy is refused, then restored.
    examples = tree / "examples/packages"
    stock = examples / "stock"
    before = run(yavr, "main.yavr", cwd=stock)
    copy = stock / "packages/table/table.yavr"
    original = copy.read_bytes()
    copy.write_bytes(original + b"\n# edited\n")
    refused = run(yavr, "main.yavr", cwd=stock, status=2)
    assert "table" in refused, refused
    shutil.rmtree(stock / "packages")
    run(yavr, "install", cwd=stock)
    assert copy.read_bytes() == original
    run(yavr, "build", "main.yavr", "-o", work / "stock", cwd=stock)
    assert run(yavr, "main.yavr", cwd=stock) == before == run(work / "stock", cwd=stock)
    note("packages restored and built from the lock file")

    service, client = (tree / "examples/service" / n for n in ("main.yavr", "client.yavr"))
    for file in (service, client):
        run(yavr, "test", file)
        run(yavr, "build", file, "-o", work / file.stem)
    sustained("native service under load", [work / "main"], [work / "client"], work / "one", seconds)
    sustained("service from source under load", [yavr, service], [yavr, client], work / "two", max(5, seconds // 3))

    # A database through its C library, with programs killed while they write.
    expenses = tree / "examples/database/expenses.yavr"
    data = work / "money.db"
    run(yavr, "test", expenses)
    run(yavr, "build", expenses, "-o", work / "expenses")
    done = killed = 0
    begun = time.monotonic()
    for i in range(20):
        run(work / "expenses", data, "list")
        run(work / "expenses", work / "other.db", "add", "x", "1")
    usual = (time.monotonic() - begun) / 40
    for i in range(200):
        p = subprocess.Popen([work / "expenses", data, "add", f"n{i}", "1"], stdout=subprocess.PIPE, text=True)
        if i % 2:
            time.sleep(usual * 2 * (i % 20) / 20)
            p.send_signal(signal.SIGKILL if i % 4 == 1 else signal.SIGINT)
        out = p.communicate()[0]
        done += out == f"Added n{i}\n"
        killed += p.returncode < 0
    total = run(work / "expenses", data, "list").splitlines()
    names = [line.split()[0] for line in total[:-1]]
    assert len(set(names)) == len(names) and done <= len(names) <= 200, (done, len(names))
    assert killed, "No program was interrupted"
    assert run(yavr, expenses, data, "list").splitlines() == total
    note("SQLite survives interrupted programs", programs=200, interrupted=killed, confirmed=done, stored=len(names))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--seconds", type=int, default=60)
    parser.add_argument("--working-tree", action="store_true")
    parser.add_argument("--report", type=Path)
    parser.add_argument("--offline", type=Path, help=argparse.SUPPRESS)
    options = parser.parse_args()
    if options.offline:
        offline(options.offline, options.seconds)
        (options.offline / "acceptance.json").write_text(json.dumps(REPORT))
        raise SystemExit
    with tempfile.TemporaryDirectory(prefix="yavr-acceptance-") as folder:
        tree = Path(folder) / "yavr"
        tree.mkdir()
        source = checkout(tree, options.working_tree)
        (tree / ".build").mkdir()
        kept = [p for p in (ROOT / ".build").glob("*.tar.*") if p.is_file()]
        for archive in kept:
            shutil.copy2(archive, tree / ".build")
        if len(kept) < 2:
            run(sys.executable, "toolchain/build.py", cwd=tree)
            (tree / ".build/yavr").unlink()
        note("clean checkout", source=source)
        command = [sys.executable, str(tree / "toolchain/acceptance.py"), "--offline", str(tree),
                   "--seconds", str(options.seconds)]
        inside = 'ip link set lo up && exec "$@"'
        subprocess.run(["unshare", "-rn", "sh", "-c", inside, "sh", *command], check=True)
        steps = {**REPORT, **json.loads((tree / "acceptance.json").read_text())}
        result = {"platform": platform.platform(), "python": platform.python_version(), "steps": steps}
        if options.report:
            options.report.write_text(json.dumps(result, indent=2) + "\n")
        print("Phase 3 acceptance passed")
