"""Rebuild app-android-shell.mjs, the compiled part shared by all Android apps.

  python3 toolchain/android.py --sdk ANDROID_SDK --jdk JDK_17_OR_LATER

Only contributors who change toolchain/android need this. Everybody else gets
the result with YAVR and needs no Android tools.
"""
import argparse
from base64 import b64encode
from hashlib import sha256
from pathlib import Path
import os
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
HERE = ROOT / "toolchain/android"


def sources():
    digest = sha256()
    for path in sorted(p for p in HERE.rglob("*") if p.is_file()):
        digest.update(path.relative_to(HERE).as_posix().encode() + b"\0" + path.read_bytes() + b"\0")
    return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--sdk", type=Path, required=True)
    parser.add_argument("--jdk", type=Path, required=True)
    options = parser.parse_args()
    tools = options.sdk / "build-tools/36.0.0"
    platform = options.sdk / "platforms/android-36/android.jar"
    java = {**os.environ, "JAVA_HOME": str(options.jdk), "PATH": f"{options.jdk}/bin:{os.environ['PATH']}"}
    with tempfile.TemporaryDirectory() as folder:
        out = Path(folder)
        run = lambda *words: subprocess.run([str(w) for w in words], check=True, env=java, cwd=out)
        run(options.jdk / "bin/javac", "--release", "11", "-g:none",
            "-classpath", platform, "-d", out / "classes", HERE / "Main.java")
        run(tools / "d8", "--release", "--min-api", "29", "--lib", platform, "--output", out,
            *sorted((out / "classes").rglob("*.class")))
        run(tools / "aapt2", "compile", "--dir", HERE / "res", "-o", out / "res.zip")
        run(tools / "aapt2", "link", "-I", platform, "--manifest", HERE / "AndroidManifest.xml",
            "-o", out / "shell.apk", out / "res.zip")
        with zipfile.ZipFile(out / "shell.apk") as shell:
            parts = {name: shell.read(name) for name in sorted(shell.namelist())}
        parts["classes.dex"] = (out / "classes.dex").read_bytes()
    lines = ["// Generated from toolchain/android/ by toolchain/android.py.",
             f'export const shellSource = "{sources()}";', "export const shell = {"]
    for name, data in parts.items():
        lines.append(f'  "{name}":\n    "{b64encode(data).decode()}",')
        print(name, len(data))
    (ROOT / "app-android-shell.mjs").write_text("\n".join(lines + ["};\n"]))


if __name__ == "__main__":
    main()
