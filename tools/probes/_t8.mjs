// A skill that asks (speak with expect_response, as get_response, a teacher's question, jamband's answers): Emkay
// listens again by itself when the line has been said – without a tap, a second time too. And while a jam plays.
//
//   CHROME=... node tools/probes/listen_again_browser.mjs [url]
import { spawn } from "child_process";
import { writeFileSync, mkdirSync } from "fs";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const shots = process.argv[3];
if (shots) mkdirSync(shots, { recursive: true });
const port = 9384;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), `--remote-debugging-port=${port}`, "--user-data-dir=/tmp/emkay-chrome-setup2", ...(process.env.CHROME_PROXY ? [`--proxy-server=${process.env.CHROME_PROXY}`, "--ignore-certificate-errors"] : []),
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
    if (/\[emkay\]|setup|teacher|math|install|pip/i.test(text)) warnings.push(text.slice(0, 300));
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
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed++; log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`); };
/** A bus message as a skill sends it, through the page's own door to the OVOS in the worker. */
const bus = (type, data) => js(`window.emkayScreen.call("core_send", { raw: ${JSON.stringify(JSON.stringify({ type, data, context: { skill_id: "probe.guiweb", source: "probe.guiweb" } }))} }).then(() => true)`);
const SKILL = "probe.guiweb";



await send("Runtime.enable");
await send("Page.enable");
await send("Page.navigate", { url });
await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 1200, "OVOS boot");
await js(`document.getElementById("start").click(); true`);
await sleep(30000); log("skills: " + await js(`fetch("api/skills").then(r=>r.text()).catch(e=>String(e))`));
await js(`window.__said = []; window.emkayScreen.subscribe("core", (raw) => { const m = JSON.parse(raw); if (/speak$|intent_failure|complete_intent_failure|handler|activate|teacher/.test(m.type)) window.__said.push(m.type + " " + (m.data?.utterance || m.data?.name || m.data?.skill_id || m.data?.intent_type || JSON.stringify(m.data).slice(0,120))); }); true`);
for (const said of ["hvad er en brøk i matematik", "brøker som figurer"]) {
  await js(`window.__said.push("--- ${said}"); true`);
  await bus("recognizer_loop:utterance", { utterances: [said], lang: "da-DK" });
  await sleep(45000);
}
log(await js(`JSON.stringify(window.__said, null, 1)`));
log("WARN/LOG:\n" + warnings.filter(w => /setup|teacher|math|pip|install/i.test(w)).slice(0, 30).join("\n"));
chrome.kill();
process.exit(0);
