import { joined, sha256, signer } from "./app-android-sign.mjs";
import { shell } from "./app-android-shell.mjs";
// Write an app as a signed Android package. It is a zip file with the app's
// page, a small compiled shell that shows it, and a signature block.
const utf8 = (text) => new Uint8Array(new TextEncoder().encode(text));
const page = "assets/app.html";
function decoded(text) {
  const letters =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const value = new Uint8Array(128);
  for (let i = 0; i < 64; i++) value[letters.charCodeAt(i)] = i;
  const size = text.replace(/=+$/, "").length;
  const out = new Uint8Array(Math.floor((size * 3) / 4));
  for (let i = 0, at = 0; i < size; i += 4) {
    let n = 0;
    for (let k = 0; k < 4; k++)
      n = (n << 6) | (i + k < size ? value[text.charCodeAt(i + k)] : 0);
    for (let k = 16; k >= 0 && at < out.length; k -= 8)
      out[at++] = (n >> k) & 255;
  }
  return out;
}
// Numbers of 2, 4 or 8 bytes, smallest part first.
const little = (size, ...list) =>
  Uint8Array.from(
    list.flatMap((n) =>
      Array.from({ length: size }, (_, i) =>
        i < 6 ? Math.floor(n / 2 ** (8 * i)) & 255 : 0,
      ),
    ),
  );
const u16 = (...list) => little(2, ...list),
  u32 = (...list) => little(4, ...list);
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
// The usual five by seven shapes of capital letters and digits. Each row is
// one digit from 0 to v and its bits are the squares from left to right.
const shapes = {
  A: "ehhvhhh",
  B: "uhhuhhu",
  C: "ehggghe",
  D: "uhhhhhu",
  E: "vgguggv",
  F: "vgguggg",
  G: "ehgnhhf",
  H: "hhhvhhh",
  I: "e44444e",
  J: "72222ic",
  K: "hikokih",
  L: "ggggggv",
  M: "hrllhhh",
  N: "hhpljhh",
  O: "ehhhhhe",
  P: "uhhuggg",
  Q: "ehhhlid",
  R: "uhhukih",
  S: "fgge11u",
  T: "v444444",
  U: "hhhhhhe",
  V: "hhhhha4",
  W: "hhhllla",
  X: "hha4ahh",
  Y: "hhha444",
  Z: "v1248gv",
  0: "ehjlphe",
  1: "4c4444e",
  2: "eh1248v",
  3: "v2421he",
  4: "26aiv22",
  5: "vgu11he",
  6: "68guhhe",
  7: "v124888",
  8: "ehhehhe",
  9: "ehhf12c",
  "?": "eh12404",
};
// The squares overlap a little, because their edges would show otherwise.
export function letterPath(letter) {
  let out = "";
  [...(shapes[letter] ?? shapes["?"])].forEach((row, y) => {
    const bits = parseInt(row, 32);
    for (let x = 0; x < 5; x++)
      if (bits & (16 >> x)) out += `M${8 + x},${7 + y}h1.05v1.05h-1.05z`;
  });
  return out;
}
const crcs = new Uint32Array(256);
function crc32(data) {
  for (let n = 0; !crcs[255] && n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    crcs[n] = c;
  }
  let c = -1;
  for (const b of data) c = crcs[(c ^ b) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}
// Files are stored as they are, each starting at a multiple of four.
function zip(files) {
  const parts = [],
    list = [];
  let at = 0;
  for (const [name, data] of files) {
    const title = utf8(name);
    const about = [
      u16(20, 2048, 0, 0, 33),
      u32(crc32(data), data.length, data.length),
      u16(title.length),
    ];
    const space = -(at + 30 + title.length) & 3;
    const head = joined(
      u32(0x04034b50),
      ...about,
      u16(space),
      title,
      new Uint8Array(space),
    );
    list.push(
      joined(
        u32(0x02014b50),
        u16(20),
        ...about,
        u16(0, 0, 0, 0),
        u32(0, at),
        title,
      ),
    );
    parts.push(head, data);
    at += head.length + data.length;
  }
  return { body: joined(...parts), list: joined(...list), count: list.length };
}
const sized = (...parts) => {
  const body = joined(...parts);
  return joined(u32(body.length), body);
};
// Version 2 of Android's signature covers every byte of the file.
function signed({ body, list, count }, secret) {
  const { sign, publicKey, certificate } = signer(secret);
  const end = (start) =>
    joined(
      u32(0x06054b50),
      u16(0, 0, count, count),
      u32(list.length, start),
      u16(0),
    );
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
// Two apps whose names differ must not replace each other on a phone.
export function androidId(name) {
  const plain = name.replace(/[^A-Za-z0-9_]/g, "_").toLowerCase();
  const exact = /^[a-z][a-z0-9_]*$/.test(name);
  const mark = exact
    ? ""
    : "_" +
      Array.from(sha256(utf8(name)).subarray(0, 4), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
  return "yavr.app." + (/^[a-z]/.test(plain) ? plain : "app_" + plain) + mark;
}
export function androidApp(html, name, secret) {
  const id = androidId(name);
  if (id.length > 120) throw Error("Choose a shorter name with -o.");
  const words = name.replace(/[\0-\x1f\x7f]/g, " ");
  const start = String.fromCodePoint(words.codePointAt(0)).toUpperCase();
  const label =
    start + words.slice(String.fromCodePoint(words.codePointAt(0)).length);
  const change = {
    "yavr.app.placeholder": id,
    "YAVR LABEL": label,
    "M0,0z": letterPath(start.normalize("NFD")[0]),
  };
  // The page comes first, so that a glance tells whose file this is.
  const files = [[page, utf8(html)]];
  for (const [file, text] of Object.entries(shell)) {
    const data = decoded(text);
    files.push([
      file,
      file === "AndroidManifest.xml" || file === "res/drawable/letter.xml"
        ? retext(data, change)
        : data,
    ]);
  }
  return { data: signed(zip(files), secret), id };
}
export function isAndroidApp(data) {
  const start = data.subarray(0, 30 + page.length);
  return (
    start.length === 30 + page.length &&
    [0x50, 0x4b, 3, 4].every((b, i) => start[i] === b) &&
    [...page].every((c, i) => start[30 + i] === c.charCodeAt(0))
  );
}
