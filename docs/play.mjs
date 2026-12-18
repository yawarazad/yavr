import { execute, compare, regression } from "./yavr.mjs?v=alpha5";
import { examples } from "./examples.mjs?v=alpha5";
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
  "from import as fn pub enum match let var if else uses return test assert for in and or not true false".split(
    " ",
  ),
);
const parts =
  /(\/\/[^\n]*|#[^\n]*|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|[a-zA-Z_][a-zA-Z_0-9]*|[0-9]+)/g;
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
          : keywords.has(part)
            ? "keyword"
            : /^[A-Z]/.test(part)
              ? "type"
              : /^[0-9]/.test(part)
                ? "number"
                : [
                      "print",
                      "main",
                      "get",
                      "range",
                      "sum",
                      "len",
                      "str",
                      "int",
                      "arg",
                      "args",
                      "lines",
                    ].includes(part)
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
  out.dataset.state = state;
  el("#status").textContent =
    state === "pass" ? "Success" : state === "error" ? "Error" : "Ready";
  el("#status").dataset.state = state;
}
const entry = "main.yavr";
const lab = !el("#compareBtn");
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
    const output = execute(
      {
        source: files.get(entry),
        file: entry,
        modules,
        args,
        input: inputField.value,
      },
      modes.value,
    );
    show(output.trimEnd() || "Finished.", "pass");
  } catch (e) {
    if (e.file && files.has(e.file) && e.file !== project.active)
      setActive(e.file);
    const where = files.size > 1 && e.file ? e.file + " · " : "";
    show(
      e.code === "T001"
        ? e.message
        : (e.code || "Error") +
            " · " +
            where +
            "line " +
            (e.line || 1) +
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
  current = name;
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
  modes.value = project.mode;
  argsField.value = project.argsText;
  inputField.value = project.input;
  inputs.hidden = !lab && !examples[name].args && !examples[name].input;
  inputs.open = project.open;
  newFile.hidden = true;
  setActive(project.active);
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
el("#saveProject").onclick = async () => {
  try {
    const { files } = project,
      name = current;
    const multi = files.size > 1;
    const data = multi
      ? (await import("./zip.mjs?v=alpha5")).projectZip(files)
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
  if (/\b(arg|args|lines)\s*\(/.test(editor.value)) inputs.hidden = false;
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
select.onchange = () => {
  load(select.value);
  if (!el("#compareBtn")) history.replaceState(null, "", "#" + current);
};
modes.onchange = () => show("Run to see the result.", "ready");
run.onclick = runCode;
el("#reset").onclick = () => load(current, true);
load(current, true);
addEventListener("hashchange", () => {
  const name = location.hash.slice(1);
  if (names.includes(name)) {
    load(name);
    if (!el("#compareBtn")) el("#play").scrollIntoView({ block: "nearest" });
  }
});

if (el("#compareBtn")) {
  const left = el("#before"),
    right = el("#after"),
    note = el("#comparison");
  const choice = el("#choice"),
    changed = el("#changed"),
    generated = el("#generated");
  const func = el("#func"),
    lo = el("#lo"),
    hi = el("#hi");
  const fields = [left, right, func, lo, hi];
  const initial = fields.map((f) => f.value);
  let changes = [];
  function update() {
    const change = changes[Number(changed.value)];
    generated.hidden = true;
    el("#question").textContent = "Which answer should the test expect?";
    for (const [id, key] of [
      ["#old", "before"],
      ["#new", "after"],
    ]) {
      const button = el(id);
      button.textContent =
        (key === "before" ? "Original" : "Edit") + " · " + change[key];
      button.onclick = () => {
        el("#testcode").textContent = regression(
          func.value.trim(),
          change,
          key,
        );
        generated.hidden = false;
      };
    }
  }
  function review() {
    note.className = "";
    choice.hidden = true;
    try {
      const from = lo.valueAsNumber,
        to = hi.valueAsNumber;
      const name = func.value.trim();
      if (!name)
        throw Error("Enter the function name shared by both versions.");
      const result = compare(left.value, right.value, name, from, to);
      changes = result.changes;
      note.textContent =
        changes.length +
        " of " +
        result.checked +
        (result.checked === 1 ? " answer changed." : " answers changed.");
      if (!changes.length) {
        note.textContent += " Both versions agree on this range.";
        return;
      }
      const ticks = document.createElement("div");
      ticks.style.gridTemplateColumns =
        "repeat(" + Math.min(100, result.checked) + ", 1fr)";
      ticks.className = "ticks";
      ticks.setAttribute("aria-hidden", "true");
      const differences = new Set(changes.map((c) => c.input));
      for (let i = from; i <= to; i++) {
        const tick = document.createElement("span");
        if (differences.has(i)) tick.className = "hit";
        tick.title = String(i);
        ticks.append(tick);
      }
      note.append(ticks);
      changed.replaceChildren(
        ...changes.map((c, i) => new Option(String(c.input), String(i))),
      );
      choice.hidden = false;
      update();
    } catch (e) {
      note.className = "bad";
      note.textContent =
        (e.side === "after" ? "Edit · " : "") +
        (e.line ? "line " + e.line + " · " : "") +
        e.message;
    }
  }
  changed.onchange = update;
  el("#compareBtn").onclick = review;
  el("#restore").onclick = () => {
    fields.forEach((field, i) => (field.value = initial[i]));
    review();
  };
  for (const field of fields)
    field.oninput = () => {
      note.className = "";
      choice.hidden = true;
      note.textContent = "Run the comparison again to check this edit.";
    };

  el("#send").onclick = () => {
    examples.review = {
      source: right.value + "\n\n" + el("#testcode").textContent,
      mode: "test",
    };
    if (!select.querySelector("[value=review]"))
      select.add(new Option("review.yavr", "review"));
    load("review", true);
    el("#play").scrollIntoView({ block: "center" });
  };
  review();
}
