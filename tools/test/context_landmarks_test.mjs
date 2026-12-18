// Node check for The Context Window landmarks (src/world/courses/context/landmarks.js) on the real layout, set pieces and
// forgetting module: every variant gets its landmarks, a "player" drives laps 1-3 along each lap's route for 10,000
// frames (segment-ready / segment-retired as the laps change), the landmarks react (gate stamps, breakpoints, the duck,
// typing), the diff blocks snap in / peel off, no NaN matrices, no scene growth, <= 40 draw calls and a clean dispose.
// Run: node --import ./tools/test/register.mjs tools/test/context_landmarks_test.mjs
import assert from 'node:assert/strict';
import * as THREE from 'three';

const S = new URL('../../src/', import.meta.url).href;
const { bus } = await import(S + 'bus.js');
const L = await import(S + 'world/courses/context/layout.js');
const { createSetPieces } = await import(S + 'world/courses/context/setpieces.js');
const { createForgetting } = await import(S + 'world/courses/context/forgetting.js');
const { createLandmarks } = await import(S + 'world/courses/context/landmarks.js');

const scene = new THREE.Scene();
const geo = L.buildLayout();
const pieces = createSetPieces(scene, null, geo, null);
const ctx = { graph: geo.graph, segments: pieces.segments, tower: { center: L.TOWER_BODY.base, radius: L.TOWER_BODY.radius, height: L.TOWER_BODY.height },
  waterfall: { top: new THREE.Vector3(), bottom: new THREE.Vector3(0, -40, 0), width: 30 }, halfpipe: L.HALFPIPE, bridge: { ...L.BRIDGE, pads: pieces.pads },
  hazardLanes: L.HAZARD_LANES, bounds: L.boundsOf(geo) };
const forgetting = createForgetting(scene, null, ctx);
ctx.geo = geo;

const fx = {};
bus.on('context-fx', (e) => { fx[e.kind] = (fx[e.kind] || 0) + 1; });
const before = new Set(scene.children);
const lm = createLandmarks(scene, null, ctx);
const mine = scene.children.filter((o) => !before.has(o));
const nChildren = scene.children.length;
let draws = 0;
for (const o of mine) o.traverse((x) => { if (x.isMesh || x.isPoints) draws++; });
assert.ok(draws > 15 && draws <= 40, `draw calls ${draws}`);
const byName = (n) => mine.find((o) => o.name === 'context-landmark-' + n);
const shownCount = (m) => { let c = 0; const a = m.instanceMatrix.array; for (let i = 0; i < m.count; i++) if (a[i * 16] !== 0 || a[i * 16 + 5] !== 0) c++; return c; };
const finite = (m) => m.instanceMatrix.array.every(Number.isFinite);

// tracked disposal
const disposed = new Set();
const watch = new Set();
for (const o of mine) o.traverse((x) => { if (x.geometry) watch.add(x.geometry); for (const m of [x.material].flat()) if (m) { watch.add(m); if (m.uniforms) for (const u of Object.values(m.uniforms)) if (u.value?.isTexture) watch.add(u.value); } });
for (const w of watch) w.addEventListener('dispose', () => disposed.add(w));

// a fake player kart driving each lap's route
const player = { position: new THREE.Vector3(), route: 0, trackIndex: 0, progress: 0, lap: 1 };
const stage = { lap: 1, totalLaps: 3, index: 0, blend: 0, intensity: 0 };
bus.emit('route-reset', { segments: geo.graph.variants[0] });
bus.emit('lap', { kart: player });
const N = 10000, dt = 1 / 60;
let t = 0, d = 0, lap = 1;
const seen = { gates: [0, 0, 0], loop: [0, 0, 0], canyon: [0, 0, 0], bugs: [0, 0, 0], bp: [0, 0, 0], plus: 0, minus: 0 };
const lapLen = (l) => geo.routes[geo.routeForLap(l)].length;
for (let f = 0; f < N; f++) {
  t += dt;
  const g = geo.routes[geo.routeForLap(lap)];
  d += (lapLen(lap) * 3 / N) * 0.98; // three laps over the run
  if (d >= g.length && lap < 3) {
    // line crossed: next lap's segments ready, the old lap's own segments retired
    d -= g.length; lap++;
    const prev = new Set(geo.graph.variants[geo.routeForLap(lap - 1)]), next = geo.graph.variants[geo.routeForLap(lap)];
    for (const s of next) if (!prev.has(s)) bus.emit('segment-ready', { segment: s });
    for (const s of prev) if (!next.includes(s)) bus.emit('segment-retired', { segment: s });
    bus.emit('route-change', { kart: player, variant: geo.routeForLap(lap) });
  }
  const gl = geo.routes[geo.routeForLap(lap)], i = Math.round(d / gl.ds) % gl.N;
  player.route = geo.routeForLap(lap); player.trackIndex = i; player.lap = lap; player.progress = (lap - 1 + d / gl.length) * gl.length;
  player.position.copy(gl.samples[i].pos).setY(gl.samples[i].pos.y + 1);
  stage.lap = lap; stage.index = lap - 1; stage.intensity = f / N;
  stage.blend += Math.sign(stage.index - stage.blend) * Math.min(Math.abs(stage.index - stage.blend), dt * 0.5);
  forgetting.update(dt, t, player.position, stage);
  lm.update(dt, t, player.position, stage);
  const v = lap - 1;
  if (f % 50 === 0) {
    seen.gates[v] = Math.max(seen.gates[v], shownCount(byName('gates')));
    seen.loop[v] = Math.max(seen.loop[v], shownCount(byName('loop')));
    seen.canyon[v] = Math.max(seen.canyon[v], shownCount(byName('canyon')));
    seen.bugs[v] = Math.max(seen.bugs[v], shownCount(byName('bugs')));
    seen.bp[v] = Math.max(seen.bp[v], shownCount(byName('breakpoints')));
    seen.plus = Math.max(seen.plus, shownCount(byName('diff-plus')));
    seen.minus = Math.max(seen.minus, shownCount(byName('diff-minus')));
    for (const o of mine) if (o.isInstancedMesh) assert.ok(finite(o), `finite matrices: ${o.name}`);
    assert.ok(byName('caret').position.toArray().every(Number.isFinite), 'caret finite');
  }
}
console.log(JSON.stringify(lm.info));
console.log('seen per lap', JSON.stringify(seen), 'fx', JSON.stringify(fx));
for (const k of ['gates', 'loop', 'canyon', 'bugs', 'bp']) for (let v = 0; v < 3; v++) assert.ok(seen[k][v] > 0, `${k} shown on lap ${v + 1}`);
assert.ok(seen.plus > 50 && seen.minus > 50, 'diff blocks shown');
for (const k of ['type', 'gate-pass', 'breakpoint', 'quack']) assert.ok(fx[k] > 0, `fx ${k}`);
assert.ok((fx['gate-pass'] || 0) + (fx['gate-fail'] || 0) >= 9, 'player stamped most gates');
assert.equal(scene.children.length, nChildren, 'no scene growth');

// forced stage + a fresh race resets cleanly
globalThis.__forceStage = 0;
bus.emit('route-reset', { segments: geo.graph.variants[0] });
for (let f = 0; f < 300; f++) lm.update(dt, t += dt, player.position, { lap: 1, totalLaps: 3, index: 0, blend: 0, intensity: 0 });
delete globalThis.__forceStage;
assert.equal(shownCount(byName('diff-plus')), 0, 'no + blocks before any summary is ready');
assert.ok(shownCount(byName('diff-minus')) > 50, '- blocks back on reset');
lm.update(dt, t, null, undefined); // no focus / stage: no throw

lm.dispose();
lm.dispose(); // idempotent
for (const o of mine) assert.ok(!scene.children.includes(o), `removed ${o.name}`);
const leaked = [...watch].filter((w) => !disposed.has(w));
assert.equal(leaked.length, 0, `undisposed: ${leaked.map((w) => w.type || w.name).join(', ')}`);
bus.emit('segment-ready', { segment: 'thread' }); // listeners gone: no throw
forgetting.dispose();
console.log(`context landmarks ok: ${draws} draw calls, ${N} frames`);
