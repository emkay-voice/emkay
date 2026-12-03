"""ovos-PHAL-plugin-peers in Emkay: WebRTC through the page (emkay#191).

Peers lets this Emkay borrow from my other devices and the house what a
browser can't do itself - the home's lights from a Pi by the router. It runs
here in the worker with the rest of OVOS, but a Web Worker has no
RTCPeerConnection: the page holds the connections (web/peers.js), and this
is peers' connector, talking to it with posts ("peers") and hearing back
through worker_main.peers_event.

A browser makes an offer or an answer in its own time, so ``offer()`` and
``answer()`` return None until the page has it; peers asks again at its
next look and gets it then (its rendezvous allows for that).

No STUN, no TURN: the page makes every connection with ``iceServers: []``.
"""
from __future__ import annotations

import json

from ovos_phal_plugin_peers.link import Link

post = None          # set by worker_main.start(): post(payload JSON) to the page
_connector = None


def _send(**msg):
    if post is not None:
        post(json.dumps(msg))


class PageLink(Link):
    """One open data channel, held by the page."""

    def _send(self, text):
        _send(op="send", device=self.device, text=text)

    def _close(self):
        _send(op="close", device=self.device)


class PageConnector:
    """peers' connector (offer / answer / accept / close, and on_link)."""

    def __init__(self):
        self.on_link = None
        self.offers = {}       # device -> {"sdp": ready offer or None, "given": bool}
        self.answers = {}      # device -> {"offer": their offer, "sdp": our answer or None}
        self.links = {}

    def offer(self, device):
        o = self.offers.get(device)
        if o is None or o["given"]:            # first time, or peers wants a new one
            self.offers[device] = {"sdp": None, "given": False}
            _send(op="offer", device=device)
            return None
        if o["sdp"]:
            o["given"] = True
            return o["sdp"]
        return None                            # the page is still making it

    def answer(self, device, sdp):
        a = self.answers.get(device)
        if a is None or a["offer"] != sdp:
            self.answers[device] = {"offer": sdp, "sdp": None}
            _send(op="answer", device=device, sdp=sdp)
            return None
        return a["sdp"]

    def accept(self, device, sdp):
        _send(op="accept", device=device, sdp=sdp)

    def close(self):
        _send(op="close_all")
        for link in list(self.links.values()):
            link.on_close = None
            link.closed = True
        self.links.clear()

    # -- what the page says (worker_main.peers_event) ---------------------------

    def event(self, event: str, data: dict):
        device = str(data.get("device") or "")
        if not device:
            return
        if event == "sdp":
            if data.get("kind") == "offer" and device in self.offers:
                self.offers[device]["sdp"] = data.get("sdp")
            elif data.get("kind") == "answer" and self.answers.get(device, {}).get("offer") == data.get("offer"):
                self.answers[device]["sdp"] = data.get("sdp")
        elif event == "opened":
            old = self.links.pop(device, None)
            if old is not None:
                old.on_close = None
                old.closed = True
            link = PageLink(device)
            self.links[device] = link
            self.offers.pop(device, None)
            self.answers.pop(device, None)
            if self.on_link:
                self.on_link(link)
        elif event == "received":
            link = self.links.get(device)
            if link is not None:
                link.received(data.get("text"))
        elif event == "closed":
            link = self.links.pop(device, None)
            self.offers.pop(device, None)
            self.answers.pop(device, None)
            if link is not None:
                link.closed = True             # the page has closed it already
                if link.on_close:
                    link.on_close(link)


def attach(plugin):
    """Give the peers plugin (started by phal_extra) the page's connector."""
    global _connector
    _connector = PageConnector()
    plugin.use_connector(_connector)
    print("[emkay] peers: connects through the page (WebRTC, the LAN only)")


def event(event: str, data: dict):
    if _connector is not None:
        _connector.event(event, data)
