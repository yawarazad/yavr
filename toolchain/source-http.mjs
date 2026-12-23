// HTTP for the Node.js launcher. The rules match native-http.mjs, which
// serves native programs and the standalone CLI. A program runs on a worker
// thread and waits there while the main thread handles the connections.
import { createServer } from "node:net";
import { isUtf8 } from "node:buffer";
import { spawn, spawnSync } from "node:child_process";
import {
  MessageChannel,
  parentPort,
  receiveMessageOnPort,
} from "node:worker_threads";

const token = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const isText = (bytes) => isUtf8(bytes) && !bytes.includes(0);
function decode(text, plus) {
  if (/%(?![0-9a-fA-F]{2})/.test(text)) return;
  if (plus) text = text.replaceAll("+", " ");
  const bytes = Buffer.from(
    text.replace(/%(..)/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))),
    "latin1",
  );
  return isText(bytes) ? bytes.toString() : undefined;
}
// 0 means more data is needed. Any other number refuses the request.
export function parseRequest(data) {
  const head = data.indexOf("\r\n\r\n");
  if (head < 0) return data.length > 16384 ? 431 : 0;
  if (head > 16384) return 431;
  const [first, ...lines] = data.toString("latin1", 0, head).split("\r\n");
  const start = /^([A-Z]{1,16}) (\/[!-~]*) HTTP\/1\.([01])$/.exec(first);
  if (!start) return 400;
  const [, method, target, minor] = start;
  const mark = target.indexOf("?");
  const path = decode(mark < 0 ? target : target.slice(0, mark));
  if (path === undefined || path.split("/").includes("..")) return 400;
  const query = [];
  for (const part of mark < 0 ? [] : target.slice(mark + 1).split("&")) {
    if (!part) continue;
    const equals = part.indexOf("=");
    const name = decode(equals < 0 ? part : part.slice(0, equals), true),
      value = decode(equals < 0 ? "" : part.slice(equals + 1), true);
    if (name === undefined || value === undefined || query.length >= 100)
      return 400;
    query.push([name, value]);
  }
  const headers = new Map();
  for (const line of lines) {
    const colon = line.indexOf(":");
    const name = line.slice(0, Math.max(0, colon));
    if (!token.test(name) || headers.size >= 100) return 400;
    const bytes = Buffer.from(
      line.slice(colon + 1).replace(/^[ \t]+|[ \t]+$/g, ""),
      "latin1",
    );
    if (!isText(bytes)) return 400;
    const value = bytes.toString();
    if (/[\0-\x08\x0a-\x1f\x7f]/.test(value)) return 400;
    const key = name.toLowerCase(),
      old = headers.get(key);
    if (old !== undefined) {
      if (key === "host" || key === "content-length") return 400;
      headers.set(key, old + ", " + value);
      continue;
    }
    headers.set(key, value);
    if (key === "transfer-encoding") return 501;
    if (key === "content-length" && !/^[0-9]{1,15}$/.test(value)) return 400;
  }
  if (minor === "1" && !headers.has("host")) return 400;
  const length = Number(headers.get("content-length") ?? 0);
  if (length > 1048576) return 413;
  const body = data.subarray(head + 4, head + 4 + length);
  if (body.length < length) return 0;
  if (!isText(body)) return 400;
  return { method, path, query, headers: [...headers], body: body.toString() };
}
const refusals = {
  400: "Bad request\n",
  408: "Request timed out\n",
  413: "Request too large\n",
  431: "Headers too large\n",
  501: "Send a Content-Length\n",
};
function answer(status, type, body, headless) {
  if (status === 204 || status === 304)
    return `HTTP/1.1 ${status} \r\nConnection: close\r\n\r\n`;
  const charset =
    type.startsWith("text/") && !type.includes("charset")
      ? "; charset=utf-8"
      : "";
  return (
    `HTTP/1.1 ${status} \r\nContent-Type: ${type}${charset}\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n` +
    (headless ? "" : body)
  );
}
// Run curl for each request, a few side by side.
async function fetchTogether(configs) {
  const out = [];
  const one = (config) =>
    new Promise((done) => {
      const parts = [];
      const child = spawn("curl", ["-q", "-K", "-"], {
        stdio: ["pipe", "pipe", "ignore"],
      });
      child.on("error", (error) => done({ code: error.code }));
      child.stdin.on("error", () => {});
      child.stdout.on("data", (part) => parts.push(part));
      child.on("close", (status) =>
        done({ status, stdout: Buffer.concat(parts) }),
      );
      child.stdin.end(config);
    });
  let next = 0;
  const work = async () => {
    while (next < configs.length) {
      const i = next++;
      out[i] = await one(configs[i]);
    }
  };
  await Promise.all(Array.from({ length: 8 }, work));
  return out;
}
// Runs on the main thread.
export function serveWorker(worker) {
  let server, port, waiting, pending;
  const ready = [],
    open = new Set();
  function reply(status, type, body) {
    const { socket, headless } = pending;
    pending = undefined;
    open.delete(socket);
    socket.setTimeout(10000, () => socket.destroy());
    socket.end(answer(status, type, body, headless));
  }
  function deliver() {
    while (waiting && ready.length) {
      const { socket, request } = ready.shift();
      if (socket.destroyed) continue;
      pending = { socket, headless: request.method === "HEAD" };
      const send = waiting;
      waiting = undefined;
      send({ request });
    }
  }
  function connect(socket) {
    let data = Buffer.alloc(0),
      done = false;
    open.add(socket);
    const finish = (status) => {
      done = true;
      socket.end(answer(status, "text/plain", refusals[status]));
      setTimeout(() => socket.destroy(), 1000).unref();
    };
    const timer = setTimeout(() => {
      if (done) return;
      if (data.length) finish(408);
      else socket.destroy();
    }, 10000);
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      clearTimeout(timer);
      open.delete(socket);
    });
    socket.on("end", () => {
      if (!done) socket.destroy();
    });
    socket.on("data", (chunk) => {
      if (done) return;
      data = Buffer.concat([data, chunk]);
      const request = parseRequest(data);
      if (!request) return;
      clearTimeout(timer);
      if (typeof request === "number") return finish(request);
      done = true;
      ready.push({ socket, request });
      deliver();
    });
  }
  worker.on("message", (message) => {
    if (!message?.http) return;
    const { http, channel, signal } = message;
    const send = (value) => {
      channel.postMessage(value);
      Atomics.store(signal, 0, 1);
      Atomics.notify(signal, 0);
      channel.close();
    };
    if (http.fetch) {
      fetchTogether(http.fetch).then(send);
      return;
    }
    if (http.reply) {
      if (!pending) return send("No request is waiting for an answer");
      reply(...http.reply);
      return send(null);
    }
    if (pending) reply(500, "text/plain", "No answer\n");
    if (port !== undefined && port !== http.port)
      return send({ problem: "Already listening on port " + port });
    const wait = () => {
      waiting = send;
      deliver();
    };
    if (server) return wait();
    server = createServer({ allowHalfOpen: true }, connect);
    server.maxConnections = 1024;
    server.once("error", () => {
      server = undefined;
      send({ problem: "Cannot listen on port " + http.port });
    });
    server.listen(http.port, "127.0.0.1", 128, () => {
      port = http.port;
      wait();
    });
  });
  // Let answers already on their way finish, then allow the process to exit.
  return () => {
    server?.close();
    for (const socket of open) socket.destroy();
  };
}
// Runs on the worker thread.
function ask(http) {
  const { port1, port2 } = new MessageChannel();
  const signal = new Int32Array(new SharedArrayBuffer(4));
  parentPort.postMessage({ http, channel: port2, signal }, [port2]);
  Atomics.wait(signal, 0, 0);
  const { message } = receiveMessageOnPort(port1);
  port1.close();
  return message;
}
const quote = (text) =>
  '"' +
  text
    .replace(/["\\]/g, "\\$&")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t") +
  '"\n';
// Describe a request for curl, or say what is wrong with it. A null method is
// a plain GET that follows redirects.
function describe(method, url, headers, body) {
  const get = method === null,
    problem = (problem) => ({ problem });
  if (!get && !["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method))
    return problem("Use GET, POST, PUT, PATCH or DELETE");
  if (!/^https?:\/\/[!-~]+$/.test(url))
    return problem("Use an http or https address without spaces");
  let config =
    'silent\ngloboff\nproto = "=http,https"\nproto-redir = "=http,https"\nconnect-timeout = 10\nmax-time = 30\nmax-filesize = 16777216\nheader = "Expect:"\nwrite-out = "\\n%{http_code} %{content_type}"\n';
  config += "url = " + quote(url);
  config += get ? "location\nmax-redirs = 5\n" : "request = " + quote(method);
  let typed = false;
  for (const [name, value] of headers) {
    if (!token.test(name))
      return problem("Check the names of the request headers");
    if (/[\0-\x1f\x7f]/.test(value))
      return problem("Check the values of the request headers");
    if (name.toLowerCase() === "content-type") typed = true;
    config += "header = " + quote(name + (value ? ": " + value : ";"));
  }
  if (!get && (body || !["GET", "DELETE"].includes(method))) {
    if (!typed)
      config += 'header = "Content-Type: text/plain; charset=utf-8"\n';
    config += "data-raw = " + quote(body);
  }
  return { config };
}
function read(url, run) {
  const problem = (problem) => ({ problem }),
    shown = url.slice(0, 500),
    stdout = Buffer.from(run.stdout ?? "");
  if (run.code === "ENOENT") return problem("Install curl to use HTTP");
  if (run.status === 28) return problem("Timed out waiting for " + shown);
  if (run.status === 60)
    return problem("Cannot verify the certificate of " + shown);
  if (run.status === 63) return problem(shown + " sent more than 16 MiB");
  const tail = stdout.lastIndexOf("\n");
  if (run.status !== 0 || tail < 0) return problem("Cannot reach " + shown);
  if (!isText(stdout)) return problem(shown + " did not send UTF-8 text");
  const [, status, type] = /^(\d+) ?(.*)$/s.exec(
    stdout.toString("utf8", tail + 1),
  );
  return {
    status: Number(status),
    type,
    body: stdout.toString("utf8", 0, tail),
  };
}
export const http = {
  next(port) {
    return port < 1 || port > 65535
      ? { problem: "Use a port from 1 to 65535" }
      : ask({ port });
  },
  reply(status, type, body) {
    if (status < 200 || status > 599) return "Use a status from 200 to 599";
    if (!/^[ -~]{1,200}$/.test(type))
      return "Use a content type such as text/plain";
    return ask({ reply: [status, type, body] });
  },
  fetch(method, url, headers, body) {
    const { problem, config } = describe(method, url, headers, body);
    if (problem) return { problem };
    const run = spawnSync("curl", ["-q", "-K", "-"], {
      input: config,
      stdio: ["pipe", "pipe", "ignore"],
      maxBuffer: 1 << 26,
    });
    return read(url, { ...run, code: run.error?.code });
  },
  fetchAll(urls) {
    const asked = urls.map((url) => describe(null, url, [], ""));
    const configs = asked.flatMap((a) => a.config ?? []);
    const runs = configs.length ? ask({ fetch: configs }) : [];
    let next = 0;
    return asked.map((a, i) => (a.config ? read(urls[i], runs[next++]) : a));
  },
};
