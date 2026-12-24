import { execute, prepare } from "./yavr.mjs?v=rc2";
import { builtins } from "./standard.mjs?v=rc2";
import { examples } from "./examples.mjs?v=rc2";
const el = (s) => document.querySelector(s);
const editor = el("#program"),
  select = el("#examples"),
  out = el("#output"),
  run = el("#run");
const highlighted = el("#highlighted");
const gutter = el("#gutter");
const modes = el("#mode");
const drafts = new Map();
const names = Object.keys(examples);
let current = names.includes(location.hash.slice(1))
  ? location.hash.slice(1)
  : select.value;
const keywords = new Set(
  "input from import as fn pub enum record match let var if else while break continue uses return test assert for in and or not true false".split(
    " ",
  ),
);
const parts =
  /(\/\/[^\n]*|#[^\n]*|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|[a-zA-Z_][a-zA-Z_0-9]*|[0-9]+(?:\.[0-9]+)?(?:(?:[eE][+-]?[0-9]+)?f\b)?|\?)/g;
function paint() {
  const value = editor.value,
    frag = document.createDocumentFragment();
  for (const part of (value + "\n").split(parts)) {
    if (!part) continue;
    const cls =
      part.startsWith("//") || part.startsWith("#")
        ? "comment"
        : part[0] === '"' || part[0] === "'"
          ? "string"
          : keywords.has(part) || part === "?"
            ? "keyword"
            : /^[A-Z]/.test(part)
              ? "type"
              : /^[0-9]/.test(part)
                ? "number"
                : [
                      "print",
                      "main",
                      "get",
                      "set",
                      "append",
                      "slice",
                      "remove",
                      "range",
                      "sum",
                      "max",
                      "min",
                      "abs",
                      "len",
                      "str",
                      "int",
                      "arg",
                      "args",
                      "lines",
                    ].includes(part) || builtins.has(part)
                  ? "function"
                  : "";
    if (!cls) {
      frag.append(part);
      continue;
    }
    const token = document.createElement("span");
    token.className = cls;
    token.textContent = part;
    frag.append(token);
  }
  highlighted.replaceChildren(frag);
  gutter.textContent = Array.from(
    { length: value.split("\n").length },
    (_, i) => i + 1,
  ).join("\n");
  scroll();
}
function scroll() {
  highlighted.style.transform =
    "translate(" + -editor.scrollLeft + "px," + -editor.scrollTop + "px)";
  gutter.style.transform = "translateY(" + -editor.scrollTop + "px)";
}
function show(text, state) {
  out.textContent = text;
  out.scrollTop = 0;
  out.dataset.state = state;
  el("#status").textContent =
    state === "pass" ? "Success" : state === "error" ? "Error" : "Ready";
  el("#status").dataset.state = state;
}
const entry = "main.yavr";
const lab = Boolean(el(".labgrid"));
const argsField = el("#arguments"),
  inputField = el("#stdin");
const newFile = el("#newFile"),
  moduleName = el("#moduleName");
const inputs = el("#inputs");
let project;
function ready() {
  show("Run to see the result.", "ready");
}
function setActive(file) {
  project.active = file;
  editor.value = project.files.get(file);
  editor.scrollTop = editor.scrollLeft = 0;
  el("#files").hidden = !lab && project.files.size === 1;
  el("#addFile").hidden = !lab || project.files.size >= 32;
  el("#saveProject").hidden = !lab;
  el("#tabs").replaceChildren(
    ...Array.from(project.files.keys(), (name) => {
      const btn = document.createElement("button");
      btn.textContent = name;
      btn.setAttribute("aria-pressed", String(name === file));
      btn.onclick = () => {
        setActive(name);
        editor.focus();
      };
      return btn;
    }),
  );
  const currentTab = el('#tabs [aria-pressed="true"]');
  if (currentTab) el("#tabs").scrollLeft = currentTab.offsetLeft - 8;
  paint();
}
function runCode() {
  const { files } = project;
  const args = argsField.value ? argsField.value.split("\n") : [];
  if (args.at(-1) === "") args.pop();
  const modules = Object.fromEntries(files);
  delete modules[entry];
  try {
    const request = {
      source: files.get(entry),
      file: entry,
      modules,
      args,
      input: inputField.value,
    };
    const output =
      modes.value === "inspect-json"
        ? JSON.stringify(prepare(request).inspect(), null, 2)
        : execute(request, modes.value);
    const notes =
      modes.value === "inspect-json"
        ? []
        : prepare(request).warnings.map(
            (w) =>
              `Warning · ${files.size > 1 && w.file ? w.file + " · " : ""}line ${w.line} · ${w.message}`,
          );
    show(
      [output.trimEnd() || "Finished.", notes.join("\n")]
        .filter(Boolean)
        .join("\n\n"),
      "pass",
    );
  } catch (e) {
    if (e.file && files.has(e.file) && e.file !== project.active)
      setActive(e.file);
    const where = files.size > 1 && e.file ? e.file + " · " : "";
    const many = (e.errors ?? []).slice(0, 20);
    show(
      e.code === "T001"
        ? e.message
        : many.length > 1
          ? many
              .map(
                ({ file, line, column, code, message }) =>
                  `${code} · ${files.size > 1 ? file + " · " : ""}line ${line}, column ${column} · ${message}`,
              )
              .join("\n")
          : (e.code || "Error") +
            " · " +
            where +
            "line " +
            (e.line || 1) +
            (e.column ? ", column " + e.column : "") +
            " · " +
            e.message,
      "error",
    );
  }
}
function load(name, reset = false) {
  if (project)
    Object.assign(project, {
      mode: modes.value,
      argsText: argsField.value,
      input: inputField.value,
      open: inputs.open,
    });
  const firstLoad = !project;
  current = name;
  if (!lab) el("#expand").href = "playground.html#" + name;
  if (reset || !drafts.has(name)) {
    const {
      source,
      mode,
      modules = {},
      args = [],
      input = "",
    } = examples[name];
    drafts.set(name, {
      files: new Map([[entry, source], ...Object.entries(modules)]),
      active: entry,
      mode,
      argsText: args.join("\n"),
      input,
      open: Boolean(args.length || input),
    });
  }
  project = drafts.get(name);
  select.value = name;
  for (const link of document.querySelectorAll(".labgrid aside a[href^='#']")) {
    if (link.hash === "#" + name) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
  const requested = new URLSearchParams(location.search).get("mode");
  if (
    firstLoad &&
    lab &&
    ["inspect", "inspect-json", "check", "test"].includes(requested)
  ) {
    project.mode = requested;
    project.open = false;
  }
  modes.value = project.mode;
  argsField.value = project.argsText;
  inputField.value = project.input;
  inputs.hidden = !lab && !examples[name].args && !examples[name].input;
  inputs.open = project.open;
  newFile.hidden = true;
  setActive(project.active);
  if (!firstLoad) syncView();
  runCode();
}
el("#addFile").onclick = () => {
  newFile.hidden = false;
  moduleName.value = "";
  moduleName.setCustomValidity("");
  moduleName.focus();
};
el("#cancelFile").onclick = () => {
  newFile.hidden = true;
  el("#addFile").focus();
};
moduleName.oninput = () => moduleName.setCustomValidity("");
moduleName.onkeydown = (e) => {
  if (e.key === "Escape") el("#cancelFile").click();
};
newFile.onsubmit = (e) => {
  e.preventDefault();
  const file = moduleName.value + ".yavr";
  if (project.files.has(file)) {
    moduleName.setCustomValidity("That file already exists.");
    moduleName.reportValidity();
    return;
  }
  project.files.set(file, "");
  newFile.hidden = true;
  setActive(file);
  editor.focus();
  ready();
};
if (lab)
  el("#wasm").onclick = async () => {
    const { files } = project;
    const name = current;
    const modules = Object.fromEntries(files);
    delete modules[entry];
    const source = files.get(entry);
    try {
      const { emitWasm } = await import("./wasm.mjs?v=rc2");
      const bytes = emitWasm({ source, file: entry, modules });
      if (!WebAssembly.validate(bytes))
        throw Error("This browser could not validate the module.");
      const blob = new Blob([bytes], { type: "application/wasm" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name + ".wasm";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      show("Built " + a.download + " · " + bytes.byteLength + " bytes", "pass");
    } catch (e) {
      show(
        (e.code || "Error") +
          " · " +
          (e.file || entry) +
          " · line " +
          (e.line || 1) +
          " · " +
          e.message,
        "error",
      );
    }
  };
el("#saveProject").onclick = async () => {
  try {
    const { files } = project,
      name = current;
    const multi = files.size > 1;
    const data = multi
      ? (await import("./zip.mjs?v=rc2")).projectZip(files)
      : new Blob([files.get(entry)], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(data);
    a.download = name + (multi ? ".zip" : ".yavr");
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  } catch (e) {
    show("Could not download this project. " + e.message, "error");
  }
};
argsField.oninput = inputField.oninput = ready;
editor.onscroll = scroll;
editor.oninput = () => {
  project.files.set(project.active, editor.value);
  if (/\b(arg|args|lines)\s*\(|^input\s+/m.test(editor.value))
    inputs.hidden = false;
  paint();
  ready();
};
editor.onkeydown = (e) => {
  if (
    e.key === "Enter" &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.altKey &&
    !e.isComposing
  ) {
    const line = editor.value
      .slice(0, editor.selectionStart)
      .split("\n")
      .at(-1);
    const pad =
      line.match(/^[ \t]*/)[0] + (/[:{]\s*$/.test(line) ? "    " : "");
    if (pad && editor.value.length + pad.length + 1 <= editor.maxLength) {
      e.preventDefault();
      if (!document.execCommand("insertText", false, "\n" + pad)) {
        editor.setRangeText(
          "\n" + pad,
          editor.selectionStart,
          editor.selectionEnd,
          "end",
        );
        editor.oninput();
      }
    }
  }
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    runCode();
  }
};
// Share the selected example and view, never the local code or input.
function syncView() {
  if (!lab) return;
  const url = new URL(location.href);
  url.hash = current;
  if (modes.value === "run") url.searchParams.delete("mode");
  else url.searchParams.set("mode", modes.value);
  history.replaceState(null, "", url);
}
select.onchange = () => load(select.value);
modes.onchange = () => {
  syncView();
  ready();
};
run.onclick = runCode;
el("#reset").onclick = () => load(current, true);
// Someone can type before this script has arrived. Keep what they wrote.
const { value: early, defaultValue, selectionStart, selectionEnd } = editor;
load(current, true);
if (early !== defaultValue) {
  editor.value = early;
  editor.setSelectionRange(selectionStart, selectionEnd);
  editor.oninput();
}
run.disabled = false;
addEventListener("hashchange", () => {
  const name = location.hash.slice(1);
  if (names.includes(name)) {
    load(name);
    if (lab) el("#play").scrollIntoView({ block: "nearest" });
  }
});
