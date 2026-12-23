import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { appPage } from "./app-page.mjs";
import {
  isMacZip,
  isWindowsApp,
  macApp,
  macZip,
  windowsApp,
} from "./app-window.mjs";
import { windowShell, windowSource } from "./app-window-shell.mjs";

const cli = process.env.YAVR_CLI
  ? [process.env.YAVR_CLI]
  : [process.execPath, "yavr"];
const file = "examples/apps/bounce.yavr";
const page = appPage({
  source: readFileSync(file, "utf8"),
  file: "bounce.yavr",
});
const hash = (data) => createHash("sha256").update(data).digest();

test("a Windows app holds its page, name and icon", () => {
  const exe = Buffer.from(windowsApp(page, "é tea"));
  const shell = Buffer.from(windowShell.windows.data, "base64");
  assert.ok(isWindowsApp(exe));
  assert.equal(isWindowsApp(shell), false);
  // Only the icon's points differ from the compiled part.
  const spots = windowShell.windows.icons.map(([size, at]) => [
    at,
    at + 4 * size * size,
  ]);
  for (let i = 0; i < shell.length; i++)
    if (exe[i] !== shell[i]) assert.ok(spots.some(([a, b]) => i >= a && i < b));
  const [, at] = windowShell.windows.icons[3];
  assert.deepEqual(
    [...exe.subarray(at + 4 * 32 * 64 + 40, at + 4 * 32 * 64 + 44)],
    [8, 0x36, 0xb9, 255],
  );
  const sizes = [20, 16, 12].map((n) => exe.readUInt32LE(exe.length - n));
  let from = shell.length;
  const parts = sizes.map((n) => exe.toString("utf8", from, (from += n)));
  assert.equal(from, exe.length - 20);
  assert.equal(parts[0], page);
  assert.equal(parts[1], "É tea");
  assert.match(parts[2], /^yavr\.app\.app___tea_[0-9a-f]{8}$/);
});

test("a Mac app is signed the way macOS checks it", () => {
  const files = new Map(
    macApp(page, 'a <b> & "c"').map(([k, v]) => [k, Buffer.from(v)]),
  );
  const info = files.get("Contents/Info.plist"),
    resources = files.get("Contents/_CodeSignature/CodeResources");
  assert.match(info.toString(), /<string>A &lt;b&gt; &amp; "c"<\/string>/);
  const id = /CFBundleIdentifier<\/key>\s*<string>([^<]+)/.exec(info)[1];
  assert.match(id, /^yavr\.app\.a__b_____c__[0-9a-f]{8}$/);
  for (const name of ["Resources/app.html", "Resources/icon.icns"])
    assert.ok(
      resources.includes(
        `<data>${hash(files.get("Contents/" + name)).toString("base64")}</data>`,
      ),
    );
  const both = files.get("Contents/MacOS/app");
  assert.equal(both.readUInt32BE(0), 0xcafebabe);
  assert.equal(both.readUInt32BE(4), 2);
  // macOS refuses anything after the last program.
  assert.equal(both.readUInt32BE(36) + both.readUInt32BE(40), both.length);
  for (const at of [8, 28]) {
    const [cpu, , offset, size, align] = [0, 4, 8, 12, 16].map((n) =>
      both.readUInt32BE(at + n),
    );
    assert.equal(offset % 2 ** align, 0);
    const program = both.subarray(offset, offset + size);
    assert.equal(program.readUInt32LE(0), 0xfeedfacf);
    assert.equal(program.readUInt32LE(4), cpu);
    // Walk the headers to the signature and the segment that holds it.
    let signature, last, text;
    for (let i = 0, p = 32; i < program.readUInt32LE(16); i++) {
      const kind = program.readUInt32LE(p);
      if (kind === 0x1d)
        signature = [program.readUInt32LE(p + 8), program.readUInt32LE(p + 12)];
      if (kind === 0x19) {
        const name = program
          .toString("latin1", p + 8, p + 24)
          .replace(/\0/g, "");
        const [room, from, length] = [32, 40, 48].map((n) =>
          Number(program.readBigUInt64LE(p + n)),
        );
        if (name === "__LINKEDIT") last = { room, from, length };
        if (name === "__TEXT") text = length;
      }
      p += program.readUInt32LE(p + 4);
    }
    const [start, length] = signature;
    assert.equal(start + length, size);
    assert.equal(last.from + last.length, size);
    assert.ok(last.room >= last.length);
    const all = program.subarray(start);
    assert.equal(all.readUInt32BE(0), 0xfade0cc0);
    const blobs = new Map();
    for (let i = 0; i < all.readUInt32BE(8); i++) {
      const from = all.readUInt32BE(16 + 8 * i);
      blobs.set(
        all.readUInt32BE(12 + 8 * i),
        all.subarray(from, from + all.readUInt32BE(from + 4)),
      );
    }
    const directory = blobs.get(0),
      field = (n) => directory.readUInt32BE(n);
    assert.equal(field(0), 0xfade0c02);
    assert.equal(field(12), 2);
    const [hashes, name, special, pages, limit] = [16, 20, 24, 28, 32].map(
      field,
    );
    assert.equal(limit, start);
    assert.equal(
      directory.toString("utf8", name, name + id.length + 1),
      id + "\0",
    );
    assert.equal(Number(directory.readBigUInt64BE(72)), text);
    const slot = (i) =>
      directory.subarray(hashes + 32 * i, hashes + 32 * (i + 1));
    assert.equal(special, 3);
    assert.deepEqual(slot(-1), hash(info));
    assert.deepEqual(slot(-2), hash(blobs.get(2)));
    assert.deepEqual(slot(-3), hash(resources));
    assert.equal(pages, Math.ceil(start / 4096));
    assert.equal(hashes + 32 * pages, directory.length);
    for (let i = 0; i < pages; i++)
      assert.deepEqual(
        slot(i),
        hash(program.subarray(4096 * i, Math.min(start, 4096 * (i + 1)))),
      );
  }
  // The icon is a set of ordinary pictures.
  const icon = files.get("Contents/Resources/icon.icns");
  assert.equal(icon.readUInt32BE(4), icon.length);
  const picture = icon.subarray(16, 8 + icon.readUInt32BE(12));
  assert.equal(picture.toString("latin1", 1, 4), "PNG");
  const data = picture.indexOf("IDAT");
  const rows = inflateSync(
    picture.subarray(data + 4, data + 4 + picture.readUInt32BE(data - 4)),
  );
  assert.equal(rows.length, 128 * 33);
});

test("the compiled windows belong to the sources beside them", () => {
  const root = "toolchain/desktop/";
  const all = createHash("sha256");
  for (const name of readdirSync(root).sort())
    all
      .update(name + "\0")
      .update(readFileSync(root + name))
      .update("\0");
  assert.equal(all.digest("hex"), windowSource);
});

test("yavr builds apps for Windows and macOS on any computer", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "yavr windows é-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (target, out) => {
    const r = spawnSync(
      cli[0],
      [
        ...cli.slice(1),
        "build",
        file,
        "--target",
        target,
        "-o",
        join(dir, out),
      ],
      { encoding: "utf8" },
    );
    return [r.status, r.stdout + r.stderr];
  };
  for (const [target, name, made, ours] of [
    ["windows", "bounce.exe", windowsApp(page, "bounce"), isWindowsApp],
    [
      "macos",
      "bounce.zip",
      macZip(macApp(page, "bounce"), "bounce.app"),
      isMacZip,
    ],
  ]) {
    const out = join(dir, name);
    // The ending is added when it is missing.
    assert.deepEqual(run(target, "bounce"), [0, `Built ${out}\n`]);
    assert.ok(ours(readFileSync(out)));
    assert.ok(readFileSync(out).equals(made));
    assert.deepEqual(run(target, name), [0, `Built ${out}\n`]);
    writeFileSync(out, "mine");
    assert.match(
      run(target, name)[1],
      /E201 .*already exists and is not a YAVR app/,
    );
    assert.equal(readFileSync(out, "utf8"), "mine");
  }
  // The program can start after the file is opened on a Mac.
  const zip = macZip(macApp("x", "a"), "a.app");
  const listed = Buffer.from(zip).lastIndexOf("a.app/Contents/MacOS/app");
  assert.equal(Buffer.from(zip).readUInt32LE(listed - 8) >>> 16, 0o100755);
});
