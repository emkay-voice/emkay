"""What Emkay still does after its start, and when (#505).

OVOS runs here on the page's one thread. After "ready" some work is still
left: the intent models load and padatious trains (needed to understand
anything), and things that only save time later - m2v's sentences for what
nobody understood, the control panel built so it opens at once. Each holds
the thread while it runs, and a question asked meanwhile waits in silence.

So this module

* says to the page what Emkay still waits for before it can answer
  (post "readiness": {"waiting": [...], "ready": bool}); the page shows a
  sleepy face and a word about it until it is ready (web/app.js readiness);
* runs work that only saves time later when nobody is waiting for an answer
  (``when_quiet``), and work that is long in small steps with room between
  them for a question (``in_steps``).

OVOS does the same work as before; only when it runs changes.
"""
from __future__ import annotations

import asyncio
import json
import re
import sys
import time

#: seconds after something was asked, heard or said before background work
#: goes on: a follow-up question should not meet a busy thread
QUIET = 8.0

#: look again this often, in seconds, whether what is waited for is done
_LOOK = 0.5

#: the longest Emkay waits for its sentences before it says it is ready
#: anyway (a plugin that never says it is done must not keep it asleep)
LONGEST = 120.0

post = None            # worker_main sets it: post(payload JSON) to the page
_waiting = {}          # what -> since (monotonic)
_checks = {}           # what -> done() for what is waited for
_last_busy = -1e9
_ready = False
_started = 0.0

#: bus messages that mean someone is talking to Emkay, or it is answering
_BUSY = re.compile(r'"type": ?"(recognizer_loop:(utterance|record_begin|wakeword)|speak"'
                   r'|ovos\.utterance\.handled|mycroft\.skill\.handler\.start|recognizer_loop:audio_output_start)')


def _say():
    if post is None:
        return
    try:
        post(json.dumps({"waiting": sorted(_waiting), "ready": _ready}))
    except Exception as e:  # noqa: BLE001 - only a note
        print(f"[emkay] readiness not told: {e!r}", file=sys.stderr)


def state() -> dict:
    """What Emkay waits for now (worker_main.readiness, the probes)."""
    return {"waiting": sorted(_waiting), "ready": _ready,
            "seconds": round(time.monotonic() - _started, 1) if _started else None}


def wait_for(what: str, done):
    """Emkay is not ready until done() is true (looked at every _LOOK s).
    Once Emkay has been ready this start, it does nothing: a voice changed in
    the settings later is the model note's business, not the start's."""
    if _started and _ready:
        return
    _waiting[what] = time.monotonic()
    _checks[what] = done
    _say()


def _look():
    global _ready
    changed = False
    for what, done in list(_checks.items()):
        try:
            finished = bool(done())
        except Exception as e:  # noqa: BLE001 - a broken check must not keep it asleep
            print(f"[emkay] readiness check {what}: {e!r}", file=sys.stderr)
            finished = True
        if finished or time.monotonic() - _waiting[what] > LONGEST:
            if not finished:
                print(f"[emkay] {what} not done after {LONGEST:.0f} s: ready anyway", file=sys.stderr)
            _checks.pop(what)
            _waiting.pop(what, None)
            changed = True
    if not _checks and not _ready:
        _ready = True
        changed = True
        print(f"[emkay] ready to answer {time.monotonic() - _started:.1f} s after the start")
    if changed:
        _say()
    if not _ready:
        asyncio.get_event_loop().call_later(_LOOK, _look)


def start(bus):
    """After boot: watch for questions and answers, and say when it is ready."""
    global _started, _ready
    _started = time.monotonic()
    _ready = False

    def heard(raw):
        global _last_busy
        text = raw if isinstance(raw, str) else ""
        if not text:
            try:
                text = raw.serialize()
            except Exception:  # noqa: BLE001
                return
        if _BUSY.search(text[:200]):
            _last_busy = time.monotonic()

    bus.on("message", heard)
    asyncio.get_event_loop().call_later(_LOOK, _look)
    _say()


def busy_now():
    """Something was asked (the page, before it reaches the bus)."""
    global _last_busy
    _last_busy = time.monotonic()


def quiet() -> bool:
    """Nobody is waiting for an answer: ready, and nothing asked for QUIET s."""
    return _ready and time.monotonic() - _last_busy >= QUIET


def when_quiet(name: str, fn, after: float = 0.0):
    """Run fn() after `after` seconds, once Emkay is ready and quiet."""
    loop = asyncio.get_event_loop()

    def go():
        if not quiet():
            loop.call_later(1.0, go)
            return
        try:
            fn()
        except Exception as e:  # noqa: BLE001 - background work must not stop the page
            print(f"[emkay] {name} failed: {e!r}", file=sys.stderr)

    loop.call_later(after, go)


def in_steps(name: str, steps, after: float = 0.0, done=None, only_when_quiet: bool = True):
    """Run each of `steps` (callables; a coroutine function is awaited) on its
    own turn of the event loop, each only when Emkay is quiet: a question
    asked between two steps is answered before the next one.

    only_when_quiet=False is for work Emkay waits for before it is ready (a
    voice it opens: wait_for("voice", ...)): the steps go on at once, still
    with room between them for the page and the bus."""
    loop = asyncio.get_event_loop()
    steps = list(steps)
    t0 = [None]

    async def run(step):
        t = time.monotonic()
        result = step()
        if asyncio.iscoroutine(result):
            await result
        took = time.monotonic() - t
        if took >= 0.5:   # which piece is still big (the log, the probes)
            print(f"[emkay] {name}: {getattr(step, '__name__', step)} took {took:.1f} s")

    def go():
        if not steps:
            if done is not None:
                done(time.monotonic() - t0[0])
            return
        if only_when_quiet and not quiet():
            loop.call_later(1.0, go)
            return
        if t0[0] is None:
            t0[0] = time.monotonic()
        step = steps.pop(0)

        def next_step(task):
            if task.exception() is not None:
                print(f"[emkay] {name} failed: {task.exception()!r}", file=sys.stderr)
                return
            loop.call_later(0.05, go)

        asyncio.ensure_future(run(step)).add_done_callback(next_step)

    loop.call_later(after, go)
