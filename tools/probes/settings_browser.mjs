// ⚙ on Emkay's screen (#373, #383) in headless Chromium:
//   1. ⚙ is the control panel's pinned pages as tiles, and Control panel last
//   2. Control panel: the whole menu, only the pages the screen draws, and the OVOS control panel last
//   3. a described page (Skills) is drawn on the screen; ‹ goes back to the menu
//   4. the OVOS control panel opens in a page, without its own header (?bare=1) but with its menu
//   5. × closes it
//
//   CHROME=... node tools/probes/settings_browser.mjs [url]
import { spawn } from "child_process";
import { rmSync } from "fs";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const profileDir = `/tmp/emkay-chrome-settings-${Date.now()}`;
const port = 9363;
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
const title = () => js(`[...document.querySelectorAll(".host-page h1, .host-title")].map((h) => h.textContent.trim()).filter(Boolean).pop() || ""`);

try {
  await send("Runtime.enable");
  await send("Page.navigate", { url: `${url}?lang=en-US` });
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 600, "OVOS boot");
  await js(`document.getElementById("start").click(); true`);
  await until(`!document.getElementById("menu-button").hidden`, 120, "⚙'s button");
  // the screen (ovos-gui-web) and the panel's menu are up a moment after the start
  await until(`!!document.getElementById("gui-web")`, 60, "the screen");
  await sleep(5000);
  // 1. ⚙ – asked again until it is drawn (the panel answers once OVOS is up)
  let shown = false;
  for (let i = 0; i < 12 && !shown; i++) {
    await js(`document.getElementById("menu-button").click(); true`);
    shown = await until(`document.querySelectorAll(".cp-tiles .cp-tile").length >= 3`, 10, "⚙");
    if (!shown) await js(`document.querySelector(".host-page .host-x")?.click(); document.getElementById("menu").hidden = true; true`);
  }
  check(shown, "⚙ opens on the screen");
  const tiles = await js(`[...document.querySelectorAll(".cp-tiles .cp-tile")].map((b) => b.innerText.split("\\n")[0].trim())`);
  log(`tiles: ${tiles.join(" | ")}`);
  check(tiles.length <= 10 && ["Sound", "Screen", "Backup"].every((n) => tiles.includes(n)), "⚙ has the pinned pages as tiles");
  check(/Control panel/.test(tiles[tiles.length - 1] || "") || tiles.includes("Control panel"), "Control panel is a tile");
  // 2. the whole menu
  await js(`[...document.querySelectorAll(".cp-tiles .cp-tile")].find((b) => !b.dataset.page).click(); true`);
  check(await until(`!!document.querySelector(".cp-menu .cp-row")`, 60, "the whole menu"), "Control panel opens the whole menu");
  const rows = await js(`[...document.querySelectorAll(".cp-menu .cp-row")].map((b) => b.dataset.page)`);
  log(`rows: ${rows.length}, last: ${await js(`[...document.querySelectorAll(".cp-menu .cp-row")].pop()?.innerText.trim()`)}`);
  check(await js(`[...document.querySelectorAll(".cp-menu .cp-row")].pop()?.classList.contains("cp-whole")`)
    && /OVOS control panel/.test(await js(`document.querySelector(".cp-whole")?.innerText || ""`)), "the OVOS control panel is the menu's last row");
  check(!rows.some((p) => ["intents", "settings", "servers", "translate", "personas"].includes(p)),
    "the pages the screen can't draw are not listed");
  // 3. Skills, drawn on the screen, and ‹ back
  await js(`document.querySelector(".cp-menu [data-page=skills]").click(); true`);
  check(await until(`!!document.querySelector(".cp-page")`, 60, "Skills") && (await title()) === "Skills", "Skills is drawn on the screen");
  await js(`document.querySelector(".host-page .host-back").click(); true`);
  check(await until(`!!document.querySelector(".cp-whole")`, 30, "the menu"), "‹ goes back to the whole menu");
  // 4. the OVOS control panel in a page, without its own header
  await js(`document.querySelector(".cp-whole").click(); true`);
  check(await until(`!!document.querySelector(".cp-frame iframe")`, 30, "the panel's page") && /OVOS control panel/.test(await title()),
    "the OVOS control panel opens in a page");
  check(/[?&]bare=1/.test(await js(`document.querySelector(".cp-frame iframe").getAttribute("src")`)), "it is asked for without its header (?bare=1)");
  check(await until(`(() => { const d = document.querySelector(".cp-frame iframe").contentDocument;
      const h = d?.querySelector("body > header"), n = d?.getElementById("sitenav");
      return !!h && getComputedStyle(h).display === "none" && !!n; })()`, 30, "the panel"),
    "the panel shows no header of its own, and keeps its menu");
  // 5. ×
  await js(`document.querySelector(".host-page .host-x").click(); true`);
  check(await until(`!document.querySelector(".cp-frame iframe")`, 15, "closed"), "× closes it");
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
