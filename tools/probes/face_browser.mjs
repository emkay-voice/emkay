// The face (#281): choose a face in ⚙ → Screen and colours over the bus (as a
// skill or the control panel does), see visage change and Emkay keep it, then
// reload and get it back – the preset in the frame's address (?face=), the
// colours over the bus (web/face.js).
//
//   CHROME=... node tools/probes/face_browser.mjs [url]
import { spawn } from "child_process";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const port = 9371;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, "--user-data-dir=/tmp/emkay-chrome-face",
  "--window-size=390,844", "--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream",
  "--use-fake-ui-for-media-stream", "--no-first-run", "--enable-unsafe-swiftshader", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);

let target;
for (let i = 0; i < 150 && !target; i++) {
  await sleep(200);
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
let earlyBus = 0;   // bus messages sent before OVOS was up, and lost (#293)
const EARLY_BUS = /of null \(reading '(core_send|gui_message|gui_sync)'\)/;
const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
  if (m.method === "Runtime.consoleAPICalled") {
    const text = m.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
    if (/face is now/.test(text)) log(`  console: ${text.slice(0, 200)}`);
    if (EARLY_BUS.test(text)) earlyBus++;
  }
  if (m.method === "Runtime.exceptionThrown") {
    const d = m.params.exceptionDetails;
    if (EARLY_BUS.test(`${d.text} ${d.exception?.description ?? ""}`)) earlyBus++;
  }
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description;
};
async function until(expression, seconds, what) {
  for (let i = 0; i < seconds * 2; i++) { if (await js(expression)) return; await sleep(500); }
  throw new Error(`timed out waiting for ${what}`);
}
// booted, started, and visage has said which face it shows (the menu appears)
async function boot() {
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 600, "OVOS boot");
  await js(`document.getElementById("start").click(); true`);
  await until(`!document.getElementById("screen-face-row").hidden`, 120, "the face menu (visage.face.state)");
}
const menu = () => js(`JSON.stringify({face: document.getElementById("screen-face").value,
  presets: document.getElementById("screen-face").options.length,
  query: document.getElementById("visage2").src.split("?")[1]})`);
const choose = (id, value) => js(`(() => { const s = document.getElementById(${JSON.stringify(id)});
  s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event("change")); return true; })()`);

try {
  await send("Runtime.enable");
  await send("Page.navigate", { url });
  await boot();
  log(`menu: ${await menu()}`);
  await choose("screen-face", "mark1");
  await until(`(JSON.parse(localStorage.getItem("emkay.face") || "{}").preset === "mark1")`, 20, "mark1 kept");
  await js(`window.emkay.call("core_send", { raw: JSON.stringify({ type: "visage.face.set", data: { colours: "mint" }, context: {} }) }); true`);
  await until(`(JSON.parse(localStorage.getItem("emkay.face") || "{}").colours === "mint")`, 20, "mint kept");
  log(`kept: ${await js(`localStorage.getItem("emkay.face")`)}`);
  await send("Page.reload");
  await sleep(2000);
  await boot();
  await sleep(4000);
  log(`after reload: ${await menu()}`);
  log(`early bus errors: ${earlyBus}`);
} catch (e) {
  log(`FAILED: ${e.message}`);
} finally {
  ws.close();
  chrome.kill();
}
