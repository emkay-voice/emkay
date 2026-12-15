"""Buttons for a question a skill asks out loud.

A skill that asks with ask_yesno or ask_selection and shows nothing itself
gets its answers on the screen too: Yes and No, or the choices, as buttons
(the GUI-1 templates SYSTEM_confirm and SYSTEM_select, which ovos-gui-web
draws). A tap answers as if it was said: the answer goes to ovos-core as
the user's utterance, where get_response takes it. The buttons only show
when nothing else is on the screen – a skill's own page, a game board, a
recipe stay as they are – and they go when the question is answered,
not answered in time, or the skill asks something else.

    asking.start(bus, gui.client().ns_manager)
"""
from ovos_bus_client.message import Message

NAMESPACE = "emkay.ask"

#: what counts as nothing on the screen: the face, the resting screen and
#: the screensavers
QUIET = {"skill-ovos-homescreen.openvoiceos", "ovos-skill-homescreen.openvoiceos",
         "ovos-skill-hygge.emkay-voice", "ovos-skill-photo-frame.emkay-voice"}

#: Yes and No, said as the yes/no solver understands them, per language
YES_NO = {
    "en": ("Yes", "No"), "da": ("Ja", "Nej"), "de": ("Ja", "Nein"), "fr": ("Oui", "Non"),
    "it": ("Sì", "No"), "es": ("Sí", "No"), "gl": ("Si", "Non"), "ca": ("Sí", "No"),
    "eu": ("Bai", "Ez"), "pt": ("Sim", "Não"), "nl": ("Ja", "Nee"), "sv": ("Ja", "Nej"),
    "nb": ("Ja", "Nei"), "no": ("Ja", "Nei"),
}

_bus = None
_ns = None
_shown = False
_lang = "en-US"


def _screen_is_quiet() -> bool:
    """True when no skill shows a page of its own."""
    try:
        active = [n.skill_id for n in (_ns.active_namespaces or [])]
    except Exception:       # noqa: BLE001 – an ovos-gui without the list: no buttons
        return False
    idle = getattr(_ns, "idle_display_skill", None)
    return all(skill == idle or skill in QUIET or skill == NAMESPACE for skill in active)


def _show(template: str, data: dict, lang: str):
    global _shown, _lang
    from .browser import can_wait
    # without a call stack that can wait, get_response does not wait for the
    # answer (browser.py): the buttons would only flash
    if not can_wait() or not _screen_is_quiet():
        return
    _lang = lang or "en-US"
    from ovos_bus_client.apis.gui import GUIInterface
    gui = GUIInterface(NAMESPACE, bus=_bus)
    for key, value in data.items():
        gui[key] = value
    gui.show_page(template, override_idle=True)
    _shown = True


def _hide():
    global _shown
    if not _shown:
        return
    _shown = False
    from ovos_bus_client.apis.gui import GUIInterface
    GUIInterface(NAMESPACE, bus=_bus).release()


def _answer(text: str):
    """A tap: said, as far as ovos-core and get_response know."""
    _hide()
    if text:
        _bus.emit(Message("recognizer_loop:utterance", {"utterances": [text], "lang": _lang},
                          {"source": "emkay.ask", "destination": ["skills"]}))


def _wrap_yesno(original):
    def ask_yesno(self, prompt, data=None):
        yes, no = YES_NO.get(str(self.lang or "en").split("-")[0].lower(), YES_NO["en"])
        question = _text(self, prompt, data)
        _show("SYSTEM_confirm", {"question": question, "yes_label": yes, "no_label": no}, self.lang)
        try:
            return original(self, prompt, data)
        finally:
            _hide()
    return ask_yesno


def _wrap_selection(original):
    def ask_selection(self, options, dialog="", data=None, min_conf=0.65, numeric=False, num_retries=-1):
        if isinstance(options, list) and len(options) > 1:
            items = [{"label": str(o), "value": str(o)} for o in options]
            prompt = _text(self, dialog, data)
            _show("SYSTEM_select", {"prompt": prompt, "items": items}, self.lang)
        try:
            return original(self, options, dialog, data, min_conf, numeric, num_retries)
        finally:
            _hide()
    return ask_selection


def start(bus, ns_manager):
    """Wrap ask_yesno and ask_selection, and hear the taps."""
    global _bus, _ns
    _bus, _ns = bus, ns_manager
    from ovos_workshop.skills.ovos import OVOSSkill
    if not getattr(OVOSSkill.ask_yesno, "_emkay", False):
        OVOSSkill.ask_yesno = _wrap_yesno(OVOSSkill.ask_yesno)
        OVOSSkill.ask_yesno._emkay = True
        OVOSSkill.ask_selection = _wrap_selection(OVOSSkill.ask_selection)
        OVOSSkill.ask_selection._emkay = True
    # ovos-gui turns a page's event into "<namespace>.<event>"
    yes_no = lambda m: _answer(_said_yes_no((m.data or {}).get("answer")))
    bus.on(f"{NAMESPACE}.confirm", yes_no)
    bus.on(f"{NAMESPACE}.select", lambda m: _answer(str((m.data or {}).get("value") or "")))
    # a new sentence (said or typed) or stop: the buttons have had their turn
    bus.on("recognizer_loop:utterance", lambda m: (m.context or {}).get("source") != "emkay.ask" and _hide())
    bus.on("mycroft.stop", lambda m: _hide())


def _text(skill, dialog, data) -> str:
    """The question as it is said: a dialog rendered, or the sentence given."""
    if not dialog:
        return ""
    try:
        renderer = skill.dialog_renderer
        if renderer and dialog in renderer.templates:
            return renderer.render(dialog, data or {})
    except Exception:       # noqa: BLE001
        pass
    return str(dialog) if " " in str(dialog) else ""


def _said_yes_no(answer) -> str:
    yes, no = YES_NO.get(_lang.split("-")[0].lower(), YES_NO["en"])
    if answer is True:
        return yes
    if answer is False:
        return no
    return ""
