// The settings' code (#151, #302): a new Emkay has none and nothing is
// locked; setting the first code on the panel's page unlocks and says it
// locks the settings too; one unlock opens Emkay's menus and the control
// panel (signed in by the worker, never the panel's own sign-in page);
// "Lock" locks both; the panel asks with Emkay's code box; "Keep settings
// unlocked" lasts a reload; signing out on the panel's page locks again.
//
//   CHROME=... node tools/probes/lock_browser.mjs [url]
import { spawn } from "child_process";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const port = 9389;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, "--user-data-dir=/tmp/emkay-chrome-lock",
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
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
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
async function boot() {
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 600, "OVOS boot");
  await js(`document.getElementById("start").click(); true`);
  await sleep(3000);
}
// ⚙, and what its bar says (hidden, or its text and button)
async function bar(wait = true) {
  await js(`document.getElementById("menu").hidden || document.getElementById("menu-close").click();
    document.getElementById("menu-button").click(); true`);
  // the menu asks the worker; right after a reload that can take seconds: the bar comes when it answers
  for (let i = 0; i < (wait ? 20 : 1); i++) {
    await sleep(1500);
    if (!(await js(`document.getElementById("menu-lock").hidden`))) break;
  }
  return js(`(() => { const b = document.getElementById("menu-lock");
    return b.hidden ? "hidden" : b.querySelector("span").textContent + " · " + b.querySelector("button").textContent; })()`);
}
// a panel request as its pages make them (through sw.js), and its status
const panel = (path, method = "GET", body) => js(`fetch("panel${path}", { method: ${JSON.stringify(method)},
  headers: { "content-type": "application/json" }, redirect: "manual",
  ${body ? `body: ${JSON.stringify(JSON.stringify(body))},` : ""} }).then((r) => r.status)`);
const CODE = "probe-code-123";

try {
  await send("Runtime.enable");
  await send("Page.navigate", { url });
  await boot();
  log(`no code: ${await bar(false)}`);
  // the first code, set on the panel's page: unlocked here, and said once
  log(`set code: ${await panel("/api/auth/token", "POST", { new: CODE })}`);
  await until(`!!document.querySelector(".lock-ask")`, 20, "the note");
  log(`note: ${await js(`document.querySelector(".lock-ask h2 span:last-child").textContent`)}`);
  await js(`document.querySelector(".lock-ask button").click(); true`);
  log(`after setting: ${await bar()}`);
  log(`panel while unlocked: ${await panel("/api/config")}`);
  await js(`document.querySelector("#menu-lock-open").click(); true`);
  await sleep(500);
  log(`after lock: ${await bar()}`);
  log(`panel while locked: ${await panel("/api/config")}`);
  // the screen is never locked
  log(`face locked: ${await js(`document.getElementById("screen-face").disabled`)}`);
  // the control panel asks with Emkay's own code box; the code, kept unlocked
  await js(`document.getElementById("menu-panel").click(); true`);
  await until(`!!document.querySelector(".lock-ask input[type=password]")`, 20, "the code box");
  log(`asked: ${await js(`document.querySelector(".lock-ask h2 span:last-child").textContent`)}`);
  await js(`(() => { const b = document.querySelector(".lock-ask");
    b.querySelector("input[type=password]").value = "wrong-code-1";
    b.querySelector("form").requestSubmit(); return true; })()`);
  await sleep(1500);
  log(`wrong: ${await js(`document.querySelector(".lock-ask .error").textContent`)}`);
  await js(`(() => { const b = document.querySelector(".lock-ask");
    b.querySelector("input[type=password]").value = ${JSON.stringify(CODE)};
    b.querySelector("input[type=checkbox]").checked = true;
    b.querySelector("form").requestSubmit(); return true; })()`);
  await until(`!document.getElementById("panel").hidden`, 20, "the panel");
  await sleep(8000);
  log(`panel page: ${await js(`(() => { try { return document.getElementById("panel-frame").contentWindow.location.pathname; } catch (e) { return String(e); } })()`)}`);
  await js(`document.getElementById("panel-close").click(); true`);
  // kept unlocked on this device, also after a reload
  await send("Page.reload");
  await sleep(2000);
  await boot();
  await until(`(window.emkay?.call?.("lock_state") ?? Promise.resolve("")).then((m) => !!m).catch(() => false)`, 30, "the lock's state");
  log(`after reload: ${await bar()}`);
  log(`panel after reload: ${await panel("/api/config")}`);
  // signing out on the panel's page locks again
  await panel("/api/logout", "POST", {});
  await sleep(500);
  log(`after logout: ${await bar()}`);
} catch (e) {
  log(`FAILED: ${e.message}`);
} finally {
  ws.close();
  chrome.kill();
}
