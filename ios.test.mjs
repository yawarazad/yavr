import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { iosProject, isIosProject } from "./app-ios.mjs";
import { isMacZip } from "./app-window.mjs";
import { unzip } from "./zip-reader.mjs";
import { appPage } from "./app-page.mjs";

const cli = process.env.YAVR_CLI
  ? [process.env.YAVR_CLI]
  : [process.execPath, "yavr"];
const page = appPage({
  source: readFileSync("examples/apps/bounce.yavr", "utf8"),
  file: "bounce.yavr",
});
const about = { id: "com.example.bounce", version: 7 };

test("an iPhone project holds the page, the program and an icon", () => {
  const data = Buffer.from(iosProject(page, "bounce", about));
  assert.ok(isIosProject(data));
  assert.equal(isMacZip(data), false);
  const { files } = unzip(data);
  const at = (name) => files.get("bounce-ios/" + name);
  assert.equal(at("app.html").toString(), page);
  assert.equal(
    at("main.m").toString(),
    readFileSync("toolchain/ios/main.m", "utf8"),
  );
  const project = at("App.xcodeproj/project.pbxproj").toString();
  assert.match(project, /PRODUCT_BUNDLE_IDENTIFIER = "com\.example\.bounce"/);
  assert.match(project, /CURRENT_PROJECT_VERSION = 7;/);
  assert.match(project, /DisplayName = "Bounce"/);
  assert.doesNotMatch(project, /YAVR_/);
  for (const id of new Set(project.match(/\b[0-9A-F]{24}\b/g)))
    assert.ok(project.includes(`${id} = {`), id);
  // Apple refuses an icon with see-through points.
  const icon = at("Assets.xcassets/AppIcon.appiconset/icon.png");
  assert.equal(icon.readUInt32BE(16), 1024);
  assert.equal(icon.includes("tRNS"), false);
  JSON.parse(at("Assets.xcassets/AppIcon.appiconset/Contents.json"));
});

test("the command writes an iPhone project and replaces only its own", () => {
  const folder = mkdtempSync(join(tmpdir(), "yavr-ios-"));
  try {
    const out = join(folder, "bounce-ios.zip");
    const run = (...more) =>
      spawnSync(
        cli[0],
        [
          ...cli.slice(1),
          "build",
          "examples/apps/bounce.yavr",
          "--target",
          "ios",
          "-o",
          out,
          ...more,
        ],
        { encoding: "utf8" },
      );
    assert.match(run().stderr, /E201 Apple needs a name/);
    assert.match(run("--id", "com.a_b").stderr, /E201 Apple does not allow/);
    const id = ["--id", about.id, "--version", "7"];
    for (let i = 0; i < 2; i++) assert.equal(run(...id).status, 0);
    assert.deepEqual(
      readFileSync(out),
      Buffer.from(iosProject(page, "bounce", about)),
    );
    writeFileSync(out, "mine");
    assert.match(run(...id).stderr, /already exists and is not a YAVR app/);
    assert.equal(readFileSync(out, "utf8"), "mine");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
