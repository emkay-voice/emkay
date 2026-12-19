// Emkay – "Where should Emkay think?" (#27): the choice of brain, from the
// ⚙ menu or the first start's "Already have an assistant in the house?".
//
// Emkay always starts without a choice: on this device, the default. A
// choice is saved (brains/brain.js setBrain) and Emkay starts again in it;
// the local OVOS that may be loading meanwhile is simply left behind.

import { t, apply } from "../i18n.js";
import { setBrain } from "./brain.js";
import { askHivemindSettings, hivemindSettings, saveHivemindSettings } from "./hivemind-brain.js";
import { askHaUrl, haSettings, saveHaSettings } from "./homeassistant-brain.js";
import { dropHaLink, wantHaLink } from "../ha-device.js";

const OPTIONS = [
  { kind: "local", icon: "icon.svg" },
  { kind: "hivemind", icon: "menu/emkay-home.svg" },
  { kind: "homeassistant", icon: "menu/smart-home.svg" },   // #29
];

/** More rows under "on this device" (connections.js: My Emkay, sharing with the
 * house, the house's assistant); `make(box, haRow)` returns them in order, the
 * Home Assistant row last – it hides that row while the house lends the home. */
let localRows = null;
export function addLocalRows(make) { localRows = make; }

/** Start again in `kind` (a reload: one brain per page). */
function switchTo(kind) {
  setBrain(kind);
  location.replace(location.pathname);   // drops ?brain=… so the saved choice counts
}

/**
 * Show the choice over whatever is on screen.
 * @param {string} current  the brain this page runs
 * @param {() => void} [onClose]  called when closed without a change
 * @param {() => Promise<boolean>} [allow]  may it be changed? (the settings' code, lock.js)
 */
export function chooseBrain(current, onClose = () => {}, allow = async () => true) {
  document.getElementById("brain-choice")?.remove();
  const box = document.createElement("div");
  box.id = "brain-choice";
  box.className = "menu brain-choice";
  const card = document.createElement("div");
  card.className = "menu-card";
  card.innerHTML = `<h2 class="card-title" data-i18n="brain.title"></h2>`;
  for (const o of OPTIONS) {
    const b = document.createElement("button");
    b.className = "menu-item" + (o.kind === current ? " current" : "");
    b.disabled = !!o.soon;
    b.innerHTML = `<img src="${o.icon}" alt=""><span><b data-i18n="brain.${o.kind}"></b>` +
      `<small data-i18n="brain.${o.kind}.hint"></small></span>`;
    b.onclick = async () => {
      // the brain in use: nothing to change (the house's settings can be, below)
      if (o.kind === current && o.kind !== "hivemind") { box.remove(); return onClose(); }
      if (!(await allow())) return;
      if (o.kind === "hivemind") {
        box.hidden = true;
        const s = await askHivemindSettings(hivemindSettings() || {}, "", { back: true });
        if (!s) { box.hidden = false; return; }
        saveHivemindSettings(s);
        return switchTo("hivemind");
      }
      if (o.kind === "homeassistant" && o.kind !== current) {
        box.hidden = true;
        const url = await askHaUrl(haSettings().url || "", "", { back: true });
        if (!url) { box.hidden = false; return; }
        // a new address: log in there (the brain sends the page to HA's login)
        const s = haSettings();
        saveHaSettings(url === s.url ? s : { ...s, url, refresh: null });
        return switchTo("homeassistant");
      }
      if (o.kind === current) { box.remove(); return onClose(); }
      switchTo(o.kind);
    };
    card.append(b);
    if (o.kind === "local") {
      // what goes with thinking here: My Emkay, the house, the house's
      // assistant – only when it thinks here now – and Home Assistant last
      const title = document.createElement("p");
      title.className = "brain-sub-title";
      title.dataset.i18n = "brain.local.while";
      card.append(title);
      const ha = haLinkRow(box, allow);
      card.append(...(localRows && current === "local" ? localRows(box, ha) : [ha]));
    }
  }
  const close = document.createElement("button");
  close.className = "secondary";
  close.dataset.i18n = "close";
  close.onclick = () => { box.remove(); onClose(); };
  card.append(close);
  box.append(card);
  document.body.append(box);
  apply(box);
}

/**
 * Under "on this device": connect Emkay's own OVOS to Home Assistant (one
 * login with the Home Assistant brain, ha-link.js): Emkay shows up in HA,
 * and what HA's Assist recognizes – lights, heating – goes to HA.
 */
function haLinkRow(box, allow) {
  const row = document.createElement("label");
  row.className = "check brain-sub";
  const on = !!haSettings().link;
  row.innerHTML = `<input type="checkbox" ${on ? "checked" : ""}>` +
    `<span><b data-i18n="ha.link"></b><small data-i18n="ha.link.hint"></small></span>`;
  row.querySelector("input").onchange = async (e) => {
    if (!(await allow())) { e.target.checked = !e.target.checked; return; }
    if (!e.target.checked) return dropHaLink();
    box.hidden = true;
    const url = await askHaUrl(haSettings().url || "", "", { back: true });
    if (!url) { e.target.checked = false; box.hidden = false; return; }
    setBrain("local");          // the link is for Emkay with its own OVOS
    wantHaLink(url);            // HA's login page, then back here
  };
  return row;
}

/**
 * "Where should Emkay think?" on a device (#384, the device brain): the brains the device offers
 * (/emkay-device.json "brains"), as big buttons. A touch on the device's own screen is being in the
 * room, so no code is asked. The device switches itself ("think": its own API); this page keeps the
 * device brain, whoever thinks. What needs typing (an address, a login) the device asks for on a phone:
 * its answer's "phone" link, shown here as a QR code.
 *
 *   GET  <think>/api/think              → {"brain": "device"}
 *   POST <think>/api/think {"brain": x} → {"ok": true} | {"ok": false, "phone": "http://…"}
 *
 * @param {{brains?: string[], think?: string}} info  the device brain's boot answer
 */
export async function chooseOnDevice(info, onClose = () => {}) {
  document.getElementById("brain-choice")?.remove();
  const think = String(info?.think || "").replace(/\/$/, "");
  const offered = ["device", ...(info?.brains || [])].filter((k, i, a) => DEVICE_OPTIONS[k] && a.indexOf(k) === i);
  const now = await fetch(`${think}/api/think`).then((r) => r.json()).then((j) => j.brain).catch(() => "device");
  const box = document.createElement("div");
  box.id = "brain-choice";
  box.className = "menu brain-choice";
  const card = document.createElement("div");
  card.className = "menu-card";
  card.innerHTML = `<h2 class="card-title" data-i18n="brain.title"></h2>`;
  const said = document.createElement("p");
  said.className = "hint";
  said.hidden = true;
  for (const kind of offered) {
    const o = DEVICE_OPTIONS[kind];
    const b = document.createElement("button");
    b.className = "menu-item big" + (kind === now ? " current" : "");
    b.innerHTML = `<img src="${o.icon}" alt=""><span><b data-i18n="${o.label}"></b><small data-i18n="${o.hint}"></small></span>`;
    b.onclick = async () => {
      if (kind === now || !think) { box.remove(); return onClose(); }
      for (const x of card.querySelectorAll("button")) x.disabled = true;
      const answer = await fetch(`${think}/api/think`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ brain: kind }),
      }).then((r) => r.json()).catch(() => ({ ok: false }));
      for (const x of card.querySelectorAll("button")) x.disabled = false;
      if (answer.ok) { box.remove(); return onClose(); }
      said.hidden = false;
      said.textContent = t(answer.phone ? "brain.device.phone" : "brain.device.failed");
      card.querySelector(".brain-qr")?.remove();
      if (answer.phone) card.insertBefore(await qrFor(answer.phone), close);
    };
    card.append(b);
  }
  card.append(said);
  const close = document.createElement("button");
  close.className = "secondary";
  close.dataset.i18n = "close";
  close.onclick = () => { box.remove(); onClose(); };
  card.append(close);
  box.append(card);
  document.body.append(box);
  apply(box);
}

const DEVICE_OPTIONS = {
  device: { icon: "icon.svg", label: "brain.local", hint: "brain.device.hint" },
  hivemind: { icon: "menu/emkay-home.svg", label: "brain.hivemind", hint: "brain.hivemind.hint" },
  homeassistant: { icon: "menu/smart-home.svg", label: "brain.homeassistant", hint: "brain.homeassistant.hint" },
};

/** A QR code for the phone, with the link under it: the control panel's own QR library (static/vendor/qrcode). */
async function qrFor(link) {
  const box = document.createElement("div");
  box.className = "brain-qr";
  try {
    if (!window.qrcode) {
      await new Promise((ok, fail) => {
        const s = document.createElement("script");
        s.src = "panel/static/vendor/qrcode/qrcode.js";
        s.onload = ok;
        s.onerror = fail;
        document.head.append(s);
      });
    }
    const q = window.qrcode(0, "M");
    q.addData(link);
    q.make();
    box.innerHTML = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  } catch {}
  const a = document.createElement("a");
  a.href = a.textContent = link;
  a.target = "_blank";
  a.rel = "noopener";
  box.append(a);
  return box;
}

export { switchTo };
