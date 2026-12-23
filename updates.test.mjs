// Native programs change a list, map or text in place when one variable alone
// holds it. No other variable may ever notice. The interpreter is the judge.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execute } from "./docs/yavr.mjs";
import { emitC } from "./compiler.mjs";
import { compiled } from "./runner-helpers.mjs";

const skip = process.platform === "win32" && "Uses a Linux compiler";
const run = (source, args = []) => execute({ source, args, unlimited: true });
async function built(t, source, flags) {
  const dir = mkdtempSync(join(tmpdir(), "yavr-updates-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const c = join(dir, "p.c"),
    bin = join(dir, "p");
  writeFileSync(c, emitC(source));
  const cc = spawn(process.env.CC || "cc", [
    ...["-std=c11", "-w", ...flags, c, "-lm", "-o", bin],
  ]);
  let problem = "";
  cc.stderr.on("data", (s) => (problem += s));
  const status = await new Promise((done) => cc.on("close", done));
  assert.equal(status, 0, problem.slice(0, 2000));
  const r = spawnSync(bin, {
    encoding: "utf8",
    timeout: 30000,
    maxBuffer: 1 << 28,
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test("aliases, snapshots and loops never see a later update", (t) => {
  const source = `fn grow(xs: List<Int>, n: Int) -> List<Int>:
    ys = xs
    for i in range(n):
        ys = ys.append(i).append(-i)
        ys = ys.set(0, i)
    return ys
fn twice(f: fn(Int) -> Int, n: Int) -> Int = f(f(n))
var xs: List<Int> = [1, 2, 3]
a = xs
xs = xs.set(0, 10)
b = xs
xs = xs.append(4)
c = xs
xs = xs.append(5).append(6)
b = b.append(99)
c = c.append(98)
print a, b, c, xs, grow(a, 2), a
for x in xs:
    xs = xs.set(0, xs.get(0, 0) + x).append(x)
print xs
for x in xs:
    if x == 3:
        a = xs
    xs = xs.set(1, x)
print a, xs
xs = xs.set(0, xs.get(1, 0) + len(xs))
f = fn(n) = n + xs.get(0, 0)
xs = xs.set(0, 1000)
print twice(f, 1), xs.get(0, 0)
grid = [[1], [2]]
row = grid.get(0, [])
row = row.append(5)
grid = grid.set(0, row)
row = row.set(0, 7)
print grid, row
yes = [true, false]
yes = yes.set(1, true).append(false)
print yes, yes == [true, true, false], sum([1]), len(yes)
var m: Map<Text, Int> = {}
m = m.set("b", 1).set("a", m.get("b", 7)).set("b", 3)
old = m
m = m.remove("b").set("b", 9).set("c", len(m))
for k in m:
    m = m.remove(k).set(k + k, len(m))
print old, m, old == {"a": 7, "b": 3}, old != m
s = "x"
before = s
s += "y"
s = s + s + "z" + s
kept = s
s += str(len(s))
s = s + "é" + kept
print before, kept, s, len(s), s == kept, s > kept
parts = split(s, "z")
s += "end"
print parts, s
var words: List<Text> = []
line = ""
for i in range(5):
    line += str(i)
    words = words.append(line)
print words, line
`;
  assert.equal(compiled(t, source), run(source));
});

function program(seed, functions) {
  let names = 0;
  const pick = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const one = (list) => list[pick(list.length)];
  const L = ["xs", "ys"],
    M = ["m", "w"],
    T = ["s", "u"];
  const int = () =>
    one([
      "i",
      String(pick(9)),
      "len(xs)",
      "ys.get(1, 4)",
      'm.get("k1", 3)',
      "len(s) % 5",
      "total % 7",
    ]);
  const key = () => one([`"k${pick(6)}"`, "str(i % 5)", `str(${int()})`]);
  const text = () => one([`"t${pick(9)}"`, "str(i)", "u.slice(0, 2)", '"é"']);
  const list = () =>
    one([
      one(L),
      "[7, 8]",
      `${one(L)}.slice(0, 3)`,
      "ys + xs.slice(0, 2)",
      "log.get(0, [])",
      `same(${one(L)})`,
    ]);
  const map = () => one([one(M), '{"k1": 5}', "maps.get(1, {})"]);
  function statement(depth) {
    const l = one(L),
      m = one(M),
      s = one(T);
    const all = [
      () => `${l} = ${l}.append(${int()})`,
      () => `${l} = ${l}.append(${int()}).append(len(${one(L)}))`,
      () => `if len(${l}) > 2:\n    ${l} = ${l}.set(${pick(3)}, ${int()})`,
      () => `if len(${l}) > 30:\n    ${l} = ${l}.slice(0, 4)`,
      () => `${l} = ${list()}`,
      () => `${m} = ${m}.set(${key()}, ${int()})`,
      () =>
        `${m} = ${m}.set(${key()}, ${int()}).remove(${key()}).set(${key()}, len(${one(M)}))`,
      () => `${m} = ${m}.remove(${key()})`,
      () => `${m} = ${map()}`,
      () => `${s} += ${text()}`,
      () => `${s} = ${s} + ${text()} + ${one(T)}.slice(0, 3)`,
      () => `${s} = ${one([...T, '""'])}`,
      () => `if len(${s}) > 40:\n    ${s} = ${s}.slice(2, 9)`,
      () => `log = log.append(${l})`,
      () => `if len(log) > 1:\n    log = log.set(0, ${l})`,
      () => `maps = maps.append(${m})`,
      () => `texts = texts.append(${s})`,
      () => `f = fn(n) = n + len(${l}) + ${m}.get("k1", 0) + len(${s})`,
      () => `total += f(${pick(5)}) % 100`,
    ];
    if (depth)
      all.push(
        () => `for j${++names} in ${one(L)}:\n${capped(depth - 1)}`,
        () => `for k${++names} in ${m}:\n${capped(depth - 1)}`,
        () =>
          `if ${int()} > ${int()}:\n${body(depth - 1, 2)}\nelse:\n${body(depth - 1, 1)}`,
        () => `if i == ${pick(6)}:\n    ${one(["continue", "break"])}`,
      );
    return one(all)();
  }
  // Loops over growing values would otherwise run almost forever.
  const cap = `if len(xs) + len(ys) + len(s) + len(u) > 90:
    xs = xs.slice(0, 4)
    ys = ys.slice(1, 5)
    s = s.slice(0, 5)
    u = u.slice(1, 5)
`;
  const body = (depth, n) =>
    Array.from({ length: n }, () => statement(depth))
      .join("\n")
      .replace(/^/gm, "    ");
  const capped = (depth) =>
    `${cap}if len(log) + len(maps) + len(texts) > 60:
    break
`.replace(/^(?=.)/gm, "    ") + body(depth, 2);
  const one_function = (
    k,
  ) => `fn f${k}(xs0: List<Int>, m0: Map<Text, Int>) -> Text:
    xs = xs0
    ys = [1, 2, 3]
    m = m0
    var w: Map<Text, Int> = {}
    s = "a"
    u = "bcd"
    total = 0
    log = [xs]
    maps = [m]
    texts = [s]
    f = fn(n) = n + 1
    for i in range(9):
${body(2, 12).replace(/^/gm, "    ")}
        if len(log) + len(maps) + len(texts) > 60:
            break
    print xs, ys, m, w, s, u, total
    print log, maps, texts, xs0, m0
    return s
`;
  return `fn same(xs: List<Int>) -> List<Int> = xs
${Array.from({ length: functions }, (_, k) => one_function(k).replace("-> Text:", "-> Text uses {ConsoleWrite}:")).join("")}xs = [4, 5, 6, 7]
m = {"k1": 1, "k2": 2, "3": 3}
${Array.from({ length: functions }, (_, k) => `print f${k}(xs, m)`).join("\n")}
print xs, m
`;
}
test(
  "random programs agree under collection, hash clashes and optimization",
  { skip },
  async (t) => {
    const jobs = [
      ["-O2"],
      ["-O1", "-DYAVR_GC_STRESS"],
      ["-O1", "-DYAVR_WEAK_HASH", "-DYAVR_GC_STRESS"],
      ["-O2", "-DYAVR_WEAK_HASH"],
    ].map(async (flags, k) => {
      const source = program(11 + k * 101, 25);
      assert.equal(await built(t, source, flags), run(source), flags.join(" "));
    });
    await Promise.all(jobs);
  },
);

test(
  "maps of many sizes keep order through removals and old copies",
  { skip },
  async (t) => {
    const source = `fn check(n: Int, step: Int) -> Int uses {ConsoleWrite}:
    var m: Map<Text, Int> = {}
    for i in range(n):
        m = m.set("key " + str(i * 7919 % n), i)
    old = m
    for i in range(n):
        if i % step != 0:
            m = m.remove("key " + str(i))
    for i in range(n):
        if i % 3 == 0:
            m = m.set("key " + str(i), -i)
    t = 0
    place = 1
    for k in m:
        place = (place * 31 + m.get(k, 0)) % 1000003
    for k in old:
        t = (t * 31 + old.get(k, 0)) % 1000003
    again = old
    for k in old:
        again = again.remove(k)
    print n, len(m), len(old), place, t, len(again), again == {}, old == old.set("x", 1).remove("x")
    return t
for n in [0, 1, 2, 31, 32, 33, 1000, 3000]:
    for step in [2, 7, 5000]:
        print check(n, step)
`;
    const expected = run(source);
    await Promise.all(
      [["-O2"], ["-O2", "-DYAVR_WEAK_HASH"]].map(async (flags) =>
        assert.equal(await built(t, source, flags), expected),
      ),
    );
  },
);

test("a million updates finish quickly", { skip }, (t) => {
  // Each of these took minutes when every update copied.
  const source = `n = 1000000
var flags: List<Bool> = []
for i in range(n):
    flags = flags.append(true)
for i in range(n):
    flags = flags.set(i, i % 3 == 0)
var m: Map<Text, Int> = {}
s = ""
for i in range(n):
    m = m.set(str(i % 1000), i)
    s += "ab"
print flags.get(3, false), flags.get(4, true), len(m), m.get("999", 0), len(s)
`;
  assert.equal(compiled(t, source), "true false 1000 999999 2000000\n");
});
