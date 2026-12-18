<p align="center"><a href="https://yawarazad.github.io/yavr/"><img width="68" alt="" src="docs/mark.svg"></a></p>
<h1 align="center">YAVR</h1>
<p align="center"><strong>One language. Every platform.</strong></p>
<p align="center"><a href="https://yawarazad.github.io/yavr/playground.html">Try YAVR</a> · <a href="https://yawarazad.github.io/yavr/platforms.html">Install</a> · <a href="https://yawarazad.github.io/yavr/docs.html">Docs</a> · <a href="SPEC.md">Specification</a> · <a href="ROADMAP.md">Development phases</a> · <a href="https://yawarazad.github.io/yavr/benchmarks.html">Benchmarks</a></p>

YAVR is an open-source, general-purpose programming language for people and AI coding tools. Start with a single line. Add functions, tests and modules as your program grows. The compiler infers types and reports errors in plain text or JSON.

Our goal is **write it once, check it everywhere**. Keep the rules of your app, game or service in one language and carry its tests to every platform.

**Alpha 7 is available.** Run scripts in a browser or on Linux. Compile programs into native Linux executables. Export a subset of functions to WebAssembly and Linux shared libraries. Graphics, desktop and mobile app frameworks, networking and cross-target test commands are on the [roadmap](ROADMAP.md).

## See it working

[Play Signal](https://yawarazad.github.io/yavr/lab.html) · [Split a bill](https://yawarazad.github.io/yavr/lab.html#split) · [Read the source](examples/portable) · [Edit and download WebAssembly](https://yawarazad.github.io/yavr/playground.html#split)

Here is the tip calculation from the bill splitter. It works in cents and rounds a half cent up.

```yavr
pub fn tip(bill, percent) = (bill * percent + 50) / 100

test "half a cent rounds up":
    assert tip(105, 10) == 11
```

Both demos compile their YAVR functions in your browser. A native Linux program can call the same functions. Our [tests](targets.test.mjs) check all 4,608 one-tap puzzle moves and 13,130 sample bill combinations against independent calculations on the two targets. HTML and JavaScript handle the browser controls.

## Your first program

```yavr
print "Hello, world!"
```

[Run it now](https://yawarazad.github.io/yavr/playground.html#hello). No account or install required.

### Install on Linux x86-64

[Download 0.1.0-alpha.7](https://yawarazad.github.io/yavr/downloads/yavr-0.1.0-alpha.7-linux-x86_64.tar.xz) · [SHA-256 checksum](https://yawarazad.github.io/yavr/downloads/yavr-0.1.0-alpha.7-linux-x86_64.tar.xz.sha256) · [Installation instructions](https://yawarazad.github.io/yavr/platforms.html#install)

Save both files in a new directory and check the archive with `sha256sum -c yavr-0.1.0-alpha.7-linux-x86_64.tar.xz.sha256`. After it prints `OK`, run the following commands.

```sh
tar -xf yavr-0.1.0-alpha.7-linux-x86_64.tar.xz
cd yavr-0.1.0-alpha.7-linux-x86_64
./yavr doctor
./yavr hello.yavr
./yavr test signal.yavr
./yavr build split.yavr --target wasm
```

The CLI embeds QuickJS and the YAVR compiler frontend. It runs without Node.js. This build needs glibc 2.38+ and libstdc++ with GLIBCXX_3.4.32+. Native compilation requires GCC or Clang. See the [source build](https://yawarazad.github.io/yavr/platforms.html#source) for a locally linked executable.

### Build something of your own

In the extracted directory, create a two-file program. Build a native executable with a C compiler installed as `cc`.

```sh
./yavr new welcome
./yavr welcome/main.yavr Ada
./yavr test welcome/main.yavr
./yavr build welcome/main.yavr -o hello
./hello Ada
```

| Build or learn | Start here |
| --- | --- |
| A quick script | [Lists, functions and loops](https://yawarazad.github.io/yavr/docs.html) · [Text processing](https://yawarazad.github.io/yavr/text.html) |
| A command-line tool | [Typed inputs, generated help and JSON Schema](https://yawarazad.github.io/yavr/platforms.html#inputs) |
| A multi-file project | [Public functions, imports and tests](https://yawarazad.github.io/yavr/projects.html) |
| A web or native module | [WebAssembly and C examples](https://yawarazad.github.io/yavr/platforms.html#web) |
| Handling missing data | [Pattern matching, Option and Result](https://yawarazad.github.io/yavr/match.html) |

## For editors and AI assistants

Use compiler facts to guide edits. Inspect a project for imports, inferred types, inputs, tests and source locations without running the program. Then check the change and run its tests. No model, account or hosted service is required.

```sh
./yavr inspect welcome/main.yavr --json
./yavr check welcome/main.yavr --json
./yavr test welcome/main.yavr --json
```

[Tooling guide](https://yawarazad.github.io/yavr/tools.html) · [Short language guide for AI](docs/llms.txt) · [Grammar](docs/core.ebnf)

## Status and next steps

**Phases 0 and 1 are complete. Phase 2 is in progress.** Read the [development checklist](ROADMAP.md), [test proposal](spec/cross-target-tests.md) and [Alpha 7 verification results](https://github.com/yawarazad/yavr/actions/runs/50314187854).

| Area | What works today | Next milestone |
| --- | --- | --- |
| Language | Inferred types, functions, modules, lists, matching, loops and tests | Records, maps, more numeric types and packages |
| Toolchain | Standalone Linux x86-64 CLI, browser playground and source launcher | Broader installation coverage and editor support |
| Web and native | Public integer functions with integer or boolean results | One test command across both targets with replayable failures |
| Apps and games | Working examples with host-provided controls | Graphics, audio, networking, native UI and mobile builds |

Use trusted code. Native programs retain temporary allocations until exit with a 64 MiB cap. WebAssembly and Linux library builds use the [portable subset](SPEC.md#91-portable-subset). The language and calling conventions can change during alpha.

The [benchmark report](https://yawarazad.github.io/yavr/benchmarks.html) covers **Alpha 6** across 20 implementations and four short workloads. It includes startup and excludes compilation. See the [methodology](bench/README.md) and [raw timings](docs/alpha6.json).

## Work from source

```sh
git clone https://github.com/yawarazad/yavr.git
cd yavr
python3 toolchain/build.py
python3 toolchain/check.py
.build/yavr examples/hello.yavr
```

On Linux the standalone build needs Python 3.9+, XZ support, C and C++17 compilers and a pinned QuickJS source archive. As a contributor you can also run `node yavr examples/hello.yavr` with Node.js 22 or 24. The full suite uses `node --test`, a C compiler, Python and tar.

Created by [Yawar Azad](https://www.yawar.in/) · [Contribute](CONTRIBUTING.md) · [Releases](https://yawarazad.github.io/yavr/releases.html) · [Apache 2.0](LICENSE) · [QuickJS notice](toolchain/QuickJS-LICENSE.txt)
