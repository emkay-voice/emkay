import { spawn } from "child_process";
import { rmSync } from "fs";

// the browser's profile: each setup's storage lands here, so it goes when the probe ends
const profileDir = `/tmp/emkay-chrome-kiosk-${Date.now()}`;

const url = process.argv[2] || "http://127.0.0.1:8080/";
const lang = process.env.PHONE_LANG || "en-US";
const port = 9354;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`,
  // wide, so the terminal opens beside Emkay; sound and a fake microphone, so the first tap starts it
  "--window-size=1100,800", "--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream",
  "--use-fake-ui-for-media-stream", "--no-first-run", `--lang=${lang}`, `--accept-lang=${lang}`, "about:blank"], { stdio: "ignore" });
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
const consoleLines = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
  if (m.method === "Target.attachedToTarget" && m.params.targetInfo.type === "worker") {
    const sid = m.params.sessionId;
    for (const method of ["Runtime.enable", "Runtime.runIfWaitingForDebugger"]) ws.send(JSON.stringify({ id: ++id, method, sessionId: sid }));
    ws.send(JSON.stringify({ id: ++id, method: "Target.setAutoAttach", sessionId: sid,
      params: { autoAttach: true, waitForDebuggerOnStart: false, flatten: true } }));
  }
  if (m.method === "Runtime.consoleAPICalled") {
    consoleLines.push(m.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
  }
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
async function js(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description;
}
async function until(expression, seconds, what) {
  for (let i = 0; i < seconds * 2; i++) { if (await js(expression)) return; await sleep(500); }
  throw new Error(`timed out waiting for ${what}`);
}

// A ready-made setup (#325, #326) in headless Chromium:
//   1. one of the site's own (?setup=small-device): no question, its own
//      storage, Emkay Light, only its skills plus Emkay's own
//   2. the Emkay without ?setup= is untouched by it
//   3. a setup in the link from elsewhere (#setup=): the card asks first; its
//      learner, scripts and age are laid in, and the terminal names the scripts
//   4. a kiosk setup from elsewhere is refused and Emkay starts as usual
//
//   CHROME=... node tools/probes/profiles_browser.mjs [url]
let failed = false;
const check = (ok, what) => { log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed = true; };
const py = (code) => js(`window.emkay.call("python", {code: ${JSON.stringify(code)}})`);
const conf = (expr) => py(`from ovos_config import Configuration as C; c = C(); str(${expr})`);
const boot = async (u) => {
  consoleLines.length = 0;
  await send("Page.navigate", { url: u });
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden || !!document.querySelector(".setup-ask")`, 400, "OVOS boot or the card");
};
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
// A kiosk (#326) in headless Chromium: emkay.ai's reception profile
//   1. starts locked, with no wake word (tap to talk)
//   2. keeps nothing: what was changed is gone at the next start
//   3. the sign to print, in Danish
//
//   CHROME=... node tools/probes/kiosk_browser.mjs [url]
try {
  await send("Runtime.enable");
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await boot(`${url}?setup=kiosk-reception&lang=en-US`);
  await js(`document.getElementById("start").click(); true`);
  await sleep(4000);
  log(`wake: ${await js("String(window.emkay.wake.state)")}`);
  check(/^off: tap to talk/.test(await js("String(window.emkay.wake.state)")), "no wake word: tap to talk");
  check(!!(await js(`window.emkay.call("lock_state")`)), "the settings are locked");
  check(await js(`document.getElementById("about-community").hidden`), "no line to the discussions (#363)");
  await py("from emkay_mobile import boot as b; b.write_user_config({'kiosk_probe': 'left-behind'}); 'ok'");
  await js(`window.emkay.call("sync")`);
  // 2. the next person
  await boot(`${url}?setup=kiosk-reception&lang=en-US`);
  const left = await py("from emkay_mobile.boot import read_user_config as r; str(r().get('kiosk_probe'))");
  check(left === "None", `nothing kept from before (${left})`);
  check(await py("from emkay_mobile.boot import read_user_config as r; str((r().get('emkay') or {}).get('setup_applied'))") === "kiosk-reception-en-us", "laid in again from the profile");
  // 3. the sign
  await send("Page.navigate", { url: `${url}sign.html?lang=da-DK` });
  await sleep(3000);
  const sign = await js(`document.body.innerText`);
  log(`sign: ${String(sign).replace(/\s+/g, " ").slice(0, 160)}`);
  check(/Tryk på mikrofonen/.test(sign) && /bliver gemt/.test(sign), "the sign, in Danish");
} catch (e) {
  log(`FAILED: ${e.message}`);
  failed = true;
} finally {
  ws.close();
  chrome.kill();
  await sleep(1000);
  try { rmSync(profileDir, { recursive: true, force: true }); } catch {}
  process.exit(failed ? 1 : 0);
}
