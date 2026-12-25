import * as THREE from 'three';
import { rng, clamp, smooth, patch, U, Builder, xf } from './util.js';

/* Across the bay: a lit bridge at the end of the central avenue, a wooded hill,
 * a tight hairpin road up its west side, a fast one down the east side, an open
 * circle at the foot and a lookout at the top. The hill is shaped around its roads. */
const HUB = { x: 0, z: 957, r: 44, h: 8 }, TOP = { x: 40, z: 1432, r: 42, h: 98 }, SEA = -1.6;
const WEST = [[-20, 962], [-90, 985], [-185, 1000], [-275, 1022], [-316, 1058], [-272, 1090], [-180, 1080], [-85, 1072], [-38, 1106], [-82, 1142], [-175, 1146], [-262, 1160], [-306, 1197], [-262, 1232], [-170, 1222], [-85, 1214], [-40, 1250], [-88, 1286], [-180, 1290], [-268, 1312], [-306, 1366], [-262, 1424], [-180, 1428], [-110, 1408], [-40, 1422], [20, 1432]];
const EAST = [[60, 1432], [140, 1452], [230, 1436], [312, 1382], [346, 1300], [306, 1226], [222, 1200], [150, 1166], [140, 1104], [196, 1066], [282, 1066], [338, 1022], [304, 966], [214, 944], [120, 962], [20, 957]];
// flicks added to the straights: from, to (metres along the road) and how far the road swings, right first and then left
const WEST_S = [[70, 240, 9], [396, 544, 8], [712, 890, 9.5], [1304, 1452, 8]], EAST_S = [[110, 310, 11], [466, 602, 7]];
const line = pts => { const c = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], 0, p[1])), false, 'centripetal'); c.arcLengthDivisions = 1600; return c; };
/** The same road with the flicks worked in. */
const flick = (pts, list) => { const c = line(pts), len = c.getLength(), n = Math.round(len / 7), P = c.getSpacedPoints(n); return P.map((p, i) => { const a = P[Math.max(0, i - 1)], b = P[Math.min(n, i + 1)], l = Math.hypot(b.x - a.x, b.z - a.z), s = i / n * len; let q = 0; for (const [s0, s1, A] of list) if (s > s0 && s < s1) { const t = (s - s0) / (s1 - s0) * 6.28319; q = A * Math.sin(t) * (1 - Math.cos(t)) / 1.3; } return [p.x - (b.z - a.z) / l * q, p.z + (b.x - a.x) / l * q]; }); };

/** A road drawn through points: samples with heading, height and distance, and a quick nearest-point lookup. */
class Path {
  constructor(pts, hw, height, step = 2) {
    const c = line(pts), len = c.getLength(), n = Math.round(len / step), P = c.getSpacedPoints(n);
    this.hw = hw; this.len = len; this.S = P.map((p, i) => { const a = P[Math.max(0, i - 1)], b = P[Math.min(n, i + 1)], l = Math.hypot(b.x - a.x, b.z - a.z), s = i / n * len; return { i, s, x: p.x, z: p.z, tx: (b.x - a.x) / l, tz: (b.z - a.z) / l, a: Math.atan2(a.z - b.z, b.x - a.x), h: height(s, len, p) }; });
    this.S.forEach((p, i) => { const a = this.S[Math.max(0, i - 3)], b = this.S[Math.min(n, i + 3)]; p.k = Math.atan2(a.tx * b.tz - a.tz * b.tx, a.tx * b.tx + a.tz * b.tz) / (b.s - a.s); p.g = (b.h - a.h) / (b.s - a.s); }); // bend (right positive) and slope
    this.grid = new Map(); for (const p of this.S) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const k = this.key(p.x + i * 12, p.z + j * 12); if (!this.grid.has(k)) this.grid.set(k, []); this.grid.get(k).push(p); }
  }
  key(x, z) { return Math.floor(x / 12) * 4096 + Math.floor(z / 12); }
  near(x, z) {
    const L = this.grid.get(this.key(x, z)); if (!L) return null; let b = null, bd = 1e9; for (const p of L) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; b = p; } }
    const dx = x - b.x, dz = z - b.z, al = dx * b.tx + dz * b.tz, last = this.S.length - 1; if ((b.i === 0 && al < -.6) || (b.i === last && al > .6)) return null;
    return { lat: -dx * b.tz + dz * b.tx, h: b.h + b.g * clamp(al, -2, 2), s: b.s + al, tx: b.tx, tz: b.tz, a: b.a, p: b };
  }
  at(p, q, y = 0) { return [p.x - p.tz * q, p.h + y, p.z + p.tx * q]; }
}
/** Even slope with gentle ends, level where it meets the open spaces. */
const climb = (h0, h1) => (s, len) => { len -= 92; s = clamp(s - 46, 0, len); const L = 60, f = s < L ? s * s / (2 * L) : s > len - L ? len - L - (len - s) ** 2 / (2 * L) : s - L / 2; return h0 + (h1 - h0) * f / (len - L); };

export function buildHill({ world, ground, group, light, prop, solid, add, asphalt, reds, chunkAt, Tex, Q }) {
  const r = rng(77), bridge = new Path([[0, 476], [0, 620], [0, 780], [0, 926]], 7, (s, l, p) => 13 * smooth(486, 672, p.z) - 5 * smooth(752, 912, p.z)), west = new Path(flick(WEST, WEST_S), 6.6, climb(HUB.h, TOP.h)), east = new Path(flick(EAST, EAST_S), 7.4, climb(TOP.h, HUB.h)), roads = [bridge, west, east], discs = [HUB, TOP], island = { x: HUB.x, z: HUB.z, r: 8.5 };
  /** The nearest edge of what can be driven on: d is negative inside, (nx, nz) points back in. */
  const out = (x, z, skip) => {
    let b = null; for (const R of roads) { if (R === skip) continue; const e = R.near(x, z); if (!e) continue; const d = Math.abs(e.lat) - R.hw; if (!b || d < b.d) { const k = e.lat > 0 ? -1 : 1; b = { d, nx: -e.tz * k, nz: e.tx * k, h: e.h, e, road: R }; } }
    for (const D of discs) { if (D === skip) continue; const dx = D.x - x, dz = D.z - z, l = Math.hypot(dx, dz) || 1, d = l - D.r; if (d < 14 && (!b || d < b.d)) b = { d, nx: dx / l, nz: dz / l, h: D.h, disc: D }; } return b;
  };

  /* ---------- the shape of the ground ---------- */
  const X0 = -540, Z0 = 850, C = 6, NX = 181, NZ = 146, H = new Float32Array(NX * NZ), E = new Float32Array(NX * NZ), pts = []; for (const R of [west, east]) for (let i = 0; i < R.S.length; i += 6) pts.push([R.S[i].x, R.S[i].z, R.S[i].h]); for (const D of discs) for (let i = 0; i < 12; i++) pts.push([D.x + Math.cos(i * .5236) * D.r, D.z + Math.sin(i * .5236) * D.r, D.h]);
  const sight = (x, z) => 96 - (1390 - z) * .14 + Math.max(0, Math.abs(x - TOP.x) - 110 - (1390 - z) * 1.2) * .5; // nothing rises above this, so the lookout sees the city
  const wave = (x, z) => Math.sin(x * .021 + 1.3) * Math.cos(z * .024) + .6 * Math.sin(x * .047 + z * .031) + .35 * Math.sin(x * .083 - z * .097 + 2), full = [west, east].flatMap(R => R.S.map(p => [p.x, p.z, R.hw, p.h]));
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const x = X0 + i * C, z = Z0 + j * C, el = Math.hypot(x / 490, (z - 1262) / 440) + wave(x, z) * .035; let w = 0, v = 0, e = 1e9, hn = 0; for (const p of pts) { const q = 1 / ((p[0] - x) ** 2 + (p[1] - z) ** 2 + 20) ** 2; w += q; v += q * p[2]; }
    let h = v / w; for (let k = 0; k < full.length; k++) { const p = full[k], d = Math.hypot(p[0] - x, p[1] - z) - p[2]; if (d < e) { e = d; hn = p[3]; } } for (const D of discs) { const d = Math.hypot(D.x - x, D.z - z) - D.r; if (d < e) { e = d; hn = D.h; } }
    const b = bridge.near(x, z), wild = smooth(12, 60, e); h += wild * (wave(x, z) * 7 + 3) + 34 * Math.exp(-((x - 60) ** 2 + (z - 1545) ** 2) / 5200) * smooth(4, 40, e); if (z < 1392) h = Math.min(h, sight(x, z) - 4 + 60 * (1 - smooth(5, 18, e))); h += (hn - .5 - h) * (1 - smooth(3, 12, e));
    const keep = Math.max(1 - smooth(.74, 1, el), 1 - smooth(8, 46, e)); h = -9 + (h + 9) * keep; if (b && e > 4) h = Math.min(h, b.h - 4 - 6 * smooth(4, 30, e)); H[j * NX + i] = h; E[j * NX + i] = e;
  }
  const grid = (A, x, z) => { const u = (x - X0) / C, v = (z - Z0) / C, i = Math.floor(u), j = Math.floor(v); if (i < 0 || j < 0 || i >= NX - 1 || j >= NZ - 1) return null; const a = u - i, b = v - j, k = j * NX + i; return (A[k] * (1 - a) + A[k + 1] * a) * (1 - b) + (A[k + NX] * (1 - a) + A[k + NX + 1] * a) * b; };
  const normal = (i, j) => { const a = H[j * NX + Math.max(0, i - 1)], b = H[j * NX + Math.min(NX - 1, i + 1)], c = H[Math.max(0, j - 1) * NX + i], d = H[Math.min(NZ - 1, j + 1) * NX + i], l = Math.hypot(a - b, 2 * C, c - d); return [(a - b) / l, 2 * C / l, (c - d) / l]; };
  const dirt = patch(new THREE.MeshStandardMaterial({ map: asphalt.map, color: new THREE.Color(2.4, 2.5, 2.3), vertexColors: true, roughness: 1 })), BL = 30, c1 = new THREE.Color(), rock = new THREE.Color('#8d8478'), moss = new THREE.Color('#4a6a38'), dry = new THREE.Color('#77763f'), sand = new THREE.Color('#a39a80');
  for (let bj = 0; bj < NZ - 1; bj += BL) for (let bi = 0; bi < NX - 1; bi += BL) {
    const P = [], N = [], U = [], K = [], I = [], w = Math.min(BL, NX - 1 - bi), d = Math.min(BL, NZ - 1 - bj); for (let j = 0; j <= d; j++) for (let i = 0; i <= w; i++) { const k = (bj + j) * NX + bi + i, x = X0 + (bi + i) * C, z = Z0 + (bj + j) * C, n = normal(bi + i, bj + j), v = wave(x * 2.3, z * 2.1) * .5 + .5; P.push(x, H[k], z); N.push(...n); U.push(x / 7, z / 7); c1.copy(moss).lerp(dry, clamp(v, 0, 1) * .55).lerp(rock, smooth(.86, .70, n[1])).lerp(sand, smooth(2.4, .2, H[k])).multiplyScalar(.75 + r() * .35); K.push(c1.r, c1.g, c1.b); }
    for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) { const k = (bj + j) * NX + bi + i; if (Math.max(H[k], H[k + 1], H[k + NX], H[k + NX + 1]) < SEA - 1) continue; const a = j * (w + 1) + i; I.push(a, a + w + 1, a + 1, a + 1, a + w + 1, a + w + 2); } if (!I.length) continue;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(K, 3)); g.setIndex(I); add(g, dirt).castShadow = false;
  }

  /* ---------- road surfaces and paint ---------- */
  const tar = patch(new THREE.MeshStandardMaterial({ map: asphalt.map, normalMap: asphalt.normal, normalScale: new THREE.Vector2(.8, .8), vertexColors: true, color: '#a9abb0', roughness: .74 })), paint = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })), WH = [.80, .80, .76], YE = [.85, .55, .10], stone = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .8 }));
  const lines = new Tex(), up = p => { const l = Math.hypot(p.g, 1); return [-p.tx * p.g / l, 1 / l, -p.tz * p.g / l]; };
  const ribbon = (T, R, a, b, q0, y0, q1, y1, c, n) => { T.quad([R.at(a, q1, y1), R.at(b, q1, y1), R.at(b, q0, y0), R.at(a, q0, y0)], n || up(a), 0, 0, 1, 1, c); const u = T.u, k = u.length; [[q1, a.s], [q1, b.s], [q0, b.s], [q0, a.s]].forEach(([q, s], i) => { u[k - 8 + i * 2] = q / 4; u[k - 7 + i * 2] = s / 4; }); };
  for (const R of roads) {
    const T = new Tex(), S = R.S, w = R.hw, B = R === bridge, side = new Tex();
    for (let i = 0; i < S.length - 1; i++) {
      const a = S[i], b = S[i + 1], m = a.s, L = new Tex(), own = !discs.some(D => Math.hypot(a.x - D.x, a.z - D.z) < D.r - 1); ribbon(T, R, a, b, -w, .02, w, .02, 1);
      if (own) { ribbon(lines, R, a, b, -.17, .035, -.07, .035, YE); ribbon(lines, R, a, b, .07, .035, .17, .035, YE); for (const s of [-1, 1]) ribbon(lines, R, a, b, s > 0 ? w - .72 : -w + .58, .035, s > 0 ? w - .58 : -w + .72, .035, WH); if (B && i % 5 < 2) for (const s of [-1, 1]) ribbon(lines, R, a, b, s * 3.4 - .07, .035, s * 3.4 + .07, .035, WH); }
      if (!B) for (const s of [-1, 1]) { const q = [w, w + 1.5, w + 4], y = [.02, -.08, -1.7]; for (let k = 0; k < 2; k++) { const A = [s * q[k], y[k]], O = [s * q[k + 1], y[k + 1]], f = s > 0 ? [A, O] : [O, A]; ribbon(T, R, a, b, f[0][0], f[0][1], f[1][0], f[1][1], k ? [.42, .42, .30] : [.72, .66, .56]); } }
      else if (a.z > 495) { const o = w + .55; ribbon(side, R, a, b, o, -1.5, -o, -1.5, .4, [0, -1, 0]); for (const s of [-1, 1]) { const n = [s, 0, 0], y0 = Math.max(-1.5, SEA - .5 - a.h), q = [R.at(a, s * o, y0), R.at(b, s * o, y0), R.at(b, s * o, .3), R.at(a, s * o, .3)]; side.quad(s > 0 ? [q[1], q[0], q[3], q[2]] : q, n, 0, 0, 1, 1, .7); ribbon(side, R, a, b, Math.min(s * w, s * o), .3, Math.max(s * w, s * o), .3, .75); const v = [R.at(a, s * w, 0), R.at(b, s * w, 0), R.at(b, s * w, .3), R.at(a, s * w, .3)]; side.quad(s > 0 ? v : [v[1], v[0], v[3], v[2]], [-s, 0, 0], 0, 0, 1, 1, .7); } }
    }
    add(T.build(), tar, ground, 1); if (B) add(side.build(), stone);
  }
  const flat = (D, y) => { const T = new Tex(), n = 48; for (let i = 0; i < n; i++) { const p = (k, q, o) => [D.x + Math.cos(k / n * 6.28319) * q, D.h + o, D.z + Math.sin(k / n * 6.28319) * q]; for (const [q0, q1, y0, y1, c] of [[.01, D.r, y, y, 1], [D.r, D.r + 1.6, y, -.08, [.72, .66, .56]], [D.r + 1.6, D.r + 4, -.08, -1.7, [.42, .42, .30]]]) { const Q4 = [p(i + 1, q0, y0), p(i + 1, q1, y1), p(i, q1, y1), p(i, q0, y0)], k = T.u.length; T.quad([Q4[0], Q4[3], Q4[2], Q4[1]].reverse(), [0, 1, 0], 0, 0, 1, 1, c); [Q4[1], Q4[2], Q4[3], Q4[0]].forEach((v, m) => { T.u[k + m * 2] = v[0] / 4; T.u[k + 1 + m * 2] = v[2] / 4; }); } } add(T.build(), tar, ground, 1); };
  flat(HUB, .012); flat(TOP, .012);
  const ring = (D, q, c, y = .035) => { const n = 72; for (let i = 0; i < n; i++) { const a = i / n * 6.28319, b = (i + 1) / n * 6.28319, P = (t, k) => [D.x + Math.cos(t) * k, D.h + y, D.z + Math.sin(t) * k]; if (out(D.x + Math.cos(a) * q, D.z + Math.sin(a) * q, D)?.d < .4) continue; lines.quad([P(b, q), P(b, q + .14), P(a, q + .14), P(a, q)].reverse(), [0, 1, 0], 0, 0, 1, 1, c); } };
  ring(HUB, HUB.r - .8, WH); ring(HUB, island.r + 1.2, YE); ring(TOP, TOP.r - .8, WH);
  for (let i = -5; i <= 5; i++) { const x = TOP.x + i * 2.9, z = TOP.z + 24; lines.quad([[x - .06, TOP.h + .035, z + 5.2], [x + .06, TOP.h + .035, z + 5.2], [x + .06, TOP.h + .035, z], [x - .06, TOP.h + .035, z]], [0, 1, 0], 0, 0, 1, 1, WH); }
  add(lines.build(), paint, ground, 1);

  /* ---------- guard rails, reflectors, bend boards, lamps ---------- */
  const v = p => new THREE.Vector3(...p), rail = (a, b, post, tall) => { const B = chunkAt(a[0], a[2]), A = v(a), Z = v(b), o = y => new THREE.Vector3(0, y, 0); for (const [y, t] of tall ? [[.62, .16], [1.0, .12], [1.3, .10]] : [[.60, .17], [.36, .10]]) B.beam(A.clone().add(o(y)), Z.clone().add(o(y)), t, tall ? '#8d979f' : '#c3c7c9', 0); B.box(a[0], a[1] + (tall ? .6 : .3), a[2], .12, tall ? 1.4 : .9, .12, '#7d8386'); if (post) B.box(a[0], a[1] + (tall ? 1.42 : .80), a[2], .13, .10, .13, '#ffa23a', 3.2); };
  const lamp = (x, y, z, nx, nz, c = '#ffd0a0', rad = 17) => { prop('lamp', x, z, Math.atan2(-nz, nx), { y, glow: world.lamps.length / 3 }); world.lamps.push(x + nx * 2.1, y + 7.76, z + nz * 2.1); light(x + nx * 3, z + nz * 3, rad, c, .62); };
  for (const R of roads) { const S = R.S, B = R === bridge; for (const s of [-1, 1]) { let far = 14;
    for (let i = 0; i < S.length - 2; i += 2) { const a = S[i], q = s * (R.hw + (B ? .28 : .22)), p = R.at(a, q), n = R.at(S[i + 2], q); if (a.z < 494) continue; const o = out(p[0], p[2], R), o2 = out(n[0], n[2], R); if ((o && o.d < .05) || (o2 && o2.d < .05)) continue; rail(p, n, i % 8 === 0, B);
      const bend = Math.abs(a.k); if (!B && bend > .026 && s === -Math.sign(a.k) && i % 6 === 0) { const c = R.at(a, s * (R.hw + .55), 0), K = chunkAt(c[0], c[2]); K.box(c[0], c[1] + 1.35, c[2], .95, .62, .05, '#ffc21a', .9, a.a); const f = R.at(a, s * (R.hw + .51), 0); for (const u of [-.22, .22]) K.box(f[0] + a.tx * u, f[1] + 1.35, f[2] + a.tz * u, .16, .62, .05, '#111214', 0, a.a); K.box(c[0], c[1] + .5, c[2], .07, 1.2, .07, '#7d8386'); }
      if (B) { if (i % 16 === 0) { const c = R.at(a, s * (R.hw + .3)); lamp(c[0], a.h, c[2], -s, 0, '#ffdcae', 15); } } else if ((far -= a.s - (S[i - 2]?.s ?? a.s)) < 0 && (bend > .026 ? s === -Math.sign(a.k) : (i >> 1) % 2 === (s > 0 ? 0 : 1))) { far = bend > .026 ? 30 : 84; const c = R.at(a, s * (R.hw + 1.1)), k = -s; lamp(c[0], a.h - .1, c[2], -a.tz * k, a.tx * k); } } } }
  for (const D of discs) { const n = Math.round(D.r * 6.2832 / 4), P = i => { const a = i / n * 6.28319; return [D.x + Math.cos(a) * (D.r + .22), D.h, D.z + Math.sin(a) * (D.r + .22)]; }; for (let i = 0; i < n; i++) { const a = P(i), b = P(i + 1); if ([a, b].some(p => { const o = out(p[0], p[2], D); return o && o.d < .3; })) continue; rail(a, b, i % 2 === 0); if (i % 9 === 4) { const l = Math.hypot(D.x - a[0], D.z - a[2]), nx = (D.x - a[0]) / l, nz = (D.z - a[2]) / l; lamp(a[0] - nx * .9, D.h - .1, a[2] - nz * .9, nx, nz, '#ffe0b8', 30); } } light(D.x, D.z, D.r + 14, '#ffd8b0', .42); }

  /* ---------- the bridge's towers and cables ---------- */
  const T = new Builder(), tw = [612, 792], hgt = z => bridge.near(0, z)?.h ?? 0, ice = '#e8eef2';
  for (const z of tw) for (const s of [-1, 1]) { T.box(s * 9.5, 33, z, 2.4, 72, 4.2, ice, .42); T.box(s * 9.5, 3, z, 4.4, 9, 8, '#8b9296'); reds.push(s * 9.5, 70, z); } for (const z of tw) { for (const y of [hgt(z) - 2.2, 44, 64]) T.box(0, y, z, 19, 2.6, 2.6, ice, .42); light(0, z, 26, '#bcd8ff', .4); }
  for (const s of [-1, 1]) { let o = null; for (let z = 500; z <= 904; z += 8) { const t = z < tw[0] ? (z - 500) / (tw[0] - 500) : z > tw[1] ? (904 - z) / (904 - tw[1]) : Math.abs((z - 702) / 90), base = hgt(z) + 1.6, y = base + (68 - base) * (t * t * .92 + t * .08) + (z > tw[0] && z < tw[1] ? 3 * (1 - t) : 0), p = new THREE.Vector3(s * 9.5, y, z); if (o) T.beam(o, p, .34, '#c6d2da', .3); T.box(p.x, y + .3, z, .42, .42, .42, s > 0 ? '#7fd0ff' : '#ffffff', 5); if (y - base > 1) T.beam(new THREE.Vector3(s * 9.5, base - 2, z), p, .09, '#9fb0ba', .25); o = p; } for (let z = 500; z < 904; z += 8) T.box(s * 8.5, hgt(z) - .9, z, 2.1, .3, .4, '#79858c'); }
  for (let z = 540; z < 900; z += 60) if (!tw.some(t => Math.abs(t - z) < 25)) T.box(0, (hgt(z) - 1.5 + SEA - 3) / 2, z, 5, hgt(z) + 1.5 - SEA, 2.6, '#7d8386');
  add(T.build(), world.propMat);
  const land = new Builder(); land.box(0, -2, -753, 3600, 2, 2494, '#2a2b33'); add(land.build(), stone, ground, 1); // the plain the city stands on, seen from the lookout

  /* ---------- places ---------- */
  const F = new Builder(), y = HUB.h; F.geo(new THREE.CylinderGeometry(island.r - .3, island.r, .36, 40), '#b9b6ac', 0, xf(HUB.x, y + .18, HUB.z)); F.geo(new THREE.CylinderGeometry(island.r - .9, island.r - .9, .1, 40), '#4d6b3a', 0, xf(HUB.x, y + .38, HUB.z));
  prop('sakura', HUB.x, HUB.z, 0, { y: y + .3, s: 1.7 }); for (let i = 0; i < 6; i++) prop('lantern', HUB.x + Math.cos(i * 1.047) * 6.6, HUB.z + Math.sin(i * 1.047) * 6.6, 0, { y: y + .4 }); light(HUB.x, HUB.z, 26, '#ffb0c8', .6);
  // a tea house, machines and a mast at the lookout
  const hx = TOP.x + 26, hz = TOP.z + 17, hy = TOP.h; F.box(hx, hy + .15, hz, 11, .3, 8, '#8a8578'); F.box(hx, hy + 1.9, hz, 9, 3.3, 6, '#5b3522', .05); F.box(hx - 4.53, hy + 1.75, hz, .08, 2.3, 4.6, '#ffdf9c', 1.5); F.box(hx, hy + 1.75, hz - 3.03, 7.4, 2.1, .08, '#ffdf9c', 1.5); for (let i = -3; i <= 3; i++) F.box(hx + i * 1.2, hy + 1.75, hz - 3.08, .09, 2.2, .08, '#3a2216'); const roof = new THREE.CylinderGeometry(3.4, 8.4, 2.2, 4, 1); roof.rotateY(Math.PI / 4); roof.scale(1.02, 1, .74); F.geo(roof, '#2a332f', 0, xf(hx, hy + 4.6, hz)); solid(hx - 5, hz - 3.6, hx + 5, hz + 3.6, hy + 5, hy); light(hx - 7, hz - 3, 20, '#ffc27a', .8);
  for (let i = 0; i < 3; i++) prop('vend', hx - 11 + i * 1.3, hz + 8.2, Math.PI / 2, { y: hy }); for (const [x, z] of [[-22, -28], [-6, -36], [14, -33]]) { F.box(TOP.x + x, hy + .5, TOP.z + z, 1.9, .09, .5, '#7b5a3c'); solid(TOP.x + x - .95, TOP.z + z - .25, TOP.x + x + .95, TOP.z + z + .25, hy + .6, hy); for (const s of [-.7, .7]) F.box(TOP.x + x + s, hy + .25, TOP.z + z, .1, .5, .4, '#4a4f53'); }
  for (let i = 0; i < 7; i++) { const a = 2.2 + i * .36; prop('sakura', TOP.x + Math.cos(a) * (TOP.r + 5), TOP.z + Math.sin(a) * (TOP.r + 5), i, { y: hy - .8, s: 1.1 }); }
  const mz = 1545, mx = 60, my = grid(H, mx, mz); for (let k = 0; k < 6; k++) for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { const q = 3.2 - k * .5, p = 3.2 - (k + 1) * .5, c = k % 2 ? '#f3ece2' : '#d8371c'; F.beam(new THREE.Vector3(mx + a * q, my + k * 8 - 1, mz + b * q), new THREE.Vector3(mx + a * p, my + k * 8 + 7, mz + b * p), .28, c, .2); F.beam(new THREE.Vector3(mx + a * q, my + k * 8 - 1, mz + b * q), new THREE.Vector3(mx + (a === b ? -a : a) * p, my + k * 8 + 7, mz + (a === b ? b : -b) * p), .13, c, .2); } F.box(mx, my + 50, mz, .2, 8, .2, '#f3ece2', .3); reds.push(mx, my + 54.5, mz, mx, my + 24, mz);
  add(F.build(), world.propMat);
  world.hillCars = [-4, -1, 2].map(i => ({ x: TOP.x + (i + .5) * 2.9, z: TOP.z + 26.6, yaw: Math.PI / 2, y: hy }));
  // sign over the start of the bridge
  const sc = document.createElement('canvas'); sc.width = 1024; sc.height = 256; const q = sc.getContext('2d'); q.fillStyle = '#0c4fa8'; q.fillRect(0, 0, 1024, 256); q.strokeStyle = '#fff'; q.lineWidth = 8; q.strokeRect(14, 14, 996, 228); q.fillStyle = '#fff'; q.textBaseline = 'middle'; q.font = '900 112px "Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",sans-serif'; q.fillText('↑ 夜桜峠', 54, 112); q.font = '700 50px "Saira Extra Condensed",sans-serif'; q.fillText('YOZAKURA PASS', 62, 204, 470); q.textAlign = 'right'; q.fillText('LOOKOUT 2 km', 966, 204, 380); const st = new THREE.CanvasTexture(sc); st.colorSpace = THREE.SRGBColorSpace; st.anisotropy = 8; const G2 = new Builder(); G2.box(0, 7.6, 500, 17, .25, .25, '#9a9da0'); for (const s of [-1, 1]) G2.box(s * 8.3, 3.8, 500, .3, 8, .3, '#9a9da0'); G2.box(0, 6.6, 500.1, 8.2, 2.2, .1, '#25292d'); add(G2.build(), world.propMat);
  const sg = new THREE.PlaneGeometry(8, 2); sg.rotateY(Math.PI); sg.translate(0, 6.6, 499.98); add(sg, new THREE.MeshBasicMaterial({ map: st, color: new THREE.Color(.9, .9, .9) }));

  /* ---------- woods: a light cone for every tree far away, a full tree close by ---------- */
  const many = Q.tex >= 1 ? 2300 : 1200, woods = new Map(); let n = 0; for (let i = 0; i < many * 6 && n < many; i++) { const x = r.range(X0 + 20, X0 + (NX - 4) * C), z = r.range(Z0 + 10, Z0 + (NZ - 4) * C), e = grid(E, x, z), h = grid(H, x, z); if (e === null || e < 5.5 || h < 2.5 || (e > 90 && r() < .5)) continue; if (Math.hypot(x - mx, z - mz) < 9 || (Math.abs(x - TOP.x) < 46 && z > 1330 && z < TOP.z - 20 && e < 45)) continue; n++; const s = .75 + r() * .65; if (z < 1392 && h + 8.6 * s > sight(x, z)) continue; prop(r() < .1 && e < 20 ? 'tree' : 'cedar', x, z, r() * 6, { y: h - .25, s });
    if (world.props.at(-1).type === 'cedar') { const k = (x > 0 ? 1 : 0) + (z > 1270 ? 2 : 0); if (!woods.has(k)) woods.set(k, new Builder()); woods.get(k).geo(CONE, r.pick(['#24381f', '#2b4024', '#1f321f']), 0, xf(x, h - .25 + 4.9 * s, z, 0, r() * 6, 0, 1.25 * s, 7.6 * s, 1.25 * s)); } }
  for (const b of woods.values()) add(b.build(), world.propMat).castShadow = false;

  /* ---------- questions the game asks ---------- */
  { const w = 135, d = 155, A = new Uint16Array(w * d); for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) { const x = (i + .5) * 8 - 540, z = (j + .5) * 8 + 480, b = z < 926 && Math.abs(x) < 40 ? bridge.near(0, z) : null, o = out(x, z); A[j * w + i] = THREE.DataUtils.toHalfFloat(b ? b.h : o && o.d < 4 ? o.h : Math.max(SEA, grid(H, x, z) ?? SEA)); } // ground height, so that lamps light the ground they stand on
    const t = new THREE.DataTexture(A, w, d, THREE.RedFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; U.uHill.value = t; }
  world.hill = { roads, discs, holes: [island], out, bridge, west, east, HUB, TOP,
    /** Height of whatever is under a point across the bay, or null on the city side. */
    height(x, z) { if (z < 480) return null; const o = out(x, z); if (o && o.d < 1.2) { const i = Math.hypot(x - island.x, z - island.z) < island.r ? .36 : 0; return (o.e ? o.h : o.h) + .02 + i; } if (z < 500) return null; const h = grid(H, x, z); return h === null ? -9 : h; },
    /** Land and roads for the map. */
    draw(x) { x.fillStyle = '#1d3322'; for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) if (H[j * NX + i] > SEA) { const k = Math.min(1, H[j * NX + i] / 110); x.fillStyle = `rgb(${26 + k * 26 | 0},${46 + k * 26 | 0},${32 + k * 20 | 0})`; x.fillRect(X0 + i * C - 3, Z0 + j * C - 3, C + .5, C + .5); } x.lineJoin = 'round'; for (const R of roads) { x.strokeStyle = R === bridge ? '#e39a3c' : '#a9b0bf'; x.lineWidth = 10; x.beginPath(); R.S.forEach((p, i) => i ? x.lineTo(p.x, p.z) : x.moveTo(p.x, p.z)); x.stroke(); } x.fillStyle = '#a9b0bf'; for (const D of discs) { x.beginPath(); x.arc(D.x, D.z, D.r, 0, 7); x.fill(); } },
    /** The closest stretch of road, for putting a lost car back. */
    home(x, z) { let b = null, bd = 1e9; for (const R of roads) for (const p of R.S) { if (p.z < 510) continue; const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; b = { p, R }; } } return b; } };
}
const CONE = (() => { const g = new THREE.ConeGeometry(1, 1, 5, 1, true); return g; })();
