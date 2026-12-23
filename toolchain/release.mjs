// One command owns every fact that used to be copied by hand.
//   node toolchain/release.mjs                    refresh generated text
//   node toolchain/release.mjs 0.1.0-alpha.18     start a new version
//   node toolchain/release.mjs --check            fail if anything is stale
// package.json holds the version, docs/standard.mjs the built-in signatures
// and examples/ the programs shown in the playground.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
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
const pattern = /^\d+\.\d+\.\d+-alpha\.\d+$/;
let { version } = JSON.parse(readFileSync(resolve(root, "package.json")));
if (argument && !check) {
  if (!pattern.test(argument)) throw Error("Use a version like 0.1.0-alpha.18");
  version = argument;
  update("package.json", (s) =>
    s.replace(/"version": "[^"]+"/, `"version": "${version}"`),
  );
}
const tag = "alpha" + version.split(".").at(-1);

// Pages and modules carry the version in their addresses so that a browser
// never mixes files from two releases.
const versioned = [
  "cli.mjs",
  "compiler.mjs",
  "cross.mjs",
  "lsp.mjs",
  "native.mjs",
  "packages.mjs",
  ...readdirSync(resolve(root, "docs"))
    .filter((name) => /\.(html|mjs|js)$/.test(name))
    .map((name) => "docs/" + name),
];
for (const file of versioned)
  update(file, (s) => s.replace(/\?v=alpha\d+/g, "?v=" + tag));
// Extension versions have three plain numbers. Alpha 19 is 0.1.19.
update("editors/vscode/package.json", (s) =>
  s.replace(/"version": "[^"]+"/, `"version": "0.1.${tag.slice(5)}"`),
);
// These files describe only the current version.
for (const file of [
  "cli.mjs",
  "README.md",
  "SPEC.md",
  "docs/llms.txt",
  "docs/platforms.html",
  "docs/index.html",
  "toolchain/README.txt",
])
  update(file, (s) => s.replace(/0\.1\.0-alpha\.\d+/g, version));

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
