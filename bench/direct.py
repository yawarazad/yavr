"""Time ./yavr running a source file against its native build and Python.

    python3 bench/direct.py PATH_TO_YAVR

Each sample is a new process that includes startup. It uses the workloads of
the main suite, and prints medians in milliseconds.
"""
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
yavr = str(Path(sys.argv[1]).resolve())
with tempfile.TemporaryDirectory() as folder:
    script = Path(folder) / "work.yavr"
    script.write_text((ROOT / "work.yavr").read_text() + '\nprint work(int(arg(0, "8")))\n')
    native = str(Path(folder) / "native")
    subprocess.run([yavr, "build", str(ROOT / "work.yavr"), "--entry", "work", "-o", native],
                   check=True, capture_output=True)
    commands = {"yavr FILE": [yavr, str(script)], "native": [native],
                "Python " + sys.version.split()[0]: [sys.executable, str(ROOT / "work.py")]}
    for n in (8, 28, 50000, 1000000):
        times, answers = {name: [] for name in commands}, set()
        for _ in range(31):
            for name, command in commands.items():
                start = time.perf_counter()
                run = subprocess.run([*command, str(n)], capture_output=True, text=True, check=True)
                times[name].append((time.perf_counter() - start) * 1000)
                answers.add(run.stdout.strip())
        assert len(answers) == 1, answers
        print(n, *(f"{name}: {statistics.median(t):.1f}" for name, t in times.items()), sep="  ")
