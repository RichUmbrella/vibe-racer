// node --import ./tools/test/register.mjs tools/test/surface_test.mjs [--log] -- banked cross-sections and moving road on
// 'testbed2': a kart weaves up both sides of the halfpipe at speed (no launch, no jitter, roll/height follow the
// surface), the banked corners, then crosses the bobbing-pad bridge at 12 phases and 2 speeds (always across, launched
// by a rising pad at least once, lands back on the road, never respawns).
import * as THREE from 'three';
import assert from 'node:assert/strict';
const S = new URL('../../src/', import.meta.url).href;
const { bus } = await import(S + 'bus.js');
const { CHARACTERS } = await import(S + 'data.js');
const { Kart } = await import(S + 'kart.js');
const { makeTrack } = await import(S + 'world/road.js');
const T2 = await import(S + 'world/courses/testbed2.js');
const LOG = process.argv.includes('--log');
const ok = (c, msg) => { assert.ok(c, msg); console.log('PASS ' + msg); };
const track = makeTrack(new THREE.Scene(), T2.buildLayout(), []);
const V0 = track.routes[0];
const dt = 1 / 60;
const ev = { jump: [], land: [], respawn: 0 };
bus.on('jump', (e) => ev.jump.push(e.kart.position.clone()));
bus.on('land', (e) => { if (e.strength > 0 || e.kart._flying === false) ev.land.push(e.strength); });
bus.on('respawn', () => ev.respawn++);

function spawn(segName, s, speed, lat = 0) {
  const r = V0.ranges.find((x) => x.name === segName), smp = V0.samples[Math.round((r.d0 + s) / (V0.length / V0.N)) % V0.N];
  const k = new Kart({ character: CHARACTERS[0], isPlayer: false, speedMul: 1 });
  k.reset(smp.pos.clone().addScaledVector(smp.right, lat), Math.atan2(smp.tangent.x, smp.tangent.z));
  k.route = 0; k.lap = 1;
  k.velocity.set(Math.sin(k.heading) * speed, 0, Math.cos(k.heading) * speed); k.speed = speed;
  return { k, r };
}
// pure pursuit toward lateral `lat`, 18 units ahead on V0
function steerTo(k, lat) {
  const c = V0.getClosest(k.position, k.trackIndex), s = V0.samples[(c.index + 24) % V0.N];
  const tx = s.pos.x + s.right.x * lat - k.position.x, tz = s.pos.z + s.right.z * lat - k.position.z;
  const fx = Math.sin(k.heading), fz = Math.cos(k.heading);
  return Math.max(-1, Math.min(1, 2.4 * Math.atan2(tx * -fz + tz * fx, tx * fx + tz * fz)));
}

// ---- halfpipe: weave from side to side through the full-height stretch at 38 and boosted 52 ----
for (const speed of [38, 52]) {
  ev.jump.length = 0; ev.respawn = 0;
  const { k, r } = spawn('start', 10, speed);
  if (speed > 40) k.boost(10, 1, 'item');
  const rows = []; let maxLat = 0, maxH = 0, maxDrop = 0, maxRollStep = 0, prevRoll = 0, offGround = 0, rollErr = 0;
  for (let f = 0; f < 60 * 6; f++) {
    const d = k.trackU * V0.length - r.d0;
    k.input.throttle = 1; k.input.steer = steerTo(k, d < 90 || d > 175 ? 0 : Math.floor((d - 90) / 40) % 2 ? -17 : 17); // back to the floor before the exit taper
    k.update(dt, track);
    const c = V0.getClosest(k.position, k.trackIndex);
    k.trackU = c.u;
    if (d > T2.HALFPIPE[0] && d < T2.HALFPIPE[1]) {
      maxLat = Math.max(maxLat, Math.abs(c.lateral)); maxH = Math.max(maxH, k.position.y - c.point.y);
      if (k._grounded) maxDrop = Math.max(maxDrop, Math.abs(k.position.y - c.ground)); else offGround++;
      maxRollStep = Math.max(maxRollStep, Math.abs(k._roll - prevRoll));
      if (k._grounded && Math.abs(k.lateral) > 8) rollErr = Math.max(rollErr, Math.abs(Math.abs(k._roll) - Math.atan(Math.abs(c.slopeLat) * Math.abs(Math.cos(k.heading - Math.atan2(c.tangent.x, c.tangent.z))))));
      if (f % 6 === 0) rows.push(`d ${d.toFixed(0).padStart(4)} lat ${c.lateral.toFixed(2).padStart(6)} h ${(k.position.y - c.point.y).toFixed(2).padStart(5)} roll ${(k._roll * 57.3).toFixed(1).padStart(6)}° v ${k.speed.toFixed(1)}`);
    }
    prevRoll = k._roll;
    if (d > T2.HALFPIPE[1] + 20) break;
  }
  if (LOG) console.log(rows.join('\n'));
  else console.log(rows.filter((_, i) => i % 3 === 0).join('\n'));
  ok(maxLat > 14 && maxH > 3, `@${speed}: rode up the sides (max |lat| ${maxLat.toFixed(1)}, height ${maxH.toFixed(2)})`);
  ok(ev.jump.length === 0 && offGround === 0 && ev.respawn === 0, `@${speed}: never left the surface (${ev.jump.length} jumps, ${offGround} air frames)`);
  ok(maxDrop < 1e-9, `@${speed}: ground-locked while grounded (max |y - ground| ${maxDrop.toExponential(1)})`);
  ok(maxRollStep < 0.06, `@${speed}: roll changes smoothly (max ${(maxRollStep * 57.3).toFixed(2)}°/frame)`);
  console.log(`  roll lag vs surface on the sides: ${(rollErr * 57.3).toFixed(1)}° max`);
}

// ---- banked corners (home): roll follows the bank, no air ----
{
  ev.jump.length = 0;
  const { k, r } = spawn('home', 300, 36);
  let maxRoll = 0, air = 0;
  for (let f = 0; f < 60 * 8; f++) {
    k.input.throttle = 1; k.input.steer = steerTo(k, 4);
    k.update(dt, track);
    if (k._flying) air++;
    maxRoll = Math.max(maxRoll, Math.abs(k._roll));
    if (k.trackU * V0.length - r.d0 > 620) break;
  }
  ok(maxRoll > 0.2 && maxRoll < 0.35 && air === 0 && ev.respawn === 0, `banked corners: roll up to ${(maxRoll * 57.3).toFixed(1)}° (bank ${(T2.BANK * 57.3).toFixed(1)}°), no air`);
}

// ---- bobbing bridge: 12 phases x 2 speeds ----
let launches = 0, worst = '';
for (const speed of [38, 18]) for (let ph = 0; ph < 12; ph++) {
  ev.jump.length = 0; ev.land.length = 0; ev.respawn = 0;
  const t0 = (ph / 12) * T2.PAD_T;
  const { k, r } = spawn('mid', T2.BRIDGE[0] - 60, speed);
  let t = t0, crossed = false, maxAir = 0, minY = Infinity;
  for (let f = 0; f < 60 * 8 && !crossed; f++) {
    t += dt; track.update(dt, t, k.position, null);
    k.input.throttle = speed > 30 ? 1 : 0.5; k.input.steer = steerTo(k, 0);
    k.update(dt, track);
    const s = k.trackU * V0.length - r.d0;
    k.trackU = V0.getClosest(k.position, k.trackIndex).u;
    if (s > T2.BRIDGE[0] - 5 && s < T2.BRIDGE[1] + 5) { maxAir = Math.max(maxAir, k.position.y - V0.getClosest(k.position, k.trackIndex).ground); minY = Math.min(minY, k.position.y); }
    crossed = s > T2.BRIDGE[1] + 30 && !k._flying;
  }
  const up = ev.jump.length;
  launches += up;
  const line = `@${speed} phase ${ph}: crossed ${crossed}, jumps ${up}, lands ${ev.land.length}, max air ${maxAir.toFixed(2)}, min y ${minY.toFixed(2)}, respawns ${ev.respawn}`;
  if (LOG || up) console.log('  ' + line);
  if (!crossed || ev.respawn || ev.land.length < up) worst = line;
}
ok(!worst, `bridge crossed at every phase and speed, every jump landed, no respawns ${worst}`);
ok(launches > 0, `a rising pad launched the kart ${launches} times across the runs`);
console.log('ALL PASS');
