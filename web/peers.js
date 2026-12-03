// Emkay – WebRTC for ovos-PHAL-plugin-peers: borrowing from my other devices
// and the house (emkay-voice/emkay#191).
//
// Peers runs in the worker with the rest of OVOS, but a Web Worker has no
// RTCPeerConnection, so the page holds the connections and the worker
// (py/emkay_mobile/peers_link.py) tells it what to do:
//
//   worker -> page  {op: "offer",  device}             make an offer to that device
//                   {op: "answer", device, sdp}        answer that device's offer
//                   {op: "accept", device, sdp}        the device's answer to our offer
//                   {op: "send",   device, text}       one message on the channel
//                   {op: "close",  device} / {op: "close_all"}
//   page -> worker  peers_event: sdp {device, kind, sdp, offer?} | opened | received {text} | closed
//
// No STUN and no TURN, ever: `iceServers: []`. Devices meet on the LAN only,
// and nobody outside the house learns that they do. The offers and answers
// go through the group's sealed files (peers' rendezvous), so only the group
// can connect.

const ICE = { iceServers: [] };
const LABEL = "ovos-peers";
/** how long to wait for the LAN addresses before giving the offer as it is */
const GATHER_MS = 5000;

/**
 * @param {{call: Function, on: Function}} brain the local brain (brains/local.js)
 */
export function createPeers(brain) {
  const conns = new Map();   // device -> {pc, channel}

  const tell = (event, args) => brain.call("peers_event", { event, ...args })
    .catch((e) => console.warn("[emkay] peers", event, e));

  /** The offer or answer with every LAN address in it (no trickle: it goes through a file). */
  function gathered(pc) {
    if (pc.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((done) => {
      const timer = setTimeout(done, GATHER_MS);
      pc.addEventListener("icegatheringstatechange", () => {
        if (pc.iceGatheringState === "complete") { clearTimeout(timer); done(); }
      });
    });
  }

  function drop(device) {
    const c = conns.get(device);
    if (!c) return;
    conns.delete(device);
    try { c.pc.close(); } catch { /* already */ }
  }

  function fresh(device) {
    drop(device);
    const pc = new RTCPeerConnection(ICE);
    const c = { pc, channel: null };
    conns.set(device, c);
    pc.addEventListener("connectionstatechange", () => {
      if (["failed", "closed"].includes(pc.connectionState)) gone(device, pc);
    });
    return c;
  }

  function gone(device, pc) {
    const c = conns.get(device);
    if (!c || c.pc !== pc) return;     // an older connection, already replaced
    conns.delete(device);
    try { pc.close(); } catch { /* already */ }
    tell("closed", { device });
  }

  function wire(device, c, channel) {
    c.channel = channel;
    let open = false;
    const opened = () => { if (!open) { open = true; tell("opened", { device }); } };
    channel.addEventListener("open", opened);
    channel.addEventListener("message", (m) => {
      if (typeof m.data === "string") tell("received", { device, text: m.data });
    });
    channel.addEventListener("close", () => gone(device, c.pc));
    if (channel.readyState === "open") opened();
  }

  const ops = {
    async offer({ device }) {
      const c = fresh(device);
      wire(device, c, c.pc.createDataChannel(LABEL, { ordered: true }));
      await c.pc.setLocalDescription(await c.pc.createOffer());
      await gathered(c.pc);
      tell("sdp", { device, kind: "offer", sdp: c.pc.localDescription.sdp });
    },
    async answer({ device, sdp }) {
      const c = fresh(device);
      c.pc.addEventListener("datachannel", (ev) => wire(device, c, ev.channel));
      await c.pc.setRemoteDescription({ type: "offer", sdp });
      await c.pc.setLocalDescription(await c.pc.createAnswer());
      await gathered(c.pc);
      tell("sdp", { device, kind: "answer", sdp: c.pc.localDescription.sdp, offer: sdp });
    },
    async accept({ device, sdp }) {
      const c = conns.get(device);
      if (c && c.pc.signalingState === "have-local-offer") await c.pc.setRemoteDescription({ type: "answer", sdp });
    },
    send({ device, text }) {
      const c = conns.get(device);
      if (c?.channel?.readyState === "open") c.channel.send(text);
    },
    close({ device }) { drop(device); },
    close_all() { for (const device of [...conns.keys()]) drop(device); },
  };

  brain.on("peers", (d) => {
    const m = typeof d.payload === "string" ? JSON.parse(d.payload) : d.payload;
    Promise.resolve()
      .then(() => ops[m.op]?.(m))
      .catch((e) => {
        console.warn("[emkay] peers", m.op, e);
        if (m.op === "offer" || m.op === "answer") { drop(m.device); tell("closed", { device: m.device }); }
      });
  });

  return { connections: () => [...conns.keys()] };
}
