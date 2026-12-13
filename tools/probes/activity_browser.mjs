// "What's happening?" (#50) in a real (headless) Chromium: ask a few things,
// open menu → What's happening?, and read what it shows: heard, understood
// (skill, intent, pipeline), answered, and what left the device.
//
//   CHROME=~/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome \
//     node tools/probes/activity_browser.mjs [url] [screenshot.png]
import { spawn } from "child_process";
import fs from "fs";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const shot = process.argv[3] || "";
const port = 9347;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, "--user-data-dir=/tmp/emkay-chrome-activity",
  "--window-size=430,932", "--autoplay-policy=no-user-gesture-required", "--no-first-run",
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

try {
  await send("Page.enable");
  await send("Page.navigate", { url });
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 400, "OVOS boot");
  await js(`document.getElementById("start").click(); true`);
  await sleep(45000);   // padatious' first compile
  const questions = /^da/.test(process.env.PHONE_LANG || "")
    ? ["hvad er klokken", "hvad er hovedstaden i Frankrig", "blorp zorp quux"]
    : ["what time is it", "what is the capital of France", "blorp zorp quux"];
  for (const q of questions) {
    // the last one typed, as a person would: the corner follows the questions asked on the page
    if (q === questions.at(-1)) {
      await js(`document.getElementById("type").hidden = false; document.getElementById("type-text").value = ${JSON.stringify(q)};
        document.getElementById("type").requestSubmit(); true`);
    } else await js(`window.emkay.call("say", {text: ${JSON.stringify(q)}})`);
    log(`asked "${q}"`);
    await sleep(14000);
  }
  // the top left corner says what was heard last and how it went (#149); a tap opens the view
  log(`corner: ${await js(`document.getElementById("happened").className + " " + document.getElementById("happened").textContent.trim()`)}`);
  await js(`document.getElementById("happened").click(); true`);
  await until(`document.querySelectorAll("#activity-list .act-turn").length > 0`, 20, "the view");
  await sleep(3000);
  await js(`document.querySelector(".activity-more").open = true; true`);   // folded away under the questions
  log(`setup: ${await js(`document.getElementById("activity-setup").innerText.replace(/\\n/g, " | ")`)}`);
  const turns = await js(`[...document.querySelectorAll("#activity-list .act-turn")].map((b) =>
    [...b.querySelectorAll(".act-line")].map((l) => l.className.replace("act-line act-", "") + ": " +
      l.querySelector(".act-text").textContent + (l.querySelector(".act-sub") ? " [" + l.querySelector(".act-sub").textContent + "]" : "")).join("\\n    "))`);
  log(`heads: ${JSON.stringify(await js(`[...document.querySelectorAll("#activity-list .act-head")].map((h) => h.innerText.replace(/\\n/g, " | "))`))}`);
  // Tell us (#362): not there with Emkay Dev off (an ordinary user, a phone,
  // a kiosk); switched on, Ask and Report under each question – with nothing
  // said in them until the box is ticked, and never what Emkay said back
  log(`tell off: ${await js(`document.querySelectorAll("#activity-list .act-tell").length`)}`);
  await js(`localStorage.setItem("emkay.dev", "1"); true`);
  await sleep(2600);   // the view redraws every two seconds
  log(`tell on: ${await js(`document.querySelectorAll("#activity-list .act-tell").length`)}`);
  const tell = (said) => js(`(() => { const l = [...document.querySelectorAll("#activity-list .act-tell")]
    .find((x) => x.closest(".act-turn").innerText.includes("France")); if (!l) return "none";
    const [ask, rep] = l.querySelectorAll("a"); const body = (h) => new URL(h).searchParams.get("body") || "";
    return [new URL(ask.href).origin + new URL(ask.href).pathname, new URL(ask.href).searchParams.get("category"),
      new URL(rep.href).pathname, /France/.test(body(ask.href)) ? "said" : "not said",
      /Paris/.test(body(ask.href)) ? "answer" : "no answer"].join(" | "); })()`);
  log(`tell ask: ${await tell()}`);
  await js(`[...document.querySelectorAll("#activity-list .act-tell")].find((x) => x.closest(".act-turn").innerText.includes("France")).querySelector("input").click(); true`);
  await sleep(300);
  log(`tell ask, ticked: ${await tell()}`);
  await js(`localStorage.removeItem("emkay.dev"); true`);
  log(`types seen: ${JSON.stringify(await js(`[...new Set(window.emkay.activity.types())]`))}`);
  log(`turns: ${turns.length}`);
  for (const tn of turns) console.log(`  - ${tn}`);
  if (shot) {
    const r = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(shot, Buffer.from(r.result.data, "base64"));
    log(`screenshot ${shot}`);
  }
} catch (e) {
  log(`FAILED: ${e.message}`);
} finally {
  ws.close();
  chrome.kill();
}
