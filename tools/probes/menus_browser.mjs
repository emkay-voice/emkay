import { spawn } from "child_process";
import { rmSync } from "fs";

// the browser's profile: each setup's storage lands here, so it goes when the probe ends
const profileDir = `/tmp/emkay-chrome-menus-${Date.now()}`;

const url = process.argv[2] || "http://127.0.0.1:8080/";
const lang = process.env.PHONE_LANG || "en-US";
const port = 9356;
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
// The menus (#339) in headless Chromium:
//   1. ⚙ has "Backup & share" with save, restore, share and emkay.ai/profiles
//   2. About is only about, with a visible "Show Emkay Dev" switch, off
//   3. Emkay Dev is not in ⚙ until switched on; on, it has GitHub, terminal, log
//   4. switched off, it is gone again – and a dev Emkay turns it on by itself
//
//   CHROME=... node tools/probes/menus_browser.mjs [url]
const shown = (elId) => js(`!document.getElementById(${JSON.stringify(elId)}).hidden`);
const openMenu = async () => { await js(`document.getElementById("menu-button").click(); true`); await sleep(500); };
try {
  await send("Runtime.enable");
  await boot(`${url}?lang=en-US`);
  await js(`document.getElementById("start").click(); true`);
  await sleep(3000);
  // 1. Backup & share
  await openMenu();
  check(await shown("menu-backup"), "⚙ has Backup & share");
  check(!(await shown("menu-emkay-dev")), "no Emkay Dev in ⚙ at first");
  await js(`document.getElementById("menu-backup").click(); true`);
  // its page on the screen comes once the lock has answered: wait for it, or for the card
  await until(`!!document.querySelector(".emkay-own-page #menu-save-whole")?.isConnected || !document.getElementById("backup").hidden`,
    15, "Backup & share").catch(() => {});
  await sleep(300);
  // its card, or – with ovos-gui-web's settings – the same entries in its page on the screen
  const backup = `(document.querySelector(".emkay-own-page #menu-save-whole") ? document.querySelector(".emkay-own-page") : document.getElementById("backup"))`;
  check(await js(`!!document.querySelector(".emkay-own-page #menu-save-whole") || !document.getElementById("backup").hidden`) && !(await shown("menu")), "Backup & share opens");
  const card = await js(`${backup}.innerText`);
  log(`backup: ${String(card).replace(/\s+/g, " ").slice(0, 200)}`);
  check(await js(`!!${backup}.querySelector("#menu-save-whole") && !!${backup}.querySelector("#menu-restore-whole") && !!${backup}.querySelector("#menu-share-setup")`),
    "save, restore and share are there");
  check(/emkay\.ai\/profiles/.test(card), "it points at emkay.ai/profiles");
  await js(`(document.querySelector(".host-page .host-back") || document.getElementById("backup-close")).click(); true`);
  // the settings' page on the screen comes when the worker answers, and that takes longer on a slow machine
  const back = `!document.getElementById("menu").hidden || !!document.querySelector(".cp-settings")`;
  await until(back, 60, "⚙ again").catch(() => {});
  check(await js(back), "closing goes back to ⚙");
  // 2. About
  await js(`document.getElementById("menu-about").click(); true`);
  await sleep(500);
  check(!(await js(`!!document.querySelector("#about #menu-github, #about #menu-save-whole, #about #menu-terminal")`)), "About is only about");
  check(await js(`!document.getElementById("about-dev").closest(".menu-dev").hidden && !document.getElementById("about-dev").checked`), "the Emkay Dev switch shows, off");
  // one quiet line to the discussions (#363), and nothing more
  check(await js(`!document.getElementById("about-community").hidden && document.querySelector("#about-community a").href === "https://github.com/orgs/emkay-voice/discussions"`),
    "About has the line to the discussions");
  log(`switch: ${await js(`document.getElementById("about-dev").closest(".menu-dev").innerText.replace(/\\s+/g, " ")`)}`);
  // 3. switched on
  await js(`document.getElementById("about-dev").click(); true`);
  await js(`document.getElementById("about-close").click(); true`);
  await sleep(300);
  check(await shown("menu-emkay-dev"), "on: Emkay Dev is in ⚙");
  await js(`document.getElementById("menu-emkay-dev").click(); true`);
  // its card, or the same buttons in its page on the screen (with ovos-gui-web's settings), once it is there
  const dev = `(!document.getElementById("emkay-dev").hidden || !!document.querySelector(".emkay-own-page #menu-github"))
    && !!document.getElementById("menu-github") && !document.getElementById("menu-github").hidden && !document.getElementById("menu-log").hidden`;
  await until(dev, 15, "Emkay Dev").catch(() => {});
  check(await js(dev), "Emkay Dev has GitHub and the log");
  check(await js(`!document.getElementById("menu-atlas").hidden`), "Emkay Dev has this Emkay on the map");
  await js(`(document.querySelector(".host-page .host-x") || document.getElementById("emkay-dev-close")).click(); true`);
  await sleep(300);
  // 4. off again, and kept so after a reload
  await js(`document.getElementById("menu-about").click(); true`);
  await sleep(300);
  await js(`document.getElementById("about-dev").click(); document.getElementById("about-close").click(); true`);
  await sleep(300);
  check(!(await shown("menu-emkay-dev")), "off: gone from ⚙");
  await boot(`${url}?lang=en-US`);
  check(!(await shown("menu-emkay-dev")), "still off after a reload");
  await js(`localStorage.removeItem("emkay.dev"); true`);
  await boot(`${url}?dev&lang=en-US`);
  await sleep(1000);
  check(await js(`localStorage.getItem("emkay.dev") === "1"`), "a dev Emkay turns it on by itself");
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
