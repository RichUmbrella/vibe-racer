// node --import ./tools/test/register.mjs tools/test/testbed2_ai_sim.mjs [seed] [skill] -- 8 AI karts, 3 laps on the testbed2 route graph (lap-scheduled variants, halfpipe, banked corners, bobbing bridge); asserts all finish, no respawns, no stall > 3 s
import * as THREE from 'three';
const [, , SEED = '1', SKILL = '0.88'] = process.argv;
let seed = +SEED; Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const S = new URL('../../src/', import.meta.url).href;
const { bus } = await import(S + 'bus.js');
const { CHARACTERS } = await import(S + 'data.js');
const { Kart, resolveKartCollisions } = await import(S + 'kart.js');
const { createAI } = await import(S + 'ai.js');
const { createRace } = await import(S + 'race.js');
const { createItemSystem } = await import(S + 'items.js');
const { createHazardSystem } = await import(S + 'hazards.js');
const stages = (await import(S + 'stages.js')).createStages(bus);
const { makeTrack } = await import(S + 'world/road.js');
const { buildLayout } = await import(S + 'world/courses/testbed2.js');
const assert = (await import('node:assert/strict')).default;
const scene = new THREE.Scene();
const track = makeTrack(scene, buildLayout(), []);
const ev = {}; const resp = [];
for (const n of ['route-change', 'segment-ready', 'segment-retired', 'jump', 'land', 'respawn', 'hazard-hit', 'spin', 'finish', 'wall-hit', 'hit']) bus.on(n, (e) => { ev[n] = (ev[n] || 0) + 1; if (n === 'respawn') resp.push([e.kart.name, e.kart.route, track.route(e.kart).samples[e.kart.trackIndex].segment, e.kart.lap]); });
const karts = CHARACTERS.slice(0, 8).map((c, i) => new Kart({ character: c, isPlayer: false, speedMul: 1 }));
karts.forEach((k, i) => { scene.add(k.mesh); k.reset(track.startGrid[i].position, track.startGrid[i].heading); k.frozen = true; });
const ais = karts.map((k) => createAI(k, track, { skill: +SKILL }));
const race = createRace({ track, karts, totalLaps: 3, bus });
const items = createItemSystem({ scene, track, karts, bus });
const hazards = createHazardSystem({ track, karts, bus, items });
const dt = 1 / 60;
let t = 0, maxStuck = 0, stuckAt = null; const stuck = new Map(karts.map((k) => [k, 0]));
const slowU = {};
for (let f = 0; f < 60 * 400; f++) {
  t += dt;
  if (f === 240) { for (const k of karts) k.frozen = false; bus.emit('go', {}); }
  const ctx = { karts, race, items, hazards: hazards.all, player: karts[0] };
  for (const ai of ais) ai.update(dt, ctx);
  for (const k of karts) k.update(dt, track);
  resolveKartCollisions(karts, bus);
  items.update(dt); hazards.update(dt); race.update(dt);
  track.update(dt, t, karts[0].position, stages.update(dt, karts[0], 3, track.length));
  for (const k of karts) {
    if (f > 400 && !k.finished) {
      const s = Math.abs(k.speed) < 4 ? stuck.get(k) + dt : 0; stuck.set(k, s);
      if (s > maxStuck) { maxStuck = s; stuckAt = [k.name, track.route(k).samples[k.trackIndex].segment, k.lap]; }
      if (Math.abs(k.speed) < 15 && k.spinTime <= 0) { const key = k.trackU.toFixed(2); slowU[key] = (slowU[key] || 0) + 1; }
    }
  }
  if (karts.every((k) => k.finished)) break;
}
const st = race.standings();
const slow = Object.entries(slowU).sort((a, b) => b[1] - a[1]).slice(0, 6);
console.log(JSON.stringify({ seed: +SEED, skill: +SKILL, t: +t.toFixed(1), finished: karts.filter((k) => k.finished).length,
  times: st.map((s) => s.finishTime && +s.finishTime.toFixed(1)), bestLaps: st.map((s) => s.bestLap && +s.bestLap.toFixed(1)),
  maxStuck: +maxStuck.toFixed(2), stuckAt, respawns: resp, ev, slow }));
assert.equal(karts.filter((k) => k.finished).length, 8, 'all 8 finished');
assert.equal(resp.length, 0, 'no respawns');
assert.ok(maxStuck <= 3, `no stall over 3 s (${maxStuck.toFixed(2)})`);
assert.equal(ev['route-change'], 16, 'two route changes per kart');
assert.equal(ev['segment-ready'], 2, 'chordA and chordB readied once');
assert.equal(ev['segment-retired'], 2, 'lobeA and lobeB retired once');
console.log('PASS');
