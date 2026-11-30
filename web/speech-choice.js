// Emkay – "Where should Emkay listen?" and "Where should Emkay speak?" (#151).
//
// Hears and Speaks in "Where does Emkay hear, speak and think?" open these,
// as Thinks opens "Where should Emkay think?": the places, in the same card
// style, each saying plainly what leaves the device.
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

import { ICONS } from "./privacy.js";

/** The icon for a place: on the device, or leaving it. */
const ICON = { device: "device", browser: "external", servers: "external" };

/**
 * Show the choice over whatever is on screen.
 * @param {"stt"|"tts"} what
 * @param {object} o
 * @param {(cmd: string, args?: object) => Promise<any>} o.call
 * @param {(key: string, vars?: object) => string} o.t
 * @param {{allow: () => Promise<boolean>, locked: boolean}} o.lock   the settings' code (lock.js)
 * @param {{stt: boolean, tts: () => Promise<boolean>}} o.browserCan   the browser can listen / speak the language
 * @param {() => void} o.more      opens the control panel's voice settings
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
  const places = Object.entries(options?.places || {})
    .filter(([place]) => place !== "browser" || browser);
  for (const [place, module] of places) {
    const b = document.createElement("button");
    b.className = "menu-item" + (module === options.now ? " current" : "");
    b.innerHTML = `<span class="speech-icon ${ICON[place]}">${ICONS[ICON[place]]}</span><span><b></b><small></small></span>`;
    b.querySelector("b").textContent = t(place === "browser" ? `speech.browser.${what}` : `speech.${place}`);
    b.querySelector("small").textContent = t(`speech.${place}.${what}.hint`);
    b.onclick = async () => {
      if (module === options.now) return close();
      if (!(await lock.allow())) return;
      await call("set_speech", { what, module });
      close();
    };
    card.append(b);
  }
  if (lock.locked) {
    const note = document.createElement("p");
    note.className = "small lock-note";
    note.textContent = `🔒 ${t("lock.locked")}`;
    card.append(note);
  }
  const link = document.createElement("button");
  link.className = "link small";
  link.textContent = t("speech.more");
  link.onclick = () => { box.remove(); more(); };
  card.append(link);
  const shut = document.createElement("button");
  shut.className = "secondary";
  shut.textContent = t("close");
  shut.onclick = close;
  card.append(shut);
  box.append(card);
  document.body.append(box);
}
