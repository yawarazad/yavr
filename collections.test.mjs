import test from "node:test";
import assert from "node:assert/strict";
import { execute } from "./docs/yavr.mjs";
import { both, compiled } from "./runner-helpers.mjs";

const run = (source) => execute({ source, unlimited: true });
const fails = (cases) => {
  for (const [name, source, message, code = "E102"] of cases)
    test(name, () => assert.throws(() => execute(source), { code, message }));
};

test("lists append, replace, slice, join and sort without changing earlier copies", (t) =>
  both(
    t,
    `xs = [3, 1, 2]
ys = xs
xs = xs.append(9)
zs = xs.append(5)
xs = xs.append(7).set(0, 8)
print xs, ys, zs
print xs.slice(1, 3), xs.slice(-4, 1), xs.slice(3, 99), xs.slice(4, 2)
print sort(xs), xs + ys, [] + ys
var empty: List<Text> = []
print empty.append("a"), empty, len(empty.slice(0, 5))
xs += [1]
print xs`,
    `[8, 1, 2, 9, 7] [3, 1, 2] [3, 1, 2, 9, 5]
[1, 2] [8] [9, 7] []
[1, 2, 7, 8, 9] [8, 1, 2, 9, 7, 3, 1, 2] [3, 1, 2]
[a] [] 0
[8, 1, 2, 9, 7, 1]
`,
  ));
test("sorting is stable and orders text by code point", (t) =>
  both(
    t,
    `record P { name: Text, age: Int }
people = [P(name: "c", age: 2), P(name: "a", age: 1), P(name: "b", age: 2)]
print sort_by(people, fn(p) = -p.age)
print sort(["z", "\uffff", "🌱", "é", "a", ""]), "\uffff" < "🌱", "a" >= "b"
print sort([2.5, -1.0]), sort([2f, -0.5f]), sort_by(["bb", "a"], fn(s) = len(s))`,
    `[P(name: c, age: 2), P(name: b, age: 2), P(name: a, age: 1)]
[, a, z, é, \uffff, 🌱] true false
[-1.0, 2.5] [-0.5, 2] [a, bb]
`,
  ));
test("lookups accept a fallback", (t) =>
  both(
    t,
    `m = {"a": [1]}
print m.get("a", []), m.get("b", []), [4].get(0, 1), [4].get(9, 1), [4].get(-1, 2)
fn count(words):
    counts = {}.set("", 0)
    for word in words:
        counts = counts.set(word, counts.get(word, 0) + 1)
    return counts
print count(["x", "y", "x"])`,
    "[1] [] 4 1 2\n{: 0, x: 2, y: 1}\n",
  ));
test("text splits into code points and slices by them", (t) =>
  both(
    t,
    `s = "añ🌱b"
print chars(s), len(chars("")), s.slice(1, 3), s.slice(-1, 1) + "|" + s.slice(9, 10) + "|"
for c in chars("hi"):
    print c`,
    "[a, ñ, 🌱, b] 0 ñ🌱 a||\nh\ni\n",
  ));
test("removing a key keeps the order of the others", (t) =>
  both(
    t,
    `m = {"a": 1, "b": 2, "c": 3}
n = m.remove("b")
print m, n, n.set("b", 9), n.remove("x") == n, keys(n), len(n), {"a": 1}.remove("a")`,
    "{a: 1, b: 2, c: 3} {a: 1, c: 3} {a: 1, c: 3, b: 9} true [a, c] 2 {}\n",
  ));

// Compare long random histories against JavaScript values. Several variables
// refer to the same storage, so a wrongly shared update shows up in another.
test("random updates never leak between list and map copies", (t) => {
  let seed = 20261223;
  const pick = (n) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % n;
  };
  const lines = [],
    expected = [];
  const lists = [[], [], []],
    maps = [new Map(), new Map(), new Map()];
  for (let i = 0; i < 3; i++)
    lines.push(`var l${i}: List<Int> = []`, `var m${i}: Map<Text, Int> = {}`);
  for (let i = 0; i < 700; i++) {
    const to = pick(3),
      from = pick(4) ? to : pick(3),
      list = lists[from].slice(),
      op = pick(8);
    let text = "l" + from;
    if (op < 5) {
      list.push(i);
      text += `.append(${i})`;
    } else if (op === 5 && list.length) {
      const at = pick(list.length);
      list[at] = i;
      text += `.set(${at}, ${i})`;
    } else if (op === 6) {
      list.splice(Math.max(0, list.length - 2));
      text += `.slice(0, len(l${from}) - 2)`;
    }
    lists[to] = list;
    lines.push(`l${to} = ${text}`);
    const map = new Map(maps[from]),
      key = "k" + pick(40);
    if (pick(3)) {
      map.set(key, i);
      lines.push(`m${to} = m${from}.set("${key}", ${i})`);
    } else {
      map.delete(key);
      lines.push(`m${to} = m${from}.remove("${key}")`);
    }
    maps[to] = map;
    if (i % 25 === 0) {
      lines.push("print l0, l1, l2", "print m0, m1, m2");
      expected.push(
        lists.map((l) => `[${l.join(", ")}]`).join(" "),
        maps
          .map((m) => `{${[...m].map(([k, v]) => k + ": " + v).join(", ")}}`)
          .join(" "),
      );
    }
  }
  const source = lines.join("\n"),
    output = expected.join("\n") + "\n";
  assert.equal(run(source), output);
  assert.equal(compiled(t, source), output);
});
test("a long list grows without copying it each time", (t) => {
  const source = `var xs: List<Text> = []
for i in range(int(arg(0, "5"))):
    xs = xs.append(str(i))
print len(xs), xs.get(len(xs) - 1, "")`;
  assert.equal(
    execute({ source, args: ["50000"], unlimited: true }),
    "50000 49999\n",
  );
  assert.equal(compiled(t, source, "main", ["1000000"]), "1000000 999999\n");
});
test("an index outside the list stops the program", (t) => {
  for (const source of ["print [1].set(1, 2)", "print [1].set(-1, 2)"]) {
    assert.throws(() => execute(source), {
      code: "R003",
      message: "Index out of range",
    });
    assert.match(compiled(t, source, "main", [], 3), /Index out of range/);
  }
});
fails([
  ["append element type", 'print [1].append("a")', /Expected Int, found Text/],
  ["append to a map", 'print {"a": 1}.append(1)', /append needs a List/],
  ["unused append", "xs = [1]\nxs.append(2)", /returns a new value/],
  [
    "unknown method",
    "xs = [1]\nxs.push(2)",
    /Write items = items\.append\(value\)/,
    "E101",
  ],
  [
    "a method nobody knows",
    "xs = [1]\nxs.frob(2)",
    /Lists have get, set, append/,
    "E101",
  ],
  ["remove from a list", 'print [1].remove("a")', /remove needs a Map/],
  ["sort records", "record A { n: Int }\nprint sort([A(n: 1)])", /Use sort_by/],
  ["fallback type", 'print [1].get(0, "a")', /Expected Int, found Text/],
  [
    "sort key",
    "print sort_by([1], fn(x) = x > 1)",
    /number or text as the key/,
  ],
]);
