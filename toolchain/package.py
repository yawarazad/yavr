"""Package the YAVR command for the download page without build paths or timestamps.

Without --target this packages the Linux x86-64 build.
"""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import platform
import subprocess
import tarfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs/downloads"
BIN = ROOT / ".build/yavr"
TARGETS = ("windows-x86_64", "windows-aarch64", "macos-aarch64", "macos-x86_64", "linux-aarch64")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", choices=TARGETS)
    target = parser.parse_args().target
    if (platform.system(), platform.machine()) != ("Linux", "x86_64"):
        raise SystemExit("Package on Linux x86-64.")
    version = subprocess.check_output([BIN, "--version"], text=True).strip()
    if version != json.loads((ROOT / "package.json").read_text())["version"]:
        raise SystemExit("Build the current version with toolchain/build.py before packaging.")
    system = target or "linux-x86_64"
    windows = system.startswith("windows")
    program = "yavr.exe" if windows else "yavr"
    binary = ROOT / ".build" / target / program if target else BIN
    frozen = ROOT / ".build" / (target or "") / "bundle.h"
    # Both hold the same frontend after their first line, the platform name.
    if frozen.read_text().split("\n", 1)[1] != (ROOT / ".build/bundle.h").read_text().split("\n", 1)[1]:
        raise SystemExit(f"Build {system} from the current sources before packaging.")
    readme = "README" + ("" if system.startswith("linux") else f"-{system.split('-')[0]}") + ".txt"
    name = f"yavr-{version}-{system}"
    OUT.mkdir(exist_ok=True)
    archive = OUT / (name + (".zip" if windows else ".tar.xz"))
    contents = {
        program: binary,
        "LICENSE": ROOT / "LICENSE",
        "QuickJS-LICENSE.txt": ROOT / "toolchain/QuickJS-LICENSE.txt",
        "Wasm3-LICENSE.txt": ROOT / "toolchain/Wasm3-LICENSE.txt",
        "receipt.yavr": ROOT / "examples/receipt.yavr",
        "frequency.yavr": ROOT / "examples/frequency.yavr",
        "prices.yavr": ROOT / "examples/prices.yavr",
        "measure.yavr": ROOT / "examples/measure.yavr",
        "first.yavr": ROOT / "examples/first.yavr",
        "readings.yavr": ROOT / "examples/readings.yavr",
        "measurements.yavr": ROOT / "examples/measurements.yavr",
        **{name + ".yavr": ROOT / "examples/programs" / (name + ".yavr")
           for name in ("todo", "sales", "logs", "calculator", "adventure", "organise", "remind", "links")},
        **{"service/" + name + ".yavr": ROOT / "examples/service" / (name + ".yavr")
           for name in ("main", "notes", "client")},
        **{"database/" + name + ".yavr": ROOT / "examples/database" / (name + ".yavr")
           for name in ("sqlite", "expenses")},
        **{"packages/" + name: ROOT / "examples/packages" / name
           for name in ("table/table.yavr", "stock/main.yavr", "stock/yavr.lock",
                        "stock/packages/table/table.yavr", "scores/main.yavr", "scores/yavr.lock",
                        "scores/packages/table/table.yavr")},
        **{name + ".yavr": ROOT / "examples/apps" / (name + ".yavr") for name in ("tasks", "bounce")},
        **{name + ".yavr": ROOT / "examples/portable" / (name + ".yavr") for name in ("lamps", "bill")},
        "memory.yavr": ROOT / "bench/memory/main.yavr",
        "hello.yavr": ROOT / "examples/hello.yavr",
        "split.yavr": ROOT / "examples/portable/split.yavr",
        "signal.yavr": ROOT / "examples/portable/signal.yavr",
        "repeat.yavr": ROOT / "examples/commands/repeat.yavr",
        "README.txt": ROOT / "toolchain" / readme,
    }
    if system in ("linux-aarch64", "windows-aarch64"):
        # The same text for another processor.
        words = contents["README.txt"].read_text().replace("x86-64", "ARM64").replace("x86_64", "aarch64")
        words = words.replace("glibc 2.38 or newer and libstdc++ with\nGLIBCXX_3.4.29 or newer.", "glibc 2.31 or newer.")
        words = words.replace("needs Windows 10 or 11.", "needs Windows 11.")
        contents["README.txt"] = ROOT / ".build" / target / "README.txt"
        contents["README.txt"].write_text(words)
    if windows:
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as package:
            for member, path in contents.items():
                info = zipfile.ZipInfo(name + "/" + member)
                info.compress_type = zipfile.ZIP_DEFLATED
                info.external_attr = 0o644 << 16
                package.writestr(info, path.read_bytes())
    else:
        with tarfile.open(archive, "w:xz", format=tarfile.USTAR_FORMAT) as package:
            for member, path in contents.items():
                data = path.read_bytes()
                info = tarfile.TarInfo(name + "/" + member)
                info.size = len(data)
                info.mode = 0o755 if member == program else 0o644
                package.addfile(info, BytesIO(data))
    digest = sha256(archive.read_bytes()).hexdigest()
    manifest = f"{digest}  {archive.name}\n"
    (OUT / (archive.name + ".sha256")).write_text(manifest, encoding="ascii")
    print(manifest, end="")


if __name__ == "__main__":
    main()
