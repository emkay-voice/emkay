"""The privacy chip's page in the control panel (emkay_privacy), between the
page and OVOS.

Where Emkay hears, speaks and thinks is the page's to know (web/privacy.js):
it tells this side after every change (``privacy_page``), in the words it
shows, and the panel is answered from that. "Local only" goes on the bus as
``ovos.local_only``, as "go offline" by voice does; Emkay Light is set here
and the page starts again. What was sent out is read from the network log
on the device (web/netlog.js): the address, the size and who asked – never
what was asked.
"""
import base64
import json
import time
from pathlib import Path

from emkay_privacy import PREFIX

LOG = Path.home() / ".local" / "state" / "emkay" / "network.jsonl"
#: the kinds the page has words for (ep.kind.<kind>); any other is named by its service
KINDS = {"self", "models", "weather", "wikipedia", "maps", "stt", "store", "translate", "github", "tts",
         "pyodide", "packages", "radio"}

#: as the page says it; before it has, the default: everything on the device
_state = {"hear": "", "voice": "", "think": "", "room": False, "local_only": False}
_post = None


def state() -> dict:
    from . import profile
    return {**_state, "light": (profile.current() or profile.for_device()) == "light", "can_light": True}


def page_state(raw: str):
    """How the page says things stand (JSON)."""
    data = json.loads(raw)
    for k in ("hear", "voice", "think"):
        if isinstance(data.get(k), str):
            _state[k] = data[k][:200]
    for k in ("room", "local_only"):
        if isinstance(data.get(k), bool):
            _state[k] = data[k]


def _entries() -> list:
    try:
        lines = LOG.read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    out = []
    for line in lines:
        try:
            e = json.loads(line)
        except ValueError:
            continue
        if isinstance(e, dict) and e.get("host"):
            out.append(e)
    return out


def _size(n: int) -> str:
    if n < 1024:
        return f"{n} B"
    if n < 1024 * 1024:
        return f"{n / 1024:.0f} kB"
    return f"{n / 1024 / 1024:.1f} MB"


def net(entries: list = None, now: float = None) -> dict:
    """Today's requests, by service: what the page's list shows."""
    entries = _entries() if entries is None else entries
    day = time.localtime(now if now is not None else time.time())[:3]
    today = [e for e in entries if time.localtime((e.get("t") or 0) / 1000)[:3] == day]
    sent = [e for e in today if not e.get("blocked")]
    groups: dict = {}
    for e in today:
        kind = e.get("kind") if e.get("kind") in KINDS else ""
        key = kind or str(e.get("service") or e.get("host"))
        g = groups.setdefault(key, {"id": key[:100], "kind": kind, "name": "" if kind else key[:100],
                                    "hosts": set(), "who": set(), "calls": 0, "bytes": 0, "last": 0})
        g["hosts"].add(str(e.get("host")))
        g["who"].add(str(e.get("who") or "Emkay"))
        g["calls"] += 0 if e.get("blocked") else 1
        g["bytes"] += int(e.get("bytes") or 0)
        g["last"] = max(g["last"], e.get("t") or 0)
    items = sorted(groups.values(), key=lambda g: -g["calls"])
    for g in items:
        g["hosts"] = ", ".join(sorted(g["hosts"]))[:300]
        g["who"] = ", ".join(sorted(g["who"]))[:300]
        g["size"] = _size(g.pop("bytes"))
        g["last"] = int(g["last"] / 1000)
    return {"services": len({i["id"] for i in items if i["calls"]}), "calls": len(sent),
            "size": _size(sum(int(e.get("bytes") or 0) for e in sent)),
            "blocked": len(today) - len(sent), "items": items}


def start(bus, post):
    """`post(payload)`: a message to the page."""
    global _post
    _post = post
    from ovos_bus_client.message import Message

    def _msg(message):
        return Message.deserialize(message) if isinstance(message, str) else message

    def get(message):
        bus.emit(_msg(message).response(state()))

    def local(message):
        msg = _msg(message)
        on = bool((msg.data or {}).get("enabled"))
        # the same as "go offline" by voice: the PHAL plugin answers, the page follows it
        bus.emit(Message("ovos.local_only", {"enabled": on}))
        _state["local_only"] = on
        bus.emit(msg.response(state()))

    def light(message):
        from . import profile
        msg = _msg(message)
        want = "light" if (msg.data or {}).get("enabled") else "full"
        profile.apply(want)
        bus.emit(msg.response(state()))
        # it takes effect when Emkay starts again
        _post({"type": "emkay.privacy", "data": {"restart": True}})

    def net_read(message):
        bus.emit(_msg(message).response(net()))

    def net_file(message):
        raw = json.dumps(_entries(), indent=1).encode("utf-8")
        bus.emit(_msg(message).response({"file": base64.b64encode(raw).decode("ascii")}))

    def net_clear(message):
        _post({"type": "emkay.privacy", "data": {"clear": True}})
        try:
            LOG.write_text("", encoding="utf-8")
        except OSError:
            pass
        bus.emit(_msg(message).response({}))

    def change(message):
        # Emkay's own screen opens its chooser in the tap (onTap); anywhere else there is nothing to open
        bus.emit(_msg(message).response({"error": "Change this on Emkay's own screen."}))

    bus.on(PREFIX + "get", get)
    bus.on(PREFIX + "change", change)
    bus.on(PREFIX + "local", local)
    bus.on(PREFIX + "light", light)
    bus.on(PREFIX + "net", net_read)
    bus.on(PREFIX + "net.file", net_file)
    bus.on(PREFIX + "net.clear", net_clear)
