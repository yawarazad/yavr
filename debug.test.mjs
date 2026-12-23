import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cli = process.env.YAVR_CLI
  ? [process.env.YAVR_CLI]
  : [process.execPath, "yavr"];
function folder(t, files) {
  const dir = mkdtempSync(join(tmpdir(), "yavr debug é-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    if (name.includes("/"))
      mkdirSync(join(dir, name.slice(0, name.lastIndexOf("/"))), {
        recursive: true,
      });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}
// A small editor. It keeps every event and waits for the ones it asks for.
function editor(t) {
  const child = spawn(cli[0], [...cli.slice(1), "dap"]);
  t.after(() => child.kill());
  const done = new Promise((r) => child.on("exit", r));
  const waiting = new Map(),
    events = [],
    wanted = [];
  let data = Buffer.alloc(0),
    seq = 1,
    output = "";
  child.stderr.on("data", (d) => assert.fail(String(d)));
  child.stdout.on("data", (chunk) => {
    data = Buffer.concat([data, chunk]);
    for (;;) {
      const head = data.indexOf("\r\n\r\n");
      if (head < 0) return;
      const size = Number(/: (\d+)/.exec(data.subarray(0, head))[1]);
      if (data.length < head + 4 + size) return;
      const m = JSON.parse(data.subarray(head + 4, head + 4 + size));
      data = data.subarray(head + 4 + size);
      if (m.type === "response") waiting.get(m.request_seq)(m);
      else if (m.event === "output") output += m.body.output;
      else {
        events.push(m);
        wanted.splice(0).forEach((look) => look());
      }
    }
  });
  const raw = (command, args) =>
    new Promise((r) => {
      waiting.set(seq, r);
      const body = JSON.stringify({
        seq: seq++,
        type: "request",
        command,
        arguments: args,
      });
      child.stdin.write(
        `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
      );
    });
  const ask = async (command, args) => {
    const m = await raw(command, args);
    assert.ok(m.success, m.message);
    return m.body;
  };
  const event = async (...names) => {
    for (;;) {
      const at = events.findIndex((m) => names.includes(m.event));
      if (at >= 0) return events.splice(at, 1)[0];
      await new Promise((r) => wanted.push(r));
    }
  };
  // Where it stopped, or "end".
  const stop = async () => {
    const m = await event("stopped", "terminated");
    if (m.event === "terminated") return "end";
    const { stackFrames } = await ask("stackTrace", { threadId: 1 });
    return {
      ...m.body,
      frames: stackFrames,
      at: stackFrames.map((f) => `${f.name}:${f.line}`).join(" "),
    };
  };
  const values = async (variablesReference) => {
    const { variables } = await ask("variables", { variablesReference });
    return variables;
  };
  const names = async (frame) => {
    const { scopes } = await ask("scopes", { frameId: frame.id });
    return (await values(scopes[0].variablesReference))
      .map((v) => `${v.name}=${v.value}`)
      .join(" ");
  };
  const start = async (program, { breakpoints = {}, ...more } = {}) => {
    await ask("initialize", { adapterID: "yavr" });
    await ask("launch", { program, ...more });
    await event("initialized");
    const placed = {};
    for (const [path, lines] of Object.entries(breakpoints))
      placed[path] = (
        await ask("setBreakpoints", {
          source: { path },
          breakpoints: lines.map((line) => ({ line })),
        })
      ).breakpoints;
    await ask("configurationDone");
    return placed;
  };
  const go = async (command) => {
    await ask(command, { threadId: 1 });
    return stop();
  };
  return {
    raw,
    ask,
    event,
    stop,
    values,
    names,
    start,
    go,
    done,
    child,
    output: () => output,
  };
}

const shop = `record Item {
    name: Text,
    price: Int
}

fn total(items: List<Item>) -> Int:
    var sum = 0
    for item in items:
        # Free things cost nothing.
        let price = item.price
        sum += price
    return sum

let items = [Item(name: "Tea", price: 3), Item(name: "Cup {}", price: 4)]
let sizes = {"a": 1}
print total(items), len(sizes)
let twice = fn(x) = x * 2
print twice(5)
`;

test("a program pauses, steps and shows its values", async (t) => {
  const dir = folder(t, { "shop.yavr": shop });
  const file = join(dir, "shop.yavr");
  const e = editor(t);
  const placed = await e.start(file, {
    breakpoints: { [file]: [9, 99], [join(dir, "other.yavr")]: [1] },
  });
  assert.deepEqual(placed[file], [
    { verified: true, line: 10 },
    { verified: false, message: "Nothing runs after this line" },
  ]);
  assert.equal(placed[join(dir, "other.yavr")][0].verified, false);
  let s = await e.stop();
  assert.equal(s.reason, "breakpoint");
  assert.equal(s.at, "total:10 main:16");
  assert.equal(s.frames[0].source.path, file);
  assert.equal(
    await e.names(s.frames[0]),
    'items=[Item(name: "Tea", price: 3), Item(name: "Cup {}", price: 4)] sum=0 item=Item(name: "Tea", price: 3)',
  );
  assert.match(await e.names(s.frames[1]), /^items=.* sizes=\{"a": 1\}$/);
  // Open a list, then a record in it.
  const [items] = await e.values(s.frames[0].id);
  const [, cup] = await e.values(items.variablesReference);
  assert.equal(cup.name, "[1]");
  assert.deepEqual(
    (await e.values(cup.variablesReference)).map((v) => [v.name, v.value]),
    [
      ["name", '"Cup {}"'],
      ["price", "4"],
    ],
  );
  const look = async (expression, frame = s.frames[0]) => {
    const m = await e.raw("evaluate", { expression, frameId: frame.id });
    return m.success ? m.body.result : m.message;
  };
  assert.equal(await look("items[1].price"), "4");
  assert.equal(await look('sizes["a"]', s.frames[1]), "1");
  assert.equal(await look("price"), "price has no value here");
  assert.equal(
    await look("1 + 1"),
    "Give a name, such as total or order.items[0]",
  );
  s = await e.go("next");
  assert.equal(s.at, "total:11 main:16");
  assert.match(await e.names(s.frames[0]), / price=3$/);
  s = await e.go("next");
  assert.equal(s.at, "total:8 main:16");
  assert.match(await e.names(s.frames[0]), / sum=3$/);
  s = await e.go("continue");
  assert.equal(s.at, "total:10 main:16");
  s = await e.go("stepOut");
  assert.equal(s.at, "main:17");
  assert.equal(e.output(), "7 1\n");
  s = await e.go("next");
  s = await e.go("stepIn");
  assert.equal(s.at, "fn:17 main:18");
  assert.equal(await e.names(s.frames[0]), "x=5");
  assert.equal(await e.go("continue"), "end");
  assert.equal(e.output(), "7 1\n10\n");
  assert.equal((await e.event("exited")).body.exitCode, 0);
  await e.ask("disconnect");
  assert.equal(await e.done, 0);
});

test("a problem pauses where it happens", async (t) => {
  const dir = folder(t, {
    "main.yavr": 'from parts import share\n\nprint "Hi"\nprint share(6, 0)\n',
    "parts.yavr":
      "pub fn share(total: Int, people: Int) -> Int:\n    return total / people\n",
  });
  const e = editor(t);
  await e.start(join(dir, "main.yavr"));
  const s = await e.stop();
  assert.equal(s.reason, "exception");
  assert.equal(s.text, "R001 Division by zero");
  assert.equal(s.at, "share:2 main:4");
  assert.equal(s.frames[0].source.path, join(dir, "parts.yavr"));
  assert.equal(await e.names(s.frames[0]), "total=6 people=0");
  assert.equal(await e.go("continue"), "end");
  assert.match(e.output(), /^Hi\nparts\.yavr:2:\d+ R001 Division by zero\n$/);
  assert.equal((await e.event("exited")).body.exitCode, 1);
});

test("tests pause at a failed assertion and then go on", async (t) => {
  const dir = folder(t, {
    "sum.yavr":
      'fn double(n: Int) -> Int = n + n\n\ntest "wrong":\n    let got = double(2)\n    assert got == 5\n\ntest "right":\n    assert double(3) == 6\n',
  });
  const e = editor(t);
  await e.start(join(dir, "sum.yavr"), { test: true });
  const s = await e.stop();
  assert.equal(s.text, "T001 Assertion failed");
  assert.equal(s.at, "wrong:5");
  assert.equal(await e.names(s.frames[0]), "got=4");
  assert.equal(await e.go("continue"), "end");
  assert.match(e.output(), /FAIL wrong · line 5.*\nPASS right\n$/);
});

test("a busy program answers, pauses and can be ended", async (t) => {
  const dir = folder(t, {
    "busy.yavr":
      "var n = 0\nwhile true:\n    n = (n + 1) % 1000\n    let odd = n % 2\n",
  });
  const file = join(dir, "busy.yavr");
  const e = editor(t);
  await e.start(file);
  assert.equal((await e.raw("stackTrace", { threadId: 1 })).success, false);
  await e.ask("pause", { threadId: 1 });
  const s = await e.stop();
  assert.equal(s.reason, "pause");
  await e.ask("continue");
  // Several requests at once arrive in one piece.
  await Promise.all([
    e.ask("threads"),
    e.ask("setBreakpoints", {
      source: { path: file },
      breakpoints: [{ line: 4 }],
    }),
  ]);
  assert.equal((await e.stop()).at, "main:4");
  await e.ask("continue");
  await e.ask("disconnect");
  assert.equal(await e.done, 0);
});

test("losing the editor ends a busy program", async (t) => {
  const dir = folder(t, { "busy.yavr": "while true:\n    let n = 1\n" });
  const e = editor(t);
  await e.start(join(dir, "busy.yavr"));
  e.child.stdin.end();
  assert.equal(await e.done, 0);
});

test("mistakes are explained and input can be given", async (t) => {
  const dir = folder(t, {
    "bad.yavr": 'print 1 + "a"\n',
    "echo.yavr": "print lines()\nprint args()\n",
  });
  const bad = editor(t);
  const m = await bad.raw("launch", { program: join(dir, "bad.yavr") });
  assert.equal(m.success, false);
  assert.match(m.message, /^bad\.yavr:1:\d+ E102 /);
  assert.equal((await bad.raw("nonsense")).message, "Unknown request nonsense");
  await bad.ask("disconnect");
  assert.equal(await bad.done, 0);
  const e = editor(t);
  await e.start(join(dir, "echo.yavr"), {
    input: "a\nb\n",
    args: ["x"],
    stopOnEntry: true,
  });
  assert.equal((await e.stop()).reason, "entry");
  assert.equal(await e.go("continue"), "end");
  assert.equal(e.output(), "[a, b]\n[x]\n");
  // Without the debugger's stops, a problem only ends the program.
  const free = editor(t);
  await free.start(join(dir, "echo.yavr"), {
    noDebug: true,
    breakpoints: { [join(dir, "echo.yavr")]: [1] },
  });
  assert.equal(await free.stop(), "end");
  assert.equal(free.output(), "[]\n[]\n");
});
