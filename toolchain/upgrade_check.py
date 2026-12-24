"""Check that sample projects keep working after an upgrade.

  python3 toolchain/upgrade_check.py OLD_ARCHIVE NEW_ARCHIVE

Every sample comes from the old download. Both versions must give the same
output. The new version also continues with the data, apps, packages and signing
key that the old version made. Everything happens in a temporary folder.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

# A service waits for visitors. Everything else ends by itself.
WAITS = {"service/main.yavr"}
WORDS = {"greet.yavr": ["Ada"], "repeat.yavr": ["Ada", "--times", "2"], "calculator.yavr": ["2 + 3 * 4"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("old", type=Path)
    parser.add_argument("new", type=Path)
    options = parser.parse_args()
    root = Path(tempfile.mkdtemp(prefix="yavr-upgrade-"))
    environment = {**os.environ, "XDG_CACHE_HOME": str(root / "cache"), "XDG_CONFIG_HOME": str(root / "config"),
                   "LOCALAPPDATA": str(root / "cache"), "APPDATA": str(root / "config"), "TZ": "UTC"}
    failures = 0

    def unpack(archive, name):
        shutil.unpack_archive(archive, root / name)
        folder = next((root / name).iterdir())
        return folder, str(next(p for p in folder.glob("yavr*") if p.stem == "yavr"))

    def call(tool, *words, cwd, data=""):
        done = subprocess.run([tool, *map(str, words)], cwd=cwd, input=data.encode(), env=environment,
                              capture_output=True, timeout=100)
        return done.returncode, done.stdout.decode().replace("\r\n", "\n"), done.stderr.decode()

    def check(name, good, detail=""):
        nonlocal failures
        failures += not good
        print(("PASS " if good else "FAIL ") + name + ("" if good else f"\n  {detail!s:.900}"), flush=True)

    samples, old = unpack(options.old, "old")
    _, new = unpack(options.new, "new")
    version = {tool: call(tool, "--version", cwd=root)[1].strip() for tool in (old, new)}
    print(f"{version[old]} to {version[new]}")
    names = sorted(p.relative_to(samples).as_posix() for p in samples.rglob("*.yavr"))

    def compare(name):
        """Run one sample with both versions, each in its own copy of the project."""
        if name in WAITS or "/packages/" in name:
            return name, call(new, "check", samples / name, cwd=root)[0] == 0, "does not pass yavr check"
        results = []
        for tool, label in ((old, "a"), (new, "b")):
            place = root / "runs" / label / name.replace("/", "-")
            shutil.copytree(samples, place, ignore=lambda _, files: [f for f in files if f.startswith("yavr") and "lock" not in f])
            source = (place / name).read_text(encoding="utf-8")
            mode = ["test"] if source.lstrip().startswith("test ") or "\ntest \"" in source else []
            seen = [call(tool, name, *WORDS.get(name, []), cwd=place, data="3\nlook\n")]
            if mode:
                seen.append(call(tool, "test", name, cwd=place))
            files = {p.relative_to(place).as_posix(): p.read_bytes() for p in place.rglob("*") if p.is_file()}
            # The words of a message may improve. Output, status and files may not change.
            results.append(([(status, out) for status, out, _ in seen], files, seen))
        return name, results[0][:2] == results[1][:2], f"old {results[0][2]}\n  new {results[1][2]}"

    with ThreadPoolExecutor(min(8, os.cpu_count() or 1)) as pool:
        compared = list(pool.map(compare, names))
    for name, good, detail in compared:
        if not good:
            check(name, False, detail)
    check(f"{len(names)} sample programs behave the same", all(good for _, good, _ in compared) and len(names) > 25)

    work = root / "work"
    shutil.copytree(samples, work)
    # A list that the old version saved.
    call(old, "todo.yavr", "add", "Buy tea é", cwd=work)
    before = call(old, "todo.yavr", "list", cwd=work)
    check("the new version reads the old list", "Buy tea é" in before[1] and before == call(new, "todo.yavr", "list", cwd=work), before)
    call(new, "todo.yavr", "add", "Call Ada", cwd=work)
    after = call(new, "todo.yavr", "list", cwd=work)
    check("and adds to it", "Buy tea é" in after[1] and "Call Ada" in after[1], after)

    # A project with a package that the old version added and locked.
    (work / "sized").mkdir()
    (work / "sized/sized.yavr").write_text("pub fn size() = 7\n")
    (work / "app").mkdir()
    (work / "app/main.yavr").write_text("from sized import size\nprint size()\n")
    added = call(old, "add", "../sized", cwd=work / "app")
    lock = (work / "app/yavr.lock").read_bytes()
    check("the new version uses the old lock file", added[0] == 0 and call(new, "main.yavr", cwd=work / "app")[:2] == (0, "7\n"), added)
    check("and leaves it alone", (work / "app/yavr.lock").read_bytes() == lock)

    # Apps replace the ones that the old version built, with the same key.
    key = root / "config/yavr/android-key.txt"
    for target, app in (("app", "bounce.html"), ("android", "bounce.apk"), ("windows", "bounce.exe"), ("macos", "bounce.zip")):
        first = call(old, "build", "bounce.yavr", "--target", target, "-o", app, cwd=work)
        if first[0] == 2 and ("E000" in first[2] or "Cannot open" in first[2]):
            print(f"SKIP {version[old]} could not build this app for {target}")
            continue
        kept = key.read_bytes() if key.exists() else None
        again = call(new, "build", "bounce.yavr", "--target", target, "-o", app, cwd=work)
        good = first[0] == again[0] == 0 and (kept is None or key.read_bytes() == kept)
        if app.endswith((".apk", ".zip")):
            good = good and zipfile.ZipFile(work / app).testzip() is None
        check(f"the new version replaces an old app for {target}", good, (first, again))

    if "missing" not in call(new, "doctor", cwd=work)[1]:
        both = [call(tool, "--native", "receipt.yavr", cwd=work)[:2] for tool in (old, new, old)]
        check("native programs of both versions stay apart", both[0] == both[1] == both[2] and both[0][0] == 0, both)
    shutil.rmtree(root, ignore_errors=True)
    print("All checks passed" if not failures else f"{failures} failed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
