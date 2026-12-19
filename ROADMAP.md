# YAVR development phases

**One language. Every platform.** YAVR is a general-purpose programming language for people and AI coding tools, created by Yawar Azad. Our aim is to take a program from one line to a finished app without rewriting its rules for every platform. The long-term goal is **write it once, check it everywhere**.

[Try YAVR](https://yawarazad.github.io/yavr/playground.html) · [Language specification](SPEC.md) · [Release history](https://yawarazad.github.io/yavr/releases.html) · [Contributing](CONTRIBUTING.md)

## Where we are

| Phase | Status | Exit condition |
| --- | --- | --- |
| 0 · Language foundations | Complete through Alpha 6 | One checked language works in a browser, in a terminal and as a Linux executable. |
| 1 · Standalone tools | Linux x86-64 verified | Install a tested Linux CLI, work offline without Node.js and publish repeatable build steps. |
| 2 · Web and native | Scalar targets verified | Build the same module for two targets and verify results and errors using one command. |
| 3 · Everyday programs | In progress · Records verified | Build a long-running, multi-package application with files, data and networking. |
| 4 · Applications and games | Planned | Deliver an accessible app and a playable game on desktop and the web. |
| 5 · Mobile and distribution | Planned | Install, run, update and debug real builds on all supported target families. |
| 6 · 1.0 compatibility | Planned | Freeze the language and tools against a public conformance suite. |

Each phase ends with a reproducible check. Work can begin on a later phase before every earlier item ships. A checked item needs evidence on the named target. A cross-compiled binary alone does not establish platform support.

## Phase 0 · Language foundations

- [x] Start with a single statement. Support indentation, functions, inferred static types, checked signed integers, booleans, text and homogeneous lists.
- [x] Add loops, pattern matching, enums, Option, Result, local imports and named tests.
- [x] Share one parser and type checker between the [playground](https://yawarazad.github.io/yavr/playground.html) and CLI. Build native Linux programs with the C backend.
- [x] Expose project structure, type errors and test results to editors and AI tools as JSON. Record a [four-workload baseline](https://yawarazad.github.io/yavr/benchmarks.html) across 20 implementations.

Evidence includes the [Alpha 6 source](https://github.com/yawarazad/yavr/tree/dde1f5e122c321d97e66b77284096909feb29194), its executable examples, test suites and raw timing data. The benchmark measures short programs including startup.

## Phase 1 · Standalone tools

- [x] Ship a single Linux executable for creating, running, inspecting, checking, testing and building programs. Check with Node.js absent from PATH.
- [x] Give typed command inputs one definition for help, validation and a machine-readable schema. Preserve arguments in existing scripts.
- [x] Provide a pinned build recipe, license notices, a download with a checksum and a clean-install check.
- [x] Verify installation on a second clean Linux distribution and automate standalone checks for each release.

[Build from source](toolchain/build.py) · [Standalone smoke tests](toolchain/check.py) · [Packaged CLI tests](distribution.test.mjs) · [Linux download](https://yawarazad.github.io/yavr/platforms.html#install)

The standalone CLI embeds QuickJS and shares the same frontend as the browser. A self-hosted compiler is a separate research question. Alpha 8 precompiles the frontend, caches unchanged build outputs and embeds wasm3. Native builds need GCC or Clang. See the [CLI measurements](https://yawarazad.github.io/yavr/verification.html#timings) and [Alpha 7 Ubuntu checks](https://github.com/yawarazad/yavr/actions/runs/50314187854).

## Phase 2 · Web and native

- [x] Export public scalar functions by name. Compile directly to a browser-loadable WebAssembly module without relying on compiler-internal function numbers.
- [x] Run the same game rules and bill calculations in native Linux and WebAssembly builds. Check every board and a documented range of amounts and group sizes.
- [x] Add one user command to run a module's own tests across targets. On a difference, report function, arguments, target, expected and actual values, and the source location in human-readable and JSON form.
- [x] Define [scalar ABI v1](SPEC.md#91-portable-subset) and generate a C/C++ header. Test invalid inputs, recursive code rejection, division, overflow, the native status codes and WebAssembly traps.
- [ ] Before widening the interface, specify who owns and releases text and collections. Test Unicode and collection lifetimes across the boundary. Both types remain excluded from scalar ABI v1.

The [portable tests](targets.test.mjs) cover all 512 boards × nine taps, nine starting levels and 13 bill amounts × 101 tip percentages × ten group sizes. For each bill the suite checks the tip and each guest’s share. The [live demos](https://yawarazad.github.io/yavr/lab.html) use JavaScript controls and YAVR calculations.

The [packaged CLI test](toolchain/test_targets.py) reproduces a deliberately wrong result with the reported test name and call number. It also checks a missing export, timeout and cancellation. The [browser check](toolchain/browser.py) exercises the same calculations in Chromium. See the [test contract](spec/cross-target-tests.md) for the limits of these checks.

## Phase 3 · Everyday programs

- [x] Specify [records](SPEC.md#31-records). Construct and read named fields, infer signatures from calls, reject missing and mistyped fields with locations, inspect declarations and run a [receipt](examples/receipt.yavr) in the playground, CLI and native Linux executable. See [tests](records.test.mjs) and [migration notes](SPEC.md#31-records).
- [ ] Specify and implement maps, including key types, missing keys, duplicate keys, iteration order and updates.
- [ ] Specify decimal and floating-point behaviour, generics and recoverable errors with runnable examples and migration notes.
- [ ] Replace the process-lifetime allocation limit for long-running workloads. Define ownership at external library boundaries and test cancellation and resource cleanup.
- [ ] Add filesystem paths, files, JSON, time, HTTP, concurrency and explicit access to platform capabilities.
- [ ] Publish reproducible dependency resolution with a lockfile, local packages, offline builds and a documented foreign function interface.

Acceptance requires a small HTTP service and a command-line client built from a clean checkout. Run a sustained load, check memory after warm-up, handle malformed input and retest offline from the lockfile.

## Phase 4 · Applications and games

- [ ] Provide event handling, accessible controls, layout, persistence, keyboard and pointer input, drawing, audio and a frame clock through libraries.
- [ ] Build a working web interface and desktop window from shared YAVR logic. Replace the prototype's handwritten host controls where the libraries allow it.
- [ ] Deliver a saved-state game and an offline-capable app. Check keyboard navigation, screen-reader labels, high-DPI screens, resizing, resume and frame timing.

Acceptance requires installable desktop builds and a browser build using the same tested rules. Publish frame-time percentiles, memory use, startup time, download size and the code each host still needs.

## Phase 5 · Mobile and distribution

- [ ] Package the CLI for Linux, macOS and Windows with signed or verifiable downloads, update instructions and an uninstall path. Track CPU architectures separately.
- [ ] Add Android and iOS projects, touch, permission handling, native APIs and application lifecycle support.
- [ ] Test a clean install, offline start, suspend, restore, upgrade and data preservation on real devices. Publish a support matrix by OS, architecture and tool version.

Acceptance requires recorded runs on each claimed configuration. Keep experimental targets explicitly labelled until their checks pass.

## Phase 6 · 1.0 compatibility

- [ ] Stabilize syntax, binary interfaces, the standard library, project format, diagnostics and editor protocol. Define a deprecation window and migration tools.
- [ ] Publish conformance fixtures for parser, checking, execution, native code and web output. Resolve unexplained target differences.
- [ ] Review dependencies, report handling and release provenance. Test upgrades of sample projects across two release candidates and document maintenance commitments.

## Throughout development

- **People and AI** · Keep a short versioned [language guide](docs/llms.txt), runnable examples and structured fixes. Add formatting, language-server navigation and debugging. Measure first-run success, repair attempts and time to a correct program for people and models separately.
- **Performance** · Compare equivalent work with checked outputs. Publish hardware, tool versions, flags, samples, failures and reproducible commands. Measure execution, memory, startup, build time and size separately. Investigate regressions before claiming a win.
- **Simplicity** · Try the smallest readable example first. Every new feature needs a motivating program, a defined failure case and a test. Keep platform details in libraries where possible.

## Current checkpoint and next steps

**Alpha 9 · 19 December 2026** · The first Phase 3 milestone is verified. Run `./yavr receipt.yavr`, `./yavr test receipt.yavr` and `./yavr inspect receipt.yavr --json` in the [Linux download](https://yawarazad.github.io/yavr/platforms.html#install). Build with `./yavr build receipt.yavr -o receipt`. The browser, CLI and native executable all print `Tea 50`, `Toast 30` and `Total 80`. The checker reports a misspelled `item.prcie` at line 7, column 26. [Try the receipt](https://yawarazad.github.io/yavr/playground.html#receipt)

**Checks** · On Debian 13 x86-64 with GCC 14.2.0 and Node.js 24.24.0, `node --test` passed all 235 tests with no skips. This includes 33 record tests in `node --test records.test.mjs`. A clean offline rebuild reproduced the executable and compressed download byte for byte. Run `python3 toolchain/check.py` for the standalone CLI. The [browser check](toolchain/browser.py) with Chromium 158 also confirmed the original 95,082 scalar outputs. A [two-million-update loop](bench/README.md#record-layout-check) compiled to identical Linux binaries with a two-integer record and with separate variables. Native text and list allocations still live until exit. [Reproduce the checks](CONTRIBUTING.md#reproducing-the-alpha-9-checks)

**Next implementation** · Start maps with a word-frequency example. Define text keys, value inference, duplicate keys, update semantics, absent-key handling through `Option` and deterministic iteration. Check Unicode keys, type errors, inspection and native equivalence. Keep records and maps outside portable exports until layout, ownership and lifetime rules pass their own tests.

## Earlier checkpoints

**Alpha 8 · 19 December 2026** · On Linux x86-64, run `./yavr doctor --verify` in the extracted folder with GCC or Clang available, then `./yavr test split.yavr --targets native,wasm`. The bill splitter checks three exported calls on each target. The puzzle checks six. A separate Chromium 158 run agreed with native Linux on 95,082 outputs. [Commands, data and timings](https://yawarazad.github.io/yavr/verification.html)

**Release checks** · A clean Debian 13 x86-64 checkout with GCC 14.2.0 and the pinned archives reproduced the executable and compressed download byte for byte. The clean build took 22.43 seconds and the next unchanged build took 0.24 seconds in one local run. `node --test` passed 202 tests with no skips on Node.js 24.24.0. See [how to reproduce the checks](CONTRIBUTING.md#reproducing-the-alpha-8-checks).

## Release policy

Each release should update this file, the [public roadmap](https://yawarazad.github.io/yavr/roadmap.html), the specification and the release notes in the same change. Include the commands and environment used for newly checked items. An item without a demonstrated result stays open.
