// Set YAVR_CLI to test another build, such as .build/yavr.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cli = process.env.YAVR_CLI
  ? [resolve(process.env.YAVR_CLI)]
  : [process.execPath, resolve("yavr")];
const noGit = spawnSync("git", ["--version"]).status !== 0 && "Needs git";
function world(t) {
  const root = mkdtempSync(join(tmpdir(), "yavr-packages-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = join(root, "app");
  mkdirSync(app);
  const write = (files) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(join(root, name, ".."), { recursive: true });
      writeFileSync(join(root, name), text);
    }
  };
  const run = (args, { cwd = app, status = 0, env = {} } = {}) => {
    const r = spawnSync(cli[0], [...cli.slice(1), ...args], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, ...env },
      timeout: 30000,
    });
    assert.equal(r.status, status, r.stdout + r.stderr);
    return r.stdout + r.stderr;
  };
  const git = (repo, ...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.com",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "tag.gpgsign=false",
        ...args,
      ],
      {
        cwd: join(root, repo),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    ).trim();
  const commit = (repo, files, tag) => {
    write(
      Object.fromEntries(
        Object.entries(files).map(([k, v]) => [repo + "/" + k, v]),
      ),
    );
    if (!existsSync(join(root, repo, ".git"))) git(repo, "init", "-q");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "x");
    if (tag) git(repo, "tag", "-f", tag);
    return git(repo, "rev-parse", "HEAD");
  };
  const lock = () =>
    JSON.parse(readFileSync(join(app, "yavr.lock"), "utf8")).packages;
  return {
    root,
    app,
    write,
    run,
    git,
    commit,
    lock,
    url: (repo) => "file://" + join(root, repo),
  };
}
const one = 'pub fn value() = "one"\ntest "v":\n    assert value() == "one"\n';

test("a folder package is copied, checked on every run and restored", (t) => {
  const w = world(t);
  w.write({
    "greet/greet.yavr": one,
    "greet/notes.txt": "not copied",
    "greet/LICENSE": "free",
    "app/main.yavr": "from greet import value\nprint value()\n",
  });
  assert.match(
    w.run(["check", "main.yavr"], { status: 2 }),
    /E107 Missing module greet\.yavr.*yavr add/,
  );
  assert.match(w.run(["add", "../greet/"]), /^Added greet · \.\.\/greet\n/);
  assert.deepEqual(readdirSync(join(w.app, "packages/greet")).sort(), [
    "LICENSE",
    "greet.yavr",
  ]);
  assert.equal(w.run(["main.yavr"]), "one\n");
  assert.equal(
    w.run(["test", "main.yavr"]),
    "PASS packages/greet/greet.yavr / v\n",
  );
  // The lock holds from any working folder.
  assert.equal(w.run(["app/main.yavr"], { cwd: w.root }), "one\n");

  w.write({ "app/packages/greet/greet.yavr": 'pub fn value() = "mine"\n' });
  assert.match(
    w.run(["main.yavr"], { status: 2 }),
    /main\.yavr:1:1 E107 .*changed after it was added/,
  );
  for (const command of [["install"], ["add", "../greet"], ["remove", "greet"]])
    assert.match(
      w.run(command, { status: 2 }),
      /E108 packages\/greet\/greet\.yavr has changes/,
    );
  assert.match(
    readFileSync(join(w.app, "packages/greet/greet.yavr"), "utf8"),
    /mine/,
  );

  rmSync(join(w.app, "packages/greet/greet.yavr"));
  assert.match(w.run(["main.yavr"], { status: 2 }), /Run yavr install/);
  assert.equal(w.run(["install"]), "Restored greet · ../greet\n");
  assert.equal(w.run(["install"]), "Ready greet · ../greet\n");

  // A changed source needs a decision.
  w.write({ "greet/greet.yavr": one.replaceAll("one", "two") });
  assert.equal(w.run(["main.yavr"]), "one\n");
  rmSync(join(w.app, "packages"), { recursive: true });
  assert.match(w.run(["install"], { status: 2 }), /does not match yavr\.lock/);
  assert.ok(!existsSync(join(w.app, "packages")));
  w.run(["add", "../greet"]);
  assert.equal(w.run(["main.yavr"]), "two\n");
  assert.equal(w.run(["remove", "greet"]), "Removed greet\n");
  assert.deepEqual(readdirSync(w.app).sort(), ["main.yavr", "yavr.lock"]);
  assert.deepEqual(w.lock(), {});
});

test(
  "a git package keeps its exact commit, even offline or after a tag moves",
  { skip: noGit },
  (t) => {
    const w = world(t);
    w.write({ "app/main.yavr": "from greet import value\nprint value()\n" });
    mkdirSync(join(w.root, "yavr-greet"));
    symlinkSync("/etc/passwd", join(w.root, "yavr-greet/secret.yavr"));
    const first = w.commit(
      "yavr-greet",
      { "greet.yavr": one, "deep/x.yavr": "print 1\n" },
      "v1",
    );
    const url = w.url("yavr-greet");
    assert.match(
      w.run(["add", url, "v1"]),
      new RegExp("Added greet · .* v1 · " + first.slice(0, 12)),
    );
    assert.equal(w.lock().greet.commit, first);
    assert.deepEqual(readdirSync(join(w.app, "packages/greet")), [
      "greet.yavr",
    ]);

    const second = w.commit(
      "yavr-greet",
      { "greet.yavr": one.replaceAll("one", "two") },
      "v1",
    );
    rmSync(join(w.app, "packages"), { recursive: true });
    // Variables from a git hook must not redirect the command.
    w.git("yavr-greet", "config", "uploadpack.allowAnySHA1InWant", "true");
    assert.match(
      w.run(["install"], { env: { GIT_DIR: join(w.root, "yavr-greet/.git") } }),
      /^Restored greet/,
    );
    assert.equal(w.run(["main.yavr"]), "one\n");
    assert.equal(w.git("yavr-greet", "rev-parse", "HEAD"), second);
    assert.equal(w.git("yavr-greet", "status", "--short"), "");

    renameSync(join(w.root, "yavr-greet"), join(w.root, "away"));
    assert.equal(w.run(["main.yavr"]), "one\n");
    assert.match(w.run(["install"]), /^Ready greet/);
    assert.match(w.run(["add", url], { status: 2 }), /Cannot fetch/);
    renameSync(join(w.root, "away"), join(w.root, "yavr-greet"));
    w.run(["add", url]);
    assert.equal(w.lock().greet.commit, second);
    assert.equal(w.lock().greet.ref, undefined);
    assert.equal(w.run(["main.yavr"]), "two\n");
  },
);

test(
  "packages bring what they need and disagreements are reported",
  { skip: noGit },
  (t) => {
    const w = world(t);
    const old = w.commit("base", { "base.yavr": one }, "v1");
    mkdirSync(join(w.root, "middle"));
    w.run(["add", w.url("base"), "v1"], { cwd: join(w.root, "middle") });
    w.commit("middle", {
      "middle.yavr": 'from base import value\npub fn both() = value() + "!"\n',
    });
    w.commit("base", { "base.yavr": one.replaceAll("one", "two") }, "v2");
    w.write({ "app/main.yavr": "from middle import both\nprint both()\n" });

    assert.match(
      w.run(["add", w.url("middle")]),
      /Added middle .*\nNeeds base .* v1/,
    );
    assert.equal(w.run(["main.yavr"]), "one!\n");
    assert.deepEqual(w.lock().middle.needs, { base: old });
    assert.equal(w.lock().base.commit, old);
    assert.match(
      w.run(["remove", "base"], { status: 2 }),
      /base is needed by middle/,
    );

    const before = readFileSync(join(w.app, "yavr.lock"), "utf8");
    w.run(["add", w.url("base"), "v1"]);
    assert.equal(w.lock().base.direct, true);
    assert.equal(
      w.run(["remove", "base"]),
      "base stays because another package needs it\n",
    );
    assert.equal(readFileSync(join(w.app, "yavr.lock"), "utf8"), before);
    assert.match(
      w.run(["add", w.url("base"), "v2"], { status: 2 }),
      /middle needs base .* Use one version/,
    );
    assert.equal(readFileSync(join(w.app, "yavr.lock"), "utf8"), before);

    // Updating a package may update what only it needs.
    w.run(["add", w.url("base"), "v2"], { cwd: join(w.root, "middle") });
    w.commit("middle", {}, "v2");
    w.run(["add", w.url("middle"), "v2"]);
    assert.notEqual(w.lock().base.commit, old);
    assert.equal(w.run(["main.yavr"]), "two!\n");
    w.git("middle", "tag", "v1", "HEAD~1");
    w.run(["remove", "middle"]);
    assert.ok(!existsSync(join(w.app, "packages")));
    w.run(["add", w.url("base"), "v2"]);
    assert.match(
      w.run(["add", w.url("middle"), "v1"], { status: 2 }),
      /middle needs base .* Use one version/,
    );
    assert.deepEqual(Object.keys(w.lock()), ["base"]);

    // Somebody else cannot fetch a folder on this computer.
    w.write({ "local/local.yavr": one });
    mkdirSync(join(w.root, "bad"));
    w.run(["add", "../local"], { cwd: join(w.root, "bad") });
    w.commit("bad", { "bad.yavr": one });
    assert.match(
      w.run(["add", w.url("bad")], { status: 2 }),
      /needs local from the folder/,
    );
    // Folder packages may need other folders, relative to themselves.
    w.write({
      "far/deep/bad2/bad2.yavr":
        "from local import value\npub fn v() = value()\n",
    });
    w.run(["add", "../../../local"], { cwd: join(w.root, "far/deep/bad2") });
    w.run(["add", "../far/deep/bad2"]);
    assert.equal(w.lock().local.source, "../local");
  },
);

test("files with the same names in different packages stay apart", (t) => {
  const w = world(t);
  for (const name of ["left", "right"])
    w.write({
      [`${name}/${name}.yavr`]: `from util import P, make\npub fn ${name}() -> P = make("${name}")\npub fn show_${name}(p: P) = p.text\n`,
      [`${name}/util.yavr`]: `pub record P { text: Text }\npub fn make(s: Text) = P(text: s + " util")\n`,
    });
  w.write({
    "app/util.yavr": "pub fn make(n: Int) = n + 1\n",
    "app/main.yavr":
      "from left import left, show_left\nfrom right import right, show_right\nfrom util import make\nprint left(), right(), show_left(left()), show_right(right()), make(1)\n",
  });
  w.run(["add", "../left"]);
  w.run(["add", "../right"]);
  const out = w.run(["main.yavr"]);
  assert.equal(
    out,
    "P(text: left util) P(text: right util) left util right util 2\n",
  );
  w.run(["build", "main.yavr", "-o", "program"]);
  assert.equal(execFileSync(join(w.app, "program"), { encoding: "utf8" }), out);
  w.write({
    "app/main.yavr":
      "from left import left\nfrom right import show_right\nprint show_right(left())\n",
  });
  assert.match(w.run(["check", "main.yavr"], { status: 2 }), /E102/);
  const info = JSON.parse(
    w.run(["inspect", "main.yavr", "--json"], { status: 2 }) || "{}",
  );
  assert.equal(info.code, "E102");
  w.write({ "app/main.yavr": "from left import left\nprint 1\n" });
  const files = JSON.parse(w.run(["inspect", "main.yavr", "--json"])).files;
  assert.equal(files[0].imports[0].file, "packages/left/left.yavr");
  assert.equal(files[1].imports[0].file, "packages/left/util.yavr");
  w.write({ "app/left.yavr": "pub fn left() = 1\n" });
  assert.match(
    w.run(["check", "main.yavr"], { status: 2 }),
    /both a file and a package/,
  );
});

test("a refused package leaves the project as it was", (t) => {
  const w = world(t);
  w.write({
    "app/main.yavr": "print 1\n",
    "wrong/other.yavr": one,
    "broken/broken.yavr": 'pub fn f() -> Int = "x"\n',
    "script/script.yavr": "print missing\n",
    "bytes/bytes.yavr": Buffer.from([0x70, 0xff]),
    "taken/taken.yavr": one,
    "app/packages/taken/taken.yavr": "# mine\n",
    "9lives/9lives.yavr": one,
  });
  const refuse = (args, message) =>
    assert.match(w.run(args, { status: 2 }), message, args.join(" "));
  refuse(["add", "../wrong"], /has no wrong\.yavr/);
  refuse(
    ["add", "../broken"],
    /broken does not pass its checks\. broken\.yavr:1/,
  );
  refuse(["add", "../script"], /does not pass its checks/);
  refuse(["add", "../bytes"], /UTF-8/);
  refuse(["add", "../taken"], /already exists/);
  refuse(["add", "../9lives"], /A package name starts with a letter/);
  refuse(["add", "../nowhere"], /Cannot open the folder/);
  refuse(["add", "../taken", "v1"], /A folder has no versions/);
  refuse(["add", "ssh://-oProxyCommand=x/greet"], /Use a git address/);
  refuse(["add", "https://user:secret@example.com/greet"], /Use a git address/);
  refuse(["add", "https://example.com/greet", "a..b c"], /Use a tag/);
  refuse(
    ["add", "https://example.com/greet", "--upload-pack=x"],
    /yavr add FOLDER/,
  );
  refuse(["install"], /No yavr\.lock/);
  refuse(["remove", "greet"], /No package called greet/);
  assert.ok(!existsSync(join(w.app, "yavr.lock")));
  assert.equal(
    readFileSync(join(w.app, "packages/taken/taken.yavr"), "utf8"),
    "# mine\n",
  );
  for (const [text, message] of [
    ["{", /not valid JSON/],
    ['{"version":2,"packages":{}}', /newer version/],
    ['{"version":1,"packages":{"../x":{}}}', /damaged entry/],
    [
      JSON.stringify({
        version: 1,
        packages: {
          a: {
            source: "../a",
            needs: {},
            files: { "a.yavr": "0".repeat(64), "../../x.yavr": "0".repeat(64) },
          },
        },
      }),
      /damaged entry for a/,
    ],
  ]) {
    w.write({ "app/yavr.lock": text });
    refuse(["install"], message);
  }
});

test("the two example projects use the current table package", (t) => {
  for (const project of ["stock", "scores"]) {
    const cwd = resolve("examples/packages", project);
    const copy = join(cwd, "packages/table/table.yavr");
    assert.equal(
      readFileSync(copy, "utf8"),
      readFileSync("examples/packages/table/table.yavr", "utf8"),
    );
    const w = world(t);
    assert.equal(w.run(["install"], { cwd }), "Ready table · ../table\n");
    assert.match(w.run(["test", "main.yavr"], { cwd }), /^(PASS .+\n){3}$/);
  }
});
