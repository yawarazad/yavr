import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { prepare, execute } from "./docs/yavr.mjs";
import { emitWasm } from "./docs/wasm.mjs";
import { build } from "./native.mjs";

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), "yavr portable "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const run = (bin, args = [], options = {}) =>
  spawnSync(bin, args, { encoding: "utf8", timeout: 15000, ...options });
const cli = (...args) => run(process.execPath, ["yavr", ...args]);
function success(p) {
  assert.equal(p.status, 0, p.stderr || p.error?.message);
  return p.stdout;
}
const source = (name) => readFileSync("examples/" + name + ".yavr", "utf8");
function web(project) {
  const module = new WebAssembly.Module(emitWasm(project));
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  return new WebAssembly.Instance(module).exports;
}

test("public names survive source reordering, imports and private helpers", () => {
  const project = {
    source:
      "from math import double as twice\nfn hidden(a) = a + 3\npub fn total(n) = twice(hidden(n))",
    modules: { "math.yavr": "pub fn double(n) = n * 2" },
  };
  for (const s of ["", "fn private(x) = x * 3\n"]) {
    const api = web({
      ...project,
      source: project.source.replace("fn hidden", s + "fn hidden"),
    });
    assert.deepEqual(Object.keys(api), ["total"]);
    assert.equal(api.total(4n), 14n);
  }
});
test("web and native reject unsupported portable code with a location", () => {
  for (const text of [
    "fn private(n) = n + 1",
    "pub fn text(n: Int) = str(n)",
    "pub fn logo(n: Int) = len(str(n))",
    "pub fn odd(n) = helper(n)\nfn helper(n: Int) = len(str(n))",
    "pub fn log(n: Int):\n    print n\n    return 1",
    "pub fn ok(n) = n + 1\nprint 3",
    "pub fn recur(n: Int) -> Int = recur(n)",
  ]) {
    for (const target of [
      "wasm",
      ...(process.platform === "linux" ? ["lib"] : []),
    ]) {
      const p = run(
        process.execPath,
        ["yavr", "build", "-", "--target", target, "-o", "unused", "--json"],
        { input: text },
      );
      assert.equal(p.status, 2, text);
      const error = JSON.parse(p.stderr);
      assert.equal(error.code, "E202", text + " " + p.stderr);
      assert.ok(error.line >= 1 && error.column >= 1);
    }
  }
});
test("all signed operations, extremes, traps and short circuiting", () => {
  const api = web(`pub fn add(a,b) = a + b
pub fn sub(a,b) = a - b
pub fn mul(a,b) = a * b
pub fn quot(a,b) = a / b
pub fn rem(a,b) = a % b
pub fn neg(n) = -n
pub fn minimum() = -9223372036854775808
pub fn check(n) = (n == 0 or 5 / n > 0) and not (n != 0 and n < 0)`);
  const min = -(1n << 63n),
    max = ~min;
  assert.equal(api.minimum(), min);
  assert.equal(api.check(0n), 1n);
  assert.equal(api.check(-1n), 0n);
  const ns = [
    min,
    min + 1n,
    -4294967296n,
    -65n,
    -64n,
    -2n,
    -1n,
    0n,
    1n,
    2n,
    63n,
    64n,
    4294967296n,
    max - 1n,
    max,
  ];
  for (const a of ns) {
    if (a === min) assert.throws(() => api.neg(a), WebAssembly.RuntimeError);
    else assert.equal(api.neg(a), -a);
    for (const b of ns) {
      const expectations = {
        add: a + b,
        sub: a - b,
        mul: a * b,
        quot: b ? a / b : null,
        rem: b ? a % b : null,
      };
      for (const [op, expected] of Object.entries(expectations)) {
        const call = () => api[op](a, b);
        if (expected === null || expected < min || expected > max)
          assert.throws(call, WebAssembly.RuntimeError);
        else assert.equal(call(), expected, op + " " + a + " " + b);
      }
    }
  }
});
test("WebAssembly loops preserve continue, break, lexical scope and bound evaluation", () => {
  const src = `pub fn count(n):
    result = 0
    limit = n
    for i in range(limit):
        limit = 0
        if i % 2 == 0:
            continue
        if i > 11:
            break
        x = i
        while x > 0:
            x -= 1
            if x == 3:
                continue
            if x == 1:
                break
            result += x
    return result`;
  const api = web(src);
  for (let n = -2; n < 35; n++)
    assert.equal(api.count(BigInt(n)), prepare(src).invoke("count", n));
});
test("input declarations validate command options, help and JSON Schema in both runners", (t) => {
  const dir = temporary(t);
  for (const [name, args, expected] of [
    ["repeat", ["Hi", "--times", "2", "--loud"], "HI\nHI\n"],
    ["slugify", ["My New Page", "--separator", "_"], "my_new_page\n"],
  ]) {
    const src = source("commands/" + name),
      exe = join(dir, name);
    build(src, "main", exe);
    const inputs = prepare(src).inspect().inputs;
    assert.equal(inputs.required.length, 1);
    assert.equal(inputs.additionalProperties, false);
    assert.equal(execute({ source: src, args }), expected);
    for (const values of [
      args,
      ["--help"],
      ["--schema"],
      ["--", "--help"],
      ["hello"],
    ]) {
      const out = execute({ source: src, args: values });
      assert.equal(success(run(exe, values)), out);
      if (values[0] === "--schema") assert.deepEqual(JSON.parse(out), inputs);
    }
    for (const bad of [
      [],
      ["a", "b"],
      ["--bad"],
      ["a", args[1]],
      ["a", ...args.slice(1), ...args.slice(1)],
      ...(name === "repeat"
        ? [
            ["x", "--times", "1.2"],
            ["x", "--times", "9223372036854775808"],
          ]
        : []),
    ]) {
      assert.throws(() => execute({ source: src, args: bad }), {
        code: "R004",
      });
      assert.equal(run(exe, bad).status, 3);
    }
  }
});
test("input stays contextual and declarations are checked", () => {
  assert.equal(execute('input = "ok"\nprint input'), "ok\n");
  assert.equal(execute("fn input(x) = x + 1\nprint input(2)"), "3\n");
  for (const invalid of [
    "input a\ninput a",
    "input a = 1\ninput b",
    "input help = false",
    "input x = true",
    "input n = 9007199254740992",
    'print "hi"\ninput title',
  ])
    assert.throws(() => prepare(invalid));
});
test("default entry and CLI diagnostics work in the project directory", (t) => {
  const dir = temporary(t);
  const local = (...args) =>
    run(process.execPath, [resolve("yavr"), ...args], { cwd: dir });
  writeFileSync(join(dir, "main.yavr"), 'print "ok"');
  assert.equal(success(local("run")), "ok\n");
  assert.equal(success(local("check")), "OK\n");
  assert.ok(JSON.parse(success(local("doctor", "--json"))).version);
});
test("building a WebAssembly file cannot overwrite existing data", (t) => {
  const file = join(temporary(t), "signal.wasm");
  const args = [
    "build",
    "examples/portable/signal.yavr",
    "--target",
    "wasm",
    "-o",
    file,
  ];
  success(cli(...args));
  assert.deepEqual(
    new Uint8Array(readFileSync(file)),
    emitWasm(source("portable/signal")),
  );
  writeFileSync(file, "keep me");
  assert.equal(cli(...args).status, 2);
  assert.equal(readFileSync(file, "utf8"), "keep me");
});
test(
  "native shared libraries match web results for 4,608 moves, 9 levels and 13,130 bills",
  { skip: process.platform !== "linux" },
  (t) => {
    const dir = temporary(t),
      native = [],
      api = {};
    const files = ["signal", "split"];
    for (const name of files) {
      const src = source("portable/" + name);
      assert.match(execute(src, "test"), /^PASS/);
      const file = join(dir, name + ".so");
      success(
        cli(
          "build",
          "examples/portable/" + name + ".yavr",
          "--target",
          "lib",
          "-o",
          file,
        ),
      );
      native.push(file);
      Object.assign(api, web(src));
    }
    const inputs = [],
      expected = [];
    const arity = { tap: 2, lit: 2, won: 1, start: 1, tip: 2, share: 4 };
    const names = Object.keys(arity);
    function check(name, args, value) {
      assert.equal(
        api[name](...args.map(BigInt)),
        BigInt(value),
        name + "(" + args + ")",
      );
      inputs.push(
        [names.indexOf(name), ...args, ...Array(4 - args.length).fill(0)].join(
          " ",
        ),
      );
      expected.push(String(value));
    }
    for (let board = 0; board < 512; board++) {
      check("won", [board], Number(board === 511));
      for (let i = 0; i < 9; i++) {
        let mask = 0;
        for (let j = 0; j < 9; j++)
          if (
            Math.abs((i % 3) - (j % 3)) +
              Math.abs(Math.floor(i / 3) - Math.floor(j / 3)) <=
            1
          )
            mask |= 1 << j;
        check("lit", [board, i], (board >> i) & 1);
        check("tap", [board, i], board ^ mask);
      }
    }
    for (let level = 1; level <= 9; level++) {
      let board = 511n;
      for (let i = 0; i < level; i++)
        board = api.tap(board, BigInt((4 + i * 5) % 9));
      check("start", [level], Number(board));
    }
    for (const bill of [
      0, 1, 5, 10, 99, 101, 105, 999, 1000, 4250, 12345, 999999, 9999999,
    ])
      for (let percent = 0; percent <= 100; percent++)
        for (let people = 1; people <= 10; people++) {
          const tip = Math.floor((bill * percent + 50) / 100),
            total = bill + tip;
          check("tip", [bill, percent], tip);
          for (let i = 0; i < people; i++)
            check(
              "share",
              [bill, percent, people, i],
              Math.floor(total / people) + Number(i < total % people),
            );
        }
    const harness = join(dir, "verify.c"),
      bin = join(dir, "verify");
    writeFileSync(
      harness,
      `#include <stdint.h>
#include <stdio.h>
#include <inttypes.h>
${names.map((n) => "int32_t yavr_" + n + "(" + "int64_t,".repeat(arity[n]) + "int64_t*);").join("\n")}
int main(void){
  int op,a,b,c,d; int64_t out=33;
  if(yavr_share(10,0,0,0,&out)!=1 || out!=33 || yavr_tip(INT64_MAX,2,&out)!=1 || out!=33 || yavr_lit(0,0,NULL)!=2)return 3;
  while(scanf("%d%d%d%d%d",&op,&a,&b,&c,&d)==5){
    switch(op){
    ${names.map((n, i) => "case " + i + ": if(yavr_" + n + "(" + "a,b,c,d,".slice(0, 2 * arity[n]) + "&out))return 4;break;").join("\n")}
    default:return 5;
    }
    printf("%" PRId64 "\\n",out);
  }
  return 0;
}`,
    );
    success(run(process.env.CC || "cc", [harness, ...native, "-o", bin]));
    const result = success(
      run(bin, [], { input: inputs.join("\n") + "\n", maxBuffer: 8_000_000 }),
    )
      .trim()
      .split("\n");
    assert.equal(result.length, expected.length);
    for (let i = 0; i < expected.length; i++)
      assert.equal(result[i], expected[i], inputs[i]);
  },
);
