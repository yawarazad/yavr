import { validate } from "./check.mjs?v=alpha3";
// YAVR preview. Parse into a small expression tree, then interpret it directly.
const levels = ["or", "and", "== != < > <= >=", "+ -", "* / %"].map((s) =>
  s.split(" "),
);
const min = -(1n << 63n),
  max = ~min;
const reserved = new Set(
  "pub fn enum test uses let var if else for in match return assert or and not true false None Int Bool Text Unit List Option Result".split(
    " ",
  ),
);
export function prepare(source) {
  const tokens = [],
    functions = new Map(),
    enums = new Map(),
    tests = new Map();
  if (source.includes("\0") || /\r(?!\n)/.test(source))
    throw Object.assign(new Error("Invalid control character"), {
      code: "E001",
    });
  let line = 1,
    at = 0,
    budget = 50000,
    output = "",
    depth = 0;
  function fail(message, loc = tokens[at], code = "E001") {
    throw Object.assign(new Error(message), {
      line: loc?.line || line,
      column: loc?.column || 1,
      code,
    });
  }
  if (source.length > 50000) fail("Source limit is 50,000 characters");
  for (const m of source.matchAll(
    /\/\/[^\n]*|\s+|"(?:[^"\\\n\r]|\\["nrt\\])*"|[a-zA-Z_]\w*|\d+|->|=>|==|!=|<=|>=|[(){}\[\]:,+*/%=<>-]|./g,
  )) {
    const s = m[0];
    if (/^\s/.test(s)) line += s.split("\n").length - 1;
    else if (!s.startsWith("//"))
      tokens.push({
        s,
        line,
        column: m.index - source.lastIndexOf("\n", m.index - 1),
      });
  }
  const peek = () => tokens[at]?.s;
  const pop = () => tokens[at++]?.s ?? fail("Unexpected end of file");
  const eat = (s) => peek() === s && !!pop();
  function need(s) {
    if (!eat(s)) fail("Expected " + s + ", found " + (peek() ?? "end of file"));
  }
  function id() {
    if (reserved.has(peek()) || !/^[A-Za-z_]\w*$/.test(peek() || ""))
      fail("Expected a name");
    return pop();
  }
  function readText() {
    const token = tokens[at];
    try {
      return JSON.parse(pop());
    } catch {
      fail("Invalid text literal", token);
    }
  }
  function seq(end, read) {
    const xs = [];
    if (!eat(end)) {
      do xs.push(read());
      while (eat(","));
      need(end);
    }
    return xs;
  }
  function expr(rank = 0) {
    const loc = tokens[at];
    if (rank < levels.length) {
      let a = expr(rank + 1);
      while (levels[rank].includes(peek())) {
        const op = pop(),
          b = expr(rank + 1);
        a = { op, a, b, loc };
        if (rank === 2) break;
      }
      return a;
    }
    if (eat("(")) {
      const a = expr();
      need(")");
      return a;
    }
    if (eat("[")) return { list: seq("]", () => expr()), loc };
    if (peek() === "-" || peek() === "not")
      return { unary: pop(), a: expr(rank), loc };
    if (/^"/.test(peek() || "")) {
      return { value: readText(), loc };
    }
    if (/^\d/.test(peek() || "")) {
      const n = pop();
      if (n.length > 19 || /^0\d/.test(n)) fail("Invalid integer", loc);
      return { value: BigInt(n), loc };
    }
    if (eat("true")) return { value: true, loc };
    if (eat("false")) return { value: false, loc };
    if (eat("None")) return { tag: "None", loc };
    const name = id();
    if (eat(".")) {
      const member = id();
      if (member === "get" && eat("(")) {
        const index = expr();
        need(")");
        return { get: { name, loc }, index, loc };
      }
      return { tag: name + "." + member, loc };
    }
    if (eat("(")) return { name, args: seq(")", () => expr()), loc };
    return { name, loc };
  }
  function arm() {
    const loc = tokens[at];
    let tag, binding;
    if (eat("None")) tag = "None";
    else {
      tag = id();
      if (eat(".")) tag += "." + id();
      else {
        need("(");
        binding = id();
        need(")");
      }
    }
    need("=>");
    return { tag, binding, loc, body: block() };
  }
  function block() {
    need("{");
    const body = [];
    while (!eat("}")) {
      const loc = tokens[at],
        kind = peek();
      let st = { loc, kind };
      if (eat("if")) {
        st.x = expr();
        st.yes = block();
        st.no = eat("else") ? block() : [];
      } else if (eat("match")) {
        st.x = expr();
        need("{");
        st.arms = seq("}", arm);
      } else if (eat("for")) {
        st.name = id();
        need("in");
        st.x = expr();
        st.body = block();
      } else if (eat("let") || eat("var")) {
        st.name = id();
        if (eat(":")) st.type = type();
        need("=");
        st.x = expr();
      } else if (eat("return")) {
        if (peek() !== "}" && tokens[at]?.line === loc.line) st.x = expr();
      } else if (eat("assert")) st.x = expr();
      else if (tokens[at + 1]?.s === "=") {
        st.kind = "assign";
        st.name = id();
        need("=");
        st.x = expr();
      } else {
        st.kind = "call";
        st.x = expr();
        if (!st.x.args) fail("Expected a call", loc);
      }
      if (peek() !== "}" && tokens[at]?.line === tokens[at - 1]?.line)
        fail("Put each statement on a new line");
      body.push(st);
    }
    return body;
  }
  function type() {
    const t = pop();
    if (["List", "Option", "Result"].includes(t)) {
      need("<");
      const item = type();
      let args = item;
      if (t === "Result") {
        need(",");
        args += "," + type();
      }
      // A generic type can end immediately before an assignment.
      if (peek() === ">=")
        tokens[at] = { ...tokens[at], s: "=", column: tokens[at].column + 1 };
      else need(">");
      return t + "<" + args + ">";
    }
    if (!/^[a-zA-Z_]\w*$/.test(t)) fail("Expected a type", tokens[at - 1]);
    return t;
  }
  while (peek()) {
    const loc = tokens[at];
    if (eat("test")) {
      if (!/^"/.test(peek() || "")) fail("Expected test title");
      const title = readText();
      if (tests.size >= 200) fail("Preview limit of 200 tests");
      if (tests.has(title)) fail("Duplicate test");
      tests.set(title, block());
      continue;
    }
    eat("pub");
    if (eat("enum")) {
      const name = id();
      if (
        enums.has(name) ||
        functions.has(name) ||
        ["print", "range", "Some", "Ok", "Err"].includes(name)
      )
        fail("Duplicate type " + name, loc, "E101");
      need("{");
      const tags = seq("}", () => name + "." + id());
      if (!tags.length || new Set(tags).size !== tags.length)
        fail("An enum needs distinct cases", loc, "E104");
      enums.set(name, tags);
      continue;
    }
    need("fn");
    const name = id();
    need("(");
    const params = seq(")", () => {
      const name = id();
      need(":");
      return { name, type: type() };
    });
    need("->");
    const result = type();
    const consoleWrite = eat("uses");
    if (consoleWrite) {
      need("{");
      need("ConsoleWrite");
      need("}");
    }
    if (
      functions.has(name) ||
      enums.has(name) ||
      ["print", "range", "Some", "Ok", "Err"].includes(name)
    )
      fail("Duplicate function " + name, loc);
    functions.set(name, { params, result, consoleWrite, body: block(), loc });
  }
  validate(functions, tests, fail, enums);
  function check(value, t, loc) {
    // Tags and payload types have already been validated statically.
    if (enums.has(t) || t.startsWith("Option<") || t.startsWith("Result<")) {
      if (!value || typeof value.tag !== "string")
        fail("Expected " + t, loc, "E102");
      return value;
    }
    if (t.startsWith("List<") && Array.isArray(value)) {
      for (const v of value) {
        step(loc);
        check(v, t.slice(5, -1), loc);
      }
      return value;
    }
    if (
      typeof value !==
        new Map([
          ["Int", "bigint"],
          ["Text", "string"],
          ["Bool", "boolean"],
          ["Unit", "undefined"],
        ]).get(t) ||
      t.startsWith("List")
    )
      fail("Expected " + t, loc, "E102");
    return value;
  }
  function range(v, loc) {
    if (v < min || v > max) fail("Integer overflow", loc, "R001");
    return v;
  }
  function step(loc) {
    if (--budget < 0) fail("Preview step limit exceeded", loc, "R002");
  }
  function call(name, args, allowed, loc) {
    if (name === "print") {
      if (!allowed) fail("print needs uses {ConsoleWrite}", loc, "E105");
      if (args.length !== 1) fail("print expects one argument", loc);
      output += check(args[0], "Text", loc) + "\n";
      if (output.length > 20000) fail("Output limit exceeded", loc, "R002");
      return;
    }
    const f = functions.get(name);
    if (!f) fail("Unknown function " + name, loc, "E101");
    if (f.consoleWrite && !allowed)
      fail(name + " requires ConsoleWrite", loc, "E105");
    if (args.length !== f.params.length)
      fail("Wrong argument count for " + name, loc, "E102");
    if (++depth > 100) fail("Recursion limit exceeded", loc, "R002");
    const env = new Map();
    f.params.forEach((p, i) =>
      env.set(p.name, { v: check(args[i], p.type, loc) }),
    );
    const ret = run(f.body, env, f.consoleWrite, false);
    depth--;
    return check(ret?.v, f.result, f.loc);
  }
  function run(body, outer, allowed, test) {
    const env = new Map(outer);
    function same(a, b, loc) {
      step(loc);
      if (a === b) return true;
      if (a && typeof a === "object") {
        if (Array.isArray(a))
          return a.length === b.length && a.every((v, i) => same(v, b[i], loc));
        return a.tag === b.tag && same(a.payload, b.payload, loc);
      }
      return false;
    }
    function value(n) {
      const { loc, op } = n;
      step(loc);
      if ("value" in n)
        return typeof n.value === "bigint" ? range(n.value, loc) : n.value;
      if (n.tag)
        return { tag: n.tag, payload: n.args ? value(n.args[0]) : undefined };
      if (n.get) {
        const items = value(n.get),
          i = value(n.index);
        return i < 0n || i >= BigInt(items.length)
          ? { tag: "None" }
          : { tag: "Some", payload: items[Number(i)] };
      }
      if (n.list) return n.list.map(value);
      if (n.args) return call(n.name, n.args.map(value), allowed, loc);
      if (n.name) {
        if (!env.has(n.name)) fail("Unknown name " + n.name, loc, "E101");
        return env.get(n.name).v;
      }
      if (n.unary === "-" && n.a.value === -min) return min;
      const a = value(n.a);
      if (n.unary)
        return n.unary === "not"
          ? !check(a, "Bool", loc)
          : range(-check(a, "Int", loc), loc);
      if (op === "and")
        return check(a, "Bool", loc) && check(value(n.b), "Bool", loc);
      if (op === "or")
        return check(a, "Bool", loc) || check(value(n.b), "Bool", loc);
      const b = value(n.b);
      if (op === "==" || op === "!=") {
        const equal = same(a, b, loc);
        return op === "==" ? equal : !equal;
      }
      check(a, "Int", loc);
      check(b, "Int", loc);
      if ((op === "/" || op === "%") && !b)
        fail("Division by zero", loc, "R001");
      switch (op) {
        case "+":
          return range(a + b, loc);
        case "-":
          return range(a - b, loc);
        case "*":
          return range(a * b, loc);
        case "/":
          return range(a / b, loc);
        case "%":
          return a % b;
        case "<":
          return a < b;
        case ">":
          return a > b;
        case "<=":
          return a <= b;
        case ">=":
          return a >= b;
      }
    }
    for (const s of body) {
      step(s.loc);
      const v = s.range ? value(s.x.args[0]) : s.x ? value(s.x) : undefined;
      switch (s.kind) {
        case "let":
        case "var":
          if (env.has(s.name)) fail("Duplicate name " + s.name, s.loc, "E101");
          if (s.type) check(v, s.type, s.loc);
          env.set(s.name, { v, mutable: s.kind === "var", type: s.type });
          break;
        case "assign": {
          const cell = env.get(s.name);
          if (!cell?.mutable)
            fail("Expected a mutable variable", s.loc, "E103");
          if (cell.type) check(v, cell.type, s.loc);
          if (typeof cell.v !== typeof v)
            fail("Assignment changed type", s.loc, "E102");
          cell.v = v;
          break;
        }
        case "match": {
          const arm = s.arms.find((arm) => arm.tag === v.tag);
          const bindings = new Map(env);
          if (arm.binding) bindings.set(arm.binding, { v: v.payload });
          const ret = run(arm.body, bindings, allowed, test);
          if (ret) return ret;
          break;
        }
        case "if": {
          const r = run(
            check(v, "Bool", s.loc) ? s.yes : s.no,
            env,
            allowed,
            test,
          );
          if (r) return r;
          break;
        }
        case "for":
          if (s.range) {
            for (let i = 0n; i < v; i++) {
              step(s.loc);
              const ret = run(
                s.body,
                new Map(env).set(s.name, { v: i }),
                allowed,
                test,
              );
              if (ret) return ret;
            }
            break;
          }
          if (!Array.isArray(v)) fail("Expected a list", s.loc, "E102");
          for (const item of v) {
            step(s.loc);
            const r = run(
              s.body,
              new Map(env).set(s.name, { v: item }),
              allowed,
              test,
            );
            if (r) return r;
          }
          break;
        case "return":
          if (test) fail("Tests cannot return", s.loc);
          return { v };
        case "assert":
          if (!test || !check(v, "Bool", s.loc))
            fail(
              test ? "Assertion failed" : "Use assert inside a test",
              s.loc,
              "T001",
            );
          break;
        case "call":
          if (v !== undefined) fail("Unused result", s.loc, "E102");
      }
    }
  }
  function invoke(name, input) {
    const f = functions.get(name);
    if (
      !f ||
      f.params.length !== 1 ||
      f.params[0].type !== "Int" ||
      !["Bool", "Int", "Text"].includes(f.result) ||
      f.consoleWrite
    )
      fail(
        "Expected a pure function with one Int argument and a scalar result",
        f?.loc,
        "E102",
      );
    return call(name, [range(BigInt(input), f.loc)], false, f.loc);
  }
  function executeMode(mode) {
    if (mode === "check") return "OK\n";
    if (mode === "test") {
      if (!tests.size) fail("No tests found");
      let failed = 0;
      for (const [title, body] of tests) {
        budget = 50000;
        depth = 0;
        try {
          run(body, new Map(), false, true);
          output += "PASS " + title + "\n";
        } catch (e) {
          failed++;
          output +=
            "FAIL " + title + " · line " + e.line + " · " + e.message + "\n";
        }
      }
      if (failed) fail(output.trim(), undefined, "T001");
    } else call("main", [], true, functions.get("main")?.loc);
    return output;
  }
  return { functions, enums, invoke, executeMode };
}
export function execute(source, mode = "run") {
  return prepare(source).executeMode(mode);
}
export function compare(first, second, name, lo, hi) {
  if (
    !Number.isSafeInteger(lo) ||
    !Number.isSafeInteger(hi) ||
    hi < lo ||
    hi - lo > 1000
  )
    throw Error("Choose 1 to 1,001 consecutive safe integers");
  const before = prepare(first);
  let after;
  try {
    after = prepare(second);
  } catch (e) {
    e.side = "after";
    throw e;
  }
  const changes = [];
  let resultSize = 0;
  for (let i = lo; i <= hi; i++) {
    const a = before.invoke(name, i);
    let b;
    try {
      b = after.invoke(name, i);
    } catch (e) {
      e.side = "after";
      throw e;
    }
    if (typeof a !== typeof b)
      throw Error("Both functions must return the same type");
    if (a !== b) {
      const change = { input: i, before: literal(a), after: literal(b) };
      resultSize += change.before.length + change.after.length;
      if (resultSize > 50000)
        throw Error("Too much output. Try a smaller range.");
      changes.push(change);
    }
  }
  return { name, lo, hi, checked: hi - lo + 1, changes };
}
function literal(v) {
  return typeof v === "string" ? JSON.stringify(v) : String(v);
}
export function regression(name, change, side = "before") {
  return (
    'test "' +
    name +
    " at " +
    change.input +
    '" {\n    assert ' +
    name +
    "(" +
    change.input +
    ") == " +
    change[side] +
    "\n}"
  );
}
