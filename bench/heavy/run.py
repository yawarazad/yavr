"""Compare native YAVR with C on longer work than the main suite.

    python3 bench/heavy/run.py PATH_TO_YAVR

Both sides use the same C compiler and -O3. Prints the median milliseconds of
seven runs of each program, startup included.
"""
import os
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WORK = {"fib": 38, "loop": 200_000_000, "sieve": 5_000_000, "map": 2_000_000, "text": 200_000, "sum": 100}
yavr, cc = str(Path(sys.argv[1]).resolve()), os.environ.get("CC", "cc")


def build(folder, name, *flags):
    out = Path(folder) / (name + "-c" + "".join(flags))
    subprocess.run([cc, "-std=gnu11", "-O3", *flags, ROOT / (name + ".c"), "-o", out], check=True)
    return out


def median(command):
    times = []
    for _ in range(7):
        start = time.perf_counter()
        output = subprocess.run(command, capture_output=True, text=True, check=True).stdout
        times.append((time.perf_counter() - start) * 1000)
    return statistics.median(times), output


with tempfile.TemporaryDirectory() as folder:
    for name, size in WORK.items():
        native = Path(folder) / name
        subprocess.run([yavr, "build", ROOT / (name + ".yavr"), "-o", native], check=True, capture_output=True)
        c, expected = median([build(folder, name), str(size)])
        ours, answer = median([native, str(size)])
        assert answer == expected, name
        extra = ""
        if name == "loop":
            extra = f"  C with overflow checks {median([build(folder, name, '-DCHECKED'), str(size)])[0]:.0f}"
        print(f"{name:6} C {c:6.0f}  YAVR {ours:6.0f}  {ours / c:4.1f}x{extra}", flush=True)
