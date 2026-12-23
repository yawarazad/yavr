import { builtinRecords } from "./standard.mjs?v=alpha20";
import { library } from "./library.mjs?v=alpha20";
import { showType } from "./types.mjs?v=alpha20";
// One project loader is shared by the browser, the CLI and the C backend.
// Only the host decides where files come from. Imports are sibling identifiers.
const fixed = new Set(["print", "Some", "None", "Ok", "Err", "range", "main"]);
// Copy a name or field access, keeping its position.
const structuredCopy = (n) =>
  n.base ? { ...n, base: structuredCopy(n.base) } : { ...n };
export function link(project, parse) {
  const options = typeof project === "string" ? { source: project } : project;
  const { source, file = "main.yavr", modules = {}, unlimited } = options;
  const open =
    options.resolve ??
    ((name) => (Object.hasOwn(modules, name) ? modules[name] : undefined));
  const loaded = new Map(),
    stack = [];
  let size = 0;
  function load(filename, source, edge) {
    const parent = edge?.owner;
    function problem(message) {
      parent.fail(message, edge.loc, "E107");
    }
    if (stack.includes(filename))
      problem("Circular import: " + [...stack, filename].join(" → "));
    if (loaded.has(filename)) return loaded.get(filename);
    const most = unlimited ? 1000 : 32;
    if (loaded.size >= most)
      problem(`A project can contain up to ${most} files`);
    size += source.length;
    if (size > (unlimited ? 10000000 : 250000) && parent)
      problem(
        `Project limit is ${unlimited ? "10,000,000" : "250,000"} characters`,
      );
    const unit = parse(source, filename);
    unit.file = filename;
    if (edge && unit.functions.has("main"))
      unit.fail(
        "Imported files can contain declarations and tests only. Move executable statements to the entry file.",
        unit.functions.get("main").loc,
        "E107",
      );
    loaded.set(filename, unit);
    stack.push(filename);
    const symbols = new Map();
    for (const name of [
      ...unit.functions.keys(),
      ...unit.enums.keys(),
      ...unit.records.keys(),
    ]) {
      const key =
        !edge && (!unit.imports.length || name === "main")
          ? name
          : (edge
              ? filename.slice(0, -5).replace(/^packages\//, "")
              : "$entry") +
            "::" +
            name;
      const kind = unit.enums.has(name)
        ? "enum"
        : unit.records.has(name)
          ? "record"
          : "fn";
      symbols.set(name, { key, kind, record: unit.records.get(name) });
    }
    unit.symbols = symbols;
    for (const entry of unit.imports) {
      const { module, names, loc } = entry;
      const found = locate(module, unit, loc);
      entry.file = found.name;
      const other = load(found.name, found.source, { owner: unit, loc });
      if (found.library) other.library = true;
      for (const { name, alias, loc } of names) {
        if (!other.exports.has(name))
          unit.fail(
            other.file +
              " does not export " +
              name +
              ". Add pub before its declaration to share it.",
            loc,
            "E107",
          );
        if (symbols.has(alias) || fixed.has(alias))
          unit.fail(
            "The name " +
              alias +
              " is already in use. Import it with a different name using as.",
            loc,
            "E107",
          );
        symbols.set(alias, other.symbols.get(name));
      }
    }
    stack.pop();
    return unit;
  }
  // Look beside the importing file, then among the project's packages. A
  // package called dates starts at packages/dates/dates.yavr.
  const opened = new Map();
  function locate(module, unit, loc) {
    const folder = unit.file.startsWith("packages/")
      ? unit.file.slice(0, unit.file.lastIndexOf("/") + 1)
      : "";
    const names = [
      folder + module + ".yavr",
      `packages/${module}/${module}.yavr`,
    ];
    const found = [];
    for (const name of new Set(names)) {
      let source;
      try {
        if (!opened.has(name)) opened.set(name, open(name));
        source = opened.get(name);
      } catch (err) {
        unit.fail("Cannot open " + name + ". " + err.message, loc, "E107");
      }
      if (typeof source === "string") found.push({ name, source });
    }
    if (found.length > 1)
      unit.fail(
        `${module} is both a file and a package. Rename ${names[0]}.`,
        loc,
        "E107",
      );
    if (!found.length && library.has(module))
      return {
        name: module + ".yavr",
        source: library.get(module),
        library: true,
      };
    if (!found.length)
      unit.fail(
        "Missing module " +
          names[0] +
          ". Put it beside the entry file or add a package with yavr add.",
        loc,
        "E107",
      );
    return found[0];
  }
  const root = load(file, source);
  const functions = new Map(),
    enums = new Map(),
    records = new Map(),
    tests = new Map(),
    scopes = new Map();
  // Resolve only declarations, type references, tags and calls. Variable
  // names, strings and comments never undergo textual substitution.
  for (const unit of loaded.values()) {
    const { symbols } = unit;
    scopes.set(unit.file, symbols);
    const resolve = (name, kind) =>
      symbols.get(name)?.kind === kind ? symbols.get(name).key : name;
    const type = (t) =>
      t?.replace(/[A-Za-z_]\w*/g, (s, offset) => {
        if (["Map", "Fn"].includes(s) && t[offset + s.length] === "<") return s;
        const symbol = symbols.get(s);
        return symbol?.kind === "enum" || symbol?.kind === "record"
          ? symbol.key
          : s;
      });
    const tag = (s) =>
      s.replace(/^([A-Za-z_]\w*)\./, (_, name) => resolve(name, "enum") + ".");
    function walk(n) {
      if (!n) return;
      // Only the declaration in scope distinguishes Color.Red from item.price.
      if (
        n.field &&
        n.base.name &&
        !n.base.args &&
        symbols.get(n.base.name)?.kind === "enum"
      ) {
        n.tag = n.base.name + "." + n.field;
        delete n.base;
        delete n.field;
      } else if (n.payload)
        unit.fail(
          "Unknown method " +
            n.field +
            ". Lists have get, set, append and slice. Maps have get, set and remove. Text has slice.",
          n.loc,
          "E101",
        );
      n.payload?.forEach(walk);
      if (n.lambda) {
        functions.usesLambda = true;
        for (const p of n.params) p.type = type(p.type);
        body(n.body);
      }
      if (n.name && !n.args && symbols.get(n.name)?.kind === "fn")
        n.fnref = symbols.get(n.name).key;
      if (n.record) {
        if (
          !builtinRecords.has(n.record) &&
          symbols.get(n.record)?.kind !== "record"
        )
          unit.fail("Unknown record " + n.record, n.loc, "E102");
        if (n.from) {
          const names = builtinRecords.get(n.record)?.map(([name]) => name) ?? [
            ...symbols.get(n.record).record.byName.keys(),
          ];
          const changed = new Set(n.fields.map((f) => f.name));
          for (const name of names)
            if (!changed.has(name))
              n.fields.push({
                name,
                loc: n.from.loc,
                copied: true,
                x: {
                  base: structuredCopy(n.from),
                  field: name,
                  loc: n.from.loc,
                  copied: true,
                },
              });
          // Nothing else is left to copy when every field is given.
          walk(n.from);
        }
        n.record = resolve(n.record, "record");
        for (const field of n.fields) walk(field.x);
      }
      if (n.args) {
        if (
          builtinRecords.has(n.name) ||
          symbols.get(n.name)?.kind === "record"
        )
          unit.fail(
            "Supply every field of " + n.name + " by name",
            n.loc,
            "E102",
          );
        if (n.name === "main" && unit !== root)
          unit.fail(
            "An imported module cannot call the entry file",
            n.loc,
            "E107",
          );
        if (n.name) n.name = resolve(n.name, "fn");
        n.args.forEach(walk);
      }
      if (n.tag) n.tag = tag(n.tag);
      if (n.list) n.list.forEach(walk);
      for (const { key, item } of n.entries ?? []) {
        walk(key);
        walk(item);
      }
      for (const k of [
        "a",
        "b",
        "get",
        "set",
        "index",
        "fallback",
        "item",
        "base",
        "propagate",
      ])
        if (n[k]) walk(n[k]);
    }
    function body(statements) {
      for (const s of statements) {
        if (s.type) s.type = type(s.type);
        walk(s.x);
        for (const k of ["body", "yes", "no"]) if (s[k]) body(s[k]);
        for (const arm of s.arms || []) {
          arm.tag = tag(arm.tag);
          body(arm.body);
        }
      }
    }
    for (const [name, fn] of unit.functions) {
      for (const parameter of fn.typeParameters ?? []) {
        const symbol = symbols.get(parameter);
        if (symbol && symbol.kind !== "fn")
          unit.fail(
            "Type parameter " + parameter + " conflicts with a type in scope",
            fn.loc,
            "E101",
          );
      }
      fn.params.forEach((p) => (p.type = type(p.type)));
      fn.result = type(fn.result);
      body(fn.body);
      functions.set(symbols.get(name).key, fn);
    }
    for (const [name, values] of unit.enums) {
      const linked = values.map(tag);
      linked.payloads = new Map(
        [...values.payloads].map(([key, types]) => [
          tag(key),
          types.map(({ type: t, loc }) => ({ type: type(t), loc })),
        ]),
      );
      linked.loc = unit.enumLocations.get(name);
      values.linked = linked;
      enums.set(symbols.get(name).key, linked);
    }
    for (const [name, record] of unit.records) {
      for (const field of record.fields) field.type = type(field.type);
      records.set(symbols.get(name).key, record);
    }
    for (const [title, statements] of unit.tests) {
      const label = unit === root ? title : unit.file + " / " + title;
      if (tests.has(label))
        unit.fail("Duplicate test " + label, statements[0]?.loc, "E101");
      if (tests.size >= 200)
        unit.fail("Project limit of 200 tests", statements[0]?.loc, "E107");
      body(statements);
      tests.set(label, statements);
    }
  }
  const entry = (name) =>
    root.symbols.get(name)?.kind === "fn"
      ? root.symbols.get(name).key
      : undefined;
  return {
    functions,
    enums,
    records,
    tests,
    scopes,
    units: loaded,
    entry,
    fail: root.fail,
    options,
  };
}

// Export source-facing names and locations, never the AST or program values.
export function describeProject(units) {
  const typeName = (t) =>
    showType(t).replaceAll("$entry::", "").replaceAll("::", ".");
  const position = ({ line, column }) => ({ line, column });
  const files = [...units.values()].map((unit) => ({
    file: unit.file,
    imports: unit.imports.map(({ file, loc, names }) => ({
      file,
      ...position(loc),
      names: names.map(({ name, alias }) => ({ name, alias })),
    })),
    functions: [...unit.functions].map(([name, fn]) => ({
      name,
      ...(fn.typeParameters ? { typeParameters: fn.typeParameters } : {}),
      ...position(fn.loc),
      public: unit.exports.has(name),
      script: Boolean(fn.script),
      parameters: fn.params.map((p) => ({
        name: p.name,
        type: typeName(p.type),
      })),
      result: typeName(fn.result),
      consoleAllowed: fn.consoleWrite,
      ...(fn.foreign
        ? { library: fn.foreign.library, symbol: fn.foreign.symbol }
        : {}),
      ...(fn.usesC ? { usesC: true } : {}),
    })),
    enums: [...unit.enums].map(([name, tags]) => ({
      name,
      ...position(unit.enumLocations.get(name)),
      public: unit.exports.has(name),
      cases: tags.map((t) => t.slice(name.length + 1)),
      ...(tags.payloads.size
        ? {
            payloads: tags.linked.map((t) =>
              (tags.linked.payloads.get(t) ?? []).map((p) => typeName(p.type)),
            ),
          }
        : {}),
    })),
    records: [...unit.records].map(([name, record]) => ({
      name,
      ...position(record.loc),
      public: unit.exports.has(name),
      ...(record.closes
        ? { library: record.closes.library, closes: record.closes.symbol }
        : {}),
      fields: record.fields.map((field) => ({
        name: field.name,
        type: typeName(field.type),
        ...position(field.loc),
      })),
    })),
    tests: [...unit.testLocations].map(([name, loc]) => ({
      name,
      ...position(loc),
    })),
  }));
  return { schema: 1, entry: files[0].file, files };
}

export function formatProject(info) {
  const result = [];
  for (const {
    file,
    imports,
    functions,
    enums,
    records,
    tests,
  } of info.files) {
    result.push(file);
    for (const item of imports)
      result.push(
        "  from " +
          item.file.slice(item.file.lastIndexOf("/") + 1, -5) +
          " import " +
          item.names
            .map(({ name, alias }) =>
              alias === name ? name : name + " as " + alias,
            )
            .join(", "),
      );
    for (const e of enums)
      result.push(
        "  " +
          (e.public ? "pub " : "") +
          "enum " +
          e.name +
          " { " +
          e.cases
            .map((c, i) =>
              e.payloads?.[i].length
                ? c + "(" + e.payloads[i].join(", ") + ")"
                : c,
            )
            .join(", ") +
          " }",
      );
    for (const r of records) {
      if (r.closes) {
        result.push(
          `  ${r.public ? "pub " : ""}type ${r.name} closes ${r.closes} from ${r.library}`,
        );
        continue;
      }
      const fields = r.fields.map((f) => f.name + ": " + f.type).join(", ");
      result.push(
        "  " +
          (r.public ? "pub " : "") +
          "record " +
          r.name +
          " { " +
          fields +
          " }",
      );
    }
    for (const f of functions) {
      const args = f.parameters.map((p) => p.name + ": " + p.type).join(", ");
      result.push(
        f.script
          ? "  top-level script"
          : "  " +
              (f.public ? "pub " : "") +
              "fn " +
              f.name +
              (f.typeParameters
                ? "<" + f.typeParameters.join(", ") + ">"
                : "") +
              "(" +
              args +
              ") -> " +
              f.result +
              (f.library ? " from " + f.library : ""),
      );
    }
    for (const t of tests) result.push("  test " + JSON.stringify(t.name));
  }
  return result.join("\n") + "\n";
}
