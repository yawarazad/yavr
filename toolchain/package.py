"""Package the Linux x86-64 CLI for YAVR's download page without build paths or timestamps."""
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import platform
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs/downloads"
BIN = ROOT / ".build/yavr"


def main():
    if (platform.system(), platform.machine()) != ("Linux", "x86_64"):
        raise SystemExit("The current download targets Linux x86-64 only.")
    version = subprocess.check_output([BIN, "--version"], text=True).strip()
    if version != json.loads((ROOT / "package.json").read_text())["version"]:
        raise SystemExit("Build the current version with toolchain/build.py before packaging.")
    name = f"yavr-{version}-linux-x86_64"
    OUT.mkdir(exist_ok=True)
    archive = OUT / (name + ".tar.xz")
    contents = {
        "yavr": BIN,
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
        "README.txt": ROOT / "toolchain/README.txt",
    }
    with tarfile.open(archive, "w:xz", format=tarfile.USTAR_FORMAT) as package:
        for member, path in contents.items():
            data = path.read_bytes()
            info = tarfile.TarInfo(name + "/" + member)
            info.size = len(data)
            info.mode = 0o755 if member == "yavr" else 0o644
            package.addfile(info, BytesIO(data))
    digest = sha256(archive.read_bytes()).hexdigest()
    manifest = f"{digest}  {archive.name}\n"
    (OUT / (archive.name + ".sha256")).write_text(manifest, encoding="ascii")
    print(manifest, end="")


if __name__ == "__main__":
    main()
