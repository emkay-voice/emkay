"""Boot a stock ovos-core on an in-process bus.

This is `ovos_core.__main__.main()` without the websocket: the same
SkillManager, IntentService, pipeline plugins and skills, and the same
mycroft.conf layering. The messagebus service is replaced by ovos-utils'
FakeBus, which delivers every message to its handlers in the same process,
because a browser cannot open a server socket.

The page side talks to it through `utterance()`, `emit()` and `bus()`.
"""
import json
import os
import sys
import time

from . import browser, listener, privacy

if sys.platform == "emscripten":
    browser.install()

#: Where the worker unpacks the m2v intent models it fetched from the site,
#: one folder per language (see tools/fetch_m2v_models.py).
M2V_DIR = os.path.expanduser("~/.local/share/emkay-mobile/m2v")

#: Skills that wait for host services a browser does not have: they loop
#: until ovos-audio and ovos-dinkum-listener report ready, which never happens.
UNAVAILABLE_SKILLS = ("ovos-skill-boot-finished.openvoiceos",)
#: skills Emkay has its own version of (defaults v9): ovos-skill-about-emkay
#: answers ovos-skill-personal's questions as Emkay, so the two would compete
REPLACED_SKILLS = ("ovos-skill-personal.openvoiceos",)
#: skills that cannot work in a browser yet (defaults v10): they ask public
#: translation servers that do not allow a web page to read them (CORS), and
#: Wolfram Alpha needs an app id. Asked in turn by common query and the
#: fallbacks, each would add seconds to every unanswered question.
BROWSERLESS_SKILLS = ("ovos-skill-ddg.openvoiceos", "ovos-skill-wolfie.openvoiceos")
#: skills from ovos-core's default groups that make no sense in a browser
#: (defaults v12), tried in Emkay on 2026-11-17:
#: - speedtest: speedtest.net cannot be measured from a web page ("there was
#:   an error")
#: - audio-recording, dictation: they record to files on the device, which
#:   a browser user cannot reach; dictation also takes every sentence until
#:   "stop dictation", and Emkay shows each as unanswered meanwhile
#: - ip: a web page cannot see the device's network address
#: - diagnostics: needs psutil, which Pyodide does not have
#: The control panel can take any of them off the list again.
NO_USE_IN_BROWSER = ("ovos-skill-speedtest.openvoiceos", "ovos-skill-audio-recording.openvoiceos",
                     "ovos-skill-dictation.openvoiceos", "ovos-skill-ip.openvoiceos",
                     "ovos-skill-diagnostics.openvoiceos")

#: Emkay's own wake word, "hey M K" (defaults v11): the openWakeWord model
#: trained in emkay-voice/hey-emkay-wakeword, which the site already ships as
#: oww/hey_emkay_v0.1.onnx (tools/fetch_wakeword_models.py). Only offered,
#: not switched on: with this entry in `hotwords`, "hey_emkay" can be chosen
#: as the wake word in the control panel's Voice settings; listener.wake_word
#: stays as it is.
HEY_EMKAY = {"module": "ovos-ww-plugin-openwakeword", "threshold": 0.8, "listen": True}

#: Emkay's own defaults as a device (defaults v13): speech on the device and
#: its own wake word. Speech recognition (Whisper, Røst for Danish) and the
#: voice (OpenVoiceOS' phoonnx, defaults v28) run in the browser, so what is said stays on the device and
#: OpenVoiceOS' public servers are not used for every sentence. Since v15
#: they are not a silent fallback either: while a model downloads, or for a
#: language with no model on the device, Emkay says so and the user may
#: choose the servers (speech.py, servers_meanwhile).
#: Only a setting still at the installer's default is changed; everything
#: can be set back in the control panel.
LOCAL_STT = "ovos-stt-plugin-whisper-browser"
LOCAL_TTS = "ovos-tts-plugin-phoonnx"
#: Emkay's voice before phoonnx (defaults v28 moves it)
PIPER_TTS = "ovos-tts-plugin-piper-browser"
SERVER_STT = "ovos-stt-plugin-server"
SERVER_TTS = "ovos-tts-plugin-server"
EMKAY_WAKE_WORD = "hey_emkay"

#: The intent pipeline ovos-installer writes (defaults v10), so Emkay matches
#: an installed device rather than ovos-config's bare default: it adds
#: common query (knowledge skills compete, e.g. Wikipedia and
#: ovos-skill-wiki-offline). Copied from ovos-installer's
#: ansible/roles/ovos_config/templates/mycroft.conf.j2, November 2026, without
#: its persona stages (defaults v16): Emkay doesn't ship ovos-persona, and
#: installed from the control panel it is put back by the rule
#: (pipeline_place.py).
INSTALLER_PIPELINE = (
    "ovos-stop-pipeline-plugin-high",
    "ovos-converse-pipeline-plugin",
    "ovos-ocp-pipeline-plugin-high",
    "ovos-padatious-pipeline-plugin-high",
    "ovos-m2v-pipeline-high",
    "ovos-fallback-pipeline-plugin-high",
    "ovos-adapt-pipeline-plugin-high",
    "ovos-stop-pipeline-plugin-medium",
    "ovos-adapt-pipeline-plugin-medium",
    "ovos-common-query-pipeline-plugin",
    "ovos-fallback-pipeline-plugin-medium",
    "ovos-fallback-pipeline-plugin-low",
)

#: Version of the one-time defaults below; each step is written once, so a
#: phone set up by an older build gets only the steps it has not had yet.
DEFAULTS_VERSION = 28
#: the package index the control panel searches (defaults v7)
STORE_INDEX = "https://store.emkay.ai"

#: OVOS' own alpha-channel constraints, for what is installed later (the
#: site itself is built from the alpha channel).
ALPHA_CONSTRAINTS = ("https://raw.githubusercontent.com/OpenVoiceOS/ovos-releases/"
                     "refs/heads/main/constraints-alpha.txt")

#: good manners, first in the pipeline (defaults v16)
GOOD_MANNERS = "ovos-good-manners-pipeline-plugin"
#: ovos-teacher-core's teacher pipeline (defaults v21): which teacher gets
#: "teach me …", and – from its catalogue – who knows what isn't installed
TEACHER_PIPELINE = "ovos-teacher-pipeline"
#: ovos-skill-wiki-offline's own stage (defaults v25): an article on the device
#: with exactly that title is answered before common query asks Wikipedia
WIKI_PIPELINE = "ovos-wiki-offline-pipeline"
#: ovos-people-plugin (defaults v26): hears who is talking in every sentence, and
#: says hello from its place in the pipeline
PEOPLE, PEOPLE_PIPELINE = "ovos-people-plugin", "ovos-people-pipeline-plugin"
#: m2v's second engine (defaults v27): its trained model only knows the skills
#: it was trained on, this one compares with every loaded skill's own sentences
M2V_LOW = "ovos-m2v-pipeline-low"
#: how alike a sentence must be. The plugin's own 0.56 answers questions meant
#: for common query; over the skills' golden utterances 0.85 almost only
#: takes what nobody else understood
M2V_LOW_ALIKE = 0.85
#: persona's stages, out of the pipeline (defaults v16): not shipped any more
PERSONA = "ovos-persona-pipeline-plugin"
#: audio transformers Emkay turns on (defaults v16): they listen to the room
#: between wake words, on the device, and keep or send nothing of the sound
AUDIO_TRANSFORMERS = ("ovos-audio-transformer-plugin-overheard-manners",
                      "ovos-audio-transformer-plugin-autovolume",
                      "ovos-audio-transformer-plugin-noise-level")

#: Emkay as a distribution of OpenVoiceOS: what it sets in mycroft.conf's
#: system layer, below the user's, as a distribution's image would in
#: /etc/mycroft. Written on every boot, so it follows the site; whatever the
#: user chooses (the control panel's own Control panel page) goes in the user
#: layer and wins, and "Back to the default" brings Emkay's back.
#: - the control panel wears Emkay's name, eyes and dark palette (the same as
#:   the boot screen and the face, and as Emkay Home's panel)
#: - its Setup guide has the steps that make sense in a browser: no wake
#:   word test (the panel's own test listens for a device's listener);
#:   where Emkay thinks is asked before it, on the first start (app.js)
EMKAY_COLORS = {
    "bg": "#05070a", "bg-soft": "#000000", "card": "#141b24", "card-soft": "#1d232b",
    "ink": "#ffffff", "muted": "#8a96a8", "line": "#232c38",
    "accent": "#22a7f0", "accent-strong": "#1478c8", "accent-hover": "#0f6ab3",
    "accent-ink": "#ffffff", "accent-wash": "rgba(34, 167, 240, 0.15)",
    "ok": "#3ddc84", "warn": "#ffc93c", "bad": "#ff5c5c",
}
#: Emkay's eyes (web/icon.svg), for the panel's header
EMKAY_LOGO = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" '
              'rx="96" fill="#000"/><g fill="none" stroke-width="30" stroke-linecap="round"><circle cx="166" '
              'cy="210" r="56" stroke="#555"/><path d="M110 210a56 56 0 0 1 112 0" stroke="#fff"/><circle '
              'cx="346" cy="210" r="56" stroke="#555"/><path d="M290 210a56 56 0 0 1 112 0" stroke="#fff"/>'
              '<path d="M186 352q70 50 140 0" stroke="#fff"/></g></svg>')
LOGO_PATH = os.path.expanduser("~/.local/share/emkay-mobile/logo.svg")
#: Emkay's recommendations for the control panel (webui.recommends): OVOS'
#: own per language, made for a browser at every start (_recommendations)
RECOMMENDS_PATH = os.path.expanduser("~/.local/share/emkay-mobile/recommends")
#: the Emkay store (emkay-voice/emkay-store): the skills and plugins tried in
#: Emkay, for the control panel's "Find more" (webui.stores)
STORE = {"name": "Emkay", "url": "https://store.emkay.ai/data/skills.json",
         # only what fits an Emkay on its own (the store also lists what only
         # runs on Emkay Home), with the browser test's verdict
         "device": "emkay"}
#: ovos-skill-alerts' calendar and list intents, which ovos-skill-calendar
#: and ovos-skill-lists answer instead (ovos-PHAL-plugin-calendar's SPEC.md
#: part 6); its alarms, timers and reminders stay its own
ALERTS_LEFT_OUT = tuple(f"ovos-skill-alerts.openvoiceos:{name}.intent" for name in (
    "create_event", "create_list", "add_list_subitems", "query_list_names",
    "query_list_entries", "delete_list_entries", "delete_list", "calendar_list"))
DISTRIBUTION = {
    # My Emkay: the code another device joins with is a link to Emkay itself,
    # so the QR code on the My devices page, scanned with a phone's camera,
    # opens the phone's Emkay and it joins (app.js, #join=); the code is
    # after "#" and never leaves that browser. Copied, it can still be pasted
    # under Join, and my.emkay.ai logs in with it too
    "PHAL": {"ovos-PHAL-plugin-sync": {"join_url": "https://app.emkay.ai/#join="}},
    # ovos-skill-alerts keeps what rings; the calendar, lists and schedule
    # skills answer the calendar and the lists (one sentence, one skill)
    "intents": {"blacklisted_intents": list(ALERTS_LEFT_OUT)},
    # ovos-media-provider-local looks in ~/Music, which in a browser is empty:
    # Emkay's own (emkay_local_media) plays the folder the page was given
    "media_providers": {"local": {"enabled": False}},
    "webui": {
        "branding": {"name": "Emkay", "logo": LOGO_PATH, "colors_dark": EMKAY_COLORS},
        "theme": "dark",
        "setup": {"steps": ["token", "language", "voice", "emkay-voice", "speak", "tryit"]},
        "stores": [STORE],
        "recommends": RECOMMENDS_PATH,
        # the device controls come from the browser PHAL plugin ("provides" in
        # its controlpanel.json); none of the companions (Wi-Fi, ggwave) can be
        # installed in a browser, so none is offered
        "companions": [],
        "pages": {
            # Emkay's own pages: local media (emkay_local_media), where it hears, speaks and thinks
            # (emkay_privacy), its voice and ears (emkay_voice); and how the screen looks, ovos-gui-web's own page (its python/ package)
            "packages": ["emkay-local-media", "emkay-privacy", "emkay-voice", "ovos-gui-web"],
            # ovos-media-provider-local's own page (its folders, ~/Music) has
            # no use here: Emkay's Local media page chooses the folder (#108).
            # Send over sound (ggwave) plays a sound from the browser for a device
            # nearby: in Emkay the browser is the device, so it would send to itself
            "disabled": ["media-local", "sound"],
            # the control panel keeps its everyday pages for its own; About
            # Emkay sits there beside About all the same
            "move": {"about-emkay": {"group": "everyday", "order": 95}},
            # ⚙ on Emkay's screen: these, in this order, then the whole panel (#373, web/app.js settings());
            # sound and the screen, where it listens, my Emkays and the house, the store, backup, about
            "pinned": ["browser-device", "screen", "emkay-privacy", "sync", "peers", "skills", "backup", "about-emkay"],
        },
        # the screen lists only the pages it draws, and ends with one row, the OVOS control panel, that opens
        # the whole panel in its frame (ovos-control-panel webui.screen.frame_pages, ovos-gui-web settings)
        "screen": {"frame_pages": "one"},
    },
}

#: The user layer of mycroft.conf, as on a device (~/.config/mycroft).
CONF_PATH = os.path.expanduser("~/.config/mycroft/mycroft.conf")

_bus = None
_manager = None


def report(key: str, progress: float = None, **variables):
    """How the boot is going, for the start screen's bar (app.js bootStatus).

    `key` is one of Emkay's texts (locale/<lang>/<key>.dialog), `progress`
    0..1 within that step. Does nothing until worker_main sets it.
    """


class _BootSteps:
    """Report OVOS' start step by step, for the start screen.

    Starting ovos-core is most of the boot, and nothing in it says how far it
    is. While it starts, a few of its own functions are wrapped (and put back
    afterwards) so each step reports itself:

      boot.findskills  SkillManager's first find_skill_plugins (imports every skill)
      boot.engines     the intent pipeline plugins loading, i of n
      boot.loadskills  the skills loading, i of n

    Anything ovos-core doesn't have (another version) is simply not reported.
    """

    def __init__(self):
        self._undo = []
        self.manager = None          # set once SkillManager exists
        self.loading_skills = False  # set around SkillManager._load_new_skills
        self.engines = {"done": 0, "total": 0}
        self.skills = {"done": 0, "total": 0}

    def _wrap(self, owner, name, make):
        """Replace owner.name with make(original); undone by restore()."""
        original = owner.__dict__.get(name)
        if original is None:
            return
        self._undo.append((owner, name, original))
        func = original.__func__ if isinstance(original, (staticmethod, classmethod)) else original
        wrapped = make(func)
        if isinstance(original, staticmethod):
            wrapped = staticmethod(wrapped)
        elif isinstance(original, classmethod):
            wrapped = classmethod(wrapped)
        setattr(owner, name, wrapped)

    def __enter__(self):
        try:
            import ovos_core.skill_manager as sm
            from ovos_plugin_manager.pipeline import OVOSPipelineFactory
        except ImportError:
            return self
        steps = self

        def find_skills(find):
            def counting(*args, **kwargs):
                if not steps.loading_skills:
                    report("boot.findskills")
                    return find(*args, **kwargs)
                found = find(*args, **kwargs)
                blacklist = set(getattr(steps.manager, "blacklist", None) or [])
                steps.skills["total"] = len([s for s in found if s not in blacklist])
                report("boot.loadskills", 0, i=0, n=steps.skills["total"])
                return found
            return counting
        # SkillManager calls it by its module-level name
        if hasattr(sm, "find_skill_plugins"):
            self._undo.append((sm, "find_skill_plugins", sm.find_skill_plugins))
            sm.find_skill_plugins = find_skills(sm.find_skill_plugins)

        def load_skill(load):
            def counting(manager, skill_id, *args, **kwargs):
                try:
                    return load(manager, skill_id, *args, **kwargs)
                finally:
                    if steps.loading_skills:
                        steps._step("boot.loadskills", steps.skills)
            return counting
        self._wrap(sm.SkillManager, "_load_plugin_skill", load_skill)

        def pipeline_ids(ids_of):
            def counting(*args, **kwargs):
                ids = ids_of(*args, **kwargs)
                from ovos_config import Configuration
                blacklist = set(Configuration().get("intents", {}).get("blacklisted_pipelines", []))
                steps.engines["total"] = len([p for p in ids if p not in blacklist])
                report("boot.engines", 0, i=0, n=steps.engines["total"])
                return ids
            return counting
        self._wrap(OVOSPipelineFactory, "get_installed_pipeline_ids", pipeline_ids)

        def load_engine(load):
            def counting(*args, **kwargs):
                try:
                    return load(*args, **kwargs)
                finally:
                    steps._step("boot.engines", steps.engines)
            return counting
        self._wrap(OVOSPipelineFactory, "load_plugin", load_engine)
        return self

    def _step(self, key, count):
        """One more of `count` done: report it."""
        count["done"] += 1
        n = max(count["total"], count["done"])
        report(key, count["done"] / n, i=count["done"], n=n)

    def __exit__(self, *exc):
        for owner, name, original in reversed(self._undo):
            setattr(owner, name, original)
        self._undo.clear()


def _merge(base: dict, extra: dict) -> dict:
    """Merge `extra` into `base` in place, recursing into nested dicts."""
    for k, v in extra.items():
        if isinstance(v, dict) and isinstance(base.get(k), dict):
            _merge(base[k], v)
        else:
            base[k] = v
    return base


#: Where a user mycroft.conf that couldn't be read was kept (#307) – the page
#: says so at start; None when it was fine.
broken_kept = None


def _keep_broken(text: str):
    """Keep a broken user mycroft.conf next to it before anything is written
    over it: mycroft.conf.broken, or with a time stamp if that is taken by
    another one. The same broken text is kept only once."""
    global broken_kept
    base = CONF_PATH + ".broken"
    target = base
    if os.path.exists(base):
        try:
            with open(base) as f:
                if f.read() == text:
                    broken_kept = base
                    return
        except OSError:
            pass
        target = base + time.strftime("-%Y%m%d-%H%M%S")
    try:
        with open(target, "w") as f:
            f.write(text)
        broken_kept = target
        print(f"[emkay] {CONF_PATH} couldn't be read – kept as {target}", flush=True)
    except OSError:
        pass


def read_user_config() -> dict:
    """The user mycroft.conf as a dict ({} if there is none or it is broken).

    Whole-line // comments are allowed, as OpenVoiceOS reads it
    (load_commented_json). A broken one is kept as mycroft.conf.broken first,
    so writing a setting never loses what was in it (#307)."""
    try:
        with open(CONF_PATH) as f:
            text = f.read()
    except OSError:
        return {}
    try:
        conf = json.loads("\n".join("" if line.lstrip().startswith("//") else line
                                    for line in text.split("\n")))
        return conf if isinstance(conf, dict) else {}
    except ValueError:
        _keep_broken(text)
        return {}


def write_user_config(overrides: dict) -> dict:
    """Merge `overrides` into the user mycroft.conf and return the result.

    This is what the setup page does on a device: the system and default
    layers stay untouched, the user layer holds only what was changed.
    """
    cur = _merge(read_user_config(), overrides or {})
    _write_whole_user_config(cur)
    return cur


def _write_whole_user_config(conf: dict):
    """Replace the user mycroft.conf (write_user_config only merges)."""
    os.makedirs(os.path.dirname(CONF_PATH), exist_ok=True)
    with open(CONF_PATH, "w") as f:
        json.dump(conf, f, indent=2)


def _m2v_models() -> dict:
    """{lang: folder} for every m2v model the worker unpacked."""
    if not os.path.isdir(M2V_DIR):
        return {}
    return {lang: os.path.join(M2V_DIR, lang) for lang in sorted(os.listdir(M2V_DIR))
            if os.path.isfile(os.path.join(M2V_DIR, lang, "model.safetensors"))}


def _m2v_without_model() -> list:
    """The m2v pipeline, when OVOS' language has no m2v model on the site.

    OpenVoiceOS publishes per-language m2v intent models for some languages
    (tools/fetch_m2v_models.py); for any other language ovos-m2v-pipeline
    falls back to its 141 MB multilingual model, which is not trained on
    that language either and is far too much for a phone. Then the pipeline
    sits this boot out (the other pipelines still match), and comes back
    on its own once the language has a model again: _unused_pipelines never
    keeps a pipeline that is in use.
    """
    from ovos_config import Configuration
    cfg = Configuration()
    langs = [cfg.get("lang", "en-US")] + list(cfg.get("secondary_langs") or [])
    have = _m2v_models()
    if all(str(l).split("-")[0].lower() in have for l in langs):
        return []
    from ovos_plugin_manager.pipeline import OVOSPipelineFactory
    return [p for p in OVOSPipelineFactory.get_installed_pipeline_ids()
            if p == "ovos-m2v-pipeline"]


def _unused_pipelines(user_blacklist, pipeline=None) -> list:
    """intents.blacklisted_pipelines with every installed pipeline plugin the
    active pipeline does not use.

    ovos-core loads every installed pipeline plugin, used or not, "because a
    remote client/session may select a different pipeline at runtime" - and
    each one then takes part in every skill's intent registration. A phone
    has no remote sessions, and in WebAssembly the unused ones (padacioso,
    persona, common query, the adapt variants, legacy OCP) cost over half of
    the boot. ovos-core's own `intents.blacklisted_pipelines` setting opts
    them out. Recomputed every boot with ovos-core's own matching rule, so a
    plugin put back into `intents.pipeline` (setup page) is loaded again.
    `pipeline`: the pipeline this boot's patch sets, when it sets one.
    """
    from ovos_config import Configuration
    from ovos_plugin_manager.pipeline import OVOSPipelineFactory
    try:
        from ovos_core.intent_services.service import _PIPELINE_MIGRATION_MAP as legacy
    except ImportError:
        legacy = {}
    if pipeline is None:
        pipeline = Configuration().get("intents", {}).get("pipeline", [])
    active = [legacy.get(m, m) for m in pipeline]

    def used(plugin_id):
        return any(m == plugin_id or m.startswith(f"{plugin_id}-") for m in active)

    keep = [p for p in user_blacklist if not used(p)]  # never block an active one
    unused = [p for p in OVOSPipelineFactory.get_installed_pipeline_ids()
              if not used(p) and p not in keep]
    return keep + unused


def _browser_defaults(done: int) -> dict:
    """The few settings that differ from a device, as a user-layer patch.

    `done` is the defaults version this phone already has (0 on a first
    boot). Each one-time step is written once, so the setup page can change
    it later:
      1. skills that cannot run here are blacklisted
      2. ovos-core's installer is enabled, on the alpha channel, and the
         setup page's release channel is alpha to match: installing skills
         and plugins from the setup page is what a device can do (see
         pip.py), and the site itself is built from the alphas
      (3. was padatious without padaos; that made padatious' networks
         answer exact phrases wrongly, so 4 puts padaos back)
      5. the public TTS servers in one order, so the voice stays the same
      6. ovos-common-reading-pipeline-plugin (now on the site) goes into
         the pipeline where its README says: -high right after stop, -low
         before common query and the fallbacks
      7. the control panel searches the Emkay store's package index
      (8. was music through ovos-audio's classic AudioService, with OCP
         "legacy"; 20 moved it to ovos-media)
      9. ovos-skill-personal is blacklisted: ovos-skill-about-emkay answers
         the same questions as Emkay (REPLACED_SKILLS)
     10. the intent pipeline is ovos-installer's (INSTALLER_PIPELINE), with
         common query and persona, and the skills that cannot work in a
         browser yet are blacklisted (BROWSERLESS_SKILLS)
     11. Emkay's own wake word "hey M K" is in `hotwords` (HEY_EMKAY), so
         the control panel offers "hey_emkay"; the wake word in use does
         not change
     12. the default skills that make no sense in a browser are
         blacklisted (NO_USE_IN_BROWSER)
     13. speech runs on the device and "hey M K" wakes it (LOCAL_STT,
         LOCAL_TTS, EMKAY_WAKE_WORD), where those settings are still the
         installer's defaults
     14. yes/no questions use ovos-yes-no-plugin
     15. no server stands in for the device's speech without being asked:
         the `fallback_module` v13 set (the public OVOS servers) goes. While
         a model downloads, Emkay says so and offers the servers for the
         moment (speech.py, servers_meanwhile)
     16. persona's stages leave the pipeline (PERSONA, no longer shipped),
         good manners goes first in it (GOOD_MANNERS), and the
         room is listened to for overheard swearing and its noise level
         (AUDIO_TRANSFORMERS: overheard-manners and auto volume, on)
     17. a device with little memory hears with the light STT model where
         its language has one (LOCAL_STT's `light`; Danish: Alvenir's 95 MB
         instead of Røst's 320 MB, which closed the page on a 4 GB tablet):
         where the browser reports less than 8 GB, or nothing (_small_device)
     18. installing a skill that is there already installs its newest release
     19. a profile: Emkay Light or the full Emkay, chosen for the device
         (profile.py, emkay#210) – in boot() itself, after these steps
     20. music, radio and podcasts play through ovos-media (#85): OCP hands
         them to it ("legacy": false), its audio player is the page's <audio>
         (ovos-audio-plugin-browser), MPRIS is off (no D-Bus); step 8's
         AudioService settings go
     21. ovos-teacher-core's teacher pipeline (TEACHER_PIPELINE, shipped
         from now on) goes in where pipeline_place.OVERRIDES says: before
         Padatious and Adapt, -low before common query. With its catalogue
         Emkay knows which teacher knows something even when none is
         installed, and offers to fetch it (emkay#275)
     22. hygge on Emkay Light too: it shows only Emkay's clock there,
         drawn once a second (#371; below, with the user config)
     23. video plays on the screen: ovos-media's video player is the
         screen itself (ovos-video-plugin-browser's
         ovos-media-video-plugin-screen, which ovos-gui-web answers with a
         <video> on OCP's video page, as mycroft-gui does)
     24. how loud the room is, for Inside Voice (the noise-level plugin, one
         more of AUDIO_TRANSFORMERS), where the room is listened to already
     25. what the encyclopedia on the device knows is answered before common
         query, which asks Wikipedia at the same time (WIKI_PIPELINE)
     26. "it's Emma now", with the people of the house this Emkay is in (PEOPLE)
     27. a sentence no stage took is compared with the skills' own sentences,
         right before common query (M2V_LOW). m2v had loaded them already
     28. Emkay speaks with OpenVoiceOS' phoonnx (LOCAL_TTS, #490): Miro, the
         same man in every language, where Piper spoke before. Piper's
         plugin is no longer shipped, so its settings go too
    The m2v model folders and the unused pipeline plugins are written on
    every boot, since they follow whatever the site shipped and the
    pipeline the user chose.
    """
    from ovos_config import Configuration
    out = {"emkay_mobile_defaults": DEFAULTS_VERSION}
    if done < 1:
        cfg = Configuration()
        blacklisted = list(cfg.get("skills", {}).get("blacklisted_skills", []))
        blacklisted += [s for s in UNAVAILABLE_SKILLS if s not in blacklisted]
        out.setdefault("skills", {})["blacklisted_skills"] = blacklisted
    if done < 2:
        out.setdefault("skills", {})["installer"] = {
            "allow_pip": True, "allow_alphas": True, "constraints": ALPHA_CONSTRAINTS}
        out["webui"] = {"release_channel": "alpha"}
    # The location now comes from the browser PHAL plugin, in the assistant
    # layer like ipgeo's (ovos-phal-plugin-browser). Builds of 2026-11-14 wrote the browser's
    # time zone into the user layer instead, where it would hide that; such
    # an entry, and only that, is dropped again.
    if done < 5:
        # ovos-tts-plugin-server shuffles its public servers for every
        # sentence, and they have different default voices: a man, then a
        # woman, maybe with another accent (#7). The plugin's own "host"
        # list keeps one order, with the second server as the fallback.
        out.setdefault("tts", {})["ovos-tts-plugin-server"] = {
            "host": ["https://tts.openvoiceos.pt", "https://tts.smartgic.io/piper"]}
    if done < 6:
        pipeline = _with_common_reading(Configuration().get("intents", {}).get("pipeline", []))
        if pipeline:
            out.setdefault("intents", {})["pipeline"] = pipeline
    if done < 7:
        # The control panel searches the Emkay store's package index, which
        # lists only what Emkay ships and what its nightly test found
        # working in a browser (emkay-voice/store), instead of all of PyPI
        # (#21). Packages still install from PyPI. The panel's cached PyPI
        # list is dropped so its next search reads the new index.
        out.setdefault("webui", {})["pypi_index"] = STORE_INDEX
        try:
            from ovos_config.locations import get_xdg_cache_save_path
            os.remove(os.path.join(get_xdg_cache_save_path(), "webui-pypi-index.json"))
        except OSError:
            pass
    if done < 9:
        # Emkay's own version of a skill replaces OVOS' (REPLACED_SKILLS); the
        # setup page can take it off the list again
        _blacklist(out, REPLACED_SKILLS)
    if done < 10:
        # As ovos-installer sets it up, with common reading where step 6
        # put it; the setup page can change it again
        pipeline = list(INSTALLER_PIPELINE)
        out.setdefault("intents", {})["pipeline"] = _with_common_reading(pipeline) or pipeline
        _blacklist(out, BROWSERLESS_SKILLS)
    if done < 11:
        # offered, not chosen: listener.wake_word is left alone
        out.setdefault("hotwords", {})["hey_emkay"] = HEY_EMKAY
    if done < 12:
        _blacklist(out, NO_USE_IN_BROWSER)
    if done < 13:
        cfg = Configuration()
        if cfg.get("stt", {}).get("module") in (None, SERVER_STT):
            out.setdefault("stt", {})["module"] = LOCAL_STT       # no server fallback (v15)
        if cfg.get("tts", {}).get("module") in (None, SERVER_TTS):
            out.setdefault("tts", {})["module"] = LOCAL_TTS
        if cfg.get("listener", {}).get("wake_word") in (None, "hey_mycroft"):
            out.setdefault("listener", {})["wake_word"] = EMKAY_WAKE_WORD
            out.setdefault("hotwords", {})[EMKAY_WAKE_WORD] = HEY_EMKAY
    if done < 14:
        # ask_yesno: ovos-workshop asks for "ovos-solver-yes-no-plugin" when
        # nothing is set, but ovos-yes-no-plugin (what is installed) names its
        # engine "ovos-yes-no-plugin". Every yes/no question logged "Failed to
        # load YesNo plugin" and fell back to the same engine built in.
        if not Configuration().get("skills", {}).get("ask_yesno_plugin"):
            out.setdefault("skills", {})["ask_yesno_plugin"] = "ovos-yes-no-plugin"
    if done < 16:
        # good manners (ovos-good-manners-pipeline-plugin, which
        # overheard-manners brings): first in the pipeline, as its README asks
        before = out.get("intents", {}).get("pipeline") or Configuration().get("intents", {}).get("pipeline", [])
        # persona's stages go: Emkay no longer ships it (it comes back by the
        # rule if installed from the control panel)
        kept = [p for p in before if not p.startswith(PERSONA)]
        pipeline = _with_plugin(kept, GOOD_MANNERS) or kept
        if pipeline != list(before):
            out.setdefault("intents", {})["pipeline"] = pipeline
        # and the room listened to, on the device, for overheard swearing and
        # for how noisy it is (AUDIO_TRANSFORMERS). Named in
        # listener.audio_transformers is the listener's opt-in (as dinkum
        # reads it); the plugins read their own settings from the top-level
        # audio_transformers section (OPM's AudioTransformer), where their
        # control panel pages write. Both start enabled.
        for tx in (out.setdefault("listener", {}).setdefault("audio_transformers", {}),
                   out.setdefault("audio_transformers", {})):
            for name in AUDIO_TRANSFORMERS:
                tx.setdefault(name, {})
    if done < 18:
        # installing a skill that is already there installs its newest
        # release (the store, the control panel, and updates.py after each
        # start) - else "Requirement already satisfied" kept the old one
        installer = dict(Configuration().get("skills", {}).get("installer", {}))
        installer.update(out.get("skills", {}).get("installer", {}))
        installer["upgrade"] = True
        out.setdefault("skills", {})["installer"] = installer
    if done < 20:
        # Music, radio and podcasts (#16, #85) through ovos-media, as on a
        # device: OCP hands what it plays to it, and a game or another skill
        # that plays itself ("spil ludo") to that skill. Its audio player is
        # the page's <audio> element (ovos-audio-plugin-browser); mpv, the
        # default, is not in a browser, and MPRIS needs D-Bus
        out.setdefault("intents", {}).setdefault(
            "ovos-ocp-pipeline-plugin", {})["legacy"] = False
        out["media"] = {
            # the speakers in the house are remote players: ovos-media
            # only loads those it is told about
            "audio_players": {"browser": {"module": "ovos-media-audio-plugin-browser", "active": True},
                              "ha-music": {"module": "ovos-media-audio-plugin-ha-music"},
                              "house-room": {"module": "ovos-media-audio-plugin-house-room"}},
            "preferred_audio_services": ["browser"],
            "enable_mpris": False}
    if done < 23:
        media = dict(out.get("media") or read_user_config().get("media") or {})
        media["video_players"] = {"screen": {"module": "ovos-media-video-plugin-screen", "active": True}}
        media["preferred_video_services"] = ["screen"]
        out["media"] = media
    if 16 <= done < 24:
        # one more listener (step 16 gives a new device all of them), but not
        # where nothing listens to the room: Emkay Light, or turned off
        room = (read_user_config().get("listener") or {}).get("audio_transformers") or {}
        if any(name in room for name in AUDIO_TRANSFORMERS):
            for tx in (out.setdefault("listener", {}).setdefault("audio_transformers", {}),
                       out.setdefault("audio_transformers", {})):
                tx.setdefault("ovos-audio-transformer-plugin-noise-level", {})
    if done < 21:
        # the teacher pipeline, shipped from now on: a plugin Emkay ships is
        # not placed by the rule on a new device (pipelines_seen starts with
        # it), so it is put in here, where its docs ask
        before = out.get("intents", {}).get("pipeline") or Configuration().get("intents", {}).get("pipeline", [])
        pipeline = _with_plugin(list(before), TEACHER_PIPELINE)
        if pipeline:
            out.setdefault("intents", {})["pipeline"] = pipeline
    if done < 25:
        before = out.get("intents", {}).get("pipeline") or Configuration().get("intents", {}).get("pipeline", [])
        pipeline = _with_plugin(list(before), WIKI_PIPELINE)
        if pipeline:
            out.setdefault("intents", {})["pipeline"] = pipeline
    if done < 26:
        out.setdefault("utterance_transformers", {})[PEOPLE] = {}
        before = out.get("intents", {}).get("pipeline") or Configuration().get("intents", {}).get("pipeline", [])
        pipeline = _with_plugin(list(before), PEOPLE_PIPELINE)
        if pipeline:
            out.setdefault("intents", {})["pipeline"] = pipeline
    if done < 27:
        before = out.get("intents", {}).get("pipeline") or Configuration().get("intents", {}).get("pipeline", [])
        pipeline = _with_m2v_low(list(before))
        if pipeline:
            out.setdefault("intents", {})["pipeline"] = pipeline
    if done < 28:
        cfg = Configuration()
        if cfg.get("tts", {}).get("module") in (None, PIPER_TTS):
            out.setdefault("tts", {})["module"] = LOCAL_TTS
    if done < 17 and _small_device():
        if Configuration().get("stt", {}).get("module") == LOCAL_STT and \
                "light" not in (read_user_config().get("stt", {}).get(LOCAL_STT) or {}):
            out.setdefault("stt", {}).setdefault(LOCAL_STT, {})["light"] = True
    user = read_user_config()
    # defaults v3 turned padaos off (a ~30 s regex compile after boot); without
    # it padatious matched "what time is it" to the timer skill. v4 takes
    # back exactly that setting, so ovos-padatious works as on a device.
    pad = user.get("intents", {}).get("ovos-padatious-pipeline-plugin", {})
    if done < 4 and pad.get("disable_padaos") is True:
        del pad["disable_padaos"]
        if not pad:
            del user["intents"]["ovos-padatious-pipeline-plugin"]
        _write_whole_user_config(user)
    # defaults v15: the public servers are no longer the silent fallback for
    # the device's speech (v13 wrote them); a fallback the user chose stays
    if done < 15:
        changed = False
        for what, server in (("stt", SERVER_STT), ("tts", SERVER_TTS)):
            sec = user.get(what)
            if isinstance(sec, dict) and sec.get("fallback_module") == server:
                del sec["fallback_module"]
                changed = True
        if changed:
            _write_whole_user_config(user)
    # defaults v20: the classic AudioService is gone (ovos-media plays), and
    # with it step 8's settings for it
    if done < 20 and isinstance(user.get("Audio"), dict) and \
            user["Audio"].get("default-backend") == "browser":
        del user["Audio"]
        _write_whole_user_config(user)
    # defaults v22: hygge on Emkay Light too (profile.py): it shows only
    # Emkay's clock there, drawn once a second. Emkay Light put it on the
    # blacklist; this takes it off again
    if done < 22 and (user.get("emkay") or {}).get("profile") == "light":
        from .profile import HYGGE
        bl = (user.get("skills") or {}).get("blacklisted_skills")
        if isinstance(bl, list) and HYGGE in bl:
            bl.remove(HYGGE)
            _write_whole_user_config(user)
    # defaults v28: Piper's plugin is no longer shipped (phoonnx speaks), so
    # its settings go, and a fallback to it too
    if done < 28 and isinstance(user.get("tts"), dict):
        tts = user["tts"]
        if PIPER_TTS in tts or tts.get("fallback_module") == PIPER_TTS:
            tts.pop(PIPER_TTS, None)
            if tts.get("fallback_module") == PIPER_TTS:
                del tts["fallback_module"]
            _write_whole_user_config(user)
    loc = user.get("location")
    if isinstance(loc, dict) and list(loc) == ["timezone"] and \
            loc["timezone"].get("code") == loc["timezone"].get("name"):
        del user["location"]
        _write_whole_user_config(user)
    # pipeline plugins installed since the last boot go where the rule says
    # (pipeline_place.py); every boot, so one installed in the panel is used
    # from the next start on even if the live placement (on_installed) missed it
    from . import pipeline_place
    seen = user.get("emkay", {}).get("pipelines_seen")
    current = out.get("intents", {}).get("pipeline") or Configuration().get("intents", {}).get("pipeline", [])
    placed, seen = pipeline_place.place_new(current, seen)
    if placed:
        out.setdefault("intents", {})["pipeline"] = placed
    out.setdefault("emkay", {})["pipelines_seen"] = seen
    user_bl = read_user_config().get("intents", {}).get("blacklisted_pipelines", [])
    new_pipeline = out.get("intents", {}).get("pipeline")   # set above on a defaults step, else None
    out.setdefault("intents", {})["blacklisted_pipelines"] = \
        _unused_pipelines(user_bl, new_pipeline) + _m2v_without_model()
    models = _m2v_models()
    if models:
        # ovos-m2v-pipeline's documented per-language "models" map, pointed at
        # the copies the site ships (its Hub default is 141 MB for every
        # language, too much for a phone)
        m2v = out["intents"]["ovos_m2v_pipeline"] = {"models": models}
        # its cache of the sentences' vectors would take 44 MB (Danish) to
        # 124 MB (English) of the browser, to save a second or two
        m2v["low_prototype"] = {"conf_low": M2V_LOW_ALIKE, "prototype_cache": False,
                                **(user.get("intents", {}).get("ovos_m2v_pipeline", {}).get("low_prototype") or {})}
    return out


def _blacklist(out: dict, skill_ids) -> None:
    """Add `skill_ids` to skills.blacklisted_skills in the patch `out`,
    starting from the list already there (an earlier step's, else the
    configuration's)."""
    from ovos_config import Configuration
    skills = out.setdefault("skills", {})
    blacklisted = skills.get("blacklisted_skills")
    if blacklisted is None:
        blacklisted = list(Configuration().get("skills", {}).get("blacklisted_skills", []))
    blacklisted += [s for s in skill_ids if s not in blacklisted]
    skills["blacklisted_skills"] = blacklisted


def _with_plugin(pipeline: list, plugin_id: str) -> list:
    """`pipeline` with `plugin_id`'s stages added where its README asks
    (pipeline_place.OVERRIDES), else by the rule; [] when nothing is to
    change (already there, plugin missing, or no pipeline to edit)."""
    from ovos_plugin_manager.pipeline import OVOSPipelineFactory
    from . import pipeline_place
    if plugin_id not in OVOSPipelineFactory.get_installed_pipeline_ids():
        return []
    return pipeline_place.place(pipeline, plugin_id)


def _with_m2v_low(pipeline: list) -> list:
    """`pipeline` with M2V_LOW right before common query; [] when nothing is
    to change (already there, m2v taken out, or no common query)."""
    query = next((i for i, p in enumerate(pipeline)
                  if p in ("ovos-common-query-pipeline-plugin", "common_qa")), None)
    if query is None or M2V_LOW in pipeline or \
            not any(p.startswith("ovos-m2v-pipeline") for p in pipeline):
        return []
    return pipeline[:query] + [M2V_LOW] + pipeline[query:]


def _with_common_reading(pipeline: list) -> list:
    """`pipeline` with ovos-common-reading-pipeline-plugin's two stages added
    where its README asks; [] when nothing is to change."""
    return _with_plugin(pipeline, "ovos-common-reading-pipeline-plugin")


#: a language the site has no intents for, and the one its speakers read best
#: instead: Norwegian falls back to Danish rather than OVOS' English, while
#: the site has no Norwegian intents (web/langs.js CLOSE)
CLOSE_LANGUAGES = {"nb": "da", "nn": "da", "no": "da"}


def _phone_language():
    """OVOS' default language: the phone's, when the site ships its intents.

    The page passes the phone's languages (navigator.languages) and the
    languages the site has pre-trained intents for (EMKAY_PHONE_LANGS,
    EMKAY_SITE_LANGS, worker.js). The first phone language the site has -
    exactly, else by its base ("da" for "da-DK"), else a close one (Norwegian
    → Danish, CLOSE_LANGUAGES) - goes into the assistant
    layer, as ipgeo does with the location: below the user layer, so a
    language chosen in the control panel always wins, and followed again on
    every boot. With none of them, OVOS' own default (en-US) stays.
    """
    from ovos_config.models import AssistantConfig
    site = [l for l in os.environ.get("EMKAY_SITE_LANGS", "").split(",") if l]
    phone = [l for l in os.environ.get("EMKAY_PHONE_LANGS", "").split(",") if l]
    pick = None
    for wanted in phone:
        exact = [l for l in site if l.lower() == wanted.lower()]
        base = [l for l in site if l.split("-")[0].lower() == wanted.split("-")[0].lower()]
        close = CLOSE_LANGUAGES.get(wanted.split("-")[0].lower())
        near = [l for l in site if close and l.split("-")[0].lower() == close]
        if exact or base or near:
            pick = (exact or base or near)[0]
            break
    layer = AssistantConfig()
    changed = False
    if pick and layer.get("lang") != pick:
        layer["lang"] = pick
        changed = True
    elif not pick and "lang" in layer:
        del layer["lang"]
        changed = True
    # the clock and the date as the language writes them (14:29 in Danish, not
    # 2:29 PM): in the same layer, so time_format/date_format set in the control
    # panel still win. OVOS' own default is 12-hour, month first.
    try:
        from ovos_config.models import MycroftUserConfig
        lang = MycroftUserConfig().get("lang") or pick or "en-US"
    except Exception:   # noqa: BLE001
        lang = pick or "en-US"
    time_format, date_format = clock_of(lang)
    for key, value in (("time_format", time_format), ("date_format", date_format)):
        if layer.get(key) != value:
            layer[key] = value
            changed = True
    if changed:
        layer.store()


def clock_of(lang: str):
    """("half" | "full", "MDY" | "DMY" | "YMD") as `lang` writes time and date."""
    lang = (lang or "en-US").lower()
    if lang in ("en-us", "en"):
        return "half", "MDY"
    if lang.split("-")[0] in ("zh", "ja", "ko", "hu", "lt"):
        return "full", "YMD"
    return "full", "DMY"


def _small_device() -> bool:
    """Whether the device is too small for a big STT model (defaults v17):
    the same as Emkay Light's choice (profile.for_device)."""
    from . import profile
    return profile.for_device() == profile.LIGHT


def _profile_step() -> bool:
    """Emkay Light or the full Emkay (defaults v19, profile.py): chosen for
    the device at the first start, or by ?profile= in the address. True when
    it was chosen now (the first start says which)."""
    from . import profile
    now = profile.current()
    force = os.environ.get("EMKAY_PROFILE_FORCE")
    if not now:
        profile.apply(profile.for_device())
        return True
    if force in (profile.LIGHT, profile.FULL) and force != now:
        profile.apply(force)
    return False


def _light_after_crash() -> str:
    """The last start ended with the page closed by the browser before the
    ears opened (app.js, opening): too little memory. One step lighter, also
    over the user's own choice, or the page would close again at every
    start; the page says so, and it can be changed back:
      - the full STT model → the light one: "model"
      - the light model already → Emkay Light (profile.py): "profile"
    "" when nothing was changed now."""
    if not os.environ.get("EMKAY_LAST_START_CRASHED"):
        return ""
    from ovos_config import Configuration
    from . import profile
    stt = Configuration().get("stt", {})
    if stt.get("module") != LOCAL_STT:
        return ""
    if not (stt.get(LOCAL_STT) or {}).get("light"):
        write_user_config({"stt": {LOCAL_STT: {"light": True}}})
        Configuration.reload()
        print("[emkay] the last start closed the page before the ears opened: light STT model")
        return "model"
    if profile.current() != profile.LIGHT:
        profile.apply(profile.LIGHT)
        print("[emkay] the page closed again with the light model: Emkay Light")
        return "profile"
    return ""


def _phone_timezone():
    """OVOS' time zone: the phone's, until a real location is known.

    OVOS' default location is Lawrence, Kansas, and some skills read the
    time zone once, when they are imported (alerts: "set an alarm in five
    minutes" said 10:29 a.m. for 17:29 in Copenhagen). The browser PHAL
    plugin finds the real location later (geolocation, with permission), so
    the phone's time zone (EMKAY_TZ, worker.js) goes into the assistant
    layer first, before any skill loads - the browser PHAL plugin writes too.
    A location found later, or one set in the control panel, replaces it.
    """
    from ovos_config.models import AssistantConfig
    tz = os.environ.get("EMKAY_TZ")
    if not tz:
        return
    layer = AssistantConfig()
    loc = layer.get("location") or {}
    if loc.get("city"):   # a real location (geolocation or ipgeo): its own time zone
        return
    if (loc.get("timezone") or {}).get("code") != tz:
        zone = {"code": tz, "name": tz.replace("/", " ")}
        try:   # the offsets too, or the default's (Chicago's) stay merged in
            import datetime as dt
            from zoneinfo import ZoneInfo
            now = dt.datetime.now(ZoneInfo(tz))
            dst = now.dst() or dt.timedelta(0)
            zone["offset"] = int((now.utcoffset() - dst).total_seconds() * 1000)
            zone["dstOffset"] = int(dst.total_seconds() * 1000)
        except Exception as e:
            print(f"[emkay] time zone {tz}: {e!r}")
        layer["location"] = {**loc, "timezone": zone}
        layer.store()


def _warm_models_soon(delay: float = 2.0, low_delay: float = 10.0):
    """Load the intent models a pipeline plugin defers to its first query.

    ovos-m2v-pipeline loads its model on a background thread and skips the
    queries that come before it is ready; here a thread's body runs on the
    page's event loop, so the first question paid for the load (~4 s).
    The same load runs a moment after "ready" instead, while the user is
    still reaching for the phone (issue #4).

    M2V_LOW works out every skill's sentences at its first query. That goes
    after the rest (`low_delay`): only a sentence nobody understood needs it.
    """
    import asyncio
    from ovos_config import Configuration

    def warm_low():
        plugin = _manager.intents.pipeline_plugins.get("ovos-m2v-pipeline") if _manager.intents else None
        low = getattr(plugin, "_low_prototype", None)
        if low is None or M2V_LOW not in Configuration().get("intents", {}).get("pipeline", []):
            return
        t = time.time()
        try:
            low._ensure_model(background_ok=False)
            print(f"[emkay] m2v knows {len(low.prototype_store)} sentences in {time.time() - t:.1f}s")
        except Exception as e:
            print(f"[emkay] m2v sentences warm-up failed: {e!r}", file=sys.stderr)

    def warm():
        for pid, plugin in (_manager.intents.pipeline_plugins if _manager.intents else {}).items():
            ensure = getattr(plugin, "_ensure_model", None)
            if callable(ensure):
                t = time.time()
                try:
                    ensure(background_ok=False)
                    print(f"[emkay] {pid} model ready in {time.time() - t:.1f}s")
                except Exception as e:
                    print(f"[emkay] {pid} model warm-up failed: {e!r}", file=sys.stderr)

    asyncio.get_event_loop().call_later(delay, warm)
    # only saves time for a sentence nobody understood: when nobody waits (settle.py, #505)
    from . import settle
    settle.when_quiet("m2v sentences", warm_low, after=low_delay)
    settle.wait_for("sentences", _sentences_learned)


def _sentences_learned() -> bool:
    """Can OVOS understand what is said yet? Every pipeline plugin that trains
    (padatious) has no training pass running or pending, and every one that
    loads a model (m2v) has it (settle.py: the page shows "Learning the
    sentences…" until then). Only reads their state."""
    for plugin in (_manager.intents.pipeline_plugins if _manager and _manager.intents else {}).values():
        trainer = getattr(plugin, "_background_trainer", None)
        if trainer is not None and trainer.is_alive():
            return False
        if any(getattr(c, "needs_compile", False) for c in (getattr(plugin, "containers", None) or {}).values()):
            return False
        if callable(getattr(plugin, "_ensure_model", None)) and getattr(plugin, "model", True) is None:
            return False
    return True


def _follow_config_changes(bus):
    """Reload the merged mycroft.conf when a service announces a change.

    On a device every config file is watched (a watchdog thread), and the
    services also listen for `configuration.updated` and friends - that is
    Configuration.set_config_update_handlers, which ovos-gui's service
    calls. The browser has neither the watcher thread nor that service, so
    the bus half is registered here, with ovos-config's own handlers: a
    PHAL plugin or the setup page writing a layer and emitting
    `configuration.updated` is then seen at once, as on a device.
    """
    from ovos_config import Configuration
    Configuration.deregister_bus()
    Configuration.bus = bus
    bus.on("configuration.updated", Configuration.updated)
    bus.on("configuration.patch", Configuration.patch)
    bus.on("configuration.patch.clear", Configuration.patch_clear)
    bus.on("configuration.cache.clear", Configuration.clear_cache)


def _drive_scheduler(scheduler, every: float = 0.5):
    """Run the event scheduler's tick() on the event loop instead of its thread.

    ScheduledEventService.run() is `replay()` followed by `tick()` every
    TICK_SECONDS on its own thread. Here the thread is not started (see
    browser.FOREVER_LOOPS), so the same two calls are made from the loop.
    Skill timers, alarms and `schedule_event()` work as on a device.
    """
    import asyncio
    loop = asyncio.get_event_loop()
    try:
        scheduler.replay()
    except Exception as e:
        print(f"[emkay] scheduler replay failed: {e!r}", file=sys.stderr)

    def tick():
        try:
            scheduler.tick()
        except Exception as e:  # one bad schedule must not stop the clock
            print(f"[emkay] scheduler tick failed: {e!r}", file=sys.stderr)
        loop.call_later(every, tick)

    loop.call_later(every, tick)


def _browser_installer():
    """ovos-core's installer (SkillsStore) with pip.run for its subprocess.

    SkillsStore._run_pip is the one place the installer starts a process
    (pip or uv). Everything else it does stays as it is.
    """
    from ovos_core.skill_installer import SkillsStore
    from . import pip
    SkillsStore._run_pip = staticmethod(pip.run)
    SkillsStore.UV = None   # the command line it builds is then plain pip's


def _recommendations(root: str = RECOMMENDS_PATH) -> None:
    """Emkay's recommendations, from OVOS' own (ovos-config's registry), for
    every language OVOS has: its base settings (units, formats) without the
    wake words a browser has no listener for; on the device, Whisper and
    phoonnx in the browser where they have the language; the servers as the
    online choice. Written at every start, so they follow OVOS and the
    plugins, and kept nowhere else."""
    import shutil
    from pathlib import Path
    try:
        from ovos_webui.recommends import registry_root
        from ovos_stt_plugin_whisper_browser import LANGUAGES as WHISPER
        from .phoonnx_voices import voice_for
    except ImportError as e:
        print(f"[emkay] no recommendations: {e!r}")
        return
    ovos = registry_root()
    if ovos is None:
        return
    out = Path(root)
    shutil.rmtree(out, ignore_errors=True)

    def write(profile, lang, data):
        (out / profile).mkdir(parents=True, exist_ok=True)
        (out / profile / f"{lang}.conf").write_text(json.dumps(data, indent=1), encoding="utf-8")

    for f in sorted((ovos / "base").glob("*.conf")):
        lang = f.stem
        try:
            base = json.loads(f.read_text(encoding="utf-8"))
        except ValueError:
            continue
        base.pop("hotwords", None)                  # no wake word listener here
        listener = {k: v for k, v in (base.pop("listener", None) or {}).items()
                    if not k.endswith("_word")}
        if listener:
            base["listener"] = listener
        write("base", lang, base)
        for profile in ("online_stt", "online_male", "online_female"):
            src = ovos / profile / f"{lang}.conf"
            if src.exists():
                write(profile, lang, json.loads(src.read_text(encoding="utf-8")))
        if lang.split("-")[0].lower() in WHISPER:
            write("offline_stt", lang, {"stt": {"module": LOCAL_STT}})
        if voice_for(lang):
            write("offline_male", lang, {"tts": {"module": LOCAL_TTS}})


def _distribution_layer() -> None:
    """Write Emkay's system layer (DISTRIBUTION), the logo it names and its
    recommendations."""
    _recommendations()
    from ovos_config.locations import SYSTEM_CONFIG
    try:
        os.makedirs(os.path.dirname(LOGO_PATH), exist_ok=True)
        with open(LOGO_PATH, "w", encoding="utf-8") as f:
            f.write(EMKAY_LOGO)
        os.makedirs(os.path.dirname(SYSTEM_CONFIG), exist_ok=True)
        with open(SYSTEM_CONFIG, "w", encoding="utf-8") as f:
            json.dump(DISTRIBUTION, f, indent=1)
    except OSError as e:   # the panel then looks like OpenVoiceOS' own
        print(f"[emkay] system layer not written: {e!r}")


def _put_off_teachers(lang: str) -> None:
    """Leave the teachers to be loaded when the teacher pipeline first needs
    one (lazy_teachers.py, #275) – on by default, always in Emkay Light."""
    from . import lazy_teachers, profile as _profile
    light = _profile.current() == _profile.LIGHT
    if not lazy_teachers.enabled(read_user_config(), light):
        return
    try:
        lazy_teachers.LazyTeachers(_manager, _bus, lang, light=light).setup()
    except Exception as e:   # then they load at start, as before
        print(f"[emkay] teachers not put off: {e!r}", file=sys.stderr)


def start(on_message=None, user_config=None) -> dict:
    """Load every installed skill on a fresh bus.

    Args:
        on_message: optional callable for every bus message (serialized).
        user_config: optional dict merged into the user mycroft.conf first.

    Returns:
        {"seconds": boot time, "skills": loaded skill ids,
         "skipped_threads": thread names that were deferred or left out}
    """
    global _bus, _manager
    t0 = time.time()
    _distribution_layer()    # before anything reads the configuration
    # a whole Emkay from a file (whole.py, #332): laid in before anything reads it
    from . import whole
    restored = whole.from_start()
    # Emkay Terminal's edits to installed packages (terminal.py, #305) laid back,
    # before anything imports OVOS: the settings below already load its pipelines,
    # and what is imported by then stays the version without the edit
    from . import terminal
    terminal.apply_overlay()
    if user_config:
        write_user_config(user_config)
    # a ready-made setup (setup.py, #325): its language and settings first
    from . import setup as ready_setup
    the_setup = ready_setup.current()
    ready_setup.before_settings(the_setup)
    from ovos_config import Configuration
    from ovos_utils.fakebus import FakeBus
    from ovos_bus_client.message import Message

    report("boot.settings")
    done = int(read_user_config().get("emkay_mobile_defaults") or 0)
    _phone_language()        # first: the defaults below depend on the language
    _phone_timezone()        # before skills load: some read it once (alerts)
    Configuration.reload()
    write_user_config(_browser_defaults(done))
    Configuration.reload()
    profile_new = _profile_step()
    light_after_crash = _light_after_crash()
    # … and its skills, learner, lock and scripts, before the skills load
    ready_setup.before_skills(the_setup)
    whole.install_pending()   # … and the skills a restored Emkay had installed
    # the default session keeps its own copy of the configuration from when
    # it was made (location and time zone, but also the intent pipeline and
    # its blacklist), and it was made before the steps above: make it again
    # from what they wrote, as the browser PHAL plugin does for a new location
    from ovos_bus_client.session import SessionManager
    SessionManager.reset_default_session()
    # the last log lines kept from here on, for Emkay Terminal's ologs (#305)
    terminal.keep_logs()
    if sys.platform == "emscripten":
        browser.adapt_ovos()

    from ovos_core.skill_manager import SkillManager
    _bus = FakeBus()
    if on_message is not None:
        _bus.on("message", on_message)
    _follow_config_changes(_bus)
    if sys.platform == "emscripten":
        _browser_installer()
    with _BootSteps() as steps:   # the start screen follows each step
        _manager = SkillManager(_bus,
                                enable_file_watcher=False,   # nothing edits files behind OVOS here
                                enable_installer=True,       # ovos.pip.install, see pip.py
                                enable_event_scheduler=True,
                                enable_skill_api=True,
                                enable_intent_service=True)
        if _manager.event_scheduler is not None and sys.platform == "emscripten":
            _drive_scheduler(_manager.event_scheduler)
        # after an install or removal, SkillManager itself loads, reloads or
        # unloads skills (its handlers for ovos.pip.install.complete etc.)
        # SkillManager.run() minus its 30 s rescan loop (a service loop, see
        # browser.FOREVER_LOOPS): load the skills, then announce readiness.
        steps.manager = _manager
        # the teachers are loaded when they are first needed (lazy_teachers.py, #275)
        _put_off_teachers(Configuration().get("lang", "en-US"))
        steps.loading_skills = True
        _manager._load_new_skills()
    _bus.emit(Message("mycroft.skills.initialized"))
    _manager.status.set_ready()
    if sys.platform == "emscripten":
        _warm_models_soon()
    loaded = sorted(_manager.plugin_skills.keys())
    return {"seconds": round(time.time() - t0, 2), "skills": loaded,
            "lang": Configuration().get("lang", "en-US"),
            "wake_word": Configuration().get("listener", {}).get("wake_word"),
            # the wake word's own settings (hotwords.<name>: module, model,
            # sensitivity, trigger_level), as ovos-dinkum-listener loads its
            # plugin from them; the page runs the same engine (wakeword.js)
            "hotword": Configuration().get("hotwords", {}).get(
                Configuration().get("listener", {}).get("wake_word") or "", {}),
            "stt_module": Configuration().get("stt", {}).get("module"),
            "light_after_crash": light_after_crash,   # "model" / "profile": app.js says so
            # a user mycroft.conf that couldn't be read, kept next to it (#307): app.js says so
            "conf_broken": os.path.basename(broken_kept) if broken_kept else None,
            # Emkay Light or the full Emkay (profile.py, #210), and whether
            # this start chose it (the first start says which)
            "profile": (read_user_config().get("emkay") or {}).get("profile") or "full",
            "profile_new": profile_new,
            "restored": restored,   # files laid in from a whole Emkay (whole.py), -1 refused, 0 none
            # the ready-made setup it was started with (setup.py, #325), {} when none
            "setup": {k: the_setup.get(k) for k in ("id", "name", "persist", "age", "terminal", "idle_reset", "tap_to_talk")
                      if the_setup.get(k) is not None},
            # where it hears and speaks, for the privacy chip (web/privacy.js)
            "speech_route": privacy.route(),
            # how the page listens, from OVOS' own listener settings
            # (ovos-dinkum-listener's): end of speech, time limits, the
            # confirm-listening sound
            "listener": {k: Configuration().get("listener", {}).get(k) for k in
                         ("silence_end", "recording_timeout", "recording_timeout_with_silence")},
            "confirm_listening": Configuration().get("confirm_listening", True),
            # wakeword / hybrid / continuous, as ovos-dinkum-listener (listener.py)
            "listen_mode": listener.listen_mode(),
            "start_listening_sound": Configuration().get("sounds", {}).get(
                "start_listening", "snd/start_listening.wav"),
            "error_sound": Configuration().get("sounds", {}).get("error", "snd/error.mp3"),
            "skipped_threads": list(browser.STARTED)}


# Emkay Dev: while a page listens for itself (dev.capture, Emkay Blocks'
# "make it by talking", emkay-voice/blocks#12) what is said goes to the page
# as emkay.dev.heard – not to the skills.
dev_capture = False


def utterance(text: str, lang: str = None, session=None, context: dict = None):
    """Put what the user said on the bus, the way ovos-dinkum-listener does
    (`context`: what the audio transformers found, as dinkum's stt_context)."""
    from ovos_bus_client.message import Message
    from ovos_bus_client.session import SessionManager
    from ovos_config import Configuration
    lang = lang or Configuration().get("lang", "en-US")
    if dev_capture:
        _bus.emit(Message("emkay.dev.heard", {"utterance": text, "lang": lang}))
        return
    sess = session or SessionManager.get_default_session()
    _bus.emit(Message("recognizer_loop:utterance",
                      {"utterances": [text], "lang": lang},
                      {**(context or {}), "session": sess.serialize(), "source": "emkay",
                       "destination": "skills"}))


def emit(msg_type: str, data: dict = None, context: dict = None):
    """Emit one message on the bus."""
    from ovos_bus_client.message import Message
    _bus.emit(Message(msg_type, data or {}, context or {}))


def bus():
    """The bus OVOS runs on (None before start())."""
    return _bus
