// Where Emkay hears and speaks, chosen on "Where does Emkay hear, speak and
// think?" itself (#500), in a real (headless) Chromium: the privacy chip opens
// the control panel's page (py/emkay_privacy), the places are lists on it,
// each saying what leaves the device and which is in use, and "Use this"
// changes where Emkay listens (stt.module) – and back again.
//
//   CHROME=~/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome \
//     node tools/probes/speech_places_browser.mjs [url] [screenshot-prefix]
import { spawn } from "child_process";
import fs from "fs";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const prefix = process.argv[3] || "";
const port = 9351;
// a new Emkay each time: the probe sets a code, which a second run would find
const profile = "/tmp/emkay-chrome-speech-places";
fs.rmSync(profile, { recursive: true, force: true });
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  "--window-size=430,932", "--autoplay-policy=no-user-gesture-required", "--no-first-run",
  "--lang=en-US", "--accept-lang=en-US", "about:blank"], { stdio: "ignore" });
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
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
// an answer within a minute, or "timeout": a worker busy for long must not hang the probe
async function js(expression) {
  const raced = `Promise.race([Promise.resolve().then(() => eval(${JSON.stringify(expression)})),
    new Promise((r) => setTimeout(() => r("timeout"), 60000))])`;
  const r = await send("Runtime.evaluate", { expression: raced, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description;
}
async function until(expression, seconds, what) {
  for (let i = 0; i < seconds * 4; i++) { const v = await js(expression); if (v && v !== "timeout") return true; await sleep(250); }
  throw new Error(`timed out waiting for ${what}`);
}
async function shot(name) {
  if (!prefix) return;
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(`${prefix}${name}.png`, Buffer.from(r.result.data, "base64"));
  log(`screenshot ${prefix}${name}.png`);
}

let failed = false;
const check = (ok, what, more = "") => { log(`${ok ? "ok  " : "FAIL"} ${what}${more ? ` – ${more}` : ""}`); if (!ok) failed = true; };

// the list under a heading on the page: its rows as "title | text | meta | buttons"
const rowsOf = (heading) => js(`(() => {
  const card = [...document.querySelectorAll("#gui-web .page-area section, #gui-web .page-area .cp-card")]
    .find((c) => c.querySelector(":scope > h2")?.textContent.trim() === ${JSON.stringify(heading)});
  return card ? [...card.querySelectorAll("li")].map((li) => [".cp-title", ".cp-text", ".cp-meta"]
    .map((s) => li.querySelector(s)?.textContent.trim() || "").concat(
      [...li.querySelectorAll("button")].map((b) => b.textContent.trim())).join(" | ")) : null; })()`);
// a panel request as its pages make them (through sw.js), and its status or text
const panel = (path, method = "GET", body) => js(`fetch("panel${path}", { method: ${JSON.stringify(method)},
  headers: { "content-type": "application/json" }, redirect: "manual",
  ${body ? `body: ${JSON.stringify(JSON.stringify(body))},` : ""} }).then((r) => r.status + " " + (r.headers.get("content-type") || ""))`);
const sttNow = () => js(`window.emkay.call("speech_options").then((o) => o.stt.now)`);

try {
  await send("Page.enable");
  await send("Page.navigate", { url });
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 400, "OVOS boot");
  for (let i = 0; i < 30 && !(await js(`document.getElementById("start").hidden`)); i++) {
    await js(`document.getElementById("start").click(); true`);
    await sleep(2000);
  }
  await sleep(3000);

  const listen = "Where should Emkay listen?", speak = "Where should Emkay speak?";
  // while Emkay still warms up the page may not open yet: tap the chip again until it does
  const shown = `[...document.querySelectorAll("#gui-web .page-area li")].some((li) => /Here on the device/.test(li.textContent))`;
  for (let i = 0; i < 24 && !(await js(shown)); i++) {
    await js(`document.getElementById("privacy-chip").click(); true`);
    await until(shown, 10, "the places on the page").catch(() => {});
  }
  await until(shown, 5, "the places on the page");
  await sleep(1000);
  const hear = await rowsOf(listen), voice = await rowsOf(speak);
  log(`listen: ${JSON.stringify(hear)}`);
  log(`speak: ${JSON.stringify(voice)}`);
  await shot("1-page");
  check(Array.isArray(hear) && hear.some((r) => /^Here on the device \| .*nothing is sent \| In use now/.test(r)),
    "listen: here on the device, in use, says nothing is sent");
  check(Array.isArray(hear) && hear.some((r) => /^OpenVoiceOS' servers \| What you say is sent .*Use this/.test(r)),
    "listen: OpenVoiceOS' servers, says what is sent, can be chosen");
  check(Array.isArray(voice) && voice.some((r) => /^Here on the device/.test(r)), "speak: here on the device");
  // each place has the corner's icon beside it (the page's pictures, served by the panel)
  log(`picture: ${await panel("/pages/emkay-privacy/device.svg")}`);
  const pics = await js(`[...document.querySelectorAll("#gui-web .page-area li .cp-picture")].map((i) =>
    i.tagName === "IMG" ? (i.naturalWidth ? "shown" : "broken " + i.src) : "none")`);
  log(`pictures: ${JSON.stringify(pics)}`);
  check(Array.isArray(pics) && pics.length > 0 && pics.every((p) => p === "shown"), "every place has its icon");
  check(!(await js(`[...document.querySelectorAll("#gui-web .page-area button")].some((b) => /Change where it (hears|speaks)/.test(b.textContent))`)),
    "no more buttons to Emkay's own cards");

  // without a code nothing can be changed, as on every page of the panel; the first code unlocks
  check(await js(`[...document.querySelectorAll("#gui-web .page-area button")].filter((b) => b.textContent.trim() === "Use this").every((b) => b.disabled)`),
    "no code yet: Use this waits for one");
  log(`set code: ${await panel("/api/auth/token", "POST", { new: "probe-code-123" })}`);
  await until(`!!document.querySelector(".lock-ask")`, 90, "the note").catch(() => {});
  await js(`document.querySelector(".lock-ask button")?.click(); true`);
  await until(`[...document.querySelectorAll("#gui-web .page-area button")].some((b) => b.textContent.trim() === "Use this" && !b.disabled)`,
    120, "Use this to be ready").catch(() => {});

  // choose OpenVoiceOS' servers to listen, on the page; then back
  const before = await sttNow();
  const tap = (place) => js(`(() => {
    const card = [...document.querySelectorAll("#gui-web .page-area section, #gui-web .page-area .cp-card")]
      .find((c) => c.querySelector(":scope > h2")?.textContent.trim() === ${JSON.stringify(listen)});
    const li = [...card.querySelectorAll("li")].find((l) => l.querySelector(".cp-title")?.textContent.trim() === ${JSON.stringify(place)});
    const b = [...li.querySelectorAll("button")].find((x) => x.textContent.trim() === "Use this");
    if (!b || b.disabled) return "no button" + (b ? " (disabled)" : ""); b.click(); return "tapped"; })()`);
  log(`lock: ${await js(`JSON.stringify({ locked: window.emkay.lock.locked, unlocked: window.emkay.lock.unlocked })`)}`);
  log(`tap servers: ${await tap("OpenVoiceOS' servers")}`);
  await sleep(5000);
  log(`said on the page: ${await js(`JSON.stringify([...document.querySelectorAll("#gui-web .page-area .cp-msg")].filter((m) => !m.hidden).map((m) => m.textContent))`)}`);
  const moved = await until(`window.emkay.call("speech_options").then((o) => o.stt.now === "ovos-stt-plugin-server")`, 20, "stt on the servers").catch(() => false);
  check(moved, "Use this: Emkay listens with OpenVoiceOS' servers", `${before} → ${await sttNow()}`);
  await until(`[...document.querySelectorAll("#gui-web .page-area li")].some((li) => /OpenVoiceOS' servers/.test(li.textContent) && /In use now/.test(li.textContent))`,
    15, "the page to follow").catch(() => {});
  await shot("2-servers");
  check(/In use now/.test((await rowsOf(listen) || []).find((r) => r.startsWith("OpenVoiceOS' servers")) || ""), "the page follows");
  log(`tap back: ${await tap("Here on the device")}`);
  const back = await until(`window.emkay.call("speech_options").then((o) => o.stt.now === ${JSON.stringify(before)})`, 20, "stt back").catch(() => false);
  check(back, "and back on the device");
} catch (e) {
  log(`FAILED: ${e.message}`);
  log(`on the screen: ${String(await js(`(document.querySelector("#gui-web .page-area")?.innerText || document.body.innerText).slice(0, 1500)`)).replace(/\n+/g, " | ")}`);
  await shot("failed");
  failed = true;
} finally {
  ws.close();
  chrome.kill();
  process.exit(failed ? 1 : 0);
}
