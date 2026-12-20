"""What Emkay tells the x-ray (ovos-xray) that a plain ovos-core can't: in
the browser, ovos-core, the speech plugins and the network log all live in
one page, so the x-ray can show where the voice ran, the speech plugins'
code and what left the device (web/xray.js shows it all).

  install(bus)   switches it on, with Emkay's answers below
"""


def _net_recent(since_ms: int) -> list:
    """The network log's entries since `since_ms` (web/netlog.js, recent)."""
    try:
        import js
        return js.emkayNet.recent(since_ms).to_py()
    except Exception:   # outside the browser (tests)
        return []


def _local_only() -> bool:
    """Emkay was asked to send nothing out (web/netlog.js)."""
    import js
    return bool(js.emkayNet.isLocalOnly())


def _speech(kind: str, fallback: bool = False) -> dict:
    """{module, hosts} for stt or tts, as the privacy chip reads them (privacy.py)."""
    from . import privacy
    return privacy.route().get(f"{kind}_fallback" if fallback else kind) or {}


def _speech_fn(kind: str, spec: dict):
    """The speech plugin's function that turns sound into words (stt) or
    words into sound (tts): from the plugin running now (speech.py) – the
    one the sentence used, or its stand-in while a model loads. Another
    plugin (the settings changed since) has nothing to show."""
    from . import speech
    if spec.get("fallback"):
        inst = speech._stt_fallback if kind == "stt" else speech._fallback
    else:
        inst = speech._stt if kind == "stt" else speech._tts
        if (_speech(kind) or {}).get("module") != spec.get("module"):
            inst = None
    return getattr(type(inst), "execute" if kind == "stt" else "get_tts", None) if inst is not None else None


def _skill(skill_id):
    """The running skill, from Emkay's skill manager (boot.py)."""
    from . import boot
    loader = (boot._manager.plugin_skills or {}).get(skill_id)
    return getattr(loader, "instance", None)


def _later(seconds, fn, *args):
    """On the worker's event loop: Pyodide has no threads."""
    import asyncio
    return asyncio.get_event_loop().call_later(seconds, fn, *args)


def install(bus):
    import ovos_xray
    return ovos_xray.install(bus, net_recent=_net_recent, local_only=_local_only, speech=_speech,
                             speech_fn=_speech_fn, skill=_skill, later=_later)
