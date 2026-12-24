"""Install, update and remove YAVR with the one-line commands of the website.

  python3 toolchain/install_check.py [--shell sh]

It serves docs/ from this computer and uses its own home folder. On Windows it
also adds YAVR to the Path of the account and removes it again.
"""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from threading import Thread

ROOT = Path(__file__).resolve().parents[1]
WINDOWS = sys.platform == "win32"
failures = 0


class Files(SimpleHTTPRequestHandler):
    damaged = gone = False

    def log_message(self, *words):
        pass

    def do_GET(self):
        if self.gone:
            self.send_error(503)
        elif self.damaged and self.path.endswith((".xz", ".zip")):
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"not the real file")
        else:
            super().do_GET()


def check(name, good, about=""):
    global failures
    failures += not good
    print(("PASS " if good else "FAIL ") + name + ("" if good else f"\n  {about!s:.1500}"), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--shell", default="powershell" if WINDOWS else "sh")
    shell = parser.parse_args().shell
    version = json.loads((ROOT / "package.json").read_text())["version"]
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Files, directory=str(ROOT / "docs")))
    Thread(target=server.serve_forever, daemon=True).start()
    site = f"http://127.0.0.1:{server.server_port}"
    # A space in the name finds missing quotes.
    root = Path(tempfile.mkdtemp(prefix="yavr install ")).resolve()
    place = root / ".yavr"
    program = place / "bin" / ("yavr.exe" if WINDOWS else "yavr")
    env = {**os.environ, "HOME": str(root), "YAVR_SITE": site, "SHELL": "/bin/bash"}
    if not WINDOWS:
        env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
    for name in ("YAVR_HOME", "ZDOTDIR"):
        env.pop(name, None)
    if WINDOWS:
        env["YAVR_HOME"] = str(place)
    # Kept programs and the signing key, in folders of this check.
    cache, config = root / "cache", root / "config"
    env.update({"LOCALAPPDATA": str(cache), "APPDATA": str(config)} if WINDOWS else
               {"XDG_CACHE_HOME": str(cache), "XDG_CONFIG_HOME": str(config)})
    fish = config / "fish/conf.d/yavr.fish"

    def run(option="", **more):
        if WINDOWS:
            line = f"irm {site}/install.ps1 | iex" if not option else \
                f"& ([scriptblock]::Create((irm {site}/install.ps1))) {option}"
            words = [shell, "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", line]
        else:
            words = [shell, "-c", f"curl -fsSL {site}/install.sh | {shell} -s -- {option}"]
        done = subprocess.run(words, env={**env, **more}, capture_output=True, text=True, timeout=300, cwd=root)
        return done.returncode, done.stdout + done.stderr

    def yavr(*words):
        """The commands that a person has after installing."""
        done = subprocess.run([program, *words], env=env, capture_output=True, text=True, timeout=300, cwd=root)
        return done.returncode, done.stdout + done.stderr

    def path():
        """What a new terminal would search."""
        if WINDOWS:
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as key:
                try:
                    return winreg.QueryValueEx(key, "Path")
                except FileNotFoundError:
                    return "", None
        return "".join(f.read_text() for f in sorted(root.glob(".*rc")) + sorted(root.glob(".*profile")))

    before = path()
    try:
        code, out = run()
        check("installs", code == 0 and program.exists(), out)
        check("says what to do next", "yavr new hello" in out, out)
        done = subprocess.run([program, "--version"], capture_output=True, text=True)
        check("runs", done.stdout.strip() == version, done)
        done = subprocess.run([program, "test", place / "examples/bounce.yavr"], capture_output=True, text=True)
        check("brings the examples", done.returncode == 0, done)
        after = path()
        if WINDOWS:
            check("is on Path", after[0].split(";")[0] == str(place / "bin"), after)
            check("leaves the rest of Path as it was", after[0].split(";")[1:] == [w for w in before[0].split(";") if w], (before, after))
        else:
            rc = next(f for f in (root / ".bashrc", root / ".bash_profile") if f.exists())
            done = subprocess.run(["bash", "-c", f'. "{rc}"; command -v yavr'], env=env, capture_output=True, text=True)
            check("a new terminal finds it", done.stdout.strip() == str(program), done)
            rc.write_text("alias a=b\n" + rc.read_text() + "last line without an end")
            after = path()
        (place / "old").write_text("from the version before")
        code, out = run()
        check("updates", code == 0 and program.exists() and not (place / "old").exists(), out)
        check("changes the settings only once", path() == after, path())
        code, out = yavr("update")
        check("yavr update knows the newest version", code == 0 and "newest version" in out, out)
        (place / ".installed-by-yavr").write_text("0.1.0-alpha.1\n")
        (place / "old").write_text("from the version before")
        code, out = yavr("update")
        check("yavr update replaces an older one", code == 0 and "0.1.0-alpha.1 to " + version in out
              and not (place / "old").exists() and yavr("--version") == (0, version + "\n"), out)
        check("and leaves the settings alone", path() == after, path())
        Files.damaged = True
        code, out = run()
        Files.damaged = False
        check("refuses a damaged download", code != 0 and "damaged" in out, out)
        check("and keeps what was there", subprocess.run([program, "--version"], capture_output=True).returncode == 0)
        mine = root / "mine"
        mine.mkdir()
        (mine / "letter.txt").write_text("keep me")
        for option in ("", "-Uninstall" if WINDOWS else "--uninstall"):
            code, out = run(option, YAVR_HOME=str(mine))
            check("leaves other folders alone", code != 0 and (mine / "letter.txt").read_text() == "keep me", out)
        kept = cache / "yavr"
        kept.mkdir(parents=True)
        (kept / ("0" * 32 + ".c")).write_text("/* kept */")
        (kept / ("0" * 32 + (".exe" if WINDOWS else ""))).write_text("kept")
        key = config / "yavr/android-key.txt"
        key.parent.mkdir(parents=True)
        key.write_text("secret")
        mark = place / ".installed-by-yavr"
        mark.rename(place / "hidden")
        code, out = yavr("uninstall")
        check("yavr uninstall leaves a copy that it did not install", code == 2 and program.exists(), out)
        (place / "hidden").rename(mark)
        Files.gone = True
        code, out = yavr("uninstall")
        Files.gone = False
        check("yavr uninstall removes it without internet", code == 0 and not place.exists(), out)
        check("with the programs it kept", not kept.exists(), out)
        check("but not the signing key", key.read_text() == "secret" and "signing key" in out, out)
        shutil.rmtree(config)
        shutil.rmtree(cache, ignore_errors=True)
        check("restores the settings", path() == (([w for w in [";".join(x for x in before[0].split(";") if x)]][0], before[1] or path()[1])
                                                  if WINDOWS else "alias a=b\nlast line without an end\n"), path())
        # Windows deletes the running program a moment after it has ended.
        for _ in range(60):
            left = [f.name for f in root.iterdir() if "yavr" in f.name.lower()]
            if not left:
                break
            time.sleep(0.5)
        check("leaves nothing behind", not left, left)
        if not WINDOWS:
            for name, file in (("zsh", ".zshrc"), ("fish", fish), ("other", ".profile")):
                run(SHELL="/bin/" + name)
                check(f"knows {name}", (root / file).exists() and str(place / "bin") in (root / file).read_text())
                run("--uninstall", SHELL="/bin/" + name)
                left = (root / file).read_text() if (root / file).exists() else ""
                check(f"cleans up after {name}", not left and not fish.exists(), left)
            (root / ".profile").unlink()
            # The same terminal finds yavr at once, through a folder it already searches.
            folder = root / ".local/bin"
            folder.mkdir(parents=True)
            known = {"PATH": f"{folder}:/usr/bin:/bin"}
            code, out = run(**known)
            found = subprocess.run(["yavr", "--version"], env={**env, **known}, capture_output=True, text=True)
            check("works at once in the same terminal", found.stdout.strip() == version and "YAVR is ready." in out, out)
            run(**known)
            run("--uninstall", **known)
            check("removes its link", not (folder / "yavr").is_symlink())
            (folder / "yavr").write_text("mine")
            code, out = run(**known)
            check("leaves another yavr alone", (folder / "yavr").read_text() == "mine", out)
            run("--uninstall", **known)
            check("also when it goes", (folder / "yavr").read_text() == "mine")
            (folder / "yavr").unlink()
            # Without such a folder a new shell opens in the same terminal.
            import pty
            import select
            pid, terminal = pty.fork()
            if not pid:
                os.chdir(root)
                os.execvpe(shell, [shell, "-c", f"curl -fsSL {site}/install.sh | {shell}"],
                           {**env, "PATH": "/usr/bin:/bin"})
            os.write(terminal, b"yavr --version > found.txt; exit\n")
            seen = b""
            while select.select([terminal], [], [], 60)[0]:
                try:
                    part = os.read(terminal, 4096)
                except OSError:
                    break
                if not part:
                    break
                seen += part
            os.waitpid(pid, 0)
            result = root / "found.txt"
            check("or carries on in a new shell", result.exists() and result.read_text().strip() == version, seen.decode(errors="replace"))
            run("--uninstall")
            (root / ".bashrc").unlink(missing_ok=True)
            (root / ".bash_profile").unlink(missing_ok=True)
            code, out = run("--no-path", SHELL="/bin/other")
            check("can leave the settings alone", code == 0 and not (root / ".profile").exists(), out)
    finally:
        server.shutdown()
        shutil.rmtree(root, ignore_errors=True)
    print("All checks passed" if not failures else f"{failures} failed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
