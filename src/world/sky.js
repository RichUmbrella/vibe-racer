// Sunny late-morning sky dome (saturated gradient, sun glow, wispy high cloud), instanced puffy cumulus,
// pale-blue fog, warm sun with soft shadows following the player, sky/grass hemisphere fill and a PMREM environment.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, noise2 } from './noise.js';
import { SUNNY_COVE } from './themes.js';

export const srgb = (hex) => new THREE.Color().setHex(hex, THREE.SRGBColorSpace);

// Linear-space palette from a theme, shared by sky, fog and water so the horizon blends seamlessly.
export function skyPalette(theme = SUNNY_COVE) {
  const k = theme.sky;
  return {
    horizon: srgb(k.horizon), mid: srgb(k.mid), zenith: srgb(k.zenith),
    sunColor: srgb(k.sunColor), sunDir: new THREE.Vector3(...k.sunDir).normalize(),
  };
}

// Uniform block consumed by SKY_GLSL.
export const skyUniforms = (pal) => ({
  uHorizon: { value: pal.horizon }, uMid: { value: pal.mid }, uZenith: { value: pal.zenith },
  uSunDir: { value: pal.sunDir }, uSunColor: { value: pal.sunColor },
});

// GLSL: skyGradient(dir) using uniforms uHorizon/uMid/uZenith/uSunDir/uSunColor; reused by the water shader.
export const SKY_GLSL = /* glsl */`
uniform vec3 uHorizon; uniform vec3 uMid; uniform vec3 uZenith; uniform vec3 uSunDir; uniform vec3 uSunColor;
vec3 skyGradient(vec3 dir) {
  float y = dir.y;
  vec3 c = mix(uHorizon, uMid, smoothstep(0.0, 0.22, y));
  c = mix(c, uZenith, smoothstep(0.18, 0.85, y));
  c = mix(c, uHorizon * 0.92, smoothstep(0.0, -0.2, y));
  float s = max(dot(dir, uSunDir), 0.0);
  c += uSunColor * (pow(s, 8.0) * 0.18 + pow(s, 64.0) * 0.5);
  return c;
}`;

const NOISE_GLSL = /* glsl */`
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += vnoise(p) * a; p = p * 2.02 + 7.1; a *= 0.5; } return s; }`;

function skyMaterial(pal, sunDisc, wisps) {
  return new THREE.ShaderMaterial({
    uniforms: { ...skyUniforms(pal), uTime: { value: 0 }, uSunDisc: { value: sunDisc }, uWisps: { value: wisps } },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = p.xyww; // pinned to the far plane, centred on the camera
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vDir;
      uniform float uTime; uniform float uSunDisc; uniform float uWisps;
      ${SKY_GLSL}
      ${NOISE_GLSL}
      void main() {
        vec3 dir = normalize(vDir);
        vec3 c = skyGradient(dir);
        float s = max(dot(dir, uSunDir), 0.0);
        c += uSunColor * smoothstep(0.9993, 0.9997, s) * 10.0 * uSunDisc;
        if (dir.y > 0.02) {
          // thin wispy high cloud streaks, kept faint so the instanced cumulus read as the main clouds
          vec2 uv = dir.xz / (dir.y + 0.15);
          float n = fbm(uv * vec2(0.9, 2.6) + vec2(uTime * 0.003, 0.0));
          float cloud = smoothstep(0.56, 0.8, n) * smoothstep(0.02, 0.2, dir.y);
          c = mix(c, vec3(1.0, 1.0, 1.02), cloud * uWisps);
        }
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
}

// One cumulus: overlapping smooth blobs with a flattened base, vertex-shaded white top to blue-grey belly.
// Cumulus: a wide base layer of puffs, a smaller middle layer and a couple of crown puffs. Each puff is lumpy
// (cauliflower bumps from noise); the base is flattened. Colour: grey-blue flat underside, bright crown, shaded folds.
function cloudGeometry(rand) {
  const puffs = [], seed = rand() * 100;
  const layer = (n, spanX, spanZ, y, r0, r1) => {
    for (let k = 0; k < n; k++) {
      const t = n === 1 ? 0 : k / (n - 1) - 0.5;
      puffs.push([t * spanX + (rand() - 0.5) * 0.35, y + rand() * 0.15, (rand() - 0.5) * spanZ, r0 + (1 - Math.abs(t) * 1.4) * (r1 - r0) + rand() * 0.08]);
    }
  };
  layer(7 + Math.floor(rand() * 3), 2.6, 0.9, 0.15, 0.3, 0.55);
  layer(4 + Math.floor(rand() * 2), 1.6, 0.6, 0.55, 0.3, 0.5);
  layer(1 + Math.floor(rand() * 2), 0.7, 0.3, 0.95, 0.28, 0.4);
  const v = new THREE.Vector3();
  const blobs = puffs.map(([x, y, z, r], i) => {
    const g = new THREE.IcosahedronGeometry(r, 3);
    const p = g.attributes.position;
    for (let j = 0; j < p.count; j++) {
      v.fromBufferAttribute(p, j).divideScalar(r);
      const bump = noise2(v.x * 3.1 + i * 7 + seed, v.y * 3.1 + v.z * 2.3) * 0.22 + noise2(v.x * 7 + i, v.z * 7 + v.y * 5 - seed) * 0.08;
      v.multiplyScalar(r * (0.9 + bump)).add(new THREE.Vector3(x, y, z));
      p.setXYZ(j, v.x, v.y, v.z);
    }
    return g;
  });
  const g = mergeGeometries(blobs);
  const p = g.attributes.position, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (y < 0.05) p.setY(i, 0.05 + (y - 0.05) * 0.2); // flat base
    const k = THREE.MathUtils.smoothstep(p.getY(i), 0.0, 1.2);
    const fold = 0.88 + 0.12 * THREE.MathUtils.smoothstep(Math.hypot(p.getX(i) / 1.6, p.getZ(i) / 0.6, (p.getY(i) - 0.4) / 0.8), 0.4, 1.0); // inner folds shaded
    col[i * 3] = (0.68 + 0.32 * k) * fold; col[i * 3 + 1] = (0.76 + 0.24 * k) * fold; col[i * 3 + 2] = (0.9 + 0.1 * k) * fold;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export function createSky(scene, renderer, theme = SUNNY_COVE) {
  const pal = skyPalette(theme), L = theme.light;
  const SUN_DIR = pal.sunDir;
  const geo = new THREE.SphereGeometry(1, 48, 24);
  const sky = new THREE.Mesh(geo, skyMaterial(pal, 1, theme.sky.wisps));
  sky.frustumCulled = false;
  sky.renderOrder = -1000;
  scene.add(sky);

  scene.background = pal.horizon.clone();
  scene.fog = new THREE.Fog(pal.horizon.clone(), theme.fog.near, theme.fog.far);

  // Puffy clouds: three cumulus shapes, varied per instance by non-uniform stretch and yaw; the group drifts round slowly.
  const rand = mulberry32(77);
  const CLOUDS = theme.sky.clouds, VARIANTS = 3;
  const cloudMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1, metalness: 0, emissive: srgb(theme.sky.cloudShade), emissiveIntensity: 0.55,
  });
  const clouds = new THREE.Group();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  for (let v = 0; v < VARIANTS; v++) {
    const n = Math.ceil((CLOUDS - v) / VARIANTS);
    const mesh = new THREE.InstancedMesh(cloudGeometry(rand), cloudMat, n);
    for (let i = 0; i < n; i++) {
      const a = rand() * Math.PI * 2, r = 650 + rand() * 1100, sc = 34 + rand() * 46;
      q.setFromAxisAngle(up, rand() * Math.PI * 2);
      m.compose(p.set(Math.cos(a) * r, 190 + rand() * 260, Math.sin(a) * r), q, s.set(sc * (0.8 + rand() * 0.7), sc * (0.6 + rand() * 0.5), sc * (0.7 + rand() * 0.5)));
      mesh.setMatrixAt(i, m);
    }
    mesh.frustumCulled = false; // group rotates; instances span the whole sky
    clouds.add(mesh);
  }
  scene.add(clouds);

  // Environment from the sky without the hot sun disc (keeps reflections soft).
  const envScene = new THREE.Scene();
  const envSky = new THREE.Mesh(geo, skyMaterial(pal, 0, theme.sky.wisps));
  envSky.frustumCulled = false;
  envScene.add(envSky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(envScene, 0.02);
  pmrem.dispose();
  envSky.material.dispose();
  scene.environment = envRT.texture;
  scene.environmentIntensity = L.env;

  const hemi = new THREE.HemisphereLight(srgb(L.hemiSky), srgb(L.hemiGround), L.hemi);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(pal.sunColor.clone(), L.sun);
  sun.castShadow = true;
  const MAP = L.shadowMap, BOX = L.shadowBox;
  sun.shadow.mapSize.set(MAP, MAP);
  const sc = sun.shadow.camera;
  sc.left = -BOX; sc.right = BOX; sc.top = BOX; sc.bottom = -BOX; sc.near = 1; sc.far = 650;
  sc.updateProjectionMatrix();
  sun.shadow.bias = -0.00025;
  sun.shadow.normalBias = 0.035;
  sun.shadow.radius = 2.5;
  scene.add(sun, sun.target);

  const texel = (BOX * 2) / MAP;
  const snapped = new THREE.Vector3();
  function update(time, focusPos) {
    sky.material.uniforms.uTime.value = time;
    clouds.rotation.y = time * 0.0025;
    if (focusPos) {
      // snap to shadow texels to avoid shimmering edges while moving
      snapped.set(Math.round(focusPos.x / texel) * texel, Math.round(focusPos.y / texel) * texel, Math.round(focusPos.z / texel) * texel);
      sun.target.position.copy(snapped);
      sun.position.copy(snapped).addScaledVector(SUN_DIR, 320);
    }
  }
  // Removes the scene-wide state createSky set; meshes and lights are disposed by the track's generic teardown.
  function dispose() {
    envRT.dispose();
    if (scene.environment === envRT.texture) scene.environment = null;
    scene.background = null;
    scene.fog = null;
  }
  return { sky, sun, hemi, clouds, palette: pal, update, dispose };
}
