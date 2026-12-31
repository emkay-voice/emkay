"""m2v's prototypes: a sentence nearest to an intent its context hides is nobody's (#483).

M2V_LOW (boot.py) compares a sentence with every skill's own sentences and
takes the nearest one whose context allows it. When the nearest of all is an
intent that needs a context it doesn't have, the sentence still belongs to
that intent, and the next one along is a guess. Awake, "wake up please" is
closest to naptime's wake_up (0.938), which only counts while asleep, and went
to alerts' create_alarm (0.914); the Dutch "word eens wakker" went to the
kiosk's keep_awake_on.

Here such a sentence gets no match from m2v's prototypes, and goes on down
the pipeline as before #473. Only the context gate counts: an intent left out
for another reason (a blacklist, disabled in the session) still gives way to
the next. Meant for ovos-m2v-pipeline itself.
"""


def install():
    """Into ovos-m2v-pipeline's prototype matching. Safe to call more than
    once; nothing happens without the pipeline."""
    try:
        from ovos_bus_client.session import SessionManager
        from ovos_m2v_pipeline import Model2VecIntentPipeline
        from ovos_m2v_pipeline.matching import PrototypeMatcher
        from ovos_spec_tools.context import gate_satisfied
    except ImportError:
        return
    if getattr(PrototypeMatcher.candidates, "_nearest", False):
        return
    candidates, match = PrototypeMatcher.candidates, Model2VecIntentPipeline._match

    def _candidates(self, utterance, message=None, lang=None):
        self.nearest = None
        for found in candidates(self, utterance, message, lang):
            if self.nearest is None:
                self.nearest = found
            yield found

    def _match(self, utterance, message=None, lang=None):
        hits = match(self, utterance, message, lang)
        first = next(hits, None)
        if first is None:
            return
        nearest = getattr(self._matcher, "nearest", None)
        if nearest and nearest[1] != first[1]:
            skill_id, label, _ = nearest
            record = self._labels.get(label)
            gate = record.gate if record else None
            if gate is not None:
                context = SessionManager.get(message).intent_context or {}
                if not gate_satisfied(context, *gate, owner_id=skill_id):
                    return
        yield first
        yield from hits

    _candidates._nearest = True
    PrototypeMatcher.candidates = _candidates
    Model2VecIntentPipeline._match = _match
