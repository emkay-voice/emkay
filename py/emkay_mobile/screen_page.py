"""The screen's page in the control panel (emkay_screen), between the page and OVOS.

The page (web/app.js, ovos-gui-web) owns the screen's settings: it tells this
side how they stand (``screen_page``, at start and after every change), and
this side answers the control panel from that. A change from the panel goes
on to the page as ``emkay.screen`` {set: {…}}, and is taken here at once, so
the panel shows it before the page has said it back.
"""
import json
import re

from emkay_screen import PREFIX

#: as the page says it; before it has, what a new Emkay has
_state = {"face": "emkay", "faces": [{"value": "emkay", "label": "Emkay"}], "speech": True, "savers": True,
          "sleep": False, "sleep_from": "22:00", "sleep_to": "06:00"}
_TIME = re.compile(r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
_post = None


def state() -> dict:
    return dict(_state)


def take(values: dict) -> dict:
    """What of `values` is a setting, each checked."""
    out = {}
    faces = {f.get("value") for f in _state["faces"]}
    if isinstance(values.get("face"), str) and values["face"] in faces:
        out["face"] = values["face"]
    for k in ("speech", "savers", "sleep"):
        if isinstance(values.get(k), bool):
            out[k] = values[k]
    for k in ("sleep_from", "sleep_to"):
        if isinstance(values.get(k), str) and _TIME.match(values[k]):
            out[k] = values[k]
    return out


def page_state(raw: str):
    """How the page says the screen stands (JSON)."""
    data = json.loads(raw)
    if isinstance(data.get("faces"), list):
        _state["faces"] = [{"value": str(f.get("value")), "label": str(f.get("label"))}
                           for f in data["faces"] if isinstance(f, dict)]
    _state.update(take(data))


def start(bus, post):
    """`post(payload)`: a message to the page."""
    global _post
    _post = post
    from ovos_bus_client.message import Message

    def _msg(message):
        return Message.deserialize(message) if isinstance(message, str) else message

    def get(message):
        bus.emit(_msg(message).response(state()))

    def put(message):
        msg = _msg(message)
        changed = take(msg.data or {})
        if changed:
            _state.update(changed)
            _post({"type": "emkay.screen", "data": {"set": changed}})
        bus.emit(msg.response(state()))

    bus.on(PREFIX + "get", get)
    bus.on(PREFIX + "set", put)
