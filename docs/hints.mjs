import { builtins, collectionFunctions } from "./standard.mjs?v=alpha23";
// People bring habits from other languages. When something does not exist here,
// say how YAVR writes it. Every piece of code in these texts is tested.
const written = new Map([
  ["def function func fun sub proc", "Write fn, as in fn double(n) = n * 2"],
  [
    "class struct interface object",
    "Write record, as in record Point { x: Int, y: Int }",
  ],
  [
    "import include require using",
    "Built-in functions need no import. For your own file tools.yavr, write from tools import name",
  ],
  ["elif elsif elseif", "Write else if"],
  ["const val auto mut", "Write name = value"],
  [
    "switch case when",
    "Write match, as in match item { Some(x) => { print x }, None => { print 0 } }",
  ],
  [
    "try catch except throw raise",
    "Functions that can fail return a Result. Handle it with match or pass it on with ?",
  ],
  ["null nil undefined NULL nullptr", "Write None"],
  ["True TRUE", "Write true"],
  ["False FALSE", "Write false"],
  [
    "echo puts println printf console write putStrLn cout",
    "Write print, as in print value",
  ],
  ["input prompt gets readline readLine raw_input", "Write read_line()"],
  ["open", "Write read_file(path) or write_file(path, text)"],
  ["length size count strlen", "Write len(items)"],
  ["string String toString to_string Str", "Write str(value)"],
  ["sorted order_by", "Write sort(items) or sort_by(items, fn(item) = item)"],
  ["push add append_to", "Write items.append(value)"],
  ["filter map reduce forEach each", "Write a for loop that appends to a list"],
  ["max", "Sort and take the last, as in sort(items).get(len(items) - 1)"],
  ["min", "Sort and take the first, as in sort(items).get(0)"],
  ["abs", "Compare with zero, as in if n < 0:"],
  [
    "floor ceil",
    "Write round(value, 0) for a Decimal or trunc(value) for a Float",
  ],
  [
    "time date datetime Date",
    "Write now() for the time and date_of(now()) for its parts",
  ],
  ["loop until do", "Write while, as in while true:"],
  ["enumerate zip", "Write for i in range(len(items)): and items.get(i)"],
]);
const instead = new Map();
for (const [names, hint] of written)
  for (const name of names.split(" ")) instead.set(name, hint);
instead.set("type", "Write record for fields or enum for choices");

// Edit distance, stopping at 3. Transposed letters count as two edits.
export function distance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        row[j] + 1,
        next[j - 1] + 1,
        row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    row = next;
  }
  return row[b.length];
}
// The known name that somebody most likely meant.
export function similar(name, names) {
  if (name.length < 3) return;
  let best, near;
  for (const other of names) {
    if (other === name || !/^[A-Za-z]/.test(other)) continue;
    const far =
      other.toLowerCase() === name.toLowerCase() ? 0 : distance(name, other);
    if (far < 3 && far < name.length - 1 && !(far >= near))
      [best, near] = [other, far];
  }
  return best;
}
export const callable = [
  ...builtins.keys(),
  ...collectionFunctions.keys(),
  ..."print range len str int sum Some Ok Err args arg lines".split(" "),
];
// What to add after a message about a name that does not exist.
export function meant(name, names) {
  if (instead.has(name)) return `. ${instead.get(name)}`;
  const other = similar(name, names);
  return other ? `. Did you mean ${other}?` : "";
}
const methods = new Map([
  ["length", "Write len(items)"],
  ["size", "Write len(items)"],
  ["count", "Write len(items)"],
  ["push", "Write items = items.append(value)"],
  ["add", "Write items = items.append(value)"],
  ["sort", "Write sort(items)"],
  ["keys", "Write keys(items)"],
  ["log", "Write print, as in print value"],
]);
const renamed = {
  strip: "trim",
  toUpperCase: "upper",
  toLowerCase: "lower",
  includes: "contains",
  startsWith: "starts_with",
  startswith: "starts_with",
  endsWith: "ends_with",
  endswith: "ends_with",
};
// Text is changed by functions, not by methods.
export function method(name) {
  const message = "Unknown method " + name + ". ";
  if (methods.has(name)) return message + methods.get(name);
  const known = renamed[name] ?? name;
  const parameters = builtins.get(known)?.[0];
  if (parameters?.[0] === "Text")
    return `${message}Write ${known}(${["text", "part", "other"].slice(0, parameters.length).join(", ")})`;
  return (
    message +
    "Lists have get, set, append and slice. Maps have get, set and remove. Text has slice."
  );
}
// A mistake in the shape of a line. Tokens are texts. The statement starts at
// from and the reader stopped at at.
export function shape(tokens, from, at) {
  const [before, now, after] = [tokens[at - 1], tokens[at], tokens[at + 1]];
  const first = tokens[from];
  if (now === ";") return "Start a new line instead of writing ;";
  if (before === "f" && /^["']/.test(now ?? ""))
    return 'Join text with +, as in "Total " + str(4)';
  if (now === "[" && at === from + 1) {
    const end = tokens.indexOf("]", at);
    if (end > 0 && tokens[end + 1] === "=")
      return `Write ${first} = ${first}.set(${tokens.slice(at + 1, end).join(" ")}, value)`;
  }
  if (now === ":" && at === from + 1 && !instead.has(first))
    return `Write let ${first}: Int = 5`;
  if (before === "mut" && first === "let") return `Write var ${now} = 5`;
  if (now === "[" && at > from)
    return "Write items.get(0), which gives an Option, or items.get(0, 7) with a value for a missing one";
  if (now === "&" || (now === "|" && after === "|"))
    return now === "&" ? "Write and" : "Write or";
  if (now === "!") return "Write not";
  if (now === "*" && before === "*") return "YAVR has no **. Multiply instead";
  if (now === "=" && before === "==") return "Write ==";
  if (now === "." && (before === "." || /^\d/.test(before ?? "")))
    return "Write range(5) for the numbers from 0 to 4";
  if ((now === "+" || now === "-") && before === now && from === at - 2)
    return `Write ${first} ${now}= 1`;
  if (now === "if" && at > from)
    return "Write if as a line of its own, with an indented block below it";
  if (now === "for" && at > from)
    return "Write a for loop that appends to a list";
  if (now === "," && at === from + 1)
    return "Give each name its own line, as in a = 1";
  if (first === "else") return "Indent else like its if";
  if (at === from || at === from + 1) return instead.get(first);
}
