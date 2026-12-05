// Emkay – the browser's own voices (#152, ovos-tts-plugin-browser).
//
// When OVOS' TTS is ovos-tts-plugin-browser, speech.py makes no WAV: it
// hands the sentence here (meta.in_page), and the browser speaks it with
// speechSynthesis. The voice: the one named in the plugin's settings, else
// the best for the language – one on the device first (localService), and
// only one on the device while Emkay is in local only. Whether the voice in
// use is on the device or on the net is what the listening icon shows
// (privacy.js): a voice on the net sends what Emkay says to the browser's
// maker.
//
// Browser quirks: the voice list arrives late (voiceschanged); Chrome stops
// an utterance after about 15 s, so the text is spoken sentence by sentence;
// some browsers have no voices at all (then nothing here is offered).

const synth = self.speechSynthesis;
let voices = [];
const loaded = new Promise((resolve) => {
  if (!synth) return resolve();
  const take = () => { voices = synth.getVoices(); if (voices.length) resolve(); };
  take();
  synth.addEventListener?.("voiceschanged", take);
  setTimeout(resolve, 3000);   // some browsers never fire it when there are none
});

/** The voices for `lang` ("da-DK"): the exact language first, then the same base language. */
function forLang(lang) {
  const want = String(lang || "en-US").toLowerCase().replace("_", "-");
  const base = want.split("-")[0];
  const norm = (v) => String(v.lang || "").toLowerCase().replace("_", "-");
  return [...voices.filter((v) => norm(v) === want), ...voices.filter((v) => norm(v) !== want && norm(v).split("-")[0] === base)];
}

/**
 * The voice to speak `lang` with: the named one if it speaks the language,
 * else one on the device first, then one on the net (not in local only).
 */
export function pickVoice(lang, { voice = "", localOnly = false } = {}) {
  const all = forLang(lang);
  const ok = localOnly ? all.filter((v) => v.localService) : all;
  return (voice && ok.find((v) => v.name === voice)) || ok.find((v) => v.localService) || ok[0] || null;
}

/** Can the browser speak at all, and `lang` in particular? (after the voices are in) */
export async function canSpeak(lang) {
  if (!synth) return false;
  await loaded;
  return !!pickVoice(lang);
}

/** The languages ("da-DK", …) the browser has a voice for on the device
 * itself – Emkay Light speaks with one of them (profile.py, #210). */
export async function localLangs() {
  if (!synth) return [];
  await loaded;
  return [...new Set(voices.filter((v) => v.localService).map((v) => v.lang).filter(Boolean))];
}

/** The voice in use for `lang` is on the net (what Emkay says leaves the device). */
export async function voiceOnNet(lang, settings = {}) {
  if (!synth) return false;
  await loaded;
  const v = pickVoice(lang, settings);
  return !!v && !v.localService;
}

/** Pieces of at most a few hundred letters (Chrome stops after ~15 s): a
 * short text whole, a long one by its sentences ("p.m." stays in one). */
function pieces(text) {
  text = String(text);
  if (text.length <= 220) return [text];
  const parts = text.split(/(?<=[.!?…])\s+(?=\p{Lu}|\p{N}|["“«])/u);
  const out = [];
  for (const p of parts) {
    if (p.length <= 220) { out.push(p); continue; }
    let rest = p;
    while (rest.length > 220) {
      const cut = rest.lastIndexOf(" ", 220) > 40 ? rest.lastIndexOf(" ", 220) : 220;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    if (rest.trim()) out.push(rest);
  }
  return out.filter((p) => p.trim());
}

/**
 * Speak `text`; resolves when it has been said (true), or at once with false
 * when there is no voice for the language.
 * @param {string} text
 * @param {object} o
 * @param {string} o.lang
 * @param {{voice?: string, rate?: number, pitch?: number}} [o.settings]  the plugin's settings
 * @param {number} [o.volume]   0..1, the speaker's level
 * @param {boolean} [o.localOnly]
 * @param {() => void} [o.onStart]
 */
export async function speak(text, { lang, settings = {}, volume = 1, localOnly = false, onStart } = {}) {
  if (!synth) return false;
  await loaded;
  const voice = pickVoice(lang, { voice: settings.voice, localOnly });
  if (!voice) return false;
  let started = false;
  for (const piece of pieces(text)) {
    await new Promise((done) => {
      const u = new SpeechSynthesisUtterance(piece);
      u.lang = voice.lang;
      try { u.voice = voice; } catch { /* not one of this browser's own (a test) */ }
      u.volume = volume;
      if (settings.rate) u.rate = Math.max(0.1, Math.min(10, +settings.rate));
      if (settings.pitch) u.pitch = Math.max(0, Math.min(2, +settings.pitch));
      u.onstart = () => { if (!started) { started = true; onStart?.(); } };
      u.onend = u.onerror = () => done();
      synth.speak(u);
    });
  }
  if (!started) onStart?.();   // a browser that never said it started
  return true;
}
