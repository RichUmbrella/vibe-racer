// Kart physics + procedural low-poly kart and driver models.
import * as THREE from 'three';
import { racer } from './assets.js';
import { bus } from './bus.js';
import { TOKEN_SPEED_BONUS } from './data.js';
import { closestResult } from './world/centerline.js';

// ---- Tuning -------------------------------------------------------------
const BASE_TOP = 38;            // units/s at speedMul 1, speed stat 3
const BASE_ACCEL = 30;          // units/s^2 from standstill (falls off quadratically near top speed)
const BRAKE = 45;
const REVERSE_TOP = 12;
const COAST = 7;
const BOOST_TOP = 0.35;         // +35% top speed while boosting (scaled by strength)
const BOOST_ACCEL = 2.5;        // extra accel multiplier while boosting
const OFFROAD_CAP = 0.45;
const ROAD_GRIP = 10, OFFROAD_GRIP = 7, DRIFT_GRIP = 5.5, AIR_GRIP = 1.5, SPIN_GRIP = 2;
const MIN_DRIFT_SPEED = 12;
const DRIFT_LEVELS = [0.75, 1.5, 2.4];
const TURBO_TIME = [0, 0.6, 1.1, 1.6];
const TURBO_POWER = [0, 0.8, 0.9, 1.0];
const HOP_VEL = 2.4, HOP_GRAVITY = 32;  // ~0.09 m, ~0.15 s: a quick tap off the ground
const SLOPE_GRAVITY = 6.5;
const BANK_GRAVITY = 12;        // sideways pull down a banked/halfpipe surface (grip holds most of it: ~1 unit/s slip at 45°)
const SURF_VY = 12;             // cap on the upward speed a surface shape (bank/halfpipe/moving pad) adds: a fast kart over a
                                // steep pad edge gets a few-unit hop, not a 40-unit flight
const GRAVITY = 30;             // real jumps: ballistic arc once the road drops away faster than this pulls the kart down
const STICK = 30;               // extra downforce for the takeoff test only: bumps and polyline kinks don't float the kart
const JUMP_GAP = 0.3;           // height above the road that turns a float into a real jump (jump/land events, air grip)
const RESPAWN_BELOW = 6, RESPAWN_SIDE = 25, MAX_AIR_TIME = 4, RESPAWN_INVULN = 1.5;
const WALL_MARGIN = 0.8;        // half kart width: kart centre stays this far inside the wall
const ROCKET_WINDOW = 0.4;
const STEP = 1 / 120;
const TAU = Math.PI * 2;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const _closest = closestResult(); // reused by _follow (results are used immediately)
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Blender parts keep their exported rest positions. Animation uses local wrapper pivots.
export function buildModel(character) {
  const root = racer(character.id);
  const part = name => root.getObjectByName(name);
  const shell = part('Shell'), driver = part('Driver'), head = part('Head');
  const headMount = new THREE.Group();
  headMount.position.copy(head.position);
  driver.add(headMount);
  headMount.add(head);
  head.position.set(0,0,0);
  const column = part('SteeringWheel');
  const steeringWheel = new THREE.Group();
  column.rotation.x = 0.68;
  const grip = new THREE.Group();
  grip.rotation.x = -0.68;
  grip.add(...column.children.slice());
  steeringWheel.add(grip);
  column.add(steeringWheel);
  const wheels = ['FL','FR','RL','RR'].map(id => ({
    pivot: part('Steer_' + id), spin: part('Spin_' + id), front: id[0] === 'F'
  }));
  return { root, shell, driver, head, headMount, steeringWheel, wheels,
    wing: part('Airbrake'), prop: part('Propeller'), eyes: part('Eyes'), cursor: part('Cursor'), tail: part('Tail') };
}

const SEAT_Y = 0.66;
export function buildMascot(character) {
  const head = racer(character.id).getObjectByName('Head');
  head.position.set(0,0,0);
  return new THREE.Group().add(head);
}

// ---- Kart -------------------------------------------------------------------
export class Kart {
  constructor({ character, isPlayer = false, speedMul = 1 }) {
    this.character = character;
    this.isPlayer = isPlayer;
    this.name = character.name;
    const st = character.stats || { speed: 3, accel: 3, handling: 3, weight: 3 };
    this.diffMul = speedMul;
    this.maxSpeed = BASE_TOP * speedMul * (1 + (st.speed - 3) * 0.04); // stats 1..5 -> -8%..+8%
    this.accel = BASE_ACCEL * (1 + (st.accel - 3) * 0.12);
    this.handling = 1 + (st.handling - 3) * 0.09;
    this.weight = 0.6 + st.weight * 0.2;
    this.radius = 1.3;
    this.speedMul = 1;
    this._phase = Math.random() * TAU; // desyncs idle animations between karts
    this._celebT = 0;

    this.mesh = new THREE.Group();
    this.mesh.name = `kart-${character.id || character.name}`;
    this.position = this.mesh.position;
    { // model building draws three.js uuids from Math.random: give it its own stream so model edits don't shift race RNG
      const real = Math.random; let q = 1; Math.random = () => (q = (q * 48271) % 2147483647) / 2147483647;
      try { this.model = buildModel(character); } finally { Math.random = real; }
    }
    this.mesh.add(this.model.root);

    this.velocity = new THREE.Vector3();
    this.input = { throttle: 0, steer: 0, drift: false, useItem: false };
    this.shielded = false;
    this.item = null;
    this.itemRolling = false;

    this._unsub = [
      bus.on('countdown', (e) => { if (e && e.n === 3) { this._rocketArmed = true; this._pressStart = -1; } }),
      bus.on('go', () => this._onGo()),
    ];
    this.reset(new THREE.Vector3(), 0);
  }

  reset(position, heading) {
    this.position.copy(position);
    this.heading = heading;
    this.mesh.rotation.set(0, heading, 0);
    this.velocity.set(0, 0, 0);
    this.speed = 0;
    this.steer = 0;
    this.yawRate = 0;
    this.frozen = false;
    this.isDrifting = false; this.driftDir = 1; this.driftLevel = 0; this.driftTime = 0;
    this.boostTime = 0; this.boostStrength = 0;
    this.spinTime = 0; this._spinDur = 1; this.slickTime = 0;
    this.stallTime = 0;
    this.airborne = false; this._hopY = 0; this._hopV = 0; this._hopWindow = 0; this._landT = 10; this._landAmp = 0.06; this._hopping = false;
    this.vy = 0; this._grade = 0; this._grounded = true; this._flying = false; this._airT = 0; this._safeIndex = -1;
    this.route = 0; // route variant index (race.js keeps it on the kart's lap; track.route(kart) reads it)
    this._slopeLat = 0; this._sGrade = 0; this._gVy = 0; this._gLat = 0; this._roll = 0; this._rollT = 0; // banked / moving road surface
    this.invulnTime = 0; this.mesh.visible = true; this._visSlope = 0;
    this.scrambleTime = 0; this.sudoTime = 0; this.autoTime = 0; // item effects: Prompt Injection, sudo, Autocomplete
    this.onRoad = true;
    this.shielded = false; this.item = null; this.itemRolling = false;
    this.tokens = 0;
    this.lap = 0; this.progress = 0; this.place = 1; this.finished = false; this.finishTime = 0;
    this.trackIndex = -1; this.trackU = 0; this.lateral = 0; this.checkpoint = 0;
    this.slope = 0;
    this._driftHeld = false; this._padCd = 0; this._wallCd = 0;
    this._time = 0; this._pressStart = -1; this._rocketArmed = false;
    this._wheelSpin = 0; this._driftYaw = 0; this._lean = 0; this._pitch = 0; this._accelF = 0; this._headYaw = 0;
    this._blink = 1 + Math.random() * 3;
  }

  boost(duration, strength = 1, source = 'item') {
    if (this.spinTime > 0) return;
    this.boostStrength = this.boostTime > 0 ? Math.max(this.boostStrength, strength) : strength;
    this.boostTime = Math.max(this.boostTime, duration);
    // instant kick for juice, capped at the boosted top speed
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const vF = this.velocity.x * fx + this.velocity.z * fz;
    const cap = this.maxSpeed * this.speedMul * (1 + BOOST_TOP * this.boostStrength);
    const kick = clamp(cap - vF, 0, 4 * strength);
    this.velocity.x += fx * kick; this.velocity.z += fz * kick;
    bus.emit('boost', { kart: this, source });
  }

  spinOut(duration = 1.4) {
    if (this.spinTime > 0 || this.invulnTime > 0 || this.sudoTime > 0) return;
    this.spinTime = duration;
    this._spinDur = duration;
    this._endDrift(false);
    this.boostTime = 0;
    bus.emit('spin', { kart: this });
    const lost = Math.min(3, this.tokens);
    if (lost) { this.tokens -= lost; bus.emit('tokens-lost', { kart: this, count: lost }); }
  }

  // Recovery: back onto the last road sample the kart drove on (or the nearest one), facing along the track,
  // stopped, with a short invulnerable blink.
  // Ramp kick (course hazards): leave the road with this upward speed; the normal air and landing code takes over.
  launch(vy) {
    if (this._flying || this.frozen) return;
    this._grounded = false; this._airT = 0; this.vy = Math.max(this.vy, vy); this.position.y += 0.05;
  }

  respawn(track) {
    track = track.route?.(this) ?? track;
    const S = track.samples;
    const i = this._safeIndex >= 0 && this._safeIndex < S.length ? this._safeIndex : track.getClosest(this.position).index;
    const s = S[i];
    this.position.copy(s.pos).addScaledVector(s.right, clamp(this.lateral || 0, -6, 6));
    this.heading = Math.atan2(s.tangent.x, s.tangent.z);
    this.velocity.set(0, 0, 0); this.speed = 0; this.vy = 0;
    this._endDrift(false);
    this.spinTime = 0; this.boostTime = 0;
    this._hopping = false; this._hopY = 0; this._hopV = 0;
    this._grounded = true; this._flying = false; this.airborne = false; this._airT = 0; this._grade = 0;
    this.trackIndex = i;
    if (track.surfaced) { this.position.y = track.getClosest(this.position, i, _closest).ground; this._slopeLat = this._sGrade = this._gVy = this._gLat = 0; }
    this.invulnTime = RESPAWN_INVULN;
    bus.emit('respawn', { kart: this });
  }

  dispose() {
    for (const off of this._unsub) off();
    this._unsub = [];
    this.mesh.removeFromParent();
  }

  _onGo() {
    if (!this._rocketArmed) return;
    this._rocketArmed = false;
    if (this._pressStart < 0) return;
    const held = this._time - this._pressStart;
    if (held <= ROCKET_WINDOW + 1 / 30) this.boost(1.1, 1, 'rocket-start');
    else if (this.isPlayer) this.stallTime = 0.7; // shortcut: AI can't time the press, so only players stall
  }

  _endDrift(reward) {
    if (!this.isDrifting) return;
    const level = this.driftLevel;
    this.isDrifting = false;
    this.driftLevel = 0;
    this.driftTime = 0;
    bus.emit('drift-end', { kart: this });
    if (reward && level > 0) {
      bus.emit('mini-turbo', { kart: this, level });
      this.boost(TURBO_TIME[level], TURBO_POWER[level], 'mini-turbo');
    }
  }

  update(dt, track) {
    track = track?.route?.(this) ?? track; // the route variant of this kart's lap
    this._time += dt;
    const inp = this.input;
    if (this.frozen) {
      if (inp.throttle > 0.3) { if (this._pressStart < 0) this._pressStart = this._time; } else this._pressStart = -1;
      this.velocity.set(0, 0, 0);
      this.speed = 0;
      this._follow(track, dt);
      this._animate(dt);
      return;
    }

    this.boostTime = Math.max(0, this.boostTime - dt);
    this.spinTime = Math.max(0, this.spinTime - dt);
    this.slickTime = Math.max(0, this.slickTime - dt);
    this.stallTime = Math.max(0, this.stallTime - dt);
    this.invulnTime = Math.max(0, this.invulnTime - dt);
    this.scrambleTime = Math.max(0, this.scrambleTime - dt);
    this.sudoTime = Math.max(0, this.sudoTime - dt);
    this.autoTime = Math.max(0, this.autoTime - dt);
    this._padCd -= dt; this._wallCd -= dt; this._hopWindow -= dt; this._landT += dt;
    const spun = this.spinTime > 0;

    // hop + drift state machine
    const driftPressed = !!inp.drift && !spun;
    if (driftPressed && !this._driftHeld && !this.airborne) {
      this.airborne = true; this._hopping = true; this._hopV = HOP_VEL; this._hopY = 0; this._hopWindow = 0.6;
      bus.emit('hop', { kart: this });
    }
    this._driftHeld = driftPressed;
    let steerIn = clamp(inp.steer || 0, -1, 1);
    if (this.scrambleTime > 0) steerIn = clamp(steerIn * 0.5 + 0.8 * Math.sin(this._time * 6.3 + this._phase), -1, 1); // Prompt Injection
    if (this.isDrifting) {
      if (!driftPressed || this.speed < MIN_DRIFT_SPEED * 0.65) this._endDrift(!driftPressed);
      else {
        this.driftTime += dt * (1 + 0.35 * Math.max(0, steerIn * this.driftDir));
        this.driftLevel = this.driftTime >= DRIFT_LEVELS[2] ? 3 : this.driftTime >= DRIFT_LEVELS[1] ? 2 : this.driftTime >= DRIFT_LEVELS[0] ? 1 : 0;
      }
    } else if (driftPressed && this._hopWindow > 0 && Math.abs(steerIn) > 0.3 && this.speed > MIN_DRIFT_SPEED) {
      this.isDrifting = true; this.driftDir = steerIn > 0 ? 1 : -1; this.driftTime = 0; this.driftLevel = 0;
      bus.emit('drift-start', { kart: this });
    }

    const prevSpeed = this.speed;
    const n = Math.max(1, Math.ceil(dt / STEP));
    const h = dt / n;
    for (let i = 0; i < n; i++) this._step(h, steerIn, spun);

    this._follow(track, dt);
    this._accelF = lerp(this._accelF, (this.speed - prevSpeed) / Math.max(dt, 1e-4), 1 - Math.exp(-8 * dt));
    this._animate(dt);
  }

  _step(h, steerIn, spun) {
    const v = this.velocity;
    this.steer += ((spun ? 0 : steerIn) - this.steer) * (1 - Math.exp(-14 * h));

    // hop vertical motion (visual offset)
    if (this._hopping) {
      this._hopV -= HOP_GRAVITY * h;
      this._hopY += this._hopV * h;
      if (this._hopY <= 0) {
        this._hopY = 0; this._hopping = false;
        if (!this._flying) { this._landT = 0; this._landAmp = 0.06; bus.emit('land', { kart: this, strength: 0 }); }
      }
      this.airborne = this._hopping || this._flying;
    }

    // steering (yaw > 0 = turning right = heading decreases)
    let fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    let vF = v.x * fx + v.z * fz;
    const sp = Math.abs(vF);
    let yaw = 0;
    if (!spun) {
      if (this.isDrifting) {
        const into = this.steer * this.driftDir; // +1 tightens, -1 widens
        yaw = this.driftDir * this.handling * (1.3 + 0.7 * into); // steer in = tight arc, out = wide, never straight
      } else {
        const frac = Math.min(1, sp / this.maxSpeed);
        yaw = this.steer * this.handling * lerp(2.7, 1.55, frac) * clamp(sp / 4, 0, 1) * (vF >= -0.5 ? 1 : -1);
      }
      if (this.airborne) yaw *= 0.7;
    }
    this.heading = wrapAngle(this.heading - yaw * h);
    this.yawRate = yaw;

    // decompose velocity in the new heading frame
    fx = Math.sin(this.heading); fz = Math.cos(this.heading);
    const rx = -fz, rz = fx;
    vF = v.x * fx + v.z * fz;
    let vR = v.x * rx + v.z * rz;

    // longitudinal
    const boosting = this.boostTime > 0 && !spun;
    let top = this.maxSpeed * this.speedMul * (1 + this.tokens * TOKEN_SPEED_BONUS);
    if (boosting) top *= 1 + BOOST_TOP * this.boostStrength;
    if (this.sudoTime > 0) top *= 1.15;
    else if (!this.onRoad) top *= OFFROAD_CAP;
    let thr = spun || this.stallTime > 0 ? 0 : clamp(this.input.throttle || 0, -1, 1);
    if (boosting) thr = 1;
    const accel = this.accel * (boosting ? 1 + BOOST_ACCEL * this.boostStrength : 1);
    if (spun) {
      vF *= Math.exp(-1.8 * h);
    } else if (thr > 0.01) {
      if (vF < 0) vF = Math.min(0, vF + BRAKE * thr * h);
      // no else: accelerate in the same step braking reaches 0, or an uphill slope pins a stopped kart at 0
      if (vF >= 0) {
        const target = top * thr;
        if (vF < target) vF = Math.min(target, vF + accel * thr * Math.max(0.04, 1 - (vF / target) ** 2) * h);
      }
    } else if (thr < -0.01) {
      if (vF > 0.5) vF = Math.max(0, vF + BRAKE * thr * h);
      else if (vF > -REVERSE_TOP * -thr) vF = Math.max(-REVERSE_TOP * -thr, vF + this.accel * 0.6 * thr * h);
    } else {
      vF = vF > 0 ? Math.max(0, vF - COAST * h) : Math.min(0, vF + COAST * h);
    }
    if (vF > top) vF = top + (vF - top) * Math.exp(-(this.onRoad ? 1.6 : 3.5) * h);
    if (!this._flying) vF -= SLOPE_GRAVITY * this.slope * h;
    if (this._gLat && !this._flying) vR -= BANK_GRAVITY * this._gLat * h; // downhill pull across a banked surface

    // lateral grip; part of the scrubbed lateral speed is returned forward so drifts keep momentum
    let grip = spun ? SPIN_GRIP : this.airborne ? AIR_GRIP : this.isDrifting ? DRIFT_GRIP : this.onRoad ? ROAD_GRIP : OFFROAD_GRIP;
    if (this.slickTime > 0 && !this.airborne) grip *= 0.22; // coolant: slides wide
    const newR = vR * Math.exp(-grip * h);
    if (!spun && vF > 0) vF += Math.abs(vR - newR) * (this.isDrifting ? 0.85 : 0.6);
    vR = newR;

    v.set(fx * vF + rx * vR, 0, fz * vF + rz * vR);
    this.speed = vF;
    this.position.x += v.x * h;
    this.position.z += v.z * h;
  }

  // Ground follow, walls, off-road and boost pads (once per frame).
  _follow(track, dt) {
    if (!track) return;
    let c = track.getClosest(this.position, this.trackIndex >= 0 ? this.trackIndex : undefined, _closest);
    // recovery: far under or beside the road (wrong level, thrown out) or stuck in the air
    if (!this.frozen && (c.ground - this.position.y > RESPAWN_BELOW || Math.abs(c.lateral) > RESPAWN_SIDE || this._airT > MAX_AIR_TIME)) {
      this.respawn(track);
      c = track.getClosest(this.position, this.trackIndex, _closest);
    }
    this.trackIndex = c.index;
    let lat = c.lateral;
    const limit = track.wallLimit - WALL_MARGIN;
    if (!this.frozen && Math.abs(lat) > limit) {
      const side = Math.sign(lat);
      this.position.addScaledVector(c.right, -side * (Math.abs(lat) - limit));
      lat = side * limit;
      const vn = this.velocity.dot(c.right) * side;
      if (vn > 0) {
        this.velocity.addScaledVector(c.right, -side * vn);
        const strength = clamp(vn / 20, 0, 1);
        this.velocity.multiplyScalar(Math.max(0, 1 - 0.3 * strength - 0.5 * dt));
        // turn the nose to run along the wall instead of into it
        const along = this.velocity.dot(c.tangent) >= 0 ? 1 : -1;
        const wallHeading = Math.atan2(c.tangent.x * along, c.tangent.z * along);
        const fwdIntoWall = (Math.sin(this.heading) * c.right.x + Math.cos(this.heading) * c.right.z) * side;
        if (fwdIntoWall > 0) this.heading = wrapAngle(this.heading + wrapAngle(wallHeading - this.heading) * Math.min(1, 6 * dt + strength * 0.5));
        this.speed = this.velocity.x * Math.sin(this.heading) + this.velocity.z * Math.cos(this.heading);
        if (strength > 0.04 && this._wallCd <= 0) {
          this._wallCd = 0.3;
          bus.emit('wall-hit', { kart: this, strength });
        }
      }
      if (track.surfaced) c = track.getClosest(this.position, c.index, _closest); // ground height at the clamped lateral
    }
    this.lateral = lat;
    this.onRoad = Math.abs(lat) <= (track.samples?.[c.index]?.roadHalf ?? track.width / 2);
    this._vertical(c, dt, track.samples?.[c.index]?.curvature ?? 0);
    if (this._grounded && this.onRoad && !this.frozen) this._safeIndex = c.index;

    // slope along the kart's forward direction (uphill > 0)
    const S = track.samples;
    if (S && S.length > 4) {
      const N = S.length, a = S[(c.index - 2 + N) % N].pos, b = S[(c.index + 2) % N].pos;
      const dx = b.x - a.x, dz = b.z - a.z, ds = Math.hypot(dx, dz) || 1;
      const alongFwd = (Math.sin(this.heading) * dx + Math.cos(this.heading) * dz) / ds;
      this.slope = clamp(((b.y - a.y) / ds) * alongFwd, -0.2, 0.2);
    }
    if (c.slopeLat || c.slopeAlong || this._gLat || this._rollT) {
      // surface gradient (bank / halfpipe / moving section) along the kart's forward and right directions
      const sh = Math.sin(this.heading), ch = Math.cos(this.heading);
      const gx = c.right.x * c.slopeLat + c.tangent.x * c.slopeAlong, gz = c.right.z * c.slopeLat + c.tangent.z * c.slopeAlong;
      if (S && S.length > 4) this.slope = clamp(this.slope + gx * sh + gz * ch, -0.2, 0.2);
      this._gLat = this._grounded ? clamp(-gx * ch + gz * sh, -1.2, 1.2) : 0; // + = ground rises to the driver's right
      this._rollT = this._flying ? 0 : -Math.atan(-gx * ch + gz * sh);
    }

    if (!this.frozen && this._padCd <= 0 && track.boostPads) {
      for (const p of track.boostPads) {
        const dx = this.position.x - p.position.x, dz = this.position.z - p.position.z;
        const sh = Math.sin(p.heading), ch = Math.cos(p.heading);
        const along = dx * sh + dz * ch, across = -dx * ch + dz * sh;
        if (Math.abs(along) < (p.length || 6) / 2 + 0.6 && Math.abs(across) < (p.width || 4) / 2 + 0.5 && Math.abs(this.position.y - p.position.y) < 2.5) {
          this._padCd = 0.5;
          this.boost(1.2, 1, 'pad');
          break;
        }
      }
    }
  }

  // Vertical motion. On the ground the kart rides the road and vy is the motion along the slope; when the road
  // falls away faster than GRAVITY would pull the kart down (ramp lip, drop to a lower floor) it flies ballistically.
  _vertical(c, dt, curvature) {
    const g = c.ground, t = c.tangent, th = Math.hypot(t.x, t.z) || 1;
    const along = (this.velocity.x * t.x + this.velocity.z * t.z) / th;
    // rise per unit of along-track speed; the ground under the kart moves along the centerline faster on the
    // inside of a bend. Banked / halfpipe / moving surfaces add the lateral slope and the road's own vertical speed.
    const den = Math.max(0.3, 1 - curvature * c.lateral);
    const grade = (t.y / th) / den, sGrade = c.slopeAlong / den;
    const vLat = c.slopeLat || this._slopeLat ? this.velocity.x * c.right.x + this.velocity.z * c.right.z : 0;
    const roadVy = grade * along + Math.min(SURF_VY, sGrade * along + c.slopeLat * vLat + c.groundVy);
    if (this.frozen) { this.position.y = g; this.vy = 0; this._grounded = true; this._grade = grade; this._sGrade = sGrade; this._slopeLat = c.slopeLat; this._gVy = c.groundVy; }
    else if (this._grounded) {
      // last frame's grade at this frame's speed: only a change of slope (not of speed) can lift the kart off
      const vLaunch = this._grade * along + Math.min(SURF_VY, this._sGrade * along + this._slopeLat * vLat + this._gVy);
      if (g < this.position.y + vLaunch * dt - 0.5 * (GRAVITY + STICK) * dt * dt) {
        this._grounded = false; this._airT = 0;
        this.position.y += vLaunch * dt - 0.5 * GRAVITY * dt * dt;
        this.vy = vLaunch - GRAVITY * dt;
      } else { this.position.y = g; this.vy = roadVy; this._grade = grade; this._sGrade = sGrade; this._slopeLat = c.slopeLat; this._gVy = c.groundVy; }
    } else {
      this.position.y += this.vy * dt - 0.5 * GRAVITY * dt * dt;
      this.vy -= GRAVITY * dt;
      this._airT += dt;
      if (this.position.y <= g) {
        if (this._flying) {
          const strength = clamp((roadVy - this.vy) / 25, 0, 1);
          this._landT = 0; this._landAmp = 0.06 + 0.14 * strength;
          bus.emit('land', { kart: this, strength });
        }
        this._grounded = true; this._flying = false; this._airT = 0;
        this.position.y = g; this.vy = roadVy; this._grade = grade; this._sGrade = sGrade; this._slopeLat = c.slopeLat; this._gVy = c.groundVy;
      } else if (!this._flying && this.position.y - g > JUMP_GAP) {
        this._flying = true;
        bus.emit('jump', { kart: this });
      }
    }
    this.airborne = this._hopping || this._flying;
    this.velocity.y = this.vy;
  }

  _animate(dt) {
    const m = this.model, t = this._time;
    const k = (rate) => 1 - Math.exp(-rate * dt);
    this.mesh.rotation.set(0, this.heading, 0);

    this._wheelSpin += (this.speed / 0.32) * dt;
    const steerVis = this.isDrifting ? -this.driftDir * 0.55 + this.steer * 0.3 : this.steer;
    for (const w of m.wheels) {
      w.spin.rotation.x = this._wheelSpin;
      if (w.front) w.pivot.rotation.y = lerp(w.pivot.rotation.y, -steerVis * 0.42, k(18));
    }
    m.steeringWheel.rotation.z = -this.steer * 1.4;
    if (m.wing) { // rear wing pitches with what the kart is doing
      const braking = this.input.throttle < -0.1 && this.speed > 3;
      m.wing.rotation.x = lerp(m.wing.rotation.x, braking ? -0.41 : this._flying ? -0.23 : this.boostTime > 0 ? 0.15 : this.isDrifting ? -0.12 : 0, k(13));
    }
    if (m.prop) m.prop.rotation.z = (m.prop.rotation.z + dt * (5 + Math.abs(this.speed) * 0.58 + (this.boostTime > 0 ? 13 : 0))) % TAU;

    const frac = clamp(Math.abs(this.speed) / this.maxSpeed, 0, 1.3);
    const leanTarget = clamp(this.yawRate * frac * 0.07 + (this.isDrifting ? this.driftDir * 0.07 : 0), -0.16, 0.16);
    this._lean = lerp(this._lean, leanTarget, k(10));
    this._pitch = lerp(this._pitch, clamp(-this._accelF * 0.0035, -0.07, 0.07), k(8));
    // drifting: the body swings its nose into the corner (snappy on entry, eases back out) so the slide reads
    const driftYawTarget = this.isDrifting && !(this.spinTime > 0) ? this.driftDir * (0.4 + 0.08 * this.steer * this.driftDir) : 0;
    this._driftYaw = lerp(this._driftYaw, driftYawTarget, k(driftYawTarget ? 7 : 5));
    // in the air the nose follows the arc; filtered so slope changes never snap
    const slopeVis = this._flying ? clamp(this.vy / Math.max(4, Math.abs(this.speed)), -0.7, 0.7) : this.slope;
    this._visSlope = lerp(this._visSlope, slopeVis, k(20));
    if (this._rollT || this._roll) this._roll = Math.abs(this._rollT - this._roll) < 1e-4 ? this._rollT : lerp(this._roll, this._rollT, k(12)); // banked road
    m.root.rotation.set(-Math.atan(this._visSlope) + this._pitch, -this._driftYaw, this._lean + this._roll);

    // squash on landing, stretch in the air
    let sq = 0;
    if (this._landT < 0.4) sq = this._landAmp * Math.exp(-this._landT * 14); // damped settle, no spring wobble
    if (this.airborne) sq = -0.025;
    m.shell.scale.set(1 + sq * 0.5, 1 - sq, 1 + sq * 0.5);
    m.shell.position.y = this._hopY;

    // shake while charging a drift, sputter while stalled or revving on the grid
    let sx = 0, sz = 0, sy = 0;
    if (this.isDrifting && this.driftLevel > 0) { const a = 0.002 * this.driftLevel; sx = Math.sin(t * 40) * a; sz = Math.cos(t * 33) * a; } // faint rumble once charged
    if (this.stallTime > 0) sy = Math.abs(Math.sin(t * 31)) * 0.04;
    if (this.frozen && this.input.throttle > 0.3) sy = Math.sin(t * 70) * 0.012;
    m.shell.position.x = sx; m.shell.position.z = sz; m.shell.position.y += sy;
    // respawn blink; Autocomplete's invulnerability (items.js) only stops spins, so the kart stays visible then
    this.mesh.visible = !(this.invulnTime > 0) || this.autoTime > 0 || Math.floor(this.invulnTime * 12) % 2 === 0;

    // spin-out: one full eased turn plus wobble
    if (this.spinTime > 0) {
      const p = 1 - this.spinTime / this._spinDur;
      m.shell.rotation.y = (1 - (1 - p) ** 3) * TAU;
      m.shell.rotation.z = Math.sin(p * Math.PI * 4) * 0.12 * (1 - p);
    } else { m.shell.rotation.y = 0; m.shell.rotation.z = 0; }

    this._headYaw = lerp(this._headYaw, -this.steer * 0.45 - (this.isDrifting ? this.driftDir * 0.25 : 0), k(8));
    m.headMount.rotation.y = this._headYaw;
    m.headMount.rotation.x = Math.sin(t * 9) * 0.02 * frac;

    // mascot: lean into turns, rock back on boosts, squash on landing, wobble while spun out
    this._celebT = this.finished ? this._celebT + dt : 0;
    let lean = lerp(m.driver.rotation.z, (this.isDrifting ? this.driftDir * 0.14 : this.steer * 0.16) * (0.4 + frac), k(6));
    let pitch = lerp(m.driver.rotation.x, this.boostTime > 0 ? -0.14 : this._pitch * 1.5, k(6));
    let hop = Math.abs(Math.sin(t * 14 + this._phase)) * 0.012 * frac; // engine/road jiggle
    let yaw = this.spinTime > 0 ? Math.sin(t * 18) * 0.3 : 0, squash = sq;
    if (this.finished && this.place <= 4) {
      // victory dance: three 1.6 s moves on a loop (twirl hops, shimmy, big jump)
      const c = this._celebT, u = (c % 1.6) / 1.6, move = Math.floor(c / 1.6) % 3;
      if (move === 0) { hop = Math.abs(Math.sin(u * TAU)) * 0.35; yaw = (u * u * (3 - 2 * u)) * TAU; lean = 0; }
      else if (move === 1) { const w = Math.sin(u * 4 * Math.PI); hop = Math.abs(w) * 0.12; lean = w * 0.35; yaw = w * 0.4; }
      else { hop = Math.sin(u * Math.PI) * 0.6; pitch = -Math.sin(u * Math.PI) * 0.3; squash = u < 0.12 ? 0.18 * (1 - u / 0.12) : u > 0.88 ? 0.18 * (u - 0.88) / 0.12 : -0.05; lean = 0; }
    } else if (this.finished) { pitch = lerp(m.driver.rotation.x, 0.28, k(3)); squash = 0.08; } // 5th or worse: slump
    m.driver.rotation.set(pitch, yaw, lean);
    m.driver.position.y = SEAT_Y + hop;
    m.driver.scale.set(1 + squash * 0.35, 1 - squash * 0.7, 1 + squash * 0.35);

    // idle: head bob, blinking, terminal cursor, whale tail flick
    m.head.position.y = Math.sin(t * 2.4 + this._phase) * 0.025;
    m.head.rotation.z = Math.sin(t * 1.3 + this._phase) * 0.04;
    this._blink -= dt;
    if (this._blink < 0) this._blink = 2.2 + Math.random() * 3;
    if (m.eyes) m.eyes.scale.y = this._blink < 0.14 ? Math.max(0.08, Math.abs(this._blink - 0.07) / 0.07) : 1;
    if (m.cursor) m.cursor.visible = (t + this._phase) % 1.06 < 0.53;
    if (m.tail) { m.tail.rotation.x = Math.sin(t * 3.4 + this._phase) * 0.25 - 0.1; m.tail.rotation.y = Math.sin(t * 1.7) * 0.18; }
  }
}

export function resolveKartCollisions(karts, bus) {
  for (let i = 0; i < karts.length; i++) {
    const a = karts[i];
    for (let j = i + 1; j < karts.length; j++) {
      const b = karts[j];
      if (a.frozen && b.frozen) continue;
      const dx = b.position.x - a.position.x, dz = b.position.z - a.position.z;
      if (Math.abs(b.position.y - a.position.y) > 2) continue;
      const minD = a.radius + b.radius;
      const d2 = dx * dx + dz * dz;
      if (d2 >= minD * minD) continue;
      const d = Math.sqrt(d2) || 1e-3;
      const nx = d2 > 1e-8 ? dx / d : 1, nz = d2 > 1e-8 ? dz / d : 0;
      const wa = a.weight, wb = b.weight, wsum = wa + wb;
      const overlap = minD - d;
      a.position.x -= nx * overlap * (wb / wsum); a.position.z -= nz * overlap * (wb / wsum);
      b.position.x += nx * overlap * (wa / wsum); b.position.z += nz * overlap * (wa / wsum);
      if ((a.sudoTime > 0) !== (b.sudoTime > 0)) { // sudo: whoever you touch spins out
        const v = a.sudoTime > 0 ? b : a, by = v === a ? b : a;
        if (!(v.spinTime > 0) && !(v.invulnTime > 0)) { v.spinOut(1.2); if (bus) bus.emit('hit', { kart: v, by, item: 'sudo' }); }
      }
      const vn = (b.velocity.x - a.velocity.x) * nx + (b.velocity.z - a.velocity.z) * nz;
      if (vn >= 0) continue; // already separating
      const jImp = (-(1 + 0.5) * vn) / (1 / wa + 1 / wb) + 1.5; // small extra shove so bumps feel punchy
      a.velocity.x -= (nx * jImp) / wa; a.velocity.z -= (nz * jImp) / wa;
      b.velocity.x += (nx * jImp) / wb; b.velocity.z += (nz * jImp) / wb;
      const strength = clamp(-vn / 18, 0, 1);
      if (strength > 0.08 && bus) bus.emit('bump', { a, b, strength });
    }
  }
}
