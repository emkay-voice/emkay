// The x-ray (AI Teacher, depth 1) in a real (headless) Chromium: ask a few
// things, read each sentence step by step from the worker (ovos-xray), then
// open the screen the way a skill does (ovos.xray.show on the bus) and read
// what it shows: heard, each pipeline stage with how sure it was, what left
// the house, and what was said with which voice.
//
//   CHROME=~/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome \
//     node tools/probes/xray_browser.mjs [url] [screenshot.png]
//   WINDOW=1400,900 for the big-screen layout (default: a phone, 430,932)
import { spawn } from "child_process";
import fs from "fs";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const shot = process.argv[3] || "";
const port = 9351;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, "--user-data-dir=/tmp/emkay-chrome-xray",
  `--window-size=${process.env.WINDOW || "430,932"}`, "--autoplay-policy=no-user-gesture-required", "--no-first-run",
  `--lang=${process.env.PHONE_LANG || "en-US"}`, `--accept-lang=${process.env.PHONE_LANG || "en-US"}`, "about:blank"], { stdio: "ignore" });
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
async function js(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description;
}
async function until(expression, seconds, what) {
  for (let i = 0; i < seconds * 2; i++) { if (await js(expression)) return; await sleep(500); }
  throw new Error(`timed out waiting for ${what}`);
}
async function screenshot(file) {
  if (!file) return;
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(file, Buffer.from(r.result.data, "base64"));
  log(`screenshot ${file}`);
}

try {
  await send("Page.enable");
  await send("Page.navigate", { url });
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 400, "OVOS boot");
  await js(`document.getElementById("start").click(); true`);
  await sleep(45000);   // padatious' first compile
  const questions = /^da/.test(process.env.PHONE_LANG || "")
    ? ["hvem var Ada Lovelace", "hvad er klokken", "hvad er hovedstaden i Frankrig", "blorp zorp quux"]
    : ["who was Ada Lovelace", "what time is it", "what is the capital of France", "blorp zorp quux"];
  // depth 3: follow the code of each sentence (as AI Teacher does on the bus)
  log(`record: ${await js(`window.emkay.call("xray_record", {on: true})`)}`);
  for (const q of questions) {
    await js(`window.emkay.call("say", {text: ${JSON.stringify(q)}})`);
    log(`asked "${q}"`);
    await sleep(14000);
  }
  // each sentence step by step, as a skill gets it (ovos.xray.turn)
  const turns = await js(`window.emkay.call("xray_turns")`);
  log(`turns: ${turns.length}`);
  for (const x of turns) {
    const w = x.winner ? `${x.winner.stage} ${x.winner.skill_id} ${x.winner.conf}` : "nobody";
    log(`turn "${x.heard.text}" final=${x.final} winner=${w} stages=${x.stages.length} not_tried=${x.not_tried.length} ` +
      `said=${JSON.stringify(x.said)} voice=${x.voice?.module} network=${(x.network || []).length} ` +
      `to=${(x.network || []).map((n) => `${n.host}(${n.who})`).join(",")}`);
    for (const s of x.stages) {
      log(`    ${s.id} ${s.result}${s.guess ? ` guess=${s.guess.intent} conf=${s.guess.conf}` : ""}`);
    }
  }
  // depth 2: the code behind each step, as "Show the code" asks for it
  for (const x of turns) {
    for (const part of ["heard", "winner", ...x.stages.slice(0, 2).map((s) => `stage:${s.id}`), "voice"]) {
      const c = await js(`window.emkay.call("xray_code", {turn: ${JSON.stringify(x.id)}, part: ${JSON.stringify(part)}})`);
      const marked = (c.marked || []).map((n) => (c.lines[n - c.start] || "").trim()).slice(0, 2);
      log(`code "${x.heard.text}" ${part}: ${c.error ? `error=${c.error}` : `${c.name} ${c.file}:${c.start} ` +
        `${c.package} lines=${c.lines.length} marked=${JSON.stringify(marked)}`}`);
    }
  }
  // depth 3: the recording of each sentence, as "Follow the code" plays it
  for (const x of turns) {
    const r = await js(`window.emkay.call("xray_trace", {turn: ${JSON.stringify(x.id)}})`);
    const calls = (r.steps || []).filter((s) => s.ev === "call").map((s) => s.fn);
    log(`trace "${x.heard.text}" recorded=${x.recorded} skill=${r.skill} steps=${(r.steps || []).length} ` +
      `files=${Object.keys(r.files || {}).join(",")} calls=${JSON.stringify([...new Set(calls)].slice(0, 4))}`);
  }
  await js(`window.emkay.call("xray_record", {on: false})`);
  // embeddings: how alike m2v finds sentences, and the intents nearest one
  const m = await js(`window.emkay.call("xray_meaning", {sentence: "what time is it", ` +
    `others: ["tell me the time", "what is time", "it is time to go"]})`);
  log(`meaning available=${m.available}${m.error ? " error=" + m.error : ""} ` + (m.others || []).map((o) => `"${o.sentence}"=${o.score}`).join(" "));
  const n = await js(`window.emkay.call("xray_meaning", {sentence: "what time is it"})`);
  log(`nearest ${(n.nearest || []).slice(0, 3).map((o) => `${o.intent}=${o.score}`).join(" ")}`);
  // a skill opens the screen (AI Teacher, or "show me how you understood that")
  await js(`window.emkay.call("core_send", {raw: JSON.stringify({type: "ovos.xray.show", data: {}, context: {}})}); true`);
  await until(`!document.getElementById("xray").hidden && document.querySelectorAll(".xr-step").length === 4`, 20, "the x-ray screen");
  await sleep(1000);
  log(`screen: ${await js(`[...document.querySelectorAll(".xr-step")].map((s) => s.innerText.replace(/\\n+/g, " | ")).join(" || ")`)}`);
  await screenshot(shot);
  // the sentence before
  await js(`document.getElementById("xray-prev").click(); true`);
  await sleep(500);
  log(`before: ${await js(`document.querySelector(".xr-heard .xr-big").textContent`)}`);
  await screenshot(shot && shot.replace(/\.png$/, "-before.png"));
  await js(`document.getElementById("xray-prev").click(); true`);
  await sleep(500);
  log(`first: ${await js(`document.querySelector(".xr-heard .xr-big").textContent`)}`);
  await screenshot(shot && shot.replace(/\.png$/, "-first.png"));
  // "Show the code" at the skill that answered
  await js(`document.querySelector(".xr-understood > .xr-code-at .xr-code-btn").click(); true`);
  await until(`!!document.querySelector(".xr-understood > .xr-code-at .xr-code-box, .xr-understood > .xr-code-at p")`, 20, "the code");
  await sleep(500);
  log(`shown code: ${await js(`(() => { const b = document.querySelector(".xr-understood > .xr-code-at"); ` +
    `return [b.querySelector(".xr-code-box .xr-sub")?.innerText, b.querySelectorAll(".xr-line").length + " lines", ` +
    `[...b.querySelectorAll(".xr-line.mark")].map((l) => l.innerText.replace(/\\s+/g, " ").trim()).join(" / ")].join(" | "); })()`)}`);
  await screenshot(shot && shot.replace(/\.png$/, "-code.png"));
  // "Follow the code": open the player and step through it
  await js(`document.querySelector(".xr-trace-btn").click(); true`);
  await until(`!!document.querySelector(".xr-trace, .xr-understood .xr-code-at p")`, 20, "the player");
  // three steps on: each click waits for its step to show, so a click made while the player is busy isn't lost
  const step = `(Number((document.querySelector(".xr-trace .xr-trace-bar .xr-sub")?.textContent.match(/Step (\\d+)/) || [])[1]) || 0)`;
  await until(`${step} > 0`, 10, "the first step");
  for (let i = 0; i < 3; i++) {
    const at = await js(step);
    await js(`[...document.querySelectorAll(".xr-trace-ctl")][3].click(); true`);
    await until(`${step} > ${at}`, 10, `step ${at + 1}`);
  }
  log(`player: ${await js(`(() => { const p = document.querySelector(".xr-trace"); if (!p) return "none"; ` +
    `return [p.querySelector(".xr-trace-bar .xr-sub").textContent, p.querySelector(".xr-trace-what").textContent, ` +
    `p.querySelector(".xr-line.mark").innerText.replace(/\\s+/g, " ").trim(), ` +
    `[...p.querySelectorAll(".xr-vars tr")].map((r) => r.innerText.replace(/\\s+/g, "=")).join(" ")].join(" | "); })()`)}`);
  await screenshot(shot && shot.replace(/\.png$/, "-trace.png"));
  await js(`window.emkay.call("core_send", {raw: JSON.stringify({type: "ovos.xray.hide", data: {}, context: {}})}); true`);
  await until(`document.getElementById("xray").hidden`, 10, "the screen to close");
  log("closed by the bus");
} catch (e) {
  log(`FAILED: ${e.message}`);
} finally {
  ws.close();
  chrome.kill();
}
