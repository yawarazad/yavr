import { builtins } from "./standard.mjs?v=alpha16";
import { inferSignatures } from "./infer.mjs?v=alpha16";
import { recordRules } from "./records.mjs?v=alpha16";
import {
  checkTypeParameters,
  specialize,
  substitution,
} from "./generics.mjs?v=alpha16";
// A closed set of types, simple lexical scopes and one externally visible effect.
const prim = {
  bigint: "Int",
  number: "Float",
  boolean: "Bool",
  string: "Text",
};
const numeric = ["Int", "Decimal", "Float"];
const isList = (t) => t?.startsWith("List<");
const isMap = (t) => t?.startsWith("Map<");
const high = 1n << 63n;

// Types are stored in canonical spelling. Split only on the outermost comma.
export function parameters(type) {
  const start = type.indexOf("<");
  if (start < 0) return [];
  let depth = 0;
  for (let i = start + 1; i < type.length - 1; i++) {
    if (type[i] === "<") depth++;
    if (type[i] === ">") depth--;
    if (type[i] === "," && depth === 0)
      return [type.slice(start + 1, i), type.slice(i + 1, -1)];
  }
  return [type.slice(start + 1, -1)];
}
export function variants(t, enums) {
  if (enums.has(t)) return new Map(enums.get(t).map((tag) => [tag, null]));
  if (t.startsWith("Option<"))
    return new Map([
      ["Some", parameters(t)[0]],
      ["None", null],
    ]);
  if (t.startsWith("Result<")) {
    const [ok, err] = parameters(t);
    return new Map([
      ["Ok", ok],
      ["Err", err],
    ]);
  }
}
export function validate(functions, tests, fail, enums, scopes, records) {
  if (!functions.size && !tests.size && !enums.size && !records.size)
    fail('Try a first line like print "Hello, world!"');
  // Shared by all modules. User declarations alone appear in project inspection.
  const fields = ["line", "column", "message"].map((name, slot) => ({
    name,
    slot,
    type: name === "message" ? "Text" : "Int",
  }));
  records.set("JsonError", {
    name: "JsonError",
    fields,
    byName: new Map(fields.map((f) => [f.name, f])),
  });
  function mapType(item, loc) {
    if (/\bUnit\b/.test(item)) fail("A map cannot store Unit", loc, "E102");
    return "Map<Text," + item + ">";
  }
  const roots = [];
  function declared(t, loc, typeParameters) {
    if (typeParameters?.includes(t)) return;
    const args = parameters(t);
    if (isMap(t)) mapType(args[1], loc);
    if (args.length) args.forEach((arg) => declared(arg, loc, typeParameters));
    else if (
      !records.has(t) &&
      !enums.has(t) &&
      ![...numeric, "Bool", "Text", "Unit", "Json"].includes(t)
    )
      fail("Unknown type " + t, loc, "E102");
  }
  const rules = recordRules(records, parameters, declared, fail);
  inferSignatures(functions, tests, fail, parameters, rules);
  function needsContext(n) {
    if (n.list) return n.list.every(needsContext);
    if (n.entries) return n.entries.every(({ item }) => needsContext(item));
    if (n.set) return needsContext(n.set) && needsContext(n.item);
    if (n.get) return needsContext(n.get);
    if (n.name === "Some" && n.args?.length === 1)
      return needsContext(n.args[0]);
    return n.tag === "None" || (["Ok", "Err"].includes(n.name) && !!n.args);
  }

  function requireType(got, want, loc, field) {
    if (want && got !== want)
      fail(
        "Expected " + want + (field ? " for " + field : "") + ", found " + got,
        loc,
        "E102",
      );
    return got;
  }
  function bind(env, name, type, mutable, loc) {
    if (
      env.has(name) ||
      scopes.get(loc.file)?.has(name) ||
      ["print", "range", "Some", "Ok", "Err"].includes(name)
    )
      fail("Duplicate name " + name, loc, "E101");
    env.set(name, { type, mutable });
  }
  function block(body, outer, fn, inLoop = false) {
    const env = new Map(outer);
    function lookup(name, loc) {
      if (!env.has(name)) fail("Unknown name " + name, loc, "E101");
      return env.get(name);
    }
    function expr(n, want, field) {
      const { loc, name, op } = n;
      function infer() {
        if (n.propagate) {
          if (!fn.result?.startsWith("Result<"))
            fail("Use ? inside a function returning Result", loc, "E102");
          const expected = parameters(fn.result)[1];
          const operand = n.propagate;
          // A bare constructor can use the surrounding error type and,
          // for Err, the expected type of the successful value.
          let hint;
          if (operand.args && ["Ok", "Err"].includes(operand.name)) {
            if (want) hint = "Result<" + want + "," + expected + ">";
            else if (operand.name === "Ok" && operand.args.length === 1) {
              const ok = expr(operand.args[0]);
              operand.tag = "Ok";
              operand.t = "Result<" + ok + "," + expected + ">";
              return ok;
            }
          }
          const type = expr(operand, hint);
          if (!type.startsWith("Result<"))
            fail("? expects Result, found " + type, loc, "E102");
          const [ok, error] = parameters(type);
          if (expected !== error)
            fail(
              "Cannot propagate " + error + ". Expected error type " + expected,
              loc,
              "E102",
            );
          return ok;
        }
        if (n.units !== undefined) {
          if (n.units >= high)
            fail("Decimal literal outside signed 64-bit range", loc, "E102");
          return "Decimal";
        }
        if ("value" in n) {
          if (typeof n.value === "bigint" && n.value >= high)
            fail("Integer literal outside signed 64-bit range", loc, "E102");
          return prim[typeof n.value];
        }
        if (n.record) {
          const record = rules.constructorFields(n);
          for (const { name, slot, x } of n.fields)
            expr(x, record.fields[slot].type, record.name + "." + name);
          return n.record;
        }
        if (n.field) {
          const field = rules.member(expr(n.base), n.field, loc);
          n.slot = field.slot;
          return field.type;
        }
        if (n.tag) {
          if (n.tag === "None") {
            if (!want?.startsWith("Option<"))
              fail("None needs an Option type", loc, "E102");
            return want;
          }
          const type = n.tag.split(".")[0];
          if (!enums.get(type)?.includes(n.tag))
            fail("Unknown variant " + n.tag, loc, "E104");
          return type;
        }
        if (n.get) {
          let hint;
          if (want?.startsWith("Option<") && needsContext(n.get)) {
            const item = parameters(want)[0];
            if (n.get.entries || n.get.set) hint = mapType(item, loc);
            if (n.get.list) hint = "List<" + item + ">";
          }
          const t = expr(n.get, hint);
          if (isMap(t)) {
            expr(n.index, "Text");
            return "Option<" + parameters(t)[1] + ">";
          }
          if (!isList(t)) fail("get needs a List or Map", loc, "E102");
          expr(n.index, "Int");
          return "Option<" + parameters(t)[0] + ">";
        }
        if (n.set) {
          // An initial update can establish the value type of an empty map.
          const inferItem = !isMap(want) && needsContext(n.set);
          const t = inferItem
            ? expr(n.set, mapType(expr(n.item), n.item.loc))
            : expr(n.set, isMap(want) ? want : undefined);
          if (!isMap(t)) fail("set needs a Map", loc, "E102");
          expr(n.index, "Text");
          if (!inferItem) expr(n.item, parameters(t)[1]);
          return t;
        }
        if (n.args && ["Some", "Ok", "Err"].includes(name)) {
          if (n.args.length !== 1)
            fail(name + " expects one payload", loc, "E102");
          n.tag = name;
          if (name === "Some") {
            const inner = want?.startsWith("Option<")
              ? parameters(want)[0]
              : undefined;
            return "Option<" + expr(n.args[0], inner) + ">";
          }
          if (!want?.startsWith("Result<"))
            fail(name + " needs a Result type annotation", loc, "E102");
          expr(n.args[0], parameters(want)[name === "Ok" ? 0 : 1]);
          return want;
        }
        if (n.list || n.entries) {
          let element;
          if (n.entries) {
            if (isMap(want)) element = parameters(want)[1];
            for (const { key } of n.entries) expr(key, "Text");
          } else if (isList(want)) element = parameters(want)[0];
          const items = n.entries ? n.entries.map((e) => e.item) : [...n.list];
          const ordered = items.sort(
            (a, b) => Number(!!needsContext(a)) - Number(!!needsContext(b)),
          );
          for (const item of ordered) element = expr(item, element);
          if (n.entries) {
            if (!element)
              fail(
                "An empty map needs a type such as Map<Text, Int>",
                loc,
                "E102",
              );
            return mapType(element, loc);
          }
          if (!element)
            fail("An empty list needs a type such as List<Int>", loc, "E102");
          return "List<" + element + ">";
        }
        if (n.args) {
          if (name === "print") {
            if (!fn.consoleWrite)
              fail(
                fn.test
                  ? "Tests cannot print"
                  : "print needs uses {ConsoleWrite} in a function with an explicit return type",
                loc,
                "E105",
              );
            if (!n.args.length)
              fail("Give print at least one value", loc, "E102");
            for (const arg of n.args)
              if (/\bUnit\b/.test(expr(arg)))
                fail(
                  "A function without a result cannot be printed",
                  arg.loc,
                  "E102",
                );
            return "Unit";
          }
          const f = functions.get(name);
          if (!f && builtins.has(name)) {
            const [params, result] = builtins.get(name);
            if (n.args.length !== params.length)
              fail(
                name +
                  " expects " +
                  params.length +
                  (params.length === 1 ? " argument" : " arguments"),
                loc,
                "E102",
              );
            n.args.forEach((arg, i) => {
              const type = params[i];
              if (!Array.isArray(type)) return expr(arg, type);
              const actual = expr(arg);
              if (!type.includes(actual))
                fail(
                  "Expected " + type.join(" or ") + ", found " + actual,
                  arg.loc,
                  "E102",
                );
            });
            n.builtin = name;
            return result;
          }
          if (!f && ["args", "arg", "lines", "str", "int"].includes(name)) {
            if (
              ["args", "arg", "lines"].includes(name) &&
              fn !== functions.get("main")
            )
              fail(
                name +
                  " is only available in the entry script. Pass the value into your function.",
                loc,
                "E105",
              );
            n.builtin = name;
            if (name === "arg") {
              if (n.args.length < 1 || n.args.length > 2)
                fail(
                  "arg expects an index and an optional fallback",
                  loc,
                  "E102",
                );
              expr(n.args[0], "Int");
              if (n.args[1]) expr(n.args[1], "Text");
              return "Text";
            }
            if (name === "args" || name === "lines") {
              if (n.args.length)
                fail(name + " takes no arguments", loc, "E102");
              return "List<Text>";
            }
            if (n.args.length !== 1)
              fail(name + " expects one argument", loc, "E102");
            if (name === "int") {
              expr(n.args[0], "Text");
              return "Int";
            }
            if (![...numeric, "Bool", "Text"].includes(expr(n.args[0])))
              fail("str expects a number, a boolean or text", loc, "E102");
            return "Text";
          }
          if (!f && ["sum", "len"].includes(name)) {
            if (n.args.length !== 1)
              fail(name + " expects one argument", loc, "E102");
            const hint =
              name === "sum" && needsContext(n.args[0])
                ? "List<" + (numeric.includes(want) ? want : "Int") + ">"
                : undefined;
            const t = expr(n.args[0], hint);
            if (
              name === "sum" &&
              !(isList(t) && numeric.includes(parameters(t)[0]))
            )
              fail(
                "sum expects List<Int>, List<Decimal> or List<Float>",
                loc,
                "E102",
              );
            if (name === "len" && !isList(t) && !isMap(t) && t !== "Text")
              fail("len expects text, a list or a map", loc, "E102");
            n.builtin = name;
            return name === "sum" ? parameters(t)[0] : "Int";
          }
          if (f?.script)
            fail("A script cannot be called as a function", loc, "E101");
          if (!f) fail("Unknown function " + name, loc, "E101");
          if (f.consoleWrite && !fn.consoleWrite)
            fail(name + " needs uses {ConsoleWrite}", loc, "E105");
          if (n.args.length !== f.params.length)
            fail(
              name + " expects " + f.params.length + " arguments",
              loc,
              "E102",
            );
          if (f.typeParameters) {
            for (const type of n.typeArguments) {
              if (/\bUnit\b/.test(type))
                fail("A type argument cannot contain Unit", loc, "E102");
              declared(type, loc, fn.typeParameters);
            }
            const replace = substitution(f, n.typeArguments, loc, fail);
            n.args.forEach((arg, i) => expr(arg, replace(f.params[i].type)));
            if (!fn.typeParameters) roots.push(n);
            return replace(f.result);
          }
          n.args.forEach((arg, i) => expr(arg, f.params[i].type));
          return f.result;
        }
        if (name) return lookup(name, loc).type;
        if (n.unary) {
          if (n.unary === "not") return expr(n.a, "Bool");
          if (n.a.value === high) return "Int";
          if (n.a.units === high) return "Decimal";
          const t = expr(n.a);
          if (!numeric.includes(t))
            fail("Expected Int, Decimal or Float, found " + t, loc, "E102");
          return t;
        }
        if (op === "==" || op === "!=") {
          const [first, second] = needsContext(n.a) ? [n.b, n.a] : [n.a, n.b];
          const t = expr(first);
          if (/\bUnit\b/.test(t))
            fail("Unit does not support equality", loc, "E102");
          expr(second, t);
          return "Bool";
        }
        if (op === "and" || op === "or") {
          expr(n.a, "Bool");
          expr(n.b, "Bool");
          return "Bool";
        }
        const t = expr(n.a);
        if (!numeric.includes(t) && !(op === "+" && t === "Text"))
          fail(
            op === "+"
              ? "Use + with two numbers or two strings"
              : "Expected Int, Decimal or Float, found " + t,
            loc,
            "E102",
          );
        expr(n.b, t);
        return ["<", "<=", ">", ">="].includes(op) ? "Bool" : t;
      }
      return (n.t = requireType(infer(), want, loc, field));
    }
    let returns = false;
    for (const s of body) {
      const { kind, name, x, loc } = s;
      if (returns) fail("Unreachable statement", loc, "E106");
      switch (kind) {
        case "let":
        case "var":
          if (s.type) declared(s.type, loc, fn.typeParameters);
          bind(env, name, expr(x, s.type), kind === "var", loc);
          break;
        case "assign": {
          if (!env.has(name)) {
            s.kind = "var";
            bind(env, name, expr(x), true, loc);
            break;
          }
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
          if (fn.script) fail("Use return inside a function", loc, "E106");
          if (x) expr(x, fn.result);
          else requireType("Unit", fn.result, loc);
          returns = true;
          break;
        case "match": {
          const t = expr(x);
          const remaining = variants(t, enums);
          if (!remaining)
            fail("match expects an enum, Option or Result", loc, "E104");
          let complete = true;
          for (const arm of s.arms) {
            if (!remaining.has(arm.tag))
              fail(
                "Unexpected or repeated case " + arm.tag + " for " + t,
                arm.loc,
                "E104",
              );
            const payload = remaining.get(arm.tag);
            remaining.delete(arm.tag);
            if (!!payload !== !!arm.binding)
              fail("Invalid pattern for " + arm.tag, arm.loc, "E104");
            const scope = new Map(env);
            if (arm.binding) bind(scope, arm.binding, payload, false, arm.loc);
            if (!block(arm.body, scope, fn, inLoop)) complete = false;
          }
          if (remaining.size)
            fail(
              "Missing case: " + [...remaining.keys()].join(", "),
              loc,
              "E104",
            );
          returns = complete;
          break;
        }
        case "if": {
          expr(x, "Bool");
          const yes = block(s.yes, env, fn, inLoop),
            no = block(s.no, env, fn, inLoop);
          returns = yes && no;
          break;
        }
        case "break":
        case "continue":
          if (!inLoop)
            fail(kind + " belongs inside a for or while loop", loc, "E106");
          returns = true;
          break;
        case "while":
          expr(x, "Bool");
          block(s.body, env, fn, true);
          break;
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
          if (!isList(t) && !isMap(t))
            fail("Expected a list or map", loc, "E102");
          bind(scope, name, isMap(t) ? "Text" : parameters(t)[0], false, loc);
          block(s.body, scope, fn, true);
          break;
        }
      }
    }
    return returns;
  }
  for (const fn of functions.values()) {
    if (fn.typeParameters) checkTypeParameters(fn, fail);
    declared(fn.result, fn.loc, fn.typeParameters);
    for (const p of fn.params) declared(p.type, fn.loc, fn.typeParameters);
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
  specialize(functions, roots, fail);
}
