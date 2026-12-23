import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  X509Certificate,
  createHash,
  createPublicKey,
  randomBytes,
  verify,
} from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import {
  androidApp,
  androidId,
  isAndroidApp,
  letterPath,
} from "./app-android.mjs";
import { sha256, signer } from "./app-android-sign.mjs";
import { shell, shellSource } from "./app-android-shell.mjs";
import { appPage } from "./app-page.mjs";

const cli = process.env.YAVR_CLI
  ? [process.env.YAVR_CLI]
  : [process.execPath, "yavr"];
const bounce = readFileSync("examples/apps/bounce.yavr", "utf8");
const page = appPage({ source: bounce, file: "bounce.yavr" });
const key = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const hash = (data) => createHash("sha256").update(data).digest();
// Read a zip file the way Android does, from its end.
function unzip(data) {
  const end = data.length - 22;
  assert.equal(data.readUInt32LE(end), 0x06054b50);
  const files = new Map();
  let at = data.readUInt32LE(end + 16);
  const list = at;
  for (let i = data.readUInt16LE(end + 10); i--;) {
    assert.equal(data.readUInt32LE(at), 0x02014b50);
    const size = data.readUInt32LE(at + 24),
      title = data.readUInt16LE(at + 28),
      from = data.readUInt32LE(at + 42);
    const name = data.subarray(at + 46, at + 46 + title).toString();
    const start = from + 30 + title + data.readUInt16LE(from + 28);
    assert.equal(start % 4, 0, name);
    files.set(name, data.subarray(start, start + size));
    at += 46 + title;
  }
  return { files, list, end };
}

test("hashes and signatures agree with other software", () => {
  for (const size of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
    const data = randomBytes(size);
    assert.deepEqual(Buffer.from(sha256(data)), hash(data));
  }
  // RFC 6979, A.2.5, SHA-256 with the message "sample".
  const known = signer(
    Buffer.from(
      "C9AFA9D845BA75166B5C215767B1D6934E50C3DB36E89B127B8A622B120F6721",
      "hex",
    ),
  );
  assert.equal(
    Buffer.from(known.sign(Buffer.from("sample"))).toString("hex"),
    "3046022100efd48b2aacb6a8fd1140dd9cd45e81d69d2c877b56aaf991c34d0ea84eaf3716022100f7cb1c942d657c41d436c7a1b6e29f65f3e900dbb9aff4064dc4ab2f843acda8",
  );
  for (let i = 0; i < 8; i++) {
    const { sign, publicKey, certificate } = signer(randomBytes(32));
    const spki = createPublicKey({
      key: Buffer.from(publicKey),
      format: "der",
      type: "spki",
    });
    const message = randomBytes(100);
    assert.ok(verify("sha256", message, spki, sign(message)));
    const read = new X509Certificate(certificate);
    assert.ok(read.verify(spki));
  }
  for (const bad of [new Uint8Array(32), new Uint8Array(32).fill(255)])
    assert.throws(() => signer(bad), /damaged/);
});

test("the package holds the page and a signature over every byte", () => {
  const { data, id } = androidApp(page, "bounce", key);
  const apk = Buffer.from(data);
  assert.equal(id, "yavr.app.bounce");
  assert.deepEqual(androidApp(page, "bounce", key).data, data);
  assert.ok(isAndroidApp(data));
  const { files, list, end } = unzip(apk);
  assert.equal(files.get("assets/app.html").toString(), page);
  assert.deepEqual(
    [...files.keys()].sort(),
    [...Object.keys(shell), "assets/app.html"].sort(),
  );
  const manifest = files.get("AndroidManifest.xml").toString("utf16le");
  assert.match(manifest, /yavr\.app\.bounce/);
  assert.match(manifest, /Bounce/);
  assert.doesNotMatch(manifest, /placeholder|LABEL|permission/);
  // Check the signature block from its own bytes.
  assert.equal(apk.toString("latin1", list - 16, list), "APK Sig Block 42");
  const size = Number(apk.readBigUInt64LE(list - 24));
  const start = list - size - 8;
  const take = (bytes) => [
    bytes.subarray(4, 4 + bytes.readUInt32LE(0)),
    bytes.subarray(4 + bytes.readUInt32LE(0)),
  ];
  const one = take(take(apk.subarray(start + 20, list - 24))[0])[0];
  const [signed, rest] = take(one),
    [signatures, last] = take(rest),
    [publicKey] = take(last);
  const spki = createPublicKey({ key: publicKey, format: "der", type: "spki" });
  assert.ok(
    verify("sha256", signed, spki, take(take(signatures)[0].subarray(4))[0]),
  );
  // Android treats the end as if the block were not there.
  const tail = Buffer.from(apk.subarray(end));
  tail.writeUInt32LE(start, 16);
  const chunk = (bytes) => {
    const head = Buffer.alloc(5);
    head[0] = 0xa5;
    head.writeUInt32LE(bytes.length, 1);
    return hash(Buffer.concat([head, bytes]));
  };
  const total = hash(
    Buffer.concat([
      Buffer.from([0x5a, 3, 0, 0, 0]),
      chunk(apk.subarray(0, start)),
      chunk(apk.subarray(list, end)),
      chunk(tail),
    ]),
  );
  assert.deepEqual(take(take(take(signed)[0])[0].subarray(4))[0], total);
});

test("different names never share an app, and any name works", () => {
  const names = [
    "tea",
    "Tea",
    "my-tea",
    "my tea",
    "my_tea",
    "é",
    "ü",
    "9",
    "🌱",
  ];
  const ids = names.map(androidId);
  assert.equal(new Set(ids).size, names.length);
  for (const id of ids) assert.match(id, /^yavr\.app\.[a-z][a-z0-9_]*$/);
  for (const name of names) {
    const { files } = unzip(Buffer.from(androidApp("x", name, key).data));
    assert.ok(files.get("AndroidManifest.xml").length > 1000);
  }
  assert.notEqual(letterPath("A"), letterPath("B"));
  assert.equal(letterPath("🌱"), letterPath("?"));
});

test("the compiled shell belongs to the sources beside it", () => {
  const root = "toolchain/android";
  const files = readdirSync(root, { recursive: true })
    .map((f) => join(root, f))
    .filter((f) => statSync(f).isFile())
    .map((f) => relative(root, f).replaceAll("\\", "/"))
    .sort();
  const all = createHash("sha256");
  for (const file of files)
    all
      .update(file + "\0")
      .update(readFileSync(join(root, file)))
      .update("\0");
  assert.equal(all.digest("hex"), shellSource);
});

test("yavr builds an Android app with one lasting key", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "yavr android é-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, XDG_CONFIG_HOME: dir, APPDATA: dir };
  const run = (...args) => {
    const r = spawnSync(cli[0], [...cli.slice(1), "build", ...args], {
      encoding: "utf8",
      env,
    });
    return [r.status, r.stdout, r.stderr];
  };
  const file = "examples/apps/bounce.yavr",
    out = join(dir, "bounce.apk"),
    kept = join(dir, "yavr", "android-key.txt");
  const build = () => run(file, "--target", "android", "-o", out);
  assert.deepEqual(build(), [
    0,
    `Built ${out}\nMade your signing key ${kept}\nKeep a copy of it. Without it, phones refuse new versions of your apps.\n`,
    "",
  ]);
  if (process.platform !== "win32")
    assert.equal(statSync(kept).mode & 0o777, 0o600);
  const before = readFileSync(out);
  assert.deepEqual(build(), [0, `Built ${out}\n`, ""]);
  assert.deepEqual(readFileSync(out), before);
  const secret = Buffer.from(readFileSync(kept, "utf8").trim(), "hex");
  assert.deepEqual(
    before,
    Buffer.from(androidApp(page, "bounce", secret).data),
  );
  // The ending is added when it is missing.
  assert.equal(
    run(file, "--target", "android", "-o", join(dir, "x"))[1],
    `Built ${join(dir, "x.apk")}\n`,
  );
  writeFileSync(out, "mine");
  assert.match(build()[2], /E201 .*already exists and is not a YAVR app/);
  assert.equal(readFileSync(out, "utf8"), "mine");
  rmSync(out);
  writeFileSync(kept, "broken\n");
  assert.match(build()[2], /E201 The signing key in .* is damaged/);
  assert.equal(readFileSync(kept, "utf8"), "broken\n");
  // An ordinary script is not an app.
  assert.match(
    run("examples/hello.yavr", "--target", "android", "-o", out)[2],
    /E109/,
  );
});
