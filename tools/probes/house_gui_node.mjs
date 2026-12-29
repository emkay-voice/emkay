// The house skills' screens (web/brains/house-gui.js) under Node, without a house:
//
//   node tools/probes/house_gui_node.mjs
import assert from "assert";
import { createHouseGui } from "../../web/brains/house-gui.js";

const screen = [], house = [], timers = [];
const gui = createHouseGui({
  toScreen: (f) => screen.push(f), toHouse: (type, data) => house.push([type, data]),
  setTimer: (fn, ms) => { const t = { fn, ms, on: true }; timers.push(t); return t; }, clearTimer: (t) => { if (t) t.on = false; },
});
const kinds = () => screen.splice(0).map((f) => f.type.replace("mycroft.", ""));
const on = () => timers.filter((t) => t.on).map((t) => t.ms / 1000);
const A = "ovos-skill-a.me", B = "ovos-skill-b.me";
const page = { page_names: ["SYSTEM_page"], index: 0 };

assert.equal(gui.onHouse("speak", { utterance: "hello" }), false);
assert.equal(gui.onHouse("gui.value.set", { __from: A, n: 1 }), true);
assert.deepEqual(kinds(), []);                                   // no page yet
gui.onHouse("gui.page.show", { __from: A, ...page, __idle: 45 });
assert.deepEqual(screen[1], { type: "mycroft.session.set", namespace: A, data: { n: 1 } });
assert.deepEqual(kinds(), ["session.list.insert", "session.set", "gui.list.insert", "events.triggered"]);
assert.deepEqual(on(), [45]);

gui.onHouse("gui.value.set", { __from: A, n: 2 });               // other values on the same page
gui.onHouse("gui.page.show", { __from: A, ...page });
assert.deepEqual(kinds(), ["session.set"]);
assert.deepEqual(on(), [30]);

gui.onScreen({ type: "mycroft.events.triggered", namespace: A, event_name: "tapped", parameters: { id: 7 } });
gui.onScreen({ type: "mycroft.events.triggered", namespace: B, event_name: "tapped", parameters: {} });
gui.onScreen({ type: "mycroft.gui.connected" });
assert.deepEqual(house.splice(0), [["gui.interaction", { namespace: A, event: "tapped", data: { id: 7 } }]]);

gui.onHouse("gui.page.show", { __from: B, page_names: ["weather.qml"], index: 0 });     // the skill's own page
assert.deepEqual(kinds(), []);
gui.onHouse("gui.page.show", { __from: B, ...page, __idle: true });                      // stays
assert.deepEqual(on(), [30]);
kinds();
gui.sync();
assert.equal(kinds().length, 8);
assert.equal(gui.back(), true);                                  // B goes, A is in front
assert.deepEqual(screen.splice(0), [{ type: "mycroft.session.list.remove", namespace: "mycroft.system.active_skills", position: 0, items_number: 1 }]);
timers.find((t) => t.on).fn();                                   // A's time is up
assert.deepEqual(kinds(), ["session.list.remove"]);
assert.equal(gui.back(), false);

gui.onHouse("gui.page.show", { __from: A, ...page });
gui.onHouse("mycroft.gui.screen.close", { skill_id: A });
gui.onHouse("gui.page.show", { __from: A, ...page });
gui.clear();
assert.equal(kinds().filter((k) => k === "session.list.remove").length, 2);
assert.deepEqual(on(), []);
console.log("the house's pages come and go");
