"""Emkay's listener: what ovos-dinkum-listener does with the audio, for a
microphone the browser owns.

The page hears the wake word (web/wakeword.js) and records the question;
speech.py tells OVOS (recognizer_loop:wakeword, record_begin, record_end),
runs STT and puts the utterance on the bus.

Audio transformers: like dinkum, the plugins named in
`listener.audio_transformers` are loaded (OPM's audio transformer plugins;
`"active": false` skips one) and fed the same way, 16 kHz 16-bit mono:

- room audio while waiting for the wake word: `room()` (dinkum's feed_audio)
- the recorded question before STT: `speech()` (feed_speech, then transform,
  whose context goes with the utterance as in dinkum)

The page sends room audio only while `names()` is not empty, so with no
transformer no audio crosses over.

A transformer that needs STT on the device (`use_stt`, as
ovos-audio-transformer-plugin-overheard-manners) gets Emkay's own when that
runs on the device (Whisper in the browser), so no second model is loaded.
Never a server, and never the fallback: room audio does not leave the device.

Listening modes, as dinkum has them (`listen_mode()`):

- `wakeword` – the wake word before each question (the default)
- `hybrid` (`listener.hybrid_listen`) – after a question it listens again
  without the wake word for 10 s; the wake word, or a skill becoming active
  (`intent.service.skills.activated`: a skill in a conversation), starts the
  10 s again
- `continuous` (`listener.continuous_listen`) – always listening, no wake
  word
- `sleeping` – only the wake-up word

`recognizer_loop:state.get` answers `recognizer_loop:state` {mode, state} and
`recognizer_loop:state.set` {mode} changes it, as in dinkum – so a skill can
ask for hybrid listening during a conversation and put it back after. The
page does the listening (web/app.js, listenOn); it is told the mode with
`emkay.listen_mode`.
"""
from ovos_utils.log import LOG

_bus = None
_plugins = None       # loaded transformers, highest priority first
_announce = None      # callable(names): tells the page which want the room audio
#: seconds after the start before the transformers load: a model one fetches
#: or opens (overheard manners') must not make the start any longer
LOAD_AFTER = 5.0


def _config() -> dict:
    from ovos_config import Configuration
    return Configuration().get("listener", {}).get("audio_transformers") or {}


class _DeviceSTT:
    """Emkay's STT plugin for a transformer, only while it runs on the device.
    Not speech.transcribe: that may fall back to a server, and logs the text."""

    def execute(self, audio, language=None):
        from . import speech
        if not _stt_on_device():
            return ""
        return speech.stt().execute(audio, language=language) or ""


def _stt_on_device() -> bool:
    from ovos_config import Configuration
    from . import speech
    return Configuration().get("stt", {}).get("module") in speech._ON_DEVICE


def load() -> list:
    """The audio transformers, as dinkum's AudioTransformersService loads them."""
    global _plugins
    from ovos_plugin_manager.audio_transformers import find_audio_transformer_plugins
    from . import hf_site
    hf_site.install()     # the models they ask Hugging Face for come from the site
    config = _config()
    loaded = []
    for name, plug in find_audio_transformer_plugins().items():
        if name not in config or not (config[name] or {}).get("active", True):
            continue
        try:
            p = plug()
            p.bind(_bus)
            if hasattr(p, "use_stt") and _stt_on_device():
                p.use_stt(_DeviceSTT())
            loaded.append(p)
            LOG.info(f"loaded audio transformer plugin: {name}")
        except Exception:
            LOG.exception(f"Failed to load audio transformer plugin: {name}")
    _plugins = sorted(loaded, key=lambda p: p.priority, reverse=True)
    return _plugins


def plugins() -> list:
    """The loaded transformers ([] until they have loaded, after the start)."""
    return _plugins or []


def names() -> list:
    """The transformers listening, for the page: it sends room audio only then."""
    return [p.name for p in plugins()]


def room(pcm16: bytes):
    """Room audio while waiting for the wake word (dinkum's feed_audio)."""
    for p in plugins():
        try:
            p.feed_audio_chunk(pcm16)
        except Exception:
            LOG.exception(f"{p.name}: feed_audio failed")


def speech(pcm16: bytes) -> tuple:
    """The recorded question before STT: fed as speech, then transformed.
    Returns (audio, context), as dinkum's AudioTransformersService.transform."""
    context = {}
    for p in plugins():
        try:
            p.feed_speech_chunk(pcm16)
        except Exception:
            LOG.exception(f"{p.name}: feed_speech failed")
    for p in plugins():
        try:
            pcm16 = p.feed_speech_utterance(pcm16)
            pcm16, data = p.transform(pcm16)
            context.update(data or {})
        except Exception:
            LOG.exception(f"{p.name}: transform failed")
    return pcm16, context


def reload() -> list:
    """After a change to listener.audio_transformers: as at the start."""
    global _plugins
    for p in _plugins or []:
        try:
            (getattr(p, "shutdown", None) or p.default_shutdown)()
        except Exception as e:
            LOG.warning(e)
    _plugins = None
    load()
    return _plugins


def _load_and_announce():
    try:
        load()
    except Exception:
        LOG.exception("audio transformers could not load")
    if _announce:
        _announce(names())


# ---- listening modes, as ovos-dinkum-listener has them ------------------

WAKEWORD, CONTINUOUS, HYBRID, SLEEPING = "wakeword", "continuous", "hybrid", "sleeping"
MODES = (WAKEWORD, CONTINUOUS, HYBRID, SLEEPING)
_mode = None


def _config_mode() -> str:
    """The mode at the start, from the listener's settings (DinkumVoiceLoop.start)."""
    from ovos_config import Configuration
    cfg = Configuration().get("listener", {})
    if cfg.get("continuous_listen", False):
        return CONTINUOUS
    if cfg.get("hybrid_listen", False):
        return HYBRID
    return WAKEWORD


def listen_mode() -> str:
    global _mode
    if _mode is None:
        _mode = _config_mode()
    return _mode


def _state(message):
    """recognizer_loop:state.get: the mode and state, as dinkum answers."""
    from ovos_bus_client.message import Message
    message = Message.deserialize(message) if isinstance(message, str) else message
    _bus.emit(message.reply("recognizer_loop:state",
                            {"mode": listen_mode(), "state": "detect_wakeword"}))


def _state_set(message):
    """recognizer_loop:state.set {mode}: change the listening mode (the page
    follows), then answer with the state, as dinkum does. {state: recording}
    is the page's own (it records)."""
    global _mode
    from ovos_bus_client.message import Message
    message = Message.deserialize(message) if isinstance(message, str) else message
    mode = message.data.get("mode")
    if mode:
        if mode in MODES:
            _mode = mode
            _bus.emit(Message("emkay.listen_mode", {"mode": mode}))
        else:
            LOG.error(f"Invalid listen mode: {mode}")
    _state(message)


def start(bus, announce=None):
    """After the start (LOAD_AFTER): load the transformers, then tell the page."""
    global _bus, _announce
    _bus, _announce = bus, announce
    bus.on("recognizer_loop:state.get", _state)
    bus.on("recognizer_loop:state.set", _state_set)
    import asyncio
    asyncio.get_event_loop().call_later(LOAD_AFTER, _load_and_announce)
