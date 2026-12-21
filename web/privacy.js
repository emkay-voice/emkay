// Emkay – the privacy chip: where Emkay hears, speaks and thinks, in the
// corner by ⚙, with an Emkay-style icon (its eyes in the place they are):
//
//   on this device   the eyes in a phone/capsule   (Emkay's default)
//   in your home     the eyes in a house           (an Emkay Home, Home
//                                                   Assistant, or a server
//                                                   of your own on the LAN)
//   elsewhere        the eyes in a cloud, amber    (a server on the
//                                                   internet)
//   the browser      the eyes in a browser window  (the browser's own
//                                                   recognition or voice:
//                                                   normal on the device,
//                                                   amber on the net, #158)
//
// The browser counts as on the device only when it promises it: a voice
// with localService, recognition with processLocally and the language
// installed. Anything else – and unknown – is outside the house.
//
// At rest it is only the icon, faint: the place everything goes to, the
// "furthest" of the three. While Emkay listens (after the wake word) or
// speaks it opens up with a word on where that goes; when that is
// elsewhere it is amber and stays a moment longer. The wake word itself is
// always on the device and gets no marker of its own.
//
// A tap opens "Where does Emkay hear, speak and think?" (#149): the same
// three lines, each opening where it is changed (where Emkay thinks, the
// control panel's voice pages), the "local only" switch and what was sent
// out. Local only (ovos.local_only, ovos-skill-guardian) is a small green
// shield on the icon, and "Local only" shows a moment when it is switched.
//
// Where things go comes from the brain: the local OVOS says which speech
// plugins it uses and their servers (py/emkay_mobile/privacy.py,
// `speech_route`), a house brain says it itself (`privacy` in its boot
// info). When the local speech falls back to its fallback plugin – a model
// on the device not downloaded yet – the chip shows that fallback until the
// model is ready (emkay.speech.interim, as the model status line does).

// The chip is ovos-gui-web's listening chip (ovos-gui-web#13), placed in the
// corner as any distribution places it (gui-web.js: the corners' spec). It
// sees listening and speaking on the bus itself; this says on the bus what
// only Emkay knows – where its speech plugins run, the browser's voice, the
// fallback models, local only and the room – as ovos.gui-web.where.

import { place } from "./activity.js";
import { LISTEN_ICONS as ICONS, iconOf, isHomeHost, partLabel, whereOf }
  from "./gui-web/ovos-gui-web.js";

export { ICONS, iconOf, isHomeHost, partLabel, whereOf };

const BROWSER_STT = "ovos-stt-plugin-browser";
const BROWSER_TTS = "ovos-tts-plugin-browser";

/** A host name or URL → its host name ("" when there is none). */
function hostOf(s) {
  if (!s) return "";
  try { return new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`).hostname; } catch { return ""; }
}

/**
 * One part ({what, host}) for a local speech plugin ({module, hosts}).
 * what: device | house | own | ha | browser | server | public
 */
export function speechPart(p) {
  if (!p?.module) return null;
  const kind = place(p.module);                     // activity.js: device, browser, server
  if (kind === "device") return { what: "device" };
  if (kind === "browser") return { what: "browser" };
  const hosts = (p.hosts || []).map(hostOf).filter(Boolean);
  if (!hosts.length) return { what: "public" };     // a server plugin on its own default (OVOS') servers
  // Emkay served from the house: its servers are the house
  const fromHouse = !/(^|\.)emkay\.ai$/.test(location.hostname) && hosts.every((h) => h === location.hostname);
  if (fromHouse) return { what: "house", host: hosts[0] };
  if (hosts.every(isHomeHost)) return { what: "own", host: hosts[0] };
  return { what: "server", host: hosts.find((h) => !isHomeHost(h)) };
}

/**
 * @param {object} o
 * @param {(key: string, vars?: object) => string} o.t
 * @param {(id: string) => HTMLElement} o.$
 * @param {(type: string, data: object) => void} o.tell   says something to the screen (the bus it hears)
 * @param {(kind: "hear"|"voice"|"think") => void} o.openRow   opens where that is changed
 * @param {() => boolean} [o.isLocked]   the settings are locked (lock.js): a lock instead of ›
 * @param {(now: object) => void} [o.onRender]   how things stand, in words, after each change
 *   ({hear, voice, think, room, local_only}: the control panel's page, emkay_privacy)
 */
export function createPrivacy({ t, $, tell, openRow, isLocked = () => false, onRender = () => {} }) {
  const rows = $("privacy-rows");
  let parts = { hear: { what: "device" }, voice: { what: "device" }, think: { what: "device" } };
  let route = null;              // the local OVOS' speech_route
  const fallback = {};           // stt/tts -> the fallback part in use meanwhile
  let roomListeners = [];        // audio transformers listening to the room (on this device)
  let voiceNet = false;          // the browser's voice in use is on the net (#152)
  let hearLocal = false;         // the browser recognises on the device (processLocally, #158)
  let localOnly = false;         // nothing leaves this device (ovos.local_only)

  const label = (part) => partLabel(t, part);

  /** The voice: the browser's own (ovos-tts-plugin-browser) is on the device or on the net, by the voice in use. */
  const voicePart = (p) => (p?.module === BROWSER_TTS ? { what: voiceNet ? "browser" : "browser-local" } : speechPart(p));
  /** Hearing: the browser's own recognition is on the device only with processLocally (#158). */
  const hearPart = (p) => (p?.module === BROWSER_STT ? { what: hearLocal ? "browser-local" : "browser" } : speechPart(p));

  /** What is in use now: the configured part, or its fallback meanwhile. */
  const now = (k) => (k === "hear" && fallback.stt) || (k === "voice" && fallback.tts) || parts[k];

  /** The three lines under "Where does Emkay hear, speak and think?", each opening where it is changed. */
  function drawRows() {
    rows.replaceChildren(...["hear", "voice", "think"].map((k) => {
      const p = now(k), row = document.createElement("button");
      row.className = `privacy-row ${whereOf(p)}`;
      row.innerHTML = `${ICONS[iconOf(p)]}<span><b></b><small></small></span><i class="chevron" aria-hidden="true">${isLocked() ? "🔒" : "›"}</i>`;
      row.querySelector("b").textContent = t(`privacy.${k}`);
      row.querySelector("small").textContent = label(p);
      row.onclick = () => openRow(k);
      return row;
    }), Object.assign(document.createElement("p"), { className: "small privacy-wake", textContent: t("privacy.wake") }),
    ...(roomListeners.length ? [Object.assign(document.createElement("p"), {
      className: "small privacy-room", textContent: t("privacy.room") })] : []));
  }

  /** Tells the screen how things stand now (its listening chip), and draws the lines and the panel's page again. */
  function render() {
    const now_ = { hear: now("hear"), voice: now("voice"), think: now("think") };
    tell("ovos.gui-web.where", { ...now_, room: roomListeners.length > 0, local_only: localOnly });
    drawRows();
    onRender({ hear: label(now_.hear), voice: label(now_.voice), think: label(now_.think),
      room: roomListeners.length > 0, local_only: localOnly });
  }

  return {
    /** From the brain's boot info: `privacy` (a house brain) or `speech_route` (the local OVOS). */
    boot(info) {
      if (info.privacy) parts = { ...parts, ...info.privacy };
      if (info.speech_route) this.route(info.speech_route);
      else render();
    },
    /** The local OVOS' speech settings, at boot and after a change in the panel. */
    route(r) {
      if (!r) return;
      route = r;
      delete fallback.stt; delete fallback.tts;
      parts = { ...parts, hear: hearPart(r.stt) || parts.hear, voice: voicePart(r.tts) || parts.voice };
      render();
    },
    /** The browser recognises the language on the device (true) or not (#158). */
    hearLocal(on) {
      if (on === hearLocal) return;
      hearLocal = on;
      if (route) parts = { ...parts, hear: hearPart(route.stt) || parts.hear };
      render();
    },
    /** The audio transformers listening to the room (listener.py), at boot and after a change. */
    room(names) {
      roomListeners = names || [];
      render();
    },
    /** emkay.speech.interim: a fallback plugin listens or speaks meanwhile. */
    interim({ what, using, module }) {
      if (!route || !module) return;
      // the fallback plugin, or the plugin from before a settings change
      const p = using === "fallback" ? route[`${what}_fallback`] : null;
      fallback[what] = speechPart(p?.module === module ? p : { module, hosts: [] });
      render();
    },
    /** A model on the device is ready: it takes over from the fallback. */
    ready(what) {
      if (!fallback[what]) return;
      delete fallback[what];
      render();
    },
    /** The browser's voice in use is on the net (true) or on the device (#152). */
    voiceElsewhere(on) {
      if (on === voiceNet) return;
      voiceNet = on;
      if (route) parts = { ...parts, voice: voicePart(route.tts) || parts.voice };
      render();
    },
    /** Local only on or off (ovos.local_only, answered by the PHAL plugin): the chip shows "Local only" a moment. */
    localOnly(on) {
      if (on === localOnly) return;
      localOnly = on;
      tell("ovos.local_only.changed", { enabled: on });
      render();
    },
    get isLocalOnly() { return localOnly; },
    /** Opens where `kind` (hear, voice, think) is changed; `back` when it closes. */
    openRow: (kind, back) => openRow(kind, back),
    /** Where Emkay hears ("hear") or speaks ("voice") right now, as a part (the x-ray, xray.js). */
    part: (kind) => now(kind),
    render,
  };
}
