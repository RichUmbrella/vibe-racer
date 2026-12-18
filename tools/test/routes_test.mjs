// node --import ./tools/test/register.mjs tools/test/routes_test.mjs -- route-graph engine checks on 'testbed2':
// getClosest per variant where routes overlap, a full 8-AI race with a slow (lapped) kart checking per-kart route
// switching at the line, lap counting, places across variants and segment-ready/retired timing (each exactly once),
// then a bolt and a seeker following the route of their own lap.
import * as THREE from 'three';
import assert from 'node:assert/strict';
let seed = 11; Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const S = new URL('../../src/', import.meta.url).href;
const { bus } = await import(S + 'bus.js');
const { CHARACTERS } = await import(S + 'data.js');
const { Kart, resolveKartCollisions } = await import(S + 'kart.js');
const { createAI } = await import(S + 'ai.js');
const { createRace } = await import(S + 'race.js');
const { createItemSystem } = await import(S + 'items.js');
const { createHazardSystem } = await import(S + 'hazards.js');
const { makeTrack } = await import(S + 'world/road.js');
const { buildLayout } = await import(S + 'world/courses/testbed2.js');
const ok = (c, msg) => { assert.ok(c, msg); console.log('PASS ' + msg); };
const track = makeTrack(new THREE.Scene(), buildLayout(), []);
const [V0, V1, V2] = track.routes;
const seg = (v, d) => v.samples[Math.round(d / (v.length / v.N)) % v.N].segment;

// ---- 1. getClosest on the right variant where routes overlap (fork at the end of 'start', d = 240) ----
{
  const p = V1.samples[Math.round(262 / (V1.length / V1.N))].pos.clone().add(new THREE.Vector3(0, 0, -6)); // on chordA, 22 past the fork
  const a = V0.getClosest(p), b = V1.getClosest(p);
  // both roads cover this point: each variant must resolve it onto its own segment
  ok(V1.samples[b.index].segment === 'chordA' && Math.abs(Math.abs(b.lateral) - 6) < 0.6, `V1 resolves it on chordA (lateral ${b.lateral.toFixed(2)})`);
  ok(V0.samples[a.index].segment === 'lobeA' && Math.abs(a.lateral) < 12, `V0 resolves the same point on lobeA (lateral ${a.lateral.toFixed(2)})`);
}

// ---- 2. full race: 8 AI, kart 7 held slow so the leader laps it ----
const ev = { 'route-change': [], 'segment-ready': [], 'segment-retired': [], 'route-reset': [], respawn: 0 };
let t = 0;
const offs = ['route-change', 'segment-ready', 'segment-retired', 'route-reset'].map((n) => bus.on(n, (e) => ev[n].push({ ...e, t })));
offs.push(bus.on('respawn', (e) => { ev.respawn++; const k = e.kart; console.log('respawn', k.name, 'lap', k.lap, 'route', k.route, 't', t.toFixed(1), 'pos', k.position.toArray().map((x) => x.toFixed(1)).join()); }));
const karts = CHARACTERS.slice(0, 8).map((c) => new Kart({ character: c, isPlayer: false, speedMul: 1 }));
karts.forEach((k, i) => { k.reset(track.startGrid[i].position, track.startGrid[i].heading); k.frozen = true; });
const slow = karts[7];
const ais = karts.map((k) => createAI(k, track, { skill: 0.85 }));
const race = createRace({ track, karts, totalLaps: 3, bus });
const items = createItemSystem({ scene: new THREE.Scene(), track, karts, bus });
const hazards = createHazardSystem({ track, karts, bus, items });
ok(ev['route-reset'].length === 1 && ev['route-reset'][0].segments.join() === 'start,lobeA,mid,lobeB,home', 'route-reset lists the lap-1 segments');
const dt = 1 / 60, firstOn = {}, lastOff = {}, bad = [];
let lappedSeen = false, maxLat = 0;
for (let f = 0; f < 60 * 600 && !karts.every((k) => k.finished); f++) {
  t += dt;
  if (f === 240) { for (const k of karts) k.frozen = false; bus.emit('go', {}); }
  const ctx = { karts, race, items, hazards: hazards.all, player: karts[0] };
  for (const ai of ais) ai.update(dt, ctx);
  slow.speedMul = 0.42;
  for (const k of karts) k.update(dt, track);
  resolveKartCollisions(karts, bus);
  items.update(dt); hazards.update(dt); race.update(dt);
  track.update(dt, t, karts[0].position, null);
  for (const k of karts) {
    const v = track.route(k), name = v.samples[k.trackIndex].segment;
    if (k.route !== track.routeForLap(Math.min(3, Math.max(1, k.lap)))) bad.push(`route ${k.name} lap ${k.lap} route ${k.route}`);
    if (!k.finished && Math.abs(k.progress - (k.lap - 1 + k.trackU) * track.length) > 1e-6) bad.push('progress ' + k.name);
    maxLat = Math.max(maxLat, Math.abs(k.lateral));
    firstOn[name] ??= t;
    if (!k.finished) lastOff[name] = t;
  }
  // places across variants: unfinished karts strictly ordered by (lap - 1 + u)
  const run = karts.filter((k) => !k.finished).sort((a, b) => a.place - b.place);
  for (let i = 1; i < run.length; i++) if (run[i - 1].progress < run[i].progress - 0.05) bad.push(`places t ${t.toFixed(1)}`);
  const lead = karts.find((k) => k.place === 1);
  if (lead.lap === 3 && slow.lap === 1 && !slow.finished) {
    if (!lappedSeen) ok(lead.route === 2 && slow.route === 0 && lead.place < slow.place, `lapped kart: leader on lap 3/variant 2, ${slow.name} on lap 1/variant 0 (place ${slow.place}) at t ${t.toFixed(1)}`);
    lappedSeen = true;
  }
}
ok(karts.every((k) => k.finished), `all 8 finished (t ${t.toFixed(1)})`);
ok(bad.length === 0, `route, progress and places consistent every frame (${bad.slice(0, 3).join('; ')})`);
ok(maxLat <= 18.01, `getClosest on each kart's own variant: max |lateral| ${maxLat.toFixed(2)} <= wall`);
ok(lappedSeen, 'a lapped kart raced on a different variant from the leader');
ok(ev.respawn === 0, `no respawns (${ev.respawn})`);
const rc = karts.map((k) => ev['route-change'].filter((e) => e.kart === k).map((e) => e.variant).join(''));
ok(rc.every((s) => s === '12'), `each kart switched 0 -> 1 -> 2 once each at the line (${rc.join(',')})`);
const count = (n) => Object.fromEntries(['start', 'lobeA', 'chordA', 'mid', 'lobeB', 'chordB', 'home'].map((s) => [s, ev[n].filter((e) => e.segment === s).length]));
const rd = count('segment-ready'), rt = count('segment-retired');
console.log('ready', JSON.stringify(ev['segment-ready'].map((e) => [e.segment, +e.t.toFixed(1)])), 'retired', JSON.stringify(ev['segment-retired'].map((e) => [e.segment, +e.t.toFixed(1)])));
console.log('first kart on', JSON.stringify(Object.fromEntries(Object.entries(firstOn).map(([k, v]) => [k, +v.toFixed(1)]))), 'last unfinished kart on', JSON.stringify(Object.fromEntries(Object.entries(lastOff).map(([k, v]) => [k, +v.toFixed(1)]))));
ok(rd.chordA === 1 && rd.chordB === 1 && rd.lobeA === 0 && rd.start === 0, 'segment-ready exactly once for chordA and chordB, never for lap-1 segments');
ok(rt.lobeA === 1 && rt.lobeB === 1 && rt.chordA === 0 && rt.chordB === 0 && rt.home === 0, 'segment-retired exactly once for lobeA and lobeB, never for segments still in use');
for (const s of ['chordA', 'chordB']) {
  const lead = firstOn[s] - ev['segment-ready'].find((e) => e.segment === s).t;
  ok(lead > 0.5 && lead <= 8, `${s} ready ${lead.toFixed(2)} s before the first kart reaches it`);
}
for (const s of ['lobeA', 'lobeB']) {
  const at = ev['segment-retired'].find((e) => e.segment === s).t;
  ok(at >= lastOff[s] && at - lastOff[s] < 3, `${s} retired ${(at - lastOff[s]).toFixed(2)} s after the last kart left it`);
}
offs.forEach((o) => o());
race.dispose(); items.dispose();

// ---- 3. items follow the route of their own lap ----
function place(k, view, d, lap, lat = 0) {
  const s = view.samples[Math.round(d / (view.length / view.N)) % view.N];
  k.reset(s.pos.clone().addScaledVector(s.right, lat), Math.atan2(s.tangent.x, s.tangent.z));
  k.lap = lap; k.route = view.variant;
  const c = view.getClosest(k.position);
  k.trackIndex = c.index; k.trackU = c.u; k.lateral = c.lateral; k.frozen = true;
}
function runShot(item, setup, sec) {
  const ks = CHARACTERS.slice(0, 2).map((c) => new Kart({ character: c, isPlayer: false, speedMul: 1 }));
  setup(ks);
  const it = createItemSystem({ scene: new THREE.Scene(), track, karts: ks, bus });
  const hits = []; const off = bus.on('hit', (e) => hits.push(e));
  ks[0].item = item; ks[0].input.useItem = false; it.update(dt); ks[0].input.useItem = true;
  const path = [];
  for (let f = 0; f < sec * 60; f++) {
    it.update(dt);
    if (it.hazards[0]) path.push(it.hazards[0].position.clone()); // the projectile (no slicks or walls in play)
  }
  off(); it.dispose();
  return { path, hits };
}
{ // bolt fired by a lap-1 kart 40 units before the line: crosses onto lap 2's variant and takes chordA, not lobeA
  const { path } = runShot('bolt', (ks) => { place(ks[0], V0, V0.length - 40, 1); place(ks[1], V0, 1000, 1, 30); }, 5);
  const segs = new Set(path.map((p) => V1.samples[V1.getClosest(p).index].segment));
  const minZ = Math.min(...path.map((p) => p.z));
  ok(path.length > 200 && segs.has('chordA') && !segs.has('lobeA') && minZ > -18, `bolt crossed the line onto variant 1 and ran down chordA (segments ${[...segs]}, min z ${minZ.toFixed(1)})`);
}
{ // seeker from a lap-2 kart on 'start' toward the kart ahead on chordA
  const { path, hits } = runShot('seeker', (ks) => { place(ks[0], V1, 120, 2); place(ks[1], V1, 330, 2, 3); ks[0].place = 2; ks[1].place = 1; }, 6);
  const offRoute = path.filter((p) => Math.abs(V1.getClosest(p).lateral) > 18).length;
  ok(hits.some((h) => h.item === 'seeker'), `seeker hit its target on chordA (${path.length} frames, ${offRoute} off variant 1)`);
  ok(offRoute === 0, 'seeker stayed on variant 1');
}
console.log('ALL PASS');
