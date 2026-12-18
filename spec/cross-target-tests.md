# Test a module on Linux and WebAssembly

**Implemented in Alpha 8 · Report schema 1 · Linux x86-64**

Start with the extracted [Linux download](https://yawarazad.github.io/yavr/platforms.html#install). Install GCC or Clang as `cc` or set `CC` to the compiler executable. Use trusted code. The standalone app embeds QuickJS and wasm3 0.5.0 and can run offline. The contributor launcher (`node yavr`) uses V8 and Python 3 with ctypes instead.

```sh
./yavr doctor --verify
./yavr test split.yavr --targets native,wasm
./yavr test split.yavr --targets native,wasm --case "three people share ten dollars" --call 1 --json
```

The command checks exported calls made by the selected tests. Agreement on those calls leaves other inputs untested. Use plain `yavr test FILE` to run interpreter tests alone, including scripts and modules outside the [portable subset](../SPEC.md#91-portable-subset).

## Execution contract

1. Link and check the project once. Validate the reachable graph of the entry module's public functions. An unsupported module fails before compilation.
2. Run the named tests in the interpreter. Record each call from a test or its helpers into an exported function, in evaluation order. In `f(f(1))`, the inner call is first. Calls made by an exported function remain inside that invocation. The assertions still run in the interpreter. A failed assertion stops replay.
3. Choose a test by its exact title with `--case TITLE`. The optional `--call N` selects a one-based call in that test for replay. The test itself still runs in full. At most 10,000 calls may be replayed in one run. Use `--timeout-ms N` for a per-call deadline from 1 to 30,000 ms. The default is 1,000 ms.
4. Build the Linux shared library and WebAssembly module once each. Separate worker processes receive compiled code and call inputs. The reference answer stays in the parent. A test adapter translates the argument list into the public C signature. The Linux implementation cleans temporary files after success, failure and handled cancellation.
5. Compare typed results exactly in recorded order. A boolean must be 0 or 1 at the compiled boundary. The report uses strings for signed decimal integers and for `true` or `false`. No integer passes through a JSON floating-point number.

## Reports

Use `--json` for a single object on stdout on success, or stderr on error. A successful `target-check` contains `tests` (name and total exported calls per test), `coveredTests`, `calls` (selected calls), `checked` (counts by target), `timeoutMs`, `wasmEngine`, the entry filename and schema. A selected ordinal adds `selectedCall`. A test with no exported calls counts as skipped for target coverage. An entire run with zero selected calls fails.

The first disagreement includes the source location, both results and a `replay` argument vector. Pass that array to the same executable with the original working directory and source. Add `--json` for another structured report. A changed program can change call numbering.

This example uses the [test-only compiler fixture](../toolchain/test_targets.py) to return 333 from the native adapter. Both unmodified targets return 334.

```json
{
  "schema": 1,
  "kind": "target-mismatch",
  "code": "T002",
  "file": "split.yavr",
  "line": 12,
  "column": 12,
  "test": "three people share ten dollars",
  "call": 1,
  "function": "share",
  "arguments": ["1000", "0", "3", "0"],
  "type": "Int",
  "expected": "334",
  "actual": {"native": "333", "wasm": "334"},
  "different": ["native"],
  "checked": {"native": 1, "wasm": 1},
  "replay": ["test", "split.yavr", "--targets", "native,wasm", "--case", "three people share ten dollars", "--call", "1", "--timeout-ms", "1000"]
}
```

| Exit | Meaning |
| --- | --- |
| 0 | All selected calls agreed. |
| 1 | Reference assertion failed (`T001`) or a target returned a different value (`T002`). |
| 2 | Invalid program or usage, build failure (`E201`), unsupported portable code (`E202`), or a target check could not be requested (`E203`, including missing compiler or empty selection). |
| 3 | Reference runtime fault, or a compiled call failed (`R005`, `target-fault`). |

A compiled fault replaces that target’s value with an object such as `{"error":"timeout"}`, `{"error":"arithmetic"}` or `{"error":"trap"}`. A WebAssembly trap alone cannot identify a specific arithmetic cause. Counts include returned values through the reported call. A fault does not count as a value.

## Acceptance evidence

- [Source tests](../cross.test.mjs) cover both examples, replay, nested calls, typed bounds, booleans, unsupported code and failed assertions.
- [Packaged CLI checks](../toolchain/test_targets.py) exercise a real compiler, an intentionally wrong result, a missing export, arithmetic failure, a nonterminating loop and cancellation. The extracted command runs without Node.js or Python on its search path.
- [Portable interface tests](../targets.test.mjs) check the Linux and WebAssembly contracts against independent calculations. [Browser checks](../toolchain/browser.py) run both examples in Chromium and compare downloaded modules with compiler output.
- [Measurements and raw data](https://yawarazad.github.io/yavr/verification.html#timings) report the cost of cross-target testing, CLI timings and download size.
