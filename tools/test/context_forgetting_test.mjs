// Node check for The Context Window forgetting module (src/world/courses/context/forgetting.js) with a mock ctx:
// segment visibility driven by segment-ready / segment-retired (and held while a kart is still on it), route-reset,
// the compaction moment, hazard limits per stage inside hazardLanes with a clear lane, and 10,000 frames without growth.
// Run: node --expose-gc --import ./tools/test/register.mjs tools/test/context_forgetting_test.mjs
import assert from 'node:assert/strict';
import * as THREE from 'three';

const { buildCenterline } = await import('../../src/world/centerline.js');
const { createForgetting } = await import('../../src/world/courses/context/forgetting.js');
const { bus } = await import('../../src/bus.js');

// an oval split into start | orig | home, plus a summary copy of orig pushed 70 units sideways
const geo = buildCenterline({ points: Array.from({ length: 40 }, (_, i) => { const t = (i / 40) * Math.PI * 2; return [300 * Math.sin(t), 20 * Math.sin(2 * t), 160 * Math.cos(t)]; }) });
const S = geo.samples, N = S.length, ds = geo.length / N;
const cut = (a, b) => S.slice(Math.round(a * N), Math.round(b * N));
const parts = { start: cut(0, 0.25), orig: cut(0.25, 0.5), home: cut(0.5, 1) };
parts.sum = parts.orig.map((s) => ({ pos: s.pos.clone().addScaledVector(s.right, 70), right: s.right, tangent: s.tangent }));
const role = { start: 'shared', orig: 'original', sum: 'summary', home: 'shared' };
const segments = {};
for (const name of Object.keys(parts)) segments[name] = { root: new THREE.Group(), samples: parts[name], length: parts[name].length * ds, role: role[name] };
const variants = [['start', 'orig', 'home'], ['start', 'sum', 'home']];
const graph = { variants, schedule: [0, 1, 1], routeForLap: (l) => [0, 1, 1][Math.min(3, Math.max(1, l)) - 1] };
const hazardLanes = [
  { segment: 'start', d0: 20, d1: segments.start.length - 20 },
  { segment: 'sum', d0: 10, d1: segments.sum.length - 10 },
  { segment: 'home', d0: 30, d1: segments.home.length - 30 },
];
const ctx = { graph, segments, hazardLanes, tower: { position: new THREE.Vector3(0, 30, 0), height: 80 }, bridge: { segment: 'home', d0: 100, d1: 150 },
  waterfall: null, halfpipe: null, bounds: new THREE.Box3().setFromPoints(S.map((s) => s.pos)) };

let audio = null; const fx = [];
bus.on('course-audio', (e) => { audio = e; });
bus.on('context-fx', (e) => fx.push(e.kind));
const scene = new THREE.Scene();
const fg = createForgetting(scene, null, ctx);
assert.equal(audio?.id, 'context', 'course-audio flag on create');
const hazards = fg.hazards, nHaz = hazards.length, nChildren = scene.children.length;
const vis = () => Object.fromEntries(Object.entries(segments).map(([n, s]) => [n, s.root.visible]));
assert.deepEqual(vis(), { start: true, orig: true, sum: false, home: true }, 'start state: summary hidden');

const stage = { lap: 1, totalLaps: 3, index: 0, blend: 0, intensity: 0 };
const focus = new THREE.Vector3();
let time = 0, si = 0;
const dt = 1 / 60;
function frame() {
  time += dt;
  stage.blend += (stage.index - stage.blend) * (1 - Math.exp(-1.5 * dt));
  stage.intensity = Math.min(1, stage.intensity + dt / 150);
  si = (si + Math.round((38 * dt) / ds)) % N;
  focus.copy(S[si].pos);
  fg.update(dt, time, focus, stage);
}
const run = (s) => { for (let f = 0; f < s * 60; f++) frame(); };

// ---- segment lifecycle
bus.emit('route-reset', { segments: variants[0] });
const kart = { route: 0, position: parts.orig[40].pos.clone() };
bus.emit('lap', { kart, lap: 1 }); // the module learns karts from bus events
bus.emit('segment-ready', { segment: 'sum' });
run(1);
assert.equal(segments.sum.root.visible, false, 'summary still assembling after 1 s');
run(2.3);
assert.equal(segments.sum.root.visible, true, 'summary assembled after ~3 s');
assert.ok(fx.includes('assemble'), 'assemble one-shot');
bus.emit('segment-retired', { segment: 'orig' });
run(1);
assert.equal(segments.orig.root.visible, true, 'retired segment held while a kart on its variant is still on it');
kart.position.copy(parts.home[200].pos);
run(1);
assert.equal(segments.orig.root.visible, false, 'crumbling once the kart has left');
assert.ok(fx.includes('crumble'), 'crumble one-shot');
run(3.5);
assert.equal(segments.orig.root.visible, false, 'crumbled');
bus.emit('route-reset', { segments: variants[0] });
assert.deepEqual(vis(), { start: true, orig: true, sum: false, home: true }, 'route-reset restores the start state');
// lap-2 layout for the hazard checks below
bus.emit('segment-ready', { segment: 'sum' }); bus.emit('segment-retired', { segment: 'orig' });
kart.position.set(1e4, 0, 1e4);
run(4);
assert.deepEqual(vis(), { start: true, orig: false, sum: true, home: true }, 'lap-2 layout');

// ---- hazards
const LIMIT = [0, 6, 12], KART_R = 1.3, MIN_GAP = 4;
function near(h) { // closest sample of the hazard's own segment
  const smp = segments[h.segment].samples; let bi = 0, bd = Infinity;
  smp.forEach((s, i) => { const d = s.pos.distanceToSquared(h.position); if (d < bd) { bd = d; bi = i; } });
  const s = smp[bi], lat = (h.position.x - s.pos.x) * s.right.x + (h.position.z - s.pos.z) * s.right.z;
  return { seg: h.segment, d: bi * ds, lat, pos: s.pos };
}
function checkFair(idx) {
  const act = hazards.filter((h) => h.active);
  assert.ok(act.length <= LIMIT[idx], `stage ${idx}: ${act.length} hazards > ${LIMIT[idx]}`);
  const info = act.map((h) => ({ h, c: near(h) }));
  for (const { h, c } of info) {
    assert.ok(h.segment, 'hazard has a segment');
    assert.ok(hazardLanes.some((l) => l.segment === c.seg && c.d - h.radius >= l.d0 && c.d + h.radius <= l.d1), `hazard ${h.type} outside hazardLanes (${c.seg} ${c.d.toFixed(0)})`);
    const spans = info.filter((o) => o.c.pos.distanceTo(c.pos) < 20).map((o) => [o.c.lat - o.h.radius - KART_R, o.c.lat + o.h.radius + KART_R]).sort((a, b) => a[0] - b[0]);
    let edge = -12, gap = 0;
    for (const [a, b] of spans) { gap = Math.max(gap, a - edge); edge = Math.max(edge, b); }
    gap = Math.max(gap, 12 - edge);
    assert.ok(gap >= MIN_GAP, `no clear lane near ${h.type} hazard (gap ${gap.toFixed(1)})`);
  }
  return act.length;
}
const report = [];
for (const idx of [0, 1, 2]) {
  stage.index = idx; stage.lap = idx + 1;
  let maxHaz = 0;
  const types = new Set();
  for (let f = 0; f < 900; f++) { frame(); if (f % 5 === 0) { maxHaz = Math.max(maxHaz, checkFair(idx)); hazards.forEach((h) => h.active && types.add(h.type)); } }
  report.push({ idx, maxHaz, types: [...types].join(',') });
}
console.table(report);
assert.equal(report[0].maxHaz, 0, 'lap 1 has no hazards');
assert.ok(report[1].maxHaz > 0 && report[2].maxHaz > report[1].maxHaz, 'hazards escalate');
assert.ok(!report[1].types.includes('push') && report[2].types.includes('push'), 'token storms only on lap 3');
assert.ok(fx.includes('compact'), 'compaction at stage 2');

// ---- 10,000 frames at stage 2, with ready/retire churn: no growth
global.gc?.();
const heap0 = process.memoryUsage().heapUsed;
for (let f = 0; f < 10000; f++) {
  frame();
  if (f % 500 === 0) checkFair(2);
  if (f % 2000 === 0) { bus.emit('route-reset', { segments: variants[0] }); bus.emit('segment-ready', { segment: 'sum' }); }
  if (f % 2000 === 1000) bus.emit('segment-retired', { segment: 'orig' });
}
global.gc?.();
const heapDelta = (process.memoryUsage().heapUsed - heap0) / 1048576;
assert.equal(hazards.length, nHaz, 'hazard array grew');
assert.equal(fg.hazards, hazards, 'hazard array replaced');
assert.equal(scene.children.length, nChildren, 'scene grew');
console.log(`10k frames: heap delta ${heapDelta.toFixed(2)} MB${global.gc ? '' : ' (run with --expose-gc for a reliable number)'}`);
if (global.gc) assert.ok(heapDelta < 2, `heap grew ${heapDelta.toFixed(2)} MB`);

stage.index = 0; stage.blend = 0; stage.intensity = 0;
frame();
assert.equal(hazards.filter((h) => h.active).length, 0, 'dropping to lap 1 clears hazards');
fg.dispose();
assert.equal(audio?.id, null, 'course-audio cleared on dispose');
assert.equal(scene.children.length, 0, 'dispose removes everything');
console.log('hazards:', nHaz, 'children:', nChildren);
console.log('OK');
