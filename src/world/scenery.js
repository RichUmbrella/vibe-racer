// Instanced, animated scenery placed from the centerline + terrain (no layout-specific coordinates):
// lollipop trees, palms, bushes, flower patches, rocks, picket fences, grandstands with a bouncing crowd, waving flags
// and feather banners on the straights, spinning sponsor boards, windmills, balloons, blimps, birds, butterflies,
// boats, jumping fish, a lighthouse, fireworks over the start and a sparkly rainbow arch over the finish line.
// Every prop type is one InstancedMesh / merged mesh so the scenery costs ~30 draw calls.
import * as THREE from 'three';
import { assetGeometry } from '../assets.js';
const lagoon = (name) => assetGeometry('lagoon', name);
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, noise2 } from './noise.js';
import { srgb, skyPalette } from './sky.js';
import { SUNNY_COVE } from './themes.js';
import { sponsorAtlas, SPONSORS, SPONSOR_ROWS } from './textures.js';
import { CHARACTERS } from '../data.js';
import { mascotGeometry, simplifyMascot } from './mascotBake.js';

// Adds a per-vertex colour attribute (optionally from a function of the vertex) and strips uv for merging.
function paint(geo, color, fn) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const p = g.attributes.position, arr = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    c.copy(color);
    if (fn) fn(c, p.getX(i), p.getY(i), p.getZ(i), i);
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

const std = (opts = {}) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0, ...opts });

// Scenery material with per-pixel surface detail from 3D value noise in object space (no textures, no extra geometry):
//   leaf  - light/dark leaf clumps on green parts (canopies read as masses of leaves)
//   rock  - grain, dark cracks and moss on upward faces
//   paint - light weathering, plus contact shading toward the base (props standing on the ground)
//   cloth - soft weathering only (things in the sky or on water)
const DETAIL_GLSL = /* glsl */`
  float dHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float dNoise(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(dHash(i), dHash(i + vec3(1, 0, 0)), f.x), mix(dHash(i + vec3(0, 1, 0)), dHash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(dHash(i + vec3(0, 0, 1)), dHash(i + vec3(1, 0, 1)), f.x), mix(dHash(i + vec3(0, 1, 1)), dHash(i + vec3(1, 1, 1)), f.x), f.y), f.z); }`;
const DETAIL = {
  leaf: `float leafy = smoothstep(0.03, 0.2, diffuseColor.g - max(diffuseColor.r, diffuseColor.b));
    float n = dNoise(vDetP * 3.4) * 0.6 + dNoise(vDetP * 9.0 + 5.0) * 0.4;
    diffuseColor.rgb *= mix(1.0, mix(0.6, 1.25, smoothstep(0.3, 0.75, n)), leafy);`,
  rock: `float n = dNoise(vDetP * 2.2) * 0.5 + dNoise(vDetP * 6.5 + 3.0) * 0.3 + dNoise(vDetP * 19.0) * 0.2;
    float crack = (1.0 - smoothstep(0.0, 0.03, abs(dNoise(vDetP * 3.1 + 9.0) - 0.5))) * smoothstep(0.5, 0.65, dNoise(vDetP * 1.3 + 40.0)); // broken, not contour-like
    diffuseColor.rgb *= mix(0.72, 1.14, n) * (1.0 - crack * 0.45);
    float moss = smoothstep(0.75, 0.95, vDetN.y) * smoothstep(0.58, 0.78, dNoise(vDetP * 4.0 + 17.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.36, 0.1) * (0.8 + 0.4 * n), moss * 0.55);`,
  paint: `float n = dNoise(vDetP * 5.0) * 0.6 + dNoise(vDetP * 23.0) * 0.4;
    diffuseColor.rgb *= (0.9 + 0.13 * n) * mix(0.62, 1.0, smoothstep(0.0, 1.3, vDetP.y));`,
  cloth: `diffuseColor.rgb *= 0.93 + 0.1 * dNoise(vDetP * 4.0);`,
};
function detailMat(kind, opts = {}) {
  const m = std(opts);
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = 'varying vec3 vDetP;\nvarying vec3 vDetN;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vDetP = position; vDetN = normal;');
    sh.fragmentShader = 'varying vec3 vDetP;\nvarying vec3 vDetN;\n' + DETAIL_GLSL + '\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>\n  { ${DETAIL[kind]} }`);
  };
  m.customProgramCacheKey = () => `detail-${kind}-${m.side}-${m.vertexColors}`;
  return m;
}
const foliage = (opts) => detailMat('leaf', opts);

function instanced(geo, mat, count, { cast = false, receive = true, moving = false } = {}) {
  const m = new THREE.InstancedMesh(geo, mat, count);
  m.castShadow = cast; m.receiveShadow = receive;
  if (moving) m.frustumCulled = false; // instances move far from the bounds computed at first render
  return m;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler(), _c = new THREE.Color();
const X_AXIS = new THREE.Vector3(1, 0, 0), Y_AXIS = new THREE.Vector3(0, 1, 0);
function setInst(mesh, i, x, y, z, ry, sx, sy = sx, sz = sx, rx = 0, rz = 0) {
  _q.setFromEuler(_e.set(rx, ry, rz));
  _m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
  mesh.setMatrixAt(i, _m);
}

// Cloth that waves in the wind: local +x runs from the pole (fx 0) to the free edge (fx 1).
function clothMaterial(time, width, amp) {
  const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.65 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFlagTime = time;
    shader.vertexShader = 'uniform float uFlagTime;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float fph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.21;
      float fx = clamp(position.x / ${width.toFixed(3)}, 0.0, 1.0);
      transformed.z += sin(position.x * ${(5.8 / width).toFixed(3)} + position.y * 0.4 - uFlagTime * 7.0 + fph) * ${amp.toFixed(3)} * fx;
      transformed.y += sin(position.x * 1.7 - uFlagTime * 5.0 + fph) * 0.06 * fx;`);
  };
  mat.customProgramCacheKey = () => `cloth${width}_${amp}`; // the closure source is shared, the numbers are not
  return mat;
}

// Pastel-toy tree: S-bent bark-streaked trunk with root flare and forked branches, a lumpy canopy of big leaf masses
// (each tone-shifted a little) studded with small leaf puffs, and a few apples.
function treeGeometry() { return lagoon('Orchard'); } // modelled in Blender (studio/packs/lagoon.py)

// Tall pine: five jagged cone tiers with drooping skirts, needle streaks, a ragged trunk and a spire tip.
function pineGeometry() { return lagoon('Spruce'); } // modelled in Blender (studio/packs/lagoon.py)

function palmGeometry() { return lagoon('Palm'); } // modelled in Blender (studio/packs/lagoon.py)

// A clump of 7 bent grass blades (3 triangles each), dark at the root and sunlit at the tip; normals point up for soft shading.
// Each blade gets its own shade (some yellower, some bluer) so clumps don't read as one flat colour.
function tuftGeometry(rand) { return lagoon('Grass'); } // modelled in Blender (studio/packs/lagoon.py)

// Leafy mound of tone-shifted blobs dotted with little white and pink blossoms.
function bushGeometry() { return lagoon('Shrub'); } // modelled in Blender (studio/packs/lagoon.py)

// A little meadow patch: daisies (6 cupped petals round a domed eye) and tulip cups on stems with two leaves.
// Petals take the instance tint: pale at the base, richer toward the tip.
function flowerPatchGeometry(rand) { return lagoon('Posies'); } // modelled in Blender (studio/packs/lagoon.py)

// Boulder: noisy blob chiselled by a handful of planes into flat facets (creased normals keep the edges crisp), with
// darker strata, a dusty base and a lighter weathered top. Moss and cracks come from the 'rock' detail shader.
function rockGeometry(seed) { return lagoon('Basalt'); } // modelled in Blender (studio/packs/lagoon.py)

function fenceGeometry() { return lagoon('Fence'); } // modelled in Blender (studio/packs/lagoon.py)

function windmillGeometries() { return [lagoon('Mill'), lagoon('Rotor')]; } // modelled in Blender (studio/packs/lagoon.py)

function balloonGeometries() { return lagoon('Balloon'); } // modelled in Blender (studio/packs/lagoon.py)

function blimpGeometry() { return lagoon('Airship'); } // modelled in Blender (studio/packs/lagoon.py)

// Gull: slim body and head with a yellow beak, gull-winged (bent at the wrist) grey wings with black tips, a fan tail.
// The flap animates by scaling y, so wing tips swing through the body plane.
function birdGeometry() { return lagoon('Gull'); } // modelled in Blender (studio/packs/lagoon.py)

// Butterfly: rounded fore and hind wings (fans) with dark borders and pale spots over the instance tint, and a dark body.
function butterflyGeometry() { return lagoon('Butterfly'); } // modelled in Blender (studio/packs/lagoon.py)

function boatGeometry() { return lagoon('Skiff'); } // modelled in Blender (studio/packs/lagoon.py)

// Clownfish: orange body with white bands edged in black, a notched tail, dorsal and side fins and eyes.
function fishGeometry() { return lagoon('Koi'); } // modelled in Blender (studio/packs/lagoon.py)


// Lighthouse on a rocky foot: striped tower with a door and spiral windows, a gallery with railing, a glazed lantern
// room (its glass is a separate glowing mesh), a domed cap with vent ball and lightning rod, and the keeper's cottage.
function lighthouse(pos) { // modelled in Blender (studio/packs/lagoon.py)
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(lagoon('Beacon'), std({ roughness: 0.55, side: THREE.DoubleSide }));
  mesh.castShadow = true; mesh.receiveShadow = true;
  // lantern glass: warm emissive cylinder (blooms) inside the lamp bars
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(1.68, 1.68, 2.5, 16), new THREE.MeshStandardMaterial({ color: 0xfff4c0, emissive: 0xffd890, emissiveIntensity: 1.4, roughness: 0.15 }));
  lamp.position.y = 22.6;
  group.add(mesh, lamp);
  group.position.copy(pos);
  return group;
}

function fireworks(rand) {
  const SLOTS = 5, PER = 150, n = SLOTS * PER;
  const dir = new Float32Array(n * 3), slot = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const u = rand() * 2 - 1, a = rand() * Math.PI * 2, r = Math.sqrt(1 - u * u), sp = 0.75 + rand() * 0.25;
    dir.set([Math.cos(a) * r * sp, u * sp, Math.sin(a) * r * sp], i * 3);
    slot[i] = Math.floor(i / PER);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  geo.setAttribute('aDir', new THREE.BufferAttribute(dir, 3));
  geo.setAttribute('aSlot', new THREE.BufferAttribute(slot, 1));
  const uniforms = {
    uTime: { value: 0 },
    uOrigin: { value: Array.from({ length: SLOTS }, () => new THREE.Vector3()) },
    uStart: { value: new Array(SLOTS).fill(-100) },
    uColor: { value: Array.from({ length: SLOTS }, () => new THREE.Color()) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      attribute vec3 aDir; attribute float aSlot;
      uniform vec3 uOrigin[${SLOTS}]; uniform float uStart[${SLOTS}]; uniform vec3 uColor[${SLOTS}]; uniform float uTime;
      varying vec3 vCol; varying float vA;
      void main() {
        int s = int(aSlot + 0.5);
        float age = uTime - uStart[s];
        vec3 p = uOrigin[s] + aDir * 20.0 * (1.0 - exp(-age * 2.4)) - vec3(0.0, 2.2 * age * age, 0.0);
        vA = (age < 0.0 || age > 2.2) ? 0.0 : 1.0 - age / 2.2;
        vCol = uColor[s] * (1.0 + 3.0 * exp(-age * 5.0)) * (0.6 + 0.4 * sin(uTime * 28.0 + aDir.x * 60.0));
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = vA > 0.0 ? 420.0 * (0.5 + 0.6 * vA) / -mv.z : 0.0;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vCol; varying float vA;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        gl_FragColor = vec4(vCol * 2.2 * (1.0 - d * 2.0) * vA, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return { pts, uniforms, SLOTS };
}

// Half-torus rainbow arch with twinkling glitter (shader-lit so it stays vivid and blooms only at the sparkles).
function rainbowArch(radius, sunDir) {
  const geo = new THREE.TorusGeometry(radius, 0.9, 12, 72, Math.PI);
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uSun: { value: sunDir.clone() } }]),
    fog: true,
    vertexShader: /* glsl */`
      varying vec2 vUv; varying vec3 vN;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv; vN = normalize(mat3(modelMatrix) * normal);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      varying vec2 vUv; varying vec3 vN;
      uniform float uTime; uniform vec3 uSun;
      #include <fog_pars_fragment>
      vec3 hue(float h) { return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      void main() {
        vec3 base = hue(fract(vUv.x * 1.5 - uTime * 0.12));
        base = mix(base, vec3(1.0), 0.12);
        float lit = 0.6 + 0.45 * max(dot(normalize(vN), uSun), 0.0);
        vec3 col = base * base * lit * 0.85;
        // round glitter dots, one per ~0.2 m cell, each twinkling on its own phase
        vec2 gp = vec2(vUv.x * 400.0, vUv.y * 30.0);
        float g = h21(floor(gp));
        float dotMask = 1.0 - smoothstep(0.08, 0.3, length(fract(gp) - 0.5));
        float tw = pow(0.5 + 0.5 * sin(uTime * 4.0 + g * 80.0), 16.0) * step(0.6, g) * dotMask;
        col += vec3(1.0, 0.97, 0.85) * tw * 3.5;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  return mesh;
}

export function createScenery(scene, track, terrain, bridge, renderer, theme = SUNNY_COVE) {
  const P = theme.props;
  const rand = mulberry32(1337);
  const L = terrain.layout;
  const { heightAt, distAt } = terrain;
  const S = track.samples, N = S.length, ds = track.ds;
  const sunDir = skyPalette(theme).sunDir;
  const slopeAt = (x, z) => Math.hypot(heightAt(x + 2, z) - heightAt(x - 2, z), heightAt(x, z + 2) - heightAt(x, z - 2)) / 4;
  const animated = [];
  const counts = {};
  const add = (name, mesh, n = 1) => { counts[name] = n; mesh.name = name; if (n > 0) scene.add(mesh); return mesh; };
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const [b0, b1] = bridge;
  const onBridge = (i) => i > b0 - 30 && i < b1 + 30;

  function scatter(count, accept, spread = 700) {
    const out = [];
    for (let tries = 0; tries < count * 40 && out.length < count; tries++) {
      const x = L.center.x + (rand() * 2 - 1) * spread, z = L.center.y + (rand() * 2 - 1) * spread;
      const h = heightAt(x, z), d = distAt(x, z);
      if (accept(x, z, h, d)) out.push([x, h, z]);
    }
    return out;
  }
  const nearLighthouse = (x, z) => P.lighthouse && Math.hypot(x - L.lighthouse.x, z - L.lighthouse.z) < 18;
  // keep the start/finish area clear for grandstands
  const s0 = S[0];
  const startFrame = (x, z) => {
    const dx = x - s0.pos.x, dz = z - s0.pos.z;
    return [dx * s0.tangent.x + dz * s0.tangent.z, dx * s0.right.x + dz * s0.right.z];
  };
  const nearStart = (x, z) => { const [a, l] = startFrame(x, z); return a > -70 && a < 80 && Math.abs(l) < 52; };
  const startIdx = (i) => { const a = ((i + N / 2) % N) - N / 2; return a * ds > -60 && a * ds < 70; }; // near the line, either side

  // sample indices on straights (|curvature| small for > 70 units), away from the bridge and the start area
  const straight = [];
  {
    const flat = (i) => Math.abs(S[i].curvature) < 1 / 260;
    let i0 = 0; while (flat(i0) && i0 < N - 1) i0++;
    let run = [];
    for (let k = 1; k <= N; k++) {
      const i = (i0 + k) % N;
      if (flat(i)) run.push(i);
      else { if (run.length * ds > 70) straight.push(...run.slice(Math.round(12 / ds), -Math.round(12 / ds))); run = []; }
    }
    if (run.length * ds > 70) straight.push(...run);
  }
  const straightSpots = (spacing, offset) => {
    const q = (i) => Math.floor((i * ds + offset) / spacing); // one spot each time the distance crosses a multiple of spacing
    return straight.filter((i) => q(i) !== q(i - 1) && !onBridge(i) && !startIdx(i));
  };
  const side = (i, lat) => S[i].pos.clone().addScaledVector(S[i].right, lat);

  // --- spinning sponsor boards on the straights (placed first so trees can keep clear of them)
  const signSpots = [];
  if (P.signs) {
    const cand = straightSpots(30, 20);
    const stride = Math.max(1, Math.floor(cand.length / P.signs));
    for (let k = 0; k < cand.length && signSpots.length < P.signs; k += stride) {
      const i = cand[k], p = side(i, (signSpots.length % 2 ? -1 : 1) * 31);
      p.y = heightAt(p.x, p.z);
      signSpots.push(p);
    }
  }
  const clearOfSigns = (x, z) => signSpots.every((p) => Math.hypot(p.x - x, p.z - z) > 7);

  // --- lollipop trees
  const treePts = scatter(P.trees, (x, z, h, d) => d > 30 && h > 1.6 && slopeAt(x, z) < 0.5 && !nearLighthouse(x, z) && !nearStart(x, z) && clearOfSigns(x, z), 720);
  // round leafy trees, with a third of the spots (higher ground first) going to pines
  const pinePts = [], leafyPts = [];
  treePts.forEach((pt, i) => (i % 3 === 0 || pt[1] > 40 ? pinePts : leafyPts).push(pt));
  const trees = add('trees', instanced(treeGeometry(), foliage({ roughness: 0.7 }), leafyPts.length, { cast: true }), leafyPts.length);
  const pines = add('pines', instanced(pineGeometry(), foliage({ roughness: 0.75 }), pinePts.length, { cast: true }), pinePts.length);
  const treeTints = P.treeTints.map(srgb);
  leafyPts.forEach(([x, y, z], i) => {
    const s = 0.75 + rand() * 0.6;
    setInst(trees, i, x, y - 0.25, z, rand() * 6.28, s, s * (0.9 + rand() * 0.25), s);
    trees.setColorAt(i, pick(treeTints));
  });
  pinePts.forEach(([x, y, z], i) => {
    const s = 0.8 + rand() * 0.6;
    setInst(pines, i, x, y - 0.2, z, rand() * 6.28, s, s * (0.9 + rand() * 0.35), s);
    pines.setColorAt(i, pick(treeTints));
  });

  // --- palms: beaches, lagoon and coast
  const palmPts = scatter(P.palms, (x, z, h, d) => d > 28 && h > 0.8 && h < 9 && slopeAt(x, z) < 0.45 && !nearLighthouse(x, z) && !nearStart(x, z) && clearOfSigns(x, z), 720);
  const palms = add('palms', instanced(palmGeometry(), foliage({ side: THREE.DoubleSide }), palmPts.length, { cast: true }), palmPts.length);
  palmPts.forEach(([x, y, z], i) => { const s = 0.8 + rand() * 0.5; setInst(palms, i, x, y - 0.2, z, rand() * 6.28, s); });

  // --- bushes
  const bushPts = scatter(P.bushes, (x, z, h, d) => d > 25 && h > 0.6 && slopeAt(x, z) < 0.7 && !nearStart(x, z), 760);
  const bushes = add('bushes', instanced(bushGeometry(), foliage({ roughness: 0.85 }), bushPts.length), bushPts.length);
  bushPts.forEach(([x, y, z], i) => {
    const s = 0.8 + rand() * 1.1;
    setInst(bushes, i, x, y - 0.15, z, rand() * 6.28, s, s * (0.8 + rand() * 0.3), s);
    bushes.setColorAt(i, pick(treeTints));
  });

  // --- flower patches in clusters (meadows), butterflies flutter over some clusters
  const clusters = scatter(P.flowerClusters, (x, z, h, d) => d > 27 && d < 260 && h > 2 && slopeAt(x, z) < 0.3 && !nearStart(x, z), 650);
  const flowerPts = [];
  for (const [cx, , cz] of clusters) {
    const n = 10 + Math.floor(rand() * 9);
    for (let k = 0; k < n; k++) {
      const a = rand() * 6.28, r = Math.sqrt(rand()) * 7, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      if (distAt(x, z) > 24.5 && heightAt(x, z) > 1.5) flowerPts.push([x, heightAt(x, z), z]);
    }
  }
  const flowers = add('flowers', instanced(flowerPatchGeometry(rand), std({ roughness: 0.8, side: THREE.DoubleSide }), flowerPts.length), flowerPts.length);
  const flowerC = P.flowerColors.map(srgb);
  flowerPts.forEach(([x, y, z], i) => { setInst(flowers, i, x, y, z, rand() * 6.28, 0.8 + rand() * 0.5); flowers.setColorAt(i, pick(flowerC)); });

  // --- grass tufts: dense blades over the verges, in 64 m tiles so off-screen tiles cull; sway in the wind, shrink away past ~120 m
  if (P.grassTufts) {
    const TILE = 64, tiles = new Map(), gc = new THREE.Color();
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const smp of S) { x0 = Math.min(x0, smp.pos.x); x1 = Math.max(x1, smp.pos.x); z0 = Math.min(z0, smp.pos.z); z1 = Math.max(z1, smp.pos.z); }
    for (let tries = 0, n = 0; tries < P.grassTufts * 6 && n < P.grassTufts; tries++) {
      const x = x0 - 130 + rand() * (x1 - x0 + 260), z = z0 - 130 + rand() * (z1 - z0 + 260), d = distAt(x, z);
      if (d < 24.5 || d > 130 || rand() > (d < 60 ? 1 : 0.45)) continue; // denser close to the road
      const h = heightAt(x, z);
      if (h < 4.2 || slopeAt(x, z) > 0.6 || nearStart(x, z) || nearLighthouse(x, z)) continue;
      const key = `${Math.floor(x / TILE)},${Math.floor(z / TILE)}`;
      if (!tiles.has(key)) tiles.set(key, []);
      tiles.get(key).push([x, h, z]); n++;
    }
    const tuftGeo = tuftGeometry(rand), grassTime = { value: 0 };
    animated.push((t) => { grassTime.value = t; });
    const grassMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 });
    grassMat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = grassTime;
      sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 iw = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float sway = sin(uTime * 1.7 + iw.x * 0.15 + iw.z * 0.11) * 0.6 + sin(uTime * 3.3 + iw.x * 0.43 - iw.z * 0.2) * 0.25;
        transformed.xz += vec2(0.14, 0.09) * sway * position.y * position.y;
        transformed *= 1.0 - smoothstep(95.0, 135.0, distance(iw.xz, cameraPosition.xz));`);
    };
    let total = 0;
    for (const pts of tiles.values()) {
      const tm = instanced(tuftGeo, grassMat, pts.length);
      pts.forEach(([x, y, z], i) => {
        const sc = 0.75 + rand() * 0.7;
        setInst(tm, i, x, y - 0.05, z, rand() * 6.28, sc, sc * (0.8 + rand() * 0.5), sc);
        tm.setColorAt(i, terrain.colorAt(x, z, gc).multiplyScalar(0.82 + rand() * 0.3));
      });
      tm.computeBoundingSphere();
      scene.add(tm); total += pts.length;
    }
    counts.grassTufts = total;
  }

  // --- rounded boulders
  const rockPts = scatter(P.rocks, (x, z, h, d) => d > 27 && h > -2 && !nearLighthouse(x, z) && !nearStart(x, z) && clearOfSigns(x, z), 800);
  const rocks = add('rocks', instanced(rockGeometry(1.3), detailMat('rock', { roughness: 0.9 }), rockPts.length, { cast: true }), rockPts.length);
  const rockC = P.rockColors.map(srgb);
  rockPts.forEach(([x, y, z], i) => {
    const d = distAt(x, z), s = Math.min(1 + rand() * 2.2, Math.max(1, (d - 24) * 0.4));
    setInst(rocks, i, x, y - s * 0.3, z, rand() * 6.28, s * (0.9 + rand() * 0.5), s * (0.6 + rand() * 0.4), s * (0.9 + rand() * 0.5), rand() * 0.3, rand() * 0.3);
    rocks.setColorAt(i, pick(rockC));
  });

  // --- white picket fences in stretches beside the road (where the ground beside the road is level)
  const fenceSpots = [];
  if (P.fences) {
    const step = Math.round(4 / ds);
    for (let i = 0; i < N; i += step) {
      if (onBridge(i) || startIdx(i) || noise2(i * 0.004, 7.7) < 0.52) continue;
      for (const sd of [1, -1]) {
        const p = side(i, sd * 25.5), y = heightAt(p.x, p.z);
        if (Math.abs(y - S[i].pos.y) > 3 || slopeAt(p.x, p.z) > 0.3 || !clearOfSigns(p.x, p.z)) continue;
        fenceSpots.push([p.x, y, p.z, Math.atan2(S[i].tangent.x, S[i].tangent.z) + Math.PI / 2]);
      }
    }
  }
  const fences = add('fences', instanced(fenceGeometry(), detailMat('paint', { roughness: 0.6 }), fenceSpots.length), fenceSpots.length);
  fenceSpots.forEach(([x, y, z, ry], i) => setInst(fences, i, x, y - 0.1, z, ry, 1));

  // --- grandstands + crowd on both sides of the start straight
  const f = s0.tangent.clone().setY(0).normalize(), r = s0.right;
  const standParts = [], crowdSpots = [];
  const TIERS = 6;
  for (const sd of [1, -1]) {
    const len = sd > 0 ? 84 : 56, mid = sd > 0 ? 6 : 0, lat0 = 26;
    for (let t = 0; t < TIERS; t++) {
      const hh = 0.8 + t * 0.9; // tiers extend 3 units below grade so uneven ground never shows a gap
      const stepG = new THREE.BoxGeometry(len, hh + 3, 1.8).translate(0, (hh + 3) / 2 - 3, 0);
      standParts.push({ g: paint(stepG, srgb(t % 2 ? 0xeef2f8 : 0xd6dee9)), lat: sd * (lat0 + t * 1.8), mid, y: 0 });
      for (let k = 0; k < len - 2; k += 1.1) crowdSpots.push({ along: mid - len / 2 + 1 + k + (rand() - 0.5) * 0.4, lat: sd * (lat0 + t * 1.8), y: 0.8 + t * 0.9 });
    }
    standParts.push({ g: paint(new THREE.BoxGeometry(len, 12, 0.6).translate(0, 3, 0), srgb(sd > 0 ? 0x1f6bff : 0xff3b5c)), lat: sd * (lat0 + TIERS * 1.8), mid, y: 0 });
    standParts.push({ g: paint(new THREE.BoxGeometry(len + 2, 0.4, TIERS * 1.8 + 3), srgb(0xffffff), (c, x) => { if (Math.floor((x + 200) / 4) % 2) c.copy(srgb(sd > 0 ? 0xff3b5c : 0x1f9bff)); }), lat: sd * (lat0 + TIERS * 0.9), mid, y: 10.2 });
    const team = srgb(sd > 0 ? 0x1f6bff : 0xff3b5c), steel = srgb(0xf4f4f4), depth = TIERS * 1.8;
    // columns with base plates, roof beams running back to the rear wall, diagonal braces
    for (let k = -len / 2; k <= len / 2; k += len / 4) {
      standParts.push({ g: paint(new THREE.CylinderGeometry(0.22, 0.26, 10.2, 8).translate(0, 5.1, 0), steel), lat: sd * (lat0 - 1.2), mid: mid + k, y: 0 });
      standParts.push({ g: paint(new THREE.BoxGeometry(0.8, 0.2, 0.8).translate(0, 0.1, 0), srgb(0x9aa0aa)), lat: sd * (lat0 - 1.2), mid: mid + k, y: 0 });
      standParts.push({ g: paint(new THREE.BoxGeometry(0.3, 0.35, depth + 2.4), steel), lat: sd * (lat0 + depth / 2 - 0.4), mid: mid + k, y: 9.95 });
      standParts.push({ g: paint(new THREE.BoxGeometry(0.16, 0.16, 5.2).rotateX(sd * 0.75), steel), lat: sd * (lat0 + depth - 2.4), mid: mid + k, y: 8.1 });
    }
    // front wall: red/white checker band, railing posts and a top rail
    standParts.push({ g: paint(new THREE.BoxGeometry(len, 1.9, 0.3).translate(0, -0.05, 0), srgb(0xffffff), (c, x, y) => { if ((Math.floor((x + 200) / 1.2) + Math.floor((y + 10) / 0.6)) % 2) c.copy(team); }), lat: sd * (lat0 - 1.05), mid, y: 0 });
    for (let k = -len / 2; k <= len / 2; k += 2) standParts.push({ g: paint(new THREE.BoxGeometry(0.07, 0.8, 0.07).translate(0, 1.3, 0), steel), lat: sd * (lat0 - 1.05), mid: mid + k, y: 0 });
    standParts.push({ g: paint(new THREE.BoxGeometry(len, 0.08, 0.1).translate(0, 1.72, 0), steel), lat: sd * (lat0 - 1.05), mid, y: 0 });
    // seat backs along the back of every tier, plus stair aisles every 14 m
    for (let t = 0; t < TIERS; t++) {
      const hh = 0.8 + t * 0.9;
      standParts.push({ g: paint(new THREE.BoxGeometry(len, 0.45, 0.22).translate(0, hh + 0.22, 0), srgb(t % 2 ? 0xffd21a : 0xffffff), (c, x) => { if ((x + 200) % 0.9 < 0.08) c.multiplyScalar(0.55); }), lat: sd * (lat0 + t * 1.8 + 0.72), mid, y: 0 });
      for (let k = -len / 2 + 7; k < len / 2; k += 14) standParts.push({ g: paint(new THREE.BoxGeometry(1.3, 0.08, 1.8).translate(0, hh + 0.04, 0), srgb(0xb8c0cc)), lat: sd * (lat0 + t * 1.8), mid: mid + k, y: 0 });
    }
    // end walls
    for (const e of [-1, 1]) standParts.push({ g: paint(new THREE.BoxGeometry(0.4, 13, depth + 1.2).translate(e * (len / 2 + 0.2), 3.5, 0), team, (c, x, y) => c.multiplyScalar(y > 8 ? 0.85 : 1)), lat: sd * (lat0 + depth / 2 - 0.9), mid, y: 0 });
  }
  const alongM = new THREE.Matrix4().makeBasis(f, new THREE.Vector3(0, 1, 0), r); // local x runs along the track
  const standGeos = standParts.map(({ g, lat, mid, y }) => {
    g.applyMatrix4(alongM);
    const p = s0.pos.clone().addScaledVector(f, mid).addScaledVector(r, lat);
    return g.translate(p.x, p.y - 0.4 + y, p.z);
  });
  const stands = add('stands', new THREE.Mesh(mergeGeometries(standGeos.map((g) => (g.index ? g.toNonIndexed() : g))), detailMat('cloth', { roughness: 0.6 })));
  stands.castShadow = true; stands.receiveShadow = true;

  // fans are mini "sub agents": one baked mascot per racer, one InstancedMesh per species, smarter models stand bigger
  const fanKinds = CHARACTERS.map((ch) => ({ ch, n: 0 }));
  const crowdBase = crowdSpots.map((c) => {
    const p = s0.pos.clone().addScaledVector(f, c.along).addScaledVector(r, c.lat), sd = Math.sign(c.lat);
    const kind = pick(fanKinds), s = 0.9 * (0.8 + 0.08 * kind.ch.smarts) * (0.94 + rand() * 0.12);
    return { kind, i: kind.n++, x: p.x, y: p.y - 0.4 + c.y, z: p.z, ry: Math.atan2(-sd * r.x, -sd * r.z), ph: rand() * 6.28, sp: 5 + rand() * 4, s };
  });
  const fanMat = std({ roughness: 0.45 });
  for (const k of fanKinds) {
    k.mesh = add(`crowd-${k.ch.id}`, instanced(mascotGeometry(k.ch), fanMat, k.n), k.n);
    // ~760 fans at up to 30k tris each was ~8M triangles: swap in a ~1/8-poly version once it is ready (full mesh stays if it fails)
    simplifyMascot(k.mesh, 0.88, 'crowd');
  }
  animated.push((t) => {
    crowdBase.forEach((c) => {
      const b = Math.max(0, Math.sin(t * c.sp + c.ph));
      setInst(c.kind.mesh, c.i, c.x, c.y + b * 0.45, c.z, c.ry, c.s, c.s * (0.92 + b * 0.1), c.s, 0, Math.sin(t * c.sp * 0.5 + c.ph) * 0.12);
    });
    for (const k of fanKinds) k.mesh.instanceMatrix.needsUpdate = true;
  });

  // --- poles (flags, banners, signs share one mesh), waving flags and feather banners on the straights
  const flagTime = { value: 0 };
  animated.push((t) => { flagTime.value = t; });
  const poleList = []; // [x, y, z, height, radius]
  const flagSpots = P.flags ? straightSpots(24, 0).flatMap((i) => [side(i, 20.6), side(i, -20.6)]) : [];
  const bannerSpots = P.banners ? straightSpots(24, 12).flatMap((i) => [[side(i, 21.4), i, 1], [side(i, -21.4), i, -1]]) : [];
  const flagC = P.flagColors.map(srgb);
  const cloth = new THREE.PlaneGeometry(2.4, 1.4, 10, 1).translate(1.2, 6.2, 0);
  const flags = add('flags', instanced(cloth, clothMaterial(flagTime, 2.4, 0.22), flagSpots.length), flagSpots.length);
  const wind = new THREE.Vector3(-sunDir.x, 0, -sunDir.z).normalize(); // flags stream away from the sun
  const windYaw = Math.atan2(-wind.z, wind.x); // local +x (cloth) points downwind
  flagSpots.forEach((p, i) => {
    poleList.push([p.x, p.y - 0.3, p.z, 7, 1]);
    setInst(flags, i, p.x, p.y - 0.3, p.z, windYaw, 1);
    flags.setColorAt(i, flagC[i % flagC.length]);
  });
  const feather = new THREE.PlaneGeometry(1.15, 4.2, 3, 8).translate(0.6, 3.6, 0);
  const banners = add('banners', instanced(feather, clothMaterial(flagTime, 1.15, 0.1), bannerSpots.length), bannerSpots.length);
  bannerSpots.forEach(([p, i, sd], k) => {
    const o = S[i].right.clone().multiplyScalar(sd); // cloth extends away from the road, face toward oncoming karts
    poleList.push([p.x, p.y - 0.3, p.z, 5.9, 0.8]);
    setInst(banners, k, p.x, p.y - 0.3, p.z, Math.atan2(-o.z, o.x), 1);
    banners.setColorAt(k, flagC[(k + 2) % flagC.length]);
  });
  signSpots.forEach((p) => poleList.push([p.x, p.y - 0.2, p.z, 5.2, 2.6]));
  const poleGeo = new THREE.CylinderGeometry(0.08, 0.1, 1, 6).translate(0, 0.5, 0);
  const poles = add('poles', instanced(poleGeo, new THREE.MeshStandardMaterial({ color: 0xf0f0f0, metalness: 0.3, roughness: 0.4 }), poleList.length), poleList.length);
  poleList.forEach(([x, y, z, h, rr], i) => setInst(poles, i, x, y, z, 0, rr, h, rr));

  // sponsor boards spin on their poles; aTile picks the logo from the atlas per instance
  if (signSpots.length) {
    const boardGeo = new THREE.BoxGeometry(7, 3.5, 0.3);
    const tiles = new Float32Array(signSpots.length * 2);
    signSpots.forEach((_, i) => { const k = i % SPONSORS.length; tiles[i * 2] = k % 2; tiles[i * 2 + 1] = SPONSOR_ROWS - 1 - Math.floor(k / 2); }); // every sign a different ad while signs <= ads
    boardGeo.setAttribute('aTile', new THREE.InstancedBufferAttribute(tiles, 2));
    const boardMat = new THREE.MeshStandardMaterial({ map: sponsorAtlas(renderer), roughness: 0.45 });
    boardMat.onBeforeCompile = (shader) => {
      shader.vertexShader = 'attribute vec2 aTile;\n' + shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>\n  vMapUv = (vMapUv + aTile) * vec2(0.5, ${(1 / SPONSOR_ROWS).toFixed(6)});`);
    };
    const boards = add('signs', instanced(boardGeo, boardMat, signSpots.length, { cast: true }), signSpots.length);
    const ph = signSpots.map(() => rand() * 6.28);
    animated.push((t) => {
      signSpots.forEach((p, i) => setInst(boards, i, p.x, p.y + 6.9, p.z, t * 0.7 + ph[i], 1));
      boards.instanceMatrix.needsUpdate = true;
    });
  } else counts.signs = 0;

  // --- windmills on hilltops, rotors facing the circuit
  const millPts = [];
  for (const c of scatter(P.windmills * 30, (x, z, h, d) => d > 90 && d < 420 && h > 16 && slopeAt(x, z) < 0.25, 800)) {
    if (millPts.length >= P.windmills) break;
    if (millPts.every((m) => Math.hypot(m[0] - c[0], m[2] - c[2]) > 140)) millPts.push(c);
  }
  const [towerG, rotorG] = windmillGeometries();
  const towers = add('windmills', instanced(towerG, detailMat('paint', { roughness: 0.6 }), millPts.length, { cast: true }), millPts.length);
  const rotors = instanced(rotorG, detailMat('cloth', { roughness: 0.7, side: THREE.DoubleSide }), millPts.length, { cast: true });
  if (millPts.length) scene.add(rotors);
  const mills = millPts.map(([x, y, z], i) => {
    const yaw = Math.atan2(L.center.x - x, L.center.y - z), s = 1.4 + rand() * 0.4;
    setInst(towers, i, x, y - 0.5, z, yaw, s);
    return { x: x + Math.sin(yaw) * 2.5 * s, y: y - 0.5 + 11.5 * s, z: z + Math.cos(yaw) * 2.5 * s, yaw, s, sp: 0.8 + rand() * 0.6 };
  });
  animated.push((t) => {
    mills.forEach((m, i) => setInst(rotors, i, m.x, m.y, m.z, m.yaw, m.s, m.s, m.s, 0, t * m.sp));
    rotors.instanceMatrix.needsUpdate = true;
  });

  // --- hot-air balloons drifting over the hills
  const balloons = add('balloons', instanced(balloonGeometries(), detailMat('cloth', { roughness: 0.55 }), P.balloons, { receive: false, moving: true }), P.balloons);
  const balC = [0xff3b3b, 0x1f9bff, 0xffc21a, 0x9a4aff, 0x14c86a, 0xff6ab0, 0xff8a1a, 0x30e0e0].map(srgb);
  const balData = [];
  for (let i = 0; i < P.balloons; i++) {
    const a = (i / P.balloons) * Math.PI * 2 + rand() * 0.5, rr = 240 + rand() * 260;
    const x = L.center.x + Math.cos(a) * rr, z = L.center.y + Math.sin(a) * rr;
    balData.push({ x, z, y: Math.max(heightAt(x, z), 10) + 55 + rand() * 70, ph: rand() * 6.28, s: 1.4 + rand() * 0.8 });
    balloons.setColorAt(i, balC[i % balC.length]);
  }
  animated.push((t) => {
    balData.forEach((b, i) => setInst(balloons, i, b.x + Math.sin(t * 0.03 + b.ph) * 30, b.y + Math.sin(t * 0.4 + b.ph) * 2.5, b.z + Math.cos(t * 0.025 + b.ph) * 30, t * 0.05 + b.ph, b.s));
    balloons.instanceMatrix.needsUpdate = true;
  });

  // --- blimps on wide slow circles
  const blimps = add('blimps', instanced(blimpGeometry(), detailMat('cloth', { roughness: 0.4 }), P.blimps, { receive: false, moving: true }), P.blimps);
  const blimpData = Array.from({ length: P.blimps }, (_, i) => ({ r: 420 + i * 160, y: 130 + i * 35, w: (i % 2 ? -1 : 1) * (0.012 + rand() * 0.006), ph: rand() * 6.28 }));
  blimpData.forEach((_, i) => blimps.setColorAt(i, i % 2 ? srgb(0xfff2a0) : new THREE.Color(1, 1, 1)));
  animated.push((t) => {
    blimpData.forEach((b, i) => {
      const a = t * b.w + b.ph, vx = -Math.sin(a) * Math.sign(b.w), vz = Math.cos(a) * Math.sign(b.w);
      setInst(blimps, i, L.center.x + Math.cos(a) * b.r, b.y + Math.sin(t * 0.3 + b.ph) * 3, L.center.y + Math.sin(a) * b.r, Math.atan2(vx, vz), 1, 1, 1, 0, Math.sin(t * 0.5 + b.ph) * 0.03);
    });
    blimps.instanceMatrix.needsUpdate = true;
  });

  // --- flocks of gulls circling over the coast and hills
  const PER_FLOCK = 10, birdN = P.flocks * PER_FLOCK;
  const birds = add('birds', instanced(birdGeometry(), std({ roughness: 0.8, side: THREE.DoubleSide }), birdN, { receive: false, moving: true }), birdN);
  const flockData = Array.from({ length: P.flocks }, (_, k) => {
    const x = L.minX + (L.maxX - L.minX) * (0.2 + 0.6 * rand()), z = k === 0 ? L.coastZ(x) - 30 : L.minZ + (L.maxZ - L.minZ) * rand();
    return { x, z, y: Math.max(heightAt(x, z), 0) + 40 + rand() * 25, R: 28 + rand() * 20, w: 0.25 + rand() * 0.15 };
  });
  const birdData = Array.from({ length: birdN }, (_, i) => ({ f: flockData[Math.floor(i / PER_FLOCK)], off: rand() * 6.28, dr: (rand() - 0.5) * 14, dy: (rand() - 0.5) * 8, ph: rand() * 6.28 }));
  animated.push((t) => {
    birdData.forEach((b, i) => {
      const a = t * b.f.w + b.off, R = b.f.R + b.dr;
      setInst(birds, i, b.f.x + Math.cos(a) * R, b.f.y + b.dy + Math.sin(t * 0.8 + b.ph) * 2, b.f.z + Math.sin(a) * R, Math.atan2(-Math.sin(a), Math.cos(a)), 1.5, 1.5 * Math.sin(t * 9 + b.ph), 1.5);
    });
    birds.instanceMatrix.needsUpdate = true;
  });

  // --- butterflies over the flower clusters nearest the road
  const flyHomes = clusters.slice().sort((a, b) => distAt(a[0], a[2]) - distAt(b[0], b[2])).slice(0, Math.ceil(P.butterflies / 3));
  const flyN = flyHomes.length ? P.butterflies : 0;
  const flies = add('butterflies', instanced(butterflyGeometry(), std({ roughness: 0.6, side: THREE.DoubleSide }), flyN, { receive: false, moving: true }), flyN);
  const flyData = Array.from({ length: flyN }, (_, i) => {
    flies.setColorAt(i, pick(flowerC));
    return { h: flyHomes[i % flyHomes.length], ph: rand() * 6.28, sp: 0.6 + rand() * 0.5 };
  });
  animated.push((t) => {
    flyData.forEach((b, i) => {
      const a = t * b.sp + b.ph;
      setInst(flies, i, b.h[0] + Math.sin(a) * 4, b.h[1] + 1.1 + Math.sin(a * 2.3) * 0.5, b.h[2] + Math.cos(a * 0.8 + b.ph) * 4, a + Math.PI / 2, 0.25 + 0.75 * Math.abs(Math.sin(t * 15 + b.ph)), 1, 1);
    });
    flies.instanceMatrix.needsUpdate = true;
  });

  // --- sailboats at sea and in the lagoon
  const boats = add('boats', instanced(boatGeometry(), detailMat('cloth', { roughness: 0.55, side: THREE.DoubleSide }), P.boats, { receive: false, moving: true }), P.boats);
  const boatData = Array.from({ length: P.boats }, (_, i) => {
    let x, z;
    if (i < 2) { x = L.lagoon.x + (rand() - 0.5) * 24; z = L.lagoon.z + (rand() - 0.5) * 24; } else { x = L.minX - 150 + rand() * (L.maxX - L.minX + 300); z = L.coastZ(x) - 90 - rand() * 380; }
    return { x, z, ry: rand() * 6.28, ph: rand() * 6.28, s: i < 2 ? 0.8 : 1.4 + rand() * 0.6 };
  });
  animated.push((t) => {
    boatData.forEach((b, i) => setInst(boats, i, b.x, 0.15 + Math.sin(t * 1.1 + b.ph) * 0.15, b.z, b.ry + Math.sin(t * 0.05 + b.ph) * 0.4, b.s, b.s, b.s,
      Math.sin(t * 0.9 + b.ph) * 0.06, Math.sin(t * 0.7 + b.ph * 2) * 0.08));
    boats.instanceMatrix.needsUpdate = true;
  });

  // --- fish leaping out of the cove beside the bridge
  const fish = add('fish', instanced(fishGeometry(), std({ roughness: 0.35 }), P.fish, { receive: false, moving: true }), P.fish);
  const bm = S[(b0 + b1) >> 1];
  const fishData = Array.from({ length: P.fish }, (_, i) => {
    const lat = (i % 2 ? 1 : -1) * (26 + rand() * 18), along = (rand() - 0.5) * (b1 - b0) * ds * 0.7;
    const p = bm.pos.clone().addScaledVector(bm.right, lat).addScaledVector(bm.tangent, along);
    return { x: p.x, z: p.z, period: 3 + rand() * 3, ph: rand() * 10, yaw: rand() * 6.28 };
  });
  animated.push((t) => {
    fishData.forEach((fd, i) => {
      const cyc = (t + fd.ph) / fd.period, u = (cyc % 1) * fd.period, J = 0.9;
      if (u > J || heightAt(fd.x, fd.z) > -1) { setInst(fish, i, fd.x, -5, fd.z, 0, 0.001); return; }
      const k = u / J, yaw = fd.yaw + Math.floor(cyc) * 2.4;
      setInst(fish, i, fd.x + Math.sin(yaw) * (k - 0.5) * 4, -0.3 + Math.sin(k * Math.PI) * 2.6, fd.z + Math.cos(yaw) * (k - 0.5) * 4, yaw, 1.6, 1.6, 1.6, -Math.cos(k * Math.PI) * 1.1);
    });
    fish.instanceMatrix.needsUpdate = true;
  });

  // --- lighthouse on the headland
  if (P.lighthouse) {
    const lhPos = L.lighthouse.clone(); lhPos.y = heightAt(lhPos.x, lhPos.z) - 0.5;
    scene.add(lighthouse(lhPos));
  }

  // --- sparkly rainbow arch just past the finish line
  const h0 = Math.atan2(s0.tangent.x, s0.tangent.z);
  const arch = add('arch', rainbowArch(23.5, sunDir));
  arch.position.copy(s0.pos).addScaledVector(f, 5).y -= 0.8;
  arch.rotation.y = h0;
  animated.push((t) => { arch.material.uniforms.uTime.value = t; });

  // --- fireworks above the start line every couple of seconds
  if (P.fireworks) {
    const fw = fireworks(rand);
    scene.add(fw.pts);
    const fwC = [[2.5, 0.5, 0.6], [0.5, 1.6, 2.6], [2.6, 2.0, 0.4], [1.8, 0.6, 2.6], [0.6, 2.5, 1.0], [2.6, 2.6, 2.6]];
    let next = 0, slotI = 0;
    animated.push((t) => {
      fw.uniforms.uTime.value = t;
      if (t < next - 10) next = t; // time restarted
      if (t >= next) {
        const o = s0.pos.clone().addScaledVector(f, -5 + rand() * 30).addScaledVector(r, (rand() - 0.5) * 50);
        o.y += 34 + rand() * 16;
        fw.uniforms.uOrigin.value[slotI].copy(o);
        fw.uniforms.uColor.value[slotI].setRGB(...pick(fwC));
        fw.uniforms.uStart.value[slotI] = t;
        slotI = (slotI + 1) % fw.SLOTS;
        next = t + 0.9 + rand() * 1.6;
      }
    });
  }
  counts.fireworks = P.fireworks ? 1 : 0;

  return {
    counts,
    update(t) { for (const fn of animated) fn(t); },
  };
}
