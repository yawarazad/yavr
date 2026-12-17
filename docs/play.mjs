import { execute, compare, regression } from "./yavr.mjs?v=alpha2";
const examples = [
  'fn passes(score: Int) -> Bool {\n    return score >= 40\n}\n\ntest "40 passes" {\n    assert passes(40)\n}\ntest "39 fails" {\n    assert not passes(39)\n}\n',
  'fn main() -> Unit uses {ConsoleWrite} {\n    print("Hello, YAVR!")\n}\n',
  'fn total(values: List<Int>) -> Int {\n    var n = 0\n    for value in values {\n        n = n + value\n    }\n    return n\n}\n\ntest "sum" {\n    assert total([]) == 0\n    assert total([1, 2, 3]) == 6\n}\n',
];
const el = (s) => document.querySelector(s);
function reset() {
  el("#program").value = examples[el("#play select").selectedIndex];
  el("#run").textContent =
    el("#play select").selectedIndex === 1 ? "▶ Run" : "▶ Run tests";
  el("#output").textContent = "Ready to run.";
  el("#output").className = "";
}
el("#reset").onclick = el("#play select").onchange = reset;
el("#run").onclick = () => {
  const out = el("#output");
  out.className = "";
  try {
    out.textContent =
      execute(
        el("#program").value,
        el("#play select").selectedIndex === 1 ? "run" : "test",
      ) || "Finished.";
  } catch (e) {
    out.className = "bad";
    out.textContent =
      e.code === "T001"
        ? e.message
        : (e.code || "Error") + " · line " + (e.line || 1) + " · " + e.message;
  }
};
reset();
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
  const sel = el("#play select");
  examples[3] = right.value + "\n\n" + el("#testcode").textContent + "\n";
  if (sel.length === 3) sel.add(new Option("review.yavr"));
  sel.selectedIndex = 3;
  reset();
  el("#run").click();
  el("#play").scrollIntoView();
};
review();
