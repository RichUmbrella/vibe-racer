// Generated canvas textures: asphalt with lane markings, curbs, shoulder grass, block wall, checker, banner, sponsor atlas, grass detail.
import * as THREE from 'three';
import { mulberry32 } from './noise.js';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })];
}

function finish(c, renderer, { repeat = false, srgb = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  return t;
}

// Per-pixel speckle noise over the current canvas.
function speckle(ctx, w, h, amount, rand) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rand() - 0.5) * amount;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

function blotches(ctx, w, h, count, color, rMin, rMax, rand) {
  for (let i = 0; i < count; i++) {
    const x = rand() * w, y = rand() * h, r = rMin + rand() * (rMax - rMin);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    // draw wrapped copies so the tile stays seamless
    for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) {
      ctx.save(); ctx.translate(ox, oy); ctx.fillRect(x - r, y - r, r * 2, r * 2); ctx.restore();
    }
  }
}

// One tile = full road width (24 units) across u, 24 units along v. Clean smooth asphalt, bold white edges, dashed centre.
export function asphaltTexture(renderer) {
  const W = 1024, H = 1024, px = W / 24;
  const [c, ctx] = canvas(W, H);
  const rand = mulberry32(11);
  ctx.fillStyle = '#5a5d68';
  ctx.fillRect(0, 0, W, H);
  blotches(ctx, W, H, 50, 'rgba(40,42,52,0.07)', 20, 90, rand);
  blotches(ctx, W, H, 30, 'rgba(130,128,136,0.06)', 16, 70, rand);
  speckle(ctx, W, H, 16, rand);
  for (let i = 0; i < 6000; i++) {
    const v = 110 + rand() * 70;
    ctx.fillStyle = `rgba(${v},${v},${v + 8},${0.12 + rand() * 0.18})`;
    ctx.fillRect(rand() * W, rand() * H, 1.5, 1.5);
  }
  // bold solid edge lines and a dashed centre line
  ctx.fillStyle = '#fbfbf6';
  for (const lat of [-11.0, 11.0]) ctx.fillRect((lat + 12) * px - 0.32 * px, 0, 0.64 * px, H);
  for (let k = 0; k < 2; k++) ctx.fillRect(12 * px - 0.2 * px, (k * 12 + 3.5) * px, 0.4 * px, 5 * px);
  speckle(ctx, W, H, 6, rand);
  return finish(c, renderer);
}

// Red/white stripes; one tile = 6 units along (v). Canvas x follows the curb profile u: bevelled flanks at both edges.
export function curbTexture(renderer) {
  const W = 128, H = 256, [c, ctx] = canvas(W, H);
  ctx.fillStyle = '#e8222c'; ctx.fillRect(0, 0, W, H / 2);
  ctx.fillStyle = '#fbfaf6'; ctx.fillRect(0, H / 2, W, H / 2);
  ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.fillRect(0, 0, W * 0.1, H); ctx.fillRect(W * 0.9, 0, W * 0.1, H); // flanks in shade
  ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(W * 0.1, 0, 4, H); ctx.fillRect(W * 0.9 - 4, 0, 4, H); // bevel highlights
  ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.fillRect(0, 0, W, 3); ctx.fillRect(0, H / 2, W, 3);
  speckle(ctx, W, H, 8, mulberry32(5));
  return finish(c, renderer);
}

// Lush mown grass with blade strokes and a few tiny flowers, tiling (8 units).
export function shoulderTexture(renderer) {
  const W = 512, [c, ctx] = canvas(W, W);
  const rand = mulberry32(23);
  ctx.fillStyle = '#6fc848'; ctx.fillRect(0, 0, W, W);
  blotches(ctx, W, W, 30, 'rgba(150,215,80,0.45)', 20, 70, rand);
  blotches(ctx, W, W, 30, 'rgba(50,140,50,0.35)', 16, 60, rand);
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 9000; i++) {
    const g = rand();
    ctx.strokeStyle = g < 0.5 ? 'rgba(170,230,100,0.55)' : 'rgba(46,130,40,0.5)';
    const x = rand() * W, y = rand() * W;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (rand() - 0.5) * 3, y - 3 - rand() * 5); ctx.stroke();
  }
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = rand() < 0.5 ? '#ffffff' : '#ffe14a';
    const x = rand() * W, y = rand() * W;
    for (let k = 0; k < 5; k++) { const a = k * 1.2566; ctx.beginPath(); ctx.arc(x + Math.cos(a) * 2.2, y + Math.sin(a) * 2.2, 1.8, 0, 6.283); ctx.fill(); }
  }
  speckle(ctx, W, W, 10, rand);
  return finish(c, renderer);
}

// Cream block wall. Canvas x = wall height (u, 4 courses per tile), canvas y = along the wall (v, 1 tile = 3 units).
export function stoneTexture(renderer) {
  const W = 256, H = 256, [c, ctx] = canvas(W, H);
  const rand = mulberry32(31);
  ctx.fillStyle = '#8f9bb0'; ctx.fillRect(0, 0, W, H);
  const courses = 4, cw = W / courses;
  for (let k = 0; k < courses; k++) {
    let y = k % 2 ? -40 : 0;
    while (y < H) {
      const bh = 60 + rand() * 50, t = 228 + rand() * 22;
      ctx.fillStyle = `rgb(${t},${t - 8},${t - 26})`;
      ctx.fillRect(k * cw + 3, y + 3, cw - 6, bh - 6);
      ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(k * cw + cw - 7, y + 3, 4, bh - 6); // rounded-edge highlight
      y += bh;
    }
  }
  speckle(ctx, W, H, 12, rand);
  return finish(c, renderer);
}

// Black/white checker for the start line: 16 x 2 squares.
export function checkerTexture(renderer) {
  const [c, ctx] = canvas(512, 64);
  for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) {
    ctx.fillStyle = (i + j) % 2 ? '#141414' : '#f8f8f8';
    ctx.fillRect(i * 32, j * 32, 32, 32);
  }
  const t = finish(c, renderer);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// Gantry banner with the game title.
export function bannerTexture(renderer, text, sub) {
  const [c, ctx] = canvas(1024, 160);
  const g = ctx.createLinearGradient(0, 0, 0, 160);
  g.addColorStop(0, '#2f8cff'); g.addColorStop(1, '#0b48c8');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 1024, 160);
  for (let i = 0; i < 32; i++) {
    ctx.fillStyle = i % 2 ? '#141414' : '#f8f8f8';
    ctx.fillRect(i * 32, 0, 32, 14); ctx.fillRect(i * 32 + (i % 2 ? -32 : 32), 146, 32, 14);
  }
  ctx.font = 'italic 900 92px "Arial Black", "Helvetica Neue", Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 16; ctx.strokeStyle = '#062a7a'; ctx.strokeText(text, 512, 72);
  ctx.lineWidth = 7; ctx.strokeStyle = '#ffffff'; ctx.strokeText(text, 512, 72);
  const tg = ctx.createLinearGradient(0, 30, 0, 115);
  tg.addColorStop(0, '#fff6a0'); tg.addColorStop(0.5, '#ffc21a'); tg.addColorStop(1, '#ff7a1a');
  ctx.fillStyle = tg; ctx.fillText(text, 512, 72);
  ctx.font = 'bold 24px Arial, sans-serif'; ctx.fillStyle = '#ffffff';
  ctx.fillText(sub, 512, 128);
  return finish(c, renderer);
}

// Parody AI-industry billboards (all made up), one per sign, in a 2-column atlas (tile = 512 x 256).
// Index i -> column i % 2, row floor(i / 2) from the top. [brand, tagline, background, brand colour, fine print]
export const SPONSORS = [
  ['DOWNLOAD MORE RAM', '64 GB FOR JUST ONE KIDNEY', '#1f6bff', '#ffffff', '*second kidney sold separately'],
  ['RAM-SOM', 'PRICES TRIPLED AGAIN. SORRY.', '#e8222c', '#ffe14a', '*memory not included'],
  ['GPUs 4 HUGS', 'NONE IN STOCK SINCE FOREVER', '#14b86a', '#ffffff', '*join the 9-year waitlist'],
  ['TOKEN BANK', '0% APR ON YOUR CONTEXT WINDOW', '#ffcf1a', '#222a44', '*interest paid in tokens'],
  ['HALLUCI-NATION', 'CONFIDENTLY WRONG SINCE DAY 1', '#c44dff', '#fff04a', '*sources: trust me bro'],
  ['RATE LIMIT SPA', 'RELAX. TRY AGAIN IN 5 HOURS', '#2ac0c8', '#ffffff', '*usage resets eventually'],
  ['PROMPT & CO.', 'ARTISANAL HAND-TYPED PROMPTS', '#ff8a1a', '#ffffff', '*please and thank you included'],
  ['VIBE CHECK', 'SHIP IT. TESTS ARE OPTIONAL', '#222a44', '#7dffb0', '*not liable for prod outages'],
  ['CONTEXT CO.', 'NOW WITH 3% MORE CONTEXT', '#2a3cd8', '#ff9ad0', '*we forgot what we were saying'],
  ['AGI NEXT WEEK', 'PROBABLY. MAYBE. TRUST US.', '#ff3b5c', '#ffffff', '*timeline subject to funding'],
  ['COOLANT COLA', 'NOW 40% DATACENTER WATER', '#0a8fd8', '#ffffff', '*do not drink the heatsink'],
  ['SUB-AGENT TEMPS', 'HIRE 500 INTERNS FOR 1 BUG', '#7a5af8', '#ffffff', '*they all write a README'],
  ['LGTM INSURANCE', 'WE NEVER READ THE DIFF', '#14c86a', '#102030', '*approved in 0.2 seconds'],
  ['SSD SAVINGS', 'TRADE YOUR CAR FOR 2 TB', '#ff6ab0', '#ffffff', '*car must have 4 wheels'],
];
export const SPONSOR_ROWS = Math.ceil(SPONSORS.length / 2);
export function sponsorAtlas(renderer) {
  const TW = 512, TH = 256, [c, ctx] = canvas(TW * 2, TH * SPONSOR_ROWS);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  SPONSORS.forEach(([name, tag, bg, fg, fine], i) => {
    const x = (i % 2) * TW, y = Math.floor(i / 2) * TH;
    ctx.fillStyle = '#ffffff'; ctx.fillRect(x, y, TW, TH);
    ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(x + 14, y + 14, TW - 28, TH - 28, 34); ctx.fill();
    // diagonal sheen stripes for a printed-vinyl look
    ctx.save(); ctx.beginPath(); ctx.roundRect(x + 14, y + 14, TW - 28, TH - 28, 34); ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    for (let k = -2; k < 8; k++) { ctx.beginPath(); ctx.moveTo(x + k * 90, y + TH); ctx.lineTo(x + k * 90 + 40, y + TH); ctx.lineTo(x + k * 90 + 140, y); ctx.lineTo(x + k * 90 + 100, y); ctx.fill(); }
    ctx.restore();
    ctx.font = 'italic 900 76px "Arial Black", "Helvetica Neue", Arial, sans-serif';
    ctx.lineWidth = 12; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.strokeText(name, x + TW / 2, y + 96, TW - 70);
    ctx.fillStyle = fg; ctx.fillText(name, x + TW / 2, y + 92, TW - 70);
    ctx.font = 'bold 30px Arial, sans-serif'; ctx.fillStyle = '#ffffff';
    ctx.fillText(tag, x + TW / 2, y + 162, TW - 80);
    ctx.font = 'italic 19px Arial, sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillText(fine, x + TW / 2, y + 206, TW - 100);
    ctx.font = 'bold 16px Arial, sans-serif'; ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.textAlign = 'right';
    ctx.fillText('AD', x + TW - 34, y + 36); ctx.textAlign = 'center';
  });
  const t = finish(c, renderer);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// Grass-blade detail (linear grey, mean ~0.9) multiplied over terrain vertex colours.
export function detailTexture(renderer) {
  const W = 256, [c, ctx] = canvas(W, W);
  const rand = mulberry32(41);
  ctx.fillStyle = '#e6e6e6'; ctx.fillRect(0, 0, W, W);
  blotches(ctx, W, W, 40, 'rgba(170,170,170,0.4)', 10, 40, rand);
  blotches(ctx, W, W, 30, 'rgba(255,255,255,0.5)', 8, 30, rand);
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 5000; i++) {
    const v = rand() < 0.5 ? 255 : 170;
    ctx.strokeStyle = `rgba(${v},${v},${v},0.55)`;
    const x = rand() * W, y = rand() * W;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (rand() - 0.5) * 2, y - 2 - rand() * 4); ctx.stroke();
  }
  speckle(ctx, W, W, 14, rand);
  return finish(c, renderer, { srgb: false });
}
