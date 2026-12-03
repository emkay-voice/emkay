// The camera presence (web/presence.js) in Emkay, in headless Chromium with a
// fake camera playing a video: turned on in the browser PHAL plugin's
// settings, the screen dozes when no face has been seen, wakes when one
// shows up, and a look starts listening. Prints what changed, when.
//
//   CHROME=~/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome \
//     node tools/probes/presence_browser.mjs VIDEO.y4m [url] [seconds]
//
// VIDEO.y4m: e.g. a few seconds of an empty room, then a face looking at the
// camera, then the empty room again (ffmpeg ... -pix_fmt yuv420p out.y4m);
// Chromium plays it in a loop. AUDIO=<file.wav> is the microphone (a quiet room:
// ffmpeg -f lavfi -i anullsrc=r=48000:cl=mono -t 30 silence.wav); without it
// Chromium beeps, and the beeps get heard as words.
import { spawn } from "child_process";

const video = process.argv[2];
const url = process.argv[3] || "http://127.0.0.1:8080/";
const seconds = Number(process.argv[4] || 80);
const port = 9343;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, "--user-data-dir=/tmp/emkay-chrome-presence",
  "--window-size=390,844", "--autoplay-policy=no-user-gesture-required", "--no-first-run",
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  `--use-file-for-fake-video-capture=${video}`,
  ...(process.env.AUDIO ? [`--use-file-for-fake-audio-capture=${process.env.AUDIO}`] : []),
  "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);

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
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
  if (m.method === "Runtime.consoleAPICalled" && !m.sessionId) {
    const text = m.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
    if (/presence|camera|doze/i.test(text)) log(`console: ${text.slice(0, 200)}`);
  }
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
async function js(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description;
}
async function until(expression, secs, what) {
  for (let i = 0; i < secs * 2; i++) {
    if (await js(expression)) return;
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${what}`);
}
const py = (code) => js(`window.emkay.call("python", {code: ${JSON.stringify(code)}})`);

let failed = false;
try {
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Page.navigate", { url });
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 400, "OVOS boot");
  log("booted");
  await js(`document.getElementById("start").click(); true`);
  await sleep(3000);
  await py(`from emkay_mobile import boot
from ovos_bus_client.message import Message
boot.bus().emit(Message("configuration.patch", {"config": {"PHAL": {"ovos-phal-plugin-browser": {
  "sensors": {"camera_presence": True},
  "camera_presence": {"sleep_after": 0.25, "sleep_in_dark": True, "look_to_talk": True}}}}}))
"patched"`);
  log("camera_presence turned on (doze after 15 s without a face)");
  // turned on from the bus, the browser may want a tap first ("Tap to allow")
  await sleep(2000);
  if (await js(`!!document.querySelector("#sensor-tip:not([hidden]) .allow")`)) {
    await js(`document.querySelector("#sensor-tip .allow").click(); true`);
    log("tapped Allow");
  }
  const state = () => js(`JSON.stringify({
    doze: !document.getElementById("doze").hidden && document.getElementById("doze").classList.contains("on"),
    mic: document.getElementById("mic").className,
    caption: document.getElementById("caption").hidden ? "" : document.getElementById("caption-text").textContent })`);
  const sensors = () => py(`import json
import ovos_phal_plugin_browser as phal
p = phal.plugin()
json.dumps({"state": p.sensor_states.get("camera_presence"),
            **{k: v[0] for k, v in p.sensors.items() if k.startswith("camera_")}})`);
  let last = "", lastS = "";
  const seen = { doze: false, listening: false, person: false };
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const s = await state();
    if (s !== last) { log(`page ${s}`); last = s; }
    const sen = await sensors();
    if (sen !== lastS) { log(`sensors ${sen}`); lastS = sen; }
    const o = JSON.parse(s), so = JSON.parse(sen || "{}");
    seen.doze ||= o.doze;
    seen.listening ||= o.mic.includes("listening");
    seen.person ||= so.camera_person === true;
    await sleep(500);
  }
  log(`seen: ${JSON.stringify(seen)}`);
  failed = !(seen.doze && seen.listening && seen.person);
} catch (e) {
  log(`error: ${e.message}`);
  failed = true;
} finally {
  chrome.kill();
}
process.exit(failed ? 1 : 0);
