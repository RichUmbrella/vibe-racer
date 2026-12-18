// The Context Window's world: an AI coding agent's live workspace floating in space. The sky dome (layered nebula with a
// colour gradient, a giant "IDE planet" on the horizon with light beams and a ring, a faint grid plane far below), fog,
// hemisphere + key + rim lights and an environment map; streaming token stars; the far wall of agent session-log panes
// (two atlas pages of log lines, picked per row so the wall never visibly repeats); floating terminal windows, tool-call
// cards, branch graphs, spinners and CI badges (two instanced meshes); the system prompt rules round the tower (struck
// through over the laps); the token waterfall (a glowing volume, not a sheet) and the "context window" meter in the sky.
// Everything eases with stage.blend (0 calm cyan-violet, 1 amber "context filling", 2 magenta / red glitch "compacting").
// About 11 draw calls, no per-frame allocation; text textures are built once (the meter label redraws on change only).
import * as THREE from 'three';
import { srgb } from '../../sky.js';
import { mulberry32 } from '../../noise.js';
import { bus } from '../../../bus.js';
import { effectiveStage, fogShader } from '../datacenter/lighting.js';
import { tokenTexture, glyphAtlas, logPages, WALL, cardAtlas, rulesTexture, RULES, meterLabel } from './textures.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const tri = (out, a, b, c, k1, k2) => out.copy(a).lerp(b, k1).lerp(c, k2);
const tri1 = (a, b, c, k1, k2) => (a + (b - a) * k1) * (1 - k2) + c * k2;
const hash = (n) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };

const HASH_GLSL = /* glsl */`
  float h11(float n) { return fract(sin(n * 127.1) * 43758.5453); }
  float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`;
const NOISE_GLSL = /* glsl */`
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += vnoise(p) * a; p = p * 2.03 + 7.1; a *= 0.5; } return s; }`;
const OUT = /* glsl */`
  #include <tonemapping_fragment>
  #include <colorspace_fragment>`;
// additive materials fade to black in fog instead of toward the fog colour
const FOG_FADE = /* glsl */`
  float fogFade() {
    #ifdef USE_FOG
      return 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
    #else
      return 1.0;
    #endif
  }`;

// Stage palettes (linear): [lap 1 calm, lap 2 amber "filling", lap 3 magenta / red "compacting"]
const P3 = (a, b, c) => [srgb(a), srgb(b), srgb(c)];
const PAL = {
  zen: P3(0x0b0d38, 0x1a0f2a, 0x1c0522), hor: P3(0x2f5fb8, 0x9a4a2a, 0x8a1450),
  nebA: P3(0x2f8cff, 0xff9a3a, 0xff2bd6), nebB: P3(0xa64dff, 0xff5a6e, 0xff1a3a), nebC: P3(0x35f0d0, 0xffd04a, 0x9a3dff),
  planet: P3(0x5fe0ff, 0xffb040, 0xff3aa0), grid: P3(0x3a8cff, 0xff8a3a, 0xff2a8a),
  fog: P3(0x2c3a8a, 0x4a2c4a, 0x4a1040), bg: P3(0x141a4a, 0x201428, 0x200820),
  hemiSky: P3(0xe4ecff, 0xffe2c0, 0xffc4ea), hemiGround: P3(0x4a52a8, 0x6a4058, 0x7a2058), hemi: [2.1, 1.9, 1.8],
  key: P3(0xffffff, 0xffe0b8, 0xffd0ea), keyI: [2.9, 2.6, 2.5],
  rim: P3(0x6fdcff, 0xffa84a, 0xff4ab8), rimI: [1.1, 1.0, 1.2],
  tint: P3(0x9ee4ff, 0xffc884, 0xff6ad0), rule: P3(0x9ff6ff, 0xffd49a, 0xff9ad8),
  starA: P3(0x9fd4ff, 0xffd29a, 0xff6ad8), starB: P3(0xffffff, 0xff9a5a, 0xff2a3a),
  meter: P3(0x3fd8ff, 0xffa21a, 0xff1a4a), env: [0.65, 0.6, 0.6],
};
const PULSE = srgb(0xff1a5a);
const PLANET_DIR = new THREE.Vector3(0.62, 0.42, -0.66).normalize();

export function createContextWorld(scene, renderer, ctx) {
  const owned = []; // textures / render targets to free on dispose (meshes are freed by makeTrack's teardown)
  const own = (t) => (owned.push(t), t);
  const rand = mulberry32(4096);
  const bounds = ctx.bounds;
  const centre = new THREE.Vector3().addVectors(bounds.min, bounds.max).multiplyScalar(0.5);
  const size = new THREE.Vector3().subVectors(bounds.max, bounds.min);
  const reach = Math.max(size.x, size.z) * 0.5;
  const U = { uTime: { value: 0 }, uBlend: { value: 0 }, uInt: { value: 0 }, uPulse: { value: 0 } };

  // ---------- sky: nebula dome with an IDE planet, light beams and a grid plane far below ----------
  const skyU = { ...U, uZen: { value: PAL.zen[0].clone() }, uHor: { value: PAL.hor[0].clone() }, uNebA: { value: PAL.nebA[0].clone() },
    uNebB: { value: PAL.nebB[0].clone() }, uNebC: { value: PAL.nebC[0].clone() }, uPlanet: { value: PAL.planet[0].clone() },
    uGrid: { value: PAL.grid[0].clone() }, uGridY: { value: bounds.min.y - 140 }, uPlanetDir: { value: PLANET_DIR } };
  const domeMat = (env) => new THREE.ShaderMaterial({
    uniforms: { ...skyU, uEnv: { value: env } },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() { vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: /* glsl */`
      varying vec3 vDir;
      uniform float uTime, uBlend, uPulse, uEnv, uGridY; uniform vec3 uZen, uHor, uNebA, uNebB, uNebC, uPlanet, uGrid, uPlanetDir;
      ${HASH_GLSL}${NOISE_GLSL}
      float neb(vec3 d) { vec3 w = abs(d); w /= w.x + w.y + w.z;
        return fbm(d.zy * 2.2 + 3.1) * w.x + fbm(d.xz * 2.2 + uTime * 0.004) * w.y + fbm(d.xy * 2.2 + 9.7) * w.z; }
      void main() {
        vec3 d = normalize(vDir);
        float k1 = clamp(uBlend, 0.0, 1.0), k2 = clamp(uBlend - 1.0, 0.0, 1.0), live = 1.0 - uEnv;
        // lap 3: horizontal tear bands jump sideways
        float band = floor(d.y * 34.0), tick = floor(uTime * 7.0);
        d.x += k2 * live * step(0.9, h21(vec2(band, tick))) * (h21(vec2(tick, band)) - 0.5) * 0.12;
        // gradient: bright horizon band, deep zenith, darker toward the nadir
        vec3 c = mix(uHor, uZen, smoothstep(-0.02, 0.65, d.y));
        c = mix(c, uZen * 0.6, smoothstep(-0.02, -0.6, d.y));
        c += uHor * 0.55 * exp(-abs(d.y) * 12.0);
        // layered nebula: a colour gradient across the sky, bright clouds plus thin wisps
        float n = neb(d), n2 = neb(d.zxy * 1.7 + 4.0);
        vec3 nc = mix(uNebA, uNebB, smoothstep(-0.7, 0.7, d.x + 0.5 * d.z));
        nc = mix(nc, uNebC, smoothstep(0.5, 0.78, n2));
        c += nc * smoothstep(0.42, 0.82, n) * (0.8 + 0.2 * sin(uTime * 0.3 + n * 6.0));
        c += nc * 0.3 * smoothstep(0.35, 0.85, n2) * (1.0 - smoothstep(0.45, 0.8, n));
        c *= 1.0 - 0.3 * smoothstep(0.62, 0.8, n2) * smoothstep(0.5, 0.3, n); // dust lanes
        // lap 2: the whole void stutters warmer now and then
        c *= 1.0 + 0.25 * k1 * (1.0 - k2) * step(0.82, h11(floor(uTime * 11.0)));

        // the IDE planet: a sphere of scrolling code lines, with an atmosphere, a tilted ring and light beams
        vec3 P = normalize(uPlanetDir), rt = normalize(cross(vec3(0.0, 1.0, 0.0), P)), up = cross(P, rt);
        float R = 0.3;
        vec2 q = vec2(dot(d, rt), dot(d, up)) / R;
        float r = length(q), front = step(0.0, dot(d, P));
        if (front > 0.5) {
          if (r < 1.0) {
            float nz = sqrt(1.0 - r * r);
            float shade = 0.28 + 0.9 * clamp(dot(vec3(q, nz), normalize(vec3(-0.55, 0.45, 0.7))), 0.0, 1.0);
            float row = floor((q.y / max(nz, 0.2) * 0.5 + 0.5) * 30.0), lu = atan(q.x, nz) / 3.1416 + 0.5 + uTime * 0.008;
            float ind = floor(h11(row * 3.1) * 4.0) * 0.06, len = 0.25 + 0.6 * h11(row * 7.7);
            float lx = fract(lu * 2.0), lineOn = step(ind, lx) * step(lx, ind + len) * step(0.25, fract((q.y / max(nz, 0.2) * 0.5 + 0.5) * 30.0));
            vec3 syn = mix(mix(vec3(0.3, 0.9, 1.0), vec3(1.0, 0.45, 0.85), step(0.5, h11(row + floor(lx * 5.0)))), vec3(0.5, 1.0, 0.55), step(0.8, h11(row * 1.3 + floor(lx * 3.0))));
            vec3 surf = mix(vec3(0.05, 0.07, 0.2), syn * 1.3, lineOn * 0.85);
            c = surf * shade + uPlanet * pow(r, 5.0) * 1.4;
          } else {
            c += uPlanet * (exp(-(r - 1.0) * 7.0) * 0.9 + exp(-(r - 1.0) * 1.6) * 0.18);
            // light beams fanning out from the planet
            float ba = atan(q.y, q.x);
            float beam = pow(vnoise(vec2(ba * 5.0, uTime * 0.06)), 4.0) + 0.6 * pow(vnoise(vec2(ba * 13.0 + 7.0, uTime * 0.09)), 6.0);
            c += uPlanet * beam * 0.75 * exp(-(r - 1.0) * 0.55);
          }
          // tilted ring (hidden behind the planet's upper half)
          vec2 qr = vec2(q.x, q.y * 4.0 - q.x * 0.9);
          float rr = length(qr), ringOn = smoothstep(1.32, 1.36, rr) * smoothstep(1.85, 1.8, rr) * (0.55 + 0.45 * step(0.5, fract(rr * 9.0)));
          float behind = step(r, 1.0) * step(0.0, qr.y);
          c = mix(c, uPlanet * 1.25 + 0.15, ringOn * (1.0 - behind) * 0.85);
        }

        // a faint grid plane far below, for depth
        if (d.y < -0.01) {
          float tt = max(0.0, cameraPosition.y - uGridY) / -d.y;
          vec2 gp = (cameraPosition.xz + d.xz * tt) / 60.0;
          vec2 gw = abs(fract(gp - 0.5) - 0.5) / max(fwidth(gp), vec2(1e-4));
          float gl = 1.0 - min(min(gw.x, gw.y), 1.0);
          c += uGrid * gl * live * exp(-tt * 0.0011) * smoothstep(0.02, 0.25, -d.y) * 0.85;
        }
        vec3 sq = d * 160.0, cell = floor(sq);
        float hs = h21(cell.xy + cell.z * 17.31);
        c += live * step(0.985, hs) * smoothstep(0.32, 0.0, length(fract(sq) - 0.5)) * (1.1 + 0.7 * sin(uTime * 2.0 + hs * 80.0));
        c += vec3(1.0, 0.1, 0.35) * uPulse * (0.25 + 0.5 * n);
        gl_FragColor = vec4(c, 1.0);
        ${OUT}
      }`,
    side: THREE.BackSide, depthWrite: false, fog: false,
  });
  const domeGeo = new THREE.SphereGeometry(1, 48, 24);
  const dome = new THREE.Mesh(domeGeo, domeMat(0));
  dome.frustumCulled = false; dome.renderOrder = 1000; // after the opaque world: early-z skips every covered pixel
  scene.add(dome);

  const fogNear = THREE.MathUtils.clamp(reach * 0.9, 220, 650), fogFar = THREE.MathUtils.clamp(reach * 4, 1300, 2800);
  scene.fog = new THREE.Fog(PAL.fog[0].clone(), fogNear, fogFar);
  scene.background = PAL.bg[0].clone();

  let envRT = null;
  if (renderer) { // environment from the calm sky (no stars, no grid), so karts get soft coloured reflections
    const envScene = new THREE.Scene(), envDome = new THREE.Mesh(domeGeo, domeMat(1));
    envDome.frustumCulled = false; envScene.add(envDome);
    const pmrem = new THREE.PMREMGenerator(renderer);
    envRT = pmrem.fromScene(envScene, 0.04);
    pmrem.dispose(); envDome.material.dispose();
    scene.environment = envRT.texture;
  }
  scene.environmentIntensity = PAL.env[0];

  const hemi = new THREE.HemisphereLight(PAL.hemiSky[0], PAL.hemiGround[0], PAL.hemi[0]);
  const sun = new THREE.DirectionalLight(PAL.key[0], PAL.keyI[0]);
  const rim = new THREE.DirectionalLight(PAL.rim[0], PAL.rimI[0]); // cool back light from the planet: kart silhouettes pop
  rim.position.copy(PLANET_DIR).multiplyScalar(100); rim.target.position.set(0, 0, 0);
  const SUN_DIR = new THREE.Vector3(-0.35, 0.85, 0.4).normalize(), BOX = 100, MAP = 2048;
  sun.castShadow = true;
  sun.shadow.mapSize.set(MAP, MAP);
  Object.assign(sun.shadow.camera, { left: -BOX, right: BOX, top: BOX, bottom: -BOX, near: 1, far: 700 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.00025; sun.shadow.normalBias = 0.035; sun.shadow.radius = 2.5;
  scene.add(hemi, sun, sun.target, rim, rim.target);
  const texel = (BOX * 2) / MAP, snapped = new THREE.Vector3();

  // ---------- token stars: pooled points + coin sprites wrapped in a box that follows the camera ----------
  const STARS = 2600, STAR_BOX = 520;
  const starU = { ...U, uTravel: { value: 0 }, uBox: { value: STAR_BOX }, uColA: { value: PAL.starA[0].clone() }, uColB: { value: PAL.starB[0].clone() },
    uDrift: { value: new THREE.Vector3(0.25, -0.12, 1).normalize() }, uScale: { value: 900 * (renderer?.getPixelRatio?.() ?? 1) } };
  const WRAP = /* glsl */`
    uniform float uTravel, uBox; uniform vec3 uDrift;
    vec3 wrapPos(vec3 p01) {
      vec3 o = p01 * uBox + uDrift * uTravel;
      return mod(o - cameraPosition + uBox * 0.5, uBox) - uBox * 0.5 + cameraPosition;
    }`;
  const starPos = new Float32Array(STARS * 3), starSeed = new Float32Array(STARS);
  for (let i = 0; i < STARS * 3; i++) starPos[i] = rand();
  for (let i = 0; i < STARS; i++) starSeed[i] = rand();
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  starGeo.setAttribute('aSeed', new THREE.BufferAttribute(starSeed, 1));
  const stars = new THREE.Points(starGeo, new THREE.ShaderMaterial({
    uniforms: starU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    vertexShader: /* glsl */`
      attribute float aSeed; uniform float uScale, uTime; varying float vSeed, vFade;
      ${WRAP}
      void main() {
        vec3 w = wrapPos(position);
        vec4 mv = viewMatrix * vec4(w, 1.0);
        vSeed = aSeed;
        float sz = (0.6 + 1.8 * aSeed * aSeed) * uScale / max(1.0, -mv.z);
        // sub-2px stars fade instead of shrinking: no sparkly aliasing in the distance
        vFade = (1.0 - smoothstep(0.55, 1.0, length(w - cameraPosition) / (uBox * 0.5))) * clamp(sz * 0.5, 0.1, 1.0);
        gl_PointSize = clamp(sz, 2.0, 28.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColA, uColB; uniform float uTime, uBlend; varying float vSeed, vFade;
      void main() {
        float d = length(gl_PointCoord - 0.5), a = smoothstep(0.5, 0.0, d);
        float tw = 0.65 + 0.35 * sin(uTime * (1.5 + 4.0 * vSeed) + vSeed * 60.0);
        vec3 c = mix(uColA, uColB, step(0.82, vSeed)) * (0.9 + 1.6 * a * a) * tw;
        gl_FragColor = vec4(c * a * vFade, 1.0);
        ${OUT}
      }`,
  }));
  stars.frustumCulled = false;
  scene.add(stars);

  const COINS = 64, quad = new THREE.PlaneGeometry(1, 1);
  const coinGeo = quad.clone();
  const coinSeed = new Float32Array(COINS * 4);
  for (let i = 0; i < coinSeed.length; i++) coinSeed[i] = rand();
  coinGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(coinSeed, 4));
  const coins = new THREE.InstancedMesh(coinGeo, new THREE.ShaderMaterial({
    uniforms: { ...starU, uMap: { value: own(tokenTexture()) } }, transparent: true, depthWrite: false, fog: false,
    vertexShader: /* glsl */`
      attribute vec4 aSeed; uniform float uTime; varying vec2 vUv; varying float vFade;
      ${WRAP}
      void main() {
        vec3 w = wrapPos(aSeed.xyz);
        vec4 mv = viewMatrix * vec4(w, 1.0);
        vFade = 1.0 - smoothstep(0.5, 0.95, length(w - cameraPosition) / (uBox * 0.5));
        float spin = cos(uTime * (1.0 + aSeed.w * 2.0) + aSeed.w * 40.0), s = 2.2 + 2.5 * aSeed.w;
        mv.xy += vec2(position.x * spin, position.y) * s;
        vUv = uv; gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; varying vec2 vUv; varying float vFade;
      void main() {
        vec4 t = texture2D(uMap, vUv);
        if (t.a < 0.4) discard;
        gl_FragColor = vec4(t.rgb * 1.7, vFade);
        ${OUT}
      }`,
  }), COINS);
  coins.frustumCulled = false;
  scene.add(coins);

  // ---------- session-log wall: a far curved arc of terminal panes scrolling the agent's log ----------
  // Each pane shows a run of consecutive log lines from its own starting point (so neighbouring panes differ), new lines
  // type in at the bottom; lap 2 mixes in "summarising" runs, lap 3 "compacting" runs.
  const WALL_R = Math.min(reach + 700, 2600), WALL_H = WALL_R * 0.5, WALL_ARC = 4.4;
  const log = logPages();
  log.textures.forEach(own);
  const [nLog, nSum, nCmp] = log.counts;
  const wallU = { ...U, uPage0: { value: log.textures[0] }, uPage1: { value: log.textures[1] }, uScroll: { value: 0 },
    uTint: { value: PAL.tint[0].clone() }, uCols: { value: Math.max(4, Math.round((WALL_R * WALL_ARC) / (WALL_H * 0.8))) },
    uCounts: { value: new THREE.Vector3(nLog, nSum, nCmp) } };
  const PER = WALL.cols * WALL.rows;
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(WALL_R, WALL_R, WALL_H, 128, 1, true, -WALL_ARC / 2, WALL_ARC), new THREE.ShaderMaterial({
    uniforms: wallU, transparent: true, depthWrite: false, side: THREE.BackSide, fog: false,
    vertexShader: /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uPage0, uPage1; uniform float uScroll, uTime, uBlend, uPulse, uCols; uniform vec3 uTint, uCounts; varying vec2 vUv;
      ${HASH_GLSL}
      const float ROWS = 22.0, PER = ${PER}.0, PROWS = ${WALL.rows}.0, MX = 0.035;
      void main() {
        float k1 = clamp(uBlend, 0.0, 1.0), k2 = clamp(uBlend - 1.0, 0.0, 1.0);
        float x = (1.0 - vUv.x) * uCols; // seen from inside: un-mirror
        float col = floor(x), lx = fract(x);
        float top = 0.82 + 0.13 * h11(col * 1.7), bot = 0.03 + 0.17 * h11(col * 4.3), titleH = 0.04;
        if (lx < MX || lx > 1.0 - MX || vUv.y < bot || vUv.y > top) discard; // gaps between panes
        // pane: dark glass with a glowing frame and a title bar
        float ex = min(lx - MX, 1.0 - MX - lx) * 4.0, ey = min(vUv.y - bot, top - vUv.y);
        float frame = smoothstep(0.006, 0.0, min(ex, ey));
        vec3 c = vec3(0.012, 0.018, 0.06);
        float a = 0.55, ta = 0.0;
        if (vUv.y > top - titleH) {
          c = uTint * 0.22;
          float dots = 0.0; // panes are ~0.8 wall-heights wide: scale x so the dots stay round
          for (int k = 0; k < 3; k++) dots += step(length(vec2((lx - MX - 0.025 - 0.03 * float(k)) * 0.8, vUv.y - top + titleH * 0.5)), titleH * 0.28);
          c += uTint * dots * 0.9;
        } else {
          // log rows: line ids run on from a per-pane start; stage pools replace runs of 5 lines
          float cy = (top - titleH - vUv.y) / (top - titleH - bot);
          float sp = 0.7 + 0.6 * h11(col * 2.9), sc = uScroll * sp;
          float rowF = cy * ROWS + sc, r = floor(rowF), fy = fract(rowF);
          float id = mod(floor(h11(col * 9.1) * uCounts.x) + col * 37.0 + r, uCounts.x);
          float blk = h21(vec2(floor(r / 5.0), col * 1.3));
          if (blk < 0.6 * k2) id = uCounts.x + uCounts.y + mod(r + col * 5.0, uCounts.z);
          else if (blk < 0.55 * k1) id = uCounts.x + mod(r + col * 3.0, uCounts.y);
          float sx = (lx - MX - 0.012) / (1.0 - 2.0 * MX - 0.024);
          // lap 3: rows tear sideways
          float tick = floor(uTime * 8.0), tear = k2 * step(0.8, h21(vec2(r, tick + col)));
          sx += tear * (h21(vec2(tick, r)) - 0.5) * 0.3;
          float page = floor(id / PER), j = id - page * PER, acol = floor(j / PROWS), arow = j - acol * PROWS;
          vec2 tuv = vec2((acol + clamp(sx, 0.0, 1.0)) * 0.5, 1.0 - (arow + fy) / PROWS);
          vec2 gx = vec2(dFdx(sx) * 0.5, -dFdx(rowF) / PROWS), gy = vec2(dFdy(sx) * 0.5, -dFdy(rowF) / PROWS);
          vec4 t = page < 0.5 ? textureGrad(uPage0, tuv, gx, gy) : textureGrad(uPage1, tuv, gx, gy);
          t.a *= step(0.0, sx) * step(sx, 1.0);
          // the newest line types in at the bottom with a blinking block caret
          float rNew = floor(ROWS + sc), reveal = fract(sc) * 1.6;
          float typing = step(rNew - 0.5, r);
          t.a *= 1.0 - typing * step(reveal, sx);
          float caret = typing * step(reveal, sx) * step(sx, reveal + 0.012) * step(0.15, fy) * step(fy, 0.85) * step(0.5, fract(uTime * 2.0));
          vec3 tc = mix(t.rgb, t.rgb * uTint * 1.4, 0.3) * 1.2;
          tc = mix(tc, vec3(1.6, 0.2, 1.1) * t.a, tear * 0.6);
          // lap 2: the oldest lines (top of each pane) flicker out
          float flick = k1 * smoothstep(0.35, 0.0, cy) * step(0.55, h21(vec2(col + r, floor(uTime * 9.0))));
          ta = t.a * (1.0 - 0.85 * flick) + caret;
          c = mix(c, tc, t.a * (1.0 - 0.85 * flick)) + uTint * caret * 1.4;
          c += uTint * 0.025 * step(0.5, fract(r * 0.5)); // zebra rows
        }
        c += uTint * frame * 1.3 + vec3(1.0, 0.1, 0.3) * uPulse * 0.25;
        gl_FragColor = vec4(c, max(max(a, frame), min(1.0, ta) * 0.95));
        ${OUT}
      }`,
  }));
  // arc centred on the far side from the start line, looking back across the course
  const s0 = Object.values(ctx.segments)[0]?.samples?.[0];
  const startPos = s0 ? (s0.pos ?? s0) : centre;
  wall.position.set(centre.x, centre.y + WALL_H * 0.18, centre.z);
  wall.rotation.y = Math.atan2(centre.x - startPos.x, centre.z - startPos.z) || 0;
  wall.renderOrder = -900; wall.frustumCulled = false;
  scene.add(wall);

  // ---------- floating terminal windows, tool-call cards, branch graphs, spinners and CI badges ----------
  const roadPts = [];
  for (const seg of Object.values(ctx.segments)) {
    const S = seg.samples || [];
    for (let i = 0; i < S.length; i += 6) roadPts.push(S[i].pos ?? S[i]);
  }
  const { tower, waterfall } = ctx;
  const wfA = waterfall.top, wfB = waterfall.bottom, wfSeg = new THREE.Line3(wfA.clone(), wfB.clone()), wfTmp = new THREE.Vector3();
  const clear = (p, gap) => {
    for (const q of roadPts) if (q.distanceToSquared(p) < gap * gap) return false;
    if (Math.hypot(p.x - tower.center.x, p.z - tower.center.z) < tower.radius + 30 && p.y < tower.center.y + tower.height + 30) return false;
    return wfSeg.closestPointToPoint(p, true, wfTmp).distanceTo(p) > waterfall.width + 25;
  };
  const nearestRoad = (p) => {
    let best = null, bd = Infinity;
    for (const q of roadPts) { const d = q.distanceToSquared(p); if (d < bd) { bd = d; best = q; } }
    return best ?? centre;
  };
  function shape(r) {
    const s = new THREE.Shape(), w = 1, h = 0.5;
    s.moveTo(-w + r, -h);
    s.lineTo(w - r, -h); s.quadraticCurveTo(w, -h, w, -h + r); s.lineTo(w, h - r); s.quadraticCurveTo(w, h, w - r, h);
    s.lineTo(-w + r, h); s.quadraticCurveTo(-w, h, -w, h - r); s.lineTo(-w, -h + r); s.quadraticCurveTo(-w, -h, -w + r, -h);
    return new THREE.ExtrudeGeometry(s, { depth: 0.16, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 2, curveSegments: 8 }).translate(0, 0, -0.08);
  }
  const atlas = cardAtlas();
  const cardU = { ...U, uMap: { value: own(atlas.texture) }, uKey: { value: SUN_DIR }, uRim: { value: PAL.tint[0].clone() } };
  const cardMat = fogShader({
    uniforms: cardU,
    vertexShader: /* glsl */`
      attribute float aCell, aPhase, aKind; attribute vec3 aSide;
      uniform float uTime, uBlend;
      varying vec2 vUv; varying float vFront, vCell, vPhase, vKind, vDist; varying vec3 vSide, vN, vV;
      #include <fog_pars_vertex>
      void main() {
        float t = uTime * 0.55 + aPhase * 6.283, yaw = sin(t * 0.7) * 0.2, cy = cos(yaw), sy = sin(yaw);
        vec3 p = position, n = normal;
        p.xz = mat2(cy, -sy, sy, cy) * p.xz; n.xz = mat2(cy, -sy, sy, cy) * n.xz;
        vec4 w = modelMatrix * instanceMatrix * vec4(p, 1.0);
        w.y += sin(t) * 2.0;
        // lap 3: some cards jitter as if corrupted
        float k2 = clamp(uBlend - 1.0, 0.0, 1.0);
        w.x += k2 * step(0.86, fract(sin(floor(uTime * 9.0) + aPhase * 91.0) * 43758.5)) * (aPhase - 0.5) * 6.0;
        vUv = vec2(position.x * 0.5 + 0.5, position.y + 0.5);
        vFront = step(0.7, normal.z); vCell = aCell; vPhase = aPhase; vKind = aKind; vSide = aSide;
        vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * n);
        vV = cameraPosition - w.xyz; vDist = length(vV);
        vec4 mvPosition = viewMatrix * w;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; uniform vec3 uKey, uRim; uniform float uTime, uBlend;
      varying vec2 vUv; varying float vFront, vCell, vPhase, vKind, vDist; varying vec3 vSide, vN, vV;
      #include <fog_pars_fragment>
      ${HASH_GLSL}
      void main() {
        float k1 = clamp(uBlend, 0.0, 1.0), k2 = clamp(uBlend - 1.0, 0.0, 1.0);
        float glitch = step(1.0 - (0.08 * k1 + 0.22 * k2), h21(vec2(vPhase * 91.0, floor(uTime * 9.0))));
        vec2 cell = vec2(mod(vCell, 4.0), floor(vCell / 4.0));
        vec2 uv = clamp(vUv, 0.01, 0.99);
        uv.x = fract(uv.x + glitch * 0.17);
        // far cards blur (mip bias) instead of speckling
        float bias = clamp(log2(vDist / 160.0), 0.0, 3.0);
        vec3 face = texture2D(uMap, vec2((cell.x + uv.x) / 4.0, 1.0 - (cell.y + 1.0 - uv.y) / 8.0), bias).rgb;
        if (vKind > 0.5 && vKind < 1.5) { // terminal progress bar
          float f = 0.06 + 0.88 * smoothstep(0.0, 0.85, fract(uTime * 0.12 + vPhase));
          float bar = step(0.07, uv.x) * step(uv.x, f) * step(abs(uv.y - 0.22), 0.04);
          face = mix(face, vec3(0.3, 1.0, 0.55) * 1.5, bar);
        } else if (vKind > 1.5) { // loading spinner
          vec2 p = (uv - vec2(0.14, 0.53)) * vec2(2.0, 1.0);
          float rr = length(p), ring = smoothstep(0.045, 0.025, abs(rr - 0.2));
          float a = fract(atan(p.y, p.x) / 6.2832 + uTime * 1.2 + vPhase);
          face = mix(face, mix(vec3(0.2, 0.22, 0.5), vec3(1.0, 0.45, 1.1) * 1.6, a * a), ring);
        }
        vec3 N = normalize(vN), V = normalize(vV);
        float lit = 0.6 + 0.5 * max(dot(N, uKey), 0.0);
        vec3 c = mix(vSide * lit, face * 1.08, vFront);
        c += uRim * pow(1.0 - abs(dot(N, V)), 3.0) * 1.4 * smoothstep(700.0, 250.0, vDist);
        c = mix(c, vec3(1.5, 0.15, 1.2) * (0.5 + face), glitch * 0.65);
        gl_FragColor = vec4(c, 1.0);
        ${OUT}
        #include <fog_fragment>
      }`,
  });
  const nCard = atlas.cells.filter((c) => !c.badge).length, nBadge = atlas.cells.length - nCard;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3();
  function floaters(geo, count, cellBase, cellCount, scale) {
    const spots = [];
    const lo = bounds.min.clone().addScalar(-90), hi = bounds.max.clone().addScalar(90);
    for (let tries = 0; spots.length < count && tries < count * 60; tries++) {
      p.set(lo.x + rand() * (hi.x - lo.x), lo.y + rand() * (hi.y - lo.y + 40), lo.z + rand() * (hi.z - lo.z));
      if (clear(p, 26) && spots.every((o) => o.distanceToSquared(p) > 900)) spots.push(p.clone());
    }
    const cells = new Float32Array(Math.max(1, spots.length)), phase = new Float32Array(cells.length), kind = new Float32Array(cells.length), side = new Float32Array(cells.length * 3);
    const mesh = new THREE.InstancedMesh(geo, cardMat, cells.length);
    spots.forEach((s, i) => {
      const cell = cellBase + (i % cellCount), r = nearestRoad(s); // every cell used before any repeats
      cells[i] = cell; phase[i] = rand(); kind[i] = atlas.cells[cell].kind;
      side.set(atlas.cells[cell].side, i * 3);
      q.setFromAxisAngle(up, Math.atan2(r.x - s.x, r.z - s.z));
      mesh.setMatrixAt(i, m4.compose(s, q, sc.setScalar(scale * (1 + rand()))));
    });
    mesh.count = spots.length;
    geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 1));
    geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phase, 1));
    geo.setAttribute('aKind', new THREE.InstancedBufferAttribute(kind, 1));
    geo.setAttribute('aSide', new THREE.InstancedBufferAttribute(side, 3));
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  }
  floaters(shape(0.12), 52, 0, nCard, 7);
  floaters(shape(0.5), 22, nCard, nBadge, 4.5);

  // ---------- system prompt rules wrapped round the tower ----------
  const rules = rulesTexture();
  // each rule row is a 16:1 strip; size rows so one copy of the text spans about a third of the circumference (fully
  // readable from one side), then repeat the stack up the tower
  const ROWS = RULES.length, circ = 2 * Math.PI * (tower.radius + 0.6);
  const rowH = THREE.MathUtils.clamp(circ / 48, 3.5, 14), around = Math.max(3, Math.round(circ / (16 * rowH)));
  const ruleReps = Math.max(1, Math.round(tower.height / (ROWS * rowH)));
  const strike = new Float32Array(ROWS), glitchR = new Float32Array(ROWS);
  const ruleU = { ...U, uMap: { value: own(rules.texture) }, uReps: { value: new THREE.Vector2(around, ruleReps) },
    uStrike: { value: strike }, uGlitch: { value: glitchR }, uExt: { value: Float32Array.from(rules.extents) }, uTint: { value: PAL.rule[0].clone() } };
  const towerText = new THREE.Mesh(new THREE.CylinderGeometry(tower.radius + 0.6, tower.radius + 0.6, tower.height, 96, 1, true), fogShader({
    uniforms: ruleU, transparent: true, depthWrite: false,
    vertexShader: /* glsl */`
      varying vec2 vUv;
      #include <fog_pars_vertex>
      void main() { vUv = uv; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; uniform vec2 uReps; uniform float uStrike[${ROWS}];
      uniform float uGlitch[${ROWS}];
      uniform float uExt[${ROWS}];
      uniform vec3 uTint; uniform float uTime; varying vec2 vUv;
      #include <fog_pars_fragment>
      ${HASH_GLSL}
      void main() {
        vec2 uv = vUv * uReps;
        float rf = fract(uv.y) * ${ROWS}.0;
        int row = ${ROWS - 1} - int(floor(rf));
        float ly = fract(rf), g = uGlitch[row], s = uStrike[row], ext = uExt[row];
        float tick = floor(uTime * 10.0) + float(row) * 7.0;
        uv.x += g * step(0.55, h11(tick)) * (h11(tick * 1.3) - 0.5) * 0.25;
        float a = texture2D(uMap, uv).a, ar = texture2D(uMap, uv + vec2(0.006 * g, 0.0)).a;
        float lx = fract(uv.x);
        float line = step(abs(ly - 0.5), 0.06) * step(abs(lx - 0.5), ext * 0.5) * step(lx, 0.5 - ext * 0.5 + ext * s);
        vec3 c = uTint * a * mix(1.7, 0.45, s);
        c += vec3(1.4, 0.0, 0.9) * ar * g;
        c = mix(c, vec3(2.4, 0.03, 0.06), line);
        // terminal panel: a dark row band per rule, a bright prompt bar at its left and a scanline sweeping up
        float band = smoothstep(0.03, 0.0, abs(ly - 0.03)) * 0.5;
        float bar = step(abs(lx - (0.5 - ext * 0.5 - 0.02)), 0.004) * step(abs(ly - 0.5), 0.3) * mix(1.0, step(0.5, fract(uTime * 1.5 + float(row) * 0.37)), 0.6);
        float sweep = smoothstep(0.06, 0.0, abs(fract(vUv.y * 2.0 - uTime * 0.08) - 0.5)) * 0.25;
        float panel = 0.22 + band + sweep;
        c += uTint * (0.1 * panel + 1.5 * bar * (1.0 - s));
        gl_FragColor = vec4(c, max(max(a, ar * g), max(line, max(bar, panel * 0.6))));
        ${OUT}
        #include <fog_fragment>
      }`,
  }));
  towerText.position.set(tower.center.x, tower.center.y + tower.height / 2, tower.center.z);
  scene.add(towerText);

  // strike schedule: [rule index, intensity threshold]; rule 3 (index 3) is struck by the lap-2 chord's segment-ready,
  // rule 2 ("edge of the context") is never struck, only glitched. Natural laps: intensity ~0.33-0.67 on lap 2.
  const STRIKE_AT = [[7, -1], [4, 0.42], [5, 0.55], [6, 0.7], [1, 0.8], [0, 0.9]];
  let shortcutReady = false;
  const offs = [
    bus.on('segment-ready', (e) => { if (ctx.segments[e?.segment]?.role === 'summary') shortcutReady = true; }),
    bus.on('route-reset', () => { shortcutReady = false; }),
  ];
  const strikeTarget = new Float32Array(ROWS);

  // ---------- token waterfall: falling glyph quads + spray, inside a glowing elliptical volume ----------
  const FALL = 700, wfDrop = wfA.y - wfB.y;
  const wfH = new THREE.Vector3(wfB.x - wfA.x, 0, wfB.z - wfA.z);
  const wfSide = wfH.lengthSq() > 1 ? new THREE.Vector3().crossVectors(up, wfH).normalize() : new THREE.Vector3(1, 0, 0);
  const wfU = { ...U, uTop: { value: wfA.clone() }, uBot: { value: wfB.clone() }, uSide: { value: wfSide }, uWidth: { value: waterfall.width },
    uThick: { value: waterfall.width * 0.28 }, uFlow: { value: 0 }, uMap: { value: own(glyphAtlas()) }, uCol: { value: PAL.tint[0].clone() } };
  const fallGeo = quad.clone();
  const fallSeed = new Float32Array(FALL * 4);
  for (let i = 0; i < fallSeed.length; i++) fallSeed[i] = rand();
  fallGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(fallSeed, 4));
  const PATH = /* glsl */`
    uniform vec3 uTop, uBot, uSide; uniform float uWidth, uThick, uFlow;
    vec3 fallPath(float t, float lat) { vec3 d = uBot - uTop; return uTop + vec3(d.x, 0.0, d.z) * (1.0 - (1.0 - t) * (1.0 - t)) + vec3(0.0, d.y * t * t, 0.0) + uSide * lat * uWidth; }
    // the volume's depth axis: across the fall, perpendicular to the sheet
    vec3 fallDepth(float t) { vec3 d = uBot - uTop; vec3 tg = vec3(d.x, 0.0, d.z) * 2.0 * (1.0 - t) + vec3(0.0, d.y * 2.0 * t, 0.0); return normalize(cross(tg + vec3(0.0, -1e-3, 0.0), uSide)); }`;
  const fall = new THREE.InstancedMesh(fallGeo, fogShader({
    uniforms: wfU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      attribute vec4 aSeed; varying vec2 vUv; varying float vA;
      ${PATH}
      #include <fog_pars_vertex>
      void main() {
        vec3 w; float s;
        if (aSeed.w < 0.22) { // spray bursting off the bottom
          float life = fract(uFlow * 1.6 + aSeed.x), ang = aSeed.y * 6.283;
          w = uBot + uSide * (aSeed.z - 0.5) * uWidth + vec3(cos(ang), 0.0, sin(ang)) * life * (6.0 + 10.0 * aSeed.z) + vec3(0.0, life * (14.0 - 16.0 * life), 0.0);
          s = 1.2 * (1.0 - life); vA = 1.0 - life;
        } else {
          float t = fract(uFlow * (0.7 + 0.5 * aSeed.y) + aSeed.x);
          w = fallPath(t, aSeed.z - 0.5) + fallDepth(t) * (fract(aSeed.x * 13.7 + aSeed.z * 5.3) - 0.5) * 1.6 * uThick;
          s = 1.6 + 1.6 * aSeed.w; vA = smoothstep(0.0, 0.06, t) * smoothstep(1.0, 0.92, t);
        }
        vec4 mvPosition = viewMatrix * vec4(w, 1.0);
        mvPosition.xy += position.xy * s;
        // glyphs under ~4 px fade out (the volume glow carries the far view): no speckle
        vA *= smoothstep(0.006, 0.016, s * projectionMatrix[1][1] / max(1.0, -mvPosition.z));
        vA *= smoothstep(6.0, 22.0, -mvPosition.z); // and glyphs right at the camera fade so the road stays visible
        float g = floor(aSeed.y * 16.0);
        vUv = (vec2(mod(g, 4.0), 3.0 - floor(g / 4.0)) + uv) / 4.0;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; uniform vec3 uCol; varying vec2 vUv; varying float vA;
      #include <fog_pars_fragment>
      ${FOG_FADE}
      void main() {
        float a = texture2D(uMap, vUv).a * vA;
        gl_FragColor = vec4(uCol * a * 2.2 * fogFade(), 1.0);
        ${OUT}
      }`,
  }), FALL);
  fall.frustumCulled = false; fall.renderOrder = 5;
  // an open elliptical tube along the fall path (width x thickness): reads as a volume from any side, even edge-on
  const curtainGeo = new THREE.CylinderGeometry(1, 1, 1, 24, 32, true);
  const curtain = new THREE.Mesh(curtainGeo, fogShader({
    uniforms: wfU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      varying vec2 vUv; varying float vEdge;
      ${PATH}
      #include <fog_pars_vertex>
      void main() {
        float t = 0.5 - position.y;
        vUv = vec2(uv.x, 1.0 - t); vEdge = abs(position.x);
        vec3 w = fallPath(t, position.x * 0.5) + fallDepth(t) * position.z * uThick;
        vec4 mvPosition = viewMatrix * vec4(w, 1.0); gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uCol; uniform float uFlow; varying vec2 vUv; varying float vEdge;
      #include <fog_pars_fragment>
      ${FOG_FADE}
      ${HASH_GLSL}
      void main() {
        float col = floor(vUv.x * 64.0), streak = fract(vUv.y * (2.0 + h11(col) * 3.0) + uFlow * (1.5 + h11(col * 2.0)) + h11(col * 5.0));
        float a = (0.12 + 0.45 * smoothstep(0.7, 1.0, streak)) * smoothstep(1.0, 0.75, vEdge) * smoothstep(0.0, 0.1, vUv.y) * smoothstep(1.0, 0.97, vUv.y);
        gl_FragColor = vec4(uCol * a * 0.75 * fogFade(), 1.0);
        ${OUT}
      }`,
  }));
  curtain.frustumCulled = false; curtain.renderOrder = 4;
  scene.add(curtain, fall);

  // ---------- context meter in the sky: a terminal status panel with a segmented bar ----------
  const label = meterLabel();
  const meterU = { ...U, uLabel: { value: own(label.texture) }, uFill: { value: 0.4 }, uColor: { value: PAL.meter[0].clone() } };
  const METER_W = Math.max(160, reach * 0.55), METER_H = METER_W * 0.3;
  const meter = new THREE.Mesh(quad.clone(), new THREE.ShaderMaterial({
    uniforms: meterU, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
    vertexShader: /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uLabel; uniform float uFill, uTime, uBlend, uPulse; uniform vec3 uColor; varying vec2 vUv;
      float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
      void main() {
        float k2 = clamp(uBlend - 1.0, 0.0, 1.0);
        vec2 p = (vUv - 0.5) * vec2(1.0, 0.3);
        float panel = box(p, vec2(0.5, 0.15), 0.03);
        if (panel > 0.0) discard;
        vec3 c = vec3(0.02, 0.03, 0.09);
        if (vUv.y > 0.9) c = uColor * 0.35; // title bar
        c += uColor * 2.2 * smoothstep(0.006, 0.0, abs(panel + 0.004)); // glowing frame
        vec2 luv = vec2((vUv.x - 0.04) / 0.92, (vUv.y - 0.42) / 0.46);
        if (luv.y > 0.0 && luv.y < 1.0) { vec4 t = texture2D(uLabel, luv); c = mix(c, t.rgb * 1.15, t.a); }
        float bar = box(p - vec2(0.0, -0.075), vec2(0.46, 0.04), 0.012);
        if (bar < 0.0) {
          float fx = (vUv.x - 0.04) / 0.92;
          float segs = step(0.18, fract(fx * 32.0)); // block characters
          float sweep = k2 * smoothstep(0.12, 0.0, abs(fract(uTime * 0.6) - fx));
          vec3 fill = uColor * (1.6 + 1.2 * uPulse + 2.0 * sweep);
          c = mix(vec3(0.07, 0.08, 0.2), fill, step(fx, uFill) * segs) + uColor * 0.06;
        }
        gl_FragColor = vec4(c, 0.88);
        ${OUT}
      }`,
  }));
  meter.scale.set(METER_W, METER_H, 1);
  meter.position.set(centre.x, Math.max(bounds.max.y, tower.center.y + tower.height) + METER_H * 1.4, centre.z);
  meter.renderOrder = -800; meter.frustumCulled = false;
  scene.add(meter);
  let meterPct = -1, meterMode = -1;

  // ---------- per frame ----------
  let scroll = 0, travel = 0, flow = 0;
  function update(dt, time, focusPos, stageIn) {
    const stage = effectiveStage(stageIn);
    const b = THREE.MathUtils.clamp(stage.blend ?? 0, 0, 2), k1 = clamp01(b), k2 = clamp01(b - 1), inten = clamp01(stage.intensity ?? 0);
    const pulse = k2 * Math.pow(0.5 + 0.5 * Math.sin(time * Math.PI * 1.5), 3); // lap 3: deep red heartbeat, never a strobe
    U.uTime.value = time; U.uBlend.value = b; U.uInt.value = inten; U.uPulse.value = pulse;

    tri(skyU.uZen.value, PAL.zen[0], PAL.zen[1], PAL.zen[2], k1, k2);
    tri(skyU.uHor.value, PAL.hor[0], PAL.hor[1], PAL.hor[2], k1, k2);
    tri(skyU.uNebA.value, PAL.nebA[0], PAL.nebA[1], PAL.nebA[2], k1, k2);
    tri(skyU.uNebB.value, PAL.nebB[0], PAL.nebB[1], PAL.nebB[2], k1, k2);
    tri(skyU.uNebC.value, PAL.nebC[0], PAL.nebC[1], PAL.nebC[2], k1, k2);
    tri(skyU.uPlanet.value, PAL.planet[0], PAL.planet[1], PAL.planet[2], k1, k2);
    tri(skyU.uGrid.value, PAL.grid[0], PAL.grid[1], PAL.grid[2], k1, k2);
    tri(scene.fog.color, PAL.fog[0], PAL.fog[1], PAL.fog[2], k1, k2).lerp(PULSE, pulse * 0.25);
    if (scene.background?.isColor) tri(scene.background, PAL.bg[0], PAL.bg[1], PAL.bg[2], k1, k2);
    scene.environmentIntensity = tri1(PAL.env[0], PAL.env[1], PAL.env[2], k1, k2);

    // lap 2: the lights stutter now and then (short dips, karts stay readable)
    const sag = k1 * (1 - k2 * 0.5) * (hash(Math.floor(time * 11)) > 0.82 ? 0.2 : 0);
    tri(hemi.color, PAL.hemiSky[0], PAL.hemiSky[1], PAL.hemiSky[2], k1, k2);
    tri(hemi.groundColor, PAL.hemiGround[0], PAL.hemiGround[1], PAL.hemiGround[2], k1, k2).lerp(PULSE, pulse * 0.4);
    hemi.intensity = tri1(PAL.hemi[0], PAL.hemi[1], PAL.hemi[2], k1, k2) * (1 - sag) * (1 + 0.3 * pulse);
    tri(sun.color, PAL.key[0], PAL.key[1], PAL.key[2], k1, k2);
    sun.intensity = tri1(PAL.keyI[0], PAL.keyI[1], PAL.keyI[2], k1, k2) * (1 - sag);
    tri(rim.color, PAL.rim[0], PAL.rim[1], PAL.rim[2], k1, k2);
    rim.intensity = tri1(PAL.rimI[0], PAL.rimI[1], PAL.rimI[2], k1, k2) * (1 + 0.6 * pulse);
    if (focusPos) {
      snapped.set(Math.round(focusPos.x / texel) * texel, Math.round(focusPos.y / texel) * texel, Math.round(focusPos.z / texel) * texel);
      sun.target.position.copy(snapped);
      sun.position.copy(snapped).addScaledVector(SUN_DIR, 320);
    }

    travel += dt * (6 + 10 * k1 + 26 * k2);
    starU.uTravel.value = travel;
    tri(starU.uColA.value, PAL.starA[0], PAL.starA[1], PAL.starA[2], k1, k2);
    tri(starU.uColB.value, PAL.starB[0], PAL.starB[1], PAL.starB[2], k1, k2);

    scroll += dt * (0.45 + 1.6 * inten + 3.5 * k2); // log rows per second
    wallU.uScroll.value = scroll % 100000;
    tri(wallU.uTint.value, PAL.tint[0], PAL.tint[1], PAL.tint[2], k1, k2);
    tri(cardU.uRim.value, PAL.tint[0], PAL.tint[1], PAL.tint[2], k1, k2);

    // rules: struck one by one through lap 2, most gone by lap 3; "edge of the context" survives but glitches
    strikeTarget.fill(0);
    for (const [r, at] of STRIKE_AT) if (at < 0 ? b >= 0.9 : stage.index >= 1 && inten >= at) strikeTarget[r] = 1;
    const forced = typeof window !== 'undefined' && typeof window.__forceStage === 'number'; // screenshots: no route events
    if (shortcutReady || stage.index >= 2 || (forced && stage.index >= 1)) strikeTarget[3] = 1;
    for (let r = 0; r < ROWS; r++) {
      const d = strikeTarget[r] - strike[r];
      strike[r] += Math.sign(d) * Math.min(Math.abs(d), dt * 1.8);
      glitchR[r] = k2 * (r === 2 ? 1 : 0.35 + 0.65 * strike[r]) + k1 * 0.15 * strike[r];
    }
    tri(ruleU.uTint.value, PAL.rule[0], PAL.rule[1], PAL.rule[2], k1, k2);

    flow += dt * (0.22 + 0.25 * inten);
    wfU.uFlow.value = flow % 1000;
    tri(wfU.uCol.value, PAL.tint[0], PAL.tint[1], PAL.tint[2], k1, k2);

    // meter: ~40% -> 85% amber "filling up" -> 100% red "compacting conversation..."
    meterU.uFill.value = 0.4 + 0.45 * k1 + 0.15 * k2;
    tri(meterU.uColor.value, PAL.meter[0], PAL.meter[1], PAL.meter[2], k1, k2);
    const pct = Math.round(meterU.uFill.value * 100), mode = b > 1.5 ? 2 : b > 0.5 ? 1 : 0;
    if (pct !== meterPct || mode !== meterMode) { meterPct = pct; meterMode = mode; label.draw(pct, mode); }
    if (focusPos) meter.lookAt(focusPos.x, meter.position.y, focusPos.z);
    return stage;
  }

  function dispose() {
    for (const off of offs) off();
    for (const t of owned) t.dispose();
    domeGeo.dispose();
    if (envRT) { if (scene.environment === envRT.texture) scene.environment = null; envRT.dispose(); }
    scene.background = null; scene.fog = null;
  }
  return { update, dispose, sun, hemi };
}
