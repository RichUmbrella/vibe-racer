// node --import ./tools/test/register.mjs tools/test/context_layout_test.mjs -- The Context Window route graph: engine limits
// on every variant (closure, lengths, radius, slope, bank, stacked floors, junctions, chords, halfpipe, bridge), three
// different laps (shared length, set pieces, shapes, the lap-2 figure-8 crossing), roads of different laps clear of
// each other, getClosest on the right variant where routes overlap or cross, and the segment-ready / segment-retired
// events in a short race. Writes the three laps' minimap shapes to dist/context_laps.svg.
import * as THREE from 'three';
import fs from 'node:fs';
const S = new URL('../../src/', import.meta.url).href;
const L = await import(S + 'world/courses/context/layout.js');
const { bus } = await import(S + 'bus.js');
const { makeTrack } = await import(S + 'world/road.js');
const { createRouteEvents } = await import(S + 'world/routes.js');
const geo = L.buildLayout();
const fails = []; const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) fails.push(msg); };
const segDef = L.CONTEXT.routes.segments, variants = L.CONTEXT.routes.variants, names = Object.keys(segDef);
const SHARED = new Set(['start', 'home']);
const xz = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const at = (g, d) => g.samples[((Math.round(d / g.ds) % g.N) + g.N) % g.N];
const view = (n) => L.segmentView(geo, n);

check(L.CLOSURE.every((v) => Math.abs(v) < 1e-6), 'every segment closes exactly on its junctions');
const lens = geo.routes.map((g) => g.length);
check(lens[0] >= 1900 && lens[0] <= 2400, `lap 1 route ${lens[0].toFixed(0)} in 1900..2400`);
check(lens[1] < lens[0] * 0.88 && lens[2] < lens[1] * 0.88, `every lap a clearly shorter summary ${lens.map((l) => l.toFixed(0)).join(' > ')}`);
const allY = geo.routes.flatMap((g) => g.samples.map((s) => s.pos.y));
check(Math.max(...allY) - Math.min(...allY) >= 55, `height span ${(Math.max(...allY) - Math.min(...allY)).toFixed(1)} >= 55`);
const tw = L.TOWER_BODY;
check(tw.height >= 60 && tw.height <= 95, `tower ${tw.height} tall`);
check(names.every((n) => L.SEGMENT_ROLE[n]), 'every segment has a role');

// drop chutes in each variant's distance
// (segment-local d is XZ distance: project the chute's first / last control point)
const dropRanges = (g) => L.DROPS.filter((d) => g.segmentSet.has(d.segment)).map((d) => {
  const P = segDef[d.segment].points, r = g.ranges.find((x) => x.name === d.segment), hint = Math.round((r.d0 + d.d0) / g.ds) % g.N;
  const u = (k) => { const p = P[Math.min(P.length - 1, Math.round(k / 2))]; return g.getClosest({ x: p[0], y: p[1], z: p[2] }, hint).u * g.length; };
  return [u(d.d0) - 1, u(d.d1) + 1];
});
const bankAt = (g, i) => Math.abs(g.surface?.bank?.(i * g.ds) ?? 0);
const lift = (n) => (n === L.HALFPIPE.segment ? L.HALFPIPE.height : 0) + (n === L.BRIDGE.segment ? L.BRIDGE.amp + 0.5 : 0);
for (const g of geo.routes) {
  const { samples: SM, N, ds } = g, tag = `v${g.variant}`, drops = dropRanges(g);
  let maxK = 0, maxSlope = 0, at0 = null, maxBank = 0, bankR = Infinity;
  for (let i = 0; i < N; i++) {
    const k = Math.abs(SM[i].curvature); maxK = Math.max(maxK, k);
    const b = bankAt(g, i); maxBank = Math.max(maxBank, b); if (b > 0.01) bankR = Math.min(bankR, 1 / Math.max(k, 1e-9));
    const a = SM[(i - 2 + N) % N].pos, c = SM[(i + 2) % N].pos, sl = (c.y - a.y) / Math.hypot(c.x - a.x, c.z - a.z);
    if (drops.some(([p, q]) => SM[i].dist >= p && SM[i].dist <= q) && sl < 0) continue; // drop-off chutes: karts fly over them
    if (Math.abs(sl) > maxSlope) { maxSlope = Math.abs(sl); at0 = SM[i].segment; }
  }
  check(1 / maxK >= 29.5, `${tag}: min turn radius ${(1 / maxK).toFixed(1)} >= 30`);
  check(maxSlope <= 0.1505, `${tag}: max slope outside drop chutes ${(maxSlope * 100).toFixed(1)}% (${at0}) <= 15%`);
  check(maxBank <= 0.3001 && bankR >= 58, `${tag}: bank ${maxBank.toFixed(2)} rad <= 0.3, only on radius >= 60 (sampled curvature, +-2) (${bankR === Infinity ? '-' : bankR.toFixed(0)})`);
  // stacked floors: footprints overlapping in XZ, > 80 apart along the path, need 12 (+ bank / halfpipe / bridge) clearance
  const bad = [];
  for (let i = 0; i < N; i += 3) for (let j = i + 3; j < N; j += 3) {
    if (Math.min(j - i, N - (j - i)) * ds <= 80 || xz(SM[i].pos, SM[j].pos) > 38.8) continue;
    const lo = SM[i].pos.y < SM[j].pos.y ? SM[i] : SM[j], hi = lo === SM[i] ? SM[j] : SM[i];
    const need = 12 + 18 * (Math.tan(bankAt(g, i)) + Math.tan(bankAt(g, j))) + lift(lo.segment) + (hi.segment === L.BRIDGE.segment ? L.BRIDGE.amp + 0.5 : 0);
    const dy = hi.pos.y - lo.pos.y;
    if (dy < need) bad.push([SM[i].segment, SM[j].segment, dy.toFixed(1)]);
  }
  check(bad.length === 0, `${tag}: stacked road clearance (${bad.length} bad) ${JSON.stringify(bad.slice(0, 3))}`);
  // getClosest: own floor at every 4th sample, 3 lanes, with and without a hint
  let miss = 0; const p = new THREE.Vector3();
  for (let i = 0; i < N; i += 4) for (const lat of [-11, 0, 11]) {
    p.copy(SM[i].pos).addScaledVector(SM[i].right, lat); p.y = SM[i].pos.y + g.surfaceY(i, lat) + 0.3;
    for (const hint of [i, undefined]) { const c = g.getClosest(p, hint); if (Math.abs(c.point.y - SM[i].pos.y) > 1 || Math.abs(c.lateral - lat) > 1.5) miss++; }
  }
  check(miss === 0, `${tag}: getClosest on the right floor everywhere (${miss} bad)`);
  const surf = g.surface;
  const jbad = g.ranges.filter((r) => [r.d0, r.d1 - 0.01].some((d) => Math.abs(surf?.bank?.(d) ?? 0) + Math.abs(surf?.profile?.(d, 15) ?? 0) + Math.abs(surf?.offset?.(d, 0, 0.3) ?? 0) > 1e-6));
  check(jbad.length === 0, `${tag}: bank, profile and offset are 0 at every junction`);
  check(Math.abs(g.startGrid[0].position.y) < 0.01 && g.startGrid.every((k) => Math.abs(k.heading - g.startGrid[0].heading) < 1e-3), `${tag}: start grid flat and straight`);
  // junctions are tangent: the first two points of each segment continue the last two of the one before
  const h = (a, b) => Math.atan2(b[0] - a[0], b[2] - a[2]), dA = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const list = variants[g.variant], kinks = [];
  list.forEach((n, k) => {
    const P = segDef[n].points, Q = segDef[list[(k + list.length - 1) % list.length]].points;
    const e = dA(h(P[0], P[1]), h(Q[Q.length - 1], P[0])) + dA(h(Q[Q.length - 2], Q[Q.length - 1]), h(Q[Q.length - 1], P[0]));
    if (e > 0.08) kinks.push(`${n} ${e.toFixed(3)}`);
  });
  check(kinks.length === 0, `${tag}: every junction joins tangentially ${kinks.join(', ')}`);
}

// chords: segments new on lap 2 or 3 are >= 120 long and start >= 150 after the line
const firstLap = Object.fromEntries(names.map((n) => [n, variants.findIndex((v) => v.includes(n))]));
for (const n of names.filter((x) => firstLap[x] > 0)) {
  const r = geo.routes[firstLap[n]].ranges.find((x) => x.name === n);
  check(r.len >= 120 && r.d0 >= 149.5, `${n}: new on lap ${firstLap[n] + 1}, ${r.len.toFixed(0)} long (>= 120), starts ${r.d0.toFixed(0)} after the line (>= 150)`);
}
// junction points: where a segment starts and where it ends (the start of what follows it on its first variant)
const ends = Object.fromEntries(names.map((n) => {
  const v = variants[firstLap[n]], next = v[(v.indexOf(n) + 1) % v.length], P = segDef[n].points;
  return [n, [new THREE.Vector3(...P[0]), new THREE.Vector3(...segDef[next].points[0])]];
}));
const near = (a, b) => a.distanceTo(b) < 1;
// forks and merges: branches > 40 apart (centre to centre, 3D) from 60 to 150 units past the shared junction
for (let a = 0; a < names.length; a++) for (let b = a + 1; b < names.length; b++) {
  const A = names[a], B = names[b];
  for (const [end, label] of [[0, 'fork'], [1, 'merge']]) {
    if (!near(ends[A][end], ends[B][end])) continue;
    if (variants.some((v) => v.includes(A) && v.includes(B))) continue; // consecutive on one route, not a fork
    const va = view(A), vb = view(B); let minSep = Infinity;
    const da = (d) => (end ? va.r.len - d : d), db = (d) => (end ? vb.r.len - d : d);
    for (let d = 60; d <= Math.min(150, va.r.len - 10); d += 2) for (let e = 60; e <= Math.min(150, vb.r.len - 10); e += 2) minSep = Math.min(minSep, va.at(da(d)).pos.distanceTo(vb.at(db(e)).pos));
    check(minSep > 40, `${label} ${A} / ${B}: ${minSep.toFixed(1)} apart 60..150 past the junction`);
  }
}
// roads of different segments (any laps) never overlap at the same level: 12 apart vertically wherever their decks
// overlap in XZ, except within 70 units of a junction they share
{
  const bad = [];
  const pts = Object.fromEntries(names.map((n) => { const { g, r } = view(n); const out = []; for (let d = 0; d < r.len; d += 3) out.push({ d, len: r.len, pos: at(g, r.d0 + d).pos }); return [n, out]; }));
  for (let a = 0; a < names.length; a++) for (let b = a + 1; b < names.length; b++) {
    const A = names[a], B = names[b], J = [...ends[A]].filter((p) => ends[B].some((q) => near(p, q)));
    for (const p of pts[A]) for (const q of pts[B]) {
      if (xz(p.pos, q.pos) > 36 || Math.abs(p.pos.y - q.pos.y) >= 12) continue;
      if (J.some((j) => (p.pos.distanceTo(j) < 75 && q.pos.distanceTo(j) < 75))) continue;
      bad.push(`${A}@${p.d}/${B}@${q.d} dy ${Math.abs(p.pos.y - q.pos.y).toFixed(1)}`);
    }
  }
  check(bad.length === 0, `roads of different segments clear of each other (${bad.length} bad) ${bad.slice(0, 3).join(', ')}`);
  let close = Infinity;
  for (const n of names.filter((x) => x !== 'tower')) for (const p of pts[n]) close = Math.min(close, xz(p.pos, tw.base) - tw.radius);
  check(close > 20, `the tower body stands ${close.toFixed(0)} clear of every other road`);
}

// three different laps: shared length (beyond start and home), set pieces, shapes
const segLen = (v, n) => geo.routes[v].ranges.find((r) => r.name === n).len;
const own = (v) => geo.routes[v].ranges.filter((r) => !SHARED.has(r.name)).reduce((a, r) => a + r.len, 0);
for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) {
  const both = variants[a].filter((n) => !SHARED.has(n) && variants[b].includes(n));
  const sh = both.reduce((s, n) => s + segLen(a, n), 0), pa = sh / own(a), pb = sh / own(b);
  check(pa <= 0.25 && pb <= 0.25, `laps ${a + 1} and ${b + 1} share ${sh.toFixed(0)} units [${both.join()}]: ${(pa * 100).toFixed(0)}% / ${(pb * 100).toFixed(0)}% <= 25%`);
}
const PIECES = { 'tower spiral': 'tower', 'token waterfall': L.WATERFALL.segment, 'code-block halfpipe': L.HALFPIPE.segment, 'typing bridge': L.BRIDGE.segment };
const sets = variants.map((v) => Object.keys(PIECES).filter((k) => v.includes(PIECES[k])));
sets.forEach((s, v) => check(s.length >= 2, `lap ${v + 1} set pieces: ${s.join(', ')}`));
check(new Set(sets.flat()).size === 4 && new Set(sets.map((s) => s.join())).size === 3, 'all four set pieces used, a different set on every lap');
{
  const body = geo.routes.map((g) => g.samples.filter((s) => !SHARED.has(s.segment)).map((s) => s.pos));
  // overlap is measured on each lap's road that the other lap does not drive (shared segments are counted above)
  const only = (a, b) => geo.routes[a].samples.filter((s) => !SHARED.has(s.segment) && !variants[b].includes(s.segment)).map((s) => s.pos);
  const cen = body.map((P) => P.reduce((c, p) => c.add(p), new THREE.Vector3()).multiplyScalar(1 / P.length));
  const turnSum = geo.routes.map((g) => { let t = 0; for (let i = 0; i < g.N; i++) t += g.samples[i].curvature * g.ds; return t / (2 * Math.PI); });
  for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) {
    const A = only(a, b), B = only(b, a), ov = A.filter((p) => B.some((q) => xz(p, q) < 24)).length / A.length, ov2 = B.filter((p) => A.some((q) => xz(p, q) < 24)).length / B.length;
    check(xz(cen[a], cen[b]) > 100 && Math.max(ov, ov2) < 0.3, `laps ${a + 1} and ${b + 1} look different: centroids ${xz(cen[a], cen[b]).toFixed(0)} apart, ${(Math.max(ov, ov2) * 100).toFixed(0)}% of the road on top of each other`);
  }
  check(Math.abs(turnSum[1]) < 0.05 && Math.abs(Math.abs(turnSum[2]) - 1) < 0.05, `turning: lap 2 figure-8 ${turnSum[1].toFixed(2)} turns, lap 3 loop ${turnSum[2].toFixed(2)}, lap 1 ${turnSum[0].toFixed(2)} (with the spiral)`);
  // the figure-8 crossing: the typing bridge passes over the halfpipe with >= 12 + 7 + pad depth to spare
  const V1 = geo.routes[1]; let cross = null;
  for (const s of V1.samples) if (s.segment === L.BRIDGE.segment) for (const t of V1.samples) if (t.segment === L.HALFPIPE.segment && xz(s.pos, t.pos) < 2) cross = { dy: s.pos.y - t.pos.y, s, t };
  check(cross && cross.dy >= 12 + L.HALFPIPE.height + L.BRIDGE.amp + 0.5, `lap 2 crosses itself: bridge ${cross?.dy.toFixed(1)} above the halfpipe`);
  // getClosest on the right variant there: lap 2 on the bridge / in the halfpipe, lap 3 (no bridge) in the halfpipe
  if (cross) {
    const V2 = geo.routes[2], up = cross.s.pos.clone().setY(cross.s.pos.y + 0.3), dn = cross.t.pos.clone().setY(cross.t.pos.y + 0.3);
    check(V1.samples[V1.getClosest(up).index].segment === 'typing' && V1.samples[V1.getClosest(dn).index].segment === 'codeblock' && V2.samples[V2.getClosest(up).index].segment === 'codeblock',
      'at the crossing lap 2 resolves the bridge and the halfpipe below, lap 3 the halfpipe');
  }
}
// getClosest on the right variant past every fork: a point 30 past the fork on each branch
for (const n of names.filter((x) => !SHARED.has(x))) {
  const others = names.filter((m) => m !== n && near(ends[m][0], ends[n][0]) && !variants.some((v) => v.includes(m) && v.includes(n)));
  if (!others.length) continue;
  const { g, r } = view(n), s = at(g, r.d0 + 30), p = s.pos.clone().addScaledVector(s.right, -6);
  const c = g.getClosest(p), ok = g.samples[c.index].segment === n && Math.abs(c.lateral + 6) < 0.6;
  const elsewhere = others.map((m) => { const o = view(m).g; return o.samples[o.getClosest(p).index].segment; });
  check(ok && !elsewhere.includes(n), `v${g.variant} resolves a point 30 past the fork on ${n} (lateral ${c.lateral.toFixed(2)}); ${others.join('/')} routes resolve ${elsewhere.join('/')}`);
}

// halfpipe: profile >= 0, <= 7 at the wall, eased over >= 50; bridge amplitude/period
let pmin = 0, pmax = 0;
const hv = view('codeblock');
for (let s = 0; s <= hv.r.len; s += 1) for (let lat = -18; lat <= 18; lat += 1) { const v = segDef.codeblock.profile(s, lat); pmin = Math.min(pmin, v); pmax = Math.max(pmax, v); }
check(pmin >= 0 && pmax <= 7.01 && L.HALFPIPE.ease >= 50, `halfpipe profile ${pmin}..${pmax.toFixed(2)}, ease ${L.HALFPIPE.ease}`);
check(L.BRIDGE.amp <= 2.2 && L.BRIDGE.period >= 1.6, `bridge pads amplitude ${L.BRIDGE.amp}, period ${L.BRIDGE.period} s`);
check(L.BANK <= 0.3, `bank ${L.BANK} rad`);
// drop-offs: the waterfall's >= 12, the TL;DR plunge >= 24; a dense token line down the waterfall
for (const [d, min] of [[L.DROPS.find((x) => x.segment === 'waterfall'), 12], [L.DROPS.find((x) => x.segment === 'tldr'), 24]]) {
  const v = view(d.segment), drop = Math.max(...[0, 2, 4, 6, 8].map((k) => v.at(d.d0 + k).pos.y)) - v.at(d.d1 + 6).pos.y;
  check(drop >= min, `${d.segment} drop-off ${drop.toFixed(1)} >= ${min}`);
}
const toks = L.waterfallTokens(geo);
check(toks.length >= 20, `${toks.length} waterfall tokens`);
check(Object.values(segDef).every((s) => s.itemRows?.length), 'item rows on every segment');
check(Object.entries(segDef).filter(([n]) => n !== 'home').every(([, s]) => s.boostPads?.length), 'boost pads on every segment but home');
// hazard lanes: on every lap, inside their segment, clear of lips / landings, the halfpipe and the bridge pads
{
  const bad = L.HAZARD_LANES.filter((l) => {
    const len = view(l.segment).r.len;
    if (l.d0 < 0 || l.d1 > len || l.d1 <= l.d0 || l.segment === L.HALFPIPE.segment) return true;
    if (l.segment === L.BRIDGE.segment && l.d0 < L.BRIDGE.d1 + 5 && l.d1 > L.BRIDGE.d0 - 5) return true;
    return L.DROPS.some((d) => d.segment === l.segment && l.d0 < d.d1 + 75 && l.d1 > d.d0 - 10);
  });
  check(bad.length === 0, `hazard lanes fair (${JSON.stringify(bad)})`);
  variants.forEach((v, k) => check(L.HAZARD_LANES.some((l) => v.includes(l.segment) && !SHARED.has(l.segment) && variants.filter((w) => w.includes(l.segment)).length < 3), `lap ${k + 1} has its own hazard lanes`));
}

// route events: drive fake karts along the schedule and check ready/retired fire once for the right segments
{
  const track = makeTrack(new THREE.Scene(), geo, []);
  const karts = Array.from({ length: 3 }, () => ({ lap: 0, trackU: 0.99, speed: 38, finished: false, route: 0 }));
  const seen = { ready: [], retired: [] };
  const offs = [bus.on('segment-ready', (e) => seen.ready.push(e.segment)), bus.on('segment-retired', (e) => seen.retired.push(e.segment))];
  const evs = createRouteEvents(track, karts, bus, 3);
  for (let lap = 1; lap <= 3; lap++) for (let u = 0; u < 1; u += 0.002) {
    karts.forEach((k, i) => { const uu = u - i * 0.01; k.lap = uu < 0 ? lap - 1 : lap; k.trackU = (uu + 1) % 1; k.route = track.routeForLap(Math.max(1, k.lap)); });
    evs.update();
  }
  offs.forEach((o) => o());
  const later = names.filter((n) => firstLap[n] > 0).sort().join(), gone = names.filter((n) => !variants[2].includes(n)).sort().join();
  check(seen.ready.sort().join() === later, `segment-ready: ${seen.ready.join()}`);
  check(seen.retired.sort().join() === gone, `segment-retired: ${seen.retired.join()}`);
}

// minimap shapes of the three laps
{
  const box = new THREE.Box3(); for (const g of geo.routes) for (const s of g.samples) box.expandByPoint(s.pos);
  const pad = 60, Wd = Math.ceil(box.max.x - box.min.x + 2 * pad), Ht = Math.ceil(box.max.z - box.min.z + 2 * pad);
  const X = (p) => (p.x - box.min.x + pad).toFixed(1), Z = (p) => (box.max.z - p.z + pad).toFixed(1);
  const col = ['#ff6b6b', '#4dabf7', '#51cf66'], title = ['lap 1: the full conversation', 'lap 2: figure-8 summary', 'lap 3: TL;DR'];
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Wd}" height="${Ht}" viewBox="0 0 ${Wd} ${Ht}" font-family="sans-serif"><rect width="100%" height="100%" fill="#14121f"/>`;
  geo.routes.forEach((g, v) => {
    const d = g.samples.filter((_, i) => i % 2 === 0).map((s, i) => `${i ? 'L' : 'M'}${X(s.pos)},${Z(s.pos)}`).join(' ') + 'Z';
    svg += `<path d="${d}" fill="none" stroke="${col[v]}" stroke-width="${12 - v * 4}" stroke-linejoin="round" stroke-opacity="0.85"/>`;
    svg += `<text x="16" y="${28 + v * 24}" fill="${col[v]}" font-size="18">${title[v]} (${g.length.toFixed(0)} units: ${sets[v].join(', ')})</text>`;
  });
  svg += `<circle cx="${X({ x: 0 })}" cy="${Z({ z: 0 })}" r="7" fill="#fff"/><text x="${+X({ x: 0 }) + 10}" y="${+Z({ z: 0 }) + 22}" fill="#fff" font-size="14">start / finish</text></svg>`;
  fs.mkdirSync(new URL('../../dist/', import.meta.url), { recursive: true });
  fs.writeFileSync(new URL('../../dist/context_laps.svg', import.meta.url), svg);
  console.log('wrote dist/context_laps.svg');
}
console.log(fails.length ? `${fails.length} FAILED` : 'ALL PASS');
process.exitCode = fails.length ? 1 : 0;
