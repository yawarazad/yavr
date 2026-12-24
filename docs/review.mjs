import { compare, regression, execute } from "./yavr.mjs?v=alpha25";
const el = (s) => document.querySelector(s);
const outcome = el("#outcome");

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
  outcome.hidden = true;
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
      el("#testcode").textContent = regression(func.value.trim(), change, key);
      outcome.hidden = true;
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
    if (!name) throw Error("Enter the function name shared by both versions.");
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
  outcome.hidden = false;
  try {
    outcome.textContent = execute(
      right.value + "\n\n" + el("#testcode").textContent,
      "test",
    );
    outcome.dataset.state = "pass";
  } catch (error) {
    outcome.textContent = error.message;
    outcome.dataset.state = "error";
  }
};
review();
