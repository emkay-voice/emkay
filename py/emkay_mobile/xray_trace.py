"""X-ray depth 3, "Follow the code": record a skill's own lines while it
answers, to play them back slowly afterwards (web/xray.js).

Only when asked (emkay.xray.record, or the x-ray screen's switch): then,
for each sentence, once the pipeline has chosen a skill, its own files are
followed with sys.monitoring (PEP 669) – which function starts, each line,
the local variables, what it returns – and nothing else. OVOS' own code is
seen once per function and left alone, so Emkay answers at its usual speed;
the playback is as slow as the one learning wants. It has its own tool id,
apart from Emkay Code's debugger (debugger.py), so the two don't meet.

A recording (trace()):

  {"id": utterance_id, "skill": skill_id, "root": the skill's folder,
   "steps": [{"ev": "call" | "line" | "return", "file": "__init__.py", "line": 42,
              "fn": "TimeSkill.handle_query_time", "depth": 1,
              "vars": {"location": "'Copenhagen'"}, "value": "…"  (return)}],
   "files": {"__init__.py": {"start": 1, "lines": [...]}}, "more": 0}
"""
import inspect
import json
import os
import sys
import time

#: steps kept per sentence at most (a loop in a skill must not fill memory)
MAX_STEPS = 500
#: variables per step, and how long a value may be
MAX_VARS = 8
MAX_REPR = 80
#: lines of one file sent with a recording at most
MAX_FILE_LINES = 2000
#: recordings kept (with the x-ray's last ten sentences)
KEEP = 10

TOOL = 4   # sys.monitoring tool id: 0 is the debugger's (debugger.py), 1–2 coverage/profilers


class _Rec:
    def __init__(self):
        self.on = False           # asked to record (emkay.xray.record)
        self.cur = None           # the recording going on
        self.root = ""            # the skill's folder, while recording
        self.base = 0             # stack depth where the skill was entered
        self.watched = set()      # code objects with LINE events on
        self.done = []            # finished recordings, newest last


R = _Rec()
MON = getattr(sys, "monitoring", None)


def available() -> bool:
    return MON is not None


def _depth(frame) -> int:
    n = 0
    while frame is not None:
        n += 1
        frame = frame.f_back
    return n


def _mine(code) -> bool:
    return bool(R.root) and code.co_filename.startswith(R.root)


def _short(value) -> str:
    try:
        text = repr(value)
    except Exception as e:   # noqa: BLE001 - a repr that fails is still something to show
        text = f"<{type(value).__name__}>"
    return text if len(text) <= MAX_REPR else text[:MAX_REPR] + "…"


def _vars(frame) -> dict:
    """The frame's own simple variables: not self, modules, functions or classes."""
    out = {}
    for name, value in frame.f_locals.items():
        if name == "self" or name.startswith("_") or inspect.ismodule(value) or inspect.isroutine(value) \
                or inspect.isclass(value):
            continue
        out[name] = _short(value)
        if len(out) >= MAX_VARS:
            break
    return out


def _add(ev, frame, **extra):
    rec = R.cur
    if rec is None:
        return
    if len(rec["steps"]) >= MAX_STEPS:
        rec["more"] += 1
        return
    code = frame.f_code
    rec["steps"].append({"ev": ev, "file": os.path.relpath(code.co_filename, R.root),
                         "line": frame.f_lineno, "fn": code.co_qualname,
                         "depth": max(1, _depth(frame) - R.base), "vars": _vars(frame),
                         "t": round((time.monotonic() - rec["_t0"]) * 1000), **extra})
    rec["_files"].add(code.co_filename)


# ---------------------------------------------------------------- sys.monitoring

def _on_start(code, offset):
    if not _mine(code):
        return MON.DISABLE   # OVOS' own code: never looked at again (until the next recording)
    if code not in R.watched:
        R.watched.add(code)
        MON.set_local_events(TOOL, code, MON.events.LINE | MON.events.PY_RETURN)
    frame = sys._getframe(1)
    if R.base == 0:
        R.base = _depth(frame) - 1
    _add("call", frame)
    return None


def _on_line(code, line):
    if R.cur is not None:
        _add("line", sys._getframe(1))
    return None


def _on_return(code, offset, retval):
    if R.cur is not None:
        _add("return", sys._getframe(1), value=_short(retval))
    return None


def _listen(on: bool):
    if MON is None:
        return
    if on:
        try:
            MON.use_tool_id(TOOL, "emkay-xray")
        except ValueError:
            pass   # ours already
        MON.register_callback(TOOL, MON.events.PY_START, _on_start)
        MON.register_callback(TOOL, MON.events.LINE, _on_line)
        MON.register_callback(TOOL, MON.events.PY_RETURN, _on_return)
        MON.set_events(TOOL, MON.events.PY_START)
        MON.restart_events()   # the functions left alone last time: look again (another skill now)
        return
    try:
        MON.set_events(TOOL, 0)
        for code in R.watched:
            MON.set_local_events(TOOL, code, 0)
        for ev in (MON.events.PY_START, MON.events.LINE, MON.events.PY_RETURN):
            MON.register_callback(TOOL, ev, None)
        MON.free_tool_id(TOOL)
    except ValueError:
        pass
    R.watched.clear()


# ---------------------------------------------------------------- recording

def record(on: bool):
    """Record the sentences from now on (or stop)."""
    R.on = bool(on) and available()
    if not R.on and R.cur is not None:
        finish(R.cur["id"])
    return R.on


def begin(turn_id: str, skill_id: str, skill) -> bool:
    """The pipeline chose `skill`: follow its own files until finish()."""
    if not R.on or skill is None:
        return False
    if R.cur is not None:
        finish(R.cur["id"])
    try:
        root = os.path.dirname(inspect.getfile(type(skill))) + os.sep
    except TypeError:
        return False
    R.root, R.base = root, 0
    R.cur = {"id": turn_id, "skill": skill_id, "root": root, "steps": [], "more": 0,
             "_files": set(), "_t0": time.monotonic()}
    _listen(True)
    return True


def finish(turn_id: str):
    """The sentence is done: stop following, keep the recording."""
    rec = R.cur
    if rec is None or (turn_id and rec["id"] != turn_id):
        return None
    _listen(False)
    R.cur, R.root = None, ""
    files = {}
    for path in sorted(rec.pop("_files")):
        try:
            with open(path, encoding="utf-8") as f:
                lines = f.read().splitlines()[:MAX_FILE_LINES]
        except OSError:
            lines = []
        files[os.path.relpath(path, rec["root"])] = {"start": 1, "lines": lines}
    rec.pop("_t0", None)
    rec["files"] = files
    R.done = [r for r in R.done if r["id"] != rec["id"]][-(KEEP - 1):] + [rec]
    return rec


def trace(turn_id: str):
    """A finished recording by sentence (the newest without one), or None."""
    if not turn_id:
        return R.done[-1] if R.done else None
    return next((r for r in R.done if r["id"] == turn_id), None)


def recorded() -> list:
    """The sentences that have a recording."""
    return [r["id"] for r in R.done]


def as_json(turn_id: str) -> str:
    rec = trace(turn_id)
    return json.dumps(rec if rec is not None else {"error": "none"})
