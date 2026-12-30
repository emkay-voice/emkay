# Ready-made setups (profiles)

One link starts an Emkay that is already set up for something: a tester's or a
reviewer's, a class's, a reception's (#325, #326). The manual's chapter 16 says
what a profile is and how to write one; this is how it works inside.

```
app.emkay.ai/?setup=demo-family[&lang=da-DK]   emkay.ai/profiles/demo-family.json (trusted)
app.emkay.ai/?setup=https://…/my.json          a file elsewhere (asked first)
app.emkay.ai/#setup=<base64url JSON>           the whole profile in the link (asked first)
```

| Where | What |
|---|---|
| `web/setup.js` | reads the address, checks the file (`check`), asks with a card when it isn't this site's own (remembered per profile), `idleReset` for kiosks, `linkFor` for *Share my setup* |
| `web/app.js` | the setup before the brain is made (always the local OVOS), passed to `boot`; `setupStarted` after the first tap: the name, the terminal, the kiosk's start-over |
| `web/worker.js` | its own IndexedDB storage, `/home/pyodide-setup-<id>` (like a dev Emkay's); `persist: "never"` empties `~/.config` and `~/.local/share` except the downloads at every start; `EMKAY_SETUP` for Python |
| `py/emkay_mobile/setup.py` | `before_settings` (language, settings, Light/full) and `before_skills` (skills `only`/`add`/`remove` with Emkay's own kept, the lock with a code nobody knows, the learner for ovos-teacher-core, the terminal, `~/scripts` with `.profile.json` for the terminal's welcome); `share` for *Share my setup* |
| [emkay-voice/profiles](https://github.com/emkay-voice/profiles) | emkay.ai's own profiles, their gallery and the check of them, served from emkay.ai/profiles/ |
| `web/setups/` | the copy of them Emkay is built with (`tools/fetch_profiles.py`), for when emkay.ai doesn't answer, and for an Emkay on `127.0.0.1` |
| `tools/probes/profiles_browser.mjs` | the browser test |
| `tools/probes/dev_profile_browser.mjs` | a dev Emkay with a profile (`?dev&setup=…`, `?dev#setup=…`, emkay-voice/code#35): `/home/pyodide-dev-<id>`, no card |

A kiosk (`persist: "never"`) listens when the microphone is tapped – no wake
word heard in a public room – unless the profile says `"tap_to_talk": false`.
`sign.html?lang=<code>` is a sign to print and put next to it: what it is, how
to talk to it, and that nothing said is kept.

`skills.add` takes plugins too. A PHAL plugin is started with Emkay's own, and the
home (in Emkay's build, asleep) wakes when a brand is there, so
`"add": ["ovos-home-plugin-demo", "ovos-skill-home-panel"]` gives an Emkay a house
that isn't there: lights, heat and scenes to try, with no server and nobody else's
lamps.

Rules a profile can't get around:

- From anywhere else than emkay.ai/profiles/ it asks first, and settings
  that send speech elsewhere or keep what is said are shown in red.
- `persist: "never"` (kiosk) only from emkay.ai's own.
- `webui` (the panel's code) and `emkay` (Emkay's bookkeeping) can't be set.
- An age never turns on a teacher a parent has to turn on.
- Scripts are put in `~/scripts` and named in the terminal's welcome; they never
  run by themselves.

A new profile, or a change to one, is a pull request in emkay-voice/profiles. It is out
a few minutes after it is merged; Emkay doesn't have to be built.

## My whole Emkay (#332)

The full kind: everything, codes and keys too, so never a link – a file
locked with a passphrase. *About Emkay → Save my whole Emkay* and *Restore from
a file*, behind the settings lock.

| Where | What |
|---|---|
| `py/emkay_mobile/whole.py` | `pack()`: the text files under `~/.config` and `~/.local/share` (not the downloads, not the intent caches) and the skills installed here; `lay_in()`: back, nothing outside those two folders; `install_pending()`: the skills again, at the start that follows |
| `web/whole.js` | gzip → AES-GCM with a key from the passphrase (PBKDF2-SHA-256, 600 000 rounds); the cards; the unlocked JSON waits in the page's IndexedDB for the next start (ten minutes at most, read once) |
| `web/app.js` | "here" lays it in over this Emkay; "beside" runs it in its own storage (`restored-<date>-<time>`), and the address becomes its `#setup=` link |
| `tools/probes/whole_browser.mjs` | the browser test |

## A new Emkay from My Emkay, set up (#333)

On my.emkay.ai, *Add an Emkay* asks "Set it up like": Emkay's defaults, one
of my Emkays as it is now, or one of emkay.ai's profiles. The link holds a
name only – `#join=<code>&profile=device:<id>` or `…&profile=emkay:<id>`.

- Every Emkay in a group publishes its own setup (`setup.share()`: language,
  Light or full, skills – never a code) under the values `emkay.devices` at
  every start (`publishMySetup` in web/app.js).
- After joining, `setUpLike` reads it – from the group (`ovos.sync.get`) or
  from emkay.ai/profiles/ – and `setup.apply_here()` lays it into this Emkay
  (not its own storage: this is the Emkay); the page starts again.
- `tools/probes/like_browser.mjs` tests the part after joining.
