"""Emkay Dev: run a skill from its files while you write it (dev.emkay.ai).

With `?dev` Emkay takes a skill from the window it sits in - the "Emkay
Dev" extension in VS Code (vscode.dev, github.dev, Codespaces or the
desktop app) - as files, not as a package: what you see in the editor is
what runs, a moment after you save, without building or publishing
anything. The page side is web/dev.js; this is the Python side.

A skill loads the way ovos-core loads one from a folder: ovos-workshop's
SkillLoader with the folder and the skill id, on the same bus as every other
skill, so intents, dialogs, settings and the GUI behave as on a device. It
is kept apart from SkillManager's plugin skills on purpose: SkillManager
unloads plugin skills it cannot find as installed packages, and a skill in
the making is not one. A store-installed copy of the same skill is unloaded
while the dev copy runs, so the two do not answer the same questions.

The skill's own requirements are installed with Emkay's pip (pip.py), the
same way the store installs a skill's - so a requirement Emkay cannot run
(a native package without a WebAssembly build) says so here, early.

Logs: while dev mode is on, OVOS' warnings and errors, its INFO lines about
loading skills and matching intents (_TOLD), and every line from the skill
being developed (DEBUG too) go to the page as "devlog" and on to the
extension's output panel.
"""
import json
import logging
import os
import re
import shutil
import time

#: Where the skills being developed are written (kept in IndexedDB like
#: the rest of ~/.local, so a reload can load them again before VS Code
#: sends them).
DEV_ROOT = os.path.expanduser("~/.local/share/emkay-dev/skills")

#: An OVOS skill id: "ovos-skill-hello.yourname" and the like.
SKILL_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")

#: Requirements Emkay already has in some form; installing them again from
#: PyPI only costs time (and pulls in pins meant for a device).
ALREADY_THERE = ("ovos-workshop", "ovos-utils", "ovos-bus-client", "ovos-core",
                 "ovos-plugin-manager", "ovos-config", "ovos-date-parser",
                 "ovos-number-parser", "ovos-lang-parser", "ovos-yes-no-solver")

_post = None          # set by enable(): post(kind, payload)
_loaders = {}         # skill_id -> SkillLoader of the dev copy
_plugins = {}         # plugin id -> the running PHALPlugin from dev files
_replaced = {}        # skill_id -> True when a store-installed copy was unloaded for it
_watching = set()     # module names whose DEBUG lines are shown (the dev skills)
_busy = {}            # skill/plugin id -> asyncio.Lock: one load of an id at a time (#242)


def enable(post):
    """Dev mode on: logs go to the page (`post("devlog", json)`)."""
    global _post
    first = _post is None
    _post = post
    if first:
        _hook_logging()
    return json.dumps({"ok": True, "root": DEV_ROOT})


# --------------------------------------------------------------- logging

def _hook_logging():
    """Copy log records to the page.

    ovos-utils' LOG makes one logger per call site ("OVOS - module:func:line"),
    each with its own stdout handler and propagate off, so a handler on the
    root logger never sees them. Hooking Logger.callHandlers sees them all.
    """
    if getattr(logging.Logger.callHandlers, "emkay_dev", False):
        return
    original = logging.Logger.callHandlers

    def call_handlers(self, record):
        original(self, record)
        try:
            _forward(record)
        except Exception:
            pass

    call_handlers.emkay_dev = True
    logging.Logger.callHandlers = call_handlers


#: Where the INFO lines worth a skill developer's time come from (loading
#: skills, matching intents, the media player's pick); everything else shows from WARNING up, and the
#: skill being developed shows everything (DEBUG too).
_TOLD = ("skill_launcher", "skill_manager", "intent_services", "ovos_workshop.skills",
         "ovos_padatious", "ocp_pipeline", "apis.ocp", "re_cache", "emkay_mobile.browser", "emkay_mobile.dev", "emkay_mobile.pip")

#: ERROR lines while a skill loads (load() names the first one as the problem)
_capture = None


def _forward(record):
    if _capture is not None and record.levelno >= logging.ERROR:
        _capture.append(record.getMessage().splitlines()[0])
    if _post is None:
        return
    name = record.name or ""
    mine = any(m in name or record.module == m for m in _watching)
    if not mine and record.levelno < (logging.INFO if any(n in name for n in _TOLD) else logging.WARNING):
        return
    text = record.getMessage()
    if record.exc_info:
        import traceback
        text += "\n" + "".join(traceback.format_exception(*record.exc_info)).rstrip()
    _post("devlog", json.dumps({
        "t": round(record.created, 3), "level": record.levelname,
        "name": name.replace("OVOS - ", ""), "msg": text, "mine": mine}))


# --------------------------------------------------------------- loading

def _safe_path(rel: str) -> str:
    """A file's path inside the skill folder; refuses ../, absolute paths and the like."""
    rel = rel.replace("\\", "/").lstrip("/")
    parts = [p for p in rel.split("/") if p not in ("", ".")]
    if not parts or any(p == ".." for p in parts):
        raise ValueError(f"not a path inside the skill: {rel!r}")
    return os.path.join(*parts)


def _unreadable(folder: str) -> list:
    """The .py files Python can't parse: '__init__.py, line 9: unterminated string literal
    ...', with the line itself and an arrow under the place."""
    problems = []
    for root, _, names in os.walk(folder):
        for name in sorted(n for n in names if n.endswith(".py")):
            path = os.path.join(root, name)
            try:
                with open(path, "rb") as f:
                    compile(f.read(), path, "exec", dont_inherit=True)
            except SyntaxError as e:
                line = (e.text or "").rstrip("\n")
                shown = line.lstrip()
                at = max(0, (e.offset or 1) - 1 - (len(line) - len(shown)))
                where = f"{os.path.relpath(path, folder)}, line {e.lineno}: {e.msg}"
                problems.append(where + (f"\n      {shown}\n      {' ' * at}^" if shown else ""))
            except ValueError as e:   # null bytes
                problems.append(f"{os.path.relpath(path, folder)}: {e}")
    return problems


def _requirement_name(req: str) -> str:
    return re.split(r"[\s<>=!~;\[(@]", req.strip(), maxsplit=1)[0].lower().replace("_", "-")


def _install(requirements, log) -> list:
    """pip install what the skill needs and Emkay does not have; returns problems."""
    import importlib.metadata
    from . import pip
    problems = []
    for req in requirements or []:
        req = req.strip()
        if not req or req.startswith("#"):
            continue
        name = _requirement_name(req)
        if name in ALREADY_THERE:
            continue
        try:
            importlib.metadata.version(name)
            continue   # installed; the dev loop does not upgrade behind your back
        except importlib.metadata.PackageNotFoundError:
            pass
        log(f"installing {req} …")
        try:
            out = pip.run(["install", req], print_logs=False)
            log(out.strip().splitlines()[-1] if out.strip() else f"installed {req}")
        except Exception as e:   # pip.PipError: what pip would have printed
            problems.append(f"{req}: {e}")
            log(f"could not install {req}: {e}")
    return problems


def _manager():
    from . import boot
    return getattr(boot, "_manager", None)


def _lock(skill_id: str):
    """The lock that lets only one load of this id run at a time (#242).

    A load waits for pip, for fetches and for padatious, and meanwhile another
    load of the same id could start: both found nothing to unload and both
    started a copy, so two copies answered every sentence. Now the second
    waits for the first and then replaces it, the way a save after a save does.
    """
    import asyncio
    lock = _busy.get(skill_id)
    if lock is None:
        lock = _busy[skill_id] = asyncio.Lock()
    return lock


async def load(skill_id: str, files_json: str, requirements_json: str = "[]") -> str:
    """(Re)load a skill from its files; a load of the same id waits for the one running."""
    async with _lock(skill_id):
        return await _load(skill_id, files_json, requirements_json)


async def _load(skill_id: str, files_json: str, requirements_json: str = "[]") -> str:
    """(Re)load a skill from its files.

    Args:
        skill_id: the skill's id, as in its opm.skill entry point
            ("ovos-skill-hello.yourname").
        files_json: {"relative/path": "<base64>", ...} - the skill's package
            folder: __init__.py, locale/, gui/, ...
        requirements_json: ["requests", ...] - its dependencies.

    Returns once padatious has learned the skill's sentences (so the next
    utterance can reach it), as JSON: {ok, skill_id, seconds, trained,
    intents, problems, log}.
    """
    import asyncio
    import base64
    from ovos_bus_client.message import Message
    from ovos_workshop.skill_launcher import SkillLoader
    from . import boot

    t0 = time.time()
    lines = []
    log = lines.append
    if not SKILL_ID.match(skill_id or ""):
        return json.dumps({"ok": False, "skill_id": skill_id,
                           "problems": [f"not a skill id: {skill_id!r}"], "log": []})
    files = json.loads(files_json)
    if "__init__.py" not in {_safe_path(p).replace(os.sep, "/") for p in files}:
        return json.dumps({"ok": False, "skill_id": skill_id,
                           "problems": ["no __init__.py in the skill folder"], "log": []})

    problems = _install(json.loads(requirements_json or "[]"), log)

    # the running copy out first: the dev copy before, or a store-installed one
    unload(skill_id, quiet=True)
    manager = _manager()
    if manager is not None and skill_id in getattr(manager, "plugin_skills", {}):
        log(f"the installed {skill_id} rests while you develop it")
        manager._unload_plugin_skill(skill_id)
        _replaced[skill_id] = True

    folder = os.path.join(DEV_ROOT, skill_id)
    shutil.rmtree(folder, ignore_errors=True)
    for rel, b64 in files.items():
        path = os.path.join(folder, _safe_path(rel))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(base64.b64decode(b64))
    log(f"{len(files)} files written")

    # Python can't read it: say where and why, in Python's own words (the log
    # is a long way away for somebody who forgot a quotation mark)
    problems += _unreadable(folder)

    # what the skill registers while it loads: its intents and vocabulary
    seen = []

    def watch(raw):
        msg = json.loads(raw) if isinstance(raw, str) else json.loads(raw.serialize())
        t = msg.get("type", "")
        d = msg.get("data") or {}
        if t in ("padatious:register_intent", "padatious:register_entity"):
            seen.append(d.get("name"))
        elif t == "register_intent":
            seen.append(d.get("name"))

    global _capture
    _hook_logging()   # also without a page that follows the log (Emkay Terminal)
    _capture = []
    bus = boot.bus()
    bus.on("message", watch)
    module = skill_id.replace(".", "_")
    _watching.add(module)
    try:
        loader = SkillLoader(bus, folder, skill_id)
        ok = bool(loader.load())
    except Exception as e:
        import traceback
        ok, loader = False, None
        problems.append(f"{type(e).__name__}: {e}")
        log(traceback.format_exc())
    finally:
        bus.remove("message", watch)
    if loader is not None:
        _loaders[skill_id] = loader
    errors, _capture = _capture, None
    if not ok and not problems:
        # the first error the load logged says it best ("Failed to load skill:
        # ... (name 'x' is not defined)"); the traceback is in the log
        problems.append(errors[0] if errors else
                        "the skill did not load - see the Emkay log for the traceback")
    trained = None
    if ok:
        # padatious learns the new sentences (as after an install); until it
        # has, they would go to other skills, so wait for it (a few seconds)
        done = asyncio.Event()
        on_trained = lambda _m: done.set()
        bus.on("mycroft.skills.trained", on_trained)
        t1 = time.time()
        bus.emit(Message("mycroft.skills.train", {"lang": None}))
        try:
            await asyncio.wait_for(done.wait(), 90)
            trained = round(time.time() - t1, 2)
        except asyncio.TimeoutError:
            log("padatious did not say it finished learning within 90 s")
        finally:
            bus.remove("mycroft.skills.trained", on_trained)
        bus.emit(Message("mycroft.skill.loaded", {"skill_id": skill_id}))
    return json.dumps({"ok": ok, "skill_id": skill_id, "trained": trained,
                       "seconds": round(time.time() - t0, 2),
                       "intents": sorted({i for i in seen if i}),
                       "problems": problems, "log": lines})


#: "package.module:Class", as in an opm.phal entry point
ENTRY = re.compile(r"^[A-Za-z_][A-Za-z0-9_.]*:[A-Za-z_][A-Za-z0-9_]*$")

#: what every PHALPlugin listens to; the rest is what this one added
_PHAL_OWN = None


async def load_plugin(plugin_id: str, entry: str, files_json: str,
                      requirements_json: str = "[]") -> str:
    """(Re)start a PHAL plugin from its files; one load of an id at a time, as load()."""
    async with _lock(plugin_id):
        return await _load_plugin(plugin_id, entry, files_json, requirements_json)


async def _load_plugin(plugin_id: str, entry: str, files_json: str,
                       requirements_json: str = "[]") -> str:
    """(Re)start a PHAL plugin from its files.

    A skill is loaded by OVOS' SkillLoader; a plugin has no such loader - the
    PHAL service finds plugins by their installed entry points when it
    starts, and Emkay runs no PHAL service (the browser is its one device,
    ovos-phal-plugin-browser). So this does what the PHAL service does for
    one plugin: import the class the opm.phal entry point names, ask its
    validator whether it fits this device, and make it with the bus and its
    part of the configuration (PHAL.<plugin id>). The running copy is shut
    down first (shutdown() takes its bus handlers off again).

    Args:
        plugin_id: the entry point's name ("ovos-phal-plugin-hello").
        entry: what it points at ("ovos_phal_plugin_hello:HelloPlugin").
        files_json: {"relative/path": "<base64>", ...} - the package folder
            of the entry's top module.
        requirements_json: its dependencies.

    Returns JSON: {ok, skill_id (the plugin id), kind: "plugin", seconds,
    listens (the bus messages it handles), problems, log}.
    """
    import base64
    import importlib
    import sys
    from ovos_config import Configuration
    from ovos_plugin_manager.templates.phal import PHALPlugin
    from . import boot

    t0 = time.time()
    lines = []
    log = lines.append

    def answer(ok, problems, listens=()):
        return json.dumps({"ok": ok, "skill_id": plugin_id, "kind": "plugin",
                           "seconds": round(time.time() - t0, 2),
                           "listens": sorted(listens), "problems": problems, "log": lines})

    if not SKILL_ID.match(plugin_id or ""):
        return answer(False, [f"not a plugin id: {plugin_id!r}"])
    if not ENTRY.match(entry or ""):
        return answer(False, [f"not an entry point: {entry!r} (want package.module:Class)"])
    module_name, class_name = entry.split(":")
    top = module_name.split(".")[0]
    files = json.loads(files_json)
    if "__init__.py" not in {_safe_path(p).replace(os.sep, "/") for p in files}:
        return answer(False, [f"no __init__.py in the {top} folder"])

    problems = _install(json.loads(requirements_json or "[]"), log)
    unload(plugin_id, quiet=True)

    plugins_root = os.path.join(DEV_ROOT, "_plugins")
    base = os.path.join(plugins_root, plugin_id)
    shutil.rmtree(base, ignore_errors=True)
    for rel, b64 in files.items():
        path = os.path.join(base, top, _safe_path(rel))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(base64.b64decode(b64))
    log(f"{len(files)} files written")

    # this plugin's folder first on the path, and its old modules forgotten
    sys.path[:] = [p for p in sys.path if not p.startswith(plugins_root)]
    sys.path.insert(0, base)
    for name in [m for m in sys.modules if m == top or m.startswith(top + ".")]:
        sys.modules.pop(name, None)
    importlib.invalidate_caches()

    global _capture, _PHAL_OWN
    _capture = []
    _watching.add(top)
    instance = None
    topics = set()
    try:
        cls = getattr(importlib.import_module(module_name), class_name)
        if not (isinstance(cls, type) and issubclass(cls, PHALPlugin)):
            problems.append(f"{entry} is not a PHALPlugin")
        else:
            config = Configuration().get("PHAL", {}).get(plugin_id, {})
            validator = getattr(cls, "validator", None)
            if validator is not None and not validator.validate(config):
                problems.append(f"{class_name}.validator says it does not fit this device")
            else:
                bus = boot.bus()
                # what it listens to: PHALPlugin's own _on, or bus.on directly
                had = "on" in vars(bus)
                plain_on = bus.on

                def recording_on(topic, handler, *args, **kwargs):
                    topics.add(topic)
                    return plain_on(topic, handler, *args, **kwargs)
                bus.on = recording_on
                try:
                    instance = cls(bus=bus, name=plugin_id, config=config)
                finally:
                    if had:
                        bus.on = plain_on
                    else:
                        del bus.on
    except Exception as e:
        import traceback
        problems.append(f"{type(e).__name__}: {e}")
        log(traceback.format_exc())
    errors, _capture = _capture, None
    if instance is None:
        if not problems:
            problems.append(errors[0] if errors else "the plugin did not start - see the Emkay log")
        return answer(False, problems)
    _plugins[plugin_id] = instance
    if _PHAL_OWN is None:
        _PHAL_OWN = _phal_own_topics()
    listens = topics - _PHAL_OWN
    log(f"{plugin_id} runs; it handles: {', '.join(sorted(listens)) or '-'}")
    return answer(True, problems, listens)


def _phal_own_topics() -> set:
    """The bus messages a bare PHALPlugin listens to (enclosure, audio events)."""
    from ovos_plugin_manager.templates.phal import PHALPlugin
    from ovos_utils.fakebus import FakeBus

    class _Bare(PHALPlugin):
        def start(self):   # no thread for a look at what it registers
            pass
    bare = _Bare(bus=FakeBus(), name="emkay-dev-bare", config={})
    return {topic for topic, _ in bare._registered_handlers}

def unload(skill_id: str, quiet: bool = False, restore: bool = False) -> str:
    """Stop the dev copy of a skill or plugin; with restore, load the installed skill again."""
    plugin = _plugins.pop(skill_id, None)
    if plugin is not None:
        try:
            plugin.shutdown()
        except Exception:
            logging.getLogger("emkay.dev").exception("shutting down %s", skill_id)
    loader = _loaders.pop(skill_id, None)
    if loader is not None:
        try:
            loader._unload()
        except Exception:
            logging.getLogger("emkay.dev").exception("unloading %s", skill_id)
    if restore and _replaced.pop(skill_id, None):
        manager = _manager()
        if manager is not None:
            manager._load_new_skills()
    return "" if quiet else json.dumps({"ok": True, "skill_id": skill_id})


def loaded() -> str:
    """The skills and plugins running from dev files."""
    return json.dumps(sorted(set(_loaders) | set(_plugins)))


def language() -> str:
    """The language Emkay speaks now (what its sentences are tested in)."""
    from ovos_config import Configuration
    return Configuration().get("lang", "en-US")


def speak(text: str, listen: bool = False, tag: str = "") -> str:
    """Emkay says something of its own, in its own voice – Emkay Blocks
    explaining the blocks as it puts them down (emkay-voice/blocks#12).
    The page hears when it's done from the bus (recognizer_loop:audio_output_end).
    listen: and then it listens for an answer, as after a skill's question.
    tag: comes back in the context of its audio_output_start/_end, so the page
    knows which of the sentences it sent is playing – and can send the next
    while this one plays, so Emkay makes it meanwhile (blocks#12)."""
    from . import boot
    from .browser import hand_over
    hand_over(lambda: boot.emit("speak", {"utterance": text, "lang": language(),
                                          "expect_response": bool(listen)},
                                {"emkay_dev_tag": tag} if tag else None))
    return "ok"


def capture(on: bool) -> str:
    """While on, what is said (or typed) goes to the page as emkay.dev.heard
    instead of to the skills – Emkay Blocks' "make it by talking" (blocks#12)."""
    from . import boot
    boot.dev_capture = bool(on)
    return "ok"


def skills() -> str:
    """Every skill id Emkay runs (installed and dev), for the test judge."""
    manager = _manager()
    ids = set(getattr(manager, "plugin_skills", {}) or {}) | set(_loaders)
    return json.dumps(sorted(ids))


# --------------------------------------------------------------- testing

#: Done with a step: the utterance was handled, or nobody took it.
_STEP_ENDS = ("ovos.utterance.handled", "ovos.intent.unmatched", "complete_intent_failure")

#: ... or the skill that took it asks something back (get_response,
#: ask_yesno): who took the sentence is known, and the answer would only come
#: from the user. The question is then called off (_call_off).
_ASKS = ("mycroft.mic.listen",)
# OCP's pipeline takes a "play ..." sentence (ocp:*) and is handled at once;
# which skill plays it comes seconds later, when the search is done
_OCP_PICKS = ("ovos.common_play.play", "ovos.common_play.search.populate")
_ASKS_SUFFIX = ".get_response.waiting"


def _call_off(bus, skill_ids, sess):
    """End what a test started: a question the skill is waiting on
    (mycroft.skills.abort_question, which get_response reacts to) and the rest
    (mycroft.stop)."""
    from ovos_bus_client.message import Message
    ctx = {"session": sess.serialize()}
    for sid in skill_ids:
        bus.emit(Message("mycroft.skills.abort_question", {"skill_id": sid}, ctx))
    bus.emit(Message("mycroft.stop", {}, ctx))


async def test(row_json: str, timeout: float = 20.0) -> str:
    """Send one golden utterance and judge who took it.

    `row_json` is one row of a skill's test/end2end/golden_utterances_<lang>.jsonl
    ({"skill_id", "utterance", "lang", "intent_label"}), or {"utterance"}
    alone to just see who answers. The verdict comes from ovos-routing-judge,
    the same judge ovos-tui-client and the Emkay store's CI use, so a row
    passes or fails here exactly as it does there.

    A row in another language than Emkay speaks is skipped: padatious has
    learned the sentences of Emkay's language only.

    Returns JSON: {status: pass|fail|timeout|sent|skipped, kind, detail, spoke, seconds}.
    """
    import asyncio
    import uuid
    from ovos_bus_client.message import Message
    from ovos_bus_client.session import Session, SessionManager
    from ovos_routing_judge import Claim, judge, HIT, HANG
    from ovos_config import Configuration
    from . import boot

    row = json.loads(row_json)
    text = row.get("utterance", "")
    speaks = Configuration().get("lang", "en-US")
    lang = row.get("lang") or speaks
    if lang.split("-")[0].lower() != speaks.split("-")[0].lower():
        # padatious has learned the sentences of Emkay's own language only
        return json.dumps({"status": "skipped", "kind": "", "spoke": [], "seconds": 0,
                           "detail": f"Emkay speaks {speaks}; this sentence is {lang} "
                                     f"(change Emkay's language in Settings to test it)"})
    skill_id = row.get("skill_id")
    label = row.get("intent_label")
    expected = f"{skill_id}:{label}" if skill_id and label else None
    known = set(json.loads(skills()))

    # a session of its own, from the default one (location, pipeline, ...)
    base = SessionManager.get_default_session().serialize()
    base["session_id"] = "emkay-dev-" + uuid.uuid4().hex[:8]
    base["lang"] = lang
    # a fresh start: no skill is active or waiting for an answer, so the
    # sentence is routed the way a newcomer's first sentence is
    base["active_skills"] = []
    base["utterance_states"] = {}
    sess = Session.deserialize(base)
    sid = sess.session_id

    claim = Claim(session_id=sid)
    spoke, done, asked, ocp = [], asyncio.Event(), set(), [False]

    def watch(raw):
        msg = json.loads(raw) if isinstance(raw, str) else json.loads(raw.serialize())
        claim.observe(msg, known | ({skill_id} if skill_id else set()))
        t = msg.get("type", "")
        if t in _OCP_PICKS and ocp[0]:
            done.set()   # OCP's own messages may not carry our session
        ctx_sess = (msg.get("context") or {}).get("session") or {}
        if ctx_sess.get("session_id") != sid:
            return
        if t in ("speak", "ovos.utterance.speak"):
            spoke.append((msg.get("data") or {}).get("utterance", ""))
        if t.startswith("ocp:"):
            ocp[0] = True
        if t in _STEP_ENDS or t in _ASKS or t.endswith(_ASKS_SUFFIX):
            if t.endswith(_ASKS_SUFFIX):
                asked.add(t[:-len(_ASKS_SUFFIX)])
            if not (ocp[0] and t in _STEP_ENDS):   # OCP: wait for its pick
                done.set()

    bus = boot.bus()
    bus.on("message", watch)
    t0 = time.time()
    hung = False
    try:
        # handed over: a handler that asks something back waits for the
        # answer (JSPI), and this test must not wait with it
        from .browser import hand_over
        hand_over(lambda: boot.utterance(text, lang=lang, session=sess))
        try:
            await asyncio.wait_for(done.wait(), timeout)
        except asyncio.TimeoutError:
            hung = True
        await asyncio.sleep(0.3)   # a reply spoken right after "handled"
    finally:
        bus.remove("message", watch)
        _call_off(bus, asked | ({skill_id} if skill_id else set()), sess)

    if not skill_id:
        status = "timeout" if hung and claim.empty else "sent"
        from ovos_routing_judge.judge import describe
        return json.dumps({"status": status, "kind": "", "detail": describe(claim),
                           "spoke": spoke, "seconds": round(time.time() - t0, 2)})
    v = judge(claim, [skill_id], expected=expected, intent_type=row.get("intent_type"),
              hung=hung, known_ids=known | {skill_id}, strict_known=False)
    if v.kind == HIT:
        status, detail = "pass", expected or skill_id
    elif v.kind == HANG:
        status, detail = "timeout", v.detail or "no response"
    else:
        status = "fail"
        detail = f"expected {expected or skill_id}, got {v.detail}"
    return json.dumps({"status": status, "kind": v.kind, "detail": detail,
                       "spoke": spoke, "seconds": round(time.time() - t0, 2)})


# --- the house's home, for a dev Emkay served from an Emkay Home ------------
# Emkay Blocks served from the house (https://<house>/blocks/) runs a dev
# Emkay on the house's address. It runs on its own brain – what you make is
# tried here, not on the house – but the home is the house's: the lights,
# heat and scenes the blocks name are there. So while it runs, a dev Emkay
# from the house asks the house for the home: the questions to
# ovos-PHAL-plugin-home (ovos.home.get, find, set …) on this bus go to the
# house's /api/home/bus (the house page's login, its cookie on this address,
# or this browser's pairing) and the answer comes back on this bus as the
# plugin's would. What happens in the home comes too (house_event): the page
# follows the house's /api/home/events, so a "when the door opens" skill tried
# here hears the house's door.

#: what a skill may ask the home (ovos-PHAL-plugin-home, SPEC.md) – no settings, no pairing
HOME_ASKS = ("get", "find", "set", "scene.activate", "device.get", "room.get")
_house = {"base": None}
#: questions to the house that went to the window driving this Emkay (Emkay Code), by id
_asked = {}


def house_home(base: str, key: str = "") -> str:
    """Send the home's questions on to the house at `base` (its own address) –
    or, with base "parent", to the window that drives this Emkay: Emkay Code
    connected to a house asks it itself (emkay.dev.house.ask on this bus, which
    the window sees; its answer comes back by house_answer)."""
    from . import boot
    first = _house["base"] is None
    _house.update(base=base.rstrip("/"), key=key or "")
    if first:
        bus = boot.bus()
        for ask in HOME_ASKS:
            bus.on(f"ovos.home.{ask}", _ask_house)
    return json.dumps({"ok": True})


def _ask_house(message):
    import asyncio
    asyncio.ensure_future(_relay(message))


async def _relay(message):
    from pyodide.http import pyfetch
    from . import boot
    data = {}
    if _house["base"] == "parent":
        import asyncio
        import uuid
        from ovos_bus_client.message import Message
        ask_id = uuid.uuid4().hex
        _asked[ask_id] = asyncio.get_event_loop().create_future()
        boot.bus().emit(Message("emkay.dev.house.ask",
                                {"id": ask_id, "type": message.msg_type, "data": message.data}))
        try:
            data = await asyncio.wait_for(_asked[ask_id], timeout=12)
        except asyncio.TimeoutError:
            data = {"ok": False, "error": "house_unreachable"}
        finally:
            _asked.pop(ask_id, None)
        boot.bus().emit(message.response(data))
        return
    try:
        headers = {"Content-Type": "application/json"}
        if _house["key"]:
            headers["Authorization"] = f"Bearer {_house['key']}"
        r = await pyfetch(f"{_house['base']}/api/home/bus", method="POST", headers=headers,
                          body=json.dumps({"type": message.msg_type, "data": message.data}))
        if r.ok:
            data = await r.json()
        else:
            data = {"ok": False, "error": "house_refused" if r.status in (401, 403) else "house_error"}
    except Exception as e:  # noqa: BLE001 - the skill gets an answer either way
        data = {"ok": False, "error": "house_unreachable"}
        logging.getLogger("emkay").warning("the house's home: %s", e)
    boot.bus().emit(message.response(data))


def house_answer(ask_id: str, data_json: str) -> str:
    """The house's answer to a question that went to the window (Emkay Code)."""
    fut = _asked.get(ask_id)
    if fut is None or fut.done():
        return "false"
    try:
        data = json.loads(data_json or "{}")
    except ValueError:
        data = {"ok": False, "error": "house_error"}
    fut.set_result(data if isinstance(data, dict) else {})
    return "true"


#: what happens in the home, as the house tells it (/api/home/events)
HOME_EVENTS = ("ovos.home.event", "ovos.home.changed")


def house_event(msg_type: str, data_json: str) -> str:
    """Something that happened in the house's home: on this bus, as the plugin says it."""
    from ovos_bus_client.message import Message
    from . import boot
    if msg_type not in HOME_EVENTS:
        return "false"
    boot.bus().emit(Message(msg_type, json.loads(data_json or "{}")))
    return "true"
