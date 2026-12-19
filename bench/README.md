# YAVR fresh-process benchmark

Run from the project root with Python 3.10+ and the target toolchains on Linux.

```sh
python3 bench/run.py --only YAVR C Python --trials 30
python3 bench/run.py --out new-run.json
```

The first command needs Node.js 22+, cc, gcc and Python. The second runs every available implementation. Missing version commands are recorded. Missing secondary tools, build failures and incorrect answers stop the run. The output file is written only after all answers pass. Run in a fresh directory or choose an unused output name.

[Explore the reference run](https://yawarazad.github.io/yavr/benchmarks.html) · [Alpha 6 samples](../docs/alpha6.json)

## Workloads

One argument selects the same algorithm in every implementation. These ranges apply to the measurement harness.

| Case | Input | Task | Exact output |
| --- | ---: | --- | ---: |
| Startup | 8 | Fibonacci(8), mostly process launch | 21 |
| Recursion | 28 | Naive recursive Fibonacci | 317811 |
| GCD | 50000 | Sum gcd(i, 65535) for i = 1 through 50000 | 539452 |
| Byte filter | 1000000 | Generate (73i + 19) mod 256 starting at 0, sum bytes with the high bit set | 95749328 |

An independent oracle uses iterative Fibonacci, Python math.gcd and full-cycle decomposition for the byte filter. Each program prints one answer. Compilers can optimize the source. C++ uses the same source as C. TypeScript is transpiled to JavaScript and runs on Node. Native YAVR emits C with checked arithmetic. The measured inputs fit the available numeric ranges.

## Protocol and limits

Single Linux x86-64 virtual environment, AMD EPYC 9V74 80-Core Processor. The 18 December 2026 UTC run used two excluded warmups per pair, then 30 rounds with seeded shuffled order within each round. Elapsed nanoseconds begin immediately before starting a new subprocess and end after collecting output and exit status. Builds are excluded. The compiler versions, command lines, source hashes and actual ordering are in the JSON.

The runner did not pin cores, reserve the host, disable frequency scaling or measure steady-state performance. For JIT runtimes every measured process starts fresh. Language versions, loader overhead, compiler heuristics and host scheduling matter. Medians use the middle pair and p95 is the nearest rank. No statistical winner is declared. These are internal benchmark runs. It does not address memory, compilation speed, AI accuracy or general application performance.

## Reproduce or extend

Check the TOOLS mapping in run.py for exact executable names. Use the version column on the site or in the JSON to match toolchains. Run with ordinary trusted local sources and toolchains. For a new implementation include a standalone input driver, version and build commands, identical algorithms and a new full run with all raw results. Do not merge samples across machines.

## Historical data

The [alpha 5 run](../docs/alpha5.json) used a different processor. Treat each run independently. The archived [alpha 2](../docs/results.json) and [alpha 3](../docs/alpha3.json) datasets used a different fourth task. Compare only equivalent workloads and pay attention to compiler versions, host load and variation between runs. The byte filter first appears in [alpha 4](../docs/alpha4.json).

## Record layout check

Alpha 9 emits C structs by value. In this check a [record](records/record/main.yavr) and [two variables](records/scalar/main.yavr) both track a counter and the sum of its previous values. They take the iteration count at runtime. Both sources use the same basename and line numbers for checked arithmetic so embedded fault locations agree.

From the repository root after building the standalone CLI, run the following on Linux.

```sh
result=$(mktemp -d)
.build/yavr build bench/records/record/main.yavr -o "$result/record"
.build/yavr build bench/records/scalar/main.yavr -o "$result/scalar"
"$result/record" 2000000
"$result/scalar" 2000000
sha256sum "$result/record" "$result/scalar"
cmp "$result/record" "$result/scalar"
```

Both runs must print `2000000 1999999000000`. For a nonnegative count *n* the second value is *n(n−1)/2*. The [regression test](../records.test.mjs) also checks the generated function for arena allocations.

On 19 December 2026, the Alpha 9 Linux x86-64 CLI on Debian 13 with GCC 14.2.0 (`-std=c11 -O3`) produced two byte-identical 16,432-byte executables. Both had SHA-256 `60b97c2b780c86bfe5086ee2c9dab0d9d3990d8520515f9f77a1090003835837`. This comparison covers one two-integer loop. Other compiler versions, targets or layouts can produce different bytes. The check makes no timing claim about records containing lists or text.
