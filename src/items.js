// Item boxes ("usage reset" terminal windows), item roulette/use, projectiles, slicks, shields and storm strikes.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MAX_TOKENS } from './data.js';
import { closestResult } from './world/centerline.js';
import { followRoute, routeState } from './world/routes.js';

const ITEM_IDS = ['turbo', 'bolt', 'seeker', 'slick', 'shield', 'storm', 'forkbomb', 'hallucination', 'injection', 'firewall', 'blocker', 'sudo', 'autocomplete', 'cachehit', 'gc'];
const PICK_DIST = 2.2, ROULETTE = 1.4, BOX_RESPAWN = 3, BOX_SHATTER = 0.18, BOX_POP = 0.45;
const MAX_SLICKS = 20, BUBBLES = 5, SHIELD_TIME = 8, SHIELD_POP = 0.28;
const BOLT_R = 0.7, SEEKER_R = 0.6, SLICK_R = 1.1, TRAIL_N = 22;
const SWARM_N = 24, SWARM_MAX = 2, SWARM_HIST = 64, SWIRL_T = 1, BURST_T = 0.45;
const MAX_FAKES = 8, FAKE_LIFE = 20, MAX_WALLS = 6, WALL_W = 7, WALL_H = 2.4, WALL_LIFE = 12, GC_R = 40, GC_PROJ_R = 25;

// place weighting: f = 0 leader .. 1 last
function rollItem(place, count) {
  const f = count > 1 ? Math.min(1, Math.max(0, (place - 1) / (count - 1))) : 0;
  const w = [1 + 3 * f, 3 - 2 * f, 0.3 + 2.7 * f, 3 - 2.5 * f, 3 - 2.4 * f, f > 0.4 ? 2.2 * (f - 0.4) / 0.6 : 0,
    0.4 + 2 * f, 2.5 - 2 * f, 0.4 + 1.6 * f, 2 - 1.5 * f, f > 0.55 ? 1.6 * (f - 0.55) / 0.45 : 0,
    f > 0.6 ? 2 * (f - 0.6) / 0.4 : 0, f > 0.5 ? 2 * (f - 0.5) / 0.5 : 0, 1 + f, 1.5 - 0.5 * f];
  let r = Math.random() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < w.length; i++) { r -= w[i]; if (r <= 0) return ITEM_IDS[i]; }
  return 'turbo';
}

const HUE_GLSL = /* glsl */`vec3 hue(float h){ return clamp(abs(mod(h*6.0+vec3(0.0,4.0,2.0),6.0)-3.0)-1.0,0.0,1.0); }`;

// temps (no allocation in update loops)
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3();
const _p = new THREE.Vector3(), _d = new THREE.Vector3(), _d2 = new THREE.Vector3();
const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);
// three's uuids draw from Math.random, which the seeded regression race (tools/test/localhost_regression.mjs) replays.
// Detailed meshes build from many temporary objects, so they run on a private generator and then draw exactly `burn`
// values (what the original single-object build used) to leave the race's random sequence untouched.
let isoSeed = 0x2545f491;
function isolated(burn, build) {
  const real = Math.random;
  Math.random = () => (isoSeed = (Math.imul(isoSeed, 1664525) + 1013904223) >>> 0) / 4294967296;
  try { return build(); } finally { Math.random = real; for (let i = 0; i < burn; i++) real(); }
}
const _cSeek = closestResult(), _cGround = closestResult(), _cSwarm = closestResult();

export function createItemSystem({ scene, track, karts, bus }) {
  const uTime = { value: 0 };
  const owned = []; // every object added to the scene
  const disposables = [];
  const add = (o) => { scene.add(o); owned.push(o); return o; };
  const keep = (x) => { disposables.push(x); return x; };
  const hazards = [];
  let time = 0;

  // ---------- item boxes: "usage reset" pickups: a glass terminal window (window dots, refilling usage meter) around a spinning refresh arrow ----------
  const spots = track.itemBoxSpots || [];
  const viewOf = (k) => (track.route ? track.route(k) : track); // the route variant of k's lap (kart.trackIndex indexes it)
  const nBox = spots.length;
  const shellGeo = keep(isolated(8, () => new RoundedBoxGeometry(1.5, 1.5, 1.5, 5, 0.3)));
  const boxAttr = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, nBox) * 2), 2);
  boxAttr.setUsage(THREE.DynamicDrawUsage);
  shellGeo.setAttribute('aBox', boxAttr);
  const shellMat = keep(new THREE.ShaderMaterial({
    uniforms: { uTime },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      attribute vec2 aBox; varying vec3 vN; varying vec3 vView; varying vec3 vLocal; varying vec3 vLN; varying vec2 vBox;
      void main(){
        mat4 m = modelMatrix * instanceMatrix;
        vec4 wp = m * vec4(position, 1.0);
        vN = normalize(mat3(m) * normal); vView = cameraPosition - wp.xyz; vLocal = position; vLN = normal; vBox = aBox;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; varying vec3 vN; varying vec3 vView; varying vec3 vLocal; varying vec3 vLN; varying vec2 vBox;
      ${HUE_GLSL}
      void main(){
        vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
        vec3 v = normalize(vView);
        float fr = pow(max(1.0 - abs(dot(n, v)), 0.0), 2.0);
        vec3 a = abs(vLN);
        vec2 uv = (a.x > a.y && a.x > a.z ? vLocal.zy : (a.y > a.z ? vLocal.xz : vLocal.xy)) / 0.75; // -1..1 across the face
        float edge = smoothstep(0.84, 0.97, max(abs(uv.x), abs(uv.y)));
        float bev = 1.0 - smoothstep(0.9, 0.995, max(a.x, max(a.y, a.z)));                         // the rounded bevels catch light
        vec3 irid = hue(fr * 0.9 + dot(vLocal, vec3(0.35, 0.5, 0.25)) + uTime * 0.08 + vBox.x);      // soap-film tint at grazing angles
        vec3 col = mix(vec3(0.03, 0.06, 0.15), vec3(0.1, 0.2, 0.38), uv.y * 0.5 + 0.5);             // deep glass, lighter toward the top
        col += mix(vec3(0.4, 0.8, 1.6), irid * 1.8, 0.4) * fr + vec3(0.6, 1.4, 2.4) * edge + vec3(1.5, 1.9, 2.5) * bev * (0.5 + 0.7 * fr);
        float spec = pow(max(dot(reflect(-v, n), normalize(vec3(0.35, 1.0, 0.25))), 0.0), 48.0);   // sun glint
        float sweep = fract(uTime * 0.3 + vBox.x * 0.21) * 5.0 - 2.0;                               // a glint band that slides across every face
        float glint = exp(-pow((uv.x + uv.y) * 0.5 - sweep, 2.0) * 50.0);
        col += vec3(3.0, 3.0, 2.8) * spec + vec3(1.8, 2.0, 2.2) * glint * 0.7;
        float alpha = 0.26 + 0.6 * fr + 0.6 * edge + 0.45 * bev + spec + 0.4 * glint;
        if (a.y < max(a.x, a.z)) { // side faces: window chrome
          float bar = step(0.6, uv.y) * step(uv.y, 0.86) * step(abs(uv.x), 0.86);
          col = mix(col, vec3(0.16, 0.18, 0.28), bar * 0.85); alpha = max(alpha, bar * 0.85);
          for (int i = 0; i < 3; i++) {
            float d = 1.0 - smoothstep(0.055, 0.08, length(uv - vec2(-0.68 + float(i) * 0.19, 0.73)));
            vec3 dc = i == 0 ? vec3(2.2, 0.45, 0.4) : (i == 1 ? vec3(2.2, 1.6, 0.3) : vec3(0.4, 2.0, 0.55));
            col = mix(col, dc, d); alpha = max(alpha, d);
          }
          // usage meter: refills to 100% on a loop, red when low, green when full
          float f = fract(uTime * 0.4 + vBox.x * 0.16);
          vec2 mu = vec2(uv.x, uv.y + 0.64);
          float frame = step(abs(mu.x), 0.7) * step(abs(mu.y), 0.12);
          float fill = step(abs(mu.x), 0.62) * step(abs(mu.y), 0.06) * step((mu.x + 0.62) / 1.24, f);
          col = mix(col, vec3(0.1, 0.12, 0.18), frame * 0.85);
          col = mix(col, mix(vec3(2.2, 0.5, 0.4), vec3(0.4, 2.3, 0.8), smoothstep(0.25, 0.8, f)), fill);
          alpha = max(alpha, frame * 0.9);
        }
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0) * vBox.y);
      }`,
  }));
  const shells = add(new THREE.InstancedMesh(shellGeo, shellMat, Math.max(1, nBox)));
  const coreGeo = keep(isolated(12, () => mergeGeometries([ // refresh glyph: a chunky 3/4 ring with a rounded tail and a fat arrowhead
    new THREE.TorusGeometry(0.4, 0.105, 14, 44, Math.PI * 1.5),
    new THREE.SphereGeometry(0.105, 14, 10).translate(0.4, 0, 0),
    new THREE.ConeGeometry(0.25, 0.38, 20).rotateZ(-Math.PI / 2).translate(0.1, -0.4, 0),
  ])));
  const coreAttr = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, nBox)), 1);
  coreGeo.setAttribute('aPhase', coreAttr);
  const coreMat = keep(new THREE.ShaderMaterial({
    uniforms: { uTime },
    vertexShader: /* glsl */`
      attribute float aPhase; varying vec3 vP; varying vec3 vN; varying vec3 vView; varying float vPh;
      void main(){
        mat4 m = modelMatrix * instanceMatrix; vec4 wp = m * vec4(position, 1.0);
        vP = position; vN = normalize(mat3(m) * normal); vView = cameraPosition - wp.xyz; vPh = aPhase;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; varying vec3 vP; varying vec3 vN; varying vec3 vView; varying float vPh;
      void main(){
        float ang = atan(vP.y, vP.x);                                       // sweeps along the arrow
        float sweep = fract(ang / 6.2832 - uTime * 1.2 + vPh);
        vec3 col = mix(vec3(0.3, 1.6, 2.3), vec3(0.45, 2.3, 0.9), smoothstep(0.0, 1.0, sweep)) * 1.2;
        col += vec3(2.2, 2.0, 1.6) * pow(abs(dot(normalize(vN), normalize(vView))), 5.0);
        gl_FragColor = vec4(col, 1.0);
      }`,
  }));
  const cores = add(new THREE.InstancedMesh(coreGeo, coreMat, Math.max(1, nBox)));
  shells.count = cores.count = nBox;
  shells.frustumCulled = cores.frustumCulled = false;
  shells.renderOrder = 2;
  const boxes = spots.map((spot, i) => {
    const phase = Math.random() * 6.28;
    boxAttr.setX(i, phase); coreAttr.setX(i, phase);
    return { spot, phase, state: 'live', t: BOX_POP }; // live | shatter | gone
  });

  function updateBoxes(dt) {
    for (let i = 0; i < nBox; i++) {
      const b = boxes[i];
      b.t += dt;
      if (b.state === 'live') {
        for (const k of karts) {
          const dx = k.position.x - b.spot.x, dz = k.position.z - b.spot.z;
          if (dx * dx + dz * dz < PICK_DIST * PICK_DIST && Math.abs(k.position.y - b.spot.y) < 4) {
            b.state = 'shatter'; b.t = 0;
            bus.emit('item-box', { kart: k, position: _p.set(b.spot.x, b.spot.y + 1.3, b.spot.z).clone() });
            if (k.item == null && !k.itemRolling) { k.itemRolling = true; state(k).roll = ROULETTE; }
            break;
          }
        }
      } else if (b.state === 'shatter' && b.t > BOX_SHATTER) { b.state = 'gone'; b.t = 0; }
      else if (b.state === 'gone' && b.t > BOX_RESPAWN) { b.state = 'live'; b.t = 0; }

      let shellS = 1, coreS = 1, alpha = 1;
      if (b.state === 'live' && b.t < BOX_POP) { // easeOutBack scale-in pop
        const x = b.t / BOX_POP - 1; shellS = coreS = 1 + 3.2 * x * x * x + 2.2 * x * x;
      } else if (b.state === 'shatter') { const x = b.t / BOX_SHATTER; shellS = 1 + 0.8 * x; coreS = 1 - x; alpha = 1 - x; }
      else if (b.state === 'gone') { shells.setMatrixAt(i, ZERO_M); cores.setMatrixAt(i, ZERO_M); continue; }
      _p.set(b.spot.x, b.spot.y + 1.3 + Math.sin(time * 2.2 + b.phase) * 0.22, b.spot.z);
      _q.setFromEuler(_e.set(0.22 * Math.sin(time + b.phase), time * 1.3 + b.phase, 0.18));
      shells.setMatrixAt(i, _m.compose(_p, _q, _s.setScalar(shellS)));
      _q.setFromEuler(_e.set(0.22 * Math.sin(time + b.phase), time * 1.3 + b.phase, time * 3 + b.phase)); // facing out of the window, spinning like a refresh icon
      cores.setMatrixAt(i, _m.compose(_p, _q, _s.setScalar(coreS * (1 + 0.12 * Math.sin(time * 6 + b.phase)))));
      boxAttr.setY(i, alpha);
    }
    if (nBox) { shells.instanceMatrix.needsUpdate = cores.instanceMatrix.needsUpdate = boxAttr.needsUpdate = true; }
  }

  // ---------- tokens (coins): instanced glossy gold discs with a "{ }" emblem ----------
  const smp = track.samples || [];
  const NS = smp.length, segLen = NS ? (track.length || NS * 0.75) / NS : 0.75;
  const boxIdx = spots.map((p) => track.getClosest(p).index);
  const nearBox = (i) => boxIdx.some((b) => { const d = Math.abs(i - b); return Math.min(d, NS - d) * segLen < 22; });
  const tokenSpots = [];
  for (let line = 0; NS && line < 10; line++) {
    let i = Math.floor(NS * (0.06 + 0.88 * (line + Math.random() * 0.5) / 10)); // stay off the start grid
    for (let tries = 0; tries < 8 && nearBox(i); tries++) i = (i + Math.round(24 / segLen)) % NS;
    const n = 3 + (line % 3), lat = (Math.random() * 2 - 1) * 6;
    if (smp[i].shared === false) continue; // route-graph course: only on segments every lap drives
    for (let j = 0; j < n; j++) {
      const s = smp[(i + Math.round((j * 5) / segLen)) % NS];
      tokenSpots.push(s.pos.clone().addScaledVector(s.right, lat).setY(s.pos.y + 1.1));
    }
  }
  for (const p of track.tokenSpots ?? []) tokenSpots.push(p.clone()); // optional course hook: hand-placed token lines
  const SCATTER_N = 24, TOKEN_R = 2, TOKEN_RESPAWN = 10, SCATTER_LIFE = 6;
  // face art and a matching height map: sunburst field, inner ring and embossed "{ }"
  const coinCanvas = (bump) => {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d');
    if (bump) { g.fillStyle = '#000'; g.fillRect(0, 0, 256, 256); } else {
      const gr = g.createRadialGradient(92, 80, 10, 128, 128, 130);
      gr.addColorStop(0, '#fff8cc'); gr.addColorStop(0.4, '#ffd23a'); gr.addColorStop(1, '#c08000');
      g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
    }
    for (let k = 0; k < 24; k++) { // sunburst rays
      g.fillStyle = bump ? (k % 2 ? '#202020' : '#000') : (k % 2 ? 'rgba(255,240,170,0.28)' : 'rgba(150,90,0,0.18)');
      g.beginPath(); g.moveTo(128, 128); g.arc(128, 128, 104, (k / 24) * Math.PI * 2, ((k + 1) / 24) * Math.PI * 2); g.fill();
    }
    g.lineWidth = 9; g.strokeStyle = bump ? '#9a9a9a' : '#a86f00'; g.beginPath(); g.arc(128, 128, 106, 0, Math.PI * 2); g.stroke();
    g.font = 'bold 112px ui-monospace, Menlo, Consolas, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    if (bump) { g.fillStyle = '#fff'; g.fillText('{ }', 128, 132); } else {
      g.fillStyle = '#7a4a00'; g.fillText('{ }', 133, 139);   // emboss: shadow down-right, highlight up-left, face on top
      g.fillStyle = '#fffbe8'; g.fillText('{ }', 124, 127);
      g.fillStyle = '#ffd84a'; g.fillText('{ }', 128, 132);
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = bump ? THREE.NoColorSpace : THREE.SRGBColorSpace; t.anisotropy = 4;
    return keep(t);
  };
  const [tokenTex, tokenBump] = isolated(8, () => [coinCanvas(false), coinCanvas(true)]);
  // bevelled coin round the z axis: reeded edge + raised lip (rim material), two slightly domed faces (face material)
  const tokenGeo = keep(isolated(4, () => {
    const prof = [[0.46, -0.045], [0.5, -0.1], [0.575, -0.1], [0.62, -0.062], [0.62, 0.062], [0.575, 0.1], [0.5, 0.1], [0.46, 0.045]].map(([r, y]) => new THREE.Vector2(r, y));
    const edge = new THREE.LatheGeometry(prof, 64), ep = edge.attributes.position;
    for (let i = 0; i < ep.count; i++) { // reeding: alternate lathe columns push the outer wall in and out
      const x = ep.getX(i), z = ep.getZ(i), r = Math.hypot(x, z);
      if (r > 0.6) { const f = 1 + (Math.round((Math.atan2(z, x) / (Math.PI * 2)) * 64) % 2 ? 0.018 : -0.018); ep.setX(i, x * f); ep.setZ(i, z * f); }
    }
    edge.computeVertexNormals();
    const face = (sd) => {
      const f = new THREE.CircleGeometry(0.47, 48, 0, Math.PI * 2), fp = f.attributes.position;
      for (let i = 0; i < fp.count; i++) fp.setZ(i, 0.03 * (1 - (fp.getX(i) ** 2 + fp.getY(i) ** 2) / 0.47 ** 2)); // gentle dome
      f.computeVertexNormals();
      return f.rotateX(-sd * Math.PI / 2).translate(0, sd * 0.045, 0);
    };
    return mergeGeometries([edge, face(1), face(-1)], true).rotateX(Math.PI / 2); // groups 0/1/2 -> rim, face, face
  }));
  const rimMat = keep(new THREE.MeshStandardMaterial({ color: 0xffc21a, metalness: 1, roughness: 0.2, emissive: 0x6a4300, emissiveIntensity: 0.6, side: THREE.DoubleSide }));
  const faceMat = keep(new THREE.MeshStandardMaterial({ map: tokenTex, bumpMap: tokenBump, bumpScale: 2.5, metalness: 0.85, roughness: 0.25, emissive: 0xffffff, emissiveMap: tokenTex, emissiveIntensity: 0.3 }));
  const nTok = tokenSpots.length + SCATTER_N;
  const tokenMesh = add(new THREE.InstancedMesh(tokenGeo, [rimMat, faceMat, faceMat], nTok));
  tokenMesh.frustumCulled = false; tokenMesh.castShadow = true;
  const tokens = tokenSpots.map((pos) => ({ pos, phase: Math.random() * 6.28, live: true, t: 0 }));
  const scatter = Array.from({ length: SCATTER_N }, () => ({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), ground: 0, age: 0, owner: null, active: false }));

  function grabToken(k) {
    k.tokens = Math.min(MAX_TOKENS, (k.tokens || 0) + 1);
    bus.emit('token', { kart: k, count: k.tokens });
  }
  const touching = (k, p) => { const dx = k.position.x - p.x, dz = k.position.z - p.z; return dx * dx + dz * dz < TOKEN_R * TOKEN_R && Math.abs(k.position.y + 1 - p.y) < 3; };
  const offTokens = bus.on('tokens-lost', ({ kart, count }) => {
    for (let n = 0; n < count; n++) {
      const s = scatter.find((x) => !x.active); if (!s) return;
      const a = Math.random() * Math.PI * 2;
      s.active = true; s.age = 0; s.owner = kart; s.ground = kart.position.y + 1.1;
      s.pos.set(kart.position.x, kart.position.y + 1.4, kart.position.z);
      s.vel.set(Math.cos(a) * (4 + Math.random() * 3), 7, Math.sin(a) * (4 + Math.random() * 3));
    }
  });

  function updateTokens(dt) {
    const spin = time * 2.6;
    for (let i = 0; i < tokens.length; i++) { // indexed loops: the forEach + for-of version allocated iterators every frame
      const tk = tokens[i];
      tk.t += dt;
      if (tk.live) {
        for (let n = 0; n < karts.length; n++) if (touching(karts[n], tk.pos)) { tk.live = false; tk.t = 0; grabToken(karts[n]); break; }
      } else if (tk.t > TOKEN_RESPAWN) { tk.live = true; tk.t = 0; }
      if (!tk.live) { tokenMesh.setMatrixAt(i, ZERO_M); continue; }
      const pop = Math.min(1, tk.t / BOX_POP);
      _p.set(tk.pos.x, tk.pos.y + Math.sin(time * 2.4 + tk.phase) * 0.18, tk.pos.z);
      _q.setFromEuler(_e.set(0, spin + tk.phase, 0));
      tokenMesh.setMatrixAt(i, _m.compose(_p, _q, _s.setScalar(pop)));
    }
    for (let j = 0; j < SCATTER_N; j++) {
      const s = scatter[j], i = tokens.length + j;
      if (s.active) {
        s.age += dt;
        s.vel.y -= 22 * dt;
        s.pos.addScaledVector(s.vel, dt);
        if (s.pos.y < s.ground) { s.pos.y = s.ground; s.vel.multiplyScalar(0.4); s.vel.y = Math.abs(s.vel.y) * 0.5; }
        if (s.age > SCATTER_LIFE) s.active = false;
        else if (s.age > 0.4) {
          for (let n = 0; n < karts.length; n++) { const k = karts[n]; if ((k !== s.owner || s.age > 1.5) && touching(k, s.pos)) { s.active = false; grabToken(k); break; } }
        }
      }
      // blink out during the last 1.5 s
      if (!s.active || (s.age > SCATTER_LIFE - 1.5 && Math.sin(s.age * 30) < 0)) { tokenMesh.setMatrixAt(i, ZERO_M); continue; }
      _q.setFromEuler(_e.set(0, time * 6 + j, 0));
      tokenMesh.setMatrixAt(i, _m.compose(s.pos, _q, _s.setScalar(1)));
    }
    tokenMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------- per-kart state ----------
  const shieldGeo = keep(new THREE.SphereGeometry(1.9, 48, 32));
  const shieldMatBase = keep(new THREE.ShaderMaterial({
    uniforms: { uTime, uAlpha: { value: 1 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      varying vec3 vN; varying vec3 vView; varying vec3 vP;
      void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal);
        vView = cameraPosition - wp.xyz; vP = position; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uAlpha; varying vec3 vN; varying vec3 vView; varying vec3 vP;
      ${HUE_GLSL}
      void main(){
        float ndv = abs(dot(normalize(vN), normalize(vView)));
        float fr = pow(max(1.0 - ndv, 0.0), 2.0), fr2 = pow(max(1.0 - ndv, 0.0), 6.0);
        float film = sin(vP.y * 3.0 + uTime * 2.0) * 0.5 + sin(vP.x * 2.0 - uTime * 1.3) * 0.5;
        vec3 col = hue(fr * 1.2 + film * 0.25 + uTime * 0.15) * (0.25 + 2.2 * fr);   // soap-film layer
        col += vec3(1.6, 2.2, 2.6) * fr2 * 1.4;                                     // crisp outer rim layer
        // hex lattice in spherical coords, lit up by a scan band that climbs the bubble
        vec3 d = normalize(vP);
        vec2 h = vec2(atan(d.z, d.x) * 3.2, asin(clamp(d.y, -1.0, 1.0)) * 3.6);
        h.x *= 1.1547; h.y += mod(floor(h.x), 2.0) * 0.5; h = abs(fract(h) - 0.5);
        float cell = 1.0 - smoothstep(0.0, 0.07, abs(max(h.x * 1.5 + h.y, h.y * 2.0) - 1.0));
        float band = exp(-pow(d.y - (fract(uTime * 0.45) * 2.6 - 1.3), 2.0) * 18.0);
        col += vec3(0.5, 1.2, 2.2) * cell * (0.25 + 1.6 * band) * (0.3 + fr);
        gl_FragColor = vec4(col, (0.07 + 0.8 * fr + 0.2 * cell * (0.3 + band)) * uAlpha);
      }`,
  }));
  const kstate = new Map();
  function state(k) {
    let s = kstate.get(k);
    if (!s) { s = { roll: 0, prevUse: !!k.input?.useItem, shieldTime: 0, pop: 0, shieldMesh: null }; kstate.set(k, s); }
    return s;
  }
  karts.forEach(state);

  function shieldMesh(s) {
    if (!s.shieldMesh) {
      const mat = shieldMatBase.clone(); mat.uniforms.uTime = uTime; keep(mat);
      s.shieldMesh = add(new THREE.Mesh(shieldGeo, mat));
      s.shieldMesh.renderOrder = 3;
    }
    return s.shieldMesh;
  }
  function popShield(k, s) { s.shieldTime = 0; s.pop = SHIELD_POP; k.shielded = false; }
  function consumeShield(k) { popShield(k, state(k)); bus.emit('shield-block', { kart: k }); }
  function applyHit(k, by, item, duration) {
    if (k.sudoTime > 0) return false;
    if (k.shielded) { consumeShield(k); return false; }
    k.spinOut(duration);
    bus.emit('hit', { kart: k, by, item });
    return true;
  }

  // ---------- trails (additive ribbons) ----------
  function trailMat(r, g, b, dash) { // dash: how many bright segments along the ribbon (the item's "texture")
    return keep(new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(r, g, b) }, uDash: { value: dash } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: /* glsl */`attribute vec2 aT; varying vec2 vT;
        void main(){ vT = aT; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`uniform vec3 uColor; uniform float uDash; varying vec2 vT;
        void main(){ float a = pow(max(1.0 - vT.x, 0.0), 1.6) * (1.0 - vT.y * vT.y);
          float seg = 0.65 + 0.35 * smoothstep(0.3, 0.45, abs(fract(vT.x * uDash) - 0.5) * 2.0);  // broken into segments
          float core = exp(-vT.y * vT.y * 26.0);                                               // white-hot centre line
          gl_FragColor = vec4(mix(uColor * seg, vec3(2.6), (1.0 - vT.x) * (0.25 + 0.5 * core)), a * (0.55 + 0.45 * seg)); }`,
    }));
  }
  const trailIndex = [];
  for (let i = 0; i < TRAIL_N - 1; i++) { const a = i * 2; trailIndex.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const trailT = new Float32Array(TRAIL_N * 4);
  for (let i = 0; i < TRAIL_N; i++) { trailT.set([i / (TRAIL_N - 1), -1, i / (TRAIL_N - 1), 1], i * 4); }
  function createTrail(mat, width, start) {
    const pts = Array.from({ length: TRAIL_N }, () => start.clone());
    const geo = new THREE.BufferGeometry();
    const pos = new THREE.BufferAttribute(new Float32Array(TRAIL_N * 6), 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', pos);
    geo.setAttribute('aT', new THREE.BufferAttribute(trailT, 2));
    geo.setIndex(trailIndex);
    const mesh = add(new THREE.Mesh(geo, mat));
    mesh.frustumCulled = false;
    return {
      mesh,
      push(p) {
        for (let i = TRAIL_N - 1; i > 0; i--) pts[i].copy(pts[i - 1]);
        pts[0].copy(p);
        for (let i = 0; i < TRAIL_N; i++) {
          _d.subVectors(pts[Math.max(0, i - 1)], pts[Math.min(TRAIL_N - 1, i + 1)]);
          _d2.set(-_d.z, 0, _d.x);
          const len = _d2.length();
          if (len > 1e-5) _d2.multiplyScalar(width * (1 - 0.7 * i / TRAIL_N) / len); else _d2.set(width, 0, 0);
          pos.setXYZ(i * 2, pts[i].x - _d2.x, pts[i].y, pts[i].z - _d2.z);
          pos.setXYZ(i * 2 + 1, pts[i].x + _d2.x, pts[i].y, pts[i].z + _d2.z);
        }
        pos.needsUpdate = true;
      },
      reset(p) { for (const q of pts) q.copy(p); this.push(p); },
      dispose() { scene.remove(mesh); geo.dispose(); },
    };
  }

  // ---------- projectile visuals ----------
  const boltTrailMat = trailMat(0.4, 1.6, 3.0, 9);   // Stack Trace: dashed like lines of a log
  const seekTrailMat = trailMat(3.0, 0.4, 1.6, 16);  // Bug Report: a dotted crawl
  // Stack Trace: a domed saw disc (hub, stacked frame grooves, lip) with six swept teeth
  const discGeo = keep(isolated(4, () => {
    const prof = [[0, -0.1], [0.5, -0.09], [0.66, -0.06], [BOLT_R, -0.02], [BOLT_R, 0.03], [0.62, 0.07], [0.52, 0.07], [0.5, 0.1], [0.42, 0.1], [0.4, 0.13],
      [0.3, 0.13], [0.26, 0.17], [0.14, 0.22], [0, 0.24]].map(([r, y]) => new THREE.Vector2(r, y)).reverse();
    const body = new THREE.LatheGeometry(prof, 40);
    const tooth = new THREE.Shape().moveTo(0.58, -0.17).quadraticCurveTo(0.8, -0.12, 0.94, 0.02).lineTo(0.66, 0.18).closePath();
    const teeth = Array.from({ length: 6 }, (_, k) => new THREE.ExtrudeGeometry(tooth, { depth: 0.07, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 1, curveSegments: 4 })
      .translate(0, 0, -0.035).rotateX(-Math.PI / 2).rotateY((k / 6) * Math.PI * 2)); // extrusions are already non-indexed
    return mergeGeometries([body.toNonIndexed(), ...teeth].map((g) => { g.deleteAttribute('uv'); return g; }));
  }));
  const discMat = keep(new THREE.ShaderMaterial({
    uniforms: { uTime }, side: THREE.DoubleSide,
    vertexShader: /* glsl */`varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`uniform float uTime; varying vec3 vP;
      void main(){ float r = length(vP.xz) / ${BOLT_R.toFixed(2)}; float a = atan(vP.z, vP.x);
        float stripe = step(0.5, fract(a / 6.2832 * 5.0 + r * 0.6));
        vec3 col = mix(vec3(0.3, 1.6, 2.6), vec3(2.4, 2.8, 3.0), stripe * smoothstep(0.25, 0.4, r));
        col *= 1.0 - 0.6 * (step(abs(r - 0.6), 0.03) + step(abs(r - 0.73), 0.03)) * step(0.0, vP.y); // stacked frame grooves
        col = mix(col, vec3(0.15, 0.6, 1.4), step(0.0, -vP.y) * 0.5);                                // darker underside
        col = mix(col, vec3(2.8, 3.0, 3.2), smoothstep(0.86, 1.05, r));                               // hot teeth and lip
        col = mix(col, vec3(3.0), (1.0 - smoothstep(0.0, 0.2, r))); gl_FragColor = vec4(col, 1.0); }`,
  }));
  const rimGeo = keep(new THREE.TorusGeometry(BOLT_R + 0.05, 0.07, 8, 40).rotateX(Math.PI / 2));
  const hotMat = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3, 3.2) }));
  // Bug Report: a glossy ladybird-style beetle (split wing cases with spots, head, glowing eyes, antennae, six legs), vertex coloured
  const orbGeo = keep(isolated(4, () => {
    const R = SEEKER_R, parts = [];
    const col = (g, fn) => {
      const pp = g.attributes.position, c = new Float32Array(pp.count * 3), t = new THREE.Color();
      for (let i = 0; i < pp.count; i++) { fn(t, pp.getX(i), pp.getY(i), pp.getZ(i)); c.set([t.r, t.g, t.b], i * 3); }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.deleteAttribute('uv');
      return g.index ? g.toNonIndexed() : g;
    };
    const spots = [[0.25, 0.3, 0.15], [-0.25, 0.3, 0.15], [0.3, 0.2, -0.3], [-0.3, 0.2, -0.3], [0.14, 0.38, -0.12], [-0.14, 0.38, -0.12]];
    parts.push(col(new THREE.SphereGeometry(R, 28, 18).scale(0.9, 0.62, 1.08).translate(0, 0.06, -0.05), (c, x, y, z) => {
      if (y < 0.02) { c.setRGB(0.12, 0.05, 0.12); return; }                                                 // dark belly
      c.setRGB(2.4, 0.25, 0.95).multiplyScalar(0.65 + 0.35 * y / (R * 0.62));                              // glowing magenta shell
      if (Math.abs(x) < 0.03 && z < 0.4) c.setRGB(0.1, 0.02, 0.08);                                         // wing-case seam
      for (const [sx, sy, sz] of spots) if ((x - sx) ** 2 + (y - sy) ** 2 + (z - sz) ** 2 < 0.012) c.setRGB(0.08, 0.02, 0.1);
    }));
    parts.push(col(new THREE.SphereGeometry(0.3, 18, 12).scale(1, 0.78, 0.85).translate(0, 0.02, 0.62), (c) => c.setRGB(0.14, 0.06, 0.16)));
    for (const sx of [-1, 1]) {
      parts.push(col(new THREE.SphereGeometry(0.085, 12, 8).translate(sx * 0.15, 0.09, 0.82), (c) => c.setRGB(3.2, 3.0, 2.4)));      // eyes
      const ant = new THREE.CylinderGeometry(0.018, 0.025, 0.5, 5).translate(0, 0.25, 0).rotateX(0.75).rotateZ(-sx * 0.45).translate(sx * 0.1, 0.15, 0.78);
      parts.push(col(ant, (c) => c.setRGB(0.15, 0.06, 0.16)));
      const tip = new THREE.Vector3(0, 0.5, 0).applyAxisAngle(new THREE.Vector3(1, 0, 0), 0.75).applyAxisAngle(new THREE.Vector3(0, 0, 1), -sx * 0.45);
      parts.push(col(new THREE.SphereGeometry(0.055, 8, 6).translate(tip.x + sx * 0.1, tip.y + 0.15, tip.z + 0.78), (c) => c.setRGB(2.8, 0.5, 1.4))); // glowing antenna tips
      for (let l = 0; l < 3; l++) { // legs: upper and lower segment, splayed out and down
        const z = 0.3 - l * 0.32;
        parts.push(col(new THREE.CylinderGeometry(0.03, 0.035, 0.34, 5).translate(0, 0.17, 0).rotateZ(-sx * 1.2).translate(sx * 0.42, -0.02, z), (c) => c.setRGB(0.15, 0.06, 0.16)));
        parts.push(col(new THREE.CylinderGeometry(0.02, 0.03, 0.3, 5).translate(0, -0.15, 0).rotateZ(-sx * 0.35).translate(sx * 0.7, 0.12, z + (l - 1) * 0.06), (c) => c.setRGB(0.15, 0.06, 0.16)));
      }
    }
    return mergeGeometries(parts);
  }));
  const orbMat = keep(new THREE.ShaderMaterial({
    uniforms: { uTime }, vertexColors: true,
    vertexShader: /* glsl */`varying vec3 vN; varying vec3 vView; varying vec3 vC;
      void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vC = color;
        vView = cameraPosition - wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */`uniform float uTime; varying vec3 vN; varying vec3 vView; varying vec3 vC;
      void main(){ vec3 n = normalize(vN), v = normalize(vView); float pulse = 0.6 + 0.4 * sin(uTime * 14.0);
        float lit = 0.45 + 0.75 * max(dot(n, normalize(vec3(0.3, 1.0, 0.2))), 0.0);
        float spec = pow(max(dot(reflect(-v, n), normalize(vec3(0.3, 1.0, 0.2))), 0.0), 36.0);   // lacquered shell
        float rim = pow(1.0 - abs(dot(n, v)), 3.0);
        vec3 col = vC * lit * (0.8 + 0.35 * pulse) + vec3(3.0, 2.6, 2.8) * spec + vec3(2.6, 0.3, 1.2) * rim * (0.6 + pulse);
        gl_FragColor = vec4(col, 1.0); }`,
  }));
  const sparkGeo = keep(new THREE.OctahedronGeometry(0.13));
  const sparkMat = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.4, 0.6) }));

  // pooled: Fork Bomb fires 3 at once, so no per-shot meshes/geometry
  const projectiles = []; // active ones
  function makeProjectile(type) {
    const g = add(new THREE.Group()); g.visible = false; g.name = `proj-${type}`;
    const p = { type, owner: null, group: g, age: 0, hint: undefined, pos: new THREE.Vector3(), dir: new THREE.Vector3(), speed: 0, target: null, spin: null, sparks: [], active: false };
    p.hazard = { position: p.pos, radius: type === 'bolt' ? BOLT_R + 0.5 : SEEKER_R + 0.6 };
    if (type === 'bolt') {
      p.life = 7; p.height = 0.45; p.immune = 0.6; p.radius = BOLT_R;
      p.spin = new THREE.Group();
      p.spin.add(new THREE.Mesh(discGeo, discMat), new THREE.Mesh(rimGeo, hotMat));
      g.add(p.spin);
      p.trail = createTrail(boltTrailMat, 0.55, p.pos);
    } else {
      p.life = 12; p.height = 0.9; p.immune = 1.0; p.radius = SEEKER_R;
      p.spin = new THREE.Mesh(orbGeo, orbMat);
      g.add(p.spin);
      for (let i = 0; i < 3; i++) { const sp = new THREE.Mesh(sparkGeo, sparkMat); g.add(sp); p.sparks.push(sp); }
      p.trail = createTrail(seekTrailMat, 0.4, p.pos);
    }
    p.trail.mesh.visible = false;
    return p;
  }
  const pools = { bolt: Array.from({ length: 12 }, () => makeProjectile('bolt')), seeker: Array.from({ length: 6 }, () => makeProjectile('seeker')) };
  function fire(kart, type, ang = 0) {
    const pool = pools[type];
    let p = pool.find((x) => !x.active);
    if (!p) { p = pool.reduce((a, b) => (b.age > a.age ? b : a)); removeProjectile(projectiles.indexOf(p)); } // recycle the oldest
    const h = kart.heading + ang, fx = Math.sin(h), fz = Math.cos(h);
    p.active = true; p.owner = kart; p.age = 0; routeState(track, kart, p); // follows the route of its own lap
    p.pos.set(kart.position.x + fx * (kart.radius + 1.3), kart.position.y, kart.position.z + fz * (kart.radius + 1.3));
    p.dir.set(fx, 0, fz);
    p.speed = (type === 'bolt' ? 1.6 : 1.5) * kart.maxSpeed;
    p.target = type === 'seeker' && kart.place > 1 ? karts.find((o) => o.place === kart.place - 1 && o !== kart) || null : null;
    groundFollow(p, 0);
    p.group.position.copy(p.pos); p.group.visible = true;
    p.trail.reset(p.pos); p.trail.mesh.visible = true;
    projectiles.push(p);
  }

  function groundFollow(p, dt) {
    const c = followRoute(track, p, p.pos, _cGround);
    const lim = track.wallLimit - p.radius - 0.2;
    if (Math.abs(c.lateral) > lim) {
      const side = Math.sign(c.lateral);
      const out = p.dir.x * c.right.x + p.dir.z * c.right.z;
      if (p.type === 'bolt' && out * side > 0) { // ricochet: reflect about the wall normal
        p.dir.x -= 2 * out * c.right.x; p.dir.z -= 2 * out * c.right.z; p.dir.y = 0; p.dir.normalize();
      }
      const push = (Math.abs(c.lateral) - lim) * side;
      p.pos.x -= c.right.x * push; p.pos.z -= c.right.z * push;
    }
    p.pos.y = c.ground + p.height;
    return c;
  }

  function removeProjectile(i) { // swap-remove: callers iterate backwards
    const p = projectiles[i];
    p.active = false; p.group.visible = false; p.trail.mesh.visible = false;
    projectiles[i] = projectiles[projectiles.length - 1]; projectiles.pop();
  }

  function updateProjectiles(dt) {
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      p.age += dt;
      if (p.type === 'seeker') {
        const c = followRoute(track, p, p.pos, _cSeek);
        const t = p.target;
        let rate = 3.5;
        if (t && t.position.distanceToSquared(p.pos) < 32 * 32) {
          _d.set(t.position.x - p.pos.x, 0, t.position.z - p.pos.z).normalize(); rate = 7;
        } else {
          _d.set(c.tangent.x - c.right.x * c.lateral * 0.08, 0, c.tangent.z - c.right.z * c.lateral * 0.08).normalize();
        }
        p.dir.lerp(_d, Math.min(1, rate * dt)).setY(0).normalize();
      }
      p.pos.addScaledVector(p.dir, p.speed * dt);
      groundFollow(p, dt);
      p.group.position.copy(p.pos);
      if (p.type === 'bolt') { p.spin.rotation.y += dt * 28; p.spin.rotation.z = Math.sin(p.age * 9) * 0.08; }
      else {
        p.spin.rotation.y = Math.atan2(p.dir.x, p.dir.z); // the beetle faces where it crawls
        p.spin.scale.setScalar(1 + 0.08 * Math.sin(p.age * 14));
        for (let s = 0; s < 3; s++) {
          const a = p.age * 9 + s * 2.094;
          p.sparks[s].position.set(Math.cos(a) * 1.0, Math.sin(a * 1.3 + s) * 0.45, Math.sin(a) * 1.0);
          p.sparks[s].rotation.y = a * 2;
        }
      }
      p.trail.push(p.pos);

      let done = p.age > p.life;
      for (const k of karts) {
        if (done) break;
        if ((k === p.owner && p.age < p.immune) || k.spinTime > 0) continue;
        const dx = k.position.x - p.pos.x, dz = k.position.z - p.pos.z, r = k.radius + p.radius;
        if (dx * dx + dz * dz < r * r && Math.abs(k.position.y + 0.5 - p.pos.y) < 2.5) {
          applyHit(k, p.owner, p.type, undefined);
          bus.emit('explosion', { position: p.pos.clone() });
          done = true;
        }
      }
      if (done) removeProjectile(i);
    }
  }

  // ---------- goo slicks: instanced puddles + bubbles ----------
  const puddleGeo = keep(new THREE.RingGeometry(0, 1, 64, 6).rotateX(-Math.PI / 2)); // radial rings so the goo is a real dome
  const slickPhase = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SLICKS), 1);
  puddleGeo.setAttribute('aPhase', slickPhase);
  const puddleMat = keep(new THREE.ShaderMaterial({
    uniforms: { uTime },
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    vertexShader: /* glsl */`
      attribute float aPhase; uniform float uTime; varying vec2 vP; varying float vPh;
      void main(){
        vec3 p = position; float ang = atan(p.z, p.x); float r = length(p.xz);
        float wob = 1.0 + 0.13 * sin(ang * 5.0 + uTime * 2.2 + aPhase * 7.0) + 0.07 * sin(ang * 3.0 - uTime * 3.1 + aPhase * 3.0);
        p.xz *= mix(1.0, wob, r); p.y += 0.07 * (1.0 - r * r);
        vP = p.xz; vPh = aPhase;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; varying vec2 vP; varying float vPh;
      void main(){
        float r = length(vP), ang = atan(vP.y, vP.x);
        // Merge Conflict: "ours" (green) and "theirs" (amber) goo swirl into each other, split by a glowing ======= seam
        float sw = sin(ang * 2.0 + r * 5.0 - uTime * 0.9 + vPh * 3.0);
        vec3 ours = mix(vec3(0.04, 0.45, 0.06), vec3(0.3, 1.25, 0.2), 1.0 - r), theirs = mix(vec3(0.5, 0.22, 0.02), vec3(1.4, 0.85, 0.12), 1.0 - r);
        vec3 col = mix(ours, theirs, smoothstep(-0.15, 0.15, sw) * 0.75);
        col += vec3(1.2, 1.8, 0.6) * (1.0 - smoothstep(0.0, 0.12, abs(sw))) * step(r, 0.9);
        col *= 0.8 + 0.3 * (0.5 + 0.5 * sin(r * 14.0 - uTime * 3.0 + vPh * 5.0));
        col *= mix(1.0, 0.55, smoothstep(0.82, 0.95, r) * (1.0 - smoothstep(0.95, 1.05, r)));  // dark meniscus before the bright lip
        float hl = (1.0 - smoothstep(0.0, 0.28, length(vP - vec2(-0.3, 0.28) - 0.06 * vec2(sin(uTime * 1.3 + vPh), cos(uTime * 1.1 + vPh)))));
        col += vec3(2.0, 2.4, 1.8) * hl + vec3(0.4, 1.6, 0.3) * smoothstep(0.78, 1.05, r);
        gl_FragColor = vec4(col, 1.0);
      }`,
  }));
  const puddles = add(new THREE.InstancedMesh(puddleGeo, puddleMat, MAX_SLICKS));
  const bubbleGeo = keep(new THREE.SphereGeometry(1, 14, 10));
  const bubbleMat = keep(new THREE.MeshStandardMaterial({
    color: 0x7dff6a, emissive: new THREE.Color(0.2, 1.1, 0.25), roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.85,
  }));
  const bubbles = add(new THREE.InstancedMesh(bubbleGeo, bubbleMat, MAX_SLICKS * BUBBLES));
  puddles.frustumCulled = bubbles.frustumCulled = false;
  const slicks = Array.from({ length: MAX_SLICKS }, (_, i) => {
    puddles.setMatrixAt(i, ZERO_M);
    for (let b = 0; b < BUBBLES; b++) bubbles.setMatrixAt(i * BUBBLES + b, ZERO_M);
    const pos = new THREE.Vector3();
    return { active: false, pos, owner: null, age: 0, hazard: { position: pos, radius: SLICK_R + 0.7 }, offs: new Float32Array(BUBBLES * 3) };
  });

  function dropSlick(kart) {
    let s = slicks.find((x) => !x.active);
    if (!s) s = slicks.reduce((a, b) => (b.age > a.age ? b : a));
    s.active = true; s.owner = kart; s.age = 0;
    s.pos.set(kart.position.x - Math.sin(kart.heading) * 2.5, kart.position.y, kart.position.z - Math.cos(kart.heading) * 2.5);
    s.pos.y = viewOf(kart).getClosest(s.pos, kart.trackIndex >= 0 ? kart.trackIndex : undefined).ground;
    for (let b = 0; b < BUBBLES; b++) {
      const a = Math.random() * 6.28, r = Math.random() * 0.75;
      s.offs[b * 3] = Math.cos(a) * r; s.offs[b * 3 + 1] = Math.sin(a) * r; s.offs[b * 3 + 2] = Math.random();
    }
    slickPhase.setX(slicks.indexOf(s), Math.random() * 6.28); slickPhase.needsUpdate = true;
  }

  function updateSlicks(dt) {
    for (let i = 0; i < MAX_SLICKS; i++) {
      const s = slicks[i];
      if (s.active) {
        s.age += dt;
        for (const k of karts) {
          if ((k === s.owner && s.age < 1) || k.spinTime > 0) continue;
          const dx = k.position.x - s.pos.x, dz = k.position.z - s.pos.z, r = k.radius + SLICK_R;
          if (dx * dx + dz * dz < r * r && Math.abs(k.position.y - s.pos.y) < 2) {
            applyHit(k, s.owner, 'slick', 0.9);
            s.active = false; break;
          }
        }
      }
      if (!s.active) {
        puddles.setMatrixAt(i, ZERO_M);
        for (let b = 0; b < BUBBLES; b++) bubbles.setMatrixAt(i * BUBBLES + b, ZERO_M);
        continue;
      }
      const grow = Math.min(1, s.age / 0.3), sc = 1.7 * (1 + 0.25 * Math.sin(grow * Math.PI)) * grow;
      _q.setFromEuler(_e.set(0, s.offs[2] * 6.28, 0));
      puddles.setMatrixAt(i, _m.compose(_p.set(s.pos.x, s.pos.y + 0.04, s.pos.z), _q, _s.set(sc, 1, sc)));
      _q.identity();
      for (let b = 0; b < BUBBLES; b++) {
        const ph = (time * (0.6 + s.offs[b * 3 + 2] * 0.5) + s.offs[b * 3 + 2]) % 1; // grow then pop
        const bs = ph < 0.9 ? 0.05 + 0.2 * ph : 0;
        _p.set(s.pos.x + s.offs[b * 3] * sc, s.pos.y + 0.1 + bs * 0.4, s.pos.z + s.offs[b * 3 + 1] * sc);
        bubbles.setMatrixAt(i * BUBBLES + b, _m.compose(_p, _q, _s.setScalar(bs * grow)));
      }
    }
    puddles.instanceMatrix.needsUpdate = bubbles.instanceMatrix.needsUpdate = true;
  }

  // ---------- thunderclap lightning ----------
  const BOLT_SEG = 16;
  const lightning = Array.from({ length: 8 }, () => {
    const geo = new THREE.BufferGeometry();
    const pos = new THREE.BufferAttribute(new Float32Array((BOLT_SEG + 1) * 4 * 3), 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', pos);
    const idx = [];
    for (let strip = 0; strip < 2; strip++) {
      const o = strip * (BOLT_SEG + 1) * 2;
      for (let i = 0; i < BOLT_SEG; i++) { const a = o + i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    geo.setIndex(idx);
    keep(geo);
    const mat = keep(new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.6, 2.9, 4.0), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    const mesh = add(new THREE.Mesh(geo, mat));
    mesh.frustumCulled = false; mesh.visible = false;
    return { mesh, pos, mat, kart: null, t: 0, regen: 0, ox: 0, oz: 0 };
  });
  function shapeLightning(L) {
    const k = L.kart, bx = k.position.x, by = k.position.y + 0.6, bz = k.position.z;
    let jx = 0, jz = 0;
    for (let i = 0; i <= BOLT_SEG; i++) {
      const t = i / BOLT_SEG, taper = Math.sin(t * Math.PI);
      if (i > 0 && i < BOLT_SEG) { jx = (Math.random() - 0.5) * 2.4 * taper; jz = (Math.random() - 0.5) * 2.4 * taper; } else { jx = jz = 0; }
      const x = bx + L.ox * (1 - t) + jx, y = by + 38 * (1 - t), z = bz + L.oz * (1 - t) + jz, w = 0.12 + 0.3 * t;
      L.pos.setXYZ(i * 2, x - w, y, z); L.pos.setXYZ(i * 2 + 1, x + w, y, z);
      const o = (BOLT_SEG + 1) * 2;
      L.pos.setXYZ(o + i * 2, x, y, z - w); L.pos.setXYZ(o + i * 2 + 1, x, y, z + w);
    }
    L.pos.needsUpdate = true;
  }
  function strike(k) {
    const L = lightning.find((l) => !l.mesh.visible) || lightning[0];
    L.kart = k; L.t = 0; L.regen = 0; L.ox = (Math.random() - 0.5) * 10; L.oz = (Math.random() - 0.5) * 10;
    L.mesh.visible = true; shapeLightning(L);
  }
  function updateLightning(dt) {
    for (const L of lightning) {
      if (!L.mesh.visible) continue;
      L.t += dt; L.regen += dt;
      if (L.t > 0.65) { L.mesh.visible = false; continue; }
      if (L.regen > 0.06) { L.regen = 0; shapeLightning(L); }
      L.mat.opacity = (1 - L.t / 0.65) * (0.55 + 0.45 * Math.sin(L.t * 80));
    }
  }

  // ---------- Usage Blocker: a stream of obviously-bad tokens that flows down the track to the leader ----------
  const blockTex = keep((() => {
    const c = document.createElement('canvas'); c.width = 512; c.height = 256;
    const g = c.getContext('2d');
    const syms = ['429', '-$', '⚠', '∅', '🚫', '402', 'OUT OF\nCREDITS', '✕'];
    const bgs = [['#ff5a5a', '#6a0010'], ['#c060ff', '#33005a'], ['#3a3a46', '#050508']];
    syms.forEach((sym, k) => {
      const x = (k % 4) * 128 + 64, y = Math.floor(k / 4) * 128 + 64, [c0, c1] = bgs[k % 3];
      const gr = g.createRadialGradient(x - 16, y - 18, 6, x, y, 60);
      gr.addColorStop(0, c0); gr.addColorStop(1, c1);
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, 58, 0, Math.PI * 2); g.fill();
      g.lineWidth = 6; g.strokeStyle = '#ff2a3a'; g.stroke();
      const lines = sym.split('\n'), fs = lines.length > 1 ? 24 : sym.length > 2 ? 44 : 62;
      g.font = `bold ${fs}px ui-monospace, Menlo, Consolas, monospace`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
      lines.forEach((l, j) => g.fillText(l, x, y + (j - (lines.length - 1) / 2) * fs * 1.05));
    });
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })());
  const swarmGeo = keep(new THREE.PlaneGeometry(1, 1));
  const cellAttr = new THREE.InstancedBufferAttribute(new Float32Array(SWARM_N * SWARM_MAX), 1);
  for (let i = 0; i < SWARM_N * SWARM_MAX; i++) cellAttr.setX(i, (i * 5) % 8);
  swarmGeo.setAttribute('aCell', cellAttr);
  const swarmMat = keep(new THREE.ShaderMaterial({
    uniforms: { uMap: { value: blockTex } },
    vertexShader: /* glsl */`
      attribute float aCell; varying vec2 vUv;
      void main(){ // camera-facing disc: one draw call for every token
        vec4 c = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        c.xy += position.xy * length(instanceMatrix[0].xyz);
        vUv = vec2((uv.x + mod(aCell, 4.0)) * 0.25, (uv.y + 1.0 - floor(aCell / 4.0)) * 0.5);
        gl_Position = projectionMatrix * c;
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; varying vec2 vUv;
      void main(){ vec4 t = texture2D(uMap, vUv); if (t.a < 0.45) discard; gl_FragColor = vec4(t.rgb * 1.7, 1.0); }`,
  }));
  const swarmMesh = add(new THREE.InstancedMesh(swarmGeo, swarmMat, SWARM_N * SWARM_MAX));
  swarmMesh.frustumCulled = false;
  for (let i = 0; i < SWARM_N * SWARM_MAX; i++) swarmMesh.setMatrixAt(i, ZERO_M);
  const v3s = (n) => Array.from({ length: n }, () => new THREE.Vector3());
  const swarms = Array.from({ length: SWARM_MAX }, () => ({
    active: false, drawn: false, owner: null, target: null, phase: 0, t: 0, pt: 0, hint: undefined, speed: 0,
    head: new THREE.Vector3(), dir: new THREE.Vector3(), center: new THREE.Vector3(), hist: v3s(SWARM_HIST), hi: 0,
    cur: v3s(SWARM_N), from: v3s(SWARM_N), seed: new Float32Array(SWARM_N),
  }));
  function leaderFor(k) { // whoever is 1st, or 2nd if k is leading
    let best = null;
    for (const o of karts) if (o !== k && !o.finished && (!best || o.place < best.place)) best = o;
    return best;
  }
  function launchBlocker(k) {
    const w = swarms.find((x) => !x.active) || swarms[0];
    w.active = true; w.owner = k; w.target = leaderFor(k); w.phase = 0; w.t = 0; w.pt = 0;
    routeState(track, k, w); w.speed = 2 * k.maxSpeed;
    w.head.set(k.position.x, k.position.y + 1.5, k.position.z); w.dir.set(Math.sin(k.heading), 0, Math.cos(k.heading));
    for (const h of w.hist) h.copy(w.head);
    for (let i = 0; i < SWARM_N; i++) { w.seed[i] = Math.random() * 6.28; w.cur[i].copy(w.head); }
    if (w.target) bus.emit('blocker-launch', { kart: k, target: w.target });
  }
  function blockerHit(w) {
    const t = w.target;
    bus.emit('explosion', { position: w.center.clone() });
    if (t.sudoTime > 0) return; // sudo is the only counter; a shield doesn't help
    const n = t.tokens | 0;
    t.tokens = 0;
    if (n) bus.emit('tokens-lost', { kart: t, count: n }); // before spinOut, which would drop up to 3 again
    t.invulnTime = 0; t.spinTime = 0;
    t.spinOut(2.2);
    t.velocity.multiplyScalar(0.2);
    bus.emit('hit', { kart: t, by: w.owner, item: 'blocker' });
    bus.emit('blocker-hit', { kart: t, by: w.owner, position: t.position });
  }
  function updateSwarms(dt) {
    let dirty = false;
    for (let si = 0; si < SWARM_MAX; si++) {
      const w = swarms[si], base = si * SWARM_N;
      if (!w.active) {
        if (w.drawn) { for (let i = 0; i < SWARM_N; i++) swarmMesh.setMatrixAt(base + i, ZERO_M); w.drawn = false; dirty = true; }
        continue;
      }
      w.t += dt; w.pt += dt; w.drawn = dirty = true;
      if (w.phase === 0) { // flowing down the track
        const lead = leaderFor(w.owner);
        if (lead && lead !== w.target) { w.target = lead; bus.emit('blocker-launch', { kart: w.owner, target: lead }); }
        const tg = w.target;
        if (!tg || w.t > 25) { w.phase = 2; w.pt = 0; w.center.copy(w.head); for (let i = 0; i < SWARM_N; i++) w.from[i].copy(w.cur[i]); }
        else {
          const c = followRoute(track, w, w.head, _cSwarm);
          _d.set(tg.position.x - w.head.x, 0, tg.position.z - w.head.z);
          const dist = _d.length();
          if (dist < 30) _d.multiplyScalar(1 / Math.max(dist, 1e-3));
          else _d.set(c.tangent.x - c.right.x * c.lateral * 0.15, 0, c.tangent.z - c.right.z * c.lateral * 0.15).normalize();
          w.dir.lerp(_d, Math.min(1, (dist < 30 ? 12 : 6) * dt)).setY(0).normalize();
          w.head.addScaledVector(w.dir, Math.min(w.speed * dt, Math.max(dist, 0.5)));
          w.head.y += ((dist < 30 ? tg.position.y + 1.2 : c.ground + 1.8) - w.head.y) * Math.min(1, 8 * dt);
          w.hi = (w.hi + 1) % SWARM_HIST; w.hist[w.hi].copy(w.head);
          for (let i = 0; i < SWARM_N; i++) { // tokens ride the head's path with a sine snake so it reads as a stream
            const h = w.hist[(w.hi - i * 2 + SWARM_HIST * 2) % SWARM_HIST], wob = Math.sin(time * 7 + i * 0.6 + w.seed[i]) * 1.3;
            w.cur[i].set(h.x + w.dir.z * wob, h.y + Math.sin(time * 5 + w.seed[i]) * 0.6, h.z - w.dir.x * wob);
          }
          if (dist < 2.5) { w.phase = 1; w.pt = 0; for (let i = 0; i < SWARM_N; i++) w.from[i].copy(w.cur[i]); }
        }
      } else if (w.phase === 1) { // tightening swirl around the leader
        const tg = w.target, u = Math.min(1, w.pt / SWIRL_T), blend = Math.min(1, w.pt / 0.25);
        w.center.set(tg.position.x, tg.position.y + 1, tg.position.z);
        for (let i = 0; i < SWARM_N; i++) {
          const a = (i / SWARM_N) * 6.283 + w.pt * (6 + 5 * u), r = 3.6 * (1 - 0.65 * u);
          _p.set(w.center.x + Math.cos(a) * r, w.center.y + Math.sin(a * 2 + w.seed[i]) * 0.9 * (1 - u), w.center.z + Math.sin(a) * r);
          w.cur[i].lerpVectors(w.from[i], _p, blend);
        }
        if (w.pt >= SWIRL_T) { blockerHit(w); w.phase = 2; w.pt = 0; for (let i = 0; i < SWARM_N; i++) w.from[i].copy(w.cur[i]); }
      } else { // burst outward and shrink away
        for (let i = 0; i < SWARM_N; i++) {
          _d.subVectors(w.from[i], w.center).setY(0.3).normalize();
          w.cur[i].copy(w.from[i]).addScaledVector(_d, w.pt * 16);
        }
        if (w.pt >= BURST_T) w.active = false;
      }
      for (let i = 0; i < SWARM_N; i++) {
        const age = w.t - i * 0.035;
        let sc = 0;
        if (age > 0) { const x = Math.min(1, age / 0.2) - 1; sc = 0.85 * (1 + 3.2 * x * x * x + 2.2 * x * x); } // stagger + easeOutBack pop
        if (w.phase === 2) sc *= Math.max(0, 1 - w.pt / BURST_T);
        swarmMesh.setMatrixAt(base + i, _m.makeScale(sc, sc, sc).setPosition(w.cur[i]));
      }
    }
    if (dirty) swarmMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------- Hallucination: fake item boxes (same glass box, faint red glitch) ----------
  const fakeGeo = keep(shellGeo.clone());
  const fakeAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_FAKES * 2), 2);
  fakeAttr.setUsage(THREE.DynamicDrawUsage);
  fakeGeo.setAttribute('aBox', fakeAttr);
  const fakeMat = keep(shellMat.clone());
  fakeMat.uniforms.uTime = uTime;
  fakeMat.fragmentShader = fakeMat.fragmentShader.replace('gl_FragColor = vec4(col,',
    'col = mix(col, col.grb * vec3(1.7, 0.5, 0.5) + vec3(0.25, 0.0, 0.02), 0.3 + 0.45 * step(0.93, fract(uTime * 2.3 + vBox.x)));\n        gl_FragColor = vec4(col,');
  const fakeCoreGeo = keep(coreGeo.clone());
  const fakeCoreAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_FAKES), 1);
  fakeCoreGeo.setAttribute('aPhase', fakeCoreAttr);
  const fakeShells = add(new THREE.InstancedMesh(fakeGeo, fakeMat, MAX_FAKES));
  const fakeCores = add(new THREE.InstancedMesh(fakeCoreGeo, coreMat, MAX_FAKES));
  fakeShells.frustumCulled = fakeCores.frustumCulled = false; fakeShells.renderOrder = 2;
  const fakes = Array.from({ length: MAX_FAKES }, (_, i) => {
    fakeShells.setMatrixAt(i, ZERO_M); fakeCores.setMatrixAt(i, ZERO_M);
    const pos = new THREE.Vector3();
    return { active: false, popping: false, pos, owner: null, age: 0, t: 0, phase: 0, hazard: { position: pos, radius: 1.8 } };
  });
  function dropFake(kart) {
    const f = fakes.find((x) => !x.active) || fakes.reduce((a, b) => (b.age > a.age ? b : a));
    const i = fakes.indexOf(f);
    f.active = true; f.popping = false; f.owner = kart; f.age = 0; f.t = 0; f.phase = Math.random() * 6.28;
    f.pos.set(kart.position.x - Math.sin(kart.heading) * 2.5, kart.position.y, kart.position.z - Math.cos(kart.heading) * 2.5);
    f.pos.y = viewOf(kart).getClosest(f.pos, kart.trackIndex >= 0 ? kart.trackIndex : undefined).ground;
    fakeAttr.setX(i, f.phase); fakeCoreAttr.setX(i, f.phase); fakeCoreAttr.needsUpdate = true;
  }
  function updateFakes(dt) {
    for (let i = 0; i < MAX_FAKES; i++) {
      const f = fakes[i];
      if (f.active) {
        f.age += dt; f.t += dt;
        if (f.popping) { if (f.t > BOX_SHATTER) f.active = false; }
        else if (f.age > FAKE_LIFE) f.active = false;
        else {
          for (const k of karts) {
            if ((k === f.owner && f.age < 1) || k.spinTime > 0) continue;
            const dx = k.position.x - f.pos.x, dz = k.position.z - f.pos.z;
            if (dx * dx + dz * dz < PICK_DIST * PICK_DIST && Math.abs(k.position.y - f.pos.y) < 4) {
              applyHit(k, f.owner, 'hallucination', 1.1);
              bus.emit('explosion', { position: new THREE.Vector3(f.pos.x, f.pos.y + 1.3, f.pos.z) });
              f.popping = true; f.t = 0; break;
            }
          }
        }
      }
      if (!f.active) { fakeShells.setMatrixAt(i, ZERO_M); fakeCores.setMatrixAt(i, ZERO_M); continue; }
      let sc = 1, alpha = 1;
      if (f.popping) { const x = f.t / BOX_SHATTER; sc = 1 + 0.8 * x; alpha = 1 - x; }
      else if (f.age < BOX_POP) { const x = f.age / BOX_POP - 1; sc = 1 + 3.2 * x * x * x + 2.2 * x * x; }
      const jit = Math.sin(time * 37 + f.phase) > 0.9 ? 0.14 : 0; // the glitch: a tiny periodic jump
      _p.set(f.pos.x + jit, f.pos.y + 1.3 + Math.sin(time * 2.2 + f.phase) * 0.22, f.pos.z - jit);
      _q.setFromEuler(_e.set(0.22 * Math.sin(time + f.phase), time * 1.3 + f.phase, 0.18));
      fakeShells.setMatrixAt(i, _m.compose(_p, _q, _s.setScalar(sc)));
      _q.setFromEuler(_e.set(0.22 * Math.sin(time + f.phase), time * 1.3 + f.phase, time * 3 + f.phase));
      fakeCores.setMatrixAt(i, _m.compose(_p, _q, _s.setScalar(f.popping ? 1 - f.t / BOX_SHATTER : sc)));
      fakeAttr.setY(i, alpha);
    }
    fakeShells.instanceMatrix.needsUpdate = fakeCores.instanceMatrix.needsUpdate = fakeAttr.needsUpdate = true;
  }

  // ---------- Firewall: a short glowing wall across one lane ----------
  const WALL_VIS = WALL_H + 1.3; // brick courses up to WALL_H, flames lick above it
  const wallGeo = keep(new THREE.PlaneGeometry(WALL_W, WALL_VIS).translate(0, WALL_VIS / 2, 0));
  const wallFade = new THREE.InstancedBufferAttribute(new Float32Array(MAX_WALLS), 1);
  wallFade.setUsage(THREE.DynamicDrawUsage);
  wallGeo.setAttribute('aFade', wallFade);
  const wallMat = keep(new THREE.ShaderMaterial({
    uniforms: { uTime },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */`attribute float aFade; varying vec2 vUv; varying float vF;
      void main(){ vUv = uv; vF = aFade; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`uniform float uTime; varying vec2 vUv; varying float vF;
      float fh(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
      float fn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(fh(i), fh(i + vec2(1, 0)), f.x), mix(fh(i + vec2(0, 1)), fh(i + vec2(1, 1)), f.x), f.y); }
      void main(){
        float y = vUv.y * ${(WALL_H + 1.3).toFixed(2)}, top = ${WALL_H.toFixed(2)};
        vec2 b = vec2(vUv.x * 9.0, y / 0.4);                      // brick courses, every other row offset by half a brick
        b.x += mod(floor(b.y), 2.0) * 0.5;
        vec2 bf = abs(fract(b) - 0.5) * 2.0;
        float mortar = max(smoothstep(0.86, 0.97, bf.x), smoothstep(0.78, 0.94, bf.y));
        float heat = fn(floor(b) * 1.7 + uTime * 0.6) * 0.6 + fn(b * 3.0 - vec2(0.0, uTime * 2.0)) * 0.4;
        vec3 brick = mix(vec3(0.5, 0.08, 0.03), vec3(1.4, 0.35, 0.06), heat) * (0.75 + 0.25 * (1.0 - bf.y));
        vec3 col = mix(brick, vec3(3.0, 1.3, 0.25), mortar);       // white-hot mortar
        float scan = 0.5 + 0.5 * sin(y * 30.0 - uTime * 12.0);
        col += vec3(0.6, 0.15, 0.02) * scan * 0.3;
        col += vec3(2.8, 1.0, 0.2) * smoothstep(0.93, 1.0, abs(vUv.x - 0.5) * 2.0);   // glowing end posts
        col *= step(y, top);
        // flames: a noise-licked front above the top course, white-yellow at the base, red at the tips
        float fy = (y - top) / 1.3;
        float lick = fn(vec2(vUv.x * 14.0, fy * 2.0 - uTime * 3.5)) * 0.6 + fn(vec2(vUv.x * 31.0, fy * 4.0 - uTime * 6.0)) * 0.4;
        float flame = smoothstep(0.0, 0.25, lick - fy * 0.95) * step(top - 0.05, y);
        col += mix(vec3(3.2, 2.2, 0.6), vec3(2.2, 0.35, 0.05), clamp(fy * 1.6, 0.0, 1.0)) * flame;
        col += vec3(3.0, 1.6, 0.4) * (1.0 - smoothstep(0.0, 0.08, abs(y - top)));   // burning top edge
        gl_FragColor = vec4(col, vF);
      }`,
  }));
  const wallMesh = add(new THREE.InstancedMesh(wallGeo, wallMat, MAX_WALLS));
  wallMesh.frustumCulled = false; wallMesh.renderOrder = 3;
  const UP = new THREE.Vector3(0, 1, 0);
  const walls = Array.from({ length: MAX_WALLS }, (_, i) => {
    wallMesh.setMatrixAt(i, ZERO_M);
    return { active: false, owner: null, age: 0, pos: new THREE.Vector3(), right: new THREE.Vector3(), tan: new THREE.Vector3(), quat: new THREE.Quaternion(),
      hz: [-1, 0, 1].map(() => ({ position: new THREE.Vector3(), radius: 2.0 })), touching: new Set() };
  });
  function dropWall(kart) {
    const w = walls.find((x) => !x.active) || walls.reduce((a, b) => (b.age > a.age ? b : a));
    _p.set(kart.position.x - Math.sin(kart.heading) * 3, kart.position.y, kart.position.z - Math.cos(kart.heading) * 3);
    const c = viewOf(kart).getClosest(_p, kart.trackIndex >= 0 ? kart.trackIndex : undefined), W = track.wallLimit, half = WALL_W / 2;
    let L = Math.max(-W + half, Math.min(W - half, c.lateral));
    const need = 8 + half - W; // keep a gap of at least 8 on one side: |L| >= need
    if (Math.abs(L) < need) L = (L < 0 ? -1 : 1) * Math.min(need, W - half);
    w.active = true; w.owner = kart; w.age = 0; w.touching.clear();
    w.right.set(c.right.x, 0, c.right.z).normalize();
    w.tan.crossVectors(w.right, UP);
    w.quat.setFromRotationMatrix(_m.makeBasis(w.right, UP, w.tan));
    w.pos.copy(c.point).addScaledVector(w.right, L);
    w.hz.forEach((h, j) => h.position.copy(w.pos).addScaledVector(w.right, (j - 1) * WALL_W / 3));
  }
  function updateWalls(dt) {
    for (let i = 0; i < MAX_WALLS; i++) {
      const w = walls[i];
      if (w.active && (w.age += dt) > WALL_LIFE) w.active = false;
      if (!w.active) { wallMesh.setMatrixAt(i, ZERO_M); continue; }
      for (const k of karts) {
        if (k === w.owner && w.age < 1) continue;
        const rx = k.position.x - w.pos.x, rz = k.position.z - w.pos.z;
        const u = rx * w.right.x + rz * w.right.z, v = rx * w.tan.x + rz * w.tan.z, reach = k.radius + 0.35;
        if (Math.abs(u) > WALL_W / 2 + k.radius * 0.6 || Math.abs(v) > reach || Math.abs(k.position.y - w.pos.y) > 3) { w.touching.delete(k); continue; }
        const vn = k.velocity.x * w.tan.x + k.velocity.z * w.tan.z;
        const side = v !== 0 ? Math.sign(v) : (vn > 0 ? -1 : 1);
        k.position.x += w.tan.x * (side * reach - v); k.position.z += w.tan.z * (side * reach - v);
        if (vn * side < 0) { k.velocity.x -= w.tan.x * vn * 1.3; k.velocity.z -= w.tan.z * vn * 1.3; } // bounce off, not through
        k.velocity.multiplyScalar(0.4);
        if (!w.touching.has(k)) { w.touching.add(k); bus.emit('wall-hit', { kart: k, strength: 0.9 }); } // once per contact, not every pinned frame
      }
      const grow = Math.min(1, w.age / 0.25);
      wallFade.setX(i, grow * (WALL_LIFE - w.age < 1.5 ? 0.55 + 0.45 * Math.sin(w.age * 30) : 1));
      wallMesh.setMatrixAt(i, _m.compose(w.pos, w.quat, _s.set(1, grow, 1)));
    }
    wallMesh.instanceMatrix.needsUpdate = wallFade.needsUpdate = true;
  }

  // ---------- Prompt Injection label, Garbage Collector sweep ring ----------
  const injTex = keep((() => {
    const c = document.createElement('canvas'); c.width = 512; c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = 'rgba(10,0,14,0.78)'; g.fillRect(0, 14, 512, 100);
    g.font = 'bold 34px ui-monospace, Menlo, Consolas, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const [dx, col] of [[-3, '#ff2a6a'], [3, '#2affd0'], [0, '#ffffff']]) { // chromatic split for the glitch look
      g.fillStyle = col; g.fillText('IGNORE PREVIOUS', 256 + dx, 46); g.fillText('INSTRUCTIONS', 256 - dx, 84);
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })());
  const injMat = keep(new THREE.SpriteMaterial({ map: injTex, transparent: true, depthWrite: false }));
  function injSprite(s) {
    if (!s.injSprite) { s.injSprite = add(new THREE.Sprite(injMat)); s.injSprite.scale.set(4.4, 1.1, 1); s.injSprite.renderOrder = 4; }
    return s.injSprite;
  }
  function inject(k) {
    const t = karts.find((o) => o !== k && o.place === (k.place > 1 ? k.place - 1 : 2));
    if (!t || t.sudoTime > 0) return;
    if (t.shielded) { consumeShield(t); return; }
    t.scrambleTime = 2.5;
    bus.emit('injected', { kart: t, by: k });
  }
  const ringGeo = keep(new THREE.RingGeometry(0.9, 1, 64).rotateX(-Math.PI / 2));
  const rings = Array.from({ length: 3 }, () => {
    const mat = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 2.4, 1.6), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    const mesh = add(new THREE.Mesh(ringGeo, mat));
    mesh.visible = false; mesh.frustumCulled = false;
    return { mesh, mat, t: 0, kart: null };
  });
  const near2 = (a, b, r) => { const dx = a.x - b.x, dz = a.z - b.z; return dx * dx + dz * dz < r * r && Math.abs(a.y - b.y) < 8; };
  function collectGarbage(k) {
    for (const s of slicks) if (s.active && near2(s.pos, k.position, GC_R)) s.active = false;
    for (const f of fakes) if (f.active && near2(f.pos, k.position, GC_R)) f.active = false;
    for (const w of walls) if (w.active && near2(w.pos, k.position, GC_R)) w.active = false;
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      if (p.owner !== k && near2(p.pos, k.position, GC_PROJ_R)) removeProjectile(i);
    }
    k.invulnTime = Math.max(k.invulnTime, 2);
    const r = rings.find((x) => !x.mesh.visible) || rings[0];
    r.kart = k; r.t = 0; r.mesh.visible = true;
    bus.emit('gc-sweep', { kart: k });
  }
  function updateRings(dt) {
    for (const r of rings) {
      if (!r.mesh.visible) continue;
      r.t += dt;
      const x = r.t / 0.6;
      if (x >= 1) { r.mesh.visible = false; continue; }
      r.mesh.position.set(r.kart.position.x, r.kart.position.y + 0.15, r.kart.position.z);
      r.mesh.scale.setScalar(1 + (GC_R - 1) * (1 - (1 - x) * (1 - x)));
      r.mat.opacity = 1 - x;
    }
  }

  // ---------- using items ----------
  function useItem(k) {
    const item = k.item;
    k.item = null;
    bus.emit('item-use', { kart: k, item });
    if (item === 'turbo') k.boost(1.4, 1.2, 'item');
    else if (item === 'bolt' || item === 'seeker') fire(k, item);
    else if (item === 'slick') dropSlick(k);
    else if (item === 'shield') { k.shielded = true; const s = state(k); s.shieldTime = SHIELD_TIME; s.pop = 0; }
    else if (item === 'storm') {
      for (const o of karts) {
        if (o === k || o.place >= k.place) continue;
        strike(o);
        applyHit(o, k, 'storm', 1.1);
      }
      bus.emit('storm', { kart: k });
    }
    else if (item === 'forkbomb') { fire(k, 'bolt', -0.22); fire(k, 'bolt', 0); fire(k, 'bolt', 0.22); }
    else if (item === 'blocker') launchBlocker(k);
    else if (item === 'hallucination') dropFake(k);
    else if (item === 'injection') inject(k);
    else if (item === 'firewall') dropWall(k);
    else if (item === 'sudo') k.sudoTime = 6;
    else if (item === 'autocomplete') { k.autoTime = 3; state(k).autoBoost = 0; }
    else if (item === 'cachehit') { for (let n = 0; n < 3; n++) grabToken(k); k.boost(0.8, 0.8, 'item'); }
    else if (item === 'gc') collectGarbage(k);
  }

  function updateKarts(dt) {
    for (const k of karts) {
      const s = state(k);
      if (k.itemRolling) {
        s.roll -= dt;
        if (s.roll <= 0) {
          k.itemRolling = false;
          k.item = rollItem(k.place, karts.length);
          bus.emit('item-get', { kart: k, item: k.item });
        }
      }
      const use = !!k.input?.useItem;
      if (use && !s.prevUse && k.item && !k.itemRolling && !(k.spinTime > 0)) useItem(k);
      s.prevUse = use;

      if (s.shieldTime > 0) {
        s.shieldTime -= dt;
        if (s.shieldTime <= 0 || !k.shielded) popShield(k, s);
      }
      if (k.autoTime > 0) { // Autocomplete: chained boosts, hazards can't spin you (the player's steering is in main.js)
        s.autoBoost = (s.autoBoost || 0) - dt;
        if (s.autoBoost <= 0) { s.autoBoost = 0.5; k.boost(0.6, 1.2, 'item'); }
        k.invulnTime = Math.max(k.invulnTime, k.autoTime);
      }
      if (k.scrambleTime > 0 || s.injSprite) {
        const sp = injSprite(s);
        sp.visible = k.scrambleTime > 0;
        if (sp.visible) sp.position.set(k.position.x + (Math.sin(time * 41) > 0.8 ? 0.2 : 0), k.position.y + 3.3, k.position.z);
      }
      if (s.shieldTime > 0 || s.pop > 0 || s.shieldMesh || k.sudoTime > 0) {
        const m = shieldMesh(s);
        if (k.sudoTime > 0) { // sudo: brighter hue-cycling bubble
          m.visible = true;
          m.material.uniforms.uAlpha.value = k.sudoTime < 1 ? 1 + 0.8 * Math.sin(k.sudoTime * 30) : 1.9;
          m.scale.setScalar(1.08 + 0.06 * Math.sin(time * 11));
        } else if (s.shieldTime > 0) {
          m.visible = true;
          const blink = s.shieldTime < 1.5 ? 0.55 + 0.45 * Math.sin(s.shieldTime * 30) : 1;
          m.material.uniforms.uAlpha.value = blink;
          m.scale.setScalar(1 + 0.03 * Math.sin(time * 7));
        } else if (s.pop > 0) {
          s.pop -= dt;
          const x = 1 - Math.max(0, s.pop) / SHIELD_POP;
          m.visible = true; m.scale.setScalar(1 + 0.6 * x); m.material.uniforms.uAlpha.value = 1.6 * (1 - x);
        } else m.visible = false;
        m.position.set(k.position.x, k.position.y + 0.75, k.position.z);
      }
    }
  }

  for (const k of karts) { const s = state(k); shieldMesh(s).visible = false; injSprite(s).visible = false; } // in the scene now, so precompile covers them

  return {
    hazards,
    update(dt) {
      time += dt; uTime.value = time;
      updateKarts(dt);
      updateBoxes(dt);
      updateTokens(dt);
      updateProjectiles(dt);
      updateSlicks(dt);
      updateLightning(dt);
      updateSwarms(dt);
      updateFakes(dt);
      updateWalls(dt);
      updateRings(dt);
      hazards.length = 0;
      for (const p of projectiles) hazards.push(p.hazard);
      for (const s of slicks) if (s.active) hazards.push(s.hazard);
      for (const f of fakes) if (f.active && !f.popping) hazards.push(f.hazard);
      for (const w of walls) if (w.active) hazards.push(w.hz[0], w.hz[1], w.hz[2]);
    },
    dispose() {
      offTokens();
      for (const p of [...pools.bolt, ...pools.seeker]) p.trail.dispose();
      projectiles.length = 0;
      for (const o of owned) scene.remove(o);
      owned.length = 0;
      for (const d of disposables) d.dispose();
      shells.dispose(); cores.dispose(); tokenMesh.dispose(); puddles.dispose(); bubbles.dispose();
      swarmMesh.dispose(); fakeShells.dispose(); fakeCores.dispose(); wallMesh.dispose();
      hazards.length = 0;
      for (const k of karts) { k.shielded = false; k.itemRolling = false; k.scrambleTime = k.sudoTime = k.autoTime = 0; }
      kstate.clear();
    },
  };
}
