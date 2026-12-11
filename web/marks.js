// Emkay – what this device knows about the versions it has started (#217).
//
// app.emkay.ai keeps earlier builds (/b/<n>/, /stable/, /pr/<n>/), all on the
// same origin, so they share this storage. Each start leaves a mark here, and
// /boot/ shows them on its cards:
//
//   emkay.started   {build: "ok" | "crashed"} – the ears opened (app.js,
//                   opening.ok) or the page was closed by the browser while
//                   it started (the crash guard, opening.crashed)
//   emkay.data      the highest data level that has run on this device
//
// build.json's `data` is a number raised only when a build stores something
// in a new way (settings, IndexedDB, installed skills, an OVOS change that
// makes old skill wheels useless); builds without one are level 1. Its
// `data_breaking` lists the levels older builds can't read at all
// (tools/build_site.py).
const STARTED = "emkay.started";
const DATA = "emkay.data";
const KEEP = 40;   // marks kept; build numbers sort as numbers, so the oldest go

const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };

/** A build's data level (build.json or a builds.json entry). */
export const dataOf = (b) => Number(b?.data) || 1;

/** How each build started on this device: {build: "ok" | "crashed"}. */
export const started = () => read(STARTED, {});

/** Remember how this build's start went. */
export function markStarted(build, how) {
  if (!build) return;
  const marks = started();
  marks[String(build)] = how;
  const keys = Object.keys(marks);
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete marks[k];
  write(STARTED, marks);
}

/** The highest data level that has run here (0: none known yet). */
export const deviceData = () => Number(read(DATA, 0)) || 0;

/** A build with this data level ran here. */
export function raiseData(level) {
  if (level > deviceData()) write(DATA, level);
}

/**
 * What starting build b would mean for this device's data: "" (fine),
 * "older" (older than your data – may not work) or "cant_read" (a breaking
 * level lies between: only safe mode).
 */
export function verdict(b, breaking = []) {
  const have = deviceData();
  const level = dataOf(b);
  if (!have || level >= have) return "";
  return (breaking || []).some((l) => level < l && l <= have) ? "cant_read" : "older";
}
