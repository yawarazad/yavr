<p align="center"><a href="https://yawarazad.github.io/yavr/"><img width="68" alt="" src="docs/mark.svg"></a></p>
<h1 align="center">YAVR</h1>
<p align="center"><strong>One language. Every platform.</strong></p>
<p align="center"><a href="https://yawarazad.github.io/yavr/playground.html">Try YAVR</a> · <a href="https://yawarazad.github.io/yavr/platforms.html">Install</a> · <a href="https://yawarazad.github.io/yavr/docs.html">Docs</a> · <a href="SPEC.md">Specification</a> · <a href="ROADMAP.md">Development phases</a> · <a href="https://yawarazad.github.io/yavr/benchmarks.html">Benchmarks</a></p>

YAVR is an open-source, general-purpose programming language for people and AI coding tools. Start with a single line. Add functions, tests and modules as your program grows. The compiler infers types and reports errors in plain text or JSON.

Our goal is **write it once, check it everywhere**. Keep the rules of your app, game or service in one language and carry its tests to every platform.

**Alpha 9 adds records.** Give related values a name and type, then use them in lists, functions and tests. The checker catches misspelled fields and wrong values before the program runs. [Print a receipt in the browser](https://yawarazad.github.io/yavr/playground.html#receipt) or build the same program for Linux.

```yavr
record Item { name: Text, price: Int, count: Int }

fn subtotal(item) = item.price * item.count

tea = Item(name: "Tea", price: 25, count: 2)
print tea.name, subtotal(tea)
```

This prints `Tea 50`. YAVR infers `subtotal(item: Item) -> Int` from the call and the field types. [Learn about records](https://yawarazad.github.io/yavr/docs.html#records) · [Inspect the example as JSON](https://yawarazad.github.io/yavr/playground.html?mode=inspect-json#receipt)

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

[Download 0.1.0-alpha.9](https://yawarazad.github.io/yavr/downloads/yavr-0.1.0-alpha.9-linux-x86_64.tar.xz) · [SHA-256 checksum](https://yawarazad.github.io/yavr/downloads/yavr-0.1.0-alpha.9-linux-x86_64.tar.xz.sha256) · [Installation instructions](https://yawarazad.github.io/yavr/platforms.html#install)

Save both files in a new directory and check the archive with `sha256sum -c yavr-0.1.0-alpha.9-linux-x86_64.tar.xz.sha256`. After it prints `OK`, run the following commands.

```sh
tar -xf yavr-0.1.0-alpha.9-linux-x86_64.tar.xz
cd yavr-0.1.0-alpha.9-linux-x86_64
./yavr doctor
./yavr hello.yavr
./yavr receipt.yavr
./yavr test receipt.yavr
./yavr test signal.yavr
./yavr build split.yavr --target wasm
```

The CLI embeds the precompiled YAVR frontend, QuickJS and wasm3 0.5.0. No separate Node.js or Python installation is needed. This build needs glibc 2.38+ and libstdc++ with GLIBCXX_3.4.29+. Native compilation and cross-target checks require GCC or Clang as `cc` or via `CC`. See the [source build](https://yawarazad.github.io/yavr/platforms.html#source) for a locally linked executable.

### One test, two compiled targets

Run these commands in the extracted folder with a C compiler installed. The first verifies your installation. The second checks three exported calls on each target. The third selects a single call for a tool to inspect.

```sh
./yavr doctor --verify
./yavr test split.yavr --targets native,wasm
./yavr test split.yavr --targets native,wasm --case "three people share ten dollars" --call 1 --json
```

The interpreter runs your assertions. YAVR replays the calls they exercise through a real Linux shared library and compiled WebAssembly. Exports accept integers and return an integer or boolean. Plain `yavr test` still works for the full language. [How replay works](spec/cross-target-tests.md) · [Run the web demo](https://yawarazad.github.io/yavr/lab.html#split)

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
| Structured data | [Records and fields](https://yawarazad.github.io/yavr/docs.html#records) · [Receipt source](examples/receipt.yavr) |
| A quick script | [Lists, functions and loops](https://yawarazad.github.io/yavr/docs.html) · [Text processing](https://yawarazad.github.io/yavr/text.html) |
| A command-line tool | [Typed inputs, generated help and JSON Schema](https://yawarazad.github.io/yavr/platforms.html#inputs) |
| A multi-file project | [Public functions, imports and tests](https://yawarazad.github.io/yavr/projects.html) |
| A web or native module | [WebAssembly and C examples](https://yawarazad.github.io/yavr/platforms.html#web) |
| Handling missing data | [Pattern matching, Option and Result](https://yawarazad.github.io/yavr/match.html) |

## For editors and AI assistants

Use compiler facts to guide edits. Inspect a project for imports, inferred types, record fields, inputs, tests and source locations without running the program. Then check the change and run its tests. No model, account or hosted service is required.

```sh
./yavr inspect welcome/main.yavr --json
./yavr check welcome/main.yavr --json
./yavr test welcome/main.yavr --json
```

[Tooling guide](https://yawarazad.github.io/yavr/tools.html) · [Short language guide for AI](docs/llms.txt) · [Grammar](docs/core.ebnf)

## Status and next steps

**Phase 3 is underway.** Records work in the browser interpreter, the standalone Linux CLI and native programs. Maps are next. WebAssembly and Linux library exports remain scalar. See the [phase checklist](ROADMAP.md) and [verification results](https://yawarazad.github.io/yavr/verification.html).

| Area | What works today | Next milestone |
| --- | --- | --- |
| Language | Inferred types, records, functions, modules, lists, matching, loops and tests | Maps, more numeric types and packages |
| Toolchain | Standalone Linux x86-64 CLI, browser playground and source launcher | Broader installation coverage and editor support |
| Web and native | Shared scalar functions, generated C/C++ headers and test replay | Safe text and collection exchange |
| Apps and games | Working examples with host-provided controls | Graphics, audio, networking, native UI and mobile builds |

Use trusted code. Native programs retain temporary allocations until exit with a 64 MiB cap. WebAssembly and Linux library builds use the [portable subset](SPEC.md#91-portable-subset). The language and calling conventions can change during alpha.

In the [Alpha 9 record check](bench/README.md#record-layout-check), GCC 14.2.0 generated identical Linux executables for a loop written with a two-integer record and the same loop written with two integer variables. The result covers this example and build configuration.

[Alpha 8 CLI measurements](https://yawarazad.github.io/yavr/verification.html#timings) compare the Alpha 7 and Alpha 8 Linux downloads. Across five short commands, median wall time fell 44–64% on the test machine. These figures include startup and say little about long-running applications.

The [benchmark report](https://yawarazad.github.io/yavr/benchmarks.html) covers **Alpha 6** across 20 implementations and four short workloads. It includes startup and excludes compilation. See the [methodology](bench/README.md) and [raw timings](docs/alpha6.json).

## Work from source

```sh
git clone https://github.com/yawarazad/yavr.git
cd yavr
python3 toolchain/build.py
python3 toolchain/check.py
.build/yavr examples/hello.yavr
```

On Linux the standalone build needs Python 3.9+, XZ support, C11 and C++17 compilers and pinned QuickJS and wasm3 sources. The build downloads and verifies both or accepts [offline archives](CONTRIBUTING.md). As a contributor you can also run `node yavr examples/hello.yavr` with Node.js 22 or 24. The source launcher also needs Python 3 for cross-target checks. The full suite uses `node --test`, a C compiler, Python and tar.

Created by [Yawar Azad](https://www.yawar.in/) · [Contribute](CONTRIBUTING.md) · [Releases](https://yawarazad.github.io/yavr/releases.html) · [Apache 2.0](LICENSE) · [QuickJS notice](toolchain/QuickJS-LICENSE.txt) · [wasm3 notice](toolchain/Wasm3-LICENSE.txt)
