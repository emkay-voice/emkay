// Kept builds (#216): the Pages site with its kept builds (tools/kept_builds.py)
// in a real headless Chromium. /boot/ lists them; the oldest one boots through
// its own service worker with the files it shares fetched from elsewhere on
// the site; a device staying on a build is sent there, ?newest stays; a build
// that is no longer kept goes to /boot/ and is forgotten.
//
//   EMKAY_SITE=build/pages python3 tools/serve.py &
//   CHROME=... node tools/probes/kept_browser.mjs [url]
import { spawn } from "child_process";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const port = 9351;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, "--user-data-dir=/tmp/emkay-chrome-kept",
  "--window-size=390,844", "--no-first-run", "--lang=en-US", "about:blank"], { stdio: "ignore" });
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
  for (let i = 0; i < seconds * 2; i++) { if (await js(expression).catch(() => false)) return; await sleep(500); }
  throw new Error(`timed out waiting for ${what}`);
}
const open = (path) => send("Page.navigate", { url: new URL(path, url).href });
function check(ok, what) { if (!ok) throw new Error(what); }

let failed = false;
try {
  await send("Page.enable");
  const builds = await (await fetch(new URL("builds.json", url))).json();
  const oldest = builds.builds[builds.builds.length - 1];
  log(`builds.json: newest ${builds.newest}, kept ${builds.builds.map((b) => b.build).join(" ")}`);

  // /boot/ lists them
  await open("boot/");
  await until(`document.querySelectorAll("#cards .card").length > 0`, 30, "the version cards");
  const cards = await js(`document.querySelectorAll("#cards .card").length`);
  log(`boot cards: ${await js(`[...document.querySelectorAll("#cards .card h2")].map(h => h.firstChild.textContent).join(" | ")`)}`);
  check(cards === builds.builds.length + (builds.stable ? 1 : 0), "a card per kept version");
  // test builds of pull requests (#290) under their own heading
  const tests = await js(`document.querySelectorAll("#test-cards .card").length`);
  log(`test builds: ${tests}`);
  check(tests === (builds.tests || []).length, "a card per test build");

  // what this device knows (#217): the newest started fine, the oldest
  // crashed, and data from a level above every build makes them all older
  const level = Math.max(...builds.builds.map((b) => Number(b.data) || 1)) + 1;
  await js(`localStorage.setItem("emkay.started", ${JSON.stringify(JSON.stringify({ [builds.newest]: "ok", [oldest.build]: "crashed" }))});
    localStorage.setItem("emkay.data", "${level}"); true`);
  await open("boot/");
  await until(`document.querySelectorAll("#cards .card").length > 0`, 30, "the version cards again");
  const marks = await js(`JSON.stringify({ ok: document.querySelectorAll("#cards .chip.ok").length,
    crashed: document.querySelectorAll("#cards .chip.bad").length,
    older: document.querySelectorAll("#cards .warn").length })`);
  log(`marks: ${marks}`);
  const m = JSON.parse(marks);
  // (Stable may be the same build as a kept one, and then shows its mark too)
  // with no build before the newest (a test build took its room), the newest is the oldest too: one mark, crashed
  const alone = oldest.build === String(builds.newest);
  check(m.crashed >= 1 && (alone || m.ok >= 1), "started fine / crashed marks");
  check(m.older === cards, "older than your data on every card");
  await js(`localStorage.removeItem("emkay.started"); localStorage.removeItem("emkay.data"); true`);
  if (process.env.SHOT) {
    const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
    (await import("fs")).writeFileSync(process.env.SHOT, Buffer.from(shot.result.data, "base64"));
  }

  // the oldest kept build boots through its own service worker
  await open(oldest.path);
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 600, "the kept build's boot");
  const worker = await js(`new URL(navigator.serviceWorker.controller.scriptURL).pathname`);
  const booted = await js(`fetch("build.json").then(r => r.json()).then(b => String(b.build))`);
  log(`kept build worker: ${worker}`);
  log(`kept build booted: build ${booted}`);
  check(worker.endsWith(`/${oldest.path}sw.js`) && booted === oldest.build, "the kept build runs as itself");
  const shared = Object.keys(await (await fetch(new URL(oldest.path + "kept.json", url))).json()).length;
  log(`shared files: ${shared}`);

  // staying on a build: the newest sends the device there; ?newest stays
  await js(`localStorage.setItem("emkay.pin", "${oldest.path}"); true`);
  await open("");
  await until(`location.pathname.endsWith("/${oldest.path}")`, 30, "the pinned build");
  log(`pinned start: ${await js("location.pathname")}`);
  await open("?newest");
  await sleep(1500);
  const stayed = await js("location.pathname + location.search");
  log(`?newest: ${stayed}`);
  check(stayed.endsWith("/?newest"), "?newest stays on the newest");

  // a build that is no longer kept: /boot/ says so, the pin is forgotten
  await js(`localStorage.setItem("emkay.pin", "b/1/"); true`);
  await open("b/1/");
  await until(`location.pathname.endsWith("/boot/") && !document.getElementById("notice").hidden`, 30, "the gone notice");
  const pin = await js(`String(localStorage.getItem("emkay.pin"))`);
  log(`gone: ${await js(`document.getElementById("notice-text").textContent`)} pin=${pin}`);
  check(pin === "null", "a build no longer kept is forgotten");
} catch (e) {
  failed = true;
  log(`FAILED: ${e.message}`);
} finally {
  ws.close();
  chrome.kill();
}
process.exit(failed ? 1 : 0);
