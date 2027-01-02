// "It's Andreas now" on an Emkay that thinks for itself (emkay#461). The house's list comes as
// ovos-PHAL-plugin-peers brings it (ovos.people.house.get.response, from the house); the sentence is
// heard here, answered here, and the house is told. Before that nothing is different.
//
//   CHROME=... node tools/probes/people_browser.mjs [url]
import { spawn } from "child_process";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const port = 9381;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, "--user-data-dir=/tmp/emkay-chrome-people",
  "--window-size=390,844", "--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream",
  "--use-fake-ui-for-media-stream", "--no-first-run", "--enable-unsafe-swiftshader", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);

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
async function until(expression, seconds, what) {
  for (let i = 0; i < seconds * 2; i++) { if (await js(expression)) return; await sleep(500); }
  throw new Error(`timed out waiting for ${what}`);
}
const py = (code) => js(`window.emkay.call("python", {code: ${JSON.stringify(code)}})`);
/** Say it as if it was heard, and what came back: what was said, and what the house was told. */
async function say(text) {
  await py(`_said.clear()\nboot._bus.emit(Message("recognizer_loop:utterance", {"utterances": [${JSON.stringify(text)}], "lang": "en-US"}))\n1`);
  for (let i = 0; i < 60; i++) {
    if (await py(`any(t == "speak" for t, _ in _said)`) === true || await py(`str(any(t == "speak" for t, _ in _said))`) === "True") break;
    await sleep(500);
  }
  await sleep(500);
  return py(`" | ".join(t + ": " + str(d.get("utterance") if t == "speak" else d.get("id")) for t, d in _said)`);
}

try {
  await send("Runtime.enable");
  await send("Page.navigate", { url });
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 600, "OVOS boot");
  await js(`document.getElementById("start").click(); true`);
  await sleep(10000);
  await py(`from emkay_mobile import boot
from ovos_bus_client.message import Message
_said = []
for _t in ("speak", "ovos.people.house.here.set"):
    boot._bus.on(_t, lambda m, t=_t: _said.append((t, m.data)))
1`);
  log(`without a house: ${await say("it's Andreas now")}`);
  // The house below is pretended, and Emkay asks for the real one now and then: "no house" in the middle
  // of this would, rightly, make it forget who is here. So nobody hears that answer from here on.
  await py(`for _t in ("ovos.peers.get.response", "ovos.peers.changed"):
    boot._bus.remove_all_listeners(_t)
1`);
  await py(`boot._bus.emit(Message("ovos.people.house.get.response", {"ok": True, "device": "peer:me", "whose": None, "here": {"id": None, "level": 0},
    "people": [{"id": "a1", "name": "Andreas", "manages": True, "picture": "owl", "pictures": True}]}, {"peers": {"from": "house"}}))\n1`);
  log(`in a house: ${await say("it's Andreas now")}`);
  // who is here, in the corner; a tap asks "Who is here?", and "it really is me" for the three pictures
  const button = (words) => `[...document.querySelectorAll("#gui-web *")].findLast((e) => e.offsetParent && !e.closest(".gui-chip") && e.textContent.trim() === ${JSON.stringify(words)})`;
  await until(`document.getElementById("who-is-here")?.textContent.includes("Andreas")`, 20, "the badge");
  log(`badge: ${await js(`document.getElementById("who-is-here").textContent`)}`);
  await js(`document.getElementById("who-is-here").click(); true`);
  await until(`!!${button("Everybody")}`, 20, "the page");
  log(`page: ${await js(`document.querySelector("#gui-web .gui1-display").innerText.replace(/\\s+/g, " ")`)}`);
  await js(`${button("👥")}.click(); true`);
  await until(`!document.getElementById("who-is-here").textContent.includes("Andreas")`, 20, "nobody on the badge");
  log("badge: nobody");
  await say("it's Andreas now");
  log(`time: ${await say("what time is it")}`);
  log(`done: ${await say("I'm done")}`);
} catch (e) {
  log(`FAILED: ${e.message}`);
} finally {
  ws.close();
  chrome.kill();
}
