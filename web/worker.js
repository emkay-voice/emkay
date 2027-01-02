// Emkay – the OVOS side of the page.
//
// Pyodide runs in this (module) Web Worker, so a busy Python (a slow skill,
// a padaos compile) never freezes the face. The page sends commands and gets
// answers and events back:
//
//   page -> worker   {id, cmd, ...args}
//   worker -> page   {id, result} | {id, error}            answer to a command
//                    {kind: "status", text, progress}      boot progress
//                    {kind: "gui"|"audio"|"bus", payload[, data]}   from OVOS
//
// What is downloaded, and from where, is described by build.json, which
// tools/build_site.py writes next to this file.

import { matchLang } from "./langs.js";
import * as netlog from "./netlog.js";
import { MOUNT, mountBundle, release as releaseBundle } from "./bundle-fs.js";
import { capture } from "./screenlog.js";

// its warnings and errors, for the page's log (?log, screenlog.js)
capture((line) => self.postMessage({ kind: "log", line }), "ovos");

// every request this worker makes goes into the network log (netlog.js),
// which also keeps "local only" (ovos-phal-plugin-browser switches it through emkayNet)
netlog.install();
globalThis.emkayNet = { setLocalOnly: netlog.setLocalOnly, isLocalOnly: netlog.isLocalOnly, recent: netlog.recent };

// JavaScript Promise Integration (Chrome/Edge 137+, Firefox 153+, Safari 27+):
// Python can wait for a Promise where it is. Without it Python's waits return
// at once (browser.py), and the speech that runs on the device – Whisper and
// Piper, which wait for whisper.js and piper.js – can't run at all (speech.py
// says so: emkay.speech.waiting, reason "browser").
const JSPI = typeof WebAssembly?.Suspending === "function";
globalThis.emkayJSPI = JSPI;

// A speech model's download (whisper.js, piper.js), for the page's status
// line (app.js modelStatus): what ("stt", "tts"), its name, progress 0..1 and
// state ("loading" = fetched, "reading" = from the phone's cache, "ready", "error"). Progress is sent at most every 300 ms.
// An "error" may say why (detail): the page shows it.
const lastProgress = new Map();
const opening = new Map();      // what:name -> [what, name] while it loads (speechWorker.onerror)
globalThis.emkayModelProgress = (what, name, progress, state = "loading", detail = "") => {
  const key = `${what}:${name}`, now = Date.now();
  const busy = state === "loading" || state === "reading";   // fetched, or read from the phone
  if (busy) opening.set(key, [what, name]); else opening.delete(key);
  if (busy && progress > 0 && now - (lastProgress.get(key) || 0) < 300) return;
  lastProgress.set(key, now);
  self.postMessage({ kind: "model", payload: { what, name, progress, state, detail: String(detail || "") } });
};

// The speech models (piper.js, whisper.js, mt.js) run in a worker of their
// own (speech-worker.js), started the first time one is needed: ONNX there
// does not hold up Pyodide and OVOS here (#4).
let speechWorker = null;
const speechCalls = new Map();          // id -> {resolve, reject}
let speechIds = 0;

function speech() {
  if (speechWorker) return speechWorker;
  speechWorker = new Worker(new URL("./speech-worker.js", import.meta.url), { type: "module" });
  speechWorker.onmessage = ({ data }) => {
    if (data.kind === "model") return globalThis.emkayModelProgress(...data.args);
    if (data.kind === "log") return self.postMessage(data);   // to the page's log (screenlog.js)
    if (data.kind === "net") return netlog.add(data.entry);
    const call = speechCalls.get(data.id);
    if (!call) return;
    speechCalls.delete(data.id);
    if ("error" in data) {
      const e = new Error(data.error);
      e.name = data.name;
      call.reject(e);
    } else call.resolve(data.result);
  };
  speechWorker.onerror = (e) => {
    const why = `the speech worker stopped${e.message ? `: ${e.message}` : " (out of memory?)"}`;
    console.error("[emkay]", why);
    for (const call of speechCalls.values()) call.reject(new Error(why));
    speechCalls.clear();
    // a model it was opening will not be ready: the page says so, and why
    for (const [what, name] of [...opening.values()]) globalThis.emkayModelProgress(what, name, 0, "error", why);
    speechWorker = null;                 // the next call starts a new one
  };
  speechWorker.postMessage({ kind: "local-only", on: netlog.isLocalOnly() });
  return speechWorker;
}

/** mod.fn(...args) in the speech worker; `transfer` are buffers handed over. */
function speechCall(mod, fn, args, transfer = []) {
  const id = ++speechIds;
  const caller = globalThis.emkayNetCaller || null;
  return new Promise((resolve, reject) => {
    speechCalls.set(id, { resolve, reject });
    speech().postMessage({ id, mod, fn, args, caller }, transfer);
  });
}

// "local only" holds in the speech worker too
globalThis.emkayNet.setLocalOnly = (on) => {
  netlog.setLocalOnly(on);
  speechWorker?.postMessage({ kind: "local-only", on: !!on });
};

// Piper TTS (web/piper.js) through `js`. Emkay's own OVOS speaks with phoonnx
// (#490); the browser tests make the sentences they hear with this
globalThis.emkayPiper = {
  // speed: 1 is normal, 0.8 a little slower (SSML <prosody rate>, emkay-voice/blocks#3)
  synth: (text, voice, speaker, speed) => speechCall("piper", "synth", [String(text), String(voice), Number(speaker ?? 0), Number(speed ?? 1) || 1]),
  ready: (voice) => speechCall("piper", "ready", [String(voice)]),
};

// Whisper STT on the phone (web/whisper.js), for ovos-stt-plugin-whisper-browser
// through `js`; loaded the first time Whisper is chosen
globalThis.emkayWhisper = {
  ready: (model) => speechCall("whisper", "ready", [String(model)]),
  // a copy of the samples, now: `pcm` may be a view into Pyodide's memory
  transcribe: (pcm, rate, lang, model) => {
    const own = pcm.slice();
    return speechCall("whisper", "transcribe", [own, rate, lang, model], [own.buffer]);
  },
};

// ONNX models for Python plugins (py/emkay_mobile/shims/onnxruntime, web/ortshim.js):
// copies, now, of what may be views into Pyodide's memory
globalThis.emkayOrt = {
  create: (bytes, durations) => { const own = bytes.slice(); return speechCall("ort", "create", [own, !!durations], [own.buffer]); },
  release: (id) => { speechCall("ort", "release", [id]).catch(() => {}); },
  run: (id, names, feeds) => speechCall("ort", "run", [id, [...names],
    [...feeds].map((f) => ({ name: f.name, type: f.type, dims: [...f.dims], data: f.data.slice() }))]),
};

// Hugging Face files for Python plugins, kept in the browser's cache (py/emkay_mobile/hub_cache.py, web/hub.js)
globalThis.emkayHub = {
  get: (url, name, what) => speechCall("hub", "get", [String(url), String(name), String(what ?? "tts")]),
  ready: (urls, name) => speechCall("hub", "ready", [[...urls].map(String), String(name)]),
};

// Machine translation for Emkay Dev's "Add language" (web/mt.js), for
// py/emkay_mobile/translate.py through `js`; loaded the first time it is asked for
globalThis.emkayMT = {
  side: (lang) => speechCall("mt", "side", [String(lang)]),
  ready: (lang) => speechCall("mt", "ready", [String(lang)]),
  generate: (lang, ids) => speechCall("mt", "generate", [String(lang), Array.from(ids)]),
};

let py = null;    // the Pyodide instance
let main = null;  // the Python module emkay_mobile.worker_main
// OVOS is up (boot has `main`): bus messages that come before it, from the
// screen as it connects, wait for it instead of being lost (#293)
let ovosUp;
const ovosReady = new Promise((resolve) => { ovosUp = resolve; });
const whenUp = (fn) => async (args) => { if (!main) await ovosReady; return fn(args); };
let jediLoaded = false;   // Jedi, for Emkay Code's questions (dev_code): fetched the first time
const build = fetch("build.json", { cache: "no-cache" }).then((r) => r.json());

/** Tell the page how the boot is going (shown on the start screen). */
// the start, step by step, for the terminal's dmesg (terminal#52): seconds since the worker began
const bootLog = [];
function status(key, progress, vars) {
  if (bootLog.length < 500) bootLog.push({ t: performance.now() / 1000, key, vars: vars ? { ...vars } : null });
  self.postMessage({ kind: "status", key, vars, progress });   // texts: i18n.js
}
self.termBootLog = () => JSON.stringify(bootLog);
// ... and from Python while OVOS starts (worker_main._boot_status: skills loaded)
globalThis.emkayBootStatus = (key, progress, vars) => status(key, progress ?? undefined, vars);

/**
 * Called from Python (worker_main._post) with something for the page.
 * `data`, when given, is a Uint8Array; its buffer is transferred, not copied.
 */
function post(kind, payload, data) {
  if (data) {
    const bytes = data.slice();  // own buffer, so it can be transferred
    self.postMessage({ kind, payload: JSON.parse(payload), data: bytes.buffer }, [bytes.buffer]);
  } else {
    self.postMessage({ kind, payload });
  }
}

/** Fetch a file as bytes, reporting progress under `label`. */
async function fetchBytes(url, label, vars) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const total = Number(r.headers.get("content-length")) || 0;
  const reader = r.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (total) status(label, got / total, vars);
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/** Safe mode (#217): what is stored is read, never written back. */
let readOnly = false;

/** Copy the IndexedDB-backed folders in (populate=true) or out (false). */
function syncfs(populate) {
  if (!populate && readOnly) return Promise.resolve();
  return new Promise((ok, fail) => py.FS.syncfs(populate, (e) => (e ? fail(e) : ok())));
}

/** Emkay Terminal: what its commands changed in ~/.local is kept, once typing pauses (#305). */
let termTimer = null;
const termMounts = [];   // My folder (mount): what is changed there is written to the real folder too
// what is mounted, for the terminal's mount and /proc/mounts (terminal#52)
self.termMountList = () => {
  const FS = py.FS, kinds = Object.entries(FS.filesystems);
  return JSON.stringify(FS.getMounts(FS.root.mount).map((m) => ({
    path: m.mountpoint,
    type: termMounts.some((t) => t.path === m.mountpoint) ? "nativefs"
      : (kinds.find(([, fs]) => fs === m.type)?.[0] || "?").toLowerCase(),
  })));
};
// umount: what was changed goes to the real folder first, then the folder goes
self.termUnmount = async (path) => {
  const i = termMounts.findIndex((t) => t.path === path);
  if (i < 0) return false;
  const [m] = termMounts.splice(i, 1);
  try { await m.syncfs(); } catch (e) { console.error("[emkay] umount sync:", e); }
  try { py.FS.unmount(path); py.FS.rmdir(path); } catch (e) { console.error("[emkay] umount:", e); }
  return true;
};
function termKeep() {
  clearTimeout(termTimer);
  termTimer = setTimeout(() => {
    syncfs(false).catch(() => {});
    for (const m of termMounts) m.syncfs().catch?.(() => {});
  }, 2000);
}

/**
 * The languages OVOS will boot in, of those the site has pre-trained
 * intents for: its `lang` and `secondary_langs` as ovos-config merges them
 * (the user layer mycroft.conf over the assistant layer runtime.conf),
 * else the phone's language as boot._phone_language picks it, else en-US.
 * `want` – the language a page driving a dev Emkay asked for (?dev&lang=,
 * #135) – comes before all of them, as boot writes it into the user layer.
 * Read from the files before Python runs, so only these are downloaded.
 */
function bootLanguages(siteLangs, want = null) {
  const read = (name) => {
    try { return JSON.parse(py.FS.readFile(`/home/pyodide/.config/mycroft/${name}`, { encoding: "utf8" })); }
    catch { return {}; }
  };
  const user = read("mycroft.conf");
  const assistant = read("runtime.conf");
  const phone = (self.navigator.languages || [self.navigator.language])
    .map((l) => matchLang(l, siteLangs)).find(Boolean);
  const lang = want ?? matchLang(user.lang ?? assistant.lang, siteLangs) ?? phone
    ?? matchLang("en-US", siteLangs) ?? siteLangs[0];
  const extra = (user.secondary_langs ?? assistant.secondary_langs ?? [])
    .map((l) => matchLang(l, siteLangs)).filter(Boolean);
  return [...new Set([lang, ...extra])].filter(Boolean);
}

/** A folder and everything in it, gone from Python's file system (not from IndexedDB). */
function removeTree(path) {
  let st;
  try { st = py.FS.lstat(path); } catch { return; }
  if (!py.FS.isDir(st.mode)) { py.FS.unlink(path); return; }
  for (const name of py.FS.readdir(path)) {
    if (name !== "." && name !== "..") removeTree(`${path}/${name}`);
  }
  py.FS.rmdir(path);
}

/**
 * Start Python, unpack OpenVoiceOS and boot it. Only the intent caches and
 * m2v models of the languages OVOS boots in are fetched (bootLanguages);
 * downloads already on this device (same hash) are skipped.
 */
async function boot({ userConfig, crashed = false, dev = false, safe = false, device = {}, setup = null, restore = null }) {
  const b = await build;
  status("boot.python");
  const index = new URL(b.pyodide_index, self.location).href;  // served with the site
  const { loadPyodide } = await import(`${index}pyodide.mjs`);   // Pyodide 314: module workers only
  py = await loadPyodide({ indexURL: index });

  // ~/.config (mycroft.conf, skill settings) and ~/.local (intent cache,
  // models, skill data) live in IndexedDB, like the disk of a device. A dev
  // Emkay (Blocks, Code) keeps its own: served from the house it runs on the
  // same address as the Emkay you use there (emkay-voice/blocks#51), and an
  // IndexedDB is named after where it is mounted.
  // An Emkay started from a ready-made setup (setup.js, #325) keeps its own
  // too, named after the setup: a tester's link never touches the tester's
  // own Emkay. The models are in the browser's cache, which all of them share.
  const home = "/home/pyodide";
  // A dev Emkay started with a profile (?dev&setup=…, emkay-voice/code#35)
  // keeps one per profile: a test in Danish at age 8 never mixes with one in
  // English as a grown-up, nor with the dev Emkay without a profile.
  const own = dev ? (setup?.id ? `/home/pyodide-dev-${setup.id}` : "/home/pyodide-dev")
    : setup?.id ? `/home/pyodide-setup-${setup.id}` : "";
  for (const d of [".config", ".local"]) {
    const disk = own ? `${own}/${d}` : `${home}/${d}`;
    py.FS.mkdirTree(disk);
    py.FS.mount(py.FS.filesystems.IDBFS, {}, disk);
    if (own) { py.FS.mkdirTree(home); py.FS.symlink(disk, `${home}/${d}`); }
  }
  // OVOS' logs (~/.local/state/mycroft/*.log, written for the terminal, emkay#319/terminal#52)
  // are in ~/.local as on any OVOS, but a log is not kept: left out of what IndexedDB stores.
  // Only the logs – OVOS keeps more there that must stay (schedule.json: alarms, reminders)
  const idbfs = py.FS.filesystems.IDBFS;
  const localSet = idbfs.getLocalSet;
  const isLog = (p) => p.includes("/.local/state/mycroft/") && p.endsWith(".log");
  idbfs.getLocalSet = (mount, callback) => localSet.call(idbfs, mount, (err, set) => {
    if (set) for (const p of Object.keys(set.entries)) if (isLog(p)) delete set.entries[p];
    callback(err, set);
  });
  await syncfs(true);
  // A setup that is never kept (kiosk, #326): every start begins from the
  // setup – the settings, the skills' data and what was said are gone; the
  // skills it installed and the downloads stay, so a start doesn't fetch them again
  if (setup?.persist === "never") {
    for (const name of py.FS.readdir(`${home}/.config`)) if (name !== "." && name !== "..") removeTree(`${home}/.config/${name}`);
    let shared = [];
    try { shared = py.FS.readdir(`${home}/.local/share`); } catch {}
    for (const name of shared) if (!["emkay-mobile", ".", ".."].includes(name)) removeTree(`${home}/.local/share/${name}`);
    console.info("[emkay] setup never kept: starting from the setup");
  }
  // Safe mode (?safe, #217): nothing is written back from here on, and the
  // settings (~/.config: mycroft.conf, the skills' settings), the skills
  // installed here (~/.local/lib) and Emkay Dev's skills are left out - in
  // memory only, so the next normal start has them all again. Downloads
  // (models, intent caches) are still used.
  if (safe) {
    readOnly = true;
    for (const d of [".config/mycroft", ".local/lib", ".local/share/emkay-dev"]) removeTree(`${home}/${d}`);
    console.info("[emkay] safe mode: no installed skills, default settings, nothing saved");
  }
  netlog.attach(py.FS);   // the log's file is in ~/.local

  status("boot.packages");
  await py.loadPackage(b.pyodide_packages, { messageCallback: () => {} });

  // the OVOS packages from disk (bundle-fs.js); else unpacked into memory
  const abs = (u) => new URL(u, self.location).href;
  const fromDisk = await mountBundle(py, {
    zipUrl: abs(b.bundle),
    files: b.bundle_files && { data: abs(b.bundle_files.data), index: abs(b.bundle_files.index), size: b.bundle_files.size },
    zip: () => fetchBytes(b.bundle, "boot.ovos"),
    progress: (f) => status("boot.ovos", f),
  });
  if (!fromDisk) py.FS.writeFile("/tmp/bundle.zip", await fetchBytes(b.bundle, "boot.ovos"));
  py.globals.set("BUNDLE_MOUNT", fromDisk ? MOUNT : "");

  // which downloads this device already has, by hash
  const stamp = `${home}/.local/share/emkay-mobile/downloads.json`;
  let have = {};
  try { have = JSON.parse(py.FS.readFile(stamp, { encoding: "utf8" })); } catch {}
  // a dev Emkay's language from the page (?dev&lang=, #135): one the site
  // has intents for, else the page's wish is dropped and the usual one is used
  const siteLangs = Object.keys(b.intent_cache || {});
  // – or a ready-made setup's own: an English setup in a Danish browser gets the
  // English sentences ready-learned, instead of learning them all here (minutes)
  const asked = userConfig?.lang || setup?.lang;
  const want = asked ? matchLang(asked, siteLangs) : null;
  if (userConfig?.lang) { if (want) userConfig.lang = want; else delete userConfig.lang; }
  const langs = bootLanguages(siteLangs, want);
  const bases = new Set(langs.map((l) => l.split("-")[0].toLowerCase()));
  for (const [lang, entry] of Object.entries(b.intent_cache || {})) {
    if (!langs.includes(lang) || have[`intents-${lang}`] === entry.hash) continue;
    const zip = await fetchBytes(entry.url, "boot.intents", { lang });
    py.FS.writeFile(`/tmp/intents-${lang}.zip`, zip);
    have[`intents-${lang}`] = entry.hash;
  }
  for (const [lang, entry] of Object.entries(b.m2v_models || {})) {
    if (!bases.has(lang) || have[`m2v-${lang}`] === entry.hash) continue;
    const zip = await fetchBytes(entry.url, "boot.m2v", { lang });
    py.FS.writeFile(`/tmp/m2v-${lang}.zip`, zip);
    have[`m2v-${lang}`] = entry.hash;
  }

  status("boot.unpack");
  py.globals.set("DOWNLOADS", JSON.stringify(have));
  await py.runPythonAsync(`
import glob, os, site, zipfile, importlib
# the OVOS packages: mounted from disk (bundle-fs.js), before site-packages,
# where they were unpacked before (theirs win over Pyodide's own); else a
# fresh copy every boot, from the browser's HTTP cache, into memory
if BUNDLE_MOUNT:
    import sys
    site.addsitedir(BUNDLE_MOUNT)
    sys.path.remove(BUNDLE_MOUNT)
    sp = site.getsitepackages()[0]
    sys.path.insert(sys.path.index(sp) if sp in sys.path else 0, BUNDLE_MOUNT)
else:
    zipfile.ZipFile("/tmp/bundle.zip").extractall(site.getsitepackages()[0])
    os.remove("/tmp/bundle.zip")
# pre-trained padatious networks, where padatious keeps its cache
for z in glob.glob("/tmp/intents-*.zip"):
    zipfile.ZipFile(z).extractall(os.path.expanduser("~/.local/share/mycroft"))
    os.remove(z)
# m2v intent models, one folder per language (see boot.M2V_DIR)
for z in glob.glob("/tmp/m2v-*.zip"):
    zipfile.ZipFile(z).extractall(os.path.expanduser("~/.local/share/emkay-mobile/m2v"))
    os.remove(z)
os.makedirs(os.path.expanduser("~/.local/share/emkay-mobile"), exist_ok=True)
with open(os.path.expanduser("~/.local/share/emkay-mobile/downloads.json"), "w") as f:
    f.write(DOWNLOADS)
importlib.invalidate_caches()
`);
  // the browser knows its time zone; the timezonefinder stand-in reports it
  py.runPython(`import os; os.environ["EMKAY_TZ"] = ${JSON.stringify(Intl.DateTimeFormat().resolvedOptions().timeZone)}`);
  // the device's memory as the browser reports it (Chrome rounds it down to
  // a power of two; Safari and Firefox say nothing), and whether the last start ended
  // with the page closed (app.js, opening): boot.py picks the light STT model
  py.runPython(`import os; os.environ["EMKAY_DEVICE_MEMORY"] = ${JSON.stringify(String(self.navigator.deviceMemory ?? ""))}; ` +
    `os.environ["EMKAY_LAST_START_CRASHED"] = ${JSON.stringify(crashed ? "1" : "")}`);
  // Emkay Light or the full Emkay (boot.py, profile.py, #210): a phone or
  // tablet, the voices the browser has on the device, and ?profile= (app.js, deviceInfo)
  py.globals.set("DEVICE_INFO", JSON.stringify({
    EMKAY_DEVICE_MOBILE: device.mobile ? "1" : "",
    EMKAY_LOCAL_VOICES: (device.localVoices || []).join(","),
    EMKAY_PROFILE_FORCE: device.profile || "",
  }));
  py.runPython(`import json, os; os.environ.update(json.loads(DEVICE_INFO))`);
  // the ready-made setup (setup.py reads it, #325)
  py.globals.set("EMKAY_SETUP", setup ? JSON.stringify(setup) : "");
  py.runPython(`import os; os.environ["EMKAY_SETUP"] = EMKAY_SETUP`);
  // a whole Emkay from a file, decrypted by the page (whole.js, #332): boot.py lays it in first
  py.globals.set("EMKAY_RESTORE", restore || "");
  py.runPython(`import os; os.environ["EMKAY_RESTORE"] = EMKAY_RESTORE`);
  // OVOS' default language is the phone's when the site has intents for it
  // (boot._phone_language); these are the phone's languages and the site's
  // which Emkay this is, for ovos-skill-about-emkay's page (its version and when it was built)
  py.globals.set("EMKAY_BUILD", JSON.stringify({ version: b.version || "", build: b.build || "", built: b.built || "" }));
  py.runPython(`import os; os.environ["EMKAY_BUILD"] = EMKAY_BUILD`);
  py.globals.set("PHONE_LANGS", (self.navigator.languages || [self.navigator.language]).join(","));
  py.globals.set("SITE_LANGS", Object.keys(b.intent_cache || {}).join(","));
  py.runPython(`import os; os.environ["EMKAY_PHONE_LANGS"] = PHONE_LANGS; os.environ["EMKAY_SITE_LANGS"] = SITE_LANGS`);

  status("boot.start");
  main = py.pyimport("emkay_mobile.worker_main");
  const info = JSON.parse(main.start(post, userConfig ? py.toPy(userConfig) : null));
  // OVOS is up and the speech models start opening: the bundle's files are
  // read from disk from now on, not kept in memory (bundle-fs.js)
  releaseBundle();
  info.site_langs = Object.keys(b.intent_cache || {});
  info.wake_words = b.wake_words || [];   // what wakeword.js can hear (app.js)
  info.precise_models = b.precise_models || {};   // Precise models on the site, by OVOS' model URL
  info.intent_langs = langs;   // what this boot has intents for (app.js)
  status("boot.ready", 1);
  ovosUp();
  // Python's deferred work (padatious' training pass) runs from here on,
  // whenever this worker is idle. Keep the disk in step with what skills
  // and the setup page write.
  syncfs(false).catch(() => {});
  setInterval(() => syncfs(false).catch(() => {}), 10000);
  return info;
}

/**
 * Call a Python function so that it may wait (JSPI, issue #20): entered
 * with callPromising, a time.sleep or Event.wait in it suspends Python
 * where it is, and this worker goes on with the page's next messages. Where
 * the browser has no JSPI (older browsers) it is an ordinary call, and Python's
 * waits return at once (browser.py). Every PyProxy has callPromising, also
 * where the browser has no JSPI – there it throws ("WebAssembly stack
 * switching not supported"), so ask the browser, not the proxy.
 */
const promising = (fn, ...args) => (JSPI ? fn.callPromising(...args) : fn(...args));

/** Everything the page can ask for. Each returns a value or a Promise. */
const commands = {
  boot,
  gui_message: whenUp(({ raw }) => promising(main.gui_message, raw)),
  // the screen (web/gui-web.js): its bus socket, GUI resync, a skill's own page files
  core_open: ({ open }) => main.core_open(open),
  ha_link: ({ on }) => main.ha_link(on),
  core_send: whenUp(({ raw }) => promising(main.core_send, raw)),
  gui_sync: whenUp(() => promising(main.gui_sync)),
  res_file: ({ path }) => main.res_file(path) ?? null,   // a Uint8Array or null
  web_pages: () => JSON.parse(main.web_pages()),         // ["<skill>/<page>", …]: skills' own ovos-gui-web pages
  say: ({ text }) => promising(main.say, text),
  record_begin: () => promising(main.record_begin),
  wakeword: ({ name }) => promising(main.wakeword, name),
  heard_text: ({ text }) => promising(main.heard_text, text),
  sound_bytes: ({ uri }) => main.sound_bytes(uri),
  // your own music (web/localmedia.js, py/emkay_mobile/local_media.py)
  local_media_listing: ({ folder, entries, keep }) => main.local_media_listing(folder, JSON.stringify(entries), keep),
  local_media_tags: ({ path, head, tail }) => main.local_media_tags(path, new Uint8Array(head), new Uint8Array(tail)),
  local_media_done: ({ keep }) => main.local_media_done(keep),
  local_media_page: ({ state }) => main.local_media_page(JSON.stringify(state)),
  local_media_forget: () => main.local_media_forget(),
  // where Emkay hears, speaks and thinks, for the privacy chip's page (py/emkay_mobile/privacy_page.py)
  privacy_page: whenUp(({ state }) => main.privacy_page_state(JSON.stringify(state))),
  room_audio: ({ pcm }) => promising(main.room_audio, new Uint8Array(pcm)),
  heard: ({ pcm, rate }) => promising(main.heard, new Uint8Array(pcm), rate),
  recorded: ({ pcm, rate, name }) => promising(main.recorded, new Uint8Array(pcm), rate, name),
  playback_started: ({ ident, visemes }) => promising(main.playback_started, ident, JSON.stringify(visemes || [])),
  playback_ended: ({ ident }) => promising(main.playback_ended, ident),
  /** One request for the settings panel (see sw.js and panel.py). */
  panel_request: async ({ method, path, query, headers, body, unlocked }) =>
    main.panel_request(method, path, query, JSON.stringify(headers), body ? new Uint8Array(body) : null, !!unlocked),
  /** Something the page saw for the PHAL plugin (device.js, ovos-phal-plugin-browser). */
  phal_event: ({ event, data }) => promising(main.phal_event, event, JSON.stringify(data ?? {})),
  /** The page's WebRTC for ovos-PHAL-plugin-peers (web/peers.js, py/emkay_mobile/peers_link.py). */
  peers_event: ({ event, ...args }) => promising(main.peers_event, event, JSON.stringify(args)),
  /** Write the IndexedDB-backed folders now (before a reload). */
  sync: () => syncfs(false),
  /** The page's answer to the PHAL plugin's location request. */
  phal_position: ({ lat, lon, error }) => promising(main.phal_position, lat ?? null, lon ?? null, error ?? null),
  /** The network log: every request this worker made in the last days (netlog.js). */
  net_log: () => netlog.entries(),
  net_clear: () => netlog.clear(),
  /** How Emkay hears and speaks now, for "What's happening?" (activity.js). */
  activity_setup: () => JSON.parse(main.activity_setup()),
  /** The last sentences step by step, for the x-ray (xray.js, ovos-xray). */
  xray_turns: () => JSON.parse(main.xray_turns()),
  readiness: () => JSON.parse(main.readiness()),   // what Emkay still waits for before it can answer (settle.py)
  /** The code behind one step of a sentence ("Show the code", depth 2). */
  xray_code: ({ turn, part }) => JSON.parse(main.xray_code(turn || "", part)),
  /** A sentence's recorded code ("Follow the code", depth 3), and recording on or off. */
  xray_trace: ({ turn }) => JSON.parse(main.xray_trace(turn || "")),
  xray_record: ({ on }) => main.xray_record(!!on),
  /** How alike m2v finds sentences, or the intents nearest one (AI Teacher, embeddings). */
  xray_meaning: ({ sentence, others, lang }) =>
    JSON.parse(main.xray_meaning(sentence || "", others ? py.toPy(others) : null, lang || null)),
  /** Where Emkay listens and speaks, now and can (#151): the privacy page's places (privacy_page.py, #500). */
  speech_options: () => JSON.parse(main.speech_options()),
  set_speech: ({ what, module }) => {
    const ok = main.set_speech(what, module);
    if (ok) syncfs(false);   // kept in mycroft.conf for the next start
    return ok;
  },
  /** The control panel's code locks Emkay's own settings too (#151). */
  share_setup: () => JSON.parse(main.share_setup()),
  whole_pack: () => main.whole_pack(),
  whole_summary: ({ raw }) => JSON.parse(main.whole_summary(String(raw))),
  apply_setup_here: async ({ setup }) => {
    const out = JSON.parse(await promising(main.apply_setup_here, JSON.stringify(setup)));
    await syncfs(false);   // kept for the start that follows
    return out;
  },
  lock_state: () => main.lock_state(),
  unlock: ({ code }) => main.unlock(String(code ?? "")),
  /** OpenVoiceOS' servers until the device's speech is ready – chosen, this start only (speech.py). */
  servers_meanwhile: ({ remember } = {}) => {
    main.servers_meanwhile(remember || "");
    if (remember) syncfs(false);   // kept in mycroft.conf for the next start
  },
  // Emkay Dev (?dev, web/dev.js and py/emkay_mobile/dev.py): a skill from VS Code
  dev_enable: () => main.dev_enable(),
  dev_load: async ({ skillId, files, requirements, kind, entry }) => {
    const out = await main.dev_load(skillId, JSON.stringify(files), JSON.stringify(requirements || []),
                                    kind || "skill", entry || "");
    syncfs(false);   // the files are in ~/.local: kept for the next reload
    return out;
  },
  dev_unload: ({ skillId, restore }) => promising(main.dev_unload, skillId, restore !== false),
  dev_skills: () => main.dev_skills(),
  dev_lang: () => main.dev_lang(),
  dev_house: ({ base, key }) => main.dev_house(base, key || ""),
  dev_house_event: ({ type, data }) => main.dev_house_event(type, JSON.stringify(data || {})),
  dev_house_answer: ({ id, data }) => main.dev_house_answer(String(id || ""), JSON.stringify(data || {})),
  dev_speak: ({ text, listen, tag }) => promising(main.dev_speak, text, !!listen, tag || ""),
  dev_capture: ({ on }) => main.dev_capture(!!on),
  dev_test: async ({ row }) => await main.dev_test(JSON.stringify(row)),
  dev_translate: async ({ lang, files }) => await main.dev_translate(lang, JSON.stringify(files)),
  // Emkay Code's debugger (debugger.py): a plain call – it never waits itself,
  // it tells a paused skill (waiting with JSPI) to go on
  dev_debug: ({ request }) => main.dev_debug(JSON.stringify(request)),
  // the editor's questions about the skill's Python (code_help.py); Jedi is a
  // lazy package, fetched from the site the first time it is asked
  dev_code: async ({ request }) => {
    if (!jediLoaded) {
      await py.loadPackage(["jedi"], { messageCallback: () => {} });
      jediLoaded = true;
    }
    return main.dev_code(JSON.stringify(request));
  },
  // skills from GitHub (?install=github:owner/repo, app.js; py/emkay_mobile/github.py)
  gh_installed: () => JSON.parse(main.gh_installed()),
  // what is installed here, for the store shown in Emkay (app.js storeTold)
  store_installed: () => JSON.parse(main.store_installed()),
  // what OVOS Atlas may know of all that is installed here (app.js, Emkay Dev → This Emkay on the map)
  atlas_names: () => JSON.parse(main.atlas_names()),
  /** What GitHub says about a repo, for the page to show before installing (in the network log, as all this worker fetches). */
  gh_info: async ({ owner, repo }) => {
    const r = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      { headers: { Accept: "application/vnd.github+json" } });
    if (!r.ok) return { error: r.status };
    const j = await r.json();
    return { name: j.full_name, about: j.description || "", url: j.html_url, owner: j.owner?.login,
      stars: j.stargazers_count, pushed: j.pushed_at, license: j.license?.spdx_id || "",
      branch: j.default_branch, archived: !!j.archived };
  },
  gh_install: async ({ spec }) => {
    const out = JSON.parse(await main.gh_install(spec));
    await syncfs(false);   // the package is in ~/.local: kept for the next reload
    return out;
  },
  // "Ask the house's assistant when I don't know": installs or removes
  // ovos-persona and ovos-peer-persona-plugin (py/emkay_mobile/house_persona.py)
  house_persona: async ({ on }) => {
    const out = JSON.parse(await main.house_persona(!!on));
    await syncfs(false);
    return out;
  },
  // the switch "Emkay Light" (py/emkay_mobile/profile.py, #210); the page starts again after it
  set_profile: async ({ profile }) => {
    const out = JSON.parse(main.set_profile(String(profile)));
    await syncfs(false);
    return out;
  },
  gh_remove: async ({ name }) => {
    const out = JSON.parse(await main.gh_remove(name));
    await syncfs(false);
    return out;
  },
  // Emkay Terminal (web/terminal.js, py/emkay_mobile/terminal.py, #305):
  // installed when turned on; what it writes comes back as "term" messages
  term_available: () => !!main?.term_available(),
  term_turn_on: async () => {
    const out = JSON.parse(await main.term_turn_on());
    await syncfs(false);   // the package is in ~/.local: kept for the next reload
    return out;
  },
  // the terminal's session is `sid`: `id` is the call's own (self.onmessage takes it for the answer)
  term_open: async ({ sid, cols, rows, lang }) => {
    const b = await build;
    // what the browser tells about the device, for df, free and top
    const est = await navigator.storage?.estimate?.().catch(() => null);
    const device = JSON.stringify({ quota: est?.quota || 0, usage: est?.usage || 0,
      folders: typeof self.FileSystemDirectoryHandle === "function",
      deviceMemory: navigator.deviceMemory || 0, cores: navigator.hardwareConcurrency || 1, ua: navigator.userAgent });
    return main.term_open(String(sid), cols, rows, lang || "", `Emkay ${b.version} · build ${b.build}`, device);
  },
  // a command may wait (JSPI), and what it changed in ~/.local is kept a moment later
  term_input: async ({ sid, data }) => { await promising(main.term_input, String(sid), String(data)); termKeep(); },
  term_resize: ({ sid, cols, rows }) => main.term_resize(String(sid), cols, rows),
  term_answer: ({ aid, value }) => main.term_answer(String(aid), JSON.stringify(value ?? null)),
  // My folder: the folder the page was given, under /mnt/<its name> (Pyodide's native file system)
  term_mount: async ({ aid, handle }) => {
    let path = null;
    if (handle) {
      path = `/mnt/${handle.name.replace(/[^\w .-]/g, "_")}`;
      try {
        py.FS.mkdirTree(path);
        const m = await py.mountNativeFS(path, handle);
        m.path = path;
        termMounts.push(m);
      } catch (e) {
        console.error("[emkay] mount:", e);
        path = null;
      }
    }
    main.term_answer(String(aid), JSON.stringify(path));
  },
  term_close: ({ sid }) => { main.term_close(String(sid)); termKeep(); },
  // Emkay's files for Emkay Code's editor (emkay-live:, code#27); what is written is kept a moment later
  term_fs: ({ op, path, data }) => {
    const out = main.term_fs(String(op), String(path), String(data ?? ""));
    if (op === "write" || op === "mkdir" || op === "delete" || op === "rename") termKeep();
    return out;
  },
  /** Run a line of Python and return its value as text (for debugging). */
  python: ({ code }) => String(py.runPython(code)),
  /** The same through runPythonAsync: Python that may wait (JSPI – a model run, pyodide.ffi.run_sync; issue #20). */
  python_async: async ({ code }) => String(await py.runPythonAsync(code)),
};

self.onmessage = async (event) => {
  const { id, cmd, ...args } = event.data;
  try {
    const result = await commands[cmd](args);
    self.postMessage({ id, result: result?.toJs ? result.toJs() : result });
  } catch (e) {
    self.postMessage({ id, error: String(e?.message || e) });
  }
};
