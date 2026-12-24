import { callable, meant, similar } from "./hints.mjs?v=alpha25";
import {
  builtins,
  collectionFunctions,
  builtinRecords,
  hostFunctions,
  orderable,
  valueFunctions,
} from "./standard.mjs?v=alpha25";
import {
  parameters,
  isFunction,
  storable,
  showType,
} from "./types.mjs?v=alpha25";
import { inferSignatures } from "./infer.mjs?v=alpha25";
import { recordRules } from "./records.mjs?v=alpha25";
import {
  checkTypeParameters,
  specialize,
  substitution,
} from "./generics.mjs?v=alpha25";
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

// Each case maps to the types of the values it carries.
export function variants(t, enums) {
  if (enums.has(t)) {
    const { payloads } = enums.get(t);
    return new Map(
      enums
        .get(t)
        .map((tag) => [tag, (payloads.get(tag) ?? []).map((p) => p.type)]),
    );
  }
  if (t.startsWith("Option<"))
    return new Map([
      ["Some", parameters(t)],
      ["None", []],
    ]);
  if (t.startsWith("Result<")) {
    const [ok, err] = parameters(t);
    return new Map([
      ["Ok", [ok]],
      ["Err", [err]],
    ]);
  }
}
export function validate(
  functions,
  tests,
  fail,
  enums,
  scopes,
  records,
  warnings = [],
  found,
) {
  // Once a mistake is known, whatever depends on it stays quiet.
  const quiet = Symbol("quiet");
  const unknown = () => {
    throw quiet;
  };
  // Without a list the first mistake stops the check.
  function attempt(action, after) {
    if (!found) return action();
    try {
      return action();
    } catch (e) {
      if (e !== quiet) {
        if (!e.code) throw e;
        found.push(e);
      }
      return after?.();
    }
  }
  if (!functions.size && !tests.size && !enums.size && !records.size)
    fail('Try a first line like print "Hello, world!"');
  // Shared by all modules. User declarations alone appear in project inspection.
  for (const [name, types] of builtinRecords) {
    const fields = types.map(([name, type], slot) => ({ name, slot, type }));
    records.set(name, {
      name,
      fields,
      byName: new Map(fields.map((f) => [f.name, f])),
    });
  }
  function mapType(item, loc) {
    if (/\bUnit\b/.test(item)) fail("A map cannot store Unit", loc, "E102");
    noFunctions(item, loc);
    return "Map<Text," + item + ">";
  }
  const roots = [];
  function noFunctions(t, loc) {
    if (/\bFn</.test(t))
      fail(
        "Functions can be passed, named and returned. They cannot be stored inside another value.",
        loc,
        "E102",
      );
  }
  function declared(t, loc, typeParameters) {
    if (typeParameters?.includes(t)) return;
    const args = parameters(t);
    if (isFunction(t)) {
      if (args.at(-1) === "Unit")
        fail("A function value needs a result", loc, "E102");
    } else args.forEach((arg) => noFunctions(arg, loc));
    if (isMap(t)) mapType(args[1], loc);
    if (args.length) args.forEach((arg) => declared(arg, loc, typeParameters));
    else if (
      !records.has(t) &&
      !enums.has(t) &&
      ![...numeric, "Bool", "Text", "Unit", "Json"].includes(t)
    )
      fail("Unknown type " + t, loc, "E102");
  }
  const rules = recordRules(records, enums, parameters, declared, fail);
  inferSignatures(functions, tests, fail, enums, rules, found);
  function needsContext(n) {
    if (n.list) return n.list.every(needsContext);
    if (n.entries) return n.entries.every(({ item }) => needsContext(item));
    if (n.set) return needsContext(n.set) && needsContext(n.item);
    if (n.method)
      return (
        needsContext(n.args[0]) &&
        (n.method !== "append" || needsContext(n.args[1]))
      );
    if (n.get)
      return needsContext(n.get) && (!n.fallback || needsContext(n.fallback));
    if (n.name === "Some" && n.args?.length === 1)
      return needsContext(n.args[0]);
    return n.tag === "None" || (["Ok", "Err"].includes(n.name) && !!n.args);
  }

  const known = (f) => !found || (f.result && f.params.every((p) => p.type));
  function requireType(got, want, loc, field) {
    if (want && got !== want)
      fail(
        "Expected " +
          showType(want) +
          (field ? " for " + field : "") +
          ", found " +
          showType(got),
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
    const cell = { type, mutable, name, loc };
    env.set(name, cell);
    return cell;
  }
  // A misspelled assignment introduces a variable that nothing reads.
  function unused({ name, loc }, env) {
    if (/^[_$]/.test(name)) return;
    const close = similar(name, env.keys());
    warnings.push({
      code: "W001",
      message:
        "Unused variable " +
        name +
        "." +
        (close ? " Did you mean " + close + "?" : ""),
      file: loc.file,
      line: loc.line,
      column: loc.column,
    });
  }
  // Names a lambda reads from the surrounding scope, in order of appearance.
  function captures(lambda, env) {
    const found = new Set();
    function visit(n) {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(visit);
      if (n.name && (n.callee || (!n.args && !n.fnref && !n.kind)))
        if (env.has(n.name)) found.add(n.name);
      for (const [key, child] of Object.entries(n))
        if (!["loc", "params", "captures"].includes(key)) visit(child);
    }
    visit(lambda.body);
    return [...found].map((name) => ({ name, type: env.get(name).type }));
  }
  function block(body, outer, fn, inLoop = false) {
    const env = new Map(outer),
      introduced = [];
    function lookup(name, loc) {
      if (!env.has(name))
        fail("Unknown name " + name + meant(name, env.keys()), loc, "E101");
      return env.get(name);
    }
    function expr(n, want, field) {
      const { loc, name, op } = n;
      function infer() {
        if (n.lambda) {
          if (found && (!n.type || n.params.some((p) => !p.type))) unknown();
          const scope = new Map(env);
          for (const p of n.params) {
            declared(p.type, p.loc, fn.typeParameters);
            bind(scope, p.name, p.type, false, p.loc);
          }
          if (/\bUnit\b/.test(n.type))
            fail("A function value needs a result", loc, "E102");
          block(n.body, scope, {
            result: n.type,
            lambda: true,
            typeParameters: fn.typeParameters,
          });
          n.captures = captures(n, env);
          return "Fn<" + [...n.params.map((p) => p.type), n.type].join() + ">";
        }
        if (n.fnref) {
          const f = functions.get(n.fnref);
          if (!known(f)) unknown();
          if (f.foreign)
            fail(
              "Wrap the C function to pass it on, as in fn(x) = " +
                name +
                "(x)",
              loc,
              "E102",
            );
          if (f.typeParameters)
            fail(
              "Wrap the generic function to choose its types, as in fn(x) = " +
                name +
                "(x)",
              loc,
              "E102",
            );
          if (f.consoleWrite)
            fail("A function that prints cannot be passed on", loc, "E105");
          return (
            "Fn<" + [...f.params.map((p) => p.type), f.result].join() + ">"
          );
        }
        if (n.method) {
          const [base, a, b] = n.args;
          if (n.method === "append") {
            let hint = isList(want) ? want : undefined;
            if (!hint && needsContext(base)) hint = "List<" + expr(a) + ">";
            const t = expr(base, hint);
            if (!isList(t))
              fail("append needs a List, found " + showType(t), loc, "E102");
            expr(a, parameters(t)[0]);
            return t;
          }
          const t = expr(base, needsContext(base) ? want : undefined);
          if (n.method === "remove") {
            if (!isMap(t))
              fail("remove needs a Map, found " + showType(t), loc, "E102");
            expr(a, "Text");
            return t;
          }
          if (!isList(t) && t !== "Text")
            fail("slice needs a List or Text, found " + t, loc, "E102");
          expr(a, "Int");
          expr(b, "Int");
          return t;
        }
        if (n.propagate) {
          if (found && !fn.lambda && !fn.test && !fn.result) unknown();
          if (fn.lambda)
            fail(
              "Use ? in a named function. A short function cannot return early.",
              loc,
              "E102",
            );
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
          if (n.from) expr(n.from, n.record);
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
        if (n.tag && !n.args) {
          if (n.tag === "None") {
            if (!want?.startsWith("Option<"))
              fail("None needs an Option type", loc, "E102");
            return want;
          }
          const type = n.tag.split(".")[0];
          if (!enums.get(type)?.includes(n.tag))
            fail("Unknown variant " + n.tag, loc, "E104");
          const types = enums.get(type).payloads.get(n.tag) ?? [];
          const given = n.payload ?? [];
          if (types.length !== given.length)
            fail(
              n.tag.split("::").at(-1) +
                (types.length
                  ? " carries " +
                    types.length +
                    (types.length === 1 ? " value" : " values")
                  : " carries no value"),
              loc,
              "E104",
            );
          given.forEach((arg, i) => expr(arg, types[i].type));
          return type;
        }
        if (n.get) {
          let hint;
          const item =
            n.fallback || n.strict
              ? want
              : want?.startsWith("Option<")
                ? parameters(want)[0]
                : undefined;
          if (item && needsContext(n.get)) {
            if (n.get.entries || n.get.set) hint = mapType(item, loc);
            if (n.get.list) hint = "List<" + item + ">";
          }
          const t = expr(n.get, hint);
          if (!isMap(t) && !isList(t))
            fail(
              !n.strict
                ? "get needs a List or Map"
                : t === "Text"
                  ? "Text has no [ ]. Write text.slice(0, 1) for its first character"
                  : "[ ] needs a List or Map",
              loc,
              "E102",
            );
          if (n.strict && n.index.unary === "-" && n.index.a.value)
            fail(
              "An index counts from 0. Write items[len(items) - 1] for the last one",
              n.index.loc,
              "E102",
            );
          expr(n.index, isMap(t) ? "Text" : "Int");
          const found = parameters(t).at(-1);
          if (n.strict) return found;
          if (!n.fallback) return "Option<" + found + ">";
          expr(n.fallback, found);
          return found;
        }
        if (n.set) {
          // An initial update can establish the value type of an empty map.
          const known = isMap(want) || isList(want);
          const inferItem = !known && needsContext(n.set) && !n.set.list;
          const t = inferItem
            ? expr(n.set, mapType(expr(n.item), n.item.loc))
            : expr(n.set, known ? want : undefined);
          if (!isMap(t) && !isList(t))
            fail("set needs a List or Map", loc, "E102");
          expr(n.index, isMap(t) ? "Text" : "Int");
          if (!inferItem) expr(n.item, parameters(t).at(-1));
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
          const local = env.get(name);
          if (isFunction(local?.type)) {
            local.read = true;
            n.callee = true;
            const types = parameters(local.type),
              result = types.pop();
            if (n.args.length !== types.length)
              fail(
                name + " expects " + types.length + " arguments",
                loc,
                "E102",
              );
            n.args.forEach((arg, i) => expr(arg, types[i]));
            return result;
          }
          if (name === "print") {
            if (!fn.consoleWrite && !fn.unsure)
              fail(
                fn.lambda
                  ? "A function value cannot print. Return the text instead."
                  : fn.test
                    ? "Tests cannot print"
                    : "print needs uses {ConsoleWrite} in a function with an explicit return type",
                loc,
                "E105",
              );
            if (!n.args.length)
              fail("Give print at least one value", loc, "E102");
            for (const arg of n.args) {
              const t = expr(arg);
              if (/\bUnit\b/.test(t))
                fail(
                  "A function without a result cannot be printed",
                  arg.loc,
                  "E102",
                );
              if (isFunction(t))
                fail("Call the function to print its result", arg.loc, "E102");
            }
            return "Unit";
          }
          const f = functions.get(name);
          if (!f && builtins.has(name)) {
            const [params, result] = builtins.get(name);
            if (hostFunctions.has(name) && fn !== functions.get("main"))
              fail(
                name +
                  " is only available in the entry script. Pass the value into your function.",
                loc,
                "E105",
              );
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
          if (!f && collectionFunctions.has(name)) {
            const count = collectionFunctions.get(name)[0].length;
            if (n.args.length !== count)
              fail(
                name +
                  " expects " +
                  count +
                  (count === 1 ? " argument" : " arguments"),
                loc,
                "E102",
              );
            n.builtin = name;
            const first = n.args[0];
            const t = expr(first, needsContext(first) ? want : undefined);
            if (name === "keys") {
              if (!isMap(t)) fail("keys expects a map", loc, "E102");
              return "List<Text>";
            }
            if (!isList(t)) fail(name + " expects a list", loc, "E102");
            const item = parameters(t)[0];
            let key = item;
            if (name === "sort_by") {
              const by = expr(n.args[1]);
              const types = isFunction(by) ? parameters(by) : [];
              if (types.length !== 2 || types[0] !== item)
                fail(
                  "sort_by expects a function from " +
                    showType(item) +
                    " to a number or text, found " +
                    showType(by),
                  n.args[1].loc,
                  "E102",
                );
              key = types[1];
            }
            if (!orderable.includes(key))
              fail(
                name === "sort"
                  ? "sort orders numbers and text. Use sort_by to choose a key for " +
                      showType(item)
                  : "sort_by needs a number or text as the key, found " +
                      showType(key),
                loc,
                "E102",
              );
            return t;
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
          if (!f && valueFunctions.has(name)) {
            const [first, second] = n.args;
            if (n.args.length !== 1 && (name === "abs" || n.args.length !== 2))
              fail(
                name === "abs"
                  ? "abs expects one argument"
                  : `${name} expects two values or one list, as in ${name}([1, 2, 3])`,
                loc,
                "E102",
              );
            n.builtin = name;
            if (name === "abs") {
              const t = expr(first);
              if (!numeric.includes(t))
                fail("abs expects a number, found " + showType(t), loc, "E102");
              return t;
            }
            let t;
            if (second) {
              t = expr(first);
              expr(second, t);
            } else {
              const list = expr(
                first,
                needsContext(first)
                  ? "List<" + (orderable.includes(want) ? want : "Int") + ">"
                  : undefined,
              );
              if (!isList(list))
                fail(name + " expects two values or one list", loc, "E102");
              t = parameters(list)[0];
            }
            if (!orderable.includes(t))
              fail(
                name + " compares numbers and text, found " + showType(t),
                loc,
                "E102",
              );
            return t;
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
          if (!f)
            fail(
              "Unknown function " +
                name +
                meant(name, [...functions.keys(), ...callable]),
              loc,
              "E101",
            );
          if (f.consoleWrite && !fn.consoleWrite && !fn.unsure)
            fail(name + " needs uses {ConsoleWrite}", loc, "E105");
          if (n.args.length !== f.params.length)
            fail(
              name + " expects " + f.params.length + " arguments",
              loc,
              "E102",
            );
          if (!known(f)) {
            n.args.forEach((arg, i) => expr(arg, f.params[i].type));
            unknown();
          }
          if (f.typeParameters) {
            if (found && n.typeArguments?.every(Boolean) !== true) unknown();
            for (const type of n.typeArguments) {
              if (/\bUnit\b/.test(type))
                fail("A type argument cannot contain Unit", loc, "E102");
              noFunctions(type, loc);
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
        if (name) {
          const cell = lookup(name, loc);
          if (!cell.type) unknown();
          if (!n.update) cell.read = true;
          return cell.type;
        }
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
          if (isFunction(t))
            fail("Functions do not support equality", loc, "E102");
          expr(second, t);
          return "Bool";
        }
        if (op === "and" || op === "or") {
          expr(n.a, "Bool");
          expr(n.b, "Bool");
          return "Bool";
        }
        // An empty list takes its type from the other side.
        const swap = op === "+" && needsContext(n.a);
        const t = swap ? expr(n.b, want) : expr(n.a);
        if (swap) expr(n.a, t);
        const compared = ["<", "<=", ">", ">="].includes(op);
        if (
          !numeric.includes(t) &&
          !(t === "Text" && (op === "+" || compared)) &&
          !(op === "+" && isList(t))
        )
          fail(
            op === "+"
              ? "Use + with two numbers, two strings or two lists"
              : "Expected Int, Decimal or Float, found " + t,
            loc,
            "E102",
          );
        expr(n.b, t);
        return compared ? "Bool" : t;
      }
      const type = infer();
      if (!isFunction(type)) noFunctions(type, loc);
      return (n.t = requireType(type, want, loc, field));
    }
    let returns = false,
      broken = false;
    for (const s of body) {
      if (returns)
        attempt(
          () => fail("Unreachable statement", s.loc, "E106"),
          () => (returns = false),
        );
      attempt(
        () => statement(s),
        () => {
          broken = true;
          recover(s);
        },
      );
    }
    // Look inside a statement whose first line is wrong, and let later lines
    // use the names it introduces.
    function recover(s) {
      let type = s.type;
      if (
        type &&
        !attempt(() => declared(type, s.loc, fn.typeParameters) ?? true)
      )
        type = undefined;
      const cell = { type, mutable: true, read: true, loc: s.loc };
      if (["let", "var", "assign"].includes(s.kind) && !env.has(s.name))
        env.set(s.name, cell);
      const loop = inLoop || s.kind === "for" || s.kind === "while";
      const inner = new Map(env);
      if (s.kind === "for" || s.kind === "with")
        inner.set(s.name, { ...cell, type: undefined });
      for (const child of [s.body, s.yes, s.no])
        if (child) block(child, inner, fn, loop);
      for (const arm of s.arms ?? []) {
        const scope = new Map(env);
        for (const name of arm.bindings)
          scope.set(name, { ...cell, type: undefined });
        block(arm.body, scope, fn, inLoop);
      }
    }
    function statement(s) {
      const { kind, name, x, loc } = s;
      switch (kind) {
        case "let":
        case "var":
          if (s.type) declared(s.type, loc, fn.typeParameters);
          introduced.push(
            bind(env, name, expr(x, s.type), kind === "var", loc),
          );
          break;
        case "assign": {
          if (!env.has(name)) {
            s.kind = "var";
            introduced.push(bind(env, name, expr(x), true, loc));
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
            if (arm.tag === "_") {
              if (arm !== s.arms.at(-1) || !remaining.size)
                fail(
                  remaining.size
                    ? "Put the _ case last"
                    : "Every case is already covered. Remove the _ case.",
                  arm.loc,
                  "E104",
                );
              remaining.clear();
              if (!block(arm.body, env, fn, inLoop)) complete = false;
              continue;
            }
            if (!remaining.has(arm.tag))
              fail(
                "Unexpected or repeated case " + arm.tag + " for " + t,
                arm.loc,
                "E104",
              );
            const payload = remaining.get(arm.tag);
            remaining.delete(arm.tag);
            if (payload.length !== arm.bindings.length)
              fail("Invalid pattern for " + arm.tag, arm.loc, "E104");
            const scope = new Map(env);
            arm.bindings.forEach((name, i) =>
              bind(scope, name, payload[i], false, arm.loc),
            );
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
        case "with": {
          const t = expr(x);
          if (!records.get(t)?.closes)
            fail(
              "with needs a handle from a C library, found " + showType(t),
              loc,
              "E102",
            );
          const scope = new Map(env);
          bind(scope, name, t, false, loc);
          returns = block(s.body, scope, fn, inLoop);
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
    for (const cell of introduced) if (!cell.read) unused(cell, env);
    return returns || broken;
  }
  function checkForeign(name, fn) {
    const handle = (t) => Boolean(records.get(t)?.closes);
    const simple = (t) =>
      ["Int", "Float", "Bool", "Text"].includes(t) || handle(t);
    for (const p of fn.params)
      if (!simple(p.type))
        fail(
          "C functions take Int, Int32, Float, Bool, Text and handles, found " +
            showType(p.type),
          p.loc,
          "E102",
        );
    const { out } = fn.foreign;
    const [inner] = parameters(fn.result);
    if (out ? !handle(inner) : false)
      fail("An out parameter must be a handle type", fn.loc, "E102");
    if (
      !out &&
      fn.result !== "Unit" &&
      !simple(fn.result) &&
      !(fn.result.startsWith("Option<") && (inner === "Text" || handle(inner)))
    )
      fail("A C function cannot return " + showType(fn.result), fn.loc, "E102");
  }
  // A function uses C when it names a C function or another that uses C.
  function markForeign() {
    if (![...functions.values()].some((f) => f.foreign)) return;
    function find(n, seen) {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach((x) => find(x, seen));
      const target = n.fnref ?? (n.args && !n.callee ? n.name : undefined);
      if (functions.has(target)) seen(functions.get(target), n);
      for (const [key, child] of Object.entries(n))
        if (key !== "loc") find(child, seen);
    }
    const callers = new Map([...functions.values()].map((f) => [f, []]));
    for (const f of functions.values())
      find(f.body, (target) => callers.get(target).push(f));
    const queue = [...functions.values()].filter((f) => f.foreign);
    for (const f of queue) f.usesC = true;
    for (const f of queue)
      for (const caller of callers.get(f))
        if (!caller.usesC) {
          caller.usesC = true;
          queue.push(caller);
        }
    for (const body of tests.values())
      find(body, (target, n) => {
        if (target.usesC)
          fail(
            "Tests cannot call C libraries. Test the functions around the call.",
            n.loc,
            "E105",
          );
      });
  }
  for (const fn of functions.values()) {
    if (fn.typeParameters) attempt(() => checkTypeParameters(fn, fail));
    for (const part of [fn, ...fn.params]) {
      const key = part === fn ? "result" : "type";
      if (found && !part[key]) continue;
      attempt(
        () => declared(part[key], fn.loc, fn.typeParameters),
        () => (part[key] = undefined),
      );
    }
  }
  for (const [name, fn] of functions) attempt(() => checkFunction(name, fn));
  function checkFunction(name, fn) {
    if (
      name === "main" &&
      fn.result &&
      (fn.params.length || fn.result !== "Unit")
    )
      fail("Expected main() -> Unit", fn.loc, "E102");
    const scope = new Map();
    for (const param of fn.params)
      bind(scope, param.name, param.type, false, fn.loc);
    if (fn.foreign) checkForeign(name, fn);
    else if (!block(fn.body, scope, fn) && fn.result && fn.result !== "Unit")
      fail(
        name + " must return " + fn.result + " on every path",
        fn.loc,
        "E106",
      );
  }
  attempt(markForeign);
  for (const body of tests.values()) block(body, new Map(), { test: true });
  if (!found) specialize(functions, roots, fail);
}
