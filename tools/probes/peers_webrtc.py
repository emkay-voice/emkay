"""Emkay's WebRTC for ovos-PHAL-plugin-peers in a real browser (emkay#191).

A Chromium page runs web/peers.js - the page's half - with the worker's
half (py/emkay_mobile/peers_link.py) here in Python, standing in for Pyodide.
On the other side is a normal OVOS device: peers with aiortc, lending the
home (a pretend one). No STUN server anywhere: the browser hides its own
address behind a .local name, as Chrome does on a real phone.

Both ways are tried: the device makes the offer and the browser answers, and
the browser makes the offer and the device answers. Then the browser's side
asks the home to turn a lamp off, and the answer must come back with the
room it was asked in.

    pip install ovos-PHAL-plugin-peers[webrtc] playwright && playwright install chromium
    python tools/probes/peers_webrtc.py
"""
import functools
import http.server
import json
import queue
import sys
import threading
import time
from pathlib import Path

from ovos_bus_client.message import Message
from ovos_utils.fakebus import FakeBus
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "py"))

from emkay_mobile import peers_link  # noqa: E402
from ovos_phal_plugin_peers import offers as O  # noqa: E402
from ovos_phal_plugin_peers.exchange import Exchange  # noqa: E402
from ovos_phal_plugin_peers.webrtc import AiortcConnector  # noqa: E402

PAGE = """<!doctype html><meta charset="utf-8"><title>peers probe</title>
<script type="module">
  import { createPeers } from "./peers.js";
  const handlers = {};
  const brain = {
    call: (cmd, args) => window.toPython(JSON.stringify({ cmd, args })),
    on: (kind, fn) => { handlers[kind] = fn; },
  };
  createPeers(brain);
  window.fromPython = (payload) => handlers.peers({ kind: "peers", payload });
  window.candidates = async () => {
    const pc = new RTCPeerConnection({ iceServers: [] });
    pc.createDataChannel("x");
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise((r) => setTimeout(r, 1500));
    const lines = pc.localDescription.sdp.split("\\n").filter((l) => l.startsWith("a=candidate"));
    pc.close();
    return lines;
  };
  window.ready = true;
</script>"""


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/probe.html"):
            body = PAGE.encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def log_message(self, *a):
        pass


def answer_home(bus):
    """A pretend home on the device's bus, answering as ovos-PHAL-plugin-home does."""
    def answer(m):
        site = (m.context.get("session") or {}).get("site_id")
        bus.emit(m.response({"ok": True, "results": [{"id": "demo:lamp", "ok": True}], "site": site}))
    bus.on("ovos.home.set", answer)


def run(pi_id, tab_id):
    """pi_id < tab_id: the device offers. tab_id < pi_id: the browser offers."""
    inbox, outbox = queue.Queue(), queue.Queue()
    peers_link.post = outbox.put
    pi_bus, tab_bus = FakeBus(), FakeBus()
    answer_home(pi_bus)
    pi = Exchange(pi_bus, pi_id, "Pi by the router", offers={"ovos.home": O.clean("ovos.home")})
    tab = Exchange(tab_bus, tab_id, "Bedroom tablet", kind="browser", timeout=5)
    pi_conn = AiortcConnector(pi.add_link)
    tab_conn = peers_link.PageConnector()
    tab_conn.on_link = tab.add_link
    pi.learn(tab_id, "Bedroom tablet", "browser", [], "house")
    tab.learn(pi_id, "Pi by the router", "ovos", [O.public(O.clean("ovos.home"))], "house")

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0),
                                             functools.partial(Handler, directory=str(ROOT / "web")))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page()
            page.expose_function("toPython", lambda raw: inbox.put(json.loads(raw)))
            page.goto(f"http://127.0.0.1:{server.server_port}/probe.html")
            page.wait_for_function("window.ready === true")
            print("  the browser's own addresses:", [c.split()[4] for c in page.evaluate("window.candidates()")])

            def pump(seconds):
                end = time.time() + seconds
                while time.time() < end:
                    page.wait_for_timeout(20)
                    while not inbox.empty():
                        call = inbox.get()
                        args = dict(call["args"])
                        peers_link.PageConnector.event(tab_conn, args.pop("event"), args)
                    while not outbox.empty():
                        page.evaluate("(p) => window.fromPython(p)", outbox.get())

            # the rendezvous, by hand: the lower id offers
            if pi_id < tab_id:
                sdp = pi_conn.offer(tab_id)
                assert "typ srflx" not in sdp and "stun:" not in sdp, "the device asked a STUN server"
                answer = None
                for _ in range(400):
                    answer = tab_conn.answer(pi_id, sdp)
                    if answer:
                        break
                    pump(0.05)
                assert answer, "the browser never answered"
                pi_conn.accept(tab_id, answer)
            else:
                offer = None
                for _ in range(400):
                    offer = tab_conn.offer(pi_id)
                    if offer:
                        break
                    pump(0.05)
                assert offer, "the browser never made an offer"
                assert "typ srflx" not in offer, "the browser asked a STUN server"
                tab_conn.accept(pi_id, pi_conn.answer(tab_id, offer))
            end = time.time() + 15
            while pi_id not in tab.links and time.time() < end:
                pump(0.1)
            assert pi_id in tab.links, "the data channel never opened"
            pump(0.5)                               # the hellos
            assert tab.borrowed == {"ovos.home": pi_id}, tab.borrowed
            got = []
            tab_bus.on("ovos.home.set.response", lambda m: got.append(m.data))
            tab_bus.emit(Message("ovos.home.set", {"target": {"devices": ["demo:lamp"]}, "set": {"on": False}},
                                 {"session": {"site_id": "bedroom"}}))
            end = time.time() + 5
            while not got and time.time() < end:
                pump(0.05)
            assert got and got[0]["ok"] and got[0]["site"] == "bedroom", got
            browser.close()
    finally:
        tab.close()
        pi.close()
        pi_conn.close()
        server.shutdown()


if __name__ == "__main__":
    for pi_id, tab_id, what in (("a-pi", "b-tab", "the device offers, the browser answers"),
                                ("b-pi", "a-tab", "the browser offers, the device answers")):
        print(what)
        run(pi_id, tab_id)
        print("  ok: connected with no STUN, and the home answered for the bedroom")
