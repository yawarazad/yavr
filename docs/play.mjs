import { execute, compare, regression } from "./yavr.mjs?v=alpha4";
import { examples } from "./examples.mjs?v=alpha4";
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
  "fn pub enum match let var if else uses return test assert for in and or not true false".split(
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
                : ["print", "main", "get", "range", "sum", "len"].includes(part)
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
function runCode() {
  try {
    show(execute(editor.value, modes.value).trimEnd() || "Finished.", "pass");
  } catch (e) {
    show(
      e.code === "T001"
        ? e.message
        : (e.code || "Error") + " · line " + (e.line || 1) + " · " + e.message,
      "error",
    );
  }
}
function load(name, reset = false) {
  if (!reset || name !== current)
    drafts.set(current, { source: editor.value, mode: modes.value });
  current = name;
  if (reset) drafts.delete(name);
  const { source, mode } = drafts.get(name) || examples[name];
  select.value = name;
  editor.value = source;
  modes.value = mode;
  editor.scrollTop = editor.scrollLeft = 0;
  paint();
  runCode();
}
editor.onscroll = scroll;
editor.oninput = () => {
  paint();
  show("Run to see the result.", "ready");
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
