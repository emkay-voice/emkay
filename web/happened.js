// Emkay – "What happened?", the top left corner (#149).
//
// Like the listening icon on the right: faint at rest, and after a question
// it opens up for a few seconds with what Emkay heard and a mark for how it
// went – ✓ answered, ? nobody understood it (amber), ✗ something went wrong.
// No skill name and no time here: not every skill has a name in every
// language, and answers from the pipeline (common query, persona, fallback,
// Home Assistant, the house) have no skill at all. What was heard is always
// in the user's own language – and often exactly what you want to know.
// A tap opens What happened? (activity.js) at that question.
//
// The chip is ovos-gui-web's (ovos-gui-web#13), the same on every screen with
// ovos-gui-web; here in Emkay's corner element, look and words.

import { createHappenedChip } from "./gui-web/ovos-gui-web.js";

/**
 * @param {object} o
 * @param {(key: string, vars?: object) => string} o.t
 * @param {(id: string) => HTMLElement} o.$
 * @param {() => void} o.open   opens What happened?
 * @returns {{start: () => void, show: (q: {text: string, outcome: "answered"|"unmatched"|"error"}) => void,
 *   render: () => void}}
 */
export function createHappened({ t, $, open }) {
  return createHappenedChip({ t, el: $("happened"), base: "corner happened", onOpen: open });
}
