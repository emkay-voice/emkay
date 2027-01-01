# <img src='https://raw.githubusercontent.com/emkay-voice/design/main/icons/emkay.png' card_color='#000000' width='50' height='50' style='vertical-align:bottom'/> Emkay

A stock [OpenVoiceOS](https://openvoiceos.org) running **in a browser** – on a
phone, a tablet, a TV or a Raspberry Pi in kiosk mode; no app store, no
sideloading, nothing to install – with Emkay's own face and screen
([ovos-gui-web](https://github.com/emkay-voice/ovos-gui-web), a web-native GUI-1
client that draws skills' pages like a Mark II does).

"Emkay" is "MK" said out loud, a nod to Mycroft's Mark I and Mark II.

> **Status: early alpha.** OVOS core, the installer's 22 default skills,
> ovos-gui with the homescreen and the Mark II face boot in the browser
> (about 2½ minutes the first time on a PC, longer on a phone). A typed or
> spoken question goes the whole way: intent, skill, the public OVOS TTS
> server, sound and the face's mouth. The stock ovos-control-panel opens
> from the ⚙ menu.
>
> Open it: <https://app.emkay.ai/> (built by GitHub Actions). Project page:
> <https://emkay.ai/>.

## What it is

The same OVOS an [ovos-installer](https://github.com/OpenVoiceOS/ovos-installer)
device gets, on the **alpha** channel, compiled to WebAssembly with
[Pyodide](https://pyodide.org):

| Part | What runs |
|---|---|
| Core | `ovos-core[plugins]` – SkillManager, IntentService and the pipeline plugins (m2v, padatious, adapt, …) on an in-process bus |
| Skills | the installer's default skills (ovos-core's essential, internet and audio groups), named one by one so those that cannot work in a browser are not shipped, plus skills that answer without servers (calculator, geography, geometry, NATO alphabet, morse code), short facts from Wikidata (who leads a country, where places are), jokes, reading aloud (Andersen, Grimm and 1001 Nights from Wikisource and their own sites, and your own documents), internet radio and the news, your own music from a folder on the device (the control panel's Local media page; played where the files are, nothing copied), music made on the device (karaoke, the jam band and the MIDI instrument), an exercise coach with moving pictures and the jam band playing along, good manners about swearing and auto volume (both listening to the room on the device), and Emkay's own (about Emkay, Guardian, the skill store, kiosk). The plugins of ovos-core's "plugins" group are named one by one too, without padacioso, the translation plugins (OVOS' translation servers, which a web page may not ask) and persona. Left out because they cannot work in a browser, and installable from the control panel all the same: DuckDuckGo and Wolfram Alpha (servers a web page may not read), speedtest, audio recording, dictation, IP address, diagnostics and boot-finished (they need the device itself); ovos-skill-personal gives way to Emkay's own about-emkay, and hello world (a demo) and the horoscopes (they need translation) are left out. See [`requirements/browser.txt`](requirements/browser.txt) and `boot.py`. |
| Speech | on the device: `ovos-stt-plugin-whisper-browser` (Whisper, Røst for Danish) and `ovos-tts-plugin-piper-browser` (Piper), with OpenVoiceOS' public servers (`ovos-stt-plugin-server`, `ovos-tts-plugin-server`) only when the user chooses them, also while the models download the first time; "Hey Emkay" as the wake word. Emkay's choice as a device (defaults v13, `boot.py`): what is said stays on the device, and the public servers are not used for every sentence. All of it can be changed in the settings. |
| Screen | `ovos-gui` + `ovos-skill-homescreen`, drawn by [ovos-gui-web](https://github.com/emkay-voice/ovos-gui-web) (face packs, skills' own pages, the screensavers full screen) |
| Setup | the stock `ovos-control-panel`, in the ⚙ menu |
| Network | a log of everything Emkay contacts, by day and service, under the listening icon ([docs/network-log.md](docs/network-log.md)) |
| X-ray | how Emkay understood a sentence, step by step: what it heard, each pipeline stage with how sure it was and who won, what left the house, and which voice answered – with the code behind each step, and the skill's own lines to play back slowly – from *What happened?*, or opened by a skill on the bus (AI Teacher; Guardian's "show me how you understood it") ([docs/xray.md](docs/xray.md)) |
| Where it listens, speaks and thinks | Emkay's own menus under the listening icon: on the device, the browser's own recognition and voices ([ovos-tts-plugin-browser](https://github.com/emkay-voice/ovos-tts-plugin-browser): a voice on the device keeps it there, one on the net shows amber; the browser's recognition runs on the device with `processLocally` where the browser can, and offers to download the language – the browser's own icon, amber only when it leaves the device), OpenVoiceOS' servers, or the house; a plain `stt.module` / `tts.module` change, the same as in the control panel |
| One code | when the control panel has an access token, Emkay's own settings ask for the same code; going offline and online never does |
| Local only | "go offline": speech and voice on the phone, nothing you say leaves it, a green shield on the listening icon ([docs/local-only.md](docs/local-only.md)) |
| Settings | speech recognition, voice and wake word change without a restart, with the download shown on screen; a new language offers a restart for its skills ([docs/settings-live.md](docs/settings-live.md)) |

See [`requirements/`](requirements) for the exact lists.

Skills install the usual way – they are Python packages, and everything in
`~/.config` and `~/.local` lives in the browser's IndexedDB. The control
panel's Backup page (⚙ → Control panel) downloads the settings to the
phone and restores them, so they survive clearing the browser.

## How it fits together

```
page (web/app.js)                 Web Worker (web/worker.js + Pyodide)
 ├─ ovos-gui-web (screen)  ◄───► BrowserGuiClient ─ ovos-gui ─┐
 │   core + gui websockets       (and every bus message)       │
 ├─ microphone → 16 kHz PCM  ───► speech.heard → STT plugin    ├─ FakeBus ─ ovos-core
 ├─ speaker ◄─ WAV + visemes ◄─── speech.on_speak → TTS plugin ┘            + skills
 ├─ corners: what happened (top left); where Emkay hears, speaks and thinks, local only and what was sent out (the listening icon)
 └─ menu (⚙): microphone and speaker, the screen, the store, the control panel (the stock OpenVoiceOS one, in Emkay's look), about
```

- `py/emkay_mobile/boot.py` starts OVOS the way `ovos_core.__main__` does.
- `py/emkay_mobile/gui.py` makes the page a GUI client of ovos-gui. The screen
  is [ovos-gui-web](https://github.com/emkay-voice/ovos-gui-web)
  ([`tools/fetch_gui_web.py`](tools/fetch_gui_web.py) takes a pinned release);
  [`web/gui-web.js`](web/gui-web.js) gives it the two channels a GUI-1 client
  has on a device: the bus and ovos-gui's legacy GUI socket, and places
  Emkay's corners in its shell. A tap on the face, the resting screen or a
  quiet part of a page starts listening; a page's own buttons (timers, media,
  lists, choices) do what they say, and a sideways swipe goes back.
- `py/emkay_mobile/speech.py` runs whatever STT/TTS plugin `mycroft.conf` names.
- `web/worker.js` downloads the bundle once, caches it, and mounts IndexedDB.

## How the browser differs from a device

We stay as close to OVOS as possible; these are the places where the browser
forces a workaround:

- **No threads.** Pyodide cannot start OS threads. Thread pools run their
  work at once, timers go on the browser event loop, `Event.wait` and
  `time.sleep` return at once, and service loops that never return are not
  started; the event scheduler is driven from the loop instead. A
  `Condition.wait`/`Queue.get` without a timeout raises where it was made
  instead of freezing the page, and ovos-workshop's scheduler-request
  thread is replaced by work on the loop
  ([`browser.py`](py/emkay_mobile/browser.py)).
- **Native packages without a WebAssembly build** (rapidfuzz, PyStemmer,
  pyahocorasick, marisa-trie, psutil, timezonefinder, tokenizers) get small
  pure-Python stand-ins ([`shims/`](py/emkay_mobile/shims)). The tokenizers
  stand-in is checked token for token against the real one
  (`tools/check_tokenizers_shim.py`).
- **m2v uses one model per language** (via the plugin's documented `models`
  setting) instead of the 141 MB multilingual default.
- **Padatious is pre-trained.** Training its networks takes minutes in
  WebAssembly, so [`tools/build_intent_cache.py`](tools/build_intent_cache.py)
  trains them on normal CPython with the same versions, one CI job per
  language, and the phone loads the cache. Padaos' prefilter warm-up is
  skipped (it only speeds queries up).
- **ovos-gui is held at 1.5.4a1** and its websocket server is not started; the
  page is its client directly. 1.6 moved GUI clients to adapter plugins
  (ovos-gui-plugin-*), which is the way forward once it is released.
- **The phone's "hardware"** is a PHAL plugin whose device is the page
  ([ovos-phal-plugin-browser](https://github.com/emkay-voice/ovos-phal-plugin-browser), its own package). Volume answers `mycroft.volume.*`
  exactly like ovos-PHAL-plugin-alsa, with the page's output gain as the
  mixer. Location works like ovos-phal-plugin-ipgeo (assistant config
  layer, `ovos.ipgeo.update`), but from the browser's geolocation, since
  ipgeo's `http://` service cannot be called from an https page; until the
  user allows it, OVOS gets the browser's time zone. It ships as an
  ordinary installed PHAL plugin (`ovos-phal-plugin-browser`, entry point
  `opm.phal`), so the control panel sees it. Also in it, each with the bus
  contract of the plugin a device uses:
  - power, factory reset and language as ovos-PHAL-plugin-system
    (in [ovos-phal-plugin-browser](https://github.com/emkay-voice/ovos-phal-plugin-browser)): reboot and
    "restart the services" reload the page, shutdown darkens it until
    tapped, factory reset wipes what the system plugin wipes and starts
    over; there is no SSH;
  - connectivity as ovos-PHAL-plugin-connectivity-events, from the
    browser's online/offline state (in [ovos-phal-plugin-browser](https://github.com/emkay-voice/ovos-phal-plugin-browser));
  - the phone's sensors as ovos-PHAL-sensors reports them
    (`ovos.phal.sensor`, shown on the control panel's Sensors page):
    battery and charging, network type and speed, screen on and
    orientation, moving or still, how the phone lies (face up, face down,
    upright), compass direction, ambient light, storage, memory and CPU
    cores – whichever the browser has, and only when a value changes;
  - the camera as ovos-PHAL-plugin-camera (`ovos.phal.camera.*`), except
    that `b64_frame` is a JPEG rather than OpenCV's raw pixel buffer;
  - someone there, seen by the camera (the `camera_presence` sensor, off
    until turned on on the control panel's Browser device page): the screen
    dozes when no face has been seen for a while or the room is dark, wakes
    when a face shows up, and someone who comes and looks straight at Emkay
    gets the face, listening – no wake word needed, once a visit. Reported
    as `camera_person`, `camera_looking` and `camera_light`. It looks at a
    tiny grey copy of the picture for movement and darkness, and only then
    at a 320 px frame for faces, with OpenCV's
    [YuNet](https://huggingface.co/opencv/face_detection_yunet) (227 KB,
    MIT; [`fetch_vision_models.py`](tools/fetch_vision_models.py)) in a
    worker of its own – about 20 ms a frame on a PC, so older tablets
    manage it too. No picture is kept or leaves the device
    ([`presence.js`](web/presence.js), [`presence-worker.js`](web/presence-worker.js));
  - MIDI keyboards plugged into the device (the `midi` sensor, off until
    turned on; Web MIDI – Chrome, Edge, Opera, desktop Firefox, not Safari):
    every key goes on the bus as `ovos.midi.input`, the same as
    ovos-phal-plugin-midi sends on a device, so the music teacher and the
    jam band hear exactly what is played; `midi_thru` also plays it on
    Emkay's own synth, for a keyboard without sound of its own.
  The page side is [`device.js`](web/device.js).
- **Music, radio and podcasts** play through ovos-audio's own
  `AudioService`, unchanged, as on a device without ovos-media. Its player
  is [ovos-audio-plugin-browser](https://github.com/emkay-voice/ovos-audio-plugin-browser)
  (its own package) instead of mpv or vlc, which a browser cannot start: it
  sends each command as an `ovos.audio.browser.*` bus message, and the page
  plays it in an `<audio>` element ([`media.js`](web/media.js)) and reports
  back. OCP hands its results to it (`"legacy": true`, as OCP does without
  ovos-media), and the music is turned down while OVOS speaks or listens.
  Video is shown on the screen by its sibling,
  [ovos-video-plugin-browser](https://github.com/emkay-voice/ovos-video-plugin-browser),
  also a station's own player that is a web page.
  An https page cannot play `http://` streams, so stations without an
  https address fail with a clear reason and OCP tries its next result.
  The "now playing" screen is OCP's own page (`ovos.common_play/OVOSSyncPlayer`,
  which the screen draws). In legacy mode nothing fills it on a device
  either (the classic OCP player did, and is deprecated), so
  [`now_playing.py`](py/emkay_mobile/now_playing.py) does, from OCP's
  results and AudioService's state, and turns its buttons into AudioService
  commands. It belongs in OCP itself, and goes there as a PR.
- **Speech to text** is OVOS' configured STT plugin, as on a device
  (Whisper on the device by default, defaults v13; the public OVOS servers
  only when chosen). One more plugin ships with the
  site: **ovos-stt-plugin-browser**, the browser's own speech recognition
  (Web Speech API – Google's in Chrome on Android, Apple's on an iPhone),
  picked in the control panel like any other STT
  ([ovos-stt-plugin-browser](https://github.com/emkay-voice/ovos-stt-plugin-browser), its own package). It handles languages
  the public servers do not (Danish, for one) and shows the words as you
  speak; the audio goes to Google or Apple. The browser listens itself, so
  Emkay lets the microphone go meanwhile; where the browser has no speech
  recognition (Firefox), `stt.fallback_module` transcribes the recording.
- **The wake word** is OVOS' own `listener.wake_word` ("hey_emkay" by
  default since defaults v13, "hey_mycroft" before), heard with the plugin OVOS' config names for it
  (`hotwords.<name>.module`), as ovos-dinkum-listener would load it, in a
  Web Worker of its own ([`wakeword.js`](web/wakeword.js), onnxruntime-web):
  - `ovos-ww-plugin-precise-onnx`, OVOS' default for "hey mycroft": the
    Mycroft Precise model from
    [precise-lite-models](https://github.com/OpenVoiceOS/precise-lite-models),
    run with [precise-onnx-js](https://github.com/TigreGotico/precise-onnx-js)
    (a port of that plugin's inference: the same features, calibration and
    trigger detector, so `sensitivity` and `trigger_level` work as on a
    device; Apache-2.0)
  - `ovos-ww-plugin-openwakeword`: [openWakeWord](https://github.com/dscripka/openWakeWord)'s
    own models and streaming pipeline ("hey_jarvis", "alexa", or
    "hey_mycroft" when configured; code Apache-2.0, pre-trained models
    CC BY-NC-SA 4.0, non-commercial), and Emkay's own **"hey M K"**
    (`hey_emkay`, trained with
    [hey-emkay-wakeword](https://github.com/emkay-voice/hey-emkay-wakeword),
    same licence). Its `hotwords` entry is in Emkay's defaults (step 11
    in `boot.py`), and since step 13 it is the wake word where it was
    still "hey_mycroft"; **Wake word** under Voice settings in the control
    panel changes it back. The setting is:

    ```json
    {"listener": {"wake_word": "hey_emkay"},
     "hotwords": {"hey_emkay": {"module": "ovos-ww-plugin-openwakeword",
                                "threshold": 0.8, "listen": true}}}
    ```

  The microphone stays open while Emkay is on screen – a phone or
  tablet used as an assistant is usually on its charger – and listening
  pauses while Emkay records, speaks or is muted. Hearing it does what
  ovos-dinkum-listener does (`recognizer_loop:wakeword`, then listen).
  Tapping the screen still works. The browser's noise suppression and
  automatic gain are off (they distort speech); echo cancellation is on.
- **The listener's microphone controls** (`mycroft.mic.get_status`, `mute`,
  `unmute`) are answered as ovos-dinkum-listener does; a muted mic does not
  listen.
- **The listening modes** are dinkum's: `wakeword` (the default), `hybrid`
  (`listener.hybrid_listen`: after a question it listens on without the wake
  word for 10 s, and a skill becoming active – a skill in a conversation –
  starts the 10 s again), `continuous` (`listener.continuous_listen`) and
  `sleeping`. A skill can ask with `recognizer_loop:state.get` and change it
  with `recognizer_loop:state.set {"mode": ...}`, as on a device – a teacher
  asks for hybrid listening during a lesson, so a child thinking before the
  answer needs no wake word ([`listener.py`](py/emkay_mobile/listener.py),
  `listenOn` in [`app.js`](web/app.js)). Listening on is quiet: no listening
  sound, and nothing said when nobody spoke.
- **The control panel has no port to listen on.** The stock FastAPI app is
  built with `create_app(bus=..., connect_bus=False)`, as its own tests do,
  and called as ASGI inside the worker ([`panel.py`](py/emkay_mobile/panel.py));
  a Service Worker ([`sw.js`](web/sw.js)) is its network. It prefixes the
  panel's absolute links when the site lives below a path, sets
  `Sec-Fetch-Site` honestly for the panel's cross-site check, lets this
  one site show it in a frame (it forbids all frames otherwise), and gives
  it Emkay's colours through its own CSS variables. A Service Worker's
  responses cannot set cookies, so the Emkay page keeps the panel's sign-in
  cookie for it ([`app.js`](web/app.js)). Pages for hardware a phone does
  not have (Wi-Fi, Mark 1 faceplate, sensors, desktop apps) are left out of
  its menu. The panel is only reachable on the phone itself: a browser tab
  cannot listen on the network.
- **Installing skills** goes through ovos-core's own installer
  (`ovos.pip.install`, also what the control panel's Plugins page uses);
  only the one place it starts pip is replaced
  ([`pip.py`](py/emkay_mobile/pip.py)), since a browser cannot run
  processes. It resolves against OVOS' alpha constraints, takes pure-Python
  wheels from PyPI and unpacks them into `~/.local/lib/python3.14/site-packages`
  (IndexedDB, so they survive a reload). SkillManager then loads the new
  skill at once, as on a device. Packages that ship with the site cannot be
  removed, and a skill whose service only answers on `http://` or without
  CORS will install but cannot reach it from the browser. Installing a
  skill that is already there installs its newest release (the installer's
  `upgrade`), and what was installed in Emkay is kept up to date: half a
  minute after every start Emkay looks for newer releases, by the same rules,
  and installs them ([`updates.py`](py/emkay_mobile/updates.py); off with
  `"auto_update": false` under `skills.installer`). What ships with the site
  follows the site; what came from GitHub is updated from there.
  A GitHub repo can't be cloned in a browser, so its files are fetched one by
  one ([`github.py`](py/emkay_mobile/github.py)) – thousands of requests for
  a skill in many languages. When the commit asked for is a release (its
  version tagged on that commit) that is on PyPI as a pure wheel, that wheel
  is installed instead: the same code in one file, with the commit recorded
  as for any GitHub install.
- **Speaking** is ovos-audio's speak handler without its playback queue
  ([`speech.py`](py/emkay_mobile/speech.py)): ovos-audio's own dialog
  transformer service, the configured TTS, ovos-audio's TTS transformer
  service on the WAV, then the page plays it. Transformers are set up in
  `mycroft.conf` (`dialog_transformers`, `tts_transformers`) or the control
  panel and, as on a device, load when the audio side starts.
- **Language:** the site ships the OVOS languages with 80 % or more of the
  skills translated (en-US, da-DK, de-DE, fr-FR, it-IT, es-ES, gl-ES, ca-ES,
  eu-ES, pt-PT, pt-BR, nl-NL), plus Swedish (sv-SE), machine translated;
  Norwegian (nb-NO) follows once OpenVoiceOS' skills speak it. OVOS' default language is the phone's, when
  it is one of them, else OVOS' own en-US. It is written to the assistant
  layer, as ipgeo does with the location, so a language chosen in the
  control panel always wins. A phone downloads only the pre-trained intents
  and m2v model of the language OVOS boots in; a newly chosen language is
  fetched with a restart, which Emkay offers. Languages OpenVoiceOS has no
  m2v model for (fr, it) run without the m2v pipeline. Emkay's own few
  words (start screen, menu) follow OVOS' language, and the phone's until
  OVOS is up; they are in [`locale/`](locale), one `.dialog` file per text
  as in an OVOS skill.
- **First start** offers the control panel's own setup wizard next to
  starting on the defaults. Its recommendations are limited to plugins that
  run in a browser, and its wake word step is hidden for now.
- **Config changes are followed over the bus** (`configuration.updated`),
  as the services on a device do; the file watcher thread is left out.
- **The screen fills the window** on a phone, a tablet or a PC (an installed
  app or kiosk mode alike): ovos-gui-web lays itself out for any size.
- **Left out:** `ovos-skill-boot-finished` (waits for an audio service and a
  listener that do not exist here).
- **Added to the "ovos" skill profile:** skills that answer without a server
  (calculator, geography, geometry, NATO alphabet, Morse code), and
  reading aloud: `ovos-common-reading-pipeline-plugin` with the providers
  whose sources a browser may read (the OpenVoiceOS blog, Andersen, Grimm, 1001 Nights). A
  browser can only fetch from sites that allow it (CORS), and public
  servers fail more often than a device notices. The pipeline plugin is put
  into OVOS' pipeline where its README says, once; the setup page can move it.
- **Waiting works as with threads** where the browser has JavaScript Promise
  Integration (JSPI: Chrome and Edge 137+, Firefox 153+, Safari 27+, and their
  Android/iOS versions): a `time.sleep`
  or `Event.wait` suspends Python where it is while the worker goes on with
  the page's messages, so a skill that asks back (`get_response`: "for
  when?", "is it that one?", yes/no, quizzes) gets the answer, and `stop`
  reaches a skill that is reading aloud. Without JSPI (older browsers)
  waits return at once, and a question back is asked but not waited
  for ([#20](https://github.com/emkay-voice/emkay/issues/20)). Emkay's own
  ears and voice on the device (Whisper, Piper) need JSPI too, so there
  Emkay says so at the first tap, downloads no model it can't use, and
  offers OpenVoiceOS' servers for that browser – saying first that what you
  say is then sent to them (`tools/probes/nojspi_browser.mjs` checks it).
- **Speech can be made on the phone** with Piper: choose
  [`ovos-tts-plugin-piper-browser`](https://github.com/emkay-voice/ovos-tts-plugin-piper-browser) as the TTS (the control panel's voice
  settings). It is Emkay's stand-in for ovos-tts-plugin-piper, which needs
  onnxruntime and espeak-ng: here piper-phonemize (espeak-ng) and the voice
  run as WebAssembly in the worker (`web/piper.js`, onnxruntime-web; the plugin is its own package). The
  voice for OVOS' language (or `voice` in the plugin's config, a
  [piper-voices](https://huggingface.co/rhasspy/piper-voices) name) is
  downloaded the first time, about 63 MB plus 18 MB of espeak-ng data, and
  kept; until then `tts.fallback_module` speaks. After that nothing leaves the
  phone to speak, and a sentence takes well under a second on a laptop
  ([#3](https://github.com/emkay-voice/emkay/issues/3)). It is not the default yet.
- **[phoonnx](https://github.com/TigreGotico/phoonnx), OpenVoiceOS' new TTS, can be tried** ([#490](https://github.com/emkay-voice/emkay/issues/490)).
  It is not shipped. Install it in the terminal with `pip install "phoonnx[espeak]"`, start Emkay again,
  and choose "Here on the device" under "Where should Emkay speak?". It runs on a stand-in for onnxruntime (`py/emkay_mobile/shims/onnxruntime`), and its voices are kept in
  the browser's cache like Piper's (`web/hub.js`). It needs JSPI too.
  Emkay speaks with Miro's voice and Emkayla ([#494](https://github.com/emkay-voice/emkay/issues/494)) with Dii's, OpenVoiceOS' own, where
  they have the language (`py/emkay_mobile/phoonnx_voices.py`); choose between them in the same menu. Both are CC BY-NC-ND 4.0.
  `voice` and `lang2voice` in the settings win.
- **onnx-asr, OpenVoiceOS' STT for a device, can be tried** ([#492](https://github.com/emkay-voice/emkay/issues/492)). It is not shipped.
  Install it in the terminal with `pip install ovos-stt-plugin-onnx-asr` and choose it as the STT. In Danish it hears with NVIDIA's
  Parakeet 110M (135 MB, [NVIDIA Open Model License](https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/)),
  fetched from Hugging Face. Whisper hears the other languages until we have a model that is small enough (`py/emkay_mobile/onnx_asr.py`).

## The skill store

[store.emkay.ai](https://store.emkay.ai) ([emkay-voice/store](https://github.com/emkay-voice/store))
lists the OVOS skills Emkay can use, by category and in the visitor's language.
Its "Get" opens `app.emkay.ai/?install=<package>`: Emkay opens the control
panel's Plugins page searched for that package, and the panel's own Install
button installs it (Emkay installs nothing on a link's say-so).

## Versions and releases

app.emkay.ai is always the newest build of `main`. The boot screen and
*About Emkay* show which one: `Emkay 0.1.0 · build 123 · abc1234` (the
[VERSION](VERSION) file, the CI run, the commit), so a report can name it.
A release names a tested point: set VERSION, tag `vX.Y.Z` and push; the
release workflow makes the GitHub release with the commits since the last
tag as notes.

Every deploy also publishes the site as one download, the release
[`site`](https://github.com/emkay-voice/emkay/releases/tag/site):
`emkay-site.tar.gz` (with its `.sha256`) and `emkay-site.json` (its
`build.json`). It is a static site – any https server can serve it, at any
path. [Emkay Home](https://github.com/emkay-voice/emkay-home) uses it to
serve Emkay from the house.

## Developing

```bash
npm install --include=dev            # Pyodide, for Node runs
# the wheelhouse and plan.json, built fresh from requirements/ with Python
# 3.14 exactly as CI does; run it again whenever requirements/ change
tools/sync_wheelhouse.sh

# pre-train padatious (normal CPython venv with requirements/browser*.txt,
# minus ovos-m2v-pipeline), fetch the m2v and wake word models
python tools/build_intent_cache.py build/intent_cache en-US da-DK
python tools/fetch_m2v_models.py build/m2v en-US da-DK
python tools/fetch_wakeword_models.py build/oww
python tools/fetch_vision_models.py build/vision   # needs: pip install onnx

# build and serve the site on http://127.0.0.1:8080/
EMKAY_M2V=build/m2v EMKAY_OWW=build/oww EMKAY_VISION=build/vision python3 tools/build_site.py wheelhouse plan.json build/intent_cache
python3 tools/serve.py

# or run OVOS in Pyodide under Node
node tools/node_smoke.mjs wheelhouse plan.json "what time is it"
```

A change that is only in `web/` (the page, the menus, the shim) needs no
build: `tools/try_branch.py` serves this checkout's `web/` and texts and takes
the rest from app.emkay.ai's newest build (or `--from` another), cached in
`build/try-cache/` (#292):

```bash
python3 tools/fetch_gui_web.py    # once: the screen (ovos-gui-web)
python3 tools/fetch_profiles.py   # once: the ready-made profiles
python3 tools/fetch_bus_names.py  # once: each bus message under one name (ovos-bus-names)
python3 tools/try_branch.py       # http://127.0.0.1:8090/
```

`tools/probes/` holds measurement scripts for `tools/node_run.mjs` and the
headless-browser tests (`*_browser.mjs`). `tools/probes/ci.py` serves the built
site and runs the browser tests, as CI does before every deploy:

```bash
CHROME=/path/to/chrome python3 tools/probes/ci.py
```

A new feature brings its probe, so the next pull request can't quietly break
it – see [CONTRIBUTING.md](CONTRIBUTING.md).

A pull request that is a **draft** gets a fast build, to try on a phone soon: it borrows main's trained intents and wheels where it
can, and runs only a short test. Mark it **ready for review**, and it gets the full build with every browser test.

### Adding a language

1. Add it to `matrix.lang` in [`.github/workflows/pages.yml`](.github/workflows/pages.yml).
   CI pre-trains padatious for it and fetches its m2v model, if OpenVoiceOS
   publishes one (`tools/fetch_m2v_models.py`).
2. Translate Emkay's own texts: copy [`locale/en-US/`](locale/en-US) to
   `locale/<lang>/` (language lower case, region upper case, e.g. `pt-BR`)
   and translate each `.dialog`
   file, keeping the `{placeholders}`. The build gathers them into
   `texts.json` for [`i18n.js`](web/i18n.js); a language without its own
   folder falls back to one with the same base language, then English.

The texts are laid out like a skill's dialogs so that OVOS' translation
tooling (ovos-localize) can take them over once Emkay lives under
OpenVoiceOS.

## Questions and ideas

Ask, share an idea or show what you made in [Emkay Help](https://github.com/orgs/emkay-voice/discussions/categories/emkay-help) in Emkay's discussions – reading needs no account. Something that doesn't work goes in this repo's [issues](https://github.com/emkay-voice/emkay/issues).

## License

Apache-2.0. Parts that come with their own licence: ovos-gui-web
(Apache-2.0), precise-onnx-js (Apache-2.0), onnxruntime-web
(MIT), piper-wasm (MIT; it contains espeak-ng and its data, GPL-3.0, in
`piper/`), HiveMind-js (Apache-2.0) and @noble/ciphers and @noble/hashes
(MIT) in `hivemind-js/`, and the Piper voices, each with the licence in its
model card ([a list of them](https://github.com/emkay-voice/ovos-tts-plugin-piper-browser#the-voices)).

**The wake word models are not for commercial use.** *Hey Emkay* and
openWakeWord's own are CC BY-NC-SA 4.0. If you build something you sell on
Emkay, choose another wake word. The same goes for the voice *Alan*
(`en_GB-alan-low`, © 2022 Mycroft AI, all rights reserved), Emkay's English
voice until Joe (CC0), if you choose him.
