"""A make-believe OpenVoiceOS device, for Emkay's device brain (#384) in CI.

What a Mark II or a Raspberry Pi with Emkay's image gives the page, with no
OVOS at all:

  http://127.0.0.1:8099/              Emkay's site (build/site), as bootable's screen server serves it
  /emkay-device.json                  what the device is and which brains it offers
  /ovos-panel/api/status, api/login   the control panel's sign-in, one code: fake-code-1234
  /ovos-panel/api/nav                 a menu with no pages, the screen told to list only what it draws
  /api/think                          which brain thinks; the house needs a phone (a link to show as a QR code)
  ws://127.0.0.1:8181/core            the bus: every message to everyone; ovos-gui's port for a GUI client's
                                      hello; "You said: …" for a question
  ws://127.0.0.1:18181/gui            ovos-gui's socket
  bus: ovos.xray.ping, ovos.xray.turns  ovos-xray in the device's ovos-core, with each question kept
  /_fake/log                          what the device was sent, for the probe

    python3 tools/probes/fake_device.py [site dir]
"""
import base64
import hashlib
import json
import socket
import struct
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SITE = Path(sys.argv[1]) if len(sys.argv) > 1 else REPO / "build/site"
CODE = "fake-code-1234"
THINK = {"now": "device"}
LOG: list[str] = []
LOCK = threading.Lock()


def log(line: str) -> None:
    with LOCK:
        LOG.append(line)


# ── a small WebSocket server (text frames only, as the bus and ovos-gui use) ──
class Peer:
    def __init__(self, conn: socket.socket):
        self.conn, self.lock = conn, threading.Lock()

    def send(self, text: str) -> None:
        data = text.encode()
        head = bytes([0x81])
        n = len(data)
        head += bytes([n]) if n < 126 else (bytes([126]) + struct.pack(">H", n) if n < 65536
                                             else bytes([127]) + struct.pack(">Q", n))
        with self.lock:
            try:
                self.conn.sendall(head + data)
            except OSError:
                pass

    def frames(self):
        buf = b""
        def need(k):
            nonlocal buf
            while len(buf) < k:
                chunk = self.conn.recv(65536)
                if not chunk:
                    raise ConnectionError
                buf += chunk
        while True:
            need(2)
            op, n = buf[0] & 0x0F, buf[1] & 0x7F
            masked, pos = buf[1] & 0x80, 2
            if n == 126:
                need(4); n = struct.unpack(">H", buf[2:4])[0]; pos = 4
            elif n == 127:
                need(10); n = struct.unpack(">Q", buf[2:10])[0]; pos = 10
            need(pos + (4 if masked else 0) + n)
            mask = buf[pos:pos + 4] if masked else b"\0\0\0\0"
            pos += 4 if masked else 0
            payload = bytes(b ^ mask[i % 4] for i, b in enumerate(buf[pos:pos + n]))
            buf = buf[pos + n:]
            if op == 8:
                return
            if op == 1:
                yield payload.decode(errors="replace")


def ws_server(port: int, on_open, on_text, on_close=lambda p: None) -> None:
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", port))
    srv.listen(16)

    def serve(conn):
        req = b""
        while b"\r\n\r\n" not in req:
            chunk = conn.recv(4096)
            if not chunk:
                return conn.close()
            req += chunk
        key = ""
        for line in req.decode(errors="replace").split("\r\n"):
            if line.lower().startswith("sec-websocket-key:"):
                key = line.split(":", 1)[1].strip()
        accept = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
        conn.sendall(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                      f"Sec-WebSocket-Accept: {accept}\r\n\r\n").encode())
        peer = Peer(conn)
        on_open(peer)
        try:
            for text in peer.frames():
                on_text(peer, text)
        except (ConnectionError, OSError):
            pass
        finally:
            on_close(peer)
            conn.close()

    def loop():
        while True:
            conn, _ = srv.accept()
            threading.Thread(target=serve, args=(conn,), daemon=True).start()
    threading.Thread(target=loop, daemon=True).start()


# ── the bus ───────────────────────────────────────────────────────────────────
bus_peers: set = set()
#: the sentences ovos-xray kept (ovos.xray.turns)
XRAY_TURNS: list = []


def bus_text(peer, text):
    try:
        msg = json.loads(text)
    except ValueError:
        return
    kind, data = msg.get("type", ""), msg.get("data") or {}
    log(f"bus {kind}")
    for p in list(bus_peers):
        p.send(text)
    # ovos-xray in the device's ovos-core: the ping, and the sentences kept
    if kind == "ovos.xray.ping":
        peer.send(json.dumps({"type": "ovos.xray.ping.response", "context": {},
                              "data": {"available": True, "depth": 2, "screen": False}}))
    if kind == "ovos.xray.turns":
        peer.send(json.dumps({"type": "ovos.xray.turns.response", "context": {}, "data": {"turns": XRAY_TURNS}}))
    if kind == "mycroft.gui.connected":
        peer.send(json.dumps({"type": "mycroft.gui.port", "data": {"port": 18181, "gui_id": data.get("gui_id")},
                              "context": {}}))
    if kind == "recognizer_loop:utterance":
        said = (data.get("utterances") or [""])[0]
        log(f"asked {said}")
        skill = {"skill_id": "ovos-skill-hello.openvoiceos"}
        # how ovos-xray saw it, kept for the x-ray screen (ovos.xray.turns)
        win = {"stage": "ovos-padatious-pipeline-plugin-high", "plugin": "ovos-padatious-pipeline-plugin",
               "tier": "high", "intent": "ovos-skill-hello.openvoiceos:hello.intent", "conf": 0.92, **skill}
        XRAY_TURNS.append({"id": f"u-{len(XRAY_TURNS) + 1}", "final": True, "t0": int(time.time() * 1000),
                           "heard": {"text": said, "alternatives": [], "normalized": [], "spoken": False,
                                     "lang": "en-us", "stt": None},
                           "pipeline": [win["stage"]], "not_tried": [], "winner": win,
                           "stages": [{"id": win["stage"], "plugin": win["plugin"], "tier": "high", "lang": "en-us",
                                       "ms": 12, "result": "match",
                                       "match": {k: win[k] for k in ("skill_id", "intent", "conf")}}],
                           "said": [f"You said: {said}"], "speaker": skill["skill_id"], "voice": None,
                           "network": [], "about_xray": False, "local_only": False})
        answer = {"type": "speak", "data": {"utterance": f"You said: {said}", "lang": "en-us"}, "context": skill}
        # who answered, as ovos-core says it (What happened?), and it is spoken,
        # as a device's audio service says around the voice
        for p in list(bus_peers):
            p.send(json.dumps({"type": "ovos.intent.matched", "context": skill,
                               "data": {**skill, "intent_name": "ovos-skill-hello.openvoiceos:hello.intent",
                                        "pipeline_id": "padatious_high"}}))
        for kind in ("speak", "recognizer_loop:audio_output_start"):
            for p in list(bus_peers):
                p.send(json.dumps(answer if kind == "speak" else {"type": kind, "data": {}, "context": {}}))

        def ended():
            for p in list(bus_peers):
                p.send(json.dumps({"type": "recognizer_loop:audio_output_end", "data": {}, "context": {}}))
        threading.Timer(3.0, ended).start()


ws_server(8181, lambda p: (bus_peers.add(p), log("bus connected")), bus_text, bus_peers.discard)
ws_server(18181, lambda p: log("gui connected"), lambda p, t: log(f"gui {json.loads(t).get('type', '')}"))


# ── the page, the device and the panel ───────────────────────────────────────
class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(SITE), **k)

    def log_message(self, *a):
        pass

    def _json(self, obj, status=200, cookie=None):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        if cookie:
            self.send_header("set-cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def _signed_in(self):
        return "fake_session=1" in (self.headers.get("cookie") or "")

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/emkay-device.json":
            return self._json({"device": "Fake device", "name": "emkay-test", "lang": "en-us",
                               "brains": ["hivemind", "homeassistant"], "panel": "/ovos-panel/",
                               "think": "http://127.0.0.1:8099"})
        if path == "/api/think":
            return self._json({"brain": THINK["now"]})
        if path == "/_fake/log":
            with LOCK:
                return self._json(list(LOG))
        if path == "/ovos-panel/api/status":
            log("panel status")
            return self._json({"auth": True, "signed_in": self._signed_in(), "has_token": True})
        if path == "/ovos-panel/api/nav":
            return self._json({"groups": [{"id": "everyday", "level": "everyday", "label": "Everyday"}],
                               "pages": [], "pinned": [], "langs": [], "strings": "x",
                               "screen": {"frame_pages": "one"}})
        if path.startswith("/ovos-panel/static/i18n/"):
            return self._json({})
        if path.startswith("/ovos-panel/"):
            return self._json({"detail": "not on the fake device"}, 404)
        return super().do_GET()

    def do_POST(self):
        path = self.path.split("?")[0]
        n = int(self.headers.get("content-length") or 0)
        body = json.loads(self.rfile.read(n) or b"{}") if n else {}
        if path == "/api/think":
            want = body.get("brain")
            log(f"think {want}")
            if want == "hivemind":   # the house's address is typed on a phone
                return self._json({"ok": False, "phone": "http://127.0.0.1:8099/phone/house"})
            THINK["now"] = want
            return self._json({"ok": True})
        if path == "/ovos-panel/api/login":
            ok = body.get("token") == CODE
            log(f"panel login {'right' if ok else 'wrong'}")
            if ok:
                return self._json({"ok": True, "auth": True}, cookie="fake_session=1; Path=/; HttpOnly")
            return self._json({"detail": "that token is not right"}, 401)
        return self._json({"detail": "not on the fake device"}, 404)


if __name__ == "__main__":
    print(f"fake device: http://127.0.0.1:8099/ serving {SITE}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", 8099), Handler).serve_forever()
