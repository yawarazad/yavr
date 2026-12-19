import { textFunctions } from "./standard.mjs?v=alpha9";
// Infer missing parts of a function signature from its body and call sites.
// Each function has one signature. validate() checks the full tree afterwards.
export function inferSignatures(functions, tests, fail, parameters, rules) {
  if (
    ![...functions.values()].some(
      (f) => !f.result || f.params.some((p) => !p.type),
    )
  )
    return;
  const fresh = () => ({ link: null });
  const reads = [];
  const variable = (t) => typeof t === "object" && !Array.isArray(t);
  function resolve(t) {
    let root = t;
    while (variable(root) && root.link) root = root.link;
    if (variable(t) && root !== t) t.link = root;
    return root;
  }
  function term(s) {
    if (!s) return fresh();
    const args = parameters(s);
    return args.length ? [s.slice(0, s.indexOf("<")), ...args.map(term)] : s;
  }
  function contains(type, v, seen = new Set()) {
    type = resolve(type);
    if (type === v) return true;
    if (!Array.isArray(type) || seen.has(type)) return false;
    seen.add(type);
    return type.slice(1).some((child) => contains(child, v, seen));
  }
  function join(x, y, loc) {
    let a = resolve(x),
      b = resolve(y);
    if (a === b) return;
    if (variable(b)) [a, b] = [b, a];
    if (variable(a)) {
      if (contains(b, a))
        fail("A value cannot contain its own type", loc, "E102");
      a.link = b;
      if (a.pending) {
        for (const read of a.pending) reads.push(read);
        delete a.pending;
      }
    } else if (Array.isArray(a) && Array.isArray(b) && a[0] === b[0]) {
      for (let i = 1; i < a.length; i++) join(a[i], b[i], loc);
    }
    // Concrete conflicts keep their original locations in the normal checker.
  }
  function finish(t, label, loc, depth = 0) {
    t = resolve(t);
    if (variable(t))
      fail(
        "Cannot infer " +
          label +
          ". Add a type or call the function with a concrete value.",
        loc,
        "E102",
      );
    if (depth > 80) fail("Type is too deeply nested", loc, "E102");
    if (!Array.isArray(t)) return t;
    return (
      t[0] +
      "<" +
      t
        .slice(1)
        .map((x) => finish(x, label, loc, depth + 1))
        .join(",") +
      ">"
    );
  }
  const signatures = new Map();
  const callers = new Map();
  const plus = [];
  for (const [name, f] of functions) {
    signatures.set(name, {
      args: f.params.map((p) => term(p.type)),
      out: term(f.result),
    });
    callers.set(f, new Set());
  }
  function scan(body, parent, f, sig) {
    const env = new Map(parent);
    function expr(n) {
      const { name, loc, op } = n;
      if ("value" in n)
        return { bigint: "Int", string: "Text", boolean: "Bool" }[
          typeof n.value
        ];
      if (n.record) {
        const record = rules.constructorFields(n);
        for (const field of n.fields)
          join(expr(field.x), term(record.fields[field.slot].type), field.loc);
        return n.record;
      }
      if (n.field) {
        const result = fresh();
        reads.push({ base: expr(n.base), result, n });
        return result;
      }
      if (n.tag)
        return n.tag === "None" ? ["Option", fresh()] : n.tag.split(".")[0];
      if (n.list) {
        const item = fresh();
        for (const x of n.list) join(item, expr(x), x.loc);
        return ["List", item];
      }
      if (n.get) {
        const item = fresh();
        join(expr(n.get), ["List", item], loc);
        join(expr(n.index), "Int", loc);
        return ["Option", item];
      }
      if (n.args) {
        const args = n.args.map(expr);
        if (name === "print") {
          if (f.inferEffects) f.consoleWrite = true;
          return "Unit";
        }
        if (name === "Some") return ["Option", args[0] ?? fresh()];
        if (name === "Ok") return ["Result", args[0] ?? fresh(), fresh()];
        if (name === "Err") return ["Result", fresh(), args[0] ?? fresh()];
        const target = signatures.get(name);
        if (!target) {
          if (textFunctions.has(name)) {
            const [params, result] = textFunctions.get(name);
            params.forEach((type, i) => {
              if (args[i]) join(args[i], term(type), loc);
            });
            return term(result);
          }
          if (name === "args" || name === "lines") return ["List", "Text"];
          if (name === "arg") {
            if (args[0]) join(args[0], "Int", loc);
            if (args[1]) join(args[1], "Text", loc);
            return "Text";
          }
          if (name === "int") {
            if (args[0]) join(args[0], "Text", loc);
            return "Int";
          }
          if (name === "str") return "Text";
          if (name === "range") {
            if (args.length) join(args[0], "Int", loc);
            return ["List", "Int"];
          }
          if (name === "sum" || name === "len") {
            if (name === "sum" && args.length)
              join(args[0], ["List", "Int"], loc);
            return "Int";
          }
          fail("Unknown function " + name, loc, "E101");
        }
        if (f.inferEffects) callers.get(functions.get(name)).add(f);
        for (let i = 0; i < Math.min(args.length, target.args.length); i++)
          join(target.args[i], args[i], loc);
        return target.out;
      }
      if (name) {
        if (!env.has(name)) fail("Unknown name " + name, loc, "E101");
        return env.get(name);
      }
      const a = expr(n.a);
      if (n.unary) {
        const t = n.unary === "not" ? "Bool" : "Int";
        join(a, t, loc);
        return t;
      }
      const b = expr(n.b);
      if (op === "==" || op === "!=") {
        join(a, b, loc);
        return "Bool";
      }
      if (op === "+") {
        join(a, b, loc);
        plus.push(a);
        return a;
      }
      const t = op === "and" || op === "or" ? "Bool" : "Int";
      join(a, t, loc);
      join(b, t, loc);
      return ["<", "<=", ">", ">="].includes(op) ? "Bool" : t;
    }
    for (const s of body) {
      const t = s.x ? expr(s.x) : "Unit";
      switch (s.kind) {
        case "return":
          sig.returns = true;
          join(t, sig.out, s.loc);
          break;
        case "assert":
          join(t, "Bool", s.loc);
          break;
        case "let":
        case "var":
        case "assign": {
          const v =
            s.kind === "assign" && env.has(s.name)
              ? env.get(s.name)
              : term(s.type);
          join(v, t, s.loc);
          env.set(s.name, v);
          break;
        }
        case "if":
          join(t, "Bool", s.loc);
          scan(s.yes, env, f, sig);
          scan(s.no, env, f, sig);
          break;
        case "while":
          join(t, "Bool", s.loc);
          scan(s.body, env, f, sig);
          break;
        case "for": {
          const item = fresh();
          join(t, ["List", item], s.loc);
          scan(s.body, new Map(env).set(s.name, item), f, sig);
          break;
        }
        case "match":
          for (const arm of s.arms) {
            const inner = new Map(env);
            const payload = fresh();
            if (arm.binding) inner.set(arm.binding, payload);
            const variant = {
              Some: ["Option", payload],
              None: ["Option", fresh()],
              Ok: ["Result", payload, fresh()],
              Err: ["Result", fresh(), payload],
            };
            join(
              t,
              Object.hasOwn(variant, arm.tag)
                ? variant[arm.tag]
                : arm.tag.split(".")[0],
              arm.loc,
            );
            scan(arm.body, inner, f, sig);
          }
      }
    }
  }
  for (const [name, f] of functions) {
    const sig = signatures.get(name);
    scan(
      f.body,
      new Map(f.params.map((p, i) => [p.name, sig.args[i]])),
      f,
      sig,
    );
    if (!sig.returns) join(sig.out, "Unit", f.loc);
  }
  for (const body of tests.values()) scan(body, new Map(), {}, { out: "Unit" });
  // A call site or a later field read may first establish a receiver's type.
  // Wake reads when that variable is bound, without guessing by field name.
  for (const read of reads) {
    const type = resolve(read.base);
    if (variable(type)) (type.pending ??= []).push(read);
    else {
      const { field, loc } = read.n;
      join(read.result, term(rules.member(type, field, loc).type), loc);
    }
  }
  for (const t of plus) if (variable(resolve(t))) join(t, "Int");
  const queue = [...functions.values()].filter((f) => f.consoleWrite);
  for (const f of queue)
    for (const caller of callers.get(f)) {
      if (!caller.consoleWrite) {
        caller.consoleWrite = true;
        queue.push(caller);
      }
    }
  for (const [name, f] of functions) {
    const sig = signatures.get(name);
    f.params.forEach((p, i) => {
      p.type ??= finish(
        sig.args[i],
        "the type of " + p.name + " in " + name,
        f.loc,
      );
    });
    f.result ??= finish(sig.out, "the return type of " + name, f.loc);
  }
}
