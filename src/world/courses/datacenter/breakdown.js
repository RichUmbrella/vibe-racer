// Cloud Nine Datacenter, per-lap breakdown: a tidy hall on lap 1, steam, sparks, open doors and escaping sub agents on
// lap 2, full meltdown on lap 3 (heavy steam, smoke, fallen rack units, waterfalls of sub agents, cables on the road).
// Everything eases in from stage.blend / stage.intensity; window.__forceStage (number) overrides index and blend.
// Hazards: one live array (hazards.js format), at most 6 active on lap 2 and 14 on lap 3, each feature on its own
// hazard-lane slot >= 45 units from the next and on one side of the road (or crossing it small), so a lane stays clear.
// Draw calls: steam + sparks points, 10 sub-agent species, doors, fallen units, cables, debris = 16.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bus } from '../../../bus.js';
import { createSubagents, GROUPS, G_STRIDE, random, rnd, refillRandom } from './subagents.js';
import { createElectric } from './electric.js';

const STEAM_MAX = 2600, SPARK_MAX = 1400; // 4000 particles
const RANGE = 110;                         // emitters and spawns only run this close to the focus
const SLOT_GAP = 45, LANE_MARGIN = 10;     // units between hazard features / from a hazard lane's ends
const JETS = 3, CABLES = 2, DEBRIS = 3, DOOR_MAX = 24, TOP_MAX = 6, POUR_MAX = 8;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hash = (k) => { const s = Math.sin(k * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); };

const POINT_VS = /* glsl */`
  uniform float uHalfH; attribute vec3 aColor; attribute float aSize; attribute float aAlpha; attribute float aSeed;
  varying vec3 vColor; varying float vAlpha; varying float vSeed;
  void main(){
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = min(aSize * projectionMatrix[1][1] * uHalfH / max(-mv.z, 0.05), 384.0);
    vColor = aColor; vSeed = aSeed;
    vAlpha = aAlpha * smoothstep(0.6, 3.5, -mv.z); // sprites reaching the camera fade instead of popping
  }`;
// steam / smoke: three soft lobes, rotated per particle, lit from above, so puffs read as billowing volumes
const STEAM_FS = /* glsl */`
  varying vec3 vColor; varying float vAlpha; varying float vSeed;
  void main(){
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float an = vSeed * 6.2831, c = cos(an), s = sin(an);
    vec2 q = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    float d = min(min(length(q - vec2(0.22, 0.1)), length(q + vec2(0.25, -0.05)) * 1.08), length(q - vec2(-0.02, -0.28)) * 1.15);
    float a = 1.0 - smoothstep(0.12, 0.8, d);
    a *= 0.78 + 0.22 * sin(q.x * 7.0 + vSeed * 40.0) * sin(q.y * 6.0 + vSeed * 17.0);
    a *= vAlpha;
    if (a < 0.004) discard;
    float lit = 0.78 + 0.32 * clamp(0.5 - p.y * 0.6, 0.0, 1.0);
    gl_FragColor = vec4(vColor * lit, a);
  }`;
const SPARK_FS = /* glsl */`
  varying vec3 vColor; varying float vAlpha; varying float vSeed;
  void main(){
    float r = length(gl_PointCoord * 2.0 - 1.0);
    float a = (1.0 - smoothstep(0.0, 1.0, r)); a = (a * a + 0.6 * (1.0 - smoothstep(0.0, 0.3, r))) * vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor, a);
  }`;

function createPool(max, fragmentShader, blending, uHalfH, soft) {
  const pos = new Float32Array(max * 3), col = new Float32Array(max * 3), vel = new Float32Array(max * 3);
  const size = new Float32Array(max), alpha = new Float32Array(max), seed = new Float32Array(max);
  const life = new Float32Array(max), maxLife = new Float32Array(max), s0 = new Float32Array(max), s1 = new Float32Array(max);
  const a0 = new Float32Array(max), grav = new Float32Array(max), drag = new Float32Array(max);
  const geo = new THREE.BufferGeometry();
  const attrs = [['position', pos, 3], ['aColor', col, 3], ['aSize', size, 1], ['aAlpha', alpha, 1], ['aSeed', seed, 1]]
    .map(([name, arr, n]) => { const a = new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage); geo.setAttribute(name, a); return a; });
  geo.setDrawRange(0, 0);
  const ranges = attrs.map(() => ({ start: 0, count: 0 }));
  const mat = new THREE.ShaderMaterial({ uniforms: { uHalfH }, vertexShader: POINT_VS, fragmentShader, transparent: true, depthWrite: false, blending });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = soft ? 5 : 6;
  points.onBeforeRender = (renderer) => { uHalfH.value = renderer.getDrawingBufferSize(_v2).y * 0.5; };

  function move(src, dst) {
    for (let k = 0; k < 3; k++) { pos[dst * 3 + k] = pos[src * 3 + k]; col[dst * 3 + k] = col[src * 3 + k]; vel[dst * 3 + k] = vel[src * 3 + k]; }
    size[dst] = size[src]; alpha[dst] = alpha[src]; seed[dst] = seed[src]; life[dst] = life[src]; maxLife[dst] = maxLife[src];
    s0[dst] = s0[src]; s1[dst] = s1[src]; a0[dst] = a0[src]; grav[dst] = grav[src]; drag[dst] = drag[src];
  }
  const pool = {
    points, count: 0, max,
    // emit() reads its arguments from `a` (x, y, z, vx, vy, vz, life, size0, size1, r, g, b, alpha, gravity, drag):
    // doubles passed as call arguments get boxed, which made each particle cost ~25 heap numbers of garbage
    a: new Float64Array(15),
    emit() {
      if (pool.count >= max) return;
      const A = pool.a, i = pool.count++, i3 = i * 3;
      pos[i3] = A[0]; pos[i3 + 1] = A[1]; pos[i3 + 2] = A[2]; vel[i3] = A[3]; vel[i3 + 1] = A[4]; vel[i3 + 2] = A[5];
      col[i3] = A[9]; col[i3 + 1] = A[10]; col[i3 + 2] = A[11];
      life[i] = maxLife[i] = A[6]; s0[i] = size[i] = A[7]; s1[i] = A[8]; a0[i] = A[12]; alpha[i] = 0;
      grav[i] = A[13]; drag[i] = A[14]; seed[i] = random();
    },
    update(dt) {
      let i = 0;
      while (i < pool.count) {
        life[i] -= dt;
        if (life[i] <= 0) { pool.count--; if (i < pool.count) move(pool.count, i); continue; }
        const i3 = i * 3, d = Math.max(0, 1 - drag[i] * dt);
        vel[i3] *= d; vel[i3 + 1] = vel[i3 + 1] * d - grav[i] * dt; vel[i3 + 2] *= d;
        pos[i3] += vel[i3] * dt; pos[i3 + 1] += vel[i3 + 1] * dt; pos[i3 + 2] += vel[i3 + 2] * dt;
        const t = 1 - life[i] / maxLife[i];
        size[i] = s0[i] + (s1[i] - s0[i]) * (soft ? Math.sqrt(t) : t);
        alpha[i] = a0[i] * (soft ? Math.min(1, t * 5) * (1 - t) * (1 - t * 0.5) : 1 - t);
        i++;
      }
      geo.setDrawRange(0, pool.count);
      for (let k = 0; k < attrs.length; k++) { // reuses one range object per attribute (addUpdateRange allocates)
        const a = attrs[k], r = ranges[k];
        r.count = Math.max(1, pool.count) * a.itemSize;
        if (a.updateRanges.length !== 1 || a.updateRanges[0] !== r) { a.clearUpdateRanges(); a.updateRanges.push(r); }
        a.needsUpdate = true;
      }
    },
    clear() { pool.count = 0; geo.setDrawRange(0, 0); },
  };
  return pool;
}

function colorize(g, r, gr, b) {
  const n = g.attributes.position.count, c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = r; c[i * 3 + 1] = gr; c[i * 3 + 2] = b; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
// three twisted cables lying along local x (-4.2..4.2) on y = 0
function cableGeometry() {
  const cols = [[0.04, 0.04, 0.05], [0.95, 0.72, 0.08], [0.1, 0.35, 0.95]];
  return mergeGeometries(cols.map((c, k) => {
    const pts = [];
    for (let j = 0; j <= 8; j++) {
      const x = -4.2 + j * 1.05, a = j * 1.3 + k * 2.1;
      pts.push(new THREE.Vector3(x, 0.17 + Math.max(0, Math.sin(a)) * 0.14, Math.cos(a) * 0.22 + (k - 1) * 0.12 + Math.sin(j * 0.9) * 0.35));
    }
    return colorize(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 32, 0.15, 6), ...c);
  }));
}
// a rack unit: dark body over x -0.5..0.5, y 0..1, z 0..1 (origin at the back bottom edge), with two LED strips in front
function rackUnitGeometry() {
  const body = colorize(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0.5), 0.07, 0.08, 0.1);
  const strip = (y, c) => colorize(new THREE.BoxGeometry(0.8, 0.05, 0.02).translate(0, y, 1.01), ...c);
  return mergeGeometries([body, strip(0.72, [0.3, 2.4, 1.1]), strip(0.42, [2.4, 0.5, 0.25])]);
}

export function createBreakdown(scene, renderer, ctx) {
  const { geo } = ctx;
  const vents = ctx.vents ?? [], lanes = ctx.hazardLanes ?? [], ceilingY = ctx.ceilingY ?? Infinity;
  const S = geo.samples, N = S.length, ds = geo.ds ?? geo.length / N, L = geo.length;
  const added = [];
  const add = (o) => { scene.add(o); added.push(o); return o; };
  const uHalfH = { value: 400 };
  const steam = createPool(STEAM_MAX, STEAM_FS, THREE.NormalBlending, uHalfH, true);
  const sparks = createPool(SPARK_MAX, SPARK_FS, THREE.AdditiveBlending, uHalfH, false);
  add(steam.points); add(sparks.points);

  // ---- racks: face centre, facing, along-face axis, room in front before the road walls
  const racks = (ctx.racks ?? []).map((r, k) => {
    const fl = Math.hypot(r.facing.x, r.facing.z) || 1, fx = r.facing.x / fl, fz = r.facing.z / fl;
    const x = r.position.x + (fx * r.depth) / 2, z = r.position.z + (fz * r.depth) / 2, y0 = r.position.y;
    const c = geo.getClosest(new THREE.Vector3(x, y0 + 0.5, z));
    const across = Math.max(0.3, Math.abs(fx * c.right.x + fz * c.right.z));
    return {
      x, z, y0, y: y0, fx, fz, ax: fz, az: -fx, h: r.height, w: r.width, d: r.depth, yaw: Math.atan2(fx, fz),
      maxOut: clamp((Math.abs(c.lateral) - 19.5) / across, 0.35, 6), pile: 0,
      damaged: hash(k) < 0.35, tall: r.height >= 4,
      pourAlong: (hash(k * 3.1) - 0.5) * 0.6 * r.width, pourY: y0 + r.height * (0.6 + 0.3 * hash(k * 7.7)),
    };
  });
  const RN = racks.length;
  const sub = createSubagents(scene, racks);
  const rackAcc = new Float32Array(RN), sparkT = new Float32Array(RN).map(() => rnd(0, 4));
  const ventAcc = new Float32Array(vents.length);

  // ---- hazard slots inside hazardLanes, spread out by max-min arc distance
  const margin = LANE_MARGIN / L;
  const inLane = (u) => {
    for (const l of lanes) {
      const a = l.u0 + margin, b = (l.u1 < l.u0 ? l.u1 + 1 : l.u1) - margin;
      if ((u >= a && u <= b) || (u + 1 >= a && u + 1 <= b)) return true;
    }
    return false;
  };
  const arc = (a, b) => { const d = Math.abs(a - b); return Math.min(d, N - d) * ds; };
  const chosen = [];
  function pickSlot(cands) {
    let best = null, bestD = -1;
    for (const c of cands) {
      let d = Infinity;
      for (const i of chosen) d = Math.min(d, arc(c.i, i));
      if (d > bestD) { bestD = d; best = c; }
    }
    if (!best || bestD < SLOT_GAP) return null;
    chosen.push(best.i);
    return best;
  }
  const generic = [];
  for (let i = 0; i < N; i += 3) if (inLane(S[i].u)) generic.push({ i });
  const ventCands = [];
  for (const v of vents) {
    const c = geo.getClosest(v.position);
    if (Math.abs(c.lateral) < 32 && inLane(S[c.index].u)) ventCands.push({ i: c.index, side: Math.sign(c.lateral) || 1, vent: v });
  }
  const hazards = [];
  const newHazard = (type, radius) => { const h = { position: new THREE.Vector3(), radius, height: 3, active: false, type }; hazards.push(h); return h; };
  const place = (v, i, lat, dy = 0) => { const s = S[i]; return v.set(s.pos.x + s.right.x * lat, s.pos.y + dy, s.pos.z + s.right.z * lat); };

  let alt = 1;
  const jets = [];
  for (let j = 0; j < JETS; j++) {
    const c = pickSlot(ventCands) ?? pickSlot(generic);
    if (!c) break;
    const side = c.side ?? (alt = -alt), s = S[c.i];
    const e = c.vent ? c.vent.position.clone() : place(new THREE.Vector3(), c.i, side * 18.6, 1.2);
    const hz = newHazard('push', 2.6);
    hz.dir = new THREE.Vector3(-side * s.right.x, 0, -side * s.right.z); hz.strength = 18;
    jets.push({ i: c.i, side, e, hz, phase: j * 1.9, lat: side * 10.5 });
  }
  const groupsF = [];
  for (let g = 0; g < GROUPS; g++) {
    const c = pickSlot(generic);
    if (!c) break;
    const side = (alt = -alt);
    groupsF.push({ i: c.i, side, lat: side * 13, dir: -side, pause: rnd(0, 2), hz: newHazard('spin', 2.2) });
  }
  const fallers = []; // cables and debris: fall in when lap 3 starts, solid once landed
  for (let k = 0; k < CABLES + DEBRIS; k++) {
    const c = pickSlot(generic);
    if (!c) break;
    const side = (alt = -alt), cable = k < CABLES;
    const hz = cable ? [newHazard('block', 1.9), newHazard('block', 1.9)] : [newHazard('block', 1.5)];
    const lats = cable ? [side * 3.3, side * 7.5] : [side * 7];
    hz.forEach((h, n) => place(h.position, c.i, lats[n]));
    const s = S[c.i];
    fallers.push({
      i: c.i, side, cable, hz, lat: cable ? side * 5.4 : side * 7, y: 0, vy: 0, delay: 0, state: 0, yaw: Math.atan2(-s.right.z, s.right.x),
      drop: clamp(ceilingY - s.pos.y - 1, 3, 9), spinX: rnd(-2, 2), spinZ: rnd(-2, 2), ry: rnd(0, 6.28),
    });
  }

  // ---- meshes: doors, fallen rack units, cables, debris
  const tmpM = new THREE.Matrix4();
  const metal = new THREE.MeshStandardMaterial({ color: 0x3a404a, metalness: 0.6, roughness: 0.38 });
  const damaged = racks.filter((r) => r.damaged && r.h >= 2);
  const doorRacks = [];
  for (let k = 0; k < Math.min(DOOR_MAX, damaged.length); k++) doorRacks.push(damaged[Math.floor((k * damaged.length) / Math.min(DOOR_MAX, damaged.length))]);
  const doorOpen = doorRacks.map(() => [rnd(1.1, 1.9), rnd(0.05, 0.6), rnd(0, 6.28)]); // max angle, s1 threshold, wobble phase
  const doors = add(new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5), metal, Math.max(1, doorRacks.length)));
  doors.count = doorRacks.length; doors.castShadow = true; doors.visible = false;

  const topRacks = racks.filter((r) => r.h >= 3 && r.y0 + r.h + 2.4 < ceilingY - 0.3).sort((a, b) => b.h - a.h);
  const tops = [];
  for (const r of topRacks) {
    if (tops.length >= TOP_MAX) break;
    if (tops.some((t) => Math.hypot(t.r.x - r.x, t.r.z - r.z) < 25)) continue;
    const th = Math.min(2.2, r.h * 0.3);
    tops.push({ r, tilt: rnd(0.3, 0.7), roll: rnd(-0.18, 0.18), y: 0, vy: 0, t: 0, delay: 0, state: 0, th, drop: clamp(ceilingY - r.y0 - r.h - th - 0.2, 0, 9) });
  }
  const unitMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.4, roughness: 0.5 });
  const topMesh = add(new THREE.InstancedMesh(rackUnitGeometry(), unitMat, Math.max(1, tops.length)));
  topMesh.count = tops.length; topMesh.castShadow = true; topMesh.visible = false; topMesh.frustumCulled = false;

  const cableMesh = add(new THREE.InstancedMesh(cableGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }), CABLES));
  const debrisMesh = add(new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ metalness: 0.5, roughness: 0.45 }), DEBRIS * 3));
  for (const m of [cableMesh, debrisMesh]) { m.castShadow = true; m.frustumCulled = false; m.visible = false; }
  const debrisCol = [0x2b3038, 0x59606b, 0xd9a21b];
  for (let k = 0; k < DEBRIS * 3; k++) debrisMesh.setColorAt(k, _c.setHex(debrisCol[k % 3]));
  const debrisBits = Array.from({ length: DEBRIS * 3 }, (_, k) => k % 3 === 0
    ? [0, 0, 2.2, 0.7, 1.7, rnd(0, 6.28), rnd(-0.2, 0.2)]
    : [rnd(-1.2, 1.2), rnd(-1.2, 1.2), rnd(0.5, 0.9), rnd(0.3, 0.5), rnd(0.4, 0.8), rnd(0, 6.28), rnd(-0.5, 0.5)]);

  // ---- audio hand-off: a live levels object read by audio.js while this course is loaded
  const levels = { steam: 0, swarm: 0, stage: 0, chaos: 0 }; // chaos: 0 calm .. 1 full collapse, drives the audio ramp
  bus.emit('course-audio', { id: 'datacenter', levels });

  // ---- state
  let prevIdx = 0;
  // fields, not closure lets: V8 boxes a fresh heap number for every double written to a closure variable
  const acc = { peekT: 1, slideAcc: 0, pourRefresh: 0, wispAcc: 0 };
  const pourIdx = new Int32Array(POUR_MAX).fill(-1), pourD = new Float32Array(POUR_MAX), pourAcc = new Float32Array(POUR_MAX);
  let fx0 = 0, fy0 = 0, fz0 = 0;
  // takes the point object, not x, y, z: doubles passed as call arguments are boxed (heap garbage every call)
  const near2 = (p, r) => { const dx = p.x - fx0, dz = p.z - fz0; return Math.abs(p.y - fy0) < 25 && dx * dx + dz * dz < r * r; };

  function nearRack(min, max) {
    for (let k = 0; k < 8; k++) {
      const r = (random() * RN) | 0, R = racks[r], dx = R.x - fx0, dz = R.z - fz0, d2 = dx * dx + dz * dz;
      if (d2 > min * min && d2 < max * max && Math.abs(R.y0 - fy0) < 12) return r;
    }
    return -1;
  }
  function refreshPour() {
    pourIdx.fill(-1); pourD.fill(1e9);
    for (let r = 0; r < RN; r++) {
      const R = racks[r];
      if (!R.tall || Math.abs(R.y0 - fy0) > 12) continue;
      const dx = R.x - fx0, dz = R.z - fz0, d2 = dx * dx + dz * dz;
      if (d2 < 144 || d2 > RANGE * RANGE || d2 >= pourD[POUR_MAX - 1]) continue;
      let k = POUR_MAX - 1;
      while (k > 0 && pourD[k - 1] > d2) { pourD[k] = pourD[k - 1]; pourIdx[k] = pourIdx[k - 1]; k--; }
      pourD[k] = d2; pourIdx[k] = r;
    }
  }
  function sparkBurst(x, y, z, nx, nz, n, power) {
    const A = sparks.a;
    for (let k = 0; k < n && sparks.count < sparks.max; k++) {
      const out = rnd(1.5, 5) * power;
      A[0] = x; A[1] = y; A[2] = z; A[3] = nx * out + rnd(-2.5, 2.5); A[4] = rnd(0.5, 5) * power; A[5] = nz * out + rnd(-2.5, 2.5);
      A[6] = rnd(0.45, 1.1); A[7] = rnd(0.12, 0.22); A[8] = 0.03; A[9] = 3.2; A[10] = rnd(1.5, 2.3); A[11] = 0.7; A[12] = 1; A[13] = 14; A[14] = 0.6;
      sparks.emit();
    }
  }
  const PA = steam.a;
  function puff(x, y, z, vx, vy, vz, size0, size1, life, a, dark) {
    PA[0] = x; PA[1] = y; PA[2] = z; PA[3] = vx; PA[4] = vy; PA[5] = vz; PA[6] = life; PA[7] = size0; PA[8] = size1; PA[12] = a;
    emitPuff(dark);
  }
  // hot callers fill PA[0..8] and PA[12] (as puff does) themselves and call this, to skip boxing puff's arguments
  function emitPuff(dark) {
    if (steam.count >= steam.max) return;
    const P = PA, g = dark ? rnd(0.12, 0.2) : rnd(0.82, 0.95);
    P[9] = g; P[10] = g * (dark ? 1 : 1.02); P[11] = g * (dark ? 1.05 : 1.06); P[13] = dark ? -0.9 : -1.4; P[14] = 0.9;
    steam.emit();
  }
  function resetAll() {
    electric.reset();
    sub.reset(); steam.clear(); sparks.clear();
    for (const h of hazards) h.active = false;
    for (const f of fallers) f.state = 0;
    for (const t of tops) t.state = 0;
    for (const g of groupsF) { g.lat = g.side * 13; g.dir = -g.side; }
    doors.visible = topMesh.visible = cableMesh.visible = debrisMesh.visible = false;
  }
  function startCollapse() {
    for (let k = 0; k < fallers.length; k++) {
      const f = fallers[k];
      f.state = 1; f.y = f.drop; f.vy = 0; f.delay = 0.3 + k * 0.45;
      for (const h of f.hz) h.active = false;
    }
    for (let k = 0; k < tops.length; k++) { const t = tops[k]; t.state = 1; t.y = t.drop; t.vy = 0; t.delay = k * 0.6; }
  }

  // per-frame state shared by the sections below (one function each, so V8 optimizes them separately and inlines
  // their small helpers; one huge update ran out of inlining budget and boxed doubles into ~10 KB/frame of garbage)
  let dt = 0, time = 0, idx = 0, s1 = 0, s2 = 0, rate = 0;
  // -- sub agents: peeking (lap 1), sliding down faces (lap 2+), pouring out of tall racks (lap 3)
  function tickSpawns() {
    if (RN) {
      if (idx === 0 && s1 < 0.3) {
        acc.peekT -= dt;
        if (acc.peekT <= 0) {
          acc.peekT = rnd(2.5, 5);
          for (let n = random() < 0.5 ? 1 : 2; n > 0 && sub.peeking < 3; n--) { const r = nearRack(15, 70); if (r >= 0) { sub.spawnPeek(r); sub.peeking++; } }
        }
      }
      acc.slideAcc += (22 * s1 + 10 * s2) * rate * dt;
      while (acc.slideAcc >= 1) { acc.slideAcc--; const r = nearRack(10, 90); if (r >= 0) sub.spawnSlide(r); }
      if (s2 > 0) {
        acc.pourRefresh -= dt;
        if (acc.pourRefresh <= 0) { acc.pourRefresh = 0.4; refreshPour(); }
        for (let k = 0; k < POUR_MAX; k++) {
          const r = pourIdx[k];
          if (r < 0) continue;
          const R = racks[r];
          pourAcc[k] += 16 * s2 * rate * dt;
          while (pourAcc[k] >= 1) { pourAcc[k]--; sub.spawnPour(r, R.pourAlong, R.pourY); }
          const d = Math.sqrt(pourD[k]);
          levels.swarm = Math.max(levels.swarm, (1 - d / 30) * s2);
        }
      }
    }
  }
  // -- swarm groups: lap 2 small groups crossing the road, lap 3 big swarms parked on one side
  function tickGroups() {
    for (let g = 0; g < groupsF.length; g++) {
      const G = groupsF[g], o = g * G_STRIDE, s = S[G.i];
      let walking = 0, heading = G.dir;
      if (s2 > 0.02) {
        const target = G.side * (6.5 + Math.sin(time * 0.3 + g) * 1), d = target - G.lat;
        G.lat += clamp(d, -2.2 * dt, 2.2 * dt);
        walking = Math.abs(d) > 0.3 && s2 < 0.6 ? 1 : 0; heading = Math.sign(d) || 1;
      } else if (s1 > 0.3) {
        if (G.pause > 0) G.pause -= dt;
        else {
          G.lat += G.dir * 1.7 * dt; walking = 1;
          if (Math.abs(G.lat) > 14) { G.lat = Math.sign(G.lat) * 14; G.dir = -G.dir; G.pause = rnd(1, 2.5); }
        }
      }
      const count = (g < 3 ? 16 * smooth(0.3, 0.8, s1) + 44 * s2 : 60 * s2) | 0, radius = 2.2 + 2.2 * s2;
      place(G.hz.position, G.i, G.lat);
      G.hz.radius = radius * 0.95;
      G.hz.active = count >= 8;
      const gr = sub.groups;
      gr[o] = G.hz.position.x; gr[o + 1] = G.hz.position.y; gr[o + 2] = G.hz.position.z; gr[o + 3] = radius;
      gr[o + 4] = count; gr[o + 5] = Math.atan2(heading * s.right.x, heading * s.right.z); gr[o + 6] = walking; gr[o + 7] = 0.9 * s2;
      if (count) {
        const dx = G.hz.position.x - fx0, dz = G.hz.position.z - fz0;
        levels.swarm = Math.max(levels.swarm, clamp(1 - (Math.sqrt(dx * dx + dz * dz) - radius) / 25, 0, 1) * Math.min(1, count / 16));
      }
    }
  }
  // -- steam jets sweeping across the road (push hazards)
  function jetPuff(J, on) { // aimed at the jet's hazard, so the visible blast matches the push
    const e = J.e, hp = J.hz.position, tx = hp.x - e.x, tz = hp.z - e.z, dist = Math.sqrt(tx * tx + tz * tz) || 1; // not Math.hypot: V8 calls it out of line, boxing
    const v = dist * 1.5 * 1.15 * rnd(on ? 0.85 : 0.2, on ? 1.1 : 0.35);
    PA[0] = e.x; PA[1] = e.y + rnd(0, 0.4); PA[2] = e.z; PA[3] = (tx / dist) * v + rnd(-1, 1); PA[4] = rnd(0.5, 2); PA[5] = (tz / dist) * v + rnd(-1, 1);
    PA[6] = rnd(0.9, 1.3); PA[7] = 0.6; PA[8] = on ? 3.4 : 1.6; PA[12] = on ? 0.5 : 0.25;
    emitPuff(false);
  }
  function tickJets() {
    for (let j = 0; j < jets.length; j++) {
      const J = jets[j], period = s2 > 0.5 ? 5 : 5.5, onT = s2 > 0.5 ? 2.8 : 2.2;
      const jt = (time + J.phase) % period, on = s1 > 0.5 && jt < onT;
      J.lat = J.side * (10.5 - 5.5 * Math.min(1, jt / onT));
      place(J.hz.position, J.i, J.lat);
      J.hz.active = on;
      const e = J.e, hp = J.hz.position;
      if (s1 > 0.3 && near2(e, RANGE)) {
        const n = on ? 60 * dt : jt > period - 0.6 ? 8 * dt : 0; // a little pre-hiss before each blast
        for (let k = Math.floor(n + random()); k > 0; k--) jetPuff(J, on);
        if (on) { const dx = hp.x - fx0, dz = hp.z - fz0; levels.steam = Math.max(levels.steam, clamp(1 - Math.sqrt(dx * dx + dz * dz) / 35, 0, 1)); }
      }
    }
  }
  // -- vents: one faint wisp on lap 1, billowing steam on lap 2, heavy on lap 3
  function ventPuff(p, dir) {
    const sp = rnd(2.5, 5.5);
    PA[0] = p.x; PA[1] = p.y; PA[2] = p.z; PA[3] = dir.x * sp + rnd(-0.6, 0.6); PA[4] = dir.y * sp + rnd(0.6, 1.8); PA[5] = dir.z * sp + rnd(-0.6, 0.6);
    PA[6] = rnd(2.4, 3.8); PA[7] = 0.9; PA[8] = rnd(3.5, 5.5); PA[12] = 0.32 + 0.12 * s2;
    emitPuff(false);
  }
  function tickVents() {
    let nearestVent = -1, nvd = 1e9;
    const ventRate = (14 * s1 + 18 * s2) * rate;
    for (let v = 0; v < vents.length; v++) {
      const p = vents[v].position, dx = p.x - fx0, dz = p.z - fz0, d2 = dx * dx + dz * dz;
      if (Math.abs(p.y - fy0) > 25 || d2 > RANGE * RANGE) continue;
      if (d2 < nvd) { nvd = d2; nearestVent = v; }
      if (ventRate <= 0) continue;
      ventAcc[v] += ventRate * dt;
      const dir = vents[v].dir;
      for (; ventAcc[v] >= 1; ventAcc[v]--) ventPuff(p, dir);
      levels.steam = Math.max(levels.steam, clamp(1 - Math.sqrt(d2) / 28, 0, 1) * Math.min(1, ventRate / 20));
    }
    if (nearestVent >= 0 && s1 < 0.5) {
      acc.wispAcc += 2.5 * dt;
      const v = vents[nearestVent];
      for (; acc.wispAcc >= 1; acc.wispAcc--) puff(v.position.x, v.position.y, v.position.z, v.dir.x * 0.8, 0.8 + v.dir.y, v.dir.z * 0.8, 0.5, 2.2, 3, 0.1, false);
    }
  }
  // -- damaged racks near the focus: steam and smoke from the tops, spark showers from the faces
  // Emitters live in their own small functions taking objects and ints: V8 optimizes them on their own call counts,
  // so the rnd calls inside get inlined (no boxed doubles), whatever it decided for the caller.
  // failing racks: arcs crawl over and shoot out of rack faces from the start of the breakdown
  const zap = { position: new THREE.Vector3(), strength: 0 };
  const electric = createElectric(scene, racks, {
    sparkBurst: (x, y, z, nx, nz, n, power) => sparkBurst(x, y, z, nx, nz, n, power),
    onZap: (p, strength) => { zap.position.copy(p); zap.strength = strength; bus.emit('dc-zap', zap); },
  });
  added.push(electric.mesh);
  function rackPuff(R) {
    const dark = random() < s2 * 0.6;
    PA[0] = R.x - R.fx * R.d * 0.5 + rnd(-0.4, 0.4) * R.w; PA[1] = R.y0 + R.h; PA[2] = R.z - R.fz * R.d * 0.5;
    PA[3] = rnd(-0.4, 0.4); PA[4] = rnd(1.8, 3.5); PA[5] = rnd(-0.4, 0.4);
    PA[6] = rnd(3, 4.5); PA[7] = dark ? 1.4 : 1; PA[8] = dark ? rnd(5, 7) : rnd(3, 4.5); PA[12] = dark ? 0.5 : 0.3;
    emitPuff(dark);
  }
  function rackSparks(r) {
    const R = racks[r];
    sparkT[r] = s2 > 0.3 ? rnd(0.3, 1.4) : rnd(2, 6);
    const along = rnd(-0.4, 0.4) * R.w;
    sparkBurst(R.x + R.ax * along + R.fx * 0.1, R.y0 + rnd(0.5, Math.min(R.h, 5)), R.z + R.az * along + R.fz * 0.1, R.fx, R.fz, (10 + 20 * s2) | 0, 1);
  }
  function tickRacks() {
    if (s1 > 0.05) {
      for (let r = 0; r < RN; r++) {
        const R = racks[r];
        if (!R.damaged || !near2(R, RANGE)) continue;
        rackAcc[r] += (2.5 * s1 + 3.5 * s2) * rate * dt;
        for (; rackAcc[r] >= 1; rackAcc[r]--) rackPuff(R);
        sparkT[r] -= dt;
        if (sparkT[r] <= 0 && s1 > 0.3) rackSparks(r);
      }
    }
  }
  // -- doors swinging open (lap 2+)
  function tickDoors() {
    doors.visible = s1 > 0.02 && doorRacks.length > 0;
    if (doors.visible) {
      for (let k = 0; k < doorRacks.length; k++) {
        const R = doorRacks[k], D = doorOpen[k], amax = D[0], th = D[1], ph = D[2];
        const ang = amax * smooth(th, th + 0.3, s1) + Math.sin(time * (2 + 3 * s2) + ph) * (0.05 + 0.12 * s2) * smooth(th, th + 0.3, s1);
        const hw = R.w * 0.48;
        _q.setFromEuler(_e.set(0, R.yaw - ang, 0));
        tmpM.compose(_p.set(R.x - R.ax * hw + R.fx * 0.01, R.y0 + 0.15, R.z - R.az * hw + R.fz * 0.01), _q, _s.set(R.w * 0.96, Math.min(2.2, R.h * 0.45), 0.05));
        doors.setMatrixAt(k, tmpM);
      }
      doors.instanceMatrix.needsUpdate = true;
    }
  }
  // -- lap 3: rack units crash down onto the tallest racks and settle tilted; cables and debris fall onto the road
  function tickTops() {
    topMesh.visible = idx >= 2 && tops.length > 0;
    if (topMesh.visible) {
      for (let k = 0; k < tops.length; k++) {
        const T = tops[k], R = T.r;
        let tilt = 0;
        if (T.state === 1) {
          if ((T.delay -= dt) <= 0) {
            T.vy -= 30 * dt; T.y += T.vy * dt;
            if (T.y <= 0) {
              T.y = 0; T.state = 2; T.t = 0;
              sparkBurst(R.x, R.y0 + R.h, R.z, R.fx, R.fz, 40, 1.3);
              for (let n = 0; n < 12; n++) puff(R.x, R.y0 + R.h, R.z, rnd(-3, 3), rnd(0.5, 2), rnd(-3, 3), 1.2, 4, 2.5, 0.45, true);
            }
          }
        } else if (T.state === 2) {
          T.t += dt;
          tilt = T.tilt * smooth(0, 0.8, T.t) + Math.sin(time * 9 + k) * 0.01;
        }
        _q.setFromEuler(_e.set(-tilt, R.yaw, T.state === 2 ? T.roll * smooth(0, 0.8, T.t) : 0, 'YXZ'));
        tmpM.compose(_p.set(R.x - R.fx * R.d, R.y0 + R.h + T.y, R.z - R.fz * R.d), _q, _s.set(R.w, T.th, R.d));
        topMesh.setMatrixAt(k, tmpM);
      }
      topMesh.instanceMatrix.needsUpdate = true;
    }
  }
  function tickFallers() { // split from tickTops to stay within V8's per-function inlining budget
    cableMesh.visible = debrisMesh.visible = idx >= 2;
    if (cableMesh.visible) {
      let ci = 0, di = 0;
      for (let k = 0; k < fallers.length; k++) {
        const f = fallers[k];
        if (f.state === 1 && (f.delay -= dt) <= 0) {
          f.vy -= 30 * dt; f.y += f.vy * dt;
          if (f.y <= 0) {
            f.y = 0;
            if (f.vy < -6) f.vy *= -0.25;
            else {
              f.state = 2;
              for (let n = 0; n < f.hz.length; n++) f.hz[n].active = true;
              const p = place(_p, f.i, f.lat);
              sparkBurst(p.x, p.y + 0.3, p.z, 0, 0, 24, 1);
              for (let n = 0; n < 8; n++) puff(p.x + rnd(-2, 2), p.y + 0.3, p.z + rnd(-2, 2), rnd(-2, 2), rnd(0.3, 1), rnd(-2, 2), 1, 3.5, 1.8, 0.35, true);
            }
          }
        }
        const fall = f.state === 1 ? f.y : 0, wob = f.state === 1 ? f.y * 0.15 : 0;
        place(_v, f.i, f.lat, fall);
        if (f.cable) {
          _q.setFromEuler(_e.set(wob * f.spinX * 0.2, f.yaw, wob * f.spinZ * 0.2));
          cableMesh.setMatrixAt(ci++, tmpM.compose(_v, _q, _s.set(1, 1, 1)));
        } else {
          for (let n = 0; n < 3; n++) {
            const b = debrisBits[di];
            const s = S[f.i], fwX = s.tangent.x, fwZ = s.tangent.z;
            _p.set(_v.x + s.right.x * b[0] + fwX * b[1], _v.y + fall * (0.2 * n), _v.z + s.right.z * b[0] + fwZ * b[1]);
            _q.setFromEuler(_e.set(b[6] + wob * f.spinX, b[5] + f.ry, b[6] * 0.5 + wob * f.spinZ));
            debrisMesh.setMatrixAt(di++, tmpM.compose(_p, _q, _s.set(b[2], b[3], b[4])));
          }
        }
      }
      cableMesh.count = ci; debrisMesh.count = di;
      cableMesh.instanceMatrix.needsUpdate = true; debrisMesh.instanceMatrix.needsUpdate = true;
    }
  }

  return {
    hazards,
    get liveSubagents() { return sub.live; },
    levels,
    update(dtIn, timeIn, focusPos, stage) {
      dt = dtIn; time = timeIn;
      refillRandom();
      idx = stage?.index ?? 0; let blend = stage?.blend ?? 0, inten = stage?.intensity ?? 0;
      const forced = globalThis.window?.__forceStage;
      if (typeof forced === 'number') { idx = forced; blend = forced; inten = Math.max(inten, forced / 2); }
      if (idx < prevIdx) resetAll();
      if (idx >= 2 && prevIdx < 2) startCollapse();
      prevIdx = idx;
      levels.stage = idx;
      levels.chaos = clamp(0.5 * inten + 0.25 * blend, 0, 1); // rises smoothly through each lap, not just at lap changes
      if (focusPos) { fx0 = focusPos.x; fy0 = focusPos.y; fz0 = focusPos.z; }
      s1 = clamp(blend, 0, 1); s2 = clamp(blend - 1, 0, 1); rate = 0.75 + 0.5 * inten;
      levels.steam = 0; levels.swarm = 0; // raised by the sections below
      tickSpawns(); tickGroups();
      sub.update(dt, time);
      tickJets(); tickVents(); tickRacks(); tickDoors(); tickTops(); tickFallers();
      electric.update(dt, focusPos, s1, s2);
      steam.update(dt); sparks.update(dt);
    },
    dispose() {
      sub.dispose();
      for (const o of added) {
        scene.remove(o);
        o.geometry?.dispose();
        o.material?.dispose();
        o.dispose?.();
      }
      bus.emit('course-audio', { id: null });
    },
  };
}

const _v2 = new THREE.Vector2(), _c = new THREE.Color(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _v = new THREE.Vector3();
