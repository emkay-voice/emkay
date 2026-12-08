// Emkay – choose a version (#215, #216), at /boot/.
//
// Lists what the site keeps (builds.json, tools/kept_builds.py): the newest
// build, the newest release (Stable) and the latest builds before it, each
// with what changed. "Just this once" starts one; "Stay on this version"
// remembers it (localStorage emkay.pin), and the newest build sends the
// device there from then on (web/kept.js). A site without builds.json
// (an Emkay served from an Emkay Home, a local build) has only itself.
import { t, apply } from "../i18n.js";

const $ = (id) => document.getElementById(id);
const PIN = "emkay.pin";
const SITE = new URL("../", location.href);
const params = new URLSearchParams(location.search);

const getPin = () => { try { return localStorage.getItem(PIN); } catch { return null; } };
const setPin = (v) => { try { v ? localStorage.setItem(PIN, v) : localStorage.removeItem(PIN); } catch {} };
const go = (path) => location.assign(new URL(path, SITE).href);

const data = await fetch(new URL("builds.json", SITE), { cache: "no-cache" })
  .then((r) => (r.ok ? r.json() : null)).catch(() => null);

/** "build 123", "Stable" – what a pinned path is called in a sentence. */
function nameOf(path) {
  if (path === "stable/") return t("versions.stable");
  return t("versions.build_in", { build: (path.match(/^b\/(\d+)\/$/) || [])[1] || "?" });
}

function date(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString(document.documentElement.lang, { dateStyle: "medium", timeStyle: "short" });
  } catch { return iso; }
}

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.filter((k) => k !== null && k !== undefined));
  return e;
}

/**
 * One version: what it is, what changed and its buttons. kind: "newest",
 * "stable" or "build"; inUse: what this device starts now.
 */
function card(b, kind, inUse) {
  const title = kind === "newest" ? t("versions.newest") : kind === "stable" ? t("versions.stable")
    : t("versions.build", { build: b.build });
  const chips = [];
  if (kind === "newest") chips.push(el("span", { class: "chip" }, t("versions.recommended")));
  if (inUse) chips.push(el("span", { class: "chip quiet" }, t("versions.in_use")));
  const sub = kind === "newest" ? t("versions.newest_text") : kind === "stable" ? t("versions.stable_text") : null;
  const notes = (b.notes || []).map((n) => el("li", {}, n));
  if (b.more && data?.repo && b.since) {
    notes.push(el("li", {}, el("a", { href: `https://github.com/${data.repo}/compare/${b.since}...${b.commit}`,
      target: "_blank", rel: "noopener" }, t("versions.more", { n: b.more }))));
  }
  const pathOf = kind === "stable" ? "stable/" : b.path;
  const buttons = kind === "newest"
    ? [el("button", { onclick: () => { setPin(null); go(""); } }, t("versions.use_newest"))]
    : [el("button", { onclick: () => go(pathOf) }, t("versions.once")),
      el("button", { class: "secondary", onclick: () => { setPin(pathOf); go(pathOf); } }, t("versions.stay"))];
  return el("section", { class: "card" + (inUse ? " current" : "") },
    el("h2", {}, title, ...chips),
    sub ? el("p", { class: "sub" }, sub) : null,
    el("p", { class: "line" }, t("versions.line", { version: b.version || "?", build: b.build || "?", date: date(b.built) })),
    notes.length ? el("ul", {}, ...notes) : null,
    el("div", { class: "buttons" }, ...buttons));
}

function notice(text, offerNewest) {
  $("notice-text").textContent = text;
  $("notice-newest").hidden = !offerNewest;
  $("notice-newest").onclick = () => { setPin(null); go(""); };
  $("notice").hidden = false;
}

function render() {
  apply(document);
  const cards = $("cards");
  cards.replaceChildren();
  let pin = getPin();
  const gone = params.get("gone");
  if (gone) {
    const path = gone === "stable" ? "stable/" : `b/${gone}/`;
    if (pin === path) { setPin(null); pin = null; }   // web/404.html did so too
    notice(t("versions.gone", { name: nameOf(path).replace(/^./, (c) => c.toUpperCase()) }), false);
  } else if (pin) {
    notice(t("versions.pinned", { name: nameOf(pin) }), true);
  }
  if (!data?.builds?.length) {
    // only this version here: one card to start it
    fetch(new URL("build.json", SITE), { cache: "no-cache" }).then((r) => r.json()).catch(() => ({}))
      .then((b) => {
        cards.append(card({ ...b, path: "" }, "newest", true));
        cards.querySelector(".chip:not(.quiet)")?.remove();
        cards.querySelector(".sub")?.replaceWith(el("p", { class: "sub" }, t("versions.only")));
      });
    return;
  }
  const [newest, ...older] = data.builds;
  cards.append(card(newest, "newest", !pin || pin === newest.path));
  if (data.stable) cards.append(card(data.stable, "stable", pin === "stable/"));
  for (const b of older) cards.append(card(b, "build", pin === b.path));
  $("note").hidden = false;
}

// safe mode (#217): the version this device starts, with ?safe (app.js, worker.js)
$("safe").onclick = () => go(`${getPin() || ""}?safe`);

document.documentElement.lang = navigator.language || "en";
render();
