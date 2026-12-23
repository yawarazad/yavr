// A Float is a finite binary64 value. Normalise both signs of zero.
export function checkedFloat(x, fail, loc) {
  if (!Number.isFinite(x)) fail("Float overflow", loc, "R001");
  return x || 0;
}

// Scale the exact binary fraction, then round to nearest with even ties.
// Number.toFixed rounds ties differently and switches notation above 1e21.
function fixed(x, places) {
  const bits = new DataView(new ArrayBuffer(8));
  bits.setFloat64(0, Math.abs(x));
  const raw = bits.getBigUint64(0);
  const exponent = raw >> 52n;
  const significand = (raw & ((1n << 52n) - 1n)) + (exponent ? 1n << 52n : 0n);
  const shift = (exponent || 1n) - 1075n;
  const scaled = significand * 10n ** places;
  let n = scaled << shift;
  if (shift < 0n) {
    const denominator = 1n << -shift;
    const twice = 2n * (scaled % denominator);
    if (twice > denominator || (twice === denominator && n % 2n)) n++;
  }
  const sign = x < 0 && n ? "-" : "";
  if (!places) return sign + n;
  const digits = String(n).padStart(Number(places) + 1, "0");
  const split = digits.length - Number(places);
  return sign + digits.slice(0, split) + "." + digits.slice(split);
}

export function floatOperation(name, a, b, fail, loc) {
  switch (name) {
    case "float":
      // Convert a Decimal directly from its exact text, avoiding two roundings.
      return Number(String(a));
    case "parse_float": {
      const x = /^[+-]?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/.test(a)
        ? Number(a)
        : NaN;
      return Number.isFinite(x)
        ? { tag: "Some", payload: x || 0 }
        : { tag: "None" };
    }
    case "format_float":
      if (b < 0n || b > 17n) fail("Use 0 to 17 fractional digits", loc, "R003");
      return fixed(a, b);
    case "trunc":
      if (a < -(2 ** 63) || a >= 2 ** 63) fail("Integer overflow", loc, "R001");
      return BigInt(Math.trunc(a));
    case "sqrt":
      if (a < 0) fail("Square root of a negative number", loc, "R001");
      return Math.sqrt(a);
  }
  throw Error("Unknown float operation " + name);
}
