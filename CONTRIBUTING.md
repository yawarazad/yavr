# Contributing to YAVR

Start with a short .yavr program, the command, expected output and actual output. Include the YAVR version and platform. For source runs, include the Node version. Avoid private data. For a patch, add a regression in the relevant test file and run node --test. Keep docs and examples in sync. Describe any change to semantics, effects, dependencies or performance. Distinguish a proposed rule from behavior already shipped.

For performance work include the baseline, inputs, versions, hardware, correctness checks and raw measurements. Report regressions alongside wins.

## Run a review

Use Node.js 22 or 24 and GCC or Clang for the native tests. Run `node --test`. The interpreter, type inference and comparison tool live under docs/ so that the browser and command line share one implementation. The shared CLI lives in cli.mjs. Native lowering lives in compiler.mjs and the Node build host in native.mjs. The standalone host lives in toolchain/host.cpp. The portable checker and direct WebAssembly backend live in docs/portable.mjs and docs/wasm.mjs. Use review.test.mjs for comparisons and cases.test.mjs for pattern matching and backend equivalence. Use language.test.mjs for loop control, text functions, project inspection and JSON test reports. Match the shared signatures in docs/standard.mjs when changing the native implementation. Use projects.test.mjs for imports, input and cross-file behavior. Keep docs/examples.mjs and examples/ in sync. The site tests check example output, local links, page metadata and the benchmark summary.

Submit a minimal change against main. Please explain what you tested and where the behavior differs from the design draft. The docs directory is public. Never commit credentials, sensitive records or personal test data. For a benchmark contribution follow bench/README.md. Keep the historical data intact.

## Release checks

Read the [specification](SPEC.md) and update the [phase checklist](ROADMAP.md) with evidence for any completed work. Keep the website roadmap, release notes, core.ebnf and llms.txt current. The public example tests compare CLI files and browser examples byte for byte.

On Linux use Python 3.9+, tar, XZ, a C compiler, a C++17 compiler and Node.js 22 or 24 for the contributor suite. Build with `python3 toolchain/build.py`. Supply `--archive PATH` for the pinned QuickJS source tarball when offline. Run `python3 toolchain/check.py` to check the standalone host and `node --test` for the full suite. The [portable tests](targets.test.mjs) exercise arithmetic boundaries, rejected code, web modules and C library calls.

For a versioned Linux x86-64 distribution, review the version and runtime requirements before running `python3 toolchain/package.py`. This writes the release archive and its checksum in docs/downloads. Run the distribution tests on a supported machine before publishing. Rebuild in a clean directory and compare checksums using the same toolchain. Treat each versioned download as immutable once published.
