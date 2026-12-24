# Contributing to YAVR

Start with a short .yavr program, the command, expected output and actual output. Include the YAVR version and platform. For source runs, include the Node version. Avoid private data. For a patch, add a regression in the relevant test file and run node --test. For a language rule, add a [conformance case](conformance/README.md). Keep docs and examples in sync. Describe any change to semantics, effects, dependencies or performance. Distinguish a proposed rule from behavior already shipped.

For performance work include the baseline, inputs, versions, hardware, correctness checks and raw measurements. Report regressions alongside wins.

## Choose what to work on

Everyday programs decide the order of work. Read [how we choose what to build](ROADMAP.md#how-we-choose-what-to-build) first. A proposal for a language feature should start with a program that is awkward or impossible to write today. New numeric and JSON features are paused.

A feature is done when the interpreter and native programs agree on it, under `-DYAVR_GC_STRESS` and the [sanitizer wrapper](#reproducing-the-alpha-12-checks) as well.

HTTP has two implementations with the same rules. `native-http.mjs` serves native programs and the standalone CLI. `toolchain/source-http.mjs` serves the Node.js launcher. Change both and add the exact request to `http.test.mjs`, which compares every byte of their answers.

C library calls exist only in native programs. `native-foreign.mjs` holds the handles and `foreign` in `compiler.mjs` writes each call. A new way to leave a block must close the handles in `withs` first.

The interpreter turns functions into closures in `docs/yavr.mjs` and moves number work to WebAssembly through `accelerator` in `docs/wasm.mjs`. Neither may change a result, an error or its location. `speed.test.mjs` compares them on random programs. Set `YAVR_CLI=.build/yavr` to test the standalone CLI.

`compiler.mjs` gives a variable an `own_` flag when it is updated from itself. Any use that could keep the value must go through `expr`, which clears the flag. Use `peek` only where the value is read and dropped at once. Define `YAVR_WEAK_HASH` to force map keys to clash.

## Run a review

Use Node.js 22 or 24 and GCC or Clang for the native tests. Run `node --test`. The interpreter, type inference and comparison tool live under docs/ so that the browser and command line share one implementation. The shared CLI lives in cli.mjs. What it shows in a terminal lives in console.mjs. Native lowering lives in compiler.mjs and the Node build host in native.mjs. The standalone host lives in toolchain/host.cpp. The portable checker and direct WebAssembly backend live in docs/portable.mjs and docs/wasm.mjs. Use review.test.mjs for comparisons and cases.test.mjs for pattern matching and backend equivalence. Use language.test.mjs for loop control, text functions, project inspection and JSON test reports. Match the shared signatures in docs/standard.mjs when changing the native implementation. Use projects.test.mjs for imports, input and cross-file behavior. Run `node toolchain/release.mjs` after changing an example or a built-in. It rewrites docs/examples.mjs and the built-in reference. The site tests check example output, local links, page metadata and the benchmark summary.

Submit a minimal change against main. Please explain what you tested and where the behavior differs from the design draft. The docs directory is public. Never commit credentials, sensitive records or personal test data. For a benchmark contribution follow bench/README.md. Keep the historical data intact.

## Release checks

Release when a program that did not work starts working. Until then, keep finished work on `main`.

`package.json` holds the version. Run `node toolchain/release.mjs 1.0.0-rc.N` to change it everywhere, then write the release note. `node toolchain/release.mjs --check` fails if a version, a playground example or the built-in reference is stale. The site tests run the same check.

Read the [specification](SPEC.md) and update the [phase checklist](ROADMAP.md) with evidence for any completed work. Keep the website roadmap, release notes, core.ebnf and llms.txt current. The public example tests compare CLI files and browser examples byte for byte.

On Linux use Python 3.9+, tar, XZ, a C11 compiler (GCC or Clang), a C++17 compiler and Node.js 22 or 24 for the contributor suite. Build with `python3 toolchain/build.py`. The build verifies SHA-256 digests of pinned QuickJS and wasm3 archives, compiles independent objects in parallel and reuses unchanged outputs. For an offline build supply `--archive QUICKJS_TAR_XZ --wasm3-archive WASM3_TAR_GZ`. Use `--clean` to force a rebuild. Run `python3 toolchain/check.py` to check the standalone host and `node --test` for the full suite. The [portable tests](targets.test.mjs) exercise arithmetic boundaries, rejected code, web modules and C library calls.

**Downloads** · Build the command for this computer first, then for each system with `python3 toolchain/build.py --target NAME --zig PATH` and [Zig](https://ziglang.org/) 0.17.1. Zig lets the Linux command run on systems with glibc 2.31. `python3 toolchain/build.py --help` lists the names. `python3 toolchain/package.py` then writes all archives and checksums into docs/downloads. Never change a download after its release.

**Same programs from the same sources** · GitHub builds every download again and runs `python3 toolchain/package.py --check`, which compares what is inside. `python3 toolchain/upgrade_check.py OLD_ARCHIVE NEW_ARCHIVE` runs the sample projects of an older download with both versions. Read [outside code](spec/outside-code.md) before a release.

**Installer** · `docs/install.sh` and `docs/install.ps1` are the commands on the home page. `python3 toolchain/install_check.py` installs, updates and removes YAVR in a folder of its own. GitHub runs it on every system.

GitHub Pages serves `yavr.in` from docs. Keep the file `docs/CNAME`.

**Real machines** · On the other system, `python3 toolchain/system_check.py --archive FILE` checks the download, its checksum and about 40 behaviours. GitHub runs it for every push. Under Wine, name the command as `wine PATH/yavr.exe`.

**Android** · `app-android.mjs` writes the package and `app-android-sign.mjs` signs it. The compiled part in `app-android-shell.mjs` comes from `toolchain/android/`. After changing that folder, run `python3 toolchain/android.py --sdk ANDROID_SDK --jdk JDK` with platform 36 and build tools 36.0.0. A test fails if they differ. `app-play.mjs` writes the format of Google Play from the same parts. Start an emulator, then run `python3 toolchain/android_check.py --yavr .build/yavr --adb PATH --serial SERIAL --report FILE`. `--talkback` listens to an app with TalkBack instead, on an emulator that has just started.

**iPhone** · `app-ios.mjs` writes the Xcode project from `toolchain/ios/`. Run `node toolchain/release.mjs` after changing that folder. On a Mac with Xcode, `python3 toolchain/ios_check.py --archive FILE --device iPad` builds apps and uses them on a simulated iPad, or an iPhone without `--device`. The taps are in `toolchain/ios-touch/`.

**Without phones or a Mac** · GitHub runs the Android, iPhone, iPad, Safari, VoiceOver, Chromium, Firefox and Linux window checks when a push changes something that apps use. See `.github/workflows/phones.yml`. To run them by hand, choose Phones and Safari under Actions, then Run workflow. Pictures of every screen are kept for two weeks. A commit that already passed is not checked again.

Update the table under What we have tried in `docs/platforms.html` after a check passes on a system for the first time.

**Browsers** · `toolchain/app_check.py --browser firefox` and `--browser webkit` use the apps in Firefox and in Safari's engine. `--axe FILE` also looks for accessibility problems with [axe-core](https://github.com/dequelabs/axe-core).

**Windows and macOS windows** · `app-window.mjs` writes the files and signs the Mac app. The compiled parts in `app-window-shell.mjs` come from `toolchain/desktop/`. After changing that folder, run `python3 toolchain/desktop.py --zig PATH` with Zig 0.17.1. A test fails if they differ. GitHub runs `toolchain/window_check.py` on real computers. It types and moves the mouse.

## Reproducing the Alpha 20 checks

1. Run `node --test`. Repeat `app.test.mjs` and `rename.test.mjs` with `YAVR_CLI=.build/yavr`.
2. Run `python3 toolchain/app_check.py --chromium PATH --desktop --report bench/apps/alpha20.json` to use four apps in a real browser and two in desktop windows. It needs Playwright, WebKitGTK, `broadwayd` and `dbus-run-session`. The windows open on a private display.
3. Follow the Alpha 19 steps below with the Alpha 20 sources.

`docs/app.mjs` runs apps in the page, `app-desktop.mjs` holds the window around it and `docs/library.mjs` the `ui` module. `node toolchain/release.mjs` joins them into `app-runtime.mjs` and rebuilds the live demo. `connect` in `docs/names.mjs` finds the declaration of every name. Teach it about any new syntax that introduces names. A test fails for each name it does not know.

## Reproducing the Alpha 19 checks

1. Run `node --test`. Repeat `editor.test.mjs` with the standalone build as `YAVR_CLI=.build/yavr node --test editor.test.mjs`. It respaces every program in the repository at random and expects the formatter to recover it.
2. Run `python3 toolchain/extension.py` to pack the VS Code extension. The same sources give the same bytes.
3. Follow the Alpha 18 steps below with the Alpha 19 sources.

The checker runs normally until the first mistake. Then `mistakes` in `docs/yavr.mjs` runs it again with a list to fill. Throw `quiet` in `docs/check.mjs` where a value is unknown only because of an earlier mistake.

## Reproducing the Alpha 18 checks

1. Run `node --test`. Repeat `packages.test.mjs` with the standalone build as `YAVR_CLI=.build/yavr node --test packages.test.mjs`. The tests make their own git repositories and need no network.
2. Repeat `foreign.test.mjs`, `http.test.mjs` and `updates.test.mjs` with `CC=clang` and the sanitizer wrapper described below.
3. Run `python3 toolchain/acceptance.py --report /tmp/acceptance.json`. It takes about 3 minutes and needs `unshare` with user namespaces, `ip`, curl and libsqlite3.so.0. It copies the committed files, builds the CLI and runs the rest without a network. Add `--working-tree` to include uncommitted changes. Close other work first, because the load uses every core.
4. Follow the Alpha 17 steps below with the Alpha 18 sources.

## Reproducing the Alpha 17 checks

1. Run `node --test`. Repeat `node --test collections.test.mjs enums.test.mjs functions.test.mjs programs.test.mjs http.test.mjs` with `CC=clang` and with the [sanitizer wrapper](#reproducing-the-alpha-12-checks) plus `-DYAVR_GC_STRESS`. Forced collection makes three large workloads exceed their time limit (the long list, the very deep value and the large map). Run those three with the sanitizers alone.
2. Run `python3 toolchain/build.py`, `python3 toolchain/package.py` and `python3 toolchain/check.py`. The last one runs the five programs, a log of 6,000 lines and 9,000 nested calls in the standalone CLI.
3. Optionally repeat the [WebAssembly experiment](spec/wasm-from-c.md) with `WASI_CC="zig cc -target wasm32-wasi" node toolchain/wasi.mjs`.

## Reproducing the Alpha 16 checks

1. Run `node --test json.test.mjs` with GCC and then `CC=clang node --test json.test.mjs`. Repeat with the [sanitizer wrapper](#reproducing-the-alpha-12-checks) and add `-DYAVR_GC_STRESS` to its compiler arguments. Run `node --test` for the complete suite.
2. Run `python3 toolchain/build.py`, `python3 toolchain/package.py` and `python3 toolchain/check.py`. Verify the checksum and extract the archive. Run `./yavr measurements.yavr` and `./yavr test measurements.yavr` in the extracted directory. Expect `{"count":3,"total":21.75}` and two passing tests. Try `printf '[1,\n  2,]\n' | ./yavr measurements.yavr stdin` and check for a JSON error on line 2 at column 5.
3. With Playwright installed, run `python3 toolchain/browser.py --binary /path/to/extracted/yavr --chromium /path/to/chromium`. It compares 100 round trips against Python and checks five input streams in Chromium, the CLI and native Linux. Replacing `json_items(data)` with `json_items(text)` gives `E102` at line 4, column 22.
4. Run the [offline build comparison](#reproducing-the-alpha-10-checks) with the Alpha 16 sources and compare the executable and archive byte for byte.

## Reproducing the Alpha 15 checks

1. Run `node --test propagation.test.mjs` with GCC and again with `CC=clang`. Add `-DYAVR_GC_STRESS` to the compiler arguments in the [sanitizer wrapper](#reproducing-the-alpha-12-checks) and repeat with that wrapper as `CC`. Run `node --test` for the complete suite.
2. Run `python3 toolchain/build.py`, `python3 toolchain/package.py` and `python3 toolchain/check.py`. Verify the checksum, extract the archive and run `./yavr readings.yavr` and `./yavr test readings.yavr` in the extracted directory. The two tests should pass. Run `printf '10\nskip\n20\n' | ./yavr readings.yavr stdin` and expect `Err(InvalidLine(number: 2, text: skip))`.
3. With Playwright installed, run `python3 toolchain/browser.py --binary /path/to/extracted/yavr --chromium /path/to/chromium`. It compares seven input streams in Chromium, the CLI and a native program. Changing the error type in `report` to `Text` should produce `E102` at the question mark on line 19, column 41.
4. Repeat the [offline build comparison](#reproducing-the-alpha-10-checks) with the Alpha 15 sources. Compare the CLI and the compressed Linux archive byte for byte.

## Reproducing the Alpha 14 checks

1. Run `node --test generics.test.mjs` with GCC and then with `CC=clang`. Repeat with the [sanitizer wrapper](#reproducing-the-alpha-12-checks) and add `-DYAVR_GC_STRESS` to the compiler arguments in the wrapper. This forces collection at each safe point. Run `node --test` for the full suite.
2. Run `python3 toolchain/build.py`, `python3 toolchain/package.py` and `python3 toolchain/check.py`. Verify the checksum and extract the archive. Run `./yavr first.yavr`, `./yavr test first.yavr` and `./yavr inspect first.yavr --json` from the extracted directory. Expect four output lines, two passing tests and one declaration of `first` with `typeParameters` set to `["T"]`.
3. Run `python3 toolchain/browser.py --binary /path/to/extracted/yavr --chromium /path/to/chromium` with Playwright installed. It compares the results with the CLI and native executable. The browser and CLI checks replace `first([42, 7])` with `first(42)` and verify the diagnostic at line 6, column 13.
4. Repeat the [offline build comparison](#reproducing-the-alpha-10-checks) with the Alpha 14 sources and pinned archives. Check both the CLI and the compressed Linux package.

## Reproducing the Alpha 13 checks

1. Run `node --test float.test.mjs` with GCC, then repeat with `CC=clang` and the [sanitizer wrapper](#reproducing-the-alpha-12-checks). The tests include fixed-place rounding, the smallest positive binary64 value, checked failures and 4,196 text round trips across the exponent range. Run `node --test` for the complete suite.
2. Run `python3 toolchain/build.py`, `python3 toolchain/package.py` and `python3 toolchain/check.py`. Verify the checksum and extract the archive. From the extracted directory, run `./yavr doctor --verify`, `./yavr measure.yavr` and `./yavr test measure.yavr`. Expect `Diagonal 1.442 m` and two passing tests.
3. Run `python3 toolchain/browser.py --binary /path/to/extracted/yavr --chromium /path/to/chromium` with Playwright installed. It compares 400 panel diagonals against a high-precision calculation at 3 and 17 decimal places. It also checks the mixed-type diagnostic and runtime errors in Chromium.
4. Follow the [offline rebuild procedure](#reproducing-the-alpha-10-checks) with the Alpha 13 sources, pinned archives and the same compiler versions. Compare both the executable and the compressed archive.

## Reproducing the Alpha 12 checks

1. Run `node --test decimal.test.mjs` with GCC, then repeat with `CC=clang`. The suite checks the price example, 112 signed products and quotients, range boundaries, invalid text and the portable export restrictions. Run `node --test` for the whole suite.
2. To check the generated C on Linux, set `CC` to the path of an executable shell script containing `#!/bin/sh` on its first line and `exec cc -fsanitize=address,undefined -fno-omit-frame-pointer -fno-sanitize-recover=all -no-pie "$@"` on its second. Repeat the decimal tests with this compiler.
3. Run `python3 toolchain/build.py`, `python3 toolchain/package.py` and `python3 toolchain/check.py`. Verify the checksum and extract the Linux archive. From the extracted directory, run `./yavr prices.yavr` and `./yavr test prices.yavr`. Expect `Service 1.01`, `Each 5.53` and two passing tests.
4. Repeat the [browser and offline checks](#reproducing-the-alpha-10-checks) using the Alpha 12 files. Pass `--binary /path/to/extracted/yavr` to `toolchain/browser.py`. It checks the price example and the mixed-number error on line 2, then compares fees and shares for 401 amounts with Python’s `Decimal`.

## Reproducing the Alpha 11 checks

1. Run `node --test memory.test.mjs` and `node --test`. The short memory cases use `-DYAVR_GC_STRESS` to collect at every safe point. The longer runs use the default threshold. Set `CC=clang` to repeat with Clang.
2. Run `python3 toolchain/build.py` and `python3 toolchain/check.py`. The latter builds the million-update workload. Use the same [browser and offline checks](#reproducing-the-alpha-10-checks) with the Alpha 11 package.
3. Reproduce the [native memory check](bench/README.md#native-memory-check) with `python3 bench/memory.py > /tmp/yavr-memory.json`. Keep the original samples unchanged.
4. Changes to native storage must cover surviving values as well as reclamation. The collector is in `memory.mjs`, map traversal is in `maps.mjs` and `compiler.mjs` generates roots and type-specific visitors. Exercise new storage paths under forced collections, including partially initialized results and callers.

## Reproducing the Alpha 10 checks

1. Run `node --test maps.test.mjs` for map inference, key diagnostics, immutable updates, iteration, native builds and the portable boundary. Run `node --test` for all tests including the downloadable CLI.
2. Run `python3 toolchain/build.py` and `python3 toolchain/check.py`. Run `.build/yavr examples/frequency.yavr`, then `.build/yavr build examples/frequency.yavr -o .build/frequency` and `.build/frequency`. Both runs should print `tea 3`, `café 2` and `चाय 1`. Pass a quoted phrase as the first argument to change the input.
3. With Python Playwright available, run `python3 toolchain/browser.py --chromium /path/to/chromium`. This checks both the receipt and word counter, their types and diagnostics, and both portable demos.
4. In a separate clean copy of the same sources, build again using `--archive` and `--wasm3-archive` with the pinned inputs and the same compilers. Run `python3 toolchain/package.py` there. Compare `.build/yavr` and the Alpha 10 archive in `docs/downloads` against the originals with `cmp`.

## Reproducing the Alpha 9 checks

1. Run `node --test records.test.mjs` for construction, inference, module identity, errors, source locations, equality, generated C and the portable boundary. Run `node --test` for all regressions and the packaged download.
2. Run `python3 toolchain/build.py` followed by `python3 toolchain/check.py`. The latter checks the receipt, its inferred signature, the location of a deliberate typo and a native build. For a second clean build, use the same pinned sources, compiler and linker, run `python3 toolchain/package.py` in the second checkout and compare both binaries and both archives with `cmp`.
3. With Python Playwright installed, run `python3 toolchain/browser.py --chromium /path/to/chromium`. It compares the receipt across the browser, packaged frontend and native executable. It also checks the two portable demos.
4. Reproduce the [record layout check](bench/README.md#record-layout-check). Byte identity depends on the compiler and linker. Every toolchain must produce the expected numerical results.

## Reproducing the Alpha 8 checks

- Run `node --test cross.test.mjs targets.test.mjs distribution.test.mjs` for both command implementations, the examples and a deliberately faulty compiler fixture. The packaged CLI runs without Node.js or Python on its PATH.
- With Python Playwright and Chromium installed, run `python3 toolchain/browser.py --chromium /path/to/chromium` after building the CLI. This serves the docs locally, compares Linux and browser outputs, checks downloaded modules and exercises both demos at three widths.
- Use `python3 bench/cli.py --rounds 101 > /tmp/yavr-cli.json` to time both archived Linux builds including launch. Review CPU, versions, inputs, samples and outputs before comparing. Keep the published measurements unchanged.
