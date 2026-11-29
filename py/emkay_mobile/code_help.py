"""Emkay Dev: what the editor asks about a skill's Python (emkay-voice/code#10).

In vscode.dev there is no Python environment, so "go to definition" on
`from ovos_workshop.skills import OVOSSkill` has nothing to look in. This
Emkay has one - ovos-workshop and the rest, in exactly the versions the skill
runs with - so Emkay Code asks here, through web/dev.js's "code" order, and
Jedi answers: completions, what a name is (hover), where it is defined,
and a function's parameters while you type its call.

Only in a dev Emkay, and Jedi (with parso, both pure Python, ~1.5 MB) is
only fetched the first time it is asked (worker.js loads the package; it is
served with the site as a lazy package, tools/build_site.py).

A request is {op, source, path, line, column}: the file's text as the editor
has it (saved or not), its path in the skill's package ("__init__.py"),
line counted from 1 and column from 0, as Jedi counts. The skill's other
files are the ones last loaded (dev.load), so `from . import my_blocks` is
found too. "source" {path} gives a file Jedi pointed at, to show read-only.
"""
import json
import os

from .dev import DEV_ROOT

MAX_COMPLETIONS = 200
MAX_DOC = 4000


def _script(req):
    import jedi
    skill = req.get("skillId") or ""
    folder = os.path.join(DEV_ROOT, skill) if skill and os.path.isdir(os.path.join(DEV_ROOT, skill)) else "/tmp/emkay-code"
    os.makedirs(folder, exist_ok=True)
    rel = os.path.normpath(req.get("path") or "__init__.py")
    if rel.startswith("..") or os.path.isabs(rel):
        rel = "__init__.py"
    path = os.path.join(folder, rel)
    project = jedi.Project(os.path.dirname(folder), added_sys_path=[folder])
    return jedi.Script(code=req.get("source") or "", path=path, project=project)


def _where(name):
    """Where a name is defined, for the editor: {path, line, column} or None."""
    path = name.module_path
    if path is None or name.line is None:
        return None
    return {"path": str(path), "line": name.line, "column": name.column or 0,
            "module": name.module_name or ""}


def _doc(name):
    try:
        text = name.docstring()
    except Exception:
        text = ""
    return text[:MAX_DOC] + ("…" if len(text) > MAX_DOC else "")


def complete(req):
    script = _script(req)
    out = []
    for c in script.complete(req["line"], req["column"])[:MAX_COMPLETIONS]:
        out.append({"name": c.name, "complete": c.complete, "type": c.type,
                    "module": c.module_name or ""})
    return out


def hover(req):
    script = _script(req)
    names = script.help(req["line"], req["column"]) or script.infer(req["line"], req["column"])
    out = []
    for n in names[:3]:
        out.append({"name": n.name, "type": n.type, "full_name": n.full_name or n.name,
                    "doc": _doc(n)})
    return out


def definition(req):
    script = _script(req)
    names = script.goto(req["line"], req["column"], follow_imports=True, follow_builtin_imports=True)
    return [w for w in (_where(n) for n in names) if w]


def signature(req):
    script = _script(req)
    out = []
    for s in script.get_signatures(req["line"], req["column"])[:3]:
        out.append({"name": s.name, "params": [p.to_string() for p in s.params],
                    "index": s.index, "doc": _doc(s)})
    return out


def source(req):
    """The text of a file Jedi pointed at - Python files only, nothing else."""
    path = os.path.realpath(req.get("path") or "")
    if not path.endswith((".py", ".pyi")) or not os.path.isfile(path):
        raise ValueError(f"not a Python file: {path}")
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read()


OPS = {"complete": complete, "hover": hover, "definition": definition,
       "signature": signature, "source": source}


def ask(request_json: str) -> str:
    """One request from the editor; JSON {ok, result} or {ok: false, error}."""
    req = json.loads(request_json)
    op = OPS.get(req.get("op"))
    if op is None:
        return json.dumps({"ok": False, "error": f"no op {req.get('op')!r}"})
    try:
        return json.dumps({"ok": True, "result": op(req)})
    except Exception as e:   # a half-typed file can confuse Jedi: no answer, no crash
        return json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}"})
