import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { both, compiled, program } from "./runner-helpers.mjs";
import { execute, prepare } from "./docs/yavr.mjs";
import { emitC, emitHeader } from "./compiler.mjs";
import { emitWasm } from "./docs/wasm.mjs";

const readings = readFileSync("examples/readings.yavr", "utf8");
const read = `fn read(n: Int) -> Result<Int, Text>:
    if n < 0:
        return Err("negative " + str(n))
    return Ok(n)
`;

test("report changes the success type and preserves the first source line", (t) => {
  both(t, readings, "Ok(Total 42)\nErr(InvalidLine(number: 2, text: skip))\n");
  assert.equal(
    execute(readings, "test"),
    "PASS valid readings\nPASS first bad line\n",
  );
  const [reading, total, report] =
    prepare(readings).inspect().files[0].functions;
  assert.equal(reading.result, "Result<Int,InvalidLine>");
  assert.equal(total.result, reading.result);
  assert.equal(report.result, "Result<Text,InvalidLine>");
  assert.throws(
    () =>
      prepare(
        readings.replace("Result<Text, InvalidLine>", "Result<Text, Text>"),
      ),
    {
      code: "E102",
      line: 19,
      column: 41,
      message: "Cannot propagate InvalidLine. Expected error type Text",
    },
  );
});

test("stdin includes CRLF, blank lines, out-of-range numbers and an early return before overflow", (t) => {
  const binary = program(t, readings);
  for (const [input, expected] of [
    ["", "Ok(Total 0)"],
    ["10\r\n-2\r\n+3\r\n", "Ok(Total 11)"],
    ["10\n\n12", "Err(InvalidLine(number: 2, text: ))"],
    ["10\n🍵 tea\nbad\n", "Err(InvalidLine(number: 2, text: 🍵 tea))"],
    [
      "1\n9223372036854775808",
      "Err(InvalidLine(number: 2, text: 9223372036854775808))",
    ],
    ["bad\n9223372036854775807\n1\n", "Err(InvalidLine(number: 1, text: bad))"],
  ]) {
    assert.equal(
      execute({ source: readings, args: ["stdin"], input }),
      expected + "\n",
    );
    const result = spawnSync(binary, ["stdin"], {
      encoding: "utf8",
      input,
      timeout: 5000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, expected + "\n");
    assert.equal(result.stderr, "");
  }
});

test("the operand runs once and a failed argument skips the rest of the call", (t) => {
  const source =
    read +
    `fn trace(n:Int) -> Result<Int,Text> uses {ConsoleWrite}:
    print n
    return read(n)
fn add(a,b,c) = a+b+c
fn work(n:Int) -> Result<Int,Text> uses {ConsoleWrite}:
    x = add(trace(1)?, trace(n)?, trace(3)?)
    print "done"
    return Ok(x)
print work(-2)
print work(2)`;
  both(t, source, "1\n-2\nErr(negative -2)\n1\n2\n3\ndone\nOk(6)\n");
});

test("only the current function returns, and callers can recover with match", (t) => {
  const source =
    read +
    `fn label(n: Int) -> Result<Text, Text> = Ok("value " + str(read(n)?))
fn recover(n: Int) -> Text:
    match label(n) {
        Ok(text) => { return text },
        Err(message) => { return "handled " + message }
    }
print recover(-2), recover(2)
print label(-1), label(4)`;
  both(
    t,
    source,
    "handled negative -2 value 2\nErr(negative -1) Ok(value 4)\n",
  );
});

test("nested blocks, loops, match arms and repeated failures restore the caller's depth", (t) => {
  const source =
    read +
    `fn scan(n: Int) -> Result<Int,Text>:
    i = 0
    while i < 4:
        for j in range(3):
            if j == 2:
                match Some(i) {
                    Some(k) => { x = read(n - k)? },
                    None => { continue }
                }
        i += 1
    return Ok(i)
count = 0
for j in range(150):
    if scan(1) == Err("negative -1"):
        count += 1
print count, scan(4)`;
  both(t, source, "150 Ok(4)\n");
});

test("postfix propagation binds before arithmetic and follows left-to-right suffixes", (t) => {
  both(
    t,
    read +
      `record Row { values: List<Int> }
fn row(n:Int) -> Result<Row,Text> = Ok(Row(values: [read(n)?, 4]))
fn number(n:Int) -> Result<Int,Text>:
    match row(n)?.values.get(0) {
        Some(x) => { return Ok(-read(x)? * 3 + 1) },
        None => { return Err("empty") }
    }
print number(2), number(-1)`,
    "Ok(-5) Err(negative -1)\n",
  );
});

test("nested Results can be unwrapped one layer at a time", (t) => {
  both(
    t,
    read +
      `fn nested(n:Int) -> Result<Result<Int,Text>,Text>:
    if n == 0:
        return Err("outer")
    return Ok(read(n))
fn flatten(n:Int) -> Result<Int,Text> = Ok(nested(n)??)
fn once(n:Int) -> Result<Int,Text> = nested(n)?
print flatten(5), flatten(-2), flatten(0)
print once(5), once(-2), once(0)`,
    "Ok(5) Err(negative -2) Err(outer)\nOk(5) Err(negative -2) Err(outer)\n",
  );
});

test("short circuiting skips unselected propagation and errors skip later arithmetic", (t) => {
  both(
    t,
    read +
      `fn guard(flag:Bool) -> Result<Bool,Text> = Ok(flag or read(-2)? > 0)
fn reject(flag:Bool) -> Result<Bool,Text> = Ok(flag and read(-3)? > 0)
fn stop() -> Result<Int,Text> = Ok(read(-4)? + 1 / 0)
print guard(true), guard(false), reject(false), reject(true), stop()`,
    "Ok(true) Err(negative -2) Ok(false) Err(negative -3) Err(negative -4)\n",
  );
});

test("loop conditions and bounds can return early without running the loop body", (t) => {
  both(
    t,
    read +
      `fn repeat(n: Int) -> Result<Int,Text>:
    count = 0
    while read(n - count)? >= 0:
        count += 1
    return Ok(count)
fn tally(n: Int) -> Result<Int,Text>:
    x = 0
    for i in range(read(n)?):
        x += 1
    return Ok(x)
print repeat(2), tally(-1), tally(0), tally(3)`,
    "Err(negative -1) Err(negative -1) Ok(0) Ok(3)\n",
  );
});

test("false, zero and empty text are all successful payloads", (t) => {
  both(
    t,
    `fn unwrap<T,E>(r: Result<T,E>) -> Result<T,E> = Ok(r?)
let flag: Result<Bool,Text> = Ok(false)
let number: Result<Int,Text> = Ok(0)
let text: Result<Text,Text> = Ok("")
print unwrap(flag), unwrap(number), unwrap(text)`,
    "Ok(false) Ok(0) Ok()\n",
  );
});

test("result errors do not catch division faults", (t) => {
  const source =
    read +
    `fn divide() -> Result<Int,Text> = Ok(3 / read(0)?)
print divide()`;
  assert.throws(() => execute(source), {
    code: "R001",
    message: "Division by zero",
    line: 5,
  });
  assert.match(compiled(t, source, "main", [], 3), /line 5: Division by zero/);
});

test("a failure exits before a partial list, map or record can escape", (t) => {
  const source =
    read +
    `record Pair { a: Int, b: Int }
fn list() -> Result<List<Int>,Text> = Ok([1, read(-1)?, 1 / 0])
fn map() -> Result<Map<Text,Int>,Text> = Ok({"a": 1, "b": read(-2)?, "c": 1 / 0})
fn pair() -> Result<Pair,Text> = Ok(Pair(b: read(-3)?, a: 1 / 0))
print list(), map(), pair()`;
  both(t, source, "Err(negative -1) Err(negative -2) Err(negative -3)\n");
});

test("the checked error layout survives allocations after the callee returns", (t) => {
  both(
    t,
    `record Detail { labels: Map<Text, List<Text>> }
fn source(n:Int) -> Result<Int,Detail>:
    if n == 0:
        return Err(Detail(labels: {"kind": words("bad input " + str(n))}))
    return Ok(n)
fn wrap(n:Int) -> Result<List<Text>,Detail> = Ok([str(source(n)?)])
saved = wrap(0)
for i in range(300):
    words_list = words("more words " + str(i))
print saved, wrap(2)`,
    "Err(Detail(labels: {kind: [bad, input, 0]})) Ok([2])\n",
  );
});

test("success values keep allocated payloads alive across siblings and guards", (t) => {
  both(
    t,
    `fn values(n:Int) -> Result<List<Text>,Text> = Ok(words("row " + str(n)))
fn join_rows() -> Result<List<List<Text>>,Text> = Ok([values(1)?, values(2)?])
fn loop() -> Result<Int,Text>:
    count = 0
    for item in values(0)?:
        count += len(item)
    return Ok(count)
print join_rows(), loop()`,
    "Ok([[row, 1], [row, 2]]) Ok(4)\n",
  );
});

test("generic propagation specializes the success and error types independently", (t) => {
  both(
    t,
    read +
      `enum Problem { Missing, Other }
fn box<T,E>(value:Result<T,E>) -> Result<List<T>,E> = Ok([value?])
fn find(found: Bool) -> Result<Text, Problem>:
    if found:
        return Ok("yes")
    return Err(Problem.Missing)
print box(read(7)), box(read(-1)), box(find(true)), box(find(false))`,
    "Ok([7]) Err(negative -1) Ok([yes]) Err(Problem.Missing)\n",
  );
});

test("propagation participates in signature inference", (t) => {
  const source =
    read +
    `fn double(n) = Ok(read(n)? * 2)
fn show(result) = Ok(str(result?))
print show(double(2)), show(double(-2))`;
  both(t, source, "Ok(4) Err(negative -2)\n");
  const [, double, show] = prepare(source).inspect().files[0].functions;
  assert.equal(double.result, "Result<Int,Text>");
  assert.equal(show.result, "Result<Text,Text>");
  assert.equal(show.parameters[0].type, double.result);
});

test("propagation follows import aliases and preserves nominal error types", (t) => {
  const source = {
    source: `from data import fetch as load, Failure as Issue
fn report(n: Int) -> Result<Text,Issue> = Ok(str(load(n)?))
print report(1), report(-1)`,
    modules: {
      "data.yavr": `pub record Failure { input: Int }
pub fn fetch(n:Int) -> Result<Int,Failure>:
    if n < 0:
        return Err(Failure(input: n))
    return Ok(n)`,
    },
  };
  both(t, source, "Ok(1) Err(Failure(input: -1))\n");
  const wrong = {
    ...source,
    source: source.source
      .replace("fn report", "record Other { input: Int }\nfn report")
      .replace("Result<Text,Issue>", "Result<Text,Other>"),
  };
  assert.throws(() => prepare(wrong), { code: "E102", line: 3 });
});

test("bare constructors take context from the expected result", (t) => {
  both(
    t,
    `fn ok() -> Result<Int, Text>:
    x = Ok(3)?
    return Ok(x)
fn fail() -> Result<Int, Text> = Ok(Err("stop")?)
fn list() -> Result<List<Int>,Text> = Ok(Ok([])?)
print ok(), fail(), list()`,
    "Ok(3) Err(stop) Ok([])\n",
  );
});

test("a successful Unit payload can be discarded as a statement", (t) => {
  both(
    t,
    `fn noop() -> Unit {}
fn verify(n:Int) -> Result<Unit, Text>:
    if n < 0:
        return Err("stop")
    return Ok(noop())
fn run(n:Int) -> Result<Int,Text>:
    verify(n)?
    return Ok(n)
print run(2), run(-2)`,
    "Ok(2) Err(stop)\n",
  );
});

test("portable exports still reject Result calls but tests can use a helper returning Result", () => {
  const bad = read + "pub fn f(n:Int) -> Int = read(n)?";
  for (const emit of [emitHeader, emitWasm, (s) => emitC(s, "main", true)]) {
    assert.throws(() => emit(bad), { code: "E102" });
    assert.throws(() => emit("pub " + read), { code: "E202" });
  }
  const good =
    read +
    `pub fn twice(n:Int) -> Int = n * 2
fn check(n:Int) -> Result<Int,Text> = Ok(twice(read(n)?))
test "trace":
    assert check(1) == Ok(2)
    assert check(-1) == Err("negative -1")`;
  assert.match(execute(good, "test"), /PASS trace/);
  assert.ok(WebAssembly.validate(emitWasm(good)));
});

for (const [label, source, pattern] of [
  ["script", "print read(1)?", /inside a function returning Result/],
  [
    "test",
    'test "bad":\n    assert read(1)? == 1',
    /inside a function returning Result/,
  ],
  [
    "scalar return",
    "fn bad() -> Int = read(1)?",
    /inside a function returning Result/,
  ],
  [
    "integer",
    "fn bad() -> Result<Int,Text> = Ok(1?)",
    /expects Result, found Int/,
  ],
  ["inferred integer", "fn bad() = Ok(1?)", /expects Result, found Int/],
  [
    "option",
    'fn bad() -> Result<Int,Text> = Ok(parse_int("1")?)',
    /expects Result, found Option/,
  ],
  [
    "different error",
    "fn bad() -> Result<Int,Bool> = Ok(read(1)?)",
    /Cannot propagate Text/,
  ],
  [
    "mismatched generic",
    "fn bad<T,A,B>(r:Result<T,A>) -> Result<T,B> = Ok(r?)",
    /Cannot propagate A/,
  ],
  [
    "extra question mark",
    "fn bad() -> Result<Int,Text> = Ok(read(1)??)",
    /expects Result, found Int/,
  ],
  [
    "unused integer",
    "fn bad() -> Result<Int,Text>:\n    read(1)?\n    return Ok(0)",
    /Expected Unit/,
  ],
]) {
  test("reject propagation with " + label + " at the question mark", () => {
    const code = read + source;
    const prefix = code.slice(0, code.lastIndexOf("?")).split("\n");
    assert.throws(
      () => prepare(code),
      (e) =>
        e.code === "E102" &&
        pattern.test(e.message) &&
        e.line === prefix.length &&
        e.column === prefix.at(-1).length + 1,
    );
  });
}
