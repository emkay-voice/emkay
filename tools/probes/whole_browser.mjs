import { spawn } from "child_process";
import { rmSync } from "fs";

// the browser's profile: each setup's storage lands here, so it goes when the probe ends
const profileDir = `/tmp/emkay-chrome-whole-${Date.now()}`;

const url = process.argv[2] || "http://127.0.0.1:8080/";
const lang = process.env.PHONE_LANG || "en-US";
const port = 9352;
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
  const r = await Promise.race([send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }),
    sleep(60000).then(() => ({ result: { exceptionDetails: { text: "no answer in 60 s (the page went away?)" } } }))]);
  if (r.result?.exceptionDetails) return `ERROR ${r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text}`;
  return r.result?.result?.value;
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
// My whole Emkay as a file (#332) in headless Chromium:
//   1. an Emkay with a code, a setting and a skill's settings is packed and locked
//   2. a wrong passphrase is refused; the right one gives the same back
//   3. restored "beside": the next start runs it in its own storage, with the
//      code, the setting and the skill's settings, and the address is its link
//
//   CHROME=... node tools/probes/whole_browser.mjs [url]
try {
  await send("Runtime.enable");
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await boot(`${url}?setup=small-device&lang=en-US`);
  // 1. something to keep
  await py("from emkay_mobile import boot as b; b.write_user_config({'emkay_probe': 'kept-4711', 'webui': {'access_token': 'secret-code-123'}}); 'ok'");
  await py("import os, json; p = os.path.expanduser('~/.config/mycroft/skills/ovos-skill-weather.openvoiceos'); os.makedirs(p, exist_ok=True); open(p + '/settings.json', 'w').write(json.dumps({'units': 'probe-units'})); 'ok'");
  const fileText = await js(`window.emkay.whole.packed(window.emkay.call).then((j) => window.emkay.whole.lock(j, "correct horse battery"))`);
  const f = JSON.parse(fileText);
  log(`file: emkay=${f.emkay} v=${f.v} iter=${f.iter} bytes=${fileText.length}`);
  check(!fileText.includes("secret-code-123") && !fileText.includes("kept-4711"), "nothing readable in the file");
  // 2. wrong and right passphrase
  const wrong = await js(`window.emkay.whole.unlock(${JSON.stringify(fileText)}, "wrong one").then(() => "opened").catch((e) => e.message)`);
  check(wrong === "whole.pass.wrong", `a wrong passphrase is refused (${wrong})`);
  const right = await js(`window.emkay.whole.unlock(${JSON.stringify(fileText)}, "correct horse battery")`);
  check(/secret-code-123/.test(right) && /probe-units/.test(right), "the right one gives it back");
  const sum = await js(`window.emkay.call("whole_summary", {raw: ${JSON.stringify(right)}}).then((s) => JSON.stringify(s))`);
  log(`summary: ${sum.slice(0, 300)}`);
  // 3. restore beside
  consoleLines.length = 0;
  await js(`window.emkay.whole.restore({call: window.emkay.call, t: (k) => k, lock: {allow: async () => true}, say: (s) => console.log("[say] " + s),
    file: ${JSON.stringify(fileText)}, pass: "correct horse battery", choose: "beside"}).catch((e) => console.log("[restore error] " + e)); true`);
  // the page starts again on its own; the restored Emkay's address is its link (#setup=)
  for (let i = 0; i < 120 && !/#setup=/.test(await js("location.hash").catch?.(() => "") || ""); i++) await sleep(1000);
  for (const l of consoleLines.filter((l) => /\[say\]|restore error/.test(l))) log(l);
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 400, "the restored Emkay's boot");
  log(`restored line: ${consoleLines.find((l) => /\[emkay\] restored: /.test(l)) || "(none)"}`);
  log(`address: ${(await js("location.search + location.hash")).slice(0, 40)}`);
  log(`home: ${await py("import os; os.path.realpath(os.path.expanduser('~/.config'))")}`);
  const lastLines = () => { for (const l of consoleLines.slice(-12)) log("  | " + l.slice(0, 220)); };
  const user = (code) => py(`from emkay_mobile.boot import read_user_config as r; u = r(); str(${code})`);
  const probe = await user("u.get('emkay_probe')");
  if (probe !== "kept-4711") { log(`got: ${probe}`); lastLines(); }
  check(probe === "kept-4711", "the setting came back");
  check(await user("u.get('webui', {}).get('access_token')") === "secret-code-123", "the code came back");
  check(/probe-units/.test(await py("import os; open(os.path.expanduser('~/.config/mycroft/skills/ovos-skill-weather.openvoiceos/settings.json')).read()")), "the skill's settings came back");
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
