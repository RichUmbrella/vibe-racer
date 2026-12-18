// node --import ./tools/test/register.mjs tools/test/datacenter_layout_test.mjs  -- checks every engine limit of the datacenter layout
import * as L from '../../src/world/courses/datacenter/layout.js';
import * as THREE from 'three';
import { writeFileSync } from 'node:fs';
const g = L.buildLayout(), S = g.samples, N = g.N, ds = g.ds;
const fails = []; const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) fails.push(msg); };
check(Math.hypot(L.CLOSURE[0], L.CLOSURE[1]) < 1e-6, 'path closes');
check(g.length >= 1500 && g.length <= 1900, `length ${g.length.toFixed(1)} in 1500..1900`);
const ys = S.map((s) => s.pos.y), span = Math.max(...ys) - Math.min(...ys);
check(span >= 40, `height span ${span.toFixed(1)} >= 40`);
const inDrop = (u) => L.DROP_U.some(([a, b]) => u >= a - 0.002 && u <= b + 0.002);
let maxK = 0, maxSlope = 0, maxSlopeU = 0, drops = 0;
for (let i = 0; i < N; i++) {
  maxK = Math.max(maxK, Math.abs(S[i].curvature));
  const a = S[(i - 2 + N) % N].pos, b = S[(i + 2) % N].pos, sl = (b.y - a.y) / Math.hypot(b.x - a.x, b.z - a.z);
  if (inDrop(S[i].u) && sl < 0) continue;
  if (Math.abs(sl) > maxSlope) { maxSlope = Math.abs(sl); maxSlopeU = S[i].u; }
}
check(1 / maxK >= 30, `min turn radius ${(1 / maxK).toFixed(1)} >= 30`);
check(maxSlope <= 0.1505, `max slope outside drop chutes ${(maxSlope * 100).toFixed(1)}% (u ${maxSlopeU.toFixed(3)}) <= 15%`);
for (const [a, b] of L.DROP_U) { const i0 = Math.round(a * N), i1 = Math.round(b * N); if (S[i0].pos.y - S[i1].pos.y >= 12) drops++; }
check(drops >= 2, `${drops} drop-offs of >= 12 between floors`);
// climb: some stretch at ~15% uphill
let climb = 0; for (let i = 0; i < N; i++) { const a = S[i].pos, b = S[(i + 4) % N].pos; if ((b.y - a.y) / Math.hypot(b.x - a.x, b.z - a.z) > 0.14) climb++; }
check(climb * ds > 40, `15% climb run ${(climb * ds).toFixed(0)} units`);
// stacking: road footprints (walls at 18 + 1.3 deck) overlapping in XZ must be >= 12 apart vertically when > 40 apart along the path
let worstSep = Infinity, overlaps = 0, crossPairs = [];
const cum = new Float64Array(N + 1); for (let i = 1; i <= N; i++) { const a = S[i - 1].pos, b = S[i % N].pos; cum[i] = cum[i - 1] + Math.hypot(b.x - a.x, b.z - a.z); }
const FOOT = 38.6;
for (let i = 0; i < N; i += 2) for (let j = i + 1; j < N; j += 2) {
  const along = Math.min(cum[j] - cum[i], cum[N] - (cum[j] - cum[i])); // along-path distance in XZ
  const dx = S[i].pos.x - S[j].pos.x, dz = S[i].pos.z - S[j].pos.z;
  if (dx * dx + dz * dz > FOOT * FOOT) continue;
  const dy = Math.abs(S[i].pos.y - S[j].pos.y);
  if (along <= 40) continue;
  overlaps++; worstSep = Math.min(worstSep, dy);
  if (dy < 12) crossPairs.push([S[i].u.toFixed(3), S[j].u.toFixed(3), dy.toFixed(1), along.toFixed(0)]);
}
check(crossPairs.length === 0, `stacked road >= 12 apart (${overlaps} overlapping pairs, min sep ${worstSep.toFixed(1)}) ${JSON.stringify(crossPairs.slice(0, 5))}`);
// any road above another stretch counts as an overpass; floors present
const floorsHit = L.FLOORS.map((f) => S.some((s) => Math.abs(s.pos.y - f) < 0.05));
check(floorsHit.every(Boolean), `floors ${L.FLOORS.join('/')} all driven`);
// getClosest picks the right floor at every sample, three lanes, with and without a hint
let bad = 0, badEx = [];
const p = new THREE.Vector3();
for (let i = 0; i < N; i++) for (const lat of [-11, 0, 11]) {
  p.copy(S[i].pos).addScaledVector(S[i].right, lat); p.y += 0.3;
  for (const hint of [i, undefined]) {
    const c = g.getClosest(p, hint);
    if (Math.abs(c.point.y - S[i].pos.y) > 1.0 || Math.abs(c.lateral - lat) > 1.5) { bad++; if (badEx.length < 5) badEx.push([S[i].u.toFixed(3), lat, hint ?? 'none', c.point.y.toFixed(1), S[i].pos.y.toFixed(1)]); }
  }
}
check(bad === 0, `getClosest right floor at all samples x 3 lanes x hint/no hint (${bad} bad) ${JSON.stringify(badEx)}`);
// stacked points specifically: report the overpass/spiral pairs tested
const ov = []; for (let i = 0; i < N; i += 20) for (let j = 0; j < N; j += 4) { const along = Math.min(Math.abs(j - i), N - Math.abs(j - i)) * ds; if (along > 40 && Math.hypot(S[i].pos.x - S[j].pos.x, S[i].pos.z - S[j].pos.z) < 6) { ov.push(S[i].u.toFixed(2)); break; } }
console.log('samples with another floor within 6 units in XZ (u):', ov.join(' '));
check(g.startGrid.every((k) => Math.abs(k.position.y) < 0.01) && g.startGrid.every((k) => Math.abs(k.heading - g.startGrid[0].heading) < 1e-3), 'start grid on the flat start straight');
console.log('items', g.itemBoxSpots.length, 'pads', g.boostPads.length, 'hazardLanes', JSON.stringify(L.HAZARD_LANES.map((l) => [+l.u0.toFixed(3), +l.u1.toFixed(3)])));
writeFileSync(new URL('../../dist/datacenter_path.json', import.meta.url), JSON.stringify({ pts: S.map((s) => [s.pos.x, s.pos.y, s.pos.z]), tower: L.TOWER }));
console.log(fails.length ? `${fails.length} FAILED` : 'ALL PASS');
process.exitCode = fails.length ? 1 : 0;
