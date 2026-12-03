// The camera presence's decisions (web/presence.js, createWatcher) under
// Node, on made-up timelines: when the screen dozes and wakes, and when a
// look starts listening.
//
//   node tools/probes/presence_watch_node.mjs
import assert from "assert/strict";
import { createWatcher } from "../../web/presence.js";

const face = (looking) => ({ looking, score: 0.9, box: [0, 0, 80, 100], points: [] });

function run(options) {
  const log = [];
  const w = createWatcher(options, {
    sleep: () => log.push("sleep"), wake: () => log.push("wake"), look: () => log.push("look"),
    report: (name, on) => log.push(`${name}=${on}`),
  });
  w.active(0);
  return { w, log, only: (kind) => log.filter((e) => e === kind) };
}

// nobody for the minutes set: the screen dozes; a face wakes it
{
  const { w, log, only } = run({ sleep_after: 2 });
  for (let t = 0; t <= 121e3; t += 1000) w.seen(t, { brightness: 120, faces: [] });
  assert.deepEqual(only("sleep"), ["sleep"]);
  w.seen(122e3, { brightness: 120, faces: [face(false)] });
  assert.deepEqual(only("wake"), ["wake"]);
  assert.ok(log.includes("person=true"));
}

// a look of 0.7 s listens - once a visit; a new visit (20 s without a face) may again
{
  const { w, only } = run({});
  for (let t = 0; t <= 600; t += 200) w.seen(t, { brightness: 120, faces: [face(true)] });
  assert.equal(only("look").length, 0, "not yet: under 0.7 s");
  w.seen(800, { brightness: 120, faces: [face(true)] });
  assert.equal(only("look").length, 1);
  for (let t = 1000; t <= 15e3; t += 500) w.seen(t, { brightness: 120, faces: [face(true)] });
  assert.equal(only("look").length, 1, "reading the screen does not start it again");
  w.seen(40e3, { brightness: 120, faces: [face(true)] });
  w.seen(40.8e3, { brightness: 120, faces: [face(true)] });
  assert.equal(only("look").length, 2, "a new visit");
}

// a glance (looking, then away, then looking) never adds up to 0.7 s
{
  const { w, only } = run({});
  w.seen(0, { brightness: 120, faces: [face(true)] });
  w.seen(500, { brightness: 120, faces: [face(false)] });
  w.seen(1000, { brightness: 120, faces: [face(true)] });
  w.seen(1500, { brightness: 120, faces: [face(true)] });
  assert.equal(only("look").length, 0);
}

// look_to_talk off: no listening
{
  const { w, only } = run({ look_to_talk: false });
  for (let t = 0; t <= 2000; t += 200) w.seen(t, { brightness: 120, faces: [face(true)] });
  assert.equal(only("look").length, 0);
}

// dark for 30 s dozes (with sleep_in_dark), a hand over the camera for a moment does not
{
  const { w, log, only } = run({ sleep_after: 0 });
  for (let t = 0; t <= 10e3; t += 1000) w.seen(t, { brightness: 5 });
  w.seen(11e3, { brightness: 120 });
  assert.equal(only("sleep").length, 0);
  for (let t = 12e3; t <= 45e3; t += 1000) w.seen(t, { brightness: 5 });
  assert.equal(only("sleep").length, 1);
  assert.ok(log.includes("light=false"));
  w.active(46e3);                 // a tap
  assert.equal(only("wake").length, 1);
}

// sleep_in_dark off and sleep_after 0: never dozes
{
  const { w, only } = run({ sleep_after: 0, sleep_in_dark: false });
  for (let t = 0; t <= 600e3; t += 5000) w.seen(t, { brightness: 5 });
  assert.equal(only("sleep").length, 0);
}

// movement alone (a TV, the cat) keeps nothing awake, it only makes it look for faces
{
  const { w, only } = run({ sleep_after: 1 });
  for (let t = 0; t <= 61e3; t += 1000) w.seen(t, { brightness: 120, moved: true });
  assert.equal(only("sleep").length, 1);
  assert.ok(w.wantsFaces(61e3));
}

console.log("presence: all good");
