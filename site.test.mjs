import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { examples } from "./docs/examples.mjs";
import { execute } from "./docs/yavr.mjs";

const read = (name) => readFileSync("docs/" + name, "utf8");
const base = new URL("https://yavr.in/");
const pages = new Map(
  readdirSync("docs")
    .filter((name) => name.endsWith(".html"))
    .map((name) => [name, read(name)]),
);
const urlFor = (name) =>
  new URL(name === "index.html" ? "./" : name, base).href;

test("canonical links, structured metadata and sitemap agree", () => {
  const urls = [...read("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    (m) => m[1],
  );
  const titles = new Set(),
    descriptions = new Set();
  assert.deepEqual(urls.sort(), [...pages.keys()].map(urlFor).sort());
  for (const [name, html] of pages) {
    const canonical = urlFor(name);
    const meta = JSON.parse(
      html.match(
        /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
      )[1],
    );
    assert.equal(meta.url, canonical);
    assert.equal(meta.name, html.match(/<title>(.*?)<\/title>/s)[1].trim());
    assert.equal(
      meta.description,
      html.match(/name="description"\s+content="([^"]+)"/)[1],
    );
    assert.ok(html.includes('rel="canonical" href="' + canonical + '"'));
    assert.ok(html.includes('property="og:url" content="' + canonical + '"'));
    assert.equal((html.match(/<h1\b/g) || []).length, 1);
    assert.doesNotMatch(html, /noindex/i);
    titles.add(meta.name);
    descriptions.add(meta.description);
  }
  assert.equal(titles.size, pages.size);
  assert.equal(descriptions.size, pages.size);
});

test("every internal link, section, playground hash and page asset exists", () => {
  for (const [name, html] of pages) {
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(ids.length, new Set(ids).size, name);
    for (const [, ref] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      const url = new URL(ref, urlFor(name));
      if (url.origin !== base.origin) continue;
      assert.ok(url.href.startsWith(base.href), name + " " + ref);
      const path = url.pathname.slice(base.pathname.length) || "index.html";
      assert.ok(existsSync("docs/" + path), name + " " + path);
      if (!url.hash) continue;
      const anchor = url.hash.slice(1);
      if (path === "playground.html" && Object.hasOwn(examples, anchor))
        continue;
      assert.ok(
        pages.get(path)?.includes('id="' + anchor + '"'),
        name + " " + ref,
      );
    }
  }
});

test("playground uses the CLI examples verbatim and they run in their default modes", () => {
  const expected = {
    signal:
      "PASS corners flip three lamps\nPASS a second tap undoes the first\nPASS one move solves level one",
    split:
      "PASS three people share ten dollars\nPASS tip rounds half a cent up",
    repeat: "ADA\nADA",
    hello: "Hello, world!",
    double: "1 doubled is 2\n2 doubled is 4\n3 doubled is 6",
    greet: "Hello, Ada!\nHello, Sam!",
    receipt: "Tea 50\nToast 30\nTotal 80",
    readings: "Ok(Total 42)\nErr(InvalidLine(number: 2, text: skip))",
    measurements: '{"count":3,"total":21.75}',
    calculator:
      "2 * (3 + 4) = 14.0\n-1.5 - -2 = 0.5\n10 / 4 / 5 = 0.5\n7 / (2 - 2) -> Division by zero\n2 * (3 -> Missing )\n2 $ 3 -> Unexpected $",
    logs: "4 requests, 1 lines skipped\n  2 /tea\n  1 /\n  1 /cake\n1 server errors\n1 slower than 500 ms\n95% within 900 ms",
    adventure:
      "A cold hall. Stairs lead up and down.\nA dusty attic. There is a lamp.\nYou take the lamp.\nA cold hall. Stairs lead up and down.\nThe lamp shows a door. You are out!",
    first: "Some(42)\nSome(tea)\nSome(Book(title: Dune))\nNone",
    measure: "Diagonal 1.442 m",
    prices: "Service 1.01\nEach 5.53",
    frequency: "tea 3\ncafé 2\nचाय 1",
    cart: "Items 3\nTotal 25",
    light: "Day",
    total: "60",
    pages: "3",
    theme: "Moon",
    option: "apple\nEmpty",
    compass: "E",
    welcome: "Hello, Ada!",
    slug: "a-walk-by-the-sea",
    playlist: "RAIN\nDAWN\nSTARS",
    parse: "42",
    countdown: "3\n2\n1\nGo!",
    filter: "Rain\nDawn",
    numbers: "Total 42",
    lines: "1. red\n2. blue\n3. green",
  };
  assert.deepEqual(Object.keys(examples).sort(), Object.keys(expected).sort());
  for (const [name, { source, mode }] of Object.entries(examples)) {
    assert.equal(
      source,
      readFileSync(
        "examples/" +
          (name === "welcome"
            ? "hello_app/main"
            : name === "repeat"
              ? "commands/repeat"
              : ["split", "signal"].includes(name)
                ? "portable/" + name
                : ["calculator", "logs", "adventure"].includes(name)
                  ? "programs/" + name
                  : name) +
          ".yavr",
        "utf8",
      ).trimEnd(),
    );
    for (const [path, text] of Object.entries(examples[name].modules || {}))
      assert.equal(
        text,
        readFileSync("examples/hello_app/" + path, "utf8").trimEnd(),
      );
    assert.equal(execute(examples[name], mode).trimEnd(), expected[name]);
    for (const page of ["index.html", "playground.html"])
      assert.ok(pages.get(page).includes('value="' + name + '"'));
  }
});

test("benchmark table is available without script and matches the recorded trials", () => {
  const { languages, trials, cases } = JSON.parse(read("alpha6.json"));
  const sheet = pages.get("benchmarks.html");
  const names = [...sheet.matchAll(/<summary>(.*?)<\/summary>/g)].map(
    (m) => m[1],
  );
  assert.equal(names.length, 20);
  assert.deepEqual(
    names,
    Object.keys(languages).sort(
      (a, b) => languages[a].median_ms.bytes - languages[b].median_ms.bytes,
    ),
  );
  assert.equal(trials, 30);
  assert.equal(Object.keys(cases).length, 4);
  for (const row of Object.values(languages)) {
    for (const task in cases) {
      const samples = row.samples[task].toSorted((a, b) => a - b);
      assert.equal(samples.length, trials);
      assert.ok(samples.every((n) => Number.isSafeInteger(n) && n > 0));
      const median = (samples[14] + samples[15]) / 2e6;
      assert.ok(Math.abs(median - row.median_ms[task]) < 0.000501);
      assert.ok(Math.abs(samples[28] / 1e6 - row.p95_ms[task]) < 0.000501);
    }
    assert.ok(
      sheet.includes("<td>" + row.median_ms.bytes.toFixed(3) + "</td>"),
    );
  }
});

test("project downloads keep source bytes and reject paths", async () => {
  const { projectZip } = await import("./docs/zip.mjs");
  const src = 'print "Olá!"';
  const bytes = new Uint8Array(
    await projectZip(
      new Map([
        ["main.yavr", src],
        ["tools.yavr", ""],
      ]),
    ).arrayBuffer(),
  );
  const view = new DataView(bytes.buffer);
  const end = bytes.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50);
  assert.equal(view.getUint16(end + 10, true), 2);
  const directory = view.getUint32(end + 16, true);
  assert.equal(view.getUint32(directory, true), 0x02014b50);
  assert.equal(view.getUint32(0, true), 0x04034b50);
  assert.equal(view.getUint32(14, true), view.getUint32(directory + 16, true));
  assert.equal(
    new TextDecoder().decode(bytes.slice(39, 39 + view.getUint32(18, true))),
    src,
  );
  assert.throws(() => projectZip(new Map([["../example.yavr", ""]])));
});

test("the language takes priority and the testing tool remains available", () => {
  assert.match(
    pages.get("index.html"),
    /general-purpose language for people and AI coding tools/,
  );
  assert.doesNotMatch(pages.get("index.html"), /id="compareBtn"/);
  assert.match(pages.get("tools.html"), /id="compareBtn"/);
  assert.match(pages.get("playground.html"), /value="inspect-json"/);
  assert.equal(
    execute(examples.welcome, "inspect").includes(
      "pub fn greet(name: Text) -> Text",
    ),
    true,
  );
  const snippet = read("llms.txt").split("```yavr\n")[1].split("```")[0];
  assert.equal(execute(snippet), "a-walk-by-the-sea\n");
  assert.match(execute(snippet, "test"), /^PASS/);
});
test("versions, playground sources and the built-in reference are up to date", () => {
  const { status, stderr } = spawnSync(
    process.execPath,
    ["toolchain/release.mjs", "--check"],
    { encoding: "utf8" },
  );
  assert.equal(status, 0, stderr);
});
test("the benchmark page shows the processor and measured compiler version", () => {
  const { languages, cpu } = JSON.parse(read("alpha6.json"));
  const sheet = pages.get("benchmarks.html");
  assert.ok(sheet.includes(languages.YAVR.version.split(" / ")[0]));
  assert.ok(sheet.replace(/\s+/g, " ").includes(cpu));
});

test("the phase tracker and website agree on progress and the shipped test protocol", () => {
  const plan = readFileSync("ROADMAP.md", "utf8");
  const roadmap = pages.get("roadmap.html");
  const rows = [...plan.matchAll(/^\| (\d+) · (.*?) \| (.*?) \|/gm)];
  assert.ok(rows.length >= 7);
  for (const [, number, name, status] of rows) {
    const section = roadmap
      .split('id="phase' + number + '"')[1]
      ?.split("<h2")[0];
    assert.ok(section?.includes(name), name);
    assert.ok(section.includes(">" + status + "</p>"), status);
  }
  assert.ok(roadmap.includes("spec/cross-target-tests.md"));
  assert.ok(existsSync("spec/cross-target-tests.md"));
});
test("current specification examples execute or pass their named tests", () => {
  const spec = readFileSync("SPEC.md", "utf8");
  const snippets = [...spec.matchAll(/```yavr\n([\s\S]*?)\n```/g)].map(
    (m) => m[1],
  );
  assert.deepEqual(
    snippets.map((source) =>
      execute(
        { source, args: ["Ada"] },
        /^test "/m.test(source)
          ? "test"
          : /^extern "/m.test(source)
            ? "check"
            : "run",
      ).trimEnd(),
    ),
    [
      "Hello, world!",
      "PASS half a cent rounds up",
      "Tea 50",
      "Some(25) Some(28) None\ntea\ncafé",
      "Service 1.01\nEach 5.53",
      "Diagonal 1.442 m",
      "Some(42)\nSome(tea)\nSome(Book(title: Dune))\nNone",
      "[0, 1, 4] [1, 4] Some(4) None 0\n[jam, tea] [tea, jam]",
      "Shape.Rect(2, 3) 6\nShape.Point 0",
      "[12, 30] 11",
      "12",
      "lake",
      "Ok(42) Err(bad)",
      '{"samples":[2,3],"ok":true}',
      "Starting a new list",
      "HTTP is unavailable here",
      "Files are unavailable here",
      "2026-12-24 09:00:00 4 2026 12 31",
      "Ada",
      "OK",
    ],
  );
});

test("every page offers the same short install commands", () => {
  const commands = [
    "curl -fsSL https://yavr.in/install.sh | sh",
    "irm https://yavr.in/install.ps1 | iex",
  ];
  const files = ["index.html", "docs.html", "platforms.html", "llms.txt"];
  for (const text of [...files.map(read), readFileSync("README.md", "utf8")])
    for (const command of commands) assert.ok(text.includes(command), command);
  // GitHub Pages serves the site at this address.
  assert.equal(read("CNAME").trim(), base.host);
  assert.ok(read("robots.txt").includes(urlFor("sitemap.xml")));
});
