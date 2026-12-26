<p align="center"><a href="https://yavr.in/"><img width="68" alt="" src="docs/mark.svg"></a></p>
<h1 align="center">YAVR</h1>
<p align="center"><strong>One language. Every platform.</strong></p>
<p align="center"><a href="https://yavr.in/playground.html">Playground</a> · <a href="https://yavr.in/docs.html">Guide</a> · <a href="https://yavr.in/platforms.html">Install</a> · <a href="SPEC.md">Specification</a> · <a href="ROADMAP.md">Roadmap</a> · <a href="https://yavr.in/releases.html">Releases</a></p>
<p align="center"><a href="https://github.com/yawarazad/yavr/actions/workflows/check.yml"><img alt="Checks" src="https://github.com/yawarazad/yavr/actions/workflows/check.yml/badge.svg?branch=main"></a> <a href="https://doi.org/10.5281/zenodo.25651804"><img alt="DOI" src="https://zenodo.org/badge/DOI/10.5281/zenodo.25651804.svg"></a></p>

YAVR is an open-source programming language for scripts, tools, web services, apps and games. Start with one line. The compiler infers types, explains mistakes in plain words and carries your tests to every platform.

```yavr
record Sale { item: Text, cents: Int }
sales = [Sale(item: "Tea", cents: 250), Sale(item: "Cake", cents: 400), Sale(item: "Tea", cents: 250)]

var totals: Map<Text, Int> = {}
for sale in sales:
    totals = totals.set(sale.item, totals.get(sale.item, 0) + sale.cents)

for item in sort_by(keys(totals), fn(item) = -totals.get(item, 0)):
    print item, totals.get(item, 0)
```

This prints `Tea 500` and `Cake 400`. [Try it in your browser](https://yavr.in/playground.html).

> [!NOTE]
> This is a release candidate for YAVR 1.0. The current version is 1.0.0-rc.2. The language only changes now if testing finds a mistake. Use it for trusted code.

## Install

**macOS and Linux**

```sh
curl -fsSL https://yavr.in/install.sh | sh
```

**Windows**, in PowerShell

```powershell
irm https://yavr.in/install.ps1 | iex
```

No administrator, Node.js or Python is needed. `yavr update` gets the newest version and `yavr uninstall` removes everything again. [Downloads, removal and what works on each system](https://yavr.in/platforms.html)

It is ready at once. Write your first program.

```sh
yavr new hello
yavr hello/main.yavr
yavr test hello/main.yavr
```

## What you can make

| Make | With | Look at |
| --- | --- | --- |
| A script or tool | `yavr sales.yavr` | [To-do list](examples/programs/todo.yavr), [sales report](examples/programs/sales.yavr), [folder organiser](examples/programs/organise.yavr) |
| A fast native program | `yavr build sales.yavr` | [Speed compared with C](https://yavr.in/benchmarks.html#heavy) |
| A web service | `yavr service/main.yavr 8080` | [Notes service and client](examples/service) |
| An app or game as one web page | `yavr build bounce.yavr --target app` | [Play Bounce](https://yavr.in/apps/bounce.html), [its source](examples/apps/bounce.yavr) |
| An app with its own window | `--target windows` or `macos` | [How windows work](SPEC.md#95-apps-and-games) |
| A phone app | `--target android`, `play` or `ios` | [Phones and stores](https://yavr.in/docs.html#android) |
| A module for the web or C | `--target wasm` or `lib` | [Portable functions](https://yavr.in/platforms.html#web) |

You can build apps for Windows, macOS and Android on any computer. An iPhone app becomes an Xcode project, because Apple allows only Xcode on a Mac to build it.

## A closer look

**Mistakes are values.** `?` passes a problem to the caller, and `match` handles every case.

```yavr
fn number(text: Text) -> Result<Int, Text>:
    match parse_int(text) {
        Some(n) => { return Ok(n) },
        None => { return Err(text) }
    }

fn double(text: Text) -> Result<Int, Text> = Ok(number(text)? * 2)
print double("21"), double("bad")
```

This prints `Ok(42) Err(bad)`.

**Money is exact.** Decimals keep six digits after the point and never drift.

```yavr
bill = 10.05
fee = round(bill * 0.10, 2)
print "Service", format_decimal(fee, 2)
```

This prints `Service 1.01`.

**Tests live beside the code** and run on every target.

```yavr
pub fn tip(bill, percent) = (bill * percent + 50) / 100

test "half a cent rounds up":
    assert tip(105, 10) == 11
```

The language also has [records](https://yavr.in/docs.html#records), [maps](https://yavr.in/docs.html#maps), [generic functions](https://yavr.in/docs.html#generics), [JSON](https://yavr.in/docs.html#json), [files and dates](https://yavr.in/docs.html#files), [web requests](https://yavr.in/docs.html#http), [packages](https://yavr.in/projects.html#packages) and [C libraries on Linux](SPEC.md#93-c-libraries).

## Tools

- **VS Code** · [The extension](https://yavr.in/tools.html#editors) shows mistakes as you type, renames across files and has a debugger.
- **Any editor** · `yavr lsp` is a language server and `yavr dap` a debugger.
- **AI assistants** · `yavr check`, `inspect` and `test` answer in JSON. There is a [short guide for models](docs/llms.txt).
- **Formatting** · `yavr format` keeps files tidy.

## Help us

[Try YAVR for 20 minutes](TRY.md) and [tell us where you got stuck](https://github.com/yawarazad/yavr/issues/new?template=feedback.yml). That decides what we improve next. To change YAVR itself, read [CONTRIBUTING.md](CONTRIBUTING.md).

```sh
git clone https://github.com/yawarazad/yavr.git
cd yavr
node yavr examples/hello.yavr
node --test
```

## Cite YAVR

Azad, Y. (2026). *YAVR programming language* (Version 1.0.0-rc.2) [Computer software]. Zenodo. https://doi.org/10.5281/zenodo.25651805

[BibTeX and the DOI for all versions](https://yavr.in/docs.html#cite)

Created by [Yawar Azad](https://www.yawar.in/) · [Apache 2.0](LICENSE) · Includes [QuickJS](toolchain/QuickJS-LICENSE.txt) and [wasm3](toolchain/Wasm3-LICENSE.txt)
