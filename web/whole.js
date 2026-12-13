// Emkay – my whole Emkay as one file: to move it, or keep it as a backup (#332).
//
// A profile (setup.js, #325) is the light kind you can share. This is
// everything – the control panel's code, the connections, every skill's
// settings, the teachers' learners – so it is never a link, only a file, and
// the file is locked with a passphrase the person chooses:
//
//   gzip → AES-GCM, with a key from the passphrase (PBKDF2-SHA-256, 600 000 rounds)
//   {"emkay": "whole", "v": 1, "iter": …, "salt": …, "iv": …, "data": …}   (base64)
//
// Python packs and lays in (py/emkay_mobile/whole.py); this file only locks,
// unlocks, saves and asks. Restoring hands the unlocked JSON to the next start
// (the page's IndexedDB, read once by app.js): "replace this Emkay", or "run it
// beside" in its own storage, as a profile runs.

const ROUNDS = 600000;
export const PENDING = "emkay.restore";

function b64(bytes) {
  const a = new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000));   // in pieces: a big file overflows the stack
  return btoa(s);
}
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

async function keyFor(pass, salt, iter) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, base,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** This Emkay, packed by Python (whole.py), as a JSON string. */
export async function packed(call) {
  const p = await call("whole_pack");
  return typeof p === "string" ? p : JSON.stringify(p);
}

/** The file's text: `json` (a string) packed and locked with `pass`. */
export async function lock(json, pass) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const packed = await pipe(new TextEncoder().encode(json), new CompressionStream("gzip"));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFor(pass, salt, ROUNDS), packed);
  return JSON.stringify({ emkay: "whole", v: 1, iter: ROUNDS, salt: b64(salt), iv: b64(iv), data: b64(data) });
}

/** The JSON string in a file's text; Error("whole.not_file") or Error("whole.pass.wrong"). */
export async function unlock(text, pass) {
  let f;
  try { f = JSON.parse(text); } catch { throw new Error("whole.not_file"); }
  if (f?.emkay !== "whole" || !f.data) throw new Error("whole.not_file");
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(f.iv) },
      await keyFor(pass, unb64(f.salt), Number(f.iter) || ROUNDS), unb64(f.data));
  } catch { throw new Error("whole.pass.wrong"); }
  return new TextDecoder().decode(await pipe(plain, new DecompressionStream("gzip")));
}

// ------------------------------------------------------------------ asking

/** A small card over Emkay; `build(card, done)` fills it, done(value) closes it. */
function card(build) {
  return new Promise((resolve) => {
    const wrap = document.createElement("div");
    wrap.className = "menu setup-ask whole-ask";
    const inner = document.createElement("div");
    inner.className = "menu-card";
    wrap.append(inner);
    const done = (v) => { wrap.remove(); resolve(v); };
    build(inner, done);
    document.body.append(wrap);
    inner.querySelector("input")?.focus();
  });
}

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

/** The passphrase: twice when choosing it (`twice`), once when opening a file. null: closed. */
function askPass(t, { twice, error = "" }) {
  return card((c, done) => {
    c.append(el("h2", "", t(twice ? "whole.pass.title" : "whole.pass.open")));
    if (twice) c.append(el("p", "small", t("whole.pass.hint")));
    const a = el("input"); a.type = "password"; a.autocomplete = "new-password";
    const b = el("input"); b.type = "password"; b.placeholder = t("whole.pass.again"); b.autocomplete = "new-password";
    const err = el("p", "warn small", error); err.hidden = !error;
    c.append(a);
    if (twice) c.append(b);
    c.append(err);
    const go = el("button", "", t("whole.next"));
    const no = el("button", "secondary", t("close"));
    c.append(go, no);
    const ok = () => {
      if (twice && a.value.length < 8) { err.textContent = t("whole.pass.short"); err.hidden = false; return; }
      if (twice && a.value !== b.value) { err.textContent = t("whole.pass.mismatch"); err.hidden = false; return; }
      done(a.value);
    };
    go.onclick = ok;
    for (const i of [a, b]) i.onkeydown = (e) => { if (e.key === "Enter") ok(); };
    no.onclick = () => done(null);
  });
}

function pickFile() {
  return new Promise((resolve) => {
    const input = el("input");
    input.type = "file";
    input.accept = ".emkay,application/json";
    input.onchange = () => resolve(input.files?.[0] || null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

// ------------------------------------------------------------------ the two actions

/**
 * *Save my whole Emkay*: behind the settings lock, a passphrase chosen twice,
 * then the file is saved. `say(text)` tells how it went.
 */
export async function save({ call, t, lock: settingsLock, say }) {
  if (!(await settingsLock.allow())) return;
  const pass = await askPass(t, { twice: true });
  if (!pass) return;
  say(t("whole.saving"));
  const text = await lock(await packed(call), pass);
  const d = new Date();
  const name = `emkay-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}.emkay`;
  const a = el("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  say(t("whole.saved", { name }));
}

/**
 * *Restore from a file*: behind the settings lock, the file, its passphrase
 * (asked again when wrong), what it holds, then replace or beside. The
 * unlocked JSON waits in the page's IndexedDB for the start that follows.
 * `file` and `pass` may be given (the probe); `choose` likewise ("here"/"beside").
 */
export async function restore({ call, t, lock: settingsLock, say, file = null, pass = null, choose = null }) {
  if (!(await settingsLock.allow())) return;
  file = file || await pickFile();
  if (!file) return;
  const text = typeof file === "string" ? file : await file.text();
  let raw = null, error = "";
  while (raw === null) {
    const p = pass ?? await askPass(t, { twice: false, error });
    if (p === null) return;
    try { raw = await unlock(text, p); }
    catch (e) {
      if (e.message === "whole.not_file") { say(t("whole.not_file")); return; }
      error = t("whole.pass.wrong");
      if (pass !== null) { say(error); return; }
    }
  }
  const answer = await call("whole_summary", { raw });
  if (!answer?.ok) { say(t("whole.not_file")); return; }
  const s = answer.summary;
  const mode = choose || await card((c, done) => {
    const when = s.made ? new Date(s.made * 1000).toLocaleString() : "?";
    c.append(el("h2", "", t("whole.restore.title")), el("p", "", t("whole.holds", { date: when })));
    const ul = el("ul");
    const li = (k, v) => ul.append(el("li", "", t(k, v)));
    if (s.lang) li("whole.holds.lang", { lang: s.lang });
    if (s.skill_settings.length) li("whole.holds.settings", { n: s.skill_settings.length });
    if (s.skills.length) li("whole.holds.skills", { n: s.skills.length, skills: s.skills.map((x) => x.replace(/^ovos-skill-/, "")).join(", ") });
    if (s.code) li("whole.holds.code");
    if (s.learners) li("whole.holds.learners");
    c.append(ul);
    const here = el("button", "", t("whole.replace"));
    const beside = el("button", "secondary", t("whole.beside"));
    const no = el("button", "secondary", t("close"));
    here.onclick = () => { if (confirmHere()) done("here"); };
    function confirmHere() {
      if (here.dataset.sure) return true;
      here.dataset.sure = "1";
      here.textContent = t("whole.replace.sure");
      here.classList.add("danger");
      return false;
    }
    beside.onclick = () => done("beside");
    no.onclick = () => done(null);
    c.append(here, beside, no);
  });
  if (!mode) return;
  const d = new Date();
  const id = `restored-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;
  try {
    await keep({ mode, id, raw });
  } catch {
    say(t("whole.too_big"));
    return;
  }
  // "here": this Emkay again (its own address, a profile's too); "beside": the
  // plain address – the next start runs it in its own storage and gives it a link
  location.href = mode === "here" ? location.pathname + location.search : location.pathname;
}

// The restore waits for the next start in the page's own IndexedDB – a whole
// Emkay can be bigger than sessionStorage takes – and is read once.
function db() {
  return new Promise((ok, fail) => {
    const r = indexedDB.open(PENDING, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("p");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}
async function keep(value) {
  const d = await db();
  await new Promise((ok, fail) => {
    const tx = d.transaction("p", "readwrite");
    tx.objectStore("p").put({ ...value, at: Date.now() }, "next");
    tx.oncomplete = ok;
    tx.onerror = () => fail(tx.error);
  });
  d.close();
}

/** The restore waiting for this start (read once, and only within ten minutes): {mode, id, raw} or null. */
export async function pending() {
  try {
    const d = await db();
    const p = await new Promise((ok) => {
      const tx = d.transaction("p", "readwrite");
      const store = tx.objectStore("p");
      const get = store.get("next");
      get.onsuccess = () => { store.delete("next"); ok(get.result || null); };
      get.onerror = () => ok(null);
    });
    d.close();
    return p?.raw && ["here", "beside"].includes(p.mode) && Date.now() - p.at < 600000 ? p : null;
  } catch { return null; }
}
