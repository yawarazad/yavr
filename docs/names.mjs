// Connect every name in a checked project to its declaration. Renaming uses
// this twice: to find what to change, and to prove that nothing else moved.
const isName = (token) => /^[A-Za-z_]/.test(token?.s ?? "");
export const tokenPlace = (token) =>
  `${token.file}:${token.line}:${token.column}`;

// Returns a map from each name token to the token that declares it. Built-in
// names map to null.
export function connect({ units, scopes, records }) {
  const found = new Map(),
    declared = new Map(), // Functions, types and cases by their linked name.
    order = new Map();
  for (const unit of units.values())
    unit.tokens.forEach((token, i) => order.set(token, i));
  const declare = (token) => found.set(token, token);
  // The name in a declaration follows words such as pub and fn.
  function named(unit, loc) {
    let i = order.get(loc);
    if (unit.tokens[i].s === "pub") i++;
    return i + 1;
  }
  // Call visit for each item between brackets, with the index of its start.
  function items(unit, open, visit) {
    let depth = 0;
    for (let i = open; i < unit.tokens.length; i++) {
      const { s } = unit.tokens[i];
      if (depth === 1 && ["(", "{", "<", ","].includes(unit.tokens[i - 1].s))
        if (isName(unit.tokens[i])) visit(unit.tokens[i]);
      if ("({<".includes(s)) depth++;
      if (")}>".includes(s) && --depth === 0) return i;
    }
  }
  for (const unit of units.values()) {
    const symbols = scopes.get(unit.file);
    const global = (name, index) => {
      const token = unit.tokens[index];
      declare(token);
      declared.set(symbols.get(name).key, token);
    };
    for (const [name, fn] of unit.functions)
      if (!fn.script) global(name, named(unit, fn.loc));
    for (const [name, record] of unit.records) {
      global(name, named(unit, record.loc));
      for (const field of record.fields) declare(field.loc);
    }
    for (const name of unit.enums.keys()) {
      const index = named(unit, unit.enumLocations.get(name));
      global(name, index);
      const { key } = symbols.get(name);
      items(unit, index + 1, (token) => {
        declare(token);
        declared.set(key + "." + token.s, token);
      });
    }
  }
  for (const unit of units.values()) connectUnit(unit);
  function connectUnit(unit) {
    const { tokens } = unit,
      symbols = scopes.get(unit.file),
      visible = new Map();
    const starts = [];
    for (const [name, { key }] of symbols) visible.set(name, declared.get(key));
    for (const { names, loc } of unit.imports) {
      starts.push(order.get(loc));
      for (const { alias, loc } of names) {
        found.set(loc, visible.get(alias));
        const i = order.get(loc);
        if (tokens[i + 1]?.s !== "as") continue;
        declare(tokens[i + 2]);
        visible.set(alias, tokens[i + 2]);
      }
    }
    const link = (token) => found.set(token, visible.get(token.s) ?? null);
    function expression(n, env) {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach((x) => expression(x, env));
      const { loc } = n;
      if (n.lambda) {
        const inner = new Map(env);
        for (const p of n.params) {
          declare(p.loc);
          inner.set(p.loc.s, p.loc);
        }
        return block(n.body, inner);
      }
      if (n.record) {
        link(loc);
        const { byName } = records.get(n.record);
        expression(n.from, env);
        for (const field of n.fields) {
          if (field.copied) continue;
          found.set(field.loc, byName.get(field.name).loc ?? null);
          expression(field.x, env);
        }
        return;
      }
      if (n.tag) {
        const at = order.get(loc);
        if (tokens[at - 1]?.s === ".") {
          let owner = at - 2;
          while (tokens[owner].s === ")") owner--;
          link(tokens[owner]);
          found.set(loc, declared.get(n.tag) ?? null);
        }
        return expression(n.payload ?? n.args, env);
      }
      if (n.field)
        found.set(loc, records.get(n.base.t)?.byName.get(n.field)?.loc ?? null);
      else if (n.name && isName(loc))
        found.set(loc, env.get(loc.s) ?? visible.get(loc.s) ?? null);
      for (const key of ["args", "list", "a", "b", "get", "set", "index"])
        expression(n[key], env);
      for (const key of ["fallback", "item", "base", "propagate"])
        expression(n[key], env);
      for (const { key, item } of n.entries ?? []) {
        expression(key, env);
        expression(item, env);
      }
    }
    function block(body, outer) {
      const env = new Map(outer);
      for (const s of body) {
        expression(s.x, env);
        let inner = env;
        if (["let", "var", "assign", "for", "with"].includes(s.kind)) {
          const at = order.get(s.loc);
          const token = isName(tokens[at + 1]) ? tokens[at + 1] : tokens[at];
          if (s.kind === "assign") found.set(token, env.get(token.s) ?? null);
          else {
            declare(token);
            if (s.kind === "for" || s.kind === "with") inner = new Map(env);
            inner.set(token.s, token);
          }
        }
        for (const child of [s.yes, s.no, s.body])
          if (child) block(child, inner);
        for (const arm of s.arms ?? []) {
          const scope = new Map(env);
          let at = order.get(arm.loc);
          if (tokens[at + 1].s === ".") {
            link(tokens[at]);
            at += 2;
            found.set(tokens[at], declared.get(arm.tag) ?? null);
          }
          if (tokens[at + 1].s === "(")
            items(unit, at + 1, (token) => {
              declare(token);
              if (token.s !== "_") scope.set(token.s, token);
            });
          block(arm.body, scope);
        }
      }
    }
    for (const fn of unit.functions.values()) {
      starts.push(order.get(fn.loc));
      if (!fn.script) continue;
      for (const s of fn.body) starts.push(order.get(s.loc));
    }
    for (const { loc } of unit.records.values()) starts.push(order.get(loc));
    for (const loc of unit.enumLocations.values()) starts.push(order.get(loc));
    for (const loc of unit.testLocations.values()) starts.push(order.get(loc));
    starts.sort((a, b) => a - b);
    for (const token of tokens) if (token.type) link(token);
    for (const fn of unit.functions.values()) {
      const env = new Map();
      if (!fn.script) {
        let at = named(unit, fn.loc) + 1;
        if (tokens[at].s === "<") {
          const own = new Map();
          at =
            items(unit, at, (token) => {
              declare(token);
              own.set(token.s, token);
            }) + 1;
          const end = starts.find((i) => i > at) ?? tokens.length;
          for (let i = at; i < end; i++)
            if (tokens[i].type && own.has(tokens[i].s))
              found.set(tokens[i], own.get(tokens[i].s));
        }
        items(unit, at, (token) => {
          declare(token);
          env.set(token.s, token);
        });
      }
      block(fn.body, env);
    }
    for (const body of unit.tests.values()) block(body, new Map());
  }
  return found;
}

// Which declaration each token of a file means, by position in the file. Two
// versions of a program with equal tables differ only in how things are called.
export function table(program) {
  const found = connect(program);
  const index = new Map();
  for (const unit of program.units.values())
    unit.tokens.forEach((token, i) => index.set(token, unit.file + ":" + i));
  return new Map(
    [...program.units.values()].map((unit) => [
      unit.file,
      unit.tokens
        .map((t) => (found.get(t) ? index.get(found.get(t)) : found.has(t)))
        .join(),
    ]),
  );
}
