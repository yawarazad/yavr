import { compare, prepare } from "./docs/yavr.mjs?v=alpha26";
import { crossTest } from "./cross.mjs";
import { appPage, mark } from "./app-page.mjs";
import { androidApp, isAndroidApp } from "./app-android.mjs";
import { iosProject, isIosProject } from "./app-ios.mjs";
import { isPlayBundle, playBundle, validId } from "./app-play.mjs";
import { desktopSource } from "./app-desktop.mjs";
import {
  isMacInfo,
  isMacProgram,
  isMacZip,
  isWindowsApp,
  macApp,
  macZip,
  windowsApp,
} from "./app-window.mjs";
import { emitC, emitHeader } from "./compiler.mjs";
import {
  buildReport,
  doctorReport,
  help,
  isCommand,
  mistake,
  newProject,
  paint,
  testReport,
  unknownCommand,
} from "./console.mjs";
import { managePackages, packageReader } from "./packages.mjs";
import { format } from "./docs/format.mjs?v=alpha26";
import { languageServer } from "./lsp.mjs";
import { debugAdapter } from "./dap.mjs";
import { accelerator, emitWasm } from "./docs/wasm.mjs?v=alpha26";
const version = "0.1.0-alpha.26";
const buildOptions = ["--entry", "-o", "--target", "--id", "--version"];
export function main(argv, host) {
  const slash = host.windows ? "\\" : "/";
  const end = (path) =>
    1 +
    Math.max(path.lastIndexOf("/"), host.windows ? path.lastIndexOf("\\") : -1);
  const basename = (path) => path.slice(end(path));
  const sibling = (path, name) => path.slice(0, end(path)) + name;
  const join = (path, name) => path + slash + name;
  const ok = (text) => ({ code: 0, text });
  // Results go to standard output, mistakes to standard error.
  const [out, err] = [1, 2].map((fd) => paint(host.terminal?.(fd) ?? 0));
  const started = Date.now();
  const separator =
    argv[0] === "test" && argv.includes("--targets") ? -1 : argv.indexOf("--");
  const forwarded = separator < 0 ? [] : argv.splice(separator).slice(1);
  // It comes before the file, so that a program can have an option like it.
  const fast = argv[0] === "--native";
  if (fast) argv.shift();
  const unclear = fast && !argv[0]?.endsWith(".yavr");
  const json = !fast && argv.at(-1) === "--json";
  if (json) argv.pop();
  if (argv[0]?.endsWith(".yavr") || argv[0] === "-") argv.unshift("run");
  // The installer marks its folder. It alone knows what belongs to it.
  function changeInstallation(mode) {
    const program = host.program?.();
    if (!program)
      return refuse(
        `This yavr runs from its source folder. ${mode === "update" ? "Update it with git pull" : "Delete the folder to remove it"}`,
      );
    const home = program.slice(0, end(program) - 1).replace(/[\\/]bin$/, "");
    if (host.readText(join(home, ".installed-by-yavr")) === undefined)
      return refuse(
        `This yavr was not installed with the install command. ${mode === "update" ? "Get a newer one from https://yavr.in/platforms.html#install" : `Delete ${program} to remove it`}`,
      );
    const site = host.installSite || "https://yavr.in";
    const words = host.windows
      ? mode === "update"
        ? [
            "-Command",
            `& ([scriptblock]::Create((irm '${site}/install.ps1'))) -Update`,
          ]
        : ["-File", join(home, "install.ps1"), "-Uninstall"]
      : mode === "update"
        ? [
            "-c",
            'if command -v curl >/dev/null; then new=$(curl -fsSL "$1"); else new=$(wget -qO- "$1"); fi || { echo "error: Cannot reach $1" >&2; exit 1; }\nprintf "%s\\n" "$new" | sh -s -- --update',
            "yavr",
            site + "/install.sh",
          ]
        : [join(home, "install.sh"), "--uninstall"];
    try {
      const code = host.windows
        ? host.installer(
            "powershell.exe",
            ["-NoProfile", "-ExecutionPolicy", "Bypass", ...words],
            home,
          )
        : host.installer("sh", words, home);
      return { code, text: "" };
    } catch (e) {
      return refuse(e.message);
    }
  }
  const explain = (command) => ({
    code: 2,
    text: help(version, isCommand(command) ? command : "", err),
  });
  if (unclear) return explain("run");
  if (!argv.length || ["help", "--help", "-h"].includes(argv[0])) {
    const topic = argv[1] ?? "";
    if (topic && !isCommand(topic)) argv.splice(0, 2, topic);
    else return ok(help(version, topic, out));
  } else if (
    isCommand(argv[0]) &&
    argv.length === 2 &&
    separator < 0 &&
    ["--help", "-h"].includes(argv[1])
  )
    return ok(help(version, argv[0], out));
  if (
    ["run", "test", "check", "inspect", "build"].includes(argv[0]) &&
    (!argv[1] ||
      [
        "--entry",
        "-o",
        "--target",
        "--id",
        "--targets",
        "--case",
        "--timeout-ms",
      ].includes(argv[1]))
  )
    argv.splice(1, 0, "main.yavr");
  const [mode, file, ...rest] = argv;
  const refuse = (message) => ({
    code: 2,
    text: json
      ? JSON.stringify({ code: "E000", message }) + "\n"
      : `${err.bad("error:")} ${message}\n`,
  });
  if (mode === "--version" || mode === "-v" || mode === "version")
    return ok(version + "\n");
  if (!isCommand(mode))
    return refuse(
      unknownCommand(mode, (path) => host.readText(path) !== undefined) +
        "\nSee every command with yavr help",
    );
  if (mode === "update" || mode === "uninstall") {
    if (argv.length > 1 || separator >= 0) return explain(mode);
    return changeInstallation(mode);
  }
  const words = { add: [1, 2], remove: [1, 1], install: [0, 0] }[mode];
  if (words && separator < 0) {
    const given = argv.slice(1);
    if (
      given.length < words[0] ||
      given.length > words[1] ||
      given.some((word) => !word || word.startsWith("-"))
    )
      return explain(mode);
    try {
      const output = managePackages(mode, given, host);
      return ok(json ? JSON.stringify({ output }) + "\n" : output);
    } catch (e) {
      const { code = "E001", message } = e;
      return {
        code: 2,
        text:
          (json ? JSON.stringify({ code, message }) : code + " " + message) +
          "\n",
      };
    } finally {
      host.discard();
    }
  }
  if (mode === "dap" && argv.length === 1 && separator < 0)
    return { code: debugAdapter(host, project), text: "" };
  if (mode === "lsp" && argv.length === 1 && separator < 0)
    return { code: languageServer(host, version), text: "" };
  if (mode === "format" && file && separator < 0) {
    const only = argv.includes("--check");
    const files = argv.slice(1).filter((word) => word !== "--check");
    if (!files.length || files.some((name) => name.startsWith("--")))
      return explain(mode);
    let text = "",
      code = 0;
    for (const name of files)
      try {
        const stdin = name === "-";
        const source = stdin ? host.stdin(200000) : host.read(name, false);
        if (source === null) throw Error("Source limit is 50,000 characters");
        const result = format(source, basename(name));
        if (stdin && !only) text += result;
        else if (result === source) continue;
        else if (only) {
          text += name + " needs formatting\n";
          code ||= 1;
        } else if (host.writeText(name, result))
          text += "Formatted " + name + "\n";
        else throw Error("Cannot write " + name);
      } catch ({ code: kind = "E001", message, line = 1, column = 1 }) {
        host.warn(`${name}:${line}:${column} ${kind} ${message}\n`);
        code = 2;
      }
    // Finish prints failures on standard error, so say this part first.
    if (code && text) host.write(text);
    return { code, text: code ? "" : text };
  }
  if (
    mode === "doctor" &&
    file === "--verify" &&
    !rest.length &&
    separator < 0
  ) {
    const source = {
      source:
        'pub fn add(a,b) = a+b\ntest "compiler and runtime":\n    assert add(40,2) == 42',
      file: "doctor.yavr",
    };
    try {
      const check = crossTest(
        source,
        "doctor.yavr",
        ["--targets", "native,wasm"],
        host,
        json,
      );
      if (check.code) return check;
      const report = {
        version,
        platform: host.platform,
        compiler: host.cc,
        found: true,
        verified: ["interpreter", "native", "wasm"],
        wasmEngine: host.wasmEngine,
      };
      return ok(
        json
          ? JSON.stringify(report) + "\n"
          : "PASS interpreter, native and wasm · " +
              host.platform +
              " · " +
              host.wasmEngine +
              "\n",
      );
    } catch (error) {
      const { code, message } = error;
      return {
        code: 2,
        text:
          (json ? JSON.stringify({ code, message }) : code + " " + message) +
          "\n",
      };
    }
  }
  if (mode === "doctor" && !file) {
    const report = {
      version,
      platform: host.platform,
      compiler: host.cc,
      wasmEngine: host.wasmEngine,
      found: host.hasCompiler(),
    };
    return ok(json ? JSON.stringify(report) + "\n" : doctorReport(report, out));
  }
  function invalid(message = `This is not how ${mode} works.`) {
    throw Object.assign(new Error(message), { code: "E000" });
  }
  function integer(x) {
    if (!/^-?[0-9]+$/.test(x)) invalid();
    return BigInt(x);
  }
  function standardInput() {
    return host.stdin(0);
  }
  const sourceOf = (unit) =>
    err.terminal && file !== "-"
      ? host.readText(unit ? sibling(file, unit) : file)
      : undefined;
  // Report warnings on standard error, away from the program's own output.
  function warned(program) {
    if (!json)
      for (const w of program.warnings)
        host.warn(
          mistake({ ...w, file: sibling(file, w.file) }, sourceOf(w.file), err),
        );
    return program;
  }
  function project(path, args = []) {
    const stdin = path === "-";
    const source = stdin ? host.stdin(200000) : host.read(path, false);
    if (source === null) throw Error("Source limit is 50,000 characters");
    const packaged = packageReader(host, sibling(path, ""));
    const resolve = (filename) => {
      if (stdin) throw Error("Save the entry script in a file to use imports.");
      return filename.startsWith("packages/")
        ? packaged(filename)
        : host.read(sibling(path, filename), true);
    };
    return {
      source,
      file: basename(path),
      resolve,
      args,
      input: stdin ? "" : standardInput,
      readLine: stdin ? undefined : host.readLine,
      files: { read: host.readText, write: host.writeText },
      http: host.http,
      folders: host.folders,
      unlimited: true,
      accelerate: accelerator(host.load),
      write: mode === "run" && !json ? host.write : undefined,
    };
  }
  function createProject(dir) {
    if (!host.mkdir(dir))
      throw Object.assign(
        Error("Choose a new folder. The existing path was left untouched."),
        { code: "E000" },
      );
    const files = {
      "main.yavr":
        'from greetings import greet\n\nprint greet(arg(0, "world"))\n',
      "greetings.yavr":
        'pub fn greet(name) = "Hello, " + name + "!"\n\ntest "greeting":\n    assert greet("Ada") == "Hello, Ada!"\n',
    };
    for (const [name, body] of Object.entries(files))
      host.create(join(dir, name), body);
    return newProject(dir, join, out);
  }
  try {
    if (!file || (separator >= 0 && mode !== "run")) invalid();
    let result, output, program;
    if (mode === "new" && !rest.length) output = createProject(file);
    else {
      const source = project(
        file,
        mode === "run" ? [...rest, ...forwarded] : [],
      );
      if (mode === "compare" && rest.length === 4) {
        const [after, name, lo, hi] = rest;
        result = compare(
          source,
          project(after),
          name,
          Number(integer(lo)),
          Number(integer(hi)),
        );
        output =
          result.changes.length +
          " of " +
          result.checked +
          " inputs changed\n" +
          result.changes
            .map(
              (x) =>
                name +
                "(" +
                x.input +
                "): " +
                x.before +
                " -> " +
                x.after +
                "\n",
            )
            .join("");
      } else if (mode === "inspect" && !rest.length && json) {
        result = prepare(source).inspect();
      } else if (mode === "test" && rest.length) {
        if (file === "-")
          throw Object.assign(
            Error(
              "Save a module before cross-target testing so that every case can be replayed.",
            ),
            { code: "E203" },
          );
        return crossTest(source, file, rest, host, json);
      } else if (mode === "test" && !rest.length && json) {
        program = prepare(source);
        result = program.executeMode("test-json");
      } else if (mode === "build") {
        const options = new Map();
        for (let i = 0; i < rest.length; i += 2) {
          const key = rest[i],
            value = rest[i + 1];
          if (key.startsWith("-") && !buildOptions.includes(key))
            invalid(`build has no option ${key}.`);
          if (
            !buildOptions.includes(key) ||
            !value ||
            value.startsWith("-") ||
            options.has(key)
          )
            invalid();
          options.set(key, value);
        }
        const target = options.get("--target") ?? "native";
        if (
          ![
            "native",
            "app",
            "android",
            "play",
            "ios",
            "desktop",
            "windows",
            "macos",
            "wasm",
            "lib",
            "header",
          ].includes(target) ||
          (target !== "native" && options.has("--entry")) ||
          (!["android", "play", "ios"].includes(target) &&
            (options.has("--id") || options.has("--version")))
        )
          invalid();
        const identity = {
          id: options.get("--id"),
          version: Number(options.get("--version") ?? 1),
        };
        const refused =
          ["play", "ios"].includes(target) && !identity.id
            ? `${target === "ios" ? "Apple" : "Google Play"} needs a name for the app that never changes. Give one that nobody else uses, such as --id com.example.app`
            : target === "ios" && identity.id.includes("_")
              ? "Apple does not allow an underscore in --id"
              : identity.id && !validId(identity.id)
                ? "Write --id as words joined by dots, such as com.example.app"
                : !/^[1-9]\d{0,9}$/.test(options.get("--version") ?? "1") ||
                    identity.version > 2100000000
                  ? "Give --version a whole number from 1 to 2100000000. It must be higher for every update."
                  : "";
        if (refused) throw Object.assign(Error(refused), { code: "E201" });
        const linux = host.platform.startsWith("linux");
        if (target === "lib" && !linux)
          throw Object.assign(
            Error("Shared libraries currently require Linux."),
            { code: "E201" },
          );
        // An app for this computer. Only Linux compiles its window here.
        const kind =
          target !== "desktop" || linux
            ? target
            : host.windows
              ? "windows"
              : "folder";
        const ending = {
          header: ".h",
          app: ".html",
          android: ".apk",
          play: ".aab",
          ios: ".zip",
          windows: ".exe",
          macos: ".zip",
          folder: ".app",
          wasm: ".wasm",
          lib: ".so",
        }[kind];
        const ext =
          target === "ios"
            ? "-ios.zip"
            : (ending ?? (host.windows ? ".exe" : ""));
        let dest =
          options.get("-o") || basename(file).replace(/\.yavr$/, "") + ext;
        if (!dest || dest === "-" || (!options.has("-o") && file === "-"))
          invalid();
        // Windows starts only programs whose names end in .exe.
        if (
          host.windows &&
          target === "native" &&
          !basename(dest).includes(".")
        )
          dest += ".exe";
        // Phones, Windows and Macs open apps only with the right ending.
        const packed = [
          "android",
          "play",
          "ios",
          "windows",
          "macos",
          "folder",
        ].includes(kind);
        if (packed && !dest.toLowerCase().endsWith(ending)) dest += ending;
        let name = packed ? basename(dest).slice(0, -ending.length) : "";
        if (kind === "ios") name = name.replace(/-ios$/, "");
        if (packed && !name) invalid();
        program = warned(prepare(source));
        if (
          program.usesC &&
          target === "native" &&
          !host.platform.startsWith("linux")
        )
          throw Object.assign(Error("C libraries currently need Linux."), {
            code: "E201",
          });
        const code =
          target === "header"
            ? emitHeader(source)
            : packed || target === "app"
              ? appPage(source)
              : target === "desktop"
                ? desktopSource(appPage(source), basename(dest))
                : target === "wasm"
                  ? emitWasm(source)
                  : emitC(
                      source,
                      options.get("--entry") ?? "main",
                      target === "lib",
                    );
        let news = "";
        try {
          if (target === "header") host.create(dest, code);
          else if (kind === "folder") {
            const files = macApp(code, name);
            const info = host.readText(dest + "/Contents/Info.plist");
            if (!isMacInfo(info ?? "") && !host.mkdir(dest))
              throw Error(`${dest} already exists and is not a YAVR app`);
            for (const [path, data] of files) {
              const parts = path.split("/").slice(0, -1);
              parts.forEach((_, i) =>
                host.mkdir([dest, ...parts.slice(0, i + 1)].join("/")),
              );
              // macOS remembers a program's signature with the old file.
              host.removeFile(dest + "/" + path);
              host.bytes(dest + "/" + path, data.buffer, isMacProgram(path));
            }
          } else if (packed) {
            // Replace an app built earlier, and nothing else.
            const before = host.readBytes(dest);
            const ours = {
              android: isAndroidApp,
              play: isPlayBundle,
              ios: isIosProject,
              windows: isWindowsApp,
              macos: isMacZip,
            }[kind];
            if (before && !ours(new Uint8Array(before)))
              throw Error(`${dest} already exists and is not a YAVR app`);
            let data;
            if (kind === "windows") data = windowsApp(code, name);
            else if (kind === "ios") data = iosProject(code, name, identity);
            else if (kind === "macos")
              data = macZip(macApp(code, name), name + ".app");
            else {
              const { text, path, made } = host.secret("android-key.txt");
              if (!/^[0-9a-f]{64}\s*$/.test(text ?? ""))
                throw Error(`The signing key in ${path} is damaged`);
              const key = Uint8Array.from(text.trim().match(/../g), (x) =>
                parseInt(x, 16),
              );
              if (kind === "play") data = playBundle(code, name, key, identity);
              else ({ data } = androidApp(code, name, key, identity));
              if (made)
                news = `Made your signing key ${path}\nKeep a copy of it. Without it, phones and Google Play refuse new versions of your apps.\n`;
            }
            if (before) host.writeBytes(dest, data.buffer);
            else host.bytes(dest, data.buffer);
          } else if (target === "app") {
            // Replace an app built earlier, and nothing else.
            const before = host.readText(dest);
            if (before === undefined) host.create(dest, code);
            else if (!before?.includes(mark))
              throw Error(`${dest} already exists and is not a YAVR app`);
            else if (!host.writeText(dest, code))
              throw Error("Cannot write " + dest);
          } else if (target === "wasm") host.bytes(dest, code.buffer);
          else host.compile(code, dest, target === "lib");
        } catch (e) {
          throw Object.assign(Error(e.message), { code: "E201" });
        }
        const made = out.terminal && kind !== "folder" && host.readBytes(dest);
        output =
          buildReport(
            {
              dest,
              kind,
              bytes: made ? made.byteLength : undefined,
              ms: Date.now() - started,
              windows: host.windows,
            },
            out,
          ) + news;
      } else if (mode === "call" && rest.length === 2)
        output =
          String(prepare(source).invoke(rest[0], integer(rest[1]))) + "\n";
      else if (
        mode === "run" ||
        (["test", "check", "inspect"].includes(mode) && !rest.length)
      ) {
        program = warned(prepare(source));
        if (mode === "run" && (fast || program.usesC) && !json) {
          const failed = (e) => {
            throw Object.assign(Error(e.message), { code: "E201" });
          };
          if (program.usesC && !host.platform.startsWith("linux"))
            failed(Error("C libraries currently need Linux."));
          if (!host.runNative)
            failed(Error("Native programs cannot start here. Use build."));
          program.startable();
          // The kept program is used again only for exactly the same code.
          const code = `/* YAVR ${version} with ${host.cc} */\n${emitC(source)}`;
          try {
            return { code: host.runNative(code, source.args), text: "" };
          } catch (e) {
            failed(e);
          }
        }
        output = program.executeMode(mode);
        if (mode === "test")
          output = testReport(output, Date.now() - started, out);
        else if (mode === "check" && out.terminal)
          output = `${out.good("OK")} ${file} has no mistakes\n`;
      } else invalid();
    }
    if (!json) return ok(output);
    const report = result || { output };
    if (program?.warnings.length) report.warnings = program.warnings;
    return ok(JSON.stringify(report) + "\n");
  } catch (problem) {
    const { code = "E001", message, line, column, side, tests } = problem;
    const path = side === "after" ? rest[0] : file;
    const place = (unit) =>
      unit && path && unit !== basename(path) ? sibling(path, unit) : path;
    const origin = place(problem.file);
    const errors = (problem.errors ?? []).map((e) => ({
      ...e,
      file: place(e.file),
    }));
    if (!json && code === "E000")
      return {
        text: `${err.bad("error:")} ${message}\n\n${help(version, mode, err)}`,
        code: 2,
      };
    const sourceAt = (path) =>
      err.terminal && path && path !== "-" ? host.readText(path) : undefined;
    if (!json && code === "T001" && err.terminal)
      return {
        text: testReport(message, Date.now() - started, err, (i) => {
          const bad = tests.filter((t) => !t.passed)[i];
          return bad && [bad.line, bad.column, sourceAt(place(bad.file))];
        }),
        code: 1,
      };
    if (errors.length > 1 && !json) {
      const shown = errors
        .slice(0, 20)
        .map((e) => mistake(e, sourceAt(e.file), err));
      if (errors.length > 20) shown.push(`${errors.length - 20} more\n`);
      if (err.terminal)
        shown.push(`\n${err.bad(`${errors.length} mistakes`)}\n`);
      return { text: shown.join(""), code: 2 };
    }
    const text = json
      ? JSON.stringify({
          file: origin,
          line,
          column,
          code,
          message,
          tests,
          errors: errors.length > 1 ? errors : undefined,
        })
      : mistake(
          { file: origin, line, column, code, message },
          sourceAt(origin),
          err,
        ).trimEnd();
    return {
      text: text + "\n",
      code: code === "T001" ? 1 : code.startsWith("R") ? 3 : 2,
    };
  }
}
