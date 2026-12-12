// Emkay – Emkay Terminal's panel (#305): a shell into the Emkay that's running,
// for those who love one (emkay-voice/terminal).
//
// Not one of Emkay's defaults, and not offered on phones unless it is already
// there: under About Emkay, for developers, *Terminal* asks once to turn it on
// – which installs it like a skill – and it is behind the settings lock
// (lock.js), as a terminal can change Emkay's settings and install packages.
//
// The shell is Python in the worker (py/emkay_mobile/terminal.py); this only
// shows it: xterm.js (copied into the site's xterm/ by tools/build_site.py,
// loaded the first time the panel opens) sends the keys with term_input and
// writes what comes back as "term" messages. Emkay keeps running and
// listening behind the panel.
//
// On a wide screen the terminal is on the left and Emkay on the right, in a
// phone-wide column (#311), so you see and hear Emkay while you type; on a
// narrow one it is over Emkay. A button in the bar switches, and the choice
// is kept. The panel sits outside <body> then, and Emkay's page (the body) is
// the column: its fixed parts – the face's frame, the captions, the menus –
// are laid out in it, as on a phone.

const coarse = () => matchMedia("(pointer: coarse)").matches;
const WIDE = matchMedia("(min-width: 1000px) and (orientation: landscape)");
const BESIDE = "emkay.terminal.beside";

/**
 * @param {object} o
 * @param {(cmd: string, args?: object) => Promise<any>} o.call   worker commands
 * @param {(kind: string, fn: Function) => void} o.on   worker messages
 * @param {(key: string, vars?: object) => string} o.t
 * @param {{allow: () => Promise<boolean>}} o.lock
 * @param {boolean} o.can   this brain has the local OVOS to open a terminal in
 */
export function createTerminal({ call, on, t, lock, can }) {
  let xterm = null, fit = null, panel = null, sid = 0, installed = false, received = 0;
  let beside = true;
  try { beside = localStorage.getItem(BESIDE) !== "0"; } catch {}

  /** Load xterm.js and its CSS, once. */
  async function load() {
    if (xterm) return;
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "xterm/xterm.css";
    document.head.append(css);
    const [{ Terminal }, { FitAddon }, { WebLinksAddon }] = await Promise.all([import("./xterm/xterm.mjs"),
      import("./xterm/addon-fit.mjs"), import("./xterm/addon-web-links.mjs")]);
    xterm = new Terminal({
      cursorBlink: true, fontSize: 14, scrollback: 5000, allowProposedApi: false,
      fontFamily: "ui-monospace, 'DejaVu Sans Mono', Menlo, Consolas, monospace",
      theme: { background: "#000000", foreground: "#e6e6e6", cursor: "#22a7f0" },
    });
    fit = new FitAddon();
    xterm.loadAddon(fit);
    xterm.loadAddon(new WebLinksAddon((e, uri) => window.open(uri, "_blank", "noopener")));
    xterm.open(panel.querySelector(".terminal-screen"));
    xterm.onData((data) => call("term_input", { sid: String(sid), data }).catch(() => {}));
    xterm.onResize(({ cols, rows }) => call("term_resize", { sid: String(sid), cols, rows }).catch(() => {}));
    new ResizeObserver(() => { if (!panel.hidden) fit.fit(); }).observe(panel);
  }

  function build() {
    panel = document.createElement("div");
    panel.id = "terminal";
    panel.className = "terminal";
    panel.hidden = true;
    panel.innerHTML = `<div class="terminal-bar"><img src="menu/terminal.svg" alt=""><b>Emkay Terminal</b>
      <button type="button" class="terminal-side"></button>
      <button type="button" class="terminal-close"></button></div><div class="terminal-screen"></div>`;
    panel.querySelector(".terminal-close").onclick = () => close();
    panel.querySelector(".terminal-side").onclick = () => {
      beside = !beside;
      try { localStorage.setItem(BESIDE, beside ? "1" : "0"); } catch {}
      layout();
      xterm?.focus();
    };
    // outside <body>: beside Emkay, the body is Emkay's column (layout())
    document.documentElement.append(panel);
    WIDE.addEventListener("change", () => layout());
    on("term", (d) => {
      const m = typeof d.payload === "string" ? JSON.parse(d.payload) : d.payload;
      // reboot: what is kept is saved, and Emkay starts again
      if (m.reload) return call("sync").catch(() => {}).then(() => location.reload());
      received += 1;
      if (m.id !== undefined && m.id !== "" && m.id !== String(sid)) return;   // Emkay Code's terminal (dev.js)
      if (m.clip !== undefined) return copy(m.clip);
      if (m.open) return openTab(m.open);
      if (m.download) return save(m.download, d.data);
      if (m.ask) return ask(m.ask, m.aid);
      if (m.id !== String(sid) || !xterm) return;
      if (m.closed) return close(true);
      xterm.write(m.data);
    });
  }

  // -- what only the page can do, asked by the terminal (clip, open, download, paste, upload) --

  const say = (text) => xterm?.write(`\x1b[33m${text}\x1b[0m\r\n`);

  function copy(text) {
    navigator.clipboard?.writeText(text).catch((e) => say(t("terminal.no_clipboard", { error: String(e?.message || e) })));
  }

  // a new tab; where the browser stops it, the address is shown to click (the web links addon)
  function openTab(url) {
    const w = window.open(url, "_blank", "noopener");
    if (!w) xterm?.write(`${url}\r\n`);
  }

  function save(name, data) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([data]));
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  async function ask(kind, aid) {
    const answer = (value) => call("term_answer", { aid, value }).catch(() => {});
    if (kind === "paste") {
      return navigator.clipboard?.readText ? navigator.clipboard.readText().then(answer, () => answer(null)) : answer(null);
    }
    if (kind === "folder") {
      // the worker mounts it and answers itself (term_mount)
      const handle = await window.showDirectoryPicker?.({ id: "emkay-terminal", mode: "readwrite" }).catch(() => null);
      return call("term_mount", { aid, handle: handle || null }).catch(() => answer(null));
    }
    if (kind === "upload") {
      const input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.onchange = async () => {
        const files = await Promise.all([...input.files].map(async (f) => {
          const bytes = new Uint8Array(await f.arrayBuffer());
          let bin = "";
          for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          return { name: f.name, data: btoa(bin) };
        }));
        answer(files);
      };
      input.oncancel = () => answer([]);
      input.click();
    }
  }

  /** Beside Emkay (a wide screen, and chosen) or over it: the panel, Emkay's column and the button. */
  function layout() {
    const side = !!panel && !panel.hidden && beside && WIDE.matches;
    document.body.classList.toggle("term-beside", side);
    panel?.classList.toggle("beside", side);
    if (panel) {
      const b = panel.querySelector(".terminal-side");
      b.hidden = !WIDE.matches;
      b.textContent = t(beside ? "terminal.over" : "terminal.beside");
    }
    // Emkay's own layout (the face, the captions) follows its column
    window.dispatchEvent(new Event("resize"));
  }

  /** Open the panel with a new terminal (the welcome and a prompt). */
  async function open() {
    if (!panel) build();
    panel.querySelector(".terminal-close").textContent = t("close");
    panel.hidden = false;
    layout();
    await load();
    fit.fit();
    xterm.reset();
    sid += 1;
    try {
      await call("term_open", { sid: String(sid), cols: xterm.cols, rows: xterm.rows, lang: "" });   // "": the terminal speaks OVOS' language, as Emkay does
    } catch (e) {
      // it couldn't start: say so, in the panel and in the log, rather than a black screen
      console.error("[emkay] terminal:", e);
      xterm.write(`\x1b[31m${t("terminal.failed", { error: String(e?.message || e) })}\x1b[0m\r\n`);
      panel.querySelector(".terminal-screen").classList.add("terminal-error");
      return;
    }
    xterm.focus();
  }

  /** Close it (exit or Ctrl+D in the shell, or the button). */
  function close(fromShell = false) {
    if (!panel) return;
    panel.hidden = true;
    layout();
    if (!fromShell) call("term_close", { sid: String(sid) }).catch(() => {});
  }

  /** Asked once: turn it on (installs it like a skill). */
  function offer() {
    return new Promise((resolve) => {
      const box = document.createElement("div");
      box.className = "menu";
      box.innerHTML = `<div class="menu-card setup-card"><h2 class="with-icon card-title">
        <img src="menu/terminal.svg" alt=""><span>Emkay Terminal</span></h2><p class="small"></p>
        <p class="error" hidden></p><button type="button"></button><button type="button" class="secondary"></button></div>`;
      const [hint, err] = box.querySelectorAll("p");
      const [yes, no] = box.querySelectorAll("button");
      hint.textContent = t("terminal.offer");
      yes.textContent = t("terminal.turn_on");
      no.textContent = t("close");
      const done = (ok) => { box.remove(); resolve(ok); };
      no.onclick = () => done(false);
      yes.onclick = async () => {
        yes.disabled = no.disabled = true;
        yes.textContent = t("terminal.turning_on");
        const out = await call("term_turn_on").catch((e) => ({ ok: false, error: String(e) }));
        if (out?.ok) return done(true);
        err.textContent = t("terminal.failed", { error: out?.error || "?" });
        err.hidden = false;
        yes.textContent = t("terminal.turn_on");
        yes.disabled = no.disabled = false;
      };
      document.body.append(box);
    });
  }

  return {
    /** Should About offer *Terminal*? Not on phones, unless it is already there. */
    async refresh(button) {
      installed = can && !!(await call("term_available").catch(() => false));
      button.hidden = !can || (coarse() && !installed);
    },
    /** *Terminal* in About: the lock, then turning it on once, then the panel. */
    async start(beforeOpen) {
      if (!(await lock.allow())) return;
      if (!installed) {
        installed = !!(await call("term_available").catch(() => false));
        if (!installed && !(await offer())) return;
        installed = true;
      }
      beforeOpen?.();
      await open();
    },
    get open() { return !!panel && !panel.hidden; },
    /** Beside Emkay right now? (for the probe) */
    get beside() { return document.body.classList.contains("term-beside"); },
    /** What the terminal shows, as text lines (xterm's buffer) – for the probe. */
    screen() {
      if (!xterm) return "";
      const b = xterm.buffer.active, out = [];
      for (let i = 0; i < b.length; i++) out.push(b.getLine(i)?.translateToString(true) ?? "");
      return out.join("\n").replace(/\n+$/, "");
    },
    get received() { return received; },
  };
}
