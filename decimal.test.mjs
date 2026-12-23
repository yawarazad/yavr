import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { both, compiled } from "./runner-helpers.mjs";
import test from "node:test";
import { compare, execute, prepare, regression } from "./docs/yavr.mjs";
import { emitC } from "./native.mjs";
import { emitHeader } from "./compiler.mjs";
import { emitWasm } from "./docs/wasm.mjs";

const prices = readFileSync("examples/prices.yavr", "utf8");
const max = "9223372036854.775807",
  min = "-9223372036854.775808";

test("price example runs, tests and infers Decimal separately from Int", (t) => {
  both(t, prices, "Service 1.01\nEach 5.53\n");
  assert.equal(
    execute(prices, "test"),
    "PASS half cents round away from zero\nPASS two guests\n",
  );
  const [, share] = prepare(prices).inspect().files[0].functions;
  assert.equal(share.result, "Decimal");
  assert.deepEqual(
    share.parameters.map((p) => p.type),
    ["Decimal", "Int"],
  );
  assert.throws(() => prepare(prices.replace("price * 0.10", "price * 1")), {
    code: "E102",
    line: 2,
    column: 27,
  });
});

test("decimal arithmetic, ordering and compound assignment leave integer division alone", (t) => {
  both(
    t,
    `print 0.1 + 0.2 == 0.3, 1 / 2, 1.0 / 2.0, decimal(3) - 0.1
print 0.1 < 0.2, 0.5 <= 0.5, -0.2 > -0.1, 1.2 >= 1.21, 1.01 != 1.010
price = 2.1
price += 1.0
price *= 2.0
price /= -2.0
price %= 2.0
print price, 3.1 % -2.0, 0.0 == -0.0`,
    "true 0 0.5 2.9\ntrue true false false false\n-1.1 1.1 true\n",
  );
});

test("rounding, formatting and canonical display suppress negative zero", (t) => {
  both(
    t,
    `print 1.000000, -0.0, round(-1.5, 0), round(1.5, 0), 0.000001 * 0.5, 0.000001 / -2.0
print str(0.000010), format_decimal(-0.000001, 2), format_decimal(1.5, 0), format_decimal(1.2, 6)
print 1.0 / 3.0, 2.0 / 3.0, 1.0 / 3.0 * 3.0, round(1.234999, 2)
for i in range(7):
    print format_decimal(-9.999995, i)`,
    "1.0 0.0 -2.0 2.0 0.000001 -0.000001\n0.00001 0.00 2 1.200000\n0.333333 0.666667 0.999999 1.23\n-10\n-10.0\n-10.00\n-10.000\n-10.0000\n-10.00000\n-9.999995\n",
  );
});

test("full-width intermediates preserve both endpoints and a one-millionth remainder", (t) => {
  both(
    t,
    `hi = ${max}
lo = ${min}
print hi * 1.0, lo / 1.0, lo + hi, lo % -0.000001
print hi / lo, hi * -1.0, format_decimal(lo, 6)
print parse_decimal(str(hi)), parse_decimal(str(lo)), decimal(-9223372036854)`,
    `${max} ${min} -0.000001 0.0\n-1.0 -${max} ${min}\nSome(${max}) Some(${min}) -9223372036854.0\n`,
  );
});

test("parse_decimal accepts signed, zero-padded input and rejects incomplete, excessive or out-of-range text", (t) => {
  const invalid = [
    "",
    " ",
    " 1",
    "1 ",
    "+",
    "-.5",
    "1.",
    "1.1.1",
    "2.0000000",
    "1e3",
    "１",
    "+-2",
    "1\n",
    "9223372036854.775808",
    "-9223372036854.775809",
    "9".repeat(500),
  ];
  both(
    t,
    `print parse_decimal("+000000000000000000002.01"), parse_decimal("-0"), parse_decimal("42")
for text in ${JSON.stringify(invalid)}:
    print parse_decimal(text)`,
    "Some(2.01) Some(0.0) Some(42.0)\n" + "None\n".repeat(invalid.length),
  );
});

test("decimals compose with records, inferred functions, options, lists, maps and sums", (t) => {
  both(
    t,
    `record Cost { price: Decimal }
fn total(xs) = sum(xs)
fn negative(x) = -x
fn cheaper(a, b) = a < b
p = Cost(price: 0.2)
m = {"tea": [p]}
print m.get("tea"), m == {"tea": [Cost(price: 0.20)]}, m == {"tea": [Cost(price: 0.21)]}
print total([p.price, 0.3]), negative(p.price), cheaper(0.1, 0.2)
let zero: Decimal = sum([])
print zero, sum([]), parse_decimal("1.1") == Some(1.1), Some(1.1) == Some(1.2)`,
    "Some([Cost(price: 0.2)]) true false\n0.5 -0.2 true\n0.0 0 true false\n",
  );
});

test("decimal functions respect shadowing, argument order and single evaluation", (t) => {
  both(
    t,
    `fn round(x) = x + 1
fn log(x):
    print x
    return x
fn places():
    print "places"
    return 2
print format_decimal(log(0.5), places()), round(1)`,
    "0.5\nplaces\n0.50 2\n",
  );
});

test("call, native entry, comparison and generated tests preserve decimal results", (t) => {
  const before = "fn fee(n) = decimal(n) / 100.0",
    after = before.replace("100.0", "10.0");
  assert.equal(String(prepare(before).invoke("fee", -5)), "-0.05");
  assert.equal(compiled(t, before, "fee", ["-5"]), "-0.05\n");
  assert.deepEqual(compare(before, before, "fee", -2, 2).changes, []);
  const [change] = compare(before, after, "fee", 0, 1).changes;
  assert.deepEqual(change, { input: 1, before: "0.01", after: "0.1" });
  assert.equal(
    execute(before + "\n" + regression("fee", change), "test"),
    "PASS fee at 1\n",
  );
});

test("signed products and quotients match independently rounded rational values", (t) => {
  // Work on positive magnitudes, adding half a denominator before truncation.
  const lines = [],
    expected = [];
  for (const a of [-1234567n, -5n, -1n, 0n, 1n, 5n, 1234567n]) {
    for (const b of [
      -3000000n,
      -2000000n,
      -500000n,
      -3n,
      3n,
      500000n,
      2000000n,
      3000000n,
    ]) {
      const x = a < 0n ? -a : a,
        y = b < 0n ? -b : b;
      const sign = a < 0n === b < 0n ? 1n : -1n;
      const literal = (n) =>
        (n < 0n ? "-" : "") +
        String(n < 0n ? -n : n)
          .padStart(7, "0")
          .replace(/(\d{6})$/, ".$1");
      lines.push(
        `print format_decimal(${literal(a)} * ${literal(b)}, 6), format_decimal(${literal(a)} / ${literal(b)}, 6)`,
      );
      expected.push(
        [
          literal(sign * ((x * y + 500000n) / 1000000n)),
          literal(sign * ((x * 1000000n + y / 2n) / y)),
        ].join(" "),
      );
    }
  }
  both(t, lines.join("\n"), expected.join("\n") + "\n");
});

test("literal limits and invalid type combinations fail before code generation", () => {
  for (const expr of [
    "9223372036854.775808",
    "-9223372036854.775809",
    "0.0000000",
    "0.1 + 1",
    "1 == 1.0",
    "1.0 < 1",
    "1 / 0.5",
    "decimal(0.1)",
    "round(5, 1)",
    "format_decimal(5.0, 1.0)",
    "sum([1.0, 1])",
    "sum([true])",
    "parse_decimal(1)",
  ]) {
    assert.throws(() => prepare("print " + expr), { code: "E102" }, expr);
  }
  assert.throws(() => prepare("for i in range(1.0):\n    print i"), {
    code: "E102",
  });
  for (const expr of ["00.1", ".1", "1.", "1e2"])
    assert.throws(() => prepare("print " + expr), { code: "E001" }, expr);
});

test("portable call graphs exclude decimals even in a boolean comparison", () => {
  for (const source of [
    "pub fn f(n: Int) = decimal(n)",
    `pub fn f(n: Int) = ${min} < 0.0`,
  ]) {
    for (const emit of [emitHeader, emitWasm])
      assert.throws(() => emit(source), { code: "E202" });
  }
  assert.doesNotMatch(emitC("print 1"), /__int128/);
});

for (const [expr, message = "Decimal overflow", code = "R001"] of [
  [max + " + 0.000001"],
  [min + " - 0.000001"],
  ["-(" + min + ")"],
  [max + " * " + max],
  [min + " / -1.0"],
  ["decimal(9223372036855)"],
  ["sum([" + max + ", 0.000001, -1.0])"],
  ["round(" + max + ", 0)"],
  ["format_decimal(" + min + ", 5)"],
  ["1.0 / 0.0", "Division by zero"],
  ["1.0 % 0.0", "Division by zero"],
  ["round(1.0, -1)", "Use 0 to 6 decimal places", "R003"],
  ["format_decimal(0.0, 4294967296)", "Use 0 to 6 decimal places", "R003"],
]) {
  test("checked decimal fault in both runners for " + expr, (t) => {
    const source = "# check location\nprint " + expr;
    assert.throws(() => execute(source), { code, line: 2, message });
    assert.match(
      compiled(t, source, "main", [], 3),
      new RegExp("line 2: " + message),
    );
  });
}
