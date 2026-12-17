// A closed set of types, simple lexical scopes and one externally visible effect.
const prim = { bigint: "Int", boolean: "Bool", string: "Text" };
const isList = (t) => t?.startsWith("List<");
const high = 1n << 63n;

export function validate(functions, tests, fail) {
  if (!functions.size && !tests.size) fail("Expected a function or test");
  function requireType(got, want, loc) {
    if (want && got !== want)
      fail("Expected " + want + ", found " + got, loc, "E102");
    return got;
  }
  function bind(env, name, type, mutable, loc) {
    if (
      env.has(name) ||
      functions.has(name) ||
      ["print", "range"].includes(name)
    )
      fail("Duplicate name " + name, loc, "E101");
    env.set(name, { type, mutable });
  }
  function block(body, outer, fn) {
    const env = new Map(outer);
    function lookup(name, loc) {
      if (!env.has(name)) fail("Unknown name " + name, loc, "E101");
      return env.get(name);
    }
    function expr(n, want) {
      const { loc, name, op } = n;
      function infer() {
        if ("value" in n) {
          if (typeof n.value === "bigint" && n.value >= high)
            fail("Integer literal outside signed 64-bit range", loc, "E102");
          return prim[typeof n.value];
        }
        if (n.list) {
          let element = isList(want) ? want.slice(5, -1) : undefined;
          for (const item of n.list) element = expr(item, element);
          if (!element)
            fail("An empty list needs a type such as List<Int>", loc, "E102");
          return "List<" + element + ">";
        }
        if (n.args) {
          const f =
            name === "print"
              ? {
                  params: [{ type: "Text" }],
                  result: "Unit",
                  consoleWrite: true,
                }
              : functions.get(name);
          if (!f) fail("Unknown function " + name, loc, "E101");
          if (f.consoleWrite && !fn.consoleWrite)
            fail(name + " needs uses {ConsoleWrite}", loc, "E105");
          if (n.args.length !== f.params.length)
            fail(
              name + " expects " + f.params.length + " arguments",
              loc,
              "E102",
            );
          n.args.forEach((arg, i) => expr(arg, f.params[i].type));
          return f.result;
        }
        if (name) return lookup(name, loc).type;
        if (n.unary) {
          if (n.unary === "-" && n.a.value === high) return "Int";
          return expr(n.a, n.unary === "not" ? "Bool" : "Int");
        }
        if (op === "==" || op === "!=") {
          const t = expr(n.a);
          if (isList(t) || t === "Unit")
            fail("Compare scalar values only", loc, "E102");
          expr(n.b, t);
          return "Bool";
        }
        if (op === "and" || op === "or") {
          expr(n.a, "Bool");
          expr(n.b, "Bool");
          return "Bool";
        }
        expr(n.a, "Int");
        expr(n.b, "Int");
        return ["<", "<=", ">", ">="].includes(op) ? "Bool" : "Int";
      }
      return (n.t = requireType(infer(), want, loc));
    }
    let returns = false;
    for (const s of body) {
      const { kind, name, x, loc } = s;
      if (returns) fail("Unreachable statement", loc, "E106");
      switch (kind) {
        case "let":
        case "var":
          bind(env, name, expr(x, s.type), kind === "var", loc);
          break;
        case "assign": {
          const cell = lookup(name, loc);
          if (!cell.mutable) fail(name + " is immutable", loc, "E103");
          expr(x, cell.type);
          break;
        }
        case "call":
          expr(x, "Unit");
          break;
        case "assert":
          if (!fn.test) fail("Use assert inside a test", loc);
          expr(x, "Bool");
          break;
        case "return":
          if (fn.test) fail("Tests cannot return", loc);
          if (x) expr(x, fn.result);
          else requireType("Unit", fn.result, loc);
          returns = true;
          break;
        case "if": {
          expr(x, "Bool");
          const yes = block(s.yes, env, fn),
            no = block(s.no, env, fn);
          returns = yes && no;
          break;
        }
        case "for": {
          const scope = new Map(env);
          let t;
          if (x.name === "range" && x.args) {
            if (x.args.length !== 1)
              fail("range expects one upper bound", loc, "E102");
            expr(x.args[0], "Int");
            t = "List<Int>";
            s.range = true;
          } else t = expr(x);
          if (!isList(t)) fail("Expected a list", loc, "E102");
          bind(scope, name, t.slice(5, -1), false, loc);
          block(s.body, scope, fn);
          break;
        }
      }
    }
    return returns;
  }
  for (const [name, fn] of functions) {
    if (name === "main" && (fn.params.length || fn.result !== "Unit"))
      fail("Expected main() -> Unit", fn.loc, "E102");
    const scope = new Map();
    for (const param of fn.params)
      bind(scope, param.name, param.type, false, fn.loc);
    if (!block(fn.body, scope, fn) && fn.result !== "Unit")
      fail(
        name + " must return " + fn.result + " on every path",
        fn.loc,
        "E106",
      );
  }
  for (const body of tests.values()) block(body, new Map(), { test: true });
}
