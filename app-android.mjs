import { joined, sha256, signer } from "./app-android-sign.mjs";
import {
  appLabel,
  decoded,
  firstLetter,
  little,
  shapeOf,
  u16,
  u32,
  uniqueId,
  utf8,
  zip,
  zipEnd,
} from "./app-parts.mjs";
import { shell } from "./app-android-shell.mjs";
// Write an app as a signed Android package. It is a zip file with the app's
// page, a small compiled shell that shows it, and a signature block.
const page = "assets/app.html";
// Compiled XML starts with a table of its texts. Everything else refers to
// them by position, so texts can change without touching the rest.
function retext(xml, change) {
  const view = new DataView(xml.buffer, xml.byteOffset, xml.length);
  const at = (i) => view.getUint32(i, true);
  const size = at(12),
    count = at(16),
    narrow = (at(24) & 256) !== 0,
    data = 8 + at(28);
  const texts = [];
  for (let i = 0; i < count; i++) {
    let from = data + at(36 + 4 * i),
      out = "";
    if (narrow) {
      const units = xml[from];
      if (units > 127 || xml[from + 1] > 127) throw Error("Unexpected text");
      for (const c of xml.subarray(from + 2, from + 2 + xml[from + 1]))
        out += String.fromCharCode(c);
    } else {
      const units = view.getUint16(from, true);
      for (let k = 0; k < units; k++)
        out += String.fromCharCode(view.getUint16((from += 2), true));
    }
    texts.push(change[out] ?? out);
  }
  const places = [],
    parts = [];
  let used = 0;
  for (const text of texts) {
    const part = u16(
      ...(text.length > 32767
        ? [32768 + Math.floor(text.length / 65536), text.length % 65536]
        : [text.length]),
      ...Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)),
      0,
    );
    places.push(used);
    parts.push(part);
    used += part.length;
  }
  const space = new Uint8Array(-used & 3);
  const start = 28 + 4 * count,
    pool = start + used + space.length;
  return joined(
    u16(3, 8),
    u32(8 + pool + xml.length - 8 - size),
    u16(1, 28),
    u32(pool, count, 0, 0, start, 0, ...places),
    ...parts,
    space,
    xml.subarray(8 + size),
  );
}
// The squares overlap a little, because their edges would show otherwise.
export function letterPath(letter) {
  let out = "";
  for (const [x, y] of shapeOf(letter))
    out += `M${8 + x},${7 + y}h1.05v1.05h-1.05z`;
  return out;
}
const sized = (...parts) => {
  const body = joined(...parts);
  return joined(u32(body.length), body);
};
// Version 2 of Android's signature covers every byte of the file.
function signed({ body, list, count }, secret) {
  const { sign, publicKey, certificate } = signer(secret);
  const end = (start) => zipEnd({ list, count }, start);
  const chunks = [];
  for (const section of [body, list, end(body.length)])
    for (let i = 0; i < section.length; i += 1048576) {
      const chunk = section.subarray(i, i + 1048576);
      chunks.push(
        sha256(joined(Uint8Array.of(0xa5), u32(chunk.length), chunk)),
      );
    }
  const digest = sha256(
    joined(Uint8Array.of(0x5a), u32(chunks.length), ...chunks),
  );
  const method = 0x0201;
  const data = joined(
    sized(sized(u32(method), sized(digest))),
    sized(sized(certificate)),
    sized(),
  );
  const block = sized(
    sized(
      sized(data),
      sized(sized(u32(method), sized(sign(data)))),
      sized(publicKey),
    ),
  );
  const size = 8 + 4 + block.length + 8 + 16;
  const wrapped = joined(
    little(8, size),
    little(8, block.length + 4),
    u32(0x7109871a),
    block,
    little(8, size),
    utf8("APK Sig Block 42"),
  );
  return joined(body, wrapped, list, end(body.length + wrapped.length));
}
// The version number sits in the compiled manifest as four bytes.
function withVersion(data, version) {
  const mark = u32(1234567890);
  const found = [];
  for (let i = 0; i + 4 <= data.length; i += 4)
    if (mark.every((b, k) => data[i + k] === b)) found.push(i);
  if (found.length !== 1) throw Error("Unexpected manifest");
  data.set(u32(version), found[0]);
  return data;
}
export function androidApp(html, name, secret, given = {}) {
  const id = given.id ?? uniqueId(name),
    version = given.version ?? 1;
  if (id.length > 120) throw Error("Choose a shorter name with -o.");
  const label = appLabel(name);
  const change = {
    "yavr.app.placeholder": id,
    "YAVR LABEL": label,
    "YAVR VERSION": String(version),
    "M0,0z": letterPath(firstLetter(label)),
  };
  // The page comes first, so that a glance tells whose file this is.
  const files = [[page, utf8(html)]];
  for (const [file, text] of Object.entries(shell)) {
    const data = decoded(text);
    if (file === "AndroidManifest.xml") withVersion(data, version);
    files.push([
      file,
      file === "AndroidManifest.xml" || file === "res/drawable/letter.xml"
        ? retext(data, change)
        : data,
    ]);
  }
  return { data: signed(zip(files, { aligned: true }), secret), id };
}
export function isAndroidApp(data) {
  const start = data.subarray(0, 30 + page.length);
  return (
    start.length === 30 + page.length &&
    [0x50, 0x4b, 3, 4].every((b, i) => start[i] === b) &&
    [...page].every((c, i) => start[30 + i] === c.charCodeAt(0))
  );
}
