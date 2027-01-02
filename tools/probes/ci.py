"""Run the headless-browser tests against a built site and check their output.

Each probe (tools/probes/*_browser.mjs) boots Emkay in a real headless
Chromium, does one thing a user does and logs what happened; this runner
serves build/site, runs the probes one after another and checks the lines
each must log. It exits non-zero when one is missing, so CI does not
deploy a site that fails them.

  CHROME=/path/to/chrome python3 tools/probes/ci.py [LOG_DIR]

The logs go to LOG_DIR (default build/probe-logs).

PART=2 PARTS=4 runs the second of four shares, PART=short only the probes in
SHORT: does it start, does it answer, is the screen there (a draft's fast build).
"""
import os
import re
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
URL = "http://127.0.0.1:8080/"

#: probe, extra env, arguments, the lines its log must hold (regex)
PROBES = [
    # Emkay Dev (?dev, #43): a skill sent as files from another window,
    # tested, changed and loaded again; a broken one says why
    ("dev_browser.mjs", {}, [], [
        r"hello: ready=true",
        r'load: ok=true .*"trained":\d',
        r'test "[^"]+": pass – ovos-skill-hello\.emkay-voice:hello\.intent',
        r"other language: skipped",
        r'after reload: pass said \["Reloaded and ready\."\]',
        r'broken: ok=false problems=\["Failed to load skill',
        r'unreadable: ok=false problems=\["__init__\.py, line 2: unterminated string literal',
    ]),
    # not ready yet (#505): a sleepy face and what Emkay waits for until it can answer,
    # "not quite ready" for a question asked before, and no long hold of the worker after the start
    ("ready_browser.mjs", {"ASK": "what time is it", "WATCH_ALL": "1", "WATCH_S": "150", "HOLD_S": "12"}, [], [
        r"waking: \S",
        r'summary: early question got "I\'m not quite ready yet\.',
        r'summary: readiness \{"done":true',
        r"ok   nothing held the worker for 12 s or more",
    ]),
    # Emkay's voice is phoonnx (#490): Miro opens by itself on a fresh phone, in steps that
    # leave room for a question, speaks with his sounds for the mouth, and shows his licence
    ("voice_browser.mjs", {"PHONE": "1"}, [], [
        r"ok   the voice is phoonnx, with nothing installed",
        r"ok   and it is Miro",
        r"ok   a question while the voice opens gets an answer",
        r"ok   the voice opens by itself",
        r"ok   the page said it was fetching the voice",
        r"ok   no step of opening the voice held the worker",
        r"ok   a sentence is spoken with it",
        r"ok   with its sounds for the mouth",
        r"ok   the voice page shows Miro's licence",
        r"ok   no speech server was asked",
        r"all ok",
    ]),
    # ⚙ on the screen (#373, #383): the pinned pages, the whole menu with the OVOS control panel last,
    # a described page drawn, and the panel itself in a page without its own header
    ("settings_browser.mjs", {}, [], [
        r"ok   ⚙ opens on the screen",
        r"ok   ⚙ has the pinned pages as tiles",
        r"ok   Control panel opens the whole menu",
        r"ok   the OVOS control panel is the menu's last row",
        r"ok   the pages the screen can't draw are not listed",
        r"ok   Skills is drawn on the screen",
        r"ok   ‹ goes back to the whole menu",
        r"ok   the OVOS control panel opens in a page",
        r"ok   the panel shows no header of its own, and keeps its menu",
        r"ok   × closes it",
    ]),
    ("setup_browser.mjs", {}, [], [
        r"\| Start ",                            # the first start offers setup
        r"wake step shown: false",              # browser-honest wizard
        r"guide on the screen: true",           # the guide on the screen like the rest (#373)
        # Emkay as a distribution of the panel (boot.py DISTRIBUTION): its
        # own recommendations (Whisper and phoonnx in the browser) and store
        r"setup text:[\s\S]*ovos-stt-plugin-whisper-browser[\s\S]*ovos-tts-plugin-phoonnx",
        r'/api/stores: \{"stores":\[\{"name":"Emkay"',   # the panel shows a store by its name
    ]),
    ("lang_browser.mjs", {"PHONE_LANG": "da-DK"}, [], [
        r"OVOS lang: da-DK",                    # the phone's language
        r"downloaded: \['intents-da-DK', 'm2v-da'\]",   # and only that one
        # texts follow the panel: an entry of the menu reads "Control panel"
        # now (any entries before it, e.g. "Where should Emkay think?")
        r"menu:(?:(?!html lang)[\s\S])*?Control panel",
        r"restart button: Restart to use en-US",
        r"after restart: .*intents-en-US",
    ]),
    # the store's "Get" (#396): one page with the store's words, the first code asked for on the screen,
    # the panel's installer, what to say to it, and installed already when opened again
    ("store_install_browser.mjs", {}, [URL, "ovos-skill-number-facts", "Numbers"], [
        r"ok   Get opens one page on the screen",
        r"ok   it says what it is: Numbers",
        r"ok   the control panel itself is not opened",
        r"ok   no code yet: Install asks for one first",
        r"ok   then the install page again",
        r"ok   Numbers is installed",
        r"ok   it says what to say to it",
        r"ok   the skill is loaded",
        r"ok   the control panel sees that something was installed",
        r"ok   opened again, it says it is installed already",
    ]),
    ("install_browser.mjs", {}, [URL, "ovos-skill-number-facts", "tell me a fact about the number 7"], [
        r"install finished: state=done returncode=0",
        r"new: ovos-skill-number-facts\.openvoiceos",
        r"Successfully uninstalled ovos-skill-number-facts",
    ]),
    # a skill straight from GitHub (#49): ?install=github:..., Install, it
    # answers, it is there after a reload, Update, Remove
    ("github_browser.mjs", {}, [], [
        r'install: gh-status ok',
        r"new skills: ovos-skill-hello-example\.emkay-voice",
        r"asked \"hello from my skill\": answered by the skill",
        r"after reload: still loaded=true",
        r'update: gh-status ok',
        r"after remove: skill gone=true listed=0",
    ]),
    # What happened? (#50, #149): the corner says how the last question
    # went; heard, understood with skill and pipeline, answered, and who
    # answered in words, from the bus as it happens
    ("activity_browser.mjs", {}, [], [
        r"corner: gui-chip happened .*(unmatched|answered)",
        r"setup: Hears with: \S+ – ",
        r"understood: Date time: what_time_is_it \[via ovos-",
        r"understood: Geography: capital_of",
        r"answered: “[^”]+” \[",
        r"heads: .*Date time answered · \d",
        r"heads: .*Not understood",
    ]),
    # "it's Andreas now" with the people of the house, on an Emkay that thinks for itself (#461)
    ("people_browser.mjs", {}, [], [
        r"without a house: speak: (?!Hi Andreas)",
        r"in a house: (?=.*speak: Hi Andreas)(?=.*here\.set: a1)",
        r"time: speak: ",
        r"done: (?=.*speak: Bye)(?=.*here\.set: None)",
    ]),
    # the x-ray (AI Teacher, docs/xray.md): each sentence step by step from
    # the worker – the pipeline stages with their best guess, who won, what
    # was said and with which voice – and the screen opened and closed by a
    # skill on the bus
    ("xray_browser.mjs", {}, [], [
        r'turn "what time is it" final=true winner=ovos-padatious-pipeline-plugin-high ovos-skill-date-time',
        r'turn "blorp zorp quux" final=true winner=ovos-fallback-pipeline-plugin-low',
        # known on the device: Wikipedia isn't asked (something else may be fetched
        # in the background meanwhile, so not simply network=0)
        r'turn "who was Ada Lovelace" final=true winner=ovos-wiki-offline-pipeline ovos-skill-wiki-offline.* network=\d+ to=(?!.*(wikipedia|wikidata))',
        r"ovos-padatious-pipeline-plugin-high no guess=\S+ conf=0\.\d+",   # a guess, not sure enough
        r'said=\["[^"]+"\] voice=ovos-tts-plugin',
        r"screen: 1 \| HEARD \| “blorp zorp quux” \| typed \|\| 2 \| UNDERSTOOD",
        r"before: “what is the capital of France”",
        # depth 2: the code behind the steps
        r'code "what time is it" winner: TimeSkill\.handle_query_time ovos_skill_date_time/__init__\.py:\d+ ovos-skill-date-time .*speak',
        r'code "what time is it" stage:ovos-stop-pipeline-plugin-high: StopService\.match_high ovos_core/',
        r'code "what time is it" voice: \w+\.get_tts ',
        r"shown code: TimeSkill\.handle_query_time · ovos_skill_date_time/__init__\.py, line \d+",
        # depth 3: the skill followed line by line, and played back
        r"record: true",
        r'trace "what time is it" recorded=true skill=ovos-skill-date-time\.openvoiceos steps=\d+ files=__init__\.py.* calls=\["TimeSkill\.handle_query_time"',
        r"player: Step 4 of \d+ \| ",
        # embeddings: how alike m2v finds sentences
        r'meaning available=true "tell me the time"=0\.\d+ "what is time"=0\.\d+',
        r"nearest ovos-skill-date-time\.openvoiceos:what_time_is_it=",
        r"closed by the bus",
    ]),
    ("tx_browser.mjs", {}, [], [
        r"enable: \['ovos-dialog-normalizer-plugin'\]",
        r"spoken: I('ve| have) got (three|tre) apples",   # rewritten before TTS
    ]),
    ("backup_browser.mjs", {}, [], [
        r"backup: 200 application/gzip attachment",   # the panel's Backup page
        r"after restore: unit imperial",
    ]),
    ("mic_browser.mjs", {"SPEECH_WAV": str(REPO / "tools/probes/audio/what_time.wav")}, [], [
        r'captions: \["Listening…","One moment…","“What time is it\?”"',   # tap, STT
        r'second said: \["(It|Currently)',                 # and an answer
    ]),
    # a browser without JSPI (Safari before 27): the page's commands work,
    # the note says so at once, no model is fetched, servers only when chosen
    ("nojspi_browser.mjs", {}, [], [
        r"ok   the note at the first tap: “This browser can't run",
        r"ok   no speech model downloaded",
        r"ok   nothing sent to a speech server before the tap",
        r"ok   the servers are kept for both ears and voice",
        r"PASSED",
    ]),
    # the recordings say "hey mycroft"; Emkay's default is "hey_emkay"
    # (openWakeWord), so the probe switches as the control panel would
    ("wakeword_browser.mjs", {"SPEECH_WAV": str(REPO / "tools/probes/audio/hey_mycroft_what_time.wav"), "ANSWERS": "2", "WAKE_WORD": "hey_mycroft"}, [], [
        r"default wake word engine ready in [0-9.]+s: oww",   # Emkay's own: hey_emkay
        r"wake word engine ready in [0-9.]+s: precise",       # OVOS' hey_mycroft: ovos-ww-plugin-precise-onnx
        r'said: \["(It|Currently)',                        # no tap: the wake word
        r"answer 2; mic: mic[^,]*, wake listening",                # and back waiting for the next one
    ]),
    # a skill asking back (get_response) gets the answer: Python really waits (JSPI, #20)
    # (reading the OVOS blog and stopping it was tried here too; ovosblog is
    # no longer a default skill)
    ("noanswer_browser.mjs", {"QUESTIONS": "set an alarm|in five minutes"}, [], [
        r'"in five minutes": said \["Your alarm is set',
    ]),
    # speech without the wake word, for a minute: Precise must stay quiet
    ("wakeword_browser.mjs", {"SPEECH_WAV": str(REPO / "tools/probes/audio/what_time.wav"), "WAIT_S": "60", "WAKE_WORD": "hey_mycroft"}, [], [
        r"wake word engine ready in [0-9.]+s: precise",
        r"FAILED: timed out waiting for answer 1",
        # and meanwhile the room audio went to the audio transformers (#105):
        # auto volume measured it, without threads of its own (Pyodide)
        r'room: \{"sent":[1-9]',
        r'"ovos-audio-transformer-plugin-autovolume": [1-9][0-9.]*',
        # and overheard manners listened, with its model in onnxruntime-web
        # (shims/onnxruntime) and Emkay's own Whisper as its STT
        r'"ovos-audio-transformer-plugin-overheard-manners": \{"ready": true',
        r'"window_ms": [0-9]+, "pronunciations": [1-9]',     # its model really runs (one 1.5 s window, ms)
    ]),
    # phoonnx (#490), OpenVoiceOS' TTS, is Emkay's voice: it speaks on the phone with
    # onnxruntime-web, as Emkay (Miro) and Emkayla (Dii)
    ("py_browser.mjs", {"ASYNC": "1", "PY": """
import time, wave
from emkay_mobile import boot, speech
from ovos_config import Configuration
assert Configuration()["tts"]["module"] == "ovos-tts-plugin-phoonnx"
Configuration.reload(); speech.reload()
def seconds(text):
    speech._get_tts(text, "/tmp/phoonnx.wav", "en-US")
    with wave.open("/tmp/phoonnx.wav") as w:
        return w.getnframes() / w.getframerate()
plain = seconds("A small cola. Anything else?")
pause = seconds('<speak>A small cola.<break time="900ms"/>Anything else?</speak>')
emkay = speech.tts().voice_info.voice_id
boot.write_user_config({"tts": {"ovos-tts-plugin-phoonnx": {"who": "emkayla"}}})      # Emkayla (#494)
Configuration.reload(); speech.reload()
f"{type(speech.tts()).__name__} speaks: {1 < plain < 6}, a pause is longer: {pause > plain + 0.4}, {emkay}, {speech.tts().voice_info.voice_id}"
"""}, [], [
        r"PhoonnxTTSPlugin speaks: True, a pause is longer: True, OpenVoiceOS/pipertts_en-US_miro, OpenVoiceOS/pipertts_en-GB_dii",
    ]),
    # the mouth follows the sounds (#499): phoonnx tells how long each sound lasts (its
    # durations as an output, web/onnx-split.js), the same audio as fast, and the mouth from it
    ("mouth_browser.mjs", {}, [], [
        r"ok   da-DK: the voice tells its sounds",
        r"ok   da-DK: the sounds are as long as the audio",
        r"ok   da-DK: the mouths end with the audio",
        r"ok   da-DK: an o gives a round mouth",
        r"ok   da-DK: the audio is the same with the durations output",
        r"ok   da-DK: and not slower to make",
        r"ok   da-DK: speaking sends the sounds' mouths to the screen",
        # the sounds next to the codes, and the codes' timing (#503)
        r"ok   da-DK: the soft d is there for the face",
        r"ok   da-DK: the o mouth starts before its sound",
        r"ok   da-DK: every mouth is held at least 70 ms",
        r"ok   da-DK: and the sounds next to them",
        r"ok   en-US: the voice tells its sounds",
        r"ok   en-US: an o gives a round mouth",
        r"ok   en-US: b gives the closed mouth",
        r"ok   en-US: i, sh and th are there for the face",
        r"ok   en-US: and their codes are as before",
        r"ok   en-US: every mouth is held at least 70 ms",
        r"ok   en-US: speaking sends the sounds' mouths to the screen",
        r"ok   en-US: and the sounds next to them",
        r"all ok",
    ]),
    # onnx-asr (#492): OpenVoiceOS' own STT plugin, installed here, hears
    # Danish with NVIDIA's small Parakeet; English goes to Emkay's Whisper
    ("py_browser.mjs", {"ASYNC": "1", "PY": """
import asyncio, wave
import js
from pyodide.ffi import run_sync
from emkay_mobile import boot, pip, speech, voice_page
from ovos_config import Configuration
pip.run(["install", "--pre", voice_page.PACKAGE["stt"]], print_logs=False)
boot.write_user_config({"lang": "da-DK", "stt": {"module": "ovos-stt-plugin-onnx-asr"}})
Configuration.reload(); speech.reload()
while not run_sync(js.emkayPiper.ready("da_DK-talesyntese-medium")):
    await asyncio.sleep(1)
with open("/tmp/asked.wav", "wb") as f:
    f.write(run_sync(js.emkayPiper.synth("fortæl en vittighed", "da_DK-talesyntese-medium", 0, 1.0)).to_bytes())
with wave.open("/tmp/asked.wav") as w:
    rate, pcm = w.getframerate(), bytes(w.getframerate()) + w.readframes(w.getnframes())
try:
    first = speech.transcribe(pcm, rate, "da-DK")
except speech.SpeechNotReady as e:
    first = "still downloading" if "still downloading" in str(e) else repr(e)
for _ in range(300):
    try:
        heard = speech.transcribe(pcm, rate, "da-DK")
        break
    except speech.SpeechNotReady:
        await asyncio.sleep(1)
f"first: {first}; then {type(speech.stt()).__name__}: {heard}"
"""}, [], [
        r"first: still downloading; then OnnxASR: fortæl en vittighed",
    ]),
    ("panel_mobile.mjs", {}, [], [
        r"after tapping Settings: /panel/config",       # the panel's menu by touch
    ]),
    ("noanswer_browser.mjs", {}, [], [
        r'"what time is it": said \["(It|Currently)[^|]*\|[^|]*\| sounds 0',   # answered: no error sound, no "couldn't help"
    ]),
    ("noanswer_browser.mjs", {"QUESTIONS": "what is 17 times 23|what is the capital of australia"}, [], [
        r'"what is 17 times 23": said \[[^\]]*391',            # the skills Emkay adds
        r'"what is the capital of australia": said \[[^\]]*Canberra',
    ]),
    # Inside Voice: a room that is quiet, then loud, then quiet – decibels, the
    # meter on the screen, the face, "shh" – and the measuring costs next to nothing
    ("noise_browser.mjs", {}, [], [
        r'"how loud are we": said \["About [0-9]+ decibels',
        r"the meter is on the screen",
        r"too loud: \[\('ovos\.noise\.loud', [67][0-9]\)",
        r"shh: \[\('mycroft\.audio\.play_sound', 'shh\.wav'\)",
        r"calm again: ",
        r"cost: [0-2]\.[0-9]+ ms for 0\.32 s of sound",
    ]),
    # the media player gives way to a skill that has the sentence, and keeps
    # the music though a skill has an open "play {something}" (#433) – once
    # Padatious has its intents, some seconds after the boot
    ("py_browser.mjs", {"SLEEP_MS": "20000", "PY": """
from emkay_mobile import boot
ocp = boot._manager.intents.pipeline_plugins["ovos-ocp-pipeline-plugin"]
said = ("start karaoke", "start some breathing exercises", "play some jazz", "start the radio", "play the news", "play p3", "start playing music", "put on some music", "turn on the light", "when does it start getting dark")
" | ".join(f"{u}: {'media' if ocp.match_high([u], 'en-US', None) else 'a skill'}" for u in said)
"""}, [], [
        r"start karaoke: a skill \| start some breathing exercises: a skill",
        r"play some jazz: media \| start the radio: media \| play the news: media \| play p3: media \| start playing music: media",
        r"put on some music: media \| turn on the light: a skill \| when does it start getting dark: a skill",      # #440
    ]),
    # its voice and ears in the control panel (emkay_voice): Emkay speaks, with Miro's licence;
    # the ears are not fetched, so "Fetch it" is offered
    ("py_browser.mjs", {"PY": """
from emkay_mobile import voice_page
import importlib.metadata
s = voice_page.state()
f"page {importlib.metadata.version('emkay-voice') != ''} get {s['stt_get']} emkayla {s['say_emkayla']} free {s['say_free']} now {s['tts_now']} licence {s['tts_licence']} nc {s['tts_nc']}"
"""}, [], [
        r"page True get True emkayla True free True now Emkay licence CC BY-NC-ND 4\.0 \(pipertts_en-US_miro\) nc True",
    ]),
    # taps (#279): the face and pages that only show something listen; a
    # page with controls of its own keeps its taps
    ("taps_browser.mjs", {}, [], [
        r"resting: taps=1",
        r"text page: taps=2",
        r"select page: taps=2",
        r"html page: taps=3",
    ]),
    # the screen, ovos-gui-web (web/gui-web.js): the face in the page, a
    # skill's pages over the legacy bridge, an answer, screensavers, what is
    # said, taps and swipes, a real skill's page and timer, the face menu
    ("guiweb_browser.mjs", {}, [], [
        r"PASS  ovos-gui-web is the screen",
        r"PASS  a skill's SYSTEM_TextFrame shows as a page",
        r"PASS  the answer reaches the skill",
        r"PASS  back to the full face when the skill lets go",
        r"PASS  ⚙ → Screen switches the face \(Mark 1\)",
        r"PASS  no ovos-gui-web faults or exceptions",
        r"all passed",
    ]),
    # Emkay Terminal (#305): turned on once, the welcome, commands in the
    # worker, an edit to a read-only skill in the overlay, exit
    ("terminal_browser.mjs", {}, [], [
        r"offered: true",
        r"offer: Turn on the terminal",
        r"welcome: face=true title=true",
        r"skills listed: true",
        r"status: true",
        r"say-to: true",
        r"df/free: true",
        r"apart: true",
        r"cloned: (true|skipped)",   # skipped: GitHub's limit for calls without a token, shared by the runners
        r"loaded: (true|skipped)",
        r"edited: true",
        r"diff: true",
        r"reset: true",
        r"python: true",
        # an almost real system (terminal#52)
        r"os-release: true",
        r"mounts: true",
        r"dmesg: true",
        r"journal: true",
        # an installed Textual app in the terminal, with Emkay's bus and logs (emkay#319)
        r"tui installed: true",
        r"tui ready: true",
        r"tui logs: true",
        r"tui answered: true",
        r"tui quit: true",
        r"closed: true",
    ]),
    # the settings' code (#151, #302): none on a new Emkay; the first one
    # set on the panel's page unlocks and says what it does; one unlock opens
    # Emkay's menus and the panel, "Lock" locks both, the screen never is;
    # "Keep settings unlocked" lasts a reload; signing out there locks
    ("lock_browser.mjs", {}, [], [
        r"no code: hidden",
        r"set code: 200",
        r"note: The code now locks the settings too\.",
        r"after setting: 🔓 Settings are unlocked · Lock",
        r"panel while unlocked: 200",
        r"after lock: 🔒 Settings are locked · Unlock",
        r"panel while locked: 401",
        r"face locked: false",
        r"asked: Settings are locked",
        r"wrong: That isn't the code\.",
        r"panel page: /panel/(?!login)",
        r"after reload: 🔓 Settings are unlocked · Lock",
        r"panel after reload: 200",
        r"after logout: 🔒 Settings are locked · Unlock",
    ]),
    # music (#16, #85): ovos-media plays a short tone through
    # ovos-audio-plugin-browser in the page's <audio>, ducks it while OVOS
    # speaks, and hears the end of the track (no radio station needed)
    ("media_browser.mjs", {}, [], [
        r"ducked and restored",
        r"now playing page shown",
        r"pause and resume buttons work",
        r"bus: .*ovos\.common_play\.play.*ovos\.audio\.browser\.play",
        r"end of the track reached",
        r"media ok",
    ]),
    # a game offered through OCP ("play ludo"): OCP hands it to ovos-media,
    # which hands it to the skill - its own page, nothing in <audio>
    ("media_browser.mjs", {"INSTALL": "ovos-skill-ludo", "SAY": "play ludo", "SKILL_PAGE": "1"}, [], [
        r"install: .*ovos\.pip\.install\.complete",
        r"skill page: .*gui\.page\.show:ovos-skill-ludo",
        r"media ok",
    ]),
    # your own music (#108): a song chosen for this session, found by OCP
    # through Emkay's local media provider and played from the page's file
    ("media_browser.mjs", {"LOCAL_SONG": "Kaffesangen.wav", "SAY": "play kaffesangen"}, [], [
        r"local songs: 1",
        r'local media: \{"folder": "songs", "songs": 1, "state": "ready"',
        r'playing: \{"uri":"file:///emkay-local/songs/Kaffesangen\.wav"',
        r"media ok",
    ]),
    ("installable_browser.mjs", {}, [], [
        r"manifest errors: none",
        r"installability errors: none",                     # "Install as app" can be offered
        r"panel menu: [1-9]\d* of \d+ pages shown",            # the panel opens with its advanced groups folded
    ]),
    ("phal_browser.mjs", {}, [], [
        r'internet_check: \[\{"internet_connected": true',
        r'camera\.get: .*"b64_frame"',
        # every sensor starts off; ones added later (midi, #173 MIDI keyboards) must be off too
        r'sensors before: \{"position": "off", "presence": "off", "mic_level": "off", "motion": "off", "camera_presence": "off"(, "\w+": "off")*\}',
        r'sensors after: \{"states": \{"position": "on".*"position": "55\.9731,12\.4961"',
        r"capabilities: .*power=ovos-phal-plugin-browser",
        r"page reloaded: true",
    ]),
    # the memory budget (emkay#210): the browser's peak through a first
    # start and first tap, in Danish (Røst, the heaviest model); over the
    # budget fails the deploy, so the default skills can't quietly outgrow
    # the small devices. Measured 2,002 MB on 5 Dec 2026; 1,853 MB on GitHub's
    # runner on 6 Dec with the bundle read from disk (#225). The runner gives two
    # kinds of run, ~1,750-1,850 MB and ~2,120-2,130 MB (when Røst opens), so the
    # budget sits above the higher one.
    ("memory_browser.mjs", {"PHONE_LANG": "da-DK", "BUDGET_MB": "2300"}, [URL, "90"], [
        r"profile: full",
        r"memory budget: peak \d+ MB of 2300 MB: ok",
    ]),
    # the same as Emkay Light (?profile=light, profile.py): the light STT
    # model, no offline Wikipedia, nobody listening to the room. Measured
    # 1,634–1,777 MB on GitHub's runner on 5–6 Dec 2026, 1,618 MB with the
    # bundle read from disk (#225), 1,796 MB the run after; runs differ by
    # ~150 MB. The budget
    # follows it down as the start itself gets lighter (#13); the goal is
    # ~1 GB for a 4 GB tablet
    ("memory_browser.mjs", {"PHONE_LANG": "da-DK", "BUDGET_MB": "1950"}, [URL + "?profile=light", "90"], [
        r"memory budget: peak \d+ MB of 1950 MB: ok",
        r"profile: light",
    ]),
    # ready-made profiles (#325, #326): the site's own starts without asking,
    # in its own storage, with only its skills; the Emkay without ?setup= is
    # untouched; one from elsewhere asks first, then lays in its learner and
    # scripts, and the terminal names them; a kiosk from elsewhere is refused
    ("profiles_browser.mjs", {}, [], [
        r"ok   the site's own setup doesn't ask",
        r"setup line: \[emkay\] setup: small-device-en-us persist=once",
        r"profile: light",
        r"ok   only its skills, and Emkay's own",
        r"home: /home/pyodide-setup-small-device-en-us/\.config",
        r"plain setup applied: None",
        r"plain home: /home/pyodide/\.config",
        r"ok   a setup from elsewhere asks first",
        r"card: .*leave out: karaoke",
        r"ok   karaoke left out",
        r"scripts: \['\.profile\.json', 'routing\.sh'\]",
        r"learner: \{'name': 'Mads', 'grade': 'g7'",
        r"ok   the terminal opens beside Emkay and names the profile's script",
        r"ok   a kiosk from elsewhere doesn't even ask",
        r"kiosk setup applied: None",
        r"ok   a pinned build: over there, or here when it is this one",
        r"ok   skills by version and from GitHub",
        r"ok   GitHub skills are said in red",
    ]),
    # my whole Emkay as a file (#332): locked with a passphrase, nothing
    # readable in it, a wrong passphrase refused; restored beside in its own
    # storage with the code, a setting and a skill's settings, at its own link
    ("whole_browser.mjs", {}, [], [
        r"ok   nothing readable in the file",
        r"ok   a wrong passphrase is refused",
        r"ok   the right one gives it back",
        r"restored line: \[emkay\] restored: \d+ files laid in",
        r"address: #setup=",
        r"home: /home/pyodide-setup-restored-\d{8}-\d{4}/\.config",
        r"ok   the setting came back",
        r"ok   the code came back",
        r"ok   the skill's settings came back",
    ]),
    # a new Emkay that joined My Emkay "like …" (#333): like another of my
    # Emkays (its setup from the group's values) and like emkay.ai's demo
    ("like_browser.mjs", {}, [], [
        r'applied: \[emkay\] set up like device:probe-kitchen: \{"ok":true',
        r"ok   the kitchen's setting is here",
        r"ok   Emkay Light, like the kitchen",
        r"ok   karaoke left out, like the kitchen",
        r"home: /home/pyodide/\.config",
        r"ok   set up like a profile kept in My Emkay",
        r"ok   set up like emkay.ai's demo for kids",
    ]),
    # a kiosk (#326): emkay.ai's reception profile starts locked and listens
    # only when tapped, keeps nothing to the next start; the sign to print
    ("kiosk_browser.mjs", {}, [], [
        r"ok   no wake word: tap to talk",
        r"ok   the settings are locked",
        r"ok   no line to the discussions \(#363\)",
        r"ok   nothing kept from before",
        r"ok   laid in again from the profile",
        r"ok   the sign, in Danish",
    ]),
    # a dev Emkay with a profile (emkay-voice/code#35): emkay.ai's or the
    # project's own, each in a dev storage of its own, and no card asks
    ("dev_profile_browser.mjs", {}, [], [
        r"ok   emkay.ai's profile in a dev storage of its own",
        r"ok   the project's own profile: no card",
        r"ok   the project's profile in a dev storage of its own",
        r"ok   without a profile: the dev Emkay's own storage",
    ]),
    # the menus (#339): Backup & share in ⚙, About only about with a visible
    # Emkay Dev switch, Emkay Dev in ⚙ only when on (a dev Emkay turns it on)
    # where Emkay hears and speaks, chosen on the privacy page itself (#500): the places with their icons, locked
    # until there is a code, and "Use this" changes where it listens – also after the panel saved something
    ("speech_places_browser.mjs", {}, [], [
        r"ok   listen: here on the device, in use, says nothing is sent",
        r"ok   listen: OpenVoiceOS' servers, says what is sent, can be chosen",
        r"ok   every place has its icon",
        r"ok   no more buttons to Emkay's own cards",
        r"ok   no code yet: Use this waits for one",
        r"ok   Use this: Emkay listens with OpenVoiceOS' servers",
        r"ok   the page follows",
        r"ok   and back on the device",
    ]),
    ("menus_browser.mjs", {}, [], [
        r"ok   ⚙ has Backup & share",
        r"ok   no Emkay Dev in ⚙ at first",
        r"ok   save, restore and share are there",
        r"ok   it points at emkay.ai/profiles",
        r"ok   About is only about",
        r"ok   the Emkay Dev switch shows, off",
        r"ok   About has the line to the discussions",
        r"ok   on: Emkay Dev is in ⚙",
        r"ok   Emkay Dev has GitHub and the log",
        r"ok   off: gone from ⚙",
        r"ok   still off after a reload",
        r"ok   a dev Emkay turns it on by itself",
    ]),
]


#: the short test
SHORT = ("setup_browser.mjs", "guiweb_browser.mjs", "menus_browser.mjs", "noanswer_browser.mjs")


def share(part: str, parts: int) -> list:
    """The probes of one job, with their numbers in PROBES."""
    numbered = list(enumerate(PROBES, 1))
    if part == "short":
        # each once: a probe that is there again only asks other questions
        return list({p[0]: (n, p) for n, p in reversed(numbered) if p[0] in SHORT}.values())[::-1]
    return [(n, p) for n, p in numbered if not part or (n - 1) % parts == int(part) - 1]


def serve():
    proc = subprocess.Popen([sys.executable, str(REPO / "tools/serve.py")],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            urllib.request.urlopen(URL, timeout=1)
            return proc
        except OSError:
            time.sleep(0.2)
    proc.kill()
    sys.exit("the site server did not start")


def main():
    logs = Path(sys.argv[1] if len(sys.argv) > 1 else REPO / "build/probe-logs")
    logs.mkdir(parents=True, exist_ok=True)
    if not os.environ.get("CHROME"):
        sys.exit("set CHROME to a Chromium or Chrome binary")
    # every probe starts from an empty browser profile, as on CI (a profile
    # left by an earlier local run keeps its OVOS config and changes results)
    import glob, shutil
    for d in glob.glob("/tmp/emkay-chrome*"):
        shutil.rmtree(d, ignore_errors=True)
    probes = share(os.environ.get("PART", ""), int(os.environ.get("PARTS", "1")))
    server = serve()
    failed = []
    try:
        for n, (probe, env, args, expect) in probes:
            # a probe that fails gets one more try from a clean profile: these
            # are real browsers on a shared runner, and a slow moment (a
            # timeout, a reading that runs on) must not hold every deploy
            # back; a real fault fails twice
            for attempt in (1, 2):
                t = time.time()
                # numbered: a probe that runs twice (other questions) keeps both logs
                suffix = "" if attempt == 1 else "-retry"
                log = logs / f"{n:02d}-{probe.replace('.mjs', '')}{suffix}.log"
                for d in glob.glob("/tmp/emkay-chrome*"):
                    shutil.rmtree(d, ignore_errors=True)
                with open(log, "w") as out:
                    # in a group of its own: a probe that times out (or forgets
                    # to) leaves no Chrome behind on its debugging port, which
                    # the next probe on that port would find instead of its own
                    proc = subprocess.Popen(["node", str(REPO / "tools/probes" / probe), *(args or [URL])],
                                            env={**os.environ, **env}, stdout=out, stderr=subprocess.STDOUT,
                                            cwd=REPO, start_new_session=True)
                    try:
                        proc.wait(timeout=900)
                    except subprocess.TimeoutExpired:
                        out.write("\nTIMED OUT (900 s)\n")
                    finally:
                        try:
                            os.killpg(proc.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                        proc.wait()
                text = log.read_text(errors="replace")
                missing = [e for e in expect if not re.search(e, text)]
                label = "ok  " if not missing else ("FAIL" if attempt == 2 else "flaky?")
                print(f"{label} {probe}{' (retry)' if attempt == 2 else ''} ({time.time() - t:.0f} s)")
                for e in missing:
                    print(f"     missing: {e}")
                # the memory budget's numbers, also when it passed: the
                # budgets are tightened from what the runner measures (#210)
                for line in re.findall(r"^.*(?:profile: \w+|memory budget: .*)$", text, re.M):
                    print(f"     {line.strip()}")
                if not missing:
                    break
            if missing:
                failed.append(probe)
    finally:
        server.kill()
    if failed:
        sys.exit(f"{len(failed)} of {len(probes)} browser tests failed; logs in {logs}")


if __name__ == "__main__":
    main()
