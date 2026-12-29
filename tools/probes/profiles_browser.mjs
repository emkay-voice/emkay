import { spawn } from "child_process";
import { rmSync } from "fs";

// the browser's profile: each setup's storage lands here, so it goes when the probe ends
const profileDir = `/tmp/emkay-chrome-setup-${Date.now()}`;

const url = process.argv[2] || "http://127.0.0.1:8080/";
const lang = process.env.PHONE_LANG || "en-US";
const port = 9351;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`,
  // wide, so the terminal opens beside Emkay; sound and a fake microphone, so the first tap starts it
  "--window-size=1100,800", "--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream",
  "--use-fake-ui-for-media-stream", "--no-first-run", `--lang=${lang}`, `--accept-lang=${lang}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);

let target, ws;
for (let i = 0; i < 150 && !target; i++) {
  await sleep(200);
  try {
    target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json())
      .find((t) => t.type === "page" && t.url.startsWith("about:blank"));
  } catch {}
}
let id = 0;
const pending = new Map();
const consoleLines = [];
async function connect(to) {
  ws = new WebSocket(to.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = heard;
}
const heard = (e) => {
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
await connect(target);
/** A tab of its own for what comes next: the old one can still be busy (it speaks, it loads a voice), and leaving it could hang. */
async function freshTab() {
  const next = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
  await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`);
  pending.clear();
  target = next;
  await connect(target);
  await attach();
}
async function attach() {
  await send("Runtime.enable");
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
}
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
//      learner, scripts and age are laid in, the terminal names the scripts, and
//      the demo house it adds (a PHAL plugin) is started: its lights can be turned off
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
try {
  await attach();

  // 1. the site's own
  await boot(`${url}?setup=small-device&lang=en-US`);
  check(!(await js(`!!document.querySelector(".setup-ask")`)), "the site's own setup doesn't ask");
  log(`setup line: ${consoleLines.find((l) => /\[emkay\] setup:/.test(l)) || "(none)"}`);
  log(`profile: ${await conf("c.get('emkay', {}).get('profile')")}`);
  log(`setup applied: ${await conf("c.get('emkay', {}).get('setup_applied')")}`);
  const bl = await conf("c.get('skills', {}).get('blacklisted_skills', [])");
  check(/ovos-skill-jamband/.test(bl) && !/ovos-skill-weather/.test(bl) && !/ovos-skill-guardian/.test(bl),
    "only its skills, and Emkay's own: jamband out, weather and guardian in");
  log(`home: ${await py("import os; os.path.realpath(os.path.expanduser('~/.config'))")}`);

  // 2. the Emkay without ?setup=
  await boot(url);
  log(`plain setup applied: ${await conf("c.get('emkay', {}).get('setup_applied')")}`);
  log(`plain home: ${await py("import os; os.path.realpath(os.path.expanduser('~/.config'))")}`);

  // 3. from elsewhere, in the link
  const mine = { id: "probe-test", name: "Probe test", age: 12, learner: "Mads", terminal: true,
    skills: { remove: ["ovos-skill-karaoke"], add: ["ovos-home-plugin-demo"] },
    scripts: { "routing.sh": 'xray "what time is it"\n' } };
  await boot(`${url}?lang=en-US#setup=${b64(mine)}`);
  check(await js(`!!document.querySelector(".setup-ask")`), "a setup from elsewhere asks first");
  log(`card: ${await js(`[...document.querySelectorAll(".setup-ask li")].map((l) => l.textContent).join(" | ")`)}`);
  await js(`document.querySelector(".setup-ask .yes").click(); true`);
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 400, "OVOS boot");
  log(`setup applied: ${await conf("c.get('emkay', {}).get('setup_applied')")}`);
  check(/ovos-skill-karaoke/.test(await conf("c.get('skills', {}).get('blacklisted_skills', [])")), "karaoke left out");
  log(`scripts: ${await py("import os; sorted(os.listdir(os.path.expanduser('~/scripts')))")}`);
  log(`learner: ${await py("from ovos_teacher_core.progress import Progress; str(Progress().learner())")}`);
  log(`terminal installed: ${await py("from emkay_mobile import terminal; str(terminal.available())")}`);
  await js(`document.getElementById("start").click(); true`);
  const screenText = `window.emkay?.terminal?.screen?.() || ""`;
  for (let i = 0; i < 60 && !/routing\.sh/.test(await js(screenText) || ""); i++) await sleep(1000);
  const term = await js(screenText) || "";
  log(`terminal open: ${await js("!!window.emkay?.terminal?.open")}`);
  check(/sh ~\/scripts\/routing\.sh/.test(term), "the terminal opens beside Emkay and names the profile's script");
  log(`terminal: ${term.replace(/\s+/g, " ").slice(0, 300)}`);

  await js(`window.emkay.call("term_input", { sid: "1", data: "ovos-say-to 'turn off the ceiling lamp in the living room'\\r" }).then(() => true)`);
  for (let i = 0; i < 90 && !/» .*lamp/i.test(await js(screenText) || ""); i++) await sleep(1000);
  const lamp = ((await js(screenText)) || "").split("\n").filter((l) => l.startsWith("»")).join(" ");
  check(/turned off|is off/i.test(lamp), `the profile's demo house is there: ${lamp || "(no answer)"}`);

  // 4. a kiosk from elsewhere
  await freshTab();
  await boot(`${url}#setup=${b64({ id: "probe-kiosk", persist: "never" })}`);
  check(!(await js(`!!document.querySelector(".setup-ask")`)), "a kiosk from elsewhere doesn't even ask");
  log(`caption: ${await js(`document.getElementById("caption")?.textContent || ""`)}`);
  log(`kiosk setup applied: ${await conf("c.get('emkay', {}).get('setup_applied')")}`);
  // 5. pinned versions and GitHub skills (#344), checked in the page itself
  const pins = await js(`import("./setup.js").then(async (m) => {
    const here = new URL("https://app.emkay.ai/?setup=x");
    const ok = (f) => { try { f(); return true; } catch { return false; } };
    return JSON.stringify({
      build: await m.pinnedAddress("b/412", here, { build: "435" }),
      same: await m.pinnedAddress("b/435", here, { build: "435" }),
      version: ok(() => m.check({ skills: { add: ["ovos-skill-yatzy==0.4.2", "github:emkay-voice/ovos-skill-yatzy@main"] } })),
      removeGithub: ok(() => m.check({ skills: { remove: ["github:a/b"] } })),
      warn: m.summary(m.check({ skills: { add: ["github:a/b"] } }), (k) => k).filter((l) => l.warn).map((l) => l.text),
    });
  })`);
  log(`pins: ${pins}`);
  const pin = JSON.parse(pins || "{}");
  check(pin.build === "https://app.emkay.ai/b/412/?setup=x" && pin.same === null, "a pinned build: over there, or here when it is this one");
  check(pin.version && !pin.removeGithub, "skills by version and from GitHub");
  check((pin.warn || []).includes("setup.warn.github"), "GitHub skills are said in red");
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
