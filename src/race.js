// Race logic: track position, checkpoints + lap counting, progress, places, finish, best laps, standings.
import { closestResult } from './world/centerline.js';
import { createRouteEvents, indexAt } from './world/routes.js';
const _g = closestResult(); // reused each frame in update()
const CHECKPOINTS = [0.25, 0.5, 0.75];
const CP_WINDOW = 0.2; // a checkpoint counts while u is inside [cp, cp + window)
const TIE_EPS = 0.05; // progress difference (units) treated as a tie -> keep previous order

export function createRace({ track, karts, totalLaps, bus }) {
  const L = track.length; // reference length: progress = (lap - 1 + u of the kart's own route) * L, comparable across routes
  let raceTime = 0;
  let started = false;
  const state = new Map();
  const view = (k) => (track.route ? track.route(k) : track);

  for (const k of karts) {
    k.route = track.routeForLap ? track.routeForLap(1) : 0;
    const g = view(k).getClosest(k.position);
    k.trackIndex = g.index; k.trackU = g.u; k.lateral = g.lateral;
    k.lap = 0; k.checkpoint = CHECKPOINTS.length; // grid karts may cross the line straight away
    k.finished = false; k.finishTime = 0;
    k.progress = (k.lap - 1 + g.u) * L;
    state.set(k, { prevU: g.u, maxLap: 0, lapStart: 0, bestLap: null });
  }
  karts.forEach((k, i) => { k.place = i + 1; });
  assignPlaces(false);
  const routeEvents = track.graph ? createRouteEvents(track, karts, bus, totalLaps) : null;

  // After a line crossing: move the kart onto the variant of its (new) lap, remapping its index by distance from the line.
  function switchRoute(k, g) {
    const v = track.routeForLap(Math.min(totalLaps, Math.max(1, k.lap)));
    if (v === k.route) return g;
    const from = view(k), d = g.u < 0.5 ? g.u * from.length : (g.u - 1) * from.length;
    k.route = v;
    const to = view(k);
    g = to.getClosest(k.position, indexAt(to, d), _g);
    k.trackIndex = g.index; k.trackU = g.u; k.lateral = g.lateral; k._safeIndex = g.index;
    bus.emit('route-change', { kart: k, variant: v });
    return g;
  }

  const offGo = bus.on('go', () => {
    started = true; raceTime = 0;
    for (const s of state.values()) s.lapStart = 0;
  });

  function compare(a, b) {
    if (a.finished && b.finished) return a.finishTime - b.finishTime || a.place - b.place;
    if (a.finished) return -1;
    if (b.finished) return 1;
    const d = b.progress - a.progress;
    return Math.abs(d) > TIE_EPS ? d : a.place - b.place;
  }

  function assignPlaces(emit) {
    const order = [...karts].sort(compare);
    const changes = [];
    order.forEach((k, i) => {
      const place = i + 1;
      if (k.place !== place) { changes.push({ kart: k, place, prev: k.place }); k.place = place; }
    });
    if (emit) for (const c of changes) bus.emit('place-change', c);
  }

  function onLapForward(k, s) {
    if (k.lap <= s.maxLap) return; // re-crossing after reversing over the line: nothing new
    s.maxLap = k.lap;
    if (k.lap >= 2) {
      const t = raceTime - s.lapStart;
      s.lapStart = raceTime;
      if (s.bestLap === null || t < s.bestLap) s.bestLap = t;
    }
    if (k.lap > totalLaps) {
      k.finished = true;
      k.finishTime = raceTime;
      k.progress = totalLaps * L;
      const place = karts.filter((o) => o.finished).length;
      bus.emit('finish', { kart: k, place, time: raceTime });
    } else if (k.lap >= 2) {
      bus.emit('lap', { kart: k, lap: k.lap });
      if (k.lap === totalLaps) bus.emit('final-lap', { kart: k });
    }
  }

  function update(dt) {
    if (started) raceTime += dt;
    for (const k of karts) {
      let g = view(k).getClosest(k.position, k.trackIndex >= 0 ? k.trackIndex : undefined, _g);
      k.trackIndex = g.index; k.trackU = g.u; k.lateral = g.lateral;
      const s = state.get(k);
      let u = g.u;
      if (!k.finished) {
        if (k.checkpoint < CHECKPOINTS.length) {
          const c = CHECKPOINTS[k.checkpoint];
          if (u >= c && u < c + CP_WINDOW) k.checkpoint++;
        }
        if (s.prevU > 0.9 && u < 0.1) {
          // forward line crossing: only counts with every checkpoint passed this lap
          if (k.checkpoint >= CHECKPOINTS.length) {
            k.lap++; k.checkpoint = 0; onLapForward(k, s);
            if (routeEvents) u = switchRoute(k, g).u;
          }
        } else if (s.prevU < 0.1 && u > 0.9 && k.lap > 0) {
          // reversed over the line: back into the previous lap (already fully checkpointed)
          k.lap--; k.checkpoint = CHECKPOINTS.length;
          if (routeEvents) u = switchRoute(k, g).u;
        }
        if (!k.finished) k.progress = (k.lap - 1 + u) * L;
      }
      s.prevU = u;
    }
    routeEvents?.update();
    assignPlaces(true);
  }

  function standings() {
    const total = totalLaps * L;
    const lastFinish = Math.max(0, ...karts.filter((k) => k.finished).map((k) => k.finishTime));
    return [...karts].sort((a, b) => a.place - b.place).map((k) => {
      let finishTime = k.finished ? k.finishTime : null;
      if (!k.finished && raceTime > 0 && k.progress > 0) {
        const est = raceTime + (total - k.progress) / (k.progress / raceTime);
        finishTime = Math.max(est, lastFinish + 0.1 * k.place);
      }
      return { kart: k, name: k.name, place: k.place, finished: k.finished, finishTime, bestLap: state.get(k).bestLap };
    });
  }

  return {
    update,
    standings,
    get raceTime() { return raceTime; },
    dispose() { offGo(); },
  };
}
