#!/usr/bin/env node
// Check a YAVR implementation against the cases in this folder.
//   node conformance/run.mjs [--native] [--no-targets] [--command "path/to/yavr"] [WORDS...]
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));

// Every file is a case, except the modules beside a main.yavr.
export function cases(folder = root) {
  const names = readdirSync(folder, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : 1,
  );
  if (names.some((x) => x.name === "main.yavr"))
    return [read(join(folder, "main.yavr"))];
  return names.flatMap((x) => {
    const path = join(folder, x.name);
    if (x.isDirectory()) return cases(path);
    return x.name.endsWith(".yavr") ? [read(path)] : [];
  });
}

export function read(path) {
  const source = readFileSync(path, "utf8");
  const found = {
    path,
    source,
    name: relative(root, path)
      .replace(/(\/|\\)main\.yavr$|\.yavr$/, "")
      .replaceAll(sep, "/"),
    title: source.split("\n")[0].slice(2),
    mode: "run",
    exit: 0,
    output: "",
    input: "",
    args: [],
    errors: [],
  };
  source.split("\n").forEach((line, i) => {
    const mark = /^#([@><$]) ?(.*)$/.exec(line);
    const text = mark?.[2];
    if (mark?.[1] === ">") found.output += text + "\n";
    if (mark?.[1] === "<") found.input += text + "\n";
    if (mark?.[1] === "$") found.args.push(text);
    if (mark?.[1] === "@") {
      if (!["test", "targets"].includes(text))
        throw Error(`${path}:${i + 1} Unknown mode ${text}`);
      found.mode = text;
    }
    const error = /#! ([A-Z]\d{3})(?: (\d+)| @(\d+):(\d+)(?: (\S+))?)?$/.exec(
      line,
    );
    if (line.includes("#! ") && !error)
      throw Error(`${path}:${i + 1} Unknown mark`);
    if (error)
      found.errors.push({
        code: error[1],
        line: Number(error[3] ?? i + 1),
        column: Number(error[4] ?? error[2] ?? 0),
        file: error[5] ?? path.split(sep).at(-1),
      });
  });
  if (found.errors.length)
    found.exit = { T: 1, R: 3 }[found.errors[0].code[0]] ?? 2;
  return found;
}

// Compare what happened with what the case expects. Return the differences.
export function differences(expected, got, native = false) {
  const out = [];
  if (got.output !== expected.output)
    out.push(
      `output\n${show(expected.output, "expected")}${show(got.output, "     got")}`,
    );
  if (got.exit !== expected.exit)
    out.push(`exit status: expected ${expected.exit}, got ${got.exit}`);
  const spell = (e) => `${e.file}:${e.line}:${e.column} ${e.code}`;
  // A compiled program names the line of a fault, but no column or code.
  const fault = native && expected.exit === 3;
  const want = expected.errors.map(fault ? (e) => String(e.line) : spell);
  const have = got.errors.map(fault ? (e) => String(e.line) : spell);
  if (want.join("\n") !== have.join("\n"))
    out.push(
      `errors\n${show(want.join("\n"), "expected")}${show(have.join("\n"), "     got")}`,
    );
  return out;
}
const show = (text, label) =>
  (text || "(nothing)")
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => `    ${label}  ${line}\n`)
    .join("");

export function run(item, command, native = false, env = process.env) {
  const extra =
    item.mode === "targets"
      ? ["test", item.path, "--targets", "native,wasm"]
      : item.mode === "test"
        ? ["test", item.path]
        : [...(native ? ["--native"] : []), item.path, ...item.args];
  return new Promise((done) => {
    const child = spawn(command[0], [...command.slice(1), ...extra], {
      timeout: 60000,
      env,
    });
    const text = { stdout: "", stderr: "" };
    for (const name of ["stdout", "stderr"])
      child[name].setEncoding("utf8").on("data", (part) => {
        text[name] += part.replaceAll("\r\n", "\n");
      });
    child.on("error", (problem) =>
      done({ exit: problem.message, output: "", errors: [] }),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(item.input);
    child.on("close", (exit) => {
      const errors = [];
      for (const line of text.stderr.split("\n")) {
        const place = /^(?:.*[\\/])?([^\\/:]+):(\d+):(\d+) ([ERT]\d{3}) /.exec(
          line,
        );
        const fault = /^(?:.*[\\/])?([^\\/,]+), line (\d+): /.exec(line);
        if (place)
          errors.push({
            file: place[1],
            line: Number(place[2]),
            column: Number(place[3]),
            code: place[4],
          });
        else if (fault) errors.push({ line: Number(fault[2]) });
      }
      // Both compiled targets add how many calls they compared.
      const output =
        item.mode === "targets"
          ? text.stdout.replace(/ · \d+ exported calls?$|^Checked .*\n/gm, "")
          : // When a test fails, the whole report goes to standard error.
            text.stdout + (text.stderr.match(/^PASS .*\n/gm) ?? []).join("");
      done({ exit, output, errors, stderr: text.stderr });
    });
  });
}

export async function check(items, command, native = false) {
  const failed = [];
  const queue = items.filter((x) => !native || x.mode === "run");
  const total = queue.length;
  // Keep the compiled cases out of the user's own cache.
  const cache = mkdtempSync(join(tmpdir(), "yavr-conformance-"));
  const env = { ...process.env, XDG_CACHE_HOME: cache, LOCALAPPDATA: cache };
  await Promise.all(
    Array.from({ length: Math.min(8, availableParallelism()) }, async () => {
      for (let item; (item = queue.shift());) {
        const got = await run(item, command, native, env);
        const found = differences(item, got, native);
        if (found.length) failed.push({ item, found, stderr: got.stderr });
      }
    }),
  );
  rmSync(cache, { recursive: true, force: true });
  failed.sort((a, b) => (a.item.name < b.item.name ? -1 : 1));
  return { total, failed };
}

export function report({ total, failed }) {
  return (
    failed
      .map(
        ({ item, found }) =>
          `FAIL ${item.name} · ${item.title}\n${found.map((x) => "  " + x.trimEnd() + "\n").join("")}`,
      )
      .join("") +
    `${total - failed.length} of ${total} cases agree with the specification\n`
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const words = process.argv.slice(2);
  const native = words.includes("--native");
  if (native) words.splice(words.indexOf("--native"), 1);
  // Comparing with native code and WebAssembly needs a C compiler and Node.js.
  const compare = !words.includes("--no-targets");
  if (!compare) words.splice(words.indexOf("--no-targets"), 1);
  let command = [process.execPath, join(root, "..", "yavr")];
  const at = words.indexOf("--command");
  if (at >= 0) command = words.splice(at, 2)[1].split(" ");
  const items = cases().filter(
    (x) =>
      (compare || x.mode !== "targets") &&
      (!words.length || words.some((word) => x.name.includes(word))),
  );
  const result = await check(items, command, native);
  process.stdout.write(report(result));
  process.exitCode = result.failed.length || !result.total ? 1 : 0;
}
