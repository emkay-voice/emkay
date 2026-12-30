// Emkay – a ready-made setup, a profile (#325, #326).
//
// One link gives a tester, a reviewer, a class or a reception exactly the
// Emkay it is meant to be: the language, the skills, who it is for, locked or
// not, kept or started over every time.
//
//   ?setup=reviewer-da          one of emkay.ai's own, from emkay.ai/profiles/
//   ?setup=https://…/my.json    a file anywhere (it must allow being read: CORS)
//   #setup=<base64url JSON>     the whole setup in the link; the part after #
//                               never reaches a server
//
// The file is checked here (check), and the worker runs the Emkay in its own
// storage, named after the setup, so a link never touches the Emkay you
// already have (worker.js); py/emkay_mobile/setup.py lays it in.
//
// A setup that isn't one of emkay.ai's own asks first, with what it will do
// in plain words – a link that can set up an Emkay can also be used to trick
// someone. One that would send speech elsewhere or keep what is said says so
// in red. Kiosk mode (persist "never") only comes from emkay.ai's own.

export const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;
/** where emkay.ai's own profiles are (emkay-voice/profiles): trusted, so they start without asking */
export const OURS = "https://emkay.ai/profiles/";
/** a package, maybe with a version (ovos-skill-yatzy==0.4.2, …>=0.4), or a
 * skill straight from GitHub: github:owner/repo[@branch, tag or commit] (#344) */
const PACKAGE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}((==|>=|<=|~=|!=|<|>)[A-Za-z0-9.*+!-]{1,40})?$/;
export const GITHUB = /^github:([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})(?:@([A-Za-z0-9._\/-]{1,200}))?$/;
const LANG = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const KEYS = new Set(["id", "name", "description", "lang", "base", "age", "learner", "skills", "settings",
  "lock", "persist", "terminal", "scripts", "idle_reset", "group", "icon", "audience", "tap_to_talk", "emkay"]);
/** the Emkay a profile runs in (#344): "stable", a build "b/412", a test build
 * "pr/340", or a version "0.1.0" (its newest build) */
export const EMKAY = /^(stable|b\/\d{1,6}|pr\/\d{1,6}|\d{1,3}\.\d{1,3}\.\d{1,3}[a-z0-9.]{0,12})$/;
/** never from a setup: the panel's code, Emkay's own bookkeeping */
const NEVER = ["webui", "emkay"];
/** settings that send speech elsewhere or keep what is said: told in red */
const AWAY = ["stt", "tts", "hivemind", "websocket", "server"];
const KEEP_SAID = [["listener", "save_utterances"], ["listener", "record_wake_words"]];

const b64 = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));
const tob64 = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The link that starts this setup ("Share my setup"): the whole setup in #setup=. */
export function linkFor(setup, base = location.origin + location.pathname) {
  return `${base}#setup=${tob64(JSON.stringify(setup))}`;
}

/** A short, stable name for a setup without its own id (its storage is named after it). */
async function hashId(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return "s-" + [...new Uint8Array(d)].slice(0, 6).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** One of emkay.ai's own as text, or null: from emkay.ai/profiles/, or the copy
 * this Emkay was built with (setups/, tools/fetch_profiles.py) when that doesn't
 * answer – and always the copy for an Emkay on this computer. */
export async function ours(id, loc = location) {
  if (!NAME.test(id) || id === "index") return null;
  const copy = new URL(`setups/${id}.json`, loc.href).href;
  const here = ["127.0.0.1", "localhost"].includes(loc.hostname);
  for (const url of here ? [copy] : [`${OURS}${id}.json`, copy]) {
    const r = await fetch(url, { cache: "no-cache", signal: AbortSignal.timeout(8000) }).catch(() => null);
    const text = r?.ok ? await r.text().catch(() => null) : null;
    if (text) return text;
  }
  return null;
}

/**
 * The setup in the address, read and checked; null when there is none.
 * Throws an Error whose message is a text key (setup.bad.*) when it can't be used.
 * @returns {Promise<null|{setup: object, trusted: boolean, source: string}>}
 */
export async function fromAddress(loc = location) {
  const params = new URLSearchParams(loc.search);
  const hash = new URLSearchParams(loc.hash.slice(1));
  let text, source, trusted = false;
  if (hash.get("setup")) {
    try { text = b64(hash.get("setup")); } catch { throw new Error("setup.bad.read"); }
    source = "link";
  } else if (params.get("setup")) {
    const want = params.get("setup");
    if (want === "index") throw new Error("setup.bad.read");
    // its name, or its whole address on emkay.ai
    const own = NAME.test(want) ? want : want.startsWith(OURS) ? /^([a-z0-9-]+)\.json$/.exec(want.slice(OURS.length))?.[1] : null;
    if (own) {
      text = await ours(own, loc);
      if (!text) throw new Error("setup.bad.fetch");
      trusted = true;
      source = "emkay.ai";
    } else {
      let url;
      try { url = new URL(want); } catch { throw new Error("setup.bad.read"); }
      if (url.protocol !== "https:" && url.origin !== loc.origin) throw new Error("setup.bad.read");
      source = url.host;
      const r = await fetch(url, { cache: "no-cache" }).catch(() => null);
      if (!r?.ok) throw new Error("setup.bad.fetch");
      text = await r.text();
    }
  } else return null;
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error("setup.bad.read"); }
  const setup = check(raw, trusted);
  if (!setup.id) setup.id = await hashId(text);
  // one setup in any language: the gallery (emkay.ai/profiles) adds &lang=;
  // each language is its own Emkay, so its storage is named after it too
  const lang = params.get("lang");
  if (!setup.lang && lang && LANG.test(lang)) {
    setup.lang = lang;
    setup.id = `${setup.id}-${lang.toLowerCase()}`.slice(0, 41);
  }
  setup._trusted = trusted;
  setup._source = source;
  return { setup, trusted, source };
}

/** A setup as it may be used, or an Error (setup.bad.*). Unknown keys are left out. */
export function check(raw, trusted = false) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("setup.bad.read");
  const s = {};
  for (const [k, v] of Object.entries(raw)) if (KEYS.has(k)) s[k] = v;
  if (s.id !== undefined && !(typeof s.id === "string" && NAME.test(s.id))) throw new Error("setup.bad.read");
  if (s.lang !== undefined && !(typeof s.lang === "string" && LANG.test(s.lang))) throw new Error("setup.bad.read");
  if (s.emkay !== undefined && !(typeof s.emkay === "string" && EMKAY.test(s.emkay))) delete s.emkay;
  if (s.base !== undefined && !["light", "full"].includes(s.base)) delete s.base;
  if (s.age !== undefined && !(Number.isInteger(s.age) && s.age >= 3 && s.age <= 120)) delete s.age;
  if (s.learner !== undefined) s.learner = String(s.learner).replace(/[^\p{L} -]/gu, "").slice(0, 30);
  s.persist = s.persist === "never" ? "never" : "once";
  if (s.persist === "never" && !trusted) throw new Error("setup.bad.kiosk");
  s.lock = !!s.lock || s.persist === "never";
  s.terminal = !!s.terminal;
  if (s.idle_reset !== undefined) s.idle_reset = Math.min(3600, Math.max(30, Number(s.idle_reset) || 180));
  if (s.persist === "never" && s.idle_reset === undefined) s.idle_reset = 180;
  // a kiosk listens when tapped, not for a wake word, unless the profile says otherwise (#326)
  s.tap_to_talk = s.tap_to_talk === undefined ? s.persist === "never" : !!s.tap_to_talk;
  if (s.skills !== undefined) {
    const sk = {};
    for (const part of ["only", "add", "remove"]) {
      const list = s.skills?.[part];
      if (list === undefined) continue;
      if (!Array.isArray(list) || list.length > 80
          || !list.every((p) => typeof p === "string" && (PACKAGE.test(p) || (part !== "remove" && GITHUB.test(p))))) {
        throw new Error("setup.bad.read");
      }
      sk[part] = list;
    }
    s.skills = sk;
  }
  if (s.settings !== undefined) {
    if (!s.settings || typeof s.settings !== "object" || Array.isArray(s.settings)) throw new Error("setup.bad.read");
    s.settings = { ...s.settings };
    for (const k of NEVER) delete s.settings[k];
    delete s.settings.lang;
  }
  if (s.scripts !== undefined) {
    const out = {};
    for (const [name, text] of Object.entries(s.scripts || {}).slice(0, 20)) {
      if (/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,60}\.sh$/.test(name) && typeof text === "string" && text.length <= 20000) out[name] = text;
    }
    s.scripts = out;
  }
  return s;
}

/** What a setup does that the one starting it should know before: [{text, warn}]. */
export function summary(s, t) {
  const lines = [];
  const add = (key, vars, warn = false) => lines.push({ text: t(key, vars), warn });
  if (s.lang) add("setup.will.lang", { lang: langName(s.lang) });
  if (s.emkay) add("setup.will.emkay", { version: s.emkay });
  if (s.base === "light") add("setup.will.light");
  // ovos-skill-yatzy==0.4.2 → "yatzy 0.4.2"; GitHub ones are named on their own line
  const list = (a) => a.filter((p) => !GITHUB.test(p))
    .map((p) => p.replace(/^ovos-skill-/, "").replace(/(==|>=|<=|~=|!=|<|>)/, " $1").replace(/ ==/, " ")
      .replace(/\.[a-z][a-z0-9-]*$/i, "")).join(", ");
  const fromStore = (a) => (a || []).filter((p) => !GITHUB.test(p)).length;
  if (fromStore(s.skills?.only)) add("setup.will.only", { skills: list(s.skills.only) });
  if (fromStore(s.skills?.add)) add("setup.will.add", { skills: list(s.skills.add) });
  const gh = [...(s.skills?.only || []), ...(s.skills?.add || [])].filter((p) => GITHUB.test(p))
    .map((p) => p.slice("github:".length));
  // straight from GitHub: not tested by the store, so said in red (#344)
  if (gh.length) add("setup.warn.github", { repos: gh.join(", ") }, true);
  if (s.skills?.remove?.length) add("setup.will.remove", { skills: list(s.skills.remove) });
  if (s.age) add("setup.will.age", { age: s.age });
  if (s.lock) add("setup.will.lock");
  if (s.persist === "never") add("setup.will.never");
  if (s.terminal || Object.keys(s.scripts || {}).length) add("setup.will.scripts", { n: Object.keys(s.scripts || {}).length });
  const away = AWAY.filter((k) => s.settings && k in s.settings);
  if (away.length) add("setup.warn.away", { what: away.join(", ") }, true);
  if (KEEP_SAID.some(([a, b]) => s.settings?.[a]?.[b])) add("setup.warn.keep", {}, true);
  return lines;
}

function langName(code) {
  try { return new Intl.DisplayNames([navigator.language || "en"], { type: "language" }).of(code) || code; } catch { return code; }
}

/**
 * Ask before a setup from elsewhere is used: what it will do, and that it runs
 * in its own storage. Resolves true (start it) or false (start my own Emkay).
 */
export function confirm({ setup, source }, t) {
  return new Promise((resolve) => {
    const wrap = document.createElement("div");
    wrap.className = "menu setup-ask";
    wrap.innerHTML = `<div class="menu-card"><h2></h2><p class="small from"></p><p class="will"></p><ul></ul>
      <p class="small own"></p><button class="yes"></button><button class="secondary no"></button></div>`;
    wrap.querySelector("h2").textContent = setup.name || t("setup.card.title");
    wrap.querySelector(".from").textContent = t("setup.card.from", { source });
    wrap.querySelector(".will").textContent = t("setup.card.will");
    for (const { text, warn } of summary(setup, t)) {
      const li = document.createElement("li");
      li.textContent = text;
      if (warn) li.className = "warn";
      wrap.querySelector("ul").append(li);
    }
    wrap.querySelector(".own").textContent = t("setup.card.own");
    wrap.querySelector(".yes").textContent = t("setup.yes");
    wrap.querySelector(".no").textContent = t("setup.no");
    const done = (ok) => { wrap.remove(); resolve(ok); };
    wrap.querySelector(".yes").onclick = () => done(true);
    wrap.querySelector(".no").onclick = () => done(false);
    document.body.append(wrap);
  });
}

/** Asked before, for exactly this setup? (only setups from elsewhere are asked) */
export const OK_KEY = "emkay.setup.ok";
export function accepted(setup) {
  try { return (JSON.parse(localStorage.getItem(OK_KEY)) || []).includes(fingerprint(setup)); } catch { return false; }
}
export function accept(setup) {
  try {
    const all = (JSON.parse(localStorage.getItem(OK_KEY)) || []).slice(-30);
    localStorage.setItem(OK_KEY, JSON.stringify([...all, fingerprint(setup)]));
  } catch {}
}
function fingerprint(setup) {
  const { _trusted, _source, ...rest } = setup;
  return `${setup.id}:${JSON.stringify(rest).length}:${JSON.stringify(rest).split("").reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)}`;
}

/**
 * Kiosk (#326): after `seconds` with nobody using it, start over – the next
 * person finds a fresh Emkay. `busy()` says whether something is still going
 * on (speaking, music, a game on screen); then it waits.
 */
export function idleReset(seconds, { busy = () => false, restart = () => location.reload() } = {}) {
  let last = Date.now(), used = false;
  const touch = () => { last = Date.now(); used = true; };
  for (const ev of ["pointerdown", "keydown"]) addEventListener(ev, touch, { passive: true });
  const timer = setInterval(() => {
    if (used && Date.now() - last > seconds * 1000 && !busy()) { clearInterval(timer); restart(); }
  }, 5000);
  return { touch, stop: () => clearInterval(timer) };
}

/**
 * The address of the Emkay a profile pins (#344), or null when this is it
 * already, or it can't be found. Builds live beside each other: <root>/ (the
 * newest), <root>/b/<n>/, <root>/stable/, <root>/pr/<n>/, listed in
 * <root>/builds.json (what /boot/ shows). A version means its newest build.
 */
export async function pinnedAddress(pin, here = location, me = {}) {
  if (!pin || !EMKAY.test(pin)) return null;
  const thisBuild = me?.build;
  // a version: any build of it will do, this one too
  if (!/^(stable|b\/|pr\/)/.test(pin) && me?.version === pin) return null;
  const m = here.pathname.match(/^(.*\/)(?:b\/\d+|pr\/\d+|stable)\/$/);
  const root = m ? m[1] : here.pathname.replace(/[^/]*$/, "");
  const mine = here.pathname.slice(root.length);   // "", "b/435/", "stable/", "pr/340/"
  let path = /^(stable|b\/\d+|pr\/\d+)$/.test(pin) ? `${pin}/` : null;
  if (!path) {
    const list = await fetch(new URL(`${root}builds.json`, here.href), { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
    const hit = (list.builds || []).find((b) => b.version === pin);
    if (!hit) return null;
    path = hit.path;
  }
  if (path === mine) return null;
  // the newest build at <root>/ is also b/<its number>/
  if (thisBuild && path === `b/${thisBuild}/` && mine === "") return null;
  return new URL(`${root}${path}${here.search}${here.hash}`, here.href).href;
}
