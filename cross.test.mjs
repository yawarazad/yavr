import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  readdirSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { main } from "./cli.mjs";
import { emitHeader, emitC } from "./compiler.mjs";
import { emitWasm } from "./docs/wasm.mjs";
import { targets } from "./toolchain/source-targets.mjs";

const linux = process.platform === "linux";
const onLinux = { skip: !linux };
const run = (args, opts = {}) =>
  spawnSync(process.execPath, ["yavr", ...args], {
    encoding: "utf8",
    timeout: 18000,
    ...opts,
  });
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), "yavr checks "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function success(p) {
  assert.equal(p.status, 0, p.stderr);
  return p.stdout;
}
const flags = ["--targets", "native,wasm"];
const split = "examples/portable/split.yavr";
const signal = "examples/portable/signal.yavr";
const source = (path) => readFileSync(path, "utf8");
const host = {
  platform: "linux",
  cc: "cc",
  hasCompiler: () => true,
  readText: () => undefined,
  read: source,
  targets,
  wasmEngine: "V8",
};
const json = (response, code = 0) => {
  assert.equal(response.code, code, response.text);
  return JSON.parse(response.text);
};

test(
  "real native and web workers cover each exported call in test order",
  onLinux,
  () => {
    for (const [file, counts] of [
      [signal, [1, 2, 3]],
      [split, [2, 1]],
    ]) {
      const report = JSON.parse(
        success(run(["test", file, ...flags, "--json"])),
      );
      assert.deepEqual(
        report.tests.map((t) => t.calls),
        counts,
      );
      const n = counts.reduce((a, b) => a + b);
      assert.equal(report.coveredTests, counts.length);
      assert.deepEqual(report.checked, { native: n, wasm: n });
    }
  },
);
test(
  "replay reproduces a changed result and names its source location",
  onLinux,
  () => {
    // The perturbation lives only in this test host. Both workers actually run.
    const altered = {
      ...host,
      targets(...args) {
        const pair = targets(...args);
        pair[1] = pair[1].replace(/^334\n/, "333\n");
        return pair;
      },
    };
    const report = json(main(["test", split, ...flags, "--json"], altered), 1);
    assert.equal(report.kind, "target-mismatch");
    assert.equal(report.type, "Int");
    assert.equal(report.function, "share");
    assert.deepEqual(
      [report.file, report.line, report.column],
      ["split.yavr", 12, 12],
    );
    assert.deepEqual(report.arguments, ["1000", "0", "3", "0"]);
    assert.deepEqual(report.actual, { native: "334", wasm: "333" });
    assert.deepEqual(report.different, ["wasm"]);
    assert.deepEqual(
      json(main([...report.replay, "--json"], altered), 1),
      report,
    );
    assert.equal(json(main([...report.replay, "--json"], host)).calls, 1);
    assert.match(
      main(report.replay, altered).text,
      /share\(1000, 0, 3, 0\) expected 334/,
    );
  },
);
test(
  "inspect, type and link once, including helpers, imported functions and partially covered tests",
  onLinux,
  () => {
    const reads = [];
    const project = {
      "main.yavr": `from maths import twice
pub fn step(n) = twice(n) + 1
fn through_helper(n) = step(n) + 1
test "use a helper":
    assert through_helper(3) == 8
test "private test":
    assert 2 == 2`,
      "maths.yavr": "pub fn twice(n) = n * 2",
    };
    const r = json(
      main(["test", ...flags, "--json"], {
        ...host,
        read: (f) => {
          reads.push(f);
          return project[f];
        },
      }),
    );
    assert.deepEqual(reads, ["main.yavr", "maths.yavr"]);
    assert.equal(r.tests.length, 2);
    assert.equal(r.coveredTests, 1);
    assert.equal(r.calls, 1);
    assert.equal(r.tests[1].calls, 0);
  },
);
test(
  "booleans, signed bounds, early returns, nested calls and short circuiting",
  onLinux,
  () => {
    const text = `pub fn minimum() = -9223372036854775808
pub fn guarded(x) = x == 0 or 20 / x > 3
pub fn identity(x: Int) = x
pub fn rem(x) = x % -1
test "limits":
    assert identity(minimum()) == minimum()
    assert identity(9223372036854775807) == 9223372036854775807
    assert rem(minimum()) == 0
    assert guarded(0)
    assert not guarded(9)`;
    const project = { ...host, read: () => text };
    const r = json(main(["test", "sample.yavr", ...flags, "--json"], project));
    assert.deepEqual(r.checked, { native: 8, wasm: 8 });
    const bad = json(
      main(
        [
          "test",
          "sample.yavr",
          ...flags,
          "--case",
          "limits",
          "--call",
          "7",
          "--json",
        ],
        {
          ...project,
          targets: () => ["1\n", "0\n"],
        },
      ),
      1,
    );
    assert.equal(bad.expected, "true");
    assert.deepEqual(bad.actual, { native: "true", wasm: "false" });
    assert.equal(bad.call, 7);
  },
);
test("zero coverage, assertions, unsupported code, missing tools and invalid options never compile", () => {
  let count = 0;
  const cases = [
    ['pub fn val(n) = n + 1\ntest "none":\n    assert true', flags, 2, "E203"],
    [
      'pub fn val(n) = n + 1\ntest "fail":\n    assert val(2) == 0',
      flags,
      1,
      "T001",
    ],
    [
      'pub fn div(n) = 10 / n\ntest "fault":\n    assert div(0) == 0',
      flags,
      3,
      "R001",
    ],
    ["pub fn nope(n) = [n+1]", flags, 2, "E202"],
    ['pub fn text() = "世界"', flags, 2, "E202"],
    [source(split), [...flags, "--case", "unknown"], 2, "E203"],
    [source(split), [...flags, "--call", "1"], 2, "E203"],
    [
      source(split),
      [...flags, "--case", "three people share ten dollars", "--call", "3"],
      2,
      "E203",
    ],
    [source(split), [...flags, "--timeout-ms", "0"], 2, "E203"],
    [source(split), ["--targets", "native"], 2, "E203"],
    [source(split), ["--targets", "wasm,wasm"], 2, "E203"],
  ];
  for (const [src, opts, code, id] of cases) {
    const result = main(["test", "file.yavr", ...opts, "--json"], {
      ...host,
      read: () => src,
      targets: () => {
        count++;
      },
    });
    assert.equal(json(result, code).code, id, result.text);
  }
  assert.equal(count, 0);
  const r = json(
    main(["test", split, ...flags, "--json"], {
      ...host,
      hasCompiler: () => false,
    }),
    2,
  );
  assert.match(r.message, /GCC or Clang/);
});
test("raw traps and malformed results are not reported as numerical disagreements", () => {
  for (const [raw, label] of [
    ["!trap", "trap"],
    ["!missing-export", "missing-export"],
    ["!invalid-arguments", "invalid-arguments"],
    ["!timeout", "timeout"],
    ["garbage", "worker-failure"],
    ["9223372036854775808", "invalid-result"],
  ]) {
    const error = json(
      main(["test", split, ...flags, "--json"], {
        ...host,
        targets: () => ["334\n", raw + "\n"],
      }),
      3,
    );
    assert.equal(error.kind, "target-fault");
    assert.deepEqual(error.actual.wasm, { error: label });
    assert.equal(error.code, "R005");
  }
});
test(
  "workers execute a real nonterminating loop with per-call time limits",
  onLinux,
  () => {
    const endless = emitWasm(
      "pub fn cycle(n):\n    while n == 0:\n        n2 = 1\n    return 2",
    );
    const code =
      "#include <stdint.h>\nint32_t YavrProbe_cycle(int n, int64_t *a, int64_t *out){ volatile int i=1;while(i){}return 0;}";
    const out = targets(code, endless.buffer, "cycle 1 0\n", 75);
    assert.deepEqual(out, ["!timeout\n", "!timeout\n"]);
  },
);
test(
  "real worker faults distinguish absent symbols, arithmetic failures and unspecified traps",
  onLinux,
  () => {
    const bytes = emitWasm("pub fn divide(n) = 20/n");
    const c =
      "#include <stdint.h>\nint32_t YavrProbe_divide(int n,int64_t *a,int64_t *out){return 1;}";
    assert.deepEqual(targets(c, bytes.buffer, "divide 1 0\n", 1000), [
      "!arithmetic\n",
      "!trap\n",
    ]);
    assert.deepEqual(targets(c, bytes.buffer, "other 0\n", 1000), [
      "!missing-export\n",
      "!missing-export\n",
    ]);
  },
);
test(
  "the header matches both language boundaries and links a C client",
  onLinux,
  (t) => {
    const dir = temp(t),
      header = join(dir, "split.h"),
      binary = join(dir, "client"),
      so = join(dir, "split.so");
    success(run(["build", split, "--target", "header", "-o", header]));
    assert.equal(source(header), emitHeader(source(split)));
    assert.match(source(header), /YAVR_SCALAR_ABI 1/);
    success(run(["build", split, "--target", "lib", "-o", so]));
    const c =
      '#include "split.h"\nint main(void){int64_t out=0;return yavr_tip(4250,15,&out)!=0 || out!=638 || yavr_share(0,1,0,0,&out)!=1 || out!=638 || yavr_tip(0,0,0)!=2;}';
    const path = join(dir, "client.c");
    writeFileSync(path, c);
    for (const [cc, mode] of [
      [process.env.CC || "cc", "c11"],
      [process.env.CXX || "c++", "c++17"],
    ]) {
      const lang = mode === "c11" ? "c" : "c++";
      success(
        spawnSync(
          cc,
          ["-std=" + mode, "-x", lang, path, "-x", "none", so, "-o", binary],
          { encoding: "utf8" },
        ),
      );
      success(spawnSync(binary, [], { encoding: "utf8" }));
    }
    assert.equal(
      run(["build", split, "--target", "header", "-o", header]).status,
      2,
    );
    assert.throws(() => emitHeader('pub fn no() = "😄"'), { code: "E202" });
  },
);
test("ABI uses no borrowed text or collection memory, including through helpers", () => {
  for (const src of [
    'pub fn text() = "नमस्ते"',
    'pub fn values() = ["🌱"]',
    "pub fn length(n) = len([n+2])",
    "pub fn count(n) = helper(n)\nfn helper(n) = len([n+1])",
    "pub fn f(n: Int) -> Int = f(n)",
  ]) {
    for (const fn of [emitHeader, emitWasm, (s) => emitC(s, "main", true)])
      assert.throws(() => fn(src), { code: "E202" });
  }
});
test(
  "verified doctor builds and runs both targets, catches a broken CC and cleans up",
  onLinux,
  (t) => {
    const dir = temp(t);
    const command = ["doctor", "--verify", "--json"];
    const env = { ...process.env, TMPDIR: dir };
    const ok = JSON.parse(success(run(command, { env })));
    assert.deepEqual(ok.verified, ["interpreter", "native", "wasm"]);
    const p = run(command, { env: { ...env, CC: "/bin/false" } });
    assert.equal(p.status, 2);
    assert.equal(JSON.parse(p.stderr).code, "E201");
    assert.deepEqual(readdirSync(dir), []);
  },
);
