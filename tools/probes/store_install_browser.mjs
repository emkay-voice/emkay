// Installing from the store (#396) in headless Chromium: ?install=<package> as the store's "Get" opens it, then
//   1. one page on the screen with what the store says about it (name, text, things to say) and Install
//   2. with no code yet, Install asks for the first one on a page of the screen's look, then the page again
//   3. Install runs the control panel's installer and says how it went, and what to say to it
//   4. the skill is loaded, and the page says it is installed when it is opened again
//
//   CHROME=... node tools/probes/store_install_browser.mjs [url] [package] [its name in the store]
import { spawn } from "child_process";
import { rmSync } from "fs";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const pkg = process.argv[3] || "ovos-skill-number-facts";
const name = process.argv[4] || "Numbers";
const profileDir = `/tmp/emkay-chrome-store-install-${Date.now()}`;
const port = 9367;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, "--window-size=1000,700",
  "--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  "--no-first-run", "--lang=en-US", "--accept-lang=en-US", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
let failed = false;
const check = (ok, what) => { log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed = true; };

let target;
for (let i = 0; i < 150 && !target; i++) {
  await sleep(200);
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description;
};
const until = async (expression, seconds, what) => {
  for (let i = 0; i < seconds * 2; i++) { if (await js(expression)) return true; await sleep(500); }
  log(`timed out waiting for ${what}`);
  return false;
};
const card = `document.querySelector(".cp-install")`;
const msg = () => js(`${card}?.querySelector(".cp-msg")?.textContent || ""`);
const tap = (text) => js(`(() => { const b = [...(${card}?.querySelectorAll("button") || [])].find((b) => b.textContent === ${JSON.stringify(text)} && !b.hidden);
  if (b) b.click(); return !!b; })()`);
const window_py = (code) => js(`window.emkay.call("python", {code: ${JSON.stringify(code)}})`);
const loaded = () => js(`window.emkay.call("python", {code: "import json; from emkay_mobile import boot; json.dumps(sorted(boot._manager.plugin_skills))"}).then(JSON.parse)`);

try {
  await send("Runtime.enable");
  await send("Page.navigate", { url: `${url}?lang=en-US&install=${pkg}` });
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 600, "OVOS boot");
  await js(`document.getElementById("start").click(); true`);
  // 1. the page, with the store's words
  check(await until(`!!${card}`, 120, "the install page"), "Get opens one page on the screen");
  check(await until(`${card}.querySelector("h2")?.textContent === ${JSON.stringify(name)}`, 30, "its name"), `it says what it is: ${name}`);
  log(`text: ${await js(`${card}.querySelector(".cp-text")?.textContent`)}`);
  check(await js(`!document.querySelector(".cp-where legend")`), "no house: no question where");
  check(!(await js(`!!document.getElementById("panel-frame").getAttribute("src")`)), "the control panel itself is not opened");
  // 2. Install with no code yet: the first code on a page, then the page again
  check(await until(`[...${card}.querySelectorAll("button")].some((b) => b.textContent === "Install" && !b.hidden)`, 60, "Install"), "Install is there");
  await tap("Install");
  check(await until(`document.querySelectorAll(".cp-code input[type=password]").length === 2`, 30, "the code page"),
    "no code yet: Install asks for one first");
  await js(`(() => { const [a, b] = document.querySelectorAll(".cp-code input[type=password]");
    for (const i of [a, b]) { i.value = "emkay-test-code"; i.dispatchEvent(new Event("input")); }
    document.querySelector(".cp-code form").requestSubmit(); return true; })()`);
  const again = await until(`!!${card} && !document.querySelector(".cp-code")`, 60, "the page again");
  if (!again) log(`code page says: ${await js(`document.querySelector(".cp-code .cp-msg")?.textContent || ""`)}`);
  check(again, "then the install page again");
  // 3. the install
  const before = await loaded();
  // the control panel notices a package installed while it runs by the folders' times (ovos-control-panel#227):
  // they must change here too, in the browser's file system
  const mark = () => window_py("from ovos_webui import pages; repr(pages.installed_mark())");
  const markBefore = await mark();
  await until(`[...${card}.querySelectorAll("button")].some((b) => b.textContent === "Install" && !b.hidden)`, 30, "Install");
  await tap("Install");
  check(await until(`/^Installing |is installed/.test(${card}?.querySelector(".cp-msg")?.textContent || "")`, 120, "installing") === true,
    "Install runs the installer and says so");
  const done = await until(`/is installed|could not|can't/.test(${card}?.querySelector(".cp-msg")?.textContent || "")`, 600, "the end");
  log(`said: ${await msg()}`);
  check(done && /is installed/.test(await msg()), `${name} is installed`);
  check(await js(`!!${card} && !${card}.querySelector(".cp-say").hidden && ${card}.querySelectorAll(".cp-examples li").length > 0`) === true, "it says what to say to it");
  log(`examples: ${await js(`[...${card}.querySelectorAll(".cp-examples li")].map((l) => l.textContent).join(" | ")`)}`);
  await sleep(5000);
  const after = await loaded();
  const added = after.filter((s) => !before.includes(s));
  log(`new skills: ${added.join(", ")}`);
  check(added.some((s) => s.startsWith(pkg)), "the skill is loaded");
  check((await mark()) !== markBefore, "the control panel sees that something was installed");
  // 4. the same Get again: installed already
  await js(`document.querySelector(".host-page .host-x")?.click(); true`);
  await js(`window.emkay.installFromStore(${JSON.stringify(pkg)}); true`);
  check(await until(`/already installed/.test(${card}?.querySelector(".cp-msg")?.textContent || "")`, 60, "already"),
    "opened again, it says it is installed already");
} catch (e) {
  log(`FAILED: ${e.message}`);
  failed = true;
} finally {
  ws.close();
  chrome.kill();
  await sleep(800);
  try { rmSync(profileDir, { recursive: true, force: true }); } catch {}
  process.exit(failed ? 1 : 0);
}
