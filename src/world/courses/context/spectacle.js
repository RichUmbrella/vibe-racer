// The Context Window, sky life and lap-change spectacle (visual only: nothing collides, nothing touches the road).
// - Parallel agents: three colossal hologram mascots far out in the void, each racing its own tiny floating track;
//   they glance at the race now and then, swap for other agents each lap (scan-wipe) and stare at you on lap 3.
// - Token leviathans: two whale-sized creatures of chained token chips swimming through the nebula; on lap 2 one
//   coils round the rules tower.
// - Diff aurora: three vast curtains of green "+" and red "-" hunks rippling with stage intensity (flares on crumbles).
// - Thought clouds: two big "Thinking..." clouds drifting overhead, raining lightbulbs, { }, ? and </> that burst.
// - The context window itself: a colossal window frame round the whole course whose edges close in over the race;
//   its scrollbar thumb shrinks as the conversation grows, and on lap 3 the frame glitches and scrolls.
// - Lap 2: the lap-1 road lifts off as a glowing ribbon, folds into a page of text ("Summary of lap 1") and flies
//   into the transcript wall while a golden scan writes the sky full of summary lines.
// - Lap 3: "Compacting...": warp streaks pour into a pinhole ahead, the nebula swirls and a progress ring fills round
//   the horizon. Far objects of this module dissolve into dithered pixels on lap 3 ("forgotten").
// 9 draw calls (+2 during a lap change), no per-frame allocation, every texture mipmapped.
import * as THREE from 'three';
import { bus } from '../../../bus.js';
import { CHARACTERS } from '../../../data.js';
import { mascotGeometry } from '../../mascotBake.js';
import { glyphAtlas } from './textures.js';
import { ideasAtlas, thinkingLabel, frameTitle, summaryHeaders, compactBand } from './spectacle_textures.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;
const wrapPi = (a) => a - TAU * Math.floor((a + Math.PI) / TAU);

const HEAD = /* glsl */`
  uniform float uTime, uBlend, uInt, uForget;
  float h11(float n) { return fract(sin(n * 127.1) * 43758.5453); }
  float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
  }
  vec3 pal(vec3 a, vec3 b, vec3 c) { return mix(mix(a, b, clamp(uBlend, 0.0, 1.0)), c, clamp(uBlend - 1.0, 0.0, 1.0)); }
  float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
  float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
  // lap 3 context fog: far fragments lose their colour and dissolve into chunky dithered pixels
  float forgetAmt(vec3 wp) { return uForget * 0.8 * smoothstep(450.0, 1500.0, distance(wp, cameraPosition)); }
  vec3 forgetCol(vec3 c, float f) { float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); return mix(c, vec3(l) * vec3(0.7, 0.78, 1.0), f); }
  bool forgetCut(float f) { vec2 px = floor(gl_FragCoord.xy / 4.0); return bayer4(px) + 0.12 * h21(px + floor(uTime * 5.0)) < f; }`;
const BILLBOARD = /* glsl */`
  vec3 camR() { return vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]); }
  vec3 camU() { return vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]); }`;
const OUT = /* glsl */`
  #include <tonemapping_fragment>
  #include <colorspace_fragment>`;

const SETS = [[0, 3, 6], [1, 5, 8], [2, 4, 9]]; // CHARACTERS per lap (indices wrap)
const AGENT_H = 280, SEG = 56, LEV = 2, IDEAS = 36;

export function createSpectacle(scene, renderer, ctx) {
  const objs = [], disposables = [];
  const own = (x) => (disposables.push(x), x);
  const add = (o, name) => { o.name = name; o.frustumCulled = false; scene.add(o); objs.push(o); return o; };
  const rand = (() => { let s = 90210; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();

  const bounds = ctx.bounds;
  const centre = new THREE.Vector3().addVectors(bounds.min, bounds.max).multiplyScalar(0.5);
  const size = new THREE.Vector3().subVectors(bounds.max, bounds.min);
  const reach = Math.max(size.x, size.z) * 0.5;
  const tower = ctx.tower ?? {};
  const towerC = (tower.center ?? tower.position ?? centre).clone();
  const towerTop = towerC.y + (tower.height ?? 80), towerR = tower.radius ?? 30;
  const firstSeg = Object.values(ctx.segments ?? {})[0];
  const s0 = firstSeg?.samples?.[0];
  const startPos = s0 ? (s0.pos ?? s0) : centre;
  // the transcript wall built by world.js (read through the scene only)
  const wallMesh = scene.children.find((o) => o.material?.uniforms?.uPage0);
  const wallR = wallMesh?.geometry?.parameters?.radius ?? Math.min(reach + 700, 2600);
  const wallArc = wallMesh?.geometry?.parameters?.thetaLength ?? 4.4;
  const wallRot = wallMesh ? wallMesh.rotation.y : (Math.atan2(centre.x - startPos.x, centre.z - startPos.z) || 0);
  const wallPos = wallMesh ? wallMesh.position.clone() : centre.clone();

  const U = { uTime: { value: 0 }, uBlend: { value: 0 }, uInt: { value: 0 }, uForget: { value: 0 } };
  const quad = own(new THREE.PlaneGeometry(1, 1));
  function billboardGeo(count) {
    const g = own(new THREE.InstancedBufferGeometry());
    g.index = quad.index; g.setAttribute('position', quad.attributes.position); g.setAttribute('uv', quad.attributes.uv);
    g.instanceCount = count;
    return g;
  }
  const mat = (o) => own(new THREE.ShaderMaterial({ transparent: true, depthWrite: false, fog: false, ...o }));

  // ---------------- parallel agents: hologram mascots, each with its own tiny floating race track ----------------
  const geoCache = new Map();
  const charAt = (i) => CHARACTERS[((i % CHARACTERS.length) + CHARACTERS.length) % CHARACTERS.length];
  function mascotGeo(i) {
    const ch = charAt(i);
    if (!geoCache.has(ch.id)) geoCache.set(ch.id, mascotGeometry(ch));
    return geoCache.get(ch.id);
  }
  const pending = [...SETS[1], ...SETS[2]]; // built one per frame after load, so lap changes never hitch
  const agents = [];
  const RING_COLS = [0x5fe8ff, 0xffd04a, 0xff5ad8];
  const rings = add(new THREE.InstancedMesh(own(new THREE.RingGeometry(0.72, 1, 96, 1)), mat({
    uniforms: { ...U }, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      varying vec2 vP; varying vec3 vW, vC; varying float vI;
      void main() {
        vP = position.xy; vC = instanceColor; vI = float(gl_InstanceID);
        vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`${HEAD}
      varying vec2 vP; varying vec3 vW, vC; varying float vI;
      void main() {
        float r = length(vP), a = atan(vP.y, vP.x);
        float edge = smoothstep(0.03, 0.0, abs(r - 0.73)) + smoothstep(0.03, 0.0, abs(r - 0.985));
        float dash = step(0.5, fract(a * 6.0 / 3.14159 - uTime * 1.5)) * smoothstep(0.02, 0.0, abs(r - 0.86));
        float karts = 0.0;
        for (int k = 0; k < 3; k++) {
          float ka = mod(uTime * (0.9 + 0.23 * float(k) + 0.1 * vI) + float(k) * 2.1 + vI, 6.2831853);
          float da = abs(mod(a - ka + 3.14159, 6.2831853) - 3.14159);
          karts += exp(-da * da * 260.0) * smoothstep(0.1, 0.0, abs(r - 0.8 - 0.06 * float(k)));
        }
        vec3 c = vC * (0.12 + edge * 1.4 + dash * 0.8) + vec3(1.6) * karts * 2.0;
        float f = forgetAmt(vW); if (forgetCut(f)) discard;
        gl_FragColor = vec4(forgetCol(c, f), 1.0);
        ${OUT}
      }`,
  }), 3), 'spectacle-agent-tracks');
  for (let i = 0; i < 3; i++) rings.setColorAt(i, new THREE.Color(RING_COLS[i]).multiplyScalar(1.4));

  const agentMat = () => mat({
    uniforms: { ...U, uWipe: { value: 0 }, uH: { value: 1 } }, vertexColors: true, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      uniform float uH; varying vec3 vN, vV, vCol, vW; varying float vY;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
        vec4 mv = viewMatrix * w;
        vN = normalize(normalMatrix * normal); vV = -mv.xyz; vCol = color; vY = position.y / uH;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`${HEAD}
      uniform float uWipe; varying vec3 vN, vV, vCol, vW; varying float vY;
      void main() {
        float k2 = clamp(uBlend - 1.0, 0.0, 1.0);
        float cut = 1.05 - uWipe * 1.12;
        if (vY > cut) discard; // scan-wipe from the head down while agents swap
        if (k2 > 0.0 && h21(vec2(floor(vY * 46.0), floor(uTime * 9.0))) < 0.13 * k2) discard; // lap 3: slices drop out
        float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
        vec3 tint = pal(vec3(0.35, 0.95, 1.7), vec3(1.7, 0.95, 0.35), vec3(1.8, 0.2, 1.05));
        float scan = 0.72 + 0.28 * sin(vW.y * 0.55 - uTime * 3.0);
        vec3 c = (vCol * (0.3 + 0.35 * fres) + tint * (fres * 1.9 + 0.06)) * scan;
        c += tint * 3.0 * smoothstep(0.05, 0.0, cut - vY) * step(0.001, uWipe);
        float f = forgetAmt(vW); if (forgetCut(f)) discard;
        gl_FragColor = vec4(forgetCol(c, f), 0.42 + 0.45 * fres);
        ${OUT}
      }`,
  });
  const AG_R = reach + 520;
  for (let i = 0; i < 3; i++) {
    const theta = wallRot + Math.PI + (i - 1) * 2.05; // spread round the void, the middle one behind the start
    const base = new THREE.Vector3(centre.x + Math.sin(theta) * AG_R, centre.y + 20 + i * 30, centre.z + Math.cos(theta) * AG_R);
    const m = add(new THREE.Mesh(mascotGeo(SETS[0][i]), agentMat()), `spectacle-agent-${i}`);
    const a = { mesh: m, base, theta, yawWork: theta + Math.PI + (i % 2 ? 0.95 : -0.95), glance: 0, nextGlance: 6 + i * 5, glanceEnd: 0,
      shown: SETS[0][i], want: SETS[0][i], wipe: 0, phase: 0, delay: 0 };
    fitAgent(a);
    agents.push(a);
  }
  function fitAgent(a) {
    const g = a.mesh.geometry, hgt = Math.max(0.3, g.boundingBox?.max.y ?? 1);
    a.mesh.scale.setScalar(AGENT_H / hgt);
    a.mesh.material.uniforms.uH.value = hgt;
  }

  // ---------------- token leviathans ----------------
  const levGeo = billboardGeo(SEG * LEV);
  const levP = new THREE.InstancedBufferAttribute(new Float32Array(SEG * LEV * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const levG = new THREE.InstancedBufferAttribute(new Float32Array(SEG * LEV * 4), 4);
  const levSize = new Float32Array(SEG * LEV);
  for (let k = 0; k < LEV; k++) for (let i = 0; i < SEG; i++) {
    const j = k * SEG + i, t = i / (SEG - 1);
    const fin = 1 + 0.35 * Math.exp(-(((t - 0.2) / 0.05) ** 2)) + 0.22 * Math.exp(-(((t - 0.55) / 0.05) ** 2));
    levSize[j] = (k ? 40 : 52) * (i === 0 ? 1.3 : (1 - 0.72 * Math.pow(t, 0.9)) * fin);
    levG.setXYZW(j, Math.floor(rand() * 16), t, k, rand());
  }
  levGeo.setAttribute('aP', levP); levGeo.setAttribute('aG', levG);
  const glyphs = own(glyphAtlas());
  add(new THREE.Mesh(levGeo, mat({
    uniforms: { ...U, uGlyphs: { value: glyphs } }, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`${BILLBOARD}
      attribute vec4 aP, aG; varying vec2 vUv; varying vec4 vG; varying vec3 vW;
      void main() {
        vUv = uv; vG = aG;
        vec3 w = aP.xyz + (camR() * position.x + camU() * position.y) * aP.w; vW = w;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */`${HEAD}
      uniform sampler2D uGlyphs; varying vec2 vUv; varying vec4 vG; varying vec3 vW;
      float rbox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
      void main() {
        vec2 p = vUv - 0.5; float t = vG.y, k2 = clamp(uBlend - 1.0, 0.0, 1.0);
        if (k2 > 0.0 && h21(vec2(vG.w * 97.0, floor(uTime * 6.0))) < 0.18 * k2) discard; // lap 3: tokens blink out
        float d = rbox(p, vec2(0.34, 0.28), 0.12);
        float body = step(d, 0.0), halo = exp(-max(d, 0.0) * 13.0) * (1.0 - body);
        vec3 cA = pal(vec3(0.3, 1.0, 1.7), vec3(1.7, 1.05, 0.3), vec3(1.9, 0.2, 1.2));
        vec3 cB = pal(vec3(0.85, 0.35, 1.8), vec3(1.6, 0.35, 0.55), vec3(1.5, 0.1, 0.25));
        vec3 col = mix(cA, cB, fract(t * 0.9 + vG.z * 0.45));
        vec3 c = col * (0.22 * body + 0.8 * halo) + col * smoothstep(0.035, 0.0, abs(d)) * 1.8;
        if (t < 0.001) { // head: two bright eyes
          float e = min(length(p - vec2(-0.12, 0.05)), length(p - vec2(0.12, 0.05)));
          c += vec3(2.4) * smoothstep(0.075, 0.05, e) * body;
        } else {
          float gi = vG.x; vec2 cell = vec2(mod(gi, 4.0), 3.0 - floor(gi / 4.0));
          float g = texture2D(uGlyphs, (cell + clamp(vUv * 1.3 - 0.15, 0.0, 1.0)) / 4.0).a;
          c += vec3(1.3) * g * body;
        }
        float a = clamp(body * 0.9 + halo * 0.7, 0.0, 1.0) * (1.0 - t * 0.45);
        float f = forgetAmt(vW); if (forgetCut(f)) discard;
        gl_FragColor = vec4(forgetCol(c, f), a);
        ${OUT}
      }`,
  })), 'spectacle-leviathans');
  const levS = [0.4, 3.3];
  let coil = 0;
  const _a = new THREE.Vector3(), _b = new THREE.Vector3();
  const levBaseY = bounds.max.y + 90;
  function freePath(k, s, i, time, wild, out) {
    const A = reach + (k ? 360 : 200), B = k ? 160 : 120, ph = k * 2.1;
    const wig = (k ? 14 : 10) * (1 + 1.5 * wild) * Math.sin(i * 0.35 - time * 2.2), r = 1 + wig / A;
    out.set(centre.x + (A * Math.cos(s) + B * Math.cos(2 * s + ph)) * r,
      levBaseY + k * 120 + 70 * Math.sin(3 * s + ph) + 0.5 * wig,
      centre.z + (A * Math.sin(s) - B * Math.sin(2 * s + ph)) * r);
  }
  function coilPath(i, time, out) {
    const ang = time * 0.5 - i * 0.3, r = towerR + 80 + 6 * Math.sin(i * 0.5 - time * 2);
    out.set(towerC.x + Math.cos(ang) * r, towerTop + 22 + (SEG - i) * 2.4 + 6 * Math.sin(time + i * 0.2), towerC.z + Math.sin(ang) * r);
  }

  // ---------------- diff aurora: three curtains of green + / red - hunks ----------------
  const AUR_C = 120, auroraGeo = own(new THREE.BufferGeometry());
  {
    const aA = [], idx = [];
    for (let rb = 0; rb < 3; rb++) {
      const o = aA.length / 3;
      for (let c = 0; c <= AUR_C; c++) aA.push(c / AUR_C, 0, rb, c / AUR_C, 1, rb);
      for (let c = 0; c < AUR_C; c++) { const v = o + c * 2; idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3); }
    }
    auroraGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(aA.length), 3));
    auroraGeo.setAttribute('aA', new THREE.Float32BufferAttribute(aA, 3));
    auroraGeo.setIndex(idx);
  }
  const auroraU = { ...U, uC: { value: centre.clone() }, uR: { value: Math.max(1250, reach + 900) }, uY: { value: bounds.max.y + 300 },
    uH: { value: 420 }, uRot: { value: wallRot + Math.PI }, uKick: { value: 0 } };
  add(new THREE.Mesh(auroraGeo, mat({
    uniforms: auroraU, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      uniform float uTime, uR, uY, uH, uRot; uniform vec3 uC; attribute vec3 aA; varying vec3 vA, vW;
      void main() {
        vA = aA; float u = aA.x, v = aA.y, rb = aA.z;
        float ang = uRot + rb * 2.1 - 2.4 + u * 2.6 + 0.05 * sin(u * 7.0 + uTime * 0.2 + rb);
        float r = uR + rb * 110.0 + 90.0 * sin(u * 5.0 + uTime * 0.13 + rb * 2.0) + 40.0 * v * sin(u * 11.0 - uTime * 0.4);
        float h = uH * (0.75 + 0.25 * sin(u * 9.0 + uTime * 0.25 + rb));
        vec3 w = uC + vec3(sin(ang) * r, uY + rb * 60.0 + v * h + 50.0 * sin(u * 4.0 + rb + uTime * 0.1), cos(ang) * r);
        vW = w;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */`${HEAD}
      uniform float uKick; varying vec3 vA, vW;
      void main() {
        float u = vA.x, v = vA.y, rb = vA.z;
        float k1 = clamp(uBlend, 0.0, 1.0), k2 = clamp(uBlend - 1.0, 0.0, 1.0);
        float hunk = floor(u * 22.0 + 2.0 * vnoise(vec2(u * 3.0, rb + uTime * 0.03)));
        float isAdd = step(h11(hunk * 3.7 + rb * 11.0), mix(mix(0.72, 0.5, k1), 0.2, k2));
        vec3 col = mix(vec3(1.8, 0.16, 0.3), vec3(0.15, 1.7, 0.55), isAdd);
        if (h11(hunk * 9.1 + rb) < 0.2 * (1.0 - k2)) col = vec3(0.45, 0.7, 1.5); // unchanged context lines
        float ray = 0.45 + 0.55 * vnoise(vec2(u * 150.0 + rb * 17.0, uTime * (0.35 + 0.8 * k2)));
        float fall = pow(1.0 - v, 1.6) * smoothstep(0.0, 0.05, v);
        float rip = 0.7 + 0.3 * sin(u * 50.0 - uTime * (1.5 + 3.0 * uInt) + rb) + uKick;
        // a row of + / - glyphs along the bright lower lip
        vec2 q = vec2(fract(u * 160.0) - 0.5, (v - 0.085) / 0.07);
        float hb = step(abs(q.y), 0.09) * step(abs(q.x), 0.3), vb = step(abs(q.x), 0.09) * step(abs(q.y), 0.3) * isAdd;
        float glyph = max(hb, vb);
        float ends = smoothstep(0.0, 0.08, u) * smoothstep(1.0, 0.92, u);
        float bright = mix(0.65, 1.0, uInt);
        vec3 c = (col * ray * fall * rip * 0.6 + col * glyph * 1.9 + col * exp(-v * 40.0) * 1.1) * ends * bright;
        float f = forgetAmt(vW); if (forgetCut(f)) discard;
        gl_FragColor = vec4(forgetCol(c, f), 1.0);
        ${OUT}
      }`,
  })), 'spectacle-aurora');

  // ---------------- thought clouds raining ideas ----------------
  const cloudGeo = billboardGeo(2);
  const cloudP = new THREE.InstancedBufferAttribute(new Float32Array(8), 4).setUsage(THREE.DynamicDrawUsage);
  cloudGeo.setAttribute('aC', cloudP);
  const think = own(thinkingLabel());
  add(new THREE.Mesh(cloudGeo, mat({
    uniforms: { ...U, uLabel: { value: think } },
    vertexShader: /* glsl */`${BILLBOARD}
      attribute vec4 aC; varying vec2 vUv; varying vec3 vW; varying float vI;
      void main() {
        vUv = uv; vI = float(gl_InstanceID);
        vec3 w = aC.xyz + (camR() * position.x * 1.6 + camU() * position.y) * aC.w; vW = w;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */`${HEAD}
      uniform sampler2D uLabel; varying vec2 vUv; varying vec3 vW; varying float vI;
      float puff(vec2 p, vec3 c, float k) { return length(p - c.xy) - c.z - 0.012 * sin(uTime * 1.3 + k + vI * 3.0); }
      void main() {
        vec2 p = (vUv - 0.5) * vec2(1.6, 1.0);
        float d = puff(p, vec3(-0.36, 0.04, 0.2), 0.0);
        d = min(d, puff(p, vec3(-0.12, 0.17, 0.25), 1.0)); d = min(d, puff(p, vec3(0.18, 0.16, 0.24), 2.0));
        d = min(d, puff(p, vec3(0.42, 0.02, 0.19), 3.0)); d = min(d, puff(p, vec3(0.06, -0.06, 0.25), 4.0));
        d = min(d, puff(p, vec3(-0.22, -0.1, 0.19), 5.0)); d = min(d, puff(p, vec3(0.3, -0.12, 0.17), 6.0));
        d = min(d, puff(p, vec3(-0.5, -0.35, 0.055), 7.0)); d = min(d, puff(p, vec3(-0.63, -0.45, 0.032), 8.0));
        float aa = fwidth(d) * 1.2;
        float inside = smoothstep(aa, -aa, d);
        vec3 tint = pal(vec3(0.55, 0.85, 1.6), vec3(1.6, 0.85, 0.45), vec3(1.7, 0.25, 0.9));
        vec3 c = mix(vec3(0.9, 0.9, 1.0), tint * 0.6, 0.18) + 0.12 * p.y;
        c = mix(c, tint * 1.5, smoothstep(0.035, 0.0, abs(d))); // glowing toy outline
        vec2 luv = vec2((p.x + 0.44) / 0.62, (p.y + 0.06) / 0.2);
        float lab = (luv.x > 0.0 && luv.x < 1.0 && luv.y > 0.0 && luv.y < 1.0) ? texture2D(uLabel, luv).a : 0.0;
        float k = fract(uTime * 0.9 + vI * 0.37), dots = 0.0;
        for (int i = 0; i < 3; i++) dots += step(float(i) * 0.25, k) * smoothstep(0.026, 0.018, length(p - vec2(0.24 + float(i) * 0.075, 0.01)));
        c = mix(c, vec3(0.14, 0.1, 0.32), clamp(lab + dots, 0.0, 1.0));
        float halo = exp(-max(d, 0.0) * 18.0) * (1.0 - inside) * 0.35;
        float f = forgetAmt(vW); if (forgetCut(f)) discard;
        gl_FragColor = vec4(forgetCol(mix(tint, c, inside), f), inside * 0.94 + halo);
        ${OUT}
      }`,
  })), 'spectacle-clouds');

  const ideasGeo = billboardGeo(IDEAS * 2);
  const ideaA = new THREE.InstancedBufferAttribute(new Float32Array(IDEAS * 2 * 4), 4);
  for (let j = 0; j < IDEAS * 2; j++) ideaA.setXYZW(j, rand(), j % 2, Math.floor(rand() * 4), rand() * 2 - 1);
  ideasGeo.setAttribute('aI', ideaA);
  const cloudU = { value: [new THREE.Vector4(), new THREE.Vector4()] };
  const ideasU = { ...U, uCl: cloudU, uActive: { value: 0.4 }, uIdeas: { value: own(ideasAtlas()) } };
  add(new THREE.Mesh(ideasGeo, mat({
    uniforms: ideasU, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`${BILLBOARD}
      uniform float uTime, uBlend, uActive; uniform vec4 uCl[2];
      attribute vec4 aI; varying vec2 vUv; varying float vBurst, vKind; varying vec3 vW;
      float hh(float n) { return fract(sin(n * 127.1) * 43758.5453); }
      void main() {
        vUv = uv;
        vec4 cl = aI.y < 0.5 ? uCl[0] : uCl[1];
        float ph = fract(uTime / 3.4 * (0.8 + 0.4 * hh(aI.x * 91.0)) + aI.x);
        vBurst = smoothstep(0.8, 1.0, ph);
        vKind = (hh(aI.x * 7.0) < clamp(uBlend - 1.0, 0.0, 1.0) * 0.6) ? 2.0 : aI.z; // lap 3: mostly question marks
        vec3 o = vec3(aI.w * cl.w * 0.55 + sin(ph * 6.0 + aI.x * 20.0) * cl.w * 0.03, -cl.w * 0.25 - ph * cl.w * 0.4, (hh(aI.x * 13.0) - 0.5) * cl.w * 0.3);
        float sz = cl.w * (0.09 + 0.14 * vBurst) * step(aI.x, uActive) * smoothstep(0.0, 0.06, ph);
        vec3 w = cl.xyz + o + (camR() * position.x + camU() * position.y) * sz; vW = w;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */`${HEAD}
      uniform sampler2D uIdeas; varying vec2 vUv; varying float vBurst, vKind; varying vec3 vW;
      void main() {
        vec2 p = vUv - 0.5; float r = length(p);
        vec2 iuv = 0.5 + p * (1.0 + vBurst * 1.6);
        float inside = step(0.0, iuv.x) * step(iuv.x, 1.0) * step(0.0, iuv.y) * step(iuv.y, 1.0);
        float icon = texture2D(uIdeas, vec2((vKind + clamp(iuv.x, 0.0, 1.0)) / 4.0, clamp(iuv.y, 0.0, 1.0))).a * inside * (1.0 - vBurst);
        float sp = 0.0;
        for (int k = 0; k < 6; k++) { float a = float(k) * 1.0472 + vKind; vec2 d = p - vec2(cos(a), sin(a)) * vBurst * 0.38; sp += exp(-dot(d, d) * 900.0); }
        sp *= vBurst * (1.0 - vBurst) * 4.0;
        vec3 col = vKind < 0.5 ? vec3(1.9, 1.55, 0.5) : vKind < 1.5 ? vec3(0.4, 1.4, 1.9) : vKind < 2.5 ? vec3(1.9, 0.45, 1.5) : vec3(0.5, 1.8, 0.7);
        col = pal(col, col * vec3(1.1, 0.9, 0.7), mix(col, vec3(1.9, 0.25, 0.4), 0.5));
        vec3 c = col * (icon * 1.3 + exp(-r * 9.0) * 0.35 * (1.0 - vBurst)) + vec3(1.8) * sp;
        float f = forgetAmt(vW); if (forgetCut(f)) discard;
        gl_FragColor = vec4(forgetCol(c, f), 1.0);
        ${OUT}
      }`,
  })), 'spectacle-ideas');
  const cloudY = bounds.max.y + 175, cloudR = reach * 0.75, CLOUD_S = 250;

  // ---------------- the context window frame round the whole course ----------------
  const frameGeo = own(new THREE.BufferGeometry());
  {
    const P = [], UV = [], B = [], I = [];
    const TB = 0.085, BB = 0.035, VB = 0.028, SB = 0.05;
    const bar = (side, x0, x1, y0, y1, id) => {
      const c = Math.cos(side * Math.PI / 2), s = Math.sin(side * Math.PI / 2), n = P.length / 3;
      // u runs right to left in x so text reads correctly from inside the box
      for (const [x, y, u, v] of [[x0, y0, 1, 0], [x1, y0, 0, 0], [x1, y1, 0, 1], [x0, y1, 1, 1]]) { P.push(x * c + s, y, -x * s + c); UV.push(u, v); B.push(id, side); }
      I.push(n, n + 1, n + 2, n, n + 2, n + 3);
    };
    for (let s = 0; s < 4; s++) {
      bar(s, -1, 1, 1 - TB, 1, 0); bar(s, -1, 1, 0, BB, 1);
      bar(s, 1 - VB, 1, BB, 1 - TB, 2); bar(s, -1, -1 + SB, BB, 1 - TB, 3); // scrollbar on the viewer's right
    }
    frameGeo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    frameGeo.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
    frameGeo.setAttribute('aB', new THREE.Float32BufferAttribute(B, 2));
    frameGeo.setIndex(I);
  }
  const titleTex = own(frameTitle());
  titleTex.wrapS = THREE.RepeatWrapping;
  const frame = add(new THREE.Mesh(frameGeo, mat({
    uniforms: { ...U, uTitle: { value: titleTex } }, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      uniform float uTime, uBlend; attribute vec2 aB; varying vec2 vUv, vB; varying vec3 vW;
      float hh(float n) { return fract(sin(n * 127.1) * 43758.5453); }
      void main() {
        vUv = uv; vB = aB;
        vec3 p = position;
        float k2 = clamp(uBlend - 1.0, 0.0, 1.0), tick = floor(uTime * 9.0);
        // lap 3: bars jump sideways and the whole frame scrolls a notch now and then
        p.y += k2 * 0.07 * (1.0 - smoothstep(0.0, 0.3, fract(uTime * 0.4))) * step(0.4, hh(floor(uTime * 0.4)));
        vec4 w = modelMatrix * vec4(p, 1.0);
        w.xz += k2 * step(0.8, hh(tick + aB.x * 13.0 + aB.y * 31.0)) * (hh(tick * 1.7 + aB.y) - 0.5) * 70.0;
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`${HEAD}
      uniform sampler2D uTitle; varying vec2 vUv, vB; varying vec3 vW;
      void main() {
        float bar = vB.x, k2 = clamp(uBlend - 1.0, 0.0, 1.0);
        vec3 col = pal(vec3(0.3, 0.85, 1.7), vec3(1.7, 0.85, 0.3), vec3(1.9, 0.15, 0.95));
        vec2 e = min(vUv, 1.0 - vUv);
        float edge = bar < 1.5 ? e.y : e.x;
        vec3 c = col * 0.09 + vec3(0.02, 0.025, 0.07) + col * smoothstep(0.16, 0.0, edge) * 1.5;
        if (bar < 0.5) { // title bar: dots, title, budget (lap 3: marquee scroll)
          float t = texture2D(uTitle, vec2(vUv.x * 2.0 + k2 * uTime * 0.12, vUv.y)).a;
          c += mix(vec3(1.0), col, 0.35) * t * 1.3;
        } else if (bar < 1.5) { // status bar: context usage
          c += col * step(vUv.x, uInt) * step(0.35, vUv.y) * step(vUv.y, 0.65) * step(0.3, fract(vUv.x * 140.0)) * 1.3;
        } else if (bar > 2.5) { // scrollbar: the thumb shrinks and slides down as the conversation grows
          float th = mix(0.42, 0.07, uInt), y0 = (1.0 - th) * (1.0 - uInt) + k2 * (h11(floor(uTime * 5.0)) - 0.5) * 0.3;
          c += col * 2.2 * step(y0, vUv.y) * step(vUv.y, y0 + th) * step(0.25, vUv.x) * step(vUv.x, 0.75);
        }
        // lap 3: chromatic tear bands
        float band = step(0.86, h21(vec2(floor(vW.y / 9.0), floor(uTime * 12.0)))) * k2;
        c = mix(c, vec3(c.b, c.r, c.g) * 1.6, band);
        float f = forgetAmt(vW); if (forgetCut(f)) discard;
        gl_FragColor = vec4(forgetCol(c, f), 0.85);
        ${OUT}
      }`,
  })), 'spectacle-frame');
  const FR0 = reach + 600, FR1 = reach + 330;
  const FY0 = [bounds.min.y - 180, bounds.max.y + 330], FY1 = [bounds.min.y - 120, bounds.max.y + 230];

  // ---------------- lap change: sky sweep (lap 2) and compaction warp (lap 3) ----------------
  const fxU = { ...U, uMode: { value: 1 }, uT: { value: 0 }, uDur: { value: 4 }, uBand: { value: own(compactBand()) } };
  const sky = add(new THREE.Mesh(own(new THREE.SphereGeometry(1, 48, 24)), mat({
    uniforms: fxU, side: THREE.BackSide, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() { vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: /* glsl */`${HEAD}
      uniform float uMode, uT, uDur; uniform sampler2D uBand; varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 fwd = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        vec2 fh = normalize(fwd.xz + vec2(1e-5, 0.0));
        float env = smoothstep(0.0, 0.5, uT) * (1.0 - smoothstep(uDur - 0.7, uDur, uT));
        float phi = atan(d.x, d.z), rel = mod(phi - atan(fh.x, fh.y) + 3.14159265, 6.2831853) - 3.14159265;
        vec3 c = vec3(0.0);
        if (uMode < 1.5) {
          // a golden scan sweeps from behind, over the zenith, to the horizon ahead, writing the sky full of summary lines
          float th = atan(dot(d.xz, fh), d.y);
          float sw = mix(-1.9, 1.9, smoothstep(0.2, 3.0, uT));
          float band = exp(-pow((th - sw) * 5.0, 2.0)), written = smoothstep(0.05, -0.2, th - sw);
          float row = floor(d.y * 70.0), rf = fract(d.y * 70.0), x = phi * 40.0 + h11(row) * 50.0;
          float on = step(0.62, h21(vec2(floor(x), row))) * step(0.15, fract(x)) * step(0.3, rf) * step(rf, 0.7) * step(0.3, h11(row * 1.7));
          vec3 gold = vec3(1.7, 1.15, 0.45);
          c = (gold * band * 0.55 + gold * on * written * 0.3 * (1.0 - band)) * smoothstep(0.02, 0.2, d.y);
        } else {
          // compacting: warp streaks pour into a pinhole ahead while the nebula swirls round it
          vec3 P = normalize(vec3(fh.x, 0.3, fh.y));
          vec3 e1 = normalize(cross(P, vec3(0.0, 1.0, 0.0))), e2 = cross(e1, P);
          float ang = acos(clamp(dot(d, P), -1.0, 1.0)), az = atan(dot(d, e2), dot(d, e1));
          float a2 = az + uT * 0.9 / (ang + 0.25);
          float lf = a2 * 11.140846, lh = h11(floor(lf) + 3.0);
          float lw = smoothstep(0.12, 0.0, abs(fract(lf) - 0.5) - 0.02) * step(0.3, lh);
          float streak = smoothstep(0.7, 1.0, fract(ang * (1.5 + lh) + uT * (1.2 + lh * 1.5) + lh * 7.0));
          vec3 mag = vec3(1.8, 0.2, 1.1), red = vec3(1.9, 0.15, 0.2), wht = vec3(1.6, 1.4, 1.8);
          c += mix(mag, wht, lh) * streak * lw * 1.4 * smoothstep(0.02, 0.2, ang);
          float arm = 0.5 + 0.5 * sin(a2 * 3.0 + log(ang + 0.05) * 6.0 - uT * 3.0);
          c += mix(mag, red, arm) * pow(arm, 3.0) * 0.4 * exp(-ang * 1.3);
          c += wht * (exp(-ang * 25.0) * 2.5 + exp(-ang * 6.0) * 0.4) * smoothstep(0.0, 2.5, uT);
          // progress ring round the horizon: fills from behind, the two ends meet straight ahead
          float p = smoothstep(0.4, 3.1, uT), back = abs(rel) / 3.14159265;
          float filled = step(1.0 - p, back);
          float ring = exp(-pow((d.y - 0.03) * 140.0, 2.0));
          c += mix(vec3(0.25, 0.06, 0.35), mix(mag, wht, 0.4) * 2.2, filled) * ring * (0.75 + 0.25 * step(0.5, fract(phi * 30.0)));
          c += wht * 3.0 * ring * exp(-pow((back - (1.0 - p)) * 40.0, 2.0)) * step(p, 0.999);
          float tv = (d.y - 0.05) / 0.06;
          if (tv > 0.0 && tv < 1.0) c += mix(mag, wht, 0.5) * texture2D(uBand, vec2(-phi / 6.2831853 * 6.0 + uT * 0.05, tv)).a * (0.45 + 0.75 * filled);
          c += wht * 0.22 * exp(-pow((uT - 3.2) * 6.0, 2.0)); // done: one soft white flash
        }
        gl_FragColor = vec4(c * env, 1.0);
        ${OUT}
      }`,
  })), 'spectacle-sky');
  sky.renderOrder = 1001; sky.visible = false;

  // the old road as a ribbon that folds into a page of text and flies into the transcript wall
  const M = 240, pageGeo = own(new THREE.BufferGeometry());
  const roadArr = new Float32Array((8 + 2 * (M + 1)) * 3), kArr = new Float32Array((8 + 2 * (M + 1)) * 3);
  {
    const corners = (o, x0, x1, y0, y1, kind) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].forEach(([x, y], i) => {
      roadArr.set([x, y, 0], (o + i) * 3); kArr.set([0, 0, kind], (o + i) * 3);
    });
    corners(0, -0.5, 0.5, -0.5, 0.5, 1); corners(4, -0.45, 0.45, 0.3, 0.46, 2);
    for (let i = 0; i <= M; i++) for (let sd = 0; sd < 2; sd++) kArr.set([i / M, sd ? 1 : -1, 0], (8 + i * 2 + sd) * 3);
    const idx = [0, 1, 2, 0, 2, 3];
    for (let i = 0; i < M; i++) { const v = 8 + i * 2; idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3); }
    idx.push(4, 5, 6, 4, 6, 7);
    pageGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(roadArr.length), 3));
    pageGeo.setAttribute('aRoad', new THREE.BufferAttribute(roadArr, 3).setUsage(THREE.DynamicDrawUsage));
    pageGeo.setAttribute('aK', new THREE.BufferAttribute(kArr, 3));
    pageGeo.setIndex(idx);
  }
  const pageU = { ...U, uT: { value: 0 }, uPageC: { value: new THREE.Vector3(0, 125, -300) }, uPageS: { value: 115 }, uRow: { value: 0 },
    uHead: { value: own(summaryHeaders()) } };
  const page = add(new THREE.Mesh(pageGeo, mat({
    uniforms: pageU, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      uniform float uT, uTime, uPageS; uniform vec3 uPageC; attribute vec3 aRoad, aK;
      varying vec3 vK; varying float vM, vA; varying vec2 vPg;
      void main() {
        float u = aK.x, side = aK.y, kind = aK.z;
        vec2 pg = aRoad.xy;
        if (kind < 0.5) {
          float r = min(floor(u * 12.0), 11.0), f = u * 12.0 - r, x = mod(r, 2.0) < 0.5 ? f : 1.0 - f;
          pg = vec2((x - 0.5) * 0.86, 0.2 - r / 12.0 * 0.62 + side * 0.012);
        }
        vec3 pv = uPageC + vec3(pg.x * 1.4, pg.y, 0.0) * uPageS;
        float L = smoothstep(0.0, 1.0, (uT - u * 0.35) / 0.7);
        vec3 world = aRoad + vec3(0.0, L * 36.0 + sin(u * 40.0 + uTime * 3.0) * 2.0 * L, 0.0);
        vec4 vw = viewMatrix * vec4(world, 1.0);
        float m = kind < 0.5 ? smoothstep(0.0, 1.0, (uT - 1.0 - u * 0.55) / 0.85) : smoothstep(1.4, 2.0, uT);
        vec3 v = kind < 0.5 ? mix(vw.xyz, pv, m) : pv;
        gl_Position = projectionMatrix * vec4(v, 1.0);
        gl_Position.z = mix(gl_Position.z, -gl_Position.w * 0.999, m); // the page draws over the world
        float near = kind < 0.5 ? smoothstep(25.0, 70.0, -vw.z) : 1.0; // never cover the road next to the camera
        vA = mix(near * L, 1.0, m) * (1.0 - smoothstep(3.7, 4.2, uT));
        vK = aK; vM = m; vPg = pg;
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uHead; uniform float uRow; varying vec3 vK; varying float vM, vA; varying vec2 vPg;
      float hh(float n) { return fract(sin(n * 127.1) * 43758.5453); }
      void main() {
        vec3 c; float a;
        if (vK.z < 0.5) {
          float s = abs(vK.y);
          float dash = step(0.3, fract(vK.x * 420.0)) * step(0.25, hh(floor(vK.x * 60.0)));
          c = mix(vec3(0.5, 1.3, 1.8) * (1.2 + 1.5 * (1.0 - s)), vec3(0.16, 0.18, 0.42), vM);
          a = vA * mix(0.9 * (1.0 - s * 0.6), dash, vM);
        } else if (vK.z < 1.5) {
          float e = min(0.5 - abs(vPg.x), 0.5 - abs(vPg.y));
          c = vec3(1.0, 0.97, 0.9) + vec3(0.4, 1.0, 1.6) * smoothstep(0.02, 0.0, e) * 2.0;
          a = vA * vM * 0.95;
        } else {
          vec2 huv = vec2((vPg.x + 0.45) / 0.9, (vPg.y - 0.3) / 0.16);
          c = vec3(0.35, 0.12, 0.6);
          a = texture2D(uHead, vec2(huv.x, (3.0 - uRow + huv.y) / 4.0)).a * vA * vM;
        }
        gl_FragColor = vec4(c, a);
        ${OUT}
      }`,
  })), 'spectacle-page');
  page.visible = false; page.renderOrder = 1002;
  const _pc = new THREE.Vector3(), _w = new THREE.Vector3(), _d = new THREE.Vector3();
  page.onBeforeRender = (r, s, cam) => {
    const fly = smooth(2.4, 3.9, fx.t);
    _pc.set(0, 125, -300);
    if (fly > 0) {
      cam.getWorldDirection(_d);
      const rel = THREE.MathUtils.clamp(wrapPi(Math.atan2(_d.x, _d.z) - wallRot), -wallArc * 0.42, wallArc * 0.42), al = wallRot + rel;
      _w.set(wallPos.x + Math.sin(al) * (wallR - 8), wallPos.y + 40, wallPos.z + Math.cos(al) * (wallR - 8)).applyMatrix4(cam.matrixWorldInverse);
      if (_w.z > -120) _w.set(0, 700, -1300); // wall behind the camera: the page sails up and away instead
      _pc.lerp(_w, fly);
    }
    pageU.uPageC.value.copy(_pc);
  };

  function samplesOf(v) {
    const r = ctx.geo?.routes?.[v] ?? ctx.geo?.routes?.[0];
    return r?.samples ?? firstSeg?.samples ?? null;
  }
  function fillRibbon(v) {
    const S = samplesOf(v);
    if (!S?.length) return;
    for (let i = 0; i <= M; i++) {
      const s = S[Math.min(S.length - 1, Math.floor((i / M) * (S.length - 1)))], p = s.pos ?? s, rt = s.right;
      for (let sd = 0; sd < 2; sd++) {
        const k = sd ? 7 : -7, o = (8 + i * 2 + sd) * 3;
        roadArr[o] = p.x + (rt ? rt.x * k : k); roadArr[o + 1] = p.y + 0.6; roadArr[o + 2] = p.z + (rt ? rt.z * k : 0);
      }
    }
    pageGeo.attributes.aRoad.needsUpdate = true;
  }

  const fx = { mode: 0, t: -1, dur: 4 };
  const fired = new Set();
  let totalLaps = 3, lastVariant = 0, lastIdx = 0, kick = 0;
  function trigger(lap, fromVariant) {
    const idx = lap - 1;
    if (idx < 1 || fired.has(idx)) return;
    fired.add(idx);
    fx.t = 0;
    if (lap >= 3 && lap >= totalLaps) { fx.mode = 2; fx.dur = 4; page.visible = false; }
    else {
      fx.mode = 1; fx.dur = 4.2; page.visible = true;
      pageU.uRow.value = Math.min(3, idx - 1);
      fillRibbon(fromVariant ?? ctx.graph?.routeForLap?.(idx) ?? 0);
    }
    fxU.uMode.value = fx.mode; fxU.uDur.value = fx.dur; sky.visible = true;
  }
  function stopFx() { fx.t = -1; fx.mode = 0; sky.visible = page.visible = false; }
  const offs = [
    bus.on('route-reset', () => { fired.clear(); lastVariant = 0; stopFx(); }),
    bus.on('route-change', (e) => {
      if (!e?.kart?.isPlayer) return;
      const from = lastVariant; lastVariant = e.variant ?? 0;
      trigger(e.kart.lap ?? 0, from);
    }),
    bus.on('stage-change', (e) => { if (e && typeof e.index === 'number') trigger(e.index + 1, null); }),
    bus.on('context-fx', (e) => { kick = Math.min(1.2, kick + (e?.kind === 'compact' ? 1 : 0.5)); }),
  ];

  // ---------------- per frame ----------------
  let frames = 0;
  function update(dt, time, focusPos, stage) {
    frames++;
    const b = THREE.MathUtils.clamp(stage?.blend ?? 0, 0, 2), k2 = clamp01(b - 1), inten = clamp01(stage?.intensity ?? 0);
    const idx = stage?.index ?? 0;
    totalLaps = stage?.totalLaps ?? totalLaps;
    if (idx > lastIdx) trigger(idx + 1, null); // also covers window.__forceStage, which emits no events
    else if (idx < lastIdx) { fired.clear(); stopFx(); }
    lastIdx = idx;
    U.uTime.value = time; U.uBlend.value = b; U.uInt.value = inten; U.uForget.value = k2;
    kick = Math.max(0, kick - dt * 0.8);
    const fxOn = fx.t >= 0;
    auroraU.uKick.value = kick + (fxOn ? 0.5 * Math.sin(Math.PI * clamp01(fx.t / fx.dur)) : 0);

    if (pending.length && frames > 20) mascotGeo(pending.shift());

    // agents: swap per lap with a scan-wipe, work on their track, glance at the race (stare on lap 3)
    const set = SETS[Math.min(2, idx)];
    for (let i = 0; i < 3; i++) {
      const a = agents[i], m = a.mesh;
      if (set[i] !== a.want) { a.want = set[i]; a.delay = i * 0.35; }
      if (a.want !== a.shown || a.wipe > 0) {
        if (a.delay > 0) a.delay -= dt;
        else if (a.want !== a.shown) {
          a.wipe = Math.min(1, a.wipe + dt / 0.9);
          if (a.wipe >= 1) { m.geometry = mascotGeo(a.want); a.shown = a.want; fitAgent(a); }
        } else a.wipe = Math.max(0, a.wipe - dt / 1.2);
      }
      m.material.uniforms.uWipe.value = a.wipe;
      if (time >= a.nextGlance) { a.glanceEnd = time + 3; a.nextGlance = time + 11 + ((i * 7.3 + time) % 9); }
      const target = k2 > 0.5 || time < a.glanceEnd ? 1 : 0.7; // mostly face the race so they read from any angle
      a.glance += (target - a.glance) * Math.min(1, dt * 1.8);
      const look = focusPos ? Math.atan2(focusPos.x - a.base.x, focusPos.z - a.base.z) : a.yawWork;
      const yaw = a.yawWork + wrapPi(look - a.yawWork) * a.glance;
      const bob = Math.sin(time * 0.4 + i * 2) * 8;
      m.position.set(a.base.x, a.base.y + bob, a.base.z);
      m.rotation.set(0.14 * (1 - a.glance), yaw, 0, 'YXZ');
      // its tiny race track floats in front of it, tilted toward us
      _a.set(Math.sin(a.yawWork), 0, Math.cos(a.yawWork)).multiplyScalar(AGENT_H * 0.42);
      _b.set(a.base.x + _a.x, a.base.y + bob * 0.6 + AGENT_H * 0.38, a.base.z + _a.z);
      _q.setFromEuler(_e.set(-1.15, a.yawWork, 0, 'YXZ'));
      _m4.compose(_b, _q, _s.setScalar(AGENT_H * 0.3));
      rings.setMatrixAt(i, _m4);
    }
    rings.instanceMatrix.needsUpdate = true;

    // leviathans: swim; on lap 2 the first one coils round the tower (head first)
    const wild = k2;
    coil += ((idx === 1 ? 1 : 0) - coil) * Math.min(1, dt * 0.35);
    const arr = levP.array;
    for (let k = 0; k < LEV; k++) {
      const A = reach + (k ? 360 : 200);
      levS[k] += dt * (k ? 0.022 : 0.03) * (1 + 0.9 * wild) * (k ? -1 : 1);
      const ds = (k ? -14 : 14) / A;
      for (let i = 0; i < SEG; i++) {
        const j = k * SEG + i;
        freePath(k, levS[k] - i * ds, i, time, wild, _a);
        if (k === 0 && coil > 0.001) {
          coilPath(i, time, _b);
          const w = clamp01(coil * 1.6 - (i / SEG) * 0.6);
          _a.lerp(_b, w * w * (3 - 2 * w));
        }
        arr[j * 4] = _a.x; arr[j * 4 + 1] = _a.y; arr[j * 4 + 2] = _a.z; arr[j * 4 + 3] = levSize[j];
      }
    }
    levP.needsUpdate = true;

    // clouds drift overhead
    for (let c = 0; c < 2; c++) {
      const ang = time * 0.025 + c * Math.PI + 0.6;
      const x = centre.x + Math.sin(ang) * cloudR, y = cloudY + c * 40 + Math.sin(time * 0.3 + c) * 12, z = centre.z + Math.cos(ang) * cloudR;
      cloudP.setXYZW(c, x, y, z, CLOUD_S);
      cloudU.value[c].set(x, y, z, CLOUD_S);
    }
    cloudP.needsUpdate = true;
    ideasU.uActive.value = 0.4 + 0.3 * clamp01(b) + 0.3 * k2;

    // the window closes in over the race
    const close = clamp01(0.5 * (b / 2) + 0.5 * inten);
    const R = FR0 + (FR1 - FR0) * close, y0 = FY0[0] + (FY1[0] - FY0[0]) * close, y1 = FY0[1] + (FY1[1] - FY0[1]) * close;
    frame.position.set(centre.x, y0, centre.z);
    frame.scale.set(R, y1 - y0, R);

    // lap-change effects
    if (fxOn) {
      fx.t += dt;
      fxU.uT.value = fx.t; pageU.uT.value = fx.t;
      if (fx.t >= fx.dur + 0.1) stopFx();
    }
  }
  const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _m4 = new THREE.Matrix4(), _s = new THREE.Vector3();

  function dispose() {
    for (const off of offs) off();
    for (const o of objs) { scene.remove(o); o.material?.dispose(); if (o.isInstancedMesh) o.dispose(); }
    for (const g of geoCache.values()) g.dispose();
    geoCache.clear();
    for (const d of disposables) d.dispose();
    objs.length = 0; disposables.length = 0; pending.length = 0;
  }

  return { update, dispose, get fx() { return fx; } };
}
