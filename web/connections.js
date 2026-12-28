// Emkay – Connections, at the top of ⚙: My Emkays (ovos-PHAL-plugin-sync)
// and the house (Emkay Home: ovos-PHAL-plugin-peers, or thinking in the house
// over HiveMind). Each row says how it is now, and a tap opens a small card
// right here to change it – as easy as where Emkay hears, speaks and thinks.
// The control panel's pages (My devices, The house) keep the details.

import { t, apply } from "./i18n.js";
import { chooseBrain, switchTo } from "./brains/choose.js";
import { hivemindSettings, houseHome } from "./brains/hivemind-brain.js";
import { haSettings } from "./ha-link.js";
import { dropHaLink } from "./ha-device.js";

/**
 * @param {object} o
 * @param {object} o.brain      the brain this page runs (brains/brain.js)
 * @param {(page: string) => void} o.openPanel   a page of this Emkay's control panel
 * @param {(text: string) => void} o.say         a short message on the face
 * @param {() => Promise<boolean>} o.allow       may settings be changed? (lock.js)
 * @param {() => void} o.closeMenu
 * @param {() => boolean} [o.localOnly]   is local only on? (privacy.js)
 */
export function createConnections({ brain, openPanel, say, allow, closeMenu, localOnly = () => false }) {
  const $ = (id) => document.getElementById(id);
  const local = brain.kind === "local";

  /** Ask the OVOS in this browser over its bus; null when nothing answers. */
  function ask(type, data = {}, ms = 4000) {
    if (!local) return Promise.resolve(null);
    return new Promise((resolve) => {
      const done = (v) => { clearTimeout(timer); brain.offMessage(heard); resolve(v); };
      const heard = (raw) => {
        let m;
        try { m = JSON.parse(raw); } catch { return; }
        if (m.type === `${type}.response`) done(m.data || {});
      };
      const timer = setTimeout(() => done(null), ms);
      brain.onMessage(heard);
      brain.emit(type, data);
    });
  }

  /** What this Emkay borrows from the house, in words: "the home, the house's
   * music and the family's calendar" (the offers peers borrows, LENDING.md part 6). */
  function lentWords(peers) {
    const order = ["ovos.home", "ovos.media", "ovos.media.output", "ovos.calendar", "ovos.lists", "ovos.people.house", "ovos.netscan", "ovos.persona"];
    const lent = Object.keys(peers?.borrowing || {})
      .sort((a, b) => (order.indexOf(a) + 99) % 99 - (order.indexOf(b) + 99) % 99)
      .map((ns) => t(`conn.lent.${ns.replace(/\./g, "_")}`))
      .filter((w) => !w.startsWith("conn.lent."));
    if (lent.length < 2) return lent.join("");
    return `${lent.slice(0, -1).join(", ")} ${t("conn.and")} ${lent[lent.length - 1]}`;
  }

  // ------------------------------------------------------------ the two rows
  async function render() {
    const my = $("menu-my"), house = $("menu-house");
    my.hidden = !local;
    house.hidden = !(local || brain.kind === "hivemind");
    if (brain.kind === "hivemind") {
      house.querySelector("small").textContent = t("conn.house.hive");
      return;
    }
    if (!local) return;
    const [sync, peers] = await Promise.all([ask("ovos.sync.status"), ask("ovos.peers.get")]);
    if (sync) {
      const n = (sync.devices || []).length;
      my.querySelector("small").textContent = sync.joined ? t("conn.my.on", { n: Math.max(n, 1) }) : t("conn.my.off");
    }
    if (peers) {
      const what = lentWords(peers);
      house.querySelector("small").textContent = !peers.house ? t("conn.house.off")
        : what ? t("conn.house.borrows", { what }) : t("conn.house.on");
    }
  }

  // ------------------------------------------------------------ a card
  function card(title, icon, back = null) {
    document.getElementById("conn-card")?.remove();
    const box = document.createElement("div");
    box.id = "conn-card";
    box.className = "menu setup conn";
    const form = document.createElement("form");
    form.className = "menu-card setup-card";
    form.innerHTML = `<h2 class="with-icon"><img src="${icon}" alt=""><span></span></h2>`;
    form.querySelector("h2 span").textContent = title;
    box.append(form);
    document.body.append(box);
    // back to where the card was opened: ⚙, or "Where should Emkay think?"
    const close = () => { box.remove(); if (back) back(); else $("menu").hidden = false; render(); };
    const el = (tag, cls, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text !== undefined) e.textContent = text;
      return e;
    };
    const note = el("p", "error");
    note.hidden = true;
    const fail = (text) => { note.textContent = text; note.hidden = false; };
    const button = (text, onclick, cls = "") => {
      const b = el("button", cls, text);
      b.type = "button";
      b.onclick = onclick;
      return b;
    };
    const finish = () => {
      // ‹ back to where it was opened, × closes it all – as every card in ⚙
      const back = button("‹", close, "card-back"), x = button("×", () => { box.remove(); render(); }, "card-x");
      back.setAttribute("aria-label", t("back"));
      x.setAttribute("aria-label", t("close"));
      form.prepend(back, x);
      form.append(note);
      apply(box);
    };
    return { box, form, el, fail, button, close, finish };
  }

  /** A pasted code or link: the value of `key` in its #fragment, or the text itself. */
  function fromPaste(text, key) {
    const s = String(text || "").trim();
    const i = s.indexOf("#");
    if (i >= 0) {
      const v = new URLSearchParams(s.slice(i + 1)).get(key);
      if (v) return v;
    }
    return s;
  }

  // ------------------------------------------------------------ My Emkays
  async function openMy(back = null) {
    closeMenu();
    const c = card(t("menu.my"), "menu/my-emkay.svg", back);
    const sync = await ask("ovos.sync.status");
    if (sync?.joined) {
      c.form.append(c.el("p", "", t("conn.my.with")));
      const ul = c.el("ul", "conn-list");
      for (const d of sync.devices || []) ul.append(c.el("li", "", d.name || "Emkay"));
      c.form.append(ul);
      c.form.append(c.button(t("conn.my.add"), () => { c.box.remove(); openPanel("sync"); }));
      c.form.append(c.button(t("conn.my.leave"), async () => {
        if (!confirm(t("conn.my.leave.sure")) || !(await allow())) return;
        await ask("ovos.sync.leave", {}, 15000);
        c.close();
      }, "secondary"));
    } else {
      c.form.append(c.el("p", "", t("conn.my.intro")));
      const label = c.el("label", "", t("conn.my.code"));
      const input = c.el("input");
      Object.assign(input, { type: "text", autocapitalize: "off", spellcheck: false, required: true });
      label.append(input);
      const go = c.el("button", "", t("conn.my.join"));
      go.type = "submit";
      c.form.append(label, go);
      c.form.onsubmit = async (e) => {
        e.preventDefault();
        if (!(await allow())) return;
        go.disabled = true;
        go.textContent = t("conn.wait");
        const r = await ask("ovos.sync.join", { code: fromPaste(input.value, "join") }, 60000);
        if (!r || r.error) {
          go.disabled = false;
          go.textContent = t("conn.my.join");
          return c.fail(t("my.join_failed"));
        }
        say(t("my.joined"));
        c.close();
      };
      const first = c.el("button", "link small", t("conn.my.first"));
      first.type = "button";
      first.onclick = () => { c.box.remove(); openPanel("sync"); };
      c.form.append(first);
    }
    if (sync?.joined) {
      const more = c.el("button", "link small", t("conn.more"));
      more.type = "button";
      more.onclick = () => { c.box.remove(); openPanel("sync"); };
      c.form.append(more);
    }
    c.finish();
  }

  // ------------------------------------------------------------ the house
  /** A link from Emkay Home's "Add an Emkay": its address and code (#t=…). */
  function houseLink(text) {
    try {
      const u = new URL(String(text || "").trim());
      const code = new URLSearchParams(u.hash.slice(1)).get("t");
      return code ? { host: u.hostname, code, link: u.href } : null;
    } catch { return null; }
  }

  /** Think in the house: trade the link's code for this Emkay's own key there,
   * and start again as one of the house's Emkays (brains/hivemind-brain.js). */
  async function thinkInHouse(l) {
    const r = await fetch(`https://${l.host}/api/redeem`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: l.code, think: "house" }),
    });
    if (!r.ok) throw new Error(String(r.status));
    const { url } = await r.json();
    const frag = new URL(url).hash;
    if (!/[#&]hivemind=/.test(frag)) throw new Error("no hivemind");
    startWith(frag);
  }

  function startWith(frag) {
    history.replaceState(null, "", location.pathname + frag);
    location.reload();
  }

  const THINK = "ovos.emkay_home.think";
  const houseHost = (peers) => { try { return new URL(peers.groups.house.storage).hostname; } catch { return ""; } };
  /** Does the house take an Emkay that is in it already? (Emkay Home, peers.py) */
  const takesIn = (peers) => (peers?.devices || []).some((d) => d.online && (d.offers || []).includes(THINK));

  /** Think in the house this Emkay is in already: with the key it had there last, else with one the house
   * gives it over the connection they have. Starts again there; false when it can't. */
  async function moveIn(peers = null) {
    peers = peers || await ask("ovos.peers.get");
    if (!peers?.house) return false;
    const host = houseHost(peers), had = hivemindSettings();
    if (had?.host && had.host === host && await houseHome(had)) {
      switchTo("hivemind");
      return true;
    }
    if (!takesIn(peers)) return false;
    const r = await ask(`${THINK}.house`, { host }, 35000);
    const frag = r?.ok ? new URL(r.url).hash : "";
    if (!/[#&]hivemind=/.test(frag)) return false;
    startWith(frag);
    return true;
  }

  /** Here on the device, or in the house: one of the two to choose. */
  function place(c, kind) {
    const b = c.el("button", "menu-item conn-choice");
    b.type = "button";
    b.innerHTML = `<img src="${kind === "here" ? "icon.svg" : "menu/emkay-home.svg"}" alt=""><span><b></b><small></small></span>`;
    b.querySelector("b").textContent = t(`conn.house.${kind}`);
    b.querySelector("small").textContent = t(`conn.house.${kind}.hint`);
    return b;
  }

  async function openHouse(back = null, hereOnly = false, afterJoin = null) {
    closeMenu();
    if (brain.kind === "hivemind") {
      // in the house already: the same choice as "Thinks" under the listening icon
      return chooseBrain(brain.kind, () => { $("menu").hidden = false; }, allow);
    }
    const c = card(t("menu.house"), "menu/emkay-home.svg", back);
    const peers = await ask("ovos.peers.get");
    if (peers?.house) {
      const what = lentWords(peers);
      const home = !!what;
      c.form.append(c.el("p", "", what ? t("conn.house.with_lent", { what }) : t("conn.house.with")));
      if (takesIn(peers)) {
        c.form.append(c.el("p", "conn-ask", t("conn.house.where")));
        const here = place(c, "here");
        here.classList.add("current");
        here.onclick = c.close;
        const house = place(c, "house");
        house.onclick = async () => {
          if (!(await allow())) return;
          house.disabled = true;
          if (await moveIn(peers)) return;
          house.disabled = false;
          c.fail(t("conn.house.try_failed"));
        };
        c.form.append(here, house);
      }
      if (home) {
        c.form.append(c.button(t("conn.house.try"), async () => {
          const r = await ask("ovos.peers.test", {}, 10000);
          if (r?.ok) say(t("conn.house.tried"));
          else c.fail(t("conn.house.try_failed"));
        }));
      }
      const more = c.el("button", "link small", t("conn.more"));
      more.type = "button";
      more.onclick = () => { c.box.remove(); openPanel("peers"); };
      c.form.append(more);
      c.form.append(c.button(t("conn.house.leave"), async () => {
        if (!confirm(t("conn.house.leave.sure")) || !(await allow())) return;
        await ask("ovos.peers.house.leave");
        c.close();
      }, "secondary"));
      return c.finish();
    }
    c.form.append(c.el("p", "", t("conn.house.intro")));
    const label = c.el("label", "", t("conn.house.link"));
    const input = c.el("input");
    Object.assign(input, { type: "text", autocapitalize: "off", spellcheck: false, placeholder: "http://…/#t=…" });
    label.append(input);
    // from "Share with the house" (Emkay thinks here): only that choice
    c.form.append(label);
    if (!hereOnly) c.form.append(c.el("p", "conn-ask", t("conn.house.where")));
    const choice = (kind) => {
      const b = place(c, kind);
      b.onclick = async () => {
        const text = input.value.trim();
        const l = houseLink(text);
        // a link from Emkay Home, or (to think here) a code from a device in the house
        if (!l && (kind !== "here" || !text)) return c.fail(t("conn.house.bad_link"));
        if (!(await allow())) return;
        b.disabled = true;
        try {
          if (kind === "house") return await thinkInHouse(l);
          const r = await ask("ovos.peers.house.join", { code: text }, 60000);
          if (!r || r.error) throw new Error(r?.error || "no answer");
          say(t("house.joined"));
          c.close();
          afterJoin?.();
        } catch (e) {
          console.warn("[emkay] joining the house:", e.message);
          b.disabled = false;
          c.fail(t(e.message === "peers.err.link" ? "conn.house.used" : "house.join_failed"));
        }
      };
      return b;
    };
    c.form.append(choice("here"));
    if (!hereOnly) c.form.append(choice("house"));
    c.finish();
  }

  // ------------------------------------------------------------ as switches
  /** Under "on this device" in "Where should Emkay think?": in My Emkay, and
   * sharing with the house, each on or off. On opens the card to join (a code
   * or link); off asks, then leaves. `box` is that window. */
  function switches(box, haRow = null) {
    const row = (key, icon) => {
      const label = document.createElement("label");
      label.className = "check brain-sub";
      label.innerHTML = `<input type="checkbox" disabled><span><b></b><small></small></span>`;
      label.querySelector("b").textContent = t(`conn.sw.${key}`);
      label.querySelector("small").textContent = t(`conn.sw.${key}.hint`);
      return label;
    };
    const my = row("my"), house = row("house"), persona = row("persona");
    persona.hidden = true;
    // while the house lends the home, the lights go through the house: no
    // second way to them through Home Assistant (which the house may or may
    // not use itself – it isn't said here)
    const homeNote = document.createElement("p");
    homeNote.className = "brain-sub-note";
    homeNote.textContent = t("conn.sw.home.house");
    homeNote.hidden = true;
    const reopen = () => { box.hidden = false; refresh(); };
    async function refresh() {
      const [sync, peers] = await Promise.all([ask("ovos.sync.status"), ask("ovos.peers.get")]);
      const m = my.querySelector("input"), h = house.querySelector("input");
      m.checked = !!sync?.joined; m.disabled = !sync;
      h.checked = !!peers?.house; h.disabled = !peers;
      // the house's assistant (a persona here that asks the house's): only when the house
      // lends one, and on only while this Emkay borrows it (off by default)
      const lends = !!peers?.house && (peers.devices || []).some((d) => (d.offers || []).includes("ovos.persona"));
      persona.hidden = !lends;
      persona.querySelector("input").checked = !!peers?.borrowing?.["ovos.persona"];
      persona.querySelector("input").disabled = !lends;
      const home = !!peers?.borrowing?.["ovos.home"];
      homeNote.hidden = !home;
      // still shown while on, so it can be turned off
      if (haRow) haRow.hidden = home && !haSettings().link;
    }
    // the OVOS way: a persona of this Emkay's own that asks the house's
    // (ovos-persona + ovos-peer-persona-plugin, installed by the switch and
    // taken out again; py/emkay_mobile/house_persona.py). The text of what was
    // asked goes to the house, so local only keeps it off (and turns it off:
    // the plugin)
    persona.querySelector("input").onchange = async (e) => {
      const input = e.target, want = input.checked;
      input.checked = !want;                // until it is done
      if (!(await allow())) return;
      if (want && localOnly()) return say(t("conn.sw.persona.local"));
      input.disabled = true;
      persona.querySelector("small").textContent = t(want ? "conn.sw.persona.installing" : "conn.sw.persona.removing");
      const r = await brain.call("house_persona", { on: want }).catch((err) => ({ ok: false, error: String(err) }));
      persona.querySelector("small").textContent = t("conn.sw.persona.hint");
      if (!r?.ok) say(t("conn.sw.persona.failed"));
      refresh();
    };
    const wire = (label, isOn, open, leave, sure) => {
      label.querySelector("input").onchange = async (e) => {
        const want = e.target.checked;
        e.target.checked = !want;           // until it is done
        if (!(await allow())) return;
        if (want) {
          box.hidden = true;
          return open(reopen);
        }
        if (!confirm(t(sure))) return;
        await ask(leave, {}, 15000);
        refresh();
        render();
      };
    };
    wire(my, null, openMy, "ovos.sync.leave", "conn.my.leave.sure");
    wire(house, null, (back) => {
      // one way to the lights: sharing with the house takes over from Home
      // Assistant here - turned off once this Emkay is in the house (the
      // login is kept, for turning it on again; dropHaLink starts again)
      let after = null;
      if (haSettings().link) {
        if (!confirm(t("conn.sw.house.ha"))) { back(); return; }
        after = dropHaLink;
      }
      return openHouse(back, true, after);
    }, "ovos.peers.house.leave", "conn.house.leave.sure");
    refresh();
    return [my, house, persona, ...(haRow ? [haRow] : []), homeNote];
  }

  return { render, openMy, openHouse, switches, moveIn };
}
