// The mouth follows the sounds (#499): with phoonnx, installed here with Emkay's
// own pip, the voice tells how long each sound lasts (its durations as an output,
// web/onnx-split.js), and the face's mouth is made from those sounds.
//
// For Danish and English it checks that
//   - the sounds and their lengths come back, and together are as long as the audio
//   - an o gives the round mouth, and b, m, p the closed one
//   - the audio is the same with the durations output (the first run of each), and not slower to make
//   - the real path (speak on the bus) sends those mouths to the screen
// and with a frames dir it records the face (its canvas, in the page, with real
// timing) while "Otte røde roser" is said: <dir>/<lang>-<n>.webm, <dir>/<lang>.json.
//
//   CHROME=... node tools/probes/mouth_browser.mjs [url] [frames dir]
import { spawn } from "child_process";
import { writeFileSync, mkdirSync, rmSync } from "fs";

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
const py = (code) => js(`window.emkay.call("python_async", { code: ${JSON.stringify(code)} }).then(String,
  (e) => "ERROR " + String(e?.message || e).split("\\n").slice(-6).join(" | "))`);
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed++; log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`); };

/** What reaches the screen from now: the mouths and when they started. Again after a change of language, which starts the screen again. */
const listen = () => js(`window.__mouths = []; window.emkayScreen.subscribe("core", (raw) => { const m = JSON.parse(raw);
    if (m.type === "enclosure.mouth.viseme_list") window.__mouths.push({ at: performance.now(), visemes: m.data.visemes }); }); true`);

const SAY = { "da-DK": "Otte røde roser.", "en-US": "Eight red roses. Bob may come home." };

try {
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Page.navigate", { url });
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 900, "OVOS boot");
  await js(`document.getElementById("start").click(); true`);
  await until(`!!document.querySelector("#gui-web canvas")`, 60, "the face");
  // the screen's bridge welcomed before the worker is kept busy (pip): a welcome that times out is not tried again
  await until(`document.querySelector("#gui-web .link")?.classList.contains("up")`, 60, "the screen's bridge");
  log(await py(`
from emkay_mobile import pip, voice_page
pip.run(["install", "--pre", voice_page.PACKAGE["tts"]], print_logs=False)
"phoonnx installed"`));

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
            "sounds": sounds and [[s, round(d, 3)] for s, d in sounds], "visemes": visemes,
            "outputs": [o.name for o in timed.get_outputs()],
            "same": bool(np.array_equal(audio["plain"], audio["timed"])),
            "plain_ms": round(min(took["plain"]) * 1000), "timed_ms": round(min(took["timed"]) * 1000)})
`).then((r) => { try { JSON.parse(r); return r; } catch { return JSON.stringify({ error: r }); } }));
    if (out.error || !out.seconds) throw new Error(JSON.stringify(out));
    log(`${lang} ${out.voice}: "${SAY[lang]}" ${out.seconds.toFixed(3)} s`);
    log(`  sounds: ${(out.sounds || []).map(([s, d]) => `${s}:${Math.round(d * 1000)}`).join(" ")}`);
    log(`  mouths: ${JSON.stringify(out.visemes)}`);
    const total = (out.sounds || []).reduce((n, [, d]) => n + d, 0);
    check(`${lang}: the voice tells its sounds`, !!out.sounds?.length, `${out.sounds?.length || 0} sounds`);
    check(`${lang}: the sounds are as long as the audio`, Math.abs(total - out.seconds) < 0.02, `${total.toFixed(3)} s of ${out.seconds.toFixed(3)} s`);
    const last = out.visemes.at(-1)?.[1] ?? 0;
    check(`${lang}: the mouths end with the audio`, Math.abs(last - out.seconds) < 0.02, `${last} s`);
    const at = (sound) => { const i = out.sounds.findIndex(([s]) => s === sound); if (i < 0) return null;
      const t = out.sounds.slice(0, i).reduce((n, [, d]) => n + d, 0) + out.sounds[i][1] / 2;
      return out.visemes.find(([, end]) => t < end)?.[0]; };
    const o = lang === "da-DK" ? "o" : "ʊ";                     // English "roses": əʊ
    check(`${lang}: an o gives a round mouth`, ["2", "6"].includes(at(o)), `${o} → ${at(o)}`);
    if (lang === "en-US") check(`${lang}: b and m give the closed mouth`, at("b") === "4" && at("m") === "4", `b → ${at("b")}, m → ${at("m")}`);
    check(`${lang}: the model has the durations as its last output`, out.outputs.length === 2, out.outputs.join(", "));
    check(`${lang}: the audio is the same with the durations output`, out.same);
    check(`${lang}: and not slower to make`, out.timed_ms <= out.plain_ms * 1.1 + 15, `${out.timed_ms} ms, without ${out.plain_ms} ms`);

    // the real path: speak on the bus, the page plays it and the screen gets the mouths
    await listen();
    if (frames) log(`  recording ${await js(`(() => { window.__rec = [...document.querySelectorAll("#gui-web canvas")].map((cv) => {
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
    if (frames) {
      await sleep(Math.max(0, (out.seconds + 0.8) * 1000));
      const videos = JSON.parse(await js(`Promise.all(window.__rec.map(({ r, parts }) => new Promise((done) => {
        r.onstop = () => { const f = new FileReader(); f.onload = () => done(String(f.result).split(",")[1]); f.readAsDataURL(new Blob(parts, { type: "video/webm" })); };
        r.stop(); }))).then(JSON.stringify)`));
      const name = lang.split("-")[0];
      videos.forEach((v, i) => writeFileSync(`${frames}/${name}-${i}.webm`, Buffer.from(v, "base64")));
      writeFileSync(`${frames}/${name}.json`, JSON.stringify({ say: SAY[lang], mouths: got?.visemes, sounds: out.sounds,
        mouths_after_ms: got ? got.at - asked : null }));
      log(`  ${videos.length} recordings in ${frames}/${name}-*.webm`);
    }
    await sleep(2000);
  }
} catch (e) {
  failed++;
  log(`FAILED: ${e.message}`);
}
log(failed ? `${failed} failed` : "all ok");
chrome.kill();
process.exit(failed ? 1 : 0);
