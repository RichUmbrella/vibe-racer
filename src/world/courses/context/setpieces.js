// The Context Window road and set pieces: one THREE.Group per route segment (deck, file-tab rails, underside, boost
// pads and that segment's set-piece meshes) so forgetting.js can crumble / assemble each segment on its own.
// Decks are IDE editor panels: a lighter code surface with syntax-highlighted lines, diff stripes, a line-number gutter
// and a minimap shoulder, a file-tab header at each panel seam, a pulsing caret lane down the middle and bright
// chevrons on the outside of corners. Each lap role has its own accent (shared cyan, original violet, summary gold).
// The halfpipe deck is a dark, high-contrast code block. Also the system prompt tower body and the typing-dot pads.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ribbon, mirror } from '../../road.js';
import { CONTEXT, SEGMENT_ROLE, HALFPIPE, BRIDGE, TOWER_BODY, segmentView, padHeight } from './layout.js';

const WI = 18.4, WO = 19.4; // rail inner / outer lateral
const DECK_TILE = 36; // one editor panel per texture repeat
const CODE_TILE = 32;
const RAIL_TILE = 64; // four file tabs per repeat
const ROLE = {
  shared: { lane: '#4a5aa2', gutter: '#252c62', accent: '#4fe0ff', file: 'main.ts' },
  original: { lane: '#5d4a9c', gutter: '#2c2360', accent: '#c48cff', file: 'lap1_full.ts' },
  summary: { lane: '#6f5a86', gutter: '#3a2a52', accent: '#ffc35a', file: 'summary.md' },
};
const SNIPPET = [
  'async function lap(n) {', '  const road = read(n);', '  if (road.corner) {', '    drift(LEFT);', '  }', '  await boost();',
  '  return finish;', '}', '// TODO: brakes?', 'let speed = 0;', 'while (racing) {', '  speed += 0.5;', '  tokens.push(you);', '}',
  "import { nitro } from './kart';", 'test("is fast", () => {', '  expect(kart).toBeFast();', '});', 'if (ctx > 0.85) {',
  '  summarise(lap1);', '}', 'const tldr = log.slice(-3);', 'git.commit("vroom");', 'export default go;',
];
const KW = /^(async|function|const|let|if|while|return|await|import|from|export|default|test|expect)$/;
const MONO = 'ui-monospace, "JetBrains Mono", Menlo, Consolas, monospace';

function canvasTex(renderer, w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = renderer?.capabilities?.getMaxAnisotropy?.() ?? 8;
  return t;
}
function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
// one line of code in syntax colours, left at x, baseline-middle at y
function codeLine(g, text, x, y, bright) {
  let px = x;
  for (const m of text.matchAll(/\/\/.*|"[^"]*"|'[^']*'|\d+(?:\.\d+)?|\w+|\s+|./g)) {
    const tok = m[0], next = text[m.index + tok.length];
    g.fillStyle = tok.startsWith('//') ? (bright ? '#8f9cd0' : '#aab4e6')
      : /^["']/.test(tok) ? '#ffe46b' : /^\d/.test(tok) ? '#ffad5a' : KW.test(tok) ? '#ff7ad9'
        : /^\w/.test(tok) && next === '(' ? '#6ff2ff' : /^\w/.test(tok) ? (bright ? '#f2f4ff' : '#ffffff') : '#dfe3ff';
    g.fillText(tok, px, y);
    px += g.measureText(tok).width;
  }
}
// u across the deck: lateral -WI..WI; v: one tile, canvas top = the forward end
const lx = (lat, w) => ((lat + WI) / (2 * WI)) * w;
function deckTexture(renderer, role, seed) {
  const R = ROLE[role] ?? ROLE.shared;
  return canvasTex(renderer, 1024, 1024, (g, w, h) => {
    const x0 = lx(-12, w), x1 = lx(12, w);
    g.fillStyle = R.gutter; g.fillRect(0, 0, w, h);
    g.fillStyle = R.lane; g.fillRect(x0, 0, x1 - x0, h);
    // file-tab header at the panel seam
    g.fillStyle = '#1a1f4a'; g.fillRect(x0, 0, x1 - x0, 58);
    for (let t = 0; t < 2; t++) {
      const tx = x0 + 10 + t * 250;
      g.fillStyle = t ? '#2b3170' : R.lane; roundRect(g, tx, 8, 240, 52, 10); g.fill();
      if (!t) { g.fillStyle = R.accent; g.fillRect(tx, 8, 240, 6); }
      g.font = `bold 28px ${MONO}`; g.textBaseline = 'middle'; g.textAlign = 'left';
      g.fillStyle = t ? '#9aa3d8' : '#ffffff'; g.fillText(t ? 'notes.md' : R.file, tx + 16, 36);
      g.fillStyle = '#9aa3d8'; g.fillText('x', tx + 212, 36);
    }
    // code rows
    const rowH = 46, top = 70;
    let s = seed;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647; // fixed pattern (no Math.random: keeps sims seeded)
    for (let r = 0, y = top; y + rowH <= h - 4; r++, y += rowH) {
      const cy = y + rowH / 2, line = SNIPPET[(seed + r) % SNIPPET.length], d = rnd();
      if (d < 0.16 || d > 0.9) { // diff stripes: + added (green), - removed (red)
        const add = d < 0.16;
        g.fillStyle = add ? 'rgba(70,235,130,0.34)' : 'rgba(255,80,110,0.32)'; g.fillRect(x0, y + 2, x1 - x0, rowH - 4);
        g.fillStyle = add ? '#5dff9a' : '#ff6a86'; g.fillRect(x0, y + 2, 8, rowH - 4);
        g.font = `bold 32px ${MONO}`; g.fillText(add ? '+' : '-', x0 + 16, cy);
      } else if (r === 7) { g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x0, y + 2, x1 - x0, rowH - 4); }
      g.font = `bold 30px ${MONO}`; codeLine(g, line, x0 + 44 + (r % 3) * 6, cy, false);
      // line numbers in the left gutter, minimap bars on the right
      g.textAlign = 'right'; g.fillStyle = r === 7 ? '#ffffff' : '#8f9ad8'; g.font = `bold 34px ${MONO}`;
      g.fillText(String(seed * 3 + r + 1), x0 - 22, cy); g.textAlign = 'left';
      const ind = line.length - line.trimStart().length;
      g.fillStyle = d < 0.16 ? '#5dff9a' : d > 0.9 ? '#ff6a86' : 'rgba(190,200,255,0.55)';
      g.fillRect(x1 + 30 + ind * 4, y + 14, Math.min(120, line.trim().length * 5), 14);
    }
    g.fillStyle = R.accent; g.globalAlpha = 0.35; g.fillRect(w - 30, 300, 16, 260); g.globalAlpha = 1; // scrollbar thumb
    // gutter dividers, panel seam and edge trim
    g.fillStyle = R.accent; g.fillRect(x0 - 6, 0, 6, h); g.fillRect(x1, 0, 6, h);
    g.fillRect(0, 0, 8, h); g.fillRect(w - 8, 0, 8, h);
    g.fillStyle = 'rgba(10,12,40,0.9)'; g.fillRect(0, h - 4, w, 4);
  });
}
function codeTexture(renderer) {
  return canvasTex(renderer, 1024, 1024, (g, w, h) => {
    const x0 = lx(-12.5, w), x1 = lx(12.5, w);
    g.fillStyle = '#121430'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1b1e44'; g.fillRect(0, 0, x0, h); g.fillRect(x1, 0, w - x1, h);
    g.textBaseline = 'middle';
    const rowH = 56;
    for (let r = 0, y = 6; y + rowH <= h; r++, y += rowH) {
      const cy = y + rowH / 2, line = SNIPPET[(r + 3) % SNIPPET.length];
      if (r === 9) { g.fillStyle = 'rgba(111,242,255,0.16)'; g.fillRect(0, y, w, rowH); }
      g.textAlign = 'left'; g.font = `bold 42px ${MONO}`; codeLine(g, line, x0 + 30, cy, true);
      g.textAlign = 'right'; g.fillStyle = r === 9 ? '#6ff2ff' : '#5f6aa8'; g.font = `bold 40px ${MONO}`;
      g.fillText(String(r + 101), x0 - 24, cy); // gutters up both halfpipe walls
      g.textAlign = 'left'; g.fillText(String(r + 101), x1 + 24, cy);
    }
    g.fillStyle = '#6ff2ff'; g.fillRect(x0 - 6, 0, 6, h); g.fillRect(x1, 0, 6, h); g.fillRect(0, 0, 8, h); g.fillRect(w - 8, 0, 8, h);
  });
}
// file tabs along the rails: white tabs (tinted by the role colour) with dark filenames reading along the road
const FILES = ['kart.js', 'road.ts', 'lap.test.js', 'README.md', 'drift.rs', 'nitro.py', 'SYSTEM.md', 'tokens.json'];
function tabTexture(renderer, k0) {
  return canvasTex(renderer, 128, 2048, (g, w, h) => {
    g.fillStyle = '#20264e'; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 4; k++) {
      const y = k * 512;
      g.fillStyle = k % 2 ? '#d9dcf5' : '#ffffff'; roundRect(g, 10, y + 10, w - 20, 492, 18); g.fill();
      g.fillStyle = '#20264e'; g.fillRect(10, y + 10, 12, 492);
      g.save(); g.translate(w / 2 + 6, y + 256); g.rotate(-Math.PI / 2);
      g.font = `bold 60px ${MONO}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = '#1a1f46'; g.fillText(FILES[(k0 + k) % FILES.length], -20, 0);
      g.fillStyle = '#7a84c0'; g.fillText('x', 210, 0);
      g.restore();
    }
  });
}

// Deck effects on top of the standard material: a pulsing caret lane down the middle and bright animated chevrons on
// the outside shoulder of corners (from the per-vertex signed curvature aCurve, + = turning toward +lateral).
const DECK_FX = /* glsl */`
  {
    float lat = (vMapUv.x - 0.5) * ${(2 * WI).toFixed(1)}, dist = vMapUv.y * uTile;
    float dash = step(fract(dist / 6.0), 0.55);
    float pulse = pow(fract((dist - uTime * 45.0) / 90.0), 6.0);
    totalEmissiveRadiance += uAccent * smoothstep(0.34, 0.16, abs(lat)) * dash * (0.45 + 3.2 * pulse);
    float on = smoothstep(0.004, 0.009, abs(vCurve)), ox = lat * (vCurve > 0.0 ? -1.0 : 1.0);
    if (on > 0.0 && ox > 12.7 && ox < 18.2) {
      float y = abs(fract(dist / 5.0) - 0.5);
      float ch = step(fract((ox + uTime * 5.0 - y * 5.0) / 2.8), 0.5);
      vec3 cc = mix(vec3(1.0, 0.82, 0.15), uAccent, step(0.5, fract(dist / 15.0)));
      totalEmissiveRadiance += cc * ch * on * 1.9;
    }
  }`;
function deckMaterial(tex, accent, tile, uTime, intensity) {
  const mat = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: intensity, roughness: 0.78, metalness: 0.0 }); // matte: no grazing-angle sky glare
  const uAccent = { value: new THREE.Color(accent) }, uTile = { value: tile };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime, uAccent, uTile });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aCurve;\nvarying float vCurve;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvCurve = aCurve;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uTime, uTile;\nuniform vec3 uAccent;\nvarying float vCurve;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + DECK_FX);
  };
  mat.customProgramCacheKey = () => 'context-deck';
  return mat;
}
// signed curvature per sample of route g (smoothed over +-4 samples), cached per route
const curvCache = new WeakMap();
function curvature(g) {
  let k = curvCache.get(g);
  if (k) return k;
  const { samples: S, N, ds } = g, W = 4;
  k = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = S[(i - W + N) % N].tangent, b = S[(i + W) % N].tangent, r = S[i].right;
    k[i] = ((b.x - a.x) * r.x + (b.y - a.y) * r.y + (b.z - a.z) * r.z) / (2 * W * ds);
  }
  curvCache.set(g, k);
  return k;
}

// geo: buildRouteGraph result; padMat: the shared boost-pad chevron shader. Returns { segments, pads, tower, update }.
export function createSetPieces(scene, renderer, geo, padMat) {
  const uTime = { value: 0 };
  const decks = {}; // one texture + material per role (shared across that role's segments)
  const deckFor = (role) => decks[role] ??= deckMaterial(deckTexture(renderer, role, { shared: 3, original: 11, summary: 19 }[role] ?? 3),
    (ROLE[role] ?? ROLE.shared).accent, DECK_TILE, uTime, 0.1);
  const codeMat = deckMaterial(codeTexture(renderer), '#6ff2ff', CODE_TILE, uTime, 0.3);
  const tabTex = tabTexture(renderer, 0);
  const across = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => { const l = a + ((b - a) * i) / n; return [l, 0, (l - a) / (b - a)]; });
  const railL = [[[-WI, 1.1, 0], [-WI, -0.4, 1]], [[-WO, 1.12, 0], [-WI, 1.1, 1]], [[-WO, -1.4, 0], [-WO, 1.12, 1]]];
  const under = [[[WO, -1.4, 0], [-WO, -1.4, 1]]];
  // the halfpipe's underside follows its curve: two edge points would span the raised walls as a flat lid karts drive through
  const underCode = [across(WO, -WO, 16).map(([l, , u]) => [l, -1.4, u])];
  const underMat = new THREE.MeshStandardMaterial({ color: 0x161a40, emissive: 0x3a3a9a, emissiveIntensity: 0.4, roughness: 0.7, side: THREE.DoubleSide });
  const segments = {};
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();

  for (const name of Object.keys(CONTEXT.routes.segments)) {
    const { g, r, at } = segmentView(geo, name);
    const i0 = Math.round(r.d0 / g.ds), n = Math.round(r.len / g.ds);
    const root = new THREE.Group(); root.name = 'context-seg-' + name;
    const code = name === HALFPIPE.segment, role = SEGMENT_ROLE[name];
    const accent = code ? '#6ff2ff' : (ROLE[role] ?? ROLE.shared).accent;
    const deckMat = code ? codeMat : deckFor(role);
    const railMat = new THREE.MeshStandardMaterial({ map: tabTex, color: new THREE.Color(accent).lerp(new THREE.Color(0xffffff), 0.35),
      emissive: accent, emissiveMap: tabTex, emissiveIntensity: 0.55, roughness: 0.4 });
    const K = curvature(g);
    // the bridge segment leaves a hole where the moving pads are
    const pieces = name === BRIDGE.segment
      ? [[i0, Math.round(BRIDGE.d0 / g.ds) - 1], [i0 + Math.round(BRIDGE.d1 / g.ds) + 1, n - Math.round(BRIDGE.d1 / g.ds) - 1]]
      : [[i0, n]];
    for (const [a, c] of pieces) {
      const strip = across(-WI, WI, code ? 16 : 6), deck = ribbon(g, a, c, [strip], code ? CODE_TILE : DECK_TILE);
      const curv = new Float32Array((c + 1) * strip.length);
      for (let rr = 0; rr <= c; rr++) curv.fill(K[(a + rr) % g.N], rr * strip.length, (rr + 1) * strip.length);
      deck.setAttribute('aCurve', new THREE.BufferAttribute(curv, 1));
      root.add(new THREE.Mesh(deck, deckMat));
      // left rail reads forward, right rail is built with a flipped v so its filenames are not mirrored
      const rails = [ribbon(g, a, c, railL, RAIL_TILE), ribbon(g, a, c, railL.map(mirror), -RAIL_TILE)];
      root.add(new THREE.Mesh(mergeGeometries(rails), railMat));
      rails.forEach((x) => x.dispose());
      root.add(new THREE.Mesh(ribbon(g, a, c, code ? underCode : under, 8), underMat));
    }
    // boost pads of this segment (from the first variant that drives it; same spot on every variant)
    const sp = CONTEXT.routes.segments[name].boostPads ?? [];
    if (sp.length && padMat) {
      const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(4, 6).rotateX(-Math.PI / 2), padMat, sp.length);
      sp.forEach(({ d, lat = 0 }, k) => {
        const s = at(d);
        p.copy(s.pos).addScaledVector(s.right, lat); p.y += 0.04 + g.surfaceY(Math.round((r.d0 + d) / g.ds) % g.N, lat);
        q.setFromEuler(e.set(-Math.asin(Math.max(-1, Math.min(1, s.tangent.y))), Math.atan2(s.tangent.x, s.tangent.z), 0, 'YXZ'));
        im.setMatrixAt(k, m4.compose(p, q, one));
      });
      root.add(im);
    }
    root.traverse((o) => { if (o.isMesh) o.receiveShadow = true; });
    scene.add(root);
    segments[name] = { root, samples: g.samples.slice(i0, i0 + n + 1), length: r.len, role };
  }

  // typing-indicator bridge: three rounded "typing dot" pads, each riding a big glowing dot that brightens as it rises
  const { g: bg, r: br } = segmentView(geo, BRIDGE.segment);
  const PL = BRIDGE.pad - 0.3, PR = Math.min(7, PL / 2 - 0.2), padShape = new THREE.Shape();
  padShape.moveTo(-WO + PR, -PL / 2); padShape.lineTo(WO - PR, -PL / 2); padShape.quadraticCurveTo(WO, -PL / 2, WO, -PL / 2 + PR);
  padShape.lineTo(WO, PL / 2 - PR); padShape.quadraticCurveTo(WO, PL / 2, WO - PR, PL / 2); padShape.lineTo(-WO + PR, PL / 2);
  padShape.quadraticCurveTo(-WO, PL / 2, -WO, PL / 2 - PR); padShape.lineTo(-WO, -PL / 2 + PR); padShape.quadraticCurveTo(-WO, -PL / 2, -WO + PR, -PL / 2);
  const padGeo = new THREE.ExtrudeGeometry(padShape, { depth: 1.0, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.3, bevelSegments: 2, curveSegments: 10 })
    .rotateX(-Math.PI / 2).translate(0, -1.1, 0);
  const dotGeo = new THREE.SphereGeometry(6.5, 32, 16);
  const pads = [0, 1, 2].map((k) => {
    const s = bg.samples[Math.round((br.d0 + BRIDGE.d0 + (k + 0.5) * BRIDGE.pad) / bg.ds) % bg.N];
    const pad = new THREE.Group(); pad.name = 'typing-dot-' + k;
    const deck = new THREE.Mesh(padGeo, new THREE.MeshStandardMaterial({ color: 0xa898ff, emissive: 0x6a5cff, emissiveIntensity: 0.3, roughness: 0.45 }));
    deck.receiveShadow = true;
    const dot = new THREE.Mesh(dotGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xc8b8ff, emissiveIntensity: 1.4, roughness: 0.2 }));
    dot.position.y = -5.4; dot.castShadow = true;
    pad.add(deck, dot);
    pad.position.copy(s.pos); pad.rotation.y = Math.atan2(s.tangent.x, s.tangent.z);
    pad.userData.baseY = s.pos.y; pad.userData.deck = deck.material; pad.userData.dot = dot.material;
    segments[BRIDGE.segment].root.add(pad);
    return pad;
  });

  // system prompt tower body (world.js wraps the rules text round it): a dark terminal pillar with glowing cyan / amber
  // rings and a blinking block cursor on top.
  const T = TOWER_BODY, tower = new THREE.Group(); tower.name = 'system-prompt-tower';
  const body = new THREE.Mesh(new THREE.CylinderGeometry(T.radius, T.radius * 1.08, T.height, 48, 1), new THREE.MeshStandardMaterial({ color: 0x10143a, emissive: 0x1d2a6e, emissiveIntensity: 0.6, roughness: 0.25, metalness: 0.4 }));
  body.position.y = T.height / 2;
  const ringMat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x4fe0ff, emissiveIntensity: 1.8 });
  const ringGeo = new THREE.TorusGeometry(T.radius + 0.9, 0.45, 8, 64).rotateX(Math.PI / 2);
  const rings = new THREE.InstancedMesh(ringGeo, ringMat, 6);
  for (let k = 0; k < 6; k++) rings.setMatrixAt(k, m4.makeTranslation(0, (T.height * (k + 0.5)) / 6, 0));
  const cursorMat = new THREE.MeshStandardMaterial({ color: 0xdffcff, emissive: 0x4fe0ff, emissiveIntensity: 1.6, roughness: 0.3 });
  const cursor = new THREE.Mesh(new THREE.BoxGeometry(T.radius * 0.7, T.radius * 1.1, T.radius * 0.7), cursorMat);
  cursor.position.y = T.height + T.radius * 0.55 + 1;
  tower.add(body, rings, cursor);
  tower.position.copy(T.base);
  scene.add(tower); // a landmark: stays even if the road spiralling round it is forgotten (like the rules text)

  return {
    segments, pads,
    update(time) {
      uTime.value = time;
      for (let k = 0; k < 3; k++) {
        const h = padHeight(k, time), lift = (h / BRIDGE.amp) * 0.5 + 0.5; // 0 low .. 1 high
        pads[k].position.y = pads[k].userData.baseY + h;
        pads[k].userData.deck.emissiveIntensity = 0.12 + 0.5 * lift;
        pads[k].userData.dot.emissiveIntensity = 0.6 + 1.6 * lift;
      }
      cursorMat.emissiveIntensity = (time * 1.6) % 1 < 0.55 ? 1.8 : 0.25;
    },
  };
}
