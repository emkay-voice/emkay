// Emkay – the device brain (#384): Emkay's page on a machine where OpenVoiceOS
// already runs natively – a Mycroft Mark II or a Raspberry Pi with Emkay's
// image (emkay-voice/emkay-bootable), or a PC with OVOS. No Pyodide, no
// worker, no models in the browser: the listener, the wake word, the voice,
// PHAL (buttons, LED ring), ovos-gui and the control panel are the device's.
// The page is the screen: the face, Emkay's menus, touch.
//
//   the bus       ws://<host>:8181/core          (?bus= for another)
//   the screen    ovos-gui's socket, at the port it gives ovos-gui-web
//                 (mycroft.gui.port, as any GUI client)
//   the panel     the device's ovos-control-panel, behind the same server
//                 as the page (/emkay-device.json "panel", default ovos-panel/),
//                 so the page and the panel share an origin
//
// What the device is, and which brains it offers, it says in
// /emkay-device.json from the server that serves the page (bootable's screen
// server, 127.0.0.1:8099):
//   {"device": "Mycroft Mark II", "name": "emkay-7942", "lang": "da-dk",
//    "brains": ["hivemind", "homeassistant"], "think": "http://127.0.0.1:8080",
//    "panel": "ovos-panel/"}
// When another brain thinks for the device, the device switches itself (the
// house through emkay-house, Home Assistant through Linux Voice Assistant);
// this page keeps talking to the local bus, whoever thinks.

import { busActivity } from "./bus-activity.js";

/** Where the device's bus and panel are. */
export function deviceUrls(device = {}) {
  const host = location.hostname || "127.0.0.1";
  const qs = new URLSearchParams(location.search);
  // "ovos-panel/" and "/panel/" both mean a path on this origin (a leading / would make "//panel/…")
  const panel = String(device.panel || "ovos-panel/").replace(/^\/+/, "");
  return {
    bus: qs.get("bus") || device.bus || `ws://${host}:8181/core`,
    host,
    panel: panel.endsWith("/") ? panel : `${panel}/`,
  };
}

/** /emkay-device.json from the server that serves the page; {} when there is none (an OVOS on a PC). */
export async function deviceInfo_() {
  try {
    const r = await fetch("/emkay-device.json", { cache: "no-cache" });
    return r.ok ? await r.json() : {};
  } catch {
    return {};
  }
}

/**
 * A WebSocket that comes back when it goes (the device restarts a service).
 * `onRaw` gets every message as the JSON string; `onOpen` each time it opens.
 */
function socket(url, onRaw, onOpen = () => {}) {
  let ws = null, closed = false, wait = 1000;
  const queue = [];
  const open = () => new Promise((resolve) => {
    ws = new WebSocket(url);
    ws.onopen = () => {
      wait = 1000;
      while (queue.length) ws.send(queue.shift());
      onOpen();
      resolve(true);
    };
    ws.onmessage = (e) => onRaw(typeof e.data === "string" ? e.data : "");
    ws.onclose = () => {
      if (closed) return;
      setTimeout(() => open(), wait);
      wait = Math.min(wait * 2, 15000);
      resolve(false);
    };
    ws.onerror = () => {};
  });
  return {
    open,
    send(raw) { if (ws?.readyState === WebSocket.OPEN) ws.send(raw); else queue.push(raw); },
    close() { closed = true; ws?.close(); },
  };
}

/** @returns {import("./brain.js").Brain} */
export function createDeviceBrain() {
  const handlers = new Map();          // kind -> Set of fn(data)
  const busListeners = new Set();      // fn(raw bus message)
  const fire = (kind, data = {}) => { for (const fn of handlers.get(kind) || []) fn({ kind, ...data }); };
  let device = {}, urls = deviceUrls(), lang = "en-us";
  let gui = null;                      // ovos-gui's socket, once it has given ovos-gui-web its port
  const guiWaiting = [];               // GUI messages before that

  // What happened to a question (activity.js): the device's own bus says it all, heard or typed,
  // as the bus echoes the page's own messages back (bus-activity.js)
  const activity = busActivity(fire);
  /** Answers asked for on the device's bus (request()): message type -> resolvers, oldest first. */
  const waiting = new Map();

  const core = socket(urls.bus, (raw) => {
    for (const fn of busListeners) fn(raw);
    fire("core", { payload: raw });
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    activity(m);
    const type = String(m.type || "");
    if (waiting.get(type)?.length) waiting.get(type).shift()(m.data || {});
    // the x-ray's sentences, and a skill opening or closing its screen (xray.js); the rest the device does itself
    if (type.startsWith("ovos.xray.") && !type.endsWith(".response")) fire("bus", { payload: raw });
    // ovos-gui answers a GUI client's hello with the port to connect to, as for any GUI client
    if (m.type === "mycroft.gui.port" && (!m.data?.gui_id || m.data.gui_id === "ovos-gui-web")) openGui(m.data?.port);
  });

  function openGui(port) {
    gui?.close();
    gui = socket(`ws://${urls.host}:${port || 18181}/gui`, (raw) => fire("gui", { payload: raw }));
    gui.open();
    while (guiWaiting.length) gui.send(guiWaiting.shift());
  }

  const emit = (type, data = {}, context = {}) => {
    core.send(JSON.stringify({ type, data, context: { source: "emkay.screen", destination: ["skills"], ...context } }));
    return Promise.resolve(true);
  };

  /** Asks the device's bus, and waits for `<type>.response`: its data, or null after `ms`. */
  function request(type, data = {}, ms = 5000) {
    return new Promise((resolve) => {
      const key = `${type}.response`;
      const done = (d) => { clearTimeout(timer); resolve(d); };
      const timer = setTimeout(() => {
        const list = waiting.get(key) || [];
        if (list.includes(done)) list.splice(list.indexOf(done), 1);
        resolve(null);
      }, ms);
      if (!waiting.has(key)) waiting.set(key, []);
      waiting.get(key).push(done);
      emit(type, data);
    });
  }

  /** A question typed or tapped on the screen: to the device's OVOS, as if it was heard. */
  const ask = (text) => emit("recognizer_loop:utterance", { utterances: [text], lang });

  /** The panel's own answer for a request of the panel's pages (the Service Worker, sw.js): from the device's
   * panel behind the same server. The browser keeps the panel's cookie itself, the same origin. */
  async function panelRequest({ method, path, query, headers, body }) {
    const h = new Headers();
    for (const [k, v] of headers || []) {
      try { h.append(k, v); } catch {}   // the browser's own (cookie, sec-*) it sets itself
    }
    const r = await fetch(`/${urls.panel}${String(path).replace(/^\//, "")}${query ? `?${query}` : ""}`, {
      method, headers: h, body: body || undefined, credentials: "same-origin", redirect: "manual",
    });
    // a redirect (the sign-in page): the panel's own path, which sw.js puts under the frame's prefix
    if (r.type === "opaqueredirect") return { status: 303, headers: [["location", "/login"]], body: new Uint8Array() };
    return { status: r.status, headers: [...r.headers], body: new Uint8Array(await r.arrayBuffer()) };
  }

  /** The panel's sign-in state: signed out with a token set means locked. */
  async function panelStatus() {
    const r = await fetch(`/${urls.panel}api/status`, { credentials: "same-origin", cache: "no-store" });
    return r.ok ? r.json() : {};
  }

  const commands = {
    async boot() {
      fire("status", { key: "boot.loading" });
      device = await deviceInfo_();
      urls = deviceUrls(device);
      lang = String(device.lang || navigator.language || "en-us").toLowerCase();
      await core.open();
      // the x-ray: ovos-xray in the device's ovos-core answers (it isn't on every OVOS)
      can.xray = !!(await request("ovos.xray.ping", {}, 1500))?.available;
      fire("status", { key: "hivemind.connected", progress: 1, vars: { node: device.name || device.device || location.hostname } });
      return {
        brain: "device", device: device.device || null, name: device.name || null, lang,
        skills: [], site_langs: [lang], intent_langs: [lang], listener: {},
        // the device hears and speaks: the page has no ears and no voice (app.js start)
        stt_module: "device", ears: "device", wake_word: null, hotword: null, confirm_listening: false,
        speech: "device",
        privacy: { think: { what: "device" }, hear: { what: "device" }, voice: { what: "device" } },
        brains: Array.isArray(device.brains) ? device.brains : [],
        think: device.think || null,
      };
    },
    core_open: () => true,
    core_send: ({ raw }) => { core.send(raw); return true; },
    gui_message: ({ raw }) => {
      // the hello goes on the bus, as any GUI client's; ovos-gui answers with the port (above)
      if (/"type": ?"mycroft\.gui\.connected"/.test(raw)) { core.send(raw); return true; }
      if (gui) gui.send(raw); else guiWaiting.push(raw);
      return true;
    },
    gui_sync: () => true,              // ovos-gui replays its state to a new client itself
    say: ({ text }) => ask(text),
    heard_text: ({ text }) => ask(text),
    // a tap on the face: the device listens, with its own microphone
    record_begin: () => emit("mycroft.mic.listen"),
    listen: () => emit("mycroft.mic.listen"),
    panel_request: panelRequest,
    lock_state: async () => {
      const s = await panelStatus().catch(() => ({}));
      return s.signed_in === false || s.has_token ? "device" : "";
    },
    unlock: async ({ code }) => {
      const r = await fetch(`/${urls.panel}api/login`, {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: code }),
      }).catch(() => null);
      return !!r?.ok;
    },
    web_pages: () => [],
    res_file: () => null,
    sound_bytes: () => null,
    playback_started: () => true,
    playback_ended: () => true,
    wakeword: () => true,
    servers_meanwhile: () => null,
    privacy_page: () => null,
    // the x-ray screen (xray.js) asks the device's ovos-xray, as the worker asks its own
    xray_turns: async () => (await request("ovos.xray.turns"))?.turns || [],
    xray_code: async ({ turn, part }) => (await request("ovos.xray.code", { id: turn || "", part })) || { part, error: "gone" },
    xray_trace: async ({ turn }) => (await request("ovos.xray.trace", { id: turn || "" })) || { error: "none" },
    xray_record: async ({ on }) => !!(await request("ovos.xray.record", { on: !!on }))?.on,
    xray_meaning: async ({ sentence, others, lang: l }) =>
      (await request("ovos.xray.meaning", { sentence, others: others || null, lang: l || lang })) || { available: false },
  };

  /** What this brain offers beyond the bus (brain.js): the x-ray once the device has said it has one (boot). */
  const can = { panel: true, store: true, install: false, netlog: false, gui: true, activity: true, speech: false,
    xray: false };

  return {
    kind: "device",
    // the device's own control panel and its screen, the store ("Get" goes to the device's panel, which installs
    // there: pip on the device), What happened? and the x-ray (ovos-xray on the device); Emkay Dev (installing
    // straight from GitHub) and the network log come later (#384)
    can,
    async call(cmd, args = {}) {
      const f = commands[cmd];
      if (!f) throw new Error(`"${cmd}" is not there with the device brain`);
      return f(args);
    },
    on(kind, fn) {
      if (!handlers.has(kind)) handlers.set(kind, new Set());
      handlers.get(kind).add(fn);
    },
    emit,
    onMessage(fn) { busListeners.add(fn); },
    offMessage(fn) { busListeners.delete(fn); },
    stop() { core.close(); gui?.close(); },
  };
}
