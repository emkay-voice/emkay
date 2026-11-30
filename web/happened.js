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

/** A speech bubble with Emkay's eyes in it, in the corner icons' style (privacy.js). */
const ICON = `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M12 12 H52 Q56 12 56 16 V40 Q56 44 52 44
  H30 L19 54 V44 H12 Q8 44 8 40 V16 Q8 12 12 12 Z" fill="none" stroke="currentColor" stroke-width="4.5"
  stroke-linejoin="round"/><g fill="none" stroke-width="4" stroke-linecap="round">
  <circle cx="23" cy="28" r="5.5" stroke="#555"/><path d="M17.5 28a5.5 5.5 0 0 1 11 0" stroke="currentColor"/>
  <circle cx="41" cy="28" r="5.5" stroke="#555"/><path d="M35.5 28a5.5 5.5 0 0 1 11 0" stroke="currentColor"/></g></svg>`;

const MARK = { answered: "✓", unmatched: "?", error: "✗" };

/**
 * @param {object} o
 * @param {(key: string, vars?: object) => string} o.t
 * @param {(id: string) => HTMLElement} o.$
 * @param {() => void} o.open   opens What happened?
 */
export function createHappened({ t, $, open }) {
  const chip = $("happened");
  let last = null, timer = null;

  function render(isOpen) {
    chip.innerHTML = `${ICON}<span class="happened-mark"></span><span class="happened-label"></span>`;
    chip.className = `corner happened${isOpen ? " open" : ""}${last ? ` ${last.outcome}` : ""}`;
    if (last) {
      chip.querySelector(".happened-mark").textContent = MARK[last.outcome] || "";
      chip.querySelector(".happened-label").textContent = last.text
        ? `“${last.text}”` : t(`happened.${last.outcome}`);
    }
    chip.setAttribute("aria-label", last
      ? `${t("act.title")}: ${last.text ? `“${last.text}”` : ""} ${t(`happened.${last.outcome}`)}`.trim()
      : t("act.title"));
  }

  chip.onclick = () => open();

  return {
    /** Shown once Emkay is started. */
    start() { render(false); chip.hidden = false; },
    /**
     * A question is done.
     * @param {{text: string, outcome: "answered"|"unmatched"|"error"}} q
     */
    show(q) {
      last = q;
      render(true);
      clearTimeout(timer);
      // what didn't go well stays a little longer, so it can't be missed
      timer = setTimeout(() => render(false), q.outcome === "answered" ? 5000 : 9000);
    },
    render: () => render(false),
  };
}
