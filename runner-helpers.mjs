import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execute } from "./docs/yavr.mjs";
import { build } from "./native.mjs";

export function program(t, source, entry = "main") {
  const directory = mkdtempSync(join(tmpdir(), "yavr-runner-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const bin = join(directory, "program");
  build(source, entry, bin);
  return bin;
}

export function compiled(t, source, entry = "main", args = [], status = 0) {
  const result = spawnSync(program(t, source, entry), args, {
    encoding: "utf8",
    timeout: 5000,
  });
  assert.equal(result.status, status, result.stderr);
  if (!status) assert.equal(result.stderr, "");
  return status ? result.stderr : result.stdout;
}

export function both(t, source, expected) {
  assert.equal(execute(source), expected);
  assert.equal(compiled(t, source), expected);
}
