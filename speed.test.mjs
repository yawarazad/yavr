// Pure number code moves to WebAssembly. It must never change an answer.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { prepare } from "./docs/yavr.mjs";
import { accelerator } from "./docs/wasm.mjs";

const cli = process.env.YAVR_CLI
  ? [resolve(process.env.YAVR_CLI)]
  : [process.execPath, resolve("yavr")];
function run(t, source) {
  const dir = mkdtempSync(join(tmpdir(), "yavr-speed-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "main.yavr");
  writeFileSync(file, source);
  // Heavy work took the old interpreter about a minute. This generous limit
  // notices if it stops moving to WebAssembly.
  const r = spawnSync(cli[0], [...cli.slice(1), file], {
    encoding: "utf8",
    timeout: 5000,
  });
  return [r.status, r.stdout, r.stderr];
}
const skip = process.platform === "win32" && "Uses a Linux compiler";
let modules = 0,
  traps = 0;
const load = (bytes) => {
  modules++;
  const { run } = new WebAssembly.Instance(new WebAssembly.Module(bytes))
    .exports;
  return (...args) => {
    try {
      return run(...args);
    } catch {
      traps++;
    }
  };
};
function outcome(source, accelerate) {
  let text = "";
  try {
    prepare({
      source,
      unlimited: true,
      accelerate,
      write: (s) => (text += s),
    }).executeMode("run");
    return { text };
  } catch (e) {
    return {
      text,
      code: e.code,
      line: e.line,
      column: e.column,
      at: e.message,
    };
  }
}
// Compare with acceleration on and off, and expect it to have been used.
function agrees(source, expected, used = true) {
  modules = traps = 0;
  const plain = outcome(source),
    fast = outcome(source, accelerator(load));
  assert.deepEqual(fast, plain, source);
  if (expected !== undefined) assert.equal(plain.text, expected);
  if (used !== null)
    assert.equal(modules > 0, used, "WebAssembly use in " + source);
  return plain;
}

test("functions and loops give the same answers", () => {
  agrees(
    `fn fib(n: Int) -> Int:
    if n < 2:
        return n
    return fib(n - 1) + fib(n - 2)
fn even(n: Int) -> Bool:
    if n == 0:
        return true
    return odd(n - 1)
fn odd(n: Int) -> Bool:
    if n == 0:
        return false
    return even(n - 1)
fn pick(yes: Bool, n: Int) -> Int:
    var out = 0
    for i in range(n):
        if yes and i % 2 == 0 or i == 3:
            out += i
    return out
print fib(15), even(10), even(7), pick(true, 9), pick(false, 9)
`,
    "610 true false 23 3\n",
  );
  agrees(
    `total = 0
found = false
last = -1
label = "kept"
for i in range(2000):
    x = i * 7 % 13
    if x == 5:
        continue
    if i > 1500:
        found = true
        break
    for j in range(x):
        total += j - i
    last = i
n = 0
while true:
    n += 1
    if n == 5000:
        break
print total, found, last, n, label
`,
  );
  // Loops inside functions that do other things, run more than once.
  agrees(
    `fn count(word: Text, n: Int) -> Text:
    sum = 0
    for i in range(n):
        sum += i
    return word + str(sum)
print count("a", 1000), count("b", 3), count("c", 2000), count("d", 0), count("e", -4)
`,
    "a499500 b3 c1999000 d0 e0\n",
  );
});

test("a loop over anything but numbers stays in the interpreter", () => {
  agrees(
    `xs: List<Int> = []
for i in range(600):
    xs = xs.append(i)
print len(xs), sum(xs)
`.replace("xs: ", "var xs: "),
    "600 179700\n",
    false,
  );
  agrees(
    `fn first(n: Int) -> Int uses {ConsoleWrite}:
    for i in range(1000):
        print i
        if i == n:
            return i
    return 0
print 1
`,
    "1\n",
    false,
  );
});

test("faults keep their code, place and earlier output", () => {
  const cases = {
    R001: [
      `fn f(n: Int) -> Int:
    t = 1
    for i in range(n):
        t = t * 3
    return t
print "before"
print f(1000)
`,
      `print "before"
t = 9223372036854775000
for i in range(1000):
    t += 1
print t
`,
      `print "before"
t = 0
for i in range(1000):
    t += 10 / (700 - i)
print t
`,
      `t = -9223372036854775807 - 1
print "before"
n = 0
while true:
    n += 1
    if n == 900:
        t = t / -1
`,
    ],
    R002: [
      `fn f(n: Int) -> Int = f(n + 1) + 1
print "before"
print f(0)
`,
    ],
  };
  for (const [code, list] of Object.entries(cases))
    for (const source of list) {
      const plain = agrees(source);
      assert.equal(plain.code, code);
      assert.equal(plain.text, "before\n");
      assert.ok(traps > 0 && plain.line);
    }
});

test("both allow exactly the same depth of calls", (t) => {
  // The second program carries text along, so it stays in the interpreter.
  const plain = (n) => `fn down(n: Int) -> Int:
    if n == 0:
        return 0
    return down(n - 1)
print down(${n})
`;
  const carried = (n) => `fn down(n: Int, word: Text) -> Int:
    if n == 0:
        return 0
    return down(n - 1, word)
print down(${n}, "x")
`;
  // main and down(0) take two of the 10,000 levels.
  for (const program of [plain, carried]) {
    assert.deepEqual(run(t, program(9998)), [0, "0\n", ""]);
    const [status, text, problem] = run(t, program(9999));
    assert.deepEqual([status, text], [3, ""]);
    assert.match(problem, /:4:12 R002 Recursion limit exceeded/);
  }
});

test("random programs agree, including those that fault", () => {
  let seed = 7;
  const pick = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const names = ["a", "b", "c", "i"];
  const number = (d) =>
    d < 1 || pick(4) === 0
      ? pick(2)
        ? names[pick(4)]
        : String(pick(3) ? pick(20) : 3037000500)
      : pick(8) === 0
        ? `g(${number(d - 1)}, ${number(d - 1)})`
        : `(${number(d - 1)} ${["+", "-", "*", "/", "%"][pick(5)]} ${number(d - 1)})`;
  const test = (d) =>
    pick(3) === 0 && d
      ? `(${test(d - 1)} ${pick(2) ? "and" : "or"} not ${test(d - 1)})`
      : `${number(1)} ${["<", ">", "==", "!=", "<=", ">="][pick(6)]} ${number(1)}`;
  const seen = {};
  for (let k = 0; k < 300; k++) {
    const set = () => `${names[pick(3)]} = ${number(2)} % ${1 + pick(9999)}`;
    const body = `        if ${test(1)}:
            ${set()}
        else:
            ${pick(4) ? set() : pick(2) ? "break" : "continue"}
        ${set()}
`;
    const loop = `for i in range(${pick(2) ? 700 : 30}):\n${body}`;
    const source = `fn g(x: Int, y: Int) -> Int:
    if x > y:
        return x - y
    return y * 2 - x
fn f(a0: Int) -> Int:
    a = a0
    b = 2
    c = 3
    ${loop}    return a + b * c
a = ${pick(9)}
b = 1
c = 5
${loop.replaceAll("\n    ", "\n")}print a, b, c
print f(${pick(9)}), f(a)
`;
    const { code = "finished" } = agrees(source, undefined, null);
    seen[code] = (seen[code] ?? 0) + 1;
  }
  assert.ok(seen.finished > 50 && seen.R001 > 50, JSON.stringify(seen));
});

test("long runs of appends and matches stay correct", () => {
  // Optimized code in Node.js 22 can compare names wrongly. The long list in
  // collections.test.mjs caught it. This covers matches and maps as well.
  const program = `enum Shape { Dot, Line(Int), Box(Int, Int) }
fn next(s: Shape) -> Shape:
    match s {
        Shape.Dot => { return Shape.Line(1) },
        Shape.Line(a) => { return Shape.Box(a, 2) },
        Shape.Box(a, b) => { return Shape.Dot }
    }
fn area(s: Shape) -> Int:
    match s {
        Shape.Dot => { return 0 },
        Shape.Line(a) => { return a },
        Shape.Box(a, b) => { return a * b }
    }
var xs: List<Text> = []
var m: Map<Text, Int> = {}
shape = Shape.Dot
total = 0
for i in range(ROUNDS):
    xs = xs.append(str(i))
    m = m.set("k", i).set("gone", i)
    m = m.remove("gone")
    shape = next(shape)
    total += area(shape)
xs = xs.set(0, "first")
print len(xs), xs.get(0, ""), len(m), total
`;
  for (let k = 0; k < 8; k++)
    for (const rounds of [30, 15000])
      agrees(
        program.replace("ROUNDS", String(rounds)),
        `${rounds} first 1 ${rounds}\n`,
        false,
      );
});

test("the command line runs heavy number work quickly", (t) => {
  const program = `fn fib(n: Int) -> Int:
    if n < 2:
        return n
    return fib(n - 1) + fib(n - 2)
print fib(27)
t = 0
for i in range(3000000):
    t += i % 7
print t
`;
  assert.deepEqual(run(t, program), [0, "196418\n8999994\n", ""]);
});

test(
  "--native builds once, runs the kept program and notices changes",
  { skip },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), "yavr-native-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "main.yavr"),
      cache = join(dir, "cache");
    const start = (args, extra = {}) => {
      const r = spawnSync(cli[0], [...cli.slice(1), ...args], {
        encoding: "utf8",
        input: "one\ntwo\n",
        env: { ...process.env, XDG_CACHE_HOME: cache, ...extra },
        timeout: 60000,
      });
      return [r.status, r.stdout, r.stderr];
    };
    const kept = () => readdirSync(join(cache, "yavr")).sort();
    writeFileSync(file, "print args(), lines()\nprint 10 / len(args())\n");
    const all = ["--json", "a b", "--native", "é"];
    assert.deepEqual(start(["--native", file, ...all]), [
      0,
      "[--json, a b, --native, é] [one, two]\n2\n",
      "",
    ]);
    const first = kept();
    assert.equal(first.length, 2);
    // The second run needs no compiler. A fault keeps its exit status.
    assert.deepEqual(start(["--native", file, "x"], { PATH: "/nowhere" }), [
      0,
      "[x] [one, two]\n10\n",
      "",
    ]);
    const [status, text, problem] = start(["--native", file]);
    assert.deepEqual([status, text], [3, "[] [one, two]\n"]);
    assert.match(problem, /main\.yavr, line 2: Division by zero/);
    // Damage and edits lead to a new build.
    writeFileSync(join(cache, "yavr", first[1]), "something else");
    assert.equal(start(["--native", file, "x"])[1], "[x] [one, two]\n10\n");
    assert.deepEqual(kept(), first);
    writeFileSync(file, 'print "changed"\n');
    assert.equal(start(["--native", file])[1], "changed\n");
    assert.equal(kept().length, 4);
    for (let i = 0; i < 130; i++) {
      const name = i.toString(16).padStart(32, "0");
      writeFileSync(join(cache, "yavr", name), "");
      writeFileSync(join(cache, "yavr", name + ".c"), "");
      utimesSync(join(cache, "yavr", name + ".c"), i, i);
    }
    writeFileSync(join(cache, "yavr", "notes.txt"), "mine");
    writeFileSync(file, 'print "again"\n');
    assert.equal(start(["--native", file])[1], "again\n");
    assert.equal(kept().length, 201);
    assert.ok(kept().includes("notes.txt"));
    // Mistakes are reported as usual.
    writeFileSync(file, "print missing\n");
    assert.match(start(["--native", file])[2], /main\.yavr:1:7 E101/);
    for (const args of [
      ["--native"],
      ["--native", "-"],
      ["--native", "test", file],
    ])
      assert.equal(start(args)[0], 2);
  },
);
