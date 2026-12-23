import { commandInterface, readInputs } from "./command.mjs?v=alpha16";
import {
  textFunctions,
  textOperation,
  decimalFunctions,
  floatFunctions,
  jsonFunctions,
} from "./standard.mjs?v=alpha16";
import { Json, jsonOperation } from "./json.mjs?v=alpha16";
import { checkedFloat, floatOperation } from "./float.mjs?v=alpha16";
import {
  Decimal,
  decimalOperation,
  decimalUnits,
} from "./decimal.mjs?v=alpha16";
import { link, describeProject, formatProject } from "./project.mjs?v=alpha16";
import { validate } from "./check.mjs?v=alpha16";
// YAVR preview. Parse into a small expression tree, then interpret it directly.
const levels = ["or", "and", "== != < > <= >=", "+ -", "* / %"].map((s) =>
  s.split(" "),
);
const min = -(1n << 63n),
  max = ~min;
const primitiveKinds = new Map([
  ["Int", "bigint"],
  ["Float", "number"],
  ["Text", "string"],
  ["Bool", "boolean"],
  ["Unit", "undefined"],
]);
const reserved = new Set(
  "pub fn enum test uses let var if else for in while break continue match return assert or and not true false None Int Decimal Float Bool Text Unit List Option Result Json JsonError".split(
    " ",
  ),
);
function parse(source, file) {
  const testLocations = new Map(),
    enumLocations = new Map();
  const imports = [],
    exports = new Set();
  const tokens = [],
    functions = new Map(),
    enums = new Map(),
    records = new Map(),
    tests = new Map();
  if (source.includes("\0") || /\r(?!\n)/.test(source))
    throw Object.assign(new Error("Invalid control character"), {
      code: "E001",
      file,
    });
  let line = 1,
    at = 0;
  function fail(message, loc = tokens[at], code = "E001") {
    throw Object.assign(new Error(message), {
      file: loc?.file ?? file,
      line: loc?.line || line,
      column: loc?.column || 1,
      code,
    });
  }
  if (source.length > 50000) fail("Source limit is 50,000 characters");
  for (const m of source.matchAll(
    /\/\/[^\n]*|#[^\n]*|\s+|"(?:[^"\\\n\r]|\\["nrt\\])*"|'(?:[^'\\\n\r]|\\['nrt\\])*'|[a-zA-Z_]\w*|\d+(?:\.\d+)?(?:(?:[eE][+-]?\d+)?f\b)?|->|=>|==|!=|<=|>=|[+*\/%-]=|[(){}\[\]:,+*/%=<>-]|./g,
  )) {
    const s = m[0];
    if (/^\s/.test(s)) line += s.split("\n").length - 1;
    else if (!s.startsWith("//") && !s.startsWith("#"))
      tokens.push({
        s,
        file,
        line,
        column: m.index - source.lastIndexOf("\n", m.index - 1),
      });
  }
  const peek = () => tokens[at]?.s;
  const nextLine = () => !peek() || tokens[at].line > tokens[at - 1].line;
  function indent(loc) {
    const start = sourceLines[loc.line - 1];
    const prefix = start.match(/^[ \t]*/)[0];
    if (prefix.includes("\t") && prefix.includes(" "))
      fail("Use only spaces or only tabs for indentation", loc);
    return prefix.replaceAll("\t", "    ").length;
  }
  const sourceLines = source.split("\n");
  const pop = () => tokens[at++]?.s ?? fail("Unexpected end of file");
  const eat = (s) => peek() === s && !!pop();
  function need(s) {
    if (!eat(s)) fail("Expected " + s + ", found " + (peek() ?? "end of file"));
  }
  function id() {
    if (reserved.has(peek()) || !/^[A-Za-z_]\w*$/.test(peek() || ""))
      fail(
        "Expected a name or value, found " + (peek() ?? "the end of the file"),
      );
    return pop();
  }
  function readText() {
    const token = tokens[at];
    try {
      const raw = pop();
      if (raw.length < 2) fail("Close the string with a matching quote", token);
      if (raw.startsWith("'"))
        return raw
          .slice(1, -1)
          .replace(/\\(.)/g, (_, c) => ({ n: "\n", r: "\r", t: "\t" })[c] ?? c);
      return JSON.parse(raw);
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
    if (peek() === "-" || peek() === "not")
      return { unary: pop(), a: expr(rank), loc };
    let base = atom(loc);
    while (peek() === "." || peek() === "?") {
      if (eat("?")) {
        base = { propagate: base, loc: tokens[at - 1] };
        continue;
      }
      need(".");
      const member = tokens[at],
        field = id();
      if (field === "get" && eat("(")) {
        const index = expr();
        need(")");
        base = { get: base, index, loc };
      } else if (field === "set" && eat("(")) {
        const index = expr();
        need(",");
        const item = expr();
        need(")");
        base = { set: base, index, item, loc: member };
      } else base = { base, field, loc: member };
    }
    return base;
  }
  function atom(loc) {
    if (eat("(")) {
      const a = expr();
      need(")");
      return a;
    }
    if (eat("[")) return { list: seq("]", () => expr()), loc };
    if (eat("{")) {
      const entries = seq("}", () => {
        const key = expr();
        need(":");
        return { key, item: expr() };
      });
      return { entries, loc };
    }
    if (/^["']/.test(peek() || "")) {
      return { value: readText(), loc };
    }
    if (/^\d/.test(peek() || "")) {
      const n = pop();
      if (n.endsWith("f")) {
        if (/^0\d/.test(n)) fail("Invalid float literal", loc);
        const value = Number(n.slice(0, -1));
        if (!Number.isFinite(value))
          fail("Float literal outside finite range", loc, "E102");
        return { value, loc };
      }
      if (n.includes(".")) {
        if (/^0\d/.test(n)) fail("Invalid decimal literal", loc);
        if (n.length - n.indexOf(".") > 7)
          fail(
            "Decimal literals allow at most 6 fractional digits",
            loc,
            "E102",
          );
        const units = decimalUnits(n);
        if (units === undefined || units > -min)
          fail("Decimal literal outside signed 64-bit range", loc, "E102");
        return { units, loc };
      }
      if (n.length > 19 || /^0\d/.test(n)) fail("Invalid integer", loc);
      return { value: BigInt(n), loc };
    }
    if (eat("true")) return { value: true, loc };
    if (eat("false")) return { value: false, loc };
    if (eat("None")) return { tag: "None", loc };
    const name =
      peek() === "JsonError" && tokens[at + 1]?.s === "(" ? pop() : id();
    if (eat("(")) {
      if (peek() !== ")" && tokens[at + 1]?.s === ":") {
        const fields = seq(")", () => {
          const loc = tokens[at],
            name = id();
          need(":");
          return { name, loc, x: expr() };
        });
        return { record: name, fields, loc };
      }
      return { name, args: seq(")", () => expr()), loc };
    }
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
  // Braced blocks and indented blocks build exactly the same statements.
  function block(header) {
    const body = [];
    if (header && eat(":")) {
      const start = indent(header);
      if (!peek() || !nextLine() || indent(tokens[at]) <= start)
        fail(
          "Indent the following lines to start the block",
          tokens[at] || header,
        );
      const width = indent(tokens[at]);
      while (peek() && peek() !== "}" && indent(tokens[at]) > start) {
        if (indent(tokens[at]) !== width)
          fail("Align this line with the rest of the block");
        body.push(statement());
      }
    } else {
      if (!eat("{")) fail("Start a block with a colon or an opening brace");
      while (!eat("}")) {
        if (!peek()) fail("Missing closing brace", header);
        body.push(statement());
      }
    }
    return body;
  }
  // A parenthesized expression followed by an operator is a print argument.
  function printCall() {
    if (tokens[at + 1]?.s !== "(") return false;
    let nesting = 0;
    for (let i = at + 1; i < tokens.length; i++) {
      if (tokens[i].s === "(") nesting++;
      if (tokens[i].s === ")" && --nesting === 0) {
        const next = tokens[i + 1];
        return (
          !next ||
          next.line !== tokens[i].line ||
          !(
            next.s === "," ||
            next.s === "." ||
            levels.some((ops) => ops.includes(next.s))
          )
        );
      }
    }
    return true;
  }
  function statement() {
    const loc = tokens[at],
      kind = peek();
    const st = { loc, kind };
    if (eat("if")) {
      st.x = expr();
      const indented = peek() === ":";
      st.yes = block(loc);
      st.no = [];
      if (
        peek() === "else" &&
        (!indented || indent(tokens[at]) === indent(loc))
      ) {
        const otherwise = tokens[at];
        pop();
        st.no =
          peek() === "if" && !nextLine() ? [statement()] : block(otherwise);
      }
    } else if (eat("while")) {
      st.x = expr();
      st.body = block(loc);
    } else if (eat("break") || eat("continue")) {
      // A loop control statement has no expression.
    } else if (eat("match")) {
      st.x = expr();
      need("{");
      st.arms = seq("}", arm);
    } else if (eat("for")) {
      st.name = id();
      need("in");
      st.x = expr();
      st.body = block(loc);
    } else if (eat("let") || eat("var")) {
      st.name = id();
      if (eat(":")) st.type = type();
      need("=");
      st.x = expr();
    } else if (eat("return")) {
      if (peek() !== "}" && !nextLine()) st.x = expr();
    } else if (eat("assert")) st.x = expr();
    else if (["=", "+=", "-=", "*=", "/=", "%="].includes(tokens[at + 1]?.s)) {
      st.kind = "assign";
      st.name = id();
      const assignment = pop();
      st.x = expr();
      if (assignment !== "=")
        st.x = { op: assignment[0], a: { name: st.name, loc }, b: st.x, loc };
    } else if (kind === "print" && !printCall()) {
      pop();
      if (nextLine() || peek() === "}")
        fail('Give print a value, such as print "Hello"', loc);
      const args = [expr()];
      while (eat(",")) args.push(expr());
      st.kind = "call";
      st.x = { loc, name: "print", args };
    } else {
      st.kind = "call";
      st.x = expr();
      if (st.x.field && ["=", "+=", "-=", "*=", "/=", "%="].includes(peek()))
        fail(
          "Record fields are immutable. Replace the whole record.",
          st.x.loc,
          "E103",
        );
      if (st.x.set)
        fail(
          "set returns a new map. Assign or use the result.",
          st.x.loc,
          "E102",
        );
      if (!st.x.args && !st.x.propagate)
        fail("Expected a function call or an assignment", loc);
    }
    if (peek() !== "}" && !nextLine()) fail("Put each statement on a new line");
    return st;
  }
  function type() {
    const t = pop();
    if (
      ["List", "Option", "Result"].includes(t) ||
      (t === "Map" && peek() === "<")
    ) {
      need("<");
      const keyLoc = tokens[at];
      const item = type();
      let args = item;
      if (t === "Map" && item !== "Text")
        fail("Map keys must be Text", keyLoc, "E102");
      if (t === "Result" || t === "Map") {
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
  const script = [],
    inputs = [];
  while (peek()) {
    const loc = tokens[at];
    if (
      peek() === "from" &&
      !["=", "+=", "-=", "*=", "/=", "%=", "("].includes(tokens[at + 1]?.s)
    ) {
      pop();
      if (indent(loc) > 0 || !/^[a-zA-Z_]\w*$/.test(peek() || ""))
        fail(
          "Use a sibling module name, as in from tools import double",
          loc,
          "E107",
        );
      const module = pop();
      if (!eat("import"))
        fail("Expected import after the module name", loc, "E107");
      const names = [];
      do {
        const loc = tokens[at],
          name = id();
        names.push({ name, loc, alias: eat("as") ? id() : name });
      } while (eat(","));
      if (!nextLine()) fail("Put each import on its own line", loc, "E107");
      imports.push({ module, names, loc });
      continue;
    }
    // Contextual keyword so existing variables and functions named input still work.
    if (
      peek() === "input" &&
      tokens[at + 1]?.line === loc.line &&
      /^[a-zA-Z_]\w*$/.test(tokens[at + 1].s)
    ) {
      if (indent(loc) > 0 || script.length !== inputs.length)
        fail("Put input declarations above the script", loc);
      if (inputs.length >= 64) fail("Use at most 64 inputs", loc);
      pop();
      const name = id(),
        index = inputs.length;
      if (!/^[A-Za-z]/.test(name))
        fail("Start an input name with a letter", loc);
      if (inputs.some((i) => i.name === name))
        fail("Duplicate input " + name, loc, "E101");
      let flag,
        value = "";
      if (eat("=")) {
        flag = "--" + name.replaceAll("_", "-");
        if (["--help", "--schema", "--json", "--entry"].includes(flag))
          fail("Choose a different name for " + flag, loc);
        if (nextLine()) fail("Give this input a default value", loc);
        if (/^["']/.test(peek())) value = readText();
        else if (eat("false")) value = false;
        else {
          const sign = eat("-") ? -1 : 1;
          if (!/^(0|[1-9]\d*)$/.test(peek()))
            fail("Use text, a whole number or false as the default", loc);
          value = sign * Number(pop());
          if (!Number.isSafeInteger(value))
            fail("Choose a smaller default for the command schema", loc);
        }
      } else if (inputs.some((i) => i.flag))
        fail("Put required inputs before options with defaults", loc);
      if (!nextLine()) fail("Put each input on a separate line", loc);
      const type = typeof value === "number" ? "integer" : typeof value;
      inputs.push({ name, flag, value, index, type, loc });
      script.push({
        kind: "let",
        name,
        loc,
        x: {
          value: type === "integer" ? BigInt(value) : value,
          inputIndex: index,
          loc,
        },
      });
      continue;
    }
    if (eat("test")) {
      if (!/^["']/.test(peek() || "")) fail("Expected test title");
      const title = readText();
      if (tests.size >= 200) fail("Preview limit of 200 tests");
      if (tests.has(title)) fail("Duplicate test");
      testLocations.set(title, loc);
      tests.set(title, block(loc));
      continue;
    }
    // Keep existing functions and variables named record valid.
    const declaration =
      peek() === "record" && /^[A-Za-z_]\w*$/.test(tokens[at + 1]?.s || "");
    if (!declaration && !["pub", "enum", "fn"].includes(peek())) {
      if (indent(loc) > 0) fail("Unexpected indentation at the top level", loc);
      script.push(statement());
      continue;
    }
    const shared = eat("pub");
    if (eat("record")) {
      const name = id();
      if (
        records.has(name) ||
        enums.has(name) ||
        functions.has(name) ||
        ["print", "range", "Some", "Ok", "Err", "main"].includes(name)
      )
        fail("Duplicate or reserved type " + name, loc, "E101");
      if (shared) exports.add(name);
      need("{");
      const byName = new Map();
      const fields = seq("}", () => {
        const loc = tokens[at],
          name = id();
        if (byName.has(name)) fail("Duplicate field " + name, loc, "E101");
        need(":");
        const typeLoc = tokens[at];
        const field = { name, type: type(), loc, typeLoc, slot: byName.size };
        byName.set(name, field);
        return field;
      });
      if (!fields.length)
        fail("A record needs at least one field", loc, "E102");
      records.set(name, { name, loc, fields, byName });
      continue;
    }
    if (eat("enum")) {
      const name = id();
      if (shared) exports.add(name);
      if (
        enums.has(name) ||
        records.has(name) ||
        functions.has(name) ||
        ["print", "range", "Some", "Ok", "Err"].includes(name)
      )
        fail("Duplicate type " + name, loc, "E101");
      need("{");
      const tags = seq("}", () => name + "." + id());
      if (!tags.length || new Set(tags).size !== tags.length)
        fail("An enum needs distinct cases", loc, "E104");
      enumLocations.set(name, loc);
      enums.set(name, tags);
      continue;
    }
    need("fn");
    const name = id();
    if (shared) exports.add(name);
    let typeParameters;
    if (eat("<")) {
      const seen = new Set();
      typeParameters = seq(">", () => {
        const loc = tokens[at];
        const parameter = id();
        if (seen.has(parameter) || parameter === "Map")
          fail(
            "Duplicate or reserved type parameter " + parameter,
            loc,
            "E101",
          );
        seen.add(parameter);
        return parameter;
      });
      if (!typeParameters.length)
        fail("Give the function a type parameter", loc);
      if (name === "main") fail("main cannot be generic", loc, "E102");
    }
    need("(");
    const params = seq(")", () => {
      const name = id();
      return { name, type: eat(":") ? type() : undefined };
    });
    const result = eat("->") ? type() : undefined;
    if (typeParameters && (!result || params.some((p) => !p.type)))
      fail(
        "Annotate every parameter and the result of a generic function",
        loc,
        "E102",
      );
    const consoleWrite = eat("uses");
    if (consoleWrite) {
      need("{");
      need("ConsoleWrite");
      need("}");
    }
    if (
      functions.has(name) ||
      enums.has(name) ||
      records.has(name) ||
      ["print", "range", "Some", "Ok", "Err"].includes(name)
    )
      fail("Duplicate function " + name, loc);
    let body;
    if (eat("=")) {
      if (!peek()) fail("Write an expression after the equals sign", loc);
      body = [{ kind: "return", x: expr(), loc }];
      if (!nextLine()) fail("Put the next instruction on a new line");
    } else body = block(loc);
    functions.set(name, {
      typeParameters,
      params,
      result,
      consoleWrite,
      inferEffects: !result,
      body,
      loc,
    });
  }
  if (script.length) {
    if (functions.has("main"))
      fail(
        "Use either top-level statements or a main function",
        script[0].loc,
        "E101",
      );
    functions.set("main", {
      params: [],
      result: "Unit",
      consoleWrite: true,
      body: script,
      loc: script[0].loc,
      script: true,
      inputs,
    });
  }
  return {
    imports,
    exports,
    functions,
    enums,
    records,
    tests,
    testLocations,
    enumLocations,
    fail,
  };
}
// Unwind a failed postfix ? through expressions and loops to its own call.
// Runtime faults and failed assertions keep their normal paths.
class ReturnErr {
  constructor(result) {
    this.result = result;
  }
}
export function prepare(project) {
  const {
    functions,
    tests,
    enums,
    records,
    scopes,
    units,
    entry,
    fail,
    options,
  } = link(project, parse);
  let budget = 50000,
    output = "",
    depth = 0;
  validate(functions, tests, fail, enums, scopes, records);
  const command = commandInterface(functions.get("main")?.inputs);
  let inputValues;
  const argv = options.args ?? [];
  if (
    !Array.isArray(argv) ||
    argv.some((s) => typeof s !== "string" || s.includes("\0"))
  )
    fail("Arguments must be text without NUL bytes", undefined, "R003");
  let lines;
  function inputLines(loc) {
    if (lines) return lines;
    const text =
      typeof options.input === "function"
        ? options.input()
        : (options.input ?? "");
    if (
      typeof text !== "string" ||
      text.includes("\0") ||
      new TextEncoder().encode(text).length > 65536
    )
      fail(
        "Expected up to 65,536 bytes of text without NUL bytes",
        loc,
        "R003",
      );
    lines = text === "" ? [] : text.split("\n");
    if (text.endsWith("\n")) lines.pop();
    return (lines = lines.map((line) =>
      line.endsWith("\r") ? line.slice(0, -1) : line,
    ));
  }
  function check(value, t, loc) {
    if (typeof value === primitiveKinds.get(t)) return value;
    if (t === "Decimal" && value instanceof Decimal) return value;
    if (t === "Json" && value instanceof Json) return value;
    if (records.has(t)) {
      if (value?.record !== t) fail("Expected " + t, loc, "E102");
      return value;
    }
    // Tags and payload types have already been validated statically.
    if (enums.has(t) || t.startsWith("Option<") || t.startsWith("Result<")) {
      if (!value || typeof value.tag !== "string")
        fail("Expected " + t, loc, "E102");
      return value;
    }
    if (t.startsWith("List<") && Array.isArray(value)) {
      const item = t.slice(5, -1);
      for (const v of value) {
        step(loc);
        check(v, item, loc);
      }
      return value;
    }
    // All map keys and values were checked at construction and update.
    if (t.startsWith("Map<") && value instanceof Map) return value;
    fail("Expected " + t, loc, "E102");
  }
  function range(v, loc) {
    if (typeof v === "number") return checkedFloat(v, fail, loc);
    if (v < min || v > max) fail("Integer overflow", loc, "R001");
    return v;
  }
  function step(loc) {
    if (--budget < 0) fail("Preview step limit exceeded", loc, "R002");
  }
  // Only cross-target mode observes test calls. Ordinary runs allocate no trace.
  let trace;
  function call(name, args, allowed, loc) {
    if (name === "print") {
      if (!allowed) fail("print needs uses {ConsoleWrite}", loc, "E105");
      function write(text) {
        if (output.length + text.length > 20000)
          fail("Output limit exceeded", loc, "R002");
        output += text;
      }
      function display(v) {
        step(loc);
        if (Array.isArray(v)) {
          write("[");
          v.forEach((item, i) => {
            if (i) write(", ");
            display(item);
          });
          write("]");
        } else if (v instanceof Map) {
          write("{");
          let first = true;
          for (const [key, item] of v) {
            if (!first) write(", ");
            first = false;
            write(key + ": ");
            display(item);
          }
          write("}");
        } else if (v?.record) {
          const record = records.get(v.record);
          write(record.name + "(");
          record.fields.forEach((field, i) => {
            if (i) write(", ");
            write(field.name + ": ");
            display(v.values[i]);
          });
          write(")");
        } else if (v?.tag) {
          write(v.tag.split("::").at(-1));
          if (v.payload !== undefined) {
            write("(");
            display(v.payload);
            write(")");
          }
        } else write(String(v));
      }
      args.forEach((v, i) => {
        if (i) write(" ");
        display(v);
      });
      write("\n");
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
    // A nested public call from within an export is implementation detail.
    // Calls in the test's argument expressions finish before entering here.
    const observer = trace?.exports.has(name) ? trace : null;
    if (observer) trace = undefined;
    let returned;
    try {
      returned = run(f.body, env, f.consoleWrite, false)?.v;
    } catch (signal) {
      if (!(signal instanceof ReturnErr)) throw signal;
      returned = signal.result;
    } finally {
      depth--;
      if (observer) trace = observer;
    }
    const result = check(returned, f.result, f.loc);
    if (observer) {
      observer.record(name, args, result, loc, f.result);
    }
    return result;
  }
  function run(body, outer, allowed, test) {
    const env = new Map(outer);
    function same(a, b, loc) {
      step(loc);
      if (a === b) return true;
      if (a instanceof Decimal) return a.units === b.units;
      if (a instanceof Json) return a.text === b.text;
      if (a && typeof a === "object") {
        if (Array.isArray(a))
          return a.length === b.length && a.every((v, i) => same(v, b[i], loc));
        if (a instanceof Map) {
          if (a.size !== b.size) return false;
          for (const [key, item] of a)
            if (!b.has(key) || !same(item, b.get(key), loc)) return false;
          return true;
        }
        if (a.record)
          return (
            a.record === b.record &&
            a.values.every((v, i) => same(v, b.values[i], loc))
          );
        return a.tag === b.tag && same(a.payload, b.payload, loc);
      }
      return false;
    }
    function value(n) {
      const { loc, op } = n;
      step(loc);
      if (n.inputIndex !== undefined) return inputValues[n.inputIndex];
      if (n.propagate) {
        const result = value(n.propagate);
        if (result.tag === "Err") throw new ReturnErr(result);
        return result.payload;
      }
      if (n.units !== undefined) return new Decimal(n.units);
      if ("value" in n)
        return typeof n.value === "bigint" ? range(n.value, loc) : n.value;
      if (n.tag)
        return { tag: n.tag, payload: n.args ? value(n.args[0]) : undefined };
      if (n.record) {
        const values = new Array(n.fields.length);
        for (const field of n.fields) values[field.slot] = value(field.x);
        return { record: n.record, values };
      }
      if (n.field) return value(n.base).values[n.slot];
      if (n.entries) {
        const map = new Map();
        for (const { key, item } of n.entries) map.set(value(key), value(item));
        return map;
      }
      if (n.set) {
        const map = value(n.set),
          key = value(n.index),
          item = value(n.item);
        return new Map(map).set(key, item);
      }
      if (n.get) {
        const items = value(n.get),
          i = value(n.index);
        if (items instanceof Map)
          return items.has(i)
            ? { tag: "Some", payload: items.get(i) }
            : { tag: "None" };
        return i < 0n || i >= BigInt(items.length)
          ? { tag: "None" }
          : { tag: "Some", payload: items[Number(i)] };
      }
      if (n.list) return n.list.map(value);
      if (n.builtin) {
        if (jsonFunctions.has(n.builtin))
          return jsonOperation(n.builtin, n.args.map(value)[0], fail, loc);
        if (floatFunctions.has(n.builtin)) {
          const [a, b] = n.args.map(value);
          return floatOperation(n.builtin, a, b, fail, loc);
        }
        if (decimalFunctions.has(n.builtin)) {
          const [a, b] = n.args.map(value);
          return decimalOperation(n.builtin, a, b, fail, loc);
        }
        if (textFunctions.has(n.builtin))
          return textOperation(n.builtin, n.args.map(value), fail, loc);
        if (n.builtin === "args") return argv;
        if (n.builtin === "lines") return inputLines(loc);
        const xs = value(n.args[0]);
        if (n.builtin === "arg") {
          const fallback = n.args[1] ? value(n.args[1]) : "";
          return xs >= 0n && xs < BigInt(argv.length)
            ? argv[Number(xs)]
            : fallback;
        }
        if (n.builtin === "int") {
          if (!/^[+-]?[0-9]+$/.test(xs))
            fail("Expected a decimal integer", loc, "R003");
          return range(BigInt(xs), loc);
        }
        if (n.builtin === "str") return String(xs);
        if (n.builtin === "len" && xs instanceof Map) return BigInt(xs.size);
        if (n.builtin === "len")
          return BigInt(typeof xs === "string" ? [...xs].length : xs.length);
        return xs.reduce(
          (acc, item) => {
            step(loc);
            if (n.t === "Decimal")
              return decimalOperation("+", acc, item, fail, loc);
            return range(acc + item, loc);
          },
          n.t === "Decimal" ? new Decimal(0n) : n.t === "Float" ? 0 : 0n,
        );
      }
      if (n.args) return call(n.name, n.args.map(value), allowed, loc);
      if (n.name) {
        if (!env.has(n.name)) fail("Unknown name " + n.name, loc, "E101");
        return env.get(n.name).v;
      }
      if (n.unary === "-" && n.a.value === -min) return min;
      if (n.unary === "-" && n.a.units === -min) return new Decimal(min);
      const a = value(n.a);
      if (n.unary && n.t === "Decimal")
        return decimalOperation("negate", a, undefined, fail, loc);
      if (n.unary && n.t === "Float") return -a || 0;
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
      if (a instanceof Decimal) return decimalOperation(op, a, b, fail, loc);
      if (op === "+" && n.t === "Text") {
        if (a.length + b.length > 50000)
          fail("Text limit exceeded", loc, "R002");
        return a + b;
      }
      check(a, n.a.t, loc);
      check(b, n.a.t, loc);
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
          return range(a % b, loc);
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
      if (s.kind === "while") {
        while (check(value(s.x), "Bool", s.loc)) {
          step(s.loc);
          const signal = run(s.body, env, allowed, test);
          if (signal?.loop === "break") break;
          if (signal && !signal.loop) return signal;
        }
        continue;
      }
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
        case "break":
        case "continue":
          return { loop: s.kind };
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
              if (ret?.loop === "break") break;
              if (ret && !ret.loop) return ret;
            }
            break;
          }
          for (const item of v instanceof Map ? v.keys() : v) {
            step(s.loc);
            const r = run(
              s.body,
              new Map(env).set(s.name, { v: item }),
              allowed,
              test,
            );
            if (r?.loop === "break") break;
            if (r && !r.loop) return r;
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
    name = entry(name);
    const f = functions.get(name);
    if (
      !f ||
      f.params.length !== 1 ||
      f.params[0].type !== "Int" ||
      !["Bool", "Int", "Decimal", "Float", "Text"].includes(f.result) ||
      f.consoleWrite
    )
      fail(
        "Expected a pure function with one Int argument and a scalar result",
        f?.loc,
        "E102",
      );
    return call(name, [range(BigInt(input), f.loc)], false, f.loc);
  }
  const inspect = () => ({
    ...describeProject(units),
    ...(command ? { inputs: command.schema } : {}),
  });
  function executeMode(mode, observer) {
    if (mode === "inspect") return formatProject(inspect());
    if (mode === "check") return "OK\n";
    if (mode === "test" || mode === "test-json") {
      if (!tests.size) fail("No tests found");
      let failed = 0;
      const results = [];
      for (const [title, body] of tests) {
        if (observer && !observer.start(title)) continue;
        trace = observer;
        budget = 50000;
        depth = 0;
        try {
          run(body, new Map(), false, true);
          results.push({ name: title, passed: true });
          output += "PASS " + title + "\n";
        } catch (e) {
          if (observer && (e.code === "E203" || e.code?.startsWith("R"))) {
            trace = undefined;
            throw e;
          }
          failed++;
          results.push({
            name: title,
            passed: false,
            file: e.file,
            line: e.line,
            column: e.column,
            code: e.code,
            message: e.message,
          });
          output +=
            "FAIL " +
            title +
            (e.file && e.file !== (options.file || "main.yavr")
              ? " · " + e.file
              : "") +
            " · line " +
            e.line +
            " · " +
            e.message +
            "\n";
        }
      }
      trace = undefined;
      if (failed) {
        const first = results.find((t) => !t.passed);
        throw Object.assign(new Error(output.trim()), {
          code: "T001",
          file: first.file,
          line: first.line,
          column: first.column,
          tests: results,
        });
      }
      return mode === "test-json" ? { output, tests: results } : output;
    } else {
      if (!functions.has("main"))
        fail(
          "No program to run. Call your function on a new line, or choose test mode.",
        );
      if (command) {
        const parsed = readInputs(command, argv, fail);
        if (parsed.output) return parsed.output;
        inputValues = parsed.values;
      }
      call("main", [], true, functions.get("main").loc);
    }
    return output;
  }
  return {
    functions,
    enums,
    records,
    invoke,
    executeMode,
    entry,
    inspect,
    command,
  };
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
    if (a instanceof Decimal ? a.units !== b.units : a !== b) {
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
  if (typeof v === "number") return String(v) + "f";
  return typeof v === "string" ? JSON.stringify(v) : String(v);
}
export function regression(name, change, side = "before") {
  return (
    'test "' +
    name +
    " at " +
    change.input +
    '":\n    assert ' +
    name +
    "(" +
    change.input +
    ") == " +
    change[side] +
    "\n"
  );
}
