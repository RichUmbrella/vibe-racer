// Canvas textures for the Context Window sky spectacle (spectacle.js): the falling "ideas" atlas, the thought-cloud
// label, the colossal window frame's title bar, the lap-summary page headers and the "compacting" horizon band.
// All text is original; white or near-white on transparent so the shaders tint it. Power-of-two sizes with mipmaps.
import * as THREE from 'three';

const SANS = 'ui-rounded, "Nunito", "Segoe UI", system-ui, sans-serif';
const MONO = 'ui-monospace, "JetBrains Mono", Menlo, Consolas, monospace';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}
function tex(c, repeat = false) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  if (repeat) t.wrapS = THREE.RepeatWrapping;
  return t;
}
function fit(g, text, size, maxW, family, weight = 'bold') {
  let s = size;
  g.font = `${weight} ${s}px ${family}`;
  while (s > 12 && g.measureText(text).width > maxW) { s -= 2; g.font = `${weight} ${s}px ${family}`; }
}

// 4 cells of 128: lightbulb, "{ }", "?", "</>"
export function ideasAtlas() {
  const [c, g] = canvas(512, 128);
  g.fillStyle = '#ffffff'; g.strokeStyle = '#ffffff';
  g.shadowColor = '#ffffff'; g.shadowBlur = 10;
  // lightbulb: glass, neck, screw base, filament
  g.beginPath(); g.arc(64, 52, 32, Math.PI * 0.8, Math.PI * 2.2); g.lineTo(78, 90); g.lineTo(50, 90); g.closePath(); g.fill();
  g.fillRect(48, 94, 32, 7); g.fillRect(50, 104, 28, 7); g.fillRect(56, 114, 16, 5);
  g.globalCompositeOperation = 'destination-out'; g.lineWidth = 4;
  g.beginPath(); g.moveTo(54, 70); g.lineTo(58, 52); g.lineTo(64, 64); g.lineTo(70, 52); g.lineTo(74, 70); g.stroke();
  g.globalCompositeOperation = 'source-over';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  ['{ }', '?', '</>'].forEach((s, i) => { fit(g, s, 96, 112, MONO); g.fillText(s, 128 * (i + 1) + 64, 66); });
  return tex(c);
}

export function thinkingLabel() {
  const [c, g] = canvas(512, 128);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  fit(g, 'Thinking', 92, 480, SANS, '900');
  g.fillStyle = '#ffffff'; g.fillText('Thinking', 256, 66);
  return tex(c);
}

// title bar strip for one side of the window frame: three dots, a file-like title and a token budget
export function frameTitle() {
  const [c, g] = canvas(2048, 128);
  g.fillStyle = '#ffffff'; g.textBaseline = 'middle';
  for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(70 + i * 70, 64, 24, 0, Math.PI * 2); g.fill(); }
  g.textAlign = 'center';
  fit(g, 'context_window  —  turn 1 of ∞', 84, 1100, MONO);
  g.fillText('context_window  —  turn 1 of ∞', 1024, 66);
  g.textAlign = 'right';
  fit(g, 'tokens: lots', 64, 420, MONO, 'normal');
  g.fillText('tokens: lots', 2000, 66);
  return tex(c);
}

// four headers stacked (128 tall each): "Summary of lap 1" .. "Summary of lap 4"
export function summaryHeaders() {
  const [c, g] = canvas(1024, 512);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#ffffff';
  for (let i = 0; i < 4; i++) { const s = `Summary of lap ${i + 1}`; fit(g, s, 96, 960, SANS, '900'); g.fillText(s, 512, i * 128 + 66); }
  return tex(c);
}

// horizon band text for the lap-3 compaction, repeated round the sky
export function compactBand() {
  const [c, g] = canvas(1024, 128);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#ffffff';
  fit(g, 'COMPACTING CONTEXT  ▸  KEEPING WHAT MATTERS  ▸', 80, 1000, MONO);
  g.fillText('COMPACTING CONTEXT  ▸  KEEPING WHAT MATTERS  ▸', 512, 66);
  return tex(c, true);
}
