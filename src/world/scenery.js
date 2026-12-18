// Instanced, animated scenery placed from the centerline + terrain (no layout-specific coordinates):
// lollipop trees, palms, bushes, flower patches, rocks, picket fences, grandstands with a bouncing crowd, waving flags
// and feather banners on the straights, spinning sponsor boards, windmills, balloons, blimps, birds, butterflies,
// boats, jumping fish, a lighthouse, fireworks over the start and a sparkly rainbow arch over the finish line.
// Every prop type is one InstancedMesh / merged mesh so the scenery costs ~30 draw calls.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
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

// Smooth-shaded vertex-coloured blob (indexed sphere keeps shared normals).
function smoothPaint(geo, fn) {
  const g = geo.index ? geo : mergeVertices(geo);
  const p = g.attributes.position, arr = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    fn(c, p.getX(i), p.getY(i), p.getZ(i));
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute('uv');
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

// Lumpy leaf blob: subdivided sphere pushed in/out by noise, smooth normals, coloured by height, inner shade and leaf clumps.
function leafBlob(r, detail, [x, y, z], seed, dark, light, cy, ch) {
  const g = mergeVertices((() => { const s = new THREE.IcosahedronGeometry(r, detail); s.deleteAttribute('uv'); s.deleteAttribute('normal'); return s; })());
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    _p.fromBufferAttribute(p, i).divideScalar(r);
    const n = noise2(_p.x * 2.2 + seed, _p.z * 2.2 + _p.y * 1.7) * 0.28 + noise2(_p.x * 5 - seed, _p.y * 5 + _p.z * 3) * 0.1;
    _p.multiplyScalar(r * (0.86 + n)).add(_s.set(x, y, z));
    p.setXYZ(i, _p.x, _p.y, _p.z);
  }
  g.computeVertexNormals();
  return smoothPaint(g, (c, px, py, pz) => {
    const up = THREE.MathUtils.smoothstep(py, cy - ch * 0.5, cy + ch * 0.5);                        // sunlit crown, shaded belly
    const clump = noise2(px * 1.6 + seed * 3, pz * 1.6 + py * 1.3);                                  // light/dark leaf clumps
    c.copy(dark).lerp(light, Math.min(1, up * 0.85 + (clump - 0.5) * 0.5 + 0.1));
  }).toNonIndexed();
}

// Pastel-toy tree: S-bent bark-streaked trunk with root flare and forked branches, a lumpy canopy of big leaf masses
// (each tone-shifted a little) studded with small leaf puffs, and a few apples.
function treeGeometry() {
  const R = mulberry32(77);
  const bark = srgb(0x8f6034), barkDark = srgb(0x5a391c), barkLight = srgb(0xb08050);
  const tg = new THREE.CylinderGeometry(0.2, 0.42, 3.9, 10, 6).translate(0, 1.95, 0);
  const tp = tg.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const y = tp.getY(i), flare = 1 + Math.max(0, 0.6 - y) * 0.55;
    tp.setXYZ(i, tp.getX(i) * flare + Math.sin(y * 0.9) * 0.12, y, tp.getZ(i) * flare);
  }
  tg.computeVertexNormals();
  const barkPaint = (c, x, y, z) => {
    const s = noise2(Math.atan2(z, x) * 2.2, y * 0.7);                       // vertical bark streaks
    c.copy(bark).lerp(s > 0.5 ? barkLight : barkDark, Math.abs(s - 0.5) * 1.2).multiplyScalar(0.78 + 0.22 * Math.min(1, y / 3));
  };
  const parts = [paint(tg, bark, barkPaint)];
  for (let k = 0; k < 4; k++) { const a = k * 1.57 + 0.4; parts.push(paint(new THREE.ConeGeometry(0.2, 1.0, 6).rotateZ(1.15).rotateY(a).translate(Math.cos(a) * 0.4, 0.16, -Math.sin(a) * 0.4), bark, barkPaint)); }
  for (const [x, y, z, rz, ry, l] of [[0.62, 3.5, 0.2, -0.95, 0, 1.5], [-0.55, 3.8, -0.3, 0.85, 0.3, 1.4], [0.1, 3.7, -0.7, 0.8, 1.7, 1.2], [0.95, 4.1, 0.35, -0.4, 0, 0.8]])
    parts.push(paint(new THREE.CylinderGeometry(0.06, 0.13, l, 6).rotateZ(rz).rotateY(ry).translate(x, y, z), bark, barkPaint));
  const dark = srgb(0x2a8a32), light = srgb(0xa8ea5e);
  const shifted = (c, i) => c.clone().offsetHSL(((i * 0.37) % 1 - 0.5) * 0.06, 0, ((i * 0.61) % 1 - 0.5) * 0.08);
  const masses = [[2.0, 2, [0, 5.0, 0]], [1.55, 2, [1.25, 4.4, 0.5]], [1.45, 2, [-1.2, 4.6, -0.4]], [1.3, 1, [0.2, 4.3, -1.35]], [1.2, 1, [-0.3, 6.45, 0.3]], [1.1, 1, [-0.5, 4.15, 1.25]], [1.0, 1, [0.9, 5.9, -0.6]]];
  const blobs = masses.map(([r, d, at], i) => leafBlob(r, d, at, i * 7.3, shifted(dark, i), shifted(light, i), 5.0, 4.4));
  // small puffs on the canopy surface break up the silhouette
  for (let k = 0; k < 7; k++) {
    const [r, , [cx, cy, cz]] = masses[k % masses.length], a = R() * Math.PI * 2, el = 0.1 + R() * 0.9, rr = r * 0.95;
    blobs.push(leafBlob(0.5 + R() * 0.2, 1, [cx + Math.cos(a) * Math.cos(el) * rr, cy + Math.sin(el) * rr * 0.9, cz + Math.sin(a) * Math.cos(el) * rr], 50 + k * 3.1, shifted(dark, k + 3), shifted(light, k + 3), 5.0, 4.4));
  }
  const apple = srgb(0xe8323a);
  for (let k = 0; k < 6; k++) {
    const [r, , [cx, cy, cz]] = masses[k], a = R() * Math.PI * 2;
    parts.push(paint(new THREE.IcosahedronGeometry(0.15, 1).translate(cx + Math.cos(a) * r * 0.92, cy - 0.2 - R() * 0.4, cz + Math.sin(a) * r * 0.92), apple));
  }
  return mergeGeometries([...parts, ...blobs].map((g) => (g.index ? g.toNonIndexed() : g)));
}

// Tall pine: five jagged cone tiers with drooping skirts, needle streaks, a ragged trunk and a spire tip.
function pineGeometry() {
  const trunk = paint(new THREE.CylinderGeometry(0.14, 0.32, 2.6, 8, 2).translate(0, 1.3, 0), srgb(0x7a5030), (c, x, y, z) => c.multiplyScalar(0.75 + 0.35 * noise2(Math.atan2(z, x) * 2, y)));
  const dark = srgb(0x1a6234), light = srgb(0x6cc45a), J = 18;
  const tiers = [[2.4, 2.5, 2.5], [2.0, 2.3, 3.7], [1.6, 2.1, 4.8], [1.2, 1.9, 5.8], [0.8, 1.6, 6.8]].map(([r, h, y], t) => {
    const g = new THREE.ConeGeometry(r, h, J, 3, true);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const vy = p.getY(i);
      if (vy < -h * 0.49) { // jag the skirt edge and let alternate points droop
        const k = Math.round(Math.atan2(p.getZ(i), p.getX(i)) / (Math.PI / (J / 2))), f = k % 2 ? 1.13 : 0.88;
        p.setXYZ(i, p.getX(i) * f, vy - (k % 2 ? 0.28 : 0), p.getZ(i) * f);
      } else if (vy < h * 0.4) { const sag = 1 + 0.05 * Math.sin(Math.atan2(p.getZ(i), p.getX(i)) * 5 + t); p.setX(i, p.getX(i) * sag); p.setZ(i, p.getZ(i) * sag); }
    }
    g.translate(0, y, 0); g.computeVertexNormals();
    return paint(g, dark, (c, x, py, z) => {
      c.lerp(light, THREE.MathUtils.clamp((py - y + h / 2) / h * 0.8 + noise2(x * 2 + t, z * 2) * 0.3 - 0.1, 0, 1));
      c.multiplyScalar(0.9 + 0.16 * Math.sin(Math.atan2(z, x) * J * 0.5 + t)); // needle streaks between the droops
    });
  });
  const tip = paint(new THREE.ConeGeometry(0.22, 1.0, 6).translate(0, 8.0, 0), light);
  return mergeGeometries([trunk, ...tiers, tip]);
}

// One palm frond: a drooping rib with paired leaflets folded into a shallow V, dark at the base, yellowing to the tip.
function frondGeometry(L, droop, rise, segs, base, tipC) {
  const pos = [], rib = (u) => [u * L, -u * u * droop + u * rise * 1.5, 0];
  for (let j = 0; j < segs; j++) {
    const u0 = j / segs, u1 = (j + 1) / segs, a = rib(u0), b2 = rib(u1), len = 1.0 * Math.sin(Math.PI * (0.15 + 0.85 * u0)) + 0.15;
    for (const sd of [-1, 1]) {
      const tip = [a[0] + len * 0.45, a[1] - len * 0.3 + 0.08, sd * len];
      pos.push(...a, ...b2, ...tip);
    }
    pos.push(...a, ...b2, b2[0], b2[1] + 0.06, 0);
  }
  const leaf = new THREE.BufferGeometry();
  leaf.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  leaf.computeVertexNormals();
  return paint(leaf, base, (c, x, y, z) => c.lerp(tipC, Math.min(1, x / L)).multiplyScalar(Math.abs(z) < 0.05 ? 1.15 : 0.92 + 0.08 * Math.sin(x * 9))); // pale midrib, leaflet banding
}

function palmGeometry() {
  const trunk = new THREE.CylinderGeometry(0.2, 0.38, 9, 10, 18, true);
  trunk.translate(0, 4.5, 0);
  const tp = trunk.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const y = tp.getY(i), ring = 1 + 0.07 * Math.pow(Math.abs(Math.sin(y * Math.PI * 1.0)), 6); // bulging leaf-scar rings
    tp.setXYZ(i, tp.getX(i) * ring + Math.pow(y / 9, 2) * 1.6, y, tp.getZ(i) * ring);
  }
  trunk.computeVertexNormals();
  const parts = [paint(trunk, srgb(0xb88550), (c, x, y, z) => c.multiplyScalar((y % 1 < 0.2 ? 0.72 : 1.04) * (0.9 + 0.15 * noise2(Math.atan2(z, x - Math.pow(y / 9, 2) * 1.6) * 2, y * 3))))];
  const fBase = srgb(0x1f9638), fTip = srgb(0xa6e64a), dry = srgb(0x9a7a3a), dryTip = srgb(0xd8b870);
  for (let k = 0; k < 11; k++) {
    const leaf = frondGeometry(4.7, 1.8 + (k % 3) * 0.35, 0.5 + (k % 2) * 0.3, 16, fBase, fTip);
    leaf.rotateX((k % 3 - 1) * 0.15).rotateZ(0.05 + (k % 2) * 0.2).rotateY((k / 11) * Math.PI * 2 + (k % 3) * 0.2).translate(1.6, 9, 0);
    parts.push(leaf);
  }
  for (let k = 0; k < 3; k++) { // dead fronds hanging under the crown
    const leaf = frondGeometry(3.0, 3.2, -0.2, 8, dry, dryTip);
    leaf.rotateY((k / 3) * Math.PI * 2 + 0.5).translate(1.6, 8.7, 0);
    parts.push(leaf);
  }
  parts.push(paint(new THREE.SphereGeometry(0.5, 10, 6).scale(1, 0.7, 1).translate(1.6, 8.85, 0), srgb(0x6a4a24), (c, x, y) => c.multiplyScalar(y > 8.9 ? 1.2 : 0.8)));
  for (const [x, z] of [[1.3, 0.3], [1.85, 0.25], [1.6, -0.35]]) parts.push(paint(new THREE.SphereGeometry(0.3, 8, 6).translate(x, 8.6, z), srgb(0x7a5a2a), (c, px, py) => c.multiplyScalar(py > 8.75 ? 1.25 : 0.85)));
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)));
}

// A clump of 7 bent grass blades (3 triangles each), dark at the root and sunlit at the tip; normals point up for soft shading.
// Each blade gets its own shade (some yellower, some bluer) so clumps don't read as one flat colour.
function tuftGeometry(rand) {
  const pos = [], col = [], base = new THREE.Color(0.45, 0.55, 0.42), tip = new THREE.Color(1.2, 1.18, 0.86), c = new THREE.Color();
  const shades = [[1, 1, 1], [1.08, 1.04, 0.8], [0.9, 1.0, 1.05], [1.04, 1.0, 0.92], [0.94, 1.06, 0.9], [1.1, 1.06, 0.78], [0.96, 0.98, 1.0]];
  for (let b = 0; b < 7; b++) {
    const a = b * 2.4 + rand() * 0.6, r = rand() * 0.24, h = 0.42 + rand() * 0.5, w = 0.045 + rand() * 0.03, lean = 0.1 + rand() * 0.22;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r, dx = -Math.sin(a + 0.6), dz = Math.cos(a + 0.6), ox = Math.cos(a) * lean, oz = Math.sin(a) * lean;
    const v = [[cx - dx * w, 0, cz - dz * w], [cx + dx * w, 0, cz + dz * w],
      [cx - dx * w * 0.7 + ox * 0.4, h * 0.55, cz - dz * w * 0.7 + oz * 0.4], [cx + dx * w * 0.7 + ox * 0.4, h * 0.55, cz + dz * w * 0.7 + oz * 0.4],
      [cx + ox, h, cz + oz]];
    const [sr, sg, sb] = shades[b];
    for (const k of [0, 1, 3, 0, 3, 2, 2, 3, 4]) {
      pos.push(...v[k]);
      c.copy(base).lerp(tip, v[k][1] / h);
      col.push(c.r * sr, c.g * sg, c.b * sb);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length / 3).fill([0, 1, 0]).flat(), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

// Leafy mound of tone-shifted blobs dotted with little white and pink blossoms.
function bushGeometry() {
  const R = mulberry32(31);
  const dark = srgb(0x2a8a32), light = srgb(0x96e05a);
  const masses = [[1.0, 2, [0, 0.6, 0]], [0.75, 1, [0.85, 0.42, 0.3]], [0.8, 1, [-0.75, 0.45, -0.2]], [0.6, 1, [0.2, 0.35, -0.8]], [0.55, 1, [-0.3, 1.2, 0.35]], [0.6, 1, [-0.2, 0.35, 0.85]]];
  const parts = masses.map(([r, d, at], i) => leafBlob(r, d, at, 31 + i * 5.1, dark.clone().offsetHSL((i % 3 - 1) * 0.02, 0, 0), light.clone().offsetHSL((i % 3 - 1) * 0.025, 0, (i % 2) * 0.04), 0.6, 1.6));
  const petals = [srgb(0xffffff), srgb(0xffb0d0), srgb(0xfff0a0)];
  for (let k = 0; k < 8; k++) {
    const [r, , [cx, cy, cz]] = masses[k % masses.length], a = R() * Math.PI * 2, el = 0.25 + R() * 1.0;
    parts.push(paint(new THREE.IcosahedronGeometry(0.09, 0).scale(1, 0.6, 1).translate(cx + Math.cos(a) * Math.cos(el) * r * 0.92, cy + Math.sin(el) * r * 0.9, cz + Math.sin(a) * Math.cos(el) * r * 0.92), petals[k % 3]));
  }
  return mergeGeometries(parts);
}

// A little meadow patch: daisies (6 cupped petals round a domed eye) and tulip cups on stems with two leaves.
// Petals take the instance tint: pale at the base, richer toward the tip.
function flowerPatchGeometry(rand) {
  const pos = [], col = [], stemC = srgb(0x3f9e3a), leafC = srgb(0x5cc048), eye = srgb(0xffd23a), base = new THREE.Color(1, 1, 1), tipC = new THREE.Color(0.82, 0.82, 0.82);
  const v = new THREE.Vector3();
  const tri = (pts, cols) => { for (let i = 0; i < 3; i++) { pos.push(...pts[i]); col.push(cols[i].r, cols[i].g, cols[i].b); } };
  for (let k = 0; k < 7; k++) {
    const a = rand() * Math.PI * 2, r = Math.sqrt(rand()) * 0.95, hgt = 0.22 + rand() * 0.3, x = Math.cos(a) * r, z = Math.sin(a) * r, tilt = (rand() - 0.5) * 0.5;
    const tulip = k % 3 === 2, top = [x + tilt * 0.08, hgt, z];
    // stem: a thin 3-sided prism
    for (let s = 0; s < 3; s++) {
      const a0 = (s / 3) * Math.PI * 2, a1 = ((s + 1) / 3) * Math.PI * 2, w = 0.022;
      const b0 = [x + Math.cos(a0) * w, 0, z + Math.sin(a0) * w], b1 = [x + Math.cos(a1) * w, 0, z + Math.sin(a1) * w];
      const t0 = [top[0] + Math.cos(a0) * w * 0.7, hgt, top[2] + Math.sin(a0) * w * 0.7], t1 = [top[0] + Math.cos(a1) * w * 0.7, hgt, top[2] + Math.sin(a1) * w * 0.7];
      tri([b0, t0, b1], [stemC, stemC, stemC]); tri([b1, t0, t1], [stemC, stemC, stemC]);
    }
    // two lance leaves curving out from the stem foot
    for (const la of [a, a + 2.6]) {
      const dx = Math.cos(la), dz = Math.sin(la), px = -dz * 0.05, pz = dx * 0.05, L = 0.16 + hgt * 0.3;
      const s0 = [x, 0.01, z], m1 = [x + dx * L * 0.5 + px, hgt * 0.35, z + dz * L * 0.5 + pz], m2 = [x + dx * L * 0.5 - px, hgt * 0.35, z + dz * L * 0.5 - pz], t = [x + dx * L, hgt * 0.45, z + dz * L];
      tri([s0, m1, m2], [stemC, leafC, leafC]); tri([m2, m1, t], [leafC, leafC, leafC]);
    }
    if (tulip) { // cup of 5 upright petals
      for (let p = 0; p < 5; p++) {
        const p0 = (p / 5) * Math.PI * 2, p1 = ((p + 1) / 5) * Math.PI * 2, pm = (p0 + p1) / 2;
        const b0 = [top[0] + Math.cos(p0) * 0.04, hgt, top[2] + Math.sin(p0) * 0.04], b1 = [top[0] + Math.cos(p1) * 0.04, hgt, top[2] + Math.sin(p1) * 0.04];
        const m = [top[0] + Math.cos(pm) * 0.1, hgt + 0.1, top[2] + Math.sin(pm) * 0.1], t = [top[0] + Math.cos(pm) * 0.085, hgt + 0.2, top[2] + Math.sin(pm) * 0.085];
        tri([b0, m, b1], [base, tipC, base]); tri([b0, t, m], [base, tipC, tipC]); tri([m, t, b1], [tipC, tipC, base]);
      }
      tri([[top[0] - 0.03, hgt + 0.01, top[2]], [top[0] + 0.03, hgt + 0.01, top[2]], [top[0], hgt + 0.09, top[2]]], [eye, eye, eye]);
      tri([[top[0], hgt + 0.01, top[2] - 0.03], [top[0], hgt + 0.01, top[2] + 0.03], [top[0], hgt + 0.09, top[2]]], [eye, eye, eye]);
      tri([[top[0] - 0.02, hgt + 0.01, top[2] - 0.02], [top[0] + 0.02, hgt + 0.01, top[2] + 0.02], [top[0], hgt + 0.08, top[2]]], [eye, eye, eye]);
      tri([[top[0] - 0.02, hgt + 0.01, top[2] + 0.02], [top[0] + 0.02, hgt + 0.01, top[2] - 0.02], [top[0], hgt + 0.08, top[2]]], [eye, eye, eye]);
      continue;
    }
    // daisy: 6 cupped petals (centre vein raised, tips curling up), tilted as a head
    const head = (px, py, pz) => { v.set(px, py, pz).applyAxisAngle(X_AXIS, tilt).applyAxisAngle(Y_AXIS, a); return [v.x + top[0], v.y + hgt, v.z + top[2]]; };
    for (let p = 0; p < 6; p++) {
      const pa = (p / 6) * Math.PI * 2, c = Math.cos(pa), s = Math.sin(pa), q = (d, w, y) => head(c * d - s * w, y, s * d + c * w);
      const b0 = q(0.03, 0, 0.0), l = q(0.1, -0.045, 0.01), rr = q(0.1, 0.045, 0.01), m = q(0.1, 0, 0.025), t = q(0.17, 0, 0.045);
      tri([b0, m, l], [base, base, tipC]); tri([b0, rr, m], [base, tipC, base]); tri([l, m, t], [tipC, base, tipC]); tri([m, rr, t], [base, tipC, tipC]);
    }
    for (let e = 0; e < 6; e++) { // domed eye
      const e0 = (e / 6) * Math.PI * 2, e1 = ((e + 1) / 6) * Math.PI * 2;
      tri([head(Math.cos(e0) * 0.045, Math.sin(e0) * 0.045, 0.012), head(0, 0, 0.05), head(Math.cos(e1) * 0.045, Math.sin(e1) * 0.045, 0.012)], [eye, eye, eye]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

// Boulder: noisy blob chiselled by a handful of planes into flat facets (creased normals keep the edges crisp), with
// darker strata, a dusty base and a lighter weathered top. Moss and cracks come from the 'rock' detail shader.
function rockGeometry(seed) {
  const R = mulberry32(Math.floor(seed * 1000));
  const g = new THREE.IcosahedronGeometry(1, 3);
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  const m = mergeVertices(g);
  const p = m.attributes.position;
  const planes = Array.from({ length: 11 }, () => { const n = new THREE.Vector3(R() * 2 - 1, R() * 1.6 - 0.4, R() * 2 - 1).normalize(); return [n, 0.62 + R() * 0.2]; });
  for (let i = 0; i < p.count; i++) {
    _p.fromBufferAttribute(p, i);
    const n = noise2(_p.x * 1.4 + seed, _p.z * 1.4 + _p.y * 1.1) * 0.35 + noise2(_p.x * 3 + 3, _p.y * 3 - seed) * 0.12 + noise2(_p.x * 7 - seed, _p.z * 7 + _p.y * 5) * 0.05;
    _p.multiplyScalar(0.8 + n);
    for (const [pn, d] of planes) { const o = _p.dot(pn) - d; if (o > 0) _p.addScaledVector(pn, -o); } // chisel facets
    if (_p.y > 0.55) _p.y = 0.55 + (_p.y - 0.55) * 0.35; // weathered flat-ish top
    if (_p.y < -0.2) _p.y = -0.2 + (_p.y + 0.2) * 0.5; // sits on the ground
    p.setXYZ(i, _p.x, _p.y, _p.z);
  }
  const creased = toCreasedNormals(m, 0.6);
  const out = paint(creased, new THREE.Color(1, 1, 1), (c, x, y, z) => {
    const strata = 0.92 + 0.08 * Math.sin(y * 9 + noise2(x * 2, z * 2) * 4);
    c.setScalar(THREE.MathUtils.lerp(0.68, 1.04, THREE.MathUtils.smoothstep(y, -0.3, 0.6)) * strata);
    if (y < -0.1) c.multiply(_c.setRGB(0.95, 0.9, 0.8));                             // dusty foot
  });
  return out;
}

function fenceGeometry() {
  const white = srgb(0xfbf8f0), parts = [];
  const shade = (k) => (c, x, y) => c.multiplyScalar((0.94 + 0.06 * Math.sin(k * 2.7)) * (y < 0.15 ? 0.85 : 1)); // each picket weathered a little differently
  for (const y of [0.42, 0.86]) parts.push(paint(new THREE.BoxGeometry(4, 0.12, 0.07).translate(0, y, 0), white));
  for (let k = 0; k < 8; k++) {
    parts.push(paint(new THREE.BoxGeometry(0.16, 1.05, 0.06).translate(-1.75 + k * 0.5, 0.52, 0.06), white, shade(k)));
    parts.push(paint(new THREE.ConeGeometry(0.115, 0.18, 4).rotateY(Math.PI / 4).translate(-1.75 + k * 0.5, 1.13, 0.06), white));
  }
  for (const x of [-2, 2]) { // stout end posts with pyramid caps
    parts.push(paint(new THREE.BoxGeometry(0.2, 1.25, 0.2).translate(x, 0.62, 0), white, shade(x)));
    parts.push(paint(new THREE.ConeGeometry(0.17, 0.16, 4).rotateY(Math.PI / 4).translate(x, 1.33, 0), white));
  }
  return mergeGeometries(parts);
}

function windmillGeometries() {
  const white = srgb(0xfbf8f0), red = srgb(0xe8323a), stone = srgb(0xa9a294), wood = srgb(0x7a5230), glass = srgb(0x2c3a52), metal = srgb(0x555560), green = srgb(0x2f8f4a);
  const P = [];
  // tapered octagonal tower with plank seams, red trim band
  P.push(paint(new THREE.CylinderGeometry(1.35, 2.1, 12, 8, 12).translate(0, 6, 0), white, (c, x, y) => {
    if (y > 3.6 && y < 4.2) c.copy(red); else c.multiplyScalar((y * 2.2) % 1 < 0.07 ? 0.82 : 1);
  }));
  // stone plinth laid in staggered blocks
  P.push(paint(new THREE.CylinderGeometry(2.3, 2.5, 1.3, 16, 3).translate(0, 0.65, 0), stone, (c, x, y, z) => {
    const row = Math.floor(y / 0.43), col = Math.floor((Math.atan2(z, x) / (Math.PI * 2) + 1) * 12 + row * 0.5);
    c.multiplyScalar((0.82 + 0.3 * noise2(col * 1.7, row * 2.3)) * ((y / 0.43) % 1 < 0.1 ? 0.7 : 1));
  }));
  for (const [y, d] of [[0.12, 2.75], [0.36, 2.6]]) P.push(paint(new THREE.BoxGeometry(1.8, 0.24, 0.6).translate(0, y, d), stone)); // door steps
  // gallery: deck, brackets, posts and a top rail
  P.push(paint(new THREE.CylinderGeometry(2.35, 2.35, 0.22, 24).translate(0, 8.0, 0), wood, (c, x, y, z) => c.multiplyScalar((Math.atan2(z, x) * 6) % 1 < 0.12 ? 0.8 : 1)));
  for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2 + Math.PI / 8; P.push(paint(new THREE.BoxGeometry(0.1, 0.9, 0.1).rotateZ(-0.7).translate(1.95, 7.6, 0).rotateY(-a), wood)); }
  for (let k = 0; k < 16; k++) { const a = (k / 16) * Math.PI * 2; P.push(paint(new THREE.BoxGeometry(0.07, 0.75, 0.07).translate(Math.cos(a) * 2.25, 8.45, Math.sin(a) * 2.25), wood)); }
  P.push(paint(new THREE.TorusGeometry(2.25, 0.05, 4, 32).rotateX(Math.PI / 2).translate(0, 8.82, 0), wood), paint(new THREE.TorusGeometry(2.25, 0.03, 3, 32).rotateX(Math.PI / 2).translate(0, 8.5, 0), wood));
  // door and windows facing the rotor side (+z): white frames, green shutters, a flower box under the low window
  P.push(paint(new THREE.BoxGeometry(1.25, 2.0, 0.2).translate(0, 2.3, 1.98), white), paint(new THREE.BoxGeometry(0.95, 1.8, 0.24).translate(0, 2.2, 2.0), wood, (c, x) => c.multiplyScalar((x * 5 + 5) % 1 < 0.12 ? 0.75 : 1)));
  P.push(paint(new THREE.SphereGeometry(0.06, 6, 4).translate(0.3, 2.2, 2.14), srgb(0xffd23a)));
  for (const [y, zz] of [[5.6, 1.78], [9.8, 1.5]]) {
    P.push(paint(new THREE.BoxGeometry(0.85, 1.0, 0.16).translate(0, y, zz), white), paint(new THREE.BoxGeometry(0.62, 0.78, 0.2).translate(0, y, zz + 0.01), glass));
    P.push(paint(new THREE.BoxGeometry(0.06, 0.78, 0.22).translate(0, y, zz + 0.02), white), paint(new THREE.BoxGeometry(0.62, 0.06, 0.22).translate(0, y, zz + 0.02), white));
    for (const sx of [-1, 1]) P.push(paint(new THREE.BoxGeometry(0.36, 0.92, 0.08).translate(sx * 0.65, y, zz + 0.02), green, (c, x, py) => c.multiplyScalar((py * 6) % 1 < 0.2 ? 0.8 : 1)));
  }
  P.push(paint(new THREE.BoxGeometry(0.95, 0.22, 0.3).translate(0, 4.95, 1.92), wood));
  for (let k = 0; k < 5; k++) P.push(paint(new THREE.IcosahedronGeometry(0.11, 0).translate(-0.36 + k * 0.18, 5.12, 1.95), [srgb(0xff3b5c), srgb(0xffd21a), srgb(0xffffff)][k % 3]));
  // cap: shingled cone with a finial and weather vane, and the hub axle
  P.push(paint(new THREE.ConeGeometry(2.0, 2.9, 16, 6).translate(0, 13.45, 0), red, (c, x, y, z) => c.multiplyScalar(((y * 3) % 1 < 0.18 ? 0.78 : 1) * ((Math.atan2(z, x) * 5 + Math.floor(y * 3) * 0.5) % 1 < 0.08 ? 0.88 : 1))));
  P.push(paint(new THREE.CylinderGeometry(1.45, 1.45, 0.3, 16).translate(0, 12.05, 0), white));
  P.push(paint(new THREE.SphereGeometry(0.28, 10, 8).translate(0, 15.0, 0), srgb(0xffd23a)));
  P.push(paint(new THREE.CylinderGeometry(0.03, 0.03, 1.1, 4).translate(0, 15.7, 0), metal), paint(new THREE.BoxGeometry(0.05, 0.05, 1.2).translate(0, 16.0, 0), metal));
  P.push(paint(new THREE.ConeGeometry(0.12, 0.3, 4).rotateX(Math.PI / 2).translate(0, 16.0, 0.7), metal), paint(new THREE.BoxGeometry(0.03, 0.35, 0.3).translate(0, 16.0, -0.6), metal));
  P.push(paint(new THREE.CylinderGeometry(0.35, 0.35, 1.8, 10).rotateX(Math.PI / 2).translate(0, 11.5, 1.6), metal));
  const tower = mergeGeometries(P.map((g) => (g.index ? g.toNonIndexed() : g)));
  // rotor: hub with bolts, then four lattice sails (spar, rails, cross bars, striped cloth panel with red tips)
  const R = [paint(new THREE.SphereGeometry(0.55, 12, 10), red), paint(new THREE.CylinderGeometry(0.3, 0.45, 0.6, 10).rotateX(Math.PI / 2).translate(0, 0, 0.35), metal)];
  for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; R.push(paint(new THREE.SphereGeometry(0.07, 5, 4).translate(Math.cos(a) * 0.32, Math.sin(a) * 0.32, 0.5), srgb(0xffd23a))); }
  for (let k = 0; k < 4; k++) {
    const arm = [paint(new THREE.BoxGeometry(0.2, 7.0, 0.2).translate(0, 3.5, 0), wood)];
    for (const x of [0.28, 1.32]) arm.push(paint(new THREE.BoxGeometry(0.07, 5.8, 0.09).translate(x, 3.95, 0.05), wood));
    for (let j = 0; j < 8; j++) arm.push(paint(new THREE.BoxGeometry(1.1, 0.06, 0.08).translate(0.8, 1.25 + j * 0.78, 0.05), wood));
    arm.push(paint(new THREE.BoxGeometry(1.0, 5.6, 0.03, 1, 14).translate(0.8, 3.95, -0.04), white, (c, x, y) => { if (y > 5.9) c.copy(red); else if (Math.floor(y / 0.78 + 0.4) % 2) c.multiply(_c.setRGB(1, 0.95, 0.86)); }));
    R.push(mergeGeometries(arm.map((g) => (g.index ? g.toNonIndexed() : g))).rotateZ((k * Math.PI) / 2));
  }
  return [tower, mergeGeometries(R.map((g) => (g.index ? g.toNonIndexed() : g)))];
}

function balloonGeometries() {
  const prof = [[0.7, 0], [1.4, 0.8], [3.4, 2.8], [4.9, 5.2], [5.3, 7.4], [4.8, 9.6], [3.4, 11.1], [1.6, 11.9], [0.01, 12.2]]
    .map(([r, y]) => new THREE.Vector2(r, y));
  const SEGS = 48;
  // alternating gores with seam lines, a zig-zag band, load tapes, a darker crown and a pale "parachute" vent ring
  const env = paint(new THREE.LatheGeometry(new THREE.SplineCurve(prof).getPoints(64), SEGS), new THREE.Color(1, 1, 1), (c, x, y, z) => {
    const u = ((Math.atan2(z, x) / (Math.PI * 2)) + 1) * SEGS, seg = Math.floor(u + 0.5) % SEGS;
    if ((seg >> 1) % 2) c.setScalar(0.55);
    const zig = 8.6 + 0.45 * (Math.abs(((u / 2) % 2) - 1) * 2 - 1);                              // zig-zag band round the shoulder
    if (Math.abs(y - zig) < 0.3) c.setScalar(1.25); else if (Math.abs(y - zig) < 0.42) c.setScalar(0.35);
    if (Math.abs(y - 4.4) < 0.5) c.setScalar(seg % 4 < 2 ? 1.2 : 0.4);                          // checker skirt band
    if (Math.abs(y - 6.9) < 0.12 || Math.abs(y - 7.5) < 0.12) c.multiplyScalar(0.6);
    if (y > 11.0) c.multiplyScalar(y > 11.7 ? 1.2 : 0.7);
    if (Math.abs(u - Math.round(u)) < 0.06) c.multiplyScalar(0.75);
  });
  const P = [env];
  // skirt, burner frame, twin burners with a pilot flame
  P.push(paint(new THREE.CylinderGeometry(0.72, 0.55, 0.8, 16, 1, true).translate(0, -0.35, 0), srgb(0x3a3a44)));
  for (const [x, z] of [[0.45, 0.45], [-0.45, 0.45], [0.45, -0.45], [-0.45, -0.45]]) P.push(paint(new THREE.CylinderGeometry(0.03, 0.03, 1.2, 4).translate(x * 1.3, -1.1, z * 1.3), srgb(0x777780)));
  for (const sx of [-0.14, 0.14]) P.push(paint(new THREE.CylinderGeometry(0.12, 0.15, 0.4, 10).translate(sx, -1.0, 0), srgb(0x9a9aa2), (c, x, y) => c.multiplyScalar(y > -0.9 ? 1.2 : 0.8)));
  P.push(paint(new THREE.ConeGeometry(0.12, 0.45, 8).translate(0, -0.6, 0), srgb(0xffc040)));
  // 8 suspension ropes to the basket rim
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2, top = new THREE.Vector3(Math.cos(a) * 0.7, 0, Math.sin(a) * 0.7), bot = new THREE.Vector3(Math.cos(a) * 0.62, -1.65, Math.sin(a) * 0.62);
    const len = top.distanceTo(bot), rope = new THREE.CylinderGeometry(0.025, 0.025, len, 3);
    rope.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), top.clone().sub(bot).normalize())).translate((top.x + bot.x) / 2, (top.y + bot.y) / 2, (top.z + bot.z) / 2);
    P.push(paint(rope, srgb(0x3a2a1a)));
  }
  // wicker basket: woven rows, padded leather rim, corner posts, sandbags hanging outside
  P.push(paint(new THREE.CylinderGeometry(0.75, 0.62, 1.1, 16, 8).translate(0, -2.2, 0), srgb(0x8a5a2c), (c, x, y, z) => c.multiplyScalar(((y * 7) % 1 < 0.5) !== ((Math.atan2(z, x) * 5) % 1 < 0.5) ? 0.78 : 1.06)));
  P.push(paint(new THREE.TorusGeometry(0.76, 0.1, 6, 24).rotateX(Math.PI / 2).translate(0, -1.65, 0), srgb(0x5a3a1e)), paint(new THREE.TorusGeometry(0.64, 0.06, 4, 20).rotateX(Math.PI / 2).translate(0, -2.75, 0), srgb(0x5a3a1e)));
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4, x = Math.cos(a) * 0.8, z = Math.sin(a) * 0.8;
    P.push(paint(new THREE.CylinderGeometry(0.012, 0.012, 0.3, 3).translate(x, -1.85, z), srgb(0x3a2a1a)));
    P.push(paint(new THREE.SphereGeometry(0.12, 7, 5).scale(1, 1.3, 1).translate(x, -2.1, z), srgb(0xc8b080)));
  }
  return mergeGeometries(P.map((g) => (g.index ? g.toNonIndexed() : g)));
}

function blimpGeometry() {
  const silver = srgb(0xf4f6fa), red = srgb(0xff3b5c), dark = srgb(0x2a3050), glass = srgb(0x9fd4ff), metal = srgb(0x8a8f99);
  const P = [paint(new THREE.SphereGeometry(1, 40, 24).scale(4.2, 4.2, 13), silver, (c, x, y, z) => {
    if (Math.abs(y) < 0.9) c.copy(red);
    else if (z > 11.6) c.multiplyScalar(0.8);                              // nose cap
    else if ((Math.atan2(y, x) / (Math.PI * 2) * 16 + 16) % 1 < 0.05) c.multiplyScalar(0.9); // envelope panel seams
  })];
  // tapered tail fins
  const fin = new THREE.Shape().moveTo(0, 0).lineTo(3.6, 0).lineTo(4.4, 3.6).lineTo(1.4, 3.6).closePath();
  for (let k = 0; k < 4; k++) P.push(paint(new THREE.ExtrudeGeometry(fin, { depth: 0.22, bevelEnabled: false }).translate(0, 0, -0.11).rotateY(Math.PI / 2).translate(0, 2.6, -8.5).rotateZ((k * Math.PI) / 2 + Math.PI / 4), red));
  // gondola with a window strip, engine pods with propellers
  P.push(paint(new THREE.CapsuleGeometry(0.85, 3.2, 4, 12).rotateX(Math.PI / 2).translate(0, -4.55, 1), dark));
  for (let k = 0; k < 6; k++) P.push(paint(new THREE.BoxGeometry(1.75, 0.38, 0.4).translate(0, -4.4, -0.3 + k * 0.6), glass));
  for (const sx of [-1, 1]) {
    P.push(paint(new THREE.BoxGeometry(1.8, 0.12, 0.3).translate(sx * 1.6, -4.4, 0.2), metal));
    P.push(paint(new THREE.CapsuleGeometry(0.32, 1.0, 4, 10).rotateX(Math.PI / 2).translate(sx * 2.5, -4.4, 0.2), silver));
    for (let b = 0; b < 3; b++) P.push(paint(new THREE.BoxGeometry(0.14, 1.3, 0.05).rotateZ((b * Math.PI * 2) / 3).translate(sx * 2.5, -4.4, -0.55), dark));
  }
  return mergeGeometries(P.map((g) => (g.index ? g.toNonIndexed() : g)));
}

// Gull: slim body and head with a yellow beak, gull-winged (bent at the wrist) grey wings with black tips, a fan tail.
// The flap animates by scaling y, so wing tips swing through the body plane.
function birdGeometry() {
  const white = srgb(0xffffff), grey = srgb(0xb8c0cc), black = srgb(0x2a2a30), beak = srgb(0xffc21a);
  const wing = [], col = [];
  for (const sx of [-1, 1]) {
    const root = [[sx * 0.08, 0, 0.18], [sx * 0.08, 0, -0.14]], wrist = [[sx * 0.62, 0.22, 0.12], [sx * 0.62, 0.22, -0.2]], tip = [sx * 1.38, 0.06, -0.3];
    for (const [v, c] of [[root[0], white], [wrist[0], grey], [root[1], white], [root[1], white], [wrist[0], grey], [wrist[1], grey], [wrist[0], grey], [tip, black], [wrist[1], grey]]) { wing.push(...v); col.push(c.r, c.g, c.b); }
  }
  const tail = [0, 0.02, -0.3, -0.16, 0.02, -0.62, 0.16, 0.02, -0.62];
  wing.push(...tail); for (let i = 0; i < 3; i++) col.push(white.r, white.g, white.b);
  const flat = new THREE.BufferGeometry();
  flat.setAttribute('position', new THREE.Float32BufferAttribute(wing, 3));
  flat.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  flat.computeVertexNormals();
  return mergeGeometries([flat,
    paint(new THREE.SphereGeometry(0.12, 8, 5).scale(0.85, 0.75, 3.0), white, (c, x, y) => { if (y < -0.03) c.copy(grey); }),
    paint(new THREE.SphereGeometry(0.1, 7, 5).translate(0, 0.06, 0.38), white),
    paint(new THREE.ConeGeometry(0.035, 0.16, 4).rotateX(Math.PI / 2).translate(0, 0.04, 0.52), beak)]);
}

// Butterfly: rounded fore and hind wings (fans) with dark borders and pale spots over the instance tint, and a dark body.
function butterflyGeometry() {
  const pos = [], col = [], edge = new THREE.Color(0.12, 0.1, 0.12), inner = new THREE.Color(1, 1, 1), spot = new THREE.Color(1.4, 1.4, 1.4);
  const fan = (sx, cz, rx, rz, a0, a1, n) => { // tint in the middle fading to a dark border; the middle ray carries a pale spot
    for (let i = 0; i < n; i++) {
      const t0 = a0 + (a1 - a0) * (i / n), t1 = a0 + (a1 - a0) * ((i + 1) / n), c0 = i === Math.floor(n / 2) ? spot : inner;
      for (const [v, c] of [[[sx * 0.03, 0, cz], c0], [[sx * (0.03 + Math.cos(t0) * rx), 0, cz + Math.sin(t0) * rz], edge], [[sx * (0.03 + Math.cos(t1) * rx), 0, cz + Math.sin(t1) * rz], edge]]) { pos.push(...v); col.push(c.r, c.g, c.b); }
    }
  };
  for (const sx of [-1, 1]) { fan(sx, 0.02, 0.36, 0.3, -0.2, 1.5, 5); fan(sx, -0.02, 0.26, 0.24, -1.6, -0.1, 4); }
  const wings = new THREE.BufferGeometry();
  wings.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  wings.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  wings.computeVertexNormals();
  return mergeGeometries([wings, paint(new THREE.CylinderGeometry(0.025, 0.018, 0.3, 4).rotateX(Math.PI / 2).translate(0, 0.005, 0), edge)]);
}

function boatGeometry() {
  const hull = new THREE.BoxGeometry(1.8, 0.9, 5.5, 2, 2, 10);
  const hp = hull.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    const z = hp.getZ(i), y = hp.getY(i);
    const pinch = z > 0 ? 1 - Math.pow(z / 2.75, 2) * 0.9 : 1 - Math.pow(z / 2.75, 4) * 0.2;
    hp.setX(i, hp.getX(i) * pinch * (y < 0 ? 0.7 : 1));
    if (y > 0) hp.setY(i, y + Math.pow(Math.max(0, z) / 2.75, 2) * 0.3); // sheer: the bow rises
  }
  hull.computeVertexNormals();
  const white = srgb(0xffffff), red = srgb(0xe8323a), blue = srgb(0x1f9bff), teak = srgb(0xb98a52), wood = srgb(0x8a6a48), glass = srgb(0x2c3a52), steel = srgb(0xc8ccd4), cream = srgb(0xfff4dc);
  const tri = (pts) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); g.computeVertexNormals(); return g; };
  const sail = tri([0, 0.8, 0.5, 0, 6.2, 0.5, 0, 0.8, -2.0, 0, 0.8, 0.7, 0, 5.4, 0.7, 0, 0.9, 2.6]);
  const halfB = (z) => 0.68 * (z > 0 ? 1 - Math.pow(z / 2.75, 2) * 0.9 : 1 - Math.pow(z / 2.75, 4) * 0.2); // deck half-beam at z
  const P = [
    paint(hull, white, (c, x, y) => { if (y < -0.05) c.copy(red); else if (y < 0.12) c.copy(blue); else if (y > 0.4) c.copy(wood); }), // antifouling, boot stripe, varnished gunwale
    paint(new THREE.BoxGeometry(1.4, 0.06, 4.2).translate(0, 0.47, -0.3), teak, (c, x) => c.multiplyScalar((x * 8) % 1 < 0.15 ? 0.8 : 1)),
    // cabin: walls, a cambered roof, a hatch and portholes
    paint(new THREE.BoxGeometry(1.05, 0.5, 1.5).translate(0, 0.72, -0.6), cream),
    paint(new THREE.BoxGeometry(1.17, 0.08, 1.62).translate(0, 1.0, -0.6), white),
    paint(new THREE.BoxGeometry(0.5, 0.06, 0.5).translate(0, 1.04, -0.5), teak),
    paint(new THREE.CylinderGeometry(0.06, 0.08, 6, 6).translate(0, 3.4, 0.4), wood),
    paint(new THREE.CylinderGeometry(0.045, 0.045, 2.5, 5).rotateX(Math.PI / 2).translate(0, 0.95, -0.75), wood), // boom
    paint(sail, white, (c, x, y) => { if (y > 2.6 && y < 3.4) c.copy(blue); else if (Math.floor(y / 0.9) % 2) c.multiplyScalar(0.94); }),
    paint(tri([0, 6.3, 0.42, 0, 6.6, 0.42, 0, 6.45, -0.5]), red), // masthead pennant
    paint(new THREE.TorusGeometry(0.2, 0.06, 5, 16), red, (c, x, y) => { if ((Math.atan2(y, x) * 2 / Math.PI + 4) % 1 < 0.5) c.copy(white); }).rotateY(Math.PI / 2).translate(0.56, 0.74, -0.6), // life ring
    paint(new THREE.BoxGeometry(0.05, 0.6, 0.5).translate(0, -0.25, -2.75), wood), // rudder
    paint(new THREE.CylinderGeometry(0.015, 0.015, 3.0, 3).rotateX(-0.7).translate(0, 3.4, 1.55), steel), // forestay
  ];
  for (const sx of [-1, 1]) {
    for (let k = 0; k < 3; k++) P.push(paint(new THREE.CylinderGeometry(0.09, 0.09, 0.04, 8).rotateZ(Math.PI / 2).translate(sx * 0.53, 0.75, -1.1 + k * 0.5), glass));
    for (let k = 0; k < 6; k++) { const z = -1.8 + k * 0.8; P.push(paint(new THREE.CylinderGeometry(0.02, 0.02, 0.35, 4).translate(sx * halfB(z), 0.65, z), steel)); }
    for (let k = 0; k < 5; k++) { // guard rail between the stanchions
      const z0 = -1.8 + k * 0.8, z1 = z0 + 0.8, x0 = sx * halfB(z0), x1 = sx * halfB(z1), len = Math.hypot(x1 - x0, 0.8);
      P.push(paint(new THREE.CylinderGeometry(0.012, 0.012, len, 3).rotateX(Math.PI / 2).rotateY(Math.atan2(x1 - x0, 0.8)).translate((x0 + x1) / 2, 0.82, (z0 + z1) / 2), steel));
    }
  }
  return mergeGeometries(P.map((g) => (g.index ? g.toNonIndexed() : g)));
}

// Clownfish: orange body with white bands edged in black, a notched tail, dorsal and side fins and eyes.
function fishGeometry() {
  const orange = srgb(0xff7a1a), white = srgb(0xfff8f0), black = srgb(0x1a1418);
  const band = (c, z) => { for (const bz of [0.22, -0.12]) { const d = Math.abs(z - bz); if (d < 0.06) { c.copy(white); return; } if (d < 0.085) { c.copy(black); return; } } };
  const fin = (pts, c) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); g.computeVertexNormals(); return paint(g, c, (cc, x, y, z) => { if (Math.abs(y) > 0.3 || z < -0.62) cc.copy(black); }); };
  return mergeGeometries([
    paint(new THREE.SphereGeometry(0.5, 14, 10).scale(0.38, 0.5, 1), orange, (c, x, y, z) => { if (y < -0.18) c.lerp(white, 0.3); band(c, z); }),
    fin([0, 0.18, 0.2, 0, 0.42, -0.05, 0, 0.16, -0.32, 0, 0.18, 0.2, 0, 0.16, -0.32, 0, 0.42, -0.05], orange),            // dorsal (both windings)
    fin([0, 0, -0.42, 0, 0.32, -0.8, 0, 0.05, -0.7, 0, 0, -0.42, 0, -0.05, -0.7, 0, -0.32, -0.8], orange),                // notched tail
    fin([0.15, -0.08, 0.15, 0.36, -0.18, -0.02, 0.17, -0.12, -0.05, -0.15, -0.08, 0.15, -0.17, -0.12, -0.05, -0.36, -0.18, -0.02], orange), // side fins
    paint(new THREE.SphereGeometry(0.06, 6, 4).translate(0.14, 0.1, 0.32), black), paint(new THREE.SphereGeometry(0.06, 6, 4).translate(-0.14, 0.1, 0.32), black),
  ]);
}


// Lighthouse on a rocky foot: striped tower with a door and spiral windows, a gallery with railing, a glazed lantern
// room (its glass is a separate glowing mesh), a domed cap with vent ball and lightning rod, and the keeper's cottage.
function lighthouse(pos) {
  const red = srgb(0xe8323a), white = srgb(0xfbf8f0), navy = srgb(0x2a3050), stone = srgb(0xc8c0b0), rockC = srgb(0x9e978c), glassFrame = srgb(0x1c2236), wood = srgb(0x7a5230), win = srgb(0x2c3a52), yellow = srgb(0xffd23a);
  const R = mulberry32(4242);
  const P = [
    paint(new THREE.CylinderGeometry(1.9, 3.0, 20, 24, 20).translate(0, 10, 0), white, (c, x, y) => { if (Math.floor(y / 4) % 2) c.copy(red); if ((y % 4) < 0.08) c.multiplyScalar(0.85); }),
    paint(new THREE.CylinderGeometry(4.2, 4.6, 2.2, 24, 2).translate(0, 1.1, 0), stone, (c, x, y, z) => c.multiplyScalar(0.85 + 0.25 * noise2(Math.floor((Math.atan2(z, x) + 4) * 4 + Math.floor(y * 1.5) * 0.5), Math.floor(y * 1.5) * 3.1))),
    // gallery deck with a railing (posts + two rails)
    paint(new THREE.CylinderGeometry(3.0, 2.6, 0.6, 24).translate(0, 20.3, 0), navy),
    paint(new THREE.TorusGeometry(2.85, 0.07, 5, 40).rotateX(Math.PI / 2).translate(0, 21.65, 0), navy),
    paint(new THREE.TorusGeometry(2.85, 0.045, 4, 40).rotateX(Math.PI / 2).translate(0, 21.15, 0), navy),
    // lantern room: base drum, roof ring, and a red domed cap with a vent ball and lightning rod
    paint(new THREE.CylinderGeometry(2.0, 2.0, 0.6, 16).translate(0, 20.9, 0), navy),
    paint(new THREE.CylinderGeometry(2.05, 2.05, 0.25, 16).translate(0, 23.75, 0), navy),
    paint(new THREE.SphereGeometry(2.1, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.75, 1).translate(0, 23.85, 0), red, (c, x, y, z) => c.multiplyScalar((Math.atan2(z, x) * 16 / Math.PI + 32) % 2 < 0.15 ? 0.8 : 1)),
    paint(new THREE.SphereGeometry(0.38, 12, 8).translate(0, 25.6, 0), navy),
    paint(new THREE.CylinderGeometry(0.04, 0.06, 1.6, 5).translate(0, 26.6, 0), yellow),
    // door with steps, and windows spiralling up the tower
    paint(new THREE.BoxGeometry(1.4, 2.4, 0.6).translate(0, 3.4, 2.75), wood, (c, x) => c.multiplyScalar((x * 4 + 4) % 1 < 0.15 ? 0.75 : 1)),
    paint(new THREE.BoxGeometry(1.8, 0.3, 0.8).translate(0, 2.3, 3.2), stone),
    // keeper's cottage: walls, roof, windows with frames, door, chimney
    paint(new THREE.BoxGeometry(6, 3.5, 5).translate(5.5, 1.75, 0), white, (c, x, y) => c.multiplyScalar(y < 0.4 ? 0.8 : 1)),
    paint(new THREE.ConeGeometry(4.6, 2.4, 4).rotateY(Math.PI / 4).translate(5.5, 4.7, 0), red, (c, x, y) => c.multiplyScalar((y * 4) % 1 < 0.15 ? 0.8 : 1)),
    paint(new THREE.BoxGeometry(0.8, 1.8, 0.8).translate(7.0, 5.0, 1.0), stone), paint(new THREE.BoxGeometry(1.0, 0.2, 1.0).translate(7.0, 5.95, 1.0), navy),
    paint(new THREE.BoxGeometry(1.1, 2.0, 0.15).translate(5.5, 1.0, 2.55), wood),
  ];
  for (let k = 0; k < 28; k++) { const a = (k / 28) * Math.PI * 2; P.push(paint(new THREE.BoxGeometry(0.07, 1.0, 0.07).translate(Math.cos(a) * 2.85, 21.15, Math.sin(a) * 2.85), navy)); }
  for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; P.push(paint(new THREE.BoxGeometry(0.14, 2.6, 0.14).translate(Math.cos(a) * 1.78, 22.4, Math.sin(a) * 1.78), glassFrame)); } // lantern mullions
  for (let k = 0; k < 4; k++) {
    const a = k * 1.9 + 0.8, y = 7 + k * 3.4, r = 3.0 - (y / 20) * 1.1 + 0.05;
    P.push(paint(new THREE.BoxGeometry(0.7, 1.1, 0.25).translate(0, 0, 0).rotateY(Math.PI / 2 - a).translate(Math.cos(a) * r, y, Math.sin(a) * r), win, (c, x, py) => c.multiplyScalar(py > y + 0.3 ? 1.6 : 1)));
  }
  for (const [x, z] of [[3.6, 2.55], [7.4, 2.55], [3.6, -2.55], [7.4, -2.55]]) {
    P.push(paint(new THREE.BoxGeometry(1.0, 1.0, 0.12).translate(x, 2.1, z), white), paint(new THREE.BoxGeometry(0.8, 0.8, 0.16).translate(x, 2.1, z), win));
    P.push(paint(new THREE.BoxGeometry(1.1, 0.12, 0.3).translate(x, 1.55, z + Math.sign(z) * 0.08), white));
  }
  for (let k = 0; k < 9; k++) { // boulders round the foot
    const a = (k / 9) * Math.PI * 2 + R() * 0.4, r = 4.6 + R() * 0.8, s = 0.8 + R() * 0.9;
    if (Math.cos(a) > 0.55 && Math.abs(Math.sin(a)) < 0.7) continue; // keep the cottage side clear
    P.push(paint(new THREE.DodecahedronGeometry(s, 0).scale(1, 0.6, 1).rotateY(R() * 6).translate(Math.cos(a) * r, 0.2, Math.sin(a) * r), rockC, (c, x, y) => c.multiplyScalar(0.8 + 0.3 * (y > 0.5 ? 1 : 0))));
  }
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(mergeGeometries(P), std({ roughness: 0.55, side: THREE.DoubleSide }));
  mesh.castShadow = true; mesh.receiveShadow = true;
  // lantern glass: warm emissive cylinder (blooms) inside the mullions
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(1.72, 1.72, 2.6, 16), new THREE.MeshStandardMaterial({ color: 0xfff4c0, emissive: 0xffd890, emissiveIntensity: 1.4, roughness: 0.15, metalness: 0.1 }));
  lamp.position.y = 22.4;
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
