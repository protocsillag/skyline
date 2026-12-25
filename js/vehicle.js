import { clamp, lerp, table, obb, wrapPi } from './util.js';

/* Twin-turbo straight six through a six-speed box to all four wheels.
 * Local axes: x forward, z right. Yaw is positive to the left. */
const M = 1560, IZ = 2550, LF = 1.20, LR = 1.465, HT = .75, CG = .46, R = .327, G = 9.81, CGX = .1325, IW = 1.5;
const BASE = [[0, 90], [1000, 170], [2500, 250], [4500, 300], [6500, 290], [8000, 230], [8600, 120]], BOOST = [[1500, 0], [2600, 110], [3600, 215], [5200, 235], [7000, 190], [8000, 130], [8600, 40]];
export const GEARS = [-3.28, 0, 3.827, 2.360, 1.685, 1.312, 1.000, .793], FINAL = 3.545, REDLINE = 8000;
const W = [[LF, -HT, 1], [LF, HT, 1], [-LR, -HT, 0], [-LR, HT, 0]];

export class Car {
  constructor(world) { this.world = world; this.reset(0, 0, 0); this.manual = false; this.assist = true; this.power = 1; this.pull = 0; this.dead = false; this.hl = 2.28; this.hw = .89; this.m = M; this.iz = IZ; this.onHit = null; }
  reset(x, z, yaw, y) {
    Object.assign(this, { x, z, yaw, y: y ?? this.world.height(x, z, 0), vx: 0, vz: 0, vy: 0, r: 0, gear: 2, rpm: 950, boost: 0, shift: 0, thr: 0, brk: 0, hand: 0, steer: 0, st: 0, ax: 0, az: 0, pitch: 0, roll: 0, vp: 0, vr: 0, heave: 0, vh: 0, gp: 0, gr: 0, slip: 0, skid: [0, 0, 0, 0], air: false, bov: 0, split: 0, tc: 0, gy: 0 });
    this.w = [0, 0, 0, 0]; this.gy = this.y;
  }
  get speed() { return Math.hypot(this.vx, this.vz); }
  /** in: {throttle, brake, steer(-1 left..1 right), hand, up, down} */
  step(dt, inp, wet) {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), u = this.vx * c - this.vz * s, v = this.vx * s + this.vz * c, sp = Math.hypot(u, v), mu = lerp(1.12, .93, wet);
    // gearbox: brake at a standstill selects reverse, throttle goes forward
    let thr = inp.throttle, brk = inp.brake;
    if (!this.manual) { if (this.gear === 0) { [thr, brk] = [brk, thr]; if (inp.throttle > .1 && u > -1.2) { this.gear = 2; } } else if (inp.brake > .1 && u < .8 && inp.throttle < .1) this.gear = 0; }
    this.thr += clamp(thr - this.thr, -dt * 9, dt * 6); this.brk += clamp(brk - this.brk, -dt * 12, dt * 7); this.hand = inp.hand;
    // steering: quick rack, less lock at speed, and hands that follow a slide
    const beta = sp > 4 ? Math.atan2(v, Math.abs(u)) : 0, lock = this.assist ? clamp(Math.atan(2.665 * mu * G * 1.25 / Math.max(u * u, 20)) + .11, .11, .60) : .60;
    let want = -inp.steer * lock; if (this.assist && u > 5) want += clamp(-beta * .72 - this.r * .035, -.45, .45); want = clamp(want + this.pull * clamp(sp / 12, 0, 1), -.62, .62);
    this.st += clamp(want - this.st, -dt * 2.9, dt * 2.9); this.steer = this.st;
    // engine and turbo
    const ratio = GEARS[this.gear] * FINAL, wr = this.w[2] * .5 + this.w[3] * .5, wf = this.w[0] * .5 + this.w[1] * .5, wd = lerp(wr, wf, this.split);
    const locked = Math.abs(wd * ratio) * 9.549, launch = 1100 + this.thr * 3300, clutch = Math.abs(u) < 9 && Math.abs(this.gear - 1) === 1 ? Math.max(locked, launch) : locked;
    const target = this.shift > 0 || this.gear === 1 ? lerp(this.rpm, this.thr > .1 && this.gear === 1 ? 7800 : Math.max(950, locked), 1 - Math.exp(-dt * 9)) : Math.max(950, clutch);
    this.rpm += (target - this.rpm) * (1 - Math.exp(-dt * 26)); const lim = this.rpm > REDLINE + 150;
    const bt = this.thr > .5 ? clamp((this.rpm - 1700) / 1800, 0, 1) * this.thr : 0; if (this.boost > .55 && this.thr < .2) { this.bov = 1; this.boost = .15; } this.boost += (bt - this.boost) * (1 - Math.exp(-dt * (bt > this.boost ? 2.6 : 7)));
    let Te = this.thr * (table(BASE, this.rpm) + table(BOOST, this.rpm) * this.boost) * (lim ? -.1 : 1) * this.power; if (this.thr < .05) Te = -14 - this.rpm * .0085;
    if (this.gear === 0 && u < -12) Te = 0;
    if (this.dead) { Te = 0; this.rpm *= Math.exp(-dt * 3); }
    if (this.shift > 0) { this.shift -= dt; Te = 0; } if (Te < 0 && Math.abs(u) < 2.5) Te = 0;
    let Tw = this.gear === 1 ? 0 : Te * ratio * .87;
    if (!this.manual && this.shift <= 0 && this.gear >= 2) {
      const at = (g) => Math.abs(u / R * GEARS[g] * FINAL) * 9.549, upAt = lerp(3300, 7750, this.thr), dn = lerp(1500, 4300, this.thr);
      if (this.gear < 7 && at(this.gear) > upAt && !this.hand && Math.abs(beta) < .5) { this.gear++; this.shift = .16; } else if (this.gear > 2 && at(this.gear) < dn && at(this.gear - 1) < 7000) { this.gear--; this.shift = .10; }
    } else if (this.manual && this.shift <= 0) { if (inp.up && this.gear < 7) { this.gear++; this.shift = .16; } if (inp.down && this.gear > 0 && !(this.gear <= 2 && u > 3 && this.gear < 2)) { const n = this.gear - 1; if (n < 2 || Math.abs(u / R * GEARS[n] * FINAL) * 9.549 < 8300) { this.gear = n; this.shift = .12; } } }
    // all-wheel drive sends torque forward as the rear tyres slip
    this.split += (clamp((Math.abs(wr) - Math.abs(wf)) * .045 + .06, .04, .5) - this.split) * (1 - Math.exp(-dt * 14)); const hb = this.hand > .5;
    // loads
    const lt = M * CG / (LF + LR) * this.ax, down = .35 * sp * sp, fz = [0, 0, 0, 0]; const fF = M * G * LR / (LF + LR) - lt + down * .4, fR = M * G * LF / (LF + LR) + lt + down * .6, la = M * CG / (2 * HT) * this.az;
    fz[0] = fF / 2 + la * .54; fz[1] = fF / 2 - la * .54; fz[2] = fR / 2 + la * .46; fz[3] = fR / 2 - la * .46;
    let FX = 0, FZ = 0, TQ = 0, mxS = 0; const cs = Math.cos(this.st), sn = Math.sin(this.st);
    for (let i = 0; i < 4; i++) {
      const [px, pz, fr] = W[i], N = this.air ? 0 : Math.max(0, fz[i]), ui = u + this.r * pz, vi = v - this.r * px, wc = fr ? cs : 1, ws = fr ? sn : 0, vf = ui * wc - vi * ws, vs = ui * ws + vi * wc;
      const other = this.w[i ^ 1]; let T = Tw * (fr ? this.split : hb ? 0 : 1 - this.split) / 2 + (other - this.w[i]) * (fr ? 14 : 55);
      const den = Math.max(Math.abs(vf), 2.2), sr = (this.w[i] * R - vf) / den, sa = Math.atan2(vs, Math.max(Math.abs(vf), 1.6)), kx = sr / .105, ky = sa / (fr ? .135 : .150), q = Math.hypot(kx, ky) + 1e-6;
      const D = mu * N * (1 - .00001 * (N - 3800)) * (fr ? 1 : 1.05), mag = D * Math.sin(1.5 * Math.atan(1.73 * q)) * (sp < .6 ? Math.min(1, sp * 1.6 + Math.abs(sr) * 3) : 1), fx = mag * kx / q, fy = -mag * ky / q;
      // brakes with anti-lock; traction control trims big wheelspin
      let bt2 = this.brk * (fr ? 2150 : 1250); if (this.assist && sr < -.13 && Math.abs(vf) > 3) bt2 *= .25; if (hb && !fr) bt2 = 3600;
      if (this.assist && !hb && sr > .22 && this.thr > .5 && sp > 3) T *= .45;
      const dF = D * 1.5 * 1.73 / (.105 * den) * R / (1 + q * q * 2), I = IW + (Math.abs(this.gear - 1) && !fr ? .02 * ratio * ratio * .12 : 0); let w = this.w[i] + dt * (T - fx * R) / (I + dt * dF * R);
      const db = dt * (bt2 + 6) / (I + dt * dF * R); w = Math.abs(w) < db ? 0 : w - Math.sign(w) * db; this.w[i] = w;
      FX += fx * wc + fy * ws; FZ += -fx * ws + fy * wc; const Fx = fx * wc + fy * ws, Fz = -fx * ws + fy * wc; TQ += pz * Fx - px * Fz;
      const sl = clamp((q - 1.05) * .8, 0, 1) * clamp(sp / 5 + Math.abs(sr), 0, 1) * (N > 200 ? 1 : 0); this.skid[i] += (sl - this.skid[i]) * .1; mxS = Math.max(mxS, sl);
    }
    this.slip = mxS; this.beta = beta;
    const drag = .5 * 1.2 * .72 * sp + (this.air ? 0 : 14); FX -= drag * u; FZ -= drag * v; if (!this.air) FX -= M * G * Math.sin(this.gp);
    if (this.assist && !hb && !this.air) TQ -= this.r * 1500 * clamp(sp / 20, 0, 1) * clamp(1 - Math.abs(inp.steer) * .7, .3, 1);
    if (this.assist && !this.air && u > 0 && Math.abs(beta) > .5 && beta * this.r > 0) TQ -= (Math.abs(beta) - .5) * Math.sign(beta) * 26000 + this.r * 3200;
    const ax = FX / M, az = FZ / M; this.ax += (ax - this.ax) * (1 - Math.exp(-dt * 16)); this.az += (az - this.az) * (1 - Math.exp(-dt * 16));
    this.vx += (ax * c + az * s) * dt; this.vz += (-ax * s + az * c) * dt; this.r += TQ / IZ * dt; if (sp < .5 && this.thr < .05) { const k = Math.exp(-dt * 6); this.vx *= k; this.vz *= k; this.r *= k; }
    this.x += this.vx * dt; this.z += this.vz * dt; this.yaw += this.r * dt;
    // body on its springs
    this.vp += ((this.ax * .0052 + this.gpv() - this.pitch) * 150 - this.vp * 13) * dt; this.pitch += this.vp * dt; this.vr += ((-this.az * .0058 - this.roll) * 130 - this.vr * 11) * dt; this.roll += this.vr * dt; this.vh += (-this.heave * 190 - this.vh * 12) * dt; this.heave = clamp(this.heave + this.vh * dt, -.09, .09);
  }
  gpv() { return 0; }
  /** Across the bay every road and open space has a rail along its edge. */
  hillside() {
    const H = this.world.hill, c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    for (const [a, b] of [[2.28, -.86], [2.28, .86], [-2.28, -.86], [-2.28, .86]]) {
      const x = this.x + a * c + b * s, z = this.z - a * s + b * c; if (z < 493) continue; const o = H.out(x, z); let nx = 0, nz = 0, d = 0;
      if (o && o.d > 0) { nx = o.nx; nz = o.nz; d = o.d; } for (const q of H.holes) { const dx = x - q.x, dz = z - q.z, l = Math.hypot(dx, dz) || 1; if (l < q.r) { nx = dx / l; nz = dz / l; d = q.r - l; } }
      if (d) { d = Math.min(d, 1.5); this.x += nx * d; this.z += nz * d; const v = this.impulse(x, z, nx, nz, .12, .22); if (v > .8) this.onHit?.(v, x, z, 'rail'); }
    }
  }
  /** Once per physics frame: follow the ground, then bounce off what is solid. */
  ground(dt) {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), h = []; for (const [px, pz] of [[1.33, -.75], [1.33, .75], [-1.33, -.75], [-1.33, .75]]) h.push(this.world.height(this.x + px * c + pz * s, this.z - px * s + pz * c, this.y)); this.wh = h;
    const g = (h[0] + h[1] + h[2] + h[3]) / 4, tp = Math.atan((h[0] + h[1] - h[2] - h[3]) / 2 / 2.665), tr = Math.atan((h[1] + h[3] - h[0] - h[2]) / 2 / 1.5), k = 1 - Math.exp(-dt * 22);
    if (this.y > g + .06 && (this.air || this.vy > -1)) { this.air = this.y > g + .10; this.vy -= G * dt; this.y += this.vy * dt; if (this.y <= g) { this.y = g; this.vh = clamp(this.vy * .35, -1.4, 0); if (this.vy < -3) this.onHit?.(-this.vy * .4, this.x, this.z, 'land'); this.vy = 0; this.air = false; } }
    else { const o = this.y; this.y += (g - this.y) * k; const nv = (this.y - o) / dt; if (g - o > .08) this.vh -= .25; this.vy = clamp(nv, -2, this.speed * .12); this.air = false; }
    if (!this.air) { this.gp += (tp - this.gp) * k; this.gr += (tr - this.gr) * k; }
  }
  impulse(px, pz, nx, nz, e = .22, mu = .35, o = null) {
    const ox = this.x + CGX * Math.cos(this.yaw), oz = this.z - CGX * Math.sin(this.yaw), rx = px - ox, rz = pz - oz; let vx = this.vx + this.r * rz, vz = this.vz - this.r * rx, qx, qz; if (o) { qx = px - o.x; qz = pz - o.z; vx -= o.vx + o.r * qz; vz -= o.vz - o.r * qx; }
    const vn = vx * nx + vz * nz; if (vn >= 0) return 0; const eff = (a, b) => { const n1 = rz * a - rx * b; let d = 1 / M + n1 * n1 / IZ; if (o) { const n2 = qz * a - qx * b; d += 1 / o.m + n2 * n2 / o.iz; } return d; };
    const app = (j, a, b) => { this.vx += j * a / M; this.vz += j * b / M; this.r += j * (rz * a - rx * b) / IZ; if (o) { o.vx -= j * a / o.m; o.vz -= j * b / o.m; o.r -= j * (qz * a - qx * b) / o.iz; } };
    const j = -(1 + e) * vn / eff(nx, nz); app(j, nx, nz); const tx = -nz, tz = nx, vt = vx * tx + vz * tz, jt = clamp(-vt / eff(tx, tz), -mu * j, mu * j); app(jt, tx, tz); return -vn;
  }
  collide() {
    if (this.z > 470) this.hillside();
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), seen = new Set(), ex = this.world.ex, cor = [[2.28, -.86], [2.28, .86], [-2.28, -.86], [-2.28, .86]].map(([a, b]) => [this.x + a * c + b * s, this.z - a * s + b * c]);
    for (const [x, z] of cor) for (const b of this.world.near(x, z)) if (!seen.has(b)) { seen.add(b); if (this.y > b.top || this.y < b.base - 1) continue; const h = obb(this, b); if (h) { this.x += h.nx * h.d; this.z += h.nz * h.d; const v = this.impulse(h.px, h.pz, h.nx, h.nz); if (v > .8) this.onHit?.(v, h.px, h.pz, 'wall'); } }
    for (const [x, z] of cor) { const e = ex.near(x, z); if (!e || Math.min(e.s, ex.len - e.s) < 10) continue; const side = Math.sign(e.lat) || 1, on = Math.abs(this.y - e.h) < 1.0; let d = 0, k = 0;
      if (on && Math.abs(e.lat) > ex.hw - .02 && Math.abs(e.lat) < ex.hw + 2) { d = Math.abs(e.lat) - ex.hw + .02; k = -side; } else if (!on && e.h > this.y + .5 && e.h < this.y + 2.6 && Math.abs(e.lat) < ex.hw + .4) { d = ex.hw + .4 - Math.abs(e.lat); k = side; if (d > 3) continue; }
      if (k) { const nx = -e.tz * k, nz = e.tx * k; this.x += nx * d; this.z += nz * d; const v = this.impulse(x, z, nx, nz, .12, .22); if (v > .8) this.onHit?.(v, x, z, 'rail'); } }
  }
}
export { wrapPi };
