import { callable, meant } from "./hints.mjs?v=alpha26";
import {
  builtins,
  collectionFunctions,
  valueFunctions,
} from "./standard.mjs?v=alpha26";
import { parameters, showType } from "./types.mjs?v=alpha26";
const handled = new Set(
  "print range len sum max min abs str int arg args lines".split(" "),
);
// Infer missing parts of a function signature from its body and call sites.
// Ordinary functions share one signature. Each generic call gets fresh variables.
// With a list of errors found, keep going: leave out what cannot be known and
// let the checker report the statement itself.
export function inferSignatures(functions, tests, fail, enums, rules, found) {
  const shaky = new Set();
  function attempt(action, f) {
    if (!found) return action();
    try {
      return action();
    } catch {
      shaky.add(f);
      // It may print in a part that could not be read.
      if (f) f.unsure = true;
      return null;
    }
  }
  if (
    !functions.usesLambda &&
    ![...functions.values()].some(
      (f) => f.typeParameters || !f.result || f.params.some((p) => !p.type),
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
  function term(s, variables) {
    if (!s) return fresh();
    if (variables?.has(s)) return variables.get(s);
    const args = parameters(s);
    return args.length
      ? [s.slice(0, s.indexOf("<")), ...args.map((arg) => term(arg, variables))]
      : s;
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
    } else if (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a[0] === b[0] &&
      a.length === b.length
    ) {
      for (let i = 1; i < a.length; i++) join(a[i], b[i], loc);
    }
    // Concrete conflicts keep their original locations in the normal checker.
  }
  function finish(t, label, loc) {
    if (!found) return complete(t, label, loc);
    try {
      return complete(t, label, loc);
    } catch (e) {
      if (!shaky.size) found.push(e);
      return null;
    }
  }
  function complete(t, label, loc, depth = 0) {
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
    const type =
      t[0] +
      "<" +
      t
        .slice(1)
        .map((x) => complete(x, label, loc, depth + 1))
        .join(",") +
      ">";
    if (type.length > 8192) fail("Inferred type is too large", loc, "E102");
    return type;
  }
  const genericCalls = [];
  const lambdas = [];
  const propagations = [];
  function signature(f, variables) {
    return {
      args: f.params.map((p) => term(p.type, variables)),
      out: term(f.result, variables),
    };
  }
  const signatures = new Map();
  const callers = new Map();
  const numericDefaults = [];
  for (const [name, f] of functions) {
    signatures.set(name, signature(f));
    callers.set(f, new Set());
  }
  function scan(body, parent, f, sig) {
    const env = new Map(parent);
    function expr(n) {
      const { name, loc, op } = n;
      if (n.lambda) {
        const inner = new Map(env);
        const args = n.params.map((p) => {
          const type = term(p.type);
          inner.set(p.name, type);
          return type;
        });
        const out = fresh();
        scan(n.body, inner, f, { out, lambda: true });
        lambdas.push({ n, args, out });
        return ["Fn", ...args, out];
      }
      if (n.fnref) {
        const target = signatures.get(n.fnref);
        return ["Fn", ...target.args, target.out];
      }
      if (n.method) {
        const [base, a, b] = n.args.map(expr);
        if (n.method === "append") join(base, ["List", a], loc);
        if (n.method === "remove") {
          join(base, ["Map", "Text", fresh()], loc);
          join(a, "Text", loc);
        }
        if (n.method === "slice") {
          join(a, "Int", loc);
          join(b, "Int", loc);
        }
        return base;
      }
      if (n.propagate && sig.lambda)
        fail(
          "Use ? in a named function. A short function cannot return early.",
          loc,
          "E102",
        );
      if (n.propagate) {
        const operand = expr(n.propagate);
        const ok = fresh(),
          error = fresh();
        join(operand, ["Result", ok, error], loc);
        propagations.push({ operand, out: sig.out, error, loc });
        return ok;
      }
      if (n.units !== undefined) return "Decimal";
      if ("value" in n)
        return {
          bigint: "Int",
          number: "Float",
          string: "Text",
          boolean: "Bool",
        }[typeof n.value];
      if (n.record) {
        if (n.from) join(expr(n.from), n.record, n.from.loc);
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
      if (n.tag) {
        if (n.tag === "None") return ["Option", fresh()];
        const type = n.tag.split(".")[0];
        const types = enums.get(type)?.payloads.get(n.tag) ?? [];
        n.payload?.forEach((arg, i) => {
          const actual = expr(arg);
          if (types[i]) join(actual, term(types[i].type), arg.loc);
        });
        return type;
      }
      if (n.list) {
        const item = fresh();
        for (const x of n.list) join(item, expr(x), x.loc);
        return ["List", item];
      }
      if (n.entries) {
        const item = fresh();
        for (const entry of n.entries) {
          join(expr(entry.key), "Text", entry.key.loc);
          join(item, expr(entry.item), entry.item.loc);
        }
        return ["Map", "Text", item];
      }
      if (n.set) {
        const base = expr(n.set);
        reads.push({ base, index: expr(n.index), result: expr(n.item), n });
        return base;
      }
      if (n.get) {
        const item = fresh();
        reads.push({
          base: expr(n.get),
          index: expr(n.index),
          result: item,
          n,
        });
        if (n.fallback) {
          join(item, expr(n.fallback), n.fallback.loc);
          return item;
        }
        return n.strict ? item : ["Option", item];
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
        let target = signatures.get(name);
        if (!target) {
          const known = env.get(name);
          if (
            known &&
            ((!builtins.has(name) &&
              !collectionFunctions.has(name) &&
              !handled.has(name)) ||
              resolve(known)[0] === "Fn")
          ) {
            const out = fresh();
            join(known, ["Fn", ...args, out], loc);
            return out;
          }
          if (collectionFunctions.has(name)) {
            const variables = new Map([
              ["T", fresh()],
              ["K", fresh()],
            ]);
            const [params, result] = collectionFunctions.get(name);
            params.forEach((type, i) => {
              if (args[i]) join(args[i], term(type, variables), loc);
            });
            return name === "keys" ? term(result) : (args[0] ?? fresh());
          }
          if (builtins.has(name)) {
            const [params, result] = builtins.get(name);
            params.forEach((type, i) => {
              if (!args[i]) return;
              if (Array.isArray(type)) numericDefaults.push([args[i], f]);
              else join(args[i], term(type), loc);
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
          if (name === "len") return "Int";
          if (name === "abs" || (args.length > 1 && valueFunctions.has(name))) {
            const value = args[0] ?? fresh();
            if (name !== "abs") join(value, args[1], loc);
            numericDefaults.push([value, f]);
            return value;
          }
          if (name === "sum" || valueFunctions.has(name)) {
            const item = fresh();
            if (args.length) join(args[0], ["List", item], loc);
            numericDefaults.push([item, f]);
            return item;
          }
          fail(
            "Unknown function " +
              name +
              meant(name, [...functions.keys(), ...callable]),
            loc,
            "E101",
          );
        }
        const callee = functions.get(name);
        if (callee.typeParameters) {
          if (args.length !== callee.params.length)
            fail(
              name +
                " expects " +
                callee.params.length +
                (callee.params.length === 1 ? " argument" : " arguments"),
              loc,
              "E102",
            );
          const variables = new Map(
            callee.typeParameters.map((p) => [p, fresh()]),
          );
          target = signature(callee, variables);
          genericCalls.push({ n, variables, args, callee });
        }
        if (f.inferEffects) callers.get(callee).add(f);
        for (let i = 0; i < Math.min(args.length, target.args.length); i++)
          join(target.args[i], args[i], loc);
        return target.out;
      }
      if (name) {
        if (!env.has(name))
          fail("Unknown name " + name + meant(name, env.keys()), loc, "E101");
        return env.get(name);
      }
      const a = expr(n.a);
      if (n.unary) {
        if (n.unary === "not") join(a, "Bool", loc);
        else numericDefaults.push([a, f]);
        return a;
      }
      const b = expr(n.b);
      if (op === "==" || op === "!=") {
        join(a, b, loc);
        return "Bool";
      }
      join(a, b, loc);
      if (op === "and" || op === "or") join(a, "Bool", loc);
      else numericDefaults.push([a, f]);
      return ["<", "<=", ">", ">="].includes(op) ? "Bool" : a;
    }
    for (const s of body) {
      if (attempt(() => statement(s) ?? true, f)) continue;
      // The rest of the function may still tell what it returns.
      sig.returns = true;
      if (s.name && !env.has(s.name)) env.set(s.name, term(s.type));
    }
    function statement(s) {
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
        case "with":
          scan(s.body, new Map(env).set(s.name, t), f, sig);
          break;
        case "for": {
          const item = fresh();
          reads.push({ base: t, result: item, n: s });
          scan(s.body, new Map(env).set(s.name, item), f, sig);
          break;
        }
        case "match":
          for (const arm of s.arms) {
            const inner = new Map(env);
            if (arm.tag === "_") {
              scan(arm.body, inner, f, sig);
              continue;
            }
            const payload = fresh();
            const types =
              enums.get(arm.tag.split(".")[0])?.payloads.get(arm.tag) ?? [];
            arm.bindings.forEach((name, i) =>
              inner.set(name, types[i] ? term(types[i].type) : payload),
            );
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
  // First collect explicit return expressions. A ? constrains only the
  // error type, and the enclosing success type can differ from the operand's.
  for (const { operand, out, error, loc } of propagations) {
    const type = resolve(operand);
    if (found && type?.[0] !== "Result") continue;
    if (!Array.isArray(type) || type[0] !== "Result")
      fail(
        "? expects Result, found " + (Array.isArray(type) ? type[0] : type),
        loc,
        "E102",
      );
    join(out, ["Result", fresh(), error], loc);
  }
  // A call, field or index can establish the collection type. Resolve those
  // constraints before defaulting otherwise ambiguous loops and gets to List.
  const ambiguous = [];
  let cursor = 0;
  function drain() {
    while (cursor < reads.length) attempt(() => settle(reads[cursor++]));
  }
  function settle(read) {
    const { n, result, index } = read,
      type = resolve(read.base);
    if (variable(type)) {
      if ((n.get || n.set) && !variable(resolve(index))) {
        join(
          type,
          resolve(index) === "Text"
            ? ["Map", "Text", result]
            : ["List", result],
          n.loc,
        );
      } else {
        (type.pending ??= []).push(read);
        if (n.get || n.set) (resolve(index).pending ??= []).push(read);
        if (!n.field) ambiguous.push(read);
      }
    } else if (n.field) {
      join(result, term(rules.member(type, n.field, n.loc).type), n.loc);
    } else {
      const map = type[0] === "Map";
      const keyed = n.get || n.set;
      if (keyed) join(index, map ? "Text" : "Int", n.loc);
      if (map || type[0] === "List")
        join(result, map && keyed ? type[2] : type[1], n.loc);
    }
  }
  drain();
  for (const read of ambiguous) {
    if (!variable(resolve(read.base))) continue;
    join(
      read.base,
      read.n.set ? ["Map", "Text", read.result] : ["List", read.result],
      read.n.loc,
    );
    drain();
  }
  for (const [t, f] of numericDefaults)
    if (variable(resolve(t)) && !shaky.has(f)) join(t, "Int");
  for (const { n, variables, args, callee } of genericCalls) {
    // Report a wrong outer container at its argument before reporting that
    // the absent element type could not be inferred.
    callee.params.forEach(({ type }, i) => {
      if (found) return;
      const actual = resolve(args[i]);
      if (!type.includes("<") || variable(actual)) return;
      if (!Array.isArray(actual) || !type.startsWith(actual[0] + "<"))
        fail(
          "Expected " +
            showType(type) +
            ", found " +
            (Array.isArray(actual) ? actual[0] : actual),
          n.args[i].loc,
          "E102",
        );
    });
    n.typeArguments = [...variables].map(([name, t]) =>
      finish(t, name + " in " + n.name, n.loc),
    );
  }
  for (const { n, args, out } of lambdas) {
    n.params.forEach((p, i) => {
      p.type ??= finish(args[i], "the type of " + p.name, p.loc);
    });
    n.type = finish(out, "the result of this function", n.loc);
  }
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
