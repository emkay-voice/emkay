"""The "now playing" screen for what ovos-media plays.

ovos-media plays music, radio and podcasts (through ovos-audio-plugin-browser,
the page's <audio> element) but shows nothing itself: on a device the screen
came from the classic OCP player (ovos-plugin-common-play, now deprecated),
whose GUI filled the `ovos.common_play` namespace. The GUI clients still
have the pages for it: ovos-gui-web (and ovos-gui-visage) draw `ovos.common_play/OVOSSyncPlayer`
(cover, title, artist, a "live" badge, position, and buttons) from the same
values the classic OCP set.

This fills them, from what is already on the bus:

- ovos.common_play.play: what OCP asked ovos-media to play, with title,
  artist and image;
- ovos.common_play.player.state: paused, playing again, or stopped;
- ovos.common_play.playback_time: the player's position and length.

The page's buttons come back as ovos.common_play.pause / resume / stop /
next / previous / seek (ovos-gui turns the GUI event into
"<namespace>.<event>"), which ovos-media answers itself.

A game or anything else a skill plays itself (PlaybackType.SKILL, "play
ludo") has no page here: the skill shows its own.

It belongs in ovos-media or OCP itself, and is proposed there; once one of
them shows the page, start() leaves it to them.
"""
from ovos_bus_client.apis.gui import GUIInterface
from ovos_utils.ocp import PlaybackType, PlayerState

#: the GUI namespace and page the classic OCP used, and the screen draws
#: seconds a paused player's page stays before the face comes back
PAUSED_HIDE = 20
NAMESPACE = "ovos.common_play"
PAGE = "OVOSSyncPlayer"


def _image(entry: dict) -> str:
    """A picture the page can show: http(s) or data: (the GUI clients' rule)."""
    for key in ("image", "skill_icon", "bg_image"):
        value = str(entry.get(key) or "")
        if value.startswith(("http://", "https://", "data:")):
            return value
    return ""


class NowPlaying:
    def __init__(self, bus):
        self.bus = bus
        self.gui = GUIInterface(NAMESPACE, bus=bus)
        self.entry = None      # what plays now (a dict), when it has a page here
        self.showing = False
        self._timer = None
        bus.on("ovos.common_play.play", self._on_play)
        bus.on("ovos.common_play.player.state", self._on_state)
        bus.on("ovos.common_play.playback_time", self._on_time)
        # "stop" (a story stopped with its bookmark too): back to the face at once
        bus.on("mycroft.stop", lambda message: self._hide())

    def _on_play(self, message):
        entry = (message.data or {}).get("media") or {}
        if int(entry.get("playback", -1)) == int(PlaybackType.SKILL):
            self.entry = None                # the skill shows its own screen
            self._hide()
            return
        self.entry = entry
        self._fill(entry)
        # ovos-media answers the same message before this handler hears it,
        # so its "playing" has been said already: the page shows now, and a
        # stream that fails is taken away by the "stopped" that follows
        self.gui["status"] = "Playing"
        if not self.showing:
            self.gui.show_page(PAGE, override_idle=True)
            self.showing = True

    def _fill(self, entry: dict):
        g = self.gui
        g["playerBackend"] = PAGE
        g["uri"] = entry.get("uri") or ""
        g["title"] = entry.get("title") or entry.get("phrase") or ""
        g["artist"] = entry.get("artist") or entry.get("skill_name") or ""
        g["image"] = _image(entry)
        g["bg_image"] = g["image"]
        length = int(entry.get("length") or 0)      # ms; 0: live or unknown
        g["duration"] = length
        g["length"] = length
        g["position"] = 0
        g["canPrev"] = False
        g["canNext"] = False
        g["loopStatus"] = "None"
        g["shuffleStatus"] = False

    def _on_state(self, message):
        state = (message.data or {}).get("state")
        if self.entry is None:
            return
        if state == PlayerState.PLAYING:
            self._later(None)
            self.gui["status"] = "Playing"
            if not self.showing:
                self.gui.show_page(PAGE, override_idle=True)
                self.showing = True
        elif state == PlayerState.PAUSED:
            # paused: the page stays a while for its play button, then the
            # screen goes back to the face; "continue" brings the page back
            self.gui["status"] = "Paused"
            self._later(PAUSED_HIDE)
        elif state == PlayerState.STOPPED:
            self.entry = None
            self._hide()

    def _later(self, seconds):
        """Hide the page in `seconds` (None: don't); timers run on the
        browser's event loop here (browser.py)."""
        import threading
        if self._timer:
            self._timer.cancel()
            self._timer = None
        if seconds:
            self._timer = threading.Timer(seconds, self._hide)
            self._timer.daemon = True
            self._timer.start()

    def _on_time(self, message):
        if not self.showing:
            return
        data = message.data or {}
        if data.get("length"):
            self.gui["duration"] = self.gui["length"] = int(data["length"])
        # only with a known length: a live stream's page counts the time
        # itself, and the GUI clients read a position as seconds when the
        # length is 0
        if self.gui.get("length"):
            self.gui["position"] = int(data.get("position") or 0)

    def _hide(self):
        if not self.showing:
            return
        self.showing = False
        if self.gui.get("status") != "Paused":
            self.gui["status"] = "Stopped"
        self.gui.release()          # the screen goes back to the face


_now_playing = None


def start(bus):
    """Start it, unless OCP shows the page itself (ovos-ocp-pipeline-plugin
    with ocp_pipeline/legacy_gui.py, proposed upstream from this module)."""
    global _now_playing
    try:
        import ocp_pipeline.legacy_gui  # noqa: F401
        print("[emkay] OCP shows its own now playing page")
        return None
    except ImportError:
        pass
    _now_playing = NowPlaying(bus)
    return _now_playing
