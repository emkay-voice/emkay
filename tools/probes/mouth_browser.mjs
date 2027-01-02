// The mouth follows the sounds (#499): with phoonnx, installed here with Emkay's
// own pip, the voice tells how long each sound lasts (its durations as an output,
// web/onnx-split.js), and the face's mouth is made from those sounds.
//
// For Danish and English it checks that
//   - the sounds and their lengths come back, and together are as long as the audio
//   - an o gives the round mouth, and b, m, p the closed one
//   - the audio is the same with the durations output, and not slower to make
//   - the real path (speak on the bus) sends those mouths to the screen
// and with a frames dir it keeps the screen while "Otte røde roser" is said.
//
//   CHROME=... node tools/probes/mouth_browser.mjs [url] [frames dir]
import { spawn } from "child_process";
import { writeFileSync, mkdirSync } from "fs";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const frames = process.argv[3];
if (frames) mkdirSync(frames, { recursive: true });
const port = 9381;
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
let filming = null;
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
  if (m.method === "Page.screencastFrame") {
    send("Page.screencastFrameAck", { sessionId: m.params.sessionId });
    filming?.push({ at: m.params.metadata.timestamp * 1000, data: m.params.data });
  }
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
const py = (code) => js(`window.emkay.call("python_async", { code: ${JSON.stringify(code)} }).then(String)`);
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed++; log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`); };

const SAY = { "da-DK": "Otte røde roser.", "en-US": "Eight red roses. Bob may come home." };

try {
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Page.navigate", { url });
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 900, "OVOS boot");
  await js(`document.getElementById("start").click(); true`);
  await until(`!!document.querySelector("#gui-web canvas")`, 60, "the face");
  // what reaches the screen: the mouths and when they started
  await js(`window.__mouths = []; window.emkayScreen.subscribe("core", (raw) => { const m = JSON.parse(raw);
    if (m.type === "enclosure.mouth.viseme_list") window.__mouths.push({ at: performance.now(), visemes: m.data.visemes }); }); true`);

  log(await py(`
from emkay_mobile import pip
pip.run(["install", "--pre", "phoonnx[espeak]"], print_logs=False)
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
utterance = next(iter(voice.prepare(text, SynthesisConfig())))
request = voice._request(utterance.ids, SynthesisConfig(), utterance.streams, text)
plain = onnxruntime.InferenceSession(voice.model_path)
timed = onnxruntime.InferenceSession(voice.model_path, durations=True)
audio, took = {}, {"plain": [], "timed": []}
for _ in range(5):
    for name, session in (("plain", plain), ("timed", timed)):
        t = time.time()
        result = voice.adapter.synthesize(request, session)
        took[name].append(time.time() - t)
        audio.setdefault(name, result.audio)
json.dumps({"voice": voice.model_path.split("/")[-1], "seconds": seconds,
            "sounds": sounds and [[s, round(d, 3)] for s, d in sounds], "visemes": visemes,
            "outputs": [o.name for o in timed.get_outputs()],
            "same": bool(np.array_equal(audio["plain"], audio["timed"])),
            "plain_ms": round(sorted(took["plain"])[2] * 1000), "timed_ms": round(sorted(took["timed"])[2] * 1000)})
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
    await js(`window.__mouths = []; true`);
    if (frames) { filming = []; await send("Page.startScreencast", { format: "png", everyNthFrame: 1 }); }
    const asked = await js(`performance.now()`);
    await py(`
from ovos_bus_client.message import Message
from emkay_mobile import boot
boot.bus().emit(Message("speak", {"utterance": ${JSON.stringify(SAY[lang])}, "lang": "${lang}"}))
"asked"`);
    const shown = await until(`window.__mouths.length > 0`, 60, "the mouths on the screen").catch(() => false);
    const got = shown ? await js(`window.__mouths[0]`) : null;
    check(`${lang}: speaking sends the sounds' mouths to the screen`, !!got && got.visemes.length > 3 && got.visemes.some(([c]) => c === "2"),
      got ? `${got.visemes.length} mouths` : "none");
    if (frames) {
      await sleep(Math.max(0, (out.seconds + 0.8) * 1000));
      await send("Page.stopScreencast");
      const name = lang.split("-")[0];
      const start = got ? got.at - asked : 0;
      // performance.now() and the screencast clock differ: time the frames from the first one after the ask
      const first = filming[0]?.at ?? 0;
      const lines = [];
      filming.forEach((f, i) => {
        const file = `${name}-${String(i).padStart(3, "0")}.png`;
        writeFileSync(`${frames}/${file}`, Buffer.from(f.data, "base64"));
        lines.push(`file '${file}'\nduration ${(((filming[i + 1]?.at ?? f.at + 40) - f.at) / 1000).toFixed(3)}`);
      });
      writeFileSync(`${frames}/${name}.txt`, lines.join("\n") + "\n");
      writeFileSync(`${frames}/${name}.json`, JSON.stringify({ say: SAY[lang], mouths: got?.visemes, sounds: out.sounds,
        mouths_after_ms: start, frames: filming.map((f) => f.at - first) }));
      log(`  ${filming.length} frames in ${frames}/${name}-*.png`);
      filming = null;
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
