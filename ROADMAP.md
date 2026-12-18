# YAVR development phases

**One language. Every platform.** YAVR is a general-purpose programming language for people and AI coding tools, created by Yawar Azad. Our aim is to take a program from one line to a finished app without rewriting its rules for every platform. The long-term goal is **write it once, check it everywhere**.

[Try YAVR](https://yawarazad.github.io/yavr/playground.html) · [Language specification](SPEC.md) · [Release history](https://yawarazad.github.io/yavr/releases.html) · [Contributing](CONTRIBUTING.md)

## Where we are

| Phase | Status | Exit condition |
| --- | --- | --- |
| 0 · Language foundations | Complete through Alpha 6 | One checked language works in a browser, in a terminal and as a Linux executable. |
| 1 · Standalone tools | Complete in Alpha 7 | Install a tested Linux CLI, work offline without Node.js and publish repeatable build steps. |
| 2 · Web and native | In progress | Build the same module for two targets and verify results and errors using one command. |
| 3 · Everyday programs | Planned | Build a long-running, multi-package application with files, data and networking. |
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

The standalone CLI embeds QuickJS and shares the same frontend as the browser. A self-hosted compiler is a separate research question. Building native executables may require system tools while packaging matures.

## Phase 2 · Web and native

- [x] Export public scalar functions by name. Compile directly to a browser-loadable WebAssembly module without relying on compiler-internal function numbers.
- [x] Run the same game rules and bill calculations in native Linux and WebAssembly builds. Check every board and a documented range of amounts and group sizes.
- [ ] Add one user command to run a module's own tests across targets. On a difference, report function, arguments, target, expected and actual values, and the source location in human-readable and JSON form.
- [ ] Stabilize the native library interface and WebAssembly error contract. Check invalid inputs, recursion, division, overflow, Unicode and collection lifetimes before extending the types that can cross the boundary.

The [portable tests](targets.test.mjs) cover all 512 boards × nine taps, nine starting levels and 13 bill amounts × 101 tip percentages × ten group sizes. For each bill the suite checks the tip and each guest’s share. The [live demos](https://yawarazad.github.io/yavr/lab.html) use JavaScript controls and YAVR calculations.

Acceptance requires the test command to catch an intentionally changed result and print a replayable case. A browser editor alone is insufficient evidence for web compilation.

## Phase 3 · Everyday programs

- [ ] Specify records, maps, decimal and floating-point behaviour, generics and recoverable errors with runnable examples and migration notes.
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

**Verified** · Alpha 7, 18 December 2026. A clean rebuild on Debian 13 x86-64 reproduced the published Linux archive byte for byte. [GitHub Actions on Ubuntu 26.04.1](https://github.com/yawarazad/yavr/actions/runs/50314187854) passed all 188 Alpha 7 tests on both Node.js 22 and 24 with no skips. The release tests exercise the extracted tool with an empty PATH and compare WebAssembly outputs with the source compiler. Run `node --test distribution.test.mjs targets.test.mjs` for the focused checks.

**Next implementation** · Implement the [Phase 2 test proposal](spec/cross-target-tests.md) for the existing test command. Start with [split.yavr](examples/portable/split.yavr). Use the existing tests, report the input that fails and prove the report can be replayed. Keep plain `yavr test` working for scripts outside the portable subset.

Each release should update this file, the [public roadmap](https://yawarazad.github.io/yavr/roadmap.html), the specification and the release notes in the same change. Include the commands and environment used for newly checked items. An item without a demonstrated result stays open.
