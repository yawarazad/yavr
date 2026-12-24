import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execute, prepare } from "./docs/yavr.mjs";

const cli = process.env.YAVR_CLI
  ? [process.env.YAVR_CLI]
  : [process.execPath, "yavr"];
function found(source, modules) {
  try {
    prepare({ source, modules });
  } catch (e) {
    assert.ok(
      e.errors.some((x) => x.line === e.line && x.message === e.message),
    );
    return e.errors.map((x) => `${x.line}:${x.column} ${x.message}`);
  }
  return [];
}
const several = `record Item { name: Text, count: Int }
fn total(items):
    sum = 0
    for item in items:
        sum += item.cuont
    return sum
fn shout(text: Text) -> Text:
    return uper(text)
items = [Item(name: "a", count: 1)]
print total(items)
wrong = "a" + 1
print wrong
for x in missing:
    print x
    print 1 + true
if len(items) == "1":
    print nothing
print shout(3)
`;
for (const [name, source, expected] of [
  [
    "each mistake once, and nothing that only follows from one",
    several,
    [
      "5:21 Unknown field cuont on Item. Did you mean count?",
      "8:12 Unknown function uper. Did you mean upper?",
      "11:15 Expected Text, found Int",
      "13:10 Unknown name missing",
      "15:15 Expected Int, found Bool",
      "16:18 Expected Int, found Text",
      "17:11 Unknown name nothing",
      "18:13 Expected Text, found Int",
    ],
  ],
  [
    "syntax errors in separate statements",
    'fn f(a):\n    x = 3 +* 2\n    y = )\n    return a\nprint "abc\nif 1 == 1\n    print 1\nelse:\n    print 2\nprint f(1)\nz = [1, 2\n',
    [
      "2:12 Expected a name or value, found *",
      "3:9 Expected a name or value, found )",
      "5:7 Invalid text literal",
      "7:5 Start a block with a colon or an opening brace",
      "12:1 Expected ], found end of file",
    ],
  ],
  [
    "a function that prints is not blamed for a wrong name",
    "fn greet():\n    print nme\n    print 1\ngreet()\n",
    ["2:11 Unknown name nme"],
  ],
  [
    "an unknown type silences the calls that use it",
    "fn f(a: Thing) -> Int:\n    return a.size\nprint f(1) + 1\nprint f(2)\n",
    ["1:1 Unknown type Thing"],
  ],
  [
    "a missing return and a match",
    "fn f(a: Int) -> Int:\n    if a > 1:\n        return 1\nfn g(o: Option<Int>) -> Int:\n    match o {\n        Some(n) => { return n + nope }\n    }\nprint f(2) + g(None)\n",
    [
      "1:1 f must return Int on every path",
      "5:5 Missing case: None",
      "6:33 Unknown name nope",
    ],
  ],
  [
    "tests are checked too",
    'fn f(a: Int) = a\ntest "one":\n    assert f("x") == 1\ntest "two":\n    assert f(1)\n',
    ["3:14 Expected Int, found Text", "5:12 Expected Bool, found Int"],
  ],
])
  test(name, () => {
    const all = found(source);
    if (name.startsWith("syntax")) {
      // The end of the file has no position of its own.
      assert.deepEqual(all.slice(0, -1), expected.slice(0, -1));
      assert.match(all.at(-1), /Expected \], found end of file/);
    } else assert.deepEqual(all, expected);
  });

test("a correct program is checked once and one mistake reads as before", () => {
  assert.deepEqual(found("print 1\n"), []);
  assert.deepEqual(found("print a\n"), ["1:7 Unknown name a"]);
});
// Habits from other languages, and what YAVR answers.
for (const [source, message] of [
  ["def f(x):\n    return x", "Write fn, as in"],
  ["class A:\n    x = 1", "Write record, as in"],
  ["import math", "Built-in functions need no import"],
  ["if 1 == 1:\n    print 1\nelif 1 == 2:\n    print 2", "Write else if"],
  ["const x = 1", "Write name = value"],
  ["try:\n    print 1", "Functions that can fail return a Result"],
  ["x: Int = 5", "Write let x: Int = 5"],
  ["let mut x = 5", "Write var x = 5"],
  ["a, b = 1, 2", "Give each name its own line"],
  ["x = 1\nx++", "Write x += 1"],
  ["x = 1;", "Start a new line instead of writing ;"],
  ["if true && false:\n    print 1", "Write and"],
  ["if true || false:\n    print 1", "Write or"],
  ["if !true:\n    print 1", "Write not"],
  ["if 1 === 1:\n    print 1", "Write =="],
  ["print 2 ** 3", "Multiply instead"],
  ["for i in 1..5:\n    print i", "Write range(5)"],
  ["xs = [1, 2]\nprint xs[0:1]", "Write items.slice(1, 3)"],
  ["xs = [1]\nxs[0] = 2", "Write xs = xs.set(0, value)"],
  ["print [n for n in [1]]", "Write a for loop"],
  ['print "a" if true else "b"', "Write if as a line of its own"],
  ['print f"hi {1}"', "Join text with +"],
  ["xs = [1]\nprint xs[-1]", "Write items[len(items) - 1] for the last one"],
  ['print "tea"[0]', "Write text.slice(0, 1)"],
  ["print max(1, 2, 3)", "max expects two values or one list"],
  ['println("a")', "Unknown function println. Write print"],
  ['console.log("a")', "Unknown method log. Write print"],
  ["x = null", "Unknown name null. Write None"],
  ["print True", "Unknown name True. Write true"],
  ["total = 5\nprint totl", "Unknown name totl. Did you mean total?"],
  ['s = "a"\nprint s.upper()', "Unknown method upper. Write upper(text)"],
  ["xs = [1]\nprint xs.length()", "Unknown method length. Write len(items)"],
])
  test(`a hint for ${source.split("\n").at(-1).trim()}`, () => {
    const all = found(source + "\n");
    assert.ok(
      all.some((m) => m.includes(message)),
      all.join("\n"),
    );
  });

test("the code that the hints recommend works", () => {
  const output = execute({
    source: `record Point { x: Int, y: Int }
fn double(n) = n * 2
items = [3, 1, 2]
print double(4), items.get(0), items.get(9, 7), len(items)
print sort(items).get(len(items) - 1), sort(items).get(0)
print sort_by(items, fn(item) = item)
items = items.append(5)
items = items.set(0, 9)
print items
let fixed: Int = 5
var x = fixed
x += 1
print "Total " + str(4), x, round(2.5, 0), trunc(float(7))
for i in range(5):
    print i
match items.get(1) { Some(found) => { print found }, None => { print 0 } }
if not true or 1 == 2 and true:
    print "no"
else if x < 0:
    print "below"
print date_of(0).year, Point(x: 1, y: 2).x, trim(" a "), contains("abc", "b")
`,
  });
  const lines = output.split("\n");
  assert.equal(lines[0], "8 Some(3) 7 3");
  assert.equal(lines[1], "Some(3) Some(1)");
});

test("mistakes in several files name each file", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "yavr-mistakes-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const main = join(dir, "main.yavr"),
    tools = join(dir, "tools.yavr");
  writeFileSync(
    main,
    "from tools import double\nprint double(oops)\nprint gone\n",
  );
  writeFileSync(tools, "pub fn double(n: Int) -> Int = n * two\n");
  const check = (...more) =>
    spawnSync(cli[0], [...cli.slice(1), "check", main, ...more], {
      encoding: "utf8",
    });
  const plain = check();
  assert.equal(plain.status, 2);
  assert.deepEqual(plain.stderr.trim().split("\n").sort(), [
    main + ":2:14 E101 Unknown name oops",
    main + ":3:7 E101 Unknown name gone",
    tools + ":1:36 E101 Unknown name two",
  ]);
  const report = JSON.parse(check("--json").stderr);
  assert.equal(report.errors.length, 3);
  assert.ok(report.errors.some((e) => e.file === tools));
  writeFileSync(main, "print a\n".repeat(25));
  const long = check().stderr.trim().split("\n");
  assert.equal(long.length, 21);
  assert.equal(long.at(-1), "5 more");
  writeFileSync(main, "print a\n");
  assert.equal(JSON.parse(check("--json").stderr).errors, undefined);
});
