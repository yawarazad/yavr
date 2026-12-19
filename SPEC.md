# YAVR language specification

**0.1.0-alpha.9 · 19 December 2026 · Experimental**

This document describes the behaviour implemented in Alpha 9. The [phase tracker](ROADMAP.md) records proposed features and acceptance criteria. The [original design sketches](docs/YAVR-Blueprint.pdf) are historical. When this specification, a test and a target disagree, record a minimal program and the observed outputs as a compatibility issue.

[Grammar](docs/core.ebnf) · [Examples](examples) · [Browser editor](https://yawarazad.github.io/yavr/playground.html) · [Tooling guide](docs/llms.txt) · [Target tests](targets.test.mjs)

## 1. A program

A project starts at one UTF-8 source file with a `.yavr` extension. The default CLI entry is `main.yavr`. A single statement can be a program.

```yavr
print "Hello, world!"
```

Top-level statements run in source order. A file may instead define a zero-argument `main` returning `Unit`. It may also contain declarations and tests alone. Running a declaration-only module requires an entry point. Checking it, running its tests and building a portable library do not.

```yavr
pub fn tip(bill, percent) = (bill * percent + 50) / 100

test "half a cent rounds up":
    assert tip(105, 10) == 11
```

## 2. Source and blocks

- Names are case-sensitive ASCII identifiers. Start with a letter or underscore and continue with letters, digits or underscores. An input name must start with a letter.
- Separate statements with newlines. LF and CRLF are accepted. A lone carriage return or NUL in source is invalid. Outside strings, `#` or `//` starts a comment through the end of the line.
- Introduce a block with a colon, a newline and greater indentation. A dedent ends it. Use a consistent indentation width within a block. A tab counts as four spaces. Mixing tabs and spaces in one indentation prefix is rejected. Four spaces are recommended.
- Braced blocks are also accepted. Pattern matching uses braces. Use the [grammar](docs/core.ebnf) for the production structure and the examples below for additional constraints.
- Text uses matching single or double quotes. Escape the matching quote, a backslash, newline, tab or carriage return with a backslash followed by the quote, `\\`, `n`, `t` or `r` respectively. Literal line breaks in a string are invalid.
- Unsigned decimal digits form an integer literal. Zero stands alone. Avoid leading zeroes. A leading minus is an operator. The literal magnitude 2⁶³ is permitted only under unary minus.

## 3. Values and inference

| Type | Operations and invariants |
| --- | --- |
| `Int` | Signed 64-bit whole number from −2⁶³ to 2⁶³−1. Arithmetic is checked. Division truncates toward zero. Remainder has the dividend's sign or is zero. |
| `Bool` | Exactly `true` or `false`. Conditions require this type. |
| `Text` | A sequence of Unicode code points. Concatenation uses `+`. Equality is exact. No normalization is applied. |
| `Unit` | The return type of a function without a result. It cannot be compared for equality. |
| `List<T>` | An ordered list of one element type. A literal such as `[2, 3]` fixes its element type. Give empty lists a type when context is insufficient. |
| `Option<T>` | Either `Some(value)` or `None`. A missing value needs a known element type. |
| `Result<T,E>` | Either `Ok(value)` or `Err(error)`. Use a result annotation when the other case cannot be inferred. |
| Named record | A value with distinct typed fields. Field access, equality and printing use the declaration. |
| Named enum | A finite set of distinct, unparameterized cases declared with `enum Light { Red, Green }` and constructed with `Light.Red`. |

A function has one static signature in the linked project. Arguments, operations and return expressions constrain inference before execution. Annotate a parameter or result if its type is ambiguous. There is no implicit conversion between numbers, text and booleans. Functions cannot be overloaded.

### 3.1 Records

```yavr
record Item { name: Text, price: Int, count: Int }

fn subtotal(item) = item.price * item.count

tea = Item(name: "Tea", price: 25, count: 2)
print tea.name, subtotal(tea)
```

The program prints `Tea 50`. The call fixes the parameter type as `Item`, and its two numeric fields give `subtotal` an `Int` result. For an uncalled function, write `fn subtotal(item: Item) = item.price * item.count`. Field names alone never select a record type.

- Declare at least one field. Each field has a name and an explicit type. Records are nominal. Two declarations define distinct types, even with identical fields. Imports and aliases preserve identity. Use `pub record` to share a type and its constructor. All fields of a value are readable.
- Supply every field by name exactly once. Initializers run once from left to right in the written order. Labels determine where the values go. A field type supplies context for `[]`, `None`, `Ok` and `Err`. Constructors have no defaults or positional form.
- A field read binds more tightly than unary operators. Chain reads as in `order.item.price`. A list field supports `order.items.get(0)`. The method form `.get(i)` applies to lists. A field called `get` is read without parentheses.
- Fields are immutable. A mutable binding can receive a new value of the same record type. Existing copies retain their values. Equality compares each field using its own equality rule. Printing uses the original type name and declaration order, as in `Item(name: Tea, price: 25, count: 2)`. This display form is for people and does not quote strings.
- Records may contain other records, enums, lists, options and results. Reject `Unit` at any depth and cycles even through a container. The preview limits each record to 256 expanded fields. Count one per declared field plus all fields of records reachable through its type, counting repeated occurrences separately. List length does not affect this count.
- Duplicate field names produce `E101`. Unknown, missing or mistyped fields produce `E102`. For example, `tea.prcie` points to `prcie`, and `price: false` points to `false`. Assigning to a field produces `E103`.
- Native programs store records by value. Record construction itself requires no arena allocation. Operations in an initializer, such as list creation, still follow the normal allocation rules. The layout is internal and has no foreign calling convention.

**Migrating from Alpha 8** · Existing variables and functions named `record` remain valid. The word introduces a declaration when followed by a type name at the top level. Editors reading inspection schema 1 should tolerate a new `records` array and treat a missing array from older versions as empty.

[Full receipt example](examples/receipt.yavr) · [Conformance cases](records.test.mjs) · [Native layout check](bench/README.md#record-layout-check)

## 4. Evaluation and control flow

Expressions evaluate operands and call arguments from left to right. In increasing precedence, the groups are `or`, `and`, comparisons, addition and subtraction, multiplication and division and remainder, then unary `-` and `not`. Binary operators associate left. Use parentheses to group expressions and combine comparisons with `and`. Only the selected side of a short-circuit operation is evaluated after its left operand.

- `+` accepts two integers or two strings. Other arithmetic and ordered comparisons require integers. Integer overflow, division by zero and remainder by zero are runtime faults. Minimum integer divided by −1 overflows. Its remainder by −1 is zero.
- Equality and inequality compare values of the same type. Lists compare in order and tagged values compare by case and payload. Use `str` to convert an integer or boolean to text.
- First assignment to a fresh name introduces a mutable variable. A later assignment updates it with a value of the same type. `let` creates an immutable binding and `var` an explicit mutable one. Compound updates apply the corresponding binary operation.
- A block inherits outer bindings. It can update an outer variable. New locals end at the block boundary. A declaration cannot shadow an in-scope binding. Parameters, loop variables and pattern payloads are immutable.
- `if`, `else if` and `else` select the first matching branch. A `while` loop evaluates its condition before each iteration. A `for` loop visits list elements in order or counts from zero to the exclusive upper bound in `range(n)`. Evaluate the bound once. Non-positive bounds run zero iterations. `break` exits the nearest loop. `continue` advances it.
- A function uses an expression after `=` or a block with `return`. Every reachable path in a non-Unit function must return a value. A top-level script cannot use `return`.

```yavr
fn total(prices: List<Int>):
    result = 0
    for price in prices:
        if price > 0:
            result += price
    return result

print total([5, -1, 7])
```

## 5. Cases and recoverable results

A match selects one arm by case. Cover each case exactly once. Bind a payload for cases that carry one. A missing or repeated case is a checker error. A list access such as `items.get(i)` returns `None` for a negative or out-of-bounds index.

```yavr
fn first(items: List<Text>) -> Text:
    match items.get(0) {
        Some(item) => { return item },
        None => { return "empty" }
    }

print first(["lake"])
```

## 6. Modules, effects and tests

`from math import double as twice` resolves the public declaration `double` in the sibling file `math.yavr`. Use `pub` before a function, enum or record to share it. Declarations are private by default. Each module is linked once. Resolve imports before executing top-level code. Missing files, cycles, inaccessible names, ambiguous aliases and executable statements in imported modules are errors. Imports by path and remote package resolution are outside this version.

`print` writes values separated by one space and a trailing newline. The call form `print(value)` also works. The checker infers console access for functions with inferred returns. A function with an explicit result type must declare `uses {ConsoleWrite}` to print or call a printing function. Only a main function or entry script can read arguments or standard input. Pass those values to helpers.

Named tests live beside declarations. `assert` expects a boolean and belongs inside a test. Tests do not run entry statements or print. Test mode includes imported modules' tests and reports failures by test name. Ordinary execution skips test bodies. Running test mode on a project without tests is an error.

## 7. Built-in operations

| Operation | Contract |
| --- | --- |
| `len(value)`, `sum(items)` | Count elements or Unicode code points. Sum an integer list using checked addition starting at zero. |
| `int(text)`, `parse_int(text)` | Parse an optional sign and one or more ASCII decimal digits, without whitespace. Invalid or out-of-range input faults for `int` and returns `None` for `parse_int`. |
| `trim`, `words`, `lower`, `upper` | Use ASCII whitespace (space and codes 9 through 13) and ASCII letter conversion. Non-ASCII letters are preserved. |
| `split`, `join`, `replace` | Literal separators. Split preserves empty parts. Replace all non-overlapping occurrences. Split and replace reject an empty separator. |
| `contains`, `starts_with`, `ends_with` | Case-sensitive substring, prefix and suffix tests. |
| `args()`, `arg(i, fallback)` | The argument list excludes the program name. A missing index uses the fallback or empty text. |
| `lines()` | Read standard input once. Split on LF, remove trailing CR per line and discard the single final empty part introduced by a trailing LF. Empty input returns an empty list. |

## 8. Command inputs

```yavr
input name
input times = 1
input loud = false

for i in range(times):
    if loud:
        print upper(name)
    else:
        print name
```

An `input` declaration is contextual at the start of a top-level script. It creates an immutable binding. Scripts without declarations keep their raw argument behaviour.

1. Put required positional text inputs before options. A default text or integer creates an option requiring a value. A default `false` creates a presence switch. Integers in defaults must be exactly representable in JSON consumers from −(2⁵³−1) through 2⁵³−1. Supplied integer values use the signed 64-bit range.
2. Prefix the name with `--` and replace underscores by hyphens for an option. `--help`, `--schema`, `--json` and `--entry` are reserved option names. Use separate tokens for flags and values. A token beginning with `--` cannot be an option value.
3. Options may be interleaved with positional values. Unknown or duplicate options, missing operands, extra positional values and invalid numbers cause an input error. A program-level `--` ends option parsing. The CLI consumes its own first `--` to forward following tokens. For a literal positional `--help` in a declared command, use `yavr repeat.yavr -- -- --help`.
4. `--help` and `--schema` print usage or a JSON Schema and stop before the body. The latter includes input types, defaults and required names. `inspect --json` exposes the same object under `inputs` for declared commands. The JSON Schema describes the data shape. Apply the integer bounds and token rules here when invoking the CLI.

## 9. Targets and linking

| Target | Entry and output | Requirements |
| --- | --- | --- |
| Interpreter | A script or `main`, named tests or inspection | Playground, standalone CLI or source launcher |
| Native program | `build FILE -o NAME` creates a Linux executable. `--entry F` selects a pure unary integer function returning Int, Bool or Text. | GCC or Clang as `cc` or the executable named by `CC` |
| WebAssembly | `build FILE --target wasm` creates a self-contained module | No external linker required |
| Linux library | `build FILE --target lib` creates a shared object | C compiler with shared-library support |
| C/C++ header | `build FILE --target header -o NAME.h` generates declarations for the same public functions | No C compiler required |

Output paths must be new. The native executable and library are generated through C11 with compiler overflow builtins. WebAssembly bytes come directly from the checked representation. Browser controls are JavaScript. The Linux x86-64 CLI embeds the shared frontend as precompiled QuickJS bytecode. The source launcher uses Node.js 22 or 24.

### 9.1 Portable subset

The two library targets accept the same restricted call graph. The entry file is a declaration-only module with at least one public function. Its public functions are the exports. Other modules' exports and private helpers stay private. Only functions reachable from exports must meet the following restrictions. The whole project still has to pass ordinary type checking.

- Each function accepts zero to 64 `Int` parameters and returns `Int` or `Bool`. The body is pure and uses scalar locals, expressions, calls, conditionals, `while`, `for` over `range`, `break`, `continue` and returns.
- No recursion or call paths deeper than 100 functions. No records, field reads, collections, text, I/O, match or application runtime built-ins in the reachable graph.
- Both interfaces use signed 64-bit values, including 0 for false and 1 for true. Callers must supply values within range. External inputs must be validated by the host. There is no execution step limit for compiled functions.
- WebAssembly exports retain YAVR names, take `i64` arguments and return `i64`. JavaScript callers use `BigInt`. Arithmetic failures trap. The generated module imports nothing.
- Linux exports use the prefix `yavr_`. In C, `pub fn tip(bill, percent)` becomes `int32_t yavr_tip(int64_t, int64_t, int64_t *)`. The last argument must point to writable storage. Success writes the value and returns 0. Arithmetic faults return 1 without modifying the output. A null pointer returns 2. The generated header defines `YAVR_SCALAR_ABI` as 1. This version covers only these value types and status codes. The caller owns the result storage. No strings, collections or pointers to YAVR objects cross the interface.

### 9.2 Testing both targets

`yavr doctor --verify` checks that the interpreter, native compiler and WebAssembly runtime can produce and run a small example. The packaged CLI uses wasm3 0.5.0 for WebAssembly and the source launcher uses V8. Both need a Linux C compiler for native checks. The source launcher also uses Python 3 to call the native library.

`yavr test FILE --targets native,wasm` runs named tests in the reference interpreter, then checks the same exported calls in both compiled modules. Select one test using `--case TITLE` and optionally a one-based call number with `--call N`. A call inside an exported function is part of that invocation. Test code that never reaches an export counts as skipped for target coverage. Zero covered calls is an error. The command checks at most 10,000 calls. Compiled calls have a 1,000 ms deadline by default. Use `--timeout-ms N` for 1 to 30,000 ms per call.

The [test protocol](spec/cross-target-tests.md) defines the JSON report, exact integer and boolean representation, failures and replay. An assertion or reference fault stops the check before replay. A WebAssembly trap alone does not identify a specific arithmetic error. Ordinary `yavr test FILE` remains available for scripts and nonportable modules.

## 10. Diagnostics and limits

Use `yavr check FILE --json` for static checks and `yavr inspect FILE --json` for declarations, source positions and signatures. Neither runs the script. Inspection schema 1 contains an entry filename and files with imports, functions, enums, records and tests. Each record includes its name, visibility, declaration position and an ordered array of fields. Each field has a name, type, line and column. A module qualifier identifies types from a sibling file. Locations, when present, are one-based. Text columns count UTF-16 code units. JSON diagnostics go to standard error and successful results to standard output. A test failure can include a list of test results.

| CLI exit | Meaning |
| --- | --- |
| 0 | Command succeeded |
| 1 | A named test failed (`T001`) or a compiled result disagreed (`T002`) |
| 2 | Usage, syntax, checking, I/O or compilation error, including `E201` for a native build failure, `E202` for unsupported portable code and `E203` for invalid target checks or missing tools |
| 3 | Interpreter fault including invalid declared input (`R004`), or a compiled call fault (`R005`) |

The preview accepts 50,000 UTF-16 units per source file, 250,000 per project, 32 files, 200 tests, 64 input declarations and 65,536 bytes of standard input for `lines()`. The interpreter budgets 50,000 steps per run or test and 20,000 output units. Call depth is limited to 100. Native programs retain temporary allocations until exit with a 64 MiB cap. Interpreter budgets do not serve as a sandbox for generated code. Use trusted programs.

## 11. Conformance and change policy

Run `node --test` for the source suite, `python3 toolchain/check.py` for the built Linux tool and `node --test targets.test.mjs cross.test.mjs` for the portable examples and fault boundaries. See [the installation guide](https://yawarazad.github.io/yavr/platforms.html) for prerequisites. A language change should include a positive example, a rejection case, target-specific tests, release notes and a migration note for a breaking change. Compatibility remains provisional until the 1.0 phase.
