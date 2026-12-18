// Contributor host for the Node source launcher. The distributed Linux CLI
// has its own native worker and embedded wasm3 engine. It never calls Python.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { compileC } from "../native.mjs";

export function targets(code, bytes, wire, ms) {
  const dir = mkdtempSync(join(tmpdir(), "yavr-probes-"));
  const worker = (runtime, name, file) => {
    const script = fileURLToPath(new URL(name, import.meta.url));
    const args = [
      ...(name.endsWith(".py") ? ["-I", "-S"] : []),
      script,
      file,
      String(ms),
    ];
    const p = spawnSync(runtime, args, {
      input: wire,
      encoding: "utf8",
      maxBuffer: 1_000_000,
      timeout: Math.min(2_000_000_000, 15000 + wire.split("\n").length * ms),
      killSignal: "SIGKILL",
    });
    if (p.error?.code === "ENOENT")
      throw Error(
        "Install " +
          runtime +
          " for source checks or use the standalone Linux CLI.",
      );
    if (p.signal === "SIGALRM" || p.error?.code === "ETIMEDOUT")
      return (p.stdout || "") + "!timeout\n";
    if (p.status !== 0) return (p.stdout || "") + "!worker-failure\n";
    return p.stdout;
  };
  // spawnSync blocks JS delivery until a child exits. Keep signals handled
  // until the finally block has removed our private directory.
  const stop = () => {
    process.exitCode = 130;
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const so = join(dir, "module.so"),
      wasm = join(dir, "module.wasm");
    compileC(code, so, true);
    writeFileSync(wasm, new Uint8Array(bytes), { flag: "wx" });
    return [
      worker("python3", "native-worker.py", so),
      worker(process.execPath, "web-worker.mjs", wasm),
    ];
  } finally {
    rmSync(dir, { force: true, recursive: true });
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}
