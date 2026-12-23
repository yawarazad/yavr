import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { both, compiled, program } from "./runner-helpers.mjs";
import { compare, execute, prepare, regression } from "./docs/yavr.mjs";
import { emitC, emitHeader } from "./compiler.mjs";
import { emitWasm } from "./docs/wasm.mjs";

const measure = readFileSync("examples/measure.yavr", "utf8");

test("the panel diagonal runs, tests and exposes inferred Float signatures", (t) => {
  both(t, measure, "Diagonal 1.442 m\n");
  assert.equal(
    execute(measure, "test"),
    "PASS three by four\nPASS round the measurement for display\n",
  );
  const [fn] = prepare(measure).inspect().files[0].functions;
  assert.deepEqual(
    fn.parameters.map((p) => p.type),
    ["Float", "Float"],
  );
  assert.equal(fn.result, "Float");
  assert.throws(() => prepare(measure.replace("width = 1.2f", "width = 1.2")), {
    code: "E102",
    line: 6,
    column: 41,
  });
});

test("Float suffixes, exponents and mixed expressions preserve Int and Decimal", (t) => {
  both(
    t,
    `print 1 / 2, 1.0 / 2.0, 1f / 2f, 1e-3f, 1.2E+4f
print 0.1 + 0.2 == 0.3, 0.1f + 0.2f == 0.3f, 0.1f + 0.2f
print 0.1f < 0.2f, -0.5f >= -0.5f, 0f > 0f, -0f == 0f, 3f != 2f
x = 1.5f
x += 0.25f
x *= -4f
x /= 2f
x %= 2f
print x, 3.5f % -2f, sqrt(2f), 1.123456789f`,
    "0 0.5 0.5 0.001 12000\ntrue false 0.30000000000000004\ntrue true false true true\n-1.5 1.5 1.4142135623730951 1.123456789\n",
  );
});

test("integer and decimal conversions round once and truncation checks signed boundaries", (t) => {
  both(
    t,
    `fn convert(n) = float(n)
fn scaled(x: Decimal) = float(x) * 2f
print convert(9007199254740993), float(9007199254740995), float(9007199254.740993)
print scaled(0.25), float(-9223372036854.775808), trunc(-1.99f), trunc(1.99f)
print trunc(-9223372036854775808f), trunc(9223372036854774784f)
print sqrt(float(81)), parse_float(str(1.0f / 7f)) == Some(1f / 7f)`,
    "9007199254740992 9007199254740996 9007199254.740993\n0.5 -9223372036854.775 -1 1\n-9223372036854775808 9223372036854774784\n9 true\n",
  );
});

test("separate binary operations round before cancellation, including underflow", (t) => {
  both(
    t,
    `fn residual(a: Float, b: Float) = a * b - 1f
print residual(1.0000000000000002f, 0.9999999999999999f)
print 5e-324f, 5e-324f / 2f, -1e-400f, 1e-300f * 1e-300f, -0f % 1f
print 1.7976931348623157e308f, 1e21f, 1e20f, 1e-6f, 1e-7f
print sum([1e16f, 1f, -1e16f]), sum([1e16f, -1e16f, 1f])`,
    "0\n5e-324 0 0 0 0\n1.7976931348623157e+308 1e+21 100000000000000000000 0.000001 1e-7\n0 1\n",
  );
});

test("fixed display rounds the actual binary fraction to nearest with even ties", (t) => {
  both(
    t,
    `print format_float(2.5f, 0), format_float(3.5f, 0), format_float(-2.5f, 0)
print format_float(0.125f, 2), format_float(0.375f, 2), format_float(-0.375f, 2)
print format_float(-0.00001f, 2), format_float(2.675f, 2), format_decimal(2.675, 2)
print format_float(1e25f, 2), format_float(0.1f, 17), format_float(5e-324f, 3)
print len(format_float(1.7976931348623157e308f, 17))`,
    "2 4 -2\n0.12 0.38 -0.38\n0.00 2.67 2.68\n10000000000000000905969664.00 0.10000000000000001 0.000\n327\n",
  );
});

test("parse_float handles scientific text and rejects invalid or nonfinite input", (t) => {
  const invalid = [
    "",
    " ",
    "1 ",
    " 1",
    ".",
    "-.1",
    "1.",
    "1.2.3",
    "NaN",
    "-Infinity",
    "inf",
    "0x10",
    "1_000",
    "1f",
    "1e",
    "1e--2",
    "1e+400",
    "１",
    "1\n",
  ];
  both(
    t,
    `print parse_float("+001.2e+3"), parse_float("-3E-2"), parse_float("1e-5000"), parse_float("-0")
for item in ${JSON.stringify(invalid)}:
    print parse_float(item)`,
    "Some(1200) Some(-0.03) Some(0) Some(0)\n" +
      "None\n".repeat(invalid.length),
  );
});

test("shortest text round trips across every binary exponent and varied significands", (t) => {
  const source = `for text in lines():
    match parse_float(text) {
        Some(value) => { print str(value) },
        None => { print "invalid" }
    }`;
  const binary = program(t, source);
  const samples = [];
  for (let e = -1074; e <= 1023; e++) {
    const x = 2 ** e;
    samples.push(x, -x * (1 + (((e + 1074) * 7919) % 65536) / 65536));
  }
  for (let i = 0; i < samples.length; i += 500) {
    const input = samples.slice(i, i + 500).join("\n") + "\n";
    assert.equal(execute({ source, input }), input);
    assert.equal(
      execFileSync(binary, { encoding: "utf8", input, timeout: 5000 }),
      input,
    );
  }
});

test("Float values work in lists, sums, maps, records, match and options", (t) => {
  both(
    t,
    `record Reading { value: Float }
fn total(xs) = sum(xs)
let zero: Float = sum([])
m = {"sample": [Reading(value: 0.25f)]}
print zero, total([0.25f, 1.5f]), m.get("sample")
print m == {"sample": [Reading(value: 0.25f)]}, m == {"sample": [Reading(value: 0.5f)]}
match parse_float("0.5") {
    Some(value) => { print value + 1f },
    None => { print "missing" }
}`,
    "0 1.75 Some([Reading(value: 0.25)])\ntrue false\n1.5\n",
  );
});

test("Float built-ins preserve user definitions, evaluation order and short circuits", (t) => {
  both(
    t,
    `fn sqrt(n) = n + 1
fn log(x):
    print x
    return x
fn places():
    print "places"
    return 2
print format_float(log(0.5f), places()), sqrt(2)
print false and (1f / 0f > 0f), true or (1e300f * 1e300f == 1f)`,
    "0.5\nplaces\n0.50 3\nfalse true\n",
  );
});

test("calls, native entry and generated regression tests retain the Float suffix", (t) => {
  const before = "fn convert(n) = float(n) * 1e-7f",
    after = "fn convert(n) = float(n)";
  assert.equal(prepare(before).invoke("convert", 1), 1e-7);
  assert.equal(compiled(t, before, "convert", ["1"]), "1e-7\n");
  const [change] = compare(before, after, "convert", 0, 1).changes;
  assert.deepEqual(change, { input: 1, before: "1e-7f", after: "1f" });
  for (const [side, src] of [
    ["before", before],
    ["after", after],
  ])
    assert.equal(
      execute(src + "\n" + regression("convert", change, side), "test"),
      "PASS convert at 1\n",
    );
});

test("Float literals and operands are checked before execution", () => {
  for (const expr of [
    "1e309f",
    "1.f",
    "1f + 1",
    "1.0 / 2f",
    "1.0 == 1f",
    "1 < 1f",
    "sqrt(1)",
    "float(1f)",
    "float(true)",
    "format_float(2.0, 2)",
    "trunc(1.0)",
    "parse_float(0f)",
    "sum([1f, 2])",
    "round(1.5f, 1)",
  ])
    assert.throws(() => prepare("print " + expr), { code: "E102" }, expr);
  for (const expr of ["01f", "1e2", "1e+f", ".1f"])
    assert.throws(() => prepare("print " + expr), { code: "E001" }, expr);
});

test("portable exports and their private computations remain integer and boolean only", () => {
  for (const source of [
    "pub fn f(n: Int) = float(n)",
    "pub fn f(n: Int) = 1f < 2f",
    "pub fn f(n: Int) = trunc(2.5f)",
  ])
    for (const emit of [emitWasm, emitHeader, (s) => emitC(s, "main", true)])
      assert.throws(() => emit(source), { code: "E202" });
  assert.doesNotMatch(emitC("print 1.0"), /fp_write/);
});

for (const [expr, message = "Float overflow", code = "R001"] of [
  ["1e308f * 2f"],
  ["1e308f / 0.1f"],
  ["sum([1e308f, 1e308f, -1e308f])"],
  ["1f / -0f", "Division by zero"],
  ["0f % 0f", "Division by zero"],
  ["sqrt(-1f)", "Square root of a negative number"],
  ["trunc(9223372036854775808f)", "Integer overflow"],
  ["trunc(-1e20f)", "Integer overflow"],
  ["format_float(1f, -1)", "Use 0 to 17 fractional digits", "R003"],
  ["format_float(1f, 4294967296)", "Use 0 to 17 fractional digits", "R003"],
]) {
  test("checked Float fault in both runners for " + expr, (t) => {
    const source = "# check location\nprint " + expr;
    assert.throws(() => execute(source), { code, line: 2, message });
    assert.match(
      compiled(t, source, "main", [], 3),
      new RegExp("line 2: " + message),
    );
  });
}
