// Signed millionths. Keep the full integer intermediate until the result
// is rounded, then check its range. Decimal never goes through a JS Number.
const scale = 1000000n;
const min = -(1n << 63n),
  max = ~min;
const abs = (n) => (n < 0n ? -n : n);

export const Decimal = class {
  constructor(units) {
    this.units = units;
  }
  toString() {
    return format(this.units, 6).replace(/0+$/, "").replace(/\.$/, ".0");
  }
};

function format(units, places) {
  const n = abs(units);
  const fraction = String(n % scale)
    .padStart(6, "0")
    .slice(0, places);
  return (
    (units < 0n ? "-" : "") + String(n / scale) + (places ? "." + fraction : "")
  );
}

export function decimalUnits(text) {
  const parts = /^([+-]?)([0-9]+)(?:\.([0-9]{1,6}))?$/.exec(text);
  if (!parts) return;
  const whole = parts[2].replace(/^0+/, "");
  if (whole.length > 13) return;
  const n = BigInt(whole + (parts[3] ?? "").padEnd(6, "0"));
  return parts[1] === "-" ? -n : n;
}

function checked(n, fail, loc) {
  if (n < min || n > max) fail("Decimal overflow", loc, "R001");
  return new Decimal(n);
}

function nearest(a, b) {
  const q = a / b;
  if (2n * abs(a % b) < abs(b)) return q;
  return a < 0n === b < 0n ? q + 1n : q - 1n;
}

export function decimalOperation(op, a, b, fail, loc) {
  if (op === "decimal") return checked(a * scale, fail, loc);
  if (op === "parse_decimal") {
    const n = decimalUnits(a);
    return n === undefined || n < min || n > max
      ? { tag: "None" }
      : { tag: "Some", payload: new Decimal(n) };
  }
  const x = a.units;
  if (op === "round" || op === "format_decimal") {
    if (b < 0n || b > 6n) fail("Use 0 to 6 decimal places", loc, "R003");
    const factor = 10n ** (6n - b);
    const result = checked(nearest(x, factor) * factor, fail, loc);
    return op === "round" ? result : format(result.units, Number(b));
  }
  if (op === "negate") return checked(-x, fail, loc);
  const y = b.units;
  if ((op === "/" || op === "%") && !y) fail("Division by zero", loc, "R001");
  switch (op) {
    case "+":
      return checked(x + y, fail, loc);
    case "-":
      return checked(x - y, fail, loc);
    case "*":
      return checked(nearest(x * y, scale), fail, loc);
    case "/":
      return checked(nearest(x * scale, y), fail, loc);
    case "%":
      return new Decimal(x % y);
    case "<":
      return x < y;
    case "<=":
      return x <= y;
    case ">":
      return x > y;
    case ">=":
      return x >= y;
  }
  throw Error("Unknown decimal operation " + op);
}
