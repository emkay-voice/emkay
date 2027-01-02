"""Emkay's voice and ears in the control panel (emkay_voice): fetch OpenVoiceOS' phoonnx and
onnx-asr, use them or go back, and choose who speaks, Emkay or Emkayla (#490, #492, #494)."""
import asyncio
import json
from pathlib import Path

from emkay_voice import PREFIX

from . import phoonnx_voices, speech


def offered() -> dict:
    """{package: version}: the newest there was when this Emkay was built, the one it is tested
    with (tools/build_site.py offered_versions). They change fast: phoonnx went from 15.8 to
    21.0 in one night. updates.py keeps what is fetched at these versions too."""
    try:
        return json.loads((Path(__file__).parent / "offered.json").read_text())
    except (OSError, ValueError):
        return {}                       # run from the source, not from a build


def _offered(name: str, extra: str = "") -> str:
    version = offered().get(name)
    return f"{name}{extra}=={version}" if version else name + extra


#: what to install, and what speaks or listens without it
PACKAGE = {"tts": _offered("phoonnx", "[espeak]"), "stt": _offered("ovos-stt-plugin-onnx-asr")}
PLUGIN = {"tts": speech.PHOONNX, "stt": speech.onnx_asr.PLUGIN}
BEFORE = {"tts": "ovos-tts-plugin-piper-browser", "stt": "ovos-stt-plugin-whisper-browser"}
NAMES = {"emkay": "Emkay", "emkayla": "Emkayla"}

_busy: set = set()
_failed: dict = {}


def _installed(what: str) -> bool:
    from ovos_plugin_manager.stt import find_stt_plugins
    from ovos_plugin_manager.tts import find_tts_plugins
    return PLUGIN[what] in (find_tts_plugins() if what == "tts" else find_stt_plugins())


def state() -> dict:
    from ovos_config import Configuration
    cfg = Configuration()
    lang = cfg.get("lang", "en-US")
    out = {"error_tts": _failed.get("tts", ""), "error_stt": _failed.get("stt", "")}
    for what in PACKAGE:
        have, busy = _installed(what), what in _busy
        now = (cfg.get(what) or {}).get("module")
        out |= {f"{what}_get": not have and not busy, f"{what}_busy": busy, f"{what}_now": now or "",
                f"{what}_back": now == PLUGIN[what], f"{what}_use": have and now != PLUGIN[what]}
    speaks = phoonnx_voices.who(cfg, speech.PHOONNX) if out["tts_back"] else ""
    own = ((cfg.get("tts") or {}).get(speech.PHOONNX) or {}).get("voice")
    if speaks and not phoonnx_voices.has(speaks, lang):
        speaks = "emkay"      # Emkayla has no voice here yet
    if speaks:
        out["tts_now"] = own or NAMES[speaks]
    have = _installed("tts")
    emkayla = phoonnx_voices.has("emkayla", lang)
    return out | {"say_emkay": have and speaks != "emkay", "say_emkayla": have and emkayla and speaks != "emkayla",
                  "only_emkay": not emkayla}


def start(bus, pip):
    """`pip`: worker_main._pip, which installs as the control panel does."""
    from ovos_bus_client.message import Message

    def _msg(message):
        return Message.deserialize(message) if isinstance(message, str) else message

    def write(change: dict):
        from . import boot
        boot.write_user_config(change)
        bus.emit(Message("configuration.updated"))

    def get(message):
        bus.emit(_msg(message).response(state()))

    async def fetch(what):
        try:
            answer = await pip("ovos.pip.install", {"packages": [PACKAGE[what]]})
            if not answer.get("ok"):
                _failed[what] = str(answer.get("error") or answer.get("detail") or "?")[:200]
        except Exception as e:   # noqa: BLE001 – said on the page
            _failed[what] = str(e)[:200]
        finally:
            _busy.discard(what)

    def install(message):
        msg = _msg(message)
        what = (msg.data or {}).get("what")
        if what in PACKAGE and what not in _busy and not _installed(what):
            _failed.pop(what, None)
            _busy.add(what)
            asyncio.ensure_future(fetch(what))
        bus.emit(msg.response(state()))

    def who(message):
        msg = _msg(message)
        name = (msg.data or {}).get("who")
        if name in phoonnx_voices.WHO and _installed("tts"):
            write({"tts": {"module": PLUGIN["tts"], PLUGIN["tts"]: {"who": name}}})
        bus.emit(msg.response(state()))

    def use(message):
        msg = _msg(message)
        what = (msg.data or {}).get("what")
        if what in PLUGIN and _installed(what):
            write({what: {"module": PLUGIN[what]}})
        bus.emit(msg.response(state()))

    def back(message):
        msg = _msg(message)
        what = (msg.data or {}).get("what")
        if what in BEFORE:
            write({what: {"module": BEFORE[what]}})
        bus.emit(msg.response(state()))

    for name, handler in {"get": get, "install": install, "who": who, "use": use, "back": back}.items():
        bus.on(PREFIX + name, handler)
