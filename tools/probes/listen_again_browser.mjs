// A skill that asks (speak with expect_response, as get_response, a teacher's question, jamband's answers): Emkay
// listens again by itself when the line has been said – without a tap, a second time too. And while a jam plays.
//
//   CHROME=... node tools/probes/listen_again_browser.mjs [url]
import { spawn } from "child_process";
import { writeFileSync, mkdirSync } from "fs";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const shots = process.argv[3];
if (shots) mkdirSync(shots, { recursive: true });
const port = 9381;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), `--remote-debugging-port=${port}`, "--user-data-dir=/tmp/emkay-chrome-listen", ...(process.env.CHROME_PROXY ? [`--proxy-server=${process.env.CHROME_PROXY}`, "--ignore-certificate-errors"] : []),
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
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed++; log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`); };
/** A bus message as a skill sends it, through the page's own door to the OVOS in the worker. */
const bus = (type, data) => js(`window.emkayScreen.call("core_send", { raw: ${JSON.stringify(JSON.stringify({ type, data, context: { skill_id: "probe.guiweb", source: "probe.guiweb" } }))} }).then(() => true)`);
const SKILL = "probe.guiweb";


await send("Runtime.enable");
await send("Page.enable");
await send("Page.navigate", { url });
await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 900, "OVOS boot");
await js(`document.getElementById("start").click(); true`);
await until(`!!document.querySelector("#gui-web .gui1-display")`, 60, "the ovos-gui-web display");
await sleep(4000);
// what reaches the page from the bus, and when the mic listens
await js(`window.__seen = []; window.emkayScreen.subscribe("core", (raw) => { const m = JSON.parse(raw);
  if (/speak|audio.output|mic.listen|record|utterance/.test(m.type)) window.__seen.push([((performance.now())/1000).toFixed(1), m.type, m.data?.expect_response ?? ""]); });
  window.__listens = 0; new MutationObserver(() => { if (document.getElementById("mic").classList.contains("listening")) window.__listens++; })
    .observe(document.getElementById("mic"), { attributes: true, attributeFilter: ["class"] }); true`);
for (const n of [1, 2, 3]) {
  const before = await js(`window.__listens`);
  await bus("speak", { utterance: `Question number ${n}: how many are coloured?`, expect_response: true, lang: "en-US" });
  const ok = await until(`window.__listens > ${before}`, 25, `listening after question ${n}`).catch(() => false);
  check(`after question ${n} (expect_response) it listens by itself`, ok, await js(`JSON.stringify(window.__seen.slice(-6))`));
  // let that listening end (the fake mic hears its beep, or nothing)
  await until(`!document.getElementById("mic").classList.contains("listening")`, 30, "the listening to end").catch(() => false);
  await sleep(3000);
}
// a jam: its answers ask (expect_response), the music goes on meanwhile
const utter = (text) => bus("recognizer_loop:utterance", { utterances: [text], lang: "en-US" });
await js(`window.__seen = []; true`);
let before = await js(`window.__listens`);
await utter("let's jam");
const jamming = await until(`/🥁|drums|Drums/.test(document.querySelector("#gui-web .page-area")?.innerText || "")`, 60, "the jam's page").catch(() => false);
check("the jam starts and shows its band", jamming);
check("after the jam's first line it listens by itself", await until(`window.__listens > ${before}`, 30, "listening").catch(() => false), await js(`JSON.stringify(window.__seen.slice(-8))`));
for (const said of ["faster", "add the piano"]) {
  await until(`!document.getElementById("mic").classList.contains("listening")`, 30, "the listening to end").catch(() => false);
  await sleep(1500);
  await js(`window.__seen = []; true`);
  before = await js(`window.__listens`);
  await utter(said);
  check(`"${said}" in the jam: answered, then it listens by itself`, await until(`window.__listens > ${before}`, 30, "listening").catch(() => false), await js(`JSON.stringify(window.__seen)`));
}
await utter("stop");
log(`seen: ${await js(`JSON.stringify(window.__seen)`)}`);
log(warnings.slice(0, 10).join("\n"));
log(failed ? `${failed} FAILED` : "all passed");
chrome.kill();
process.exit(failed ? 1 : 0);
