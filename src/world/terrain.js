// Heightfield terrain (rolling grassy hills and strata-banded mesas, beaches, cove inlet + lagoon, lighthouse headland)
// and the stylised tropical sea.
import * as THREE from 'three';
import { fbm, noise2, smoothstep } from './noise.js';
import { SKY_GLSL, skyPalette, skyUniforms, srgb } from './sky.js';
import { SUNNY_COVE } from './themes.js';
import { detailTexture } from './textures.js';

const SIZE = 2800;
const SEG = 320;

function segDist(px, pz, ax, az, bx, bz) {
  const ex = bx - ax, ez = bz - az;
  const t = Math.max(0, Math.min(1, ((px - ax) * ex + (pz - az) * ez) / (ex * ex + ez * ez)));
  return Math.hypot(px - ax - ex * t, pz - az - ez * t);
}

// Layout features derived from the track so terrain always fits the circuit.
export function terrainLayout(track, bridge) {
  const S = track.samples;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, cx = 0, cz = 0;
  for (const s of S) {
    minX = Math.min(minX, s.pos.x); maxX = Math.max(maxX, s.pos.x);
    minZ = Math.min(minZ, s.pos.z); maxZ = Math.max(maxZ, s.pos.z);
    cx += s.pos.x; cz += s.pos.z;
  }
  cx /= S.length; cz /= S.length;
  const mid = S[(bridge[0] + bridge[1]) >> 1];
  const side = Math.sign((cx - mid.pos.x) * mid.right.x + (cz - mid.pos.z) * mid.right.z) || 1;
  const lagoon = mid.pos.clone().addScaledVector(mid.right, side * 80);
  const channelEnd = mid.pos.clone().addScaledVector(mid.right, -side * 170);
  return {
    center: new THREE.Vector2((minX + maxX) / 2, (minZ + maxZ) / 2),
    minX, maxX, minZ, maxZ,
    coastZ: (x) => minZ - 46 + (noise2(x * 0.008, 3.1) - 0.5) * 26,
    lagoon, channelEnd,
    lighthouse: new THREE.Vector3(minX + (maxX - minX) * 0.22, 0, minZ - 88),
  };
}

export function createTerrain(scene, renderer, track, bridge, theme = SUNNY_COVE) {
  const T = theme.terrain;
  const L = terrainLayout(track, bridge);
  const S = track.samples, N = S.length;
  const cell = SIZE / SEG, V = SEG + 1;
  const ox = L.center.x - SIZE / 2, oz = L.center.y - SIZE / 2;

  // --- distance to the centerline per grid vertex: coarse pass, then exact stamping near the road
  const dist = new Float32Array(V * V), near = new Int32Array(V * V);
  const STEP = 8;
  for (let iz = 0; iz < V; iz++) for (let ix = 0; ix < V; ix++) {
    const x = ox + ix * cell, z = oz + iz * cell;
    let best = Infinity, bi = 0;
    for (let i = 0; i < N; i += STEP) {
      const dx = S[i].pos.x - x, dz = S[i].pos.z - z, d = dx * dx + dz * dz;
      if (d < best) { best = d; bi = i; }
    }
    dist[iz * V + ix] = Math.sqrt(best); near[iz * V + ix] = bi;
  }
  const R = 44, rc = Math.ceil(R / cell);
  for (let i = 0; i < N; i++) {
    const p = S[i].pos;
    const cix = Math.round((p.x - ox) / cell), ciz = Math.round((p.z - oz) / cell);
    for (let iz = Math.max(0, ciz - rc); iz <= Math.min(SEG, ciz + rc); iz++) {
      for (let ix = Math.max(0, cix - rc); ix <= Math.min(SEG, cix + rc); ix++) {
        const k = iz * V + ix;
        const d = Math.hypot(ox + ix * cell - p.x, oz + iz * cell - p.z);
        if (d < dist[k]) { dist[k] = d; near[k] = i; }
      }
    }
  }

  const [b0, b1] = bridge;
  const bridgeMask = (i) => (i < b0 || i > b1) ? 0 : Math.min(1, Math.min(i - b0, b1 - i) * track.ds / 16);
  const center3 = new THREE.Vector3(L.center.x, 0, L.center.y);

  function natural(x, z, d, roadY) {
    let h = roadY - 1.2 + (fbm(x * 0.006, z * 0.006, 4) - 0.5) * 7;
    // rolling hills plus raised plateaus whose steep flanks become banded cliffs
    const mesa = smoothstep(0.5, 0.66, fbm(x * 0.0028 - 3.1, z * 0.0028 + 8.4, 3));
    h += smoothstep(26, 190, d) * (5 + T.hills * fbm(x * 0.0045 + 5.2, z * 0.0045 - 1.7, 4) + T.mesas * mesa);
    const rC = Math.hypot(x - center3.x, z - center3.z);
    h += smoothstep(520, 1150, rC) * (60 + 150 * fbm(x * 0.002, z * 0.002, 4));
    // open sea to the south, cove inlet + lagoon cutting under the bridge
    const sea = smoothstep(0, 42, L.coastZ(x) - z);
    h = h + (-12 - h) * sea;
    const chan = segDist(x, z, L.lagoon.x, L.lagoon.z, L.channelEnd.x, L.channelEnd.z);
    const lag = Math.hypot(x - L.lagoon.x, z - L.lagoon.z) - (34 + noise2(x * 0.03, z * 0.03) * 14);
    const inlet = Math.max(1 - smoothstep(14, 32, chan), 1 - smoothstep(0, 22, lag));
    h = h + (-7 - h) * inlet;
    // lighthouse headland
    const dL = Math.hypot(x - L.lighthouse.x, z - L.lighthouse.z);
    const hd = 1 - smoothstep(14, 62, dL);
    if (hd > 0) h = Math.max(h, -12 + hd * (26 + (fbm(x * 0.05, z * 0.05, 3) - 0.5) * 5));
    return h;
  }

  const heights = new Float32Array(V * V);
  for (let iz = 0; iz < V; iz++) for (let ix = 0; ix < V; ix++) {
    const k = iz * V + ix, x = ox + ix * cell, z = oz + iz * cell;
    const si = near[k], roadY = S[si].pos.y, d = dist[k];
    const w = (1 - smoothstep(24, 62, d)) * (1 - bridgeMask(si));
    heights[k] = natural(x, z, d, roadY) * (1 - w) + (roadY - 0.55) * w;
  }

  // --- mesh (PlaneGeometry rotated flat: row iz ↔ z ascending, column ix ↔ x ascending)
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  geo.translate(L.center.x, 0, L.center.y);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const ix = Math.round((pos.getX(i) - ox) / cell), iz = Math.round((pos.getZ(i) - oz) / cell);
    pos.setY(i, heights[iz * V + ix]);
  }
  geo.computeVertexNormals();
  const colors = new Float32Array(pos.count * 3), gridCol = new Float32Array(V * V * 3);
  const c = new THREE.Color();
  const sand = srgb(T.sand);
  const wetSand = srgb(T.wetSand);
  const grassA = srgb(T.grassA);
  const grassB = srgb(T.grassB);
  const meadow = srgb(T.meadow);
  const blossom = srgb(T.blossom);
  const mown = srgb(T.mown);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ix = Math.round((x - ox) / cell), iz = Math.round((z - oz) / cell);
    const d = dist[iz * V + ix];
    const n = fbm(x * 0.02, z * 0.02, 3);
    c.copy(grassA).lerp(grassB, smoothstep(0.35, 0.68, n));
    // flower meadows: lime patches with a buttercup-yellow core
    const fm = fbm(x * 0.007 + 9, z * 0.007, 3);
    c.lerp(meadow, smoothstep(0.55, 0.68, fm) * 0.8);
    c.lerp(blossom, smoothstep(0.66, 0.76, fm) * 0.45);
    c.lerp(mown, 1 - smoothstep(22, 34, d));
    c.lerp(sand, 1 - smoothstep(1.6, 4.2, y));
    c.lerp(wetSand, 1 - smoothstep(-1.5, 0.4, y));
    colors.set([c.r, c.g, c.b], i * 3);
    gridCol.set([c.r, c.g, c.b], (iz * V + ix) * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const detail = detailTexture(renderer);
  detail.repeat.set(SIZE / 7, SIZE / 7);
  const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: detail, roughness: 0.92, metalness: 0 });
  // Stylised cliff strata: crisp colour bands by world height on steep faces (per pixel, so bands stay sharp).
  const rockU = T.rock.map((h) => ({ value: srgb(h) }));
  terrainMat.onBeforeCompile = (shader) => {
    [shader.uniforms.uRock0, shader.uniforms.uRock1, shader.uniforms.uRock2] = rockU;
    shader.vertexShader = 'varying vec3 vTerrW;\nvarying float vTerrNy;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vTerrW = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vTerrNy = normalize(mat3(modelMatrix) * objectNormal).y;`);
    shader.fragmentShader = `varying vec3 vTerrW;\nvarying float vTerrNy;\nuniform vec3 uRock0, uRock1, uRock2;
      float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float tNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(tHash(i), tHash(i + vec2(1, 0)), f.x), mix(tHash(i + vec2(0, 1)), tHash(i + vec2(1, 1)), f.x), f.y); }
` + shader.fragmentShader.replace('#include <map_fragment>', `#ifdef USE_MAP
        // two scales of the detail map so its 7 m tiling never reads as a grid
        diffuseColor *= mix(texture2D(map, vMapUv), texture2D(map, vMapUv * 0.31 + vec2(0.37, 0.71)), 0.5);
      #endif`).replace('#include <color_fragment>', `#include <color_fragment>
      {
        // grass: patchy light/dark clumps at three scales, sun-dried yellow patches and cooler lush hollows
        vec2 wp = vTerrW.xz;
        float nA = tNoise(wp * 0.035), nB = tNoise(wp * 0.16 + 7.0), nC = tNoise(wp * 0.9 + 3.0);
        float nD = tNoise(wp * 0.006 + 40.0), nE = tNoise(wp * 0.013 + 21.0);
        vec3 g = diffuseColor.rgb * mix(0.7, 1.18, nA * 0.55 + nB * 0.3 + nC * 0.15);
        g = mix(g, g * vec3(1.18, 1.06, 0.5), smoothstep(0.55, 0.85, nE) * 0.7);        // sun-dried yellow fields
        g = mix(g, g * vec3(0.62, 0.84, 0.72), smoothstep(0.5, 0.82, nD) * 0.6);        // deep green hollows
        g = mix(g, g * vec3(0.78, 0.94, 0.86), smoothstep(0.55, 0.8, nB) * 0.35);       // lush clumps
        g *= 0.88 + 0.24 * smoothstep(0.75, 0.98, vTerrNy);                             // flats catch more light than banks
        diffuseColor.rgb = mix(diffuseColor.rgb, g, smoothstep(3.0, 5.0, vTerrW.y));
      }
      float steep = 1.0 - smoothstep(0.62, 0.8, vTerrNy);
      if (steep > 0.0) {
        float sy = vTerrW.y / 2.4 + sin(vTerrW.x * 0.045) * 0.7 + sin(vTerrW.z * 0.038) * 0.7;
        float hb = fract(sin(floor(sy) * 12.9898) * 43758.5453);
        vec3 rockC = hb < 0.33 ? uRock0 : (hb < 0.66 ? uRock1 : uRock2);
        rockC *= 0.8 + 0.2 * smoothstep(0.0, 0.1, fract(sy)); // dark seam at each band
        diffuseColor.rgb = mix(diffuseColor.rgb, rockC, steep);
      }`);
  };
  const terrain = new THREE.Mesh(geo, terrainMat);
  terrain.receiveShadow = true;
  scene.add(terrain);

  // --- heightfield for the water shader (depth tint + shore foam), half-float red channel
  const hData = new Uint16Array(V * V);
  for (let k = 0; k < V * V; k++) hData[k] = THREE.DataUtils.toHalfFloat(heights[k]);
  const hTex = new THREE.DataTexture(hData, V, V, THREE.RedFormat, THREE.HalfFloatType);
  hTex.magFilter = hTex.minFilter = THREE.LinearFilter;
  hTex.needsUpdate = true;

  const water = createWater(hTex, new THREE.Vector4(ox, oz, SIZE, SIZE), L.center, skyPalette(theme), theme.water);
  scene.add(water);

  function sampleGrid(arr, x, z) {
    const fx = Math.min(SEG - 1e-3, Math.max(0, (x - ox) / cell)), fz = Math.min(SEG - 1e-3, Math.max(0, (z - oz) / cell));
    const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
    const a = arr[iz * V + ix], b = arr[iz * V + ix + 1], c2 = arr[(iz + 1) * V + ix], d = arr[(iz + 1) * V + ix + 1];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c2 * (1 - tx) + d * tx) * tz;
  }

  return {
    layout: L,
    terrain, water,
    heightAt: (x, z) => sampleGrid(heights, x, z),
    distAt: (x, z) => sampleGrid(dist, x, z),
    // terrain vertex colour (linear) at the nearest grid point, for props that should match the ground
    colorAt(x, z, out) {
      const ix = Math.round(Math.min(SEG, Math.max(0, (x - ox) / cell))), iz = Math.round(Math.min(SEG, Math.max(0, (z - oz) / cell)));
      return out.fromArray(gridCol, (iz * V + ix) * 3);
    },
    update(time) { water.material.uniforms.uTime.value = time; },
  };
}

function createWater(hTex, hRect, center, pal, W) {
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uTime: { value: 0 },
    uHeight: { value: null }, uHRect: { value: hRect },
  }]);
  Object.assign(uniforms, skyUniforms(pal)); // merge() would clone; share the palette objects
  uniforms.uHeight.value = hTex; // merge() clones textures; keep the original
  uniforms.uShallow = { value: srgb(W.shallow) }; uniforms.uTurq = { value: srgb(W.turquoise) }; uniforms.uDeep = { value: srgb(W.deep) };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    fog: true,
    vertexShader: /* glsl */`
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vWorld;
      uniform float uTime; uniform sampler2D uHeight; uniform vec4 uHRect; uniform vec3 uShallow, uTurq, uDeep;
      ${SKY_GLSL}
      #include <fog_pars_fragment>
      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
      }
      // sum of directional waves: returns (dh/dx, dh/dz)
      vec2 waves(vec2 p, float t) {
        vec2 g = vec2(0.0);
        const int NW = 6;
        for (int i = 0; i < NW; i++) {
          float fi = float(i);
          float ang = fi * 2.399 + 0.6;
          vec2 dir = vec2(cos(ang), sin(ang));
          float freq = 0.07 * pow(1.55, fi);
          float amp = 0.38 / pow(1.6, fi);
          float ph = dot(dir, p) * freq + t * (1.2 + fi * 0.35);
          g += dir * cos(ph) * freq * amp;
        }
        return g;
      }
      void main() {
        vec2 p = vWorld.xz;
        float camDist = length(cameraPosition - vWorld);
        float fade = 1.0 / (1.0 + camDist * 0.006);
        vec2 g = waves(p, uTime);
        float e = 0.6;
        vec2 q = p * 0.35 + vec2(uTime * 0.25, -uTime * 0.18);
        g += vec2(vnoise(q + vec2(e, 0.0)) - vnoise(q - vec2(e, 0.0)), vnoise(q + vec2(0.0, e)) - vnoise(q - vec2(0.0, e))) * 0.45;
        vec3 n = normalize(vec3(-g.x * fade, 1.0, -g.y * fade));
        vec3 v = normalize(cameraPosition - vWorld);
        vec3 r = reflect(-v, n); r.y = abs(r.y);
        float fres = 0.02 + 0.98 * pow(clamp(1.0 - dot(n, v), 0.0, 1.0), 5.0);
        vec3 refl = skyGradient(r);
        float sd = max(dot(r, uSunDir), 0.0);
        vec3 spec = uSunColor * (pow(sd, 700.0) * 30.0 + pow(sd, 60.0) * 0.6);

        vec2 huv = (p - uHRect.xy) / uHRect.zw;
        float ground = texture2D(uHeight, huv).r;
        bool inside = huv.x > 0.0 && huv.x < 1.0 && huv.y > 0.0 && huv.y < 1.0;
        float depth = inside ? max(-ground, 0.0) : 14.0;
        // tropical palette: pale lagoon turquoise -> turquoise -> deep ocean blue
        vec3 body = mix(uShallow, uTurq, smoothstep(0.0, 2.8, depth));
        body = mix(body, uDeep, smoothstep(3.5, 12.0, depth));
        // stylised caustic web in the shallows
        float cw = vnoise(p * 0.45 + vec2(uTime * 0.25, uTime * 0.1)) + vnoise(p * 0.7 - vec2(uTime * 0.15, uTime * 0.3));
        float caustic = pow(max(1.0 - abs(cw - 1.0), 0.0), 10.0) * (1.0 - smoothstep(0.5, 4.5, depth)) * fade;
        body += vec3(0.5, 0.6, 0.55) * caustic;
        vec3 col = mix(body, refl, fres * 0.65) + spec;
        // twinkling sun glints (product of two noises gives sparse dots), faded out with distance to avoid shimmer
        vec2 sp = p * 1.4;
        float sn = vnoise(sp + vec2(uTime * 0.7, uTime * 0.4)) * vnoise(sp * 1.7 + vec2(3.1, -uTime * 0.6));
        float glint = smoothstep(0.5, 0.58, sn) * (0.35 + 3.0 * pow(sd, 6.0)) / (1.0 + camDist * 0.012);
        col += vec3(1.0, 0.98, 0.9) * glint * 2.5;
        // crisp cartoon foam: a solid rim at the waterline plus lines rolling in toward the beach
        float foamN = vnoise(p * 0.3 + uTime * 0.2);
        float band = fract(depth * 0.85 - uTime * 0.32 + foamN * 0.6);
        float line = smoothstep(0.0, 0.05, band) * (1.0 - smoothstep(0.12, 0.18, band)) * (1.0 - smoothstep(0.4, 2.6, depth));
        float rim = 1.0 - smoothstep(0.15, 0.32, depth + (foamN - 0.5) * 0.35);
        col = mix(col, vec3(1.0), clamp(max(line * 0.85, rim), 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const geo = new THREE.PlaneGeometry(14000, 14000);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(center.x, 0, center.y);
  mesh.receiveShadow = false;
  return mesh;
}
