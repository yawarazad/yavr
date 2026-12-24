"""Exercise the packaged host with no JavaScript runtime on PATH.

A temporary compiler fixture deliberately returns incorrect compiled results.
The production command has no switch that changes results.
"""
import json
import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def verify_targets(cli, root):
    scratch = root / "target scratch"
    tools = root / "native tools"
    scratch.mkdir()
    tools.mkdir()
    cc = shutil.which(os.getenv("CC") or "cc")
    assert cc
    for name in ["as", "ld", "ld.lld"]:
        if shutil.which(name):
            (tools / name).symlink_to(shutil.which(name))
    env = {"CC": cc, "PATH": str(tools), "TMPDIR": str(scratch)}
    assert not shutil.which("node", path=env["PATH"])
    assert not shutil.which("python3", path=env["PATH"])
    both = ["--targets", "native,wasm"]
    tests = ["test", "split.yavr", *both]

    def check(args, status=0, compiler=cc):
        p = subprocess.run([cli, *args, "--json"], env={**env, "CC": compiler},
                           cwd=root, capture_output=True, text=True, timeout=12)
        assert p.returncode == status, (p.returncode, p.stdout, p.stderr)
        assert not (p.stdout if status else p.stderr)
        assert not list(scratch.iterdir()), list(scratch.iterdir())
        return json.loads(p.stderr if status else p.stdout)

    assert check(["doctor", "--verify"])["verified"] == ["interpreter", "native", "wasm"]
    for name, count in [("split", 3), ("signal", 6)]:
        shutil.copyfile(ROOT / "examples/portable" / (name + ".yavr"), root / (name + ".yavr"))
        report = check(["test", name + ".yavr", *both])
        assert report["checked"] == {"native": count, "wasm": count}
        assert report["wasmEngine"] == "wasm3 0.9.0"
    assert check(tests, 2, "/no-such-compiler")["code"] == "E203"
    assert check(tests, 2, "/bin/false")["code"] == "E201"
    assert check(["test", "split.yavr", *both, "--case", "unknown"], 2)["code"] == "E203"

    edge = root / "edge.yavr"
    edge.write_text("""pub fn minimum() = -9223372036854775808
pub fn guarded(x) = x == 0 or 20 / x > 3
pub fn identity(x: Int) = x
pub fn rem(x) = x % -1
test "integer bounds and boolean results":
    assert identity(minimum()) == minimum()
    assert identity(9223372036854775807) == 9223372036854775807
    assert rem(minimum()) == 0
    assert guarded(0)
    assert not guarded(9)
""")
    assert check(["test", edge, *both])["calls"] == 8

    # Inject only at the external CC boundary in this temporary test folder.
    # The requested module remains real and unmodified in the web worker.
    adapter = root / "fixture"
    behaviour = root / "behaviour"
    started = root / "started"
    adapter.write_text(f"#!{sys.executable}\n" + """
import os, sys, pathlib
mode = pathlib.Path("behaviour").read_text()
args = sys.argv[1:]
path = pathlib.Path(next(a for a in args if a.endswith("program.c")))
code = path.read_text()
needle = "int32_t YavrProbe_share(int n,const int64_t *a,int64_t *out){"
assert needle in code
if mode=="missing":
    code = code.replace(needle,needle.replace("Probe_share","Hidden_share"))
else:
    patch={
        "wrong": "*out=333;return 0;",
        "fault": "return 1;",
        "loop": 'fclose(fopen("started","w")); volatile int spin=1;while(spin){}'
    }[mode]
    code = "#include <stdio.h>\\n" + code.replace(needle,needle+patch)
path.write_text(code)
""" + f"\nos.execv({cc!r}, [{cc!r}, *args])\n")
    adapter.chmod(0o755)
    behaviour.write_text("wrong")
    bad = check(tests, 1, adapter)
    assert bad["expected"] == "334" and bad["actual"] == {"native": "333", "wasm": "334"}
    assert bad["arguments"] == ["1000", "0", "3", "0"] and bad["different"] == ["native"]
    assert check(bad["replay"], 1, adapter) == bad
    assert check(bad["replay"])["calls"] == 1
    for mode, reason in [("fault", "arithmetic"), ("missing", "missing-export"), ("loop", "timeout")]:
        behaviour.write_text(mode)
        err = check([*tests, "--timeout-ms", "100"], 3, adapter)
        assert err["actual"]["native"] == {"error": reason}, err
    started.unlink()
    # Interrupt the parent during execution and check cleanup before returning.
    with subprocess.Popen([cli, *tests, "--timeout-ms", "6000"], cwd=root, env={**env, "CC": adapter},
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE) as p:
        deadline = time.monotonic() + 5
        while not started.exists() and time.monotonic() < deadline and p.poll() is None:
            time.sleep(.02)
        assert started.exists(), "The fixture did not reach its loop"
        p.send_signal(signal.SIGINT)
        _, err = p.communicate(timeout=3)
        assert p.returncode != 0 and b"cancelled" in err, err
    assert not list(scratch.iterdir())
    print("Packaged checks passed. Bounds, replay, worker faults, deadlines and cancellation verified.")
