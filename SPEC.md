# YAVR language specification

**0.1.0-alpha.26 · 24 December 2026 · Experimental**

This document describes the behaviour implemented in the version above. The [phase tracker](ROADMAP.md) records proposed features and acceptance criteria. The [original design sketches](docs/YAVR-Blueprint.pdf) are historical. When this specification, a test and a target disagree, record a minimal program and the observed outputs as a compatibility issue.

[Grammar](docs/core.ebnf) · [Examples](examples) · [Browser editor](https://yavr.in/playground.html) · [Tooling guide](docs/llms.txt) · [Target tests](targets.test.mjs)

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
- A `Decimal` literal has the same whole part as an integer, a dot and one to six ASCII digits. Write `0.5` or `5.0`. Leading zeroes on a multi-digit whole part, exponent notation and digit separators are invalid.
- A `Float` literal ends in lowercase `f`. After the integer part it can include a dot followed by one or more digits and an exponent starting with `e` or `E`, an optional sign and one or more digits. Examples include `2f`, `0.125f` and `1.2e-8f`. The suffix is required even with an exponent.

## 3. Values and inference

| Type | Operations and invariants |
| --- | --- |
| `Int` | Signed 64-bit whole number from −2⁶³ to 2⁶³−1. Arithmetic is checked. Division truncates toward zero. Remainder has the dividend's sign or is zero. |
| `Decimal` | A signed 64-bit count of millionths from `-9223372036854.775808` to `9223372036854.775807`. There is one zero. |
| `Float` | A finite binary64 floating-point number with 53 bits of precision for normal values. Subnormal values are supported. Both signs of zero become zero. |
| `Bool` | Exactly `true` or `false`. Conditions require this type. |
| `Text` | A sequence of Unicode code points. Concatenation uses `+`. Equality is exact. No normalization is applied. |
| `Unit` | The return type of a function without a result. It cannot be compared for equality. |
| `List<T>` | An ordered list of one element type. A literal such as `[2, 3]` fixes its element type. Give empty lists a type when context is insufficient. |
| `Map<Text,T>` | A collection of unique text keys with one value type. Iteration visits keys in order of first insertion. |
| `Option<T>` | Either `Some(value)` or `None`. A missing value needs a known element type. |
| `Result<T,E>` | Either `Ok(value)` or `Err(error)`. Use a result annotation when the other case cannot be inferred. |
| `Json` | One immutable, validated [JSON value](#71-json). |
| `JsonError` | Built-in record with `line: Int`, `column: Int` and `message: Text`. |
| `HttpRequest`, `HttpResponse` | Built-in records for [HTTP](#73-http). |
| `FileInfo`, `DateTime` | Built-in records for [folders](#74-folders) and [dates](#75-dates-and-time). |
| Named record | A value with distinct typed fields. Field access, equality and printing use the declaration. |
| Named enum | A finite set of distinct cases. A case can [carry values](#37-enums-with-values), as in `enum Shape { Rect(Int, Int), Point }`. Construct one with `Shape.Point` or `Shape.Rect(2, 3)`. |
| `fn(A, B) -> R` | A pure [function value](#38-functions-as-values). It can be passed, named, returned and called. |

An ordinary function has one static signature in the linked project. A generic function has an annotated signature whose type parameters are inferred at each call. Arguments, operations and return expressions constrain inference before execution. Annotate a parameter or result if its type is ambiguous. There is no implicit conversion between numbers, text and booleans. Functions cannot be overloaded.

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
- A field read binds more tightly than unary operators. Chain reads as in `order.item.price`. Use `order.items[0]` for a list field or `order.prices["tea"]` for a map field. Read fields named `get` or `set` without parentheses.
- Fields are immutable. A mutable binding can receive a new value of the same record type. Existing copies retain their values. Equality compares each field using its own equality rule. Printing uses the original type name and declaration order, as in `Item(name: Tea, price: 25, count: 2)`. This display form is for people and does not quote strings.
- Records may contain other records, enums, lists, maps, options and results. Reject `Unit` and function types at any depth. A record can contain itself through a list, a map or an enum case, as in `record Folder { name: Text, folders: List<Folder> }`. A direct field or an `Option` of the same record is rejected with `E102`. The preview limits each record to 256 expanded fields. Count one per declared field plus all fields of records reachable through its type, counting repeated occurrences separately. Collection length does not affect this count.
- Duplicate field names produce `E101`. Unknown, missing or mistyped fields produce `E102`. For example, `tea.prcie` points to `prcie`, and `price: false` points to `false`. Assigning to a field produces `E103`.
- Native programs store records by value. Record construction itself requires no arena allocation. Operations in an initializer, such as list creation, still follow the normal allocation rules. The layout is internal and has no foreign calling convention.

**Copying with changes** · `Size(old, wide: 3)` is a new `Size` with the fields of `old`, except that `wide` is 3. `old` must be a name or a field such as `box.size`, and must have the same record type. The original does not change.

**Migrating from Alpha 8** · Existing variables and functions named `record` remain valid. The word introduces a declaration when followed by a type name at the top level. Editors reading inspection schema 1 should tolerate a new `records` array and treat a missing array from older versions as empty.

[Full receipt example](examples/receipt.yavr) · [Conformance cases](records.test.mjs) · [Native layout check](bench/README.md#record-layout-check)

### 3.2 Maps

```yavr
prices = {"tea": 25, "café": 30}
original = prices
prices = prices.set("tea", 28)
print original.get("tea"), prices.get("tea"), prices.get("toast")
for key in prices:
    print key
```

This prints `Some(25) Some(28) None` followed by `tea` and `café` on separate lines.

- A literal uses braces around comma-separated `key: value` pairs. Keys are expressions of type `Text`. Compare them exactly, including case, whitespace and Unicode composition. The empty string is a valid key.
- Infer a single value type from the entries or from the expected type. Every value must match, even when a later entry replaces it. Values can include maps, records, lists, options and results. Reject `Unit` at any depth. Give an empty literal a type when context is insufficient, as in `var counts: Map<Text, Int> = {}`. An initial update such as `{}.set("tea", 1)` also fixes the type.
- Evaluate each key and then its value exactly once, from left to right. For a repeated key, the last value wins and the key keeps its original position. `len(m)` counts distinct keys.
- `m.get(key)` returns `Some(value)` for a present key and `None` for an absent key. A stored `None` therefore yields `Some(None)`. `m.get(key, fallback)` returns the plain value and uses the fallback for an absent key. The fallback is always evaluated. Lists accept both forms with an integer index.
- `m[key]` and `items[i]` return the plain value. A missing key or an index below 0 or past the end causes `R003`. The bracket stands on the same line as the value before it. Update a value with `set`.
- `m.set(key, value)` evaluates the receiver, key and value in that order. It returns a new map with one key added or replaced. Earlier copies retain their contents. Discarding the result, using a non-text key or supplying a value of the wrong type produces `E102`.
- `m.remove(key)` returns a new map without the key. Removing an absent key returns an equal map. Setting a removed key again places it last. `keys(m)` returns the keys as a `List<Text>` in iteration order.
- `for key in m` evaluates `m` once and visits the original keys in order of first insertion. The loop binding is immutable. Printing follows that order and uses the same unquoted text display as records. Equality compares key sets and corresponding values recursively, independent of insertion order.
- Native updates copy the affected path in a balanced tree and share unchanged branches. The collector preserves branches reachable from any live snapshot. Maps remain outside scalar ABI v1.

**Migrating from Alpha 9** · `Map` introduces the collection type only when followed by `<` in a type annotation. Existing declarations named `Map` still work. Inspection schema 1 spells a map of integers as `Map<Text,Int>` in signatures and fields.

[Word counter](examples/frequency.yavr) · [Map tests](maps.test.mjs)

### 3.3 Decimals

```yavr
bill = 10.05
fee = round(bill * 0.10, 2)
print "Service", format_decimal(fee, 2)
print "Each", format_decimal((bill + fee) / decimal(2), 2)
```

The fee is exactly `1.005` before rounding. Rounding it to cents gives `1.01`, so the total is `11.06` and each guest pays `5.53`.

- Both operands must have the same numeric type. `1 / 2` is `0`, `1.0 / 2.0` is `0.5` and `1.0 / 2` fails with `E102`. Use `decimal(n)` to convert an `Int`. Unconstrained arithmetic defaults to `Int`.
- Addition, subtraction, negation, comparison and remainder use exact millionths. The remainder uses a quotient truncated toward zero, so `-3.1 % 2.0` is `-1.1`. Multiplication and division use the full intermediate value, then round to the nearest millionth. Every tie rounds away from zero, including `-0.000001 / 2.0`, which gives `-0.000001`.
- Each operation rounds independently. `1.0 / 3.0 * 3.0` gives `0.999999`. Rounding again to fewer places can change a result near a tie. `round` and `format_decimal` use the stored value.
- Out-of-range literals and more than six fractional digits fail during checking (`E102`). Only unary minus can use the magnitude `9223372036854.775808`. Arithmetic overflow, division or remainder by zero, and overflow during conversion or rounding cause `R001`. For example, `round(9223372036854.775807, 0)` overflows. A precision outside 0 through 6 causes `R003`.
- `print` and `str` omit trailing fractional zeroes but keep at least one fractional digit. `str(2.000)` is `"2.0"`. `format_decimal(2.0, 2)` is `"2.00"`. A rounded zero never carries a minus sign.

**Migrating from Alpha 11** · Rename existing identifiers called `Decimal`, which is now reserved. User functions still take precedence over built-ins. Existing integer calculations keep their rules. Command input defaults are unchanged. Read a decimal as text and match on `parse_decimal`. Native decimal programs require GCC or Clang with `__int128` support. The portable subset still accepts only integer and boolean calculations.

[Price example](examples/prices.yavr) · [Decimal tests](decimal.test.mjs)

### 3.4 Floating point

```yavr
fn diagonal(width, height) = sqrt(width * width + height * height)
print "Diagonal", format_float(diagonal(1.2f, 8e-1f), 3), "m"
```

This prints `Diagonal 1.442 m`. The calculation retains binary precision until the call to `format_float`. The result of formatting is text.

- Each literal, conversion, addition, subtraction, multiplication, division and square root rounds to the nearest binary64 value. At a tie, the even significand wins. A product rounds before a following addition. Negation reverses the sign except at zero. Remainder uses the quotient truncated toward zero and keeps the dividend’s sign unless the result is zero.
- Arithmetic and ordered comparisons require matching types. Equality compares the stored values exactly. `0.1f + 0.2f` prints `0.30000000000000004` and is unequal to `0.3f`. To test approximate results, choose bounds in the units of the measurement.
- The greatest finite magnitude is `1.7976931348623157e308f`. A literal that would produce infinity fails with `E102`. Overflow during calculation, division or remainder by zero and the square root of a negative number stop execution with `R001`. Tiny results may round to zero. NaN and infinities cannot be stored.
- `print` and `str` produce the shortest decimal representation that reads back to the same value, without the `f` suffix. They use scientific notation for nonzero magnitudes below `1e-6f` or at least `1e21f`. Generated regression tests add the suffix to preserve the type. Zero prints as `0`.
- `format_float` rounds the stored binary value directly to the requested decimal places, with ties to even. `format_float(0.125f, 2)` returns `"0.12"`. `format_float(2.675f, 2)` returns `"2.67"` because the stored value is slightly below 2.675. A rounded zero has no minus sign.

**Migrating from Alpha 12** · Rename existing identifiers called `Float`. Unsuffixed literals retain their `Int` and `Decimal` meanings. Converting either to `Float` is explicit and may lose precision. For example, `float(9007199254740993)` gives `9007199254740992f`. Input declarations still accept text, integer and flag defaults. Use `parse_float` to validate a measurement supplied as text. Native builds link the system math library. WebAssembly and shared-library exports keep the existing integer and boolean subset.

[Measurement example](examples/measure.yavr) · [Floating-point tests](float.test.mjs)

### 3.5 Generic functions

```yavr
record Book { title: Text }
fn first<T>(items: List<T>) -> Option<T> = items.get(0)

print first([42, 7])
print first(["tea", "coffee"])
print first([Book(title: "Dune")])
let empty: Option<Int> = first([])
print empty
```

The program prints `Some(42)`, `Some(tea)`, `Some(Book(title: Dune))` and `None`. The element type replaces `T` in both the parameter and the result. The final call gets its element type from the annotated result.

- Declare one or more distinct type parameters after the function name, as in `fn choose<A,B>(left: A, right: B) -> B = right`. Annotate every value parameter and the result. Each type parameter must occur in the signature. It is visible only within the function and cannot shadow a type in scope. The entry function `main` cannot be generic.
- Call the function by name, for example `choose(1, "tea")`. Each call infers fresh type arguments from its inputs and the surrounding type constraints. The same parameter must have one consistent type throughout a call. Types containing `Unit` are excluded. `first([])` without enough context fails with `E102`. A typed list or an expected result can resolve it.
- The checker validates the body even when there are no calls. Operations must work for every allowed type. For example, `fn same<T>(a: T, b: T) -> Bool = a == b` is valid. `fn double<T>(x: T) -> T = x + x` fails because some types do not support addition. Type constraints and generic record declarations are outside this release.
- Type arguments can appear inside `List`, `Option`, `Result` and the value position of `Map`. Local type annotations, calls to other generic functions, recursion, imports, tests and `uses {ConsoleWrite}` follow the ordinary rules. Type checking and specialization preserve argument evaluation order.
- Each distinct combination of function and concrete type arguments creates one checked instance. The project limit is 256 instances, including those used by tests, and 100,000 copied syntax nodes. Inferred and substituted types are limited to 80 levels of nesting and 8,192 characters. Exceeding these limits gives `E102`.

**Migrating from Alpha 13** · Existing functions keep their signatures. To make a helper generic, add type parameters and annotate its signature. Call sites keep the usual parentheses. Inspection reports the original declaration once, with an optional `typeParameters` array in schema 1. For `call`, `compare`, `--entry` and portable exports, select a concrete function that calls the generic helper.

[First item example](examples/first.yavr) · [Generic function tests](generics.test.mjs)

### 3.6 Lists

```yavr
var squares: List<Int> = []
for n in range(3):
    squares = squares.append(n * n)

print squares, squares.slice(1, 9), squares.get(2), squares.get(9), squares.get(9, 0)
print sort(["tea", "jam"]), sort_by(["tea", "jam"], fn(word) = -len(word))
```

The program prints `[0, 1, 4] [1, 4] Some(4) None 0` and `[jam, tea] [tea, jam]`.

- Lists are values. `xs.append(x)`, `xs.set(i, x)`, `xs.slice(from, to)` and `xs + ys` return a new list. Earlier copies keep their contents. Discarding the result of an update produces `E102`.
- `xs.set` with an index outside the list stops with `R003`. `slice` includes `from` and excludes `to`. It clamps both ends to the list and returns an empty list when they cross. `text.slice(from, to)` follows the same rule and counts code points.
- `sort(xs)` orders `Int`, `Decimal`, `Float` or `Text` in ascending order. `sort_by(xs, key)` calls `key` once for each item and orders by the results. Both keep items with equal keys in their original order.
- Text is ordered by code point, without regard to language. `"Z" < "a"` and `"z" < "é"` are true. The same order applies to `<`, `<=`, `>` and `>=` on text.
- When the only reference to a list is the variable being reassigned, `xs = xs.append(x)` updates the storage in place, so building a list takes time proportional to its length. The result is the same either way.

[Collection tests](collections.test.mjs)

### 3.7 Enums with values

```yavr
enum Shape { Rect(Int, Int), Point }

fn area(shape: Shape) -> Int:
    match shape {
        Shape.Rect(width, height) => { return width * height },
        _ => { return 0 }
    }

for shape in [Shape.Rect(2, 3), Shape.Point]:
    print shape, area(shape)
```

The program prints `Shape.Rect(2, 3) 6` and `Shape.Point 0`.

- List the types a case carries in parentheses. They are positional. Supply every one when constructing the case. `Unit` and function types are not allowed.
- An enum can carry itself directly, as in `enum Expr { Number(Int), Add(Expr, Expr) }`.
- A pattern names the enum and case and gives one name for each value. Write `_` to ignore a value. The names are immutable.
- `_ => { ... }` as the last arm covers every case not yet named. It works for `Option` and `Result` too. An arm after it, or a `_` arm with nothing left to cover, is an error.
- Equality compares the case and then each value. Printing uses the form shown above.

[Enum tests](enums.test.mjs) · [Calculator](examples/programs/calculator.yavr)

### 3.8 Functions as values

```yavr
fn filter<T>(items: List<T>, keep: fn(T) -> Bool) -> List<T>:
    var out: List<T> = []
    for item in items:
        if keep(item):
            out = out.append(item)
    return out

fn adder(by: Int) -> fn(Int) -> Int = fn(n) = n + by
limit = 10
add = adder(1)
print filter([4, 12, 30], fn(n) = n > limit), add(10)
```

The program prints `[12, 30] 11`.

- Write a function type as `fn(A, B) -> R`. Pass a declared function by name or write a short function `fn(x, y) = expression`. The context usually fixes the parameter types. Otherwise annotate them, as in `fn(x: Int) = x + 1`.
- A short function copies the values of the outer names it uses when it is created. Later assignments do not affect it.
- Function values are pure. They cannot print, read input or use files. A short function cannot contain `?`. Wrap a generic function in a short function to pass it.
- Function values cannot be stored in lists, maps, records or enum cases. They cannot be compared or printed.

[Function tests](functions.test.mjs)

## 4. Evaluation and control flow

Expressions evaluate operands and call arguments from left to right. In increasing precedence, the groups are `or`, `and`, comparisons, addition and subtraction, multiplication and division and remainder, then unary `-` and `not`. Binary operators associate left. Use parentheses to group expressions and combine comparisons with `and`. Only the selected side of a short-circuit operation is evaluated after its left operand.

- Arithmetic and ordered comparisons require two operands of the same numeric type. `+` also joins two strings or two lists of the same type. Ordered comparisons also accept two strings. Integer overflow, division by zero and remainder by zero are runtime faults. Minimum integer divided by −1 overflows. Its remainder by −1 is zero.
- Equality and inequality compare values of the same type. Lists compare in order and tagged values compare by case and payload. Use `str` to convert an integer, decimal, float or boolean to text.
- First assignment to a fresh name introduces a mutable variable. A later assignment updates it with a value of the same type. `let` creates an immutable binding and `var` an explicit mutable one. Compound updates apply the corresponding binary operation.
- A block inherits outer bindings. It can update an outer variable. New locals end at the block boundary. A declaration cannot shadow an in-scope binding. `for _ in range(3)` repeats a block without naming the value. Parameters, loop variables and pattern payloads are immutable.
- `if`, `else if` and `else` select the first matching branch. A `while` loop evaluates its condition before each iteration. A `for` loop visits list elements or map keys in order, or counts from zero to the exclusive upper bound in `range(n)`. Evaluate the bound once. Non-positive bounds run zero iterations. `break` exits the nearest loop. `continue` advances it.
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

A match selects one arm by case. Cover each case exactly once or finish with a [`_` arm](#37-enums-with-values). Bind a payload for cases that carry one. A missing or repeated case is a checker error. A list access such as `items.get(i)` returns `None` for a negative or out-of-bounds index.

```yavr
fn first(items: List<Text>) -> Text:
    match items.get(0) {
        Some(item) => { return item },
        None => { return "empty" }
    }

print first(["lake"])
```

### 5.1 Propagating errors

Use postfix `?` to pass a recoverable error back to the caller. The following program prints `Ok(42) Err(bad)`.

```yavr
fn number(text: Text) -> Result<Int, Text>:
    match parse_int(text) {
        Some(n) => { return Ok(n) },
        None => { return Err(text) }
    }

fn double(text: Text) -> Result<Int, Text> = Ok(number(text)? * 2)
print double("21"), double("bad")
```

- Inside a function returning `Result<U, E>`, an expression `r` of type `Result<T, E>` gives `r?` type `T`. The error types must match exactly. The success types may differ. The enclosing result can be declared or inferred.
- Evaluate `r` once. For `Ok(value)`, continue with `value`. For `Err(error)`, return `Err(error)` immediately from this function. The caller receives an ordinary result. Earlier effects remain, later arguments and statements are skipped, and the usual short-circuit rules apply. Runtime faults such as division by zero still stop execution.
- Member access and `?` apply left to right before unary operators. In `row()?.value` the field belongs to the unwrapped row. In `nested()??` each `?` handles one layer. A standalone `r?` statement requires `T` to be `Unit`.
- The checker reports `E102` for `?` in a top-level script or test body, a function returning a different kind of value, an operand such as `Option`, or incompatible error types. The [portable subset](#91-portable-subset) excludes `Result` and `?`.

**Migrating from Alpha 14** · Existing `match` statements continue to work. Use `?` where an `Err` arm simply returns the same error. Keep `match` to convert errors, supply a fallback or handle a missing `Option` value.

[Readings example](examples/readings.yavr) · [Propagation tests](propagation.test.mjs)

## 6. Modules, effects and tests

`from math import double as twice` resolves the public declaration `double` in the sibling file `math.yavr`. Use `pub` before a function, enum or record to share it. Declarations are private by default. Each module is linked once. Resolve imports before executing top-level code. Missing files, cycles, inaccessible names, ambiguous aliases and executable statements in imported modules are errors. An import cannot name a path. If no sibling file matches, the import looks for a [package](#61-packages).

`print` writes values separated by one space and a trailing newline. The call form `print(value)` also works. The checker infers console access for functions with inferred returns. A function with an explicit result type must declare `uses {ConsoleWrite}` to print or call a printing function. Only a main function or entry script can read arguments or standard input. Pass those values to helpers.

Named tests live beside declarations. `assert` expects a boolean and belongs inside a test. Tests do not run entry statements or print. Test mode includes imported modules' tests and reports failures by test name. Ordinary execution skips test bodies. Running test mode on a project without tests is an error.

### 6.1 Packages

A package is a folder or a git repository whose top level holds a file named after it, such as `table/table.yavr`. That file's `pub` declarations are what other projects can import. It can import its own sibling files.

```sh
yavr add ../table
yavr add https://github.com/name/table v1.0
yavr install
yavr remove table
```

- `add` copies the package's top-level `.yavr` files and license into `packages/NAME` in the current folder and records them in `yavr.lock`. Then `from table import table` works. Running `add` again updates the copy. Give a tag, branch or commit after a git address. Without one YAVR takes the default branch as it is now.
- The name is the last part of the address, without `.git` or a leading `yavr-`, in lower case and with `_` for `-`. It must start with a letter. A sibling file and a package with the same name produce `E107`.
- `yavr.lock` is JSON. For each package it holds the source, the git commit, a SHA-256 checksum of every file and the exact version of each package it needs. Commit this file.
- Every command that reads a project compares package files with their checksums. A changed file stops with `E107`. YAVR never overwrites or deletes a package file that you have edited.
- `install` checks every copy and restores missing files from the locked commit. A project whose `packages` folder is present builds without git or a network. Commit the folder to keep it that way, or leave it out and run `install` after cloning.
- A package lists its own packages in its own `yavr.lock`. `add` brings those too. A project holds one version of each package. If two parts of a project need different versions, `add` reports both and changes nothing. A package from git cannot need a local folder.
- `add` checks the types of a new package on its own before copying it. It never runs package code, git hooks or build steps, and it ignores links, subfolders and submodules. Importing a package still runs its functions with the same rights as your own code, so read what you add.
- A project can have 1,000 files and 10,000,000 UTF-16 units on the command line. There is no central registry. Errors from these commands use `E108` and exit with 2. The source must be `https`, `ssh` or `file`, or a folder.

[Shared table package](examples/packages/table/table.yavr) · [Stock list](examples/packages/stock/main.yavr) · [Score board](examples/packages/scores/main.yavr) · [Package tests](packages.test.mjs)

## 7. Built-in operations

| Operation | Contract |
| --- | --- |
| `len(value)`, `sum(items)` | Count list elements, map keys or Unicode code points. Sum an integer, decimal or float list in order using checked addition from zero of the element type. `sum([])` defaults to integer zero. |
| `max(a, b)`, `min(a, b)`, `max(items)`, `min(items)` | Return the larger or smaller of two values, or of a nonempty list, in the order that `sort` uses. Accept `Int`, `Decimal`, `Float` and `Text`. An empty list causes `R003`. |
| `abs(x)` | Return the distance of a number from zero in its own type. The smallest `Int` and `Decimal` have no positive counterpart and cause `R001`. |
| `decimal(n)` | Convert an `Int` to a `Decimal`, checking the scaled result. |
| `float(x)` | Convert an `Int` or `Decimal` to a `Float` with a single rounding. An otherwise unconstrained argument defaults to `Int`. |
| `parse_float(text)` | Return `Option<Float>`. Accept an optional sign followed by ASCII digits, an optional fractional part and an optional signed exponent. Leading zeroes are allowed. A suffix, whitespace, invalid input or a nonfinite result gives `None`. |
| `format_float(x, places)` | Return fixed-point `Text` with 0 through 17 fractional digits. A precision outside this range causes `R003`. |
| `sqrt(x)`, `trunc(x)` | Take a `Float`. Return its square root as a `Float` or truncate toward zero to an `Int`. Out-of-range integer results cause `R001`. |
| `parse_decimal(text)` | Return `Option<Decimal>`. Accept an optional sign, one or more ASCII digits including leading zeroes, and an optional dot followed by one to six digits. Invalid or out-of-range input returns `None`. Whitespace is invalid. |
| `round(x, places)`, `format_decimal(x, places)` | Round a `Decimal` to the nearest value at the requested precision (an `Int` from 0 through 6). Ties go away from zero. Return a `Decimal` or fixed-width fractional `Text` respectively. Zero places omit the dot in text. |
| `int(text)`, `parse_int(text)` | Parse an optional sign and one or more ASCII decimal digits, without whitespace. Invalid or out-of-range input faults for `int` and returns `None` for `parse_int`. |
| `sort(xs)`, `sort_by(xs, key)`, `keys(m)` | See [lists](#36-lists) and [maps](#32-maps). |
| `chars(text)` | Return a `List<Text>` with one code point in each item. |
| `trim`, `words`, `lower`, `upper` | Use ASCII whitespace (space and codes 9 through 13) and ASCII letter conversion. Non-ASCII letters are preserved. |
| `split`, `join`, `replace` | Literal separators. Split preserves empty parts. Replace all non-overlapping occurrences. Split and replace reject an empty separator. |
| `contains`, `starts_with`, `ends_with` | Case-sensitive substring, prefix and suffix tests. |
| `args()`, `arg(i, fallback)` | The argument list excludes the program name. A missing index uses the fallback or empty text. |
| `lines()` | Read the rest of standard input once. Split on LF, remove trailing CR per line and discard the single final empty part introduced by a trailing LF. Empty input returns an empty list. |

### 7.1 JSON

`parse_json(text)` returns `Result<Json,JsonError>`. Use `?` to pass syntax errors to the caller. The program below prints `{"samples":[2,3],"ok":true}`.

```yavr
fn wrap(text: Text) -> Result<Json, JsonError>:
    samples = parse_json(text)?
    return Ok(json_object({"samples": samples, "ok": json_boolean(true)}))

match wrap("[2, 3]") {
    Ok(data) => { print format_json(data) },
    Err(problem) => { print problem.line, problem.column, problem.message }
}
```

The reader accepts one value surrounded by optional space, tab, CR or LF. It requires double-quoted strings and object keys. Use JSON escapes for quotes, backslashes and control characters. Unicode escapes for supplementary code points require a high and low surrogate pair. Unpaired surrogates, comments, trailing commas and extra input are errors. Numbers have an optional minus, an integer part without extra leading zeros, an optional fraction and an optional signed exponent. Fractions and exponents require at least one digit.

Syntax errors report the first failing position, including the position just past the end for incomplete input. Lines and columns start at 1. CR, LF and CRLF each advance one line. Columns count Unicode code points, with tabs counting once. The [measurements example](examples/measurements.yavr) uses line and column zero for its own errors about the shape of valid data.

| Operation | Contract |
| --- | --- |
| `format_json(value)` | Return compact `Text`. Printing a `Json` uses the same spelling. Whitespace outside strings disappears. Number tokens, escapes, member order and duplicate keys survive parsing and writing. Equality compares these compact spellings, so `1` and `1.0` differ. |
| `json_kind(value)` | Return one of `"null"`, `"boolean"`, `"number"`, `"string"`, `"array"` or `"object"` as `Text`. |
| `json_items(value)` | For an array, return `Some` with a `List<Json>` in order. Other kinds give `None`. |
| `json_fields(value)` | For an object, return `Some` with a `Map<Text,Json>`. Decoded keys keep their first position and last value. A key containing U+0000 or a different kind of value gives `None`. A missing key gives `None` on lookup, while a present null gives `Some(json_null())`. |
| `json_as_text(value)`, `json_as_bool(value)` | Return `Option<Text>` or `Option<Bool>` for the corresponding kind. U+0000 can round-trip as an escape in JSON but cannot be extracted into `Text`. A different kind gives `None`. |
| `json_as_int(value)`, `json_as_decimal(value)`, `json_as_float(value)` | Apply the corresponding numeric parser above to the original token. An incompatible kind, spelling or range gives `None`. Only the float conversion accepts exponents. Very large numbers can round-trip without conversion. |
| `json_null()`, `json_boolean(b)`, `json_string(s)`, `json_number(n)` | Construct a `Json` from null, a `Bool`, a `Text` or an `Int`, `Decimal` or `Float` respectively. Strings use JSON escaping. Numbers use the same spelling as `str`. |
| `json_array(items)`, `json_object(fields)` | Construct a `Json` from a `List<Json>` or `Map<Text,Json>`. Keep list order and map insertion order. |

Up to 64 nested containers are allowed. During parsing an additional opening bracket or brace produces a located `JsonError`. Building a deeper value or exceeding the [text limit](#10-diagnostics-and-limits) causes `R002`. Invalid Unicode in text supplied to a string constructor causes `R003`. JSON operations are available in the interpreter and native programs. The scalar ABI excludes them.

**Migrating from Alpha 15** · Rename existing identifiers named `Json` or `JsonError`. User functions still take precedence over built-ins. CLI options such as `inspect --json` keep their existing output schemas.

[JSON tests](json.test.mjs) · [Measurements example](examples/measurements.yavr)

### 7.2 Files and interactive input

```yavr
match read_file("todo.txt") {
    Ok(text) => { print text },
    Err(problem) => { print "Starting a new list" }
}
```

- `read_file(path)` returns `Result<Text,Text>`. The error is `Cannot read PATH`, or `PATH is not UTF-8 text` for invalid UTF-8 or a NUL byte.
- `write_file(path, text)` returns `Result<Unit,Text>`. It creates the file or replaces its whole contents. The error is `Cannot write PATH`. Handle the result or pass it on with `?`.
- `read_line()` returns one line of standard input as `Some(text)` without its line ending, and `None` at the end. Output appears before the program waits. `lines()` returns whatever has not been read yet.
- These functions, `args()` and `lines()` are available only to the entry script or `main`. Give other functions the text they need. That keeps them testable, since tests cannot use files.
- Relative paths start at the current directory. The browser playground has no files and returns `Err("Files are unavailable here")`.

[Program tests](programs.test.mjs) · [To-do list](examples/programs/todo.yavr) · [Sales report](examples/programs/sales.yavr)

### 7.3 HTTP

Five functions let the entry script make requests and answer them. This service answers one kind of request.

```yavr
fn page(request: HttpRequest) -> Text = "Hello, " + request.query.get("name", "world")

match next_request(8080) {
    Ok(request) => { respond(200, "text/plain", page(request)) },
    Err(problem) => { print problem }
}
```

| Operation | Contract |
| --- | --- |
| `next_request(port)` | Wait for a request and return `Result<HttpRequest,Text>`. The first call starts listening on 127.0.0.1. A program can use one port. Errors are a port outside 1 to 65535, a port that is taken and a second port. |
| `respond(status, type, body)` | Answer the latest request. The status is 200 to 599. A `text/` type without a charset gets `; charset=utf-8`. Answering twice, or a bad status or type, stops the program with `R003`. |
| `http_get(url)` | Fetch an address and follow up to five redirects. Return `Result<HttpResponse,Text>`. Any status counts as `Ok`. |
| `http_get_all(urls)` | Fetch a `List<Text>` of addresses, up to eight at once. Return `List<Result<HttpResponse,Text>>` in the order of the addresses, whichever finishes first. One failure does not affect the others. |
| `http_send(method, url, headers, body)` | Send GET, POST, PUT, PATCH or DELETE with a `Map<Text,Text>` of headers. Redirects are returned, not followed. A body without a content type is sent as UTF-8 plain text. |
| `url_encode(text)` | Encode text for one part of an address. Every byte except ASCII letters, digits and `-._~` becomes `%XX`. Any function can use it. |

- `HttpRequest` is a built-in record with `method: Text`, `path: Text`, `query: Map<Text,Text>`, `headers: Map<Text,Text>` and `body: Text`. `HttpResponse` has `status: Int`, `type: Text` and `body: Text`. Construct them in tests like any other record.
- The path and query are decoded. In a query `+` means a space, and the last value wins for a repeated name. Header names are lower case, and repeated headers are joined with a comma.
- The service answers one request at a time and closes the connection after each answer. It reads up to 64 connections side by side, so a slow client does not hold up the others. A client has ten seconds to send its request. Calling `next_request` again without answering sends status 500.
- The program never sees a malformed request. The service answers 400 for bad syntax, a `..` path segment or content that is not UTF-8 text, 408 for a timeout, 413 for a body over 1 MiB, 431 for headers over 16 KiB and 501 for a chunked body.
- Only programs on the same computer can connect. Put a web server such as nginx or Caddy in front to add HTTPS and serve other computers. YAVR does not check who is asking.
- Requests go through the installed `curl` program, which verifies certificates and follows the proxy environment variables. Its options travel through a pipe, so headers stay out of the process list. A request can take 30 seconds and a response can hold 16 MiB of UTF-8 text. Without curl the result is `Err("Install curl to use HTTP")`.
- HTTP works in the command line and native programs. The browser playground returns `Err("HTTP is unavailable here")`.

[Notes service](examples/service/main.yavr) · [Its rules and tests](examples/service/notes.yavr) · [Its client](examples/service/client.yavr) · [Link checker](examples/programs/links.yavr) · [HTTP tests](http.test.mjs)

Requests that wait are answered in the order their connections arrived.

### 7.4 Folders

```yavr
fn sizes(items: List<FileInfo>) -> Int:
    total = 0
    for item in items:
        total += item.size
    return total

match list_folder("notes") {
    Ok(items) => { print len(items), "items", sizes(items), "bytes" },
    Err(problem) => { print problem }
}
```

| Operation | Contract |
| --- | --- |
| `list_folder(path)` | Return `Result<List<FileInfo>,Text>`, ordered by name. Hidden files are included. A name that is not UTF-8 text gives an error for the whole folder. |
| `file_info(path)` | Return `Result<FileInfo,Text>` for one file, folder or link. |
| `make_folder(path)` | Create a folder and any missing parents. An existing folder is fine. |
| `move_file(from, to)` | Rename a file or folder on the same disk. If anything is already at `to`, the error is `TO already exists` and nothing moves. |
| `delete_file(path)` | Delete a file, a link or an empty folder. A folder with contents stays. |

- `FileInfo` is a built-in record with `name: Text`, `kind: Text`, `size: Int` and `modified: Int`. The kind is `"file"`, `"folder"`, `"link"` or `"other"`. The size is in bytes and is zero except for files. The time is in [seconds since 1970](#75-dates-and-time).
- Links are never followed when listing, moving or deleting, so a walk through folders always ends.
- `make_folder`, `move_file` and `delete_file` return `Result<Unit,Text>`. The check for an existing file and the move are two steps, so another program could still create the file in between.
- Only the entry script can use these functions. They work in the command line and native programs. On Windows, `/` and `\` both separate folders. The browser returns `Err("Files are unavailable here")`.

[Folder organiser](examples/programs/organise.yavr) · [Folder and time tests](files.test.mjs)

### 7.5 Dates and time

A time is an `Int`, the number of seconds since the start of 1970 in UTC. Subtract two times to get the seconds between them, and add 86400 for the next day.

```yavr
match parse_time("2026-12-24 09:00") {
    Some(at) => {
        date = date_of(at + 7 * 86400)
        print format_time(at), weekday(at), date.year, date.month, date.day
    },
    None => { print "Write a date like 2026-12-24" }
}
```

This prints `2026-12-24 09:00:00 4 2026 12 31`.

| Operation | Contract |
| --- | --- |
| `now()` | Return the current time. Entry script only. |
| `date_of(time)`, `time_of(date)` | Convert to a `DateTime`, and back to `Option<Int>`. A date that does not exist gives `None`. |
| `parse_time(text)` | Return `Option<Int>`. Accept `2026-12-24`, optionally followed by a space or `T` and `09:00` or `09:00:30`, and then optionally `Z` or an offset such as `+05:30`. Without an offset the text is UTC. |
| `format_time(time)` | Return text such as `2026-12-24 09:00:00`. Use `slice(0, 10)` for the date alone. |
| `weekday(time)` | Return 1 for Monday through 7 for Sunday. |
| `local_offset(time)` | Return the seconds to add to a time to show it on this computer's clock. It depends on the time because of daylight saving. Entry script only. |
| `sleep(seconds)` | Show pending output and wait. Zero or less returns at once. Entry script only, and not in the browser. |

- `DateTime` is a built-in record with `year`, `month`, `day`, `hour`, `minute` and `second`, all `Int`. Years run from 1 to 9999 in the modern calendar. A time outside them stops the program with `R003`. Leap seconds are not counted.
- Keep times in UTC and add `local_offset` only to show them. Pass `now()` into your functions so that tests can choose the time.

[Reminders](examples/programs/remind.yavr)

### 7.6 Migrating from Alpha 17

Rename types and functions called `FileInfo` or `DateTime`, which now refer to built-in records. Your own functions still take precedence over the new built-ins `http_get_all`, `list_folder`, `file_info`, `make_folder`, `move_file`, `delete_file`, `now`, `local_offset`, `sleep`, `date_of`, `time_of`, `parse_time`, `format_time` and `weekday`.

### 7.7 Migrating from Alpha 16

- Rename functions and variables that share a name with a new built-in if you want to use the built-in: `sort`, `sort_by`, `keys`, `chars`, `read_line`, `read_file`, `write_file`, `http_get`, `http_send`, `next_request`, `respond` and `url_encode`. Your own functions still take precedence.
- Rename types and functions called `HttpRequest` or `HttpResponse`. Both names now refer to built-in records.
- `yavr check` may print warnings for existing code. They do not change exit codes.
- Programs that relied on the command line stopping after 50,000 steps now run until they finish. Press Ctrl+C to stop one.
- Inspection schema 1 adds an optional `payloads` object to enums with values. Its spelling of a function type is `fn(Int) -> Bool`.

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
| Native program | `build FILE -o NAME` creates an executable for the system it runs on. On Windows a name without an ending gets `.exe`. `--entry F` selects a pure function taking one Int and returning Int, Decimal, Float, Bool or Text. | GCC or Clang as `cc` or the executable named by `CC`. On Windows, MinGW-w64 GCC as `gcc` or `CC` |
| Native run | `yavr --native FILE [arguments...]` builds the program if needed and runs it. The option comes before the file. | The same compiler for the first run |
| WebAssembly | `build FILE --target wasm` creates a self-contained module | No external linker required |
| Linux library | `build FILE --target lib` creates a shared object | C compiler with shared-library support |
| C/C++ header | `build FILE --target header -o NAME.h` generates declarations for the same public functions | No C compiler required |

A native run keeps the program and its generated C in `$XDG_CACHE_HOME/yavr` or `~/.cache/yavr`, and on Windows in `%LOCALAPPDATA%\yavr`. It uses a kept program only when the generated C is identical, and keeps the newest 100. It behaves like a program from `build`, including its fault messages. It is safe to delete the folder.

Output paths must be new. The native executable and library are generated through C11 with compiler overflow builtins. WebAssembly bytes come directly from the checked representation. Browser controls are JavaScript. The standalone command for Windows, macOS and Linux embeds the shared frontend as precompiled QuickJS bytecode. The source launcher uses Node.js 22 or 24.

### 9.1 Portable subset

The two library targets accept the same restricted call graph. The entry file is a declaration-only module with at least one public function. Its public functions are the exports. Other modules' exports and private helpers stay private. Only functions reachable from exports must meet the following restrictions. The whole project still has to pass ordinary type checking.

- Each function accepts zero to 64 `Int` parameters and returns `Int` or `Bool`. The body is pure and uses scalar locals, expressions, calls, conditionals, `while`, `for` over `range`, `break`, `continue` and returns.
- Exports must be concrete. A private or imported generic helper is allowed when each reachable specialization satisfies the same restrictions. Direct generic exports fail with `E202`.
- No recursion or call paths deeper than 100 functions. No decimals, floats, records, field reads, collections, text, I/O, match or application runtime built-ins in the reachable graph.
- Both interfaces use signed 64-bit values, including 0 for false and 1 for true. Callers must supply values within range. External inputs must be validated by the host. There is no execution step limit for compiled functions.
- WebAssembly exports retain YAVR names, take `i64` arguments and return `i64`. JavaScript callers use `BigInt`. Arithmetic failures trap. The generated module imports nothing.
- Linux exports use the prefix `yavr_`. In C, `pub fn tip(bill, percent)` becomes `int32_t yavr_tip(int64_t, int64_t, int64_t *)`. The last argument must point to writable storage. Success writes the value and returns 0. Arithmetic faults return 1 without modifying the output. A null pointer returns 2. The generated header defines `YAVR_SCALAR_ABI` as 1. This version covers only these value types and status codes. The caller owns the result storage. No strings, collections or pointers to YAVR objects cross the interface.

### 9.2 Testing both targets

`yavr doctor --verify` checks that the interpreter, native compiler and WebAssembly runtime can produce and run a small example. The packaged CLI uses wasm3 0.5.0 for WebAssembly and the source launcher uses V8. Both need a Linux C compiler for native checks. The source launcher also uses Python 3 to call the native library.

`yavr test FILE --targets native,wasm` runs named tests in the reference interpreter, then checks the same exported calls in both compiled modules. Select one test using `--case TITLE` and optionally a one-based call number with `--call N`. A call inside an exported function is part of that invocation. Test code that never reaches an export counts as skipped for target coverage. Zero covered calls is an error. The command checks at most 10,000 calls. Compiled calls have a 1,000 ms deadline by default. Use `--timeout-ms N` for 1 to 30,000 ms per call.

The [test protocol](spec/cross-target-tests.md) defines the JSON report, exact integer and boolean representation, failures and replay. An assertion or reference fault stops the check before replay. A WebAssembly trap alone does not identify a specific arithmetic error. Ordinary `yavr test FILE` remains available for scripts and nonportable modules.

### 9.3 C libraries

An `extern` block declares functions from a shared library on Linux. No header or development package is needed.

```yavr
extern "libsqlite3.so.0":
    pub type Database closes sqlite3_close_v2
    fn sqlite3_open(path: Text, db: out Database) -> Int32
    fn message(code: Int32) -> Text = "sqlite3_errstr"

fn version(path: Text) -> Result<Text, Int>:
    with db = sqlite3_open(path)?:
        return Ok(message(0))
```

1. Name the library file as the system does, including its version number. The system's loader finds it on the first call to one of its functions. A missing library or function stops the program with exit status 3.
2. `type NAME closes FUNCTION` declares a handle. YAVR never looks inside it. Print shows its name, and two handles are equal when they are the same one. A handle is always owned by the program, so do not declare a function that returns a borrowed pointer as returning a handle.
3. Parameters can be `Int` (`int64_t`), `Int32` (`int32_t`), `Float` (`double`), `Bool` (`int`), `Text` (`const char *`) or a handle. An `Int32` is an `Int` in YAVR. A value that does not fit stops the program. C may read a text only during the call.
4. Results can be the same types, no result, `Option<Text>` or an `Option` of a handle. `None` stands for a null pointer. Without `Option`, a null pointer stops the program. Text is copied and is not freed. Text that is not UTF-8 stops the program.
5. `NAME: out HANDLE` stands for a pointer that the function fills in. The function returns an `Int32` status, and YAVR sees `Result<HANDLE,Int>`. Status 0 with a handle is `Ok`. Anything else is `Err(status)`, and a handle made despite the error is closed.
6. `_: Int32 = -1` passes a fixed number that the caller does not see. `Int` and `Pointer` work the same way, so `_: Pointer = 0` passes a null pointer. `= "name"` after the result gives the C name when it differs.
7. `with NAME = EXPRESSION` and a block closes the handle when the block ends, including through `return`, `?`, `break` and `continue`. Using it afterwards stops the program with a message. Handles that are still open close when the program ends or stops with a fault, newest first. A signal such as Ctrl+C ends the program at once and the system reclaims its resources.
8. Programs that call C run as native programs. `yavr FILE` builds and keeps them as `yavr --native` does, which needs GCC or Clang. They do not run in the playground or with `run --json`. Tests cannot reach a C function (`E105`). WebAssembly and library exports cannot either (`E202`).
9. `yavr inspect` lists each library and marks the functions that use C. A wrong declaration can crash the program or damage its memory, because YAVR cannot check it against the library. Read the `extern` blocks of a package before you add it.

Callbacks, structures, byte buffers and functions with a variable number of arguments are not supported. `extern`, `with`, `out` and `closes` remain ordinary names elsewhere.

[Expense tracker](examples/database/expenses.yavr) · [SQLite module](examples/database/sqlite.yavr) · [Tests](foreign.test.mjs)

### 9.4 Formatting and editors

`yavr format FILE...` rewrites files in the standard layout. `--check` changes nothing, lists the files that need formatting and exits with 1 if there are any. `-` reads standard input and prints the result.

- Each level is indented by four spaces. Operators have a space on both sides. Blocks, records and enums have spaces inside their braces, and maps do not. Two spaces come before a comment at the end of a line.
- Line breaks, comments and single blank lines stay where they are. Several blank lines become one. Lines are never split or joined.
- A file is written only if the result parses to the same program. A file with a syntax error is left alone and exits with 2.

`yavr lsp` is a language server on standard input and output. It supports diagnostics, hover, definitions, completion, document symbols, formatting, references and renaming for files on disk. Unsaved changes count in every open file that imports them. It never runs the program.

Renaming changes every use of a name in the open file and in the `.yavr` files beside it. The result is checked before anything changes: the program must still pass, and every name in it must still refer to the same declaration. Otherwise the server refuses and says why. Files with mistakes that may use the name have to be fixed first. Built-in names, packages and the names of C functions keep their names. Renaming an `input` with a default also renames its option.

`yavr dap` is a debugger for editors that support the Debug Adapter Protocol. It runs the program in the interpreter, so everything that `yavr FILE` can run can be debugged.

- It pauses at breakpoints, on request, and where a fault or a failed assertion happens, while the values are still there. A breakpoint on a line without a statement moves to the next statement.
- Stepping goes over a statement, into a call or out of one. A loop pauses at its first line again before each round. Functions that come with YAVR are not entered.
- It shows the calls in progress and every variable in scope. Lists, maps, records and enum values open to show their parts. Watches accept a name followed by fields and positions, such as `order.items[0].price`, not other expressions.
- `launch` takes `program`, `args`, `input`, `test` and `stopOnEntry`. The editor uses standard input, so the program reads the text in `input` instead. `test` runs the tests in the file.
- Conditional breakpoints, changing a value, C libraries and built apps are not supported. The tests of an app can be debugged.

[Debugger tests](debug.test.mjs) · [Renaming tests](rename.test.mjs) · [Editor tests](editor.test.mjs) · [VS Code extension](editors/vscode)

### 9.5 Apps and games

`yavr build FILE --target app` writes one HTML file. It needs no compiler and no server, and it can be opened from disk. `yavr build FILE --target desktop` writes an app for this computer that shows the same page in its own window. `--target windows`, `macos`, `android`, `play` and `ios` write apps for other computers and phones. The entry file has these functions, where `State` is any type:

| Function | Purpose |
| --- | --- |
| `start(saved: Text) -> State` | The first state. `saved` is the text from last time, or empty. |
| `view(state: State) -> View` | What to show |
| `update(state: State, event: Event) -> State` | The state after something happened |
| `save(state: State) -> Text` | Optional. The text to keep |
| `language() -> Text` | Optional. The language of the app, such as `en`, `fr` or `pt-BR` |

`from ui import View, Event` gives the types. `ui` comes with YAVR and is written in YAVR. A project's own file or package called `ui` is used instead, but cannot describe an app.

| View | Shows |
| --- | --- |
| `Title(text)`, `Note(text)`, `Status(text)` | A heading, a paragraph and a message that screen readers announce when it changes |
| `Button(label, name)` | A button |
| `Toggle(label, name, on)` | A button that is on or off. Sends `true` or `false` |
| `Field(label, name, value)` | A text field. Sends its text after every change |
| `Check(label, name, checked)` | A checkbox. Sends `true` or `false` |
| `Row(views)`, `Column(views)`, `Items(views)`, `Grid(columns, views)` | Side by side, one below another, a list, or rows of equal columns |
| `Form(name, views)` | Pressing Enter sends the form's name. A button with the same name does too |
| `Drawing(label, name, width, height, shapes)` | A picture that fills the width. The label describes it to people who cannot see it |
| `Keys(pressed, released)` | Nothing. Sends the key, such as `ArrowLeft`, `a` or a space, under the first name when it goes down and the second when it comes up |
| `Clock(name, milliseconds)` | Nothing. Reports the time that passed, for every frame if the number is 0 |
| `Sound(count, pitch, milliseconds)` | Nothing. Plays a tone of that many hertz whenever the count changes |

`Event` has the control's `name` and `value`. `elapsed(event)` gives the milliseconds of a clock, at most 100 or the clock's own interval after a pause. `point(event)` gives the `Point(kind, x, y)` of a drawing, where `kind` is `press`, `move` or `release`. Shapes use whole units of the drawing and CSS colours: `Shape.Box(x, y, width, height, colour)`, `Circle(x, y, radius, colour)`, `Line(x1, y1, x2, y2, thickness, colour)` and `Label(text, x, y, size, colour)`.

After an event the app calls `update`, then `view`, then `save`. Changes made by a clock are saved once a second and when the page closes. If `update` or `view` fails, the page shows the error, keeps the earlier state and stops its clocks until somebody uses a control. Clocks stop while the page is hidden. Other open browser tabs show what was saved.

- Screen readers choose their voice by the language of the app. It is read when the app is built, so it cannot change later. Anything but a language code produces `E109`.
- A missing or mistyped function produces `E109`. A page built earlier is replaced. Any other existing file is left alone.
- An app contains the program's source, so do not put secrets in it. Its content policy blocks every network connection.
- Functions in an app cannot read files, the time of day or the network, and lines after the declarations do not run.

**Android** · `yavr build FILE --target android` writes a signed `.apk` file for Android 10 and later. It works on Windows, macOS and Linux and needs no compiler, Java or Android tools. The app shows the same page full screen, keeps its state when the phone turns, and saves inside its own private storage.

- The app asks for no permissions, so it cannot use the network. Its data is not copied to a cloud backup. Uninstalling the app deletes it.
- The name of the output file names the app. `bounce.apk` is installed as Bounce with the identity `yavr.app.bounce`. A new version replaces the old one and keeps its data if the name and the key are the same.
- The first build makes a signing key in `~/.config/yavr/android-key.txt`, or `%APPDATA%\yavr\android-key.txt` on Windows. Keep a private copy. Anybody who has it can replace your apps, and without it nobody can update them.
- The same program, name and key always give the same file. `E201` reports a damaged key or another file in the way.
- To install it, copy the file to a phone, open it there and allow apps from that source. With Android's own tools, `adb install bounce.apk` does the same.
- `--id com.example.bounce` gives the app another identity and `--version 2` a version number. Without them it has the identity above and version 1.

**Google Play** · `yavr build FILE --target play --id com.example.bounce --version 1` writes a signed `.aab` file, the format that Google Play takes. It holds the same app as the `.apk` file.

- Google Play needs an identity that nobody else uses and that never changes. Give a higher version for every update, up to 2100000000.
- The upload key is a 2048-bit RSA key made from the same key file. Google signs the app that people install, so it cannot replace a copy that came from your `.apk` file.
- Publishing needs a Google Play developer account, a description and pictures. YAVR does not upload anything.

**iPhone and iPad** · `yavr build FILE --target ios --id com.example.bounce --version 1` writes `bounce-ios.zip` with an Xcode project for iOS 16 and later. It can be written on any computer, but only Xcode on a Mac can build it.

- Extract it, open `App.xcodeproj`, choose your team under Signing & Capabilities and press Run. The project needs no packages and no other settings.
- The app shows the same page, saves in its own private storage and asks for no permissions. It saves when somebody leaves it.
- Build the project again after changing the program. Changes made in Xcode are not kept.

**Windows and macOS windows** · `yavr build FILE --target windows` writes `bounce.exe` and `--target macos` writes `bounce.zip`, which holds `bounce.app`. Both work on any computer and need no compiler. On Windows and macOS, `--target desktop` writes the `.exe` file or the `.app` folder for that computer.

- Windows apps run on Windows 10 and 11. They use WebView2, which is part of Windows 11. If it is missing, the app offers to open Microsoft's download page. macOS apps run on macOS 11 or later, on Apple silicon and Intel.
- Opening an app again brings its window to the front. Closing it saves first. Links do not open, and the page cannot use the network.
- The name of the output file names the app. The saved text is `%LOCALAPPDATA%\yavr-apps\yavr.app.bounce\saved.txt` or `~/Library/Application Support/yavr-apps/yavr.app.bounce/saved.txt`. It is replaced completely or not at all, and damaged data is left as it is. Deleting the app keeps it.
- The files are not signed by a paid publisher. When somebody downloads one, Windows or macOS asks before the first start. The macOS signature shows only that nothing is damaged.
- The same program and name always give the same file.

**Linux windows** · Building needs GCC or Clang and a Linux computer. Running needs GTK 3 and WebKitGTK 4.1, which many Linux desktops have. `./bounce --install` adds the app to the app menu for the current user and `./bounce --uninstall` removes it. The saved text is `~/.local/share/yavr-apps/bounce/saved.txt`. It is replaced completely or not at all, and uninstalling keeps it. Two apps with the same name share it.

[Task list](examples/apps/tasks.yavr) · [Bounce](examples/apps/bounce.yavr) · [Lamps](examples/portable/lamps.yavr) · [Bill](examples/portable/bill.yavr) · [App tests](app.test.mjs) · [Android and Google Play tests](android.test.mjs) · [iPhone tests](ios.test.mjs) · [iPhone check on a Mac](toolchain/ios_check.py) · [Phone check](toolchain/android_check.py) · [Windows and macOS tests](window.test.mjs) · [Window check on real computers](toolchain/window_check.py) · [Browser and Linux window check](toolchain/app_check.py)

## 10. Diagnostics and limits

`W001` reports a variable that no code reads, as in `Unused variable totl. Did you mean total?` An assignment to a misspelled name creates a new variable, and this warning is how the checker catches it. Start a name with an underscore to silence it. Warnings go to standard error and never change the exit code. `check --json` lists them under `warnings`.

Messages also know common habits from other languages, such as `def`, `elif`, `x++` and `items[0]`, and say how YAVR writes them. A misspelled function, variable or field names the closest one that exists. [The hints](docs/hints.mjs) are only words: the codes and positions do not change.

In a terminal the line of code follows each message, tests end with a count and the time, and builds show their size. Pipes, files and `--json` never get these extras. `NO_COLOR` turns the colors off and `CLICOLOR_FORCE=1` shows everything everywhere. `yavr update` and `yavr uninstall` change only a copy that the install command made. `yavr help` lists the commands and `yavr COMMAND --help` explains one. [Terminal tests](console.test.mjs)

A program with several mistakes gets one line for each, in source order and up to 20. Mistakes that only follow from another are left out: a statement is reported once, and a name whose value is wrong is not reported where it is used. Syntax errors come first, because types are checked only when every line can be read. With `--json`, the usual fields describe the first mistake the checker met and `errors` lists all of them when there are several.

Use `yavr check FILE --json` for static checks and `yavr inspect FILE --json` for declarations, source positions and signatures. Neither runs the script. Inspection schema 1 contains an entry filename and files with imports, functions, enums, records and tests. Generic functions include an ordered array of type parameter names under `typeParameters`. Other functions omit this field. Each record includes its name, visibility, declaration position and an ordered array of fields. Each field has a name, type, line and column. A module qualifier identifies types from a sibling file. Locations, when present, are one-based. Text columns count UTF-16 code units. JSON diagnostics go to standard error and successful results to standard output. A test failure can include a list of test results.

| CLI exit | Meaning |
| --- | --- |
| 0 | Command succeeded |
| 1 | A named test failed (`T001`) or a compiled result disagreed (`T002`) |
| 2 | Usage, syntax, checking, I/O or compilation error, including `E201` for a native build failure, `E202` for unsupported portable code and `E203` for invalid target checks or missing tools |
| 3 | Interpreter fault including invalid declared input (`R004`), or a compiled call fault (`R005`) |

A project can have 50,000 UTF-16 units per file, 200 tests and 64 input declarations. The playground accepts 32 files and 250,000 units in total. The command line accepts 1,000 files and 10,000,000 units. Limits while a program runs depend on where it runs.

| Limit | Browser playground | Command line | Native program |
| --- | --- | --- | --- |
| Steps | 50,000 per run or test | None | None |
| Nested calls | 100 | 10,000 | Available stack |
| Output | 20,000 UTF-16 units | None | None |
| One text value | 50,000 UTF-16 units | Memory | Memory |
| Standard input | 65,536 bytes | Memory | Memory |

Exceeding a limit stops the program with `R002`. Running out of stack in a native program also reports `R002` with a line number. The website’s comparison tool uses the playground limits. None of these limits is a sandbox. Use trusted programs.

On the command line, functions that only use `Int` and `Bool` and contain a loop or recursion run as WebAssembly inside the interpreter. So do longer loops over such variables in other code. This changes only the speed. If one of them faults, the interpreter repeats it to report the same error, line and column. Target checks and the playground always use the interpreter alone.

### 10.1 Native memory

Standalone native programs automatically reclaim unreachable storage. A value remains valid when returned from a function, assigned to an outer binding or stored inside another live value. Replacing a binding preserves any earlier copies. During a loop, the original collection remains available for iteration even if its binding changes.

The C backend uses a non-moving mark-and-sweep collector. At compiler-selected points it traces active bindings, intermediate expressions, callers, traversal snapshots and initialized collection elements. It follows record fields and the active payload of a tagged value. Shared nodes are traced once. Text slices can keep an entire source buffer alive. Command arguments and cached standard input remain available until exit.

Values never change, so `xs = xs.set(i, x)` makes a new list. When no other variable or value can still use the old one, a native program changes it in place, and so do `append`, `remove`, map updates and `+` on text. An update then takes about the same time however long the list or map is. The first update after the value was shared, passed to a function or captured copies a list or text once. A map copies only a few small blocks. Maps hash their keys with a random secret, which changes neither the order nor the result.

The initial collection threshold is 512 KiB. After a collection, the next threshold is the retained allocation size plus the greater of that size or 512 KiB. This threshold controls collection frequency. It does not bound process memory. Programs that keep growing their live data can exhaust system memory. A failed allocation raises a native runtime fault when the allocator reports failure.

**Migrating from Alpha 10** · Rebuild native executables to replace the cumulative 64 MiB allocation limit. No source edits are required. This change leaves interpreter limits, scalar libraries and WebAssembly unchanged. The native collector supplies no foreign ownership contract.

[Runtime tests](memory.test.mjs) · [Update tests](updates.test.mjs) · [Reproducible measurements](bench/README.md#native-memory-check)

## 11. Conformance and change policy

The [conformance cases](conformance/README.md) check this specification with small programs, their output and the code and place of every mistake. Run `node conformance/run.mjs` for the interpreter and add `--native` for compiled programs. GitHub runs them with every published download on Windows, macOS and Linux. If a case and this text disagree, one of them has a mistake. Please report it.

Run `node --test` for the source suite, `python3 toolchain/check.py` for the built Linux tool and `node --test targets.test.mjs cross.test.mjs` for the portable examples and fault boundaries. See [the installation guide](https://yavr.in/platforms.html) for prerequisites. A language change should include a positive example, a rejection case, target-specific tests, release notes and a migration note for a breaking change. Compatibility remains provisional until the 1.0 phase.
