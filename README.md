[![YAVR, a general-purpose language that starts with one line](docs/preview.jpg)](https://yawarazad.github.io/yavr/)

# YAVR

**An open-source, general-purpose programming language for people and AI coding tools.** Created by [Yawar Azad](https://www.yawar.in/).

[Try YAVR online](https://yawarazad.github.io/yavr/playground.html) · [Learn the language](https://yawarazad.github.io/yavr/docs.html) · [AI tools](https://yawarazad.github.io/yavr/tools.html) · [Benchmarks](https://yawarazad.github.io/yavr/benchmarks.html) · [Releases](https://yawarazad.github.io/yavr/releases.html)

Start with one line.

```yavr
print "Hello, world!"
```

When the program grows, add functions, modules and tests. YAVR infers types from your code. The same scripts run in the browser, on the command line and as native Linux executables.

## Try a real example

Turn a title into a short name for a web address. The result is `a-walk-by-the-sea`.

```yavr
fn slug(title) = join(words(lower(title)), "-")

print slug("  A Walk   by the Sea  ")

test "extra spaces":
    assert slug("Hello   World") == "hello-world"
```

[Edit this program](https://yawarazad.github.io/yavr/playground.html#slug) · [See the inferred types](https://yawarazad.github.io/yavr/playground.html?mode=inspect#slug) · [Run the test](https://yawarazad.github.io/yavr/playground.html?mode=test#slug)

## Run locally

Use Node.js 22 or 24. The interpreter has no npm dependencies.

```sh
git clone https://github.com/yawarazad/yavr.git
cd yavr
node yavr examples/slug.yavr
node yavr test examples/slug.yavr
```

To start a new project, choose an unused directory name.

```sh
node yavr new welcome
node yavr welcome/main.yavr Ada
```

The program prints `Hello, Ada!`. Open [the same two files in the playground](https://yawarazad.github.io/yavr/playground.html#welcome).

## Explore the language

| What you want to do | What to use | Example |
| --- | --- | --- |
| Calculate a total | Integers, lists, `sum` and `len` | [Add prices](examples/cart.yavr) |
| Repeat a task | `for`, `while`, `break` and `continue` | [Filter lines](examples/filter.yavr) |
| Clean up text | `trim`, `split`, `join`, `replace`, `words` and more | [Split a playlist](examples/playlist.yavr) |
| Handle a missing value | `Option` and exhaustive matching | [Parse numbers](examples/parse.yavr) |
| Describe possible outcomes | Enums and `Result` | [Choose a direction](examples/compass.yavr) |
| Build a command-line tool | Arguments, standard input and sibling modules | [Share a function](examples/hello_app) |
| Check a change | Named tests, type checking and structured diagnostics | [Test a function](examples/pages.yavr) |

[Text and loops](https://yawarazad.github.io/yavr/text.html) · [Projects and input](https://yawarazad.github.io/yavr/projects.html) · [Pattern matching](https://yawarazad.github.io/yavr/match.html)

## Work with editors and AI assistants

Ask YAVR for a project's imports, functions, inferred types, enums, tests and source locations. Inspection checks the code without executing it. The output comes from the compiler and requires no account or model.

```sh
node yavr inspect welcome/main.yavr
node yavr inspect welcome/main.yavr --json
node yavr check welcome/main.yavr --json
node yavr test welcome/main.yavr --json
```

[Read the tooling guide](https://yawarazad.github.io/yavr/tools.html) · [Language reference for coding assistants](docs/llms.txt) · [Grammar](docs/core.ebnf)

## Build a native executable

On Linux, install GCC or Clang as `cc`. YAVR generates C11 and invokes the compiler. The finished program runs without Node.js.

```sh
node yavr build welcome/main.yavr -o hello
./hello Ada
```

## Release status

**0.1.0-alpha.6** adds text processing, loop control, project inspection and test results in JSON. The three new keywords `while`, `break` and `continue` are now reserved.

YAVR is experimental. Run trusted programs. Each function has one signature. Text case conversion and whitespace classification use ASCII rules. Native allocations use a 64 MiB arena released at exit. Imports are local. General file access, networking and external packages are future work. [Read the limits](https://yawarazad.github.io/yavr/docs.html#preview).

## Performance and development

[Explore 20 implementations across four workloads](https://yawarazad.github.io/yavr/benchmarks.html). All 2,400 timed outputs matched the reference. These measurements include process startup and exclude builds. See the [methodology](bench/README.md) and [raw data](docs/alpha6.json).

Run `node --test` with Node.js and a C compiler. GitHub Pages publishes the docs directory from main.

[Contribute](CONTRIBUTING.md) · [Language guide](docs/YAVR-Core-0.1.pdf) · [Roadmap](docs/YAVR-Blueprint.pdf) · [Apache 2.0](LICENSE)
