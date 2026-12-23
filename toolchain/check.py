"""Smoke-test the distributable outside the repository, including with an empty PATH."""
import argparse
from pathlib import Path
import subprocess
import tempfile
import os
import ctypes
import json
import shutil
import socket
import time
from test_targets import verify_targets

ROOT = Path(__file__).resolve().parents[1]


def check(binary):
    with tempfile.TemporaryDirectory(prefix="yavr test ") as directory:
        root = Path(directory)
        cli = root / "yavr"
        shutil.copy2(binary, cli)

        def run(*args, cc=False, data="", status=0):
            env = os.environ.copy() if cc else {"PATH": ""}
            p = subprocess.run([cli, *args], input=data, text=True, cwd=root, env=env,
                               capture_output=True, timeout=15)
            if p.returncode != status:
                raise RuntimeError(f"{args} returned {p.returncode} {p.stdout} {p.stderr}")
            return p.stderr if status else p.stdout

        assert json.loads(run("doctor", "--json"))["found"] is False
        assert run("-", data='print "YAVR 🌱"') == "YAVR 🌱\n"
        assert run("new", "test dir").startswith("Created")
        run("new", "test dir", status=2)
        project = "test dir/main.yavr"
        assert run(project, "世界") == "Hello, 世界!\n"
        assert run("check", project) == "OK\n"
        assert "PASS" in run("test", project)
        assert len(json.loads(run("inspect", project, "--json"))["files"]) == 2
        assert run("-", data='print 1 / 0', status=3)
        assert run("test", "-", data='test "no":\n    assert false', status=1)
        assert run("examples.yavr", status=2)
        assert run(ROOT / "examples/lines.yavr", data="red\nblue\n") == "1. red\n2. blue\n"
        receipt = ROOT / "examples/receipt.yavr"
        expected = "Tea 50\nToast 30\nTotal 80\n"
        assert run(receipt) == expected
        assert run("test", receipt) == "PASS two teas\n"
        info = json.loads(run("inspect", receipt, "--json"))["files"][0]
        assert info["records"][0]["fields"][1] == {
            "name": "price", "type": "Int", "line": 3, "column": 5}
        assert info["functions"][0]["parameters"] == [{"name": "item", "type": "Item"}]
        mistake = receipt.read_text().replace("item.price", "item.prcie")
        problem = json.loads(run("check", "-", "--json", data=mistake, status=2))
        assert (problem["code"], problem["line"], problem["column"]) == ("E102", 7, 26)
        run("build", receipt, "-o", "receipt", cc=True)
        assert subprocess.check_output([root / "receipt"], env={"PATH": ""}, text=True) == expected
        frequency = ROOT / "examples/frequency.yavr"
        counts = "tea 3\ncafé 2\nचाय 1\n"
        assert run(frequency) == counts
        assert run(frequency, "🍵 tea 🍵") == "🍵 2\ntea 1\n"
        assert run("test", frequency) == "PASS count repeated words\n"
        info = json.loads(run("inspect", frequency, "--json"))["files"][0]
        assert info["functions"][0]["result"] == "Map<Text,Int>"
        bad_key = frequency.read_text().replace("counts.get(word)", "counts.get(0)")
        problem = json.loads(run("check", "-", "--json", data=bad_key, status=2))
        assert (problem["code"], problem["line"], problem["column"]) == ("E102", 4, 26)
        run("build", frequency, "-o", "frequency", cc=True)
        assert subprocess.check_output([root / "frequency"], env={"PATH": ""}, text=True) == counts
        prices = ROOT / "examples/prices.yavr"
        bill = "Service 1.01\nEach 5.53\n"
        assert run(prices) == bill
        assert run("test", prices) == "PASS half cents round away from zero\nPASS two guests\n"
        info = json.loads(run("inspect", prices, "--json"))["files"][0]
        assert info["functions"][0]["result"] == "Decimal"
        assert run("run", "-", data='print parse_decimal("-9223372036854.775808"), 0.1 + 0.2') == \
            "Some(-9223372036854.775808) 0.3\n"
        for expression, code, status in [
            ("1 + 0.1", "E102", 2), ("1.0 / 0.0", "R001", 3),
            ("9223372036854.775807 + 0.000001", "R001", 3), ("round(1.0, 7)", "R003", 3),
        ]:
            error = json.loads(run("run", "-", "--json", data="print " + expression, status=status))
            assert (error["code"], error["line"]) == (code, 1)
        run("build", prices, "-o", "prices", cc=True)
        assert subprocess.check_output([root / "prices"], env={"PATH": ""}, text=True) == bill
        measure = ROOT / "examples/measure.yavr"
        diagonal = "Diagonal 1.442 m\n"
        assert run(measure) == diagonal
        assert run("test", measure) == "PASS three by four\nPASS round the measurement for display\n"
        info = json.loads(run("inspect", measure, "--json"))["files"][0]
        assert info["functions"][0]["result"] == "Float"
        assert run("run", "-", data='print parse_float("1e309"), 0.1f + 0.2f, 5e-324f, trunc(-3.5f)') == \
            "None 0.30000000000000004 5e-324 -3\n"
        for expression, code, status in [
            ("1f + 1.0", "E102", 2), ("1e309f", "E102", 2), ("1f / 0f", "R001", 3),
            ("1e308f * 2f", "R001", 3), ("sqrt(-1f)", "R001", 3), ("format_float(1f, 18)", "R003", 3),
        ]:
            error = json.loads(run("run", "-", "--json", data="print " + expression, status=status))
            assert (error["code"], error["line"]) == (code, 1)
        run("build", measure, "-o", "measure", cc=True)
        assert subprocess.check_output([root / "measure"], env={"PATH": ""}, text=True) == diagonal
        first = ROOT / "examples/first.yavr"
        values = "Some(42)\nSome(tea)\nSome(Book(title: Dune))\nNone\n"
        assert run(first) == values
        assert run("test", first) == "PASS keep the first value\nPASS empty list\n"
        assert "fn first<T>(items: List<T>) -> Option<T>" in run("inspect", first)
        info = json.loads(run("inspect", first, "--json"))["files"][0]
        generic, script = info["functions"]
        assert generic["typeParameters"] == ["T"] and "typeParameters" not in script
        assert generic["parameters"] == [{"name": "items", "type": "List<T>"}]
        assert generic["result"] == "Option<T>"
        mistake = first.read_text().replace("first([42, 7])", "first(42)")
        problem = json.loads(run("check", "-", "--json", data=mistake, status=2))
        assert (problem["code"], problem["line"], problem["column"]) == ("E102", 6, 13)
        run("build", first, "-o", "first", cc=True)
        assert subprocess.check_output([root / "first"], env={"PATH": ""}, text=True) == values
        readings = ROOT / "examples/readings.yavr"
        expected = "Ok(Total 42)\nErr(InvalidLine(number: 2, text: skip))\n"
        assert run(readings) == expected
        assert run("test", readings) == "PASS valid readings\nPASS first bad line\n"
        info = json.loads(run("inspect", readings, "--json"))["files"][0]
        assert info["functions"][1]["result"] == "Result<Int,InvalidLine>"
        assert info["functions"][2]["result"] == "Result<Text,InvalidLine>"
        mistake = readings.read_text().replace("Result<Text, InvalidLine>", "Result<Text, Text>")
        problem = json.loads(run("check", "-", "--json", data=mistake, status=2))
        assert (problem["code"], problem["line"], problem["column"]) == ("E102", 19, 41)
        run("build", readings, "-o", "readings", cc=True)
        assert subprocess.check_output([root / "readings"], env={"PATH": ""}, text=True) == expected
        for data, answer in [
            ("10\r\n-2\r\n", "Ok(Total 8)\n"),
            ("4\nbad\n9223372036854775807\n1\n", "Err(InvalidLine(number: 2, text: bad))\n"),
        ]:
            assert run(readings, "stdin", data=data) == answer
            assert subprocess.check_output([root / "readings", "stdin"], input=data, text=True,
                                           env={"PATH": ""}, timeout=5) == answer
        measurements = ROOT / "examples/measurements.yavr"
        assert run(measurements) == '{"count":3,"total":21.75}\n'
        assert run("test", measurements) == "PASS summary\nPASS first invalid token\n"
        info = json.loads(run("inspect", measurements, "--json"))["files"][0]
        assert info["functions"][0]["result"] == "Result<Json,JsonError>"
        mistake = measurements.read_text().replace("json_items(data)", "json_items(text)")
        problem = json.loads(run("check", "-", "--json", data=mistake, status=2))
        assert (problem["code"], problem["line"], problem["column"]) == ("E102", 4, 22)
        run("build", measurements, "-o", "measurements", cc=True)
        for data, answer in [
            ("[1.25, 3e1, -2]", '{"count":3,"total":29.25}\n'),
            ("[1,\n  2,]", "JsonError(line: 2, column: 5, message: Expected a JSON value)\n"),
        ]:
            assert run(measurements, "stdin", data=data) == answer
            assert subprocess.check_output([root / "measurements", "stdin"], input=data, text=True,
                                           env={"PATH": ""}, timeout=5) == answer
        # The five programs, without the playground's limits.
        programs = ROOT / "examples/programs"
        run("build", programs / "todo.yavr", "-o", "todo", cc=True)
        for command in ([cli, programs / "todo.yavr"], [root / "todo"]):
            (root / "todo.txt").unlink(missing_ok=True)
            for args in (["add", "Buy tea"], ["add", "Écrire"], ["done", "2"]):
                shown = subprocess.check_output([*command, *args], cwd=root, env={"PATH": ""}, text=True)
            assert shown == "1. [ ] Buy tea\n2. [x] Écrire\n"
            assert (root / "todo.txt").read_text() == "[ ] Buy tea\n[x] Écrire\n"
        (root / "broken.csv").write_bytes(b"\xff\xfe")
        assert run(programs / "sales.yavr", "broken.csv") == "broken.csv is not UTF-8 text\n"
        assert run(programs / "sales.yavr", "absent.csv") == "Cannot read absent.csv\n"
        assert run(programs / "calculator.yavr", "2 * (3 + 4)") == "2 * (3 + 4) = 14.0\n"
        assert run(programs / "adventure.yavr", data="up\ntake\ndown\ndown\n").endswith("You are out!\n")
        hits = "h GET / 200 1\n" * 6000
        assert run(programs / "logs.yavr", data=hits).startswith("6000 requests, 0 lines skipped\n")
        for name in ("todo", "sales", "logs", "calculator", "adventure", "organise", "remind", "links"):
            assert run("test", programs / (name + ".yavr")).count("PASS") == 3
        down = "fn down(n: Int) -> Int:\n    if n == 0:\n        return 0\n    return 1 + down(n - 1)\nprint 1\nprint down("
        assert run("-", data=down + "9000)") == "1\n9000\n"
        assert "Recursion limit exceeded" in run("-", data=down + "20000)", status=3)
        warned = json.loads(run("check", "-", "--json", data="total = 1\ntotl = 2\nprint total"))
        assert warned["warnings"][0]["message"] == "Unused variable totl. Did you mean total?"
        # Number work moves to the embedded WebAssembly engine.
        heavy = "t = 0\nfor i in range(3000000):\n    t += i % 7\nprint t\n"
        start = time.monotonic()
        assert run("-", data=heavy) == "8999994\n"
        assert time.monotonic() - start < 5
        os.environ["XDG_CACHE_HOME"] = str(root / "cache")
        for _ in range(2):
            assert run("--native", programs / "calculator.yavr", "2 * (3 + 4)", cc=True) == "2 * (3 + 4) = 14.0\n"
        # The C library is on every Linux computer.
        (root / "c.yavr").write_text('extern "libc.so.6" { fn atoi(text: Text) -> Int32 }\nprint atoi("42 cups")\n')
        assert run("c.yavr", cc=True) == "42\n"
        assert run("format", "-", data="print   1+2") == "print 1 + 2\n"
        # Folders, dates and waiting.
        mess = root / "mess"
        mess.mkdir()
        (mess / "é.pdf").write_text("x")
        assert run(programs / "organise.yavr", "mess", "--move") == "Moved 1 of 1\n"
        assert (mess / "Documents/é.pdf").read_text() == "x"
        remind = programs / "remind.yavr"
        assert run(remind, "add", "2020-02-29 09:00", "Leap").endswith("Sat 2020-02-29 09:00  Leap (now)\n")
        assert run(remind, "wait") == "Leap\nNothing left\n"
        # Add a folder package, run and build with it, then restore it.
        shutil.copytree(ROOT / "examples/packages/table", root / "table")
        shop = root / "shop"
        shop.mkdir()
        shutil.copy(ROOT / "examples/packages/stock/main.yavr", shop)
        def in_shop(*args, status=0):
            r = subprocess.run([cli, *args], cwd=shop, env={"PATH": ""}, capture_output=True, text=True)
            assert r.returncode == status, r.stdout + r.stderr
            return r.stdout + r.stderr
        in_shop("add", "../table")
        assert (shop / "yavr.lock").read_text() == (ROOT / "examples/packages/stock/yavr.lock").read_text()
        copy = shop / "packages/table/table.yavr"
        shutil.rmtree(root / "table")
        assert in_shop("main.yavr") == "Item    Left\nScones  3\nTea     12\n"
        copy.write_text(copy.read_text() + "\n")
        assert "changed after it was added" in in_shop("main.yavr", status=2)
        assert "has changes" in in_shop("remove", "table", status=2)
        assert "Install git" in in_shop("add", "https://example.com/other", status=2)
        # A service and its client, with the CLI answering and then calling.
        service = ROOT / "examples/service"
        assert run("test", service / "client.yavr").count("PASS") == 4
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = str(probe.getsockname()[1])
        curl = shutil.which("curl")
        path = {"PATH": str(Path(curl).parent) if curl else ""}
        with subprocess.Popen([cli, service / "main.yavr", port], cwd=root, env={"PATH": ""},
                              stdout=subprocess.DEVNULL) as server:
            try:
                for _ in range(200):
                    try:
                        socket.create_connection(("127.0.0.1", int(port))).close()
                        break
                    except OSError:
                        time.sleep(.02)
                def client(*args):
                    command = [cli, service / "client.yavr", *args, f"http://127.0.0.1:{port}"]
                    return subprocess.check_output(command, cwd=root, env=path, text=True)
                for bad in (b"nonsense\r\n\r\n", b"GET /../x HTTP/1.0\r\n\r\n"):
                    with socket.create_connection(("127.0.0.1", int(port))) as s:
                        s.sendall(bad)
                        assert s.recv(100).startswith(b"HTTP/1.1 400 ")
                if curl:
                    assert client("add", "Café & tea") == "Added\n"
                    assert client("find", "É & T") == "No notes\n"
                    assert client("find", "& T") == "1. Café & tea\n"
                    assert "Café" in (root / "notes.json").read_text()
                    assert client("remove", "1") == "No notes\n"
            finally:
                server.kill()
        # The portable ABI exposes a concrete function. Its implementation
        # can call a generic helper whose specialized signature is portable.
        (root / "wrappers.yavr").write_text(
            'fn keep<T>(value: T) -> T = value\n'
            'pub fn answer(n: Int) -> Int = keep(n) + 1\n'
            'test "wrapper":\n    assert answer(41) == 42\n'
        )
        replay = json.loads(run("test", "wrappers.yavr", "--targets", "native,wasm", "--json", cc=True))
        assert replay["checked"] == {"native": 1, "wasm": 1}
        # The negative case propagates before reaching the exported call.
        (root / "recovery.yavr").write_text(
            'pub fn twice(n: Int) -> Int = n * 2\n'
            'fn read(n: Int) -> Result<Int, Text>:\n'
            '    if n < 0:\n        return Err("negative")\n    return Ok(n)\n'
            'fn wrap(n: Int) -> Result<Int, Text> = Ok(twice(read(n)?))\n'
            'test "recovery":\n    assert wrap(-1) == Err("negative")\n    assert wrap(3) == Ok(6)\n'
        )
        replay = json.loads(run("test", "recovery.yavr", "--targets", "native,wasm", "--json", cc=True))
        assert replay["calls"] == 1 and replay["checked"] == {"native": 1, "wasm": 1}
        workload = ROOT / "bench/memory/main.yavr"
        assert run(workload) == "8 Some([entry, 0]) Some([entry, 95])\n"
        run("build", workload, "-o", "memory", cc=True)
        million = subprocess.check_output([root / "memory", "1000000"], env={"PATH": ""},
                                          text=True, timeout=15)
        assert million == "8 Some([entry, 0]) Some([entry, 999999])\n"
        repeat = ROOT / "examples/commands/repeat.yavr"
        assert run(repeat, "Kai", "--times", "2", "--loud") == "KAI\nKAI\n"
        schema = json.loads(run(repeat, "--schema"))
        assert schema == json.loads(run("inspect", repeat, "--json"))["inputs"]
        for name in ("signal", "split"):
            src = ROOT / "examples/portable" / (name + ".yavr")
            assert "PASS" in run("test", src)
            run("build", src, "--target", "wasm")
            raw = (root / (name + ".wasm")).read_bytes()
            assert raw.startswith(b"\x00asm")
            run("build", src, "--target", "wasm", status=2)
            assert (root / (name + ".wasm")).read_bytes() == raw
        run("build", project, "-o", "demo", status=2)
        run("build", project, "-o", "demo", cc=True)
        assert subprocess.check_output([root / "demo", "🌎"], env={"PATH": ""}, text=True) == "Hello, 🌎!\n"
        run("build", project, "-o", "demo", cc=True, status=2)
        run("build", src, "--target", "lib", cc=True)
        library = ctypes.CDLL(str(root / "split.so"))
        value = ctypes.c_int64()
        library.yavr_share.argtypes = [ctypes.c_int64]*4 + [ctypes.POINTER(ctypes.c_int64)]
        assert library.yavr_share(1000, 0, 3, 0, ctypes.byref(value)) == 0 and value.value == 334
        assert library.yavr_share(1000, 0, 0, 0, ctypes.byref(value)) == 1 and value.value == 334
        verify_targets(cli, root)
        print("Standalone CLI passed. Node-free commands, web modules, native programs and libraries verified.")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Enable Python assertions to run these checks.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path, nargs="?", default=ROOT / ".build/yavr")
    check(parser.parse_args().binary.resolve())
