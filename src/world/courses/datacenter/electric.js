// Cloud Nine Datacenter, failing racks: electric arcs crawling over rack faces and shooting out of them once the
// breakdown starts (lap 2), much more often on lap 3. One pooled additive mesh (one draw call), two crossed ribbons per
// arc, reshaped every few frames for the flicker; no allocation per frame.
import * as THREE from 'three';
import { random, rnd } from './subagents.js';

const ARC_MAX = 28, SEG = 12, PTS = SEG + 1, VPA = PTS * 4; // vertices per arc: 2 ribbons x 2 sides
const RESHAPE = 0.045, RANGE = 55;

export function createElectric(scene, racks, { sparkBurst, onZap } = {}) {
  const pos = new Float32Array(ARC_MAX * VPA * 3), alpha = new Float32Array(ARC_MAX * VPA), across = new Float32Array(ARC_MAX * VPA);
  const idx = [];
  for (let a = 0; a < ARC_MAX; a++) {
    for (let r = 0; r < 2; r++) {
      const o = a * VPA + r * PTS * 2;
      for (let i = 0; i < SEG; i++) { const v = o + i * 2; idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); }
      for (let i = 0; i < PTS; i++) { across[o + i * 2] = -1; across[o + i * 2 + 1] = 1; }
    }
  }
  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const alphaAttr = new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('aAlpha', alphaAttr);
  geo.setAttribute('aAcross', new THREE.BufferAttribute(across, 1));
  geo.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */`attribute float aAlpha; attribute float aAcross; varying float vA; varying float vX;
      void main(){ vA = aAlpha; vX = aAcross; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`varying float vA; varying float vX;
      void main(){ float core = 1.0 - abs(vX); // white-hot core, electric blue fringe
        vec3 col = mix(vec3(0.25, 0.7, 3.2), vec3(3.2, 3.4, 4.0), core * core * core);
        gl_FragColor = vec4(col * vA * (0.35 + 0.65 * core), 1.0); }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  scene.add(mesh);

  // arc: endpoints, outward bulge direction, width, life
  const arcs = Array.from({ length: ARC_MAX }, () => ({
    live: false, drawn: false, t: 0, life: 0, reshape: 0, w: 0, bulge: 0, crawl: false, rack: null,
    a: new THREE.Vector3(), b: new THREE.Vector3(), out: new THREE.Vector3(), slide: new THREE.Vector2(),
  }));
  const _d = new THREE.Vector3(), _w1 = new THREE.Vector3(), _w2 = new THREE.Vector3(), _p = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const acc = { spawn: 0, fx: 0, fy: 0, fz: 0 };

  // a point on rack R's front face: along in [-0.5, 0.5] of the width, up in metres above its base
  function facePoint(R, along, up, out) {
    return out.set(R.x + R.ax * along * R.w + R.fx * 0.08, R.y0 + up, R.z + R.az * along * R.w + R.fz * 0.08);
  }
  function pickRack() {
    for (let k = 0; k < 10; k++) {
      const R = racks[(random() * racks.length) | 0];
      const dx = R.x - acc.fx, dz = R.z - acc.fz, d2 = dx * dx + dz * dz;
      if (d2 > 36 && d2 < RANGE * RANGE && Math.abs(R.y0 - acc.fy) < 12) return R;
    }
    return null;
  }
  function spawn(s2) {
    const R = pickRack();
    if (!R) return;
    const A = arcs.find((x) => !x.live);
    if (!A) return;
    const hTop = Math.min(R.h - 0.8, 6);
    A.live = true; A.t = 0; A.reshape = 0; A.rack = R;
    A.out.set(R.fx, 0, R.fz);
    A.crawl = random() > 0.3 + 0.25 * s2; // lap 3: more of them leap out of the rack
    if (A.crawl) { // current crawling across the cabinet face, its ends sliding
      facePoint(R, rnd(-0.45, 0.45), rnd(0.4, hTop), A.a);
      facePoint(R, rnd(-0.45, 0.45), rnd(0.4, hTop), A.b);
      A.slide.set(rnd(-1.5, 1.5), rnd(-1.5, 1.5));
      A.life = rnd(0.25, 0.6); A.w = rnd(0.07, 0.12); A.bulge = rnd(0.15, 0.4);
    } else { // arc shooting out of the rack to the floor in front of it (or into the air)
      facePoint(R, rnd(-0.4, 0.4), rnd(1, hTop), A.a);
      const reach = Math.min(R.maxOut ?? 3, 4) * rnd(0.6, 1) + 1;
      A.b.copy(A.a).addScaledVector(A.out, reach);
      A.b.y = random() < 0.7 ? R.y0 + 0.05 : A.a.y + rnd(-1, 1.5);
      A.b.x += rnd(-1, 1) * R.ax; A.b.z += rnd(-1, 1) * R.az;
      A.slide.set(0, 0);
      A.life = rnd(0.15, 0.35); A.w = rnd(0.12, 0.2); A.bulge = rnd(0.3, 1);
      sparkBurst?.(A.b.x, A.b.y + 0.1, A.b.z, -R.fx, -R.fz, 12 + ((18 * s2) | 0), 0.8);
      sparkBurst?.(A.a.x, A.a.y, A.a.z, R.fx, R.fz, 8, 0.6);
      onZap?.(A.b, 0.5 + 0.5 * s2);
    }
  }
  function shape(k, A) {
    const len = A.a.distanceTo(A.b), amp = 0.12 + 0.08 * len;
    _d.subVectors(A.b, A.a).normalize();
    _w1.crossVectors(_d, UP); if (_w1.lengthSq() < 1e-4) _w1.set(1, 0, 0);
    _w1.normalize(); _w2.crossVectors(_d, _w1).normalize();
    const flick = random() < 0.15 ? 0.35 : 1;
    for (let i = 0; i < PTS; i++) {
      const t = i / SEG, taper = Math.sin(t * Math.PI);
      _p.lerpVectors(A.a, A.b, t).addScaledVector(A.out, A.bulge * taper);
      if (i > 0 && i < SEG) { _p.x += rnd(-1, 1) * amp * taper; _p.y += rnd(-1, 1) * amp * taper; _p.z += rnd(-1, 1) * amp * taper; }
      const w = A.w * (0.4 + 0.6 * taper + 0.3 * (1 - t)), al = flick * (0.5 + 0.5 * taper);
      for (let r = 0; r < 2; r++) {
        const W = r ? _w2 : _w1, v = k * VPA + r * PTS * 2 + i * 2;
        pos[v * 3] = _p.x - W.x * w; pos[v * 3 + 1] = _p.y - W.y * w; pos[v * 3 + 2] = _p.z - W.z * w;
        pos[v * 3 + 3] = _p.x + W.x * w; pos[v * 3 + 4] = _p.y + W.y * w; pos[v * 3 + 5] = _p.z + W.z * w;
        alpha[v] = alpha[v + 1] = al;
      }
    }
  }
  function hide(k) { pos.fill(0, k * VPA * 3, (k + 1) * VPA * 3); alpha.fill(0, k * VPA, (k + 1) * VPA); }

  return {
    // s1: lap-2 breakdown 0..1, s2: lap-3 meltdown 0..1
    update(dt, focusPos, s1, s2) {
      if (focusPos) { acc.fx = focusPos.x; acc.fy = focusPos.y; acc.fz = focusPos.z; }
      if (s1 > 0.02 && racks.length) {
        acc.spawn += (5 * s1 + 16 * s2) * dt; // arcs per second
        for (; acc.spawn >= 1; acc.spawn--) spawn(s2);
      } else acc.spawn = 0;
      let dirty = false;
      for (let k = 0; k < ARC_MAX; k++) {
        const A = arcs[k];
        if (!A.live) { if (A.drawn) { hide(k); A.drawn = false; dirty = true; } continue; }
        A.t += dt; A.reshape -= dt;
        if (A.t > A.life) { A.live = false; continue; }
        if (A.crawl) { // ends slide over the face
          A.a.x += A.rack.ax * A.slide.x * dt; A.a.z += A.rack.az * A.slide.x * dt; A.a.y += A.slide.y * dt * 0.6;
          A.b.x -= A.rack.ax * A.slide.y * dt; A.b.z -= A.rack.az * A.slide.y * dt;
        }
        if (A.reshape <= 0) { A.reshape = RESHAPE; shape(k, A); A.drawn = dirty = true; }
      }
      if (dirty) { posAttr.needsUpdate = true; alphaAttr.needsUpdate = true; }
      mesh.visible = s1 > 0.02 || dirty;
    },
    reset() { for (let k = 0; k < ARC_MAX; k++) { arcs[k].live = false; hide(k); arcs[k].drawn = false; } posAttr.needsUpdate = alphaAttr.needsUpdate = true; acc.spawn = 0; },
    mesh,
  };
}
