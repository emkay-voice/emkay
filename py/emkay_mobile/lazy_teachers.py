"""The teachers are loaded when they are first needed (emkay#275).

The teachers are big (the maths teacher alone: 14 languages of texts, dozens
of engines), and most of them aren't used every day. Loading them all at start
makes every start slower and keeps them in memory, which a small device
(Emkay Light) feels. So Emkay doesn't load them at start.

ovos-teacher-core's catalogue (its docs/catalog.md) lets the teacher pipeline
know every teacher's subject and topics without the teacher being loaded. When
it needs one that hasn't announced itself, it asks::

    ovos.teacher.load  {"teacher_id": "math", "skill_id": "ovos-skill-math-teacher.emkay-voice", …}

and Emkay answers ``ovos.teacher.load.response {"status": "loading"}`` right
away. The pipeline says the first answer takes a while ("One moment – I'm
getting the teacher ready …"), Emkay loads the skill a moment later on the
page's event loop (after that is said), the teacher announces itself, and the
pipeline asks the question again – nobody has to say it twice. Only the first
time after a start.

What is put off:
  - the installed teachers that are in the catalogue in Emkay's language – a
    teacher the catalogue doesn't know could never be asked for, so it loads
    at start as before
  - not a guarded teacher (body, brain, rights): the pipeline never asks for
    those, and the Body Teacher's grown-up switch must work as before

A teacher installed while Emkay runs (the pipeline fetching one) loads at
once, as any new skill. On Emkay Light at most one put-off teacher is loaded
at a time: the one before is unloaded, and is put off again.

``emkay.lazy_teachers`` in the user mycroft.conf: on by default, always on in
Emkay Light; false loads every teacher at start as before.
"""
import sys
from typing import Callable, List, Optional, Set

LOAD = "ovos.teacher.load"


def _catalog(lang: str) -> dict:
    try:
        from ovos_teacher_core.catalog import load
    except ImportError:          # no teacher, no teacher-core: nothing to put off
        return {}
    try:
        return load(lang)
    except Exception as e:
        print(f"[emkay] the teacher catalogue could not be read: {e!r}", file=sys.stderr)
        return {}


def _later(fn: Callable, delay: float = 0.05):
    """Run fn a moment later on the page's event loop – after what is being
    said now – or at once outside the browser."""
    if sys.platform == "emscripten":
        import asyncio
        asyncio.get_event_loop().call_later(delay, fn)
    else:
        import threading
        threading.Timer(delay, fn).start()


class LazyTeachers:
    """Puts off the teachers in SkillManager, and loads one when asked."""

    def __init__(self, manager, bus, lang: str, light: bool = False,
                 later: Callable = _later, find: Optional[Callable] = None):
        self.manager, self.bus, self.lang, self.light = manager, bus, lang, light
        self.later = later
        self._find = find
        self.deferred: Set[str] = set()     # installed, not loaded yet
        self.loading: Set[str] = set()      # asked for, loading now
        self.loaded: List[str] = []         # put off at start, loaded since, oldest first

    def find(self) -> dict:
        if self._find is not None:
            return self._find()
        from ovos_core import skill_manager
        return skill_manager.find_skill_plugins()

    def choose(self) -> Set[str]:
        """The installed teachers to put off: in the catalogue in Emkay's
        language, and not guarded."""
        catalog = _catalog(self.lang)
        ids = {e.get("skill_id") for e in catalog.values() if not e.get("guarded")}
        installed = set(self.find())
        return {sid for sid in ids if sid in installed}

    def setup(self):
        """Before SkillManager loads the skills: put the teachers off (they
        are added to its blacklist while they wait), and answer the pipeline."""
        cls = type(self.manager)
        # always around SkillManager's own, so a second start doesn't stack
        # on (or keep) the first one's teachers
        plain = cls.__dict__.get("_emkay_plain_blacklist") or cls.__dict__.get("blacklist")
        if isinstance(plain, property):
            cls.blacklist = plain
        self.deferred = self.choose()
        if not self.deferred:
            return self
        lazy = self
        if isinstance(plain, property):
            cls._emkay_plain_blacklist = plain
            def blacklist(manager):
                own = list(plain.fget(manager) or [])
                return own + [s for s in lazy.deferred if s not in own]
            cls.blacklist = property(blacklist)
        self.bus.on(LOAD, self.handle_load)
        print(f"[emkay] teachers loaded when first needed: {', '.join(sorted(self.deferred))}")
        return self

    def handle_load(self, message):
        sid = message.data.get("skill_id")
        if sid not in self.deferred and sid not in self.loading:
            return              # not one of ours: loaded already, or not installed
        if message.data.get("check"):
            # only asking whether it's here ("shall the teacher explain it
            # deeper?", ovos-teacher-core 0.1.0a45): nothing is loaded yet
            self.bus.emit(message.response({"status": "installed", "teacher_id": message.data.get("teacher_id"),
                                            "skill_id": sid}))
            return
        self.bus.emit(message.response({"status": "loading", "teacher_id": message.data.get("teacher_id"),
                                        "skill_id": sid}))
        if sid in self.loading:
            return
        self.loading.add(sid)
        self.later(lambda: self.load(sid))

    def load(self, sid: str):
        """Load a put-off teacher now (on Emkay Light, unload the one before)."""
        from ovos_bus_client.message import Message
        try:
            if self.light:
                for old in list(self.loaded):
                    self.manager._unload_plugin_skill(old)
                    self.loaded.remove(old)
                    self.deferred.add(old)
            self.deferred.discard(sid)
            plugin = self.find().get(sid)
            if plugin is None:
                print(f"[emkay] {sid} is gone, nothing to load", file=sys.stderr)
                return
            if self.manager._load_plugin_skill(sid, plugin) is not None:
                self.loaded.append(sid)
                # the engines with a training step (Padatious) learn its sentences
                self.bus.emit(Message("mycroft.skills.train"))
        except Exception as e:
            print(f"[emkay] loading {sid} failed: {e!r}", file=sys.stderr)
        finally:
            self.loading.discard(sid)


def enabled(user_config: dict, light: bool) -> bool:
    """emkay.lazy_teachers: on by default, always on in Emkay Light."""
    if light:
        return True
    return (user_config.get("emkay") or {}).get("lazy_teachers", True) is not False
