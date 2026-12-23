// The five programs decide what the language needs next. Each must work the
// same way in the interpreter, through the CLI and as a native executable.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execute, prepare } from "./docs/yavr.mjs";
import { build } from "./native.mjs";

const cli = resolve("yavr");
const path = (name) => resolve("examples/programs", name + ".yavr");
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), "yavr-programs-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
// Run the same commands in two empty folders and compare everything visible.
function same(t, name, runs, files = {}) {
  const source = readFileSync(path(name), "utf8");
  const bin = join(folder(t), name);
  build(source, "main", bin);
  const results = [[process.execPath, cli, path(name)], [bin]].map(
    ([command, ...prefix]) => {
      const cwd = folder(t);
      for (const [file, text] of Object.entries(files))
        writeFileSync(join(cwd, file), text);
      return runs.map(({ args = [], input = "", keep }) => {
        const r = spawnSync(command, [...prefix, ...args], {
          cwd,
          input,
          encoding: "utf8",
          timeout: 20000,
        });
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.stderr, "");
        return r.stdout + (keep ? readFileSync(join(cwd, keep), "utf8") : "");
      });
    },
  );
  assert.deepEqual(results[1], results[0]);
  return results[0];
}
for (const name of ["todo", "sales", "logs", "calculator", "adventure"])
  test(name + " passes its own tests without warnings", () => {
    const source = readFileSync(path(name), "utf8");
    assert.match(execute(source, "test"), /^(PASS .+\n){3}$/);
    assert.deepEqual(prepare(source).warnings, []);
  });
test("todo keeps tasks in a file between runs", (t) => {
  const out = same(t, "todo", [
    { args: ["add", "Buy tea"] },
    { args: ["add", "Écrire 🌱"] },
    { args: ["done", "1"] },
    { args: ["done", "9"] },
    { args: ["remove", "1"], keep: "todo.txt" },
    { args: ["dance"] },
  ]);
  assert.equal(out[2], "1. [x] Buy tea\n2. [ ] Écrire 🌱\n");
  assert.equal(out[3], "No task 9\n");
  assert.equal(out[4], "1. [ ] Écrire 🌱\n[ ] Écrire 🌱\n");
});
test("sales reads files, quotes and bad lines", (t) => {
  const out = same(
    t,
    "sales",
    [
      {},
      { args: ["good.csv"] },
      { args: ["bad.csv"] },
      { args: ["missing.csv"] },
      { args: ["binary.csv"] },
    ],
    {
      "good.csv": 'r,a\r\n"B ""x""",7\r\nA,1.5\r\n',
      "bad.csv": "r,a\nA,ten\n",
      "binary.csv": Buffer.from([0xff, 0xfe, 0]),
    },
  );
  assert.equal(out[1], 'B "x"        7.00 in 1\nA            1.50 in 1\n');
  assert.equal(out[2], "Line 2 has the amount ten\n");
  assert.equal(out[3], "Cannot read missing.csv\n");
  assert.equal(out[4], "binary.csv is not UTF-8 text\n");
});
test("logs summarizes far more input than the playground accepts", (t) => {
  const rows = Array.from(
    { length: 4000 },
    (_, i) => `10.0.0.1 GET /${i % 7} ${i % 50 ? 200 : 500} ${i % 1000}`,
  ).join("\n");
  assert.ok(rows.length > 65536);
  const [first, second] = same(
    t,
    "logs",
    [{ input: rows + "\noops\n" }, { args: ["access.log"] }],
    { "access.log": rows },
  );
  assert.match(first, /^4000 requests, 1 lines skipped\n  572 \/0\n/);
  assert.match(
    first,
    /\n80 server errors\n1996 slower than 500 ms\n95% within 949 ms\n$/,
  );
  assert.match(second, /^4000 requests, 0 lines skipped\n/);
});
test("calculator evaluates each argument", (t) => {
  const [, out] = same(t, "calculator", [
    {},
    { args: ["1 + 2 * 3", "(", "-(2 - 5) / 2", "1/0"] },
  ]);
  assert.equal(
    out,
    "1 + 2 * 3 = 7.0\n( -> Expected a number\n-(2 - 5) / 2 = 1.5\n1/0 -> Division by zero\n",
  );
});
test("adventure reads one command at a time and stops when it ends", (t) => {
  const [won, unfinished] = same(t, "adventure", [
    { input: "up\r\ntake\ndown\ndown\nthis line is never read\n" },
    { input: "fly" },
  ]);
  assert.match(won, /You are out!\n$/);
  assert.match(unfinished, /I do not know how to fly\.\n$/);
});

const deep = `fn down(n: Int) -> Int:
    if n == 0:
        return 0
    return 1 + down(n - 1)
print "started"
print down(int(arg(0)))`;
test("installed programs run past the playground limits", (t) => {
  const dir = folder(t),
    file = join(dir, "main.yavr"),
    bin = join(dir, "main");
  writeFileSync(file, deep);
  build(deep, "main", bin);
  const cliRun = (...args) =>
    spawnSync(process.execPath, [cli, file, ...args], { encoding: "utf8" });
  assert.throws(() => execute({ source: deep, args: ["200"] }), {
    code: "R002",
  });
  assert.equal(cliRun("9000").stdout, "started\n9000\n");
  assert.equal(
    spawnSync(bin, ["100000"], { encoding: "utf8" }).stdout,
    "started\n100000\n",
  );
  // Output written before a fault is kept, and the fault is not a crash.
  for (const r of [
    cliRun("1000000"),
    spawnSync(bin, ["2000000000"], { encoding: "utf8" }),
  ]) {
    assert.equal(r.status, 3);
    assert.equal(r.stdout, "started\n");
    assert.match(r.stderr, /Recursion limit exceeded/);
  }
  writeFileSync(
    file,
    "total = 0\nfor i in range(200000):\n    total += i\nprint total",
  );
  assert.equal(cliRun().stdout, "19999900000\n");
});
test("files and input stay in the entry script and out of the browser", () => {
  assert.throws(() => prepare('fn f() = read_file("a")'), { code: "E105" });
  assert.throws(() => prepare('test "x":\n    assert read_line() == None'), {
    code: "E105",
  });
  assert.equal(
    execute(
      'match read_file("a") {\n    Ok(_) => { print 1 },\n    Err(e) => { print e }\n}',
    ),
    "Files are unavailable here\n",
  );
  assert.equal(
    execute({
      source: "print read_line(), lines(), read_line()",
      input: "a\nb\n",
    }),
    "Some(a) [b] None\n",
  );
});
test("warnings go to standard error, or into the JSON report", (t) => {
  const file = join(folder(t), "main.yavr");
  writeFileSync(file, "count = 1\ncoutn = 2\nprint count");
  const r = (...args) =>
    spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
  const run = r(file);
  assert.equal(run.stdout, "1\n");
  assert.match(
    run.stderr,
    /main\.yavr:2:1 W001 Unused variable coutn\. Did you mean count\?/,
  );
  assert.equal(
    JSON.parse(r("check", file, "--json").stdout).warnings[0].line,
    2,
  );
});
