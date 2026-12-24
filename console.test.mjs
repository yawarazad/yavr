import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = process.env.YAVR_CLI
  ? [process.env.YAVR_CLI]
  : [process.execPath, fileURLToPath(new URL("yavr", import.meta.url))];
const files = {
  "z.yavr": "x = 0\nprint 5 / x\n",
  "w.yavr": "fn f(a):\n\ttotla = 2\n\ttotal = a\n\treturn total\nprint f(1)\n",
  "t.yavr":
    'fn half(n) = n / 2\ntest "good":\n    assert half(4) == 2\ntest "bad":\n    assert half(4) == 3\n',
  "add.yavr": "pub fn add(a: Int, b: Int) -> Int = a + b\n",
  "ok.yavr": 'test "fine":\n    assert true\n',
};
const dir = mkdtempSync(join(tmpdir(), "yavr-console-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));
for (const [name, text] of Object.entries(files))
  writeFileSync(join(dir, name), text);
function run(args, shown) {
  const { NO_COLOR, ...env } = process.env;
  const r = spawnSync(cli[0], [...cli.slice(1), ...args], {
    cwd: dir,
    encoding: "utf8",
    env: { ...env, CLICOLOR_FORCE: shown ? "1" : "" },
  });
  return { ...r, plain: (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, "") };
}

test("help lists every command and explains each one", () => {
  const all = run([]);
  assert.equal(all.status, 0);
  assert.equal(run(["--help"]).stdout, all.stdout);
  assert.equal(run(["help"]).stdout, all.stdout);
  assert.doesNotMatch(all.stdout, /\x1b/);
  const commands = [...all.stdout.matchAll(/^ {2}([a-z]+) {2,}/gm)].map(
    ([, name]) => name,
  );
  assert.equal(commands.length, 17);
  for (const name of commands) {
    const one = run([name, "--help"]);
    assert.equal(one.status, 0, name);
    assert.match(one.stdout, new RegExp(`yavr ${name === "run" ? "" : name}`));
    if (name === "run") assert.equal(run(["help", name]).stdout, one.stdout);
  }
});
test("only an installed copy updates or removes itself", () => {
  for (const command of ["update", "uninstall"]) {
    const { status, stderr } = run([command]);
    assert.equal(status, 2);
    assert.match(stderr, /source folder|was not installed with the install/);
    assert.equal(run([command, "now"]).status, 2);
  }
});
test("a wrong command says what to write", () => {
  for (const [args, message] of [
    [["tset", "z.yavr"], /There is no command tset\. Did you mean test\?/],
    [["z"], /To run the program, write yavr z\.yavr/],
    [["--fast"], /There is no option --fast/],
    [["help", "bild"], /Did you mean build\?/],
    [["build", "z.yavr", "--targt", "app"], /build has no option --targt/],
    [["remove"], /yavr remove PACKAGE/],
  ]) {
    const { status, stderr, stdout } = run(args);
    assert.equal(status, 2, args.join(" "));
    assert.equal(stdout, "");
    assert.match(stderr, message);
  }
  assert.deepEqual(JSON.parse(run(["tset", "--json"]).stderr), {
    code: "E000",
    message:
      "There is no command tset. Did you mean test?\nSee every command with yavr help",
  });
});
test("a terminal shows the source line and other readers get plain text", () => {
  assert.equal(run(["z.yavr"]).stderr, "z.yavr:2:7 R001 Division by zero\n");
  const shown = run(["z.yavr"], true);
  assert.equal(
    shown.plain,
    "z.yavr:2:7 R001 Division by zero\n  2 | print 5 / x\n    |       ^\n",
  );
  assert.match(shown.stderr, /\x1b\[1;31mR001/);
  assert.match(
    run(["check", "w.yavr"], true).plain,
    / {2}2 \| \ttotla = 2\n {4}\| \t\^{5}\n/,
  );
});
test("test results end with a count in a terminal", () => {
  assert.equal(run(["test", "ok.yavr"]).stdout, "PASS fine\n");
  assert.match(
    run(["test", "ok.yavr"], true).plain,
    /^PASS fine\n\n1 passed in \d+(\.\d)? m?s\n$/,
  );
  const failed = run(["test", "t.yavr"], true);
  assert.equal(failed.status, 1);
  assert.match(failed.plain, /5 \| {5}assert half\(4\) == 3\n {4}\| {5}\^/);
  assert.match(failed.plain, /1 failed, 1 passed in/);
});
test("new and build say what was made and what to do next", () => {
  const made = run(["new", "hello"], true).plain;
  assert.match(made, /^Created hello\n/);
  assert.match(made, /yavr hello.main\.yavr +Run it/);
  const built = run(["build", "add.yavr", "--target", "wasm"], true).plain;
  assert.match(
    built,
    /^Built add\.wasm {2}WebAssembly module · \d+ bytes · \d+ ms\n$/,
  );
  assert.equal(
    run(["build", "add.yavr", "--target", "wasm", "-o", "b.wasm"]).stdout,
    "Built b.wasm\n",
  );
});
