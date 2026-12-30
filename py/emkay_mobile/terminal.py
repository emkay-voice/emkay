"""Emkay Terminal in Emkay (#305): a shell into the Emkay that's running.

The terminal itself is emkay-voice/terminal (`emkay_terminal`): a Session
that reads keys and writes a terminal stream. It isn't one of Emkay's
defaults – *Turn on the terminal* (About Emkay, for developers) installs it
like a skill, behind the settings lock (web/terminal.js). Here is what ties
it to Emkay:

  - EmkayHost: what the terminal asks about the OVOS it runs in, answered
    from Emkay's worker – the name in the prompt, Emkay's version and
    profile, the bus (boot.bus()), the logs (a ring kept from the start, see
    keep_logs), what the device is as the browser tells it (storage, memory,
    cores – for df, free, top), what runs in the worker (ps, systemctl),
    reboot (the page starts again), and a timer on asyncio (a worker has no
    threads to spare)
  - open/input/resize/close: one Session per panel; what it writes goes to
    the page as "term" messages for xterm.js
  - prepare(): called by boot.start before the skills load: the terminal's
    edits to installed skills are laid back (the skills that come with the
    site are read-only, so edited ones are kept as a copy in ~/.local, first
    on sys.path), and the log ring starts
"""
import asyncio
import collections
import json
import io
import logging
import os
import re
import sys
import threading
import time

from . import profile

#: what *Turn on the terminal* installs (0.1.0a13: also clip, open, issue/discuss,
#: python, download/upload, mount and autostart, which this Host answers; 0.1.0a21:
#: emkay export into Emkay Code's workspace; 0.1.0a25-a26: the overlay; 0.1.0a28:
#: installed programs and Textual apps, emkay#319; 0.1.0a31: /etc, /proc, mount,
#: dmesg, journalctl; 0.1.0a32-a35: shell scripts, Tab for programs,
#: uname -v, terminal#52; 0.1.0a37: Ctrl+C stops a busy command;
#: 0.1.0a38: pip shows its own lines, terminal#67; 0.1.0a39: a profile's
#: scripts in the welcome, emkay replay, emkay debug --xray, emkay#325;
#: 0.1.0a40: a skill folder that only looks writable goes to the overlay, terminal#69;
#: 0.1.0a45: a command from a package is there once pip has installed it, terminal#75)
SPEC = "emkay-terminal>=0.1.0a45"
#: when the worker's Python started (the terminal's uptime)
STARTED = time.time()

_sessions = {}
_overlay = None
_post = None   # worker_main._post, given by open()
_asks = {}     # what the page was asked (paste, upload) -> the future its answer resolves
_can_folder = False   # the browser can give a folder (showDirectoryPicker): set by open()

# -- the logs: a ring of the last lines, from the start ---------------------------------

_ring = collections.deque(maxlen=3000)
_followers = []


#: OVOS' logs where a real OVOS keeps them (emkay#319, terminal#52): one file per
#: service, written from when the terminal opens, for tail -f, journalctl and ovos-tui;
#: OVOS' own get_log_paths() says so. ~/.local is kept in IndexedDB, but this folder
#: is left out of it (worker.js): a log is not kept
LOG_DIR = os.path.expanduser("~/.local/state/mycroft")
#: a file is cut to its newest half past this size
LOG_CAP = 512 * 1024
_SERVICES = (("bus", ("bus",)), ("audio", ("audio", "tts", "speech")),
             ("voice", ("listener", "stt", "voice", "wake", "hotword", "vad")),
             ("gui", ("gui",)), ("phal", ("phal",)))
_log_files_on = False


def _service(line):
    parts = line.split(" - ", 3)
    name = (parts[1] if len(parts) > 1 else "").lower()
    for service, words in _SERVICES:
        if any(w in name for w in words):
            return service
    return "skills"


def _write_log(line):
    import os
    path = os.path.join(LOG_DIR, _service(line) + ".log")
    try:
        with io.open(path, "a", encoding="utf-8") as f:
            f.write(line + "\n")
        if os.path.getsize(path) > LOG_CAP:
            with io.open(path, encoding="utf-8", errors="replace") as f:
                kept = f.readlines()
            with io.open(path, "w", encoding="utf-8") as f:
                f.writelines(kept[len(kept) // 2:])
    except OSError:
        pass


def log_files():
    """The log ring as log files in LOG_DIR from here on, as a real OVOS has them."""
    global _log_files_on
    if _log_files_on:
        return LOG_DIR
    import os
    os.makedirs(LOG_DIR, exist_ok=True)
    for line in list(_ring):
        _write_log(line)
    _followers.append(_write_log)
    try:
        import ovos_utils.log as ovos_log
        ovos_log.get_log_paths = lambda config=None: {LOG_DIR}
    except Exception:
        pass
    _log_files_on = True
    return LOG_DIR


class _RingHandler(logging.Handler):
    def emit(self, record):
        try:
            line = f"{self.format(record)}"
        except Exception:
            return
        _ring.append(line)
        for fn in list(_followers):
            try:
                fn(line)
            except Exception:
                pass


_handler = None


def keep_logs():
    """Keep the last log lines for ologs: on the root logger and every logger
    with its own handlers (OVOS' loggers don't propagate), and on the ones
    ovos-utils makes later."""
    global _handler
    if _handler is not None:
        return
    _handler = _RingHandler()
    _handler.setFormatter(logging.Formatter("%(asctime)s - %(name)s - %(module)s:%(funcName)s:%(lineno)d - %(levelname)s - %(message)s"))
    logging.getLogger().addHandler(_handler)
    for logger in list(logging.Logger.manager.loggerDict.values()):
        if isinstance(logger, logging.Logger) and logger.handlers and not logger.propagate:
            logger.addHandler(_handler)
    try:
        from ovos_utils.log import LOG
        made = LOG.create_logger

        def create_logger(name, tostdout=False):
            logger = made(name, tostdout)
            if _handler not in logger.handlers:
                logger.addHandler(_handler)
            return logger
        LOG.create_logger = create_logger
    except Exception:
        pass


def available() -> bool:
    """Is the terminal installed?"""
    from importlib.util import find_spec
    return find_spec("emkay_terminal") is not None


def outdated() -> bool:
    """Is the installed terminal older than this Emkay needs (SPEC)? It is not
    updated with the other packages when it came from GitHub (pip install git+…)."""
    from importlib import metadata
    from packaging.requirements import Requirement
    try:
        have = metadata.version("emkay-terminal")
    except metadata.PackageNotFoundError:
        return False
    return not Requirement(SPEC).specifier.contains(have, prereleases=True)


#: the terminal's version when its modules were imported: a newer one installed
#: since is imported again when the next terminal opens
_imported = None


def _fresh():
    """After an update, the next terminal runs the new version, not the one in memory."""
    global _imported, _overlay
    import importlib
    from importlib import metadata
    try:
        have = metadata.version("emkay-terminal")
    except metadata.PackageNotFoundError:
        return
    if _imported is not None and have != _imported:
        for name in [m for m in sys.modules if m == "emkay_terminal" or m.startswith("emkay_terminal.")]:
            del sys.modules[name]
        importlib.invalidate_caches()
        _overlay = None
        print(f"[emkay] terminal {_imported} -> {have}")
    _imported = have


async def turn_on(pip) -> dict:
    """Install the terminal (worker_main._pip: ovos-core's installer over the bus)."""
    return await pip("ovos.pip.install", {"packages": [SPEC]})


def apply_overlay():
    """Lay the terminal's kept edits back over the installed skills (before they load)."""
    global _overlay
    try:
        from emkay_terminal.overlay import Overlay
    except ImportError:
        return None
    try:
        _overlay = Overlay()
        return _overlay.apply()
    except Exception as e:   # an edit must never stop Emkay from starting
        print(f"[emkay] terminal overlay not applied: {e!r}", file=sys.stderr)
        return None


#: skill id -> the folder it was loaded from with emkay skills load (reload loads from there again)
_sources = {}


async def _load_from(skill_id, folder, requirements):
    """Load a skill from a folder the way Emkay Code sends one (dev.load): its files, as base64."""
    import base64
    import os
    from . import dev
    files = {}
    for root, dirs, names in os.walk(folder):
        dirs[:] = [d for d in dirs if d not in ("__pycache__", ".git", ".emkay-git", "test", "tests")]
        for n in names:
            if n.endswith((".pyc", ".remote")):
                continue
            full = os.path.join(root, n)
            with io.open(full, "rb") as f:
                files[os.path.relpath(full, folder).replace(os.sep, "/")] = base64.b64encode(f.read()).decode()
    return json.loads(await dev.load(skill_id, json.dumps(files), json.dumps(list(requirements))))


def _host_class():
    from emkay_terminal.host import Host

    class EmkayHost(Host):
        name = "app"

        def __init__(self, lang, version, device):
            super().__init__(lang)
            self._version = version
            self._device = device or {}
            self.started = STARTED
            try:
                self.profile = profile.current()
            except Exception:
                self.profile = None

        def version(self):
            return self._version or super().version()

        # the bus in this worker; what is sent is handed over to the event loop, as the listener does
        def bus(self):
            if self._bus is None:
                try:
                    from emkay_terminal.host import Bus
                    from ovos_bus_client.message import Message
                    from . import boot
                    from .browser import hand_over

                    class WorkerBus(Bus):
                        def send(self, msg_type, data=None, context=None):
                            msg = self.Message(msg_type, data or {}, context or {"source": "terminal"})
                            hand_over(lambda: self.client.emit(msg))
                    self._bus = WorkerBus(boot.bus(), Message)
                except Exception:
                    return None
            return self._bus

        def loaded_skills(self):
            try:
                from . import boot
                return set(boot._manager.plugin_skills.keys())
            except Exception:
                return None

        # emkay skills load/reload: Emkay Dev's way, a skill from its files (dev.py)
        async def load_skill(self, folder):
            from pathlib import Path
            from . import github
            root = Path(folder)
            try:
                meta = github.describe(root)
            except Exception as e:
                return {"ok": False, "skill_id": root.name, "problems": [str(e)]}
            eps = meta["entry_points"].get("opm.skill") or meta["entry_points"].get("ovos.plugin.skill") or {}
            if not eps:
                return {"ok": False, "skill_id": meta.get("name"), "problems": ["it declares no skill entry point (opm.skill)"]}
            skill_id, value = next(iter(eps.items()))
            package = value.split(":")[0].split(".")[0]
            pkg_folder = github._package_folders(root, meta).get(package)
            if pkg_folder is None or not pkg_folder.is_dir():
                return {"ok": False, "skill_id": skill_id, "problems": [f"no folder for the package {package}"]}
            _sources[skill_id] = str(pkg_folder)
            return await _load_from(skill_id, str(pkg_folder), meta.get("requires") or [])

        async def reload_skill(self, skill_id):
            # loaded from a folder before: from it again; else the installed one, from its (edited) folder
            folder = _sources.get(skill_id) or self.skill_dirs().get(skill_id)
            if not folder:
                return {"ok": False, "skill_id": skill_id, "problems": ["not installed"]}
            return await _load_from(skill_id, folder, [])

        async def pip(self, sub, packages, say=None):
            from . import pip, worker_main
            topic = "ovos.pip.install" if sub == "install" else "ovos.pip.uninstall"
            if say is not None:            # pip's own lines in the terminal (terminal#67)
                pip.listeners.append(say)
            try:
                return await worker_main._pip(topic, {"packages": list(packages)})
            finally:
                if say in pip.listeners:
                    pip.listeners.remove(say)

        def logs(self, lines=200):
            return list(_ring)[-lines:]

        # an installed program (terminal#49) runs in this Python: no programs to start
        # here. It finds the logs where a real OVOS keeps them (emkay#319)
        def run_program(self, ctx, name, ep, args):
            log_files()
            return None

        # -- an almost real system (terminal#52) --------------------------------------

        def os_release(self):
            m = re.match(r"Emkay (\S+)(?: · build (\S+))?", self._version or "")
            version, build = (m.group(1), m.group(2)) if m else ("", None)
            full = f"{version} (build {build})" if build else version
            return {"NAME": "Emkay", "VERSION": full, "ID": "emkay", "ID_LIKE": "ovos",
                    "VERSION_ID": version, "BUILD_ID": build or "",
                    "PRETTY_NAME": f"Emkay {full} – OpenVoiceOS in your browser",
                    "HOME_URL": "https://emkay.ai", "DOCUMENTATION_URL": "https://emkay.ai/manual",
                    "BUG_REPORT_URL": "https://github.com/emkay-voice/emkay/issues"}

        def pause(self):
            """A command is busy (Session.tick): Python here has one thread, so it stops a
            moment and lets the page's messages through – the keys, Ctrl+C among them –
            where this call can wait (JSPI); they come to the session as term_input."""
            try:
                from .browser import _really_wait, can_wait
                if can_wait():
                    _really_wait(0.001)
            except Exception:
                pass
            return None

        def kernel_version(self):
            """uname -v: Emkay's build and when it was built, as a kernel's #n and date."""
            m = re.search(r"build (\S+)", self._version or "")
            if not m:
                return None
            when = ""
            try:
                from datetime import datetime
                from pyodide.http import open_url
                built = json.loads(open_url("build.json").read()).get("built") or ""
                when = " " + datetime.fromisoformat(built.replace("Z", "+00:00")).strftime("%a %b %d %H:%M:%S UTC %Y")
            except Exception:
                pass
            return f"#{m.group(1)}{when}"

        def mounts(self):
            notes = {"idbfs": "kept in the browser", "memfs": "in memory",
                     "nativefs": "a folder on your computer", "workerfs": "read-only"}
            try:
                import js
                found = json.loads(str(js.termMountList()))
            except Exception:
                return []
            home = os.path.expanduser("~")
            out = []
            for m in found:
                path, kind = m.get("path") or "/", m.get("type") or "?"
                if path.startswith("/proc") or path.startswith("/dev"):
                    continue
                note = notes.get(kind, "")
                if path == home + "/.local":
                    note += "; the logs in .local/state/mycroft are not kept"
                out.append({"source": os.path.basename(path) if kind == "nativefs" else kind.upper(),
                            "path": path, "type": kind, "options": "ro" if kind == "workerfs" else "rw",
                            "note": note})
            return out

        async def unmount(self, path):
            try:
                import js
                return bool(await js.termUnmount(path))
            except Exception:
                return False

        def boot_log(self):
            try:
                import js
                steps = json.loads(str(js.termBootLog()))
            except Exception:
                return None
            texts = _boot_texts()
            lines, last = [], None
            for st in steps:
                same = (st.get("key"), json.dumps(st.get("vars"), sort_keys=True))
                if same == last:    # the start bar moving on the same step: one line
                    continue
                last = same
                text = texts.get(st.get("key"), st.get("key") or "")
                try:
                    text = text.format(**(st.get("vars") or {}))
                except (KeyError, IndexError, ValueError):
                    pass
                lines.append(f"[{st.get('t', 0):12.6f}] {text}")
            return lines

        def log_dir(self):
            return LOG_DIR

        # its MessageBusClient(): the bus in this worker, and what it sends is handed
        # over to the event loop, as bus() does – sent from a key in a Textual app, an
        # answer handled right there would hold the app until the next key
        def bus_client(self):
            try:
                from . import boot
                from .browser import hand_over
                raw = boot.bus()
            except Exception:
                return None

            class Client:
                def __getattr__(self, name):
                    return getattr(raw, name)

                def emit(self, message):
                    hand_over(lambda: raw.emit(message))
            return Client()

        def follow_logs(self, fn):
            _followers.append(fn)
            return lambda: fn in _followers and _followers.remove(fn)

        def device(self):
            d = self._device
            memory = {}
            try:
                import pyodide_js
                memory["python"] = {"total": 4 << 30, "used": pyodide_js._module.HEAP8.length,
                                    "note": "WebAssembly (wasm32: at most 4 GB)"}
            except Exception:
                pass
            try:
                import js
                pm = js.performance.memory
                memory["page"] = {"total": int(pm.jsHeapSizeLimit), "used": int(pm.usedJSHeapSize)}
            except Exception:
                pass
            if d.get("deviceMemory"):
                memory["device"] = {"total": int(float(d["deviceMemory"]) * (1 << 30)), "used": None,
                                    "note": "as the browser tells it (rounded)"}
            storage = []
            if d.get("quota"):
                storage.append({"name": "Emkay", "total": int(d["quota"]), "used": int(d.get("usage") or 0),
                                "note": "the browser's storage for Emkay: settings, skills, models"})
            return {"platform": d.get("ua") or "Browser", "node": "app.emkay.ai",
                    "cores": int(d.get("cores") or 1), "memory": memory, "storage": storage}

        def processes(self):
            rows, n = [], 0
            for s in self.services():
                n += 1
                rows.append({"pid": n, "name": s["name"], "what": s.get("what", ""), "since": s["since"]})
            for sid in sorted(self.loaded_skills() or []):
                n += 1
                rows.append({"pid": n, "name": sid, "what": "skill", "since": STARTED})
            for t in threading.enumerate():
                n += 1
                rows.append({"pid": n, "name": t.name, "what": "thread", "since": STARTED})
            try:
                tasks = asyncio.all_tasks(asyncio.get_event_loop())
                n += 1
                rows.append({"pid": n, "name": "asyncio", "what": f"{len(tasks)} tasks", "since": STARTED})
            except Exception:
                pass
            return rows

        def services(self):
            what = "in Emkay's worker"
            return [{"name": name, "active": True, "since": STARTED, "what": what}
                    for name in ("ovos", "ovos-audio", "ovos-listener", "ovos-phal", "ovos-gui")]

        # -- what only the page can do: the clipboard, a new tab, a download, choosing files --

        sid = ""   # the panel or editor terminal this Host's session is in (open())

        def clipboard_write(self, text):
            _post("term", json.dumps({"id": self.sid, "clip": text}))
            return True

        def clipboard_read(self):
            return _ask("paste", self.sid)

        def open_url(self, url):
            _post("term", json.dumps({"id": self.sid, "open": url}))
            return True

        def download(self, name, data):
            _post("term", json.dumps({"id": self.sid, "download": name}), bytes(data))
            return True

        # Emkay Code (code#27): nano opens VS Code's editor on the file (emkay-live:<path>,
        # read and written through fs() below), and emkay export goes into the workspace.
        # Only for the editor's sessions ("code-…"); the panel keeps nano.
        def edit(self, path):
            if not str(self.sid).startswith("code-"):
                return None
            _post("term", json.dumps({"id": self.sid, "edit": path}))
            return True

        def export(self, name, data):
            if not str(self.sid).startswith("code-"):
                return None
            _post("term", json.dumps({"id": self.sid, "export": name}), bytes(data))
            return True

        async def upload(self):
            import base64
            files = await _ask("upload", self.sid) or []
            return [(f["name"], base64.b64decode(f["data"])) for f in files]

        # mount: My folder – Chrome/Edge's folder access, mounted under /mnt by the worker (worker.js)
        def mount_folder(self):
            if not _can_folder:
                return None
            return _ask("folder", self.sid)

        # autostart on/off: Emkay runs the script itself, once its skills are loaded (after_start)
        def autostart(self, on):
            return None

        def restart(self):
            # the page saves what is kept and starts again (web/terminal.js)
            _post("term", json.dumps({"reload": True}))
            return True

        def every(self, seconds, fn):
            loop = asyncio.get_event_loop()
            state = {"handle": None, "stopped": False}

            def tick():
                if state["stopped"]:
                    return
                try:
                    fn()
                finally:
                    if not state["stopped"]:
                        state["handle"] = loop.call_later(seconds, tick)

            state["handle"] = loop.call_later(seconds, tick)

            def stop():
                state["stopped"] = True
                if state["handle"]:
                    state["handle"].cancel()
            return stop

    return EmkayHost


def _ask(kind, sid=""):
    """Ask the page (web/terminal.js) or the editor (Emkay Code) whose terminal `sid`
    is – it answers with answer(); a future of its answer."""
    loop = asyncio.get_event_loop()
    fut = loop.create_future()
    aid = str(len(_asks) + 1) + "-" + str(int(time.time() * 1000))
    _asks[aid] = fut
    _post("term", json.dumps({"id": sid, "ask": kind, "aid": aid}))
    return fut


def answer(aid: str, value: str):
    """The page's answer to _ask (JSON)."""
    fut = _asks.pop(aid, None)
    if fut is not None and not fut.done():
        fut.set_result(json.loads(value) if value else None)


def after_start(post, lang: str, version: str = ""):
    """Once the skills are loaded: ~/.emkay/autostart.sh, if the terminal is installed
    and autostart is on (`autostart on`). What it writes goes to the log (ologs)."""
    global _post
    if not available():
        return
    try:
        from emkay_terminal import autostart as auto
        if not auto.is_on():
            return
    except Exception:
        return
    _post = _post or post

    def run():
        try:
            auto.run(_host_class()(lang, version, {}))
        except Exception as e:   # autostart must never stop Emkay
            print(f"[emkay] autostart: {e!r}", file=sys.stderr)
    asyncio.get_event_loop().call_later(3, run)


def open(sid: str, cols: int, rows: int, lang: str, version: str, post, device: str = "") -> bool:
    """A new terminal for the panel `sid`: the welcome and the first prompt."""
    global _post
    _post = post
    _fresh()
    from emkay_terminal import Session
    from emkay_terminal.overlay import Overlay
    close(sid)

    def write(text, sid=sid):
        _post("term", json.dumps({"id": sid, "data": text}))

    try:
        info = json.loads(device) if device else {}
    except ValueError:
        info = {}
    global _can_folder
    _can_folder = bool(info.get("folders"))
    host = _host_class()(lang, version, info)
    host.sid = sid
    session = Session(write, host=host, lang=lang, cols=int(cols), rows=int(rows),
                      overlay=_overlay or Overlay())
    session.on_close = lambda sid=sid: (_sessions.pop(sid, None),
                                        _post("term", json.dumps({"id": sid, "closed": True})))
    _sessions[sid] = session
    log_files()   # OVOS' logs where they are expected, for tail, journalctl and ovos-tui
    session.start()
    return True


_fs = None
_texts = None


def _boot_texts():
    """Emkay's start-screen texts in English (the site's texts.json), for dmesg."""
    global _texts
    if _texts is None:
        try:
            from pyodide.http import open_url
            _texts = json.loads(open_url("texts.json").read()).get("en-us") or {}
        except Exception:
            _texts = {}
    return _texts


def fs(op: str, path: str, data: str = "") -> str:
    """Emkay's files for Emkay Code's editor (its emkay-live: file system, code#27), the way
    the terminal sees them: /opt/emkay/skills/<skill> and the rest, and a write goes through
    the overlay like nano's, so it is kept and survives an update.
    op: stat, list, read (data: base64), write (data: base64), mkdir, delete, rename (data: to),
    places (where the skills, settings, data and Python are).
    JSON {ok, …} – {ok: false, error: "notfound"|"dir"|<why>}."""
    import base64
    import os
    global _fs
    from emkay_terminal.fs import FS
    from emkay_terminal.overlay import Overlay
    if _fs is None:
        _fs = FS(_host_class()("en-us", "", {}), _overlay or Overlay())
    f = _fs
    if op == "places":
        # where things are, for Emkay Code's "Emkay's files" view (code#29)
        import sysconfig
        home = os.path.expanduser("~")
        # OpenVoiceOS' own Python: the site's bundle (web/bundle-fs.js), not Pyodide's
        # site-packages, and not the copy an edit made
        copies = os.path.realpath(f.overlay.site)
        python = next((p for p in sys.path if p and os.path.isdir(os.path.join(p, "ovos_core"))
                       and os.path.realpath(p) != copies), sysconfig.get_paths().get("purelib", ""))
        places = [("skills", f.SKILLS), ("settings", os.path.join(home, ".config", "mycroft")),
                  ("data", os.path.join(home, ".local", "share", "mycroft")),
                  ("python", python), ("all", "/")]
        return json.dumps({"ok": True, "places": [[k, p] for k, p in places if p and f.exists(p)]})
    try:
        if op != "write" and op != "mkdir" and not f.exists(path):
            return json.dumps({"ok": False, "error": "notfound"})
        if op == "stat":
            st = f.stat(path)
            return json.dumps({"ok": True, "dir": f.isdir(path), "size": getattr(st, "st_size", 0) if st else 0,
                               "mtime": int((getattr(st, "st_mtime", 0) if st else 0) * 1000)})
        if op == "list":
            return json.dumps({"ok": True, "entries": [[n, f.isdir(path.rstrip("/") + "/" + n)]
                                                       for n in f.listdir(path)]})
        if op == "read":
            if f.isdir(path):
                return json.dumps({"ok": False, "error": "dir"})
            return json.dumps({"ok": True, "data": base64.b64encode(f.read_bytes(path)).decode()})
        if op == "write":
            parent = path.rstrip("/").rsplit("/", 1)[0] or "/"
            if not f.exists(parent):
                f.mkdir(parent, parents=True)
            f.write_bytes(path, base64.b64decode(data or ""))
            return json.dumps({"ok": True, "skill": _skill_of(f, path)})
        if op == "mkdir":
            f.mkdir(path, parents=True)
            return json.dumps({"ok": True})
        if op == "delete":
            f.remove(path, recursive=True)
            return json.dumps({"ok": True})
        if op == "rename":
            f.rename(path, data)
            return json.dumps({"ok": True})
    except OSError as e:
        return json.dumps({"ok": False, "error": e.strerror or str(e)})
    return json.dumps({"ok": False, "error": f"no such op: {op}"})


def _skill_of(f, path):
    """The skill a file belongs to (for Emkay Code's *Reload the skill*), or None."""
    root = f.SKILLS.rstrip("/") + "/"
    vpath = f.abs(path)
    if vpath.startswith(root):
        return vpath[len(root):].split("/")[0]
    import os
    real = os.path.realpath(f.real(vpath) or "")
    for sid, folder in f.skills().items():
        if real.startswith(os.path.realpath(folder) + os.sep):
            return sid
    return None


def input(sid: str, data: str):
    s = _sessions.get(sid)
    if s:
        s.feed(data)


def resize(sid: str, cols: int, rows: int):
    s = _sessions.get(sid)
    if s:
        s.resize(int(cols), int(rows))


def close(sid: str):
    s = _sessions.pop(sid, None)
    if s:
        s.on_close = None
        s.close()
