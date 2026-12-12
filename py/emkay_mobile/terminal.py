"""Emkay Terminal in Emkay (#305): a shell into the Emkay that's running.

The terminal itself is emkay-voice/terminal (`emkay_terminal`): a Session
that reads keys and writes a terminal stream. It isn't one of Emkay's
defaults – *Turn on the terminal* (About Emkay, for developers) installs it
like a skill, behind the settings lock (web/terminal.js). Here is what ties
it to Emkay:

  - EmkayHost: what the terminal asks about the OVOS it runs in – the name in
    the prompt, Emkay's version and profile, and a timer for `tail -f`
    (asyncio's, which in Pyodide is the page's setTimeout: a worker has no
    threads to spare)
  - open/input/resize/close: one Session per panel; what it writes goes to
    the page as "term" messages for xterm.js
  - apply_overlay(): called by boot.start before the skills load, so edits
    made in the terminal to installed skills are laid back (the skills that
    come with the site are read-only, so the terminal keeps edited ones as a
    copy in ~/.local, first on sys.path)
"""
import asyncio
import json
import sys

from . import profile

#: what *Turn on the terminal* installs
SPEC = "git+https://github.com/emkay-voice/terminal"

_sessions = {}
_overlay = None
_post = None   # worker_main._post, given by open()


def available() -> bool:
    """Is the terminal installed?"""
    from importlib.util import find_spec
    return find_spec("emkay_terminal") is not None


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


def _host_class():
    from emkay_terminal.host import Host

    class EmkayHost(Host):
        name = "app"

        def __init__(self, lang, version):
            super().__init__(lang)
            self._version = version
            try:
                self.profile = profile.current()
            except Exception:
                self.profile = None

        def version(self):
            return self._version or super().version()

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


def open(sid: str, cols: int, rows: int, lang: str, version: str, post) -> bool:
    """A new terminal for the panel `sid`: the welcome and the first prompt."""
    global _post
    _post = post
    from emkay_terminal import Session
    from emkay_terminal.overlay import Overlay
    close(sid)

    def write(text, sid=sid):
        _post("term", json.dumps({"id": sid, "data": text}))

    host = _host_class()(lang, version)
    session = Session(write, host=host, lang=lang, cols=int(cols), rows=int(rows),
                      overlay=_overlay or Overlay())
    session.on_close = lambda sid=sid: (_sessions.pop(sid, None),
                                        _post("term", json.dumps({"id": sid, "closed": True})))
    _sessions[sid] = session
    session.start()
    return True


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
