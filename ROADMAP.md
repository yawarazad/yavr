# YAVR development phases

**One language. Every platform.** YAVR is a general-purpose programming language for people and AI coding tools, created by Yawar Azad. Our aim is to take a program from one line to a finished app without rewriting its rules for every platform. The long-term goal is **write it once, check it everywhere**.

[Try YAVR](https://yavr.in/playground.html) · [Language specification](SPEC.md) · [Release history](https://yavr.in/releases.html) · [Contributing](CONTRIBUTING.md)

## Where we are

| Phase | Status | Exit condition |
| --- | --- | --- |
| 0 · Language foundations | Complete through Alpha 6 | One checked language works in a browser, in a terminal and as a Linux executable. |
| 1 · Standalone tools | Linux x86-64 verified | Install a tested Linux CLI, work offline without Node.js and publish repeatable build steps. |
| 2 · Web and native | Scalar targets verified | Build the same module for two targets and verify results and errors using one command. |
| 3 · Everyday programs | Complete in Alpha 18 · Everyday programs, a web service, packages and C libraries work on Linux | Build a long-running, multi-package application with files, data and networking. |
| 4 · Applications and games | Complete in Alpha 20 · Apps and games work in browsers and Linux windows | Deliver an accessible app and a playable game on desktop and the web. |
| 5 · Mobile and distribution | Nearly done · Windows, macOS, Linux, Android and iPhone | Install, run, update and debug real builds on all supported target families. |
| 6 · 1.0 compatibility | In progress | Freeze the language and tools against a public conformance suite. |
| 7 · After 1.0 | Planned | People who did not write YAVR choose it for real work and publish packages for it. |

## How we choose what to build

Through Alpha 16 the language gained a feature with every release, and most of them were about numbers and JSON. Nobody could yet write a to-do list, because lists could not grow and programs could not open a file. These rules keep that from happening again.

1. **Programs decide the order.** Five programs in [examples/programs](examples/programs) stand for everyday work. When one is awkward or impossible to write, fixing that comes before anything else.
2. **A release means a program started working.** Finish the work on `main`, then release when somebody can do something they could not do before. A new built-in alone is no reason to release.
3. **Numbers and JSON are paused.** Fix bugs in them. Add nothing until a program needs it.
4. **Two ways to run, one meaning.** Every feature works in the interpreter and native programs with the same output before it counts as done. The scalar WebAssembly backend gets no new language features. [Whole programs should reach the web through C](spec/wasm-from-c.md).
5. **Limits belong to the playground.** The command line and native programs run until they finish.
6. **One source for each fact.** `node toolchain/release.mjs` writes version numbers, playground examples and the built-in reference. The test suite fails when they are stale.

| Program | What it needed | Status |
| --- | --- | --- |
| [To-do list](examples/programs/todo.yavr) | Growing and changing lists, saving a file | Works |
| [Sales report](examples/programs/sales.yavr) | Reading a file, totals by name, sorting | Works |
| [Log summary](examples/programs/logs.yavr) | Input of any size, counting, the largest first | Works |
| [Calculator](examples/programs/calculator.yavr) | Enums with values that contain themselves | Works |
| [Text adventure](examples/programs/adventure.yavr) | Reading one line at a time, state in records | Works |
| [Notes service](examples/service/main.yavr) | Answering HTTP requests, several files, running without growing | Works |
| [Notes client](examples/service/client.yavr) | Calling a web service, building addresses | Works |
| [Stock list](examples/packages/stock/main.yavr) and [score board](examples/packages/scores/main.yavr) | Two projects sharing one [package](examples/packages/table/table.yavr) | Works |
| [Folder organiser](examples/programs/organise.yavr) | Listing folders, moving files safely | Works |
| [Reminders](examples/programs/remind.yavr) | Dates, time zones, waiting | Works |
| [Link checker](examples/programs/links.yavr) | Several requests at once | Works |
| [Task list app](examples/apps/tasks.yavr) | Controls, events and saving in a browser | Works |
| [Bounce](examples/apps/bounce.yavr) | Drawing, keys, touch, sound, time, and changing one field of a record | Works |
| [Expense tracker](examples/database/expenses.yavr) | Calling SQLite, closing what was opened | Works |

Choose the next programs before choosing features. Good candidates come from people who did not write YAVR.

Each phase ends with a reproducible check. Work can begin on a later phase before every earlier item ships. A checked item needs evidence on the named target. A cross-compiled binary alone does not establish platform support.

## Phase 0 · Language foundations

- [x] Start with a single statement. Support indentation, functions, inferred static types, checked signed integers, booleans, text and homogeneous lists.
- [x] Add loops, pattern matching, enums, Option, Result, local imports and named tests.
- [x] Share one parser and type checker between the [playground](https://yavr.in/playground.html) and CLI. Build native Linux programs with the C backend.
- [x] Expose project structure, type errors and test results to editors and AI tools as JSON. Record a [four-workload baseline](https://yavr.in/benchmarks.html) across 20 implementations.

Evidence includes the [Alpha 6 source](https://github.com/yawarazad/yavr/tree/dde1f5e122c321d97e66b77284096909feb29194), its executable examples, test suites and raw timing data. The benchmark measures short programs including startup.

## Phase 1 · Standalone tools

- [x] Ship a single Linux executable for creating, running, inspecting, checking, testing and building programs. Check with Node.js absent from PATH.
- [x] Give typed command inputs one definition for help, validation and a machine-readable schema. Preserve arguments in existing scripts.
- [x] Provide a pinned build recipe, license notices, a download with a checksum and a clean-install check.
- [x] Verify installation on a second clean Linux distribution and automate standalone checks for each release.

[Build from source](toolchain/build.py) · [Standalone smoke tests](toolchain/check.py) · [Packaged CLI tests](distribution.test.mjs) · [Linux download](https://yavr.in/platforms.html#install)

The standalone CLI embeds QuickJS and shares the same frontend as the browser. A self-hosted compiler is a separate research question. Alpha 8 precompiles the frontend, caches unchanged build outputs and embeds wasm3. Native builds need GCC or Clang. See the [CLI measurements](https://yavr.in/verification.html#timings) and [Alpha 7 Ubuntu checks](https://github.com/yawarazad/yavr/actions/runs/50314187854).

## Phase 2 · Web and native

- [x] Export public scalar functions by name. Compile directly to a browser-loadable WebAssembly module without relying on compiler-internal function numbers.
- [x] Run the same game rules and bill calculations in native Linux and WebAssembly builds. Check every board and a documented range of amounts and group sizes.
- [x] Add one user command to run a module's own tests across targets. On a difference, report function, arguments, target, expected and actual values, and the source location in human-readable and JSON form.
- [x] Define [scalar ABI v1](SPEC.md#91-portable-subset) and generate a C/C++ header. Test invalid inputs, recursive code rejection, division, overflow, the native status codes and WebAssembly traps.
- [ ] Before widening the interface, specify who owns and releases text and collections. Test Unicode and collection lifetimes across the boundary. Both types remain excluded from scalar ABI v1.

The [portable tests](targets.test.mjs) cover all 512 boards × nine taps, nine starting levels and 13 bill amounts × 101 tip percentages × ten group sizes. For each bill the suite checks the tip and each guest’s share. The [live demos](https://yavr.in/lab.html) use JavaScript controls and YAVR calculations.

The [packaged CLI test](toolchain/test_targets.py) reproduces a deliberately wrong result with the reported test name and call number. It also checks a missing export, timeout and cancellation. The [browser check](toolchain/browser.py) exercises the same calculations in Chromium. See the [test contract](spec/cross-target-tests.md) for the limits of these checks.

## Phase 3 · Everyday programs

- [x] Specify [records](SPEC.md#31-records). Construct and read named fields, infer signatures from calls, reject missing and mistyped fields with locations, inspect declarations and run a [receipt](examples/receipt.yavr) in the playground, CLI and native Linux executable. See [tests](records.test.mjs) and [migration notes](SPEC.md#31-records).
- [x] Specify [maps](SPEC.md#32-maps) with text keys, inferred values, `Option` lookups and immutable updates. Verify duplicate keys, first insertion order, inspection and native output with a [word counter](examples/frequency.yavr) and [map tests](maps.test.mjs).
- [x] Specify [fixed-point decimals](SPEC.md#33-decimals) and migration from Alpha 11. Verify the [price example](examples/prices.yavr), signed rounding, checked overflow, parsing and formatting in [decimal tests](decimal.test.mjs).
- [x] Specify [floating point](SPEC.md#34-floating-point), including migration, rounding, conversions and exceptional values. Verify the [measurement example](examples/measure.yavr) and [binary64 tests](float.test.mjs).
- [x] Specify [generic functions](SPEC.md#35-generic-functions) and migration from Alpha 13. Run [one lookup](examples/first.yavr) with integers, text, records and an empty list. Check inference, imports, diagnostics and reuse of compiled instances in the [generic function tests](generics.test.mjs).
- [x] Specify [error propagation](SPEC.md#51-propagating-errors) and migration from Alpha 14. Check the [readings example](examples/readings.yavr) and verify early returns, matching error types and nested calls in the [propagation tests](propagation.test.mjs).
- [x] Replace the cumulative native allocation limit with [automatic memory management](SPEC.md#101-native-memory). Verify escaping values and snapshots with [forced collections](memory.test.mjs) and [measure a million updates](bench/README.md#native-memory-check).
- [x] Define [ownership at library boundaries](SPEC.md#93-c-libraries). Check that `with` closes on every way out of a block, that faults close what is open and that interrupted programs leave a sound database, in the [C library tests](foreign.test.mjs) and the acceptance run.
- [x] Specify [JSON](SPEC.md#71-json) and migration from Alpha 15. Check the [measurements example](examples/measurements.yavr), located parse errors, numeric precision, Unicode and round trips in the [JSON tests](json.test.mjs).
- [x] Write [five everyday programs](#how-we-choose-what-to-build) and add what they need: [growing lists and sorting](SPEC.md#36-lists), [enums with values](SPEC.md#37-enums-with-values), [functions as values](SPEC.md#38-functions-as-values) and [text files](SPEC.md#72-files-and-interactive-input). Compare the interpreter with native programs in the [program tests](programs.test.mjs).
- [x] Remove step, output and input limits from the command line and native programs. Warn about unused variables to catch misspelled assignments.
- [x] Specify [HTTP](SPEC.md#73-http). Run a [notes service](examples/service/main.yavr) and its [client](examples/service/client.yavr) in both runners. Check 33 exact requests, slow clients, restarts and memory after warm-up in the [HTTP tests](http.test.mjs).
- [x] Specify [folders](SPEC.md#74-folders) and [dates and time](SPEC.md#75-dates-and-time). Check awkward names, links, refused moves, 409 times across 9,999 years and three time zones in the [file tests](files.test.mjs).
- [x] Fetch [several addresses at once](SPEC.md#73-http) and keep their order. Check that eight run together in the [HTTP tests](http.test.mjs).
- [x] Make running a file directly fast enough for everyday number work. Check 300 random programs with and without WebAssembly in the [speed tests](speed.test.mjs).
- [x] Update lists, maps and text in place in native programs when nothing else can see them. Compare random programs with the interpreter under forced collection and hash clashes in the [update tests](updates.test.mjs), and [longer work with C](docs/benchmarks.html#heavy).
- [x] Run a file at native speed with `yavr --native FILE`.
- [x] Specify [packages](SPEC.md#61-packages) from folders and git with a lockfile, checksums and offline builds. Check moved tags, edited copies, version conflicts and hostile sources in the [package tests](packages.test.mjs) with both CLIs.
- [x] Document [C libraries](SPEC.md#93-c-libraries) and keep [expenses in SQLite](examples/database/expenses.yavr).
- [x] Answer waiting HTTP requests in order. The acceptance run found a client that waited 2.8 seconds under constant load.

Acceptance requires a small HTTP service and a command-line client built from a clean checkout. Run a sustained load, check memory after warm-up, handle malformed input and retest offline from the lockfile. `python3 toolchain/acceptance.py` does all of this with the network off. [Results](bench/acceptance/alpha18.json) · [How to repeat it](CONTRIBUTING.md#reproducing-the-alpha-18-checks)

No program has needed concurrency beyond HTTP requests, so it moved to Phase 4.

## Phase 4 · Applications and games

- [x] Build an app from four [ordinary functions](SPEC.md#95-apps-and-games) that can be tested in a terminal. Check typing, focus, saving, two open tabs, hostile text and working offline with a [task list](examples/apps/tasks.yavr) in a [real browser](toolchain/app_check.py).
- [x] Provide controls, layout, persistence, keyboard and pointer input, drawing, sound and a clock through the `ui` library, without new syntax.
- [x] Copy a record with changes, because the game needed it on almost every line. See the [record tests](records.test.mjs).
- [x] Show the same file in a [desktop window](SPEC.md#95-apps-and-games) on Linux that installs, saves, resumes and uninstalls.
- [x] Rewrite the prototype's [lamp puzzle](examples/portable/lamps.yavr) and [bill splitter](examples/portable/bill.yavr) without handwritten HTML or JavaScript. They use the same tested rules as the native libraries.
- [x] Deliver a [game that resumes](examples/apps/bounce.yavr). Check keys, pointing, labels, dense screens, resizing, pausing and frame timing.

Acceptance requires installable desktop builds and a browser build using the same tested rules. [Results](bench/apps/alpha20.json) include frame times, memory, startup, file sizes and the size of each host. Desktop windows are checked on Ubuntu 26.04 only. Later checks use [other browsers and screen readers](#phase-5--mobile-and-distribution).

No program has needed concurrency beyond HTTP requests or access to platform features, so both moved to Phase 5.

## Phase 5 · Mobile and distribution

- [ ] Add concurrency beyond HTTP requests if a program needs it, and explicit access to platform capabilities.
- [x] Test apps in Chromium, Firefox and Safari's engine, and look for accessibility problems with axe in all three. Apps can [say their language](SPEC.md#95-apps-and-games). [Results](bench/apps/alpha23.json)
- [x] Listen to an app with real screen readers. GitHub uses the task list with [TalkBack](toolchain/android_check.py) on an emulator and with [VoiceOver](toolchain/voice_check.py) on a Mac, and tries [Safari itself](toolchain/safari_check.py).
- [ ] Ask people who use a screen reader every day.
- [x] Open apps in [their own windows](SPEC.md#95-apps-and-games) on Windows and macOS, built on any computer without a compiler. [One check](toolchain/window_check.py) types, closes and reopens an app on real computers.
- [x] Package the CLI for Linux, macOS and Windows with [verifiable downloads](https://yavr.in/platforms.html#install), update instructions and an uninstall path. Track CPU architectures separately. [One check](toolchain/system_check.py) runs each download on a real machine.
- [x] Add downloads for Linux and Windows on ARM. Both pass their checks on real machines, except native programs on Windows ARM, which are not checked yet.
- [x] Install, update and remove YAVR with [one command](https://yavr.in/platforms.html#install). [One check](toolchain/install_check.py) does it on every system.
- [ ] Sign the Windows and macOS downloads. This needs paid certificates.
- [x] Build [Android apps](SPEC.md#95-apps-and-games) on any system without Android tools. [One check](toolchain/android_check.py) types, leaves, turns the phone, updates and uninstalls on emulators with Android 12 and 17. On Android 10 it checks the message about an old WebView. [Results](bench/apps/alpha22.json)
- [x] Write the [format that Google Play needs](SPEC.md#95-apps-and-games). Google's bundletool accepts it, and the app it makes runs on an emulator.
- [ ] Try Android apps on real phones, and publish one through Google Play.
- [x] Write [Xcode projects](SPEC.md#95-apps-and-games) for iPhone and iPad on any computer. [One check](toolchain/ios_check.py) builds apps with Xcode, then taps, types, turns and updates them on a simulated iPhone and iPad. Apple's audit looks for accessibility problems.
- [ ] Try an iPhone app on a real iPhone. Add permission handling and native APIs when a program needs them.
- [ ] Test a clean install, offline start, suspend, restore, upgrade and data preservation on real devices. Keep the [support table](https://yavr.in/platforms.html#checked) up to date.

Acceptance requires recorded runs on each claimed configuration. Keep experimental targets explicitly labelled until their checks pass.

## Phase 6 · 1.0 compatibility

- [x] Stabilize syntax, binary interfaces, the standard library, project format, diagnostics and editor protocol. The [change policy](SPEC.md#11-conformance-and-change-policy) has no transition period: a changed rule makes the old form a mistake that says how to write it now.
- [x] Publish [conformance cases](conformance/README.md) for parser, checking, execution, native code and web output. Resolve unexplained target differences.
- [x] Review [outside code](spec/outside-code.md), report handling and release provenance. GitHub rebuilds every download and compares it.
- [ ] Test upgrades of sample projects across two release candidates. The [first](https://yavr.in/releases.html#rc1) passes from Alpha 25 and the [second](https://yavr.in/releases.html#rc2) from Alpha 25 and the first.

## Phase 7 · After 1.0

On 24 December 2026 we tried 59 small things that people coming from Python, JavaScript, Go or Rust would expect. Most of what failed is on this list. The order can change when a real program needs something sooner.

**Decide before 1.0**

- [ ] Values inside text. `"n is {n}"` prints the braces today, so giving them a meaning later would change what existing programs print. Either add it before 1.0 or keep joining text with `+` for good.
- [ ] Fix what the first outside testers find confusing. Rules are cheap to change now and expensive later.

**1.1 · Everyday gaps** · Program to write first: a dice game with a high score table, and a report from a CSV file.

- [ ] Random numbers, with a seed so that tests can repeat them.
- [ ] Mathematics: `floor`, `ceil`, powers, logarithms, sine and cosine.
- [ ] Lists: find an item, test whether a list contains it, reverse, and loop with a position.
- [ ] Text: find a position, pad to a width, loop over characters, and write text over several lines.
- [ ] `match` on numbers and text, as well as on enums.
- [ ] Maps with `Int` and enum keys, and sets.
- [ ] Read and write CSV.
- [ ] Environment variables, a chosen exit status, and printing to the error stream.

**1.2 · Larger programs** · Program to write first: a backup tool that compares and compresses folders.

- [ ] Bytes, binary files, Base64 and SHA-256.
- [ ] Run another program and read its output.
- [ ] Turn JSON into a record directly, with an error that names the wrong field.
- [ ] Records and enums with type parameters, such as `Tree<T>`.
- [ ] Say what a type parameter must support, so that one function can compare or sort any suitable type.
- [ ] Text patterns, for searching and checking input.
- [ ] Default values for parameters, and arguments given by name.

**1.3 · Services and work at the same time** · Program to write first: a chat service with a hundred people connected.

- [ ] Do several things at once without shared changing data. Requests are answered one at a time today.
- [ ] Listen beyond this computer, stream long answers, and support WebSocket.
- [ ] A database package, so that nobody has to write C declarations for SQLite.
- [ ] Use several processor cores.

**Apps**

- [ ] Several screens, images, dates, choices from a list, and app icons.
- [ ] Requests to the web from an app.
- [ ] Notifications, camera and location, each with its permission, when a program needs them.
- [ ] Publish one app on Google Play and one on the App Store.

**Tools and speed**

- [ ] Build native programs without installing a C compiler. This is the largest obstacle for beginners on Windows.
- [ ] Compile whole programs to the web [through C](spec/wasm-from-c.md).
- [ ] Bring the slowest [text task](docs/benchmarks.html#heavy) from about 7 times the time of C to under 3.
- [ ] A profiler that shows which lines take the time, and a report of which lines the tests reach.
- [ ] Documentation made from the comments in a package.
- [ ] Conditional breakpoints.

**Trust and people** · These decide whether a language is used, more than any feature.

- [ ] A page where people can find packages, and ten useful packages, some by other authors.
- [ ] A tutorial for a person who has never programmed, tested with such people.
- [ ] Three programs in daily use by people who did not write YAVR.
- [ ] More than one person who can review and release YAVR.
- [ ] Signed downloads for Windows and macOS, and installation through winget and Homebrew.
- [ ] An outside security review.

**Not planned** · There is one way to write each thing. We do not plan classes with inheritance, exceptions, null, macros, a second form of `if` inside expressions, or list comprehensions. An exact error already names the form to use for most of these.

## Throughout development

- **People and AI** · Keep a short versioned [language guide](docs/llms.txt), runnable examples and structured fixes. [Formatting, a language server](SPEC.md#94-formatting-and-editors) and a [VS Code extension](editors/vscode) work since Alpha 19. Every mistake is [reported at once](mistakes.test.mjs). [Renaming](rename.test.mjs) proves that every other name keeps its meaning. A [debugger](debug.test.mjs) works since Alpha 22. Measure first-run success, repair attempts and time to a correct program for people and models separately.
- **Performance** · The goal is the speed of C. [Longer programs](docs/benchmarks.html#heavy) take 1 to 3 times as long as C, and about 7 times for one text task. Each new kind of value gets a C comparison before release. Compare equivalent work with checked outputs. Publish hardware, tool versions, flags, samples, failures and reproducible commands. Measure execution, memory, startup, build time and size separately. Investigate regressions before claiming a win.
- **Simplicity** · Try the smallest readable example first. Every new feature needs a motivating program, a defined failure case and a test. Keep platform details in libraries where possible.

## Current checkpoint and next steps

**1.0 candidate 2 · 24 December 2026** · Apps open in their own windows on Windows, macOS and Linux, and install on Android phones. Editors can pause a program and show its values. The command runs on Windows, macOS and Linux. A [task list](examples/apps/tasks.yavr) and a [game](examples/apps/bounce.yavr) run in browsers and Linux windows from the same files. Editors show mistakes and rename across files. Two projects can share a package. Eight everyday programs and a web service work. Run `./yavr todo.yavr add "Buy tea"` from the extracted folder, or build it with `./yavr build todo.yavr -o todo`.

**Checks** · The [program tests](programs.test.mjs) run each program in the interpreter and as a native executable and compare output, exit status and files. [Direct runs](docs/benchmarks.html#direct) now keep up with Python on number work. For lists, maps and text, use `yavr --native`. [Reproduce the checks](CONTRIBUTING.md#reproducing-the-alpha-18-checks)

**WebAssembly experiment** · Eight whole programs, including all five above, compiled to WebAssembly from the C backend's output and matched their native versions. [Read the findings](spec/wasm-from-c.md).

**Next** · Hear from the first outside testers, settle the two decisions above, and release 1.0. Then start with the [everyday gaps](#phase-7--after-10).
