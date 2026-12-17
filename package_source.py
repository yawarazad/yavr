"""Build the public source from an explicit allowlist."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
files = """README.md CONTRIBUTING.md LICENSE yavr package.json package_source.py
preview.test.mjs .github/workflows/check.yml examples/hello.yavr examples/total.yavr
examples/boundary.yavr spec/grade.yavr spec/read.yavr docs/core.ebnf docs/YAVR-Blueprint.pdf
docs/YAVR-Core-0.1.pdf docs/index.html docs/docs.html docs/mark.svg docs/art.js
docs/style.css docs/play.mjs docs/yavr.mjs docs/license.txt"""
with ZipFile('docs/yavr.zip','w',ZIP_DEFLATED) as archive:
    for f in files.split():
        archive.write(Path(f),'yavr/'+f)
