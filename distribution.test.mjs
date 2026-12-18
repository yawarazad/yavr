import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { emitWasm } from "./docs/wasm.mjs";
const version = JSON.parse(readFileSync("package.json")).version;
const name = "yavr-" + version + "-linux-x86_64";
const archive = "docs/downloads/" + name + ".tar.xz";

function verifyDigest() {
  const digest = createHash("sha256")
    .update(readFileSync(archive))
    .digest("hex");
  assert.equal(
    readFileSync(archive + ".sha256", "utf8"),
    digest + "  " + name + ".tar.xz\n",
  );
}

test("download page links the current CLI version, checksum and examples", () => {
  verifyDigest();
  const html = readFileSync("docs/platforms.html", "utf8");
  for (const extension of [".tar.xz", ".tar.xz.sha256"])
    assert.ok(html.includes('href="downloads/' + name + extension + '"'));
  for (const file of [
    "docs/releases.html",
    "docs/llms.txt",
    "docs/index.html",
    "README.md",
    "SPEC.md",
  ])
    assert.ok(readFileSync(file, "utf8").includes(version), file);
});

test("Linux release archive passes standalone checks and emits the same bytes as the source compiler", (t) => {
  if (process.platform !== "linux" || process.arch !== "x64")
    return t.skip("Linux x86-64 package");
  const [major, minor] = (
    process.report.getReport().header.glibcVersionRuntime ?? "0.0"
  )
    .split(".")
    .map(Number);
  if (major < 2 || (major === 2 && minor < 38))
    return t.skip("Download requires glibc 2.38+");
  verifyDigest();
  const dir = mkdtempSync(join(tmpdir(), "yavr package "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Read named files to stdout. Never extract paths from an archive.
  const member = (file) =>
    execFileSync("tar", ["-xOf", archive, name + "/" + file], {
      maxBuffer: 4000000,
    });
  const bin = join(dir, "yavr");
  writeFileSync(bin, member("yavr"), { mode: 0o755 });
  assert.equal(
    execFileSync(bin, ["--version"], {
      env: { PATH: "" },
      encoding: "utf8",
    }).trim(),
    version,
  );
  for (const [file, path] of Object.entries({
    LICENSE: "LICENSE",
    "QuickJS-LICENSE.txt": "toolchain/QuickJS-LICENSE.txt",
    "README.txt": "toolchain/README.txt",
    "repeat.yavr": "examples/commands/repeat.yavr",
    "hello.yavr": "examples/hello.yavr",
    "signal.yavr": "examples/portable/signal.yavr",
    "split.yavr": "examples/portable/split.yavr",
  }))
    assert.deepEqual(member(file), readFileSync(path), file);
  execFileSync("python3", ["toolchain/check.py", bin], { timeout: 30000 });
  for (const file of ["signal", "split"]) {
    const source = readFileSync("examples/portable/" + file + ".yavr", "utf8");
    const output = join(dir, file + ".wasm");
    execFileSync(bin, ["build", "-", "--target", "wasm", "-o", output], {
      input: source,
      env: { PATH: "" },
    });
    assert.deepEqual(new Uint8Array(readFileSync(output)), emitWasm(source));
  }
});
