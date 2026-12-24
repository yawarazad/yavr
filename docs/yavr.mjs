import { timeOperation } from "./time.mjs?v=alpha26";
import { commandInterface, readInputs } from "./command.mjs?v=alpha26";
import {
  textFunctions,
  textOperation,
  decimalFunctions,
  floatFunctions,
  jsonFunctions,
  collectionFunctions,
  builtinRecords,
  folderFunctions,
  hostFunctions,
  timeFunctions,
  valueFunctions,
  httpFunctions,
  compareText,
} from "./standard.mjs?v=alpha26";
import { Json, jsonOperation } from "./json.mjs?v=alpha26";
import { checkedFloat, floatOperation } from "./float.mjs?v=alpha26";
import {
  Decimal,
  decimalOperation,
  decimalUnits,
} from "./decimal.mjs?v=alpha26";
import { link, describeProject, formatProject } from "./project.mjs?v=alpha26";
import { validate } from "./check.mjs?v=alpha26";
import { method, shape } from "./hints.mjs?v=alpha26";
import { isFunction } from "./types.mjs?v=alpha26";
// YAVR preview. Parse into a small expression tree, then prepare functions to run.
const levels = ["or", "and", "== != < > <= >=", "+ -", "* / %"].map((s) =>
  s.split(" "),
);
const min = -(1n << 63n),
  max = ~min,
  near = 1n << 60n,
  far = -near;
const primitiveKinds = new Map([
  ["Int", "bigint"],
  ["Float", "number"],
  ["Text", "string"],
  ["Bool", "boolean"],
  ["Unit", "undefined"],
]);
const reserved = new Set(
  "pub fn enum test uses let var if else for in while break continue match return assert or and not true false None Int Decimal Float Bool Text Unit List Option Result Json JsonError HttpRequest HttpResponse FileInfo DateTime".split(
    " ",
  ),
);
// Names cut from the source compare wrongly in code that Node.js 22 has
// optimized: "append" === "append" can be false. Property names do not, so
// pass every name through one.
function intern(text) {
  return Object.keys({ [text]: 0 })[0];
}
export function parse(source, file, found) {
  const testLocations = new Map(),
    enumLocations = new Map();
  const imports = [],
    exports = new Set();
  let hidden = 0;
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
        s: /^[a-zA-Z_]/.test(s) ? intern(s) : s,
        file,
        line,
        column: m.index - source.lastIndexOf("\n", m.index - 1),
      });
  }
  // Without a list the first mistake stops the parser.
  function attempt(action, after) {
    if (!found) return action();
    try {
      return action();
    } catch (e) {
      if (!e.code) throw e;
      found.push(e);
      after();
    }
  }
  // Continue at the next line that is indented no deeper than this one.
  function resume(from, width) {
    at = Math.max(at, from + 1);
    while (
      peek() &&
      (tokens[at].line === tokens[at - 1].line ||
        sourceLines[tokens[at].line - 1].match(/^[ \t]*/)[0].length > width ||
        /^([)\]}]|else)$/.test(peek()))
    )
      at++;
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
  // Replace a message about the shape of a line when the habit is known.
  let started = 0;
  function puzzled(message, loc) {
    const words = tokens.slice(started, at + 40).map((t) => t.s);
    fail(shape(words, 0, at - started) ?? message, loc);
  }
  function need(s) {
    if (!eat(s))
      puzzled("Expected " + s + ", found " + (peek() ?? "end of file"));
  }
  function id() {
    if (reserved.has(peek()) || !/^[A-Za-z_]\w*$/.test(peek() || ""))
      puzzled(
        "Expected a name or value, found " + (peek() ?? "the end of the file"),
      );
    return pop();
  }
  // An underscore discards a value. Give it a name no program can spell.
  const binding = () => (eat("_") ? "$" + hidden++ : id());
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
    while ([".", "?", "["].includes(peek())) {
      if (peek() === "[") {
        // A list on the next line is not an index.
        const open = tokens[at];
        if (open.line !== tokens[at - 1].line) break;
        pop();
        const index = expr();
        need("]");
        base = { get: base, index, strict: true, loc: open };
        continue;
      }
      if (eat("?")) {
        base = { propagate: base, loc: tokens[at - 1] };
        continue;
      }
      need(".");
      const member = tokens[at],
        field = id();
      if (field === "get" && eat("(")) {
        const index = expr();
        const fallback = eat(",") ? expr() : undefined;
        need(")");
        base = { get: base, index, loc };
        if (fallback) base.fallback = fallback;
      } else if (field === "set" && eat("(")) {
        const index = expr();
        need(",");
        const item = expr();
        need(")");
        base = { set: base, index, item, loc: member };
      } else if (peek() === "(" && tokens[at].line === member.line) {
        const count = { append: 1, remove: 1, slice: 2 }[field];
        pop();
        const args = seq(")", () => expr());
        if (count === undefined) {
          // The linker knows whether this names an enum case.
          if (!base.name || base.args) unknownMethod(field, member);
          base = { base, field, payload: args, loc: member };
        } else {
          if (args.length !== count)
            fail(
              field +
                (count === 1
                  ? " expects one argument"
                  : " expects a start and an end"),
              member,
              "E102",
            );
          base = { method: field, args: [base, ...args], loc: member };
        }
      } else base = { base, field, loc: member };
    }
    return base;
  }
  function unknownMethod(name, loc) {
    fail(method(name), loc, "E101");
  }
  function atom(loc) {
    if (peek() === "fn" && tokens[at + 1]?.s === "(") {
      pop();
      pop();
      const params = seq(")", () => {
        const loc = tokens[at],
          name = binding();
        return { name, loc, type: eat(":") ? type() : undefined };
      });
      need("=");
      const x = expr();
      return { lambda: true, params, body: [{ kind: "return", x, loc }], loc };
    }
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
      builtinRecords.has(peek()) && tokens[at + 1]?.s === "(" ? pop() : id();
    if (eat("(")) {
      const from = copied();
      if (from || (peek() !== ")" && tokens[at + 1]?.s === ":")) {
        const fields = seq(")", () => {
          const loc = tokens[at],
            name = id();
          need(":");
          return { name, loc, x: expr() };
        });
        return from
          ? { record: name, from, fields, loc }
          : { record: name, fields, loc };
      }
      const args = seq(")", () => {
        const arg = expr();
        if (peek() === ":")
          fail(
            "Name every field, or copy a record first, as in Size(old, wide: 3). Old must be a name or a field.",
          );
        return arg;
      });
      return { name, args, loc };
    }
    return { name, loc };
  }
  // Size(old, wide: 3) copies old and changes one field. The copied value is a
  // name or a field, so reading it several times cannot repeat any work.
  function copied() {
    let i = at;
    const name = (token) => /^[A-Za-z_]\w*$/.test(token?.s ?? "");
    while (name(tokens[i]) && tokens[i + 1]?.s === ".") i += 2;
    if (
      !name(tokens[i]) ||
      tokens[i + 1]?.s !== "," ||
      !name(tokens[i + 2]) ||
      tokens[i + 3]?.s !== ":"
    )
      return;
    const start = tokens[at];
    let from = { name: id(), loc: start };
    while (eat(".")) {
      const loc = tokens[at];
      from = { base: from, field: id(), loc };
    }
    need(",");
    return from;
  }
  function arm() {
    const loc = tokens[at];
    let tag,
      bindings = [];
    if (eat("None")) tag = "None";
    else if (peek() === "_" && tokens[at + 1]?.s === "=>") tag = pop();
    else {
      tag = id();
      if (eat(".")) {
        tag += "." + id();
        if (eat("(")) bindings = seq(")", binding);
      } else {
        need("(");
        bindings = [binding()];
        need(")");
      }
    }
    need("=>");
    return { tag, bindings, loc, body: block() };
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
        const from = at;
        attempt(
          () => body.push(statement()),
          () => resume(from, width),
        );
      }
    } else {
      if (!eat("{")) puzzled("Start a block with a colon or an opening brace");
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
    started = at;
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
      st.name = binding();
      need("in");
      st.x = expr();
      st.body = block(loc);
    } else if (
      kind === "with" &&
      /^[A-Za-z_]/.test(tokens[at + 1]?.s ?? "") &&
      tokens[at + 2]?.s === "="
    ) {
      pop();
      st.name = id();
      need("=");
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
        st.x = {
          op: assignment[0],
          a: { name: st.name, loc, update: true },
          b: st.x,
          loc,
        };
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
          "set returns a new collection. Assign or use the result.",
          st.x.loc,
          "E102",
        );
      if (st.x.method)
        fail(
          st.x.method +
            " returns a new value. Assign it, as in items = items." +
            st.x.method +
            "(...)",
          st.x.loc,
          "E102",
        );
      if (st.x.payload) unknownMethod(st.x.field, st.x.loc);
      if (!st.x.args && !st.x.propagate) {
        const words = tokens
          .slice(tokens.indexOf(loc), at + 40)
          .map((t) => t.s);
        const here = at - tokens.indexOf(loc);
        fail(
          shape(words, 0, here) ??
            shape(words, 0, 0) ??
            "Expected a function call or an assignment",
          loc,
        );
      }
    }
    if (peek() !== "}" && !nextLine()) {
      started = tokens.indexOf(loc);
      puzzled("Put each statement on a new line");
    }
    return st;
  }
  function type() {
    const t = pop();
    if (t === "fn") {
      need("(");
      const args = seq(")", type);
      need("->");
      return "Fn<" + [...args, type()].join(",") + ">";
    }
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
    tokens[at - 1].type = true;
    return t;
  }
  // C functions and the handles they work with. A handle type is a record
  // without fields that knows which C function closes it.
  function foreign(header) {
    pop();
    const file = tokens[at],
      library = readText();
    if (!/^lib[\w.+-]+\.so(\.\d+)*$/.test(library))
      fail(
        'Name the library file, as in extern "libsqlite3.so.0"',
        file,
        "E107",
      );
    const symbol = () => {
      if (!/^[A-Za-z_]\w*$/.test(peek() ?? "")) fail("Expected a C function");
      return pop();
    };
    // Int32 and Pointer exist only here. YAVR code sees an Int.
    const ctype = () =>
      eat("Int32")
        ? { c: "Int32", type: "Int" }
        : { c: undefined, type: type() };
    function item() {
      const loc = tokens[at],
        shared = eat("pub");
      if (eat("type")) {
        const name = id();
        if (records.has(name) || enums.has(name) || functions.has(name))
          fail("Duplicate type " + name, loc, "E101");
        if (!eat("closes"))
          fail("Name the C function that closes it, as in closes free");
        if (shared) exports.add(name);
        const closes = { library, symbol: symbol() };
        records.set(name, { name, loc, fields: [], byName: new Map(), closes });
        return;
      }
      need("fn");
      const name = id(),
        args = [],
        params = [];
      let out;
      if (functions.has(name) || records.has(name) || enums.has(name))
        fail("Duplicate function " + name, loc, "E101");
      need("(");
      seq(")", () => {
        const loc = tokens[at];
        if (eat("_")) {
          need(":");
          const c = pop();
          if (!["Int32", "Int", "Pointer"].includes(c))
            fail("A fixed argument is an Int32, an Int or a Pointer", loc);
          need("=");
          const sign = eat("-") ? "-" : "";
          if (!/^\d{1,10}$/.test(peek() ?? "")) fail("Expected a whole number");
          const value = Number(sign + pop());
          if (c === "Int32" && value !== (value | 0))
            fail("The number does not fit in Int32", loc);
          args.push({ c, value });
          return;
        }
        const name = id();
        need(":");
        if (eat("out")) {
          if (out) fail("Use at most one out parameter", loc);
          out = type();
          args.push({ out });
          return;
        }
        const { c, type: t } = ctype();
        args.push({ c, param: params.length });
        params.push({ name, type: t, loc });
      });
      const result = eat("->") ? ctype() : { type: "Unit" };
      if (out && result.c !== "Int32")
        fail("A function with an out parameter returns an Int32 status", loc);
      let nameInC = name;
      if (eat("=")) {
        const loc = tokens[at];
        nameInC = readText();
        if (!/^[A-Za-z_]\w*$/.test(nameInC)) fail("Expected a C function", loc);
      }
      if (shared) exports.add(name);
      functions.set(name, {
        params,
        result: out ? "Result<" + out + ",Int>" : result.type,
        body: [],
        loc,
        foreign: { library, symbol: nameInC, args, out, c: result.c },
      });
    }
    const line = () => {
      item();
      if (peek() !== "}" && !nextLine())
        fail("Put each declaration on a new line");
    };
    if (eat(":")) {
      if (!peek() || !nextLine() || indent(tokens[at]) <= indent(header))
        fail("Indent the declarations of the library", header);
      while (peek() && indent(tokens[at]) > indent(header)) line();
    } else {
      need("{");
      while (!eat("}")) {
        if (!peek()) fail("Missing closing brace", header);
        line();
      }
    }
  }
  const script = [],
    inputs = [];
  while (peek()) {
    const from = at;
    attempt(declarationOrStatement, () => resume(from, 0));
  }
  function declarationOrStatement() {
    const loc = tokens[at];
    if (peek() === "extern" && /^["']/.test(tokens[at + 1]?.s ?? "")) {
      if (indent(loc) > 0) fail("Put extern at the top level", loc);
      foreign(loc);
      return;
    }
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
      return;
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
      return;
    }
    if (eat("test")) {
      if (!/^["']/.test(peek() || "")) fail("Expected test title");
      const title = readText();
      if (tests.size >= 200) fail("Preview limit of 200 tests");
      if (tests.has(title)) fail("Duplicate test");
      testLocations.set(title, loc);
      tests.set(title, block(loc));
      return;
    }
    // Keep existing functions and variables named record valid.
    const declaration =
      peek() === "record" && /^[A-Za-z_]\w*$/.test(tokens[at + 1]?.s || "");
    if (!declaration && !["pub", "enum", "fn"].includes(peek())) {
      if (indent(loc) > 0) fail("Unexpected indentation at the top level", loc);
      script.push(statement());
      return;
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
      return;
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
      const payloads = new Map();
      const tags = seq("}", () => {
        const loc = tokens[at],
          tag = name + "." + id();
        if (eat("(")) {
          const types = seq(")", () => ({ loc: tokens[at], type: type() }));
          if (!types.length)
            fail("Give the case a type or drop the parentheses", loc, "E104");
          payloads.set(tag, types);
        }
        return tag;
      });
      tags.payloads = payloads;
      if (!tags.length || new Set(tags).size !== tags.length)
        fail("An enum needs distinct cases", loc, "E104");
      enumLocations.set(name, loc);
      enums.set(name, tags);
      return;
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
    tokens,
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
// Look for the other mistakes after a first one. Several come back in order,
// without those that only follow from another.
function mistakes(project, first) {
  const found = [];
  try {
    const linked = link(project, (source, file) => parse(source, file, found));
    const { functions, tests, enums, scopes, records, fail } = linked;
    if (!found.length)
      validate(functions, tests, fail, enums, scopes, records, [], found);
  } catch (e) {
    if (e.code) found.push(e);
  }
  const place = ({ file, line, column }) => [file, line, column].join(":");
  const all = new Map([[place(first), first]]);
  for (const e of found) if (!all.has(place(e))) all.set(place(e), e);
  const files = [...new Set([...all.values()].map((e) => e.file))];
  return [...all.values()].sort(
    (a, b) =>
      files.indexOf(a.file) - files.indexOf(b.file) ||
      a.line - b.line ||
      a.column - b.column,
  );
}
// An error describes the first mistake. Its errors list holds every one.
export function prepare(project) {
  try {
    return prepareProgram(project);
  } catch (e) {
    if (/^E\d/.test(e.code) && e.line && !e.errors) {
      const all = mistakes(project, e);
      e.errors = all.map(({ file, line, column, code, message }) => ({
        file,
        line,
        column,
        code,
        message,
      }));
    }
    throw e;
  }
}
function prepareProgram(project) {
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
  // Shared pages need a program that always stops. The command line passes
  // unlimited and leaves long loops, deep calls and large text to the user.
  // A debugger learns about every call and statement before it runs.
  const { unlimited, write: sink, debug } = options;
  const maxSteps = unlimited ? Infinity : 50000,
    maxText = unlimited ? Infinity : 50000,
    maxOutput = unlimited ? Infinity : 20000,
    maxDepth = unlimited ? 10000 : 100;
  let budget = maxSteps,
    output = "",
    depth = 0,
    current;
  const warnings = [];
  validate(functions, tests, fail, enums, scopes, records, warnings);
  const command = commandInterface(functions.get("main")?.inputs);
  let inputValues;
  const argv = options.args ?? [];
  if (
    !Array.isArray(argv) ||
    argv.some((s) => typeof s !== "string" || s.includes("\0"))
  )
    fail("Arguments must be text without NUL bytes", undefined, "R003");
  function flush() {
    if (sink && output) {
      sink(output);
      output = "";
    }
  }
  function textLine(line, loc) {
    if (line.includes("\0"))
      fail("Expected text without NUL bytes", loc, "R003");
    return line.endsWith("\r") ? line.slice(0, -1) : line;
  }
  // read_line takes one line at a time. lines returns whatever remains.
  let lines, unread;
  function readLine(loc) {
    flush();
    let line;
    if (lines) line = undefined;
    else if (options.readLine) line = options.readLine() ?? undefined;
    else {
      unread ??= inputText(loc);
      line = unread.shift();
    }
    return line === undefined
      ? { tag: "None" }
      : { tag: "Some", payload: textLine(line, loc) };
  }
  function inputLines(loc) {
    flush();
    return (lines ??= (unread ?? inputText(loc)).map((s) => textLine(s, loc)));
  }
  function inputText(loc) {
    const text =
      typeof options.input === "function"
        ? options.input()
        : (options.input ?? "");
    if (
      typeof text !== "string" ||
      (!unlimited && new TextEncoder().encode(text).length > 65536)
    )
      fail("Expected up to 65,536 bytes of text", loc, "R003");
    const parts = text === "" ? [] : text.split("\n");
    if (text.endsWith("\n")) parts.pop();
    return parts;
  }
  // Reading and writing files never faults. The program decides what to do.
  function fileOperation(name, path, text) {
    flush();
    const done = (payload) => ({ tag: "Ok", payload });
    const failed = (payload) => ({ tag: "Err", payload });
    if (!options.files) return failed("Files are unavailable here");
    if (name === "write_file")
      return options.files.write(path, text)
        ? done(undefined)
        : failed("Cannot write " + path);
    const result = options.files.read(path);
    if (result === undefined) return failed("Cannot read " + path);
    if (result === null) return failed(path + " is not UTF-8 text");
    return done(result);
  }
  function folderOperation(name, [path, target], loc) {
    flush();
    const folders = options.folders;
    if (name === "sleep") {
      if (!folders) fail("sleep is unavailable here", loc, "R003");
      if (path > 0n) folders.sleep(Number(path));
      return;
    }
    const failed = (payload) => ({ tag: "Err", payload });
    if (!folders) return failed("Files are unavailable here");
    const info = ({ name, kind, size, modified }) => ({
      record: "FileInfo",
      values: [name, kind, BigInt(size), BigInt(modified)],
    });
    const done = (payload) => ({ tag: "Ok", payload });
    // A host answers with a value, or a number that names the problem.
    if (name === "list_folder") {
      const found = folders.list(path);
      return typeof found === "number"
        ? failed(
            found === 2
              ? path + " contains a name that is not UTF-8 text"
              : "Cannot open " + path,
          )
        : done(found.map(info));
    }
    if (name === "file_info") {
      const found = folders.info(path);
      return typeof found === "number"
        ? failed("Cannot find " + path)
        : done(info(found));
    }
    const code =
      name === "make_folder"
        ? folders.make(path)
        : name === "move_file"
          ? folders.move(path, target)
          : folders.delete(path);
    if (!code) return done(undefined);
    if (code === 2) return failed(target + " already exists");
    const verb = name.slice(0, name.indexOf("_"));
    return failed("Cannot " + verb + " " + path);
  }
  // The host moves requests and responses. Only misuse of respond faults.
  function httpOperation(name, args, loc) {
    flush();
    const { http } = options;
    const failed = (payload) => ({ tag: "Err", payload });
    if (name === "respond") {
      const problem = http
        ? http.reply(Number(args[0]), args[1], args[2])
        : "No request is waiting for an answer";
      if (problem) fail(problem, loc, "R003");
      return;
    }
    if (name === "http_get_all") {
      const missing = { problem: "HTTP is unavailable here" };
      const [urls] = args;
      return (http ? http.fetchAll(urls) : urls.map(() => missing)).map(
        answered,
      );
    }
    if (!http) return failed("HTTP is unavailable here");
    return answered(
      name === "next_request"
        ? http.next(Number(args[0]))
        : name === "http_get"
          ? http.fetch(null, args[0], [], "")
          : http.fetch(args[0], args[1], [...args[2]], args[3]),
    );
  }
  function answered(reply) {
    if (reply.problem) return { tag: "Err", payload: reply.problem };
    const [record, values] = reply.request
      ? [
          "HttpRequest",
          [
            reply.request.method,
            reply.request.path,
            new Map(reply.request.query),
            new Map(reply.request.headers),
            reply.request.body,
          ],
        ]
      : ["HttpResponse", [BigInt(reply.status), reply.type, reply.body]];
    return { tag: "Ok", payload: { record, values } };
  }
  function check(value, t, loc) {
    if (unlimited || typeof value === primitiveKinds.get(t)) return value;
    if (isFunction(t)) return value;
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
    // Comparing small integers is much faster in the embedded engine.
    if (v < near && v > far) return v;
    if (v < min || v > max) fail("Integer overflow", loc, "R001");
    return v;
  }
  function step(loc) {
    current = loc;
    if (--budget < 0) fail("Preview step limit exceeded", loc, "R002");
  }
  // Only cross-target mode observes test calls. Ordinary runs allocate no trace.
  let trace;
  // Target checks compare against this interpreter, so they turn this off.
  let accelerate = unlimited && !debug ? options.accelerate : undefined;
  function write(text, loc) {
    if (output.length + text.length > maxOutput)
      fail("Output limit exceeded", loc, "R002");
    output += text;
    if (output.length > 8192) flush();
  }
  function display(v, loc) {
    step(loc);
    if (Array.isArray(v)) {
      write("[", loc);
      v.forEach((item, i) => {
        if (i) write(", ", loc);
        display(item, loc);
      });
      write("]", loc);
    } else if (v instanceof Map) {
      write("{", loc);
      let first = true;
      for (const [key, item] of v) {
        if (!first) write(", ", loc);
        first = false;
        write(key + ": ", loc);
        display(item, loc);
      }
      write("}", loc);
    } else if (v?.record) {
      const record = records.get(v.record);
      write(record.name + "(", loc);
      record.fields.forEach((field, i) => {
        if (i) write(", ", loc);
        write(field.name + ": ", loc);
        display(v.values[i], loc);
      });
      write(")", loc);
    } else if (v?.tag) {
      write(v.tag.split("::").at(-1), loc);
      if (v.payload !== undefined) {
        write("(", loc);
        display(v.payload, loc);
        write(")", loc);
      }
      v.items?.forEach((item, i) => {
        write(i ? ", " : "(", loc);
        display(item, loc);
      });
      if (v.items) write(")", loc);
    } else write(String(v), loc);
  }
  // Each function is prepared once, on its first call, as linked JavaScript
  // closures. Running it then never looks at the syntax tree or at names.
  // A call keeps its variables in an array, its frame. Names never shadow each
  // other, so one slot for each name is enough.
  const prepared = new Map();
  function codeFor(name) {
    if (!prepared.has(name))
      prepared.set(name, { name, f: functions.get(name), run: undefined });
    return prepared.get(name);
  }
  function build(code) {
    const { f } = code;
    const scope = {
      slots: new Map(f.params.map((p, i) => [p.name, i])),
      types: new Map(),
      console: f.consoleWrite,
      test: false,
      propagates: false,
    };
    code.run = bodyOf(f.body, scope, code.name);
    code.propagates = scope.propagates;
    code.fast = accelerate?.(functions, code.name, maxDepth)?.run;
    code.blank = blanks(scope.slots.size - f.params.length);
  }
  // Push keeps these arrays dense, which the embedded engine runs faster.
  function blanks(count) {
    const out = [];
    while (count-- > 0) out.push(undefined);
    return out;
  }
  const BREAK = { loop: "break" },
    CONTINUE = { loop: "continue" },
    RETURN = { loop: "return" };
  let returned;
  // Shorter loops finish before a WebAssembly module would be ready.
  const worthwhile = 500;
  // Tell the debugger about each call while it runs.
  function watched(run, title) {
    return (e) => {
      debug.enter({ title, e });
      try {
        return run(e);
      } catch (problem) {
        flush();
        debug.fault(problem);
        throw problem;
      } finally {
        debug.leave();
      }
    };
  }
  function bodyOf(body, scope, title = "fn") {
    if (
      unlimited &&
      !debug &&
      body.length === 1 &&
      body[0].kind === "return" &&
      body[0].x
    )
      return expression(body[0].x, scope);
    const run = block(body, scope);
    const finish = (e) => {
      if (run(e) !== RETURN) return;
      const v = returned;
      returned = undefined;
      return v;
    };
    return debug ? watched(finish, title) : finish;
  }
  // The arguments become the start of the new call's frame.
  function call(code, e, loc) {
    if (!code.run) build(code);
    current = loc;
    if (depth >= maxDepth) fail("Recursion limit exceeded", loc, "R002");
    const { f, blank } = code;
    if (!unlimited) f.params.forEach((p, i) => check(e[i], p.type, loc));
    if (trace?.exports.has(code.name)) return observed(code, e, loc);
    if (code.fast) {
      const v = code.fast(...e.map(BigInt), BigInt(depth + 1));
      if (v !== undefined) return f.result === "Bool" ? v === 1n : v;
      // Something went wrong. Repeat it here to find out what and where.
      code.fast = undefined;
    }
    for (let i = 0; i < blank.length; i++) e.push(undefined);
    if (code.propagates) return caught(code, e);
    depth++;
    const v = code.run(e);
    depth--;
    return unlimited ? v : check(v, f.result, f.loc);
  }
  function caught(code, e) {
    const before = depth++;
    let v;
    try {
      v = code.run(e);
    } catch (signal) {
      if (!(signal instanceof ReturnErr)) throw signal;
      v = signal.result;
    }
    depth = before;
    return check(v, code.f.result, code.f.loc);
  }
  // A nested public call from within an export is implementation detail.
  // Calls in the test's argument expressions finish before entering here.
  function observed(code, args, loc) {
    const observer = trace;
    trace = undefined;
    let v;
    try {
      v = call(code, args.slice(), loc);
    } finally {
      trace = observer;
    }
    observer.record(code.name, args, v, loc, code.f.result);
    return v;
  }
  // A short function keeps the values its names had when it was created.
  function callValue(v, args, loc) {
    if (v.fnref) return call(v.fnref, args, loc);
    if (depth >= maxDepth) fail("Recursion limit exceeded", loc, "R002");
    current = loc;
    depth++;
    const result = v.lambda(v.captured.concat(args));
    depth--;
    return result;
  }
  function ordered(a, b) {
    if (typeof a === "string") return compareText(a, b);
    if (a instanceof Decimal) {
      a = a.units;
      b = b.units;
    }
    return a < b ? -1 : a > b ? 1 : 0;
  }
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
      if (a.items)
        return (
          a.tag === b.tag && a.items.every((v, i) => same(v, b.items[i], loc))
        );
      return a.tag === b.tag && same(a.payload, b.payload, loc);
    }
    return false;
  }
  const copy = (v) => (v instanceof Map ? new Map(v) : v.slice());
  // Choose the operation once, before the loop that repeats it.
  function updater(method, loc) {
    if (method === "append")
      return (v, a) => {
        v.push(a);
        return v;
      };
    if (method === "remove")
      return (v, a) => {
        v.delete(a);
        return v;
      };
    return (v, a, b) => {
      if (v instanceof Map) return v.set(a, b);
      if (a < 0n || a >= v.length) fail("Index out of range", loc, "R003");
      v[Number(a)] = b;
      return v;
    };
  }
  function slotOf(name, scope) {
    if (!scope.slots.has(name)) scope.slots.set(name, scope.slots.size);
    return scope.slots.get(name);
  }
  const isLocal = (n, scope) =>
    n.name && !n.args && !n.fnref && scope.slots.has(n.name);
  // Collections are immutable values. A variable that alone holds the
  // result of its last update is marked with the frame that owns it, so that a
  // loop such as xs = xs.append(x) can extend it in place. Any other read ends
  // that. Asking for a length or one item does not.
  function peek(n, scope) {
    if (!isLocal(n, scope)) return expression(n, scope);
    const slot = scope.slots.get(n.name);
    return (e) => e[slot];
  }
  function read(n, scope) {
    const slot = scope.slots.get(n.name);
    if (primitiveKinds.has(n.t)) return (e) => e[slot];
    return (e) => {
      const v = e[slot];
      if (v?.owner) v.owner = undefined;
      return v;
    };
  }
  function extend(slot, x, scope) {
    const [first, second] = (x.set ? [x.index, x.item] : x.args.slice(1)).map(
      (n) => expression(n, scope),
    );
    const update = updater(x.set ? "set" : x.method, x.loc);
    return (e) => {
      const a = first(e),
        b = second?.(e);
      let v = e[slot];
      if (v.owner !== e) {
        v = e[slot] = copy(v);
        v.owner = e;
      }
      update(v, a, b);
    };
  }
  // Limited programs count one step for every expression and statement.
  function expression(n, scope) {
    const run = expressionOf(n, scope);
    if (unlimited) return run;
    const { loc } = n;
    return (e) => {
      step(loc);
      return run(e);
    };
  }
  function many(list, scope) {
    const [a, b, ...more] = list.map((n) => expression(n, scope));
    if (!a) return () => [];
    if (!b) return (e) => [a(e)];
    if (!more.length) return (e) => [a(e), b(e)];
    return (e) => {
      const out = [a(e), b(e)];
      for (const x of more) out.push(x(e));
      return out;
    };
  }
  function expressionOf(n, scope) {
    const { loc } = n;
    if (n.op) return operation(n, scope);
    if (n.name && !n.args && !n.fnref) return read(n, scope);
    if (n.lambda) {
      const inner = {
        slots: new Map(),
        types: new Map(),
        console: false,
        test: false,
      };
      const kept = n.captures.map(({ name }) => {
        slotOf(name, inner);
        return scope.slots.get(name);
      });
      for (const p of n.params) slotOf(p.name, inner);
      const lambda = bodyOf(n.body, inner);
      return (e) => ({
        lambda,
        captured: kept.map((slot) => {
          const v = e[slot];
          if (v?.owner) v.owner = undefined;
          return v;
        }),
      });
    }
    if (n.fnref) {
      const v = { fnref: codeFor(n.fnref) };
      return () => v;
    }
    if (n.method) {
      const items = expression(n.args[0], scope),
        [first, second] = n.args.slice(1).map((x) => expression(x, scope)),
        { method } = n;
      if (method !== "slice") {
        const update = updater(method, loc);
        return (e) => {
          const v = items(e),
            a = first(e),
            b = second?.(e);
          return update(copy(v), a, b);
        };
      }
      return (e) => {
        const v = items(e),
          a = first(e),
          b = second(e);
        const all = typeof v === "string" ? [...v] : v;
        const size = BigInt(all.length);
        const clamp = (i) => Number(i < 0n ? 0n : i > size ? size : i);
        const part = all.slice(clamp(a), clamp(b));
        return typeof v === "string" ? part.join("") : part;
      };
    }
    if (n.inputIndex !== undefined) return () => inputValues[n.inputIndex];
    if (n.propagate) {
      scope.propagates = true;
      const x = expression(n.propagate, scope);
      return (e) => {
        const result = x(e);
        if (result.tag === "Err") throw new ReturnErr(result);
        return result.payload;
      };
    }
    if (n.units !== undefined) {
      const v = new Decimal(n.units);
      return () => v;
    }
    if ("value" in n) {
      const v = n.value;
      if (typeof v === "bigint" && (v < min || v > max))
        return () => range(v, loc);
      return () => v;
    }
    if (n.payload) {
      const items = many(n.payload, scope),
        tag = intern(n.tag);
      return (e) => ({ tag, items: items(e) });
    }
    if (n.tag) {
      const tag = intern(n.tag);
      if (!n.args) return () => ({ tag, payload: undefined });
      const x = expression(n.args[0], scope);
      return (e) => ({ tag, payload: x(e) });
    }
    if (n.record) {
      const { record } = n;
      const fields = n.fields.map(({ slot, x }) => [
        slot,
        expression(x, scope),
      ]);
      if (fields.every(([slot], i) => slot === i)) {
        const values = many(
          n.fields.map((f) => f.x),
          scope,
        );
        return (e) => ({ record, values: values(e) });
      }
      return (e) => {
        const values = blanks(fields.length);
        for (const [slot, x] of fields) values[slot] = x(e);
        return { record, values };
      };
    }
    if (n.field) {
      const base = expression(n.base, scope),
        { slot } = n;
      return (e) => base(e).values[slot];
    }
    if (n.entries) {
      const entries = n.entries.map(({ key, item }) => [
        expression(key, scope),
        expression(item, scope),
      ]);
      return (e) => {
        const map = new Map();
        for (const [key, item] of entries) map.set(key(e), item(e));
        return map;
      };
    }
    if (n.set) {
      const [base, key, item] = [n.set, n.index, n.item].map((x) =>
        expression(x, scope),
      );
      const update = updater("set", loc);
      return (e) => {
        const v = base(e),
          a = key(e),
          b = item(e);
        return update(copy(v), a, b);
      };
    }
    if (n.get) {
      const base = peek(n.get, scope),
        index = expression(n.index, scope);
      if (n.fallback) {
        const fallback = expression(n.fallback, scope);
        return (e) => {
          const items = base(e),
            i = index(e),
            other = fallback(e);
          if (items instanceof Map) return items.has(i) ? items.get(i) : other;
          return i < 0n || i >= items.length ? other : items[Number(i)];
        };
      }
      if (n.strict)
        return (e) => {
          const items = base(e),
            i = index(e);
          if (items instanceof Map) {
            if (!items.has(i)) fail("Key not found", loc, "R003");
            return items.get(i);
          }
          if (i < 0n || i >= items.length)
            fail("Index out of range", loc, "R003");
          return items[Number(i)];
        };
      return (e) => {
        const items = base(e),
          i = index(e);
        if (items instanceof Map ? !items.has(i) : i < 0n || i >= items.length)
          return { tag: "None" };
        return {
          tag: "Some",
          payload: items instanceof Map ? items.get(i) : items[Number(i)],
        };
      };
    }
    if (n.list) return many(n.list, scope);
    if (n.builtin) return builtin(n, scope);
    if (n.callee) {
      const slot = scope.slots.get(n.name),
        args = many(n.args, scope);
      return (e) => callValue(e[slot], args(e), loc);
    }
    if (n.args) {
      const args = many(n.args, scope);
      if (n.name === "print") {
        if (!scope.console)
          return () => fail("print needs uses {ConsoleWrite}", loc, "E105");
        return (e) => {
          args(e).forEach((v, i) => {
            if (i) write(" ", loc);
            display(v, loc);
          });
          write("\n", loc);
        };
      }
      const code = codeFor(n.name);
      if (!code.f) fail("Unknown function " + n.name, loc, "E101");
      if (code.f.consoleWrite && !scope.console)
        return () => fail(n.name + " requires ConsoleWrite", loc, "E105");
      return (e) => call(code, args(e), loc);
    }
    if (n.unary === "-" && n.a.value === -min) return () => min;
    if (n.unary === "-" && n.a.units === -min) {
      const v = new Decimal(min);
      return () => v;
    }
    const a = expression(n.a, scope);
    if (n.unary === "not") return (e) => !check(a(e), "Bool", loc);
    if (n.t === "Decimal")
      return (e) => decimalOperation("negate", a(e), undefined, fail, loc);
    if (n.t === "Float") return (e) => -a(e) || 0;
    return (e) => range(-check(a(e), "Int", loc), loc);
  }
  function builtin(n, scope) {
    const { loc, builtin: name } = n;
    if (name === "len") {
      const x = peek(n.args[0], scope);
      return (e) => {
        const v = x(e);
        if (v instanceof Map) return BigInt(v.size);
        return BigInt(typeof v === "string" ? [...v].length : v.length);
      };
    }
    const args = many(n.args, scope);
    if (jsonFunctions.has(name))
      return (e) => jsonOperation(name, args(e)[0], fail, loc, maxText);
    if (floatFunctions.has(name) || decimalFunctions.has(name)) {
      const run = floatFunctions.has(name) ? floatOperation : decimalOperation;
      return (e) => {
        const [a, b] = args(e);
        return run(name, a, b, fail, loc);
      };
    }
    if (textFunctions.has(name))
      return (e) => textOperation(name, args(e), fail, loc, maxText);
    if (name === "read_line") return () => readLine(loc);
    if (timeFunctions.has(name) || name === "local_offset")
      return (e) => timeOperation(name, args(e)[0], fail, loc);
    if (name === "now") return () => BigInt(Math.floor(Date.now() / 1000));
    if (folderFunctions.has(name))
      return (e) => folderOperation(name, args(e), loc);
    if (httpFunctions.has(name))
      return (e) => httpOperation(name, args(e), loc);
    if (hostFunctions.has(name)) return (e) => fileOperation(name, ...args(e));
    if (name === "keys") return (e) => [...args(e)[0].keys()];
    if (collectionFunctions.has(name))
      return (e) => {
        const [items, by] = args(e);
        if (!by) {
          for (const _ of items) step(loc);
          return items.slice().sort(ordered);
        }
        const keyed = items.map((item) => ({
          item,
          key: callValue(by, [item], loc),
        }));
        return keyed.sort((a, b) => ordered(a.key, b.key)).map((x) => x.item);
      };
    if (name === "args") return () => argv;
    if (name === "lines") return () => inputLines(loc);
    if (name === "arg")
      return (e) => {
        const [i, fallback = ""] = args(e);
        return i >= 0n && i < BigInt(argv.length) ? argv[Number(i)] : fallback;
      };
    if (name === "int")
      return (e) => {
        const [text] = args(e);
        if (!/^[+-]?[0-9]+$/.test(text))
          fail("Expected a decimal integer", loc, "R003");
        return range(BigInt(text), loc);
      };
    if (name === "str") return (e) => String(args(e)[0]);
    if (name === "abs")
      return (e) => {
        const [v] = args(e);
        if (n.t === "Float") return Math.abs(v);
        if (n.t === "Decimal")
          return v.units < 0n
            ? decimalOperation("negate", v, undefined, fail, loc)
            : v;
        return v < 0n ? range(-v, loc) : v;
      };
    if (valueFunctions.has(name)) {
      const sign = name === "max" ? 1 : -1;
      const better = (a, b) => (ordered(b, a) * sign > 0 ? b : a);
      if (n.args.length === 2) return (e) => better(...args(e));
      return (e) => {
        const [items] = args(e);
        if (!items.length) fail(name + " needs a value", loc, "R003");
        return items.reduce((a, b) => {
          step(loc);
          return better(a, b);
        });
      };
    }
    return (e) =>
      args(e)[0].reduce(
        (acc, item) => {
          step(loc);
          if (n.t === "Decimal")
            return decimalOperation("+", acc, item, fail, loc);
          return range(acc + item, loc);
        },
        n.t === "Decimal" ? new Decimal(0n) : n.t === "Float" ? 0 : 0n,
      );
  }
  function operation(n, scope) {
    const { op, loc } = n,
      type = n.a.t;
    let a = expression(n.a, scope),
      b = expression(n.b, scope);
    if (!unlimited && type !== "Text") {
      // Limited programs also check every operand.
      const [x, y] = [a, b];
      if (op === "and" || op === "or") {
        a = (e) => check(x(e), "Bool", loc);
        b = (e) => check(y(e), "Bool", loc);
      }
    }
    if (op === "and") return (e) => a(e) && b(e);
    if (op === "or") return (e) => a(e) || b(e);
    if (unlimited && ["Int", "Text", "Bool"].includes(type)) {
      if (op === "==") return (e) => a(e) === b(e);
      if (op === "!=") return (e) => a(e) !== b(e);
    }
    if (op === "==") return (e) => same(a(e), b(e), loc);
    if (op === "!=") return (e) => !same(a(e), b(e), loc);
    if (type === "Decimal")
      return (e) => decimalOperation(op, a(e), b(e), fail, loc);
    if (type === "Text") {
      if (op === "+")
        return (e) => {
          const x = a(e),
            y = b(e);
          if (x.length + y.length > maxText)
            fail("Text limit exceeded", loc, "R002");
          return x + y;
        };
      const [x, y] = [a, b];
      a = (e) => compareText(x(e), y(e));
      b = () => 0;
    } else if (type !== "Int" && type !== "Float")
      return (e) => a(e).concat(b(e));
    // Most operands are a variable or a small number. Reading them here saves
    // a call for each, which matters most in the embedded engine.
    const slot = isLocal(n.a, scope) ? scope.slots.get(n.a.name) : undefined;
    const known = typeof n.b.value === "bigint" && n.b.value < near;
    if (unlimited && type === "Int" && known && slot !== undefined) {
      const k = n.b.value;
      switch (op) {
        case "+":
          return (e) => {
            const v = e[slot] + k;
            return v < near && v > far ? v : range(v, loc);
          };
        case "-":
          return (e) => {
            const v = e[slot] - k;
            return v < near && v > far ? v : range(v, loc);
          };
        case "<":
          return (e) => e[slot] < k;
        case ">":
          return (e) => e[slot] > k;
        case "<=":
          return (e) => e[slot] <= k;
        case ">=":
          return (e) => e[slot] >= k;
        case "%":
          if (k) return (e) => e[slot] % k;
      }
    }
    const zero = () => fail("Division by zero", loc, "R001");
    // The common case of a small whole number skips the call to range.
    if (type === "Int")
      switch (op) {
        case "+":
          return (e) => {
            const v = a(e) + b(e);
            return v < near && v > far ? v : range(v, loc);
          };
        case "-":
          return (e) => {
            const v = a(e) - b(e);
            return v < near && v > far ? v : range(v, loc);
          };
        case "*":
          return (e) => {
            const v = a(e) * b(e);
            return v < near && v > far ? v : range(v, loc);
          };
      }
    switch (op) {
      case "+":
        return (e) => range(a(e) + b(e), loc);
      case "-":
        return (e) => range(a(e) - b(e), loc);
      case "*":
        return (e) => range(a(e) * b(e), loc);
      case "/":
        return (e) => {
          const x = a(e);
          return range(x / (b(e) || zero()), loc);
        };
      case "%":
        return (e) => {
          const x = a(e);
          return range(x % (b(e) || zero()), loc);
        };
      case "<":
        return (e) => a(e) < b(e);
      case ">":
        return (e) => a(e) > b(e);
      case "<=":
        return (e) => a(e) <= b(e);
      case ">=":
        return (e) => a(e) >= b(e);
    }
  }
  // A statement answers nothing, or how it leaves the block around it.
  function block(body, scope, added = []) {
    // The debugger shows the names that a statement can use.
    const outer = debug && (scope.visible ?? new Set(scope.slots.keys()));
    if (debug) scope.visible = new Set([...outer, ...added]);
    const [a, b, ...more] = body.map((s) => {
      const notify = debug && notifier(s, scope);
      const run = statement(s, scope, notify);
      if (debug) {
        if (["let", "var"].includes(s.kind)) scope.visible.add(s.name);
        return (e) => {
          notify();
          return run(e);
        };
      }
      if (unlimited) return run;
      return (e) => {
        step(s.loc);
        return run(e);
      };
    });
    if (debug) scope.visible = outer;
    if (!a) return () => undefined;
    if (!b) return a;
    if (!more.length) return (e) => a(e) ?? b(e);
    const all = [a, b, ...more];
    return (e) => {
      for (let i = 0; i < all.length; i++) {
        const signal = all[i](e);
        if (signal) return signal;
      }
    };
  }
  function notifier({ loc }, scope) {
    const names = [...scope.visible].map((name) => [name, slotOf(name, scope)]);
    return () => {
      flush();
      debug.statement(loc, names);
    };
  }
  // A debugger also stops where a loop decides whether to go round again.
  function turn(s, scope, notify, added) {
    const run = block(s.body, scope, added);
    if (!debug) return run;
    return (e) => {
      const signal = run(e);
      if (signal !== BREAK && signal !== RETURN) notify();
      return signal;
    };
  }
  function condition(x, scope, loc) {
    const run = expression(x, scope);
    return unlimited ? run : (e) => check(run(e), "Bool", loc);
  }
  // Run a loop over plain numbers in WebAssembly. It answers true when done.
  // After a trap nothing has changed, so the loop starts again here.
  function fastLoop(s, scope) {
    if (!accelerate) return;
    let fast;
    return (e) => {
      if (fast === undefined)
        fast = accelerate?.(functions, " loop", maxDepth, s) ?? null;
      if (!fast) return false;
      const { run, names, changed } = fast;
      const values = names.map((name) => BigInt(e[scope.slots.get(name)]));
      const level = BigInt(depth);
      if (run(0n, ...values, level) === undefined) {
        fast = null;
        return false;
      }
      changed.forEach(([name, type], i) => {
        const v = run(BigInt(i + 1), ...values, level);
        e[scope.slots.get(name)] = type === "Bool" ? v === 1n : v;
      });
      return true;
    };
  }
  function statement(s, scope, notify) {
    const { loc } = s;
    switch (s.kind) {
      case "while": {
        const more = condition(s.x, scope, loc),
          body = turn(s, scope, notify),
          fast = fastLoop(s, scope);
        return (e) => {
          let count = 0;
          while (more(e)) {
            if (fast && ++count === worthwhile && fast(e)) return;
            step(loc);
            const signal = body(e);
            if (signal === BREAK) break;
            if (signal === RETURN) return signal;
          }
        };
      }
      case "if": {
        const test = condition(s.x, scope, loc),
          yes = block(s.yes, scope),
          no = block(s.no ?? [], scope);
        return (e) => (test(e) ? yes(e) : no(e));
      }
      case "for": {
        const items = expression(s.range ? s.x.args[0] : s.x, scope),
          slot = slotOf(s.name, scope);
        scope.types.delete(s.name);
        const body = turn(s, scope, notify, [s.name]);
        const fast = s.range && fastLoop(s, scope);
        if (s.range)
          return (e) => {
            const end = items(e);
            if (fast && end > worthwhile && fast(e)) return;
            for (let i = 0n; i < end; i++) {
              step(loc);
              e[slot] = i;
              const signal = body(e);
              if (signal === BREAK) break;
              if (signal === RETURN) return signal;
            }
          };
        return (e) => {
          const v = items(e);
          for (const item of v instanceof Map ? v.keys() : v) {
            step(loc);
            e[slot] = item;
            const signal = body(e);
            if (signal === BREAK) break;
            if (signal === RETURN) return signal;
          }
        };
      }
      case "break":
        return () => BREAK;
      case "continue":
        return () => CONTINUE;
      case "match": {
        const x = expression(s.x, scope);
        const arms = s.arms.map((arm) => {
          const slots = arm.bindings.map((name) => {
            scope.types.delete(name);
            return slotOf(name, scope);
          });
          return {
            tag: intern(arm.tag),
            slots,
            body: block(arm.body, scope, arm.bindings),
          };
        });
        return (e) => {
          const v = x(e);
          for (const { tag, slots, body } of arms)
            if (tag === v.tag || tag === "_") {
              for (let i = 0; i < slots.length; i++)
                e[slots[i]] = v.items ? v.items[i] : v.payload;
              return body(e);
            }
        };
      }
      case "return": {
        const x = s.x && expression(s.x, scope);
        if (scope.test) return () => fail("Tests cannot return", loc);
        return (e) => {
          returned = x?.(e);
          return RETURN;
        };
      }
      case "assert": {
        const x = condition(s.x, scope, loc);
        if (!scope.test)
          return () => fail("Use assert inside a test", loc, "T001");
        return (e) => {
          if (!x(e)) fail("Assertion failed", loc, "T001");
        };
      }
      case "call": {
        const x = expression(s.x, scope);
        return (e) => {
          if (x(e) !== undefined) fail("Unused result", loc, "E102");
        };
      }
      case "assign": {
        // Extend a collection in place when no other value can see it.
        const base = s.x.set ?? s.x.args?.[0];
        if (
          (s.x.set || ["append", "remove"].includes(s.x.method)) &&
          base.name === s.name &&
          !base.args
        )
          return extend(slotOf(s.name, scope), s.x, scope);
      }
    }
    const x = expression(s.x, scope),
      slot = slotOf(s.name, scope);
    if (s.kind !== "assign") scope.types.set(s.name, s.type);
    const type = scope.types.get(s.name);
    if (unlimited || !type)
      return (e) => {
        e[slot] = x(e);
      };
    return (e) => {
      const v = x(e);
      check(v, type, loc);
      e[slot] = v;
    };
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
    interpreted(f);
    return guard(() =>
      call(codeFor(name), [range(BigInt(input), f.loc)], f.loc),
    );
  }
  // Call a function of the entry file with values that YAVR made. Apps keep
  // their state between calls this way.
  function apply(name, values) {
    const key = entry(name),
      f = functions.get(key);
    interpreted(f);
    budget = maxSteps;
    try {
      return guard(() => call(codeFor(key), [...values], f.loc));
    } finally {
      flush();
    }
  }
  // The host's own stack can run out before the call limit does.
  function guard(action) {
    depth = 0;
    try {
      return action();
    } catch (e) {
      if (
        !e.code &&
        (e instanceof RangeError || /stack overflow/i.test(e.message))
      )
        fail("Recursion limit exceeded", current, "R002");
      throw e;
    }
  }
  const usesC = Boolean(functions.get("main")?.usesC);
  function interpreted(f) {
    if (f?.usesC)
      fail(
        "Programs that call C libraries run as native programs from the command line.",
        f.loc,
        "E105",
      );
  }
  const inspect = () => ({
    ...describeProject(units),
    ...(command ? { inputs: command.schema } : {}),
  });
  function startable() {
    if (!functions.has("main"))
      fail(
        "No program to run. Call your function on a new line, or choose test mode.",
      );
  }
  function executeMode(mode, observer) {
    if (observer) accelerate = undefined;
    if (mode === "inspect") return formatProject(inspect());
    if (mode === "check") return "OK\n";
    if (mode === "test" || mode === "test-json") {
      if (!tests.size) fail("No tests found");
      let failed = 0;
      const results = [];
      for (const [title, body] of tests) {
        if (observer && !observer.start(title)) continue;
        trace = observer;
        budget = maxSteps;
        depth = 0;
        try {
          const scope = {
            slots: new Map(),
            types: new Map(),
            console: false,
            test: true,
          };
          const inner = block(body, scope);
          const run = debug ? watched(inner, title) : inner;
          guard(() => run(blanks(scope.slots.size)));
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
      startable();
      interpreted(functions.get("main"));
      if (command) {
        const parsed = readInputs(command, argv, fail);
        if (parsed.output) return parsed.output;
        inputValues = parsed.values;
      }
      try {
        guard(() => call(codeFor("main"), [], functions.get("main").loc));
      } finally {
        // Keep everything printed before a fault.
        flush();
      }
    }
    return output;
  }
  return {
    functions,
    tests,
    enums,
    records,
    invoke,
    apply,
    executeMode,
    startable,
    entry,
    inspect,
    command,
    warnings,
    usesC,
    scopes,
    units,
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
