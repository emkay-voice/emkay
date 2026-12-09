// Language matching, shared by the page (i18n.js) and the worker (worker.js).
// Its own module, without the texts: the worker must not wait for texts.json
// before it listens for the page's first message.

/**
 * The site language for `code`: the one in `langs` (e.g. the languages the
 * site has pre-trained intents for, "da-DK") that is `code` exactly, else
 * the first with the same base language ("da"), else a close language the
 * site has (CLOSE: Norwegian → Danish); null when there is none.
 * The same rule as boot._phone_language.
 */
export function matchLang(code, langs) {
  const c = String(code || "").toLowerCase().replace("_", "-");
  if (!c) return null;
  const close = CLOSE[c.split("-")[0]];
  return langs.find((l) => l.toLowerCase() === c)
    ?? langs.find((l) => l.split("-")[0].toLowerCase() === c.split("-")[0])
    ?? (close ? langs.find((l) => l.split("-")[0].toLowerCase() === close) : null)
    ?? null;
}

/**
 * A language the site has nothing in, and the one its speakers read best
 * instead: Norwegian (Bokmål, Nynorsk) falls back to Danish rather than
 * English, while the site has no Norwegian intents. The same table as
 * boot.CLOSE_LANGUAGES. Texts the site does have in Norwegian stay Norwegian
 * (an exact match always wins).
 */
const CLOSE = { nb: "da", nn: "da", no: "da" };
