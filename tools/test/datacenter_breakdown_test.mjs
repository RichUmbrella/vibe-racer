// Node check for the Cloud Nine Datacenter breakdown (src/world/courses/datacenter/breakdown.js) with a mock ctx:
// hazard limits per stage, hazards inside hazardLanes, a clear lane beside every hazard, sub agents growing with the
// stage, and no growth over 10,000 frames. Run: node --expose-gc --import ./tools/test/register.mjs tools/test/datacenter_breakdown_test.mjs
import assert from 'node:assert/strict';
import * as THREE from 'three';

// kart.js paints a number plate on a canvas when building a mascot: give it an inert 2D context
const inert = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : inert), apply: () => inert, set: () => true });
globalThis.document = { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => inert }) };

const { buildCenterline } = await import('../../src/world/centerline.js');
const { createBreakdown } = await import('../../src/world/courses/datacenter/breakdown.js');
const { bus } = await import('../../src/bus.js');

// an oval with rows of racks behind both walls, vents beside the road, three hazard lanes
const geo = buildCenterline({ points: Array.from({ length: 40 }, (_, i) => { const t = (i / 40) * Math.PI * 2; return [260 * Math.sin(t), 0, 140 * Math.cos(t)]; }) });
const S = geo.samples, N = S.length;
const racks = [], vents = [];
for (let i = 0; i < N; i += Math.round(4 / geo.ds)) for (const side of [-1, 1]) {
  const s = S[i], lat = side * 24;
  racks.push({ position: s.pos.clone().addScaledVector(s.right, lat), height: 3 + ((i * 7) % 10), width: 3, depth: 1.2, facing: s.right.clone().multiplyScalar(-side) });
}
for (let i = 0; i < N; i += Math.round(60 / geo.ds)) {
  const s = S[i], side = i % 2 ? 1 : -1;
  vents.push({ position: s.pos.clone().addScaledVector(s.right, side * 19.5).setY(0.3), dir: s.right.clone().multiplyScalar(-side) });
}
const hazardLanes = [{ u0: 0.05, u1: 0.3 }, { u0: 0.4, u1: 0.62 }, { u0: 0.7, u1: 0.98 }];
const ctx = { geo, racks, vents, hazardLanes, bounds: new THREE.Box3().setFromPoints(S.map((s) => s.pos)), ceilingY: 40 };

let audio = null;
bus.on('course-audio', (e) => { audio = e; });
const scene = new THREE.Scene();
const bd = createBreakdown(scene, null, ctx);
assert.equal(audio?.id, 'datacenter', 'course-audio flag on create');
const hazards = bd.hazards, nHaz = hazards.length, nChildren = scene.children.length;

const LIMIT = [0, 6, 14];
const inLane = (u, r) => hazardLanes.some(({ u0, u1 }) => u - r / geo.length >= u0 && u + r / geo.length <= u1);
const KART_R = 1.3, MIN_GAP = 4;
function checkFair(idx) {
  const act = hazards.filter((h) => h.active);
  assert.ok(act.length <= LIMIT[idx], `stage ${idx}: ${act.length} hazards > ${LIMIT[idx]}`);
  const info = act.map((h) => ({ h, c: geo.getClosest(h.position) }));
  for (const { h, c } of info) {
    assert.ok(inLane(c.u, h.radius), `hazard ${h.type} at u ${c.u.toFixed(3)} outside hazardLanes`);
    // every active hazard within 20 units along the road, as blocked lateral spans; the biggest gap must fit a kart
    const spans = info.filter((o) => { const d = Math.abs(o.c.index - c.index); return Math.min(d, N - d) * geo.ds < 20; })
      .map((o) => [o.c.lateral - o.h.radius - KART_R, o.c.lateral + o.h.radius + KART_R]).sort((a, b) => a[0] - b[0]);
    let edge = -12, gap = 0;
    for (const [a, b] of spans) { gap = Math.max(gap, a - edge); edge = Math.max(edge, b); }
    gap = Math.max(gap, 12 - edge);
    assert.ok(gap >= MIN_GAP, `no clear lane near ${h.type} hazard at u ${c.u.toFixed(3)} (gap ${gap.toFixed(1)})`);
  }
  return act.length;
}

const stage = { lap: 1, totalLaps: 3, index: 0, blend: 0, intensity: 0 };
const focus = new THREE.Vector3();
let time = 0, si = 0;
const dt = 1 / 60;
function frame() {
  time += dt;
  stage.blend += (stage.index - stage.blend) * (1 - Math.exp(-1.5 * dt));
  stage.intensity = Math.min(1, stage.intensity + dt / 150);
  si = (si + Math.round((38 * dt) / geo.ds)) % N; // the player drives at ~38 units/s
  focus.copy(S[si].pos);
  bd.update(dt, time, focus, stage);
}

const report = [];
for (const idx of [0, 1, 2]) {
  stage.index = idx; stage.lap = idx + 1;
  let maxHaz = 0, sumLive = 0, maxLive = 0;
  for (let f = 0; f < 1800; f++) { // 30 s per stage
    frame();
    if (f % 10 === 0) maxHaz = Math.max(maxHaz, checkFair(idx));
    if (f >= 900) { sumLive += bd.liveSubagents; maxLive = Math.max(maxLive, bd.liveSubagents); }
  }
  report.push({ idx, maxHaz, avgLive: Math.round(sumLive / 900), maxLive });
}
console.table(report);
assert.equal(report[0].maxHaz, 0, 'lap 1 has no hazards');
assert.ok(report[0].maxLive <= 3, 'lap 1: at most a couple of peeking sub agents');
assert.ok(report[1].avgLive > report[0].avgLive && report[2].avgLive > report[1].avgLive, 'sub agents grow with the stage');
assert.ok(report[1].maxHaz > 0 && report[2].maxHaz > report[1].maxHaz, 'hazards escalate');

// 10,000 frames at full meltdown: no array growth, no heap growth beyond noise
global.gc?.();
const heap0 = process.memoryUsage().heapUsed;
for (let f = 0; f < 10000; f++) { frame(); if (f % 500 === 0) checkFair(2); }
global.gc?.();
const heapDelta = (process.memoryUsage().heapUsed - heap0) / 1048576;
assert.equal(hazards.length, nHaz, 'hazard array grew');
assert.equal(bd.hazards, hazards, 'hazard array replaced');
assert.equal(scene.children.length, nChildren, 'scene grew');
console.log(`10k frames: heap delta ${heapDelta.toFixed(2)} MB${global.gc ? '' : ' (run with --expose-gc for a reliable number)'}`);
if (global.gc) assert.ok(heapDelta < 2, `heap grew ${heapDelta.toFixed(2)} MB over 10k frames`);

// per-frame allocation probe: a short burst with GC off should not climb
const h1 = process.memoryUsage().heapUsed;
for (let f = 0; f < 600; f++) frame();
console.log(`600 frames without gc: +${((process.memoryUsage().heapUsed - h1) / 1024).toFixed(0)} KB`);

// dropping back to lap 1 (a new race on the same course) clears the breakdown
stage.index = 0; stage.blend = 0; stage.intensity = 0;
frame();
assert.equal(hazards.filter((h) => h.active).length, 0, 'reset clears hazards');

await new Promise((r) => setTimeout(r, 1500)); // meshopt simplification resolves asynchronously
const tris = scene.children.filter((o) => o.name.startsWith('subagents-')).map((m) => m.geometry.index.count / 3);
bd.dispose();
assert.equal(audio?.id, null, 'course-audio cleared on dispose');
assert.equal(scene.children.length, 0, 'dispose removes everything');
console.log('hazards:', nHaz, 'children:', nChildren, `sub-agent tris: ${tris.join(',')}`);
console.log('OK');
