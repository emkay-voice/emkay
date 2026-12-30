// Emkay Dev – Emkay as the test device for a skill you are writing (#43).
//
// With ?dev, Emkay runs inside another window – Emkay Code's panel in VS Code (vscode.dev, github.dev, Codespaces or the desktop app),
// or a page on dev.emkay.ai or blocks.emkay.ai (Emkay Blocks) – and takes
// orders from it with postMessage. ?dev&lang=da-DK starts it in that language
// (#135) – the skill's, not the browser's. Orders:
//
//   to Emkay  {emkayDev: 1, op, id?, ...}
//     hello                         who are you, are you up?
//     load   {skillId, files, requirements}
//                                   (re)load a skill from its files:
//                                   files is {"path/in/skill": base64}
//     unload {skillId}              stop the dev copy (an installed copy returns)
//     say    {text}                 an utterance, as if typed
//     speak  {text, listen?, tag?}  Emkay says this itself, in its voice (Emkay
//                                   Blocks explaining its blocks, blocks#12);
//                                   listen: then it listens for an answer;
//                                   tag: in the context of its audio_output_*
//     listen {on}                   what is said (or typed) goes to the page as
//                                   the bus message emkay.dev.heard, not to the
//                                   skills – making a skill by talking (blocks#12)
//     test   {row}                  one golden utterance, judged (dev.py);
//                                   skipped when not in Emkay's language
//     lang                          the language Emkay speaks now
//     translate {lang, files}       a skill's en-US files translated into lang,
//                                   on this device (translate.py, mt.js)
//     house  {on}                   the home's questions (ovos.home.*) go to the
//                                   window: Emkay Code connected to a house asks
//                                   the house and answers (emkay.dev.house.ask on
//                                   the bus, {id, type, data})
//     house_answer {id, data}       the house's answer to one of them
//     house_event  {type, data}     something that happened in the house's home
//                                   (ovos.home.event, ovos.home.changed), onto the bus
//     skills                        the skill ids Emkay runs
//     python {code}                 run Python in Emkay's OVOS; its value as text
//     code   {request}              the editor's question about the skill's
//                                   Python, answered by Jedi with the packages
//                                   Emkay has (code_help.py; code#10):
//                                   {op: complete|hover|definition|signature,
//                                   skillId, path, source, line, column} or
//                                   {op: source, path}
//     term_fs {fs_op, path, data}   Emkay's files for Emkay Code's emkay-live:
//                                   (terminal.fs: stat|list|read|write|mkdir|
//                                   delete|rename|places), behind the lock
//     debug  {request}              the debugger (debugger.py; code#13):
//                                   {op: start|stop|setBreakpoints|continue|
//                                   next|stepIn|stepOut|stackTrace|scopes|
//                                   variables|evaluate, …}
//
//   from Emkay  {emkayDev: 1, op, ...}
//     hello  {version, ready, lang, bubbles}
//                                   the answer to hello, and once OVOS is up;
//                                   bubbles: what Emkay says is seen in its
//                                   speech bubble (on, and no page in the way),
//                                   so the page needn't write it too (blocks)
//     screen {bubbles}              … and when that changes
//     result {id, ok, result|error} the answer to an op with an id
//     bus    {raw}                  every bus message (JSON string)
//     log    {record}               an OVOS log line (dev.py)
//     activity {event}              what happened, as it happens: the bus
//                                   messages What happened? is made of
//                                   ({type, data, skill_id}, activity.js)
//     happened {text, outcome, by, by_text, seconds}
//                                   a question is done: what was heard, how it
//                                   went (answered, unmatched, error), who
//                                   answered ({kind, skill}, and in words in
//                                   Emkay's language) and how long it took (#149)
//     debug  {event, …}             the debugger: stopped {reason, path, line},
//                                   continued, passed {path, line, why}
//
// Only windows on the origins in ALLOWED (or Emkay's own) may give orders.
// A dev Emkay keeps its OVOS apart from the Emkay you use day to day: in a
// frame on another site the browser keeps its storage apart, and on Emkay's
// own address (Blocks from the house) it has a disk of its own (worker.js).

/** Who may drive a dev Emkay: VS Code's webviews (web and desktop), dev.emkay.ai, Emkay Blocks, and a local page. */
const ALLOWED = [
  /^https:\/\/[a-z0-9-]+\.vscode-cdn\.net$/,
  /^vscode-webview:\/\/[a-z0-9-]+$/,
  /^https:\/\/dev\.emkay\.ai$/,
  /^https:\/\/blocks\.emkay\.ai$/,   // Emkay Blocks (#134)
  /^https:\/\/emkay-voice\.github\.io$/,
  // a page on this computer, also VS Code for the Web run locally (@vscode/test-web),
  // whose webviews are on <hash>.localhost
  /^http:\/\/(([a-z0-9-]+\.)?localhost|127\.0\.0\.1)(:\d+)?$/,
];
/** Whether this Emkay is served from an Emkay Home: it answers /api/info as one. */
async function atHouse() {
  if (/(^|\.)emkay\.ai$/.test(location.hostname)) return false;
  try {
    const r = await fetch("/api/info", { cache: "no-store" });
    return r.ok && "setup_done" in await r.json();
  } catch { return false; }
}
// …and a page on Emkay's own address: Emkay Blocks served from an Emkay Home,
// at https://<house>/blocks/ beside Emkay at /emkay/ (emkay-voice/blocks#51)
const allowed = (origin) => origin === location.origin || ALLOWED.some((re) => re.test(origin));

/**
 * Start the bridge.
 * @param {object} emkay
 * @param {(cmd: string, args?: object) => Promise<any>} emkay.call  worker.js commands
 * @param {Promise<void>} emkay.ready  resolves once OVOS is up
 * @param {(fn: (raw: string) => void) => void} emkay.onMessage  every bus message
 * @param {(kind: string, fn: (d: object) => void) => void} emkay.on  the brain's events
 * @param {(fn: (q: object) => void) => void} emkay.onHappened  a question is done (app.js afterQuestion)
 * @param {() => boolean} emkay.bubbles  whether what Emkay says shows in a speech bubble now
 * @param {(fn: (on: boolean) => void) => void} emkay.onBubbles  that changed
 * @param {(text: string) => Promise<void>} emkay.ask  a typed question, as from Emkay's own keyboard (so `happened` follows)
 */
export function startDev({ call, ready, lock, onMessage, on, onHappened, ask, bubbles, onBubbles }) {
  // Emkay's build (build.json, tools/build_site.py), for the extension to show
  let version = "";
  fetch("build.json", { cache: "no-cache" }).then((r) => r.json())
    .then((b) => { version = [b.version, b.commit && String(b.commit).slice(0, 7)].filter(Boolean).join(" "); })
    .catch(() => {});
  let parent = null;   // {source, origin} of the window that said hello
  let capturing = false;   // what is said goes to the page (listen), not to the skills
  let up = false;
  const send = (msg) => {
    if (!parent) return;
    try { parent.source.postMessage({ emkayDev: 1, ...msg }, parent.origin); } catch {}
  };

  document.documentElement.classList.add("emkay-dev");
  const badge = document.createElement("div");
  badge.className = "dev-badge";
  badge.textContent = "DEV";
  badge.title = "Emkay Dev: this Emkay runs the skill from Emkay Code or Emkay Blocks (dev.emkay.ai)";
  document.body.append(badge);

  onMessage((raw) => send({ op: "bus", raw }));
  on("devlog", (d) => send({ op: "log", record: JSON.parse(d.payload) }));
  on("activity", (d) => { try { send({ op: "activity", event: JSON.parse(d.payload) }); } catch {} });
  onHappened((q) => send({ op: "happened", ...q }));
  onBubbles((on) => send({ op: "screen", bubbles: on }));
  // Emkay Terminal in Emkay Code (code#25): what its sessions write, and what they ask for
  on("term", (d) => {
    const m = typeof d.payload === "string" ? JSON.parse(d.payload) : d.payload;
    if (m.reload) {   // `reboot`: as in Emkay's own terminal, saved first; the parent opens it all again
      call("sync").catch(() => {}).then(() => { send({ op: "restarting" }); location.reload(); });
      return;
    }
    let data64;
    if (d.data) {   // a download's bytes: as base64, since the editor's webview passes JSON
      const bytes = new Uint8Array(d.data);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      data64 = btoa(bin);
    }
    send({ op: "term", payload: typeof d.payload === "string" ? d.payload : JSON.stringify(d.payload), data64 });
  });
  // the debugger: the editor learns where the skill stopped; the badge says it,
  // so a paused Emkay doesn't look frozen
  let badgeBefore = "";
  on("devdebug", (d) => {
    const ev = JSON.parse(d.payload);
    send({ op: "debug", ...ev });
    if (ev.event === "stopped") {
      badgeBefore = badge.textContent;
      badge.textContent = `DEV · ⏸ ${String(ev.path).split("/").pop()}:${ev.line}`;
      badge.classList.add("paused");
    } else if (ev.event === "continued") {
      badge.textContent = badgeBefore || badge.textContent;
      badge.classList.remove("paused");
    }
  });

  ready.then(async () => {
    await call("dev_enable");
    // served from an Emkay Home (Blocks at https://<house>/blocks/): the home is the house's (dev.py)
    if (await atHouse()) {
      const { hivemindSettings } = await import("./brains/hivemind-brain.js");
      await call("dev_house", { base: location.origin, key: hivemindSettings()?.key || "" }).catch(() => {});
      // what happens in the house's home, onto the bus here (the house page's login)
      const events = new EventSource("/api/home/events");
      events.onmessage = (e) => {
        try {
          const { type, data } = JSON.parse(e.data);
          call("dev_house_event", { type, data }).catch(() => {});
        } catch { /* not one of the home's */ }
      };
    }
    up = true;
    send({ op: "hello", version, ready: true, lang: await call("dev_lang"), bubbles: bubbles() });
  });

  const ops = {
    hello: async () => ({ version, ready: up, lang: up ? await call("dev_lang") : null, bubbles: bubbles() }),
    // kind "plugin" (a PHAL plugin): entry is its opm.phal "module:Class"
    load: async ({ skillId, files, requirements, kind, entry }) => {
      await ready;
      const out = JSON.parse(await call("dev_load", { skillId, files, requirements, kind, entry }));
      badge.textContent = out.ok ? `DEV · ${skillId}` : "DEV · ✗";
      badge.classList.toggle("bad", !out.ok);
      return out;
    },
    unload: async ({ skillId }) => {
      await ready;
      const out = JSON.parse(await call("dev_unload", { skillId }));
      badge.textContent = "DEV";
      badge.classList.remove("bad");
      return out;
    },
    // while the page listens itself (listen), a sentence is the page's, not a question to tell about
    say: async ({ text }) => { await ready; await (capturing ? call("say", { text }) : ask(text)); return { ok: true }; },
    speak: async ({ text, listen, tag }) => { await ready; await call("dev_speak", { text, listen: !!listen, tag: tag || "" }); return { ok: true }; },
    listen: async ({ on }) => { await ready; await call("dev_capture", { on: !!on }); capturing = !!on; return { ok: true }; },
    test: async ({ row }) => { await ready; return JSON.parse(await call("dev_test", { row })); },
    skills: async () => { await ready; return JSON.parse(await call("dev_skills")); },
    // Emkay Code connected to a house: the home is the house's, asked through the window
    house: async ({ on }) => { await ready; if (on) await call("dev_house", { base: "parent", key: "" }); return { ok: true }; },
    house_answer: async ({ id, data }) => { await ready; return JSON.parse(await call("dev_house_answer", { id, data })); },
    house_event: async ({ type, data }) => { await ready; return JSON.parse(await call("dev_house_event", { type, data })); },
    lang: async () => { await ready; return await call("dev_lang"); },
    // the home of the house this Emkay is a satellite of, by name – for
    // ready-made home blocks in Emkay Blocks (emkay-voice/blocks#51); null
    // when Emkay thinks for itself or the house has none
    // the rooms, devices and scenes of the house this Emkay is paired with (Emkay Home's /api/home)
    home: async () => (await import("./brains/hivemind-brain.js")).houseHome(),
    // Add language: {lang, files: {path in locale/en-US: text}} -> translate.py's answer
    translate: async ({ lang, files }) => { await ready; return JSON.parse(await call("dev_translate", { lang, files })); },
    // a line of Python in this Emkay's OVOS, for looking around while debugging
    python: async ({ code }) => { await ready; return await call("python_async", { code }); },
    // Emkay Terminal as a VS Code terminal (code#25): the same Session as the
    // panel's, behind the same settings lock; ids from the editor ("code-…")
    // keep its sessions apart from the panel's
    term_available: async () => { await ready; return !!(await call("term_available")); },
    term_turn_on: async () => {
      await ready;
      if (lock && !(await lock.allow())) return { ok: false, error: "locked" };
      return await call("term_turn_on");
    },
    term_open: async ({ sid, cols, rows }) => {
      await ready;
      if (lock && !(await lock.allow())) throw new Error("locked");
      if (!(await call("term_available"))) throw new Error("not turned on");
      return await call("term_open", { sid: String(sid), cols, rows, lang: "" });
    },
    term_input: async ({ sid, data }) => { await call("term_input", { sid: String(sid), data: String(data) }); return true; },
    term_resize: async ({ sid, cols, rows }) => { await call("term_resize", { sid: String(sid), cols, rows }); return true; },
    term_close: async ({ sid }) => { await call("term_close", { sid: String(sid) }); return true; },
    term_answer: async ({ aid, value }) => { await call("term_answer", { aid, value }); return true; },
    // Emkay's files for the editor's emkay-live: file system (code#27) – behind the same lock.
    // The file operation is fs_op: op is the order's own name ("term_fs").
    term_fs: async ({ fs_op, path, data }) => {
      await ready;
      if (lock && !(await lock.allow())) throw new Error("locked");
      if (!(await call("term_available"))) throw new Error("not turned on");   // it reads through the terminal
      return JSON.parse(await call("term_fs", { op: fs_op, path, data: data ?? "" }));
    },
    // the debugger (Emkay Code, code#13)
    debug: async ({ request }) => {
      await ready;
      const out = JSON.parse(await call("dev_debug", { request }));
      if (!out.ok) throw new Error(out.error);
      return out.result;
    },
    // go to definition, hover, completion for the skill's Python (Emkay Code, code#10)
    code: async ({ request }) => {
      await ready;
      const out = JSON.parse(await call("dev_code", { request }));
      if (!out.ok) throw new Error(out.error);
      return out.result;
    },
  };

  addEventListener("message", async (e) => {
    const data = e.data;
    if (!data || data.emkayDev !== 1 || typeof data.op !== "string") return;
    if (!allowed(e.origin)) {
      console.warn("[emkay dev] ignored a message from", e.origin);
      return;
    }
    if (!e.source) return;
    parent = { source: e.source, origin: e.origin };
    const op = ops[data.op];
    if (!op) return send({ op: "result", id: data.id, ok: false, error: `no op "${data.op}"` });
    try {
      const result = await op(data);
      if (data.op === "hello") send({ op: "hello", ...result });
      if (data.id !== undefined) send({ op: "result", id: data.id, ok: true, result });
    } catch (err) {
      send({ op: "result", id: data.id, ok: false, error: String(err?.message || err) });
    }
  });
  // Emkay cannot speak first: the parent's origin is unknown until it
  // writes. The parent sends "hello" until it gets an answer.
}
