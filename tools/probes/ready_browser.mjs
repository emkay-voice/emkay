// How long a fresh Emkay is busy after its start button, and what the screen
// says meanwhile (#505). Real headless Chromium, a new profile every run,
// nothing installed: the start a new user gets.
//
//   CHROME=~/.cache/ms-playwright/chromium-1260/chrome-linux64/chrome \
//     node tools/probes/ready_browser.mjs [url]
//
// PHONE=1 emulates a phone (390x844, touch, mobile), CPU=4 slows the CPU
// four times (CDP Emulation.setCPUThrottlingRate) – but Chromium slows only
// the page's own thread that way, not the worker OVOS runs in; for a really
// slow device run the whole probe in a CPU-limited scope:
//   systemd-run --user --scope -p CPUQuota=25% node tools/probes/ready_browser.mjs …
// WATCH_S how long to watch
// after the start button (default 180). ASK=<sentence> types a question
// right after the start button, to see what a too-early question gets.
// PREP=<python> runs in a first start (installs phoonnx, say); the start
// measured is the next one, in the same profile.
//
// Logs, with seconds since the page was opened:
//   - every change of the boot line, the caption, the model note and the
//     "not ready yet" note (what the screen says)
//   - every ping to the worker that took longer than 300 ms
//   - the worker's "slow on the event loop" lines, and at the end
//     browser.SLOW_WORK sorted, biggest first
//   - "summary:" lines the CI runner checks
import { spawn } from "child_process";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const phone = !!process.env.PHONE;
const cpu = Number(process.env.CPU || 1);
const watch = Number(process.env.WATCH_S || 180) * 1000;
const ask = process.env.ASK || "";
const HOLD = Number(process.env.HOLD_S || 10);   // the longest one piece of work may hold the worker
const port = 9351;
const profile = mkdtempSync(join(tmpdir(), "emkay-chrome-ready-"));
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  phone ? "--window-size=390,844" : "--window-size=1280,800",
  "--autoplay-policy=no-user-gesture-required", "--no-first-run", "--lang=en-US", "--accept-lang=en-US",
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
  "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const secs = () => (Date.now() - t0) / 1000;
const stamp = () => `[${secs().toFixed(1)}s]`;
const log = (m) => console.log(`${stamp()} ${m}`);

let target;
for (let i = 0; i < 150 && !target; i++) {
  await sleep(200);
  try {
    target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json())
      .find((t) => t.type === "page" && t.url.startsWith("about:blank"));
  } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
const slowLines = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
  if (m.method === "Target.attachedToTarget") {
    const sessionId = m.params.sessionId;
    if (m.params.targetInfo.type === "worker") {   // OVOS' worker: its log
      ws.send(JSON.stringify({ id: ++id, method: "Runtime.enable", sessionId }));
      if (cpu > 1) ws.send(JSON.stringify({ id: ++id, method: "Emulation.setCPUThrottlingRate", params: { rate: cpu }, sessionId }));
    }
    // every target waits for this (the service worker of a kept build too, or the page hangs at "Loading…")
    ws.send(JSON.stringify({ id: ++id, method: "Runtime.runIfWaitingForDebugger", sessionId }));
  }
  if (m.method === "Runtime.consoleAPICalled" && m.sessionId) {
    const text = m.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
    const slow = text.match(/slow on the event loop: (.*)/);
    if (slow) { slowLines.push(`${stamp()} ${slow[1]}`); log(`slow: ${slow[1]}`); }
    else if (process.env.LOG) log(`worker: ${text.slice(0, 300)}`);   // LOG=1: all of the worker's log
  }
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
async function js(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description;
}
async function until(expression, seconds, what) {
  for (let i = 0; i < seconds * 2; i++) {
    const v = await js(expression);
    if (v) return v;
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${what}`);
}
const py = (code) => js(`window.emkay.call("python", {code: ${JSON.stringify(code)}})`);

// what the screen says: the visible text of these, polled four times a second
const WATCHED = {
  boot: `(() => { const b = document.getElementById("boot"); return b && !b.hidden ? document.getElementById("boot-text").textContent : ""; })()`,
  caption: `(() => { const c = document.getElementById("caption"); return c && !c.hidden ? document.getElementById("caption-text").textContent : ""; })()`,
  model: `(() => { const c = document.getElementById("model-status"); return c && !c.hidden ? document.getElementById("model-status-text").textContent : ""; })()`,
  waking: `(() => { const c = document.getElementById("waking"); return c && !c.hidden ? document.getElementById("waking-text").textContent : ""; })()`,
};
const seen = Object.fromEntries(Object.keys(WATCHED).map((k) => [k, ""]));
const spans = [];   // [what, text, from, to]
const opened = {};
let watching = true;
async function watchScreen() {
  const expr = `JSON.stringify({${Object.entries(WATCHED).map(([k, v]) => `${k}: ${v}`).join(", ")}})`;
  while (watching) {
    let now;
    try { now = JSON.parse(await js(expr)); } catch { now = null; }
    if (now) {
      for (const k of Object.keys(WATCHED)) {
        if (now[k] === seen[k]) continue;
        if (seen[k]) spans.push([k, seen[k], opened[k], secs()]);
        if (now[k]) { opened[k] = secs(); log(`${k}: ${now[k]}`); } else log(`${k}: (gone)`);
        // SHOT=<dir>: a picture of the screen the first time each line shows (the sleepy face)
        if (process.env.SHOT && now[k] && k !== "boot") {
          const shot = await send("Page.captureScreenshot", { format: "png" });
          const file = join(process.env.SHOT, `${k}-${secs().toFixed(0)}s.png`);
          writeFileSync(file, Buffer.from(shot.result.data, "base64"));
          log(`screenshot ${file}`);
        }
        seen[k] = now[k];
      }
    }
    await sleep(250);
  }
  for (const k of Object.keys(WATCHED)) if (seen[k]) spans.push([k, seen[k], opened[k], secs()]);
}

let failed = false;
try {
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  await send("Page.enable");
  if (phone) {
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  }
  if (cpu > 1) await send("Emulation.setCPUThrottlingRate", { rate: cpu });
  log(`opening ${url} (${phone ? "phone" : "desktop"}, CPU x${cpu})`);
  await send("Page.navigate", { url });
  const screen = watchScreen();   // from the first second: the boot lines say how far it is
  await until(`!!window.emkay`, 600, "the page");
  if (process.env.PREP) {
    // PREP=<python>: run it in a first start (python_async: it may wait), then
    // measure the next start in the same profile – a start with phoonnx chosen, say
    await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 600, "the first start");
    await js(`document.getElementById("start").click(); true`);
    await sleep(3000);
    log("prep: running");
    const out = await js(`window.emkay.call("python_async", {code: ${JSON.stringify(process.env.PREP)}}).catch((e) => "error: " + e)`);
    log(`prep: ${String(out).slice(0, 300)}`);
    await sleep(3000);   // what it saved reaches IndexedDB
    log("prep: the next start");
    await send("Page.reload", { ignoreCache: false });
    await sleep(1000);
    await until(`!!window.emkay`, 600, "the page again");
  }
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 600 * cpu, "OVOS boot");
  const startShown = secs();
  log("start button shown");
  await js(`document.getElementById("start").click(); true`);
  if (process.env.STACKS) {   // STACKS=1: where Python is, every 5 s (to find what holds the worker)
    await py(`import sys, time, traceback
_t = [time.time()]
def _prof(frame, event, arg):
    if time.time() - _t[0] > 5:
        _t[0] = time.time()
        print("[stack] " + " <- ".join(f"{fs.name}@{fs.filename.split('/')[-1]}:{fs.lineno}" for fs in reversed(traceback.extract_stack(frame)[-16:])))
sys.setprofile(_prof)
"ok"`);
  }
  if (ask) {
    await sleep(1500);
    log(`asking: ${ask}`);
    const before = await js(`document.getElementById("caption-text").textContent`);
    // typed, as a user does: the page's own way in (askTyped), not the worker's say
    await js(`(() => { document.getElementById("type-text").value = ${JSON.stringify(ask)};
      document.getElementById("type").requestSubmit(); return true; })()`);
    const reply = await until(`(() => { const c = document.getElementById("caption"), x = document.getElementById("caption-text").textContent;
      return !c.hidden && x && x !== ${JSON.stringify(before)} ? x : ""; })()`, 30, "a reply").catch(() => "");
    log(`summary: early question got ${JSON.stringify(reply)}`);
  }
  // pings: the worker is ready when it answers quickly ten times in a row
  let fastRun = 0, quiet = null, longest = 0;
  const end = Date.now() + watch;
  while (Date.now() < end) {
    const t = Date.now();
    await js(`window.emkay.call("python", {code: "1"})`);
    const ms = Date.now() - t;
    longest = Math.max(longest, ms);
    if (ms > 300) { log(`ping took ${ms} ms`); fastRun = 0; quiet = null; }
    else if (++fastRun === 1) quiet = secs();
    if (fastRun >= 10 && !process.env.WATCH_ALL) {
      // a build with the readiness line (#505): until it says it is done
      const done = await js(`window.emkay.readiness ? window.emkay.readiness().done : true`);
      if (done) break;
    }
    await sleep(1000);
  }
  watching = false;
  await screen;
  log(`summary: start button after ${startShown.toFixed(1)} s`);
  log(`summary: worker answering quickly from ${quiet === null ? "never" : `${(quiet - startShown).toFixed(1)} s`} after the start button (longest ping ${longest} ms)`);
  const ready = await js(`JSON.stringify(window.emkay.readiness?.() ?? null)`);
  log(`summary: readiness ${ready}`);
  const slow = await py("from emkay_mobile import browser; import json; json.dumps(sorted(browser.SLOW_WORK, reverse=True)[:25])");
  log("summary: slow on the event loop, biggest first:");
  // [held, name, with its waits] (or [seconds, name] from a build before #505)
  for (const [s, name, wall] of JSON.parse(slow || "[]")) {
    console.log(`  ${String(s).padStart(6)} s  ${name}${wall && wall - s >= 0.05 ? `  (and waited ${(wall - s).toFixed(1)} s)` : ""}`);
  }
  const total = JSON.parse(slow || "[]").reduce((a, [s]) => a + s, 0);
  log(`summary: slow work in all ${total.toFixed(1)} s`);
  // the biggest single hold: peers' look was 20-31 s before #505, the panel's warm-up 10-12 s
  const biggest = Math.max(0, ...JSON.parse(slow || "[]").map(([s]) => s));
  log(biggest < HOLD ? `ok   nothing held the worker for ${HOLD} s or more (at most ${biggest.toFixed(1)} s)`
    : `FAIL something held the worker for ${biggest.toFixed(1)} s`);
  log("summary: what the screen said:");
  for (const [what, text, from, to] of spans) {
    if (what === "boot") continue;
    console.log(`  ${what.padEnd(7)} ${(from - startShown).toFixed(1).padStart(6)} s → ${(to - startShown).toFixed(1).padStart(6)} s  ${text}`);
  }
} catch (e) {
  failed = true;
  log(`FAILED: ${e.message}`);
} finally {
  watching = false;
  ws.close();
  chrome.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
  process.exit(failed ? 1 : 0);
}
