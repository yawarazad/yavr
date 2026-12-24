import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { format } from "./docs/format.mjs";
import { execute } from "./docs/yavr.mjs";
import { languageServer } from "./lsp.mjs";

const cli = process.env.YAVR_CLI
  ? [process.env.YAVR_CLI]
  : [process.execPath, "yavr"];
const programs = execFileSync("git", ["ls-files", "*.yavr"], {
  encoding: "utf8",
})
  .trim()
  .split("\n")
  // A sketch of syntax that does not exist yet, and deliberate mistakes.
  .filter(
    (file) => file !== "spec/read.yavr" && !file.startsWith("conformance/"),
  );
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), "yavr editor é-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("formatting twice changes nothing more", () => {
  assert.ok(programs.length > 50);
  for (const file of programs) {
    const once = format(readFileSync(file, "utf8"), file);
    assert.equal(format(once, file), once, file);
  }
});
test("programs with careless spacing come back to the standard layout", () => {
  let seed = 19;
  const pick = (n) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % n;
  };
  const token =
    /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\d+(?:\.\d+)?(?:(?:[eE][+-]?\d+)?f\b)?|\w+|->|=>|[=!<>+*/%-]=|#.*|\/\/.*|[^\s]/g;
  for (const file of programs) {
    const neat = format(readFileSync(file, "utf8"), file);
    for (let round = 0; round < 6; round++) {
      const wide = 1 + pick(7);
      const messy = neat
        .split("\n")
        .map((line) => {
          const depth = /^ */.exec(line)[0].length / 4;
          let out = " ".repeat(depth * wide),
            prev = "";
          for (const [s] of line.matchAll(token)) {
            // Words need a space between them. print ( and print( differ.
            const joined = /\w$/.test(prev) && /^\w/.test(s);
            const kept = prev === "print" && s === "(";
            if (kept) out += line.includes("print (") ? " " : "";
            else out += " ".repeat(pick(3) + (joined ? 1 : 0));
            if (prev === "") out = out.trimEnd() && out;
            out += s;
            prev = s;
          }
          return prev
            ? " ".repeat(depth * wide) + out.trimStart()
            : " ".repeat(pick(4));
        })
        .join(pick(2) ? "\r\n" : "\n");
      assert.equal(format(messy, file), neat, file);
    }
  }
});
for (const [name, before, after] of [
  [
    "spacing",
    'fn  f( a:Int,b : List< Int > )->Map<Text,List<Int>>={"a" :b , "b":[ -a,a -1 ]}\nprint   f(1,[2]) .get( "a" )# done',
    'fn f(a: Int, b: List<Int>) -> Map<Text, List<Int>> = {"a": b, "b": [-a, a - 1]}\nprint f(1, [2]).get("a")  # done\n',
  ],
  [
    "blocks and comments",
    "\n\nx=3\nif x>2 and not(x==5) :\n # inside\n  print x\n\n\n\n # still inside\nelse :\n\tprint 0\n# outside\nprint (x+1)*2",
    "x = 3\nif x > 2 and not (x == 5):\n    # inside\n    print x\n\n    # still inside\nelse:\n    print 0\n# outside\nprint (x + 1) * 2\n",
  ],
  [
    "braces and long values",
    "enum E{A(Int),B}\nfn g(e:E)->Int{\nmatch e{\nE.A(n)=>{return n},\nE.B=>{\nreturn -1}\n}\n}\nprint g(\nE.A(1+\n2)\n)\n",
    "enum E { A(Int), B }\nfn g(e: E) -> Int {\n    match e {\n        E.A(n) => { return n },\n        E.B => {\n            return -1 }\n    }\n}\nprint g(\n    E.A(1 +\n        2)\n)\n",
  ],
  [
    "generics, functions and errors",
    'fn id<T>(x:T)->T=x\nfn r(s:Text)->Result<Int,Text>{\nlet v:Option<Int>=parse_int(s)\nwhile 1<2{break}\nreturn Ok(id(k(s)?)+1)}\nfn k(s:Text)->Result<Int,Text>=Ok(len(s))\nprint r("a"),sort_by([1],fn(x)=-x)',
    'fn id<T>(x: T) -> T = x\nfn r(s: Text) -> Result<Int, Text> {\n    let v: Option<Int> = parse_int(s)\n    while 1 < 2 { break }\n    return Ok(id(k(s)?) + 1) }\nfn k(s: Text) -> Result<Int, Text> = Ok(len(s))\nprint r("a"), sort_by([1], fn(x) = -x)\n',
  ],
])
  test("layout: " + name, () => {
    const result = format(before);
    assert.equal(result, after);
    assert.equal(format(result), result);
    assert.equal(execute(result), execute(before));
  });

test("yavr format rewrites, checks and refuses", (t) => {
  const dir = folder(t);
  const say = (args, input = "") => {
    const r = spawnSync(cli[0], [...cli.slice(1), "format", ...args], {
      encoding: "utf8",
      input,
    });
    return [r.status, r.stdout, r.stderr];
  };
  const [a, b, c] = ["a", "b", "c"].map((n) => join(dir, n + ".yavr"));
  writeFileSync(a, "x=1\nprint x\n");
  writeFileSync(b, "print 2\n");
  writeFileSync(c, "print (\n");
  assert.deepEqual(say(["--check", a, b]), [1, a + " needs formatting\n", ""]);
  assert.equal(readFileSync(a, "utf8"), "x=1\nprint x\n");
  assert.deepEqual(say([a, b]), [0, `Formatted ${a}\n`, ""]);
  assert.equal(readFileSync(a, "utf8"), "x = 1\nprint x\n");
  assert.deepEqual(say(["--check", a, b]), [0, "", ""]);
  const [status, , problem] = say([c]);
  assert.equal(status, 2);
  assert.ok(problem.startsWith(c + ":"));
  assert.equal(readFileSync(c, "utf8"), "print (\n");
  assert.deepEqual(say(["-"], 'print   "é"'), [0, 'print "é"\n', ""]);
  assert.equal(say(["--other", a])[0], 2);
});

// Talk to the language server the way an editor does.
function editor(t) {
  const child = spawn(cli[0], [...cli.slice(1), "lsp"]);
  t.after(() => child.kill());
  const waiting = new Map(),
    problems = new Map();
  let data = Buffer.alloc(0),
    id = 0,
    errors = "";
  child.stderr.on("data", (s) => (errors += s));
  child.stdout.on("data", (chunk) => {
    data = Buffer.concat([data, chunk]);
    for (;;) {
      const head = data.indexOf("\r\n\r\n");
      if (head < 0) return;
      const size = Number(
        /Content-Length: (\d+)/.exec(data.subarray(0, head))[1],
      );
      if (data.length < head + 4 + size) return;
      const m = JSON.parse(data.subarray(head + 4, head + 4 + size));
      data = data.subarray(head + 4 + size);
      if (m.method) problems.set(m.params.uri, m.params.diagnostics);
      else waiting.get(m.id)(m);
    }
  });
  const send = (message, split) => {
    const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }));
    const all = Buffer.concat([
      Buffer.from(`Content-Length: ${body.length}\r\n\r\n`),
      body,
    ]);
    if (!split) return child.stdin.write(all);
    child.stdin.write(all.subarray(0, split));
    setTimeout(() => child.stdin.write(all.subarray(split)), 20);
  };
  const ask = (method, params, split) =>
    new Promise((done) => {
      waiting.set(++id, done);
      send({ id, method, params }, split);
    });
  return {
    child,
    problems,
    errors: () => errors,
    ask: async (...given) => (await ask(...given)).result,
    raw: ask,
    tell: (method, params) => send({ method, params }),
    exited: new Promise((done) => child.on("exit", done)),
  };
}
const main = `from shapes import Shape, area, Size
# é🍵 comes before the names
sizes = {"small": Size(wide: 2, tall: 3)}
fn total(shapes: List<Shape>):
    sum = 0
    for shape in shapes:
        sum += area(shape)
    return sum
first = Size(wide: 4, tall: 5)
label = "é🍵"; print label
`.replace("; ", "\n");
const shapes = `pub record Size { wide: Int, tall: Int }
pub enum Shape { Box(Size), Dot }
pub fn area(shape: Shape) -> Int:
    match shape {
        Shape.Box(size) => { return size.wide * size.tall },
        Shape.Dot => { return 0 }
    }
`;
test("an editor sees errors, types, definitions and completions", async (t) => {
  const dir = folder(t);
  const uri = (name) =>
    "file://" + join(dir, name).split("/").map(encodeURIComponent).join("/");
  writeFileSync(join(dir, "shapes.yavr"), shapes);
  const e = editor(t);
  const { capabilities } = await e.ask("initialize", { capabilities: {} }, 9);
  assert.equal(capabilities.hoverProvider, true);
  e.tell("initialized", {});
  const open = (name, text) =>
    e.tell("textDocument/didOpen", {
      textDocument: { uri: uri(name), text, version: 1 },
    });
  const change = (name, text) =>
    e.tell("textDocument/didChange", {
      textDocument: { uri: uri(name) },
      contentChanges: [{ text }],
    });
  const at = (name, text, word, offset = 0) => {
    const index = text.indexOf(word) + offset;
    assert.ok(index >= offset, word);
    const rows = text.slice(0, index).split("\n");
    return {
      textDocument: { uri: uri(name) },
      position: { line: rows.length - 1, character: rows.at(-1).length },
    };
  };
  const hover = async (...given) =>
    (await e.ask("textDocument/hover", at(...given)))?.contents.value.split(
      "\n",
    )[1];
  const labels = async (...given) =>
    (await e.ask("textDocument/completion", at(...given))).map((i) => i.label);

  open("main.yavr", main);
  assert.equal(
    await hover("main.yavr", main, "area(shape)"),
    "fn area(shape: Shape) -> Int",
  );
  assert.deepEqual(
    e.problems.get(uri("main.yavr")).map((d) => [d.severity, d.code]),
    [
      [2, "W001"],
      [2, "W001"],
    ],
  );
  assert.equal(
    await hover("main.yavr", main, "total("),
    "fn total(shapes: List<Shape>) -> Int",
  );
  assert.equal(await hover("main.yavr", main, "sum +="), "sum: Int");
  assert.equal(await hover("main.yavr", main, "shape in"), "shape: Shape");
  assert.equal(
    await hover("main.yavr", main, "sizes ="),
    "sizes: Map<Text,Size>",
  );
  assert.equal(
    await hover("main.yavr", main, "Size"),
    "record Size { wide: Int, tall: Int }",
  );
  assert.equal(await hover("main.yavr", main, "é🍵 comes"), undefined);

  const target = await e.ask(
    "textDocument/definition",
    at("main.yavr", main, "area(shape)", 2),
  );
  assert.equal(target.uri, uri("shapes.yavr"));
  assert.equal(target.range.start.line, 2);

  // The last working version answers while a line is unfinished.
  const typing = main + "print first.\n";
  change("main.yavr", typing);
  assert.deepEqual(await labels("main.yavr", typing, "print first.", 12), [
    "wide",
    "tall",
  ]);
  assert.equal(e.problems.get(uri("main.yavr"))[0].severity, 1);
  const listed = main + "print sizes.\nprint Shape.\n";
  change("main.yavr", listed);
  assert.deepEqual(await labels("main.yavr", listed, "print sizes.", 12), [
    "get",
    "set",
    "remove",
  ]);
  assert.deepEqual(await labels("main.yavr", listed, "print Shape.", 12), [
    "Box",
    "Dot",
  ]);
  const names = await labels("main.yavr", listed, "print label", 6);
  for (const name of ["first", "area", "Size", "http_get", "while"])
    assert.ok(names.includes(name), name);
  assert.ok(!names.includes("shapes"), "a parameter of another function");

  // Lines above have moved, and the function no longer parses.
  const moved =
    "\n\n\n" + main.replace("        sum +=", "        sha\n        sum +=");
  change("main.yavr", moved);
  const inner = await labels("main.yavr", moved, "        sha\n", 11);
  assert.ok(inner.includes("shapes") && inner.includes("shape"));
  assert.ok(!inner.includes("first"));

  // Unsaved changes in one file reach the files that import it.
  change("main.yavr", main);
  open("shapes.yavr", shapes.replace("pub fn area", "fn area"));
  await e.ask("textDocument/documentSymbol", {
    textDocument: { uri: uri("main.yavr") },
  });
  const [wrong] = e.problems.get(uri("main.yavr"));
  assert.equal(wrong.code, "E107");
  assert.match(wrong.message, /does not export area/);
  assert.deepEqual(wrong.range, {
    start: { line: 0, character: 26 },
    end: { line: 0, character: 30 },
  });
  // A mistake in an imported file is marked there.
  change("shapes.yavr", shapes.replace("size.tall", "size.deep"));
  const symbols = await e.ask("textDocument/documentSymbol", {
    textDocument: { uri: uri("main.yavr") },
  });
  assert.deepEqual(
    symbols.map((s) => s.name),
    ["total"],
  );
  assert.equal(
    e.problems.get(uri("main.yavr")).filter((d) => d.severity === 1).length,
    0,
  );
  const marked = e.problems.get(uri("shapes.yavr"));
  assert.equal(marked.length, 1);
  assert.match(marked[0].message, /Unknown field deep/);
  assert.equal(marked[0].range.start.line, 4);
  change("shapes.yavr", shapes);

  const messy = 'print   "é🍵"\nprint 1';
  change("main.yavr", messy);
  const [edit] = await e.ask("textDocument/formatting", {
    textDocument: { uri: uri("main.yavr") },
  });
  assert.equal(edit.newText, 'print "é🍵"\nprint 1\n');
  assert.deepEqual(edit.range.end, { line: 1, character: 7 });
  assert.deepEqual(e.problems.get(uri("shapes.yavr")), []);
  e.tell("textDocument/didClose", { textDocument: { uri: uri("main.yavr") } });
  assert.equal((await e.raw("no/such", {})).error.code, -32601);
  assert.equal(await e.ask("shutdown"), null);
  e.tell("exit");
  assert.equal(await e.exited, 0);
  assert.equal(e.errors(), "");
});
test("files inside a package resolve from the project root", async (t) => {
  const dir = folder(t);
  mkdirSync(join(dir, "packages/table"), { recursive: true });
  const e = editor(t);
  await e.ask("initialize", {});
  const uri = "file://" + encodeURI(join(dir, "packages/table/table.yavr"));
  e.tell("textDocument/didOpen", {
    textDocument: { uri, text: "from cells import one\n" },
  });
  const other = uri.replace("table.yavr", "cells.yavr");
  e.tell("textDocument/didOpen", {
    textDocument: { uri: other, text: "pub fn one() = 1\n" },
  });
  await e.ask("textDocument/documentSymbol", { textDocument: { uri } });
  assert.deepEqual(e.problems.get(uri), []);
  e.child.stdin.end();
  assert.equal(await e.exited, 1);
});

test("Windows addresses lead to the files beside them", () => {
  const page = "file:///c%3A/my%20tea/main.yavr";
  const input = [
    ["textDocument/didOpen", { text: "from tea import cups\nprint cups()\n" }],
    ["textDocument/definition", {}, { line: 1, character: 7 }],
    ["exit", {}],
  ].map(([method, document, position], id) =>
    JSON.stringify({
      ...(position && { id }),
      method,
      params: { textDocument: { uri: page, ...document }, position },
    }),
  );
  const lines = input.flatMap((m) => [`Content-Length: ${m.length}\r`, "\r"]);
  let sent = "";
  const read = (path) =>
    path === "c:/my tea/tea.yavr" ? "pub fn cups() = 2\n" : undefined;
  languageServer(
    {
      windows: true,
      write: (text) => (sent += text),
      readLine: () => lines.shift(),
      readExact: () => input.shift(),
      read,
      readText: read,
    },
    "test",
  );
  assert.doesNotMatch(sent, /E107/);
  assert.match(sent, /"uri":"file:\/\/\/c%3A\/my%20tea\/tea\.yavr"/);
});
