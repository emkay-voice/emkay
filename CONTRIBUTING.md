# Contributing to Emkay

Thank you for wanting to help! Emkay is in early alpha and changes almost
every day, so a small pull request is easier to get in than a big one.

## A new feature brings its browser test

`tools/probes/` boots Emkay in headless Chrome and checks what a user does,
and CI won't deploy a site that fails them (#291). So a pull request with a
new feature brings its probe, and the next pull request can't quietly break
it:

1. A `tools/probes/<feature>_browser.mjs` that does what a user does and logs
   what happened – `face_browser.mjs` and `taps_browser.mjs` are short ones to
   start from.
2. Its entry in `PROBES` in `tools/probes/ci.py`, with the lines its log must
   hold.
3. Run it before you push:

   ```bash
   CHROME=/path/to/chrome python3 tools/probes/ci.py
   ```

   A change only in `web/` can be tried without a build with
   `tools/try_branch.py` (see the README).

A bug fix adds a check to the probe that would have caught it, where one can.

Every pull request also gets its own test build at
`test.emkay.ai/pr/<n>/`, listed on [test.emkay.ai](https://test.emkay.ai), so it can be tried on a real
phone or tablet before it's merged.

## Texts

Emkay's own texts are in `locale/<lang>/*.dialog`. Write new ones in English
(and Danish if you can); the other languages may be machine translated, and
a native speaker's review is always welcome (#10).

## Skills

Skills live in their own repos under emkay-voice and follow
[emkay-voice/design](https://github.com/emkay-voice/design), including golden
utterances for every language they speak.
