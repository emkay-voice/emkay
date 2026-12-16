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

/** Show what is said (ovos-gui-web #5): off, long answers (default) or always. */
export const GUI_WEB_SPEECH = ["off", "long", "always"];
export function guiWebSpeech() {
  try { const v = localStorage.getItem(SPEECH_KEY); return GUI_WEB_SPEECH.includes(v) ? v : "long"; } catch { return "long"; }
}

/** Where Emkay's own buttons go in ovos-gui-web's shell, in order. */
const SHELL_PLACES = [["happened", "top-left"], ["privacy-chip", "top-right"], ["menu-button", "top-right"],
  ["mic", "bottom"], ["keyboard", "bottom-right"]];

/** The faces ovos-gui-web brings, for ⚙ → Screen. */
export const GUI_WEB_FACES = [["emkay", "Emkay"], ["visage", "Visage"], ["mark1", "Mark 1"]];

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
export async function showGuiWeb(host, { light = false } = {}) {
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
  // the room's light (device.js): dark puts the resting face to sleep, light wakes it
  const dark = (on) => host.call("core_send", { raw: JSON.stringify({ type: "ovos.face.dark", data: { dark: on }, context: { source: "emkay.light" } }) });
  self.addEventListener("emkay-dark", (e) => dark(e.detail));
  if (self.emkayDark) host.ready.then(() => dark(true));
  const bridge = new lib.LegacyBridge(gui, core, { hello: { type: "mycroft.gui.connected", gui_id: "ovos-gui-web", framework: "qt5" } });
  const display = lib.mount(root, {
    transport: () => bridge,
    face: guiWebFace(),
    captions: false,   // Emkay shows its own captions
    fullscreen: guiWebSaversFull(),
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
  // Emkay's corners and buttons go into ovos-gui-web's shell places (#1): the page then measures the room they
  // take, instead of the fixed edges Emkay used to give it.
  for (const [id, slot] of SHELL_PLACES) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.classList.add("in-shell");
    display.shell.place(slot, el);
  }
  return {
    display,
    setFace(name) {
      try { localStorage.setItem(FACE_KEY, name); } catch {}
      return display.setFace(name);
    },
    setSpeech(mode) {
      try { localStorage.setItem(SPEECH_KEY, mode); } catch {}
      display.setSpeech(mode);
    },
    setSaversFull(on) {
      try { on ? localStorage.removeItem(SAVERS_KEY) : localStorage.setItem(SAVERS_KEY, "off"); } catch {}
      display.setFullscreen(on);
    },
  };
}
