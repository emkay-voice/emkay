// Emkay – "Where should Emkay listen?" and "Where should Emkay speak?" (#151).
//
// Hears and Speaks in "Where does Emkay hear, speak and think?" open these,
// as Thinks opens "Where should Emkay think?": the places, in the same card
// style, each saying plainly what leaves the device.
//
// With the house (the HiveMind brain) the places are the house, here on the
// device and the browser's own; the brain answers speech_options and
// set_speech itself (hivemind-brain.js).
//
//   listen   here on the device (the language's model in this browser),
//            the browser's own speech recognition (only where it has one),
//            OpenVoiceOS' servers
//   speak    here on the device (Piper), the browser's own voices (only where
//            it has one for the language, #152), OpenVoiceOS' servers
//
// A choice is a plain OVOS configuration change (stt.module / tts.module,
// worker_main.set_speech), so it is the same as choosing it in the control
// panel: the model downloads with the status line, and the listening icon
// follows – also when it is changed in the panel, from any device. The
// control panel's "All voice settings" has the rest.

// The browser's choice says what it is on this device (#158): its own icon,
// in the normal colour when the browser promises to keep it on the device
// (recognition with processLocally, a voice with localService), amber when
// not. Where the browser can download the language for recognition on the
// device, the choice offers it.

import { ICONS } from "./privacy.js";

/** [icon, colour] for a place: on the device, or leaving it. */
const ICON = { device: ["device", "device"], servers: ["external", "external"], house: ["house", "house"] };

/** Names, the same in every language. */
const NAMES = { emkay: "Emkay", emkayla: "Emkayla" };

/**
 * Show the choice over whatever is on screen.
 * @param {"stt"|"tts"} what
 * @param {object} o
 * @param {(cmd: string, args?: object) => Promise<any>} o.call
 * @param {(key: string, vars?: object) => string} o.t
 * @param {{allow: () => Promise<boolean>, locked: boolean}} o.lock   the settings' code (lock.js)
 * @param {{stt: boolean, tts: () => Promise<boolean>, sttLocal?: () => Promise<string|null>,
 *          sttInstall?: () => Promise<boolean>, ttsLocal?: () => Promise<boolean>}} o.browserCan
 *   the browser can listen / speak the language, and on the device
 * @param {(() => void)|null} o.more   opens the control panel's voice settings (none: no link)
 * @param {() => void} o.onClose
 */
export async function chooseSpeech(what, { call, t, lock, browserCan, more, onClose }) {
  const options = (await call("speech_options").catch(() => null))?.[what];
  document.getElementById("speech-choice")?.remove();
  const box = document.createElement("div");
  box.id = "speech-choice";
  box.className = "menu speech-choice";
  const card = document.createElement("div");
  card.className = "menu-card";
  const h = document.createElement("h2");
  h.className = "card-title";
  h.textContent = t(`speech.${what}.title`);
  card.append(h);
  const close = () => { box.remove(); onClose(); };

  const browser = what === "stt" ? browserCan.stt : await browserCan.tts();
  // the browser on the device: "available" (or true), "downloadable", … (#158)
  const local = !browser ? null
    : what === "stt" ? await browserCan.sttLocal?.().catch(() => null)
    : await browserCan.ttsLocal?.().catch(() => false);
  const onDevice = local === true || local === "available";
  const places = Object.entries(options?.places || {})
    .filter(([place]) => place !== "browser" || browser);
  for (const [place, module] of places) {
    const b = document.createElement("button");
    b.className = "menu-item" + (module === options.now ? " current" : "");
    const [icon, colour] = place === "browser" ? ["browser", onDevice ? "device" : "external"] : ICON[place];
    b.innerHTML = `<span class="speech-icon ${colour}">${ICONS[icon]}</span><span><b></b><small></small></span>`;
    b.querySelector("b").textContent = t(place === "browser" ? `speech.browser.${what}` : `speech.${place}`);
    b.querySelector("small").textContent = t(place === "browser" && onDevice
      ? `speech.browser.${what}.local.hint` : `speech.${place}.${what}.hint`);
    b.onclick = async () => {
      if (module === options.now) return close();
      if (!(await lock.allow())) return;
      await call("set_speech", { what, module });
      close();
    };
    card.append(b);
    // the language for recognition on the device can be downloaded (#158)
    if (place === "browser" && what === "stt" && (local === "downloadable" || local === "downloading")) {
      const get = document.createElement("button");
      get.className = "link small speech-install";
      get.textContent = t(local === "downloading" ? "speech.browser.stt.installing" : "speech.browser.stt.install");
      get.disabled = local === "downloading";
      get.onclick = async () => {
        get.disabled = true;
        get.textContent = t("speech.browser.stt.installing");
        await browserCan.sttInstall?.();
        chooseSpeech(what, { call, t, lock, browserCan, more, onClose });   // again, as it is now
      };
      card.append(get);
    }
  }
  // who speaks, where the voice on the device can be both (#494): Emkay or Emkayla
  if (options?.voices?.all?.length) {
    const who = document.createElement("div");
    who.className = "speech-who";
    for (const name of options.voices.all) {
      const b = document.createElement("button");
      b.className = name === options.voices.now ? "current" : "";
      b.setAttribute("aria-pressed", String(name === options.voices.now));
      b.textContent = NAMES[name] || name;
      b.onclick = async () => {
        if (name === options.voices.now) return close();
        if (!(await lock.allow())) return;
        await call("set_voice", { who: name });
        close();
      };
      who.append(b);
    }
    card.append(who);
  }
  if (lock.locked) {
    const note = document.createElement("p");
    note.className = "small lock-note";
    note.textContent = `🔒 ${t("lock.locked")}`;
    card.append(note);
  }
  if (more) {
    const link = document.createElement("button");
    link.className = "link small";
    link.textContent = t("speech.more");
    link.onclick = () => { box.remove(); more(); };
    card.append(link);
  }
  const shut = document.createElement("button");
  shut.className = "secondary";
  shut.textContent = t("close");
  shut.onclick = close;
  card.append(shut);
  box.append(card);
  document.body.append(box);
}
