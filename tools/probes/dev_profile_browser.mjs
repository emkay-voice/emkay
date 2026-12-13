import { spawn } from "child_process";
import { rmSync } from "fs";

// the browser's profile: each setup's storage lands here, so it goes when the probe ends
const profileDir = `/tmp/emkay-chrome-devprofile-${Date.now()}`;

const url = process.argv[2] || "http://127.0.0.1:8080/";
const lang = process.env.PHONE_LANG || "en-US";
const port = 9357;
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
// A dev Emkay with a profile (emkay-voice/code#35) in headless Chromium:
//   1. ?dev&setup=<emkay.ai's own>: the profile runs, in the dev Emkay's
//      storage for that profile
//   2. ?dev#setup=<the project's own, from Emkay Code>: no card asks, it runs
//      in its own dev storage too
//   3. ?dev without a profile: the dev Emkay's usual storage, untouched by them
//
//   CHROME=... node tools/probes/dev_profile_browser.mjs [url]
const home = () => py("import os; os.path.realpath(os.path.expanduser('~/.config'))");
const ready = async (u) => {
  consoleLines.length = 0;
  await send("Page.navigate", { url: u });
  await until(`!!document.querySelector(".setup-ask") || !!window.emkay?.call`, 400, "the dev Emkay");
  await until(`!!document.querySelector(".setup-ask") || window.emkay.call("python", {code: "1"}).then(() => true, () => false)`, 400, "its Python");
};
try {
  await send("Runtime.enable");
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  // 1.
  await ready(`${url}?dev&setup=small-device&lang=en-US`);
  let h = await home();
  log(`home 1: ${h}`);
  check(/pyodide-dev-small-device/.test(h), "emkay.ai's profile in a dev storage of its own");
  // 2.
  const mine = { id: "my-skill-test", name: "My skill, age 8", age: 8, skills: { add: ["ovos-teacher-core"] } };
  await ready(`${url}?dev&lang=da-DK#setup=${b64(mine)}`);
  check(!(await js(`!!document.querySelector(".setup-ask")`)), "the project's own profile: no card");
  h = await home();
  log(`home 2: ${h}`);
  check(/pyodide-dev-my-skill-test/.test(h), "the project's profile in a dev storage of its own");
  // 3.
  await ready(`${url}?dev&lang=en-US`);
  h = await home();
  log(`home 3: ${h}`);
  check(/\/home\/pyodide-dev\/\.config$/.test(h), "without a profile: the dev Emkay's own storage");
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
