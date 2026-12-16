// Item boxes ("usage reset" terminal windows), item roulette/use, projectiles, slicks, shields and storm strikes.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MAX_TOKENS } from './data.js';

const ITEM_IDS = ['turbo', 'bolt', 'seeker', 'slick', 'shield', 'storm'];
const PICK_DIST = 2.2, ROULETTE = 1.4, BOX_RESPAWN = 3, BOX_SHATTER = 0.18, BOX_POP = 0.45;
const MAX_SLICKS = 20, BUBBLES = 5, SHIELD_TIME = 8, SHIELD_POP = 0.28;
const BOLT_R = 0.7, SEEKER_R = 0.6, SLICK_R = 1.1, TRAIL_N = 22;

// place weighting: f = 0 leader .. 1 last
function rollItem(place, count) {
  const f = count > 1 ? Math.min(1, Math.max(0, (place - 1) / (count - 1))) : 0;
  const w = [1 + 3 * f, 3 - 2 * f, 0.3 + 2.7 * f, 3 - 2.5 * f, 3 - 2.4 * f, f > 0.4 ? 2.2 * (f - 0.4) / 0.6 : 0];
  let r = Math.random() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < w.length; i++) { r -= w[i]; if (r <= 0) return ITEM_IDS[i]; }
  return 'turbo';
}

const HUE_GLSL = /* glsl */`vec3 hue(float h){ return clamp(abs(mod(h*6.0+vec3(0.0,4.0,2.0),6.0)-3.0)-1.0,0.0,1.0); }`;

// temps (no allocation in update loops)
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3();
const _p = new THREE.Vector3(), _d = new THREE.Vector3(), _d2 = new THREE.Vector3();
const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);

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
  const nBox = spots.length;
  const shellGeo = keep(new RoundedBoxGeometry(1.5, 1.5, 1.5, 3, 0.2));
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
      void main(){
        vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
        float fr = pow(max(1.0 - abs(dot(n, normalize(vView))), 0.0), 2.0);
        vec3 a = abs(vLN);
        vec2 uv = (a.x > a.y && a.x > a.z ? vLocal.zy : (a.y > a.z ? vLocal.xz : vLocal.xy)) / 0.75; // -1..1 across the face
        float edge = smoothstep(0.84, 0.97, max(abs(uv.x), abs(uv.y)));
        vec3 col = vec3(0.05, 0.08, 0.16) + vec3(0.4, 0.8, 1.6) * fr + vec3(0.6, 1.4, 2.4) * edge;  // dark glass, cool rim
        float alpha = 0.28 + 0.6 * fr + 0.6 * edge;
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
  const coreGeo = keep(mergeGeometries([new THREE.TorusGeometry(0.4, 0.09, 8, 28, Math.PI * 1.5), new THREE.ConeGeometry(0.21, 0.32, 12).rotateZ(-Math.PI / 2).translate(0.08, -0.4, 0)]));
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
    for (let j = 0; j < n; j++) {
      const s = smp[(i + Math.round((j * 5) / segLen)) % NS];
      tokenSpots.push(s.pos.clone().addScaledVector(s.right, lat).setY(s.pos.y + 1.1));
    }
  }
  const SCATTER_N = 24, TOKEN_R = 2, TOKEN_RESPAWN = 10, SCATTER_LIFE = 6;
  const tokenTex = keep((() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(46, 40, 6, 64, 64, 64);
    gr.addColorStop(0, '#fff6c2'); gr.addColorStop(0.45, '#ffcf3a'); gr.addColorStop(1, '#c98a00');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    g.lineWidth = 7; g.strokeStyle = '#a86f00'; g.beginPath(); g.arc(64, 64, 52, 0, Math.PI * 2); g.stroke();
    g.font = 'bold 54px ui-monospace, Menlo, Consolas, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#8a5a00'; g.fillText('{ }', 66, 68);
    g.fillStyle = '#fffbe0'; g.fillText('{ }', 63, 64);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return t;
  })());
  const tokenGeo = keep(new THREE.CylinderGeometry(0.62, 0.62, 0.16, 32).rotateX(Math.PI / 2));
  const rimMat = keep(new THREE.MeshStandardMaterial({ color: 0xffc21a, metalness: 1, roughness: 0.22, emissive: 0x6a4300, emissiveIntensity: 0.6 }));
  const faceMat = keep(new THREE.MeshStandardMaterial({ map: tokenTex, metalness: 0.85, roughness: 0.25, emissive: 0xffffff, emissiveMap: tokenTex, emissiveIntensity: 0.35 }));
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
    tokens.forEach((tk, i) => {
      tk.t += dt;
      if (tk.live) {
        for (const k of karts) if (touching(k, tk.pos)) { tk.live = false; tk.t = 0; grabToken(k); break; }
      } else if (tk.t > TOKEN_RESPAWN) { tk.live = true; tk.t = 0; }
      if (!tk.live) { tokenMesh.setMatrixAt(i, ZERO_M); return; }
      const pop = Math.min(1, tk.t / BOX_POP);
      _p.set(tk.pos.x, tk.pos.y + Math.sin(time * 2.4 + tk.phase) * 0.18, tk.pos.z);
      _q.setFromEuler(_e.set(0, spin + tk.phase, 0));
      tokenMesh.setMatrixAt(i, _m.compose(_p, _q, _s.setScalar(pop)));
    });
    scatter.forEach((s, j) => {
      const i = tokens.length + j;
      if (s.active) {
        s.age += dt;
        s.vel.y -= 22 * dt;
        s.pos.addScaledVector(s.vel, dt);
        if (s.pos.y < s.ground) { s.pos.y = s.ground; s.vel.multiplyScalar(0.4); s.vel.y = Math.abs(s.vel.y) * 0.5; }
        if (s.age > SCATTER_LIFE) s.active = false;
        else if (s.age > 0.4) {
          for (const k of karts) if ((k !== s.owner || s.age > 1.5) && touching(k, s.pos)) { s.active = false; grabToken(k); break; }
        }
      }
      // blink out during the last 1.5 s
      if (!s.active || (s.age > SCATTER_LIFE - 1.5 && Math.sin(s.age * 30) < 0)) { tokenMesh.setMatrixAt(i, ZERO_M); return; }
      _q.setFromEuler(_e.set(0, time * 6 + j, 0));
      tokenMesh.setMatrixAt(i, _m.compose(s.pos, _q, _s.setScalar(1)));
    });
    tokenMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------- per-kart state ----------
  const shieldGeo = keep(new THREE.SphereGeometry(1.9, 32, 20));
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
        float fr = pow(max(1.0 - abs(dot(normalize(vN), normalize(vView))), 0.0), 2.0);
        float film = sin(vP.y * 3.0 + uTime * 2.0) * 0.5 + sin(vP.x * 2.0 - uTime * 1.3) * 0.5;
        vec3 col = hue(fr * 1.2 + film * 0.25 + uTime * 0.15) * (0.25 + 2.2 * fr);
        float hex = smoothstep(0.92, 1.0, sin(vP.x * 6.0 + uTime) * sin(vP.y * 6.0) * sin(vP.z * 6.0 - uTime) + 0.9);
        gl_FragColor = vec4(col + vec3(0.5, 0.9, 1.4) * hex * 0.4, (0.08 + 0.85 * fr) * uAlpha);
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
    if (k.shielded) { consumeShield(k); return false; }
    k.spinOut(duration);
    bus.emit('hit', { kart: k, by, item });
    return true;
  }

  // ---------- trails (additive ribbons) ----------
  function trailMat(r, g, b) {
    return keep(new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(r, g, b) } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: /* glsl */`attribute vec2 aT; varying vec2 vT;
        void main(){ vT = aT; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`uniform vec3 uColor; varying vec2 vT;
        void main(){ float a = pow(max(1.0 - vT.x, 0.0), 1.6) * (1.0 - vT.y * vT.y);
          gl_FragColor = vec4(mix(uColor, vec3(2.5), (1.0 - vT.x) * 0.35 * (1.0 - abs(vT.y))), a); }`,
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
      dispose() { scene.remove(mesh); geo.dispose(); },
    };
  }

  // ---------- projectile visuals ----------
  const boltTrailMat = trailMat(0.4, 1.6, 3.0);
  const seekTrailMat = trailMat(3.0, 0.4, 1.6);
  const discGeo = keep(new THREE.CylinderGeometry(BOLT_R, BOLT_R * 0.85, 0.16, 32));
  const discMat = keep(new THREE.ShaderMaterial({
    uniforms: { uTime },
    vertexShader: /* glsl */`varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`uniform float uTime; varying vec3 vP;
      void main(){ float r = length(vP.xz) / ${BOLT_R.toFixed(2)}; float a = atan(vP.z, vP.x);
        float stripe = step(0.5, fract(a / 6.2832 * 5.0 + r * 0.6));
        vec3 col = mix(vec3(0.3, 1.6, 2.6), vec3(2.4, 2.8, 3.0), stripe * smoothstep(0.25, 0.4, r));
        col = mix(col, vec3(3.0), (1.0 - smoothstep(0.0, 0.2, r))); gl_FragColor = vec4(col, 1.0); }`,
  }));
  const rimGeo = keep(new THREE.TorusGeometry(BOLT_R + 0.05, 0.07, 8, 40).rotateX(Math.PI / 2));
  const hotMat = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3, 3.2) }));
  const orbGeo = keep(new THREE.SphereGeometry(SEEKER_R, 24, 16));
  const orbMat = keep(new THREE.ShaderMaterial({
    uniforms: { uTime },
    vertexShader: /* glsl */`varying vec3 vN; varying vec3 vView;
      void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal);
        vView = cameraPosition - wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */`uniform float uTime; varying vec3 vN; varying vec3 vView;
      void main(){ float f = abs(dot(normalize(vN), normalize(vView))); float pulse = 0.6 + 0.4 * sin(uTime * 14.0);
        vec3 col = mix(vec3(2.6, 0.3, 1.2) * (0.8 + pulse), vec3(3.0, 2.6, 2.8), pow(f, 3.0)); gl_FragColor = vec4(col, 1.0); }`,
  }));
  const sparkGeo = keep(new THREE.OctahedronGeometry(0.13));
  const sparkMat = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.4, 0.6) }));

  const projectiles = [];
  function fire(kart, type) {
    const fx = Math.sin(kart.heading), fz = Math.cos(kart.heading);
    const g = add(new THREE.Group());
    const p = {
      type, owner: kart, group: g, age: 0, hint: kart.trackIndex >= 0 ? kart.trackIndex : undefined,
      pos: new THREE.Vector3(kart.position.x + fx * (kart.radius + 1.3), kart.position.y, kart.position.z + fz * (kart.radius + 1.3)),
      dir: new THREE.Vector3(fx, 0, fz), speed: 0, target: null, spin: null, sparks: [],
    };
    p.hazard = { position: p.pos, radius: type === 'bolt' ? BOLT_R + 0.5 : SEEKER_R + 0.6 };
    if (type === 'bolt') {
      p.speed = 1.6 * kart.maxSpeed; p.life = 7; p.height = 0.45; p.immune = 0.6; p.radius = BOLT_R;
      p.spin = new THREE.Group();
      p.spin.add(new THREE.Mesh(discGeo, discMat), new THREE.Mesh(rimGeo, hotMat));
      g.add(p.spin);
      p.trail = createTrail(boltTrailMat, 0.55, p.pos);
    } else {
      p.speed = 1.5 * kart.maxSpeed; p.life = 12; p.height = 0.9; p.immune = 1.0; p.radius = SEEKER_R;
      p.target = kart.place > 1 ? karts.find((o) => o.place === kart.place - 1 && o !== kart) || null : null;
      p.spin = new THREE.Mesh(orbGeo, orbMat);
      g.add(p.spin);
      for (let i = 0; i < 3; i++) { const s = new THREE.Mesh(sparkGeo, sparkMat); g.add(s); p.sparks.push(s); }
      p.trail = createTrail(seekTrailMat, 0.4, p.pos);
    }
    groundFollow(p, 0);
    projectiles.push(p);
  }

  function groundFollow(p, dt) {
    const c = track.getClosest(p.pos, p.hint);
    p.hint = c.index;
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
    p.pos.y = c.point.y + p.height;
    return c;
  }

  function removeProjectile(i) {
    const p = projectiles[i];
    p.trail.dispose(); scene.remove(p.group);
    owned.splice(owned.indexOf(p.group), 1); owned.splice(owned.indexOf(p.trail.mesh), 1);
    projectiles.splice(i, 1);
  }

  function updateProjectiles(dt) {
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      p.age += dt;
      if (p.type === 'seeker') {
        const c = track.getClosest(p.pos, p.hint);
        p.hint = c.index;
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
        p.spin.scale.setScalar(1 + 0.18 * Math.sin(p.age * 14));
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
  const puddleGeo = keep(new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2));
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
        float r = length(vP);
        vec3 col = mix(vec3(0.04, 0.45, 0.06), vec3(0.3, 1.25, 0.2), 1.0 - r);
        col *= 0.8 + 0.3 * (0.5 + 0.5 * sin(r * 14.0 - uTime * 3.0 + vPh * 5.0));
        float hl = (1.0 - smoothstep(0.0, 0.28, length(vP - vec2(-0.3, 0.28) - 0.06 * vec2(sin(uTime * 1.3 + vPh), cos(uTime * 1.1 + vPh)))));
        col += vec3(2.0, 2.4, 1.8) * hl + vec3(0.4, 1.6, 0.3) * smoothstep(0.78, 1.05, r);
        gl_FragColor = vec4(col, 1.0);
      }`,
  }));
  const puddles = add(new THREE.InstancedMesh(puddleGeo, puddleMat, MAX_SLICKS));
  const bubbleGeo = keep(new THREE.SphereGeometry(1, 10, 8));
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
    s.pos.y = track.getClosest(s.pos, kart.trackIndex >= 0 ? kart.trackIndex : undefined).point.y;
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
      if (s.shieldTime > 0 || s.pop > 0 || s.shieldMesh) {
        const m = shieldMesh(s);
        if (s.shieldTime > 0) {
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
      hazards.length = 0;
      for (const p of projectiles) hazards.push(p.hazard);
      for (const s of slicks) if (s.active) hazards.push(s.hazard);
    },
    dispose() {
      offTokens();
      for (let i = projectiles.length - 1; i >= 0; i--) removeProjectile(i);
      for (const o of owned) scene.remove(o);
      owned.length = 0;
      for (const d of disposables) d.dispose();
      shells.dispose(); cores.dispose(); tokenMesh.dispose(); puddles.dispose(); bubbles.dispose();
      hazards.length = 0;
      for (const k of karts) { k.shielded = false; k.itemRolling = false; }
      kstate.clear();
    },
  };
}
