"""The media player gives way to a skill that has the sentence (#433).

OCP comes before Padatious in the pipeline, as ovos-installer sets it up, and
its own sentences are "play {query}" and "start {query}". So it also took
"start karaoke", "when does Emil start on Monday" and, where the word for
"play" also means "put", "metti latte nella lista della spesa" – and often
played the news.

Moving OCP after Padatious instead gives all music to the first skill with a
wide open "play {something}": with the adventures installed, "play some jazz"
started one.

So OCP stays where it is, but when it would play something, Padatious is asked
too. The skill gets the sentence if it knows more of it than one word: "start
some breathing exercises" is the exercise coach's, word for word, and in
"metti {item} nella lista della spesa" most of it is the list's. In "play
{adventure}" for "play some jazz" only the verb is, and it stays music.
"""
import re

#: Padatious is this sure only of a sentence a skill has word for word, slots
#: aside. A guess isn't enough: it takes "start playing music" for an alarm
WORD_FOR_WORD = 0.999


def _words(text) -> list:
    """Words and single digits: Padatious gives "p3" back as "p 3"."""
    return re.findall(r"[^\W\d_]+|\d", str(text).lower())


def knows_it(utterance: str, slots: dict) -> bool:
    """Does the skill's sentence have more than one word of its own, beside its {slots}?"""
    own = _words(utterance)
    for key, value in (slots or {}).items():
        if key in ("utterance", "utterances", "lang") or not isinstance(value, str):
            continue
        for word in _words(value):
            if word in own:
                own.remove(word)
    return len(own) > 1


def _padatious():
    from . import boot
    service = getattr(getattr(boot, "_manager", None), "intents", None)   # IntentService
    plugins = getattr(service, "pipeline_plugins", None) or {}
    return plugins.get("ovos-padatious-pipeline-plugin")


def install():
    """Wrap OCP's match_high, once. Its class, so an OCP loaded again has it too."""
    try:
        from ocp_pipeline.opm import OCPPipelineMatcher
    except ImportError:
        return
    original = OCPPipelineMatcher.match_high
    if getattr(original, "_gives_way", False):
        return

    def match_high(self, utterances, lang, message=None):
        found = original(self, utterances, lang, message)
        # pause, next, resume …: OCP's own words
        if found is None or not str(found.match_type).endswith(":play"):
            return found
        try:
            padatious = _padatious()
            skill = padatious and padatious.calc_intent([u.lower() for u in utterances], lang, message)
            if skill and skill.conf >= WORD_FOR_WORD and knows_it(utterances[0], skill.matches):
                print(f"[emkay] not the media player's: {skill.name} has the sentence")
                return None
        except Exception as e:      # playing must not fail on this
            print(f"[emkay] could not ask the skills before playing: {e!r}")
        return found

    match_high._gives_way = True
    OCPPipelineMatcher.match_high = match_high
