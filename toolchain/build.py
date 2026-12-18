"""Build a standalone YAVR CLI from source with Python 3.9+, C11 and C++17."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import tarfile
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / ".build"
VERSION = "2026-06-04"
URL = f"https://bellard.org/quickjs/quickjs-{VERSION}.tar.xz"
SHA256 = "b376e839b322978313d929fd20663b11ba58b75df5a46c126dd19ea2fa70ad2a"
UNITS = ["quickjs", "libunicode", "libregexp", "cutils", "dtoa"]


def unpack(archive):
    if hashlib.sha256(archive.read_bytes()).hexdigest() != SHA256:
        raise SystemExit(f"Wrong SHA-256 for {archive}. Expected {SHA256}.")
    vendor = BUILD / "quickjs"
    vendor.mkdir(exist_ok=True)
    with tarfile.open(archive, "r:xz") as files:
        for item in files:
            name = Path(item.name).name
            if item.isfile() and item.name == f"quickjs-{VERSION}/{name}" and (
                name.endswith(".h") or name in [u + ".c" for u in UNITS] or name == "LICENSE"
            ):
                (vendor / name).write_bytes(files.extractfile(item).read())
    if (vendor / "LICENSE").read_bytes() != (ROOT / "toolchain/QuickJS-LICENSE.txt").read_bytes():
        raise SystemExit("Update the bundled license notice before distributing.")
    return vendor


def bundle():
    # Resolve the project's restricted static named imports, keeping module scope.
    # Reject unsupported module syntax rather than silently dropping a dependency.
    chunks = ['"use strict";', 'class TextEncoder { encode(text) { return new Uint8Array(__host.encode(text)); } }']
    seen = {}
    visiting = set()

    def visit(path):
        path = path.resolve()
        if path in seen:
            return seen[path]
        if path in visiting or ROOT not in path.parents:
            raise ValueError(f"Unsupported module dependency {path}")
        visiting.add(path)
        text = path.read_text(encoding="utf-8")

        def dependency(m):
            names, filename = m.groups()
            var = visit(path.parent / filename.split("?")[0])
            return f"const {{{names}}}={var};"

        text = re.sub(r'^import \{([\w,\s]+)\} from "(\.[^"]+)";$', dependency, text, flags=re.M)
        names = re.findall(r"^export (?:function|const) (\w+)", text, re.M)
        text = re.sub(r"^export (?=function|const)", "", text, flags=re.M)
        if re.search(r"^(?:import|export)\b", text, re.M):
            raise ValueError(f"Unsupported JavaScript module syntax in {path}")
        var = f"module{len(seen)}"
        seen[path] = var
        chunks.extend([f"const {var} = (() => {{", text, "return {" + ",".join(names) + "};})();"])
        visiting.remove(path)
        return var

    entry = visit(ROOT / "cli.mjs")
    chunks.append(f"const result={entry}.main(__args,__host); __host.finish(result.code,result.text);")
    code = "\n".join(chunks)
    if ')YAVR"' in code:
        raise ValueError("Choose another raw string delimiter")
    system = platform.system().lower() + " " + platform.machine()
    header = 'static const char platform_name[]=' + json.dumps(system) + ';\n'
    header += 'static const char bundle[]=R"YAVR(' + code + ')YAVR";\n'
    (BUILD / "bundle.h").write_text(header, encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, help="Use a local copy of the pinned QuickJS tar.xz")
    args = parser.parse_args()
    BUILD.mkdir(exist_ok=True)
    archive = args.archive or BUILD / f"quickjs-{VERSION}.tar.xz"
    if not args.archive and not archive.exists():
        print("Downloading", URL, flush=True)
        with urlopen(URL, timeout=45) as response:
            archive.write_bytes(response.read(4_000_000))
    vendor = unpack(archive)
    bundle()
    cc, cxx = os.getenv("CC") or "cc", os.getenv("CXX") or "c++"
    objects = []
    for unit in UNITS:
        obj = BUILD / (unit + ".o")
        subprocess.run([cc, "-c", "-O2", f"-ffile-prefix-map={ROOT}=.", "-fwrapv", "-std=gnu11", "-D_GNU_SOURCE",
                        f'-DCONFIG_VERSION="{VERSION}"', vendor / (unit + ".c"), "-o", obj], check=True)
        objects.append(obj)
    binary = BUILD / "yavr"
    subprocess.run([cxx, "-std=c++17", "-O2", f"-ffile-prefix-map={ROOT}=.", "-I", vendor, "-I", BUILD,
                    ROOT / "toolchain/host.cpp", *objects, "-lm", "-o", binary], check=True)
    subprocess.run([binary, "--version"], check=True, env={"PATH": ""})
    print("Built", binary)


if __name__ == "__main__":
    main()
