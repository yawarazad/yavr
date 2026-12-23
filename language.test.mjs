import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepare, execute } from "./docs/yavr.mjs";
import { textFunctions } from "./docs/standard.mjs";
import { build } from "./native.mjs";
const run = (args, input = "") =>
  spawnSync(process.execPath, ["yavr", ...args], {
    input,
    encoding: "utf8",
    timeout: 5000,
  });
function native(t, project) {
  const dir = mkdtempSync(join(tmpdir(), "yavr-six-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const exe = join(dir, "test");
  build(project, "main", exe);
  return spawnSync(exe, project.args ?? [], {
    input: project.input ?? "",
    encoding: "utf8",
    timeout: 4000,
  });
}
const programs = [
  [
    "new scope and reevaluated guard",
    `fn positive(x) = x > 0
n = 4
while positive(n):
    square = n * n
    n -= 1
    if square == 9:
        continue
    print square`,
    "16\n4\n1\n",
  ],
  ["never run a false loop", "while false { print 5 }\nprint 6", "6\n"],
  [
    "else if chain",
    `for n in [1, 2, 3, 4]:
  if n == 1:
    print "one"
  else if n == 2:
    print "two"
  else if n == 3:
    print "three"
  else:
    print "other"`,
    "one\ntwo\nthree\nother\n",
  ],
  [
    "break exits a loop through match",
    `for x in ["1", "2", "", "4"]:
  match parse_int(x) {
    Some(n) => { print n },
    None => { break }
  }
print "done"`,
    "1\n2\ndone\n",
  ],
  [
    "continue through match and return through loop",
    `fn read(items):
    for item in items:
        match parse_int(item) {
          Some(n) => { return n },
          None => { continue }
        }
    return 0
print read(["", "oops", "42"])`,
    "42\n",
  ],
  [
    "break in nested loops",
    `for x in range(3):
    y = 0
    while true:
        y += 1
        if y > 2:
            break
        if x == 1:
            continue
        print x, y`,
    "0 1\n0 2\n2 1\n2 2\n",
  ],
  [
    "break in outer range",
    `for x in range(8):
    if x == 3:
        break
    print x`,
    "0\n1\n2\n",
  ],
  ["braced loops", "n = 2\nwhile n > 0 { n -= 1 }\nprint n", "0\n"],
  [
    "ASCII whitespace, case, UTF-8 and literals",
    String.raw`print trim("  \t🍊\n ")
print lower("HELLO, CAFÉ"), upper("café 海")
print words(" \thello  世界\r\n ok ")
print len(words("   "))
print join(words(""),",") == ""`,
    "🍊\nhello, cafÉ CAFé 海\n[hello, 世界, ok]\n0\ntrue\n",
  ],
  [
    "split preserves empty fields and literal Unicode delimiters",
    `items = split("|x||", "|")
print len(items), join(items, "/")
print join(split("ár🌿海🌿", "🌿"), "---")
print len(split("", "xyz")), len(split("aaa","aa")), join([], "-") == ""`,
    "4 /x//\nár---海---\n1 2 true\n",
  ],
  [
    "replace is literal, nonoverlapping and nonrecursive",
    `print replace("aaa", "aa", "x")
print replace("apple", "p", "$&")
print replace("a+b+c", "+", "")
print replace("x","x","xxx")`,
    "xa\na$&$&le\nabc\nxxx\n",
  ],
  [
    "prefix suffix and substring",
    `print contains("a🍊b", "🍊"), contains("Hi", "hi")
print starts_with("hi","h"), ends_with("hi","i"), ends_with("hi","abc")
print starts_with("", ""), ends_with("", ""), contains("", "")`,
    "true false\ntrue true false\ntrue true true\n",
  ],
  [
    "safe decimal parsing",
    `for s in ["0", "+14", "-9223372036854775808", "9223372036854775807", "9223372036854775808", " 1", "", "-", "1.2", "1e4"]:
  print parse_int(s)`,
    "Some(0)\nSome(14)\nSome(-9223372036854775808)\nSome(9223372036854775807)\nNone\nNone\nNone\nNone\nNone\nNone\n",
  ],
  [
    "shadowing a built-in stays compatible",
    "fn trim(n) = n + 1\nprint trim(41)",
    "42\n",
  ],
  [
    "helpers with inferred text signatures",
    `fn normalize(s) = lower(trim(s))
fn list(s) = split(s, ",")
print normalize("  HI "), join(list("a,b,c"), "+")`,
    "hi a+b+c\n",
  ],
  [
    "filter piped text",
    readFileSync("examples/filter.yavr", "utf8"),
    "red\nblue\n",
    " red\r\n\n# skip\n blue\nstop\nyellow",
  ],
];
for (const [name, source, expected, input] of programs)
  test(name, (t) => {
    const project = { source, input };
    assert.equal(execute(project), expected);
    const result = native(t, project);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, expected);
  });
for (const [name, source, code] of [
  ["break outside loop", "break", "E106"],
  ["continue outside loop", "if true:\n  continue", "E106"],
  [
    "cannot escape caller loop",
    "fn stop():\n  break\nwhile false:\n  stop()",
    "E106",
  ],
  [
    "unreachable after continue",
    "while true:\n    continue\n    print 1",
    "E106",
  ],
  ["nonboolean guard", "while 1:\n  break", "E102"],
  [
    "while does not guarantee return",
    "fn f(x):\n  while x > 0:\n    return 1\nprint f(2)",
    "E106",
  ],
  ["loop scope", "while false:\n  hidden = 2\nprint hidden", "E101"],
  ["bounded interpreter", "while true {}", "R002"],
  ["wrong list element", 'print join([1], ",")', "E102"],
  ["wrong text parameter", 'print contains(3, "h")', "E102"],
  ["wrong count", 'print split("a")', "E102"],
  ["empty separator", 'print split("abc", "")', "R003"],
  ["empty search", 'print replace("x", "", "z")', "R003"],
  [
    "oversized output",
    'print replace("aaaaaa","a","' + "z".repeat(10000) + '")',
    "R002",
  ],
])
  test(name, (t) => {
    assert.throws(() => execute(source), { code });
    if (code === "R003") assert.equal(native(t, { source }).status, 3);
    if (name === "oversized output")
      assert.equal(native(t, { source }).stdout.length, 60001);
  });
test("all standard signatures are enforced", () => {
  for (const [name] of textFunctions)
    assert.throws(() => execute("print " + name + "()"), { code: "E102" });
});
test("inspecting never runs user code or reads standard input", () => {
  const project = {
    file: "demo.yavr",
    source: `from util import tidy as clean, Color
print clean("Ok")
print lines()
while true {}
test "later":
    assert false`,
    modules: {
      "util.yavr": `pub enum Color { Red, Green }
pub fn tidy(s) = lower(s)
fn sample() = Color.Red`,
    },
    input: () => {
      throw Error("read input");
    },
  };
  const info = prepare(project).inspect();
  assert.equal(info.schema, 1);
  assert.equal(info.entry, "demo.yavr");
  assert.equal(info.files.length, 2);
  const [main, util] = info.files;
  assert.deepEqual(main.imports[0].names[0], { name: "tidy", alias: "clean" });
  assert.equal(main.tests[0].line, 5);
  assert.equal(main.functions[0].script, true);
  assert.deepEqual(util.enums[0].cases, ["Red", "Green"]);
  assert.equal(util.functions[0].parameters[0].type, "Text");
  assert.equal(util.functions[0].line, 2);
  assert.equal(util.functions[0].public, true);
  assert.equal(util.functions[1].public, false);
  assert.equal(util.functions[1].result, "util.Color");
  assert.doesNotMatch(JSON.stringify(info), /::|assert false/);
  assert.match(execute(project, "inspect"), /pub fn tidy\(s: Text\) -> Text/);
});
test("inspect CLI returns JSON for imported projects", () => {
  const output = run(["inspect", "examples/hello_app/main.yavr", "--json"]);
  assert.equal(output.status, 0, output.stderr);
  const data = JSON.parse(output.stdout);
  assert.equal(data.files[1].functions[0].result, "Text");
  assert.equal(data.files[1].tests[0].name, "greeting");
});
test("inspect reports static errors at the original position", () => {
  const r = run(["inspect", "-", "--json"], "print trim(1)");
  assert.equal(r.status, 2);
  assert.equal(JSON.parse(r.stderr).column, 12);
});
test("machine-readable test success and failure", () => {
  const pass = run(["test", "examples/slug.yavr", "--json"]);
  assert.equal(pass.status, 0, pass.stderr);
  assert.deepEqual(JSON.parse(pass.stdout).tests, [
    { name: "extra spaces", passed: true },
  ]);
  const fail = run(
    ["test", "-", "--json"],
    'test "ok":\n  assert true\ntest "bad":\n  assert false',
  );
  assert.equal(fail.status, 1);
  const error = JSON.parse(fail.stderr);
  assert.equal(error.code, "T001");
  assert.equal(error.tests[0].passed, true);
  assert.equal(error.tests[1].passed, false);
  assert.equal(error.tests[1].line, 4);
});
