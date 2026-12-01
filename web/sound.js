// Emkay – which microphone and speaker it uses (#128).
//
// On a phone the device's default is right. On a PC or a Raspberry Pi with a
// screen over HDMI, a USB microphone and maybe a USB speaker, it often isn't,
// so ⚙ lets you choose: what the browser sees (enumerateDevices), with
// "The device's default" first and as the default.
//
// The choice is kept in this browser, by id and name (an id can change when
// the browser forgets the site's permissions; the name finds it again). The
// microphone is used by the listener, the wake word and the room's level
// (micAudio); the speaker by speech, sounds and the synth (the AudioContext's
// setSinkId) and by music (the <audio> element's). Browsers without
// setSinkId (Safari, Firefox before 116) only get the microphone choice.
//
// A chosen device that is unplugged: the default is used and ⚙ says so; it
// is picked again when it comes back (devicechange). Names show only once
// the microphone has been allowed, so the lists are filled when ⚙ opens.
//
// The control panel's Browser device page shows and sets the same, also from
// another device (a Pi on the wall has no keyboard): it asks over the bus
// (ovos.sound.devices, .set – hardware-neutral, ovos-phal-plugin-browser's
// sound.py), the plugin hands the question here, and this answers it.

const KEY = "emkay-sound";
const DEFAULTS = new Set(["", "default", "communications"]);   // the browser's own "default" entries

let chosen = load();
const missing = { mic: false, speaker: false };

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(chosen)); } catch {}
}

/** The devices the browser sees: {mics, speakers}, without its own "default" entries. */
async function devices() {
  const all = (await navigator.mediaDevices?.enumerateDevices?.().catch(() => [])) || [];
  const real = (kind) => all.filter((d) => d.kind === kind && !DEFAULTS.has(d.deviceId));
  return { mics: real("audioinput"), speakers: real("audiooutput") };
}

/** The device chosen of `list`, by id, else by name; null: the default. */
function find(list, want) {
  if (!want?.id) return null;
  return list.find((d) => d.deviceId === want.id) || list.find((d) => want.label && d.label === want.label) || null;
}

/** Can this browser choose where sound goes? */
export const canChooseSpeaker = typeof AudioContext !== "undefined" && "setSinkId" in AudioContext.prototype;

/**
 * The audio constraints for getUserMedia, with the chosen microphone when
 * it is there.
 * @param {MediaTrackConstraints} base
 */
export async function micAudio(base = {}) {
  if (!chosen.mic?.id) { missing.mic = false; return base; }
  const d = find((await devices()).mics, chosen.mic);
  missing.mic = !d;
  return d ? { ...base, deviceId: { exact: d.deviceId } } : base;
}

/**
 * The ⚙ section and the device side.
 * @param {object} o
 * @param {(key: string, vars?: object) => string} o.t
 * @param {(id: string) => HTMLElement} o.$
 * @param {() => void} o.micChanged   open the microphone again (the listener, the wake word)
 * @param {(text: string) => void} o.say   a short line under the face
 */
export function createSound({ t, $, micChanged, say }) {
  let ctx = null, media = null;
  let wasMissing = { ...missing };

  async function applySpeaker() {
    if (!canChooseSpeaker) return;
    const d = chosen.speaker?.id ? find((await devices()).speakers, chosen.speaker) : null;
    missing.speaker = !!chosen.speaker?.id && !d;
    const id = d ? d.deviceId : "";
    try { if (ctx && ctx.sinkId !== id) await ctx.setSinkId(id); } catch (e) { console.warn("[emkay] speaker", e); }
    media?.setSink(id);
  }

  /** Fill one <select>: the default first, then what the browser sees. */
  function fill(select, list, want, unnamed) {
    const current = find(list, want);
    select.replaceChildren(new Option(t("sound.default"), ""),
      ...list.map((d, i) => new Option(d.label || t(unnamed, { n: i + 1 }), d.deviceId)));
    // a chosen one that isn't there now stays in the list, marked, so the choice shows
    if (want?.id && !current) {
      select.append(new Option(`${want.label || "?"} – ${t("sound.gone")}`, want.id));
    }
    select.value = current ? current.deviceId : want?.id || "";
  }

  async function render() {
    if (!navigator.mediaDevices?.enumerateDevices) { $("sound").hidden = true; return; }
    const { mics, speakers } = await devices();
    $("sound").hidden = false;
    fill($("sound-mic"), mics, chosen.mic, "sound.mic.n");
    $("sound-speaker-row").hidden = !canChooseSpeaker;
    if (canChooseSpeaker) fill($("sound-speaker"), speakers, chosen.speaker, "sound.speaker.n");
    await micAudio();
    await applySpeaker();
    const gone = [missing.mic && t("sound.mic.gone"), missing.speaker && t("sound.speaker.gone")].filter(Boolean);
    $("sound-note").textContent = gone.join(" ");
    $("sound-note").hidden = !gone.length;
  }

  function pick(kind, select) {
    const id = select.value;
    const label = !id ? "" : id === chosen[kind]?.id ? chosen[kind].label : select.selectedOptions[0]?.textContent || "";
    chosen = { ...chosen, [kind]: id ? { id, label } : null };
    save();
    if (kind === "mic") micChanged();
    else applySpeaker();
    render();
  }
  $("sound-mic").onchange = () => pick("mic", $("sound-mic"));
  $("sound-speaker").onchange = () => pick("speaker", $("sound-speaker"));

  // plugged in or out: follow it, and say when the chosen one went or came back
  navigator.mediaDevices?.addEventListener?.("devicechange", async () => {
    await micAudio();
    await applySpeaker();
    if (missing.mic !== wasMissing.mic) {
      micChanged();
      say(t(missing.mic ? "sound.mic.gone" : "sound.mic.back"));
    }
    if (missing.speaker !== wasMissing.speaker) say(t(missing.speaker ? "sound.speaker.gone" : "sound.speaker.back"));
    wasMissing = { ...missing };
    if (!$("menu").hidden) render();
  });

  /** What the devices are and which are chosen, as the bus contract has it ("" is the default). */
  async function state() {
    const { mics, speakers } = await devices();
    const list = (all, unnamed) => [{ value: "", label: t("sound.default") },
      ...all.map((d, i) => ({ value: d.deviceId, label: d.label || t(unnamed, { n: i + 1 }) }))];
    return {
      mics: list(mics, "sound.mic.n"),
      speakers: canChooseSpeaker ? list(speakers, "sound.speaker.n") : list([], ""),
      mic: find(mics, chosen.mic)?.deviceId || "",
      speaker: canChooseSpeaker ? find(speakers, chosen.speaker)?.deviceId || "" : "",
      can_choose_speaker: canChooseSpeaker,
    };
  }

  return {
    /**
     * A question from the bus, handed over by the PHAL plugin: the devices
     * (ovos.sound.devices) or a choice (….set {mic?, speaker?}); answered
     * with <type>.response.
     */
    async answer({ type, data = {} }, send) {
      if (type.endsWith(".set")) {
        const { mics, speakers } = await devices();
        const take = (kind, list) => {
          if (!(kind in data)) return;
          const d = list.find((x) => x.deviceId === data[kind]);
          chosen = { ...chosen, [kind]: d ? { id: d.deviceId, label: d.label } : null };
        };
        const micBefore = chosen.mic?.id;
        take("mic", mics);
        if (canChooseSpeaker) take("speaker", speakers);
        save();
        if (chosen.mic?.id !== micBefore) micChanged();
        await applySpeaker();
        if (!$("menu").hidden) render();
      }
      send(`${type}.response`, await state());
    },
    /** The AudioContext (speech, sounds, synth) and the music player, once there. */
    async attach({ audioCtx, player }) {
      ctx = audioCtx;
      media = player;
      await micAudio();
      await applySpeaker();
      wasMissing = { ...missing };
    },
    render,
  };
}
