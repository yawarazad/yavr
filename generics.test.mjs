import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { both, compiled } from "./runner-helpers.mjs";
import { prepare, execute } from "./docs/yavr.mjs";
import { emitC, emitHeader } from "./compiler.mjs";
import { emitWasm } from "./docs/wasm.mjs";

const example = readFileSync("examples/first.yavr", "utf8");
const first = "fn first<T>(items: List<T>) -> Option<T> = items.get(0)\n";
const identity = "fn identity<T>(x: T) -> T = x\n";

test("one declaration handles integers, text, records and an annotated empty list", (t) => {
  both(t, example, "Some(42)\nSome(tea)\nSome(Book(title: Dune))\nNone\n");
  assert.equal(
    execute(example, "test"),
    "PASS keep the first value\nPASS empty list\n",
  );
  const info = prepare(example).inspect();
  assert.equal(info.schema, 1);
  const [fn, script] = info.files[0].functions;
  assert.equal(info.files[0].functions.length, 2);
  assert.deepEqual(fn.typeParameters, ["T"]);
  assert.deepEqual(fn.parameters, [{ name: "items", type: "List<T>" }]);
  assert.equal(fn.result, "Option<T>");
  assert.equal(fn.line, 4);
  assert.equal(Object.hasOwn(script, "typeParameters"), false);
  assert.match(
    execute(example, "inspect"),
    /fn first<T>\(items: List<T>\) -> Option<T>/,
  );
  assert.throws(() => prepare(example.replace("first([42, 7])", "first(42)")), {
    code: "E102",
    line: 6,
    column: 13,
    message: "Expected List<T>, found Int",
  });
});

test("calls reuse a single checked instance per type and keep ordinary signatures concrete", (t) => {
  const source =
    first +
    `fn top(xs) = first(xs)
print top([2]), first([1]), first([3]), first(["a"])`;
  both(t, source, "Some(2) Some(1) Some(3) Some(a)\n");
  const program = prepare(source);
  const [, top] = program.inspect().files[0].functions;
  assert.equal(top.result, "Option<Int>");
  assert.equal(top.parameters[0].type, "List<Int>");
  const instances = [...program.functions.keys()].filter((k) =>
    k.startsWith("first<"),
  );
  assert.deepEqual(instances.sort(), ["first<Int>", "first<Text>"]);
  assert.throws(
    () =>
      prepare(
        first + 'fn head(xs) = first(xs)\nprint head([1]), head(["two"])',
      ),
    { code: "E102" },
  );
});

test("results and sibling arguments supply context for empty and tagged values", (t) => {
  const source =
    first +
    identity +
    `fn empty<T>() -> List<T> = []
fn fallback<T>(item: Option<T>, other: T) -> T:
    match item {
        Some(x) => { return x },
        None => { return other }
    }
let choice: Result<Text,Int> = identity(Ok("yes"))
let entries: Map<Text,Int> = identity({})
let none: Option<Text> = first(empty())
print fallback(first([]), "missing"), fallback(None, 5), choice, entries, none
print first([]) == Some(2), first([true]) == Some(true)`;
  both(t, source, "missing 5 Ok(yes) {} None\nfalse true\n");
});

test("multiple parameters, renamed variables, local annotations and nested calls preserve order", (t) => {
  const source =
    identity +
    `fn make<A,B>(a:A,b:B) -> Result<A,B> = Ok(identity(a))
fn flip<X,Y>(x:X,y:Y) -> Result<Y,X> = make(y,x)
fn wrap<T>(xs: List<List<T>>) -> Option<List<T>>:
    let result: Option<List<T>> = identity(xs.get(0))
    return result
print flip(3, "word"), flip(1.1, 2f)
print wrap([[42]]), wrap([["tea"]])
print identity({"tea": [1]}).get("tea")`;
  both(t, source, "Ok(word) Ok(2)\nSome([42]) Some([tea])\nSome([1])\n");
  assert.match(
    execute(source, "inspect"),
    /fn flip<X, Y>\(x: X, y: Y\) -> Result<Y,X>/,
  );
});

test("ordinary variables named like a type parameter and literal text are never rewritten", (t) => {
  both(
    t,
    `fn keep<T>(T:T) -> T:
    let x:T = T
    return x
print keep("T"),keep(3),keep(0.1),keep(0.2f)`,
    "T 3 0.1 0.2\n",
  );
});

test("generic calls support container equality, iteration, immutable updates and every scalar", (t) => {
  const source =
    identity +
    `enum Light { Red, Green }
record Data { values: Map<Text, List<Decimal>> }
fn equal<T>(a:T,b:T) -> Bool = a == b
fn last<T>(xs:List<T>) -> Option<T>:
    var result: Option<T> = None
    for x in xs:
        result = Some(x)
    return result
fn with_item<T>(m:Map<Text,T>, v:T) -> Map<Text,T> = m.set("key", v)
a = Data(values: {"x": [1.1, 2.2]})
print equal(a, identity(a)), equal([1f], [2f]), last([Light.Red, Light.Green])
print with_item({}, a).get("key"), with_item({}, ["one"]).get("key")
print identity(-9223372036854775808), identity(-9223372036854.775808), identity(false)`;
  both(
    t,
    source,
    "true false Some(Light.Green)\nSome(Data(values: {x: [1.1, 2.2]})) Some([one])\n-9223372036854775808 -9223372036854.775808 false\n",
  );
});

test("imported generic helpers preserve module-qualified types, aliases and type names", (t) => {
  const project = {
    source: `from choose import head as first
from books import T as Book
from tags import T as Label
print first([Book(title: "Lake")]), first([Label.Blue]), first(["T"])`,
    modules: {
      "choose.yavr": "pub fn head<T>(xs: List<T>) -> Option<T> = xs.get(0)",
      "books.yavr": "pub record T { title: Text }",
      "tags.yavr": "pub enum T { Red, Blue }",
    },
  };
  both(t, project, "Some(T(title: Lake)) Some(T.Blue) Some(T)\n");
  const meta = prepare(project).inspect().files[1].functions[0];
  assert.ok(meta.public);
  assert.deepEqual(meta.typeParameters, ["T"]);
  project.modules["choose.yavr"] =
    "pub fn head<T>(xs: List<T>) -> Option<T> = 1";
  assert.throws(() => prepare(project), {
    code: "E102",
    file: "choose.yavr",
    line: 1,
  });
});

test("generic call arguments are evaluated once in source order, including console effects", (t) => {
  both(
    t,
    `fn log<T>(x:T) -> T uses {ConsoleWrite}:
    print x
    return x
fn choose<A,B>(a:A,b:B) -> B = b
fn noisy() = choose(log(3), log("ok"))
print noisy()`,
    "3\nok\nok\n",
  );
  assert.throws(
    () =>
      prepare(`fn show<T>(x:T) -> Unit uses {ConsoleWrite}:
    print x
test "quiet":
    show(1)`),
    { code: "E105" },
  );
});

test("fixed-type recursive calls reuse the same instance", (t) => {
  const source = `fn repeat<T>(value:T,n:Int)->T:
    if n == 0:
        return value
    return repeat(value,n - 1)
print repeat("ok", 8),repeat([1.2], 3)`;
  both(t, source, "ok [1.2]\n");
});

test("repeated calls share the project budget and distinct instances are bounded", () => {
  const declarations = Array.from(
    { length: 257 },
    (_, i) => `record Item${i} { n: Int }
print identity(Item${i}(n: 1))`,
  );
  const boundary = identity + declarations.slice(0, 256).join("\n");
  assert.doesNotThrow(() =>
    prepare(boundary + "\nprint identity(Item0(n: 2))"),
  );
  assert.throws(
    () => prepare(boundary + "\n" + declarations[256]),
    /256 generic function instances/,
  );
});

test("generic values keep nested allocated storage alive across later calls", (t) => {
  const source =
    first +
    identity +
    `record Row { labels: List<Text> }
fn make(n: Int) -> Row = Row(labels: words("row " + str(n)))
snapshot = first([identity(make(0))])
var current: Option<Row> = None
for i in range(300):
    current = identity(first([make(i)]))
print snapshot, current`;
  both(
    t,
    source,
    "Some(Row(labels: [row, 0])) Some(Row(labels: [row, 299]))\n",
  );
});

test("private generic helpers specialize behind scalar exports, public generics need a wrapper", async (t) => {
  const source = identity + "pub fn increment(n: Int) -> Int = identity(n) + 1";
  const { instance } = await WebAssembly.instantiate(emitWasm(source));
  assert.equal(instance.exports.increment(41n), 42n);
  assert.match(emitHeader(source), /yavr_increment/);
  assert.equal(compiled(t, source, "increment", ["41"]), "42\n");
  for (const emit of [emitHeader, emitWasm, (s) => emitC(s, "main", true)]) {
    assert.throws(() => emit("pub " + identity), { code: "E202", line: 1 });
    assert.throws(
      () => emit(identity + "pub fn bad(n: Int) = len(identity([n]))"),
      { code: "E202" },
    );
  }
  assert.throws(() => emitC(identity, "identity"), /concrete entry/);
});

test("a generic type stays abstract even when every call uses the same concrete type", () => {
  for (const source of [
    "fn wrong<T>(x:T) -> T = 1",
    "fn add<T>(x:T) -> T = x + x\nprint add(1)",
    "fn length<T>(x:T) -> Int = len(x)",
    "fn read<T>(x:T) -> Int = x.price",
    "fn unwrap<T>(x:Option<T>) -> T = x",
    "fn mix<A,B>(x:A,y:B) -> A = y",
    "fn local<T>(x:T) -> T:\n    let y: T = false\n    return y",
  ])
    assert.throws(() => prepare(source), { code: "E102" }, source);
});

test("ambiguous or incompatible uses fail with source locations", () => {
  for (const [expr, line, column, message] of [
    ["first([])", 2, 7, /Cannot infer T/],
    ["first(2)", 2, 13, /Expected List<T>, found Int/],
    ['first([1, "a"])', 2, 17, /Expected Int, found Text/],
    ["first()", 2, 7, /expects 1/],
  ])
    assert.throws(
      () => prepare(first + "print " + expr),
      (e) =>
        e.code === "E102" &&
        e.line === line &&
        e.column === column &&
        message.test(e.message),
      expr,
    );
  assert.throws(
    () => prepare('fn same<T>(a:T,b:T)->T = a\nprint same(4,"bad")'),
    { code: "E102", line: 2, column: 14 },
  );
  assert.throws(
    () => prepare(identity + "print identity(print(1))"),
    /cannot contain Unit/,
  );
  assert.throws(() => prepare(first + "let x: Option<Text> = first([1])"), {
    code: "E102",
    line: 2,
  });
});

for (const [label, source, code] of [
  ["duplicate", "fn bad<T,T>(x:T)->T=x", "E101"],
  ["empty", "fn bad<>(x:Int)->Int=x", "E001"],
  ["unused", "fn bad<T>(x:Int)->Int=x", "E102"],
  ["unannotated parameter", "fn bad<T>(x)->T=x", "E102"],
  ["unannotated result", "fn bad<T>(x:T)=x", "E102"],
  ["entry", "fn main<T>() -> Unit = print(1)", "E102"],
  ["type collision", "record T { field: Int }\nfn bad<T>(x:T)->T=x", "E101"],
  ["leaked parameter", identity + "let outside:T = 1", "E102"],
  [
    "growing recursion",
    "fn grow<T>(x:T)->Int = grow([x])\nprint grow(1)",
    "E102",
  ],
  [
    "doubling result",
    "fn duplicate<T>(x:T)->Result<T,T> = Ok(x)\nprint " +
      "duplicate(".repeat(20) +
      "1" +
      ")".repeat(20),
    "E102",
  ],
])
  test("reject " + label + " in generic declarations or calls", () =>
    assert.throws(() => prepare(source), { code }),
  );
