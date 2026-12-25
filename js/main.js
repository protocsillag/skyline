import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { CLEAN, smooth, U, clamp, lerp, rng, wrapPi } from './util.js';
import { buildCity, XS, ZS } from './city.js';
import { buildSkyline } from './carbody.js';
import { Car, GEARS } from './vehicle.js';
import { Traffic, People, Props } from './traffic.js';
import { Damage } from './damage.js';
import { Sound } from './audio.js';
import { TEXTS } from './textures.js';

const $ = id => document.getElementById(id), store = { get(k, d) { try { return JSON.parse(localStorage.getItem('sar.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('sar.' + k, JSON.stringify(v)); } catch { /* private window */ } } };
const touch = matchMedia('(pointer: coarse)').matches, QS = {
  ultra: { tex: 1, traffic: 46, people: 110, parked: 44, refl: .75, msaa: 4, dpr: 2, cube: 192, every: 1, shadow: 2048, ao: 1 },
  high: { tex: 1, traffic: 40, people: 90, parked: 32, refl: .5, msaa: 4, dpr: 1.5, cube: 128, every: 2, shadow: 1024, ao: 1 },
  medium: { tex: .5, traffic: 28, people: 50, parked: 16, refl: .33, msaa: 2, dpr: 1.25, cube: 64, every: 4, shadow: 0, ao: 0 },
  low: { tex: .5, traffic: 18, people: 24, parked: 8, refl: 0, msaa: 0, dpr: 1, cube: 0, every: 1, shadow: 0, ao: 0 } };
const opt = { quality: store.get('quality', touch ? 'medium' : 'high'), time: store.get('time', 'night'), rain: store.get('rain', false), manual: store.get('manual', false), radio: store.get('radio', true), damage: store.get('damage', true) };
const Q = QS[opt.quality] || QS.medium;

const canvas = $('view'), renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1, .12, 2600); camera.layers.enable(1); renderer.info.autoReset = false;
let haze = .001, shot, dmg, fire, steam, gtao, wreck = 0; let W, P, car, traffic, people, props, sky, composer, bloom, final, reflRT, cubeRT, cube, hemi, sun, spot, rainMesh, sparks, smoke, beacons; const snd = new Sound();
snd.radio = opt.radio;

/* ---------- sky and mood ---------- */
const MOODS = {
  night: { top: '#04060f', mid: '#141a33', low: '#463a4c', hemi: .30, sky: '#7f93d8', gnd: '#5a4636', sun: 0, fog: '#171927', den: .00135, lamp: 1, glow: 1, exp: 1.12, env: .55, fac: 1.25 },
  dusk: { top: '#16275c', mid: '#7a5a8c', low: '#ff9a5c', hemi: 1.25, sky: '#9fb0ff', gnd: '#a07060', sun: 1.7, fog: '#a0708a', den: .0011, lamp: .55, glow: .8, exp: .92, env: 1.0, fac: .8 } };
function makeSky() {
  sky = new THREE.Mesh(new THREE.SphereGeometry(2200, 32, 20), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, low: { value: new THREE.Color() }, uNoise: U.uNoise, uTime: U.uTime, k: { value: 0 } },
    vertexShader: 'varying vec3 d; void main(){ d=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `uniform vec3 top,mid,low; uniform sampler2D uNoise; uniform float uTime,k; varying vec3 d; void main(){ vec3 n=normalize(d); float h=max(n.y,0.); vec3 c=mix(low,mid,smoothstep(0.,.22,h)); c=mix(c,top,smoothstep(.12,.65,h));
      vec2 u=n.xz/(h+.18)*.09+uTime*.0004; float cl=texture2D(uNoise,u).r*.6+texture2D(uNoise,u*2.7+.3).g*.4; cl=smoothstep(.48,.78,cl)*smoothstep(.02,.25,h); c=mix(c,mix(low*.8,mid*1.4,h*1.6),cl*.65);
      vec2 s=n.xz/(h+.3)*90.; float st=fract(sin(dot(floor(s),vec2(12.9,78.2)))*43758.5); c+=(1.-k)*(1.-cl)*step(.9975,st)*smoothstep(.45,.1,length(fract(s)-.5))*smoothstep(.2,.5,h)*.7;
      vec3 sd=normalize(vec3(-.75,.10,.55)); float a=max(dot(n,sd),0.); c+=k*(vec3(1.,.55,.25)*pow(a,14.)*.8+vec3(1.,.8,.5)*pow(a,900.)*5.); gl_FragColor=vec4(c,1.); }` })); sky.frustumCulled = false; scene.add(sky);
}
const pm = new THREE.PMREMGenerator(renderer); let envRT;
/** Which lights exist and cast shadows. Changing this makes three.js rebuild every shader, so see swap(). */
function lights(time) { const day = MOODS[time].sun > 0; sun.visible = day; sun.castShadow = !!Q.shadow && day; spot.castShadow = !!Q.shadow && !day; }
/** Start building every shader the scene can need, then wait without blocking the page. */
async function compile() {
  const rt = renderer.getRenderTarget(); renderer.setRenderTarget(composer.readBuffer); renderer.compile(scene, camera); renderer.setRenderTarget(rt);
  const t = performance.now(); while (performance.now() - t < 20000 && !renderer.info.programs.every(p => p.isReady())) await new Promise(r => setTimeout(r, 30));
}
/** Change the lights without a freeze: build the new shaders beside the old ones first. */
let swapping = Promise.resolve();
function swap(set, back, done) { swapping = swapping.then(async () => { set(); const wait = compile(); back(); await wait; done(); }); return swapping; }
/** Draw everything once behind the loading screen, including what is normally hidden until a crash or a race. */
async function warm() {
  const cars = traffic.rivalCars(), seen = []; cars.forEach((c, i) => { c.group.position.set(P.x + 4, P.y, P.z + i * 2 - 2); scene.add(c.group); }); await bar(.95); await compile(); await bar(.98);
  scene.traverse(o => { if (!o.isMesh && !o.isPoints && !o.isLine) { if (o.isGroup && !o.visible) { seen.push([o, o.visible, o.frustumCulled]); o.visible = true; } return; } seen.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; });
  const near = W.chunks; W.chunks = []; step(1 / 60); draw(); W.chunks = near; for (const [o, v, f] of seen) { o.visible = v; o.frustumCulled = f; } cars.forEach(c => scene.remove(c.group)); step(1 / 60); draw();
}
function mood() {
  const m = MOODS[opt.time], u = sky.material.uniforms, wet = opt.rain ? 1 : .72; u.top.value.set(m.top); u.mid.value.set(m.mid); u.low.value.set(m.low); u.k.value = opt.time === 'dusk' ? 1 : 0;
  haze = m.den * (opt.rain ? 1.9 : 1); scene.fog = new THREE.FogExp2(m.fog, haze); hemi.color.set(m.sky); hemi.groundColor.set(m.gnd); hemi.intensity = m.hemi; sun.intensity = m.sun * (opt.rain ? .4 : 1); lights(opt.time); U.uLMK.value = m.lamp; U.uGlow.value = m.glow; U.uWet.value = wet; U.uRain.value = opt.rain ? 1 : 0; final.uniforms.exposure.value = m.exp; W.facadeMats.forEach(f => f.emissiveIntensity = m.fac); rainMesh.visible = opt.rain;
  const es = new THREE.Scene(), s2 = sky.clone(); es.add(s2); const g = new THREE.Mesh(new THREE.CircleGeometry(900, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: opt.time === 'dusk' ? '#3a3238' : '#0e0d11' })); g.position.y = -20; es.add(g); const r = rng(4); for (let i = 0; i < 40; i++) { const a = r() * 6.28, b = new THREE.Mesh(new THREE.BoxGeometry(60, 60 + r() * 220, 60), new THREE.MeshBasicMaterial({ color: new THREE.Color(r.pick(['#ffb566', '#88a8ff', '#ffe8c8', '#ff6a80', '#20242e', '#15171d'])).multiplyScalar(opt.time === 'dusk' ? .5 : .55) })); b.position.set(Math.cos(a) * 420, 20, Math.sin(a) * 420); es.add(b); }
  envRT?.dispose(); envRT = pm.fromScene(es, .02, 1, 3000); scene.environment = envRT.texture; scene.environmentIntensity = m.env;
}

/* ---------- wet-road mirror ---------- */
const mc = new THREE.PerspectiveCamera(), v3 = () => new THREE.Vector3(), mv = { n: new THREE.Vector3(0, 1, 0), c: v3(), l: v3(), t: v3(), r: new THREE.Matrix4(), pl: new THREE.Plane(), cp: new THREE.Vector4(), q: new THREE.Vector4() };
function mirror(y) {
  camera.updateMatrixWorld(); const cw = mv.c.setFromMatrixPosition(camera.matrixWorld); mv.r.extractRotation(camera.matrixWorld); mc.position.set(cw.x, 2 * y - cw.y, cw.z); mv.l.set(0, 0, -1).applyMatrix4(mv.r).add(cw); mv.l.y = 2 * y - mv.l.y; mc.up.set(0, 1, 0).applyMatrix4(mv.r); mc.up.y *= -1; mc.lookAt(mv.l); mc.far = camera.far; mc.updateMatrixWorld(); mc.projectionMatrix.copy(camera.projectionMatrix);
  U.uReflM.value.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(mc.projectionMatrix).multiply(mc.matrixWorldInverse);
  mv.pl.setFromNormalAndCoplanarPoint(mv.n, mv.t.set(0, y + .02, 0)).applyMatrix4(mc.matrixWorldInverse); mv.cp.set(mv.pl.normal.x, mv.pl.normal.y, mv.pl.normal.z, mv.pl.constant); const e = mc.projectionMatrix.elements; mv.q.set((Math.sign(mv.cp.x) + e[8]) / e[0], (Math.sign(mv.cp.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]); mv.cp.multiplyScalar(2 / mv.cp.dot(mv.q)); e[2] = mv.cp.x; e[6] = mv.cp.y; e[10] = mv.cp.z + 1; e[14] = mv.cp.w;
  U.uReflY.value = y; U.uReflOn.value = 0; const fine = W.chunks.filter(c => c.visible); fine.forEach(c => c.visible = false); renderer.setRenderTarget(reflRT); renderer.clear(); renderer.render(scene, mc); renderer.setRenderTarget(null); fine.forEach(c => c.visible = true); U.uReflOn.value = 1;
}
let face = 0;
function liveCube() { // one face of the car's surroundings per frame
  cube.position.set(P.x, P.y + 1.1, P.z); cube.updateMatrixWorld(true); if (cube.coordinateSystem !== renderer.coordinateSystem) { cube.coordinateSystem = renderer.coordinateSystem; cube.updateCoordinateSystem(); }
  const on = U.uReflOn.value, lit = spot.intensity; U.uReflOn.value = spot.intensity = 0; car.group.visible = dmg.bits.visible = false; dmg.loose.forEach(l => l.o.visible = false); const small = [...people.m, ...props.meshes, ...W.chunks].filter(o => o.visible); small.forEach(o => o.visible = false); cubeRT.texture.generateMipmaps = face === 5; renderer.setRenderTarget(cubeRT, face); renderer.clear(); renderer.render(scene, cube.children[face]); renderer.setRenderTarget(null); car.group.visible = dmg.bits.visible = true; dmg.loose.forEach(l => l.o.visible = true); small.forEach(o => o.visible = true); U.uReflOn.value = on; spot.intensity = lit; face = (face + 1) % 6;
}

/* ---------- effects ---------- */
function puffs(n, tex, size, add, col, grav = add) { // soft particles
  const g = new THREE.BufferGeometry(), p = new Float32Array(n * 3).fill(-99), a = new Float32Array(n), s = new Float32Array(n); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('al', new THREE.BufferAttribute(a, 1)); g.setAttribute('sz', new THREE.BufferAttribute(s, 1));
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending, uniforms: { map: { value: tex }, col: { value: new THREE.Color(...(col || (add ? [4, 2.2, .8] : [.32, .32, .36]))) }, H: { value: 800 } }, vertexShader: 'attribute float al,sz; varying float A; uniform float H; void main(){ A=al; vec4 q=modelViewMatrix*vec4(position,1.); gl_PointSize=min(sz*H/-q.z,420.); gl_Position=projectionMatrix*q; }', fragmentShader: 'uniform sampler2D map; uniform vec3 col; varying float A; void main(){ float t=texture2D(map,gl_PointCoord).a; gl_FragColor=vec4(col,t*A); }' });
  const o = new THREE.Points(g, m); o.frustumCulled = false; scene.add(o); const L = Array.from({ length: n }, () => ({ t: 1, d: 1 })); let k = 0;
  return { m, add(x, y, z, vx, vy, vz, d, al, sz) { L[k] = { x, y, z, vx, vy, vz, d, t: 0, al, sz }; k = (k + 1) % n; }, update(dt) { L.forEach((q, i) => { if (q.t >= q.d) { a[i] = 0; return; } q.t += dt; if (grav) q.vy -= 9.8 * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt; if (grav && q.y < .02) { q.y = .02; q.vy *= -.4; } p[i * 3] = q.x; p[i * 3 + 1] = q.y; p[i * 3 + 2] = q.z; const f = q.t / q.d; a[i] = q.al * (1 - f); s[i] = q.sz * (grav ? 1 : 1 + f * (add ? 1.2 : 3)); }); g.attributes.position.needsUpdate = g.attributes.al.needsUpdate = g.attributes.sz.needsUpdate = true; } };
}
const SK = 700; let skid, sk = 0; const last = [null, null, null, null];
function skidMark(i, x, y, z, k) { const l = last[i]; if (k < .12) { last[i] = null; return; } if (!l) { last[i] = [x, y, z]; return; } const dx = x - l[0], dz = z - l[2], d = Math.hypot(dx, dz); if (d < .35) return; if (d < 4) { const nx = -dz / d * .11, nz = dx / d * .11, p = skid.geometry.attributes.position, c = skid.geometry.attributes.color, b = sk * 4; [[l[0] - nx, l[1], l[2] - nz], [l[0] + nx, l[1], l[2] + nz], [x + nx, y, z + nz], [x - nx, y, z - nz]].forEach((q, j) => { p.setXYZ(b + j, q[0], q[1] + .022, q[2]); c.setXYZW(b + j, .012, .012, .014, .65 * k); }); p.needsUpdate = c.needsUpdate = true; sk = (sk + 1) % SK; } last[i] = [x, y, z]; }

/* ---------- setup ---------- */
const bar = f => { $('bar').style.width = Math.round(clamp(f, 0, 1) * 100) + '%'; return new Promise(r => setTimeout(r, 0)); };
async function init() {
  await bar(.04); try { await Promise.race([Promise.all([document.fonts.load('40px "Dela Gothic One"', TEXTS), document.fonts.load('900 40px "Saira Extra Condensed"'), document.fonts.load('600 40px "Saira Semi Condensed"')]), new Promise(r => setTimeout(r, 3500))]); } catch { /* fall back to system type */ }
  renderer.toneMapping = THREE.NoToneMapping; hemi = new THREE.HemisphereLight(); sun = new THREE.DirectionalLight('#ffa468', 1); sun.position.set(-75, 34, 55); scene.add(hemi, sun, sun.target); if (Q.shadow) { renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false; sun.shadow.mapSize.set(2048, 2048); const c = sun.shadow.camera; c.left = c.bottom = -62; c.right = c.top = 62; c.near = 10; c.far = 420; sun.shadow.normalBias = .12; sun.shadow.bias = -.0006; }
  W = await buildCity(scene, Q, f => bar(.08 + f * .55)); await bar(.72); for (const o of W.group.children) if (o.material === W.roadSignMat) o.layers.enable(0);
  makeSky(); car = buildSkyline({ detail: { ultra: .019, high: .022 }[opt.quality] || .03, atlasSize: Q.tex >= 1 ? 4096 : 2048 }); scene.add(car.group); P = new Car(W); P.manual = opt.manual; await bar(.82);
  spot = new THREE.SpotLight('#ffeccc', 3400, 95, .52, .75, 1.7); spot.shadow.mapSize.set(Q.shadow || 512, Q.shadow || 512); spot.shadow.camera.near = .4; spot.shadow.camera.far = 70; spot.shadow.bias = -.002; spot.shadow.normalBias = .04; scene.add(spot, spot.target); // not part of the car, so hiding the car never changes the number of lights
  dmg = new Damage(car, scene); dmg.onDrop = () => snd.hit(7, 'car'); dmg.onScrape = (x, y, z) => sparks.add(x, y, z, P.vx * .3 + (Math.random() - .5) * 2, .8 + Math.random() * 1.5, P.vz * .3 + (Math.random() - .5) * 2, .25 + Math.random() * .3, 1, .06);
  for (const rpm of [1400, 3400, 6400]) { snd.prepare(rpm); await bar(.86); } traffic = new Traffic(scene, W, Q); traffic.park(W.parked); props = new Props(scene, W); people = new People(scene, W, Q.people); await bar(.92);
  // rain
  const rg = new THREE.BufferGeometry(), rn = 5000, rp = new Float32Array(rn * 6), r = rng(6); for (let i = 0; i < rn; i++) { const x = r() * 60, y = r() * 24, z = r() * 60; rp.set([x, y, z, x, y + .01, z], i * 6); } rg.setAttribute('position', new THREE.BufferAttribute(rp, 3)); const en = new Float32Array(rn * 2); for (let i = 0; i < rn; i++) en[i * 2 + 1] = 1; rg.setAttribute('en', new THREE.BufferAttribute(en, 1));
  rainMesh = new THREE.LineSegments(rg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTime: U.uTime, c: { value: v3() }, vel: { value: v3() } }, vertexShader: 'attribute float en; uniform float uTime; uniform vec3 c,vel; varying float A; void main(){ vec3 p=position; p.y-=uTime*17.; p.x-=uTime*2.; p=mod(p-c+vec3(30.,0.,30.),vec3(60.,24.,60.))+c-vec3(30.,6.,30.); p+=(vec3(2.,17.,0.)+vel)*en*.028; vec4 q=viewMatrix*vec4(p,1.); A=(1.-en*.7)*smoothstep(45.,6.,-q.z); gl_Position=projectionMatrix*q; }', fragmentShader: 'varying float A; void main(){ gl_FragColor=vec4(.62,.70,.85,A*.20); }' })); rainMesh.frustumCulled = false; rainMesh.layers.set(1); scene.add(rainMesh);
  smoke = puffs(140, W.halo, 1, false); sparks = puffs(120, W.halo, 1, true); fire = puffs(90, W.halo, 1, true, [3.2, 1.0, .18], false); steam = puffs(60, W.halo, 1, false, [.30, .30, .34]);
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SK * 12), 3)); sg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(SK * 16), 4)); const ix = []; for (let i = 0; i < SK; i++) ix.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3); sg.setIndex(ix); skid = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })); skid.frustumCulled = false; skid.layers.set(1); scene.add(skid);
  // checkpoint light pillars
  const bg = new THREE.CylinderGeometry(6, 6, 46, 32, 1, true); bg.translate(0, 23, 0); beacons = Array.from({ length: 8 }, () => { const m = new THREE.Mesh(bg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uTime: U.uTime, c: { value: new THREE.Color('#3f8cff') } }, vertexShader: 'varying vec2 u; void main(){u=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'uniform float uTime; uniform vec3 c; varying vec2 u; void main(){ float r=smoothstep(.1,.0,abs(fract(u.y*9.-uTime*.7)-.5)); float a=pow(max(1.-u.y,0.),2.2)*(.38+r*.5)+smoothstep(.02,.0,u.y)*1.6; gl_FragColor=vec4(c*2.2*a,a); }' })); m.visible = false; scene.add(m); return m; });
  // render targets and film look
  reflRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }); U.uRefl.value = reflRT.texture; cubeRT = new THREE.WebGLCubeRenderTarget(Q.cube || 8, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }); cube = new THREE.CubeCamera(.4, 320, cubeRT); cube.children.forEach(c => c.layers.enable(1)); U.uCube.value = cubeRT.texture; U.uCubeK.value = Q.cube ? 1 : 0;
  // the scene is drawn once into a smoothed target that also keeps its depth; every later step works on plain targets
  const half = { type: THREE.HalfFloatType }; shot = new THREE.WebGLRenderTarget(4, 4, { ...half, samples: Q.msaa, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) }); composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, half));
  const copy = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { t: { value: shot.texture } }, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 u; void main(){u=uv; gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: 'uniform sampler2D t; varying vec2 u; void main(){gl_FragColor=texture2D(t,u);}' })), first = new Pass(); first.needsSwap = false;
  first.setSize = (w, h) => shot.setSize(w, h); first.render = (r, write, read) => { r.setRenderTarget(shot); r.render(scene, camera); if (!gtao?.enabled) { r.setRenderTarget(read); copy.render(r); } }; composer.addPass(first);
  if (Q.ao) { // contact shading, worked out at half size from the depth already drawn
    gtao = new GTAOPass(scene, camera, 4, 4); gtao.setGBuffer(shot.depthTexture); gtao.updateGtaoMaterial({ radius: .9, distanceExponent: 1.4, thickness: 1, scale: 1.25, samples: 12, distanceFallOff: 1, screenSpaceRadius: false }); gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, radiusExponent: 1, rings: 2, samples: 12 }); gtao.blendIntensity = .95;
    const S = gtao.setSize.bind(gtao), R = gtao.render.bind(gtao), k = opt.quality === 'ultra' ? 1 : .5; gtao.setSize = (w, h) => S(Math.ceil(w * k), Math.ceil(h * k)); gtao.render = (r, write) => R(r, write, shot); composer.addPass(gtao);
  }
  bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), .34, .6, 1.05); { const m = bloom.materialHighPassFilter; m.fragmentShader = CLEAN + m.fragmentShader.replace('vec4 texel = texture2D( tDiffuse, vUv );', 'vec4 texel = texture2D( tDiffuse, vUv ); texel.rgb = clean_(texel.rgb, 100.);'); } composer.addPass(bloom);
  final = new ShaderPass({ uniforms: { tDiffuse: { value: null }, exposure: { value: 1 }, speed: { value: 0 }, uTime: U.uTime }, vertexShader: 'varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `uniform sampler2D tDiffuse; uniform float exposure,speed,uTime; varying vec2 vUv;
      ${CLEAN}vec3 tap(vec2 u){ return clean_(texture2D(tDiffuse,u).rgb,200.); }
      vec3 aces(vec3 v){ mat3 a=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777), b=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602); v=a*v; v=(v*(v+.0245786)-.000090537)/(v*(.983729*v+.4329510)+.238081); return clamp(b*v,0.,1.); }
      void main(){ vec2 d=vUv-vec2(.5,.46); float l=length(d); vec3 c=vec3(0.); float w=0.; for(int i=0;i<6;i++){ float f=float(i)/5.; float k=1.-f*.12; c+=tap(vUv-d*f*speed*.075*smoothstep(.22,.75,l))*k; w+=k; } c/=w; float ca=.0032*l*l; c.r=mix(c.r,tap(vUv-d*ca).r,.7); c.b=mix(c.b,tap(vUv+d*ca).b,.7);
        c=aces(c*exposure*1.45); c=mix(c*12.92,1.055*pow(max(c,vec3(0.)),vec3(1./2.4))-.055,step(.0031308,c)); c*=1.-.42*smoothstep(.38,.95,l); float g=fract(sin(dot(gl_FragCoord.xy+fract(uTime)*91.,vec2(12.9898,78.233)))*43758.5453); c+=(g-.5)*.018; gl_FragColor=vec4(c,1.); }` }); composer.addPass(final); composer.addPass(new FXAAPass());
  mood(); size(); addEventListener('resize', size); P.onHit = hit; ui(); traffic.fill(0, 0); menu(); await warm(); if (!window.__hold) await tune60(); await bar(1); prev = performance.now(); document.body.classList.add('ready'); camSnap = true; requestAnimationFrame(loop);
}
let scale = 1, shown = opt.time;
function size() { const w = innerWidth, h = innerHeight, d = Math.min(devicePixelRatio || 1, Q.dpr) * scale; renderer.setPixelRatio(1); renderer.setSize(Math.max(2, w * d | 0), Math.max(2, h * d | 0), false); composer.setPixelRatio(1); composer.setSize(Math.max(2, w * d | 0), Math.max(2, h * d | 0)); reflRT.setSize(Math.max(2, w * d * (Q.refl || .02) | 0), Math.max(2, h * d * (Q.refl || .02) | 0)); camera.aspect = w / h; smoke.m.uniforms.H.value = sparks.m.uniforms.H.value = fire.m.uniforms.H.value = steam.m.uniforms.H.value = h * d; camera.updateProjectionMatrix(); }

/* ---------- input ---------- */
const keys = new Set(), pad = { steer: 0, gas: 0, brake: 0, hand: 0 }, once = new Set(); let kSteer = 0;
const MAP = { ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Space: 'hand', KeyC: 'cam', KeyR: 'reset', KeyH: 'horn', KeyM: 'radio', KeyT: 'time', KeyY: 'rain', KeyE: 'up', KeyQ: 'down', KeyB: 'back', Escape: 'pause', KeyP: 'pause' };
addEventListener('keydown', e => { const k = MAP[e.code]; if (!k || e.ctrlKey || e.metaKey) return; if (state !== 'menu' || k === 'time' || k === 'rain') { if (e.code !== 'Escape' && !(e.target.matches?.('button') && e.code === 'Space' && state !== 'drive')) e.preventDefault(); if (!e.repeat) { once.add(k); keys.add(k); } } });
addEventListener('keyup', e => keys.delete(MAP[e.code])); addEventListener('blur', () => { keys.clear(); if (state === 'drive') pause(true); });
function input(dt) {
  const gp = [...(navigator.getGamepads?.() || [])].find(g => g?.connected), k = n => keys.has(n) ? 1 : 0; const t = k('right') - k('left'); kSteer += clamp(t - kSteer, -dt * (t ? 3.4 : 5.5), dt * (t ? 3.4 : 5.5));
  const o = { throttle: Math.max(k('gas'), pad.gas), brake: Math.max(k('brake'), pad.brake), steer: clamp(kSteer + pad.steer, -1, 1), hand: Math.max(k('hand'), pad.hand), up: once.has('up'), down: once.has('down'), back: k('back') };
  if (gp) { const a = gp.axes[0] || 0, b = i => gp.buttons[i]?.value || 0, ed = (i, n) => { const v = b(i) > .5; if (v && !input.g[i]) once.add(n); input.g[i] = v; }; if (Math.abs(a) > .08) o.steer = Math.sign(a) * Math.pow((Math.abs(a) - .08) / .92, 1.5); o.throttle = Math.max(o.throttle, b(7)); o.brake = Math.max(o.brake, b(6)); o.hand = Math.max(o.hand, b(0)); o.up ||= b(5) > .5 && !input.g[5]; o.down ||= b(4) > .5 && !input.g[4]; ed(3, 'cam'); ed(1, 'reset'); ed(9, 'pause'); ed(5, ''); ed(4, ''); o.back = Math.max(o.back, b(11)); }
  return o;
}
input.g = {};

/* ---------- game ---------- */
let state = 'menu', mode = 'cruise', T = 0, clock = 0, camMode = store.get('cam', 0), camSnap = true, shake = 0, G = null, drift = { v: 0, hold: 0, best: store.get('drift', 0) }, orbit = .9, still = 0;
const node = (i, j) => W.nodes[i * ZS.length + j];
const COURSES = [{ n: 'Neon mile', c: [[3, 3], [2, 3], [3, 5], [5, 4], [4, 6]] }, { n: 'Around the tower', c: [[5, 4], [6, 5], [5, 6], [3, 6], [3, 3], [5, 3]] }, { n: 'Bay to belt line', c: [[4, 7], [6, 7], [7, 4], [5, 2], [3, 1], [1, 3], [2, 6]] }];
const spd = () => P.speed * 3.6;
function toStart() { P.reset(-46, -2.4, 0); camSnap = true; last.fill(null); }
function begin(m, k = 0) {
  mode = m; state = 'drive'; document.body.dataset.state = 'drive'; canvas.focus(); snd.start(); fresh(); toStart(); drift.v = 0; traffic.setRivals([]); beacons.forEach(b => b.visible = false); G = null; $('board').textContent = '';
  traffic.fill(0, 0); traffic.list = traffic.list.filter(c => Math.hypot(c.x + 46, c.z) > 45);
  if (m === 'race') { const C = COURSES[k], n = node(3, 4); P.reset(-60, -6.0, 0); G = { k, cd: 3.99, t: 0, cps: C.c.map(([i, j]) => ({ n: node(i, j), got: false })), name: C.n }; traffic.setRivals([{ n, d: 0, s: 59, lane: 0, speed: 27, name: 'Kaze' }, { n, d: 0, s: 60, lane: 2, speed: 29, name: 'Rin' }, { n, d: 0, s: 50, lane: 0, speed: 31, name: 'Taro' }]); traffic.rivals.forEach((r, i) => { r.left = G.cps.map(c => c.n); r.bias = (i - 1) * 4; aim(r); }); traffic.list = traffic.list.filter(c => !(Math.abs(c.z) < 14 && c.x > -120 && c.x < 60)); G.cps.forEach((c, i) => { beacons[i].position.set(c.n.x, 0, c.n.z); beacons[i].visible = true; }); say(C.n, 'Hit every light pillar, in any order. First to clear them all wins.', 3.2); }
  if (m === 'dash') { G = { cd: 0, left: 45, n: 0, t: 0 }; nextDrop(); say('Night courier', 'Reach each light pillar before the clock runs out.', 3); }
  if (m === 'cruise') say('Free drive', touch ? 'Take the bridge across the bay to reach the mountain road.' : 'W A S D or arrows to drive, Space to drift. The bridge across the bay leads to the mountain road.', 5);
}
function aim(r) { r.left.sort((a, b) => Math.abs(a.x - r.x) + Math.abs(a.z - r.z) - Math.abs(b.x - r.x) - Math.abs(b.z - r.z)); r.goal = r.left[0] || node(4, 4); }
function nextDrop() { let n, k = 0; do { n = W.nodes[Math.random() * W.nodes.length | 0]; const d = Math.hypot(n.x - P.x, n.z - P.z); if (d > 190 && d < 420 + G.n * 15) break; } while (k++ < 60); G.tgt = n; beacons[0].position.set(n.x, 0, n.z); beacons[0].visible = true; }
function rules(dt) {
  if (!G) return; if (mode === 'race') {
    if (G.cd > 0) { const o = Math.ceil(G.cd); G.cd -= dt; const n = Math.ceil(G.cd); if (n !== o || G.first === undefined) { G.first = 1; if (n > 0 && n < 4) { snd.beep(false); big(String(n)); } else if (n <= 0) { snd.beep(true); big('Go'); traffic.rivals.forEach(r => r.hold = false); } } return; }
    G.t += dt; G.cps.forEach((c, i) => { if (!c.got && P.y < 5 && Math.hypot(P.x - c.n.x, P.z - c.n.z) < 17) { c.got = true; beacons[i].visible = false; snd.chime(); const l = G.cps.filter(q => !q.got).length; if (l) say(`${l} to go`, '', 1.4); } }); for (const r of traffic.rivals) { const q = r.left.findIndex(n => Math.hypot(r.x - n.x, r.z - n.z) < 17); if (q >= 0) { r.left.splice(q, 1); aim(r); if (!r.left.length && !r.done) r.done = G.t; } }
    const left = G.cps.filter(q => !q.got).length, place = 1 + traffic.rivals.filter(r => r.left.length < left || (r.left.length === left && r.done)).length; $('board').textContent = `${ord(place)} of 4   ${G.cps.length - left}/${G.cps.length}   ${fmt(G.t)}`;
    if (!left) { const b = store.get('race' + G.k, 1e9), p = 1 + traffic.rivals.filter(r => r.done).length; if (G.t < b) store.set('race' + G.k, G.t); end(p === 1 ? 'You won' : `${ord(p)} place`, `${G.name} in ${fmt(G.t)}${G.t < b ? ', your best yet' : `. Your best is ${fmt(b)}`}.`); }
  } else { G.left -= dt; $('board').textContent = `${Math.max(0, G.left).toFixed(1)} s   ${G.n} delivered`; $('board').classList.toggle('low', G.left < 8); if (P.y < 5 && Math.hypot(P.x - G.tgt.x, P.z - G.tgt.z) < 17) { G.n++; const add = Math.max(12, 25 - G.n * .8); G.left += add; snd.chime(1.12); say(`+${add.toFixed(0)} seconds`, '', 1.4); nextDrop(); } if (G.left <= 0) { const b = store.get('dash', 0); if (G.n > b) store.set('dash', G.n); end('Out of time', `${G.n} ${G.n === 1 ? 'delivery' : 'deliveries'}${G.n > b ? ', your best yet' : `. Your best is ${b}`}.`); } }
}
const ord = n => ['', '1st', '2nd', '3rd', '4th'][n], fmt = t => `${t / 60 | 0}:${(t % 60).toFixed(1).padStart(4, '0')}`;
function hit(v, x, z, kind) {
  if (opt.damage && state === 'drive' && !wreck) { const l = dmg.hit(P, x, z, v, kind); if (l > 1.5) dmg.shards(x, P.y, z, P.vx, P.vz, Math.min(26, 3 + l * .6 | 0), l > 5); if (l > 5) snd.glass(l / 40); tune(); if (dmg.hp <= 0) total(); } snd.hit(v, kind); shake = Math.max(shake, clamp(v / 18, 0, .8)); if (kind !== 'land' && kind !== 'cone' && kind !== 'asign') for (let i = 0; i < Math.min(26, v * 2.4); i++) sparks.add(x, P.y + .3 + Math.random() * .5, z, (Math.random() - .5) * 6 + P.vx * .5, 1 + Math.random() * 3.5, (Math.random() - .5) * 6 + P.vz * .5, .3 + Math.random() * .5, 1, .09); if (v > 3) drift.hold = 0, drift.v = 0; }

/** Damage costs power, bends the steering and puts lights out. */
function tune() { const f = 1 - dmg.hp / 100, z = dmg.zone; P.power = 1 - .35 * Math.max(0, f - .25); P.pull = clamp((z.left - z.right) * .10, -.045, .045); spot.intensity = 3400 * clamp(1.1 - z.front * .8, .3, 1); }
function total() { wreck = 3.6; P.dead = true; keys.clear(); Object.assign(pad, { gas: 0, hand: 0 }); shake = 1; snd.boom(); say('Totalled', 'A fresh car is on its way.', 3.2); for (let i = 0; i < 40; i++) { const a = Math.random() * 6.28, q = Math.random() * 7; sparks.add(P.x, P.y + .8, P.z, Math.cos(a) * q, 2 + Math.random() * 6, Math.sin(a) * q, .6 + Math.random() * .8, 1, .12); } dmg.scatter(P); }
function fresh() { wreck = 0; P.dead = false; dmg.repair(); tune(); }
function burn(dt) {
  const f = 1 - dmg.hp / 100, c = Math.cos(P.yaw), s = Math.sin(P.yaw), at = (l, w) => [P.x + l * c + w * s, P.z - l * s + w * c]; if (f > .68 && Math.random() < dt * (wreck ? 34 : f > .82 ? 24 : 9)) { const [x, z] = at(1.5 + Math.random() * .4, Math.random() - .5); steam.add(x, P.y + .95, z, P.vx * .35 + .4, 1.1 + Math.random(), P.vz * .35, 1.6 + Math.random(), wreck ? .34 : f > .82 ? .24 : .12, wreck ? 1.0 : .7); }
  if (wreck && Math.random() < dt * 60) { const [x, z] = at(1.25 + Math.random() * .8, (Math.random() - .5) * 1.1); fire.add(x, P.y + .75, z, P.vx * .5, 1.4 + Math.random() * 1.4, P.vz * .5, .45 + Math.random() * .35, .75, .34); }
  if (wreck && (wreck -= dt) <= 0) { fresh(); recover(); say('Back on the road', '', 1.4); }
}

/* ---------- camera ---------- */
const cam = { p: v3(), l: v3(), yaw: 0 }, CAMS = ['Chase', 'Far', 'Bonnet', 'Cockpit'];
function look(dt, inp) {
  const c = Math.cos(P.yaw), s = Math.sin(P.yaw), sp = P.speed, port = camera.aspect < 1, inside = camMode === 3 && state !== 'menu'; car.driver.visible = !inside; car.atlas.uCockpit.value = inside ? 1 : 0;
  let fov = port ? 74 : 56;
  if (state === 'menu') { orbit += dt * .10; const R = port ? 8.4 : 7.3, h = 1.05 + Math.sin(orbit * .7) * .35, off = port ? 0 : 1.35; camera.position.set(P.x + Math.cos(orbit) * R, P.y + h, P.z + Math.sin(orbit) * R); const rx = Math.sin(orbit), rz = -Math.cos(orbit); camera.lookAt(P.x - rx * off, P.y + (port ? -.4 : .72), P.z - rz * off); fov = port ? 58 : 44; }
  else if (camMode < 2) {
    const D = camMode ? 8.6 : 5.6, H = camMode ? 2.9 : 1.75, vy = sp > 3 && !(P.gear === 0) ? Math.atan2(-P.vz, P.vx) : P.yaw, tgt = P.yaw + wrapPi(vy - P.yaw) * .45 + (inp.back ? Math.PI : 0); if (camSnap || inp.back !== cam.b) cam.yaw = tgt; cam.b = inp.back; cam.yaw += wrapPi(tgt - cam.yaw) * (1 - Math.exp(-dt * 6.5)); const pull = D + clamp(P.ax * .035, -.5, .55) + sp * .012, cx = Math.cos(cam.yaw), sx = Math.sin(cam.yaw); let X = P.x - cx * pull, Z = P.z + sx * pull; let Y = P.y + H;
    for (let f = 1; f > .25; f -= .1) { X = P.x - cx * pull * f; Z = P.z + sx * pull * f; if (P.y > 6 || !W.near(X, Z).some(b => X > b.x - b.hl - .35 && X < b.x + b.hl + .35 && Z > b.z - b.hw - .35 && Z < b.z + b.hw + .35)) break; } if (P.gp > .01) Y += P.gp * -2; if (Z > 495) Y = Math.max(Y, W.hill.height(X, Z) + .7); if (camSnap) cam.p.set(X, Y, Z); cam.p.x = X; cam.p.z = Z; cam.p.y += (Y - cam.p.y) * (1 - Math.exp(-dt * 9)); camera.position.copy(cam.p); camera.lookAt(P.x + cx * 3.2, P.y + .95 + Math.tan(P.gp) * 3, P.z - sx * 3.2); fov += clamp(sp / 75, 0, 1) * 17;
  } else { const o = camMode === 2 ? [.55, 1.14, 0] : [-.38, 1.10, .36]; car.group.updateMatrixWorld(true); camera.position.set(...o).applyMatrix4(car.chassis.matrixWorld); const a = inp.back ? Math.PI : (camMode === 3 ? P.st * .35 : 0); cam.l.set(o[0] + Math.cos(a) * 10, o[1] - (camMode === 3 ? 1.15 : .35), o[2] - Math.sin(a) * 10).applyMatrix4(car.chassis.matrixWorld); camera.up.set(0, 1, 0).applyQuaternion(car.chassis.getWorldQuaternion(TQ)); camera.lookAt(cam.l); camera.up.set(0, 1, 0); fov = (port ? 84 : camMode === 3 ? 70 : 62) + clamp(sp / 75, 0, 1) * 12; }
  shake *= Math.exp(-dt * 5); const j = shake * .16 + (state === 'drive' ? clamp(sp - 35, 0, 40) * .00018 : 0); camera.position.x += (Math.random() - .5) * j; camera.position.y += (Math.random() - .5) * j; if (Math.abs(camera.fov - fov) > .05) { camera.fov = camSnap ? fov : lerp(camera.fov, fov, 1 - Math.exp(-dt * 5)); camera.updateProjectionMatrix(); } camSnap = false;
}
const TQ = new THREE.Quaternion();

/* ---------- one tick of the world ---------- */
const IDLE = { throttle: 0, brake: 0, steer: 0, hand: 1 };
function step(dt) {
  if (wreck > 2.5 && state === 'drive') dt *= .4; T += dt; U.uTime.value = T; let inp = input(dt); if (wreck) inp = { throttle: 0, brake: .25, steer: inp.steer * .3, hand: 0 }; if (state !== 'drive' || (G && mode === 'race' && G.cd > 0)) inp = { ...IDLE, throttle: state === 'drive' ? inp.throttle : 0, hand: 1 };
  if (state === 'drive') { if (once.has('cam')) { camMode = (camMode + 1) % 4; store.set('cam', camMode); camSnap = true; say(CAMS[camMode], '', .9); } if (once.has('reset') && !wreck) recover(); if (once.has('radio')) { opt.radio = !snd.radio; snd.setRadio(opt.radio); store.set('radio', opt.radio); say(opt.radio ? 'Radio on' : 'Radio off', '', 1); } if (once.has('pause')) { once.clear(); return pause(true); } } else if (once.has('pause') && state === 'pause') { once.clear(); return pause(false); }
  if (once.has('time')) set('time', opt.time === 'night' ? 'dusk' : 'night'); if (once.has('rain')) set('rain', !opt.rain); once.clear(); snd.horn(state === 'drive' && keys.has('horn'));
  const hold = G && mode === 'race' && G.cd > 0; if (state !== 'pause' && state !== 'over') {
    const n = Math.max(1, Math.ceil(dt * 120 - .05)), h = dt / n; for (let k = 0; k < n; k++) { // whole steps every frame, so motion never beats against the screen
      const x = P.x, z = P.z, yw = P.yaw; for (let i = 0; i < 4; i++) { P.step(h / 4, inp, opt.rain ? 1 : .25); inp.up = inp.down = false; } if (hold) { P.x = x; P.z = z; P.yaw = yw; P.vx = P.vz = P.r = 0; } P.ground(h); P.collide(); props.hits(P, hit); }
    traffic.update(dt, P, hit); people.update(dt, P, opt.rain ? 1 : 0); props.update(dt, P, traffic.t); if (state === 'drive') rules(dt); score(dt);
    if (P.x !== P.x || P.z !== P.z) toStart(); W.train.position.x += dt * 21; if (W.train.position.x > 1700) W.train.position.x = -1500;
    fx(dt); burn(dt);
  }
  pose(dt); traffic.draw(dt, P, !P.air); look(dt, inp); smoke.update(dt); steam.update(dt); fire.update(dt); sparks.update(dt); dmg.update(dt, P, camMode > 1); rainMesh.material.uniforms.c.value.copy(camera.position); rainMesh.material.uniforms.vel.value.set(P.vx * -.9, 0, P.vz * -.9); sky.position.set(camera.position.x, 0, camera.position.z); final.uniforms.speed.value = state === 'drive' ? clamp((P.speed - 14) / 50, 0, 1) : 0; snd.update(P, opt.rain ? 1 : 0, camMode === 3, state === 'drive'); hud(dt, inp);
}
function pose(dt) {
  const g = car.group; g.position.set(P.x, P.y, P.z); g.rotation.set(-P.gr, P.yaw, P.gp, 'YZX'); car.chassis.position.y = P.heave; car.chassis.rotation.set(P.roll, 0, P.pitch); car.wheels.forEach((w, i) => { w.hub.rotation.y = i < 2 ? P.st : 0; w.spin.rotation.z -= P.w[i] * dt; });
  car.steering.rotation.z = P.st * 7; const b = P.brk > .05 && P.gear > 0 ? 1 : 0; const dead = wreck > 0; car.tail.emissiveIntensity = dead ? 0 : (1.5 + b * 5) * (dmg.zone.rear > .8 ? .4 : 1); if (dead) spot.intensity = 0; g.updateMatrixWorld(true); spot.position.set(2.42, .66, 0).applyMatrix4(car.chassis.matrixWorld); spot.target.position.set(22, -.6, 0).applyMatrix4(car.chassis.matrixWorld); const wob = opt.damage ? (1 - dmg.hp / 100) * .10 : 0; car.wheels[0].hub.rotation.x = wob * dmg.zone.left * 3; car.wheels[1].hub.rotation.x = -wob * dmg.zone.right * 3; car.atlas.uBrake.value = b; car.rev.emissiveIntensity = P.gear === 0 ? 3 : 0;
}
function fx(dt) { const c = Math.cos(P.yaw), s = Math.sin(P.yaw); for (let i = 0; i < 4; i++) { const px = i < 2 ? 1.33 : -1.33, pz = i % 2 ? .76 : -.76, x = P.x + px * c + pz * s, z = P.z - px * s + pz * c, k = P.air ? 0 : P.skid[i]; skidMark(i, x, P.wh?.[i] ?? P.y, z, k * (opt.rain ? .5 : 1)); if (k > .25 && Math.random() < k * dt * 45) smoke.add(x, P.y + .15, z, P.vx * .25 + (Math.random() - .5), .5 + Math.random() * .6, P.vz * .25 + (Math.random() - .5), .9 + Math.random() * .7, .20 * k, .7); if (i > 1 && P.speed > 12 && Math.random() < dt * P.speed * (opt.rain ? .8 : .25)) smoke.add(x - c * .5, P.y + .12, z + s * .5, P.vx * .55, .8 + Math.random(), P.vz * .55, .45, .10, .45); } }
function score(dt) { const a = Math.abs(P.beta || 0); if (state !== 'drive') return; if (a > .17 && a < 1.5 && P.speed > 9 && !P.air && P.gear > 0) { drift.v += a * P.speed * dt * 14; drift.hold = 1.3; } else if (drift.hold > 0 && (drift.hold -= dt) <= 0) { if (drift.v > drift.best) { drift.best = drift.v | 0; store.set('drift', drift.best); if (drift.v > 300) say('Best drift', (drift.v | 0).toLocaleString(), 1.6); } drift.v = 0; } }
function recover() { let b = null, bd = 1e9; if (P.z > 500) { const { p, R } = W.hill.home(P.x, P.z), k = Math.cos(P.yaw) * p.tx - Math.sin(P.yaw) * p.tz >= 0 ? 1 : -1, [x, y, z] = R.at(p, -2.6 * k); P.reset(x, z, p.a + (k < 0 ? Math.PI : 0), y + .05); P.gy = P.y; camSnap = true; last.fill(null); return; } if (P.y > 5) { const e = W.ex.near(P.x, P.z); if (e) { P.reset(P.x + e.tz * (e.lat + 3), P.z - e.tx * (e.lat + 3), e.a, e.h + .3); P.gy = P.y; camSnap = true; return; } } for (const L of [[XS, 0], [ZS, 1]]) for (const l of L[0]) { const d = Math.abs((L[1] ? P.z : P.x) - l.p); if (d < bd) { bd = d; b = [l, L[1]]; } } const f = P.yaw, off = b[0].w >= 34 ? 10 : 2.6; if (b[1]) { const y = Math.cos(f) >= 0 ? 0 : Math.PI; P.reset(clamp(P.x, -490, 490), b[0].p - Math.cos(y) * off, y, 0); } else { const y = Math.sin(f) >= 0 ? Math.PI / 2 : -Math.PI / 2; P.reset(b[0].p - Math.sin(y) * off, clamp(P.z, -470, 465), y, 0); } camSnap = true; last.fill(null); traffic.list = traffic.list.filter(c => Math.hypot(c.x - P.x, c.z - P.z) > 9); }

/* ---------- dash, map, messages ---------- */
let sayT = 0, bigT; function say(a, b, t) { $('say').innerHTML = ''; const h = document.createElement('b'), q = document.createElement('span'); h.textContent = a; q.textContent = b; $('say').append(h, q); $('say').classList.add('on'); sayT = t; }
function big(t) { const e = $('big'); e.textContent = t; e.classList.remove('go'); void e.offsetWidth; e.classList.add('go'); clearTimeout(bigT); bigT = setTimeout(() => e.classList.remove('go'), 950); }
const mapC = document.createElement('canvas'); mapC.width = 1100; mapC.height = 2300;
function drawMap() { const x = mapC.getContext('2d'); x.translate(550, 550); x.fillStyle = '#12161f'; x.fillRect(-550, -550, 1100, 1100); x.fillStyle = '#0d2a4a'; x.fillRect(-550, 494, 1100, 1256); W.hill.draw(x); for (const b of W.blocks) { x.fillStyle = { night: '#3a2630', office: '#26303f', park: '#21402c', tower: '#4a2c1c', home: '#262a33', bay: '#24323a', town: '#2a2e38' }[b.n]; x.fillRect(b.x0, b.z0, b.x1 - b.x0, b.z1 - b.z0); } x.strokeStyle = '#4b5160'; x.lineWidth = 7; x.setLineDash([10, 6]); x.beginPath(); x.moveTo(-520, -185); x.lineTo(520, -185); x.stroke(); x.setLineDash([]); x.strokeStyle = '#e39a3c'; x.lineWidth = 9; x.beginPath(); W.ex.S.forEach((p, i) => i ? x.lineTo(p.x, p.z) : x.moveTo(p.x, p.z)); x.stroke(); x.fillStyle = '#ff7a3c'; x.beginPath(); x.arc(W.tower.x, W.tower.z, 13, 0, 7); x.fill(); }
function map() {
  const c = $('map'), x = c.getContext('2d'), s = c.width, h = s / 2, z = s / (240 + P.speed * 3); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, s, s); x.save(); x.beginPath(); x.arc(h, h, h - 2, 0, 7); x.clip(); x.fillStyle = '#0a0d13'; x.fillRect(0, 0, s, s); x.translate(h, h * 1.25); x.rotate(P.yaw - Math.PI / 2); x.scale(z, z); x.translate(-P.x, -P.z); x.drawImage(mapC, -550, -550); const dot = (X, Z, r, f) => { x.fillStyle = f; x.beginPath(); x.arc(X, Z, r / z, 0, 7); x.fill(); }; for (const t of traffic.list) dot(t.x, t.z, s * .010, '#8790a3'); for (const t of traffic.rivals) dot(t.x, t.z, s * .024, '#ffcf3a');
  for (const b of beacons) if (b.visible) { let dx = b.position.x - P.x, dz = b.position.z - P.z; const d = Math.hypot(dx, dz), m = h * .80 / z; if (d > m) { dx *= m / d; dz *= m / d; } dot(P.x + dx, P.z + dz, s * .034, '#4f97ff'); } x.restore(); x.save(); x.translate(h, h * 1.25); x.fillStyle = '#fff'; const q = s * .045; x.beginPath(); x.moveTo(0, -q * 1.3); x.lineTo(q * .85, q); x.lineTo(0, q * .5); x.lineTo(-q * .85, q); x.fill(); x.restore();
}
function tach() { const c = $('tach'), x = c.getContext('2d'), s = c.width, h = s / 2, A = .75 * Math.PI, B = 1.5 * Math.PI; x.clearRect(0, 0, s, s); x.lineCap = 'butt'; x.lineWidth = s * .035; x.strokeStyle = 'rgba(255,255,255,.16)'; x.beginPath(); x.arc(h, h, h * .88, A, A + B * 7.6 / 9); x.stroke(); x.strokeStyle = '#ff3a2c'; x.beginPath(); x.arc(h, h, h * .88, A + B * 7.7 / 9, A + B); x.stroke(); const f = clamp(P.rpm / 9000, 0, 1); x.strokeStyle = P.rpm > 7500 ? '#ff5a45' : '#e9edf2'; x.beginPath(); x.arc(h, h, h * .88, A, A + B * f); x.stroke(); x.fillStyle = 'rgba(255,255,255,.72)'; x.font = `600 ${s * .062}px "Saira Semi Condensed",sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; for (let i = 0; i <= 9; i++) { const a = A + B * i / 9; x.fillText(i, h + Math.cos(a) * h * .72, h + Math.sin(a) * h * .72); } x.strokeStyle = '#4f97ff'; x.lineWidth = s * .014; x.beginPath(); x.arc(h, h, h * .97, A, A + B * clamp(P.boost, 0.001, 1)); x.stroke(); }
let ht = 0; function hud(dt) {
  if (sayT > 0 && (sayT -= dt) <= 0) $('say').classList.remove('on'); if (state !== 'drive' || (ht -= dt) > 0) return; ht = 1 / 30; $('speed').textContent = Math.round(spd()); $('gear').textContent = P.gear === 0 ? 'R' : P.speed < .4 && P.gear === 2 && P.thr < .05 ? 'N' : P.gear - 1; tach(); map(); $('cond').hidden = !opt.damage; $('condb').style.width = dmg.hp + '%'; $('condb').style.background = dmg.hp < 30 ? '#ff4a38' : dmg.hp < 60 ? '#ffb23e' : '#e9edf2'; $('condt').textContent = `Car ${Math.ceil(dmg.hp)}%`; $('drift').textContent = drift.v > 40 ? `Drift ${(drift.v | 0).toLocaleString()}` : '';
  let b = null, bd = 1e9; for (const q of beacons) if (q.visible) { const d = Math.hypot(q.position.x - P.x, q.position.z - P.z); if (d < bd) { bd = d; b = q; } } $('arrow').hidden = !b; if (b) { const a = Math.atan2(-(b.position.z - P.z), b.position.x - P.x) - P.yaw; $('needle').style.transform = `rotate(${-a}rad)`; $('dist').textContent = `${Math.round(bd)} m`; }
}

/* ---------- screens ---------- */
function menu() { fresh(); state = 'menu'; document.body.dataset.state = 'menu'; traffic.setRivals([]); beacons.forEach(b => b.visible = false); G = null; P.reset(-29, -6.2, .12); camSnap = true; best(); }
function best() { document.querySelectorAll('[data-best]').forEach(e => { const k = e.dataset.best, v = store.get(k, 0); e.textContent = v ? (k === 'dash' ? `Best: ${v} deliveries` : `Best: ${fmt(v)}`) : e.dataset.none; }); }
function pause(p) { if (p && state === 'drive') { state = 'pause'; keys.clear(); Object.assign(pad, { steer: 0, gas: 0, brake: 0, hand: 0 }); } else if (!p && state === 'pause') { state = 'drive'; canvas.focus(); } document.body.dataset.state = state; }
function end(a, b) { state = 'over'; document.body.dataset.state = 'over'; $('res').textContent = a; $('resd').textContent = b; keys.clear(); }
function set(k, v) { opt[k] = v; store.set(k, v); if (k === 'time') { const was = v === 'dusk' ? 'night' : 'dusk'; if (shown !== v) swap(() => lights(v), () => lights(was), () => { shown = opt.time; mood(); }); } if (k === 'rain') { const t = opt.time; opt.time = shown; mood(); opt.time = t; } if (k === 'manual') P.manual = v; if (k === 'radio') snd.setRadio(v); if (k === 'damage' && !v && dmg) fresh(); if (k === 'quality') { note('Reload the page to apply the new picture quality.'); } sync(); }
const note = t => document.querySelectorAll('.note').forEach(e => e.textContent = t);
function sync() { document.querySelectorAll('[data-opt]').forEach(b => { const [k, v] = b.dataset.opt.split(':'); b.setAttribute('aria-pressed', String(opt[k]) === v); }); document.body.classList.toggle('manual', opt.manual); }
function ui() {
  drawMap(); document.body.classList.toggle('touch', touch); sync(); addEventListener('touchstart', () => document.body.classList.add('touch'), { once: true, passive: true });
  document.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.opt) { const [k, v] = b.dataset.opt.split(':'); set(k, v === 'true' ? true : v === 'false' ? false : v); } const a = b.dataset.act; if (a === 'cruise' || a === 'dash') begin(a); if (a?.startsWith('race')) begin('race', +a[4]); if (a === 'resume') pause(false); if (a === 'pause') pause(true); if (a === 'menu') menu(); if (a === 'again') begin(mode, G?.k); if (a === 'cam') once.add('cam'); if (a === 'reset') { pause(false); fresh(); recover(); } });
  // touch: thumb slides to steer, pedals on the right
  const st = $('steer'), kn = $('knob'); let id = null, x0 = 0; const mv2 = e => { if (e.pointerId !== id) return; const w = st.clientWidth * .36, d = clamp((e.clientX - x0) / w, -1, 1); pad.steer = Math.sign(d) * Math.pow(Math.abs(d), 1.35); kn.style.transform = `translateX(${d * w}px)`; }; st.addEventListener('pointerdown', e => { id = e.pointerId; const b = st.getBoundingClientRect(); x0 = clamp(e.clientX, b.left + b.width * .35, b.left + b.width * .65); st.setPointerCapture(id); mv2(e); e.preventDefault(); }); st.addEventListener('pointermove', mv2); const up = e => { if (e.pointerId !== id) return; id = null; pad.steer = 0; kn.style.transform = ''; }; st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
  for (const [i, k] of [['gas', 'gas'], ['brake', 'brake'], ['hand', 'hand']]) { const b = $(i), on = v => e => { pad[k] = v; b.classList.toggle('on', !!v); e.preventDefault(); }; b.addEventListener('pointerdown', e => { b.setPointerCapture(e.pointerId); on(1)(e); }); b.addEventListener('pointerup', on(0)); b.addEventListener('pointercancel', on(0)); } for (const i of ['up', 'down']) $(i).addEventListener('pointerdown', () => once.add(i)); addEventListener('contextmenu', e => e.preventDefault());
  document.addEventListener('visibilitychange', () => { if (document.hidden) { pause(true); snd.c?.suspend?.(); } else snd.c?.resume?.(); }); $('mute').addEventListener('click', () => { snd.setOn(!snd.on); $('mute').textContent = snd.on ? 'Sound on' : 'Sound off'; });
  window.claude?.hot?.snapshot?.(() => ({ v: 1, on: state !== 'menu', x: P.x, y: P.y, z: P.z, yaw: P.yaw })); const back = d => { if (d?.on) { begin('cruise'); P.reset(d.x, d.z, d.yaw, d.y); pause(true); } }; if (window.claude?.hot?.ready) window.claude.hot.ready(back); else back(window.claude?.hot?.data);
}

/* ---------- frame ---------- */
let prev = 0;
let odd = 0;
function draw() {
  scene.fog.density = haze * (1 - .62 * smooth(14, 80, P.y)); // the view opens up as the road climbs
  renderer.info.reset(); for (const c of W.chunks) { const b = c.geometry.boundingSphere; c.visible = Math.hypot(b.center.x - camera.position.x, b.center.z - camera.position.z) < b.radius + 210; }
  // the shadow map and the car's reflections take turns, so that every frame costs about the same
  if (Q.shadow && (!(odd & 1) || camSnap)) { sun.target.position.set(P.x, P.y, P.z); sun.position.set(P.x - 150, P.y + 68, P.z + 110); renderer.shadowMap.needsUpdate = true; } if (Q.cube && (odd % Q.every) === (Q.every > 1 ? 1 : 0)) liveCube(); odd++; if (Q.refl) mirror(P.z > 505 ? -1.6 : P.y > 3 ? P.y : 0); composer.render();
}

/* ---------- keeping it smooth ---------- */
let tick = 1000 / 60, every = 1, turn = 0;
/** Behind the loading bar: time real frames, and give up the least visible things first until they fit. */
async function tune60() {
  const gl = renderer.getContext(), px = new Uint8Array(4), one = () => { step(1 / 60); draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }, time = () => { one(); const a = []; for (let i = 0; i < 6; i++) { const t = performance.now(); one(); a.push(performance.now() - t); if (a[i] > 120) break; } return a.reduce((x, y) => x + y) / a.length; };
  const gaps = []; let l = 0; await new Promise(r => { let n = 0; const f = t => { if (l) gaps.push(t - l); l = t; ++n < 16 ? requestAnimationFrame(f) : r(); }; requestAnimationFrame(f); setTimeout(r, 1500); }); gaps.sort((x, y) => x - y); if (gaps.length > 6) tick = clamp(gaps[gaps.length >> 1], 4, 34);
  const less = [() => { if (gtao) gtao.enabled = false; }, () => { scale = .85; size(); }, () => { Q.refl = Math.min(Q.refl, .33); Q.every = Math.max(Q.every, 4); size(); }, () => { scale = .72; size(); }, async () => { if (Q.shadow) { Q.shadow = 0; lights(opt.time); await compile(); draw(); } }, () => { scale = .6; Q.cube = 0; U.uCubeK.value = 0; size(); }, () => { scale = .5; Q.refl = 0; U.uReflOn.value = 0; size(); }];
  one(); one(); let ms = time(); const end = performance.now() + 5000; for (const f of less) { if (ms < 11.5 || performance.now() > end) break; await f(); await bar(.985); ms = time(); }
  // a fast screen shows every second frame when the game cannot fill them all: even pacing beats a higher, uneven rate
  every = 1; while (tick * every < 15 && ms > tick * every * .7) every++;
}
/** Safety net while driving. Only the drawing size changes, a few times at most, and it is undone if it does not help. */
const pace = { a: [], bad: 0, was: 0, old: 1, off: false };
function watch(ms) {
  if (pace.off || ms > 90) return; pace.a.push(ms); if (pace.a.length < 100) return; pace.a.sort((x, y) => x - y); const m = pace.a[50]; pace.a.length = 0;
  if (pace.was) { if (m > pace.was * .93) { scale = pace.old; size(); pace.off = true; } pace.was = 0; return; }
  if (m < Math.max(20.5, tick * every * 1.25)) { pace.bad = 0; return; } if (++pace.bad < 2) return; pace.bad = 0; if (scale <= .5) { pace.off = true; return; } pace.was = m; pace.old = scale; scale = Math.max(.5, scale * .82); size();
}
function loop(t) {
  if (window.__hold) return; requestAnimationFrame(loop); if (every > 1 && ++turn % every) return; let ms = Math.min(100, t - prev); prev = t; if (ms <= 0) return;
  const k = Math.max(1, Math.round(ms / tick)); if (Math.abs(ms - k * tick) < tick * .3) ms = k * tick; // browsers round frame times; the screen does not
  if (!document.hidden && state !== 'pause') watch(ms); step(ms / 1000); draw();
}
window.game = { get shot() { return shot; }, step, draw, begin, set, keys, get P() { return P; }, get W() { return W; }, get traffic() { return traffic; }, get people() { return people; }, get props() { return props; }, get camera() { return camera; }, get state() { return state; }, get G() { return G; }, get dmg() { return dmg; }, hit, get wreck() { return wreck; }, cam(n) { camMode = n; camSnap = true; }, info: () => ({ calls: renderer.info.render.calls, tris: renderer.info.render.triangles }), GEARS, renderer, orbit(v) { orbit = v; } };
init().catch(e => { console.error(e); $('load').textContent = 'The game could not start: ' + e.message; });
