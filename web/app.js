// Emkay – the page side: screen, microphone and speaker.
//
// OVOS itself runs in worker.js, behind the brain (brains/brain.js, #28),
// so another OVOS can later stand in for it. ovos-gui-web (emkay-voice/ovos-gui-web)
// draws the screen, in the page itself (gui-web.js); it talks to OVOS through
// window.emkayScreen below.
//
// URL options: ?kiosk  full screen + portrait lock on start (the installed
// app opens with it, see manifest.webmanifest).

import { t, apply, setLang, onLangChange, matchLang } from "./i18n.js";
import { onRequest as deviceRequest, startDevice, setPresenceHooks, presenceActive } from "./device.js";
import { createMediaPlayer } from "./media.js";
import { createLocalMedia } from "./localmedia.js";
import { createBrain, chosenBrain } from "./brains/brain.js";
import { hivemindSettings } from "./brains/hivemind-brain.js";
import { markStarted, raiseData, dataOf } from "./marks.js";
import { haLinkWanted, startHaDevice } from "./ha-device.js";
import { chooseBrain, addLocalRows, addHouseWay } from "./brains/choose.js";
import { createActivity } from "./activity.js";
import { Mirror, legacy } from "./vendor/ovos-bus-names.mjs";
import { createPrivacy } from "./privacy.js";
import { createXray } from "./xray.js";
import { createSound, micAudio } from "./sound.js";
import { createAttention } from "./attention.js";
import { createDocuments } from "./document.js";
import { createLock } from "./lock.js";
import { createTerminal } from "./terminal.js";
import * as readySetup from "./setup.js";
import * as wholeEmkay from "./whole.js";
import { drawSpeechPlaces } from "./speech-places.js";
import * as browserVoice from "./browser-voice.js";
import { capture, screen } from "./screenlog.js";
import { createPeers } from "./peers.js";
import { createConnections } from "./connections.js";
import { haSettings } from "./ha-link.js";
import { GUI_WEB_FACES, guiWebFace, guiWebSaversFull, guiWebSleep, guiWebSpeech, showGuiWeb, bootFace } from "./gui-web.js";
// the start screen shows Emkay's own face from the first second
bootFace();

// a kept build waits for its own service worker, and a device staying on
// another version is on its way there (kept.js, #216)
if (window.emkayHold) await window.emkayHold;

// the page's warnings and errors, and its workers' (brain.on("log")), kept
// for a log on the screen: ?log shows it (a tablet has no console at hand)
capture(screen.add, "page");

const $ = (id) => document.getElementById(id);
apply();                    // the phone's language until OVOS is up
$("boot-text").textContent = t("boot.loading");   // bootStatus' own line from here on
onLangChange(() => { apply(); bootStatus(lastStatus.key, undefined, lastStatus.vars); });
/**
 * The three corners (#149) are ovos-gui-web's, placed as any distribution
 * places them (corners, showScreen). Right: the listening chip opens "Where
 * does Emkay hear, speak and think?", each line opening where it is changed;
 * ⚙ is Emkay's settings. Left: What happened?. privacy.js says on the bus
 * what only Emkay knows about where things go.
 */
let privacyTold = "";
// what only the browser knows about speech in OVOS' language, told to the page with the rest (learnBrowserSpeech, #500)
let browserSpeech = { stt: false, tts: false, stt_local: "", tts_local: false };
const privacy = createPrivacy({ t, $, tell: (type, data) => toScreen(type, data),
  isLocked: () => { try { return lock.locked; } catch { return false; } },   // lock: made with the brain, below
  // how things stand, for the control panel's page (py/emkay_privacy): told when it changes
  onRender: (now) => {
    const state = { ...now, browser: browserSpeech };
    const said = JSON.stringify(state);
    try {
      if (said === privacyTold || brain.kind !== "local") return;   // brain and call: made below
      privacyTold = said;
      call("privacy_page", { state }).catch(() => { privacyTold = ""; });
    } catch { privacyTold = ""; }
  },
  /** Where `kind` is changed; `back` when Emkay's own chooser closes (the page, or the old card). */
  openRow: (kind, back = null) => {
    // where Emkay listens and speaks is chosen on the page itself (#500): the lists under these lines
    const list = kind === "think" ? null : $("speech-places").querySelector(`[data-what="${kind === "hear" ? "stt" : "tts"}"]`);
    if (brain.can.speech && list?.offsetParent) return list.scrollIntoView({ behavior: "smooth", block: "start" });
    if (kind !== "think" && brain.can.speech) return openWhere();
    // where it thinks: Emkay's own chooser
    screenView?.display?.closePage();
    chooseBrain(brain.kind, back ?? (() => openWhere()), () => lock.allow());
  } });
onLangChange(() => { privacy.render(); screenView?.corners?.render(); if (homeWanted) homeButton(); });
const params = new URLSearchParams(location.search);
let kiosk = params.has("kiosk");

/** A phone or a small tablet: it is the device, so it goes full screen on start. */
const phoneScreen = matchMedia("(max-width: 700px), (pointer: coarse) and (max-width: 1100px)");

// ------------------------------------------- one Emkay per browser
// The store's "Get" opens app.emkay.ai/?install=<package> in a new tab. If
// Emkay already runs in another tab of this browser, that one should get
// the skill: a second OVOS would boot on the same saved data. So a new tab
// with ?install first asks on a BroadcastChannel (this origin's tabs only)
// whether an Emkay is running; if one answers, the package goes to it, this
// tab says so and stops here, before its own OVOS starts.
const STORE_ORIGIN = "https://store.emkay.ai";
// where the store answers to (its "Get"): app.emkay.ai unless it is told of another, as an Emkay served by a device
const STORE_BACK = location.origin === "https://app.emkay.ai" ? "" : `&app=${encodeURIComponent(location.origin)}`;
const PACKAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
// ?install=github:owner/repo[@ref]: a skill straight from GitHub (below, #49)
const GITHUB_SPEC = /^github:([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})(?:@([A-Za-z0-9._\/-]{1,200}))?$/;
const installable = (p) => PACKAGE_NAME.test(p) || GITHUB_SPEC.test(p);
/** {owner, repo, ref} from github:owner/repo[@ref] or a github.com link, else null. */
function ghSpec(text) {
  const s = String(text || "").trim();
  const m = s.match(GITHUB_SPEC) ||
    s.replace(/^git\+/, "").match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:\/tree\/([A-Za-z0-9._\/-]{1,200}))?(?:@([A-Za-z0-9._\/-]{1,200}))?\/?$/);
  if (!m) return null;
  const [, owner, repo, a, b] = m;
  return { owner, repo, ref: a || b || "" };
}
/** The pip requirement for it, as ovos-core's installer gets it. */
const ghPip = ({ owner, repo, ref }) => `git+https://github.com/${owner}/${repo}${ref ? `@${ref}` : ""}`;
let pendingInstall = null;   // a package handed over before OVOS was up
if (params.get("install")) {
  const probe = new BroadcastChannel("emkay-tabs");
  const answered = await new Promise((resolve) => {
    probe.onmessage = ({ data }) => { if (data?.pong) resolve(true); };
    probe.postMessage({ ping: true });
    setTimeout(() => resolve(false), 800);
  });
  if (answered) {
    probe.postMessage({ install: params.get("install") });
    probe.close();
    $("boot-text").textContent = t("install.handed", { pkg: params.get("install") });
    $("boot-bar").parentElement.hidden = true;
    await new Promise(() => {});   // this tab stays a note; Emkay runs in the other one
  }
  probe.close();
}
// from here on this tab is the running Emkay: it answers the next tab's ping
// (the channel is made after the probe, so a tab never answers itself)
const tabs = new BroadcastChannel("emkay-tabs");
tabs.onmessage = ({ data }) => {
  if (data?.ping) tabs.postMessage({ pong: true });
  if (data?.install && installable(data.install)) receiveInstall(data.install);
};

// ----------------------------------------------------------------- brain
// Where Emkay thinks (brains/brain.js, #28). Only the local brain (OVOS in
// worker.js) exists so far; its worker starts loading right away, as before.
// Emkay Dev (?dev, web/dev.js): always the OVOS in this browser – the skill
// you are writing runs in it
const devMode = params.has("dev");
// … in the language the page driving it works in (?dev&lang=da-DK, #135):
// written into the user configuration of this dev Emkay, whose storage is its own
const devLang = devMode ? params.get("lang") : null;
// A ready-made setup, a profile (?setup=…, #setup=…; setup.js, #325): checked,
// asked about when it isn't one of emkay.ai's own, then run by the OVOS in
// this browser in its own storage. A setup that can't be used, or one the
// user says no to, leaves the address and Emkay starts as usual.
let theSetup = null;
try {
  const found = await readySetup.fromAddress();
  // a dev Emkay is driven by Emkay Code or Blocks with the project's own
  // profile (emkay-voice/code#35): it runs in the dev Emkay's storage for that
  // profile, never in yours, so it doesn't ask (and a kiosk is still refused)
  if (found && !found.trusted && !devMode && !readySetup.accepted(found.setup)) {
    if (await readySetup.confirm(found, t)) readySetup.accept(found.setup);
    else dropSetup();
  }
  if (found && (found.trusted || devMode || readySetup.accepted(found.setup))) theSetup = found.setup;
} catch (e) {
  console.warn("[emkay] setup", e);
  dropSetup();
  queueMicrotask(() => caption(t(String(e.message).startsWith("setup.") ? e.message : "setup.bad.read"), null, 12000));
}
// a profile that pins Emkay's version (#344): over to that version, with the
// profile, before anything starts. One that is gone says so; this one starts.
if (theSetup?.emkay) {
  const me = await fetch("build.json", { cache: "no-cache" }).then((r) => r.json()).catch(() => ({}));
  const to = await readySetup.pinnedAddress(theSetup.emkay, location, me).catch(() => null);
  if (to) {
    const there = await fetch(new URL("build.json", to), { cache: "no-cache" }).then((r) => r.ok, () => false);
    if (there) { location.replace(to); await new Promise(() => {}); }   // nothing more here
    queueMicrotask(() => caption(t("setup.emkay_gone", { version: theSetup.emkay }), null, 12000));
  }
}
function dropSetup() {
  const url = new URL(location);
  url.searchParams.delete("setup");
  const h = new URLSearchParams(url.hash.slice(1));
  h.delete("setup");
  url.hash = h.toString();
  history.replaceState(null, "", url);
}
// My whole Emkay from a file (whole.js, #332), handed over by the start before:
// "here" lays it in over this Emkay; "beside" runs it in its own storage, as a
// profile does, and the address becomes that profile's link
const restoring = await wholeEmkay.pending();
if (restoring?.mode === "beside") {
  theSetup = { id: restoring.id, name: restoring.id, persist: "once", _trusted: true, _source: "backup" };
  const link = { id: restoring.id, name: restoring.id, persist: "once" };
  readySetup.accept(readySetup.check(link));   // its own link never asks
  history.replaceState(null, "", readySetup.linkFor(link));
}
// a kiosk setup (#326) is full screen from the first tap, like ?kiosk
if (theSetup?.persist === "never") kiosk = true;
// Safe mode (?safe, from /boot/, #217): the OVOS in this browser without the
// skills you installed, on default settings, saving nothing (worker.js)
const safeMode = params.has("safe");
const brain = createBrain(devMode || safeMode || theSetup || restoring ? "local" : chosenBrain(params));
// Added to an Emkay Home as one that thinks for itself (the house page's QR
// code, "where should Emkay think?" -> here): #house=<the house's code>&name=…
// Emkay keeps its own brain and joins the house to borrow its home
// (ovos-PHAL-plugin-peers, #191). Read once, then out of the address.
const houseJoin = (() => {
  const h = new URLSearchParams(location.hash.slice(1));
  if (!h.get("house")) return null;
  history.replaceState(null, "", location.pathname + location.search);
  return { code: h.get("house"), name: h.get("name") || "" };
})();
// Joining My Emkay (the My devices page's QR code, scanned with the phone's
// camera): #join=<the group's code>. This Emkay joins its owner's other
// Emkays (ovos-PHAL-plugin-sync), then shows My devices to name it. Read
// once, then out of the address: the code never leaves this browser.
const myJoin = (() => {
  const h = new URLSearchParams(location.hash.slice(1));
  if (!h.get("join")) return null;
  history.replaceState(null, "", location.pathname + location.search);
  // "set it up like …" (#333): a name only – the setup itself is read from the group
  return { code: h.get("join"), profile: h.get("profile") || "" };
})();
const call = brain.call;   // worker.js commands (local brain)
// the control panel's code locks Emkay's own settings too (lock.js, #151)
const lock = createLock({ call, t, can: !!brain.can.panel });
brain.on("log", (d) => screen.add(d.line));
if (params.has("log")) screen.show();
// … or from the menu, also after the fact: the lines are kept from the start
$("menu-log").onclick = () => { $("emkay-dev").hidden = true; returnTo.delete("emkay-dev"); if (!screen.el) screen.show(); };

const guiSockets = new Set();
brain.on("status", (d) => bootStatus(d.key, d.progress, d.vars));
brain.on("gui", (d) => { for (const s of guiSockets) s.deliver(d.payload); });
brain.onMessage((raw) => {
  for (const f of coreListeners) f(raw);
});
brain.on("audio", (d) => d.payload.sound ? speaker.playSound(d.data) : speaker.enqueue(d.data, d.payload));
brain.on("phal", (d) => onPhal(JSON.parse(d.payload)));
// borrowing from my other devices and the house: the WebRTC connections for
// ovos-PHAL-plugin-peers in the worker (#191, web/peers.js)
if (brain.kind === "local") createPeers(brain);
brain.on("model", (d) => modelStatus.show(d.payload));   // whisper.js / piper.js downloads
brain.on("bus", oneName((d) => onBus(JSON.parse(d.payload), d.data)));
// the menus show what this brain has: the control panel, the skill store and
// the network log belong to the OVOS in this browser
$("menu-panel").hidden = !brain.can.panel;
// My Emkays and the house, at the top of ⚙ (connections.js)
const connections = createConnections({ brain, openPanel: (p) => openFromMenu("panel", () => openPanel(p)),
  say: (text) => caption(text, null, 9000), allow: () => lock.allow(), closeMenu: () => { $("menu").hidden = true; },
  localOnly: () => privacy.isLocalOnly });
// My Emkay and the house: only where there is a house to borrow from (connections.js hides each tile too)
if (brain.kind !== "local" && brain.kind !== "hivemind") $("menu-my").hidden = $("menu-house").hidden = true;
connections.render();
// … and as switches under "on this device" in "Where should Emkay think?"
if (brain.kind === "local") addLocalRows((box) => connections.switches(box));
// in the house already: "Emkay Home" there is one tap, not a form
if (brain.kind === "local") addHouseWay(() => connections.moveIn());
$("menu-store").hidden = !brain.can.store;
$("menu-network").hidden = !brain.can.netlog;
$("local-only").hidden = !brain.can.netlog;     // the PHAL plugin of the OVOS in this browser
$("storage-state").hidden = true;   // shown as a dot on Backup now (keepStorage)

let ovosReady;
const ready = new Promise((r) => (ovosReady = r));

let emitBubbles = null;    // speech bubbles come or go: to the page driving a dev Emkay
let emitHappened = null;   // a question is done: to the page driving a dev Emkay (afterQuestion)
if (devMode) {
  import("./dev.js").then(({ startDev }) => startDev({
    call, ready, lock, onHappened: (fn) => { emitHappened = fn; }, ask: (text) => askTyped(text),
    // Emkay Blocks and Emkay Code: the bus as it is, without the copies under
    // the other name; what happened under the old names, as this page has it
    onMessage: (fn) => brain.onMessage(withoutCopies(fn)), on: (k, fn) => brain.on(k, k === "activity" ? oneName(fn) : fn),
    bubbles: () => !!screenView?.bubbles, onBubbles: (fn) => { emitBubbles = fn; },
  }));
}

// ---------------------------------------------------------------- the screen
/**
 * The screen is ovos-gui-web (gui-web.js), drawn in this page. It talks to
 * OVOS through this: `core` gets every bus message (worker_main.core_open),
 * `gui` ovos-gui's GUI stream (gui.py).
 */
const coreListeners = new Set();
const guiListeners = new Map();   // listener -> its guiSockets entry
window.emkayScreen = {
  ready,
  call,
  /** A tap on the face, or on a page where nothing is to be pressed: listen; the whole screen is the talk button. */
  tap: () => mic.listen(),
  /** A swipe sideways over a page (#8): back – the page before, or the face. */
  back: () => brain.emit("mycroft.gui.screen.close", {}),
  subscribe(route, fn) {
    if (route === "core") return void coreListeners.add(fn);
    const entry = { deliver: fn };
    guiListeners.set(fn, entry);
    guiSockets.add(entry);
  },
  unsubscribe(route, fn) {
    coreListeners.delete(fn);
    guiSockets.delete(guiListeners.get(fn));
    guiListeners.delete(fn);
  },
};

/**
 * Put the screen on the page, under Emkay's own layer (boot, menu, mic).
 * Emkay Light (#210) draws the face in still frames, for a slow device.
 */
function showScreen() {
  showGuiWeb(window.emkayScreen, { light: bootInfo?.profile === "light", onFacePicker: () => $("menu-screen").click(),
    // the control panel's Screen page (ovos-gui-web's own) asks the screen on the bus; Emkay keeps the settings
    screen: {
      get: () => {
        const bed = guiWebSleep();
        return { face: guiWebFace(), faces: GUI_WEB_FACES.map(([value, label]) => ({ value, label })),
          speech: guiWebSpeech() !== "off", savers: guiWebSaversFull(), sleep: bed.on, sleep_from: bed.from, sleep_to: bed.to };
      },
      set: (changes) => onScreenSet(changes),
    },
    // the corners, as any distribution places them
    corners: corners(), t, lang: () => ovosLang })
    .then((g) => {
      screenView = g; g.mapOnline(!privacy.isLocalOnly); faceMenu(); privacy.render(); homeButton();
      g.onBubbles((on) => emitBubbles?.(on));
      emitBubbles?.(g.bubbles);
    })
    .catch((err) => console.error("[emkay] the screen (ovos-gui-web) could not start", err));
}

/**
 * Emkay's corners, said as any distribution says them (ovos-gui-web's corners' spec, #13): What happened? on the
 * left, the listening chip and ⚙ on the right – each opening Emkay's own page. The ids are the ones the probes and
 * the menus know.
 */
const corners = () => [
  { name: "activity", id: "happened", open: () => openActivity() },
  { name: "listen", id: "privacy-chip", open: () => openWhere() },
  { name: "settings", id: "menu-button", label: t("menu"), open: () => openSettingsMenu() },
];

/** The screen (gui-web.js) once it is up, else null. */
let screenView = null;

/**
 * The house's buttons one tap away, bottom left – a word can be misheard. Only while ovos-skill-home-panel says there
 * is a home with things to show (ovos.homepanel.available): Emkay in a house that lends it its home, not an Emkay on
 * its own. Kept until the screen is up, and drawn again in a new language.
 */
let homeWanted = false, homeCorner = null, homeShown = false;
function homeButton(on = homeWanted) {
  homeWanted = on;
  if (homeCorner) { homeCorner(); homeCorner = null; }
  if (!on || !screenView?.lib?.mountCorners) return;
  // while they are shown the same button takes them away again (ovos.homepanel.shown / hidden)
  homeCorner = screenView.lib.mountCorners(screenView.display, [{ name: "home", id: "home-buttons", slot: "bottom-left",
    icon: homeShown ? "✕" : "⌂", label: t(homeShown ? "home.buttons.close" : "home.buttons"),
    open: () => brain.emit(homeShown ? "ovos.homepanel.hide" : "ovos.homepanel.show", {}) }], { t, lang: ovosLang });
}

// ------------------------------------------------------------------ boot
let lastStatus = { key: "boot.loading" };

/** Show boot progress on the start screen; `key` is a text in i18n.js. */
function bootStatus(key, progress, vars) {
  lastStatus = { key, vars };
  $("boot-text").textContent = t(key, vars);
  bootBar.step(key, progress, vars);
}

/**
 * The start screen's bar shows the whole start, not one step at a time.
 *
 * Each step of the local brain's boot (worker.js, boot.py) has its own
 * stretch of the bar, as long as that step took the last time Emkay started
 * on this device (kept in localStorage; BOOT_GUESS the first time), so the
 * bar moves at an even pace and never goes back. A step that reports how far
 * it is (a download, skills loaded) fills its stretch by that; one that
 * can't (Python starting, the intent service) creeps towards its end at the
 * pace it took last time, slowing down near the end instead of stopping.
 * Other brains' steps (HiveMind, Home Assistant) set the bar as they say.
 */
const BOOT_STEPS = ["boot.loading", "boot.python", "boot.packages", "boot.ovos", "boot.intents",
  "boot.m2v", "boot.unpack", "boot.start", "boot.settings", "boot.findskills", "boot.engines",
  "boot.loadskills", "boot.services"];
/** First start on this device: about how long each step takes, in ms. */
const BOOT_GUESS = {
  "boot.loading": 800, "boot.python": 3000, "boot.packages": 6000, "boot.ovos": 4000,
  "boot.intents": 1500, "boot.m2v": 2000, "boot.unpack": 2500, "boot.start": 3000,
  "boot.settings": 5000, "boot.findskills": 7000, "boot.engines": 10000,
  "boot.loadskills": 18000, "boot.services": 3000,
};
const BOOT_TIMES = "emkay.bootTimes";   // localStorage: {step: ms} from the last start
const bootBar = (() => {
  let learned = {};
  try { learned = JSON.parse(localStorage.getItem(BOOT_TIMES)) || {}; } catch {}
  // ms per step as expected this time; a step that took no time last time
  // (its download was on the phone already) still gets a sliver
  const expect = Object.fromEntries(BOOT_STEPS.map((s) =>
    [s, Math.max(learned[s] ?? BOOT_GUESS[s], 150)]));
  const total = BOOT_STEPS.reduce((sum, s) => sum + expect[s], 0);
  const startOf = {};
  BOOT_STEPS.reduce((at, s) => { startOf[s] = at; return at + expect[s]; }, 0);
  // ms each step took this time; a step that did not come (its download was
  // on the phone already) took 0, so next time it gets only a sliver
  const took = Object.fromEntries(BOOT_STEPS.map((s) => [s, 0]));
  let current = "boot.loading", since = performance.now(), reported, next, shown = 0;
  let timer = null, done = false;

  const draw = (fraction) => {
    shown = Math.max(shown, Math.min(fraction, 1));   // never back
    $("boot-bar").style.width = `${(shown * 100).toFixed(1)}%`;
  };
  /** How far into the current step, 0..1: reported, else by the clock. */
  const within = () => {
    const x = (performance.now() - since) / expect[current];
    const creep = x < 0.9 ? x : 0.9 + 0.09 * (1 - Math.exp(-(x - 0.9) * 3));
    if (reported === undefined) return creep;
    // between two reports (one skill loading), creep towards the next one
    return Math.max(reported, Math.min(creep, next ?? reported));
  };
  const tick = () => draw((startOf[current] + expect[current] * within()) / total);
  const finish = () => {
    done = true;
    clearInterval(timer);
    draw(1);
    took[current] = (took[current] || 0) + performance.now() - since;
    try { localStorage.setItem(BOOT_TIMES, JSON.stringify(took)); } catch {}
  };
  timer = setInterval(tick, 100);

  return {
    step(key, progress, vars) {
      if (done) return;
      if (key === "boot.ready" || key === "boot.skills") return finish();
      if (!BOOT_STEPS.includes(key)) {   // another brain, or an error
        clearInterval(timer);
        if (progress !== undefined) draw(progress);
        return;
      }
      if (key !== current) {
        took[current] = (took[current] || 0) + performance.now() - since;
        since = performance.now();
        current = key;
        reported = next = undefined;
      }
      if (progress !== undefined) {
        reported = progress;
        next = vars?.n ? Math.min((vars.i + 1) / vars.n, 1) : undefined;
      }
      tick();
    },
  };
})();

let audioCtx = null;

/**
 * The first tap. Browsers only allow sound, the microphone and full screen
 * after the user did something, so all of it is switched on here.
 */
async function start() {
  $("start").hidden = true;
  $("first").hidden = true;
  // iOS: Web Audio follows the ringer switch unless the page says what its
  // sound is (Safari 17+ audioSession). Emkay plays speech and keeps the
  // microphone open for the wake word: "play-and-record", which iOS does
  // not silence.
  try { if (navigator.audioSession) navigator.audioSession.type = "play-and-record"; } catch {}
  audioCtx = new AudioContext();
  speaker.attach(audioCtx);
  await sound.attach({ audioCtx, player: media });   // the speaker chosen in ⚙ (#128)
  await audioCtx.resume();
  // iOS suspends ("interrupted") the context after a call, Siri, the lock
  // screen or another app's sound, and does not resume it by itself
  audioCtx.onstatechange = () => {
    if (audioCtx.state !== "running") audioCtx.resume().catch(() => {});
  };
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && audioCtx.state !== "running") audioCtx.resume().catch(() => {});
  });
  // a phone is the device itself: full screen from the first tap (browsers
  // allow it only after one; the installed app opens full screen anyway) –
  // not a dev Emkay, which is a small panel in Emkay Blocks or Emkay Code,
  // nor an Emkay in someone else's page
  if (kiosk || (phoneScreen.matches && !devMode && window === window.top)) enterKiosk();
  keepAwake();
  // a kiosk (#326) listens when the microphone is tapped – no wake word heard in a public room
  if (!bootInfo?.setup?.tap_to_talk) wake.start(bootInfo?.wake_word).catch((e) => { wake.state = `error: ${e.message || e}`; });
  else wake.state = "off: tap to talk (kiosk)";
  readiness.watch();
  if (bootInfo?.confirm_listening && bootInfo.start_listening_sound) {
    call("sound_bytes", { uri: bootInfo.start_listening_sound })
      .then((bytes) => audioCtx.decodeAudioData(bytes.buffer))
      .then((buf) => { mic.startSound = buf; })
      .catch((e) => console.warn("[emkay] start listening sound", e));
  }
  $("boot").hidden = true;
  for (const id of ["mic", "keyboard"]) $(id).hidden = false;
  // the x-ray: shown where the brain has one, and a skill that asks for it (AI Teacher, Guardian) knows this screen
  // will show it (ovos-xray)
  $("activity-xray").hidden = !brain.can.xray;
  if (brain.can.xray) brain.emit("ovos.xray.screen", { id: "emkay", on: true }).catch(() => {});
  started = true;
  // installing as an app is offered once, a little after the face is up
  setTimeout(offerInstall, 20000);
  // a browser that can't run Emkay's own ears and voice (no JSPI) is told so
  // now, not the first time someone speaks to an Emkay that can't hear
  for (const what of bootInfo?.speech_blocked || []) speechWait.show({ what, reason: "browser" });
  installFromStore();
  if (pendingInstall) { installFromStore(pendingInstall); pendingInstall = null; }
  setupStarted();
}

/**
 * A ready-made setup (#325) once the face is up: its name for a moment, the
 * terminal beside Emkay when it asks for it (its scripts are named there,
 * emkay-voice/terminal#63), and a kiosk (#326) starting over after a while
 * with nobody there – never in the middle of listening, speaking or music.
 */
function setupStarted() {
  const s = bootInfo?.setup;
  if (!s?.id) return;
  console.log(`[emkay] setup started: ${JSON.stringify(s)}`);
  if (s.name) caption(t("setup.running", { name: s.name }), null, 6000);
  if (s.terminal && brain.can.install) terminal.start().catch?.((e) => console.warn("[emkay] setup terminal", e));
  if (s.persist === "never") {
    const reset = readySetup.idleReset(s.idle_reset || 180, {
      busy: () => mic.busy || speaker.playing,
      restart: () => { caption(t("setup.kiosk.reset"), null, 3000); setTimeout(() => location.reload(), 1500); },
    });
    brain.on("bus", oneName((d) => { try { if (JSON.parse(d.payload)?.type === "recognizer_loop:utterance") reset.touch(); } catch {} }));
  }
}

/** Ask OVOS over the bus and wait for `${type}.response` (or null after `ms`). */
function busAsk(type, data = {}, ms = 20000) {
  return new Promise((resolve) => {
    const answered = (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (m.type !== `${type}.response`) return;
      brain.offMessage(answered);
      clearTimeout(timer);
      resolve(m.data || {});
    };
    const timer = setTimeout(() => { brain.offMessage(answered); resolve(null); }, ms);
    brain.onMessage(answered);
    brain.emit(type, data);
  });
}

/**
 * My Emkay (#333): every Emkay in a group publishes its own setup – language,
 * Light or full, skills; never a code – under the values "emkay.devices", so
 * my.emkay.ai can offer "set the new one up like this one". At every start.
 */
async function publishMySetup() {
  const status = await busAsk("ovos.sync.status", {}, 15000);
  if (!status?.joined || !status.device) return;
  const profile = await call("share_setup").catch(() => null);
  if (!profile) return;
  profile.name = status.name || "";
  brain.emit("ovos.sync.set", { ns: "emkay.devices", key: status.device, value: { name: status.name, profile } });
}

/**
 * Joined My Emkay with "&profile=" (#333): read the setup – another of my
 * Emkays' (device:<id>, from the group) or one of emkay.ai's (emkay:<id>) –
 * lay it into this Emkay, and start again set up.
 */
async function setUpLike(ref) {
  let setup = null;
  try {
    const [kind, id] = [ref.split(":")[0], ref.slice(ref.indexOf(":") + 1)];
    if (kind === "emkay" && readySetup.NAME.test(id)) {
      const text = await readySetup.ours(id);
      if (text) setup = readySetup.check(JSON.parse(text), true);
    } else if ((kind === "device" || kind === "saved") && id) {
      // one of my Emkays as it is now ("emkay.devices"), or a profile kept in
      // My Emkay ("emkay.profiles", #333). The group was just read when
      // joining; ask a few times, in case it is still on its way
      const ns = kind === "saved" ? "emkay.profiles" : "emkay.devices";
      for (let i = 0; i < 4 && !setup; i++) {
        const got = await busAsk("ovos.sync.get", { ns, key: id });
        setup = got?.value?.profile ? readySetup.check(got.value.profile, false) : null;
        if (!setup) { brain.emit("ovos.sync.now", {}); await new Promise((r) => setTimeout(r, 4000)); }
      }
    }
  } catch (e) { console.warn("[emkay] set up like", ref, e); }
  if (!setup) {
    caption(t("my.like_missing"), null, 12000);
    openPanel("sync");
    return;
  }
  // its persist is "once" here, and a kiosk from the group never: this is the person's own Emkay
  setup.persist = "once";
  caption(t("my.setting_up", { name: setup.name || "" }), null, 60000);
  const out = await call("apply_setup_here", { setup }).catch((e) => ({ ok: false, error: String(e) }));
  console.log(`[emkay] set up like ${ref}: ${JSON.stringify(out)}`);
  if (!out?.ok) { caption(t("my.like_missing"), null, 12000); return; }
  setTimeout(() => location.reload(), 1500);
}

/** "Share my setup" (#325): this Emkay as a link – language, profile and skills, never a code. */
async function shareSetup() {
  const setup = await call("share_setup");
  const link = readySetup.linkFor(setup);
  try { await navigator.clipboard.writeText(link); caption(t("setup.share.copied"), null, 6000); }
  catch { prompt(t("setup.share.title"), link); }
}

const WELCOMED = "emkay-welcomed";

/**
 * The first time Emkay starts in this browser: start on the defaults (the
 * big button: Emkay always works without setup), or set up. Setting up
 * asks first where Emkay should think; on this device it goes on to the
 * control panel's own guide (/setup), with the steps Emkay chose for it
 * (boot.py, DISTRIBUTION); the house or Home Assistant start Emkay again
 * there. Either choice is remembered; the guide stays in the control panel.
 */
function offerSetup() {
  let first = false;
  try { first = !localStorage.getItem(WELCOMED); } catch {}
  if (devMode) first = false;   // a dev Emkay starts on the defaults, every time
  if (theSetup) first = false;  // a ready-made setup is the setup (#325)
  const remember = () => { try { localStorage.setItem(WELCOMED, "1"); } catch {} };
  $("start").onclick = () => { remember(); start(); };
  if (!first || brain.kind !== "local") return;   // elsewhere the brain was chosen already
  $("start").dataset.i18n = "start.defaults";
  apply();
  $("first").hidden = false;
  $("first-setup").hidden = false;
  $("first-setup").onclick = () => {
    remember();
    // "here on this device" (or closing) goes on to the guide
    chooseBrain(brain.kind, async () => {
      await start();
      // the guide on the screen like the rest of the settings (#373); in the panel's frame where it can't be
      if (brain.can.panel && !(await panelOnScreen.guide().catch(() => false))) openPanel("setup");
    });
  };
}

/** Full screen and portrait, like a device on the shelf. */
function enterKiosk() {
  document.documentElement.requestFullscreen?.().catch(() => {});
  screen.orientation?.lock?.("portrait").catch(() => {});
}

/** Keep the screen on while the page is visible (Screen Wake Lock API);
 * on by default, "let the screen sleep" (ovos-skill-kiosk) turns it off. */
let wakeLockOn = true;
let wakeSentinel = null;
async function keepAwake() {
  const take = async () => {
    if (!wakeLockOn || document.visibilityState !== "visible") return;
    try { wakeSentinel = await navigator.wakeLock?.request("screen"); } catch {}
  };
  if (!keepAwake.watching) {
    keepAwake.watching = true;
    document.addEventListener("visibilitychange", take);
  }
  await take();
}
function letSleep() {
  wakeLockOn = false;
  wakeSentinel?.release?.().catch(() => {});
  wakeSentinel = null;
}

/**
 * The screen dozes when the camera sees nobody for a while, or the room is
 * dark (presence.js, an opt-in sensor of the browser PHAL plugin): a dark
 * layer over everything, and the screen lock let go, so the device may turn
 * its screen off by itself. Emkay still hears the wake word. A face, a tap,
 * or Emkay listening or speaking wakes it. Someone who comes and looks
 * straight at Emkay gets the face, listening - no wake word needed.
 */
const doze = {
  on: false,
  sleep() {
    if (this.on) return;
    this.on = true;
    $("doze").hidden = false;
    requestAnimationFrame(() => $("doze").classList.add("on"));
    wakeSentinel?.release?.().catch(() => {});
    wakeSentinel = null;
  },
  wake() {
    if (!this.on) return;
    this.on = false;
    $("doze").classList.remove("on");
    setTimeout(() => { if (!this.on) $("doze").hidden = true; }, 600);
    if (wakeLockOn) keepAwake();
  },
};
setPresenceHooks({
  // never while Emkay listens, thinks or speaks: that counts as activity
  sleep: () => (mic.busy || speaker.playing ? presenceActive() : doze.sleep()),
  wake: () => doze.wake(),
  // looked at: listen, unless Emkay is busy (listening, speaking, muted) or not started
  look: () => { if (started && wake.active()) mic.listen({ quiet: true }); },
});
// any tap counts as someone there (the screen's taps come through mic.listen)
addEventListener("pointerdown", () => presenceActive(), true);

/**
 * Ask the browser to keep this site's storage (settings, downloads) even
 * when the phone runs low on space. Browsers grant it to installed apps
 * and to sites used often; the answer is shown in the menu.
 */
async function keepStorage() {
  try {
    const kept = (await navigator.storage?.persisted?.()) || (await navigator.storage?.persist?.());
    $("storage-state").dataset.i18n = kept ? "storage.kept" : "storage.loose";
    // the browser may clear Emkay: a dot on Backup instead of a line under the menu
    $("menu-backup").classList.toggle("nudge", !kept);
    $("menu-backup").title = kept ? "" : t("storage.loose");
    apply();
  } catch {
    $("storage-state").textContent = "";
  }
}

/** The house's control panel, when this Emkay is a satellite of an Emkay Home
 * served from the house (shown in the same place as the local panel). */
let housePanel = null;
/** The house's control-panel API and this Emkay's key for it, when this Emkay is a satellite of an Emkay Home
 * that has one (emkay-home#93): ⚙ then draws the house's pages on this screen. */
let houseApi = null;

// ------------------------------------------- a start that closed the page
/**
 * A browser closes a tab that takes more memory than it allows; on a small
 * device that happened while the ears (the STT model) opened, and the page
 * started over and closed again. A mark is left in localStorage from the
 * start until the ears are ready, and taken away when the page is left
 * (reload, another page, closed); one still there at the next start means
 * the last start ended with the page closed by the browser. boot.py then
 * uses the light STT model, and the page says so (info.light_after_crash).
 *
 * The mark says which build it was, so /boot/ can show that build crashed
 * on this device, and a start that got the ears open marks its build as
 * started fine (web/marks.js, #217).
 */
const release = fetch("build.json", { cache: "no-cache" }).then((r) => r.json()).catch(() => ({}));
const opening = {
  KEY: "emkay.opening",
  /** Whether the last start ended without the page being left. */
  crashed: (() => { try { return !!localStorage.getItem("emkay.opening"); } catch { return false; } })(),
  start() {
    if (devMode) return;   // a dev Emkay may share this storage with the Emkay you use (from the house)
    if (safeMode) return;  // safe mode changes nothing stored
    if (this.crashed) {
      let left = null;
      try { left = JSON.parse(localStorage.getItem(this.KEY)); } catch {}
      markStarted(left?.build, "crashed");   // a mark from before #217 is only a time: no build
    }
    const at = Date.now();
    try { localStorage.setItem(this.KEY, JSON.stringify({ at })); } catch {}
    release.then((b) => {
      try {
        if (b.build && JSON.parse(localStorage.getItem(this.KEY))?.at === at) {
          localStorage.setItem(this.KEY, JSON.stringify({ at, build: String(b.build) }));
        }
      } catch {}
    });
    addEventListener("pagehide", () => this.done());
  },
  done() { try { localStorage.removeItem(this.KEY); } catch {} },
  /** The start went fine: the ears opened (or there were none to open). */
  ok() {
    if (!devMode && !safeMode && !this.marked) {
      this.marked = true;
      release.then((b) => markStarted(b.build, "ok"));
    }
    this.done();
  },
  /** OVOS is up: whatever this build stores is now on the device. */
  ran() {
    if (!devMode && !safeMode) release.then((b) => raiseData(dataOf(b)));
  },
};
opening.start();

/**
 * What the worker needs to choose Emkay Light or the full Emkay at the first
 * start (py/emkay_mobile/profile.py, #210); the memory it reads itself.
 * A phone or tablet: Safari and Firefox don't tell the memory, so for them
 * this decides (an iPad says it is a Mac, but has a touch screen). The
 * voices on the device: Emkay Light speaks with one of them. ?profile=light
 * or ?profile=full in the address chooses (tests, or to try the other).
 */
async function deviceInfo() {
  const ua = navigator.userAgent || "";
  const mobile = navigator.userAgentData?.mobile ||
    /android|iphone|ipad|ipod|mobi/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  const localVoices = await Promise.race([browserVoice.localLangs().catch(() => []),
    new Promise((r) => setTimeout(() => r([]), 1500))]);
  const profile = new URLSearchParams(location.search).get("profile");
  return { mobile: !!mobile, localVoices, profile: ["light", "full"].includes(profile) ? profile : "" };
}

(async () => {
  try {
    keepStorage();
    const info = await call("boot", { userConfig: devLang ? { lang: devLang } : null, crashed: opening.crashed, dev: devMode,
      safe: safeMode, device: await deviceInfo(), setup: theSetup, restore: restoring?.raw || null });
    // no ears on the device to wait for (a server, another brain): nothing can close the page there
    opening.ran();
    if (!/whisper-browser/.test(info.stt_module || "")) opening.ok();
    console.log("[emkay] OVOS up", info);
    if (info.setup?.id) console.log(`[emkay] setup: ${info.setup.id} persist=${info.setup.persist}`);
    if (info.restored) {
      console.log(`[emkay] restored: ${info.restored}`);
      caption(t(info.restored > 0 ? "whole.restored" : "whole.refused", { n: info.restored }), null, 12000);
    }
    setLang(info.lang);   // from here on Emkay's texts follow OVOS' language
    if (info.conf_broken) caption(t("conf.broken", { name: info.conf_broken }), null, 15000);   // #307
    if (info.light_after_crash) caption(t(info.light_after_crash === "profile" ? "light.profile_after_crash" : "light.after_crash"), null, 9000);
    // Emkay Light (#210): the first start says so, under its text
    $("first-light").hidden = info.profile !== "light";
    bootInfo = info;
    listenMode = info.listen_mode || "wakeword";
    ovosLang = info.lang || ovosLang;
    sttModule = info.stt_module;
    privacy.boot(info);
    xray.route(info.speech_route);
    privacy.room(info.room_listeners || []);
    browserVoiceWhere();
    browserSTTWhere();
    if (brain.kind === "local") localMedia.start().catch((e) => console.warn("[emkay] local media", e));
    ovosReady();
    showScreen();
    if (brain.kind === "local") bootStatus("boot.skills", 1, { n: info.skills.length });
    // a satellite of an Emkay Home: ⚙ → Control panel is the house's control panel,
    // shown the same way as the local OVOS' own – over the face, with × –
    // when Emkay comes from the house itself (the house lets only its own
    // Emkay frame it); from elsewhere (app.emkay.ai) in a window of its own
    if (!brain.can.panel && info.house_panel_api?.base && info.house_panel_api.key) {
      houseApi = { ...info.house_panel_api, panel: info.house_panel };
      $("menu-store").hidden = false;   // the store's skills go into the house (installFromStore)
    }
    if (!brain.can.panel && info.house_panel) {
      $("menu-panel").hidden = false;
      housePanel = new URL(info.house_panel).hostname === location.hostname ? info.house_panel : null;
      // without the house's API (an older Emkay Home): its panel in a window of its own
      if (!housePanel && !houseApi) $("menu-panel").onclick = () => { $("menu").hidden = true; window.open(info.house_panel, "_blank", "noopener"); };
    }
    offerSetup();
    if (houseJoin && brain.kind === "local") {
      // say so when peers has answered: joined, or why not
      const answered = (raw) => {
        let m;
        try { m = JSON.parse(raw); } catch { return; }
        if (m.type !== "ovos.peers.house.join.response") return;
        brain.offMessage(answered);
        if (m.data?.error) {
          console.warn("[emkay] joining the house:", m.data.error, m.data.detail || "");
          caption(t("house.join_failed"), null, 12000);
        } else caption(t("house.joined"), null, 9000);
      };
      brain.onMessage(answered);
      brain.emit("ovos.peers.house.join", houseJoin);
    }
    if (myJoin && brain.kind === "local") {
      const answered = (raw) => {
        let m;
        try { m = JSON.parse(raw); } catch { return; }
        if (m.type !== "ovos.sync.join.response") return;
        brain.offMessage(answered);
        if (m.data?.error) {
          console.warn("[emkay] joining My Emkay:", m.data.error, m.data.detail || "");
          caption(t("my.join_failed"), null, 12000);
        } else if (myJoin.profile) {
          setUpLike(myJoin.profile);   // then it starts again, set up
        } else {
          caption(t("my.joined"), null, 9000);
          openPanel("sync");   // where this Emkay gets its name
        }
      };
      brain.onMessage(answered);
      brain.emit("ovos.sync.join", myJoin);
    }
    if (brain.kind === "local" && !theSetup) publishMySetup();
    startDevice(call);   // the phone's sensors and connectivity, for PHAL
    // Emkay with its own OVOS, connected to Home Assistant (ha-device.js)
    if (brain.kind === "local" && haLinkWanted()) {
      startHaDevice(brain, { lang: info.lang, version: info.version,
                             onStatus: (key, vars) => console.log(`[emkay] ${t(key, vars)}`) });
    }
    $("start").hidden = false;
  } catch (e) {
    bootStatus("boot.error", undefined, { msg: e.message });
    console.error(e);
  }
})();

// ------------------------------------------------------------ microphone
/**
 * Tap-to-talk. The whole screen is the button, like tapping a Mark II.
 * A simple energy VAD ends the recording; the STT plugin runs in the worker.
 */
const mic = {
  busy: false,
  muted: false,   // the listener was muted (mycroft.mic.mute), e.g. from the panel
  /** Follow the listener's mute state; a muted mic shows as such. */
  setMuted(muted) {
    this.muted = muted;
    $("mic").classList.toggle("muted", muted);
  },
  /**
   * `quiet`: started by a look (presence.js), or listening on in the hybrid
   * or continuous mode (listenOn) – no listening sound, and hearing nothing
   * then says nothing. `wait`: seconds to wait for someone to start
   * speaking; without it the listener's recording_timeout_with_silence.
   */
  async listen({ quiet = false, wait = 0 } = {}) {
    if (this.busy || this.muted || !audioCtx) return;
    presenceActive();
    this.busy = true;
    let failed = false;
    $("mic").className = "mic listening";
    caption(t("mic.listening"), 0);
    // OVOS' confirm-listening sound, before the recording (so it is not in it).
    // Not when the browser's own recognition listens on Android: Android
    // beeps itself when it starts listening, and a page can't turn that off -
    // two sounds, and only the second one means "speak now"
    const browserBeeps = sttModule === BROWSER_STT && SpeechRecognitionAPI && /android/i.test(navigator.userAgent);
    if (!quiet && !browserBeeps && bootInfo?.confirm_listening && this.startSound) await speaker.playSound(this.startSound);
    call("record_begin");
    try {
      if (sttModule === BROWSER_STT && SpeechRecognitionAPI) {
        // the browser's recognition wants the microphone to itself: an open
        // stream of ours makes it fail ("audio-capture") on some devices
        releaseMic();
        // the browser's recognition gives up after a few seconds of silence:
        // while listening on (`wait`), start it again until someone speaks
        const until = Date.now() + wait * 1000;
        let text = await browserSTT();
        while (!text && wait && Date.now() < until && !this.muted && listening()) text = await browserSTT();
        wake.attach().catch(() => {});
        $("mic").className = "mic thinking";
        if (!text) quiet ? ($("caption").hidden = true) : caption(t("mic.nothing"), null, 4000);
        else {
          if (!readiness.tooEarly()) caption(`“${text}”`, null, 6000);
          const before = speaker.spoken, handled = utterancesHandled, asked = Date.now();
          const asleep = listenMode === "sleeping";
          requestLang = null;   // answered
          if (await call("heard_text", { text })) { if (!asleep) afterQuestion(text, before, handled, asked); }
          else if (asleep) $("caption").hidden = true;
        }
        return;
      }
      const l = bootInfo?.listener || {};
      const pcm = await record({
        level: (v) => caption(t("mic.listening"), v),
        silenceMs: (l.silence_end ?? 0.7) * 1000,
        maxSeconds: (l.recording_timeout ?? 10) + wait,
        noSpeechMs: (wait || (l.recording_timeout_with_silence ?? 3)) * 1000,
      });
      $("mic").className = "mic thinking";
      if (!pcm) {
        if (quiet) $("caption").hidden = true;
        else caption(t("mic.nothing"), null, 4000);
      } else {
        if (!readiness.tooEarly()) caption(t("mic.thinking"));
        const before = speaker.spoken, handled = utterancesHandled, asked = Date.now();
        const asleep = listenMode === "sleeping";
        const text = await call("heard", { pcm: pcm.buffer, rate: 16000 }, [pcm.buffer]);
        if (asleep) {   // only a wake-up word was listened for; it is no question
          if (text) caption(`“${text}”`, null, 4000);
          else $("caption").hidden = true;
        } else {
          // nothing heard because the device's ears aren't there yet (speechWait): say that
          caption(text ? `“${text}”` : t(speechWait.has("stt") ? "wait.stt.short" : "mic.unclear"),
            null, text ? 6000 : 4000);
          if (text) afterQuestion(text, before, handled, asked);
        }
      }
    } catch (e) {
      console.warn("[emkay] mic", e);
      caption(t("mic.error", { msg: e.message || String(e) }), null, 6000);
      failed = true;
    } finally {
      $("mic").className = this.muted ? "mic muted" : "mic";
      this.busy = false;
      if (!failed) listenOn();
    }
  },
};

/**
 * ovos-dinkum-listener's listening modes (py/emkay_mobile/listener.py): in
 * "continuous" it listens again after every question, without the wake word;
 * in "hybrid" it does so while the wake word – or a skill becoming active,
 * a skill in a conversation (intent.service.skills.activated) – was heard
 * within the last 10 s. Then the wake word is needed again. In "sleeping"
 * (ovos-skill-naptime) the wake word or a tap listens as always, but what it
 * hears only wakes Emkay up, and only when it is a wake-up word
 * (listener.heard_asleep); typed sentences go to OVOS as always.
 */
let listenMode = "wakeword";
let lastWake = 0;
const HYBRID_SECONDS = 10;

function listening() {
  return listenMode === "continuous" ||
    (listenMode === "hybrid" && Date.now() - lastWake < HYBRID_SECONDS * 1000);
}

async function listenOn() {
  if (listenMode !== "continuous" && listenMode !== "hybrid") return;
  // first what Emkay says in answer (dinkum doesn't listen while it speaks)
  while (speaker.playing) await new Promise((r) => setTimeout(r, 250));
  await new Promise((r) => setTimeout(r, 250));
  if (mic.busy || mic.muted || document.visibilityState !== "visible" || !listening()) return;
  const left = listenMode === "continuous" ? 30 : HYBRID_SECONDS - (Date.now() - lastWake) / 1000;
  if (left > 0.5) mic.listen({ quiet: true, wait: left });
}

/**
 * The listener's recording mode (recognizer_loop:state.set "recording", as in
 * ovos-dinkum-listener): a skill wants the microphone's sound itself, not
 * words - ovos-skill-jamband, a hummed melody. Recorded like an utterance,
 * but longer, with longer pauses allowed, and never through the browser's
 * speech recognition; the worker writes it to the listener's recordings
 * folder and says recognizer_loop:record_end. recognizer_loop:record_stop
 * ends it early.
 */
const recording = {
  stop: false,
  async start(name) {
    if (mic.busy || mic.muted || !audioCtx) {
      call("recorded", { pcm: new ArrayBuffer(0), rate: 16000, name });   // nothing, but the skill hears it ended
      return;
    }
    mic.busy = true;
    this.stop = false;
    $("mic").className = "mic listening";
    caption("♪ " + t("mic.listening"), 0);
    call("record_begin");
    let pcm = null;
    try {
      pcm = await record({ level: (v) => caption("♪ " + t("mic.listening"), v), silenceMs: 1600,
                           maxSeconds: 15, noSpeechMs: 6000, stop: () => this.stop });
    } catch (e) {
      console.warn("[emkay] recording", e);
    } finally {
      $("mic").className = mic.muted ? "mic muted" : "mic";
      $("caption").hidden = true;
      mic.busy = false;
    }
    const buf = pcm ? pcm.buffer : new ArrayBuffer(0);
    await call("recorded", { pcm: buf, rate: 16000, name }, [buf]);
  },
};

let stream = null;
let captionTimer = null;
let utterancesHandled = 0;   // ovos.utterance.handled seen (unanswered() waits for one)

/**
 * A question was handled and nothing was said: a skill or fallback that
 * failed quietly, often because its service cannot be reached from a
 * browser (issue #6). Instead of silence: OVOS' error sound (sounds.error,
 * as the listener plays it) and a line under the face. `before` is
 * speaker.spoken when the question went in. The question is done when
 * OVOS says so (ovos.utterance.handled; the worker may hand the question
 * over and return before that, JSPI #20), and speech may follow by a moment,
 * so it waits for both. True when nothing was said.
 */
async function unanswered(before, handledBefore = utterancesHandled - 1) {
  for (let i = 0; i < 1200 && utterancesHandled <= handledBefore; i++) {
    await new Promise((r) => setTimeout(r, 100));   // at most 2 minutes
  }
  await new Promise((r) => setTimeout(r, 1500));
  if (speaker.spoken !== before || speaker.playing) return false;
  // answered, but as text: the voice isn't on the device yet (speechWait)
  if (speechWait.shownAt && Date.now() - speechWait.shownAt < 30000) return false;
  caption(t("noanswer"), null, 6000);
  if (!mic.errorSound && bootInfo?.error_sound) {
    try {
      mic.errorSound = await audioCtx.decodeAudioData((await call("sound_bytes", { uri: bootInfo.error_sound })).buffer);
    } catch { mic.errorSound = null; }
  }
  if (mic.errorSound) speaker.playSound(mic.errorSound);
  return true;
}

/**
 * A question is done: a page driving a dev Emkay gets what was heard and how
 * it went (dev.js). The top left corner reads it from the bus itself.
 * The local OVOS says how it went (activity.js); any other brain: answered
 * or not, by whether something was said.
 */
async function afterQuestion(text, before, handled, asked) {
  const silent = await unanswered(before, handled);
  const s = brain.can.activity ? activity.since(asked - 1000) : {};
  const outcome = s.outcome || (silent ? "unmatched" : "answered");
  emitHappened?.({ text: s.text || text, outcome, by: s.by || null, by_text: activity.byLine(s.by),
    seconds: s.seconds ?? null });
}

// ------------------------------------------------------- not ready yet (#505)
/**
 * Emkay is not ready the moment its face is up. OVOS in the worker still
 * learns its sentences (padatious trains, m2v loads its model), the voice
 * and the ears may still be on their way, and a busy worker answers nothing
 * meanwhile. Until all of that is done the face is sleepy and a line under
 * the corners says what it waits for – "Fetching the voice … 40 %",
 * "Learning the sentences…", or "Waking up…" when the worker is busy with
 * something that has no name. A question asked meanwhile gets "I'm not
 * quite ready yet" at once, and is answered when Emkay is.
 *
 * What the worker still waits for comes from settle.py ("readiness": {waiting,
 * ready}); the downloads from modelStatus; a busy worker from pinging it.
 * All of it is drawn here in the page, so it shows also while the worker is
 * too busy to say anything. Once ready it does not come back: a later
 * download (a new language) is modelStatus' own note again.
 */
const readiness = {
  done: brain.kind !== "local",   // another brain says itself whether it answers
  watching: false,
  worker: { waiting: [], ready: false },
  models: new Map(),   // "tts" | "stt" | "ww" -> progress 0..1, or null, while loading
  slow: false,         // the last ping took longer than SLOW_PING
  since: 0,
  SLOW_PING: 700,
  /** Give up on a worker that never says it is ready (the downloads are still waited for). */
  LONGEST: 300e3,
  /** What it waits for now, first the one a user notices most: [text key, progress or null]. */
  current() {
    for (const what of ["tts", "stt", "ww"]) if (this.models.has(what)) return [`model.loading.${what}`, this.models.get(what)];
    // a voice or ears OVOS opens in the worker itself (phoonnx, onnx-asr: settle.wait_for("voice"))
    if (this.worker.waiting.includes("voice")) return ["model.loading.tts", null];
    if (this.worker.waiting.includes("ears")) return ["model.loading.stt", null];
    if (this.worker.waiting.includes("sentences")) return ["ready.sentences", null];
    return ["ready.waking", null];
  },
  /** From settle.py, over the worker. */
  fromWorker(payload) {
    this.worker = payload;
    this.check();
  },
  /** From modelStatus: a download (or a read from the device) is going on, or over. */
  model(what, state, progress) {
    if (this.done) return;
    if (state === "loading" || state === "reading") this.models.set(what, progress);
    else this.models.delete(what);
    this.check();
  },
  ready() {
    const workerDone = this.worker.ready || performance.now() - this.since > this.LONGEST;
    return workerDone && !this.models.size && !this.slow;
  },
  check() {
    if (this.done) return;
    if (this.watching && this.ready()) return this.finish();
    this.draw();
  },
  draw() {
    if (this.done || !this.watching) return;
    const [key, progress] = this.current();
    const pct = progress === null || progress === undefined ? "" : `${Math.round(progress * 100)} %`;
    $("waking-text").textContent = t(key, { name: "", pct });
    $("waking-bar").hidden = progress === null || progress === undefined;
    if (!$("waking-bar").hidden) $("waking-bar").firstChild.style.width = `${Math.round(progress * 100)}%`;
    $("waking").hidden = false;
  },
  /** The face: sleepy, held a little longer than until the next time it is said. */
  sleepy() {
    if (this.done || speaker.playing || mic.busy) return;
    const raw = JSON.stringify({ type: "ovos.face.expression", data: { name: "sleepy", seconds: 5 } });
    for (const f of coreListeners) f(raw);
  },
  finish() {
    this.done = true;
    this.watching = false;
    $("waking").hidden = true;
    if ($("caption-text").textContent === t("ready.notyet")) $("caption").hidden = true;
    const raw = JSON.stringify({ type: "ovos.face.expression", data: { name: "rest" } });
    if (!speaker.playing && !mic.busy) for (const f of coreListeners) f(raw);
  },
  /**
   * The first tap: show it until ready, and ping the worker every second –
   * an answer that takes longer than SLOW_PING means it is busy.
   */
  async watch() {
    if (this.done || this.watching) return;
    this.watching = true;
    this.since = performance.now();
    this.check();   // ready already (the start screen was left open a while): nothing to show
    if (this.done) return;
    this.sleepy();
    const face = setInterval(() => this.sleepy(), 4000);
    while (!this.done) {
      const slow = setTimeout(() => { this.slow = true; this.draw(); }, this.SLOW_PING);
      const t0 = performance.now();
      await call("python", { code: "1" }).catch(() => {});
      clearTimeout(slow);
      this.slow = performance.now() - t0 >= this.SLOW_PING;
      this.check();
      if (!this.done) await new Promise((r) => setTimeout(r, 1000));
    }
    clearInterval(face);
  },
  /** A question before Emkay is ready: say so now, instead of nothing. True when it was too early. */
  tooEarly() {
    if (this.done) return false;
    caption(t("ready.notyet"), null, 8000);
    return true;
  },
  /** For the probes. */
  state() {
    return { done: this.done, waiting: this.worker.waiting, worker_ready: this.worker.ready,
      models: Object.fromEntries(this.models), slow: this.slow, showing: $("waking").hidden ? "" : $("waking-text").textContent };
  },
};
brain.on("readiness", (d) => readiness.fromWorker(JSON.parse(d.payload)));

// ovos-stt-plugin-browser: the browser's own speech recognition, chosen as
// OVOS' STT plugin (stt.module). Kept up to date from boot and config changes.
const BROWSER_STT = "ovos-stt-plugin-browser";
const SpeechRecognitionAPI = self.SpeechRecognition || self.webkitSpeechRecognition;
let sttModule = null;
let ovosLang = "en-US";
let sttLocal = false;   // the browser recognises ovosLang on the device (#158)

/**
 * Can the browser recognise the language on the device (processLocally)?
 * "available", "downloadable", "downloading", "unavailable" – or null where
 * the browser can't say (Safari, Firefox, older Chrome): then it is the
 * browser's service, outside the house. Chrome 138–141 had it as
 * availableOnDevice(lang).
 */
async function sttLocalStatus(lang = ovosLang) {
  const API = SpeechRecognitionAPI;
  try {
    if (API?.available) return await API.available({ langs: [lang], processLocally: true });
    if (API?.availableOnDevice) return await API.availableOnDevice(lang);
  } catch (e) { console.warn("[emkay] speech recognition on the device", e); }
  return null;
}

/** Download the language for recognition on the device; true when it is there. */
async function sttLocalInstall(lang = ovosLang) {
  const API = SpeechRecognitionAPI;
  try {
    if (API?.install) await API.install({ langs: [lang], processLocally: true });
    else if (API?.installOnDevice) await API.installOnDevice(lang);
    else return false;
  } catch (e) { console.warn("[emkay] speech recognition install", e); }
  await browserSTTWhere();
  return sttLocal;
}

/** Where the browser's recognition is, for the listening icon. */
async function browserSTTWhere() {
  sttLocal = (await sttLocalStatus()) === "available";
  privacy.hearLocal(sttLocal);
  learnBrowserSpeech();
}

/** Can the browser hear and speak OVOS' language, and on the device? For the privacy page's places (#500). */
async function learnBrowserSpeech() {
  const stt = !!SpeechRecognitionAPI;
  const tts = await browserVoice.canSpeak(ovosLang).catch(() => false);
  const sttLocalNow = stt ? String((await sttLocalStatus()) || "") : "";
  const ttsLocal = tts && !(await browserVoice.voiceOnNet(ovosLang, { localOnly: privacy.isLocalOnly }).catch(() => true));
  browserSpeech = { stt, tts, stt_local: sttLocalNow, tts_local: ttsLocal };
  privacy.render();
  return browserSpeech;
}

/**
 * One utterance with the browser's recognition, in OVOS' language (or the
 * one a skill asked the answer in, listenLang). The
 * words show in the caption as they come; resolves with the final text
 * ("" when nothing was said). Times out after 12 s like a recording.
 */
function browserSTT() {
  return new Promise((resolve) => {
    const r = new SpeechRecognitionAPI();
    r.lang = listenLang();
    // on the device where the browser can (#158): the sound stays here
    if (sttLocal) { if ("processLocally" in r) r.processLocally = true; else r.mode = "ondevice-only"; }
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = 1;
    let final = "", done = false;
    const finish = () => { if (!done) { done = true; clearTimeout(timer); resolve(final.trim()); } };
    const timer = setTimeout(() => { try { r.stop(); } catch {} }, 12000);
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) final += e.results[i][0].transcript;
        else interim += e.results[i][0].transcript;
      }
      caption(final + interim || t("mic.listening"), 0.3);
    };
    r.onerror = (e) => {
      if (e.error !== "no-speech" && e.error !== "aborted") caption(t("mic.error", { msg: e.error }), null, 6000);
    };
    r.onend = finish;
    try { r.start(); } catch (e) { caption(t("mic.error", { msg: e.message }), null, 6000); finish(); }
  });
}

/** Let the microphone go (the browser's own recognition needs it); the
 * next micStream() opens it again. */
function releaseMic() {
  wake.detach();
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
}

/**
 * The microphone, opened once (the first tap) and kept. Echo cancellation
 * stays on, so Emkay does not hear itself; the browser's noise suppression
 * and automatic gain are off: they distort speech (the gain clips it) and
 * the wake word model is trained on plain audio, as STT servers expect it.
 */
async function micStream() {
  stream ??= await navigator.mediaDevices.getUserMedia({
    audio: await micAudio({ channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: false }),
  });
  return stream;
}

/**
 * The wake word: OVOS' `listener.wake_word` ("hey_mycroft" by default),
 * heard by openWakeWord in its own worker (wakeword.js). The microphone
 * stays open while Emkay is on screen; what it hears is passed on in 80 ms
 * chunks of 16 kHz audio, except while Emkay records, speaks or is muted.
 * Hearing it does what ovos-dinkum-listener does: tell OVOS
 * (recognizer_loop:wakeword) and listen for the question.
 *
 * The same audio goes to OVOS' audio transformers (py/emkay_mobile/listener.py,
 * dinkum's feed_audio), only while one wants it (bootInfo.room_listeners), in
 * 0.32 s pieces; when the worker is still busy with the last piece, the next
 * is dropped rather than queued, as dinkum's transformers drop what they can't keep up with.
 */
const wake = {
  worker: null,
  state: "off",   // for diagnostics: off (and why), loading, listening, error: ...
  chunks: 0,      // 80 ms chunks passed on, and the best score seen (diagnostics)
  best: 0,
  /**
   * The engine for OVOS' wake word, from its own settings (hotwords.<name>),
   * as ovos-dinkum-listener picks the plugin: Precise for
   * ovos-ww-plugin-precise-onnx (OVOS' default for "hey mycroft") when the
   * site has its model; openWakeWord for ovos-ww-plugin-openwakeword, or
   * when the site has an openWakeWord model of that name and no Precise one.
   */
  engine(name) {
    const hw = bootInfo?.hotword || {};
    const precise = (bootInfo?.precise_models || {})[hw.model];
    if (hw.module === "ovos-ww-plugin-precise-onnx" && precise) {
      return { engine: "precise", model: precise, sensitivity: hw.sensitivity ?? 0.5,
        trigger_level: hw.trigger_level ?? 3 };
    }
    if ((bootInfo?.wake_words || []).includes(name)) {
      return { engine: "oww", model: `${name}_v0.1.onnx`, threshold: hw.threshold ?? 0.5 };
    }
    return null;
  },
  async start(name) {
    if (!name) { this.state = "off: no listener.wake_word"; return; }
    const engine = this.engine(name);
    if (!engine) { this.state = `off: no model for ${name}`; return; }
    this.state = "loading";
    this.engineName = engine.engine;
    this.worker = new Worker("wakeword.js", { type: "module" });
    this.worker.onmessage = ({ data }) => {
      if (data.error) { this.state = `error: ${data.error}`; console.warn("[emkay] wake word:", data.error); }
      if (data.ready) { this.state = "listening"; $("mic").classList.add("wake"); }
      if (data.score) this.best = Math.max(this.best, data.score);
      if (data.detected && this.active()) this.heard(name);
    };
    this.worker.postMessage({ cmd: "start", ...engine });
    // to 16 kHz Int16 by averaging (as toPcm16), 1280 samples at a time
    const ratio = audioCtx.sampleRate / 16000;
    const chunk = new Int16Array(1280);
    let fill = 0, acc = 0, n = 0, due = ratio;
    const proc = audioCtx.createScriptProcessor(4096, 1, 1);
    // The engine keeps the last ~1.3 s it heard. After a pause (recording,
    // speaking, muted, hidden) that is the wake word itself or the end of
    // the answer, which scored with the first new audio would wake Emkay
    // again by itself: so it starts afresh each time listening resumes.
    let listening = false;
    proc.onaudioprocess = (e) => {
      if (!this.active()) { fill = 0; listening = false; return; }
      if (!listening) { this.worker.postMessage({ cmd: "reset" }); listening = true; }
      const x = e.inputBuffer.getChannelData(0);
      for (let i = 0; i < x.length; i++) {
        acc += x[i]; n++;
        if (n >= due) {
          const v = Math.max(-1, Math.min(1, acc / n));
          chunk[fill++] = v < 0 ? v * 0x8000 : v * 0x7fff;
          acc = 0; due += ratio - n; n = 0;
          if (fill === chunk.length) {
            this.worker.postMessage({ cmd: "audio", pcm: chunk.slice() });
            this.chunks++;
            fill = 0;
            if (bootInfo?.room_listeners?.length) room.add(chunk);
          }
        }
      }
    };
    proc.connect(audioCtx.destination);   // a ScriptProcessor runs only when connected; it outputs silence
    this.proc = proc;
    await this.attach();
  },
  /** Stop listening for the wake word and let its engine go. */
  stop() {
    this.detach();
    this.proc?.disconnect();
    this.proc = null;
    this.worker?.terminate();
    this.worker = null;
    this.state = "off";
    $("mic").classList.remove("wake");
  },
  /**
   * A new wake word from the settings (worker_main settings_changed): the
   * same as at boot, without a restart. The status line shows it loading.
   */
  async restart(name, hotword) {
    if (bootInfo) { bootInfo.wake_word = name; bootInfo.hotword = hotword || {}; }
    this.stop();
    if (!audioCtx) return;            // before the first tap: start() picks it up
    const label = String(name || "").replace(/_/g, " ");
    modelStatus.show({ what: "ww", name: label, progress: null, state: "loading" });
    await this.start(name);
    const ready = await new Promise((done) => {
      const t0 = Date.now();
      const poll = setInterval(() => {
        const s = this.state;
        if (s === "listening" || s.startsWith("error") || s.startsWith("off") || Date.now() - t0 > 30000) {
          clearInterval(poll);
          done(s === "listening");
        }
      }, 200);
    });
    modelStatus.show({ what: "ww", name: label, progress: 1, state: ready ? "ready" : "error" });
  },
  /** Feed the microphone in (again, after the browser's recognition had it). */
  async attach() {
    if (!this.proc || this.source) return;
    this.source = audioCtx.createMediaStreamSource(await micStream());
    this.source.connect(this.proc);
  },
  detach() {
    this.source?.disconnect();
    this.source = null;
  },
  /** Listening for the wake word now? Not while recording, speaking, muted or hidden. */
  active() {
    return !mic.busy && !mic.muted && !speaker.playing && document.visibilityState === "visible";
  },
  heard(name) {
    lastWake = Date.now();     // hybrid listening: 10 s without the wake word from here
    call("wakeword", { name });
    mic.listen();
  },
};

/** Room audio for the audio transformers: 4 wake word chunks at a time (0.32 s). */
const room = {
  buf: new Int16Array(1280 * 4),
  fill: 0,
  busy: false,
  sent: 0,      // pieces sent, and dropped while the worker was busy (diagnostics)
  dropped: 0,
  add(chunk) {
    this.buf.set(chunk, this.fill);
    this.fill += chunk.length;
    if (this.fill < this.buf.length) return;
    this.fill = 0;
    if (this.busy) { this.dropped++; return; }   // behind: drop this piece
    this.busy = true;
    this.sent++;
    const pcm = new Uint8Array(this.buf.buffer.slice(0));
    Promise.resolve(call("room_audio", { pcm: pcm.buffer }, [pcm.buffer]))
      .catch((e) => console.warn("[emkay] room audio", e))
      .finally(() => { this.busy = false; });
  },
};

/**
 * The line under the face: what the microphone is doing and what it heard,
 * so a question that gets no answer shows where it stopped.
 * @param {string} text
 * @param {number|null} level  0..1 for the level bar while listening
 * @param {number} hideAfter   ms until the line goes, 0 = stays
 */
function caption(text, level = null, hideAfter = 0) {
  const el = $("caption");
  el.hidden = false;
  $("caption-text").textContent = text;
  $("caption-level").hidden = level === null;
  if (level !== null) $("caption-level").firstChild.style.width = `${Math.round(Math.min(1, level) * 100)}%`;
  clearTimeout(captionTimer);
  if (hideAfter) captionTimer = setTimeout(() => (el.hidden = true), hideAfter);
}

/**
 * Record one utterance from the microphone.
 * Starts at once; stops after `silenceMs` of quiet once speech was heard,
 * after `noSpeechMs` with no speech at all, or after `maxSeconds`.
 * @returns {Promise<Uint8Array|null>} 16 kHz mono 16-bit PCM, or null if
 *   nothing was said
 */
async function record({ maxSeconds = 10, silenceMs = 700, noSpeechMs = 3000, level, stop } = {}) {
  const source = audioCtx.createMediaStreamSource(await micStream());
  const proc = audioCtx.createScriptProcessor(4096, 1, 1);
  const chunks = [];
  // Speech is what stands out from the room. The room is measured in the
  // first 300 ms by its *quietest* blocks, so speaking right away does not
  // raise the bar; phones turn the level down (noise suppression, gain
  // control), so the bar itself is low.
  let spoke = false, lastLoud = performance.now(), floor = Infinity;
  const t0 = performance.now();
  await new Promise((done) => {
    proc.onaudioprocess = (e) => {
      const x = e.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(x));
      let sum = 0;
      for (let i = 0; i < x.length; i++) sum += x[i] * x[i];
      const rms = Math.sqrt(sum / x.length);
      const now = performance.now();
      if (now - t0 < 300) floor = Math.min(floor, rms);           // room noise
      const bar = Math.max(0.006, Math.min(0.03, (floor === Infinity ? 0 : floor) * 3));
      if (now - t0 >= 150 && rms > bar) { spoke = true; lastLoud = now; }
      level?.(Math.sqrt(rms / 0.1));                                 // for the eye only
      if ((spoke && now - lastLoud > silenceMs) || (!spoke && now - t0 > noSpeechMs) || now - t0 > maxSeconds * 1000
          || stop?.()) done();
    };
    source.connect(proc);
    proc.connect(audioCtx.destination);
  });
  proc.disconnect();
  source.disconnect();
  if (!spoke) return null;
  return toPcm16(chunks, audioCtx.sampleRate, 16000);
}

/** Float32 chunks at `from` Hz -> one 16-bit PCM buffer at `to` Hz. */
function toPcm16(chunks, from, to) {
  const n = chunks.reduce((a, c) => a + c.length, 0);
  const all = new Float32Array(n);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  const ratio = from / to, out = new Int16Array(Math.floor(n / ratio));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * ratio), b = Math.min(n, Math.floor((i + 1) * ratio));
    let s = 0;
    for (let j = a; j < b; j++) s += all[j];
    const v = Math.max(-1, Math.min(1, s / Math.max(1, b - a)));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return new Uint8Array(out.buffer);
}


// --------------------------------------------------------------- speaker
/**
 * Plays the WAVs the TTS plugin makes, one after another, and tells OVOS
 * when each starts and ends (that is what moves the face's mouth).
 *
 * Everything goes through one gain node: the "mixer" of the browser PHAL
 * plugin (ovos-phal-plugin-browser), which answers OVOS' mycroft.volume.*
 * messages and sends the level here.
 */
const speaker = {
  queue: [],
  playing: false,
  level: { volume: 0.75, muted: false },
  gain: null,
  /** Create the output gain once the AudioContext exists. */
  attach(ctx) {
    this.gain = ctx.createGain();
    this.gain.connect(ctx.destination);
    this.setVolume(this.level);
  },
  /** Apply {volume: 0..1, muted} from the PHAL plugin. */
  setVolume(level) {
    this.level = level;
    if (this.gain) this.gain.gain.value = level.muted ? 0 : level.volume;
  },
  spoken: 0,   // answers queued so far (unanswered() compares)
  enqueue(wav, meta) { this.spoken++; this.queue.push({ wav, meta }); if (!this.playing) this.next(); },
  /**
   * A sound (ovos-audio's play_sound): played at once, over speech, through
   * the same volume. Resolves when it has finished.
   */
  async playSound(data) {
    if (!audioCtx) return;
    try {
      const buf = data instanceof AudioBuffer ? data : await audioCtx.decodeAudioData(data);
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      src.connect(this.gain || audioCtx.destination);
      await new Promise((ok) => { src.onended = ok; src.start(); });
    } catch (e) {
      console.warn("[emkay] sound", e);
    }
  },
  /**
   * A sentence for the browser's own voice (ovos-tts-plugin-browser, #152):
   * the browser speaks it, and OVOS hears when it starts and ends, as for a
   * WAV. No voice for the language: the sentence shows as text instead.
   */
  async speakInPage(item) {
    const { ident, utterance, lang, in_page: settings, visemes } = item.meta;
    const local = privacy.isLocalOnly;
    privacy.voiceElsewhere(await browserVoice.voiceOnNet(lang, { ...settings, localOnly: local }));
    const said = await browserVoice.speak(utterance, {
      lang, settings, localOnly: local, volume: this.level.muted ? 0 : this.level.volume,
      onStart: () => call("playback_started", { ident, visemes }),
    }).catch((e) => { console.warn("[emkay] browser voice", e); return false; });
    if (!said) caption(`“${utterance}”`, null, Math.max(6000, utterance.length * 90));
    call("playback_ended", { ident });
    this.next();
  },
  async next() {
    const item = this.queue.shift();
    if (!item) { this.playing = false; return; }
    if (!audioCtx) {
      // nothing may sound before the first tap (browser rule): skip it, but
      // tell OVOS it is done, so its speech state does not hang
      call("playback_ended", { ident: item.meta.ident });
      return this.next();
    }
    this.playing = true;
    presenceActive();   // Emkay speaks: the screen wakes
    if (item.meta.in_page) return this.speakInPage(item);
    try {
      const buf = await audioCtx.decodeAudioData(item.wav);
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      src.connect(this.gain || audioCtx.destination);
      src.onended = () => { call("playback_ended", { ident: item.meta.ident }); this.next(); };
      src.start();
      call("playback_started", { ident: item.meta.ident, visemes: item.meta.visemes });
    } catch (e) {
      console.warn("[emkay] playback", e);
      call("playback_ended", { ident: item.meta.ident });
      this.next();
    }
  },
};

// ------------------------------------------------------------ midi synth
/**
 * ovos-phal-plugin-midi's sound. In a browser its synth (in the worker)
 * sends what it plays as ovos.midi.pcm: {seq, sample_rate, at (wall-clock
 * seconds of the first sample), pcm (base64 s16le mono)}. Each piece is
 * played at its time, through the speaker's volume, so the music is
 * seamless and on the beat the skill asked for. A piece that comes too late
 * is played at once, after the one before it.
 */
const midiOut = {
  until: 0,   // audioCtx time the last piece ends
  play({ sample_rate: rate, at, pcm }) {
    if (!audioCtx || !pcm) return;
    const bytes = Uint8Array.from(atob(pcm), (c) => c.charCodeAt(0));
    const ints = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
    const buf = audioCtx.createBuffer(1, ints.length, rate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ints.length; i++) ch[i] = ints[i] / 32768;
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.connect(speaker.gain || audioCtx.destination);
    let when = audioCtx.currentTime + (at - Date.now() / 1000);
    if (Math.abs(when - this.until) < 0.03) when = this.until;      // back to back: no gap, no click
    when = Math.max(when, audioCtx.currentTime + 0.01);
    src.start(when);
    this.until = when + buf.duration;
  },
};

// ------------------------------------------------------- model downloads
/**
 * The status line at the top while a speech model or wake word is fetched
 * after a settings change, and what speaks or listens meanwhile.
 *
 * show({what, name, progress, state}): what is "stt", "tts" or "ww"; state
 * "loading" (progress 0..1, or null when unknown), "ready" or "error".
 * Downloads come from whisper.js and piper.js (worker kind "model"), the
 * wake word from wake.restart(). A model that loads from the cache in under
 * 0.6 s never shows: only a real wait does.
 * interim({what, using, module}) comes from speech.py (emkay.speech.interim):
 * "previous" (the plugin from before the change) or "fallback" (`module`).
 */
const modelStatus = {
  shown: new Set(),       // what:name keys on screen
  pending: new Map(),     // what:name -> timer before showing
  hideTimer: null,
  show({ what, name, progress, state, detail = "" }) {
    const key = `${what}:${name}`;
    // until Emkay is ready the readiness line says what is on its way (#505)
    readiness.model(what, state, progress);
    if ((state === "loading" || state === "reading") && !readiness.done) return;
    if (state === "loading" || state === "reading") {
      if (!this.shown.has(key)) {
        if (progress !== null && !this.pending.has(key)) {
          this.pending.set(key, setTimeout(() => {
            this.pending.delete(key);
            this.shown.add(key);
            this.render(what, name, this.last?.[key] ?? progress, state);
          }, 600));
        } else if (progress === null) {
          this.shown.add(key);
        }
        this.last = { ...this.last, [key]: progress };
        if (!this.shown.has(key)) return;
      }
      return this.render(what, name, progress, state);
    }
    clearTimeout(this.pending.get(key));
    this.pending.delete(key);
    if (state === "ready") {   // the new one takes over now
      $("model-status-interim").hidden = true;
      privacy.ready(what);
      speechWait.ready(what);
      if (what === "stt") opening.ok();   // the ears opened: this start did not end there
    }
    if (state === "error") speechWait.fail(what, detail);
    if (state === "error" && what === "stt") opening.done();   // it failed, the page did not close
    if (!this.shown.has(key) && state === "ready") return;   // came from the cache: nothing to say
    this.shown.delete(key);
    this.render(what, name, 1, state, detail);
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      if (!this.shown.size) $("model-status").hidden = true;
      $("model-status-interim").hidden = true;
    }, state === "error" ? (detail ? 20000 : 6000) : 3000);   // why it failed takes reading
  },
  render(what, name, progress, state, detail = "") {
    clearTimeout(this.hideTimer);
    const pct = progress === null || progress === undefined ? "" : `${Math.round(progress * 100)} %`;
    $("model-status-text").textContent = t(`model.${state}.${what}`, { name, pct }) + (detail ? `: ${detail}` : "");
    $("model-bar").hidden = !(state === "loading" || state === "reading") || progress === null;
    if (progress !== null) $("model-bar").firstChild.style.width = `${Math.round(progress * 100)}%`;
    $("model-status").hidden = false;
  },
  interim({ what, using, module }) {
    const kind = using === "previous" ? "previous" : /server/.test(module || "") ? "server" : "fallback";
    $("model-status-interim").textContent = t(`model.interim.${kind}.${what}`, { module: module || "" });
    $("model-status-interim").hidden = false;
    if ($("model-status").hidden) {           // nothing downloading on screen: show it briefly
      $("model-status-text").textContent = "";
      $("model-bar").hidden = true;
      $("model-status").hidden = false;
      clearTimeout(this.hideTimer);
      this.hideTimer = setTimeout(() => { if (!this.shown.size) $("model-status").hidden = true; }, 5000);
    }
  },
};

// ------------------------------------------- the device's speech not ready
/**
 * Emkay's speech runs on the device, and no server stands in by itself
 * (defaults v15). Until its models are there – the first start, a new
 * language, a failed download – speech.py says so (emkay.speech.waiting)
 * instead of sending anything out: the ears (stt) or the voice (tts). This
 * note says it in words, opens the keyboard when Emkay can't hear yet,
 * shows an answer it couldn't speak as text, and offers OpenVoiceOS' servers
 * until then – chosen, for this start only (speech.py servers_meanwhile);
 * the privacy chip turns amber when they are used.
 */
const speechWait = {
  waiting: new Set(),   // "stt", "tts"
  dismissed: false,     // "Not now": the note stays away this start; captions still say it
  has(what) { return this.waiting.has(what); },
  remember: "",         // "stt"/"tts": no model for this language on the device – the choice is kept
  failed: new Set(),    // "stt"/"tts" whose model download failed (modelStatus)
  why: {},              // what -> why it failed, when the model said (whisper.js, worker.js)
  failedText(what) { return t(`wait.${what}.failed`) + (this.why[what] ? ` (${this.why[what]})` : ""); },
  /** A model download failed (modelStatus): an open note says so, and why. */
  fail(what, detail = "") {
    this.failed.add(what);
    this.why[what] = detail;
    if (this.waiting.has(what) && !$("speech-wait").hidden && !this.remember) {
      $("speech-wait-text").textContent = this.failedText(what);
    }
  },
  show({ what, utterance, reason }) {
    this.waiting.add(what);
    if (what === "tts" && utterance) this.shownAt = Date.now();
    if (what === "tts" && utterance) caption(`“${utterance}”`, null, Math.max(6000, utterance.length * 90));
    if (what === "stt") { $("type").hidden = false; }
    if (this.dismissed) return;
    // a browser that can't run Emkay's ears and voice on the device at all
    // (no JSPI: Safari before 27, say): say so plainly, with what it takes;
    // the servers, if chosen, are kept for both in this browser – and the
    // note says what that means for privacy before anyone taps it
    if (reason === "browser") {
      this.remember = "stt,tts";
      $("speech-wait-text").textContent = t("wait.browser");
      $("speech-wait-servers").textContent = t("wait.servers.browser");
      this.offerBrowser();
      $("speech-wait").hidden = false;
      return;
    }
    // a language Emkay has no voice (or ears) for on the device: say so plainly,
    // and the servers, if chosen, are kept for it
    this.remember = reason === "language" ? what : "";
    const both = this.waiting.has("stt") && this.waiting.has("tts");
    // the download failed (modelStatus "error"): not "on its way"
    $("speech-wait-text").textContent = t(this.remember ? `wait.${what}.language`
      : both ? "wait.both" : `wait.${what}`);
    if (!this.remember && this.failed.has(what)) $("speech-wait-text").textContent = this.failedText(what);
    $("speech-wait-servers").textContent = t(this.remember ? "wait.servers.always" : "wait.servers");
    if (this.remember) this.offerBrowser(); else $("speech-wait-browser").hidden = true;
    $("speech-wait").hidden = false;
  },
  /**
   * Where the device can't run Emkay's own speech (no JSPI, no model for the
   * language): the browser's own speech first, before the servers – its
   * voices are often on the device, and it doesn't load OpenVoiceOS' servers.
   */
  async offerBrowser() {
    const can = { stt: !!SpeechRecognitionAPI && this.remember.includes("stt"),
                  tts: this.remember.includes("tts") && await browserVoice.canSpeak(ovosLang) };
    const options = await call("speech_options").catch(() => null);
    const parts = ["stt", "tts"].filter((w) => can[w] && options?.[w]?.places?.browser);
    $("speech-wait-browser").hidden = !parts.length;
    $("speech-wait-browser").onclick = async () => {
      $("speech-wait").hidden = true;
      this.dismissed = true;
      for (const w of parts) await call("set_speech", { what: w, module: options[w].places.browser });
      caption(t("wait.browser.on"), null, 5000);
    };
  },
  /** A model on the device is ready (modelStatus). */
  ready(what) {
    this.failed.delete(what);
    if (!this.waiting.delete(what)) return;
    if (!this.waiting.size) $("speech-wait").hidden = true;
    else $("speech-wait-text").textContent = t(`wait.${[...this.waiting][0]}`);
  },
};
$("speech-wait-servers").onclick = async () => {
  $("speech-wait").hidden = true;
  speechWait.dismissed = true;
  try {
    await call("servers_meanwhile", { remember: speechWait.remember });
    caption(t(speechWait.remember ? "wait.servers.kept" : "wait.servers.on"), null, 5000);
  } catch (e) {
    console.warn("[emkay] servers meanwhile", e);
  }
};
$("speech-wait-close").onclick = () => { $("speech-wait").hidden = true; speechWait.dismissed = true; };

// ------------------------------------------------------------ PHAL plugin
/**
 * A message from the browser PHAL plugin (ovos-phal-plugin-browser), which
 * answers OVOS' hardware messages: a volume level to apply, or a request
 * for something only the page can reach.
 */
function onPhal(msg) {
  if (msg.request === "location") return locate();
  if (msg.request === "kiosk") return onKiosk(msg.message);   // ovos-skill-kiosk
  if (msg.request === "sound") return sound.answer(msg.message, busSend);   // the panel's microphone and speaker (#128)
  if (msg.request === "attention") return attention.answer(msg.message);   // a skill needs you now (#173)
  if (msg.request === "document") return documents.answer(msg.message);   // print a page a skill made (Bricks' order slip)
  if (msg.request === "local_only") { privacy.localOnly(!!msg.enabled); localOnlySwitch(); return; }
  if (deviceRequest(msg)) return;   // power, camera (device.js)
  speaker.setVolume(msg);
  media.setLevel(msg);               // music follows the same volume
}

// ------------------------------------------------------------------ media
/** Music, radio and podcasts: ovos-audio's AudioService plays them here,
 * through ovos-audio-plugin-browser (media.js has the details). */
// your own music from a folder on the device (#108): it owns the files; the
// local OVOS searches them (py/emkay_local_media), the player plays them
const localMedia = createLocalMedia({
  call: (cmd, args, transfer) => call(cmd, args, transfer),
  askTap: (on) => musicTip(on),
});
const media = createMediaPlayer((type, data) => brain.emit(type, data),
  { resolve: (uri) => localMedia.file(uri) });

/**
 * The phone's position for OVOS' location (the plugin turns it into city,
 * country and time zone). The browser asks the user first; a "no" leaves
 * OVOS on the browser's time zone.
 */
function locate() {
  const answer = (args) => call("phal_position", args);
  if (!navigator.geolocation) return answer({ error: "geolocation unsupported" });
  navigator.geolocation.getCurrentPosition(
    (p) => answer({ lat: p.coords.latitude, lon: p.coords.longitude }),
    (e) => answer({ error: e.message || `code ${e.code}` }),
    { maximumAge: 3600e3, timeout: 60e3 },
  );
}

// ------------------------------------------------------------- bus events
/**
 * A brain's bus messages and activity, each once and under its Mycroft-era
 * name. OpenVoiceOS' specs give the old names new ovos.* ones; an OVOS on the
 * alpha channel (the one in this browser too) sends both, a stable one only
 * the old. So the page, which follows the old names, gets the second as a
 * copy and drops it, and an ovos.* name as its old one (ovos-bus-names,
 * tools/fetch_bus_names.py). The OVOS in this browser hands a message on only
 * after its handlers ran (a sentence's whole TTS), hence the long window.
 */
function oneName(fn) {
  const mirror = new Mirror(30);
  return (d) => {
    let msg;
    try { msg = JSON.parse(d.payload); } catch { return fn(d); }
    if (!msg?.type) return fn(d);
    if (mirror.isCopy(msg.type, msg.data, msg.context)) return;
    const type = legacy(msg.type);
    return fn(type === msg.type ? d : { ...d, payload: JSON.stringify({ ...msg, type }) });
  };
}

/** A raw bus feed (brain.onMessage) without the copies under the other name;
 *  the names stay as they came. */
function withoutCopies(fn) {
  const mirror = new Mirror(30);
  return (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return fn(raw); }
    if (msg?.type && mirror.isCopy(msg.type, msg.data, msg.context)) return;
    return fn(raw);
  };
}

/**
 * A status event for the screen alone, not put on OVOS' bus. While Emkay
 * sings (ovos-skill-karaoke) the face is told it speaks, so it shows and
 * moves its mouth with the song's visemes (enclosure.mouth.viseme_list);
 * OVOS itself must not hear that, or the listener would stop listening
 * (mute_during_output) and "stop" could not end the song. The screen takes
 * it as any bus message it follows.
 */
let singing = false;
function toScreen(type, data = {}) {
  const raw = JSON.stringify({ type, data, context: {} });
  for (const f of coreListeners) f(raw);
}

/** React to the few bus events the page itself cares about (`data`: bytes
 * that came with it, e.g. a file:// track for media.js). */
function onBus(msg, data) {
  if (xray.onBus(msg)) return;
  if (media.onBus(msg, data)) return;
  if (localMedia.onBus(msg)) return;
  if (msg.type === "emkay.privacy") return void onPrivacyPage(msg.data || {}); // the privacy chip's page
  if (msg.type === "ovos.midi.pcm") return midiOut.play(msg.data);
  if (msg.type === "ovos.homepanel.available") return homeButton(!!msg.data?.available);   // the house's buttons
  if (msg.type === "ovos.homepanel.shown" || msg.type === "ovos.homepanel.hidden") {
    homeShown = msg.type === "ovos.homepanel.shown";
    return homeButton();
  }
  // ovos-skill-karaoke: while Emkay sings, the words go under the face (in
  // karaoke mode the skill's own screen shows them)
  if (msg.type === "ovos.karaoke.lyrics") {
    if (msg.data.mode === "sing") {
      caption(`♪ ${msg.data.line}`);
      if (!singing) { singing = true; toScreen("ovos.audio.output.started"); }
    }
    return;
  }
  if (msg.type === "ovos.karaoke.ended") {
    if ($("caption-text").textContent.startsWith("♪")) $("caption").hidden = true;
    if (singing) { singing = false; toScreen("ovos.audio.output.ended"); }
    return;
  }
  if (msg.type === "emkay.speech.interim") { privacy.interim(msg.data); return modelStatus.interim(msg.data); }
  if (msg.type === "emkay.speech.waiting") return speechWait.show(msg.data);
  if (msg.type === "emkay.room") {      // other audio transformers in the settings
    if (bootInfo) bootInfo.room_listeners = msg.data?.names || [];
    privacy.room(bootInfo?.room_listeners || []);
    return;
  }
  if (msg.type === "emkay.wakeword") {   // a new wake word in the settings
    wake.restart(msg.data.wake_word, msg.data.hotword).catch((e) => { wake.state = `error: ${e.message || e}`; });
    return;
  }
  if (msg.type === "mycroft.mic.listen") return askedFor(msg.data?.answer_mode, msg.data?.request_lang);   // a skill asked a question
  if (msg.type === "emkay.listen_mode") {   // also "sleeping" (ovos.listener.sleep) until woken
    listenMode = msg.data?.mode || "wakeword";
    listenOn();   // continuous again after waking up
    return;
  }
  // hybrid listening: a skill in a conversation keeps it open (dinkum's _handle_extend_listening)
  if (msg.type === "intent.service.skills.activated") { if (listenMode === "hybrid") lastWake = Date.now(); return; }
  if (msg.type === "recognizer_loop:state.set" && msg.data?.state === "recording") {
    recording.start(msg.data.recording_name || String(Date.now()));
    return;
  }
  if (msg.type === "recognizer_loop:record_stop") { recording.stop = true; return; }
  if (msg.type === "ovos.utterance.handled") utterancesHandled++;
  if (msg.type === "mycroft.mic.mute") mic.setMuted(true);
  if (msg.type === "emkay.lang") {   // a config change, e.g. in the panel
    languageChanged(msg.data.lang);
    ovosLang = msg.data.lang || ovosLang;
    sttModule = msg.data.stt_module ?? sttModule;
    privacy.route(msg.data.speech_route);
    xray.route(msg.data.speech_route);
    browserVoiceWhere();
    browserSTTWhere();
  }
  if (msg.type === "mycroft.mic.unmute") mic.setMuted(false);
}

// ---------------------------------------------------------------- typing
/** The text field was opened because a skill asked for a typed answer. */
let typingAsked = false;
/** The language a skill asked the next answer in ({lang, until}), or null. */
let requestLang = null;
/** The language the browser's recognition listens in now. */
function listenLang() {
  return requestLang && Date.now() < requestLang.until ? requestLang.lang : ovosLang;
}

$("keyboard").onclick = () => {
  $("type").hidden = !$("type").hidden;
  typingAsked = false;
  if (!$("type").hidden) $("type-text").focus();
};

/**
 * A skill asked a question (mycroft.mic.listen). It may say how the answer is
 * wanted – `answer_mode` (ovos-teacher-core's ask, e.g. the language
 * teacher's "write hund in English"): "text" opens the text field with focus,
 * so a tablet shows its keyboard, and the microphone stays off; "either"
 * opens it and listens too. A question that says nothing is heard as
 * always, and a text field the last question opened closes again.
 */
function askedFor(mode, lang) {
  // the answer in another language than OVOS' (request_lang): the browser's
  // recognition listens in that one, for that one answer (speech.py does the same)
  requestLang = lang ? { lang, until: Date.now() + 60000 } : null;
  if (mode === "text" || mode === "either") {
    $("type").hidden = false;
    typingAsked = true;
    $("type-text").focus();
    if (mode === "text") return;
  } else if (typingAsked && !$("type-text").value) {
    $("type").hidden = true;
    typingAsked = false;
  }
  setTimeout(() => mic.listen(), 150);
}

/** A typed question (here, or from the page driving a dev Emkay): asked, and how it went told (afterQuestion). */
function askTyped(text) {
  const before = speaker.spoken, handled = utterancesHandled, asked = Date.now();
  readiness.tooEarly();
  return call("say", { text }).then(() => { afterQuestion(text, before, handled, asked); });
}
$("type").onsubmit = (e) => {
  e.preventDefault();
  const text = $("type-text").value.trim();
  if (text) askTyped(text);
  $("type-text").value = "";
};

// -------------------------------------------------------- settings panel
// The stock ovos-control-panel runs in the worker (py/emkay_mobile/panel.py).
// sw.js catches the requests its pages make and hands each one here, with
// a port for the answer; the worker's panel app produces the response.

/**
 * The panel's cookies. Once an access token is set, the panel signs a
 * browser in with a cookie (ovos_webui_token). A response a Service Worker
 * builds may not set cookies (the browser drops Set-Cookie), so this page
 * keeps them, as a browser would, and sends them with each panel request.
 * They live as long as this page (and OVOS) does; after a reload the panel
 * asks for the token again.
 */
const panelCookies = new Map();

/** The request's headers with the kept cookies. */
function withCookies(headers) {
  const out = headers.filter(([k]) => k.toLowerCase() !== "cookie");
  if (panelCookies.size) out.push(["cookie", [...panelCookies].map(([k, v]) => `${k}=${v}`).join("; ")]);
  return out;
}

/** Keep, replace or drop cookies from a response's Set-Cookie headers. */
function keepCookies(headers) {
  for (const [k, v] of headers) {
    if (k.toLowerCase() !== "set-cookie") continue;
    const [pair, ...attrs] = v.split(";");
    const eq = pair.indexOf("=");
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim().replace(/^"|"$/g, "");
    const expired = attrs.some((a) => /^\s*max-age\s*=\s*(0|-\d+)\s*$/i.test(a))
      || attrs.some((a) => { const m = a.match(/^\s*expires\s*=(.*)$/i); return m && Date.parse(m[1]) < Date.now(); });
    if (!value || expired) panelCookies.delete(name);
    else panelCookies.set(name, value);
  }
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch((e) => console.warn("[emkay] service worker", e));
  navigator.serviceWorker.onmessage = async (event) => {
    if (event.data?.attentionAction) return attention.onAction(event.data.attentionAction);
    const port = event.ports[0];
    const req = event.data?.panelRequest;
    if (!req || !port) return;
    try {
      await ready;   // OVOS (and so the panel) is up
      req.headers = withCookies(req.headers);
      await lock.known();              // after a reload: whether they were kept unlocked
      req.unlocked = lock.unlocked;    // signed in by the worker while the settings are unlocked (lock.js)
      lock.touch();
      const res = await call("panel_request", req, req.body ? [req.body] : []);
      keepCookies(res.headers);
      panelSignedInOrOut(req, res);
      port.postMessage(res, [res.body.buffer]);
    } catch (e) {
      const body = new TextEncoder().encode(String(e));
      port.postMessage({ status: 502, headers: [["content-type", "text/plain"]], body }, [body.buffer]);
    }
  };
}

/**
 * One unlock for both (lock.js, #302): signing in on the panel's own page,
 * or setting the first code there, unlocks Emkay's settings too – the one
 * who did it knows the code; signing out there locks them.
 */
function panelSignedInOrOut(req, res) {
  if ((req.method || "").toUpperCase() !== "POST") return;
  const where = (res.headers.find(([k]) => k.toLowerCase() === "location") || [])[1] || "";
  const ok = res.status === 200 || (res.status === 303 && !where.includes("bad="));
  if (req.path === "/api/login" && ok) lock.signedIn();
  else if (req.path === "/api/logout" && ok) lock.lockNow();
  else if (req.path === "/api/auth/token" && res.status === 200) {
    let first = false;
    try { first = !JSON.parse(new TextDecoder().decode(res.body)).had_token; } catch {}
    lock.codeSet(first);
  }
}

let bootInfo = null;   // what boot() returned

/**
 * OVOS' language changed (the control panel). Emkay's texts follow at once.
 * The pre-trained intents for a language are fetched when OVOS starts, as
 * a device loads a new language when its services restart; so if this
 * boot has none for the new one, a button offers that restart.
 */
function languageChanged(lang) {
  setLang(lang);
  const want = matchLang(lang, bootInfo?.site_langs || []);
  const missing = Boolean(want) && !(bootInfo?.intent_langs || []).includes(want);
  const el = $("restart-lang");
  el.hidden = !missing;
  if (missing) {
    el.textContent = t("restart.lang", { lang: want });
    el.onclick = async () => { await call("sync").catch(() => {}); location.reload(); };
  }
}

/**
 * What a menu opened over the face (the panel, the store, what was sent
 * out, about): closing it goes back to that menu (⚙, or the listening
 * icon's), as in an app. Opened another way (the setup on first start, a
 * skill), closing just closes.
 */
const returnTo = new Map();   // view -> the menu it was opened from
function openFromMenu(id, open, from = "menu") {
  returnTo.set(id, from);
  $(from).hidden = true;
  open();
}
function closeView(id) {
  $(id).hidden = true;
  const back = returnTo.get(id);
  returnTo.delete(id);
  // ⚙ is a page on the screen now: back to it, not to the old card
  if (back === "menu" && (panelOnScreen.can() || panelOnScreen.house())) return void panelOnScreen.settings().then((ok) => { if (!ok) settingsWhenReady(); });
  if (back === "where") return openWhere();
  if (back) $(back).hidden = false;
}

/**
 * A skill handed over by the store (store.emkay.ai "Get" opens app.emkay.ai/?install=<package>, or the store in
 * Emkay posts it): one page on the screen (ovos-gui-web installPackage, #396) with what the store says about it –
 * name, picture, a line, things to say – and Install. With a house too (an Emkay Home this Emkay is paired with),
 * it asks here or in the house. The tap runs the control panel's own installer (its check first), the lock as
 * everywhere else; Emkay itself installs nothing on a link's say-so.
 */
async function installFromStore(pkg = params.get("install"), { fromStore = false } = {}) {
  if (params.get("install")) {
    const url = new URL(location);
    url.searchParams.delete("install");   // a reload must not ask again
    history.replaceState(null, "", url);
    params.delete("install");
  }
  if (pkg && GITHUB_SPEC.test(pkg)) {     // a skill from GitHub: its own card (below)
    setEmkayDev(true);                     // the first one turns Emkay Dev on (#339)
    $("store").hidden = true;
    $("gh-install").hidden = false;
    openGithub(ghSpec(pkg));
    return;
  }
  if (!pkg || !PACKAGE_NAME.test(pkg)) return;
  $("store").hidden = true;
  $("menu").hidden = true;
  const lib = screenView?.lib;
  const entry = await storeEntry(pkg);
  const asked = { code: false };   // the first code is being set on a page of its own: it comes back here after
  const targets = lib?.installPackage ? installTargets(pkg, entry, fromStore, asked) : [];
  if (!targets.length) return void caption(t("store.install.nowhere"), null, 9000);
  const texts = storeTexts(entry);
  const done = await lib.installPackage(screenView.display, {
    info: { package: pkg, title: texts.name, text: texts.description, image: entry?.icon || undefined, examples: texts.examples },
    targets, words: installWords(),
  });
  // Get in the store inside Emkay: back to the store, which says Installed now
  if (fromStore && !asked.code) $("menu-store").click();
  else if (done) void storeTold();
}

/** The store's catalogue (store.emkay.ai/data/skills.json), fetched once when it is needed. */
let storeCatalog = null;
function storeEntry(pkg) {
  storeCatalog ??= fetch(`${STORE_ORIGIN}/data/skills.json`, { cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : []))
    .then((all) => new Map(all.map((s) => [String(s.package).toLowerCase(), s])))
    .catch(() => { storeCatalog = null; return new Map(); });
  return storeCatalog.then((m) => m.get(String(pkg).toLowerCase()) || null);
}
/** The store's texts for it in Emkay's language (else English). */
function storeTexts(entry) {
  const all = entry?.texts || {};
  const key = matchLang(ovosLang || "en-us", Object.keys(all)) || "en-us";
  return all[key] || all["en-us"] || {};
}

/** The house this Emkay can install in: the one it thinks in (a satellite), or the one it is paired with (its
 * key and the house's panel API, kept since it was connected). null when there is none. */
function installHouse() {
  if (houseApi?.base && houseApi.key) return { base: houseApi.base, key: houseApi.key };
  const s = hivemindSettings();
  return s?.ssl && s.key && s.panel_api ? { base: s.panel_api, key: s.key } : null;
}

/** Installing in the house, for the install page: a phone's key doesn't install there, it asks. */
function houseAsks(house) {
  const url = new URL("/api/skill-ask", house.base);
  const ask = async (query, body) => {
    const u = new URL(url);
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
    const r = await fetch(u, { method: body ? "POST" : "GET", cache: "no-store",
      headers: { Authorization: `Bearer ${house.key}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body && JSON.stringify(body) });
    return { status: r.status, ...(await r.json().catch(() => ({}))) };
  };
  const NO = { unfit: "unfit", looking: "looking", many: "many", installed: "installed" };
  const failed = (key) => ({ id: "", state: "failed", lines: [], next: 0, note: t(`store.install.${key}`) });
  const job = (a) => (a.status === 200
    ? { ...a, state: a.state === "waiting" ? "running" : a.state === "refused" ? "failed" : a.state,
      note: a.state === "waiting" ? t("store.install.asked") : a.state === "refused" ? t("store.install.refused") : undefined }
    : a.status === 404 ? failed("house_old")          // a house from before it could be asked
    : NO[a.why] ? failed(NO[a.why])
    : { id: "", state: "failed", lines: [], next: 0 });
  return {
    installed: (pkg) => ask({ package: pkg }).then((a) => (a.status === 200 ? !!a.installed : null)).catch(() => null),
    check: async () => ({ checked: true, downgrades: [] }),     // the house says itself whether it fits
    install: async (pkg) => job(await ask({}, { package: pkg })),
    // a moment without the house (its network, a restart) is not an answer
    job: async (id, since) => {
      const a = await ask({ id, since }).catch(() => null);
      return a && a.status < 500 ? job(a) : { id, state: "running", lines: [], next: since, note: t("store.install.asked") };
    },
  };
}

/** Where a package from the store can go: this Emkay (an OVOS in this browser) and the house. A place the store
 * says it doesn't belong or doesn't work is greyed out with why; one it hasn't tested says so. */
function installTargets(pkg, entry, fromStore, asked) {
  const lib = screenView.lib;
  const status = (place) => (entry ? entry.status_by_where?.[place] ?? null : null);
  const why = (place) => (entry && !(entry.where || []).includes(place) ? t(`store.install.only_${place === "home" ? "emkay" : "home"}`)
    : status(place) === "broken" ? t("store.install.broken") : "");
  const hint = (place, plain) => (status(place) === "untested" ? t("store.install.untested") : plain);
  // the settings lock (lock.js) as on ⚙'s pages: unlock first – or, with no code yet, set one, then this page again
  const locked = {
    canChange: () => lock.unlocked,
    unlock: async () => {
      if (lock.locked) { await lock.unlock(); return lock.unlocked; }
      asked.code = true;
      if (await panelOnScreen.newCode()) setTimeout(() => void installFromStore(pkg, { fromStore }), 0);
      else if (fromStore) $("menu-store").click();
      return false;
    },
  };
  const out = [];
  if (brain.can.install) {
    out.push({ id: "here", label: t("store.install.here"), hint: hint("emkay", t("store.install.here_hint")),
      unavailable: why("emkay"), panel: panelOnScreen.local(), ...locked });
  }
  const house = installHouse();
  if (house) {
    // it asks: someone signed in on the house's page says yes, and the house installs it (emkay-home's asks.py) –
    // so nothing of this Emkay's to unlock
    out.push({ id: "house", label: t("store.install.house"), hint: hint("home", t("store.install.house_hint")),
      unavailable: why("home"), action: t("store.install.ask_house"),
      panel: { ...lib.httpPanel(house.base, { token: () => house.key }), installer: houseAsks(house) } });
  }
  return out;
}

/** The install page's words, in Emkay's language. */
function installWords() {
  const k = { title: "title", close: "close", where: "where", install: "install", notNow: "not_now", installed: "installed",
    checking: "checking", downgrades: "downgrades", anyway: "anyway", wouldFail: "would_fail", cancel: "cancel",
    running: "running", done: "done", say: "say", failed: "failed", again: "again", details: "details", busy: "busy",
    locked: "locked", unknown: "unknown" };
  return Object.fromEntries(Object.entries(k).map(([w, key]) => [w, key === "close" ? t("close") : t(`store.install.${key}`, { name: "{name}" })]));
}

/** Tell the store shown in Emkay what is installed here and whether there is a house, so its "Get" can say
 * Installed, and offer what belongs in the house (emkay-voice/store#21). Only package names go there. */
async function storeTold() {
  const frame = $("store-frame");
  if (!frame?.contentWindow || !frame.getAttribute("src")) return;
  const installed = brain.can.install ? await call("store_installed").catch(() => []) : [];
  frame.contentWindow.postMessage({ emkayHas: { installed, house: !!installHouse(), here: !!brain.can.install } }, STORE_ORIGIN);
}
$("store-frame").addEventListener("load", () => void storeTold());

let started = false;   // the first tap has been made (start())

/**
 * A package from the store, by another tab (?install, above) or by the
 * store shown inside Emkay (a message from its frame): offered in the
 * panel once Emkay is started, as for ?install.
 */
function receiveInstall(pkg, fromStore = false) {
  if (started) installFromStore(pkg, { fromStore });
  else pendingInstall = pkg;
}

// The store inside Emkay (menu → Skill store): its "Get" posts the package
// here instead of opening a new tab. Only the store's own origin is heard.
addEventListener("message", (e) => {
  if (e.origin !== STORE_ORIGIN) return;
  if (e.data?.emkayClose) { closeView("store"); return; }   // its "Back to Emkay"
  if (e.data?.emkayAsk) { void storeTold(); return; }        // the store, ready, asks what is installed
  const pkg = e.data?.emkayInstall;
  if (typeof pkg === "string" && PACKAGE_NAME.test(pkg)) receiveInstall(pkg, true);
});

/** Show the skill store over the face, in a frame, so "Get" stays in this Emkay. */
function openStore() {
  $("menu").hidden = true;
  const frame = $("store-frame");
  if (!frame.getAttribute("src")) frame.src = `${STORE_ORIGIN}/?in=emkay&lang=${encodeURIComponent(ovosLang || "")}${STORE_BACK}`;
  $("store").hidden = false;
}
$("menu-store").onclick = (e) => {
  e.preventDefault();
  // the store's site in a page on the screen, the face as the badge and ‹ back to ⚙, as every other page
  if (panelOnScreen.can() || panelOnScreen.house()) {
    const frame = $("store-frame");
    const box = document.createElement("div");
    box.className = "emkay-store-page";
    const mark = document.createComment("store");
    frame.before(mark);
    box.append(frame);
    // bare: the page has the title, ‹ and ×, and the store has Emkay's language – no header of the store's own
    const want = `${STORE_ORIGIN}/?in=emkay&bare=1&lang=${encodeURIComponent(ovosLang || "")}${STORE_BACK}`;
    if (frame.getAttribute("src") !== want) frame.src = want;
    $("menu").hidden = true;
    return void panelOnScreen.show("store", t("menu.store"), [], box, () => mark.replaceWith(frame));
  }
  openFromMenu("store", openStore);
};

/**
 * Show the OpenVoiceOS settings over the face.
 * @param {string} page  a panel page to open, e.g. "setup"; "" keeps the
 *   page that was open last (the dashboard the first time)
 * @param {boolean} allowed  the lock was asked already (lock.allow)
 */
function openPanel(page = "", allowed = false) {
  $("menu").hidden = true;
  // the panel is locked as the settings are (lock.js): Emkay's own code box, not the panel's sign-in page
  if (!housePanel && !allowed) {
    lock.allow().then((ok) => (ok ? openPanel(page, true) : closeView("panel")));
    return;
  }
  if (housePanel) {
    const frame = $("panel-frame");
    if (!frame.getAttribute("src")) frame.src = housePanel;
    $("panel").hidden = false;
    return;
  }
  // the panel's menu starts with only the everyday pages; its advanced
  // groups are folded until opened (ovos-control-panel 0.0.1a58)
  const frame = $("panel-frame");
  if (page || !frame.getAttribute("src")) {
    // say what is happening until the page is there (the first time the
    // worker may still be building the panel, panel.py)
    $("panel-opening").hidden = false;
    $("panel-missing").hidden = true;
    frame.addEventListener("load", () => { $("panel-opening").hidden = true; panelMissing(frame, page); }, { once: true });
    frame.src = `panel/${page}`;
  }
  $("panel").hidden = false;
}
$("panel-close").onclick = () => closeView("panel");

/** The panel answered a page it hasn't got with its bare {"detail":"Not Found"} (#367): a word instead – for
 * My Emkay, where to add this Emkay on my.emkay.ai instead. */
function panelMissing(frame, page) {
  let text = "";
  try { text = frame.contentDocument?.body?.innerText?.trim() || ""; } catch { return; }
  if (!/^\{\s*"detail"\s*:\s*"Not Found"\s*\}$/.test(text)) return;
  $("panel-missing").textContent = t(page === "sync" ? "panel.missing.sync" : "panel.missing");
  $("panel-missing").hidden = false;
}

// ------------------------------------------------------------------ menus
$("menu-panel").onclick = () => {
  if (!panelOnScreen.can() && !panelOnScreen.house()) return openFromMenu("panel", () => openPanel());
  // the panel's menu on the screen; a page it can't draw (no controlpanel.json) opens in the panel as before
  $("menu").hidden = true;
  panelOnScreen.menu().then((ok) => { if (!ok) openPanel("", true); });
};
/** My Emkays and the house: a small card right here (connections.js); the
 * control panel's pages keep the details. */
// My Emkay and the house: the sync and peers plugins' own pages on the screen (#373), their advanced parts
// folded. Emkay's own cards stay for what the pages can't do: in the house already (the brain is the house's),
// and the Home Assistant link, which joining the house turns off and asks about first.
$("menu-my").onclick = () => {
  if (!panelOnScreen.can()) return connections.openMy();
  $("menu").hidden = true;
  panelOnScreen.show("my", t("menu.my"), [{ id: "sync" }]);
};
$("menu-house").onclick = () => {
  if (!panelOnScreen.can() || haSettings().link) return connections.openHouse();
  $("menu").hidden = true;
  panelOnScreen.show("house", t("menu.house"), [{ id: "peers" }]);
};
/** ⚙: Emkay's settings (the device, and the way on) – the corner's ⚙ (corners). */
async function openSettingsMenu() {
  if (!$("menu").hidden) { $("menu").hidden = true; return; }
  // ⚙ as a page on the screen, like the rest (#373) – on a satellite the house's (emkay-home#93); without
  // ovos-gui-web's panel code, the card as before
  if (panelOnScreen.can() || panelOnScreen.house()) {
    if (await panelOnScreen.settings()) return;
    // the panel can't be read yet (OVOS still starting): ⚙ on the screen once it can – not the old card
    return void settingsWhenReady();
  }
  $("menu").hidden = false;
  lock.refresh().then(lockBars);
  connections.render();
  sound.render();
  screenButtons();
}
$("menu-close").onclick = () => { $("menu").hidden = true; };

/**
 * ⚙ while the control panel can't be read yet (OVOS still starting): a page on the screen saying the settings are
 * getting ready, replaced by ⚙ as soon as the panel answers; after two minutes it says to try again later.
 */
let panelWait = null;
function settingsWhenReady() {
  if (panelWait || !screenView?.display) return;
  const note = el("p", { className: "small", textContent: t("menu.waiting") });
  const box = el("div", { className: "cp-menu emkay-own-page" }, note);
  const stop = () => { clearInterval(panelWait?.timer); panelWait = null; };
  screenView.display.showPage(box, { id: "settings-wait", title: t("menu.title"), closeLabel: t("close"), onClose: stop });
  const started = Date.now();
  panelWait = { busy: false, timer: setInterval(async () => {
    if (!panelWait || panelWait.busy) return;
    panelWait.busy = true;
    const ok = await panelOnScreen.settings().catch(() => false);
    if (!panelWait) return;
    panelWait.busy = false;
    if (ok) return stop();
    if (Date.now() - started > 120000) { note.textContent = t("menu.notready"); stop(); }
  }, 2000) };
}

/** The browser's voice in use is on the net (#152): the listening icon says so. */
function browserVoiceWhere() {
  browserVoice.voiceOnNet(ovosLang, { localOnly: privacy.isLocalOnly })
    .then((onNet) => privacy.voiceElsewhere(onNet)).catch(() => {});
}

/** The listening icon's menu: where Emkay hears, speaks and thinks. */
function openWhere() {
  $("menu").hidden = true;
  // where Emkay hears, speaks and thinks, as a page on the screen like the rest (py/emkay_privacy, #373)
  if (panelOnScreen.can()) {
    privacyTold = "";
    privacy.render();
    return void panelOnScreen.show("privacy", t("privacy.title"), [{ id: "emkay-privacy" }]);
  }
  // with the house or Home Assistant (no panel of its own here): Emkay's own card, as a page on the screen
  localOnlySwitch();
  profileSwitch();
  // where it listens and speaks: the brain's places, chosen on this page (#500)
  $("speech-places").hidden = true;
  if (brain.can.speech) {
    drawSpeechPlaces($("speech-places"), { call, t, lock, browser: learnBrowserSpeech, install: () => sttLocalInstall() });
  }
  cardAsPage("where", t("privacy.title"), "where", { own: true });
  lock.refresh().then(() => { lockBars(); privacy.render(); });
}

/**
 * Locked (lock.js): the menus say so, with a way to unlock; what is chosen
 * still shows. Unlocked with a code: they say that too, with a way to lock
 * again – before handing the device to a child, or leaving it in a reception.
 */
function lockBars() {
  for (const id of ["menu-lock", "where-lock"]) {
    $(id).hidden = !lock.locked && !lock.unlocked;
    $(id).classList.toggle("open", lock.unlocked);
    $(id).querySelector("span").textContent = `${lock.locked ? "🔒" : "🔓"} ${t(lock.locked ? "lock.locked" : "lock.unlocked")}`;
    $(`${id}-open`).textContent = t(lock.locked ? "lock.unlock" : "lock.lock");
  }
  $("sound-mic").disabled = lock.locked;
}
for (const id of ["menu-lock", "where-lock"]) {
  $(`${id}-open`).onclick = async () => {
    if (lock.locked) await lock.unlock();
    else {
      lock.lockNow();
      panelCookies.clear();                     // a sign-in made on the panel's own page ends here too
      $("panel-frame").removeAttribute("src");  // and the panel opens anew, asking for the code
    }
    lockBars();
    privacy.render();
  };
}
onLangChange(lockBars);
lock.onChange(() => { lockBars(); privacy.render(); });

/** From the privacy chip's page (py/emkay_mobile/privacy_page.py): Emkay Light changed – start again –
 * or the network log was cleared (what is not written yet goes too). */
async function onPrivacyPage(data) {
  if (data.clear) await call("net_clear").catch(() => {});
  // a place to hear or speak in was chosen on the page: kept in mycroft.conf for the next start
  if (data.sync) await call("sync").catch(() => {});
  // the browser downloads the language for recognition on the device; the page follows (learnBrowserSpeech)
  if (data.install_stt) await sttLocalInstall();
  if (data.restart) {
    caption(t("light.restart"), null, 4000);
    await call("sync").catch(() => {});
    setTimeout(() => location.reload(), 1200);
  }
}

/** Local only: the same bus message as "go offline" by voice (ovos-skill-guardian),
 * answered by the PHAL plugin; the switch follows its answer. */
function localOnlySwitch() {
  const on = privacy.isLocalOnly;
  $("local-only").setAttribute("aria-checked", String(on));
  $("local-only").classList.toggle("on", on);
  $("local-only-hint").textContent = t(on ? "local.hint.on" : "local.hint.off");
  screenView?.mapOnline(!on);
}
$("local-only").onclick = () => busSend("ovos.local_only", { enabled: !privacy.isLocalOnly });
onLangChange(localOnlySwitch);

/**
 * Emkay Light (py/emkay_mobile/profile.py, #210): lighter speech, and
 * offline Wikipedia and listening to the room off, for a device with little
 * memory. Shown where Emkay hears and speaks, with what it means and how
 * to get better recognition; switching starts Emkay again. Only for the
 * Emkay on this device: a satellite's speech is the house's.
 */
function profileSwitch() {
  const light = bootInfo?.profile === "light";
  $("profile-light").hidden = !bootInfo || brain.kind !== "local";
  $("profile-light").setAttribute("aria-checked", String(light));
  $("profile-light").classList.toggle("on", light);
  $("profile-light-hint").textContent = t(light ? "light.hint.on" : "light.hint.off");
  $("profile-light-better").hidden = !light || brain.kind !== "local";
}
$("profile-light").onclick = async () => {
  if (!(await lock.allow())) return;
  const want = bootInfo?.profile === "light" ? "full" : "light";
  caption(t("light.restart"), null, 4000);
  await call("set_profile", { profile: want });
  await call("sync").catch(() => {});
  setTimeout(() => location.reload(), 1200);
};
onLangChange(profileSwitch);

/** Microphone and speaker (sound.js, #128): a new microphone opens the listener's again. */
const sound = createSound({ t, $,
  micChanged: () => {
    if (!stream) return;               // not opened yet: the next micStream() takes the new one
    const wakeOn = !!wake.source;
    releaseMic();
    if (wakeOn) wake.attach().catch((e) => console.warn("[emkay] mic", e));
  },
  say: (text) => caption(text, null, 5000),
});

/** A skill needs you while Emkay is behind other windows (attention.js, #173). */
const attention = createAttention({ t, send: (type, data) => busSend(type, data),
  tapToDo: (label, action) => tapToDo(label, action) });

/** A skill made a page to print – Bricks' order slip (document.js). */
const documents = createDocuments({ t, send: (type, data) => busSend(type, data),
  tapToDo: (label, action) => tapToDo(label, action) });

/** The face, and how the screen shows things (ovos-gui-web, gui-web.js): chosen
 * in ⚙ → Screen, kept for the next start. */
function faceMenu() {
  if (!screenView) return screenButtons();
  const now = guiWebFace();
  $("screen-face").replaceChildren(...GUI_WEB_FACES.map(([v, label]) => new Option(label, v, false, v === now)));
  $("screen-face-row").hidden = false;
  $("screen-savers").checked = guiWebSaversFull();
  $("screen-savers-row").hidden = false;
  const bed = guiWebSleep();
  $("screen-sleep").checked = bed.on;
  $("screen-sleep-from").value = bed.from;
  $("screen-sleep-to").value = bed.to;
  $("screen-sleep-from").disabled = $("screen-sleep-to").disabled = !bed.on;
  $("screen-sleep-row").hidden = false;
  $("screen-speech").checked = guiWebSpeech() !== "off";
  $("screen-speech-row").hidden = false;
  screenButtons();
}


/** A change from the control panel's Screen page ({set: {face?, speech?, savers?, sleep?, sleep_from?, sleep_to?}}). */
async function onScreenSet(set = {}) {
  if (!screenView) return;
  if (set.face) await screenView.setFace(set.face).catch((err) => console.warn("[emkay] face", err));
  if ("speech" in set) screenView.setSpeech(set.speech ? "always" : "off");
  if ("savers" in set) screenView.setSaversFull(!!set.savers);
  if ("sleep" in set || "sleep_from" in set || "sleep_to" in set) {
    const bed = guiWebSleep();
    screenView.setSleep({ on: set.sleep ?? bed.on, from: set.sleep_from || bed.from, to: set.sleep_to || bed.to });
  }
  faceMenu();
}
// screensavers in full screen, or with the face as a badge over them; what is said as a page
// speech bubbles: on (everything Emkay says, from the face) or off
$("screen-speech").onchange = (e) => { screenView?.setSpeech(e.target.checked ? "always" : "off") };
$("screen-savers").onchange = (e) => { screenView?.setSaversFull(e.target.checked) };
// bedtime: the face sleeps between the two times once nothing has happened for ten minutes
const sleepChanged = () => {
  screenView?.setSleep({ on: $("screen-sleep").checked, from: $("screen-sleep-from").value || "22:00", to: $("screen-sleep-to").value || "06:00" });
  $("screen-sleep-from").disabled = $("screen-sleep-to").disabled = !$("screen-sleep").checked;
};
for (const id of ["screen-sleep", "screen-sleep-from", "screen-sleep-to"]) $(id).onchange = sleepChanged;
$("screen-face").onchange = async (e) => {
  const value = e.target.value;
  if (value && screenView) await screenView.setFace(value).catch((err) => console.warn("[emkay] face", err));
  faceMenu();
};

/** The screen, in ⚙: full screen, keep it on, install as an app (also by voice, ovos-skill-kiosk). */
/**
 * The control panel's pages on the screen (#373): drawn by ovos-gui-web (its panel code) through the panel's own
 * API, in Emkay's look, as a skill's page is shown – the face as the badge, × at the top. The worker signs the
 * requests while the settings are unlocked (lock.js); a change that needs it asks for the unlock.
 */
const labelKey = (l) => (typeof l === "string" ? l : l && typeof l === "object" ? l.key : undefined);
const panelOnScreen = (() => {
  // ⚙ and the control panel's pages on the screen are ovos-gui-web's settings shell (createSettings, ovos-gui-web#8):
  // the same for every host. Emkay only configures it – its lock, its own tiles and cards, the panel's frame.
  let client = null, shell = null;
  const lib = () => screenView?.lib;
  // the local OVOS's panel, in this browser – or, on a satellite of an Emkay Home, the house's, signed with this
  // Emkay's pairing key (emkay-home#93)
  const panel = () => (client ??= houseApi
    ? lib().httpPanel(houseApi.base, { token: () => houseApi.key })
    : lib().httpPanel("panel/"));
  const noCode = () => !lock.locked && !lock.unlocked;
  /** A pinned page Emkay has a tile for: its look from the old menu's tile, and opened the way that tile opens. */
  const TILES = { "browser-device": "menu-sound", "screen": "menu-screen", "emkay-privacy": "privacy",
    sync: "menu-my", peers: "menu-house", skills: "menu-store", backup: "menu-backup", "about-emkay": "menu-about" };
  const tile = (p) => {
    const id = TILES[p.id];
    if (!id) return null;
    if (id === "privacy") return { label: t("privacy.chip"), image: "menu/guardian.svg", open: () => openWhere() };
    const b = $(id);
    return { hidden: b.hidden, label: b.querySelector("b")?.textContent || "", image: b.querySelector("img")?.getAttribute("src") || "",
      hint: b.querySelector("small")?.textContent || "", open: () => b.click() };
  };
  /** On a satellite: Emkay's own cards (the sound, the screen, where it hears and thinks, the house, About) as
   * tiles after the house's pinned pages – the house's panel has none of this device's. */
  const OWN = ["menu-sound", "menu-screen", "menu-store", "menu-house", "menu-about", "menu-emkay-dev"];
  const ownTiles = () => [
    { label: t("privacy.chip"), image: "menu/guardian.svg", open: () => openWhere() },
    ...OWN.filter((id) => !$(id).hidden).map((id) => ({ label: $(id).querySelector("b")?.textContent || "",
      image: $(id).querySelector("img")?.getAttribute("src") || undefined, open: () => $(id).click() })),
  ];
  /** The house's panel's own pages: in a page of the screen's look when Emkay comes from the house (the house lets
   * only its own Emkay frame it), else in a window of their own. */
  const housePage = (path) => new URL(String(path || "").replace(/^\//, ""), housePanel || houseApi.panel).href;
  function settings() {
    if (shell || !lib()?.createSettings) return shell;
    if (houseApi) return (shell = houseSettings());
    shell = lib().createSettings(screenView.display, {
      panel: panel(), lang: () => ovosLang,
      words: () => ({ settings: t("menu.title"), all: t("menu.panel"), close: t("close"), back: t("back"), setup: t("guide.title"),
        panel: t("menu.ovospanel") }),
      allImage: "menu/panel.svg",
      // the buttons that need the settings unlocked are greyed out while they can't be used, with a bar saying why
      // and what to do: unlock – or, with no code set yet, set one in the panel's setup guide (its first step)
      lock: {
        canChange: () => lock.unlocked,
        unlock: async () => {
          // no code yet: the first one on a page of the screen's look (ovos-gui-web settings.newCode)
          if (noCode()) return shell.newCode ? shell.newCode() : (screenView.display.closePage(), openPanel("setup"), false);
          await lock.unlock();
          return lock.unlocked;
        },
        allow: () => lock.allow(),
        words: () => (noCode() ? { text: t("panel.nocode"), button: t("panel.setcode") } : {}),
        ready: () => lock.known(),
        setCode: (code, keep) => lock.setCode(code, keep),
        // locked, the panel can't be read: a page asks for the code where it would be, in the pages' look
        locked: () => lock.locked,
        tryCode: (code, keep) => lock.check(code, keep),
        codeWords: () => ({ title: t("lock.locked"), hint: t("lock.hint"), unlock: t("lock.unlock"), wrong: t("lock.wrong"),
          keep: t("lock.keep"), keepHint: t("lock.keep_hint"), newTitle: t("panel.setcode"), newHint: t("code.new.hint"),
          repeat: t("code.repeat"), differ: t("code.differ"), set: t("code.set") }),
        onChange: (fn) => lock.onChange(fn),
      },
      tile,
      // Emkay Dev, switched on in About: a tile like the rest, after them
      extraTiles: () => ($("menu-emkay-dev").hidden ? [] : [{ label: $("menu-emkay-dev").querySelector("b").textContent,
        image: $("menu-emkay-dev").querySelector("img").getAttribute("src"), open: () => $("menu-emkay-dev").click() }]),
      // what is never locked (lock.js): where Emkay hears and thinks, the sound and the screen – under the code when
      // the settings are locked, so ⚙ is never just a lock
      openTiles: () => [
        { label: t("privacy.chip"), image: "menu/guardian.svg", open: () => openWhere() },
        ...["menu-sound", "menu-screen"].filter((id) => !$(id).hidden).map((id) => ({
          label: $(id).querySelector("b")?.textContent || "", image: $(id).querySelector("img")?.getAttribute("src") || undefined,
          open: () => $(id).click() })),
      ],
      // the lock bar and the storage line come along from the old menu, and go back when ⚙ closes
      around: () => {
        const top = $("menu-lock"), bottom = $("storage-state");
        return { top: [top], bottom: [bottom], closed: () => {
          $("menu").querySelector(".card-head").after(top);
          $("menu").querySelector(".menu-card").append(bottom);
        } };
      },
      beforeOpen: () => {
        $("menu").hidden = true;
        lock.refresh().then(lockBars);
        connections.render();
        sound.render();
        screenButtons();
      },
      // a page the screen can't draw, and the whole panel: the panel's own, in a frame inside one of the screen's
      // pages – its title, ‹ and × as every other page (ovos-gui-web frameInPage); openFrame where it can't
      frameInPage: true,
      openFrame: (path) => openPanel(path, true),
      onTap: (send, { data } = {}) => {
        if (send !== "ovos.emkay.privacy.change") return false;
        // Emkay's own choosers, over the page; closing them comes back to it
        screenView.display.closePage();
        privacy.openRow(data?.kind, () => openWhere());
        return true;
      },
      fullscreen: (on) => { kiosk = on; if (on) enterKiosk(); else document.exitFullscreen?.().catch(() => {}); },
      install: () => installApp(),
    });
    return shell;
  }
  /** ⚙ on a satellite: the house's pinned pages and its whole menu, signed with this Emkay's key – which is what
   * lets it in, so no code of this device's locks them – and Emkay's own cards after them. */
  function houseSettings() {
    return lib().createSettings(screenView.display, {
      panel: panel(), lang: () => ovosLang,
      words: () => ({ settings: t("menu.title"), all: t("menu.panel"), close: t("close"), back: t("back"), setup: t("guide.title"),
        panel: t("menu.ovospanel") }),
      allImage: "menu/panel.svg",
      extraTiles: ownTiles,
      beforeOpen: () => {
        $("menu").hidden = true;
        connections.render();
        sound.render();
        screenButtons();
      },
      frameInPage: !!housePanel,
      frameUrl: (path) => housePage(path),
      openFrame: (path) => window.open(housePage(path), "_blank", "noopener"),
      fullscreen: (on) => { kiosk = on; if (on) enterKiosk(); else document.exitFullscreen?.().catch(() => {}); },
      install: () => installApp(),
    });
  }
  let localClient = null;
  return {
    /** The control panel of the OVOS in this browser, whatever ⚙ shows. */
    local: () => (localClient ??= lib().httpPanel("panel/")),
    /** No code yet: the first one, on a page of the screen's look (ovos-gui-web settings.newCode); true once set. */
    newCode: async () => !!settings()?.newCode && settings().newCode(),
    /** On a satellite of an Emkay Home with the house's panel API: ⚙ is the house's pages (emkay-home#93). */
    house: () => !!lib()?.createSettings && !!screenView?.display?.showPage && !!houseApi,
    /** ovos-gui-web is the screen, it has the settings shell, and the panel is the local OVOS's. */
    can: () => !!lib()?.createSettings && !!screenView?.display?.showPage && brain.kind === "local" && !housePanel,
    show: (...args) => settings().show(...args),
    menu: () => settings().menu(),
    settings: () => settings().open(),
    /** The panel's Setup guide on the screen (ovos-gui-web settings.guide); false where it can't be drawn. */
    guide: async () => panelOnScreen.can() && !!settings()?.guide && settings().guide(t("guide.title")),
  };
})();

function screenButtons() {
  const full = !!document.fullscreenElement;
  $("screen-full").hidden = !document.documentElement.requestFullscreen || devMode;
  $("screen-full").textContent = t(full ? "screen.full.off" : "menu.kiosk");
  $("screen-awake").hidden = !("wakeLock" in navigator);
  $("screen-awake").textContent = t(wakeLockOn ? "screen.awake.off" : "screen.awake.on");
  $("screen-install").hidden = installed() || !installPrompt;
  $("screen-settings").hidden = [...$("screen-settings").querySelectorAll("button")].every((b) => b.hidden)
    && $("screen-face-row").hidden;
  $("menu-screen").hidden = $("screen-settings").hidden;
}

// ⚙'s sub-pages: a tile opens one over the menu; ‹ goes back to the menu, × closes it all.
// With ovos-gui-web and the local OVOS, Sound and Screen are the control panel's own pages, shown on the
// screen as a skill's page is (panelOnScreen, #373); without them, Emkay's own pages as before.
$("menu-sound").onclick = () => {
  if (panelOnScreen.can()) {
    $("menu").hidden = true;
    return void panelOnScreen.show("sound", t("sound.title"), [
      // only "Microphone and speaker" of the browser device's page; the whole page is in the control panel
      { id: "browser-device", only: (b) => [labelKey(b.heading), labelKey(b.text)].some((k) => k?.startsWith("browserdevice.sound")) },
    ]);
  }
  openFromMenu("sound-page", () => { $("sound-page").hidden = false; });
};
$("menu-screen").onclick = () => {
  if (panelOnScreen.can()) {
    $("menu").hidden = true;
    return void panelOnScreen.show("screen", t("screen.title"), [
      // full screen, keep it on, install as an app: the browser device's (ovos-phal-plugin-browser)
      { id: "browser-device", only: (b) => labelKey(b.heading) === "browserdevice.screen" },
      // how it looks: ovos-gui-web's own page (its python/ package), answered by the screen itself
      { id: "screen" },
    ]);
  }
  openFromMenu("screen-page", () => { screenButtons(); $("screen-page").hidden = false; });
};
for (const b of document.querySelectorAll("[data-back]")) b.onclick = () => closeView(b.dataset.back);
for (const b of document.querySelectorAll("[data-x]")) b.onclick = () => { returnTo.delete(b.dataset.x); $(b.dataset.x).hidden = true; };
// the Sound tile is there when sound.js finds devices to choose between
new MutationObserver(() => { $("menu-sound").hidden = $("sound").hidden; })
  .observe($("sound"), { attributes: true, attributeFilter: ["hidden"] });
$("menu-sound").hidden = $("sound").hidden;
// the screen is never locked (lock.js): only how it looks and stays on
$("screen-full").onclick = async () => {
  if (document.fullscreenElement) { kiosk = false; document.exitFullscreen?.().catch(() => {}); }
  else { kiosk = true; enterKiosk(); }
  setTimeout(screenButtons, 300);
};
$("screen-awake").onclick = async () => {
  if (wakeLockOn) letSleep(); else { wakeLockOn = true; keepAwake(); }
  screenButtons();
};
$("screen-install").onclick = async () => { await installApp(); screenButtons(); };

// ------------------------------------------------------- install as an app
// Chrome, Edge and Android offer installing a site with a manifest
// (manifest.webmanifest: full screen, the face's icon) and fire
// beforeinstallprompt; Emkay then offers it once, in a small tip by ⚙,
// which asks the browser to show its own install dialog. iOS has no such
// event: Safari installs from Share → "Add to Home Screen", so the tip says
// that. Not now is remembered; "install yourself as an app" by voice
// (ovos-skill-kiosk) still works. Once Emkay runs as an installed app,
// nothing shows.
const installed = () => matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches
  || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const INSTALL_TIP = "emkay-install-tip";
let installPrompt = null;
async function installApp() {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice.catch(() => {});
  installPrompt = null;
}
/** The browser asks again for the kept music folder: a tap on this note. */
function musicTip(on) {
  const tip = $("music-tip");
  if (!tip) return;
  tip.hidden = !on;
  if (!on) return;
  apply(tip);
  $("music-tip-yes").onclick = () => { tip.hidden = true; localMedia.allow(); };
  $("music-tip-no").onclick = () => { tip.hidden = true; };
}
function offerInstall() {
  let seen = false;
  try { seen = !!localStorage.getItem(INSTALL_TIP); } catch {}
  if (seen || installed() || devMode || !started || !(installPrompt || isIOS)) return;
  const tip = $("install-tip");
  const close = () => { tip.hidden = true; try { localStorage.setItem(INSTALL_TIP, "1"); } catch {} };
  $("install-tip-text").dataset.i18n = isIOS && !installPrompt ? "install.ios" : "menu.install.hint";
  apply(tip);
  $("install-tip-yes").hidden = !installPrompt;
  $("install-tip-yes").onclick = async () => { close(); await installApp(); };
  $("install-tip-no").onclick = close;
  tip.hidden = false;
}
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();          // no mini-infobar: Emkay offers it in its tip
  installPrompt = e;
  offerInstall();
});
addEventListener("appinstalled", () => { installPrompt = null; $("install-tip").hidden = true; });

// --------------------------------------------------------------- version
/**
 * What this site is, to refer to in a bug report: Emkay's version, the CI
 * build number and the commit (build.json, tools/build_site.py; `release`
 * is fetched at the start, for the crash guard). Shown under the boot
 * screen's progress bar and in About.
 */
const releaseLine = (b) => b.version ? `Emkay ${b.version} · build ${b.build} · ${b.commit}` : "";
release.then((b) => { $("boot-version").textContent = releaseLine(b); });

/**
 * A newer Emkay is out (#17): a phone or tablet left running as an
 * assistant only updates when the page is loaded again, so it can stay on an
 * old version for days. build.json is asked again every hour and when the
 * screen comes back; a newer build shows "New version – restart". An Emkay
 * running as a kiosk (full screen, or the installed app) restarts by itself
 * at night, when nobody is using it. Not in a dev Emkay (Blocks and Code
 * load it fresh).
 */
const UPDATE_EVERY = 60 * 60 * 1000;
/** The site's caches keep a file up to 10 minutes (max-age=600): right after a deploy a reload can still bring the
 * old page, which then finds the same "new version" again. The button waits until the deploy has settled. */
const UPDATE_SETTLE = 15 * 60 * 1000;
async function checkUpdate() {
  if (devMode || !started) return;
  const now = await release;
  // past the caches (a new address each time), so a cache that still has the old one doesn't flip it back and forth
  const res = await fetch(`build.json?t=${Date.now()}`, { cache: "no-store" }).catch(() => null);
  const fresh = res?.ok ? await res.json().catch(() => null) : null;
  if (!fresh?.commit || !now?.commit || fresh.commit === now.commit) return;
  // only a newer build (a cache with an older one is not an update) …
  const [had, got] = [Number(now.build), Number(fresh.build)];
  if (Number.isFinite(had) && Number.isFinite(got) && got <= had) return;
  // … and only once it has been out long enough for every cache to have it; then it is asked again by itself
  const deployed = Date.parse(res.headers.get("last-modified") || "");
  if (deployed && Date.now() - deployed < UPDATE_SETTLE) {
    clearTimeout(checkUpdate.later);
    checkUpdate.later = setTimeout(checkUpdate, UPDATE_SETTLE - (Date.now() - deployed) + 5000);
    return;
  }
  $("update").hidden = false;
  const restart = async () => { await call("sync").catch(() => {}); location.reload(); };
  $("update").onclick = restart;
  const night = new Date().getHours() >= 3 && new Date().getHours() < 5;
  const busy = mic.busy || speaker.playing || !$("menu").hidden || !$("panel").hidden;
  if (night && !busy && (kiosk || installed())) restart();
}
setInterval(checkUpdate, UPDATE_EVERY);
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkUpdate(); });

// in safe mode one button says so and starts Emkay normally again
if (safeMode) {
  $("safe-mode").hidden = false;
  $("safe-mode").onclick = () => {
    params.delete("safe");
    location.assign(location.pathname + (params.size ? `?${params}` : "") + location.hash);
  };
}

/**
 * A skill's library was updated while its old version is loaded (pip.py,
 * #235): Python keeps what it has imported, so the new version only runs
 * after a restart. The same "New version – restart" shows. Emkay doesn't
 * restart by itself: an install may have just been asked for, and a page
 * that starts over in the middle of it is worse than a button.
 */
brain.on("restart", (d) => {
  let packages = {};
  try { packages = JSON.parse(d.payload); } catch (e) {}
  console.info("[emkay] a restart runs the new", packages);
  $("update").hidden = false;
  $("update").onclick = async () => { await call("sync").catch(() => {}); location.reload(); };
});

/** About: who made Emkay and what it stands on; version, build and date. */
$("menu-about").onclick = async () => {
  if (panelOnScreen.can()) {
    // ovos-skill-about-emkay's page (version, thanks, news), with Emkay's own Dev switch under it (#373)
    $("menu").hidden = true;
    showEmkayDev();
    const dev = $("about-dev").closest(".menu-dev");
    return void panelOnScreen.show("about", t("menu.about"), [{ id: "about-emkay" }], dev.hidden ? null : dev, () => {
      // the switch goes back to Emkay's own About, where it lives without a panel
      $("about").querySelector(".menu-dev-home")?.after(dev);
    });
  }
  returnTo.set("about", "menu");
  $("menu").hidden = true;
  $("about").hidden = false;
  showEmkayDev();
  const b = await release;
  const link = $("about-release");
  link.textContent = releaseLine(b);
  // the release notes of the version; a local build points at its commit
  link.href = b.build === "local" || !b.version
    ? `https://github.com/emkay-voice/emkay/commit/${b.commit || ""}`
    : `https://github.com/emkay-voice/emkay/releases/tag/v${b.version}`;
  $("about-version").textContent = b.built
    ? t("about.version", { date: new Date(b.built).toLocaleDateString() }) : "";
};
// the discussions (#363): a link for the people who want one – never in a kiosk,
// which starts fresh for each new person in a public place
$("about-community").hidden = theSetup?.persist === "never";
$("about-close").onclick = () => closeView("about");

// ---------------------------------------------------------- kiosk by voice
/**
 * ovos.kiosk.* (ovos-skill-kiosk): full screen, keeping the screen on and
 * installing as an app, asked for by voice. A browser allows full screen
 * and installing only after a tap, so for those one big button shows; the
 * answer (<type>.response) says what the screen is and whether a tap is
 * needed, and <type>.done follows once it is done.
 */
const busSend = (type, data) => brain.emit(type, data);
const kioskState = () => {
  const fullscreen = !!document.fullscreenElement, supported = !!document.documentElement.requestFullscreen;
  return { fullscreen, keep_awake: wakeLockOn, installed: installed(), can_install: !!installPrompt && !installed(),
    supported, ios: isIOS,
    // which of the browser device page's Screen buttons fit now (ovos-phal-plugin-browser's controlpanel.json)
    can_fullscreen: supported && !fullscreen, can_keep_awake: "wakeLock" in navigator && !wakeLockOn };
};

function tapToDo(label, action) {
  const button = $("tap-action");
  button.textContent = label;
  button.hidden = false;
  button.onclick = async () => { button.hidden = true; await action(); };
  clearTimeout(tapToDo.timer);
  tapToDo.timer = setTimeout(() => { button.hidden = true; }, 30000);
}

function onKiosk(msg) {
  // the control panel's page asks as ovos.browser-device.kiosk.*: answered as it asked (`reply`)
  const as = msg.reply || msg.type;
  const reply = (extra = {}) => busSend(`${as}.response`, { ...kioskState(), ...extra });
  const done = () => setTimeout(() => busSend(`${as}.done`, kioskState()), 600);
  const on = msg.data?.enabled !== false;
  switch (msg.type) {
    case "ovos.kiosk.fullscreen":
      if (!on) {
        kiosk = false;
        document.exitFullscreen?.().catch(() => {});
        return reply();
      }
      if (document.fullscreenElement) return reply();
      tapToDo(t("kiosk.tap.fullscreen"), () => { kiosk = true; enterKiosk(); done(); });
      return reply({ needs_tap: true });
    case "ovos.kiosk.keep_awake":
      if (on) { wakeLockOn = true; keepAwake(); } else letSleep();
      return reply();
    case "ovos.kiosk.install":
      if (installed()) return reply();
      if (installPrompt) {
        tapToDo(t("kiosk.tap.install"), async () => { await installApp(); done(); });
        return reply({ needs_tap: true });
      }
      return reply({ supported: false });
    case "ovos.kiosk.status":
      return reply();
  }
}

// --------------------------------------------------------------- network
/**
 * The network log (netlog.js in the worker): everything Emkay contacted in
 * the last days, by day, then by service, then each request, every level
 * folded with <details>. Nothing but host, method, status, size and who
 * asked is kept, so nothing here says what was asked.
 */
const kB = (n) => (n == null ? "" : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} kB`
  : `${(n / 1048576).toFixed(1)} MB`);
const sum = (list) => list.reduce((a, e) => a + (e.bytes || 0), 0);
const groupBy = (list, key) => list.reduce((m, e) => m.set(key(e), [...(m.get(key(e)) || []), e]), new Map());

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, attrs);
  node.append(...children);
  return node;
}

/** A service's name in the menu's language: network.kind.<kind>, else the log's words. */
const serviceName = (e) => (e.kind && e.kind !== "other" && t(`network.kind.${e.kind}`) !== `network.kind.${e.kind}`
  ? t(`network.kind.${e.kind}`) : e.service || e.host);

function renderNetwork(entries) {
  const list = $("network-list");
  list.replaceChildren();
  const today = new Date().toDateString();
  // what went out today; requests refused in local only are counted apart
  const todays = entries.filter((e) => new Date(e.t).toDateString() === today);
  const sent = todays.filter((e) => !e.blocked), refused = todays.length - sent.length;
  $("network-summary").textContent = t("network.summary", {
    services: new Set(sent.map(serviceName)).size, calls: sent.length, size: kB(sum(sent)) || "0 B" })
    + (refused ? ` · ${t("network.summary.blocked", { count: refused })}` : "");
  if (!entries.length) { list.append(el("p", { className: "small", textContent: t("network.empty") })); return; }
  const days = groupBy([...entries].reverse(), (e) => new Date(e.t).toDateString());
  let first = true;
  for (const [day, dayEntries] of days) {
    const dayBox = el("details", { open: first },
      el("summary", {}, new Date(dayEntries[0].t).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }),
        el("span", { className: "count", textContent: `${dayEntries.length} · ${kB(sum(dayEntries))}` })));
    first = false;
    const services = [...groupBy(dayEntries, serviceName)].sort((a, b) => b[1].length - a[1].length);
    for (const [name, calls] of services) {
      const hosts = [...new Set(calls.map((e) => e.host))].join(", ");
      const who = [...new Set(calls.map((e) => e.who))].join(", ");
      const stopped = calls.filter((e) => e.blocked).length;
      const count = `${calls.length - stopped} · ${kB(sum(calls))}` + (stopped ? ` · 🛡 ${stopped}` : "");
      const box = el("details", {},
        el("summary", { title: hosts }, name, el("span", { className: "count", textContent: count })),
        el("p", { className: "small", textContent: `${hosts} – ${t("network.who")}: ${who}` }));
      const table = el("table");
      for (const e of calls.slice(0, 200)) {
        table.append(el("tr", {},
          el("td", { textContent: new Date(e.t).toLocaleTimeString() }),
          el("td", { textContent: e.who }),
          e.blocked   // refused in local only: never sent
            ? el("td", { textContent: `${e.method} 🛡 ${t("network.blocked")}`, className: "blocked" })
            : el("td", { textContent: `${e.method} ${e.status || "–"}`, className: e.status && e.status < 400 ? "" : "fail" }),
          el("td", { textContent: kB(e.bytes) })));
      }
      box.append(table);
      dayBox.append(box);
    }
    list.append(dayBox);
  }
}

function download(name, type, text) {
  const a = el("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

let networkEntries = [];
$("menu-network").onclick = async () => {
  returnTo.set("network", "where");
  screenView?.display?.closePage();   // from where Emkay hears and thinks: back to it when closed
  $("network").hidden = false;
  networkEntries = await call("net_log").catch(() => []);
  renderNetwork(networkEntries);
};
$("network-json").onclick = () => download("emkay-network.json", "application/json",
  JSON.stringify(networkEntries, null, 1));
$("network-csv").onclick = () => download("emkay-network.csv", "text/csv",
  ["time,host,kind,service,who,method,status,bytes",
   ...networkEntries.map((e) => [new Date(e.t).toISOString(), e.host, e.kind ?? "", e.service, e.who, e.method, e.status, e.bytes ?? ""]
     .map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))].join("\n"));
// two taps to clear: the first asks, the second clears (no dialogs here)
$("network-clear").onclick = async () => {
  const button = $("network-clear");
  if (!button.dataset.armed) {
    button.dataset.armed = "1";
    button.textContent = t("network.clear.sure");
    setTimeout(() => { delete button.dataset.armed; button.textContent = t("network.clear"); }, 4000);
    return;
  }
  delete button.dataset.armed;
  button.textContent = t("network.clear");
  await call("net_clear");
  networkEntries = [];
  renderNetwork(networkEntries);
};
$("network-close").onclick = () => closeView("network");

// ------------------------------------------------------- skills from GitHub
/**
 * A skill straight from its GitHub repo (emkay-voice/emkay#49): a link or QR
 * code (Emkay Dev's "Send to my Emkay", dev.emkay.ai's gallery) opens
 * app.emkay.ai/?install=github:owner/repo[@ref]. Nothing installs on the
 * link's say-so: this card shows the repo and says plainly that the store has
 * not tested it, and only the Install button installs it, through ovos-core's
 * installer like a store skill (`git+https://github.com/...`, which the
 * browser's pip builds itself, github.py). The same card lists what came from
 * GitHub, to update (the newest commit) or remove.
 */
let ghOffered = null;
async function openGithub(offer = null) {
  $("menu").hidden = true;
  $("github").hidden = false;
  $("gh-offer").hidden = !offer;
  $("gh-status").hidden = true;
  $("gh-note").hidden = true;
  $("gh-detail").hidden = true;
  $("gh-install").disabled = false;
  ghOffered = offer;
  if (offer) {
    const name = `${offer.owner}/${offer.repo}${offer.ref ? ` @ ${offer.ref}` : ""}`;
    $("gh-repo").textContent = name;
    $("gh-repo").href = `https://github.com/${offer.owner}/${offer.repo}`;
    $("gh-about").textContent = "";
    $("gh-facts").textContent = t("gh.by", { owner: offer.owner });
    const info = await call("gh_info", { owner: offer.owner, repo: offer.repo }).catch(() => ({ error: 0 }));
    if (ghOffered !== offer) return;
    if (info.error) {
      $("gh-about").textContent = t(info.error === 404 ? "gh.notfound" : "gh.unreachable");
      $("gh-install").disabled = info.error === 404;
    } else {
      $("gh-about").textContent = info.about;
      const when = info.pushed ? new Date(info.pushed).toLocaleDateString(document.documentElement.lang || undefined,
        { day: "numeric", month: "long", year: "numeric" }) : "";
      const license = info.license && info.license !== "NOASSERTION" ? info.license : "";
      $("gh-facts").textContent = [t("gh.by", { owner: info.owner }), when && t("gh.updated", { when }),
        info.stars ? `★ ${info.stars}` : "", license].filter(Boolean).join(" · ");
    }
  }
  await renderGithubList();
}

async function renderGithubList() {
  const list = $("gh-list");
  const items = await call("gh_installed").catch(() => []);
  list.replaceChildren();
  if (!items.length) {
    if (!ghOffered) list.append(el("p", { className: "small", textContent: t("gh.empty") }));
    return;
  }
  list.append(el("p", { className: "small", textContent: t("menu.github.hint") }));
  for (const d of items) {
    const where = d.url.replace(/^https:\/\/github\.com\//, "");
    const update = el("button", { className: "secondary", textContent: t("gh.update") });
    const remove = el("button", { className: "secondary", textContent: t("gh.remove") });
    const note = $("gh-note");
    // a repository can go away (deleted, made private) or be archived by its
    // owner – e.g. a skill from dev.emkay.ai's gallery: the copy here keeps
    // working, and this says so instead of a bare "failed"
    update.onclick = () => ghRun(update, note, async () => {
      const [owner, repo] = where.split("/");
      const info = await call("gh_info", { owner, repo }).catch(() => ({ error: 0 }));
      if (info.error === 404) return { ok: false, gone: true };
      const r = await call("gh_install", { spec: ghPip({ ...ghSpec(d.url), ref: d.ref || "" }) });
      return { ...r, archived: !!info.archived };
    }, async (r) => {
        const now = (await call("gh_installed").catch(() => [])).find((x) => x.name === d.name);
        const said = now && now.commit === d.commit ? t("gh.uptodate") : t("gh.updated_ok");
        return r.archived ? `${said} ${t("gh.archived")}` : said;
      });
    // two taps to remove, as the network log's Clear (no dialogs here)
    remove.onclick = () => {
      if (!remove.dataset.armed) {
        remove.dataset.armed = "1";
        remove.textContent = t("gh.remove.sure");
        setTimeout(() => { delete remove.dataset.armed; remove.textContent = t("gh.remove"); }, 4000);
        return;
      }
      ghRun(remove, note, () => call("gh_remove", { name: d.name }), () => t("gh.removed"));
    };
    const link = el("a", { href: d.url, target: "_blank", rel: "noopener", textContent: where });
    list.append(el("div", { className: "gh-item" },
      el("b", { textContent: d.skills?.[0] || d.name }),
      el("span", { className: "small" }, link, ` · ${(d.commit || "").slice(0, 7)}`),
      el("div", { className: "row" }, update, remove)));
  }
}

/** Run an install/update/removal from a button, saying how it went. */
async function ghRun(button, note, run, okText) {
  const buttons = $("github").querySelectorAll("button");
  buttons.forEach((b) => { b.disabled = true; });
  note.hidden = false;
  note.className = "gh-status";
  note.textContent = t("gh.working");
  let r;
  try { r = await run(); } catch (e) { r = { ok: false, error: String(e), detail: "" }; }
  buttons.forEach((b) => { b.disabled = false; });
  const said = r.ok ? await okText(r) : r.gone ? t("gh.gone") : `${t("gh.failed")} ${r.error || ""}`.trim();
  note.textContent = said;
  note.className = `gh-status ${r.ok ? "ok" : "fail"}`;
  if (!r.ok && r.detail) {
    $("gh-detail").hidden = false;
    $("gh-detail").querySelector("pre").textContent = r.detail;
  }
  if (r.ok) await renderGithubList();
  return r;
}

$("gh-install").onclick = async () => {
  if (!ghOffered) return;
  const r = await ghRun($("gh-install"), $("gh-status"), () => call("gh_install", { spec: ghPip(ghOffered) }), () => t("gh.done"));
  if (r.ok) $("gh-install").hidden = true;
};
$("gh-link").onsubmit = (e) => {
  e.preventDefault();
  const spec = ghSpec($("gh-link-text").value);
  if (!spec) { $("gh-link-text").setCustomValidity(t("gh.bad_link")); $("gh-link-text").reportValidity(); return; }
  $("gh-link-text").setCustomValidity("");
  $("gh-link-text").value = "";
  $("gh-install").hidden = false;
  openGithub(spec);
};
$("gh-link-text").oninput = () => $("gh-link-text").setCustomValidity("");
// -------------------------------------------------------------- Emkay Dev
/**
 * Emkay Dev (#339): skills from GitHub, the terminal and the log on the
 * screen, for developers – its own ⚙ entry, off until switched on in About
 * (a visible switch, no secret taps). It turns on by itself the first time a
 * skill comes from GitHub, Blocks or Code (a dev Emkay, ?install=github:, or
 * one already installed from GitHub). Installing that way works either way.
 */
// localStorage "emkay.dev": "1" when on, "0" when switched off (a function
// declaration, so a GitHub link handled early can turn it on too)
function devKey() { return "emkay.dev"; }
function emkayDevOn() { try { return localStorage.getItem(devKey()) === "1"; } catch { return false; } }
function setEmkayDev(on) {
  try { localStorage.setItem(devKey(), on ? "1" : "0"); } catch {}
  showEmkayDev();
}
function showEmkayDev() {
  $("about-dev").closest(".menu-dev").hidden = !brain.can.install;
  $("about-dev").checked = emkayDevOn();
  $("menu-emkay-dev").hidden = !(brain.can.install && emkayDevOn());
}
// turned on by itself only once: switched off afterwards, it stays off
function emkayDevFirst() {
  let asked = null;
  try { asked = localStorage.getItem(devKey()); } catch {}
  if (asked === null) setEmkayDev(true);
}
if (devMode) emkayDevFirst();
if (brain.can.install) call("gh_installed").then((l) => { if (l?.length) emkayDevFirst(); }).catch(() => {});
showEmkayDev();
$("about-dev").onchange = () => setEmkayDev($("about-dev").checked);
/**
 * One of Emkay's own cards as a page on the screen (#373), like the panel's: its entries move into the page while
 * it is shown and back when it closes; the card itself is never shown. For what only Emkay has – the whole Emkay in
 * this browser, its developer tools, What happened?, where it hears – and no control panel page could do.
 * Under ⚙ (‹ back to it) by default; `own`, a page of its own (from a corner).
 */
function cardAsPage(id, title, card, { extra = [], own = false, closed = null } = {}) {
  const nodes = [...$(card).querySelector(".menu-card").children]
    .filter((n) => !n.matches(".card-x, .card-title, .card-head, h2"));
  const marks = nodes.map((n) => { const m = document.createComment(id); n.before(m); return m; });
  // in the look of the panel's pages (ovos-gui-web's list rows): the card's entries dressed as rows while they are
  // here, as they were when they go back
  const box = document.createElement("div");
  box.className = "cp-menu emkay-own-page";
  const list = document.createElement("div");
  list.className = "cp-list";
  const undo = [];
  const dress = (n, cls) => { if (n && !n.classList.contains(cls)) { n.classList.add(cls); undo.push(() => n.classList.remove(cls)); } };
  const rest = [];
  for (const n of nodes) {
    if (!n.matches("button.menu-item")) { rest.push(n); continue; }
    dress(n, "cp-row");
    dress(n.querySelector(":scope > img"), "cp-img");
    dress(n.querySelector(":scope > span"), "cp-row-text");
    dress(n.querySelector("b"), "cp-name");
    dress(n.querySelector("small"), "cp-from");
    const go = document.createElement("span");
    go.className = "cp-go";
    go.setAttribute("aria-hidden", "true");
    go.textContent = "›";
    n.append(go);
    undo.push(() => go.remove());
    list.append(n);
  }
  if (list.childElementCount) box.append(list);
  box.append(...rest, ...extra);
  $("menu").hidden = true;
  const back = () => {
    closed?.();
    undo.forEach((f) => f());
    nodes.forEach((n, i) => marks[i].replaceWith(n));
  };
  if (own) screenView.display.showPage(box, { id, title, closeLabel: t("close"), onClose: back });
  else panelOnScreen.show(id, title, [], box, back);
}

$("menu-emkay-dev").onclick = () => {
  terminal.refresh($("menu-terminal"));
  if (panelOnScreen.can()) return cardAsPage("emkay-dev", t("menu.emkaydev"), "emkay-dev");
  openFromMenu("emkay-dev", () => { $("emkay-dev").hidden = false; });
};
$("emkay-dev-close").onclick = () => closeView("emkay-dev");

// Backup & share (#339): the whole Emkay saved and back, and a setup link
$("menu-backup").onclick = () => {
  if (panelOnScreen.can()) return cardAsPage("backup", t("menu.backup"), "backup");
  openFromMenu("backup", () => { $("backup").hidden = false; });
};
$("backup-close").onclick = () => closeView("backup");

$("menu-github").onclick = () => {
  $("emkay-dev").hidden = true;
  returnTo.set("github", returnTo.get("emkay-dev") ? "emkay-dev" : "menu");
  returnTo.delete("emkay-dev");
  $("gh-install").hidden = false;
  openGithub();
};
$("github-close").onclick = () => { ghOffered = null; closeView("github"); };

// Emkay Terminal (terminal.js, #305): a shell into the Emkay that's running,
// for developers too, so under Emkay Dev; behind the settings lock, turned on once
const terminal = createTerminal({ call, on: (k, fn) => brain.on(k, fn), t, lock, can: !!brain.can.install });
// Emkay Dev → "This Emkay on the map": OVOS Atlas' map with only what is installed here – the atlas'
// #only=, #title= and &bare=1. The list is after the #, so it is never sent to a server.
const ATLAS_MAP = "https://emkay.ai/atlas/";
async function openAtlas(turn = null) {
  const names = await call("atlas_names").catch(() => []);
  const hash = new URLSearchParams({ only: names.join(","), title: t("atlas.mine"), bare: "1" });
  if (ovosLang) hash.set("lang", ovosLang);
  if (turn) hash.set("turn", atlasTurn(turn));
  $("atlas-frame").src = `${ATLAS_MAP}#${hash}`;
  $("atlas").hidden = false;
}
/** A sentence from the x-ray (ovos.xray.turn), for the atlas' #turn=: only what the map draws, as base64url. */
function atlasTurn(x) {
  const keep = {
    heard: { text: x.heard?.text || "", lang: x.heard?.lang || ovosLang || "" },
    pipeline: x.pipeline || [],
    stages: (x.stages || []).map((s) => ({ id: s.id, result: s.result,
      ...(s.match ? { match: { skill_id: s.match.skill_id, intent: s.match.intent, conf: s.match.conf } } : {}) })),
    winner: x.winner || null,
    said: (x.said || []).map((s) => String(s).replace(/<[^>]*>/g, "")).slice(0, 2),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(keep));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
$("menu-atlas").onclick = () => {
  $("emkay-dev").hidden = true; returnTo.delete("emkay-dev");     // as the log and the terminal do
  void openAtlas();
};
$("atlas-close").onclick = () => { $("atlas").hidden = true; $("atlas-frame").removeAttribute("src"); };
$("menu-terminal").onclick = () => terminal.start(() => { $("emkay-dev").hidden = true; returnTo.delete("emkay-dev"); });
$("menu-save-whole").onclick = () => { $("backup").hidden = true; returnTo.delete("backup");
  wholeEmkay.save({ call, t, lock, say: (s) => caption(s, null, 9000) }).catch((e) => console.warn("[emkay] save whole", e)); };
$("menu-restore-whole").onclick = () => { $("backup").hidden = true; returnTo.delete("backup");
  wholeEmkay.restore({ call, t, lock, say: (s) => caption(s, null, 9000) }).catch((e) => console.warn("[emkay] restore", e)); };
$("menu-share-setup").onclick = () => { $("backup").hidden = true; returnTo.delete("backup"); shareSetup().catch((e) => console.warn("[emkay] share setup", e)); };

// --------------------------------------------------------- what happened
// What Emkay heard, who answered, what it said and sent, live (activity.js,
// #50); it follows the bus from the start, so the last questions are there.
// Opened from the top left corner, or by a tap on the line under the face.
const activity = createActivity({ on: (k, fn) => brain.on(k, k === "activity" ? oneName(fn) : fn), call, t, $, el });
function openActivity() {
  // the OVOS in this browser, or the house, says what happened; a page on the screen, as Emkay's other pages are
  if (!brain.can.activity || !screenView?.display) return;
  cardAsPage("activity", t("act.title"), "activity", { own: true, closed: () => activity.hide() });
  activity.show();
}
$("caption").classList.toggle("tappable", !!brain.can.activity);
$("caption").onclick = () => openActivity();

// The x-ray (AI Teacher, depth 1): how Emkay understood a sentence, step by
// step (xray.js, ovos-xray). From What happened?, or when a
// skill asks (ovos.xray.show). Only the OVOS in this browser has one.
const xray = createXray({ call, t, $, el, privacy, map: (x) => void openAtlas(x) });
$("activity-xray").hidden = !brain.can.xray;   // again after boot: a device says so then (start)
$("activity-xray").onclick = () => {
  screenView?.display?.closePage();   // What happened? goes (its close hides the view), the x-ray comes
  xray.show();
};

window.emkay = { readiness: () => readiness.state(), whole: wholeEmkay, installFromStore, lock, setUpLike, call, mic, speaker, media, localMedia, wake, room, activity, privacy, toScreen, xray, terminal, sound, releaseMic,
  stt: () => sttModule,
  // the whole control panel in its frame, as "All settings" opens it (the probes; ⚙ draws the menu on the screen)
  panel: (page = "") => openPanel(page) };
