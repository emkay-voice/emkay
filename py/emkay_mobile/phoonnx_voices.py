"""The voices Emkay speaks with through phoonnx, its default TTS (#490): Emkay,
Emkayla (#494) or a free voice.

Emkay is Miro and Emkayla is Dii, OpenVoiceOS' own man and woman, so each of
them is the same person in every language. Where one of them is missing, the
voice in VOICES speaks: a man, about 60 MB, with a free licence. "free" speaks
with VOICES everywhere. Without a list phoonnx takes its own choice, in Danish
Supertonic, far too heavy for a browser.

Miro and Dii are CC BY-NC-ND 4.0, from TigreGotico: free to use, but a business
has to ask them. The licences in VOICES are from the voices' own model cards;
the licence field in phoonnx' list says MIT for many voices that are not.
Emkay shows them (licence()) in its voice page, and the manual has them too.

What the user has set in mycroft.conf (`voice`, `lang2voice`, `speaker`) wins.
"""

#: who speaks: {name: {language: voice}}. `who` in the plugin's settings, or Emkay's own menu
WHO = {
    "emkay": {
        "da": "OpenVoiceOS/phoonnx_da-DK_miro_espeak",
        "en": "OpenVoiceOS/pipertts_en-GB_miro",
        "en-us": "OpenVoiceOS/pipertts_en-US_miro",
        "de": "OpenVoiceOS/pipertts_de-DE_miro",
        "es": "OpenVoiceOS/pipertts_es-ES_miro",
        "fr": "OpenVoiceOS/pipertts_fr-FR_miro",
        "it": "OpenVoiceOS/pipertts_it-IT_miro",
        "nl": "OpenVoiceOS/pipertts_nl-NL_miro",
        "pt": "OpenVoiceOS/pipertts_pt-PT_miro",
        "pt-br": "OpenVoiceOS/pipertts_pt-BR_miro",
        "ca": "OpenVoiceOS/phoonnx_ca_miro_espeak",
        "eu": "OpenVoiceOS/phoonnx_eu-ES_miro_espeak",
        "gl": "OpenVoiceOS/phoonnx_gl-ES_miro_unicode",
        "sv": "OpenVoiceOS/phoonnx_sv-SE_miro_espeak",
    },
    "emkayla": {
        "en": "OpenVoiceOS/pipertts_en-GB_dii",
        "en-us": "OpenVoiceOS/pipertts_en-GB_dii",              # no American Dii yet; named here, or Miro would speak
        "de": "OpenVoiceOS/pipertts_de-DE_dii",
        "es": "OpenVoiceOS/phoonnx_es-ES_dii_espeak",
        "it": "OpenVoiceOS/pipertts_it-IT_dii",
        "nl": "OpenVoiceOS/pipertts_nl-NL_dii",
        "pt": "OpenVoiceOS/pipertts_pt-PT_dii",
        "pt-br": "OpenVoiceOS/pipertts_pt-BR_dii",
        "eu": "OpenVoiceOS/phoonnx_eu-ES_dii_espeak",
    },
}

#: when neither is there
VOICES = {
    "da": "piper/da_DK-talesyntese-medium",                      # CC0 recordings, finetuned from lessac
    "en": "piper/en_US-joe-medium-v2",                           # CC0
    "de": "piper/de_DE-thorsten-medium-v2",                      # CC0
    "es": "piper/es_ES-davefx-medium-v2",                        # CC0
    "fr": "piper/fr_FR-upmc-medium",                             # CC BY-SA 4.0, Pierre (see SPEAKERS)
    "it": "piper_community/kirys79/it-IT_Giorgio",               # CC BY 4.0
    "nl": "piper/nl_NL-pim-medium-v2",                           # CC0
    "pt": "piper/pt_PT-tugão-medium-v2",                         # CC0
    "pt-br": "piper/pt_BR-faber-medium-v2",                      # CC0
    "ca": "hitz/ca_pau-vits",                                    # Apache-2.0
    "eu": "piper_community/itzune/eu-antton-medium-v2",          # CC BY 4.0
    "gl": "proxectonos/brais",                                   # MIT, 132 MB
    "sv": "piper/sv_SE-nst-medium",                              # CC0
    "no": "piper/no_NO-talesyntese-medium-v2",                   # CC0
    "nb": "piper/no_NO-talesyntese-medium-v2",
}

#: the licence of each voice, as its model card says
LICENCES = {
    "piper/fr_FR-upmc-medium": "CC BY-SA 4.0",
    "piper_community/kirys79/it-IT_Giorgio": "CC BY 4.0",
    "piper_community/itzune/eu-antton-medium-v2": "CC BY 4.0",
    "hitz/ca_pau-vits": "Apache-2.0",
    "proxectonos/brais": "MIT",
}
NC_ND = "CC BY-NC-ND 4.0"


def licence(voice_id: str) -> str:
    """The licence of a voice Emkay names: Miro and Dii are CC BY-NC-ND, the free ones mostly CC0."""
    if voice_id.startswith("OpenVoiceOS/"):
        return NC_ND
    return LICENCES.get(voice_id, "CC0")


#: who speaks, in a voice with more than one
SPEAKERS = {"piper/fr_FR-upmc-medium": "pierre"}

#: who talks too fast: how much longer each sound is. Measured on the same six sentences,
#: Danish Miro says 7.8 vowels a second and the voice from before 6.1; at 1.3 it is 6.8
PACE = {"OpenVoiceOS/phoonnx_da-DK_miro_espeak": 1.3}


#: a free voice in every language
WHO["free"] = {}


def who(config, module: str) -> str:
    """"emkay", "emkayla" or "free", as the user chose."""
    chosen = str(((config.get("tts") or {}).get(module) or {}).get("who") or "").lower()
    return chosen if chosen in WHO else "emkay"


def has(name: str, lang: str) -> bool:
    """Does Emkay or Emkayla have a voice of their own in this language? (A free voice always.)"""
    return name == "free" or (lang or "").split("-")[0].lower() in WHO.get(name, {})


def voices_of(name: str) -> dict:
    """{language: voice} for who speaks. Emkay speaks where Emkayla can't yet; "free" is VOICES."""
    return dict(VOICES) if name == "free" else {**VOICES, **WHO["emkay"], **WHO[name]}


def voice_for(lang: str, name: str = "emkay"):
    """The voice for a language ("da-DK", "pt-BR"), or None where Emkay has none."""
    voices, lang = voices_of(name), (lang or "").lower().replace("_", "-")
    return voices.get(lang) or voices.get(lang.split("-")[0])


def with_voices(config, module: str) -> dict:
    """A copy of the configuration where phoonnx knows Emkay's voices."""
    voices = voices_of(who(config, module))
    config = dict(config)
    tts = config["tts"] = dict(config.get("tts") or {})
    own = tts[module] = dict(tts.get(module) or {})
    chosen = {str(k).replace("_", "-").lower(): v for k, v in (own.get("lang2voice") or {}).items()}
    # a choice for a whole language ("pt") also stands for its regions ("pt-br")
    ours = {k: v for k, v in voices.items() if k.split("-")[0] not in chosen}
    own["lang2voice"] = {**ours, **chosen}
    return config


def name_speakers(engine):
    """phoonnx has one `speaker` setting for all voices. Here each voice has its own,
    unless the sentence or the user names one."""
    resolve = engine._resolve_speaker

    def speaker(voice_info, requested=None):
        found = resolve(voice_info, requested)
        if found is None and voice_info.voice_id in SPEAKERS:
            found = resolve(voice_info, SPEAKERS[voice_info.voice_id])
        return found

    engine._resolve_speaker = speaker
    return engine


def set_pace(engine):
    """Slow down the voices in PACE. `length_scale` in the plugin's settings, or asked for, wins."""
    speak = engine.get_tts

    def get_tts(sentence, wav_file, lang=None, voice=None, **kwargs):
        own = engine.config or {}
        if kwargs.get("length_scale") is None and own.get("length_scale", own.get("length-scale")) is None:
            named = next((v for v in (voice, engine.voice) if v and v != "default"), None)
            try:
                chosen = named or engine.get_default_voice(lang or engine.lang).voice_id
            except Exception:   # noqa: BLE001 – the engine itself says what is wrong
                chosen = None
            if chosen in PACE:
                kwargs["length_scale"] = PACE[chosen]
        return speak(sentence, wav_file, lang=lang, voice=voice, **kwargs)

    engine.get_tts = get_tts
    return engine


# --- how long each sound lasts: the mouth follows the sounds (#499) ---------------------------

#: the pieces of the sentence being made, while get_tts runs: [(seconds, alignments or None)]
_heard = None


def sounds_in_sessions():
    """phoonnx' voices open with their sound lengths as an output. phoonnx adds that output
    itself with the onnx package, which Pyodide doesn't have; in the browser onnxruntime is
    Emkay's stand-in, and web/onnx-split.js adds it as the model opens. Before the plugin is
    made: it may open a voice at once."""
    import types

    import onnxruntime
    if not str(getattr(onnxruntime, "__version__", "")).endswith("+emkay"):
        return                          # a real onnxruntime: phoonnx does it itself, if it can
    from phoonnx import providers
    if getattr(providers.onnxruntime, "_emkay", False):
        return

    class Session(onnxruntime.InferenceSession):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, durations=True, **kwargs)

    class Ort(types.ModuleType):
        _emkay = True
        InferenceSession = Session

        def __getattr__(self, name):
            return getattr(onnxruntime, name)

    providers.onnxruntime = Ort("onnxruntime")


def tell_sounds(engine):
    """get_tts gives, as its phonemes, each sound with how long it lasts: [(IPA, seconds)],
    and the plugin's viseme() makes the mouth from them (mouth.py). The audio is the same:
    phoonnx reads the lengths from the same run of the model. In SSML a break is a closed
    mouth. A voice without lengths gives no phonemes, so the mouth follows the letters as
    before (speech.text_visemes)."""
    from phoonnx import voice as pv
    from . import mouth
    if not getattr(pv.TTSVoice, "_emkay_sounds", False):
        synthesize, write = pv.TTSVoice.synthesize, pv.write_wav

        def synthesize_with(self, text, syn_config=None, include_alignments=False, **kwargs):
            return synthesize(self, text, syn_config, include_alignments or _heard is not None, **kwargs)

        def write_wav(chunks, wav_file, **kwargs):
            return write(_noted(chunks), wav_file, **kwargs)

        pv.TTSVoice.synthesize, pv.write_wav = synthesize_with, write_wav
        pv.TTSVoice._emkay_sounds = True

    speak = engine.get_tts

    def get_tts(sentence, wav_file, lang=None, voice=None, **kwargs):
        global _heard
        _heard = []
        try:
            path, _ = speak(sentence, wav_file, lang=lang, voice=voice, **kwargs)
            return path, _timeline(_heard)
        finally:
            _heard = None

    engine.get_tts = get_tts
    engine.viseme = lambda phonemes: mouth.visemes(phonemes) if isinstance(phonemes, list) else []
    engine.viseme_names = lambda phonemes: mouth.viseme_names(phonemes) if isinstance(phonemes, list) else []
    return engine


def _noted(chunks):
    for chunk in chunks:
        if _heard is not None:
            samples = len(chunk.audio_float_array) if chunk.audio_float_array is not None else 0
            _heard.append((samples / float(chunk.sample_rate or 1), chunk.phoneme_alignments))
        yield chunk


def _timeline(pieces):
    """The pieces as [(sound, seconds)]; a piece with no sounds (a break) is a silence ("").
    None when no piece told its sounds. Each piece's sounds are fitted to its audio, which
    a change of sample rate or a stretch may have made longer or shorter."""
    if not pieces or not any(sounds for _, sounds in pieces):
        return None
    out = []
    for seconds, sounds in pieces:
        total = sum(s.num_samples for s in sounds or ())
        if not total:
            out.append(("", seconds))
            continue
        out.extend((s.phoneme, s.num_samples / total * seconds) for s in sounds)
    return out
