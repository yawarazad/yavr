[![YAVR — See what your code changes](docs/preview.jpg)](https://yawarazad.github.io/yavr/)

# YAVR

[Try a comparison](https://yawarazad.github.io/yavr/#compare) · [Playground](https://yawarazad.github.io/yavr/#play) · [Documentation](https://yawarazad.github.io/yavr/docs.html) · [Benchmarks](https://yawarazad.github.io/yavr/benchmarks.html) · [Contribute](CONTRIBUTING.md)

YAVR is an experimental, open-source programming language by [Yawar Azad](https://www.yawar.in/). It helps people review changes written by humans and AI.

## Which student gets a different answer?

A proposed edit changes `score >= 40` to `score > 40`. Both functions type-check. Compare the original and the edit on every score from 0 to 100.

```sh
git clone https://github.com/yawarazad/yavr.git
cd yavr
node yavr compare examples/review/before.yavr examples/review/after.yavr passes 0 100
```

```text
1 of 101 inputs changed
passes(40): true -> false
```

You decide which rule is correct. The [browser demo](https://yawarazad.github.io/yavr/#compare) turns your choice into a test. For an agent or editor, append `--json` to get a structured list of changed inputs. Comparisons cover only the selected integers.

## Get started

Use Node.js 22 or 24. No npm install is needed.

```sh
node yavr run examples/hello.yavr
node yavr check examples/boundary.yavr --json
node yavr test examples/boundary.yavr
node yavr call examples/boundary.yavr passes 40
```

### Build a native executable

On Linux with GCC or Clang available as `cc`, try the experimental C11 backend.

```sh
node yavr build examples/boundary.yavr --entry passes -o passes
./passes 40
node --test
```

### What works in 0.1.0-alpha.2

- A parser and static checks for function signatures, basic types, mutation, returns and console effects.
- A browser and CLI interpreter with signed 64-bit arithmetic, lists, loops and named tests.
- Side-by-side comparison of pure functions taking one integer. Up to 1,001 inputs, subject to evaluation limits.
- Native compilation of scalar functions and range loops. Lists and test execution use the interpreter.

This preview is for trusted programs. The generated binaries lack an interpreter step limit. Enums, exhaustive matching, user-defined generic types and file capabilities are design work. The files in [spec/](spec/) illustrate future syntax.

## Inspect the measurements

[20 implementations · 4 workloads · 30 trials each](https://yawarazad.github.io/yavr/benchmarks.html)

All 2,400 timed answers matched a reference. Fresh-process wall time includes startup and excludes builds. See the [sources and experimental limits](bench/README.md) and [raw data](docs/results.json). This measures specific programs on one machine.

## Development

Run `node --test` with Node.js and a C compiler. Preview the site with `python3 -m http.server 8000 --directory docs`. GitHub Pages publishes the docs directory from main.

[Core draft](docs/YAVR-Core-0.1.pdf) · [Research roadmap](docs/YAVR-Blueprint.pdf) · [Apache-2.0](LICENSE)
