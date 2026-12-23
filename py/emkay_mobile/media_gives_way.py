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

#: "play" as people say it where OCP only has another form of the word, and the
#: form it has. What follows can be anything, as in OCP's own sentences.
SAYS_PLAY = {
    "de": ("spiel|spiel mir|spiele mir", "spiele"),
    "es": ("reproduce|toca|tócame|ponme a sonar|pon a sonar", "reproducir"),
    "fr": ("joue|joue-moi|joue moi", "joue"),
    "gl": ("reproduce|toca|tócame", "reproducir"),
    "nl": ("draai", "speel"),
    "pt-br": ("toca|toca aí|reproduz|reproduza", "toque"),
}

#: "put on", which can be music, a lamp or a timer: only when OCP's next stage
#: finds words for media after it. On its own that stage takes "can you hear me".
SAYS_PUT = {
    "ca": ("posa|posa'm", "toca"),
    "da": ("sæt", "spil"),
    "de": ("mach|leg", "spiele"),
    "en": ("put on", "play"),
    "es": ("pon|ponme", "reproducir"),
    "eu": ("jarri|ipini", "erreproduzitu"),
    "fr": ("mets|mets-moi|lance|passe|passe-moi", "joue"),
    "gl": ("pon|ponme", "reproducir"),
    "it": ("metti|mettimi", "riproduci"),
    "nl": ("zet", "speel"),
    "pt": ("põe|põe-me|coloca|coloque|bota|mete", "toca"),
    "pt-br": ("põe|põe-me|coloca|coloque|bota|mete", "toque"),
}
#: what "sæt … på" and "mach … an" leave behind once the verb is another
ON = {"da": "på", "de": "an|auf", "nl": "op|aan"}
#: "when does the film start", "quand démarre le film", "wanneer start de film":
#: OCP has "start {query}" anywhere in a sentence, but this asks for a time
ASKS_WHEN = re.compile(
    r"(?:(?:tell me|dis-moi|dimmi|dime|digues-me|diz-me|sag mir|fortæl mig|zeg me|säg mig)\s+)?"
    r"(?:when|when's|what time|wann|um wie viel uhr|hvornår|hvad tid|när|wanneer|hoe laat|quand|à quelle heure|"
    r"cuándo|a qué hora|cando|a que horas?|quan|a quina hora|quando|a che ora|noiz|zer ordutan)\b", re.I)
#: the sound itself is the volume's
VOLUME = (r"volum\w*|bolumen\w*|lautstärke|lydstyrken?|lyden|ljudet|den ton|le son|het geluid|el so|el sonido|"
          r"o som|o son|soinua|the sound")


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


def _for(table: dict, lang: str):
    lang = str(lang).lower()
    return table.get(lang) or table.get(lang.split("-")[0])


def _asked_another_way(ocp, utterances, lang, message):
    """The sentence as OCP has it: "spiele etwas jazz" for "spiel etwas jazz",
    "riproduci la radio" for "metti la radio". None if it doesn't ask for media (#440)."""
    said = utterances[0].lower().strip()
    if re.search(rf"\b(?:{VOLUME})\b", said):
        return None
    for table in (SAYS_PLAY, SAYS_PUT):
        form = _for(table, lang)
        asks = form and re.match(rf"(?:{form[0]})\s+(?=\S)", said)
        if not asks:
            continue
        if table is SAYS_PUT and not ocp.match_medium(utterances, lang, message):
            return None
        what = said[asks.end():]
        if table is SAYS_PUT and _for(ON, lang):
            what = re.sub(rf"\s+(?:{_for(ON, lang)})$", "", what)
        return f"{form[1]} {what}"
    return None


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
        if ASKS_WHEN.match(utterances[0].strip(" ¿")):
            return None
        found = original(self, utterances, lang, message)
        asked = [utterances[0].lower()]
        if found is None:
            try:
                other = _asked_another_way(self, utterances, lang, message)
                found = original(self, [other], lang, message) if other else None
            except Exception as e:      # the other skills must not lose it on this
                print(f"[emkay] could not look for media in the sentence: {e!r}")
            if found is not None:
                found.utterance = utterances[0]
                asked.append(other)
        # pause, next, resume …: OCP's own words
        if found is None or not str(found.match_type).endswith(":play"):
            return found
        try:
            padatious = _padatious()
            for said in asked if padatious else ():
                skill = padatious.calc_intent([said], lang, message)
                if skill and skill.conf >= WORD_FOR_WORD and knows_it(said, skill.matches):
                    print(f"[emkay] not the media player's: {skill.name} has the sentence")
                    # in its own form nobody else may guess at it: "spiel yatzy" for "spiele yatzy"
                    return None if said == asked[0] else padatious.match_high([said], lang, message)
        except Exception as e:      # playing must not fail on this
            print(f"[emkay] could not ask the skills before playing: {e!r}")
        return found

    match_high._gives_way = True
    OCPPipelineMatcher.match_high = match_high
