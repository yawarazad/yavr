"""Check the browser compiler, public examples and native library side by side.
Requires Playwright for Python and Chromium. Serve only the checked-in docs on loopback.
"""
import argparse
import ctypes as c
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
AMOUNTS = [0, 1, 5, 10, 99, 101, 105, 999, 1000, 4250, 12345, 999999, 9999999]


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def native(cli, folder):
    functions = {}
    for name, exports in [("signal", {"lit": 2, "tap": 2, "won": 1, "start": 1}),
                          ("split", {"tip": 2, "share": 4})]:
        source = ROOT / "examples/portable" / (name + ".yavr")
        for kind, ext in [("lib", ".so"), ("wasm", ".wasm")]:
            subprocess.run([cli, "build", source, "--target", kind, "-o", folder / (name + ext)],
                           check=True, timeout=30)
        lib = c.CDLL(str(folder / (name + ".so")))
        for fn, n in exports.items():
            call = getattr(lib, "yavr_" + fn)
            call.argtypes = [c.c_int64] * n + [c.POINTER(c.c_int64)]
            call.restype = c.c_int32
            functions[fn] = call

    def checked(fn, *args):
        result = c.c_int64()
        assert functions[fn](*args, c.byref(result)) == 0
        return result.value

    answers = []
    for board in range(512):
        answers.append(checked("won", board))
        for i in range(9):
            answers.extend([checked("tap", board, i), checked("lit", board, i)])
    for level in range(1, 10):
        answers.append(checked("start", level))
    for bill in AMOUNTS:
        for tip in range(101):
            for people in range(1, 11):
                fee = checked("tip", bill, tip)
                shares = [checked("share", bill, tip, people, i) for i in range(people)]
                assert sum(shares) == fee + bill
                answers.extend([fee, *shares])
    return answers


def check_records(page, url, cli, folder):
    source = ROOT / "examples/receipt.yavr"
    receipt = folder / "receipt"
    subprocess.run([cli, "build", source, "-o", receipt], check=True, timeout=30)
    expected = "Tea 50\nToast 30\nTotal 80"
    for command in ([cli, source], [receipt]):
        assert subprocess.check_output(command, text=True, timeout=5).strip() == expected
    page.goto(url + "playground.html#receipt")
    page.wait_for_selector('#output[data-state="pass"]')
    editor, output = page.locator("#program"), page.locator("#output")
    assert editor.input_value() == source.read_text().rstrip()
    assert output.inner_text() == expected
    for mode in ("test", "inspect-json", "check"):
        page.locator("#mode").select_option(mode)
        page.locator("#run").click()
        if mode == "test":
            assert output.inner_text() == "PASS two teas"
        elif mode == "inspect-json":
            info = json.loads(output.inner_text())["files"][0]
            assert info["records"][0]["fields"][1]["name"] == "price"
            assert info["functions"][0]["parameters"] == [{"name": "item", "type": "Item"}]
        else:
            assert output.inner_text() == "OK"
    editor.fill(editor.input_value().replace("item.price", "item.prcie"))
    page.locator("#run").click()
    assert "line 7, column 26" in output.inner_text() and "prcie" in output.inner_text()
    page.locator("#reset").click()
    assert output.inner_text() == expected
    for width in (320, 390, 1280):
        page.set_viewport_size({"width": width, "height": 850})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    print("Receipt verified in the browser, standalone CLI and native program, including editor diagnostics.")


def browser_check(browser, url, folder, answers, cli):
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.set_default_timeout(10000)
    page.goto(url + "lab.html")
    page.wait_for_selector("#board button")
    results = page.evaluate("""async bills => {
        const {emitWasm} = await import("./wasm.mjs");
        const {examples} = await import("./examples.mjs");
        const api={}, out=[];
        for (const name of ["signal","split"]){
          const {instance}=await WebAssembly.instantiate(emitWasm(examples[name].source));
          for(const [k,fn] of Object.entries(instance.exports))
            api[k]=(...args)=>Number(fn(...args.map(BigInt)));
        }
        for(let board=0;board<512;board++){
          out.push(api.won(board));
          for(let i=0;i<9;i++)out.push(api.tap(board,i),api.lit(board,i));
        }
        for(let i=1;i<=9;i++)out.push(api.start(i));
        for(const bill of bills)for(let pct=0;pct<=100;pct++)for(let n=1;n<=10;n++){
          out.push(api.tip(bill,pct));
          for(let i=0;i<n;i++)out.push(api.share(bill,pct,n,i));
        }
        return out;
    }""", AMOUNTS)
    assert results == answers
    for width in [320, 390, 1280]:
        page.set_viewport_size({"width": width, "height": 850})
        page.locator("#gameTab").click()
        page.locator("#reset").click()
        page.locator("#board button").nth(4).click()
        assert "Solved" in page.locator("#status").inner_text()
        page.locator("#splitTab").click()
        page.locator("#bill").fill("10")
        page.locator("#tip").fill("0")
        assert page.locator("#shares output").all_inner_texts() == ["$3.34", "$3.33", "$3.33"]
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    page.goto(url + "playground.html#signal")
    for name in ("signal", "split"):
        page.locator("#examples").select_option(name)
        with page.expect_download() as download:
            page.locator("#wasm").click()
        assert download.value.path().read_bytes() == (folder / (name + ".wasm")).read_bytes()
    check_records(page, url, cli, folder)
    assert not errors, errors
    print(f"Chromium {browser.version} and native Linux agree on {len(results):,} outputs.")
    print("Checked 4,608 taps, 9 levels, 13,130 bills, both downloads and 3 viewport sizes.")


def main():
    if not __debug__:
        raise SystemExit("Run with assertions enabled.")
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--chromium")
    args.add_argument("--flag", action="append", default=[])
    args.add_argument("--binary", type=Path, default=ROOT / ".build/yavr")
    opts = args.parse_args()
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        folder = Path(tmp)
        answers = native(opts.binary.resolve(), folder)
        with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=ROOT / "docs")) as site:
            Thread(target=site.serve_forever, daemon=True).start()
            try:
                browser = pw.chromium.launch(executable_path=opts.chromium, args=opts.flag)
                browser_check(browser, f"http://127.0.0.1:{site.server_port}/", folder, answers, opts.binary.resolve())
                browser.close()
            finally:
                site.shutdown()


if __name__ == "__main__":
    main()
