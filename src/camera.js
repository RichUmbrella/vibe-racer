// Spring chase camera with speed FOV, boost kick, event shake, look-back and countdown intro sweep.
import * as THREE from 'three';
import { bus } from './bus.js';

const DIST = 6.2, HEIGHT = 2.6, LOOK_AHEAD = 4, LOOK_HEIGHT = 1.2;
const FOV_MIN = 70, FOV_MAX = 82, FOV_BOOST = 7;
const INTRO_ANGLE = Math.PI * 0.78; // front three-quarter view relative to behind

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function createChaseCamera(camera) {
  const pos = camera.position.clone();
  const look = new THREE.Vector3();
  const desired = new THREE.Vector3();
  const lookDesired = new THREE.Vector3();
  let camHeading = 0;
  let fov = camera.fov;
  let shake = 0;
  let time = 0;
  let wasLookBack = false;
  let wasIntro = false;

  const addShake = (amount) => { shake = Math.min(1.2, shake + amount); };
  bus.on('wall-hit', (e) => { if (e?.kart?.isPlayer) addShake(0.25 + 0.5 * (e.strength || 0)); });
  bus.on('hit', (e) => { if (e?.kart?.isPlayer) addShake(0.7); });
  bus.on('bump', (e) => { if (e?.a?.isPlayer || e?.b?.isPlayer) addShake(0.15 + 0.4 * (e.strength || 0)); });

  function chaseTarget(kart, lookBack, speedFrac) {
    const dir = lookBack ? -1 : 1;
    const fx = Math.sin(camHeading) * dir, fz = Math.cos(camHeading) * dir;
    const dist = DIST + speedFrac * 1.1;
    desired.set(kart.position.x - fx * dist, kart.position.y + HEIGHT - speedFrac * 0.2, kart.position.z - fz * dist);
    lookDesired.set(kart.position.x + fx * LOOK_AHEAD, kart.position.y + LOOK_HEIGHT, kart.position.z + fz * LOOK_AHEAD);
  }

  function apply(kart) {
    let sx = 0, sy = 0, sz = 0;
    if (shake > 0.001) {
      const a = shake * 0.35;
      sx = Math.sin(time * 61.3) * a; sy = Math.sin(time * 47.9 + 1.3) * a * 0.7; sz = Math.cos(time * 53.1) * a;
    }
    camera.position.set(pos.x + sx, Math.max(pos.y + sy, kart.position.y + 1), pos.z + sz);
    camera.lookAt(look.x + sx * 0.5, look.y + sy * 0.5, look.z + sz * 0.5);
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
  }

  function snap(kart) {
    camHeading = kart.heading;
    chaseTarget(kart, false, 0);
    pos.copy(desired);
    look.copy(lookDesired);
    fov = FOV_MIN;
    shake = 0;
    apply(kart);
  }

  function update(dt, kart, { lookBack = false, intro = 0 } = {}) {
    time += dt;
    const speedFrac = clamp(Math.abs(kart.speed) / (kart.maxSpeed || 38), 0, 1.3);
    // heading lags slightly so drifts show the kart sliding
    camHeading += wrapAngle(kart.heading - camHeading) * (1 - Math.exp(-(kart.spinTime > 0 ? 2 : 6) * dt));
    chaseTarget(kart, lookBack, Math.min(1, speedFrac));

    if (intro > 0) {
      // orbit from the front three-quarter view to behind the kart as intro goes 1 -> 0
      const e = intro * intro * (3 - 2 * intro);
      const ang = camHeading + Math.PI + INTRO_ANGLE * e;
      const dist = DIST + 3 * e;
      pos.set(kart.position.x + Math.sin(ang) * dist, kart.position.y + HEIGHT + 1.2 * e, kart.position.z + Math.cos(ang) * dist);
      look.set(kart.position.x, kart.position.y + LOOK_HEIGHT - 0.4 * e, kart.position.z);
      camHeading = kart.heading;
      wasIntro = true;
    } else if (lookBack !== wasLookBack || wasIntro) {
      if (lookBack !== wasLookBack) { pos.copy(desired); look.copy(lookDesired); }
      wasIntro = false;
    } else {
      pos.lerp(desired, 1 - Math.exp(-8 * dt));
      look.lerp(lookDesired, 1 - Math.exp(-12 * dt));
    }
    wasLookBack = lookBack;

    const fovTarget = FOV_MIN + (FOV_MAX - FOV_MIN) * Math.min(1, speedFrac) + (kart.boostTime > 0 ? FOV_BOOST : 0);
    fov += (fovTarget - fov) * (1 - Math.exp(-(fovTarget > fov ? 6 : 3) * dt));
    shake *= Math.exp(-6 * dt);
    apply(kart);
  }

  return { update, snap };
}
