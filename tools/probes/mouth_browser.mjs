// The mouth follows the sounds (#499): with phoonnx, Emkay's voice (#490), the voice tells how long each sound lasts (its durations as an output,
// web/onnx-split.js), and the face's mouth is made from those sounds.
//
// For Danish and English it checks that
//   - the sounds and their lengths come back, and together are as long as the audio
//   - an o gives the round mouth, and b, m, p the closed one
//   - the named visemes go next to the codes (#503), from the sounds' features: wide for i, pushed
//     for sh, the tongue for th and the soft Danish d, round for o; the codes as before, no IPA
//   - each mouth starts before its sound, and is held long enough to reach its shape
//   - the audio is the same with the durations output (the first run of each), and not slower to make
//   - the real path (speak on the bus) sends those mouths to the screen, the codes and the names
// and with a frames dir it records the face (its canvas, in the page, with real
// timing) while the sentence is said, large and as the badge beside the speech bubble:
// <dir>/<lang>-large-<n>.webm, <dir>/<lang>-badge-<n>.webm, <dir>/<lang>.json.
//
// GUI_WEB=<ovos-gui-web's dist-lib> serves that build of the screen instead of the pinned
// release, to try the screen and Emkay together before either is released.
//
//   CHROME=... [GUI_WEB=...] node tools/probes/mouth_browser.mjs [url] [frames dir]
import { spawn } from "child_process";
import { writeFileSync, mkdirSync, rmSync, readFileSync, existsSync } from "fs";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const frames = process.argv[3];
if (frames) mkdirSync(frames, { recursive: true });
const port = 9381;
rmSync("/tmp/emkay-chrome-mouth", { recursive: true, force: true });   // a first start: phoonnx not chosen yet
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, "--user-data-dir=/tmp/emkay-chrome-mouth",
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
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
  else if (m.method === "Fetch.requestPaused") serveGuiWeb(m.params);
};
/**
 * GUI_WEB, the service worker's requests too: it takes charge of the page at once and fetches the screen's files
 * itself. On the browser's own connection every new worker is held at its start until it is watched.
 */
async function watchWorkers() {
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const bws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((r) => (bws.onopen = r));
  let n = 0;
  const bsend = (method, params = {}, sessionId) => bws.send(JSON.stringify({ id: ++n, method, params, ...(sessionId && { sessionId }) }));
  bws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === "Target.attachedToTarget") {
      const { sessionId, targetInfo } = m.params;
      if (targetInfo.type === "service_worker") bsend("Fetch.enable", { patterns: [{ urlPattern: "*/gui-web/*" }] }, sessionId);
      bsend("Runtime.runIfWaitingForDebugger", {}, sessionId);
    } else if (m.method === "Fetch.requestPaused") serveGuiWeb(m.params, (method, params) => bsend(method, params, m.sessionId));
  };
  bsend("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: "service_worker" }] });
}

/** GUI_WEB: the screen's files from a local build, the rest as it is. */
const TYPES = { js: "text/javascript", css: "text/css", json: "application/json", png: "image/png", svg: "image/svg+xml" };
function serveGuiWeb({ requestId, request }, reply = send) {
  const file = `${process.env.GUI_WEB}/${new URL(request.url).pathname.split("/gui-web/").pop()}`;
  if (!existsSync(file)) return reply("Fetch.continueRequest", { requestId });
  reply("Fetch.fulfillRequest", { requestId, responseCode: 200, body: readFileSync(file).toString("base64"),
    responseHeaders: [{ name: "Content-Type", value: TYPES[file.split(".").pop()] || "application/octet-stream" },
      { name: "Cache-Control", value: "no-store" }, { name: "Cross-Origin-Resource-Policy", value: "cross-origin" }] });
  log(`  the screen's ${file.split("/").pop()} from GUI_WEB`);
}
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description;
};
async function until(expression, seconds, what) {
  for (let i = 0; i < seconds * 2; i++) { if (await js(expression)) return true; await sleep(500); }
  throw new Error(`timed out waiting for ${what}`);
}
const py = (code) => js(`window.emkay.call("python_async", { code: ${JSON.stringify(code)} }).then(String,
  (e) => "ERROR " + String(e?.message || e).split("\\n").slice(-6).join(" | "))`);
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed++; log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`); };

/** What reaches the screen from now: the mouths and when they started. Again after a change of language, which starts the screen again. */
const listen = () => js(`window.__mouths = []; window.emkayScreen.subscribe("core", (raw) => { const m = JSON.parse(raw);
    if (m.type === "enclosure.mouth.viseme_list") window.__mouths.push({ at: performance.now(), visemes: m.data.visemes, names: m.data.viseme_names, phonemes: m.data.phonemes }); }); true`);

const SAY = { "da-DK": "Otte røde roser.", "en-US": "Bob sees three thin sheep and a rose." };
/** The face large (speech bubbles off) or as the badge beside the bubble (on), as ⚙ → Screen sets it. */
const bubbles = (on) => js(`window.emkayScreen.call("core_send", { raw: ${JSON.stringify(JSON.stringify({ type: "ovos.screen.settings.set",
  data: { speech: on }, context: { source: "probe.mouth" } }))} }).then(() => true)`);

try {
  await send("Runtime.enable");
  await send("Page.enable");
  if (process.env.GUI_WEB) {
    // the page's own requests (a fresh profile: the service worker, which makes up some of Emkay's files, isn't in charge yet)
    await send("Fetch.enable", { patterns: [{ urlPattern: "*/gui-web/*" }] });
    await watchWorkers();
    log(`the screen from ${process.env.GUI_WEB}`);
  }
  await send("Page.navigate", { url });
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 900, "OVOS boot");
  await js(`document.getElementById("start").click(); true`);
  await until(`!!document.querySelector("#gui-web canvas")`, 60, "the face");
  // the screen's bridge welcomed before the worker is kept busy (pip): a welcome that times out is not tried again
  await until(`document.querySelector("#gui-web .link")?.classList.contains("up")`, 60, "the screen's bridge");

  for (const lang of ["da-DK", "en-US"]) {
    const out = JSON.parse(await py(`
import json, time, wave
import numpy as np
import onnxruntime
from ovos_config import Configuration
from emkay_mobile import boot, speech
from phoonnx.voice import SynthesisConfig
boot.write_user_config({"lang": "${lang}", "tts": {"module": "ovos-tts-plugin-phoonnx"}})
Configuration.reload(); speech.reload()
text = ${JSON.stringify(SAY[lang])}
path, sounds = speech._get_tts(text, "/tmp/mouth.wav", "${lang}")
with wave.open(path) as w:
    seconds = w.getnframes() / w.getframerate()
visemes = speech.tts().viseme(sounds) if sounds else []
names = speech.tts().viseme_names(sounds) if sounds else []
# the same model opened twice, with and without the durations output: the audio, and how long it takes
engine = speech.tts()
voice = engine.get_model(engine.get_default_voice("${lang}").voice_id)
plain = onnxruntime.InferenceSession(voice.model_path)
timed = onnxruntime.InferenceSession(voice.model_path, durations=True)
own = voice.session
audio, took = {}, {"plain": [], "timed": []}
pair = [("plain", plain), ("timed", timed)]
for _ in range(10):                      # each first every other time
    pair.reverse()
    for name, session in pair:
        voice.session = session
        t = time.time()
        made = np.concatenate([c.audio_float_array for c in voice.synthesize(text, SynthesisConfig())])
        took[name].append(time.time() - t)
        audio.setdefault(name, made)
voice.session = own
json.dumps({"voice": voice.model_path.split("/")[-1], "seconds": seconds,
            "sounds": sounds and [[s, round(d, 3)] for s, d in sounds], "visemes": visemes, "names": names,
            "outputs": [o.name for o in timed.get_outputs()],
            "same": bool(np.array_equal(audio["plain"], audio["timed"])),
            "plain_ms": round(min(took["plain"]) * 1000), "timed_ms": round(min(took["timed"]) * 1000)})
`).then((r) => { try { JSON.parse(r); return r; } catch { return JSON.stringify({ error: r }); } }));
    if (out.error || !out.seconds) throw new Error(JSON.stringify(out));
    log(`${lang} ${out.voice}: "${SAY[lang]}" ${out.seconds.toFixed(3)} s`);
    log(`  sounds: ${(out.sounds || []).map(([s, d]) => `${s}:${Math.round(d * 1000)}`).join(" ")}`);
    log(`  codes:  ${JSON.stringify(out.visemes)}`);
    log(`  names:  ${JSON.stringify(out.names)}`);
    const total = (out.sounds || []).reduce((n, [, d]) => n + d, 0);
    check(`${lang}: the voice tells its sounds`, !!out.sounds?.length, `${out.sounds?.length || 0} sounds`);
    check(`${lang}: the sounds are as long as the audio`, Math.abs(total - out.seconds) < 0.02, `${total.toFixed(3)} s of ${out.seconds.toFixed(3)} s`);
    const last = out.visemes.at(-1)?.[1] ?? 0;
    check(`${lang}: the mouths end with the audio`, Math.abs(last - out.seconds) < 0.02, `${last} s`);
    const startOf = (i) => out.sounds.slice(0, i).reduce((n, [, d]) => n + d, 0);
    const index = (sound) => out.sounds.findIndex(([s]) => s.replace(/[ˈˌː]/g, "") === sound);
    const during = (list, sound) => { const i = index(sound); if (i < 0) return null;
      const t = startOf(i) + out.sounds[i][1] / 2 - 0.04;   // the mouth comes 40 ms before its sound
      return list.find(([, end]) => t < end)?.[0]; };
    const at = (sound) => during(out.visemes, sound);
    // the named mouths shown while the sound is heard, from 40 ms before it: a short sound's mouth may come a little
    // late behind a mouth that is held long enough to be seen
    const named = (sound) => { const i = index(sound); if (i < 0) return [];
      const from = startOf(i) - 0.04, to = startOf(i) + out.sounds[i][1];
      return out.names.filter(([, end], j) => end > from && (out.names[j - 1]?.[1] ?? 0) < to).map(([n]) => n); };
    const shows = (sound, name) => named(sound).includes(name);
    const o = lang === "da-DK" ? "o" : "ʊ";                     // English "roses": əʊ
    check(`${lang}: an o gives a round mouth`, ["2", "6"].includes(at(o)), `${o} → ${at(o)}`);
    if (lang === "en-US") check(`${lang}: b gives the closed mouth`, at("b") === "4", `b → ${at("b")}`);
    // the named visemes (#503), next to the same codes as before
    check(`${lang}: the names end where the codes do`, out.names.at(-1)?.[1] === last, `${out.names.at(-1)?.[1]} s`);
    check(`${lang}: an o is named round`, shows(o, "round") || shows(o, "small_round"), `${o} → ${named(o)}`);
    if (lang === "da-DK") check(`${lang}: the soft d shows the tongue`, shows("ð", "tongue"), `ð → ${named("ð")}`);
    if (lang === "en-US") {
      check(`${lang}: i is wide, sh pushed, th the tongue, b closed`,
        shows("i", "wide") && shows("ʃ", "pushed") && shows("θ", "tongue") && shows("b", "closed"),
        ["i", "ʃ", "θ", "b"].map((c) => `${c} → ${named(c)}`).join(", "));
      check(`${lang}: and their codes are as before`, at("i") === "3" && at("ʃ") === "3" && at("θ") === "3", `${at("i")} ${at("ʃ")} ${at("θ")}`);
    }
    // timing of the codes: a mouth starts before its sound, and stays long enough to reach its shape
    const o1 = index(o), oStart = startOf(o1);
    const k = out.visemes.findIndex(([c], j) => c === at(o) && (out.visemes[j - 1]?.[1] ?? 0) <= oStart + 0.001 && out.visemes[j][1] > oStart);
    const opens = k > 0 ? out.visemes[k - 1][1] : 0;
    check(`${lang}: the ${o} mouth starts before its sound`, k > 0 && opens < oStart - 0.02, `mouth at ${opens.toFixed(3)} s, sound at ${oStart.toFixed(3)} s`);
    const short = out.visemes.slice(1, -1).map(([c, end], j) => [c, end - out.visemes[j][1]]).filter(([, d]) => d < 0.069);
    check(`${lang}: every mouth is held at least 70 ms`, !short.length, short.map(([c, d]) => `${c} ${Math.round(d * 1000)} ms`).join(", "));
    const shortNames = out.names.slice(1, -1).map(([n, end], j) => [n, end - out.names[j][1]]).filter(([, d]) => d < 0.069);
    check(`${lang}: and every named one`, !shortNames.length, shortNames.map(([n, d]) => `${n} ${Math.round(d * 1000)} ms`).join(", "));
    check(`${lang}: the model has the durations as its last output`, out.outputs.length === 2, out.outputs.join(", "));
    check(`${lang}: the audio is the same with the durations output`, out.same);
    check(`${lang}: and not slower to make`, out.timed_ms <= out.plain_ms * 1.1 + 15, `${out.timed_ms} ms, without ${out.plain_ms} ms`);

    // the real path: speak on the bus, the page plays it and the screen gets the mouths; large, then as the badge
    for (const size of frames ? ["large", "badge"] : ["badge"]) {
      await bubbles(size === "badge");
      await sleep(800);
      await listen();
      if (frames) log(`  recording ${size}: ${await js(`(() => { window.__rec = [...document.querySelectorAll("#gui-web canvas")].map((cv) => {
        const r = new MediaRecorder(cv.captureStream(60), { mimeType: "video/webm;codecs=vp9", videoBitsPerSecond: 4e6 });
        const parts = []; r.ondataavailable = (e) => parts.push(e.data); r.start(); return { r, parts }; });
        return window.__rec.length; })()`)} canvases`);
      const asked = await js(`performance.now()`);
      // as a skill says it: "speak" on the bus, through the screen's own door
      await js(`window.emkayScreen.call("core_send", { raw: ${JSON.stringify(JSON.stringify({ type: "speak",
        data: { utterance: SAY[lang], lang }, context: { skill_id: "probe.mouth", source: "probe.mouth" } }))} }).then(() => true)`);
      const shown = await until(`window.__mouths.length > 0`, 60, "the mouths on the screen").catch(() => false);
      const got = shown ? await js(`window.__mouths[0]`) : null;
      check(`${lang}: speaking sends the sounds' mouths to the screen`, !!got && got.visemes.length > 3 && got.visemes.some(([c]) => c === "2"),
        got ? `${got.visemes.length} mouths` : "none");
      check(`${lang}: and the names next to them`, !!got?.names?.length && got.names.at(-1)[1] === got.visemes.at(-1)[1],
        got?.names ? `${got.names.length} names` : "none");
      check(`${lang}: and no IPA`, !got?.phonemes, got?.phonemes ? "phonemes sent" : "");
      await sleep(400);
      const badge = await js(`document.querySelector("#gui-web [data-badge]")?.dataset.badge ?? "?"`);
      check(`${lang}: the face is ${size === "badge" ? "the badge" : "large"} while it speaks`, badge === String(size === "badge"), `data-badge ${badge}`);
      if (frames) {
        await sleep(Math.max(0, (out.seconds + 0.8) * 1000));
        const videos = JSON.parse(await js(`Promise.all(window.__rec.map(({ r, parts }) => new Promise((done) => {
          r.onstop = () => { const f = new FileReader(); f.onload = () => done(String(f.result).split(",")[1]); f.readAsDataURL(new Blob(parts, { type: "video/webm" })); };
          r.stop(); }))).then(JSON.stringify)`));
        const name = lang.split("-")[0];
        videos.forEach((v, i) => writeFileSync(`${frames}/${name}-${size}-${i}.webm`, Buffer.from(v, "base64")));
        writeFileSync(`${frames}/${name}.json`, JSON.stringify({ say: SAY[lang], codes: got?.visemes, names: got?.names, sounds: out.sounds,
          mouths_after_ms: got ? got.at - asked : null }));
        log(`  ${videos.length} recordings in ${frames}/${name}-${size}-*.webm`);
      }
      await sleep(2000);
    }
  }
} catch (e) {
  failed++;
  log(`FAILED: ${e.message}`);
}
log(failed ? `${failed} failed` : "all ok");
chrome.kill();
process.exit(failed ? 1 : 0);
