// packs/mark1/images.ts
var e = [
	[
		0,
		0,
		0,
		0,
		856436940,
		479349048,
		6391296,
		0
	],
	[
		0,
		0,
		0,
		0,
		840458636,
		488936056,
		0xc30c00,
		0
	],
	[
		0,
		0,
		0,
		0,
		808502028,
		508110008,
		25565248,
		0
	],
	[
		0,
		0,
		0,
		0,
		811697676,
		479349048,
		51130560,
		0
	],
	[
		0,
		0,
		0,
		0,
		818088972,
		488936056,
		35152256,
		0
	],
	[
		0,
		0,
		0,
		0,
		830871628,
		508110008,
		3195648,
		0
	]
], t = [
	[
		0,
		0,
		0,
		4,
		12,
		2040,
		0,
		0
	],
	[
		0,
		0,
		0,
		0,
		8,
		8184,
		0,
		0
	],
	[
		0,
		0,
		0,
		0,
		0,
		65504,
		0,
		0
	],
	[
		0,
		0,
		0,
		0,
		0,
		2095104,
		0,
		0
	],
	[
		0,
		0,
		0,
		0,
		0,
		0x7ff0000,
		0,
		0
	],
	[
		0,
		0,
		0,
		0,
		268435456,
		536346624,
		0,
		0
	],
	[
		0,
		0,
		0,
		536870912,
		805306368,
		534773760,
		0,
		0
	]
], n = [
	[
		0,
		0,
		0xff000,
		7343616,
		8388864,
		6292992,
		1579008,
		516096
	],
	[
		0,
		0,
		0,
		98304,
		147456,
		270336,
		147456,
		98304
	],
	[
		0,
		0,
		0,
		516096,
		528384,
		528384,
		528384,
		516096
	],
	[
		0,
		0,
		0,
		0,
		0xff000,
		3148800,
		798720,
		245760
	],
	[
		0,
		0,
		0,
		0,
		0,
		0x7ffffe0,
		0,
		0
	],
	[
		0,
		0,
		0,
		0,
		0xff000,
		1050624,
		0xff000,
		0
	],
	[
		0,
		0,
		0,
		0,
		98304,
		417792,
		98304,
		0
	]
], r = 12, i = 32, a = 8, o = 70, s = 120, c = "#12171C", l = 2.6, u = 164.38, d = 57.37, f = [240, 300], p = [f[0] - u / 2 * l, f[1] - d / 2 * l], m = (e, t) => ({
	x: p[0] + e * l,
	y: p[1] + t * l
}), h = 2.5 * l, g = 5.8, _ = m(24.19, 28.69), v = m(140.19, 28.69), y = m(43.34, 19.84), b = {
	format: "ovos-face/1",
	name: "mark1",
	title: "Mark 1",
	author: "Oscillate Labs (ovos-gui-visage), after Mycroft AI",
	license: "Apache-2.0",
	eyes: "mark1-ring",
	mouth: "mark1-matrix",
	backdrop: { style: "mark1-plate" },
	layout: {
		full: {
			eyes: [{
				..._,
				r: 15.1 * l
			}, {
				...v,
				r: 15.1 * l
			}],
			mouth: {
				x: y.x + 15.5 * h,
				y: y.y + 3.5 * h,
				w: i * h
			}
		},
		compact: {
			eyes: [{
				x: f[0] - 56,
				y: f[1] - 36,
				r: 40
			}, {
				x: f[0] + 56,
				y: f[1] - 36,
				r: 40
			}],
			mouth: {
				x: f[0],
				y: f[1] + 42,
				w: i * g
			}
		}
	},
	box: {
		x: 16,
		y: 215,
		w: 448,
		h: 170
	},
	badge: {
		shape: "circle",
		centre: f,
		radius: 115
	},
	palette: {
		eye: "#70656A",
		eyeDim: "#2E292B",
		mouth: "#E1F3FF",
		accent: "#ADDEFB",
		led: "#70656A",
		matrix: "#E1F3FF",
		matrixGlow: "#ADDEFB"
	}
}, x = (e, t) => {
	let n = parseInt(e.slice(1), 16);
	return `rgba(${n >> 16 & 255}, ${n >> 8 & 255}, ${n & 255}, ${t})`;
};
function S(e, t, n, i) {
	let a = (90 + 360 / r * (i + .5)) * Math.PI / 180;
	return [e + n * Math.cos(a), t - n * Math.sin(a)];
}
function C(e) {
	return e <= .2 ? 3 : e <= .75 ? 2 : +(e <= .92);
}
function w(e, t) {
	for (let n = 0; n < t; n++) if (e === n || e === 11 - n || e === r / 2 + n || e === r / 2 - 1 - n) return !1;
	return !0;
}
function T(r, i, a) {
	switch (r) {
		case "listening": return e[Math.floor(a * 1e3 / o) % e.length];
		case "thinking": {
			let e = t.length * 2, n = Math.floor(a * 1e3 / s) % e;
			return t[n < t.length ? n : e - 1 - n];
		}
		case "speaking": return n[Math.min(Math.max(i, 0), n.length - 1)];
		default: return null;
	}
}
var E = 2095104, D = [
	0,
	0,
	0,
	E,
	E,
	0,
	0,
	0
], O = {
	manifest: b,
	register(e) {
		e.eyes("mark1-ring", { paint(e, t, n) {
			let i = C(n.eyeOpen), a = n.compact ? n.palette.matrix : n.palette.led, o = n.compact ? {
				ring: .85,
				led: .15
			} : {
				ring: 13.5 / 15.1,
				led: 1.6 / 15.1
			};
			for (let n of t) {
				let t = n.r * o.ring, s = n.r * o.led;
				e.lineWidth = t / 3, e.strokeStyle = i < 3 ? x(a, .09) : "rgba(255,255,255,0.05)", e.beginPath(), e.arc(n.x, n.y, t, 0, Math.PI * 2), e.stroke();
				for (let o = 0; o < r; o++) {
					let [r, l] = S(n.x, n.y, t, o), u = w(o, i);
					e.shadowBlur = u ? s * 1.5 : 0, e.shadowColor = u ? x(a, .9) : "transparent", e.fillStyle = u ? a : c, e.beginPath(), e.arc(r, l, s, 0, Math.PI * 2), e.fill();
				}
				e.shadowBlur = 0;
			}
		} }), e.mouth("mark1-matrix", {
			paint(e, t, n) {
				let r = t.w / i, o = r * (n.compact ? .42 : .288), s = t.x - 15.5 * r, c = t.y - 3.5 * r, l = T(n.mode, n.viseme, n.elapsed) ?? (n.compact ? D : null);
				for (let t = 0; t < a; t++) for (let a = 0; a < i; a++) {
					let i = l !== null && (l[t] >>> a & 1) == 1;
					e.shadowBlur = i ? o * 1.2 : 0, e.shadowColor = i ? n.palette.matrixGlow : "transparent", e.fillStyle = x(n.palette.matrix, i ? 245 / 255 : 9 / 255), e.beginPath(), e.arc(s + a * r, c + t * r, o, 0, Math.PI * 2), e.fill();
				}
				e.shadowBlur = 0;
			},
			moves: (e) => e === "listening" || e === "thinking"
		});
		let t;
		e.backdrop("mark1-plate", { paint(e) {
			t ??= {
				rim: new Path2D("M82.19 0C124 0 164.38 3 164.38 28.69S124 57.37 82.19 57.37S0 54.37 0 28.69S40.4 0 82.19 0Z"),
				glass: new Path2D("M82.19 2C123 2 162.38 5 162.38 28.69S123 55.37 82.19 55.37S2 52.37 2 28.69S41.4 2 82.19 2Z"),
				reflection: new Path2D("M15 10C47 2 115 2 148 11")
			};
			let { rim: n, glass: r, reflection: i } = t;
			e.save(), e.translate(p[0], p[1]), e.scale(l, l);
			let a = e.createLinearGradient(0, 0, 0, d);
			a.addColorStop(0, "#FFFFFF"), a.addColorStop(1, "#A6B1BD"), e.fillStyle = a, e.fill(n);
			let o = e.createLinearGradient(0, 0, u * .8, d);
			o.addColorStop(0, "#303940"), o.addColorStop(.5, "#12191E"), o.addColorStop(1, "#263039"), e.fillStyle = o, e.fill(r), e.lineWidth = .5, e.strokeStyle = "rgba(255,255,255,0.09)", e.stroke(i), e.fillStyle = "#070B0D";
			for (let t = 0; t < 30; t++) {
				let n = t * 2.399963, r = 4.4 * Math.sqrt((t + .5) / 30);
				e.beginPath(), e.arc(82.19 + Math.cos(n) * r, 10.8 + Math.sin(n) * r, .46, 0, Math.PI * 2), e.fill();
			}
			e.restore();
		} });
	}
};
export { O as default };
