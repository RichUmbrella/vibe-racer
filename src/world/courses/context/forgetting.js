// The Context Window, forgetting: drives every route segment's root from the route events, the lap-3 compaction
// moment and the course hazards.
// - Summary segments start hidden; `segment-ready` assembles them over ~3 s (message-bubble tiles fly in from the void
//   and click into place, a glow sweep runs along the road, a "TL;DR" flash), then the real root appears.
// - Original segments glitch (scanline / offset-block overlay, flicker) once their last lap is running; on
//   `segment-retired` they crumble (tiles break off and fall into the void with particles) over ~3 s, but only once no
//   known kart whose variant drives the segment is still on it. `route-reset` snaps everything back.
// - Stage index 2: "Compacting conversation…" flash, shockwave ring, tower particle burst, screen-space glitch bands
//   (an inside-out sphere around the focus: the camera is never moved).
// - Hazards (hazards.js format, one live array, `segment` set): lap 1 none, lap 2 up to 6 (corrupted tiles = spin,
//   glitch blocks = block), lap 3 up to 12 (+ token storms = push sweeping across the road). Slots sit inside
//   ctx.hazardLanes >= SLOT_GAP apart and each feature leaves a clear lane. Hallucinated road pieces flicker in the
//   void on lap 3 (visual only, >= 45 units from any road sample).
// window.__forceStage (number) overrides index and blend. Audio: `course-audio {id: 'context', levels}` plus
// `context-fx {kind: 'assemble'|'crumble'|'compact', position}` one-shots.
// Draw calls: tiles, overlay ribbon, particles, hallucinations, corrupted tiles, glitch blocks, flash, ring, TL;DR = 9.
import * as THREE from 'three';
import { bus } from '../../../bus.js';

const SLOTS = 3, PER = 300, TILE_MAX = SLOTS * PER;
const PART_MAX = 3000, HALLU = 10, MAX_SEG = 24;
const SLOT_GAP = 40, LANE_MARGIN = 10;
const LAND = 2.6, ASM_END = 3.1, CRUMBLE_END = 3.4, COMPACT_T = 2.6;
const HIDDEN = 0, SHOWN = 1, ASSEMBLING = 2, CRUMBLING = 3, RETIRING = 4;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hash = (k) => { const s = Math.sin(k * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); };
const rnd = (a, b) => a + Math.random() * (b - a);

const POINT_VS = /* glsl */`
  uniform float uHalfH; attribute vec3 aColor; attribute float aSize; attribute float aAlpha;
  varying vec3 vColor; varying float vAlpha;
  void main(){
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = min(aSize * projectionMatrix[1][1] * uHalfH / max(-mv.z, 0.05), 256.0);
    vColor = aColor; vAlpha = aAlpha * smoothstep(0.6, 3.0, -mv.z);
  }`;
const POINT_FS = /* glsl */`
  varying vec3 vColor; varying float vAlpha;
  void main(){
    vec2 p = abs(gl_PointCoord * 2.0 - 1.0);
    float a = (1.0 - smoothstep(0.55, 1.0, max(p.x, p.y))) * vAlpha; // square-ish token glyphs
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor, a);
  }`;
// road overlay: per-segment glitch (uGlitch) and assemble sweep (uSweep, < 0 = off), looked up in the vertex shader
const RIBBON_VS = /* glsl */`
  attribute float aSeg; attribute float aT; attribute float aLat;
  uniform float uGlitch[${MAX_SEG}]; uniform float uSweep[${MAX_SEG}];
  varying float vT; varying float vLat; varying float vG; varying float vS;
  void main(){
    int k = int(aSeg + 0.5);
    vG = uGlitch[k]; vS = uSweep[k]; vT = aT; vLat = aLat;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const RIBBON_FS = /* glsl */`
  uniform float uTime; varying float vT; varying float vLat; varying float vG; varying float vS;
  float h(float n){ return fract(sin(n) * 43758.5453); }
  void main(){
    float a = 0.0; vec3 col = vec3(0.0);
    if (vG > 0.001) {
      float band = floor(vT * 160.0), tick = floor(uTime * 14.0);
      float x = vLat + (h(band + tick) - 0.5) * 0.8 * vG; // offset glitch: rows slide sideways
      float blockOn = step(1.0 - 0.5 * vG, h(band * 7.13 + tick * 1.7)) * step(abs(x), 0.95) * step(0.3, fract(x * 3.0 + tick * 0.37));
      float scan = 0.5 + 0.5 * sin(gl_FragCoord.y * 2.2 + uTime * 30.0);
      float flick = step(0.25, h(tick * 3.7));
      col = mix(vec3(1.0, 0.15, 0.85), vec3(0.15, 1.0, 1.0), step(0.5, h(band * 3.1 + tick))) * 1.6;
      a = vG * (0.12 * scan * flick + 0.75 * blockOn);
    }
    if (vS >= 0.0) {
      float behind = step(vT, vS);
      float s = exp(-pow((vT - vS) * 25.0, 2.0)) + behind * (0.18 * (1.0 - abs(vLat)) + 0.6 * smoothstep(0.75, 1.0, abs(vLat)));
      col += vec3(0.5, 0.85, 1.0) * s * 2.0; a = max(a, min(1.0, s));
    }
    if (a < 0.004) discard;
    gl_FragColor = vec4(col, a);
  }`;
// compaction: an inside-out sphere around the focus = a screen-wide flash plus glitch bands in screen space
const FLASH_FS = /* glsl */`
  uniform float uFlash; uniform float uDist; uniform float uTime;
  float h(float n){ return fract(sin(n) * 43758.5453); }
  void main(){
    float band = floor(gl_FragCoord.y / 14.0), tick = floor(uTime * 30.0);
    float g = uDist * step(0.78, h(band * 91.7 + tick * 13.1));
    float scan = uDist * 0.08 * (0.5 + 0.5 * sin(gl_FragCoord.y * 1.4 + uTime * 60.0));
    vec3 c = vec3(0.75, 0.82, 1.0) * uFlash
      + vec3(1.0, 0.2, 0.9) * g * 0.35 * (0.5 + 0.5 * sin(gl_FragCoord.x * 0.05 + band + uTime * 50.0))
      + vec3(0.2, 0.9, 1.0) * g * 0.2 * step(0.5, h(band + tick)) + vec3(scan);
    gl_FragColor = vec4(c, 1.0);
  }`;

function createParticles(max) {
  const pos = new Float32Array(max * 3), col = new Float32Array(max * 3), vel = new Float32Array(max * 3);
  const size = new Float32Array(max), alpha = new Float32Array(max), life = new Float32Array(max), maxLife = new Float32Array(max);
  const grav = new Float32Array(max);
  const geo = new THREE.BufferGeometry();
  const attrs = [['position', pos, 3], ['aColor', col, 3], ['aSize', size, 1], ['aAlpha', alpha, 1]]
    .map(([n, arr, k]) => { const a = new THREE.BufferAttribute(arr, k).setUsage(THREE.DynamicDrawUsage); geo.setAttribute(n, a); return a; });
  geo.setDrawRange(0, 0);
  const uHalfH = { value: 400 };
  const mat = new THREE.ShaderMaterial({ uniforms: { uHalfH }, vertexShader: POINT_VS, fragmentShader: POINT_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false; points.renderOrder = 6;
  points.onBeforeRender = (r) => { uHalfH.value = r.getDrawingBufferSize(_v2).y * 0.5; };
  const P = {
    points, count: 0, max,
    // emit() reads a = [x, y, z, vx, vy, vz, life, size, r, g, b, gravity] (no boxed call arguments)
    a: new Float64Array(12),
    emit() {
      if (P.count >= max) return;
      const A = P.a, i = P.count++, i3 = i * 3;
      pos[i3] = A[0]; pos[i3 + 1] = A[1]; pos[i3 + 2] = A[2]; vel[i3] = A[3]; vel[i3 + 1] = A[4]; vel[i3 + 2] = A[5];
      life[i] = maxLife[i] = A[6]; size[i] = A[7]; col[i3] = A[8]; col[i3 + 1] = A[9]; col[i3 + 2] = A[10]; grav[i] = A[11]; alpha[i] = 1;
    },
    update(dt) {
      let i = 0;
      while (i < P.count) {
        life[i] -= dt;
        if (life[i] <= 0) {
          const j = --P.count;
          if (i < j) {
            for (let k = 0; k < 3; k++) { pos[i * 3 + k] = pos[j * 3 + k]; vel[i * 3 + k] = vel[j * 3 + k]; col[i * 3 + k] = col[j * 3 + k]; }
            size[i] = size[j]; life[i] = life[j]; maxLife[i] = maxLife[j]; grav[i] = grav[j]; alpha[i] = alpha[j];
          }
          continue;
        }
        const i3 = i * 3;
        vel[i3 + 1] -= grav[i] * dt;
        pos[i3] += vel[i3] * dt; pos[i3 + 1] += vel[i3 + 1] * dt; pos[i3 + 2] += vel[i3 + 2] * dt;
        alpha[i] = Math.min(1, (life[i] / maxLife[i]) * 2);
        i++;
      }
      geo.setDrawRange(0, P.count);
      for (const a of attrs) a.needsUpdate = true;
    },
    clear() { P.count = 0; geo.setDrawRange(0, 0); },
  };
  return P;
}

// world position of a set-piece description: an Object3D, { position | center }, or { segment, d0, d1 }
function placeOf(o, segs, fallback) {
  if (!o) return fallback.clone();
  if (o.isObject3D) return o.getWorldPosition(new THREE.Vector3());
  const p = o.position ?? o.center;
  if (p) return new THREE.Vector3(p.x ?? p[0], p.y ?? p[1], p.z ?? p[2]);
  const s = o.segment != null && segs[o.segment];
  if (s) return s.S[Math.min(s.S.length - 1, Math.round((((o.d0 ?? 0) + (o.d1 ?? o.d0 ?? 0)) / 2 / s.len) * (s.S.length - 1)))].pos.clone();
  return fallback.clone();
}

export function createForgetting(scene, renderer, ctx) {
  const graph = ctx.graph, lanes = ctx.hazardLanes ?? [];
  const variantSets = (graph?.variants ?? []).map((v) => new Set(v));
  const added = [];
  const add = (o) => { scene.add(o); added.push(o); return o; };

  // ---- segments
  const segs = {};
  const list = Object.keys(ctx.segments).slice(0, MAX_SEG).map((name, k) => {
    const src = ctx.segments[name], S = src.samples, len = src.length;
    const nAlong = Math.max(1, Math.min(PER / 4, Math.floor(len / 4.5))), n = nAlong * 4;
    const tiles = new Float32Array(n * 5); // x, y, z, yaw, along 0..1
    for (let j = 0; j < nAlong; j++) {
      const f = (j + 0.5) / nAlong, s = S[Math.min(S.length - 1, Math.round(f * (S.length - 1)))];
      for (let c = 0; c < 4; c++) {
        const lat = -9 + 6 * c, o = (j * 4 + c) * 5;
        tiles[o] = s.pos.x + s.right.x * lat; tiles[o + 1] = s.pos.y + 0.05; tiles[o + 2] = s.pos.z + s.right.z * lat;
        tiles[o + 3] = Math.atan2(s.tangent.x, s.tangent.z); tiles[o + 4] = f;
      }
    }
    const seg = {
      name, k, root: src.root, role: src.role, S, len, tiles, n, state: SHOWN, t: 0, slot: -1, glitch: 0, sweep: -1,
      mid: S[Math.floor(S.length / 2)].pos.clone(),
    };
    segs[name] = seg;
    return seg;
  });
  const fallbackPos = list.length ? list[0].mid : new THREE.Vector3();
  const towerPos = placeOf(ctx.tower, segs, fallbackPos);
  if (ctx.tower?.height && !ctx.tower.isObject3D) towerPos.y += ctx.tower.height * 0.6;
  const bridgePos = ctx.bridge ? placeOf(ctx.bridge, segs, fallbackPos) : null;

  // ---- tiles (message bubbles assembling / road tiles crumbling), SLOTS concurrent animations of PER instances
  const tileMesh = add(new THREE.InstancedMesh(new THREE.BoxGeometry(5.6, 0.7, 4.2), new THREE.MeshBasicMaterial({ toneMapped: false }), TILE_MAX));
  tileMesh.frustumCulled = false; tileMesh.visible = false;
  const off = new Float32Array(TILE_MAX * 3), spin = new Float32Array(TILE_MAX * 3), flag = new Uint8Array(TILE_MAX);
  const slotSeg = [null, null, null];
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < TILE_MAX; i++) { tileMesh.setMatrixAt(i, ZERO); tileMesh.setColorAt(i, _c.setRGB(1, 1, 1)); }
  const BUBBLE = [[0.3, 1.1, 1.6], [0.35, 1.5, 0.6], [1.5, 1.2, 0.35]]; // editor panels: cyan, diff green, summary gold

  function freeSlot(seg) {
    if (seg.slot < 0) return;
    for (let j = 0; j < PER; j++) tileMesh.setMatrixAt(seg.slot * PER + j, ZERO);
    tileMesh.instanceMatrix.needsUpdate = true;
    slotSeg[seg.slot] = null; seg.slot = -1;
  }
  function takeSlot(seg) {
    for (let s = 0; s < SLOTS; s++) if (!slotSeg[s]) { slotSeg[s] = seg; seg.slot = s; return s; }
    return -1;
  }
  function setState(seg, st) {
    freeSlot(seg);
    seg.state = st; seg.t = 0; seg.sweep = -1;
    if (seg.root) seg.root.visible = st !== HIDDEN && st !== CRUMBLING && st !== ASSEMBLING;
  }
  function startAssemble(seg) {
    if (seg.state === SHOWN || seg.state === ASSEMBLING) return;
    setState(seg, ASSEMBLING);
    const s = takeSlot(seg);
    if (s < 0) { setState(seg, SHOWN); return; }
    for (let j = 0; j < seg.n; j++) { // fly in from the void: out, up or below
      const i = s * PER + j, a = rnd(0, Math.PI * 2), r = rnd(40, 90);
      off[i * 3] = Math.cos(a) * r; off[i * 3 + 1] = rnd(-50, 40); off[i * 3 + 2] = Math.sin(a) * r;
      spin[i * 3] = rnd(-6, 6); spin[i * 3 + 1] = rnd(-6, 6); spin[i * 3 + 2] = rnd(-6, 6);
      flag[i] = 0;
      const b = BUBBLE[(j * 7 + (j >> 2)) % 3]; tileMesh.setColorAt(i, _c.setRGB(b[0], b[1], b[2]));
    }
    tileMesh.instanceColor.needsUpdate = true;
    bus.emit('context-fx', { kind: 'assemble', position: seg.mid });
  }
  function startCrumble(seg) {
    setState(seg, CRUMBLING);
    const s = takeSlot(seg);
    if (s < 0) { setState(seg, HIDDEN); return; }
    for (let j = 0; j < seg.n; j++) {
      const i = s * PER + j;
      off[i * 3] = rnd(-4, 4); off[i * 3 + 1] = rnd(1, 6); off[i * 3 + 2] = rnd(-4, 4);
      spin[i * 3] = rnd(-3, 3); spin[i * 3 + 1] = rnd(-3, 3); spin[i * 3 + 2] = rnd(-3, 3);
      flag[i] = 0;
    }
    bus.emit('context-fx', { kind: 'crumble', position: seg.mid });
  }

  // ---- kart safety: karts seen on the bus, so nothing is hidden under a kart whose variant drives that segment
  const known = new Set();
  const seen = (e) => { if (e?.kart) known.add(e.kart); if (e?.a) known.add(e.a); if (e?.b) known.add(e.b); };
  function kartOn(seg) {
    for (const k of known) {
      const vs = variantSets[k.route ?? 0];
      if (vs && !vs.has(seg.name)) continue;
      const p = k.position; if (!p) continue;
      for (let i = 0; i < seg.S.length; i += 3) {
        const q = seg.S[i].pos, dx = p.x - q.x, dz = p.z - q.z;
        if (dx * dx + dz * dz < 784 && Math.abs(p.y - q.y) < 10) return true;
      }
    }
    return false;
  }

  // ---- overlay ribbon (glitch + assemble sweep) over every segment: one draw call
  const uGlitch = { value: new Float32Array(MAX_SEG) }, uSweep = { value: new Float32Array(MAX_SEG).fill(-1) }, uTime = { value: 0 };
  const ribbon = add(new THREE.Mesh(ribbonGeometry(), new THREE.ShaderMaterial({ uniforms: { uGlitch, uSweep, uTime }, vertexShader: RIBBON_VS, fragmentShader: RIBBON_FS,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })));
  ribbon.frustumCulled = false; ribbon.renderOrder = 4;
  function ribbonGeometry() {
    const P = [], A = [], T = [], L = [], I = [];
    for (const seg of list) {
      const S = seg.S, st = Math.max(1, Math.round(S.length / Math.max(2, seg.len / 2))), base = P.length / 3;
      let rows = 0;
      for (let i = 0; i < S.length; i += st) {
        const s = S[i];
        for (const lat of [-12.4, 12.4]) { P.push(s.pos.x + s.right.x * lat, s.pos.y + 0.07, s.pos.z + s.right.z * lat); A.push(seg.k); T.push(i / (S.length - 1 || 1)); L.push(lat / 12.4); }
        if (rows > 0) { const b = base + (rows - 1) * 2; I.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
        rows++;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('aSeg', new THREE.Float32BufferAttribute(A, 1));
    g.setAttribute('aT', new THREE.Float32BufferAttribute(T, 1));
    g.setAttribute('aLat', new THREE.Float32BufferAttribute(L, 1));
    g.setIndex(I);
    return g;
  }

  // ---- particles
  const parts = createParticles(PART_MAX);
  add(parts.points);
  const PA = parts.a;
  function spark(x, y, z, vx, vy, vz, life, size, r, g, b, grav) {
    PA[0] = x; PA[1] = y; PA[2] = z; PA[3] = vx; PA[4] = vy; PA[5] = vz; PA[6] = life; PA[7] = size; PA[8] = r; PA[9] = g; PA[10] = b; PA[11] = grav;
    parts.emit();
  }

  // ---- TL;DR flash
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
  const c2 = cv.getContext('2d');
  if (c2) {
    c2.fillStyle = 'rgba(20,26,70,0.85)'; c2.beginPath(); c2.roundRect?.(8, 18, 240, 96, 22); c2.fill();
    c2.strokeStyle = '#ffc35a'; c2.lineWidth = 6; c2.stroke();
    c2.font = 'bold 72px ui-monospace, Menlo, Consolas, monospace'; c2.textAlign = 'center'; c2.textBaseline = 'middle';
    c2.shadowColor = '#ffc35a'; c2.shadowBlur = 16; c2.fillStyle = '#fff4d6'; c2.fillText('TL;DR', 128, 68);
  }
  const tldrTex = new THREE.CanvasTexture(cv);
  tldrTex.colorSpace = THREE.SRGBColorSpace; tldrTex.anisotropy = 8;
  const tldr = add(new THREE.Sprite(new THREE.SpriteMaterial({ map: tldrTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })));
  tldr.visible = false; tldr.renderOrder = 7;
  let tldrSeg = null, tldrT = 0;

  // ---- compaction: flash sphere around the focus + shockwave ring from the tower
  const uFlash = { value: 0 }, uDist = { value: 0 };
  const flash = add(new THREE.Mesh(new THREE.SphereGeometry(40, 16, 10), new THREE.ShaderMaterial({ uniforms: { uFlash, uDist, uTime },
    vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: FLASH_FS,
    side: THREE.BackSide, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending })));
  flash.visible = false; flash.renderOrder = 999; flash.frustumCulled = false;
  const ring = add(new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 96).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x9fe6ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })));
  ring.visible = false; ring.position.copy(towerPos); ring.frustumCulled = false;
  let compactT = -1;

  // ---- hallucinated road pieces in the void (lap 3, visual only)
  const bounds = ctx.bounds ?? new THREE.Box3().setFromPoints(list.flatMap((s) => s.S.map((x) => x.pos)));
  const hallu = add(new THREE.InstancedMesh(new THREE.BoxGeometry(22, 0.6, 26), new THREE.MeshBasicMaterial({ color: 0xff50e0, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), HALLU));
  hallu.visible = false; hallu.frustumCulled = false;
  const halluPos = [];
  for (let a = 0; a < 400 && halluPos.length < HALLU; a++) {
    const p = new THREE.Vector3(
      THREE.MathUtils.lerp(bounds.min.x - 60, bounds.max.x + 60, hash(a * 3.1)),
      THREE.MathUtils.lerp(bounds.min.y, bounds.max.y + 20, hash(a * 5.7)),
      THREE.MathUtils.lerp(bounds.min.z - 60, bounds.max.z + 60, hash(a * 7.3)));
    let ok = true;
    for (const seg of list) { for (let i = 0; i < seg.S.length && ok; i += 3) if (seg.S[i].pos.distanceToSquared(p) < 45 * 45) ok = false; if (!ok) break; }
    if (ok) halluPos.push({ p, yaw: hash(a * 9.1) * Math.PI * 2, tilt: (hash(a * 2.3) - 0.5) * 0.4, on: 0 });
  }
  hallu.count = halluPos.length;

  // ---- hazards: slots inside hazardLanes, spread by max-min distance
  const cands = [];
  for (const l of lanes) {
    const seg = segs[l.segment]; if (!seg) continue;
    for (let d = l.d0 + LANE_MARGIN; d <= l.d1 - LANE_MARGIN; d += 3) {
      const s = seg.S[Math.min(seg.S.length - 1, Math.round((d / seg.len) * (seg.S.length - 1)))];
      cands.push({ seg, s, d });
    }
  }
  const chosen = [];
  while (chosen.length < 12) {
    let best = null, bestD = -1;
    for (const c of cands) {
      let d = Infinity;
      for (const o of chosen) d = Math.min(d, o.s.pos.distanceTo(c.s.pos));
      if (d > bestD) { bestD = d; best = c; }
    }
    if (!best || bestD < SLOT_GAP) break;
    chosen.push(best);
  }
  // slot roles: 0..5 lap 2 (tile / block alternating), 6..9 lap 3 storms, 10..11 lap 3 tile + block
  const ROLE = ['spin', 'block', 'spin', 'block', 'spin', 'block', 'push', 'push', 'push', 'push', 'spin', 'block'];
  const hazards = [], feats = [];
  chosen.forEach((c, k) => {
    const type = ROLE[k], side = hash(k * 4.7) < 0.5 ? -1 : 1;
    const radius = type === 'spin' ? 2.4 : type === 'block' ? 1.6 : 3.4;
    const lat = type === 'push' ? 0 : side * (type === 'spin' ? 3 + 4 * hash(k * 1.9) : 4 + 4 * hash(k * 1.9));
    const h = { position: new THREE.Vector3(), radius, height: 3, active: false, type, segment: c.seg.name };
    if (type === 'push') { h.dir = new THREE.Vector3(); h.strength = 14; }
    h.position.copy(c.s.pos).addScaledVector(c.s.right, lat);
    hazards.push(h);
    feats.push({ h, seg: c.seg, s: c.s, lat, need: k < 6 ? 1 : 2, phase: hash(k * 3.3) * 6.28, show: 0, acc: 0 });
  });
  const tileFeats = feats.filter((f) => f.h.type === 'spin'), blockFeats = feats.filter((f) => f.h.type === 'block'), stormFeats = feats.filter((f) => f.h.type === 'push');
  const corrupt = add(new THREE.InstancedMesh(new THREE.BoxGeometry(5, 0.14, 5), new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, opacity: 0.9 }), Math.max(1, tileFeats.length)));
  const blocks = add(new THREE.InstancedMesh(new THREE.BoxGeometry(2.6, 2.6, 2.6), new THREE.MeshBasicMaterial({ toneMapped: false }), Math.max(1, blockFeats.length)));
  for (const m of [corrupt, blocks]) { m.frustumCulled = false; m.count = 0; m.setColorAt(0, _c.setRGB(1, 0, 1)); }
  corrupt.instanceColor.setUsage(THREE.DynamicDrawUsage); blocks.instanceColor.setUsage(THREE.DynamicDrawUsage);

  // ---- audio hand-off
  const levels = { stage: 0, chaos: 0, glitch: 0, typing: 0 };
  bus.emit('course-audio', { id: 'context', levels });

  let idx = 0, prevIdx = 0, lap = 1, totalLaps = 3, blend = 0, inten = 0, dt = 0, time = 0, fx = 0, fy = 0, fz = 0;

  function resetStage() {
    compactT = -1; flash.visible = false; ring.visible = false; uFlash.value = uDist.value = 0;
    for (const h of hazards) h.active = false;
    for (const f of feats) f.show = 0;
    hallu.visible = false;
  }
  function resetAll(names) {
    for (const seg of list) setState(seg, (names ? names.includes(seg.name) : seg.role !== 'summary') ? SHOWN : HIDDEN);
    tileMesh.visible = false; tldr.visible = false; tldrSeg = null;
    parts.clear(); resetStage(); known.clear();
    prevIdx = 0;
  }
  resetAll(null);

  const offs = [
    bus.on('route-reset', (e) => resetAll(e?.segments ?? null)),
    bus.on('segment-ready', (e) => { const s = segs[e?.segment]; if (s) startAssemble(s); }),
    bus.on('segment-retired', (e) => { const s = segs[e?.segment]; if (s && (s.state === SHOWN || s.state === ASSEMBLING)) setState(s, RETIRING); }),
    ...['route-change', 'lap', 'respawn', 'hop', 'jump', 'land', 'boost', 'drift-start', 'bump', 'wall-hit'].map((n) => bus.on(n, seen)),
  ];

  // last lap (1..totalLaps) whose route drives a segment
  function lastLap(name) {
    let L = 0;
    if (!graph?.routeForLap) return totalLaps;
    for (let l = 1; l <= totalLaps; l++) if (variantSets[graph.routeForLap(l)]?.has(name)) L = l;
    return L;
  }
  function startCompaction() {
    compactT = 0; flash.visible = true; ring.visible = true;
    bus.emit('context-fx', { kind: 'compact', position: towerPos });
  }

  function tickSegments() {
    let anyTiles = false;
    for (const seg of list) {
      // glitch: original segments during the last lap that drives them (and after, until they crumble)
      let g = 0;
      if (seg.role === 'original' && (seg.state === SHOWN || seg.state === RETIRING)) {
        const L = lastLap(seg.name);
        if (L < totalLaps) g = lap > L || seg.state === RETIRING ? 1 : lap === L ? 0.6 * smooth(0.55, 1, inten * totalLaps - (L - 1)) : 0;
      }
      if (seg.state === RETIRING && !kartOn(seg)) startCrumble(seg);
      if (seg.state === ASSEMBLING && kartOn(seg) && seg.t > 0.5) { setState(seg, SHOWN); continue; } // a kart got here early
      if (seg.state === ASSEMBLING || seg.state === CRUMBLING) { seg.t += dt; anyTiles = anyTiles || seg.slot >= 0; }
      if (seg.state === ASSEMBLING) {
        seg.sweep = Math.min(1.2, seg.t / LAND);
        if (seg.t >= LAND && seg.root && !seg.root.visible) {
          seg.root.visible = true; tldrSeg = seg; tldrT = 0; // clicked into place
        }
        if (seg.t >= ASM_END) { setState(seg, SHOWN); continue; }
      } else if (seg.state === CRUMBLING) {
        g = Math.max(0, 1 - seg.t / 1.2);
        if (seg.t >= CRUMBLE_END) { setState(seg, HIDDEN); continue; }
      }
      // root flicker offset while glitching (a small sideways jolt, visual only)
      if (seg.root && (seg.state === SHOWN || seg.state === RETIRING)) seg.root.position.x = g > 0.3 && Math.random() < 0.06 * g ? rnd(-0.35, 0.35) : 0;
      seg.glitch = g;
      if (g > 0.01) { // audio: nearest sample of the corrupted segment
        let d2 = Infinity;
        for (let i = 0; i < seg.S.length; i += 4) { const q = seg.S[i].pos, dx = q.x - fx, dy = q.y - fy, dz = q.z - fz; d2 = Math.min(d2, dx * dx + dy * dy + dz * dz); }
        levels.glitch = Math.max(levels.glitch, g * clamp(1 - Math.sqrt(d2) / 60, 0, 1));
      }
      uGlitch.value[seg.k] = g; uSweep.value[seg.k] = seg.state === ASSEMBLING ? seg.sweep : -1;
      if (seg.slot >= 0) tickTiles(seg);
    }
    tileMesh.visible = anyTiles;
    if (anyTiles) { tileMesh.instanceMatrix.needsUpdate = true; tileMesh.instanceColor.needsUpdate = true; }
  }
  function tickTiles(seg) {
    const T = seg.tiles, t = seg.t, base = seg.slot * PER, asm = seg.state === ASSEMBLING;
    for (let j = 0; j < seg.n; j++) {
      const o = j * 5, i = base + j, i3 = i * 3, al = T[o + 4], hj = hash(j + seg.k * 977);
      let sc, x = T[o], y = T[o + 1], z = T[o + 2], rx = 0, ry = T[o + 3], rz = 0;
      if (asm) {
        const tau = clamp((t - (al * 1.5 + hj * 0.4)) / 0.7, 0, 1), e = 1 - (1 - tau) ** 3, k = 1 - e;
        x += off[i3] * k; y += off[i3 + 1] * k; z += off[i3 + 2] * k;
        rx = spin[i3] * k; ry += spin[i3 + 1] * k; rz = spin[i3 + 2] * k;
        sc = smooth(0, 0.15, tau) * (1 - smooth(LAND, ASM_END, t));
        if (tau >= 1 && !flag[i]) { flag[i] = 1; spark(T[o], T[o + 1] + 0.6, T[o + 2], rnd(-2, 2), rnd(2, 5), rnd(-2, 2), 0.5, 0.5, 0.6, 1.4, 2, 6); }
        const glow = tau >= 1 ? 1 + 1.5 * Math.exp(-(t - al * 1.5 - hj * 0.4 - 0.7) * 6) : 1, b = BUBBLE[(j * 7 + (j >> 2)) % 3];
        tileMesh.setColorAt(i, _c.setRGB(b[0] * glow, b[1] * glow, b[2] * glow));
      } else {
        const tau = t - (al * 1.6 + hj * 0.4);
        if (tau < 0) { // still attached: glitch shake, flickering magenta
          x += rnd(-0.12, 0.12); z += rnd(-0.12, 0.12); sc = 1;
          const m = Math.random() < 0.15 ? 1.6 : 0.35;
          tileMesh.setColorAt(i, _c.setRGB(m, 0.25, m * 0.9));
        } else {
          x += off[i3] * tau; z += off[i3 + 2] * tau; y += off[i3 + 1] * tau - 11 * tau * tau;
          rx = spin[i3] * tau; ry += spin[i3 + 1] * tau; rz = spin[i3 + 2] * tau;
          sc = 1 - smooth(0.4, 1.4, tau);
          if (!flag[i]) { flag[i] = 1; for (let q = 0; q < 3; q++) spark(x, y + 0.3, z, rnd(-3, 3), rnd(0, 4), rnd(-3, 3), rnd(0.8, 1.5), rnd(0.25, 0.6), 1.5, 0.3, 1.3, 9); }
          tileMesh.setColorAt(i, _c.setRGB(0.5 + sc, 0.2, 0.6 + 0.6 * sc));
        }
      }
      _p.set(x, y, z); _q.setFromEuler(_e.set(rx, ry, rz)); _s.setScalar(Math.max(1e-4, sc));
      tileMesh.setMatrixAt(i, _m.compose(_p, _q, _s));
    }
  }

  function tickTldr() {
    if (!tldrSeg) { tldr.visible = false; return; }
    tldrT += dt;
    const a = smooth(0, 0.15, tldrT) * (1 - smooth(0.7, 1.2, tldrT));
    if (tldrT > 1.2) { tldrSeg = null; tldr.visible = false; return; }
    tldr.visible = true;
    tldr.position.copy(tldrSeg.mid).y += 10 + tldrT * 3;
    const s = 18 * (0.6 + 0.4 * smooth(0, 0.2, tldrT));
    tldr.scale.set(s, s / 2, 1);
    tldr.material.opacity = a;
  }

  function tickCompaction() {
    if (compactT < 0) return;
    compactT += dt;
    const t = compactT;
    uFlash.value = (t < 0.12 ? t / 0.12 : Math.exp(-(t - 0.12) * 3.5)) * 0.65;
    uDist.value = t < 1.6 ? 1 - t / 1.6 : 0;
    flash.position.set(fx, fy, fz);
    const r = 5 + t * 170; ring.scale.set(r, 1, r); ring.material.opacity = Math.max(0, 1 - t / COMPACT_T);
    if (t < 0.35) { // token burst from the tower
      const n = Math.min(PART_MAX - parts.count, Math.ceil(3000 * dt));
      for (let k = 0; k < n; k++) {
        const a = rnd(0, 6.283), e = rnd(-0.6, 0.9), v = rnd(20, 70);
        spark(towerPos.x, towerPos.y + rnd(-10, 10), towerPos.z, Math.cos(a) * Math.cos(e) * v, Math.sin(e) * v, Math.sin(a) * Math.cos(e) * v,
          rnd(1.2, 2.4), rnd(0.6, 1.4), k & 1 ? 0.5 : 1.6, k & 1 ? 1.3 : 0.5, 1.8, 3);
      }
    }
    if (t >= COMPACT_T) { compactT = -1; flash.visible = ring.visible = false; uFlash.value = uDist.value = 0; }
  }

  function tickHazards() {
    let ci = 0, bi = 0;
    for (const f of feats) {
      const h = f.h, live = idx >= f.need && f.seg.state === SHOWN;
      const target = live ? clamp(blend - (f.need - 1), 0, 1) : 0;
      f.show += clamp(target - f.show, -dt * 2, dt * 2);
      h.active = live && f.show > 0.5;
      if (f.show <= 0.001) continue;
      const s = f.s;
      if (h.type === 'push') { // token storm sweeping across the road
        const w = 0.7, lat = 8 * Math.sin(time * w + f.phase), dir = Math.cos(time * w + f.phase) >= 0 ? 1 : -1;
        h.position.copy(s.pos).addScaledVector(s.right, lat);
        h.dir.copy(s.right).multiplyScalar(dir);
        f.acc += dt * 90 * f.show;
        while (f.acc >= 1 && parts.count < PART_MAX) {
          f.acc -= 1;
          const a = rnd(0, 6.283), r = rnd(0.5, h.radius), sp = rnd(5, 9);
          spark(h.position.x + Math.cos(a) * r, h.position.y + rnd(0.3, 3.2), h.position.z + Math.sin(a) * r,
            -Math.sin(a) * sp + h.dir.x * 6, rnd(-0.5, 1.5), Math.cos(a) * sp + h.dir.z * 6, rnd(0.5, 0.9), rnd(0.35, 0.7),
            hash(f.acc + a) < 0.5 ? 0.6 : 1.5, 1.1, 1.8, 0);
        }
        if (f.acc > 1) f.acc = 0;
      } else if (h.type === 'spin') {
        const flick = Math.random() < 0.2 ? 1.8 : 1;
        _p.copy(h.position); _p.y += 0.1; _q.setFromEuler(_e.set(0, Math.atan2(s.tangent.x, s.tangent.z) + (Math.random() < 0.05 ? 0.2 : 0), 0));
        _s.set(f.show, 1, f.show);
        corrupt.setMatrixAt(ci, _m.compose(_p, _q, _s));
        corrupt.setColorAt(ci, Math.random() < 0.5 ? _c.setRGB(1.6 * flick, 0.15, 1.3 * flick) : _c.setRGB(0.2, 1.2 * flick, 1.5 * flick));
        ci++;
      } else {
        _p.copy(h.position); _p.y += 1.7 + 0.25 * Math.sin(time * 2 + f.phase);
        _q.setFromEuler(_e.set(time * 0.9 + f.phase, time * 1.3, 0)); _s.setScalar(f.show * (Math.random() < 0.04 ? 1.15 : 1));
        blocks.setMatrixAt(bi, _m.compose(_p, _q, _s));
        blocks.setColorAt(bi, (Math.floor(time * 8 + f.phase) & 1) ? _c.setRGB(1.5, 0.2, 1.2) : _c.setRGB(0.25, 0.9, 1.6));
        bi++;
      }
      if (h.type !== 'push') {
        const dx = h.position.x - fx, dz = h.position.z - fz;
        levels.glitch = Math.max(levels.glitch, 0.6 * f.show * clamp(1 - Math.sqrt(dx * dx + dz * dz) / 40, 0, 1));
      }
    }
    corrupt.count = ci; blocks.count = bi;
    if (ci) { corrupt.instanceMatrix.needsUpdate = true; corrupt.instanceColor.needsUpdate = true; }
    if (bi) { blocks.instanceMatrix.needsUpdate = true; blocks.instanceColor.needsUpdate = true; }
  }

  function tickHallu() {
    const on = idx >= 2;
    hallu.visible = on && hallu.count > 0;
    if (!hallu.visible) return;
    const w = clamp(blend - 1, 0, 1);
    for (let k = 0; k < halluPos.length; k++) {
      const hp = halluPos[k];
      if (Math.random() < 0.04) hp.on = hp.on ? 0 : 1;
      _p.copy(hp.p); _p.y += Math.sin(time * 0.5 + k) * 2;
      _q.setFromEuler(_e.set(hp.tilt, hp.yaw, 0));
      _s.setScalar(Math.max(1e-4, hp.on * w * (Math.random() < 0.08 ? 0.97 : 1)));
      hallu.setMatrixAt(k, _m.compose(_p, _q, _s));
    }
    hallu.instanceMatrix.needsUpdate = true;
  }

  return {
    hazards,
    levels,
    update(dtIn, timeIn, focusPos, stage) {
      dt = Math.min(0.1, dtIn || 0); time = timeIn; uTime.value = time;
      idx = stage?.index ?? 0; blend = stage?.blend ?? 0; inten = stage?.intensity ?? 0;
      totalLaps = stage?.totalLaps ?? 3; lap = stage?.lap ?? idx + 1;
      const forced = globalThis.window?.__forceStage;
      if (typeof forced === 'number') { idx = forced; blend = forced; inten = Math.max(inten, forced / 2); lap = forced + 1; }
      if (idx < prevIdx) resetStage();
      if (idx >= 2 && prevIdx < 2) startCompaction();
      prevIdx = idx;
      if (focusPos) { fx = focusPos.x; fy = focusPos.y; fz = focusPos.z; }
      levels.stage = idx; levels.chaos = clamp(0.5 * inten + 0.25 * blend, 0, 1); levels.glitch = 0;
      levels.typing = bridgePos ? clamp(1 - Math.hypot(bridgePos.x - fx, bridgePos.y - fy, bridgePos.z - fz) / 70, 0, 1) : 0;
      tickSegments(); tickTldr(); tickCompaction(); tickHazards(); tickHallu();
      parts.update(dt);
    },
    dispose() {
      offs.forEach((o) => o());
      for (const seg of list) if (seg.root) { seg.root.visible = true; seg.root.position.x = 0; }
      for (const o of added) {
        scene.remove(o);
        o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); o.dispose?.();
      }
      known.clear();
      bus.emit('course-audio', { id: null });
    },
  };
}

const _v2 = new THREE.Vector2(), _c = new THREE.Color(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _m = new THREE.Matrix4();
