// Emkay – the new visage's websockets, inside its frame (web/visage2/).
//
// ovos-gui-visage's web build connects, relative to its page, to
//   core  the OVOS messagebus
//   gui   ovos-gui's legacy GUI socket (after mycroft.gui.port on the bus)
//   gui1  the GUI-1 adapter (ovos-gui-plugin-visage), probed first
// On a device its nginx sidecar proxies those to OVOS. Here OVOS runs in the
// Emkay page's worker, so this script, loaded before Flutter starts, makes
// WebSocket hand those three URLs to EmkaySocket, which talks to the parent
// page (app.js: window.emkayVisage2). gui1 fails at once, so the app's
// `auto` protocol falls back to legacy, as it does on a device without the
// adapter. Any other URL gets the browser's own WebSocket.
//
// EmkaySocket is made in this frame, with this frame's EventTarget, Event
// and MessageEvent, so the app's checks on the events it gets hold.
(() => {
  const host = parent !== window ? parent.emkayVisage2 : null;
  if (!host) return;   // opened on its own: nothing to talk to
  const Native = window.WebSocket;
  const ROUTES = /\/(core|gui1?)$/;

  // The page showing, from ovos-gui's legacy protocol – the same reading as
  // visage's lib/state/gui_state.dart, cut down to what the taps need.
  const ACTIVE = "mycroft.system.active_skills";
  const IDLE = "ovos-skill-homescreen.openvoiceos";
  // Pages with controls of their own, as visage's router names them.
  const CONTROL_SKILLS = /^(ovos\.common_play|ovos-skill-alerts\.openvoiceos)$/;
  const CONTROL_TEMPLATES = new Set([
    "list", "grid", "html", "url", "audio_player", "video_player", "media_player",
    "timer", "confirm", "select", "input", "inputbox",
  ]);
  // Legacy names for those templates (visage's template_names.dart).
  const ALIASES = {
    htmlframe: "html", urlframe: "url", audioplayer: "audio_player",
    videoplayer: "video_player", mediaplayer: "media_player",
  };
  const template = (page) => {
    const name = String(page).split("/").pop().replace(/\.qml$/i, "");
    const bare = (name.startsWith("SYSTEM_") ? name.slice(7) : name).toLowerCase();
    return name.startsWith("SYSTEM_") || /\.qml$/i.test(page) ? ALIASES[bare] || bare : null;
  };
  const screen = {
    reset() { this.active = []; this.pages = {}; this.focus = {}; this.last = null; },
    hear(raw) {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      const ns = m.namespace, at = m.position | 0, n = m.items_number || 1;
      switch (m.type) {
        case "mycroft.session.list.insert":
          if (ns === ACTIVE) {
            const ids = (m.data || []).map((i) => i.skill_id);
            this.active.splice(at, 0, ...ids);
            this.last = ids[ids.length - 1];
          }
          break;
        case "mycroft.session.list.move":
          if (ns === ACTIVE) this.active.splice(m.to, 0, ...this.active.splice(m.from, n));
          break;
        case "mycroft.session.list.remove":
          if (ns === ACTIVE) for (const id of this.active.splice(at, n)) delete this.pages[id];
          break;
        case "mycroft.gui.list.insert": {
          // ovos-gui moves a namespace to the front before its first pages
          // without saying so (gui_state.dart's _pagesInsert)
          const pages = (this.pages[ns] ||= []);
          const i = this.active.indexOf(ns);
          if (!pages.length && i > 0 && ns !== this.last) this.active.unshift(...this.active.splice(i, 1));
          pages.splice(at, 0, ...(m.data || []).map((p) => p.page ?? p.url));
          break;
        }
        case "mycroft.gui.list.move":
          if (this.pages[ns]) this.pages[ns].splice(m.to, 0, ...this.pages[ns].splice(m.from, n));
          break;
        case "mycroft.gui.list.remove":
          this.pages[ns]?.splice(at, n);
          break;
        case "mycroft.events.triggered":
          if (m.event_name === "page_gained_focus") this.focus[ns] = m.data?.number | 0;
      }
    },
    /** What is showing: whether it has controls of its own, and whether the skill has pages to swipe between. */
    shown() {
      for (const ns of [...this.active, IDLE]) {
        const pages = this.pages[ns];
        if (!pages?.length) continue;
        const page = pages[Math.min(this.focus[ns] | 0, pages.length - 1)];
        const t = template(page);
        return {
          controls: ns !== IDLE && (CONTROL_SKILLS.test(ns) || CONTROL_TEMPLATES.has(t)),
          pages: pages.length > 1,
        };
      }
      return { controls: false, pages: false };
    },
  };
  screen.reset();

  class EmkaySocket extends EventTarget {
    constructor(url) {
      super();
      this.url = String(url);
      this.route = new URL(this.url, location.href).pathname.match(ROUTES)[1];
      this.readyState = 0;
      this.protocol = "";
      this.extensions = "";
      this.bufferedAmount = 0;
      this.binaryType = "blob";
      this.onopen = this.onmessage = this.onerror = this.onclose = null;
      this.listener = (raw) => {
        if (this.readyState !== 1) return;
        if (this.route === "gui") screen.hear(raw);
        this.fire(new MessageEvent("message", { data: raw }));
      };
      setTimeout(() => this.connect(), 0);
    }
    fire(event) {
      this.dispatchEvent(event);
      this["on" + event.type]?.call(this, event);
    }
    async connect() {
      if (this.route === "gui1") return this.fail();   // no GUI-1 adapter (yet)
      await host.ready;                                 // OVOS is up
      // the bus forwards everything from here on, before the app may speak
      if (this.route === "core") await host.call("core_open", { open: true });
      if (this.readyState !== 0) return;
      this.readyState = 1;
      if (this.route === "gui") screen.reset();          // ovos-gui replays its state to a new socket
      host.subscribe(this.route, this.listener);
      this.fire(new Event("open"));
    }
    fail() {
      this.readyState = 3;
      this.fire(new Event("error"));
      this.fire(new CloseEvent("close", { code: 1006, wasClean: false }));
    }
    send(data) {
      if (this.readyState !== 1) throw new DOMException("WebSocket is not open", "InvalidStateError");
      const raw = typeof data === "string" ? data : new TextDecoder().decode(data);
      if (this.route === "core") return void host.call("core_send", { raw });
      // the GUI socket: ovos-gui's GUIWebsocketHandler.on_message, and on the
      // app's hello the state replay a new connection gets in its open()
      host.call("gui_message", { raw });
      if (JSON.parse(raw).type === "mycroft.gui.connected") host.call("gui_sync");
    }
    close(code = 1000, reason = "") {
      if (this.readyState >= 2) return;
      this.readyState = 3;
      host.unsubscribe(this.route, this.listener);
      if (this.route === "core") host.call("core_open", { open: false });
      this.fire(new CloseEvent("close", { code, reason, wasClean: true }));
    }
  }
  for (const [k, v] of Object.entries({ CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })) {
    EmkaySocket[k] = v;
    EmkaySocket.prototype[k] = v;
  }

  // Tap-to-talk, as on the old visage, where the whole screen was the button
  // (app.js). The frame gets the taps, so it hands them on – but only where
  // visage has no controls of its own (#279): on the face and the resting
  // screen, and on pages that only show something. On timers, alarms, media,
  // lists, choices, input boxes and web pages a tap is visage's. Until visage
  // starts listening itself when the face is tapped
  // (OscillateLabsLLC/ovos-gui-visage#51), the shim keeps track of the page
  // showing from what ovos-gui sends the frame, as visage's gui_state.dart does.
  // A swipe sideways goes back, like a phone's back gesture (#8): a page of the
  // skill before, or the homescreen (ovos-gui's global back) – except where
  // the skill has more pages, which visage swipes between itself.
  let down = null;
  addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, t: e.timeStamp }; }, true);
  addEventListener("pointerup", (e) => {
    const d = down;
    down = null;
    if (!d) return;
    const shown = screen.shown();
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (Math.abs(dx) > 80 && Math.abs(dy) < Math.abs(dx) / 2 && e.timeStamp - d.t < 800) {
      if (!shown.pages) host.back?.();
      return;
    }
    if (e.timeStamp - d.t > 500 || Math.hypot(dx, dy) > 12) return;  // a drag
    if (!shown.controls) host.tap?.();
  }, true);

  // An HTML page (SYSTEM_HtmlFrame, SYSTEM_UrlFrame) is an iframe of its own
  // inside visage, from another origin, so its taps never reach the listener
  // above. A page that only shows something – hygge's screensaver – asks for
  // listening itself, with the bus message that starts it:
  //   parent.postMessage({ type: "mycroft.mic.listen" }, "*")
  // Only from a frame inside visage, and only that message.
  addEventListener("message", (e) => {
    if (e.data?.type !== "mycroft.mic.listen") return;
    for (let i = 0; i < frames.length; i++) if (frames[i] === e.source) return host.tap?.();
  });

  window.WebSocket = new Proxy(Native, {
    construct(target, args) {
      const path = new URL(String(args[0]), location.href).pathname;
      return ROUTES.test(path) ? new EmkaySocket(args[0]) : new target(...args);
    },
  });
})();
