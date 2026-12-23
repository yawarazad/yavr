const task = document.querySelector("#task"),
  metric = document.querySelector("#metric"),
  body = document.querySelector("tbody"),
  hint = document.querySelector("#highlight");
const labels = {
  bytes: "Generate 1,000,000 bytes and sum those with the high bit set.",
  recursion: "Compute Fibonacci(28) by direct recursion, without caching.",
  gcd: "Sum gcd(i, 65,535) for i from 1 through 50,000.",
  startup:
    "Launch a process and compute Fibonacci(8). This mostly measures startup.",
};
function make(tag, text) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  return e;
}
try {
  const data = await (await fetch("alpha6.json?v=alpha19")).json();
  function render() {
    const k = task.value;
    const rows = Object.entries(data.languages)
      .map(([name, row]) => ({ name, ...row, ms: row[metric.value][k] }))
      .sort((a, b) => a.ms - b.ms);
    document.querySelector("#description").textContent =
      labels[k] +
      " The verified answer is " +
      data.answers[k].toLocaleString("en-US") +
      ".";
    hint.textContent =
      "YAVR native · " +
      rows.find((r) => r.name === "YAVR").ms.toFixed(3) +
      " ms";
    body.replaceChildren();
    for (const row of rows) {
      const tr = make("tr"),
        label = make("th"),
        details = make("details");
      label.scope = "row";
      if (row.name === "YAVR") tr.className = "selected";
      details.append(
        make("summary", row.name),
        make("p", row.version),
        make(
          "code",
          (row.build ? row.build + "\n" : "") + row.run + " " + data.cases[k],
        ),
      );
      label.append(details);
      const bar = make("td"),
        fill = make("div");
      bar.className = "bars";
      fill.style.width = (row.ms / rows.at(-1).ms) * 100 + "%";
      bar.append(fill);
      tr.append(label, make("td", row.ms.toFixed(3)), bar);
      body.append(tr);
    }
  }
  task.onchange = metric.onchange = render;
  render();
} catch {
  task.disabled = metric.disabled = true;
  hint.textContent =
    "Offline view · Median byte filtering times. Download the raw data below for other workloads.";
}
