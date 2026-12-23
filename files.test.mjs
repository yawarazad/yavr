import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  lutimesSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execute, prepare } from "./docs/yavr.mjs";

const skip = process.platform === "win32" && "Folders need Linux";
const cli = [process.execPath, resolve("yavr")];
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), "yavr-files-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
// Run a program in the interpreter and natively, each in a prepared folder.
function both(t, file, runs, setup = () => {}, zone = "UTC") {
  const bin = join(folder(t), "program");
  const built = spawnSync(cli[0], [cli[1], "build", file, "-o", bin], {
    encoding: "utf8",
  });
  assert.equal(built.status, 0, built.stderr);
  const [a, b] = [[...cli, resolve(file)], [bin]].map(
    ([command, ...prefix]) => {
      const cwd = folder(t);
      setup(cwd);
      const out = runs.map((args) => {
        const r = spawnSync(command, [...prefix, ...args], {
          cwd,
          encoding: "utf8",
          env: { ...process.env, TZ: zone },
          timeout: 20000,
        });
        return [r.status, r.stdout];
      });
      return { out, cwd };
    },
  );
  assert.deepEqual(b.out, a.out);
  return { out: a.out, folders: [a.cwd, b.cwd] };
}
function script(t, source) {
  const file = join(folder(t), "main.yavr");
  writeFileSync(file, source);
  return file;
}

test(
  "folders are listed in order, with links and awkward names",
  { skip },
  (t) => {
    const file = script(
      t,
      `match list_folder(arg(0, ".")) {
    Ok(items) => { print items },
    Err(problem) => { print problem }
}
print file_info("link"), file_info("d///")
`,
    );
    const { out } = both(
      t,
      file,
      [[], ["d"], ["missing"], ["link"], ["bytes"], ["z"]],
      (cwd) => {
        writeFileSync(join(cwd, "z"), "12345");
        writeFileSync(join(cwd, "é 🌱\n"), "");
        writeFileSync(join(cwd, "Z"), "");
        mkdirSync(join(cwd, "d"));
        symlinkSync("d", join(cwd, "link"));
        symlinkSync("nowhere", join(cwd, "gone"));
        mkdirSync(join(cwd, "bytes"));
        writeFileSync(
          Buffer.concat([
            Buffer.from(join(cwd, "bytes/")),
            Buffer.from([0xff]),
          ]),
          "",
        );
        for (const name of ["z", "é 🌱\n", "Z", "d", "bytes"])
          utimesSync(join(cwd, name), 86400, 86400);
        for (const name of ["link", "gone"])
          lutimesSync(join(cwd, name), 86400, 86400);
      },
    );
    const plain = out.map(([, s]) => s);
    const info = (name, kind, size) =>
      `FileInfo(name: ${name}, kind: ${kind}, size: ${size}, modified: 86400)`;
    const end = `Ok(${info("link", "link", 0)}) Ok(${info("d", "folder", 0)})\n`;
    assert.equal(
      plain[0],
      `[${[info("Z", "file", 0), info("bytes", "folder", 0), info("d", "folder", 0), info("gone", "link", 0), info("link", "link", 0), info("z", "file", 5), info("é 🌱\n", "file", 0)].join(", ")}]\n${end}`,
    );
    assert.equal(plain[1], "[]\n" + end);
    assert.equal(plain[2], "Cannot open missing\n" + end);
    assert.equal(plain[3], "[]\n" + end);
    assert.equal(
      plain[4],
      "bytes contains a name that is not UTF-8 text\n" + end,
    );
    assert.equal(plain[5], "Cannot open z\n" + end);
  },
);

test(
  "moving never replaces a file and deleting keeps full folders",
  { skip },
  (t) => {
    const file = script(
      t,
      `fn say(r: Result<Unit, Text>) -> Text:
    match r {
        Ok(_) => { return "ok" },
        Err(problem) => { return problem }
    }
print say(move_file("a", "b")), say(move_file("a", "gone")), say(move_file("a", "no/a")), say(move_file("x", "y"))
print say(move_file("a", "c")), say(move_file("dir", "dir2")), say(make_folder("p/q/r")), say(make_folder("c/d"))
print say(delete_file("dir2")), say(delete_file("dir2/f")), say(delete_file("dir2")), say(delete_file("gone")), say(delete_file("p"))
`,
    );
    const { out, folders } = both(t, file, [[]], (cwd) => {
      writeFileSync(join(cwd, "a"), "A");
      writeFileSync(join(cwd, "b"), "B");
      mkdirSync(join(cwd, "dir"));
      writeFileSync(join(cwd, "dir/f"), "");
      symlinkSync("b", join(cwd, "gone"));
    });
    assert.equal(
      out[0][1],
      `b already exists gone already exists Cannot move a Cannot move x
ok ok ok Cannot make c/d
Cannot delete dir2 ok ok ok Cannot delete p
`,
    );
    for (const dir of folders) {
      assert.deepEqual(readdirSync(dir).sort(), ["b", "c", "p"]);
      assert.equal(readFileSync(join(dir, "b"), "utf8"), "B");
      assert.equal(readFileSync(join(dir, "c"), "utf8"), "A");
    }
  },
);

test("dates agree with a reference across the whole range", { skip }, (t) => {
  // Compare with the JavaScript calendar at spread-out and awkward times.
  const times = [
    -62135596800, 253402300799, -1, 0, 951782399, 951782400, 4107542399,
    4107542400, -2203891200,
  ];
  for (let i = 0; i < 400; i++)
    times.push(-62135596800 + Math.floor((i * 315537897599) / 400) + i * 7919);
  const file = script(
    t,
    `for line in lines():
    t = int(line)
    d = date_of(t)
    print format_time(t), weekday(t), time_of(d) == Some(t), parse_time(format_time(t)) == Some(t), d.year, d.month, d.day
`,
  );
  const bin = join(folder(t), "p");
  spawnSync(cli[0], [cli[1], "build", file, "-o", bin]);
  const expected = times
    .map((s) => {
      const d = new Date(s * 1000);
      const iso = d.toISOString();
      return `${iso.slice(0, 10)} ${iso.slice(11, 19)} ${d.getUTCDay() || 7} true true ${d.getUTCFullYear()} ${d.getUTCMonth() + 1} ${d.getUTCDate()}\n`;
    })
    .join("");
  for (const command of [[...cli, file], [bin]])
    assert.equal(
      spawnSync(command[0], command.slice(1), {
        input: times.join("\n"),
        encoding: "utf8",
      }).stdout,
      expected,
    );
});

test("parsing accepts whole dates only", { skip }, (t) => {
  const good = [
    "2024-02-29",
    "2000-02-29 23:59:59",
    "2026-12-23T14:05Z",
    "2026-12-23 14:05:06-03:30",
    "9999-12-31 23:59:59",
    "0001-01-01",
  ];
  const bad = [
    "",
    "2023-02-29",
    "1900-02-29",
    "2026-00-01",
    "2026-13-01",
    "2026-04-31",
    "0000-01-01",
    "2026-1-01",
    "2026-01-01 ",
    " 2026-01-01",
    "2026-01-01 1:00",
    "2026-01-01 24:00",
    "2026-01-01 10:60",
    "2026-01-01 10:00:60",
    "2026-01-01 10:00+24:00",
    "2026-01-01 10:00+0530",
    "2026-01-01Z",
    "2026-01-01x10:00",
    "２０２６-01-01",
    "0001-01-01 00:00+00:01",
    "9999-12-31 23:59:59-00:01",
    "2026-01-01\n",
  ];
  const list = (items) => items.map((s) => JSON.stringify(s)).join(", ");
  const file = script(
    t,
    `for s in [${list(good)}]:\n    print parse_time(s)\nfor s in [${list(bad)}]:\n    if parse_time(s) != None:\n        print "accepted", s\n`,
  );
  const { out } = both(t, file, [[]]);
  assert.equal(
    out[0][1],
    [1709164800, 951868799, 1798034700, 1798047306, 253402300799, -62135596800]
      .map((n) => `Some(${n})\n`)
      .join(""),
  );
});

test("the clock, time zones and waiting", { skip }, (t) => {
  const file = script(
    t,
    `before = now()
sleep(1)
sleep(0)
print now() - before >= 1, now() - before < 10
print local_offset(1700000000), local_offset(1720000000), local_offset(0)
print format_time(now()).slice(0, 2)
date = date_of(253402300800)
`,
  );
  const zones = {
    "America/New_York": "-18000 -14400 -18000",
    "Asia/Kolkata": "19800 19800 19800",
    UTC: "0 0 0",
  };
  for (const [zone, offsets] of Object.entries(zones)) {
    const { out } = both(t, file, [[]], () => {}, zone);
    assert.deepEqual(out[0], [3, `true true\n${offsets}\n20\n`], zone);
  }
});

test(
  "organise shows a plan, moves without replacing and leaves the rest",
  { skip },
  (t) => {
    const { out, folders } = both(
      t,
      "examples/programs/organise.yavr",
      [
        ["in"],
        ["in", "--by", "month"],
        ["in", "--move"],
        ["in", "--move"],
        ["in", "--by", "size"],
        ["nowhere"],
      ],
      (cwd) => {
        mkdirSync(join(cwd, "in/Pictures"), { recursive: true });
        for (const name of ["b.PNG", "a.txt", "tea.jpg", ".hidden", "README"]) {
          writeFileSync(join(cwd, "in", name), name);
          utimesSync(join(cwd, "in", name), 1798014906, 1798014906);
        }
        writeFileSync(join(cwd, "in/Pictures/tea.jpg"), "older");
      },
    );
    assert.deepEqual(
      out.map(([, s]) => s),
      [
        "a.txt -> Documents\nREADME -> Other\nb.PNG -> Pictures\ntea.jpg -> Pictures\nAdd --move to move them\n",
        "README -> 2026-12\na.txt -> 2026-12\nb.PNG -> 2026-12\ntea.jpg -> 2026-12\nAdd --move to move them\n",
        "in/Pictures/tea.jpg already exists\nMoved 3 of 4\n",
        "in/Pictures/tea.jpg already exists\nMoved 0 of 1\n",
        "Use --by type or --by month\n",
        "Cannot open nowhere\n",
      ],
    );
    for (const dir of folders) {
      assert.deepEqual(readdirSync(join(dir, "in")).sort(), [
        ".hidden",
        "Documents",
        "Other",
        "Pictures",
        "tea.jpg",
      ]);
      assert.equal(
        readFileSync(join(dir, "in/Pictures/tea.jpg"), "utf8"),
        "older",
      );
    }
  },
);

test("remind keeps local times and waits for what is due", { skip }, (t) => {
  const { out, folders } = both(
    t,
    "examples/programs/remind.yavr",
    [
      ["list"],
      ["add", "tomorrow", "x"],
      ["add", "2020-01-01 09:00", "Call Ada"],
      ["add", "2019-07-01 09:00", "Café\n2"],
      ["list"],
      ["wait"],
      ["list"],
    ],
    undefined,
    "Asia/Kolkata",
  );
  assert.deepEqual(
    out.map(([, s]) => s),
    [
      "No reminders\n",
      "Write the time like 2026-12-24 09:00\n",
      "Wed 2020-01-01 09:00  Call Ada (now)\n",
      "Mon 2019-07-01 09:00  Café 2 (now)\n",
      "Mon 2019-07-01 09:00  Café 2 (now)\nWed 2020-01-01 09:00  Call Ada (now)\n",
      "Café 2\nCall Ada\nNothing left\n",
      "No reminders\n",
    ],
  );
  for (const dir of folders)
    assert.equal(readFileSync(join(dir, "reminders.txt"), "utf8"), "");
});

test("remind notices a reminder added while it waits", { skip }, async (t) => {
  const cwd = folder(t),
    path = join(cwd, "reminders.txt");
  const line = (seconds, text) =>
    new Date(Date.now() + seconds * 1000)
      .toISOString()
      .slice(0, 19)
      .replace("T", " ") +
    "\t" +
    text +
    "\n";
  writeFileSync(path, line(3, "second"));
  const child = spawn(
    cli[0],
    [cli[1], resolve("examples/programs/remind.yavr"), "wait"],
    { cwd },
  );
  let output = "";
  child.stdout.on("data", (s) => (output += s));
  const done = new Promise((r) => child.on("close", r));
  await new Promise((r) => setTimeout(r, 1200));
  writeFileSync(path, line(-1, "first") + readFileSync(path, "utf8"));
  assert.equal(await done, 0);
  assert.equal(output, "first\nsecond\nNothing left\n");
});

test("the entry script owns the disk and the clock, and the browser says so", () => {
  for (const call of [
    "now()",
    'list_folder("x")',
    "local_offset(0)",
    'delete_file("x")',
  ])
    assert.throws(
      () => prepare(`fn f():\n    x = ${call}\n    return 1\nprint 1`),
      { code: "E105" },
    );
  assert.equal(
    execute(
      'fn f(t: Int) = format_time(t)\nprint f(0), list_folder("x"), now() > 0',
    ),
    "1970-01-01 00:00:00 Err(Files are unavailable here) true\n",
  );
  assert.throws(() => execute("sleep(1)"), { code: "R003" });
  assert.throws(() => execute("print weekday(253402300800)"), { code: "R003" });
  for (const p of ["organise", "remind"]) {
    const source = readFileSync(`examples/programs/${p}.yavr`, "utf8");
    assert.match(execute(source, "test"), /^(PASS .+\n){3}$/);
    assert.deepEqual(prepare(source).warnings, []);
  }
});
