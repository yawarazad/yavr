// Services and clients must behave the same in the interpreter and as native
// programs. toolchain/check.py repeats the essentials with the standalone CLI.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import {
  createServer as createHttpServer,
  request as httpRequest,
} from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execute, prepare } from "./docs/yavr.mjs";

const cli = resolve("yavr");
const unsupported = process.platform === "win32" && "HTTP needs Linux";
const curl = spawnSync("curl", ["--version"]).status === 0;
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), "yavr-http-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const freePort = () =>
  new Promise((done) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
function native(t, file) {
  const bin = join(folder(t), "program");
  const r = spawnSync(process.execPath, [cli, "build", file, "-o", bin], {
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  return [bin];
}
const both = (t, file) => ({
  interpreter: [process.execPath, cli, file],
  native: native(t, file),
});
async function start(t, [command, ...args], cwd) {
  const port = await freePort();
  const child = spawn(command, [...args, String(port)], { cwd });
  let output = "";
  child.stdout.on("data", (s) => (output += s));
  child.stderr.on("data", (s) => (output += s));
  const exited = new Promise((done) => child.on("exit", done));
  t.after(() => child.kill("SIGKILL"));
  for (let i = 0; ; i++) {
    const open = await new Promise((done) => {
      const s = connect(port, "127.0.0.1", () => (s.destroy(), done(true)));
      s.on("error", () => done(false));
    });
    if (open) break;
    assert.ok(i < 200, "The service did not start: " + output);
    await new Promise((r) => setTimeout(r, 25));
  }
  return { port, child, exited, output: () => output };
}
// Send exact bytes and collect the exact answer.
const raw = (port, ...parts) =>
  new Promise((done, failed) => {
    const socket = connect(port, "127.0.0.1", async () => {
      for (const part of parts) {
        socket.write(part);
        if (parts.length > 1) await new Promise((r) => setTimeout(r, 30));
      }
    });
    const chunks = [];
    socket.on("data", (c) => chunks.push(c));
    socket.on("end", () => done(Buffer.concat(chunks).toString()));
    socket.on("error", failed);
    socket.setTimeout(8000, () => failed(Error("No answer")));
  });
const send = (port, method, path, body = "") =>
  new Promise((done, failed) => {
    const r = httpRequest(
      { port, method, path, host: "127.0.0.1", agent: false },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (s) => (text += s));
        res.on("end", () => done([res.statusCode, text]));
      },
    );
    r.on("error", failed);
    r.end(body);
  });

const echo = `while true:
    match next_request(int(arg(0, "0"))) {
        Ok(r) => {
            if r.path == "/stop":
                respond(200, "text/plain", "bye")
                break
            if r.path == "/empty":
                respond(204, "text/plain", "ignored")
                continue
            if r.path == "/skip":
                continue
            respond(200, "text/plain", format_json(json_array([json_string(r.method), json_string(r.path), json_string(str(len(r.query)) + r.query.get("q", "")), json_string(r.headers.get("x-a", "-")), json_string(r.body)])))
        },
        Err(e) => {
            print e
            break
        }
    }
print "done"
`;
const head = "Host: x\r\n";
const exact = [
  ["plain", `GET / HTTP/1.1\r\n${head}\r\n`, 200, '["GET","/","0","-",""]'],
  [
    "no headers in 1.0",
    "GET / HTTP/1.0\r\n\r\n",
    200,
    '["GET","/","0","-",""]',
  ],
  [
    "decoding",
    `GET /a%20b/%C3%A9+?q=1+2%2B&&z&q=last%F0%9F%8D%B5 HTTP/1.1\r\n${head}\r\n`,
    200,
    '["GET","/a b/é+","2last🍵","-",""]',
  ],
  [
    "joined headers",
    `GET / HTTP/1.1\r\n${head}X-A: 1\r\nx-a:\t 2 \r\n\r\n`,
    200,
    '["GET","/","0","1, 2",""]',
  ],
  [
    "body",
    `POST / HTTP/1.1\r\n${head}Content-Length: 3\r\n\r\né!extra`,
    200,
    '["POST","/","0","-","é!"]',
  ],
  [
    "dots in names",
    `GET /a..b HTTP/1.1\r\n${head}\r\n`,
    200,
    '["GET","/a..b","0","-",""]',
  ],
  ["no host", "GET / HTTP/1.1\r\n\r\n", 400],
  ["two hosts", `GET / HTTP/1.1\r\n${head}${head}\r\n`, 400],
  ["lower-case method", `get / HTTP/1.1\r\n${head}\r\n`, 400],
  ["old version", `GET / HTTP/2.0\r\n${head}\r\n`, 400],
  ["two spaces", `GET  / HTTP/1.1\r\n${head}\r\n`, 400],
  ["whole address", `GET http://x/ HTTP/1.1\r\n${head}\r\n`, 400],
  ["climbing path", `GET /a/../b HTTP/1.1\r\n${head}\r\n`, 400],
  ["hidden climbing", `GET /%2e%2E/b HTTP/1.1\r\n${head}\r\n`, 400],
  ["bad escape", `GET /%zz HTTP/1.1\r\n${head}\r\n`, 400],
  ["cut escape", `GET /%4 HTTP/1.1\r\n${head}\r\n`, 400],
  ["zero byte", `GET /%00 HTTP/1.1\r\n${head}\r\n`, 400],
  ["bad UTF-8 path", `GET /%ff HTTP/1.1\r\n${head}\r\n`, 400],
  ["bad UTF-8 query", `GET /?a=%ff HTTP/1.1\r\n${head}\r\n`, 400],
  [
    "raw byte in path",
    Buffer.from(`GET /\xff HTTP/1.1\r\n${head}\r\n`, "latin1"),
    400,
  ],
  ["folded header", `GET / HTTP/1.1\r\n${head} more\r\n\r\n`, 400],
  ["space before colon", `GET / HTTP/1.1\r\n${head}A : b\r\n\r\n`, 400],
  ["control in header", `GET / HTTP/1.1\r\n${head}A: b\x01\r\n\r\n`, 400],
  ["lone return", `GET / HTTP/1.1\r\n${head}A: b\rc\r\n\r\n`, 400],
  [
    "negative length",
    `POST / HTTP/1.1\r\n${head}Content-Length: -1\r\n\r\n`,
    400,
  ],
  [
    "two lengths",
    `POST / HTTP/1.1\r\n${head}Content-Length: 1\r\nContent-Length: 2\r\n\r\nab`,
    400,
  ],
  [
    "huge length",
    `POST / HTTP/1.1\r\n${head}Content-Length: 9999999999999999999\r\n\r\n`,
    400,
  ],
  [
    "binary body",
    Buffer.from(
      `POST / HTTP/1.1\r\n${head}Content-Length: 1\r\n\r\n\xff`,
      "latin1",
    ),
    400,
  ],
  [
    "too large",
    `POST / HTTP/1.1\r\n${head}Content-Length: 1048577\r\n\r\n`,
    413,
  ],
  [
    "chunked",
    `POST / HTTP/1.1\r\n${head}Transfer-Encoding: chunked\r\n\r\n0\r\n\r\n`,
    501,
  ],
  [
    "long headers",
    `GET / HTTP/1.1\r\n${head}A: ${"b".repeat(17000)}\r\n\r\n`,
    431,
  ],
  ["endless headers", "A".repeat(17000), 431],
  [
    "many headers",
    `GET / HTTP/1.1\r\n${Array.from({ length: 101 }, (_, i) => `a${i}: b\r\n`).join("")}\r\n`,
    400,
  ],
];
test(
  "both runners read, decode and refuse the same requests",
  { skip: unsupported },
  async (t) => {
    const file = join(folder(t), "echo.yavr");
    writeFileSync(file, echo);
    const seen = {};
    for (const [name, command] of Object.entries(both(t, file))) {
      const s = await start(t, command);
      const answers = (seen[name] = []);
      for (const [label, bytes, status, body] of exact) {
        const text = await raw(s.port, bytes);
        assert.equal(Number(text.slice(9, 12)), status, name + " " + label);
        if (body) assert.equal(text.split("\r\n\r\n")[1], body, label);
        answers.push(text);
      }
      const line = `POST /slow HTTP/1.1\r\n${head}Content-Length: 4\r\n\r\n`;
      answers.push(
        await raw(s.port, line.slice(0, 9), line.slice(9), "ab", "cd"),
      );
      assert.match(answers.at(-1), /"abcd"\]$/);
      const big = "é".repeat(524288);
      answers.push(
        await raw(
          s.port,
          `POST / HTTP/1.1\r\n${head}Content-Length: 1048576\r\n\r\n${big}`,
        ),
      );
      assert.ok(answers.at(-1).endsWith(big + '"]'));
      answers.push(await raw(s.port, `HEAD / HTTP/1.1\r\n${head}\r\n`));
      assert.match(answers.at(-1), /Content-Length: 23\r\n[^[]+$/);
      answers.push(await raw(s.port, `GET /empty HTTP/1.1\r\n${head}\r\n`));
      // Forgetting to answer gives the client an error, not an endless wait.
      const skipped = raw(s.port, `GET /skip HTTP/1.1\r\n${head}\r\n`);
      await new Promise((r) => setTimeout(r, 50));
      answers.push(await raw(s.port, `GET / HTTP/1.1\r\n${head}\r\n`));
      answers.push(await skipped);
      assert.match(answers.at(-1), /^HTTP\/1.1 500 /);
      assert.deepEqual(await send(s.port, "GET", "/stop"), [200, "bye"]);
      assert.equal(await s.exited, 0);
      assert.equal(s.output(), "done\n");
    }
    assert.deepEqual(seen.native, seen.interpreter);
  },
);
test(
  "silent and slow clients do not hold up others",
  { skip: unsupported },
  async (t) => {
    const file = join(folder(t), "echo.yavr");
    writeFileSync(file, echo);
    for (const command of Object.values(both(t, file))) {
      const { port } = await start(t, command);
      const idle = Array.from({ length: 40 }, (_, i) => {
        const s = connect(
          port,
          "127.0.0.1",
          () => i % 2 && s.write("GET / HT"),
        );
        s.on("error", () => {});
        return s;
      });
      await new Promise((r) => setTimeout(r, 50));
      const began = performance.now();
      await Promise.all(
        Array.from({ length: 50 }, (_, i) => send(port, "POST", "/" + i, "x")),
      );
      assert.ok(performance.now() - began < 5000);
      for (const s of idle) s.destroy();
    }
  },
);
test(
  "the notes service and its client work together and keep notes after a restart",
  { skip: unsupported || (!curl && "curl is not installed") },
  async (t) => {
    const service = both(t, "examples/service/main.yavr"),
      client = both(t, "examples/service/client.yavr");
    const seen = [];
    for (const kind of ["interpreter", "native"]) {
      const cwd = folder(t),
        out = [];
      const run = async (port, ...args) => {
        const [command, ...prefix] = client[kind];
        const child = spawn(command, [
          ...prefix,
          args[0],
          args[1] ?? "",
          "http://127.0.0.1:" + port,
        ]);
        let text = "";
        child.stdout.on("data", (s) => (text += s));
        child.stderr.on("data", (s) => (text += s));
        await new Promise((done) => child.on("close", done));
        out.push(text.replaceAll(port, "PORT"));
      };
      let s = await start(
        t,
        service[kind].map((p) => resolve(p)),
        cwd,
      );
      await run(s.port, "list");
      await run(s.port, "add", 'Buy "tea" & çay\n\\ 100%');
      await run(s.port, "add", "Café + scone");
      await run(s.port, "add", " ");
      await run(s.port, "find", "CAF");
      await run(s.port, "find", "+ s");
      await run(s.port, "find", "&");
      await run(s.port, "remove", "1");
      await run(s.port, "remove", "../x");
      s.child.kill("SIGTERM");
      await s.exited;
      await run(s.port, "list");
      s = await start(
        t,
        service[kind].map((p) => resolve(p)),
        cwd,
      );
      await run(s.port, "add", "Third");
      await run(s.port, "list");
      out.push(readFileSync(join(cwd, "notes.json"), "utf8"));
      seen.push(out);
    }
    assert.deepEqual(seen[1], seen[0]);
    assert.deepEqual(seen[0], [
      "No notes\n",
      "Added\n",
      "Added\n",
      "Write something first\n",
      "2. Café + scone\n",
      "2. Café + scone\n",
      '1. Buy "tea" & çay\n\\ 100%\n',
      "2. Café + scone\n",
      "Bad request\n\n",
      "Cannot reach http://127.0.0.1:PORT/notes\n",
      "Added\n",
      "2. Café + scone\n3. Third\n",
      '[{"id":2,"text":"Café + scone"},{"id":3,"text":"Third"}]',
    ]);
  },
);
test(
  "a native service stays within steady memory under load",
  { skip: process.platform !== "linux" && "Reads /proc" },
  async (t) => {
    const command = native(t, "examples/service/main.yavr");
    const s = await start(t, command, folder(t));
    const memory = () =>
      Number(
        /VmRSS:\s+(\d+)/.exec(
          readFileSync(`/proc/${s.child.pid}/status`, "utf8"),
        )[1],
      );
    const round = async (n) => {
      const work = async () => {
        while (n-- > 0) {
          if (n % 10 === 0) await raw(s.port, "nonsense\r\n\r\n");
          const [status, body] = await send(
            s.port,
            "POST",
            "/notes",
            "x".repeat(200),
          );
          assert.equal(status, 201);
          const { id } = JSON.parse(body);
          assert.equal((await send(s.port, "GET", "/notes?find=x"))[0], 200);
          assert.equal((await send(s.port, "DELETE", "/notes/" + id))[0], 200);
        }
      };
      await Promise.all(Array.from({ length: 16 }, work));
    };
    await round(500);
    const warm = memory();
    await round(1500);
    assert.ok(memory() < warm + 2048, `${warm} KiB grew to ${memory()} KiB`);
    assert.deepEqual(await send(s.port, "GET", "/notes"), [200, "[]"]);
  },
);
test(
  "requests that wait are answered in the order they came",
  { skip: unsupported },
  async (t) => {
    const file = join(folder(t), "turns.yavr");
    writeFileSync(
      file,
      `turn = 0
while true:
    match next_request(int(arg(0, "0"))) {
        Ok(r) => {
            if r.path == "/busy":
                sleep(1)
            turn += 1
            respond(200, "text/plain", str(turn))
        },
        Err(e) => {
            print e
            break
        }
    }
`,
    );
    for (const command of Object.values(both(t, file))) {
      const s = await start(t, command, folder(t));
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const answers = [send(s.port, "GET", "/busy")];
      await pause(150);
      for (let i = 0; i < 30; i++) {
        // A refused request must not disturb the order of the others.
        if (i % 7 === 3) raw(s.port, "nonsense\r\n\r\n").catch(() => {});
        answers.push(send(s.port, "GET", "/" + i));
        await pause(8);
      }
      const turns = (await Promise.all(answers)).map(([, body]) =>
        Number(body),
      );
      const first = turns[0];
      assert.deepEqual(
        turns,
        turns.map((_, i) => first + i),
      );
    }
  },
);
test(
  "ports, addresses and misuse are reported",
  { skip: unsupported },
  async (t) => {
    const busy = createServer().listen(0, "127.0.0.1");
    await new Promise((r) => busy.on("listening", r));
    t.after(() => busy.close());
    const file = join(folder(t), "p.yavr");
    writeFileSync(
      file,
      `print next_request(0), next_request(70000), next_request(-9223372036854775807)
print next_request(${busy.address().port})
print http_get("file:///etc/passwd")
print http_get("http://a b/")
print http_send("GET", "http://127.0.0.1:1/", {"A": "x\\ny"}, "")
print http_send("TRACE", "http://127.0.0.1:1/", {}, "")
respond(200, "text/plain", "x")
`,
    );
    const results = Object.values(both(t, file)).map(([command, ...args]) =>
      spawnSync(command, args, { encoding: "utf8" }),
    );
    for (const r of results) {
      assert.equal(r.status, 3);
      assert.match(r.stderr, /No request is waiting for an answer/);
      assert.equal(
        r.stdout,
        `Err(Use a port from 1 to 65535) Err(Use a port from 1 to 65535) Err(Use a port from 1 to 65535)
Err(Cannot listen on port ${busy.address().port})
Err(Use an http or https address without spaces)
Err(Use an http or https address without spaces)
Err(Check the values of the request headers)
Err(Use GET, POST, PUT, PATCH or DELETE)
`,
      );
    }
  },
);
test(
  "several addresses are fetched side by side and answered in order",
  { skip: unsupported },
  async (t) => {
    let busy = 0,
      most = 0,
      asked = 0;
    const server = createHttpServer((request, response) => {
      const n = Number(request.url.slice(1));
      most = Math.max(most, ++busy);
      asked++;
      // Later requests finish first.
      setTimeout(
        () => {
          busy--;
          response.statusCode = n === 3 ? 404 : 200;
          response.end(
            n === 5 ? Buffer.from([0xff]) : "é" + n + "x".repeat(n * 9000),
          );
        },
        500 - (n % 8) * 40,
      );
    }).listen(0, "127.0.0.1");
    await new Promise((r) => server.on("listening", r));
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}/`;
    const file = join(folder(t), "p.yavr");
    writeFileSync(
      file,
      `var urls: List<Text> = ["ftp://x/", "http://127.0.0.1:1/"]
for i in range(20):
    urls = urls.append("${base}" + str(i))
for result in http_get_all(urls):
    match result {
        Ok(page) => { print page.status, page.body.slice(0, 3), len(page.body) },
        Err(problem) => { print problem }
    }
print http_get_all([])
`,
    );
    const expected =
      "Use an http or https address without spaces\nCannot reach http://127.0.0.1:1/\n" +
      Array.from({ length: 20 }, (_, n) =>
        n === 5
          ? base + "5 did not send UTF-8 text\n"
          : `${n === 3 ? 404 : 200} ${("é" + n + "xxx").slice(0, n ? 3 : 2)} ${1 + String(n).length + n * 9000}\n`,
      ).join("") +
      "[]\n";
    for (const [command, ...args] of Object.values(both(t, file))) {
      most = asked = 0;
      const child = spawn(command, args);
      let output = "";
      child.stdout.on("data", (s) => (output += s));
      const code = await new Promise((r) => child.on("close", r));
      assert.equal(code, 0);
      assert.equal(output, expected);
      assert.equal(asked, 20);
      assert.ok(most > 4 && most <= 8, most + " at once");
    }
  },
);
test(
  "the link checker reports broken links",
  { skip: unsupported },
  async (t) => {
    const server = createHttpServer((request, response) => {
      if (request.url === "/moved") {
        response.writeHead(302, { location: "/fine" });
      } else if (request.url === "/gone") response.statusCode = 404;
      else if (request.url === "/image")
        return response.end(Buffer.from([0x89, 0xff]));
      response.end("ok");
    }).listen(0, "127.0.0.1");
    await new Promise((r) => server.on("listening", r));
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}`;
    const dir = folder(t),
      page = join(dir, "page.md");
    writeFileSync(
      page,
      `[a](${base}/fine#top) and <${base}/gone>, ${base}/moved. "${base}/image" ${base}/fine\n`,
    );
    for (const [command, ...args] of Object.values(
      both(t, "examples/programs/links.yavr"),
    )) {
      const child = spawn(command, [...args, page, "--all"]);
      let output = "";
      child.stdout.on("data", (s) => (output += s));
      await new Promise((r) => child.on("close", r));
      assert.equal(
        output,
        `ok ${base}/fine 200
BROKEN ${base}/gone 404
ok ${base}/moved 200
ok ${base}/image ${base}/image did not send UTF-8 text
4 links, 1 broken
`,
      );
    }
    const source = readFileSync("examples/programs/links.yavr", "utf8");
    assert.match(execute(source, "test"), /^(PASS .+\n){3}$/);
    assert.deepEqual(prepare(source).warnings, []);
  },
);
test("a missing curl is explained", { skip: unsupported }, (t) => {
  const file = join(folder(t), "p.yavr");
  writeFileSync(
    file,
    'print http_get("http://127.0.0.1:1/"), http_get_all(["http://127.0.0.1:1/"])\n',
  );
  for (const [command, ...args] of Object.values(both(t, file)))
    assert.equal(
      spawnSync(command, args, { encoding: "utf8", env: { PATH: "/nowhere" } })
        .stdout,
      "Err(Install curl to use HTTP) [Err(Install curl to use HTTP)]\n",
    );
});
test("the checker keeps the network in the entry script", () => {
  const rejects = (source, code, message) =>
    assert.throws(
      () => prepare(source),
      (e) => {
        assert.equal(e.code, code, e.message);
        assert.match(e.message, message);
        return true;
      },
    );
  for (const call of [
    'http_get("x")',
    'http_get_all(["x"])',
    "next_request(1)",
    'respond(200, "a", "b")',
  ])
    rejects(
      `fn f():\n    ${call.startsWith("respond") ? call : "x = " + call}\nprint 1`,
      "E105",
      /entry script/,
    );
  rejects('http_send("GET", "x", {"a": 1}, "")', "E102", /./);
  rejects('respond("200", "a", "b")', "E102", /./);
  rejects("record HttpRequest { a: Int }\nprint 1", "E001", /./);
  assert.equal(
    execute('print http_get("http://x/"), next_request(80)'),
    "Err(HTTP is unavailable here) Err(HTTP is unavailable here)\n",
  );
  assert.throws(() => execute('respond(200, "text/plain", "x")'), /No request/);
  assert.equal(
    execute('print url_encode("é /?&=+%~"), url_encode("")').trimEnd(),
    "%C3%A9%20%2F%3F%26%3D%2B%25~",
  );
  assert.equal(
    prepare(
      "match next_request(1) { Ok(r) => { print r }, Err(e) => { print e } }",
    ).inspect().files[0].records.length,
    0,
  );
});
