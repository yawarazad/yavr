import { joined, sha256 } from "./app-android-sign.mjs";
// What the writers of Android, Windows and macOS apps share.
export const utf8 = (text) => new Uint8Array(new TextEncoder().encode(text));
export function decoded(text) {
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
export const little = (size, ...list) =>
  Uint8Array.from(
    list.flatMap((n) =>
      Array.from({ length: size }, (_, i) =>
        i < 6 ? Math.floor(n / 2 ** (8 * i)) & 255 : 0,
      ),
    ),
  );
export const u16 = (...list) => little(2, ...list);
export const u32 = (...list) => little(4, ...list);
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
// The filled squares of a letter, as columns and rows.
export function shapeOf(letter) {
  const out = [];
  [...(shapes[letter] ?? shapes["?"])].forEach((row, y) => {
    const bits = parseInt(row, 32);
    for (let x = 0; x < 5; x++) if (bits & (16 >> x)) out.push([x, y]);
  });
  return out;
}
const crcs = new Uint32Array(256);
export function crc32(data) {
  for (let n = 0; !crcs[255] && n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    crcs[n] = c;
  }
  let c = -1;
  for (const b of data) c = crcs[(c ^ b) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}
// Files are stored as they are, each starting at a multiple of four. Programs
// for macOS also need their permissions.
// Android wants every file to start at a multiple of four. The filler for that
// is not a valid field, and the tools of macOS refuse it.
export function zip(files, { permissions, aligned = false } = {}) {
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
    const space = aligned ? -(at + 30 + title.length) & 3 : 0;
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
        u16(permissions ? 0x0314 : 20),
        ...about,
        u16(0, 0, 0, 0),
        u32(permissions ? permissions(name) * 65536 : 0, at),
        title,
      ),
    );
    parts.push(head, data);
    at += head.length + data.length;
  }
  return { body: joined(...parts), list: joined(...list), count: list.length };
}
export const zipEnd = ({ list, count }, start) =>
  joined(
    u32(0x06054b50),
    u16(0, 0, count, count),
    u32(list.length, start),
    u16(0),
  );
// Two apps whose names differ must not replace each other or share saved data.
export function uniqueId(name) {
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
// The name people see. It starts with a capital letter.
export function appLabel(name) {
  const words = name.replace(/[\0-\x1f\x7f]/g, " ");
  const first = String.fromCodePoint(words.codePointAt(0));
  return first.toUpperCase() + words.slice(first.length);
}
export const firstLetter = (label) =>
  String.fromCodePoint(label.codePointAt(0)).normalize("NFD")[0];
export function base64(data) {
  const letters =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < data.length; i += 3) {
    const n = (data[i] << 16) | ((data[i + 1] ?? 0) << 8) | (data[i + 2] ?? 0);
    for (let k = 0; k < 4; k++)
      out += i + k <= data.length ? letters[(n >> (18 - 6 * k)) & 63] : "=";
  }
  return out;
}
