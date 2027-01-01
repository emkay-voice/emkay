"""The voices Emkay speaks with through phoonnx, one for each of its languages (#490).

Without this, phoonnx takes its own choice, which in Danish is Supertonic: far
too heavy for a browser. A male voice, about 60 MB, with a licence that lets
anybody use it. The licences are from the voices' own model cards; the licence
field in phoonnx' list says MIT for many voices that are not.

What the user has set in mycroft.conf (`voice`, `lang2voice`, `speaker`) wins.
"""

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

#: who speaks, in a voice with more than one
SPEAKERS = {"piper/fr_FR-upmc-medium": "pierre"}


def with_voices(config, module: str) -> dict:
    """A copy of the configuration where phoonnx knows Emkay's voices."""
    config = dict(config)
    tts = config["tts"] = dict(config.get("tts") or {})
    own = tts[module] = dict(tts.get(module) or {})
    chosen = {str(k).replace("_", "-").lower(): v for k, v in (own.get("lang2voice") or {}).items()}
    # a choice for a whole language ("pt") also stands for its regions ("pt-br")
    ours = {k: v for k, v in VOICES.items() if k.split("-")[0] not in chosen}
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
