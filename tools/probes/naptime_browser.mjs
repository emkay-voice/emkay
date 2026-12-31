// ovos-skill-naptime in Emkay (#483): go to sleep, wake up, typed and spoken.
//
//   CHROME=... PHONE_LANG=da-DK node tools/probes/naptime_browser.mjs URL LANG [MODE]
//
// LANG: en, da or nl. MODE: (none) the whole run, "baseline" only the
// sentences while awake, "debug" what padatious makes of a typed wake-up,
// "mic" the real page path: SPEECH_WAV is the microphone, with the wake word.
//
// Spoken = the sentence in Emkay's own voice for the language (Piper on the
// device), at 16 kHz, given to heard() as after a recording: it goes through
// the device's STT and the sleep gate, not through the microphone.
import { spawn } from "child_process";

const [url, L, mode] = process.argv.slice(2);
const P = {
  en: { sleep: "go to sleep", wake: "wake up", please: "wake up please", time: "what time is it" },
  da: { sleep: "gå i seng", wake: "vågn op", please: "vågn nu op", time: "hvad er klokken" },
  nl: { sleep: "ga slapen", wake: "word wakker", please: "word eens wakker", time: "hoe laat is het" },
}[L];
const port = 9350 + Math.floor(Math.random() * 40);
const lang = process.env.PHONE_LANG;
const chrome = spawn(process.env.CHROME, [
  "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=/tmp/emkay-chrome-naptime-${L}-${Date.now()}`,
  "--window-size=390,844", "--autoplay-policy=no-user-gesture-required", "--no-first-run",
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  ...(process.env.SPEECH_WAV ? [`--use-file-for-fake-audio-capture=${process.env.SPEECH_WAV}`] : []),
  `--lang=${lang}`, `--accept-lang=${lang}`, "about:blank"], { stdio: "ignore" });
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
const lines = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
  if (m.method === "Target.attachedToTarget" && m.params.targetInfo.type === "worker") {
    ws.send(JSON.stringify({ id: ++id, method: "Runtime.enable", sessionId: m.params.sessionId }));
  }
  if (m.method === "Runtime.consoleAPICalled" && m.sessionId) {
    const text = m.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
    if (/Traceback|asleep:|SLEEP|wakeup|gating/.test(text)) lines.push(text.slice(0, 200));
  }
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
async function js(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description;
}
async function until(expression, seconds, what) {
  for (let i = 0; i < seconds * 2; i++) { const v = await js(expression); if (v) return v; await sleep(500); }
  throw new Error(`timed out waiting for ${what}`);
}
const run = (kind) => async (code) => {
  const v = await js(`window.emkay.call(${JSON.stringify(kind)}, {code: ${JSON.stringify(code)}}).catch((e) => "ERR " + (e.message || JSON.stringify(e)))`);
  if (typeof v !== "string" || v.startsWith("ERR")) throw new Error(`python: ${typeof v === "string" ? v : JSON.stringify(v)}`.slice(0, 900));
  return v;
};
const py = run("python"), pyA = run("python_async");

// what happened on the bus: speech, the x-ray's winner, the listener
const SETUP = `import builtins, json
from emkay_mobile import boot
from ovos_bus_client.message import Message
builtins._nap = []
builtins._turns = []
def _rec(m):
    m = Message.deserialize(m) if isinstance(m, str) else m
    t = m.msg_type
    if t in ("speak", "ovos.utterance.speak"):
        builtins._nap.append(f"said {m.data.get('utterance')!r} ({(m.context or {}).get('skill_id')})")
    elif t == "ovos.xray.turn" and m.data.get("final"):
        w = m.data.get("winner") or {}
        heard = (m.data.get("heard") or {}).get("text")
        builtins._nap.append(f"x-ray {heard!r}: " + (f"{w.get('stage')} {w.get('intent')} {w.get('conf', '')}" if w else "nobody"))
        builtins._turns.append(m.data)
    elif t == "emkay.listen_mode":
        builtins._nap.append(f"listen_mode {m.data.get('mode')}")
    elif t in ("ovos.listener.awoken", "ovos.listener.sleep"):
        builtins._nap.append(t)
boot.bus().on("message", _rec)
"ok"`;
const DUMP = `import builtins, json
from emkay_mobile import listener
out = json.dumps({"events": builtins._nap, "asleep": getattr(listener, "asleep", lambda: None)()})
builtins._nap = []
out`;
const STT_READY = `from ovos_config import Configuration
_c = Configuration(); _s = _c.get("stt", {})
if _s.get("module") != "ovos-stt-plugin-whisper-browser":
    _r = True
else:
    import js
    from ovos_stt_plugin_whisper_browser import model_for
    _m = (_s.get("ovos-stt-plugin-whisper-browser") or {}).get("model") or model_for(_c.get("lang", "en-US"), bool((_s.get("ovos-stt-plugin-whisper-browser") or {}).get("light")))
    _r = bool(await js.emkayWhisper.ready(_m))
str(_r)`;
const SPOKEN = (text) => `import wave, audioop, json
from emkay_mobile import speech
from ovos_config import Configuration
speech._get_tts(${JSON.stringify(text)}, "/tmp/nap.wav", Configuration().get("lang"))
with wave.open("/tmp/nap.wav") as w:
    _pcm, _rate, _ch = w.readframes(w.getnframes()), w.getframerate(), w.getnchannels()
if _ch == 2:
    _pcm = audioop.tomono(_pcm, 2, 0.5, 0.5)
_pcm, _ = audioop.ratecv(_pcm, 2, 1, _rate, 16000, None)
json.dumps(speech.heard(bytes(16000) + _pcm + bytes(32000), 16000))`;

/** Do something, wait until it was answered (an x-ray turn) or the time is up, log what happened. */
async function step(label, action, waitS = 30) {
  await py(DUMP);
  const extra = (await action()) || "";
  // done when the x-ray's last turn is in (the handler finished: naptime
  // goes to sleep only after it has said so), or, with no turn (a spoken
  // sentence dropped while asleep), when the time is up
  for (let i = 0; i < waitS * 2; i++) {
    const r = JSON.parse(await py(`import builtins, json\njson.dumps(builtins._nap)`));
    if (r.some((e) => e.startsWith("x-ray"))) { await sleep(2500); break; }
    if (extra.includes('""') && i >= 10) break;
    await sleep(500);
  }
  const d = JSON.parse(await py(DUMP));
  log(`${label}${extra} -> asleep=${d.asleep}\n      ${d.events.join("\n      ")}`);
}
const typed = (text) => step(`typed "${text}"`, () => js(`window.emkay.call("say", {text: ${JSON.stringify(text)}}).then(() => "")`));
const spoken = (key) => step(`spoken "${P[key]}"`, async () => ` (STT heard ${await pyA(SPOKEN(P[key]))})`);

try {
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await send("Page.enable");
  await send("Page.navigate", { url });
  await until(`!!document.getElementById("start") && !document.getElementById("start").hidden`, 400, "OVOS boot");
  if (mode === "mic") {
    await js(`window.__captions = []; new MutationObserver(() => { const t = document.getElementById("caption-text").textContent;
      if (window.__captions.at(-1) !== t) window.__captions.push(t); })
      .observe(document.getElementById("caption"), { subtree: true, childList: true, characterData: true }); true`);
  }
  await js(`document.getElementById("start").click(); true`);
  await sleep(3000);
  log(`lang ${await py("from ovos_config import Configuration\nConfiguration().get('lang')")}, build ${await js("fetch('build.json').then(r=>r.json()).then(j=>j.commit)")}`);
  await py(SETUP);
  await until(`window.emkay.call("python_async", {code: ${JSON.stringify(STT_READY)}}).then((r) => r === "True", () => false)`, 400, "the device's ears");

  if (mode === "debug") {
    await typed(P.sleep);
    await typed(P.wake);
    log("padatious: " + await py(`import json
from emkay_mobile import boot
from ovos_bus_client.session import SessionManager
from ovos_spec_tools import gate_satisfied
s = SessionManager.default_session
out = {"intent_context": s.intent_context}
for pid, p in boot._manager.intents.pipeline_plugins.items():
    if "padatious" in pid:
        g = getattr(p, "_intent_context_gates", {})
        out["gates"] = {k: v for k, v in g.items() if "naptime" in k}
        out["satisfied"] = {k: gate_satisfied(s.intent_context, r, e, owner_id=k.split(":")[0]) for k, (r, e) in out["gates"].items()}
        out["containers"] = {lang: sorted(n for n in getattr(getattr(c, "intents", None), "intent_names", []) or [] if "naptime" in n)
                             for lang, c in (getattr(p, "containers", {}) or {}).items()}
        break
json.dumps(out, default=str)[:4000]`));
    log("calc: " + await py(`import json, inspect
from emkay_mobile import boot
from ovos_bus_client.message import Message
from ovos_bus_client.session import SessionManager
import ovos_padatious.opm as opm
s = SessionManager.default_session
m = Message("recognizer_loop:utterance", {"utterances": [${JSON.stringify(P.wake)}]}, {"session": s.serialize()})
out = {"sess_from_msg": SessionManager.get(m).intent_context}
for pid, p in boot._manager.intents.pipeline_plugins.items():
    if "padatious" in pid:
        c = p.containers.get(p._get_closest_lang("en-US") or "en-US")
        raw = opm._calc_padatious_intent.__wrapped__(${JSON.stringify(P.wake)}, c, getattr(c, "compiled_generation", 0), frozenset(), frozenset(), frozenset(), frozenset()) if hasattr(opm._calc_padatious_intent, "__wrapped__") else "nowrap"
        out["raw"] = str(raw)
        out["calc"] = str(p.calc_intent(${JSON.stringify(P.wake)}, "en-US", message=m))
        out["high"] = str(p.match_high([${JSON.stringify(P.wake)}], "en-US", m))
        out["sig"] = str(inspect.signature(opm._calc_padatious_intent))
        break
json.dumps(out, default=str)[:4000]`));
    log("wake up turn: " + await py(`import builtins, json
t = [t for t in builtins._turns if (t.get("heard") or {}).get("text") == ${JSON.stringify(P.wake)}]
json.dumps([(s.get("id"), s.get("result"), s.get("guess")) for s in (t[-1].get("stages") if t else [])], default=str)[:3000]`));
  } else if (mode === "mic") {
    await until(`document.getElementById("mic").classList.contains("wake")`, 90, "the wake word engine");
    await py(`from ovos_bus_client.message import Message
from emkay_mobile import boot
boot.bus().emit(Message("configuration.patch", {"config": {"listener": {"wake_word": "hey_mycroft"}}}))
"ok"`);
    await until(`window.emkay.wake.engineName !== "oww" && document.getElementById("mic").classList.contains("wake")`, 90, "the hey_mycroft engine");
    log(`wake word engine: ${await js("window.emkay.wake.engineName")}`);
    await typed(P.sleep);
    for (let i = 0; i < 8; i++) {
      await sleep(12000);
      const d = JSON.parse(await py(DUMP));
      log(`mic ${i}: asleep=${d.asleep} captions ${await js("JSON.stringify(window.__captions.splice(0))")}\n      ${d.events.join("\n      ")}`);
    }
  } else {
    await typed(P.time);                 // awake: the x-ray's winner as on main
    if (mode !== "baseline") {
      await typed(P.sleep);
      await typed(P.time);               // typed while asleep: goes to OVOS
      await spoken("time");              // spoken while asleep: dropped
      await spoken("please");            // a spoken wake-up word: wakes
      await typed(P.sleep);
      await typed(P.wake);               // typed wake-up (naptime's wake_up.intent)
      await typed(P.sleep);
      await typed(P.please);
      await typed(P.sleep);
      await spoken("wake");
      await spoken("time");              // awake: answered again
    }
    // awake: "wake up please" (step 2 of #483 builds on this)
    await typed(P.please);
    await typed("stop");
    await spoken("please");
    await typed("stop");
  }
} catch (e) {
  log(`FAILED: ${e.message}`);
} finally {
  log("worker lines:");
  for (const l of lines.slice(-25)) console.log("  " + l);
  ws.close();
  chrome.kill();
}
