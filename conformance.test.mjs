import test from "node:test";
import assert from "node:assert/strict";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cases, check, differences, read, report } from "./conformance/run.mjs";
import { format } from "./docs/format.mjs";

const yavr = [
  process.execPath,
  fileURLToPath(new URL("yavr", import.meta.url)),
];
const all = cases();

test("the interpreter agrees with every conformance case", async () => {
  const result = await check(all, yavr);
  assert.equal(result.failed.length, 0, report(result));
  assert.ok(result.total > 200);
});

test("native programs agree with every conformance case", async () => {
  const result = await check(all, yavr, true);
  assert.equal(result.failed.length, 0, report(result));
});

test("formatting a case does not change what it does", async () => {
  const folder = mkdtempSync(join(tmpdir(), "yavr-format-"));
  try {
    const copy = join(folder, "conformance");
    cpSync(new URL("conformance", import.meta.url), copy, { recursive: true });
    // Formatting moves code, so compare only the programs without mistakes.
    const items = cases(copy).filter((x) => !x.errors.length);
    for (const item of items) {
      const once = format(item.source);
      assert.equal(format(once), once, item.name);
      writeFileSync(item.path, once);
    }
    const result = await check(items, yavr);
    assert.equal(result.failed.length, 0, report(result));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("every section of the specification has cases or a reason", () => {
  const readme = readFileSync(
    new URL("conformance/README.md", import.meta.url),
    "utf8",
  );
  const spec = readFileSync(new URL("SPEC.md", import.meta.url), "utf8");
  const covered = new Set(
    all.map((x) => x.name.split("-")[0].replace(/^0/, "")),
  );
  for (const [, number, title] of spec.matchAll(
    /^##+ (\d+(?:\.\d+)?)\.? (.+)$/gm,
  )) {
    if (title.startsWith("Migrating")) continue;
    assert.ok(
      covered.has(number) !== readme.includes(`| ${number} ${title} |`),
      `${number} ${title} needs cases, or a reason in conformance/README.md`,
    );
  }
});

test("the runner notices wrong output, status, code and position", () => {
  const item = read(
    fileURLToPath(
      new URL("conformance/03-int/add-overflow.yavr", import.meta.url),
    ),
  );
  const right = { output: item.output, exit: 3, errors: item.errors };
  assert.deepEqual(differences(item, right), []);
  const error = item.errors[0];
  for (const wrong of [
    { output: "" },
    { exit: 0 },
    { errors: [] },
    { errors: [{ ...error, code: "R002" }] },
    { errors: [{ ...error, line: error.line + 1 }] },
    { errors: [{ ...error, column: error.column + 1 }] },
  ])
    assert.equal(differences(item, { ...right, ...wrong }).length, 1);
});
