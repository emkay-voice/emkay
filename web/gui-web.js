// Emkay – the screen: ovos-gui-web.
//
// ovos-gui-web (emkay-voice/ovos-gui-web, fetched by tools/fetch_gui_web.py) is a
// web-native OVOS GUI-1 client: the face is a pack drawn on a canvas, the
// GUI-1 templates are HTML. It runs in Emkay's own page, with no frame. The
// OVOS in the worker speaks ovos-gui's legacy GUI protocol, so the client's
// legacy bridge reads it, through window.emkayScreen in app.js: `gui` is
// ovos-gui's GUI stream and `core` the whole bus.

const FACE_KEY = "emkay.gui.face";
const SAVERS_KEY = "emkay.gui.savers";
const SPEECH_KEY = "emkay.gui.speech";
const SLEEP_KEY = "emkay.gui.sleep";
/** A face changed over the bus (ovos.face.set: a skill, Emkay Blocks' face blocks): kept for the next start. */
const FACE_SPEC_KEY = "emkay.gui.facespec";
function guiWebFaceSpec() {
  try { const s = JSON.parse(localStorage.getItem(FACE_SPEC_KEY) || "null"); return s && typeof s.preset === "string" ? s : undefined; } catch { return undefined; }
}

/**
 * Emkay's bedtime (⚙ → Screen): between `from` and `to` the face falls asleep (eyes shut, Zzz) once nothing has
 * happened for SLEEP_AFTER and nothing is on the screen – a screensaver such as hygge comes first. Anything heard,
 * said, played or touched wakes it. On, 22:00 to 06:00, unless changed.
 */
const SLEEP_AFTER = 10 * 60e3;
export function guiWebSleep() {
  const plain = { on: true, from: "22:00", to: "06:00" };
  try { return { ...plain, ...JSON.parse(localStorage.getItem(SLEEP_KEY) || "{}") }; } catch { return plain; }
}
/** "22:00" to "06:00" holds 23:30 and 05:00; "13:00" to "15:00" holds 14:00. */
export function inBedtime(now, from, to) {
  const m = (s) => { const [h, mm] = String(s).split(":").map(Number); return (h || 0) * 60 + (mm || 0); };
  const t = now.getHours() * 60 + now.getMinutes(), a = m(from), b = m(to);
  return a <= b ? t >= a && t < b : t >= a || t < b;
}
/** What counts as something happening on the bus: listening, speaking, an answer, music playing, a page. */
const AWAKE = /"type": ?"(recognizer_loop:|speak"|mycroft\.skill\.handler|ovos\.common_play\.playback_time|mycroft\.audio\.|gui\.page\.show|ovos\.utterance)/;

/** Show what is said (ovos-gui-web #5): off, long answers or always (default: in a speech bubble from the face). */
export const GUI_WEB_SPEECH = ["off", "long", "always"];
export function guiWebSpeech() {
  // speech bubbles on or off (⚙ → Screen): on, everything Emkay says comes in a bubble from the face, a short
  // answer written big. "long" (long answers only), from before, is on now too
  try { return localStorage.getItem(SPEECH_KEY) === "off" ? "off" : "always"; } catch { return "always"; }
}

/** Where Emkay's own buttons go in ovos-gui-web's shell, in order. */
const SHELL_PLACES = [["mic", "bottom"], ["keyboard", "bottom-right"]];

/** The faces ovos-gui-web brings, for ⚙ → Screen. */
export const GUI_WEB_FACES = [["emkay", "Emkay"], ["visage", "Visage"], ["mark1", "Mark 1"],
  // visage's other faces (ovos-gui-web's visage-styles pack)
  ["robot", "Robot"], ["buddy", "Buddy"], ["pod", "Pod"], ["camera", "Camera"], ["orbit", "Orbit"],
  ["led", "LED"], ["scanner", "Scanner"], ["retro", "Retro"], ["hybrid", "Hybrid"]];

export function guiWebFace() {
  try { return localStorage.getItem(FACE_KEY) || "emkay"; } catch { return "emkay"; }
}

/** Screensavers (hygge, the photo frame) in full screen with no face over them; on unless switched off in ⚙ → Screen. */
export function guiWebSaversFull() {
  try { return localStorage.getItem(SAVERS_KEY) !== "off"; } catch { return true; }
}

/**
 * The start screen's face: Emkay's own face from the first second, waiting – the highlight
 * spinning round its eyes, as the two rings did – so the screen after it is the same face, not a new one.
 * Stops drawing once the start screen has gone.
 */
export async function bootFace() {
  const box = document.querySelector("#boot .boot-face");
  if (!box) return;
  try {
    const lib = await import("./gui-web/ovos-gui-web.js");
    const canvas = document.createElement("canvas");
    box.classList.add("gui-web-face");
    // drawn beside the face in the page (index.html) first, then swapped in, so nothing blinks
    canvas.style.position = "absolute";
    canvas.style.visibility = "hidden";
    box.append(canvas);
    const face = await lib.faceOnly(canvas, guiWebFace());
    face.express("waiting");
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    canvas.style.position = canvas.style.visibility = "";
    box.replaceChildren(canvas);
    const boot = document.getElementById("boot");
    const gone = new MutationObserver(() => {
      if (!boot.hidden && boot.isConnected) return;
      face.controller.setMode("rest");
      gone.disconnect();
    });
    gone.observe(boot, { attributes: true, attributeFilter: ["hidden"] });
  } catch (e) {
    console.warn("[gui-web] start screen face", e);
  }
}

/** The pages skills bring (worker_main.web_pages): asked once at the start, then again every two minutes for
 * skills installed meanwhile. Null until known, and the page is then fetched to be sure. */
let pagesKnown = null, pagesAsked = 0;
function webPages(host) {
  if (Date.now() - pagesAsked > 120000) {
    pagesAsked = Date.now();
    host.call("web_pages", {}).then((l) => { pagesKnown = new Set(l || []); }).catch(() => {});
  }
  return pagesKnown;
}

/** `host` is window.emkayScreen. Resolves to the display (its setFace switches the face). */
export async function showGuiWeb(host, { light = false, onFacePicker, screen, corners = null, t, lang } = {}) {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "gui-web/ovos-gui-web.css";
  document.head.append(link);
  const lib = await import("./gui-web/ovos-gui-web.js");
  // which skills bring pages: asked now, and again once the skills are loaded
  webPages(host);
  host.subscribe("core", (raw) => {
    if (typeof raw === "string" && /"type": ?"(mycroft\.ready|mycroft\.skills\.initialized)"/.test(raw)) {
      pagesAsked = 0;
      webPages(host);
    }
  });

  const root = document.createElement("div");
  root.id = "gui-web";
  root.className = "gui-web";
  document.body.prepend(root);

  const gui = {
    onMessage: () => {}, onClose: () => {},
    deliver: (raw) => gui.onMessage(raw),
    async open() { await host.ready; host.subscribe("gui", gui.deliver); },
    send(raw) {
      host.call("gui_message", { raw });
      // the hello: ovos-gui replays its whole state to a new client (worker_main.gui_sync)
      if (JSON.parse(raw).type === "mycroft.gui.connected") host.call("gui_sync");
    },
    close() { host.unsubscribe("gui", gui.deliver); },
  };
  const core = {
    onMessage: () => {}, onClose: () => {},
    deliver: (raw) => core.onMessage(raw),
    async open() { await host.ready; await host.call("core_open", { open: true }); host.subscribe("core", core.deliver); },
    send(raw) { host.call("core_send", { raw }); },
    close() { host.unsubscribe("core", core.deliver); host.call("core_open", { open: false }); },
  };
  // the face sleeps when the room is dark (the light sensor, device.js) or it is bedtime and nothing happens
  let roomDark = self.emkayDark === true, sleptSent = false, lastAwake = Date.now();
  const sleepNow = () => {
    const bed = guiWebSleep();
    const shown = root.querySelector(".gui1-display.content");
    const bedtime = bed.on && inBedtime(new Date(), bed.from, bed.to) && Date.now() - lastAwake >= SLEEP_AFTER && !shown;
    const asleep = roomDark || bedtime;
    if (asleep === sleptSent) return;
    sleptSent = asleep;
    host.call("core_send", { raw: JSON.stringify({ type: "ovos.face.dark", data: { dark: asleep }, context: { source: "emkay.sleep" } }) });
  };
  const awake = () => { lastAwake = Date.now(); if (sleptSent && !roomDark) sleepNow(); };
  self.addEventListener("emkay-dark", (e) => { roomDark = e.detail; sleepNow(); });
  host.subscribe("core", (raw) => { if (typeof raw === "string" && AWAKE.test(raw)) awake(); });
  for (const ev of ["pointerdown", "keydown"]) document.addEventListener(ev, awake, { passive: true });
  setInterval(sleepNow, 30e3);
  host.ready.then(sleepNow);
  const bridge = new lib.LegacyBridge(gui, core, { hello: { type: "mycroft.gui.connected", gui_id: "ovos-gui-web", framework: "qt5" } });
  const display = lib.mount(root, {
    transport: () => bridge,
    face: guiWebFace(),
    captions: false,   // Emkay shows its own captions
    fullscreen: guiWebSaversFull(),
    faceSpec: guiWebFaceSpec(),
    // the control panel's Screen page (ovos-gui-web's own, ovos.gui-web.screen.*): Emkay keeps the settings (app.js)
    screen,
    onFaceChange: (spec) => {
      try {
        localStorage.setItem(FACE_SPEC_KEY, JSON.stringify(spec));
        localStorage.setItem(FACE_KEY, spec.preset);
      } catch {}
    },
    onFacePicker,
    // a skill's own web page (ovos-gui-web docs/PAGES.md): gui/web/<Page>.json in the skill, which ovos-gui
    // copies to its cache with the skill's other GUI folders; read from the worker (worker_main.res_file)
    pageSource: async (skill, page) => {
      // only a page a skill brings is fetched (the worker may be busy right then); the rest show at once
      const listed = await webPages(host);
      if (listed && !listed.has(`${skill}/${page}`)) return null;
      const bytes = await host.call("res_file", { path: `res/${skill}/web/${page}.json` }).catch(() => null);
      return bytes ? JSON.parse(new TextDecoder().decode(bytes)) : null;
    },
    speech: guiWebSpeech(),
    onTalk: () => host.tap?.(),
    // a swipe sideways over a page: back – the page before, or the face (#8)
    onBack: () => host.back?.(),
    // Emkay Light (#210): still frames
    motion: light ? "cut" : "full",
    onFault: (m) => console.warn("[gui-web]", m),
  });
  // Emkay's own buttons (the microphone, the keyboard) go into ovos-gui-web's shell places (#1): the page then measures the room they
  // take, instead of the fixed edges Emkay used to give it.
  for (const [id, slot] of SHELL_PLACES) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.classList.add("in-shell");
    display.shell.place(slot, el);
  }
  // the corners, as any distribution says them (ovos-gui-web's corners' spec, #13): chips and ⚙ in Emkay's words
  const cornersOn = corners ? lib.mountCorners(display, corners, { t, lang: lang?.() }) : null;
  // whether what Emkay says is seen in its speech bubble now: bubbles on, and no page in the way of them
  const surface = root.querySelector(".gui1-display");
  const bubbling = () => guiWebSpeech() !== "off" && !!surface && !(surface.classList.contains("content") && !surface.classList.contains("speaking-page"));
  let bubbles = bubbling(), bubblesListener = null;
  const bubblesNow = () => {
    if (bubbling() === bubbles) return;
    bubbles = !bubbles;
    bubblesListener?.(bubbles);
  };
  if (surface) new MutationObserver(bubblesNow).observe(surface, { attributes: true, attributeFilter: ["class"] });
  return {
    display,
    /** Whether what is said shows in a speech bubble now, and a listener for when that changes (dev.js: Emkay Blocks). */
    get bubbles() { return bubbles; },
    onBubbles(fn) { bubblesListener = fn; },
    /** The corners (ovos-gui-web mountCorners): `render()` draws them again in a new language. */
    corners: cornersOn,
    /** ovos-gui-web's library: the control panel's pages and menu drawn on the screen (app.js, panelOnScreen). */
    lib,
    setFace(name) {
      // a face chosen in ⚙ → Screen is the whole face: any parts a skill changed go
      try { localStorage.setItem(FACE_KEY, name); localStorage.removeItem(FACE_SPEC_KEY); } catch {}
      return display.setFace(name);
    },
    setSpeech(mode) {
      try { localStorage.setItem(SPEECH_KEY, mode); } catch {}
      display.setSpeech(mode);
      bubblesNow();
    },
    /** The map's tiles come from OpenStreetMap; kept off the internet ("only on this device"), a map is its place's name. */
    mapOnline(on) {
      lib.setMapTiles?.(on ? "https://tile.openstreetmap.org/{z}/{x}/{y}.png" : null);
    },
    setSleep(bed) {
      try { localStorage.setItem(SLEEP_KEY, JSON.stringify({ ...guiWebSleep(), ...bed })); } catch {}
      sleepNow();
    },
    setSaversFull(on) {
      try { on ? localStorage.removeItem(SAVERS_KEY) : localStorage.setItem(SAVERS_KEY, "off"); } catch {}
      display.setFullscreen(on);
    },
  };
}
