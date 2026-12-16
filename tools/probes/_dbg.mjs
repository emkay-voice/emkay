// The screen, ovos-gui-web (web/gui-web.js): start Emkay and see the face drawn
// in the page itself and the legacy bridge welcomed; a page shown the way a
// skill shows it (gui.value.set and gui.page.show on the bus), a page as data,
// an answer from the screen, taps and swipes, screensavers, what is said, a
// real skill's page and timer, the face switched in ⚙ → Screen.
//
//   CHROME=... node tools/probes/guiweb_browser.mjs [url] [screenshot dir]
import { spawn } from "child_process";
import { writeFileSync, mkdirSync } from "fs";

const url = process.argv[2];
const shots = process.argv[3];
if (shots) mkdirSync(shots, { recursive: true });
const port = 9388;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, "--user-data-dir=/tmp/emkay-chrome-dbg",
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
const warnings = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
  if (m.method === "Runtime.consoleAPICalled") {
    const text = m.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
    if (/gui-web|ovos-gui-web/.test(text)) warnings.push(text.slice(0, 200));
  }
  if (m.method === "Runtime.exceptionThrown") warnings.push(`exception: ${m.params.exceptionDetails.exception?.description?.slice(0, 200)}`);
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description;
};
async function until(expression, seconds, what) {
  for (let i = 0; i < seconds * 2; i++) { if (await js(expression)) return true; await sleep(500); }
  throw new Error(`timed out waiting for ${what}`);
}
async function shot(name) {
  if (!shots) return;
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${shots}/${name}.png`, Buffer.from(r.result.data, "base64"));
}
const bus = (type, data) => js(`window.emkayScreen.call("core_send", { raw: ${JSON.stringify(JSON.stringify({ type, data, context: { skill_id: "probe.x", source: "probe.x" } }))} }).then(() => true)`);
const py = (code) => js(`window.emkay.call("python", {code: ${JSON.stringify(code)}}).then(String)`);
await send("Runtime.enable"); await send("Page.enable");
await send("Page.navigate", { url });
await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 900, "boot");
await js(`document.getElementById("start").click(); true`);
await until(`document.querySelector("#gui-web .link")?.classList.contains("up")`, 90, "bridge");
await sleep(8000);
log(await py(`
from ovos_config import Configuration
import importlib.util
c = Configuration().get("media", {})
str({k: c.get(k) for k in ("video_players", "preferred_video_services")}) + " qt5=" + str(bool(importlib.util.find_spec("ovos_plugin_qt5"))) + " defaults=" + str(Configuration().get("emkay_mobile_defaults"))
`));
await js(`window.__seen = []; window.emkayScreen.subscribe("core", (raw) => { try { const t = JSON.parse(raw).type; if (/common_play|gui\\.player|gui\\.page/.test(t)) window.__seen.push(t); } catch {} }); true`);
await bus("ovos.common_play.play", { media: { uri: "https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/360/Big_Buck_Bunny_360_10s_1MB.mp4", title: "Big Buck Bunny", playback: 1, media_type: 1, skill_id: "probe.x" }, playlist: [], skill_id: "probe.x" });
await sleep(10000);
log(await js(`JSON.stringify(window.__seen.slice(0, 40))`));
log(await py(`
import gc, sys
from ovos_media.media_backends.video import VideoService
vs = [o for o in gc.get_objects() if isinstance(o, VideoService)]
out = []
for v in vs:
    out.append(("services", [type(s).__name__ for s in getattr(v, "services", [])], "loaded", list(getattr(v, "loaded", {}) or {})[:5] if isinstance(getattr(v, "loaded", None), dict) else str(getattr(v, "_loaded", ""))[:200]))
from ovos_plugin_manager.ocp import find_ocp_video_plugins
out.append(("found", list(find_ocp_video_plugins().keys())))
out.append([m for m in sys.modules if "qt5" in m])
str(out)
`));
log(await py(`
import ovos_media, sys
s = [m for m in sys.modules if "ovos_media" in m or "qt5" in m]
str(s[:30])
`));
chrome.kill(); process.exit(0);
