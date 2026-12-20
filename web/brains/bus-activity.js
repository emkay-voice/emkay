// What happened to a question (activity.js), from bus messages the page sees itself:
// the house's (hivemind-brain.js) and a device's own bus (device-brain.js). The same
// messages, in the same shape, as the worker sends for the OVOS in the browser
// (worker_main.py _ACTIVITY), so What happened? reads them all alike.

const ACTIVITY = new Set([
  "recognizer_loop:wakeword", "recognizer_loop:record_begin", "recognizer_loop:utterance",
  "recognizer_loop:speech.recognition.unknown", "emkay.speech.interim",
  "ovos.intent.matched", "complete_intent_failure", "ovos.intent.unmatched",
  "mycroft.skill.handler.error", "question:query", "question:query.response", "question:action",
  "ocp:play", "ovos.common_play.skill.search_end", "mycroft.stop",
  "speak", "ovos.utterance.speak",
]);
const FALLBACK = "ovos.skills.fallback.";

/**
 * @param {(kind: string, data: object) => void} fire   the brain's own fire
 * @returns {(msg: {type: string, data?: object, context?: object}) => void}   one bus message
 */
export function busActivity(fire) {
  return (msg) => {
    const type = String(msg?.type || "");
    if (!ACTIVITY.has(type) && !(type.startsWith(FALLBACK) && /\.(start|response)$/.test(type))) return;
    const brief = {};
    for (const [k, v] of Object.entries(msg.data || {})) {
      if (k === "session" || k === "context" || k === "__sess") continue;
      brief[k] = typeof v === "string" && v.length > 400 ? `${v.slice(0, 400)}…` : v;
    }
    fire("activity", { payload: JSON.stringify({ type, data: brief, skill_id: msg.context?.skill_id ?? null }) });
  };
}
