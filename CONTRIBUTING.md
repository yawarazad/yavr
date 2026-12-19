# Contributing to YAVR

Start with a short .yavr program, the command, expected output and actual output. Include the YAVR version and platform. For source runs, include the Node version. Avoid private data. For a patch, add a regression in the relevant test file and run node --test. Keep docs and examples in sync. Describe any change to semantics, effects, dependencies or performance. Distinguish a proposed rule from behavior already shipped.

For performance work include the baseline, inputs, versions, hardware, correctness checks and raw measurements. Report regressions alongside wins.

## Run a review

Use Node.js 22 or 24 and GCC or Clang for the native tests. Run `node --test`. The interpreter, type inference and comparison tool live under docs/ so that the browser and command line share one implementation. The shared CLI lives in cli.mjs. Native lowering lives in compiler.mjs and the Node build host in native.mjs. The standalone host lives in toolchain/host.cpp. The portable checker and direct WebAssembly backend live in docs/portable.mjs and docs/wasm.mjs. Use review.test.mjs for comparisons and cases.test.mjs for pattern matching and backend equivalence. Use language.test.mjs for loop control, text functions, project inspection and JSON test reports. Match the shared signatures in docs/standard.mjs when changing the native implementation. Use projects.test.mjs for imports, input and cross-file behavior. Keep docs/examples.mjs and examples/ in sync. The site tests check example output, local links, page metadata and the benchmark summary.

Submit a minimal change against main. Please explain what you tested and where the behavior differs from the design draft. The docs directory is public. Never commit credentials, sensitive records or personal test data. For a benchmark contribution follow bench/README.md. Keep the historical data intact.

## Release checks

Read the [specification](SPEC.md) and update the [phase checklist](ROADMAP.md) with evidence for any completed work. Keep the website roadmap, release notes, core.ebnf and llms.txt current. The public example tests compare CLI files and browser examples byte for byte.

On Linux use Python 3.9+, tar, XZ, a C11 compiler (GCC or Clang), a C++17 compiler and Node.js 22 or 24 for the contributor suite. Build with `python3 toolchain/build.py`. The build verifies SHA-256 digests of pinned QuickJS and wasm3 archives, compiles independent objects in parallel and reuses unchanged outputs. For an offline build supply `--archive QUICKJS_TAR_XZ --wasm3-archive WASM3_TAR_GZ`. Use `--clean` to force a rebuild. Run `python3 toolchain/check.py` to check the standalone host and `node --test` for the full suite. The [portable tests](targets.test.mjs) exercise arithmetic boundaries, rejected code, web modules and C library calls.

For a versioned Linux x86-64 distribution, review the version and runtime requirements before running `python3 toolchain/package.py`. This writes the release archive and its checksum in docs/downloads. Run the distribution tests on a supported machine before publishing. Rebuild in a clean directory and compare checksums using the same toolchain. Treat each versioned download as immutable once published.

## Reproducing the Alpha 9 checks

1. Run `node --test records.test.mjs` for construction, inference, module identity, errors, source locations, equality, generated C and the portable boundary. Run `node --test` for all regressions and the packaged download.
2. Run `python3 toolchain/build.py` followed by `python3 toolchain/check.py`. The latter checks the receipt, its inferred signature, the location of a deliberate typo and a native build. For a second clean build, use the same pinned sources, compiler and linker, run `python3 toolchain/package.py` in the second checkout and compare both binaries and both archives with `cmp`.
3. With Python Playwright installed, run `python3 toolchain/browser.py --chromium /path/to/chromium`. It compares the receipt across the browser, packaged frontend and native executable. It also checks the two portable demos.
4. Reproduce the [record layout check](bench/README.md#record-layout-check). Byte identity depends on the compiler and linker. Every toolchain must produce the expected numerical results.

## Reproducing the Alpha 8 checks

- Run `node --test cross.test.mjs targets.test.mjs distribution.test.mjs` for both command implementations, the examples and a deliberately faulty compiler fixture. The packaged CLI runs without Node.js or Python on its PATH.
- With Python Playwright and Chromium installed, run `python3 toolchain/browser.py --chromium /path/to/chromium` after building the CLI. This serves the docs locally, compares Linux and browser outputs, checks downloaded modules and exercises both demos at three widths.
- Use `python3 bench/cli.py --rounds 101 > /tmp/yavr-cli.json` to time both archived Linux builds including launch. Review CPU, versions, inputs, samples and outputs before comparing. Keep the published measurements unchanged.
