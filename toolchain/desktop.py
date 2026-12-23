"""Rebuild app-window-shell.mjs, the compiled part of Windows and macOS apps.

  python3 toolchain/desktop.py --zig ZIG

Only contributors who change toolchain/desktop need this. Everybody else gets
the result with YAVR and needs no compiler.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from base64 import b64encode
from hashlib import sha256
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
HERE = ROOT / "toolchain/desktop"
SIZES = (16, 32, 48, 64)


def sources():
    digest = sha256()
    for path in sorted(p for p in HERE.rglob("*") if p.is_file()):
        digest.update(path.relative_to(HERE).as_posix().encode() + b"\0" + path.read_bytes() + b"\0")
    return digest.hexdigest()


def pixels(size):
    # Never seen elsewhere in the program. Each app draws its own over them.
    return b"YAVR" * (size * size)


def icon():
    pictures = []
    for size in SIZES:
        mask = bytes((size + 31) // 32 * 4 * size)
        pictures.append(struct.pack("<IiiHHIIiiII", 40, size, size * 2, 1, 32, 0, 0, 0, 0, 0, 0) + pixels(size) + mask)
    head, at = struct.pack("<HHH", 0, 1, len(SIZES)), 6 + 16 * len(SIZES)
    for size, data in zip(SIZES, pictures):
        head += struct.pack("<BBBBHHII", size, size, 0, 0, 1, 32, len(data), at)
        at += len(data)
    return head + b"".join(pictures)


def unsigned(data):
    """A Mac program ready for app-window.mjs to sign.

    It ends where its signature will start, and its headers say where the
    signature is. app-window.mjs fills in the sizes.
    """
    data = bytearray(data)
    count, used = struct.unpack_from("<II", data, 16)
    at, first, linkedit, signature = 32, len(data), None, None
    for _ in range(count):
        kind, size = struct.unpack_from("<II", data, at)
        if kind == 0x19:
            offset, length = struct.unpack_from("<QQ", data, at + 40)
            if data[at + 8:at + 24].rstrip(b"\0") == b"__LINKEDIT":
                linkedit = at, offset, length
            for section in range(struct.unpack_from("<I", data, at + 64)[0]):
                place = struct.unpack_from("<I", data, at + 72 + 80 * section + 48)[0]
                first = min(first, place or first)
        if kind == 0x1d:
            signature = at
        at += size
    if signature:
        end = struct.unpack_from("<I", data, signature + 8)[0]
    else:
        if at + 16 > first:
            raise SystemExit("There is no room for a signature in the headers.")
        signature, end = at, -(-len(data) // 16) * 16
        struct.pack_into("<II", data, 16, count + 1, used + 16)
        struct.pack_into("<II", data, signature, 0x1d, 16)
    data = data[:end].ljust(end, b"\0")
    struct.pack_into("<II", data, signature + 8, end, 0)
    return bytes(data), signature, linkedit[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--zig", default="zig")
    zig = parser.parse_args().zig
    zig = str(Path(shutil.which(zig) or zig).resolve())
    flags = ["-Os", "-s", "-fno-sanitize=undefined", "-Wall", "-Wextra", "-Werror"]
    parts = {}
    with tempfile.TemporaryDirectory() as folder:
        out = Path(folder)
        for file in HERE.iterdir():
            shutil.copy(file, out)
        (out / "app.ico").write_bytes(icon())
        run = lambda *words: subprocess.run([zig, "cc", *flags, *words], check=True, cwd=out)
        macs = (("arm64", "aarch64-macos.11.0"), ("x86_64", "x86_64-macos.11.0"))
        pool = ThreadPoolExecutor()
        jobs = [pool.submit(run, "-target", target, "-Wl,-headerpad,0x100", "macos.c", "-o", name) for name, target in macs]
        run("-target", "x86_64-windows-gnu", "-municode", "windows.c", "windows.rc", "-o", "w.exe", "-Wl,--subsystem,windows",
            "-lole32", "-lshell32", "-luser32", "-lgdi32", "-ladvapi32", "-luuid")
        program = (out / "w.exe").read_bytes()
        icons = []
        for size in SIZES:
            if program.count(struct.pack("<Iii", 40, size, size * 2) ) < 1:
                raise SystemExit("The icon is missing.")
            at = program.index(struct.pack("<IiiHH", 40, size, size * 2, 1, 32)) + 40
            if program[at:at + 4 * size * size] != pixels(size):
                raise SystemExit("The icon has moved.")
            program = program[:at] + bytes(4 * size * size) + program[at + 4 * size * size:]
            icons.append([size, at])
        parts["windows"] = program, f"icons: {icons}"
        for job in jobs:
            job.result()
        for name, _ in macs:
            program, signature, linkedit = unsigned((out / name).read_bytes())
            parts[name] = program, f"signature: {signature}, linkedit: {linkedit}"
    lines = ["// Generated from toolchain/desktop/ by toolchain/desktop.py.",
             f'export const windowSource = "{sources()}";', "export const windowShell = {"]
    for name, (data, about) in parts.items():
        lines.append(f'  {name}: {{\n    {about},\n    data: "{b64encode(data).decode()}",\n  }},')
        print(name, len(data))
    (ROOT / "app-window-shell.mjs").write_text("\n".join(lines + ["};\n"]))


if __name__ == "__main__":
    main()
