// Experiment: build complete programs for WebAssembly from the C backend's
// output, then compare them with native executables. Set WASI_CC to a compiler
// for wasm32-wasi, for example "zig cc -target wasm32-wasi".
//   WASI_CC="..." node toolchain/wasi.mjs
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emitC } from "../compiler.mjs";
import { compileC } from "../native.mjs";

const command = process.env.WASI_CC?.split(" ").filter(Boolean);
if (!command?.length) {
  console.error('Set WASI_CC, for example "zig cc -target wasm32-wasi".');
  process.exit(2);
}
const stack = 8 * 1024 * 1024;
const dir = mkdtempSync(join(tmpdir(), "yavr-wasi-"));
const runner = join(dir, "run.mjs");
writeFileSync(
  runner,
  `import { readFileSync } from "node:fs";
import { WASI } from "node:wasi";
const [file, folder, ...args] = process.argv.slice(2);
const wasi = new WASI({ version: "preview1", args: ["program", ...args], preopens: { ".": folder } });
const module = await WebAssembly.compile(readFileSync(file));
const instance = await WebAssembly.instantiate(module, wasi.getImportObject());
process.exitCode = wasi.start(instance);
`,
);
const log = Array.from({ length: 2000 }, (_, i) => `h GET /${i % 9} 200 ${i}`);
const cases = [
  ["programs/todo", [["add", "Écrire"], ["add", "b"], ["done", "2"], []]],
  ["programs/sales", [[], ["missing.csv"]]],
  ["programs/logs", [[]], log.join("\n")],
  ["programs/calculator", [[], ["(1 + 2) * -3.5", "1/0", "("]]],
  ["programs/adventure", [[]], "up\ntake\ndown\ndown\n"],
  ["measurements", [[], ["stdin"]], "[1.25, 3e1, -2]"],
  ["prices", [[]]],
  ["measure", [[]]],
];
try {
  for (const [name, runs, input = ""] of cases) {
    const source = readFileSync("examples/" + name + ".yavr", "utf8");
    const code = emitC(source),
      base = join(dir, name.replace("/", "-"));
    writeFileSync(base + ".c", code);
    compileC(code, base);
    const start = performance.now();
    execFileSync(command[0], [
      ...command.slice(1),
      "-std=c11",
      "-O2",
      "-s",
      "-DYAVR_STACK=" + stack,
      "-Wl,-z,stack-size=" + stack,
      base + ".c",
      "-o",
      base + ".wasm",
    ]);
    const built = performance.now() - start;
    const outputs = [
      [base],
      [process.execPath, "--no-warnings", runner, base + ".wasm"],
    ].map(([file, ...prefix], web) => {
      const cwd = mkdtempSync(join(dir, "files-"));
      return runs.map((args) => {
        const r = spawnSync(file, [...prefix, ...(web ? [cwd] : []), ...args], {
          cwd,
          input,
          encoding: "utf8",
        });
        return [r.status, r.stdout, r.stderr];
      });
    });
    assert.deepEqual(outputs[1], outputs[0], name);
    console.log(
      `PASS ${name} · ${runs.length} runs · ${(statSync(base + ".wasm").size / 1024).toFixed(0)} KiB · ${(built / 1000).toFixed(1)} s to compile`,
    );
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
