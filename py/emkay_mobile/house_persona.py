"""The house's assistant as a persona of Emkay's own (docs: peers' LENDING.md part 4).

"Ask the house's assistant when I don't know" (Where should Emkay think?) is,
the OVOS way, a persona on this Emkay: ovos-persona with
ovos-peer-persona-plugin, whose PHAL plugin makes the persona the house lends
a persona here while Emkay borrows `ovos.persona`, and whose solver asks the
house. Emkay's own ovos-persona then answers what nothing else here knew
(handle_fallback, its persona-low stage before the low fallbacks), and the
persona can be asked by name and is on the control panel's Personas page.

Emkay doesn't ship ovos-persona (it slows the start, boot.py #110), so the
switch installs it - and the switch off takes back what the switch put in:

    on   install ovos-persona and ovos-peer-persona-plugin (the PHAL plugin
         starts when the install completes, phal_extra.py), borrow
         ovos.persona (the plugin writes the persona once the house answers),
         ovos-persona's settings, its stages into the pipeline, reload it
    off  stop borrowing (the plugin removes the persona), the stages and
         settings out, and uninstall what the switch installed

Local only stops the borrowing (the plugin does): the switch is then off, and
off again after a reload.
"""
import asyncio
import json
from pathlib import Path

from . import boot, pipeline_place

PACKAGES = ["ovos-persona", "ovos-peer-persona-plugin"]
PLUGIN = "ovos-persona-pipeline-plugin"
NS = "ovos.persona"
#: the house's persona (emkay-home, emkay_home/assistant.py)
DEFAULT = "Emkay Home"
#: ovos-persona's settings while the switch is on: no personas from plugins
#: (ovos-openai-plugin, which it brings, has a demo pointing at a server on
#: the internet), and the house's persona answers what nothing here knew
SETTINGS = {"ignore_plugin_personas": True, "handle_fallback": True, "default_persona": DEFAULT}


def _state_file() -> Path:
    from ovos_utils.xdg_utils import xdg_state_home
    return Path(xdg_state_home()) / "emkay" / "house_persona.json"


def _state() -> dict:
    try:
        return json.loads(_state_file().read_text())
    except (OSError, ValueError):
        return {}


def _save(state: dict):
    p = _state_file()
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(state))


def _installed(name: str) -> bool:
    from importlib import invalidate_caches, metadata
    invalidate_caches()
    try:
        metadata.distribution(name)
        return True
    except metadata.PackageNotFoundError:
        return False


def _pipeline(add: bool):
    """ovos-persona's stages into the pipeline (where the rule puts them), or
    out, and ovos-core reloads it - so the persona answers without a restart."""
    from ovos_bus_client.message import Message
    from ovos_bus_client.session import SessionManager
    from ovos_config import Configuration
    pipeline = Configuration().get("intents", {}).get("pipeline", [])
    if add:
        new = pipeline_place.place(pipeline, PLUGIN) or pipeline
    else:
        new = [p for p in pipeline if not p.startswith(PLUGIN)]
    conf = boot.read_user_config()
    intents = conf.setdefault("intents", {})
    intents["pipeline"] = new
    if add:
        intents["persona"] = dict(SETTINGS)
    else:
        intents.pop("persona", None)
    boot._write_whole_user_config(conf)
    Configuration.reload()
    # the runtime patch layer only merges: off is said, not left out
    persona = dict(SETTINGS) if add else {"handle_fallback": False, "default_persona": ""}
    bus = boot.bus()
    bus.emit(Message("configuration.patch", {"config": {"intents": {"pipeline": new, "persona": persona}}}))
    SessionManager.reset_default_session()
    bus.emit(Message("intent.service.pipelines.reload"))


async def _lent(timeout: float = 15) -> bool:
    """Wait for the plugin to write the house's persona (it asks the house)."""
    from ovos_peer_persona.phal import personas_folder
    for _ in range(int(timeout * 2)):
        if list(personas_folder().glob("peer-*.json")):
            return True
        await asyncio.sleep(0.5)
    return False


async def turn(on: bool, pip) -> dict:
    """The switch. `pip`: worker_main._pip (ovos-core's installer over the bus)."""
    from ovos_bus_client.message import Message
    bus = boot.bus()
    state = _state()
    if on:
        missing = [p for p in PACKAGES if not _installed(p)]
        if missing:
            answer = await pip("ovos.pip.install", {"packages": missing})
            if not answer.get("ok"):
                return answer
            state["installed"] = sorted(set(state.get("installed", [])) | set(missing))
            _save(state)
        bus.emit(Message("ovos.peers.borrow.update", {"ns": NS, "borrow": True}))
        lent = await _lent()
        _pipeline(True)
        return {"ok": True, "lent": lent}
    bus.emit(Message("ovos.peers.borrow.update", {"ns": NS, "borrow": False}))
    _pipeline(False)
    mine = [p for p in state.get("installed", []) if _installed(p)]
    if mine:
        answer = await pip("ovos.pip.uninstall", {"packages": mine})
        if not answer.get("ok"):
            return answer
    _save({})
    return {"ok": True}
