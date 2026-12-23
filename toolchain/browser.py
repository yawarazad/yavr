"""Check the browser compiler, public examples and native library side by side.
Requires Playwright for Python and Chromium. Serve only the checked-in docs on loopback.
"""
import argparse
import ctypes as c
import json
from decimal import Decimal, ROUND_HALF_UP, localcontext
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


def check_example(page, url, cli, folder, name, expected, test, typo, diagnostic):
    source = ROOT / "examples" / (name + ".yavr")
    binary = folder / name
    subprocess.run([cli, "build", source, "-o", binary], check=True, timeout=30)
    for command in ([cli, source], [binary]):
        assert subprocess.check_output(command, text=True, timeout=5).strip() == expected
    page.goto(url + "playground.html#" + name)
    page.wait_for_selector('#output[data-state="pass"]')
    editor, output = page.locator("#program"), page.locator("#output")
    assert editor.input_value() == source.read_text().rstrip()
    assert output.inner_text() == expected
    for mode in ("test", "inspect-json", "check"):
        page.locator("#mode").select_option(mode)
        page.locator("#run").click()
        if mode == "test":
            assert output.inner_text() == "PASS " + test
        elif mode == "inspect-json":
            info = json.loads(output.inner_text())["files"][0]
        else:
            assert output.inner_text() == "OK"
    editor.fill(editor.input_value().replace(*typo))
    page.locator("#run").click()
    assert all(part in output.inner_text() for part in diagnostic)
    page.locator("#reset").click()
    assert output.inner_text() == expected
    for width in (320, 390, 1280):
        page.set_viewport_size({"width": width, "height": 850})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    return info


def check_json(page, url, cli, folder):
    info = check_example(page, url, cli, folder, "measurements",
                         '{"count":3,"total":21.75}', "summary\nPASS first invalid token",
                         ("json_items(data)", "json_items(text)"),
                         ("E102", "line 4, column 22", "Expected Json, found Text"))
    assert info["functions"][0]["result"] == "Result<Json,JsonError>"
    if not page.locator("#inputs[open]").count():
        page.locator("#inputs summary").click()
    page.locator("#arguments").fill("stdin")
    for data, expected in [
        ("[1.25, 3e1, -2]", '{"count":3,"total":29.25}'),
        ("[]", '{"count":0,"total":0}'),
        ('[1,\n  2,]', "JsonError(line: 2, column: 5, message: Expected a JSON value)"),
        ('["🍵",]', "JsonError(line: 1, column: 6, message: Expected a JSON value)"),
        ('[1e400]', "JsonError(line: 0, column: 0, message: Expected a finite measurement)"),
    ]:
        page.locator("#stdin").fill(data)
        page.locator("#run").click()
        assert page.locator("#output").inner_text() == expected
        for command in ([cli, ROOT / "examples/measurements.yavr", "stdin"], [folder / "measurements", "stdin"]):
            assert subprocess.check_output(command, input=data, text=True, timeout=5) == expected + "\n"
    # Python supplies the reference documents and expected compact spelling.
    docs = [{"id": (1 << 60) + i, "data": ["🍵 tea", i / 8, None, i % 2 == 0],
             "nested": {"line": 'a\n"b"\\'}} for i in range(100)]
    inputs = [json.dumps(json.dumps(d, ensure_ascii=False), ensure_ascii=False) for d in docs]
    expected = [json.dumps(d, ensure_ascii=False, separators=(",", ":")) + " true" for d in docs]
    source = "for text in [" + ",".join(inputs) + """]:
    match parse_json(text) {
        Ok(document) => { print format_json(document), parse_json(format_json(document)) == Ok(document) },
        Err(problem) => { print problem }
    }
"""
    check_output(page, cli, folder, "documents", source, "\n".join(expected))
    print("100 JSON round trips match Python and five input streams agree in all three runners.")


def check_readings(page, url, cli, folder):
    info = check_example(page, url, cli, folder, "readings",
                         "Ok(Total 42)\nErr(InvalidLine(number: 2, text: skip))",
                         "valid readings\nPASS first bad line",
                         ("Result<Text, InvalidLine>", "Result<Text, Text>"),
                         ("E102", "line 19, column 41", "Cannot propagate InvalidLine"))
    assert info["functions"][1]["result"] == "Result<Int,InvalidLine>"
    assert info["functions"][2]["result"] == "Result<Text,InvalidLine>"
    page.locator("#inputs summary").click()
    page.locator("#arguments").fill("stdin")
    cases = [("", "Ok(Total 0)"), ("10\n-5\n+37\n", "Ok(Total 42)")]
    for line, text in [(1, "bad"), (2, ""), (3, "🍵 tea"), (64, " 4"), (256, "9223372036854775808")]:
        data = "1\n" * (line - 1) + text + "\n9223372036854775807\n1\n"
        cases.append((data, f"Err(InvalidLine(number: {line}, text: {text}))"))
    for data, expected in cases:
        page.locator("#stdin").fill(data)
        page.locator("#run").click()
        assert page.locator("#output").inner_text() == expected
        for command in ([cli, ROOT / "examples/readings.yavr", "stdin"], [folder / "readings", "stdin"]):
            assert subprocess.check_output(command, input=data, text=True, timeout=5) == expected + "\n"
    print(f"All {len(cases)} input streams agree in the browser, standalone CLI and native program.")


def check_prices(page, cli, folder):
    # Compare the example against a separate decimal implementation, including
    # refunds, half-cent ties, thirds and values that round to zero.
    def rounded(n, places):
        result = n.quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)
        return result if result else abs(result)

    rows = ["Service 1.01", "Each 5.53"]
    for cents in range(-200, 201):
        amount = Decimal(cents) / 100
        fee = rounded(amount / 10, 2)
        total = amount + fee
        rows.append(f"{fee} {rounded(total / 3, 6)} {rounded(total / 2, 2)}")
    expected = "\n".join(rows)
    source = (ROOT / "examples/prices.yavr").read_text() + """
for i in range(401):
    amount = decimal(i - 200) / 100.0
    print format_decimal(service(amount), 2), format_decimal(share(amount, 3), 6), format_decimal(share(amount, 2), 2)
"""
    check_output(page, cli, folder, "amounts", source, expected)
    print("401 amounts match Python Decimal in Chromium, the CLI and native code.")


def check_measurements(page, cli, folder):
    # All squared lengths and sums are exact in binary64 for these panels.
    # Compute the reference diagonal at high precision, then round once.
    rows = ["Diagonal 1.442 m"]
    with localcontext() as context:
        context.prec = 80
        for i in range(1, 401):
            width, height = Decimal(i) / 32, Decimal("0.8125")
            distance = float((width ** 2 + height ** 2).sqrt())
            rows.append(f"{distance:.3f} {distance:.17f}")
    source = (ROOT / "examples/measure.yavr").read_text() + """
for i in range(400):
    distance = diagonal(float(i + 1) / 32f, float(0.8125))
    print format_float(distance, 3), format_float(distance, 17)
"""
    check_output(page, cli, folder, "panels", source, "\n".join(rows))
    print("400 panel diagonals match the reference at 3 and 17 places in all three runners.")
    for expression, message in [
        ("1f / 0f", "Division by zero"), ("1e308f * 2f", "Float overflow"),
        ("sqrt(-1f)", "Square root of a negative number"),
    ]:
        page.locator("#program").fill("print " + expression)
        page.locator("#run").click()
        output = page.locator("#output").inner_text()
        assert "R001" in output and message in output, output


def check_output(page, cli, folder, name, source, expected):
    program, binary = folder / (name + ".yavr"), folder / name
    program.write_text(source)
    subprocess.run([cli, "build", program, "-o", binary], check=True, timeout=30)
    for command in ([cli, program], [binary]):
        assert subprocess.check_output(command, text=True, timeout=5) == expected + "\n"
    page.locator("#program").fill(source)
    page.locator("#run").click()
    assert page.locator("#output").inner_text() == expected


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
    receipt = check_example(page, url, cli, folder, "receipt", "Tea 50\nToast 30\nTotal 80",
                            "two teas", ("item.price", "item.prcie"), ("line 7, column 26", "prcie"))
    assert receipt["records"][0]["fields"][1]["name"] == "price"
    assert receipt["functions"][0]["parameters"] == [{"name": "item", "type": "Item"}]
    counts = check_example(page, url, cli, folder, "frequency", "tea 3\ncafé 2\nचाय 1",
                           "count repeated words", ("counts.get(word)", "counts.get(0)"),
                           ("line 4, column 26", "Expected Text"))
    assert counts["functions"][0]["result"] == "Map<Text,Int>"
    prices = check_example(page, url, cli, folder, "prices", "Service 1.01\nEach 5.53",
                           "half cents round away from zero\nPASS two guests",
                           ("price * 0.10", "price * 1"), ("line 2, column 27", "Expected Decimal"))
    assert prices["functions"][0]["parameters"] == [{"name": "price", "type": "Decimal"}]
    assert prices["functions"][1]["result"] == "Decimal"
    check_prices(page, cli, folder)
    measure = check_example(page, url, cli, folder, "measure", "Diagonal 1.442 m",
                            "three by four\nPASS round the measurement for display",
                            ("width = 1.2f", "width = 1.2"), ("line 6, column 41", "Expected Float"))
    assert measure["functions"][0]["result"] == "Float"
    assert [p["type"] for p in measure["functions"][0]["parameters"]] == ["Float", "Float"]
    check_measurements(page, cli, folder)
    first = check_example(page, url, cli, folder, "first",
                          "Some(42)\nSome(tea)\nSome(Book(title: Dune))\nNone",
                          "keep the first value\nPASS empty list", ("first([42, 7])", "first(42)"),
                          ("line 6, column 13", "Expected List<T>, found Int"))
    generic, script = first["functions"]
    assert generic["typeParameters"] == ["T"] and "typeParameters" not in script
    assert generic["parameters"] == [{"name": "items", "type": "List<T>"}]
    assert generic["result"] == "Option<T>"
    check_readings(page, url, cli, folder)
    check_json(page, url, cli, folder)
    print("Generic first, receipts, word counts, prices and measurements agree across all three runners.")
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
