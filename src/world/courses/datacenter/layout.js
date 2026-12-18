// Cloud Nine Datacenter layout: a closed path of straights and arcs (exact radii) with floor heights from elevation(u).
// Pure data + maths (no DOM): importable from Node for the self-test and AI simulation.
//
// Plan (x east, z north, tower at TOWER): the start straight runs north on the ground floor (F0), swings west into the
// rack canyon (chicane between towering racks), turns south up the 15% climb to F1, winds 1.25 turns up the spiral
// around the mega rack tower to the catwalk (42), runs east along the top catwalk, drops to F2 (28) and crosses over the
// start straight, turns south down the cooling corridor (boost pads), drops to F1, turns west through the open hall,
// drops to F0 and turns north back onto the start straight.
import { buildCenterline } from '../../centerline.js';

export const FLOORS = [0, 14, 28, 42]; // F0, F1, F2, top catwalk
export const CEILING_Y = 92;
export const SPIRAL_R = 42;
export const TOWER_HEIGHT = 80;
export const TOWER_HALF = 15; // mega tower half-width (spiral inner wall line is at SPIRAL_R - 18 = 24)

// [zone, radius | 0 (straight), length | degrees]; degrees > 0 turn toward increasing heading (forward = (sin h, cos h)).
const SEGS = [
  ['start', 0, 270],
  ['turn', 40, -90],
  ['canyon', 0, 15],
  ['canyon', 36, -30], ['canyon', 36, 60], ['canyon', 36, -30],
  ['canyon', 0, 20],
  ['turn', 40, -90],
  ['climb', 0, 135],
  ['spiral', SPIRAL_R, -450],
  ['catwalk', 0, 285],
  ['turn', 40, 90],
  ['corridor', 0, 150],
  ['turn', 40, 90],
  ['hall', 0, 100],
  ['turn', 40, 90],
  ['start', 0, 97],
];

// Walk the segments: dense XZ points every ~2 units and each segment's start distance / pose.
function walk() {
  let x = 0, z = 0, h = 0, s = 0;
  const pts = [], segs = [];
  for (const [zone, r, v] of SEGS) {
    const len = r ? (Math.abs(v) * Math.PI / 180) * r : v;
    const seg = { zone, r, v, s0: s, len, x, z, h };
    if (r) seg.center = [x + Math.cos(h) * r * Math.sign(v) * 1, z - Math.sin(h) * r * Math.sign(v)];
    const n = Math.max(1, Math.ceil(len / 2));
    for (let k = 0; k < n; k++) {
      const t = (k / n) * len;
      if (!r) pts.push([x + Math.sin(h) * t, 0, z + Math.cos(h) * t]);
      else {
        const a = h + Math.sign(v) * t / r, [cx, cz] = seg.center;
        // point on the arc: centre minus the radius vector perpendicular to the heading
        pts.push([cx - Math.cos(a) * r * Math.sign(v), 0, cz + Math.sin(a) * r * Math.sign(v)]);
      }
    }
    if (!r) { x += Math.sin(h) * len; z += Math.cos(h) * len; }
    else {
      const [cx, cz] = seg.center; h += Math.sign(v) * len / r;
      x = cx - Math.cos(h) * r * Math.sign(v); z = cz + Math.sin(h) * r * Math.sign(v);
    }
    s += len;
    segs.push(seg);
  }
  return { pts, segs, LAP: s, end: [x, z, h] };
}
const W = walk();
export const LAP_XZ = W.LAP;
export const SEGMENTS = W.segs;
const seg = (zone, k = 0) => W.segs.filter((g) => g.zone === zone)[k];
const SPIRAL = seg('spiral');
export const TOWER = { x: SPIRAL.center[0], z: SPIRAL.center[1] };

// Height change of `rise` starting at distance s0 at constant `grade`, eased in/out over `e` units (as in the testbed).
function ramp(s, s0, rise, grade, e) {
  const g = Math.abs(grade), len = Math.abs(rise) / g + e, x = s - s0, sgn = Math.sign(rise);
  if (x <= 0) return 0;
  if (x >= len) return rise;
  if (x < e) return sgn * g * x * x / (2 * e);
  if (x > len - e) return rise - sgn * g * (len - x) ** 2 / (2 * e);
  return sgn * g * (e / 2 + x - e);
}

// Drop-offs: a small kicker lip then a 0.8-grade chute to the floor below (karts fly over the chute).
const KICK = 0.6, KICK_GRADE = 0.12, KICK_E = 6, DROP_GRADE = 0.8, DROP_E = 3;
export const DROPS = [
  seg('catwalk').s0 + 95,
  seg('corridor').s0 + 100,
  seg('hall').s0 + 12,
].map((s, k) => ({ s, from: FLOORS[3 - k], to: FLOORS[2 - k] }));
const dropLen = (d) => KICK / KICK_GRADE + KICK_E + (d.from - d.to + KICK) / DROP_GRADE + DROP_E;

const CLIMB = { s: seg('climb').s0 + 8, rise: FLOORS[1], grade: 0.148, e: 16 };
const SPIRAL_E = 30;
const SPIRAL_GRADE = (FLOORS[3] - FLOORS[1]) / (SPIRAL.len - SPIRAL_E);

export function heightAt(sRaw) {
  const s = ((sRaw % LAP_XZ) + LAP_XZ) % LAP_XZ;
  let y = ramp(s, CLIMB.s, CLIMB.rise, CLIMB.grade, CLIMB.e)
    + ramp(s, SPIRAL.s0, FLOORS[3] - FLOORS[1], SPIRAL_GRADE, SPIRAL_E);
  for (const d of DROPS) {
    y += ramp(s, d.s, KICK, KICK_GRADE, KICK_E) + ramp(s, d.s + KICK / KICK_GRADE + KICK_E, -(d.from - d.to + KICK), DROP_GRADE, DROP_E);
  }
  return y;
}

// 3D arc distance from the line for an XZ distance s (the final curve's u is 3D arc length / length).
const D3 = (() => {
  const n = 8000, d = new Float64Array(n + 1);
  for (let i = 1; i <= n; i++) {
    const a = ((i - 1) / n) * LAP_XZ, b = (i / n) * LAP_XZ;
    d[i] = d[i - 1] + Math.hypot(b - a, heightAt(b) - heightAt(a));
  }
  return d;
})();
export const LAP_3D = D3[D3.length - 1];
export function uAt(s) {
  const n = D3.length - 1, f = ((((s % LAP_XZ) + LAP_XZ) % LAP_XZ) / LAP_XZ) * n, i = Math.min(n - 1, Math.floor(f));
  return (D3[i] + (D3[i + 1] - D3[i]) * (f - i)) / LAP_3D;
}
const zoneU = (zone, a = 0, b = 0, k = 0) => { const g = seg(zone, k); return [uAt(g.s0 + a), uAt(g.s0 + g.len - b)]; };

// Lap-fraction ranges of each part (for scenery placement and the breakdown module).
export const ZONES = {
  start: [zoneU('start', 0, 0, 1)[0], zoneU('start', 0, 0, 0)[1]], // wraps through u = 0
  canyon: [zoneU('canyon', 0, 0, 0)[0], zoneU('canyon', 0, 0, 4)[1]],
  climb: zoneU('climb'),
  spiral: zoneU('spiral'),
  catwalk: zoneU('catwalk'),
  corridor: zoneU('corridor'),
  hall: zoneU('hall'),
};
export const DROP_U = DROPS.map((d) => [uAt(d.s), uAt(d.s + dropLen(d))]);

// Fair stretches for on-road hazards: straights and gentle curves, well clear of lips and landings (~40 units of flight).
export const HAZARD_LANES = [
  [uAt(seg('start').s0 + 40), uAt(seg('start').s0 + 250)],
  [uAt(seg('canyon').s0), uAt(seg('canyon', 4).s0 + 20)],
  [uAt(seg('climb').s0 + 10), uAt(seg('climb').s0 + 125)],
  [uAt(SPIRAL.s0 + 40), uAt(SPIRAL.s0 + SPIRAL.len - 40)],
  [uAt(seg('catwalk').s0 + 20), uAt(DROPS[0].s - 15)],
  [uAt(DROPS[0].s + dropLen(DROPS[0]) + 45), uAt(seg('catwalk').s0 + 280)],
  [uAt(seg('corridor').s0 + 70), uAt(DROPS[1].s - 12)],
  [uAt(DROPS[2].s + dropLen(DROPS[2]) + 45), uAt(seg('start', 1).s0 + 50)],
].map(([u0, u1]) => ({ u0, u1 }));

const corridor = seg('corridor');
export const DATACENTER = {
  points: W.pts,
  smoothPoints: Math.round(LAP_XZ / 2.5),
  smoothIterations: 3,
  elevation: (u) => heightAt(u * LAP_XZ),
  grid: { first: 9, row: 8, stagger: 4, lat: 4.5 },
  // start straight pads, then the cooling corridor's chevron run
  boostPads: [
    { u: uAt(150), lat: -5 }, { u: uAt(200), lat: 5 },
    { u: uAt(corridor.s0 + 15), lat: -6 }, { u: uAt(corridor.s0 + 15), lat: 6 },
    { u: uAt(corridor.s0 + 45), lat: 0 }, { u: uAt(corridor.s0 + 75), lat: -6 }, { u: uAt(corridor.s0 + 75), lat: 6 },
  ],
  itemRows: [uAt(90), uAt(seg('canyon', 4).s0 + 10), uAt(SPIRAL.s0 + 160), uAt(seg('catwalk').s0 + 230), uAt(seg('hall').s0 + 85)],
  itemLanes: [-7.5, -2.5, 2.5, 7.5],
};

export const buildLayout = () => buildCenterline(DATACENTER);
export const CLOSURE = W.end; // [x, z, heading]: should be [0, 0, -2pi]
