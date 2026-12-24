import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appPage } from "./app-page.mjs";
import { emitC } from "./compiler.mjs";
import { prepareApp } from "./docs/app.mjs";
import { execute } from "./docs/yavr.mjs";

const cli = process.env.YAVR_CLI
  ? [process.env.YAVR_CLI]
  : [process.execPath, "yavr"];
const run = (...args) => {
  const r = spawnSync(cli[0], [...cli.slice(1), ...args], { encoding: "utf8" });
  return [r.status, r.stdout, r.stderr];
};
const tasks = readFileSync("examples/apps/tasks.yavr", "utf8");
const small = `from ui import View, Event
pub fn start(saved: Text) -> Int = 0
pub fn view(count: Int) -> View = View.Button(str(count), "more")
pub fn update(count: Int, event: Event) -> Int = count + 1
`;
const event = (name, value = "") => ({
  record: "ui::Event",
  values: [name, value],
});

test("the rules of the task app run in a terminal", () => {
  assert.equal(execute(tasks, "test").match(/^PASS/gm).length, 3);
});
test("an app keeps its state between calls", () => {
  const { program, saves } = prepareApp({ source: tasks, file: "tasks.yavr" });
  assert.equal(saves, true);
  let state = program.apply("start", ["[ ] a\n"]);
  for (const e of [
    event("draft", "b"),
    event("add"),
    event("finish 0", "true"),
  ])
    state = program.apply("update", [state, e]);
  assert.equal(program.apply("save", [state]), "[x] a\n[ ] b\n");
  assert.equal(program.apply("view", [state]).tag, "ui::View.Column");
  // A fault leaves the earlier state usable.
  const { program: counter } = prepareApp({
    source: small.replace("count + 1", "10 / count"),
    file: "a.yavr",
  });
  assert.throws(() => counter.apply("update", [0n, event("x")]), {
    code: /^R/,
    line: 4,
  });
  assert.equal(String(counter.apply("update", [5n, event("x")])), "2");
});
for (const [name, source, message, line] of [
  [
    "no start",
    small.replace("start", "begin"),
    /needs a function called start/,
    1,
  ],
  ["no update", small.replace(/pub fn update.*\n/, ""), /called update/, 1],
  [
    "a wrong start",
    small.replace("saved: Text", "saved: Int"),
    /Write it as start\(saved: Text\) -> Int/,
    2,
  ],
  [
    "a wrong view",
    small.replace(
      '-> View = View.Button(str(count), "more")',
      "-> Int = count",
    ),
    /Write it as view\(state: Int\) -> View/,
    3,
  ],
  [
    "a wrong save",
    small + "pub fn save(count: Int) -> Int = count\n",
    /Write it as save\(state: Int\) -> Text/,
    5,
  ],
])
  test("the message names what is missing: " + name, () => {
    assert.throws(() => prepareApp({ source, file: "a.yavr" }), {
      code: "E109",
      message,
      line,
    });
  });
test("a project's own ui module comes first and is not an app library", () => {
  const modules = { "ui.yavr": "pub fn View2() -> Int = 7\n" };
  assert.equal(
    execute({ source: "from ui import View2\nprint View2()\n", modules }),
    "7\n",
  );
});
test("programs that use the ui library compile to C", () => {
  assert.match(
    emitC({
      source: small + 'print update(start(""), Event(name: "", value: ""))\n',
      file: "a.yavr",
    }),
    /int main/,
  );
});
test("a page holds the program as data and allows no connections", () => {
  const source =
    small + 'test "</script><script>alert(1)</script>":\n    assert 1 == 1\n';
  const page = appPage({ source, file: "a.yavr" });
  assert.equal(page.match(/<\/script>/g).length, 3);
  assert.match(page, /default-src 'none'/);
  const data = /id="program">(.*?)<\/script>/s.exec(page)[1];
  assert.equal(JSON.parse(data).source, source);
  assert.doesNotMatch(page, /(?:src|href)="(?!data:)/);
});
test("a browser that is too old gets a message, not an empty page", () => {
  const page = appPage({ source: small, file: "a.yavr" });
  const first = /<script>\n(.*?)<\/script>/s.exec(page)[1];
  // Only words from 2009. An old browser must be able to read this part.
  assert.doesNotMatch(first, /=>|\?\.|\?\?|`|\b(?:let|const)\b/);
  const shown = (hasOwn, window) => {
    const parts = { problem: { hidden: true }, app: {} };
    const document = { getElementById: (id) => parts[id] };
    new Function("Object", "document", "window", first)(
      { hasOwn },
      document,
      window,
    );
    return parts.problem.hidden ? "" : parts.problem.textContent;
  };
  assert.equal(shown(Object.hasOwn, {}), "");
  assert.match(shown(undefined, {}), /needs a newer browser/);
  assert.match(shown(undefined, { yavrAndroid: {} }), /Android System WebView/);
});
test("an app can say its language and has its own icon", () => {
  const speaks = (line) => appPage({ source: small + line, file: "a.yavr" });
  assert.match(speaks(""), /^<!doctype html>\n<html>/);
  assert.match(
    speaks('pub fn language() -> Text = "pt-BR"\n'),
    /^<!doctype html>\n<html lang="pt-BR">/,
  );
  // A private function of that name is the program's own business.
  assert.match(speaks("fn language() -> Int = 1\n"), /\n<html>/);
  for (const bad of ['Text = ""', 'Text = "en\\" x="', "Int = 1"])
    assert.throws(() => speaks(`pub fn language() -> ${bad}\n`), {
      code: "E109",
      line: 5,
    });
  assert.match(
    speaks(""),
    /<link rel="icon" href="data:image\/svg\+xml,[^"<> ]+">/,
  );
});
test("yavr builds an app, replaces its own and no other file", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "yavr app é-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "packages/names"), { recursive: true });
  const file = join(dir, "a.yavr"),
    out = join(dir, "a.html");
  writeFileSync(join(dir, "words.yavr"), 'pub fn word() -> Text = "more"\n');
  writeFileSync(
    file,
    small
      .replace('"more"', "word()")
      .replace("Event\n", "Event\nfrom words import word\n"),
  );
  assert.deepEqual(run("build", file, "--target", "app", "-o", out), [
    0,
    `Built ${out}\n`,
    "",
  ]);
  const first = readFileSync(out, "utf8");
  assert.match(first, /words\.yavr/);
  assert.equal(run("build", file, "--target", "app", "-o", out)[0], 0);
  assert.equal(readFileSync(out, "utf8"), first);
  writeFileSync(out, "<p>mine");
  const [status, , problem] = run("build", file, "--target", "app", "-o", out);
  assert.equal(status, 2);
  assert.match(problem, /already exists and is not a YAVR app/);
  assert.equal(readFileSync(out, "utf8"), "<p>mine");
  writeFileSync(file, 'print "hello"\n');
  assert.match(
    run("build", file, "--target", "app", "-o", join(dir, "b.html"))[2],
    /E109 An app needs a function called start/,
  );
});
test(
  "a desktop app builds, installs and is removed without its saved data",
  {
    skip: process.platform !== "linux",
  },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'yavr "desk" $é %-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "a.yavr"),
      app = join(dir, "my-app");
    writeFileSync(file, small);
    assert.deepEqual(run("build", file, "--target", "desktop", "-o", app), [
      0,
      `Built ${app}\n`,
      "",
    ]);
    const env = { PATH: process.env.PATH, HOME: dir };
    const start = (...args) => {
      const r = spawnSync(app, args, { encoding: "utf8", env });
      return [r.status, r.stdout + r.stderr];
    };
    // Without a display it explains itself and creates nothing.
    assert.equal(start()[0], 1);
    assert.equal(existsSync(join(dir, ".local")), false);
    assert.equal(start("--other")[0], 2);
    assert.match(start("--install")[1], /^Installed My-app\./);
    const home = join(dir, ".local/share/yavr-apps/my_app");
    const entry = readFileSync(
      join(dir, ".local/share/applications/yavr.app.my_app.desktop"),
      "utf8",
    );
    const exec = /^Exec="(.*)"$/m.exec(entry)[1];
    // Undo the two layers of quoting that the format defines.
    assert.equal(
      exec
        .replace(/\\\\/g, "\\")
        .replace(/\\(["`$\\])/g, "$1")
        .replaceAll("%%", "%"),
      join(home, "app"),
    );
    assert.equal(
      readFileSync(join(home, "app")).equals(readFileSync(app)),
      true,
    );
    writeFileSync(join(home, "saved.txt"), "7");
    assert.match(start("--uninstall")[1], /still in .*saved\.txt/);
    assert.equal(readFileSync(join(home, "saved.txt"), "utf8"), "7");
    assert.equal(existsSync(join(home, "app")), false);
    assert.match(start("--uninstall")[1], /not installed/);
  },
);
test("the rules of every example app pass", () => {
  for (const [folder, name] of [
    ["apps", "bounce"],
    ["portable", "lamps"],
    ["portable", "bill"],
  ]) {
    const at = `examples/${folder}/`;
    const project = {
      source: readFileSync(at + name + ".yavr", "utf8"),
      file: name + ".yavr",
      resolve: (file) =>
        existsSync(at + file) ? readFileSync(at + file, "utf8") : undefined,
      unlimited: true,
    };
    assert.match(execute(project, "test"), /^PASS/);
    prepareApp(project);
  }
});
