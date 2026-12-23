<p align="center"><a href="https://yawarazad.github.io/yavr/"><img width="68" alt="" src="docs/mark.svg"></a></p>
<h1 align="center">YAVR</h1>
<p align="center"><strong>One language. Every platform.</strong></p>
<p align="center"><a href="https://yawarazad.github.io/yavr/playground.html">Try YAVR</a> · <a href="https://yawarazad.github.io/yavr/platforms.html">Install</a> · <a href="https://yawarazad.github.io/yavr/docs.html">Docs</a> · <a href="SPEC.md">Specification</a> · <a href="ROADMAP.md">Development phases</a> · <a href="https://yawarazad.github.io/yavr/benchmarks.html">Benchmarks</a></p>

YAVR is an open-source, general-purpose programming language for people and AI coding tools. Start with a single line. Add functions, tests and modules as your program grows. The compiler infers types and reports errors in plain text or JSON.

Our goal is **write it once, check it everywhere**. Keep the rules of your app, game or service in one language and carry its tests to every platform.

**Build apps and games.** `yavr build bounce.yavr --target app` writes one web page that works offline and saves itself. `--target windows`, `macos` and `android` make apps with their own window or for your phone, from the same file and on any computer. `play` writes the file for Google Play and `ios` an Xcode project. `--target desktop` makes one for the computer you use. [Play Bounce](https://yawarazad.github.io/yavr/apps/bounce.html), [try the task list](https://yawarazad.github.io/yavr/apps/tasks.html) or [read the game](examples/apps/bounce.yavr).

**Works in your editor.** The [VS Code extension](https://yawarazad.github.io/yavr/tools.html#editors) shows mistakes as you type, renames across files and pauses programs to show their values, and `yavr format` keeps files tidy. New here? [Try YAVR in 20 minutes](TRY.md) and tell us where you got stuck.

**Share code between projects.** Run `yavr add ../table` or `yavr add https://github.com/name/table v1.0`. A lock file keeps the exact commit and checksums, so projects build offline. [How packages work](SPEC.md#61-packages)

**Everyday programs work.** A [to-do list](examples/programs/todo.yavr) that saves to a file, a [sales report](examples/programs/sales.yavr), a [log summary](examples/programs/logs.yavr), a [calculator](examples/programs/calculator.yavr) and a [text adventure](examples/programs/adventure.yavr). It also runs a [web service](examples/service/main.yavr) that keeps notes, and [its client](examples/service/client.yavr). A [folder organiser](examples/programs/organise.yavr) and a [reminder list](examples/programs/remind.yavr) use folders, dates and time zones. A [link checker](examples/programs/links.yavr) makes several requests at once. An [expense tracker](examples/database/expenses.yavr) keeps its data in SQLite through [its C library](SPEC.md#93-c-libraries). Programs like these [decide what we build next](ROADMAP.md#how-we-choose-what-to-build).

```yavr
record Sale { item: Text, cents: Int }
sales = [Sale(item: "Tea", cents: 250), Sale(item: "Cake", cents: 400), Sale(item: "Tea", cents: 250)]

var totals: Map<Text, Int> = {}
for sale in sales:
    totals = totals.set(sale.item, totals.get(sale.item, 0) + sale.cents)

for item in sort_by(keys(totals), fn(item) = -totals.get(item, 0)):
    print item, totals.get(item, 0)
```

This prints `Tea 500` and `Cake 400`. [Lists and sorting](SPEC.md#36-lists) · [Functions as values](SPEC.md#38-functions-as-values) · [Files](SPEC.md#72-files-and-interactive-input)

Use `?` to pass a recoverable error through a function. Here the error carries the input that failed to parse.

```yavr
fn number(text: Text) -> Result<Int, Text>:
    match parse_int(text) {
        Some(n) => { return Ok(n) },
        None => { return Err(text) }
    }

fn double(text: Text) -> Result<Int, Text> = Ok(number(text)? * 2)
print double("21"), double("bad")
```

This prints `Ok(42) Err(bad)`. On success, `number(text)?` supplies the integer. On failure, `double` returns the original error before multiplying. [Try it on a list of readings](https://yawarazad.github.io/yavr/playground.html#readings) · [Read the rules](SPEC.md#51-propagating-errors)

Use a generic function to get the first item from any list.

```yavr
fn first<T>(items: List<T>) -> Option<T> = items.get(0)

print first([42, 7])
print first(["tea", "coffee"])
let empty: Option<Int> = first([])
print empty
```

This prints `Some(42)`, `Some(tea)` and `None`. YAVR infers `T` separately at each call. For the empty list, the result annotation supplies the missing type. [Try it with a list of books](https://yawarazad.github.io/yavr/playground.html#first) · [Read the rules](SPEC.md#35-generic-functions)

Use a `Float` to calculate the diagonal of a panel, then choose how many digits to show.

```yavr
fn diagonal(width, height) = sqrt(width * width + height * height)
print "Diagonal", format_float(diagonal(1.2f, 8e-1f), 3), "m"
```

This prints `Diagonal 1.442 m`. The `f` suffix selects binary64 arithmetic. [Try the measurement](https://yawarazad.github.io/yavr/playground.html#measure) · [Read the floating-point rules](SPEC.md#34-floating-point)

For prices, use fixed-point decimals. A 10% service charge on 10.05 comes to exactly 1.005. Round it to cents before splitting the bill.

```yavr
bill = 10.05
fee = round(bill * 0.10, 2)
print "Service", format_decimal(fee, 2)
print "Each", format_decimal((bill + fee) / decimal(2), 2)
```

This prints `Service 1.01` and `Each 5.53`. YAVR stores six fractional digits and rounds ties away from zero. [Run the example](https://yawarazad.github.io/yavr/playground.html#prices) · [Read the arithmetic rules](SPEC.md#33-decimals)

Here’s how an update works. Save the new map under a different name to keep both prices.

```yavr
prices = {"tea": 25, "café": 30}
updated = prices.set("tea", 28)
print prices.get("tea"), updated.get("tea"), updated.get("toast")
```

This prints `Some(25) Some(28) None`. YAVR infers `Map<Text,Int>`. The original price stays at 25 and the missing key returns `None`. [Learn about maps](https://yawarazad.github.io/yavr/docs.html#maps) · [Inspect the word counter](https://yawarazad.github.io/yavr/playground.html?mode=inspect-json#frequency)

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

### Install

| System | Download |
| --- | --- |
| Windows 10 and 11, x86-64 | [yavr-0.1.0-alpha.23-windows-x86_64.zip](https://yawarazad.github.io/yavr/downloads/yavr-0.1.0-alpha.23-windows-x86_64.zip) |
| Windows 11, ARM64 | [yavr-0.1.0-alpha.23-windows-aarch64.zip](https://yawarazad.github.io/yavr/downloads/yavr-0.1.0-alpha.23-windows-aarch64.zip) |
| macOS 11 or later, Apple silicon | [yavr-0.1.0-alpha.23-macos-aarch64.tar.xz](https://yawarazad.github.io/yavr/downloads/yavr-0.1.0-alpha.23-macos-aarch64.tar.xz) |
| macOS 11 or later, Intel | [yavr-0.1.0-alpha.23-macos-x86_64.tar.xz](https://yawarazad.github.io/yavr/downloads/yavr-0.1.0-alpha.23-macos-x86_64.tar.xz) |
| Linux x86-64 | [yavr-0.1.0-alpha.23-linux-x86_64.tar.xz](https://yawarazad.github.io/yavr/downloads/yavr-0.1.0-alpha.23-linux-x86_64.tar.xz) |
| Linux ARM64 | [yavr-0.1.0-alpha.23-linux-aarch64.tar.xz](https://yawarazad.github.io/yavr/downloads/yavr-0.1.0-alpha.23-linux-aarch64.tar.xz) |

Extract the folder and run `yavr` in it. [First steps, checksums and what works on each system](https://yawarazad.github.io/yavr/platforms.html#install). C libraries still need Linux.

### More to try on Linux

[Download 0.1.0-alpha.23](https://yawarazad.github.io/yavr/downloads/yavr-0.1.0-alpha.23-linux-x86_64.tar.xz) · [SHA-256 checksum](https://yawarazad.github.io/yavr/downloads/yavr-0.1.0-alpha.23-linux-x86_64.tar.xz.sha256) · [Installation instructions](https://yawarazad.github.io/yavr/platforms.html#install)

Save both files in a new directory and check the archive with `sha256sum -c yavr-0.1.0-alpha.23-linux-x86_64.tar.xz.sha256`. After it prints `OK`, run the following commands.

```sh
tar -xf yavr-0.1.0-alpha.23-linux-x86_64.tar.xz
cd yavr-0.1.0-alpha.23-linux-x86_64
./yavr doctor
./yavr hello.yavr
./yavr todo.yavr add "Buy tea"
./yavr sales.yavr
./yavr test service/main.yavr
./yavr measurements.yavr
./yavr test measurements.yavr
printf '[1.25, 3e1, -2]\n' | ./yavr measurements.yavr stdin
./yavr readings.yavr
./yavr test readings.yavr
printf '10\nskip\n20\n' | ./yavr readings.yavr stdin
./yavr first.yavr
./yavr test first.yavr
./yavr measure.yavr
./yavr test measure.yavr
./yavr prices.yavr
./yavr test prices.yavr
./yavr frequency.yavr
./yavr test frequency.yavr
./yavr receipt.yavr
./yavr test receipt.yavr
./yavr test signal.yavr
./yavr build split.yavr --target wasm
```

With a C compiler installed, run the native memory example from the extracted folder.

```sh
./yavr build memory.yavr -o memory
./memory 1000000
```

Expect `8 Some([entry, 0]) Some([entry, 999999])`. Rebuild older native programs with Alpha 11 or later to use the collector. In three Alpha 11 runs, resident memory samples after warm-up stayed between 2,472 and 2,480 KiB. [See the workload and measurements](bench/README.md#native-memory-check).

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
| Everyday programs | [Five complete programs](examples/programs) · [Files and input](https://yawarazad.github.io/yavr/docs.html#files) |
| Folders and dates | [Folders](https://yawarazad.github.io/yavr/docs.html#folders) · [Dates and time](https://yawarazad.github.io/yavr/docs.html#dates) |
| Shared code | [Packages](https://yawarazad.github.io/yavr/projects.html#packages) · [Two projects, one package](examples/packages) |
| A web service | [Guide](https://yawarazad.github.io/yavr/docs.html#http) · [Notes service and client](examples/service) |
| Structured data | [Records and fields](https://yawarazad.github.io/yavr/docs.html#records) · [Receipt source](examples/receipt.yavr) |
| Reading and writing JSON | [JSON guide](https://yawarazad.github.io/yavr/docs.html#json) · [Summarize measurements](examples/measurements.yavr) |
| Decimal arithmetic | [Rounding and formatting](https://yawarazad.github.io/yavr/docs.html#decimals) · [Service charge](examples/prices.yavr) |
| Floating point | [Measurements and precision](https://yawarazad.github.io/yavr/docs.html#floats) · [Panel diagonal](examples/measure.yavr) |
| Recoverable errors | [Propagating errors](https://yawarazad.github.io/yavr/match.html#propagation) · [Line readings](examples/readings.yavr) |
| Generic functions | [Type parameters](https://yawarazad.github.io/yavr/docs.html#generics) · [First item](examples/first.yavr) |
| Keyed data | [Maps and lookups](https://yawarazad.github.io/yavr/docs.html#maps) · [Word counter](examples/frequency.yavr) |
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

**Phase 3, everyday programs, is complete on Linux.** [One run from a clean checkout](bench/acceptance/alpha18.json) checks it offline. Files, growing lists, enums with values, functions as values, JSON, error propagation, generic functions, records, maps, decimals and floats work in the browser interpreter, the standalone Linux CLI and native programs. WebAssembly and Linux library exports take integers and return integers or booleans. See the [phase checklist](ROADMAP.md) and [verification results](https://yawarazad.github.io/yavr/verification.html).

| Area | What works today | Next milestone |
| --- | --- | --- |
| Language | Inferred types, decimals, floats, records, maps, generic functions, modules, lists, matching, error propagation, JSON, loops and tests | [The next programs](ROADMAP.md#how-we-choose-what-to-build) |
| Toolchain | Standalone command for Windows, macOS and Linux, browser playground, formatter, language server, debugger and VS Code extension | C libraries on Windows and macOS |
| Web and native | Shared scalar functions, generated C/C++ headers and test replay | [Whole programs on the web through C](spec/wasm-from-c.md) |
| Apps and games | Apps and games as offline pages, Android apps, files for Google Play, iPhone projects and Windows, macOS and Linux windows | Real phones |

Use trusted code. [Native memory management](SPEC.md#101-native-memory) reclaims unused storage automatically. Live data can still exhaust system memory. WebAssembly and Linux library builds use the [portable subset](SPEC.md#91-portable-subset). The language and calling conventions can change during alpha.

In the [Alpha 9 record check](bench/README.md#record-layout-check), GCC 14.2.0 generated identical Linux executables for a loop written with a two-integer record and the same loop written with two integer variables. The result covers this example and build configuration.

[Alpha 8 CLI measurements](https://yawarazad.github.io/yavr/verification.html#timings) compare the Alpha 7 and Alpha 8 Linux downloads. Across five short commands, median wall time fell 44–64% on the test machine. These figures include startup and say little about long-running applications.

The [benchmark report](https://yawarazad.github.io/yavr/benchmarks.html) covers **Alpha 6** across 20 implementations and four short workloads. It measures native builds, includes startup and excludes compilation. [Longer programs](https://yawarazad.github.io/yavr/benchmarks.html#heavy) compare lists, maps and text with C. Another table covers [running a file directly](https://yawarazad.github.io/yavr/benchmarks.html#direct). See the [methodology](bench/README.md) and [raw timings](docs/alpha6.json).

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
