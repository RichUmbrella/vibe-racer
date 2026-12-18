// AI driver: pure-pursuit on a racing line, curvature-based speed control, drifting for mini-turbos,
// overtaking, hazard avoidance (ctx.hazards: course + item hazards), item use with reaction delays, rubber-banding and stuck recovery.
import { closestResult } from './world/centerline.js';
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rand = (a, b) => a + Math.random() * (b - a);
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const CURVE_START = 1 / 260; // |curvature| that qualifies as a drift-worthy curve
const CURVE_HOLD = 1 / 320; // |curvature| that keeps a curve going
const BACKWARDS = (100 * Math.PI) / 180;

export function createAI(kart, track, { skill = 0.85 } = {}) {
  // the route variant of the kart's lap (route-graph courses switch it at the line; single-route: always the track)
  let view = track, samples = track.samples, N = samples.length, spacing = track.length / N;
  const half = track.width / 2;
  const at = (i) => samples[((i % N) + N) % N];

  // personality
  const aggression = rand(0.3, 1);
  const lineOffset = rand(-4, 4);
  const noiseAmp = (1 - skill) * 0.3;
  const reaction = 0.25 + (1 - skill) * 0.9;
  const maxLatAcc = 18 + 26 * skill; // corner speed limit: v^2 * |c| above this means lift/brake
  const driftChance = 0.3 + 0.7 * skill;
  const bandScale = clamp(1 - (skill - 0.7) * 1.3, 0.6, 1); // milder rubber-banding at high skill

  let wander = 0, wanderTarget = 0, wanderT = 0;
  let noise = 0, noiseTarget = 0, noiseT = 0;
  let shift = 0; // smoothed overtaking / hazard lateral offset
  let drifting = false, driftT = 0, driftDir = 0, driftCooldown = 0;
  let stuckT = 0, wrongT = 0, recoverT = 0, recoverWrongWay = false, recoverCooldown = 0, revSign = 1, revWrongT = 0, prevErr = 0;
  let heldItem = null, itemT = 0, itemDelay = 0, pressT = -1;
  let ctxKarts = []; const _rel = { a: 0, s: 0 }; // item-use helpers (no allocation)
  const _g = closestResult(), blocked = [];
  let lim = 0;
  const free = (x) => { for (let i = 0; i < blocked.length; i += 2) if (x > blocked[i] && x < blocked[i + 1]) return false; return Math.abs(x) <= lim; };

  // Length (units) of the curve in direction `dir` starting at sample i, scanning up to maxLen.
  function curveRun(i, dir, maxLen) {
    const n = Math.ceil(maxLen / spacing);
    let k = 0;
    while (k < n && at(i + k).curvature * dir > CURVE_HOLD) k += 2;
    return k * spacing;
  }

  function update(dt, ctx) {
    const input = kart.input;
    const tv = track.route ? track.route(kart) : track;
    if (tv !== view) { view = tv; samples = tv.samples; N = samples.length; spacing = tv.length / N; }
    const g = view.getClosest(kart.position, kart.trackIndex >= 0 ? kart.trackIndex : undefined, _g);
    const speed = kart.speed;
    const v = Math.max(0, speed);
    const h = kart.heading;
    const fx = Math.sin(h), fz = Math.cos(h);
    const rx = -Math.cos(h), rz = Math.sin(h);
    const idx = g.index;

    // rubber-banding by progress gap to the player (not during the countdown)
    const player = ctx.player;
    if (!kart.frozen) {
      let target = 1;
      if (player && player !== kart && !kart.finished) {
        const t = clamp((player.progress - kart.progress) / 250, -1, 1);
        target = t > 0 ? 1 + 0.12 * bandScale * t : 1 + 0.08 * bandScale * t;
      }
      kart.speedMul += (target - kart.speedMul) * Math.min(1, dt * 0.8);
    }

    if (kart.frozen) {
      input.throttle = 0; input.steer = 0; input.drift = false; input.useItem = false;
      return;
    }

    // --- recovery: stuck against something or facing the wrong way ---
    const tangentHeading = Math.atan2(g.tangent.x, g.tangent.z);
    const err = wrapAngle(tangentHeading - h); // > 0: need to increase heading (turn left)
    const spun = (kart.spinTime || 0) > 0;
    recoverCooldown -= dt;
    if (recoverT <= 0 && !spun) {
      stuckT = Math.abs(speed) < 2 ? stuckT + dt : 0;
      wrongT = Math.abs(err) > BACKWARDS ? wrongT + dt : 0;
      if (recoverCooldown <= 0 && (stuckT > 1.5 || wrongT > 0.4)) {
        recoverWrongWay = wrongT > 0.4;
        recoverT = recoverWrongWay ? 1.3 : 0.9; stuckT = 0; wrongT = 0; revWrongT = 0; prevErr = err;
        drifting = false;
      }
    }
    if (recoverT > 0) {
      recoverT -= dt;
      // car-like reverse steering (steer +1 raises heading when rolling backwards); learn the sign if wrong
      if (speed < -1.5) {
        revWrongT = Math.abs(err) > Math.abs(prevErr) + 1e-4 ? revWrongT + dt : Math.max(0, revWrongT - dt);
        if (revWrongT > 0.3) { revSign = -revSign; revWrongT = 0; }
      }
      prevErr = err;
      input.throttle = -1;
      input.steer = Math.abs(err) > 0.05 ? Math.sign(err) * revSign : 0;
      input.drift = false; input.useItem = false;
      if (recoverT <= 0 || (recoverWrongWay && Math.abs(err) < 0.5 && Math.abs(g.lateral) < half)) { recoverT = 0; recoverCooldown = 1.5; }
      return;
    }

    // --- look ahead: racing line, braking, drift opportunities ---
    const lookahead = 8 + v * 0.55;
    const ahead = Math.round(lookahead / spacing);
    const brakeDist = v * 1.3 + 15;
    const scanLen = Math.max(lookahead + 25, brakeDist);
    let cSum = 0, cCount = 0, excess = 0, straight = true;
    for (let k = 0, n = Math.ceil(scanLen / spacing); k < n; k += 2) {
      const c = at(idx + k).curvature;
      const d = k * spacing;
      if (d >= lookahead * 0.3 && d <= lookahead + 25) { cSum += c; cCount++; }
      if (d <= brakeDist) excess = Math.max(excess, (v * v * Math.abs(c)) / (maxLatAcc * (1 + d / 80)));
      if (d <= 70 && Math.abs(c) > 1 / 150) straight = false;
    }
    const avgC = cCount ? cSum / cCount : 0;
    const curveAmt = clamp(Math.abs(avgC) * 45, 0, 1);

    wanderT -= dt;
    if (wanderT <= 0) { wanderT = rand(3, 6); wanderTarget = rand(-2, 2); }
    wander += (wanderTarget - wander) * Math.min(1, dt * 0.5);
    const baseLat = (lineOffset + wander) * (1 - curveAmt) + Math.sign(avgC) * curveAmt * (5 + 3 * skill);

    // overtaking: closest kart just ahead on nearly the same line
    let shiftTarget = 0;
    let block = null, blockAhead = Infinity;
    for (const o of ctx.karts) {
      if (o === kart) continue;
      const dx = o.position.x - kart.position.x, dz = o.position.z - kart.position.z;
      const a = dx * fx + dz * fz;
      const side = dx * rx + dz * rz;
      if (a > 0 && a < 10 + aggression * 4 && Math.abs(side) < 2.6 && a < blockAhead) { block = { o, side }; blockAhead = a; }
    }
    if (block && block.o.speed < speed + 3) {
      let dir = block.side > 0 ? -1 : 1;
      const gap = 3.4 + aggression * 1.4;
      let passLat = block.o.lateral + dir * gap;
      if (Math.abs(passLat) > half - 2) passLat = block.o.lateral - dir * gap;
      shiftTarget = passLat - baseLat;
    }

    // hazards within the look-ahead: pick the one lateral line nearest the plan that clears all of them,
    // so neighbouring hazards can't make the kart swing between per-hazard dodges
    const hazards = ctx.hazards ?? ctx.items?.hazards ?? [];
    blocked.length = 0;
    for (const hz of hazards) {
      if (Math.abs(hz.position.y - kart.position.y) > 4) continue; // another floor
      if (hz.segment != null && view.segments && !view.segments.has(hz.segment)) continue; // on a route this lap skips
      const dx = hz.position.x - kart.position.x, dz = hz.position.z - kart.position.z;
      const a = dx * fx + dz * fz;
      if (a <= 0 || a > lookahead + 12) continue;
      const hLat = g.lateral + dx * g.right.x + dz * g.right.z;
      const clear = (hz.radius || 1) + 2.2;
      blocked.push(hLat - clear, hLat + clear);
    }
    if (blocked.length) {
      const planned = baseLat + shiftTarget;
      lim = half - 1.5;
      let best = free(planned) ? planned : null;
      if (best === null) {
        for (let i = 0; i < blocked.length; i++) {
          const cand = blocked[i] + (i % 2 ? 0.6 : -0.6);
          if (free(cand) && (best === null || Math.abs(cand - planned) < Math.abs(best - planned))) best = cand;
        }
      }
      if (best !== null) shiftTarget = best - baseLat;
    }
    shift += (shiftTarget - shift) * Math.min(1, dt * (1.5 + 2.5 * skill));
    const lat = clamp(baseLat + shift, -(half - 2.5), half - 2.5);

    // pure pursuit toward the target point
    const s = at(idx + ahead);
    const tx = s.pos.x + s.right.x * lat - kart.position.x;
    const tz = s.pos.z + s.right.z * lat - kart.position.z;
    const alpha = Math.atan2(tx * rx + tz * rz, tx * fx + tz * fz); // + = target on the right

    noiseT -= dt;
    if (noiseT <= 0) { noiseT = rand(0.3, 0.9); noiseTarget = rand(-1, 1) * noiseAmp; }
    noise += (noiseTarget - noise) * Math.min(1, dt * 3);
    let steer = clamp(alpha * 2.4 + noise, -1, 1);

    // throttle: full unless the upcoming corner is too fast for this skill
    let throttle = 1;
    if (!drifting && (kart.boostTime || 0) <= 0) {
      if (excess > 1.35) throttle = -0.6;
      else if (excess > 1) throttle = 0.35;
    }

    // drifting: long curves only, release when the curve ends to cash the mini-turbo
    driftCooldown -= dt;
    const onRoad = Math.abs(g.lateral) < half - 2;
    if (!drifting) {
      const c0 = at(idx + Math.round(10 / spacing)).curvature;
      const dir = Math.abs(c0) > CURVE_START ? Math.sign(c0) : 0;
      if (dir && v > 20 && onRoad && driftCooldown <= 0 && !spun) {
        const runTime = curveRun(idx + Math.round(10 / spacing), dir, v * 3) / v;
        if (runTime > 1.2) {
          if (Math.random() < driftChance) { drifting = true; driftT = 0; driftDir = dir; }
          else driftCooldown = runTime; // skip this curve
        }
      }
    }
    if (drifting) {
      driftT += dt;
      if (driftT < 0.3) steer = driftDir * Math.max(0.5, steer * driftDir); // commit the hop to the curve side
      const remaining = curveRun(idx, driftDir, v * 1.5 + 5) / Math.max(v, 1);
      const level = kart.driftLevel || 0;
      const failed = driftT > 0.6 && kart.isDrifting === false;
      if (driftT > 0.5 && (remaining < 0.35 || (level >= 3 && driftT > 3) || driftT > 4 || !onRoad || v < 12 || failed || spun)) {
        drifting = false; driftCooldown = 0.8;
      }
    }

    // items
    if (kart.item !== heldItem) { heldItem = kart.item; itemT = 0; itemDelay = reaction + rand(0, 0.6); }
    itemT += dt;
    pressT -= dt;
    if (heldItem && !kart.itemRolling && itemT > itemDelay && pressT < -0.3 && !spun && wantItem(heldItem, ctx, g, straight, fx, fz, rx, rz)) {
      pressT = 0.12;
    }

    input.throttle = throttle;
    input.steer = steer;
    input.drift = drifting;
    input.useItem = pressT > 0;
  }

  function relTo(o, fx, fz, rx, rz) { const dx = o.position.x - kart.position.x, dz = o.position.z - kart.position.z; _rel.a = dx * fx + dz * fz; _rel.s = dx * rx + dz * rz; return _rel; }
  function aheadInCone(fx, fz, rx, rz, side) {
    for (const o of ctxKarts) { if (o === kart) continue; const r = relTo(o, fx, fz, rx, rz); if (r.a > 6 && r.a < 55 && Math.abs(r.s) < side) return true; }
    return false;
  }
  function behindClose(fx, fz, rx, rz) {
    for (const o of ctxKarts) { if (o === kart) continue; const r = relTo(o, fx, fz, rx, rz); if (r.a < -2 && r.a > -18 && Math.abs(r.s) < 4) return true; }
    return false;
  }
  function wantItem(item, ctx, g, straight, fx, fz, rx, rz) {
    ctxKarts = ctx.karts;
    switch (item) {
      case 'shield':
      case 'storm':
      case 'blocker':
      case 'sudo':
      case 'cachehit':
        return true;
      case 'forkbomb':
        return aheadInCone(fx, fz, rx, rz, 6) || itemT > 8;
      case 'hallucination':
      case 'firewall':
        return behindClose(fx, fz, rx, rz) || itemT > 10;
      case 'injection': {
        const t = ctx.karts.find((o) => o !== kart && o.place === (kart.place > 1 ? kart.place - 1 : 2));
        return (t && t.position.distanceToSquared(kart.position) < 60 * 60) || itemT > 8;
      }
      case 'autocomplete':
        return (straight && !drifting) || itemT > 3;
      case 'gc':
        for (const h of ctx.items?.hazards || []) {
          const dx = h.position.x - kart.position.x, dz = h.position.z - kart.position.z, a = dx * fx + dz * fz;
          if (a > -4 && a < 30 && Math.abs(dx * rx + dz * rz) < 8) return true;
        }
        return itemT > 6;
      case 'turbo':
        return Math.abs(g.lateral) > half || (straight && !drifting) || itemT > 10;
      case 'bolt':
        return aheadInCone(fx, fz, rx, rz, 2.5) || itemT > 10;
      case 'seeker': {
        if (kart.place === 1) return itemT > 6;
        const target = ctx.karts.find((o) => o.place === kart.place - 1);
        return (target && target.progress - kart.progress < 120) || itemT > 12;
      }
      case 'slick':
        return behindClose(fx, fz, rx, rz) || itemT > 14;
      default:
        return itemT > 2;
    }
  }

  return { update };
}
