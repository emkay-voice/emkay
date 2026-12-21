// Emkay – the x-ray (AI Teacher, depth 1): how Emkay understood a sentence,
// in four steps, the same four every time:
//
//   1 heard       what the speech recognition heard (its other guesses, and
//                 what the transformers made of it), and where it listened
//   2 understood  each pipeline stage that tried, in order, with how sure it
//                 was and its best guess – and who won; the stages after the
//                 winner were not tried
//   3 left        what left the house meanwhile (the network log), or that
//                 nothing did
//   4 said        what Emkay said, with which voice, and where that voice is
//
// The facts come from ovos-xray in the worker (ovos.xray.turn),
// so a skill gets exactly what is shown. The screen opens from What
// happened? (activity.js), or when a skill asks (ovos.xray.show: AI Teacher,
// or "show me how you understood that"), and follows each new sentence while
// it is open. It only draws; nothing is worked out twice.
//
// Depth 2, "Show the code": at a step (the recognition, a pipeline stage,
// the skill that answered, the voice) the function that did the work, from
// the installed package, with the lines that matter marked. Asked for when
// tapped (xray_code), never before.
//
// Depth 3, "Follow the code": with the switch on (or a skill's
// ovos.xray.record), each sentence's skill is followed line by line while it
// answers (ovos-xray's trace.py), and played back here as slowly as
// wanted: the line, the variables, step by step.

import { ICONS, iconOf, partLabel, speechPart, whereOf } from "./privacy.js";
import { skillName } from "./activity.js";

/** The pipeline plugins by id: their key in the texts (xray.p.<key>). */
const PLUGINS = [
  [/stop/, "stop"], [/converse/, "converse"], [/ocp|common.?play/, "media"],
  [/padatious|padacioso/, "padatious"], [/m2v/, "m2v"], [/adapt/, "adapt"],
  [/common.?query|common_qa/, "query"], [/fallback/, "fallback"], [/persona/, "persona"],
  [/good.?manners/, "manners"], [/reading/, "reading"], [/assist/, "assist"],
];
const pluginKey = (id) => (PLUGINS.find(([re]) => re.test(id)) || [null, ""])[1];

const KEEP = 10;

/**
 * @param {object} o
 * @param {Function} o.call   worker commands
 * @param {(key: string, vars?: object) => string} o.t   texts (i18n.js)
 * @param {(id: string) => HTMLElement} o.$
 * @param {Function} o.el   element maker (app.js)
 * @param {{part: (kind: string) => object}} o.privacy   where Emkay hears and speaks now (privacy.js)
 */
export function createXray({ call, t, $, el, privacy, map }) {
  let turns = [];       // newest last
  let at = -1;          // the sentence shown (index), -1: the newest
  let open = false;
  let route = null;     // the local OVOS' speech settings (speech_route)

  const pct = (c) => `${Math.round(c * 100)} %`;
  const shown = () => turns.filter((x) => !x.about_xray);

  // ------------------------------------------------------------ the code (depth 2)
  const codes = new Map();   // "<id>|<part>" -> the code (xray.py, code()), or null while asked
  let codeOpen = "";         // the one shown: "<id>|<part>"

  /** A "Show the code" button for one step of sentence x, and its code below it when open. */
  function codeAt(x, part) {
    const key = `${x.id}|${part}`;
    const isOpen = codeOpen === key;
    const btn = el("button", { className: "link xr-code-btn", type: "button",
      textContent: t(isOpen ? "xray.code.hide" : "xray.code.show") });
    btn.onclick = async () => {
      codeOpen = isOpen ? "" : key;
      if (!isOpen && !codes.has(key)) {
        codes.set(key, null);
        render();
        try { codes.set(key, await call("xray_code", { turn: x.id, part })); }
        catch { codes.set(key, { error: "none" }); }
      }
      render();
    };
    return el("div", { className: "xr-code-at" }, btn, isOpen ? codeView(codes.get(key), part) : "");
  }

  function codeView(c, part) {
    if (!c) return el("p", { className: "xr-sub", textContent: t("xray.code.loading") });
    if (c.error) return el("p", { className: "xr-sub", textContent: t("xray.code.none") });
    const marked = new Set(c.marked || []);
    const pre = el("pre", { className: "xr-code" },
      ...c.lines.map((line, i) => el("span", { className: `xr-line${marked.has(c.start + i) ? " mark" : ""}` },
        el("i", { textContent: String(c.start + i) }), line || " ")));
    return el("div", { className: "xr-code-box" },
      el("div", { className: "xr-sub" },
        el("b", { textContent: c.name }), " · ",
        t("xray.code.where", { file: c.file, line: c.start }),
        c.package ? ` · ${c.package} ${c.version || ""}` : ""),
      pre,
      c.more ? el("div", { className: "xr-sub", textContent: t("xray.code.more", { n: c.more }) }) : "",
      el("div", { className: "xr-sub" },
        t(part === "winner" && c.answers ? "xray.code.answers" : "xray.code.start"),
        c.url ? " · " : "",
        c.url ? el("a", { href: c.url, target: "_blank", rel: "noopener", textContent: t("xray.code.project") }) : ""));
  }

  // ------------------------------------------------------------ follow the code (depth 3)
  const traces = new Map();  // utterance id -> the recording (ovos-xray's trace.py), or null while asked
  let traceOpen = "";        // the sentence whose recording is shown
  let pos = 0;               // the step shown
  let playing = null;        // the timer while it plays
  const SPEED = 900;         // ms per step when playing

  function stopPlaying() { if (playing) { clearInterval(playing); playing = null; } }

  /** "Follow the code" at the skill that answered, and the player when open. */
  function traceAt(x) {
    const isOpen = traceOpen === x.id;
    const btn = el("button", { className: "link xr-code-btn xr-trace-btn", type: "button",
      textContent: t(isOpen ? "xray.trace.hide" : "xray.trace.show") });
    btn.onclick = async () => {
      stopPlaying();
      traceOpen = isOpen ? "" : x.id;
      pos = 0;
      if (!isOpen && !traces.has(x.id)) {
        traces.set(x.id, null);
        render();
        try { traces.set(x.id, await call("xray_trace", { turn: x.id })); }
        catch { traces.set(x.id, { error: "none" }); }
      }
      render();
      if (traceOpen) requestAnimationFrame(() => $("xray-body").querySelector(".xr-trace")?.scrollIntoView({ block: "nearest" }));
    };
    return el("div", { className: "xr-code-at" }, btn, isOpen ? player(traces.get(x.id)) : "");
  }

  function player(rec) {
    if (!rec) return el("p", { className: "xr-sub", textContent: t("xray.code.loading") });
    const steps = rec.steps || [];
    if (rec.error || !steps.length) return el("p", { className: "xr-sub", textContent: t("xray.trace.none") });
    pos = Math.max(0, Math.min(pos, steps.length - 1));
    const s = steps[pos];
    const go = (n) => { pos = Math.max(0, Math.min(steps.length - 1, n)); render(); };
    const button = (label, key, fn, disabled) => el("button", { className: "link xr-trace-ctl", type: "button",
      textContent: label, title: t(key), ariaLabel: t(key), disabled, onclick: fn });
    const play = () => {
      if (playing) { stopPlaying(); render(); return; }
      if (pos >= steps.length - 1) pos = 0;
      playing = setInterval(() => {
        if (pos >= steps.length - 1 || traceOpen !== rec.id || !open) { stopPlaying(); render(); return; }
        pos += 1;
        render();
      }, SPEED);
      render();
    };
    const what = s.ev === "call" ? t("xray.trace.call", { fn: s.fn })
      : s.ev === "return" ? t("xray.trace.return", { fn: s.fn, value: s.value ?? "None" })
      : t("xray.trace.line", { fn: s.fn, line: s.line });
    // the lines around the one running now
    const file = rec.files?.[s.file] || { start: 1, lines: [] };
    const from = Math.max(1, s.line - 6);
    const to = Math.min(file.lines.length, s.line + 6);
    const pre = el("pre", { className: "xr-code" });
    for (let n = from; n <= to; n++) {
      pre.append(el("span", { className: `xr-line${n === s.line ? ` mark ${s.ev}` : ""}` },
        el("i", { textContent: String(n) }), file.lines[n - 1] || " "));
    }
    const vars = Object.entries(s.vars || {});
    return el("div", { className: "xr-code-box xr-trace" },
      el("div", { className: "xr-trace-bar" },
        button("⏮", "xray.trace.first", () => go(0), pos === 0),
        button("◀", "xray.trace.prev", () => go(pos - 1), pos === 0),
        button(playing ? "⏸" : "▶", playing ? "xray.trace.pause" : "xray.trace.play", play, false),
        button("▶|", "xray.trace.next", () => go(pos + 1), pos >= steps.length - 1),
        el("span", { className: "xr-sub", textContent: t("xray.trace.step", { n: pos + 1, total: steps.length }) })),
      el("p", { className: "xr-trace-what", textContent: what }),
      el("div", { className: "xr-sub", textContent: `${s.file}` }),
      pre,
      vars.length ? el("table", { className: "xr-vars" },
        el("caption", { textContent: t("xray.trace.vars") }),
        ...vars.map(([k, v]) => el("tr", {}, el("th", { textContent: k }), el("td", { textContent: v })))) : "",
      rec.more ? el("div", { className: "xr-sub", textContent: t("xray.trace.more", { n: rec.more }) }) : "");
  }

  /** Where a sentence's speech plugin is. For the plugin in use now the
   * privacy chip knows best (the browser's voice is on the device or not). */
  function part(kind, spec) {
    if (!spec?.module) return null;
    const live = privacy?.part(kind);
    const nowModule = route?.[kind === "hear" ? "stt" : "tts"]?.module;
    if (!spec.fallback && live && spec.module === nowModule) return live;
    return speechPart(spec);
  }

  const where = (p) => (p ? el("span", { className: `xr-where ${whereOf(p)}` },
    el("span", { className: "xr-where-icon", innerHTML: ICONS[iconOf(p)] }), partLabel(t, p)) : "");
  const nice = (module) => String(module || "?").replace(/^ovos-(stt|tts)-plugin-/, "").replace(/^ovos-/, "");

  function step(n, key, ...body) {
    return el("section", { className: `xr-step xr-${key}` },
      el("h3", {}, el("span", { className: "xr-n", textContent: String(n) }), t(`xray.step.${key}`)),
      ...body);
  }

  function heard(x) {
    const h = x.heard || {};
    const how = h.spoken
      ? el("div", { className: "xr-sub" }, t("xray.spoken", { engine: nice(h.stt?.module) }), " · ",
        where(part("hear", h.stt)))
      : el("div", { className: "xr-sub", textContent: t("xray.typed") });
    return step(1, "heard",
      el("p", { className: "xr-big", textContent: `“${h.text || ""}”` }), how,
      h.alternatives?.length ? el("div", { className: "xr-sub" },
        t("xray.alternatives"), " ", h.alternatives.map((a) => `“${a}”`).join(", ")) : "",
      h.normalized?.length ? el("div", { className: "xr-sub" },
        t("xray.normalized"), " ", h.normalized.map((a) => `“${a}”`).join(", ")) : "",
      h.spoken && h.stt?.module ? codeAt(x, "heard") : "");
  }

  /** One pipeline stage that tried: name, how sure, its guess, and how it went. */
  function stage(x, s, won) {
    const key = pluginKey(s.plugin);
    const name = key ? t(`xray.p.${key}`) : nice(s.plugin);
    const g = s.result === "match" ? s.match : s.guess;
    const conf = typeof g?.conf === "number" ? g.conf : null;
    const verdict = won ? t("xray.won")
      : s.result === "rejected" ? t("xray.rejected")
      : s.result === "match" ? t("xray.matched")
      : g ? t("xray.unsure") : t("xray.no_guess");
    return el("li", { className: `xr-stage ${won ? "won" : s.result || ""}` },
      el("div", { className: "xr-stage-head" },
        el("b", { textContent: name }),
        s.tier ? el("span", { className: "xr-tier", textContent: t(`xray.tier.${s.tier}`) }) : "",
        el("span", { className: "xr-verdict", textContent: verdict })),
      key ? el("div", { className: "xr-what", textContent: t(`xray.p.${key}.what`) }) : "",
      g ? el("div", { className: "xr-guess" },
        el("span", { textContent: guessText(g) }),
        conf !== null ? el("span", { className: "xr-bar" },
          el("i", { style: `width:${Math.max(2, Math.round(conf * 100))}%` }),
          el("em", { textContent: pct(conf) })) : "") : "",
      codeAt(x, `stage:${s.id}`));
  }

  /** A guess in words: "Date time: what time is it". An intent the pipeline
   * named itself (no "skill:" in front – a fallback, common query) is just the skill. */
  function guessText(g) {
    const raw = String(g.intent || "");
    const skill = skillName(g.skill_id);
    if (!raw.includes(":")) return skill || raw;
    const intent = raw.split(":").pop().replace(/\.intent$/, "").replace(/[_-]+/g, " ");
    return skill && intent.toLowerCase() !== skill.toLowerCase() ? `${skill}: ${intent}` : skill || intent;
  }

  function understood(x) {
    const st = x.stages || [];
    const won = (s) => x.winner && s.id === x.winner.stage && s.result === "match";
    // the stages with something to show; those that had no guess at all, in one line
    const shownStages = st.filter((s) => won(s) || s.guess || s.result !== "no");
    const label = (s) => (pluginKey(s.plugin) ? t(`xray.p.${pluginKey(s.plugin)}`) : nice(s.plugin));
    const shownNames = new Set(shownStages.map(label));
    const quiet = st.filter((s) => !shownStages.includes(s)).map(label).filter((n) => !shownNames.has(n));
    const list = el("ol", { className: "xr-stages" }, ...shownStages.map((s) => stage(x, s, won(s))));
    return step(2, "understood",
      el("p", { className: "xr-big", textContent: x.winner
        ? t("xray.winner", { who: guessText(x.winner) }) : t("xray.nobody") }),
      x.winner ? codeAt(x, "winner") : "",
      x.recorded ? traceAt(x) : "",
      list,
      quiet.length ? el("div", { className: "xr-sub", textContent: t("xray.no_guesses",
        { names: [...new Set(quiet)].join(", ") }) }) : "",
      x.not_tried?.length ? el("div", { className: "xr-sub",
        textContent: t("xray.not_tried", { n: x.not_tried.length }) }) : "");
  }

  function left(x) {
    if (!x.final) return step(3, "left", el("p", { className: "xr-sub", textContent: t("xray.pending") }));
    const all = x.network || [];
    // for this sentence, and what happened meanwhile in the background (xray.py, _network)
    const out = all.filter((e) => e.for_this !== false);
    const meanwhile = all.filter((e) => e.for_this === false);
    const item = (e) => el("li", {},
      el("b", { textContent: e.service || e.host }),
      el("span", { className: "xr-sub", textContent: [e.service !== e.host ? e.host : "",
        t("act.asked_by", { who: e.who }), e.blocked ? t("act.blocked") : ""].filter(Boolean).join(" · ") }));
    return step(3, "left",
      out.length
        ? el("p", { className: "xr-big xr-out", textContent: out.length === 1 ? t("xray.left.one")
          : t("xray.left.some", { n: out.length }) })
        : el("p", { className: "xr-big xr-ok", textContent: t("xray.left.none") }),
      out.length ? el("ul", { className: "xr-net" }, ...out.map(item)) : "",
      !out.length && x.local_only ? el("div", { className: "xr-sub", textContent: t("local.title") }) : "",
      meanwhile.length ? el("div", { className: "xr-sub", textContent: t("xray.meanwhile") }) : "",
      meanwhile.length ? el("ul", { className: "xr-net xr-meanwhile" }, ...meanwhile.map(item)) : "");
  }

  function said(x) {
    if (!x.said?.length) return step(4, "said", el("p", { className: "xr-sub", textContent: t("xray.said.none") }));
    return step(4, "said",
      ...x.said.map((s) => el("p", { className: "xr-big", textContent: `“${s.replace(/<[^>]*>/g, "")}”` })),
      x.voice ? el("div", { className: "xr-sub" }, t("xray.voice", { engine: nice(x.voice.module) }), " · ",
        where(part("voice", x.voice))) : "",
      x.voice?.module ? codeAt(x, "voice") : "");
  }

  function render() {
    if (!open) return;
    const list = shown();
    const box = $("xray-body");
    if (!list.length) {
      box.replaceChildren(el("p", { className: "small", textContent: t("xray.empty") }));
      $("xray-prev").disabled = $("xray-next").disabled = true;
      return;
    }
    const i = at < 0 || at >= list.length ? list.length - 1 : at;
    const x = list[i];
    $("xray-prev").disabled = i === 0;
    $("xray-next").disabled = i === list.length - 1;
    $("xray-when").textContent = new Date(x.t0).toLocaleTimeString();
    // the same sentence on OVOS Atlas' map, as this Emkay did it (app.js: the atlas' #turn=)
    const onMap = map && x.final !== false && x.heard?.text
      ? el("button", { className: "link xr-code-btn xr-map-btn", type: "button", textContent: t("xray.map"), onclick: () => map(x) }) : "";
    box.replaceChildren(heard(x), understood(x), left(x), said(x), onMap);
  }

  /** A sentence from the worker: new, or the same one again, final. */
  function add(x) {
    const i = turns.findIndex((y) => y.id === x.id);
    if (i >= 0) turns[i] = x; else turns.push(x);
    if (turns.length > KEEP) turns = turns.slice(-KEEP);
    render();
  }

  $("xray-prev").onclick = () => { const n = shown().length; at = Math.max(0, (at < 0 ? n - 1 : at) - 1); render(); };
  $("xray-next").onclick = () => { const n = shown().length; at = at < 0 ? -1 : at + 1; if (at >= n - 1) at = -1; render(); };
  $("xray-close").onclick = () => api.hide();
  // depth 3: follow the code of each sentence from now on (ovos-xray's trace.py)
  $("xray-record").onchange = async (e) => {
    try { e.target.checked = !!(await call("xray_record", { on: e.target.checked })); }
    catch { e.target.checked = false; }
  };

  const api = {
    /** ovos.xray.* from the worker. */
    onBus(msg) {
      if (msg.type === "ovos.xray.turn") { add(msg.data); return true; }
      if (msg.type === "ovos.xray.show") { api.show(msg.data?.id, msg.data?.follow); return true; }
      if (msg.type === "ovos.xray.hide") { api.hide(); return true; }
      if (msg.type === "ovos.xray.recording") { $("xray-record").checked = !!msg.data?.on; return true; }
      return false;
    },
    /** The local OVOS' speech settings (speech_route), to know which plugin is in use now. */
    route(r) { route = r || route; },
    /** Open on the newest sentence (and follow the new ones), or on sentence
     * `id` (its utterance_id) – a skill showing the question it answered;
     * `follow`: with its recording open in the player (depth 3). */
    async show(id, follow = false) {
      at = -1;
      open = true;
      $("xray").hidden = false;
      $("xray-record-row").hidden = false;
      try { for (const x of await call("xray_turns")) add(x); } catch {}
      if (id) {
        const i = shown().findIndex((x) => x.id === id);
        if (i >= 0) at = i;
      }
      if (id && follow) {   // a teacher shows a sentence's recording: the player, open on its first step
        stopPlaying();
        traceOpen = id;
        pos = 0;
        try { traces.set(id, await call("xray_trace", { turn: id })); } catch {}
      }
      render();
    },
    hide() {
      stopPlaying();
      open = false;
      $("xray").hidden = true;
    },
    get open() { return open; },
  };
  return api;
}
