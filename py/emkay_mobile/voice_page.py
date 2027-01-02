"""Emkay's voice and ears in the control panel (emkay_voice): who speaks with phoonnx, Emkay's
voice (#490) - Emkay, Emkayla (#494) or a free voice - and its licence; fetch OpenVoiceOS'
onnx-asr and use it or go back (#492)."""
import asyncio
import json
from pathlib import Path

from emkay_voice import PREFIX

from . import phoonnx_voices, speech


def offered() -> dict:
    """{package: version}: the newest there was when this Emkay was built, the one it is tested
    with (tools/build_site.py offered_versions). They change fast: phoonnx went from 15.8 to
    21.0 in one night. updates.py keeps what is fetched at these versions too. phoonnx is
    shipped now (#490), so only onnx-asr is offered."""
    try:
        return json.loads((Path(__file__).parent / "offered.json").read_text())
    except (OSError, ValueError):
        return {}                       # run from the source, not from a build


def _offered(name: str, extra: str = "") -> str:
    version = offered().get(name)
    return f"{name}{extra}=={version}" if version else name + extra


#: what to install, and what listens without it
PACKAGE = {"stt": _offered("ovos-stt-plugin-onnx-asr")}
PLUGIN = {"tts": speech.PHOONNX, "stt": speech.onnx_asr.PLUGIN}
BEFORE = {"stt": "ovos-stt-plugin-whisper-browser"}
NAMES = {"emkay": "Emkay", "emkayla": "Emkayla", "free": ""}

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
    tts = (cfg.get("tts") or {}).get("module")
    speaks = phoonnx_voices.who(cfg, speech.PHOONNX) if tts == speech.PHOONNX else ""
    own = ((cfg.get("tts") or {}).get(speech.PHOONNX) or {}).get("voice")
    if speaks and not phoonnx_voices.has(speaks, lang):
        speaks = "emkay"      # Emkayla has no voice here yet
    voice = own or (phoonnx_voices.voice_for(lang, speaks) if speaks else None)
    out["tts_now"] = (own or NAMES[speaks] or _short(voice)) if speaks else (tts or "")
    out["tts_licence"] = f"{phoonnx_voices.licence(voice)} ({_short(voice)})" if voice else ""
    out["tts_nc"] = bool(voice) and phoonnx_voices.licence(voice) == phoonnx_voices.NC_ND
    emkayla = phoonnx_voices.has("emkayla", lang)
    return out | {"say_emkay": speaks != "emkay", "say_emkayla": emkayla and speaks != "emkayla",
                  "say_free": speaks != "free", "only_emkay": not emkayla}


def _short(voice) -> str:
    """"OpenVoiceOS/pipertts_en-GB_miro" -> "pipertts_en-GB_miro", as it is called on Hugging Face."""
    return str(voice or "").split("/")[-1]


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
        if name in phoonnx_voices.WHO:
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
