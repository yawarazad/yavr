import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execute } from "./docs/yavr.mjs";
const example = (n) => readFileSync("examples/" + n + ".yavr", "utf8");
test("greeting", () =>
  assert.equal(execute(example("hello")), "Hello, YAVR!\n"));
test("boundary", () =>
  assert.equal(
    execute(example("boundary"), "test"),
    "PASS 40 passes\nPASS 39 fails\n",
  ));
test("mutant", () =>
  assert.throws(
    () => execute(example("boundary").replace(">=", ">"), "test"),
    /FAIL 40 passes/,
  ));
test("sum", () =>
  assert.equal(execute(example("total"), "test"), "PASS sum\n"));
test("short circuit", () =>
  assert.equal(
    execute('test "skip" { assert true or 1 / 0 == 2 }', "test"),
    "PASS skip\n",
  ));
for (const [name, body, code] of [
  ["effect", 'print("denied")', "E105"],
  ["mutation", "let n = 1\nn = 2", "E103"],
  ["overflow", "let x = 9223372036854775807 + 1", "R001"],
  ["zero", "let n = 1 / 0", "R001"],
  ["recursion", "main()", "R002"],
  ["missing name", "unknown()", "E101"],
  ["condition", "if 1 {}", "E102"],
  ["syntax", "let x =", "E001"],
])
  test(name, () =>
    assert.throws(() => execute("fn main() -> Unit { " + body + " }"), {
      code,
    }),
  );
