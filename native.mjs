import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  copyFileSync,
  constants,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { emitC } from "./compiler.mjs";
export { emitC };
export function build(source, entry, output) {
  compileC(emitC(source, entry), output);
}
export function compileC(code, output, library = false) {
  const windows = process.platform === "win32";
  const dir = mkdtempSync(join(tmpdir(), "yavr-"));
  try {
    const binary = join(dir, windows ? "program.exe" : "program"),
      file = join(dir, "program.c");
    writeFileSync(file, code);
    const cmd = spawnSync(
      process.env.CC || (windows ? "gcc" : "cc"),
      [
        "-std=c11",
        "-O3",
        ...(library ? ["-shared", "-fPIC"] : []),
        ...(windows ? ["-municode", "-static"] : []),
        file,
        ...(!library ? ["-lm"] : []),
        ...(!library && !windows ? ["-ldl"] : []),
        "-o",
        binary,
      ],
      { encoding: "utf8", timeout: 600000 },
    );
    if (cmd.status !== 0)
      throw Object.assign(
        Error(cmd.error?.message || cmd.stderr || "Compilation failed"),
        { code: "E201" },
      );
    copyFileSync(binary, output, constants.COPYFILE_EXCL);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
