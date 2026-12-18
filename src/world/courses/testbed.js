// Engine testbed (plain grey): a figure-eight with a 12-unit-clearance overpass, a 15% climb, a drop-off jump to the
// lower level and course hazards of every type that switch on from stage index 1 (lap 2). Also stands in for
// 'datacenter' until that course exists.
import * as THREE from 'three';
import { assetGeometry } from '../../assets.js';
const hall = (name) => assetGeometry('hall', name);
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildCenterline } from '../centerline.js';
import { ribbon, mirror, makeTrack } from '../road.js';

const A = 270, B = 110;          // lemniscate x = A sin t, z = B sin 2t: ~1500 units, min radius ~63
const UPPER = 13.5;              // upper level road height: deck underside 12.3 above the lower road at the crossing
const DECK = 1.2;
const GROUND = -0.6;

// Lap length in XZ (elevation(u) works in lap fractions of it).
const LAP = (() => {
  let L = 0, px = 0, pz = 0;
  for (let i = 1; i <= 4000; i++) {
    const t = (i / 4000) * Math.PI * 2, x = A * Math.sin(t), z = B * Math.sin(2 * t);
    L += Math.hypot(x - px, z - pz); px = x; pz = z;
  }
  return L;
})();

// Height change of `rise` starting at distance s0 at constant `grade`, with the grade eased in/out over `e` units.
function ramp(s, s0, rise, grade, e) {
  const g = Math.abs(grade), len = Math.abs(rise) / g + e, x = s - s0, sgn = Math.sign(rise);
  if (x <= 0) return 0;
  if (x >= len) return rise;
  if (x < e) return sgn * g * x * x / (2 * e);
  if (x > len - e) return rise - sgn * g * (len - x) ** 2 / (2 * e);
  return sgn * g * (e / 2 + x - e);
}

const CLIMB_AT = 0.10, DROP_AT = 0.62, KICK = 0.6;
export const TESTBED = {
  points: Array.from({ length: 48 }, (_, i) => {
    const t = (i / 48) * Math.PI * 2;
    return [A * Math.sin(t), 0, B * Math.sin(2 * t)];
  }),
  smoothPoints: 480,
  smoothIterations: 2,
  // lower crossing at u = 0 (start line, under the overpass), upper crossing at u = 0.5
  elevation(u) {
    const s = u * LAP;
    return ramp(s, CLIMB_AT * LAP, UPPER, 0.15, 20) // the 15% climb
      + ramp(s, DROP_AT * LAP, KICK, 0.12, 6) // small kicker lip...
      + ramp(s, DROP_AT * LAP + KICK / 0.12 + 6, -(UPPER + KICK), 0.8, 3); // ...then the drop-off to the lower level
  },
  boostPads: [{ d: 60, lat: -4 }, { u: 0.56, lat: 0 }],
  itemRows: [0.07, 0.3, 0.45, 0.75, 0.9],
};

// Course hazards (off until stage index 1): [u, lateral, type, radius, extra]
const HAZARDS = [
  [0.27, -6, 'spin', 1.6],
  [0.82, 6, 'spin', 1.6],
  [0.36, 7, 'push', 2.4, { side: -1, strength: 18 }],
  [0.86, -7, 'push', 2.4, { side: 1, strength: 18 }],
  [0.33, 3, 'block', 2],
  [0.93, -3, 'block', 2.2],
];

export function createCourse(scene) {
  const before = new Set(scene.children);
  const geo = buildCenterline(TESTBED);
  const { samples: S, N, ds } = geo;
  const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...o });
  const add = (mesh, cast = false) => { mesh.castShadow = cast; mesh.receiveShadow = true; scene.add(mesh); return mesh; };

  scene.background = new THREE.Color(0x9aa3ad);
  scene.fog = new THREE.Fog(0x9aa3ad, 250, 900);
  const hemi = new THREE.HemisphereLight(0xdfe6ee, 0x555a60, 1.4);
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 400 });
  sun.shadow.bias = -0.0005;
  scene.add(hemi, sun, sun.target);
  const SUN_DIR = new THREE.Vector3(0.4, 1, 0.3).normalize();

  add(new THREE.Mesh(new THREE.PlaneGeometry(1600, 1000).rotateX(-Math.PI / 2).translate(0, GROUND, 0), mat(0x6b7078)));
  add(new THREE.Mesh(ribbon(geo, 0, N, [[[-12, 0, 0], [12, 0, 1]]], 24), mat(0x8c8f94)));
  const sh = [[-18.4, -0.02, 0], [-12, -0.02, 1]];
  add(new THREE.Mesh(ribbon(geo, 0, N, [sh, mirror(sh)], 8), mat(0x74787e)));
  const WI = 18.4, WO = 19.3;
  const wallL = [[[-WI, 1.05, 0], [-WI, -0.7, 1]], [[-WO, 1.07, 0], [-WI, 1.05, 1]], [[-WO, -0.7, 0], [-WO, 1.07, 1]]];
  add(new THREE.Mesh(ribbon(geo, 0, N, [...wallL, ...wallL.map(mirror)], 4), mat(0xb8bcc2)), true);

  // deck underside + skirts wherever the road is raised, pillars down to the ground (never onto the lower road)
  const raised = (i) => S[i].pos.y > 0.6;
  const deckGeos = [], pillarSpots = [];
  for (let i = 0; i < N; i++) {
    if (!raised(i) || raised((i - 1 + N) % N)) continue;
    let len = 0;
    while (raised((i + len) % N) && len < N) len++;
    deckGeos.push(ribbon(geo, i, len, [[[WO, -DECK, 0], [-WO, -DECK, 1]], [[-WO, -DECK, 0], [-WO, -0.7, 1]], mirror([[-WO, -DECK, 0], [-WO, -0.7, 1]])], 6));
    for (let k = Math.round(8 / ds); k < len; k += Math.round(18 / ds)) pillarSpots.push(S[(i + k) % N]);
  }
  if (deckGeos.length) add(new THREE.Mesh(mergeGeometries(deckGeos), mat(0xa4a8ae)), true);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3();
  const pillarM = [];
  for (const s of pillarSpots) for (const lat of [-9, 9]) {
    p.copy(s.pos).addScaledVector(s.right, lat).setY(0);
    const c = geo.getClosest(p);
    if (c.point.y < 1 && Math.abs(c.lateral) < 21) continue; // would stand on the lower road
    const h = s.pos.y - DECK - GROUND;
    if (h > 0.5) pillarM.push(m4.clone().compose(p.clone().setY(GROUND + h / 2), q.setFromAxisAngle(up, Math.atan2(s.tangent.x, s.tangent.z)), sc.set(1.6, h, 1.6)));
  }
  const pillars = new THREE.InstancedMesh(hall('Pylon').translate(0, -0.5, 0), mat(0xffffff, { vertexColors: true }), Math.max(1, pillarM.length));
  pillars.count = pillarM.length;
  pillarM.forEach((m, i) => pillars.setMatrixAt(i, m));
  add(pillars, true);

  // start line and boost pads
  const s0 = S[0];
  const line = add(new THREE.Mesh(new THREE.PlaneGeometry(24, 2).rotateX(-Math.PI / 2), mat(0xf4f4f4, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })));
  line.position.copy(s0.pos).y += 0.02; line.rotation.y = Math.atan2(s0.tangent.x, s0.tangent.z);
  const padMat = new THREE.MeshBasicMaterial({ color: 0x33e0ff, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const pads = new THREE.InstancedMesh(new THREE.PlaneGeometry(4, 6).rotateX(-Math.PI / 2), padMat, geo.boostPads.length);
  const e = new THREE.Euler();
  geo.boostPads.forEach((pad, i) => {
    const c = geo.getClosest(pad.position);
    pads.setMatrixAt(i, m4.compose(pad.position.clone().setY(c.point.y + 0.03), q.setFromEuler(e.set(-Math.asin(c.tangent.y), pad.heading, 0, 'YXZ')), sc.set(1, 1, 1)));
  });
  add(pads);

  // hazards: live array for hazards.js / AI, each with a simple marker mesh shown while active
  const hzMat = { spin: mat(0xffffff, { vertexColors: true }), push: mat(0xffffff, { emissive: 0x334455 }), block: mat(0xffffff, { vertexColors: true }) };
  const hazards = HAZARDS.map(([u, lat, type, radius, x = {}]) => {
    const s = S[Math.round(u * N) % N];
    const hz = { position: s.pos.clone().addScaledVector(s.right, lat), radius, height: 3, active: false, type };
    let g;
    if (type === 'push') {
      hz.dir = s.right.clone().multiplyScalar(x.side); hz.strength = x.strength;
      g = new THREE.ConeGeometry(radius * 0.6, 2.2, 12).rotateZ(Math.PI / 2 * x.side).translate(0, 1, 0);
      g.rotateY(Math.atan2(s.tangent.x, s.tangent.z));
    } else if (type === 'spin') g = hall('Spinner').scale(radius, 1, radius);
    else g = hall('Drive').translate(0, 0, -0.5).scale(radius * 1.6, 1.4, radius * 1.6);
    hz.mesh = add(new THREE.Mesh(g, hzMat[type]), true);
    hz.mesh.position.copy(hz.position);
    hz.mesh.visible = false;
    return hz;
  });

  const added = scene.children.filter((o) => !before.has(o));
  return makeTrack(scene, geo, added, {
    hazards,
    update(dt, time, focusPos, stage) {
      const on = (stage?.index ?? 0) >= 1;
      for (const hz of hazards) { hz.active = on; hz.mesh.visible = on; if (hz.type === 'spin') hz.mesh.rotation.y = time * 3; }
      if (focusPos) { sun.target.position.copy(focusPos); sun.position.copy(focusPos).addScaledVector(SUN_DIR, 200); }
    },
    dispose() { scene.background = null; scene.fog = null; },
  });
}
