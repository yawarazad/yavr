"""Package a committed checkout, including its site, benchmark sources and tests."""
import subprocess
from pathlib import Path

if __name__ == "__main__":
    root = Path(__file__).resolve().parent
    dest = root.parent / "YAVR-0.1-alpha.16.zip"
    subprocess.run(["git", "archive", "--prefix=yavr/", "--format=zip",
                    f"--output={dest}", "HEAD"], cwd=root, check=True)
    print(dest)
