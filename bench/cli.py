"""Compare both published Linux CLIs, including startup. Writes JSON on stdout."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import platform
import random
import shutil
import statistics
import subprocess
import tarfile
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
DOWNLOAD = ROOT / 'docs/downloads'
WARMUP = 3
SEED = 818
PROGRAMS = {
    'hello': ['examples/hello.yavr'],
    'check': ['check', 'examples/portable/signal.yavr'],
    'inspect': ['inspect', 'examples/portable/split.yavr', '--json'],
    'test': ['test', 'examples/portable/signal.yavr'],
    'wasm': ['build', 'examples/portable/signal.yavr', '--target', 'wasm', '-o', 'signal.wasm'],
    'cross': ['test', 'examples/portable/signal.yavr', '--targets', 'native,wasm', '--json'],
}
VERSIONS = ['alpha.7', 'alpha.8']


def sha(data):
    return hashlib.sha256(data).hexdigest()


def unpack(directory, version):
    name = f'yavr-0.1.0-{version}-linux-x86_64'
    archive = DOWNLOAD / (name + '.tar.xz')
    digest = sha(archive.read_bytes())
    assert digest == Path(str(archive) + '.sha256').read_text().split()[0]
    with tarfile.open(archive) as tar:
        raw = tar.extractfile(name + '/yavr').read()
    exe = directory / version
    exe.write_bytes(raw)
    exe.chmod(0o755)
    assert subprocess.check_output([exe, '--version']).decode().strip() == '0.1.0-' + version
    return dict(archive_bytes=archive.stat().st_size, archive_sha256=digest, binary_bytes=len(raw))


def run(directory, rounds):
    packages = {v: unpack(directory, v) for v in VERSIONS}
    cases = {}
    for filename in ('examples/hello.yavr', 'examples/portable/signal.yavr', 'examples/portable/split.yavr'):
        dest = directory / filename
        dest.parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(ROOT / filename, dest)
        cases[filename] = sha(dest.read_bytes())
    cpu = next((s.split(':', 1)[1].strip() for s in Path('/proc/cpuinfo').read_text().splitlines()
                if s.startswith('model name')), 'unknown')
    cc = os.getenv('CC') or 'cc'
    compiler = subprocess.check_output([cc, '--version']).decode().splitlines()[0]
    out = dict(cpu=cpu, os=platform.platform(), compiler=compiler, rounds=rounds, warmups=WARMUP,
               seed=SEED, packages=packages, sources=cases, workloads={})
    rng = random.Random(SEED)
    for name, command in PROGRAMS.items():
        versions = list(VERSIONS if name != 'cross' else VERSIONS[1:])
        samples = {v: [] for v in versions}
        expected = None
        order = []
        for i in range(WARMUP + rounds):
            rng.shuffle(versions)
            if i >= WARMUP:
                order.append(versions[0])
            for version in versions:
                argv = [directory / version, *command]
                start = time.perf_counter_ns()
                result = subprocess.run(argv, cwd=directory, stdin=subprocess.DEVNULL, capture_output=True,
                                        check=True, timeout=20)
                elapsed = time.perf_counter_ns() - start
                assert not result.stderr
                data = result.stdout
                if name == 'wasm':
                    wasm = directory / 'signal.wasm'
                    assert wasm.read_bytes().startswith(b'\x00asm')
                    data += wasm.read_bytes()
                    wasm.unlink()
                if name == 'hello':
                    assert data == b'Hello, world!\n'
                if name == 'test':
                    assert data.count(b'PASS ') == 3
                if name == 'cross':
                    assert json.loads(data)['checked'] == dict(native=6, wasm=6)
                if name == 'check':
                    assert data == b'OK\n'
                if name == 'inspect':
                    assert json.loads(data)['entry'] == 'split.yavr'
                expected = data if expected is None else expected
                assert data == expected
                if i >= WARMUP:
                    samples[version].append(elapsed)
        stats = {v: dict(median_ms=round(statistics.median(ns) / 1e6, 3),
                         p95_ms=round(sorted(ns)[math.ceil(.95 * len(ns)) - 1] / 1e6, 3))
                 for v, ns in samples.items()}
        out['workloads'][name] = dict(args=command, output_sha256=sha(expected), first=order,
                                      samples_ns=samples, stats=stats)
    return out


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run with Python assertions enabled.')
    options = argparse.ArgumentParser(description=__doc__)
    options.add_argument('--rounds', type=int, default=101)
    args = options.parse_args()
    if args.rounds < 1:
        options.error('At least one timed round is required.')
    with tempfile.TemporaryDirectory() as folder:
        print(json.dumps(run(Path(folder), args.rounds), indent=2))
