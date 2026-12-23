// Types have canonical spellings after linking. Match a whole qualified
// name so a parameter T never replaces the T in another module's types::T.
const names = /(?:\$?[A-Za-z_]\w*::)?[A-Za-z_]\w*/g;

export function checkTypeParameters(fn, fail) {
  const used = new Set(
    [fn.result, ...fn.params.map((p) => p.type)].flatMap((t) => t.match(names)),
  );
  for (const name of fn.typeParameters)
    if (!used.has(name)) fail("Unused type parameter " + name, fn.loc, "E102");
}

export function substitution(fn, args, loc, fail) {
  const bindings = new Map(fn.typeParameters.map((p, i) => [p, args[i]]));
  return (type) => {
    let length = type.length;
    const result = type.replace(names, (name) => {
      const value = bindings.get(name);
      if (!value) return name;
      length += value.length - name.length;
      if (length > 8192) fail("Generic type is too large", loc, "E102");
      return value;
    });
    let depth = 0;
    for (const ch of result) {
      if (ch === "<") depth++;
      if (ch === ">") depth--;
      if (depth > 80) fail("Type is too deeply nested", loc, "E102");
    }
    return result;
  };
}

// Specialize the already checked tree once per distinct argument tuple.
// The interpreter and compiler then see the same concrete types. The source
// declarations stay intact for inspection and import resolution.
export function specialize(functions, roots, fail) {
  const work = [];
  let remaining = 100000;
  function enqueue(node, args) {
    const name = node.name;
    const key = name + "<" + args.join(",") + ">";
    node.name = key;
    delete node.typeArguments;
    if (functions.has(key)) return;
    if (work.length >= 256)
      fail("Project limit of 256 generic function instances", node.loc, "E102");
    const fn = functions.get(name);
    const replace = substitution(fn, args, node.loc, fail);
    const instance = {
      params: fn.params.map((p) => ({ name: p.name, type: replace(p.type) })),
      result: replace(fn.result),
      consoleWrite: fn.consoleWrite,
      usesC: fn.usesC,
      loc: fn.loc,
    };
    // Register before following nested calls, including recursion.
    functions.set(key, instance);
    work.push({ fn, instance, replace });
  }
  for (const n of roots) enqueue(n, n.typeArguments);
  for (const { fn, instance, replace } of work) {
    function copy(node) {
      if (!node || typeof node !== "object") return node;
      if (Array.isArray(node)) return node.map(copy);
      if (--remaining < 0)
        fail("Generic function expansion is too large", fn.loc, "E102");
      const result = {};
      for (const [key, value] of Object.entries(node)) {
        if (key === "loc" || key === "typeArguments") continue;
        result[key] =
          key === "t" || key === "type" ? replace(value) : copy(value);
      }
      if (node.loc) result.loc = node.loc;
      if (node.typeArguments) enqueue(result, node.typeArguments.map(replace));
      return result;
    }
    instance.body = copy(fn.body);
  }
}
