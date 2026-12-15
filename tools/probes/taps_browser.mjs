// Taps on the screen (#279): on the face, the resting screen and a page that
// only shows something a tap starts listening; a tap on a page's own control
// (here a SYSTEM_select button) is the page's (ovos-gui-web, web/gui-web.js).
// Pages are shown with gui.page.show, as a skill shows them.
//
//   CHROME=... node tools/probes/taps_browser.mjs [url]
import { spawn } from "child_process";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const port = 9373;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, "--user-data-dir=/tmp/emkay-chrome-taps",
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
const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description;
};
async function until(expression, seconds, what) {
  for (let i = 0; i < seconds * 2; i++) { if (await js(expression)) return; await sleep(500); }
  throw new Error(`timed out waiting for ${what}`);
}
// a tap, as a finger's (at x, y, or the middle of the screen); the count of taps Emkay took as "listen"
async function tap(at) {
  const p = at || { x: 195, y: 420 };
  for (const type of ["mousePressed", "mouseReleased"])
    await send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", clickCount: 1 });
  await sleep(300);
  return js("window.__taps");
}
const centre = (selector) => js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null;
  const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
const show = (page) => js(`window.emkay.call("core_send", { raw: JSON.stringify({ type: "gui.page.show",
  data: { page_names: [${JSON.stringify(page)}], __from: "probe.skill", __idle: 60 }, context: {} }) }); true`);

try {
  await send("Runtime.enable");
  await send("Page.navigate", { url });
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 600, "OVOS boot");
  await js(`document.getElementById("start").click(); true`);
  await until(`!!document.querySelector("#gui-web .gui1-display")`, 60, "the screen");
  await sleep(10000);
  await js(`window.__taps = 0; window.emkayScreen.tap = () => window.__taps++; true`);
  log(`resting: taps=${await tap()}`);
  await show("SYSTEM_TextFrame");
  await sleep(3000);
  log(`text page: taps=${await tap()}`);
  await js(`window.emkay.call("core_send", { raw: JSON.stringify({ type: "gui.value.set",
    data: { __from: "probe.skill", prompt: "Which one?", items: [{ label: "Red", value: "red" }, { label: "Blue", value: "blue" }] }, context: {} }) }); true`);
  await show("SYSTEM_select");
  await sleep(3000);
  log(`select page: taps=${await tap(await centre("#gui-web .select button"))}`);
  // an HTML page (hygge's screensaver) asks for listening itself, from its own iframe
  const page = "<body style='background:#000'><script>addEventListener('pointerup', () => " +
    "parent.postMessage({ type: 'mycroft.mic.listen' }, '*'));</script></body>";
  await js(`window.emkay.call("core_send", { raw: JSON.stringify({ type: "gui.value.set",
    data: { __from: "probe.skill", html: ${JSON.stringify(page)}, resourceLocation: "" }, context: {} }) }); true`);
  await show("SYSTEM_HtmlFrame");
  await sleep(4000);
  log(`html page frames: ${await js(`document.querySelectorAll("#gui-web .page-area iframe").length`)}`);
  // a tap inside the page's own iframe, as a finger's
  const box = await centre("#gui-web .page-area iframe");
  if (box) {
    for (const type of ["mousePressed", "mouseReleased"])
      await send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
    await sleep(1500);
  }
  log(`html page: taps=${await js("window.__taps")}`);
} catch (e) {
  log(`FAILED: ${e.message}`);
} finally {
  ws.close();
  chrome.kill();
}
