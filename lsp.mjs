import { prepare } from "./docs/yavr.mjs?v=alpha21";
import { format } from "./docs/format.mjs?v=alpha21";
import { variants } from "./docs/check.mjs?v=alpha21";
import { parameters, showType } from "./docs/types.mjs?v=alpha21";
import { builtins, collectionFunctions } from "./docs/standard.mjs?v=alpha21";
import { connect, table, tokenPlace } from "./docs/names.mjs?v=alpha21";
import { packageReader } from "./packages.mjs";
// A language server on standard input and output. It uses the same parser and
// checker as every other command, and never runs the program.
const keywords =
  "and break continue else enum false fn for from if import in let match not or print pub record return test true var while with assert extern".split(
    " ",
  );
const signatures = new Map([
  ["print", "print(value, ...)"],
  ["range", "range(count: Int) -> List<Int>"],
  ["len", "len(Text, List or Map) -> Int"],
  ["sum", "sum(List<Int>, List<Decimal> or List<Float>)"],
  ["str", "str(number, Bool or Text) -> Text"],
  ["int", "int(Text) -> Int"],
  ["args", "args() -> List<Text>"],
  ["arg", "arg(Int, Text) -> Text"],
  ["lines", "lines() -> List<Text>"],
  ["Some", "Some(value) -> Option"],
  ["Ok", "Ok(value) -> Result"],
  ["Err", "Err(problem) -> Result"],
]);
for (const group of [builtins, collectionFunctions])
  for (const [name, [params, result]] of group)
    signatures.set(
      name,
      `${name}(${params.map((p) => [p].flat().map(showType).join(" or ")).join(", ")}) -> ${showType(result)}`,
    );
const methods = {
  List: ["get", "set", "append", "slice"],
  Map: ["get", "set", "remove"],
  Text: ["slice"],
};
const plain = (t) => showType(t ?? "").replace(/[$\w/]+::/g, "");
// A Windows path such as c:/tea has one more slash in an address.
const toPath = (uri) =>
  decodeURIComponent(uri.replace(/^file:\/\//, "")).replace(
    /^\/(?=[A-Za-z]:\/)/,
    "",
  );
const toUri = (path) =>
  (path.startsWith("/") ? "file://" : "file:///") +
  path.split("/").map(encodeURIComponent).join("/");
const range = (line, from, to) => ({
  start: { line, character: from },
  end: { line, character: to },
});
// The word at a position, and the word before it when a dot joins them.
function wordAt(text, { line, character }) {
  const row = text.split("\n")[line] ?? "";
  let from = character,
    to = character;
  while (from > 0 && /\w/.test(row[from - 1])) from--;
  while (to < row.length && /\w/.test(row[to])) to++;
  const owner = /([A-Za-z_]\w*)\.$/.exec(row.slice(0, from))?.[1];
  return {
    word: row.slice(from, to),
    from,
    to,
    owner,
    dotted: row[from - 1] === ".",
  };
}
function describe(name, fn) {
  const params = fn.params.map((p) => p.name + ": " + plain(p.type));
  const generic = fn.typeParameters ? `<${fn.typeParameters.join(", ")}>` : "";
  return `fn ${name}${generic}(${params.join(", ")}) -> ${plain(fn.result)}`;
}
// Every variable in a body with its type, in source order.
function variables(body, enums, found = []) {
  const add = (name, type, loc) => {
    if (/^[A-Za-z]/.test(name)) found.push({ name, type, loc });
  };
  function expression(n) {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(expression);
    if (n.lambda) {
      for (const p of n.params) add(p.name, p.type, p.loc ?? n.loc);
      variables(n.body, enums, found);
      return;
    }
    for (const [key, child] of Object.entries(n))
      if (key !== "loc") expression(child);
  }
  for (const s of body) {
    expression(s.x);
    const type = s.x?.t;
    if (["let", "var", "with"].includes(s.kind)) add(s.name, type, s.loc);
    if (s.kind === "for")
      add(
        s.name,
        s.range
          ? "Int"
          : type?.startsWith("Map<")
            ? "Text"
            : parameters(type ?? "")[0],
        s.loc,
      );
    for (const arm of s.arms ?? []) {
      const types = (type && variants(type, enums)?.get(arm.tag)) ?? [];
      arm.bindings.forEach((name, i) => add(name, types[i], arm.loc));
      variables(arm.body, enums, found);
    }
    for (const child of [s.yes, s.no, s.body])
      if (child) variables(child, enums, found);
  }
  return found;
}
export function languageServer(host, version) {
  const open = new Map(),
    checked = new Map(),
    reported = new Map();
  let stopping = false;
  function send(message) {
    const body = JSON.stringify({ jsonrpc: "2.0", ...message });
    let size = 0;
    for (const c of body) {
      const code = c.codePointAt(0);
      size += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
    }
    host.write(`Content-Length: ${size}\r\n\r\n${body}`);
  }
  // A file inside a package belongs to the project around it.
  function place(uri) {
    const path = toPath(uri);
    const packaged = /^(.*\/)(packages\/[^/]+\/[^/]+\.yavr)$/.exec(path);
    const cut = path.lastIndexOf("/") + 1;
    return packaged
      ? { base: packaged[1], file: packaged[2] }
      : { base: path.slice(0, cut), file: path.slice(cut) };
  }
  // Read a file of the project, preferring what is open in the editor.
  function reader(base) {
    const packages = packageReader(host, base);
    return (name) =>
      open.get(toUri(base + name)) ??
      (name.startsWith("packages/")
        ? packages(name)
        : host.read(base + name, true));
  }
  const refuse = (message) => {
    throw Object.assign(Error(message), { refused: true });
  };
  // Every use of the name at a position, in the current file and in the files
  // beside it that use the same declaration.
  function uses(uri, { line, character }) {
    const { base, file } = place(uri);
    const { from, word } = wordAt(open.get(uri), { line, character });
    const resolve = reader(base);
    const load = (file, source, resolve) =>
      prepare({ source, file, resolve, unlimited: true });
    let main;
    try {
      main = load(file, open.get(uri), resolve);
    } catch (e) {
      refuse(`Fix the mistake in ${e.file ?? file} first`);
    }
    const names = connect(main);
    const token = main.units
      .get(file)
      .tokens.find((t) => t.line === line + 1 && t.column === from + 1);
    if (!token || !names.has(token)) refuse("There is no name here");
    const target = names.get(token);
    if (!target || target.s === "_") refuse(`${word} is built in`);
    const home = main.units.get(target.file);
    if (home.library) refuse(`${word} comes with YAVR`);
    const goal = tokenPlace(target);
    const found = new Map(),
      programs = [];
    function add(program, names) {
      let used = false;
      for (const [token, declaration] of names)
        if (declaration && tokenPlace(declaration) === goal) {
          found.set(tokenPlace(token), token);
          used = true;
        }
      if (used) programs.push(program);
    }
    add(main, names);
    // Only something another file could import can be used there.
    if (home.exports.size) {
      const beside = new Set(
        (host.list(base || ".") ?? []).filter((n) => /^\w+\.yavr$/.test(n)),
      );
      for (const other of open.keys()) {
        const at = place(other);
        if (at.base === base && !at.file.includes("/")) beside.add(at.file);
      }
      for (const name of beside) {
        if (name === file) continue;
        const text = resolve(name);
        if (
          typeof text !== "string" ||
          !new RegExp(`\\b${target.s}\\b`).test(text)
        )
          continue;
        let program;
        try {
          program = load(name, text, resolve);
        } catch {
          if (/^\s*from\s+\w+\s+import\b/m.test(text))
            refuse(`Fix the mistakes in ${name} first. It may use ${word}.`);
          continue;
        }
        if (program.units.has(target.file)) add(program, connect(program));
      }
    }
    return { base, target, home, tokens: [...found.values()], programs, load };
  }
  function renamed(uri, position, name) {
    const { base, target, home, tokens, programs, load } = uses(uri, position);
    if (!/^[A-Za-z_]\w*$/.test(name) || name === "_")
      refuse("Use letters, digits and underscores, starting with a letter");
    if (target.file.startsWith("packages/") && !place(uri).file.includes("/"))
      refuse(`${target.s} belongs to a package. Change it there.`);
    const fn = home.functions.get(target.s);
    if (target.s === "main" && fn && target.line === fn.loc.line)
      refuse("A program starts at main, so it keeps its name");
    // A parameter or variable can share the name, but not the position.
    const at = home.tokens.indexOf(target);
    if (fn?.foreign?.symbol === target.s && home.tokens[at - 1].s === "fn")
      refuse(
        `${target.s} is the name in the C library. Write = "${target.s}" after the declaration, then rename it.`,
      );
    if (name === target.s) return { changes: {} };
    const files = new Map();
    for (const token of tokens) {
      if (!files.has(token.file)) files.set(token.file, []);
      files.get(token.file).push(token);
    }
    const read = reader(base),
      texts = new Map();
    for (const [file, list] of files) {
      const rows = read(file).split("\n");
      list.sort((a, b) => b.line - a.line || b.column - a.column);
      for (const { line, column, s } of list) {
        const row = rows[line - 1];
        rows[line - 1] =
          row.slice(0, column - 1) + name + row.slice(column - 1 + s.length);
      }
      texts.set(file, rows.join("\n"));
    }
    // Check the result before changing anything. Every name must still mean
    // the same declaration.
    for (const program of programs) {
      const [file] = program.units.keys();
      const changed = (name) => texts.get(name) ?? read(name);
      let after;
      try {
        after = load(file, changed(file), changed);
      } catch (e) {
        refuse(
          `${name} does not work here. ${e.file} line ${e.line}: ${e.message}`,
        );
      }
      const now = table(after);
      for (const [file, meaning] of table(program))
        if (now.get(file) !== meaning)
          refuse(`${name} already means something else in ${file}`);
    }
    const input = home.functions
      .get("main")
      ?.inputs?.find(
        (i) =>
          i.flag &&
          tokenPlace(target).startsWith(`${i.loc.file}:${i.loc.line}:`),
      );
    if (input)
      send({
        method: "window/showMessage",
        params: {
          type: 2,
          message: `The option ${input.flag} is now --${name.replaceAll("_", "-")}`,
        },
      });
    return {
      changes: Object.fromEntries(
        [...files].map(([file, list]) => [
          toUri(base + file),
          list.map((t) => ({ range: spanOf(t), newText: name })),
        ]),
      ),
    };
  }
  const spanOf = ({ line, column, s }) =>
    range(line - 1, column - 1, column - 1 + s.length);
  function check(uri) {
    const { base, file } = place(uri);
    const problems = new Map([[uri, []]]);
    const add = ({ line, column, code, message, file: unit }, severity) => {
      const where = toUri(base + (unit ?? file));
      const text = open.get(where) ?? "";
      const row = (line || 1) - 1,
        from = (column || 1) - 1;
      const { to } = wordAt(text, { line: row, character: from });
      if (!problems.has(where)) problems.set(where, []);
      problems.get(where).push({
        range: range(row, from, Math.max(to, from + 1)),
        severity,
        code,
        source: "yavr",
        message,
      });
    };
    const resolve = reader(base);
    try {
      const program = prepare({
        source: open.get(uri),
        file,
        resolve,
        unlimited: true,
      });
      checked.set(uri, { program, base, file });
      for (const warning of program.warnings) add(warning, 2);
    } catch (e) {
      const all = e.errors ?? [
        { ...e, message: e.message, code: e.code ?? "E001" },
      ];
      for (const mistake of all) add(mistake, 1);
    }
    publish(uri, problems);
  }
  function publish(uri, problems) {
    const affected = new Set([
      ...(reported.get(uri)?.keys() ?? []),
      ...problems.keys(),
    ]);
    reported.set(uri, problems);
    for (const target of affected) {
      const all = new Map();
      for (const found of reported.values())
        for (const d of found.get(target) ?? []) all.set(JSON.stringify(d), d);
      send({
        method: "textDocument/publishDiagnostics",
        params: { uri: target, diagnostics: [...all.values()] },
      });
    }
  }
  // Variables visible at a line, nearest last.
  function scopeAt(uri, line) {
    const known = checked.get(uri);
    if (!known) return [];
    const { program, file } = known;
    const unit = program.units.get(file);
    // Find the declaration above in the text itself, because its line may
    // have moved since the last version that could be checked.
    const rows = open.get(uri).split("\n");
    let at = line - 1;
    while (at > 0 && !/^[^\s#/)}]/.test(rows[at] ?? "")) at--;
    const header = rows[at] ?? "";
    const name = /^(?:pub\s+)?fn\s+(\w+)/.exec(header)?.[1];
    const title = /^test\s+(["'].*["'])/.exec(header)?.[1];
    const fn = unit.functions.get(name ?? "main");
    const body = title
      ? [...unit.tests].find(([t]) => JSON.stringify(t) === title)?.[1]
      : fn?.body;
    if (!body) return [];
    const params = name ? fn.params : [];
    return [
      ...params.map((p) => ({
        name: p.name,
        type: p.type,
        loc: p.loc ?? fn.loc,
      })),
      ...variables(body, program.enums).filter((v) => v.loc.line <= line),
    ];
  }
  function lookup(uri, line, { word, owner, dotted }) {
    const known = checked.get(uri);
    if (!word || !known) return;
    const { program, file } = known;
    const { functions, enums, records, scopes } = program;
    if (dotted) {
      const type = typeOf(uri, line, owner);
      const field = records.get(type)?.byName.get(word);
      if (field)
        return { text: word + ": " + plain(field.type), loc: field.loc };
      const tags = enums.get(type) ?? [];
      const tag = tags.find((t) => t.endsWith("." + word));
      if (!tag) return;
      const carried = (tags.payloads.get(tag) ?? []).map((p) => plain(p.type));
      return {
        text: plain(tag) + (carried.length ? `(${carried.join(", ")})` : ""),
        loc: tags.loc,
      };
    }
    const local = scopeAt(uri, line).findLast((v) => v.name === word);
    if (local) return { text: word + ": " + plain(local.type), loc: local.loc };
    const symbol = scopes.get(file)?.get(word);
    if (symbol) {
      const { kind, key } = symbol;
      if (kind === "fn") {
        const fn = functions.get(key);
        return { text: describe(word, fn), loc: fn.loc };
      }
      if (kind === "enum") {
        const tags = enums.get(key);
        const cases = tags.map((t) => t.split(".").at(-1));
        return { text: `enum ${word} { ${cases.join(", ")} }`, loc: tags.loc };
      }
      const { fields, loc, closes } = records.get(key);
      return {
        text: closes
          ? `type ${word} closes ${closes.symbol}`
          : `record ${word} { ${fields.map((f) => f.name + ": " + plain(f.type)).join(", ")} }`,
        loc,
      };
    }
    if (signatures.has(word)) return { text: signatures.get(word) };
  }
  // The type of a variable, or the enum that a name stands for.
  function typeOf(uri, line, name) {
    const local = scopeAt(uri, line).findLast((v) => v.name === name);
    if (local) return local.type;
    const known = checked.get(uri);
    return known?.program.scopes.get(known.file)?.get(name)?.key;
  }
  function complete(uri, line, { owner, dotted }) {
    const known = checked.get(uri);
    const item = (label, kind, detail) => ({ label, kind, detail });
    if (dotted) {
      const type = typeOf(uri, line, owner) ?? "";
      const { enums, records } = known?.program ?? {
        enums: new Map(),
        records: new Map(),
      };
      return [
        ...(records.get(type)?.fields ?? []).map((f) =>
          item(f.name, 5, plain(f.type)),
        ),
        ...(enums.get(type) ?? []).map((t) =>
          item(t.split(".").at(-1), 20, plain(type)),
        ),
        ...(methods[type.split("<")[0]] ?? []).map((m) =>
          item(m, 2, plain(type)),
        ),
      ];
    }
    const found = new Map();
    for (const word of keywords) found.set(word, item(word, 14));
    for (const [name, text] of signatures) found.set(name, item(name, 3, text));
    for (const [name, { kind }] of known?.program.scopes.get(known.file) ?? [])
      if (name !== "main")
        found.set(
          name,
          item(
            name,
            { fn: 3, enum: 13, record: 22 }[kind],
            lookup(uri, 0, { word: name })?.text,
          ),
        );
    for (const v of scopeAt(uri, line))
      found.set(v.name, item(v.name, 6, plain(v.type)));
    return [...found.values()];
  }
  function outline(uri) {
    const known = checked.get(uri);
    if (!known) return [];
    const unit = known.program.units.get(known.file);
    const symbol = (name, kind, loc) => {
      const span = range(loc.line - 1, loc.column - 1, loc.column);
      return { name, kind, range: span, selectionRange: span };
    };
    return [
      ...[...unit.functions]
        .filter(([, f]) => !f.script)
        .map(([n, f]) => symbol(n, 12, f.loc)),
      ...[...unit.enums.keys()].map((n) =>
        symbol(n, 10, unit.enumLocations.get(n)),
      ),
      ...[...unit.records].map(([n, r]) => symbol(n, 23, r.loc)),
      ...[...unit.testLocations].map(([n, loc]) => symbol("test " + n, 6, loc)),
    ].sort((a, b) => a.range.start.line - b.range.start.line);
  }
  function answer(method, params) {
    const uri = params?.textDocument?.uri;
    if (method === "initialize")
      return {
        capabilities: {
          positionEncoding: "utf-16",
          textDocumentSync: { openClose: true, change: 1 },
          hoverProvider: true,
          definitionProvider: true,
          referencesProvider: true,
          renameProvider: { prepareProvider: true },
          documentFormattingProvider: true,
          documentSymbolProvider: true,
          completionProvider: { triggerCharacters: ["."] },
        },
        serverInfo: { name: "yavr", version },
      };
    if (method === "shutdown") {
      stopping = true;
      return null;
    }
    const text = open.get(uri);
    if (text === undefined) return null;
    if (method === "textDocument/formatting") {
      let result;
      try {
        result = format(text, place(uri).file);
      } catch {
        return null; // The problem is already marked in the file.
      }
      if (result === text) return [];
      const rows = text.split("\n");
      return [
        {
          range: {
            start: { line: 0, character: 0 },
            end: { line: rows.length - 1, character: rows.at(-1).length },
          },
          newText: result,
        },
      ];
    }
    if (method === "textDocument/documentSymbol") return outline(uri);
    const { position } = params;
    if (method === "textDocument/references") {
      const { base, target, tokens } = uses(uri, position);
      return tokens
        .filter(
          (t) =>
            params.context?.includeDeclaration !== false ||
            tokenPlace(t) !== tokenPlace(target),
        )
        .map((t) => ({ uri: toUri(base + t.file), range: spanOf(t) }));
    }
    if (method === "textDocument/prepareRename") {
      uses(uri, position);
      const { from, to, word } = wordAt(text, position);
      return { range: range(position.line, from, to), placeholder: word };
    }
    if (method === "textDocument/rename")
      return renamed(uri, position, params.newName);
    const at = wordAt(text, position),
      line = position.line + 1;
    if (method === "textDocument/completion") return complete(uri, line, at);
    const found = lookup(uri, line, at);
    if (method === "textDocument/hover")
      return found
        ? {
            contents: {
              kind: "markdown",
              value: "```yavr\n" + found.text + "\n```",
            },
            range: range(position.line, at.from, at.to),
          }
        : null;
    if (!found?.loc) return null;
    const { file, line: row, column } = found.loc;
    // Modules that come with YAVR have no file to open.
    if (checked.get(uri).program.units.get(file)?.library) return null;
    return {
      uri: toUri(place(uri).base + file),
      range: range(row - 1, column - 1, column - 1),
    };
  }
  const requests = new Set(
    "initialize shutdown textDocument/formatting textDocument/documentSymbol textDocument/completion textDocument/hover textDocument/definition textDocument/references textDocument/prepareRename textDocument/rename".split(
      " ",
    ),
  );
  function notified(method, params) {
    const uri = params?.textDocument?.uri;
    if (method === "textDocument/didOpen")
      open.set(uri, params.textDocument.text);
    else if (method === "textDocument/didChange")
      open.set(uri, params.contentChanges.at(-1).text);
    else if (method === "textDocument/didClose") {
      open.delete(uri);
      checked.delete(uri);
      publish(uri, new Map());
      reported.delete(uri);
      return;
    } else return;
    // Other open files may import this one.
    check(uri);
    for (const other of open.keys()) if (other !== uri) check(other);
  }
  for (;;) {
    let size;
    for (;;) {
      const header = host.readLine();
      if (header === undefined) return 1;
      const line = header.replace(/\r$/, "");
      if (line === "") break;
      size = /^content-length:\s*(\d+)$/i.exec(line)?.[1] ?? size;
    }
    if (size === undefined) return 1;
    const body = host.readExact(Number(size));
    if (body === null) return 1;
    let message;
    try {
      message = JSON.parse(body);
    } catch {
      send({ id: null, error: { code: -32700, message: "Invalid JSON" } });
      continue;
    }
    const { id, method, params } = message;
    if (method === "exit") return stopping ? 0 : 1;
    if (method === undefined) continue;
    try {
      if (id === undefined) notified(method, params);
      else if (requests.has(method))
        send({ id, result: answer(method, params) });
      else
        send({
          id,
          error: { code: -32601, message: "Unknown method " + method },
        });
    } catch (e) {
      if (!e.refused) host.warn(`yavr lsp: ${e.message}\n`);
      if (id !== undefined)
        send({
          id,
          error: { code: e.refused ? -32803 : -32603, message: e.message },
        });
    }
  }
}
