// Emkay – the face (ovos-gui-visage, #281).
//
// visage has faces to choose from: presets (a whole face: eyes, mouth,
// backdrop) and colourways. Its web build writes nothing back – by design, a
// face chosen there lasts the page's lifetime – so Emkay keeps the face
// visage last announced on the bus (visage.face.state: chosen here in ⚙, on
// visage's control-panel page, or by a skill) and gives it back at the next
// start: the preset in the frame's address (?face=, so the first frame already
// has the right shape), and the whole face over the bus the first time visage
// announces itself, when that differs (colours, mouth size).

export const PRESETS = [
  ["visage", "Visage"], ["mark1", "Mark 1"], ["scanner", "Scanner"], ["robot", "Robot"], ["retro", "Retro"],
  ["hybrid", "Hybrid"], ["camera", "Camera"], ["pod", "Pod"], ["led", "LED"], ["orbit", "Orbit"],
];
export const COLOURS = [
  ["visage", "Visage"], ["ember", "Ember"], ["mint", "Mint"], ["rose", "Rose"], ["ice", "Ice"], ["mark1", "Mark 1"],
];
const PARTS = ["eyes", "mouth", "mouthSize", "backdrop", "colours"];
const KEY = "emkay.face";

/** `send(type, data)` puts a message on the bus; `changed(state)` hears every face visage announces. */
export function createFace({ send, changed }) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY)); } catch {}
  let restored = false;
  let current = null;
  const parts = (s) => Object.fromEntries(PARTS.map((k) => [k, s?.[k]]));
  const same = (a, b) => JSON.stringify(parts(a)) === JSON.stringify(parts(b));
  return {
    /** For the frame's address: the kept preset, if the face is one. */
    query: () => (saved?.preset ? `&face=${encodeURIComponent(saved.preset)}` : ""),
    /** visage.face.state, from the bus. */
    heard(state) {
      if (!restored) {
        restored = true;   // the first announcement is visage starting up: give the kept face back
        if (saved && !same(saved, state)) return send("visage.face.set", parts(saved));
      }
      current = state;
      saved = { ...parts(state), preset: state.preset ?? null };
      try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch {}
      changed(state);
    },
    /** The face visage showed last, or null before it has said. */
    get current() { return current; },
    preset: (name) => send("visage.face.set", { preset: name }),
    colours: (name) => send("visage.face.set", { colours: name }),
  };
}
