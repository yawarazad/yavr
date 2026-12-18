import { execute, compare, regression } from "./yavr.mjs?v=alpha3";
import { examples } from "./examples.mjs?v=alpha3";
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
const parts = /(\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|[a-zA-Z_][a-zA-Z_0-9]*|[0-9]+)/g;
function paint() {
  const value = editor.value,
    frag = document.createDocumentFragment();
  for (const part of (value + "\n").split(parts)) {
    if (!part) continue;
    const cls = part.startsWith("//")
      ? "comment"
      : part[0] === '"'
        ? "string"
        : keywords.has(part)
          ? "keyword"
          : /^[A-Z]/.test(part)
            ? "type"
            : /^[0-9]/.test(part)
              ? "number"
              : ["print", "main", "get", "range"].includes(part)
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
    score = el("#score"),
    generated = el("#generated");
  const initial = [left.value, right.value];
  let changes = [];
  function update() {
    const change = changes[Number(score.value)];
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
        el("#testcode").textContent = regression("passes", change, key);
        generated.hidden = false;
      };
    }
  }
  function review() {
    note.className = "";
    choice.hidden = true;
    try {
      const result = compare(left.value, right.value, "passes", 0, 100);
      changes = result.changes;
      note.textContent = changes.length + " of 101 scores changed.";
      if (!changes.length) {
        note.textContent += " Both versions agree for scores 0 through 100.";
        return;
      }
      const ticks = document.createElement("div");
      ticks.className = "ticks";
      ticks.setAttribute("aria-hidden", "true");
      const changed = new Set(changes.map((c) => c.input));
      for (let i = 0; i <= 100; i++) {
        const tick = document.createElement("span");
        if (changed.has(i)) tick.className = "hit";
        tick.title = String(i);
        ticks.append(tick);
      }
      note.append(ticks);
      score.replaceChildren(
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
  score.onchange = update;
  el("#compareBtn").onclick = review;
  el("#restore").onclick = () => {
    [left.value, right.value] = initial;
    review();
  };
  left.oninput = right.oninput = () => {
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
