import * as THREE from 'three';

export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const wrapPi = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
export function rng(seed) {
  let a = seed >>> 0;
  const f = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  f.range = (a, b) => a + (b - a) * f();
  f.pick = arr => arr[Math.floor(f() * arr.length)];
  f.int = n => Math.floor(f() * n);
  return f;
}
/** Piecewise-linear table lookup, table = [[x,y],...] ascending in x. */
export function table(t, x) {
  if (x <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) if (x <= t[i][0]) { const a = t[i - 1], b = t[i]; return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]); }
  return t[t.length - 1][1];
}

/** Some graphics cards turn a very bright or undefined pixel into "not a number", and the glow then smears that one pixel
 * into a large black block. Every shader passes its result through this. It looks at the bits, because compilers drop isnan(). */
export const CLEAN = `float clean1_(float v, float top) { uint b = floatBitsToUint(v); return (b & 0x7f800000u) == 0x7f800000u ? ((b & 0x807fffffu) == 0u ? top : 0.) : clamp(v, 0., top); }
      vec3 clean_(vec3 c, float top) { return vec3(clean1_(c.r, top), clean1_(c.g, top), clean1_(c.b, top)); }
`;

/** Uniforms shared by every material in the world. */
export const U = {
  uLM: { value: null }, uHill: { value: null }, uMap2: { value: null }, uLMSize: { value: 1200 }, uLMK: { value: 1 },
  uRefl: { value: null }, uReflM: { value: new THREE.Matrix4() }, uReflY: { value: 0 }, uReflOn: { value: 0 },
  uWet: { value: 1 }, uTime: { value: 0 }, uNoise: { value: null }, uRain: { value: 0 },
  uCube: { value: null }, uCubeK: { value: 0 }, uGlow: { value: 1 },
};

/* Which panel a point of the resting body belongs to:
 * 1 bonnet, 2 front bumper, 3 rear bumper, 4 boot lid, 5 left door, 6 right door. */
const PANELS = `int panelOf(vec3 p, vec3 n) {
  float z = abs(p.z);
  if (p.x > 1.80 && p.y < .598) return 2;
  if (p.x < -1.80 && p.y < .655) return 3;
  if (p.x > .845 && p.x < 2.13 && p.y > .66 && n.y > .45 && z < mix(.715, .615, clamp((p.x - .84) / 1.29, 0., 1.))) return 1;
  if (p.x < -1.70 && p.y > .658 && z < (n.y > .6 ? .64 : .50)) return 4;
  if (z > .5 && abs(n.z) > .5 && p.y > .232 && p.x > -.795 && p.x < (p.y > .95 ? .655 - (p.y - .95) * 1.72 : .665) && p.y < 1.262) return p.z < 0. ? 5 : 6;
  return 0;
}
bool lensAt(vec3 p) { return p.x > 1.80 && p.y > .614 && p.y < .698 - .02 * smoothstep(2.05, 1.86, p.x) && abs(p.z) > .462 + (p.y - .614) * .18; }`;

/**
 * Teach a standard material about the city: baked street light, glow per vertex,
 * wet-road reflections (ground) and live reflections (car).
 */
export function patch(mat, { ground = false, deck = false, glow = false, car = false, water = false, atlas = null, dent = false, fine = false, facade = 0, extra = '' } = {}) {
  const key = ['w', ground, deck, glow, car, water, !!atlas, dent, fine, facade, extra].join('|');
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, U, atlas || {}, mat.userData.uniforms || {});
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      varying vec3 vWP; varying vec3 vWN; varying vec3 vOP; varying vec3 vON;
      ${glow ? 'attribute float glow; varying float vGlow;' : ''} ${dent ? 'attribute vec3 rest, restN; attribute float dmg; varying float vDmg;' : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
      { vec4 wp_ = vec4(transformed, 1.0); vec3 wn_ = objectNormal; vOP = ${dent ? 'rest' : 'position'}; vON = ${dent ? 'restN' : 'normal'}; ${dent ? 'vDmg = dmg;' : ''}
      #ifdef USE_INSTANCING
        wp_ = instanceMatrix * wp_; wn_ = mat3(instanceMatrix) * wn_;
      #endif
        vWP = (modelMatrix * wp_).xyz; vWN = normalize(mat3(modelMatrix) * wn_); ${glow ? 'vGlow = glow;' : ''} }`);
    let f = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vWP; varying vec3 vWN; varying vec3 vOP; varying vec3 vON;
      ${glow ? 'varying float vGlow;' : ''} ${dent ? `varying float vDmg; uniform vec4 uCrack[3]; uniform float uMode, uGone[7];
      ${PANELS}` : ''}
      uniform sampler2D uLM, uHill, uMap2, uRefl, uNoise; uniform samplerCube uCube; uniform mat4 uReflM;
      uniform float uLMSize, uLMK, uReflY, uReflOn, uWet, uTime, uRain, uCubeK, uGlow;
      ${atlas ? `uniform sampler2D uAtlas, uAtlasM; uniform float uCockpit, uBrake; ${fine ? 'uniform sampler2D uAtlasN; uniform mat3 normalMatrix;' : ''} float mGlass = 0., mRough = .5, mMetal = 0., mGlow = 0.;
      vec2 atlasUV(vec3 p, vec3 n) {
        vec3 a = abs(n);
        if (a.x > a.y && a.x > a.z * .92 && abs(p.x) > 1.84) return n.x > 0. ? vec2((p.z + .95) / 4.8, (p.y) / 4.8) : vec2((p.z + .95 + 2.4) / 4.8, p.y / 4.8);
        if (a.y > a.z * .9 && !(p.y < .74 && a.x < .9 && abs(p.x) < 1.9)) return vec2((p.x + 2.45) / 4.8, (p.z + .95 + 2.9) / 4.8);
        return vec2((p.x + 2.45) / 4.8, (p.y + 1.45) / 4.8);
      }` : ''}
      ${CLEAN}
      vec3 streetLight(vec3 p, vec3 n) {
        vec2 q = p.xz + n.xz * 2.5; vec3 l = texture2D(uLM, vec2(q.x / uLMSize + .5, (q.y / uLMSize + .5) * .5)).rgb; l = l * l * 2.6; // the light map is twice as long as it is wide
        if (p.z > 494.) { p.y -= texture2D(uHill, vec2(p.x / 1080. + .5, (p.z - 480.) / 1240.)).r; l *= smoothstep(-9., -2.5, p.y); p.y = clamp(p.y, 0., 9.9); }
        float up = p.y > 10. ? 0. : exp(-max(p.y - 1.5, 0.) * .17);
        l *= up * (.55 + .45 * abs(n.y)) * mix(1., .55 + .45 * smoothstep(0., 2.2, p.y), 1. - abs(n.y));
        if (p.y > 10.) l = vec3(.42, .30, .17) * exp(-abs(p.y - 12.5) * .35) * .7;
        return l * uLMK;
      }`);
    if (atlas) f = f.replace('#include <map_fragment>', `
        vec2 auv = atlasUV(vOP, normalize(vON));
        vec4 at = texture2D(uAtlas, auv); vec4 am = texture2D(uAtlasM, auv);
        mRough = am.g; mMetal = am.r; mGlow = am.b; mGlass = smoothstep(.12, .0, am.g);
        if (vOP.x > 2.02 && abs(vOP.z) < .79 && normalize(vON).x < .78 && ((vOP.y > .235 && vOP.y < .415) || (abs(vOP.z) < .4 && vOP.y > .535 && vOP.y < .622))) { at.rgb = vec3(.004); mRough = .7; mMetal = 0.; mGlow = 0.; }
        ${fine ? `if (abs(vOP.z) > .5 && vOP.y < .76) { float ar_ = length(vec2(abs(vOP.x) - 1.3325, vOP.y - .325)); if (ar_ < .396) { at.rgb = vec3(.006); mRough = .8; mMetal = 0.; mGlow = 0.; } }` : ''}
        ${dent ? `float crk = 0.;
        if (mGlass > .5) for (int i = 0; i < 3; i++) { vec4 c4 = uCrack[i]; if (c4.w <= 0.) continue; vec3 q3 = vOP - c4.xyz; if (abs(vON.z) < .6 && abs(c4.x) > .4 && c4.x * vOP.x < 0.) continue; vec2 q2 = abs(vON.z) > .6 ? q3.xy : vec2(q3.z, length(q3.xy) * sign(q3.y)); if (abs(vON.z) > .6 && vOP.z * c4.z < 0.) continue; float r2 = length(q2); if (r2 > c4.w) continue; float an = atan(q2.y, q2.x) + (texture2D(uNoise, q2 * .9 + c4.z).r - .5) * .9; float sp = abs(fract(an * 2.4) - .5) * r2 * 2.6; float sg = floor(an * 2.4); float rg = abs(fract(r2 * 6.5 + fract(sin(sg * 12.9) * 43.7)) - .5) / 6.5; float ln = max(smoothstep(.0055, .0015, abs(sp - .0) ), smoothstep(.0045, .001, rg) * step(.35, fract(sin(sg * 7.1) * 91.7))); crk = max(crk, max(ln, smoothstep(.05, .0, r2)) * smoothstep(c4.w, c4.w * .55, r2)); }
        if (mGlass <= .5) { float g1 = texture2D(uNoise, (abs(vON.z) > .6 ? vOP.xy : vOP.zy) * vec2(.35, 2.6)).g, g2 = texture2D(uNoise, vOP.xz * 1.7 + vOP.y).b; float sc = smoothstep(.42, .62, vDmg * .75 + (g1 - .5) * .75); at.rgb = mix(at.rgb, mix(vec3(.05, .05, .055), vec3(.36, .37, .38), step(.5, g2)), sc * .85); mRough = mix(mRough, .6, sc); mGlow *= 1. - smoothstep(.35, .6, vDmg); at.rgb *= 1. - .35 * smoothstep(.3, 1., vDmg) * g2; }
        at.rgb = mix(at.rgb, vec3(.62, .68, .72), crk); mRough = mix(mRough, .5, crk);` : ''}
        ${dent ? `int pn_ = panelOf(vOP, normalize(vON)); bool lens_ = lensAt(vOP); bool pane_ = mGlass > .5; int md_ = int(uMode + .5);
        if (md_ < 2) { for (int i = 1; i < 7; i++) if (pn_ == i && uGone[i] > .5) discard; if (md_ == 0 && (pane_ || lens_)) discard; if (md_ == 1 && !(pane_ || lens_)) discard; } else if (pn_ != md_ - 1) discard;
        if (md_ == 1) { float tint = lens_ ? .10 : (abs(vON.z) > .6 ? .58 : vOP.x > 0. ? .40 : .64); if (vOP.x < 0. && abs(vON.z) < .6) tint += .16 * smoothstep(.10, .02, abs(fract(vOP.x * 26.) - .5)); if (uCockpit > .5) tint *= .12; diffuseColor.a = mix(tint, .85, crk); at.rgb = mix(vec3(.004, .006, .008), vec3(.55, .60, .64), crk); mRough = mix(.03, .5, crk); mMetal = 0.; mGlow = 0.; if (lens_) at.rgb = vec3(.01); }
        else if (!gl_FrontFacing) { at.rgb = vec3(.012, .012, .013); mRough = .9; mMetal = 0.; mGlow = 0.; }` : ''}
        diffuseColor.rgb *= at.rgb;
        if (uCockpit > .5 && ${dent ? 'false' : 'true'}) { if (mGlass > .5 && vOP.y > .93 ) discard; if (!gl_FrontFacing) { diffuseColor.rgb = vec3(.006); mRough = .95; mMetal = 0.; mGlow = 0.; } }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = mMetal;');
    f = f.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      ${atlas ? `{ float red = step(.35, at.r - at.b) * step(vOP.x, -1.); totalEmissiveRadiance += at.rgb * mGlow * mix(5., 1.6 + 4.5 * uBrake, red) * uGlow; }` : ''}
      ${glow ? 'totalEmissiveRadiance += diffuseColor.rgb * vGlow * uGlow;' : ''}
      ${deck ? 'totalEmissiveRadiance += diffuseColor.rgb * vec3(1.5,1.02,.55) * uLMK * (.12 + .88 * pow(.5 + .5 * cos(vUv2_.y * 6.28318 / 30.), 2.));'
        : `{ vec3 sl_ = streetLight(vWP, normalize(vWN)); ${atlas || car ? 'sl_ = mix(sl_, vec3(dot(sl_, vec3(.33))), .72) * .8;' : ''} ${car ? 'sl_ *= mix(.22, .95, smoothstep(-.35, .95, normalize(vWN).y)) * mix(1., .72, metalnessFactor);' : ''} totalEmissiveRadiance += diffuseColor.rgb * sl_; }`}`);
    if (facade) f = facadeShader(f, facade);
    if (ground && !deck) f = f.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      { vec3 m2 = texture2D(uMap2, vWP.xz / uLMSize + .5).rgb; float big = texture2D(uNoise, vWP.xz * .009).a, mid = texture2D(uNoise, vWP.xz * .11).r; diffuseColor.rgb *= m2.r * mix(.72, 1.22, big) * mix(.86, 1.12, mid) * (1. - .34 * m2.b); roughnessFactor *= mix(1., .72, m2.g); }`);
    if (fine) f = f.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { vec3 on_ = normalize(vON), aa_ = abs(on_); vec2 sl_ = texture2D(uAtlasN, auv).rg - .502; vec3 U_ = vec3(1., 0., 0.), W_ = vec3(0., 1., 0.); if (aa_.x > aa_.y && aa_.x > aa_.z * .92 && abs(vOP.x) > 1.84) U_ = vec3(0., 0., 1.); else if (aa_.y > aa_.z * .9 && !(vOP.y < .74 && aa_.x < .9 && abs(vOP.x) < 1.9)) W_ = vec3(0., 0., 1.);
        float near_ = smoothstep(6., 2., length(vWP - cameraPosition)); vec2 fl_ = (texture2D(uNoise, vOP.xy * 21. + vOP.z * 13.).rg - .5) * .030 * mMetal * near_; vec3 dl_ = (U_ * sl_.x + W_ * sl_.y) * 1.7 * (1. - .6 * smoothstep(25., 60., length(vWP - cameraPosition)));
        normal = normalize(normal + normalMatrix * (dl_ + vec3(fl_, fl_.x))); }`);
    if (deck) { // length along the deck travels in the vertex colour-free uv
      s.vertexShader = s.vertexShader.replace('varying vec3 vWP;', 'varying vec3 vWP; varying vec2 vUv2_;').replace('vOP = position;', 'vOP = position; vUv2_ = uv;');
      f = f.replace('varying vec3 vWP;', 'varying vec3 vWP; varying vec2 vUv2_;');
    }
    if (ground || water) f = f.replace('#include <opaque_fragment>', `
      {
        vec3 V_ = normalize(cameraPosition - vWP);
        float n1 = texture2D(uNoise, vWP.xz * .021).r, n2 = texture2D(uNoise, vWP.xz * .093 + .37).g, n3 = texture2D(uNoise, vWP.xz * .7).b;
        float pud = ${water ? '1.' : 'smoothstep(.50, .62, n1 * .7 + n2 * .3)'};
        vec3 N_ = vec3((n3 - .5) * mix(.05, .012, pud), 1., (n2 - .5) * mix(.05, .012, pud));
        ${water ? 'N_.xz = (texture2D(uNoise, vWP.xz * .02 + uTime * .012).rg + texture2D(uNoise, vWP.xz * .05 - uTime * .017).gb - 1.) * .22;' : `
        if (uRain > .01) { vec2 c = vWP.xz * 2.2; vec2 id = floor(c); vec2 fr = fract(c) - .5; float h = fract(sin(dot(id, vec2(12.98, 78.2))) * 43758.5); float t = fract(uTime * 1.3 + h); float d = length(fr) - t * .45; N_.xz += normalize(fr + 1e-4) * smoothstep(.06, .0, abs(d)) * (1. - t) * .10 * uRain * pud; }`}
        float cosT = clamp(dot(V_, normalize(N_)), 0., 1.);
        float fr_ = pow(1. - cosT, 4.);
        float k = ${water ? 'mix(.10, .9, fr_)' : 'mix(mix(.035, .42, fr_), mix(.13, .92, fr_), pud) * uWet'};
        float planar = uReflOn * step(abs(vWP.y - uReflY), .6 ${water ? '+ 40.' : ''});
        outgoingLight *= mix(1., ${water ? '.3' : 'mix(.80, .42, pud)'}, uWet);
        if (planar > .5) {
          vec4 rp = uReflM * vec4(vWP, 1.); vec2 ruv = rp.xy / rp.w + N_.xz * ${water ? '.8' : '1.0'} * min(1., 14. / rp.w);
          float dist = length(cameraPosition - vWP);
          float st = mix(.085, .018, pud) * (1. - exp(-dist * .05)) + .004;
          float lod = mix(2.6, .5, pud);
          vec3 r = vec3(0.); float wsum = 0.;
          for (int i = -4; i <= 4; i++) { float fi = float(i); float w = exp(-fi * fi * .11); r += clean_(textureLod(uRefl, ruv + vec2(0., fi * st * .30), lod).rgb, 6.) * w; wsum += w; }
          outgoingLight += r / wsum * k;
        } else outgoingLight += vec3(.030, .034, .052) * k * 1.5;
      }
      #include <opaque_fragment>`);
    if (car) f = f.replace('#include <opaque_fragment>', `
      { vec3 V_ = normalize(cameraPosition - vWP); vec3 N_ = inverseTransformDirection(normal, viewMatrix);
        vec3 R_ = reflect(-V_, N_); float ct = clamp(dot(V_, N_), 0., 1.); float F_ = .055 + .62 * pow(1. - ct, 4.);
        vec3 sharp = clean_(textureLod(uCube, R_, .6).rgb, 5.); vec3 soft = clean_(textureLod(uCube, R_, 1. + roughnessFactor * 7.).rgb, 1.);
        outgoingLight += (sharp * F_ * step(roughnessFactor, .5) + soft * diffuseColor.rgb * metalnessFactor * 1.7) * uCubeK ${dent ? '* (uMode > .5 && uMode < 1.5 && uCockpit > .5 ? .12 : gl_FrontFacing ? 1. : 0.)' : ''}; }
      #include <opaque_fragment>`);
    f = f.replace('vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;', 'vec3 outgoingLight = clean_(totalDiffuse, 100.) + clean_(totalSpecular, 100.) + clean_(totalEmissiveRadiance, 100.);');
    f = f.replace('#include <tonemapping_fragment>', 'gl_FragColor.rgb = clean_(gl_FragColor.rgb, 200.);\n#include <tonemapping_fragment>');
    s.fragmentShader = f + extra;
  };
  return mat;
}

/* Rooms behind the windows: each pane looks into a box whose walls are found by
 * tracing the view ray, so interiors shift properly as you drive past. */
const facadeShader = (f, kind) => f.replace('#include <common>', `#include <common>
  uniform sampler2D uRelief; uniform float uRough;
  float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  vec3 room(vec2 f, vec3 d, vec3 size, out vec2 back, out float hitBack) { // d.z runs into the building
    vec3 r = d / size; vec3 t = vec3((r.x > 0. ? 1. - f.x : -f.x) / (abs(r.x) < 1e-4 ? (r.x > 0. ? 1e-4 : -1e-4) : r.x), (r.y > 0. ? 1. - f.y : -f.y) / (abs(r.y) < 1e-4 ? (r.y > 0. ? 1e-4 : -1e-4) : r.y), 1. / max(r.z, 1e-4));
    float m = min(t.x, min(t.y, t.z)); vec3 h = vec3(f, 0.) + r * m; back = h.xy; hitBack = step(t.z, m + 1e-5); float side = step(t.x, m + 1e-5); return vec3(h.z, side, step(0., r.y)); }`)
  .replace('#include <normal_fragment_maps>', kind === 1 ? `
    vec3 wN_ = normalize(vWN), wT_ = normalize(cross(vec3(0., 1., 0.), wN_)); vec3 rl_ = texture2D(uRelief, vMapUv).rgb; float glass_ = rl_.b;
    { vec2 s_ = (rl_.rg - .502) * 1.9; vec2 cell = floor(vMapUv * 8.); vec2 wob = (vec2(h21(cell), h21(cell + 7.)) - .5) * .035 * glass_; vec3 n_ = normalize(wN_ + wT_ * (s_.x + wob.x) + vec3(0., 1., 0.) * (s_.y + wob.y)); normal = normalize((viewMatrix * vec4(n_, 0.)).xyz); roughnessFactor = mix(uRough, .05, glass_); metalnessFactor = mix(metalnessFactor, .0, glass_); }` : `
    vec3 wN_ = normalize(vWN), wT_ = normalize(cross(vec3(0., 1., 0.), wN_)); roughnessFactor = .12;`)
  .replace('#include <emissivemap_fragment>', kind === 1 ? `
    { vec3 e_ = texture2D(emissiveMap, vEmissiveMapUv).rgb; vec3 V_ = normalize(vWP - cameraPosition); vec3 d_ = vec3(dot(V_, wT_), V_.y, -dot(V_, wN_)); vec2 uv8 = vMapUv * 8., cell = floor(uv8), f_ = fract(uv8); vec2 bk; float hb; float id = h21(cell + floor(vColor.rg * 97.)); vec3 q = room(f_, d_, vec3(3.1, 3.4, 3.2 + id * 2.5), bk, hb);
      float far = clamp(max(fwidth(uv8.x), fwidth(uv8.y)) * 5. - .25, 0., 1.); vec3 wall = mix(vec3(.95, .9, .82), mix(vec3(.72, .8, .9), vec3(.95, .72, .55), step(.5, fract(id * 7.))), step(.6, id));
      float fall = 1. - q.x * .45; vec3 c = wall * (.34 + .28 * bk.y) * fall;                                   // side walls
      if (hb > .5) { float k = floor(bk.x * 7. + id * 9.); float ht = .16 + .42 * h21(vec2(k, id * 31.)); c = wall * (.42 + .30 * bk.y); c *= mix(1., .22 + .3 * h21(vec2(k, 3.)), step(bk.y, ht)); c *= mix(1., .55, step(.42, bk.y) * step(bk.y, .74) * step(.62, bk.x) * step(bk.x, .86)); }
      else if (q.y < .5) { if (q.z > .5) { float lp = step(abs(bk.x - .5), .30) * step(abs(q.x - .45), .10); c = vec3(.62) * fall + lp * 2.6; } else c = wall * vec3(.42, .34, .28) * .55 * fall; }
      c = mix(c, vec3(.52), far); totalEmissiveRadiance *= e_ * c * 1.75 * glass_; }` : `
    { vec2 a4 = vMapUv * 4., cell = floor(a4), f_ = fract(a4); vec3 V_ = normalize(vWP - cameraPosition); vec3 d_ = vec3(dot(V_, wT_), V_.y, -dot(V_, wN_)); vec2 gx = dFdx(vMapUv), gy = dFdy(vMapUv); float band = step(.765, f_.y);
      if (band > .5) totalEmissiveRadiance *= textureGrad(emissiveMap, vMapUv, gx, gy).rgb; else {
        vec2 g_ = vec2(f_.x, f_.y / .765), bk; float hb; vec3 q = room(g_, d_, vec3(6.2, 3.3, 3.4), bk, hb); vec2 bu = (cell + clamp(vec2(bk.x, bk.y * .765), vec2(.03, .03), vec2(.97, .73))) / 4.; vec3 avg = textureLod(emissiveMap, (cell + vec2(.5, .42)) / 4., 6.5).rgb; vec3 c;
        if (hb > .5) c = textureGrad(emissiveMap, bu, gx, gy).rgb * 1.05; else if (q.y > .5) { vec2 su = (cell + vec2(.04 + q.x * .42, clamp(bk.y * .765, .03, .73))) / 4.; c = textureLod(emissiveMap, su, 2.).rgb * .75; } else if (q.z > .5) c = avg * .7 + vec3(1.5, 1.4, 1.25) * step(abs(fract(bk.x * 3.) - .5), .16) * step(abs(fract(q.x * 2.) - .5), .13); else c = avg * .42 * (1.1 - q.x * .4);
        float mul = 0.; for (int i = 0; i < 6; i++) { float x_ = i == 0 ? .012 : i == 1 ? .25 : i == 2 ? .42 : i == 3 ? .58 : i == 4 ? .75 : .988; mul = max(mul, step(abs(f_.x - x_), .007)); } mul = max(mul, step(g_.y, .05)); mul = max(mul, step(abs(g_.y - .80), .008)); mul = max(mul, step(.985, g_.y));
        float dirt = .86 + .14 * texture2D(uNoise, vWP.xy * .4 + vWP.z * .3).r; c *= dirt * (1. - mul); diffuseColor.rgb = mix(vec3(.02), vec3(.11, .115, .12), mul); if (mul > .5) roughnessFactor = .5; totalEmissiveRadiance *= c; } }`);

/** Collects coloured, optionally glowing boxes and shapes into one mesh. */
export class Builder {
  constructor() { this.p = []; this.n = []; this.c = []; this.g = []; this.i = []; this.col = new THREE.Color(); }
  box(cx, cy, cz, sx, sy, sz, color, glow = 0, yaw = 0, faces = 63) {
    const c = this.col.set(color), cs = Math.cos(yaw), sn = Math.sin(yaw), F = Builder.F;
    for (let f = 0; f < 6; f++) {
      if (!(faces >> f & 1)) continue;
      const b = this.p.length / 3, [nx, ny, nz, q] = F[f];
      for (const [x, y, z] of q) {
        const lx = x * sx / 2, lz = z * sz / 2;
        this.p.push(cx + lx * cs + lz * sn, cy + y * sy / 2, cz - lx * sn + lz * cs);
        this.n.push(nx * cs + nz * sn, ny, -nx * sn + nz * cs); this.c.push(c.r, c.g, c.b); this.g.push(glow);
      }
      this.i.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    return this;
  }
  /** A square beam between two points. */
  beam(a, b, t, color, glow = 0) {
    const m = new THREE.Matrix4(), d = new THREE.Vector3().subVectors(b, a), l = d.length();
    const q = new THREE.Quaternion().setFromUnitVectors(Builder.UP, d.normalize());
    m.compose(new THREE.Vector3().addVectors(a, b).multiplyScalar(.5), q, new THREE.Vector3(t, l, t));
    return this.geo(Builder.UNIT, color, glow, m);
  }
  geo(g, color, glow = 0, m = null) {
    const c = this.col.set(color), b = this.p.length / 3, P = g.attributes.position, N = g.attributes.normal, v = new THREE.Vector3();
    const nm = m && new THREE.Matrix3().getNormalMatrix(m);
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i); if (m) v.applyMatrix4(m); this.p.push(v.x, v.y, v.z);
      v.fromBufferAttribute(N, i); if (m) v.applyMatrix3(nm).normalize(); this.n.push(v.x, v.y, v.z);
      this.c.push(c.r, c.g, c.b); this.g.push(glow);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.i.push(b + g.index.getX(i)); else for (let i = 0; i < P.count; i++) this.i.push(b + i);
    return this;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setAttribute('glow', new THREE.Float32BufferAttribute(this.g, 1));
    g.setIndex(this.i); return g;
  }
}
Builder.F = [
  [1, 0, 0, [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]]], [-1, 0, 0, [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]]],
  [0, 1, 0, [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]]], [0, -1, 0, [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]]],
  [0, 0, 1, [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]], [0, 0, -1, [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]]]];
Builder.UP = new THREE.Vector3(0, 1, 0);
Builder.UNIT = new THREE.BoxGeometry(1, 1, 1);
export const xf = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));

/** Oriented-box overlap (2D). Boxes: {x,z,yaw,hl,hw}. Returns push-out for a, or null. */
export function obb(a, b) {
  const ac = Math.cos(a.yaw), as = Math.sin(a.yaw), bc = Math.cos(b.yaw), bs = Math.sin(b.yaw);
  const dx = b.x - a.x, dz = b.z - a.z; let best = 1e9, nx = 0, nz = 0;
  for (const [x, z] of [[ac, -as], [as, ac], [bc, -bs], [bs, bc]]) {
    const ra = a.hl * Math.abs(x * ac - z * as) + a.hw * Math.abs(x * as + z * ac);
    const rb = b.hl * Math.abs(x * bc - z * bs) + b.hw * Math.abs(x * bs + z * bc);
    const d = dx * x + dz * z, o = ra + rb - Math.abs(d);
    if (o <= 0) return null;
    if (o < best) { best = o; const s = d > 0 ? -1 : 1; nx = x * s; nz = z * s; }
  }
  // contact point: whichever box has a corner deepest inside the other
  let px = 0, pz = 0, m = 1e9, m2 = 1e9, qx = 0, qz = 0;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = a.x + sx * a.hl * ac + sz * a.hw * as, z = a.z - sx * a.hl * as + sz * a.hw * ac, d = x * nx + z * nz;
    if (d < m - .02) { m = d; px = x; pz = z; } else if (d < m + .02) { px = (px + x) / 2; pz = (pz + z) / 2; }
    const X = b.x + sx * b.hl * bc + sz * b.hw * bs, Z = b.z - sx * b.hl * bs + sz * b.hw * bc, D = -(X * nx + Z * nz);
    if (D < m2 - .02) { m2 = D; qx = X; qz = Z; } else if (D < m2 + .02) { qx = (qx + X) / 2; qz = (qz + Z) / 2; }
  }
  const inside = (x, z, o) => { const c = Math.cos(o.yaw), s = Math.sin(o.yaw), ex = x - o.x, ez = z - o.z; return Math.abs(ex * c - ez * s) <= o.hl + .05 && Math.abs(ex * s + ez * c) <= o.hw + .05; };
  if (!inside(px, pz, b) && inside(qx, qz, a)) { px = qx; pz = qz; }
  return { d: best, nx, nz, px, pz };
}
