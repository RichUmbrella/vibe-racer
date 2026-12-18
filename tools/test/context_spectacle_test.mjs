// Node check for The Context Window sky spectacle (src/world/courses/context/spectacle.js) on the real layout with a
// mock ctx: builds, draw-call budget, 10,000 frames across stages without errors, NaNs or scene growth, the lap-2
// summary page and lap-3 compaction start on a fake player route-change / stage advance and end on time, and a clean
// dispose. Run: node --import ./tools/test/register.mjs tools/test/context_spectacle_test.mjs
import assert from 'node:assert/strict';
import * as THREE from 'three';

const { createSpectacle } = await import('../../src/world/courses/context/spectacle.js');
const { buildLayout, boundsOf, TOWER_BODY } = await import('../../src/world/courses/context/layout.js');
const { bus } = await import('../../src/bus.js');

const geo = buildLayout();
const ctx = {
  graph: geo.graph, geo,
  segments: { start: { root: new THREE.Group(), samples: geo.routes[0].samples, length: geo.routes[0].length, role: 'shared' } },
  tower: { center: TOWER_BODY.base.clone(), radius: TOWER_BODY.radius, height: TOWER_BODY.height },
  bounds: boundsOf(geo),
};
const scene = new THREE.Scene();
const spec = createSpectacle(scene, null, ctx);
const nChildren = scene.children.length;
const byName = (n) => scene.getObjectByName(n);
const page = byName('spectacle-page'), sky = byName('spectacle-sky'), lev = byName('spectacle-leviathans');
assert.ok(page && sky && lev, 'objects named');
let draws = 0;
scene.traverse((o) => { if ((o.isMesh || o.isPoints) && o.visible) draws++; });
assert.ok(draws <= 12, `steady draw calls ${draws}`);
assert.ok(!page.visible && !sky.visible, 'lap-change effects hidden at rest');

const stage = { lap: 1, totalLaps: 3, index: 0, blend: 0, intensity: 0 };
const focus = new THREE.Vector3();
const player = { isPlayer: true, lap: 1 };
const levArr = lev.geometry.attributes.aP.array;
let t = 0, fxSeen = { 1: 0, 2: 0 }, started = null;
const N = 10000;
for (let f = 0; f < N; f++) {
  const dt = 1 / 60; t += dt;
  const u = f / N;
  stage.intensity = u;
  const idx = Math.min(2, Math.floor(u * 3));
  if (idx !== stage.index) {
    // the player crosses the line: race.js emits route-change first, then stages.js advances
    player.lap = idx + 1;
    bus.emit('route-change', { kart: player, variant: idx });
    assert.ok(spec.fx.t >= 0 && spec.fx.mode === (idx === 1 ? 1 : 2), `lap ${idx + 1} effect starts on route-change`);
    assert.equal(page.visible, idx === 1); assert.ok(sky.visible);
    started = f;
    stage.index = idx; stage.lap = idx + 1;
    bus.emit('stage-change', { index: idx, lap: idx + 1 }); // duplicate trigger must not restart it
  }
  stage.blend += Math.sign(stage.index - stage.blend) * Math.min(Math.abs(stage.index - stage.blend), dt * 0.5);
  if (f % 500 === 0) bus.emit('context-fx', { kind: 'crumble', position: focus });
  focus.set(Math.sin(t * 0.3) * 300, 40, Math.cos(t * 0.3) * 300);
  spec.update(dt, t, focus, stage);
  if (spec.fx.t >= 0) fxSeen[spec.fx.mode]++;
  if (started !== null && f - started === 5 * 60) { assert.equal(spec.fx.t, -1, 'effect ended within 5 s'); assert.ok(!page.visible && !sky.visible); }
  if (f % 97 === 0) for (const v of levArr) assert.ok(Number.isFinite(v), 'leviathan positions finite');
}
assert.ok(fxSeen[1] > 200 && fxSeen[1] < 300, `summary ran ${fxSeen[1]} frames`);
assert.ok(fxSeen[2] > 200 && fxSeen[2] < 300, `compaction ran ${fxSeen[2]} frames`);
assert.equal(scene.children.length, nChildren, 'no scene growth');
for (let i = 0; i < 3; i++) assert.equal(byName(`spectacle-agent-${i}`).material.uniforms.uWipe.value, 0, 'agent swap finished');

// forced stage jump (screenshots: no events) still fires; a new race resets
bus.emit('route-reset', { segments: ['start'] });
stage.index = 0; stage.blend = 0;
spec.update(1 / 60, t += 1 / 60, focus, stage);
stage.index = 1;
spec.update(1 / 60, t += 1 / 60, focus, stage);
assert.equal(spec.fx.mode, 1, 'stage advance without events triggers the summary');

spec.dispose();
assert.equal(scene.children.length, 0, 'dispose removes everything');
bus.emit('route-change', { kart: player, variant: 2 }); // listeners gone: must not throw
console.log(`context spectacle ok: ${draws} steady draw calls, ${N} frames, summary ${fxSeen[1]} / compaction ${fxSeen[2]} frames`);
