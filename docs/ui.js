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
  ["Get started", "docs.html", "installation, hello world, node, setup, CLI"],
  [
    "Playground",
    "playground.html",
    "run examples in your browser, code editor",
  ],
  [
    "Compare functions",
    "./#compare",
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
