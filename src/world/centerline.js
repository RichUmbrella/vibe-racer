// Pure track geometry (no DOM, no rendering): centerline, samples, closest-point queries, start grid, boost pads
// and item box spots, built from a per-course definition (see LOCALHOST in courses/localhost.js). Importable from Node.
//
// courseDef = {
//   points: [[x, y, z], ...]   control points, driving order; the first is u = 0 unless startU is set
//   scale = 1                  multiplies x and z of the control points
//   smoothPoints = 360, smoothIterations = 40   resample count and Laplacian smoothing passes
//   startU = 0                 shifts the start/finish line (u = 0) to this fraction of the smoothed loop
//   elevation?: (u) => y       optional: replaces y of the smoothed loop (exact floor heights, ramps, drops)
//   bridge?: [u0, u1]          optional: deck range used by buildRoad/terrain (bridgeRange)
//   grid = { first: 9, row: 8, stagger: 4, lat: 4.5 }   start grid distances behind the line
//   boostPads: [{ d | u, lat }]   d = distance from the line in units, or u = lap fraction
//   itemRows: [u, ...], itemLanes = [-7.5, -2.5, 2.5, 7.5]
//   surface?: { ... }          optional cross-section shape, see setSurface below (or call geo.setSurface later)
// }
// Route-graph courses (lap-scheduled variants built from shared segments) are built by buildRouteGraph in routes.js.
import * as THREE from 'three';

export const ROAD_WIDTH = 24;
export const WALL_LIMIT = 18;
export const SAMPLE_SPACING = 0.75;
function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

// ground: surface height at this lateral (= point.y on a flat cross-section); slopeLat / slopeAlong: d ground / d lateral
// and / d distance from the cross-section shape; groundVy: vertical speed of a moving road section (0 when static).
export const closestResult = () => ({ index: 0, u: 0, lateral: 0, point: new THREE.Vector3(), tangent: new THREE.Vector3(), right: new THREE.Vector3(), ground: 0, slopeLat: 0, slopeAlong: 0, groundVy: 0 });

export function headingOf(t) { return Math.atan2(t.x, t.z); }

export function buildCenterline(def) {
  const P = def.smoothPoints ?? 360, scale = def.scale ?? 1;
  // Rough layout curve -> evenly resampled -> Laplacian-smoothed (removes local curvature spikes) -> final curve.
  const rough = new THREE.CatmullRomCurve3(def.points.map((p) => new THREE.Vector3(p[0] * scale, p[1], p[2] * scale)), true, 'centripetal');
  rough.arcLengthDivisions = 4000;
  let pts = rough.getSpacedPoints(P).slice(0, P);
  for (let it = 0, n = def.smoothIterations ?? 40; it < n; it++) {
    pts = pts.map((p, i) => {
      const a = pts[(i - 1 + P) % P], b = pts[(i + 1) % P];
      return p.clone().lerp(a.clone().add(b).multiplyScalar(0.5), 0.5);
    });
  }
  if (def.startU) { const k = Math.round(def.startU * P) % P; pts = pts.slice(k).concat(pts.slice(0, k)); }
  if (def.elevation) pts.forEach((p, i) => { p.y = def.elevation(i / P); });
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
  curve.arcLengthDivisions = 6000; // accurate arc-length parametrisation for getPointAt
  const length = curve.getLength();
  const N = Math.round(length / SAMPLE_SPACING);
  const ds = length / N;

  const samples = new Array(N);
  const xs = new Float64Array(N), zs = new Float64Array(N), heads = new Float64Array(N);
  const ys = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const u = i / N;
    const pos = curve.getPointAt(u);
    const tangent = curve.getTangentAt(u).normalize();
    const right = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();
    samples[i] = { pos, tangent, right, u, curvature: 0, dist: i * ds };
    xs[i] = pos.x; ys[i] = pos.y; zs[i] = pos.z; heads[i] = headingOf(tangent);
  }
  // signed curvature (+ = turning right = heading decreasing), wide stencil for smoothness
  const K = 4;
  for (let i = 0; i < N; i++) {
    const a = heads[(i - K + N) % N], b = heads[(i + K) % N];
    samples[i].curvature = -wrapAngle(b - a) / (2 * K * ds);
  }

  const WINDOW = 48;
  const FAR2 = 30 * 30;
  let CEILING = 4; // window search ignores road more than this far above pos: it is an upper floor, not the ground
  // (setSurface adds how far a bank or moving section can sit below the centerline)
  const VW2 = 4; // full search: vertical distance weighted 2x, so stacked floors resolve to the nearer level

  function nearestIndex(px, py, pz, hint) {
    let best = -1, bestD = Infinity;
    if (hint != null && hint >= 0 && hint < N) {
      for (let k = -WINDOW; k <= WINDOW; k++) {
        const i = (hint + k + N) % N;
        if (ys[i] > py + CEILING) continue;
        const dx = xs[i] - px, dz = zs[i] - pz, d = dx * dx + dz * dz;
        if (d < bestD) { bestD = d; best = i; }
      }
      // accept if close to the road and not pinned to the window edge
      const edge = best < 0 || Math.abs(((best - hint + N + N / 2) % N) - N / 2) >= WINDOW;
      if (bestD < FAR2 && !edge) return best;
    }
    bestD = Infinity;
    for (let i = 0; i < N; i++) {
      const dx = xs[i] - px, dy = ys[i] - py, dz = zs[i] - pz, d = dx * dx + dz * dz + VW2 * dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  // Projects onto the polyline segment next to the nearest sample for continuous u / lateral / height.
  // Pass `out` (from closestResult()) in per-frame code to fill it instead of allocating 4 objects per call.
  function getClosest(pos, hintIndex = -1, out = closestResult()) {
    const i = nearestIndex(pos.x, pos.y, pos.z, hintIndex);
    const s = samples[i];
    const fwd = (pos.x - s.pos.x) * s.tangent.x + (pos.z - s.pos.z) * s.tangent.z;
    const j = fwd >= 0 ? (i + 1) % N : (i - 1 + N) % N;
    const a = fwd >= 0 ? s : samples[j], b = fwd >= 0 ? samples[j] : s;
    const ex = b.pos.x - a.pos.x, ez = b.pos.z - a.pos.z;
    const t = THREE.MathUtils.clamp(((pos.x - a.pos.x) * ex + (pos.z - a.pos.z) * ez) / (ex * ex + ez * ez), 0, 1);
    const point = out.point.copy(a.pos).lerp(b.pos, t);
    const tangent = out.tangent.copy(a.tangent).lerp(b.tangent, t).normalize();
    const right = out.right.set(-tangent.z, 0, tangent.x).normalize();
    const ia = fwd >= 0 ? i : j;
    let u = (ia + t) / N;
    if (u >= 1) u -= 1;
    const lateral = (pos.x - point.x) * right.x + (pos.z - point.z) * right.z;
    out.index = i; out.u = u; out.lateral = lateral;
    if (surf) groundAt(out, ia, fwd >= 0 ? j : i, t);
    else { out.ground = point.y; out.slopeLat = 0; out.slopeAlong = 0; out.groundVy = 0; }
    return out;
  }

  // ---- cross-section shape (banking, halfpipe profile, moving sections); null = flat, the zero-cost default ----
  // surface = { bank?(d) -> roll angle in rad (+ = right edge higher), profile?(d, lat) -> dy (halfpipe curve),
  //             offset?(d, lat, time) -> dy (moving road; time = clock.t, set by makeTrack's update), depth = 0 (how far
  //             offset can go below the centerline), halfWidth?(d) -> drivable half width (road speed out to it) }
  // d = distance along this loop from the line (u * length). Callbacks must be cheap and return 0 outside their range.
  let surf = null, bankTan = null;
  const clock = { t: 0 };
  const E_LAT = 0.05, E_D = 0.4, E_T = 1 / 60;
  function groundAt(out, ia, ib, t) {
    const lat = out.lateral, d = out.u * length;
    let y = out.point.y, sl = 0, sa = 0, vy = 0;
    if (bankTan) { const tb = bankTan[ia] + (bankTan[ib] - bankTan[ia]) * t; y += lat * tb; sl += tb; }
    const p = surf.profile;
    if (p) {
      const v = p(d, lat);
      if (v) { y += v; sl += (p(d, lat + E_LAT) - p(d, lat - E_LAT)) / (2 * E_LAT); sa += (p(d + E_D, lat) - p(d - E_D, lat)) / (2 * E_D); }
      else if (p(d + E_D, lat) || p(d - E_D, lat)) sa += (p(d + E_D, lat) - p(d - E_D, lat)) / (2 * E_D);
    }
    const o = surf.offset;
    if (o) {
      const T = clock.t, v = o(d, lat, T);
      y += v;
      vy = (o(d, lat, T + E_T) - o(d, lat, T - E_T)) / (2 * E_T);
      sa += (o(d + E_D, lat, T) - o(d - E_D, lat, T)) / (2 * E_D);
      if (v) sl += (o(d, lat + E_LAT, T) - o(d, lat - E_LAT, T)) / (2 * E_LAT);
    }
    out.ground = y; out.slopeLat = sl; out.slopeAlong = sa; out.groundVy = vy;
  }
  function setSurface(s) {
    surf = s || null; bankTan = null; CEILING = 4;
    if (!surf) return;
    let deep = surf.depth ?? 0;
    if (surf.bank) {
      bankTan = new Float64Array(N);
      for (let i = 0; i < N; i++) { bankTan[i] = Math.tan(surf.bank(i * ds)); deep = Math.max(deep, WALL_LIMIT * Math.abs(bankTan[i])); }
    }
    if (surf.halfWidth) for (let i = 0; i < N; i++) { const w = surf.halfWidth(i * ds); if (w) samples[i].roadHalf = w; }
    CEILING = 4 + deep;
  }
  // Static surface height (bank + profile, no moving offset) at sample i and lateral: for road meshes (ribbon).
  const surfaceY = (i, lat) => (bankTan ? lat * bankTan[i] : 0) + (surf?.profile ? surf.profile(i * ds, lat) : 0);

  const at = (dist) => samples[((Math.round(dist / ds) % N) + N) % N];

  // Grid behind the line: two columns, pole (slot 0) on the left nearest the line, right column staggered back.
  const grid = { first: 9, row: 8, stagger: 4, lat: 4.5, ...def.grid };
  const startGrid = [];
  for (let k = 0; k < 8; k++) {
    const row = k >> 1, col = k & 1;
    const s = at(length - (grid.first + row * grid.row + col * grid.stagger));
    const lat = col ? grid.lat : -grid.lat;
    startGrid.push({ position: s.pos.clone().addScaledVector(s.right, lat), heading: headingOf(s.tangent) });
  }

  const boostPads = (def.boostPads ?? []).map(({ d, u, lat = 0 }) => {
    const s = at(d ?? length * u);
    return { position: s.pos.clone().addScaledVector(s.right, lat).setY(s.pos.y + 0.02), heading: headingOf(s.tangent), length: 6, width: 4 };
  });

  // Item box rows across the road.
  const itemBoxSpots = [];
  for (const f of def.itemRows ?? []) {
    const s = at(length * f);
    for (const lat of def.itemLanes ?? [-7.5, -2.5, 2.5, 7.5]) itemBoxSpots.push(s.pos.clone().addScaledVector(s.right, lat).setY(s.pos.y + 1.2));
  }

  const geo = { curve, length, N, ds, samples, getClosest, startGrid, boostPads, itemBoxSpots, bridge: def.bridge, clock, setSurface,
    get surface() { return surf; }, surfaceY: (i, lat) => (surf ? surfaceY(i, lat) : 0) };
  if (def.surface) setSurface(def.surface);
  return geo;
}

// Sample index range [i0, i1] of the course's bridge deck (def.bridge, lap fractions). Kept here so terrain and tests agree.
export function bridgeRange(track) {
  const { N } = track;
  const [u0, u1] = track.bridge ?? [0, 0];
  return [Math.round(N * u0), Math.round(N * u1)];
}
