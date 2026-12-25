import * as THREE from 'three';
import { rng } from './util.js';

const cv = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
const tex = (c, { srgb = true, repeat = true, aniso = 8 } = {}) => { const t = new THREE.CanvasTexture(c); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; return t; };
export const FONT = '"Dela Gothic One","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",sans-serif';

/* Generic, made-up shop words: ramen, karaoke, coffee, bathhouse and so on. */
export const VERT = ['居酒屋', 'ラーメン', 'カラオケ', '焼肉', '寿司', '喫茶店', '大衆酒場', 'ホテル', '麻雀', '薬局', '古本', '歯科', '占い', '餃子', 'うどん', '焼鳥', '珈琲', '銭湯', '質屋', '花屋', 'ゲーム', '電器', '古着', '写真館', 'スナック', '月光', '夜猫', '星空', '立呑み', '天ぷら', '定食', '雨宿り'];
export const HORZ = ['ラーメン 月', '居酒屋 夜猫', 'カラオケ 星', 'くすり', '本と珈琲', '焼肉 大将', '寿司 波', 'ゲームセンター', '深夜食堂', '喫茶 雨宿り', 'でんき館', '花と緑', '回転寿司', '古着屋', '洋食 灯', 'コンビニ 24'];
export const TEXTS = VERT.join('') + HORZ.join('') + '止まれ湾岸線環状線中央出口入口↑↗夜の東都電脳祭新作発売中雨の日も走れ交番桜峠';

/** Tileable value noise, four independent channels. */
export function noise(size = 256) {
  const r = rng(7), d = new Uint8Array(size * size * 4);
  for (let ch = 0; ch < 4; ch++) {
    const acc = new Float32Array(size * size); let amp = 1, tot = 0;
    for (let f = 4; f <= 64; f *= 2) {
      const g = new Float32Array(f * f).map(() => r());
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const u = x / size * f, v = y / size * f, i = u | 0, j = v | 0; let a = u - i, b = v - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b);
        const G = (i, j) => g[(i % f) + (j % f) * f];
        acc[x + y * size] += amp * ((G(i, j) * (1 - a) + G(i + 1, j) * a) * (1 - b) + (G(i, j + 1) * (1 - a) + G(i + 1, j + 1) * a) * b);
      }
      tot += amp; amp *= .55;
    }
    for (let i = 0; i < size * size; i++) d[i * 4 + ch] = Math.max(0, Math.min(255, ((acc[i] / tot - .5) * 1.7 + .5) * 255));
  }
  const t = new THREE.DataTexture(d, size, size); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
}

export function asphalt(size = 1024) {
  const [c, x] = cv(size, size), [n, nx] = cv(size, size), r = rng(3), H = new Float32Array(size * size), im = x.createImageData(size, size), nm = nx.createImageData(size, size), W = i => (i + size) % size;
  for (let k = 0; k < size * size * .20; k++) { const cx = r() * size | 0, cy = r() * size | 0, v = .35 + r() * .65, R = 1 + r() * 1.7; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const d = Math.hypot(i, j) / R; if (d < 1) { const q = W(cy + j) * size + W(cx + i); H[q] = Math.max(H[q], v * Math.sqrt(1 - d * d)); } } }
  for (let y = 0; y < size; y++) for (let X = 0; X < size; X++) { const i = y * size + X, h = H[i], v = 34 + h * 38 + (r() - .5) * 12 + (h > .93 ? 46 : 0); im.data.set([v, v * 1.01, v * 1.045, 255], i * 4); const gx = H[y * size + W(X - 1)] - H[y * size + W(X + 1)], gy = H[W(y + 1) * size + X] - H[W(y - 1) * size + X]; nm.data.set([128 + gx * 85, 128 + gy * 85, 235, 255], i * 4); }
  x.putImageData(im, 0, 0); nx.putImageData(nm, 0, 0); x.strokeStyle = 'rgba(8,8,9,.5)';
  for (let k = 0; k < 9; k++) { let px = r() * size, py = r() * size; x.lineWidth = 1 + r() * 2.5; x.beginPath(); x.moveTo(px, py); for (let i = 0; i < 18; i++) { px += (r() - .5) * 70; py += r() * 34; x.lineTo(px, py); } x.stroke(); }
  return { map: tex(c, { aniso: 16 }), normal: tex(n, { srgb: false, aniso: 16 }) };
}
/** A spray of leaves with real gaps between them. */
export function leafSpray(kind) {
  if (kind === 'cedar') { const [c, x] = cv(256, 256), r = rng(23), cols = ['#2f4a26', '#3b5a2d', '#25401f', '#4a6a35']; for (let i = 0; i < 520; i++) { const v = Math.sqrt(r()), w = 20 + 105 * Math.sin(Math.min(1, v * 1.15) * 2.7), X = 128 + (r() * 2 - 1) * w, Y = v * 236 + 6; x.strokeStyle = r.pick(cols); x.lineWidth = 3 + r() * 4; x.beginPath(); x.moveTo(X, Y); x.lineTo(X + (X - 128) * .16 + (r() - .5) * 10, Y + 12 + r() * 16); x.stroke(); } return tex(c, { repeat: false }); }
  const [c, x] = cv(256, 256), r = rng(kind === 'ginkgo' ? 21 : 22); const cols = kind === 'ginkgo' ? ['#e0b52c', '#c99a1d', '#efcf52', '#a98a22', '#8f9130'] : ['#f9d6e0', '#f3b9ca', '#fdeef2', '#e99db4'];
  for (let i = 0; i < 120; i++) { const a = r() * 6.283, d = Math.sqrt(r()) * 104, px = 128 + Math.cos(a) * d, py = 128 + Math.sin(a) * d, s = kind === 'ginkgo' ? 10 + r() * 8 : 6 + r() * 6; x.save(); x.translate(px, py); x.rotate(r() * 6.283); x.fillStyle = r.pick(cols); x.beginPath(); if (kind === 'ginkgo') { x.moveTo(0, s * .8); x.quadraticCurveTo(-s * .5, 0, -s, -s * .3); x.quadraticCurveTo(-s * .5, -s, 0, -s * .55); x.quadraticCurveTo(s * .5, -s, s, -s * .3); x.quadraticCurveTo(s * .5, 0, 0, s * .8); } else for (let k = 0; k < 5; k++) { const q = k * 1.2566; x.moveTo(0, 0); x.ellipse(Math.cos(q) * s * .55, Math.sin(q) * s * .55, s * .55, s * .36, q, 0, 7); } x.fill(); x.restore(); }
  const t = tex(c, { repeat: false }); return t;
}
export function paving() {
  const [c, x] = cv(256, 256), r = rng(9); x.fillStyle = '#55565a'; x.fillRect(0, 0, 256, 256);
  for (let j = 0; j < 8; j++) for (let i = 0; i < 4; i++) { const v = 118 + (r() - .5) * 26; x.fillStyle = `rgb(${v},${v * .985},${v * .95})`; x.fillRect(i * 64 + (j % 2) * 32 + 1, j * 32 + 1, 62, 30); if (i === 3 && j % 2) x.fillRect(-31, j * 32 + 1, 62, 30); }
  return tex(c, { aniso: 16 });
}

/** Packs a height canvas and a glass mask into one texture: RG = slope, B = glass. */
function relief(hc, gc) {
  const w = hc.width, H = hc.getContext('2d').getImageData(0, 0, w, w).data, G = gc.getContext('2d').getImageData(0, 0, w, w).data, d = new Uint8Array(w * w * 4), at = (x, y) => H[(((y + w) % w) * w + (x + w) % w) * 4];
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, k = ((w - 1 - y) * w + x) * 4; d[k] = Math.max(0, Math.min(255, 128 + (at(x - 1, y) - at(x + 1, y)) * .55)); d[k + 1] = Math.max(0, Math.min(255, 128 + (at(x, y + 1) - at(x, y - 1)) * .55)); d[k + 2] = G[i]; d[k + 3] = 255; }
  const t = new THREE.DataTexture(d, w, w); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
}
/** Facades: 8 bays by 8 floors. Returns colour, lit-window and relief maps. The rooms behind the glass are drawn by the shader. */
export function facades(q = 1) {
  const S = q >= 1 ? 1024 : 512, C = S / 8, out = [];
  const lights = ['#ffd9a0', '#ffe9c8', '#fff4e2', '#dfeaff', '#cfe0ff', '#ffc477'];
  const kinds = [
    { wall: '#7d7b77', name: 'office', lit: .42, rough: .55 }, { wall: '#1d262f', name: 'glass', lit: .50, rough: .18 }, { wall: '#a59a8b', name: 'flats', lit: .38, rough: .85 },
    { wall: '#6b4a3d', name: 'tile', lit: .36, rough: .7 }, { wall: '#8f9396', name: 'zakkyo', lit: .55, rough: .7 }, { wall: '#c3beb4', name: 'pale', lit: .34, rough: .85 }];
  kinds.forEach((K, n) => {
    const r = rng(100 + n), [a, x] = cv(S, S), [b, e] = cv(S, S), [hc, h] = cv(S, S), [gc, gl] = cv(S, S); h.fillStyle = '#999'; h.fillRect(0, 0, S, S); gl.fillStyle = '#000'; gl.fillRect(0, 0, S, S); x.fillStyle = K.wall; x.fillRect(0, 0, S, S); e.fillStyle = '#000'; e.fillRect(0, 0, S, S);
    for (let i = 0; i < 500; i++) { x.fillStyle = `rgba(${r() > .5 ? '255,255,255' : '0,0,0'},${r() * .05})`; x.fillRect(r() * S, r() * S, r() * C, r() * C * 2); }
    if (K.name === 'tile' || K.name === 'pale') { x.fillStyle = 'rgba(0,0,0,.13)'; for (let y = 0; y < S; y += C / 14) x.fillRect(0, y, S, 1); for (let y = 0; y < S; y += C / 7) x.fillRect(y, 0, 1, S); }
    for (let j = 0; j < 8; j++) {
      const rowLit = r() < (K.name === 'office' || K.name === 'glass' ? .4 : 0), rowDark = r() < .18;
      for (let i = 0; i < 8; i++) {
        let [wx, wy, ww, wh] = { office: [.06, .22, .88, .52], glass: [.02, .03, .96, .94], flats: [.12, .16, .76, .56], tile: [.2, .2, .6, .52], zakkyo: [.05, .14, .9, .66], pale: [.26, .2, .48, .5] }[K.name];
        const X = (i + wx) * C, Y = (j + wy) * C, W = ww * C, H = wh * C;
        x.fillStyle = '#0c1117'; x.fillRect(X, Y, W, H); h.fillStyle = '#c4c4c4'; h.fillRect(X - C * .03, Y - C * .03, W + C * .06, H + C * .06); h.fillStyle = '#2c2c2c'; h.fillRect(X, Y, W, H); gl.fillStyle = '#fff'; gl.fillRect(X, Y, W, H); x.fillStyle = 'rgba(255,255,255,.10)'; x.fillRect(X - C * .03, Y + H, W + C * .06, C * .035); x.fillStyle = 'rgba(0,0,0,.38)'; x.fillRect(X - C * .02, Y + H + C * .035, W + C * .04, C * .05); const g = x.createLinearGradient(0, Y, 0, Y + H); g.addColorStop(0, 'rgba(110,130,160,.30)'); g.addColorStop(1, 'rgba(20,25,35,.1)'); x.fillStyle = g; x.fillRect(X, Y, W, H);
        const on = rowLit ? r() < .93 : rowDark ? r() < .06 : r() < K.lit;
        if (on) {
          const col = rowLit ? '#eaf0ff' : r.pick(lights), k = .35 + r() * .65; e.globalAlpha = k * (rowLit ? .75 : 1); e.fillStyle = col; e.fillRect(X, Y, W, H);
          const t = r(); e.fillStyle = 'rgba(10,8,6,.62)';
          if (t < .25) { e.fillRect(X, Y, W * .22, H); e.fillRect(X + W * .78, Y, W * .22, H); } else if (t < .42) for (let y = 0; y < H * .7; y += C / 20) e.fillRect(X, Y + y, W, C / 45);
        }
        // frames
        x.fillStyle = K.name === 'glass' ? '#2c3640' : '#33373b'; e.fillStyle = '#000';
        const bars = K.name === 'zakkyo' || K.name === 'office' ? [.33, .66] : [.5]; for (const m of bars) { x.fillRect(X + W * m - C * .012, Y, C * .024, H); e.fillRect(X + W * m - C * .012, Y, C * .024, H); h.fillStyle = '#8a8a8a'; h.fillRect(X + W * m - C * .018, Y, C * .036, H); gl.fillStyle = '#000'; gl.fillRect(X + W * m - C * .012, Y, C * .024, H); }
        if (K.name === 'flats') { // balcony
          x.fillStyle = '#b9ae9e'; x.fillRect(i * C, (j + .70) * C, C, C * .24); e.fillRect(i * C, (j + .70) * C, C, C * .24); for (const [q5, v5] of [[h, '#e0e0e0'], [gl, '#000']]) { q5.fillStyle = v5; q5.fillRect(i * C, (j + .70) * C, C, C * .24); } x.fillStyle = 'rgba(0,0,0,.45)'; x.fillRect(i * C, (j + .94) * C, C, C * .06); x.fillStyle = '#7f776b'; x.fillRect(i * C, j * C, C * .05, C);
          if (r() < .4) { x.fillStyle = r.pick(['#d8d8dc', '#8fa7bd', '#c79b9b', '#e8e2c8']); for (let q4 = 0; q4 < 4; q4++) x.fillRect((i + .2 + q4 * .15) * C, (j + .50) * C, C * .1, C * .2); }
        }
        if (K.name === 'zakkyo' && r() < .35) { x.fillStyle = '#c9ccce'; x.fillRect((i + .1) * C, (j + .82) * C, C * .24, C * .14); x.fillStyle = '#4a4d50'; x.beginPath(); x.arc((i + .19) * C, (j + .89) * C, C * .05, 0, 7); x.fill(); }
      }
      if (K.name !== 'glass') { x.fillStyle = 'rgba(0,0,0,.18)'; x.fillRect(0, (j + .985) * C, S, C * .015); h.fillStyle = '#666'; h.fillRect(0, (j + .97) * C, S, C * .03); }
    }
    for (let i = 0; i < 260; i++) { const y0 = r() * S, l = C * (.3 + r() * 1.4), g = x.createLinearGradient(0, y0, 0, y0 + l); g.addColorStop(0, `rgba(12,10,8,${.05 + r() * .13})`); g.addColorStop(1, 'rgba(12,10,8,0)'); x.fillStyle = g; x.fillRect(r() * S, y0, 2 + r() * C * .09, l); }
    out.push({ relief: relief(hc, gc), map: tex(a), emissiveMap: tex(b), roughness: K.rough, metalness: K.name === 'glass' ? .35 : 0, name: K.name });
  });
  return out;
}

/** 16 shopfronts, 4 by 4. */
export function shops() {
  const [a, x] = cv(2048, 1024), [b, e] = cv(2048, 1024), r = rng(41), both = f => { f(x, 0); f(e, 1); };
  e.fillStyle = '#000'; e.fillRect(0, 0, 2048, 1024);
  for (let n = 0; n < 16; n++) {
    const X = (n % 4) * 512, Y = (n >> 2) * 256, pal = [['#c8281e', '#fff4d8'], ['#174f9c', '#f3f7ff'], ['#0d7a4e', '#ffffff'], ['#e8a21c', '#2b1408'], ['#241a16', '#ffcf7a'], ['#7a1f52', '#ffe3f2'], ['#e9e4d6', '#7e1d14'], ['#101820', '#7fe6ff']][n % 8];
    x.fillStyle = '#2a2724'; x.fillRect(X, Y, 512, 256);
    const warm = n % 3 !== 1; both((c, i) => { const g = c.createLinearGradient(0, Y + 60, 0, Y + 250); g.addColorStop(0, warm ? '#ffdc9e' : '#eef5ff'); g.addColorStop(1, warm ? '#8a5526' : '#8fa3b8'); c.globalAlpha = i ? .8 : .35; c.fillStyle = g; c.fillRect(X + 14, Y + 66, 484, 182); c.globalAlpha = 1; });
    if (n % 4 === 1) for (let s = 0; s < 4; s++) for (let k = 0; k < 34; k++) { if (r() < .9) { const h = 12 + r() * 14, col = `hsl(${r() * 360},${20 + r() * 45}%,${30 + r() * 35}%)`; both((c, i) => { c.globalAlpha = i ? .5 : .8; c.fillStyle = col; c.fillRect(X + 18 + k * 14, Y + 116 + s * 34 - h, 11, h); }); } if (k === 0) both(c => { c.globalAlpha = .8; c.fillStyle = '#e9eef2'; c.fillRect(X + 14, Y + 117 + s * 34, 484, 3); }); }
    else if (n % 4 !== 3) { // a small kitchen counter: shelves of bottles, pendant lamps, stools
      both((c, i) => { c.globalAlpha = 1; const g = c.createLinearGradient(0, Y + 60, 0, Y + 250); g.addColorStop(0, '#3a1f10'); g.addColorStop(.5, '#a8642c'); g.addColorStop(1, '#2a1509'); c.fillStyle = g; c.fillRect(X + 14, Y + 66, 484, 182); for (let k = 0; k < 5; k++) { const px = X + 60 + k * 98, q = c.createRadialGradient(px, Y + 112, 2, px, Y + 118, 74); q.addColorStop(0, 'rgba(255,226,160,1)'); q.addColorStop(.15, 'rgba(255,190,100,.6)'); q.addColorStop(1, 'rgba(255,160,70,0)'); c.fillStyle = q; c.fillRect(px - 76, Y + 66, 152, 160); }
        for (let k = 0; k < 40; k++) { c.fillStyle = ['#5a7a4a', '#7a3a22', '#c9b48c', '#38525e'][k % 4]; c.fillRect(X + 24 + k * 12, Y + 140, 6, 18); } c.fillStyle = '#5b3216'; c.fillRect(X + 14, Y + 186, 484, 12); c.fillStyle = '#1d0f07'; c.fillRect(X + 14, Y + 198, 484, 50); });
    } else { // a clothes shop: rails of coats under warm spots
      const cl = ['#7d2530', '#2b3a55', '#d9d2c4', '#3a3a3c', '#8a6b45', '#4f5f4c', '#b9a78d'], G = Array.from({ length: 54 }, () => [r.pick(cl), 34 + r() * 26, r()]);
      both((c, i) => { c.globalAlpha = 1; const g = c.createLinearGradient(0, Y + 60, 0, Y + 250); g.addColorStop(0, '#8d7c68'); g.addColorStop(.6, '#5d5044'); g.addColorStop(1, '#2c2620'); c.fillStyle = g; c.fillRect(X + 14, Y + 66, 484, 182); for (let k = 0; k < 4; k++) { const px = X + 74 + k * 122, q = c.createRadialGradient(px, Y + 104, 4, px, Y + 116, 84); q.addColorStop(0, 'rgba(255,238,205,.85)'); q.addColorStop(1, 'rgba(255,225,180,0)'); c.fillStyle = q; c.fillRect(px - 86, Y + 66, 172, 170); }
        for (const [q, oy] of [[0, 104], [1, 172]]) { c.fillStyle = '#1b1a19'; c.fillRect(X + 26, Y + oy - 4, 460, 3); G.slice(q * 27, q * 27 + 27).forEach(([col, h, d], k) => { if (d < .12) return; const px = X + 30 + k * 17; c.fillStyle = col; c.globalAlpha = .9; c.beginPath(); c.moveTo(px + 5, Y + oy); c.lineTo(px + 9, Y + oy); c.lineTo(px + 14, Y + oy + 7); c.lineTo(px + 15, Y + oy + h); c.lineTo(px, Y + oy + h); c.lineTo(px, Y + oy + 7); c.fill(); c.globalAlpha = .25; c.fillStyle = '#000'; c.fillRect(px + 11, Y + oy + 6, 4, h - 6); c.globalAlpha = 1; }); } }); }
    both((c, i) => { c.globalAlpha = .9; c.fillStyle = '#0c0a09'; if (n % 4 === 0) for (let k = 0; k < 3; k++) { const px = X + 40 + r() * 420; c.fillRect(px, Y + 160, 24, 60); c.beginPath(); c.arc(px + 12, Y + 150, 11, 0, 7); c.fill(); } });
    if (n % 4 === 0 || n % 4 === 2) both((c, i) => { c.fillStyle = pal[0]; c.globalAlpha = i ? .4 : 1; for (let k = 0; k < 5; k++) c.fillRect(X + 190 + k * 27, Y + 72, 25, 62); c.globalAlpha = 1; });
    both((c, i) => { c.fillStyle = pal[0]; c.globalAlpha = i ? .75 : 1; c.fillRect(X + 4, Y + 4, 504, 56); c.globalAlpha = 1; c.fillStyle = pal[1]; c.font = `40px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(HORZ[n], X + 256, Y + 34, 480); });
  }
  return { map: tex(a, { repeat: false }), emissiveMap: tex(b, { repeat: false }) };
}

const NEON = ['#ff2d3f', '#ff7a1a', '#ffd23a', '#38e08a', '#2fd4ff', '#3a7bff', '#ff4fa8', '#ffffff'];
/** 32 vertical signs, 8 by 4 cells of 128 x 512. */
export function bladeSigns() {
  const [a, x] = cv(1024, 2048), r = rng(77);
  VERT.forEach((t, n) => {
    const X = (n % 8) * 128, Y = (n >> 3) * 512, c = NEON[n * 5 % 8], style = n % 3; x.fillStyle = style === 0 ? c : style === 1 ? '#f6f1e4' : '#0a0b10'; x.fillRect(X, Y, 128, 512);
    if (style === 2) { x.strokeStyle = c; x.lineWidth = 7; x.strokeRect(X + 9, Y + 9, 110, 494); }
    x.fillStyle = style === 0 ? (c === '#ffffff' || c === '#ffd23a' ? '#a3130c' : '#ffffff') : style === 1 ? ['#b3140f', '#10316f', '#14110f'][n % 3] : c; x.textAlign = 'center'; x.textBaseline = 'middle';
    const L = [...t], h = Math.min(104, 452 / L.length); x.font = `${h * .92}px ${FONT}`; L.forEach((ch, i) => { const y = Y + 256 + (i - (L.length - 1) / 2) * h * 1.04; if (ch === 'ー') { x.save(); x.translate(X + 64, y); x.rotate(Math.PI / 2); x.fillText(ch, 0, 0); x.restore(); } else x.fillText(ch, X + 64, y); });
  });
  return tex(a, { repeat: false });
}
/** Big screens: six made-up adverts. */
export function screens() {
  const [a, x] = cv(1536, 512), W = 512, H = 256, ads = [['夜の東都', '#0b1e6b', '#ff3b6b'], ['新作発売中', '#e8361c', '#ffe36a'], ['電脳祭', '#07251f', '#3dffb0'], ['雨の日も', '#113a7a', '#a9e2ff'], ['深夜食堂', '#7a1410', '#ffd9a0'], ['走れ', '#101114', '#ffffff']], r = rng(5);
  ads.forEach(([t, bg, fg], i) => {
    const X = (i % 3) * W, Y = (i / 3 | 0) * H; x.save(); x.beginPath(); x.rect(X, Y, W, H); x.clip(); const g = x.createLinearGradient(X, Y, X + W, Y + H); g.addColorStop(0, bg); g.addColorStop(1, fg); x.fillStyle = g; x.fillRect(X, Y, W, H);
    x.globalAlpha = .5; for (let k = 0; k < 9; k++) { x.fillStyle = k % 2 ? fg : bg; x.beginPath(); if (i % 2) x.arc(X + r() * W, Y + r() * H, 20 + r() * 90, 0, 7); else { const q = r() * W; x.moveTo(X + q, Y); x.lineTo(X + q + 60, Y); x.lineTo(X + q - 60, Y + H); x.lineTo(X + q - 120, Y + H); } x.fill(); }
    x.globalAlpha = 1; x.font = `96px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineWidth = 14; x.strokeStyle = bg; x.strokeText(t, X + W / 2, Y + H / 2, W - 40); x.fillStyle = '#fff'; x.fillText(t, X + W / 2, Y + H / 2, W - 40); x.restore();
  });
  return tex(a, { repeat: false });
}
/** Road decals: 止まれ, arrows, manhole. */
export function decals() {
  const [a, x] = cv(512, 512); x.clearRect(0, 0, 512, 512); x.fillStyle = '#e4e4de'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.save(); x.scale(1, 1.0); x.font = `84px ${FONT}`; [...'止まれ'].forEach((c, i) => x.fillText(c, 64, 50 + i * 82)); x.restore();
  x.beginPath(); x.moveTo(192, 10); x.lineTo(232, 90); x.lineTo(203, 90); x.lineTo(203, 246); x.lineTo(181, 246); x.lineTo(181, 90); x.lineTo(152, 90); x.fill();
  x.fillStyle = '#33363a'; x.beginPath(); x.arc(384, 128, 118, 0, 7); x.fill(); x.strokeStyle = '#5b5f64'; x.lineWidth = 8; for (const r of [108, 78, 46]) { x.beginPath(); x.arc(384, 128, r, 0, 7); x.stroke(); } for (let i = 0; i < 12; i++) { x.beginPath(); x.moveTo(384 + Math.cos(i * .5236) * 46, 128 + Math.sin(i * .5236) * 46); x.lineTo(384 + Math.cos(i * .5236) * 108, 128 + Math.sin(i * .5236) * 108); x.stroke(); }
  const t = tex(a, { repeat: false }); t.premultiplyAlpha = false; return t;
}
export function roadSigns() {
  const [a, x] = cv(1024, 512), d = [['湾岸線', 'Bayside', '↑'], ['環状線', 'Loop', '↗'], ['中央', 'Chuo', '↑'], ['出口', 'Exit', '↗']];
  d.forEach(([j, e, ar], i) => { const X = (i % 2) * 512, Y = (i >> 1) * 256; x.fillStyle = i === 3 ? '#0b6b45' : '#0d3f93'; x.fillRect(X, Y, 512, 256); x.strokeStyle = '#f2f4f6'; x.lineWidth = 6; x.strokeRect(X + 12, Y + 12, 488, 232); x.fillStyle = '#fff'; x.textBaseline = 'middle'; x.textAlign = 'left'; x.font = `84px ${FONT}`; x.fillText(j, X + 40, Y + 96, 320); x.font = '600 58px "Saira Semi Condensed",sans-serif'; x.fillText(e, X + 44, Y + 188); x.textAlign = 'center'; x.font = `130px ${FONT}`; x.fillText(ar, X + 420, Y + 128); });
  return tex(a, { repeat: false });
}
export function halo() { const [c, x] = cv(128, 128); const g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.12, 'rgba(255,255,255,.55)'); g.addColorStop(.4, 'rgba(255,255,255,.12)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return tex(c, { repeat: false }); }
export function beam() { // two soft lobes; the lamps sit at the bottom edge
  const [c, x] = cv(96, 192), im = x.createImageData(96, 192); for (let j = 0; j < 192; j++) for (let i = 0; i < 96; i++) { const f = 1 - j / 191, u = i / 95 * 2 - 1; let v = 0; for (const s of [-.16, .16]) { const w = .07 + f * .46, d = (u - s * (1 - f * .35)) / w; v += Math.exp(-d * d * 1.6); } const edge = Math.min(1, (1 - Math.abs(u)) * 4), k = Math.min(1, v * .62) * Math.min(1, f * 9) * Math.pow(1 - f, 1.25) * edge; im.data.set([255, 255, 255, k * 255], (j * 96 + i) * 4); } x.putImageData(im, 0, 0); return tex(c, { repeat: false }); }
export function shadowTex() { const [c, x] = cv(128, 64), im = x.createImageData(128, 64), sm = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); }; for (let j = 0; j < 64; j++) for (let i = 0; i < 128; i++) { const u = Math.abs(i / 127 * 2 - 1), v = Math.abs(j / 63 * 2 - 1); im.data[(j * 128 + i) * 4 + 3] = 255 * sm(1, .62, u) * sm(1, .45, v); } x.putImageData(im, 0, 0); return tex(c, { repeat: false }); }
