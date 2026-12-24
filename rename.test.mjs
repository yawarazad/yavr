import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { prepare } from "./docs/yavr.mjs";
import { emitC } from "./compiler.mjs";
import { connect, table } from "./docs/names.mjs";

const cli = process.env.YAVR_CLI
  ? [process.env.YAVR_CLI]
  : [process.execPath, "yavr"];
const programs = execFileSync("git", ["ls-files", "*.yavr"], {
  encoding: "utf8",
})
  .trim()
  .split("\n")
  .filter(
    (file) => file !== "spec/read.yavr" && !file.startsWith("conformance/"),
  )
  .map((path) => {
    const packaged = /^(.*\/)(packages\/[^/]+\/[^/]+)$/.exec(path);
    const cut = path.lastIndexOf("/") + 1;
    return packaged
      ? { base: packaged[1], file: packaged[2] }
      : { base: path.slice(0, cut), file: path.slice(cut) };
  });
const load = ({ base, file }, texts = new Map()) => {
  const resolve = (name) =>
    texts.get(name) ??
    (existsSync(base + name) ? readFileSync(base + name, "utf8") : undefined);
  return { source: resolve(file), file, resolve, unlimited: true };
};

test("every name in every program has a known declaration", () => {
  const words = new Set(
    "and break continue else enum false fn for from if import in let match not or print pub record return test true var while with assert extern None Some Ok Err _ as input out closes Int32 Pointer uses ConsoleWrite type List Map Option Result".split(
      " ",
    ),
  );
  const methods = ["get", "set", "append", "slice", "remove"];
  let count = 0;
  for (const program of programs) {
    const checked = prepare(load(program));
    const names = connect(checked);
    for (const { tokens } of checked.units.values())
      tokens.forEach((token, i) => {
        if (!/^[A-Za-z_]/.test(token.s)) return;
        const before = tokens[i - 1]?.s;
        if (names.has(token)) {
          assert.notEqual(names.get(token), undefined, token.s);
          count++;
        } else
          assert.ok(
            words.has(token.s) ||
              ["from", "closes"].includes(before) ||
              (before === "." && methods.includes(token.s)),
            `${program.file}:${token.line} ${token.s}`,
          );
      });
  }
  assert.ok(count > 4000);
});
test("renaming anything keeps the compiled program", () => {
  let seed = 20;
  const pick = (n) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % n;
  };
  let compared = 0;
  for (const program of programs) {
    const before = prepare(load(program));
    const names = connect(before);
    const all = [...new Set(names.values())].filter(
      (t) =>
        t && t.s !== "_" && t.s !== "main" && !before.units.get(t.file).library,
    );
    for (let round = 0; round < 4 && all.length; round++) {
      const target = all[pick(all.length)];
      const at = before.units.get(target.file).tokens.indexOf(target);
      const fn = before.units.get(target.file).functions.get(target.s);
      if (
        fn?.foreign &&
        before.units.get(target.file).tokens[at - 1].s === "fn"
      )
        continue;
      const fresh = "qz" + "x".repeat(target.s.length) + "_";
      const texts = new Map();
      for (const [token, declaration] of [...names].reverse()) {
        if (declaration !== target) continue;
        if (!texts.has(token.file))
          texts.set(
            token.file,
            readFileSync(program.base + token.file, "utf8").split("\n"),
          );
      }
      for (const [file, rows] of texts) {
        const marks = [...names]
          .filter(([t, d]) => d === target && t.file === file)
          .map(([t]) => t)
          .sort((a, b) => b.column - a.column);
        for (const { line, column, s } of marks)
          rows[line - 1] =
            rows[line - 1].slice(0, column - 1) +
            fresh +
            rows[line - 1].slice(column - 1 + s.length);
        texts.set(file, rows.join("\n"));
      }
      const label = `${program.base}${program.file} ${target.s} line ${target.line}`;
      const project = load(program, texts);
      assert.deepEqual(table(prepare(project)), table(before), label);
      if (!before.functions.has("main")) continue;
      // Only names in printed records and errors may differ. Compare the C
      // after giving the renamed thing its old name back.
      const plain = (project) =>
        emitC(project)
          .replaceAll(fresh, target.s)
          .replace(/\b\d+\b|"[^"\n]*"/g, "");
      assert.equal(plain(project), plain(load(program)), label);
      compared++;
    }
  }
  assert.ok(compared > 100, String(compared));
});

// Ask the language server once and return what it answered.
function server(dir, open, requests) {
  const uri = (name) =>
    "file://" + join(dir, name).split("/").map(encodeURIComponent).join("/");
  const messages = [
    { id: 0, method: "initialize", params: {} },
    ...Object.entries(open).map(([name, text]) => ({
      method: "textDocument/didOpen",
      params: { textDocument: { uri: uri(name), text } },
    })),
    ...requests.map(([method, name, text, word, more], i) => {
      const index = text.indexOf(word);
      assert.ok(index >= 0, word);
      const rows = text.slice(0, index).split("\n");
      return {
        id: i + 1,
        method: "textDocument/" + method,
        params: {
          textDocument: { uri: uri(name) },
          position: { line: rows.length - 1, character: rows.at(-1).length },
          ...more,
        },
      };
    }),
    { id: 999, method: "shutdown" },
    { method: "exit" },
  ];
  const input = messages
    .map((m) => JSON.stringify({ jsonrpc: "2.0", ...m }))
    .map((s) => `Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`)
    .join("");
  const r = spawnSync(cli[0], [...cli.slice(1), "lsp"], { input });
  assert.equal(r.stderr.toString(), "");
  const replies = [];
  let data = r.stdout;
  while (data.length) {
    const head = data.indexOf("\r\n\r\n");
    const size = Number(/\d+/.exec(data.subarray(0, head))[0]);
    replies.push(JSON.parse(data.subarray(head + 4, head + 4 + size)));
    data = data.subarray(head + 4 + size);
  }
  return {
    answers: requests.map((_, i) => {
      const { result, error } = replies.find((m) => m.id === i + 1);
      return error ? error.message : result;
    }),
    shown: replies
      .filter((m) => m.method === "window/showMessage")
      .map((m) => m.params.message),
    apply(answer, texts) {
      const out = { ...texts };
      for (const [file, edits] of Object.entries(answer.changes)) {
        const name = Object.keys(texts).find((n) => uri(n) === file);
        const rows = texts[name].split("\n");
        for (const { range, newText } of edits.toSorted(
          (a, b) => b.range.start.character - a.range.start.character,
        )) {
          const { line, character } = range.start;
          rows[line] =
            rows[line].slice(0, character) +
            newText +
            rows[line].slice(range.end.character);
        }
        out[name] = rows.join("\n");
      }
      return out;
    },
  };
}
function project(t, files) {
  const dir = mkdtempSync(join(tmpdir(), "yavr rename é-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}
const files = {
  "shapes.yavr": `pub record Size { wide: Int, tall: Int }
pub enum Shape { Box(Size), Dot }
pub fn area(size: Size) -> Int = size.wide * size.tall
`,
  "main.yavr": `from shapes import Size, Shape, area
# area and wide stay in comments
wide = 3
box = Size(wide: wide, tall: 2); print "é🍵 wide", box.wide
print area(box)
fn show(shape: Shape):
    match shape {
        Shape.Box(size) => { print size.wide, area(size) },
        Shape.Dot => { print "wide" }
    }
show(Shape.Box(box))
`.replace("; ", "\n"),
  "other.yavr":
    "from shapes import area as surface, Size\nprint surface(Size(wide: 1, tall: 1))\n",
};
test("a name changes in every file that uses it and nowhere else", (t) => {
  const dir = project(t, files);
  const main = files["main.yavr"],
    shapes = files["shapes.yavr"],
    other = files["other.yavr"];
  const open = { "main.yavr": main };
  const rename = (name, text, word, newName) => [
    "rename",
    name,
    text,
    word,
    { newName },
  ];
  const { answers, apply } = server(dir, open, [
    rename("main.yavr", main, "area(box)", "surface_of"),
    rename("main.yavr", main, "wide = 3", "x"),
    rename("main.yavr", main, "wide\nprint", "breadth"),
    rename("main.yavr", main, "Box(size)", "Rect"),
    ["references", "main.yavr", main, "Shape,", {}],
  ]);
  const [fn, variable, field, kind, references] = answers;
  const one = apply(fn, files);
  assert.equal(one["shapes.yavr"], shapes.replace("area", "surface_of"));
  assert.equal(
    one["main.yavr"],
    main
      .replace("Shape, area", "Shape, surface_of")
      .replace("area(box)", "surface_of(box)")
      .replace("area(size)", "surface_of(size)"),
  );
  assert.equal(one["other.yavr"], other.replace("area", "surface_of"));
  const two = apply(variable, files);
  assert.equal(
    two["main.yavr"],
    main.replace("wide = 3", "x = 3").replace("wide: wide", "wide: x"),
  );
  assert.equal(two["shapes.yavr"], shapes);
  const three = apply(field, files);
  assert.equal(three["shapes.yavr"], shapes.replaceAll("wide", "breadth"));
  assert.equal(three["other.yavr"], other.replace("wide", "breadth"));
  assert.equal(
    three["main.yavr"],
    main
      .replace("wide: wide", "breadth: wide")
      .replace("box.wide", "box.breadth")
      .replace("size.wide", "size.breadth"),
  );
  const four = apply(kind, files);
  assert.equal(four["shapes.yavr"], shapes.replace("Box", "Rect"));
  assert.equal(four["main.yavr"], main.replaceAll("Box", "Rect"));
  assert.equal(references.length, 6);
  for (const modules of [one, two, three, four])
    for (const file of ["main.yavr", "other.yavr"])
      prepare({ source: modules[file], file, modules });
});
test("an unsafe name is refused with the reason", (t) => {
  const main = `from tools import double
extern "libc.so.6":
    fn abs(n: Int32) -> Int32
input times = 2
total = double(times)
fn id<T>(value: T) -> T = value
print total, id(abs(-1)), len("a")
for item in [1]:
    print item
`;
  const all = {
    "main.yavr": main,
    "tools.yavr": "pub fn double(n: Int) -> Int = n * 2\n",
    "user.yavr": "from tools import double\ntwice = double(2)\nprint twice\n",
    "notes.yavr": "this is not a program about double\n",
  };
  const dir = project(t, all);
  const rename = (word, newName) => [
    "rename",
    "main.yavr",
    main,
    word,
    { newName },
  ];
  const ask = (...requests) => server(dir, { "main.yavr": main }, requests);
  const { answers, shown, apply } = ask(
    rename("total =", "item"),
    rename("total =", "times"),
    rename("total =", "len"),
    rename("total =", "if"),
    rename("total =", "two words"),
    rename("double", "twice"),
    rename("len(", "size"),
    rename("abs(n", "absolute"),
    rename("times =", "how_often"),
    rename("T>", "Item"),
    ["prepareRename", "main.yavr", main, "print", {}],
    ["prepareRename", "main.yavr", main, "item in", {}],
  );
  assert.match(answers[0], /^item does not work here.*Duplicate name item/);
  assert.match(answers[1], /^times does not work here/);
  if (typeof answers[2] !== "string")
    assert.equal(
      apply(answers[2], all)["main.yavr"],
      main.replace("total =", "len =").replace("print total", "print len"),
    );
  assert.match(answers[3], /^if does not work here/);
  assert.match(answers[4], /^Use letters/);
  assert.match(answers[5], /^twice does not work here. user\.yavr/);
  assert.equal(answers[6], "len is built in");
  assert.match(answers[7], /name in the C library/);
  assert.equal(
    apply(answers[8], all)["main.yavr"],
    main.replaceAll("times", "how_often"),
  );
  assert.deepEqual(shown, ["The option --times is now --how-often"]);
  assert.match(
    apply(answers[9], all)["main.yavr"],
    /fn id<Item>\(value: Item\) -> Item = value/,
  );
  assert.equal(typeof answers[10], "string");
  assert.equal(answers[11].placeholder, "item");
  // A broken file that may use the name stops the change.
  writeFileSync(join(dir, "user.yavr"), all["user.yavr"] + "print (\n");
  const [broken] = ask(rename("double", "twofold")).answers;
  assert.match(broken, /^Fix the mistakes in user\.yavr first/);
  // An unsaved mistake in this file does too.
  const [here] = server(dir, { "main.yavr": main + "print (\n" }, [
    rename("double", "twofold"),
  ]).answers;
  assert.match(here, /^Fix the mistake in main\.yavr first/);
});
