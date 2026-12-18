// The Context Window layout: a route graph floating in a void. Pure data + maths (no DOM): importable from Node.
// Three laps, three different courses that share only the start / finish area:
//   lap 1 "the full conversation" (longest): a big sprawling loop south of the line with a banked S-sweeper, 1.5 turns
//         up the system prompt tower (-12 -> 49), a long descending run back north and the token waterfall home.
//   lap 2 "first summary": a figure-8 north of the line. A hill out east, down into the code-block halfpipe, a tight
//         loop and back over the halfpipe on the typing-indicator bridge (24 units above it), then home.
//   lap 3 "TL;DR": a short, fast oval straight through the middle. A climb out of a hairpin, the TL;DR plunge (a 32-unit
//         drop-off), the code-block halfpipe, a banked sweeper round the far end and the token waterfall home.
// Plan (x east, z north, all turns exact arcs; heading th, forward = (sin th, cos th), + degrees = left turn):
//   start      (all)      the line at (0, 0) heading east, flat at y 0, to the fork S at (150, 0)
//   prompt     (lap 1)    S -> south, banked S-sweeper, west run, descending to -12 at the tower foot
//   tower      (lap 1)    1.5 turns of spiral (r 50) up the system prompt tower, -12 -> 49
//   recall     (lap 1)    north from the summit with a banked S-bend, descending to 22 at the waterfall W
//   thread     (lap 2)    S -> east, a hill (18) round to the north and back south-west, down to -14 at the halfpipe
//   codeblock  (laps 2-3) the code-block halfpipe, heading west at z 120, y -14
//   branch     (lap 2)    a tight loop north of the halfpipe, climbing to 10
//   typing     (lap 2)    the typing-indicator bridge: back south over the halfpipe on three bobbing pads, then to J
//   tldr       (lap 3)    S -> a hairpin north climbing to 18, the TL;DR plunge down to -14, into the halfpipe
//   recap      (lap 3)    west from the halfpipe, a banked 180 degree sweeper back to the line axis, climbing to 22
//   waterfall  (laps 1,3) W (-321, 0) heading east: a 15% descent through the token waterfall, a drop-off to 0
//   home       (all)      J (-85, 0) to the line, with the grid
import * as THREE from 'three';
import { buildRouteGraph } from '../../routes.js';

const STEP = 2, D2R = Math.PI / 180;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Height change of `rise` starting at s0 at constant `grade`, eased in/out over `e` units (as in the datacenter).
function ramp(s, s0, rise, grade, e) {
  const g = Math.abs(grade), len = Math.abs(rise) / g + e, x = s - s0, sgn = Math.sign(rise);
  if (x <= 0) return 0;
  if (x >= len) return rise;
  if (x < e) return sgn * g * x * x / (2 * e);
  if (x > len - e) return rise - sgn * g * (len - x) ** 2 / (2 * e);
  return sgn * g * (e / 2 + x - e);
}
const rampLen = (rise, grade, e) => Math.abs(rise) / grade + e;
// Drop-off: a small kicker lip at s0 then a 0.8-grade chute `drop` lower (karts fly over the chute). Returns dy and length.
const KICK = 0.6, KICK_GRADE = 0.12, KICK_E = 6, DROP_GRADE = 0.8, DROP_E = 3;
const KICK_LEN = KICK / KICK_GRADE + KICK_E;
const dropOff = (s, s0, drop) => ramp(s, s0, KICK, KICK_GRADE, KICK_E) + ramp(s, s0 + KICK_LEN, -(drop + KICK), DROP_GRADE, DROP_E);
const dropLen = (drop) => KICK_LEN + (drop + KICK) / DROP_GRADE + DROP_E;

// Turtle pieces: ['S', len] or ['A', radius, degrees] (+ = left).
const plen = (p) => (p[0] === 'S' ? p[1] : Math.abs(p[1] * p[2] * D2R));
const turn = (p) => (p[0] === 'A' ? p[2] * D2R : 0);
// Points every ~STEP from the start (inclusive) to the end (exclusive), y(s) over the segment. Returns { points, end, len }.
function path(start, pieces, y = () => 0) {
  let { x, z, th } = start, s = 0;
  const pts = [];
  for (const p of pieces) {
    const len = plen(p), n = Math.max(1, Math.round(len / STEP)), dth = turn(p) / n;
    for (let i = 0; i < n; i++) {
      pts.push([x, y(s), z]);
      const chord = p[0] === 'S' ? len / n : 2 * p[1] * Math.sin(Math.abs(dth) / 2), mid = th + dth / 2;
      x += Math.sin(mid) * chord; z += Math.cos(mid) * chord; th += dth; s += len / n;
    }
  }
  return { points: pts, end: { x, z, th }, len: pieces.reduce((a, p) => a + plen(p), 0) };
}
function endOf(start, pieces) {
  let { x, z, th } = start;
  for (const p of pieces) {
    const d = turn(p), c = d ? 2 * p[1] * Math.sin(Math.abs(d) / 2) : p[1], m = th + d / 2;
    x += Math.sin(m) * c; z += Math.cos(m) * c; th += d;
  }
  return { x, z, th };
}
// Fill the two ['S', null] straights of `groups` (piece lists driven back to back) so the last ends at `to`.
function solve(start, groups, to) {
  const flat = groups.flat(), hs = [];
  let th = start.th;
  for (const p of flat) { if (p[0] === 'S' && p[1] == null) hs.push(th); th += turn(p); }
  const base = endOf(start, flat.map((p) => (p[1] == null ? ['S', 0] : p)));
  const [a, b] = hs, dx = to.x - base.x, dz = to.z - base.z, det = Math.sin(a) * Math.cos(b) - Math.sin(b) * Math.cos(a);
  const la = (dx * Math.cos(b) - dz * Math.sin(b)) / det, lb = (Math.sin(a) * dz - Math.cos(a) * dx) / det;
  if (hs.length !== 2 || !(la > 1 && lb > 1) || Math.abs(Math.sin(base.th - to.th)) > 1e-9 || Math.cos(base.th - to.th) < 0) throw new Error(`context layout: no closure (${la}, ${lb})`);
  let k = 0;
  return groups.map((g) => g.map((p) => (p[1] == null ? ['S', k++ ? lb : la] : p)));
}
// Bank s -> roll over the arcs of `pieces` flagged in `which` (index -> roll; + = right edge higher, for left turns),
// eased in over 25 units before the arc to 10 into it and out the same way.
function bankOf(pieces, which) {
  const spans = [];
  let s = 0;
  pieces.forEach((p, i) => { if (which[i]) spans.push([s, s + plen(p), which[i]]); s += plen(p); });
  return (d) => { let b = 0; for (const [a0, a1, v] of spans) b += v * smooth(a0 - 25, a0 + 10, d) * (1 - smooth(a1 - 10, a1 + 25, d)); return b; };
}

// ---- heights ----
export const Y = { start: 0, low: -12, summit: 49, pool: 22, code: -14, crest: 18, bridge: 10 };
export const BANK = 0.3;

// ---- fixed junctions ----
const E = Math.PI / 2, W_ = -Math.PI / 2;
const P0 = { x: 0, z: 0, th: E };
const START_LEN = 150, HOME_LEN = 85, CB_LEN = 180;
const WF_LEN = 236, WF_FLAT = 8, WF_RAMP = Y.pool - 13, WF_GRADE = 0.148, WF_E = 20, WF_LIP = 135, WF_DROP = 13;
const J = { x: -HOME_LEN, z: 0, th: E }, W = { x: J.x - WF_LEN, z: 0, th: E };
const CS = { x: -35, z: 120, th: W_ }; // codeblock start (heading west); its end CE is CB_LEN further west

const start = path(P0, [['S', START_LEN]]);
const S = start.end;
const home = path(J, [['S', HOME_LEN]]);
const waterfall = path(W, [['S', WF_LEN]], (s) => Y.pool + ramp(s, WF_FLAT, -WF_RAMP, WF_GRADE, WF_E) + dropOff(s, WF_LIP, WF_DROP));
const codeblock = path(CS, [['S', CB_LEN]], () => Y.code);
const CE = codeblock.end;

// ---- lap 1: prompt -> tower -> recall ----
const SPIRAL_R = 50, SPIRAL_DEG = 540, SPIRAL_LEN = SPIRAL_R * SPIRAL_DEG * D2R, SPIRAL_E = 25;
const SPIRAL_GRADE = (Y.summit - Y.low) / (SPIRAL_LEN - SPIRAL_E);
const PROMPT_P = [['S', 2], ['A', 35, 90], ['S', 50], ['A', 90, -45], ['S', 50], ['A', 90, 45], ['S', 40], ['A', 70, 90], ['S', null], ['A', 50, -90]];
const RECALL_P = [['S', null], ['A', 90, -35], ['S', 50], ['A', 90, 35], ['S', 40], ['A', 35, 90], ['S', 2]];
// the spiral sits between the two groups as a fixed arc: solve the west run and the north run together
const [promptP, , recallP] = solve(S, [PROMPT_P, [['A', SPIRAL_R, SPIRAL_DEG]], RECALL_P], W);
const promptLen = promptP.reduce((a, p) => a + plen(p), 0);
const prompt = path(S, promptP, (s) => ramp(s, 120, Y.low, 0.05, 20));
const tower = path(prompt.end, [['A', SPIRAL_R, SPIRAL_DEG]], (s) => Y.low + ramp(s, 0, Y.summit - Y.low, SPIRAL_GRADE, SPIRAL_E));
const recall = path(tower.end, recallP, (s) => Y.summit + ramp(s, 40, Y.pool - Y.summit, 0.07, 20));

// ---- lap 2: thread -> codeblock -> branch -> typing ----
const THREAD_P = [['S', 60], ['A', 60, -90], ['S', null], ['A', 60, -90], ['S', null], ['A', 60, -90], ['S', 30], ['A', 35, 90], ['S', 2]];
const [threadP] = solve(S, [THREAD_P], CS);
const threadLen = threadP.reduce((a, p) => a + plen(p), 0);
const thread = path(S, threadP, (s) => ramp(s, 40, Y.crest, 0.1, 20) + ramp(s, threadLen - 60 - rampLen(Y.code - Y.crest, 0.12, 20), Y.code - Y.crest, 0.12, 20));
// typing: south from TY over the halfpipe (pads centred on the crossing), then right into J
const X = { x: J.x - 37, z: CS.z }; // 35 + the 2-unit lead
const TY_OFF = 150; // typing starts this far north of the crossing (sets the size of the branch loop)
const TY = { x: X.x, z: X.z + TY_OFF, th: Math.PI };
const typingP = [['S', TY.z - 35], ['A', 35, -90], ['S', 2]];
const BRIDGE_FLAT = TY_OFF + 40; // flat at Y.bridge past the crossing, then down to J
const typing = path(TY, typingP, (s) => Y.bridge + ramp(s, BRIDGE_FLAT, Y.start - Y.bridge, 0.12, 20));
const BRANCH_P = [['S', 2], ['A', 35, 90], ['S', null], ['A', 60, 90], ['S', null], ['A', 60, 90]];
const [branchP] = solve(CE, [BRANCH_P], TY);
const branchLen = branchP.reduce((a, p) => a + plen(p), 0);
const branch = path(CE, branchP, (s) => Y.code + ramp(s, 20, Y.bridge - Y.code, 0.1, 20));

// ---- lap 3: tldr -> codeblock -> recap ----
const TLDR_P = [['S', 2], ['A', 35, -90], ['S', 45], ['A', 40, -90], ['S', null]]; // 35 + 45 + 40 = CS.z
const tldrP = TLDR_P.map((p) => (p[1] == null ? ['S', endOf(S, TLDR_P.map((q) => (q[1] == null ? ['S', 0] : q))).x - CS.x] : p));
const TLDR_LIP = 180, TLDR_DROP = Y.crest - Y.code;
const tldr = path(S, tldrP, (s) => ramp(s, 12, Y.crest, 0.14, 20) + dropOff(s, TLDR_LIP, TLDR_DROP));
const RECAP_P = [['S', CE.x - (W.x - 60) - 0], ['A', 60, -180], ['S', 60]];
const recapLen = RECAP_P.reduce((a, p) => a + plen(p), 0);
const recapBank = bankOf(RECAP_P, { 1: -BANK });
const recap = path(CE, RECAP_P, (s) => Y.code + ramp(s, 10, Y.pool - Y.code, 0.12, 20));
const promptBank = bankOf(promptP, { 3: -0.25, 5: 0.25 }), recallBank = bankOf(recallP, { 1: -0.25, 3: 0.25 });

export const CLOSURE = [
  [thread.end, CS], [codeblock.end, CE], [branch.end, TY], [typing.end, J], [tldr.end, CS], [recap.end, W],
  [recall.end, W], [waterfall.end, J], [home.end, P0], [start.end, S],
].flatMap(([a, b]) => [a.x - b.x, a.z - b.z]);

// ---- set pieces (segment-local distances) ----
// code-block halfpipe: flat floor to |lat| 5 curving up to HP_H at the walls, eased in/out over 50 units
export const HALFPIPE = { segment: 'codeblock', d0: 10, d1: 170, ease: 50, height: 7 };
const hpW = (s) => smooth(HALFPIPE.d0, HALFPIPE.d0 + HALFPIPE.ease, s) * (1 - smooth(HALFPIPE.d1 - HALFPIPE.ease, HALFPIPE.d1, s));
// typing-indicator bridge: three 16-unit pads, amplitude 2.2, period 1.8 s, phases 120 degrees apart, centred on the crossing
export const BRIDGE = { segment: 'typing', d0: TY_OFF - 24, d1: TY_OFF + 24, pad: 16, amp: 2.2, period: 1.8 };
export const padHeight = (k, t) => BRIDGE.amp * Math.sin((2 * Math.PI * t) / BRIDGE.period + (k * 2 * Math.PI) / 3);
function bridgeOffset(s, lat, t) {
  if (s < BRIDGE.d0 - 3 || s > BRIDGE.d1 + 3) return 0;
  const B = 3, v = (r) => (r < 0 || r > 2 ? 0 : padHeight(r, t));
  for (let j = 0; j <= 3; j++) { // smooth 6-unit blend across each pad edge
    const e = BRIDGE.d0 + j * BRIDGE.pad;
    if (Math.abs(s - e) < B) return v(j - 1) + (v(j) - v(j - 1)) * smooth(-B, B, s - e);
  }
  return v(Math.floor((s - BRIDGE.d0) / BRIDGE.pad));
}
// token waterfall: the 15% descent plus the drop-off (segment-local)
export const WATERFALL = { segment: 'waterfall', d0: WF_FLAT, d1: WF_LIP + dropLen(WF_DROP), lip: WF_LIP, width: 30 };
export const DROPS = [
  { segment: 'waterfall', d0: WF_LIP, d1: WF_LIP + dropLen(WF_DROP) },
  { segment: 'tldr', d0: TLDR_LIP, d1: TLDR_LIP + dropLen(TLDR_DROP) },
];
// system prompt tower body: base centre (ground of the tower), radius (spiral inner rail at 50 - 18.4 = 31.6), height
const towerC = prompt.end, towerLeft = towerC.th + Math.PI / 2;
export const TOWER_BODY = { base: new THREE.Vector3(towerC.x + Math.sin(towerLeft) * SPIRAL_R, Y.low - 14, towerC.z + Math.cos(towerLeft) * SPIRAL_R), radius: 26, height: Y.summit + 16 - (Y.low - 14), spiralRadius: SPIRAL_R };
// fair on-road stretches for hazards: no lips, landings (up to ~75 units of boosted flight), halfpipe or bridge
export const HAZARD_LANES = [
  { segment: 'start', d0: 30, d1: 140 },
  { segment: 'prompt', d0: 70, d1: promptLen - 40 },
  { segment: 'tower', d0: 40, d1: 430 },
  { segment: 'recall', d0: 20, d1: 260 },
  { segment: 'thread', d0: 20, d1: threadLen - 30 },
  { segment: 'branch', d0: 20, d1: branchLen - 10 },
  { segment: 'typing', d0: BRIDGE.d1 + 30, d1: typing.len - 15 },
  { segment: 'tldr', d0: 20, d1: TLDR_LIP - 15 },
  { segment: 'tldr', d0: TLDR_LIP + dropLen(TLDR_DROP) + 80, d1: tldr.len - 5 },
  { segment: 'recap', d0: 15, d1: recapLen - 30 },
  { segment: 'waterfall', d0: 20, d1: WF_LIP - 15 },
  { segment: 'home', d0: 30, d1: 75 },
];

export const CONTEXT = {
  grid: { first: 9, row: 8, stagger: 4, lat: 4.5 },
  routes: {
    segments: {
      start: { points: start.points, itemRows: [0.55], boostPads: [{ d: 120, lat: -5 }] },
      prompt: { points: prompt.points, itemRows: [0.3, 0.75], bank: promptBank, boostPads: [{ d: promptLen - 60, lat: 0 }] },
      tower: { points: tower.points, itemRows: [0.3, 0.7], boostPads: [{ d: 200, lat: 3 }] },
      recall: { points: recall.points, itemRows: [0.25, 0.7], bank: recallBank, boostPads: [{ d: 330, lat: 0 }] },
      thread: { points: thread.points, itemRows: [0.2, 0.6], boostPads: [{ d: 300, lat: 0 }] },
      codeblock: { points: codeblock.points, itemRows: [0.06],
        profile: (s, lat) => { const w = hpW(s); return w && Math.abs(lat) > 5 ? HALFPIPE.height * w * ((Math.abs(lat) - 5) / 13) ** 2 : 0; },
        halfWidth: (s) => (hpW(s) > 0 ? 18 : 0), boostPads: [{ d: 90, lat: 0 }] },
      branch: { points: branch.points, itemRows: [0.45], boostPads: [{ d: branchLen - 30, lat: 0 }] },
      typing: { points: typing.points, itemRows: [0.85], offset: bridgeOffset, depth: BRIDGE.amp + 0.5, boostPads: [{ d: 20, lat: 0 }] },
      tldr: { points: tldr.points, itemRows: [0.92], boostPads: [{ d: TLDR_LIP - 14, lat: 0 }] },
      recap: { points: recap.points, itemRows: [0.15, 0.8], bank: recapBank, boostPads: [{ d: recapLen - 30, lat: 0 }] },
      waterfall: { points: waterfall.points, itemRows: [0.9], boostPads: [{ d: 3, lat: 0 }] },
      home: { points: home.points, itemRows: [0.3] },
    },
    variants: [
      ['start', 'prompt', 'tower', 'recall', 'waterfall', 'home'],
      ['start', 'thread', 'codeblock', 'branch', 'typing', 'home'],
      ['start', 'tldr', 'codeblock', 'recap', 'waterfall', 'home'],
    ],
    schedule: [0, 1, 2],
  },
};
export const SEGMENT_ROLE = { start: 'shared', prompt: 'original', tower: 'original', recall: 'original', waterfall: 'original',
  thread: 'summary', codeblock: 'summary', branch: 'summary', typing: 'summary', tldr: 'summary', recap: 'summary', home: 'shared' };

export const buildLayout = () => buildRouteGraph(CONTEXT);

// Segment view: the first variant that drives `name`, its range and a sample lookup by segment-local distance.
export function segmentView(geo, name) {
  const g = geo.routes.find((x) => x.segmentSet.has(name)), r = g.ranges.find((x) => x.name === name);
  return { g, r, at: (d) => g.samples[((Math.round((r.d0 + d) / g.ds) % g.N) + g.N) % g.N] };
}

// Dense token line down the waterfall descent, two lanes, every 6 units (for items.js via track.tokenSpots).
export function waterfallTokens(geo) {
  const { at } = segmentView(geo, 'waterfall'), out = [];
  for (let d = WATERFALL.d0 + 4, k = 0; d < WATERFALL.lip - 6; d += 6, k++) {
    const s = at(d), lat = (k % 2 ? 3 : -3) + 3 * Math.sin(d / 25);
    out.push(s.pos.clone().addScaledVector(s.right, lat).setY(s.pos.y + 1.1));
  }
  return out;
}

export function boundsOf(geo, pad = 40) {
  const box = new THREE.Box3();
  for (const g of geo.routes) for (const s of g.samples) box.expandByPoint(s.pos);
  box.min.y = Math.min(box.min.y, TOWER_BODY.base.y); box.max.y = Math.max(box.max.y, TOWER_BODY.base.y + TOWER_BODY.height + 16);
  return box.expandByScalar(pad);
}
