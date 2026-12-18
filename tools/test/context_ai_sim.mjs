// node --import ./tools/test/register.mjs tools/test/context_ai_sim.mjs [seed] [skill] -- 8 AI karts, 3 laps on The Context
// Window route graph (three different laps: tower spiral + waterfall, figure-8 over the halfpipe on the bobbing bridge,
// the TL;DR plunge + banked sweeper); asserts all finish, no respawns, no stall > 3 s (away from item hazards), course
// wall-hits < 150 (Firewall item contacts reported apart), two route changes per kart, each later lap's segments readied
// and each earlier lap's retired once.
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
const L = await import(S + 'world/courses/context/layout.js');
const { buildLayout, waterfallTokens } = L;
const { createSetPieces } = await import(S + 'world/courses/context/setpieces.js');
const { createForgetting } = await import(S + 'world/courses/context/forgetting.js');
const assert = (await import('node:assert/strict')).default;
const scene = new THREE.Scene();
const geo = buildLayout();
const track = makeTrack(scene, geo, []);
track.tokenSpots = waterfallTokens(geo);
// the real segment roots + forgetting.js (crumble / assemble from the route events): no kart may ever be on a hidden root
const pieces = createSetPieces(scene, null, geo, null);
const forgetting = createForgetting(scene, null, { graph: geo.graph, segments: pieces.segments, tower: { center: L.TOWER_BODY.base, radius: L.TOWER_BODY.radius, height: L.TOWER_BODY.height },
  waterfall: { top: new THREE.Vector3(), bottom: new THREE.Vector3(0, -40, 0), width: 30 }, halfpipe: L.HALFPIPE, bridge: { ...L.BRIDGE, pads: pieces.pads }, hazardLanes: L.HAZARD_LANES, bounds: L.boundsOf(geo) });
track.hazards.push(...forgetting.hazards);
let onHidden = 0; const onHiddenEx = [];
const ev = {}; const resp = []; const wallAt = {};
const segOf = (k) => track.route(k).samples[k.trackIndex]?.segment;
for (const n of ['route-change', 'segment-ready', 'segment-retired', 'jump', 'land', 'respawn', 'hazard-hit', 'spin', 'finish', 'wall-hit', 'hit', 'token']) bus.on(n, (e) => {
  ev[n] = (ev[n] || 0) + 1;
  if (n === 'respawn') resp.push([e.kart.name, e.kart.route, segOf(e.kart), e.kart.lap]);
  if (n === 'wall-hit') { const key = segOf(e.kart) + (e.strength === 0.9 ? ' (firewall)' : ''); wallAt[key] = (wallAt[key] || 0) + 1; }
});
const karts = CHARACTERS.slice(0, 8).map((c) => new Kart({ character: c, isPlayer: false, speedMul: 1 }));
karts.forEach((k, i) => { scene.add(k.mesh); k.reset(track.startGrid[i].position, track.startGrid[i].heading); k.frozen = true; });
const ais = karts.map((k) => createAI(k, track, { skill: +SKILL }));
const race = createRace({ track, karts, totalLaps: 3, bus });
const items = createItemSystem({ scene, track, karts, bus });
const hazards = createHazardSystem({ track, karts, bus, items });
const dt = 1 / 60;
// stalls: all, and excluding karts held by an item hazard (a Firewall pin is an item/AI matter, not the layout's)
let t = 0, maxStuck = 0, stuckAt = null, maxCourseStuck = 0, courseStuckAt = null;
const stuck = new Map(karts.map((k) => [k, 0])), courseStuck = new Map(karts.map((k) => [k, 0]));
const nearItem = (k) => items.hazards.some((h) => Math.hypot(h.position.x - k.position.x, h.position.z - k.position.z) < 6);
for (let f = 0; f < 60 * 400; f++) {
  t += dt;
  if (f === 240) { for (const k of karts) k.frozen = false; bus.emit('go', {}); }
  const ctx = { karts, race, items, hazards: hazards.all, player: karts[0] };
  for (const ai of ais) ai.update(dt, ctx);
  for (const k of karts) k.update(dt, track);
  resolveKartCollisions(karts, bus);
  items.update(dt); hazards.update(dt); race.update(dt);
  const stage = stages.update(dt, karts[0], 3, track.length);
  track.update(dt, t, karts[0].position, stage);
  forgetting.update(dt, t, karts[0].position, stage);
  for (const k of karts) { const seg = segOf(k); if (!k.finished && !pieces.segments[seg].root.visible) { onHidden++; if (onHiddenEx.length < 3) onHiddenEx.push([k.name, seg, k.lap, +t.toFixed(1)]); } }
  for (const k of karts) {
    if (f > 400 && !k.finished) {
      const s = Math.abs(k.speed) < 4 ? stuck.get(k) + dt : 0; stuck.set(k, s);
      if (s > maxStuck) { maxStuck = s; stuckAt = [k.name, segOf(k), k.lap]; }
      const c = Math.abs(k.speed) < 4 && !nearItem(k) ? courseStuck.get(k) + dt : 0; courseStuck.set(k, c);
      if (c > maxCourseStuck) { maxCourseStuck = c; courseStuckAt = [k.name, segOf(k), k.lap]; }
    }
  }
  if (karts.every((k) => k.finished)) break;
}
const st = race.standings();
console.log(JSON.stringify({ seed: +SEED, skill: +SKILL, t: +t.toFixed(1), finished: karts.filter((k) => k.finished).length,
  times: st.map((s) => s.finishTime && +s.finishTime.toFixed(1)), bestLaps: st.map((s) => s.bestLap && +s.bestLap.toFixed(1)),
  maxStuck: +maxStuck.toFixed(2), stuckAt, maxCourseStuck: +maxCourseStuck.toFixed(2), courseStuckAt, respawns: resp, ev, wallAt }));
assert.equal(karts.filter((k) => k.finished).length, 8, 'all 8 finished');
assert.equal(resp.length, 0, 'no respawns');
assert.equal(onHidden, 0, `no kart on a hidden (crumbled / not yet assembled) segment ${JSON.stringify(onHiddenEx)}`);
assert.ok(maxCourseStuck <= 3, `no stall over 3 s away from item hazards (${maxCourseStuck.toFixed(2)})`);
const courseWalls = Object.entries(wallAt).filter(([k]) => !k.includes('firewall')).reduce((a, [, v]) => a + v, 0);
console.log(`wall-hits: ${courseWalls} on the course walls, ${(ev['wall-hit'] || 0) - courseWalls} Firewall item contacts`);
assert.ok(courseWalls < 150, `course wall-hits ${courseWalls} < 150`);
// 16 = two per kart; more when a kart pinned by a Firewall just past the line reverses back over it (it re-switches)
assert.ok(ev['route-change'] >= 16 && karts.every((k) => k.route === 2), `route changes ${ev['route-change']}, every kart ends on the lap-3 route`);
const V = L.CONTEXT.routes.variants, later = new Set(V.slice(1).flat().filter((n) => !V[0].includes(n))), gone = new Set(V.slice(0, 2).flat().filter((n) => !V[2].includes(n)));
assert.equal(ev['segment-ready'], later.size, `${[...later]} readied once`);
assert.equal(ev['segment-retired'], gone.size, `${[...gone]} retired once`);
console.log('PASS');
