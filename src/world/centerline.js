// Pure track geometry for "Sunset Cove Circuit" (no DOM, no rendering): centerline, samples, closest-point
// queries, start grid, boost pads and item box spots. Importable from Node for self-tests.
import * as THREE from 'three';

export const ROAD_WIDTH = 24;
export const WALL_LIMIT = 18;
export const SAMPLE_SPACING = 0.75;
const TRACK_SCALE = 0.93;
const SMOOTH_POINTS = 360;
const SMOOTH_ITERATIONS = 40;

// Control points [x, y, z]. Driving order: start straight north (boost pads), sweeping left onto the ridge,
// cliff-top S-curves, a dive to the eastern hairpin, the coastal run west over the cove bridge, a crest,
// and a final sweeper back onto the straight. Start/finish is the first point (u = 0).
const CONTROL_POINTS = [
  [0, 2, -40],
  [0, 3, 90],
  [0, 5, 200],
  [16, 7.5, 285],
  [75, 10, 335],
  [155, 12, 338],
  [215, 13, 300],
  [262, 13.5, 252],
  [325, 13, 238],
  [385, 12, 250],
  [432, 11, 220],
  [444, 10, 165],
  [424, 9, 112],
  [420, 8, 62],
  [421, 7.5, 34],
  [433, 7, 8],
  [460, 7, -4],
  [484, 7, -5],
  [515, 7, -18],
  [529, 7, -50],
  [515, 7, -83],
  [482, 7, -97],
  [440, 7, -102],
  [390, 7.5, -106],
  [325, 8, -114],
  [262, 8, -122],
  [196, 8.5, -132],
  [138, 10.5, -150],
  [84, 9, -170],
  [36, 6, -168],
  [4, 3.5, -132],
];

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function headingOf(t) { return Math.atan2(t.x, t.z); }

export function buildCenterline() {
  // Rough layout curve -> evenly resampled -> Laplacian-smoothed (removes local curvature spikes) -> final curve.
  const rough = new THREE.CatmullRomCurve3(CONTROL_POINTS.map((p) => new THREE.Vector3(p[0] * TRACK_SCALE, p[1], p[2] * TRACK_SCALE)), true, 'centripetal');
  rough.arcLengthDivisions = 4000;
  let pts = rough.getSpacedPoints(SMOOTH_POINTS).slice(0, SMOOTH_POINTS);
  for (let it = 0; it < SMOOTH_ITERATIONS; it++) {
    pts = pts.map((p, i) => {
      const a = pts[(i - 1 + SMOOTH_POINTS) % SMOOTH_POINTS], b = pts[(i + 1) % SMOOTH_POINTS];
      return p.clone().lerp(a.clone().add(b).multiplyScalar(0.5), 0.5);
    });
  }
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
  curve.arcLengthDivisions = 6000; // accurate arc-length parametrisation for getPointAt
  const length = curve.getLength();
  const N = Math.round(length / SAMPLE_SPACING);
  const ds = length / N;

  const samples = new Array(N);
  const xs = new Float64Array(N), zs = new Float64Array(N), heads = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const u = i / N;
    const pos = curve.getPointAt(u);
    const tangent = curve.getTangentAt(u).normalize();
    const right = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();
    samples[i] = { pos, tangent, right, u, curvature: 0, dist: i * ds };
    xs[i] = pos.x; zs[i] = pos.z; heads[i] = headingOf(tangent);
  }
  // signed curvature (+ = turning right = heading decreasing), wide stencil for smoothness
  const K = 4;
  for (let i = 0; i < N; i++) {
    const a = heads[(i - K + N) % N], b = heads[(i + K) % N];
    samples[i].curvature = -wrapAngle(b - a) / (2 * K * ds);
  }

  const WINDOW = 48;
  const FAR2 = 30 * 30;

  function nearestIndex(px, pz, hint) {
    let best = -1, bestD = Infinity;
    if (hint != null && hint >= 0 && hint < N) {
      for (let k = -WINDOW; k <= WINDOW; k++) {
        const i = (hint + k + N) % N;
        const dx = xs[i] - px, dz = zs[i] - pz, d = dx * dx + dz * dz;
        if (d < bestD) { bestD = d; best = i; }
      }
      // accept if close to the road and not pinned to the window edge
      const edge = Math.abs(((best - hint + N + N / 2) % N) - N / 2) >= WINDOW;
      if (bestD < FAR2 && !edge) return best;
    }
    bestD = Infinity;
    for (let i = 0; i < N; i++) {
      const dx = xs[i] - px, dz = zs[i] - pz, d = dx * dx + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  // Projects onto the polyline segment next to the nearest sample for continuous u / lateral / height.
  function getClosest(pos, hintIndex = -1) {
    const i = nearestIndex(pos.x, pos.z, hintIndex);
    const s = samples[i];
    const fwd = (pos.x - s.pos.x) * s.tangent.x + (pos.z - s.pos.z) * s.tangent.z;
    const j = fwd >= 0 ? (i + 1) % N : (i - 1 + N) % N;
    const a = fwd >= 0 ? s : samples[j], b = fwd >= 0 ? samples[j] : s;
    const ex = b.pos.x - a.pos.x, ez = b.pos.z - a.pos.z;
    const t = THREE.MathUtils.clamp(((pos.x - a.pos.x) * ex + (pos.z - a.pos.z) * ez) / (ex * ex + ez * ez), 0, 1);
    const point = a.pos.clone().lerp(b.pos, t);
    const tangent = a.tangent.clone().lerp(b.tangent, t).normalize();
    const right = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();
    const ia = fwd >= 0 ? i : j;
    let u = (ia + t) / N;
    if (u >= 1) u -= 1;
    const lateral = (pos.x - point.x) * right.x + (pos.z - point.z) * right.z;
    return { index: i, u, lateral, point, tangent, right };
  }

  const at = (dist) => samples[((Math.round(dist / ds) % N) + N) % N];

  // Grid behind the line: two columns, pole (slot 0) on the left nearest the line, right column staggered back.
  const startGrid = [];
  for (let k = 0; k < 8; k++) {
    const row = k >> 1, col = k & 1;
    const s = at(length - (9 + row * 8 + col * 4));
    const lat = col ? 4.5 : -4.5;
    startGrid.push({ position: s.pos.clone().addScaledVector(s.right, lat), heading: headingOf(s.tangent) });
  }

  // Boost pads: down the start straight plus one on the coastal run.
  const boostPads = [
    [70, -5], [130, 5], [190, 0], [length * 0.7, -4],
  ].map(([d, lat]) => {
    const s = at(d);
    return { position: s.pos.clone().addScaledVector(s.right, lat).setY(s.pos.y + 0.02), heading: headingOf(s.tangent), length: 6, width: 4 };
  });

  // Item box rows (4 across) spread around the lap, clear of the pads.
  const itemBoxSpots = [];
  for (const f of [0.17, 0.36, 0.53, 0.77, 0.9]) {
    const s = at(length * f);
    for (const lat of [-7.5, -2.5, 2.5, 7.5]) itemBoxSpots.push(s.pos.clone().addScaledVector(s.right, lat).setY(s.pos.y + 1.2));
  }

  return { curve, length, N, ds, samples, getClosest, startGrid, boostPads, itemBoxSpots };
}

// Sample index range [i0, i1] of the cove bridge (on the coastal run). Kept here so terrain and tests agree.
export function bridgeRange(track) {
  const { N } = track;
  return [Math.round(N * 0.765), Math.round(N * 0.81)];
}
