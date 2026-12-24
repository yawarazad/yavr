<p align="center"><a href="https://yawarazad.github.io/yavr/"><img width="68" alt="" src="docs/mark.svg"></a></p>
<h1 align="center">YAVR</h1>
<p align="center"><strong>One language. Every platform.</strong></p>
<p align="center"><a href="https://yawarazad.github.io/yavr/playground.html">Playground</a> · <a href="https://yawarazad.github.io/yavr/docs.html">Guide</a> · <a href="https://yawarazad.github.io/yavr/platforms.html">Install</a> · <a href="SPEC.md">Specification</a> · <a href="ROADMAP.md">Roadmap</a> · <a href="https://yawarazad.github.io/yavr/releases.html">Releases</a></p>
<p align="center"><a href="https://github.com/yawarazad/yavr/actions/workflows/check.yml"><img alt="Checks" src="https://github.com/yawarazad/yavr/actions/workflows/check.yml/badge.svg?branch=main"></a></p>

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

This prints `Tea 500` and `Cake 400`. [Try it in your browser](https://yawarazad.github.io/yavr/playground.html).

> [!NOTE]
> YAVR is in alpha. The current version is 0.1.0-alpha.23, and the language can still change. Use it for trusted code.

## Install

**macOS and Linux**

```sh
curl -fsSL https://yawarazad.github.io/yavr/install.sh | sh
```

**Windows**, in PowerShell

```powershell
irm https://yawarazad.github.io/yavr/install.ps1 | iex
```

No administrator, Node.js or Python is needed. Run the same command again to update. [Downloads, removal and what works on each system](https://yawarazad.github.io/yavr/platforms.html)

Open a new terminal and write your first program.

```sh
yavr new hello
yavr hello/main.yavr
yavr test hello/main.yavr
```

## What you can make

| Make | With | Look at |
| --- | --- | --- |
| A script or tool | `yavr sales.yavr` | [To-do list](examples/programs/todo.yavr), [sales report](examples/programs/sales.yavr), [folder organiser](examples/programs/organise.yavr) |
| A fast native program | `yavr build sales.yavr` | [Speed compared with C](https://yawarazad.github.io/yavr/benchmarks.html#heavy) |
| A web service | `yavr service/main.yavr 8080` | [Notes service and client](examples/service) |
| An app or game as one web page | `yavr build bounce.yavr --target app` | [Play Bounce](https://yawarazad.github.io/yavr/apps/bounce.html), [its source](examples/apps/bounce.yavr) |
| An app with its own window | `--target windows` or `macos` | [How windows work](SPEC.md#95-apps-and-games) |
| A phone app | `--target android`, `play` or `ios` | [Phones and stores](https://yawarazad.github.io/yavr/docs.html#android) |
| A module for the web or C | `--target wasm` or `lib` | [Portable functions](https://yawarazad.github.io/yavr/platforms.html#web) |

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

The language also has [records](https://yawarazad.github.io/yavr/docs.html#records), [maps](https://yawarazad.github.io/yavr/docs.html#maps), [generic functions](https://yawarazad.github.io/yavr/docs.html#generics), [JSON](https://yawarazad.github.io/yavr/docs.html#json), [files and dates](https://yawarazad.github.io/yavr/docs.html#files), [web requests](https://yawarazad.github.io/yavr/docs.html#http), [packages](https://yawarazad.github.io/yavr/projects.html#packages) and [C libraries on Linux](SPEC.md#93-c-libraries).

## Tools

- **VS Code** · [The extension](https://yawarazad.github.io/yavr/tools.html#editors) shows mistakes as you type, renames across files and has a debugger.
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

Created by [Yawar Azad](https://www.yawar.in/) · [Apache 2.0](LICENSE) · Includes [QuickJS](toolchain/QuickJS-LICENSE.txt) and [wasm3](toolchain/Wasm3-LICENSE.txt)
