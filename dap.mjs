import { prepare } from "./docs/yavr.mjs?v=alpha22";
import { messages } from "./wire.mjs";
// Lets an editor pause a program, step through it and look at its values. It
// speaks the Debug Adapter Protocol. The program runs in the interpreter, which
// asks here before every statement.
const childLimit = 1000;
const short = (name) => name.split("::").at(-1);
// Every statement in the program, with the ones inside short functions.
function statements(program) {
  const found = [],
    seen = new Set();
  function visit(n) {
    if (!n || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) return n.forEach(visit);
    if (n.kind && n.loc) found.push(n.loc);
    for (const [key, child] of Object.entries(n))
      if (key !== "loc") visit(child);
  }
  for (const f of program.functions.values()) visit(f.body);
  for (const [, body] of program.tests) visit(body);
  return found;
}
// The parts inside a value, as names and values.
function parts(v, records) {
  if (Array.isArray(v)) return v.map((item, i) => [`[${i}]`, item]);
  if (v instanceof Map)
    return [...v].map(([key, item]) => [JSON.stringify(key), item]);
  if (v?.record)
    return records
      .get(v.record)
      .fields.map(({ name }, i) => [name, v.values[i]]);
  if (v?.tag) {
    const items = v.items ?? (v.payload === undefined ? [] : [v.payload]);
    return items.map((item, i) => [`[${i}]`, item]);
  }
  return [];
}
// One line for a value. Long ones end with an ellipsis.
export function shown(v, records, room = 200) {
  if (typeof v === "string") {
    const text = JSON.stringify(v.length > room ? v.slice(0, room) : v);
    return v.length > room ? text.slice(0, -1) + "…" : text;
  }
  if (v?.fnref) return "fn " + short(v.fnref.name);
  if (v?.lambda) return "fn";
  const group = Array.isArray(v) || v instanceof Map;
  if (!group && !v?.record && !v?.tag) return String(v);
  const named = v instanceof Map || v.record;
  const title = v.record
    ? records.get(v.record).name
    : v.tag
      ? short(v.tag)
      : "";
  const [open, close] = Array.isArray(v)
    ? "[]"
    : v instanceof Map
      ? "{}"
      : "()";
  const list = parts(v, records);
  if (v.tag && !list.length) return title;
  let text = "";
  for (const [name, item] of list) {
    if (text) text += ", ";
    if (text.length > room) {
      text += "…";
      break;
    }
    text +=
      (named ? name + ": " : "") +
      shown(item, records, Math.max(20, room - text.length));
  }
  return title + open + text + close;
}
export function debugAdapter(host, project) {
  const { send, read } = messages(host);
  let next = 1,
    program,
    base = "",
    settings = {},
    ready = false,
    ended = false,
    running = false,
    // How the program continues, and how deep it was then.
    step = "run",
    level = 0,
    wanted = false,
    fault,
    ticks = 0;
  let lines = new Map();
  const breakpoints = new Map(),
    frames = [];
  // Numbers that the editor uses for values. They last until it continues.
  let held = [];
  const event = (name, body) =>
    send({ seq: next++, type: "event", event: name, body });
  const refuse = (message) => {
    throw Object.assign(Error(message), { refused: true });
  };
  const say = (text, category, loc) => {
    if (text && !ended)
      event("output", {
        category,
        output: text,
        ...(loc && { source: source(loc.file), line: loc.line }),
      });
  };
  const tidy = (path) => {
    if (!host.windows) return path;
    return path
      .replaceAll("\\", "/")
      .replace(/^[A-Za-z]:/, (drive) => drive.toLowerCase());
  };
  const library = (file) => program.units.get(file)?.library;
  function source(file) {
    if (library(file)) return { name: file, presentationHint: "deemphasize" };
    const path = base + file;
    return {
      name: file.split("/").at(-1),
      path: host.windows ? path.replaceAll("/", "\\") : path,
    };
  }
  function hold(value) {
    const count = parts(value, program.records).length;
    if (!count) return 0;
    held.push(value);
    return held.length + frames.length;
  }
  const variable = ([name, value]) => ({
    name,
    value: shown(value, program.records),
    variablesReference: hold(value),
  });
  const known = ({ names, e }) =>
    names
      .filter(
        ([name, slot]) => /^[A-Za-z_]/.test(name) && e[slot] !== undefined,
      )
      .map(([name, slot]) => [name, e[slot]]);
  // A name, then fields and positions: order.items[0].price
  function lookUp(text, frame) {
    const path = text.trim().match(/^[A-Za-z_]\w*|\.\w+|\[(?:\d+|"[^"]*")\]/g);
    if (!path || path.join("") !== text.trim())
      refuse("Give a name, such as total or order.items[0]");
    let found = known(frame).find(([name]) => name === path[0]);
    for (const part of path.slice(1)) {
      if (!found) break;
      const value = found[1];
      const want =
        part[0] === "."
          ? part.slice(1)
          : value instanceof Map
            ? part.slice(1, -1)
            : part;
      found = parts(value, program.records).find(([name]) => name === want);
    }
    return found ?? refuse(text.trim() + " has no value here");
  }
  const paused = () => running && refuse("The program is running");
  const frameOf = (id) =>
    frames[id - 1] ?? refuse("That call has already finished");
  const resume = (how) => () => {
    paused();
    step = how;
    level = frames.length;
    return {};
  };
  const actions = {
    initialize: () => ({
      supportsConfigurationDoneRequest: true,
      supportsEvaluateForHovers: true,
      supportsTerminateRequest: true,
    }),
    launch(given) {
      if (program) refuse("The program has already started");
      if (typeof given.program !== "string")
        refuse('Set "program" to the file to run');
      const path = tidy(given.program);
      base = path.slice(0, path.lastIndexOf("/") + 1);
      try {
        const read = project(path, (given.args ?? []).map(String));
        program = prepare({
          ...read,
          // Standard input belongs to the editor.
          readLine: undefined,
          input: String(given.input ?? ""),
          write: (text) => say(text, "stdout"),
          debug,
        });
      } catch (e) {
        const at = e.line ? `${e.file}:${e.line}:${e.column} ` : "";
        refuse(at + (e.code ? e.code + " " : "") + e.message);
      }
      settings = given;
      for (const { file, line, column } of statements(program)) {
        if (!lines.has(file)) lines.set(file, new Map());
        const first = lines.get(file);
        first.set(line, Math.min(column, first.get(line) ?? Infinity));
      }
      for (const w of program.warnings)
        say(
          `${w.file}:${w.line}:${w.column} ${w.code} ${w.message}\n`,
          "console",
        );
      return {};
    },
    // A pause on a line without a statement moves to the next one.
    setBreakpoints({ source: { path = "" }, breakpoints: asked = [] }) {
      const place = tidy(path);
      const file = place.startsWith(base) ? place.slice(base.length) : "";
      const first = lines.get(file);
      const chosen = new Set();
      breakpoints.set(file, chosen);
      return {
        breakpoints: asked.map(({ line }) => {
          if (!first)
            return {
              verified: false,
              message: "This program does not use this file",
            };
          const at = Math.min(...[...first.keys()].filter((n) => n >= line));
          if (at === Infinity)
            return { verified: false, message: "Nothing runs after this line" };
          chosen.add(at);
          return { verified: true, line: at };
        }),
      };
    },
    setExceptionBreakpoints: () => ({}),
    configurationDone() {
      if (!program) refuse("Launch a program first");
      ready = true;
      return {};
    },
    threads: () => ({ threads: [{ id: 1, name: "main" }] }),
    stackTrace({ startFrame = 0, levels }) {
      paused();
      const all = frames
        .map(({ title, at }, i) => {
          const last = i === frames.length - 1;
          const { file, line, column } = (last && fault) || at;
          return {
            id: i + 1,
            name: short(title),
            source: source(file),
            line,
            column,
            ...(library(file) && { presentationHint: "subtle" }),
          };
        })
        .reverse();
      return {
        stackFrames: all.slice(
          startFrame,
          levels ? startFrame + levels : undefined,
        ),
        totalFrames: all.length,
      };
    },
    scopes({ frameId }) {
      paused();
      frameOf(frameId);
      return {
        scopes: [
          {
            name: "Locals",
            presentationHint: "locals",
            variablesReference: frameId,
            expensive: false,
          },
        ],
      };
    },
    variables({ variablesReference: id, start = 0, count }) {
      paused();
      const all =
        id <= frames.length
          ? known(frameOf(id))
          : parts(
              held[id - frames.length - 1] ?? refuse("That value is gone"),
              program.records,
            );
      const some = all.slice(start, start + (count || childLimit));
      const variables = some.map(variable);
      const more = all.length - start - some.length;
      if (more > 0 && !count)
        variables.push({
          name: "…",
          value: `${more} more`,
          variablesReference: 0,
        });
      return { variables };
    },
    evaluate({ expression, frameId }) {
      paused();
      const [, value] = lookUp(expression, frameOf(frameId ?? frames.length));
      const { value: result, variablesReference } = variable(["", value]);
      return { result, variablesReference };
    },
    continue: resume("run"),
    next: resume("over"),
    stepIn: resume("into"),
    stepOut: resume("out"),
    pause() {
      wanted = true;
      return {};
    },
    terminate() {
      ended = true;
      return {};
    },
    disconnect() {
      ended = true;
      return {};
    },
  };
  const moves = new Set(["continue", "next", "stepIn", "stepOut"]);
  // Answer one request. Says whether the program should go on.
  function serve() {
    const request = read();
    if (request === undefined) {
      ended = true;
      return true;
    }
    if (request?.type !== "request") return false;
    const { command, seq, arguments: given = {} } = request;
    const reply = { type: "response", request_seq: seq, command };
    try {
      if (!Object.hasOwn(actions, command))
        refuse("Unknown request " + command);
      const body = actions[command](given ?? {});
      send({ seq: next++, ...reply, success: true, body });
    } catch (e) {
      if (!e.refused) host.warn(`yavr dap: ${e.message}\n`);
      const error = {
        id: 1,
        format: e.message.replace(/[{}]/g, "$&"),
        showUser: command === "launch",
      };
      send({
        seq: next++,
        ...reply,
        success: false,
        message: e.message,
        body: { error },
      });
      return false;
    }
    // Lines can be checked only after the program has been read.
    if (command === "launch") event("initialized");
    return ended || moves.has(command);
  }
  function pause(reason, more) {
    running = false;
    wanted = false;
    held = [];
    event("stopped", { reason, threadId: 1, allThreadsStopped: true, ...more });
    while (!serve());
    running = true;
  }
  function leaveIfEnded() {
    if (ended) throw Error("Stopped");
  }
  const debug = {
    enter: (frame) => frames.push(frame),
    leave: () => frames.pop(),
    statement(loc, names) {
      leaveIfEnded();
      const frame = frames.at(-1);
      frame.at = loc;
      frame.names = names;
      if (!(++ticks & 255)) while (!ended && host.pending()) serve();
      leaveIfEnded();
      if (settings.noDebug || library(loc.file)) return;
      const depth = frames.length;
      const marked =
        breakpoints.get(loc.file)?.has(loc.line) &&
        lines.get(loc.file).get(loc.line) === loc.column;
      const reason = marked
        ? "breakpoint"
        : wanted
          ? "pause"
          : step === "entry"
            ? "entry"
            : step === "into" ||
                (step === "over" && depth <= level) ||
                (step === "out" && depth < level)
              ? "step"
              : undefined;
      if (!reason) return;
      step = "run";
      pause(reason);
      leaveIfEnded();
    },
    // Stop where something goes wrong, while its values are still there.
    fault(e) {
      if (ended || settings.noDebug || !e.code || !e.line || e.seen) return;
      e.seen = true;
      if (library(e.file)) return;
      fault = e;
      pause("exception", {
        description: "Stopped by a problem",
        text: `${e.code} ${e.message}`,
      });
      fault = undefined;
    },
  };
  while (!ready && !ended) serve();
  if (!ended) {
    if (settings.stopOnEntry) step = "entry";
    let exitCode = 0;
    running = true;
    try {
      const testing = settings.test === true;
      const rest = program.executeMode(testing ? "test" : "run");
      if (testing) say(rest, "stdout");
    } catch (e) {
      exitCode = 1;
      const at =
        e.tests || !e.line ? "" : `${e.file}:${e.line}:${e.column} ${e.code} `;
      say(at + e.message + "\n", "stderr", e.line ? e : undefined);
    }
    running = false;
    frames.length = 0;
    if (!ended) {
      event("exited", { exitCode });
      event("terminated");
    }
  }
  while (!ended) serve();
  return 0;
}
