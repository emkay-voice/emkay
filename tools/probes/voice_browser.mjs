// Emkay's voice is phoonnx (#490): a fresh Emkay, nothing installed, opens
// Miro's voice by itself after the start button, without holding the worker,
// and speaks with it. Real headless Chromium, a new profile every run.
//
//   CHROME=~/.cache/ms-playwright/chromium-1260/chrome-linux64/chrome \
//     node tools/probes/voice_browser.mjs [url]
//
// PHONE=1 emulates a phone (390x844, touch). HOLD_S: the longest one step of
// opening the voice may hold the worker (default 8). VOICE_S: how long the
// voice may take to open, the download included (default 300).
//
// Checks, each an "ok" or "FAIL" line:
//   - the voice is phoonnx without anything installed, and it is Miro
//   - the page says what it waits for while the voice opens
//   - a question asked meanwhile gets an answer, and no speech server is asked
//   - the voice opens, and no step of it holds the worker for HOLD_S or more
//   - a sentence is spoken with it, with its sounds for the mouth
//   - the voice page shows Miro's licence
import { spawn } from "child_process";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const phone = !!process.env.PHONE;
const HOLD = Number(process.env.HOLD_S || 8);
const VOICE_S = Number(process.env.VOICE_S || 300);
const SERVERS = /tts\.openvoiceos\.|tts\.smartgic\.|stt\.openvoiceos\.|\/synthesize\//;
const port = 9353;
const profile = mkdtempSync(join(tmpdir(), "emkay-chrome-voice-"));
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  phone ? "--window-size=390,844" : "--window-size=1280,800",
  "--autoplay-policy=no-user-gesture-required", "--no-first-run", "--lang=en-US", "--accept-lang=en-US",
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const secs = () => (Date.now() - t0) / 1000;
const log = (m) => console.log(`[${secs().toFixed(1)}s] ${m}`);
let failures = 0;
const check = (ok, what) => { if (!ok) failures++; log(`${ok ? "ok  " : "FAIL"} ${what}`); };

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
const asked = [];      // speech servers asked, by anyone on the page or in a worker
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
  if (m.method === "Target.attachedToTarget") {
    const sessionId = m.params.sessionId;
    for (const method of ["Runtime.enable", "Network.enable", "Runtime.runIfWaitingForDebugger"]) {
      ws.send(JSON.stringify({ id: ++id, method, sessionId }));
    }
  }
  if (m.method === "Network.requestWillBeSent" && SERVERS.test(m.params.request.url)) {
    asked.push(m.params.request.url);
    log(`a speech server was asked: ${m.params.request.url}`);
  }
  if (m.method === "Runtime.consoleAPICalled" && m.sessionId) {
    const text = m.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
    if (/the voice|tts prewarm|slow on the event loop/.test(text)) log(`worker: ${text.slice(0, 200)}`);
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
const pyAsync = (code) => js(`window.emkay.call("python_async", {code: ${JSON.stringify(code)}}).then(String)`);

// what the page says while it waits: the readiness note (#505) and the model line
const NOTES = `[["waking", "waking-text"], ["model-status", "model-status-text"]]
  .map(([box, text]) => { const b = document.getElementById(box); return b && !b.hidden ? document.getElementById(text).textContent : ""; })
  .filter(Boolean).join(" | ")`;
const notes = new Set();
let watching = true;
const watch = (async () => {
  while (watching) {
    const now = await js(NOTES).catch(() => "");
    if (now && !notes.has(now)) { notes.add(now); log(`the page says: ${now}`); }
    await sleep(250);
  }
})();

let failed = false;
try {
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  await send("Page.enable");
  await send("Network.enable");
  if (phone) {
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  }
  log(`opening ${url} (${phone ? "phone" : "desktop"})`);
  await send("Page.navigate", { url });
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 600, "OVOS boot");
  await js(`document.getElementById("start").click(); true`);
  const started = secs();
  log("start button tapped");

  const what = JSON.parse(await py(`import json
from ovos_config import Configuration
from ovos_plugin_manager.tts import find_tts_plugins
from emkay_mobile import phoonnx_voices, pip
import importlib.metadata
user = [d.metadata["Name"] for d in importlib.metadata.distributions(path=[pip.USER_SITE])]
json.dumps({"module": Configuration()["tts"]["module"], "installed": user,
            "found": "ovos-tts-plugin-phoonnx" in find_tts_plugins(),
            "voice": phoonnx_voices.voice_for(Configuration()["lang"])})`));
  log(`tts ${what.module}, voice ${what.voice}, installed in Emkay: ${JSON.stringify(what.installed)}`);
  check(what.module === "ovos-tts-plugin-phoonnx" && what.found && !what.installed.length,
    "the voice is phoonnx, with nothing installed");
  check(/_miro$/.test(what.voice || ""), "and it is Miro");

  // a question right away, typed as a user does
  await sleep(1500);
  const before = await js(`document.getElementById("caption-text").textContent`);
  await js(`(() => { document.getElementById("type-text").value = "what time is it";
    document.getElementById("type").requestSubmit(); return true; })()`);
  const reply = await until(`(() => { const c = document.getElementById("caption"), x = document.getElementById("caption-text").textContent;
    return !c.hidden && x && x !== ${JSON.stringify(before)} ? x : ""; })()`, 60, "a reply").catch(() => "");
  log(`early question got ${JSON.stringify(reply)}`);
  check(!!reply, "a question while the voice opens gets an answer");

  // the voice opens
  const state = await until(`window.emkay.call("python", {code: "from emkay_mobile import speech; speech._voice_state or ''"})
    .then((s) => (s && s !== "opening" ? s : ""))`, VOICE_S, "the voice").catch(() => "timeout");
  log(`the voice is ${state}, ${(secs() - started).toFixed(1)} s after the start button`);
  check(state === "open", "the voice opens by itself");
  watching = false;
  await watch;
  check([...notes].some((n) => /voice/i.test(n)), "the page said it was fetching the voice");

  const slow = JSON.parse(await py(`from emkay_mobile import browser; import json
json.dumps([w for w in browser.SLOW_WORK if str(w[1]).startswith("the voice:")])`) || "[]");
  for (const [held, name, wall] of slow) log(`  ${name}: held ${held} s${wall ? `, with its waits ${wall} s` : ""}`);
  const biggest = Math.max(0, ...slow.map(([held]) => held));
  check(biggest < HOLD, `no step of opening the voice held the worker for ${HOLD} s or more (at most ${biggest.toFixed(1)} s)`);

  // a sentence through the bus, as a skill says it
  const spoken = await js(`new Promise((ok) => {
    const orig = window.emkay.speaker.enqueue.bind(window.emkay.speaker);
    window.emkay.speaker.enqueue = (data, meta) => { ok(JSON.stringify({ bytes: data?.byteLength ?? data?.length ?? 0, meta })); return orig(data, meta); };
    window.emkay.call("python_async", {code: "from emkay_mobile import boot\\nfrom ovos_bus_client.message import Message\\nboot.bus().emit(Message('speak', {'utterance': 'Otto rode home.', 'lang': 'en-US'}))"});
    setTimeout(() => ok("{}"), 60000);
  })`);
  const s = JSON.parse(spoken || "{}");
  log(`spoken: ${s.bytes} bytes, ${JSON.stringify(s.meta ?? {}).slice(0, 300)}`);
  check(s.bytes > 10000, "a sentence is spoken with it");
  const mouth = await pyAsync(`from emkay_mobile import speech
import json
out = speech._get_tts("Otto rode home.", "/tmp/voice-probe.wav", "en-US")
json.dumps(len(out[1] or []) if isinstance(out, tuple) else 0)`);
  check(Number(mouth) > 3, `with its sounds for the mouth (${mouth})`);

  const page = JSON.parse(await py(`from emkay_mobile import voice_page; import json; json.dumps(voice_page.state())`));
  log(`voice page: now ${page.tts_now}, licence ${page.tts_licence}`);
  check(/CC BY-NC-ND 4\.0/.test(page.tts_licence) && page.tts_nc, "the voice page shows Miro's licence");
  check(!asked.length, "no speech server was asked");
} catch (e) {
  failed = true;
  log(`FAILED: ${e.message}`);
} finally {
  watching = false;
  log(failures || failed ? `not all ok (${failures} failed)` : "all ok");
  ws.close();
  chrome.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
  process.exit(failed || failures ? 1 : 0);
}
