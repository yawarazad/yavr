import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { execute, prepare } from "./docs/yavr.mjs";
import { build, emitC } from "./native.mjs";
import { emitHeader } from "./compiler.mjs";
import { emitWasm } from "./docs/wasm.mjs";

const frequency = readFileSync("examples/frequency.yavr", "utf8");

function compiled(t, source, args = []) {
  const directory = mkdtempSync(join(tmpdir(), "yavr-map-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const bin = join(directory, "program");
  build(source, "main", bin);
  const result = spawnSync(bin, args, { encoding: "utf8", timeout: 5000 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function both(t, source, expected) {
  assert.equal(execute(source), expected);
  assert.equal(compiled(t, source), expected);
}

test("word frequencies run, test and expose inferred types to inspection", (t) => {
  both(t, frequency, "tea 3\ncafé 2\nचाय 1\n");
  assert.equal(execute(frequency, "test"), "PASS count repeated words\n");
  const fn = prepare(frequency).inspect().files[0].functions[0];
  assert.equal(fn.result, "Map<Text,Int>");
  assert.deepEqual(fn.parameters, [{ name: "text", type: "Text" }]);
  assert.equal(compiled(t, frequency, ["🌱 a 🌱 b"]), "🌱 2\na 1\nb 1\n");
});

test("literal keys, values and updates run once in source order, including duplicates", (t) => {
  const source = `fn log(x):
    print x
    return x
m = {log("a"): log("first"), log("b"): log("second"), log("a"): log("last")}
print m, len(m)
print m.set(log("b"), log("new")).get(log("b"))
print m.get("b"), m.get("missing")`;
  both(
    t,
    source,
    "a\nfirst\nb\nsecond\na\nlast\n{a: last, b: second} 2\nb\nnew\nb\nSome(new)\nSome(second) None\n",
  );
});

test("exact Unicode, empty and host property names are ordinary keys", (t) => {
  const source = `m = {"": 0, "__proto__": 1, "constructor": 2, "🌱": 3, "é": 4, "é": 5, "A": 6, "a": 7}
for k in m:
    print k, m.get(k)
print m.get("🌲"), len(m)`;
  both(
    t,
    source,
    " Some(0)\n__proto__ Some(1)\nconstructor Some(2)\n🌱 Some(3)\né Some(4)\né Some(5)\nA Some(6)\na Some(7)\nNone 8\n",
  );
});

test("updates preserve snapshots and the loop evaluates its source once", (t) => {
  const source = `fn trace(m):
    print "begin"
    return m
m = {"z": 1, "a": 2, "t": 3}
saved = m
for k in trace(m):
    m = m.set("new", 7).set(k, 9)
    if k == "a":
        continue
    print k
for k in m:
    print k
    break
print saved, m
print m == {"new": 7, "a": 9, "t": 9, "z": 9}, m != saved`;
  both(
    t,
    source,
    "begin\nz\nt\nz\n{z: 1, a: 2, t: 3} {z: 9, a: 9, t: 9, new: 7}\ntrue true\n",
  );
});

test("typed empty maps, chained updates, false and nested Option values", (t) => {
  const source = `let empty: Map<Text, Bool>={}
for k in empty:
    print "unexpected"
print empty, len(empty), {} == empty, empty.get("a")
print {}.set("a", false).get("a")
options = {"a": None, "b": Some(2)}
print options.get("a"), options.get("b"), options.get("c")
print options.set("b", None) == {"b": None, "a": None}`;
  both(
    t,
    source,
    "{} 0 true None\nSome(false)\nSome(None) Some(Some(2)) None\ntrue\n",
  );
});

test("later entries and expected lookup results give nested literals a type", (t) => {
  const source = `fn absent() -> Option<Int> = {}.get("k")
print absent(), {}.get("k") == Some(2)
print {"a": {"k": None}, "b": {"k": Some(1)}}
print {"a": None}.set("b", Some(2))
print {"x": []} == {"x": [1]}
print {"a": Some({}), "b": Some({"k": 1})}`;
  both(
    t,
    source,
    "None false\n{a: {k: None}, b: {k: Some(1)}}\n{a: None, b: Some(2)}\nfalse\n{a: Some({}), b: Some({k: 1})}\n",
  );
});

test("maps compose with records, lists, enums, other maps and results", (t) => {
  const source = `enum Color { Red, Blue }
record Box { items: Map<Text, List<Color>>, data: Map<Text, Result<Int,Text>> }
box = Box(items: {"a": [], "b": [Color.Red]}, data: {"ok": Ok(42), "err": Err("no")})
m = {"x": {"box": box}}
copy = {"x": {"box": Box(items: {"b": [Color.Red], "a": []}, data: box.data)}}
print m == copy, [m] == [copy], m != {"y": {"box": box}}
print m.get("x"), box.data.get("ok")
print [box.items, {}], box.items.set("b", []) != box.items`;
  both(
    t,
    source,
    "true true true\nSome({box: Box(items: {a: [], b: [Color.Red]}, data: {ok: Ok(42), err: Err(no)})}) Some(Ok(42))\n[{a: [], b: [Color.Red]}, {}] true\n",
  );
});

test("map lookup, key iteration and list lookup infer types across forward calls", (t) => {
  const source = `fn find(box, k) = unwrap(box).values.get(k)
fn unwrap(box) = box
record Bag { values: Map<Text, Int> }
fn keys(m):
    result = ""
    for k in m:
        result += k
    return result
fn head(xs) = xs.get(0)
fn at(m) -> Option<Int> = m.get("a")
let bag = Bag(values: {"b": 3, "a": 4})
print find(bag, "b"), keys(bag.values), head([true]), at(bag.values)`;
  const info = execute(source, "inspect");
  assert.match(info, /fn find\(box: Bag, k: Text\) -> Option<Int>/);
  assert.match(info, /fn keys\(m: Map<Text,Int>\) -> Text/);
  assert.match(info, /fn head\(xs: List<Bool>\) -> Option<Bool>/);
  assert.match(info, /fn at\(m: Map<Text,Int>\) -> Option<Int>/);
  both(t, source, "Some(3) ba Some(true) Some(4)\n");
});

test("module aliases resolve in map keys, values, updates and field types", (t) => {
  const project = {
    source: `from things import Item as Product, label as key, put
record Catalog { stock: Map<Text, Product> }
let store = Catalog(stock: {key(): Product(cost: 7)})
print put(store.stock, key(), Product(cost: 8)).get(key())
print store.stock.set(key(), Product(cost: 9))`,
    modules: {
      "things.yavr": `pub record Item { cost: Int }
pub fn label() = "cup"
pub fn put(m, k, v) = m.set(k, v)`,
    },
  };
  const [main, things] = prepare(project).inspect().files;
  assert.equal(main.records[0].fields[0].type, "Map<Text,things.Item>");
  assert.equal(things.functions[1].result, "Map<Text,things.Item>");
  assert.equal(things.functions[1].parameters[1].type, "Text");
  both(t, project, "Some(Item(cost: 8))\n{cup: Item(cost: 9)}\n");
});

test("Map remains a valid nominal name and set a valid field name", (t) => {
  const source = `from old import Map
let m: Map<Text, Map> = {"key": Map(set: 9)}
let old: Map = Map(set: 8)
print m.get("key"), old.set`;
  both(
    t,
    { source, modules: { "old.yavr": "pub record Map { set: Int }" } },
    "Some(Map(set: 9)) 8\n",
  );
});

test("unannotated collection arguments are inferred from later field projections", () => {
  const source = `record Data { pairs: Map<Text, Bool>, names: List<Text> }
fn read(x, i) = x.get(i)
fn trail(x, i) = x.get(i)
fn run(d):
    print read(d.pairs, "k"), trail(d.names, 0)
run(Data(pairs: {"k": false}, names: ["a"]))`;
  assert.equal(execute(source), "Some(false) Some(a)\n");
});

test("updated branches of a shared map survive rotations and key replacements", (t) => {
  const source = `fn branch(m, suffix):
    for key in suffix:
        m2 = m.set(key, key)
        print m2.get(key), len(m2)
    return m
m = {"d": "d", "b": "b", "f": "f", "c": "c", "e": "e"}
old = branch(m, ["a", "c", "z"])
a = old.set("a", "A").set("aa", "AA").set("ab", "AB")
b = old.set("g", "G").set("ga", "GA").set("gb", "GB")
print old, a, b`;
  both(
    t,
    source,
    "Some(a) 6\nSome(c) 5\nSome(z) 6\n{d: d, b: b, f: f, c: c, e: e} {d: d, b: b, f: f, c: c, e: e, a: A, aa: AA, ab: AB} {d: d, b: b, f: f, c: c, e: e, g: G, ga: GA, gb: GB}\n",
  );
});

test("large native maps retain early versions within the bounded arena", (t) => {
  const source = `var m: Map<Text, Int> = {}
for i in range(10000):
    m = m.set(str(i), i)
saved = m
for i in range(10000):
    m = m.set(str(i), i + 1)
total = 0
for k in m:
    match m.get(k) {
        Some(n) => { total += n },
        None => { print "missing" }
    }
print len(m), total, saved.get("0"), saved.get("9999"), m.get("9999")`;
  assert.equal(
    compiled(t, source),
    "10000 50005000 Some(0) Some(9999) Some(10000)\n",
  );
});

for (const [label, source, message, code = "E102"] of [
  ["key annotation", "let m: Map<Int, Bool> = {}", /keys must be Text/],
  ["key expression", "print {true: 1}", /Expected Text, found Bool/],
  [
    "heterogeneous values",
    'print {"a": 1, "b": true}',
    /Expected Int, found Bool/,
  ],
  [
    "overwritten value",
    'print {"a": true, "a": 1}',
    /Expected Bool, found Int/,
  ],
  ["untyped empty", "m = {}", /empty map/],
  ["get key", 'print {"x": 1}.get(0)', /Expected Text, found Int/],
  ["set key", 'print {"x": 1}.set(0, 1)', /Expected Text, found Int/],
  ["set value", 'print {"x": 1}.set("x", false)', /Expected Int, found Bool/],
  ["unused update", 'm = {"a": 2}\nm.set("a", 1)', /new collection/],
  ["list update", 'print [0].set("a", 1)', /Expected Int, found Text/],
  ["list index", 'print [0].get("a")', /Expected Int, found Text/],
  ["nested Unit", "var m: Map<Text, List<Unit>> = {}", /cannot store Unit/],
  ["inferred Unit", 'fn empty() {}\nm = {"a": empty()}', /cannot store Unit/],
  ["cyclic record", "record Node { link: Option<Node> }", /Recursive/],
  ["unknown value type", "var m: Map<Text, Typo> = {}", /Unknown type/],
  ["immutable key", 'for k in {"a": 1}:\n    k = "b"', /immutable/, "E103"],
  [
    "test effects",
    'fn log():\n    print "x"\n    return "k"\ntest "pure":\n    assert {"a": 1}.set(log(), 1) == {}',
    /ConsoleWrite/,
    "E105",
  ],
]) {
  test("map diagnostic for " + label, () => {
    assert.throws(() => prepare(source), { code, message });
  });
}

test("check --json points to the wrong update argument", () => {
  const source = 'm = {"a": 2}\nprint m.set("a", false)';
  const result = spawnSync(process.execPath, ["yavr", "check", "-", "--json"], {
    input: source,
    encoding: "utf8",
  });
  assert.equal(result.status, 2);
  const { code, line, column } = JSON.parse(result.stderr);
  assert.deepEqual([code, line, column], ["E102", 2, 18]);
});

test("maps stay outside the portable call graph but are allowed in tests", () => {
  for (const source of [
    "pub fn size(m: Map<Text,Int>) = len(m)",
    'pub fn make(n) = {"a": n + 1}',
    'pub fn count(n) = len({"a": n + 1})',
    'pub fn f(n: Int):\n    m = {"key": n}\n    return n',
  ])
    for (const emit of [emitWasm, emitHeader, (s) => emitC(s, "main", true)])
      assert.throws(() => emit(source), { code: "E202" });
  const source = `pub fn inc(n) = n + 1
test "map":
    m = {"one": inc(0)}
    assert m.get("one") == Some(1)`;
  assert.match(execute(source, "test"), /PASS/);
  assert.ok(WebAssembly.validate(emitWasm(source)));
  assert.match(emitHeader(source), /yavr_inc/);
});
