import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { execute, prepare, compare } from "./docs/yavr.mjs";
import { build } from "./native.mjs";

const scripts = [
  ["single line", 'print "Hello, world!"', "Hello, world!"],
  [
    "comments and strings",
    "# example\nprint 'one # two', \"//\" // end",
    "one # two //",
  ],
  ["integer and boolean", "print 2 + 3, 9 > 7", "5 true"],
  [
    "parentheses",
    'print (2 + 3) * 4, 5\nprint("words", false)',
    "20 5\nwords false",
  ],
  [
    "implicit bindings",
    "x = 9\nx -= 5\nx *= 7\nx /= 2\nx %= 8\nx += 2\nprint x",
    "8",
  ],
  ["text and Unicode length", 'a = "🌏"\na += "!"\nprint a, len(a)', "🌏! 2"],
  ["expression function", "fn area(w, h) = w * h\nprint area(4, 7)", "28"],
  ["calls in either order", 'print add("a", "b")\nfn add(a, b) = a + b', "ab"],
  [
    "console effects through calls",
    'fn hello(x):\n  greet(x)\nfn greet(y):\n  print y\nhello("Hello")',
    "Hello",
  ],
  [
    "recursive inference",
    "fn fib(n):\n    if n < 2:\n        return n\n    return fib(n-1) + fib(n-2)\nprint fib(10)",
    "55",
  ],
  [
    "nested blocks",
    'for n in range(3):\n  if n > 0:\n    if n == 1:\n      print "one"\n    else:\n      print "two"\n  else:\n    print "zero"\nprint "done"',
    "zero\none\ntwo\ndone",
  ],
  ["scoped shadow prevention", "n = 2\nif true:\n    n = 7\nprint n", "7"],
  [
    "iteration snapshot",
    "xs = [1,2]\nfor x in xs:\n  xs = [7]\n  print x\nprint xs",
    "1\n2\n[7]",
  ],
  [
    "nested lists",
    "xs = [[1, 2], [3]]\nprint len(xs), xs == [[1, 2], [3]], xs != [[1], [3]]\nprint xs.get(0), xs.get(-1), xs.get(2)",
    "2 true true\nSome([1, 2]) None None",
  ],
  [
    "returning lists",
    "fn pair(a,b) = [a,b]\nprint pair(1, 2), sum(pair(3,4))",
    "[1, 2] 7",
  ],
  [
    "nested options",
    'xs = [Some(["a", "b"]), None]\nprint xs, xs == [Some(["a","b"]),None]',
    "[Some([a, b]), None] true",
  ],
  [
    "list of results",
    'let xs: List<Result<Int, Text>> = [Ok(3), Err("oops")]\nprint xs',
    "[Ok(3), Err(oops)]",
  ],
  [
    "explicit signatures",
    'fn main() -> Unit uses {ConsoleWrite} { print("classic") }',
    "classic",
  ],
  ["custom sum", "fn sum(n: Int) -> Int {return n * 3}\nprint sum(8)", "24"],
  ["empty list with context", "print sum([])", "0"],
];
for (const [name, source, output] of scripts)
  test(name, () => assert.equal(execute(source), output + "\n"));
for (const [name, source, code, line] of [
  ["indented body", "if true:\nprint 2", "E001", 2],
  ["bad dedent", "if true:\n    print 1\n  print 2", "E001", 3],
  ["unknown variable", "print unknown", "E101", 1],
  ["mixed types", "n = 3\nn = false", "E102", 2],
  ["explicit immutable", "let a = 2\na += 1", "E103", 2],
  ["unbound update", "n += 1", "E101", 1],
  ["duplicate entry", "print 1\nfn main() {}", "E101", 1],
  ["bad sum", 'print sum(["a"])', "E102", 1],
  ["invalid length", "print len(3)", "E102", 1],
  ["empty print", "print", "E001", 1],
  ["outside scope", "if true:\n    local = 2\nprint local", "E101", 3],
  ["ambiguous parameter", "fn echo(x) = x", "E102", 1],
  ["conflicting calls", 'fn twice(x) = x * 2\nprint twice("hi")', "E102", 2],
  [
    "inferred function with missing result",
    "fn abs(x):\n  if x >= 0:\n    return x",
    "E106",
    1,
  ],
  [
    "inferred print in test",
    'fn show(n):\n  print n\ntest "quiet":\n  show(1)',
    "E105",
    4,
  ],
  [
    "legacy explicit effect rules",
    'fn silent() -> Unit { greet("Hi") }\nfn greet(x):\n  print x',
    "E105",
    1,
  ],
  ["recursive type", "fn nest(x) = nest([x])", "E102", 1],
  ["sum overflow", "print sum([9223372036854775807, 1])", "R001", 1],
  ["output bound", 'print "' + "a".repeat(20001) + '"', "R002", 1],
  ["text bound", 'a = "' + "z".repeat(27000) + '"\na += a', "R002", 2],
])
  test(name, () => assert.throws(() => execute(source), { code, line }));

test("tests do not run script statements", () =>
  assert.equal(
    execute('print "skip"\ntest "ok":\n  assert 1 == 1', "test"),
    "PASS ok\n",
  ));
test("comparison infers pure numerics and rejects implicit effects", () => {
  const f = "fn scale(n) = n * 2";
  assert.equal(prepare(f).invoke("scale", 5), 10n);
  assert.throws(
    () => compare(f, "fn scale(n):\n  print n\n  return n * 2", "scale", 0, 5),
    { code: "E102" },
  );
});
test("CLI accepts a filename and stdin", () => {
  for (const file of ["examples/hello.yavr", "-"]) {
    const p = spawnSync(process.execPath, ["yavr", file], {
      input: 'print "Hello, world!"',
      encoding: "utf8",
    });
    assert.equal(p.status, 0, p.stderr);
    assert.equal(p.stdout, "Hello, world!\n");
  }
});
test("every example and syntax sample has identical interpreted and native output", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "yavr-scripts-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sources = readdirSync("examples")
    .filter((n) => n.endsWith(".yavr"))
    .map((name) => readFileSync("examples/" + name, "utf8"));
  for (const [i, src] of [...sources, ...scripts.map((a) => a[1])].entries()) {
    const binary = join(dir, "case" + i);
    build(src, "main", binary);
    const result = spawnSync(binary, [], { encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, 0, src + "\n" + result.stderr);
    assert.equal(result.stdout, execute(src), src);
  }
});
