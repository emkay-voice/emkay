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

import { place } from "./activity.js";

const EYES = (cx, cy, r = 7, gap = 13) => `<g fill="none" stroke-width="4" stroke-linecap="round">
  <circle cx="${cx - gap}" cy="${cy}" r="${r}" stroke="#555"/><path d="M${cx - gap - r} ${cy}a${r} ${r} 0 0 1 ${2 * r} 0" stroke="currentColor"/>
  <circle cx="${cx + gap}" cy="${cy}" r="${r}" stroke="#555"/><path d="M${cx + gap - r} ${cy}a${r} ${r} 0 0 1 ${2 * r} 0" stroke="currentColor"/></g>`;

/** The three icons, 64×64, in the menu icons' style (white lines, Emkay's eyes). */
export const ICONS = {
  device: `<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="14" y="6" width="36" height="52" rx="12"
    fill="none" stroke="currentColor" stroke-width="4.5"/>${EYES(32, 30, 5.5, 8)}
    <path d="M27 44q5 3.5 10 0" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>`,
  house: `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M8 30 L32 9 L56 30 V55 H8 Z" fill="none"
    stroke="currentColor" stroke-width="4.5" stroke-linejoin="round"/>${EYES(32, 38, 5.5, 9)}</svg>`,
  external: `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M18 50 H48 A12 12 0 0 0 48 26 A16 16 0 0 0 18 24
    A13 13 0 0 0 18 50 Z" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linejoin="round"/>${EYES(33, 38, 5, 8)}</svg>`,
  browser: `<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="6" y="10" width="52" height="44" rx="7"
    fill="none" stroke="currentColor" stroke-width="4.5"/><path d="M8 22 H56" stroke="currentColor" stroke-width="4"/>
    <g fill="currentColor"><circle cx="14" cy="16" r="2"/><circle cx="21" cy="16" r="2"/></g>${EYES(32, 38, 5, 8)}</svg>`,
};

const RANK = { device: 0, house: 1, external: 2 };
const BROWSER_STT = "ovos-stt-plugin-browser";
const BROWSER_TTS = "ovos-tts-plugin-browser";

/** The icon for a part: the browser's own, else where it is. */
export const iconOf = (part) => (String(part?.what || "").startsWith("browser") ? "browser" : whereOf(part));

/** The small shield on the icon while nothing leaves the device. */
const SHIELD = `<svg class="privacy-shield" viewBox="0 0 64 64" aria-hidden="true"><path d="M32 6 L54 13 V30
  Q54 49 32 58 Q10 49 10 30 V13 Z" fill="currentColor"/><path d="M22 32 l7 7 l13 -14" fill="none" stroke="#000"
  stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** A host name or URL → its host name ("" when there is none). */
function hostOf(s) {
  if (!s) return "";
  try { return new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`).hostname; } catch { return ""; }
}

/** A host on the house's own network: a name without dots, .local and the
 * like, or a private address. */
export function isHomeHost(host) {
  const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return false;
  if (!h.includes(".") && !h.includes(":")) return true;
  if (/\.(local|lan|home|home\.arpa|internal|localdomain)$/.test(h) || h === "localhost") return true;
  if (/^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) return true;
  return /^(::1|f[cd][0-9a-f]{2}:|fe80:)/.test(h);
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

/** Where a part is, in words (the chip, its menu and the x-ray, xray.js). */
export function partLabel(t, part) {
  switch (part?.what) {
    case "house": return t("privacy.house");
    case "ha": return t("privacy.ha");
    case "own": return t("privacy.own", { host: part.host });
    case "browser": return t("privacy.browser");
    case "browser-local": return t("privacy.browser.local");
    case "public": return t("privacy.public");
    case "server": return t("privacy.external", { host: part.host });
    default: return t("privacy.device");
  }
}

/** device | house | external, for a part. */
export function whereOf(part) {
  if (!part || part.what === "device" || part.what === "browser-local") return "device";
  return ["house", "own", "ha"].includes(part.what) ? "house" : "external";
}

/**
 * @param {object} o
 * @param {(key: string, vars?: object) => string} o.t
 * @param {(id: string) => HTMLElement} o.$
 * @param {() => void} o.openSettings   opens "Where does Emkay hear, speak and think?"
 * @param {(kind: "hear"|"voice"|"think") => void} o.openRow   opens where that is changed
 * @param {() => boolean} [o.isLocked]   the settings are locked (lock.js): a lock instead of ›
 * @param {(now: object) => void} [o.onRender]   how things stand, in words, after each change
 *   ({hear, voice, think, room, local_only}: the control panel's page, emkay_privacy)
 */
export function createPrivacy({ t, $, openSettings, openRow, isLocked = () => false, onRender = () => {} }) {
  const chip = $("privacy-chip");
  const rows = $("privacy-rows");
  let parts = { hear: { what: "device" }, voice: { what: "device" }, think: { what: "device" } };
  let route = null;              // the local OVOS' speech_route
  const fallback = {};           // stt/tts -> the fallback part in use meanwhile
  let active = null;             // "hear" | "voice" while listening or speaking
  let closeTimer = null;
  let roomListeners = [];        // audio transformers listening to the room (on this device)
  let localOnly = false;         // nothing leaves this device (ovos.local_only)
  let voiceNet = false;          // the browser's voice in use is on the net (#152)
  let hearLocal = false;         // the browser recognises on the device (processLocally, #158)
  let switched = null;           // "Local only" / "Online again", shown a moment after a switch

  const label = (part) => partLabel(t, part);

  /** The voice: the browser's own (ovos-tts-plugin-browser) is on the device or on the net, by the voice in use. */
  const voicePart = (p) => (p?.module === BROWSER_TTS ? { what: voiceNet ? "browser" : "browser-local" } : speechPart(p));
  /** Hearing: the browser's own recognition is on the device only with processLocally (#158). */
  const hearPart = (p) => (p?.module === BROWSER_STT ? { what: hearLocal ? "browser-local" : "browser" } : speechPart(p));

  /** What is in use now: the configured part, or its fallback meanwhile. */
  const now = (k) => (k === "hear" && fallback.stt) || (k === "voice" && fallback.tts) || parts[k];

  function render() {
    const all = ["hear", "voice", "think"].map(now);
    const shown = active ? now(active) : all.reduce((a, b) => (RANK[whereOf(b)] > RANK[whereOf(a)] ? b : a));
    const where = whereOf(shown);
    chip.innerHTML = `${ICONS[iconOf(shown)]}${localOnly ? SHIELD : ""}<span class="privacy-label"></span>`;
    chip.querySelector(".privacy-label").textContent = switched || label(shown);
    chip.className = `corner privacy-chip ${where}${active || switched ? " open" : ""}${localOnly ? " local" : ""}`;
    chip.setAttribute("aria-label", `${t("privacy.chip")}: ${label(shown)}${localOnly ? ` · ${t("local.title")}` : ""}`);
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
    chip.classList.toggle("room", roomListeners.length > 0);
    onRender({ hear: label(now("hear")), voice: label(now("voice")), think: label(now("think")),
      room: roomListeners.length > 0, local_only: localOnly });
  }

  chip.onclick = () => openSettings();

  return {
    /** From the brain's boot info: `privacy` (a house brain) or `speech_route` (the local OVOS). */
    boot(info) {
      if (info.privacy) parts = { ...parts, ...info.privacy };
      if (info.speech_route) this.route(info.speech_route);
      else render();
      chip.hidden = false;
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
    /** Local only on or off (ovos.local_only, answered by the PHAL plugin). */
    localOnly(on) {
      if (on === localOnly) return;
      localOnly = on;
      switched = t(on ? "local.title" : "local.off");
      render();
      setTimeout(() => { switched = null; render(); }, 3000);
    },
    get isLocalOnly() { return localOnly; },
    /** Opens where `kind` (hear, voice, think) is changed; `back` when it closes. */
    openRow: (kind, back) => openRow(kind, back),
    /** Where Emkay hears ("hear") or speaks ("voice") right now, as a part (the x-ray, xray.js). */
    part: (kind) => now(kind),
    /** Listening ("hear") or speaking ("voice") starts (true) or ends (false). */
    active(kind, on) {
      clearTimeout(closeTimer);
      if (on) { active = kind; render(); return; }
      if (active !== kind) return;
      // elsewhere: open a moment longer, so it can't be missed
      closeTimer = setTimeout(() => { active = null; render(); },
        whereOf(now(kind)) === "external" ? 2500 : 800);
    },
    render,
  };
}
