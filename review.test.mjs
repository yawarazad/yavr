import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { compare, execute, prepare, regression } from "./docs/yavr.mjs";
import { build, emitC } from "./native.mjs";
const read = (name) => readFileSync(name, "utf8");
const before = read("examples/review/before.yavr");
const after = read("examples/review/after.yavr");
test("exact changed input and a regression test for each choice", () => {
  const result = compare(before, after, "pages", 1, 30);
  assert.equal(result.checked, 30);
  assert.deepEqual(result.changes, [
    { input: 10, before: "1", after: "2" },
    { input: 20, before: "2", after: "3" },
    { input: 30, before: "3", after: "4" },
  ]);
  for (const side of ["before", "after"]) {
    const t = regression("pages", result.changes[0], side);
    const [pass, fail] = side === "after" ? [after, before] : [before, after];
    assert.match(execute(pass + t, "test"), /^PASS/);
    assert.throws(() => execute(fail + t, "test"), { code: "T001" });
  }
});
test("empty difference is scoped to the selected range", () => {
  assert.deepEqual(compare(before, after, "pages", 11, 19).changes, []);
});
test("comparison limits and effect boundaries", () => {
  assert.throws(
    () => compare(before, after, "pages", 1, 1002),
    /range|integers/,
  );
  assert.throws(() => compare(before, after, "pages", 20, 10), /integers/);
  assert.throws(
    () =>
      compare(
        before,
        before.replace(
          "fn pages(items)",
          "fn pages(items) uses {ConsoleWrite}",
        ),
        "pages",
        0,
        4,
      ),
    { code: "E102" },
  );
});
test("large integers remain exact in JSON", () => {
  const f = "fn f(n: Int) -> Int { return 9223372036854775807 }";
  assert.match(
    JSON.stringify(compare(f, f.replace("5807", "5806"), "f", 1, 1)),
    /9223372036854775807/,
  );
});
test("a fault never becomes a false equivalence", () => {
  assert.throws(
    () =>
      compare(
        "fn f(n: Int) -> Int { return 1 / n }",
        "fn f(n: Int) -> Int { return 2 / n }",
        "f",
        0,
        5,
      ),
    { code: "R001" },
  );
});
for (const [label, source, code] of [
  [
    "check an uncalled branch",
    'fn f() -> Unit { if false { print("no") } }',
    "E105",
  ],
  ["wrong return", 'fn f() -> Int { return "hi" }', "E102"],
  ["missing path", "fn f(b: Bool) -> Int { if b { return 2 } }", "E106"],
  ["undefined callee", "fn f() -> Unit { missing() }", "E101"],
  ["mixed list", "fn f() -> Unit { let a = [4, true] }", "E102"],
  ["duplicate parameter", "fn f(a: Int, a: Int) -> Unit {}", "E101"],
  ["immutable assignment", "fn f(a: Int) -> Unit { a = 3 }", "E103"],
  ["extra comparison", "fn f() -> Bool { return 1 < 3 < 5 }", "E001"],
  ["invalid main", "fn main(x: Int) -> Unit {}", "E102"],
])
  test(label, () => assert.throws(() => execute(source, "check"), { code }));
test("CLI entry requires one integer, even when lists work internally", () =>
  assert.throws(() => emitC(read("examples/total.yavr"), "total"), {
    code: "E201",
  }));
test("native and interpreter agree on scalar calls, ranges and recursive math", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "yavr-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let i = 0;
  function compile(source, entry) {
    const dest = join(dir, "demo" + i++);
    build(source, entry, dest);
    return (...args) => spawnSync(dest, args.map(String), { encoding: "utf8" });
  }
  const source = read("bench/work.yavr");
  const work = compile(source, "work");
  for (const n of [0, 1, 10, 12, 40, 51, 75, 110])
    assert.equal(work(n).stdout, prepare(source).invoke("work", n) + "\n");
  assert.equal(work(1000000).stdout, "95749328\n");
  for (const [n, answer] of [
    [10, "1"],
    [11, "2"],
  ])
    assert.equal(compile(before, "pages")(n).stdout, answer + "\n");
  const hello = read("examples/hello.yavr").replace(
    "Hello, world!",
    "こんにちは！",
  );
  assert.equal(compile(hello, "main")().stdout, execute(hello));
  const quotient = compile(
    "fn q(n: Int) -> Int { return -9223372036854775808 / n }",
    "q",
  );
  assert.equal(quotient(-1).status, 3);
  assert.equal(quotient(0).status, 3);
  assert.equal(quotient(1).stdout, "-9223372036854775808\n");
  const skip = compile(
    "fn valid(n: Int) -> Bool { return n == 0 or 4 / n > 0 }",
    "valid",
  );
  assert.equal(skip(0).stdout, "true\n");
});
