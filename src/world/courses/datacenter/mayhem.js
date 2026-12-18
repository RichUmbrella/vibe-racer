// Cloud Nine Datacenter "mayhem": the escalating destruction of laps 2 and 3, on top of breakdown.js.
// - Falling debris near the focus kart and around the hall: a red warning ring ~1.1 s before it lands, a direct hit
//   spins the kart, the chunk then lies on the road as a small block for a few seconds. Lap 3 falls about twice as often.
// - Road obstacles that appear as the destruction escalates (lap 2 set, then more on lap 3):
//   ramp   slanted fallen panel: launches the kart into a real jump (hazard type 'ramp', the AI does not avoid it)
//   roll   server unit tumbling from wall to wall: shoves karts along its roll ('push')
//   live   shorted floor grate: off, charging (warn), live (spin), on a loop
//   spill  burst coolant puddle: low grip while on it ('slick')
//   fire   burning debris: spins the kart ('spin')
//   pit    (lap 3) floor section shakes, then drops away: driving in respawns the kart just behind it ('pit')
// Every obstacle sits on one side of the road and leaves the other side clear.
import * as THREE from 'three';
import { bus } from '../../../bus.js';
import { rnd } from './subagents.js';

const WARN = 1.1;             // s of warning ring before a chunk lands
const CHUNKS = 16;            // falling chunk pool
const REST = 4;               // s a landed chunk stays on the road as a block
const FALL_PERIOD = [0, 2.6, 1.3]; // s between falls per stage index (lap 3 about twice as often)
const SLOT_GAP = 32, LANE_MARGIN = 12;
// obstacles per stage: [type, stage index it appears on]
const PLAN = [
  ['ramp', 1], ['roll', 1], ['live', 1], ['spill', 1], ['spill', 1], ['fire', 1],
  ['pit', 2], ['ramp', 2], ['roll', 2], ['fire', 2], ['pit', 2], ['ramp', 2], ['live', 2], ['roll', 2], ['spill', 2], ['fire', 2],
];
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

const FIRE_VS = /* glsl */`
  attribute float aPhase;
  varying vec2 vUv; varying float vPhase;
  void main() { vUv = uv; vPhase = aPhase; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`;
const FIRE_FS = /* glsl */`
  uniform float uTime;
  varying vec2 vUv; varying float vPhase;
  void main() {
    float y = vUv.y, x = abs(vUv.x - 0.5) * 2.0;
    float n = sin(vUv.x * 9.0 + uTime * 7.0 + vPhase) * 0.5 + sin(vUv.x * 19.0 - uTime * 11.0 + vPhase * 2.0) * 0.3;
    float f = smoothstep(0.0, 0.3, (1.0 - y) - x * (0.55 + 0.6 * y) + n * 0.22 * y);
    vec3 col = mix(vec3(1.0, 0.85, 0.35), vec3(1.0, 0.22, 0.02), y);
    gl_FragColor = vec4(col * f * 1.6, 1.0);
  }`;

export function createMayhem(scene, ctx) {
  const { geo } = ctx;
  const lanes = ctx.hazardLanes ?? [], avoid = ctx.avoid ?? [];
  const S = geo.samples, N = S.length, ds = geo.ds ?? geo.length / N, L = geo.length;
  const added = [];
  const add = (o) => { scene.add(o); added.push(o); return o; };
  const hazards = [];
  const newHazard = (type, radius, extra) => { const h = { position: new THREE.Vector3(), radius, height: 3, active: false, type, ...extra }; hazards.push(h); return h; };
  const place = (v, i, lat, dy = 0) => { const s = S[i]; return v.set(s.pos.x + s.right.x * lat, s.pos.y + dy, s.pos.z + s.right.z * lat); };
  // orientation with local x across the road, y up, z along the track at sample i
  const basis = (q, i) => {
    const t = S[i].tangent;
    _f.set(t.x, 0, t.z).normalize(); _r.crossVectors(_up, _f);
    return q.setFromRotationMatrix(_m.makeBasis(_r, _up, _f));
  };

  // ---- slots: inside the hazard lanes, spread out, away from the breakdown's own hazards
  const margin = LANE_MARGIN / L;
  const inLane = (u) => lanes.some((l) => {
    const a = l.u0 + margin, b = (l.u1 < l.u0 ? l.u1 + 1 : l.u1) - margin;
    return (u >= a && u <= b) || (u + 1 >= a && u + 1 <= b);
  });
  const arc = (a, b) => { const d = Math.abs(a - b); return Math.min(d, N - d) * ds; };
  const cands = [];
  for (let i = 0; i < N; i += 2) if (inLane(S[i].u)) cands.push(i);
  const chosen = [...avoid];
  function pickSlot() {
    let best = -1, bestD = -1;
    for (const c of cands) {
      let d = Infinity;
      for (const i of chosen) d = Math.min(d, arc(c, i));
      if (d > bestD) { bestD = d; best = c; }
    }
    if (best < 0 || bestD < SLOT_GAP) return -1;
    chosen.push(best);
    return best;
  }

  // ---- obstacles
  const obs = [];
  let alt = 1;
  for (const [type, at] of PLAN) {
    const i = pickSlot();
    if (i < 0) continue;
    const side = (alt = -alt), o = { type, at, i, side, q: basis(new THREE.Quaternion(), i), t: 0, on: false, delay: 0, hz: [] };
    if (type === 'ramp') { o.lat = side * 5.5; o.hz.push(newHazard('ramp', 3.4, { strength: 10.5 })); }
    else if (type === 'roll') { o.lat = -side * 14; o.dir = side; o.pause = 0; o.angle = 0; o.hz.push(newHazard('push', 2.3, { dir: new THREE.Vector3(), strength: 24 })); }
    else if (type === 'live') { o.lat = side * 6; o.hz.push(newHazard('warn', 2.9), newHazard('warn', 2.9)); }
    else if (type === 'spill') { o.lat = side * rnd(4.5, 6.5); o.rx = rnd(4, 5.5); o.rz = rnd(4.5, 7); o.hz.push(newHazard('slick', Math.min(o.rx, o.rz) + 0.5)); }
    else if (type === 'fire') { o.lat = side * 7; o.hz.push(newHazard('spin', 2.4)); }
    else if (type === 'pit') {
      o.lat = side * 6.5;
      o.hz.push(newHazard('warn', 3.6, { backIndex: (i - Math.round(10 / ds) + N) % N, safeLat: -side * 6 }));
    }
    if (type === 'live') { place(o.hz[0].position, i, side * 3.5); place(o.hz[1].position, i, side * 8.5); }
    else if (type !== 'roll') for (const h of o.hz) place(h.position, i, o.lat);
    obs.push(o);
  }
  const byType = (t) => obs.filter((o) => o.type === t);
  const ramps = byType('ramp'), rolls = byType('roll'), lives = byType('live'), spills = byType('spill'), fires = byType('fire'), pits = byType('pit');

  // ---- meshes (one instanced mesh per kind; hidden instances get a zero scale)
  const metal = new THREE.MeshStandardMaterial({ color: 0x4a515c, metalness: 0.6, roughness: 0.4 });
  const inst = (g, m, n, shadow = true) => {
    const im = add(new THREE.InstancedMesh(g, m, Math.max(1, n)));
    im.count = n; im.frustumCulled = false; im.castShadow = shadow; im.receiveShadow = true;
    for (let k = 0; k < n; k++) im.setMatrixAt(k, _zero);
    return im;
  };
  // ramp: wedge rising toward +z (direction of travel), 1x1x1 before scaling
  const wedge = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const wp = wedge.attributes.position;
  for (let k = 0; k < wp.count; k++) if (wp.getY(k) > 0.5 && wp.getZ(k) < 0) wp.setY(k, 0.04);
  wedge.computeVertexNormals();
  const rampMesh = inst(wedge, new THREE.MeshStandardMaterial({ color: 0xd9a21b, metalness: 0.5, roughness: 0.45 }), ramps.length);
  const rollMesh = inst(new THREE.BoxGeometry(2.2, 2.2, 3.4), new THREE.MeshStandardMaterial({ color: 0x2b3038, metalness: 0.5, roughness: 0.4, emissive: 0x0a3a20 }), rolls.length);
  const liveMesh = inst(new THREE.BoxGeometry(1, 0.06, 1).translate(0, 0.05, 0), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), lives.length, false);
  const decalMat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.2, roughness: 0.08, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const decalN = spills.length + fires.length + pits.length;
  const decalMesh = inst(new THREE.CircleGeometry(1, 28).rotateX(-Math.PI / 2).translate(0, 0.03, 0), decalMat, decalN, false);
  const plateMesh = inst(new THREE.BoxGeometry(1, 0.35, 1), metal.clone(), pits.length);
  const fireG = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0));
  const firePhase = new Float32Array(Math.max(1, fires.length * 3)).map((_, k) => k * 2.1);
  fireG.setAttribute('aPhase', new THREE.InstancedBufferAttribute(firePhase, 1));
  const fireMat = new THREE.ShaderMaterial({ vertexShader: FIRE_VS, fragmentShader: FIRE_FS, uniforms: { uTime: { value: 0 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const fireMesh = inst(fireG, fireMat, fires.length * 3, false);
  const chunkMesh = inst(new THREE.BoxGeometry(1, 1, 1), metal, CHUNKS);
  const ringMesh = inst(new THREE.RingGeometry(0.78, 1, 32).rotateX(-Math.PI / 2).translate(0, 0.06, 0),
    new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.85, toneMapped: false, depthWrite: false }), CHUNKS, false);
  const spillCol = new THREE.Color(0x35c8ff), scorchCol = new THREE.Color(0x0b0a09), holeCol = new THREE.Color(0x000000);
  let di = 0;
  for (const o of spills) { o.d = di; decalMesh.setColorAt(di++, spillCol); }
  for (const o of fires) { o.d = di; decalMesh.setColorAt(di++, scorchCol); }
  for (const o of pits) { o.d = di; decalMesh.setColorAt(di++, holeCol); }
  pits.forEach((_, k) => plateMesh.setColorAt(k, _c.setHex(0x59606b)));
  lives.forEach((_, k) => liveMesh.setColorAt(k, _c.setRGB(0.05, 0.07, 0.1))); // create instanceColor before the first compile

  // ---- falling chunks
  const chunks = Array.from({ length: CHUNKS }, () => ({
    state: 0, t: 0, i: 0, lat: 0, h0: 0, sx: 1, sy: 1, sz: 1, rx: 0, ry: 0,
    hit: newHazard('spin', 2.4), warn: newHazard('warn', 2.4), block: newHazard('block', 1.1),
  }));
  let fallT = 1, nextChunk = 0;
  function dropChunk(i, lat) {
    const c = chunks[nextChunk]; nextChunk = (nextChunk + 1) % CHUNKS;
    c.state = 1; c.t = 0; c.i = i; c.lat = lat;
    c.h0 = clamp((ctx.ceilingY ?? 92) - S[i].pos.y - 2, 14, 34);
    c.sx = rnd(1.4, 2.6); c.sy = rnd(0.9, 1.6); c.sz = rnd(1.4, 2.8); c.rx = rnd(-0.5, 0.5); c.ry = rnd(0, 6.28);
    place(c.warn.position, i, lat); c.hit.position.copy(c.warn.position); c.block.position.copy(c.warn.position);
    c.warn.active = true; c.hit.active = false; c.block.active = false;
  }

  // ---- state
  let prevIdx = 0, time = 0;
  function resetAll() {
    for (const h of hazards) h.active = false;
    for (const o of obs) { o.on = false; o.t = 0; }
    for (const c of chunks) c.state = 0;
  }

  function tickFalls(dt, idx, focusPos) {
    if (idx >= 1) {
      fallT -= dt;
      if (fallT <= 0) {
        fallT = FALL_PERIOD[Math.min(idx, 2)] * rnd(0.6, 1.4);
        // most land just ahead of the focus kart; the rest anywhere on the course
        const n = idx >= 2 && rnd(0, 1) < 0.4 ? 2 : 1;
        for (let k = 0; k < n; k++) {
          let i;
          if (focusPos && rnd(0, 1) < 0.7) i = (geo.getClosest(focusPos).index + Math.round(rnd(22, 60) / ds)) % N;
          else i = Math.floor(rnd(0, N)) % N;
          dropChunk(i, rnd(-9, 9));
        }
      }
    }
    for (let k = 0; k < CHUNKS; k++) {
      const c = chunks[k];
      if (c.state === 0) { chunkMesh.setMatrixAt(k, _zero); ringMesh.setMatrixAt(k, _zero); continue; }
      c.t += dt;
      let y = 0, ring = 0;
      if (c.state === 1) {
        const f = Math.min(1, c.t / WARN);
        y = c.h0 * (1 - f * f); ring = 1.6 + 1.4 * (1 - f) + 0.25 * Math.sin(time * 18);
        if (c.t >= WARN) {
          c.state = 2; c.t = 0; c.warn.active = false; c.hit.active = true;
          bus.emit('dc-impact', { position: c.hit.position, size: c.sx * c.sz });
        }
      } else if (c.state === 2) {
        if (c.t > 0.3) { c.hit.active = false; c.block.active = true; }
        if (c.t > REST) { c.block.active = false; y = -(c.t - REST) * 3; }
        if (c.t > REST + 0.6) c.state = 0;
      }
      place(_p, c.i, c.lat, y);
      _q.setFromEuler(_e.set(c.rx + (c.state === 1 ? c.t * 3 : 0), c.ry, c.rx * 0.5));
      chunkMesh.setMatrixAt(k, _m.compose(_p, _q, _s.set(c.sx, c.sy, c.sz)));
      if (ring > 0) { place(_p, c.i, c.lat); ringMesh.setMatrixAt(k, _m.compose(_p, _q.identity(), _s.set(ring, 1, ring))); }
      else ringMesh.setMatrixAt(k, _zero);
    }
    chunkMesh.instanceMatrix.needsUpdate = true; ringMesh.instanceMatrix.needsUpdate = true;
  }

  function tickObstacles(dt, idx) {
    for (let k = 0; k < obs.length; k++) {
      const o = obs[k];
      if (!o.on && o.at <= idx) { o.on = true; o.t = -0.35 * (k % 6); o.pause = 0; }
    }
    // ramps drop in from above, then launch karts
    ramps.forEach((o, k) => {
      if (!o.on || o.t < 0) { rampMesh.setMatrixAt(k, _zero); o.hz[0].active = false; return; }
      const f = Math.min(1, o.t / 0.6), y = 12 * (1 - f * f);
      if (f >= 1 && !o.hz[0].active) { o.hz[0].active = true; bus.emit('dc-impact', { position: o.hz[0].position, size: 6 }); }
      place(_p, o.i, o.lat, y);
      rampMesh.setMatrixAt(k, _m.compose(_p, o.q, _s.set(8.5, 1.15, 6.5)));
    });
    // server units tumble across the road and back
    rolls.forEach((o, k) => {
      const h = o.hz[0];
      if (!o.on || o.t < 0) { rollMesh.setMatrixAt(k, _zero); h.active = false; return; }
      if (o.pause > 0) o.pause -= dt;
      else {
        o.lat += o.dir * 9 * dt; o.angle -= o.dir * 9 * dt / 1.1;
        if (Math.abs(o.lat) >= 14) { o.lat = Math.sign(o.lat) * 14; o.dir = -o.dir; o.pause = rnd(0.8, 1.8); o.angle = Math.round(o.angle / (Math.PI / 2)) * (Math.PI / 2); }
      }
      h.active = o.pause <= 0;
      const s = S[o.i];
      h.dir.set(s.right.x * o.dir, 0, s.right.z * o.dir);
      place(h.position, o.i, o.lat);
      const lift = 1.1 * (Math.abs(Math.cos(o.angle)) + Math.abs(Math.sin(o.angle)));
      place(_p, o.i, o.lat, lift);
      _q.copy(o.q).multiply(_q2.setFromAxisAngle(_z, o.angle));
      rollMesh.setMatrixAt(k, _m.compose(_p, _q, _s.set(1, 1, 1)));
    });
    // live floor: off 2.0 s, charging 0.8 s (AI sees it coming), live 1.5 s
    lives.forEach((o, k) => {
      if (!o.on || o.t < 0) { liveMesh.setMatrixAt(k, _zero); for (const h of o.hz) h.active = false; return; }
      const ph = o.t % 4.3, charging = ph >= 2 && ph < 2.8, live = ph >= 2.8;
      for (const h of o.hz) { h.active = charging || live; h.type = live ? 'spin' : 'warn'; }
      const fl = 0.5 + 0.5 * Math.sin(time * 61 + k);
      if (live) _c.setRGB(0.6 + 0.8 * fl, 0.9 + 0.6 * fl, 2.2);
      else if (charging) _c.setRGB(0.15, 0.35 + 0.5 * fl * ((ph - 2) / 0.8), 0.8);
      else _c.setRGB(0.05, 0.07, 0.1);
      liveMesh.setColorAt(k, _c);
      place(_p, o.i, o.lat);
      liveMesh.setMatrixAt(k, _m.compose(_p, o.q, _s.set(10.5, 1, 6)));
    });
    if (lives.length) liveMesh.instanceColor.needsUpdate = true;
    // coolant spills spread out; fires flare up over a scorch mark
    for (const o of spills) {
      const f = o.on && o.t > 0 ? Math.min(1, o.t / 1.5) : 0;
      o.hz[0].active = f > 0.6;
      place(_p, o.i, o.lat);
      decalMesh.setMatrixAt(o.d, f > 0 ? _m.compose(_p, o.q, _s.set(o.rx * f, 1, o.rz * f)) : _zero);
    }
    fires.forEach((o, k) => {
      const f = o.on && o.t > 0 ? Math.min(1, o.t / 0.8) : 0;
      o.hz[0].active = f > 0.5;
      place(_p, o.i, o.lat);
      decalMesh.setMatrixAt(o.d, f > 0 ? _m.compose(_p, o.q, _s.set(3.4, 1, 3.4)) : _zero);
      for (let n = 0; n < 3; n++) {
        const fl = f * (0.85 + 0.15 * Math.sin(time * 13 + k * 3 + n));
        _q.copy(o.q).multiply(_q2.setFromAxisAngle(_up, (n * Math.PI) / 3));
        fireMesh.setMatrixAt(k * 3 + n, f > 0 ? _m.compose(_p, _q, _s.set(4.2, 5.5 * fl, 1)) : _zero);
      }
    });
    // collapsing floor: shakes for 2.5 s (warn), then the plate drops away and the hole swallows karts
    pits.forEach((o, k) => {
      const h = o.hz[0];
      if (!o.on || o.t < 0) { plateMesh.setMatrixAt(k, _zero); decalMesh.setMatrixAt(o.d, _zero); h.active = false; return; }
      const shaking = o.t < 2.5;
      h.active = true; h.type = shaking ? 'warn' : 'pit';
      let y = 0.18, jx = 0, jz = 0;
      if (shaking) { const a = 0.06 + 0.12 * (o.t / 2.5); jx = Math.sin(time * 47) * a; jz = Math.cos(time * 39) * a; y += Math.abs(Math.sin(time * 31)) * a; }
      else { const tf = o.t - 2.5; y = 0.18 - 15 * tf * tf; if (!o.fell) { o.fell = true; bus.emit('dc-impact', { position: h.position, size: 8 }); } }
      place(_p, o.i, o.lat + jx, y); _p.x += jz; _p.z += jz;
      plateMesh.setColorAt(k, _c.setRGB(0.35 + (shaking ? 0.5 * (0.5 + 0.5 * Math.sin(time * 14)) : 0), 0.38, 0.42));
      plateMesh.setMatrixAt(k, y > -12 ? _m.compose(_p, o.q, _s.set(9, 1, 8)) : _zero);
      place(_p, o.i, o.lat);
      decalMesh.setMatrixAt(o.d, shaking ? _zero : _m.compose(_p, o.q, _s.set(4.5, 1, 4)));
    });
    if (pits.length) plateMesh.instanceColor.needsUpdate = true;
    for (const o of obs) if (o.on) o.t += dt;
    for (const m of [rampMesh, rollMesh, liveMesh, decalMesh, plateMesh, fireMesh]) m.instanceMatrix.needsUpdate = true;
  }

  return {
    hazards,
    obstacles: obs,
    update(dt, t, focusPos, stage) {
      time = t; fireMat.uniforms.uTime.value = t;
      const idx = stage?.index ?? 0;
      if (idx < prevIdx) resetAll();
      prevIdx = idx;
      for (const o of pits) if (!o.on) o.fell = false;
      tickFalls(dt, idx, focusPos);
      tickObstacles(dt, idx);
    },
    dispose() {
      for (const o of added) {
        scene.remove(o);
        o.geometry?.dispose(); o.material?.dispose(); o.dispose?.();
      }
      metal.dispose();
    },
  };
}

const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _f = new THREE.Vector3(), _r = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0), _z = new THREE.Vector3(0, 0, 1);
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler(), _m = new THREE.Matrix4(), _c = new THREE.Color();
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);
