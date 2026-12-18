// Reusable road builders for every course: ribbon meshes along the centerline samples, the full road set
// (buildRoad) and makeTrack, which turns a buildCenterline() result into the CONTRACT track object.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROAD_WIDTH, WALL_LIMIT } from './centerline.js';
import { SUNNY_COVE } from './themes.js';
import { asphaltTexture, curbTexture, shoulderTexture, stoneTexture, checkerTexture, bannerTexture } from './textures.js';

// Ribbon along samples [i0, i0 + count] (wrapping). strips: polylines of [lateral, dy, u] ordered so that
// across × forward is the outward face normal. v = distance along / vScale. Follows a banked/halfpipe surface
// (geo.surface, static part) so walls and kerbs sit on the raised edge.
export function ribbon(geo, i0, count, strips, vScale) {
  const { samples: S, N, ds } = geo;
  const sy = geo.surface ? geo.surfaceY : null;
  const pos = [], uv = [], idx = [];
  for (const strip of strips) {
    const P = strip.length, base = pos.length / 3;
    for (let r = 0; r <= count; r++) {
      const s = S[(i0 + r) % N], v = ((i0 + r) * ds) / vScale;
      for (const [lat, dy, u] of strip) {
        pos.push(s.pos.x + s.right.x * lat, sy ? s.pos.y + dy + sy((i0 + r) % N, lat) : s.pos.y + dy, s.pos.z + s.right.z * lat);
        uv.push(u, v);
      }
    }
    for (let r = 0; r < count; r++) for (let k = 0; k < P - 1; k++) {
      const a = base + r * P + k, b = a + P, c = a + 1, d = b + 1;
      idx.push(a, c, b, c, d, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export const mirror = (strip) => strip.map(([l, dy, u]) => [-l, dy, u]).reverse();

// Road, shoulders, bridge deck + pillars, walls, curbs, start line, grid boxes, gantry and boost pads.
export function buildRoad(scene, renderer, geo, bridge, theme = SUNNY_COVE) {
  const { samples: S, N, length, ds } = geo;
  const [b0, b1] = bridge;
  const meshes = {};
  const add = (name, mesh, { cast = false, receive = true } = {}) => {
    mesh.castShadow = cast; mesh.receiveShadow = receive; scene.add(mesh); meshes[name] = mesh; return mesh;
  };
  const tile = (unit) => length / Math.max(1, Math.round(length / unit)); // seamless v at the loop closure

  // asphalt
  const asphalt = asphaltTexture(renderer);
  add('road', new THREE.Mesh(ribbon(geo, 0, N, [[[-12, 0, 0], [12, 0, 1]]], tile(24)),
    new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.72, metalness: 0.0 })));

  // grass/sand shoulders out past the walls, skirting down under the terrain (everywhere except the bridge)
  const shoulderL = [[-23.5, -1.4, -23.5 / 8], [-19.6, -0.04, -19.6 / 8], [-12, -0.04, -12 / 8]];
  const sh = shoulderTexture(renderer);
  add('shoulders', new THREE.Mesh(ribbon(geo, b1, N - (b1 - b0), [shoulderL, mirror(shoulderL)], 8),
    new THREE.MeshStandardMaterial({ map: sh, roughness: 0.95 })));

  // bridge deck (closed box section) + pillars and cap beams down into the cove
  const deckTop = [[-19.6, -0.04, 0], [-12, -0.04, 0.2]];
  const deckSide = [[-19.6, -1.9, 0], [-19.6, -0.04, 0.1]];
  add('deck', new THREE.Mesh(ribbon(geo, b0, b1 - b0, [deckTop, mirror(deckTop), deckSide, mirror(deckSide), [[19.6, -1.9, 0], [-19.6, -1.9, 1]]], 6),
    new THREE.MeshStandardMaterial({ color: 0xf1e6cf, roughness: 0.8 })), { cast: true });
  const pillarSpots = [];
  for (let i = b0 + Math.round(14 / ds); i <= b1 - Math.round(10 / ds); i += Math.round(16 / ds)) pillarSpots.push(S[i]);
  const pillarGeo = new THREE.CylinderGeometry(1.1, 1.5, 1, 10); pillarGeo.translate(0, 0.5, 0);
  const pillars = new THREE.InstancedMesh(pillarGeo, new THREE.MeshStandardMaterial({ color: 0xe6dcc6, roughness: 0.8 }), pillarSpots.length * 2);
  const capGeo = new THREE.BoxGeometry(30, 1.2, 2.4);
  const caps = new THREE.InstancedMesh(capGeo, new THREE.MeshStandardMaterial({ color: 0xd2c3a6, roughness: 0.8 }), pillarSpots.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  pillarSpots.forEach((s, i) => {
    const h = Math.atan2(s.tangent.x, s.tangent.z);
    q.setFromAxisAngle(up, h);
    const top = s.pos.y - 2.5, bottom = -9;
    [-9, 9].forEach((lat, k) => {
      const p = s.pos.clone().addScaledVector(s.right, lat).setY(bottom);
      pillars.setMatrixAt(i * 2 + k, m.compose(p, q, sc.set(1, top - bottom, 1)));
    });
    caps.setMatrixAt(i, m.compose(s.pos.clone().setY(s.pos.y - 2.5), q, sc.set(1, 1, 1)));
  });
  add('pillars', pillars, { cast: true }); add('caps', caps, { cast: true });

  // low sandstone walls just outside wallLimit
  const WI = WALL_LIMIT + 0.4, WO = WI + 0.9, TOP = 1.05, BOT = -0.7;
  const uh = (dy) => (dy - BOT) / 1.6;
  const wallL = [
    [[-WI, TOP, uh(TOP)], [-WI, BOT, uh(BOT)]],
    [[-WO, TOP + 0.02, 0.98], [-WI, TOP, 0.99]],
    [[-WO, BOT, uh(BOT)], [-WO, TOP + 0.02, uh(TOP)]],
  ];
  const wallR = wallL.map((st) => mirror(st));
  const stone = stoneTexture(renderer);
  add('walls', new THREE.Mesh(ribbon(geo, 0, N, [...wallL, ...wallR], tile(3)),
    new THREE.MeshStandardMaterial({ map: stone, roughness: 0.7 })), { cast: true });

  // red/white curbs on both edges wherever the road bends (radius < ~95)
  const flag = new Uint8Array(N);
  const PAD = Math.round(10 / ds);
  for (let i = 0; i < N; i++) if (Math.abs(S[i].curvature) > 1 / 95) for (let k = -PAD; k <= PAD; k++) flag[(i + k + N) % N] = 1;
  const curbL = [[-13.7, -0.04, 0], [-13.15, 0.08, 0.1], [-11.45, 0.08, 0.9], [-11.2, 0.0, 1]];
  const curbGeos = [];
  let startI = flag.indexOf(0);
  if (startI < 0) startI = 0;
  for (let k = 0; k < N; k++) {
    const i = (startI + k) % N;
    if (flag[i] && !flag[(i - 1 + N) % N]) {
      let len = 0;
      while (flag[(i + len) % N] && len < N) len++;
      curbGeos.push(ribbon(geo, i, len, [curbL, mirror(curbL)], 6));
    }
  }
  if (curbGeos.length) {
    const curbMat = new THREE.MeshStandardMaterial({ map: curbTexture(renderer), roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    add('curbs', new THREE.Mesh(mergeGeometries(curbGeos), curbMat));
  }

  // chequered start/finish line + grid slot markings
  const s0 = S[0], h0 = Math.atan2(s0.tangent.x, s0.tangent.z);
  const line = new THREE.Mesh(new THREE.PlaneGeometry(24, 2.4).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: checkerTexture(renderer), roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  line.position.copy(s0.pos).y += 0.015;
  line.rotation.y = h0;
  add('startLine', line);
  const slotGeo = mergeGeometries([
    new THREE.PlaneGeometry(4, 0.3).translate(0, 1.6, 0),
    new THREE.PlaneGeometry(0.3, 2.2).translate(-1.85, 0.6, 0),
    new THREE.PlaneGeometry(0.3, 2.2).translate(1.85, 0.6, 0),
  ]).rotateX(-Math.PI / 2).rotateY(Math.PI);
  const slots = new THREE.InstancedMesh(slotGeo, new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), geo.startGrid.length);
  geo.startGrid.forEach((g, i) => {
    q.setFromAxisAngle(up, g.heading);
    slots.setMatrixAt(i, m.compose(g.position.clone().setY(g.position.y + 0.02), q, sc.set(1, 1, 1)));
  });
  add('gridSlots', slots);

  // gantry arch over the line: truss pillars, beam, title board, start lights
  const gantry = new THREE.Group();
  gantry.position.copy(s0.pos); gantry.rotation.y = h0;
  const GX = WO + 1.4;
  const trussParts = [];
  for (const sx of [-1, 1]) {
    for (const [dx, dz] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]]) trussParts.push(new THREE.BoxGeometry(0.22, 13, 0.22).translate(sx * GX + dx, 6.5, dz));
    for (let y = 1; y < 13; y += 1.6) {
      trussParts.push(new THREE.BoxGeometry(0.12, 1.75, 0.12).rotateZ(0.75).translate(sx * GX, y + 0.8, 0.6));
      trussParts.push(new THREE.BoxGeometry(0.12, 1.75, 0.12).rotateZ(-0.75).translate(sx * GX, y + 0.8, -0.6));
    }
    trussParts.push(new THREE.BoxGeometry(2.4, 0.6, 2.4).translate(sx * GX, 0.0, 0));
  }
  trussParts.push(new THREE.BoxGeometry(GX * 2 + 1.6, 0.3, 0.3).translate(0, 11.2, 0.6), new THREE.BoxGeometry(GX * 2 + 1.6, 0.3, 0.3).translate(0, 11.2, -0.6));
  trussParts.push(new THREE.BoxGeometry(GX * 2 + 1.6, 0.3, 0.3).translate(0, 12.8, 0.6), new THREE.BoxGeometry(GX * 2 + 1.6, 0.3, 0.3).translate(0, 12.8, -0.6));
  for (let x = -GX; x < GX; x += 1.6) trussParts.push(new THREE.BoxGeometry(0.1, 2.0, 0.1).rotateZ(0.7).translate(x + 0.8, 12, 0.6), new THREE.BoxGeometry(0.1, 2.0, 0.1).rotateZ(-0.7).translate(x + 0.8, 12, -0.6));
  const truss = new THREE.Mesh(mergeGeometries(trussParts), new THREE.MeshStandardMaterial({ color: 0xff4a3a, metalness: 0.1, roughness: 0.4 }));
  truss.castShadow = true;
  const banner = new THREE.MeshStandardMaterial({ map: bannerTexture(renderer, 'VIBE RACER', theme.name), emissive: 0xffffff, emissiveIntensity: 0.25, roughness: 0.5 });
  banner.emissiveMap = banner.map;
  const board = new THREE.Mesh(new THREE.BoxGeometry(30, 4.7, 0.5), banner); // one material = one draw call (thin edges show texture stripes)
  board.position.y = 15.4; board.castShadow = true;
  const lights = new THREE.Mesh(mergeGeometries([-4, -2, 0, 2, 4].map((x) => new THREE.SphereGeometry(0.45, 12, 8).translate(x, 10.3, 0.75))),
    new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff2a1a, emissiveIntensity: 2.5, roughness: 0.3 }));
  const lightBox = new THREE.Mesh(new THREE.BoxGeometry(11, 1.4, 1.2), new THREE.MeshStandardMaterial({ color: 0x111116, roughness: 0.5 }));
  lightBox.position.set(0, 10.3, 0.1);
  gantry.add(truss, board, lightBox, lights);
  scene.add(gantry);
  meshes.gantry = gantry;

  // boost pads: animated glowing chevrons
  const padMat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
    fog: true,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    vertexShader: /* glsl */`
      varying vec2 vUv;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv;
        vec4 p = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          p = instanceMatrix * p;
        #endif
        vec4 mvPosition = modelViewMatrix * p;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      varying vec2 vUv;
      uniform float uTime;
      #include <fog_pars_fragment>
      void main() {
        float fwd = 1.0 - vUv.y;
        float x = abs(vUv.x - 0.5) * 2.0;
        float c = fract(fwd * 3.0 + x * 0.55 - uTime * 1.8); // + x: chevron tips lead, pointing the way to drive
        float stripe = smoothstep(0.0, 0.07, c) * (1.0 - smoothstep(0.3, 0.4, c)) * (1.0 - smoothstep(0.78, 0.86, x));
        float border = max(smoothstep(0.86, 0.95, x), smoothstep(0.9, 0.97, abs(fwd - 0.5) * 2.0));
        vec3 glow = mix(vec3(0.15, 1.1, 1.8), vec3(2.0, 1.5, 0.3), fwd);
        vec3 col = vec3(0.02, 0.06, 0.12) + glow * stripe * 1.5 + vec3(1.6, 0.6, 0.12) * border * (0.8 + 0.4 * sin(uTime * 6.0));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const pads = new THREE.InstancedMesh(new THREE.PlaneGeometry(4, 6).rotateX(-Math.PI / 2), padMat, geo.boostPads.length);
  const e = new THREE.Euler();
  geo.boostPads.forEach((pad, i) => {
    const c = geo.getClosest(pad.position);
    q.setFromEuler(e.set(-Math.asin(c.tangent.y), pad.heading, 0, 'YXZ'));
    pads.setMatrixAt(i, m.compose(pad.position.clone().setY(c.point.y + 0.03), q, sc.set(1, 1, 1)));
  });
  add('boostPads', pads, { receive: false });

  return { meshes, padMat };
}

// The CONTRACT track object for geo = buildCenterline(def). `added` = scene children the course created (removed and
// freed by dispose). opts: update(dt, time, focusPos, stage), dispose() (extra cleanup), hazards (live array, optional).
// Route-graph courses (geo from buildRouteGraph): `routes` = one view per variant ({ curve, length, N, samples,
// getClosest, width, wallLimit, isOnRoad, startGrid, boostPads, variant, segments: Set, ranges }), `route(kart)` = the
// view of the kart's lap (kart.route, kept by race.js), `routeForLap(lap)` = variant index, `graph` = the definition.
// Single-route courses: `route()` returns the track itself, `routeForLap()` 0 and `routes` is undefined.
export function makeTrack(scene, geo, added, { update = () => {}, dispose = () => {}, hazards = [] } = {}) {
  const isOnRoad = (lateral) => Math.abs(lateral) <= ROAD_WIDTH / 2;
  const routes = geo.routes?.map((g) => ({ curve: g.curve, length: g.length, N: g.N, width: ROAD_WIDTH, wallLimit: WALL_LIMIT,
    samples: g.samples, getClosest: g.getClosest, isOnRoad, startGrid: g.startGrid, boostPads: g.boostPads, variant: g.variant,
    segments: g.segmentSet, ranges: g.ranges, geo: g, surfaced: !!g.surface }));
  const timed = (geo.routes ?? [geo]).filter((g) => g.surface?.offset); // moving road sections read the race clock
  const track = {
    curve: geo.curve,
    length: geo.length,
    width: ROAD_WIDTH,
    wallLimit: WALL_LIMIT,
    samples: geo.samples,
    getClosest: geo.getClosest, // fresh objects every call unless an `out` from closestResult() is passed
    isOnRoad,
    startGrid: geo.startGrid,
    itemBoxSpots: geo.itemBoxSpots,
    boostPads: geo.boostPads,
    surfaced: !!geo.surface,
    hazards,
    routes,
    graph: geo.graph,
    route: routes ? (k) => routes[k.route | 0] ?? routes[0] : () => track,
    routeForLap: routes ? geo.routeForLap : () => 0,
    update: timed.length ? (dt, time, focusPos, stage) => { for (const g of timed) g.clock.t = time; update(dt, time, focusPos, stage); } : update,
    // Removes and frees everything the course added: meshes, lights (+ shadow maps), textures, environment, background, fog.
    dispose() {
      const textures = new Set(), materials = new Set(), geometries = new Set();
      const collect = (v) => { if (v?.isTexture) textures.add(v); };
      for (const root of added) {
        scene.remove(root);
        root.traverse((o) => {
          if (o.geometry) geometries.add(o.geometry);
          for (const m of [o.material].flat()) if (m) materials.add(m);
          if (o.isLight) o.dispose();
          if (o.isInstancedMesh) o.dispose();
        });
      }
      for (const m of materials) {
        Object.values(m).forEach(collect);
        if (m.uniforms) Object.values(m.uniforms).forEach((u) => collect(u.value));
        m.dispose();
      }
      geometries.forEach((g) => g.dispose());
      textures.forEach((t) => t.dispose());
      dispose();
    },
  };
  return track;
}
