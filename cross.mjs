import { prepare } from "./docs/yavr.mjs?v=alpha20";
import { portable } from "./docs/portable.mjs?v=alpha20";
import { emitCheckedWasm } from "./docs/wasm.mjs?v=alpha20";
import { emitCheckedC } from "./compiler.mjs";

const limit = 10000;
const reject = (message, loc = {}) => {
  throw Object.assign(Error(message), { code: "E203", ...loc });
};

function options(args) {
  const opts = new Map();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i],
      value = args[i + 1];
    if (
      !["--targets", "--case", "--call", "--timeout-ms"].includes(key) ||
      value === undefined ||
      opts.has(key)
    )
      reject(
        "Use test FILE --targets native,wasm [--case TITLE --call N] [--timeout-ms N].",
      );
    opts.set(key, value);
  }
  if (!["native,wasm", "wasm,native"].includes(opts.get("--targets")))
    reject("Specify both targets with --targets native,wasm.");
  const bounded = (key, max, fallback) => {
    if (!opts.has(key)) return fallback;
    const s = opts.get(key);
    if (!/^[1-9][0-9]*$/.test(s) || Number(s) > max)
      reject(key + " must be between 1 and " + max + ".");
    return Number(s);
  };
  if (opts.has("--call") && !opts.has("--case"))
    reject("Select the test title with --case TITLE before choosing a call.");
  return {
    title: opts.get("--case"),
    ordinal: bounded("--call", limit),
    timeout: bounded("--timeout-ms", 30000, 1000),
  };
}

// The only data passed to either worker is the compiled program and a list
// of validated identifiers and exact i64 arguments. No expected answers.
function collect(program, graph, opts) {
  const cases = [],
    tests = [];
  let row;
  const exports = new Map(graph.api.map(({ key, name }) => [key, name]));
  program.executeMode("test-json", {
    exports,
    start(title) {
      if (opts.title !== undefined && title !== opts.title) return false;
      row = { name: title, calls: 0 };
      tests.push(row);
      return true;
    },
    record(key, args, result, loc, type) {
      const call = ++row.calls;
      if (opts.ordinal && opts.ordinal !== call) return;
      if (cases.length >= limit || call > limit)
        reject(
          "Check at most 10,000 calls per run. Select a smaller test with --case.",
          loc,
        );
      cases.push({
        file: loc.file,
        line: loc.line,
        column: loc.column,
        test: row.name,
        call,
        function: exports.get(key),
        arguments: args.map(String),
        type,
        expected: String(result),
      });
    },
  });
  if (!tests.length)
    reject("No test with that exact title. Use inspect to list the tests.");
  if (!cases.length)
    reject(
      opts.ordinal
        ? "The selected test did not reach call " + opts.ordinal + "."
        : "No exported calls were tested. Call a pub fn from a named test.",
    );
  return { cases, tests };
}

// A test-only calling adapter handles arities 0..64 without casting between
// incompatible C signatures. It calls the public ABI and has no result data.
function adapters(graph) {
  return graph.api
    .map(({ name, arity }) => {
      const args = Array.from({ length: arity }, (_, i) => "a[" + i + "]");
      return (
        "int32_t YavrProbe_" +
        name +
        "(int n,const int64_t *a,int64_t *out){" +
        "if(n!=" +
        arity +
        ") return 2; return yavr_" +
        name +
        "(" +
        [...args, "out"].join(",") +
        ");}"
      );
    })
    .join("\n");
}

function decode(raw, type) {
  if (raw?.startsWith("!")) return { error: raw.slice(1) };
  if (!/^-?(0|[1-9][0-9]{0,18})$/.test(raw ?? ""))
    return { error: "worker-failure" };
  const n = BigInt(raw);
  if (BigInt.asIntN(64, n) !== n) return { error: "invalid-result" };
  if (type === "Int") return raw;
  if (n === 0n || n === 1n) return String(n === 1n);
  return { error: "invalid-boolean" };
}
function shell(s) {
  return "'" + s.replaceAll("'", "'\\''") + "'";
}
function show(v) {
  return typeof v === "string" ? v : v.error;
}
export function crossTest(source, path, args, host, json) {
  const opts = options(args);
  const program = prepare(source),
    graph = portable(program);
  const { cases, tests } = collect(program, graph, opts);
  if (!host.platform.startsWith("linux") || !host.targets)
    reject(
      "Cross-target testing currently needs Linux. Use test FILE for interpreter tests.",
    );
  if (!host.hasCompiler())
    reject(
      "Native target unavailable. Install GCC or Clang or set CC to the compiler path.",
    );
  const wire =
    cases
      .map((c) => [c.function, c.arguments.length, ...c.arguments].join(" "))
      .join("\n") + "\n";
  const native =
    emitCheckedC(program, "main", graph) + "\n" + adapters(graph) + "\n";
  const wasm = emitCheckedWasm(graph);
  let lines;
  try {
    lines = host
      .targets(native, wasm.buffer, wire, opts.timeout)
      .map((s) => s.trimEnd().split("\n"));
  } catch (e) {
    throw Object.assign(Error("Cannot run target checks. " + e.message), {
      code: "E201",
    });
  }
  const targets = ["native", "wasm"];
  const counts = { native: 0, wasm: 0 };
  for (let i = 0; i < cases.length; i++) {
    const item = cases[i],
      actual = {},
      different = [];
    let fault = false;
    for (const [index, target] of targets.entries()) {
      const value = decode(lines[index]?.[i], item.type);
      actual[target] = value;
      if (typeof value === "string") counts[target]++;
      else fault = true;
      if (value !== item.expected) different.push(target);
    }
    if (!different.length) continue;
    const replay = [
      "test",
      path,
      "--targets",
      "native,wasm",
      "--case",
      item.test,
      "--call",
      String(item.call),
      "--timeout-ms",
      String(opts.timeout),
    ];
    const report = {
      schema: 1,
      kind: fault ? "target-fault" : "target-mismatch",
      code: fault ? "R005" : "T002",
      ...item,
      actual,
      different,
      checked: counts,
      replay,
    };
    const label = item.function + "(" + item.arguments.join(", ") + ")";
    const text =
      path +
      ":" +
      item.line +
      ":" +
      item.column +
      " " +
      report.code +
      " " +
      report.kind +
      " in " +
      item.test +
      " · call " +
      item.call +
      "\n" +
      label +
      " expected " +
      item.expected +
      " (" +
      item.type +
      "), native " +
      show(actual.native) +
      ", wasm " +
      show(actual.wasm) +
      "\n" +
      "Replay with yavr " +
      replay.map(shell).join(" ") +
      "\n";
    return {
      code: fault ? 3 : 1,
      text: json ? JSON.stringify(report) + "\n" : text,
    };
  }
  if (lines.length !== 2 || lines.some((row) => row.length !== cases.length))
    reject("Unexpected target result count.");
  const covered = tests.filter((t) => t.calls > 0).length;
  const summary = {
    schema: 1,
    kind: "target-check",
    file: source.file,
    tests,
    coveredTests: covered,
    calls: cases.length,
    checked: counts,
    timeoutMs: opts.timeout,
    wasmEngine: host.wasmEngine,
  };
  if (opts.ordinal) summary.selectedCall = opts.ordinal;
  const text =
    tests
      .map(
        (t) =>
          (t.calls ? "PASS " : "SKIP ") +
          t.name +
          " · " +
          (opts.ordinal
            ? "call " + opts.ordinal
            : t.calls + " exported call" + (t.calls === 1 ? "" : "s")) +
          "\n",
      )
      .join("") +
    "Checked " +
    covered +
    "/" +
    tests.length +
    " tests · native " +
    counts.native +
    " · wasm " +
    counts.wasm +
    " · " +
    host.wasmEngine +
    "\n";
  return { code: 0, text: json ? JSON.stringify(summary) + "\n" : text };
}
