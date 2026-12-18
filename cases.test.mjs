import { test } from "node:test";
import assert from "node:assert/strict";
import { execute, prepare, compare } from "./docs/yavr.mjs";
import { build, emitC } from "./native.mjs";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
const compass = readFileSync("examples/compass.yavr", "utf8");
const option = readFileSync("examples/option.yavr", "utf8");
test("cardinal directions handle unknown headings", () => {
  assert.equal(execute(compass), "E\n");
  assert.equal(execute(compass, "test"), "PASS compass\n");
  assert.deepEqual(
    compare(
      compass,
      compass.replace('return "E"', 'return "east"'),
      "describe",
      -1,
      101,
    ).changes,
    [{ input: 90, before: '"E"', after: '"east"' }],
  );
});
test("report new enum cases at the match that needs editing", () => {
  assert.throws(
    () =>
      execute(
        compass.replace("South, West", "South, West, Northeast"),
        "check",
      ),
    { code: "E104", message: /Direction.Northeast/ },
  );
});
test("get returns a typed option for missing and negative positions", () => {
  assert.equal(execute(option), "apple\nEmpty\n");
  assert.doesNotThrow(() => emitC(option));
  const extra =
    'test "indices" {\n let xs = [7,11]\n assert xs.get(-1) == None\n assert xs.get(1) == Some(11)\n assert None == xs.get(2)\n}';
  assert.match(execute(extra, "test"), /PASS/);
});
test("nested types, lists and structural equality", () => {
  assert.match(
    execute(
      'test "nested" {\n let xs = [None, Some([1])]\n assert xs == [None, Some([1])]\n assert xs != [Some([2]), None]\n}',
      "test",
    ),
    /PASS/,
  );
});
test("unwrapping with a non-returning arm updates the outer scope exactly once", () => {
  const program =
    "fn f(n: Int) -> Int {\n var out = 0\n match Some(n) { Some(v) => { out = v + 1 }, None => { out = 4 } }\n return out\n}";
  assert.equal(prepare(program).invoke("f", 2), 3n);
});
const nested = `enum Failure { Negative, Missing }
fn load(n: Int) -> Result<Option<Int>, Failure> {
 if n < 0 { return Err(Failure.Negative) }
 if n == 0 { return Ok(None) }
 return Ok(Some(n))
}
fn describe(n: Int) -> Text {
 let v = load(n)
 if v == Err(Failure.Negative) { return "negative" }
 match v {
  Ok(item) => {
   match item {
    Some(x) => { return "present" },
    None => { return "zero" }
   }
  },
  Err(reason) => { return "unexpected" }
 }
}`;
for (const [name, source, code] of [
  ["annotation required", "fn f() -> Unit { let a = Ok(2) }", "E102"],
  ["option payload", "fn f() -> Option<Int> { return Some(false) }", "E102"],
  ["result payload", "fn f() -> Result<Int,Text> { return Err(42) }", "E102"],
  [
    "missing branch",
    "fn f(x: Option<Int>) -> Int { match x { Some(v) => {return v} } }",
    "E104",
  ],
  [
    "duplicate branch",
    "fn f(x: Option<Int>) -> Unit { match x { None => {}, None => {}, Some(n) => {} } }",
    "E104",
  ],
  [
    "partial return",
    "fn f(x: Option<Int>) -> Int { match x { None => {}, Some(n) => {return n} } }",
    "E106",
  ],
  [
    "wrong enum",
    "enum A { X } enum B { X } fn f() -> A { return B.X }",
    "E102",
  ],
  ["unknown enum", "fn f() -> Unknown {return 0}", "E102"],
  ["bad variant", "enum A { X } fn f() -> A {return A.Y}", "E104"],
  [
    "shadowing",
    "fn f(x: Option<Int>) -> Unit { match x { None => {}, Some(x) => {} } }",
    "E101",
  ],
  ["empty enum", "enum A {}", "E104"],
  ["bad index", "fn f(xs: List<Text>) -> Unit {let a = xs.get(true)}", "E102"],
  ["unused result", "fn f() -> Unit { load(1) }" + nested, "E102"],
  [
    "effects in an arm",
    'fn f() -> Unit {match Some(2) {Some(x)=>{},None=>{print("no")}}}',
    "E105",
  ],
])
  test(name, () => assert.throws(() => execute(source, "check"), { code }));
test("compiled matches agree with the interpreter", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "match-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [i, source] of [nested, compass].entries()) {
    const bin = join(dir, String(i));
    build(source, "describe", bin);
    for (const n of [-42, -1, 0, 1, 45, 90, 180, 270]) {
      const run = spawnSync(bin, [String(n)], { encoding: "utf8" });
      assert.equal(run.status, 0);
      assert.equal(run.stdout, prepare(source).invoke("describe", n) + "\n");
    }
  }
});
