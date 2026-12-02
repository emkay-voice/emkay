// Emkay – getting your attention when Emkay is behind other windows (#173).
//
// A skill that needs you now (the exercise coach's break while you work)
// sends ovos.attention on the bus; ovos-phal-plugin-browser (attention.py)
// hands it here, and this answers it. Hardware-neutral, so the skill works
// the same on other OVOS devices:
//
//   ovos.attention          {id, title?, text, actions?: [{id, label, focus?}], sticky?}
//   -> .response            {shown: "screen" | "notification" | "badge" | "none", needs_tap?}
//   ovos.attention.action   {id, action}     sent from here when a button is tapped
//                                            ("open" for the notification itself)
//   ovos.attention.clear    {id}             the skill got its answer another way
//   ovos.attention.status   -> .response     {notifications, badge, visible}
//
// What a page can and can't do:
//   * When Emkay is in front, nothing extra: the skill speaks as usual.
//   * When it is hidden: a system notification with the actions as buttons,
//     shown by the service worker (only it can have buttons, and only it can
//     bring the window to the front – when the notification is tapped; a
//     page can never push itself in front of other programs), plus the app's
//     badge and a blinking title. All of it goes again when you come back.
//   * A browser only asks for notifications after a tap, so nothing asks by
//     itself: the first time, a "tap to allow" button waits on the screen
//     for when you come back, and the answer says needs_tap. The badge and
//     the title work meanwhile.

const ICON = new URL("icon-192.png", import.meta.url).href;

/** "granted" | "denied" | "ask" | "unsupported": may Emkay show notifications? */
function permission() {
  if (typeof Notification === "undefined" || !("serviceWorker" in navigator)) return "unsupported";
  return Notification.permission === "default" ? "ask" : Notification.permission;
}

const canBadge = typeof navigator !== "undefined" && "setAppBadge" in navigator;
/**
 * Is Emkay what you are looking at? Shown and with the focus – or full
 * screen, so a kiosk on the wall never gets notifications, even when the
 * focus is somewhere else.
 */
const inFront = () => !document.hidden && (document.hasFocus() || !!document.fullscreenElement);

/**
 * @param {object} o
 * @param {(key: string, vars?: object) => string} o.t
 * @param {(type: string, data: object) => void} o.send   onto the bus
 * @param {(label: string, action: () => any) => void} o.tapToDo   the big button on the screen
 */
export function createAttention({ t, send, tapToDo }) {
  const waiting = new Map();   // id -> what the skill asked, while Emkay is hidden
  let askTap = false;          // the browser has not been asked yet: offer the tap when you are back
  let blink = null;
  const plainTitle = document.title;

  async function registration() {
    return navigator.serviceWorker?.ready;
  }

  async function notify(id, data) {
    const reg = await registration();
    await reg.showNotification(data.title || "Emkay", {
      body: data.text || "",
      tag: id,
      renotify: true,
      requireInteraction: data.sticky !== false,
      icon: ICON,
      actions: (data.actions || []).slice(0, 2).map((a) => ({ action: String(a.id), title: String(a.label) })),
      // the service worker brings Emkay to the front on a tap, except for
      // the buttons that say not to ("In 10 minutes")
      data: { id, stay: (data.actions || []).filter((a) => a.focus === false).map((a) => String(a.id)) },
    });
  }

  async function closeNotifications(id) {
    try {
      const reg = await registration();
      for (const n of await reg.getNotifications(id ? { tag: id } : {})) n.close();
    } catch {}
  }

  /** The badge and the blinking title follow what is waiting. */
  function show() {
    if (canBadge) {
      (waiting.size ? navigator.setAppBadge(waiting.size) : navigator.clearAppBadge()).catch(() => {});
    }
    clearInterval(blink);
    blink = null;
    document.title = plainTitle;
    if (!waiting.size) return;
    const last = [...waiting.values()].pop();
    const line = `● ${last.title || last.text || "Emkay"}`;
    blink = setInterval(() => { document.title = document.title === line ? plainTitle : line; }, 1000);
  }

  function offerTap() {
    if (!askTap || permission() !== "ask") { askTap = false; return; }
    tapToDo(t("attention.tap.allow"), async () => {
      askTap = false;
      await Notification.requestPermission().catch(() => {});
    });
  }

  // back in front: you've seen it, and the skill is talking to you
  function back() {
    if (!inFront()) return;
    offerTap();
    if (!waiting.size) return;
    waiting.clear();
    closeNotifications();
    show();
  }
  document.addEventListener("visibilitychange", back);
  window.addEventListener("focus", back);

  const status = () => ({ notifications: permission(), badge: canBadge, visible: inFront() });

  return {
    /** A message from the bus, handed over by the PHAL plugin. */
    async answer({ type, data = {} }) {
      const reply = (extra) => send(`${type}.response`, extra);
      if (type === "ovos.attention.status") return reply(status());
      const id = String(data.id || "attention");
      if (type === "ovos.attention.clear") {
        waiting.delete(id);
        await closeNotifications(id);
        show();
        return reply({ id, cleared: true });
      }
      if (inFront()) return reply({ id, shown: "screen" });
      waiting.set(id, data);
      show();
      const allowed = permission();
      if (allowed === "granted") {
        try {
          await notify(id, data);
          return reply({ id, shown: "notification" });
        } catch (e) {
          console.warn("[emkay] notification", e);
        }
      }
      const shown = canBadge ? "badge" : "none";
      if (allowed === "ask") {
        askTap = true;
        if (!document.hidden) offerTap();   // visible, just not in focus (another screen)
        return reply({ id, shown, needs_tap: true });
      }
      return reply({ id, shown, ...(allowed === "unsupported" ? { supported: false } : {}) });
    },

    /** A tap on the notification or one of its buttons (from sw.js). */
    onAction({ id, action }) {
      waiting.delete(id);
      show();
      send("ovos.attention.action", { id, action: action || "open" });
    },
  };
}
