// Dates in UTC, from year 1 to 9999. native-files.mjs has the same rules.
const first = -62135596800,
  last = 253402300799;
const inRange = (t) => t >= first && t <= last;
function make([year, month, day, hour, minute, second]) {
  if (year < 1 || year > 9999 || month < 1 || month > 12) return;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return;
  if (day < 1 || second < 0 || second > 59) return;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  // A day past the end of the month moves into the next one.
  if (day > 31 || date.getUTCDate() !== day) return;
  return date.getTime() / 1000 + hour * 3600 + minute * 60 + second;
}
const parts = (t) => {
  const d = new Date(t * 1000);
  return [
    d.getUTCFullYear(),
    d.getUTCMonth() + 1,
    d.getUTCDate(),
    d.getUTCHours(),
    d.getUTCMinutes(),
    d.getUTCSeconds(),
  ];
};
function parse(text) {
  const m =
    /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d))?(?:Z|([+-])(\d\d):(\d\d))?)?$/.exec(
      text,
    );
  if (!m || text.endsWith("\n") || m[8] > 23 || m[9] > 59) return;
  const t = make([1, 2, 3, 4, 5, 6].map((i) => Number(m[i] ?? 0)));
  if (t === undefined) return;
  const shift = m[7] ? Number(m[8]) * 3600 + Number(m[9]) * 60 : 0;
  const result = m[7] === "+" ? t - shift : t + shift;
  return inRange(result) ? result : undefined;
}
export function timeOperation(name, value, fail, loc) {
  const option = (t) =>
    t === undefined ? { tag: "None" } : { tag: "Some", payload: BigInt(t) };
  if (name === "parse_time") return option(parse(value));
  if (name === "time_of") {
    const numbers = value.values.map(Number);
    return option(make(numbers));
  }
  const t = Number(value);
  if (!inRange(t)) fail("Use a time from year 1 to 9999", loc, "R003");
  if (name === "weekday")
    return BigInt(((((Math.floor(t / 86400) + 3) % 7) + 7) % 7) + 1);
  if (name === "local_offset") {
    const d = new Date(t * 1000),
      shown = new Date(0);
    shown.setUTCFullYear(d.getFullYear(), d.getMonth(), d.getDate());
    shown.setUTCHours(d.getHours(), d.getMinutes(), d.getSeconds());
    return BigInt(shown.getTime() / 1000 - t);
  }
  const p = parts(t);
  if (name === "date_of")
    return { record: "DateTime", values: p.map((n) => BigInt(n)) };
  const pad = (n, size = 2) => String(n).padStart(size, "0");
  return `${pad(p[0], 4)}-${pad(p[1])}-${pad(p[2])} ${pad(p[3])}:${pad(p[4])}:${pad(p[5])}`;
}
