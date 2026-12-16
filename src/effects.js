// Pooled GPU particles, boost flames, shockwave rings and skid marks.
// Draw calls: additive points, alpha points, skid ribbon, flames, rings = 5.
import * as THREE from 'three';

const ADD_MAX = 3000, NORM_MAX = 1000; // 4000 particles total
const SKID_MAX = 1400, SKID_FADE = 9, SKID_W = 0.17;
const FLAME_MAX = 16, RING_MAX = 24, FIREWORK_MAX = 12;
const REAR_X = 0.75, REAR_Z = -0.85, EXH_X = 0.35, EXH_Y = 0.55, EXH_Z = -1.25;
const LEVEL_RGB = [[2.6, 2.3, 1.2], [0.35, 1.2, 3.2], [3.2, 1.3, 0.25], [2.2, 0.6, 3.4]]; // HDR: none, blue, orange, purple

const _c = new THREE.Color(), _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _v2 = new THREE.Vector2();
const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
const rnd = (a, b) => a + Math.random() * (b - a);

const POINT_VS = /* glsl */`
  uniform float uHalfH; attribute vec3 aColor; attribute float aSize; attribute float aAlpha; attribute float aShape;
  varying vec3 vColor; varying float vAlpha; varying float vShape;
  void main(){
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = min(aSize * projectionMatrix[1][1] * uHalfH / max(-mv.z, 0.05), 320.0);
    vColor = aColor; vAlpha = aAlpha; vShape = aShape;
  }`;
const POINT_FS = /* glsl */`
  varying vec3 vColor; varying float vAlpha; varying float vShape;
  void main(){
    vec2 p = gl_PointCoord * 2.0 - 1.0; float r = length(p); float a;
    if (vShape < 0.5) { a = 1.0 - smoothstep(0.0, 1.0, r); a = a * a + 0.6 * (1.0 - smoothstep(0.0, 0.35, r)); }        // glow spark
    else if (vShape < 1.5) { a = clamp((1.0 - abs(p.x * p.y) * 25.0) * (1.0 - r) * 1.6 + (1.0 - smoothstep(0.0, 0.3, r)), 0.0, 1.0); } // 4-point star
    else if (vShape < 2.5) { a = step(max(abs(p.x), abs(p.y) * 1.7), 0.75); }                                // shard / confetti
    else { a = (1.0 - smoothstep(0.15, 1.0, r)) * 0.9; }                                                    // smoke
    a *= vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor, a);
  }`;

function createPool(max, blending, uHalfH) {
  const pos = new Float32Array(max * 3), col = new Float32Array(max * 3), vel = new Float32Array(max * 3);
  const size = new Float32Array(max), alpha = new Float32Array(max), shape = new Float32Array(max);
  const life = new Float32Array(max), maxLife = new Float32Array(max), s0 = new Float32Array(max), s1 = new Float32Array(max);
  const a0 = new Float32Array(max), grav = new Float32Array(max), drag = new Float32Array(max);
  const geo = new THREE.BufferGeometry();
  const attrs = [['position', pos, 3], ['aColor', col, 3], ['aSize', size, 1], ['aAlpha', alpha, 1], ['aShape', shape, 1]]
    .map(([name, arr, n]) => { const a = new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage); geo.setAttribute(name, a); return a; });
  geo.setDrawRange(0, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uHalfH }, vertexShader: POINT_VS, fragmentShader: POINT_FS,
    transparent: true, depthWrite: false, blending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = blending === THREE.AdditiveBlending ? 6 : 5;
  points.onBeforeRender = (renderer) => { uHalfH.value = renderer.getDrawingBufferSize(_v2).y * 0.5; };

  function move(src, dst) {
    for (let k = 0; k < 3; k++) { pos[dst * 3 + k] = pos[src * 3 + k]; col[dst * 3 + k] = col[src * 3 + k]; vel[dst * 3 + k] = vel[src * 3 + k]; }
    size[dst] = size[src]; alpha[dst] = alpha[src]; shape[dst] = shape[src]; life[dst] = life[src]; maxLife[dst] = maxLife[src];
    s0[dst] = s0[src]; s1[dst] = s1[src]; a0[dst] = a0[src]; grav[dst] = grav[src]; drag[dst] = drag[src];
  }
  const pool = {
    points, count: 0,
    emit(x, y, z, vx, vy, vz, lifeS, size0, size1, r, g, b, alph, gravity, dragK, shp) {
      if (pool.count >= max) return;
      const i = pool.count++, i3 = i * 3;
      pos[i3] = x; pos[i3 + 1] = y; pos[i3 + 2] = z; vel[i3] = vx; vel[i3 + 1] = vy; vel[i3 + 2] = vz;
      col[i3] = r; col[i3 + 1] = g; col[i3 + 2] = b;
      life[i] = maxLife[i] = lifeS; s0[i] = size[i] = size0; s1[i] = size1; a0[i] = alph; alpha[i] = 0;
      grav[i] = gravity; drag[i] = dragK; shape[i] = shp;
    },
    update(dt) {
      let i = 0;
      while (i < pool.count) {
        life[i] -= dt;
        if (life[i] <= 0) { pool.count--; if (i < pool.count) move(pool.count, i); continue; }
        const i3 = i * 3, d = Math.max(0, 1 - drag[i] * dt);
        vel[i3] *= d; vel[i3 + 1] = vel[i3 + 1] * d - grav[i] * dt; vel[i3 + 2] *= d;
        pos[i3] += vel[i3] * dt; pos[i3 + 1] += vel[i3 + 1] * dt; pos[i3 + 2] += vel[i3 + 2] * dt;
        const t = 1 - life[i] / maxLife[i];
        size[i] = s0[i] + (s1[i] - s0[i]) * t;
        alpha[i] = a0[i] * (shape[i] > 2.5 ? Math.min(1, t * 6) * (1 - t) : Math.min(1, (1 - t) * 2.5));
        i++;
      }
      geo.setDrawRange(0, pool.count);
      for (const a of attrs) { a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(1, pool.count) * a.itemSize); a.needsUpdate = true; }
    },
    clear() { pool.count = 0; geo.setDrawRange(0, 0); },
  };
  return pool;
}

export function createEffects(scene, bus) {
  const uHalfH = { value: 400 };
  const uTime = { value: 0 };
  let time = 0;
  const glow = createPool(ADD_MAX, THREE.AdditiveBlending, uHalfH);
  const soft = createPool(NORM_MAX, THREE.NormalBlending, uHalfH);
  scene.add(glow.points, soft.points);

  // ---------- skid marks: ring buffer of quads ----------
  const skidPos = new Float32Array(SKID_MAX * 12), skidBirth = new Float32Array(SKID_MAX * 4).fill(-1e4), skidSide = new Float32Array(SKID_MAX * 4);
  const skidIdx = new Uint16Array(SKID_MAX * 6);
  for (let q = 0; q < SKID_MAX; q++) {
    const v = q * 4; skidIdx.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], q * 6); skidSide.set([-1, 1, -1, 1], v);
  }
  const skidGeo = new THREE.BufferGeometry();
  const skidPosAttr = new THREE.BufferAttribute(skidPos, 3).setUsage(THREE.DynamicDrawUsage);
  const skidBirthAttr = new THREE.BufferAttribute(skidBirth, 1).setUsage(THREE.DynamicDrawUsage);
  skidGeo.setAttribute('position', skidPosAttr);
  skidGeo.setAttribute('aBirth', skidBirthAttr);
  skidGeo.setAttribute('aSide', new THREE.BufferAttribute(skidSide, 1));
  skidGeo.setIndex(new THREE.BufferAttribute(skidIdx, 1));
  const skidMat = new THREE.ShaderMaterial({
    uniforms: { uTime },
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
    vertexShader: /* glsl */`attribute float aBirth; attribute float aSide; varying float vAge; varying float vSide;
      void main(){ vAge = aBirth; vSide = aSide; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`uniform float uTime; varying float vAge; varying float vSide;
      void main(){ float a = 0.55 * (1.0 - clamp((uTime - vAge) / ${SKID_FADE.toFixed(1)}, 0.0, 1.0)) * (1.0 - vSide * vSide * 0.6);
        if (a < 0.01) discard; gl_FragColor = vec4(0.025, 0.025, 0.03, a); }`,
  });
  const skids = new THREE.Mesh(skidGeo, skidMat);
  skids.frustumCulled = false;
  skids.renderOrder = 1;
  scene.add(skids);
  let skidHead = 0, skidDirty = false;
  function addSkid(x0, y0, z0, x1, y1, z1) {
    let sx = -(z1 - z0), sz = x1 - x0;
    const l = Math.hypot(sx, sz) || 1; sx *= SKID_W / l; sz *= SKID_W / l;
    const o = skidHead * 12;
    skidPos[o] = x0 - sx; skidPos[o + 1] = y0; skidPos[o + 2] = z0 - sz;
    skidPos[o + 3] = x0 + sx; skidPos[o + 4] = y0; skidPos[o + 5] = z0 + sz;
    skidPos[o + 6] = x1 - sx; skidPos[o + 7] = y1; skidPos[o + 8] = z1 - sz;
    skidPos[o + 9] = x1 + sx; skidPos[o + 10] = y1; skidPos[o + 11] = z1 + sz;
    skidBirth.fill(time, skidHead * 4, skidHead * 4 + 4);
    skidHead = (skidHead + 1) % SKID_MAX; skidDirty = true;
  }

  // ---------- boost flames: instanced cones ----------
  const flameGeo = new THREE.ConeGeometry(0.2, 1, 14, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
  const flameMat = new THREE.ShaderMaterial({
    uniforms: { uTime },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */`uniform float uTime; varying float vT; varying vec3 vCol;
      void main(){
        vT = clamp(-position.z, 0.0, 1.0); vCol = instanceColor;
        float seed = instanceMatrix[3].x * 3.1 + instanceMatrix[3].z * 1.7;
        vec3 p = position; p.xy *= 1.0 + 0.22 * sin(uTime * 55.0 + seed + vT * 9.0);
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */`varying float vT; varying vec3 vCol;
      void main(){ float a = pow(max(1.0 - vT, 0.0), 1.5); vec3 c = mix(vec3(3.2, 3.0, 2.6), vCol, smoothstep(0.05, 0.55, vT));
        gl_FragColor = vec4(c, a * 0.95); }`,
  });
  const flames = new THREE.InstancedMesh(flameGeo, flameMat, FLAME_MAX);
  for (let i = 0; i < FLAME_MAX; i++) flames.setColorAt(i, _c.setRGB(3, 1.2, 0.3)); // allocates instanceColor before first compile
  flames.count = 0; flames.frustumCulled = false; flames.renderOrder = 7;
  scene.add(flames);

  // ---------- shockwave rings ----------
  const ringGeo = new THREE.RingGeometry(0.8, 1, 48).rotateX(-Math.PI / 2);
  const ringFade = new THREE.InstancedBufferAttribute(new Float32Array(RING_MAX), 1).setUsage(THREE.DynamicDrawUsage);
  ringGeo.setAttribute('aFade', ringFade);
  const ringMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */`attribute float aFade; varying float vA; varying float vR; varying vec3 vCol;
      void main(){ vA = aFade; vR = length(position.xz); vCol = instanceColor;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`varying float vA; varying float vR; varying vec3 vCol;
      void main(){ float a = smoothstep(0.8, 0.93, vR) * (1.0 - smoothstep(0.95, 1.0, vR)) * vA; gl_FragColor = vec4(vCol, a); }`,
  });
  const rings = new THREE.InstancedMesh(ringGeo, ringMat, RING_MAX);
  for (let i = 0; i < RING_MAX; i++) rings.setColorAt(i, _c.setRGB(1, 1, 1));
  rings.count = 0; rings.frustumCulled = false; rings.renderOrder = 7;
  scene.add(rings);
  const ringData = Array.from({ length: RING_MAX }, () => ({ x: 0, y: 0, z: 0, t: 0, life: 1, r0: 0, r1: 1, r: 1, g: 1, b: 1 }));
  let ringCount = 0;
  function ring(x, y, z, r0, r1, life, r, g, b) {
    if (ringCount >= RING_MAX) return;
    const d = ringData[ringCount++];
    d.x = x; d.y = y; d.z = z; d.t = 0; d.life = life; d.r0 = r0; d.r1 = r1; d.r = r; d.g = g; d.b = b;
  }
  function updateRings(dt) {
    let i = 0;
    while (i < ringCount) {
      const d = ringData[i];
      d.t += dt;
      if (d.t >= d.life) { ringCount--; ringData[i] = ringData[ringCount]; ringData[ringCount] = d; continue; }
      const x = d.t / d.life, e = 1 - (1 - x) * (1 - x) * (1 - x);
      const sc = d.r0 + (d.r1 - d.r0) * e;
      _m.makeScale(sc, sc, sc).setPosition(d.x, d.y, d.z);
      rings.setMatrixAt(i, _m);
      rings.setColorAt(i, _c.setRGB(d.r, d.g, d.b));
      ringFade.setX(i, (1 - x) * 1.2);
      i++;
    }
    rings.count = ringCount;
    rings.instanceMatrix.needsUpdate = true; rings.instanceColor.needsUpdate = true; ringFade.needsUpdate = true;
  }

  // ---------- fireworks schedule ----------
  const fireworks = Array.from({ length: FIREWORK_MAX }, () => ({ t: -1, x: 0, y: 0, z: 0, h: 0 }));

  // ---------- helpers ----------
  let kstate = new WeakMap();
  function ks(k) {
    let s = kstate.get(k);
    if (!s) {
      s = { spark: 0, smoke: 0, ember: 0, skid: false, lx: 0, ly: 0, lz: 0, rx: 0, ry: 0, rz: 0, fr: 3, fg: 1.2, fb: 0.3 };
      kstate.set(k, s);
    }
    return s;
  }
  // kart local -> world (mesh root = translate(position) * rotateY(heading); lean lives on a child group)
  const wx = (k, lx, lz) => k.position.x + lx * Math.cos(k.heading) + lz * Math.sin(k.heading);
  const wz = (k, lx, lz) => k.position.z - lx * Math.sin(k.heading) + lz * Math.cos(k.heading);

  function burst(x, y, z, n, speed, up, life, size, r, g, b, grav, drag, shape, spread = 0.3) {
    for (let i = 0; i < n; i++) {
      // random direction on a sphere, biased upward by `up`
      const u = Math.random() * 2 - 1, a = Math.random() * 6.2832, h = Math.sqrt(1 - u * u), sp = speed * rnd(0.4, 1);
      glowOrSoft(shape).emit(x + rnd(-spread, spread), y + rnd(-spread, spread), z + rnd(-spread, spread),
        h * Math.cos(a) * sp, (u + up) * sp, h * Math.sin(a) * sp, life * rnd(0.6, 1.2), size * rnd(0.7, 1.3), shape === 3 ? size * 2 : size * 0.2, r, g, b, 1, grav, drag, shape);
    }
  }
  const glowOrSoft = (shape) => (shape === 3 ? soft : glow);

  function exhaustBurst(k, n, r, g, b) {
    const fx = Math.sin(k.heading), fz = Math.cos(k.heading);
    for (let side = -1; side <= 1; side += 2) {
      const x = wx(k, side * EXH_X, EXH_Z), z = wz(k, side * EXH_X, EXH_Z), y = k.position.y + EXH_Y;
      for (let i = 0; i < n; i++) {
        glow.emit(x, y, z, -fx * rnd(4, 14) + rnd(-3, 3), rnd(0, 4), -fz * rnd(4, 14) + rnd(-3, 3),
          rnd(0.25, 0.5), rnd(0.25, 0.45), 0.05, r, g, b, 1, 2, 2.5, 0);
      }
    }
  }

  // ---------- bus events ----------
  bus.on('mini-turbo', ({ kart, level }) => {
    if (!kart) return;
    const c = LEVEL_RGB[Math.min(3, Math.max(1, level | 0))], s = ks(kart);
    s.fr = c[0]; s.fg = c[1]; s.fb = c[2];
    exhaustBurst(kart, 14 + level * 8, c[0], c[1], c[2]);
    ring(kart.position.x, kart.position.y + 0.1, kart.position.z, 0.6, 3 + level, 0.45, c[0] * 0.6, c[1] * 0.6, c[2] * 0.6);
  });
  bus.on('boost', ({ kart, source }) => {
    if (!kart || source === 'mini-turbo') return;
    const s = ks(kart);
    if (source === 'pad') { s.fr = 0.4; s.fg = 1.8; s.fb = 3.2; } else { s.fr = 3.2; s.fg = 1.3; s.fb = 0.3; }
    exhaustBurst(kart, source === 'rocket-start' ? 30 : 18, s.fr, s.fg, s.fb);
    ring(kart.position.x, kart.position.y + 0.1, kart.position.z, 0.8, 4.5, 0.4, s.fr * 0.5, s.fg * 0.5, s.fb * 0.5);
  });
  bus.on('item-box', ({ position: p }) => {
    if (!p) return;
    for (let i = 0; i < 40; i++) {
      _c.setHSL(Math.random(), 1, 0.6);
      const u = Math.random() * 2 - 1, a = Math.random() * 6.2832, h = Math.sqrt(1 - u * u), sp = rnd(4, 11);
      glow.emit(p.x, p.y, p.z, h * Math.cos(a) * sp, u * sp + 3, h * Math.sin(a) * sp, rnd(0.5, 0.9), rnd(0.25, 0.45), 0.1,
        _c.r * 2.5, _c.g * 2.5, _c.b * 2.5, 1, 12, 1.5, 2);
    }
    burst(p.x, p.y, p.z, 22, 7, 0.3, 0.6, 0.5, 2.6, 2.6, 3, 0, 2.5, 1);
    ring(p.x, p.y - 1.1, p.z, 0.5, 3.5, 0.35, 1.5, 1.6, 2);
  });
  bus.on('explosion', ({ position: p }) => {
    if (!p) return;
    for (let i = 0; i < 90; i++) {
      const u = Math.random() * 2 - 1, a = Math.random() * 6.2832, h = Math.sqrt(1 - u * u), sp = rnd(3, 13), hot = Math.random();
      glow.emit(p.x, p.y, p.z, h * Math.cos(a) * sp, Math.abs(u) * sp + 2, h * Math.sin(a) * sp, rnd(0.4, 0.9), rnd(0.5, 1.1), 0.15,
        3.2, 1.2 + hot * 1.6, 0.2 + hot * 0.8, 1, 6, 2.5, 0);
    }
    burst(p.x, p.y + 0.5, p.z, 26, 3, 0.8, 1.4, 1.8, 0.22, 0.2, 0.22, -1.5, 1.8, 3, 1);
    ring(p.x, p.y - 0.3, p.z, 0.5, 7, 0.5, 3, 1.4, 0.4);
  });
  bus.on('spin', ({ kart }) => {
    if (!kart) return;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * 6.2832;
      glow.emit(kart.position.x + Math.cos(a) * 0.6, kart.position.y + 1.8, kart.position.z + Math.sin(a) * 0.6,
        Math.cos(a) * 2.2, rnd(1.5, 3), Math.sin(a) * 2.2, rnd(0.9, 1.3), 0.6, 0.25, 3, 2.6, 0.7, 1, 2, 1.2, 1);
    }
  });
  bus.on('hit', ({ kart }) => {
    if (kart) burst(kart.position.x, kart.position.y + 0.8, kart.position.z, 30, 9, 0.5, 0.5, 0.3, 3, 2.8, 2, 10, 2, 0);
  });
  bus.on('shield-block', ({ kart }) => {
    if (kart) burst(kart.position.x, kart.position.y + 0.8, kart.position.z, 40, 8, 0.2, 0.6, 0.35, 0.8, 2.4, 3.2, 0, 2.5, 1, 1.2);
  });
  bus.on('wall-hit', ({ kart, strength = 0.5 }) => {
    if (!kart || strength < 0.05) return;
    const side = Math.sign(kart.lateral || 1), rx = -Math.cos(kart.heading) * side, rz = Math.sin(kart.heading) * side;
    const x = kart.position.x + rx * 0.9, z = kart.position.z + rz * 0.9, n = 8 + (strength * 40) | 0;
    for (let i = 0; i < n; i++) {
      glow.emit(x, kart.position.y + 0.4, z, -rx * rnd(1, 6) - Math.sin(kart.heading) * rnd(2, 8) + rnd(-2, 2), rnd(1, 6),
        -rz * rnd(1, 6) - Math.cos(kart.heading) * rnd(2, 8) + rnd(-2, 2), rnd(0.25, 0.5), rnd(0.15, 0.3), 0.04, 3.2, 2, 0.6, 1, 16, 1, 0);
    }
  });
  bus.on('bump', ({ a, b, strength = 0.5 }) => {
    if (!a || !b) return;
    burst((a.position.x + b.position.x) / 2, (a.position.y + b.position.y) / 2 + 0.5, (a.position.z + b.position.z) / 2,
      6 + (strength * 30) | 0, 7, 0.4, 0.35, 0.25, 3, 2.7, 1.8, 14, 1.5, 0);
  });
  bus.on('land', ({ kart }) => {
    if (kart && kart.onRoad === false) burst(kart.position.x, kart.position.y + 0.2, kart.position.z, 8, 2.5, 0.4, 0.8, 1.2, 0.55, 0.43, 0.3, 1, 2, 3, 0.8);
  });
  bus.on('finish', ({ kart }) => {
    if (!kart || !kart.isPlayer) return;
    for (let i = 0; i < FIREWORK_MAX; i++) {
      const f = fireworks[i];
      f.t = i * 0.35 + rnd(0, 0.2); f.h = Math.random();
      f.x = kart.position.x + rnd(-14, 14); f.y = kart.position.y + rnd(9, 16); f.z = kart.position.z + rnd(-14, 14);
    }
    for (let i = 0; i < 260; i++) {
      _c.setHSL(Math.random(), 0.9, 0.6);
      soft.emit(kart.position.x + rnd(-6, 6), kart.position.y + rnd(5, 9), kart.position.z + rnd(-6, 6),
        rnd(-3, 3), rnd(1, 5), rnd(-3, 3), rnd(3, 4.5), 0.35, 0.3, _c.r, _c.g, _c.b, 1, 2.5, 1.4, 2);
    }
  });

  // ---------- per-frame kart emitters ----------
  function updateKart(k, dt, fi) {
    const s = ks(k), h = k.heading, fx = Math.sin(h), fz = Math.cos(h), y0 = k.position.y;
    const vx = k.velocity ? k.velocity.x : fx * k.speed, vz = k.velocity ? k.velocity.z : fz * k.speed;
    const drifting = k.isDrifting && !k.airborne && !(k.spinTime > 0);
    const speedFrac = Math.min(1, Math.abs(k.speed || 0) / (k.maxSpeed || 38));

    // drift sparks: colour and density by charge level
    if (drifting) {
      const lvl = Math.min(3, Math.max(0, k.driftLevel | 0)), c = LEVEL_RGB[lvl];
      s.spark += dt * (lvl === 0 ? 35 : 110 + lvl * 50);
      while (s.spark >= 1) {
        s.spark -= 1;
        const side = Math.random() < 0.5 ? -1 : 1, ox = side * REAR_X, oz = REAR_Z - 0.2;
        const sp = rnd(3, 9), out = side * rnd(0.5, 4);
        glow.emit(wx(k, ox, oz) + rnd(-0.1, 0.1), y0 + 0.12, wz(k, ox, oz) + rnd(-0.1, 0.1),
          vx * 0.55 - fx * sp - fz * out, rnd(2, 6.5), vz * 0.55 - fz * sp + fx * out,
          rnd(0.22, 0.45), lvl === 0 ? 0.14 : rnd(0.18, 0.3), 0.04, c[0], c[1], c[2], 1, 20, 1.5, lvl === 3 && Math.random() < 0.12 ? 1 : 0);
      }
    } else s.spark = 0;

    // tyre smoke while drifting, dust off-road
    const offroad = k.onRoad === false && speedFrac > 0.15 && !k.airborne;
    if (drifting || offroad) {
      s.smoke += dt * (drifting ? 26 : 30 * speedFrac);
      while (s.smoke >= 1) {
        s.smoke -= 1;
        const side = Math.random() < 0.5 ? -1 : 1;
        const g = drifting && !offroad ? 0.8 : 0;
        soft.emit(wx(k, side * REAR_X, REAR_Z), y0 + 0.25, wz(k, side * REAR_X, REAR_Z),
          vx * 0.2 + rnd(-1, 1), rnd(0.6, 1.8), vz * 0.2 + rnd(-1, 1), rnd(0.7, 1.1), rnd(0.5, 0.8), rnd(1.8, 2.6),
          g || 0.55, g || 0.43, g || 0.3, drifting ? 0.32 : 0.4, -0.4, 1.5, 3);
      }
    } else s.smoke = 0;

    // skid marks
    if (drifting && k.onRoad !== false) {
      const lx = wx(k, -REAR_X, REAR_Z), lz = wz(k, -REAR_X, REAR_Z), rx = wx(k, REAR_X, REAR_Z), rz = wz(k, REAR_X, REAR_Z), y = y0 + 0.03;
      if (!s.skid) { s.skid = true; s.lx = lx; s.ly = y; s.lz = lz; s.rx = rx; s.ry = y; s.rz = rz; }
      else if ((lx - s.lx) ** 2 + (lz - s.lz) ** 2 > 0.36) {
        addSkid(s.lx, s.ly, s.lz, lx, y, lz); addSkid(s.rx, s.ry, s.rz, rx, y, rz);
        s.lx = lx; s.ly = y; s.lz = lz; s.rx = rx; s.ry = y; s.rz = rz;
      }
    } else s.skid = false;

    // boost flames + embers
    if (k.boostTime > 0 && fi + 2 <= FLAME_MAX) {
      const len = 0.9 + 0.7 * Math.min(1, k.boostTime) + Math.random() * 0.35;
      _q.setFromAxisAngle(_p.set(0, 1, 0), h);
      _m2.compose(_p.set(k.position.x, y0, k.position.z), _q, _s.set(1, 1, 1));
      for (let side = -1; side <= 1; side += 2) {
        _m.makeScale(1, 1, len).setPosition(side * EXH_X, EXH_Y, EXH_Z).premultiply(_m2);
        flames.setMatrixAt(fi, _m);
        flames.setColorAt(fi, _c.setRGB(s.fr, s.fg, s.fb));
        fi++;
      }
      s.ember += dt * 70;
      while (s.ember >= 1) {
        s.ember -= 1;
        const side = Math.random() < 0.5 ? -1 : 1;
        glow.emit(wx(k, side * EXH_X, EXH_Z - 0.3), y0 + EXH_Y, wz(k, side * EXH_X, EXH_Z - 0.3),
          vx * 0.6 - fx * rnd(5, 10) + rnd(-1, 1), rnd(0, 1.5), vz * 0.6 - fz * rnd(5, 10) + rnd(-1, 1),
          rnd(0.15, 0.3), rnd(0.3, 0.45), 0.08, s.fr, s.fg, s.fb, 1, -1, 3, 0);
      }
    } else s.ember = 0;
    return fi;
  }

  function updateFireworks(dt) {
    for (const f of fireworks) {
      if (f.t < 0) continue;
      f.t -= dt;
      if (f.t >= 0) continue;
      _c.setHSL(f.h, 1, 0.6);
      burst(f.x, f.y, f.z, 110, 12, 0.1, 1.5, 0.45, _c.r * 3, _c.g * 3, _c.b * 3, 5, 1.6, 0, 0.1);
      burst(f.x, f.y, f.z, 14, 6, 0.1, 1.2, 0.7, 3, 3, 3, 3, 1.6, 1, 0.1);
      f.t = -1;
    }
  }

  return {
    update(dt, karts) {
      time += dt; uTime.value = time;
      let fi = 0;
      for (const k of karts) fi = updateKart(k, dt, fi);
      flames.count = fi;
      if (fi) { flames.instanceMatrix.needsUpdate = true; flames.instanceColor.needsUpdate = true; }
      updateFireworks(dt);
      glow.update(dt);
      soft.update(dt);
      updateRings(dt);
      if (skidDirty) { skidPosAttr.needsUpdate = skidBirthAttr.needsUpdate = true; skidDirty = false; }
    },
    reset() {
      glow.clear(); soft.clear();
      skidBirth.fill(-1e4); skidBirthAttr.needsUpdate = true; skidHead = 0;
      flames.count = 0; ringCount = 0; rings.count = 0;
      for (const f of fireworks) f.t = -1;
      kstate = new WeakMap();
    },
  };
}
