import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execute, prepare } from "./docs/yavr.mjs";
import { emitC, emitHeader } from "./compiler.mjs";
import { emitWasm } from "./docs/wasm.mjs";

const cli = process.env.YAVR_CLI
  ? [process.env.YAVR_CLI]
  : [process.execPath, "yavr"];
const skip = process.platform !== "linux" && "Uses Linux shared libraries";
const folder = mkdtempSync(join(tmpdir(), "yavr-foreign-"));
test.after(() => rmSync(folder, { recursive: true, force: true }));

// A library that reports each handle it opens and closes.
const library = String.raw`
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
typedef struct { int id; } box;
static int opened, live;
static box *make(int id) { box *b = malloc(sizeof(*b)); b->id = id; live++; opened++; printf("+%d\n", id); return b; }
box *box_new(int id) { return id < 0 ? NULL : make(id); }
int box_open(const char *name, box **out) {
  *out = NULL;
  if (!strcmp(name, "none")) return 7;
  if (!strcmp(name, "empty")) return 0;
  *out = make((int)strlen(name));
  return strcmp(name, "half") ? 0 : 9;
}
void box_free(box *b) { printf("-%d\n", b->id); live--; free(b); }
int box_id(box *b) { return b->id; }
int box_live(void) { return live; }
int64_t wide(int64_t a, int32_t b, double c, int d, const char *e) { return a + b + (int64_t)(c * 2) + d + (int64_t)strlen(e); }
double half(double x) { return x / 2; }
int odd(int64_t n) { return n % 2 ? -4 : 0; }
int32_t lowest(void) { return INT32_MIN; }
int64_t fixed(int32_t a, void *p, int64_t b) { return a * 100 + (intptr_t)p * 10 + b; }
static char shared[64];
const char *text(int kind) {
  if (kind == 0) return NULL;
  if (kind == 1) return "\xff";
  snprintf(shared, sizeof(shared), "é%d", kind);
  return shared;
}
void nothing(void) {}
`;
const declarations = `extern "libbox.so":
    pub type Box closes box_free
    fn box_new(id: Int32) -> Box
    fn maybe(id: Int32) -> Option<Box> = "box_new"
    fn box_open(name: Text, made: out Box) -> Int32
    fn box_id(b: Box) -> Int32
    fn live() -> Int32 = "box_live"
    fn wide(a: Int, b: Int32, c: Float, d: Bool, e: Text) -> Int
    fn half(x: Float) -> Float
    fn odd(n: Int) -> Bool
    fn lowest() -> Int32
    fn fixed(_: Int32 = -3, _: Pointer = 2, _: Int = 1) -> Int
    fn text(kind: Int32) -> Text
    fn maybe_text(kind: Int32) -> Option<Text> = "text"
    fn nothing()
    fn missing_function()

`;
if (!skip) {
  writeFileSync(join(folder, "box.c"), library);
  const built = spawnSync(
    process.env.CC || "cc",
    [
      "-shared",
      "-fPIC",
      "-o",
      join(folder, "libbox.so"),
      join(folder, "box.c"),
    ],
    { encoding: "utf8" },
  );
  assert.equal(built.status, 0, built.stderr);
}
let count = 0;
const env = {
  ...process.env,
  XDG_CACHE_HOME: join(folder, "cache"),
  LD_LIBRARY_PATH: folder,
};
function start(args, extra = {}) {
  const r = spawnSync(cli[0], [...cli.slice(1), ...args], {
    encoding: "utf8",
    env,
    timeout: 60000,
    ...extra,
  });
  return [r.status, r.stdout, r.stderr];
}
function run(source, ...args) {
  const file = join(folder, `p${count++}.yavr`);
  writeFileSync(file, declarations + source);
  return start([file, ...args]);
}
const ok = (source, lines) =>
  assert.deepEqual(run(source), [0, lines.join("\n") + "\n", ""]);
function stops(source, lines, problem) {
  const [status, out, err] = run(source);
  assert.deepEqual([status, out], [3, lines.map((l) => l + "\n").join("")]);
  assert.match(err, problem);
}

test("values cross in both directions", { skip }, () =>
  ok(
    `print wide(9000000000, -5, 1.5f, true, "né"), half(5.0f), odd(3), odd(4), lowest(), fixed()
print text(5), text(6), maybe_text(0), maybe_text(7)
a = text(8)
b = text(9)
print a, b
nothing()
`,
    [
      "9000000002 2.5 true false -2147483648 -279",
      "é5 é6 None Some(é7)",
      "é8 é9",
    ],
  ),
);

test("with closes on every way out of a block", { skip }, () =>
  ok(
    `fn early(n: Int) -> Int:
    with a = box_new(10):
        with b = box_new(20):
            if n == 0:
                return box_id(a) + box_id(b)
        for i in range(3):
            with c = box_new(30 + i):
                if i == 0:
                    continue
                if i == n:
                    break
    return live()

fn named(name: Text) -> Result<Int, Int>:
    with a = box_new(1):
        with b = box_open(name)?:
            return Ok(box_id(b))

print early(0)
print early(1)
print early(5)
print named("four"), named("none"), named("half"), named("empty")
var i = 0
while i < 2:
    i += 1
    with d = box_new(i):
        match maybe(-1) {
            Some(_) => { print "?" },
            None => { continue }
        }
print live()
`,
    `+10 +20 -20 -10 30
     +10 +20 -20 +30 -30 +31 -31 -10 0
     +10 +20 -20 +30 -30 +31 -31 +32 -32 -10 0
     +1 +4 -4 -1 +1 -1 +1 +4 -4 -1 +1 -1`
      .split(/\s+/)
      .concat("Ok(4) Err(7) Err(9) Err(0)", "+1 -1 +2 -2 0".split(" ")),
  ),
);

test("whatever is still open closes when the program ends", { skip }, () => {
  ok(
    `var kept: List<Box> = []
for i in range(3):
    kept = kept.append(box_new(i))
print kept, kept.get(0) == kept.get(0), kept.get(0) == kept.get(1)
`,
    ["+0", "+1", "+2", "[Box, Box, Box] true false", "-2", "-1", "-0"],
  );
  stops(
    `with a = box_new(1):
    b = box_new(2)
    print box_id(b) / 0
`,
    ["+1", "+2", "-2", "-1"],
    /line 20: Division by zero/,
  );
});

test(
  "mistakes at the border stop the program with its own line",
  { skip },
  () => {
    stops(
      `fn keep() -> Box:
    with a = box_new(1):
        return a

b = keep()
print box_id(b)
`,
      ["+1", "-1"],
      /line 23: Box is already closed/,
    );
    stops(
      "print box_id(box_new(-1))\n",
      [],
      /line 18: box_new returned no value/,
    );
    stops("print text(0)\n", [], /line 18: text returned no text/);
    stops("print text(1)\n", [], /text returned text that is not UTF-8/);
    stops("print text(3000000000)\n", [], /kind does not fit in Int32/);
    stops(
      "missing_function()\n",
      [],
      /missing_function is missing from the C library/,
    );
    const file = join(folder, "gone.yavr");
    writeFileSync(file, 'extern "libgone.so.4" { fn go() }\ngo()\n');
    const [status, , err] = start([file]);
    assert.equal(status, 3);
    assert.match(err, /line 2: Cannot load libgone\.so\.4/);
  },
);

test("handles do not pile up in a long run", { skip }, () => {
  const source = `extern "libc.so.6":
    type Block closes free
    fn malloc(size: Int) -> Block
    fn atoi(text: Text) -> Int32

total = 0
for i in range(300000):
    with block = malloc(64):
        total += atoi(str(i % 10))
print total
for line in split(read_file("/proc/self/status").get(0, ""), "\\n"):
    print line
`.replace(
    'for line in split(read_file("/proc/self/status").get(0, ""), "\\n"):\n    print line\n',
    `match read_file("/proc/self/status") {
    Ok(text) => {
        for line in split(text, "\\n"):
            if starts_with(line, "VmHWM"):
                print words(line).get(1, "")
    },
    Err(problem) => { print problem }
}
`,
  );
  const file = join(folder, "many.yavr");
  writeFileSync(file, source);
  const [status, out, err] = start([file]);
  assert.equal(status, 0, err);
  const [total, peak] = out.trim().split("\n").map(Number);
  assert.equal(total, 1350000);
  assert.ok(
    peak < (/san/.test(process.env.CC) ? 400000 : 12000),
    peak + " KiB",
  );
});

test("the checker keeps C where it belongs", () => {
  const bad = (source, message, code) =>
    assert.throws(
      () => prepare(source),
      (e) => e.code === code && message.test(e.message),
      source,
    );
  const d = declarations;
  bad(d + 'test "x":\n    assert odd(3)\n', /Tests cannot call C/, "E105");
  bad(
    d + 'fn f(n) = odd(n)\ntest "x":\n    assert f(3)\n',
    /Tests cannot call C/,
    "E105",
  );
  bad(d + "with a = 3:\n    print a\n", /needs a handle/, "E102");
  bad(d + "print Box(id: 3)\n", /come from C functions/, "E102");
  bad(d + "fn go(f: fn(Int) -> Bool) = f(1)\nprint go(odd)\n", /Wrap/, "E102");
  bad('extern "../libx.so" { fn f() }', /Name the library/, "E107");
  bad('extern "libx.so" { fn f(x: List<Int>) }', /C functions take/, "E102");
  bad('extern "libx.so" { fn f() -> Decimal }', /cannot return/, "E102");
  bad(
    'extern "libx.so" { fn f(x: out Int) -> Int32 }',
    /must be a handle/,
    "E102",
  );
  bad(
    'extern "libx.so" { type T closes g\n fn f(x: out T) -> Int }',
    /Int32 status/,
    "E001",
  );
  bad('extern "libx.so" { type T }', /closes/, "E001");
  bad('extern "libx.so" { fn f(_: Int32 = 3000000000) }', /fit/, "E001");
  assert.throws(() => execute(d + "print odd(3)\n"), { code: "E105" });
  const pure = d + 'pub fn two() = 2\ntest "x":\n    assert two() == 2\n';
  assert.equal(execute(pure, "test"), "PASS x\n");
  const exported =
    d +
    "pub fn f(n: Int) -> Int:\n    if odd(n):\n        return 1\n    return 0\n";
  for (const emit of [emitWasm, emitHeader, (s) => emitC(s, "main", true)])
    assert.throws(() => emit(exported), { code: "E202" });
  // The new words stay ordinary names elsewhere.
  assert.equal(
    execute(
      "with = 1\nextern = 2\nout = 3\ncloses = with + extern + out\nprint closes\n",
    ),
    "6\n",
  );
  const info = prepare(d + "fn f(n) = odd(n)\n").inspect().files[0];
  assert.deepEqual(
    [info.records[0].library, info.records[0].closes],
    ["libbox.so", "box_free"],
  );
  assert.ok(info.functions.find((f) => f.name === "f").usesC);
});

const sqlite =
  skip ||
  (spawnSync("python3", ["-c", 'import ctypes;ctypes.CDLL("libsqlite3.so.0")'])
    .status !== 0 &&
    "Needs libsqlite3.so.0");
test("the expenses program keeps a SQLite database", { skip: sqlite }, () => {
  const data = join(folder, "money.db"),
    program = "examples/database/expenses.yavr";
  const say = (...args) => {
    const [status, out, err] = start([program, data, ...args]);
    assert.deepEqual([status, err], [0, ""]);
    return out;
  };
  assert.equal(say("add", "Lunch é", "12.50"), "Added Lunch é\n");
  const nasty = "x'); drop table expense;--";
  assert.equal(say("add", nasty, "3"), `Added ${nasty}\n`);
  assert.equal(say("list"), `Lunch é  12.50\n${nasty}  3.00\nTotal  15.50\n`);
  assert.match(say("add", "x", "lots"), /must be a number/);
  const check = spawnSync(
    "python3",
    [
      "-c",
      "import sqlite3,sys;print(sqlite3.connect(sys.argv[1]).execute('select count(*) from expense').fetchone()[0])",
      data,
    ],
    { encoding: "utf8" },
  );
  assert.equal(check.stdout, "2\n");
  writeFileSync(data, "not a database, just some text".repeat(50));
  assert.match(say("list"), /Problem: file is not a database/);
  assert.match(
    start([program, folder + "/no/x.db", "list"])[1],
    /unable to open/,
  );
  assert.equal(start(["test", program])[1], "PASS amounts\n");
});
