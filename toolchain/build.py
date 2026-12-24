"""Build the YAVR command. Requires Python 3.9+, C11 and C++17, no Node.js.

With --target, Zig builds the command for another system on this one."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import tarfile
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / ".build"
TOOLS = ROOT / "toolchain"
VERSION = "2026-06-04"
WASM3 = "0.9.0"
JS_HASH = "b376e839b322978313d929fd20663b11ba58b75df5a46c126dd19ea2fa70ad2a"
WM_HASH = "cab79ce74bcac25bbf80b5ebe14af9795b9bac30b05ee8f620a3bc8002f3b8e6"
JS_UNITS = ["quickjs", "libunicode", "libregexp", "cutils", "dtoa"]
WM_UNITS = ["m3_" + name for name in "bind code compile core env exec function info module parse validate".split()]


# The name of each other system: the Zig target and what the command calls it.
TARGETS = {
    "windows-x86_64": ("x86_64-windows-gnu", "windows AMD64"),
    "windows-aarch64": ("aarch64-windows-gnu", "windows ARM64"),
    "linux-x86_64": ("x86_64-linux-gnu.2.31", "linux x86_64"),
    "linux-aarch64": ("aarch64-linux-gnu.2.31", "linux aarch64"),
    "macos-aarch64": ("aarch64-macos.11.0", "darwin arm64"),
    "macos-x86_64": ("x86_64-macos.11.0", "darwin x86_64"),
}


def vendor(local, filename, url, digest, folder, prefix, units, notice):
    archive = local or BUILD / filename
    if not local and not archive.exists():
        print("Downloading", url, flush=True)
        with urlopen(url, timeout=45) as response:
            data = response.read(5_000_000)
        if sha256(data).hexdigest() != digest:
            raise SystemExit(f"Download failed verification. Use a local copy of {filename}.")
        archive.write_bytes(data)
    if sha256(archive.read_bytes()).hexdigest() != digest:
        raise SystemExit(f"Wrong SHA-256 for {archive}. Expected {digest}.")
    target = BUILD / folder
    target.mkdir(exist_ok=True)
    with tarfile.open(archive, "r:*") as files:
        for item in files:
            name = Path(item.name).name
            if item.isfile() and item.name == prefix + name and (
                name.endswith(".h") or name in [u + ".c" for u in units]
            ):
                (target / name).write_bytes(files.extractfile(item).read())
        license_file = prefix.split("/")[0] + "/LICENSE"
        if files.extractfile(license_file).read() != (TOOLS / notice).read_bytes():
            raise SystemExit("Check the bundled license notice for " + folder)
    return target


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
    return ('static const char frontend[]=R"YAVR(' + code + ')YAVR";\n').encode("utf-8")


def build():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, help="Local pinned QuickJS tar.xz")
    parser.add_argument("--wasm3-archive", type=Path, help="Local pinned wasm3 tar.gz")
    parser.add_argument("-j", "--jobs", type=int, default=min(4, os.cpu_count() or 1))
    parser.add_argument("--clean", action="store_true", help="Recompile even if inputs match")
    parser.add_argument("--target", choices=TARGETS, help="Build for another system with Zig")
    parser.add_argument("--zig", default=os.getenv("ZIG") or "zig", help="Path of the Zig program")
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error("Use one or more build jobs")
    BUILD.mkdir(exist_ok=True)
    js = vendor(args.archive, f"quickjs-{VERSION}.tar.xz",
                f"https://bellard.org/quickjs/quickjs-{VERSION}.tar.xz", JS_HASH,
                "quickjs", f"quickjs-{VERSION}/", JS_UNITS, "QuickJS-LICENSE.txt")
    wm = vendor(args.wasm3_archive, f"wasm3-{WASM3}.tar.gz",
                f"https://codeload.github.com/wasm3/wasm3/tar.gz/refs/tags/v{WASM3}", WM_HASH,
                "wasm3", f"wasm3-{WASM3}/source/", WM_UNITS, "Wasm3-LICENSE.txt")
    cc, cxx = os.getenv("CC") or "cc", os.getenv("CXX") or "c++"
    flags = ["-O2", f"-ffile-prefix-map={ROOT}=.", "-ffunction-sections", "-fdata-sections"]
    cflags = [cc, *flags, "-fwrapv", "-std=gnu11", "-D_GNU_SOURCE"]
    linker = ["-Wl,--gc-sections", "-lm", "-ldl", "-pthread"]
    # The frontend is always frozen here. Its bytecode is the same everywhere.
    out, crossed, versions = BUILD, [], (cc, cxx)
    if args.target:
        triple = TARGETS[args.target][0]
        out = BUILD / args.target
        out.mkdir(exist_ok=True)
        crossed = ["-target", triple, "-fno-sanitize=undefined"]
        versions = (cc,)
    compilers = {tool: subprocess.check_output([tool, "--version"]).decode(errors="replace") for tool in versions}
    if args.target:
        compilers[args.zig] = subprocess.check_output([args.zig, "version"]).decode()
    # Include tool identity, command, source inputs and output checksum in each
    # cache entry. Interrupted builds never publish an incomplete output.
    def cached(out, cmd, inputs):
        out.parent.mkdir(exist_ok=True)
        h = sha256(json.dumps([platform.machine(), compilers[cmd[0]], list(map(str, cmd))]).encode())
        for item in inputs:
            h.update(item if isinstance(item, bytes) else item.read_bytes())
        stamp = out.with_name(out.name + ".sha256")
        expected = h.hexdigest()
        if not args.clean and out.is_file() and stamp.exists():
            if stamp.read_text() == expected + sha256(out.read_bytes()).hexdigest():
                return out
        # A Mac program contains its own file name, so only the folder is temporary.
        place = out.with_name(f"{out.name}.{os.getpid()}.tmp")
        place.mkdir()
        try:
            subprocess.run([*cmd, "-o", place / out.name], check=True)
            (place / out.name).replace(out)
        finally:
            shutil.rmtree(place)
        stamp.write_text(expected + sha256(out.read_bytes()).hexdigest())
        print("Built", out.name, flush=True)
        return out

    def compile_c(unit, folder=BUILD, compiler=cflags):
        quick = unit in JS_UNITS
        source = (js if quick else wm) / (unit + ".c")
        extra = [f'-DCONFIG_VERSION="{VERSION}"'] if quick else ["-O3", "-fomit-frame-pointer", "-fno-strict-aliasing", "-Dd_m3HasFloat=0"]
        return cached(folder / (unit + ".o"), [*compiler, *extra, "-c", source],
                      [(JS_HASH if quick else WM_HASH).encode()])

    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        objects = list(pool.map(compile_c, JS_UNITS if args.target else JS_UNITS + WM_UNITS))
    frontend = BUILD / "frontend.h"
    frontend.write_bytes(bundle())
    deps = [TOOLS / "freeze.c", *objects[:len(JS_UNITS)]]
    if args.target:
        zigged = [args.zig, "cc", *crossed, *cflags[1:]]
        with ThreadPoolExecutor(max_workers=args.jobs) as pool:
            objects = list(pool.map(lambda unit: compile_c(unit, out, zigged), JS_UNITS + WM_UNITS))
    freezer = cached(BUILD / "freeze", [*cflags, "-I", js, "-I", BUILD, *deps, *linker], deps + [frontend])
    bytecode = subprocess.check_output([freezer])
    system = TARGETS[args.target][1] if args.target else platform.system().lower() + " " + platform.machine()
    header = 'static const char platform_name[]=' + json.dumps(system) + ';\n'
    header += 'static const unsigned char bundle[]={\n'
    for start in range(0, len(bytecode), 32):
        header += ",".join(map(str, bytecode[start:start+32])) + ",\n"
    header += "};\n"
    data = out / "bundle.h"
    data.write_text(header)
    host = TOOLS / "host.cpp"
    # The standalone CLI and compiled programs share one HTTP implementation.
    shared = []
    for part in ("http", "files"):
        source = (ROOT / f"native-{part}.mjs").read_text(encoding="utf-8")
        shared.append(BUILD / (part + ".h"))
        code = re.search(part + r"Runtime = String\.raw`(.*?)`;", source, re.S)[1]
        shared[-1].write_text(code, encoding="utf-8")
    windows, mac = (args.target or "").startswith("windows"), platform.system() == "Darwin"
    if args.target:
        compiler = [args.zig, "c++", *crossed]
        linker = ["-static", "-municode", "-lws2_32"] if windows else []
    else:
        compiler = [cxx]
        if mac:
            linker = []
    executable = cached(out / ("yavr.exe" if windows else "yavr"), [*compiler, "-std=c++17", *flags, "-I", js,
        "-I", wm, "-I", out, "-I", BUILD, host, *objects, *linker, "-s"],
        [host, TOOLS / "targets.hpp", TOOLS / "web.hpp", *shared, data, *objects])
    if not args.target:
        subprocess.run([executable, "--version"], check=True, env={"PATH": ""})
    print("Ready", executable)


if __name__ == "__main__":
    build()
