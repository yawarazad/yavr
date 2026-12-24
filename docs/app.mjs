import { prepare } from "./yavr.mjs?v=rc2";
// Run an app in a page. The program decides what is shown and what changes.
// This file only draws the View it returns and reports what the user did.
const view = "ui::View",
  event = "ui::Event";
export function prepareApp(project) {
  const program = prepare({ ...project, unlimited: true });
  const fail = (message, loc) => {
    throw Object.assign(Error(message), {
      code: "E109",
      file: loc?.file ?? project.file,
      line: loc?.line ?? 1,
      column: loc?.column ?? 1,
    });
  };
  const find = (name, needed) => {
    const fn = program.functions.get(program.entry(name));
    if (!fn && needed) fail(`An app needs a function called ${name}`);
    return fn;
  };
  const start = find("start", true),
    draw = find("view", true),
    update = find("update", true),
    save = find("save", false);
  const state = start.result;
  const expect = (fn, usage, params, result) => {
    if (
      fn.params.map((p) => p.type).join() !== params.join() ||
      fn.result !== result
    )
      fail(`Write it as ${usage}`, fn.loc);
  };
  const plain = state.replace(/[$\w/]+::/g, "");
  if (start.params.map((p) => p.type).join() !== "Text")
    fail(`Write it as start(saved: Text) -> ${plain}`, start.loc);
  if (!program.units.get("ui.yavr")?.library)
    fail("Start the file with from ui import View, Event");
  expect(draw, `view(state: ${plain}) -> View`, [state], view);
  expect(
    update,
    `update(state: ${plain}, event: Event) -> ${plain}`,
    [state, event],
    state,
  );
  if (save) expect(save, `save(state: ${plain}) -> Text`, [state], "Text");
  // Screen readers choose their voice by the language of the page.
  const speaks = find("language", false);
  let language;
  if (program.units.get(project.file).exports.has("language")) {
    expect(speaks, "language() -> Text", [], "Text");
    language = program.apply("language", []);
    if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(language))
      fail("Give a language code such as en, fr or pt-BR", speaks.loc);
  }
  return { program, saves: Boolean(save), language };
}
export function mount(document) {
  const window = document.defaultView;
  const project = JSON.parse(document.getElementById("program").textContent);
  const root = document.getElementById("app"),
    alert = document.getElementById("problem");
  const key = "yavr:" + window.location.pathname;
  const report = (message) => {
    alert.textContent = message;
    alert.hidden = !message;
  };
  const explain = (e) =>
    e.code
      ? `${e.message} (${e.file ?? project.file}, line ${e.line})`
      : String(e);
  let program, saves, state, stored;
  // Parts of a view that are not on the screen.
  let keys = [],
    clocks = [],
    sounds = [];
  // A desktop window keeps the saved text in a file and passes it in.
  const host = window.yavrHost;
  const lost = () =>
    report(
      host
        ? "Your changes could not be saved."
        : "This browser is not saving your changes.",
    );
  const tell = (text) => window.webkit.messageHandlers.yavr.postMessage(text);
  if (host) {
    host.failed = () => {
      stored = undefined;
      lost();
    };
    host.leave = () => {
      if (waiting !== undefined) storeNow();
      tell("q");
    };
  }
  function load() {
    if (host) return (stored ??= host.saved);
    try {
      stored = window.localStorage.getItem(key);
    } catch {
      stored = undefined;
    }
    return stored ?? "";
  }
  function store() {
    if (!saves) return;
    const text = program.apply("save", [state]);
    if (text === stored) return;
    if (host) {
      stored = text;
      tell("s" + text);
      return;
    }
    try {
      window.localStorage.setItem(key, text);
      stored = text;
    } catch {
      lost();
    }
  }
  // Clocks change the state many times a second. Save those changes now and
  // then, and always before the page can disappear.
  let waiting;
  function storeSoon() {
    waiting ??= window.setTimeout(storeNow, 1000);
  }
  function storeNow() {
    window.clearTimeout(waiting);
    waiting = undefined;
    try {
      store();
    } catch (e) {
      report(explain(e));
    }
  }
  function send(name, value, ticking) {
    if (!ticking) {
      report("");
      broken = false;
    }
    try {
      const next = program.apply("update", [
        state,
        { record: event, values: [name, value] },
      ]);
      const picture = program.apply("view", [next]);
      state = next;
      paint(picture);
      if (ticking) storeSoon();
      else storeNow();
    } catch (e) {
      // A clock would fail again at once. Wait until somebody does something.
      broken = true;
      report(explain(e));
    }
  }
  let broken = false;
  const held = new Map();
  window.addEventListener("keydown", (e) => {
    const target = e.target;
    if (e.ctrlKey || e.metaKey || e.altKey || !keys.length) return;
    if (target.matches?.("input:not([type=checkbox])")) return;
    // Enter and the space bar still press the button that has focus.
    if (target.matches?.("button, input") && ["Enter", " "].includes(e.key))
      return;
    if (e.key.startsWith("Arrow") || e.key === " ") e.preventDefault();
    if (e.repeat || held.has(e.code)) return;
    held.set(e.code, e.key);
    for (const [press] of keys) send(press, e.key);
  });
  function letGo(code) {
    const key = held.get(code);
    if (!held.delete(code)) return;
    for (const [, release] of keys) send(release, key);
  }
  window.addEventListener("keyup", (e) => letGo(e.code));
  // A key released in another window is never reported here.
  window.addEventListener("blur", () => [...held.keys()].forEach(letGo));
  const leaving = () => {
    if (waiting !== undefined) storeNow();
  };
  window.addEventListener("pagehide", leaving);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) leaving();
  });
  // Every clock keeps its own time. A hidden page stops, and a long pause
  // counts as a tenth of a second.
  const times = new Map();
  let frame;
  function tick(now) {
    frame = undefined;
    for (const [name, every] of clocks) {
      const last = times.get(name) ?? now;
      if (!times.has(name)) times.set(name, now);
      const passed = Math.floor(now - last);
      if (passed < Math.max(every, 1) || broken) continue;
      times.set(name, last + passed);
      send(name, String(Math.min(passed, Math.max(100, every))), true);
    }
    schedule();
  }
  function schedule() {
    for (const name of times.keys())
      if (!clocks.some(([other]) => other === name)) times.delete(name);
    if (clocks.length && !broken) frame ??= window.requestAnimationFrame(tick);
  }
  let audio, played;
  function play() {
    const counts = sounds.map(([count]) => count);
    const due = played
      ? sounds.filter(([count], i) => count !== (played[i] ?? count))
      : [];
    played = counts;
    if (!due.length) return;
    try {
      audio ??= new window.AudioContext();
      audio.resume();
      for (const [, pitch, length] of due) {
        const tone = audio.createOscillator(),
          volume = audio.createGain(),
          end = audio.currentTime + Number(length) / 1000;
        tone.frequency.value = Number(pitch);
        volume.gain.setValueAtTime(0.12, audio.currentTime);
        volume.gain.linearRampToValueAtTime(0, end);
        tone.connect(volume).connect(audio.destination);
        tone.start();
        tone.stop(end);
      }
    } catch {
      // An app works without sound too.
    }
  }
  const drawings = new Map();
  function draw(canvas) {
    const { width, height, shapes } = drawings.get(canvas);
    const ratio = window.devicePixelRatio || 1;
    const wide = Math.round(canvas.clientWidth * ratio),
      tall = Math.round((wide * height) / width);
    if (canvas.width !== wide || canvas.height !== tall) {
      canvas.width = wide;
      canvas.height = tall;
    }
    const pen = canvas.getContext("2d");
    pen.setTransform(wide / width, 0, 0, wide / width, 0, 0);
    pen.clearRect(0, 0, width, height);
    for (const shape of shapes) {
      const kind = shape.tag.slice(shape.tag.lastIndexOf(".") + 1);
      const v = parts(shape).map((x) =>
        typeof x === "string" ? x : Number(x),
      );
      pen.fillStyle = pen.strokeStyle = v.at(-1);
      if (kind === "Box") pen.fillRect(v[0], v[1], v[2], v[3]);
      else if (kind === "Label") {
        pen.font = `${v[3]}px system-ui, sans-serif`;
        pen.textBaseline = "top";
        pen.fillText(v[0], v[1], v[2]);
      } else {
        pen.beginPath();
        if (kind === "Circle") {
          pen.arc(v[0], v[1], Math.max(v[2], 0), 0, 2 * Math.PI);
          pen.fill();
        } else {
          pen.lineWidth = v[4];
          pen.moveTo(v[0], v[1]);
          pen.lineTo(v[2], v[3]);
          pen.stroke();
        }
      }
    }
  }
  const resized = new window.ResizeObserver((entries) => {
    for (const { target } of entries) if (drawings.has(target)) draw(target);
  });
  function pointers(canvas) {
    let next, pending;
    const report = (kind, e) => {
      const box = canvas.getBoundingClientRect(),
        { width, height, name } = drawings.get(canvas);
      const x = Math.floor(((e.clientX - box.left) * width) / box.width),
        y = Math.floor(((e.clientY - box.top) * height) / box.height);
      send(name, `${kind} ${x} ${y}`);
    };
    const flush = () => {
      window.cancelAnimationFrame(pending);
      pending = undefined;
      if (next && drawings.has(canvas)) report("move", next);
      next = undefined;
    };
    canvas.onpointerdown = (e) => {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      flush();
      report("press", e);
    };
    // One report for each frame is enough.
    canvas.onpointermove = (e) => {
      next = e;
      pending ??= window.requestAnimationFrame(flush);
    };
    canvas.onpointerup = canvas.onpointercancel = (e) => {
      flush();
      report("release", e);
    };
  }
  const parts = (v) => v.items ?? (v.payload === undefined ? [] : [v.payload]);
  const kind = (v) => v.tag.slice(view.length + 1);
  const tags = {
    Title: "h1",
    Note: "p",
    Status: "p",
    Button: "button",
    Field: "label",
    Check: "label",
    Toggle: "button",
    Grid: "div",
    Drawing: "canvas",
    Row: "div",
    Column: "div",
    Items: "ul",
    Form: "form",
  };
  let fields = 0;
  // The text of each field that the program knows. A phone's keyboard often
  // still works on the last word when somebody presses Enter or a button.
  const known = new Map();
  function tellField(input) {
    known.set(input, input.value);
    send(input.dataset.name, input.value);
  }
  function act(name, value) {
    for (const [input, text] of [...known])
      if (!root.contains(input)) known.delete(input);
      else if (input.value !== text) tellField(input);
    send(name, value);
  }
  function create(name) {
    const node = document.createElement(tags[name]);
    node.dataset.kind = name;
    if (name === "Status") node.setAttribute("role", "status");
    if (name === "Button") {
      node.type = "button";
      node.onclick = () => {
        // Inside a form, a button with the same name submits it once.
        if (node.type === "button") act(node.dataset.name, "");
      };
    }
    if (name === "Toggle") {
      node.type = "button";
      node.onclick = () =>
        act(
          node.dataset.name,
          String(node.getAttribute("aria-pressed") !== "true"),
        );
    }
    if (name === "Drawing") {
      node.setAttribute("role", "img");
      pointers(node);
      resized.observe(node);
    }
    if (name === "Field" || name === "Check") {
      const input = document.createElement("input"),
        text = document.createElement("span");
      input.id = "field" + fields++;
      if (name === "Check") {
        input.type = "checkbox";
        input.onchange = () => act(input.dataset.name, String(input.checked));
        node.append(input, text);
      } else {
        input.autocomplete = "off";
        let composing = false;
        input.oninput = () => {
          if (!composing) tellField(input);
        };
        // Wait until an accent or character is complete before redrawing.
        input.addEventListener("compositionstart", () => (composing = true));
        input.addEventListener("compositionend", () => {
          composing = false;
          if (input.value !== known.get(input)) tellField(input);
        });
        node.append(text, input);
      }
    }
    if (name === "Form")
      node.onsubmit = (e) => {
        e.preventDefault();
        act(node.dataset.name, "");
      };
    return node;
  }
  const say = (node, text) => {
    if (node.textContent !== text) node.textContent = text;
  };
  const unseen = { Keys: () => keys, Clock: () => clocks, Sound: () => sounds };
  function children(node, all, form) {
    const list = all.filter((child) => {
      const group = unseen[kind(child)]?.();
      group?.push(
        parts(child).map((x) => (typeof x === "bigint" ? Number(x) : x)),
      );
      return !group;
    });
    list.forEach((child, i) => {
      let slot = node.children[i];
      if (node.dataset.kind === "Items") {
        if (!slot) node.append((slot = document.createElement("li")));
        children(slot, [child], form);
        return;
      }
      const name = kind(child);
      if (slot?.dataset.kind !== name) {
        const fresh = create(name);
        if (slot) slot.replaceWith(fresh);
        else node.append(fresh);
        slot = fresh;
      }
      fill(slot, name, parts(child), form);
    });
    while (node.children.length > list.length) node.lastChild.remove();
  }
  // Change only what differs, so that focus and the text cursor stay put.
  function fill(node, name, values, form) {
    const [first, second, third] = values;
    if (["Title", "Note", "Status"].includes(name)) return say(node, first);
    if (name === "Button") {
      say(node, first);
      node.dataset.name = second;
      node.type = second === form ? "submit" : "button";
    } else if (name === "Toggle") {
      say(node, first);
      node.dataset.name = second;
      node.setAttribute("aria-pressed", String(third));
    } else if (name === "Drawing") {
      const [label, name, width, height, shapes] = values;
      const size = { width: Number(width), height: Number(height) };
      if (size.width < 1 || size.height < 1)
        throw Error("A drawing needs a width and a height");
      if (node.getAttribute("aria-label") !== label)
        node.setAttribute("aria-label", label);
      node.style.aspectRatio = `${size.width} / ${size.height}`;
      drawings.set(node, { ...size, name, shapes });
      shown.push(node);
    } else if (name === "Grid") {
      node.style.setProperty("--columns", Math.max(1, Number(first)));
      children(node, second, form);
    } else if (name === "Field" || name === "Check") {
      const input = node.querySelector("input");
      say(node.querySelector("span"), first);
      input.dataset.name = second;
      if (name === "Check") input.checked = third;
      // A redraw must not take away letters that the program has not seen yet.
      else if (known.get(input) !== third || input.value === known.get(input)) {
        if (input.value !== third) input.value = third;
        known.set(input, third);
      }
    } else if (name === "Form") {
      node.dataset.name = first;
      children(node, second, first);
    } else {
      children(node, first, form);
      if (name !== "Row") return;
      // Buttons in a list often share a label. Tell them apart by their row.
      const about = first.find((v) => ["Check", "Note"].includes(kind(v)));
      const inList = node.parentNode?.tagName === "LI";
      for (const button of node.querySelectorAll("button"))
        if (inList && about)
          button.setAttribute(
            "aria-label",
            button.textContent + " " + parts(about)[0],
          );
        else button.removeAttribute("aria-label");
    }
  }
  let shown = [];
  function paint(next) {
    const inside = root.contains(document.activeElement);
    keys = [];
    clocks = [];
    sounds = [];
    shown = [];
    children(root, [next]);
    for (const canvas of drawings.keys())
      if (!shown.includes(canvas)) {
        resized.unobserve(canvas);
        drawings.delete(canvas);
      }
    shown.forEach(draw);
    play();
    schedule();
    document.title = root.querySelector("h1")?.textContent || document.title;
    // Keep keyboard users in the app when their control has gone.
    if (inside && !root.contains(document.activeElement)) root.focus();
  }
  function begin() {
    played = undefined;
    const next = program.apply("start", [load()]);
    const picture = program.apply("view", [next]);
    state = next;
    paint(picture);
  }
  try {
    ({ program, saves } = prepareApp({
      ...project,
      write: (text) => window.console.log(text.replace(/\n$/, "")),
    }));
    begin();
    if (saves && stored === undefined) lost();
    // Another tab saved something. Show it instead of writing over it later.
    window.addEventListener("storage", (e) => {
      if (saves && (e.key === key || e.key === null) && load() !== undefined)
        try {
          begin();
        } catch (problem) {
          report(explain(problem));
        }
    });
  } catch (e) {
    report(explain(e));
  }
}
