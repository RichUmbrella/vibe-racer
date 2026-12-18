// Indoor hall lighting driven by lap stages, reusable by indoor courses: overhead emissive light panels, one shadow-casting
// key light (overhead cool white on lap 1, the real sun on lap 3), hemisphere fill, haze fog, rotating warning beacons with
// a few real point lights that follow the focus, fake volumetric sun shafts (additive cones) under roof openings, and the
// sky (createSky) shown once the roof starts opening. Status LED colours are shared uniforms (`uniforms`) for any
// shader that wants them. Everything eases with stage.blend (0 -> 2): 0 tidy, 1 failing (amber), 2 emergency (red, open sky).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createSky, srgb } from '../../sky.js';
import { SUNNY_COVE } from '../../themes.js';

// Sky behind the roof: Sunny Cove's palette with a high sun, so shafts fall steeply through the openings.
export const OPEN_ROOF_SKY = {
  ...SUNNY_COVE,
  sky: { ...SUNNY_COVE.sky, sunDir: [-0.32, 0.86, -0.4], clouds: 30 },
  light: { ...SUNNY_COVE.light, shadowMap: 2048, shadowBox: 90 },
};

const DEFAULT_STAGE = { lap: 1, totalLaps: 3, index: 0, blend: 0, intensity: 0 };
const forced = { ...DEFAULT_STAGE };
// Debug override for screenshots: window.__forceStage = 0 | 1 | 2 (or any float) sets index and blend.
export function effectiveStage(stage) {
  const f = typeof window !== 'undefined' ? window.__forceStage : undefined;
  if (typeof f !== 'number' || !Number.isFinite(f)) return stage ?? DEFAULT_STAGE;
  forced.index = Math.round(f); forced.lap = forced.index + 1; forced.blend = f; forced.intensity = Math.min(1, f / 2);
  return forced;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
// three-way blend of colours a (stage 0), b (1), c (2) into out (linear)
const C = (hex) => srgb(hex);
function tri(out, a, b, c, k1, k2) { return out.copy(a).lerp(b, k1).lerp(c, k2); }
const tri1 = (a, b, c, k1, k2) => (a + (b - a) * k1) * (1 - k2) + c * k2;

// Shared chunk: instanced position + fog for the custom shaders below.
const VERT_HEAD = /* glsl */`
  #include <fog_pars_vertex>
  vec4 instPos(vec3 p) {
    vec4 q = vec4(p, 1.0);
    #ifdef USE_INSTANCING
      q = instanceMatrix * q;
    #endif
    return q;
  }`;
const FRAG_TAIL = /* glsl */`
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>`;
export function fogShader(params) {
  return new THREE.ShaderMaterial({ fog: true, ...params, uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...params.uniforms } });
}

// opts: { bounds: { min, max }, ceilingY, beacons: [Vector3], shafts: [{ position: Vector3 (roof opening), radius, breakAt }],
//         panelSpacing = [24, 30], theme = OPEN_ROOF_SKY }
const ALARM = new THREE.Color(1, 0.06, 0.03), ALARM_FOG = new THREE.Color(0.55, 0.04, 0.03);
export function createIndoorLighting(scene, renderer, opts) {
  const { bounds, ceilingY, beacons = [], shafts = [], theme = OPEN_ROOF_SKY } = opts;
  const [spX, spZ] = opts.panelSpacing ?? [24, 30];
  const sky = createSky(scene, renderer, theme);
  const { sun, hemi } = sky;
  const SUN_DIR = sky.palette.sunDir.clone();
  const KEY_DIR = new THREE.Vector3(0.18, 1, 0.3).normalize(); // overhead light banks, slightly raked for readable shadows
  scene.fog = new THREE.Fog(C(0x9db2cc), 120, 900);
  scene.background = C(0x1a2030);

  // Shared uniforms: status LEDs (A/B colours, blink rate, chaos 0..1), stage blend, time.
  const uniforms = {
    uTime: { value: 0 }, uBlend: { value: 0 },
    uLedA: { value: new THREE.Color() }, uLedB: { value: new THREE.Color() },
    uLedRate: { value: 1 }, uLedChaos: { value: 0 },
    uAmbient: { value: new THREE.Color(1, 1, 1) }, // tint for unlit shaders so they darken with the hall
  };

  // Overhead light panels: a grid of emissive slabs under the roof. Lap 2 some flicker and die, lap 3 a few turn red.
  const pm = [], pr = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
  for (let x = bounds.min.x + spX / 2; x < bounds.max.x; x += spX) for (let z = bounds.min.z + spZ / 2; z < bounds.max.z; z += spZ) {
    pm.push(m4.clone().makeTranslation(x, ceilingY - 4, z));
    pr.push(Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1);
  }
  const panelGeo = new THREE.BoxGeometry(14, 0.5, 3.2);
  panelGeo.setAttribute('aRand', new THREE.InstancedBufferAttribute(new Float32Array(pr), 1));
  const panels = new THREE.InstancedMesh(panelGeo, fogShader({
    uniforms,
    vertexShader: /* glsl */`
      attribute float aRand; varying float vRand; varying float vSide;
      ${VERT_HEAD}
      void main() {
        vRand = aRand; vSide = step(0.5, -normal.y);
        vec4 mvPosition = modelViewMatrix * instPos(position);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uBlend; varying float vRand; varying float vSide;
      #include <fog_pars_fragment>
      float h(float n) { return fract(sin(n) * 43758.5453); }
      void main() {
        float k1 = clamp(uBlend, 0.0, 1.0), k2 = clamp(uBlend - 1.0, 0.0, 1.0);
        float dead = step(vRand, 0.42 * k1 + 0.5 * k2);
        float flick = step(vRand, 0.68 * k1) * (1.0 - dead) * step(0.55, h(floor(uTime * 13.0) + vRand * 91.0));
        float on = (1.0 - dead) * (1.0 - 0.9 * flick) * (1.0 - k2);
        float red = step(0.84, vRand) * k2 * (0.55 + 0.45 * sin(uTime * 4.0 + vRand * 20.0));
        vec3 col = vec3(0.06, 0.065, 0.08) + vSide * (vec3(2.6, 2.8, 3.1) * on + vec3(3.2, 0.12, 0.06) * red);
        gl_FragColor = vec4(col, 1.0);
        ${FRAG_TAIL}
      }`,
  }), pm.length);
  pm.forEach((mm, i) => panels.setMatrixAt(i, mm));
  panels.frustumCulled = false; // instances span the hall
  scene.add(panels);

  // Warning beacons: dark base + dome (glow from aGlow) and rotating additive beam fans.
  const baseG = new THREE.CylinderGeometry(0.75, 0.85, 0.5, 12).translate(0, 0.25, 0);
  const domeG = new THREE.SphereGeometry(0.62, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.5, 0);
  baseG.setAttribute('aGlow', new THREE.Float32BufferAttribute(new Float32Array(baseG.attributes.position.count), 1));
  domeG.setAttribute('aGlow', new THREE.Float32BufferAttribute(new Float32Array(domeG.attributes.position.count).fill(1), 1));
  const beaconColor = { value: new THREE.Color() }, beaconOn = { value: 0 };
  const beaconMesh = new THREE.InstancedMesh(mergeGeometries([baseG, domeG]), fogShader({
    uniforms: { ...uniforms, uColor: beaconColor, uOn: beaconOn },
    vertexShader: /* glsl */`
      attribute float aGlow; varying float vGlow;
      ${VERT_HEAD}
      void main() { vGlow = aGlow; vec4 mvPosition = modelViewMatrix * instPos(position); gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uOn; uniform vec3 uAmbient; varying float vGlow;
      #include <fog_pars_fragment>
      void main() {
        vec3 col = mix(vec3(0.08, 0.085, 0.1) * uAmbient, mix(uColor * 0.25, uColor * 4.0, uOn), vGlow);
        gl_FragColor = vec4(col, 1.0);
        ${FRAG_TAIL}
      }`,
  }), Math.max(1, beacons.length));
  beaconMesh.count = beacons.length;
  beacons.forEach((b, i) => beaconMesh.setMatrixAt(i, m4.makeTranslation(b.x, b.y, b.z)));
  beaconMesh.frustumCulled = false;
  // beam: two opposite flat cones lying along +-X, tip at the beacon
  const cone = new THREE.ConeGeometry(2.6, 16, 16, 1, true).translate(0, -8, 0).rotateZ(Math.PI / 2); // tip at origin, opens toward +X
  const beamMat = fogShader({
    uniforms: { ...uniforms, uColor: beaconColor, uOn: beaconOn },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      varying float vAlong;
      ${VERT_HEAD}
      void main() { vAlong = abs(position.x) / 16.0; vec4 mvPosition = modelViewMatrix * instPos(position); gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uOn; varying float vAlong;
      #include <fog_pars_fragment>
      void main() {
        float a = (1.0 - vAlong) * (1.0 - vAlong) * uOn;
        gl_FragColor = vec4(uColor * a * 0.55, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= 1.0 - fogFactorOf();
      }`,
  });
  // additive: fade to black in fog instead of toward the fog colour
  beamMat.fragmentShader = beamMat.fragmentShader.replace('#include <fog_pars_fragment>', `#include <fog_pars_fragment>
    float fogFactorOf() {
      #ifdef USE_FOG
        return smoothstep(fogNear, fogFar, vFogDepth);
      #else
        return 0.0;
      #endif
    }`);
  const beams = new THREE.InstancedMesh(mergeGeometries([cone, cone.clone().rotateY(Math.PI)]), beamMat, Math.max(1, beacons.length));
  beams.count = beacons.length;
  beams.frustumCulled = false;
  beams.renderOrder = 10;
  scene.add(beaconMesh, beams);

  // Real lights: up to 4 point lights ride on the beacons nearest the focus (constant count: no shader recompiles).
  const points = [0, 1, 2, 3].map(() => {
    const l = new THREE.PointLight(0xffffff, 0, 70, 1.6);
    scene.add(l);
    return l;
  });

  // Sun shafts: open-ended cones from roof openings along the sun direction, brightening as each opening breaks.
  const shaftLen = (ceilingY + 4) / SUN_DIR.y;
  const shaftGeo = new THREE.CylinderGeometry(1, 1.25, 1, 20, 1, true).translate(0, -0.5, 0); // top at origin, unit length down
  shaftGeo.setAttribute('aBreak', new THREE.InstancedBufferAttribute(new Float32Array(shafts.map((s) => s.breakAt)), 1));
  const sunOn = { value: 0 };
  const shaftMesh = new THREE.InstancedMesh(shaftGeo, fogShader({
    uniforms: { ...uniforms, uSun: sunOn, uSunColor: { value: sky.palette.sunColor.clone() } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      attribute float aBreak; varying float vBreak; varying float vT; varying float vRim; varying vec3 vW;
      ${VERT_HEAD}
      void main() {
        vBreak = aBreak; vT = -position.y;
        vec4 w = instPos(position); vW = (modelMatrix * w).xyz;
        vec4 mvPosition = modelViewMatrix * w;
        vec3 n = normalize(normalMatrix * mat3(instanceMatrix) * normal);
        vRim = abs(dot(n, normalize(-mvPosition.xyz)));
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform float uBlend; uniform float uSun; uniform float uTime; uniform vec3 uSunColor;
      varying float vBreak; varying float vT; varying float vRim; varying vec3 vW;
      #include <fog_pars_fragment>
      void main() {
        float open = smoothstep(vBreak, vBreak + 0.35, uBlend);
        float dust = 0.75 + 0.25 * sin(vW.x * 0.7 + vW.y * 0.4 + uTime * 0.8) * sin(vW.z * 0.6 - uTime * 0.6);
        float a = open * uSun * pow(vRim, 2.5) * (1.0 - vT) * (0.35 + 0.65 * (1.0 - vT)) * dust;
        gl_FragColor = vec4(uSunColor * a * 0.32, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }), Math.max(1, shafts.length));
  shaftMesh.count = shafts.length;
  // +Y -> sunDir, so the geometry (running down -Y from its top) points away from the sun
  const qs = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), SUN_DIR);
  shafts.forEach((s, i) => shaftMesh.setMatrixAt(i, m4.compose(s.position, qs, sc.set(s.radius, shaftLen, s.radius))));
  shaftMesh.frustumCulled = false;
  shaftMesh.renderOrder = 11;
  scene.add(shaftMesh);

  // Stage palettes (linear): [lap 1, lap 2, lap 3]
  const PAL = {
    fog: [C(0x9db2cc), C(0x8c7a66), C(0x6e4a58)], fogNear: [120, 70, 60], fogFar: [900, 620, 700],
    bg: [C(0x1a2030), C(0x1c1612), C(0x220c10)],
    hemiSky: [C(0xe4eeff), C(0xffd6a0), C(0xbcd6ff)], hemiGround: [C(0x3c475e), C(0x3c2c20), C(0x5a1418)], hemi: [1.55, 0.95, 1.15],
    key: [C(0xeef4ff), C(0xffdcb0), sky.palette.sunColor.clone()], keyI: [1.9, 1.05, 2.9],
    ledA: [C(0x2a8cff), C(0xffa21a), C(0xff2a1a)], ledB: [C(0x2aff8a), C(0xff7a10), C(0xff0a0a)],
    beacon: [C(0xffa21a), C(0xffa21a), C(0xff1a10)],
    amb: [new THREE.Color(1, 1, 1), new THREE.Color(0.75, 0.62, 0.5), new THREE.Color(0.7, 0.4, 0.42)],
    env: [0.4, 0.25, 0.6],
  };
  const tmp = new THREE.Color(), dir = new THREE.Vector3(), snapped = new THREE.Vector3();
  const texel = (theme.light.shadowBox * 2) / theme.light.shadowMap;
  const near = beacons.map((b, i) => ({ b, i, d: 0 }));
  let beaconAngle = 0;

  function update(dt, time, focusPos, stageIn) {
    const stage = effectiveStage(stageIn);
    const b = THREE.MathUtils.clamp(stage.blend ?? 0, 0, 2), k1 = clamp01(b), k2 = clamp01(b - 1);
    uniforms.uTime.value = time; uniforms.uBlend.value = b;

    sky.update(time, null);
    const skyOn = b > 0.55;
    sky.sky.visible = skyOn; sky.clouds.visible = skyOn;
    scene.environmentIntensity = tri1(PAL.env[0], PAL.env[1], PAL.env[2], k1, k2);
    tri(scene.fog.color, PAL.fog[0], PAL.fog[1], PAL.fog[2], k1, k2);
    scene.fog.near = tri1(PAL.fogNear[0], PAL.fogNear[1], PAL.fogNear[2], k1, k2);
    scene.fog.far = tri1(PAL.fogFar[0], PAL.fogFar[1], PAL.fogFar[2], k1, k2);
    if (scene.background?.isColor) tri(scene.background, PAL.bg[0], PAL.bg[1], PAL.bg[2], k1, k2);

    tri(hemi.color, PAL.hemiSky[0], PAL.hemiSky[1], PAL.hemiSky[2], k1, k2);
    tri(hemi.groundColor, PAL.hemiGround[0], PAL.hemiGround[1], PAL.hemiGround[2], k1, k2);
    // lap 2: the fill sags whenever the failing banks flicker
    const sag = k1 * (1 - k2) * (Math.sin(time * 23) > 0.6 ? 0.18 : 0);
    hemi.intensity = tri1(PAL.hemi[0], PAL.hemi[1], PAL.hemi[2], k1, k2) * (1 - sag);
    tri(sun.color, PAL.key[0], PAL.key[1], PAL.key[2], k1, k2);
    sun.intensity = tri1(PAL.keyI[0], PAL.keyI[1], PAL.keyI[2], k1, k2) * (1 - sag);
    // red alarm wash over the whole hall: soft ~1 pulse/s on lap 2, deeper ~1.5/s on lap 3; a smooth sine, never a strobe
    const alarm = (0.45 * k1 + 0.55 * k2) * (0.5 + 0.5 * Math.sin(time * Math.PI * 2 * (1 + 0.5 * k2)));
    hemi.color.lerp(ALARM, 0.8 * alarm); hemi.groundColor.lerp(ALARM, 0.6 * alarm); hemi.intensity *= 1 + 0.8 * alarm;
    sun.color.lerp(ALARM, 0.45 * alarm);
    scene.fog.color.lerp(ALARM_FOG, 0.55 * alarm);
    dir.copy(KEY_DIR).lerp(SUN_DIR, clamp01(b - 0.6) / 1.4).normalize();
    if (focusPos) {
      snapped.set(Math.round(focusPos.x / texel) * texel, Math.round(focusPos.y / texel) * texel, Math.round(focusPos.z / texel) * texel);
      sun.target.position.copy(snapped);
      sun.position.copy(snapped).addScaledVector(dir, 320);
    }

    tri(uniforms.uLedA.value, PAL.ledA[0], PAL.ledA[1], PAL.ledA[2], k1, k2);
    tri(uniforms.uLedB.value, PAL.ledB[0], PAL.ledB[1], PAL.ledB[2], k1, k2);
    uniforms.uLedRate.value = 0.6 + 2.5 * k1 + 3 * k2;
    uniforms.uLedChaos.value = 0.25 * k1 + 0.45 * k2;
    tri(uniforms.uAmbient.value, PAL.amb[0], PAL.amb[1], PAL.amb[2], k1, k2);

    // beacons: off on lap 1, amber spin on lap 2, red and faster on lap 3
    tri(beaconColor.value, PAL.beacon[0], PAL.beacon[1], PAL.beacon[2], k1, k2);
    beaconOn.value = clamp01((b - 0.25) * 1.6);
    beaconAngle += dt * (3 + 3 * k2);
    for (let i = 0; i < beacons.length; i++) {
      const v = beacons[i];
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, beaconAngle + i * 1.7);
      beams.setMatrixAt(i, m4.compose(p.set(v.x, v.y + 0.55, v.z), q, sc.set(1, beaconOn.value > 0.01 ? 1 : 0, 1)));
    }
    beams.instanceMatrix.needsUpdate = true;
    beams.visible = beaconOn.value > 0.01;

    // point lights on the nearest beacons; lap 1 they are dim cool fill, then pulse with the beacon spin
    if (focusPos && beacons.length) {
      for (const n of near) n.d = n.b.distanceToSquared(focusPos);
      near.sort((x, y) => x.d - y.d);
    }
    points.forEach((l, j) => {
      const n = near[j];
      if (!n) { l.intensity = 0; return; }
      l.position.copy(n.b).y += 1.2;
      const pulse = 0.55 + 0.45 * Math.cos(beaconAngle + n.i * 1.7);
      l.color.copy(PAL.key[0]).lerp(beaconColor.value, clamp01(b * 1.5));
      l.intensity = (1 - k1) * 120 + clamp01(b) * pulse * (650 + 500 * k2);
    });

    sunOn.value = clamp01(b - 0.7) * (0.75 + 0.25 * k2);
    shaftMesh.visible = sunOn.value > 0.01;
    return stage;
  }

  function dispose() { sky.dispose(); }
  return { uniforms, sky, sun, hemi, panels, update, dispose, effectiveStage };
}
