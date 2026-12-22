// Emkay – two soft tones before something is said that nobody asked for just now:
// a timer, a reminder, a plan from the house (brains/hivemind-brain.js).
//
// Made here instead of fetched: it is there without the net, and small.

/** How long the tones take before the voice may start. */
export const CHIME_MS = 900;
const RATE = 22050;
/** [Hz, start, how long] – a fifth up, each fading out. */
const TONES = [[659.26, 0, 0.55], [987.77, 0.22, 0.65]];

/** The chime as a WAV, a new one each time (decoding takes the buffer). */
export function chime() {
  const n = Math.round(RATE * CHIME_MS / 1000);
  const wav = new DataView(new ArrayBuffer(44 + n * 2));
  const text = (at, s) => [...s].forEach((c, i) => wav.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); wav.setUint32(4, 36 + n * 2, true); text(8, "WAVEfmt ");
  wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true);
  wav.setUint32(24, RATE, true); wav.setUint32(28, RATE * 2, true);
  wav.setUint16(32, 2, true); wav.setUint16(34, 16, true);
  text(36, "data"); wav.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (const [hz, start, long] of TONES) {
      const s = i / RATE - start;
      if (s < 0 || s > long) continue;
      // in over 8 ms, out to nothing at the end: no clicks
      v += Math.min(1, s / 0.008) * Math.exp(-5 * s) * (1 - s / long) * Math.sin(2 * Math.PI * hz * s);
    }
    wav.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v * 0.35)) * 32767, true);
  }
  return wav.buffer;
}
