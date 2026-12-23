"""Package a committed checkout, including its site, benchmark sources and tests."""
import json
import subprocess
from pathlib import Path

if __name__ == "__main__":
    root = Path(__file__).resolve().parent
    dest = root.parent / ("YAVR-" + json.loads((root / "package.json").read_text())["version"] + ".zip")
    subprocess.run(["git", "archive", "--prefix=yavr/", "--format=zip",
                    f"--output={dest}", "HEAD"], cwd=root, check=True)
    print(dest)
