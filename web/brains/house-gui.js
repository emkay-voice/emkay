// The house skills' screens on an Emkay that thinks with the house
// (emkay-voice/emkay-reference#1). A skill in the house shows a page for
// whoever asked: OVOS-GUI-1's gui.value.set and gui.page.show, sent on from
// the question, so HiveMind brings them down to this Emkay and to no other.
// There is no ovos-gui here to keep the pages, so this does what it does for
// one screen – who is in front, for how long – and says it to ovos-gui-web in
// ovos-gui's own frames (web/gui-web.js). A tap goes up again as GUI-1's
// gui.interaction, which the house hands to the skill (emkay-home's taps.py).
//
// Only the pages every screen has (SYSTEM_page, SYSTEM_text, SYSTEM_image …):
// a skill's own page is a file in the house, and doesn't come along yet.
const ACTIVE = "mycroft.system.active_skills";
/** Seconds a page stays when the skill says nothing of it, as ovos-gui. */
const SHOWN = 30;
const SYSTEM = /^SYSTEM_\w+$/;

/** `toScreen` takes a frame for the screen, `toHouse` a message for the house. */
export function createHouseGui({ toScreen, toHouse, setTimer = setTimeout, clearTimer = clearTimeout }) {
  /** Those with a page now, the front one first: {id, pages, index, timer}. */
  const shown = [];
  /** What each skill has told its pages, also before one is shown. */
  const values = new Map();

  const drop = (id) => {
    const at = shown.findIndex((s) => s.id === id);
    if (at < 0) return;
    clearTimer(shown[at].timer);
    shown.splice(at, 1);
    toScreen({ type: "mycroft.session.list.remove", namespace: ACTIVE, position: at, items_number: 1 });
  };

  const tell = (s) => {
    toScreen({ type: "mycroft.session.list.insert", namespace: ACTIVE, position: 0, data: [{ skill_id: s.id }] });
    toScreen({ type: "mycroft.session.set", namespace: s.id, data: values.get(s.id) || {} });
    toScreen({ type: "mycroft.gui.list.insert", namespace: s.id, position: 0, data: s.pages.map((page) => ({ page })) });
    toScreen({ type: "mycroft.events.triggered", namespace: s.id, event_name: "page_gained_focus", data: { number: s.index } });
  };

  function show(id, data) {
    const names = (data.page_names || []).map((n) => String(n).split("/").pop().replace(/\.qml$/i, ""));
    const pages = names.filter((n) => SYSTEM.test(n));
    if (!pages.length) return;
    const index = Math.max(0, pages.indexOf(names[data.index | 0]));
    const old = shown[0]?.id === id ? shown[0] : null;
    // the same page with other values, in front already: nothing to put up again
    const same = old && old.index === index && old.pages.join() === pages.join();
    if (!same) drop(id);
    const s = same ? old : { id, pages, index, timer: null };
    clearTimer(s.timer);
    const idle = data.__idle ?? data.persist;
    s.timer = idle === true ? null : setTimer(() => drop(id), (Number(idle) > 0 ? Number(idle) : SHOWN) * 1000);
    if (same) return;
    shown.unshift(s);
    tell(s);
  }

  const forget = (id) => { drop(id); values.delete(id); };

  return {
    /** A message from the house; true when it was for the screen. */
    onHouse(type, data = {}) {
      const id = data.__from;
      switch (type) {
        case "gui.value.set": {
          if (!id) return true;
          const { __from, ...said } = data;
          values.set(id, { ...values.get(id), ...said });
          if (shown.some((s) => s.id === id)) toScreen({ type: "mycroft.session.set", namespace: id, data: said });
          return true;
        }
        case "gui.page.show":
          if (id) show(id, data);
          return true;
        case "gui.page.delete":
        case "gui.page.delete.all":
          if (id) drop(id);
          return true;
        case "gui.clear.namespace":
          if (id) forget(id);
          return true;
        case "mycroft.gui.screen.close":
          if (id || data.skill_id) forget(data.skill_id || id);
          return true;
      }
      return false;
    },
    /** What the screen says: a tap for a skill in the house. */
    onScreen(frame) {
      if (frame?.type !== "mycroft.events.triggered" || !shown.some((s) => s.id === frame.namespace)) return;
      if (frame.event_name === "page_gained_focus") return;
      toHouse("gui.interaction", { namespace: frame.namespace, event: frame.event_name, data: frame.parameters || {} });
    },
    /** A swipe back: the page in front goes. False: there was none. */
    back() {
      if (!shown.length) return false;
      drop(shown[0].id);
      return true;
    },
    /** A screen that has just come up has seen nothing yet. */
    sync() { for (const s of [...shown].reverse()) tell(s); },
    /** The house is gone, and with it whoever would answer a tap. */
    clear() { while (shown.length) forget(shown[0].id); },
  };
}
