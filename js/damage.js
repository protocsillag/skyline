import * as THREE from 'three';
import { clamp } from './util.js';

/* Crash damage: the bodywork really moves. Every panel vertex near the impact is
 * pushed inwards, paint is scraped and glass cracks. Each side of the car also
 * collects stress of its own: panels first come loose on their hinges, then fall
 * off, long before the car's health is low enough to smoke. */
const HANG = { // id in the body shader, hinge point, axis it swings about, resting angle, thin axis when lying flat
  hood: { id: 1, at: [.84, .92, 0], ax: 'z', a: .13, flat: [0, 1, 0] },
  bumperF: { id: 2, at: [2.0, .50, .70], ax: 'x', a: -.12, flat: [0, 1, 0], side: 1 },
  bumperR: { id: 3, at: [-2.0, .55, .70], ax: 'x', a: -.13, flat: [0, 1, 0], side: 1 },
  boot: { id: 4, at: [-1.70, .93, 0], ax: 'z', a: -.22, flat: [0, 1, 0] },
  doorL: { id: 5, at: [.655, .6, -.85], ax: 'y', a: -.34, flat: [0, 0, 1] },
  doorR: { id: 6, at: [.655, .6, .85], ax: 'y', a: .34, flat: [0, 0, 1] },
};
/* Stress at which each thing gives way, side by side. */
const STAGE = {
  front: [[.2, 'drop', 'lip'], [.3, 'open', 'hood'], [.45, 'open', 'bumperF'], [.65, 'drop', 'bumperF'], [.9, 'drop', 'hood']],
  rear: [[.35, 'open', 'bumperR'], [.45, 'drop', 'wing'], [.55, 'drop', 'bumperR'], [.6, 'open', 'boot'], [1.0, 'drop', 'boot']],
  left: [[.08, 'drop', 'mirL'], [.35, 'open', 'doorL'], [.7, 'drop', 'doorL']],
  right: [[.08, 'drop', 'mirR'], [.35, 'open', 'doorR'], [.7, 'drop', 'doorR']],
};
export class Damage {
  constructor(car, scene) {
    this.car = car; this.scene = scene; this.parts = car.parts; this.loose = []; const b = car.body; b.geometry = b.geometry.clone(); const g = b.geometry;
    g.setAttribute('rest', g.attributes.position.clone()); g.setAttribute('restN', g.attributes.normal.clone()); g.setAttribute('dmg', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count), 1));
    for (const m of [car.glass, ...Object.values(car.panels)]) { for (const k of ['position', 'normal', 'rest', 'restN', 'dmg']) m.geometry.setAttribute(k, g.attributes[k]); m.frustumCulled = false; }
    this.hinge = {}; for (const k in HANG) { const h = new THREE.Group(), m = car.panels[k], c = HANG[k].at; h.position.set(...c); m.position.set(-c[0], -c[1], -c[2]); h.add(m); h.visible = false; car.chassis.add(h); this.hinge[k] = h; }
    this.soft = []; car.chassis.traverse(m => { if (!m.isMesh || m === b || m.userData.stiff) return; let o = m.parent; while (o && o !== car.chassis) { if (o === car.cabin || o.parent === car.chassis && o.userData.stiff) return; o = o.parent; } if (m.position.lengthSq()) { m.updateMatrix(); m.geometry = m.geometry.clone().applyMatrix4(m.matrix); m.position.set(0, 0, 0); } m.geometry.boundingSphere = null; m.frustumCulled = false; this.soft.push({ low: m === car.group.userData.guts, g: m.geometry, rest: m.geometry.attributes.position.array.slice(), n: m.geometry.attributes.normal.array.slice() }); });
    this.riders = { bumperF: [car.plates[0]], bumperR: [car.plates[1], car.revLamp] }; this.home = Object.fromEntries(Object.entries(this.parts).map(([k, m]) => [k, m.parent])); const G = new THREE.BoxGeometry(1, 1, 1); this.bits = new THREE.InstancedMesh(G, new THREE.MeshStandardMaterial({ roughness: .3, metalness: .5 }), 90); this.bits.frustumCulled = false; this.bits.castShadow = true; scene.add(this.bits); this.b = Array.from({ length: 90 }, (_, i) => ({ i, t: 99 })); this.k = 0; for (let i = 0; i < 90; i++) { this.bits.setMatrixAt(i, Z); this.bits.setColorAt(i, new THREE.Color('#fff')); }
    this.repair();
  }
  repair() {
    if (this.fresh) return; this.fresh = true;
    this.queue = []; this.open = {}; this.car.atlas.uGone.value.fill(0); for (const w of this.car.wheels) w.hub.visible = true;
    this.hp = 100; this.zone = { front: 0, rear: 0, left: 0, right: 0 }; const g = this.car.body.geometry, A = g.attributes; A.position.array.set(A.rest.array); A.normal.array.set(A.restN.array); A.dmg.array.fill(0); for (const e of [A.position, A.normal, A.dmg]) { e.addUpdateRange(0, e.array.length); e.needsUpdate = true; }
    for (const s of this.soft) { s.g.attributes.position.array.set(s.rest); s.g.attributes.position.needsUpdate = true; } for (const l of this.loose) this.scene.remove(l.o); this.loose = []; for (const k in this.parts) { const m = this.parts[k]; this.home[k].add(m); m.position.set(0, 0, 0); m.rotation.set(0, 0, 0); m.visible = true; } for (const k in HANG) { const h = this.hinge[k], m = this.car.panels[k], c = HANG[k].at; h.add(m); m.position.set(-c[0], -c[1], -c[2]); h.position.set(...c); h.rotation.set(0, 0, 0); h.visible = false; for (const r of this.riders[k] || []) { this.car.chassis.add(r); r.visible = true; } } this.gone = {}; this.cracks = 0; for (const c of this.car.atlas.uCrack.value) c.set(0, 0, 0, 0);
  }
  /** Contact at car-local (lx, lz) with closing speed v. Returns the health lost. */
  hit(P, x, z, v, kind) {
    this.fresh = false;
    const c = Math.cos(P.yaw), s = Math.sin(P.yaw), dx = x - P.x, dz = z - P.z, lx = clamp(dx * c - dz * s, -2.3, 2.3), lz = clamp(dx * s + dz * c, -.9, .9), small = kind !== 'wall' && kind !== 'car' && kind !== 'rail', weight = kind === 'land' ? .25 : kind === 'car' ? .72 : kind === 'rail' ? .8 : small ? .35 : 1, e = Math.max(0, v - 2.2) * (small ? .6 : 1), loss = Math.pow(e, 1.5) * .95 * weight; if (loss < .15) return 0;
    this.hp = Math.max(0, this.hp - Math.min(48, loss * .33)); if (kind === 'land') return loss; const end = Math.abs(lx) / 2.28 > Math.abs(lz) / .89, n = end ? [-Math.sign(lx), 0] : [0, -Math.sign(lz) || 1], side = end ? (lx > 0 ? 'front' : 'rear') : (lz > 0 ? 'right' : 'left'); this.zone[side] += Math.min(.8, loss / 100);
    this.dent(lx, small ? .5 : .56, lz, n, Math.min(.34, .035 + e * .0165), small ? .42 : end ? .95 : .85, end);
    if (loss > 6 && this.cracks < 3) { const f = end ? (lx > 0 ? [.45, 1.12, clamp(lz * .6, -.4, .4)] : [-1.28, 1.14, clamp(lz * .6, -.4, .4)]) : [clamp(lx, -.5, .4), 1.1, Math.sign(lz) * .72]; this.car.atlas.uCrack.value[this.cracks++].set(...f, clamp(.22 + loss * .02, .25, 1.1)); }
    for (const [at, act, k] of STAGE[side]) if (this.zone[side] > at) act === 'open' ? this.loosen(P, k, lz) : this.drop(P, k);
    if (loss > 34) { this.drop(P, 'mirL'); this.drop(P, 'mirR'); } return loss;
  }
  /** A panel springs its catches: hide it in the body and hang the real one on a hinge. */
  loosen(P, k, lz = 0) {
    if (this.open[k] || this.gone[k]) return; const d = HANG[k], h = this.hinge[k], m = this.car.panels[k]; this.car.atlas.uGone.value[d.id] = 1; h.visible = true; for (const r of this.riders[k] || []) m.add(r);
    if (k === 'bumperF') this.drop(P, 'lip'); if (k === 'boot') this.drop(P, 'wing'); let sg = 1; if (d.side && lz > 0) { sg = -1; h.position.z = -d.at[2]; m.position.z = d.at[2]; } // the struck corner lets go
    this.open[k] = { h, ax: d.ax, a: 0, v: Math.sign(d.a) * sg * 2.5, to: d.a * sg };
  }
  /** One crash is dozens of tiny contacts: gather them, and bend the metal once per frame. */
  dent(hx, hy, hz, n, depth, spread, end) {
    const o = this.queue.find(q => q.end === end && q.n[0] === n[0] && q.n[1] === n[1] && Math.abs(q.hx - hx) + Math.abs(q.hz - hz) < .7); if (o) { o.depth = Math.min(.36, Math.max(o.depth, depth) + .3 * Math.min(o.depth, depth)); return; } this.queue.push({ hx, hy, hz, n, depth, spread, end });
  }
  bend({ hx, hy, hz, n, depth, spread, end }) {
    const wt = (x, y, z) => { const dn = end ? Math.abs(x - hx) : Math.abs(z - hz), dt = end ? Math.abs(z - hz) : Math.abs(x - hx), q = 1 - Math.sqrt((dt / spread) ** 2 + ((y - hy) / .72) ** 2 + (dn / (end ? .85 : .5)) ** 2); return q > 0 ? Math.pow(q, .8) : 0; };
    const push = (p, r, i, w) => { const x = r[i], y = r[i + 1], z = r[i + 2], k = depth * w * (.72 + .30 * Math.sin(x * 9 + z * 13 + hx * 5) * Math.sin(y * 17 + z * 7 + hz * 9) + .16 * Math.sin(z * 31 + y * 23)); p[i] = x + clamp(p[i] - x + n[0] * k + (end ? 0 : .25 * k * Math.sin(y * 21)), -.46, .46); p[i + 2] = z + clamp(p[i + 2] - z + n[1] * k + (end ? .22 * k * Math.sin(y * 19 + x * 8) : 0), -.24, .24); p[i + 1] = y + clamp(p[i + 1] - y + (end && y > .72 ? k * .55 * Math.sin((Math.abs(x) - 1.0) * 3.6) : -k * .10), -.12, .20); };
    // only the struck part of the shell is worked on: its vertices, then the normals of the triangles touching them
    const g = this.car.body.geometry, A = g.attributes, p = A.position.array, r = A.rest.array, d = A.dmg.array, N = A.normal.array, R = A.restN.array, I = g.index.array, n3 = r.length, mark = this.mark ||= new Uint8Array(n3 / 3), acc = this.acc ||= new Float32Array(n3); let lo = n3, hi = -1;
    for (let i = 0, j = 0; i < n3; i += 3, j++) { const w = wt(r[i], r[i + 1], r[i + 2]); if (w > 0) { push(p, r, i, w); d[j] = Math.min(1, d[j] + w * (.25 + depth * 3.6)); mark[j] = 1; acc[i] = acc[i + 1] = acc[i + 2] = 0; if (lo === n3) lo = j; hi = j; } else mark[j] = 0; }
    if (hi >= 0) {
      for (let t = 0; t < I.length; t += 3) { const a = I[t], b = I[t + 1], c = I[t + 2]; if (!(mark[a] | mark[b] | mark[c])) continue; const a3 = a * 3, b3 = b * 3, c3 = c * 3, ux = p[c3] - p[b3], uy = p[c3 + 1] - p[b3 + 1], uz = p[c3 + 2] - p[b3 + 2], vx = p[a3] - p[b3], vy = p[a3 + 1] - p[b3 + 1], vz = p[a3 + 2] - p[b3 + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; acc[a3] += x; acc[a3 + 1] += y; acc[a3 + 2] += z; acc[b3] += x; acc[b3 + 1] += y; acc[b3 + 2] += z; acc[c3] += x; acc[c3 + 1] += y; acc[c3 + 2] += z; }
      for (let j = lo; j <= hi; j++) { if (!mark[j]) continue; const i = j * 3, q = Math.hypot(acc[i], acc[i + 1], acc[i + 2]) || 1, t = clamp(Math.hypot(p[i] - r[i], p[i + 1] - r[i + 1], p[i + 2] - r[i + 2]) / .025, 0, 1), a = R[i] + (acc[i] / q - R[i]) * t, b = R[i + 1] + (acc[i + 1] / q - R[i + 1]) * t, c = R[i + 2] + (acc[i + 2] / q - R[i + 2]) * t, l = Math.hypot(a, b, c) || 1; N[i] = a / l; N[i + 1] = b / l; N[i + 2] = c / l; }
      for (const k of ['position', 'normal', 'dmg']) { const e = A[k], z = e.itemSize; e.addUpdateRange(lo * z, (hi - lo + 1) * z); e.needsUpdate = true; }
    }
    for (const s of this.soft) { const q = s.g.attributes.position.array; for (let i = 0; i < q.length; i += 3) { const w = wt(s.rest[i], s.rest[i + 1], s.rest[i + 2]); if (w > 0) { push(q, s.rest, i, w); if (s.low) q[i + 1] = Math.min(q[i + 1], s.rest[i + 1] - w * depth * .3); } } s.g.attributes.position.needsUpdate = true; }
  }
  /** Take a part off the car and let it tumble down the road. */
  drop(P, k) {
    if (this.gone[k]) return; const d = HANG[k]; if (d) { this.loosen(P, k); this.open[k].h.updateMatrixWorld(true); delete this.open[k]; } this.gone[k] = true; const m = d ? this.car.panels[k] : this.parts[k], q = new THREE.Quaternion();
    this.car.group.updateMatrixWorld(true); m.getWorldQuaternion(q); const c = this.mid(m), o = new THREE.Group(); o.position.copy(c).applyMatrix4(m.matrixWorld); o.quaternion.copy(q); m.position.copy(c).negate(); o.add(m); if (d) this.hinge[k].visible = false; this.toss(P, o, d ? d.flat : [0, 1, 0], d ? .07 : .06, k === 'hood' ? 1 : 0); this.onDrop?.(k);
  }
  /** Middle of the triangles a mesh really draws, at rest. */
  mid(m) { const p = m.geometry.attributes.position, I = m.geometry.index, b = new THREE.Box3(); for (let i = 0; i < I.count; i += 3) b.expandByPoint(V.fromBufferAttribute(p, I.getX(i))); return b.getCenter(new THREE.Vector3()); }
  toss(P, o, flat, h, up) { this.scene.add(o); const s = new THREE.Vector3(o.position.x - P.x, 0, o.position.z - P.z).normalize(); this.loose.push({ o, v: new THREE.Vector3(P.vx * .6 + s.x * 2 + (Math.random() - .5) * 2, 2 + Math.random() * 1.6 + up * 2.5, P.vz * .6 + s.z * 2 + (Math.random() - .5) * 2), ax: new THREE.Vector3(Math.random() - .5, Math.random() - .5, Math.random() - .5).normalize(), w: 4 + Math.random() * 5, y: P.y + h, flat: new THREE.Vector3(...flat) }); }
  /** The end: everything that can come off does, and a front wheel rolls away. */
  scatter(P) { for (const k of ['lip', 'wing', 'mirL', 'mirR', 'hood', 'bumperF', 'bumperR', 'boot', this.zone.left > this.zone.right ? 'doorL' : 'doorR']) this.drop(P, k); const w = this.car.wheels[this.zone.left > this.zone.right ? 0 : 1].hub, o = w.clone(); this.car.group.updateMatrixWorld(true); w.getWorldPosition(o.position); w.getWorldQuaternion(o.quaternion); w.visible = false; this.toss(P, o, [0, 0, 1], .13, 0); }
  shards(x, y, z, vx, vz, n, glass) { for (let i = 0; i < n; i++) { const q = this.b[this.k]; this.k = (this.k + 1) % 90; const s = glass && i % 2 ? .012 : .03; Object.assign(q, { t: 0, x, y: y + .3 + Math.random() * .5, z, vx: vx * .5 + (Math.random() - .5) * 7, vy: 1.5 + Math.random() * 4, vz: vz * .5 + (Math.random() - .5) * 7, a: Math.random() * 6, w: 6 + Math.random() * 14, sx: s + Math.random() * s * 3, sy: .012, sz: s + Math.random() * s * 2, g: y }); this.bits.setColorAt(q.i, C.set(['#aab0b6', '#d7ecf5', '#0b57c4', '#151618', '#d7ecf5'][i % 5])); } this.bits.instanceColor.needsUpdate = true; }
  /** @param tame keep the bonnet low enough to see over */
  update(dt, P, tame) {
    if (this.queue.length) this.bend(this.queue.shift());
    if (P && !(P.dead)) for (const k in this.open) {
      const q = this.open[k], sp = Math.max(0, P.vx * Math.cos(P.yaw) - P.vz * Math.sin(P.yaw)), wind = Math.min(1, sp / 30), n = (Math.random() - .5) * sp * 5; let to = q.to;
      if (k === 'hood') { to += wind * .42; if (sp > 33) { this.drop(P, k); continue; } } else if (k === 'boot') to -= wind * .12; else if (q.ax === 'y') to *= 1 - wind * .72; q.v += ((to - q.a) * 90 - q.v * 7 + n) * dt; q.a += q.v * dt; const s = Math.sign(q.to), top = k === 'hood' ? (tame ? .15 : .75) : q.ax === 'x' ? .16 : .9; if (q.a * s < 0) { q.a = 0; q.v *= -.3; } if (q.a * s > top) { q.a = s * top; q.v *= -.2; } q.h.rotation[q.ax] = q.a;
      if (q.ax === 'x' && sp > 4 && !P.air && Math.random() < dt * 40) { V.set(0, -.28, -Math.sign(q.h.position.z) * 1.4).applyMatrix4(q.h.matrixWorld); this.onScrape?.(V.x, P.y + .04, V.z); }
    }
    for (const l of this.loose) { if (l.rest) continue; l.v.y -= 9.8 * dt; l.o.position.addScaledVector(l.v, dt); l.o.rotateOnWorldAxis(l.ax, l.w * dt); if (l.down) { V.copy(l.flat).applyQuaternion(l.o.quaternion); QQ.setFromUnitVectors(V, S.set(0, V.y < 0 ? -1 : 1, 0)); l.o.quaternion.premultiply(QI.identity().slerp(QQ, 1 - Math.exp(-dt * 9))); l.tilt = Math.abs(V.y); } if (l.o.position.y < l.y + .06) { l.o.position.y = l.y + .06; l.v.y = Math.abs(l.v.y) > 1.2 ? -l.v.y * .32 : 0; l.v.x *= .72; l.v.z *= .72; l.w *= .62; l.down = true; if (l.w < .25 && Math.hypot(l.v.x, l.v.z) < .3 && l.tilt > .995) l.rest = true; } }
    let any = false; for (const q of this.b) { if (q.t > 9) continue; any = true; q.t += dt; q.vy -= 9.8 * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt; q.a += q.w * dt; if (q.y < q.g + .02) { q.y = q.g + .02; q.vy *= -.3; q.vx *= .75; q.vz *= .75; q.w *= .6; } if (q.t > 9) { this.bits.setMatrixAt(q.i, Z); continue; } M.compose(V.set(q.x, q.y, q.z), QQ.setFromEuler(E.set(q.a, q.a * .7, q.y > q.g + .05 ? q.a * 1.3 : 0)), S.set(q.sx, q.sy, q.sz)); this.bits.setMatrixAt(q.i, M); } if (any) this.bits.instanceMatrix.needsUpdate = true;
  }
}
const Z = new THREE.Matrix4().makeScale(0, 0, 0), M = new THREE.Matrix4(), V = new THREE.Vector3(), S = new THREE.Vector3(), QQ = new THREE.Quaternion(), QI = new THREE.Quaternion(), E = new THREE.Euler(), C = new THREE.Color();
