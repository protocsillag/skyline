import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { table, clamp, smooth, patch, Builder, xf } from './util.js';

/* ------------------------------------------------------------------
 * Bodies are sculpted as solids from their side, plan and front
 * profiles, then turned into a mesh. x = forward, y = up, z = right.
 * ------------------------------------------------------------------ */
const smax = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * k * .25; };
const smin = (a, b, k) => -smax(-a, -b, k);
const boxd = (x, y, z, cx, cy, cz, hx, hy, hz) => Math.max(Math.abs(x - cx) - hx, Math.abs(y - cy) - hy, Math.abs(z - cz) - hz);

const soft = (t, x) => (table(t, x - .022) + 2 * table(t, x) + table(t, x + .022)) / 4;

function field(S) {
  return (x, y, zz) => {
    const z = Math.abs(zz);
    const s1 = smooth(S.plan[0], S.plan[0] + S.plan[1], z);
    const top = table(S.top, x) - S.crown * (z / .85) ** 2 + (S.dome && x > .7 ? S.dome * smooth(.46, .34, z) * smooth(.75, 1.1, x) : 0);
    let w = table(S.width, y);
    for (const ax of S.axles) { const e = (x - ax) / .43; w += S.flare * Math.exp(-e * e) * smooth(.86, .66, y); }
    w -= S.waist ? S.waist * Math.exp(-(((y - .47) / .10) ** 2)) * smooth(1.0, .6, Math.abs(x)) : 0;
    let d = smax((y - top) * .98, z - w, S.edge);
    d = smax(d, x - (soft(S.nose, y) - S.noseBow * (z / .8) ** 2 - .30 * s1 * s1), S.edge);
    d = smax(d, soft(S.tail, y) + S.tailBow * (z / .8) ** 2 + .20 * s1 * s1 - x, S.edge);
    d = smax(d, S.floor - y, .03);
    if (S.roof) {
      const r = table(S.roof, x), e = .05;
      const sl = (table(S.roof, x + e) - table(S.roof, x - e)) / (2 * e);
      let g = (y - r + S.roofCrown * (z / .6) ** 2) / Math.sqrt(1 + sl * sl);
      g = smax(g, (z - table(S.cab, y)) * .9, S.cabEdge || .08); g = smax(smax(smax(g, S.floor + .4 - y, .02), x - S.roof[S.roof.length - 1][0], .1), S.roof[0][0] - x, .1);
      d = smin(d, g, .03);
    }
    for (const c of S.cuts || []) d = smax(d, -boxd(x, y, z, ...c), .014);
    for (const ax of S.axles) { const r = Math.hypot(x - ax, y - S.wheelY) - S.arch; d = smax(d, -Math.max(r, .60 - z), .018); }
    return d;
  };
}

/** Surface nets over the field, with vertices settled exactly on the surface. */
const meshes = new Map();
function mesh(S, h) {
  const key = h + '|' + S.bounds + '|' + S.roof; if (!meshes.has(key)) meshes.set(key, sculpt(S, h)); return meshes.get(key);
}
function sculpt(S, h) {
  const f = field(S), B = S.bounds, nx = Math.ceil((B[1] - B[0]) / h) + 1, ny = Math.ceil((B[3] - B[2]) / h) + 1, nz = Math.ceil(2 * B[4] / h) + 1;
  const V = new Float32Array(nx * ny * nz).fill(9), id = (i, j, k) => i + nx * (j + ny * k), C = 4;
  for (let k = 0; k < nz; k += C) for (let j = 0; j < ny; j += C) for (let i = 0; i < nx; i += C) {
    const c = f(B[0] + (i + 2) * h, B[2] + (j + 2) * h, -B[4] + (k + 2) * h);
    if (Math.abs(c) > h * 9 + .06) { const s = Math.sign(c) * 9; for (let c2 = k; c2 < Math.min(k + C, nz); c2++) for (let b = j; b < Math.min(j + C, ny); b++) V.fill(s, id(i, b, c2), id(Math.min(i + C, nx) - 1, b, c2) + 1); continue; }
    for (let c2 = k; c2 < Math.min(k + C, nz); c2++) for (let b = j; b < Math.min(j + C, ny); b++) for (let a = i; a < Math.min(i + C, nx); a++) V[id(a, b, c2)] = f(B[0] + a * h, B[2] + b * h, -B[4] + c2 * h);
  }
  const pos = [], nor = [], idx = [], vid = new Int32Array(V.length).fill(-1), e = .004;
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let m = 0, sx = 0, sy = 0, sz = 0, n = 0; const v = [];
    for (let q = 0; q < 8; q++) { const d = V[id(i + (q & 1), j + (q >> 1 & 1), k + (q >> 2))]; v.push(d); if (d < 0) m |= 1 << q; }
    if (m === 0 || m === 255) continue;
    for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) if (!(a & bit)) { const b = a | bit; if ((v[a] < 0) !== (v[b] < 0)) { const t = v[a] / (v[a] - v[b]); sx += (a & 1) + (bit === 1 ? t : 0); sy += (a >> 1 & 1) + (bit === 2 ? t : 0); sz += (a >> 2) + (bit === 4 ? t : 0); n++; } }
    let x = B[0] + (i + sx / n) * h, y = B[2] + (j + sy / n) * h, z = -B[4] + (k + sz / n) * h, gx, gy, gz, L;
    for (let it = 0; it < 3; it++) {
      gx = f(x + e, y, z) - f(x - e, y, z); gy = f(x, y + e, z) - f(x, y - e, z); gz = f(x, y, z + e) - f(x, y, z - e); L = Math.hypot(gx, gy, gz) || 1;
      if (it < 2) { const d = clamp(f(x, y, z) / (L / (2 * e)), -h * .5, h * .5); x -= gx / L * d; y -= gy / L * d; z -= gz / L * d; }
    }
    vid[id(i, j, k)] = pos.length / 3; pos.push(x, y, z); nor.push(gx / L, gy / L, gz / L);
  }
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; flip ? idx.push(a, c, b, a, d, c) : idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = V[id(i, j, k)] < 0;
    if (s !== V[id(i + 1, j, k)] < 0) quad(vid[id(i, j - 1, k - 1)], vid[id(i, j, k - 1)], vid[id(i, j, k)], vid[id(i, j - 1, k)], !s);
    if (s !== V[id(i, j + 1, k)] < 0) quad(vid[id(i - 1, j, k - 1)], vid[id(i - 1, j, k)], vid[id(i, j, k)], vid[id(i, j, k - 1)], !s);
    if (s !== V[id(i, j, k + 1)] < 0) quad(vid[id(i - 1, j - 1, k)], vid[id(i, j - 1, k)], vid[id(i, j, k)], vid[id(i - 1, j, k)], !s);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
  return g;
}

/* ---------- shapes ---------- */
export const AX = 1.3325;
const SKYLINE = {
  bounds: [-2.55, 2.4, .06, 1.48, 1.0], axles: [AX, -AX], wheelY: .325, arch: .372, flare: .026, waist: .008, edge: .055, floor: .15, crown: .035, dome: .014,
  plan: [.56, .36], noseBow: .06, tailBow: .05,
  top: [[-2.4, .985], [-2.2, 1.0], [-1.7, .985], [-1.2, .965], [.5, .945], [.8, .925], [1.3, .875], [1.75, .81], [2.05, .745], [2.2, .70], [2.4, .60]],
  width: [[.12, .82], [.22, .862], [.40, .868], [.62, .872], [.70, .866], [.84, .838], [.95, .80], [1.02, .765]],
  nose: [[.12, 2.17], [.2, 2.24], [.42, 2.25], [.55, 2.235], [.60, 2.20], [.70, 2.145], [.8, 2.05]],
  tail: [[.12, -2.24], [.24, -2.34], [.44, -2.395], [.62, -2.385], [.67, -2.345], [.9, -2.325], [1.02, -2.27]],
  roof: [[-1.75, .93], [-1.55, 1.015], [-1.3, 1.135], [-1.05, 1.245], [-.8, 1.312], [-.5, 1.343], [-.25, 1.347], [0, 1.325], [.15, 1.275], [.45, 1.105], [.78, .92], [.9, .85]], roofCrown: .035,
  cab: [[.88, .80], [.98, .765], [1.15, .69], [1.28, .625], [1.38, .55]],
  cuts: [[2.26, .325, 0, .10, .082, .40], [2.24, .578, 0, .075, .036, .37], [2.10, .30, .67, .13, .05, .10], [-2.42, .20, .0, .14, .07, .50]],
};
const SEDAN = { ...SKYLINE, dome: 0, flare: .008, waist: 0, noseBow: .08, cuts: [], bounds: [-2.4, 2.4, .1, 1.62, .95],
  top: [[-2.3, .95], [-1.7, .98], [-1, .97], [.8, .95], [1.4, .90], [1.9, .83], [2.2, .75]],
  nose: [[.12, 2.12], [.3, 2.2], [.55, 2.2], [.7, 2.14], [.85, 2.0]], tail: [[.12, -2.15], [.3, -2.25], [.6, -2.25], [.9, -2.2], [1, -2.12]],
  width: [[.12, .80], [.3, .85], [.6, .85], [.8, .835], [.95, .80]],
  roof: [[-2.0, .92], [-1.75, 1.05], [-1.35, 1.30], [-1.05, 1.42], [-.6, 1.48], [0, 1.47], [.3, 1.38], [.9, 1.04], [1.1, .92]], cab: [[.9, .79], [1.05, .76], [1.3, .67], [1.5, .58]] };
const KEI = { ...SEDAN, axles: [1.18, -1.18], arch: .33, wheelY: .29, flare: .004, plan: [.5, .3], edge: .11, bounds: [-1.85, 1.85, .1, 1.95, .85],
  top: [[-1.7, 1.0], [.9, 1.0], [1.4, .95], [1.7, .85]], nose: [[.12, 1.60], [.3, 1.68], [.6, 1.68], [.8, 1.62], [.95, 1.45]], tail: [[.12, -1.62], [.3, -1.69], [2, -1.66]],
  width: [[.12, .70], [.3, .735], [.8, .735], [1.0, .725]], roof: [[-1.66, 1.76], [-1.4, 1.78], [.3, 1.78], [.6, 1.70], [1.15, 1.05], [1.3, .9]], cab: [[.9, .725], [1.1, .72], [1.6, .665], [1.8, .62]], cabEdge: .1 };

/* ---------- paint: four projected views on one sheet, drawn in metres ---------- */
const N = 4.8;
function sheet(size, paint) {
  const sub = Math.min(size, 2048), sizes = [size, sub, sub], cs = sizes.map(q => { const c = document.createElement('canvas'); c.width = c.height = q; return c; }), X = cs.map(c => c.getContext('2d'));
  X[2].fillStyle = '#808080'; X[2].fillRect(0, 0, sub, sub);
  const view = (ox, oy) => X.forEach((x, i) => { const s = sizes[i] / N; x.setTransform(s, 0, 0, -s, ox * s, sizes[i] - oy * s); });
  const api = {
    /** Fill with colour plus surface: metal, rough, glow (0..1). */
    fill(col, surf, draw) { const [m, r, g = 0] = surf; X[2].fillStyle = X[2].strokeStyle = surf === GAP[1] ? '#101010' : surf === GLASS[1] ? '#686868' : surf === BLACK[1] ? '#767676' : surf === BADGE ? '#c0c0c0' : '#808080'; X[0].fillStyle = X[0].strokeStyle = col; X[1].fillStyle = X[1].strokeStyle = `rgb(${m * 255 | 0},${r * 255 | 0},${g * 255 | 0})`; X.forEach(draw); },
    poly(col, surf, pts) { this.fill(col, surf, x => { x.beginPath(); pts.forEach((p, i) => i ? x.lineTo(...p) : x.moveTo(...p)); x.closePath(); x.fill(); }); },
    line(col, surf, w, pts) { this.fill(col, surf, x => { x.lineWidth = w; x.beginPath(); pts.forEach((p, i) => i ? x.lineTo(...p) : x.moveTo(...p)); x.stroke(); }); },
    rect(col, surf, x0, y0, x1, y1) { this.fill(col, surf, x => x.fillRect(x0, y0, x1 - x0, y1 - y0)); },
    disc(col, surf, cx, cy, r) { this.fill(col, surf, x => { x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill(); }); },
    text(col, surf, str, cx, cy, h, font, flip = 1, sx = 1) { this.fill(col, surf, x => { x.save(); x.translate(cx, cy); x.scale(h / 100 * flip * sx, -h / 100); x.font = font.replace('$', '100px'); x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(str, 0, 0); x.restore(); }); },
    side(fn) { view(2.45, 1.45); fn(); }, top(fn) { view(2.45, 2.9 + .95); fn(); }, front(fn) { view(.95, 0); fn(); }, rear(fn) { view(.95 + 2.4, 0); fn(); },
  };
  paint(api);
  const tex = cs.slice(0, 2).map((c, i) => { const t = new THREE.CanvasTexture(c); t.colorSpace = i ? THREE.NoColorSpace : THREE.SRGBColorSpace; t.anisotropy = 8; return t; });
  return { uAtlas: { value: tex[0] }, uAtlasM: { value: tex[1] }, uAtlasN: { value: slopes(cs[2]) }, uCockpit: { value: 0 }, uBrake: { value: 0 } };
}
const BADGE = [.8, .22];
/** Panel gaps and raised badges as surface slopes. */
function slopes(c) {
  const w = c.width, H = c.getContext('2d').getImageData(0, 0, w, w).data, d = new Uint8Array(w * w * 4).fill(128), a = (x, y) => H[(y * w + x) * 4]; for (let y = 1; y < w - 1; y++) for (let x = 1; x < w - 1; x++) { const k = ((w - 1 - y) * w + x) * 4; d[k] = 128 + (a(x - 1, y) - a(x + 1, y)) * .5; d[k + 1] = 128 + (a(x, y + 1) - a(x, y - 1)) * .5; }
  const t = new THREE.DataTexture(d, w, w); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
}
const GLASS = ['#030507', [0, .02]], BLACK = ['#0a0b0c', [0, .6]], GAP = ['#15171a', [.1, .7]];

function skylinePaint(base, livery) {
  const P = [.62, .30], BL = '#0b57c4', bs = [.35, .26];
  return a => {
    a.side(() => a.rect(base, P, -2.45, 0, 2.35, 1.45)); a.top(() => a.rect(base, P, -2.45, -.95, 2.35, .95)); a.front(() => a.rect(base, P, -.95, 0, .95, 1.4)); a.rear(() => a.rect(base, P, -.95, 0, .95, 1.4));
    a.side(() => {
      if (livery) {
        // slashes sweeping from the tail down to the front of the door
        for (let i = 0; i < 19; i++) {
          const t = i / 18, x = -2.36 + 3.15 * Math.pow(t, .82), y = .80 - .47 * Math.pow(t, .75), h = .20 * (1 - t) + .035, w = .20 * (1 - t) + .055, sl = h * 1.0;
          a.poly(BL, bs, [[x, y + h / 2 + .02], [x + w * .72, y + h / 2 - .02], [x + w * .72 + sl, y - h / 2 - .04], [x + sl, y - h / 2]]);
        }
        a.poly(BL, bs, [[-2.45, .52], [-2.0, .47], [-1.2, .40], [.0, .335], [.95, .285], [.95, .10], [-2.45, .10]]);
        for (let i = 0; i < 22; i++) { const x = -2.3 + i * .155, w = .045; a.poly(base, P, [[x, .56], [x + w, .56], [x + w + .30, .08], [x + .30, .08]]); }
      }
      a.line(...GAP, .008, [[.66, .95], [.68, .55], [.62, .23], [-.70, .23], [-.80, .50], [-.80, .96]]); a.line(...GAP, .007, [[1.86, .70], [1.80, .44], [1.72, .42]]); a.line(...GAP, .007, [[-1.72, .47], [-2.05, .62], [-2.4, .64]]);
      a.line('#777b80', [.6, .4], .010, [[.98, .70], [-1.0, .715]]);
      a.poly(...BLACK, [[.72, .945], [.12, 1.275], [-.12, 1.293], [-.80, 1.275], [-1.05, 1.225], [-1.36, .965]]);
      a.poly(...GLASS, [[.62, .965], [.08, 1.258], [-.12, 1.268], [-.72, 1.255], [-.72, .97]]); a.poly(...GLASS, [[-.80, .97], [-.80, 1.25], [-1.02, 1.208], [-1.29, .98]]);
      a.rect(...GAP, -.735, .765, -.535, .825); a.rect('#aeb3b8', [.7, .25], -.725, .778, -.545, .818); a.disc(...GAP, -.76, .80, .010);
      a.line(...GAP, .006, [[-1.62, .80], [-1.44, .80], [-1.44, .92], [-1.62, .92], [-1.62, .80]]); a.line(...GAP, .006, [[1.0, .235], [1.0, .30], [.70, .235]]);
      a.line('#050607', [0, .3], .012, [[.70, .952], [-1.36, .958]]);
      a.rect('#ff7a12', [0, .2, .25], 1.0, .635, 1.06, .665);
      a.rect(...BLACK, .92, .13, -.92, .175);
      a.poly('#7d868f', [.55, .13, .03], [[2.3, .605], [1.93, .625], [1.90, .70], [2.3, .70]]);
      a.poly('#c01008', [0, .2, .5], [[-2.45, .74], [-2.28, .74], [-2.28, .90], [-2.45, .90]]);
    });
    a.top(() => {
      if (livery) for (const s of [-1, 1]) a.rect(BL, bs, .74, s * .085, 2.4, s * .305);
      for (const s of [-1, 1]) { a.line(...GAP, .008, [[.80, s * .72], [1.4, s * .70], [2.13, s * .62]]); a.line(...GAP, .007, [[-1.70, s * .66], [-2.3, s * .62]]); }
      a.line(...GAP, .008, [[-1.70, -.66], [-1.70, .66]]); a.line(...GAP, .008, [[2.13, -.62], [2.13, .62]]);
      a.poly(...BLACK, [[.80, -.75], [.85, 0], [.80, .75], [.16, .60], [.13, 0], [.16, -.60]]); a.poly(...GLASS, [[.74, -.70], [.79, 0], [.74, .70], [.20, .575], [.17, 0], [.20, -.575]]);
      a.poly(...BLACK, [[-.95, -.60], [-.95, .60], [-1.60, .71], [-1.63, 0], [-1.60, -.71]]); a.poly(...GLASS, [[-1.0, -.56], [-1.0, .56], [-1.55, .665], [-1.58, 0], [-1.55, -.665]]);
      a.rect(...BLACK, .83, -.6, .90, .6);
    });
    a.front(() => {
      if (livery) for (const s of [-1, 1]) a.rect(BL, bs, s * .085, .1, s * .305, 1.0);
      a.rect(...BLACK, -.44, .235, .44, .412); a.rect(...BLACK, -.385, .535, .385, .618);
      for (const s of [-1, 1]) {
        a.rect(...BLACK, s * .56, .245, s * .78, .355);
        a.poly('#6b747d', [.55, .13, .02], [[s * .455, .612], [s * .95, .612], [s * .95, .70], [s * .47, .695]]);
        a.disc('#1a1d20', [.6, .2], s * .56, .654, .037); a.disc('#ffffff', [0, .1, 1], s * .56, .654, .027); a.disc('#1a1d20', [.6, .2], s * .665, .654, .037); a.disc('#fff6e0', [0, .1, .9], s * .665, .654, .027);
        a.poly('#ff8a1c', [0, .2, .1], [[s * .75, .63], [s * .82, .63], [s * .82, .685], [s * .76, .685]]);
        a.rect('#c9ced2', [.3, .2, .05], s * .555, .43, s * .69, .485);
      }
    });
    a.front(() => { a.fill('#34383c', [.7, .4], x => { x.save(); x.beginPath(); x.rect(-.42, .245, .84, .155); x.rect(-.375, .542, .75, .07); x.clip(); x.lineWidth = .0035; x.beginPath(); for (let i = -40; i < 40; i++) { x.moveTo(i * .025, .2); x.lineTo(i * .025 + .45, .65); x.moveTo(i * .025, .65); x.lineTo(i * .025 + .45, .2); } x.stroke(); x.restore(); }); });
    a.rear(() => {
      if (livery) for (const s of [-1, 1]) a.poly(BL, bs, [[s * .72, .55], [s * .95, .60], [s * .95, .20], [s * .80, .20]]);
      a.line(...GAP, .010, [[-.95, .655], [.95, .655]]); a.line(...GAP, .007, [[-.50, .66], [-.50, 1.0]]); a.line(...GAP, .007, [[.50, .66], [.50, 1.0]]);
      a.text('#5d6369', BADGE, 'SKYLINE', 0, .695, .052, '900 $ "Saira Extra Condensed",sans-serif', 1, 1.7);
      a.rect('#8f0f0a', [0, .2, .35], -.09, .935, .09, .955);
      a.rect(...BLACK, -.52, .13, .52, .27); a.rect('#a01410', [0, .3, .2], .44, .46, .60, .515); a.rect('#a01410', [0, .3, .2], -.44, .46, -.60, .515);
    });
  };
}
function trafficPaint(S, o = {}) {
  const P = [.38, .24], W = '#ffffff', CH = ['#c9ced2', [.9, .2]], x0 = S.bounds[0], nose = S.nose[2][1], tail = S.tail[1][1], tall = S === KEI;
  return a => {
    a.side(() => { a.rect(W, P, -2.45, 0, 2.35, 2.0); });
    a.top(() => a.rect(W, P, -2.45, -.95, 2.35, .95)); a.front(() => a.rect(W, P, -.95, 0, 1.4, 1.45)); a.rear(() => a.rect(W, P, -.95, 0, .95, 1.45));
    a.side(() => {
      if (!tall) { a.poly(...GLASS, [[.92, .99], [.30, 1.34], [-.02, 1.41], [-.30, 1.41], [-.30, .99]]); a.poly(...GLASS, [[-.38, .99], [-.38, 1.41], [-.95, 1.37], [-1.55, .99]]); }
      else { a.poly(...GLASS, [[1.05, 1.02], [.62, 1.42], [.1, 1.42], [.1, 1.02]]); a.poly(...GLASS, [[.02, 1.02], [.02, 1.42], [-.75, 1.42], [-.75, 1.02]]); a.poly(...GLASS, [[-.84, 1.02], [-.84, 1.42], [-1.55, 1.42], [-1.55, 1.02]]); }
      for (const x of tall ? [1.0, .06, -.8] : [.9, -.34, -1.2]) a.line(...GAP, .012, [[x, .97], [x, .3]]); a.line(...GAP, .010, [[tall ? 1.0 : .9, .30], [tall ? -.8 : -1.2, .30]]);
      for (const x of tall ? [-.02, -.88] : [-.26, -1.1]) { a.rect(...GAP, x - .15, .80, x + .02, .85); a.rect(...CH, x - .14, .81, x + .01, .84); } a.line(...CH, .014, [[tall ? 1.05 : .95, .975], [-1.55, .975]]); a.line('#0c0d0f', [0, .4], .05, [[nose, .47], [tail, .47]]);
      a.rect(...BLACK, -2.4, 0, 2.4, .2);
      a.rect('#fff2d8', [0, .1, .4], nose - .3, .62, 2.3, .74); a.rect('#c81408', [0, .2, .6], -2.45, .72, tail + .14, .86);
      if (o.taxi) { a.rect('#f2c230', P, -2.2, .50, 2.2, .60); }
    });
    a.top(() => { const f = tall ? [1.18, .70] : [.98, .36], r = [-1.12, -1.72]; a.poly(...GLASS, [[f[0], -.68], [f[0], .68], [f[1], .58], [f[1], -.58]]); if (!tall) a.poly(...GLASS, [[r[0], -.58], [r[0], .58], [r[1], .68], [r[1], -.68]]); });
    a.front(() => { a.rect(...BLACK, -.45, .28, .45, .48); a.rect(...BLACK, -.38, .60, .38, .70); for (let i = 0; i < 4; i++) a.rect(...CH, -.37, .612 + i * .024, .37, .620 + i * .024); a.disc(...CH, 0, .655, .035); if (tall) a.poly(...GLASS, [[-.64, 1.04], [.64, 1.04], [.6, 1.42], [-.6, 1.42]]); for (const s of [-1, 1]) { a.rect('#4d555c', [.6, .12, .10], s * .44, .60, s * .92, .75); a.disc('#fff6e2', [0, .1, 1], s * .54, .675, .048); a.disc('#fff6e2', [0, .1, .9], s * .67, .675, .044); a.rect('#ff9a2c', [0, .2, .12], s * .76, .62, s * .86, .73); } a.rect('#e8ecef', [0, .5, .06], -.17, .36, .17, .45); });
    a.rear(() => { a.rect(...BLACK, -.7, .2, .7, .34); if (tall) a.poly(...GLASS, [[-.6, 1.05], [.6, 1.05], [.56, 1.42], [-.56, 1.42]]); for (const s of [-1, 1]) a.rect('#d01208', [0, .2, .9], s * (tall ? .54 : .46), .70, s * .92, tall ? 1.0 : .86); a.rect('#e8ecef', [0, .5, .12], -.17, .48, .17, .58); });
  };
}

const bodyMat = (atlas, car, dent = false, fine = false) => patch(car
  ? new THREE.MeshPhysicalMaterial({ clearcoat: 1, clearcoatRoughness: .035, envMapIntensity: 1.1, side: dent ? THREE.DoubleSide : THREE.FrontSide })
  : new THREE.MeshStandardMaterial({ envMapIntensity: 1 }), { atlas, car, dent, fine });

/* ---------- wheels ---------- */
let tyreT; function tyreTex() { // tread across the middle, lettering on the walls
  if (tyreT) return tyreT; const mk = () => { const c = document.createElement('canvas'); c.width = 2048; c.height = 256; return c; }, a = mk(), b = mk(), x = a.getContext('2d'), h = b.getContext('2d'); x.fillStyle = '#17181a'; x.fillRect(0, 0, 2048, 256); h.fillStyle = '#808080'; h.fillRect(0, 0, 2048, 256);
  x.fillStyle = '#202124'; x.fillRect(0, 84, 2048, 88); h.fillStyle = '#000'; for (const y of [100, 121, 134, 154]) h.fillRect(0, y, 2048, 4); h.strokeStyle = '#000'; h.lineWidth = 4; for (let i = 0; i < 96; i++) { const q = i * 21.33; h.beginPath(); h.moveTo(q, 84); h.lineTo(q + 9, 100); h.moveTo(q + 6, 172); h.lineTo(q + 14, 156); h.moveTo(q, 121); h.lineTo(q + 10, 106); h.moveTo(q + 4, 138); h.lineTo(q + 13, 152); h.stroke(); }
  for (const y of [38, 218]) for (let i = 0; i < 4; i++) for (const [c, k] of [[x, '#3a3b3e'], [h, '#c8c8c8']]) { c.save(); c.translate(256 + i * 512, y); if (y > 128) c.scale(1, -1); c.fillStyle = k; c.font = '800 34px "Saira Extra Condensed",sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(i % 2 ? '245/40 R18' : 'MIDORI SPORT', 0, 0, 260); c.restore(); }
  const T = [a, b].map((c, i) => { const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8; if (!i) t.colorSpace = THREE.SRGBColorSpace; return t; }); return tyreT = T;
}
function wheelParts(R = .327, W = .245, spokes = 5) {
  const lathe = (pts, n = 56) => { const g = new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), n); g.rotateX(Math.PI / 2); return g; }, w = W / 2;
  const tp = [[.226, -w * .82], [.240, -w * .97], [.262, -w * 1.02], [.292, -w * 1.0], [R - .012, -w * .88], [R - .003, -w * .72], [R, -w * .5], [R, 0], [R, w * .5], [R - .003, w * .72], [R - .012, w * .88], [.292, w * 1.0], [.262, w * 1.02], [.240, w * .97], [.226, w * .82]], tyre = lathe(tp, 72);
  const b = new Builder(), sil = '#b3b8bd', dk = '#3c4146';
  b.geo(lathe([[.238, w * .84], [.240, w * .92], [.233, w * .95], [.227, w * .90], [.222, w * .76], [.214, w * .70], [.206, w * .40], [.203, -w * .85], [.222, -w * .9]]), sil); b.geo(lathe([[.2275, w * .915], [.224, w * .80]]), '#f4f6f8');
  b.geo(lathe([[.0, w * .70], [.028, w * .70], [.034, w * .64], [.062, w * .58], [.070, w * .42], [.070, w * .1]]), sil); b.geo(lathe([[.0, w * .735], [.024, w * .73], [.027, w * .69]]), '#1c1f23');
  // concave tapered spokes with a machined edge and a cut-out
  const sh = new THREE.Shape(); sh.moveTo(-.040, .045); sh.lineTo(.040, .045); sh.quadraticCurveTo(.022, .11, .025, .16); sh.lineTo(.036, .226); sh.lineTo(-.036, .226); sh.lineTo(-.025, .16); sh.quadraticCurveTo(-.022, .11, -.040, .045); const sg = new THREE.ExtrudeGeometry(sh, { depth: .026, bevelEnabled: true, bevelSize: .006, bevelThickness: .008, bevelSegments: 3, curveSegments: 8 }), P = sg.attributes.position;
  for (let i = 0; i < P.count; i++) { const r = P.getY(i); P.setZ(i, P.getZ(i) + (r - .05) * .20 - Math.max(0, .10 - r) * .12); } sg.computeVertexNormals();
  for (let i = 0; i < spokes; i++) { const a = i * 2 * Math.PI / spokes; b.geo(sg, sil, 0, xf(0, 0, w * .30, 0, 0, a)); b.geo(new THREE.BoxGeometry(.012, .085, .010), dk, 0, xf(-Math.sin(a) * .135, Math.cos(a) * .135, w * .30 + .055, 0, 0, a)); const q = a + Math.PI / spokes; b.geo(new THREE.CylinderGeometry(.0085, .0085, .022, 6).rotateX(Math.PI / 2), '#8e959b', 0, xf(Math.sin(q) * .050, Math.cos(q) * .050, w * .56)); b.geo(new THREE.CylinderGeometry(.014, .014, .006, 14).rotateX(Math.PI / 2), dk, 0, xf(Math.sin(q) * .050, Math.cos(q) * .050, w * .535)); }
  for (let i = 0; i < 20; i++) { const a = i * Math.PI / 10; b.geo(new THREE.CylinderGeometry(.0035, .0035, .008, 6).rotateX(Math.PI / 2), '#767d83', 0, xf(Math.sin(a) * .2185, Math.cos(a) * .2185, w * .76)); }
  const d = new Builder(); d.geo(lathe([[.075, -.013], [.168, -.013], [.168, -.004], [.150, 0], [.168, .004], [.168, .013], [.075, .013]], 48), '#8f9296'); d.geo(lathe([[.0, .03], [.078, .03], [.082, .0]], 32), '#4a4d50'); for (let i = 0; i < 30; i++) { const a = i * 2.4, r = .095 + (i % 4) * .019; d.geo(new THREE.CircleGeometry(.0045, 6), '#17181a', 0, xf(Math.cos(a) * r, Math.sin(a) * r, .0136)); }
  const c = new Builder(), cs = new THREE.Shape(); cs.absarc(0, 0, .186, -.62, .62, false); cs.absarc(0, 0, .108, .55, -.55, true); c.geo(new THREE.ExtrudeGeometry(cs, { depth: .062, bevelEnabled: true, bevelSize: .006, bevelThickness: .008, bevelSegments: 2 }), '#b5140c', 0, xf(0, 0, -.031)); c.box(.150, 0, .042, .02, .10, .004, '#f2f2f2');
  return { tyre, rim: b.build(), disc: d.build(), cal: c.build() };
}
/** Rounded box: a sphere pushed towards its corners. */
const pill = (n = 3.2) => { const g = new THREE.SphereGeometry(1, 28, 20), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = Math.pow(Math.abs(x) ** n + Math.abs(y) ** n + Math.abs(z) ** n, -1 / n); p.setXYZ(i, x * k, y * k, z * k); } g.computeVertexNormals(); return g; };
let lampT; function lampTex() { // one round tail lamp: bright ring, reflector grid, glowing heart
  if (lampT) return lampT; const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d'); x.fillStyle = '#1a0202'; x.fillRect(0, 0, 256, 256); for (let r = 126; r > 0; r--) { const q = r / 126, ring = Math.exp(-(((q - .77) / .095) ** 2)), core = Math.exp(-((q / .20) ** 2)) * .8; x.fillStyle = `rgb(${40 + 215 * Math.min(1, ring + core)},${4 + 62 * Math.max(0, ring + core - .55)},${3 + 34 * Math.max(0, ring + core - .6)})`; x.beginPath(); x.arc(128, 128, r, 0, 7); x.fill(); }
  x.strokeStyle = 'rgba(0,0,0,.30)'; x.lineWidth = 1.6; for (let i = 0; i < 256; i += 8) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, 256); x.moveTo(0, i); x.lineTo(256, i); x.stroke(); } x.strokeStyle = '#0a0101'; x.lineWidth = 9; for (const r of [60, 122]) { x.beginPath(); x.arc(128, 128, r, 0, 7); x.stroke(); } lampT = new THREE.CanvasTexture(c); lampT.colorSpace = THREE.SRGBColorSpace; return lampT;
}

/* ---------- the player's car ---------- */
const sheets = new Map();
export function buildSkyline({ detail = .025, atlasSize = 2048, base = '#c3c8cd', livery = true, live = true } = {}) {
  const car = new THREE.Group(), chassis = new THREE.Group(); car.add(chassis);
  const key = [atlasSize, base, livery].join(); if (!sheets.has(key)) sheets.set(key, sheet(atlasSize, skylinePaint(base, livery)));
  const atlas = { ...sheets.get(key), uCockpit: { value: 0 }, uBrake: { value: 0 }, uGone: { value: [0, 0, 0, 0, 0, 0, 0] }, uCrack: { value: [0, 1, 2].map(() => new THREE.Vector4()) } };
  const body = new THREE.Mesh(mesh(SKYLINE, detail), bodyMat({ ...atlas, uMode: { value: 0 } }, live, live, true)); chassis.add(body);
  const std = o => patch(new THREE.MeshStandardMaterial(o), { car: live, glow: true });
  const paint = std({ vertexColors: true, metalness: .55, roughness: .3 }), trim = std({ vertexColors: true, metalness: .2, roughness: .45 });
  const wing = new Builder(), mir = { [-1]: new Builder(), 1: new Builder() }, lipB = new Builder(), t = new Builder();
  // rear wing: blade, end plates, stands
  const foil = new THREE.Shape(); foil.moveTo(-.15, .012); foil.quadraticCurveTo(-.02, -.012, .12, -.006); foil.quadraticCurveTo(.145, .005, .12, .018); foil.quadraticCurveTo(-.02, .026, -.155, .034);
  wing.geo(new THREE.ExtrudeGeometry(foil, { depth: 1.52, bevelEnabled: false }), base, 0, xf(-2.17, 1.235, -.76));
  for (const s of [-1, 1]) {
    { const e = new THREE.Shape(); e.moveTo(-.18, -.015); e.quadraticCurveTo(-.19, .06, -.15, .062); e.lineTo(.10, .036); e.quadraticCurveTo(.165, .02, .15, -.02); e.quadraticCurveTo(.10, -.055, -.06, -.055); e.quadraticCurveTo(-.16, -.05, -.18, -.015); wing.geo(new THREE.ExtrudeGeometry(e, { depth: .014, bevelEnabled: true, bevelSize: .004, bevelThickness: .004, bevelSegments: 2 }), base, 0, xf(-2.17, 1.235, s * .768 - .007)); }
    wing.beam(new THREE.Vector3(-2.10, .97, s * .55), new THREE.Vector3(-2.15, 1.235, s * .55), .05, base); wing.box(-2.10, 1.10, s * .55, .13, .24, .028, base);
    // mirrors
    mir[s].geo(pill(2.7), base, 0, xf(.50, 1.012, s * .905, 0, s * .16, 0, .070, .062, .108)); mir[s].geo(pill(3), base, 0, xf(.525, .965, s * .815, 0, s * .1, s * .0, .034, .017, .075));
    mir[s].geo(pill(3), '#0c0e10', 0, xf(.447, 1.012, s * .905, 0, s * .16, 0, .022, .054, .098)); mir[s].geo(pill(3), '#5d6875', 0, xf(.437, 1.012, s * .905, 0, s * .16, 0, .018, .046, .088));
    // four round tail lamps
    for (const [z, r] of [[.735, .075], [.585, .066]]) {
      const x = z > .7 ? -2.262 : -2.302, yw = z > .7 ? s * .22 : s * .06;
      t.geo(new THREE.TorusGeometry(r, .010, 8, 32).rotateY(Math.PI / 2), '#17191c', 0, xf(x - .01, .825, s * z, 0, -yw, 0)); }
  }
  // splitter, skirts, diffuser, exhaust
  const lip = new THREE.Shape(); lip.moveTo(1.72, .885); lip.lineTo(1.98, .80); lip.quadraticCurveTo(2.24, .62, 2.27, 0); lip.quadraticCurveTo(2.24, -.62, 1.98, -.80); lip.lineTo(1.72, -.885); lip.lineTo(1.72, -.6); lip.lineTo(1.72, .6);
  lipB.geo(new THREE.ExtrudeGeometry(lip, { depth: .022, bevelEnabled: true, bevelSize: .006, bevelThickness: .005, bevelSegments: 1 }).rotateX(Math.PI / 2), '#0c0d0f', 0, xf(0, .155, 0));
  for (const s of [-1, 1]) t.box(0, .16, s * .84, 1.86, .035, .08, '#0c0d0f');
  for (let i = -3; i <= 3; i++) t.box(-2.27, .19, i * .13, .26, .10, .012, '#0b0c0d');
  for (const z of [-.42, -.55]) { t.geo(new THREE.CylinderGeometry(.048, .048, .20, 24, 1, true).rotateZ(Math.PI / 2), '#c9ced3', 0, xf(-2.33, .225, z)); t.geo(new THREE.CircleGeometry(.044, 20).rotateY(-Math.PI / 2), '#020202', 0, xf(-2.38, .225, z)); }
  t.box(0, .16, 0, 4.0, .04, 1.3, '#050506');
  for (const s of [-1, 1]) for (const ax of [AX, -AX]) t.box(ax, .45, s * .50, .74, .62, .22, '#030303');
  for (const s of [-1, 1]) t.beam(new THREE.Vector3(.845, .925, s * .42 + .12), new THREE.Vector3(.60, 1.035, s * .30 - .16), .013, '#08090a'); // wipers
  t.geo(new THREE.CylinderGeometry(.003, .004, .42, 5), '#0a0a0b', 0, xf(-1.52, 1.20, -.70, 0, 0, .5));
  /** What shows once panels are gone, and what sits behind the headlamp glass. */
  function guts() {
    const g = new Builder(), k = '#0a0b0c', al = '#a2a7ac', st = '#6d7277';
    for (const s of [-1, 1]) { g.box(1.93, .652, s * .625, .10, .11, .34, k, 0, -s * .34); for (const [x, z, r] of [[2.085, .545, .040], [2.055, .655, .038]]) { g.geo(new THREE.CylinderGeometry(r, r * .7, .06, 28, 1, true).rotateZ(-Math.PI / 2), '#c5cbd1', 0, xf(x, .655, s * z)); g.geo(new THREE.SphereGeometry(r * .66, 20, 14), '#e8f2ff', live ? 3.2 : 1, xf(x - .004, .655, s * z)); g.geo(new THREE.TorusGeometry(r, .004, 8, 28).rotateY(Math.PI / 2), '#e2e6ea', 0, xf(x + .03, .655, s * z)); } g.geo(new THREE.SphereGeometry(.026, 14, 10), '#ff8c1e', .5, xf(1.94, .652, s * .765)); }
    g.box(1.45, .36, 0, 1.2, .06, 1.2, k); g.box(1.30, .60, 0, .62, .34, .30, st); for (const s of [-1, 1]) { g.box(1.30, .785, s * .075, .60, .045, .085, '#a3140e'); for (let i = 0; i < 6; i++) g.geo(new THREE.CylinderGeometry(.03, .03, .16, 10).rotateX(Math.PI / 2), al, 0, xf(1.08 + i * .088, .70, .20)); g.geo(new THREE.CylinderGeometry(.095, .095, .14, 18), k, 0, xf(1.24, .72, s * .56)); g.geo(new THREE.CylinderGeometry(.06, .06, .02, 18), al, 0, xf(1.24, .80, s * .56)); }
    g.box(1.30, .815, 0, .46, .02, .05, '#c9ced3'); g.geo(new THREE.CylinderGeometry(.05, .05, .9, 14).rotateX(Math.PI / 2), al, 0, xf(1.72, .66, 0)); g.box(1.30, .74, .34, .30, .10, .14, al); g.box(1.02, .74, -.42, .22, .16, .24, k); g.beam(new THREE.Vector3(1.24, .80, -.56), new THREE.Vector3(1.24, .80, .56), .03, al); for (const s of [-1, 1]) g.box(1.62, .55, s * .60, .55, .10, .07, st);
    g.box(1.86, .47, 0, .04, .30, .86, '#15171a'); for (let i = 0; i < 12; i++) g.box(1.885, .345 + i * .024, 0, .02, .006, .84, '#596067'); g.box(2.02, .33, 0, .07, .16, .74, al); for (let i = 0; i < 7; i++) g.box(2.06, .265 + i * .022, 0, .005, .007, .72, '#4a4f54'); g.box(2.09, .50, 0, .06, .09, 1.22, st); // radiator, intercooler, crash bar
    g.box(-2.16, .50, 0, .07, .11, 1.24, st); g.box(-1.95, .40, 0, .36, .06, 1.2, k); g.box(-2.05, .62, 0, .06, .10, 1.2, k); g.geo(new THREE.CylinderGeometry(.09, .09, .5, 18).rotateX(Math.PI / 2), al, 0, xf(-2.04, .30, -.22)); g.box(-1.95, .70, 0, .50, .04, 1.2, '#17181b'); g.geo(new THREE.CylinderGeometry(.24, .24, .12, 24), '#131416', 0, xf(-1.95, .76, .1));
    g.box(-.08, .30, 0, 1.6, .06, 1.5, k); for (const s of [-1, 1]) g.box(-.08, .30, s * .77, 1.5, .10, .08, st); const m = new THREE.Mesh(g.build(), patch(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .5, roughness: .4 }), { glow: true })); chassis.add(m); car.userData.guts = m;
  }
  // cabin
  const cab = new Builder(), din = '#31353c', dk = '#1c1f24';
  cab.box(.50, .80, 0, .52, .14, 1.44, din, .05); cab.box(.27, .66, 0, .10, .26, 1.42, dk, .05); cab.box(.36, .885, .36, .22, .075, .40, dk, .05); cab.box(.246, .875, .36, .012, .062, .32, '#0a1524', 1);
  for (const [z, r2] of [[.29, .027], [.36, .034], [.435, .027]]) cab.geo(new THREE.TorusGeometry(r2, .0022, 6, 28).rotateY(Math.PI / 2), '#cfe2ff', 1.1, xf(.238, .876, z)); cab.beam(new THREE.Vector3(.236, .876, .36), new THREE.Vector3(.236, .894, .338), .003, '#ff3a20', 2);
  cab.box(.36, .90, 0, .14, .085, .21, dk, .05); cab.box(.288, .90, 0, .010, .066, .17, '#123a66', .8); for (let i = 0; i < 6; i++) cab.box(.281, .876 + (i * 7 % 5) * .004, -.062 + i * .025, .006, .02 + (i * 7 % 5) * .008, .012, '#6fb4ff', 1); for (let i = 0; i < 3; i++) cab.box(.215, .72, -.06 + i * .06, .01, .03, .03, '#ffb35a', .5);
  cab.box(.05, .56, 0, .8, .22, .22, dk, .04); for (const s of [-1, 1]) { cab.box(-.1, .72, s * .78, 1.2, .36, .05, dk, .04); } cab.box(.18, 1.215, 0, .02, .05, .20, dk, .05);
  // bucket seats in red cloth, roll hoop, driver
  for (const s of [-1, 1]) { cab.geo(pill(3), '#7c1512', .04, xf(-.66, .82, s * .36, 0, 0, .18, .075, .33, .21)); cab.geo(pill(3), '#16181b', .04, xf(-.70, 1.12, s * .36, 0, 0, .15, .05, .10, .13)); cab.geo(pill(3), '#7c1512', .04, xf(-.40, .54, s * .36, 0, 0, .10, .26, .08, .22)); for (const q of [-1, 1]) cab.geo(pill(2.4), '#101113', .04, xf(-.60, .80, s * .36 + q * .20, 0, 0, .18, .10, .24, .035)); }
  for (const s of [-1, 1]) cab.beam(new THREE.Vector3(-.98, .55, s * .60), new THREE.Vector3(-.92, 1.20, s * .46), .035, '#8d9297'); cab.beam(new THREE.Vector3(-.92, 1.20, -.46), new THREE.Vector3(-.92, 1.20, .46), .035, '#8d9297');
  const man = new Builder(); man.geo(new THREE.CapsuleGeometry(.155, .30, 6, 16), '#20242c', .02, xf(-.50, .78, .36, 0, 0, .16, .8, 1, 1.15)); man.geo(new THREE.SphereGeometry(.098, 20, 16), '#d3a184', .02, xf(-.46, 1.125, .36, 0, 0, 0, 1, 1.18, .92)); man.geo(new THREE.SphereGeometry(.106, 20, 12, 0, 6.3, 0, 1.6), '#17120f', .02, xf(-.475, 1.15, .36, 0, 0, .25, 1.02, 1.1, .98)); for (const s of [-1, 1]) { man.beam(new THREE.Vector3(-.47, .93, .36 + s * .18), new THREE.Vector3(-.22, .76, .36 + s * .20), .075, '#20242c'); man.beam(new THREE.Vector3(-.22, .76, .36 + s * .20), new THREE.Vector3(.08, .84, .36 + s * .15), .06, '#20242c'); man.geo(new THREE.SphereGeometry(.04, 10, 8), '#d3a184', .02, xf(.09, .85, .36 + s * .15)); }
  const driver = new THREE.Mesh(man.build(), std({ vertexColors: true, roughness: .85 })); driver.userData.stiff = true; if (live) chassis.add(driver);
  const cabin = new THREE.Mesh(cab.build(), std({ vertexColors: true, roughness: .85 })); cabin.visible = live;
  const wheelRim = new Builder(); wheelRim.geo(new THREE.TorusGeometry(.172, .015, 10, 40), '#2e3238', .07); wheelRim.box(0, 0, -.01, .32, .03, .015, '#5a6068', .07); wheelRim.box(0, -.08, -.01, .035, .16, .015, '#5a6068', .07); wheelRim.geo(new THREE.CylinderGeometry(.045, .045, .04, 20).rotateX(Math.PI / 2), '#111316');
  const swPivot = new THREE.Group(), sw = new THREE.Mesh(wheelRim.build(), std({ vertexColors: true, roughness: .6 })); swPivot.position.set(.12, .80, .36); swPivot.rotation.set(0, -Math.PI / 2, 0); sw.rotation.order = 'XYZ'; const tilt = new THREE.Group(); tilt.rotation.x = -.38; tilt.add(sw); swPivot.add(tilt); cabin.add(swPivot);
  const parts = { wing: new THREE.Mesh(wing.build(), paint), mirL: new THREE.Mesh(mir[-1].build(), paint), mirR: new THREE.Mesh(mir[1].build(), paint), lip: new THREE.Mesh(lipB.build(), trim) };
  if (live) guts();
  chassis.add(cabin, ...Object.values(parts));
  // lamps that brighten under braking
  const tail = patch(new THREE.MeshStandardMaterial({ map: lampTex(), emissiveMap: lampTex(), emissive: '#ffffff', emissiveIntensity: 1.4, roughness: .06 }), { car: live }), rev = new THREE.MeshStandardMaterial({ color: '#444', emissive: '#fff', emissiveIntensity: 0, roughness: .2 });
  const lampG = [], revG = new Builder();
  for (const s of [-1, 1]) for (const [z, r] of [[.735, .072], [.585, .063]]) { const x = z > .7 ? -2.262 : -2.302, yw = z > .7 ? s * .22 : s * .06, m = xf(x - .010, .825, s * z, 0, -yw, 0); lampG.push(new THREE.CircleGeometry(r, 40).rotateY(-Math.PI / 2).applyMatrix4(m)); t.geo(new THREE.CylinderGeometry(r * 1.08, r * 1.12, .05, 40, 1, true).rotateZ(Math.PI / 2), '#0b0c0d', 0, xf(x + .010, .825, s * z, 0, -yw, 0)); }
  for (const s of [-1, 1]) revG.box(-2.395, .487, s * .40, .02, .045, .07, '#fff');
  const revLamp = new THREE.Mesh(revG.build(), rev); chassis.add(new THREE.Mesh(t.build(), trim), new THREE.Mesh(mergeGeometries(lampG), tail), revLamp);
  const pick = f => { const G = body.geometry, I = G.index, p = G.attributes.position, o = []; for (let i = 0; i < I.count; i += 3) { const a = I.getX(i), b = I.getX(i + 1), c = I.getX(i + 2); if (f(p.getX(a), p.getY(a), Math.abs(p.getZ(a)), p.getZ(a))) o.push(a, b, c); } return o; };
  const over = {}; if (live) {
    const mk = (mode, f) => { const g = new THREE.BufferGeometry(); g.setIndex(pick(f)); const m = new THREE.Mesh(g, bodyMat({ ...atlas, uMode: { value: mode } }, true, true, true)); m.userData.stiff = m.userData.shell = true; return m; };
    over.glass = mk(1, (x, y, z) => y > .90 || (x > 1.7 && y > .56 && y < .75)); Object.assign(over.glass.material, { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }); over.glass.renderOrder = 4; chassis.add(over.glass);
    over.panels = { hood: mk(2, (x, y) => x > .75 && y > .60), bumperF: mk(3, (x, y) => x > 1.72 && y < .66), bumperR: mk(4, (x, y) => x < -1.72 && y < .72), boot: mk(5, (x, y) => x < -1.62 && y > .60), doorL: mk(6, (x, y, z, q) => q < -.45 && x > -.88 && x < .75 && y > .18), doorR: mk(7, (x, y, z, q) => q > .45 && x > -.88 && x < .75 && y > .18) };
  }
  // plates
  const pc = document.createElement('canvas'); pc.width = 256; pc.height = 128; const px = pc.getContext('2d'); px.fillStyle = '#0c0d10'; px.fillRect(0, 0, 256, 128); px.strokeStyle = '#8a9097'; px.lineWidth = 4; px.strokeRect(5, 5, 246, 118);
  px.fillStyle = '#e8ebee'; px.textAlign = 'center'; px.font = '800 38px "Saira Extra Condensed",sans-serif'; px.fillText('SKYLINE', 128, 46); px.fillStyle = '#e5261b'; px.font = 'italic 900 62px "Saira Extra Condensed",sans-serif'; px.fillText('R34', 128, 106);
  const pt = new THREE.CanvasTexture(pc); pt.colorSpace = THREE.SRGBColorSpace; const plate = patch(new THREE.MeshStandardMaterial({ map: pt, roughness: .5 }));
  const pf = new THREE.Mesh(new THREE.PlaneGeometry(.33, .165).rotateY(Math.PI / 2), plate); pf.position.set(2.262, .345, 0); const pr = new THREE.Mesh(new THREE.PlaneGeometry(.33, .165).rotateY(-Math.PI / 2), plate); pr.position.set(-2.405, .47, 0); chassis.add(pf, pr);
  // wheels
  const wp = wheelParts(), tt = tyreTex(), M = { tyre: patch(new THREE.MeshStandardMaterial({ map: tt[0], bumpMap: tt[1], bumpScale: 2.2, roughness: .78 })), rim: std({ vertexColors: true, metalness: .85, roughness: .24, side: THREE.DoubleSide }), disc: std({ vertexColors: true, metalness: .85, roughness: .32, side: THREE.DoubleSide }), cal: std({ vertexColors: true, metalness: .1, roughness: .35 }) };
  const wheels = [];
  for (const [x, s] of [[AX, -1], [AX, 1], [-AX, -1], [-AX, 1]]) {
    const hub = new THREE.Group(), spin = new THREE.Group(), face = new THREE.Group(); hub.position.set(x, .327, s * .755); face.scale.z = s; hub.add(face);
    // mirrored wheels keep their outside face outwards
    spin.add(new THREE.Mesh(wp.tyre, M.tyre), new THREE.Mesh(wp.rim, M.rim), new THREE.Mesh(wp.disc, M.disc)); face.add(spin);
    const cal = new THREE.Mesh(wp.cal, M.cal); cal.rotation.z = x > 0 ? Math.PI - .25 : .25; face.add(cal); car.add(hub); wheels.push({ hub, spin, s, y0: .327 });
  }
  car.traverse(m => { if (m.isMesh) m.castShadow = m.receiveShadow = true; });
  return { group: car, chassis, body, atlas, wheels, tail, rev, cabin, steering: sw, paint, parts, driver, plates: [pf, pr], revLamp, ...over };
}

/* ---------- everybody else ---------- */
export function trafficTypes(cell = .08) {
  const wheels = (axles, z, r) => { const b = new Builder(); for (const s of [-1, 1]) { b.geo(pill(2.7), '#17191c', 0, xf(axles[0] - .62, 1.03, s * (z + .17), 0, s * .15, 0, .05, .06, .09)); for (const x of axles) for (let i = 0; i < 6; i++) { const q = i * 1.0472; b.beam(new THREE.Vector3(x, r, s * (z + .098)), new THREE.Vector3(x + Math.cos(q) * r * .6, r + Math.sin(q) * r * .6, s * (z + .102)), .035, '#b9bfc4'); } } for (const x of axles) for (const s of [-1, 1]) { b.geo(new THREE.CylinderGeometry(r, r, .19, 18).rotateX(Math.PI / 2), '#0b0b0c', 0, xf(x, r, s * z)); b.geo(new THREE.CylinderGeometry(r * .62, r * .62, .2, 14).rotateX(Math.PI / 2), '#25282b', 0, xf(x, r, s * z)); b.box(x, r + .12, s * (z - .16), r * 2.2, r * 1.6, .1, '#030303'); } return b; };
  const vc = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .55, metalness: .1 }), { glow: true });
  const mk = (S, o, colors, weight, half, extra) => { const w = wheels(S.axles, S.width[2][1] - .1, S.wheelY); extra?.(w); return { geo: mesh(S, cell), mat: bodyMat(sheet(1024, trafficPaint(S, o)), false), parts: w.build(), pmat: vc, colors, weight, hl: half[0], hw: half[1], lamp: { f: S.nose[2][1], r: S.tail[1][1], y: .68, z: .66 } }; };
  const T = [
    mk(SEDAN, {}, ['#e9ebec', '#22262b', '#0d1017', '#8b9299', '#41566e', '#6d1f22'], 4, [2.25, .86]),
    mk(SEDAN, { taxi: 1 }, ['#101a33', '#14301f', '#0c0c0e'], 3, [2.25, .86], w => { w.box(-.35, 1.55, 0, .18, .13, .42, '#ffd27a', 2.4); w.box(.62, .98, -.3, .03, .06, .2, '#ff3322', 3); }),
    mk(KEI, {}, ['#f0f1ef', '#d8c9a6', '#9fb7c4', '#e7b8bd', '#2c2f33', '#7f9c86'], 4, [1.7, .74]),
  ];
  // delivery truck
  const b = new Builder(), H = 3.0; b.box(-.75, 1.75, 0, 4.4, 2.35, 2.05, '#e9ecee'); b.box(-.75, 1.75, 0, 4.42, .35, 2.07, '#1d6b52'); b.box(-.75, .5, 0, 4.4, .16, 1.9, '#17191b'); b.box(2.25, 1.35, 0, 1.45, 1.75, 1.95, '#dfe3e6'); b.box(2.3, 1.72, 0, 1.42, .62, 1.97, '#05070a'); b.box(2.985, 1.72, 0, .02, .7, 1.75, '#05070a'); b.box(2.98, .55, 0, .06, .28, 1.9, '#2a2d30');
  for (const s of [-1, 1]) { b.box(3.0, .82, s * .78, .04, .16, .3, '#fff2d8', 4); b.box(-2.97, .62, s * .8, .04, .16, .32, '#ff1a0a', 1.8); b.box(2.5, 2.6, s * .6, .1, .06, .16, '#ffb050', 2); }
  for (const x of [2.1, -1.7]) for (const s of [-1, 1]) b.geo(new THREE.CylinderGeometry(.42, .42, .26, 18).rotateX(Math.PI / 2), '#0b0b0c', 0, xf(x, .42, s * .86));
  T.push({ geo: null, parts: b.build(), pmat: vc, colors: ['#fff'], weight: 1.4, hl: 3.0, hw: 1.03, heavy: 2.6, lamp: { f: 3.0, r: -2.95, y: .8, z: .78 } });
  return T;
}
export function rivalCar(color) {
  const c = buildSkyline({ detail: .05, atlasSize: 1024, base: '#ffffff', livery: false, live: false }); c.body.material.color.set(color); c.paint.color.set(color); return c;
}
