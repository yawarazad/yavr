"""Use the example apps in a real browser and in desktop windows.

    python3 toolchain/app_check.py [--browser NAME] [--axe FILE] [--desktop] [--report FILE]

Needs Playwright. NAME is chromium, firefox or webkit, the engine of Safari.
--axe names the axe.min.js of axe-core, which looks for accessibility problems.
--desktop also needs .build/yavr, WebKitGTK, broadwayd and
dbus-run-session. Its windows open on a private display that nobody sees.
That display does not show drawings, so its pictures of a game are empty.
"""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import platform
import signal
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread
import time
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
APPS = ROOT / "docs/apps"


# Firefox says this when a page closes while its sound is still starting.
CLOSED = "InvalidStateError: Navigated away from page"


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def same(actual, expected):
    if actual != expected:
        raise AssertionError(f"Expected {expected!r}, found {actual!r}")


def until(page, condition):
    """Wait for something. The policy of an app forbids Playwright's own way, which needs eval."""
    end = time.monotonic() + 30
    while not page.evaluate(condition):
        if time.monotonic() > end:
            raise AssertionError(f"{condition} did not happen")
        page.wait_for_timeout(50)


def check(browser, url):
    context = browser.new_context()
    page, problems, requests = context.new_page(), [], []
    page.on("pageerror", lambda e: problems.append(str(e)))
    page.on("console", lambda m: problems.append(m.text) if m.type == "error" and CLOSED not in m.text else None)
    page.on("request", lambda r: requests.append(r.url))
    page.goto(url)
    same(page.title(), "My tasks")
    field = page.get_by_label("New task")
    hostile = "<img src=x onerror=alert(1)>"
    for title in ("Buy tea", hostile, "Écrire 🍵"):
        field.focus()
        page.keyboard.type(title)
        page.keyboard.press("Enter")
        same(field.input_value(), "")
        same(field.evaluate("e => e === document.activeElement"), True)
    same(page.locator("img").count(), 0)
    # Typing in the middle keeps the cursor in place.
    page.keyboard.type("mid")
    page.keyboard.press("ArrowLeft")
    page.keyboard.type("X")
    same(field.input_value(), "miXd")
    # A phone's keyboard still holds the last word when Enter or a button comes.
    field.fill("")
    field.evaluate(COMPOSE, "Late word")
    page.get_by_role("button", name="Add", exact=True).evaluate("(b) => b.form.requestSubmit(b)")
    field.dispatch_event("compositionend")
    same(field.input_value(), "")
    page.get_by_role("button", name="Remove Late word").click()
    page.keyboard.type("miXd")
    # Every control works from the keyboard.
    page.get_by_label("Buy tea", exact=True).focus()
    page.keyboard.press("Space")
    same(page.get_by_role("status").inner_text(), "2 of 3 left")
    # A second tab starts from the saved tasks, and changes reach the first.
    other = context.new_page()
    other.goto(url)
    same(other.get_by_role("checkbox").first.is_checked(), True)
    other.get_by_role("button", name="Remove Buy tea").click()
    until(page, "document.querySelectorAll('input[type=checkbox]').length === 2")
    # No connection is needed, and focus stays in the app after a removal.
    context.set_offline(True)
    page.get_by_role("button", name="Remove Écrire 🍵").click()
    same(page.evaluate("document.getElementById('app').contains(document.activeElement)"), True)
    context.set_offline(False)
    page.reload()
    same(page.get_by_role("checkbox").count(), 1)
    same(page.get_by_label(hostile).count() >= 1, True)
    page.set_viewport_size({"width": 320, "height": 700})
    same(page.evaluate("document.documentElement.scrollWidth > innerWidth"), False)
    same([r for r in requests if r != url], [])
    # A browser without storage still works and says that nothing is saved.
    private = browser.new_context()
    private.add_init_script("Object.defineProperty(window, 'localStorage', {get() { throw Error('off') }})")
    alone = private.new_page()
    alone.goto(url)
    same(alone.get_by_role("alert").inner_text(), "This browser is not saving your changes.")
    alone.get_by_label("New task").fill("a")
    alone.get_by_role("button", name="Add").click()
    same(alone.get_by_role("checkbox").count(), 1)
    same(alone.get_by_role("alert").inner_text(), "This browser is not saving your changes.")
    same(problems, [])


# Types like the keyboard of a phone, which has not finished the word yet.
COMPOSE = """(field, text) => {
    field.focus();
    field.dispatchEvent(new CompositionEvent('compositionstart'));
    field.value += text;
    field.dispatchEvent(new InputEvent('input', {isComposing: true}));
}"""
CLOCK = """from ui import View, Event

record State { ticks: Int, draft: Text, sent: Text }

pub fn start(saved: Text) -> State = State(ticks: 0, draft: "", sent: "")

pub fn save(state: State) -> Text = ""

pub fn view(state: State) -> View = View.Column([
    View.Field("Word", "draft", state.draft),
    View.Button("Send", "send"),
    View.Status(state.sent),
    View.Note(str(state.ticks)),
    View.Clock("tick", 50)
])

pub fn update(state: State, event: Event) -> State:
    if event.name == "tick":
        return State(state, ticks: state.ticks + 1)
    if event.name == "draft":
        return State(state, draft: event.value)
    return State(state, sent: state.draft, draft: "")
"""


def compose(browser):
    """Redraws leave a word alone while a phone's keyboard works on it."""
    with TemporaryDirectory() as folder:
        folder = Path(folder)
        (folder / "clock.yavr").write_text(CLOCK)
        subprocess.run(["node", ROOT / "yavr", "build", "clock.yavr", "--target", "app"], cwd=folder, check=True,
                       stdout=subprocess.DEVNULL)
        page = browser.new_page()
        page.goto((folder / "clock.html").as_uri())
        field, note = page.get_by_label("Word"), page.locator("[data-kind=Note]")
        field.evaluate(COMPOSE, "tea")
        before = int(note.inner_text())
        until(page, f"Number(document.querySelector('[data-kind=Note]').innerText) > {before + 3}")
        same(field.input_value(), "tea")
        page.get_by_role("button", name="Send").evaluate("(b) => b.click()")
        same(page.get_by_role("status").inner_text(), "tea")
        same(field.input_value(), "")
        page.close()


def play(page, seconds):
    """Sweep the paddle and measure frames. Returns milliseconds."""
    page.reload()
    page.evaluate("""() => {
        window.frames_ = []; let last = performance.now();
        const next = (now) => { frames_.push(now - last); last = now; requestAnimationFrame(next); };
        requestAnimationFrame(next);
    }""")
    box = page.locator("canvas").bounding_box()
    until, step = time.monotonic() + seconds, 0
    while time.monotonic() < until:
        if page.get_by_role("button").inner_text() != "Pause":
            page.get_by_role("button").click()
        step += 1
        page.mouse.move(box["x"] + box["width"] * (0.1 + 0.8 * abs(step % 40 - 20) / 20), box["y"] + 50)
        page.wait_for_timeout(30)
    times = sorted(page.evaluate("frames_.slice(5)"))
    pick = lambda share: round(times[min(len(times) - 1, int(len(times) * share))], 1)
    return {"frames": len(times), "p50": pick(.5), "p95": pick(.95), "p99": pick(.99), "longest": round(times[-1], 1)}


def games(browser, report):
    context = browser.new_context(viewport={"width": 420, "height": 760}, device_scale_factor=2)
    page, problems = context.new_page(), []
    page.on("pageerror", lambda e: problems.append(str(e)))
    page.on("console", lambda m: problems.append(m.text) if m.type == "error" and CLOSED not in m.text else None)
    page.goto((APPS / "bounce.html").as_uri())
    report["startup_ms"] = page.evaluate("Math.round(performance.getEntriesByType('navigation')[0].loadEventEnd)")
    same(page.get_by_role("img").get_attribute("aria-label"), "A ball, a paddle and a wall of bricks")
    # Sharp on a dense screen, and again after the window changes size.
    same(page.evaluate("(c => c.width === c.clientWidth * 2)(document.querySelector('canvas'))"), True)
    page.set_viewport_size({"width": 340, "height": 700})
    until(page, "(c => c.width === c.clientWidth * 2)(document.querySelector('canvas'))")
    same(page.evaluate("document.documentElement.scrollWidth > innerWidth"), False)
    page.set_viewport_size({"width": 420, "height": 760})
    # Keys move the paddle, and Space serves and pauses.
    page.keyboard.down("ArrowLeft")
    page.wait_for_timeout(300)
    page.keyboard.up("ArrowLeft")
    page.keyboard.press("Space")
    same(page.get_by_role("status").inner_text(), "Playing")
    page.keyboard.press("p")
    same(page.get_by_role("status").inner_text(), "Paused. Press Space or tap to go on.")
    key = "localStorage.getItem('yavr:' + location.pathname)"
    saved = page.evaluate(key)
    same(int(saved.split()[7]) < 16000, True)
    page.reload()
    same(page.get_by_role("status").inner_text(), "Paused. Press Space or tap to go on.")
    same(page.evaluate(key), saved)
    # A paused game asks for no frames at all.
    page.evaluate("() => { window.asked = 0; const f = requestAnimationFrame; window.requestAnimationFrame = (g) => { asked++; return f(g); }; }")
    page.wait_for_timeout(200)
    same(page.evaluate("asked"), 0)
    page.reload()
    report["frame_ms"] = play(page, 8)
    if browser.browser_type.name != "chromium":
        return more(page, problems)
    slow = context.new_cdp_session(page)
    slow.send("Emulation.setCPUThrottlingRate", {"rate": 4})
    report["frame_ms_at_a_quarter_speed"] = play(page, 8)
    slow.send("Emulation.setCPUThrottlingRate", {"rate": 1})
    slow.send("HeapProfiler.collectGarbage")
    report["page_memory_mb"] = round(page.evaluate("performance.memory.usedJSHeapSize") / 1e6, 1)
    more(page, problems)


def more(page, problems):
    page.goto((APPS / "lamps.html").as_uri())
    page.get_by_role("button", name="5", exact=True).focus()
    page.keyboard.press("Enter")
    same(page.get_by_role("status").inner_text(), "Solved in 1 move")
    same(page.get_by_role("button", name="1", exact=True).get_attribute("aria-pressed"), "true")
    page.get_by_role("button", name="Next level").click()
    page.reload()
    same(page.get_by_text("Level 2 of 9").count(), 1)
    page.goto((APPS / "bill.html").as_uri())
    page.get_by_label("Bill in dollars").fill("10")
    same(page.get_by_role("status").inner_text(), "Total with tip: $11.50")
    page.get_by_label("People").fill("0")
    same(page.get_by_role("status").inner_text(), "The number of people must be a whole number from 1 to 10.")
    same(problems, [])


def memory(pid):
    """Proportional memory of an app and its WebKit helpers in MB."""
    found, total = [pid], 0
    for each in found:
        try:
            found += map(int, Path(f"/proc/{each}/task/{each}/children").read_text().split())
            if Path(f"/proc/{each}/comm").read_text().startswith(("tasks", "bounce", "WebKit")):
                rows = Path(f"/proc/{each}/smaps_rollup").read_text().splitlines()
                total += int(next(r for r in rows if r.startswith("Pss:")).split()[1])
        except OSError:
            pass
    return round(total / 1024)


def accessible(browser, axe):
    """Look at every app in both themes, before and after it is used."""
    looks = 0
    for theme in ("light", "dark"):
        page = browser.new_page(color_scheme=theme, viewport={"width": 375, "height": 760})
        for name in ("tasks", "bounce", "lamps", "bill"):
            page.goto((APPS / (name + ".html")).as_uri())
            for used in (False, True):
                if used and name == "tasks":
                    page.get_by_label("New task").fill("Buy tea")
                    page.keyboard.press("Enter")
                    page.get_by_label("Buy tea", exact=True).check()
                elif used and name == "bill":
                    page.get_by_label("People").fill("0")
                elif used:
                    page.get_by_role("button").first.click()
                page.evaluate(axe)
                found = page.evaluate("axe.run(document).then(r => r.violations.map(v => v.id + ': ' + v.nodes.map(n => n.html).join(' ')))")
                same(found, [])
                looks += 1
        page.close()
    return looks


def windows(browser, folder, report, pictures):
    """Build, install, use, close, reopen and remove two desktop apps."""
    env = {k: v for k, v in os.environ.items() if k not in ("DISPLAY", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS")}
    runtime = folder / "run"
    runtime.mkdir(mode=0o700)
    env.update(GDK_BACKEND="broadway", BROADWAY_DISPLAY=":7", XDG_RUNTIME_DIR=str(runtime),
               XDG_DATA_HOME=str(folder / "data"), WEBKIT_DISABLE_COMPOSITING_MODE="1")
    typed = 'Buy "tea", then type quickly without losing a single letter 0123456789'
    for name in ("tasks", "bounce"):
        app = folder / name
        subprocess.run([ROOT / ".build/yavr", "build", ROOT / f"examples/apps/{name}.yavr", "--target", "desktop", "-o", app],
                       check=True, stdout=subprocess.DEVNULL)
        subprocess.run([app, "--install"], check=True, env=env, stdout=subprocess.DEVNULL)
        home = folder / "data/yavr-apps" / name
        saved = home / "saved.txt"
        before = None
        for visit in (1, 2):
            with open(folder / "log", "a") as log:
                display = subprocess.Popen(["broadwayd", "--address", "127.0.0.1", "--port", "8097", ":7"], env=env, stdout=log, stderr=log)
                time.sleep(.8)
                page = browser.new_page(viewport={"width": 760, "height": 960})
                page.goto("http://127.0.0.1:8097/")
                running = subprocess.Popen(["dbus-run-session", "--", home / "app"], env=env, stdout=log, stderr=log, start_new_session=True)
                try:
                    # The first window also loads WebKit from the disk.
                    time.sleep(10 if name == "tasks" and visit == 1 else 4)
                    if visit == 1 and name == "tasks":
                        page.mouse.click(350, 224)
                        time.sleep(.4)  # The click travels through three processes.
                        page.keyboard.type(typed, delay=15)
                        page.keyboard.press("Enter")
                    if visit == 1 and name == "bounce":
                        page.mouse.click(350, 400)
                        time.sleep(1.2)
                    if visit == 2:
                        same(saved.read_text(), before)
                    report[f"{name}_window_memory_mb"] = memory(running.pid)
                    time.sleep(.5)
                    if pictures:
                        pictures.mkdir(exist_ok=True)
                        page.screenshot(path=pictures / f"{name}-{visit}.png")
                        (pictures / "log.txt").write_text((folder / "log").read_text())
                    page.mouse.click(585, 141)  # The window's own close button.
                    same(running.wait(5), 0)
                finally:
                    try:
                        os.killpg(running.pid, signal.SIGTERM)
                    except ProcessLookupError:
                        pass
                    page.close()
                    display.terminate()
                    display.wait()
            now = saved.read_text()
            if name == "tasks":
                same(now, f"[ ] {typed}\n")
            else:
                same(now.split()[1] in ("paused", "ready"), True)
                if visit == 2:
                    same(now, before)
            before = now
        subprocess.run([home / "app", "--uninstall"], check=True, env=env, stdout=subprocess.DEVNULL)
        same([p.name for p in home.iterdir()], ["saved.txt"])
        report[f"{name}_window_file_kb"] = round(app.stat().st_size / 1024)


def main():
    options = argparse.ArgumentParser(description=__doc__)
    options.add_argument("--chromium", help="Browser to use instead of Playwright's own")
    options.add_argument("--browser", choices=("chromium", "firefox", "webkit"), default="chromium")
    options.add_argument("--axe", type=Path, help="Also look for accessibility problems")
    options.add_argument("--desktop", action="store_true", help="Also check desktop windows")
    options.add_argument("--pictures", type=Path, help="Keep pictures of the desktop windows in this folder")
    options.add_argument("--report", type=Path, help="Write the measurements to this file")
    chosen = options.parse_args()
    report = {"version": json.loads((ROOT / "package.json").read_text())["version"], "system": platform.platform(terse=True)}
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=APPS))
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = getattr(p, chosen.browser).launch(executable_path=chosen.chromium)
        check(browser, f"http://127.0.0.1:{server.server_port}/tasks.html")
        check(browser, (APPS / "tasks.html").as_uri())
        compose(browser)
        report["browser"] = f"{chosen.browser} {browser.version}"
        games(browser, report)
        if chosen.axe:
            report["axe"] = accessible(browser, chosen.axe.read_text())
        for name in ("tasks", "bounce", "lamps", "bill"):
            report[f"{name}_page_kb"] = round((APPS / (name + ".html")).stat().st_size / 1024)
        if chosen.desktop:
            with TemporaryDirectory() as folder:
                windows(browser, Path(folder), report, chosen.pictures)
        browser.close()
    # What each host still needs besides the YAVR program.
    report["host_lines"] = {"browser": len((ROOT / "docs/app.mjs").read_text().splitlines()),
                            "desktop": len((ROOT / "app-desktop.mjs").read_text().splitlines())}
    text = json.dumps(report, indent=2) + "\n"
    if chosen.report:
        chosen.report.write_text(text)
    print(text + "Four apps work in the browser" + (" and two in desktop windows." if chosen.desktop else "."))


if __name__ == "__main__":
    main()
