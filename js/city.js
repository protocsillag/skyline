import * as THREE from 'three';
import { rng, clamp, smooth, patch, U, Builder, xf } from './util.js';
import * as TX from './textures.js';
import { buildHill } from './hill.js';

/* An invented city with a Tokyo mood: an uneven grid, an elevated loop,
 * a rail viaduct, a scramble crossing, a nightlife quarter and a bay. */
export const XS = [[-500, 20], [-375, 12], [-250, 34], [-120, 16], [0, 28], [110, 12], [250, 34], [380, 16], [500, 20]].map(([p, w]) => ({ p, w }));
export const ZS = [[-480, 20], [-360, 12], [-240, 34], [-130, 12], [0, 30], [120, 16], [240, 34], [350, 12], [470, 24]].map(([p, w]) => ({ p, w }));
export const RAIL = -185, KERB = .14;
export const lanesFor = w => w >= 34 ? [9.4, 12.8] : w >= 28 ? [2.4, 6.0, 9.6] : w >= 20 ? [2.3, 5.8] : [w >= 16 ? 2.6 : 2.2];
const SIZE = 1200;

class Tex { // textured quads
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; }
  quad(P, n, u0, v0, u1, v1, c = 1) {
    const b = this.p.length / 3, C = Array.isArray(c) ? c : [c, c, c]; for (const q of P) { this.p.push(...q); this.n.push(...n); this.c.push(...C); }
    this.u.push(u0, v0, u1, v0, u1, v1, u0, v1); this.i.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  /** One wall of an axis-aligned box. side: 0 +x, 1 -x, 2 +z, 3 -z */
  wall(side, r, y0, y1, uv, c) {
    const [x0, z0, x1, z1] = r, f = [[x1, z1, x1, z0, 1, 0], [x0, z0, x0, z1, -1, 0], [x0, z1, x1, z1, 0, 1], [x1, z0, x0, z0, 0, -1]][side];
    this.quad([[f[0], y0, f[1]], [f[2], y0, f[3]], [f[2], y1, f[3]], [f[0], y1, f[1]]], [f[4], 0, f[5]], ...uv, c);
  }
  flat(x0, z0, x1, z1, y, s, c) { this.quad([[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]], [0, 1, 0], x0 / s, z1 / s, x1 / s, z0 / s, c); }
  build() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setIndex(this.i); return g; }
}

/* ---------- elevated loop ---------- */
export class Expressway {
  constructor() {
    this.hw = 6.6; this.S = []; const R = 75, st = 3, S = this.S; let x = 22, z = 240, a = 0;
    const go = (len, turn) => { const n = Math.round(len / st), d = len / n; for (let i = 0; i < n; i++) { S.push({ x, z, a }); a += turn * d / 2; x += Math.cos(a) * d; z -= Math.sin(a) * d; a += turn * d / 2; } };
    const q = Math.PI / 2 * R; go(250 - R - 22, 0); go(q, 1 / R); go(480 - 2 * R, 0); go(q, 1 / R); go(500 - 2 * R, 0); go(q, 1 / R); go(480 - 2 * R, 0); go(q, 1 / R); go(250 - R - 22, 0); S.push({ x, z, a });
    let s = 0; S.forEach((p, i) => { if (i) s += Math.hypot(p.x - S[i - 1].x, p.z - S[i - 1].z); p.s = s; }); this.len = s;
    S.forEach((p, i) => { p.h = 12 * smooth(4, 176, Math.min(p.s, s - p.s)); p.i = i; p.tx = Math.cos(p.a); p.tz = -Math.sin(p.a); });
    this.grid = new Map(); for (const p of S) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const k = this.key(p.x + i * 12, p.z + j * 12); if (!this.grid.has(k)) this.grid.set(k, []); this.grid.get(k).push(p); }
  }
  key(x, z) { return Math.floor(x / 12) * 4096 + Math.floor(z / 12); }
  /** Nearest deck point: lateral offset (right positive), height, heading. */
  near(x, z) {
    const L = this.grid.get(this.key(x, z)); if (!L) return null; let b = null, bd = 1e9; for (const p of L) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; b = p; } }
    const dx = x - b.x, dz = z - b.z, al = dx * b.tx + dz * b.tz; if (Math.abs(al) > 3.2) return null;
    const o = this.S[clamp(b.i + Math.sign(al), 0, this.S.length - 1)], h = b.h + (o.h - b.h) * Math.min(1, Math.abs(al) / 3);
    return { lat: -dx * b.tz + dz * b.tx, h, s: b.s + al, tx: b.tx, tz: b.tz, a: b.a };
  }
  touches(x0, z0, x1, z1, pad) { return this.S.some(p => p.x > x0 - pad && p.x < x1 + pad && p.z > z0 - pad && p.z < z1 + pad); }
}

export async function buildCity(scene, Q, tick) {
  const r = rng(20241), world = { props: [], blocks: [], lamps: [], nodes: [], signals: [], solids: new Map(), all: [] }, ex = world.ex = new Expressway();
  const G = new THREE.Group(), ground = new THREE.Group(); scene.add(G, ground);
  const B = new Builder(), D = new Tex(), slab = new Tex(), grass = new Tex(), mark = new Tex(), shop = new Tex(), blade = new Tex(), screen = new Tex(), dec = new Tex(), rsign = new Tex(), wires = [], reds = [];
  const F = Array.from({ length: 6 }, () => new Tex());

  /* baked light */
  const LS = Q.tex >= 1 ? 2048 : 1024, lc = document.createElement('canvas'); lc.width = LS; lc.height = LS * 2; const lx = lc.getContext('2d'); lx.fillStyle = '#15151b'; lx.fillRect(0, 0, LS, LS * 2); { const g = lx.createLinearGradient(0, LS * 1.12, 0, LS * 1.24); g.addColorStop(0, '#15151b'); g.addColorStop(1, '#4c587e'); lx.fillStyle = g; lx.fillRect(0, LS * 1.12, LS, LS * .88); } lx.globalCompositeOperation = 'lighter'; // moonlight on the hill across the bay
  const col = new THREE.Color();
  const light = (x, z, rad, c, k = 1) => { col.set(c); const s = LS / SIZE, X = (x + SIZE / 2) * s, Y = (z + SIZE / 2) * s, R = rad * s, g = lx.createRadialGradient(X, Y, 0, X, Y, R), q = col.getHex(THREE.SRGBColorSpace), h = a => `rgba(${q >> 16},${q >> 8 & 255},${q & 255},${a})`; g.addColorStop(0, h(k)); g.addColorStop(.35, h(k * .45)); g.addColorStop(1, h(0)); lx.fillStyle = g; lx.fillRect(X - R, Y - R, R * 2, R * 2); };

  const ac = document.createElement('canvas'); ac.width = ac.height = LS; const ax2 = ac.getContext('2d'), K2 = LS / SIZE, T2 = v => (v + SIZE / 2) * K2; ax2.fillStyle = '#f00'; ax2.fillRect(0, 0, LS, LS);
  /* collision store */
  const CELL = 40, hk = (i, j) => i * 4096 + j;
  const solid = (x0, z0, x1, z1, top, base = 0) => { const b = { x: (x0 + x1) / 2, z: (z0 + z1) / 2, yaw: 0, hl: (x1 - x0) / 2, hw: (z1 - z0) / 2, top, base }; world.all.push(b); for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) { const k = hk(i, j); if (!world.solids.has(k)) world.solids.set(k, []); world.solids.get(k).push(b); } return b; };
  world.near = (x, z) => world.solids.get(hk(Math.floor(x / CELL), Math.floor(z / CELL))) || [];
  const prop = (type, x, z, yaw = 0, o) => { const p = { type, x, z, y: KERB, yaw, ...o }; world.props.push(p); return p; };

  /* ---------- buildings ---------- */
  const tint = () => { const v = .55 + r() * .5; return [v * (1 + (r() - .5) * .1), v, v * (1 + (r() - .5) * .1)]; };
  const chunks = new Map(), chunkAt = (x, z) => { const k = Math.floor(x / 110) + ',' + Math.floor(z / 110); if (!chunks.has(k)) chunks.set(k, new Builder()); return chunks.get(k); };
  const n0 = c => '#' + new THREE.Color(c[0] * .42, c[1] * .41, c[2] * .39).getHexString();
  /** Things that stick out of a street wall: sign boxes, awnings, balconies, ledges, air conditioners, pipes. */
  function relief3d(s, q, y0, base, y1, w, kind, col) {
    const [ox, oz] = [[1, 0], [-1, 0], [0, 1], [0, -1]][s], fx = s === 0 ? q[2] : s === 1 ? q[0] : (q[0] + q[2]) / 2, fz = s === 2 ? q[3] : s === 3 ? q[1] : (q[1] + q[3]) / 2, v = s < 2, RB = chunkAt((q[0] + q[2]) / 2, (q[1] + q[3]) / 2);
    const put = (a, y, out, len, hh, dep, c, g = 0, f = 63 & ~(1 << [1, 0, 5, 4][s])) => RB.box(v ? fx + ox * (out + dep / 2) : fx + a, y, v ? fz + a : fz + oz * (out + dep / 2), v ? dep : len, hh, v ? len : dep, c, g, 0, f);
    const F1 = Math.min(y1, 44), n = Math.floor((F1 - y0 - base) / 3.4);
    if (base) { put(0, y0 + base + .06, 0, w, .16, .42, '#3b3d40'); put(0, y0 + .09, 0, w, .18, .07, '#4b4c4d'); const k = r.int(4); if (k < 2) for (let i = 0; i < Math.round(w / 6.2); i++) if (r() < .55) { const L = w / Math.round(w / 6.2), a = -w / 2 + (i + .5) * L, C = r.pick(['#7d1f1a', '#1f4a38', '#24365c', '#c9b48a', '#2b2b2d']); for (let j = 0; j < 4; j++) put(a, y0 + 3.16 - j * .12, .02 + j * .30, L * .86, .05, .33, C); put(a, y0 + 2.62, 1.18, L * .86, .22, .03, C); } }
    const ledge = kind === 0 || kind === 5 || kind === 3;
    for (let f = 0; f <= n; f++) { const y = y0 + base + f * 3.4; if (y > y1 - .5) break; if (kind === 2 && f < n) { put(0, y + .06, 0, w - .5, .14, 1.15, '#85807a'); put(0, y + .62, 1.08, w - .5, .95, .07, col); for (let a = -w / 2 + 3.1; a < w / 2 - 1; a += 3.1) put(a, y + 1.6, 0, .09, 3.1, 1.12, '#8d877f'); if (r() < .5) put((r() - .5) * w * .8, y + 1.25, .72, 1.3, .5, .02, r.pick(['#d9dce0', '#93a9c0', '#c9a0a0', '#e6dfc4'])); } else if (ledge) put(0, y, 0, w, .17, .15, col); }
    if (kind === 4 || kind === 3) for (let i = 0; i < n * .8; i++) { const a = (r() - .5) * (w - 2), y = y0 + base + .35 + r.int(Math.max(1, n)) * 3.4; put(a, y + .35, .06, .85, .62, .34, '#b9bcbd'); put(a, y + .35, .40, .46, .46, .02, '#3a3d40'); put(a, y, .0, .95, .05, .42, '#5b5e60'); }
    if (kind === 0 || kind === 5) for (let a = -w / 2 + .25; a <= w / 2; a += Math.max(3.1, (w - .5) / Math.max(1, Math.round((w - .5) / 6.2)))) put(a, (y0 + base + F1) / 2, 0, .38, F1 - y0 - base, .22, col);
    if (r() < .6) { put(w / 2 - .22, (y0 + F1) / 2, .02, .11, F1 - y0, .11, '#55585a'); }
    if (kind === 4 && w > 9 && n > 2 && r() < .45) { const a = -w / 2 + 2.2; for (let f = 1; f < n; f++) { const y = y0 + base + f * 3.4; put(a, y, .05, 3.2, .07, 1.0, '#4c5358'); put(a, y + 1.0, 1.0, 3.2, .05, .04, '#5f676c'); put(a, y + .55, 1.0, 3.2, .04, .03, '#5f676c'); for (let j = 0; j < 7; j++) put(a - 1.2 + j * .4, y - 3.1 + j * .46, .35, .32, .04, .55, '#4c5358'); } }
  }
  function building(R, h, kind, street, neon) {
    const [x0, z0, x1, z1] = R; if (x1 - x0 < 4 || z1 - z0 < 4 || ex.touches(x0, z0, x1, z1, 9.5)) return false;
    solid(x0, z0, x1, z1, h + KERB); const T = F[kind], c = tint();
    const tower = (q, y0, y1, st) => {
      for (let s = 0; s < 4; s++) {
        const w = s < 2 ? q[3] - q[1] : q[2] - q[0], bays = Math.max(1, Math.round(w / 3.1)), base = st && st[s] && w > 5 ? 4.3 : 0, fl = Math.max(1, Math.round((y1 - y0 - base) / 3.4)), u = r.int(8) / 8, v = r.int(8) / 8;
        T.wall(s, q, y0 + base, y1, [u, v, u + bays / 8, v + fl / 8], c);
        if (base) { const n = Math.max(1, Math.round(w / 6.2)); for (let i = 0; i < n; i++) {
          const a = i / n, b = (i + 1) / n, id = r.int(16), uv = [(id % 4) / 4 + .003, 1 - ((id >> 2) + 1) / 4 + .004, (id % 4 + 1) / 4 - .003, 1 - (id >> 2) / 4 - .004], k = r() < .14 ? .12 : 1;
          const seg = s === 0 ? [q[0], q[3] - b * w, q[2], q[3] - a * w] : s === 1 ? [q[0], q[1] + a * w, q[2], q[1] + b * w] : s === 2 ? [q[0] + a * w, q[1], q[0] + b * w, q[3]] : [q[2] - b * w, q[1], q[2] - a * w, q[3]];
          shop.wall(s, seg, y0, y0 + base, uv, k);
          const mx = (seg[0] + seg[2]) / 2, mz = (seg[1] + seg[3]) / 2, O = [[1, 0], [-1, 0], [0, 1], [0, -1]][s];
          if (k === 1) light(s < 2 ? (s ? q[0] : q[2]) + O[0] * 2 : mx, s < 2 ? mz : (s === 2 ? q[3] : q[1]) + O[1] * 2, 8, id % 3 === 1 ? '#cfe4ff' : '#ffc98a', .42);
          const px = s < 2 ? (s ? q[0] : q[2]) + O[0] * .55 : mx, pz = s < 2 ? mz : (s === 2 ? q[3] : q[1]) + O[1] * .55, yaw = [0, Math.PI, -Math.PI / 2, Math.PI / 2][s], e = r();
          if (e < .16) prop('vend', px + (s > 1 ? w / n * .36 : 0), pz + (s < 2 ? w / n * .36 : 0), yaw); else if (e < .30) prop('asign', px + O[0] * 1.1, pz + O[1] * 1.1, yaw + r() * .5); else if (e < .38) prop('bin', px, pz, yaw); else if (e < .52 && neon > .5) prop('lantern', px, pz, yaw);
        } }
        if (st && st[s] && w > 5) relief3d(s, q, y0, base, y1, w, kind, n0(c));
        // signs stacked up the corner
        if (st && st[s] && r() < neon) { const O = [[1, 0], [-1, 0], [0, 1], [0, -1]][s], n = 1 + (r() < neon ? r.int(3) : 0); let y = y0 + 5.2; const end = r() < .5 ? .7 : w - .7;
          for (let i = 0; i < n && y + 3.4 < y1; i++) {
            const hh = 3 + r() * 2.2, ww = hh / 4 + .15, id = r.int(32), wx = s < 2 ? (s ? q[0] : q[2]) + O[0] * (ww / 2 + .25) : q[0] + end, wz = s < 2 ? q[1] + end : (s === 2 ? q[3] : q[1]) + O[1] * (ww / 2 + .25), uv = [(id % 8) / 8, 1 - ((id >> 3) + 1) / 4, (id % 8 + 1) / 8, 1 - (id >> 3) / 4];
            const b = s < 2 ? [wx - ww / 2, wz - .14, wx + ww / 2, wz + .14] : [wx - .14, wz - ww / 2, wx + .14, wz + ww / 2], fs = s < 2 ? [2, 3] : [0, 1], k = r() < .1 ? .5 : 1;
            for (const f of fs) blade.wall(f, b, y, y + hh, uv, k); B.box(wx, y + hh / 2, wz, b[2] - b[0] - .02, hh + .08, b[3] - b[1] - .02, '#15171b'); 
            light(wx + O[0] * 2, wz + O[1] * 2, 11, ['#ff3b4a', '#ff8a2a', '#ffd23a', '#3aa0ff', '#ff5ab0', '#fff0dd'][id * 5 % 6], .34); y += hh + .4;
          } }
      }
      const w = q[2] - q[0], d = q[3] - q[1], mx = (q[0] + q[2]) / 2, mz = (q[1] + q[3]) / 2; B.box(mx, y1 + .3, mz, w, .6, d, '#4b4c4e', 0, 0, 0b110111);
      if (w > 6 && d > 6) { B.box(mx + (r() - .5) * w * .3, y1 + 1.8, mz + (r() - .5) * d * .3, 3.4, 3, 4, '#66686a', 0, 0, 0b110111); for (let i = r.int(4); i > 0; i--) B.box(mx + (r() - .5) * w * .7, y1 + 1.1, mz + (r() - .5) * d * .7, 1.4, 1, 1, '#8b8e90', 0, 0, 0b110111); if (r() < .25) B.geo(new THREE.CylinderGeometry(1.1, 1.1, 2, 10), '#9c9d99', 0, xf(mx + w * .28, y1 + 2.2, mz - d * .25)); }
      return y1;
    };
    if (h > 52 && Math.min(x1 - x0, z1 - z0) > 16) { tower(R, KERB, 13.5, street); const i = 2.5 + r() * 3; const q = [x0 + i, z0 + i, x1 - i, z1 - i]; tower(q, 13.5, h, null); B.box((x0 + x1) / 2, h + 5, (z0 + z1) / 2, .25, 10, .25, '#999'); for (const [a, b] of [[q[0], q[1]], [q[2], q[3]], [q[0], q[3]], [q[2], q[1]]]) reds.push(a, h + .9, b); reds.push((x0 + x1) / 2, h + 10, (z0 + z1) / 2); }
    else { tower(R, KERB, h, street);
      if (street && h > 14 && h < 40 && r() < neon * .45) { const s = street.findIndex(v => v); if (s >= 0) { const w = Math.min(12, (s < 2 ? z1 - z0 : x1 - x0) - 1), H = w / 2, mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, q = s < 2 ? [s ? x0 + .4 : x1 - .8, mz - w / 2, s ? x0 + .8 : x1 - .4, mz + w / 2] : [mx - w / 2, s === 2 ? z1 - .8 : z0 + .4, mx + w / 2, s === 2 ? z1 - .4 : z0 + .8]; screen.wall(s, q, h + 1.6, h + 1.6 + H, [0, 0, 1, 1], r.int(6) / 8 + .02); B.box((q[0] + q[2]) / 2, h + 1.6 + H / 2, (q[1] + q[3]) / 2, Math.max(.3, q[2] - q[0] - .1), H + .3, Math.max(.3, q[3] - q[1] - .1), '#1b1d20'); } } }
    return true;
  }
  function lots(x0, z0, x1, z1, st, fn, max) {
    const w = x1 - x0, d = z1 - z0; if (Math.max(w, d) > max || (Math.max(w, d) > max * .62 && r() < .45)) {
      const alley = Math.max(w, d) > 62, g = alley ? 5.5 : .5, k = .38 + r() * .24;
      if (w > d) { const m = x0 + w * k; lots(x0, z0, m - g / 2, z1, [alley, st[1], st[2], st[3]], fn, max); lots(m + g / 2, z0, x1, z1, [st[0], alley, st[2], st[3]], fn, max); if (alley) world.alleys.push([m, z0, m, z1]); }
      else { const m = z0 + d * k; lots(x0, z0, x1, m - g / 2, [st[0], st[1], alley, st[3]], fn, max); lots(x0, m + g / 2, x1, z1, [st[0], st[1], st[2], alley], fn, max); if (alley) world.alleys.push([x0, m, x1, m]); }
    } else fn([x0, z0, x1, z1], st);
  }
  world.alleys = [];

  /* ---------- blocks ---------- */
  const style = (x, z) => x > -250 && x < 0 && z > -250 && z < 0 ? { n: 'night', h: () => 14 + r() * 22, kinds: [4, 4, 3, 0, 5], neon: .95, max: 21 }
    : x > 0 && x < 260 && z < 0 && z > -250 ? { n: 'office', h: () => 34 + r() * r() * 90, kinds: [0, 1, 1, 0, 5], neon: .35, max: 40 }
    : Math.abs(x) > 250 || z < -240 ? { n: 'home', h: () => 8 + r() * 15 + (r() < .1 ? 25 : 0), kinds: [2, 2, 5, 3, 4], neon: .22, max: 20 }
    : z > 240 ? { n: 'bay', h: () => 12 + r() * 34, kinds: [0, 1, 2, 5], neon: .25, max: 34 } : { n: 'town', h: () => 14 + r() * 30, kinds: [0, 3, 4, 5, 2], neon: .6, max: 26 };
  for (let i = 0; i < XS.length - 1; i++) { for (let j = 0; j < ZS.length - 1; j++) {
    const x0 = XS[i].p + XS[i].w / 2, x1 = XS[i + 1].p - XS[i + 1].w / 2, z0 = ZS[j].p + ZS[j].w / 2, z1 = ZS[j + 1].p - ZS[j + 1].w / 2, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, S = style(cx, cz);
    const blk = { x0, x1, z0, z1, n: S.n }; world.blocks.push(blk); slab.flat(x0, z0, x1, z1, KERB, 3.2, 1); B.box(cx, KERB / 2 - .012, cz, x1 - x0 + .24, KERB, z1 - z0 + .24, '#8f8f8b', 0, 0, 0b110011);
    const sw = 4, kind = () => r.pick(S.kinds), put = (R, st) => building(R, S.h(), kind(), st, S.neon);
    if (cx > 110 && cx < 250 && cz > 0 && cz < 120) { blk.n = 'tower'; towerPlaza(blk); }
    else if (cx > 0 && cx < 110 && cz > 120 && cz < 240) { blk.n = 'park'; park(blk); }
    else if (RAIL > z0 && RAIL < z1) { lots(x0 + sw, z0 + sw, x1 - sw, RAIL - 7, [1, 1, 0, 1], put, S.max); lots(x0 + sw, RAIL + 7, x1 - sw, z1 - sw, [1, 1, 1, 0], put, S.max); }
    else if ((XS[i].p === 0 || XS[i + 1].p === 0) && (ZS[j].p === 0 || ZS[j + 1].p === 0)) { // the four corners of the scramble
      const w = 27, a = XS[i].p === 0, b = ZS[j].p === 0, L = a ? x0 + sw : x1 - sw - w, M = b ? z0 + sw : z1 - sw - w, R = [L, M, L + w, M + w], h = 38 + r() * 26, k = [1, 0, 3, 5][(a ? 1 : 0) + (b ? 2 : 0)];
      building(R, h, k, [!a, a, !b, b].map(v => !v ? 0 : 1).map((v, s) => [a ? 0 : 1, a ? 1 : 0, b ? 0 : 1, b ? 1 : 0][s]), 1);
      const sx = a ? 1 : 0, sz = b ? 3 : 2, y = 11 + r() * 4; screen.wall(sx, [R[0] - .5, R[1] + 2, R[2] + .5, R[3] - 2], y, y + 11.5, [0, 0, 1, 1], r.int(6) / 8 + .02); screen.wall(sz, [R[0] + 2, R[1] - .5, R[2] - 2, R[3] + .5], y, y + 11.5, [0, 0, 1, 1], r.int(6) / 8 + .02);
      B.box(a ? R[0] - .22 : R[2] + .22, y + 5.75, M + w / 2, .4, 12.3, w - 3.4, '#14161a'); B.box(L + w / 2, y + 5.75, b ? R[1] - .22 : R[3] + .22, w - 3.4, 12.3, .4, '#14161a');
      light(a ? R[0] - 9 : R[2] + 9, M + w / 2, 34, '#8ab4ff', .5); light(L + w / 2, b ? R[1] - 9 : R[3] + 9, 34, '#ff8ab0', .45);
      const g = .6; if (a) lots(L + w + g, z0 + sw, x1 - sw, z1 - sw, [1, 0, 1, 1], put, S.max); else lots(x0 + sw, z0 + sw, L - g, z1 - sw, [0, 1, 1, 1], put, S.max); if (b) lots(L, M + w + g, L + w, z1 - sw, [!a, a, 1, 0], put, S.max); else lots(L, z0 + sw, L + w, M - g, [!a, a, 0, 1], put, S.max);
    } else lots(x0 + sw, z0 + sw, x1 - sw, z1 - sw, [1, 1, 1, 1], put, S.max);
    // kerbside furniture
    const per = [[x0, z0, x1, z0, 0, -1, ZS[j].w], [x1, z0, x1, z1, 1, 0, XS[i + 1].w], [x1, z1, x0, z1, 0, 1, ZS[j + 1].w], [x0, z1, x0, z0, -1, 0, XS[i].w]];
    for (const [ax, az, bx, bz, nx, nz, rw] of per) {
      const L = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / L, dz = (bz - az) / L, major = rw >= 20, yaw = Math.atan2(-nz, nx);
      const at = (s, inn) => [ax + dx * s - nx * inn, az + dz * s - nz * inn], step = major ? 27 : 31; let prev = null;
      for (let s = 13; s < L - 9; s += step) { const [x, z] = at(s, .75), e = ex.near(x, z); if (e && Math.abs(e.lat) < 8) continue; if (blk.n === 'park' && Math.abs(x - 55) < 9) continue;
        if (major) { prop('lamp', x, z, yaw); light(x + nx * 2.2, z + nz * 2.2, 19, S.n === 'office' ? '#ffe6c4' : '#ffcf95', .62); world.props.at(-1).glow = world.lamps.length / 3; world.lamps.push(x + nx * 2.1, 7.9, z + nz * 2.1); }
        else { prop('pole', x, z, yaw); light(x + nx * 1.2, z + nz * 1.2, 14, '#e6f0ff', .46); world.props.at(-1).glow = world.lamps.length / 3; world.lamps.push(x + nx * 1.25, 5.5, z + nz * 1.25); if (prev) for (const [h, o] of [[8.6, -.7], [8.6, 0], [8.6, .7], [7.3, .1], [7.0, .1]]) for (let q = 0; q < 6; q++) { const p = t => [prev[0] + (x - prev[0]) * t + nx * o, h - 4 * t * (1 - t) * .8, prev[1] + (z - prev[1]) * t + nz * o]; wires.push(...p(q / 6), ...p((q + 1) / 6)); } prev = [x, z]; }
        if (major && blk.n !== 'park') { const t = at(s + step / 2, 1.0); if (s + step / 2 < L - 9 && !(ex.near(...t) && Math.abs(ex.near(...t).lat) < 9)) prop('tree', t[0], t[1], r() * 6, { s: .8 + r() * .4 }); }
      }
      if (rw >= 28) for (let s = 6; s < L - 4; s += 2.2) if (s % 27 > 3 && r() < .5 && L - s > 8 && s > 8) { const [x, z] = at(s, .35), e = ex.near(x, z); if (!e || Math.abs(e.lat) > 8) prop('bollard', x, z, yaw); }
    }
  } if (i % 2) await tick(i / 8); }

  // light is blocked near walls: blurred footprints, multiplied together
  ax2.globalCompositeOperation = 'multiply'; ax2.shadowColor = 'rgba(105,255,255,1)'; ax2.shadowBlur = 5.5 * K2; ax2.shadowOffsetX = LS * 2; ax2.fillStyle = '#000'; ax2.beginPath(); for (const b of world.all) if (b.top > 4) ax2.rect(T2(b.x - b.hl) - LS * 2, T2(b.z - b.hw), b.hl * 2 * K2, b.hw * 2 * K2); ax2.fill(); ax2.shadowColor = 'transparent'; ax2.globalCompositeOperation = 'lighter';
  const wear = (vert, l, q) => { for (const o of [-.75, .75]) { ax2.fillStyle = 'rgba(0,150,0,1)'; const w = .62; vert ? ax2.fillRect(T2(l + q + o - w / 2), T2(-490), w * K2, 975 * K2) : ax2.fillRect(T2(-510), T2(l + q + o - w / 2), 1020 * K2, w * K2); } };
  for (const L of XS) for (const q of lanesFor(L.w)) { wear(true, L.p, q); wear(true, L.p, -q); } for (const L of ZS) for (const q of lanesFor(L.w)) { wear(false, L.p, q); wear(false, L.p, -q); }
  for (let i = 0; i < 520; i++) { const v = r() < .5, L = r.pick(v ? XS : ZS), q = (r() - .5) * L.w * .8, p = r.range(-480, 470), a = 1.4 + r() * 2.4, b = 2 + r() * 12; ax2.fillStyle = `rgba(0,0,${90 + r() * 150 | 0},1)`; v ? ax2.fillRect(T2(L.p + q), T2(p), a * K2, b * K2) : ax2.fillRect(T2(p), T2(L.p + q), b * K2, a * K2); }

  /* ---------- special places ---------- */
  function towerPlaza(b) {
    const cx = (b.x0 + b.x1) / 2 - 8, cz = (b.z0 + b.z1) / 2, H = 172, hw = y => 3 + 21 * Math.pow(1 - y / H, 2.1), V = (x, y, z) => new THREE.Vector3(cx + x, y, cz + z), lv = [0, 12, 25, 39, 52, 64, 75, 86, 96, 106, 116, 126, 136, 146, 156]; world.tower = { x: cx, z: cz };
    for (let k = 0; k < lv.length - 1; k++) { const y0 = lv[k], y1 = lv[k + 1], a = hw(y0), c = hw(y1), C = (k >> 1) % 2 ? '#f3ece2' : '#e2401c', g = k > 9 ? .75 : .42, t = Math.max(.35, 1.3 - k * .08);
      for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) B.beam(V(a * sx, y0, a * sz), V(c * sx, y1, c * sz), t, C, g);
      for (let s = 0; s < 4; s++) { const P = (h, y, u) => s === 0 ? V(h, y, h * u) : s === 1 ? V(-h, y, h * u) : s === 2 ? V(h * u, y, h) : V(h * u, y, -h); B.beam(P(c, y1, -1), P(c, y1, 1), t * .5, C, g); if (k) { B.beam(P(a, y0, -1), P(c, y1, 1), t * .36, C, g); B.beam(P(a, y0, 1), P(c, y1, -1), t * .36, C, g); } else { B.beam(P(a, y0, -.95), P(c, y1, -.3), t * .5, C, g); B.beam(P(a, y0, .95), P(c, y1, .3), t * .5, C, g); } } }
    for (const [y, s, h] of [[66, 17, 6], [128, 8, 4]]) { B.box(cx, y, cz, s, h, s, '#e9e6df', .25); B.box(cx, y, cz, s + .1, h * .4, s + .1, '#ffe6b0', 2.2); }
    B.box(cx, 164, cz, 1.2, 18, 1.2, '#e2401c', .6); B.box(cx, 180, cz, .5, 16, .5, '#f3ece2', .6); reds.push(cx, 188.5, cz, cx, 128, cz + 5);
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { solid(cx + sx * 24 - 2, cz + sz * 24 - 2, cx + sx * 24 + 2, cz + sz * 24 + 2, 10); B.box(cx + sx * 24, .8, cz + sz * 24, 4, 1.6, 4, '#8d8b86'); light(cx + sx * 24, cz + sz * 24, 26, '#ff8a3c', .75); }
    light(cx, cz, 60, '#ff7a30', .55); building([cx - 9, cz - 9, cx + 9, cz + 9], 11, 1, [1, 1, 1, 1], .3);
    for (let a = 0; a < 26; a++) { const t = a / 26 * 6.283, x = cx + Math.cos(t) * 41, z = cz + Math.sin(t) * 41; if (x > b.x0 + 3 && x < b.x1 - 3 && z > b.z0 + 3 && z < b.z1 - 3) prop('tree', x, z, t, { s: 1, lit: 1 }); }
  }
  function park(b) {
    grass.flat(b.x0 + 4, b.z0 + 4, b.x1 - 4, b.z1 - 4, KERB + .015, 6, 1); const cx = (b.x0 + b.x1) / 2, L = '#c5311c';
    slab.flat(cx - 5, b.z0, cx + 5, b.z1 - 30, KERB + .03, 3.2, .95); slab.flat(b.x0, 176, b.x1, 184, KERB + .028, 3.2, .95);
    for (let i = 0; i < 9; i++) { const z = b.z0 + 6 + i * 5.2, h = i ? 5.4 : 8, w = i ? 4.4 : 6; for (const s of [-1, 1]) { B.geo(new THREE.CylinderGeometry(i ? .2 : .32, i ? .24 : .38, h, 12), L, .22, xf(cx + s * w, h / 2 + KERB, z)); solid(cx + s * w - .25, z - .25, cx + s * w + .25, z + .25, h); } B.box(cx, h - .2, z, w * 2 + 2.6, .42, .5, L, .25); B.box(cx, h + .12, z, w * 2 + 3.0, .2, .62, '#17181a'); B.box(cx, h - 1.3, z, w * 2 + .6, .3, .3, L, .22); light(cx, z, 11, '#ff6a3a', .42); if (i % 2) for (const s of [-1, 1]) prop('lantern', cx + s * (w - .9), z + 2, 0); }
    const z = b.z1 - 24; solid(cx - 9, z - 6, cx + 9, z + 6, 9); B.box(cx, .7, z, 21, 1.2, 15, '#77746c'); B.box(cx, 3.2, z, 16, 4, 10, '#7c3a22', .05); for (let i = -3; i <= 3; i++) { B.box(cx + i * 2.5, 3.2, z - 5.6, .35, 4.2, .35, L, .3); if (i < 3) B.box(cx + i * 2.5 + 1.25, 3.0, z - 5.05, 1.9, 3.0, .1, '#ffdf9c', 1.1); }
    const roof = new THREE.CylinderGeometry(4.5, 14.5, 4.2, 4, 1); roof.rotateY(Math.PI / 4); roof.scale(1, 1, .72); B.geo(roof, '#28352f', 0, xf(cx, 7.3, z)); B.box(cx, 9.6, z, 8, .5, .8, '#c9a24a', .2); light(cx, z - 9, 24, '#ffb866', .8);
    for (let i = 0; i < 46; i++) { const x = r.range(b.x0 + 7, b.x1 - 7), q = r.range(b.z0 + 8, b.z1 - 8); if (Math.abs(x - cx) < 13 || Math.abs(q - 180) < 6) continue; prop('sakura', x, q, r() * 6, { s: .8 + r() * .7 }); if (i % 4 === 0) light(x, q, 12, '#ffb0c8', .5); }
  }

  /* ---------- roads ---------- */
  const Y = .012, W = [.80, .80, .76], YL = [.85, .55, .10];
  const strip = (x0, z0, x1, z1, c = W) => mark.quad([[Math.min(x0, x1), Y, Math.max(z0, z1)], [Math.max(x0, x1), Y, Math.max(z0, z1)], [Math.max(x0, x1), Y, Math.min(z0, z1)], [Math.min(x0, x1), Y, Math.min(z0, z1)]], [0, 1, 0], 0, 0, 1, 1, c);
  const road = (vert, line, a, b) => { // one stretch between crossings; p along, q across
    const S = (p0, q0, p1, q1, c) => vert ? strip(line.p + q0, p0, line.p + q1, p1, c) : strip(p0, line.p + q0, p1, line.p + q1, c), w = line.w, L = lanesFor(w);
    if (w >= 34) { for (const s of [-1, 1]) S(a, s * 7.4 - .08, b, s * 7.4 + .08); } else if (w >= 20) for (const s of [-1, 1]) S(a, s * .16 - .06, b, s * .16 + .06, YL);
    const dash = (q, c) => { for (let p = a + 2; p < b - 5; p += 10) S(p, q - .07, p + 5, q + .07, c); };
    if (w < 20) dash(0, W); for (let i = 0; i < L.length - 1; i++) for (const s of [-1, 1]) dash(s * (L[i] + L[i + 1]) / 2, W);
    for (const s of [-1, 1]) S(a - 3, s * (w / 2 - .75) - .06, b + 3, s * (w / 2 - .75) + .06);
    // stop line (keep left) and zebra
    for (const [p, d] of [[a, -1], [b, 1]]) { const side = vert ? d : -d; S(p - .2, side * .3, p + .2, side * (w / 2 - .9)); for (let q = -w / 2 + .8; q < w / 2 - .8; q += .95) S(p + d * 1.2, q, p + d * 4.4, q + .48); }
    if (w < 16) for (const [p, d] of [[a + 7, -1], [b - 7, 1]]) { const q = (vert ? d : -d) * w / 4, P = [[-.7, -2.4], [.7, -2.4], [.7, 2.4], [-.7, 2.4]].map(([u, v]) => vert ? [line.p + q + u * -d * -1, Y + .004, p + v * d * -1 * -1] : [p + v * d, Y + .004, line.p + q + u * d]); vert && P.reverse(); dec.quad(vert ? [P[3], P[2], P[1], P[0]] : P, [0, 1, 0], 0, .66, .25, 1); }
    if (r() < .8) { const p = a + (b - a) * r(), q = (r() - .5) * w * .5, x = vert ? line.p + q : p, z = vert ? p : line.p + q; dec.quad([[x - .45, Y, z + .45], [x + .45, Y, z + .45], [x + .45, Y, z - .45], [x - .45, Y, z - .45]], [0, 1, 0], .52, .52, .98, .98); }
  };
  for (let i = 0; i < XS.length; i++) for (let j = 0; j < ZS.length; j++) {
    if (i < XS.length - 1) road(false, ZS[j], XS[i].p + XS[i].w / 2 + 5, XS[i + 1].p - XS[i + 1].w / 2 - 5); if (j < ZS.length - 1) road(true, XS[i], ZS[j].p + ZS[j].w / 2 + 5, ZS[j + 1].p - ZS[j + 1].w / 2 - 5);
    const hx = XS[i].w / 2, hz = ZS[j].w / 2; light(XS[i].p, ZS[j].p, 17 + (hx + hz) * .7, '#ffd9ac', .44); world.nodes.push({ i, j, x: XS[i].p, z: ZS[j].p, hx, hz, off: ((i * 7 + j * 11) % 5) * 5 });
    for (const [sx, sz, yaw] of [[1, -1, 0], [-1, 1, Math.PI], [-1, -1, Math.PI / 2], [1, 1, -Math.PI / 2]]) { // left-hand far corners
      const x = XS[i].p + sx * (hx + .6), z = ZS[j].p + sz * (hz + .6); if (Math.abs(x) > 505 || Math.abs(z) > 484) continue; const e = ex.near(x, z); if (e && Math.abs(e.lat) < 7.5) continue; prop('signal', x, z, yaw, { axis: yaw === 0 || yaw === Math.PI ? 'x' : 'z', node: world.nodes.length - 1 }); }
  }
  for (const s of [-1, 1]) for (let q = -9; q < 9; q += 1.05) { // scramble diagonals
    const c = Math.SQRT1_2, P = (u, v) => [(u * c - v * c * s) * 1, Y + .003, (u * c * s + v * c)]; const P4 = [P(q, 2.2), P(q + .5, 2.2), P(q + .5, -2.2), P(q, -2.2)]; mark.quad(P4, [0, 1, 0], 0, 0, 1, 1, W); }

  /* ---------- elevated loop mesh ---------- */
  const deck = new Tex(), S = ex.S, hw = ex.hw; let lastPier = 0;
  for (let i = 0; i < S.length - 1; i++) {
    const a = S[i], b = S[i + 1], p = (o, q, y) => [o.x - o.tz * q, o.h + y, o.z + o.tx * q], rN = [-a.tz, 0, a.tx], lN = [a.tz, 0, -a.tx];
    deck.quad([p(a, hw, .02), p(b, hw, .02), p(b, -hw, .02), p(a, -hw, .02)], [0, 1, 0], hw, a.s, hw, b.s); const n = deck.u.length; deck.u[n - 8] = hw; deck.u[n - 7] = a.s; deck.u[n - 6] = hw; deck.u[n - 5] = b.s; deck.u[n - 4] = -hw; deck.u[n - 3] = b.s; deck.u[n - 2] = -hw; deck.u[n - 1] = a.s;
    const m = (q0, q1, c) => mark.quad([p(a, q1, .035), p(b, q1, .035), p(b, q0, .035), p(a, q0, .035)], [0, 1, 0], 0, 0, 1, 1, c); m(-.17, -.07, YL); m(.07, .17, YL); m(-5.9, -5.78, W); m(5.78, 5.9, W); if (i % 4 < 2) { m(-3.1, -2.96, W); m(2.96, 3.1, W); }
    const wallOn = Math.min(a.s, ex.len - a.s) > 9;
    if (wallOn) for (const s of [-1, 1]) {
      const q = s * hw, o = s * (hw + .35), N = s > 0 ? rN : lN, I = s > 0 ? lN : rN, dn = o1 => o1.h < 5 ? -o1.h : -1.3, O = s > 0 ? [a, b] : [b, a];
      D.quad([p(O[1], q, 0), p(O[0], q, 0), p(O[0], q, .95), p(O[1], q, .95)], I, 0, 0, 1, 1, .62); D.quad([p(O[0], o, dn(O[0])), p(O[1], o, dn(O[1])), p(O[1], o, .95), p(O[0], o, .95)], N, 0, 0, 1, 1, .55); D.quad([p(O[0], o, .95), p(O[1], o, .95), p(O[1], q, .95), p(O[0], q, .95)], [0, 1, 0], 0, 0, 1, 1, .7);
      if (i % 3 === 0) { const c = p(a, s * (hw - .04), .62); B.box(c[0], c[1], c[2], .5, .10, .06, i % 2 ? '#ffb347' : '#ff8a2a', 3, a.a); }
    }
    if (a.h > 3) { D.quad([p(a, -hw - .35, -1.3), p(b, -hw - .35, -1.3), p(b, hw + .35, -1.3), p(a, hw + .35, -1.3)], [0, -1, 0], 0, 0, 1, 1, .38); }
    if (a.h > 5 && a.s - lastPier > 27 && !XS.some(l => Math.abs(a.x - l.p) < l.w / 2 + 4 && Math.abs(Math.abs(a.x) - 250) > 25) && !ZS.some(l => Math.abs(a.z - l.p) < l.w / 2 + 4 && Math.abs(Math.abs(a.z) - 240) > 25) && Math.abs(a.z - RAIL) > 8) { lastPier = a.s; B.box(a.x, (a.h - 1.3) / 2, a.z, 2.2, a.h - 1.3, 2.4, '#74736f', 0, a.a, 0b110011); B.box(a.x, a.h - 2.0, a.z, 2.4, 1.5, 11.5, '#7b7a76', 0, a.a); solid(a.x - 1.25, a.z - 1.25, a.x + 1.25, a.z + 1.25, a.h - 1.5); }
    if (i % 10 === 0 && wallOn) { const s = i % 20 ? 1 : -1, c = p(a, s * (hw + .2), 0); B.box(c[0], a.h + 4, c[2], .14, 8, .14, '#8d9194'); const t = p(a, s * (hw - 1.2), 7.9); B.box(t[0], t[1], t[2], .22, .1, 1.1, '#ffd9a0', 9, a.a); B.box((c[0] + t[0]) / 2, a.h + 8, (c[2] + t[2]) / 2, .1, .1, 1.6, '#8d9194', 0, a.a); world.lamps.push(t[0], t[1] - .1, t[2]); }
    if (i % 110 === 45) { const id = (i / 110 | 0) % 3, uv = [(id % 2) / 2, id < 2 ? .5 : 0, (id % 2) / 2 + .5, id < 2 ? 1 : .5], y = 5.4; for (const [d, q0, q1] of [[-1, -6, -.4], [1, 6, .4]]) { const N = [a.tx * -d * -1 * -1, 0, a.tz * -d * -1 * -1]; rsign.quad([p(a, q0, y), p(a, q1, y), p(a, q1, y + 2.8), p(a, q0, y + 2.8)], N, ...uv); } B.box(a.x, a.h + y + 3, a.z, .2, .2, 14, '#9a9da0', 0, a.a); for (const s of [-1, 1]) { const c = p(a, s * (hw + .2), 0); B.box(c[0], a.h + 4.2, c[2], .25, 8.4, .25, '#9a9da0', 0, a.a); } }
  }
  /* ---------- rail viaduct ---------- */
  for (let x = -520; x < 520; x += 20) { B.box(x + 10, 6.4, RAIL, 20, 1.2, 9, '#6f706d', 0, 0, 0b111111); for (const s of [-1, 1]) B.box(x + 10, 7.5, RAIL + s * 4.4, 20, 1.1, .25, '#85867f'); if (!XS.some(l => Math.abs(x - l.p) < l.w / 2 + 2)) for (const s of [-1, 1]) { B.box(x, 2.9, RAIL + s * 3, 1.3, 5.8, 1.3, '#6b6c69'); solid(x - .7, RAIL + s * 3 - .7, x + .7, RAIL + s * 3 + .7, 6); } if (x % 40 === 0) { B.box(x, 10.5, RAIL - 4.2, .2, 7, .2, '#7b7f83'); B.box(x, 13.6, RAIL - 1.5, .12, .12, 6, '#7b7f83'); } for (const s of [-2.6, -1.5, 1.5, 2.6]) B.box(x + 10, 7.08, RAIL + s, 20, .14, .1, '#9a8d80'); }
  wires.push(-520, 13, RAIL - 2, 520, 13, RAIL - 2, -520, 13, RAIL + 2, 520, 13, RAIL + 2);
  const train = new Builder(); for (let c = 0; c < 6; c++) { const x = c * 20.4; train.box(x, 2.1, 0, 20, 2.9, 2.9, '#c9ced2'); train.box(x, 1.25, 0, 20.02, .35, 2.94, '#2f8f5b', .2); for (let w = 0; w < 7; w++) train.box(x - 8.1 + w * 2.7, 2.4, 0, 2.0, 1.0, 2.96, '#fff1d2', 1.5); train.box(x, 3.7, 0, 16, .4, 2, '#8b8f92'); } train.box(112.1, 2.4, 0, .1, 1.1, 2.4, '#0a0d10'); for (const s of [-1, 1]) train.box(112.2, 1.3, s, .1, .25, .4, '#fff', 8);

  /* ---------- edges, bay and distance ---------- */
  const edge = (x0, z0, x1, z1, st) => lots(x0, z0, x1, z1, st, (R, s) => building(R, 14 + r() * 38, r.int(6), s, .3), 32);
  slab.flat(-560, -540, 560, -490, KERB, 3.2); slab.flat(-560, -490, -510, 560, KERB, 3.2); slab.flat(510, -490, 560, 560, KERB, 3.2); for (const s of [-1, 1]) slab.flat(s < 0 ? -510 : 7.4, 482, s < 0 ? -7.4 : 510, 494, KERB, 3.2); // the bridge leaves through the gap
  edge(-540, -524, 540, -494, [0, 0, 1, 0]); edge(-542, -490, -514, 482, [1, 0, 0, 0]); edge(514, -490, 542, 482, [0, 1, 0, 0]);
  solid(-560, -500, 560, -493, 99, -9); solid(-520, -500, -513.5, 500, 99, -9); solid(513.5, -500, 520, 500, 99, -9); solid(-520, 493, -7.5, 499, 99, -9); solid(7.5, 493, 520, 499, 99, -9);
  for (let x = -508; x < 508; x += 4) if (Math.abs(x) > 8) { B.box(x, .7, 493, .1, 1.15, .1, '#8b9094'); } for (const y of [.75, 1.25]) for (const s of [-1, 1]) B.box(s * 259, y, 493, 502, .06, .06, '#9ba0a4'); for (const s of [-1, 1]) B.box(s * 279, -1, 494.3, 543, 2.3, .6, '#5b5c5a'); for (let x = -490; x < 500; x += 26) { if (Math.abs(x) < 12) continue; prop('lamp', x, 491.5, Math.PI / 2); world.props.at(-1).glow = world.lamps.length / 3; light(x, 488, 19, '#ffd7a8', .55); world.lamps.push(x, 7.9, 489.4); if (x % 52) prop('tree', x + 13, 489.5, x, { s: .9 }); }
  const far = new Tex(); for (let i = 0; i < 420; i++) { const a = r() * 6.283, d = 660 + r() * 640; let x = Math.cos(a) * d, z = Math.sin(a) * d; if (z > 480 && Math.abs(x) < 700) z = 1790 + r() * 300; else if (z > 480 && z < 1050) z = 1050 + r() * 260; if (Math.abs(x) < 560 && z > -545 && z < 1040) continue; const w = 18 + r() * 30, h = 22 + r() * r() * 170, R = [x - w / 2, z - w / 2, x + w / 2, z + w / 2]; for (let s = 0; s < 4; s++) far.wall(s, R, -2, h, [r.int(8) / 8, r.int(8) / 8, r.int(8) / 8 + w / 26, h / 27], .7); if (h > 80) reds.push(x, h + 1, z); }

  /* ---------- traffic cones around a road-works bay ---------- */
  for (const [cx, cz, a] of [[-205, -7.5, 0], [180, 10, 0], [-255 + 18, 60, 1], [330, -132, 0]]) for (let i = 0; i < 9; i++) prop('cone', cx + (a ? 0 : i * 2.4), cz + (a ? i * 2.4 : 0), 0, { y: 0 });
  for (const [x0, z0, x1, z1] of world.alleys) { const L = Math.hypot(x1 - x0, z1 - z0), inside = style((x0 + x1) / 2, (z0 + z1) / 2).n === 'night'; for (let s = 4; s < L - 2; s += inside ? 7 : 14) { const x = x0 + (x1 - x0) * s / L, z = z0 + (z1 - z0) * s / L; light(x, z, 8, inside ? r.pick(['#ff5a4a', '#ffb060', '#ff7ab8']) : '#ffd9a8', .42); if (inside) for (let k = -2; k <= 2; k++) { const v = x0 === x1; B.box(x + (v ? k * 1.0 : 0), 4.4 - (4 - k * k) * .10, z + (v ? 0 : k * 1.0), .3, .42, .3, '#ff3a22', 2.6); } } }

  /* ---------- materials and meshes ---------- */
  const add = (g, m, parent = G, layer = 0) => { const o = new THREE.Mesh(g, m); o.matrixAutoUpdate = false; if (layer) { o.layers.set(1); o.receiveShadow = true; } else o.castShadow = o.receiveShadow = true; parent.add(o); return o; };
  const at = TX.asphalt(), pv = TX.paving(); await tick(1.02);
  const gp = new THREE.PlaneGeometry(1200, 1100, 1, 1); gp.rotateX(-Math.PI / 2); gp.translate(0, 0, -56); { const u = gp.attributes.uv, p = gp.attributes.position; for (let i = 0; i < 4; i++) u.setXY(i, p.getX(i) / 4, p.getZ(i) / 4); }
  add(gp, patch(new THREE.MeshStandardMaterial({ map: at.map, normalMap: at.normal, normalScale: new THREE.Vector2(.9, .9), color: '#a3a6ad', roughness: .82 }), { ground: true }), ground, 1);
  add(deck.build(), patch(new THREE.MeshStandardMaterial({ map: at.map, color: '#a3a6ad', roughness: .82 }), { ground: true, deck: true }), ground, 1);
  add(slab.build(), patch(new THREE.MeshStandardMaterial({ map: pv, vertexColors: true, color: '#9a9a9c', roughness: .85, polygonOffset: true, polygonOffsetFactor: 1 }), { ground: true }), ground, 1);
  add(grass.build(), patch(new THREE.MeshStandardMaterial({ map: at.map, color: '#5d9a52', roughness: 1 })), ground, 1);
  add(mark.build(), patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { ground: true }), ground, 1);
  add(dec.build(), patch(new THREE.MeshStandardMaterial({ map: TX.decals(), transparent: true, roughness: .7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, depthWrite: false })), ground, 1);
  const wg = new THREE.PlaneGeometry(3600, 2000); wg.rotateX(-Math.PI / 2); wg.translate(0, -1.6, 1494); add(wg, patch(new THREE.MeshStandardMaterial({ color: '#0a1220', roughness: .3 }), { water: true }), ground, 1);
  const fac = TX.facades(Q.tex); await tick(1.1); world.facadeMats = [];
  const fm = f => { const m = new THREE.MeshStandardMaterial({ map: f.map, emissiveMap: f.emissiveMap, emissive: '#ffffff', emissiveIntensity: 1.25, roughness: f.roughness, metalness: f.metalness, vertexColors: true }); m.userData.uniforms = { uRelief: { value: f.relief }, uRough: { value: f.roughness } }; patch(m, { facade: 1 }); world.facadeMats.push(m); return m; };
  fac.forEach((f, i) => add(F[i].build(), fm(f))); add(far.build(), fm(fac[0]));
  const sh = TX.shops(); add(shop.build(), world.shopMat = patch(new THREE.MeshStandardMaterial({ map: sh.map, emissiveMap: sh.emissiveMap, emissive: '#fff', emissiveIntensity: 1.45, roughness: .4, vertexColors: true }), { facade: 2 }));
  world.signMat = new THREE.MeshBasicMaterial({ map: TX.bladeSigns(), vertexColors: true, color: new THREE.Color(1.35, 1.35, 1.35) }); add(blade.build(), world.signMat);
  world.roadSignMat = new THREE.MeshBasicMaterial({ map: TX.roadSigns(), color: new THREE.Color(.85, .85, .85), side: THREE.DoubleSide }); add(rsign.build(), world.roadSignMat);
  add(screen.build(), new THREE.ShaderMaterial({ uniforms: { map: { value: TX.screens() }, uTime: U.uTime }, vertexShader: 'varying vec2 vUv; varying float vId; attribute vec3 color; void main(){vUv=uv; vId=floor(color.r*8.); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `uniform sampler2D map; uniform float uTime; varying vec2 vUv; varying float vId;
      vec3 ad(float n, vec2 u){ n=mod(n,6.); return texture2D(map, vec2((mod(n,3.)+clamp(u.x,.01,.99))/3., 1.-(floor(n/3.)+1.-clamp(u.y,.01,.99))/2.)).rgb; }
      void main(){ float t=uTime/5.+vId*1.37, n=floor(t)+vId, f=fract(t); float w=smoothstep(.88,1.,f); vec2 z=(vUv-.5)*(1.-.10*f)+.5; vec3 c=mix(ad(n,z), ad(n+1.,z), step(vUv.x, w*1.05-.02));
        vec2 d=abs(fract(vUv*vec2(160.,80.))-.5); float px=fwidth(vUv.x)*160.; c*=mix(smoothstep(.5,.2,max(d.x,d.y))*1.35,1.,clamp(px,0.,1.)); gl_FragColor=vec4(c*1.15,1.); }` }));
  world.propMat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .75 }), { glow: true });
  buildHill({ world, ground, group: G, light, prop, solid, add, asphalt: at, reds, chunkAt, Tex, Q }); await tick(1.12);
  add(B.build(), world.propMat); world.chunks = [...chunks.values()].map(b => { const m = add(b.build(), world.propMat); m.castShadow = false; m.geometry.computeBoundingSphere(); return m; }); add(D.build(), patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .8 })));
  const wgeo = new THREE.BufferGeometry(); wgeo.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3)); const wl = new THREE.LineSegments(wgeo, new THREE.LineBasicMaterial({ color: '#0b0c10' })); G.add(wl);
  world.train = new THREE.Mesh(train.build(), world.propMat); world.train.position.set(-900, 7, RAIL + 2); G.add(world.train);
  world.parked = []; for (const [vert, L] of [...XS.map(l => [1, l]), ...ZS.map(l => [0, l])]) { if (L.w !== 28 && L.w !== 30 && L.w !== 20) continue; if (Math.abs(L.p) > 470) continue; const o = L.w / 2 - 1.25, cross = vert ? ZS : XS; for (let k = 0; k < cross.length - 1; k++) { const a = cross[k].p + cross[k].w / 2 + 16, b = cross[k + 1].p - cross[k + 1].w / 2 - 16; for (const sd of [-1, 1]) for (let p = a; p < b; p += 6.4 + r() * 2) if (r() < .42 && !(Math.abs(p) < 72 && !vert) && !(vert && Math.abs(p - RAIL) < 9)) world.parked.push(vert ? { x: L.p + sd * o, z: p, yaw: sd < 0 ? Math.PI / 2 : -Math.PI / 2 } : { x: p, z: L.p + sd * o, yaw: sd < 0 ? 0 : Math.PI }); } }
  world.parked.push(...world.hillCars);
  // aircraft warning lights and lamp glows
  const halo = world.halo = TX.halo(), pts = (arr, color, size, k) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); const m = new THREE.PointsMaterial({ map: halo, color: new THREE.Color(color).multiplyScalar(k), size, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }); const p = new THREE.Points(g, m); G.add(p); return p; };
  world.reds = pts(reds, '#ff2010', 7, 2); world.glows = pts(world.lamps, '#ffd9a6', 3.4, .9);
  const lt = new THREE.CanvasTexture(lc); lt.flipY = false; lt.colorSpace = THREE.NoColorSpace; const at2 = new THREE.CanvasTexture(ac); at2.flipY = false; at2.colorSpace = THREE.NoColorSpace; at2.anisotropy = 8; U.uMap2.value = at2; U.uLM.value = lt; U.uLMSize.value = SIZE; U.uNoise.value = TX.noise();

  /* ---------- queries ---------- */
  world.height = (x, z, y) => { const u = world.hill.height(x, z); if (u !== null) return u; const e = ex.near(x, z); if (e && Math.abs(e.lat) <= hw + .3 && e.h > .02 && e.h <= y + .8) return e.h + .02; return world.onBlock(x, z) ? KERB : 0; };
  const cuts = (L, p) => { for (let i = 0; i < L.length; i++) if (Math.abs(p - L[i].p) < L[i].w / 2) return true; return false; };
  world.onBlock = (x, z) => !(cuts(XS, x) || cuts(ZS, z)) || z > 482 || z < -490 || Math.abs(x) > 510;
  world.group = G; world.ground = ground;
  return world;
}
