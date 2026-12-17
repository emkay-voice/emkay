// The screen, ovos-gui-web (web/gui-web.js): start Emkay and see the face drawn
// in the page itself and the legacy bridge welcomed; a page shown the way a
// skill shows it (gui.value.set and gui.page.show on the bus), a page as data,
// an answer from the screen, taps and swipes, screensavers, what is said, a
// real skill's page and timer, the face switched in ⚙ → Screen.
//
//   CHROME=... node tools/probes/guiweb_browser.mjs [url] [screenshot dir]
import { spawn } from "child_process";
import { writeFileSync, mkdirSync } from "fs";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const shots = process.argv[3];
if (shots) mkdirSync(shots, { recursive: true });
const port = 9377;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, "--user-data-dir=/tmp/emkay-chrome-guiweb",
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
const warnings = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
  if (m.method === "Runtime.consoleAPICalled") {
    const text = m.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
    if (/gui-web|ovos-gui-web/.test(text)) warnings.push(text.slice(0, 200));
  }
  if (m.method === "Runtime.exceptionThrown") warnings.push(`exception: ${m.params.exceptionDetails.exception?.description?.slice(0, 200)}`);
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description;
};
async function until(expression, seconds, what) {
  for (let i = 0; i < seconds * 2; i++) { if (await js(expression)) return true; await sleep(500); }
  throw new Error(`timed out waiting for ${what}`);
}
async function shot(name) {
  if (!shots) return;
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${shots}/${name}.png`, Buffer.from(r.result.data, "base64"));
}
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed++; log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`); };
/** A bus message as a skill sends it, through the page's own door to the OVOS in the worker. */
const bus = (type, data) => js(`window.emkayScreen.call("core_send", { raw: ${JSON.stringify(JSON.stringify({ type, data, context: { skill_id: "probe.guiweb", source: "probe.guiweb" } }))} }).then(() => true)`);
const SKILL = "probe.guiweb";

await send("Runtime.enable");
await send("Page.enable");
await send("Page.navigate", { url });
await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 900, "OVOS boot");
await js(`document.getElementById("start").click(); true`);
await until(`!!document.querySelector("#gui-web .gui1-display")`, 60, "the ovos-gui-web display");
await until(`document.querySelector("#gui-web .link")?.classList.contains("up")`, 60, "the legacy bridge's welcome");
await sleep(1500);
check("ovos-gui-web is the screen", await js(`!!document.querySelector("#gui-web canvas")`));
check("the face is emkay", (await js(`document.querySelector("#gui-web .gui1-display").dataset.face`)) === "emkay");
await shot("1-rest");

await bus("gui.value.set", { __from: SKILL, title: "ovos-gui-web", text: "Hello from Emkay's own OVOS" });
await bus("gui.page.show", { __from: SKILL, page_names: ["SYSTEM_TextFrame"], index: 0, __idle: true });
const text = await until(`document.querySelector("#gui-web .page-area")?.innerText.includes("Hello from Emkay")`, 20, "the text page").catch(() => false);
check("a skill's SYSTEM_TextFrame shows as a page, with the face as a badge", text && (await js(`document.querySelector("#gui-web .gui1-display").classList.contains("content")`)));
await shot("2-text");

await js(`window.__answers = []; window.emkayScreen.subscribe("core", (raw) => { const m = JSON.parse(raw); if (m.type === "${SKILL}.confirm") window.__answers.push(m.data); }); true`);
await bus("gui.clear.namespace", { __from: SKILL });
await sleep(500);
await bus("gui.value.set", { __from: SKILL, question: "Does the new screen work?" });
await bus("gui.page.show", { __from: SKILL, page_names: ["SYSTEM_confirm"], index: 0, __idle: true });
const asked = await until(`document.querySelector("#gui-web .confirm button")`, 20, "the confirm page").catch(() => false);
check("SYSTEM_confirm shows its question", asked);
await shot("3-confirm");
if (asked) {
  await js(`document.querySelector("#gui-web .confirm button").click(); true`);
  const answered = await until(`window.__answers.length > 0`, 10, "the answer").catch(() => false);
  check("the answer reaches the skill as probe.guiweb.confirm", answered, await js(`JSON.stringify(window.__answers)`));
}

await bus("gui.clear.namespace", { __from: SKILL });
const rested = await until(`!document.querySelector("#gui-web .gui1-display").classList.contains("content")`, 20, "the resting face").catch(() => false);
check("back to the full face when the skill lets go", rested);

// A page as data (ovos-gui-web docs/PAGES.md): SYSTEM_page carries an ovos-page/1 tree bound to the skill's values.
await bus("gui.value.set", { __from: SKILL, place: "Kvistgård", temp: 4, page: { format: "ovos-page/1", children: [
  { type: "heading", text: "{{place}}" }, { type: "big", text: "{{temp}}°" }] } });
await bus("gui.page.show", { __from: SKILL, page_names: ["SYSTEM_page"], index: 0, __idle: true });
const asData = await until(`document.querySelector("#gui-web .page-area .big")?.innerText === "4°"`, 20, "the page as data").catch(() => false);
check("a page as data (SYSTEM_page, ovos-page/1) shows the skill's values", asData, await js(`document.querySelector("#gui-web .page-area")?.innerText.slice(0, 40)`));
await bus("gui.clear.namespace", { __from: SKILL });
await sleep(500);

// On a page: a tap where nothing is to be pressed listens (the whole screen is the talk button); a swipe sideways
// goes back. Both counted by stand-ins for the host's tap and back.
await js(`window.__taps = 0; window.__backs = 0; const v = window.emkayScreen; v.__tap = v.tap; v.__back = v.back;
  v.tap = () => { window.__taps++; }; v.back = () => { window.__backs++; }; true`);
await bus("gui.value.set", { __from: SKILL, title: "Tap me", text: "Anywhere but a button" });
await bus("gui.page.show", { __from: SKILL, page_names: ["SYSTEM_TextFrame"], index: 0, __idle: true });
await until(`document.querySelector("#gui-web .page-area")?.innerText.includes("Tap me")`, 20, "the page to tap").catch(() => false);
const pointer = (type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
await pointer("mousePressed", 200, 400); await pointer("mouseReleased", 200, 400);
await sleep(200);
await pointer("mousePressed", 300, 400); await pointer("mouseMoved", 120, 405); await pointer("mouseReleased", 120, 405);
await sleep(200);
check("a tap on a page listens, a swipe sideways goes back", await js(`window.__taps === 1 && window.__backs === 1`), await js(`JSON.stringify([window.__taps, window.__backs])`));
await js(`const v = window.emkayScreen; v.tap = v.__tap; v.back = v.__back; true`);
await bus("gui.clear.namespace", { __from: SKILL });
await sleep(500);

// A real timer (ovos-skill-alerts): its page counts down, and its button cancels it as the skill's own page does
await js(`window.emkayScreen.call("core_send", { raw: ${JSON.stringify(JSON.stringify({ type: "recognizer_loop:utterance", data: { utterances: ["set a timer for 5 minutes"], lang: "en-US" }, context: {} }))} }).then(() => true)`);
const timer = await until(`!!document.querySelector("#gui-web .page.timer button")`, 60, "the timer's page").catch(() => false);
check("a real timer shows, counting down", timer, await js(`document.querySelector("#gui-web .page-area")?.innerText.slice(0, 30)`));
if (timer) {
  await js(`window.__cancelled = []; window.emkayScreen.subscribe("core", (raw) => { const m = JSON.parse(raw); if (m.type === "ovos.alerts.cancel_timer" || m.type.endsWith(".cancel_timer")) window.__cancelled.push(m.type); }); true`);
  await js(`document.querySelector("#gui-web .page.timer button").click(); true`);
  const cancelled = await until(`window.__cancelled.length > 0 || !document.querySelector("#gui-web .page.timer")`, 30, "the timer cancelled").catch(() => false);
  check("its button cancels it (ovos.alerts.cancel_timer)", cancelled, await js(`JSON.stringify(window.__cancelled)`));
}
await js(`window.emkayScreen.call("core_send", { raw: ${JSON.stringify(JSON.stringify({ type: "gui.clear.namespace", data: { __from: "ovos-skill-alerts.openvoiceos" }, context: {} }))} }).then(() => true)`);
await sleep(1500);

// A screensaver (hygge) fills the screen with no face over it; ⚙ → Screen's switch puts the face back as a badge.
const HYGGE = "ovos-skill-hygge.emkay-voice";
const hyggeSend = (type, data) => js(`window.emkayScreen.call("core_send", { raw: ${JSON.stringify(JSON.stringify({ type, data: { __from: HYGGE, ...data }, context: { skill_id: HYGGE } }))} }).then(() => true)`);
await hyggeSend("gui.value.set", { title: "", text: "a candle" });
await hyggeSend("gui.page.show", { page_names: ["SYSTEM_TextFrame"], index: 0, __idle: true });
const full = await until(`document.querySelector("#gui-web .gui1-display").classList.contains("fullscreen")`, 20, "the screensaver in full screen").catch(() => false);
check("a screensaver (hygge) fills the screen with no face over it", full);
await js(`(() => { const c = document.getElementById("screen-savers"); c.checked = false; c.dispatchEvent(new Event("change")); return true; })()`);
await sleep(300);
check("⚙ → Screen's switch shows the face over screensavers again", await js(`!document.querySelector("#gui-web .gui1-display").classList.contains("fullscreen") && document.querySelector("#gui-web .gui1-display").classList.contains("content")`));
await js(`(() => { const c = document.getElementById("screen-savers"); c.checked = true; c.dispatchEvent(new Event("change")); return true; })()`);
// hygge's scenes are an HTML page in a frame of their own: a tap there asks the screen around it to listen
// (parent.postMessage), and the face shows for a moment
await hyggeSend("gui.value.set", { html: "<script>setTimeout(() => parent.postMessage({ type: 'mycroft.mic.listen' }, '*'), 1500)</script>" });
await hyggeSend("gui.page.show", { page_names: ["SYSTEM_HtmlFrame"], index: 0, __idle: true });
const peeked = await until(`document.querySelector("#gui-web .gui1-display").classList.contains("peek")`, 20, "the face after a tap in hygge's frame").catch(() => false);
check("a tap in a screensaver's own frame (hygge) shows the face and asks to listen", peeked);
await hyggeSend("gui.clear.namespace", {});
await until(`!document.querySelector("#gui-web .gui1-display").classList.contains("content")`, 20, "the resting face").catch(() => false);

// Show what is said: a long answer with no page of its own becomes a page, revealed as it is spoken.
await js(`window.emkayScreen.call("core_send", { raw: ${JSON.stringify(JSON.stringify({ type: "speak", data: { utterance: "Once upon a time there was a little tin soldier who stood on one leg, as steady as the others on two, and he loved a paper dancer.", lang: "en-US" }, context: { skill_id: "probe.guiweb" } }))} }).then(() => true)`);
const told = await until(`!!document.querySelector("#gui-web .speaking-page .speech .line")`, 40, "what is said, as a page").catch(() => false);
check("a long answer with no page of its own shows as a page while it is said", told, await js(`document.querySelector("#gui-web .speech")?.innerText.slice(0, 40)`));
await until(`document.querySelector("#gui-web .speech")?.innerText.includes("paper dancer")`, 40, "the whole line").catch(() => false);
check("the line is whole once it has been said", await js(`!!document.querySelector("#gui-web .speech")?.innerText.includes("paper dancer")`));
await js(`window.emkayScreen.call("core_send", { raw: ${JSON.stringify(JSON.stringify({ type: "recognizer_loop:utterance", data: { utterances: ["what's the date"], lang: "en-US" }, context: {} }))} }).then(() => true)`);
await until(`!document.querySelector("#gui-web .speaking-page")`, 20, "the speech page gone on a new question").catch(() => false);
check("a new question takes the speech page away", await js(`!document.querySelector("#gui-web .speaking-page")`));
await sleep(6000);
await js(`window.emkayScreen.call("core_send", { raw: ${JSON.stringify(JSON.stringify({ type: "gui.clear.namespace", data: { __from: "ovos-skill-date-time.openvoiceos" }, context: {} }))} }).then(() => true)`);
await sleep(1000);

// A real skill's own page (ovos-skill-date-time's time.qml), drawn by ovos-gui-web from its session data.
await js(`window.emkayScreen.call("core_send", { raw: ${JSON.stringify(JSON.stringify({ type: "recognizer_loop:utterance", data: { utterances: ["what time is it"], lang: "en-US" }, context: {} }))} }).then(() => true)`);
const clock = await until(`!!document.querySelector("#gui-web .page.clock .big")`, 60, "the date-time skill's clock").catch(() => false);
check("a skill's own page (the date-time skill's clock) shows", clock, await js(`document.querySelector("#gui-web .page-area")?.innerText.slice(0, 60)`));
await shot("4-clock");
await js(`window.emkayScreen.call("core_send", { raw: ${JSON.stringify(JSON.stringify({ type: "gui.clear.namespace", data: { __from: "ovos-skill-date-time.openvoiceos" }, context: {} }))} }).then(() => true)`);

await js(`(() => { const s = document.getElementById("screen-face"); s.value = "mark1"; s.dispatchEvent(new Event("change")); return true; })()`);
const mark1 = await until(`document.querySelector("#gui-web .gui1-display").dataset.face === "mark1"`, 10, "the Mark 1 face").catch(() => false);
check("⚙ → Screen switches the face (Mark 1)", mark1, await js(`[...document.getElementById("screen-face").options].map((o) => o.value).join(",")`));
await sleep(800);
await shot("5-mark1");
// one of visage's other faces (ovos-gui-web's visage-styles pack, loaded when chosen)
await js(`(() => { const s = document.getElementById("screen-face"); s.value = "robot"; s.dispatchEvent(new Event("change")); return true; })()`);
const robot = await until(`document.querySelector("#gui-web .gui1-display").dataset.face === "robot"`, 10, "the Robot face").catch(() => false);
check("⚙ → Screen has visage's other faces (Robot)", robot);
await sleep(800);
await shot("5-robot");
await js(`(() => { const s = document.getElementById("screen-face"); s.value = "emkay"; s.dispatchEvent(new Event("change")); return true; })()`);
// the face over the bus, as visage's (Emkay Blocks' face blocks): other eyes and colours, and the state back
await js(`window.__faceState = null; window.emkayScreen.subscribe("core", (raw) => { try { const m = JSON.parse(raw); if (m.type === "visage.face.state") window.__faceState = m.data; } catch {} }); true`);
await bus("visage.face.set", { eyes: "dot", mouth: "bars", colours: "ember" });
const custom = await until(`document.querySelector("#gui-web .gui1-display").dataset.custom === "true" && window.__faceState?.eyes === "dot"`, 15, "the face from the bus").catch(() => false);
check("a skill changes the face over the bus (visage.face.set), and hears its state", custom, await js(`JSON.stringify(window.__faceState && { eyes: window.__faceState.eyes, colours: window.__faceState.colours })`));
await shot("5-bus-face");
await bus("visage.face.set", { preset: "emkay" });
await sleep(1000);
// bedtime (⚙ → Screen): the row is there, 22:00–06:00 from the start
check("⚙ → Screen has the bedtime row", await js(`!document.getElementById("screen-sleep-row").hidden && document.getElementById("screen-sleep-from").value + "-" + document.getElementById("screen-sleep-to").value`) === "22:00-06:00");
// the face sleeps when told it is dark (ovos.face.dark), and wakes again
await js(`window.emkayScreen.call("core_send", { raw: JSON.stringify({ type: "ovos.face.dark", data: { dark: true }, context: {} }) })`);
await sleep(1500);
await shot("6-asleep");
await js(`window.emkayScreen.call("core_send", { raw: JSON.stringify({ type: "ovos.face.dark", data: { dark: false }, context: {} }) })`);

// a question asked out loud gets buttons when nothing else shows (asking.py): Yes is tapped,
// and it goes to ovos-core as if it was said
const py = (code) => js(`window.emkay.call("python", {code: ${JSON.stringify(code)}}).then(String)`);
await js(`window.emkayScreen.call("core_send", { raw: ${JSON.stringify(JSON.stringify({ type: "mycroft.stop", data: {}, context: {} }))} }).then(() => true)`);
await sleep(1500);
const asks = await py(`from emkay_mobile import asking
import emkay_mobile.browser as b
heard = []
asking._bus.on("recognizer_loop:utterance", lambda m: heard.append(m.data["utterances"][0]))
asking._lang = "en-US"
b.can_wait = lambda: True
asking._show("SYSTEM_confirm", {"question": "Shall I keep it?", "yes_label": "Yes", "no_label": "No"}, "en-US")
asking._heard = heard
str(asking._shown)`);
const askPage = await until(`[...document.querySelectorAll("#gui-web .page-area button")].some((b) => b.innerText === "Yes")`, 15, "the Yes button").catch(() => false);
check("a yes/no question shows Yes and No when nothing else is on the screen", asks === "True" && askPage, asks);
await js(`[...document.querySelectorAll("#gui-web .page-area button")].find((b) => b.innerText === "Yes").click(); true`);
await sleep(1500);
const said = await py(`from emkay_mobile import asking
",".join(asking._heard) + "|" + str(asking._shown)`);
check("tapping Yes answers as if it was said, and the buttons go", said === "Yes|False", said);

// a real map (SYSTEM_map): OpenStreetMap tiles around the place, its pin
await bus("gui.value.set", { __from: SKILL, latitude: 55.9887, longitude: 12.5137, label: "Kvistgård", zoom: 14, title: "Side 1", text: "Two pages" });
await bus("gui.page.show", { __from: SKILL, page_names: ["SYSTEM_map"], index: 0, __idle: true });
const map = await until(`document.querySelectorAll("#gui-web .map-view .tiles img").length > 10 && !!document.querySelector("#gui-web .map-view .pin")`, 15, "the map").catch(() => false);
check("a place shows on a real map, with its pin", map, await js(`document.querySelector("#gui-web .page.map h1")?.textContent`));
await sleep(1500);
await shot("7-map");
// two pages in one namespace: the pager, and a tap on its second dot turns to the map (the namespace cleared first:
// ovos-gui keeps the pages a namespace already has, and adds the new ones after them)
await bus("gui.clear.namespace", { __from: SKILL });
await until(`!document.querySelector("#gui-web .gui1-display").classList.contains("content")`, 10, "the map gone").catch(() => false);
// (clearing the namespace cleared its data too)
await bus("gui.value.set", { __from: SKILL, latitude: 55.9887, longitude: 12.5137, label: "Kvistgård", zoom: 14, title: "Side 1", text: "Two pages" });
await bus("gui.page.show", { __from: SKILL, page_names: ["SYSTEM_TextFrame", "SYSTEM_map"], index: 0, __idle: true });
const pager = await until(`document.querySelectorAll("#gui-web .pager .dot").length === 2`, 10, "the pager").catch(() => false);
check("a skill's two pages get a pager", pager);
await js(`document.querySelectorAll("#gui-web .pager .dot")[1].click(); true`);
const turned = await until(`!!document.querySelector("#gui-web .page.map") && document.querySelectorAll("#gui-web .pager .dot")[1]?.classList.contains("on")`, 10, "page 2").catch(() => false);
check("tapping the second dot shows the second page", turned);
await shot("8-pager");
await bus("gui.clear.namespace", { __from: SKILL });
await until(`!document.querySelector("#gui-web .gui1-display").classList.contains("content")`, 10, "the face back").catch(() => false);

// video: OCP hands a video to ovos-media, whose video player is the screen (ovos-media-plugin-qt5, defaults v22)
await bus("ovos.common_play.play", { media: { uri: "https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/360/Big_Buck_Bunny_360_10s_1MB.mp4", title: "Big Buck Bunny", artist: "Blender Foundation", playback: 1, media_type: 1, skill_id: SKILL }, playlist: [], skill_id: SKILL });
const video = await until(`(() => { const v = document.querySelector("#gui-web video.media"); return !!v && v.currentTime > 0.5; })()`, 30, "the video playing").catch(() => false);
check("a video from ovos-media plays on the screen", video, await js(`(() => { const v = document.querySelector("#gui-web video.media"); return v ? v.currentSrc.split("/").pop() + " @" + v.currentTime.toFixed(1) : "no video page: " + (document.querySelector("#gui-web .page")?.className ?? "none"); })()`));
await shot("9-video");
await bus("mycroft.stop", {});
await sleep(2000);

// a page shown and gone in a moment: the face is full size after, not the badge drawn big
await bus("gui.value.set", { __from: SKILL, title: "Flash", text: "gone in a moment" });
await bus("gui.page.show", { __from: SKILL, page_names: ["SYSTEM_TextFrame"], index: 0, __idle: true });
await sleep(150);
await bus("gui.clear.namespace", { __from: SKILL });
await sleep(2500);
check("a page gone within the glide leaves the full face, not the badge", await js(`(() => { const d = document.querySelector("#gui-web .gui1-display"); return !d.classList.contains("content") && d.dataset.badge !== "true"; })()`));

check("no ovos-gui-web faults or exceptions in the console", warnings.length === 0, warnings.slice(0, 3).join(" | "));
log(failed ? `${failed} failed` : "all passed");
chrome.kill();
process.exit(failed ? 1 : 0);
