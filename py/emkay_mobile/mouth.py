"""The mouth from the sounds a voice made (#499, #503).

A voice that can tell how long each sound lasts (phoonnx, with its durations
as an output: web/onnx-split.js) gives [(sound, seconds), ...] in IPA. Each
sound becomes one of the face's seven mouths, Mycroft's viseme codes, the same
as ovos-gui-web, a Mark II and the house draw:

    0 open          1 small tall oval   2 round O      3 half open
    4 closed        5 lip on teeth      6 small round

A voice that can't tell keeps speech.text_visemes, which spreads the letters
over the sentence.

The message is ovos-audio's: enclosure.mouth.viseme_list with pairs of
[code, seconds from the start to where that mouth ends]. Next to them go the
sounds themselves, "phonemes": pairs of [IPA, end] on the sounds' own times.
The sounds are the same the world over, so a face that can draw more than
seven mouths chooses its own for them, and its own timing (ovos-gui-web). The
codes are what they always were, so a face that only knows 0-6 draws the same
mouths as before.

The codes get a real mouth's timing: each mouth starts LEAD before its sound,
and a short sound is held MIN_HOLD, long enough for a face that eases 45 ms
between mouths to reach its shape.
"""
import unicodedata

#: the groups of sounds -> Mycroft's code. The codes are the ones these sounds had before (#499)
CODE = {
    "open": "0",          # a
    "open_mid": "0",      # ɛ æ: not as open as a
    "wide": "3",          # i e: the lips spread
    "relaxed": "3",       # ə and most consonants: a little open
    "tongue": "3",        # θ ð: the tongue between the teeth
    "pushed": "3",        # ʃ ʒ: rounded and pushed forward
    "round": "2",         # o ø
    "small_round": "6",   # u y w
    "closed": "4",        # b m p, and the rest between words
    "lip_teeth": "5",     # f v
}

#: sound (IPA) -> mouth. What is not here is a consonant: relaxed
MOUTH = {
    **dict.fromkeys("aɑʌɐh", "open"),
    **dict.fromkeys("æɛε", "open_mid"),
    **dict.fromkeys("iɪe", "wide"),
    **dict.fromkeys("əɘɨ", "relaxed"),
    **dict.fromkeys("θð", "tongue"),
    **dict.fromkeys("ʃʒɕʑ", "pushed"),
    **dict.fromkeys("oɔøœɒɶɵɹ", "round"),
    **dict.fromkeys("uʊyʏʉɯw", "small_round"),
    **dict.fromkeys("bpmɓ", "closed"),
    **dict.fromkeys("fvʋɱ", "lip_teeth"),
}

#: not a mouth of their own: stress, stød, length and the gap between words keep the mouth before
KEEP = set("ˈˌʔːˑ‿ ")
REST = "closed"
#: a sound longer than this is the silence after the sentence in it too: the mouth closes after HOLD
LONGEST = 0.35
HOLD = 0.25
#: a mouth starts this long before its sound, as a real one does
LEAD = 0.04
#: a mouth is held at least this long: with the face's 45 ms ease it gets about 80 % of the way
MIN_HOLD = 0.07
#: held mouths may run this far behind their sounds; a short sound after that is left out to catch up
DRIFT = 0.06


def mouth_of(sound: str):
    """The mouth (a name) of one sound, or None: keep the one before."""
    for ch in sound or "":
        if ch in KEEP:
            continue
        kind = unicodedata.category(ch)
        if kind in ("Mn", "Lm"):              # combining marks and modifiers (ʰ ʲ ̃): part of the sound before
            continue
        if kind.startswith("P") or kind.startswith("Z"):   # . , ? ! and the like: a pause
            return REST
        return MOUTH.get(ch, "relaxed")
    return None


def _spans(timeline):
    """[(sound, seconds), ...] -> [[name, start, end], ...] on the sounds' own times, a mouth per run."""
    out, t, last = [], 0.0, REST

    def add(name, start, end):
        if out and out[-1][0] == name:
            out[-1][2] = end
        else:
            out.append([name, start, end])

    for sound, seconds in timeline:
        seconds = max(0.0, float(seconds))
        if not seconds:
            continue
        name = REST if sound == "" else mouth_of(sound)   # "" is a silence (a break in SSML)
        name = last if name is None else name
        if name != REST and seconds > LONGEST:
            add(name, t, t + HOLD)
            add(REST, t + HOLD, t + seconds)
            name = REST
        else:
            add(name, t, t + seconds)
        t += seconds
        last = name
    return out


def _timed(spans, rest=REST):
    """Each mouth LEAD before its sound, and held at least MIN_HOLD. Held mouths push the next
    one later, at most DRIFT; a short one that would start later than that is left out. The
    first starts with the audio and the last ends with it."""
    if not spans:
        return []
    end = spans[-1][2]
    last = len(spans) - 1
    out = []
    for i, (name, sound, stop) in enumerate(spans):
        start = max(0.0, sound - LEAD) if i else 0.0
        stop = end if i == last else max(start, stop - LEAD)
        if out and out[-1][2] > start:                 # the one before is held into this one
            if i != last and out[-1][2] - sound > DRIFT + 1e-9:
                continue                               # too far behind its sound: leave it out
            start = out[-1][2]
        if i != last and not (i == 0 and name == rest):   # the face starts closed: nothing to reach
            stop = min(max(stop, start + MIN_HOLD), end)
        if stop <= start and i != last:
            continue                                   # nothing left of it
        if out and out[-1][0] == name:
            out[-1][2] = max(out[-1][2], stop)
        else:
            out.append([name, start, max(start, stop)])
    out[-1][2] = end
    return out


def _pairs(timed, key):
    out = []
    for name, _start, end in timed:
        value = key(name)
        if out and out[-1][0] == value:
            out[-1][1] = round(end, 3)
        else:
            out.append([value, round(end, 3)])
    return out


def phonemes(timeline):
    """[(sound, seconds), ...] -> [[IPA, end], ...]: the sounds next to the codes, on their own times.

    Stress, stød and length go with the sound they belong to ("ˈœː"), a pause or a break is "",
    and a sound without length is left out."""
    out, t = [], 0.0
    held = ""                       # stress before a sound: it goes with the next one
    for sound, seconds in timeline:
        seconds = max(0.0, float(seconds))
        sound = "" if mouth_of(sound) == REST and not any(c in MOUTH for c in sound or "") else (sound or "").strip()
        if sound and all(c in KEEP or unicodedata.category(c) in ("Mn", "Lm") for c in sound):
            if out and out[-1][0] and not sound.startswith(("ˈ", "ˌ")):
                out[-1][0] += sound              # length, stød: part of the sound before
                out[-1][1] = round(t + seconds, 3)
                t += seconds
                continue
            held += sound                        # stress: its time is the next sound's too
            t += seconds
            continue
        elif sound:
            sound, held = held + sound, ""
        t += seconds
        if not seconds:
            continue
        if out and out[-1][0] == "" and sound == "":
            out[-1][1] = round(t, 3)
        else:
            out.append([sound, round(t, 3)])
    return out


def visemes(timeline):
    """[(sound, seconds), ...] -> [[code, end], ...] for enclosure.mouth.viseme_list, timed on the codes."""
    codes = []
    for name, start, end in _spans(timeline):
        code = CODE[name]
        if codes and codes[-1][0] == code:
            codes[-1][2] = end
        else:
            codes.append([code, start, end])
    return _pairs(_timed(codes, rest=CODE[REST]), lambda code: code)
