// Node check for The Context Window's world visuals (src/world/courses/context/world.js) with a mock ctx: builds,
// runs 10,000 frames across stages (natural and window.__forceStage), checks the rule strikes, the meter label redraws
// only on change, no scene growth, and a clean dispose. Run: node --import ./tools/test/register.mjs tools/test/context_world_test.mjs
import assert from 'node:assert/strict';
import * as THREE from 'three';

const { createContextWorld } = await import('../../src/world/courses/context/world.js');
const { bus } = await import('../../src/bus.js');

// a ring road spiralling round a tower, plus a 'summary' chord
const ring = (n, r, y0, y1) => Array.from({ length: n }, (_, i) => { const t = (i / n) * Math.PI * 2; return { pos: new THREE.Vector3(r * Math.sin(t), y0 + (y1 - y0) * (i / n), r * Math.cos(t)) }; });
const segments = {
  start: { root: new THREE.Group(), samples: ring(400, 220, 0, 80), length: 1400, role: 'shared' },
  tldr: { root: new THREE.Group(), samples: ring(60, 120, 40, 40), length: 300, role: 'summary' },
};
const ctx = {
  graph: {}, segments,
  tower: { center: new THREE.Vector3(0, 0, 0), radius: 40, height: 180 },
  waterfall: { top: new THREE.Vector3(300, 120, 0), bottom: new THREE.Vector3(330, 20, 20), width: 24 },
  halfpipe: { segment: 'start', d0: 100, d1: 300 }, bridge: { segment: 'start', d0: 500, d1: 600, pads: [] },
  hazardLanes: [], bounds: new THREE.Box3(new THREE.Vector3(-260, -10, -260), new THREE.Vector3(360, 200, 260)),
};
const scene = new THREE.Scene();
const world = createContextWorld(scene, null, ctx);
const nChildren = scene.children.length;
assert.ok(scene.fog && scene.background?.isColor, 'fog + background set');
let draws = 0;
scene.traverse((o) => { if (o.isMesh || o.isPoints) draws++; });
assert.ok(draws <= 40, `draw calls ${draws}`);

const towerText = scene.children.find((o) => o.material?.uniforms?.uStrike);
const strike = towerText.material.uniforms.uStrike.value;
const stage = { lap: 1, totalLaps: 3, index: 0, blend: 0, intensity: 0 };
const focus = new THREE.Vector3();
let t = 0;
const N = 10000;
for (let f = 0; f < N; f++) {
  const dt = 1 / 60; t += dt;
  const u = f / N; // natural race: intensity 0 -> 1, blend eases toward lap index
  stage.intensity = u; stage.index = Math.min(2, Math.floor(u * 3)); stage.lap = stage.index + 1;
  stage.blend += Math.sign(stage.index - stage.blend) * Math.min(Math.abs(stage.index - stage.blend), dt * 0.5);
  if (f === 4000) { assert.equal(strike[3], 0, 'shortcut not struck before its chord is ready'); bus.emit('segment-ready', { segment: 'tldr' }); }
  focus.set(Math.sin(t) * 200, 40, Math.cos(t) * 200);
  world.update(dt, t, focus, stage);
  for (const v of strike) assert.ok(Number.isFinite(v));
  if (f === 4100) assert.equal(strike[3], 1, 'shortcut struck right after segment-ready');
}
assert.equal(scene.children.length, nChildren, 'no scene growth');
assert.equal(strike[7], 1, 'remember everything struck'); assert.equal(strike[0], 1, 'be helpful struck by lap 3');
assert.equal(strike[2], 0, 'edge of the context never struck');
const meter = scene.children.find((o) => o.material?.uniforms?.uFill);
assert.ok(Math.abs(meter.material.uniforms.uFill.value - 1) < 1e-6, 'meter full on lap 3');

// forced stages (screenshots) and a new race resets the shortcut flag
bus.emit('route-reset', { segments: ['start'] });
globalThis.__forceStage = 0;
for (let f = 0; f < 300; f++) world.update(1 / 60, t += 1 / 60, focus, stage);
assert.ok(strike.every((v) => v === 0), 'all rules restored on stage 0');
assert.ok(Math.abs(meter.material.uniforms.uFill.value - 0.4) < 1e-6, 'meter 40% on stage 0');
globalThis.__forceStage = 1;
for (let f = 0; f < 300; f++) world.update(1 / 60, t += 1 / 60, focus, stage);
assert.equal(strike[3], 1, 'shortcut struck on forced stage 1');
assert.ok(Math.abs(meter.material.uniforms.uFill.value - 0.85) < 1e-6, 'meter 85% on stage 1');
delete globalThis.__forceStage;

world.dispose();
assert.equal(scene.fog, null); assert.equal(scene.background, null);
console.log(`context world ok: ${draws} draw calls, ${N} frames`);
