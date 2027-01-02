// Emkay – where Emkay listens and speaks, on "Where does Emkay hear, speak and
// think?" itself when it uses the house (#500).
//
// With Emkay's own OVOS the control panel's page draws these lists
// (py/emkay_privacy, privacy_page.py). With the house (the HiveMind brain)
// there is no panel here, so Emkay's own page draws the same lists: the
// places the brain offers (hivemind-brain.js speech_options) – the house,
// here on the device and the browser's own – each saying plainly what leaves
// the device, with the corner's icons. Choosing needs the settings' code
// (lock.js), as on the panel's page.
//
// The browser's place says what it is on this device (#158): the normal
// colour when the browser promises to keep it on the device (recognition
// with processLocally, a voice with localService), amber when not. Where the
// browser can download the language for recognition on the device, its row
// offers it.

import { ICONS } from "./privacy.js";

/** [icon, colour] for a place: on the device, in the house, or leaving it. */
const ICON = { device: ["device", "device"], servers: ["external", "external"], house: ["house", "house"] };
const ORDER = ["house", "device", "browser", "servers"];

/** An element with a class, and text (never HTML). */
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** The corner's icon (ovos-gui-web's own SVG, a constant) in its coloured square. */
function icon(name, colour) {
  const box = el("span", `speech-icon ${colour}`);
  box.append(document.createRange().createContextualFragment(ICONS[name]));
  return box;
}

/**
 * Draw both lists into `box`, as they are now.
 * @param {HTMLElement} box
 * @param {object} o
 * @param {(cmd: string, args?: object) => Promise<any>} o.call
 * @param {(key: string, vars?: object) => string} o.t
 * @param {{allow: () => Promise<boolean>, locked: boolean}} o.lock   the settings' code (lock.js)
 * @param {() => Promise<{stt: boolean, tts: boolean, stt_local: string, tts_local: boolean}>} o.browser
 *   what only the browser knows: it can hear / speak the language, and on the device
 * @param {() => Promise<boolean>} o.install   downloads the language for the browser's recognition
 */
export async function drawSpeechPlaces(box, { call, t, lock, browser, install }) {
  const again = () => drawSpeechPlaces(box, { call, t, lock, browser, install });
  const [options, can] = await Promise.all([call("speech_options").catch(() => null), browser().catch(() => ({}))]);
  const parts = [];
  for (const what of ["stt", "tts"]) {
    const opts = options?.[what];
    if (!opts) continue;
    const section = el("div", "speech-places");
    section.dataset.what = what;
    section.append(el("h3", "speech-places-title", t(`speech.${what}.title`)));
    const local = what === "stt" ? can.stt_local : can.tts_local;
    const onDevice = local === true || local === "available";
    for (const place of ORDER) {
      const module = opts.places?.[place];
      if (!module || (place === "browser" && !can[what])) continue;
      const now = module === opts.now;
      const b = el("button", "menu-item speech-place" + (now ? " current" : ""));
      const [pic, colour] = place === "browser" ? ["browser", onDevice ? "device" : "external"] : ICON[place];
      const words = el("span");
      words.append(el("b", "", t(place === "browser" ? `speech.browser.${what}` : `speech.${place}`)),
        el("small", "", t(place === "browser" && onDevice ? `speech.browser.${what}.local.hint`
          : place === "browser" && local === "downloading" ? "speech.browser.stt.installing"
            : `speech.${place}.${what}.hint`)));
      b.append(icon(pic, colour), words);
      if (now) b.setAttribute("aria-current", "true");
      b.onclick = async () => {
        if (now || !(await lock.allow())) return;
        await call("set_speech", { what, module });
        again();
      };
      section.append(b);
      // the language for recognition on the device can be downloaded (#158)
      if (place === "browser" && what === "stt" && local === "downloadable") {
        const get = el("button", "link small speech-install", t("speech.browser.stt.install"));
        get.onclick = async () => {
          get.disabled = true;
          get.textContent = t("speech.browser.stt.installing");
          await install();
          again();
        };
        section.append(get);
      }
    }
    parts.push(section);
  }
  if (parts.length && lock.locked) parts.push(el("p", "small lock-note", `🔒 ${t("lock.locked")}`));
  box.replaceChildren(...parts);
  box.hidden = !parts.length;
}
