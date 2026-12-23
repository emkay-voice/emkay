// SPDX-License-Identifier: Apache-2.0
/**
 * Music when Emkay thinks in the house (emkay-home#89).
 *
 * The house's OCP finds the music and sends ovos.common_play.play to the
 * Emkay that asked. On a device ovos-media answers that; here there is no
 * OVOS, so this does the little that is needed: it plays the address in the
 * page's <audio> element (media.js, with the messages ovos-audio-plugin-browser
 * uses), and tells the house whether something plays, so "pause" and "stop"
 * mean the music there.
 *
 * An https page can't play an http:// stream. OCP sends its other results
 * too (search.populate), so then one with the same title over https is
 * played – the house lends its music over https – or else the same address
 * over https, as many radio stations answer there too. When a stream doesn't
 * work, the next result is played.
 *
 * "Play some music" (ovos-skill-my-music) goes on: when a song ends, the next
 * of its songs plays. After "play Kim Larsen's Papirsklip" there is silence.
 */
const NS = "ovos.common_play.";
const PLAYER = "ovos.audio.browser.";
const STOPPED = 0, PLAYING = 1, PAUSED = 2;      // OVOS' PlayerState
const TRIES = 4;
const GOES_ON = "my-music";  // whose results are one after the other, not one to choose
const OTHERS_MS = 1500;      // the other results come right after the one to play

/**
 * @param {{toPage: (type: string, data?: object) => void, toHouse: (type: string, data: object) => void,
 *          secure?: boolean}} o
 */
export function createHouseMusic({ toPage, toHouse, secure = globalThis.location?.protocol === "https:" }) {
  let queue = [], now = null, state = STOPPED, tries = 0, waiting = null;

  const playable = (t) => /^https?:/.test(t?.uri || "") && !(secure && t.uri.startsWith("http:"));
  const tell = (s, more) => { state = s; toHouse(NS + "status.response", { player_state: s, ...more }); };

  function start(track) {
    now = track;
    toPage(PLAYER + "play", { uri: track.uri });
    const session = globalThis.navigator?.mediaSession;     // the lock screen, and the keyboard's keys
    if (!session || !globalThis.MediaMetadata) return;
    const art = /^(https:|data:)/.test(track.image || "") ? [{ src: track.image }] : [];
    session.metadata = new MediaMetadata({ title: track.title || "", artist: track.artist || "", artwork: art });
    for (const [key, what] of [["play", "resume"], ["pause", "pause"], ["stop", "stop"], ["nexttrack", "next"]]) {
      try { session.setActionHandler(key, () => handle(what)); } catch {}
    }
  }

  /** The result after this one – first those with the same title, when it didn't work. */
  function another(sameFirst) {
    const at = queue.findIndex((t) => t.uri === (now?.asked || now?.uri));
    let after = queue.slice(at + 1).filter(playable);
    // other catalogs' results are in between: a mix of three hours isn't the next song
    if (now?.skill_id === GOES_ON) after = after.filter((t) => t.skill_id === GOES_ON);
    return (sameFirst && after.find((t) => t.title === now?.title)) || after[0] || null;
  }

  /** The song is over: the next one, when it is music that goes on. The house hears which, for "I like this song". */
  function ended() {
    const next = now.skill_id === GOES_ON ? another(false) : null;
    if (!next) return stop();
    tries = 0;
    start(next);
    tell(PLAYING, { media: next });
  }

  function stop() {
    clearTimeout(waiting);
    waiting = null;
    if (now) toPage(PLAYER + "stop");
    now = null;
    if (globalThis.navigator?.mediaSession) navigator.mediaSession.metadata = null;
    if (state !== STOPPED) tell(STOPPED);
  }

  function failed() {
    let next = tries++ < TRIES ? another(true) : null;
    if (queue.length && next?.title !== now?.title && secure && now?.uri?.startsWith("http:"))
      next = { ...now, asked: now.uri, uri: now.uri.replace(/^http:/, "https:") };
    if (next) start(next);
    else if (!queue.length && !waiting) waiting = setTimeout(failed, OTHERS_MS);
    else stop();
  }

  function handle(what, d = {}) {
    switch (what) {
      case "play": {
        // sent twice, by an OCP that also asks the old audio service
        if (!d.media?.uri || (now?.uri === d.media.uri && state === PLAYING)) return;
        clearTimeout(waiting);
        waiting = null;
        queue = (d.playlist || []).filter((t) => t?.uri);
        tries = 0;
        if (playable(d.media)) return start(d.media);
        now = d.media;
        failed();
        return;
      }
      case "search.populate": {
        const more = (d.playlist || []).filter((t) => t?.uri);
        if (more.length) queue = more;
        if (waiting) { clearTimeout(waiting); waiting = null; failed(); }
        return;
      }
      case "pause": if (now) toPage(PLAYER + "pause"); return;
      case "resume": if (now) toPage(PLAYER + "resume"); return;
      case "next": { const next = another(false); if (next) { tries = 0; start(next); } return; }
      case "previous": {
        const before = queue.slice(0, Math.max(0, queue.findIndex((t) => t.uri === (now?.asked || now?.uri)))).filter(playable).pop();
        if (before) { tries = 0; start(before); }
        return;
      }
      case "stop": return stop();
    }
  }
  const MINE = new Set(["play", "search.populate", "pause", "resume", "next", "previous", "stop"]);

  return {
    /** A message from the house; true when it was for the player. */
    onHouse(msg) {
      if (msg.type === "mycroft.stop") { stop(); return false; }     // others stop too
      const what = String(msg.type || "").startsWith(NS) ? msg.type.slice(NS.length) : "";
      if (!MINE.has(what)) return false;
      handle(what, msg.data || {});
      return true;
    },
    /** What the page's player says (media.js); true when it was that. */
    onPlayer(type, d = {}) {
      if (type !== PLAYER + "state") return false;
      if (!now || d.uri !== now.uri) return true;
      if (d.state === "playing" && state !== PLAYING) tell(PLAYING);
      else if (d.state === "paused" && state !== PAUSED) tell(PAUSED);
      else if (d.state === "ended") {
        // a moment later, as with an error
        const was = now;
        setTimeout(() => { if (now === was) ended(); }, 0);
      }
      else if (d.state === "error") {
        console.warn("[emkay] music from the house:", d.error);
        // a moment later: media.js forgets the address right after it has said so
        const was = now;
        setTimeout(() => { if (now === was) failed(); }, 0);
      }
      return true;
    },
    /** Lower while Emkay speaks or listens. */
    duck(on) { if (now) toPage(PLAYER + "volume", { ducked: on }); },
    now: () => now,
  };
}
