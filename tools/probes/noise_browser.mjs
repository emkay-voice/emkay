// Inside Voice (ovos-skill-inside-voice) in headless Chromium: the microphone
// is a room that is quiet, then loud, then quiet again (a file made here).
// "How loud are we?" gets decibels, "keep an eye on the noise" puts the meter
// on the screen, and when it gets loud the face shows it and "shh" is heard.
// Also what the measuring costs, for each piece of sound (0.32 s).
//
//   CHROME=... node tools/probes/noise_browser.mjs [url]
import { spawn } from "child_process";
import { writeFileSync } from "fs";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const port = 9391;
const WAV = "/tmp/emkay-noise.wav";
{
  const rate = 16000, parts = [[25, 0.0008], [25, 0.08]];      // seconds, how loud: about -62 and -22 dBFS
  const n = rate * parts.reduce((s, [t]) => s + t, 0);
  const wav = Buffer.alloc(44 + n * 2);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write("data", 36); wav.writeUInt32LE(n * 2, 40);
  let at = 44;
  for (const [seconds, level] of parts)
    for (let i = 0; i < seconds * rate; i++, at += 2)
      wav.writeInt16LE(Math.round((Math.random() * 2 - 1) * level * 1.73 * 32767), at);
  writeFileSync(WAV, wav);
}
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, "--user-data-dir=/tmp/emkay-chrome-noise",
  "--window-size=390,844", "--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream",
  "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${WAV}`, "--no-first-run",
  "--enable-unsafe-swiftshader", "--lang=en-US", "--accept-lang=en-US", "about:blank"], { stdio: "ignore" });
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
  for (let i = 0; i < seconds * 2; i++) { const v = await js(expression); if (v && !String(v).startsWith("Error")) return v; await sleep(500); }
  throw new Error(`timed out waiting for ${what}`);
}
const py = (code) => js(`window.emkay.call("python", {code: ${JSON.stringify(code)}})`);
const pyUntil = async (code, seconds, what) => {
  for (let i = 0; i < seconds; i++) { const v = await py(code); if (v && !/^(false|none|\[\]|)$|Error/i.test(v)) return v; await sleep(1000); }
  throw new Error(`timed out waiting for ${what}: ${await py(code)}`);
};
const ask = async (text) => {
  await js(`window.__said = []; document.getElementById("type-text").value = ${JSON.stringify(text)};
    document.getElementById("type").requestSubmit(); true`);
  await until("window.__said.length > 0", 60, `an answer to "${text}"`);
  await sleep(3000);
  log(`"${text}": said ${await js("JSON.stringify(window.__said)")}`);
};

try {
  await send("Page.enable");
  await send("Page.navigate", { url });
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 600, "OVOS boot");
  await js(`window.__said = []; const q = window.emkay.speaker.enqueue.bind(window.emkay.speaker);
    window.emkay.speaker.enqueue = (d, m) => { window.__said.push(m.utterance); return q(d, m); };
    document.getElementById("start").click(); true`);
  await until(`document.getElementById("mic").classList.contains("wake")`, 120, "the wake word engine");
  await pyUntil(`from emkay_mobile import listener
[p.name for p in listener.plugins() if "noise-level" in p.name]`, 90, "the noise-level plugin");
  // what the skill does about it, from the bus
  await py(`from emkay_mobile import boot, listener
noise = next(p for p in listener.plugins() if "noise-level" in p.name)
seen = []
for name in ("ovos.noise.loud", "ovos.noise.calm", "ovos.face.expression", "mycroft.audio.play_sound"):
    boot.bus().on(name, lambda m, name=name: seen.append((name, m.data.get("db") or m.data.get("name") or m.data.get("uri", "").split("/")[-1])))
"ok"`);
  log(`heard: ${await pyUntil(`len(noise.recent) > 5 and noise.status()`, 60, "a few seconds of the room")}`);
  await ask("how loud are we");
  await ask("keep an eye on the noise");
  await until(`!!document.querySelector("#gui-web .page-area img[src^='data:image/svg']")`, 30, "the meter on the screen");
  log("the meter is on the screen");
  log(`too loud: ${await pyUntil(`[s for s in seen if s[0] == "ovos.noise.loud"]`, 90, "too loud")}`);
  log(`shh: ${await pyUntil(`[s for s in seen if "shh" in str(s[1])]`, 60, "shh")}`);
  log(`calm again: ${await pyUntil(`[s for s in seen if s[0] == "ovos.noise.calm"]`, 90, "calm again")}`);
  log(`all: ${await py("seen")}`);
  await ask("stop watching the noise");
  log(`cost: ${await py(`import time, numpy as np
piece = (np.random.default_rng(1).standard_normal(5120) * 900).astype(np.int16).tobytes()
noise.measure(piece)
t = time.perf_counter()
for _ in range(500):
    noise.measure(piece)
f"{(time.perf_counter() - t) * 2:.2f} ms for 0.32 s of sound"`)}`);
} catch (e) {
  log(`FAILED: ${e.message}`);
  log(`seen: ${await py("seen")}`);
} finally {
  ws.close();
  chrome.kill();
}
