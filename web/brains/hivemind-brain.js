// Emkay – the HiveMind brain (issue #11): Emkay as a satellite of an
// OpenVoiceOS in the house. The phone keeps the body – face, wake word,
// microphone, speaker – and the questions go to a hivemind-core over
// web/brains/hivemind.js. Nothing heavy loads: no Pyodide, no OVOS here.
//
// Like hivemind-voice-sat: wake word and speech recognition on the phone
// (whisper.js, or the browser's own recognition), only the text goes to
// the house; `speak` comes back and the phone makes the voice (piper.js).
//
// app.js talks to a brain through the worker's commands (call(cmd)); this
// brain answers the ones a satellite has – heard, say, record_begin,
// playback_* … – and quietly declines the rest (the control panel, the
// skill store and the network log belong to the local brain).
//
// Speech in the house (emkay-voice/emkay-home#13, #39): an Emkay Home on a
// strong machine can hear and speak for its Emkays (Whisper, Piper). Then
// the recording goes to the house's STT and the answer is spoken with its
// TTS; the wake word stays here. The house says where in the pairing link
// (`speech: {stt, tts}`) and at /api/house-info, asked at every start; the
// key is the HiveMind key. If the house doesn't answer, the phone does it
// itself, as before – Emkay never goes quiet because the house is busy.
// Where it listens and where it speaks are chosen apart (emkay-voice/emkay#…),
// with the same menus as Emkay with its own OVOS (speech-choice.js): in the
// house (when it offers it), here on the device (Whisper, Piper), or the
// browser's own (recognition, voices) – settings.sttWhere / ttsWhere. An
// Emkay paired before has neither: the house when it offers speech (and
// `houseSpeech: false`, the old switch, keeps both here).
//
// Settings live in localStorage ("emkay-hivemind"): host, port, ssl, key,
// password, lang, speech, sttWhere, ttsWhere (older: stt, houseSpeech) – and
// after a Noise handshake (hivemind-core 5, #120) the keys that go with the
// house: psk, pskNode, noiseKey, serverKey, noise (hivemind.js). A pairing
// link may carry `psk`, so the device never derives it. They can be handed over once
// in the address, after "#hivemind=" as base64 JSON – a fragment never
// leaves the browser – e.g. from a QR code; Emkay saves them and drops the
// fragment from the address.

import { HiveMindClient } from "./hivemind.js";
import { t } from "../i18n.js";
import { setBrain } from "./saved.js";
import { Mirror, both, legacy } from "../vendor/ovos-bus-names.mjs";
import { chime, CHIME_MS } from "../chime.js";
import { createHouseGui } from "./house-gui.js";
import { createHouseMusic } from "./house-music.js";

const KEY = "emkay-hivemind";
const BROWSER_STT = "ovos-stt-plugin-browser";
const WHISPER_STT = "ovos-stt-plugin-whisper-browser";

/** As ovos-tts-plugin-piper-browser's VOICES and ovos-stt-plugin-whisper-browser's MODELS. */
const VOICES = {
  "en-us": "en_US-joe-medium", "en-gb": "en_US-joe-medium", "da-dk": "da_DK-talesyntese-medium",
  "de-de": "de_DE-thorsten-medium", "es-es": "es_ES-davefx-medium", "fr-fr": "fr_FR-siwis-medium",
  "it-it": "it_IT-paola-medium", "nl-nl": "nl_NL-pim-medium", "pt-pt": "pt_PT-tugão-medium",
  "pt-br": "pt_BR-faber-medium", "ca-es": "ca_ES-upc_ona-medium", "eu-es": "eu_ES-antton-medium",
  "sv-se": "sv_SE-nst-medium", "nb-no": "no_NO-talesyntese-medium",
};
export const voiceFor = (lang) => VOICES[lang.toLowerCase()]
  || Object.entries(VOICES).find(([k]) => k.split("-")[0] === lang.split("-")[0].toLowerCase())?.[1];
const STT_MODELS = { en: "onnx-community/whisper-base.en", da: "emkay-voice/roest-wav2vec2-315m-onnx" };
// as ovos-stt-plugin-whisper-browser's LIGHT_MODELS, for a device with little
// memory: under 8 GB as the browser reports it, or nothing reported (boot.py
// _small_device); Røst closed the page on a 4 GB tablet
const LIGHT_STT_MODELS = { da: "emkay-voice/alvenir-wav2vec2-base-da-onnx" };
const small = () => !(Number(self.navigator?.deviceMemory) >= 8);
export const sttModelFor = (lang) => {
  const base = lang.split("-")[0].toLowerCase();
  return (small() && LIGHT_STT_MODELS[base]) || STT_MODELS[base] || "onnx-community/whisper-base";
};

/**
 * The mouth: visemes from the text, spread evenly over the audio – as
 * py/emkay_mobile/speech.py text_visemes does for a TTS without phonemes.
 * [[code, end seconds], …], the form enclosure.mouth.viseme_list carries.
 */
const VISEME_OF = [[/[bpm]/, "4"], [/[fv]/, "5"], [/[ouw]/, "2"], [/[aei]/, "0"], [/[a-z]/, "3"]];
export function textVisemes(text, seconds) {
  const letters = [...String(text).toLowerCase()].filter((c) => /\p{L}/u.test(c) || " ,.!?".includes(c));
  if (!letters.length || seconds <= 0) return [];
  const step = seconds / letters.length, out = [];
  let t = 0;
  for (const c of letters) {
    t += step;
    const code = VISEME_OF.find(([re]) => re.test(c))?.[1] ?? "4";
    if (out.length && out.at(-1)[0] === code) out.at(-1)[1] = +t.toFixed(3);
    else out.push([code, +t.toFixed(3)]);
  }
  return out;
}

/** Seconds of a 16-bit PCM WAV (piper.js', or the house's, which may carry
 * more chunks before "data"). */
export function wavSeconds(wav) {
  const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const byteRate = v.getUint32(28, true);
  let at = 12;
  while (at + 8 <= v.byteLength) {
    const id = String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
    const size = v.getUint32(at + 4, true);
    if (id === "data") return byteRate ? Math.min(size, v.byteLength - at - 8) / byteRate : 0;
    at += 8 + size + (size % 2);
  }
  return 0;
}

/** Where an Emkay with the house listens ("stt") or speaks ("tts"):
 *  "house", "device" or "browser". */
export function speechWhere(s, what) {
  const offered = !!(s?.speech?.stt && s?.speech?.tts);
  const chosen = s?.[`${what}Where`];
  if (chosen === "house") return offered ? "house" : "device";
  if (chosen === "device" || chosen === "browser") return chosen;
  // chosen before there was a choice: the old switch, and "the browser listens"
  if (what === "stt" && s?.stt === "browser" && (!offered || s.houseSpeech === false)) return "browser";
  return offered && s?.houseSpeech !== false ? "house" : "device";
}

/** The house's speech, when it listens or speaks for this Emkay; null: it doesn't. */
export function houseSpeechOf(s, what = "stt") {
  return speechWhere(s, what) === "house" ? s.speech : null;
}

/** How long the house may take before the phone does it itself. */
const HOUSE_TIMEOUT = 20000;

/** Settings from the address (once) or localStorage; null when there are none. */
export function hivemindSettings() {
  const m = location.hash.match(/[#&]hivemind=([^&]+)/);
  if (m) {
    try {
      const s = JSON.parse(atob(decodeURIComponent(m[1])));
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch (e) { console.warn("[emkay] #hivemind= could not be read", e); }
    history.replaceState(null, "", location.pathname + location.search);
  }
  try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; }
}

/**
 * The home of the house this device is paired with, by name – rooms,
 * devices, scenes (Emkay Home's /api/home) – or null: not paired, not an
 * Emkay Home, or it didn't answer. For Emkay Blocks and Code (dev.js), whose
 * dev Emkay runs on its own brain but shares this page's pairing when it is
 * served from the house too (https://<house>/blocks/).
 */
export async function houseHome(s = hivemindSettings()) {
  if (!s?.ssl || !s.key) return null;
  const port = s.port && +s.port !== 443 ? `:${s.port}` : "";
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 5000);
  try {
    const r = await fetch(`https://${s.host}${port}/api/home`, { cache: "no-store", signal: ac.signal,
                                                                  headers: { Authorization: `Bearer ${s.key}` } });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function saveHivemindSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {}
}

/** The Noise keys that belong to one house (hivemind.js' "keys" event). */
const HOUSE_KEYS = ["psk", "pskNode", "noiseKey", "serverKey", "noise"];

/** `s` without the keys of the house it was paired with: another house
 * (or the same one paired again) starts from nothing. */
export function withoutHouseKeys(s) {
  const out = { ...s };
  for (const k of HOUSE_KEYS) delete out[k];
  return out;
}

/**
 * Ask for the connection (host, port, wss, key, password) in a small form
 * over the boot screen; resolves with the settings when "Connect" is
 * pressed. `back`: a Back button, which resolves null. `local`: a "use
 * Emkay on this device instead" button, which switches to the local brain –
 * so a house that can't be reached never locks Emkay out.
 */
export function askHivemindSettings(prev = {}, error = "", { back = false, local = false } = {}) {
  return new Promise((resolve) => {
    document.getElementById("hivemind-setup")?.parentElement.remove();
    // the same card as the menu and "Where should Emkay think?"
    const box = document.createElement("div");
    box.className = "menu setup";
    const form = document.createElement("form");
    form.id = "hivemind-setup";
    form.className = "menu-card setup-card";
    box.append(form);
    const field = (name, type, value, extra = "") =>
      `<label>${t(`hivemind.${name}`)}<input name="${name}" type="${type}" value="${value ?? ""}" ${extra}></label>`;
    form.innerHTML = `
      <h2 class="with-icon"><img src="menu/emkay-home.svg" alt="">${t("hivemind.title")}</h2>
      <p>${t("hivemind.hint")}</p>
      ${error ? `<p class="error"></p>` : ""}
      ${field("host", "text", prev.host, 'required autocapitalize="off" spellcheck="false"')}
      ${field("port", "number", prev.port ?? 5678, 'required min="1" max="65535"')}
      <label class="check"><input name="ssl" type="checkbox" ${prev.ssl ?? location.protocol === "https:" ? "checked" : ""}> ${t("hivemind.ssl")}</label>
      ${field("key", "text", prev.key, 'required autocapitalize="off" spellcheck="false"')}
      ${field("password", "password", prev.password, "required")}
      <button type="submit">${t("hivemind.connect")}</button>
      ${back ? `<button type="button" class="secondary" data-act="back">${t("hivemind.back")}</button>` : ""}
      ${local ? `<button type="button" class="secondary" data-act="local">${t("hivemind.use_local")}</button>` : ""}`;
    if (error) form.querySelector(".error").textContent = error;   // text, not HTML
    form.querySelector('[data-act="back"]')?.addEventListener("click", () => { box.remove(); resolve(null); });
    form.querySelector('[data-act="local"]')?.addEventListener("click", () => {
      setBrain("local");
      location.replace(location.pathname);
    });
    form.onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(form);
      box.remove();
      const next = { host: f.get("host").trim(), port: +f.get("port"), ssl: f.has("ssl"),
                     key: f.get("key").trim(), password: f.get("password") };
      // another house, key or password: the old house's keys don't apply
      const same = ["host", "port", "key", "password"].every((k) => String(prev[k] ?? "") === String(next[k]))
        && !prev.forgetKeys;
      const s = { ...(same ? prev : withoutHouseKeys(prev)), ...next };
      delete s.forgetKeys;
      resolve(s);
    };
    document.body.append(box);
  });
}

/**
 * @param {object} [opts]
 * @param {(s: object, error: string) => Promise<object>} [opts.ask]  how to ask for settings
 * @returns {import("./brain.js").Brain}
 */
export function createHiveMindBrain({ ask = askHivemindSettings } = {}) {
  const handlers = new Map();
  const busListeners = new Set();
  const fire = (kind, data) => { for (const fn of handlers.get(kind) || []) fn(data); };
  /** A bus message to the page: the screen (core) and app.js' onBus (bus). */
  const local = (type, data = {}, context = {}) => {
    const raw = JSON.stringify({ type, data, context });
    for (const fn of busListeners) fn(raw);
    fire("bus", { payload: raw });
  };
  globalThis.emkayModelProgress = (what, name, progress, state = "loading") =>
    fire("model", { payload: { what, name, progress, state } });

  let client = null;
  let settings = null;
  let lang = "en-US";
  let nextIdent = 1;

  // --- speech in the house ---------------------------------------------------

  /** A request to the house, with the HiveMind key; throws when it can't answer in time. */
  async function house(url, opts = {}, ms = HOUSE_TIMEOUT) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), ms);
    try {
      const r = await fetch(url, { ...opts, cache: "no-store", signal: ac.signal,
                                   headers: { ...(opts.headers || {}), Authorization: `Bearer ${settings.key}` } });
      if (!r.ok) throw new Error(`the house answered ${r.status}`);
      return r;
    } finally {
      clearTimeout(timer);
    }
  }

  /** What the house offers now – speech, its control panel (an Emkay Home;
   * any other HiveMind says nothing). */
  async function refreshHouse() {
    if (!settings.ssl) return;
    const port = settings.port && +settings.port !== 443 ? `:${settings.port}` : "";
    try {
      const r = await house(`https://${settings.host}${port}/api/house-info`, {}, 5000);
      const { speech = null, panel = null, panel_api = null } = await r.json();
      if (JSON.stringify([speech, panel, panel_api])
          !== JSON.stringify([settings.speech || null, settings.panel || null, settings.panel_api || null])) {
        settings = { ...settings, speech, panel, panel_api };
        saveHivemindSettings(settings);
      }
    } catch { /* not an Emkay Home, or it can't say: keep what we know */ }
  }

  /** The house hears: the recording (16-bit PCM) to its STT. */
  async function houseHear(sp, pcm, rate) {
    const q = new URLSearchParams({ lang: lang.toLowerCase(), sample_rate: rate, sample_width: 2 });
    const t0 = performance.now();
    const r = await house(`${sp.stt}?${q}`, { method: "POST", body: pcm,
                                             headers: { "Content-Type": "application/octet-stream" } });
    const text = (await r.text()).trim();
    console.log(`[emkay] the house heard in ${((performance.now() - t0) / 1000).toFixed(1)}s: ${JSON.stringify(text)}`);
    return text;
  }

  /** The house speaks: a WAV from its TTS – with the same Piper voice as
   * the phone's (the house's Piper otherwise keeps the house's own voice and
   * only changes its accent). */
  /** The voice for `l`: the house's own, when it has chosen one for its
   * language (emkay-home: one voice for the whole house), else Emkay's. */
  const voiceOf = (sp, l) => (sp?.voice && sp.lang && sp.lang.split("-")[0] === l.split("-")[0].toLowerCase()
    ? sp.voice : null) || voiceFor(l) || voiceFor(lang);

  async function houseVoice(sp, text, l) {
    const voice = voiceOf(sp, l);
    const q = new URLSearchParams({ utterance: text, lang: l.toLowerCase(), ...(voice ? { voice } : {}) });
    const r = await house(`${sp.tts}/v2/synthesize?${q}`);
    return new Uint8Array(await r.arrayBuffer());
  }

  /** How long to wait before trying a pairing link's connection again (#123). */
  const RETRY_MS = [2000, 4000, 8000, 16000];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /**
   * Connect, asking for the connection when there is none or it fails.
   * `refusedError`: the hub no longer accepts this Emkay (#129) – ask at
   * once, with that, and start from nothing with the house's keys.
   */
  async function connect(refusedError = "") {
    settings = hivemindSettings();
    let error = refusedError;
    let asking = !!refusedError;
    if (refusedError) settings = { ...settings, forgetKeys: true };
    // typed in the form in this session; else from a pairing link or saved,
    // and the person may never have seen the key or the password (#123)
    let typed = false;
    let retries = 0;
    for (;;) {
      if (asking || !settings?.host || !settings?.key || !settings?.password) {
        settings = await ask(settings || {}, error, { local: true });
        asking = false;
        typed = true;
        retries = 0;
      }
      fire("status", { key: "hivemind.connecting", vars: { host: settings.host } });
      lang = settings.lang || navigator.language || "en-US";
      client = newClient();
      try {
        await client.connect();
        saveHivemindSettings(settings);
        break;
      } catch (e) {
        console.warn("[emkay] hivemind", e);
        // A pairing link handed over by a page: the hub may not know this
        // Emkay for a few seconds yet (it closes at the door), or still hold
        // the key of the browser that had the connection before (pinned).
        // Both pass, so try again a few times before asking (#123).
        if (!typed && (e.code === "closed" || e.code === "pinned") && retries < RETRY_MS.length) {
          await sleep(RETRY_MS[retries++]);
          continue;
        }
        // in the page's language where we know the error, else as it came
        error = e.code ? t(`hivemind.err.${e.code}`, { host: settings.host }) : (e.message || String(e));
        if (location.protocol === "https:" && !settings.ssl) error += ` – ${t("hivemind.needs_wss")}`;
        // ask again: what was typed is typed again; a password from a
        // pairing link stays, so "Connect" tries again without typing (#123)
        asking = true;
        if (typed) settings = { ...settings, password: "" };
        // the house's key changed: whoever connects again pairs it again
        if (e.code === "server_key") settings = { ...settings, forgetKeys: true };
      }
    }
    attach(client);
  }

  /** The house's messages, and what to do when it goes. */
  function attach(c) {
    c.addEventListener("message", (e) => fromHive(e.message));
    c.addEventListener("close", () => {
      if (c !== client) return;   // let go on purpose (refused)
      fire("status", { key: "hivemind.lost", vars: { host: settings.host } });
      gui.clear();
      setTimeout(() => reconnect(), 3000);
    });
  }

  /** Asking for the connection again after the hub refused this Emkay. */
  let refusing = false;

  /**
   * The hub no longer accepts this Emkay (#129) – paired again from another
   * browser, or taken off the hub: say so and ask for the connection (a new
   * pairing link, or the form) instead of waiting for answers that never
   * come, or knocking every 10 s on a door that stays shut.
   */
  async function refused() {
    if (refusing) return;
    refusing = true;
    const old = client;
    client = null;
    old?.close();
    try {
      await connect(t("hivemind.err.refused", { host: settings.host }));
    } finally {
      refusing = false;
    }
    fire("status", { key: "hivemind.connected", progress: 1, vars: { node: client.nodeName } });
    tellState();
  }

  /** A client for the house; the keys a Noise handshake leaves are saved
   * with it, so the next connect skips argon2id and the hub knows us. */
  function newClient() {
    const c = new HiveMindClient({ ...settings, lang, siteId: settings.siteId || "" });
    c.addEventListener("keys", (e) => {
      settings = { ...settings, ...e.keys };
      saveHivemindSettings(settings);
    });
    return c;
  }

  async function reconnect() {
    if (refusing) return;
    const c = client = newClient();
    try {
      await c.connect();
      if (c !== client) return c.close();
      attach(c);
      fire("status", { key: "hivemind.connected", progress: 1, vars: { node: c.nodeName } });
      tellState();
    } catch (e) {
      if (c !== client) return;
      // hivemind-core closes with 1008 for an identity it refuses; a password
      // or a key it no longer takes, or a house with another key, are the
      // same: trying again every 10 s won't change that (#129)
      if (e.closeCode === 1008 || ["pinned", "password", "server_key"].includes(e.code)) return refused();
      setTimeout(() => reconnect(), 10000);
    }
  }

  /** The house's messages that came under both names (ovos-bus-names): see fromHive. */
  const mirror = new Mirror(3);
  /** The person's questions the hub refused since the last answer: see fromHive. */
  let deniedInARow = 0;

  /** What happened to a question (activity.js), from the house's messages – the
   *  same ones, in the same shape, as the worker sends for the OVOS in the browser
   *  (worker_main.py _ACTIVITY). */
  //  Each under its old name and its ovos.* one: a house on any release channel.
  const ACTIVITY = new Set(["recognizer_loop:utterance", "recognizer_loop:speech.recognition.unknown",
    "ovos.intent.matched", "complete_intent_failure", "mycroft.skill.handler.error",
    "question:query", "question:query.response", "question:action", "ocp:play",
    "ovos.common_play.skill.search_end", "mycroft.stop", "speak"].flatMap(both));
  function activity(type, data = {}, skillId = null) {
    const brief = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (k === "session" || k === "context" || k === "__sess") continue;
      brief[k] = typeof v === "string" && v.length > 400 ? `${v.slice(0, 400)}…` : v;
    }
    fire("activity", { payload: JSON.stringify({ type, data: brief, skill_id: skillId }) });
  }

  /** What the house says. */
  async function fromHive(msg) {
    if (asDevice(msg) || music.onHouse(msg)) return;
    // OpenVoiceOS' specs give the old bus names new ovos.* ones, and a house
    // on the alpha channel sends a message under both (#131): the second is a
    // copy, for the screen, the page and the voice alike
    if (mirror.isCopy(msg.type, msg.data, msg.context)) return;
    if (gui.onHouse(legacy(msg.type), msg.data)) return;
    const raw = JSON.stringify(msg);
    for (const fn of busListeners) fn(raw);
    fire("bus", { payload: raw });
    const fb = String(msg.type || "").startsWith("ovos.skills.fallback.") && /\.(start|response)$/.test(msg.type);
    if (ACTIVITY.has(msg.type) || fb) activity(msg.type, msg.data, msg.context?.skill_id ?? null);
    // The hub refused a question of the person's (hive.policy.denied,
    // HIVEMIND-POLICY-1 §6). One can be an ordinary refusal; two in a row
    // with no answer between, and it no longer accepts this Emkay (#129).
    if (msg.type === "hive.policy.denied" && msg.data?.denied_type === "recognizer_loop:utterance") {
      console.warn(`[emkay] the house refused the question (${msg.data.code})`);
      if (++deniedInARow >= 2) refused();
      return;
    }
    // hivemind-core 5 / ovos-core say it as ovos.utterance.speak (OVOS-PIPELINE-1 §9.6),
    // an older house as speak
    if ((msg.type === "speak" || msg.type === "ovos.utterance.speak") && msg.data?.utterance) {
      deniedInARow = 0;
      // the house says it by itself – a timer, a reminder: a chime first, as nobody is waiting for it
      if (msg.data.chime) {
        fire("audio", { payload: { sound: true }, data: chime() });
        await sleep(CHIME_MS);
      }
      speak(msg.data.utterance, msg.data.lang || lang);
    }
  }

  // ------------------------------------------------- this Emkay as a device
  // The house (or Home Assistant through it, emkay-voice/ha-ovos-integration#12)
  // asks for the volume and the microphone in OVOS' words; answered as an
  // OVOS would. Emkay Home lets these answers onto its bus.
  const level = { volume: 0.75, muted: false };
  let micMuted = false;
  try { Object.assign(level, JSON.parse(localStorage.getItem("emkay-hm-volume") || "{}")); } catch {}

  function toHouse(type, data) {
    client?.emit(type, data).catch(() => {});
  }

  /** Right after connecting: the house learns this Emkay is here, and how it is set. */
  function tellState() {
    fire("phal", { payload: JSON.stringify({ volume: level.volume, muted: level.muted }) });
    toHouse("mycroft.volume.get.response", { percent: level.volume, muted: level.muted });
    toHouse("mycroft.mic.get_status.response", { muted: micMuted });
    // the badge in the corner asks when the screen comes up; a house that was away is asked again
    toHouse("ovos.gui-web.badge.get", { id: "people" });
  }

  function setLevel(next) {
    Object.assign(level, next);
    level.volume = Math.max(0, Math.min(1, level.volume));
    try { localStorage.setItem("emkay-hm-volume", JSON.stringify(level)); } catch {}
    fire("phal", { payload: JSON.stringify({ volume: level.volume, muted: level.muted }) });
    toHouse("mycroft.volume.get.response", { percent: level.volume, muted: level.muted });
  }

  /** Returns true when the message was for this Emkay as a device. */
  function asDevice(msg) {
    const d = msg.data || {};
    switch (msg.type) {
      case "mycroft.volume.get":
        toHouse("mycroft.volume.get.response", { percent: level.volume, muted: level.muted });
        return true;
      case "mycroft.volume.set":
        setLevel({ volume: Number(d.percent ?? level.volume) });
        return true;
      case "mycroft.volume.increase":
        setLevel({ volume: level.volume + Number(d.percent ?? 0.1) });
        return true;
      case "mycroft.volume.decrease":
        setLevel({ volume: level.volume + Number(d.percent ?? -0.1) });
        return true;
      case "mycroft.volume.mute":
      case "mycroft.volume.unmute":
        setLevel({ muted: msg.type.endsWith(".mute") });
        return true;
      // a skill in the house needs you now (attention.js, emkay-home#50): a notification while Emkay is hidden
      case "ovos.attention":
      case "ovos.attention.clear":
      case "ovos.attention.status":
        fire("phal", { payload: JSON.stringify({ request: "attention", message: { type: msg.type, data: d } }) });
        return true;
      case "mycroft.mic.get_status":
        toHouse("mycroft.mic.get_status.response", { muted: micMuted });
        return true;
      case "mycroft.mic.mute":
      case "mycroft.mic.unmute":
        micMuted = msg.type.endsWith(".mute");
        local(msg.type);                   // app.js' mic follows it
        toHouse("mycroft.mic.get_status.response", { muted: micMuted });
        return true;
    }
    return false;
  }

  /** The voice: the house's when it has one, else the phone's (piper.js); the page plays it. */
  async function speak(text, l) {
    // the browser's own voice: the page speaks it (app.js speakInPage), as for the OVOS here
    if (speechWhere(settings, "tts") === "browser") {
      fire("audio", { payload: { ident: `hm-${nextIdent++}`, utterance: text, lang: l, in_page: {},
                                 visemes: textVisemes(text, Math.max(1, text.length / 14)) } });
      return;
    }
    const sp = houseSpeechOf(settings, "tts");
    let wav = null;
    if (sp) {
      try { wav = await houseVoice(sp, text, l); } catch (e) { console.warn("[emkay] the house's voice – the phone's instead", e); }
    }
    // the house's voice here too, when the house couldn't answer
    const voice = voiceOf(settings.speech, l);
    if (!wav && !voice) return console.warn(`[emkay] no Piper voice for ${l}`);
    try {
      if (!wav) wav = await (await import("../piper.js")).synth(text, voice);
      const visemes = textVisemes(text, wavSeconds(wav));
      fire("audio", { payload: { ident: `hm-${nextIdent++}`, utterance: text, visemes }, data: wav.buffer });
    } catch (e) {
      console.warn("[emkay] speak", e);
    }
  }

  // music the house found, played here (house-music.js, emkay-home#89)
  const music = createHouseMusic({ toPage: (type, data) => local(type, data), toHouse: (type, data) => toHouse(type, data) });

  // the house skills' screens, shown here (house-gui.js, emkay-reference#1)
  const gui = createHouseGui({ toScreen: (frame) => fire("gui", { payload: JSON.stringify(frame) }),
                               toHouse: (type, data) => toHouse(type, data) });

  /** A question for the house. */
  async function ask_(text) {
    activity("recognizer_loop:utterance", { utterances: [text], lang });
    await client?.emit("recognizer_loop:utterance", { utterances: [text], lang });
    return true;
  }

  const commands = {
    async boot() {
      fire("status", { key: "boot.loading" });
      await connect();
      await refreshHouse();
      fire("status", { key: "hivemind.connected", progress: 1, vars: { node: client.nodeName } });
      tellState();
      const build = await fetch("build.json", { cache: "no-cache" }).then((r) => r.json()).catch(() => ({}));
      const precise = build.precise_models || {};
      const heyMycroft = Object.keys(precise).find((u) => /hey_mycroft/.test(u));
      // Emkay's own "hey M K" where the site has it, as the local brain
      // (boot.py EMKAY_WAKE_WORD, defaults v13); "hey mycroft" otherwise;
      // settings.wakeWord picks another of the site's wake words
      const wakeWords = build.wake_words || [];
      const wakeWord = (settings.wakeWord && wakeWords.includes(settings.wakeWord) && settings.wakeWord)
        || (wakeWords.includes("hey_emkay") ? "hey_emkay" : "hey_mycroft");
      const hotword = wakeWord === "hey_mycroft" && heyMycroft
        ? { module: "ovos-ww-plugin-precise-onnx", model: heyMycroft }
        : { module: "ovos-ww-plugin-openwakeword", threshold: wakeWord === "hey_emkay" ? 0.8 : 0.5 };
      const hear = speechWhere(settings, "stt"), say = speechWhere(settings, "tts");
      // the browser's recognition gives text; the house's and Whisper here get the recording
      const stt = hear === "browser" ? BROWSER_STT : WHISPER_STT;
      // the device's own models are only fetched when the device does it
      // (with the house, they load the first time the house can't answer)
      if (hear === "device") import("../whisper.js").then((w) => w.ready(sttModelFor(lang))).catch(() => {});
      const voice = voiceFor(lang);
      if (voice && say === "device") import("../piper.js").then((p) => p.ready(voice)).catch(() => {});
      const at = (where, browser) => (where === "house" ? { what: "house", host: settings.host }
        : where === "browser" ? { what: browser } : { what: "device" });
      return {
        brain: "hivemind", node: client.nodeName, lang, skills: [], stt_module: stt,
        wake_word: wakeWord, hotword,
        precise_models: precise, wake_words: wakeWords,
        site_langs: [lang], intent_langs: [lang], listener: {}, confirm_listening: false,
        speech: hear === "house" || say === "house" ? "house" : "phone",
        // for the privacy chip (privacy.js): the house thinks; it also hears
        // and speaks when it has speech, else this device does (the browser's
        // own recognition, when chosen, goes to the browser's maker)
        privacy: {
          think: { what: "house", host: settings.host },
          hear: at(hear, "browser"),
          voice: at(say, "browser"),
        },
        // the house's own control panel (Emkay Home), for ⚙ → Control panel
        house_panel: settings.panel || null,
        // ... and its API, for ⚙ to draw the house's pages on this screen, signed with this Emkay's key
        // (emkay-home#93): only https, only an Emkay Home that says so
        house_panel_api: settings.ssl && settings.panel_api ? { base: settings.panel_api, key: settings.key } : null,
      };
    },
    async heard({ pcm, rate }) {
      const sp = houseSpeechOf(settings, "stt");
      let text = null;
      if (sp) {
        try { text = await houseHear(sp, pcm, rate); } catch (e) { console.warn("[emkay] the house didn't hear – the phone instead", e); }
      }
      if (text === null) {
        const whisper = await import("../whisper.js");
        text = await whisper.transcribe(new Uint8Array(pcm), rate, lang, sttModelFor(lang));
      }
      music.duck(false);
      local("recognizer_loop:record_end");
      if (text) await ask_(text);
      return text;
    },
    // "Where should Emkay listen?" / "… speak?" (speech-choice.js), as for the OVOS here –
    // the places are the modules: "house", "device", "browser"
    speech_options: () => {
      const offered = !!(settings.speech?.stt && settings.speech?.tts);
      const places = { ...(offered ? { house: "house" } : {}), device: "device", browser: "browser" };
      return { stt: { now: speechWhere(settings, "stt"), places }, tts: { now: speechWhere(settings, "tts"), places } };
    },
    set_speech: ({ what, module }) => {
      if (!["stt", "tts"].includes(what) || !["house", "device", "browser"].includes(module)) return false;
      const before = speechWhere(settings, "stt");
      settings = { ...settings, [`${what}Where`]: module };
      delete settings.houseSpeech;
      saveHivemindSettings(settings);
      // the voice changes at the next sentence; how it listens is set when Emkay starts
      if (what === "stt" && (before === "browser") !== (module === "browser")) {
        import("./choose.js").then((m) => m.switchTo("hivemind")).catch(() => location.reload());
      } else if (what === "tts" && module === "device") {
        const voice = voiceFor(lang);
        if (voice) import("../piper.js").then((p) => p.ready(voice)).catch(() => {});
      }
      return true;
    },
    heard_text: ({ text }) => { music.duck(false); local("recognizer_loop:record_end"); return ask_(text); },
    say: ({ text }) => ask_(text),
    record_begin: () => { music.duck(true); local("recognizer_loop:record_begin"); },
    wakeword: ({ name }) => local("recognizer_loop:wakeword", { hotword: name }),
    playback_started: ({ visemes }) => {
      music.duck(true);
      local("recognizer_loop:audio_output_start");
      // the face's mouth, as the local OVOS does it (speech.py playback_started)
      if (visemes?.length) local("enclosure.mouth.viseme_list", { start: Date.now() / 1000, visemes });
    },
    playback_ended: () => { music.duck(false); local("recognizer_loop:audio_output_end"); },
    // the screen's bus socket: what it says goes to the house
    core_open: () => null,
    core_send: ({ raw }) => {
      const m = JSON.parse(raw);
      // A GUI client looks for ovos-gui with mycroft.gui.connected (#124).
      // The house's pages are kept here (house-gui.js), so the answer is
      // given here too, and the house isn't asked.
      if (m.type === "mycroft.gui.connected") {
        local("mycroft.gui.port", { port: 18181, gui_id: m.data?.gui_id });
        return null;
      }
      return client?.emit(m.type, m.data, m.context);
    },
    gui_message: ({ raw }) => { gui.onScreen(JSON.parse(raw)); return null; },
    gui_sync: () => { gui.sync(); return null; },
    sound_bytes: () => null,
    res_file: () => null,
    phal_event: () => null,
    phal_position: () => null,
    sync: () => null,
    python: () => "",
    net_log: () => [],
    net_clear: () => null,
  };

  return {
    kind: "hivemind",
    // what happened: from the house's answers (fromHive), as the worker gives it for the OVOS here
    can: { panel: false, store: false, install: false, netlog: false, gui: false, activity: true, speech: true, xray: false },
    async call(cmd, args = {}) {
      const f = commands[cmd];
      if (!f) throw new Error(`"${cmd}" is not there with a HiveMind brain`);
      return f(args);
    },
    on(kind, fn) {
      if (!handlers.has(kind)) handlers.set(kind, new Set());
      handlers.get(kind).add(fn);
    },
    emit: (type, data = {}, context = {}) => (music.onPlayer(type, data) || (type === "mycroft.gui.screen.close" && gui.back()) ? undefined : client?.emit(type, data, context)),
    onMessage(fn) { busListeners.add(fn); },
    offMessage(fn) { busListeners.delete(fn); },
    stop() { music.onHouse({ type: "mycroft.stop" }); client?.close(); },
  };
}
