import {
  ascii,
  der,
  hmac,
  integer,
  inverse,
  joined,
  number,
  oid,
  selfSigned,
  sha256,
} from "./app-android-sign.mjs";
import { letterPath } from "./app-android.mjs";
import { bundleShell, shell } from "./app-android-shell.mjs";
import {
  appLabel,
  base64,
  decoded,
  firstLetter,
  utf8,
  zip,
  zipEnd,
} from "./app-parts.mjs";
// Write an app as an Android App Bundle, the format that Google Play takes.
// Google makes the installable files from it and signs them. The signature here
// only tells Google who uploads.
//
// Its XML and its table of resources are protocol buffers. A shape names the
// fields to look into, the texts that may change and the version number.
const item = { 2: { 1: "text" }, 7: { 6: "version" } };
const node = { 1: { 4: { 3: "text", 6: item } } };
node[1][5] = node;
const table = { 2: { 2: "text" } };
const counted = (n) => {
  const out = [];
  for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128);
  return Uint8Array.from([...out, n]);
};
const versionMark = 1234567890;
function changed(data, shape, change, version) {
  const parts = [];
  let at = 0;
  const count = () => {
    let n = 0;
    for (let scale = 1; ; scale *= 128) {
      const b = data[at++];
      n += (b & 127) * scale;
      if (b < 128) return n;
    }
  };
  while (at < data.length) {
    const from = at,
      key = count(),
      kind = key & 7,
      want = shape[key >> 3];
    if (kind === 0) {
      const n = count();
      if (want === "version" && n === versionMark)
        parts.push(counted(key), counted(version));
      else parts.push(data.subarray(from, at));
    } else if (kind === 2) {
      const size = count(),
        inside = data.subarray(at, at + size);
      at += size;
      let next = inside;
      if (want === "text")
        next = change.get(String.fromCharCode(...inside)) ?? inside;
      else if (want) next = changed(inside, want, change, version);
      parts.push(counted(key), counted(next.length), next);
    } else {
      at += kind === 1 ? 8 : 4;
      parts.push(data.subarray(from, at));
    }
  }
  return joined(...parts);
}
const power = (base, exponent, m) => {
  let out = 1n;
  for (const bit of exponent.toString(2)) {
    out = (out * out) % m;
    if (bit === "1") out = (out * base) % m;
  }
  return out;
};
// The next prime after a number that only the owner of the secret can make.
function primeFrom(secret, name) {
  const parts = Array.from({ length: 4 }, (_, i) =>
    hmac(secret, ascii(`yavr play ${name} ${i}`)),
  );
  // The two highest bits make the product of two primes 2048 bits long.
  const start = number(joined(...parts)) | (3n << 1022n) | 1n;
  const small = [];
  for (let n = 3; small.length < 1000; n += 2)
    if (small.every((p) => n % p)) small.push(n);
  const rest = small.map((p) => Number(start % BigInt(p)));
  for (let step = 0; ; step += 2) {
    if (small.some((p, i) => (rest[i] + step) % p === 0)) continue;
    const n = start + BigInt(step);
    if (n % 65537n !== 1n && isPrime(n)) return n;
  }
}
function isPrime(n) {
  let odd = n - 1n,
    halves = 0;
  while (!(odd & 1n)) {
    odd >>= 1n;
    halves++;
  }
  // Nobody chose these numbers to deceive the test, so eight rounds are plenty.
  return [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n].every((base) => {
    let x = power(base, odd, n);
    if (x === 1n || x === n - 1n) return true;
    for (let i = 1; i < halves; i++) {
      x = (x * x) % n;
      if (x === n - 1n) return true;
    }
    return false;
  });
}
const nothing = Uint8Array.of(5, 0);
const digestKind = der(48, oid(96, 134, 72, 1, 101, 3, 4, 2, 1), nothing);
export function uploader(secret) {
  if (secret.length !== 32) throw Error("The signing key is damaged");
  const [p, q] = ["p", "q"].map((name) => primeFrom(secret, name));
  const n = p * q,
    e = 65537n;
  const d = inverse(e, (p - 1n) * (q - 1n));
  const [dp, dq, back] = [d % (p - 1n), d % (q - 1n), inverse(q, p)];
  const bytes = (x) =>
    Uint8Array.from(x.toString(16).padStart(512, "0").match(/../g), (h) =>
      parseInt(h, 16),
    );
  function sign(message) {
    const digest = der(48, digestKind, der(4, sha256(message)));
    const m = number(
      joined(
        Uint8Array.of(0, 1),
        new Uint8Array(253 - digest.length).fill(255),
        Uint8Array.of(0),
        digest,
      ),
    );
    const a = power(m % p, dp, p),
      b = power(m % q, dq, q);
    const h = ((((a - b) % p) + p) * back) % p;
    return bytes(b + h * q);
  }
  const rsa = (last) =>
    der(48, oid(42, 134, 72, 134, 247, 13, 1, 1, last), nothing);
  const publicKey = der(
    48,
    rsa(1),
    der(3, Uint8Array.of(0), der(48, integer(n), integer(e))),
  );
  const { certificate, name } = selfSigned(rsa(11), publicKey, sign);
  const content = (last) => oid(42, 134, 72, 134, 247, 13, 1, 7, last);
  // The form of signature that Java's own tools make.
  const sealed = (message) =>
    der(
      48,
      content(2),
      der(
        160,
        der(
          48,
          integer(1n),
          der(49, digestKind),
          der(48, content(1)),
          der(160, certificate),
          der(
            49,
            der(
              48,
              integer(1n),
              der(48, name, integer(1n)),
              digestKind,
              rsa(1),
              der(4, sign(message)),
            ),
          ),
        ),
      ),
    );
  return { sign, sealed, publicKey, certificate };
}
export function validId(id) {
  return (
    id.length <= 150 &&
    /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(id)
  );
}
const page = "base/assets/app.html";
export function playBundle(html, name, secret, { id, version }) {
  const label = appLabel(name);
  const change = new Map(
    Object.entries({
      "yavr.app.placeholder": id,
      "YAVR LABEL": label,
      "YAVR VERSION": String(version),
      [versionMark]: String(version),
      "M0,0z": letterPath(firstLetter(label)),
    }).map(([from, to]) => [from, utf8(to)]),
  );
  const files = [
    [page, utf8(html)],
    ["base/dex/classes.dex", decoded(shell["classes.dex"])],
  ];
  for (const [file, text] of Object.entries(bundleShell)) {
    const place = file === "AndroidManifest.xml" ? "manifest/" + file : file;
    const shape = file.endsWith(".pb") ? table : node;
    files.push([
      "base/" + place,
      changed(decoded(text), shape, change, version),
    ]);
  }
  // The version of Google's bundletool that this layout follows.
  const tool = utf8("1.18.3");
  files.push([
    "BundleConfig.pb",
    joined(Uint8Array.of(10, tool.length + 2, 18, tool.length), tool),
  ]);
  const digest = (data) => base64(sha256(data));
  const sections = files.map(([file, data]) => [
    file,
    `Name: ${file}\r\nSHA-256-Digest: ${digest(data)}\r\n\r\n`,
  ]);
  const head = "Manifest-Version: 1.0\r\nCreated-By: YAVR\r\n\r\n";
  const manifest = utf8(head + sections.map(([, text]) => text).join(""));
  const signature = utf8(
    `Signature-Version: 1.0\r\nCreated-By: YAVR\r\nSHA-256-Digest-Manifest: ${digest(manifest)}\r\n\r\n` +
      sections
        .map(
          ([file, text]) =>
            `Name: ${file}\r\nSHA-256-Digest: ${digest(utf8(text))}\r\n\r\n`,
        )
        .join(""),
  );
  const packed = zip([
    ...files,
    ["META-INF/MANIFEST.MF", manifest],
    ["META-INF/YAVR.SF", signature],
    ["META-INF/YAVR.RSA", uploader(secret).sealed(signature)],
  ]);
  return joined(packed.body, packed.list, zipEnd(packed, packed.body.length));
}
export function isPlayBundle(data) {
  let start = "";
  for (const b of data.subarray(0, 30 + page.length))
    start += String.fromCharCode(b);
  return start.startsWith("PK\x03\x04") && start.endsWith(page);
}
