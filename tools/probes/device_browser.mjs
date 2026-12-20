// The device brain (#384) in headless Chromium, against a make-believe device
// (tools/probes/fake_device.py: the page, /emkay-device.json, the panel's
// sign-in and the bus, with no OVOS at all):
//   1. Emkay starts with ?brain=device: no Pyodide, the device's bus and ovos-gui's socket
//   2. a typed question goes to the device's bus, and its answer comes back on the screen,
//      and What happened? has it from the device's bus, with the skill that answered
//   3. a tap on the face asks the device to listen (mycroft.mic.listen); the page has no ears
//   4. the settings lock is the panel's own sign-in: a wrong code is refused, the right one signs in
//   5. ⚙ opens on the screen from the device's panel
//   and where it thinks: the brains the device offers, switched by the device (its /api/think)
//
//   CHROME=... node tools/probes/device_browser.mjs
import { spawn } from "child_process";
import { rmSync } from "fs";
import { fileURLToPath } from "url";
import path from "path";

const here = path.dirname(fileURLToPath(import.meta.url));
const site = process.env.SITE || process.env.EMKAY_SITE || path.resolve(here, "../../build/site");
const url = "http://127.0.0.1:8099/";
const device = spawn("python3", [path.join(here, "fake_device.py"), site], { stdio: "inherit" });
const profileDir = `/tmp/emkay-chrome-device-${Date.now()}`;
const port = 9361;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, "--window-size=1000,700",
  "--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  "--no-first-run", "--lang=en-US", "--accept-lang=en-US", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
let failed = false;
const check = (ok, what) => { log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed = true; };

let target;
for (let i = 0; i < 150 && !target; i++) {
  await sleep(200);
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description;
};
const until = async (expression, seconds, what) => {
  for (let i = 0; i < seconds * 2; i++) { if (await js(expression)) return true; await sleep(500); }
  log(`timed out waiting for ${what}`);
  return false;
};
const deviceLog = async () => (await fetch(`${url}_fake/log`)).json();
const heard = async (line, seconds = 15) => {
  for (let i = 0; i < seconds * 2; i++) { if ((await deviceLog()).some((l) => l.startsWith(line))) return true; await sleep(500); }
  return false;
};

try {
  for (let i = 0; i < 50; i++) { try { await fetch(`${url}emkay-device.json`); break; } catch { await sleep(200); } }
  await send("Runtime.enable");
  await send("Page.navigate", { url: `${url}?brain=device&lang=en-US` });
  // 1. started on the device
  check(await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 120, "start"), "the start button is there");
  await js(`document.getElementById("start").click(); true`);
  check(await heard("bus connected"), "the device's bus is connected");
  check(await heard("gui connected", 30), "ovos-gui's socket is connected (mycroft.gui.port)");
  check(await js(`typeof globalThis.pyodide === "undefined" && !document.querySelector('script[src*="pyodide"]')`), "no Pyodide on the page");
  check(await js(`window.emkay.wake.state === "off: the device listens"`), "no ears in the page: the device listens");
  // 2. a typed question, answered by the device
  await js(`window.emkay.call("say", {text: "hello there"}).then(() => true)`);
  check(await heard("asked hello there"), "the typed question reached the device");
  check(await until(`document.body.innerText.includes("You said: hello there")`, 20, "the answer"), "the device's answer is on the screen");
  // What happened? reads the device's own bus: what was heard, who answered
  check(await until(`(() => { const s = window.emkay.activity.since(Date.now() - 60000);
    return s.text === "hello there" && s.outcome === "answered" && s.by?.skill === "ovos-skill-hello.openvoiceos"; })()`,
    15, "what happened"), "What happened? has the question and the skill that answered");
  // the x-ray: the device's ovos-xray answers, and the screen shows its sentences
  check(await heard("bus ovos.xray.ping") && await js(`!document.getElementById("activity-xray").hidden`),
    "the x-ray: the device's ovos-xray answers, and What happened? offers it");
  check(await heard("bus ovos.xray.screen"), "the screen tells the device it shows the x-ray");
  await js(`window.emkay.xray.show(); true`);
  check(await until(`!document.getElementById("xray").hidden && document.querySelectorAll(".xr-step").length === 4
    && document.getElementById("xray").innerText.includes("hello there")`, 15, "the x-ray"),
    "the x-ray shows the device's sentence, step by step");
  await js(`window.emkay.xray.hide(); true`);
  // 3. a tap on the face
  await js(`window.emkay.mic.listen().then(() => true)`);
  check(await heard("bus mycroft.mic.listen"), "a tap asks the device to listen");
  // where it thinks: the brains the device offers, switched by the device
  await js(`window.emkay.privacy.openRow("think"); true`);
  check(await until(`document.querySelectorAll("#brain-choice .menu-item").length === 3`, 15, "the brains"),
    "where it thinks: here, the house and Home Assistant, as the device offers");
  await js(`[...document.querySelectorAll("#brain-choice .menu-item")][1].click(); true`);
  check(await heard("think hivemind") && await until(`!!document.querySelector("#brain-choice .brain-qr a[href*='/phone/house']")`, 15, "the QR code"),
    "the house: finished on a phone, with a QR code");
  await js(`[...document.querySelectorAll("#brain-choice .menu-item")][2].click(); true`);
  check(await heard("think homeassistant") && await until(`!document.getElementById("brain-choice")`, 15, "closed"),
    "Home Assistant: the device switches, the choice closes");
  // 4. the lock: the panel's own sign-in
  check(await js(`window.emkay.call("lock_state")`) === "device", "the settings are locked by the panel's code");
  check(await js(`window.emkay.call("unlock", {code: "wrong"})`) === false && await heard("panel login wrong"), "a wrong code is refused");
  check(await js(`window.emkay.call("unlock", {code: "fake-code-1234"})`) === true && await heard("panel login right"), "the right code signs in");
  // 5. ⚙ from the device's panel
  await js(`document.getElementById("menu-button").click(); true`);
  check(await until(`!!document.querySelector(".cp-tiles .cp-tile") || !document.getElementById("menu").hidden`, 30, "⚙"), "⚙ opens");
  log(`device log: ${(await deviceLog()).filter((l) => !l.startsWith("bus ") || /gui|mic|utterance/.test(l)).join(" | ")}`);
} catch (e) {
  log(`FAILED: ${e.message}`);
  failed = true;
} finally {
  ws.close();
  chrome.kill();
  device.kill();
  await sleep(800);
  try { rmSync(profileDir, { recursive: true, force: true }); } catch {}
  process.exit(failed ? 1 : 0);
}
