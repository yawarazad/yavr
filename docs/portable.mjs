// Check the graph rooted in the entry module's public functions. Both library
// backends use this same boundary. Private and imported names stay private.
const limit = 1n << 63n;
// The scalar functions that a run may move to WebAssembly together with key.
// Recursion is fine here. Answer nothing if any of them does something else,
// or if none of them can run for long.
export function scalarGroup(functions, key, loop) {
  const selected = new Map(),
    outer = new Set(),
    changed = new Map(),
    inner = new Set();
  let long = false,
    top = Boolean(loop);
  const number = (type) => type === "Int" || type === "Bool";
  function expr(n) {
    if (n.unary === "-" && n.a.value === limit) return true;
    if (!number(n.t)) return false;
    if (n.op) return expr(n.a) && expr(n.b);
    if (n.unary) return expr(n.a);
    if (["bigint", "boolean"].includes(typeof n.value)) return true;
    if (!n.name || n.builtin || n.callee || n.fnref || n.method || n.tag)
      return false;
    if (n.args) return n.args.every(expr) && visit(n.name);
    if (top && !inner.has(n.name)) outer.add(n.name);
    return true;
  }
  function block(body) {
    return body.every((s) => {
      if (s.kind === "while" || (s.kind === "for" && s.range)) long = true;
      else if (
        !"let var assign return if break continue".split(" ").includes(s.kind)
      )
        return false;
      if (top && s.kind === "return") return false;
      if (s.x && !expr(s.range ? s.x.args[0] : s.x)) return false;
      if (top && ["let", "var", "for"].includes(s.kind)) inner.add(s.name);
      if (top && s.kind === "assign" && !inner.has(s.name)) {
        outer.add(s.name);
        changed.set(s.name, s.x.t);
      }
      return [s.yes, s.no, s.body].every((child) => !child || block(child));
    });
  }
  function visit(name) {
    if (selected.has(name)) {
      long = true;
      return true;
    }
    const fn = functions.get(name);
    if (
      !fn ||
      fn.foreign ||
      fn.typeParameters ||
      fn.consoleWrite ||
      fn.params.length > 60 ||
      !fn.params.every((p) => number(p.type)) ||
      !number(fn.result)
    )
      return false;
    selected.set(name, fn);
    const before = top;
    top = false;
    const fine = block(fn.body);
    top = before;
    return fine;
  }
  if (!loop) return visit(key) && long ? { selected } : undefined;
  // Treat one loop of a larger function as a function of the variables around
  // it. Its first parameter asks it to run, or for a variable it changed.
  if (!block([loop]) || outer.size > 50) return;
  const names = [...outer];
  const params = [" mode", ...names].map((name) => ({ name, type: "Int" }));
  selected.set(key, { params, body: [loop], outputs: [...changed.keys()] });
  return { selected, names, changed: [...changed] };
}
export function portable(program) {
  const { functions, entry, inspect } = program;
  function reject(message, loc) {
    const { file, line, column } = loc ?? {};
    throw Object.assign(Error(message), { file, line, column, code: "E202" });
  }
  if (functions.has("main"))
    reject(
      "Build a module with pub fn declarations. Move the script or main to another file.",
      functions.get("main").loc,
    );
  const published = inspect().files[0].functions.filter((f) => f.public);
  if (!published.length)
    reject("Export at least one function with pub fn.", { line: 1, column: 1 });
  const selected = new Map(),
    visiting = new Set(),
    heights = new Map();
  function visit(key, loc) {
    if (visiting.has(key))
      reject(
        "Portable functions cannot call themselves, even indirectly.",
        loc,
      );
    if (heights.has(key)) return heights.get(key);
    if (visiting.size >= 100)
      reject("Portable calls are limited to 100 levels.", loc);
    const fn = functions.get(key);
    if (fn?.typeParameters)
      reject(
        "Export a concrete function that calls the generic helper.",
        fn.loc,
      );
    if (
      !fn ||
      fn.foreign ||
      fn.consoleWrite ||
      fn.params.some((p) => p.type !== "Int") ||
      !["Bool", "Int"].includes(fn.result)
    )
      reject(
        "Use a pure function with Int parameters and an Int or Bool result.",
        fn?.loc ?? loc,
      );
    if (fn.params.length > 64)
      reject("Use at most 64 parameters in a portable function.", fn.loc);
    visiting.add(key);
    selected.set(key, fn);
    let height = 1;
    function expr(n) {
      if (n.unary === "-" && n.a.value === limit) return;
      if (
        !["Int", "Bool"].includes(n.t) ||
        n.builtin ||
        n.propagate ||
        n.callee ||
        n.get ||
        n.lambda ||
        n.fnref ||
        n.method ||
        n.record ||
        n.field ||
        n.tag ||
        n.get ||
        n.set ||
        n.entries ||
        n.list
      )
        reject(
          "Portable code supports integer and boolean expressions and calls to scalar functions.",
          n.loc,
        );
      if (n.args) {
        height = Math.max(height, 1 + visit(n.name, n.loc));
        n.args.forEach(expr);
      }
      if (n.a) expr(n.a);
      if (n.b) expr(n.b);
    }
    function block(stmts) {
      for (const s of stmts) {
        if (
          ![
            "let",
            "var",
            "assign",
            "return",
            "if",
            "while",
            "break",
            "continue",
            "for",
          ].includes(s.kind) ||
          (s.kind === "for" && !s.range)
        )
          reject(
            "Use scalar assignments, if, while, for in range, break, continue or return.",
            s.loc,
          );
        if (s.x) expr(s.range ? s.x.args[0] : s.x);
        for (const child of [s.yes, s.no, s.body]) if (child) block(child);
      }
    }
    block(fn.body);
    if (height > 100)
      reject("Portable calls are limited to 100 levels.", fn.loc);
    visiting.delete(key);
    heights.set(key, height);
    return height;
  }
  const api = published.map(({ name }) => {
    const key = entry(name);
    visit(key);
    return { name, key, arity: functions.get(key).params.length };
  });
  return { selected, api };
}
