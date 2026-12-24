// On-page navigation and search stay local, including on the playground.
const menu = document.querySelector("#menu");
const links = document.querySelector("#navlinks");
function closeNav() {
  links.classList.remove("visible");
  menu.setAttribute("aria-expanded", "false");
}
menu.onclick = () => {
  menu.setAttribute("aria-expanded", String(links.classList.toggle("visible")));
};
links.onclick = closeNav;
const dialog = document.querySelector("#finder");
const field = dialog.querySelector("input");
const hits = dialog.querySelector("#hits");
const pages = [
  [
    "Native memory",
    "verification.html#memory",
    "memory, garbage collection, compiler, lifetime, native, benchmark",
  ],
  [
    "Test on Linux and WebAssembly",
    "verification.html",
    "verify, targets, wasm, native, doctor, replay, mismatch, tests, JSON, timings, benchmarks",
  ],
  [
    "Development roadmap",
    "roadmap.html",
    "features, phases, game, desktop, servers, mobile, progress, status",
  ],
  [
    "Language specification",
    "roadmap.html#spec",
    "spec, grammar, syntax, behaviour, roadmap",
  ],
  [
    "Download YAVR for Linux",
    "platforms.html#install",
    "install, CLI, standalone, tools, doctor, setup, build",
  ],
  [
    "WebAssembly and native libraries",
    "platforms.html#web",
    "wasm, shared, pub, functions, export, library",
  ],
  [
    "Play Signal or split a bill",
    "lab.html",
    "game, example, demo, WebAssembly, apps",
  ],
  [
    "Command inputs",
    "platforms.html#inputs",
    "input, options, flags, help, schema",
  ],
  [
    "AI coding tools",
    "tools.html",
    "assistant, editor, agent, llms.txt, model, project",
  ],
  [
    "Inspect project",
    "tools.html#inspect",
    "inspect, project, JSON, types, signatures, editor",
  ],
  [
    "Test results as JSON",
    "tools.html#check",
    "diagnostics, errors, agents, test --json",
  ],
  [
    "Text functions",
    "text.html#reference",
    "strings, trim, words, split, join, lower, upper, contains, replace, starts_with, ends_with",
  ],
  ["While loops", "text.html#while", "while, else if, condition, repeat"],
  ["Skip or stop", "text.html#control", "continue, break, loops, for, filter"],
  [
    "Safe integers",
    "text.html#parse",
    "parse_int, Option, invalid numbers, text",
  ],
  ["Make a URL slug", "playground.html#slug", "words, join, lower, text"],
  ["Get started", "docs.html", "installation, hello world, node, setup, CLI"],
  [
    "Playground",
    "playground.html",
    "run examples in your browser, code editor",
  ],
  [
    "Compare functions",
    "tools.html#compare",
    "AI review, differences and regression tests",
  ],
  [
    "Enums and exhaustive matching",
    "match.html",
    "match, cases, variants, E104",
  ],
  [
    "Option and safe list access",
    "match.html#option",
    "get, Some, None, empty lists",
  ],
  ["Result and errors", "match.html#result", "Ok, Err, typed errors, compass"],
  [
    "Propagating errors with ?",
    "match.html#propagation",
    "Result, Ok, Err, early return, recoverable errors",
  ],
  [
    "Find the first invalid line",
    "playground.html#readings",
    "readings, Result, stdin, InvalidLine, propagate",
  ],
  [
    "Names, numbers and text",
    "docs.html#code",
    "variables, assignment, print, strings",
  ],
  ["Start a project", "projects.html", "new, modules, files, starter, CLI"],
  [
    "Import a function",
    "projects.html#modules",
    "from, import, as, pub, enum, private, E107",
  ],
  [
    "Command-line arguments",
    "projects.html#arguments",
    "args, arg, int, str, numbers",
  ],
  ["Read standard input", "projects.html#input", "lines, stdin, pipe, text"],
  [
    "Two-file playground",
    "playground.html#welcome",
    "modules, greeting, download",
  ],
  [
    "Records and fields",
    "docs.html#records",
    "record, type, named fields, item, receipt",
  ],
  [
    "Maps and keys",
    "docs.html#maps",
    "map, dictionary, key, value, get, set, option",
  ],
  [
    "Read and write JSON",
    "docs.html#json",
    "parse_json, format_json, json_object, json_fields, json_items, JsonError, serialize",
  ],
  [
    "Summarize measurements",
    "playground.html#measurements",
    "JSON, array, total, input, line, column",
  ],
  [
    "Count words",
    "playground.html#frequency",
    "map, words, counts, frequency, text",
  ],
  [
    "Decimal arithmetic",
    "docs.html#decimals",
    "price, decimal, round, format_decimal, parse_decimal, precision, overflow",
  ],
  [
    "Round a service charge",
    "playground.html#prices",
    "prices, bill, split, decimal, cents",
  ],
  [
    "Floating point",
    "docs.html#floats",
    "Float, binary64, sqrt, parse_float, format_float, trunc, rounding, precision",
  ],
  [
    "Measure a diagonal",
    "playground.html#measure",
    "measurement, panel, height, width, distance, square root",
  ],
  [
    "Generic functions",
    "docs.html#generics",
    "type parameters, generics, infer, generic signature, first",
  ],
  [
    "Get the first item",
    "playground.html#first",
    "lists, generic, empty, Option, Some, None, Book",
  ],
  [
    "Print a receipt",
    "playground.html#receipt",
    "record, list, receipt, items, subtotal, field",
  ],
  ["Bindings and lists", "docs.html#values", "sum, len, cart, collections"],
  ["Functions", "docs.html#functions", "fn, double, parameters, returns"],
  [
    "Conditions and loops",
    "docs.html#decisions",
    "if, else, for, range, indentation",
  ],
  [
    "Optional types",
    "docs.html#types",
    "inference, let, var, ConsoleWrite, Int, Text",
  ],
  ["Run locally", "docs.html#local", "download, install, node, CLI"],
  ["Test a program", "docs.html#tests", "assert, test runner"],
  ["Automate comparisons", "docs.html#review", "JSON, CLI, AI, agents"],
  ["Compile native code", "docs.html#native", "C11, GCC, Clang, build"],
  [
    "Diagnostics",
    "docs.html#errors",
    "type checker, errors, E101, E102, E103, E105, E106",
  ],
  [
    "Benchmarks",
    "benchmarks.html",
    "performance, measurements, median, raw data",
  ],
  ["Releases", "releases.html", "alpha, download, changelog, roadmap"],
  ["Contribute", "docs.html#help", "GitHub, bug reports, open source"],
];
function results() {
  const words = field.value.toLowerCase().trim().split(/\s+/);
  hits.replaceChildren();
  for (const [name, url, info] of pages) {
    if (!words.every((w) => (name + " " + info).toLowerCase().includes(w)))
      continue;
    const a = document.createElement("a"),
      hint = document.createElement("span");
    a.href = url;
    a.textContent = name;
    hint.textContent = info;
    a.append(hint);
    hits.append(a);
  }
  if (!hits.childElementCount)
    hits.textContent = "No pages match. Try “match”, “build” or “test”.";
  hits.scrollTop = 0;
}
function find() {
  closeNav();
  field.value = "";
  results();
  dialog.showModal();
  field.focus();
}
document.querySelector("#search").onclick = find;
field.oninput = results;
dialog.querySelector("button").onclick = () => dialog.close();
dialog.onclick = (e) => {
  if (e.target === dialog || e.target.closest("a")) dialog.close();
};
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeNav();
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    find();
  }
  if (dialog.open && e.key === "Enter" && document.activeElement === field) {
    e.preventDefault();
    hits.querySelector("a")?.click();
  }
});
for (const btn of document.querySelectorAll("[data-copy]"))
  btn.onclick = async () => {
    const src = document.getElementById(btn.dataset.copy);
    const label = btn.querySelector("span");
    try {
      await navigator.clipboard.writeText(src.value ?? src.textContent);
      label.textContent = "Copied";
    } catch {
      if (src.select) src.select();
      label.textContent = "Select text";
    }
    setTimeout(() => (label.textContent = "Copy"), 1800);
  };

// Show the install command for this computer. Without scripts both are there.
const systems = [...document.querySelectorAll("[data-system]")];
function choose(system) {
  for (const button of systems)
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.system === system),
    );
  for (const row of document.querySelectorAll("[data-for]"))
    row.hidden = row.dataset.for !== system;
  reachable();
}
for (const button of systems) {
  button.hidden = false;
  button.onclick = () => choose(button.dataset.system);
}
if (systems.length)
  choose(/Windows/.test(navigator.userAgent) ? "windows" : "unix");
// Every block of code in the guides can be copied.
for (const pre of document.querySelectorAll(".prose pre")) {
  if (pre.closest(".editor, .copyable") || !pre.textContent.trim()) continue;
  const frame = document.createElement("div"),
    button = document.createElement("button");
  frame.className = "copyable";
  button.textContent = "Copy";
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(pre.textContent.trim() + "\n");
      button.textContent = "Copied";
    } catch {
      getSelection().selectAllChildren(pre);
      button.textContent = "Press Ctrl+C";
    }
    setTimeout(() => (button.textContent = "Copy"), 1800);
  };
  pre.replaceWith(frame);
  frame.append(pre, button);
}

// Keyboards can scroll only what they can reach.
function reachable() {
  for (const box of document.querySelectorAll(".prose pre, .install code"))
    if (box.scrollWidth > box.clientWidth) box.tabIndex = 0;
    else box.removeAttribute("tabindex");
}
addEventListener("resize", reachable);
document.fonts.ready.then(reachable);

// Keep links from older versions of the guide working.
if (location.hash === "#compare" && document.querySelector(".hero"))
  location.replace("tools.html#compare");
for (const button of document.querySelectorAll("[data-step]"))
  button.onclick = () => {
    for (const item of document.querySelectorAll("[data-step]"))
      item.setAttribute("aria-pressed", String(item === button));
    for (const panel of document.querySelectorAll("[data-panel]"))
      panel.hidden = panel.dataset.panel !== button.dataset.step;
  };
