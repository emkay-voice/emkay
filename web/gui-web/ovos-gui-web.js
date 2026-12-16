// src/status.ts
var e = {
	"ovos.listener.wakeword": "listenStart",
	"ovos.listener.record.started": "listenStart",
	"ovos.listener.record.ended": "listenEnd",
	"ovos.stt.failed": "failed",
	"ovos.utterance.handle": "thinkStart",
	"ovos.intent.handler.start": "thinkStart",
	"ovos.intent.handler.complete": "thinkEnd",
	"ovos.intent.handler.error": "failed",
	"ovos.intent.unmatched": "thinkEnd",
	"ovos.utterance.handled": "thinkEnd",
	"ovos.utterance.speak": "thinkEnd",
	"ovos.audio.output.started": "speakStart",
	"ovos.audio.output.ended": "speakEnd",
	"ovos.audio.output.visemes": "visemes",
	"ovos.listener.sleep": "sleep",
	"ovos.listener.awoken": "awoken",
	"ovos.face.expression": "expression"
}, t = {
	"recognizer_loop:wakeword": "ovos.listener.wakeword",
	"recognizer_loop:record_begin": "ovos.listener.record.started",
	"recognizer_loop:record_end": "ovos.listener.record.ended",
	"recognizer_loop:speech.recognition.unknown": "ovos.stt.failed",
	"recognizer_loop:utterance": "ovos.utterance.handle",
	"mycroft.skill.handler.start": "ovos.intent.handler.start",
	"mycroft.skill.handler.complete": "ovos.intent.handler.complete",
	"mycroft.skill.handler.error": "ovos.intent.handler.error",
	complete_intent_failure: "ovos.intent.unmatched",
	speak: "ovos.utterance.speak",
	"recognizer_loop:audio_output_start": "ovos.audio.output.started",
	"recognizer_loop:audio_output_end": "ovos.audio.output.ended",
	"enclosure.mouth.viseme_list": "ovos.audio.output.visemes",
	"recognizer_loop:sleep": "ovos.listener.sleep",
	"mycroft.awoken": "ovos.listener.awoken",
	"visage.face.expression": "ovos.face.expression"
}, n = (n) => e[t[n] ?? n], r = 4e3, i = 1e3, a = 2e4, o = class {
	face;
	onChange;
	shown = !1;
	timer;
	constructor(e, t) {
		this.face = e, this.onChange = t;
	}
	get mode() {
		return this.face.mode;
	}
	handle(e, t) {
		let a = n(e), o = this.face.mode;
		switch (a) {
			case "expression":
				typeof t.name == "string" && this.face.express(t.name);
				break;
			case "listenStart":
				this.show("listening"), this.face.widen();
				break;
			case "listenEnd":
				o === "listening" && this.show("thinking");
				break;
			case "thinkStart":
				o !== "speaking" && this.show("thinking");
				break;
			case "thinkEnd":
				o === "thinking" && this.settle(r);
				break;
			case "failed":
				(o === "listening" || o === "thinking") && this.settle(r);
				break;
			case "speakStart":
				this.show("speaking");
				break;
			case "speakEnd":
				this.settle(i);
				break;
			case "visemes":
				this.shown && this.face.playVisemes(Array.isArray(t.visemes) ? t.visemes : null);
				break;
			case "sleep":
			case "awoken": this.face.sleeping = a === "sleep", this.onChange();
		}
	}
	show(e) {
		this.face.setMode(e), this.shown = !0, clearTimeout(this.timer), (e === "listening" || e === "thinking") && (this.timer = setTimeout(() => this.hide(), a)), this.onChange();
	}
	settle(e) {
		this.face.setMode("rest"), clearTimeout(this.timer), this.timer = setTimeout(() => this.hide(), e), this.onChange();
	}
	hide() {
		this.shown = !1, this.face.setMode("rest"), this.onChange();
	}
}, s = {
	0: {
		w: 46,
		up: 5,
		down: 30,
		round: .6,
		smile: 4
	},
	1: {
		w: 18,
		up: 20,
		down: 20,
		round: .5,
		smile: 0
	},
	2: {
		w: 22,
		up: 17,
		down: 17,
		round: .35,
		smile: 0
	},
	3: {
		w: 34,
		up: 4,
		down: 20,
		round: .7,
		smile: 3
	},
	4: {
		w: 56,
		up: 0,
		down: 0,
		round: 1,
		smile: 7
	},
	5: {
		w: 34,
		up: 11,
		down: 11,
		round: .4,
		smile: 2
	},
	6: {
		w: 16,
		up: 14,
		down: 14,
		round: .5,
		smile: 0
	}
};
function c(e, t, n, r) {
	let i = Math.abs(t) / e.w, a = Math.max(0, 1 - i * i) ** +e.round;
	return 50 + r * n * a - e.smile * i * i;
}
function l(e) {
	let t = s[e] ?? s[4], n = Array.from({ length: 9 }, (e, n) => -t.w * Math.cos(Math.PI * n / 8)), r = n.map((e) => [100 + e, c(t, e, t.up, -1)]), i = n.slice(1, -1).reverse().map((e) => [100 + e, c(t, e, t.down, 1)]);
	return [...r, ...i];
}
var u = Object.fromEntries(Object.keys(s).map((e) => [e, l(+e)])), d = (e, t, n) => e.map(([e, r], i) => [e + (t[i][0] - e) * n, r + (t[i][1] - r) * n]);
function f(e, t) {
	let n = t.length, r = (e) => t[(e + n) % n];
	e.moveTo(t[0][0], t[0][1]);
	for (let t = 0; t < n; t++) {
		let n = r(t - 1), i = r(t), a = r(t + 1), o = r(t + 2);
		e.bezierCurveTo(i[0] + (a[0] - n[0]) / 6, i[1] + (a[1] - n[1]) / 6, a[0] - (o[0] - i[0]) / 6, a[1] - (o[1] - i[1]) / 6, a[0], a[1]);
	}
	e.closePath();
}
function p(e, t) {
	if (t < 0) return null;
	for (let n of e) if (Array.isArray(n) && t < Number(n[1])) {
		let e = parseInt(String(n[0]), 10);
		return e in s ? e : 4;
	}
	return null;
}
// src/face/pack.ts
var m = "ovos-face/1", h = "ovos-face-asset", g = {
	eye: "#F5F5F5",
	eyeDim: "#6D6D6D",
	mouth: "#FFFFFF",
	accent: "#1E9BFF",
	led: "#70656A",
	matrix: "#E1F3FF",
	matrixGlow: "#ADDEFB"
}, _ = /* @__PURE__ */ new Map(), v = /* @__PURE__ */ new Map(), y = /* @__PURE__ */ new Map(), b = {
	eyes: (e, t) => void _.set(e, t),
	mouth: (e, t) => void v.set(e, t),
	backdrop: (e, t) => void y.set(e, t),
	visemes: {
		CX: 100,
		CY: 50,
		tracePath: f
	}
}, x = (e) => typeof e == "string" ? { style: e } : e, S = class extends Error {}, C = (e) => typeof e == "number" && Number.isFinite(e);
function w(e, t) {
	let n = e;
	if (!n || !Array.isArray(n.eyes) || n.eyes.length < 1 || !n.mouth) throw new S(`${t} needs eyes and a mouth`);
	for (let e of n.eyes) if (!C(e?.x) || !C(e?.y) || !C(e?.r)) throw new S(`${t}: an eye needs x, y and r`);
	if (!C(n.mouth.x) || !C(n.mouth.y) || !C(n.mouth.w)) throw new S(`${t}: the mouth needs x, y and w`);
	return n;
}
function T(e, t = "") {
	if (e?.format !== "ovos-face/1") throw new S(`format must be ${m}`);
	if (typeof e.name != "string" || !/^[a-z0-9][a-z0-9_-]*$/.test(e.name)) throw new S("name must be lower case letters, digits, - or _");
	let n = x(e.eyes), r = x(e.mouth), i = _.get(n.style), a = v.get(r.style);
	if (!i) throw new S(`no eye style ${n.style}`);
	if (!a) throw new S(`no mouth style ${r.style}`);
	let o;
	if (e.backdrop) {
		let t = y.get(e.backdrop.style);
		if (!t) throw new S(`no backdrop ${e.backdrop.style}`);
		o = {
			style: t,
			options: e.backdrop
		};
	}
	let s = w(e.layout?.full, "layout.full"), c = e.layout.compact ? w(e.layout.compact, "layout.compact") : s, l = e.badge ?? {
		shape: "circle",
		radius: 363
	};
	if (l.shape !== "circle" && l.shape !== "rounded") throw new S("badge.shape must be circle or rounded");
	return {
		manifest: e,
		eyes: {
			style: i,
			options: n
		},
		mouth: {
			style: a,
			options: r
		},
		backdrop: o,
		layout: {
			full: s,
			compact: c
		},
		box: e.box ?? {
			x: 0,
			y: 75,
			w: 480,
			h: 470
		},
		badge: {
			shape: l.shape,
			centre: l.centre ?? [240, 310],
			radius: l.radius,
			corner: l.shape === "rounded" ? l.corner ?? 0 : l.radius
		},
		palette: {
			...g,
			...e.palette
		},
		baseUrl: t
	};
}
function E(e) {
	let t = new Path2D(), { centre: n, radius: r, corner: i } = e.badge;
	return t.roundRect(n[0] - r, n[1] - r, 2 * r, 2 * r, i), t;
}
function D(e, t, n) {
	let r = n.compact ? t.layout.compact : t.layout.full;
	t.backdrop && !n.compact && t.backdrop.style.paint(e, n, t.backdrop.options, t.baseUrl), t.eyes.style.paint(e, r.eyes, n, t.eyes.options), t.mouth.style.paint(e, r.mouth, n, t.mouth.options);
}
var ee = (e, t) => !!(e.eyes.style.moves?.(t) || e.mouth.style.moves?.(t));
b.eyes("lens", {
	paint(e, t, n, r) {
		let i = r.expressive === !0;
		for (let r of t) {
			let t = r.r * (57 / 71), a = r.r * (28 / 71);
			if (e.save(), e.lineWidth = a, e.lineCap = "round", !i) e.translate(r.x, r.y), e.scale(n.eyeScale, n.eyeScale * n.eyeOpen), O(e, t, n, Math.PI, Math.PI), e.restore();
			else {
				if (e.translate(r.x + n.look[0] * r.r, r.y + n.look[1] * r.r), e.scale(n.eyeScale, n.eyeScale), n.happy < 1) {
					e.globalAlpha = 1 - n.happy;
					let r = -t - a + n.lid * (t * 1.3 + a);
					if (n.lid > .02 && (e.save(), e.beginPath(), e.rect(-t - a, r, 2 * (t + a), 2 * (t + a)), e.clip()), n.lid > .15 ? O(e, t, n, 0, 0) : n.glint === null ? O(e, t, n, Math.PI, Math.PI) : O(e, t, n, n.glint, Math.PI / 2), n.lid > .02) {
						e.restore();
						let i = t + a / 2, o = Math.sqrt(Math.max(0, i * i - r * r)) - a / 2;
						o > 0 && (e.strokeStyle = n.palette.eye, e.beginPath(), e.moveTo(-o, r), e.lineTo(o, r), e.stroke());
					}
				}
				n.happy > 0 && (e.globalAlpha = n.happy, e.strokeStyle = n.palette.eye, e.beginPath(), e.arc(0, t * .35, t, Math.PI * 1.08, Math.PI * 1.92), e.stroke()), e.restore();
			}
		}
	},
	moves: () => !1
});
function O(e, t, n, r, i) {
	e.strokeStyle = n.palette.eyeDim, e.beginPath(), e.arc(0, 0, t, 0, Math.PI * 2), e.stroke(), i && (e.strokeStyle = n.palette.eye, e.beginPath(), e.arc(0, 0, t, r, r + i), e.stroke());
}
function te(e, t, n) {
	e.fillStyle = n;
	for (let n = 0; n < 7; n++) {
		let r = n % 3 == 0 ? .6 : n % 2 == 0 ? .3 : 0, i = 24 * (1 + .6 * -Math.cos((t + r) / .9 * 2 * Math.PI));
		e.beginPath(), e.roundRect(64 + n * 12 - 3, 50 - i / 2, 6, i, 3), e.fill();
	}
}
b.mouth("outline", {
	paint(e, t, n, r) {
		let i = t.w / 200;
		if (e.save(), e.translate(t.x - 100 * i, t.y - 50 * i), e.scale(i, i), n.mode === "listening") te(e, n.elapsed, n.palette.accent);
		else {
			let t = Number(r.lift ?? 0) + (n.mode === "speaking" ? 0 : 12 * n.happy), i = t ? n.lips.map(([e, n]) => [e, n - t * ((e - 100) / 56) ** 2]) : n.lips;
			e.lineWidth = Number(r.stroke ?? 24 / (178 / 112)), e.lineCap = "round", e.lineJoin = "round", e.strokeStyle = n.palette.mouth, e.beginPath(), f(e, i), e.stroke();
		}
		e.restore();
	},
	moves: (e) => e === "listening"
});
var ne = /* @__PURE__ */ new Map();
b.backdrop("image", { paint(e, t, n, r) {
	let i = new URL(String(n.image), r || location.href).href, a = ne.get(i);
	a || (a = new Image(), a.onload = () => document.dispatchEvent(new Event(h)), a.src = i, ne.set(i, a)), a.complete && a.naturalWidth && e.drawImage(a, Number(n.x ?? 0), Number(n.y ?? 0), Number(n.w ?? 480), Number(n.h ?? 800));
} });
// src/face/face.ts
var re = 45, k = 120, ie = 40, ae = 160, oe = 3e3, se = 150, ce = 600, le = .08, ue = .62, de = 1.18, fe = 1e3, pe = 1800, me = 2500, he = 1.4, ge = [-.22, -.32], _e = .85, ve = "rgba(20, 27, 36, 0.92)", A = (e, t) => 1 - Math.exp(-e / t), ye = class {
	now;
	mode = "rest";
	sleeping = !1;
	blinkUntil = 0;
	wideUntil = 0;
	happyUntil = 0;
	thinkingSince = 0;
	visemes = null;
	anchor = 0;
	changed = () => {};
	constructor(e = () => performance.now()) {
		this.now = e;
	}
	setMode(e) {
		e === "thinking" && this.mode !== "thinking" && (this.thinkingSince = this.now()), this.mode = e, e !== "speaking" && (this.visemes = null), this.changed();
	}
	playVisemes(e) {
		this.visemes = e, this.anchor = this.now(), this.changed();
	}
	blink(e = se) {
		this.blinkUntil = this.now() + e, this.changed();
	}
	widen(e = ce) {
		this.wideUntil = this.now() + e, this.changed();
	}
	express(e) {
		if (e === "blink") this.blink();
		else if (e === "surprised") this.widen(fe);
		else if (e === "sleepy") this.sleeping = !0, this.changed();
		else if (e === "happy") this.happyUntil = this.now() + pe, this.changed();
		else return !1;
		return !0;
	}
	targetCode() {
		return this.mode !== "speaking" || !this.visemes ? 4 : p(this.visemes, (this.now() - this.anchor) / 1e3) ?? 4;
	}
	get targetEyeOpen() {
		return this.now() < this.blinkUntil || this.sleeping ? le : this.mode === "thinking" ? ue : 1;
	}
	get targetLid() {
		return this.now() < this.blinkUntil ? 1 : this.sleeping ? _e : 0;
	}
	get waiting() {
		return this.mode === "thinking" && this.now() - this.thinkingSince >= me;
	}
	get targetLook() {
		return this.mode === "thinking" && !this.waiting ? ge : [0, 0];
	}
	get targetHappy() {
		return +(this.now() < this.happyUntil);
	}
	get targetEyeScale() {
		return this.now() < this.wideUntil ? de : 1;
	}
}, be = class {
	canvas;
	controller;
	face;
	lips = u[4];
	eyeOpen = 1;
	eyeScale = 1;
	lid = 0;
	look = [0, 0];
	happy = 0;
	last = 0;
	start = performance.now();
	nextBlink = 0;
	raf = 0;
	compact = !1;
	ctx;
	motion = matchMedia("(prefers-reduced-motion: reduce)");
	constructor(e, t, n) {
		this.canvas = e, this.controller = t, this.face = n, this.ctx = e.getContext("2d"), t.changed = () => this.sync(), this.scheduleBlink(performance.now()), new ResizeObserver(() => this.resize()).observe(e), document.addEventListener("visibilitychange", () => this.sync()), document.addEventListener(h, () => this.draw()), this.motion.addEventListener("change", () => this.sync()), this.resize();
	}
	get still() {
		return this.motion.matches;
	}
	sync() {
		let e = !document.hidden && (!this.still || this.controller.mode === "speaking");
		e && !this.raf ? (clearTimeout(this.wake), this.last = performance.now(), this.raf = requestAnimationFrame((e) => this.tick(e))) : !e && this.raf ? (cancelAnimationFrame(this.raf), this.raf = 0, this.draw()) : e || this.draw();
	}
	scheduleBlink(e) {
		this.nextBlink = e + oe + Math.random() * 4e3;
	}
	tick(e) {
		this.raf = 0;
		let t = e - this.last;
		this.last = e;
		let n = this.controller;
		if (!this.still) {
			e >= this.nextBlink && (n.blink(), this.scheduleBlink(e)), this.lips = d(this.lips, u[n.targetCode()], A(t, re)), this.eyeOpen += (n.targetEyeOpen - this.eyeOpen) * A(t, k), this.eyeScale += (n.targetEyeScale - this.eyeScale) * A(t, k);
			let r = A(t, k);
			this.lid += (n.targetLid - this.lid) * A(t, ie);
			let [i, a] = n.targetLook;
			this.look = [this.look[0] + (i - this.look[0]) * r, this.look[1] + (a - this.look[1]) * r], this.happy += (n.targetHappy - this.happy) * A(t, ae);
		}
		this.draw(), this.settled() ? this.sleepUntilBlink(e) : this.sync();
	}
	wake;
	settled() {
		let e = this.controller;
		if (e.mode === "speaking" || ee(this.face, e.mode) || e.mode === "thinking") return !1;
		let [t, n] = e.targetLook, r = u[e.targetCode()], i = (e, t) => Math.abs(e - t) < .002;
		return i(this.eyeOpen, e.targetEyeOpen) && i(this.eyeScale, e.targetEyeScale) && i(this.lid, e.targetLid) && i(this.happy, e.targetHappy) && i(this.look[0], t) && i(this.look[1], n) && this.lips.every(([e, t], n) => Math.abs(e - r[n][0]) < .05 && Math.abs(t - r[n][1]) < .05);
	}
	sleepUntilBlink(e) {
		clearTimeout(this.wake), this.wake = setTimeout(() => this.sync(), Math.max(16, this.nextBlink - e));
	}
	frame() {
		let e = this.controller, t = e.targetCode(), n = {
			mode: e.mode,
			viseme: t,
			compact: this.compact,
			palette: this.face.palette
		}, r = (performance.now() - this.start) / 1e3;
		if (this.still) return {
			...n,
			eyeOpen: e.targetEyeOpen,
			eyeScale: 1,
			lips: u[t],
			elapsed: 0,
			lid: e.sleeping ? _e : 0,
			look: e.targetLook,
			glint: null,
			happy: e.targetHappy
		};
		let i = e.waiting ? -Math.PI / 2 + r / he % 1 * Math.PI * 2 : null;
		return {
			...n,
			eyeOpen: this.eyeOpen,
			eyeScale: this.eyeScale,
			lips: this.lips,
			elapsed: r,
			lid: this.lid,
			look: this.look,
			glint: i,
			happy: this.happy
		};
	}
	resize() {
		let e = devicePixelRatio || 1, { width: t, height: n } = this.canvas.getBoundingClientRect();
		this.canvas.width = Math.max(1, Math.round(t * e)), this.canvas.height = Math.max(1, Math.round(n * e)), this.draw();
	}
	draw() {
		let { ctx: e, canvas: t } = this;
		if (e.setTransform(1, 0, 0, 1, 0, 0), e.clearRect(0, 0, t.width, t.height), this.compact) {
			let { centre: n, radius: r } = this.face.badge, i = Math.min(t.width, t.height) / (2 * r);
			e.setTransform(i, 0, 0, i, t.width / 2 - n[0] * i, t.height / 2 - n[1] * i), e.fillStyle = ve, e.fill(E(this.face));
		} else {
			let n = this.face.box, r = Math.min(t.width / n.w, t.height / n.h);
			e.setTransform(r, 0, 0, r, t.width / 2 - (n.x + n.w / 2) * r, t.height / 2 - (n.y + n.h / 2) * r);
		}
		D(e, this.face, this.frame());
	}
}, j = {
	visage: { manifest: {
		format: "ovos-face/1",
		name: "visage",
		title: "Visage",
		author: "Oscillate Labs (ovos-gui-visage)",
		license: "Apache-2.0",
		eyes: "lens",
		mouth: "outline",
		layout: { full: {
			eyes: [{
				x: 110,
				y: 190,
				r: 71
			}, {
				x: 370,
				y: 190,
				r: 71
			}],
			mouth: {
				x: 240,
				y: 480,
				w: 318
			}
		} },
		box: {
			x: 0,
			y: 75,
			w: 480,
			h: 470
		},
		badge: {
			shape: "circle",
			centre: [240, 310],
			radius: 363
		}
	} },
	emkay: { manifest: {
		format: "ovos-face/1",
		name: "emkay",
		title: "Emkay",
		author: "Andreas Lorensen (emkay.ai)",
		license: "Apache-2.0",
		eyes: {
			style: "lens",
			expressive: !0
		},
		mouth: {
			style: "outline",
			stroke: 21,
			lift: 13
		},
		layout: { full: {
			eyes: [{
				x: 127.5,
				y: 252.5,
				r: 87.193
			}, {
				x: 352.5,
				y: 252.5,
				r: 87.193
			}],
			mouth: {
				x: 240,
				y: 461.25,
				w: 312.5
			}
		} },
		box: {
			x: 0,
			y: 130,
			w: 480,
			h: 470
		},
		badge: {
			shape: "rounded",
			centre: [240, 310],
			radius: 320,
			corner: 120
		}
	} },
	mark1: { load: () => import("./mark1-DXF_fFfh.js") }
}, xe = Object.keys(j);
function M(e) {
	let t = j[e];
	return t && "manifest" in t ? T(t.manifest) : null;
}
var Se = /* @__PURE__ */ new Set();
function Ce(e, t) {
	let n = e.default;
	if (!n || typeof n.register != "function" || !n.manifest) throw new S(`${t} is not a face pack`);
	return Se.has(t) || (n.register(b), Se.add(t)), T(n.manifest, t);
}
async function we(e, t = {}) {
	let n = j[e];
	if (n) return "manifest" in n ? T(n.manifest) : Ce(await n.load(), `bundled:${e}`);
	let r;
	try {
		r = new URL(e, t.base ?? location.href);
	} catch {
		throw new S(`no face called ${e}`);
	}
	if (!/^https?:$/.test(r.protocol)) throw new S("a face pack must come over http(s)");
	if (/\.json$/.test(r.pathname)) {
		let e = await fetch(r);
		if (!e.ok) throw new S(`${r} answered ${e.status}`);
		return T(await e.json(), r.href);
	}
	if (/\.m?js$/.test(r.pathname)) {
		if (![location.origin, ...t.trustedOrigins ?? []].includes(r.origin)) throw new S(`code packs from ${r.origin} are not trusted here`);
		return Ce(await import(
			/* @vite-ignore */
			r.href
), r.href);
	}
	throw new S(`no face called ${e}`);
}
// src/skills.ts
var N = (e) => e == null ? "" : String(e), P = (e) => e == null || e === "" || e === "None", F = "–";
function I(e) {
	if (P(e)) return null;
	if (typeof e == "number") return Number.isFinite(e) ? e : null;
	let t = String(e).trim(), n = Number(/^-?\d+,\d+$/.test(t) ? t.replace(",", ".") : t);
	return Number.isFinite(n) ? n : null;
}
var L = (e) => I(e) === null ? F : `${Math.round(I(e))}°`, R = (e) => I(e) === null ? F : `${Math.round(I(e))}%`, Te = [
	"☀️",
	"🌙",
	"🌤️",
	"🌤️",
	"☁️",
	"☁️",
	"⛅",
	"⛅",
	"🌦️",
	"🌦️",
	"🌧️",
	"🌧️",
	"⛈️",
	"⛈️",
	"🌨️",
	"❄️",
	"🌫️",
	"🌫️"
], Ee = (e) => {
	let t = I(e);
	return t !== null && t >= 0 && t < Te.length ? Te[Math.trunc(t)] : "☁️";
}, De = (e) => H("span", {
	class: "icon",
	"aria-hidden": "true"
}, Ee(e)), z = (e, t) => H("li", {}, H("strong", {}, e), H("span", {}, t)), B = (e) => !P(e.weatherLocation) && H("p", { class: "muted" }, N(e.weatherLocation));
function Oe(e) {
	let t = N(e.time_string).trim(), n = N(e.ampm_string).trim(), r = !n && /^(.*?)\s*([AaPp][Mm])$/.exec(t);
	return r ? {
		time: r[1],
		ampm: r[2].toUpperCase()
	} : {
		time: t,
		ampm: n
	};
}
function ke(e) {
	return (t) => {
		let n = e ? [
			z(L(t.lowTemperature), "low"),
			z(R(t.chanceOfPrecipitation), "rain"),
			z(R(t.humidity), "humidity")
		] : [
			z(L(t.highTemperature), "high"),
			z(L(t.lowTemperature), "low"),
			z(R(t.chanceOfPrecipitation), "rain")
		], r = I(t.windSpeed);
		return q("weather skill", H("h1", {}, N(e ? t.weatherDate : t.currentTimezone)), B(t), H("div", { class: "now" }, De(t.weatherCode), H("span", { class: "big" }, L(e ? t.highTemperature : t.currentTemperature))), H("ul", { class: "chips" }, ...n), r !== null && H("p", { class: "muted" }, [!e && !P(t.humidity) ? `humidity ${R(t.humidity)}` : "", `wind ${Math.round(r)}`].filter(Boolean).join(" · ")));
	};
}
function Ae(e) {
	return (t) => {
		let n = e ? t.hourlyForecast : t.forecast, r = n && typeof n == "object" ? n[e ? "hours" : "all"] : void 0, i = (Array.isArray(r) ? r : []).filter((e) => !!e && typeof e == "object");
		return q("weather skill", e && !P(t.currentTimezone) && H("h1", {}, N(t.currentTimezone)), B(t), H("ul", { class: "forecast" }, ...i.map((t) => H("li", {}, H("span", { class: "label" }, N(e ? t.time : t.date)), De(t.weatherCondition), H("strong", {}, L(e ? t.temperature : t.highTemperature)), H("span", { class: "muted" }, e ? R(t.precipitation) : L(t.lowTemperature))))));
	};
}
function je(e) {
	let t = /^(?:(\d+)\s+days?,\s*)?(\d+(?::\d+){0,2})$/.exec(N(e).trim());
	if (!t) return null;
	let n = [
		0,
		0,
		0,
		...t[2].split(":").map(Number)
	].slice(-3);
	return Number(t[1] ?? 0) * 86400 + n[0] * 3600 + n[1] * 60 + n[2];
}
var Me = (e, t) => () => e.send(t);
function Ne(e) {
	return e.addEventListener("error", () => e.replaceWith(H("div", { class: "cover" }, "♪")), { once: !0 }), e;
}
var Pe = (e, t) => {
	let n = {
		send: t.send,
		fault: () => {}
	}, r = W(e.image, n), i = N(e.status).toLowerCase() === "playing", a = (e, n, r, i = !1) => H("button", {
		class: i ? "round" : "flat",
		"aria-label": e,
		onclick: Me(t, r)
	}, n);
	return q("player", r ? Ne(H("img", {
		src: r,
		alt: ""
	})) : H("div", { class: "cover" }, "♪"), H("h1", {}, N(e.title) || "Playing"), !P(e.artist) && H("p", {}, N(e.artist)), H("div", { class: "transport" }, e.canPrev === !0 && a("Previous", "⏮", "previous"), a(i ? "Pause" : "Play", i ? "❚❚" : "▶", i ? "pause" : "resume", !0), e.canNext === !0 && a("Next", "⏭", "next")));
};
function Fe(e, t) {
	V[e] = t;
}
var V = {
	"ovos-skill-date-time.openvoiceos/time": (e) => {
		let { time: t, ampm: n } = Oe(e);
		return q("clock", H("time", { class: "big" }, t), n && H("p", { class: "ampm" }, n), H("p", {}, N(e.date_string)));
	},
	"ovos-skill-date-time.openvoiceos/date": (e) => q("clock", H("p", { class: "weekday" }, N(e.weekday_string).replace(/^./, (e) => e.toUpperCase())), H("span", { class: "big" }, N(e.daymonth_string ?? e.date_string)), H("p", { class: "muted" }, N(e.year_string)), !P(e.location_string) && H("p", { class: "muted" }, N(e.location_string))),
	"ovos-skill-weather.openvoiceos/CurrentWeather": ke(!1),
	"ovos-skill-weather.openvoiceos/SingleDay": ke(!0),
	"ovos-skill-weather.openvoiceos/DailyForecast": Ae(!1),
	"ovos-skill-weather.openvoiceos/HourlyForecast": Ae(!0),
	"ovos-skill-weather.openvoiceos/SunriseSunset": (e) => q("weather skill", H("h1", {}, N(e.currentTimezone)), B(e), H("ul", { class: "chips" }, z(P(e.sunrise) ? F : N(e.sunrise), "sunrise 🌅"), z(P(e.sunset) ? F : N(e.sunset), "sunset 🌇"))),
	"ovos-skill-alerts.openvoiceos/Timer": (e) => {
		let t = e.activeTimers, n = (Array.isArray(t?.timers) ? t.timers : []).filter((e) => e && typeof e == "object"), r = Date.now();
		return q("timer", ...n.map((e) => {
			let t = H("time", { class: n.length > 1 ? "mid" : "big" }), i = je(e.timeDelta);
			return H("div", { class: `alert${e.expired === !0 ? " done" : ""}` }, H("h1", {}, N(e.timerName) || "Timer"), J(t, () => {
				if (e.expired === !0 || i === null) return void (t.textContent = N(e.timeDelta) || "Time's up");
				let n = Math.max(0, i - Math.floor((Date.now() - r) / 1e3)), a = Math.floor(n / 3600), o = Math.floor(n % 3600 / 60), s = n % 60;
				t.textContent = `${a ? `${a}:${String(o).padStart(2, "0")}` : o}:${String(s).padStart(2, "0")}`;
			}));
		}));
	},
	"ovos-skill-alerts.openvoiceos/AlarmsOverviewCard": (e) => {
		let t = (Array.isArray(e.activeAlarms) ? e.activeAlarms : []).filter((e) => e && typeof e == "object");
		return q("list alarms", H("h1", {}, "Alarms"), H("ul", {}, ...t.map((e) => H("li", { class: e.alarmExpired === !0 ? "done" : "" }, H("div", {}, H("strong", {}, `${N(e.alarmTime)} ${N(e.alarmAmPm)}`.trim()), H("span", {}, [N(e.alarmName) || "Alarm", N(e.alarmRepeatStr)].filter(Boolean).join(" · ")))))));
	},
	"ovos-skill-alerts.openvoiceos/ListView": (e) => {
		let t = Array.isArray(e.items) ? e.items : [];
		return q("list", !P(e.header) && H("h1", {}, N(e.header)), H("ul", {}, ...t.map((e) => e && typeof e == "object" ? H("li", {}, H("div", {}, H("strong", {}, N(e.main)), !P(e.secondary) && H("span", {}, N(e.secondary)))) : H("li", {}, H("div", {}, H("strong", {}, N(e)))))));
	},
	"ovos.common_play/PlayerLoader": Pe,
	"ovos.common_play/OVOSSyncPlayer": Pe,
	"ovos.common_play/busy": () => q("loading", H("div", {
		class: "spinner",
		"aria-hidden": "true"
	}), H("p", {}, "Looking for something to play…"))
};
// src/templates.ts
function H(e, t = {}, ...n) {
	let r = document.createElement(e);
	for (let [e, n] of Object.entries(t)) typeof n == "function" ? r.addEventListener(e.slice(2).toLowerCase(), n) : n === !0 ? r.setAttribute(e, "") : n !== !1 && r.setAttribute(e, n);
	for (let e of n) e && r.append(e);
	return r;
}
var U = (e, t, n, r = !1) => {
	let i = e[t];
	if (i == null) r && n.fault(`${t} is missing`);
	else {
		if (typeof i == "string") return i;
		if (typeof i == "number" || typeof i == "boolean") return n.fault(`${t} should be a string`), String(i);
		n.fault(`${t} should be a string`);
	}
};
function W(e, t, n = "image") {
	if (e != null && e !== "") {
		if (typeof e == "string" && (/^https?:\/\//.test(e) || e.startsWith("data:image/"))) return e;
		t.fault(`${n} must be an http(s) URL or a data:image/ URI`);
	}
}
var G = (e, t, n) => {
	let r = e[t];
	return r == null ? [] : Array.isArray(r) ? r.filter((e) => typeof e == "object" && !!e) : (n.fault(`${t} should be a list`), []);
}, K = (e, t) => {
	let n = U(e, "title", t);
	return n ? H("h1", {}, n) : null;
}, q = (e, ...t) => H("section", { class: `page ${e}` }, ...t), Ie = (e) => e.toLocaleTimeString([], {
	hour: "2-digit",
	minute: "2-digit"
});
function J(e, t) {
	t();
	let n = setInterval(() => e.isConnected ? t() : clearInterval(n), 1e3);
	return e;
}
function Y(e) {
	let t = Math.max(0, Math.round(e));
	return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}
var X = {
	SYSTEM_loading: (e, t) => q("loading", H("div", {
		class: "spinner",
		"aria-hidden": "true"
	}), H("p", {}, U(e, "label", t) ?? "Loading…")),
	SYSTEM_status: (e, t) => {
		let n = e.success !== !1 && e.status !== !1;
		return q("status", H("div", {
			class: `mark ${n ? "ok" : "bad"}`,
			"aria-hidden": "true"
		}, n ? "✓" : "✕"), H("p", {}, U(e, "label", t) ?? ""));
	},
	SYSTEM_error: (e, t) => q("error", H("div", {
		class: "mark bad",
		"aria-hidden": "true"
	}, "!"), H("h1", {}, U(e, "label", t, !0) ?? "Something went wrong"), U(e, "detail", t) && H("p", {}, U(e, "detail", t))),
	SYSTEM_text: (e, t) => q("text", K(e, t), H("p", { class: "body" }, U(e, "text", t, !0) ?? "")),
	SYSTEM_image: (e, t) => {
		let n = W(e.image, t);
		!n && e.image === void 0 && t.fault("image is missing");
		let r = U(e, "fill", t) ?? "PreserveAspectFit", i = /Crop/.test(r) ? "cover" : r === "Stretch" ? "fill" : "contain", a = U(e, "background_color", t);
		return q("image", K(e, t), n ? H("img", {
			src: n,
			alt: U(e, "caption", t) ?? "",
			style: `object-fit:${i}${a ? `;background:${a}` : ""}`
		}) : H("p", { class: "muted" }, "Image unavailable"), U(e, "caption", t) && H("p", { class: "caption" }, U(e, "caption", t)));
	},
	SYSTEM_list: (e, t) => q("list", K(e, t), H("ul", {}, ...G(e, "items", t).map((e) => {
		let n = W(e.image, t), r = U(e, "title", t, !0), i = U(e, "subtitle", t);
		return H("li", {}, n && H("img", {
			src: n,
			alt: ""
		}), H("div", {}, H("strong", {}, r ?? i ?? ""), r && i && H("span", {}, i)));
	}))),
	SYSTEM_grid: (e, t) => q("grid", K(e, t), H("div", { class: "tiles" }, ...G(e, "items", t).map((e) => {
		let n = W(e.image, t);
		return n || t.fault("a grid item has no usable image"), H("figure", {}, n ? H("img", {
			src: n,
			alt: ""
		}) : H("div", { class: "plain" }), U(e, "title", t) && H("figcaption", {}, U(e, "title", t)));
	}))),
	SYSTEM_table: (e, t) => {
		let n = Array.isArray(e.columns) ? e.columns.map(String) : (t.fault("columns is missing"), []), r = Array.isArray(e.rows) ? e.rows : (t.fault("rows is missing"), []), i = (e) => n.length ? Array.from({ length: n.length }, (t, n) => e[n] ?? "") : e;
		return q("table", K(e, t), H("div", { class: "scroll" }, H("table", {}, n.length ? H("thead", {}, H("tr", {}, ...n.map((e) => H("th", { scope: "col" }, e)))) : null, H("tbody", {}, ...r.length ? r.map((e) => H("tr", {}, ...i(Array.isArray(e) ? e : [e]).map((e) => H("td", {}, String(e))))) : [H("tr", {}, H("td", {}, "No rows"))]))));
	},
	SYSTEM_html: (e, t) => q("frame", H("iframe", {
		sandbox: "allow-scripts",
		srcdoc: U(e, "html", t, !0) ?? "",
		title: "Skill page"
	})),
	SYSTEM_url: (e, t) => {
		let n = U(e, "url", t, !0) ?? "";
		return q("frame", /^https?:\/\//.test(n) ? H("iframe", {
			sandbox: "allow-scripts allow-same-origin",
			src: n,
			title: "Web page"
		}) : H("p", { class: "muted" }, "Page unavailable"));
	},
	SYSTEM_clock: () => {
		let e = H("time", { class: "big" });
		return q("clock", J(e, () => e.textContent = Ie(/* @__PURE__ */ new Date())));
	},
	SYSTEM_timer: (e, t) => {
		let n = typeof e.end_time == "number" ? e.end_time : (t.fault("end_time is missing"), NaN), r = e.count_up === !0, i = H("time", { class: "big" });
		return q("timer", U(e, "label", t) && H("h1", {}, U(e, "label", t)), J(i, () => {
			if (Number.isNaN(n)) return void (i.textContent = "--:--");
			let e = n - Date.now() / 1e3;
			i.textContent = r ? Y(Math.max(0, -e)) : e > 0 ? Y(e) : `Time's up +${Y(-e)}`;
		}));
	},
	SYSTEM_weather: (e, t) => {
		let n = e.current_temp;
		n === void 0 && t.fault("current_temp is missing");
		let r = W(e.icon, t, "icon"), i = G(e, "forecast", t).slice(0, 3);
		return q("weather", U(e, "location", t) && H("h1", {}, U(e, "location", t)), H("div", { class: "now" }, r && H("img", {
			src: r,
			alt: ""
		}), H("span", { class: "big" }, n === void 0 ? "" : `${n}°`)), H("p", {}, U(e, "condition", t, !0) ?? ""), (e.min_temp !== void 0 || e.max_temp !== void 0) && H("p", { class: "muted" }, `${e.min_temp ?? "–"}° / ${e.max_temp ?? "–"}°`), i.length > 0 && H("ul", { class: "forecast" }, ...i.map((e) => H("li", {}, H("strong", {}, typeof e.time == "number" ? (/* @__PURE__ */ new Date(e.time * 1e3)).toLocaleDateString([], { weekday: "short" }) : ""), `${e.min_temp ?? ""}°–${e.max_temp ?? ""}°`))));
	},
	SYSTEM_audio_player: (e, t) => {
		let n = W(e.image, t), r = e.playing === !0, i = [U(e, "artist", t), U(e, "album", t)].filter(Boolean).join(" · "), a = H("button", {
			class: "round",
			"aria-label": r ? "Pause" : "Play",
			onclick: () => t.send(r ? "ovos.common_play.pause" : "ovos.common_play.resume")
		}, r ? "❚❚" : "▶");
		return q("player", n ? H("img", {
			src: n,
			alt: ""
		}) : H("div", { class: "cover" }), H("h1", {}, U(e, "title", t, !0) ?? ""), i && H("p", {}, i), a);
	},
	SYSTEM_video_player: (e, t) => q("player", H("div", { class: "cover" }, "▶"), H("h1", {}, U(e, "title", t) ?? String(e.uri ?? "").split("/").pop() ?? ""), H("p", { class: "muted" }, "Video is not shown on this display.")),
	SYSTEM_media_player: (e, t) => X.SYSTEM_audio_player({
		title: e.media_title,
		artist: e.media_artist,
		album: e.media_album,
		image: e.media_image,
		playing: e.media_playback_state === "playing" || e.media_playback_state === 1
	}, t),
	SYSTEM_map: (e, t) => {
		let n = Number(e.latitude), r = Number(e.longitude), i = Math.abs(n) <= 90 && Math.abs(r) <= 180;
		return i || t.fault("latitude or longitude out of range"), q("map", H("div", {
			class: "mark",
			"aria-hidden": "true"
		}, "⌖"), H("h1", {}, U(e, "label", t) ?? ""), H("p", { class: "muted" }, i ? `${n.toFixed(4)}, ${r.toFixed(4)}` : "Location unavailable"));
	},
	SYSTEM_confirm: (e, t) => q("confirm", H("h1", {}, U(e, "question", t, !0) ?? ""), H("div", { class: "answers" }, H("button", { onclick: () => t.send("confirm", { answer: !0 }) }, U(e, "yes_label", t) ?? "Yes"), H("button", { onclick: () => t.send("confirm", { answer: !1 }) }, U(e, "no_label", t) ?? "No"))),
	SYSTEM_select: (e, t) => q("select", H("h1", {}, U(e, "prompt", t, !0) ?? ""), H("div", { class: "answers column" }, ...G(e, "items", t).filter((e) => {
		let n = typeof e.label == "string" && (typeof e.value == "string" || typeof e.value == "number");
		return n || t.fault("a select item needs a label and a string or number value"), n;
	}).map((e) => {
		let n = W(e.image, t);
		return H("button", { onclick: () => t.send("select", { value: e.value }) }, n && H("img", {
			src: n,
			alt: ""
		}), String(e.label));
	}))),
	SYSTEM_input: (e, t) => {
		let n = H("input", {
			type: e.secret === !0 ? "password" : "text",
			id: "answer",
			placeholder: U(e, "placeholder", t) ?? "",
			autocomplete: "off"
		});
		return q("input", H("form", { onsubmit: (e) => (e.preventDefault(), t.send("input", { text: n.value })) }, H("label", { for: "answer" }, U(e, "prompt", t, !0) ?? ""), n, H("button", { type: "submit" }, "Send")));
	}
}, Le = /* @__PURE__ */ new Set(["SYSTEM_face"]);
X.SYSTEM_animated_image = X.SYSTEM_image;
function Re(e, t, n, r = "") {
	let i = V[`${r}/${e}`];
	if (i) return i(t, n);
	let a = X[e];
	return a ? a(t, n) : e.startsWith("SYSTEM_") ? null : ze(t);
}
function ze(e) {
	let t = {
		send: () => {},
		fault: () => {}
	}, n = (t) => typeof e[t] == "string" && e[t].trim() ? e[t] : void 0;
	if (typeof e.image == "string" && W(e.image, t)) return X.SYSTEM_image(e, t);
	let r = n("title") ?? n("header") ?? n("heading"), i = n("text") ?? n("body") ?? n("description") ?? n("caption") ?? n("label");
	return !r && !i ? null : q("text", r && H("h1", {}, r), i && H("p", { class: "body" }, i));
}
var Be = 3e3, Ve = 8e3, He = 2.6, Ue = class {
	mode;
	changed;
	now;
	el = H("section", {
		class: "page speech",
		"aria-live": "polite"
	});
	queue = [];
	current = null;
	lines = 0;
	lastEnded = -1e400;
	timer;
	linger;
	startedAt = 0;
	duration = 0;
	open = !1;
	constructor(e, t, n = () => performance.now()) {
		this.mode = e, this.changed = t, this.now = n;
	}
	said(e) {
		let t = e.trim();
		t && this.mode !== "off" && this.queue.push(t);
	}
	started() {
		let e = this.queue.shift();
		if (e === void 0) return;
		let t = this.now() - this.lastEnded < Be;
		if (!this.open && !(this.mode === "always" || e.length >= 90 || t)) return;
		clearTimeout(this.linger), this.open || (this.open = !0, this.el.replaceChildren(), this.lines = 0, this.changed()), this.finishCurrent();
		let n = H("p", { class: "line now" });
		this.el.append(n), this.lines++, this.current = {
			text: e,
			words: e.split(/\s+/),
			el: n,
			shown: 0
		}, this.startedAt = this.now(), this.duration = this.current.words.length / He * 1e3, clearInterval(this.timer), this.timer = setInterval(() => this.tick(), 80), this.tick();
	}
	timing(e) {
		if (!this.current || !Array.isArray(e) || !e.length) return;
		let t = e[e.length - 1], n = Array.isArray(t) ? Number(t[1]) : NaN;
		Number.isFinite(n) && n > 0 && (this.duration = n * 1e3);
	}
	ended() {
		this.finishCurrent(), this.lastEnded = this.now(), this.open && (clearTimeout(this.linger), this.linger = setTimeout(() => this.close(), Ve));
	}
	close() {
		clearInterval(this.timer), clearTimeout(this.linger), this.current = null, this.queue = [], this.open && (this.open = !1, this.changed());
	}
	tick() {
		let e = this.current;
		if (!e) return;
		let t = this.duration > 0 ? Math.min(1, (this.now() - this.startedAt) / this.duration) : 1, n = Math.max(1, Math.ceil(t * e.words.length));
		n !== e.shown && (e.shown = n, e.el.textContent = e.words.slice(0, n).join(" "), this.el.scrollTop = this.el.scrollHeight), t >= 1 && this.finishCurrent();
	}
	finishCurrent() {
		let e = this.current;
		e && (clearInterval(this.timer), e.el.textContent = e.text, e.el.classList.remove("now"), this.current = null);
	}
}, We = [
	"top-left",
	"top",
	"top-right",
	"bottom-left",
	"bottom",
	"bottom-right"
], Ge = 8, Ke = class {
	display;
	places = /* @__PURE__ */ new Map();
	observer;
	constructor(e) {
		this.display = e;
		for (let t of We) {
			let n = H("div", {
				class: `slot slot-${t}`,
				"data-slot": t
			});
			this.places.set(t, n), e.append(n);
		}
		this.observer = new ResizeObserver(() => this.measure());
		for (let e of this.places.values()) this.observer.observe(e);
	}
	slot(e) {
		let t = this.places.get(e);
		if (!t) throw Error(`no shell place ${e}`);
		return t;
	}
	place(e, t) {
		return this.slot(e).append(t), this.measure(), () => {
			t.remove(), this.measure();
		};
	}
	icon(e, t) {
		let n = /^(https?:|data:image\/|\/|\.\/)/.test(t.icon), r = H("button", {
			class: "shell-icon",
			"aria-label": t.label,
			title: t.label,
			onclick: () => t.onClick()
		}, n ? H("img", {
			src: t.icon,
			alt: ""
		}) : H("span", { "aria-hidden": "true" }, t.icon));
		return r.classList.toggle("badged", !!t.badge), {
			el: r,
			remove: this.place(e, r),
			setBadge: (e) => r.classList.toggle("badged", e)
		};
	}
	measure() {
		let e = this.display.getBoundingClientRect(), t = (e) => e.map((e) => this.places.get(e)).filter((e) => e.childElementCount).map((e) => e.getBoundingClientRect()), n = Math.max(0, ...t([
			"top-left",
			"top",
			"top-right"
		]).map((t) => t.bottom - e.top)), r = Math.max(0, ...t([
			"bottom-left",
			"bottom",
			"bottom-right"
		]).map((t) => e.bottom - t.top)), i = (e, t) => {
			t > 0 ? this.display.style.setProperty(`--gui1-inset-${e}`, `${Math.ceil(t + Ge)}px`) : this.display.style.removeProperty(`--gui1-inset-${e}`);
		};
		i("top", n), i("bottom", r);
	}
	stop() {
		this.observer.disconnect();
	}
}, qe = "ovos-gui-1", Je = "default", Ye = "ovos-gui-web/0.1.7", Z = class extends Error {
	frame;
	constructor(e, t) {
		super(`malformed GUI-1 frame: ${t}`), this.frame = e;
	}
}, Xe = (e = Je, t = Ye) => ({
	type: "hello",
	protocol: qe,
	version: 1,
	session_id: e,
	client: t
}), Ze = (e, t, n = {}) => ({
	type: "interaction",
	namespace: e,
	event: t,
	data: n
}), Qe = (e, t) => ({
	type: "focus",
	namespace: e,
	page_number: t
});
function Q(e, t) {
	let n = e[t];
	if (typeof n != "string") throw new Z(e, `${t} must be a string`);
	return n;
}
function $e(e, t) {
	let n = e[t];
	if (typeof n != "number" || !Number.isInteger(n)) throw new Z(e, `${t} must be an integer`);
	return n;
}
function $(e, t) {
	let n = e[t];
	if (typeof n != "object" || !n || Array.isArray(n)) throw new Z(e, `${t} must be an object`);
	return n;
}
function et(e) {
	let t = e.index, n = e.page_count;
	if (t !== void 0 || n !== void 0) {
		if (typeof t != "number" || typeof n != "number" || !Number.isInteger(t) || !Number.isInteger(n) || t < 0 || t >= n) throw new Z(e, `index ${t} and page_count ${n} must come together, with 0 <= index < page_count`);
		return {
			index: t,
			count: n
		};
	}
}
function tt(e) {
	if (typeof e != "object" || !e) throw new Z(e, "stack entries must be objects");
	let t = e, n = t.template;
	if (n != null && typeof n != "string") throw new Z(t, "template must be a string or null");
	return {
		skillId: Q(t, "skill_id"),
		template: n ?? null,
		data: $(t, "data"),
		entry: et(t)
	};
}
function nt(e) {
	if (typeof e != "object" || !e || Array.isArray(e)) throw new Z(e, "not an object");
	let t = e;
	switch (t.type) {
		case "welcome": return {
			type: "welcome",
			protocol: Q(t, "protocol"),
			version: $e(t, "version"),
			sessionId: Q(t, "session_id"),
			server: Q(t, "server")
		};
		case "error": return {
			type: "error",
			reason: Q(t, "reason")
		};
		case "template": return {
			type: "template",
			skillId: Q(t, "skill_id"),
			template: Q(t, "template"),
			data: $(t, "data"),
			sessionId: Q(t, "session_id"),
			entry: et(t)
		};
		case "session_update": return {
			type: "session_update",
			skillId: Q(t, "skill_id"),
			data: $(t, "data"),
			sessionId: Q(t, "session_id")
		};
		case "activated":
		case "deactivated": return {
			type: t.type,
			skillId: Q(t, "skill_id"),
			sessionId: Q(t, "session_id")
		};
		case "idle": return {
			type: "idle",
			sessionId: Q(t, "session_id")
		};
		case "status": return {
			type: "status",
			eventName: Q(t, "event_name"),
			data: $(t, "data"),
			sessionId: Q(t, "session_id")
		};
		case "snapshot": {
			let e = t.stack;
			if (!Array.isArray(e)) throw new Z(t, "stack must be a list");
			let n = t.ambient === void 0 ? {} : $(t, "ambient");
			return {
				type: "snapshot",
				sessionId: Q(t, "session_id"),
				stack: e.map(tt),
				ambient: Object.fromEntries(Object.entries(n).map(([e]) => [e, $(n, e)]))
			};
		}
		default: throw new Z(t, `unknown frame type ${String(t.type)}`);
	}
}
// src/gui1/client.ts
var rt = class {
	url;
	socket;
	onMessage = () => {};
	onClose = () => {};
	constructor(e) {
		this.url = e;
	}
	open() {
		return new Promise((e, t) => {
			let n = new WebSocket(this.url);
			this.socket = n, n.onopen = () => e(), n.onerror = () => t(/* @__PURE__ */ Error(`could not open ${this.url}`)), n.onmessage = (e) => this.onMessage(String(e.data)), n.onclose = () => this.onClose();
		});
	}
	send(e) {
		this.socket?.send(e);
	}
	close() {
		this.socket?.close();
	}
}, it = 3e3, at = 3e3, ot = class {
	makeTransport;
	options;
	transport;
	welcomed = !1;
	stopped = !1;
	sessionId;
	constructor(e, t) {
		this.makeTransport = e, this.options = t, this.sessionId = t.sessionId ?? "default";
	}
	get connected() {
		return this.welcomed;
	}
	async connect() {
		let e = this.makeTransport();
		this.transport = e, this.welcomed = !1;
		let t, n = new Promise((n) => {
			t = setTimeout(() => n(!1), it), e.onMessage = (e) => {
				let t = this.decode(e);
				t && (this.welcomed ? this.deliver(t) : t.type === "welcome" && t.sessionId === this.sessionId ? (this.welcomed = !0, n(!0)) : (this.fault(`expected welcome for ${this.sessionId}, got ${t.type}`), n(!1)));
			}, e.onClose = () => {
				let e = this.welcomed;
				this.welcomed = !1, n(!1), e && this.options.onStatus?.(!1), this.scheduleRetry();
			};
		});
		try {
			await e.open(), e.send(JSON.stringify(Xe(this.sessionId)));
		} catch (e) {
			return clearTimeout(t), this.fault(String(e)), this.scheduleRetry(), !1;
		}
		let r = await n;
		return clearTimeout(t), r ? this.options.onStatus?.(!0) : e.close(), r;
	}
	send(e) {
		return !this.welcomed || !this.transport ? !1 : (this.transport.send(JSON.stringify(e)), !0);
	}
	stop() {
		this.stopped = !0, this.transport?.close();
	}
	retryTimer;
	scheduleRetry() {
		this.stopped || this.options.retry === !1 || this.retryTimer || (this.retryTimer = setTimeout(() => {
			this.retryTimer = void 0, this.connect();
		}, at));
	}
	decode(e) {
		try {
			return nt(JSON.parse(e));
		} catch (t) {
			this.fault(t instanceof Z ? t.message : `not JSON: ${e.slice(0, 80)}`);
			return;
		}
	}
	deliver(e) {
		"sessionId" in e && e.sessionId !== this.sessionId ? this.fault(`frame for session ${e.sessionId} ignored`) : this.options.onFrame(e);
	}
	fault(e) {
		this.options.onFault?.(e);
	}
}, st = class {
	stack = [];
	ambient = {};
	get current() {
		return this.stack.find((e) => e.template !== null);
	}
	apply(e) {
		switch (e.type) {
			case "template": {
				let t = this.namespace(e.skillId);
				t.data = e.data, t.template = e.template === "SYSTEM_idle" ? null : e.template, t.entry = e.entry, this.activate(e.skillId);
				break;
			}
			case "session_update":
				this.namespace(e.skillId).data = e.data;
				break;
			case "activated":
				this.namespace(e.skillId), this.activate(e.skillId);
				break;
			case "deactivated":
				this.stack = this.stack.filter((t) => t.skillId !== e.skillId);
				break;
			case "idle":
				this.stack = [];
				break;
			case "snapshot":
				this.stack = e.stack.map((e) => ({
					skillId: e.skillId,
					template: e.template === "SYSTEM_idle" ? null : e.template,
					data: e.data,
					entry: e.entry
				}));
				for (let [t, n] of Object.entries(e.ambient)) t.startsWith("gui.ambient.") && (this.ambient[t] = n);
				break;
			case "status": e.eventName.startsWith("gui.ambient.") && (this.ambient[e.eventName] = e.data);
		}
	}
	namespace(e) {
		let t = this.stack.find((t) => t.skillId === e);
		return t || (t = {
			skillId: e,
			template: null,
			data: {}
		}, this.stack.push(t)), t;
	}
	activate(e) {
		let t = this.stack.findIndex((t) => t.skillId === e), [n] = this.stack.splice(t, 1);
		this.stack.unshift(n);
	}
}, ct = /* @__PURE__ */ new Set(["ovos-skill-hygge.emkay-voice", "ovos-skill-photo-frame.emkay-voice"]), lt = 4e3;
function ut(e, t) {
	let r = H("canvas", { "aria-hidden": "true" }), i = H("button", {
		class: "face",
		"aria-label": "Talk",
		onclick: () => t.onTalk?.()
	}, r), a = H("div", {
		class: "page-area",
		"aria-live": "polite"
	}), s = H("p", {
		class: "caption-line",
		"aria-live": "polite"
	}), c = H("span", {
		class: "link",
		role: "status",
		"aria-label": "Not connected"
	}), l = H("div", { class: "gui1-display resting" }, a, i, s, c);
	e.append(l);
	let u = new Ke(l), d = t.fullscreen !== !1, f;
	l.addEventListener("pointerdown", () => {
		l.classList.contains("fullscreen") && (l.classList.add("peek"), clearTimeout(f), f = setTimeout(() => l.classList.remove("peek"), lt));
	}, !0);
	let p = /* @__PURE__ */ new Set(), m = (e) => {
		p.has(e) || (p.add(e), t.onFault?.(e));
	}, h = new ye(), g = t.face ?? "emkay", _ = new be(r, h, M(g) ?? M("visage")), v = async (e) => {
		_.face = await we(e, { trustedOrigins: t.trustedOrigins }), l.dataset.face = _.face.manifest.name, _.sync(), _.draw();
	};
	M(g) || v(g).catch((e) => m(`face ${g}: ${e.message}`)), l.dataset.face = _.face.manifest.name;
	let y = new st(), b = matchMedia("(min-aspect-ratio: 4/3) and (min-width: 720px)");
	b.addEventListener("change", () => w());
	let x = "", S, C = new Ue(t.speech ?? "long", () => {
		x = "", w();
	}), w = () => {
		let e = y.current, t = e && e.template && !Le.has(e.template), n = (e ? `${e.skillId}|${e.template}|${JSON.stringify(e.data)}` : "") + (C.open ? "|speech" : "");
		if (n !== x) {
			x = n;
			let r = t && Re(e.template, e.data, {
				send: (t, n = {}) => E(Ze(e.skillId, t, n)),
				fault: (t) => m(`${e.template}: ${t}`)
			}, e.skillId);
			t && !r && m(`${e.template}: not a template this display renders; declined`), r && C.close(), a.replaceChildren(...r ? [r] : C.open ? [C.el] : []), e?.template === "SYSTEM_face" && (h.sleeping = !!e.data.sleeping);
		}
		let r = a.childElementCount > 0, i = r && !!e && d && (e.data.fullscreen === !0 || ct.has(e.skillId));
		l.classList.toggle("fullscreen", i), i || l.classList.remove("peek"), l.classList.toggle("content", r), l.classList.toggle("speaking-page", r && a.firstElementChild === C.el), l.classList.toggle("resting", !r), _.compact = r && !b.matches, _.sync(), _.draw();
	}, T = new o(h, () => {
		l.dataset.mode = h.mode, _.sync();
	}), E = (e) => {
		D.send(e) ? t.onSent?.(e) : m("not connected; the answer was not sent");
	}, D = new ot(t.transport, {
		sessionId: t.sessionId,
		onFrame: (e) => {
			if (y.apply(e), e.type === "status") {
				T.handle(e.eventName, e.data);
				let r = n(e.eventName);
				r === "thinkEnd" && e.eventName.endsWith("speak") && typeof e.data.utterance == "string" ? C.said(e.data.utterance) : r === "speakStart" ? C.started() : r === "visemes" ? C.timing(e.data.visemes) : r === "speakEnd" ? C.ended() : (r === "listenStart" || r === "thinkStart") && C.close(), t.captions !== !1 && e.eventName === "ovos.utterance.speak" && typeof e.data.utterance == "string" && (s.textContent = e.data.utterance, clearTimeout(S), S = setTimeout(() => s.textContent = "", 6e3));
				return;
			}
			w();
			let r = y.current;
			e.type === "template" && r?.entry && (a.onpointerdown = () => E(Qe(r.skillId, r.entry.index)));
		},
		onFault: m,
		onStatus: (e) => {
			c.classList.toggle("up", e), c.setAttribute("aria-label", e ? "Connected" : "Not connected");
		}
	});
	return D.connect(), w(), {
		client: D,
		state: y,
		face: h,
		setFace: v,
		shell: u,
		setSpeech: (e) => {
			C.mode = e, e === "off" && C.close();
		},
		setFullscreen: (e) => {
			d = e, w();
		},
		stop: () => {
			D.stop(), u.stop(), l.remove();
		}
	};
}
// src/gui1/legacy.ts
var dt = "mycroft.system.active_skills", ft = "page_gained_focus", pt = {
	SYSTEM_TextFrame: "SYSTEM_text",
	SYSTEM_ImageFrame: "SYSTEM_image",
	SYSTEM_AnimatedImageFrame: "SYSTEM_animated_image",
	SYSTEM_HtmlFrame: "SYSTEM_html",
	SYSTEM_UrlFrame: "SYSTEM_url",
	SYSTEM_Status: "SYSTEM_status",
	SYSTEM_Loading: "SYSTEM_loading",
	SYSTEM_Face: "SYSTEM_face",
	SYSTEM_InputBox: "SYSTEM_input"
};
function mt(e) {
	let t = e.split("/").pop().replace(/\.qml$/i, "");
	return pt[t] ?? t;
}
var ht = class {
	active = [];
	namespaces = {};
	lastInsert = null;
	ns(e) {
		return this.namespaces[e] ??= {
			data: {},
			pages: [],
			focus: 0
		};
	}
	apply(e) {
		let t = e.namespace, n = e.position | 0, r = (e.items_number ?? 1) | 0;
		switch (e.type) {
			case "mycroft.session.set":
				Object.assign(this.ns(t).data, e.data);
				break;
			case "mycroft.session.delete":
				delete this.ns(t).data[e.property];
				break;
			case "mycroft.session.list.insert":
				if (t === dt) {
					let t = (e.data ?? []).map((e) => e.skill_id);
					this.active.splice(n, 0, ...t), this.lastInsert = t.length ? t[t.length - 1] : null;
				} else (this.ns(t).data[e.property] ??= []).splice(n, 0, ...e.values ?? []);
				break;
			case "mycroft.session.list.update": {
				let r = this.ns(t).data[e.property], i = e.values ?? [];
				r?.splice(n, i.length, ...i);
				break;
			}
			case "mycroft.session.list.move": {
				let n = t === dt ? this.active : this.ns(t).data[e.property];
				n?.splice(e.to, 0, ...n.splice(e.from, r));
				break;
			}
			case "mycroft.session.list.remove":
				if (t === dt) for (let e of this.active.splice(n, r)) this.ns(e).pages = [], this.ns(e).focus = 0;
				else this.ns(t).data[e.property]?.splice(n, r);
				break;
			case "mycroft.gui.list.insert": {
				let r = this.ns(t), i = this.active.indexOf(t);
				!r.pages.length && i > 0 && t !== this.lastInsert && this.active.unshift(...this.active.splice(i, 1)), r.pages.splice(n, 0, ...(e.data ?? []).map((e) => String(e.page ?? e.url)));
				break;
			}
			case "mycroft.gui.list.move": {
				let n = this.ns(t).pages;
				n.splice(e.to, 0, ...n.splice(e.from, r));
				break;
			}
			case "mycroft.gui.list.remove": {
				let e = this.ns(t);
				e.pages.splice(n, r), e.focus = Math.min(e.focus, Math.max(0, e.pages.length - 1));
				break;
			}
			case "mycroft.events.triggered": t !== "system" && e.event_name === ft && (this.ns(t).focus = Number(e.data?.number ?? 0) | 0);
		}
	}
	shown() {
		return this.active.filter((e) => this.ns(e).pages.length).map((e) => {
			let t = this.ns(e), n = Math.min(t.focus, t.pages.length - 1);
			return {
				skillId: e,
				template: mt(t.pages[n]),
				data: t.data,
				index: n,
				count: t.pages.length
			};
		});
	}
}, gt = (e, t) => JSON.stringify(e) === JSON.stringify(t), _t = class {
	gui;
	core;
	options;
	onMessage = () => {};
	onClose = () => {};
	state = new ht();
	last = [];
	welcomed = !1;
	session;
	constructor(e, t, n = {}) {
		this.gui = e, this.core = t, this.options = n, this.session = n.sessionId ?? "default";
	}
	async open() {
		this.gui.onMessage = (e) => this.fromGui(e), this.gui.onClose = () => this.onClose(), await this.gui.open(), this.core && (this.core.onMessage = (e) => this.fromCore(e), this.core.onClose = () => {}, await this.core.open());
	}
	send(e) {
		let t = JSON.parse(e);
		t.type === "hello" ? (this.emit({
			type: "welcome",
			protocol: qe,
			version: 1,
			session_id: this.session,
			server: "ovos-gui-web legacy bridge"
		}), this.welcomed = !0, this.emit({
			type: "snapshot",
			session_id: this.session,
			stack: this.stack(this.state.shown())
		}), this.last = this.state.shown().map((e) => ({
			...e,
			data: structuredClone(e.data)
		})), this.options.hello && (this.state = new ht(), this.gui.send(JSON.stringify(this.options.hello)))) : t.type === "interaction" ? this.event(String(t.namespace), String(t.event), t.data ?? {}) : t.type === "focus" && this.event(String(t.namespace), ft, {
			number: t.page_number,
			skillId: t.namespace
		});
	}
	close() {
		this.gui.close(), this.core?.close();
	}
	event(e, t, n) {
		this.gui.send(JSON.stringify({
			type: "mycroft.events.triggered",
			namespace: t.startsWith("system.") ? "system" : e,
			event_name: t,
			parameters: n
		}));
	}
	emit(e) {
		this.onMessage(JSON.stringify(e));
	}
	stack(e) {
		return e.map((e) => ({
			skill_id: e.skillId,
			template: e.template,
			data: e.data,
			index: e.index,
			page_count: e.count
		}));
	}
	fromGui(e) {
		let t;
		try {
			t = JSON.parse(e);
		} catch {
			return;
		}
		if (this.state.apply(t), !this.welcomed) return;
		let n = this.options.settleMs ?? 30;
		if (!n) return this.diff();
		this.pending ||= setTimeout(() => {
			this.pending = void 0, this.diff();
		}, n);
	}
	pending;
	diff() {
		let e = this.state.shown(), t = this.last, n = this.session;
		for (let r of t) e.some((e) => e.skillId === r.skillId) || this.emit({
			type: "deactivated",
			skill_id: r.skillId,
			session_id: n
		});
		for (let r of [...e].reverse()) {
			let e = t.find((e) => e.skillId === r.skillId);
			!e || e.template !== r.template || e.index !== r.index || e.count !== r.count ? this.emit({
				type: "template",
				skill_id: r.skillId,
				template: r.template,
				data: r.data,
				session_id: n,
				index: r.index,
				page_count: r.count
			}) : gt(e.data, r.data) || this.emit({
				type: "session_update",
				skill_id: r.skillId,
				data: r.data,
				session_id: n
			});
		}
		e.length && (!t.length || t[0].skillId !== e[0].skillId) && this.emit({
			type: "activated",
			skill_id: e[0].skillId,
			session_id: n
		}), !e.length && t.length && this.emit({
			type: "idle",
			session_id: n
		}), this.last = e.map((e) => ({
			...e,
			data: structuredClone(e.data)
		}));
	}
	fromCore(e) {
		if (!this.welcomed) return;
		let t;
		try {
			t = JSON.parse(e);
		} catch {
			return;
		}
		let r = String(t.type ?? "");
		(n(r) || r.startsWith("gui.ambient.")) && this.emit({
			type: "status",
			event_name: r,
			data: t.data ?? {},
			session_id: this.session
		});
	}
}, vt = class {
	url;
	ws;
	onMessage = () => {};
	onClose = () => {};
	constructor(e) {
		this.url = e;
	}
	open() {
		return new Promise((e, t) => {
			let n = new WebSocket(this.url);
			this.ws = n, n.onopen = () => e(), n.onerror = () => t(/* @__PURE__ */ Error(`could not open ${this.url}`)), n.onmessage = (e) => this.onMessage(String(e.data)), n.onclose = () => this.onClose();
		});
	}
	send(e) {
		this.ws?.send(e);
	}
	close() {
		this.ws?.close();
	}
};
function yt(e, t = {}) {
	let n = `ovos-gui-web-${Math.random().toString(36).slice(2, 8)}`, r = new vt(e), i = {
		gui_id: n,
		framework: "qt5"
	}, a, o = new Promise((e) => a = e), s = {
		onMessage: () => {},
		onClose: () => {},
		async open() {
			let e = new vt(await o);
			e.onMessage = (e) => s.onMessage(e), e.onClose = () => s.onClose(), await e.open(), s.send = (t) => e.send(t), s.close = () => e.close(), e.send(JSON.stringify({
				type: "mycroft.gui.connected",
				...i
			}));
		},
		send: () => {},
		close: () => {}
	}, c = new _t(s, r, t), l = c.open.bind(c);
	return c.open = async () => {
		let t = (t) => {
			let r = JSON.parse(t);
			if (r.type === "mycroft.gui.port" && r.data?.gui_id === n) {
				let t = new URL(e);
				a(`${t.protocol}//${t.hostname}:${r.data.port}/gui`);
			}
		};
		r.onMessage = t, await r.open(), r.send(JSON.stringify({
			type: "mycroft.gui.connected",
			data: i,
			context: {}
		}));
		let o = r.open.bind(r);
		r.open = async () => {}, await l(), r.open = o;
		let s = r.onMessage;
		r.onMessage = (e) => {
			t(e), s(e);
		};
	}, c;
}
export { m as FACE_FORMAT, ot as Gui1Client, _t as LegacyBridge, ht as LegacyState, V as SKILL_PAGES, We as SLOTS, Ke as Shell, vt as SocketChannel, Ue as SpeechPage, rt as WebSocketTransport, xe as bundledFaces, yt as legacyOverNetwork, we as loadFace, ut as mount, Fe as registerSkillPage, mt as templateOf };
