import * as THREE from 'three';
import { clamp, lerp, rng, obb, wrapPi, patch, Builder, xf, U } from './util.js';
import { XS, ZS, lanesFor, KERB } from './city.js';
import { trafficTypes, rivalCar } from './carbody.js';
import * as TX from './textures.js';

const DIR = [[1, 0, 0], [0, -1, Math.PI / 2], [-1, 0, Math.PI], [0, 1, -Math.PI / 2]]; // +x, -z, -x, +z
const NX = XS.length, NZ = ZS.length;
const node = (w, i, j) => i < 0 || j < 0 || i >= NX || j >= NZ ? null : w.nodes[i * NZ + j];
const lineW = (n, d) => d % 2 ? XS[n.i].w : ZS[n.j].w;
/** Point s metres from node n heading d, off metres left of centre. */
const pt = (n, d, s, off) => { const [dx, dz, y] = DIR[d]; return [n.x + dx * s - Math.sin(y) * off, n.z + dz * s - Math.cos(y) * off]; };
const half = (n, d) => d % 2 ? n.hz : n.hx;
const CYC = 26;
export const phase = (n, axis, t) => { const p = (t + n.off) % CYC, q = axis === 'x' ? p : (p + CYC / 2) % CYC; return q < 9.5 ? 0 : q < 11.5 ? 1 : 2; }; // go, caution, stop

export class Traffic {
  constructor(scene, world, Q) {
    this.world = world; this.scene = scene; this.r = rng(99); this.list = []; this.types = trafficTypes(); this.max = Q.traffic; this.t = 0; this.rivals = []; this.parkMax = Q.parked;
    const cap = Q.traffic + 4 + Q.parked; for (const T of this.types) { T.meshes = [[T.geo, T.mat], [T.parts, T.pmat]].filter(m => m[0]).map(([g, m]) => { const im = new THREE.InstancedMesh(g, m, cap); im.frustumCulled = false; im.count = 0; im.castShadow = im.receiveShadow = true; scene.add(im); return im; }); if (T.geo) { T.meshes[0].setColorAt(0, new THREE.Color('#fff')); } }
    const n = (cap + 6) * 4; this.lp = new THREE.BufferGeometry(); this.lp.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); this.lp.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this.lamps = new THREE.Points(this.lp, new THREE.PointsMaterial({ map: world.halo, size: 1.5, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); this.lamps.frustumCulled = false; scene.add(this.lamps);
    const flat = (tex, w, l, off, o) => { const g = new THREE.PlaneGeometry(l, w); g.rotateX(-Math.PI / 2); const u = g.attributes.uv; for (let i = 0; i < 4; i++) { const a = u.getX(i), b = u.getY(i); o.beam ? u.setXY(i, b, a) : 0; } g.translate(off, 0, 0); const m = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, ...o.m }), cap + 10); m.frustumCulled = false; m.layers.set(1); m.renderOrder = o.beam ? 3 : 2; scene.add(m); return m; };
    this.beams = flat(TX.beam(), 11, 26, 15.1, { beam: true, m: { blending: THREE.AdditiveBlending, color: new THREE.Color(.42, .39, .33) } }); this.shadows = flat(TX.shadowTex(), 2.7, 5.9, 0, { m: { opacity: .8 } });
  }
  /** Cars left at the kerb. They stay put until somebody hits them. */
  park(list) { this.parked = list.map(p => { const ty = this.r() < .1 ? 1 : this.r() < .5 ? 0 : 2, c = this.make(ty); Object.assign(c, p, { home: p, parked: true, sp: 0 }); return c; }); }
  make(type) { const T = this.types[type], r = this.r; const c = { type, T, color: new THREE.Color(r.pick(T.colors)), hl: T.hl, hw: T.hw, m: 1300 * (T.heavy || 1), iz: 2100 * (T.heavy || 1) ** 1.4, x: 0, z: 0, y: 0, yaw: 0, vx: 0, vz: 0, r: 0, sp: 8, cruise: 9 + r() * 6, ox: 0, oz: 0, oy: 0, loose: 0, wait: 0, brake: 0, lat: 0 }; return c; }
  place(c, n, d, s, lane) { const L = lanesFor(lineW(n, d)); c.n = n; c.d = d; c.s = s; c.lane = clamp(lane, 0, L.length - 1); c.off = L[c.lane]; c.turn = null; c.next = null; c.ox = c.oz = c.oy = 0; c.loose = 0; c.wait = 0; const [i, j] = [n.i + DIR[d][0], n.j + DIR[d][1]]; c.to = node(this.world, i, j); c.L = Math.abs(d % 2 ? c.to.z - n.z : c.to.x - n.x); this.pose(c); }
  pose(c) { let x, z, yaw; if (c.turn) { const t = clamp(c.ts / c.turn.len, 0, 1), { a, b, e } = c.turn, u = 1 - t; x = u * u * a[0] + 2 * u * t * b[0] + t * t * e[0]; z = u * u * a[1] + 2 * u * t * b[1] + t * t * e[1]; const tx = u * (b[0] - a[0]) + t * (e[0] - b[0]), tz = u * (b[1] - a[1]) + t * (e[1] - b[1]); yaw = Math.atan2(-tz, tx); } else { [x, z] = pt(c.n, c.d, c.s, c.off - c.lat); yaw = DIR[c.d][2]; }
    c.x = x + c.ox; c.z = z + c.oz; c.yaw = yaw + c.oy; c.vx = Math.cos(yaw) * c.sp; c.vz = -Math.sin(yaw) * c.sp; c.r = 0; }
  choose(c) { // next direction at the coming crossing
    const n = c.to, o = []; for (const k of [0, 1, 3]) { const d = (c.d + k) % 4, m = node(this.world, n.i + DIR[d][0], n.j + DIR[d][1]); if (m) o.push([d, k]); }
    if (c.goal && n !== c.goal) return this.route(n, c.d, c.goal, c.bias) || o[0];
    return o.length > 1 && this.r() < .55 ? (o.find(q => q[1] === 0) || this.r.pick(o)) : this.r.pick(o);
  }
  /** Shortest way to a crossing without U-turns; returns the first [direction, turn]. */
  route(n, d, goal, bias = 0) {
    const best = new Map(), open = [[0, n, d, null]]; while (open.length) {
      let k = 0; for (let i = 1; i < open.length; i++) if (open[i][0] < open[k][0]) k = i; const [cost, a, h, first] = open.splice(k, 1)[0]; if (a === goal && first) return first; const id = a.i * 100 + a.j * 4 + h; if (best.has(id)) continue; best.set(id, 1);
      for (const t of [0, 1, 3]) { const e = (h + t) % 4, m = node(this.world, a.i + DIR[e][0], a.j + DIR[e][1]); if (m) open.push([cost + Math.abs(m.x - a.x) + Math.abs(m.z - a.z) + (t ? 45 : 0) + (e % 2 ? bias : 0), m, e, first || [e, t]]); }
    } return null;
  }
  spawn(px, pz, any) {
    for (let k = 0; k < 14; k++) { const n = this.r.pick(this.world.nodes), d = this.r.int(4), m = node(this.world, n.i + DIR[d][0], n.j + DIR[d][1]); if (!m) continue; const L = Math.abs(d % 2 ? m.z - n.z : m.x - n.x), a = half(n, d) + 6, b = L - half(m, d) - 12, s = lerp(a, b, this.r()), ln = this.r.int(3), [x, z] = pt(n, d, s, 3), D = Math.hypot(x - px, z - pz); if (D > 330 || D < (any ? 28 : 150)) continue; if (this.list.some(o => Math.hypot(o.x - x, o.z - z) < 13)) continue;
      const T = this.types; let q = this.r() * T.reduce((a, t) => a + t.weight, 0), ty = 0; while ((q -= T[ty].weight) > 0) ty++; const c = this.make(ty); this.place(c, n, d, s, ln); this.list.push(c); return; }
  }
  fill(px, pz) { this.list = []; for (let i = 0; i < this.max * 3 && this.list.length < this.max; i++) this.spawn(px, pz, true); }
  /** Build the rivals' cars ahead of the first race. */
  rivalCars() { this.cars ||= []; for (let i = 0; i < 3; i++) this.cars[i] ||= rivalCar(['#c9a10c', '#b3161a', '#5b2a92'][i]); return this.cars; }
  setRivals(specs) { this.rivalCars(); for (const r of this.rivals) this.scene.remove(r.car.group); this.rivals = specs.map((s, i) => { const car = this.cars[i % 3]; this.scene.add(car.group); const c = { ...this.make(0), rival: s, car, hl: 2.28, hw: .89, m: 1500, iz: 2500, cruise: s.speed, sp: 0, hold: true }; c.goal = null; this.place(c, s.n, s.d, s.s, s.lane); c.sp = 0; this.pose(c); return c; }); }
  update(dt, P, hit) {
    this.t += dt; const by = this.by = (this.parked || []).filter(c => { const d = Math.abs(c.x - P.x) + Math.abs(c.z - P.z); if (d > 330 && c.moved) { Object.assign(c, c.home, { moved: false, vx: 0, vz: 0, r: 0, loose: 0 }); } return d < 300; }).sort((a, b) => Math.hypot(a.x - P.x, a.z - P.z) - Math.hypot(b.x - P.x, b.z - P.z)).slice(0, this.parkMax), all = this.list.concat(this.rivals, by);
    for (const c of all) {
      if (c.loose > 0) { // knocked about: slides on its own until it settles
        const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw), u = c.vx * cs - c.vz * sn, v = c.vx * sn + c.vz * cs, f = 1 - Math.exp(-dt * .9), g = Math.min(1, 7.5 * dt / (Math.abs(v) + .01)), nu = u * (1 - f), nv = v * (1 - g); c.vx = nu * cs + nv * sn; c.vz = -nu * sn + nv * cs; c.r *= Math.exp(-dt * 1.8); c.x += c.vx * dt; c.z += c.vz * dt; c.yaw += c.r * dt;
        for (const b of this.world.near(c.x, c.z)) { const h = obb(c, b); if (h) { c.x += h.nx * h.d; c.z += h.nz * h.d; const vn = c.vx * h.nx + c.vz * h.nz; if (vn < 0) { c.vx -= 1.3 * vn * h.nx; c.vz -= 1.3 * vn * h.nz; c.r *= .6; } } }
        if (c.z > 500) { const o = this.world.hill.out(c.x, c.z); if (o && o.d > -1.2) { c.x += o.nx * (o.d + 1.2); c.z += o.nz * (o.d + 1.2); const vn = c.vx * o.nx + c.vz * o.nz; if (vn < 0) { c.vx -= 1.2 * vn * o.nx; c.vz -= 1.2 * vn * o.nz; } } }
        c.loose -= dt; if (c.parked) { c.moved = true; if (c.loose <= 0) { if (Math.hypot(c.vx, c.vz) > .4) c.loose = .3; else c.vx = c.vz = c.r = 0; } continue; } if (c.loose <= 0) { if (Math.hypot(c.vx, c.vz) > 2 && !c.rival) { c.loose = .5; continue; } const { x, z, yaw } = c; c.sp = 0; if (c.turn) { c.ts = clamp(c.ts, 0, c.turn.len); } else { const [dx, dz] = DIR[c.d]; c.s = clamp((x - c.n.x) * dx + (z - c.n.z) * dz, half(c.n, c.d) + 1, c.L - half(c.to, c.d) - 2); } this.pose(c); c.ox = x - c.x; c.oz = z - c.z; c.oy = wrapPi(yaw - c.yaw); if (Math.hypot(c.ox, c.oz) > 14 && !c.rival) c.dead = true; this.pose(c); } continue; }
      if (c.parked) continue;
      const kf = Math.exp(-dt * (c.sp > 1 ? 1.1 : .25)); c.ox *= kf; c.oz *= kf; c.oy *= kf; if (c.hold) { c.brake = 1; this.pose(c); continue; }
      // look ahead
      let tgt = c.cruise; const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw); let side = 0;
      const look = (o, w) => { const dx = o.x - c.x, dz = o.z - c.z; if (Math.abs(dx) + Math.abs(dz) > 70) return; const f = dx * cs - dz * sn, l = dx * sn + dz * cs, gap = f - c.hl - o.hl; if (f > 0 && Math.abs(l) < w + (o === P ? .4 : 0)) { const os = Math.max(0, o.vx * cs - o.vz * sn), safe = Math.sqrt(Math.max(0, os * os + 2 * 5 * (gap - 2.2))); if (c.rival && !o.rival && gap < 45) side = l > 0 ? -1 : 1; else if (safe < tgt) tgt = safe; } };
      if (c.wait < 7 || c.rival) { for (const o of all) if (o !== c && !(o.parked && !o.moved)) look(o, c.hw + o.hw - .1); if (!c.rival) look(P, 1.9); }
      const stop = c.L - half(c.to, c.d) - 5.6 - c.hl;
      if (!c.turn) {
        if (!c.next) c.next = this.choose(c); if (c.rival) { const vt = c.next[1] ? 11.5 : 60; tgt = Math.min(tgt, Math.sqrt(vt * vt + 2 * 8.5 * Math.max(0, stop - c.s + 4))); c.lat = clamp(c.lat + clamp((side ? side * 3.2 : 0) - c.lat, -dt * 4, dt * 4), -3.2, 3.2); }
        else { const ph = phase(c.to, c.d % 2 ? 'z' : 'x', this.t), left = stop - c.s; if (left > -1 && (ph === 2 || (ph === 1 && left > c.sp * c.sp / 9))) tgt = Math.min(tgt, Math.sqrt(Math.max(0, 2 * 4 * (left - .3)))); if (c.next[1]) tgt = Math.min(tgt, Math.sqrt(25 + 2 * 3.2 * Math.max(0, left + 4))); }
      } else if (c.turn.k) tgt = Math.min(tgt, c.rival ? 12.5 : 5.5);
      const acc = c.rival ? 7.5 - c.sp * .10 : 2.6, dv = clamp(tgt - c.sp, -(c.rival ? 10 : 8) * dt, acc * dt); c.brake = dv < -.6 * dt ? 1 : c.sp < .3 ? .6 : 0; c.sp = Math.max(0, c.sp + dv); c.wait = c.sp < .3 ? c.wait + dt : 0; if (c.wait > 30) c.wait = 0;
      if (c.turn) { c.ts += c.sp * dt; if (c.ts >= c.turn.len) { const t = c.turn, ox = c.ox, oz = c.oz, oy = c.oy; this.place(c, c.to, t.d, t.s, t.lane); c.ox = ox; c.oz = oz; c.oy = oy; c.lat = 0; } }
      else { c.s += c.sp * dt; if (c.s >= c.L - half(c.to, c.d) - 1) { const [d, k] = c.next, n = c.to, L2 = lanesFor(lineW(n, d)), lane = k === 0 ? Math.min(c.lane, L2.length - 1) : k === 1 ? L2.length - 1 : 0, off = L2[lane], a = pt(c.n, c.d, c.s, c.off - c.lat), s2 = half(n, d) + 1, e = pt(n, d, s2, off), b = k === 0 ? [(a[0] + e[0]) / 2, (a[1] + e[1]) / 2] : c.d % 2 ? [a[0], e[1]] : [e[0], a[1]]; const l1 = Math.hypot(e[0] - a[0], e[1] - a[1]), l2 = Math.hypot(b[0] - a[0], b[1] - a[1]) + Math.hypot(e[0] - b[0], e[1] - b[1]); c.turn = { a, b, e, k, d, lane, s: s2, len: Math.max(1, (l1 + l2) / 2) }; c.ts = 0; c.passed = n; } }
      this.pose(c);
    }
    // contact with the player, and rivals barging through traffic
    for (const c of all) { if (Math.abs(P.y - c.y) > 2.5 || Math.abs(c.x - P.x) + Math.abs(c.z - P.z) > 9) continue; const h = obb(P, c); if (!h) continue; const w = c.m / (P.m + c.m); P.x += h.nx * h.d * w; P.z += h.nz * h.d * w; c.x -= h.nx * h.d * (1 - w); c.z -= h.nz * h.d * (1 - w); const v = P.impulse(h.px, h.pz, h.nx, h.nz, .25, .3, c); c.loose = Math.max(c.loose, c.rival ? .7 : 2.6); if (v > 2) c.hurt = 12; if (v > .8) hit(v, h.px, h.pz, 'car'); }
    for (const a of this.rivals) for (const b of all) { if (a === b || Math.abs(a.x - b.x) + Math.abs(a.z - b.z) > 9) continue; const h = obb(a, b); if (h) { if (b.rival) { b.ox -= h.nx * h.d; b.oz -= h.nz * h.d; } else { const j = Math.max(3, a.sp * .55); b.loose = 2.6; b.vx -= h.nx * j; b.vz -= h.nz * j; b.r += (this.r() - .5) * 3; b.x -= h.nx * h.d; b.z -= h.nz * h.d; a.sp *= .82; } } }
    this.list = this.list.filter(c => !c.dead && Math.hypot(c.x - P.x, c.z - P.z) < 360); if (this.list.length < this.max) this.spawn(P.x, P.z, false);
  }
  draw(dt, P, on) {
    const m = Traffic.m, q = Traffic.q, p = Traffic.p, s1 = Traffic.s, up = Builder.UP; for (const T of this.types) for (const im of T.meshes) im.count = 0; const pos = this.lp.attributes.position, col = this.lp.attributes.color; let k = 0, b = 0, sh = 0;
    const lamp = (c, x, y, z, r, g, bl) => { const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw); pos.setXYZ(k, c.x + x * cs + z * sn, (c.y || 0) + y, c.z - x * sn + z * cs); col.setXYZ(k++, r, g, bl); };
    const all = this.list.concat(this.rivals, this.by || []); for (const c of all) {
      const onb = c.z > 500 ? c.home.y : this.world.onBlock(c.x, c.z) ? KERB : 0; c.y += (onb - c.y) * .3; q.setFromAxisAngle(up, c.yaw); m.compose(p.set(c.x, c.y, c.z), q, s1);
      if (c.rival) { const g = c.car.group; g.position.copy(p); g.quaternion.copy(q); for (const w of c.car.wheels) w.spin.rotation.z -= c.sp * dt / .327; c.car.atlas.uBrake.value = c.brake; c.car.tail.emissiveIntensity = 1.4 + c.brake * 4; }
      else for (const im of c.T.meshes) { im.setMatrixAt(im.count, m); if (im.instanceColor) im.setColorAt(im.count, c.color); im.count++; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
      if (c.parked) { m.setPosition(c.x, c.y + .025, c.z); this.shadows.setMatrixAt(sh++, m); continue; } const L = c.rival ? { f: 2.25, r: -2.38, y: .65, z: .62 } : c.T.lamp, dx = P.x - c.x, dz = P.z - c.z, f = (dx * Math.cos(c.yaw) - dz * Math.sin(c.yaw)) / (Math.hypot(dx, dz) + .1), h = Math.max(.0, f) * 1.5 + .05, t = Math.max(0, -f) * (.45 + c.brake * .9); const hz = c.hurt > 0 && !c.rival; if (hz) { c.hurt -= dt; const o = (this.t * 1.6) % 1 < .5 ? 1.1 : 0; for (const s of [-1, 1]) { lamp(c, L.f + .1, L.y, s * L.z, o, o * .5, 0); lamp(c, L.r - .1, L.y + .1, s * L.z, o, o * .5, 0); } } else for (const s of [-1, 1]) { lamp(c, L.f + .1, L.y, s * L.z, h, h * .93, h * .8); lamp(c, L.r - .1, L.y + .1, s * L.z, t, t * .06, t * .03); }
      m.setPosition(c.x, c.y + .025, c.z); this.beams.setMatrixAt(b, m); this.shadows.setMatrixAt(sh++, m); b++;
    }
    if (on) { q.setFromAxisAngle(up, P.yaw); m.compose(p.set(P.x, P.y + .03, P.z), q, s1); this.shadows.setMatrixAt(sh++, m); for (let i = 0; i < 2; i++) this.beams.setMatrixAt(b + i, m); } this.beams.count = b + (on ? 2 : 0); this.shadows.count = sh; this.beams.instanceMatrix.needsUpdate = this.shadows.instanceMatrix.needsUpdate = true; this.lp.setDrawRange(0, k); pos.needsUpdate = col.needsUpdate = true;
  }
}
Traffic.m = new THREE.Matrix4(); Traffic.q = new THREE.Quaternion(); Traffic.p = new THREE.Vector3(); Traffic.s = new THREE.Vector3(1, 1, 1);

/* ---------- people: they always get out of the way ---------- */
export class People {
  constructor(scene, world, n) {
    this.w = world; this.r = rng(5); const g = (f) => { const b = new Builder(); f(b); return b.build(); }, mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .9 }), { glow: true }), cl = patch(new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: .42, roughness: .2, side: THREE.DoubleSide, depthWrite: false }), { glow: true });
    const leg = s => g(b => { b.geo(new THREE.CapsuleGeometry(.07, .62, 3, 8), '#23262d', 0, xf(0, -.38, s * .1)); b.box(.05, -.78, s * .1, .24, .08, .1, '#121316'); });
    const M = [[g(b => { b.geo(new THREE.CapsuleGeometry(.19, .42, 4, 12), '#ffffff', 0, xf(0, 1.16, 0, 0, 0, 0, .8, 1, 1.15)); for (const s of [-1, 1]) b.geo(new THREE.CapsuleGeometry(.055, .48, 3, 8), '#e8e8e8', 0, xf(.03, 1.12, s * .27, s * .10, 0, 0)); }), mat, 1], [g(b => { b.geo(new THREE.SphereGeometry(.115, 14, 12), '#d8ab8c', 0, xf(0, 1.62, 0, 0, 0, 0, 1, 1.15, .95)); b.geo(new THREE.SphereGeometry(.125, 14, 10, 0, 6.3, 0, 1.75), '#14110f', 0, xf(-.018, 1.645, 0, 0, 0, .3, 1, 1.12, 1)); }), mat], [leg(-1), mat], [leg(1), mat], [g(b => { b.geo(new THREE.ConeGeometry(.58, .24, 10, 1, true), '#ffffff', .05, xf(.1, 2.06, .1)); b.geo(new THREE.CylinderGeometry(.01, .01, .85, 5), '#ccc', 0, xf(.1, 1.72, .1)); }), cl, 1]];
    this.m = M.map(([a, b, c]) => { const im = new THREE.InstancedMesh(a, b, n); im.frustumCulled = false; im.castShadow = im.receiveShadow = b === mat; if (c) for (let i = 0; i < n; i++) im.setColorAt(i, new THREE.Color('#fff')); scene.add(im); return im; }); this.p = Array.from({ length: n }, (_, i) => ({ i, dead: true }));
    const coats = ['#2b3444', '#7d2530', '#c9b48c', '#1a1c20', '#4d5f4a', '#8a8f98', '#d8d4cc', '#31476b'], um = ['#ffffff', '#bfe3ff', '#ff9ab0', '#20242c', '#ffe07a']; for (const q of this.p) { this.m[0].setColorAt(q.i, new THREE.Color(this.r.pick(coats))); this.m[4].setColorAt(q.i, new THREE.Color(this.r.pick(um))); q.um = this.r() < .55; }
  }
  update(dt, P, rain) {
    const r = this.r, m = Traffic.m, q = Traffic.q, p = Traffic.p, s1 = Traffic.s, up = Builder.UP, near = this.w.blocks.filter(b => P.x > b.x0 - 90 && P.x < b.x1 + 90 && P.z > b.z0 - 90 && P.z < b.z1 + 90), sp = P.speed, dy = P.y < 5;
    for (const a of this.p) {
      if (a.dead || Math.hypot(a.x - P.x, a.z - P.z) > 170) { if (!near.length) continue; a.b = r.pick(near); a.s = r() * 1000; a.dir = r() < .5 ? 1 : -1; a.v = 1.1 + r() * .7; a.in = 1.4 + r() * 1.7; a.ox = a.oz = 0; a.vx = a.vz = 0; a.h = 0; a.vh = 0; a.ph = r() * 6; a.dead = false; }
      const b = a.b, x0 = b.x0 + a.in, x1 = b.x1 - a.in, z0 = b.z0 + a.in, z1 = b.z1 - a.in, w = x1 - x0, d = z1 - z0, C = 2 * (w + d); a.s = ((a.s + a.dir * a.v * dt) % C + C) % C; let s = a.s, x, z, yaw; if (s < w) { x = x0 + s; z = z0; yaw = 0; } else if ((s -= w) < d) { x = x1; z = z0 + s; yaw = -Math.PI / 2; } else if ((s -= d) < w) { x = x1 - s; z = z1; yaw = Math.PI; } else { s -= w; x = x0; z = z1 - s; yaw = Math.PI / 2; } if (a.dir < 0) yaw += Math.PI;
      a.x = x + a.ox; a.z = z + a.oz; const dx = a.x - P.x, dz = a.z - P.z, D = Math.hypot(dx, dz);
      if (dy && D < 26 && sp > 3) { const ux = P.vx / sp, uz = P.vz / sp, al = dx * ux + dz * uz, la = dx * -uz + dz * ux; if (al > -3 && al < 5 + sp * .75 && Math.abs(la) < 2.4) { const k = la >= 0 ? 1 : -1, g = 5.5 + sp * .1; a.vx = -uz * k * g; a.vz = ux * k * g; if (a.h <= 0) a.vh = 2.6; a.leap = .6; } }
      if (dy && D < 2.3) { const k = (2.3 - D) / (D + .01); a.ox += dx * k; a.oz += dz * k; }
      a.ox += a.vx * dt; a.oz += a.vz * dt; const f = Math.exp(-dt * 4); a.vx *= f; a.vz *= f; if (!(a.leap > 0)) { const g = Math.exp(-dt * .5); a.ox *= g; a.oz *= g; } else a.leap -= dt; a.vh -= 9.8 * dt; a.h = Math.max(0, a.h + a.vh * dt); if (a.h === 0) a.vh = 0;
      a.ph += dt * a.v * 4.2; const y = (this.w.onBlock(a.x, a.z) ? KERB : 0) + a.h, sw = a.h > 0 ? .9 : Math.sin(a.ph) * .5; q.setFromAxisAngle(up, yaw); m.compose(p.set(a.x, y + Math.abs(Math.cos(a.ph)) * .025, a.z), q, s1); this.m[0].setMatrixAt(a.i, m); this.m[1].setMatrixAt(a.i, m); if (a.um && rain > .1) this.m[4].setMatrixAt(a.i, m); else this.m[4].setMatrixAt(a.i, ZERO);
      for (const k of [2, 3]) { q2.setFromAxisAngle(AZ, k === 2 ? sw : -sw).premultiply(q); m.compose(p.set(a.x, y + .84, a.z), q2, s1); this.m[k].setMatrixAt(a.i, m); }
    }
    for (const im of this.m) im.instanceMatrix.needsUpdate = true;
  }
}
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0), q2 = new THREE.Quaternion(), AZ = new THREE.Vector3(0, 0, 1);

/* ---------- street furniture you can knock over ---------- */
export class Props {
  constructor(scene, world) {
    this.world = world; this.moving = []; const T = this.types = {}, mat = world.propMat, r = rng(12);
    const def = (n, rad, mass, f) => { const b = new Builder(); f(b); T[n] = { rad, mass, geo: b.build(), list: [] }; };
    const cyl = (r0, r1, h, s = 10) => new THREE.CylinderGeometry(r0, r1, h, s);
    def('lamp', .14, 150, b => { b.geo(cyl(.07, .12, 8), '#4d5358', 0, xf(0, 4, 0)); b.box(1.05, 7.95, 0, 2.2, .09, .09, '#4d5358'); b.box(2.0, 7.98, 0, .75, .12, .28, '#5b6166'); b.box(2.0, 7.905, 0, .62, .03, .22, '#ffd9a0', 9); });
    def('pole', .16, 220, b => { b.geo(cyl(.12, .17, 9.4), '#6d6b66', 0, xf(0, 4.7, 0)); for (const h of [8.6, 7.3]) b.box(0, h, 0, 1.7, .1, .1, '#54565a'); b.geo(cyl(.26, .26, .75, 12), '#8b8f92', 0, xf(-.36, 7.9, .1)); b.box(.7, 5.6, 0, 1.2, .06, .06, '#5b6166'); b.box(1.25, 5.54, 0, .5, .07, .16, '#eef4ff', 8); b.box(.18, 2.2, 0, .03, 1.1, .3, '#e9e3cf', .1); });
    def('signal', .13, 160, b => { b.geo(cyl(.08, .12, 6), '#7d8286', 0, xf(0, 3, 0)); b.box(0, 5.75, 1.9, .08, .08, 3.8, '#7d8286'); b.box(0, 5.75, 3.4, .22, .42, 1.3, '#c9ccce'); b.box(-.115, 5.75, 3.4, .02, .36, 1.22, '#101214'); });
    const leaves = (n, R, y0, flat, size) => { const P = [], N = [], T = [], C = [], I = [], q = v => new THREE.Vector3(...v), hubs = Array.from({ length: 8 }, (_, i) => [Math.cos(i * 2.4) * R * .58 * Math.sqrt(i / 8), y0 + r() * R * flat, Math.sin(i * 2.4) * R * .58 * Math.sqrt(i / 8)]); // sprays of leaves around a few boughs
      for (let i = 0; i < n; i++) { const h = hubs[i % 8], u = r() * 2 - 1, t = r() * 6.283, w = Math.sqrt(1 - u * u), d = R * .5 * Math.cbrt(r()), nx = w * Math.cos(t), nz = w * Math.sin(t), c = q([h[0] + nx * d, h[1] + u * d * .75, h[2] + nz * d]), e = q([r() - .5, r() - .5, r() - .5]).normalize(), f = q([r() - .5, r() - .5, r() - .5]).cross(e).normalize(), s = size * (.75 + r() * .5), k = P.length / 3, l = .5 + .5 * (u * .5 + .5) + r() * .15;
        for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { P.push(c.x + (e.x * x + f.x * y) * s, c.y + (e.y * x + f.y * y) * s, c.z + (e.z * x + f.z * y) * s); N.push(nx * .7, u * .7 + .45, nz * .7); T.push(x * .5 + .5, y * .5 + .5); C.push(l, l, l); } I.push(k, k + 1, k + 2, k, k + 2, k + 3); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I); return g; };
    const fir = () => { const P = [], N = [], T = [], C = [], I = []; for (let i = 0; i < 88; i++) { const t = Math.pow(i / 88, .8), y = 1.5 + t * 7.1, R = 1.75 * (1 - t) + .16, a = i * 2.4 + r() * .5, ca = Math.cos(a), sa = Math.sin(a), w = R * .62 + .16, k = P.length / 3, l = .42 + .5 * t + r() * .2; // sprays that hang outward from the trunk
      for (const [u, v] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) { const d = .05 + v * R * 1.12, h = y + .35 - v * (R * .55 + .25); P.push(ca * d - sa * u * w, h, sa * d + ca * u * w); N.push(ca * .7, .6, sa * .7); T.push(u * .5 + .5, 1 - v); C.push(l, l, l); } I.push(k, k + 1, k + 2, k, k + 2, k + 3); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I); return g; };
    const bough = (b, n, y, R, h, c) => { for (let i = 0; i < n; i++) b.beam(new THREE.Vector3(0, y, 0), new THREE.Vector3(Math.cos(i * 2.4) * R, y + h * (.7 + r() * .5), Math.sin(i * 2.4) * R), .09, c); };
    def('tree', .22, 1e9, b => { b.geo(cyl(.10, .19, 3.0, 8), '#4a3d33', 0, xf(0, 1.5, 0)); bough(b, 5, 2.6, 1.0, 1.7, '#4a3d33'); });
    def('sakura', .22, 1e9, b => { b.geo(cyl(.12, .24, 2.4, 8), '#3a2c28', 0, xf(0, 1.2, 0)); bough(b, 6, 2.1, 1.9, 1.5, '#3a2c28'); });
    def('cedar', .3, 1e9, b => { b.geo(cyl(.05, .24, 7.6, 7), '#3d2c22', 0, xf(0, 3.8, 0)); });
    def('vend', .5, 330, b => { const c = '#c4281f'; b.box(0, .93, 0, .72, 1.86, 1.02, c); b.box(.365, 1.22, 0, .02, 1.05, .9, '#e8f3ff', 1.0); for (let j = 0; j < 3; j++) for (let i = 0; i < 7; i++) b.box(.385, .86 + j * .33, -.37 + i * .123, .02, .2, .065, ['#d8322a', '#1f6fd0', '#2f9a55', '#f0c22c', '#7a3a1a', '#f4f4f4'][(i * 3 + j * 5) % 6], .9); b.box(.37, .28, .0, .02, .2, .6, '#101214'); b.box(.375, .56, .34, .02, .14, .12, '#ffe9a0', 1.5); });
    def('asign', .3, 14, b => { for (const s of [-1, 1]) b.geo(new THREE.BoxGeometry(.03, .95, .55), '#1b1512', 0, xf(s * .14, .47, 0, 0, 0, s * .28)); b.geo(new THREE.BoxGeometry(.01, .6, .44), '#ffd9a0', .7, xf(.165, .52, 0, 0, 0, .28)); });
    def('bin', .3, 22, b => { b.box(0, .45, -.3, .5, .9, .55, '#4c7a86'); b.box(0, .45, .3, .5, .9, .55, '#c9b03a'); b.box(.26, .7, -.3, .02, .16, .24, '#111'); b.box(.26, .7, .3, .02, .16, .24, '#111'); });
    def('lantern', .22, 9, b => { b.geo(cyl(.03, .03, 2, 6), '#1c1714', 0, xf(0, 1, 0)); const g = new THREE.SphereGeometry(.27, 14, 10); g.scale(1, 1.35, 1); b.geo(g, '#ff4024', 2.1, xf(0, 1.62, 0)); b.box(0, 2.0, 0, .26, .05, .26, '#15110f'); b.box(0, 1.24, 0, .26, .05, .26, '#15110f'); });
    def('bollard', .1, 40, b => { b.geo(cyl(.055, .055, .85, 6), '#a9aeb2', 0, xf(0, .42, 0)); b.geo(cyl(.058, .058, .1, 6), '#ffb03a', .8, xf(0, .7, 0)); });
    def('cone', .2, 4, b => { b.geo(new THREE.ConeGeometry(.17, .7, 14), '#ff4a14', .25, xf(0, .37, 0)); b.geo(cyl(.085, .125, .16, 14), '#f4f4f4', .3, xf(0, .36, 0)); b.box(0, .02, 0, .4, .04, .4, '#ff4a14', .1); });
    const leafy = (n, geo, kind) => { T[n].leaf = [geo, patch(new THREE.MeshStandardMaterial({ map: TX.leafSpray(kind), alphaTest: .42, vertexColors: true, side: THREE.DoubleSide, roughness: .85 }))]; }; leafy('tree', leaves(170, 2.2, 3.7, .95, .46), 'ginkgo'); leafy('sakura', leaves(230, 3.3, 3.6, .35, .52), 'sakura'); leafy('cedar', fir(), 'cedar');
    this.grid = new Map(); for (const p of world.props) { const t = T[p.type]; p.t = t; p.idx = t.list.length; t.list.push(p); p.s ||= 1; p.home = [p.x, p.y, p.z, p.yaw]; const k = this.key(p.x, p.z); if (!this.grid.has(k)) this.grid.set(k, []); this.grid.get(k).push(p); }
    for (const n in T) { const t = T[n]; t.im = new THREE.InstancedMesh(t.geo, mat, Math.max(1, t.list.length)); t.mats = new Float32Array(t.list.length * 16); t.far = FAR[n] || 130; t.im.frustumCulled = false; t.im.castShadow = t.im.receiveShadow = true; t.list.forEach(p => this.set(p)); scene.add(t.im); if (t.leaf) { t.im2 = new THREE.InstancedMesh(t.leaf[0], t.leaf[1], Math.max(1, t.list.length)); t.im2.instanceMatrix = t.im.instanceMatrix; t.im2.frustumCulled = false; t.im2.castShadow = t.im2.receiveShadow = true; scene.add(t.im2); } }
    this.meshes = Object.values(T).flatMap(t => [t.im, t.im2]).filter(Boolean);
    // signal lenses
    const L = T.signal.list, g = new THREE.CircleGeometry(.155, 16); g.rotateY(-Math.PI / 2); this.lens = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial(), L.length * 3); this.lens.frustumCulled = false; const m = new THREE.Matrix4(); L.forEach((p, i) => { for (let k = 0; k < 3; k++) { m.makeRotationY(p.yaw); const cs = Math.cos(p.yaw), sn = Math.sin(p.yaw), lx = -.135, lz = 3.0 + k * .4; m.setPosition(p.x + lx * cs + lz * sn, KERB + 5.75, p.z - lx * sn + lz * cs); this.lens.setMatrixAt(i * 3 + k, m); this.lens.setColorAt(i * 3 + k, OFF); } }); scene.add(this.lens); this.lt = 0;
  }
  key(x, z) { return Math.floor(x / 8) * 4096 + Math.floor(z / 8); }
  set(p, tilt) { const m = Traffic.m; m.compose(Traffic.p.set(p.x, p.y, p.z), Traffic.q.setFromAxisAngle(Builder.UP, p.yaw), new THREE.Vector3(p.s, p.s, p.s)); if (tilt) m.premultiply(M1.makeTranslation(-p.x, -p.y - (tilt.c || 0), -p.z)).premultiply(M1.makeRotationAxis(tilt.ax, tilt.a)).premultiply(M1.makeTranslation(p.x, p.y + (tilt.c || 0), p.z)); m.toArray(p.t.mats, p.idx * 16); p.t.dirty = true; }
  /** Only furniture near the car is sent to the graphics card. */
  cull(P) { for (const n in this.types) { const t = this.types[n], far = t.far * t.far, out = t.im.instanceMatrix.array; let k = 0; for (const p of t.list) { const dx = p.x - P.x, dz = p.z - P.z; if (dx * dx + dz * dz < far) { out.set(t.mats.subarray(p.idx * 16, p.idx * 16 + 16), k * 16); k++; } } t.im.count = k; if (t.im2) t.im2.count = k; t.im.instanceMatrix.clearUpdateRanges(); t.im.instanceMatrix.addUpdateRange(0, k * 16); t.im.instanceMatrix.needsUpdate = k > 0; t.dirty = false; } }
  hits(P, cb) {
    const cs = Math.cos(P.yaw), sn = Math.sin(P.yaw); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of this.grid.get(this.key(P.x + i * 8, P.z + j * 8)) || []) {
      if (p.down || Math.abs(P.y - p.home[1]) > 3) continue; const dx = p.x - P.x, dz = p.z - P.z, lx = dx * cs - dz * sn, lz = dx * sn + dz * cs, R = p.t.rad * p.s; if (Math.abs(lx) > 2.28 + R || Math.abs(lz) > .89 + R) continue; const sp = P.speed;
      if (p.t.mass > 1e6) { const ox = 2.28 + R - Math.abs(lx), oz = .89 + R - Math.abs(lz); let a = 0, b = 0; if (ox < oz) a = -Math.sign(lx); else b = -Math.sign(lz); const nx = a * cs + b * sn, nz = -a * sn + b * cs, d = Math.min(ox, oz); P.x += nx * d; P.z += nz * d; const v = P.impulse(p.x, p.z, nx, nz, .2, .3); if (v > .8) cb(v, p.x, p.z, 'wall'); continue; }
      const k = p.t.mass / (P.m + p.t.mass) * (p.t.mass > 100 ? 1.5 : 1); const vx = P.vx, vz = P.vz; P.vx *= 1 - k; P.vz *= 1 - k; P.r += (lz > 0 ? 1 : -1) * k * sp * -.06; p.down = true; p.vx = vx * (p.t.mass > 100 ? .35 : .95) + (Math.random() - .5) * 2; p.vz = vz * (p.t.mass > 100 ? .35 : .95) + (Math.random() - .5) * 2; p.vy = p.t.mass > 100 ? .4 : 1.6 + sp * .10; const l = Math.hypot(vx, vz) || 1; p.ax = new THREE.Vector3(vz / l, 0, -vx / l); p.a = 0; p.va = p.t.mass > 100 ? .6 + sp * .06 : 5 + Math.random() * 8; p.big = p.t.mass > 100; p.life = 0; this.moving.push(p); if (p.glow != null) { const g = this.world.glows.geometry.attributes.position; g.setY(p.glow, -60); g.needsUpdate = true; } cb(Math.min(sp, 3 + p.t.mass * .03), p.x, p.z, p.type); }
  }
  update(dt, P, t) {
    for (const p of this.moving) { p.life += dt; if (p.still) { if (Math.hypot(p.x - P.x, p.z - P.z) > 260) { [p.x, p.y, p.z, p.yaw] = p.home; p.down = p.still = false; p.gone = true; this.set(p); if (p.glow != null) { const g = this.world.glows.geometry.attributes.position; g.setY(p.glow, p.home[1] - KERB + (p.type === 'lamp' ? 7.9 : 5.5)); g.needsUpdate = true; } } continue; }
      p.x += p.vx * dt; p.z += p.vz * dt; const f = Math.exp(-dt * (p.y > p.home[1] + .05 ? .3 : 3.2)); p.vx *= f; p.vz *= f; p.vy -= 9.8 * dt; p.y += p.vy * dt; if (p.y < p.home[1]) { p.y = p.home[1]; p.vy = p.vy < -1.5 ? -p.vy * .35 : 0; if (!p.big) p.va *= .7; }
      if (p.big) { p.va += Math.sin(Math.min(p.a + .12, 1.5)) * 3.2 * dt; p.a += p.va * dt; if (p.a > 1.5) { p.a = 1.5; p.va *= -.18; } } else { p.a += p.va * dt; if (p.y <= p.home[1] + .01 && Math.hypot(p.vx, p.vz) < 1.2) { const g = Math.round((p.a - Math.PI / 2) / Math.PI) * Math.PI + Math.PI / 2; p.a += (g - p.a) * Math.min(1, dt * 8); p.va = 0; } }
      this.set(p, { ax: p.ax, a: p.a, c: p.big ? .1 : .22 }); if (p.life > 5) p.still = true; }
    this.moving = this.moving.filter(p => { if (p.gone) { p.gone = false; return false; } return true; });
    if ((this.ct = (this.ct || 0) - dt) < 0 || this.moving.some(p => !p.still)) { this.ct = .3; this.cull(P); }
    if ((this.lt -= dt) < 0) { this.lt = .25; this.types.signal.list.forEach((p, i) => { const ph = phase(this.world.nodes[p.node], p.axis, t); for (let k = 0; k < 3; k++) this.lens.setColorAt(i * 3 + k, !p.down && ph === k ? ON[k] : OFF); }); this.lens.instanceColor.needsUpdate = true; }
  }
}
const FAR = { cedar: 85, lamp: 380, pole: 260, signal: 260, tree: 330, sakura: 400, vend: 150, lantern: 150 };
const M1 = new THREE.Matrix4(), OFF = new THREE.Color(.02, .02, .02), ON = [new THREE.Color(.1, 3.4, 2.2), new THREE.Color(3.6, 2.0, .1), new THREE.Color(4, .15, .08)];
