// Emkay – choose a version (#215, #216), at /boot/.
//
// Lists what the site keeps (builds.json, tools/kept_builds.py): the newest
// build, the newest release (Stable) and the latest builds before it, each
// with what changed. On test.emkay.ai (emkay-voice/test) it lists the test
// builds of open pull requests (#290: /pr/<n>/, only "Just this once"). "Just this once" starts one; "Stay on this version"
// remembers it (localStorage emkay.pin), and the newest build sends the
// device there from then on (web/kept.js). A site without builds.json
// (an Emkay served from an Emkay Home, a local build) has only itself.
//
// Each card also says what this device knows (#217, web/marks.js): the
// build started fine here, or crashed here, and whether it is older than
// the data on this device – a build that can't read it is offered only in
// safe mode.
import { t, apply } from "../i18n.js";
import { started, verdict } from "../marks.js";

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
  const pr = path.match(/^pr\/(\d+)\/$/);
  if (pr) return t("versions.test_in", { pr: pr[1] });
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

/** How build b started on this device, as a chip (#217), or null. */
function startedChip(b) {
  const how = started()[String(b.build)];
  if (how === "ok") return el("span", { class: "chip ok" }, t("versions.started_ok"));
  if (how === "crashed") return el("span", { class: "chip bad" }, t("versions.crashed"));
  return null;
}

/** Whether b is older than this device's data, in words (#217), or null. */
function dataWarning(b) {
  const v = verdict(b, data?.data_breaking);
  return v ? el("p", { class: "warn" }, t(v === "cant_read" ? "versions.cant_read" : "versions.older")) : null;
}

/**
 * A test build of a pull request (#290): its number and title, a link to
 * it, and only "Just this once" – nobody stays on a test build.
 */
function testCard(b) {
  const blocked = verdict(b, data?.data_breaking) === "cant_read";
  return el("section", { class: "card test" },
    el("h2", {}, t("versions.test_title", { pr: b.pr }), startedChip(b)),
    el("p", { class: "sub" }, b.title || ""),
    el("p", { class: "line" }, t("versions.line", { version: b.version || "?", build: b.build || "?", date: date(b.built) })),
    // its site is there before its tests are done: say so, and when one failed (it may be what is being fixed)
    b.tests_running ? el("p", { class: "warn" }, t("versions.test_running")) : null,
    b.tests_failed ? el("p", { class: "warn" }, t("versions.test_failed")) : null,
    b.short_test && !b.tests_running && !b.tests_failed ? el("p", { class: "line" }, t("versions.test_short")) : null,
    dataWarning(b),
    b.url ? el("ul", {}, el("li", {}, el("a", { href: b.url, target: "_blank", rel: "noopener" }, t("versions.test_link")))) : null,
    el("div", { class: "buttons" }, blocked
      ? el("button", { class: "secondary", onclick: () => go(`${b.path}?safe`) }, t("safe.start"))
      : el("button", { class: "secondary", onclick: () => go(b.path) }, t("versions.once"))));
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
  const how = startedChip(b);
  if (how) chips.push(how);
  const sub = kind === "newest" ? t("versions.newest_text") : kind === "stable" ? t("versions.stable_text") : null;
  const notes = (b.notes || []).map((n) => el("li", {}, n));
  if (b.more && data?.repo && b.since) {
    notes.push(el("li", {}, el("a", { href: `https://github.com/${data.repo}/compare/${b.since}...${b.commit}`,
      target: "_blank", rel: "noopener" }, t("versions.more", { n: b.more }))));
  }
  const pathOf = kind === "stable" ? "stable/" : b.path;
  // a build that can't read this device's data starts only in safe mode (#217)
  const blocked = verdict(b, data?.data_breaking) === "cant_read";
  const buttons = blocked
    ? [el("button", { class: "secondary", onclick: () => go(`${pathOf}?safe`) }, t("safe.start"))]
    : kind === "newest"
    ? [el("button", { onclick: () => { setPin(null); go(""); } }, t("versions.use_newest"))]
    : [el("button", { onclick: () => go(pathOf) }, t("versions.once")),
      el("button", { class: "secondary", onclick: () => { setPin(pathOf); go(pathOf); } }, t("versions.stay"))];
  return el("section", { class: "card" + (inUse ? " current" : "") },
    el("h2", {}, title, ...chips),
    sub ? el("p", { class: "sub" }, sub) : null,
    el("p", { class: "line" }, t("versions.line", { version: b.version || "?", build: b.build || "?", date: date(b.built) })),
    dataWarning(b),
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
    const path = gone === "stable" ? "stable/" : gone.startsWith("pr-") ? `pr/${gone.slice(3)}/` : `b/${gone}/`;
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
  // test builds (#290), apart from the versions, under their own heading
  const tests = data.tests || [];
  $("tests").hidden = !tests.length;
  $("test-cards").replaceChildren(...tests.map(testCard));
  $("note").hidden = false;
}

// safe mode (#217): the version this device starts, with ?safe (app.js, worker.js)
$("safe").onclick = () => go(`${getPin() || ""}?safe`);

$("to-tests").hidden = location.hostname !== "app.emkay.ai";

document.documentElement.lang = navigator.language || "en";
render();
