"""X-ray (AI Teacher, depth 1): how Emkay understood a sentence, step by step.

For every sentence it notes what was heard, which pipeline stages tried it
– with how sure each was, and who won – what left the house meanwhile (the
network log) and which voice answered, and whether that voice is on the
device. The screen (web/xray.js) shows it; a skill gets the same as a bus
message, so a teacher can talk about it ("padatious was 92 % sure").

How it knows, without slowing Emkay down:

- ovos-core runs each pipeline stage through
  IntentService._call_match_bounded; a thin wrapper notes the stage, its
  language, the match (or none) and how long it took.
- A stage that says no keeps its best guess to itself. For the three that
  guess with a number, the number is read where the plugin computes it
  anyway: padatious' calc_intent, m2v's _match (the first candidate it
  yields) and adapt's match_intent (lru-cached: asked again with the same
  arguments right after, it is a cache hit). Nothing is matched twice.
- What was said comes from the bus ("speak"), what left the house from the
  network log's last entries (web/netlog.js, emkayNet.recent).

It is always on – a few small dicts per sentence – so "show me how you
understood that" can show the sentence before. Opening the screen is the
page's business.

Bus messages (emkay.xray.*):

  emkay.xray.turn        one sentence, sent when it is handled and again,
                         with "final": true, a moment later (the voice has
                         spoken, the network log has caught up)
  emkay.xray.show/.hide  open/close the screen. It opens on the newest
                         sentence that wasn't about the x-ray itself (not
                         "show me how you understood that", but the one
                         before it) and follows each new sentence live;
                         {"id": <utterance_id>} opens on that sentence
  emkay.xray.ping        -> .response {"available": true}: is there an x-ray?
  emkay.xray.last        -> .response {"turn": the last sentence that wasn't
                         about the x-ray, or None}
  emkay.xray.code        {"id": utterance_id, "part": "heard" | "stage:<id>" |
                         "winner" | "voice"} -> .response: the code behind
                         that step (depth 2, code() below)
  emkay.xray.record      {"on": true|false} -> .response {"on"}: follow the
                         code of each sentence from now on, and
                         emkay.xray.recording {"on"} to everyone (depth 3,
                         xray_trace.py)
  emkay.xray.trace       {"id": utterance_id} -> .response: that sentence's
                         recording, to play back (depth 3)
  emkay.xray.meaning     {"sentence", "others"?: [...]} -> .response: how
                         alike m2v finds each of the others (cosine), or
                         without others the intents nearest the sentence
                         (meaning() below). ping says "meaning": true when
                         m2v is there
"""
import json
import time
from collections import deque

from ovos_bus_client.message import Message

from . import xray_trace

#: sentences kept (for "the one before", and the screen's history)
KEEP = 10
#: seconds after a sentence is handled before it is final
SETTLE = 2.5
#: seconds a matched sentence waits for its end (ovos.utterance.handled)
#: before it is shown anyway: a skill that hangs doesn't hide it
LATE = 20

_turns = deque(maxlen=KEEP)
_cur = None          # the sentence being matched now
_stage = None        # the stage being tried now (a dict in _cur["stages"])
_bus = None
_net_recent = None   # (since_ms) -> [network log entries]
_mic_at = 0.0        # when the microphone last opened (spoken or typed)


def _now_ms() -> int:
    return int(time.time() * 1000)


# ---------------------------------------------------------------- where

#: where a speech plugin runs, by its name (as web/activity.js, PLACES)
def place(module: str) -> str:
    import re
    m = module or ""
    if not m:
        return ""
    if re.search(r"stt-plugin-browser$|tts-plugin-browser$|web-?speech", m, re.I):
        return "browser"
    if re.search(r"browser|whisper|piper|vosk|onnx|openwakeword|oww|silero|precise|kokoro|nos|roest|rost", m, re.I):
        return "device"
    return "server"


def _speech(kind: str, fallback: bool = False) -> dict:
    """{module, hosts, place} for stt or tts, as configured now."""
    from . import privacy
    r = privacy.route()
    p = r.get(f"{kind}_fallback" if fallback else kind) or {}
    return {"module": p.get("module"), "hosts": p.get("hosts") or [], "place": place(p.get("module"))}


def _local_only() -> bool:
    try:
        import js
        return bool(js.emkayNet.isLocalOnly())
    except Exception:
        return False


# ---------------------------------------------------------------- stages

def _split(matcher_id: str):
    """"ovos-padatious-pipeline-plugin-high" -> ("ovos-padatious-pipeline-plugin", "high")."""
    try:
        from ovos_core.intent_services.service import _PIPELINE_MIGRATION_MAP
        matcher_id = _PIPELINE_MIGRATION_MAP.get(matcher_id, matcher_id)
    except Exception:
        pass
    for tier in ("high", "medium", "low"):
        if matcher_id.endswith("-" + tier):
            return matcher_id[: -len(tier) - 1], tier
    return matcher_id, ""


def _conf(data):
    for k in ("conf", "confidence"):
        v = (data or {}).get(k) if isinstance(data, dict) else None
        if isinstance(v, (int, float)):
            return round(float(v), 3)
    return None


def _peek(skill_id, intent, conf):
    """A plugin's best guess for the stage being tried (the first one counts)."""
    if _stage is not None and "guess" not in _stage and intent:
        _stage["guess"] = {"skill_id": skill_id, "intent": str(intent),
                           "conf": None if conf is None else round(float(conf), 3)}


def _wrap_matching(service_cls):
    plain_call = service_cls._call_match_bounded
    plain_rejected = getattr(service_cls, "_match_rejected", None)
    plain_pipeline = service_cls.get_pipeline

    def _call_match_bounded(self, pipeline, match_func, utterances, intent_lang, message, session_id):
        global _stage
        _service[0] = self   # for meaning(): the pipeline plugins
        if _cur is None:
            return plain_call(self, pipeline, match_func, utterances, intent_lang, message, session_id)
        plugin, tier = _split(pipeline)
        st = {"id": pipeline, "plugin": plugin, "tier": tier, "lang": intent_lang}
        _cur["stages"].append(st)
        _cur.setdefault("_fns", {})[pipeline] = match_func   # for "show the code" (code())
        _stage = st
        t = time.time()
        match = None
        try:
            match = plain_call(self, pipeline, match_func, utterances, intent_lang, message, session_id)
            return match
        finally:
            _stage = None
            st["ms"] = round((time.time() - t) * 1000)
            if match:
                if "_late" not in _cur:
                    _cur["_late"] = _later(LATE, _overdue, _cur)
                st["result"] = "match"
                st["match"] = {"skill_id": match.skill_id, "intent": match.match_type,
                               "conf": _conf(match.match_data)}
                if xray_trace.R.on:   # depth 3: follow the chosen skill's own lines from here
                    xray_trace.begin(_cur["id"], match.skill_id, _skill(match.skill_id))
                g = st.get("guess")
                if st["match"]["conf"] is None and g and g.get("intent") == match.match_type:
                    st["match"]["conf"] = g.get("conf")
            else:
                st["result"] = "no"
                if "guess" not in st and plugin == "ovos-adapt-pipeline-plugin":
                    _adapt_guess(self, plugin, utterances, intent_lang, message, st)

    def _match_rejected(self, match, sess, lang):
        reason = plain_rejected(self, match, sess, lang)
        if reason and _cur and _cur["stages"]:
            _cur["stages"][-1].update(result="rejected", why=str(reason))
        return reason

    def get_pipeline(self, session=None):
        matchers = plain_pipeline(self, session=session)
        if _cur is not None:
            _cur["pipeline"] = [m[0] for m in matchers]
        return matchers

    service_cls._call_match_bounded = _call_match_bounded
    service_cls.get_pipeline = get_pipeline
    if plain_rejected is not None:    # ovos-core 3.7.20 and later
        service_cls._match_rejected = _match_rejected


def _adapt_guess(service, plugin_id, utterances, lang, message, st):
    """Adapt's best guess, from its own cache: match_high/-medium/-low just
    asked match_intent with these arguments, so this is a cache hit."""
    plugin = service.pipeline_plugins.get(plugin_id)
    fn = getattr(plugin, "match_intent", None)
    if fn is None or not hasattr(fn, "cache_info"):
        return
    try:
        before = fn.cache_info().misses
        m = fn(tuple(utterances), lang, message.serialize())
        if fn.cache_info().misses != before:   # not from the cache after all: leave it
            return
        if m:
            st["guess"] = {"skill_id": m.skill_id, "intent": m.match_type, "conf": _conf(m.match_data)}
    except Exception:
        pass


def _wrap_padatious():
    try:
        from ovos_padatious.opm import PadatiousPipeline
    except ImportError:
        return
    plain = PadatiousPipeline.calc_intent

    def calc_intent(self, *a, **k):
        best = plain(self, *a, **k)
        if best is not None:
            _peek(best.name.split(":")[0], best.name, getattr(best, "conf", None))
        return best
    PadatiousPipeline.calc_intent = calc_intent


def _wrap_m2v():
    try:
        from ovos_m2v_pipeline.matching import MatchingMixin
    except ImportError:
        return
    plain = MatchingMixin._match

    def _match(self, *a, **k):
        _m2v[0] = self   # the running m2v pipeline, for meaning()
        for item in plain(self, *a, **k):
            try:
                _peek(item[0], item[1], item[2])
            except Exception:
                pass
            yield item
    MatchingMixin._match = _match


# ---------------------------------------------------------------- sentences

#: sentences being matched: a skill's handler can send a new sentence while
#: the one it answers is still open (the bus runs handlers inside emit)
_open = []


def _wrap_utterance(service_cls):
    """A sentence starts where handle_utterance runs the transformers, and
    ends with its ovos.utterance.handled (_on_handled) – sent in every
    round, matched or not – unless it is canceled first. handle_utterance
    itself is bound to the bus when IntentService starts, before this runs,
    so it can't be wrapped."""
    plain_transform = service_cls._handle_transformers
    plain_cancel = service_cls.send_cancel_event

    def _handle_transformers(self, message):
        global _cur
        # what the speech recognition (or the keyboard) gave, before the
        # utterance transformers add their normalised forms
        heard = list((message.data or {}).get("utterances") or [])
        message = plain_transform(self, message)
        # a round whose end never came (a skill that never finished): shown
        # as far as it got, not kept open for ever
        while _open and _now_ms() - _open[0]["t0"] > LATE * 1000:
            _handled(_open.pop(0))
        _open.append(_begin(message, heard))
        _cur = _open[-1]
        return message

    def send_cancel_event(self, message):
        _close((message.context or {}).get("utterance_id"))   # "cancel that": nothing to show
        return plain_cancel(self, message)

    service_cls._handle_transformers = _handle_transformers
    service_cls.send_cancel_event = send_cancel_event


def _close(uid):
    """The open sentence `uid` (or the newest, without one) is done: taken off
    the open ones and returned."""
    global _cur
    if not _open:
        return None
    i = next((i for i, t in enumerate(_open) if t["id"] == uid), None) if uid else len(_open) - 1
    if i is None:
        return None
    turn = _open.pop(i)
    _cur = _open[-1] if _open else None
    return turn


def _later(seconds, fn, *args):
    """Run fn(*args) in `seconds` on the event loop (the worker's)."""
    try:
        import asyncio
        return asyncio.get_event_loop().call_later(seconds, fn, *args)
    except Exception:
        return None


def _overdue(turn):
    """A matched sentence whose end hasn't come: shown as far as it got."""
    if any(t is turn for t in _open):
        _close(turn["id"])
        _handled(turn)


def _on_handled(message):
    """ovos.utterance.handled: the sentence is done – shown, and kept."""
    turn = _close((message.context or {}).get("utterance_id"))
    if turn is not None:
        _handled(turn)


def _begin(message, heard) -> dict:
    """A new sentence: `heard` as recognised, `message` after the transformers."""
    global _mic_at
    d = message.data or {}
    utts = [u for u in heard if isinstance(u, str)]
    # what the transformers made of it (ovos-utterance-normalizer: "what's" -> "what is")
    changed = [u for u in (d.get("utterances") or []) if isinstance(u, str) and u not in utts]
    now = _now_ms()
    # spoken: the microphone opened for it (and only for this one sentence)
    spoken = now - _mic_at < 30000
    mic_at, _mic_at = _mic_at, 0.0
    turn = {
        "id": (message.context or {}).get("utterance_id") or str(now),
        "t0": int(mic_at) if spoken else now,
        "heard": {"text": utts[0] if utts else "", "alternatives": utts[1:5],
                  "normalized": changed[:3], "spoken": spoken, "lang": d.get("lang"),
                  "stt": (_stt_meanwhile() or _speech("stt")) if spoken else None},
        "pipeline": [], "stages": [], "said": [], "voice": None,
        "about_xray": False, "final": False,
    }
    return turn


def _winner(turn):
    """The stage that answered: the last one with a match that was not rejected."""
    for st in reversed(turn["stages"]):
        if st.get("result") == "match":
            return {"stage": st["id"], "plugin": st["plugin"], "tier": st["tier"], **st["match"]}
    return None


def _handled(turn):
    late = turn.pop("_late", None)
    if late is not None:
        late.cancel()
    if xray_trace.finish(turn["id"]) is not None:
        turn["recorded"] = True
    turn["winner"] = _winner(turn)
    tried = {s["id"] for s in turn["stages"]}
    turn["not_tried"] = [p for p in turn["pipeline"] if p not in tried]
    _turns.append(turn)
    _send(turn)
    if _later(SETTLE, _settle, turn) is None:
        _settle(turn)


def _settle(turn):
    turn["t1"] = _now_ms()
    turn["network"] = _network(turn, turn["t0"] - 500, turn["t1"])
    turn["local_only"] = _local_only()
    turn["final"] = True
    _send(turn)


def _package(skill_id) -> str:
    """"ovos-skill-weather.openvoiceos" -> "ovos-skill-weather", as the network log names callers."""
    import re
    return re.sub(r"[-_.]+", "-", str(skill_id or "").split(".")[0]).lower()


def _network(turn, since, until) -> list:
    """What left the house while the sentence was answered (not Emkay's own
    site). "for_this": asked by those who worked on this sentence – the
    winner, who spoke, the skills common query asked, the speech plugins and
    OVOS itself; anything else happened meanwhile, in the background (a
    skill keeping the weather fresh), and is shown as such."""
    if _net_recent is None:
        return []
    try:
        entries = _net_recent(since)
    except Exception:
        return []
    ours = {_package(s) for s in [*(turn.get("asked") or []), turn.get("speaker"),
                                  (turn.get("winner") or {}).get("skill_id")] if s}
    ours |= {_package(m) for m in [(turn["heard"].get("stt") or {}).get("module"),
                                   (turn.get("voice") or {}).get("module")] if m}
    ours |= {"ovos", "emkay"}
    out = []
    for e in entries:
        if e.get("kind") == "self" or not (since <= e.get("t", 0) <= until):
            continue
        entry = {k: e.get(k) for k in ("t", "host", "service", "kind", "who", "blocked") if k in e}
        entry["for_this"] = _package(e.get("who")) in ours
        out.append(entry)
    return out


def _on_query_response(message):
    """Common query asks every skill that knows things: those that searched worked on this sentence."""
    turn = _turn_of(message)
    sid = (message.data or {}).get("skill_id")
    if turn is not None and sid:
        turn.setdefault("asked", [])
        if sid not in turn["asked"]:
            turn["asked"].append(sid)


def _send(turn):
    if _bus is None:
        return
    _bus.emit(Message("emkay.xray.turn", _plain(turn)))


def _plain(turn) -> dict:
    """A sentence as plain JSON data (the open one may hold a timer)."""
    return json.loads(json.dumps({k: v for k, v in turn.items() if not k.startswith("_")}, default=str))


# ---------------------------------------------------------------- the bus

def _on_mic(_message):
    global _mic_at
    _mic_at = _now_ms()


def _turn_of(message):
    """The sentence a message answers: by its utterance_id (it travels in the
    context of everything a skill sends for it), else the one being matched
    or the last one not final yet."""
    uid = (message.context or {}).get("utterance_id")
    if uid:
        for t in [*_open, *reversed(_turns)]:
            if t["id"] == uid:
                return t
    return _cur or (_turns[-1] if _turns and not _turns[-1]["final"] else None)


def _on_speak(message):
    """What was said, and with which voice, goes with its sentence – also
    when it comes late (a voice still downloading): then it's sent again."""
    d = message.data or {}
    turn = _turn_of(message)
    if turn is None:
        return
    text = d.get("utterance") or ""
    if text and text not in turn["said"]:
        turn["said"].append(text)
        turn["voice"] = turn["voice"] or _speech("tts")
        turn.setdefault("speaker", (message.context or {}).get("skill_id") or (d.get("meta") or {}).get("skill"))
        if turn["final"] and _later(SETTLE, _settle, turn) is None:   # with what left meanwhile
            _settle(turn)


_stt_fallback = None   # (module, ms): the recognition fell back meanwhile


def _stt_meanwhile():
    """The recognition's stand-in, if it heard the sentence just now."""
    if _stt_fallback and _now_ms() - _stt_fallback[1] < 30000:
        m = _stt_fallback[0]
        return {"module": m, "hosts": [], "place": place(m), "fallback": True}
    return None


def _on_interim(message):
    """Speech fell back to another plugin while a model loads (speech.py)."""
    global _stt_fallback
    d = message.data or {}
    if d.get("what") == "stt":
        _stt_fallback = (d.get("module"), _now_ms()) if d.get("using") == "fallback" else None
        return
    turn = _turns[-1] if _turns and not _turns[-1]["final"] else _cur
    if turn and d.get("what") == "tts" and d.get("using") == "fallback":
        turn["voice"] = {"module": d.get("module"), "hosts": [], "place": place(d.get("module")),
                         "fallback": True}


def _on_show(message):
    """A skill (or the user, through one) opened the x-ray: that sentence is about the x-ray."""
    if _cur is not None:
        _cur["about_xray"] = True


def _on_ping(message):
    _bus.emit(message.response({"available": True, "depth": 3 if xray_trace.available() else 2,
                                "recording": xray_trace.R.on, "meaning": _find_m2v() is not None}))


def _on_record(message):
    """emkay.xray.record {"on": true|false}: follow the code of each sentence from now on (depth 3)."""
    on = xray_trace.record(bool((message.data or {}).get("on", True)))
    _bus.emit(message.response({"on": on}))
    _bus.emit(Message("emkay.xray.recording", {"on": on}))


def _on_trace(message):
    """emkay.xray.trace {"id": utterance_id} -> .response: that sentence's recording (depth 3)."""
    _bus.emit(message.response(json.loads(xray_trace.as_json((message.data or {}).get("id") or ""))))


def _on_code(message):
    """emkay.xray.code {"id": utterance_id, "part": ...} -> the code that did it (code())."""
    d = message.data or {}
    _bus.emit(message.response(json.loads(code(d.get("id") or "", d.get("part") or "winner"))))


def _on_last(message):
    """The newest sentence that wasn't about the x-ray. Asked from a skill's
    handler, the sentence being answered isn't done yet: this is the one
    before it."""
    kept = [t for t in _turns if not t.get("about_xray")]
    _bus.emit(message.response({"turn": _plain(kept[-1]) if kept else None}))


def turns() -> str:
    """The sentences kept, oldest first (JSON), for the screen when it opens."""
    return json.dumps([_plain(t) for t in _turns])


# ---------------------------------------------------------------- the code (depth 2)
#
# "Show the code" at a step: the function that did the work, from the
# installed package (the bundle keeps the .py files), with the lines that
# matter marked. Nothing is traced: Emkay knows the stage's match function
# (noted above while matching), the skill and its handler (the skill's own
# event list) and the speech plugins, and looks their source up when asked.

#: lines shown of one function at most
CODE_LINES = 80
#: what is marked in a skill's handler: where it answers
_ANSWERS = r"\b(speak\w*|play_audio|play\w*|gui\.show\w*|show_\w+|emit)\s*\("


def _unwrap(fn):
    """The function itself, inside OVOS' wrappers: a skill's handler sits in
    create_wrapper's (and EventContainer's once_wrapper's) `handler`."""
    import inspect
    for _ in range(6):
        fn = inspect.unwrap(getattr(fn, "func", fn))   # functools.partial, functools.wraps
        f = getattr(fn, "__func__", fn)
        code = getattr(f, "__code__", None)
        cells = getattr(f, "__closure__", None)
        if not code or not cells or "handler" not in code.co_freevars:
            break
        fn = cells[code.co_freevars.index("handler")].cell_contents
    return fn


def _skill(skill_id):
    """The running skill, from the skill manager (boot.py)."""
    try:
        from . import boot
        loader = (boot._manager.plugin_skills or {}).get(skill_id)
        return getattr(loader, "instance", None)
    except Exception:
        return None


def _handler(win):
    """The winning skill's function for the match: the handler registered
    for the intent, or the skill's common-query, fallback, converse or stop
    function when one of those stages chose it."""
    inst = _skill(win.get("skill_id"))
    if inst is None:
        return None
    # common query, fallback, converse and stop call the skill through
    # OVOS' own handlers (ovos-workshop): the skill's function is the point
    plugin = win.get("plugin") or ""
    for key, attr in (("query", "_cq_handler"), ("common", "_cq_handler"), ("fallback", "_fallback_handler"),
                      ("converse", "converse"), ("stop", "stop")):
        if key in plugin and getattr(inst, attr, None):
            return _unwrap(getattr(inst, attr))
    for name, fn in list(getattr(inst, "events", None) or []):
        if name == win.get("intent"):
            return _unwrap(fn)
    return None


def _speech_fn(kind, spec):
    """The speech plugin's function that turns sound into words (stt) or
    words into sound (tts): from the plugin running now (speech.py) – the
    one the sentence used, or its stand-in while a model loads. Another
    plugin (the settings changed since) has nothing to show."""
    spec = spec or {}
    try:
        from . import speech
        if spec.get("fallback"):
            inst = speech._stt_fallback if kind == "stt" else speech._fallback
        else:
            inst = speech._stt if kind == "stt" else speech._tts
            if _speech(kind).get("module") != spec.get("module"):
                inst = None
    except Exception:
        return None
    return getattr(type(inst), "execute" if kind == "stt" else "get_tts", None) if inst is not None else None


def _project(module) -> dict:
    """The installed package a module belongs to: name, version and its page
    (GitHub, mostly). Found by the module's own name ("ovos_core" ->
    ovos-core), as OVOS names its packages – not by reading every package's
    file list (packages_distributions), which in the browser means fetching
    hundreds of files."""
    from importlib import metadata
    try:
        meta = metadata.distribution((module or "").split(".")[0]).metadata
    except Exception:
        return {}
    urls = [u.split(",", 1)[-1].strip() for u in (meta.get_all("Project-URL") or [])]
    urls += [meta.get("Home-page") or ""]
    urls = [u for u in urls if u.startswith("http")]
    url = next((u for u in urls if "github.com" in u), urls[0] if urls else "")
    return {"package": meta.get("Name") or "", "version": meta.get("Version") or "", "url": url}


def _source(fn, mark=None) -> dict:
    """A function's source, where it is, and the lines to mark (1-based, as in the file)."""
    import inspect
    import re
    import sys
    fn = _unwrap(fn)
    f = getattr(fn, "__func__", fn)
    lines, start = inspect.getsourcelines(f)
    path = inspect.getsourcefile(f) or ""
    roots = sorted((p for p in sys.path if p and path.startswith(p.rstrip("/") + "/")), key=len)
    rel = path[len(roots[-1].rstrip("/")) + 1:] if roots else path.rsplit("/", 1)[-1]
    lines = [ln.rstrip("\n") for ln in lines]
    more = max(0, len(lines) - CODE_LINES)
    lines = lines[:CODE_LINES]
    marked = [start + i for i, ln in enumerate(lines) if mark and re.search(mark, ln)
              and not ln.lstrip().startswith("#")]
    answers = bool(marked)
    if not marked:   # where the function itself starts, under its decorators
        marked = [next((start + i for i, ln in enumerate(lines)
                        if re.match(r"\s*(async\s+)?def\s", ln)), start)]
    mod = getattr(f, "__module__", "") or ""
    return {"name": getattr(f, "__qualname__", getattr(f, "__name__", "")), "module": mod,
            "file": rel, "start": start, "lines": lines, "more": more, "marked": marked[:8], "answers": answers,
            **_project(mod)}


def code(turn_id: str, part: str) -> str:
    """The code behind one step of sentence `turn_id`, as JSON: "heard" (the
    speech recognition), "stage:<pipeline id>" (that stage's match
    function), "winner" (the skill's handler) or "voice" (the speech plugin).
    {"error": ...} when there is none to show."""
    if turn_id:
        turn = next((t for t in [*_open, *reversed(_turns)] if t["id"] == turn_id), None)
    else:   # the newest sentence that wasn't about the x-ray
        turn = next((t for t in reversed(_turns) if not t.get("about_xray")), None)
    if turn is None:
        return json.dumps({"part": part, "error": "gone"})
    fn, mark = None, None
    try:
        if part == "winner" and turn.get("winner"):
            fn, mark = _handler(turn["winner"]), _ANSWERS
        elif part.startswith("stage:"):
            fn = (turn.get("_fns") or {}).get(part[6:])
        elif part == "heard":
            fn = _speech_fn("stt", (turn.get("heard") or {}).get("stt"))
        elif part == "voice":
            fn = _speech_fn("tts", turn.get("voice"))
        if fn is None:
            return json.dumps({"part": part, "error": "none"})
        return json.dumps({"part": part, **_source(fn, mark)})
    except Exception as e:   # no source (built in, compiled): nothing to show, Emkay as before
        return json.dumps({"part": part, "error": "no_source", "why": str(e)})


# ---------------------------------------------------------------- meaning

#: the running IntentService and m2v pipeline, as they last matched
_service = [None]
_m2v = [None]
#: intents meaning() gives without "others"
NEAREST = 5


def _find_m2v():
    """The m2v pipeline plugin that is loaded, or None."""
    if _m2v[0] is not None:
        return _m2v[0]
    plugins = getattr(_service[0], "pipeline_plugins", None) or {}
    for plugin in list(plugins.values()):
        if hasattr(plugin, "prototype_store") and hasattr(plugin, "_ensure_model"):
            _m2v[0] = plugin
            return plugin
    return None


def _unit(vec):
    import numpy as np
    v = np.asarray(vec, dtype=np.float32)
    n = float(np.linalg.norm(v))
    return v / n if n > 0 else v


def meaning(sentence: str, others=None, lang=None) -> dict:
    """How close sentences are in m2v's meaning space (AI Teacher, embeddings).

    With `others`: the cosine between `sentence` and each of them, embedded
    as m2v embeds what it hears (word_sequence form, the running model).
    Without: the intents nearest to `sentence`, as m2v's own match scores
    them – a cosine in prototype mode, a probability in classifier mode
    ("scale"). Nothing is matched or run."""
    m2v = _find_m2v()
    out = {"available": False, "sentence": sentence}
    if m2v is None or not sentence:
        return out
    try:
        if not m2v._ensure_model() or m2v.model is None:
            return out
        from ovos_m2v_pipeline.slots import word_sequence
        out["available"] = True
        out["model"] = str(getattr(m2v, "_model_id", "") or "")
        if others:
            # the sentence embedder itself: in classifier mode the model is a
            # pipeline (embedder + classifier head), in prototype mode the embedder
            model = m2v.model if hasattr(m2v.model, "encode") else getattr(m2v.model, "model", None)
            texts = [word_sequence(sentence)] + [word_sequence(str(o)) for o in others]
            embs = model.encode(texts, use_multiprocessing=False)
            q = _unit(embs[0])
            out["others"] = [{"sentence": str(o), "score": round(float(q @ _unit(e)), 3)}
                             for o, e in zip(others, embs[1:])]
            return out
        # what m2v's own match would make of it: every candidate, not only the winner
        # (a cosine in prototype mode, a probability in classifier mode)
        matcher = m2v._matcher
        out["scale"] = "cosine" if type(matcher).__name__ == "PrototypeMatcher" else "probability"
        out["nearest"] = []
        for skill_id, intent, score in matcher.candidates(matcher.query_form(sentence), None, lang):
            out["nearest"].append({"skill_id": skill_id, "intent": intent, "score": round(float(score), 3)})
            if len(out["nearest"]) >= NEAREST:
                break
    except Exception as e:   # a model or store this doesn't know: say so, don't break the bus
        out.update(available=False, error=repr(e))
    return out


def _on_meaning(message):
    """emkay.xray.meaning {"sentence", "others"?, "lang"?} -> meaning()."""
    d = message.data or {}
    _bus.emit(message.response(meaning(str(d.get("sentence") or ""), d.get("others"),
                                       d.get("lang") or (message.context or {}).get("lang"))))


def install(bus, net_recent=None):
    """Follow every sentence from now on. `net_recent(since_ms)` gives the
    network log's latest entries (worker.js, emkayNet.recent)."""
    global _bus, _net_recent
    _bus, _net_recent = bus, net_recent
    try:
        from ovos_core.intent_services.service import IntentService
    except ImportError:
        return
    if getattr(IntentService, "_emkay_xray", False):
        return
    IntentService._emkay_xray = True
    try:
        _wrap_matching(IntentService)
        _wrap_utterance(IntentService)
        _wrap_padatious()
        _wrap_m2v()
    except Exception as e:   # an ovos-core this doesn't know: no x-ray, Emkay as before
        print(f"[emkay] x-ray not installed: {e!r}")
        return
    for t in ("recognizer_loop:record_begin", "recognizer_loop:wakeword"):
        bus.on(t, _on_mic)
    bus.on("ovos.utterance.handled", _on_handled)
    bus.on("speak", _on_speak)
    bus.on("ovos.utterance.speak", _on_speak)   # the bus mirrors the two (speech.py)
    bus.on("emkay.speech.interim", _on_interim)
    bus.on("question:query.response", _on_query_response)
    bus.on("emkay.xray.show", _on_show)
    bus.on("emkay.xray.ping", _on_ping)
    bus.on("emkay.xray.last", _on_last)
    bus.on("emkay.xray.code", _on_code)
    bus.on("emkay.xray.record", _on_record)
    bus.on("emkay.xray.trace", _on_trace)
    bus.on("emkay.xray.meaning", _on_meaning)
