// Cloud Nine Datacenter structure: the hall (raised floor, walls, perimeter catwalk at 42), towering server racks with
// shader status LEDs (driven by the lighting's shared uniforms), the 80-unit mega tower, road barriers, grates,
// handrails, deck undersides, rack mezzanines and pillars, cable trays, coolant pipes, wall fans that falter with the
// stage, signs, and a roof of panels that crack on lap 2 and tumble away on lap 3. Everything is merged or instanced.
// Returns the racks / vents / beacons / roof shafts lists the breakdown and lighting need. Works with renderer = null
// (Node tests: textures skip anisotropy).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ribbon, mirror } from '../../road.js';
import { CEILING_Y, TOWER, TOWER_HEIGHT, TOWER_HALF, ZONES, DROP_U } from './layout.js';
import { fogShader } from './lighting.js';

export const HALL = { min: new THREE.Vector3(-245, -0.2, -195), max: new THREE.Vector3(235, CEILING_Y, 365) };
const FLOOR_Y = -0.15, DECK = 1.2, WI = 18.4, WO = 19.3, PLAT = 28, RACK_LAT = 25, RACK_W = 6.4, RACK_D = 4;
const RACK_TOP = 64; // road-side rack tops stay under the cable trays (68)
const TRAY_Y = 68, CELL = 30;
const ZONE_H = { start: [26, 44], canyon: [46, 60], climb: [24, 40], spiral: [20, 36], catwalk: [20, 24], corridor: [22, 34], hall: [22, 40] };

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const hash = (k) => { const s = Math.sin(k * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); };
const zoneOf = (u) => {
  for (const [k, [a, b]] of Object.entries(ZONES)) if (a <= b ? u >= a && u <= b : u >= a || u <= b) return k;
  return 'start';
};
const nearDrop = (u) => DROP_U.some(([a, b]) => u > a - 0.006 && u < b + 0.012);

function canvasTex(renderer, w, h, draw, repeat) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = renderer?.capabilities?.getMaxAnisotropy?.() ?? 1;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  return t;
}

// Road deck: dark anti-static tiles (4 across the 24-unit width), white edge lines, dashed cyan centre line.
export function deckTexture(renderer) {
  return canvasTex(renderer, 512, 512, (g, w, h) => {
    g.fillStyle = '#242b3a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 400; i++) { g.fillStyle = i % 2 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.08)'; g.fillRect(hash(i) * w, hash(i + 0.5) * h, 3, 3); }
    g.fillStyle = '#323b4f';
    for (let k = 0; k <= 4; k++) { g.fillRect(k * 128 - 2, 0, 4, h); g.fillRect(0, k * 128 - 2, w, 4); }
    g.fillStyle = '#f4f6fa'; g.fillRect(14, 0, 14, h); g.fillRect(w - 28, 0, 14, h);
    g.fillStyle = '#5fe3ff'; g.fillRect(w / 2 - 6, 0, 12, h / 2);
  });
}

// Floor grate: perforated steel with slots (shoulders and vent plates).
function grateTexture(renderer, repeat) {
  return canvasTex(renderer, 128, 128, (g, w, h) => {
    g.fillStyle = '#4a5366'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#151922';
    for (let y = 8; y < h; y += 16) for (let x = 6; x < w; x += 30) g.fillRect(x, y, 22, 7);
    g.fillStyle = '#5c667c'; g.fillRect(0, 0, w, 3); g.fillRect(0, 0, 3, h);
  }, repeat);
}

// Raised floor: light tiles (2 units) with dark joints and a perforated tile in each 2x2 block.
function floorTexture(renderer, repeat) {
  return canvasTex(renderer, 256, 256, (g, w, h) => {
    g.fillStyle = '#aab5c6'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#9aa6b9'; g.fillRect(128, 0, 128, 128); g.fillRect(0, 128, 128, 128);
    g.fillStyle = '#56607a';
    for (let y = 140; y < 244; y += 12) for (let x = 140; x < 244; x += 12) g.fillRect(x, y, 5, 5);
    g.fillStyle = '#6f7a90';
    g.fillRect(0, 0, w, 4); g.fillRect(0, 126, w, 4); g.fillRect(0, 0, 4, h); g.fillRect(126, 0, 4, h);
  }, repeat);
}

// Sign atlas: 2 columns x 3 rows of 512 x 256 tiles. [background, text colour, line 1, line 2]
const SIGNS = [
  ['#2f8cff', '#ffffff', 'CLOUD NINE', 'DATACENTER'],
  ['#ffd21a', '#151515', 'PLEASE DO NOT FEED', 'THE SUB AGENTS'],
  ['#1b2233', '#7dffb0', 'RACK 42:', 'ANSWER PENDING'],
  ['#ffffff', '#e8262b', 'IF FOUND, PLEASE', 'RETURN TO PRODUCTION'],
  ['#13a36b', '#ffffff', 'UPTIME: 99.9%', '(citation needed)'],
  ['#ff7a1a', '#ffffff', 'SPIRAL RAMP', 'NO OVERTAKING (JK)'],
];
function signTexture(renderer) {
  return canvasTex(renderer, 1024, 768, (g) => {
    SIGNS.forEach(([bg, fg, a, b], i) => {
      const x = (i % 2) * 512, y = Math.floor(i / 2) * 256;
      g.fillStyle = '#10131a'; g.fillRect(x, y, 512, 256);
      g.fillStyle = bg; g.fillRect(x + 12, y + 12, 488, 232);
      g.strokeStyle = fg; g.lineWidth = 6; g.strokeRect(x + 26, y + 26, 460, 204);
      g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
      const fit = (text, size, weight, cy) => {
        let s = size;
        do { g.font = `${weight} ${s}px "Arial Black", Arial, sans-serif`; s -= 4; } while (g.measureText(text).width > 430 && s > 16);
        g.fillText(text, x + 256, y + cy);
      };
      fit(a, 78, 900, 100);
      fit(b, 50, 700, 175);
    });
  });
}

const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v3 = new THREE.Vector3(), sc = new THREE.Vector3();
const mat4 = (x, y, z, yaw, sx, sy, sz, pitch = 0, roll = 0) =>
  new THREE.Matrix4().compose(v3.set(x, y, z), q.setFromEuler(e.set(pitch, yaw, roll, 'YXZ')), sc.set(sx, sy, sz));

// Rack face shader: cabinets of server units with blinking status LEDs (shared uniforms from the lighting), a coloured
// header strip from the instance colour, dimmed by uAmbient as the hall darkens.
function rackFaceMaterial() {
  const uniforms = {
    uTime: { value: 0 }, uBlend: { value: 0 }, uLedA: { value: new THREE.Color(0x2a8cff) }, uLedB: { value: new THREE.Color(0x2aff8a) },
    uLedRate: { value: 1 }, uLedChaos: { value: 0 }, uAmbient: { value: new THREE.Color(1, 1, 1) },
  };
  return fogShader({
    uniforms,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    vertexShader: /* glsl */`
      varying vec2 vCell; varying vec2 vSize; varying float vSeed; varying vec3 vTint;
      #include <fog_pars_vertex>
      void main() {
        vSize = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
        vCell = uv * vSize;
        vSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453) * 97.0;
        vTint = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #endif
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uBlend; uniform float uLedRate; uniform float uLedChaos;
      uniform vec3 uLedA; uniform vec3 uLedB; uniform vec3 uAmbient;
      varying vec2 vCell; varying vec2 vSize; varying float vSeed; varying vec3 vTint;
      #include <fog_pars_fragment>
      float h1(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        float cw = vSize.x / max(1.0, floor(vSize.x / 3.0 + 0.5));
        vec2 c = vec2(vCell.x / cw, vCell.y / 0.9), id = floor(c), f = fract(c);
        float r = h1(id + vSeed), r2 = h1(id * 1.7 + vSeed + 3.1);
        float frame = step(0.035, f.x) * step(f.x, 0.965);
        float unit = step(0.1, f.y) * step(f.y, 0.9);
        float blank = step(0.82, r);
        vec3 base = mix(vec3(0.055, 0.06, 0.075), vec3(0.12, 0.13, 0.16), step(0.45, r2));
        base = mix(base, vec3(0.2, 0.22, 0.26), blank);
        // far away the unit pattern would alias into noise: fade it to its average
        float detail = 1.0 - smoothstep(0.25, 0.7, fwidth(c.y));
        frame = mix(0.93, frame, detail); unit = mix(0.8, unit, detail);
        vec3 col = base * (0.55 + 0.45 * unit) * frame;
        // two LEDs per unit at the cabinet's left
        vec2 lp = vec2((f.x - 0.09) * cw, (f.y - 0.5) * 0.9);
        float l1 = smoothstep(0.11, 0.05, length(lp)), l2 = smoothstep(0.11, 0.05, length(lp - vec2(0.3, 0.0)));
        float blink = step(0.35, fract(uTime * uLedRate * (0.5 + r) + r * 7.0));
        float chaos = step(1.0 - uLedChaos, h1(id + floor(uTime * 9.0 + r * 5.0)));
        float on1 = mix(1.0, blink, step(0.55, r)) * (1.0 - chaos);
        float on2 = step(0.3, r2) * mix(blink, 1.0 - blink, chaos);
        vec3 led = mix(uLedA, uLedB, step(0.5, r2));
        col = col * uAmbient + (led * l1 * on1 + mix(uLedB, uLedA, step(0.5, r)) * l2 * on2) * unit * frame * (1.0 - blank) * mix(1.2, 3.2, detail);
        // header strip + a faint light bar glowing in the tint colour
        float head = step(vSize.y - 0.7, vCell.y);
        col = mix(col, vTint * (0.9 + 0.5 * uAmbient.r), head);
        // failing racks (from the lap-2 breakdown): current packets racing up the cabinet rails, flickering on and off
        float zap = smoothstep(0.05, 1.0, uBlend) * (0.6 + 0.4 * clamp(uBlend - 1.0, 0.0, 1.0));
        if (zap > 0.0) {
          float rw = max(0.06, fwidth(f.x) * 1.5);
          float rail = 1.0 - smoothstep(0.0, rw, min(f.x, 1.0 - f.x));
          float live = step(1.0 - zap * 0.55, h1(vec2(id.x, floor(uTime * 1.7 + vSeed))));
          float pkt = pow(fract(vCell.y * 0.12 - uTime * (1.6 + 1.4 * r) + h1(vec2(id.x, vSeed))), 10.0);
          float flick = step(0.25, h1(vec2(id.x, floor(uTime * 24.0))));
          col += vec3(0.5, 1.4, 3.6) * rail * live * flick * (0.25 + 2.5 * pkt) * zap * detail;
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

// geo: buildLayout() result.
export function createStructure(scene, renderer, geo) {
  const { samples: S, N, ds } = geo;
  const step = (units) => Math.max(1, Math.round(units / ds));
  const SX = new Float32Array(N), SY = new Float32Array(N), SZ = new Float32Array(N);
  S.forEach((s, i) => { SX[i] = s.pos.x; SY[i] = s.pos.y; SZ[i] = s.pos.z; });
  // any road sample within horizontal r of (x, z) whose height is inside (yLo, yHi)
  const roadNear = (x, z, r, yLo = -1e9, yHi = 1e9) => {
    const r2 = r * r;
    for (let j = 0; j < N; j += 2) {
      const dx = SX[j] - x, dz = SZ[j] - z;
      if (dx * dx + dz * dz < r2 && SY[j] > yLo && SY[j] < yHi) return true;
    }
    return false;
  };
  const towerDist = (x, z) => Math.hypot(x - TOWER.x, z - TOWER.z);
  const raised = (i) => SY[(i + N) % N] > 0.6;
  // runs of consecutive samples where flag(i) holds: [[i0, len]]
  const runs = (flag) => {
    const out = [];
    let start = 0;
    while (start < N && flag(start)) start++;
    if (start >= N) return [[0, N]];
    for (let k = 0; k < N; k++) {
      const i = (start + k) % N;
      if (!flag(i) || flag((i - 1 + N) % N)) continue;
      let len = 0;
      while (len < N && flag((i + len) % N)) len++;
      out.push([i, len]);
    }
    return out;
  };

  const before = new Set(scene.children);
  const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.15, ...o });
  const add = (mesh, cast = false, receive = true) => { mesh.castShadow = cast; mesh.receiveShadow = receive; scene.add(mesh); return mesh; };
  const inst = (g, mat, mats, { cast = true, receive = true, colors } = {}) => {
    const m = new THREE.InstancedMesh(g, mat, Math.max(1, mats.length));
    m.count = mats.length;
    mats.forEach((x, i) => m.setMatrixAt(i, x));
    if (colors) colors.forEach((c, i) => m.setColorAt(i, c));
    return add(m, cast, receive);
  };

  // ---- mezzanine platforms beside raised road (racks stand on them at road level): per side flags
  const plat = [-1, 1].map((side) => {
    const f = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (!raised(i) || nearDrop(S[i].u)) continue;
      const s = S[i], x = SX[i] + s.right.x * side * 24, z = SZ[i] + s.right.z * side * 24;
      if (towerDist(x, z) < TOWER_HALF + 8) continue;
      if (!roadNear(x, z, 24, SY[i] - 12.5, SY[i] + 6)) f[i] = 1;
    }
    // drop short islands
    for (const [i0, len] of runs((i) => f[i] === 1)) if (len < step(20)) for (let k = 0; k < len; k++) f[(i0 + k) % N] = 0;
    return f;
  });

  // ---- road-side racks (ctx.racks) on the floor or the mezzanines
  const racks = [], bodyM = [], bodyC = [], faceM = [], faceC = [];
  const BODY = [0x2a303b, 0x2a303b, 0x2a303b, 0x1f3a6e, 0xd8dde6, 0x1d6f7a].map((h) => new THREE.Color(h));
  const TINT = [0x2fd3ff, 0xff4fa8, 0x8cff3a, 0xffa21a, 0x9b7bff].map((h) => new THREE.Color(h));
  const addRack = (x, y0, z, yaw, w, h, d, k) => {
    bodyM.push(mat4(x, y0 - 0.6, z, yaw, w, h + 0.6, d)); bodyC.push(BODY[Math.floor(hash(k * 3.3) * BODY.length)]);
    faceM.push(mat4(x, y0, z, yaw, w, h, d)); faceC.push(TINT[Math.floor(hash(k * 5.1) * TINT.length)]);
  };
  for (let i = 0; i < N; i += step(7.2)) {
    const s = S[i];
    if (nearDrop(s.u)) continue;
    const [lo, hi] = ZONE_H[zoneOf(s.u)];
    for (const side of [-1, 1]) {
      const up = raised(i);
      if (up && !(plat[side > 0 ? 1 : 0][i] && plat[side > 0 ? 1 : 0][(i + step(3)) % N] && plat[side > 0 ? 1 : 0][(i - step(3) + N) % N])) continue;
      const x = SX[i] + s.right.x * side * RACK_LAT, z = SZ[i] + s.right.z * side * RACK_LAT, y0 = up ? SY[i] : 0;
      const k = racks.length + i * 0.37;
      const h = Math.min(lo + hash(k) * (hi - lo), RACK_TOP - y0);
      if (h < 20 || towerDist(x, z) < TOWER_HALF + 10) continue;
      if (roadNear(x, z, 23.5, y0 - 12.5, y0 + h + 4)) continue;
      if (racks.some((r) => Math.hypot(r.position.x - x, r.position.z - z) < 6.2 && r.position.y < y0 + h && r.position.y + r.height > y0)) continue;
      const facing = new THREE.Vector3(-side * s.right.x, 0, -side * s.right.z).normalize();
      racks.push({ position: new THREE.Vector3(x, y0, z), height: h, width: RACK_W, depth: RACK_D, facing });
      addRack(x, y0, z, Math.atan2(facing.x, facing.z), RACK_W, h, RACK_D, racks.length);
    }
  }
  const roadRacks = racks.slice();

  // ---- mega tower: one body, faces on all four sides (two crossed face instances)
  const towerFacing = new THREE.Vector3(-TOWER.x, 0, -TOWER.z).normalize();
  racks.push({ position: new THREE.Vector3(TOWER.x, 0, TOWER.z), height: TOWER_HEIGHT, width: TOWER_HALF * 2, depth: TOWER_HALF * 2, facing: towerFacing });
  bodyM.push(mat4(TOWER.x, -0.6, TOWER.z, 0, TOWER_HALF * 2, TOWER_HEIGHT + 0.6, TOWER_HALF * 2)); bodyC.push(new THREE.Color(0xe8ecf2));
  faceM.push(mat4(TOWER.x, 0, TOWER.z, 0, TOWER_HALF * 2, TOWER_HEIGHT, TOWER_HALF * 2), mat4(TOWER.x, 0, TOWER.z, Math.PI / 2, TOWER_HALF * 2, TOWER_HEIGHT, TOWER_HALF * 2));
  faceC.push(TINT[0], TINT[0]);

  // ---- background rack rows filling the hall away from the road (scenery only)
  const bgTops = [];
  for (let z = HALL.min.z + 14; z < HALL.max.z - 10; z += 26) for (const dz of [0, RACK_D + 0.3]) {
    for (let x = HALL.min.x + 12; x < HALL.max.x - 10; x += 6.8) {
      const zz = z + dz;
      if (towerDist(x, zz) < TOWER_HALF + 12 || roadNear(x, zz, 34)) continue;
      const k = x * 0.13 + zz * 0.71, h = 20 + Math.floor(hash(Math.floor(x / 34) * 7 + z) * 4) * 5 + (hash(k) < 0.15 ? 5 : 0);
      addRack(x, 0, zz, dz ? Math.PI : 0, 6.4, h, RACK_D, k);
      if (hash(k * 1.9) < 0.04) bgTops.push(new THREE.Vector3(x, h + 0.3, zz));
    }
  }
  const boxGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  inst(boxGeo, std(0xffffff, { roughness: 0.45, metalness: 0.45 }), bodyM, { colors: bodyC });
  const faceGeo = mergeGeometries([
    new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0.505),
    new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0.505).rotateY(Math.PI),
  ]);
  const faceMat = rackFaceMaterial();
  const faces = inst(faceGeo, faceMat, faceM, { cast: false, receive: false, colors: faceC });
  faces.frustumCulled = false;

  // ---- hall: raised floor, walls, perimeter catwalk at 42 with railings
  const W = HALL.max.x - HALL.min.x, D = HALL.max.z - HALL.min.z, CX = (HALL.min.x + HALL.max.x) / 2, CZ = (HALL.min.z + HALL.max.z) / 2;
  add(new THREE.Mesh(new THREE.PlaneGeometry(W, D).rotateX(-Math.PI / 2).translate(CX, FLOOR_Y, CZ),
    std(0xffffff, { map: floorTexture(renderer, [W / 4, D / 4]), roughness: 0.7, metalness: 0.05 })));
  const H = CEILING_Y + 1;
  add(new THREE.Mesh(mergeGeometries([
    new THREE.BoxGeometry(2, H, D + 4).translate(HALL.min.x - 1, H / 2 - 0.2, CZ),
    new THREE.BoxGeometry(2, H, D + 4).translate(HALL.max.x + 1, H / 2 - 0.2, CZ),
    new THREE.BoxGeometry(W, H, 2).translate(CX, H / 2 - 0.2, HALL.min.z - 1),
    new THREE.BoxGeometry(W, H, 2).translate(CX, H / 2 - 0.2, HALL.max.z + 1),
    // a dark skirting band and a bright stripe at the catwalk line
    new THREE.BoxGeometry(W - 0.2, 3, 0.3).translate(CX, 1.3, HALL.min.z + 0.15),
    new THREE.BoxGeometry(W - 0.2, 3, 0.3).translate(CX, 1.3, HALL.max.z - 0.15),
    new THREE.BoxGeometry(0.3, 3, D - 0.2).translate(HALL.min.x + 0.15, 1.3, CZ),
    new THREE.BoxGeometry(0.3, 3, D - 0.2).translate(HALL.max.x - 0.15, 1.3, CZ),
  ]), std(0x6f7f98, { roughness: 0.8 })));
  const cw = [];
  const CWY = 42, CWD = 3.5;
  const walk = (x0, z0, x1, z1, nx, nz) => {
    const len = Math.hypot(x1 - x0, z1 - z0), yaw = Math.atan2(x1 - x0, z1 - z0), mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    const ox = nx * CWD, oz = nz * CWD;
    cw.push(new THREE.BoxGeometry(CWD, 0.4, len).rotateY(yaw).translate(mx + ox / 2, CWY - 0.2, mz + oz / 2));
    cw.push(new THREE.BoxGeometry(0.2, 0.2, len).rotateY(yaw).translate(mx + ox, CWY + 1.2, mz + oz));
    cw.push(new THREE.BoxGeometry(0.15, 0.15, len).rotateY(yaw).translate(mx + ox, CWY + 0.6, mz + oz));
    for (let t = 0; t <= len; t += 4) {
      const f = t / len;
      cw.push(new THREE.BoxGeometry(0.15, 1.2, 0.15).translate(x0 + (x1 - x0) * f + ox, CWY + 0.6, z0 + (z1 - z0) * f + oz));
    }
  };
  walk(HALL.min.x, HALL.min.z, HALL.min.x, HALL.max.z, 1, 0);
  walk(HALL.max.x, HALL.min.z, HALL.max.x, HALL.max.z, -1, 0);
  walk(HALL.min.x, HALL.min.z, HALL.max.x, HALL.min.z, 0, 1);
  walk(HALL.min.x, HALL.max.z, HALL.max.x, HALL.max.z, 0, -1);
  add(new THREE.Mesh(mergeGeometries(cw), std(0xffc21a, { roughness: 0.5 })), true);

  // ---- road: grate shoulders, barrier walls, deck undersides, mezzanines, handrails, pillars
  const grate = grateTexture(renderer);
  const sh = [[-WI, -0.02, 0], [-12, -0.02, 1]];
  add(new THREE.Mesh(ribbon(geo, 0, N, [sh, mirror(sh)], 4), std(0xffffff, { map: grate, roughness: 0.55, metalness: 0.4 })));
  const wallL = [[[-WI, 1.05, 0], [-WI, -0.7, 1]], [[-WO, 1.07, 0], [-WI, 1.05, 1]], [[-WO, -0.7, 0], [-WO, 1.07, 1]]];
  add(new THREE.Mesh(ribbon(geo, 0, N, [...wallL, ...wallL.map(mirror)], 4), std(0x3d8bff, { roughness: 0.4 })), true);

  const deckGeos = [], railGeos = [], pillarSpots = [];
  const rail = [[[-18.6, 2.45, 0], [-18.6, 2.15, 1]], [[-19.0, 2.45, 0], [-18.6, 2.45, 1]], [[-19.0, 2.15, 0], [-19.0, 2.45, 1]], [[-18.6, 2.15, 0], [-19.0, 2.15, 1]]];
  for (const [i0, len] of runs(raised)) {
    const skirt = [[-WO, -DECK, 0], [-WO, -0.7, 1]];
    deckGeos.push(ribbon(geo, i0, len, [[[WO, -DECK, 0], [-WO, -DECK, 1]], skirt, mirror(skirt)], 6));
    railGeos.push(ribbon(geo, i0, len, [...rail, ...rail.map(mirror)], 4));
    for (let k = step(8); k < len; k += step(16)) pillarSpots.push((i0 + k) % N);
  }
  [-1, 1].forEach((side, si) => {
    const strips = [[[-PLAT, -0.05, 0], [-WO, -0.05, 1]], [[-PLAT, -DECK, 0], [-PLAT, -0.05, 1]], [[-WO, -DECK, 0], [-PLAT, -DECK, 1]]];
    for (const [i0, len] of runs((i) => plat[si][i] === 1)) deckGeos.push(ribbon(geo, i0, len, side < 0 ? strips : strips.map(mirror), 6));
  });
  if (deckGeos.length) add(new THREE.Mesh(mergeGeometries(deckGeos), std(0x8e9bb0, { roughness: 0.7 })), true, true);
  if (railGeos.length) add(new THREE.Mesh(mergeGeometries(railGeos), std(0xffc21a, { roughness: 0.4 })), true);
  // handrail posts every 3 units on raised stretches
  const postM = [];
  for (const [i0, len] of runs(raised)) for (let k = 0; k < len; k += step(3)) {
    const s = S[(i0 + k) % N];
    for (const side of [-1, 1]) postM.push(mat4(s.pos.x + s.right.x * side * 18.8, s.pos.y + 1.0, s.pos.z + s.right.z * side * 18.8, 0, 0.18, 1.3, 0.18));
  }
  inst(boxGeo, std(0xffc21a, { roughness: 0.4 }), postM, { cast: false });
  const pillarM = [], capM = [];
  for (const i of pillarSpots) {
    const s = S[i], yaw = Math.atan2(s.tangent.x, s.tangent.z), top = SY[i] - DECK;
    let any = false;
    for (const [lat, si] of [[-9, -1], [9, -1], [-24, 0], [24, 1]]) {
      if (si >= 0 && !plat[si][i]) continue;
      const x = SX[i] + s.right.x * lat, z = SZ[i] + s.right.z * lat;
      if (top - FLOOR_Y < 1 || roadNear(x, z, 21, -1e9, top - 6)) continue;
      pillarM.push(mat4(x, FLOOR_Y, z, yaw, 1.8, top - FLOOR_Y, 1.8));
      any = true;
    }
    if (any) capM.push(mat4(SX[i], top - 1.1, SZ[i], yaw, 40, 1.1, 2));
  }
  inst(boxGeo, std(0xc9d1de, { roughness: 0.6 }), pillarM);
  inst(boxGeo, std(0x58657c, { roughness: 0.6 }), capM);

  // ---- vents (ctx.vents): floor grates beside the road every ~55 units, plus a few background rack tops
  const vents = [], ventM = [];
  let alt = 1;
  for (let i = step(30); i < N; i += step(55)) {
    const s = S[i];
    if (nearDrop(s.u)) continue;
    const side = (alt = -alt);
    const lat = side * 20.6;
    const x = SX[i] + s.right.x * lat, z = SZ[i] + s.right.z * lat;
    if (towerDist(x, z) < TOWER_HALF + 2) continue;
    const dir = new THREE.Vector3(-side * s.right.x, 0.35, -side * s.right.z).normalize();
    vents.push({ position: new THREE.Vector3(x, SY[i] + 0.25, z), dir });
    ventM.push(mat4(x, SY[i] + (raised(i) ? -0.04 : 0.0), z, Math.atan2(s.tangent.x, s.tangent.z), 2.6, 0.12, 3.4));
  }
  for (const p of bgTops.slice(0, 12)) vents.push({ position: p, dir: new THREE.Vector3(0, 1, 0) });
  inst(boxGeo, std(0xffffff, { map: grateTexture(renderer), roughness: 0.5, metalness: 0.5 }), ventM, { cast: false });

  // ---- warning beacons on the barrier tops (lighting spins them from lap 2)
  const beacons = [];
  alt = 1;
  for (let i = step(40); i < N; i += step(75)) {
    const s = S[i];
    if (nearDrop(s.u)) continue;
    const side = (alt = -alt);
    beacons.push(new THREE.Vector3(SX[i] + s.right.x * side * 18.85, SY[i] + 1.08, SZ[i] + s.right.z * side * 18.85));
  }

  // ---- cable trays and coolant pipes
  const trayM = [];
  for (const z of [-60, 20, 200, 270, 330]) trayM.push(mat4(CX, TRAY_Y, z, Math.PI / 2, 2.6, 0.5, W - 4));
  for (const x of [-210, -60, 100, 200]) trayM.push(mat4(x, TRAY_Y + 0.6, CZ, 0, 2.6, 0.5, D - 4));
  const trayGeo = mergeGeometries([
    new THREE.BoxGeometry(1, 0.2, 1).translate(0, 0.1, 0),
    new THREE.BoxGeometry(0.08, 1, 1).translate(-0.46, 0.5, 0), new THREE.BoxGeometry(0.08, 1, 1).translate(0.46, 0.5, 0),
  ]);
  inst(trayGeo, std(0xff8a1a, { roughness: 0.45, metalness: 0.3 }), trayM, { cast: false });
  const pipeM = [], pipeC = [];
  const PIPE_COL = [new THREE.Color(0x19c6d8), new THREE.Color(0x2a6bff)];
  const hPipe = (x0, z0, x1, z1, y, r, c) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    pipeM.push(mat4((x0 + x1) / 2, y, (z0 + z1) / 2, Math.atan2(x1 - x0, z1 - z0), r, len, r, Math.PI / 2)); pipeC.push(PIPE_COL[c]);
  };
  const IN = 1.6;
  for (const [y, r, c] of [[12, 0.9, 0], [16, 0.7, 1]]) {
    hPipe(HALL.min.x + IN, HALL.min.z, HALL.min.x + IN, HALL.max.z, y, r, c);
    hPipe(HALL.max.x - IN, HALL.min.z, HALL.max.x - IN, HALL.max.z, y, r, c);
    hPipe(HALL.min.x, HALL.min.z + IN, HALL.max.x, HALL.min.z + IN, y, r, c);
    hPipe(HALL.min.x, HALL.max.z - IN, HALL.max.x, HALL.max.z - IN, y, r, c);
  }
  for (const x of [-100, 60]) hPipe(x, HALL.min.z, x, HALL.max.z, CEILING_Y - 9, 1.1, 0);
  for (const z of [50, 230]) hPipe(HALL.min.x, z, HALL.max.x, z, CEILING_Y - 7.5, 0.9, 1);
  for (let t = 30; t < W; t += 60) for (const z of [HALL.min.z + IN, HALL.max.z - IN]) {
    pipeM.push(mat4(HALL.min.x + t, 6, z, 0, 0.6, 12, 0.6)); pipeC.push(PIPE_COL[0]);
  }
  inst(new THREE.CylinderGeometry(1, 1, 1, 14), std(0xffffff, { roughness: 0.3, metalness: 0.5 }), pipeM, { cast: false, colors: pipeC });

  // ---- wall cooling fans (rotors animated in update)
  const fans = [];
  const fanWall = (x0, z0, x1, z1, yaw) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    for (let t = 24; t < len - 20; t += 38) {
      const f = t / len;
      if (Math.abs(f - 0.5) * len < 30) continue; // leave the centre for the big sign
      for (const y of [22, 52]) fans.push({ x: x0 + (x1 - x0) * f, y, z: z0 + (z1 - z0) * f, yaw, a: hash(fans.length) * 6, r: hash(fans.length * 2.7) });
    }
  };
  const FI = 1.2;
  fanWall(HALL.min.x + FI, HALL.min.z, HALL.min.x + FI, HALL.max.z, Math.PI / 2);
  fanWall(HALL.max.x - FI, HALL.min.z, HALL.max.x - FI, HALL.max.z, -Math.PI / 2);
  fanWall(HALL.min.x, HALL.min.z + FI, HALL.max.x, HALL.min.z + FI, 0);
  fanWall(HALL.min.x, HALL.max.z - FI, HALL.max.x, HALL.max.z - FI, Math.PI);
  const housingGeo = mergeGeometries([
    new THREE.CylinderGeometry(5.2, 5.2, 1.6, 28, 1, true).rotateX(Math.PI / 2),
    new THREE.TorusGeometry(5.2, 0.35, 4, 20),
    new THREE.CircleGeometry(5.2, 28).translate(0, 0, -0.7),
  ].map((g) => g.toNonIndexed()));
  inst(housingGeo, std(0x3a4252, { roughness: 0.5, metalness: 0.5, side: THREE.DoubleSide }), fans.map((f) => mat4(f.x, f.y, f.z, f.yaw, 1, 1, 1)), { cast: false });
  const rotorGeo = mergeGeometries([
    new THREE.CylinderGeometry(1, 1, 0.6, 16).rotateX(Math.PI / 2),
    ...[0, 1, 2, 3, 4].map((k) => new THREE.BoxGeometry(1.3, 3.6, 0.12).translate(0, 2.7, 0).rotateY(0.35).rotateZ((k / 5) * Math.PI * 2)),
  ].map((g) => g.toNonIndexed()));
  const rotors = inst(rotorGeo, std(0xd8dde6, { roughness: 0.4, metalness: 0.4 }), fans.map((f) => mat4(f.x, f.y, f.z, f.yaw, 1, 1, 1)), { cast: false });
  rotors.frustumCulled = false;

  // ---- signs (one atlas, one merged mesh)
  const signGeos = [];
  const sign = (tile, w, x, y, z, yaw) => {
    const g = new THREE.PlaneGeometry(w, w / 2), uv = g.attributes.uv, col = tile % 2, row = Math.floor(tile / 2);
    for (let k = 0; k < uv.count; k++) uv.setXY(k, (col + uv.getX(k)) / 2, 1 - (row + 1) / 3 + uv.getY(k) / 3);
    signGeos.push(g.rotateY(yaw).translate(x, y, z));
  };
  for (let k = 0; k < 4; k++) { // tower crown, all four sides
    const yaw = (k * Math.PI) / 2, o = TOWER_HALF + 0.12;
    sign(0, 26, TOWER.x + Math.sin(yaw) * o, TOWER_HEIGHT - 12, TOWER.z + Math.cos(yaw) * o, yaw);
  }
  sign(5, 16, TOWER.x, 9, TOWER.z + TOWER_HALF + 0.12, 0); // faces the climb
  sign(0, 48, CX, 74, HALL.min.z + 0.4, 0);
  sign(0, 48, CX, 74, HALL.max.z - 0.4, Math.PI);
  sign(0, 48, HALL.min.x + 0.4, 74, CZ, Math.PI / 2);
  sign(0, 48, HALL.max.x - 0.4, 74, CZ, -Math.PI / 2);
  const onRack = (tile, r) => {
    if (!r) return;
    const o = r.depth / 2 + 0.08;
    sign(tile, 9, r.position.x + r.facing.x * o, r.position.y + 8, r.position.z + r.facing.z * o, Math.atan2(r.facing.x, r.facing.z));
  };
  const n = roadRacks.length;
  onRack(2, roadRacks[41]);
  [[1, 0.06], [4, 0.2], [3, 0.33], [1, 0.5], [4, 0.66], [3, 0.8], [1, 0.92]].forEach(([tile, f]) => { const k = Math.floor(f * n); if (k !== 41) onRack(tile, roadRacks[k]); });
  const signMap = signTexture(renderer);
  add(new THREE.Mesh(mergeGeometries(signGeos), new THREE.MeshStandardMaterial({
    map: signMap, emissiveMap: signMap, emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  })));

  // ---- roof: trusses + panels; stage 1 some crack open (shafts), stage 2 most fall and tumble away
  const truss = [];
  for (let z = HALL.min.z; z <= HALL.max.z + 0.1; z += CELL) truss.push(mat4(CX, CEILING_Y - 2.2, z, Math.PI / 2, 1.2, 2.2, W));
  for (let x = HALL.min.x; x <= HALL.max.x + 0.1; x += CELL) truss.push(mat4(x, CEILING_Y - 2.2, CZ, 0, 1.2, 2.2, D));
  inst(boxGeo, std(0x4a5466, { roughness: 0.6, metalness: 0.4 }), truss, { cast: false });
  const roof = [];
  for (let x = HALL.min.x + CELL / 2; x < HALL.max.x; x += CELL) for (let z = HALL.min.z + CELL / 2; z < HALL.max.z; z += CELL) {
    const r = hash(x * 0.37 + z * 1.13), k = roof.length;
    roof.push({
      x, z, r,
      crackAt: r < 0.2 ? 0.5 + r * 1.8 : 9,
      fallAt: r < 0.78 ? 1.08 + (r / 0.78) * 0.55 : 9,
      tumble: [hash(k * 2.1) * 2 - 1, hash(k * 3.7) * 2 - 1, hash(k * 5.3) * 2 - 1],
    });
  }
  const roofMesh = inst(new THREE.BoxGeometry(CELL - 0.6, 0.8, CELL - 0.6), std(0x7d8798, { roughness: 0.8 }), roof.map((p) => mat4(p.x, CEILING_Y + 0.4, p.z, 0, 1, 1, 1)), { cast: false });
  roofMesh.frustumCulled = false;
  // sun shafts under the openings: the cracked panels nearest the road, and a spread of the falling ones
  const nearRoad = (p) => roadNear(p.x, p.z, 40);
  const shafts = [
    ...roof.filter((p) => p.crackAt < 9 && nearRoad(p)).slice(0, 8).map((p) => ({ position: new THREE.Vector3(p.x, CEILING_Y, p.z), radius: 5, breakAt: p.crackAt })),
    ...roof.filter((p) => p.crackAt >= 9 && p.fallAt < 9 && nearRoad(p)).filter((_, k) => k % 5 === 0).slice(0, 8)
      .map((p) => ({ position: new THREE.Vector3(p.x, CEILING_Y, p.z), radius: 10, breakAt: p.fallAt })),
  ];

  const added = scene.children.filter((o) => !before.has(o));
  let lastB = -1;
  function update(dt, time, stage) {
    const b = THREE.MathUtils.clamp(stage?.blend ?? 0, 0, 2), k1 = clamp01(b), k2 = clamp01(b - 1);
    // fans: full speed on lap 1; slower and stuttering on lap 2; half stop and the rest judder on lap 3
    for (let i = 0; i < fans.length; i++) {
      const f = fans[i];
      const stutter = 1 - k1 * (Math.sin(time * 2.3 + f.r * 17) > 0.55 ? 0.85 : 0);
      const w = 9 * (1 - 0.55 * k1) * (1 - k2 * (f.r < 0.5 ? 1 : 0.4)) * stutter;
      f.a += w * dt;
      m4.compose(v3.set(f.x, f.y, f.z), q.setFromEuler(e.set(0, f.yaw, f.a, 'YXZ')), sc.set(1, 1, 1));
      rotors.setMatrixAt(i, m4);
    }
    rotors.instanceMatrix.needsUpdate = true;
    if (b === lastB) return;
    lastB = b;
    for (let i = 0; i < roof.length; i++) {
      const p = roof[i];
      const c = smooth(p.crackAt, p.crackAt + 0.2, b), f = clamp01((b - p.fallAt) / 0.4), s = f >= 1 ? 0 : 1 - smooth(0.55, 1, f);
      const [tx, ty, tz] = p.tumble;
      m4.compose(v3.set(p.x + tx * 6 * f, CEILING_Y + 0.4 - 1.4 * c - 26 * f * f, p.z + tz * 6 * f),
        q.setFromEuler(e.set(0.16 * c * Math.sign(tx) + tx * 3.5 * f, ty * 2 * f, 0.1 * c * Math.sign(tz) + tz * 3.5 * f)), sc.set(s, s, s));
      roofMesh.setMatrixAt(i, m4);
    }
    roofMesh.instanceMatrix.needsUpdate = true;
  }
  // lighting is built after the structure: share its uniform objects with the rack faces
  const useUniforms = (u) => { for (const k of Object.keys(faceMat.uniforms)) if (u[k]) faceMat.uniforms[k] = u[k]; };
  return { racks, vents, beacons, shafts, bounds: { min: HALL.min.clone(), max: HALL.max.clone() }, added, update, useUniforms, counts: { roadRacks: roadRacks.length, allRacks: faceM.length, fans: fans.length, roof: roof.length } };
}
