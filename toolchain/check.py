"""Smoke-test the distributable outside the repository, including with an empty PATH."""
import argparse
from pathlib import Path
import subprocess
import tempfile
import os
import ctypes
import json
import shutil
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
