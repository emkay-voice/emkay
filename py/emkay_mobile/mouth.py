"""The mouth from the sounds a voice made (#499).

A voice that can tell how long each sound lasts (phoonnx, with its durations
as an output: web/onnx-split.js) gives [(sound, seconds), ...] in IPA. Each
sound becomes one of the face's seven mouths, Mycroft's viseme codes, the
same as ovos-gui-web, a Mark II and the house draw:

    0 open          1 small tall oval   2 round O      3 half open
    4 closed        5 lip on teeth      6 small round

A voice that can't tell keeps speech.text_visemes, which spreads the letters
over the sentence.

The message is ovos-audio's: enclosure.mouth.viseme_list with pairs of
[code, seconds from the start to where that mouth ends].
"""
import unicodedata

#: sound (IPA) -> mouth. What is not here is a consonant: half open (3)
MOUTH = {
    # open: a and the open e
    **dict.fromkeys("aɑæɛεʌɐh", "0"),
    # half open, a little wide: i and the closed e, schwa
    **dict.fromkeys("iɪeəɘɨ", "3"),
    # round: o and ø
    **dict.fromkeys("oɔøœɒɶɵɹ", "2"),
    # small round: u and y, w
    **dict.fromkeys("uʊyʏʉɯw", "6"),
    # closed: b, p, m
    **dict.fromkeys("bpmɓ", "4"),
    # lip on teeth: f, v
    **dict.fromkeys("fvʋɱ", "5"),
}

#: not a mouth of their own: stress, stød, length and the gap between words keep the mouth before
KEEP = set("ˈˌʔːˑ‿ ")
REST = "4"
#: a sound longer than this is the silence after the sentence in it too: the mouth closes after HOLD
LONGEST = 0.35
HOLD = 0.25


def mouth_of(sound: str):
    """The mouth of one sound, or None: keep the one before."""
    for ch in sound or "":
        if ch in KEEP:
            continue
        kind = unicodedata.category(ch)
        if kind in ("Mn", "Lm"):              # combining marks and modifiers (ʰ ʲ ̃): part of the sound before
            continue
        if kind.startswith("P") or kind.startswith("Z"):   # . , ? ! and the like: a pause
            return REST
        return MOUTH.get(ch, "3")
    return None


def visemes(timeline):
    """[(sound, seconds), ...] -> [[code, end], ...] for enclosure.mouth.viseme_list.

    A sound of "" is a silence (a break in SSML)."""
    out, t, last = [], 0.0, REST

    def add(code, end):
        if out and out[-1][0] == code:
            out[-1][1] = round(end, 3)
        else:
            out.append([code, round(end, 3)])

    for sound, seconds in timeline:
        seconds = max(0.0, float(seconds))
        if not seconds:
            continue
        code = REST if sound == "" else mouth_of(sound)
        code = last if code is None else code
        if code != REST and seconds > LONGEST:
            add(code, t + HOLD)
            code = REST
        t += seconds
        add(code, t)
        last = code
    return out
