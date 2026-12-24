// One command owns every fact that used to be copied by hand.
//   node toolchain/release.mjs                    refresh generated text
//   node toolchain/release.mjs 1.0.0-rc.2         start a new version
//   node toolchain/release.mjs --check            fail if anything is stale
// package.json holds the version, docs/standard.mjs the built-in signatures
// and examples/ the programs shown in the playground.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { examples } from "../docs/examples.mjs";
import {
  collectionFunctions,
  decimalFunctions,
  floatFunctions,
  hostFunctions,
  jsonFunctions,
  textFunctions,
  timeFunctions,
} from "../docs/standard.mjs";
import { showType } from "../docs/types.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [argument] = process.argv.slice(2);
const check = argument === "--check";
const stale = [];
function update(file, change) {
  const path = resolve(root, file);
  const before = readFileSync(path, "utf8"),
    after = change(before);
  if (before === after) return;
  stale.push(file);
  if (!check) writeFileSync(path, after);
}
const pattern = /^(\d+\.\d+\.\d+)(?:-(?:alpha|rc)\.(\d+))?$/;
let { version } = JSON.parse(readFileSync(resolve(root, "package.json")));
let before = version;
if (argument && !check) {
  if (!pattern.test(argument))
    throw Error("Use a version like 1.0.0-rc.2 or 1.0.1");
  before = version;
  version = argument;
  update("package.json", (s) =>
    s.replace(/"version": "[^"]+"/, `"version": "${version}"`),
  );
}
const [, numbers, step] = pattern.exec(version);
const tag = version.includes("-")
  ? version.split("-")[1].replace(".", "")
  : numbers;

// Pages and modules carry the version in their addresses so that a browser
// never mixes files from two releases.
const versioned = [
  "app-page.mjs",
  "cli.mjs",
  "compiler.mjs",
  "console.mjs",
  "cross.mjs",
  "lsp.mjs",
  "native.mjs",
  "packages.mjs",
  ...readdirSync(resolve(root, "docs"))
    .filter((name) => /\.(html|mjs|js)$/.test(name))
    .map((name) => "docs/" + name),
];
for (const file of versioned)
  update(file, (s) =>
    s.replace(/\?v=(?:alpha\d+|rc\d+|\d+\.\d+\.\d+)/g, "?v=" + tag),
  );
// Extension versions have three plain numbers. Alpha 19 is 0.1.19 and the
// first candidate for 1.0 is 0.9.1.
const extension = version.includes("-rc.") ? "0.9." + step : numbers;
update("editors/vscode/package.json", (s) =>
  s.replace(/"version": "[^"]+"/, `"version": "${extension}"`),
);
update("docs/tools.html", (s) =>
  s.replace(/yavr-vscode-\d+\.\d+\.\d+/g, `yavr-vscode-${extension}`),
);
// These files describe only the current version.
for (const file of [
  "cli.mjs",
  "README.md",
  "SPEC.md",
  "docs/llms.txt",
  "docs/platforms.html",
  "docs/install.sh",
  "docs/install.ps1",
  "docs/index.html",
  "toolchain/README.txt",
  "toolchain/README-windows.txt",
  "toolchain/README-macos.txt",
])
  update(file, (s) =>
    s
      .replaceAll(before, version)
      .replace(/\b\d+\.\d+\.\d+-(?:alpha|rc)\.\d+\b/g, version),
  );

const exampleFile = (name) =>
  "examples/" +
  ({
    welcome: "hello_app/main",
    repeat: "commands/repeat",
    split: "portable/split",
    signal: "portable/signal",
    calculator: "programs/calculator",
    logs: "programs/logs",
    adventure: "programs/adventure",
  }[name] ?? name) +
  ".yavr";
const text = (file) => readFileSync(resolve(root, file), "utf8").trimEnd();
update("docs/examples.mjs", () => {
  const fresh = {};
  for (const [name, example] of Object.entries(examples)) {
    fresh[name] = { ...example, source: text(exampleFile(name)) };
    if (example.modules)
      fresh[name].modules = Object.fromEntries(
        Object.keys(example.modules).map((file) => [
          file,
          text("examples/hello_app/" + file),
        ]),
      );
  }
  return (
    "// Generated from examples/ by toolchain/release.mjs.\nexport const examples = " +
    JSON.stringify(fresh, null, 2) +
    ";\n"
  );
});

const signature = ([name, [params, result]]) =>
  `${name}(${params
    .map((p) => (Array.isArray(p) ? p.join(" or ") : showType(p)))
    .join(", ")}) -> ${showType(result)}`;
const groups = {
  Everywhere: [
    "len(Text or List<T> or Map<Text,T>) -> Int",
    "sum(List<N>) -> N, where N is Int, Decimal or Float",
    "max(N, N) or max(List<N>) -> N, where N is Int, Decimal, Float or Text",
    "min(N, N) or min(List<N>) -> N, where N is Int, Decimal, Float or Text",
    "abs(N) -> N, where N is Int, Decimal or Float",
    "str(Int or Decimal or Float or Bool or Text) -> Text",
    "int(Text) -> Int",
  ],
  Text: [...textFunctions].map(signature),
  Collections: [...collectionFunctions].map(signature),
  Decimal: [...decimalFunctions].map(signature),
  Float: [...floatFunctions].map(signature),
  JSON: [...jsonFunctions].map(signature),
  "Dates and time": [...timeFunctions].map(signature),
  "Entry script only": [
    "args() -> List<Text>",
    "arg(Int, Text) -> Text",
    "lines() -> List<Text>",
    ...[...hostFunctions].map(signature),
  ],
  Methods: [
    "list[Int] -> T",
    "map[Text] -> T",
    "list.get(Int) -> Option<T>",
    "list.get(Int, T) -> T",
    "list.set(Int, T) -> List<T>",
    "list.append(T) -> List<T>",
    "list.slice(Int, Int) -> List<T>",
    "map.get(Text) -> Option<T>",
    "map.get(Text, T) -> T",
    "map.set(Text, T) -> Map<Text,T>",
    "map.remove(Text) -> Map<Text,T>",
    "text.slice(Int, Int) -> Text",
  ],
};
const between = (s, body) => {
  const parts = s.split(/(<!-- \/?built-ins -->)/);
  if (parts.length !== 5) throw Error("Expected one built-ins section");
  parts[2] = "\n" + body + "\n";
  return parts.join("");
};
const escape = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
update("docs/llms.txt", (s) =>
  between(
    s,
    Object.entries(groups)
      .map(
        ([name, items]) =>
          `- ${name}: ${items.map((i) => "`" + i + "`").join(", ")}`,
      )
      .join("\n"),
  ),
);
update("docs/docs.html", (s) =>
  between(
    s,
    Object.entries(groups)
      .map(
        ([name, items]) =>
          `          <h3>${name}</h3>\n          <pre><code>${items.map(escape).join("\n")}</code></pre>`,
      )
      .join("\n"),
  ),
);
// The iPhone app is built by Xcode, so its sources travel as they are.
update(
  "app-ios-shell.mjs",
  () =>
    "// Generated from toolchain/ios/ by toolchain/release.mjs.\n" +
    Object.entries({ program: "main.m", project: "project.pbxproj" })
      .map(
        ([name, file]) =>
          `export const ${name} =\n  ${JSON.stringify(text("toolchain/ios/" + file) + "\n")};\n`,
      )
      .join(""),
);
// Everything an app needs in the browser, joined into one script.
update("app-runtime.mjs", () => {
  const seen = new Map(),
    out = [];
  function include(file) {
    if (seen.has(file)) return seen.get(file);
    const names = [];
    const code = text("docs/" + file)
      .replace(
        /^import \{([\w,\s]+)\} from "\.\/([\w.-]+)[^"]*";$/gm,
        (_, list, from) => `const {${list}} = ${include(from)};`,
      )
      .replace(/^export (?=(?:const|function) (\w+))/gm, (_, name) => {
        names.push(name);
        return "";
      });
    if (/^(import|export)\b/m.test(code) || /<\/script|<!--/i.test(code))
      throw Error(`Cannot include ${file} in an app`);
    const name = "module" + seen.size;
    seen.set(file, name);
    out.push(`const ${name} = (() => {\n${code}\nreturn {${names}};\n})();`);
    return name;
  }
  const app = include("app.mjs");
  out.push(`${app}.mount(document);`);
  return (
    "// Generated from docs/app.mjs by toolchain/release.mjs.\nexport const runtime =\n  " +
    JSON.stringify(out.join("\n")) +
    ";\n"
  );
});
const { appPage } = await import("../app-page.mjs");
for (const path of [
  "apps/tasks",
  "apps/bounce",
  "portable/lamps",
  "portable/bill",
]) {
  const [folder, name] = path.split("/");
  const read = (file) => {
    const path = resolve(root, "examples", folder, file);
    return existsSync(path) ? readFileSync(path, "utf8") : undefined;
  };
  update(`docs/apps/${name}.html`, () =>
    appPage({
      source: read(name + ".yavr"),
      file: name + ".yavr",
      resolve: read,
    }),
  );
}
if (check && stale.length) {
  console.error(
    "Run node toolchain/release.mjs to refresh " + stale.join(", "),
  );
  process.exitCode = 1;
} else
  console.log(
    check
      ? `${version} is consistent`
      : `${version} · updated ${stale.length} files`,
  );
