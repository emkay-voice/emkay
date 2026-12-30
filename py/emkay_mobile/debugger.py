"""Emkay Dev: stop in a skill's code while it runs (emkay-voice/code#13).

Emkay Code's debugger ("Debug the skill in Emkay") sets breakpoints in the
skill's files; when Emkay reaches one, the skill stops there and the editor
shows where, the variables and the call stack, and steps on from there.

Python in the browser has one thread, so stopping it would stop everything –
also the messages that say "go on". With JSPI (Chrome and Edge, newer
Firefox and Safari) a call stack can be suspended while the worker goes on
receiving messages, the way get_response waits for an answer (browser.py):
a paused skill waits like that until the editor says continue or step.
Without JSPI, or where the call stack can't wait (a skill's __init__ while
it loads), a breakpoint is noted and passed instead of stopping.

The skill's own files are followed, and a package's file once it has a
breakpoint (to look for a bug in OVOS itself), with sys.monitoring (PEP 669):
every other function is seen once and then left alone, so OVOS runs at its
usual speed. Only in a dev Emkay, and only while Emkay Code debugs.

Paths: the editor names a file by its place in the skill ("__init__.py");
the dev copy lives in dev.DEV_ROOT/<skill id>/. Frames name their files as
Python has them; the editor maps them back. A package's file is named by its
whole path (/lib/python3…/site-packages/…).
"""
import json
import os
import sys
import time

from . import browser, dev

MON = sys.monitoring
TOOL = MON.DEBUGGER_ID
MAX_ITEMS = 300
MAX_REPR = 300


class _State:
    def __init__(self):
        self.on = False
        self.skill = ""
        self.root = ""
        self.breakpoints = {}       # abs path -> set of lines
        self.mode = "run"           # run | over | into | out
        self.depth = 0              # stack depth where a step started
        self.step_frame = None
        self.paused = None          # the frame we stopped in
        self.go = False             # set by continue/step: the paused stack goes on
        self.refs = {}              # variablesReference -> object
        self.frames = {}            # frameId -> frame (while paused)
        self.watched = set()        # code objects with LINE events on
        self.passed = 0             # breakpoints passed because the stack couldn't wait


S = _State()


def _post(event, **body):
    if dev._post is not None:
        dev._post("devdebug", json.dumps({"event": event, **body}))


def _mine(code) -> bool:
    return bool(S.root) and code.co_filename.startswith(S.root)


def _followed(code) -> bool:
    """The skill's code, or a package's file with a breakpoint in it."""
    return _mine(code) or code.co_filename in S.breakpoints


def _depth(frame) -> int:
    n = 0
    while frame is not None:
        n += 1
        frame = frame.f_back
    return n


# --------------------------------------------------------------- watching

def _on_start(code, offset):
    """A function starts: watch its lines if it is followed, else never look again."""
    if not _followed(code):
        return MON.DISABLE
    if code not in S.watched:
        S.watched.add(code)
        MON.set_local_events(TOOL, code, MON.events.LINE | MON.events.PY_RETURN)
    return None


def _on_return(code, offset, retval):
    """A followed function returns: a step that leaves the followed code ends there –
    otherwise the next sentence would stop in the skill as if still stepping."""
    if S.mode == "run" or S.paused is not None:
        return None
    frame = sys._getframe(1)
    caller = frame.f_back
    if _depth(frame) <= S.depth and (caller is None or not _followed(caller.f_code)):
        S.mode = "run"
    return None


def _on_line(code, line):
    if not S.on or S.paused is not None:
        return None
    frame = sys._getframe(1)
    hit = line in S.breakpoints.get(code.co_filename, ())
    if S.mode == "into":
        stop = True
    elif S.mode == "over":
        stop = _depth(frame) <= S.depth
    elif S.mode == "out":
        stop = _depth(frame) < S.depth
    else:
        stop = False
    if hit or stop:
        _pause(frame, "breakpoint" if hit and S.mode == "run" else "step")
    return None


def _pause(frame, reason):
    if not browser.can_wait():
        S.passed += 1
        _post("passed", path=frame.f_code.co_filename, line=frame.f_lineno,
              why="This call can't wait here (no JSPI, or the skill is loading).")
        return
    S.paused, S.go = frame, False
    S.refs.clear()
    S.frames.clear()
    _post("stopped", reason=reason, path=frame.f_code.co_filename, line=frame.f_lineno)
    t0 = time.monotonic()
    try:
        browser._wait_until(lambda: S.go or not S.on)
    finally:
        browser.PAUSED += time.monotonic() - t0   # not "slow on the event loop": it was stopped on purpose
        S.paused = None
        S.refs.clear()
        S.frames.clear()
    _post("continued")


# --------------------------------------------------------------- the editor's orders

def start(req):
    skill = req.get("skillId") or ""
    root = os.path.join(dev.DEV_ROOT, skill) + os.sep
    if not skill or not os.path.isdir(root):
        raise ValueError("Run the skill in Emkay first – then it can be debugged.")
    if not S.on:
        try:
            MON.use_tool_id(TOOL, "emkay")
        except ValueError:
            pass   # ours already (a second start)
        MON.register_callback(TOOL, MON.events.PY_START, _on_start)
        MON.register_callback(TOOL, MON.events.LINE, _on_line)
        MON.register_callback(TOOL, MON.events.PY_RETURN, _on_return)
        MON.set_events(TOOL, MON.events.PY_START)
        MON.restart_events()   # functions left alone by an earlier session: look again
    S.on, S.skill, S.root, S.mode = True, skill, root, "run"
    S.watched.clear()
    return {"ok": True, "root": root, "pausable": _pausable()}


def _pausable() -> bool:
    try:
        from pyodide.ffi import can_run_sync   # noqa: F401
    except ImportError:
        return False
    import js
    return bool(getattr(js, "emkayJSPI", False)) and browser.REAL_WAITS


def stop(req=None):
    S.on, S.go, S.mode = False, True, "run"
    S.breakpoints.clear()
    try:
        MON.set_events(TOOL, 0)
        for code in S.watched:
            MON.set_local_events(TOOL, code, 0)
        MON.register_callback(TOOL, MON.events.PY_START, None)
        MON.register_callback(TOOL, MON.events.LINE, None)
        MON.register_callback(TOOL, MON.events.PY_RETURN, None)
        MON.free_tool_id(TOOL)
    except ValueError:
        pass
    S.watched.clear()
    return {"ok": True}


def _package_file(path) -> str:
    """A Python file of an installed package, by its whole path."""
    path = os.path.normpath(path)
    roots = [os.path.normpath(p) + os.sep for p in sys.path if p and os.path.isabs(p)]
    if not path.endswith(".py") or not os.path.isfile(path) or not any(path.startswith(r) for r in roots):
        raise ValueError(f"Not a Python file of Emkay's: {path}")
    return path


def set_breakpoints(req):
    if req["path"].startswith("/"):
        path = _package_file(req["path"])
    else:
        rel = dev._safe_path(req["path"])
        path = os.path.join(S.root or os.path.join(dev.DEV_ROOT, req.get("skillId", "")), rel)
    lines = sorted({int(n) for n in req.get("lines", [])})
    known = path in S.breakpoints
    S.breakpoints[path] = set(lines)
    if not lines:
        S.breakpoints.pop(path, None)
    elif not known and S.on:
        MON.restart_events()   # its functions may have been left alone already: look again
    return {"path": path, "lines": lines}


def _resume(mode):
    if S.paused is None:
        return {"ok": False}
    S.mode, S.depth = mode, _depth(S.paused)
    S.go = True
    return {"ok": True}


def cont(req=None):
    return _resume("run")


def step_over(req=None):
    return _resume("over")


def step_into(req=None):
    return _resume("into")


def step_out(req=None):
    return _resume("out")


def stack(req=None):
    if S.paused is None:
        return []
    out, f = [], S.paused
    while f is not None and len(out) < 60:
        fid = len(S.frames) + 1
        S.frames[fid] = f
        out.append({"id": fid, "name": f.f_code.co_qualname, "path": f.f_code.co_filename,
                    "line": f.f_lineno, "mine": _mine(f.f_code)})
        f = f.f_back
    return out


def _ref(obj) -> int:
    if isinstance(obj, (str, bytes, int, float, bool, type(None))):
        return 0
    if not isinstance(obj, (dict, list, tuple, set, frozenset)) and not hasattr(obj, "__dict__"):
        return 0
    n = len(S.refs) + 1
    S.refs[n] = obj
    return n


def _short(obj) -> str:
    try:
        text = repr(obj)
    except Exception as e:   # noqa: BLE001 - a repr that fails is still something to show
        text = f"<{type(obj).__name__}: repr failed: {e}>"
    return text if len(text) <= MAX_REPR else text[:MAX_REPR] + "…"


def _var(name, obj):
    return {"name": str(name), "value": _short(obj), "type": type(obj).__name__, "ref": _ref(obj)}


def scopes(req):
    f = S.frames.get(int(req["frameId"]))
    if f is None:
        return []
    local = {k: v for k, v in f.f_locals.items()}
    glob = {k: v for k, v in f.f_globals.items()
            if not k.startswith("__") and type(v).__name__ not in ("module", "function", "type")}
    return [{"name": "Locals", "ref": _ref(local)}, {"name": "Globals", "ref": _ref(glob)}]


def variables(req):
    obj = S.refs.get(int(req["ref"]))
    if obj is None:
        return []
    if isinstance(obj, dict):
        items = list(obj.items())
    elif isinstance(obj, (list, tuple)):
        items = list(enumerate(obj))
    elif isinstance(obj, (set, frozenset)):
        items = list(enumerate(sorted(obj, key=repr)))
    else:
        items = [(k, v) for k, v in vars(obj).items() if not k.startswith("__")]
    return [_var(k, v) for k, v in items[:MAX_ITEMS]]


def evaluate(req):
    """An expression in a stopped frame – or, not stopped, with `self` the running skill
    (Emkay Code's Evaluate in the skill, also without JSPI)."""
    expr = req["expression"]
    f = S.frames.get(int(req.get("frameId") or 0))
    if f is not None:
        value = eval(expr, f.f_globals, dict(f.f_locals))
    else:
        loader = dev._loaders.get(req.get("skillId") or S.skill)
        skill = getattr(loader, "instance", None)
        if skill is None:
            raise ValueError("Run the skill in Emkay first.")
        value = eval(expr, {"self": skill})
    return _var(expr, value)


OPS = {"start": start, "stop": stop, "setBreakpoints": set_breakpoints, "continue": cont,
       "next": step_over, "stepIn": step_into, "stepOut": step_out, "stackTrace": stack,
       "scopes": scopes, "variables": variables, "evaluate": evaluate}


def ask(request_json: str) -> str:
    """One order from the editor; JSON {ok, result} or {ok: false, error}."""
    req = json.loads(request_json)
    op = OPS.get(req.get("op"))
    if op is None:
        return json.dumps({"ok": False, "error": f"no op {req.get('op')!r}"})
    try:
        return json.dumps({"ok": True, "result": op(req)})
    except Exception as e:   # noqa: BLE001 - the editor shows it
        return json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}"})
