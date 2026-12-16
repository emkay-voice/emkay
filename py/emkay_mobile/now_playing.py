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
from ovos_bus_client.message import Message
from ovos_utils.ocp import PlaybackType, PlayerState

#: the GUI namespace and page the classic OCP used, and the screen draws
#: seconds a paused player's page stays before the face comes back
PAUSED_HIDE = 20
NAMESPACE = "ovos.common_play"
PAGE = "OVOSSyncPlayer"
#: OCP's LoopState as the GUI pages name it
LOOP = {0: "None", 1: "Playlist", 2: "Track"}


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
        self.queue = []
        self._timer = None
        bus.on("ovos.common_play.play", self._on_play)
        bus.on("ovos.common_play.player.state", self._on_state)
        bus.on("ovos.common_play.playback_time", self._on_time)
        # "stop" (a story stopped with its bookmark too): back to the face at once
        bus.on("mycroft.stop", lambda message: self._hide())
        # the player page's own buttons (ovos-gui-web): the queue, shuffle,
        # repeat and the volume. ovos-media answers the rest itself and says
        # nothing back about shuffle and repeat, so its status is asked for
        bus.on("ovos.common_play.status.response", self._on_status)
        bus.on("ovos.common_play.media.state", self._ask_status)
        for topic in ("shuffle.toggle", "shuffle.set", "shuffle.unset",
                      "repeat.toggle", "repeat.set", "repeat.unset",
                      "next", "previous"):
            bus.on(f"ovos.common_play.{topic}", self._ask_status)
        bus.on("ovos.common_play.volume.set", self._on_volume_set)
        bus.on("mycroft.volume.get.response", self._on_volume)
        bus.on("mycroft.volume.set", self._on_volume)

    def _on_play(self, message):
        entry = (message.data or {}).get("media") or {}
        # a video shows itself: ovos-media's video player is the screen
        # (ovos-media-plugin-qt5), which puts up OCP's video page
        if int(entry.get("playback", -1)) == int(PlaybackType.VIDEO):
            self.entry = None
            self._later(None)
            self.showing = False
            return
        if int(entry.get("playback", -1)) == int(PlaybackType.SKILL):
            self.entry = None                # the skill shows its own screen
            self._hide()
            return
        self.entry = entry
        self.queue = [e for e in (message.data or {}).get("playlist") or []
                      if isinstance(e, dict)][:50]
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
        g["playlist"] = [{"title": e.get("title") or "",
                          "artist": e.get("artist") or "",
                          "uri": e.get("uri") or "",
                          "image": _image(e)} for e in self.queue]
        at = next((i for i, e in enumerate(self.queue)
                   if e.get("uri") == entry.get("uri")), -1)
        g["playlistPosition"] = at
        g["canPrev"] = at > 0
        g["canNext"] = 0 <= at < len(self.queue) - 1
        if g.get("loopStatus") is None:
            g["loopStatus"] = "None"
        if g.get("shuffleStatus") is None:
            g["shuffleStatus"] = False
        self._ask_status()
        self.bus.emit(Message("mycroft.volume.get"))

    def _ask_status(self, message=None):
        """Ask a moment later, so ovos-media has handled the same message
        (a shuffle toggle, say) before it answers."""
        import threading
        if self.entry is None:
            return
        timer = threading.Timer(0.3, lambda: self.bus.emit(Message("ovos.common_play.status")))
        timer.daemon = True
        timer.start()

    def _on_status(self, message):
        """ovos-media's status: what plays now (after next/previous), the
        place in the queue, shuffle and repeat."""
        if self.entry is None:
            return
        data = message.data or {}
        g = self.gui
        for key in ("title", "artist"):
            if data.get(key):
                g[key] = data[key]
        if str(data.get("image") or "").startswith(("http://", "https://", "data:")):
            g["image"] = g["bg_image"] = data["image"]
        if "shuffle" in data:
            g["shuffleStatus"] = bool(data["shuffle"])
        if data.get("loop_state") is not None:
            g["loopStatus"] = LOOP.get(int(data["loop_state"]), "None")
        at = data.get("playlist_position")
        size = int(data.get("playlist_size") or len(self.queue))
        if isinstance(at, int) and at >= 0:
            g["playlistPosition"] = at
            g["canPrev"] = at > 0
            g["canNext"] = at < size - 1 or bool(data.get("shuffle"))

    def _on_volume_set(self, message):
        """The page's volume slider: OVOS' own volume message."""
        percent = (message.data or {}).get("percent")
        if isinstance(percent, (int, float)):
            self.bus.emit(Message("mycroft.volume.set",
                                  {"percent": max(0.0, min(1.0, float(percent)))}))

    def _on_volume(self, message):
        percent = (message.data or {}).get("percent")
        if isinstance(percent, (int, float)) and self.entry is not None:
            self.gui["volume"] = round(float(percent), 2)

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
    _video_meta_without_waiting()
    return _now_playing


def _video_meta_without_waiting():
    """ovos-media-plugin-qt5 (the screen as the video player) answers the
    screen's "what is playing" by waiting on the bus for OCP's status; in
    the page that would hold up every bus handler. It already keeps the
    title from OCP's status answers, so it answers with those at once."""
    try:
        from ovos_plugin_qt5 import QT5BaseService
    except ImportError:
        return
    QT5BaseService.track_info = lambda self: {"title": self.title, "artist": self.artist}
