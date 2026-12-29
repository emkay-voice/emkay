"""Start Emkay with a ready-made setup – a profile (emkay#325, #326).

A setup is a small JSON file that describes one Emkay: its language, the
skills it has, a few settings, who it is for, and whether it is kept or starts
from the setup every time. The page reads it (web/setup.js: ?setup=<name or
URL>, #setup=<base64>), checks it, asks when it isn't one of emkay.ai's own,
and gives it to the worker, which runs this Emkay in its own storage (a tester's
link never touches the tester's own Emkay) and hands it here as EMKAY_SETUP.

    {"id": "school-mads-12", "name": "School – Mads, 12", "lang": "da-DK",
     "base": "light", "age": 12, "learner": "Mads",
     "skills": {"only": [...], "add": [...], "remove": [...]},
     "settings": {...a piece of mycroft.conf...},
     "lock": true, "persist": "once" | "never",
     "terminal": true, "scripts": {"routing.sh": "xray \\"…\\"\\n"}}

persist "once" (testers, reviewers, a class of tablets): the setup is laid in
at the first start; from then on it is a normal Emkay that can be changed.
persist "never" (kiosk, #326): the worker starts it from the setup every time,
nothing is kept, and the page starts it over after a while with nobody there.

`age` (and `learner`) go to the teachers through ovos-teacher-core: the
learner is made with the grade for that age, so the teachers start at the
right level and don't ask who is there. An age never turns on anything a
parent has to turn on (Body Teacher, the parent's own switch).
"""
import json
import re
import os
import secrets
import sys

#: Emkay's own skills: kept whatever skills.only says – Emkay is still Emkay
#: (the face, "I don't understand", volume, Guardian, the store, the screen)
CORE_SKILLS = ("ovos-skill-homescreen", "ovos-skill-fallback-unknown", "ovos-skill-volume",
               "ovos-skill-naptime", "ovos-skill-date-time", "ovos-skill-about-emkay",
               "ovos-skill-guardian", "ovos-skill-store", "ovos-skill-kiosk", "ovos-skill-stop")

#: where the terminal finds a profile's scripts (emkay-voice/terminal#63)
SCRIPTS = os.path.expanduser("~/scripts")


def current() -> dict:
    """The setup this Emkay was started with ({} when none)."""
    try:
        return json.loads(os.environ.get("EMKAY_SETUP") or "{}") or {}
    except ValueError:
        return {}


def _pkg(skill_id: str) -> str:
    """The package a skill id, a package with a version or a GitHub spec is:
    ovos-skill-yatzy.emkay-voice, ovos-skill-yatzy==0.4.2 and
    github:emkay-voice/ovos-skill-yatzy@main are all ovos-skill-yatzy."""
    s = str(skill_id).strip()
    if s.startswith("github:"):
        s = s.split("/", 1)[-1].split("@")[0]
    return re.split(r"==|>=|<=|~=|!=|<|>", s)[0].split(".")[0].strip().lower()


def _pip_spec(p: str) -> str:
    """What pip installs for one of a setup's skills (#344): a GitHub spec
    becomes git+https://github.com/owner/repo[@ref]; a version stays as it is."""
    p = str(p).strip()
    if p.startswith("github:"):
        repo, _, ref = p[len("github:"):].partition("@")
        return f"git+https://github.com/{repo}" + (f"@{ref}" if ref else "")
    return p


def config_part(setup: dict) -> dict:
    """The piece of the user mycroft.conf a setup brings (merged in at the start)."""
    out = {}
    if isinstance(setup.get("settings"), dict):
        out.update(json.loads(json.dumps(setup["settings"])))
    if setup.get("lang"):
        out["lang"] = setup["lang"]
    out.setdefault("emkay", {})["setup"] = {k: setup.get(k) for k in ("id", "name", "persist", "age")
                                            if setup.get(k) is not None}
    return out


def first_time(setup: dict) -> bool:
    """Is the setup still to be laid in? Always for "never"; once for "once"."""
    if setup.get("persist") == "never":
        return True
    from .boot import read_user_config
    return (read_user_config().get("emkay") or {}).get("setup_applied") != setup.get("id")


def before_settings(setup: dict):
    """At the very start (boot.start, before the language and the defaults):
    the setup's language and settings, and the profile it builds on."""
    if not setup:
        return
    if setup.get("base") in ("light", "full"):
        os.environ["EMKAY_PROFILE_FORCE"] = setup["base"]
    if first_time(setup):
        from .boot import write_user_config
        write_user_config(config_part(setup))


def before_skills(setup: dict, installed=None):
    """After the defaults, before the skills load: which skills, the learner,
    the lock, the scripts. `installed`: the skill ids there are (tests)."""
    if not setup:
        return
    _scripts(setup)          # every start: they are in ~, which isn't kept
    if not first_time(setup):
        # a profile that has grown since it was laid in (a test profile with a
        # new teacher): what it adds and isn't there yet comes in now
        missing = _missing([str(p) for p in (setup.get("skills") or {}).get("add") or []])
        if missing:
            _install(missing)
        _learner(setup)         # the profile's learner, also when it came after the first start
        return
    from .boot import read_user_config, _write_whole_user_config
    from ovos_config import Configuration
    skills = setup.get("skills") or {}
    add = [str(p) for p in skills.get("add") or []]
    if setup.get("terminal"):
        from . import terminal
        if not terminal.available():
            add.append(terminal.SPEC)   # the terminal opens beside Emkay at the start (#305)
    if add:
        _install(add)
    if installed is None:
        installed = _installed_skills()
    user = read_user_config()
    bl = list((user.get("skills") or {}).get("blacklisted_skills",
                                             Configuration().get("skills", {}).get("blacklisted_skills", [])))
    only = {_pkg(s) for s in skills.get("only") or []} | {_pkg(s) for s in skills.get("add") or []}
    off = set()
    if skills.get("only"):
        off |= {sid for sid in installed if _pkg(sid) not in only and _pkg(sid) not in CORE_SKILLS}
    off |= {sid for sid in installed if _pkg(sid) in {_pkg(s) for s in skills.get("remove") or []}}
    bl += sorted(s for s in off if s not in bl)
    user.setdefault("skills", {})["blacklisted_skills"] = bl
    if setup.get("lock") or setup.get("persist") == "never":
        # locked with a code nobody knows: the settings stay as the setup made
        # them (the owner starts this Emkay over, or uses one without ?setup=)
        user.setdefault("webui", {}).setdefault("access_token", secrets.token_urlsafe(24))
    user.setdefault("emkay", {})["setup_applied"] = setup.get("id")
    _write_whole_user_config(user)
    Configuration.reload()
    _learner(setup)


def _missing(packages: list) -> list:
    """The packages (PyPI names, maybe with a version) not installed here."""
    from importlib import metadata
    import re as _re
    out = []
    for spec in packages:
        name = _re.split(r"[<>=!~\[ ]", spec, 1)[0]
        if "/" in name or ":" in name:     # a GitHub address: left to the first time
            continue
        try:
            metadata.version(name)
        except metadata.PackageNotFoundError:
            out.append(spec)
    return out


def _installed_skills() -> list:
    try:
        from ovos_plugin_manager.skills import find_skill_plugins
        return sorted(find_skill_plugins())
    except Exception as e:
        print(f"[emkay] setup: skills not listed: {e!r}", file=sys.stderr)
        return []


def _install(packages: list):
    """Skills the setup adds from the store, installed before the skills load
    (pip.py, the same way the store's Get does). One that can't be is told.
    A PHAL plugin among them is started with the rest (phal_extra.start)."""
    from . import phal_extra, pip
    before = phal_extra.names()
    for p in packages:
        try:
            pip.run(["install", "--pre", _pip_spec(p)])   # Emkay runs OVOS' alpha channel, as the store's Get does
        except Exception as e:
            print(f"[emkay] setup: {p} not installed: {str(e).splitlines()[-1:]}", file=sys.stderr)
    phal_extra.came_with(before)


def _learner(setup: dict):
    """The learner for the teachers (ovos-teacher-core's progress file): the
    name and the grade for the age, so the teachers start at the right level."""
    age = setup.get("age")
    if not isinstance(age, int):
        return
    try:
        from ovos_teacher_core.grades import grade_for_age
        from ovos_teacher_core.progress import Progress
    except ImportError:
        return
    try:
        prog = Progress()
        name = str(setup.get("learner") or "")
        if name:
            ln = prog.switch(name) or prog.add(name, grade_for_age(age))
            prog.set_grade(ln, grade_for_age(age))
            prog.save()
    except Exception as e:
        print(f"[emkay] setup: learner not made: {e!r}", file=sys.stderr)


def _scripts(setup: dict):
    """A profile's scripts in ~/scripts, with .profile.json beside them – the
    terminal names them in its welcome and never runs them by itself."""
    scripts = setup.get("scripts") or {}
    if not isinstance(scripts, dict) or not scripts:
        return
    os.makedirs(SCRIPTS, exist_ok=True)
    for name, text in scripts.items():
        base = os.path.basename(str(name))
        if not base.endswith(".sh") or base.startswith("."):
            continue
        with open(os.path.join(SCRIPTS, base), "w") as f:
            f.write(str(text))
    with open(os.path.join(SCRIPTS, ".profile.json"), "w") as f:
        json.dump({"name": setup.get("name") or setup.get("id"), "trusted": bool(setup.get("_trusted")),
                   "source": setup.get("_source") or ""}, f)


def apply_here(setup: dict) -> dict:
    """Lay a setup into this Emkay now – a new Emkay that joined My Emkay "like
    the kitchen" (#333). Not in its own storage: this is the Emkay. Its
    language, settings, Light or full, skills and learner; the page starts
    again afterwards so they take effect. {"ok", "name"}."""
    from . import profile
    s = dict(setup or {})
    s["persist"] = "once"
    s["id"] = s.get("id") or "my-emkay"
    for k in ("_trusted", "_source", "scripts", "terminal"):
        s.pop(k, None)
    from .boot import write_user_config
    write_user_config(config_part(s))
    if s.get("base") in (profile.LIGHT, profile.FULL):
        profile.apply(s["base"])
    before_skills(s)
    return {"ok": True, "name": s.get("name") or s["id"]}


def share(include_skills=True) -> dict:
    """This Emkay as a setup ("Share my setup"): its language, its profile and
    its skills – never a code, a key or anything said. persist "once"."""
    from .boot import read_user_config
    from ovos_config import Configuration
    from . import profile
    cfg = Configuration()
    out = {"id": "shared", "name": "", "lang": cfg.get("lang", "en-US"),
           "base": profile.current() or "full", "persist": "once"}
    if include_skills:
        bl = set(cfg.get("skills", {}).get("blacklisted_skills", []))
        out["skills"] = {"remove": sorted({_pkg(s) for s in bl if _pkg(s) in
                                           {_pkg(i) for i in _installed_skills()}})}
        try:
            from . import pip
            here = os.listdir(pip.USER_SITE) if os.path.isdir(pip.USER_SITE) else []
            added = sorted({d.split("-")[0].replace("_", "-") for d in here
                            if d.endswith(".dist-info") and d.startswith("ovos_skill")})
            if added:
                out["skills"]["add"] = added
        except Exception:
            pass
    return out
