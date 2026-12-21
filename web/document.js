// Emkay – printing a page a skill made: Bricks' order slip, a shopping list.
//
// The skill sends the whole page as HTML; ovos-phal-plugin-browser
// (document.py) hands it here, and this answers it. Hardware-neutral, so the
// skill works the same on other OVOS devices:
//
//   ovos.document.print   {id?, title, html}
//   -> .response          {id?, shown: "tap"}
//
// A browser only opens its print dialog after a tap, so the big button on
// the screen waits: "Tap to print …". The print dialog can also save the
// page as PDF. The page is loaded in a hidden frame as soon as it arrives –
// its pictures too – so the tap prints at once, and Emkay stays as it is.

/**
 * @param {object} o
 * @param {(key: string, vars?: object) => string} o.t
 * @param {(type: string, data: object) => void} o.send   onto the bus
 * @param {(label: string, action: () => any) => void} o.tapToDo   the big button on the screen
 */
export function createDocuments({ t, send, tapToDo }) {
  let frame = null;

  function load(html) {
    frame?.remove();
    frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0";
    frame.srcdoc = html;
    document.body.append(frame);
    return frame;
  }

  return {
    answer({ type, data = {} }) {
      if (type !== "ovos.document.print" || !data.html) return;
      const page = load(data.html);
      tapToDo(t("document.tap.print", { title: data.title || "" }), () => {
        page.contentWindow.focus();
        page.contentWindow.print();
      });
      send(`${type}.response`, { id: data.id, shown: "tap" });
    },
  };
}
