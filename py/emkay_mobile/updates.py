"""Keep the skills and plugins installed in Emkay up to date.

What is installed in Emkay (from the store or the control panel) lives in
pip.USER_SITE, in the browser's storage. What shipped with the site follows
the site and needs nothing. So a little while after every start, Emkay looks
up, for each package installed in Emkay, the newest release it may have -
by the same rules as installing it (OVOS' alpha channel and constraints, a
pure wheel; pip._choose) - and where there is a newer one, installs it over
the bus as the store does (ovos.pip.install; the installer has "upgrade",
defaults v18, and loads the new version). Nothing is asked: an update is
what the user would get by installing the skill again.

What Emkay leans on closely (phoonnx and onnx-asr, voice_page.offered) goes to
the version this Emkay is tested with, not past it, and what they need
follows them. A newer Emkay brings the next version.

Packages installed from GitHub are left alone (github.py updates those, to
the newest commit, when asked). "auto_update": false in the installer's
settings (skills.installer) turns it off.
"""
import importlib.metadata

#: seconds after the start: Emkay is listening and the first answers are not
#: held up by looking for updates
AFTER_START = 30.0


def user_packages() -> list:
    """(name, version) of every package installed in Emkay itself (not shipped
    with the site, not from GitHub)."""
    from packaging.utils import canonicalize_name
    from packaging.version import Version
    from . import github, pip
    newest = {}
    for dist in importlib.metadata.distributions(path=[pip.USER_SITE]):
        try:
            if (dist.read_text("INSTALLER") or "").strip() != "emkay" or github.origin(dist):
                continue
            name, version = dist.metadata["Name"], dist.version
            # an older pip.py left an upgraded package's old dist-info behind:
            # the newest copy is the one in use (the next upgrade clears the rest)
            key = canonicalize_name(name)
            if key not in newest or Version(version) > Version(newest[key][1]):
                newest[key] = (name, version)
        except Exception:
            continue
    return sorted(newest.values(), key=lambda p: p[0].lower())


def newer(name: str, have: str, constraints: dict, pre: bool) -> str | None:
    """The newer version of `name` Emkay may install, or None."""
    from packaging.requirements import Requirement
    from packaging.version import Version
    from . import pip
    try:
        version, _wheel = pip._choose(Requirement(name), constraints, pre)
        return version if Version(version) > Version(have) else None
    except Exception:          # offline, not on PyPI (any more), no pure wheel
        return None


def needs(names) -> set:
    """What these packages need, and what that needs: canonical names."""
    from packaging.requirements import Requirement
    from packaging.utils import canonicalize_name
    seen, todo = set(), list(names)
    while todo:
        try:
            requires = importlib.metadata.requires(todo.pop()) or []
        except importlib.metadata.PackageNotFoundError:
            continue
        for line in requires:
            key = canonicalize_name(Requirement(line).name)
            if key not in seen:
                seen.add(key)
                todo.append(key)
    return seen


def check(bus) -> list:
    """Install what has a newer release; [(name, installed, newer)]."""
    from ovos_bus_client.message import Message
    from ovos_config import Configuration
    from . import pip
    cfg = Configuration().get("skills", {}).get("installer", {})
    if not cfg.get("allow_pip"):
        return []
    found = []
    from . import terminal
    if terminal.outdated():    # what this Emkay needs, also from GitHub and without auto_update
        print(f"[emkay] update: {terminal.SPEC}")
        bus.emit(Message("ovos.pip.install", {"packages": [terminal.SPEC]}))
        found.append(("emkay-terminal", "", terminal.SPEC))
    if cfg.get("auto_update") is False:
        return found
    packages = user_packages()
    if not packages:
        return found
    try:
        constraints = pip._read_constraints(cfg.get("constraints"), lambda line: None)
    except Exception:
        return found           # offline: next start
    from packaging.utils import canonicalize_name
    from packaging.version import Version
    from . import voice_page
    tested = {canonicalize_name(k): v for k, v in voice_page.offered().items()}
    specs = {canonicalize_name(s.split("[")[0].split("==")[0]): s for s in voice_page.PACKAGE.values()}
    follow = needs(tested.keys() & {canonicalize_name(n) for n, _ in packages}) - tested.keys()
    for name, have in packages:
        if found and name.lower().replace("_", "-") == "emkay-terminal":
            continue           # asked for above
        key = canonicalize_name(name)
        if key in follow:
            continue
        if key in tested:      # as tested, and never back from a newer one somebody chose
            version = tested[key] if Version(tested[key]) > Version(have) else None
        else:
            version = newer(name, have, constraints, bool(cfg.get("allow_alphas")))
        if version:
            found.append((name, have, version))
            print(f"[emkay] update: {name} {have} -> {version}")
            bus.emit(Message("ovos.pip.install", {"packages": [specs.get(key, name)]}))
    return found


def schedule(bus):
    """Look for updates a while after the start."""
    import threading
    timer = threading.Timer(AFTER_START, check, (bus,))
    timer.daemon = True
    timer.start()
