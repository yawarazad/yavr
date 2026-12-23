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

const receipt = readFileSync("examples/receipt.yavr", "utf8");
const item = "record Item { name: Text, price: Int }\n";

function compiled(t, source, args = []) {
  const directory = mkdtempSync(join(tmpdir(), "yavr-record-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const bin = join(directory, "program");
  build(source, "main", bin);
  const result = spawnSync(bin, args, { encoding: "utf8", timeout: 5000 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test("receipt infers a nominal parameter from a list and tests it", () => {
  assert.equal(execute(receipt), "Tea 50\nToast 30\nTotal 80\n");
  assert.equal(execute(receipt, "test"), "PASS two teas\n");
  assert.match(execute(receipt, "inspect"), /fn subtotal\(item: Item\) -> Int/);
});

test("constructor arguments evaluate once in written order, display uses declaration order", (t) => {
  const source = `record Pair { left: Int, right: Int }
fn log(n):
    print n
    return n
fn pair() = Pair(right: log(2), left: log(1))
p = pair()
print p, p == Pair(left: 1, right: 2)
print (pair()).left, -p.right
old = p
p = Pair(left: 0, right: 4)
print old.left, p.left`;
  const expected = "2\n1\nPair(left: 1, right: 2) true\n2\n1\n1 -2\n1 0\n";
  assert.equal(execute(source), expected);
  assert.equal(compiled(t, source), expected);
});

test("fields provide context for options, results and empty lists", (t) => {
  const source = `record Basket { items: List<Item>, label: Option<Text>, status: Result<Int,Text> }
record Item { name: Text, price: Int }
fn empty() = Basket(label: None, items: [], status: Ok(0))
tea = Item(name: "चाय ☕", price: 25)
full = Basket(items: [tea], label: Some("A"), status: Err("closed"))
print empty()
print full.items.get(0), full.items.get(-1)
print [empty(), full] == [empty(), full], empty() != full
print Some(tea) == full.items.get(0)
match full.items.get(0) {
    Some(product) => { print product.name, product.price },
    None => { print "missing" }
}`;
  const expected =
    "Basket(items: [], label: None, status: Ok(0))\n" +
    "Some(Item(name: चाय ☕, price: 25)) None\ntrue true\ntrue\nचाय ☕ 25\n";
  assert.equal(execute(source), expected);
  assert.equal(compiled(t, source), expected);
});

test("chains and forward calls infer field and constructor parameter types", (t) => {
  const source = `record Point { x: Int }
record Box { origin: Point }
fn read(b) = extract(b).x
fn extract(b) = b.origin
fn pack(n) = Box(origin: Point(x: n))
print read(pack(12)), pack(3).origin.x
print (pack(5)).origin.x`;
  const info = execute(source, "inspect");
  assert.match(info, /fn read\(b: Box\) -> Int/);
  assert.match(info, /fn extract\(b: Box\) -> Point/);
  assert.match(info, /fn pack\(n: Int\) -> Box/);
  assert.equal(execute(source), "12 3\n5\n");
  assert.equal(compiled(t, source), "12 3\n5\n");
});

const project = {
  source: `from shop import Item as Product, Color as Hue, choose
record Order { item: Product }
let book: Product = Product(color: Hue.Red, name: "Book")
print Order(item: book).item.color, choose(book).name
test "alias":
    assert bookName(Product(name: "Pen", color: Hue.Blue)) == "Pen"
fn bookName(p: Product) = p.name`,
  modules: {
    "shop.yavr": `pub record Item { name: Text, color: Color }
pub enum Color { Red, Blue }
pub fn choose(product: Item) = product
test "stock":
    assert Item(name: "Cup", color: Color.Blue).color == Color.Blue`,
  },
};

test("aliases preserve the declaring type, enum cases and module tests", (t) => {
  assert.equal(
    execute(project, "test"),
    "PASS alias\nPASS shop.yavr / stock\n",
  );
  assert.equal(execute(project), "Color.Red Book\n");
  assert.equal(compiled(t, project), "Color.Red Book\n");
  assert.throws(
    () =>
      execute({
        ...project,
        modules: {
          "shop.yavr": project.modules["shop.yavr"].replace(
            "pub record",
            "record",
          ),
        },
      }),
    { code: "E107", file: "main.yavr", line: 1 },
  );
});

test("inspection includes field source positions and qualified types without executing code", () => {
  const badRun = { ...project, source: project.source + "\nprint 1 / 0" };
  const [root, shop] = prepare(badRun).inspect().files;
  assert.deepEqual(shop.records, [
    {
      name: "Item",
      line: 1,
      column: 1,
      public: true,
      fields: [
        { name: "name", type: "Text", line: 1, column: 19 },
        { name: "color", type: "shop.Color", line: 1, column: 31 },
      ],
    },
  ]);
  assert.equal(root.records[0].fields[0].type, "shop.Item");
  assert.equal(root.records[0].public, false);
  assert.match(
    execute(badRun, "inspect"),
    /pub record Item { name: Text, color: shop.Color }/,
  );
  assert.throws(() => execute(badRun), { code: "R001" });
});

test("records with identical spellings from separate files stay distinct", () => {
  const source = `from a import Point as First
from b import Point as Second
print First(x: 2) == Second(x: 2)`;
  const point = "pub record Point { x: Int }";
  assert.throws(
    () => prepare({ source, modules: { "a.yavr": point, "b.yavr": point } }),
    { code: "E102", line: 3 },
  );
});

test("field names are ordinary identifiers, independent of host properties", (t) => {
  const source = `record Data { get: Text, __proto__: Bool, constructor: Int, tag: Text }
d = Data(tag: "red", get: "ok", __proto__: true, constructor: 3)
print d.get, d.__proto__, d.constructor, d.tag`;
  assert.equal(execute(source), "ok true 3 red\n");
  assert.equal(compiled(t, source), "ok true 3 red\n");
});

test("record remains a contextual declaration keyword", () => {
  assert.equal(execute("record = 42\nprint record"), "42\n");
  assert.equal(execute("fn record(x) = x + 1\nprint record(1)"), "2\n");
  assert.equal(execute(item, "check"), "OK\n");
});

for (const [label, body, code, column, message] of [
  [
    "unknown initializer",
    'p = Item(name: "Tea", prcie: 1)',
    "E102",
    23,
    /prcie.*Item/,
  ],
  ["missing field", 'p = Item(name: "Tea")', "E102", 5, /Missing field price/],
  [
    "wrong type",
    'p = Item(name: "Tea", price: false)',
    "E102",
    30,
    /Int.*Item.price.*Bool/,
  ],
  [
    "duplicate initializer",
    'p = Item(name: "Tea", name: 3)',
    "E101",
    23,
    /Duplicate field name/,
  ],
  [
    "unknown read",
    'print Item(name: "T", price: 1).cost',
    "E102",
    33,
    /cost.*Item/,
  ],
  [
    "scalar read",
    'print Item(name: "T", price: 1).price.bad',
    "E102",
    39,
    /needs a record/,
  ],
  [
    "unknown inferred read",
    "fn quantity(item: Item) = item.count",
    "E102",
    32,
    /count.*Item/,
  ],
  [
    "unknown field type",
    "record Bag { item: Wrong }",
    "E102",
    20,
    /Unknown type/,
  ],
  ["no Unit storage", "record Bag { item: List<Unit> }", "E102", 20, /Unit/],
  [
    "recursive option",
    "record Node { next: Option<Node> }",
    "E102",
    21,
    /Recursive/,
  ],
  [
    "duplicate declaration field",
    "record Foo { a: Int, a: Bool }",
    "E101",
    22,
    /Duplicate field/,
  ],
  ["unknown constructor", "print Unknown(x: 3)", "E102", 7, /Unknown record/],
  ["empty record", "record Empty {}", "E102", 1, /at least one field/],
  ["positional construction", 'print Item("Tea", 1)', "E102", 7, /by name/],
  ["empty construction", "print Item()", "E102", 7, /by name/],
  ["duplicate type", "enum Item { Tea }", "E101", 1, /Duplicate/],
  ["no guessing by name", "fn read(x) = x.price", "E102", 1, /Cannot infer/],
]) {
  test("diagnostic for " + label, () => {
    const project = { source: item + body, file: "cart.yavr" };
    assert.throws(() => prepare(project), {
      code,
      line: 2,
      column,
      file: "cart.yavr",
      message,
    });
  });
}

test("a field cannot be reassigned, even on a mutable binding", () => {
  for (const op of ["=", "+=", "-="])
    assert.throws(
      () =>
        prepare(item + 'p = Item(name: "T", price: 1)\np.price ' + op + " 2"),
      { code: "E103", line: 3, column: 3 },
    );
});

test("module errors identify the field in the file with the mistake", () => {
  const shop = project.modules["shop.yavr"].replace(
    "= product",
    "= product.unknown",
  );
  assert.throws(() => prepare({ ...project, modules: { "shop.yavr": shop } }), {
    file: "shop.yavr",
    code: "E102",
    line: 3,
    column: 40,
  });
});

test("mutually recursive and excessively expanded record graphs fail before C generation", () => {
  assert.throws(() => emitC("record A { b: B }\nrecord B { a: Option<A> }"), {
    code: "E102",
    line: 2,
    message: /Recursive/,
  });
  const repeated = Array.from({ length: 10 }, (_, i) =>
    i === 0
      ? "record T0 { n: Int }"
      : "record T" + i + " { a: T" + (i - 1) + ", b: T" + (i - 1) + " }",
  );
  assert.throws(() => prepare(repeated.join("\n")), {
    code: "E102",
    message: /256/,
  });
});

test("record fields propagate console effects into callers and tests", () => {
  const source = `record Cell { value: Int }
fn log(x):
    print x
    return x
fn pack() = Cell(value: log(1))
test "pure":
    assert pack().value == 1`;
  assert.throws(() => prepare(source), { code: "E105", line: 7 });
});

test("record values stay out of all scalar targets, including immediate projections", () => {
  const point = "record Point { x: Int }\n";
  for (const code of [
    "pub fn f(p: Point) = p.x",
    "pub fn f(n) = Point(x: n)",
    "pub fn f(n) = Point(x: n).x",
  ]) {
    for (const emit of [
      emitWasm,
      emitHeader,
      (src) => emitC(src, "main", true),
    ])
      assert.throws(() => emit(point + code), { code: "E202", line: 2 });
  }
  const scalar =
    point +
    `pub fn inc(n) = n + 1
test "can use a record in a test":
    assert inc(Point(x: 3).x) == 4`;
  assert.match(execute(scalar, "test"), /PASS/);
  assert.ok(WebAssembly.validate(emitWasm(scalar)));
  assert.match(emitHeader(scalar), /yavr_inc/);
});

test("two million by-value native record updates fit the default arena", (t) => {
  const source = readFileSync("bench/records/record/main.yavr", "utf8");
  const scalar = readFileSync("bench/records/scalar/main.yavr", "utf8");
  for (const program of [source, scalar]) {
    assert.equal(execute({ source: program, args: ["100"] }), "100 4950\n");
    assert.equal(compiled(t, program, ["2000000"]), "2000000 1999999000000\n");
  }
  const body = emitC(source).match(
    /static int64_t f0\(void\) \{([\s\S]+?)\n#ifdef _WIN32/,
  );
  assert.ok(body);
  assert.doesNotMatch(body[1], /allocate\(/);
});

test("check --json reports the actual source field, on stderr", () => {
  const result = spawnSync(process.execPath, ["yavr", "check", "-", "--json"], {
    input: item + 'print Item(name: "T", price: 1).cost',
    encoding: "utf8",
  });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  const error = JSON.parse(result.stderr);
  assert.equal(error.code, "E102");
  assert.equal(error.line, 2);
  assert.equal(error.column, 33);
});
test("copying a record changes only the fields that are named", (t) => {
  const source = `record Inner { n: Int, tag: Text }
record Outer { inner: Inner, items: List<Int>, open: Bool }
fn close(o: Outer) = Outer(o, open: false, items: o.items.append(o.inner.n))
fn deeper(o) = Inner(o.inner, n: o.inner.n + 1)
a = Outer(inner: Inner(n: 1, tag: "é"), items: [5], open: true)
b = close(a)
print a
print b
print Outer(b, inner: deeper(b)), Inner(b.inner, n: 9, tag: "z")
response = HttpResponse(status: 200, type: "text/plain", body: "hi")
print HttpResponse(response, status: 404).body
`;
  const expected = `Outer(inner: Inner(n: 1, tag: é), items: [5], open: true)
Outer(inner: Inner(n: 1, tag: é), items: [5, 1], open: false)
Outer(inner: Inner(n: 2, tag: é), items: [5, 1], open: false) Inner(n: 9, tag: z)
hi
`;
  assert.equal(execute(source), expected);
  assert.equal(compiled(t, source), expected);
  const start =
    "record A { x: Int, y: Int }\nrecord B { x: Int, y: Int }\na = A(x: 1, y: 2)\n";
  for (const [line, message] of [
    ["print B(a, x: 1)", /Expected B, found A/],
    ["print A(a, z: 1)", /Unknown field z/],
    ["print A(a, x: 1, x: 2)", /field x/],
    ["print A(b, x: 1)", /Unknown name b/],
    ["print A(A(x: 1, y: 2), x: 1)", /copy a record first/],
    ["print A(a)", /by name/],
  ])
    assert.throws(() => execute(start + line), { message, line: 4 }, line);
});
