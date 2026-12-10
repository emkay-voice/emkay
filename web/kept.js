// Emkay – kept builds (#215, #216). Loaded before app.js, as a plain script.
//
// app.emkay.ai keeps a few earlier builds next to the newest one
// (tools/kept_builds.py), so a device a new build fails on has a way back:
//
//   /          the newest build
//   /b/<n>/    build n (the newest one is there too)
//   /stable/   the newest release
//   /pr/<n>/   a test build of pull request n (#290; never stayed on)
//   /boot/     choose one (web/boot/)
//
// Two things happen here, before Emkay starts:
//
//   * On the newest build: a device that chose to stay on a version
//     (/boot/, "Stay on this version") is sent there, so the home-screen
//     icon keeps opening the version it chose. ?newest, or Emkay Dev (?dev),
//     stays here.
//   * On a kept build: the big files it shares with other builds are not in
//     its folder (kept.json says where they are), so its own service worker
//     (sw.js) must answer for it before Emkay loads anything; the first
//     visit registers it and starts the page again.
//
// window.emkayHold is what app.js waits for before it starts: a page that is
// leaving never starts Emkay, so it writes nothing.
(function () {
  var PIN = "emkay.pin";
  var kept = location.pathname.match(/^(.*?\/)(b\/[^\/]+|stable|pr\/\d+)\/(?:index\.html)?$/);
  if (!kept) {
    var pin = null;
    try { pin = localStorage.getItem(PIN); } catch (e) {}
    var q = new URLSearchParams(location.search);
    if (pin && /^(b\/\d+|stable)\/$/.test(pin) && !q.has("newest") && !q.has("dev")) {
      var root = location.pathname.replace(/[^\/]*$/, "");
      window.emkayHold = new Promise(function () {});
      location.replace(root + pin + location.search + location.hash);
    }
    return;
  }
  var newest = kept[1] + "?newest";
  if (!("serviceWorker" in navigator)) {      // no service worker: only the newest build works
    window.emkayHold = new Promise(function () {});
    location.replace(newest);
    return;
  }
  var sw = new URL("sw.js", location.href).href;
  var ours = function () {
    var c = navigator.serviceWorker.controller;
    return !!c && c.scriptURL === sw;
  };
  if (ours()) return;
  // the first visit: what this page asked for so far went past the worker
  // (app.js itself may be one of the shared files), so once it is in
  // charge the page starts again, through it
  window.emkayHold = navigator.serviceWorker.register("sw.js").then(function () {
    return new Promise(function (resolve) {
      if (ours()) return resolve();
      navigator.serviceWorker.addEventListener("controllerchange", function () { if (ours()) resolve(); });
    });
  }).then(function () {
    location.reload();
    return new Promise(function () {});
  }).catch(function (e) {
    console.warn("[emkay] kept build: no service worker", e);
    location.replace(newest);
    return new Promise(function () {});
  });
})();
