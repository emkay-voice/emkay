// Emkay – one code for the settings (#151).
//
// It has to be easy at home and still not changeable by anyone passing by an
// Emkay in a reception or a family with children. Changing anything in the
// control panel already needs its access token, so that token locks Emkay's
// own settings too: where it hears, speaks and thinks, the microphone and
// speaker, the screen. No token (a new Emkay): nothing is locked, nothing to
// set up. A token: those show what is chosen, with a lock, and changing one
// asks for the code – the same as the panel's. Unlocked, they stay open a
// while (OPEN_MS), as a signed-in panel does.
//
// Going offline and online is never locked – by voice, with the switch, or
// when Guardian asks "shall I go online and try again?" – and nothing that
// is only shown ever is: the listening icon and What happened? always tell.

const OPEN_MS = 10 * 60 * 1000;

/**
 * @param {object} o
 * @param {(cmd: string, args?: object) => Promise<any>} o.call   worker commands
 * @param {(key: string, vars?: object) => string} o.t
 * @param {boolean} o.can   this brain has the local OVOS (and its panel) to ask
 */
export function createLock({ call, t, can }) {
  let set = false;
  let openUntil = 0;
  const listeners = new Set();

  const locked = () => set && Date.now() > openUntil;
  const changed = () => { for (const fn of listeners) fn(locked()); };

  /** Is there a code? Asked again whenever a menu opens: it may have been set in the panel meanwhile. */
  async function refresh() {
    if (!can) return false;
    const was = locked();
    set = !!(await call("lock_state").catch(() => false));
    if (locked() !== was) changed();
    return locked();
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
      title.textContent = t("lock.title");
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
        openUntil = Date.now() + OPEN_MS;
        changed();
        done(true);
      };
      document.body.append(box);
      input.focus();
    });
  }

  return {
    refresh,
    /** Locked now? */
    get locked() { return locked(); },
    /** May this change be made? Asks for the code when it is locked. */
    async allow() {
      await refresh();
      return locked() ? ask() : true;
    },
    /** Unlock by hand (the lock in a menu). */
    unlock: () => ask(),
    /** fn(locked) when that changes. */
    onChange: (fn) => listeners.add(fn),
  };
}
