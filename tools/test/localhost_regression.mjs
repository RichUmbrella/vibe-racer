// node --import ./tools/test/register.mjs tools/test/localhost_regression.mjs [--print]
// Engine regression guard: Localhost centerline samples and a seeded 8-AI, 3-lap Localhost race (real Kart/AI/race/
// items/hazards) must hash exactly as recorded. Re-record EXPECTED only for an intended physics or layout change.
import * as THREE from 'three';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const EXPECTED = { samples: 'dfd96252ce06684c', race: '185bf6bdf662b97a' };
const S = new URL('../../src/', import.meta.url).href;
await import(S + 'assets.js'); // model loading draws uuids from Math.random: finish it before seeding so art edits don't shift the race
let seed = 7; Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const { bus } = await import(S + 'bus.js');
const { CHARACTERS } = await import(S + 'data.js');
const { Kart, resolveKartCollisions } = await import(S + 'kart.js');
const { createAI } = await import(S + 'ai.js');
const { createRace } = await import(S + 'race.js');
const { createItemSystem } = await import(S + 'items.js');
const { createHazardSystem } = await import(S + 'hazards.js');
const { buildCenterline } = await import(S + 'world/centerline.js');
const { makeTrack } = await import(S + 'world/road.js');
const { LOCALHOST } = await import(S + 'world/courses/localhost.js');
const h16 = (h) => h.digest('hex').slice(0, 16);

const geo = buildCenterline(LOCALHOST);
const hs = createHash('sha256');
for (const s of geo.samples) hs.update(`${s.pos.x},${s.pos.y},${s.pos.z},${s.tangent.x},${s.tangent.z},${s.curvature};`);
const samplesHash = h16(hs);

const scene = new THREE.Scene();
const track = makeTrack(scene, geo, []);
const karts = CHARACTERS.slice(0, 8).map((c) => new Kart({ character: c, isPlayer: false, speedMul: 1 }));
karts.forEach((k, i) => { scene.add(k.mesh); k.reset(track.startGrid[i].position, track.startGrid[i].heading); k.frozen = true; });
const ais = karts.map((k, i) => createAI(k, track, { skill: 0.7 + 0.04 * i }));
const race = createRace({ track, karts, totalLaps: 3, bus });
const items = createItemSystem({ scene, track, karts, bus });
const hazards = createHazardSystem({ track, karts, bus, items });
const hr = createHash('sha256');
const dt = 1 / 60;
let f = 0;
for (; f < 60 * 300; f++) {
  if (f === 240) { for (const k of karts) k.frozen = false; bus.emit('go', {}); }
  const ctx = { karts, race, items, hazards: hazards.all, player: karts[0] };
  for (const ai of ais) ai.update(dt, ctx);
  for (const k of karts) k.update(dt, track);
  resolveKartCollisions(karts, bus);
  items.update(dt); hazards.update(dt); race.update(dt);
  track.update(dt, f * dt, karts[0].position, null);
  if (f % 30 === 0) for (const k of karts) hr.update(`${k.position.x.toFixed(4)},${k.position.y.toFixed(4)},${k.position.z.toFixed(4)},${k.lap},${k.place};`);
  if (karts.every((k) => k.finished)) break;
}
for (const s of race.standings()) hr.update(`${s.name}:${s.finishTime?.toFixed(4)};`);
const raceHash = h16(hr);
console.log(JSON.stringify({ samples: samplesHash, race: raceHash, frames: f, finished: karts.filter((k) => k.finished).length }));
if (!process.argv.includes('--print')) {
  assert.equal(samplesHash, EXPECTED.samples, 'Localhost samples changed');
  assert.equal(raceHash, EXPECTED.race, 'seeded Localhost race changed');
  console.log('PASS localhost regression');
}
