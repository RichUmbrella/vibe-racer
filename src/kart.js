// Kart physics + procedural low-poly kart and driver models.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bus } from './bus.js';
import { TOKEN_SPEED_BONUS } from './data.js';
import { closestResult } from './world/centerline.js';

// ---- Tuning -------------------------------------------------------------
const BASE_TOP = 38;            // units/s at speedMul 1, speed stat 3
const BASE_ACCEL = 30;          // units/s^2 from standstill (falls off quadratically near top speed)
const BRAKE = 45;
const REVERSE_TOP = 12;
const COAST = 7;
const BOOST_TOP = 0.35;         // +35% top speed while boosting (scaled by strength)
const BOOST_ACCEL = 2.5;        // extra accel multiplier while boosting
const OFFROAD_CAP = 0.45;
const ROAD_GRIP = 10, OFFROAD_GRIP = 7, DRIFT_GRIP = 5.5, AIR_GRIP = 1.5, SPIN_GRIP = 2;
const MIN_DRIFT_SPEED = 12;
const DRIFT_LEVELS = [0.75, 1.5, 2.4];
const TURBO_TIME = [0, 0.6, 1.1, 1.6];
const TURBO_POWER = [0, 0.8, 0.9, 1.0];
const HOP_VEL = 2.4, HOP_GRAVITY = 32;  // ~0.09 m, ~0.15 s: a quick tap off the ground
const SLOPE_GRAVITY = 6.5;
const GRAVITY = 30;             // real jumps: ballistic arc once the road drops away faster than this pulls the kart down
const STICK = 30;               // extra downforce for the takeoff test only: bumps and polyline kinks don't float the kart
const JUMP_GAP = 0.3;           // height above the road that turns a float into a real jump (jump/land events, air grip)
const RESPAWN_BELOW = 6, RESPAWN_SIDE = 25, MAX_AIR_TIME = 4, RESPAWN_INVULN = 1.5;
const WALL_MARGIN = 0.8;        // half kart width: kart centre stays this far inside the wall
const ROCKET_WINDOW = 0.4;
const STEP = 1 / 120;
const TAU = Math.PI * 2;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const _closest = closestResult(); // reused by _follow (results are used immediately)
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// ---- Shared caches (karts share these; never disposed per kart) ----
const GEO = new Map();
function geo(key, make) {
  let g = GEO.get(key);
  if (!g) { g = make(); GEO.set(key, g); }
  return g;
}

// A handful of shared materials. Colour lives in vertex colours, so every kart part merges into one mesh per material.
const MATS = {
  paint: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05 }),
  vinyl: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.36, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.1 }),
  plush: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.82, metalness: 0, sheen: 1, sheenRoughness: 0.45, sheenColor: 0xffffff }),
  rubber: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 }),
  chrome: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12, metalness: 1 }),
  glow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
};

const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _col = new THREE.Color();
function T(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
}

// Collects transformed, vertex-coloured primitives per material class and merges them.
class Baker {
  constructor() { this.lists = {}; }
  add(cls, g, color, m) {
    const c = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(c.attributes)) if (k !== 'position' && k !== 'normal') c.deleteAttribute(k);
    c.clearGroups();
    if (m) c.applyMatrix4(m);
    const p = c.attributes.position, col = new Float32Array(p.count * 3), fn = typeof color === 'function';
    if (!fn) _col.set(color);
    for (let i = 0; i < p.count; i++) {
      if (fn) color(p.getX(i), p.getY(i), p.getZ(i), _col);
      col[i * 3] = _col.r; col[i * 3 + 1] = _col.g; col[i * 3 + 2] = _col.b;
    }
    c.setAttribute('color', new THREE.BufferAttribute(col, 3));
    (this.lists[cls] ||= []).push(c);
    return this;
  }
  geos() {
    const out = {};
    for (const [k, l] of Object.entries(this.lists)) out[k] = mergeGeometries(l);
    return out;
  }
}
function bake(key, build) { return geo(key, () => { const B = new Baker(); build(B); return B.geos(); }); }
function meshes(parent, geos) {
  for (const [cls, g] of Object.entries(geos)) {
    const o = new THREE.Mesh(g, MATS[cls]);
    o.castShadow = true; o.receiveShadow = true;
    parent.add(o);
  }
  return parent;
}

// Multi-stop colour gradient evaluated per vertex; f maps a position to 0..1.
function grad(hexes, f) {
  const cs = hexes.map((h) => new THREE.Color(h));
  return (x, y, z, out) => {
    const t = clamp(f(x, y, z), 0, 1) * (cs.length - 1), i = Math.min(cs.length - 2, Math.floor(t));
    out.lerpColors(cs[i], cs[i + 1], t - i);
  };
}

const sphere = (w = 28, h = 20) => geo(`usph${w}`, () => new THREE.SphereGeometry(1, w, h));
const rbox = (x, y, z, r = 0.05, s = 3) => geo(`rb${x}|${y}|${z}|${r}|${s}`, () => new RoundedBoxGeometry(x, y, z, s, r));
const cyl = (r, h, s = 16, r2 = r) => geo(`cyl${r}|${r2}|${h}|${s}`, () => new THREE.CylinderGeometry(r, r2, h, s));
const torus = (R, r, arc = TAU, rs = 10, ts = 36) => geo(`tor${R}|${r}|${arc}|${rs}|${ts}`, () => new THREE.TorusGeometry(R, r, rs, ts, arc));
const capsule = (r, l) => geo(`cap${r}|${l}`, () => new THREE.CapsuleGeometry(r, l, 6, 14));

// Flat geometry (in XY, thickness along +Z) wrapped onto a sphere of radius R, facing +Z.
function onSphere(g, R) {
  const c = g.index ? g.toNonIndexed() : g.clone();
  const p = c.attributes.position, n = c.attributes.normal, v = new THREE.Vector3(), nv = new THREE.Vector3(), q = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1);
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), p.getY(i), R).normalize();
    q.setFromUnitVectors(Z, v);
    v.multiplyScalar(R + p.getZ(i));
    p.setXYZ(i, v.x, v.y, v.z);
    nv.set(n.getX(i), n.getY(i), n.getZ(i)).applyQuaternion(q);
    n.setXYZ(i, nv.x, nv.y, nv.z);
  }
  return c;
}

const BLACK = 0x101018, WHITE = 0xffffff, BLUSH = 0xff8fb3, MOUTH = 0x3b1520, INK = 0x23252c;

// ---- Kart parts -----------------------------------------------------------
function chassisGeo() {
  // Side profile (shape x = local z, shape y = height) extruded across the kart width.
  const s = new THREE.Shape();
  s.moveTo(-1.08, 0.2);
  s.lineTo(0.95, 0.2);
  s.quadraticCurveTo(1.18, 0.22, 1.16, 0.34);
  s.quadraticCurveTo(1.1, 0.46, 0.8, 0.5);
  s.lineTo(0.3, 0.56);
  s.quadraticCurveTo(0.12, 0.58, 0.02, 0.5);
  s.lineTo(-0.72, 0.5);
  s.quadraticCurveTo(-0.95, 0.68, -1.08, 0.62);
  s.quadraticCurveTo(-1.17, 0.42, -1.08, 0.2);
  const depth = 0.86;
  const g = new THREE.ExtrudeGeometry(s, { depth, curveSegments: 12, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.07, bevelSegments: 5 });
  g.rotateY(-Math.PI / 2);
  g.translate(depth / 2, 0, 0);
  return g;
}

function bakeChassis(ch) {
  return bake(`chassis|${ch.id}`, (B) => {
    const body = ch.body, acc = ch.accent;
    B.add('paint', geo('chassis', chassisGeo), body);
    B.add('paint', rbox(0.22, 0.05, 0.62, 0.025), acc, T(0, 0.62, 0.55, 0.12));
    for (const sx of [-1, 1]) {
      B.add('paint', rbox(0.34, 0.28, 0.95, 0.12), body, T(sx * 0.6, 0.34, 0));
      B.add('paint', rbox(0.3, 0.1, 0.22, 0.045), INK, T(sx * 0.62, 0.38, 0.45));
      B.add('paint', rbox(0.36, 0.06, 0.9, 0.03), acc, T(sx * 0.6, 0.49, 0));
      B.add('glow', sphere(16, 12), 0xfff4d0, T(sx * 0.3, 0.4, 1.19, 0, 0, 0, 0.075, 0.06, 0.05));
      B.add('chrome', torus(0.08, 0.018, TAU, 6, 20), 0xe8ecf2, T(sx * 0.3, 0.4, 1.2));
      B.add('glow', rbox(0.18, 0.07, 0.03, 0.015), 0xff2a3c, T(sx * 0.48, 0.28, -1.285));
    }
    B.add('paint', rbox(1.22, 0.2, 0.24, 0.09), INK, T(0, 0.25, 1.24));
    B.add('paint', rbox(1.42, 0.18, 0.2, 0.08), INK, T(0, 0.26, -1.18));
    // engine with chrome intakes and exhausts
    B.add('paint', rbox(0.62, 0.3, 0.36, 0.09), INK, T(0, 0.72, -0.92));
    for (const sx of [-1, 1]) {
      B.add('chrome', cyl(0.07, 0.12, 14, 0.09), 0xe8ecf2, T(sx * 0.15, 0.92, -0.92));
      B.add('chrome', geo('exhaust', () => new THREE.CylinderGeometry(0.075, 0.09, 0.3, 16, 1, true).rotateX(Math.PI / 2)), 0xe8ecf2, T(sx * 0.35, 0.55, -1.1));
      B.add('chrome', torus(0.08, 0.016, TAU, 6, 20), 0xe8ecf2, T(sx * 0.35, 0.55, -1.245));
      B.add('rubber', cyl(0.065, 0.02, 12), 0x0a0a0a, T(sx * 0.35, 0.55, -1.23, Math.PI / 2));
    }
    // rear spoiler: accent wing with a body-colour centre stripe, painted fins, chrome struts
    B.add('paint', rbox(1.45, 0.07, 0.34, 0.03), acc, T(0, 0.98, -1.12));
    B.add('paint', rbox(0.3, 0.075, 0.345, 0.03), body, T(0, 0.98, -1.12));
    for (const sx of [-1, 1]) {
      B.add('paint', rbox(0.06, 0.34, 0.44, 0.03), body, T(sx * 0.72, 0.9, -1.12));
      B.add('chrome', cyl(0.03, 0.36, 8), 0xe8ecf2, T(sx * 0.3, 0.8, -1.1));
    }
    // seat + steering column
    B.add('rubber', rbox(0.56, 0.12, 0.5, 0.05), 0x2a2a32, T(0, 0.6, -0.35));
    B.add('rubber', rbox(0.56, 0.55, 0.12, 0.05), 0x2a2a32, T(0, 0.86, -0.62, -0.15));
    B.add('rubber', cyl(0.03, 0.42, 8), 0x2a2a32, T(0, 0.74, 0.42, -0.857));
  });
}

function bakeTire(ch) {
  return bake(`tire|${ch.accent}`, (B) => {
    // squashed torus = chunky rounded toy tyre, axle along X
    B.add('rubber', torus(0.235, 0.09, TAU, 14, 36), 0x1b1b1e, T(0, 0, 0, 0, Math.PI / 2, 0, 1, 1, 2));
    for (let i = 0; i < 16; i++) B.add('rubber', rbox(0.22, 0.05, 0.08, 0.02, 1), 0x1b1b1e, T(0, 0, 0, (i / 16) * TAU).multiply(T(0, 0.315, 0)));
    for (const sx of [-1, 1]) B.add('rubber', torus(0.232, 0.012, TAU, 6, 36), ch.accent, T(sx * 0.17, 0, 0, 0, Math.PI / 2));
  });
}

function bakeRim(ch) {
  return bake(`rim|${ch.accent}`, (B) => {
    B.add('chrome', cyl(0.16, 0.3, 20), 0xe8ecf2, T(0, 0, 0, 0, 0, Math.PI / 2));
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 5; i++) B.add('chrome', rbox(0.03, 0.24, 0.05, 0.012, 1), 0xf4f6fa, T(0, 0, 0, (i / 5) * TAU).multiply(T(sx * 0.155, 0.06, 0)));
      B.add('chrome', sphere(16, 12), ch.accent, T(sx * 0.16, 0, 0, 0, 0, 0, 0.035, 0.065, 0.065));
    }
  });
}

function plateMaterial(ch) {
  return geo(`plate|${ch.id}`, () => {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 64;
    const g = c.getContext('2d');
    const css = (h) => '#' + (h >>> 0).toString(16).padStart(6, '0');
    g.fillStyle = '#1a1030'; g.beginPath(); g.roundRect(0, 0, 128, 64, 14); g.fill();
    g.fillStyle = '#ffffff'; g.beginPath(); g.roundRect(5, 5, 118, 54, 10); g.fill();
    g.fillStyle = css(ch.body); g.fillRect(5, 46, 118, 8);
    g.font = '900 44px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 5; g.strokeStyle = '#1a1030'; g.lineJoin = 'round';
    const letter = (ch.name || '?').charAt(0).toUpperCase();
    g.strokeText(letter, 64, 29); g.fillStyle = css(ch.body); g.fillText(letter, 64, 29);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.3, metalness: 0.05 });
  });
}

// ---- Driver mascots -----------------------------------------------------------
// Every head is ~0.9 wide, centred on the head group origin, face toward +Z.
// Eyes are baked relative to eyeY so blinking is a scale.y on their own group.
const sphereZ = (rx, ry, rz, cy = 0, cz = 0) => (x, y) => cz + rz * Math.sqrt(Math.max(0, 1 - (x / rx) ** 2 - ((y - cy) / ry) ** 2));

function face(H, E, zAt, o = {}) {
  const { ey = 0.04, ex = 0.15, ew = 0.07, eh = 0.1, by = -0.08, bx = 0.26, my = -0.1, mouth = true, blush = true, eyeColor = BLACK, eyeCls = 'vinyl', dots = true } = o;
  for (const s of [-1, 1]) {
    const x = s * ex, z = zAt(x, ey), ry = Math.atan2(x, Math.max(z, 0.05)) * 0.8;
    E.add(eyeCls, sphere(), eyeColor, T(x, 0, z - 0.012, 0, ry, 0, ew, eh, 0.05));
    if (dots) E.add('glow', sphere(12, 8), WHITE, T(x - ew * 0.32, eh * 0.38, z + 0.03, 0, ry, 0, ew * 0.3, ew * 0.3, 0.018));
    if (blush) { const bxx = s * bx, bz = zAt(bxx, by); H.add('plush', sphere(16, 12), BLUSH, T(bxx, by, bz - 0.012, 0, Math.atan2(bxx, Math.max(bz, 0.05)), 0, 0.065, 0.036, 0.02)); }
  }
  if (mouth) H.add('vinyl', torus(0.05, 0.012, Math.PI, 6, 14), MOUTH, T(0, my + 0.05, zAt(0, my) - 0.004, 0, 0, Math.PI));
  return ey;
}

function blossomGeo() {
  // OpenAI-style blossom: six rounded loops in a hexagonal knot (~0.86 across before scaling).
  const loops = [];
  const L = 0.12, r = 0.1, pts = [];
  for (let j = 0; j <= 10; j++) { const a = -Math.PI / 2 + (j / 10) * Math.PI; pts.push([L + r * Math.cos(a), r * Math.sin(a)]); }
  for (let j = 1; j < 4; j++) pts.push([L - (j / 4) * 2 * L, r]);
  for (let j = 0; j <= 10; j++) { const a = Math.PI / 2 + (j / 10) * Math.PI; pts.push([-L + r * Math.cos(a), r * Math.sin(a)]); }
  for (let j = 1; j < 4; j++) pts.push([-L + (j / 4) * 2 * L, -r]);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU, rot = a + Math.PI / 2 + 0.5, d = 0.17;
    const cx = Math.cos(a) * d, cy = Math.sin(a) * d, cr = Math.cos(rot), sr = Math.sin(rot);
    const curve = new THREE.CatmullRomCurve3(pts.map(([x, y]) => new THREE.Vector3(cx + x * cr - y * sr, cy + x * sr + y * cr, (i % 2) * 0.012)), true, 'centripetal');
    loops.push(new THREE.TubeGeometry(curve, 72, 0.028, 8, true));
  }
  return mergeGeometries(loops);
}

function starShape(points, rOut, rIn, rot = 0) {
  const s = new THREE.Shape();
  for (let i = 0; i < points * 2; i++) {
    const a = rot + (i / (points * 2)) * TAU, r = i % 2 ? rIn : rOut;
    if (i === 0) s.moveTo(Math.sin(a) * r, Math.cos(a) * r); else s.lineTo(Math.sin(a) * r, Math.cos(a) * r);
  }
  s.closePath();
  return s;
}

function promptGlyph(B, cx, cy, z, flip = false) {
  // ">" chevron; the "_" cursor is a separate animated mesh
  const ry = flip ? Math.PI : 0, f = flip ? -1 : 1;
  B.add('glow', rbox(0.15, 0.045, 0.03, 0.015), WHITE, T(f * cx, cy + 0.042, z, 0, ry, -0.6));
  B.add('glow', rbox(0.15, 0.045, 0.03, 0.015), WHITE, T(f * cx, cy - 0.042, z, 0, ry, 0.6));
}

function designHead(ch) {
  const H = new Baker(), E = new Baker(), extras = {};
  const body = ch.body, acc = ch.accent;
  let eyeY = 0.04;
  switch (ch.species) {
    case 'clawd': {
      // Anthropic's Clawd: wide terracotta block, black rectangle eyes, arm nubs, four stubby legs
      const C = 0xd97757;
      H.add('vinyl', rbox(0.92, 0.6, 0.6, 0.14), C, T(0, 0.04, 0));
      for (const s of [-1, 1]) {
        H.add('vinyl', rbox(0.17, 0.15, 0.24, 0.05), C, T(s * 0.52, -0.02, 0));
        for (const sz of [-1, 1]) H.add('vinyl', rbox(0.13, 0.24, 0.13, 0.04), C, T(s * 0.24, -0.32, sz * 0.15));
        E.add('vinyl', rbox(0.085, 0.16, 0.04, 0.02), BLACK, T(s * 0.17, 0, 0.3));
        E.add('glow', sphere(12, 8), WHITE, T(s * 0.17 - 0.016, 0.045, 0.32, 0, 0, 0, 0.018, 0.018, 0.01));
        H.add('plush', rbox(0.1, 0.045, 0.02, 0.012), BLUSH, T(s * 0.3, -0.1, 0.3));
      }
      eyeY = 0.1;
      break;
    }
    case 'gpt': {
      const R = 0.45, zAt = sphereZ(R, R * 0.96, R * 0.96);
      H.add('vinyl', sphere(), body, T(0, 0, 0, 0, 0, 0, R, R * 0.96, R * 0.96));
      const bl = geo('blossom', blossomGeo);
      H.add('vinyl', onSphere(bl.clone().scale(0.56, 0.56, 1), 0.435), WHITE, T(0, 0.03, 0, 0.1, Math.PI, 0));
      H.add('vinyl', onSphere(bl.clone().scale(0.24, 0.24, 1), 0.437), WHITE, T(0, 0, 0, -0.62, 0, 0));
      eyeY = face(H, E, zAt, { ey: -0.02, ex: 0.15, by: -0.13, my: -0.15 });
      break;
    }
    case 'codex': {
      // terminal monitor-cloud with a glowing ">_" face and small headphones
      const D = 0x2c2d36;
      H.add('vinyl', rbox(0.9, 0.7, 0.62, 0.24), D, T(0, 0.02, 0));
      for (const x of [-0.2, 0.18]) H.add('vinyl', sphere(), D, T(x, 0.3, -0.06, 0, 0, 0, 0.22, 0.16, 0.24));
      H.add('vinyl', rbox(0.72, 0.5, 0.06, 0.06), 0x0b0c11, T(0, 0.02, 0.3));
      promptGlyph(H, -0.12, 0.05, 0.335);
      extras.cursor = bake(`cursor`, (B) => B.add('glow', rbox(0.14, 0.045, 0.03, 0.015), WHITE, T(0.07, -0.03, 0.335)));
      for (const s of [-1, 1]) H.add('plush', sphere(16, 12), BLUSH, T(s * 0.26, -0.15, 0.335, 0, 0, 0, 0.055, 0.03, 0.012));
      // back badge so it reads from the chase camera
      promptGlyph(H, -0.08, 0.04, -0.315, true);
      H.add('glow', rbox(0.12, 0.04, 0.02, 0.012), WHITE, T(-0.05, -0.04, -0.315));
      H.add('vinyl', torus(0.47, 0.032, Math.PI, 10, 40), 0xe6e6ee, T(0, 0.02, -0.02));
      for (const s of [-1, 1]) {
        H.add('vinyl', cyl(0.13, 0.1, 24), WHITE, T(s * 0.49, 0.02, -0.02, 0, 0, Math.PI / 2));
        H.add('plush', cyl(0.1, 0.04, 20), 0x3a3a46, T(s * 0.44, 0.02, -0.02, 0, 0, Math.PI / 2));
      }
      break;
    }
    case 'gemini': {
      const r = 0.48, c = r * 0.14, s = new THREE.Shape();
      s.moveTo(0, r);
      s.quadraticCurveTo(c, c, r, 0); s.quadraticCurveTo(c, -c, 0, -r);
      s.quadraticCurveTo(-c, -c, -r, 0); s.quadraticCurveTo(-c, c, 0, r);
      const star = geo('geminiStar', () => new THREE.ExtrudeGeometry(s, { depth: 0.24, curveSegments: 20, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 5 }).translate(0, 0, -0.12));
      H.add('vinyl', star, grad([0x3c7cf4, 0x4f8ff7, 0x9b72cb, 0xd96570], (x, y) => 0.5 - (y * 0.75 - x * 0.45)), T(0, 0.05, 0));
      eyeY = face(H, E, () => 0.2, { ey: 0.09, ex: 0.075, ew: 0.05, eh: 0.072, bx: 0.15, by: 0.02, my: -0.02 });
      break;
    }
    case 'grok': {
      const R = 0.44, zAt = sphereZ(R, R, R);
      H.add('vinyl', sphere(), 0x141414, T(0, 0, 0, 0, 0, 0, R));
      H.add('vinyl', geo('grokRing', () => new THREE.TorusGeometry(0.55, 0.04, 12, 72).rotateY(Math.PI / 2)), 0xf2f2f2, T(0, 0, 0, 0, 0, -0.75));
      eyeY = face(H, E, zAt, { ey: 0.04, ex: 0.18, ew: 0.07, eh: 0.095, eyeColor: 0xd8f0ff, eyeCls: 'glow', dots: false, mouth: false, by: -0.1, bx: 0.27 });
      break;
    }
    case 'llama': {
      const FUR = 0xf4ece0, zAt = sphereZ(0.36, 0.31, 0.34, 0.14, 0.04);
      H.add('plush', capsule(0.15, 0.3), FUR, T(0, -0.22, -0.04));
      H.add('plush', sphere(), FUR, T(0, 0.14, 0.04, 0, 0, 0, 0.36, 0.31, 0.34));
      H.add('plush', sphere(), 0xfff9f0, T(0, 0.03, 0.3, 0, 0, 0, 0.19, 0.13, 0.15));
      for (const s of [-1, 1]) H.add('vinyl', sphere(12, 8), 0x5a3a3a, T(s * 0.045, 0.08, 0.44, 0, 0, 0, 0.022, 0.016, 0.012));
      for (const [x, y, z, r] of [[0, 0.46, 0.08, 0.1], [-0.1, 0.43, 0.02, 0.09], [0.1, 0.43, 0.02, 0.09], [0, 0.44, -0.08, 0.09], [-0.06, 0.4, 0.16, 0.07], [0.06, 0.4, 0.16, 0.07]]) H.add('plush', sphere(16, 12), FUR, T(x, y, z, 0, 0, 0, r));
      const banana = geo('banana', () => {
        const g = new THREE.CapsuleGeometry(0.06, 0.26, 6, 12), p = g.attributes.position;
        for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) - 3 * p.getY(i) ** 2 * (1 - 0.35 * Math.abs(p.getY(i)) / 0.19));
        g.computeVertexNormals();
        return g;
      });
      for (const s of [-1, 1]) {
        const ry = s < 0 ? Math.PI : 0;
        H.add('plush', banana, FUR, T(s * 0.24, 0.47, -0.02, 0, ry, -0.5));
        H.add('plush', banana, 0xffb8c8, T(s * 0.245, 0.47, 0.02, 0, ry, -0.5, 0.6, 0.85, 0.6));
      }
      H.add('vinyl', torus(0.17, 0.065, TAU, 12, 28), 0x0866ff, T(0, -0.3, -0.03, Math.PI / 2));
      H.add('vinyl', rbox(0.13, 0.28, 0.05, 0.025), 0x0866ff, T(0.09, -0.44, -0.2, 0.25, 0, -0.15));
      eyeY = face(H, E, zAt, { ey: 0.22, ex: 0.14, ew: 0.06, eh: 0.085, by: 0.1, bx: 0.23, my: 0.0 });
      break;
    }
    case 'whale': {
      const B = 0x4d6bfe, zAt = sphereZ(0.46, 0.4, 0.5);
      const belly = new THREE.Color(WHITE), blue = new THREE.Color(B);
      H.add('vinyl', sphere(36, 24), (x, y, z, out) => out.lerpColors(belly, blue, clamp((y + 0.16 - 0.25 * z) / 0.05 + 0.5, 0, 1)), T(0, 0, 0, 0, 0, 0, 0.46, 0.4, 0.5));
      for (const s of [-1, 1]) H.add('vinyl', sphere(16, 12), B, T(s * 0.42, -0.16, 0.08, 0, 0, s * -0.5, 0.11, 0.035, 0.08));
      H.add('vinyl', cyl(0.03, 0.12, 10), 0x8fd6ff, T(0, 0.44, 0.04));
      for (const [x, y, z, r] of [[0, 0.54, 0.04, 0.06], [-0.08, 0.5, 0.04, 0.05], [0.08, 0.5, 0.04, 0.05], [0, 0.5, -0.04, 0.045]]) H.add('vinyl', sphere(16, 12), 0x9fdcff, T(x, y, z, 0, 0, 0, r));
      extras.tail = bake('whaleTail', (T2) => {
        T2.add('vinyl', sphere(16, 12), B, T(0, 0.04, -0.08, 0.4, 0, 0, 0.11, 0.1, 0.18));
        for (const s of [-1, 1]) T2.add('vinyl', sphere(16, 12), B, T(s * 0.13, 0.16, -0.2, 0.5, 0, s * 0.35, 0.18, 0.04, 0.1));
      });
      extras.tailPos = [0, 0.02, -0.42];
      eyeY = face(H, E, zAt, { ey: 0.04, ex: 0.17, by: -0.06, bx: 0.28, my: -0.09 });
      break;
    }
    case 'lechat': {
      // Le Chat in voxels: 6x4x4 bevelled cubes (hidden interior skipped) + pixel ears, Mistral stripes
      const S = 0.15, cube = rbox(S * 1.01, S * 1.01, S * 1.01, 0.02, 2);
      const rows = [0xfa520f, 0xff8205, 0xffaf00, 0xffd800, 0xffd800, 0xffe14d];
      const cells = new Set();
      for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) cells.add(`${i},${j},${k}`);
      for (const k of [1, 2]) for (const i of [0, 1, 4, 5]) cells.add(`${i},4,${k}`);
      for (const k of [1, 2]) for (const i of [0, 5]) cells.add(`${i},5,${k}`);
      const has = (i, j, k) => cells.has(`${i},${j},${k}`);
      for (const key of cells) {
        const [i, j, k] = key.split(',').map(Number);
        if (has(i - 1, j, k) && has(i + 1, j, k) && has(i, j - 1, k) && has(i, j + 1, k) && has(i, j, k - 1) && has(i, j, k + 1)) continue;
        H.add('vinyl', cube, rows[j], T((i - 2.5) * S, (j - 1.75) * S, (k - 1.5) * S));
      }
      H.add('vinyl', rbox(0.07, 0.05, 0.03, 0.015), 0xd9416a, T(0, -0.1, 0.305));
      eyeY = face(H, E, () => 0.31, { ey: 0.0, ex: 0.16, ew: 0.065, eh: 0.09, by: -0.13, bx: 0.3, my: -0.15 });
      break;
    }
    case 'copilot': {
      const blob = geo('blob', () => {
        const g = new THREE.SphereGeometry(1, 36, 26), p = g.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + 0.05 * Math.sin(3 * x + 1) * Math.cos(2.5 * y) + 0.03 * Math.sin(4 * z);
          p.setXYZ(i, x * k, (y < 0 ? y * 0.85 : y) * k, z * k);
        }
        g.computeVertexNormals();
        return g;
      });
      const zAt = sphereZ(0.47, 0.42, 0.44);
      H.add('vinyl', blob, grad([0x2bd9c4, 0x0078d4, 0x8a4bd8, 0xff8a3d], (x, y) => 0.5 - y * 1.0 + x * 0.55), T(0, 0, 0, 0, 0, 0, 0.47, 0.44, 0.44));
      // aviator goggles pushed up on the forehead
      H.add('vinyl', torus(0.44, 0.028, TAU, 8, 48), 0x6b4428, T(0, 0.17, -0.01, Math.PI / 2 - 0.12, 0, 0, 1, 0.93, 1));
      for (const s of [-1, 1]) {
        const x = s * 0.13, y = 0.21, z = zAt(x, y) + 0.03, rx = -Math.atan2(y, z), ry = Math.atan2(x, z);
        H.add('chrome', torus(0.085, 0.024, TAU, 8, 24), 0xd9b56a, T(x, y, z, rx, ry, 0));
        H.add('vinyl', sphere(), 0x63d4ff, T(x, y, z - 0.005, rx, ry, 0, 0.08, 0.08, 0.035));
      }
      H.add('chrome', rbox(0.08, 0.03, 0.03, 0.012), 0xd9b56a, T(0, 0.22, zAt(0, 0.22) + 0.03, -0.45));
      eyeY = face(H, E, zAt, { ey: -0.02, ex: 0.15, by: -0.12, bx: 0.27, my: -0.14 });
      break;
    }
    case 'qwen':
    default: {
      const R = 0.45, zAt = sphereZ(R, R * 0.95, R * 0.95);
      H.add('vinyl', sphere(), body, T(0, 0, 0, 0, 0, 0, R, R * 0.95, R * 0.95));
      const crest = geo('qwenCrest', () => new THREE.ExtrudeGeometry(starShape(6, 0.24, 0.14), { depth: 0.07, curveSegments: 4, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.03, bevelSegments: 4 }).translate(0, 0, -0.035));
      H.add('vinyl', crest, grad([0x7a52f0, 0x615ced, 0x34d1bf], (x, y) => (y - 0.3) / 0.45), T(0, 0.5, -0.02));
      H.add('vinyl', cyl(0.11, 0.05, 6), grad([0x615ced, 0x34d1bf], (x, y) => (y + 0.06) / 0.2), T(0, 0.06, -0.42, Math.PI / 2, 0, 0));
      eyeY = face(H, E, zAt, { ey: 0.0, ex: 0.15, by: -0.11, bx: 0.27, my: -0.13 });
      break;
    }
  }
  return { head: H.geos(), eyes: E.geos(), eyeY, extras };
}

// ---- Kart model -----------------------------------------------------------
export function buildModel(character) {
  const root = new THREE.Group();     // tilt (slope pitch, accel pitch, lean)
  const shell = new THREE.Group();    // hop offset, squash, spin, shake
  root.add(shell);
  const chassis = meshes(new THREE.Group(), bakeChassis(character));
  shell.add(chassis);

  const plate = new THREE.Mesh(geo('plateGeo', () => new THREE.PlaneGeometry(0.34, 0.17)), plateMaterial(character));
  plate.position.set(0, 0.25, 1.366);
  chassis.add(plate);

  const wheelMount = new THREE.Group();
  wheelMount.position.set(0, 0.9, 0.27);
  wheelMount.rotation.x = 0.71;
  chassis.add(wheelMount);
  const steeringWheel = meshes(new THREE.Group(), bake(`steer|${character.accent}`, (B) => {
    B.add('paint', torus(0.16, 0.038, TAU, 10, 24), 0x1a1a1f);
    B.add('paint', rbox(0.3, 0.045, 0.035, 0.015), character.accent);
    B.add('paint', cyl(0.05, 0.05, 14), character.accent, T(0, 0, 0.02, Math.PI / 2));
  }));
  wheelMount.add(steeringWheel);

  // wheels: pivot (steer) -> spin -> tyre + chrome rim
  const wheels = [];
  const tire = bakeTire(character), rim = bakeRim(character);
  for (const [x, z, front] of [[0.75, 0.85, true], [-0.75, 0.85, true], [0.75, -0.85, false], [-0.75, -0.85, false]]) {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.32, z);
    const spin = new THREE.Group();
    pivot.add(spin);
    meshes(spin, tire); meshes(spin, rim);
    if (!front) spin.scale.setScalar(1.08);
    chassis.add(pivot);
    wheels.push({ pivot, spin, front });
  }

  // driver: the mascot itself, sitting in the seat (no extra body); `driver` pivots at the seat for lean and hops
  const driver = new THREE.Group();
  driver.position.set(0, SEAT_Y, -0.32);
  shell.add(driver);

  const spec = geo(`head|${character.id}|${character.species}`, () => designHead(character));
  const head = meshes(new THREE.Group(), spec.head);
  let eyes = null, cursor = null, tail = null;
  if (Object.keys(spec.eyes).length) {
    eyes = meshes(new THREE.Group(), spec.eyes);
    eyes.position.y = spec.eyeY;
    head.add(eyes);
  }
  if (spec.extras.cursor) head.add(cursor = meshes(new THREE.Group(), spec.extras.cursor));
  if (spec.extras.tail) {
    head.add(tail = meshes(new THREE.Group(), spec.extras.tail));
    tail.position.fromArray(spec.extras.tailPos);
  }
  const headMount = new THREE.Group();
  const bottom = geo(`headMin|${character.id}`, () => Math.min(...Object.values(spec.head).map((g) => (g.computeBoundingBox(), g.boundingBox.min.y))));
  headMount.position.y = -bottom - 0.06; // sink a touch into the cushion
  headMount.add(head);
  driver.add(headMount);

  return { root, shell, wheels, steeringWheel, driver, headMount, head, eyes, cursor, tail };
}

const SEAT_Y = 0.66; // top of the seat cushion

// Just the mascot (no kart): the crowd's mini "sub agent" fans. Geometry is cached, so the discarded kart costs little.
export function buildMascot(character) {
  return new THREE.Group().add(buildModel(character).headMount);
}

// ---- Kart -------------------------------------------------------------------
export class Kart {
  constructor({ character, isPlayer = false, speedMul = 1 }) {
    this.character = character;
    this.isPlayer = isPlayer;
    this.name = character.name;
    const st = character.stats || { speed: 3, accel: 3, handling: 3, weight: 3 };
    this.diffMul = speedMul;
    this.maxSpeed = BASE_TOP * speedMul * (1 + (st.speed - 3) * 0.04); // stats 1..5 -> -8%..+8%
    this.accel = BASE_ACCEL * (1 + (st.accel - 3) * 0.12);
    this.handling = 1 + (st.handling - 3) * 0.09;
    this.weight = 0.6 + st.weight * 0.2;
    this.radius = 1.3;
    this.speedMul = 1;
    this._phase = Math.random() * TAU; // desyncs idle animations between karts
    this._celebT = 0;

    this.mesh = new THREE.Group();
    this.mesh.name = `kart-${character.id || character.name}`;
    this.position = this.mesh.position;
    this.model = buildModel(character);
    this.mesh.add(this.model.root);

    this.velocity = new THREE.Vector3();
    this.input = { throttle: 0, steer: 0, drift: false, useItem: false };
    this.shielded = false;
    this.item = null;
    this.itemRolling = false;

    this._unsub = [
      bus.on('countdown', (e) => { if (e && e.n === 3) { this._rocketArmed = true; this._pressStart = -1; } }),
      bus.on('go', () => this._onGo()),
    ];
    this.reset(new THREE.Vector3(), 0);
  }

  reset(position, heading) {
    this.position.copy(position);
    this.heading = heading;
    this.mesh.rotation.set(0, heading, 0);
    this.velocity.set(0, 0, 0);
    this.speed = 0;
    this.steer = 0;
    this.yawRate = 0;
    this.frozen = false;
    this.isDrifting = false; this.driftDir = 1; this.driftLevel = 0; this.driftTime = 0;
    this.boostTime = 0; this.boostStrength = 0;
    this.spinTime = 0; this._spinDur = 1; this.slickTime = 0;
    this.stallTime = 0;
    this.airborne = false; this._hopY = 0; this._hopV = 0; this._hopWindow = 0; this._landT = 10; this._landAmp = 0.06; this._hopping = false;
    this.vy = 0; this._grade = 0; this._grounded = true; this._flying = false; this._airT = 0; this._safeIndex = -1;
    this.invulnTime = 0; this.mesh.visible = true; this._visSlope = 0;
    this.scrambleTime = 0; this.sudoTime = 0; this.autoTime = 0; // item effects: Prompt Injection, sudo, Autocomplete
    this.onRoad = true;
    this.shielded = false; this.item = null; this.itemRolling = false;
    this.tokens = 0;
    this.lap = 0; this.progress = 0; this.place = 1; this.finished = false; this.finishTime = 0;
    this.trackIndex = -1; this.trackU = 0; this.lateral = 0; this.checkpoint = 0;
    this.slope = 0;
    this._driftHeld = false; this._padCd = 0; this._wallCd = 0;
    this._time = 0; this._pressStart = -1; this._rocketArmed = false;
    this._wheelSpin = 0; this._driftYaw = 0; this._lean = 0; this._pitch = 0; this._accelF = 0; this._headYaw = 0;
    this._blink = 1 + Math.random() * 3;
  }

  boost(duration, strength = 1, source = 'item') {
    if (this.spinTime > 0) return;
    this.boostStrength = this.boostTime > 0 ? Math.max(this.boostStrength, strength) : strength;
    this.boostTime = Math.max(this.boostTime, duration);
    // instant kick for juice, capped at the boosted top speed
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const vF = this.velocity.x * fx + this.velocity.z * fz;
    const cap = this.maxSpeed * this.speedMul * (1 + BOOST_TOP * this.boostStrength);
    const kick = clamp(cap - vF, 0, 4 * strength);
    this.velocity.x += fx * kick; this.velocity.z += fz * kick;
    bus.emit('boost', { kart: this, source });
  }

  spinOut(duration = 1.4) {
    if (this.spinTime > 0 || this.invulnTime > 0 || this.sudoTime > 0) return;
    this.spinTime = duration;
    this._spinDur = duration;
    this._endDrift(false);
    this.boostTime = 0;
    bus.emit('spin', { kart: this });
    const lost = Math.min(3, this.tokens);
    if (lost) { this.tokens -= lost; bus.emit('tokens-lost', { kart: this, count: lost }); }
  }

  // Recovery: back onto the last road sample the kart drove on (or the nearest one), facing along the track,
  // stopped, with a short invulnerable blink.
  // Ramp kick (course hazards): leave the road with this upward speed; the normal air and landing code takes over.
  launch(vy) {
    if (this._flying || this.frozen) return;
    this._grounded = false; this._airT = 0; this.vy = Math.max(this.vy, vy); this.position.y += 0.05;
  }

  respawn(track) {
    const S = track.samples;
    const i = this._safeIndex >= 0 && this._safeIndex < S.length ? this._safeIndex : track.getClosest(this.position).index;
    const s = S[i];
    this.position.copy(s.pos).addScaledVector(s.right, clamp(this.lateral || 0, -6, 6));
    this.heading = Math.atan2(s.tangent.x, s.tangent.z);
    this.velocity.set(0, 0, 0); this.speed = 0; this.vy = 0;
    this._endDrift(false);
    this.spinTime = 0; this.boostTime = 0;
    this._hopping = false; this._hopY = 0; this._hopV = 0;
    this._grounded = true; this._flying = false; this.airborne = false; this._airT = 0; this._grade = 0;
    this.trackIndex = i;
    this.invulnTime = RESPAWN_INVULN;
    bus.emit('respawn', { kart: this });
  }

  dispose() {
    for (const off of this._unsub) off();
    this._unsub = [];
    this.mesh.removeFromParent();
  }

  _onGo() {
    if (!this._rocketArmed) return;
    this._rocketArmed = false;
    if (this._pressStart < 0) return;
    const held = this._time - this._pressStart;
    if (held <= ROCKET_WINDOW + 1 / 30) this.boost(1.1, 1, 'rocket-start');
    else if (this.isPlayer) this.stallTime = 0.7; // shortcut: AI can't time the press, so only players stall
  }

  _endDrift(reward) {
    if (!this.isDrifting) return;
    const level = this.driftLevel;
    this.isDrifting = false;
    this.driftLevel = 0;
    this.driftTime = 0;
    bus.emit('drift-end', { kart: this });
    if (reward && level > 0) {
      bus.emit('mini-turbo', { kart: this, level });
      this.boost(TURBO_TIME[level], TURBO_POWER[level], 'mini-turbo');
    }
  }

  update(dt, track) {
    this._time += dt;
    const inp = this.input;
    if (this.frozen) {
      if (inp.throttle > 0.3) { if (this._pressStart < 0) this._pressStart = this._time; } else this._pressStart = -1;
      this.velocity.set(0, 0, 0);
      this.speed = 0;
      this._follow(track, dt);
      this._animate(dt);
      return;
    }

    this.boostTime = Math.max(0, this.boostTime - dt);
    this.spinTime = Math.max(0, this.spinTime - dt);
    this.slickTime = Math.max(0, this.slickTime - dt);
    this.stallTime = Math.max(0, this.stallTime - dt);
    this.invulnTime = Math.max(0, this.invulnTime - dt);
    this.scrambleTime = Math.max(0, this.scrambleTime - dt);
    this.sudoTime = Math.max(0, this.sudoTime - dt);
    this.autoTime = Math.max(0, this.autoTime - dt);
    this._padCd -= dt; this._wallCd -= dt; this._hopWindow -= dt; this._landT += dt;
    const spun = this.spinTime > 0;

    // hop + drift state machine
    const driftPressed = !!inp.drift && !spun;
    if (driftPressed && !this._driftHeld && !this.airborne) {
      this.airborne = true; this._hopping = true; this._hopV = HOP_VEL; this._hopY = 0; this._hopWindow = 0.6;
      bus.emit('hop', { kart: this });
    }
    this._driftHeld = driftPressed;
    let steerIn = clamp(inp.steer || 0, -1, 1);
    if (this.scrambleTime > 0) steerIn = clamp(steerIn * 0.5 + 0.8 * Math.sin(this._time * 6.3 + this._phase), -1, 1); // Prompt Injection
    if (this.isDrifting) {
      if (!driftPressed || this.speed < MIN_DRIFT_SPEED * 0.65) this._endDrift(!driftPressed);
      else {
        this.driftTime += dt * (1 + 0.35 * Math.max(0, steerIn * this.driftDir));
        this.driftLevel = this.driftTime >= DRIFT_LEVELS[2] ? 3 : this.driftTime >= DRIFT_LEVELS[1] ? 2 : this.driftTime >= DRIFT_LEVELS[0] ? 1 : 0;
      }
    } else if (driftPressed && this._hopWindow > 0 && Math.abs(steerIn) > 0.3 && this.speed > MIN_DRIFT_SPEED) {
      this.isDrifting = true; this.driftDir = steerIn > 0 ? 1 : -1; this.driftTime = 0; this.driftLevel = 0;
      bus.emit('drift-start', { kart: this });
    }

    const prevSpeed = this.speed;
    const n = Math.max(1, Math.ceil(dt / STEP));
    const h = dt / n;
    for (let i = 0; i < n; i++) this._step(h, steerIn, spun);

    this._follow(track, dt);
    this._accelF = lerp(this._accelF, (this.speed - prevSpeed) / Math.max(dt, 1e-4), 1 - Math.exp(-8 * dt));
    this._animate(dt);
  }

  _step(h, steerIn, spun) {
    const v = this.velocity;
    this.steer += ((spun ? 0 : steerIn) - this.steer) * (1 - Math.exp(-14 * h));

    // hop vertical motion (visual offset)
    if (this._hopping) {
      this._hopV -= HOP_GRAVITY * h;
      this._hopY += this._hopV * h;
      if (this._hopY <= 0) {
        this._hopY = 0; this._hopping = false;
        if (!this._flying) { this._landT = 0; this._landAmp = 0.06; bus.emit('land', { kart: this, strength: 0 }); }
      }
      this.airborne = this._hopping || this._flying;
    }

    // steering (yaw > 0 = turning right = heading decreases)
    let fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    let vF = v.x * fx + v.z * fz;
    const sp = Math.abs(vF);
    let yaw = 0;
    if (!spun) {
      if (this.isDrifting) {
        const into = this.steer * this.driftDir; // +1 tightens, -1 widens
        yaw = this.driftDir * this.handling * (1.3 + 0.7 * into); // steer in = tight arc, out = wide, never straight
      } else {
        const frac = Math.min(1, sp / this.maxSpeed);
        yaw = this.steer * this.handling * lerp(2.7, 1.55, frac) * clamp(sp / 4, 0, 1) * (vF >= -0.5 ? 1 : -1);
      }
      if (this.airborne) yaw *= 0.7;
    }
    this.heading = wrapAngle(this.heading - yaw * h);
    this.yawRate = yaw;

    // decompose velocity in the new heading frame
    fx = Math.sin(this.heading); fz = Math.cos(this.heading);
    const rx = -fz, rz = fx;
    vF = v.x * fx + v.z * fz;
    let vR = v.x * rx + v.z * rz;

    // longitudinal
    const boosting = this.boostTime > 0 && !spun;
    let top = this.maxSpeed * this.speedMul * (1 + this.tokens * TOKEN_SPEED_BONUS);
    if (boosting) top *= 1 + BOOST_TOP * this.boostStrength;
    if (this.sudoTime > 0) top *= 1.15;
    else if (!this.onRoad) top *= OFFROAD_CAP;
    let thr = spun || this.stallTime > 0 ? 0 : clamp(this.input.throttle || 0, -1, 1);
    if (boosting) thr = 1;
    const accel = this.accel * (boosting ? 1 + BOOST_ACCEL * this.boostStrength : 1);
    if (spun) {
      vF *= Math.exp(-1.8 * h);
    } else if (thr > 0.01) {
      if (vF < 0) vF = Math.min(0, vF + BRAKE * thr * h);
      // no else: accelerate in the same step braking reaches 0, or an uphill slope pins a stopped kart at 0
      if (vF >= 0) {
        const target = top * thr;
        if (vF < target) vF = Math.min(target, vF + accel * thr * Math.max(0.04, 1 - (vF / target) ** 2) * h);
      }
    } else if (thr < -0.01) {
      if (vF > 0.5) vF = Math.max(0, vF + BRAKE * thr * h);
      else if (vF > -REVERSE_TOP * -thr) vF = Math.max(-REVERSE_TOP * -thr, vF + this.accel * 0.6 * thr * h);
    } else {
      vF = vF > 0 ? Math.max(0, vF - COAST * h) : Math.min(0, vF + COAST * h);
    }
    if (vF > top) vF = top + (vF - top) * Math.exp(-(this.onRoad ? 1.6 : 3.5) * h);
    if (!this._flying) vF -= SLOPE_GRAVITY * this.slope * h;

    // lateral grip; part of the scrubbed lateral speed is returned forward so drifts keep momentum
    let grip = spun ? SPIN_GRIP : this.airborne ? AIR_GRIP : this.isDrifting ? DRIFT_GRIP : this.onRoad ? ROAD_GRIP : OFFROAD_GRIP;
    if (this.slickTime > 0 && !this.airborne) grip *= 0.22; // coolant: slides wide
    const newR = vR * Math.exp(-grip * h);
    if (!spun && vF > 0) vF += Math.abs(vR - newR) * (this.isDrifting ? 0.85 : 0.6);
    vR = newR;

    v.set(fx * vF + rx * vR, 0, fz * vF + rz * vR);
    this.speed = vF;
    this.position.x += v.x * h;
    this.position.z += v.z * h;
  }

  // Ground follow, walls, off-road and boost pads (once per frame).
  _follow(track, dt) {
    if (!track) return;
    let c = track.getClosest(this.position, this.trackIndex >= 0 ? this.trackIndex : undefined, _closest);
    // recovery: far under or beside the road (wrong level, thrown out) or stuck in the air
    if (!this.frozen && (c.point.y - this.position.y > RESPAWN_BELOW || Math.abs(c.lateral) > RESPAWN_SIDE || this._airT > MAX_AIR_TIME)) {
      this.respawn(track);
      c = track.getClosest(this.position, this.trackIndex, _closest);
    }
    this.trackIndex = c.index;
    let lat = c.lateral;
    const limit = track.wallLimit - WALL_MARGIN;
    if (!this.frozen && Math.abs(lat) > limit) {
      const side = Math.sign(lat);
      this.position.addScaledVector(c.right, -side * (Math.abs(lat) - limit));
      lat = side * limit;
      const vn = this.velocity.dot(c.right) * side;
      if (vn > 0) {
        this.velocity.addScaledVector(c.right, -side * vn);
        const strength = clamp(vn / 20, 0, 1);
        this.velocity.multiplyScalar(Math.max(0, 1 - 0.3 * strength - 0.5 * dt));
        // turn the nose to run along the wall instead of into it
        const along = this.velocity.dot(c.tangent) >= 0 ? 1 : -1;
        const wallHeading = Math.atan2(c.tangent.x * along, c.tangent.z * along);
        const fwdIntoWall = (Math.sin(this.heading) * c.right.x + Math.cos(this.heading) * c.right.z) * side;
        if (fwdIntoWall > 0) this.heading = wrapAngle(this.heading + wrapAngle(wallHeading - this.heading) * Math.min(1, 6 * dt + strength * 0.5));
        this.speed = this.velocity.x * Math.sin(this.heading) + this.velocity.z * Math.cos(this.heading);
        if (strength > 0.04 && this._wallCd <= 0) {
          this._wallCd = 0.3;
          bus.emit('wall-hit', { kart: this, strength });
        }
      }
    }
    this.lateral = lat;
    this.onRoad = Math.abs(lat) <= track.width / 2;
    this._vertical(c, dt, track.samples?.[c.index]?.curvature ?? 0);
    if (this._grounded && this.onRoad && !this.frozen) this._safeIndex = c.index;

    // slope along the kart's forward direction (uphill > 0)
    const S = track.samples;
    if (S && S.length > 4) {
      const N = S.length, a = S[(c.index - 2 + N) % N].pos, b = S[(c.index + 2) % N].pos;
      const dx = b.x - a.x, dz = b.z - a.z, ds = Math.hypot(dx, dz) || 1;
      const alongFwd = (Math.sin(this.heading) * dx + Math.cos(this.heading) * dz) / ds;
      this.slope = clamp(((b.y - a.y) / ds) * alongFwd, -0.2, 0.2);
    }

    if (!this.frozen && this._padCd <= 0 && track.boostPads) {
      for (const p of track.boostPads) {
        const dx = this.position.x - p.position.x, dz = this.position.z - p.position.z;
        const sh = Math.sin(p.heading), ch = Math.cos(p.heading);
        const along = dx * sh + dz * ch, across = -dx * ch + dz * sh;
        if (Math.abs(along) < (p.length || 6) / 2 + 0.6 && Math.abs(across) < (p.width || 4) / 2 + 0.5 && Math.abs(this.position.y - p.position.y) < 2.5) {
          this._padCd = 0.5;
          this.boost(1.2, 1, 'pad');
          break;
        }
      }
    }
  }

  // Vertical motion. On the ground the kart rides the road and vy is the motion along the slope; when the road
  // falls away faster than GRAVITY would pull the kart down (ramp lip, drop to a lower floor) it flies ballistically.
  _vertical(c, dt, curvature) {
    const g = c.point.y, t = c.tangent, th = Math.hypot(t.x, t.z) || 1;
    const along = (this.velocity.x * t.x + this.velocity.z * t.z) / th;
    // rise per unit of along-track speed; the ground under the kart moves along the centerline faster on the
    // inside of a bend (flat road cross-section)
    const grade = (t.y / th) / Math.max(0.3, 1 - curvature * c.lateral);
    const roadVy = grade * along;
    if (this.frozen) { this.position.y = g; this.vy = 0; this._grounded = true; this._grade = grade; }
    else if (this._grounded) {
      // last frame's grade at this frame's speed: only a change of slope (not of speed) can lift the kart off
      const vLaunch = this._grade * along;
      if (g < this.position.y + vLaunch * dt - 0.5 * (GRAVITY + STICK) * dt * dt) {
        this._grounded = false; this._airT = 0;
        this.position.y += vLaunch * dt - 0.5 * GRAVITY * dt * dt;
        this.vy = vLaunch - GRAVITY * dt;
      } else { this.position.y = g; this.vy = roadVy; this._grade = grade; }
    } else {
      this.position.y += this.vy * dt - 0.5 * GRAVITY * dt * dt;
      this.vy -= GRAVITY * dt;
      this._airT += dt;
      if (this.position.y <= g) {
        if (this._flying) {
          const strength = clamp((roadVy - this.vy) / 25, 0, 1);
          this._landT = 0; this._landAmp = 0.06 + 0.14 * strength;
          bus.emit('land', { kart: this, strength });
        }
        this._grounded = true; this._flying = false; this._airT = 0;
        this.position.y = g; this.vy = roadVy; this._grade = grade;
      } else if (!this._flying && this.position.y - g > JUMP_GAP) {
        this._flying = true;
        bus.emit('jump', { kart: this });
      }
    }
    this.airborne = this._hopping || this._flying;
    this.velocity.y = this.vy;
  }

  _animate(dt) {
    const m = this.model, t = this._time;
    const k = (rate) => 1 - Math.exp(-rate * dt);
    this.mesh.rotation.set(0, this.heading, 0);

    this._wheelSpin += (this.speed / 0.32) * dt;
    const steerVis = this.isDrifting ? -this.driftDir * 0.55 + this.steer * 0.3 : this.steer;
    for (const w of m.wheels) {
      w.spin.rotation.x = this._wheelSpin;
      if (w.front) w.pivot.rotation.y = lerp(w.pivot.rotation.y, -steerVis * 0.42, k(18));
    }
    m.steeringWheel.rotation.z = -this.steer * 1.4;

    const frac = clamp(Math.abs(this.speed) / this.maxSpeed, 0, 1.3);
    const leanTarget = clamp(this.yawRate * frac * 0.07 + (this.isDrifting ? this.driftDir * 0.07 : 0), -0.16, 0.16);
    this._lean = lerp(this._lean, leanTarget, k(10));
    this._pitch = lerp(this._pitch, clamp(-this._accelF * 0.0035, -0.07, 0.07), k(8));
    // drifting: the body swings its nose into the corner (snappy on entry, eases back out) so the slide reads
    const driftYawTarget = this.isDrifting && !(this.spinTime > 0) ? this.driftDir * (0.4 + 0.08 * this.steer * this.driftDir) : 0;
    this._driftYaw = lerp(this._driftYaw, driftYawTarget, k(driftYawTarget ? 7 : 5));
    // in the air the nose follows the arc; filtered so slope changes never snap
    const slopeVis = this._flying ? clamp(this.vy / Math.max(4, Math.abs(this.speed)), -0.7, 0.7) : this.slope;
    this._visSlope = lerp(this._visSlope, slopeVis, k(20));
    m.root.rotation.set(-Math.atan(this._visSlope) + this._pitch, -this._driftYaw, this._lean);

    // squash on landing, stretch in the air
    let sq = 0;
    if (this._landT < 0.4) sq = this._landAmp * Math.exp(-this._landT * 14); // damped settle, no spring wobble
    if (this.airborne) sq = -0.025;
    m.shell.scale.set(1 + sq * 0.5, 1 - sq, 1 + sq * 0.5);
    m.shell.position.y = this._hopY;

    // shake while charging a drift, sputter while stalled or revving on the grid
    let sx = 0, sz = 0, sy = 0;
    if (this.isDrifting && this.driftLevel > 0) { const a = 0.002 * this.driftLevel; sx = Math.sin(t * 40) * a; sz = Math.cos(t * 33) * a; } // faint rumble once charged
    if (this.stallTime > 0) sy = Math.abs(Math.sin(t * 31)) * 0.04;
    if (this.frozen && this.input.throttle > 0.3) sy = Math.sin(t * 70) * 0.012;
    m.shell.position.x = sx; m.shell.position.z = sz; m.shell.position.y += sy;
    this.mesh.visible = !(this.invulnTime > 0) || Math.floor(this.invulnTime * 12) % 2 === 0; // respawn blink

    // spin-out: one full eased turn plus wobble
    if (this.spinTime > 0) {
      const p = 1 - this.spinTime / this._spinDur;
      m.shell.rotation.y = (1 - (1 - p) ** 3) * TAU;
      m.shell.rotation.z = Math.sin(p * Math.PI * 4) * 0.12 * (1 - p);
    } else { m.shell.rotation.y = 0; m.shell.rotation.z = 0; }

    this._headYaw = lerp(this._headYaw, -this.steer * 0.45 - (this.isDrifting ? this.driftDir * 0.25 : 0), k(8));
    m.headMount.rotation.y = this._headYaw;
    m.headMount.rotation.x = Math.sin(t * 9) * 0.02 * frac;

    // mascot: lean into turns, rock back on boosts, squash on landing, wobble while spun out
    this._celebT = this.finished ? this._celebT + dt : 0;
    let lean = lerp(m.driver.rotation.z, (this.isDrifting ? this.driftDir * 0.14 : this.steer * 0.16) * (0.4 + frac), k(6));
    let pitch = lerp(m.driver.rotation.x, this.boostTime > 0 ? -0.14 : this._pitch * 1.5, k(6));
    let hop = Math.abs(Math.sin(t * 14 + this._phase)) * 0.012 * frac; // engine/road jiggle
    let yaw = this.spinTime > 0 ? Math.sin(t * 18) * 0.3 : 0, squash = sq;
    if (this.finished && this.place <= 4) {
      // victory dance: three 1.6 s moves on a loop (twirl hops, shimmy, big jump)
      const c = this._celebT, u = (c % 1.6) / 1.6, move = Math.floor(c / 1.6) % 3;
      if (move === 0) { hop = Math.abs(Math.sin(u * TAU)) * 0.35; yaw = (u * u * (3 - 2 * u)) * TAU; lean = 0; }
      else if (move === 1) { const w = Math.sin(u * 4 * Math.PI); hop = Math.abs(w) * 0.12; lean = w * 0.35; yaw = w * 0.4; }
      else { hop = Math.sin(u * Math.PI) * 0.6; pitch = -Math.sin(u * Math.PI) * 0.3; squash = u < 0.12 ? 0.18 * (1 - u / 0.12) : u > 0.88 ? 0.18 * (u - 0.88) / 0.12 : -0.05; lean = 0; }
    } else if (this.finished) { pitch = lerp(m.driver.rotation.x, 0.28, k(3)); squash = 0.08; } // 5th or worse: slump
    m.driver.rotation.set(pitch, yaw, lean);
    m.driver.position.y = SEAT_Y + hop;
    m.driver.scale.set(1 + squash * 0.35, 1 - squash * 0.7, 1 + squash * 0.35);

    // idle: head bob, blinking, terminal cursor, whale tail flick
    m.head.position.y = Math.sin(t * 2.4 + this._phase) * 0.025;
    m.head.rotation.z = Math.sin(t * 1.3 + this._phase) * 0.04;
    this._blink -= dt;
    if (this._blink < 0) this._blink = 2.2 + Math.random() * 3;
    if (m.eyes) m.eyes.scale.y = this._blink < 0.14 ? Math.max(0.08, Math.abs(this._blink - 0.07) / 0.07) : 1;
    if (m.cursor) m.cursor.visible = (t + this._phase) % 1.06 < 0.53;
    if (m.tail) { m.tail.rotation.x = Math.sin(t * 3.4 + this._phase) * 0.25 - 0.1; m.tail.rotation.y = Math.sin(t * 1.7) * 0.18; }
  }
}

export function resolveKartCollisions(karts, bus) {
  for (let i = 0; i < karts.length; i++) {
    const a = karts[i];
    for (let j = i + 1; j < karts.length; j++) {
      const b = karts[j];
      if (a.frozen && b.frozen) continue;
      const dx = b.position.x - a.position.x, dz = b.position.z - a.position.z;
      if (Math.abs(b.position.y - a.position.y) > 2) continue;
      const minD = a.radius + b.radius;
      const d2 = dx * dx + dz * dz;
      if (d2 >= minD * minD) continue;
      const d = Math.sqrt(d2) || 1e-3;
      const nx = d2 > 1e-8 ? dx / d : 1, nz = d2 > 1e-8 ? dz / d : 0;
      const wa = a.weight, wb = b.weight, wsum = wa + wb;
      const overlap = minD - d;
      a.position.x -= nx * overlap * (wb / wsum); a.position.z -= nz * overlap * (wb / wsum);
      b.position.x += nx * overlap * (wa / wsum); b.position.z += nz * overlap * (wa / wsum);
      if ((a.sudoTime > 0) !== (b.sudoTime > 0)) { // sudo: whoever you touch spins out
        const v = a.sudoTime > 0 ? b : a, by = v === a ? b : a;
        if (!(v.spinTime > 0) && !(v.invulnTime > 0)) { v.spinOut(1.2); if (bus) bus.emit('hit', { kart: v, by, item: 'sudo' }); }
      }
      const vn = (b.velocity.x - a.velocity.x) * nx + (b.velocity.z - a.velocity.z) * nz;
      if (vn >= 0) continue; // already separating
      const jImp = (-(1 + 0.5) * vn) / (1 / wa + 1 / wb) + 1.5; // small extra shove so bumps feel punchy
      a.velocity.x -= (nx * jImp) / wa; a.velocity.z -= (nz * jImp) / wa;
      b.velocity.x += (nx * jImp) / wb; b.velocity.z += (nz * jImp) / wb;
      const strength = clamp(-vn / 18, 0, 1);
      if (strength > 0.08 && bus) bus.emit('bump', { a, b, strength });
    }
  }
}
