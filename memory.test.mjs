import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { execute } from "./docs/yavr.mjs";
import { emitC } from "./compiler.mjs";

const workload = readFileSync("bench/memory/main.yavr", "utf8");

// Force a collection at each safe point, including inside compound
// expressions. The normal threshold would hide short-lived dangling pointers.
function compile(
  t,
  source,
  { stress = true, entry = "main", measure = false } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "yavr-memory-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "generated.c"),
    bin = join(dir, "program");
  let code = emitC(source, entry);
  if (measure) {
    code = `#define main yavr_main
${code}
#undef main
int main(int argc, char **argv) {
  int status = yavr_main(argc, argv);
  fprintf(stderr, "%zu ", heap_bytes);
  collect(NULL);
  fprintf(stderr, "%zu\\n", heap_bytes);
  return status;
}`;
  }
  writeFileSync(file, code);
  execFileSync(
    process.env.CC || "cc",
    [
      "-std=c11",
      "-O2",
      ...(stress ? ["-DYAVR_GC_STRESS"] : []),
      file,
      "-o",
      bin,
    ],
    { timeout: 30000 },
  );
  return (args = [], input = "") =>
    spawnSync(bin, args, {
      input,
      encoding: "utf8",
      timeout: 15000,
    });
}

function agree(t, source, expected, args = [], input = "") {
  assert.equal(execute({ source, args, input }), expected);
  const result = compile(t, source)(args, input);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.equal(result.stdout, expected);
}

test("a million fixed-key updates preserve old versions and bound the heap", (t) => {
  const run = compile(t, workload, { stress: false, measure: true });
  for (const n of [10000, 100000, 1000000]) {
    const result = run([String(n)]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `8 Some([entry, 0]) Some([entry, ${n - 1}])\n`);
    const [bytes, empty] = result.stderr.trim().split(" ").map(Number);
    assert.ok(bytes > 0 && bytes < 1024 * 1024, result.stderr);
    assert.equal(empty, 0, "discard all roots after main");
  }
});

test("split and trim slices survive after their source and list leave scope", (t) => {
  const source = `fn middle(s):
    match split(s, "|").get(1) {
        Some(v) => { return trim(v) },
        None => { return "missing" }
    }
a = middle("prefix" + "|   café 🌱|suffix")
b = middle("prefix" + "|   |suffix")
m = {a: b, middle("x" + "|  字|z"): a}
print m, upper("done"), a, len(b)
print m.get("字"), m.get("café 🌱")`;
  agree(
    t,
    source,
    "{café 🌱: , 字: café 🌱} DONE café 🌱 0\nSome(café 🌱) Some()\n",
  );
});

test("nested calls protect earlier arguments, partially built lists, keys and values", (t) => {
  const source = `record Row { name: Text, cells: List<Text> }
fn cell(n) = "n" + str(n)
fn pair(a, b) = a + "/" + b
fn row(i) = Row(cells: [cell(i), pair(cell(i+1), cell(i+2))], name: cell(i+3))
table = {cell(0): row(1), cell(5): row(6)}
print table, pair(cell(10), cell(11))`;
  agree(
    t,
    source,
    "{n0: Row(name: n4, cells: [n1, n2/n3]), n5: Row(name: n9, cells: [n6, n7/n8])} n10/n11\n",
  );
});

test("a map and traversal snapshot stay alive across reassignment, break and continue", (t) => {
  const source = `m = {str(1): ["old" + "1"], str(2): ["old" + "2"], str(3): ["old" + "3"]}
saved = m
for key in m:
    m = m.set(key, ["new" + key]).set("4", ["four"])
    if key == "2":
        continue
    for el in words("a " + key):
        print key, upper(el)
        break
print saved, m`;
  agree(
    t,
    source,
    "1 A\n3 A\n{1: [old1], 2: [old2], 3: [old3]} {1: [new1], 2: [new2], 3: [new3], 4: [four]}\n",
  );
});

test("active variants and returned nested values keep their backing storage", (t) => {
  const source = `fn result(ok: Bool) -> Result<Option<Map<Text,List<Text>>>,Text>:
    if ok:
        return Ok(Some({"key": words("red " + "blue")}))
    return Err(lower("ERROR"))
x = result(true)
y = result(false)
match x {
    Ok(m) => {
        x = result(false)
        print upper("ok"), m
    },
    Err(e) => { print e }
}
print x, y, str(7)`;
  agree(t, source, "OK Some({key: [red, blue]})\nErr(error) Err(error) 7\n");
});

test("while guards, short circuit branches and loop locals leave no stale roots", (t) => {
  const source = `i = 0
answer = ""
while i < 20 and len(str(i)) > 0:
    i += 1
    if i == 2 or upper(str(i)) == "4":
        continue
    item = str(i) + "!"
    answer += item
    if i == 5:
        break
print answer, str(i)`;
  agree(t, source, "1!3!5! 5\n");
});

test("recursive returns and saved caller expressions survive collections in callees", (t) => {
  const source = `fn gather(n: Int) -> Text:
    if n == 0:
        return lower("END")
    return str(n) + gather(n - 1)
print gather(5), gather(3)`;
  agree(t, source, "54321end 321end\n");
  const result = compile(t, source, { entry: "gather" })(["4"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "4321end\n");
});

test("cached command arguments and input lines outlive the first read", (t) => {
  const source = `print len(args()), len(lines())
for i in range(40):
    tmp = upper(str(i))
print args(), lines(), arg(1), trim("  ok")`;
  agree(
    t,
    source,
    "2 3\n[a, b] [one, , three] b ok\n",
    ["a", "b"],
    "one\r\n\nthree\n",
  );
});

test("list and map loop variables survive replacement of the entire source", (t) => {
  const source = `items = words("old " + "words")
for item in items:
    items = ["changed"]
    print upper(item)
m = {lower("RED"): 1, lower("BLUE"): 2}
for key in m:
    m = {}
    print upper(key)`;
  agree(t, source, "OLD\nWORDS\nRED\nBLUE\n");
});

test("a source runtime fault still reports its original file and line", (t) => {
  const source = {
    source: "from lib import bad\nprint bad(0)",
    modules: {
      "lib.yavr": "pub fn bad(n):\n    text = str(n)\n    return len(text) / n",
    },
  };
  const result = compile(t, source)();
  assert.equal(result.status, 3);
  assert.match(result.stderr, /lib\.yavr, line 3: Division by zero/);
});

test("repeated temporary lists and map iteration release all unreachable storage", (t) => {
  const source = `m = {"a": 1, "b": 2}
count = 0
for i in range(300000):
    for k in m:
        pieces = split(replace(k + " x", "x", "y"), " ")
        count += len(pieces)
print count`;
  const run = compile(t, source, { stress: false, measure: true });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "1200000\n");
  const [bytes, empty] = result.stderr.trim().split(" ").map(Number);
  assert.ok(bytes < 1024 * 1024);
  assert.equal(empty, 0);
});

test("portable libraries contain no collector or root machinery", () => {
  const library = emitC("pub fn inc(x) = x + 1", "main", true);
  assert.doesNotMatch(library, /YRoot|gc_poll|trace_text|allocate\(/);
});
