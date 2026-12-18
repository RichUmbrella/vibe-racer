// Art for The Context Window landmarks (landmarks.js): one shared label atlas (every word on every landmark), the
// label / glyph-tile / particle shaders, a lit "toy" material whose glow follows the instance colour, and the chunky
// vertex-coloured geometries (paren gates, rubber duck, spinner pill, stack frame slab, floating platform, code brick,
// diff + / - blocks, breakpoint dot, bug, caret). All text is original and short so it reads at speed.
import * as THREE from 'three';
import { assetGeometry } from '../../../assets.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const SANS = 'ui-rounded, "Nunito", "Segoe UI", system-ui, sans-serif';
const MONO = 'ui-monospace, "JetBrains Mono", Menlo, Consolas, monospace';

// ---------- label atlas: 2 x 16 cells of 1024 x 128 (8:1) ----------
export const CELL = { w: 1024, h: 128, cols: 2, rows: 16 };
// [key, style, text]. Gate sets: one per lap (calm reading, busy editing, chaotic shipping).
const LABEL_DEFS = [
  ['g0', 'call', 'read_file("lap1.ts")'], ['g1', 'call', 'grep("apex", "**/*")'], ['g2', 'call', 'plan(steps=12)'], ['g3', 'call', 'run_tests()'],
  ['g4', 'call', 'edit(road, +3, -1)'], ['g5', 'call', 'search("shortcut")'], ['g6', 'call', 'spawn_agent("pit_crew")'], ['g7', 'call', 'run_build()'],
  ['g8', 'call', 'git_commit("vroom")'], ['g9', 'call', 'retry(max=Infinity)'], ['g10', 'call', 'compact(context)'], ['g11', 'call', 'ship(--no-verify)'],
  ['pass', 'pass', '✓ PASS'], ['fail', 'fail', '✗ FAIL'],
  ['err', 'error', 'TypeError: brakes is undefined'],
  ['f0', 'frame', 'at drift (kart.js:42)'], ['f1', 'frame', 'at boost (turbo.js:7)'], ['f2', 'frame', 'at corner (apex.ts:88)'],
  ['f3', 'frame', 'at lap (race.js:3)'], ['f4', 'frame', 'at think (agent.js:1024)'], ['f5', 'frame', 'at retry (loop.js:∞)'],
  ['f6', 'frame', 'at summarize (ctx.js:200k)'], ['f7', 'frame', 'at <anonymous> (vibes.js:1)'],
  ['bp0', 'bp', '⏸ paused at line 88'], ['bp1', 'bp', '⏸ paused at line 404'], ['bp2', 'bp', 'watch: speed > 9000'],
  ['duck1', 'bubble', 'Have you tried explaining it?'], ['duck2', 'bubble', 'It works on my pond!'],
  ['think0', 'think', 'Thinking…'], ['think1', 'think', 'Still thinking…'], ['think2', 'think', 'THINKING HARDER!!'],
  ['insert', 'insert', '-- INSERT --'],
];
export const LABEL = Object.fromEntries(LABEL_DEFS.map(([k], i) => [k, i]));
export const FRAMES = 8, GATE_SETS = 3, GATES_PER_SET = 4;

function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function fit(g, text, size, maxW, family, weight = 'bold') {
  let s = size;
  g.font = `${weight} ${s}px ${family}`;
  while (s > 14 && g.measureText(text).width > maxW) { s -= 2; g.font = `${weight} ${s}px ${family}`; }
  return g.measureText(text).width;
}
// coloured runs: function name, punctuation, strings, numbers
function syntax(g, text, x, y) {
  let px = x;
  for (const m of text.matchAll(/"[^"]*"|\d+|\w+(?=\()|\w+|\s+|./g)) {
    const tok = m[0];
    g.fillStyle = tok.startsWith('"') ? '#ffe46b' : /^\d/.test(tok) ? '#ffad5a' : /^\w/.test(tok) && text[m.index + tok.length] === '(' ? '#6ff2ff'
      : /^\w/.test(tok) ? '#ffffff' : /[()]/.test(tok) ? '#ff7ad9' : '#dfe3ff';
    g.fillText(tok, px, y); px += g.measureText(tok).width;
  }
}
function drawCell(g, style, text) {
  const W = CELL.w, H = CELL.h, x = 8, y = 10, w = W - 16, h = H - 20;
  g.textBaseline = 'middle';
  const panel = (fill, stroke, r = 34) => { roundRect(g, x, y, w, h, r); g.fillStyle = fill; g.fill(); g.lineWidth = 8; g.strokeStyle = stroke; g.stroke(); };
  if (style === 'call') {
    panel('#141a46', '#6ff2ff', 26);
    const tw = fit(g, text, 74, w - 70, MONO); g.textAlign = 'left'; syntax(g, text, (W - tw) / 2, H / 2 + 3);
  } else if (style === 'frame') {
    panel('#2a1638', '#ff6a8a', 18);
    const at = text.indexOf('('), head = text.slice(0, at), file = text.slice(at);
    fit(g, text, 62, w - 60, MONO); g.textAlign = 'left';
    g.fillStyle = '#ffd0dc'; g.fillText(head, 36, H / 2 + 2);
    const hx = 36 + g.measureText(head).width;
    g.fillStyle = '#7fd8ff'; g.fillText(file, hx, H / 2 + 2);
    g.fillRect(hx + 18, H / 2 + 30, g.measureText(file).width - 36, 4);
  } else if (style === 'error') {
    panel('#d81e4a', '#ffffff', 18); fit(g, text, 62, w - 60, MONO); g.textAlign = 'center'; g.fillStyle = '#ffffff'; g.fillText(text, W / 2, H / 2 + 2);
  } else if (style === 'pass' || style === 'fail') {
    const ok = style === 'pass';
    roundRect(g, 260, y, W - 520, h, h / 2); g.fillStyle = ok ? '#25d46a' : '#ff2f4a'; g.fill();
    g.lineWidth = 12; g.strokeStyle = '#ffffff'; g.stroke();
    fit(g, text, 88, W - 600, SANS, '900'); g.textAlign = 'center'; g.lineWidth = 10; g.strokeStyle = ok ? '#0a5a2a' : '#6a0a1a';
    g.strokeText(text, W / 2, H / 2 + 4); g.fillStyle = '#ffffff'; g.fillText(text, W / 2, H / 2 + 4);
  } else if (style === 'bubble') {
    panel('#ffffff', '#1a1f4a', h / 2); fit(g, text, 70, w - 90, SANS, '800'); g.textAlign = 'center'; g.fillStyle = '#1a1f4a'; g.fillText(text, W / 2, H / 2 + 3);
  } else if (style === 'bp') {
    panel('#1a1030', '#ff3a5a', h / 2);
    g.fillStyle = '#ff3a5a'; g.beginPath(); g.arc(70, H / 2, 30, 0, Math.PI * 2); g.fill();
    fit(g, text, 66, w - 150, MONO); g.textAlign = 'left'; g.fillStyle = '#ffffff'; g.fillText(text, 120, H / 2 + 2);
  } else if (style === 'think') {
    panel('#5a2ad8', '#d8c8ff', h / 2); fit(g, text, 76, w - 90, SANS, '900'); g.textAlign = 'center'; g.fillStyle = '#ffffff'; g.fillText(text, W / 2, H / 2 + 4);
  } else {
    panel('#0d1030', '#b8ff5a', 14); fit(g, text, 78, w - 90, MONO); g.textAlign = 'center'; g.fillStyle = '#b8ff5a'; g.fillText(text, W / 2, H / 2 + 3);
  }
}
export function labelAtlas(anisotropy) {
  const c = document.createElement('canvas'); c.width = CELL.w * CELL.cols; c.height = CELL.h * CELL.rows;
  const g = c.getContext('2d');
  LABEL_DEFS.forEach(([, style, text], i) => {
    g.save(); g.translate((i % CELL.cols) * CELL.w, Math.floor(i / CELL.cols) * CELL.h);
    drawCell(g, style, text); g.restore();
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = anisotropy;
  return t;
}

// ---------- materials ----------
const FOG_FADE = /* glsl */`
  float fogFade() {
    #ifdef USE_FOG
      return 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
    #else
      return 1.0;
    #endif
  }`;
// Unit-plane text labels (instanced): aCell picks the atlas cell, aBill = 1 faces the camera, instance colour tints.
// Readable from both sides (the back face mirrors u back). Alpha-cutout, so they sort like solid geometry.
export function labelMaterial(map) {
  return new THREE.ShaderMaterial({
    fog: true, side: THREE.DoubleSide,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uMap: { value: map } },
    vertexShader: /* glsl */`
      attribute float aCell; attribute float aBill;
      varying vec2 vUv; varying float vU0; varying vec3 vTint;
      #include <fog_pars_vertex>
      void main() {
        float col = mod(aCell, ${CELL.cols}.0), row = floor(aCell / ${CELL.cols}.0);
        vU0 = col / ${CELL.cols}.0;
        vUv = vec2((col + uv.x) / ${CELL.cols}.0, 1.0 - (row + 1.0 - uv.y) / ${CELL.rows}.0);
        vTint = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #endif
        vec4 mvPosition;
        if (aBill > 0.5) {
          vec4 c = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mvPosition = c + vec4(position.x * length(instanceMatrix[0].xyz), position.y * length(instanceMatrix[1].xyz), 0.0, 0.0);
        } else {
          mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; varying vec2 vUv; varying float vU0; varying vec3 vTint;
      #include <fog_pars_fragment>
      void main() {
        vec2 uv = vUv;
        if (!gl_FrontFacing) uv.x = 2.0 * vU0 + ${1 / CELL.cols} - uv.x;
        vec4 t = texture2D(uMap, uv);
        if (t.a < 0.5) discard;
        gl_FragColor = vec4(t.rgb * vTint, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}
// Additive glyph tiles laid on the road ahead of the caret: aCell picks a glyph of the 4x4 atlas, instance colour = brightness.
export function tileMaterial(map) {
  return new THREE.ShaderMaterial({
    fog: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uMap: { value: map } },
    vertexShader: /* glsl */`
      attribute float aCell; varying vec2 vUv; varying vec3 vTint;
      #include <fog_pars_vertex>
      void main() {
        vUv = (vec2(mod(aCell, 4.0), 3.0 - floor(aCell / 4.0)) + uv) / 4.0;
        vTint = instanceColor;
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; varying vec2 vUv; varying vec3 vTint;
      #include <fog_pars_fragment>
      ${FOG_FADE}
      void main() {
        vec2 e = abs(fract(vUv * 4.0) - 0.5);
        float frame = smoothstep(0.5, 0.44, max(e.x, e.y)) * 0.35; // a faint cell frame round each glyph
        float a = texture2D(uMap, vUv).a + frame;
        gl_FragColor = vec4(vTint * a * fogFade(), 1.0);
      }`,
  });
}
// Additive round particles (caret sparks, confetti): per-vertex colour and size.
export function particleMaterial() {
  return new THREE.ShaderMaterial({
    fog: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uScale: { value: 600 } },
    vertexShader: /* glsl */`
      attribute vec3 color; attribute float size; varying vec3 vCol; uniform float uScale;
      #include <fog_pars_vertex>
      void main() {
        vCol = color;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = size * uScale / max(1.0, -mvPosition.z);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vCol;
      #include <fog_pars_fragment>
      ${FOG_FADE}
      void main() {
        vec2 p = gl_PointCoord - 0.5; float d = dot(p, p);
        if (d > 0.25) discard;
        gl_FragColor = vec4(vCol * (1.0 - d * 3.2) * fogFade(), 1.0);
      }`,
  });
}
// Lit toy plastic whose glow follows the vertex x instance colour (instance colour > 1 = lit up).
export function toyMaterial(glow = 0.35, extra = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.05, emissive: 0xffffff, emissiveIntensity: glow, ...extra });
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance *= vColor.rgb;');
  };
  m.customProgramCacheKey = () => 'context-landmark-toy';
  return m;
}

// ---------- geometry ----------
// Landmark shapes are modelled in Blender (studio/packs/context.py -> models/context.glb), with the sizes, pivots and
// facing these functions always had. Local +z = road forward, +x = driver's left.
const ctx = (name) => { const g = assetGeometry('context', name); g.computeBoundingSphere(); return g; };
// Function-call gate: "(" and ")" pillars either side of the road plus a name slab on top (label sits in front, z -0.9).
// Pillars clear the rails (|x| >= 20.5).
export const GATE = { labelY: 33.5, labelW: 44, labelH: 5.5 };
export const gateGeometry = () => ctx('Gate');
// The rubber duck: body (+ the glowing puddle it floats on) and a head on a separate pivot (origin = neck).
export const duckGeometry = () => ({ body: ctx('DuckBody'), head: ctx('DuckHead'), neck: new THREE.Vector3(0, 15.5, 9) });
// One pill of the loading spinner (long axis along local x = tangent of the ring).
export const spinnerGeometry = () => ctx('Spinner');
// A stack frame slab (the label goes on its road-facing side, local x).
export const SLAB = { w: 14, h: 2.5, d: 2.8 };
export const slabGeometry = () => ctx('Slab'); // long side along the road (local z)
// Floating work platform: a code-block slab with a glowing top rim and a thruster underneath.
export const platformGeometry = () => ctx('Platform');
export const brickGeometry = () => ctx('Brick');
export const plusGeometry = () => ctx('Plus');
export const minusGeometry = () => ctx('Minus');
// Breakpoint: a big red gutter dot with a white rim, facing local z.
export const breakpointGeometry = () => ctx('Breakpoint');
// A little friendly bug (about 3 units long, nose = +z).
export const bugGeometry = () => ctx('Bug');
// The caret: a tall I-beam with serif bars and a halo ring at its foot.
export const caretGeometry = () => ctx('Caret');
