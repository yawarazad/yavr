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

const downloads = [
  "linux-aarch64.tar.xz",
  "linux-x86_64.tar.xz",
  "macos-aarch64.tar.xz",
  "macos-x86_64.tar.xz",
  "windows-aarch64.zip",
  "windows-x86_64.zip",
].map((system) => "yavr-" + version + "-" + system);

function verifyDigest() {
  for (const file of downloads) {
    const path = "docs/downloads/" + file;
    const digest = createHash("sha256")
      .update(readFileSync(path))
      .digest("hex");
    assert.equal(
      readFileSync(path + ".sha256", "utf8"),
      digest + "  " + file + "\n",
    );
  }
}

test("download page links the current CLI version, checksum and examples", () => {
  verifyDigest();
  const html = readFileSync("docs/platforms.html", "utf8");
  for (const file of downloads)
    for (const extension of ["", ".sha256"])
      assert.ok(html.includes('href="downloads/' + file + extension + '"'));
  for (const file of [
    "docs/releases.html",
    "docs/llms.txt",
    "docs/index.html",
    "README.md",
    "SPEC.md",
  ])
    assert.ok(readFileSync(file, "utf8").includes(version), file);
});

test("every example that the guide runs comes with the download", () => {
  const members = execFileSync("tar", ["-tf", archive], { encoding: "utf8" });
  const wanted = new Set();
  for (const page of ["docs", "projects", "match", "text", "tools"])
    for (const [, file] of readFileSync(`docs/${page}.html`, "utf8").matchAll(
      /(?<!node )yavr (?:[\w-]+ )?examples\/([\w/]+\.yavr)/g,
    ))
      wanted.add(file);
  assert.ok(wanted.size > 5);
  for (const file of wanted)
    assert.ok(members.includes(`${name}/${file}\n`), file);
});

test("memory measurements match both archived CLIs, workload and published range", () => {
  const report = JSON.parse(readFileSync("bench/memory/alpha11.json"));
  const digest = (path) =>
    createHash("sha256").update(readFileSync(path)).digest("hex");
  assert.equal(report.source_sha256, digest("bench/memory/main.yavr"));
  const samples = [];
  for (const version of ["alpha.10", "alpha.11"]) {
    assert.equal(
      report.builds[version].archive_sha256,
      digest(`docs/downloads/yavr-0.1.0-${version}-linux-x86_64.tar.xz`),
    );
    const runs = report.runs.filter(
      (r) => r.version === version && r.updates === 1000000,
    );
    assert.equal(runs.length, 3);
    for (const run of runs) {
      if (version === "alpha.10") {
        assert.equal(run.status, 3);
        assert.match(run.stderr, /Allocation limit exceeded/);
      } else {
        assert.equal(run.status, 0);
        assert.equal(run.stdout, "8 Some([entry, 0]) Some([entry, 999999])");
        const warm = run.samples_ms_kib.filter(([ms]) => ms >= 250);
        assert.ok(warm.length);
        samples.push(...warm.map(([, kib]) => kib));
      }
    }
  }
  const page = readFileSync("docs/verification.html", "utf8");
  for (const amount of [Math.min(...samples), Math.max(...samples)])
    assert.ok(page.includes(amount.toLocaleString("en-US")));
});

test("Linux release archive passes standalone checks and emits the same bytes as the source compiler", (t) => {
  if (process.platform !== "linux" || process.arch !== "x64")
    return t.skip("Linux x86-64 package");
  const [major, minor] = (
    process.report.getReport().header.glibcVersionRuntime ?? "0.0"
  )
    .split(".")
    .map(Number);
  if (major < 2 || (major === 2 && minor < 31))
    return t.skip("Download requires glibc 2.31+");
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
    "Wasm3-LICENSE.txt": "toolchain/Wasm3-LICENSE.txt",
    "README.txt": "toolchain/README.txt",
    "repeat.yavr": "examples/commands/repeat.yavr",
    "receipt.yavr": "examples/receipt.yavr",
    "frequency.yavr": "examples/frequency.yavr",
    "prices.yavr": "examples/prices.yavr",
    "measure.yavr": "examples/measure.yavr",
    "first.yavr": "examples/first.yavr",
    "readings.yavr": "examples/readings.yavr",
    "measurements.yavr": "examples/measurements.yavr",
    ...Object.fromEntries(
      ["stock", "scores"].flatMap((project) =>
        ["main.yavr", "yavr.lock", "packages/table/table.yavr"].map((file) => [
          `packages/${project}/${file}`,
          `examples/packages/${project}/${file}`,
        ]),
      ),
    ),
    "packages/table/table.yavr": "examples/packages/table/table.yavr",
    ...Object.fromEntries(
      ["main", "notes", "client"].map((name) => [
        "service/" + name + ".yavr",
        "examples/service/" + name + ".yavr",
      ]),
    ),
    ...Object.fromEntries(
      [
        "todo",
        "sales",
        "logs",
        "calculator",
        "adventure",
        "organise",
        "remind",
        "links",
      ].map((name) => [name + ".yavr", "examples/programs/" + name + ".yavr"]),
    ),
    "database/sqlite.yavr": "examples/database/sqlite.yavr",
    "database/expenses.yavr": "examples/database/expenses.yavr",
    "memory.yavr": "bench/memory/main.yavr",
    "tasks.yavr": "examples/apps/tasks.yavr",
    "bounce.yavr": "examples/apps/bounce.yavr",
    "lamps.yavr": "examples/portable/lamps.yavr",
    "bill.yavr": "examples/portable/bill.yavr",
    "hello.yavr": "examples/hello.yavr",
    "signal.yavr": "examples/portable/signal.yavr",
    "split.yavr": "examples/portable/split.yavr",
  }))
    assert.deepEqual(member(file), readFileSync(path), file);
  execFileSync("python3", ["toolchain/check.py", bin], { timeout: 120000 });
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

test("both CLI timing datasets reproduce the reported statistics and match the downloads", () => {
  const page = readFileSync("docs/verification.html", "utf8");
  const sha256 = (data) => createHash("sha256").update(data).digest("hex");
  for (const [file, rounds] of [
    ["cli-alpha8-first.json", 31],
    ["cli-alpha8.json", 101],
  ]) {
    const report = JSON.parse(readFileSync("docs/" + file));
    assert.ok(page.includes('href="' + file + '"'));
    assert.equal(report.rounds, rounds);
    for (const [file, hash] of Object.entries(report.sources))
      assert.equal(sha256(readFileSync(file)), hash);
    for (const [release, pkg] of Object.entries(report.packages)) {
      const name = "yavr-0.1.0-" + release + "-linux-x86_64";
      const path = "docs/downloads/" + name + ".tar.xz";
      const bytes = readFileSync(path);
      assert.equal(sha256(bytes), pkg.archive_sha256);
      assert.equal(bytes.length, pkg.archive_bytes);
      assert.ok(page.includes(pkg.archive_bytes.toLocaleString("en-US")));
      assert.ok(page.includes(pkg.binary_bytes.toLocaleString("en-US")));
    }
    assert.equal(Object.keys(report.workloads).length, 6);
    for (const [task, job] of Object.entries(report.workloads)) {
      assert.equal(job.first.length, rounds);
      const versions = task === "cross" ? ["alpha.8"] : ["alpha.7", "alpha.8"];
      assert.deepEqual(Object.keys(job.samples_ns), versions);
      const row = page.split('data-task="' + task + '"')[1].split("</tr>")[0];
      const shown = [
        ...row.matchAll(/<b>([\d.]+)<\/b>\s*<small>p95 ([\d.]+)<\/small>/g),
      ];
      assert.equal(shown.length, versions.length);
      for (const [index, release] of versions.entries()) {
        const sorted = job.samples_ns[release].toSorted((a, b) => a - b);
        assert.equal(sorted.length, rounds);
        assert.ok(sorted.every((ns) => Number.isSafeInteger(ns) && ns > 0));
        const median = sorted[(rounds - 1) / 2] / 1e6;
        const tail = sorted[Math.ceil(0.95 * rounds) - 1] / 1e6;
        const stats = job.stats[release];
        assert.ok(Math.abs(median - stats.median_ms) < 0.000501);
        assert.ok(Math.abs(tail - stats.p95_ms) < 0.000501);
        if (rounds === 101) {
          assert.equal(shown[index][1], stats.median_ms.toFixed(3));
          assert.equal(shown[index][2], stats.p95_ms.toFixed(3));
        } else if (task === "test") {
          assert.ok(page.includes(stats.p95_ms.toFixed(3)));
        }
      }
    }
  }
});

test("the VS Code extension download matches its sources", () => {
  const folder = "editors/vscode/";
  const { version } = JSON.parse(readFileSync(folder + "package.json"));
  const download = `docs/downloads/yavr-vscode-${version}.vsix`;
  const read = (name) =>
    execFileSync("python3", [
      "-c",
      "import sys,zipfile;sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))",
      download,
      name,
    ]);
  for (const name of [
    "package.json",
    "extension.js",
    "language-configuration.json",
    "syntaxes/yavr.tmLanguage.json",
    "README.md",
    "LICENSE",
  ])
    assert.deepEqual(
      read("extension/" + name),
      readFileSync(folder + name),
      name,
    );
  assert.ok(read("extension.vsixmanifest").includes(`Version="${version}"`));
  const page = readFileSync("docs/tools.html", "utf8");
  assert.ok(page.includes(download.slice(5)));
});
