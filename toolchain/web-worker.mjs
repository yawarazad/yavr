// Use a fixed expression with V8's timeout inside an isolated subprocess.
// No part of the submitted YAVR program is evaluated as JavaScript.
import { readFileSync, writeSync } from "node:fs";
import { createContext, Script } from "node:vm";

function replay() {
  const timeout = Number(process.argv[3]);
  let api;
  try {
    api = new WebAssembly.Instance(
      new WebAssembly.Module(readFileSync(process.argv[2])),
    ).exports;
  } catch {
    return "!load-failed";
  }
  const scope = createContext({ call: null, args: null });
  const run = new Script("call(...args)");
  for (const line of readFileSync(0, "utf8").trimEnd().split("\n")) {
    const [name, arity, ...args] = line.split(" ");
    if (!Object.hasOwn(api, name)) return "!missing-export";
    if (api[name].length !== Number(arity) || args.length !== Number(arity))
      return "!invalid-arguments";
    scope.call = api[name];
    scope.args = args.map(BigInt);
    try {
      const result = run.runInContext(scope, { timeout });
      writeSync(1, String(result) + "\n");
    } catch (e) {
      return e.code === "ERR_SCRIPT_EXECUTION_TIMEOUT" ? "!timeout" : "!trap";
    }
  }
}
const error = replay();
if (error) writeSync(1, error + "\n");
