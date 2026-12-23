import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { execute, compare, prepare } from "./docs/yavr.mjs";
import { build } from "./native.mjs";
const read = (path) => readFileSync(path, "utf8");
const sample = {
  source: read("examples/hello_app/main.yavr"),
  modules: { "greetings.yavr": read("examples/hello_app/greetings.yavr") },
};
const cli = (argv, input = "") =>
  spawnSync(process.execPath, ["yavr", ...argv], {
    input,
    encoding: "utf8",
    timeout: 10000,
  });
const folder = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "yavr-project-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
};
test("two-file script and its own module tests", () => {
  assert.equal(execute(sample), "Hello, world!\n");
  assert.equal(
    execute({ ...sample, args: ["Ada Lovelace"] }),
    "Hello, Ada Lovelace!\n",
  );
  assert.equal(execute(sample, "test"), "PASS greetings.yavr / greeting\n");
});
const isolated = {
  source:
    "from one import value as first\nfrom two import value as second\nfn helper(n) = n + 8\nprint first(2), second(2), helper(2)",
  modules: {
    "one.yavr":
      "from base import id\nfn helper(n) = n * 3\npub fn value(n) = id(helper(n))",
    "two.yavr":
      "from base import id\nfn helper(n) = n * 4\npub fn value(n) = id(helper(n))",
    "base.yavr": 'pub fn id(n) = n\ntest "one copy":\n    assert id(42) == 42',
  },
};
test("local names, aliases and diamond imports", () => {
  const seen = new Set();
  const p = {
    ...isolated,
    resolve: (name) => {
      assert.ok(!seen.has(name));
      seen.add(name);
      return isolated.modules[name];
    },
  };
  assert.equal(execute(p), "6 8 10\n");
  assert.equal(execute(isolated, "test"), "PASS base.yavr / one copy\n");
  // Each name is looked up once, beside the file and among the packages.
  assert.equal([...seen].filter((n) => !n.startsWith("packages/")).length, 3);
});
const palette = {
  source:
    "from palette import Color as Shade, pick\nfn selected(n) = pick(n) == Shade.Red\nprint pick(0), selected(0), selected(1)",
  modules: {
    "palette.yavr":
      "pub enum Color { Red, Blue }\npub fn pick(n: Int) -> Color:\n  if n == 0:\n    return Color.Red\n  return Color.Blue",
  },
};
test("import an enum and its producer together", () =>
  assert.equal(execute(palette), "Color.Red true false\n"));
test("only explicitly imported entry points are callable", () => {
  assert.equal(prepare(isolated).invoke("first", 2), 6n);
  assert.throws(() => prepare(isolated).invoke("one::helper", 2), {
    code: "E102",
  });
  assert.deepEqual(
    compare(
      isolated,
      {
        ...isolated,
        modules: { ...isolated.modules, "one.yavr": "pub fn value(n) = n * 4" },
      },
      "first",
      1,
      1,
    ).changes,
    [{ input: 1, before: "3", after: "4" }],
  );
});
test("an imported file cannot call a function in the importer", () =>
  assert.throws(
    () =>
      execute({
        source: "from tools import run\nfn not_shared() = 1\nprint run()",
        modules: { "tools.yavr": "pub fn run() = not_shared()" },
      }),
    { code: "E101", file: "tools.yavr" },
  ));
for (const [label, source, body, code, file, line] of [
  ["missing module", "from util import f", undefined, "E107", "main.yavr", 1],
  [
    "private function",
    "from util import f",
    "fn f(n) = n + 1",
    "E107",
    "main.yavr",
    1,
  ],
  [
    "missing export",
    "from util import f",
    "pub fn g(n) = n + 1",
    "E107",
    "main.yavr",
    1,
  ],
  [
    "duplicate import",
    "from util import f, f",
    "pub fn f(n) = n + 1",
    "E107",
    "main.yavr",
    1,
  ],
  [
    "no executable imports",
    "from util import f",
    "pub fn f(n) = n + 1\nprint 99",
    "E107",
    "util.yavr",
    2,
  ],
  [
    "main forbidden in library",
    "from util import f",
    "pub fn f(n) = n + 1\nfn main() {}",
    "E107",
    "util.yavr",
    2,
  ],
  [
    "report type errors",
    "from util import f",
    'pub fn f(n) = n * 2\nfn g() -> Int {return "oops"}',
    "E102",
    "util.yavr",
    2,
  ],
  [
    "report syntax errors",
    "from util import f",
    "pub fn f(n) = n * 2\nfn bad( {}",
    "E001",
    "util.yavr",
    2,
  ],
  [
    "report faults",
    "from util import f\nprint f(0)",
    "pub fn f(n) = 1 / n",
    "R001",
    "util.yavr",
    1,
  ],
  [
    "cycle",
    "from util import f",
    "from main import f\npub fn f() = 1",
    "E107",
    "util.yavr",
    1,
  ],
  [
    "path traversal",
    "from ../util import f",
    "pub fn f() = 1",
    "E107",
    "main.yavr",
    1,
  ],
  [
    "collision",
    "from util import f\nfn f(n) = n",
    "pub fn f() = 1",
    "E107",
    "main.yavr",
    1,
  ],
])
  test(label, () =>
    assert.throws(
      () => execute({ source, modules: { "util.yavr": body } }, "run"),
      { code, file, line },
    ),
  );
test("cap the number of modules", () => {
  assert.throws(
    () =>
      execute({
        source: "from f0 import n",
        resolve: (name) =>
          name.startsWith("packages/")
            ? undefined
            : "from f" +
              (Number(name.slice(1, -5)) + 1) +
              " import n as other\npub fn n() = other()",
      }),
    { code: "E107", message: /32 files/ },
  );
});
test("data is read lazily and only once", () => {
  let count = 0;
  const p = {
    source: "print lines(), lines()",
    input: () => {
      count++;
      return "a\nb\n";
    },
  };
  assert.equal(execute(p, "check"), "OK\n");
  assert.equal(count, 0);
  assert.equal(execute(p), "[a, b] [a, b]\n");
  assert.equal(count, 1);
});
const inputs = [
  [
    "arguments and empty strings",
    'print args()\nprint arg(0), arg(2,"missing"), arg(-1,"fallback")',
    ["Sam Lee", ""],
    "",
    "[Sam Lee, ]\nSam Lee missing fallback\n",
  ],
  [
    "sum signed values",
    read("examples/numbers.yavr"),
    ["+3", "-17", "0002"],
    "",
    "Total -12\n",
  ],
  [
    "stdin with CRLF",
    read("examples/lines.yavr"),
    [],
    "red\r\n\r\nblue\n",
    "1. red\n2. blue\n",
  ],
  [
    "trailing line without newline",
    "print lines(),len(lines())",
    [],
    "a\n\nb",
    "[a, , b] 3\n",
  ],
  ["empty stdin", "print lines(),len(lines())", [], "", "[] 0\n"],
  ["blank line", "print len(lines())", [], "\n", "1\n"],
  [
    "conversion",
    'print str(false), str(int("-9223372036854775808")), str("a")',
    [],
    "",
    "false -9223372036854775808 a\n",
  ],
  [
    "old names",
    "from = 1\nfrom += 2\nfn arg(n) = n * 2\nprint arg(from)",
    [],
    "",
    "6\n",
  ],
];
for (const [label, source, args, input, expected] of inputs)
  test(label, () => assert.equal(execute({ source, args, input }), expected));
for (const [label, source, code] of [
  ["unknown input in pure function", "fn f(n) = int(arg(n))", "E105"],
  ["stdin in tests", 'test "no":\n    assert len(lines()) == 0', "E105"],
  ["empty arg call", "print arg()", "E102"],
  ["invalid fallback", "print arg(1, false)", "E102"],
  ["invalid str", "print str([1])", "E102"],
  ["invalid int", "print int(3)", "E102"],
  ["mixed decimal", "print int('9x')", "R003"],
  ["signed overflow", "print int('9223372036854775808')", "R001"],
  ["empty conversion", "print int('')", "R003"],
  ["input limit", "print len(lines())", "R003"],
])
  test(label, () =>
    assert.throws(() => execute({ source, input: "x".repeat(65537) }), {
      code,
    }),
  );
test("project creation is reproducible and never overwrites a folder", (t) => {
  const dir = join(folder(t), "starter");
  assert.equal(cli(["new", dir]).status, 0);
  for (const f of ["main.yavr", "greetings.yavr"])
    assert.equal(read(join(dir, f)), read("examples/hello_app/" + f));
  assert.equal(cli([join(dir, "main.yavr"), "Ada"]).stdout, "Hello, Ada!\n");
  assert.equal(
    cli(["run", join(dir, "main.yavr"), "--json", "--", "--json"]).stdout,
    JSON.stringify({ output: "Hello, --json!\n" }) + "\n",
  );
  writeFileSync(join(dir, "main.yavr"), "preserve");
  assert.equal(cli(["new", dir]).status, 2);
  assert.equal(read(join(dir, "main.yavr")), "preserve");
});
test("diagnostics preserve the module path and line for editors", (t) => {
  const d = folder(t),
    entry = join(d, "main.yavr"),
    dep = join(d, "bad.yavr");
  writeFileSync(entry, "from bad import f\nprint f()");
  writeFileSync(dep, 'pub fn f() -> Int:\n  return "oops"');
  const result = cli(["check", entry, "--json"]);
  assert.equal(result.status, 2);
  const error = JSON.parse(result.stderr);
  assert.equal(error.file, dep);
  assert.equal(error.line, 2);
  assert.equal(error.code, "E102");
});
test("imports skip symbolic links and arbitrary paths", (t) => {
  const d = folder(t),
    entry = join(d, "main.yavr");
  writeFileSync(entry, "from util import f");
  symlinkSync(entry, join(d, "util.yavr"));
  const result = cli(["check", entry, "--json"]);
  assert.equal(result.status, 2);
  assert.equal(JSON.parse(result.stderr).code, "E107");
});
test("argument and stdin transport in CLI", () => {
  assert.equal(
    cli(["examples/lines.yavr"], "abc\ndef\n").stdout,
    "1. abc\n2. def\n",
  );
  assert.equal(cli(["examples/numbers.yavr", "-10", "8"]).stdout, "Total -2\n");
  assert.equal(cli(["-", "42"], "print arg(0)").stdout, "42\n");
  assert.equal(cli(["examples/numbers.yavr", "X"]).status, 3);
  assert.equal(cli(["examples/lines.yavr"], "x".repeat(65537)).status, 0);
});
test("native programs agree on modules, arguments, enums, conversions and lines", (t) => {
  const dir = folder(t);
  let i = 0;
  function compile(p, entry = "main") {
    const file = join(dir, "bin" + i++);
    build(p, entry, file);
    return (args = [], input = "") =>
      spawnSync(file, args, { encoding: "utf8", input, timeout: 4000 });
  }
  for (const project of [sample, palette, isolated]) {
    const run = compile(project)(["Zoë"]);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, execute({ ...project, args: ["Zoë"] }));
  }
  for (const [, source, args, input, expected] of inputs) {
    const run = compile(source)(args, input);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, expected);
  }
  assert.equal(compile(isolated, "first")(["4"]).stdout, "12\n");
  const fault = compile({
    source: "from util import f\nprint f(0)",
    modules: { "util.yavr": "pub fn f(n) = 4 / n" },
  })();
  assert.equal(fault.status, 3);
  assert.match(fault.stderr, /util.yavr, line 1/);
  const stdin = compile("print len(lines())");
  assert.equal(stdin([], "x".repeat(65536)).stdout, "1\n");
  assert.equal(stdin([], "x\n".repeat(200000)).stdout, "200000\n");
  assert.equal(stdin([], "x\0").status, 3);
  const convert = compile("print int(arg(0))");
  for (const x of ["", "no", "9223372036854775808", " 1", "1.2", "+"])
    assert.equal(convert([x]).status, 3);
});
