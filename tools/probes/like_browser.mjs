import { spawn } from "child_process";
import { rmSync } from "fs";

// the browser's profile: each setup's storage lands here, so it goes when the probe ends
const profileDir = `/tmp/emkay-chrome-like-${Date.now()}`;

const url = process.argv[2] || "http://127.0.0.1:8080/";
const lang = process.env.PHONE_LANG || "en-US";
const port = 9353;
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
// A new Emkay that joined My Emkay "like …" (#333), in headless Chromium –
// without a real group: the part after joining.
//   1. like another of my Emkays: its setup is read from the group's values
//      ("emkay.devices"), laid into this Emkay, and it starts again set up
//   2. like a profile kept in My Emkay ("emkay.profiles")
//   3. like one of emkay.ai's ready-made profiles
//
//   CHROME=... node tools/probes/like_browser.mjs [url]
try {
  await send("Runtime.enable");
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await boot(`${url}?lang=en-US`);
  // 1. a device's published setup (a group of one reads its own values too)
  const kitchen = { name: "kitchen", profile: { id: "shared", name: "kitchen", lang: "en-US", base: "light",
    persist: "once", skills: { remove: ["ovos-skill-karaoke"] }, settings: { probe_like: "kitchen-4711" } } };
  await js(`window.emkay.call("core_send", {raw: JSON.stringify({type: "ovos.sync.set", data: {ns: "emkay.devices", key: "probe-kitchen", value: ${JSON.stringify(kitchen)}}})}); true`);
  await sleep(1500);
  consoleLines.length = 0;
  await js(`window.emkay.setUpLike("device:probe-kitchen"); true`);
  for (let i = 0; i < 90 && !consoleLines.some((l) => /set up like device:probe-kitchen/.test(l)); i++) await sleep(1000);
  log(`applied: ${consoleLines.find((l) => /set up like/.test(l)) || "(none)"}`);
  await sleep(4000);
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 400, "the start after");
  const u = (code) => py(`from emkay_mobile.boot import read_user_config as r; u = r(); str(${code})`);
  check(await u("u.get('probe_like')") === "kitchen-4711", "the kitchen's setting is here");
  check(await u("(u.get('emkay') or {}).get('profile')") === "light", "Emkay Light, like the kitchen");
  check(/ovos-skill-karaoke/.test(await u("(u.get('skills') or {}).get('blacklisted_skills', [])")), "karaoke left out, like the kitchen");
  log(`home: ${await py("import os; os.path.realpath(os.path.expanduser('~/.config'))")}`);
  // 2. a profile kept in My Emkay ("emkay.profiles", #333)
  const kept = { name: "Grandma's", from: "kitchen", profile: { id: "shared", name: "Grandma's", lang: "en-US",
    base: "full", persist: "once", settings: { probe_like: "grandma-0815" } } };
  await js(`window.emkay.call("core_send", {raw: JSON.stringify({type: "ovos.sync.set", data: {ns: "emkay.profiles", key: "grandmas", value: ${JSON.stringify(kept)}}})}); true`);
  await sleep(1500);
  consoleLines.length = 0;
  await js(`window.emkay.setUpLike("saved:grandmas"); true`);
  for (let i = 0; i < 90 && !consoleLines.some((l) => /set up like saved:grandmas/.test(l)); i++) await sleep(1000);
  log(`applied: ${consoleLines.find((l) => /set up like/.test(l)) || "(none)"}`);
  await sleep(4000);
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 400, "the start after");
  check(await u("u.get('probe_like')") === "grandma-0815", "set up like a profile kept in My Emkay");
  // 3. one of emkay.ai's own
  consoleLines.length = 0;
  await js(`window.emkay.setUpLike("emkay:demo-kids"); true`);
  for (let i = 0; i < 180 && !consoleLines.some((l) => /set up like emkay:demo-kids/.test(l)); i++) await sleep(1000);
  log(`applied: ${consoleLines.find((l) => /set up like/.test(l)) || "(none)"}`);
  await sleep(4000);
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 400, "the start after");
  check(await u("(u.get('emkay') or {}).get('setup_applied')") === "demo-kids", "set up like emkay.ai's demo for kids");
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
