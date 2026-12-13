"""My whole Emkay as one file – to move it to another device, or keep it (#332).

A profile (setup.py, #325) is the light kind you can share: no codes, no keys.
This is everything: the user mycroft.conf with the control panel's code and the
connections, every skill's settings and data, the teachers' learners, My
Emkay's group, the terminal's own edits – and which skills were installed here.

    pack()            -> {"format": "emkay-whole", "version": 1, "made": …,
                          "profile": {…as setup.share()…},
                          "skills": ["ovos-skill-yatzy", …],
                          "files": {".config/mycroft/mycroft.conf": "…", …}}
    lay_in(data, home) writes the files under `home` (the worker, before
                          OVOS starts) and leaves the skills to install for
                          install_pending() at the start that follows.

The page encrypts it with a passphrase before it becomes a file (web/whole.js),
and decrypts it before it comes back here: this module only sees plain JSON.
Only text files under ~/.config and ~/.local/share are taken; the downloads
(models, intent caches) and the installed packages are not – they are fetched
again. Nothing is written outside those two folders on the way back.
"""
import json
import os
import sys
import time

FORMAT = "emkay-whole"
VERSION = 1
ROOTS = (".config", ".local/share")
#: fetched or made again, never in the file: the downloads, and the intent
#: caches (padatious trains them again at the start)
SKIP = (".local/share/emkay-mobile", ".local/share/mycroft/intent_cache")
MAX_FILE = 1024 * 1024          # one file (a settings.json is a few kB)
MAX_TOTAL = 32 * 1024 * 1024    # the whole thing
PENDING = ".config/emkay/restore-skills.json"


def _home() -> str:
    return os.path.expanduser("~")


def pack(home: str = None) -> dict:
    """Everything worth keeping, as plain JSON."""
    from . import setup
    home = home or _home()
    files, total = {}, 0
    for root in ROOTS:
        base = os.path.join(home, root)
        for dirpath, dirnames, filenames in os.walk(base):
            rel_dir = os.path.relpath(dirpath, home)
            if any(rel_dir == s or rel_dir.startswith(s + "/") for s in SKIP):
                dirnames[:] = []
                continue
            dirnames[:] = [d for d in dirnames if d != "__pycache__"]
            for name in sorted(filenames):
                path = os.path.join(dirpath, name)
                rel = os.path.relpath(path, home)
                try:
                    if os.path.islink(path) or os.path.getsize(path) > MAX_FILE:
                        continue
                    with open(path, encoding="utf-8") as f:
                        text = f.read()
                except (OSError, UnicodeDecodeError):
                    continue          # not text: a model or a database, fetched or made again
                total += len(text)
                if total > MAX_TOTAL:
                    break
                files[rel] = text
    try:
        profile = setup.share()
    except Exception:
        profile = {}
    return {"format": FORMAT, "version": VERSION, "made": int(time.time()),
            "profile": profile, "skills": installed_skills(), "files": files}


def installed_skills() -> list:
    """The skills and plugins installed here (not those that came with Emkay)."""
    try:
        from . import pip
        here = os.listdir(pip.USER_SITE) if os.path.isdir(pip.USER_SITE) else []
    except Exception:
        return []
    out = set()
    for d in here:
        if d.endswith(".dist-info"):
            name = d[:-len(".dist-info")].rsplit("-", 1)[0].replace("_", "-").lower()
            # skills and plugins (and the terminal); the libraries they pulled in come again with them
            if name.startswith(("ovos-skill-", "skill-", "emkay-")) or "-plugin" in name:
                out.add(name)
    return sorted(out)


def summary(data: dict) -> dict:
    """What a file holds, for the page to show before anything is done."""
    files = data.get("files") or {}
    skills_settings = sorted({p.split("/")[3] for p in files
                              if p.startswith(".config/mycroft/skills/") and p.count("/") >= 4})
    conf = {}
    try:
        conf = json.loads(files.get(".config/mycroft/mycroft.conf") or "{}")
    except ValueError:
        pass
    return {"made": data.get("made"), "lang": (data.get("profile") or {}).get("lang") or conf.get("lang"),
            "files": len(files), "skills": data.get("skills") or [], "skill_settings": skills_settings,
            "code": bool((conf.get("webui") or {}).get("access_token")),
            "learners": any("teacher" in p and p.endswith(".json") for p in files)}


def check(data: dict):
    """Raise ValueError when `data` isn't a whole Emkay this Emkay can lay in."""
    if not isinstance(data, dict) or data.get("format") != FORMAT:
        raise ValueError("not an Emkay file")
    if int(data.get("version") or 0) > VERSION:
        raise ValueError("made by a newer Emkay")
    if not isinstance(data.get("files"), dict):
        raise ValueError("no files in it")


def _safe(rel: str) -> bool:
    parts = rel.replace("\\", "/").split("/")
    return (not rel.startswith("/") and ".." not in parts and "\x00" not in rel
            and any(rel == r or rel.startswith(r + "/") for r in ROOTS)
            and not any(rel.startswith(s) for s in SKIP))


def _clear(home: str):
    """Everything under ~/.config and ~/.local/share goes – but not what SKIP
    names (the downloads, the intent caches): they stay, so nothing is fetched
    or trained again for nothing."""
    import shutil

    def keep_under(rel):
        return any(s == rel or s.startswith(rel + "/") for s in SKIP)

    def clear(rel):
        path = os.path.join(home, rel)
        for name in os.listdir(path):
            child = f"{rel}/{name}"
            full = os.path.join(home, child)
            if any(child == s for s in SKIP):
                continue
            if os.path.isdir(full) and not os.path.islink(full):
                if keep_under(child):
                    clear(child)
                else:
                    shutil.rmtree(full)
            else:
                os.remove(full)

    for root in ROOTS:
        if os.path.isdir(os.path.join(home, root)):
            clear(root)


def lay_in(data: dict, home: str = None, replace: bool = True) -> int:
    """Write a whole Emkay's files under `home`; the number written. With
    `replace`, what is there now under ~/.config and ~/.local/share (not the
    downloads) goes first, so nothing of the old Emkay is left mixed in."""
    check(data)
    home = home or _home()
    if replace:
        _clear(home)
    n = 0
    for rel, text in data["files"].items():
        if not isinstance(text, str) or not _safe(rel):
            continue
        path = os.path.join(home, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
        n += 1
    skills = [s for s in data.get("skills") or [] if isinstance(s, str)]
    if skills:
        path = os.path.join(home, PENDING)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f:
            json.dump(skills, f)
    return n


def from_start():
    """A whole Emkay the page handed over to lay in now, at the very start of
    boot.start (EMKAY_RESTORE, web/whole.js): before anything reads the settings."""
    raw = os.environ.pop("EMKAY_RESTORE", "")
    if not raw:
        return 0
    try:
        n = lay_in(json.loads(raw), replace=True)
        print(f"[emkay] restored: {n} files laid in", file=sys.stderr)
        return n
    except Exception as e:
        print(f"[emkay] restore refused: {e!r}", file=sys.stderr)
        return -1


def install_pending():
    """The skills a restored Emkay had installed, installed again before the
    skills load (boot.start). Once: the list goes when it has been tried."""
    path = os.path.join(_home(), PENDING)
    try:
        with open(path) as f:
            skills = json.load(f)
    except (OSError, ValueError):
        return
    from . import setup
    setup._install([str(s) for s in skills])
    try:
        os.remove(path)
    except OSError:
        pass
    print(f"[emkay] restored: installed again {skills}", file=sys.stderr)
