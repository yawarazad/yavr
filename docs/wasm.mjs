// Scalar YAVR to WebAssembly 1.0. No JavaScript glue, WASI, linear memory
// or compiler toolchain is needed at load time. Int and Bool use i64.
import { prepare } from "./yavr.mjs?v=alpha25";
import { portable, scalarGroup } from "./portable.mjs?v=alpha25";

function size(n) {
  const bytes = [];
  while (n >= 128) {
    bytes.push((n & 127) | 128);
    n >>>= 7;
  }
  return [...bytes, n];
}
function integer(n) {
  const bytes = [];
  while (n < -64n || n > 63n) {
    bytes.push(Number(n & 127n) | 128);
    n >>= 7n;
  }
  return [...bytes, Number(n & 127n)];
}
const vector = (list) => [...size(list.length), ...list.flat()];
const section = (id, bytes) => [id, ...size(bytes.length), ...bytes];
const i64 = 0x7e,
  empty = 0x40,
  end = 0x0b,
  trap = 0,
  ret = 0x0f;
function place(i) {
  if (i === undefined) throw Error("Unknown variable in a portable function");
  return size(i);
}
const get = (i) => [0x20, ...place(i)],
  set = (i) => [0x21, ...place(i)];
const constant = (n) => [0x42, ...integer(n)];
const ifTrap = [0x04, empty, trap, end];
const comparisons = {
  "==": 0x51,
  "!=": 0x52,
  "<": 0x53,
  ">": 0x55,
  "<=": 0x57,
  ">=": 0x59,
};
const operations = { "+": 0x7c, "-": 0x7d, "*": 0x7e, "/": 0x7f, "%": 0x81 };

// WebAssembly wraps on addition, subtraction and multiplication. Emit one
// checked helper for each operation actually used. Signed division traps on
// zero and INT64_MIN / -1. Signed remainder of INT64_MIN and -1 is zero.
function checked(op) {
  const a = get(0),
    b = get(1),
    c = get(2);
  const code = [...a, ...b, operations[op], ...set(2)];
  if (op === "*") {
    // If a is nonzero then (wrapped product) / a must recover b.
    code.push(
      ...a,
      0x50,
      0x45,
      0x04,
      empty,
      ...c,
      ...a,
      0x7f,
      ...b,
      0x52,
      ...ifTrap,
      end,
    );
  } else {
    // The sign bit signals overflow in (a ^ c) & (b ^ (add ? c : a)).
    code.push(
      ...a,
      ...c,
      0x85,
      ...b,
      ...(op === "+" ? c : a),
      0x85,
      0x83,
      ...constant(0n),
      0x53,
      ...ifTrap,
    );
  }
  return { arity: 2, locals: 1, code: [...code, ...c, end] };
}

// With maxDepth, each function takes the depth of its call as a last argument
// and stops at the same depth as the interpreter.
function compile(fn, indices, helper, maxDepth) {
  const locals = new Map(fn.params.map(({ name }, i) => [name, i]));
  const code = [],
    level = locals.size,
    arity = maxDepth ? level + 1 : level;
  let count = arity;
  if (maxDepth)
    code.push(...get(level), ...constant(BigInt(maxDepth)), 0x55, ...ifTrap);
  const emit = (...bytes) => code.push(...bytes);
  const call = (index) => emit(0x10, ...size(index));
  function expr(n, env) {
    if (n.value !== undefined) {
      emit(...constant(BigInt(n.value)));
      return;
    }
    if (n.args) {
      for (const arg of n.args) expr(arg, env);
      if (maxDepth) emit(...get(level), ...constant(1n), 0x7c);
      call(indices.get(n.name));
      return;
    }
    if (n.name) {
      emit(...get(env.get(n.name)));
      return;
    }
    if (n.unary === "not") {
      expr(n.a, env);
      emit(0x50, 0xad);
      return;
    }
    if (n.unary === "-") {
      if (n.a.value === 1n << 63n) emit(...constant(-(1n << 63n)));
      else {
        emit(...constant(0n));
        expr(n.a, env);
        call(helper("-"));
      }
      return;
    }
    expr(n.a, env);
    if (n.op === "and" || n.op === "or") {
      emit(0x50, 0x04, i64); // left operand is false
      if (n.op === "and") emit(...constant(0n));
      else expr(n.b, env);
      emit(0x05);
      if (n.op === "or") emit(...constant(1n));
      else expr(n.b, env);
      emit(end);
      return;
    }
    expr(n.b, env);
    if (Object.hasOwn(comparisons, n.op)) emit(comparisons[n.op], 0xad);
    else if (n.op === "/" || n.op === "%") emit(operations[n.op]);
    else call(helper(n.op));
  }
  function body(stmts, outer, loop) {
    const env = new Map(outer);
    for (const s of stmts) {
      switch (s.kind) {
        case "return":
          expr(s.x, env);
          emit(ret);
          break;
        case "let":
        case "var":
        case "assign":
          expr(s.x, env);
          if (s.kind !== "assign") env.set(s.name, count++);
          emit(...set(env.get(s.name)));
          break;
        case "if": {
          expr(s.x, env);
          emit(0x50, 0x45, 0x04, empty);
          const nested = loop && { stop: loop.stop + 1, next: loop.next + 1 };
          body(s.yes, env, nested);
          if (s.no.length) {
            emit(0x05);
            body(s.no, env, nested);
          }
          emit(end);
          break;
        }
        case "while":
          emit(0x02, empty, 0x03, empty);
          expr(s.x, env);
          emit(0x50, 0x0d, 1);
          body(s.body, env, { stop: 1, next: 0 });
          emit(0x0c, 0, end, end);
          break;
        case "for": {
          // Evaluate the bound once. A continue branches to the increment.
          const bound = count++,
            i = count++;
          expr(s.x.args[0], env);
          emit(
            ...set(bound),
            ...constant(0n),
            ...set(i),
            0x02,
            empty,
            0x03,
            empty,
          );
          emit(...get(i), ...get(bound), 0x59, 0x0d, 1, 0x02, empty);
          body(s.body, new Map(env).set(s.name, i), { stop: 2, next: 0 });
          emit(
            end,
            ...get(i),
            ...constant(1n),
            0x7c,
            ...set(i),
            0x0c,
            0,
            end,
            end,
          );
          break;
        }
        case "break":
        case "continue":
          emit(0x0c, ...size(s.kind === "break" ? loop.stop : loop.next));
          break;
        default:
          throw Error("Unsupported portable statement " + s.kind);
      }
    }
  }
  fn.outputs?.forEach((_, i) =>
    emit(
      ...get(0),
      ...constant(BigInt(i + 1)),
      0x51,
      0x04,
      empty,
      0x23,
      ...size(i),
      ret,
      end,
    ),
  );
  body(fn.body, locals);
  if (fn.outputs) {
    fn.outputs.forEach((name, i) =>
      emit(...get(locals.get(name)), 0x24, ...size(i)),
    );
    emit(...constant(0n), ret);
  }
  // Every checked path returns. Keep a terminator for Wasm's structural checker.
  emit(trap, end);
  return { arity, locals: count - arity, code };
}

export function emitWasm(source) {
  return emitCheckedWasm(portable(prepare(source)));
}
// Move a scalar function and everything it calls to WebAssembly. load is the
// host's way to run a module. It answers undefined for a trap, and the
// interpreter then repeats the call to report exactly what went wrong.
export function accelerator(load) {
  return (functions, key, maxDepth, loop) => {
    try {
      const group = scalarGroup(functions, key, loop);
      if (!group) return;
      const api = [{ name: "run", key }];
      const run = load(emitCheckedWasm({ ...group, api }, maxDepth));
      return run && { ...group, run };
    } catch {
      return;
    }
  };
}
export function emitCheckedWasm({ selected, api }, maxDepth) {
  const indices = new Map([...selected.keys()].map((name, i) => [name, i]));
  const helpers = new Map();
  function helper(op) {
    if (!helpers.has(op)) helpers.set(op, selected.size + helpers.size);
    return helpers.get(op);
  }
  const functions = [...selected.values()].map((fn) =>
    compile(fn, indices, helper, maxDepth),
  );
  for (const op of helpers.keys()) functions.push(checked(op));
  const arities = [...new Set(functions.map((f) => f.arity))];
  const types = arities.map((n) => [
    0x60,
    ...size(n),
    ...Array(n).fill(i64),
    1,
    i64,
  ]);
  const signatures = functions.map((f) => size(arities.indexOf(f.arity)));
  const exports = api.map(({ name, key }) => [
    ...size(name.length),
    ...[...name].map((c) => c.charCodeAt(0)),
    0,
    ...size(indices.get(key)),
  ]);
  // Only a loop has these, one for each variable it changes.
  const globals = [...selected.values()].flatMap(({ outputs = [] }) =>
    outputs.map(() => [i64, 1, ...constant(0n), end]),
  );
  const bodies = functions.map(({ code, locals }) => {
    const bytes = locals ? [1, ...size(locals), i64, ...code] : [0, ...code];
    return [...size(bytes.length), ...bytes];
  });
  return new Uint8Array([
    0,
    97,
    115,
    109,
    1,
    0,
    0,
    0,
    ...section(1, vector(types)),
    ...section(3, vector(signatures)),
    ...(globals.length ? section(6, vector(globals)) : []),
    ...section(7, vector(exports)),
    ...section(10, vector(bodies)),
  ]);
}
