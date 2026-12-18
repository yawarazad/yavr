[![YAVR, a general-purpose language that starts with one line](docs/preview.jpg)](https://yawarazad.github.io/yavr/)

# YAVR

[Playground](https://yawarazad.github.io/yavr/playground.html) · [Learn YAVR](https://yawarazad.github.io/yavr/docs.html) · [Benchmarks](https://yawarazad.github.io/yavr/benchmarks.html) · [Releases](https://yawarazad.github.io/yavr/releases.html) · [Contribute](CONTRIBUTING.md)

YAVR is an experimental, open-source, general-purpose programming language by [Yawar Azad](https://www.yawar.in/). Start with a single line.

```yavr
print "Hello, world!"
```

[Run this in your browser →](https://yawarazad.github.io/yavr/playground.html#hello)

## Write a script

```yavr
prices = [12, 5, 8]
print "Items", len(prices)
print "Total", sum(prices)
```

A function can be one expression. YAVR infers the parameter and return types, then checks every call.

```yavr
fn double(n) = n * 2

for n in [1, 2, 3]:
    print n, "doubled is", double(n)
```

Try [strings](examples/greet.yavr), [conditions](examples/light.yavr), [loops](examples/total.yavr), [named choices](examples/theme.yavr) and [safe list access](examples/option.yavr).

## Run locally

Use Node.js 22 or 24. No npm install is needed.

```sh
git clone https://github.com/yawarazad/yavr.git
cd yavr
node yavr examples/hello.yavr
node yavr examples/double.yavr
echo 'print 6 * 7' | node yavr -
```

## Take input

Start with one line. If you leave out the name, the program greets the world.

```yavr
print "Hello, " + arg(0, "world") + "!"
```

[Add numbers from arguments](https://yawarazad.github.io/yavr/playground.html#numbers) or [number nonempty lines](https://yawarazad.github.io/yavr/playground.html#lines).

```sh
node yavr examples/numbers.yavr 10 12 20
printf 'red\n\nblue\ngreen\n' | node yavr examples/lines.yavr
```

## Start a project

```sh
node yavr new welcome
node yavr welcome/main.yavr Ada
node yavr test welcome/main.yavr
```

The new folder contains two files. In **main.yavr** you can read input and call a function.

```yavr
from greetings import greet

print greet(arg(0, "world"))
```

In **greetings.yavr** you can share a function with `pub` and test it where you wrote it.

```yavr
pub fn greet(name) = "Hello, " + name + "!"

test "greeting":
    assert greet("Ada") == "Hello, Ada!"
```

[Edit both files online](https://yawarazad.github.io/yavr/playground.html#welcome) · [Projects and input](https://yawarazad.github.io/yavr/projects.html)

## Test an idea

```yavr
fn pages(items) = (items + 9) / 10

test "full page":
    assert pages(10) == 1
```

Use the [comparison tool](https://yawarazad.github.io/yavr/#compare) to see which inputs give different answers after an edit. Select the intended answer to create a test. Editors and AI tools can read the same results as JSON.

```sh
node yavr test examples/pages.yavr
node yavr compare examples/review/before.yavr examples/review/after.yavr pages 1 30 --json
```

Comparison checks only the selected range. Choose a pure function taking one integer and returning an integer, text or boolean.

## Build an executable

On Linux with GCC or Clang available as cc, compile a script through C11.

```sh
node yavr build examples/double.yavr -o double
./double
node --test
```

## Alpha 5

- Read arguments and standard input. Share functions and enums between sibling files.
- Write top-level statements, indented blocks and short functions. Explicit types, braced blocks and main functions remain available.
- Use integers, text, booleans, lists, enums, Option and Result in the interpreter and native builds.
- Test and compare functions. Review a changed input before making it a permanent test.

Use trusted programs. Each function has one signature. Add a type when the checker cannot infer one. Native list and string allocations use a 64 MiB arena released at exit. Imports are local. General file access, networking and package management are future work. See the [current limits](https://yawarazad.github.io/yavr/docs.html#preview).

## Performance and development

[20 implementations · 4 workloads · 30 timed trials](https://yawarazad.github.io/yavr/benchmarks.html)

All 2,400 outputs matched the reference. Fresh-process wall time includes startup and excludes builds. Read the [methodology](bench/README.md) and [raw data](docs/alpha5.json) before drawing conclusions about other programs.

Run `node --test` with Node.js and a C compiler. GitHub Pages publishes the docs directory from main.

[Language guide](docs/YAVR-Core-0.1.pdf) · [Roadmap](docs/YAVR-Blueprint.pdf) · [Apache-2.0](LICENSE)
