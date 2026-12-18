# Phase 2 proposal · Test a module on Linux and the web

**Proposed after Alpha 7.** The commands in this document describe the next feature. The released commands are listed in the [current specification](../SPEC.md).

## The developer experience

Use the tests already in [split.yavr](../examples/portable/split.yavr). Keep everyday test runs short. A developer opts in to running the same cases across targets.

```sh
yavr test examples/portable/split.yavr --targets native,wasm
yavr test examples/portable/split.yavr --targets native,wasm --json
```

The first version should run on Linux x86-64, exercise the real native library and the WebAssembly module, and work without a Node.js installation. It must never silently substitute the interpreter for either compiled target. The default `yavr test FILE` continues to support the entire interpreter language.

## First implementation

1. Type-check and link once. Collect public functions using the same rules as [portable.mjs](../docs/portable.mjs). Report an unsupported module before invoking a compiler.
2. Run the named tests in the reference interpreter. Record the arguments, result, test name, file and source location for each public function invoked by test code. Preserve the call order. Record inputs as signed decimal strings to keep all 64 bits. Do not treat tests with no exported calls as target coverage.
3. Compile each target once with the same checked source. Use temporary output paths with process isolation, a per-case timeout and cleanup on cancellation. Select and pin a WebAssembly engine for the standalone tool. Verify licenses, offline use, error mapping and the impact on download size before adding the dependency.
4. Replay the recorded calls through the compiled public boundaries. Compare exact typed values to the reference, including booleans. Distinguish arithmetic failure, invalid host arguments, missing target tools, timeouts and missing exports. Never infer a specific arithmetic cause from an unspecified trap.
5. Print counts by target. If one result differs, show the first mismatching call with its arguments, the test, source location and all results. A test name and call ordinal should allow the same case to be selected again. Preserve normal failure semantics when the original assertion fails.

The first version checks the calls exercised by tests. It does not prove that all possible inputs agree. Code inside a test still runs in the interpreter, so the report should name the boundary that was tested.

## Example of a failing check

This is a synthetic fixture with one intentionally incorrect WebAssembly result. It defines the kind of diagnostic to produce. The released compiler computes 334 cents on both targets.

```json
{
  "schema": 1,
  "kind": "target-mismatch",
  "file": "split.yavr",
  "test": "three people share ten dollars",
  "function": "share",
  "call": 1,
  "arguments": ["1000", "0", "3", "0"],
  "type": "Int",
  "expected": "334",
  "actual": {"native": "334", "wasm": "333"}
}
```

Include the call's one-based line and column in real output. Use exit 0 for all covered checks passing, 1 for an assertion or result mismatch, 2 for invalid invocations, unsupported modules or missing tools, and 3 for an unhandled runtime fault. Keep successful JSON on stdout and error JSON on stderr.

## Acceptance checklist

- [ ] Pass both portable examples. Print the number of tests and exported calls actually checked on both targets.
- [ ] Change one result in a test-only adapter. Report the exact test, arguments and divergent target. Replaying the selected case reproduces it. Production builds contain no fault injection flag.
- [ ] Preserve signed bounds, booleans, nested calls, short-circuit expressions and the difference between a trap and a numerical result.
- [ ] Reject missing tools and zero-coverage runs with an actionable message. Keep existing script tests unchanged.
- [ ] Run in a clean temporary directory without Node.js. Verify timeout handling and cleanup for a nonterminating compiled loop.
- [ ] Include real browser runs for both examples and document the embedded engine's version. Publish the added download size and test duration.
