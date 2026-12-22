"""Emkay Light and the full Emkay (emkay#210).

A device with little memory gets Emkay Light: the same Emkay and the same
skills, but lighter speech, and the heaviest things off – those that keep a
lot in memory (offline Wikipedia's index) or work without being spoken to
(listening to the room). Measured on 5 Dec 2026: the speech models are by far
the biggest part of Emkay's memory (~700 MB at the first tap with Røst); every
other skill keeps under 0.5 MB, offline Wikipedia ~48 MB.

The profile is chosen at the first start (for_device) and kept in the user
mycroft.conf as emkay.profile; the listening icon's menu shows it and
switches it (apply, then the page starts again). ?profile=light|full in the
address chooses one too (tests, or anyone who wants to try).

Emkay Light:
  - hears with the light STT model where the language has one
  - speaks with the browser's own voice where one for the language is on
    the device (nothing leaves it), else with Piper as before
  - doesn't load HEAVY_SKILLS, and doesn't listen to the room (ROOM_LISTENERS)
Switching back to the full Emkay takes exactly that back.
"""
import os

LIGHT = "light"
FULL = "full"

#: skills that keep more than ~10 MB: not loaded on Emkay Light. (Hygge,
#: the screensaver, was here for keeping the device busy when nobody asks;
#: from 0.2.0 it shows only Emkay's clock on Emkay Light, drawn once a
#: second – defaults v22 takes it off the list on the devices it was on)
HEAVY_SKILLS = ("ovos-skill-wiki-offline.emkay-voice",)
#: the screensaver, on Emkay Light too from defaults v22
HYGGE = "ovos-skill-hygge.emkay-voice"
#: audio transformers that work between wake words, all the time
ROOM_LISTENERS = ("ovos-audio-transformer-plugin-overheard-manners",
                  "ovos-audio-transformer-plugin-autovolume",
                  "ovos-audio-transformer-plugin-noise-level")
#: the browser's own voices (speechSynthesis, #152)
BROWSER_TTS = "ovos-tts-plugin-browser"


def for_device() -> str:
    """The profile for this device, from what the page told the worker.

    navigator.deviceMemory (EMKAY_DEVICE_MEMORY): Chrome rounds it down to a
    power of two and stops at 8, so a 6 GB phone says 4 – under 8 is Emkay
    Light. Safari and Firefox say nothing: then a phone or tablet
    (EMKAY_DEVICE_MOBILE) is Emkay Light, since Safari gives a tab even less
    than Chrome does, and a computer is the full Emkay. ?profile= wins."""
    force = os.environ.get("EMKAY_PROFILE_FORCE")
    if force in (LIGHT, FULL):
        return force
    mem = os.environ.get("EMKAY_DEVICE_MEMORY")
    if mem:
        try:
            return LIGHT if float(mem) < 8 else FULL
        except ValueError:
            pass
    return LIGHT if os.environ.get("EMKAY_DEVICE_MOBILE") else FULL


def current() -> str:
    """The profile in the user mycroft.conf ("" before the first start chose one)."""
    from .boot import read_user_config
    return (read_user_config().get("emkay") or {}).get("profile") or ""


def _local_voice(lang: str) -> bool:
    """Whether the browser has a voice for `lang` on the device (EMKAY_LOCAL_VOICES)."""
    have = [l.lower().replace("_", "-") for l in os.environ.get("EMKAY_LOCAL_VOICES", "").split(",") if l]
    want = (lang or "en-US").lower()
    return any(l == want or l.split("-")[0] == want.split("-")[0] for l in have)


def apply(profile: str) -> str:
    """Make this Emkay `profile` in the user mycroft.conf; the profile now.
    Takes effect at the next start (the page starts again after a switch)."""
    from ovos_config import Configuration
    from .boot import read_user_config, _write_whole_user_config, LOCAL_STT, LOCAL_TTS
    profile = LIGHT if profile == LIGHT else FULL
    cfg = Configuration()
    user = read_user_config()
    emkay = user.setdefault("emkay", {})
    emkay["profile"] = profile
    skills = user.setdefault("skills", {})
    blacklisted = list(skills.get("blacklisted_skills",
                                  cfg.get("skills", {}).get("blacklisted_skills", [])))
    room = user.setdefault("listener", {}).setdefault("audio_transformers", {})
    stt = user.setdefault("stt", {})
    tts = user.setdefault("tts", {})
    tts_module = tts.get("module") or cfg.get("tts", {}).get("module")
    if profile == LIGHT:
        blacklisted += [s for s in HEAVY_SKILLS if s not in blacklisted]
        for name in ROOM_LISTENERS:
            room.pop(name, None)
        stt.setdefault(LOCAL_STT, {})["light"] = True
        # only Emkay's own voice is swapped, never one the user chose
        if tts_module == LOCAL_TTS and _local_voice(cfg.get("lang", "en-US")):
            tts["module"] = BROWSER_TTS
            emkay["profile_voice"] = True
    else:
        blacklisted = [s for s in blacklisted if s not in HEAVY_SKILLS]
        for name in ROOM_LISTENERS:
            room.setdefault(name, {})
        if isinstance(stt.get(LOCAL_STT), dict):
            stt[LOCAL_STT].pop("light", None)
        if emkay.pop("profile_voice", None) and tts_module == BROWSER_TTS:
            tts["module"] = LOCAL_TTS
    skills["blacklisted_skills"] = blacklisted
    _write_whole_user_config(user)
    Configuration.reload()
    print(f"[emkay] profile: {profile}")
    return profile
