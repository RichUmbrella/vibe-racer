// Engine testbed 2 (plain grey, registered as 'testbed2', not in TRACKS): a route graph with a long lap-1 loop, a lap-2
// chord that skips the south lobe and a different lap-3 chord that also skips the north lobe; a halfpipe on the start
// straight, banked corners on the way home and a bridge of three bobbing pads. Segments fade/rise in on
// `segment-ready` and sink/fade out on `segment-retired`, so the route events are visibly wired.
import * as THREE from 'three';
import { buildRouteGraph } from '../routes.js';
import { ribbon, mirror, makeTrack } from '../road.js';
import { bus } from '../../bus.js';

const STEP = 4;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Turtle path: pieces ['S', len] or ['A', radius, degrees] (+ = heading increases = turns left); y(s) over the whole
// segment. Points every ~STEP from the start (inclusive) to the end (exclusive). Returns { points, end, len }.
function path(start, pieces, y = () => 0) {
  let { x, z, th } = start, s = 0;
  const pts = [];
  const total = pieces.reduce((a, p) => a + (p[0] === 'S' ? p[1] : Math.abs(p[1] * p[2] * Math.PI / 180)), 0);
  for (const p of pieces) {
    const len = p[0] === 'S' ? p[1] : Math.abs(p[1] * p[2] * Math.PI / 180);
    const n = Math.max(1, Math.round(len / STEP)), dth = p[0] === 'S' ? 0 : (p[2] * Math.PI / 180) / n;
    for (let i = 0; i < n; i++) {
      pts.push([x, y(s, total), z]);
      const chord = p[0] === 'S' ? len / n : 2 * p[1] * Math.sin(Math.abs(dth) / 2), mid = th + dth / 2;
      x += Math.sin(mid) * chord; z += Math.cos(mid) * chord; th += dth; s += len / n;
    }
  }
  return { points: pts, end: { x, z, th }, len: total };
}
const lobe = (start, side, L, y) => path(start, [['A', 40, 90 * side], ['S', L], ['A', 50, -180 * side], ['S', L], ['A', 40, 90 * side]], y);

// layout (see the header): start at (120, 0) heading east
const E = Math.PI / 2;
const P0 = { x: 120, z: 0, th: E };
const start = path(P0, [['S', 240]]);
const lobeA = lobe(start.end, 1, 120);
const chordA = path(start.end, [['S', 180]]);
const mid = path(lobeA.end, [['S', 100], ['A', 60, -90], ['S', 200], ['A', 60, -90], ['S', 40]]);
const lobeB = lobe(mid.end, 1, 100, (s, L) => 7 * (1 - Math.cos((2 * Math.PI * s) / L)) / 2);
const chordB = path(mid.end, [['S', 180]]);
const home = path(lobeB.end, [['S', 360], ['A', 60, -90], ['S', 200], ['A', 60, -90], ['S', 60]]);

// halfpipe on the start straight: flat floor to |lat| 5, curving up to ~6 at the walls, eased in/out over 50 units
export const HALFPIPE = [40, 230], HP_EASE = 50, HP_H = 7; // ease >= v * sqrt(6 * height / 60): 50 holds at boosted ~68 u/s
const hpW = (s) => smooth(HALFPIPE[0], HALFPIPE[0] + HP_EASE, s) * (1 - smooth(HALFPIPE[1] - HP_EASE, HALFPIPE[1], s));
// banked corners on the way home: right turns, so the right (inside) edge is lower
export const BANK = 0.3;
const cornerBank = (s, a, b) => smooth(a - 25, a + 10, s) * (1 - smooth(b - 10, b + 25, s));
const HC1 = [360, 360 + 30 * Math.PI], HC2 = [560 + 30 * Math.PI, 560 + 60 * Math.PI];
// bobbing bridge on the north straight of 'mid': three 16-unit pads, amplitude 2.2, period 1.8 s, phases 120° apart
export const BRIDGE = [264, 312], PAD = 16, PAD_A = 2.2, PAD_T = 1.8;
export const padHeight = (k, t) => PAD_A * Math.sin((2 * Math.PI * t) / PAD_T + (k * 2 * Math.PI) / 3);
function bridgeOffset(s, lat, t) {
  if (s < BRIDGE[0] - 3 || s > BRIDGE[1] + 3) return 0;
  const B = 3, v = (r) => (r < 0 || r > 2 ? 0 : padHeight(r, t));
  for (let j = 0; j <= 3; j++) { // smooth 6-unit blend across each pad edge
    const e = BRIDGE[0] + j * PAD;
    if (Math.abs(s - e) < B) return v(j - 1) + (v(j) - v(j - 1)) * smooth(-B, B, s - e);
  }
  return v(Math.floor((s - BRIDGE[0]) / PAD));
}

export const TESTBED2 = {
  grid: { first: 9, row: 8, stagger: 4, lat: 4.5 },
  routes: {
    segments: {
      start: { points: start.points, itemRows: [0.12],
        profile: (s, lat) => { const w = hpW(s); return w && Math.abs(lat) > 5 ? HP_H * w * ((Math.abs(lat) - 5) / 13) ** 2 : 0; },
        halfWidth: (s) => (hpW(s) > 0 ? 18 : 0) },
      lobeA: { points: lobeA.points, itemRows: [0.5] },
      chordA: { points: chordA.points, boostPads: [{ d: 90, lat: 0 }] },
      mid: { points: mid.points, itemRows: [0.1], offset: bridgeOffset, depth: PAD_A + 0.5 },
      lobeB: { points: lobeB.points },
      chordB: { points: chordB.points },
      home: { points: home.points, itemRows: [0.3, 0.7],
        bank: (s) => -BANK * Math.max(cornerBank(s, ...HC1), cornerBank(s, ...HC2)) },
    },
    variants: [
      ['start', 'lobeA', 'mid', 'lobeB', 'home'],
      ['start', 'chordA', 'mid', 'lobeB', 'home'],
      ['start', 'chordA', 'mid', 'chordB', 'home'],
    ],
    schedule: [0, 1, 2],
  },
};
export const buildLayout = () => buildRouteGraph(TESTBED2);

export function createCourse(scene) {
  const before = new Set(scene.children);
  const geo = buildLayout();
  const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...o });
  const add = (mesh, cast = false) => { mesh.castShadow = cast; mesh.receiveShadow = true; scene.add(mesh); return mesh; };

  scene.background = new THREE.Color(0x9aa3ad);
  scene.fog = new THREE.Fog(0x9aa3ad, 300, 1100);
  const hemi = new THREE.HemisphereLight(0xdfe6ee, 0x555a60, 1.4);
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 400 });
  scene.add(hemi, sun, sun.target);
  const SUN_DIR = new THREE.Vector3(0.4, 1, 0.3).normalize();
  add(new THREE.Mesh(new THREE.PlaneGeometry(2400, 2000).rotateX(-Math.PI / 2).translate(350, -10, 150), mat(0x6b7078)));

  // one group per segment (road, walls, deck skirt), drawn from the first variant that drives it
  const across = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => { const l = a + ((b - a) * i) / n; return [l, 0, (l - a) / (b - a)]; });
  const WI = 18.4, WO = 19.3;
  const wallL = [[[-WI, 1.05, 0], [-WI, -0.7, 1]], [[-WO, 1.07, 0], [-WI, 1.05, 1]], [[-WO, -0.7, 0], [-WO, 1.07, 1]]];
  const groups = {};
  for (const name of Object.keys(TESTBED2.routes.segments)) {
    const g = geo.routes.find((x) => x.segmentSet.has(name)), r = g.ranges.find((x) => x.name === name);
    const i0 = Math.round(r.d0 / g.ds), n = Math.round(r.len / g.ds);
    const grp = new THREE.Group();
    const shade = 0x8c8f94 + (geo.graph.shared.has(name) ? 0 : 0x0a0600);
    const mats = [mat(shade, { transparent: true }), mat(0xb8bcc2, { transparent: true }), mat(0x5d6168, { transparent: true })];
    const pieces = name === 'mid' ? [[i0, Math.round(BRIDGE[0] / g.ds) - 4], [i0 + Math.round(BRIDGE[1] / g.ds) + 4, n - Math.round(BRIDGE[1] / g.ds) - 4]] : [[i0, n]];
    for (const [a, c] of pieces) {
      grp.add(new THREE.Mesh(ribbon(g, a, c, [across(-WI, WI, 12)], 24), mats[0]));
      grp.add(new THREE.Mesh(ribbon(g, a, c, [...wallL, ...wallL.map(mirror)], 4), mats[1]));
      grp.add(new THREE.Mesh(ribbon(g, a, c, [[[WO, -1.2, 0], [-WO, -1.2, 1]]], 6), mats[2]));
    }
    grp.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } });
    scene.add(grp);
    groups[name] = { grp, mats, shown: 0, target: 0 };
  }
  // bobbing pads (moved every frame from the same offset function the physics reads)
  const mg = geo.routes[0], mr = mg.ranges.find((x) => x.name === 'mid');
  const pads = [0, 1, 2].map((k) => {
    const s = mg.samples[Math.round((mr.d0 + BRIDGE[0] + (k + 0.5) * PAD) / mg.ds) % mg.N];
    const m = add(new THREE.Mesh(new THREE.BoxGeometry(38, 1, PAD - 0.4), mat([0xd8a040, 0x40a0d8, 0x60c070][k])), true);
    m.position.copy(s.pos); m.rotation.y = Math.atan2(s.tangent.x, s.tangent.z);
    return { m, y: s.pos.y };
  });
  // start line + boost pads
  const s0 = mg.samples[0];
  const line = add(new THREE.Mesh(new THREE.PlaneGeometry(24, 2).rotateX(-Math.PI / 2), mat(0xf4f4f4, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })));
  line.position.copy(s0.pos).y += 0.02; line.rotation.y = Math.atan2(s0.tangent.x, s0.tangent.z);
  const allPads = geo.routes.flatMap((g) => g.boostPads).filter((p, i, a) => a.findIndex((q) => q.position.distanceTo(p.position) < 1) === i);
  for (const p of allPads) {
    const m = add(new THREE.Mesh(new THREE.PlaneGeometry(4, 6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x33e0ff, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })));
    m.position.copy(p.position).y += 0.03; m.rotation.y = p.heading;
  }

  // route events: segments rise and fade in when ready, sink and fade out when retired
  const setTarget = (name, v, instant) => { const s = groups[name]; if (!s) return; s.target = v; if (instant) s.shown = v; };
  const lap1 = new Set(geo.routes[geo.routeForLap(1)].segmentSet);
  for (const name in groups) setTarget(name, lap1.has(name) ? 1 : 0, true);
  const offs = [
    bus.on('route-reset', ({ segments }) => { for (const name in groups) setTarget(name, segments.includes(name) ? 1 : 0, true); }),
    bus.on('segment-ready', ({ segment }) => setTarget(segment, 1)),
    bus.on('segment-retired', ({ segment }) => setTarget(segment, 0)),
  ];

  const added = scene.children.filter((o) => !before.has(o));
  return makeTrack(scene, geo, added, {
    update(dt, time, focusPos) {
      for (const name in groups) {
        const s = groups[name];
        s.shown += Math.sign(s.target - s.shown) * Math.min(Math.abs(s.target - s.shown), dt / 1.5);
        s.grp.visible = s.shown > 0.001;
        s.grp.position.y = (s.shown - 1) * 8;
        for (const m of s.mats) { m.opacity = s.shown; m.depthWrite = s.shown >= 1; }
      }
      pads.forEach((p, k) => { p.m.position.y = p.y + padHeight(k, time) - 0.5; });
      if (focusPos) { sun.target.position.copy(focusPos); sun.position.copy(focusPos).addScaledVector(SUN_DIR, 200); }
    },
    dispose() { offs.forEach((off) => off()); scene.background = null; scene.fog = null; },
  });
}
