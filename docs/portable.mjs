// Check the graph rooted in the entry module's public functions. Both library
// backends use this same boundary. Private and imported names stay private.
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
      if (n.unary === "-" && n.a.value === 1n << 63n) return;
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
