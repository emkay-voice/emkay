// Is someone there? The camera, at a very low resolution, for the browser
// PHAL plugin's "camera_presence" sensor (ovos-phal-plugin-browser#8) - off
// until it is turned on, like every sensor that asks (device.js).
//
// What it does with it (each switchable in the plugin's settings):
//   * nobody around for a while, or dark in the room: the screen dozes (dark)
//   * a face shows up: the screen wakes again
//   * someone comes and looks straight at Emkay: the face comes forward and
//     listens, no wake word needed - once per visit, so reading a skill's
//     page does not keep starting it
// and it reports what it sees as sensors (someone there, someone looking,
// light in the room), for skills, Home Assistant and the home.
//
// Kept light, so older phones and tablets manage it:
//   1. every 0.5-1 s a 32x24 grey copy of the picture: movement (how much
//      changed since the last one) and how dark it is. Almost free.
//   2. only when something moved, or a face was just there, a 320 px frame
//      goes to the face detector (presence-worker.js: YuNet, 227 KB, about
//      20 ms on a PC). A device that needs longer gets fewer frames.
//   3. whether that face looks at the screen comes from the same five points.
// Nothing leaves the device and no picture is kept: each frame is looked at
// and dropped.

const SMALL_W = 32, SMALL_H = 24;
const FRAME_W = 320;
const MOVED_PIXEL = 25;         // a pixel moved: its grey changed this much (0..255)
const MOVED_SHARE = 0.03;       // the picture moved: this share of pixels moved
const DARK = 28;                // mean grey below this: dark in the room
const DARK_FOR = 30e3;          // dark this long before it counts (a hand over the camera)
const FACE_RECENT = 4000;       // look for faces this long after movement or a face
const LOOK_FOR = 700;           // looking this long counts as looking at Emkay
const LEFT_AFTER = 20e3;        // no face this long: the visit is over (looking may start listening again)
const TICK_BUSY = 500, TICK_QUIET = 1000;

/** The defaults the plugin's settings start from. */
export const DEFAULTS = { sleep_after: 2, sleep_in_dark: true, look_to_talk: true };

/** Movement and darkness of a grey picture against the one before. */
export function compare(grey, before) {
  let sum = 0, moved = 0;
  for (let i = 0; i < grey.length; i++) {
    sum += grey[i];
    if (before && Math.abs(grey[i] - before[i]) > MOVED_PIXEL) moved++;
  }
  return { brightness: sum / grey.length, moved: !!before && moved / grey.length > MOVED_SHARE };
}

/**
 * The decisions, without the camera, so they can be tested: feed it what
 * each frame showed with `seen(now, {moved, brightness, faces})` and
 * activity on the screen with `active(now)`; it calls `hooks.sleep()`,
 * `hooks.wake()`, `hooks.look()` and `hooks.report(name, on)`.
 */
export function createWatcher(options, hooks) {
  const opts = { ...DEFAULTS, ...options };
  const s = { lastMove: -Infinity, lastFace: -Infinity, lastActive: 0, darkSince: null,
              lookingSince: null, armed: true, asleep: false, reported: {} };
  const report = (name, on) => {
    if (s.reported[name] === on) return;
    s.reported[name] = on;
    hooks.report?.(name, on);
  };
  const sleep = () => { if (!s.asleep) { s.asleep = true; hooks.sleep?.(); } };
  const wake = () => { if (s.asleep) { s.asleep = false; hooks.wake?.(); } };
  return {
    get asleep() { return s.asleep; },
    /** Should the next frame go to the face detector? */
    wantsFaces(now) {
      return s.darkSince === null && (now - s.lastMove < FACE_RECENT || now - s.lastFace < FACE_RECENT);
    },
    /** How often to look: often while something happens, less when quiet. */
    tick(now) {
      return now - Math.max(s.lastMove, s.lastFace) < 10e3 ? TICK_BUSY : TICK_QUIET;
    },
    setOptions(next) { Object.assign(opts, next); },
    /** Someone used the screen, or Emkay spoke or listened: awake, and the clock starts over. */
    active(now) { s.lastActive = now; wake(); },
    seen(now, { moved = false, brightness = 255, faces = null }) {
      const dark = brightness < DARK;
      if (dark) s.darkSince ??= now; else s.darkSince = null;
      const darkLong = s.darkSince !== null && now - s.darkSince >= DARK_FOR;
      report("light", !darkLong);
      if (moved && !dark) s.lastMove = now;
      if (faces) {                     // null: the detector did not look this time
        const someone = faces.length > 0;
        const looking = faces.some((f) => f.looking);
        if (someone) {
          if (now - s.lastFace > LEFT_AFTER) s.armed = true;   // a new visit
          s.lastFace = now;
          wake();
        }
        if (looking) {
          s.lookingSince ??= now;
          if (s.armed && opts.look_to_talk && now - s.lookingSince >= LOOK_FOR) {
            s.armed = false;
            hooks.look?.();
          }
        } else s.lookingSince = null;
        report("looking", looking);
      } else if (now - s.lastFace > FACE_RECENT) {
        s.lookingSince = null;
        report("looking", false);
      }
      report("person", now - s.lastFace < LEFT_AFTER);
      // doze: no face for sleep_after minutes, or dark in the room (and nobody busy at the
      // screen). Movement alone keeps nothing awake - a TV, a curtain or the cat moves too -
      // it only makes the detector look for a face.
      const lastSign = Math.max(s.lastFace, s.lastActive);
      const quietFor = now - lastSign;
      if (opts.sleep_after > 0 && quietFor > opts.sleep_after * 60e3) sleep();
      else if (opts.sleep_in_dark && darkLong && now - s.lastActive > DARK_FOR) sleep();
    },
  };
}

/**
 * Start watching. `options`: {sleep_after (minutes, 0 never), sleep_in_dark,
 * look_to_talk}; `hooks`: as createWatcher's, report(name, on) for the
 * sensors. Returns {stop, setOptions, active}. Throws NotAllowedError when
 * the camera is not allowed.
 */
export async function startCameraPresence(options, hooks) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false,
    video: { facingMode: "user", width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 10, max: 15 } } });
  const video = Object.assign(document.createElement("video"), { srcObject: stream, muted: true, playsInline: true });
  await video.play();
  await new Promise((r) => (video.videoWidth ? r() : video.addEventListener("loadeddata", r, { once: true })));

  const small = Object.assign(document.createElement("canvas"), { width: SMALL_W, height: SMALL_H });
  const sctx = small.getContext("2d", { willReadFrequently: true });
  const frame = document.createElement("canvas");
  const fctx = frame.getContext("2d", { willReadFrequently: true });
  const watcher = createWatcher(options, hooks);
  watcher.active(performance.now());   // the clock starts now

  // the face detector; without it (no model on this site) movement alone wakes nothing, but darkness and quiet still doze
  let worker = null, ready = false, busy = false, slow = 0;
  try {
    worker = new Worker(new URL("presence-worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => {
      if (data.ready) { ready = true; return; }
      busy = false;
      if (data.error) { console.warn("[emkay] presence", data.error); return; }
      slow = data.ms;
      watcher.seen(performance.now(), { brightness: lastBrightness, faces: data.faces });
    };
    worker.postMessage({ cmd: "start", model: new URL("vision/face_yunet.onnx", import.meta.url).href });
  } catch (e) { console.warn("[emkay] presence: no face detector", e); }

  let before = null, lastBrightness = 255, timer = null, stopped = false;
  const look = () => {
    if (stopped) return;
    const now = performance.now();
    if (document.visibilityState === "visible" && video.videoWidth) {
      sctx.drawImage(video, 0, 0, SMALL_W, SMALL_H);
      const px = sctx.getImageData(0, 0, SMALL_W, SMALL_H).data;
      const grey = new Uint8Array(SMALL_W * SMALL_H);
      for (let i = 0; i < grey.length; i++) grey[i] = (px[i * 4] * 77 + px[i * 4 + 1] * 150 + px[i * 4 + 2] * 29) >> 8;
      const { brightness, moved } = compare(grey, before);
      before = grey;
      lastBrightness = brightness;
      if (ready && !busy && watcher.wantsFaces(now)) {
        frame.width = FRAME_W;
        frame.height = Math.round(FRAME_W * video.videoHeight / video.videoWidth);
        fctx.drawImage(video, 0, 0, frame.width, frame.height);
        const img = fctx.getImageData(0, 0, frame.width, frame.height);
        busy = true;
        worker.postMessage({ cmd: "frame", width: img.width, height: img.height, data: img.data.buffer },
          [img.data.buffer]);
        watcher.seen(now, { moved, brightness });
      } else watcher.seen(now, { moved, brightness });
    }
    // a device that needs long for a frame gets fewer
    timer = setTimeout(look, Math.max(watcher.tick(now), slow * 4));
  };
  look();

  return {
    setOptions: (o) => watcher.setOptions(o),
    active: () => watcher.active(performance.now()),
    stop() {
      stopped = true;
      clearTimeout(timer);
      worker?.terminate();
      stream.getTracks().forEach((t) => t.stop());
      if (watcher.asleep) hooks.wake?.();   // never leave the screen dark
      for (const name of ["person", "looking"]) hooks.report?.(name, false);
    },
  };
}
