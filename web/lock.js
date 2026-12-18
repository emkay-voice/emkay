// Emkay – one code for the settings (#151, #302).
//
// It has to be easy at home and still not changeable by anyone passing by an
// Emkay in a reception or a family with children. Changing anything in the
// control panel already needs its access token, so that token locks the
// settings in Emkay's own menus too: where it hears, speaks and thinks, the
// microphone, the connections – and the control panel itself. No token (a new
// Emkay): nothing is locked, nothing to set up.
//
// One unlock is enough for both. The panel runs in this browser (panel.py),
// so no one on the network can reach it; its token only guards against the
// one holding the device, as this lock does. While the settings are unlocked
// the worker signs the panel's requests in itself (worker_main.panel_request),
// and the panel's own sign-in page never shows. Signing in there, or setting
// the first code there, unlocks here too; signing out there locks.
//
// Unlocked, they stay open a while (OPEN_MS, longer while the panel is used),
// or until locked again with "Lock" – unless "Keep settings unlocked" was
// ticked: then they stay open on this device, also after a reload, until
// "Lock" or until the code is changed (a mark of the code is kept, never the
// code itself).
//
// Going offline and online is never locked – by voice, with the switch, or
// when Guardian asks "shall I go online and try again?" – and nothing that
// is only shown ever is: the listening icon and What happened? always tell.
// Nor is the screen (the face, full screen, keep awake) or the speaker.

const OPEN_MS = 10 * 60 * 1000;
const KEPT = "emkay.settings.unlocked";

const kept = () => { try { return localStorage.getItem(KEPT) || ""; } catch { return ""; } };
const keep = (mark) => { try { if (mark) localStorage.setItem(KEPT, mark); else localStorage.removeItem(KEPT); } catch {} };

/**
 * @param {object} o
 * @param {(cmd: string, args?: object) => Promise<any>} o.call   worker commands
 * @param {(key: string, vars?: object) => string} o.t
 * @param {boolean} o.can   this brain has the local OVOS (and its panel) to ask
 */
export function createLock({ call, t, can }) {
  let mark = "";        // a mark of the code (lock_state); "" = no code, nothing locked
  let known = false;    // lock_state has answered at least once
  let openUntil = 0;
  let quiet = "";       // a code being set on Emkay's own page (setCode): no second note about it
  const listeners = new Set();

  const locked = () => !!mark && kept() !== mark && Date.now() > openUntil;
  const changed = () => { for (const fn of listeners) fn(locked()); };

  /** Is there a code? Asked again whenever a menu opens: it may have been set in the panel meanwhile. */
  async function refresh() {
    if (!can) return false;
    const was = locked(), hadMark = mark;
    const now = await call("lock_state").catch(() => null);
    if (now === null) return locked();          // not asked (OVOS not up yet): nothing changes
    mark = String(now || "");
    known = true;
    if (kept() && kept() !== mark) keep("");    // a new code (or none): locked again
    // also when only the code is new (kept unlocked: not locked before or after) – right
    // after a reload the answer can come seconds after a menu opened, with its bar hidden
    if (locked() !== was || mark !== hadMark) changed();
    return locked();
  }

  /** Unlocked now – for a while, or kept on this device. */
  function open(keepIt) {
    openUntil = Date.now() + OPEN_MS;
    if (keepIt) keep(mark);
    changed();
  }

  /** The "Keep settings unlocked" tick, with what happens without it. */
  function keepBox() {
    const row = document.createElement("label");
    row.className = "lock-keep";
    row.innerHTML = `<input type="checkbox"><span><span></span><small></small></span>`;
    row.querySelector("span > span").textContent = t("lock.keep");
    row.querySelector("small").textContent = t("lock.keep_hint");
    return row;
  }

  /** The code, asked over whatever is on screen; true when it was right. */
  function ask() {
    return new Promise((resolve) => {
      const box = document.createElement("div");
      box.className = "menu lock-ask";
      box.innerHTML = `<form class="menu-card setup-card"><h2 class="with-icon card-title">
        <span class="lock-icon" aria-hidden="true">🔒</span><span></span></h2><p></p>
        <input type="password" autocomplete="current-password" required>
        <p class="error" hidden></p><button type="submit"></button><button type="button" class="secondary"></button></form>`;
      const [title, hint, err] = [box.querySelector("h2 span:last-child"), box.querySelector("p"), box.querySelector(".error")];
      const input = box.querySelector("input"), [ok, cancel] = box.querySelectorAll("button");
      const tick = keepBox();
      err.before(tick);
      title.textContent = t("lock.locked");
      hint.textContent = t("lock.hint");
      ok.textContent = t("lock.unlock");
      cancel.textContent = t("close");
      const done = (yes) => { box.remove(); resolve(yes); };
      cancel.onclick = () => done(false);
      box.querySelector("form").onsubmit = async (e) => {
        e.preventDefault();
        ok.disabled = true;
        const right = await call("unlock", { code: input.value }).catch(() => false);
        ok.disabled = false;
        if (!right) {
          err.textContent = t("lock.wrong");
          err.hidden = false;
          input.select();
          return;
        }
        open(tick.querySelector("input").checked);
        done(true);
      };
      document.body.append(box);
      input.focus();
    });
  }

  /** The first code was just set in the panel: say that it locks the settings too. */
  function tellCodeSet() {
    const box = document.createElement("div");
    box.className = "menu lock-ask";
    box.innerHTML = `<div class="menu-card setup-card"><h2 class="with-icon card-title">
      <span class="lock-icon" aria-hidden="true">🔒</span><span></span></h2><button type="button"></button></div>`;
    box.querySelector("h2 span:last-child").textContent = t("lock.code_set");
    const tick = keepBox();
    const ok = box.querySelector("button");
    ok.before(tick);
    ok.textContent = t("lock.ok");
    ok.onclick = () => { if (tick.querySelector("input").checked) keep(mark); changed(); box.remove(); };
    document.body.append(box);
  }

  return {
    refresh,
    /** Locked now? */
    get locked() { return locked(); },
    /** Asked once at least (a panel request right after a reload waits for it). */
    async known() { if (!known) await refresh(); return known; },
    /** There is a code and the settings are open now (the bar offers "Lock"). */
    get unlocked() { return !!mark && !locked(); },
    /** May this change be made? Asks for the code when it is locked. */
    async allow() {
      await refresh();
      return locked() ? ask() : true;
    },
    /** Unlock by hand (the bar in a menu). */
    unlock: () => ask(),
    /** The code typed on a page of its own (ovos-gui-web's settings): true when right, and open now. */
    async check(code, keepIt) {
      const right = await call("unlock", { code }).catch(() => false);
      if (right) open(!!keepIt);
      return !!right;
    },
    /** Lock now (the bar in a menu), also when kept unlocked on this device. */
    lockNow() {
      openUntil = 0;
      keep("");
      changed();
    },
    /** The panel is in use while open: it stays open a while longer. */
    touch() {
      if (mark && !locked() && openUntil > Date.now()) openUntil = Date.now() + OPEN_MS;
    },
    /** Signed in in the panel itself: open here too. */
    async signedIn() { await refresh(); open(false); },
    /** A code was set in the panel by the one who typed it: open, and the first time say what it does. */
    async codeSet(first) {
      const wasKept = !!kept();
      await refresh();
      open(wasKept || quiet === "keep");
      // set on Emkay's own page (setCode): it said what the code does already
      if (first && !quiet) tellCodeSet();
      quiet = "";
    },
    /** The first code, set on a page in the screen's look (ovos-gui-web settings.newCode): the panel's
     * own request, so it is the panel's code; true when it was taken, else why not. */
    async setCode(code, keepIt) {
      quiet = keepIt ? "keep" : "quiet";
      const r = await fetch("panel/api/auth/token", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ new: code }),
      }).catch(() => null);
      if (r && r.ok) {
        await refresh();
        open(keepIt);
        quiet = "";
        return true;
      }
      quiet = "";
      const why = r ? await r.json().then((j) => j.detail).catch(() => "") : "";
      return String(why || t("lock.wrong"));
    },
    /** fn(locked) when that changes. */
    onChange: (fn) => listeners.add(fn),
  };
}
