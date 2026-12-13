// Emkay – "What happened?" (#50, #149): what Emkay heard, who answered it,
// what it said, and what left this device, live, one question at a time.
// Each question says in plain words who answered – a skill, an answer to a
// question (common query), Emkay's personality (persona), the last resort
// (fallback), something to play, Home Assistant – and how long it took, with
// the details under it. A web version of ovos-tui-client's activity pane: the same bus
// messages, read the same way (ovos_tui_client/activity.py), plus what only
// Emkay knows – which speech plugin ran where, and the network log.
//
// The worker forwards the few bus messages this needs (worker_main.py,
// _ACTIVITY) as they happen, so the last questions are here when the view
// opens; the network log (netlog.js) is read while it is open.

/** Where a speech or wake word plugin runs, by its name. */
const PLACES = [
  // the browser's own speech recognition (Web Speech API): Chrome sends the
  // audio to Google, Safari and Edge to their makers – not this device
  [/stt-plugin-browser$|web-?speech/i, "browser"],
  [/browser|whisper|piper|vosk|onnx|openwakeword|oww|silero|precise|kokoro|nos|roest|rost/i, "device"],
  [/./, "server"],
];
export const place = (module) => (module ? PLACES.find(([re]) => re.test(module))[1] : "");

const MAX = 400;           // events kept
const TURN_GAP = 20000;    // ms of quiet that ends a question
const FALLBACK = "ovos.skills.fallback.";

/** A skill's id as a name: "ovos-skill-weather.openvoiceos" → "Weather". */
export function skillName(id) {
  const s = String(id || "").replace(/\.[^.]+$/, "").replace(/^(ovos-skill-|skill-|ovos-)/, "").replace(/[-_]+/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "";
}

/** The kind of answer, from the intent's pipeline stage (ovos-core's pipeline ids). */
function kindOf(pipeline) {
  const p = String(pipeline || "");
  if (/common.?query/.test(p)) return "query";
  if (/persona/.test(p)) return "persona";
  if (/fallback/.test(p)) return "fallback";
  if (/ocp|common.?play/.test(p)) return "media";
  if (/converse/.test(p)) return "converse";
  if (/stop/.test(p)) return "stop";
  if (/assist|homeassistant/.test(p)) return "ha";
  return "skill";
}

/**
 * One question's events ([{t, msg}]) in short: what was heard, how it went,
 * who answered ({kind, skill}) and how long the answer took (s).
 */
export function summarize(list) {
  const heard = list.find((e) => e.msg.type === "recognizer_loop:utterance");
  const said = list.find((e) => e.msg.type === "speak");
  const has = (re) => list.some((e) => re.test(e.msg.type));
  const error = has(/^mycroft\.skill\.handler\.error$/);
  const outcome = said ? "answered" : error ? "error" : has(/^(complete_intent_failure|ovos\.intent\.unmatched)$/)
    ? "unmatched" : null;
  const msgs = list.map((e) => e.msg);
  const won = msgs.find((m) => m.type === "question:action");
  const fallback = msgs.find((m) => m.type.startsWith(FALLBACK) && m.type.endsWith(".response") && m.data?.result);
  const matched = msgs.find((m) => m.type === "ovos.intent.matched" && !m.data?.intent_name?.startsWith?.(FALLBACK));
  const speaker = said && (said.msg.data?.meta?.skill || said.msg.skill_id);
  // a fallback that tried and the one that spoke: the last resort answered
  const tried = new Set(msgs.filter((m) => m.type.startsWith(FALLBACK) && m.type.endsWith(".start"))
    .map((m) => m.type.slice(FALLBACK.length).replace(/\.start$/, "")));
  const by = won ? { kind: "query", skill: won.data?.skill_id }
    : fallback ? { kind: "fallback", skill: fallback.type.slice(FALLBACK.length).replace(/\.response$/, "") }
    : speaker && tried.has(speaker) ? { kind: "fallback", skill: speaker }
    : matched ? { kind: kindOf(matched.data?.pipeline_id), skill: matched.data?.skill_id || speaker }
    : speaker ? { kind: "skill", skill: speaker } : null;
  // "I don't know what that means" (ovos-skill-fallback-unknown) is said, but nobody understood it
  const unknown = by?.kind === "fallback" && /fallback[-_.]unknown/.test(by.skill || "");
  return {
    text: heard ? (heard.msg.data?.utterances || [""])[0] : "",
    outcome: unknown ? "unmatched" : outcome, by,
    seconds: heard && said ? Math.max(0, (said.t - heard.t) / 1000) : null,
  };
}

// ------------------------------------------------------------ tell us (#362)
// With Emkay Dev switched on – the switch that says "I'm testing" – each
// question gets a quiet line: Ask opens a new discussion in Emkay Help, Report
// a new issue in the repo of the skill that took it. GitHub's own page opens,
// filled in, and the person reads it and presses Submit themselves: nothing is
// sent from Emkay, and no token. What the person said is left out unless they
// tick the box, and what Emkay said back never goes in – it can be their
// calendar or their list (the same as the terminal's emkay debug).

const ORG = "emkay-voice";
const HOME_REPO = `${ORG}/emkay`;
const ASK = `https://github.com/orgs/${ORG}/discussions/new`;
/** GitHub turns away longer addresses; the rest goes on the clipboard. */
export const MAX_URL = 7000;
const KEYS = /((?:token|password|passwd|secret|api[_-]?key|client[_-]?secret|auth|\bkey)['"]?\s*[:=]\s*)('[^']*'|"[^"]*"|\S+)/gi;
const MAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const IP = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;

/** Keys, e-mail addresses and IP addresses out (terminal: emkay debug's redact). */
export function redact(text) {
  return String(text).replace(KEYS, "$1[…]").replace(MAIL, "[e-mail]").replace(IP, "[ip]");
}

/** owner/repo for a skill id ("ovos-skill-ludo.emkay-voice"), else Emkay's own. */
export function repoOf(skillId) {
  const m = /^([\w.-]+?)\.([\w-]+)$/.exec(String(skillId || ""));
  return m ? `${m[2]}/${m[1]}` : HOME_REPO;
}

/**
 * A question as text for GitHub: one line per step, as What happened? shows it.
 * `lines` are [lane, icon, text, sub] (line() below); `said` keeps what the
 * person said. What Emkay said back is never in it.
 */
export function report(lines, { said = false, laneName = (l) => l } = {}) {
  const out = [];
  for (const [lane, icon, text, sub] of lines) {
    let tx = text, sb = sub || "";
    if (lane === "answered") tx = "“[…]”";
    else if (!said && icon === "💬") tx = "“[…]”";
    if (!said && icon === "🔍") sb = "“[…]”";
    if (!said && icon === "🎯") sb = sb.replace(/(^|, | · )(\w+)=([^,·]*)/g, "$1$2=[…]");
    sb = redact(sb);
    out.push(`${icon} ${laneName(lane)}: ${redact(tx)}${sb ? `  [${sb}]` : ""}`);
  }
  return out.join("\n");
}

/** base?fields&body=… – too long, the start goes in ({url, long: true}) and the caller copies it all. */
export function withBody(base, fields, body, note = "") {
  const q = (b) => new URLSearchParams({ ...fields, body: b }).toString();
  if ((base + "?" + q(body)).length <= MAX_URL) return { url: base + "?" + q(body), long: false };
  let short = body;
  while (short && (base + "?" + q(short)).length > MAX_URL - 300) short = short.slice(0, Math.floor(short.length * 0.8));
  return { url: base + "?" + q(short.trimEnd() + "\n```\n\n" + note), long: true };
}

/**
 * Where Ask and Report go for one question: {ask, report, body} – ask and
 * report are {url, long}. `intro` is the first line of the body.
 */
export function tellUs({ title, intro, text, skill, note = "" }) {
  const fence = "```";
  const body = `${intro}\n\n${fence}\n${text}\n${fence}\n`;
  return {
    body,
    ask: withBody(ASK, { category: "emkay-help", title }, body, note),
    report: withBody(`https://github.com/${repoOf(skill)}/issues/new`, { title }, body, note),
  };
}

/**
 * @param {object} o
 * @param {(kind: string, fn: Function) => void} o.on   brain.on
 * @param {Function} o.call   worker commands
 * @param {(key: string, vars?: object) => string} o.t   texts (i18n.js)
 * @param {(id: string) => HTMLElement} o.$
 * @param {Function} o.el   element maker (app.js)
 * @param {() => boolean} [o.dev]   Emkay Dev is switched on: the Tell us line (#362)
 * @param {() => string} [o.version]   Emkay's version, for what goes to GitHub
 */
export function createActivity({ on, call, t, $, el, dev = () => false, version = () => "" }) {
  const events = [];          // {t, msg}
  let net = [];               // network log entries since the oldest event
  let setup = null;
  let open = false, timer = null, lastRecord = 0;
  let withSaid = false;      // Tell us: with what the person said (#362)

  on("activity", (d) => {
    let msg;
    try { msg = JSON.parse(d.payload); } catch { return; }
    const now = Date.now();
    if (msg.type === "recognizer_loop:record_begin" || msg.type === "recognizer_loop:wakeword") lastRecord = now;
    // typed or spoken: an utterance soon after the microphone opened was spoken
    if (msg.type === "recognizer_loop:utterance") msg.spoken = now - lastRecord < 30000;
    // "speak" and "ovos.utterance.speak" mirror each other: one line per sentence
    if (msg.type === "speak" || msg.type === "ovos.utterance.speak") {
      msg.type = "speak";
      const prev = events.findLast?.((e) => e.msg.type === "speak");
      if (prev && now - prev.t < 3000 && prev.msg.data?.utterance === msg.data?.utterance) return;
    }
    // the voice fell back to another plugin: the sentence just said was spoken by that one
    if (msg.type === "emkay.speech.interim" && msg.data?.what === "tts" && msg.data?.using === "fallback") {
      const said = events.findLast?.((e) => e.msg.type === "speak" && now - e.t < 20000);
      if (said) said.msg.voice = msg.data.module;
    }
    events.push({ t: now, msg });
    if (events.length > MAX) events.splice(0, events.length - MAX);
    if (open) render();
  });

  const where = (module) => (module ? t(`act.where.${place(module)}`) : "");
  const nice = (module) => String(module || "?").replace(/^ovos-(stt|tts|ww)-plugin-/, "").replace(/^ovos-/, "");
  const skill = (id) => skillName(id) || "?";
  /** Who answered, in words: act.by.<kind>. */
  const byLine = (by) => (by ? t(`act.by.${by.kind}`, { skill: skillName(by.skill) }) : "");
  const secs = (s) => t("act.seconds", { s: s.toLocaleString(document.documentElement.lang || undefined,
    { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });

  /** One bus message as [lane, icon, text, sub] (or null: not shown). */
  function line(msg) {
    const d = msg.data || {};
    switch (msg.type) {
      case "recognizer_loop:wakeword":
        return ["heard", "👂", t("act.wake", { word: d.utterance || setup?.wake_word || "" }), t("act.where.device")];
      case "recognizer_loop:record_begin":
        return ["heard", "🎙", t("act.listening"), ""];
      case "recognizer_loop:utterance": {
        const text = (d.utterances || [""])[0];
        return ["heard", "💬", `“${text}”`, msg.spoken && setup?.stt
          ? t("act.spoken", { engine: nice(setup.stt), where: where(setup.stt) }) : t("act.typed")];
      }
      case "recognizer_loop:speech.recognition.unknown":
        return ["heard", "❓", t("act.unknown"), ""];
      case "emkay.speech.interim":
        if (d.using !== "fallback") return null;
        return ["note", "⚠", t(d.what === "tts" ? "act.tts_fallback" : "act.stt_fallback",
          { module: nice(d.module), where: where(d.module) }), ""];
      case "ovos.intent.matched": {
        // the fallback round is shown by its own lines below
        if (/^ovos\.skills\.fallback\./.test(d.intent_name || "")) return null;
        const slots = Object.entries(d.slots || {})
          .filter(([k]) => !/^(skill_id|utterance|utterances|lang|conf|confidence|intent_type|target|__tags__)$/.test(k))
          .map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : v}`).join(", ");
        const intent = String(d.intent_name || "").split(":").pop().replace(/\.intent$/, "");
        return ["understood", "🎯", t("act.matched", { skill: skill(d.skill_id), intent }),
          [d.pipeline_id && t("act.via", { pipeline: d.pipeline_id }), slots].filter(Boolean).join(" · ")];
      }
      case "complete_intent_failure":
      case "ovos.intent.unmatched":
        return ["understood", "✗", t("act.unmatched"), ""];
      case "mycroft.skill.handler.error":
        return ["understood", "✗", t("act.error", { skill: skill(msg.skill_id || d.name), error: d.exception || d.error || "" }), ""];
      case "question:query":
        return ["understood", "🔍", t("act.query"), `“${d.phrase || ""}”`];
      case "question:query.response":
        if (d.searching) return null;
        return ["understood", d.answer ? "📥" : "·", t(d.answer ? "act.query_answer" : "act.query_none", { skill: skill(d.skill_id) }), ""];
      case "question:action":
        return ["understood", "🏆", t("act.query_won", { skill: skill(d.skill_id) }), ""];
      case "ocp:play":
        return ["understood", "🎵", t("act.media", { query: d.query || d.utterance || "" }), ""];
      case "ovos.common_play.skill.search_end":
        return null;
      case "speak":
        // a line with SSML (say … slowly, emkay-voice/blocks#3): the words, without the markup
        return ["answered", "🗣", `“${String(d.utterance || "").replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")}”`, t("act.said_by", {
          skill: skill(d.meta?.skill || msg.skill_id), engine: nice(msg.voice || setup?.tts), where: where(msg.voice || setup?.tts) })];
      case "mycroft.stop":
        return ["note", "⏹", t("act.stop"), ""];
      default:
        if (msg.type.startsWith("ovos.skills.fallback.")) {
          const id = msg.type.slice("ovos.skills.fallback.".length).replace(/\.(start|response)$/, "");
          if (msg.type.endsWith(".start")) return ["understood", "↪", t("act.fallback", { skill: skill(id) }), ""];
          if (!d.result) return ["understood", "·", t("act.fallback_no", { skill: skill(id) }), ""];
        }
        return null;
    }
  }

  /** A network log entry as a line: only what left for others (not Emkay's own site). */
  function netLine(e) {
    if (e.kind === "self") return null;
    return ["network", e.blocked ? "🛡" : "🌐", e.service || e.host,
      [e.host !== e.service ? e.host : "", t("act.asked_by", { who: e.who }), e.blocked ? t("act.blocked") : ""]
        .filter(Boolean).join(" · ")];
  }

  function render() {
    const list = $("activity-list");
    const items = [
      ...events.map((e) => ({ t: e.t, l: line(e.msg), msg: e.msg, starts: /wakeword|record_begin/.test(e.msg.type)
        || (e.msg.type === "recognizer_loop:utterance" && !e.msg.spoken) })),
      ...net.map((e) => ({ t: e.t, l: netLine(e), starts: false })),
    ].filter((x) => x.l).sort((a, b) => a.t - b.t);
    // questions: a new one at the wake word, the microphone or a typed line,
    // or after a quiet spell; newest first
    const turns = [];
    let last = 0;
    for (const x of items) {
      const cur = turns[turns.length - 1];
      const asked = cur?.items.some((i) => i.l[1] === "💬");   // this question was heard already
      if (!cur || x.t - last > TURN_GAP || (x.starts && asked)) {
        turns.push({ t: x.t, items: [x] });
      } else cur.items.push(x);
      last = x.t;
    }
    list.replaceChildren();
    if (!turns.length) {
      list.append(el("p", { className: "small", textContent: t("act.empty") }));
      return;
    }
    for (const turn of turns.reverse().slice(0, 40)) {
      const box = el("div", { className: "act-turn" },
        el("div", { className: "act-time", textContent: new Date(turn.t).toLocaleTimeString() }));
      // the question in short: what was heard, who answered and how long it took
      const s = summarize(turn.items.filter((i) => i.msg).map((i) => ({ t: i.t, msg: i.msg })));
      if (s.text) {
        box.append(el("div", { className: `act-head ${s.outcome || ""}` },
          el("b", { textContent: `“${s.text}”` }),
          el("span", { className: "act-by", textContent: [s.outcome && s.outcome !== "answered"
            ? t(`happened.${s.outcome}`) : byLine(s.by), s.seconds !== null ? secs(s.seconds) : ""]
            .filter(Boolean).join(" · ") })));
      }
      // a fallback that "could not answer" while something did answer is noise
      const answered = turn.items.some((i) => i.l[0] === "answered");
      for (const { l: [lane, icon, text, sub] } of turn.items) {
        if (answered && lane === "understood" && icon === "·") continue;
        box.append(el("div", { className: `act-line act-${lane}` },
          el("span", { className: "act-icon", textContent: icon }),
          el("span", { className: "act-body" },
            el("span", { className: "act-lane", textContent: t(`act.lane.${lane}`) }),
            el("span", { className: "act-text", textContent: text }),
            sub ? el("span", { className: "act-sub", textContent: sub }) : "")));
      }
      if (dev() && s.text) box.append(tellLine(turn, s));
      list.append(box);
    }
  }

  /** Tell us (#362): Ask, Report and the box for what was said, under a question. */
  function tellLine(turn, s) {
    const what = s.outcome && s.outcome !== "answered" ? t(`happened.${s.outcome}`) : byLine(s.by);
    const lines = turn.items.map((i) => i.l);
    const text = report(lines, { said: withSaid, laneName: (l) => t(`act.lane.${l}`) });
    const g = tellUs({
      title: t("act.tell.title", { what: what || t("happened.unmatched") }),
      intro: t("act.tell.from", { version: version() || "Emkay", lang: document.documentElement.lang || "" }),
      text, skill: s.by?.skill, note: t("act.tell.paste"),
    });
    const link = (key, go) => {
      const a = el("a", { className: "act-tell-link", href: go.url, target: "_blank", rel: "noopener", textContent: t(key) });
      // too long for an address: all of it on the clipboard, to paste on GitHub's page
      if (go.long) a.onclick = () => { navigator.clipboard?.writeText(g.body).catch(() => {}); };
      return a;
    };
    const box = el("input", { type: "checkbox", checked: withSaid });
    box.onchange = () => { withSaid = box.checked; render(); };
    return el("div", { className: "act-tell" },
      el("span", { textContent: t("act.tell") + " " }),
      link("act.tell.ask", g.ask), " · ", link("act.tell.report", g.report),
      el("label", { className: "act-tell-said" }, box, " " + t("act.tell.said")));
  }

  function renderSetup() {
    const s = setup || {};
    const row = (label, module) => module ? el("div", {},
      el("b", { textContent: `${t(label)}: ` }), `${nice(module)} – ${where(module)}`) : "";
    $("activity-setup").replaceChildren(row("act.hears", s.stt), row("act.speaks", s.tts),
      s.wake_word ? el("div", {}, el("b", { textContent: `${t("act.wakeword")}: ` }),
        `${String(s.wake_word).replace(/_/g, " ")} – ${t("act.where.device")}`) : "");
  }

  async function poll() {
    const since = events.length ? events[0].t - 5000 : Date.now() - 600000;
    const all = await call("net_log").catch(() => []);
    net = all.filter((e) => e.t >= since);
    render();
  }

  return {
    /** The question asked at `since` (ms) in short (summarize), from the events since. */
    since: (since) => summarize(events.filter((e) => e.t >= since)),
    /** Who answered, in words (for Emkay Blocks and Emkay Code, dev.js). */
    byLine,
    /** The message types seen so far (for the probe, tools/probes/activity_browser.mjs). */
    types: () => events.map((e) => e.msg.type),
    async show() {
      open = true;
      setup = await call("activity_setup").catch(() => null);
      renderSetup();
      await poll();
      timer = setInterval(poll, 2000);
    },
    hide() {
      open = false;
      clearInterval(timer);
    },
  };
}
