import { prepareApp } from "./docs/app.mjs?v=rc2";
import { runtime } from "./app-runtime.mjs";
import { letterPath } from "./app-android.mjs";
import { appLabel, firstLetter } from "./app-parts.mjs";
// Write an app as one HTML file. It holds the program and everything needed
// to run it, and its policy lets it load or send nothing.
export const mark = `<meta name="generator" content="YAVR">`;
const style = `
:root { color-scheme: light dark; --line: #7a736c; --accent: #b93608; --on: #fff; }
@media (prefers-color-scheme: dark) { :root { --line: #9a938c; --accent: #ff9d66; --on: #1c1917; } }
* { box-sizing: border-box; }
body { margin: 0; background: Canvas; color: CanvasText; font: 17px/1.5 system-ui, sans-serif; }
main { max-width: 38rem; margin: 0 auto; padding: 2rem 1rem 4rem; outline: none; }
h1 { font-size: 1.8rem; line-height: 1.2; margin: 0; overflow-wrap: anywhere; }
p { margin: 0; overflow-wrap: anywhere; }
ul { list-style: none; margin: 0; padding: 0; }
li { padding: .35rem 0; }
[data-kind=Column] { display: grid; gap: 1.1rem; }
[data-kind=Row] { display: flex; gap: .6rem; align-items: center; }
[data-kind=Row] > [data-kind=Check], [data-kind=Row] > [data-kind=Note] { flex: 1; min-width: 0; }
form { display: flex; flex-wrap: wrap; gap: .6rem; align-items: end; }
[data-kind=Field] { display: grid; gap: .25rem; flex: 1 1 12rem; }
[data-kind=Check] { display: flex; gap: .7rem; align-items: center; min-height: 44px; overflow-wrap: anywhere; }
[data-kind=Check] span { min-width: 0; }
input:not([type=checkbox]) { font: inherit; width: 100%; min-height: 44px; padding: .4rem .7rem; border: 1px solid var(--line); border-radius: 8px; }
input[type=checkbox] { width: 1.4rem; height: 1.4rem; flex: none; accent-color: var(--accent); }
button { font: inherit; min-height: 44px; padding: .4rem 1rem; border: 1px solid var(--line); border-radius: 8px; background: none; color: inherit; cursor: pointer; }
[data-kind=Grid] { display: grid; gap: .6rem; grid-template-columns: repeat(var(--columns), minmax(0, 1fr)); }
[data-kind=Grid] > button { min-height: 64px; }
[data-kind=Row]:not(li > *) { flex-wrap: wrap; }
[data-kind=Drawing] { display: block; width: 100%; max-height: 75vh; object-fit: contain; border-radius: 8px; touch-action: none; user-select: none; }
button[aria-pressed=true] { background: var(--accent); border-color: var(--accent); color: var(--on); }
button[type=submit] { background: var(--accent); border-color: var(--accent); color: var(--on); }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
#problem { margin: 0; padding: .8rem 1rem; background: #8f1d1d; color: #fff; }
[hidden] { display: none !important; }
`;
// The program needs a browser from 2022 or later. Older ones cannot even read
// it, so this part uses only what every browser knows.
const old = `if (!Object.hasOwn) {
  var problem = document.getElementById("problem");
  problem.textContent = window.yavrAndroid
    ? "This app needs a newer Android System WebView. Update it in the Play Store, then open the app again."
    : "This app needs a newer browser. Update yours, then open the app again.";
  problem.hidden = false;
  document.getElementById("app").hidden = true;
}`;
export function appPage(project) {
  const { program, language } = prepareApp(project);
  const modules = {};
  for (const [file, unit] of program.units)
    if (file !== project.file && !unit.library)
      modules[file] = project.resolve(file);
  const data = JSON.stringify({
    source: project.source,
    file: project.file,
    modules,
  }).replaceAll("<", "\\u003c");
  const title = project.file.replace(/\.yavr$/, "");
  // The same letter as the icon of an installed app.
  const letter = letterPath(firstLetter(appLabel(title)));
  const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 21 21"><rect width="21" height="21" rx="4.5" fill="#b93608"/><path fill="#fff" d="${letter}"/></svg>`;
  return `<!doctype html>
<html${language ? ` lang="${language}"` : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${mark}
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">
<title>${title}</title>
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(icon)}">
<style>${style}</style>
</head>
<body>
<p id="problem" role="alert" hidden></p>
<main id="app" tabindex="-1"></main>
<noscript>Turn on JavaScript to use this app.</noscript>
<script>
${old}
</script>
<script type="application/json" id="program">${data}</script>
<script>
"use strict";
if (Object.hasOwn) {
${runtime}
}
</script>
</body>
</html>
`;
}
