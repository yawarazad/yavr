// Sign an Android app with ECDSA on the P-256 curve, without other tools. The
// key stays in one file of the person who builds the app. The number used for
// each signature comes from the key and the message (RFC 6979), so building
// the same app twice gives the same file.
const K = new Uint32Array(64);
const first = new Uint32Array(8);
// Filled on first use, so that other commands start without this work.
function constants() {
  // The constants are the first bits of roots of the first 64 primes.
  const root = (n, power) => {
    let low = 0n,
      high = 1n << 36n;
    const target = BigInt(n) << BigInt(32 * power);
    while (high - low > 1n) {
      const middle = (low + high) >> 1n;
      if (middle ** BigInt(power) <= target) low = middle;
      else high = middle;
    }
    return Number(low & 0xffffffffn);
  };
  let count = 0;
  for (let n = 2; count < 64; n++) {
    let prime = true;
    for (let d = 2; d * d <= n; d++) if (n % d === 0) prime = false;
    if (!prime) continue;
    if (count < 8) first[count] = root(n, 2);
    K[count++] = root(n, 3);
  }
}
export function sha256(data) {
  if (!K[0]) constants();
  const h = Uint32Array.from(first),
    w = new Uint32Array(64);
  const size = data.length,
    full = size - (size % 64);
  const tail = new Uint8Array(size % 64 < 56 ? 64 : 128);
  tail.set(data.subarray(full));
  tail[size % 64] = 128;
  const end = new DataView(tail.buffer);
  end.setUint32(tail.length - 8, Math.floor(size / 0x20000000));
  end.setUint32(tail.length - 4, (size * 8) >>> 0);
  const blocks = (bytes, stop) => {
    for (let at = 0; at < stop; at += 64) {
      for (let i = 0; i < 16; i++) {
        const j = at + i * 4;
        w[i] =
          (bytes[j] << 24) |
          (bytes[j + 1] << 16) |
          (bytes[j + 2] << 8) |
          bytes[j + 3];
      }
      for (let i = 16; i < 64; i++) {
        const a = w[i - 15],
          b = w[i - 2];
        w[i] =
          w[i - 16] +
          w[i - 7] +
          (((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3)) +
          (((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10));
      }
      let [a, b, c, d, e, f, g, z] = h;
      for (let i = 0; i < 64; i++) {
        const t =
          (z +
            (((e >>> 6) | (e << 26)) ^
              ((e >>> 11) | (e << 21)) ^
              ((e >>> 25) | (e << 7))) +
            ((e & f) ^ (~e & g)) +
            K[i] +
            w[i]) |
          0;
        const s =
          ((((a >>> 2) | (a << 30)) ^
            ((a >>> 13) | (a << 19)) ^
            ((a >>> 22) | (a << 10))) +
            ((a & b) ^ (a & c) ^ (b & c))) |
          0;
        z = g;
        g = f;
        f = e;
        e = (d + t) | 0;
        d = c;
        c = b;
        b = a;
        a = (t + s) | 0;
      }
      [a, b, c, d, e, f, g, z].forEach((v, i) => (h[i] += v));
    }
  };
  blocks(data, full);
  blocks(tail, tail.length);
  const out = new Uint8Array(32),
    view = new DataView(out.buffer);
  h.forEach((v, i) => view.setUint32(i * 4, v));
  return out;
}
export function joined(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
export function hmac(key, ...parts) {
  const block = new Uint8Array(64);
  block.set(key);
  return sha256(
    joined(
      block.map((b) => b ^ 0x5c),
      sha256(
        joined(
          block.map((b) => b ^ 0x36),
          ...parts,
        ),
      ),
    ),
  );
}
export const number = (bytes) =>
  bytes.reduce((n, b) => (n << 8n) | BigInt(b), 0n);
const bytes32 = (n) =>
  Uint8Array.from({ length: 32 }, (_, i) =>
    Number((n >> BigInt(248 - i * 8)) & 255n),
  );
const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const G = [
  0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n,
  0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n,
  1n,
];
const mod = (a, m) => ((a % m) + m) % m;
export function inverse(a, m) {
  let [r, next, s, t] = [m, mod(a, m), 0n, 1n];
  while (next) {
    const q = r / next;
    [r, next] = [next, r - q * next];
    [s, t] = [t, s - q * t];
  }
  return mod(s, m);
}
// Points are held as x/z², y/z³ so that only the last step divides.
function twice([x, y, z]) {
  const d = (z * z) % P,
    g = (y * y) % P,
    b = (x * g) % P,
    a = mod(3n * (x - d) * (x + d), P);
  const u = mod(a * a - 8n * b, P);
  return [u, mod(a * (4n * b - u) - 8n * g * g, P), mod(2n * y * z, P)];
}
function plus(p, q) {
  if (!p[2]) return q;
  if (!q[2]) return p;
  const a = (p[2] * p[2]) % P,
    b = (q[2] * q[2]) % P;
  const u = (p[0] * b) % P,
    s = (((p[1] * b) % P) * q[2]) % P;
  const h = mod(q[0] * a - u, P),
    r = mod(((q[1] * a) % P) * p[2] - s, P);
  if (!h) return r ? [1n, 1n, 0n] : twice(p);
  const i = (h * h) % P,
    j = (h * i) % P,
    v = (u * i) % P;
  const x = mod(r * r - j - 2n * v, P);
  return [x, mod(r * (v - x) - s * j, P), (((h * p[2]) % P) * q[2]) % P];
}
function times(k) {
  let sum = [1n, 1n, 0n],
    step = G;
  for (; k; k >>= 1n) {
    if (k & 1n) sum = plus(sum, step);
    step = twice(step);
  }
  const z = inverse(sum[2], P),
    square = (z * z) % P;
  return [(sum[0] * square) % P, (((sum[1] * square) % P) * z) % P];
}
export const der = (tag, ...parts) => {
  const body = joined(...parts),
    n = body.length;
  const size = n < 128 ? [n] : n < 256 ? [129, n] : [130, n >> 8, n & 255];
  return joined(Uint8Array.of(tag, ...size), body);
};
export const integer = (n) => {
  let digits = n.toString(16);
  if (digits.length % 2) digits = "0" + digits;
  const list = digits.match(/../g).map((x) => parseInt(x, 16));
  return der(2, Uint8Array.from(list[0] > 127 ? [0, ...list] : list));
};
export const oid = (...list) => der(6, Uint8Array.from(list));
const ecdsa = der(48, oid(42, 134, 72, 206, 61, 4, 3, 2));
export const ascii = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
// Android and Google Play want a certificate around the key and compare only its
// bytes.
export function selfSigned(method, publicKey, sign) {
  const name = der(
    48,
    der(49, der(48, oid(85, 4, 3), der(12, ascii("YAVR app")))),
  );
  const about = der(
    48,
    der(160, integer(2n)),
    integer(1n),
    method,
    name,
    der(48, der(23, ascii("200101000000Z")), der(24, ascii("99991231235959Z"))),
    name,
    publicKey,
  );
  const certificate = der(
    48,
    about,
    method,
    der(3, Uint8Array.of(0), sign(about)),
  );
  return { certificate, name };
}
export function signer(secret) {
  const key = number(secret);
  if (secret.length !== 32 || key < 1n || key >= N)
    throw Error("The signing key is damaged");
  function sign(message) {
    const hash = sha256(message);
    const z = number(hash),
      seed = joined(secret, bytes32(mod(z, N)));
    let v = new Uint8Array(32).fill(1),
      k = new Uint8Array(32);
    for (const mark of [0, 1]) {
      k = hmac(k, v, Uint8Array.of(mark), seed);
      v = hmac(k, v);
    }
    for (;;) {
      v = hmac(k, v);
      const once = number(v);
      if (once > 0n && once < N) {
        const r = times(once)[0] % N,
          s = (inverse(once, N) * mod(z + r * key, N)) % N;
        if (r && s) return der(48, integer(r), integer(s));
      }
      k = hmac(k, v, Uint8Array.of(0));
      v = hmac(k, v);
    }
  }
  const [x, y] = times(key);
  const publicKey = der(
    48,
    der(
      48,
      oid(42, 134, 72, 206, 61, 2, 1),
      oid(42, 134, 72, 206, 61, 3, 1, 7),
    ),
    der(3, Uint8Array.of(0, 4), bytes32(x), bytes32(y)),
  );
  const { certificate } = selfSigned(ecdsa, publicKey, sign);
  return { sign, publicKey, certificate };
}
