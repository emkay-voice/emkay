// Emkay – the OVOS bundle's files read from disk, not kept in memory.
//
// Unpacked into Pyodide's file system (MEMFS), the bundle's 34,000 files
// (~86 MB) were in the tab's memory for as long as it was open, though
// Python reads each one once, at import, and most never
// (tools/probes/memory_packages.py). Here they stay in the browser's cache,
// on disk, and Pyodide's WORKERFS reads a file when Python opens it.
//
// The first start with a new bundle unpacks its zip once (the browser's
// DecompressionStream) into one file of all the files one after another,
// and an index [[name, offset, size], ...], both in the Cache API. Every
// start after that mounts them at /lib/emkay: each file a slice of that
// one Blob, which is a reference, not a copy. Read-only, which the bundle
// is: Python only skips writing __pycache__ (the bundle has no .pyc either
// way), and what is installed later goes to ~/.local.
//
// mountBundle() answers false where anything is missing or goes wrong;
// worker.js then unpacks the bundle into memory as before.

const CACHE = "emkay-bundle-v1";
export const MOUNT = "/lib/emkay";

// While OVOS starts, Python opens thousands of these files; read one by one
// from disk (FileReaderSync) that took the start from ~55 to ~100 s. So
// during the start the whole bundle is in memory as one buffer (one read),
// and WORKERFS answers from it; release() lets it go once OVOS is up, before
// the speech models open, and later reads (rare) go to the disk.
let hot = null;                    // Uint8Array of the whole bundle, while OVOS starts
const offsets = new WeakMap();     // a file's Blob slice -> its offset in the bundle

/** OVOS is up: the bundle's files are read from disk from now on. */
export function release() {
  if (hot) console.log(`[emkay] bundle: ${Math.round(hot.length / 2 ** 20)} MB let go, read from disk from now on`);
  hot = null;
}

/** WORKERFS' read, from the buffer while there is one. */
function patchRead(workerfs) {
  const ops = workerfs.stream_ops;
  if (ops.emkayHot) return;
  const read = ops.read;
  ops.read = function (stream, buffer, offset, length, position) {
    const off = hot ? offsets.get(stream.node.contents) : undefined;
    if (off === undefined) return read.call(this, stream, buffer, offset, length, position);
    const size = stream.node.size;
    if (position >= size) return 0;
    const n = Math.min(length, size - position);
    buffer.set(hot.subarray(off + position, off + position + n), offset);
    return n;
  };
  ops.emkayHot = true;
}

/**
 * The bundle mounted at MOUNT. `source`: {zipUrl, files, zip, progress}.
 * files: {data, index, size} (absolute URLs of build.json's bundle_files:
 * the files gzipped as one stream, and their index), or null for a site
 * that has only the zip; zip(): the zip (Uint8Array); progress(fraction)
 * while downloading. Downloads only when this bundle is not in the cache.
 */
export async function mountBundle(py, source) {
  if (typeof FileReaderSync === "undefined" || typeof DecompressionStream === "undefined"
      || !py.FS.filesystems.WORKERFS || typeof caches === "undefined") return false;
  try {
    const t0 = performance.now();
    const { blob, index, unpacked } = await unpackedOnce(source);
    hot = new Uint8Array(await blob.arrayBuffer());   // one read; let go in release()
    // not a Blob per file: every Blob is registered in the browser's own
    // process, and 33,000 slices took ~470 MB there. WORKERFS needs only
    // size, a date and slice(); a real slice of the one Blob is made when a
    // file is read from disk, and dropped after.
    const date = new Date();
    const blobs = index.map(([name, off, size]) => {
      const data = { size, lastModifiedDate: date, slice: (a = 0, b = size) => blob.slice(off + a, off + Math.min(b, size)) };
      offsets.set(data, off);
      return { name, data };
    });
    patchRead(py.FS.filesystems.WORKERFS);
    py.FS.mkdirTree(MOUNT);
    py.FS.mount(py.FS.filesystems.WORKERFS, { blobs }, MOUNT);
    console.log(`[emkay] bundle mounted from disk: ${index.length} files, ` +
      `${Math.round(blob.size / 2 ** 20)} MB${unpacked ? " (unpacked now)" : ""} in ${Math.round(performance.now() - t0)} ms`);
    return true;
  } catch (e) {
    hot = null;
    console.warn("[emkay] bundle from disk failed, unpacked into memory instead:", e);
    try { py.FS.unmount(MOUNT); } catch {}
    return false;
  }
}

/** The bundle's files and index from the cache; unpacked into it first if need be. */
async function unpackedOnce(source) {
  const cache = await caches.open(CACHE);
  const key = source.files ? source.files.data : source.zipUrl;   // a new bundle, a new name
  const files = `${key}?files`, list = `${key}?index`;
  const [f, l] = await Promise.all([cache.match(files), cache.match(list)]);
  if (f && l) return { blob: await f.blob(), index: await l.json(), unpacked: false };
  for (const k of await cache.keys()) await cache.delete(k);   // an older bundle's
  let index;
  if (source.files) {
    // one stream: downloaded, unpacked and written to the cache as it comes
    await cache.put(files, new Response(await gunzipped(source.files.data, source.progress)));
    index = await (await fetch(source.files.index)).json();
  } else {
    let parts;
    ({ parts, index } = await unzip(await source.zip()));
    await cache.put(files, new Response(new Blob(parts)));
    parts = null;
  }
  await cache.put(list, new Response(JSON.stringify(index), { headers: { "content-type": "application/json" } }));
  // the copy on disk, not one made in memory
  const blob = await (await cache.match(files)).blob();
  const size = index.length ? index.at(-1)[1] + index.at(-1)[2] : 0;
  if (blob.size !== size || (source.files && blob.size !== source.files.size)) {
    await cache.delete(files);
    throw new Error(`the bundle's files are ${blob.size} bytes, not ${size}`);
  }
  return { blob, index, unpacked: true };
}

/** The body at `url`, gunzipped as it streams in (unless the server already did). */
async function gunzipped(url, progress) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const total = Number(r.headers.get("content-length")) || 0;
  let got = 0;
  const counted = r.body.pipeThrough(new TransformStream({
    transform(chunk, out) { got += chunk.length; if (total) progress?.(got / total); out.enqueue(chunk); },
  }));
  // a server that sends it with Content-Encoding: gzip has the browser unpack it already
  if (/gzip/i.test(r.headers.get("content-encoding") || "")) return counted;
  return counted.pipeThrough(new DecompressionStream("gzip"));
}

/**
 * A zip's files, uncompressed: parts (Uint8Arrays, one per file, in the
 * index's order) and the index [[name, offset, size], ...]. Stored (0) and
 * deflated (8) entries; folders are left out (WORKERFS makes them).
 */
async function unzip(zip) {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not a zip");
  const count = v.getUint16(end + 10, true), dir = v.getUint32(end + 16, true);
  if (count === 0xffff || dir === 0xffffffff) throw new Error("zip64");
  const names = new TextDecoder();
  const jobs = [];
  for (let i = 0, p = dir; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error("bad central directory");
    const method = v.getUint16(p + 10, true), packed = v.getUint32(p + 20, true), size = v.getUint32(p + 24, true);
    const n = v.getUint16(p + 28, true), extra = v.getUint16(p + 30, true), comment = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = names.decode(zip.subarray(p + 46, p + 46 + n));
    p += 46 + n + extra + comment;
    if (name.endsWith("/")) continue;
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    jobs.push({ name, method, size, data: zip.subarray(start, start + packed) });
  }
  const parts = new Array(jobs.length);
  let next = 0;
  const lane = async () => {
    while (next < jobs.length) {
      const j = next++;
      parts[j] = await inflate(jobs[j]);
    }
  };
  await Promise.all(Array.from({ length: 8 }, lane));   // a few at a time
  const index = [];
  let off = 0;
  jobs.forEach((j, i) => { index.push([j.name, off, parts[i].length]); off += parts[i].length; });
  return { parts, index };
}

async function inflate({ name, method, size, data }) {
  if (method === 0) return data;
  if (method !== 8) throw new Error(`${name}: compression ${method}`);
  const out = new Uint8Array(await new Response(
    new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
  if (out.length !== size) throw new Error(`${name}: ${out.length} bytes, not ${size}`);
  return out;
}
