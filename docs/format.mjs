import { parse } from "./yavr.mjs?v=alpha25";
// Lay out a program the standard way. Only spacing and blank lines change.
// Line breaks and comments stay where the author put them.
const token =
  /\/\/[^\n]*|#[^\n]*|[^\S\n]+|\n|"(?:[^"\\\n\r]|\\["nrt\\])*"|'(?:[^'\\\n\r]|\\['nrt\\])*'|[a-zA-Z_]\w*|\d+(?:\.\d+)?(?:(?:[eE][+-]?\d+)?f\b)?|->|=>|==|!=|<=|>=|[+*\/%-]=|[(){}\[\]:,+*/%=<>-]|./g;
const isComment = (s) => s.startsWith("#") || s.startsWith("//");
const isWord = (s) => /^[A-Za-z_]/.test(s);
// After these a value follows, so a minus is a sign and a brace is a map.
const expecting = new Set(
  "= += -= *= /= %= == != < <= > >= + - * / % ( [ , : and or not return in if while match assert print".split(
    " ",
  ),
);
const operators = new Set(
  "+ - * / % == != < <= > >= = += -= *= /= %=".split(" "),
);
// Compare programs without positions, so that any other change shows up.
const shape = (value) =>
  JSON.stringify(value, (key, v) => {
    if (
      ["loc", "typeLoc", "enumLocations", "testLocations", "tokens"].includes(
        key,
      )
    )
      return undefined;
    if (typeof v === "bigint") return "int " + v;
    if (v instanceof Map) return { map: [...v], payloads: v.payloads };
    if (v instanceof Set) return { set: [...v] };
    if (Array.isArray(v) && v.payloads)
      return { list: [...v], payloads: v.payloads };
    return typeof v === "function" ? undefined : v;
  });
export function format(source, file = "main.yavr") {
  const text = source.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
  const before = parse(text, file);
  const lines = [[]];
  for (const [s] of text.matchAll(token))
    if (s === "\n") lines.push([]);
    else lines.at(-1).push(s);
  // Each open bracket or indented block, with the indents for what is inside
  // it and for the line that ends it.
  const open = [];
  const out = [];
  let last = "",
    lineIndent = 0,
    blank = false;
  for (const raw of lines) {
    const lead = /^\s/.test(raw[0] ?? "") ? raw.shift() : "";
    const width = lead.replaceAll("\t", "    ").length;
    const parts = [];
    let gap = false;
    for (const s of raw)
      if (/^\s+$/.test(s)) gap = true;
      else {
        parts.push({ s: isComment(s) ? s.trimEnd() : s, gap });
        gap = false;
      }
    if (!parts.length) {
      blank = out.length > 0;
      continue;
    }
    const first = parts[0].s,
      note = isComment(first);
    // A comment takes the place it seems to belong to and ends no block.
    let depth = open.length;
    while (depth && open[depth - 1].block && width <= open[depth - 1].width)
      depth--;
    if (/^[)\]}]$/.test(first)) {
      while (depth && open[depth - 1].block) depth--;
      lineIndent = open[depth - 1].outer;
      open.length = depth;
    } else {
      const within = depth ? open[depth - 1].inner : 0;
      if (note) {
        if (blank) out.push("");
        blank = false;
        out.push(" ".repeat(within) + first);
        continue;
      }
      open.length = depth;
      // A value that continues from the line above moves in once. Inside
      // brackets it already has.
      const carried =
        !/^[([]$/.test(open.at(-1)?.s) &&
        (operators.has(last) || last === "and" || last === "or");
      lineIndent = within + (carried ? 4 : 0);
    }
    let line = "",
      prev = "",
      before = last;
    for (const { s, gap } of parts) {
      const top = open.at(-1);
      let space = prev !== "";
      if (isComment(s)) {
        line += "  " + s;
        break;
      }
      const angle = top?.s === "<";
      if (/^[)\],.?:]$/.test(s) || /^[(\[.]$/.test(prev)) space = false;
      if (prev === "sign" || prev === "tight" || prev === "<open")
        space = false;
      let mark = s;
      // An index follows its list directly. A list after print or return does not.
      if (s === "[" && prev !== "print" && !expecting.has(prev))
        space &&= ["=>", "->", "{", "}"].includes(prev);
      if (s === "(")
        space =
          prev === "print"
            ? gap
            : space &&
              (expecting.has(prev) || ["=>", "->", "{", "}"].includes(prev));
      else if (
        s === "<" &&
        (/^(List|Option|Result|Map)$/.test(prev) || before === "fn")
      ) {
        space = false;
        mark = "<open";
        open.push({ s, inner: lineIndent + 4, outer: lineIndent });
      } else if (angle && (s === ">" || s === ">=")) {
        open.pop();
        line += s === ">" ? s : "> =";
        before = prev;
        prev = s === ">" ? "name" : "=";
        continue;
      } else if (
        s === "-" &&
        (prev === ""
          ? expecting.has(last)
          : expecting.has(prev) || prev === "{")
      )
        mark = "sign";
      if (/^[(\[{]$/.test(s)) {
        const map =
          s === "{" &&
          (expecting.has(prev || last) ||
            prev === "tight" ||
            prev === "uses" ||
            prev === "sign");
        if (map) mark = "tight";
        open.push({ s, map, inner: lineIndent + 4, outer: lineIndent });
      } else if (/^[)\]}]$/.test(s)) {
        while (open.at(-1)?.block) open.pop();
        const from = open.pop();
        if (s === "}" && prev !== "") space = !from.map && prev !== "{";
      }
      line += (space ? " " : "") + s;
      before = prev;
      prev = mark;
      if (s !== mark && mark === "tight") prev = "tight";
    }
    const end = parts.filter(({ s }) => !isComment(s)).at(-1).s;
    // The end of a type such as List<Int> is not an operator.
    last = end === ">" && prev === "name" ? "name" : end;
    if (end === ":")
      open.push({
        block: true,
        width,
        inner: lineIndent + 4,
        outer: lineIndent,
      });
    if (blank) out.push("");
    blank = false;
    out.push(" ".repeat(lineIndent) + line);
  }
  const result = out.join("\n") + (out.length ? "\n" : "");
  const bare = (s) =>
    [...s.matchAll(token)]
      .map(([t]) => (isComment(t) ? t.trimEnd() : t))
      .filter((t) => /\S/.test(t))
      .join("");
  if (
    bare(result) !== bare(text) ||
    shape(parse(result, file)) !== shape(before)
  )
    throw Object.assign(
      new Error(
        "Cannot format this file without changing what it does. It was left as it is.",
      ),
      { code: "E301", file, line: 1, column: 1 },
    );
  return result;
}
