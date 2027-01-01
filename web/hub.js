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

const fetching = new Map();     // name -> the download that is under way
const here = new Set();         // names whose files are all in the cache

/**
 * Are all of a model's files in the browser's cache? If not, their download
 * starts (or goes on) and the answer is false at once, as whisper.js' ready().
 */
export async function ready(urls, name, what = "stt") {
  if (here.has(name)) return true;
  if (!fetching.has(name)) {
    const cache = await caches.open(CACHE).catch(() => null);
    if (cache && (await Promise.all(urls.map((u) => cache.match(u)))).every(Boolean)) { here.add(name); return true; }
    if (!fetching.has(name)) fetching.set(name, (async () => {
      try {
        for (const url of urls) await get(url, name, what);
        here.add(name);
      } catch (e) {
        console.warn("[emkay] hub", name, e);
      } finally {
        fetching.delete(name);           // a failed download is tried again the next time
      }
    })());
  }
  return false;
}

/** The bytes of a file at a pinned revision. `name` is what the page calls it while it downloads. */
export async function get(url, name, what = "tts") {
  let shown = false;
  const progress = (f, total) => {
    if (total < BIG) return;
    shown = true;
    globalThis.emkayModelProgress?.(what, name, f, "loading");
  };
  try {
    const bytes = await cached(url, progress, CACHE);
    if (shown) globalThis.emkayModelProgress?.(what, name, 1, "ready");
    return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
  } catch (e) {
    if (shown) globalThis.emkayModelProgress?.(what, name, 0, "error", e?.message ?? String(e));
    throw e;
  }
}
