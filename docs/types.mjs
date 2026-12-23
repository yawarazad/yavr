// Types are stored in canonical spelling, such as Map<Text,List<Int>>. A
// function type lists its parameters followed by its result: Fn<Int,Bool>.
export function parameters(type) {
  const start = type.indexOf("<");
  if (start < 0) return [];
  const args = [];
  let depth = 0,
    from = start + 1;
  for (let i = from; i < type.length - 1; i++) {
    if (type[i] === "<") depth++;
    if (type[i] === ">") depth--;
    if (type[i] === "," && depth === 0) {
      args.push(type.slice(from, i));
      from = i + 1;
    }
  }
  args.push(type.slice(from, -1));
  return args;
}
export const isFunction = (t) => !!t?.startsWith("Fn<");
// Unit has no value to store. Functions can be passed, named and returned.
export const storable = (t) => !/\bUnit\b|\bFn</.test(t);
// Spell function types the way a program declares them.
export function showType(t) {
  if (!t?.includes("Fn<")) return t;
  const args = parameters(t).map(showType);
  if (isFunction(t)) {
    const result = args.pop();
    return "fn(" + args.join(", ") + ") -> " + result;
  }
  return t.slice(0, t.indexOf("<")) + "<" + args.join(",") + ">";
}
