// Emkay – files from Hugging Face for Python plugins (py/emkay_mobile/hub_cache.py, #490).
//
// A plugin that downloads its model with huggingface_hub would hold up
// Pyodide until it is here, and fetch it again at every start: only
// ~/.config and ~/.local are kept, and a voice is too big for those. Here it
// is fetched in the speech worker, its progress shown as any voice's, and kept
// in the browser's cache, as Piper's voices are.

import { cached } from "./piper.js";

const CACHE = "emkay-hub-v1";
const BIG = 5e6;        // from here on it is a model: the page shows its progress

/** The bytes of a file at a pinned revision. `name` is what the page calls it while it downloads. */
export async function get(url, name) {
  let shown = false;
  const progress = (f, total) => {
    if (total < BIG) return;
    shown = true;
    globalThis.emkayModelProgress?.("tts", name, f, "loading");
  };
  try {
    const bytes = await cached(url, progress, CACHE);
    if (shown) globalThis.emkayModelProgress?.("tts", name, 1, "ready");
    return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
  } catch (e) {
    if (shown) globalThis.emkayModelProgress?.("tts", name, 0, "error", e?.message ?? String(e));
    throw e;
  }
}
