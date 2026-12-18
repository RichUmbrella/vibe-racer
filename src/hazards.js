// Course hazards: `track.hazards` (optional live array) acting on karts, plus one combined avoidance list for the AI.
// hazard = { position: Vector3, radius, height = 3, active = true, type: 'spin' | 'push' | 'block' | 'slick' | 'ramp' | 'pit' | 'warn',
//            dir?: Vector3, strength?, backIndex?, safeLat?, segment? }
//   segment (route-graph courses): only karts whose current route variant drives that segment are affected
//   spin:  kart.spinOut(1.1); a shielded kart loses the shield instead (shield-block)
//   push:  sideways shove along `dir` (horizontal) like a steam jet: `strength` (default 18) units/s fading out over
//          0.4 s, so about strength * 0.2 units (moved directly: grip would scrub a velocity kick within ~0.1 s)
//   block: solid circle; the kart is pushed out and loses speed, like debris or cables
//   slick: low grip while inside (coolant); ramp: launches a grounded kart upward at `strength` units/s (not avoided by
//   the AI); pit: respawn at `backIndex` in lane `safeLat`; warn: no effect, only tells the AI to steer clear
// A kart is inside when its centre is within radius + kart.radius horizontally and between position.y - 1 and
// position.y + height. Emits `hazard-hit {kart, hazard}` at most once per kart per hazard per cooldown.
const COOLDOWN = { spin: 1.5, push: 0.8, block: 0.6, ramp: 0.8, pit: 1 };
const SHOVE_TIME = 0.4;

export function createHazardSystem({ track, karts, bus, items }) {
  const all = []; // reused: active course hazards + items.hazards (AI avoidance)
  const last = new Map(); // kart -> Map(hazard -> time of last hit)
  const shoves = new Map(); // kart -> { x, z (units/s), t (s left) }
  let time = 0;

  function ready(k, hz) {
    let m = last.get(k);
    if (!m) { m = new Map(); last.set(k, m); }
    const t = m.get(hz);
    if (t != null && time - t < (COOLDOWN[hz.type] ?? 1)) return false;
    m.set(hz, time);
    return true;
  }

  function act(k, hz, dx, dz, d, reach) {
    if (k.sudoTime > 0 && hz.type !== 'ramp') return; // sudo item: course hazards can't touch you
    if (hz.type === 'block') {
      // solid: push out to the rim every frame, kill the inward velocity
      const nx = d > 1e-4 ? dx / d : 1, nz = d > 1e-4 ? dz / d : 0;
      k.position.x += nx * (reach - d); k.position.z += nz * (reach - d);
      const vn = k.velocity.x * nx + k.velocity.z * nz;
      if (vn < 0) { k.velocity.x -= vn * nx; k.velocity.z -= vn * nz; }
      if (ready(k, hz)) {
        k.velocity.x *= 0.6; k.velocity.z *= 0.6;
        k.speed = k.velocity.x * Math.sin(k.heading) + k.velocity.z * Math.cos(k.heading);
        bus.emit('hazard-hit', { kart: k, hazard: hz });
      }
      return;
    }
    if (hz.type === 'warn') return;
    if (hz.type === 'slick') { k.slickTime = 0.5; return; }
    if (hz.type === 'ramp') { if (!k.airborne && k.speed > 6 && ready(k, hz)) k.launch(hz.strength ?? 10); return; }
    if (hz.type === 'pit') {
      if (k.invulnTime > 0 || !ready(k, hz)) return;
      if (hz.backIndex != null) k._safeIndex = hz.backIndex;
      if (hz.safeLat != null) k.lateral = hz.safeLat;
      k.respawn(track);
      bus.emit('hazard-hit', { kart: k, hazard: hz });
      return;
    }
    if (k.invulnTime > 0 || k.spinTime > 0 || !ready(k, hz)) return;
    if (hz.type === 'spin') {
      // same as items.js consumeShield: drop the flag (items.js pops the bubble next update) and announce the block
      if (k.shielded) { k.shielded = false; bus.emit('shield-block', { kart: k }); }
      else k.spinOut(1.1);
    } else if (hz.type === 'push' && hz.dir) {
      const s = hz.strength ?? 18, l = Math.hypot(hz.dir.x, hz.dir.z) || 1;
      shoves.set(k, { x: (hz.dir.x / l) * s, z: (hz.dir.z / l) * s, t: SHOVE_TIME });
    }
    bus.emit('hazard-hit', { kart: k, hazard: hz });
  }

  return {
    all,
    update(dt) {
      time += dt;
      all.length = 0;
      for (const [k, sh] of shoves) {
        const f = Math.min(dt, sh.t) * (sh.t / SHOVE_TIME); // linear fade; walls clamp it on the kart's next update
        k.position.x += sh.x * f; k.position.z += sh.z * f;
        sh.t -= dt;
        if (sh.t <= 0) shoves.delete(k);
      }
      for (const hz of track.hazards ?? []) {
        if (hz.active === false) continue;
        if (hz.type !== 'ramp') all.push(hz); // ramps are fair game for the AI
        for (const k of karts) {
          if (k.frozen) continue;
          if (hz.segment != null && track.routes && !track.route(k).segments.has(hz.segment)) continue;
          const dy = k.position.y - hz.position.y;
          if (dy < -1 || dy > (hz.height ?? 3)) continue;
          const dx = k.position.x - hz.position.x, dz = k.position.z - hz.position.z, d = Math.hypot(dx, dz);
          const reach = hz.radius + k.radius;
          if (d < reach) act(k, hz, dx, dz, d, reach);
        }
      }
      for (const h of items?.hazards ?? []) all.push(h);
    },
  };
}
