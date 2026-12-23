import test from "node:test";
import assert from "node:assert/strict";
import { execute, prepare } from "./docs/yavr.mjs";
import { emitWasm } from "./docs/wasm.mjs";
import { both, compiled } from "./runner-helpers.mjs";

test("named and short functions can be passed, returned and called", (t) =>
  both(
    t,
    `fn map<T, U>(items: List<T>, change: fn(T) -> U) -> List<U>:
    var out: List<U> = []
    for item in items:
        out = out.append(change(item))
    return out
fn adder(n: Int) -> fn(Int) -> Int = fn(x) = x + n
fn compose(f: fn(Int) -> Int, g: fn(Int) -> Int) -> fn(Int) -> Int = fn(x) = g(f(x))
fn double(n) = n * 2
fn twice(f, x) = f(f(x))
add = adder(10)
print map([1, 2], double), map([1, 2], fn(n) = str(n) + "!"), add(1), twice(add, 0)
print compose(double, add)(3)`
      .replace(
        "print compose(double, add)(3)",
        "both = compose(double, add)\nprint both(3), compose(add, double) == compose(add, double)",
      )
      .replace(", compose(add, double) == compose(add, double)", ""),
    "[2, 4] [1!, 2!] 11 20\n16\n",
  ));
test("a short function keeps the values from when it was created", (t) =>
  both(
    t,
    `limit = 1
above = fn(n) = n > limit
limit = 5
var xs: List<Int> = [1]
size = fn(n) = len(xs) + n
xs = xs.append(2)
print above(3), size(0), len(xs), limit`,
    "true 1 2 5\n",
  ));
test("functions cross modules and report faults in their own file", (t) => {
  const project = {
    source:
      "from tools import apply, half\nprint apply(half, 8)\nprint apply(fn(n) = 1 / n, 0)",
    modules: {
      "tools.yavr":
        "pub fn apply(f: fn(Int) -> Int, n: Int) -> Int = f(n)\npub fn half(n) = n / 2",
    },
  };
  assert.throws(() => execute(project), { code: "R001", line: 3 });
  assert.match(
    compiled(t, project, "main", [], 3),
    /main.yavr, line 3: Division by zero/,
  );
});
test("inspection spells function types as declared", () => {
  const { files } = prepare(
    'fn keep(f: fn(Int, Text) -> Bool, n: Int) -> Bool = f(n, "")',
  ).inspect();
  assert.equal(
    files[0].functions[0].parameters[0].type,
    "fn(Int, Text) -> Bool",
  );
});
for (const [name, source, message, code = "E102"] of [
  [
    "wrong function type",
    "fn f(g: fn(Int) -> Int) -> Int = g(1)\nprint f(fn(s: Text) = len(s))",
    /Expected fn\(Int\) -> Int, found fn\(Text\) -> Int/,
  ],
  [
    "wrong argument count",
    "f = fn(a: Int, b: Int) = a + b\nprint f(1)",
    /expects 2 arguments/,
  ],
  ["stored in a list", "print len([fn(x: Int) = x])", /cannot be stored/],
  [
    "stored in a record",
    "record R { f: fn(Int) -> Int }",
    /cannot store functions/,
  ],
  ["printed", "f = fn(x: Int) = x\nprint f", /Call the function/],
  ["compared", "f = fn(x: Int) = x\nprint f == f", /do not support equality/],
  [
    "generic by name",
    "fn id<T>(x: T) -> T = x\nfn f(g: fn(Int) -> Int) -> Int = g(1)\nprint f(id)",
    /Wrap the generic function/,
  ],
  [
    "printing function",
    "fn say(n):\n    print n\n    return n\nfn f(g: fn(Int) -> Int) -> Int = g(1)\nprint f(say)",
    /cannot be passed/,
    "E105",
  ],
  [
    "printing in a short function", "f = fn(x: Int) = print(x)", /needs a result/],
  [
    "early return in a short function",
    "fn g(t: Text) -> Result<Int, Text>:\n    f = fn(r: Result<Int, Text>) = r?\n    return Ok(1)",
    /cannot return early/,
  ],
  [
    "ambiguous parameter",
    "f = fn(x) = 1\nprint f == f",
    /Cannot infer the type of x/,
  ],
])
  test("function value: " + name, () =>
    assert.throws(() => prepare(source), { code, message }),
  );
test("portable exports reject function values", () =>
  assert.throws(
    () =>
      emitWasm(
        "pub fn f(n: Int) -> Int:\n    g = fn(x: Int) = x\n    return g(n)",
      ),
    { code: "E202" },
  ));

test("misspelled assignments are reported with a suggestion", () => {
  const warnings = (source) => prepare(source).warnings;
  const [w, ...rest] = warnings(
    "total = 0\nfor i in range(3):\n    totl = total + i\nprint total",
  );
  assert.deepEqual(rest, []);
  assert.deepEqual(
    [w.code, w.line, w.column, w.message],
    ["W001", 3, 5, "Unused variable totl. Did you mean total?"],
  );
  assert.equal(warnings("count = 0\ncount += 1").length, 1);
  assert.equal(warnings("x = 1\nf = fn(n: Int) = n + x\nprint f(1)").length, 0);
  assert.equal(warnings("_x = 1\nfor i in range(2):\n    print 1").length, 0);
});
