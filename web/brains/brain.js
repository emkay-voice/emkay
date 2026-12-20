// Emkay – where Emkay thinks (issue #28, part of #27).
//
// The page is the body: the face (ovos-gui-web), microphone, wake word,
// speaker, menu. The brain is the OpenVoiceOS it talks to:
//
//   local          OVOS in this browser (worker.js + Pyodide) – today's Emkay
//   hivemind       a hivemind-core in the house (#11)
//   homeassistant  Home Assistant's Assist, with Emkay as a device through
//                  the general OVOS integration (emkay-voice/ha-ovos-integration, #29)
//   device         the OVOS that runs natively on the machine the page is
//                  shown on – a Mark II, a Raspberry Pi, a PC (#384)
//
// The language between body and brain is the OVOS bus. Every brain hands
// the page bus messages (onMessage) and takes bus messages from it (emit),
// so the face and the rest of the page don't need to know which brain they
// have. Local and HiveMind speak the bus already; the Home Assistant brain
// will translate Assist pipeline events into the same messages.
//
// The local brain has more than the bus – the control panel, the skill
// store, the network log, ovos-gui – and says so in `can`; the page shows
// only what the brain can do.

/**
 * @typedef {object} Brain
 * @property {string} kind  "local" | "hivemind" | "homeassistant" | "device"
 * @property {{panel?: boolean, store?: boolean, install?: boolean,
 *             netlog?: boolean, gui?: boolean, activity?: boolean, speech?: boolean, xray?: boolean}} can  what it
 *             offers beyond the bus (activity: what happened to a question – activity.js;
 *             speech: where it listens and speaks can be chosen – speech-choice.js;
 *             xray: how a sentence was understood – xray.js, ovos-xray; known after boot)
 * @property {(type: string, data?: object, context?: object) => Promise<any>} emit
 *           send a bus message from the page
 * @property {(fn: (raw: string) => void) => void} onMessage
 *           every bus message, as the JSON string the screen expects
 * @property {(fn: (raw: string) => void) => void} offMessage
 * @property {(kind: string, fn: (data: object) => void) => void} on
 *           the brain's own events (local: status, gui, audio, phal, model, bus)
 * @property {(cmd: string, args?: object, transfer?: Transferable[]) => Promise<any>} [call]
 *           local only: a worker.js command
 * @property {() => void} stop
 */

import { createLocalBrain } from "./local.js";
import { createHiveMindBrain } from "./hivemind-brain.js";
import { createHomeAssistantBrain } from "./homeassistant-brain.js";
import { createDeviceBrain } from "./device-brain.js";

import { savedBrain, setBrain } from "./saved.js";
export { savedBrain, setBrain };

export const BRAINS = ["local", "hivemind", "homeassistant", "device"];

/**
 * Which brain this start uses: ?brain=… for this start, else a pairing
 * link (#hivemind=…, or #house=… for an Emkay that thinks for itself and
 * borrows from the house; also saved as the choice), else the saved
 * choice, else local – Emkay always starts without anything chosen. A
 * brain that doesn't exist yet falls back to local.
 * @param {URLSearchParams} params
 */
export function chosenBrain(params) {
  if (/[#&]hivemind=/.test(location.hash)) setBrain("hivemind");
  // added to the house as one that thinks for itself: its own OVOS (app.js houseJoin)
  if (/[#&]house=/.test(location.hash)) setBrain("local");
  // back from Home Assistant's login page
  if (/^emkay-ha\./.test(params.get("state") || "") && params.get("code")) setBrain("homeassistant");
  const want = params.get("brain") || savedBrain() || "local";
  if (BRAINS.includes(want)) return want;
  console.warn(`[emkay] brain "${want}" isn't there yet; using local`);
  return "local";
}

/** @param {string} kind @returns {Brain} */
export function createBrain(kind) {
  switch (kind) {
    case "local": return createLocalBrain();
    case "hivemind": return createHiveMindBrain();
    case "homeassistant": return createHomeAssistantBrain();
    case "device": return createDeviceBrain();
  }
  throw new Error(`no brain "${kind}"`);
}
