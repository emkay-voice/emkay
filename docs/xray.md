# The x-ray

How Emkay understood a sentence, step by step – the three depths of AI
Teacher's "transparent Emkay". For every sentence:

1. **Heard** – what the speech recognition heard (its other guesses, if the
   model gives any, and what OVOS' utterance transformers tidied it up to),
   spoken or typed, and where it listened.
2. **Understood** – each pipeline stage that tried, in order: its best guess
   and how sure it was, and who won. The stages after the winner weren't
   needed.
3. **Left the house** – what the network log saw leave the device for this
   sentence, or that nothing did.
4. **Said** – what Emkay answered, with which voice, and whether that voice
   is on the device.

At each step, **Show the code** shows the function that did the work (depth
2, below). With **Follow the code of each sentence** on, the skill that
answers is followed line by line, and can be played back slowly (depth 3,
below).

It opens from *What happened?* (the top left corner), or when a skill asks
for it on the bus. Only the OVOS in the browser has one; with the house or
Home Assistant as the brain the button isn't shown.

The x-ray itself is [ovos-xray](https://github.com/emkay-voice/ovos-xray), a
package any OpenVoiceOS can have: installed next to ovos-core it follows
every sentence there too, and anything on the bus can ask for it. Emkay
switches it on in the worker (`py/emkay_mobile/xray_host.py`) and tells it
what only Emkay knows: its network log, where its speech plugins run and
their code, and how to wait on the worker's event loop.

## How it knows

ovos-xray wraps a few methods of ovos-core's IntentService
(the stage calls, and where a round starts and ends) and reads the best
guess where padatious (`calc_intent`), m2v (`_match`) and adapt
(`match_intent`, from its own cache) compute it anyway. Nothing is matched
twice, and it only keeps the last ten sentences in memory, so it is always
on – also on Emkay Light – and "show me how you understood that" can show
the sentence before. The screen is `web/xray.js`.

## Bus messages

| Message | |
|---|---|
| `ovos.xray.turn` | one sentence (below). Sent when it is handled, and again a moment later with `"final": true`, once the voice has spoken and the network log has caught up |
| `ovos.xray.show` | open the screen, on the newest sentence that wasn't about the x-ray itself; it follows each new sentence while open. With `{"id": <utterance_id>}`, on that sentence – a skill showing the question it answered, after "yes, show me". With `"follow": true` too, its recording opens in the player |
| `ovos.xray.hide` | close it |
| `ovos.xray.ping` | answered with `.response` `{"available": true, "depth": 3, "recording": false, "meaning": true}` – on an OVOS without the x-ray nothing answers |
| `ovos.xray.last` | answered with `.response` `{"turn": …}`: the newest sentence that wasn't about the x-ray. From a skill's handler that is the one before the sentence being answered |
| `ovos.xray.code` | `{"id": <utterance_id>, "part": …}`, answered with `.response`: the code behind one step (below). Without `id`, the newest sentence that wasn't about the x-ray |
| `ovos.xray.record` | `{"on": true}` or `false`, answered with `.response` `{"on": …}`: follow the code of each sentence from now on (depth 3). `ovos.xray.recording` `{"on"}` tells everyone, and the screen's switch follows it |
| `ovos.xray.trace` | `{"id": <utterance_id>}`, answered with `.response`: that sentence's recording (below), or `{"error": "none"}` |
| `ovos.xray.meaning` | `{"sentence", "others"?: […]}`, answered with `.response`: how alike m2v finds sentences (below) |

A skill that sends `ovos.xray.show` while it answers marks that sentence as
"about the x-ray" (`"about_xray": true`), so the screen shows the sentence
before it.

## A sentence

```json
{
  "id": "…", "t0": 1796730000000, "t1": 1796730003100, "final": true,
  "heard": {"text": "what time is it", "alternatives": [], "normalized": [],
            "spoken": true, "lang": "en-US",
            "stt": {"module": "ovos-stt-plugin-whisper-browser", "hosts": [], "place": "device"}},
  "pipeline": ["ovos-stop-pipeline-plugin-high", "…"],
  "stages": [
    {"id": "ovos-padatious-pipeline-plugin-high", "plugin": "ovos-padatious-pipeline-plugin",
     "tier": "high", "lang": "en-US", "ms": 12, "result": "match",
     "guess": {"skill_id": "ovos-skill-date-time.openvoiceos", "intent": "…:what.time.is.it.intent", "conf": 0.97},
     "match": {"skill_id": "ovos-skill-date-time.openvoiceos", "intent": "…", "conf": 0.97}}
  ],
  "winner": {"stage": "ovos-padatious-pipeline-plugin-high", "plugin": "…", "tier": "high",
             "skill_id": "…", "intent": "…", "conf": 0.97},
  "not_tried": ["…"],
  "said": ["It's ten past twelve."], "speaker": "ovos-skill-date-time.openvoiceos",
  "voice": {"module": "ovos-tts-plugin-piper-browser", "hosts": [], "place": "device"},
  "network": [{"t": 0, "host": "…", "service": "…", "kind": "…", "who": "…", "for_this": true}],
  "local_only": false, "about_xray": false
}
```

- `result` is `match`, `no` or `rejected` (the match wasn't allowed now,
  `why` says why). `guess` is there when the plugin had one; `conf` is 0–1,
  or `null` when the plugin gives no number (common query, fallback, …).
- `place` is `device`, `browser` or `server`, from the plugin's name. The
  browser's own voice and recognition can be on the device or not; the
  screen asks the privacy chip (`web/privacy.js`) for that.
- `network` leaves out Emkay's own site, as the network log's summary does.
  `for_this` is true for what was asked by those who worked on the
  sentence – the winner, who spoke, the skills common query asked
  (`asked`), the speech plugins and OVOS itself. The rest happened
  meanwhile in the background (a skill keeping the weather fresh), and the
  screen says so instead of blaming the sentence.
- A sentence whose end (`ovos.utterance.handled`) never comes – a skill
  that hangs – is shown as far as it got after 20 seconds. What is said
  later still finds its sentence by `utterance_id`, and the sentence is
  sent again.

## Show the code (depth 2)

At each step the screen has a **Show the code** button. It shows the
function that did the work, from the installed package – the bundle keeps
the `.py` files – with the lines that matter marked, the file and line, the
package and its version, and a link to the project (its GitHub page, from
the package's own metadata).

| `part` | the code |
|---|---|
| `heard` | the speech recognition plugin's `execute` (the plugin running now, or its stand-in while a model loads) |
| `stage:<pipeline id>` | that stage's match function, as the pipeline called it (`match_high` of padatious, …) |
| `winner` | the skill's own handler for the intent: the function registered for it, taken out of OVOS' wrappers – or the skill's common-query, fallback, converse or stop function when one of those stages chose it. The lines where it answers (`speak…`, `play…`, …) are marked (`"answers": true`); otherwise the line where the function starts |
| `voice` | the speech plugin's `get_tts` |

Nothing is traced, and nothing is looked up before it is asked for: while a
stage matches, the x-ray notes its match function (one reference per stage,
kept with the last ten sentences); the skill's handler comes from the
skill's own list of events; the source from `inspect`. The answer:

```json
{"part": "winner", "name": "TimeSkill.handle_query_time", "module": "ovos_skill_date_time",
 "file": "ovos_skill_date_time/__init__.py", "start": 740, "lines": ["…"], "more": 0,
 "marked": [745], "answers": true, "package": "ovos-skill-date-time", "version": "1.13.4a1",
 "url": "https://github.com/OpenVoiceOS/ovos-skill-date-time"}
```

At most 80 lines are shown (`more` says how many were left out).
`{"error": "none"}` when the step has no code to show (a typed sentence has
no recognition; the voice was changed since), `{"error": "gone"}` for a
sentence no longer kept.

## Follow the code (depth 3)

With **Follow the code of each sentence** on – the switch under the x-ray, or
`ovos.xray.record` from a skill (AI Teacher) – each sentence is recorded:
once the pipeline has chosen a skill, the skill's own files (its folder) are
followed with `sys.monitoring` (PEP 669) until the sentence is handled –
which function starts, each line, the function's simple local variables
(not `self`, at most 8, each at most 80 characters) and what it returns. OVOS'
own code is seen once per function and left alone, so Emkay answers at its
usual speed; the playback afterwards goes as slowly as the one learning
wants. At most 500 steps are kept per sentence (`more` counts the rest).
ovos-xray's `trace.py` has its own monitoring tool id, apart from
Emkay Code's debugger (`debugger.py`). It is off unless asked for.

A sentence with a recording has `"recorded": true`, and the screen has
**Follow the code** at the skill that answered: a player that steps through
the recording (first, back, play slowly, next), shows the lines around the one
running and the variables at that step.

```json
{"id": "…", "skill": "ovos-skill-date-time.openvoiceos", "root": "/lib/emkay/ovos_skill_date_time/",
 "steps": [{"ev": "call", "file": "__init__.py", "line": 741, "fn": "TimeSkill.handle_query_time",
            "depth": 1, "vars": {"message": "<Message …>"}, "t": 0},
           {"ev": "line", "file": "__init__.py", "line": 743, "fn": "TimeSkill.handle_query_time", "depth": 1, "vars": {}, "t": 1},
           {"ev": "return", "file": "__init__.py", "line": 226, "fn": "TimeSkill._resolve_location",
            "depth": 2, "vars": {"location_string": "None"}, "value": "None", "t": 2}],
 "more": 0, "files": {"__init__.py": {"start": 1, "lines": ["…"]}, "speech.py": {"start": 1, "lines": ["…"]}}}
```

`ev` is `call`, `line` or `return` (`value`: what it returned); `depth` is how
deep in the skill's own functions; `t` milliseconds since the skill was
chosen. `files` has the source of each file the recording went through (at
most 2000 lines each).

## How alike are two sentences? (m2v)

m2v understands sentences it has never heard by turning each into a list of
numbers – an embedding – and comparing them. `ovos.xray.meaning` lets a
skill (AI Teacher's "which sentence means the same?") ask the m2v that is
running, without matching or running anything:

- With `others`: each one's cosine to `sentence` (1 the same, 0 nothing in
  common), embedded the way m2v embeds what it hears (lowercase word form,
  the same model).
- Without: the intents nearest to `sentence`, as m2v's own match scores
  them – every candidate, not only the winner. `scale` says whether that is a
  cosine (prototype mode) or a probability (classifier mode).

```json
{"available": true, "sentence": "what time is it", "model": "…",
 "others": [{"sentence": "tell me the time", "score": 0.528}, {"sentence": "what is time", "score": 0.948}]}
{"available": true, "sentence": "what time is it", "scale": "probability",
 "nearest": [{"skill_id": "ovos-skill-date-time.openvoiceos", "intent": "ovos-skill-date-time.openvoiceos:what_time_is_it", "score": 0.919}]}
```

The example is real, and worth a lesson: to this small model *what is time*
lies closer to *what time is it* than *tell me the time* does – it shares
more words. Without m2v (or before its model has loaded) the answer is
`{"available": false}`.
