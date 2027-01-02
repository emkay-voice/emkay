"""The mouth from the sounds a voice made (#499, #503, #503).

A voice that can tell how long each sound lasts (phoonnx, with its durations
as an output: web/onnx-split.js) gives [(sound, seconds), ...] in IPA. Each
sound becomes a named viseme, and each name has the Mycroft viseme code that
a Mark II, the house and any face that knows only 0-6 draws:

    name          the mouth                              code   sounds, for example
    rest          closed, at rest                          4    a pause
    closed        the lips pressed together                4    p b m
    lip_teeth     the lower lip to the upper teeth         5    f v ʋ
    tongue        the tongue between the teeth             3    θ ð
    pushed        rounded and pushed forward               3    ʃ ʒ tʃ dʒ ɕ
    teeth         the teeth together, lips a little apart  3    s z
    tongue_up     the tongue tip up behind the teeth       3    t d n l r
    relaxed       a little open                            3    k g ŋ h ʁ
    wide          the lips spread                          3    i ɪ e j
    mid           half open                                0    ɛ ə ʌ
    open          wide open                                0    a ɑ æ
    round         rounded                                  2    o ɔ ø œ
    small_round   small and round, pushed forward          6    u ʊ y w ɹ

The set follows the 15 visemes of MPEG-4 and Oculus (sil, PP, FF, TH, CH, SS,
DD/nn, kk, ih, E, aa, oh, ou) and Preston Blair's names (MBP, FV, L, E, AI, O,
U/WQ), with DD and nn as one mouth and the vowels by height and rounding.

A sound's name comes from its distinctive features (phonematcher's table,
from PanPhon), not from a list of letters: rounding, height, lips, teeth,
tongue blade. So an allophone or a sound with a diacritic (ð̞, ɐ̯, tʰ, ʊ̃)
gets the mouth of what it is, in every language.

The message is ovos-audio's enclosure.mouth.viseme_list: "visemes", pairs of
[code, seconds from the start to where that mouth ends], as always, and next
to them "viseme_names", pairs of [name, end]. Both get a real mouth's timing:
each mouth starts LEAD before its sound, and a short one is held MIN_HOLD,
long enough for a face that eases 45 ms between mouths to reach its shape.

A voice that can't tell keeps speech.text_visemes, which spreads the letters
over the sentence.
"""
import unicodedata
from functools import lru_cache

#: each named viseme -> Mycroft's code, for a face that draws only 0-6
CODE = {
    "rest": "4",
    "closed": "4",
    "lip_teeth": "5",
    "tongue": "3",
    "pushed": "3",
    "teeth": "3",
    "tongue_up": "3",
    "relaxed": "3",
    "wide": "3",
    "mid": "0",
    "open": "0",
    "round": "2",
    "small_round": "6",
}
NAMES = tuple(CODE)

#: stress, stød, length, the joiners and the gap between words: no mouth of their own
KEEP = set("ˈˌʔːˑ‿ ‍‌")
#: marks that belong to the next sound, not the one before
BEFORE = set("ˈˌ")
TIES = set("͜͡")
REST = "rest"
#: a sound longer than this is the silence after the sentence in it too: the mouth closes after HOLD
LONGEST = 0.35
HOLD = 0.25
#: a mouth starts this long before its sound, as a real one does
LEAD = 0.04
#: a mouth is held at least this long: with the face's 45 ms ease it gets about 80 % of the way
MIN_HOLD = 0.07
#: held mouths may run this far behind their sounds; a short sound after that is left out to catch up
DRIFT = 0.06


def _mark(ch: str) -> bool:
    """A combining mark, a modifier letter (ʰ ʲ ʷ ̃ ̞) or a tie bar: part of the sound it touches."""
    return unicodedata.category(ch) in ("Mn", "Lm") or ch in TIES


def _pause(ch: str) -> bool:
    kind = unicodedata.category(ch)
    return ch not in KEEP and (kind.startswith("P") or kind.startswith("Z"))


@lru_cache(maxsize=1024)
def name_of(sound: str):
    """The named viseme of one sound (IPA), or None for stress, stød and length: keep the one before.
    "" and punctuation are the rest."""
    if not sound:
        return REST
    if any(_pause(ch) for ch in sound):
        return REST
    core = "".join(ch for ch in sound if ch not in KEEP)
    if not core or all(_mark(ch) for ch in core):
        return None
    return _from_features(core)


def _features(segment: str):
    from phonematcher import FEATURES, vectorize_phones
    for attempt in (segment, "".join(ch for ch in segment if not _mark(ch) or ch in TIES), segment[:1]):
        try:
            return dict(zip(FEATURES, vectorize_phones(attempt)))
        except ValueError:
            continue
    return None


def _from_features(segment: str) -> str:
    """The mouth from what the lips, the teeth and the tongue do (phonematcher's feature table)."""
    f = _features(segment)
    if f is None:
        return "relaxed"
    rounded = f["round"] or f["labialized"]
    vowel = f["syl"] or (not f["cons"] and f["son"] and not f["cor"] and not f["lab"])   # a vowel, j, ɐ̯
    if vowel:
        if rounded:
            return "small_round" if f["hi"] else "round"
        if f["lo"]:
            return "open"
        if f["hi"] or (f["front"] and f["h3"] is False):       # i ɪ, and close-mid front e
            return "wide"
        return "mid"
    if f["labialized"] and not f["lab"]:                    # sʷ kʷ: the lips round over it
        return "small_round"
    if f["lab"]:
        if rounded:                                            # w ɥ
            return "small_round"
        if f["cont"] and (f["strid"] or not f["cons"]):        # f v ʋ; β and ɸ stay with the closed lips
            return "lip_teeth"
        return "closed"
    if f["cor"]:
        if f["ant"] and f["distr"] and not f["strid"] and f["cont"]:   # θ ð: the tongue blade at the teeth
            return "tongue"
        if f["strid"] and f["ant"] is False:                   # ʃ ʒ tʃ dʒ ɕ ʑ ʂ
            return "pushed"
        if f["strid"]:                                         # s z ts
            return "teeth"
        if not f["cons"] and not f["lat"]:                     # ɹ ɻ: the lips round with it
            return "small_round"
        return "tongue_up"                                     # t d n l r ɾ
    return "relaxed"                                           # k g ŋ x ʁ h ʔ


def segments(timeline):
    """[(sound, seconds), ...] -> [(segment, seconds), ...]: a voice may give a diacritic, a tie bar or
    a length mark as a sound of its own; it joins the sound it belongs to, and so does its time. Stress
    joins the next sound. "" (a break) stays a sound of its own."""
    out, held, held_t, tie = [], "", 0.0, False
    for sound, seconds in timeline:
        sound, seconds = sound or "", max(0.0, float(seconds))
        if sound and all(ch in BEFORE for ch in sound):
            held, held_t = held + sound, held_t + seconds
            continue
        joins = sound and out and out[-1][0] and not any(_pause(c) for c in out[-1][0]) and (
            tie or all(_mark(c) or (c in KEEP and c not in BEFORE) for c in sound))
        if joins:
            out[-1][0] += sound
            out[-1][1] += seconds
        else:
            out.append([held + sound, seconds + held_t])
            held, held_t = "", 0.0
        tie = bool(sound) and sound[-1] in TIES
    if held and out:
        out[-1][1] += held_t
    return [(s, t) for s, t in out]


def _spans(timeline, key=lambda name: name):
    """[(sound, seconds), ...] -> [[mouth, start, end], ...] on the sounds' own times, a mouth per run."""
    out, t, last = [], 0.0, REST

    def add(mouth, start, end):
        if out and out[-1][0] == mouth:
            out[-1][2] = end
        else:
            out.append([mouth, start, end])

    for sound, seconds in segments(timeline):
        if not seconds:
            continue
        name = name_of(sound)
        name = last if name is None else name
        if name != REST and seconds > LONGEST:
            add(key(name), t, t + HOLD)
            add(key(REST), t + HOLD, t + seconds)
            name = REST
        else:
            add(key(name), t, t + seconds)
        t += seconds
        last = name
    return out


def _timed(spans, rest):
    """Each mouth LEAD before its sound, and held at least MIN_HOLD. Held mouths push the next
    one later, at most DRIFT; a short one that would start later than that is left out. The
    first starts with the audio and the last ends with it."""
    if not spans:
        return []
    end = spans[-1][2]
    last = len(spans) - 1
    out = []
    for i, (mouth, sound, stop) in enumerate(spans):
        start = max(0.0, sound - LEAD) if i else 0.0
        stop = end if i == last else max(start, stop - LEAD)
        if out and out[-1][2] > start:                 # the one before is held into this one
            if i != last and out[-1][2] - sound > DRIFT + 1e-9:
                continue                               # too far behind its sound: leave it out
            start = out[-1][2]
        if i != last and not (i == 0 and mouth == rest):   # the face starts closed: nothing to reach
            stop = min(max(stop, start + MIN_HOLD), end)
        if stop <= start and i != last:
            continue                                   # nothing left of it
        if out and out[-1][0] == mouth:
            out[-1][2] = max(out[-1][2], stop)
        else:
            out.append([mouth, start, max(start, stop)])
    out[-1][2] = end
    return out


def _pairs(timed):
    out = []
    for mouth, _start, end in timed:
        if out and out[-1][0] == mouth:
            out[-1][1] = round(end, 3)
        else:
            out.append([mouth, round(end, 3)])
    return out


def viseme_names(timeline):
    """[(sound, seconds), ...] -> [[name, end], ...]: the named visemes, timed for a mouth."""
    return _pairs(_timed(_spans(timeline), rest=REST))


def visemes(timeline):
    """[(sound, seconds), ...] -> [[code, end], ...]: Mycroft's codes, timed on the codes, so that a
    run of names with the same code is one mouth."""
    return _pairs(_timed(_spans(timeline, key=CODE.get), rest=CODE[REST]))
