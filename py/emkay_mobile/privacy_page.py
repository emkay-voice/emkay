"""The privacy chip's page in the control panel (emkay_privacy), between the
page and OVOS.

Where Emkay hears, speaks and thinks is the page's to know (web/privacy.js):
it tells this side after every change (``privacy_page``), in the words it
shows, and the panel is answered from that. So is what only the browser
knows: whether it can hear and speak the language, and whether it does so
on the device (``browser``). The places Emkay can hear and speak in are
chosen on the page itself (#500), as a plain configuration change
(worker_main.set_speech), so it works the same in the control panel and
on Emkay's own screen, locked by the settings' code. "Local only" goes on the bus as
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
#: what only the browser knows (web/app.js): it can hear (stt) and speak (tts) the language, and whether on the
#: device – recognition "available", "downloadable", "downloading" … (processLocally), a voice true or false
_browser = {"stt": False, "tts": False, "stt_local": "", "tts_local": False}
_post = None

#: the page's words for the parts: "hear" is stt, "voice" is tts
PARTS = {"hear": "stt", "voice": "tts"}
#: the places, in the order they are shown; the icon of each (pictures/)
ICONS = {"house": "house.svg", "device": "device.svg", "servers": "external.svg"}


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
    browser = data.get("browser")
    if isinstance(browser, dict):
        for k in ("stt", "tts", "tts_local"):
            _browser[k] = bool(browser.get(k))
        local = browser.get("stt_local")
        _browser["stt_local"] = local[:20] if isinstance(local, str) else ""


def _options() -> dict:
    from . import worker_main
    return json.loads(worker_main.speech_options())


def places(part: str, options: dict = None) -> dict:
    """Where Emkay can hear ("hear") or speak ("voice"), each saying what leaves the device: the page's list.
    `options`: worker_main.speech_options(), for a test."""
    what = PARTS[part]
    opts = (options or _options()).get(what) or {}
    offered, now = opts.get("places") or {}, opts.get("now")
    items = []
    for place in ("house", "device", "browser", "servers"):
        module = offered.get(place)
        if not module or (place == "browser" and not _browser[what]):
            continue
        item = {"id": f"{part}.{place}", "place": place, "hint": f"{what}_{place}", "icon": ICONS.get(place),
                "now": "yes" if module == now else "", "install": False}
        if place == "browser":
            local = _browser[f"{what}_local"]
            on_device = local is True or local == "available"
            item.update(place=f"browser_{what}", icon="browser-device.svg" if on_device else "browser-external.svg")
            if on_device:
                item["hint"] = f"{what}_browser_local"
            elif local == "downloading":
                item["hint"] = "stt_browser_installing"
            item["install"] = what == "stt" and local == "downloadable"
        items.append(item)
    return {"items": items}


def use(key: str, options: dict = None) -> bool:
    """Hear or speak in a place ("hear.device"): the module written as the control panel does."""
    part, _, place = str(key).partition(".")
    if part not in PARTS:
        return False
    what = PARTS[part]
    module = ((options or _options()).get(what) or {}).get("places", {}).get(place)
    if not module:
        return False
    from . import worker_main
    return bool(worker_main.set_speech(what, module))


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
        # where it thinks: Emkay's own screen opens its chooser in the tap (onTap); anywhere else there is nothing to open
        bus.emit(_msg(message).response({"error": "Change this on Emkay's own screen."}))

    def place_list(part):
        def answer(message):
            bus.emit(_msg(message).response(places(part)))
        return answer

    def use_place(message):
        msg = _msg(message)
        if not use((msg.data or {}).get("id", "")):
            return bus.emit(msg.response({"error": "ep.use.failed"}))
        # kept in mycroft.conf for the next start, as the page keeps it (worker.js set_speech)
        _post({"type": "emkay.privacy", "data": {"sync": True}})
        bus.emit(msg.response({}))

    def browser_install(message):
        # the browser downloads the language for recognition on the device; the page says how it goes
        _post({"type": "emkay.privacy", "data": {"install_stt": True}})
        _browser["stt_local"] = "downloading"
        bus.emit(_msg(message).response({}))

    bus.on(PREFIX + "get", get)
    bus.on(PREFIX + "change", change)
    bus.on(PREFIX + "hear.places", place_list("hear"))
    bus.on(PREFIX + "voice.places", place_list("voice"))
    bus.on(PREFIX + "use", use_place)
    bus.on(PREFIX + "browser.install", browser_install)
    bus.on(PREFIX + "local", local)
    bus.on(PREFIX + "light", light)
    bus.on(PREFIX + "net", net_read)
    bus.on(PREFIX + "net.file", net_file)
    bus.on(PREFIX + "net.clear", net_clear)
