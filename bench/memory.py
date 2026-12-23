"""Compare the native memory workload built by the Alpha 10 and 11 archives on Linux."""
import json
import os
from pathlib import Path
import platform
import subprocess
import tempfile
import time

from cli import sha, unpack

SOURCE = Path(__file__).parent.resolve() / "memory/main.yavr"
VERSIONS = ("alpha.10", "alpha.11")
INTERVAL = 0.025


def measure(binary, count, version):
    # Sample the native program directly. Neither the compiler nor Python
    # contributes to the resident set reported by the kernel for this PID.
    samples = []
    start = time.monotonic_ns()
    with subprocess.Popen([binary, str(count)], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          text=True, stdin=subprocess.DEVNULL) as proc:
        status = Path(f"/proc/{proc.pid}/status")
        while True:
            try:
                proc.wait(timeout=INTERVAL)
                break
            except subprocess.TimeoutExpired:
                elapsed = (time.monotonic_ns() - start) // 1_000_000
                if elapsed > 30000:
                    proc.kill()
                    raise TimeoutError(binary)
                for line in status.read_text().splitlines():
                    if line.startswith("VmRSS:"):
                        samples.append([elapsed, int(line.split()[1])])
                        break
        stdout, stderr = proc.communicate()
        duration = time.monotonic_ns() - start
    if version == "alpha.10" and count == 1_000_000:
        assert proc.returncode == 3 and "Allocation limit exceeded" in stderr and not stdout
    else:
        assert proc.returncode == 0 and not stderr, stderr
        assert stdout == f"8 Some([entry, 0]) Some([entry, {count - 1}])\n", stdout
    return dict(version=version, updates=count, status=proc.returncode,
                stdout=stdout.strip(), stderr=stderr.strip(), elapsed_ns=duration,
                samples_ms_kib=samples)


def run(root):
    cc = os.environ.get("CC") or "cc"
    cpu = next(line.split(":", 1)[1].strip() for line in Path("/proc/cpuinfo").read_text().splitlines()
               if line.startswith("model name"))
    builds = {}
    for version in VERSIONS:
        builds[version] = unpack(root, version)
        binary = root / (version + ".native")
        subprocess.run([root / version, "build", SOURCE, "-o", binary],
                       cwd=root, check=True, stdout=subprocess.DEVNULL, timeout=30)
        builds[version]["native_sha256"] = sha(binary.read_bytes())
    runs = []
    for trial in range(3):
        for count in (100_000, 1_000_000):
            for version in (VERSIONS if trial % 2 == 0 else reversed(VERSIONS)):
                runs.append(measure(root / (version + ".native"), count, version))
    return dict(cpu=cpu, platform=platform.platform(),
                compiler=subprocess.check_output([cc, "--version"], text=True).splitlines()[0],
                flags=["-std=c11", "-O3"], interval_ms=INTERVAL * 1000,
                source_sha256=sha(SOURCE.read_bytes()), builds=builds, runs=runs)


if __name__ == "__main__":
    if platform.system() != "Linux" or platform.machine() != "x86_64" or not __debug__:
        raise SystemExit("Run on Linux x86-64 with Python assertions enabled.")
    with tempfile.TemporaryDirectory() as folder:
        print(json.dumps(run(Path(folder)), indent=2))
