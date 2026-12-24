import test from "node:test";
import assert from "node:assert/strict";
import { execute, prepare } from "./docs/yavr.mjs";
import { format } from "./docs/format.mjs";
import { both, compiled } from "./runner-helpers.mjs";

test("square brackets read lists and maps at any depth", (t) =>
  both(
    t,
    `record Item { name: Text, tags: List<Text> }
fn at(items, i) = items[i]
fn price(prices: Map<Text, Decimal>, name) = prices[name]
xs = [3, 9, 4]
grid = [[1, 2], [3, 4]]
item = Item(name: "Tea", tags: ["hot", "green"])
print xs[0], xs[len(xs) - 1], grid[1][0], item.tags[1], [7, 8][1]
print at(xs, 1) + 1, price({"tea": 1.5}, "tea"), {"a": [5]}["a"][0]
print [1, 2], split("b a", " ")[0] + "!"
var ys = [1, 2]
ys = ys.append(ys[0])
ys = ys.set(0, ys[1])
print ys
for x in [1, 2]:
    print -xs[x]`,
    `3 4 3 green 8
10 1.5 5
[1, 2] b!
[2, 2, 1]
-9
-4
`,
  ));
test("max, min and abs keep the type of their values", (t) =>
  both(
    t,
    `fn best(items) = max(items)
fn gap(a, b) = abs(a - b)
print max(2, 7), min(2, 7), max([3, 9, 4]), min([3, 9, 4]), abs(-5), abs(5)
print max("a", "b"), min(["pear", "apple", "\u00e9"]), max("\uffee", "\u{1f600}")
print max(1.5, 2.25), min([2f, -1f]), abs(-2.5), abs(-2f), abs(0f)
print best([1, 5]), gap(3, 10), max([4]) * 2`,
    `7 2 9 3 5 5
b apple \u{1f600}
2.25 -1 2.5 2 0
5 7 8
`,
  ));
test("both arguments run once, in order", (t) =>
  both(
    t,
    `fn say(n):
    print "say", n
    return n
print max(say(1), say(2))
print [5, 6][say(1)]`,
    `say 1
say 2
2
say 1
6
`,
  ));
for (const [name, source, code, message] of [
  [
    "an index past the end",
    "xs = [1]\nprint xs[1]",
    "R003",
    "Index out of range",
  ],
  ["an index below zero", "i = -1\nprint [1][i]", "R003", "Index out of range"],
  ["a missing key", 'm = {"a": 1}\nprint m["b"]', "R003", "Key not found"],
  [
    "an empty list",
    "xs = [1].slice(1, 1)\nprint max(xs)",
    "R003",
    "max needs a value",
  ],
  [
    "the smallest integer",
    "print abs(-9223372036854775807 - 1)",
    "R001",
    "Integer overflow",
  ],
])
  test(name + " stops the program on every target", (t) => {
    assert.throws(() => execute(source), { code });
    const problem = compiled(t, source, "main", [], 3);
    assert.ok(problem.includes(message), problem);
  });
test("your own max and a variable named max still work", (t) =>
  both(
    t,
    `fn max(a, b) = a + b
min = 3
print max(1, 2), min`,
    "3 3\n",
  ));
test("a list on the next line is not an index", () => {
  assert.throws(() => prepare("x = [1]\n[0]"));
  assert.equal(execute("x = [\n    [1, 2],\n    [3]]\nprint x[1][0]"), "3\n");
});
test("wrong types name the problem", () => {
  for (const [source, message] of [
    ["print 5[0]", /needs a List or Map/],
    ['print [1]["a"]', /Expected Int, found Text/],
    ['print {"a": 1}[0]', /Expected Text, found Int/],
    ["print max(1, 2.5)", /Expected Int, found Decimal/],
    ["print max(true, false)", /compares numbers and text/],
    ['print abs("a")', /abs expects a number/],
    ["print abs(1, 2)", /abs expects one argument/],
  ])
    assert.throws(() => execute(source), { code: "E102", message });
});
test("formatting keeps an index next to its list", () => {
  const neat =
    "print [1]\nxs = [[1], [2]]\nprint xs[0][0], [3][0], not [1] == xs[1]\nfor x in xs[0]:\n    print x\n";
  assert.equal(format(neat), neat);
  assert.equal(format("print xs [0] [1]\n"), "print xs[0][1]\n");
});
