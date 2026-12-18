// Datacenter "sub agents": tiny copies of the racer mascots (the same bake as the grandstand crowd) that peek out of
// rack slots, slide down rack faces, pour out of towering racks and mill around in hazard swarms.
// One InstancedMesh per species (10 draw calls), state in typed arrays, no per-frame allocations.
import * as THREE from 'three';
import { CHARACTERS } from '../../../data.js';
import { mascotGeometry, simplifyMascot } from '../../mascotBake.js';

export const MAX_AGENTS = 1600;
export const GROUPS = 4, GROUP_SIZE = 60;    // swarm members are a reserved block per group
export const G_STRIDE = 8;                   // groups[g * G_STRIDE + ...]: cx, cy, cz, radius, count, yaw, walking, heap
const RESERVED = GROUPS * GROUP_SIZE;
const SPECIES = CHARACTERS.length;
const GRAV = 18;
const DEAD = 0, PEEK = 1, SLIDE = 2, FALL = 3, WANDER = 4, PILE = 5, MEMBER = 6, HIDE = 7;
const TRIS = 700; // simplified triangles per sub agent (~1M triangles with every slot alive)
// Random numbers come from a table refilled once per frame (refillRandom) by xorshift32: Math.random, or any helper
// V8 fails to inline, hands back a boxed heap number per call, and the breakdown draws hundreds per frame.
// shortcut: a frame drawing more than 4096 numbers reuses table entries; fine for particle jitter.
const RT = new Float64Array(4096), RI = new Uint32Array(2); // RI: next index, xorshift state
RI[1] = (Math.random() * 0xfffffffe + 1) >>> 0;
export function refillRandom() {
  let x = RI[1];
  for (let k = 0; k < 4096; k++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; RT[k] = (x >>> 0) / 4294967296; }
  RI[1] = x; RI[0] = 0;
}
refillRandom();
export const random = () => RT[RI[0]++ & 4095];
export const rnd = (a, b) => a + RT[RI[0]++ & 4095] * (b - a);

// racks: records from breakdown.js { x, z (face centre), y0 (floor), fx, fz (facing), ax, az (along the face), h, w, maxOut, pile }
export function createSubagents(scene, racks) {
  const st = new Uint8Array(MAX_AGENTS), rk = new Int16Array(MAX_AGENTS);
  const F = () => new Float32Array(MAX_AGENTS);
  const px = F(), py = F(), pz = F(), vx = F(), vy = F(), vz = F(), yaw = F(), pitch = F(), roll = F(), spin = F();
  const sc = F(), t = F(), dur = F(), fl = F(), ph = F(), ox = F(), oz = F();
  const groups = new Float32Array(GROUPS * G_STRIDE);

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0 }); // the crowd's fan material
  const cap = Math.ceil(MAX_AGENTS / SPECIES);
  let alive = true;
  const meshes = CHARACTERS.map((ch) => {
    const m = new THREE.InstancedMesh(mascotGeometry(ch), mat, cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.count = 0; m.frustumCulled = false; m.castShadow = false; m.receiveShadow = true;
    m.name = `subagents-${ch.id}`;
    const idx = m.geometry.index.count;
    simplifyMascot(m, 1 - Math.min(1, (TRIS * 3) / idx), 'sub agent', () => alive);
    scene.add(m);
    return m;
  });
  // species = i % SPECIES, so each mesh holds at most `cap` instances; smarter models stand bigger, like the crowd
  const base = CHARACTERS.map((ch) => 0.42 * (0.8 + 0.08 * ch.smarts));
  for (let i = 0; i < MAX_AGENTS; i++) sc[i] = base[i % SPECIES] * rnd(0.92, 1.08);

  function resetMembers() {
    for (let i = 0; i < RESERVED; i++) {
      st[i] = MEMBER; rk[i] = Math.floor(i / GROUP_SIZE);
      ox[i] = rnd(0, Math.PI * 2); oz[i] = random(); ph[i] = rnd(0, 6.28); t[i] = 0; fl[i] = random();
    }
  }
  resetMembers();

  let ring = RESERVED;
  function take() { // oldest ambient slot (spawns are roughly steady, so the ring overwrites old piles far behind the player)
    const i = ring;
    ring = ring + 1 >= MAX_AGENTS ? RESERVED : ring + 1;
    t[i] = 0; pitch[i] = 0; roll[i] = 0; spin[i] = 0; ph[i] = rnd(0, 6.28);
    return i;
  }
  function onFace(i, r, along, y, out) {
    const R = racks[r];
    rk[i] = r;
    px[i] = R.x + R.ax * along + R.fx * out; pz[i] = R.z + R.az * along + R.fz * out; py[i] = y;
    yaw[i] = Math.atan2(R.fx, R.fz);
  }
  // keeps a floor agent between its rack face and the road edge; returns true when it was clamped
  function clampOut(i) {
    const R = racks[rk[i]], d = (px[i] - R.x) * R.fx + (pz[i] - R.z) * R.fz;
    const lim = d < 0.15 ? 0.15 - d : d > R.maxOut ? R.maxOut - d : 0;
    if (!lim) return false;
    px[i] += R.fx * lim; pz[i] += R.fz * lim;
    return true;
  }

  const api = {
    groups, live: 0, peeking: 0, meshes,
    // pokes out of a rack slot, looks around, hides again
    spawnPeek(r) {
      const R = racks[r], i = take();
      st[i] = PEEK; dur[i] = rnd(2.4, 4);
      onFace(i, r, rnd(-0.35, 0.35) * R.w, R.y0 + rnd(0.5, Math.min(R.h - 0.6, 2.6)), 0);
      ox[i] = px[i]; oz[i] = pz[i];
    },
    // climbs out and slides down the rack face, then waddles about and hides
    spawnSlide(r) {
      const R = racks[r], i = take();
      st[i] = SLIDE; vy[i] = -rnd(1.5, 3.5); fl[i] = R.y0;
      onFace(i, r, rnd(-0.4, 0.4) * R.w, R.y0 + R.h * rnd(0.35, 0.9), 0.12);
      pitch[i] = -0.25;
    },
    // tumbles out of a slot (waterfall) and lands on the growing pile in front of the rack
    spawnPour(r, along, y) {
      const R = racks[r], i = take(), side = rnd(-0.7, 0.7), out = rnd(1.2, 3.4);
      st[i] = FALL;
      onFace(i, r, along + rnd(-0.25, 0.25), y + rnd(-0.2, 0.2), 0.2);
      vx[i] = R.fx * out + R.ax * side; vz[i] = R.fz * out + R.az * side; vy[i] = rnd(0, 1.8);
      spin[i] = rnd(4, 10) * (random() < 0.5 ? -1 : 1); roll[i] = rnd(-0.5, 0.5);
      fl[i] = R.y0 + R.pile * Math.sqrt(random());
      R.pile = Math.min(1.3, R.pile + 0.004);
    },
    reset() {
      for (let i = RESERVED; i < MAX_AGENTS; i++) st[i] = DEAD;
      for (const R of racks) R.pile = 0;
      groups.fill(0);
      resetMembers();
    },
    update(dt, time) {
      for (let g = 0; g < GROUPS; g++) {
        const o = g * G_STRIDE, cx = groups[o], cy = groups[o + 1], cz = groups[o + 2], rad = groups[o + 3];
        const n = groups[o + 4], gy = groups[o + 5], walking = groups[o + 6], heap = groups[o + 7];
        for (let k = 0; k < GROUP_SIZE; k++) {
          const i = g * GROUP_SIZE + k;
          t[i] += ((k < n ? 1 : 0) - t[i]) * Math.min(1, dt * 3); // grow in / shrink out
          if (t[i] < 0.02) continue;
          const a = ox[i] + (walking ? 0 : time * (k & 1 ? 0.35 : -0.25)), rr = Math.sqrt(oz[i]) * rad;
          px[i] = cx + Math.cos(a) * rr; pz[i] = cz + Math.sin(a) * rr;
          py[i] = cy + heap * (1 - oz[i]) * (0.3 + 0.7 * fl[i]);
          yaw[i] = walking ? gy : -a + (k & 1 ? 0 : Math.PI);
          ph[i] += dt * (walking ? 11 : 6);
        }
      }
      let live = 0, peeking = 0;
      for (let i = RESERVED; i < MAX_AGENTS; i++) {
        const s = st[i];
        if (s === DEAD) continue;
        t[i] += dt;
        if (s === PEEK) {
          if (t[i] > dur[i]) { st[i] = DEAD; continue; }
          const R = racks[rk[i]], out = Math.sin(Math.PI * Math.min(1, t[i] / dur[i])) ** 0.5 * 0.55 - 0.3;
          px[i] = ox[i] + R.fx * out; pz[i] = oz[i] + R.fz * out;
          yaw[i] = Math.atan2(R.fx, R.fz) + Math.sin(t[i] * 2.7 + ph[i]) * 0.7;
          roll[i] = Math.sin(t[i] * 1.9 + ph[i]) * 0.25;
          peeking++;
        } else if (s === SLIDE) {
          vy[i] -= 2 * dt; py[i] += vy[i] * dt;
          roll[i] = Math.sin(t[i] * 9 + ph[i]) * 0.2;
          if (py[i] <= fl[i]) {
            py[i] = fl[i]; st[i] = WANDER; t[i] = 0; dur[i] = rnd(2, 5); pitch[i] = 0;
            yaw[i] += rnd(-1.4, 1.4);
          }
        } else if (s === FALL) {
          vy[i] -= GRAV * dt;
          px[i] += vx[i] * dt; py[i] += vy[i] * dt; pz[i] += vz[i] * dt;
          pitch[i] += spin[i] * dt;
          if (clampOut(i)) { vx[i] *= -0.3; vz[i] *= -0.3; }
          if (py[i] <= fl[i]) {
            py[i] = fl[i];
            if (vy[i] < -5) { vy[i] *= -0.25; vx[i] *= 0.5; vz[i] *= 0.5; spin[i] *= 0.5; }
            else { st[i] = PILE; pitch[i] = random() < 0.5 ? rnd(-1.5, 1.5) : 0; yaw[i] = rnd(0, 6.28); }
          }
        } else if (s === WANDER) {
          if (t[i] > dur[i]) { st[i] = HIDE; t[i] = 0; continue; }
          px[i] += Math.sin(yaw[i]) * 1.3 * dt; pz[i] += Math.cos(yaw[i]) * 1.3 * dt;
          if (clampOut(i)) yaw[i] += Math.PI * 0.75;
          ph[i] += dt * 11;
        } else if (s === PILE) {
          roll[i] = Math.sin(time * 3 + ph[i]) * 0.12;
        } else if (s === HIDE && t[i] > 0.35) { st[i] = DEAD; continue; }
        live++;
      }
      // instance matrices, species = i % SPECIES
      for (const m of meshes) m.count = 0;
      for (let i = 0; i < MAX_AGENTS; i++) {
        const s = st[i];
        if (s === DEAD) continue;
        let k = sc[i];
        if (s === MEMBER) { if (t[i] < 0.02) continue; k *= t[i]; live++; }
        else if (s === HIDE) k *= Math.max(0, 1 - t[i] / 0.35);
        const waddle = s === MEMBER || s === WANDER;
        const bob = waddle ? Math.abs(Math.sin(ph[i])) * 0.12 * k : 0;
        const r = waddle ? Math.sin(ph[i]) * 0.28 : roll[i];
        const m = meshes[i % SPECIES];
        _q.setFromEuler(_e.set(pitch[i], yaw[i], r, 'YXZ'));
        m.setMatrixAt(m.count++, _m.compose(_p.set(px[i], py[i] + bob, pz[i]), _q, _s.set(k, k, k)));
      }
      for (const m of meshes) m.instanceMatrix.needsUpdate = true;
      api.live = live; api.peeking = peeking;
    },
    dispose() {
      alive = false;
      for (const m of meshes) { scene.remove(m); m.geometry.dispose(); m.dispose(); }
      mat.dispose();
    },
  };
  return api;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
