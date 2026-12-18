// The Context Window landmarks: on-track set dressing that turns each lap into a different stretch of an agent's
// workday. Visual / reactive only (no collisions, nothing on the driving line). Placed per route variant from the
// segment roles (never by segment name), so each lap shows its own set:
// - The Cursor That Writes The Road: an I-beam caret racing ~45 units ahead of the leader, a carpet of shimmering
//   glyph tiles "being typed" beyond it, sparks on every keystroke and an "-- INSERT --" badge (context-fx 'type').
// - Tool-call gates: giant "(" ")" arches with a function name on top (a different set of four per lap). They light up
//   as karts pass; the player gets a stamp: PASS with confetti, or now and then FAIL with a cartoon spark.
// - The Rubber Duck: a colossal debugging duck with a headset, bobbing on a glowing puddle beside the road. Its head
//   follows the player, it flies to a new spot each lap and gets a speech bubble on laps 2 and 3.
// - The Infinite Loop: a giant loading spinner the road threads through, its pills chasing faster with intensity.
// - Stack Trace Canyon: towering stacks of stack-frame slabs either side of a straight, shaking on lap 3.
// - Sub-agents at work: mascot crews (sized by smarts) on hovering platforms, hammering code bricks, hauling them about
//   and waving at the player.
// - Diff edges: green "+" blocks snap in along summary segments as they assemble; red "-" blocks peel off original
//   segments when they retire.
// - Breakpoints: big red gutter dots at corner apexes that pulse "paused at line 88" when the player passes.
// - Bugs: tiny friendly bugs scuttling along the rails that duck behind them when a kart comes near.
// Calm on lap 1, busier on lap 2, chaotic on lap 3 (stage.blend / stage.intensity). Visibility follows each segment's
// root (forgetting.js hides / crumbles them on segment-ready / segment-retired / route-reset) and the current lap's
// variant. About 24 draw calls, no per-frame allocation.
import * as THREE from 'three';
import { bus } from '../../../bus.js';
import { CHARACTERS } from '../../../data.js';
import { mascotGeometry, simplifyMascot } from '../../mascotBake.js';
import { mulberry32 } from '../../noise.js';
import { SEGMENT_ROLE, DROPS, BRIDGE, TOWER_BODY } from './layout.js';
import { glyphAtlas } from './textures.js';
import * as A from './landmarks_art.js';

const UP = new THREE.Vector3(0, 1, 0);
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const hash = (n) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
const backOut = (x) => { if (x <= 0) return 0; if (x >= 1) return 1; const c = 1.9, y = x - 1; return 1 + (c + 1) * y * y * y + c * y * y; };
const lin = (hex) => new THREE.Color(hex);
const LAP_COL = [lin(0x4fe0ff), lin(0xffb84a), lin(0xff4ab8)];
const CONFETTI = [0x4fe0ff, 0xffd23a, 0xff4ab8, 0x7dff5a, 0xa98cff, 0xffffff].map(lin);
const SPARK = [0xff3a3a, 0xffb02a, 0xffee6a].map(lin);
const SYNTAX = [0x6ff2ff, 0xff7ad9, 0xffe46b, 0x7dff5a, 0xffad5a, 0xa98cff].map(lin);
const TILE = { rows: 18, lanes: 7, step: 3.2, laneW: 4.6 };
const MAX_P = 384;
const CANYON = { cols: 6, height: 7, gap: 13, lat: 26.5 };
const DIFF_STEP = 18, DIFF_LAT = 21.6;

export function createLandmarks(scene, renderer, ctx) {
  const geo = ctx?.geo, routes = geo?.routes;
  if (!routes?.length) return { update() {}, dispose() {} };
  const segs = ctx.segments ?? {};
  const roleOf = (n) => segs[n]?.role ?? SEGMENT_ROLE[n] ?? 'shared';
  const segShown = (n) => segs[n]?.root?.visible ?? true;
  const routeForLap = geo.routeForLap ?? ctx.graph?.routeForLap ?? (() => 0);
  const aniso = renderer?.capabilities?.getMaxAnisotropy?.() ?? 8;
  const rand = mulberry32(8817);
  const NV = routes.length;
  let alive = true;

  // scratch
  const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _p = new THREE.Vector3(), _p2 = new THREE.Vector3(), _s = new THREE.Vector3();
  const _q = new THREE.Quaternion(), _ql = new THREE.Quaternion(), _e = new THREE.Euler(), _c = new THREE.Color();
  const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
  const fx = { kind: '', position: new THREE.Vector3() };
  const emitFx = (kind, pos) => { fx.kind = kind; fx.position.copy(pos); bus.emit('context-fx', fx); };

  // ---------- route helpers ----------
  const rangeOf = (g, name) => g.ranges.find((r) => r.name === name);
  const idxOf = (g, d) => ((Math.round(d / g.ds) % g.N) + g.N) % g.N;
  const surfY = (g, i, lat) => (g.surfaceY ? g.surfaceY(i, lat) : 0);
  const zones = [...DROPS.map((z) => ({ segment: z.segment, d0: z.d0 - 25, d1: z.d1 + 45 })),
    { segment: BRIDGE.segment, d0: BRIDGE.d0 - 20, d1: BRIDGE.d1 + 20 }];
  const inZone = (seg, sd) => zones.some((z) => z.segment === seg && sd >= z.d0 && sd <= z.d1);
  function sampleInfo(g, d) {
    const s = g.samples[idxOf(g, d)], r = rangeOf(g, s.segment);
    return { s, seg: s.segment, sd: d - (r ? r.d0 : 0) };
  }
  // every road sample of every variant (every 2nd), for clearance checks
  const cloud = [];
  for (const g of routes) for (let i = 0; i < g.N; i += 2) {
    const s = g.samples[i], r = rangeOf(g, s.segment);
    cloud.push(s.pos.x, s.pos.y, s.pos.z, i * g.ds - (r ? r.d0 : 0), s.segment);
  }
  const d0Of = routes.map((g) => Object.fromEntries(g.ranges.map((r) => [r.name, r.d0])));
  // nothing of any road within r (horizontal) / h (vertical) of P, except the anchor's own road within `span` of it
  function clear(P, r, h, a, span) {
    const T = TOWER_BODY, m = d0Of[a.v], len = routes[a.v].length;
    if (T && Math.hypot(P.x - T.base.x, P.z - T.base.z) < T.radius + r && P.y > T.base.y - h && P.y < T.base.y + T.height + 20 + h) return false;
    for (let k = 0; k < cloud.length; k += 5) {
      const dx = cloud[k] - P.x, dz = cloud[k + 2] - P.z;
      if (dx * dx + dz * dz > r * r || Math.abs(cloud[k + 1] - P.y) > h) continue;
      const base = m[cloud[k + 4]];
      if (base !== undefined) { const dd = Math.abs(base + cloud[k + 3] - a.d) % len; if (Math.min(dd, len - dd) < span) continue; }
      return false;
    }
    return true;
  }
  function straight(v, d, half, maxK) {
    const g = routes[v];
    for (let x = d - half; x <= d + half; x += 4) {
      const { s, seg, sd } = sampleInfo(g, x);
      if (Math.abs(s.curvature) > maxK || roleOf(seg) === 'shared' || inZone(seg, sd)) return false;
    }
    return true;
  }
  // an anchor: a frame on the road (x = driver's left, y = up, z = forward), segment and route distance
  function anchor(v, d) {
    const g = routes[v], i = idxOf(g, d), { s, seg, sd } = sampleInfo(g, d);
    const t = new THREE.Vector3(s.tangent.x, 0, s.tangent.z).normalize(), left = new THREE.Vector3(t.z, 0, -t.x);
    return { v, g, i, d, seg, sd, pos: s.pos.clone(), t, left, curv: s.curvature, q: new THREE.Quaternion().setFromRotationMatrix(_m.makeBasis(left, UP, t)), vis: 0 };
  }
  const at = (out, a, lat, y, along) => out.copy(a.pos).addScaledVector(a.left, -lat).addScaledVector(UP, y).addScaledVector(a.t, along);

  // ---------- placement (per variant, on its non-shared segments) ----------
  const cands = routes.map((g, v) => {
    const out = [];
    for (const r of g.ranges) if (roleOf(r.name) !== 'shared') for (let sd = 14; sd < r.len - 14; sd += 8) out.push(r.d0 + sd);
    return out;
  });
  const claims = routes.map(() => []);
  const free = (v, d, min) => claims[v].every((c) => Math.abs(c - d) >= min);
  function pick(v, frac, min, test) {
    const list = cands[v], n = list.length;
    if (!n) return null;
    const order = list.map((d, k) => [Math.abs(k - frac * n), d]).sort((a, b) => a[0] - b[0]);
    for (const [, d] of order) if (free(v, d, min)) { const r = test(d); if (r) { claims[v].push(d); return r; } }
    return null;
  }
  const P = new THREE.Vector3();
  const plan = routes.map((g, v) => {
    const out = { canyon: null, loop: null, gates: [], bps: [], duck: null, crews: [], bugs: [] };
    out.canyon = pick(v, 0.45, 110, (d) => {
      if (!straight(v, d, 44, 1 / 260)) return null;
      const a = anchor(v, d);
      for (const lat of [-CANYON.lat - 2, CANYON.lat + 2]) for (const al of [-38, 0, 38]) if (!clear(at(P, a, lat, 6, al), 8, 14, a, 80)) return null;
      return a;
    });
    out.loop = pick(v, 0.72, 90, (d) => {
      if (!straight(v, d, 18, 1 / 160)) return null;
      const a = anchor(v, d);
      return clear(at(P, a, 0, 7, 0), 27, 30, a, 45) ? a : null;
    });
    for (const f of [0.03, 0.28, 0.56, 0.86]) {
      const a = pick(v, f, 60, (d) => {
        if (!straight(v, d, 8, 1 / 70)) return null;
        const b = anchor(v, d);
        return clear(at(P, b, 0, 15, 0), 30, 20, b, 45) ? b : null;
      });
      if (a) out.gates.push(a);
    }
    // breakpoints: sharpest corner apexes, on the inside
    const g2 = routes[v];
    const apex = cands[v].filter((d) => {
      const k = Math.abs(g2.samples[idxOf(g2, d)].curvature);
      return k > 1 / 80 && k >= Math.abs(g2.samples[idxOf(g2, d - 8)].curvature) && k >= Math.abs(g2.samples[idxOf(g2, d + 8)].curvature);
    }).sort((a, b) => Math.abs(g2.samples[idxOf(g2, b)].curvature) - Math.abs(g2.samples[idxOf(g2, a)].curvature));
    for (const d of apex) {
      if (out.bps.length >= 3 || !free(v, d, 90)) continue;
      const a = anchor(v, d), { sd, seg } = a;
      a.lat = Math.sign(a.curv) * 27;
      if (inZone(seg, sd) || !clear(at(P, a, a.lat, 9, 0), 7, 9, a, 40)) continue;
      claims[v].push(d); out.bps.push(a);
    }
    for (const dist of [64, 92]) {
      if (out.duck) break;
      out.duck = pick(v, 0.33, 50, (d) => {
        const a = anchor(v, d), pref = -Math.sign(a.curv || 1);
        for (const side of [pref, -pref]) {
          if (clear(at(P, a, side * dist, -3, 0), 38, 46, a, 150)) { a.lat = side * dist; return a; }
        }
        return null;
      });
    }
    for (const f of [0.12, 0.52, 0.9]) {
      const a = pick(v, f, 45, (d) => {
        const b = anchor(v, d);
        if (inZone(b.seg, b.sd)) return null;
        const pref = -Math.sign(b.curv || 1);
        for (const side of [pref, -pref]) for (const dl of [27, 31, 35]) if (clear(at(P, b, side * dl, 14, 0), 13, 12, b, 45)) { b.lat = side * dl; return b; }
        return null;
      });
      if (a) out.crews.push(a);
    }
    for (let k = 0, tries = 0; k < 16 && tries < 400; tries++) {
      const list = cands[v], d = list[Math.floor(rand() * list.length)];
      if (!straight(v, d, 8, 1 / 40)) continue;
      const a = anchor(v, d);
      a.side = rand() < 0.5 ? -1 : 1; a.ph = rand() * 6.28; a.speed = 0.7 + rand() * 0.8; a.hide = 0;
      out.bugs.push(a); k++;
    }
    return out;
  });

  // ---------- meshes ----------
  const meshes = [], textures = [];
  const add = (o, name) => { o.name = `context-landmark-${name}`; o.frustumCulled = false; scene.add(o); meshes.push(o); return o; };
  const inst = (geometry, material, n, name) => {
    const m = add(new THREE.InstancedMesh(geometry, material, Math.max(1, n)), name);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < m.count; i++) { m.setMatrixAt(i, ZERO); m.setColorAt(i, _c.setRGB(1, 1, 1)); }
    return m;
  };

  // labels: every word on every landmark, one instanced draw
  const atlas = A.labelAtlas(aniso); textures.push(atlas);
  const nGates = plan.reduce((a, p) => a + p.gates.length, 0), nBps = plan.reduce((a, p) => a + p.bps.length, 0);
  const nSlabs = plan.reduce((a, p) => a + (p.canyon ? CANYON.cols * CANYON.height * 2 : 0), 0);
  const nLabels = nGates * 2 + nBps + nSlabs + NV + 2;
  const labels = inst(new THREE.PlaneGeometry(1, 1), A.labelMaterial(atlas), nLabels, 'labels');
  const aCell = new THREE.InstancedBufferAttribute(new Float32Array(nLabels), 1), aBill = new THREE.InstancedBufferAttribute(new Float32Array(nLabels), 1);
  labels.geometry.setAttribute('aCell', aCell); labels.geometry.setAttribute('aBill', aBill);
  let nextLabel = 0;
  const takeLabel = (cell, bill = 0) => { const i = nextLabel++; aCell.array[i] = cell; aBill.array[i] = bill; return i; };
  const labelAt = (i, pos, q, w, h) => { _s.set(w, h, 1); labels.setMatrixAt(i, _m.compose(pos, q, _s)); };
  const labelTint = (i, c, k = 1) => labels.setColorAt(i, _c.copy(c).multiplyScalar(k));

  // particles (caret sparks, confetti)
  const pPos = new Float32Array(MAX_P * 3), pCol = new Float32Array(MAX_P * 3), pSize = new Float32Array(MAX_P);
  const pv = new Float32Array(MAX_P * 3), pLife = new Float32Array(MAX_P), pMax = new Float32Array(MAX_P), pG = new Float32Array(MAX_P), pBase = new Float32Array(MAX_P);
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3).setUsage(THREE.DynamicDrawUsage));
  pGeo.setAttribute('size', new THREE.BufferAttribute(pSize, 1).setUsage(THREE.DynamicDrawUsage));
  const particles = add(new THREE.Points(pGeo, A.particleMaterial()), 'particles');
  let pNext = 0, pAlive = 0;
  function burst(pos, n, speed, palette, size, life, grav, upBias = 0.6) {
    for (let k = 0; k < n; k++) {
      const i = pNext; pNext = (pNext + 1) % MAX_P;
      const a = rand() * Math.PI * 2, z = rand() * 2 - 1, r = Math.sqrt(1 - z * z), sp = speed * (0.4 + rand() * 0.6);
      pPos[i * 3] = pos.x; pPos[i * 3 + 1] = pos.y; pPos[i * 3 + 2] = pos.z;
      pv[i * 3] = Math.cos(a) * r * sp; pv[i * 3 + 1] = (Math.abs(z) + upBias) * sp; pv[i * 3 + 2] = Math.sin(a) * r * sp;
      const c = palette[Math.floor(rand() * palette.length)];
      pCol[i * 3] = c.r * 1.6; pCol[i * 3 + 1] = c.g * 1.6; pCol[i * 3 + 2] = c.b * 1.6;
      pLife[i] = pMax[i] = life * (0.6 + rand() * 0.4); pG[i] = grav; pBase[i] = size * (0.6 + rand() * 0.6);
    }
    pAlive = MAX_P;
  }
  function tickParticles(dt) {
    if (!pAlive) return;
    let live = 0;
    const drag = Math.exp(-1.6 * dt);
    for (let i = 0; i < MAX_P; i++) {
      if (pLife[i] <= 0) { pSize[i] = 0; continue; }
      live++;
      pLife[i] -= dt;
      pv[i * 3] *= drag; pv[i * 3 + 2] *= drag; pv[i * 3 + 1] = pv[i * 3 + 1] * drag - pG[i] * dt;
      pPos[i * 3] += pv[i * 3] * dt; pPos[i * 3 + 1] += pv[i * 3 + 1] * dt; pPos[i * 3 + 2] += pv[i * 3 + 2] * dt;
      pSize[i] = pLife[i] > 0 ? pBase[i] * Math.min(1, (pLife[i] / pMax[i]) * 2.5) : 0;
    }
    pAlive = live;
    pGeo.attributes.position.needsUpdate = pGeo.attributes.color.needsUpdate = pGeo.attributes.size.needsUpdate = true;
  }

  // caret + glyph tiles
  const caretMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, vertexColors: true });
  const caret = add(new THREE.Mesh(A.caretGeometry(), caretMat), 'caret');
  caret.visible = false;
  const glyphs = glyphAtlas(); glyphs.anisotropy = aniso; textures.push(glyphs);
  const NT = TILE.rows * TILE.lanes;
  const tiles = inst(new THREE.PlaneGeometry(3.7, 2.7).rotateX(-Math.PI / 2).rotateY(Math.PI), A.tileMaterial(glyphs), NT, 'tiles');
  const tCell = new THREE.InstancedBufferAttribute(new Float32Array(NT), 1);
  tiles.geometry.setAttribute('aCell', tCell);
  const insertLabel = takeLabel(A.LABEL.insert, 1);

  // gates
  const gateMesh = inst(A.gateGeometry(), A.toyMaterial(0.45), nGates, 'gates');
  const gates = [];
  plan.forEach((p, v) => p.gates.forEach((a, k) => {
    a.slot = gates.length; a.glow = 0; a.fail = 0; a.stampT = -99; a.prev = 0;
    a.label = takeLabel(A.LABEL['g' + ((v % A.GATE_SETS) * A.GATES_PER_SET + k)]);
    a.stamp = takeLabel(A.LABEL.pass, 1);
    gates.push(a);
  }));

  // duck
  const duckGeo = A.duckGeometry(), duckMat = A.toyMaterial(0.16);
  const duckBody = add(new THREE.Mesh(duckGeo.body, duckMat), 'duck');
  const duckHead = add(new THREE.Mesh(duckGeo.head, duckMat), 'duck-head');
  const duckLabel = takeLabel(A.LABEL.duck1, 1);
  const duck = { from: new THREE.Vector3(), to: new THREE.Vector3(), pos: new THREE.Vector3(), yaw: 0, fromYaw: 0, toYaw: 0, t: 1, v: -1, headYaw: 0, headPitch: 0, quack: 0, near: false };
  const duckSpots = plan.map((p) => {
    const a = p.duck;
    if (!a) return null;
    const pos = at(new THREE.Vector3(), a, a.lat, -3, 0);
    _p.copy(a.pos).sub(pos); // face the road
    return { pos, yaw: Math.atan2(_p.x, _p.z) };
  });
  duckBody.visible = duckHead.visible = duckSpots.some(Boolean);
  const DUCK_S = 1.6;

  // infinite loop spinners
  const PILLS = 14;
  const loops = plan.map((p) => p.loop);
  const loopMesh = inst(A.spinnerGeometry(), A.toyMaterial(0.45), PILLS * NV, 'loop');
  loops.forEach((a, v) => { if (a) { a.spin = 0; a.chase = 0; a.label = takeLabel(A.LABEL['think' + Math.min(2, v)]); } });

  // stack trace canyon
  const slabMesh = inst(A.slabGeometry(), A.toyMaterial(0.3), nSlabs, 'canyon');
  const slabs = []; // { a, side, col, row, along, lat, yaw, ph, label, cell }
  plan.forEach((p) => {
    const a = p.canyon;
    if (!a) return;
    for (const side of [-1, 1]) for (let col = 0; col < CANYON.cols; col++) for (let row = 0; row < CANYON.height; row++) {
      const top = row === CANYON.height - 1, cell = top ? A.LABEL.err : A.LABEL['f' + Math.floor(rand() * A.FRAMES)];
      slabs.push({ a, side, row, slot: slabs.length, along: (col - (CANYON.cols - 1) / 2) * CANYON.gap + (rand() - 0.5) * 2.4,
        lat: side * (CANYON.lat + (rand() - 0.5) * 1.2), yaw: (rand() - 0.5) * 0.12, ph: rand() * 6.28, top, label: takeLabel(cell) });
    }
  });
  slabs.forEach((s) => slabMesh.setColorAt(s.slot, s.top ? lin(0xd81e4a) : _c.setHSL(0.78 + rand() * 0.08, 0.45, 0.22)));

  // sub-agent crews: every variant uses each character once (3 platforms x 3 roles)
  const crewMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0 });
  const mascots = CHARACTERS.map((ch) => {
    const m = inst(mascotGeometry(ch), crewMat, NV, 'crew-' + ch.id);
    const n = m.geometry.index?.count ?? m.geometry.attributes.position.count;
    simplifyMascot(m, 1 - Math.min(1, 2700 / n), 'landmark crew', () => alive);
    return m;
  });
  const mScale = CHARACTERS.map((ch) => 7.5 * (0.8 + 0.08 * ch.smarts)); // baked mascots are ~0.8 tall
  const nCrews = plan.reduce((a, p) => a + p.crews.length, 0);
  const platMesh = inst(A.platformGeometry(), A.toyMaterial(0.3), nCrews, 'platforms');
  const brickMesh = inst(A.brickGeometry(), A.toyMaterial(0.55), nCrews * 2, 'bricks');
  const crews = [];
  plan.forEach((p, v) => p.crews.forEach((a, k) => {
    a.slot = crews.length; a.face = a.lat > 0 ? Math.PI / 2 : -Math.PI / 2; a.ph = rand() * 6.28; a.wave = 0;
    a.chars = [0, 1, 2].map((r) => (v * 3 + k * 3 + r + v) % CHARACTERS.length);
    crews.push(a);
    brickMesh.setColorAt(a.slot * 2, SYNTAX[(a.slot * 2) % SYNTAX.length]); brickMesh.setColorAt(a.slot * 2 + 1, SYNTAX[(a.slot * 2 + 3) % SYNTAX.length]);
  }));
  // each character appears once per variant: map (variant, char) -> instance slot v
  const charUsed = plan.map((p, v) => { const u = new Map(); crews.filter((c) => c.v === v).forEach((c) => c.chars.forEach((ch, r) => { if (!u.has(ch)) u.set(ch, [c, r]); })); return u; });

  // breakpoints
  const bpMesh = inst(A.breakpointGeometry(), A.toyMaterial(0.6), nBps, 'breakpoints');
  const bps = [];
  plan.forEach((p) => p.bps.forEach((a, k) => { a.slot = bps.length; a.pulse = 0; a.near = false; a.label = takeLabel(A.LABEL['bp' + (bps.length % 3)]); bps.push(a); }));

  // bugs
  const bugs = plan.flatMap((p) => p.bugs);
  const bugMesh = inst(A.bugGeometry(), A.toyMaterial(0.35), bugs.length, 'bugs');
  bugs.forEach((b, k) => { b.slot = k; });

  // diff edges: + on summary segments, - on original segments
  const diffSegs = [];
  let nPlus = 0, nMinus = 0;
  for (const name of Object.keys(segs)) {
    const role = roleOf(name);
    if (role === 'shared') continue;
    const g = routes.find((x) => x.segmentSet?.has(name)), r = g && rangeOf(g, name);
    if (!r) continue;
    const plus = role === 'summary', spots = [];
    for (let sd = 8; sd < r.len - 8; sd += DIFF_STEP) {
      if (name === BRIDGE.segment && sd > BRIDGE.d0 - 6 && sd < BRIDGE.d1 + 6) continue;
      for (const side of [-1, 1]) {
        const i = idxOf(g, r.d0 + sd), s = g.samples[i];
        const pos = s.pos.clone().addScaledVector(s.right, side * DIFF_LAT);
        pos.y += Math.max(surfY(g, i, side * 18.4), surfY(g, i, side * 19.4)) + 2.4;
        spots.push({ pos, yaw: Math.atan2(s.tangent.x, s.tangent.z), out: s.right.clone().multiplyScalar(side), slot: plus ? nPlus++ : nMinus++, ph: rand() * 6.28 });
      }
    }
    diffSegs.push({ name, plus, spots, state: 'hidden', t0: 0, shown: false, dirty: true });
  }
  const plusMesh = inst(A.plusGeometry(), A.toyMaterial(0.7), nPlus, 'diff-plus');
  const minusMesh = inst(A.minusGeometry(), A.toyMaterial(0.7), nMinus, 'diff-minus');
  const PLUS_C = lin(0x3aff7a), MINUS_C = lin(0xff3a5a);
  for (let i = 0; i < nPlus; i++) plusMesh.setColorAt(i, PLUS_C);
  for (let i = 0; i < nMinus; i++) minusMesh.setColorAt(i, MINUS_C);
  const diffBy = Object.fromEntries(diffSegs.map((s) => [s.name, s]));

  for (const m of meshes) if (m.isInstancedMesh && m.instanceColor) m.instanceColor.needsUpdate = true;
  aCell.needsUpdate = aBill.needsUpdate = true;

  // ---------- events ----------
  const known = new Set();
  const seen = (e) => { if (e?.kart) known.add(e.kart); if (e?.a) known.add(e.a); if (e?.b) known.add(e.b); };
  let clock = 0;
  function resetDiff(names) {
    for (const s of diffSegs) {
      const on = names ? names.includes(s.name) : !s.plus;
      s.state = on ? 'shown' : 'hidden'; s.t0 = clock; s.dirty = true;
    }
  }
  resetDiff(null);
  const offs = [
    bus.on('route-reset', (e) => {
      resetDiff(e?.segments ?? null); known.clear();
      for (const g of gates) { g.glow = 0; g.stampT = -99; }
      duck.v = -1; pLife.fill(0); pAlive = MAX_P;
    }),
    bus.on('segment-ready', (e) => { const s = diffBy[e?.segment]; if (s && s.state === 'hidden') { s.state = 'in'; s.t0 = clock; s.dirty = true; } }),
    bus.on('segment-retired', (e) => { const s = diffBy[e?.segment]; if (s && s.state !== 'hidden' && s.state !== 'peel') { s.state = 'peel'; s.t0 = clock; s.dirty = true; } }),
    ...['route-change', 'lap', 'respawn', 'hop', 'jump', 'land', 'boost', 'drift-start', 'bump', 'wall-hit', 'item-get'].map((n) => bus.on(n, seen)),
  ];

  // ---------- per-frame ----------
  const caretState = { g: null, d: 0, v: -1, key: 0, keys: 0, hint: -1, search: 0 };
  const caretCol = new THREE.Color(), lapCol = new THREE.Color();
  const tickVis = (a, want, dt) => { a.vis += Math.sign((want ? 1 : 0) - a.vis) * Math.min(Math.abs((want ? 1 : 0) - a.vis), dt * 1.8); return backOut(a.vis); };

  function leaderOrFocus(focus, curV) {
    let best = null;
    for (const k of known) if (k && k.trackIndex >= 0 && Number.isFinite(k.progress) && (!best || k.progress > best.progress)) best = k;
    if (best && routes[best.route | 0]) { const g = routes[best.route | 0]; return [g, best.trackIndex * g.ds]; }
    // no kart known yet: nearest sample to the focus on this lap's route (windowed search, full search when lost)
    const g = routes[curV];
    if (!focus) return [g, 0];
    let bi = -1, bd = Infinity;
    const scan = (i) => { const s = g.samples[i].pos, d = (s.x - focus.x) ** 2 + (s.y - focus.y) ** 2 * 4 + (s.z - focus.z) ** 2; if (d < bd) { bd = d; bi = i; } };
    if (caretState.hint >= 0 && caretState.g === g) for (let o = -60; o <= 60; o++) scan(((caretState.hint + o) % g.N + g.N) % g.N);
    if (bd > 1600 && clock > caretState.search) { caretState.search = clock + 0.5; for (let i = 0; i < g.N; i++) scan(i); }
    if (bi >= 0) caretState.hint = bi;
    return [g, Math.max(0, caretState.hint) * g.ds];
  }

  function updateCaret(dt, time, focus, stage, k1, k2) {
    const curV = routeForLap(Math.max(1, stage.lap | 0));
    const [g, base] = leaderOrFocus(focus, curV);
    const ahead = 42 + 22 * stage.intensity, target = base + ahead;
    const st = caretState;
    let diff = target - st.d;
    if (st.g === g) diff = ((diff % g.length) + g.length * 1.5) % g.length - g.length * 0.5;
    if (st.g !== g || Math.abs(diff) > 90) { // new lap / variant: jump there in a puff of sparks
      st.g = g; st.d = target; st.hint = -1;
      const s = g.samples[idxOf(g, target)];
      burst(_p.copy(s.pos).addScaledVector(UP, 8), 14, 14, CONFETTI, 1.2, 0.7, 6);
    } else st.d += diff * Math.min(1, dt * 5);
    st.d = ((st.d % g.length) + g.length) % g.length;
    tri(caretCol, k1, k2);
    // keystrokes: faster when busier
    st.key -= dt;
    const typed = st.key <= 0;
    if (typed) {
      st.key = (0.13 - 0.06 * stage.intensity) * (0.6 + rand() * 0.8); st.keys++;
      const s = g.samples[idxOf(g, st.d)];
      burst(_p.copy(s.pos).addScaledVector(s.right, (rand() - 0.5) * 6).addScaledVector(UP, 0.8), 2 + Math.round(3 * stage.intensity), 9 + 8 * stage.intensity, typed && k2 > 0.5 ? SPARK : CONFETTI, 1.1, 0.6, 14);
      if (st.keys % 4 === 0) emitFx('type', s.pos);
    }
    const i = idxOf(g, st.d), s = g.samples[i];
    const jit = k2 * (rand() - 0.5) * 0.8;
    caret.position.copy(s.pos).addScaledVector(s.right, jit); caret.position.y += surfY(g, i, 0) + 0.2;
    caret.rotation.set(0, Math.atan2(s.tangent.x, s.tangent.z), k2 * Math.sin(time * 23) * 0.06);
    const pop = 1 + 0.12 * Math.max(0, st.key / 0.13);
    caret.scale.set(1, pop, 1);
    caret.visible = true;
    const blink = typed ? 1.6 : 1.1 + 0.3 * Math.sin(time * 9);
    caretMat.color.copy(caretCol).multiplyScalar(blink).lerp(_c.setRGB(1, 1, 1), 0.25);
    _p.copy(caret.position).addScaledVector(UP, 25);
    labelAt(insertLabel, _p, _q.identity(), 15, 1.875); labelTint(insertLabel, caretCol, 1.3);

    // glyph tiles: rows ahead of the caret, brightest just ahead ("being typed")
    const row0 = Math.floor(st.d / TILE.step) + 1, tick = Math.floor(time * (8 + 10 * stage.intensity));
    for (let r = 0; r < TILE.rows; r++) {
      const rid = row0 + r, d = rid * TILE.step, ri = idxOf(g, d), rs = g.samples[ri];
      _z.copy(g.samples[idxOf(g, d + 2)].pos).sub(g.samples[idxOf(g, d - 2)].pos).normalize();
      _x.set(_z.z, 0, -_z.x).normalize(); _y.crossVectors(_z, _x);
      _q.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
      const near = focus ? Math.min(1, Math.max(0, (Math.hypot(focus.x - rs.pos.x, focus.z - rs.pos.z) - 14) / 26)) : 1; // dissolve near the camera
      const fade = (1 - r / TILE.rows) ** 1.3 * near;
      for (let l = 0; l < TILE.lanes; l++) {
        const n = r * TILE.lanes + l, lat = (l - (TILE.lanes - 1) / 2) * TILE.laneW;
        const sl = (surfY(g, ri, lat + 1) - surfY(g, ri, lat - 1)) / 2;
        _p.copy(rs.pos).addScaledVector(rs.right, lat); _p.y += surfY(g, ri, lat) + 0.12;
        _ql.setFromAxisAngle(_z.set(0, 0, 1), -Math.atan(sl));
        _s.setScalar(r === 0 ? 0.6 + 0.4 * hash(rid * 3.7 + l + tick) : 1);
        tiles.setMatrixAt(n, _m.compose(_p, _ql.premultiply(_q), _s));
        const on = hash(rid * 7.13 + l * 1.7 + tick * 0.31) > 0.3 + 0.35 * (r / TILE.rows) ? 1 : 0.18;
        tiles.setColorAt(n, _c.copy(caretCol).multiplyScalar(on * fade * (r < 2 ? 0.9 : 0.5)));
        tCell.array[n] = Math.floor(hash(rid * 13.1 + l * 5.3) * 16);
      }
    }
    tiles.instanceMatrix.needsUpdate = true; tiles.instanceColor.needsUpdate = true; tCell.needsUpdate = true;
  }
  function tri(out, k1, k2) { return out.copy(LAP_COL[0]).lerp(LAP_COL[1], k1).lerp(LAP_COL[2], k2); }

  const lastFocus = new THREE.Vector3(1e9, 0, 0), fDir = new THREE.Vector3(0, 0, 1), _fv = new THREE.Vector3();
  function updateGates(dt, time, focus, curV, stage) {
    if (focus) { // the player's smoothed travel direction: the stamp floats ahead of the kart, centred, whatever the road does
      if (lastFocus.x < 1e8) { _fv.subVectors(focus, lastFocus).setY(0); if (_fv.lengthSq() > 1e-4) fDir.lerp(_fv.normalize(), Math.min(1, dt * 6)).normalize(); }
      lastFocus.copy(focus);
    }
    for (const a of gates) {
      const e = tickVis(a, a.v === curV && segShown(a.seg), dt);
      if (e <= 0) { gateMesh.setMatrixAt(a.slot, ZERO); labels.setMatrixAt(a.label, ZERO); labels.setMatrixAt(a.stamp, ZERO); a.prev = 0; continue; }
      // karts through the arch light it; the player gets a stamp
      for (const k of known) if (k?.position && k.position.distanceToSquared(a.pos) < 324) a.glow = Math.max(a.glow, 0.55);
      if (focus) {
        _p.subVectors(focus, a.pos);
        const along = _p.dot(a.t), side = Math.abs(_p.dot(a.left));
        if (a.prev < 0 && along >= 0 && along < 12 && side < 24 && Math.abs(_p.y) < 16) {
          a.fail = rand() < 0.12 + 0.28 * stage.intensity ? 1 : 0;
          a.stampT = time; a.glow = 1;
          aCell.array[a.stamp] = a.fail ? A.LABEL.fail : A.LABEL.pass; aCell.needsUpdate = true;
          at(_p2, a, 0, 14, 26); // just ahead of the player, where the camera looks
          if (a.fail) burst(_p2, 46, 30, SPARK, 2.4, 0.8, 20, 0.2);
          else burst(_p2, 90, 22, CONFETTI, 1.8, 2.2, 7, 0.9);
          emitFx(a.fail ? 'gate-fail' : 'gate-pass', _p2);
        }
        a.prev = along;
      }
      a.glow = Math.max(0, a.glow - dt * 0.9);
      const failing = a.fail && time - a.stampT < 1.2;
      gateMesh.setMatrixAt(a.slot, _m.compose(a.pos, a.q, _s.set(e, e, e)));
      gateMesh.setColorAt(a.slot, failing && Math.floor(time * 12) % 2 ? SPARK[0] : _c.copy(LAP_COL[a.v % 3]).multiplyScalar(0.9 + 2.4 * a.glow));
      labelAt(a.label, at(_p, a, 0, A.GATE.labelY * e, -0.95), a.q, A.GATE.labelW * e, A.GATE.labelH * e); labelTint(a.label, _c.setRGB(1, 1, 1), 1 + 0.8 * a.glow);
      // the stamp rides along just ahead of the kart
      const st = time - a.stampT, sp = backOut(clamp01(st / 0.35)) * (1 - smooth(2.4, 3.0, st)); // big and lingering: readable at speed
      if (sp > 0.001) { _p.copy(focus ?? a.pos).addScaledVector(fDir, 32).addScaledVector(UP, 8 + st * 2); labelAt(a.stamp, _p, _q.identity(), 44 * sp, 5.5 * sp); labelTint(a.stamp, _c.setRGB(1, 1, 1), 1.15); }
      else labels.setMatrixAt(a.stamp, ZERO);
    }
    gateMesh.instanceMatrix.needsUpdate = true; gateMesh.instanceColor.needsUpdate = true;
  }

  function updateDuck(dt, time, focus, curV, stage, k2) {
    const spot = duckSpots[curV] ?? duckSpots.find(Boolean);
    if (!spot) { labels.setMatrixAt(duckLabel, ZERO); return; }
    if (duck.v !== curV) { // fly to this lap's spot (snap on the first frame)
      duck.from.copy(duck.v < 0 ? spot.pos : duck.pos); duck.fromYaw = duck.v < 0 ? spot.yaw : duck.yaw;
      duck.to.copy(spot.pos); duck.toYaw = spot.yaw; duck.t = duck.v < 0 ? 1 : 0; duck.v = curV; duck.near = false;
    }
    duck.t = Math.min(1, duck.t + dt / 4);
    const f = smooth(0, 1, duck.t);
    duck.pos.lerpVectors(duck.from, duck.to, f); duck.pos.y += Math.sin(f * Math.PI) * 90;
    let dy = duck.toYaw - duck.fromYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    duck.yaw = duck.fromYaw + dy * f + (duck.t < 1 ? Math.sin(duck.t * Math.PI * 2) * 0.6 : 0);
    const bob = Math.sin(time * (1.3 + 2 * k2)) * (1 + stage.intensity * 1.5);
    duckBody.position.copy(duck.pos); duckBody.position.y += bob;
    duckBody.rotation.set(Math.sin(time * 0.9) * 0.04, duck.yaw, Math.sin(time * 1.1 + 1) * 0.05 + k2 * Math.sin(time * 19) * 0.03);
    duckBody.scale.setScalar(DUCK_S);
    duckBody.updateMatrixWorld();
    // head turns to follow the player (clamped), quacks (nods) when the player first comes near
    _p.copy(duckGeo.neck).applyMatrix4(duckBody.matrixWorld);
    duckHead.position.copy(_p);
    let wantYaw = 0, wantPitch = 0;
    if (focus) {
      _p2.subVectors(focus, _p);
      const dist = _p2.length();
      wantYaw = Math.atan2(_p2.x, _p2.z) - duck.yaw; wantYaw = Math.atan2(Math.sin(wantYaw), Math.cos(wantYaw));
      wantYaw = Math.max(-1.2, Math.min(1.2, wantYaw)); wantPitch = Math.max(-0.5, Math.min(0.4, -Math.atan2(_p2.y, Math.hypot(_p2.x, _p2.z))));
      if (dist < 110 && !duck.near && duck.t >= 1) { duck.near = true; duck.quack = 1; emitFx('quack', _p); }
    }
    duck.headYaw += (wantYaw - duck.headYaw) * Math.min(1, dt * 3);
    duck.headPitch += (wantPitch - duck.headPitch) * Math.min(1, dt * 3);
    duck.quack = Math.max(0, duck.quack - dt * 1.5);
    const nod = Math.sin(duck.quack * Math.PI * 3) * 0.25 * duck.quack;
    duckHead.rotation.set(duck.headPitch + nod + k2 * Math.sin(time * 15) * 0.06, duck.yaw + duck.headYaw, duckBody.rotation.z, 'YXZ');
    duckHead.scale.setScalar(DUCK_S * (1 + duck.quack * 0.08));
    // speech bubble from lap 2
    const idx = stage.index | 0;
    if (idx >= 1 && duck.t >= 1) {
      aCell.array[duckLabel] = idx >= 2 ? A.LABEL.duck2 : A.LABEL.duck1; aCell.needsUpdate = true;
      const near = focus ? clamp01(1 - (focus.distanceTo(duck.pos) - 120) / 200) : 1, pop = backOut(near);
      labelAt(duckLabel, _p.copy(duck.pos).addScaledVector(UP, 56 * DUCK_S / 1.6 + bob), _q.identity(), 64 * pop, 8 * pop);
      labelTint(duckLabel, _c.setRGB(1, 1, 1), 1.05);
    } else labels.setMatrixAt(duckLabel, ZERO);
  }

  function updateLoops(dt, time, curV, stage, k2) {
    loops.forEach((a, v) => {
      if (!a) { for (let k = 0; k < PILLS; k++) loopMesh.setMatrixAt(v * PILLS + k, ZERO); return; }
      const e = tickVis(a, v === curV && segShown(a.seg), dt);
      if (e <= 0) { for (let k = 0; k < PILLS; k++) loopMesh.setMatrixAt(v * PILLS + k, ZERO); labels.setMatrixAt(a.label, ZERO); return; }
      a.spin += dt * (0.25 + 0.9 * stage.intensity + 0.8 * k2);
      a.chase += dt * (0.7 + 1.6 * stage.intensity + 1.5 * k2);
      const R = 25 * e;
      for (let k = 0; k < PILLS; k++) {
        const th = (k / PILLS) * Math.PI * 2 + a.spin, b = (1 - (((k / PILLS - a.chase) % 1) + 1) % 1) ** 2.2;
        at(_p, a, 0, 7, 0).addScaledVector(a.left, Math.cos(th) * R).addScaledVector(UP, Math.sin(th) * R);
        _ql.setFromAxisAngle(_z.set(0, 0, 1), th + Math.PI / 2);
        const sc = e * (0.7 + 0.5 * b);
        loopMesh.setMatrixAt(v * PILLS + k, _m.compose(_p, _q.copy(a.q).multiply(_ql), _s.set(sc, sc, sc)));
        loopMesh.setColorAt(v * PILLS + k, _c.setHSL((0.5 + v * 0.27 + k / PILLS * 0.25 + time * 0.05) % 1, 1, 0.5).multiplyScalar(0.3 + 1.3 * b));
      }
      labelAt(a.label, at(_p, a, 0, 7 + R + 6 + Math.sin(time * 2) * 0.6, 0), a.q, 30 * e, 3.75 * e);
      labelTint(a.label, _c.setRGB(1, 1, 1), 1 + 0.3 * Math.sin(time * 4));
    });
    loopMesh.instanceMatrix.needsUpdate = true; loopMesh.instanceColor.needsUpdate = true;
  }

  function updateCanyon(dt, time, curV, stage, k1, k2) {
    for (const p of plan) if (p.canyon) p.canyon.e = tickVis(p.canyon, p.canyon.v === curV && segShown(p.canyon.seg), dt);
    const shake = k2, sway = k1 * (1 - k2);
    for (const s of slabs) {
      const e = s.a.e;
      if (e <= 0) { slabMesh.setMatrixAt(s.slot, ZERO); labels.setMatrixAt(s.label, ZERO); continue; }
      const h = s.row * (A.SLAB.h + 0.3) - 3 + A.SLAB.h / 2, rise = clamp01(e * 1.6 - s.row * 0.09);
      const wob = shake * (0.25 + s.row * 0.09) * Math.sin(time * 17 + s.ph) + sway * 0.15 * s.row * Math.sin(time * 1.4 + s.ph);
      at(_p, s.a, s.lat + wob * s.side, h * rise - (1 - rise) * 30, s.along);
      if (shake > 0 && s.top) _p.y += Math.abs(Math.sin(time * 9 + s.ph)) * 1.2 * shake;
      _ql.setFromEuler(_e.set(0, s.yaw + shake * 0.06 * Math.sin(time * 13 + s.ph), wob * 0.05));
      _q.copy(s.a.q).multiply(_ql);
      slabMesh.setMatrixAt(s.slot, _m.compose(_p, _q, _s.setScalar(rise)));
      // the frame text on the road-facing side
      const sg = s.lat > 0 ? 1 : -1; // local +x = driver's left, so the road lies along local +x * sign(lat)
      _p2.set(sg, 0, 0).applyQuaternion(_q);
      _p.addScaledVector(_p2, A.SLAB.d / 2 + 0.06);
      _ql.setFromAxisAngle(UP, sg * Math.PI / 2);
      labelAt(s.label, _p, _q.multiply(_ql), (A.SLAB.w - 0.8) * rise, (A.SLAB.w - 0.8) / 8 * rise);
      labelTint(s.label, _c.setRGB(1, 1, 1), s.top ? 1.2 + 0.4 * shake * (Math.floor(time * 8) % 2) : 1);
    }
    slabMesh.instanceMatrix.needsUpdate = true;
  }

  function updateCrews(dt, time, focus, curV, stage) {
    const rate = 4 + 6 * stage.intensity;
    for (const a of crews) {
      const e = tickVis(a, a.v === curV && segShown(a.seg), dt);
      const sl = a.slot;
      if (e <= 0) { platMesh.setMatrixAt(sl, ZERO); brickMesh.setMatrixAt(sl * 2, ZERO); brickMesh.setMatrixAt(sl * 2 + 1, ZERO); continue; }
      at(_p, a, a.lat, 13 + Math.sin(time * 0.9 + a.ph) * 0.8 - (1 - e) * 20, 0); // raised over the rail: in view from a distance
      _q.copy(a.q).multiply(_ql.setFromAxisAngle(UP, a.face));
      _m2.compose(_p, _q, _s.setScalar(e)); // platform frame (+z toward the road)
      platMesh.setMatrixAt(sl, _m2);
      const near = focus ? focus.distanceTo(_p) < 75 : false;
      a.wave += ((near ? 1 : 0) - a.wave) * Math.min(1, dt * 4);
      // hammer beat: the brick squashes and sparks on each hit
      const beat = (time * rate * 0.5 + a.ph) % 1, hit = beat < 0.15;
      _p2.set(-4, 2.0 + 0.9, 3.2);
      _m.compose(_p2, _ql.identity(), _s.set(1 + (hit ? 0.25 : 0), hit ? 0.7 : 1, 1));
      brickMesh.setMatrixAt(sl * 2, _m.premultiply(_m2));
      if (hit && near && Math.floor((time * rate * 0.5 + a.ph)) !== a.lastHit) {
        a.lastHit = Math.floor(time * rate * 0.5 + a.ph);
        burst(_p2.applyMatrix4(_m2), 5, 8, SYNTAX, 1.0, 0.5, 14);
      }
      // the carrier walks back and forth with a brick overhead
      const walk = Math.sin(time * 0.8 + a.ph), dir = Math.cos(time * 0.8 + a.ph) >= 0 ? 1 : -1;
      for (let r = 0; r < 3; r++) {
        const ch = a.chars[r], m = mascots[ch], used = charUsed[a.v].get(ch);
        if (!used || used[0] !== a || used[1] !== r) continue;
        const sc = mScale[ch];
        let lx = 0, lz = 0, yaw = 0, pitch = 0, hop = 0;
        if (r === 0) { lx = -4; lz = 0.6; pitch = beat < 0.5 ? 0.45 * Math.sin(beat * 2 * Math.PI) : 0; }
        else if (r === 1) { lx = 2.5 + walk * 4; lz = -3; yaw = dir * Math.PI / 2; hop = Math.abs(Math.sin(time * 6 + a.ph)) * 0.4; }
        else { lx = 4.5; lz = 3; yaw = a.wave * Math.sin(time * 10) * 0.5; hop = a.wave * Math.abs(Math.sin(time * 8)) * 1.6; }
        _p2.set(lx, 1.95 + hop, lz);
        _ql.setFromEuler(_e.set(pitch, yaw, 0, 'YXZ'));
        _m.compose(_p2, _ql, _s.setScalar(sc)).premultiply(_m2);
        m.setMatrixAt(a.v, _m); m.instanceMatrix.needsUpdate = true;
        if (r === 1) {
          _p2.set(lx, 1.95 + hop + sc * 0.85 + 1.1, lz);
          _m.compose(_p2, _ql.identity(), _s.setScalar(1)).premultiply(_m2);
          brickMesh.setMatrixAt(sl * 2 + 1, _m);
        }
      }
    }
    for (const a of crews) if (a.vis <= 0) for (let r = 0; r < 3; r++) {
      const ch = a.chars[r], used = charUsed[a.v].get(ch);
      if (used && used[0] === a && used[1] === r) { mascots[ch].setMatrixAt(a.v, ZERO); mascots[ch].instanceMatrix.needsUpdate = true; }
    }
    platMesh.instanceMatrix.needsUpdate = true; brickMesh.instanceMatrix.needsUpdate = true;
  }

  function updateBreakpoints(dt, time, focus, curV, stage, k2) {
    for (const a of bps) {
      const e = tickVis(a, a.v === curV && segShown(a.seg), dt);
      if (e <= 0) { bpMesh.setMatrixAt(a.slot, ZERO); labels.setMatrixAt(a.label, ZERO); continue; }
      at(_p, a, a.lat, 9 + Math.sin(time * 1.7 + a.slot) * 0.6, 0);
      const near = focus ? focus.distanceTo(_p) < 40 : false;
      if (near && !a.near) { a.pulse = 1; emitFx('breakpoint', _p); }
      a.near = near;
      a.pulse = Math.max(0, a.pulse - dt * 0.8);
      const blink = k2 > 0.5 ? (Math.floor(time * 6 + a.slot) % 2 ? 1.4 : 0.6) : 1;
      const sc = e * (1 + 0.45 * a.pulse * Math.abs(Math.sin(a.pulse * 14)) + 0.06 * Math.sin(time * 3));
      bpMesh.setMatrixAt(a.slot, _m.compose(_p, a.q, _s.setScalar(sc)));
      bpMesh.setColorAt(a.slot, _c.setRGB(1, 1, 1).multiplyScalar(blink * (1 + 2.2 * a.pulse)));
      const lp = e * (0.75 + 0.25 * backOut(a.pulse > 0 ? 1 : a.vis));
      _p.y += 7.5 + a.pulse * 2;
      labelAt(a.label, _p, a.q, 26 * lp, 3.25 * lp);
      labelTint(a.label, _c.setRGB(1, 1, 1), 1 + 1.2 * a.pulse);
    }
    bpMesh.instanceMatrix.needsUpdate = true; bpMesh.instanceColor.needsUpdate = true;
  }

  function updateBugs(dt, time, focus, curV, stage) {
    for (const b of bugs) {
      const want = b.v === curV && segShown(b.seg);
      const e = tickVis(b, want, dt);
      if (e <= 0) { bugMesh.setMatrixAt(b.slot, ZERO); continue; }
      // stop-and-go scuttle along the rail
      const ph = time * b.speed * (1 + stage.intensity) + b.ph, run = ph + 0.35 * Math.sin(ph * 2);
      const off = Math.sin(run) * 6, vel = Math.cos(run);
      const g = b.g, i = idxOf(g, b.d + off), s = g.samples[i], lat = b.side * 18.9;
      _p.copy(s.pos).addScaledVector(s.right, lat); _p.y += surfY(g, i, lat) + 1.15;
      const near = focus ? (focus.x - _p.x) ** 2 + (focus.z - _p.z) ** 2 < 100 && Math.abs(focus.y - _p.y) < 8 : false;
      b.hide += ((near ? 1 : 0) - b.hide) * Math.min(1, dt * 10);
      _p.addScaledVector(s.right, b.side * b.hide * 1.6); _p.y -= b.hide * 2.4;
      _ql.setFromAxisAngle(UP, Math.atan2(s.tangent.x, s.tangent.z) + (vel < 0 ? Math.PI : 0) + Math.sin(time * 30 + b.ph) * 0.12 * Math.abs(vel));
      bugMesh.setMatrixAt(b.slot, _m.compose(_p, _ql, _s.setScalar(2.4 * e * (1 - 0.4 * b.hide))));
    }
    bugMesh.instanceMatrix.needsUpdate = true;
  }

  function updateDiff(time) {
    for (const s of diffSegs) {
      const shown = segShown(s.name);
      if (shown !== s.shown) { s.shown = shown; s.dirty = true; }
      if (s.state === 'in' || s.state === 'peel') s.dirty = true;
      if (!s.dirty) continue;
      s.dirty = false;
      const mesh = s.plus ? plusMesh : minusMesh, t = time - s.t0, n = s.spots.length;
      // blocks snap in while their segment assembles, stay while it is shown and peel off when it retires
      const visible = s.state === 'in' || s.state === 'peel' || (s.state === 'shown' && shown);
      let busy = false;
      s.spots.forEach((p, k) => {
        if (!visible) { mesh.setMatrixAt(p.slot, ZERO); return; }
        let y = 0, sc = 1, spin = 0, outw = 0;
        if (s.state === 'in') {
          const x = (t - 0.3 - (k / n) * 2.4) / 0.4;
          sc = backOut(clamp01(x)); y = (1 - clamp01(x)) * 14; busy ||= x < 1;
        } else if (s.state === 'peel') {
          const x = (t - (k / n) * 1.6) / 1.8;
          if (x > 0) { const c = clamp01(x); outw = c * 18; y = c * 10 - c * c * 26; spin = c * 9; sc = 1 - c; }
          busy ||= x < 1;
        }
        _p.copy(p.pos).addScaledVector(p.out, outw); _p.y += y;
        _ql.setFromEuler(_e.set(spin, p.yaw + spin * 0.7, spin * 0.4));
        mesh.setMatrixAt(p.slot, sc > 0.001 ? _m.compose(_p, _ql, _s.setScalar(sc * 0.95)) : ZERO);
      });
      if (!busy) { if (s.state === 'in') s.state = 'shown'; else if (s.state === 'peel') s.state = 'hidden'; }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  const mats = { gate: gateMesh.material, plus: plusMesh.material, minus: minusMesh.material, loop: loopMesh.material };
  const where = (a, kind) => a && { kind, segment: a.seg, d: Math.round(a.sd), lat: a.lat ?? 0 };
  return {
    // placements per variant (for tests and screenshots)
    info: plan.map((p) => [where(p.canyon, 'canyon'), where(p.loop, 'loop'), where(p.duck, 'duck'), ...p.gates.map((a) => where(a, 'gate')),
      ...p.bps.map((a) => where(a, 'breakpoint')), ...p.crews.map((a) => where(a, 'crew'))].filter(Boolean)),
    update(dt, time, focusPos, stage) {
      if (!alive) return;
      dt = Math.min(0.1, Math.max(0, dt || 0)); clock = time;
      stage = stage ?? { lap: 1, index: 0, blend: 0, intensity: 0 };
      const k1 = clamp01(stage.blend), k2 = clamp01(stage.blend - 1);
      const curV = Math.min(NV - 1, Math.max(0, routeForLap(Math.max(1, stage.lap | 0)) | 0));
      const focus = focusPos && Number.isFinite(focusPos.x) ? focusPos : null;
      tri(lapCol, k1, k2);
      mats.plus.emissiveIntensity = mats.minus.emissiveIntensity = 0.6 + 0.3 * Math.sin(time * 3);
      mats.gate.emissiveIntensity = 0.4 + 0.15 * stage.intensity;
      updateCaret(dt, time, focus, stage, k1, k2);
      updateGates(dt, time, focus, curV, stage);
      updateDuck(dt, time, focus, curV, stage, k2);
      updateLoops(dt, time, curV, stage, k2);
      updateCanyon(dt, time, curV, stage, k1, k2);
      updateCrews(dt, time, focus, curV, stage);
      updateBreakpoints(dt, time, focus, curV, stage, k2);
      updateBugs(dt, time, focus, curV, stage);
      updateDiff(time);
      tickParticles(dt);
      labels.instanceMatrix.needsUpdate = true; labels.instanceColor.needsUpdate = true;
    },
    dispose() {
      if (!alive) return;
      alive = false;
      offs.forEach((off) => off());
      known.clear();
      const geos = new Set(), materials = new Set();
      for (const m of meshes) {
        scene.remove(m);
        geos.add(m.geometry); materials.add(m.material);
        if (m.isInstancedMesh) m.dispose();
      }
      geos.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      meshes.length = 0;
    },
  };
}
