"""The teachers loaded when first needed (py/emkay_mobile/lazy_teachers.py, #275),
outside the browser: a SkillManager stand-in, the real teacher pipeline from
ovos-teacher-core (>= 0.1.0a43, its catalogue) and a teacher that announces
itself when it is loaded.

  python3 tools/probes/lazy_teachers.py      (needs ovos-teacher-core and ovos-utils)
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "py"))

from ovos_bus_client.message import Message
from ovos_utils.fakebus import FakeBus
from ovos_teacher_core.pipeline import TeacherPipeline

from emkay_mobile import lazy_teachers

MATH = "ovos-skill-math-teacher.emkay-voice"
BODY = "ovos-skill-body-teacher.emkay-voice"


class Manager:
    """What lazy_teachers uses of ovos-core's SkillManager."""

    def __init__(self, bus):
        self.bus, self.plugin_skills = bus, {}

    @property
    def blacklist(self):
        return ["something-blacklisted"]

    def _load_plugin_skill(self, sid, plugin):
        self.plugin_skills[sid] = plugin
        if sid == MATH:     # the teacher announces itself when it starts
            self.bus.emit(Message("ovos.teacher.announce", {"teacher_id": "math", "skill_id": MATH, "langs": {
                "da-DK": {"subject": ["matematik"], "topics": {"fractions": ["brøker"]}}}}))
        return object()

    def _unload_plugin_skill(self, sid):
        self.plugin_skills.pop(sid, None)


def check(light=False):
    bus = FakeBus()
    said, asked_again, trained = [], [], []
    bus.on("speak", lambda m: said.append(m.data["meta"]["dialog"]))
    bus.on("recognizer_loop:utterance", lambda m: asked_again.append(m.data["utterances"][0]))
    bus.on("mycroft.skills.train", lambda m: trained.append(1))
    manager = Manager(bus)
    installed = {MATH: "math-plugin", BODY: "body-plugin", "ovos-skill-reading-teacher.emkay-voice": "r"}
    later = []
    lazy = lazy_teachers.LazyTeachers(manager, bus, "da-DK", light=light,
                                      later=later.append, find=lambda: installed).setup()
    # put off: the installed teachers the catalogue knows, but not the guarded body teacher
    assert lazy.deferred == {MATH, "ovos-skill-reading-teacher.emkay-voice"}, lazy.deferred
    assert set(manager.blacklist) == {"something-blacklisted", MATH, "ovos-skill-reading-teacher.emkay-voice"}
    pipeline = TeacherPipeline(bus=bus, config={"wait_reply": 0.3})

    m = pipeline.match_high(["lær mig brøker"], "da-DK")
    assert m.match_type == "ovos-teacher-pipeline.missing", m.match_type
    bus.emit(Message(m.match_type, m.match_data))
    assert said == ["catalog_loading"], said           # said before it loads
    assert MATH not in manager.plugin_skills and len(later) == 1
    later.pop()()                                      # the page's event loop, a moment later
    assert MATH in manager.plugin_skills and trained
    assert asked_again == ["lær mig brøker"], asked_again
    assert MATH not in manager.blacklist
    # now the teacher is here: the pipeline sends it straight there
    assert pipeline.match_high(["lær mig brøker"], "da-DK").match_type == "ovos.teacher.math.request"
    return manager, lazy


def check_light():
    manager, lazy = check(light=True)
    lazy.load("ovos-skill-reading-teacher.emkay-voice")
    # one put-off teacher at a time on Emkay Light: maths is unloaded and put off again
    assert MATH not in manager.plugin_skills and MATH in lazy.deferred
    assert "ovos-skill-reading-teacher.emkay-voice" in manager.plugin_skills


def check_only_asking():
    """ovos.teacher.load with "check": installed, and nothing is loaded."""
    bus = FakeBus()
    manager = Manager(bus)
    later, replies = [], []
    lazy = lazy_teachers.LazyTeachers(manager, bus, "da-DK", later=later.append,
                                      find=lambda: {MATH: "math-plugin"}).setup()
    bus.on("ovos.teacher.load.response", lambda m: replies.append(m.data["status"]))
    bus.emit(Message("ovos.teacher.load", {"teacher_id": "math", "skill_id": MATH, "check": True}))
    assert replies == ["installed"] and later == [] and MATH in lazy.deferred


def check_setting():
    assert lazy_teachers.enabled({}, light=False)
    assert not lazy_teachers.enabled({"emkay": {"lazy_teachers": False}}, light=False)
    assert lazy_teachers.enabled({"emkay": {"lazy_teachers": False}}, light=True)


if __name__ == "__main__":
    check()
    check_light()
    check_only_asking()
    check_setting()
    print("lazy teachers: ok")
