import { distance } from "./docs/hints.mjs?v=alpha26";
// What people read in a terminal: help, mistakes with their source line, test
// results and what a build made. Pipes, editors and --json get plain text.
const topics = {
  new: {
    use: ["new FOLDER"],
    about: "Create a project with a module and a test",
    more: "The folder must not exist yet.",
  },
  run: {
    use: [
      "FILE.yavr [arguments]",
      "--native FILE.yavr [arguments]",
      "run [FILE] [--json] [-- arguments]",
    ],
    about: "Run a program",
    more: "--native builds the program first, keeps it and runs it at full speed.\nIt needs a C compiler. A single - reads the program from standard input.",
  },
  check: {
    use: ["check [FILE] [--json]"],
    about: "Find mistakes without running anything",
  },
  test: {
    use: [
      "test [FILE] [--json]",
      "test [FILE] --targets native,wasm [--case TITLE] [--call N] [--timeout-ms N] [--json]",
    ],
    about: "Run the tests in a program and its modules",
    more: "--targets runs portable functions as native code and WebAssembly too and\ncompares every result.",
  },
  format: {
    use: ["format FILE... [--check]"],
    about: "Tidy the layout of files",
    more: "--check only names the files that need it.",
  },
  build: {
    use: [
      "build [FILE] [-o OUTPUT]",
      "build [FILE] --target app|desktop|windows|macos|android [-o OUTPUT]",
      "build [FILE] --target play|ios --id com.example.app [--version N] [-o OUTPUT]",
      "build [FILE] --target wasm|lib|header [-o OUTPUT]",
      "build [FILE] --entry FUNCTION [-o OUTPUT]",
    ],
    about: "Make a native program, an app or a module",
    more: `Without --target   a native program for this computer. Needs a C compiler.
app                one web page that works offline
desktop            an app in its own window for this computer
windows, macos     the same for Windows or macOS, made on any system
android            an app to copy to a phone
play, ios          a file for Google Play, a project for Xcode
wasm, lib, header  functions for the web, or for C programs on Linux`,
  },
  add: {
    use: ["add FOLDER|GIT_ADDRESS [VERSION]"],
    about: "Add a package to this project",
  },
  install: {
    use: ["install"],
    about: "Fetch the packages in yavr.lock again",
  },
  remove: { use: ["remove PACKAGE"], about: "Remove a package" },
  inspect: {
    use: ["inspect [FILE] [--json]"],
    about: "Show the functions, types and tests of a project",
  },
  call: {
    use: ["call FILE FUNCTION INTEGER [--json]"],
    about: "Call one function with a number",
  },
  compare: {
    use: ["compare BEFORE AFTER FUNCTION LOW HIGH [--json]"],
    about: "Find inputs for which two versions differ",
  },
  doctor: {
    use: ["doctor [--verify] [--json]"],
    about: "Show what this computer can build",
    more: "--verify builds and runs a small program in every way.",
  },
  update: {
    use: ["update"],
    about: "Get the newest version of YAVR",
    more: "It needs the internet. Your settings and programs stay as they are.",
  },
  uninstall: {
    use: ["uninstall"],
    about: "Remove YAVR from this computer",
    more: "Your programs, their data and the signing key of your apps stay.",
  },
  lsp: { use: ["lsp"], about: "Help an editor while you type" },
  dap: { use: ["dap"], about: "Let an editor debug a program" },
};
const groups = [
  ["Write", ["new", "run", "check", "test", "format"]],
  ["Share", ["build"]],
  ["Packages", ["add", "install", "remove"]],
  ["Look closer", ["inspect", "call", "compare"]],
  ["This computer", ["doctor", "update", "uninstall"]],
  ["For editors", ["lsp", "dap"]],
];
export const isCommand = (word) => Object.hasOwn(topics, word);

// 0 is plain text, 1 a terminal and 2 a terminal with colors.
export function paint(level) {
  const color = (code) => (text) =>
    level > 1 ? `\x1b[${code}m${text}\x1b[0m` : text;
  return {
    terminal: level > 0,
    strong: color("1"),
    quiet: color("2"),
    good: color("32"),
    bad: color("1;31"),
    odd: color("33"),
    name: color("36"),
  };
}
export function help(version, topic, style) {
  const { strong, name, quiet } = style;
  if (topic) {
    const { use, about, more } = topics[topic];
    return (
      `${about}\n\n` +
      use.map((line) => `  ${name("yavr " + line)}\n`).join("") +
      (more ? "\n" + more.replace(/^/gm, "  ") + "\n" : "") +
      (use.some((line) => line.includes("[FILE]"))
        ? "\n  Without FILE it takes main.yavr in this folder.\n"
        : "")
    );
  }
  const row = (left, right) => `  ${name(left.padEnd(22))} ${right}\n`;
  return (
    `${strong("YAVR " + version)}  One language. Every platform.\n\n` +
    row("yavr FILE.yavr", "Run a program") +
    row("yavr COMMAND --help", "Explain one command") +
    groups
      .map(
        ([title, commands]) =>
          `\n${strong(title)}\n` +
          commands.map((c) => row(c, topics[c].about)).join(""),
      )
      .join("") +
    `\n${strong("Start here")}\n` +
    row("yavr new hello", "Create a project") +
    row("yavr hello/main.yavr", "Run it") +
    `\n${quiet("Guide https://yavr.in/docs.html")}\n`
  );
}
// Somebody wrote a command that does not exist.
export function unknownCommand(word, exists) {
  if (word.startsWith("-")) return `There is no option ${word}.`;
  for (const file of [
    word + ".yavr",
    word.replace(/[\\/]$/, "") + "/main.yavr",
  ])
    if (exists(file))
      return `There is no command ${word}. To run the program, write yavr ${file}`;
  const [near] = Object.keys(topics)
    .map((c) => [distance(word, c), c])
    .sort(([a], [b]) => a - b);
  return (
    `There is no command ${word}.` +
    (near[0] < 3 && near[0] < near[1].length - 1
      ? ` Did you mean ${near[1]}?`
      : "")
  );
}
// The line of the source, with a mark below the place.
function excerpt(source, line, column, shade, style) {
  const text = source?.split("\n")[line - 1]?.replace(/\r$/, "");
  if (!text?.trim() || text.length > 400) return "";
  const at = (column || 1) - 1;
  const word =
    text.slice(at).match(/^(\w+|"[^"]*"|'[^']*'|[^\w\s])/)?.[0] ?? " ";
  // Keep tabs, so that the mark stands below the same column.
  const lead = text.slice(0, at).replace(/[^\t]/g, " ");
  const margin = " ".repeat(String(line).length);
  return (
    `${style.quiet(`  ${line} |`)} ${text}\n` +
    `${style.quiet(`  ${margin} |`)} ${lead}${shade("^".repeat(word.length))}\n`
  );
}
// One line that tools can read. In a terminal the source line follows.
export function mistake({ file, line, column, code, message }, source, style) {
  const place = `${file}:${line || 1}:${column || 1}`;
  if (!style.terminal) return `${place} ${code} ${message}\n`;
  const shade = code.startsWith("W") ? style.odd : style.bad;
  // A file that cannot be read has no line to show.
  if (!line) return `${shade("error:")} ${message}\n`;
  return `${style.strong(place)} ${shade(code)} ${message}\n${excerpt(source, line, column, shade, style)}`;
}
export const duration = (ms) =>
  ms < 1000
    ? `${Math.max(1, Math.round(ms))} ms`
    : `${(ms / 1000).toFixed(1)} s`;
export const size = (bytes) =>
  bytes < 1e3
    ? `${bytes} bytes`
    : bytes < 1e6
      ? `${Math.round(bytes / 1e3)} KB`
      : `${(bytes / 1e6).toFixed(1)} MB`;
// failure(i) gives the line, column and source of the failed test number i.
export function testReport(text, ms, style, failure) {
  if (!style.terminal) return text;
  let passed = 0,
    failed = 0;
  const lines = text
    .trimEnd()
    .split("\n")
    .map((line) => {
      if (line.startsWith("PASS ")) {
        passed++;
        return style.good("PASS") + line.slice(4) + "\n";
      }
      if (!line.startsWith("FAIL ")) return line + "\n";
      const [at, column, source] = failure?.(failed++) ?? [];
      return (
        style.bad("FAIL") +
        line.slice(4) +
        "\n" +
        excerpt(source, at, column, style.bad, style)
      );
    });
  const sum = [
    failed && style.bad(`${failed} failed`),
    passed && style.good(`${passed} passed`),
  ].filter(Boolean);
  return `${lines.join("")}\n${sum.join(", ")} ${style.quiet(`in ${duration(ms)}`)}\n`;
}
const kinds = {
  native: "native program",
  app: "web page that works offline",
  desktop: "app",
  windows: "Windows app",
  macos: "macOS app, zipped",
  folder: "macOS app",
  android: "Android app",
  play: "bundle for Google Play",
  ios: "Xcode project, zipped",
  wasm: "WebAssembly module",
  lib: "shared library",
  header: "C header",
};
const next = {
  app: "Open it in a browser.",
  windows: "Start it on Windows 10 or 11.",
  macos: "Unpack it on a Mac with macOS 11 or later.",
  android: "Copy it to a phone with Android 10 or later and open it.",
  play: "Upload it in the Google Play Console.",
  ios: "Unpack it on a Mac and open the project in Xcode.",
};
export function buildReport({ dest, kind, bytes, ms, windows }, style) {
  if (!style.terminal) return `Built ${dest}\n`;
  const facts = [kinds[kind], bytes !== undefined && size(bytes), duration(ms)];
  const command = windows
    ? /[\\/]/.test(dest)
      ? dest
      : ".\\" + dest
    : dest.includes("/")
      ? dest
      : "./" + dest;
  const then =
    kind === "folder"
      ? `Start it with ${style.name("open " + command)}`
      : ["native", "desktop"].includes(kind)
        ? `Run it with ${style.name(command)}`
        : next[kind];
  return (
    `${style.good("Built")} ${style.strong(dest)}  ${style.quiet(facts.filter(Boolean).join(" · "))}\n` +
    (then ? `${then}\n` : "")
  );
}
export function newProject(folder, join, style) {
  const [main, greetings] = [
    join(folder, "main.yavr"),
    join(folder, "greetings.yavr"),
  ];
  if (!style.terminal) return `Created ${main} and ${greetings}\n`;
  const row = (left, right) =>
    `  ${style.name(left)}${" ".repeat(Math.max(2, 28 - left.length))}${right}\n`;
  return (
    `${style.good("Created")} ${style.strong(folder)}\n\n` +
    row("main.yavr", "the program") +
    row("greetings.yavr", "a module with a test") +
    `\n${style.strong("Next")}\n` +
    row("yavr " + main, "Run it") +
    row("yavr test " + main, "Run its test") +
    row("yavr build " + main, "Make a native program")
  );
}
export function doctorReport(report, style) {
  const { version, platform, compiler, found, wasmEngine } = report;
  const missing = "missing. Install GCC or Clang to use build.";
  if (!style.terminal)
    return `YAVR ${version} · ${platform}\nNative compiler ${compiler} ${found ? "found" : missing}\n`;
  const row = (left, good, right) =>
    `  ${left.padEnd(18)} ${(good ? style.good : style.odd)(good ? "ready" : "missing")}  ${right}\n`;
  return (
    `${style.strong("YAVR " + version)}  ${platform}\n\n` +
    row("Run and test", true, "yavr FILE.yavr") +
    row("Apps", true, "web, Windows, macOS, Android and iPhone") +
    (wasmEngine ? row("WebAssembly", true, wasmEngine) : "") +
    row(
      "Native programs",
      found,
      found
        ? `C compiler ${compiler}`
        : `No C compiler ${compiler}. Install GCC or Clang.`,
    )
  );
}
