"""The home's buttons, once this Emkay has a home (ovos-skill-home-panel).

The buttons (rooms to swipe, lights to tap) only make sense where there is a
home to press. An Emkay on its own has none, so Emkay doesn't ship the skill.
When this Emkay borrows the house's home (ovos-PHAL-plugin-peers, `ovos.home`:
"Share with the house" in "Where should Emkay think?"), the skill is
installed, and when the Emkay leaves the house it is taken out again – only
if it was this that put it in, so one installed from the store stays.

It is only taken out when the Emkay has left the house, not when the house
is away for a moment (a restart, the Wi-Fi): borrowing comes back by itself
then, and the skill should still be there.
"""
import asyncio
import json
from pathlib import Path

PACKAGE = "ovos-skill-home-panel"
NS = "ovos.home"
#: the first look, once the skills have loaded and peers has had time to link
FIRST_LOOK = 20.0


def _state_file() -> Path:
    from ovos_utils.xdg_utils import xdg_state_home
    return Path(xdg_state_home()) / "emkay" / "house_home.json"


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


def wanted(peers: dict) -> str:
    """What to do with the skill, from peers' answer to ovos.peers.get:
    "install" while the home is borrowed, "remove" once out of the house, else ""."""
    if not peers:
        return ""
    if NS in (peers.get("borrowing") or {}):
        return "install"
    if not peers.get("house"):
        return "remove"
    return ""


async def _ask_peers(bus, timeout: float = 5) -> dict:
    from ovos_bus_client.message import Message
    from .browser import hand_over
    done, answer = asyncio.Event(), {}

    def heard(message):
        if not done.is_set():
            answer.update(message.data or {})
            done.set()
    bus.on("ovos.peers.get.response", heard)
    try:
        hand_over(lambda: bus.emit(Message("ovos.peers.get")))
        await asyncio.wait_for(done.wait(), timeout)
    except asyncio.TimeoutError:
        return {}
    finally:
        bus.remove("ovos.peers.get.response", heard)
    return answer


def start(bus, pip):
    """Look when peers says something changed, and once a while after the start.
    `pip`: worker_main._pip (ovos-core's installer over the bus)."""
    busy = {"now": False, "again": False}

    async def look():
        if busy["now"]:
            busy["again"] = True
            return
        busy["now"] = True
        try:
            while True:
                busy["again"] = False
                peers = await _ask_peers(bus)
                todo = wanted(peers)
                state = _state()
                print(f"[emkay] home buttons: peers {'answered' if peers else 'did not answer'}, "
                      f"house {'joined' if peers.get('house') else 'not joined'}, "
                      f"home {'borrowed' if NS in (peers.get('borrowing') or {}) else 'not borrowed'}, "
                      f"{PACKAGE} {'installed' if _installed(PACKAGE) else 'not installed'} -> {todo or 'nothing to do'}")
                if todo == "install" and not _installed(PACKAGE):
                    answer = await pip("ovos.pip.install", {"packages": [PACKAGE]})
                    if answer.get("ok"):
                        _save({"installed": True})
                        print(f"[emkay] {PACKAGE} installed: the house lends its home")
                    else:
                        print(f"[emkay] {PACKAGE} not installed: {answer}")
                elif todo == "remove" and state.get("installed") and _installed(PACKAGE):
                    answer = await pip("ovos.pip.uninstall", {"packages": [PACKAGE]})
                    if answer.get("ok"):
                        _save({})
                        print(f"[emkay] {PACKAGE} taken out: this Emkay left the house")
                if not busy["again"]:
                    break
        except Exception as e:  # noqa: BLE001 – the buttons are a nicety
            print(f"[emkay] home buttons: {e!r}")
        finally:
            busy["now"] = False

    bus.on("ovos.peers.changed", lambda message: asyncio.ensure_future(look()))
    asyncio.get_event_loop().call_later(FIRST_LOOK, lambda: asyncio.ensure_future(look()))
