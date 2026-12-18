// Route graph: a course made of segments joined at junctions, with a lap schedule saying which variant (a closed loop
// of segments) each lap drives. Every variant is a full buildCenterline() loop, so per-kart code just reads the
// variant of the kart's lap (track.route(kart)). Pure geometry + race bookkeeping; importable from Node.
//
// courseDef.routes = {
//   segments: { name: { points: [[x, y, z], ...],   from its start junction (inclusive) to its end junction (exclusive)
//                       bank?(s, len), profile?(s, lat, len), offset?(s, lat, time, len), depth?, halfWidth?(s, len),
//                       boostPads?: [{ d, lat }], itemRows?: [f] } },   s = distance into the segment, f = fraction
//   variants: [['start', 'lobe', 'home'], ['start', 'chord', 'home'], ...],   all start with the same segment (the line
//                                                                             is its first point) and end with the same one
//   schedule: [0, 1, 2],   variant index for lap 1, 2, 3...; later laps repeat the last entry
// }
// Other courseDef fields used: grid, smoothIterations (default 0: segment points are kept, so shared segments match
// across variants except within one control-point spacing of a junction).
import { buildCenterline } from './centerline.js';

const READY_LEAD = 4;   // s: segment-ready fires this long before the first kart can reach the segment
const RETIRE_PAST = 30; // units: a kart this far past a segment's end no longer counts as able to use it

export function buildRouteGraph(def) {
  const { segments, variants, schedule = [0] } = def.routes;
  const first = variants[0][0], last = variants[0][variants[0].length - 1];
  if (!variants.every((v) => v[0] === first && v[v.length - 1] === last)) throw new Error('route variants must share their first and last segment');
  const routeForLap = (lap) => schedule[Math.min(schedule.length, Math.max(1, lap)) - 1];
  const shared = new Set(Object.keys(segments).filter((n) => variants.every((v) => v.includes(n))));

  const geos = variants.map((list, v) => {
    const pts = [], starts = [];
    for (const name of list) { starts.push(pts.length); pts.push(...segments[name].points); }
    const cum = [0];
    for (let i = 1; i <= pts.length; i++) { const a = pts[i - 1], b = pts[i % pts.length]; cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])); }
    const total = cum[pts.length];
    const geo = buildCenterline({ points: pts, smoothPoints: Math.round(total / 2), smoothIterations: def.smoothIterations ?? 0, grid: def.grid });
    const { N, length, samples } = geo;
    // segment ranges in this variant's distance: each junction point projected near its polyline position
    const ranges = list.map((name, k) => {
      const p = pts[starts[k]], hint = Math.round((cum[starts[k]] / total) * N) % N;
      const d0 = k === 0 ? 0 : geo.getClosest({ x: p[0], y: p[1], z: p[2] }, hint).u * length;
      return { name, seg: segments[name], d0 };
    });
    ranges.forEach((r, k) => { r.d1 = k + 1 < ranges.length ? ranges[k + 1].d0 : length; r.len = r.d1 - r.d0; });
    const segAt = (d) => {
      d = ((d % length) + length) % length;
      for (let k = ranges.length - 1; k > 0; k--) if (d >= ranges[k].d0) return ranges[k];
      return ranges[0];
    };
    for (const s of samples) { const r = segAt(s.dist); s.segment = r.name; s.shared = shared.has(r.name); }
    const has = (key) => ranges.some((r) => r.seg[key]);
    if (has('bank') || has('profile') || has('offset') || has('halfWidth')) {
      geo.setSurface({
        bank: has('bank') ? (d) => { const r = segAt(d); return r.seg.bank ? r.seg.bank(d - r.d0, r.len) : 0; } : undefined,
        profile: has('profile') ? (d, lat) => { const r = segAt(d); return r.seg.profile ? r.seg.profile(d - r.d0, lat, r.len) : 0; } : undefined,
        offset: has('offset') ? (d, lat, t) => { const r = segAt(d); return r.seg.offset ? r.seg.offset(d - r.d0, lat, t, r.len) : 0; } : undefined,
        halfWidth: has('halfWidth') ? (d) => { const r = segAt(d); return r.seg.halfWidth ? r.seg.halfWidth(d - r.d0, r.len) : 0; } : undefined,
        depth: Math.max(0, ...ranges.map((r) => r.seg.depth ?? 0)),
      });
    }
    const at = (d) => samples[((Math.round(d / geo.ds) % N) + N) % N];
    geo.boostPads = ranges.flatMap((r) => (r.seg.boostPads ?? []).map(({ d, lat = 0 }) => {
      const s = at(r.d0 + d);
      return { position: s.pos.clone().addScaledVector(s.right, lat).setY(s.pos.y + 0.02), heading: Math.atan2(s.tangent.x, s.tangent.z), length: 6, width: 4 };
    }));
    geo.variant = v;
    geo.ranges = ranges;
    geo.segmentSet = new Set(list);
    return geo;
  });

  // item rows: once per segment, from the first variant that drives it
  const itemBoxSpots = [];
  for (const name of Object.keys(segments)) {
    const g = geos.find((x) => x.segmentSet.has(name));
    if (!g) continue;
    const r = g.ranges.find((x) => x.name === name);
    for (const f of segments[name].itemRows ?? []) {
      const s = g.samples[Math.round((r.d0 + f * r.len) / g.ds) % g.N];
      for (const lat of def.itemLanes ?? [-7.5, -2.5, 2.5, 7.5]) itemBoxSpots.push(s.pos.clone().addScaledVector(s.right, lat).setY(s.pos.y + 1.2));
    }
  }
  const geo = geos[0];
  geo.itemBoxSpots = itemBoxSpots;
  geo.routes = geos;
  geo.routeForLap = routeForLap;
  geo.graph = { segments, variants, schedule, shared, routeForLap };
  return geo;
}

// Sample index on `view` at signed distance d from the line (d < 0 = before the line). For remapping a hint across variants.
export function indexAt(view, d) {
  const N = view.samples.length;
  return ((Math.round(d / (view.length / N)) % N) + N) % N;
}

// Closest point for a moving object `o` ({ view, lap, hint, prevU }) that follows the route of its own lap: crossing
// the line switches it to the next lap's variant (bolts, seekers, swarms). Single-route tracks: plain getClosest.
export function followRoute(track, o, pos, out) {
  let c = o.view.getClosest(pos, o.hint, out);
  if (track.routes) {
    const fwd = o.prevU > 0.9 && c.u < 0.1, back = o.prevU < 0.1 && c.u > 0.9;
    if (fwd || back) {
      o.lap += fwd ? 1 : -1;
      const nv = track.routes[track.routeForLap(o.lap)];
      if (nv !== o.view) {
        const d = fwd ? c.u * o.view.length : (c.u - 1) * o.view.length;
        o.view = nv;
        c = nv.getClosest(pos, indexAt(nv, d), out);
      }
    }
    o.prevU = c.u;
  }
  o.hint = c.index;
  return c;
}

// Route state for one moving object starting from kart k (its view, lap, index and u).
export function routeState(track, k, o = {}) {
  o.view = track.route ? track.route(k) : track; o.lap = k.lap; o.prevU = k.trackU;
  o.hint = k.trackIndex >= 0 ? k.trackIndex : undefined;
  return o;
}

// Segment lifecycle for race.js: `route-reset {segments}` at creation (the lap-1 segments, already in place), then
// `segment-ready {segment}` READY_LEAD seconds before the first kart can reach a segment it has not driven yet, and
// `segment-retired {segment}` once no kart can drive it again. Each segment readies and retires at most once per race.
export function createRouteEvents(track, karts, bus, totalLaps) {
  const { segments, routeForLap } = track.graph;
  const state = new Map(Object.keys(segments).map((n) => [n, 'pending']));
  const lapOf = (k) => Math.min(totalLaps, Math.max(1, k.lap));
  const view = (lap) => track.routes[routeForLap(lap)];
  const first = [...view(1).segments];
  for (const n of first) state.set(n, 'ready');
  bus.emit('route-reset', { segments: first });

  function canUse(k, name) {
    const lap = lapOf(k), v = view(lap);
    for (let l = lap + 1; l <= totalLaps && !k.finished; l++) if (view(l).segments.has(name)) return true;
    if (!v.segments.has(name)) return false;
    if (k.finished || k.lap < 1 || lap >= totalLaps) return true; // grid karts have the lap ahead; the final route is lapped after the finish
    const r = v.ranges.find((x) => x.name === name);
    return k.trackU * v.length < r.d1 + RETIRE_PAST;
  }
  // within READY_LEAD seconds (at the kart's current speed, min 10) of reaching the segment, this lap or the next
  function soon(k, name) {
    if (k.finished) return false;
    const lap = lapOf(k), v = view(lap), at = k.lap < 1 ? 0 : k.trackU * v.length;
    const r = v.ranges.find((x) => x.name === name);
    let d = Infinity;
    if (r && at < r.d1) d = Math.max(0, r.d0 - at);
    else if (k.lap >= 1 && lap < totalLaps) { const nr = view(lap + 1).ranges.find((x) => x.name === name); if (nr) d = v.length - at + nr.d0; }
    return d / Math.max(Math.abs(k.speed), 10) < READY_LEAD;
  }
  return {
    update() {
      for (const [name, st] of state) {
        if (st === 'pending' && karts.some((k) => soon(k, name))) { state.set(name, 'ready'); bus.emit('segment-ready', { segment: name }); }
        else if (st === 'ready' && !karts.some((k) => canUse(k, name))) { state.set(name, 'retired'); bus.emit('segment-retired', { segment: name }); }
      }
    },
    state,
  };
}
