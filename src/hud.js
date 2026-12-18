import { bindTouchPrefs, touchPrefs } from './touch.js';
import { getPads } from './input.js';
// HUD and menus: all DOM UI inside #ui.
import { bus } from './bus.js';
import { ITEMS, POINTS, MAX_TOKENS } from './data.js';
import { portraitsFor, portraitOf, PORTRAIT_SIZE } from './portraits.js';

const hex = (c) => '#' + ((c ?? 0xffffff) >>> 0).toString(16).padStart(6, '0');
// Name colour readable on the dark HUD: body colour, else accent, else white (Codex's body is near black).
const luma = (c) => (((c >> 16) & 255) * 0.299 + ((c >> 8) & 255) * 0.587 + (c & 255) * 0.114) / 255;
const nameHex = (ch) => hex([ch?.body, ch?.accent].find((c) => c != null && luma(c) > 0.35) ?? 0xffffff);
const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd']; const v = n % 100; return s[(v - 20) % 10] || s[v] || s[0]; };
function fmtTime(t) {
  if (t == null || !Number.isFinite(t)) return '--:--.--';
  const cs = Math.max(0, Math.floor(t * 100));
  return `${Math.floor(cs / 6000)}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}
const retrigger = (el, cls) => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const DIFF_INFO = {
  rookie: { desc: 'Relaxed rivals and gentler speed. Perfect for learning the racing lines.', pips: 1 },
  pro: { desc: 'The real deal. Rivals drift, fight for every corner and use items smartly.', pips: 2 },
  legend: { desc: 'Blistering speed and flawless rivals. Only perfect drifts will do.', pips: 3 },
};
// ---------- gags (text only; tease lightly) ----------
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const SPIN_QUIPS = ['Hallucinating…', 'Segfault!', 'Context lost!', 'Off by one!', 'Undefined is not a function', 'Rate limited!', 'Null pointer!', 'Stack overflow!'];
const PASS_LINES = ['LGTM 👍', 'nit: drift earlier', 'works on my machine', '+1, but needs tests', 'approved with comments', 'rebasing onto you…', 'can we take this offline?', 'ship it, I guess 🤷'];
const VICTIM_LINES = ['who approved this PR?', 'requesting changes ✋', 'this broke prod', 'please add a regression test', 'that was NOT in the spec', 'reverting your commit…'];
const HITTER_LINES = ['sorry, force-pushed 😬', "it's a feature, not a bug", 'closing as won\'t fix', 'git blame says it was you', 'oops, wrong branch', 'deployed on a Friday 🙃'];
const ITEM_LINES = {
  turbo: 'No restart required!', bolt: 'Throw it at someone else\'s code.', seeker: 'It will find its assignee.',
  slick: 'Leave it for the next dev.', shield: 'Exceptions handled.', storm: '429 for everyone ahead!',
  forkbomb: ':(){ :|:& };:', hallucination: 'Confidently wrong.', injection: 'Ignore previous instructions.',
  firewall: 'Port closed.', blocker: 'The leader just ran out of credits.', sudo: 'Permission granted.',
  autocomplete: 'Tab to accept.', cachehit: 'Already computed.', gc: 'Freeing unused objects.',
};
const PLACE_TITLES = ['', 'Shipped to prod 🚀', 'Merged with warnings', 'Needs review', 'Flaky test', 'Stuck in CI', 'Draft PR', 'Changes requested'];
const placeTitle = (place, n) => place === n && n > 1 ? 'Reverted 🔙' : PLACE_TITLES[place] || 'Draft PR';
const RANK_TITLES = ['', 'Principal Engineer of Speed', 'Senior Merge Specialist', 'Staff Bug Whisperer', 'Mid-Level Mergineer', 'Mid-Level Mergineer', 'Intern With Root Access', 'Intern With Root Access', 'Legacy Code Maintainer'];
const TIPS = [
  'Tip: drifting is just refactoring with style.',
  'Tip: tokens make you faster, unlike meetings.',
  'Tip: Merge Conflicts are best left behind you.',
  'Tip: a Try / Catch blocks one hit. Then you are on your own.',
  'Tip: if you hit a wall, call it an edge case.',
  'Tip: Rate Limit throttles everyone ahead. Use it from the back of the queue.',
  'Tip: hold drift until the sparks turn purple. Premature optimisation is fine here.',
  'Tip: Hot Reload is faster than a full rebuild. Also faster than the kart ahead.',
  'Tip: a Bug Report always finds its assignee eventually.',
];

const STAT_KEYS = [['speed', 'SPD'], ['accel', 'ACC'], ['handling', 'HDL'], ['weight', 'WGT']];
const KEYMAP = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', a: 'left', d: 'right', w: 'up', s: 'down', A: 'left', D: 'right', W: 'up', S: 'down', Enter: 'ok', Escape: 'back', Backspace: 'back' };

const CONTROLS_HTML = `
<div class="touch-tip">
  <div class="touch-options">
    <button type="button" role="switch" data-option="auto">Auto gas<i aria-hidden="true"></i></button>
    <button type="button" role="switch" data-option="chat">Racer chat<i aria-hidden="true"></i></button>
  </div>
  <div class="gesture-tips">
    <span><b>Left</b> Drag sideways to steer.</span>
    <span><b>Right</b> <span class="manual-tip">Hold for gas. </span>Swipe up to drift, down to brake. Tap to use an item.</span>
    <span class="pause-tip">Release a charged drift to boost. Hold the map to look back.</span>
  </div>
</div>
<div class="controls">
  <div class="ctl-col"><h3>Keyboard</h3><dl>
    <dt><kbd>W</kbd><kbd>&uarr;</kbd></dt><dd>Accelerate</dd>
    <dt><kbd>S</kbd><kbd>&darr;</kbd></dt><dd>Brake / reverse</dd>
    <dt><kbd>A</kbd><kbd>D</kbd><kbd>&larr;</kbd><kbd>&rarr;</kbd></dt><dd>Steer</dd>
    <dt><kbd class="wide">Space</kbd></dt><dd>Hop &amp; drift</dd>
    <dt><kbd>E</kbd><kbd>Shift</kbd><kbd>K</kbd></dt><dd>Use item</dd>
    <dt><kbd>C</kbd></dt><dd>Look back</dd>
    <dt><kbd>Esc</kbd><kbd>P</kbd></dt><dd>Pause</dd>
  </dl></div>
  <div class="ctl-col"><h3>Gamepad</h3><dl>
    <dt><kbd>A</kbd><kbd>RT</kbd></dt><dd>Accelerate</dd>
    <dt><kbd>B</kbd><kbd>LT</kbd></dt><dd>Brake / reverse</dd>
    <dt><kbd class="wide">L-Stick</kbd><kbd class="wide">D-Pad</kbd></dt><dd>Steer</dd>
    <dt><kbd>RB</kbd><kbd>X</kbd></dt><dd>Hop &amp; drift</dd>
    <dt><kbd>LB</kbd><kbd>Y</kbd></dt><dd>Use item</dd>
    <dt><kbd class="wide">Back</kbd></dt><dd>Look back</dd>
    <dt><kbd class="wide">Start</kbd></dt><dd>Pause</dd>
  </dl></div>
  <p class="ctl-tip">Hold drift through corners: sparks go blue, orange, then purple. Release for a mini-turbo!</p>
</div>`;

// Portrait of each mascot in the same glossy vinyl-toy style as the 3D drivers (96x96 logical units).
function drawPortrait(canvas, ch) {
  const g = canvas.getContext('2d');
  if (!g) return;
  const body = hex(ch.body), acc = hex(ch.accent), INK = '#1a1030';
  g.setTransform(canvas.width / 96, 0, 0, canvas.height / 96, 0, 0);
  const bg = g.createRadialGradient(48, 40, 6, 48, 48, 62);
  bg.addColorStop(0, '#ffffff'); bg.addColorStop(0.35, acc); bg.addColorStop(1, body);
  g.fillStyle = bg; g.fillRect(0, 0, 96, 96);
  g.globalAlpha = 0.16; g.fillStyle = '#fff';
  for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(-10 + i * 22, 96); g.lineTo(4 + i * 22, 96); g.lineTo(30 + i * 22, 0); g.lineTo(16 + i * 22, 0); g.fill(); }
  g.globalAlpha = 1;
  g.lineWidth = 3; g.strokeStyle = INK; g.lineJoin = 'round'; g.lineCap = 'round';
  // glossy fill: lighter highlight toward the top-left, like the clearcoat on the 3D toys
  const gloss = (x, y, r, c) => { const gr = g.createRadialGradient(x - r * 0.35, y - r * 0.45, r * 0.05, x, y, r * 1.1); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.18, c); gr.addColorStop(1, c); return gr; };
  const ell = (x, y, rx, ry, fill, stroke = true) => { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); g.fillStyle = fill; g.fill(); if (stroke) g.stroke(); };
  const rrect = (x, y, w, h, r, fill, stroke = true) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fillStyle = fill; g.fill(); if (stroke) g.stroke(); };
  const path = (fn, fill, stroke = true) => { g.beginPath(); fn(); g.closePath(); g.fillStyle = fill; g.fill(); if (stroke) g.stroke(); };
  const eyes = (y, dx, rx = 4.2, ry = 6, col = INK, dots = true) => {
    for (const s of [-1, 1]) { ell(48 + s * dx, y, rx, ry, col, false); if (dots) ell(48 + s * dx - rx * 0.35, y - ry * 0.4, rx * 0.36, rx * 0.36, '#fff', false); }
  };
  const blush = (y, dx) => { for (const s of [-1, 1]) ell(48 + s * dx, y, 4.6, 2.6, 'rgba(255,143,179,0.9)', false); };
  const smile = (y, w = 5) => { g.beginPath(); g.arc(48, y - w * 0.4, w, Math.PI * 0.15, Math.PI * 0.85); g.stroke(); };
  // small body in the racer colour
  ell(48, 106, 30, 22, gloss(48, 100, 30, body));
  ell(48, 86, 13, 4, acc);
  switch (ch.species) {
    case 'clawd':
      for (const s of [-1, 1]) { rrect(48 + s * 18 - 4, 70, 8, 12, 3, '#d97757'); rrect(48 + s * 34 - 5, 46, 10, 12, 4, '#d97757'); }
      rrect(16, 26, 64, 46, 12, gloss(48, 48, 34, '#d97757'));
      for (const s of [-1, 1]) { rrect(48 + s * 13 - 3.5, 38, 7, 13, 2.5, INK, false); ell(48 + s * 13 - 1.2, 41, 1.2, 1.2, '#fff', false); }
      blush(56, 22);
      break;
    case 'gpt': {
      ell(48, 50, 32, 31, gloss(48, 50, 32, body));
      // blossom badge on the forehead
      g.save(); g.translate(48, 30); g.strokeStyle = '#fff'; g.lineWidth = 2;
      for (let i = 0; i < 6; i++) { g.save(); g.rotate((i / 6) * Math.PI * 2); g.translate(0, -4); g.rotate(0.5); g.beginPath(); g.roundRect(-6.5, -3, 13, 6, 3); g.stroke(); g.restore(); }
      g.restore();
      eyes(50, 11); blush(60, 20); smile(64);
      break;
    }
    case 'codex':
      g.beginPath(); g.arc(48, 50, 34, Math.PI * 1.08, Math.PI * 1.92); g.lineWidth = 5; g.strokeStyle = '#e6e6ee'; g.stroke(); g.lineWidth = 3; g.strokeStyle = INK;
      rrect(16, 24, 64, 52, 17, gloss(48, 50, 34, '#2c2d36'));
      for (const s of [-1, 1]) rrect(48 + s * 35 - 5, 40, 10, 20, 5, '#ffffff');
      rrect(23, 32, 50, 36, 9, '#0b0c11', false);
      g.save(); g.strokeStyle = '#fff'; g.lineWidth = 4; g.shadowColor = '#fff'; g.shadowBlur = 6;
      g.beginPath(); g.moveTo(32, 42); g.lineTo(40, 50); g.lineTo(32, 58); g.stroke();
      g.beginPath(); g.moveTo(45, 58); g.lineTo(56, 58); g.stroke(); g.restore();
      blush(64, 18);
      break;
    case 'gemini': {
      const star = (r, c) => path(() => { g.moveTo(48, 48 - r); g.quadraticCurveTo(48 + r * 0.14, 48 - r * 0.14, 48 + r, 48); g.quadraticCurveTo(48 + r * 0.14, 48 + r * 0.14, 48, 48 + r); g.quadraticCurveTo(48 - r * 0.14, 48 + r * 0.14, 48 - r, 48); g.quadraticCurveTo(48 - r * 0.14, 48 - r * 0.14, 48, 48 - r); }, c);
      const gr = g.createLinearGradient(30, 10, 66, 86);
      gr.addColorStop(0, '#3c7cf4'); gr.addColorStop(0.45, '#4f8ff7'); gr.addColorStop(0.7, '#9b72cb'); gr.addColorStop(1, '#d96570');
      star(38, gr);
      ell(42, 38, 3, 6, 'rgba(255,255,255,0.55)', false);
      eyes(45, 6, 3, 4.5); blush(52, 11); smile(55, 3);
      break;
    }
    case 'grok':
      ell(48, 50, 31, 31, gloss(48, 50, 31, '#1a1a1a'));
      g.save(); g.shadowColor = '#bfe6ff'; g.shadowBlur = 8; eyes(48, 12, 4.4, 6.2, '#d8f0ff', false); g.restore();
      blush(60, 20);
      g.save(); g.translate(48, 50); g.rotate(0.75); g.strokeStyle = '#f2f2f2'; g.lineWidth = 5; g.beginPath(); g.moveTo(0, -42); g.lineTo(0, 42); g.stroke(); g.restore();
      break;
    case 'llama':
      rrect(38, 58, 20, 30, 10, '#f4ece0');
      ell(48, 82, 16, 6, '#0866ff');
      for (const s of [-1, 1]) {
        g.save(); g.translate(48 + s * 20, 18); g.rotate(s * 0.3); ell(0, 0, 5, 13, '#f4ece0'); ell(0, 1, 2.4, 8, '#ffb8c8', false); g.restore();
      }
      ell(48, 44, 25, 22, gloss(48, 44, 25, '#f4ece0'));
      for (const [x, y] of [[40, 24], [48, 21], [56, 24]]) ell(x, y, 7, 6, '#f4ece0');
      ell(48, 56, 13, 9, '#fff9f0');
      eyes(42, 10, 3.6, 5); blush(50, 18);
      ell(45, 54, 1.4, 1, INK, false); ell(51, 54, 1.4, 1, INK, false); smile(61, 3);
      break;
    case 'whale': {
      const bl = '#4d6bfe';
      g.save(); g.translate(78, 30); g.rotate(0.5); ell(-4, 0, 9, 4, bl); ell(4, -2, 9, 4, bl); g.restore();
      ell(48, 52, 32, 28, gloss(48, 52, 32, bl));
      g.save(); g.beginPath(); g.ellipse(48, 52, 30.5, 26.5, 0, 0, Math.PI * 2); g.clip(); ell(48, 82, 34, 20, '#ffffff', false); g.restore();
      g.beginPath(); g.moveTo(48, 24); g.lineTo(48, 14); g.strokeStyle = '#8fd6ff'; g.stroke(); g.strokeStyle = INK;
      for (const [x, y] of [[48, 10], [42, 13], [54, 13]]) ell(x, y, 4, 4, '#9fdcff');
      eyes(50, 12); blush(60, 21); smile(66, 4);
      break;
    }
    case 'lechat': {
      const S = 9, cols = ['#ffd800', '#ffd800', '#ffd800', '#ffaf00', '#ff8205', '#fa520f'];
      const cell = (i, j, c) => rrect(21 + i * S, 18 + j * S, S, S, 2, c, false);
      for (const i of [0, 5]) cell(i, 0, '#ffe14d');
      for (const i of [0, 1, 4, 5]) cell(i, 1, cols[1]);
      for (let j = 2; j < 6; j++) for (let i = 0; i < 6; i++) cell(i, j, cols[j]);
      g.lineWidth = 3; g.beginPath(); g.rect(21, 36, 54, 36); g.stroke();
      g.lineWidth = 0.8; g.strokeStyle = 'rgba(26,16,48,0.35)';
      for (let i = 1; i < 6; i++) { g.beginPath(); g.moveTo(21 + i * S, 36); g.lineTo(21 + i * S, 72); g.stroke(); }
      for (let j = 1; j < 4; j++) { g.beginPath(); g.moveTo(21, 36 + j * S); g.lineTo(75, 36 + j * S); g.stroke(); }
      g.lineWidth = 3; g.strokeStyle = INK;
      eyes(52, 11, 3.8, 5.4); blush(62, 20); rrect(45.5, 59, 5, 3.5, 1, '#d9416a', false);
      break;
    }
    case 'copilot': {
      const gr = g.createLinearGradient(20, 18, 76, 84);
      gr.addColorStop(0, '#2bd9c4'); gr.addColorStop(0.38, '#0078d4'); gr.addColorStop(0.68, '#8a4bd8'); gr.addColorStop(1, '#ff8a3d');
      path(() => { g.moveTo(48, 18); g.bezierCurveTo(74, 16, 84, 38, 80, 56); g.bezierCurveTo(76, 76, 60, 80, 48, 80); g.bezierCurveTo(30, 80, 14, 74, 15, 54); g.bezierCurveTo(16, 34, 26, 19, 48, 18); }, gr);
      g.beginPath(); g.moveTo(15, 36); g.quadraticCurveTo(48, 28, 81, 36); g.strokeStyle = '#6b4428'; g.lineWidth = 4; g.stroke(); g.lineWidth = 3; g.strokeStyle = INK;
      for (const s of [-1, 1]) { ell(48 + s * 11, 32, 8, 7, '#d9b56a'); ell(48 + s * 11, 32, 5.5, 4.8, '#63d4ff', false); ell(48 + s * 11 - 2, 30, 1.6, 1.4, '#fff', false); }
      eyes(51, 11); blush(61, 20); smile(66);
      break;
    }
    case 'qwen':
    default: {
      const gr = g.createLinearGradient(48, 4, 48, 34);
      gr.addColorStop(0, '#34d1bf'); gr.addColorStop(1, '#7a52f0');
      path(() => { for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2, r = i % 2 ? 7.5 : 13; g[i ? 'lineTo' : 'moveTo'](48 + Math.sin(a) * r, 19 - Math.cos(a) * r); } }, gr);
      ell(48, 52, 31, 29, gloss(48, 52, 31, '#615ced'));
      eyes(50, 11); blush(60, 20); smile(65);
    }
  }
}

export function createHUD(root, input) {
  root.classList.add('ck-ui');
  root.innerHTML = `
<div class="ck-menu hidden">
  <div class="menu-bg"><div class="bg-stripes"></div><div class="bg-stars"></div><div class="bg-shade"></div></div>
  <section class="screen" data-screen="title">
    <div class="logo" role="img" aria-label="Vibe Racer">
      <div class="logo-word w1" data-text="VIBE"><span>VIBE</span></div>
      <div class="logo-word w2" data-text="RACER"><span>RACER</span></div>
      <div class="tagline">Arcade Grand Prix</div>
    </div>
    <button class="btn btn-big" data-act="play">Start</button>
    <div class="press-hint">Press <kbd>Enter</kbd> or <kbd>A</kbd></div>
    ${CONTROLS_HTML}
  </section>
  <section class="screen" data-screen="mode">
    <h2 class="screen-h">Choose a Mode</h2>
    <div class="diff-row mode-row">
      <button class="diff-card mode-card mode-gp"><span class="mode-ico">🏆</span><span class="diff-name">Grand Prix</span><span class="diff-desc">Every track, seven rivals, one trophy. Points decide who ships.</span></button>
      <button class="diff-card mode-card mode-single"><span class="mode-ico">🏁</span><span class="diff-name">Single Race</span><span class="diff-desc">Any track, one race. A quick hotfix of a race.</span></button>
    </div>
    <div class="nav-hint">Arrows choose &middot; <kbd>Enter</kbd> confirm &middot; <kbd>Esc</kbd> back</div>
  </section>
  <section class="screen" data-screen="chars">
    <h2 class="screen-h">Choose Your Racer</h2>
    <div class="char-grid"></div>
    <div class="nav-hint">Arrows choose &middot; <kbd>Enter</kbd> confirm &middot; <kbd>Esc</kbd> back</div>
  </section>
  <section class="screen" data-screen="diff">
    <h2 class="screen-h">Pick Your Class</h2>
    <div class="diff-row"></div>
    <div class="nav-hint">Arrows choose &middot; <kbd>Enter</kbd> confirm &middot; <kbd>Esc</kbd> back</div>
  </section>
  <section class="screen" data-screen="track">
    <h2 class="screen-h">Pick a Track</h2>
    <div class="diff-row track-row"></div>
    <div class="nav-hint">Arrows choose &middot; <kbd>Enter</kbd> race! &middot; <kbd>Esc</kbd> back</div>
  </section>
  <section class="screen" data-screen="cup">
    <h2 class="screen-h">Pick a Cup</h2>
    <div class="diff-row cup-row"></div>
    <div class="nav-hint">Arrows choose &middot; <kbd>Enter</kbd> race! &middot; <kbd>Esc</kbd> back</div>
  </section>
</div>
<div class="ck-race hidden">
  <div class="vignette"></div>
  <div class="hud-tl">
    <div class="lap"><span class="lbl">LAP</span><span class="lap-n">1</span><span class="lap-t">/3</span></div>
    <div class="timer">0:00.00</div>
  </div>
  <div class="hud-tc">
    <div class="item-slot"><div class="reel"></div><div class="item-icon"></div></div>
    <div class="item-name"></div>
    <div class="caption"></div>
    <div class="drift-pip"><i></i><i></i><i></i></div>
  </div>
  <canvas class="minimap" aria-hidden="true"></canvas>
  <div class="speedo">
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <circle class="sp-track" cx="60" cy="60" r="50"></circle>
      <circle class="sp-fill" cx="60" cy="60" r="50"></circle>
      <g class="sp-ticks"></g>
    </svg>
    <div class="speed-n">0</div><div class="speed-u">km/h</div>
  </div>
  <div class="place"><span class="place-n">1</span><span class="place-s">st</span></div>
  <div class="wrongway"><span>WRONG WAY</span></div>
  <div class="toast"></div>
  <div class="tokens"><span class="tok-ico">🪙</span><span class="tok-n">0/${MAX_TOKENS} tokens</span></div>
  <div class="quip"></div>
  <div class="ticker"></div>
</div>
<div class="ck-center"><div class="countdown"></div><div class="banner"></div></div>
<div class="ck-overlay ck-results hidden">
  <div class="panel">
    <h2 class="screen-h res-h">Results</h2>
    <div class="res-sub"></div>
    <div class="res-table"><div class="res-row res-head"></div><div class="res-body"></div></div>
    <div class="btn-row res-btns"></div>
  </div>
</div>
<div class="ck-overlay ck-trophy hidden">
  <div class="confetti" aria-hidden="true"></div>
  <div class="panel">
    <h2 class="screen-h tro-h"></h2>
    <div class="trophy"></div>
    <div class="rank-title"></div>
    <div class="podium"></div>
    <div class="btn-row"><button class="btn" data-act="tro-menu">Main Menu</button></div>
  </div>
</div>
<div class="ck-loading hidden">
  <div class="load-card">
    <div class="load-kicker"></div>
    <div class="load-name"></div>
    <div class="load-desc"></div>
    <div class="load-bar"><i></i></div>
    <div class="load-tip"></div>
  </div>
</div>
<div class="ck-overlay ck-pause hidden">
  <div class="panel">
    <h2 class="screen-h">Paused</h2>
    <div class="btn-col"><button class="btn" data-act="resume">Resume</button><button class="btn btn-alt" data-act="quit">Quit to Menu</button></div>
    ${CONTROLS_HTML}
  </div>
</div>`;

  bindTouchPrefs(root);
  const $ = (sel) => root.querySelector(sel);
  const R = {
    menu: $('.ck-menu'), race: $('.ck-race'), results: $('.ck-results'), pause: $('.ck-pause'),
    screens: [...root.querySelectorAll('.screen')], charGrid: $('.char-grid'), diffRow: $('[data-screen="diff"] .diff-row'),
    lapN: $('.lap-n'), lapT: $('.lap-t'), timer: $('.timer'),
    slot: $('.item-slot'), reel: $('.reel'), icon: $('.item-icon'), itemName: $('.item-name'), pip: $('.drift-pip'),
    minimap: $('.minimap'), speedo: $('.speedo'), spFill: $('.sp-fill'), speedN: $('.speed-n'),
    place: $('.place'), placeN: $('.place-n'), placeS: $('.place-s'),
    wrong: $('.wrongway'), toast: $('.toast'), vignette: $('.vignette'),
    countdown: $('.countdown'), banner: $('.banner'), resBody: $('.res-body'),
    modeRow: $('.mode-row'), trackRow: $('.track-row'), cupRow: $('.cup-row'),
    caption: $('.caption'), tokens: $('.tokens'), tokN: $('.tok-n'), quip: $('.quip'), ticker: $('.ticker'),
    resH: $('.res-h'), resSub: $('.res-sub'), resHead: $('.res-head'), resBtns: $('.res-btns'),
    trophy: $('.ck-trophy'), loading: $('.ck-loading'),
  };

  // speedometer arc: 270 degrees of a r=50 circle
  const CIRC = 2 * Math.PI * 50, ARC = CIRC * 0.75;
  $('.sp-track').setAttribute('stroke-dasharray', `${ARC} ${CIRC}`);
  R.spFill.setAttribute('stroke-dasharray', `0 ${CIRC}`);
  {
    let ticks = '';
    for (let i = 0; i <= 10; i++) {
      const a = (135 + i * 27) * Math.PI / 180, r1 = i % 5 ? 38 : 34;
      ticks += `<line x1="${60 + Math.cos(a) * r1}" y1="${60 + Math.sin(a) * r1}" x2="${60 + Math.cos(a) * 42}" y2="${60 + Math.sin(a) * 42}"/>`;
    }
    $('.sp-ticks').innerHTML = ticks;
  }
  // roulette reel: two copies of every icon so a -50% translate loops seamlessly
  const icons = Object.values(ITEMS).map((it) => `<span>${it.icon}</span>`).join('');
  R.reel.innerHTML = icons + icons;

  document.getElementById('splash')?.classList.add('done');
  setTimeout(() => document.getElementById('splash')?.remove(), 700);

  // ---------- navigation (keyboard + gamepad) ----------
  let nav = null; // function(action) for the topmost interactive layer
  let menuState = null; // { screen, characters, difficulties, tracks, cups, onStart, mode, modeIdx, charIdx, diffIdx, trackIdx, cupIdx }
  let pauseOpts = null, resultsOpts = null, trophyOpts = null;
  const SCREENS = { mode: ['modeRow', 'modeIdx'], chars: ['charGrid', 'charIdx'], diff: ['diffRow', 'diffIdx'], track: ['trackRow', 'trackIdx'], cup: ['cupRow', 'cupIdx'] };
  const BACK = { mode: 'title', chars: 'mode', diff: 'chars', track: 'diff', cup: 'diff' };

  // Use the same navigation history as Escape and gamepad Back.
  for (const section of R.screens) {
    if (!(section.dataset.screen in BACK)) continue;
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'back-touch btn btn-alt';
    back.textContent = 'Back';
    back.addEventListener('click', () => menuNav('back'));
    section.prepend(back);
  }

  function gridNav(items, a, fallback = 0) {
    const n = items.length; if (!n) return;
    let i = items.indexOf(document.activeElement); if (i < 0) i = Math.min(fallback, n - 1);
    const top = items[0].offsetTop;
    const cols = items.filter((el) => el.offsetTop === top).length || n;
    if (a === 'left') i = (i - 1 + n) % n;
    else if (a === 'right') i = (i + 1) % n;
    else if (a === 'up' && cols < n) i = (i - cols + n) % n;
    else if (a === 'down' && cols < n) i = (i + cols) % n;
    items[i].focus({ preventScroll: true });
    if (document.documentElement.classList.contains('touch')) items[i].scrollIntoView({ block: 'nearest' });
    if (a === 'ok') items[i].click();
  }
  const menuNav = (a) => {
    const m = menuState; if (!m) return;
    if (m.screen === 'title') { if (a === 'ok') showScreen('mode'); return; }
    if (a === 'back') { showScreen(BACK[m.screen] || 'title'); return; }
    const [row, idx] = SCREENS[m.screen];
    gridNav([...R[row].children], a, m[idx]);
  };
  const pauseNav = (a) => {
    if (a === 'back') return; // Esc is handled by input.js (toggles pause)
    gridNav([...R.pause.querySelectorAll('.btn')], a);
  };
  const pauseNavPad = (a) => { if (a === 'back') pauseOpts?.onResume?.(); else pauseNav(a); };
  const resultsNav = (a) => { if (a !== 'back') gridNav([...R.results.querySelectorAll('.btn')], a); };
  const trophyNav = (a) => { if (a !== 'back') gridNav([...R.trophy.querySelectorAll('.btn')], a); };

  let padPrime = true;
  function refreshNav() {
    const next = !R.trophy.classList.contains('hidden') ? trophyNav : !R.results.classList.contains('hidden') ? resultsNav
      : !R.pause.classList.contains('hidden') ? pauseNav
        : !R.menu.classList.contains('hidden') ? menuNav : null;
    if (next !== nav) { nav = next; padPrime = true; if (nav && !padRaf) padRaf = requestAnimationFrame(padLoop); }
  }

  addEventListener('keydown', (e) => {
    if (!nav || e.ctrlKey || e.metaKey || e.altKey) return;
    const a = KEYMAP[e.key]; if (!a) return;
    // WASD only navigates the menu; in pause/results those keys belong to the game
    if (nav !== menuNav && e.key.length === 1) return;
    e.preventDefault();
    if ((a === 'ok' || a === 'back') && e.repeat) return;
    nav(a);
  });

  // Gamepad menu navigation (input.js only polls the pad during races).
  let padRaf = 0;
  const padHeld = {};
  function padLoop(t) {
    padRaf = 0;
    if (!nav) return;
    const p = [...getPads()].find(Boolean);
    if (p) {
      const b = (i) => !!p.buttons[i]?.pressed;
      const ax = p.axes[0] || 0, ay = p.axes[1] || 0;
      const st = { left: b(14) || ax < -0.5, right: b(15) || ax > 0.5, up: b(12) || ay < -0.5, down: b(13) || ay > 0.5, ok: b(0) || (nav === menuNav && b(9)), back: b(1) };
      for (const k in st) {
        if (!st[k]) { padHeld[k] = 0; continue; }
        if (padPrime) { padHeld[k] = Infinity; continue; } // must release buttons held when the layer opened
        if (!padHeld[k] || t >= padHeld[k]) {
          padHeld[k] = k === 'ok' || k === 'back' ? Infinity : t + (padHeld[k] ? 140 : 380);
          (nav === pauseNav ? pauseNavPad : nav)(k);
          if (!nav) return;
        }
      }
    }
    padPrime = false;
    padRaf = requestAnimationFrame(padLoop);
  }

  // ---------- menu ----------
  function showScreen(name) {
    const m = menuState; if (!m) return;
    m.screen = name;
    R.menu.scrollTop = 0;
    for (const s of R.screens) s.classList.toggle('active', s.dataset.screen === name);
    const focusEl = name === 'title' ? R.menu.querySelector('[data-act="play"]') : R[SCREENS[name][0]].children[m[SCREENS[name][1]]];
    focusEl?.focus({ preventScroll: true });
  }

  function buildMenu(m) {
    R.charGrid.innerHTML = '';
    const pics = portraitsFor(m.characters); // each racer's real 3D model; null without WebGL
    m.characters.forEach((ch, i) => {
      const b = document.createElement('button');
      b.className = 'char-card';
      b.style.setProperty('--c', hex(ch.body));
      b.style.setProperty('--a', hex(ch.accent));
      b.setAttribute('aria-label', `${ch.name}, by ${ch.maker || ch.species}`);
      b.innerHTML = `<canvas width="${PORTRAIT_SIZE}" height="${PORTRAIT_SIZE}"></canvas><span class="char-name">${esc(ch.name)}</span><span class="char-species">${esc(ch.maker || ch.species)}</span>
        <span class="stats">${STAT_KEYS.map(([k, l]) => `<span class="stat"><b>${l}</b><span class="bar">${'<i></i>'.repeat(5)}</span></span>`).join('')}</span>`;
      b.querySelectorAll('.bar').forEach((bar, j) => {
        const v = Math.max(0, Math.min(5, ch.stats?.[STAT_KEYS[j][0]] ?? 0));
        [...bar.children].forEach((seg, s) => seg.classList.toggle('on', s < v));
      });
      const cv = b.querySelector('canvas');
      if (pics[i]) cv.getContext('2d')?.drawImage(pics[i], 0, 0); else drawPortrait(cv, ch);
      b.addEventListener('focus', () => { m.charIdx = i; });
      b.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') b.focus({ preventScroll: true }); });
      b.addEventListener('click', () => { m.charIdx = i; showScreen('diff'); });
      R.charGrid.appendChild(b);
    });
    R.diffRow.innerHTML = '';
    m.difficulties.forEach((d, i) => {
      const info = DIFF_INFO[d.id] || { desc: '', pips: i + 1 };
      const b = document.createElement('button');
      b.className = `diff-card diff-${esc(d.id)}`;
      b.innerHTML = `<span class="diff-pips">${'<i></i>'.repeat(info.pips)}</span><span class="diff-name">${esc(d.name)}</span><span class="diff-desc">${esc(info.desc)}</span><span class="diff-speed">Speed ${Math.round(d.speedMul * 100)}%</span>`;
      b.addEventListener('focus', () => { m.diffIdx = i; });
      b.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') b.focus({ preventScroll: true }); });
      b.addEventListener('click', () => {
        m.diffIdx = i;
        if (m.mode === 'single' && m.tracks.length === 1) start({ trackId: m.tracks[0].id }); // nothing to choose
        else showScreen(m.mode === 'gp' ? 'cup' : 'track');
      });
      R.diffRow.appendChild(b);
    });
    function start(extra) { m.onStart?.({ characterIndex: m.charIdx, difficultyIndex: m.diffIdx, mode: m.mode, ...extra }); }
    const card = (row, idxKey, i, cls, html, onClick) => {
      const b = document.createElement('button');
      b.className = `diff-card ${cls}`;
      b.innerHTML = html;
      b.addEventListener('focus', () => { m[idxKey] = i; });
      b.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') b.focus({ preventScroll: true }); });
      b.addEventListener('click', () => { m[idxKey] = i; onClick(); });
      row.appendChild(b);
    };
    const trackName = (id) => m.tracks.find((t) => t.id === id)?.name ?? id;
    R.trackRow.innerHTML = '';
    m.tracks.forEach((t, i) => card(R.trackRow, 'trackIdx', i, `track-card track-${esc(t.id)}`,
      `<span class="track-no">#${i + 1}</span><span class="diff-name">${esc(t.name)}</span><span class="diff-desc">${esc(t.desc)}</span>`,
      () => start({ trackId: t.id })));
    R.cupRow.innerHTML = '';
    m.cups.forEach((c, i) => card(R.cupRow, 'cupIdx', i, 'cup-card',
      `<span class="mode-ico">🏆</span><span class="diff-name">${esc(c.name)}</span>${new Set(c.tracks).size === 1 ? `<span class="diff-desc">${c.tracks.length} heats on ${esc(trackName(c.tracks[0]))}</span>` : ''}<ol class="cup-tracks">${c.tracks.map((id, j) => `<li>Heat ${j + 1}/${c.tracks.length}${new Set(c.tracks).size > 1 ? ` · ${esc(trackName(id))}` : ''}</li>`).join('')}</ol>`,
      () => start({ cupId: c.id, trackId: c.tracks[0] })));
  }
  [...R.modeRow.children].forEach((b, i) => {
    b.addEventListener('focus', () => { if (menuState) menuState.modeIdx = i; });
    b.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') b.focus({ preventScroll: true }); });
    b.addEventListener('click', () => { if (!menuState) return; menuState.modeIdx = i; menuState.mode = i === 0 ? 'gp' : 'single'; showScreen('chars'); });
  });

  R.menu.querySelector('[data-act="play"]').addEventListener('click', () => showScreen('mode'));
  R.trophy.querySelector('[data-act="tro-menu"]').addEventListener('click', () => trophyOpts?.onMenu?.());
  R.pause.querySelector('[data-act="resume"]').addEventListener('click', () => pauseOpts?.onResume?.());
  R.pause.querySelector('[data-act="quit"]').addEventListener('click', () => pauseOpts?.onQuit?.());

  // ---------- race HUD state ----------
  const last = {};
  let totalLapsSeen = 3, wrongTime = 0, lastNow = 0;
  let mm = { track: null, w: 0, h: 0, img: null, map: null };

  function resetRaceCache() {
    for (const k in last) delete last[k];
    curPlayer = null;
    chatterAt = -Infinity;
    quietUntil = 0;
    input?.setItem('');
    wrongTime = 0;
    R.wrong.classList.remove('on');
    R.vignette.classList.remove('on');
    R.countdown.className = 'countdown'; R.banner.className = 'banner'; R.toast.className = 'toast';
    R.quip.className = 'quip'; R.caption.className = 'caption'; R.ticker.className = 'ticker'; R.tokens.className = 'tokens';
  }

  // Route-graph courses: draws the variant `route` (the player's lap) and the other variants faded underneath.
  function buildMinimap(track, route = 0) {
    const cv = R.minimap;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(cv.clientWidth * dpr)), h = Math.max(1, Math.round(cv.clientHeight * dpr));
    cv.width = w; cv.height = h;
    const views = track?.routes ?? [track];
    const samples = views[route]?.samples || track?.samples || [];
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const v of views) for (const s of v?.samples || []) { minX = Math.min(minX, s.pos.x); maxX = Math.max(maxX, s.pos.x); minZ = Math.min(minZ, s.pos.z); maxZ = Math.max(maxZ, s.pos.z); }
    const pad = Math.min(12 * dpr, w * 0.105);
    const sc = samples.length ? Math.min((w - pad * 2) / Math.max(1, maxX - minX), (h - pad * 2) / Math.max(1, maxZ - minZ)) : 1;
    const ox = (w - (maxX - minX) * sc) / 2, oz = (h - (maxZ - minZ) * sc) / 2;
    const map = (x, z) => [ox + (x - minX) * sc, oz + (z - minZ) * sc];
    const img = document.createElement('canvas'); img.width = w; img.height = h;
    const g = img.getContext('2d');
    if (g && views.length > 1) { // other routes, faded
      g.save(); g.globalAlpha = 0.28; g.lineJoin = g.lineCap = 'round';
      for (const v of views) {
        if (v.samples === samples) continue;
        const p = new Path2D();
        v.samples.forEach((s, i) => { const [x, y] = map(s.pos.x, s.pos.z); i ? p.lineTo(x, y) : p.moveTo(x, y); });
        p.closePath();
        g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = Math.max(4 * dpr, 15 * sc) + 2 * dpr; g.stroke(p);
      }
      g.restore();
    }
    if (g && samples.length > 1) {
      const path = new Path2D();
      samples.forEach((s, i) => { const [x, y] = map(s.pos.x, s.pos.z); i ? path.lineTo(x, y) : path.moveTo(x, y); });
      path.closePath();
      const road = Math.max(4 * dpr, 15 * sc);
      g.lineJoin = g.lineCap = 'round';
      g.save(); g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 6 * dpr; g.shadowOffsetY = 2 * dpr; // lift the track off the panel
      g.strokeStyle = 'rgba(10,6,30,0.95)'; g.lineWidth = road + 5 * dpr; g.stroke(path); g.restore();
      g.strokeStyle = 'rgba(255,255,255,0.92)'; g.lineWidth = road + 2 * dpr; g.stroke(path);
      g.strokeStyle = '#3d3368'; g.lineWidth = road; g.stroke(path);
      // race direction: faint chevrons along the centreline
      const n = samples.length, every = Math.max(8, Math.round(n / 14));
      g.strokeStyle = 'rgba(255,255,255,0.4)'; g.lineWidth = 1.2 * dpr;
      for (let i = every >> 1; i < n; i += every) {
        const [x, y] = map(samples[i].pos.x, samples[i].pos.z), t = samples[i].tangent, a = Math.atan2(t?.z ?? 0, t?.x ?? 1), c = 0.32 * road;
        g.beginPath();
        g.moveTo(x - Math.cos(a - 0.7) * c, y - Math.sin(a - 0.7) * c); g.lineTo(x, y); g.lineTo(x - Math.cos(a + 0.7) * c, y - Math.sin(a + 0.7) * c);
        g.stroke();
      }
      // checkered start line across the road
      const s0 = samples[0], [x0, y0] = map(s0.pos.x, s0.pos.z);
      const rx = s0.right?.x ?? 1, rz = s0.right?.z ?? 0, fx = -rz, fz = rx, half = road / 2 + dpr, cell = half / 3;
      for (let i = -3; i < 3; i++) for (let j = 0; j < 2; j++) {
        g.fillStyle = (i + j) & 1 ? '#1a1030' : '#ffffff';
        const cx = x0 + rx * (i + 0.5) * cell + fx * (j - 0.5) * cell, cy = y0 + rz * (i + 0.5) * cell + fz * (j - 0.5) * cell;
        g.fillRect(cx - cell / 2, cy - cell / 2, cell, cell);
      }
    }
    mm = { track, route, w, h, img, map, dpr, icons: new Map() };
  }
  const setScale = () => { root.style.setProperty('--u', Math.max(0.7, Math.min(1.4, Math.min(innerWidth, innerHeight * 1.6) / 1280)).toFixed(3)); mm.track = null; };
  setScale();
  addEventListener('resize', setScale);

  function drawMinimap(track, karts, player) {
    if (!track?.samples?.length) return;
    const route = player?.route | 0;
    if (mm.track !== track || mm.route !== route || mm.w !== Math.round(R.minimap.clientWidth * mm.dpr)) buildMinimap(track, route);
    const g = R.minimap.getContext('2d'); if (!g) return;
    g.clearRect(0, 0, mm.w, mm.h);
    g.drawImage(mm.img, 0, 0);
    const d = mm.dpr, t = performance.now() / 1000;
    for (const k of karts || []) if (k !== player && k?.position) drawRacer(g, k, false, d, t);
    if (player?.position) drawRacer(g, player, true, d, t);
  }
  // Round racer icon (3D portrait in a ring of the kart colour), baked once per racer and minimap size.
  function racerIcon(k, isP) {
    const id = `${k.character?.id || k.name}|${isP ? 1 : 0}`;
    let ic = mm.icons.get(id);
    if (ic !== undefined) return ic;
    const d = mm.dpr, R = Math.max(5 * mm.dpr, Math.round(mm.w * (isP ? 0.056 : 0.042))), ring = (isP ? 2.5 : 1.8) * d, D = Math.ceil((R + ring) * 2 + 2 * d);
    const c = document.createElement('canvas'); c.width = c.height = D;
    const g = c.getContext('2d'), m = D / 2, col = hex(k.character?.body);
    if (!g) { mm.icons.set(id, null); return null; }
    g.beginPath(); g.arc(m, m, R, 0, Math.PI * 2);
    const bg = g.createRadialGradient(m, m - R * 0.4, R * 0.1, m, m, R);
    bg.addColorStop(0, '#ffffff'); bg.addColorStop(1, col);
    g.fillStyle = bg; g.fill();
    const pic = k.character ? portraitOf(k.character) : null;
    if (pic) { // head fills the circle
      g.save(); g.clip();
      const S = PORTRAIT_SIZE, crop = S * 0.78;
      g.drawImage(pic, (S - crop) / 2, S * 0.04, crop, crop, m - R, m - R, R * 2, R * 2);
      g.restore();
    }
    g.beginPath(); g.arc(m, m, R, 0, Math.PI * 2);
    g.lineWidth = ring; g.strokeStyle = isP ? '#ffffff' : col; g.stroke();
    g.beginPath(); g.arc(m, m, R + ring / 2 + 0.6 * d, 0, Math.PI * 2);
    g.lineWidth = 1.2 * d; g.strokeStyle = 'rgba(10,6,30,0.95)'; g.stroke();
    ic = { canvas: c, R: R + ring / 2, half: D / 2, col };
    mm.icons.set(id, ic);
    return ic;
  }
  function drawRacer(g, k, isP, d, t) {
    const [x, y] = mm.map(k.position.x, k.position.z);
    const ic = racerIcon(k, isP);
    const R = ic ? ic.R : (isP ? 6 : 4) * d, col = ic?.col ?? hex(k.character?.body);
    // heading pointer: a wedge from under the icon out along the kart's facing (map x = world x, map y = world z)
    const a = Math.atan2(Math.cos(k.heading || 0), Math.sin(k.heading || 0)), tip = R + (isP ? 6 : 4.5) * d, wing = 0.55;
    g.beginPath();
    g.moveTo(x + Math.cos(a) * tip, y + Math.sin(a) * tip);
    g.lineTo(x + Math.cos(a + wing) * R * 0.9, y + Math.sin(a + wing) * R * 0.9);
    g.lineTo(x + Math.cos(a - wing) * R * 0.9, y + Math.sin(a - wing) * R * 0.9);
    g.closePath();
    g.fillStyle = isP ? '#ffffff' : col; g.fill();
    g.lineWidth = 1.2 * d; g.strokeStyle = 'rgba(10,6,30,0.95)'; g.stroke();
    if (isP) { // soft pulse so you find yourself at a glance
      g.beginPath(); g.arc(x, y, R + (2.5 + 1.5 * Math.sin(t * 5)) * d, 0, Math.PI * 2);
      g.lineWidth = 1.5 * d; g.strokeStyle = 'rgba(255,255,255,0.45)'; g.stroke();
    }
    if (ic) g.drawImage(ic.canvas, x - ic.half, y - ic.half);
    else { g.beginPath(); g.arc(x, y, R, 0, Math.PI * 2); g.fillStyle = col; g.fill(); }
  }

  function setText(key, el, v) { if (last[key] !== v) { last[key] = v; el.textContent = v; } }

  // Cup standings with point tallies counting up from before to after.
  function showStandings(cup) {
    R.resH.textContent = 'Cup Standings';
    R.resSub.textContent = `${cup.name} · after heat ${cup.raceNo}/${cup.total}`;
    R.resHead.innerHTML = '<span>#</span><span></span><span>Racer</span><span>Heat</span><span>Total</span>';
    R.resBody.innerHTML = '';
    const cells = cup.rows.map((r, i) => {
      const row = document.createElement('div');
      row.className = `res-row${r.isPlayer ? ' me' : ''}${i < 3 ? ` p${i + 1}` : ''}`;
      row.style.animationDelay = `${0.05 + i * 0.06}s`;
      row.innerHTML = `<span class="res-place">${i + 1}<small>${ordinal(i + 1)}</small></span><span class="res-sw" style="--c:${hex(r.color)}"></span><span class="res-name">${esc(r.name)}${r.isPlayer ? ' <em>YOU</em>' : ''}</span><span class="res-time res-pts">+${r.after - r.before}</span><span class="res-best res-total">${r.before}</span>`;
      R.resBody.appendChild(row);
      return row.querySelector('.res-total');
    });
    const t0 = performance.now() + 500;
    const tick = (now) => {
      const k = Math.min(1, Math.max(0, (now - t0) / 1400));
      const e = 1 - (1 - k) ** 3;
      cup.rows.forEach((r, i) => { cells[i].textContent = String(Math.round(r.before + (r.after - r.before) * e)); });
      if (k < 1) tallyRaf = requestAnimationFrame(tick);
      else cells.forEach((c) => retrigger(c, 'pop'));
    };
    tallyRaf = requestAnimationFrame(tick);
  }

  // ---------- bus ----------
  let curPlayer = null, chatterAt = -Infinity, quietUntil = 0, resTimer = 0, tallyRaf = 0;
  function quietChat(ms) {
    R.ticker.classList.remove('show');
    quietUntil = Math.max(quietUntil, performance.now() + ms);
  }
  bus.on('final-lap', (e) => { if (e?.kart?.isPlayer) api.flash('FINAL ITERATION — ship it!'); });
  bus.on('lap', (e) => {
    if (!e?.kart?.isPlayer) return;
    quietChat(2300);
    R.quip.classList.remove('show');
    R.toast.textContent = `Iteration ${e.lap}/${totalLapsSeen}`;
    retrigger(R.toast, 'show');
  });
  bus.on('finish', (e) => {
    if (!e?.kart?.isPlayer) return;
    quietChat(5500);
    api.flash(`FINISH! ${e.place}${ordinal(e.place)}`);
  });
  bus.on('spin', (e) => {
    if (!e?.kart?.isPlayer) return;
    quietChat(2200);
    R.toast.classList.remove('show');
    const line = document.createElement('span');
    line.className = 'incident'; line.textContent = pick(SPIN_QUIPS);
    R.quip.replaceChildren(line);
    retrigger(R.quip, 'show');
  });
  bus.on('tokens-lost', (e) => {
    if (!e?.kart?.isPlayer) return;
    const sm = document.createElement('small'); sm.textContent = `−${e.count} token${e.count > 1 ? 's' : ''}`;
    R.quip.appendChild(sm);
  });
  bus.on('blocker-launch', (e) => { if (e?.target?.isPlayer) api.flash('⚠ Usage Blocker incoming'); });
  bus.on('item-get', (e) => {
    if (!e?.kart?.isPlayer || !ITEMS[e.item]) return;
    R.caption.textContent = `${ITEMS[e.item].name}! ${ITEM_LINES[e.item] || ''}`;
    retrigger(R.caption, 'show');
  });
  // rival chatter: short code-review comments, throttled so it stays a gag rather than spam
  function chatter(kart, lines) {
    const now = performance.now();
    if (!touchPrefs.chat || !kart || kart.isPlayer || !curPlayer || curPlayer.finished ||
        now < quietUntil || now - chatterAt < (document.documentElement.classList.contains('touch') ? 6500 : 2500) || !document.body.classList.contains('playing') ||
        R.wrong.classList.contains('on')) return;
    chatterAt = now;
    R.ticker.innerHTML = `<b style="--racer:${nameHex(kart.character)}">${esc(kart.name)}</b>${esc(pick(lines))}`;
    retrigger(R.ticker, 'show');
  }
  bus.on('place-change', (e) => {
    // a rival dropping a place right behind the player means the player just passed them
    if (curPlayer && !curPlayer.finished && e?.kart && !e.kart.isPlayer && e.prev && e.place > e.prev && e.place === curPlayer.place + 1) chatter(e.kart, PASS_LINES);
  });
  bus.on('hit', (e) => {
    if (e?.kart?.isPlayer && e.by && !e.by.isPlayer) chatter(e.by, HITTER_LINES);
    else if (e?.by?.isPlayer && e.kart && !e.kart.isPlayer) chatter(e.kart, VICTIM_LINES);
  });

  const api = {
    showMenu({ characters, difficulties, tracks, cups, onStart }) {
      const p = menuState;
      menuState = { screen: 'title', characters: characters || [], difficulties: difficulties || [], tracks: tracks || [], cups: cups || [], onStart,
        mode: p?.mode ?? 'gp', modeIdx: p?.modeIdx ?? 0, charIdx: p?.charIdx ?? 0, diffIdx: p?.diffIdx ?? 1, trackIdx: p?.trackIdx ?? 0, cupIdx: p?.cupIdx ?? 0 };
      for (const [row, idx] of Object.values(SCREENS)) {
        const n = { charGrid: menuState.characters, diffRow: menuState.difficulties, trackRow: menuState.tracks, cupRow: menuState.cups, modeRow: [0, 1] }[row].length;
        menuState[idx] = Math.min(menuState[idx], Math.max(0, n - 1));
      }
      buildMenu(menuState);
      clearTimeout(resTimer);
      R.results.classList.add('hidden');
      R.trophy.classList.add('hidden');
      R.loading.classList.add('hidden');
      R.pause.classList.add('hidden');
      R.menu.classList.remove('hidden');
      showScreen('title');
      refreshNav();
    },
    hideMenu() {
      R.menu.classList.add('hidden');
      if (R.menu.contains(document.activeElement)) document.activeElement.blur();
      refreshNav();
    },
    showRaceUI(visible) {
      resetRaceCache();
      clearTimeout(resTimer); cancelAnimationFrame(tallyRaf);
      R.results.classList.add('hidden');
      R.trophy.classList.add('hidden');
      R.race.classList.toggle('hidden', !visible);
      if (R.results.contains(document.activeElement)) document.activeElement.blur();
      refreshNav();
    },
    update({ player, karts, race, track, totalLaps, state } = {}) {
      if (!player) return;
      curPlayer = player;
      const now = performance.now();
      const dt = lastNow ? Math.min(0.1, (now - lastNow) / 1000) : 0;
      lastNow = now;
      const total = totalLaps || 3;
      totalLapsSeen = total;

      // lap + timer
      const lap = Math.max(1, Math.min(total, player.lap || 1));
      setText('lap', R.lapN, String(lap));
      setText('lapT', R.lapT, `/${total}`);
      const t = player.finished ? player.finishTime : race?.raceTime;
      setText('time', R.timer, fmtTime(t || 0));

      // place
      const place = Math.max(1, player.place || 1);
      if (last.place !== place) {
        const first = last.place === undefined;
        last.place = place;
        R.placeN.textContent = String(place);
        R.placeS.textContent = ordinal(place);
        R.place.dataset.p = place <= 3 ? String(place) : 'n';
        if (!first) retrigger(R.place, 'pop');
      }

      // item slot
      const item = player.item ?? null;
      const rolling = !!player.itemRolling;
      if (last.rolling !== rolling || last.item !== item) {
        const gotItem = last.item === null && item !== null && !rolling;
        last.rolling = rolling; last.item = item;
        R.slot.classList.toggle('rolling', rolling);
        R.slot.classList.toggle('full', !!item && !rolling);
        const def = item ? ITEMS[item] : null;
        R.icon.textContent = rolling ? '' : def?.icon ?? (item ? '?' : '');
        input?.setItem(def && !rolling ? def.icon : '');
        R.itemName.textContent = rolling ? '' : def?.name ?? '';
        if (gotItem) retrigger(R.slot, 'land');
      }

      // drift pip
      const dl = player.isDrifting ? (player.driftLevel | 0) : 0;
      const drifting = !!player.isDrifting;
      if (last.dl !== dl || last.drifting !== drifting) {
        last.dl = dl; last.drifting = drifting;
        R.pip.dataset.l = String(dl);
        const hint = document.querySelector('.drift-hint');
        if (hint) {
          hint.textContent = dl > 0 ? 'Release' : 'Drift';
          hint.parentElement.toggleAttribute('data-charge', dl > 0);
        }
        R.pip.classList.toggle('on', drifting);
      }

      // speedometer
      const sp = Math.abs(player.speed || 0);
      const kmh = Math.round(sp * 3.6 * 0.9);
      const boosting = (player.boostTime || 0) > 0;
      if (last.kmh !== kmh) {
        last.kmh = kmh;
        R.speedN.textContent = String(kmh);
        const r = Math.min(1, sp / Math.max(1, (player.maxSpeed || 38) * 1.35));
        R.spFill.setAttribute('stroke-dasharray', `${(ARC * r).toFixed(1)} ${CIRC}`);
      }
      if (last.boost !== boosting) {
        last.boost = boosting;
        R.speedo.classList.toggle('boost', boosting);
        R.vignette.classList.toggle('on', boosting);
      }

      // wrong way: velocity against the track tangent for > 1 s
      let wrong = false;
      const idx = player.trackIndex;
      const smp = Number.isInteger(idx) && idx >= 0 ? (track?.route ? track.route(player) : track)?.samples?.[idx] : null;
      if (state === 'racing' && !player.finished && smp && player.velocity) {
        const along = player.velocity.x * smp.tangent.x + player.velocity.z * smp.tangent.z;
        wrongTime = along < -2 ? wrongTime + dt : 0;
        wrong = wrongTime > 1;
      } else wrongTime = 0;
      if (last.wrong !== wrong) { if (wrong) quietChat(1800); last.wrong = wrong; R.wrong.classList.toggle('on', wrong); }

      // tokens
      const tok = player.tokens | 0;
      if (last.tok !== tok) {
        const up = last.tok !== undefined && tok > last.tok;
        last.tok = tok;
        const full = tok >= MAX_TOKENS;
        R.tokN.textContent = document.documentElement.classList.contains('touch') ? `${tok}/${MAX_TOKENS}` : full ? `${tok}/${MAX_TOKENS} context window full` : `${tok}/${MAX_TOKENS} tokens`;
        R.tokens.classList.toggle('full', full);
        if (up) retrigger(R.tokens, 'pop');
      }

      drawMinimap(track, karts, player);
    },
    showCountdown(n) {
      R.countdown.textContent = n > 0 ? String(n) : 'DEPLOY!';
      R.countdown.dataset.n = String(n);
      retrigger(R.countdown, 'show');
    },
    flash(text) {
      R.banner.textContent = text;
      R.banner.classList.toggle('long', text.length > 14);
      retrigger(R.banner, 'show');
    },
    // cup (Grand Prix only): { name, raceNo, total, rows: [{ name, color, isPlayer, before, after }] sorted by after }
    showResults(standings, { onRestart, onMenu, onNext, cup } = {}) {
      resultsOpts = { onRestart, onMenu, onNext };
      clearTimeout(resTimer); cancelAnimationFrame(tallyRaf);
      const list = standings || [], n = list.length;
      R.resH.textContent = cup ? `Heat ${cup.raceNo}/${cup.total} Results` : 'Results';
      R.resSub.textContent = cup ? cup.name : '';
      R.resHead.innerHTML = `<span>#</span><span></span><span>Racer</span><span>Time</span><span>${cup ? 'Points' : 'Best lap'}</span>`;
      R.resBody.innerHTML = '';
      list.forEach((s, i) => {
        const row = document.createElement('div');
        const place = s.place || i + 1;
        row.className = `res-row${s.kart?.isPlayer ? ' me' : ''}${place <= 3 ? ` p${place}` : ''}`;
        row.style.animationDelay = `${0.15 + i * 0.09}s`;
        const time = s.finishTime == null ? '--:--.--' : (s.finished ? '' : '~') + fmtTime(s.finishTime);
        const last = cup ? `<span class="res-best res-pts">+${POINTS[place - 1] ?? 0}</span>` : `<span class="res-best">${fmtTime(s.bestLap)}</span>`;
        row.innerHTML = `<span class="res-place">${place}<small>${ordinal(place)}</small></span><span class="res-sw" style="--c:${hex(s.kart?.character?.body)}"></span><span class="res-name">${esc(s.name ?? s.kart?.name ?? '?')}${s.kart?.isPlayer ? ' <em>YOU</em>' : ''}<span class="res-title">${esc(placeTitle(place, n))}</span></span><span class="res-time">${time}</span>${last}`;
        R.resBody.appendChild(row);
      });
      const btns = cup
        ? [[onNext, cup.raceNo >= cup.total ? 'Trophy Ceremony' : 'Next Heat', ''], [onMenu, 'Quit Cup', ' btn-alt']]
        : [[onRestart, 'Race Again', ''], [onMenu, 'Main Menu', ' btn-alt']];
      R.resBtns.innerHTML = '';
      for (const [fn, label, cls] of btns) {
        const b = document.createElement('button');
        b.className = `btn${cls}`; b.textContent = label;
        b.addEventListener('click', () => fn?.());
        R.resBtns.appendChild(b);
      }
      if (cup) resTimer = setTimeout(() => showStandings(cup), 2800);
      R.results.classList.remove('hidden');
      R.results.scrollTop = 0;
      R.resBtns.firstChild.focus({ preventScroll: true });
      refreshNav();
    },
    showTrophy({ cupName, rows, onMenu } = {}) {
      trophyOpts = { onMenu };
      clearTimeout(resTimer);
      R.results.classList.add('hidden');
      const rank = Math.max(1, rows.findIndex((r) => r.isPlayer) + 1);
      R.trophy.querySelector('.tro-h').textContent = `${cupName} complete!`;
      const tro = R.trophy.querySelector('.trophy');
      tro.dataset.r = rank <= 3 ? String(rank) : 'n';
      tro.innerHTML = rank <= 3 ? `<span>🏆</span><b>${['Gold', 'Silver', 'Bronze'][rank - 1]}</b>` : '<span>🎗️</span><b>Participation ribbon</b>';
      R.trophy.querySelector('.rank-title').innerHTML = `${rank}${ordinal(rank)} place &middot; ${esc(RANK_TITLES[rank] || RANK_TITLES[8])}`;
      R.trophy.querySelector('.podium').innerHTML = [1, 0, 2].map((i) => rows[i] ? `<div class="pod pod${i + 1}${rows[i].isPlayer ? ' me' : ''}" style="--c:${hex(rows[i].color)}">
        <span class="pod-name">${esc(rows[i].name)}</span><span class="pod-pts">${rows[i].after} pts</span><span class="pod-step">${i + 1}</span></div>` : '').join('');
      const conf = R.trophy.querySelector('.confetti');
      const cols = ['#ffd23f', '#ff4d8d', '#3ee0ff', '#7b4dff', '#5dff8f', '#fff'];
      conf.innerHTML = Array.from({ length: 70 }, (_, i) => `<i style="left:${(Math.random() * 100).toFixed(1)}%;background:${cols[i % cols.length]};animation-delay:${(Math.random() * 3).toFixed(2)}s;animation-duration:${(2.6 + Math.random() * 2.4).toFixed(2)}s;--r:${Math.round(Math.random() * 720 - 360)}deg"></i>`).join('');
      R.trophy.classList.remove('hidden');
      R.trophy.querySelector('.btn').focus({ preventScroll: true });
      refreshNav();
    },
    showLoading({ kicker = '', name = '', desc = '' } = {}) {
      R.loading.querySelector('.load-kicker').textContent = kicker;
      R.loading.querySelector('.load-name').textContent = name;
      R.loading.querySelector('.load-desc').textContent = desc;
      R.loading.querySelector('.load-tip').textContent = pick(TIPS);
      R.loading.classList.remove('hidden');
      retrigger(R.loading.querySelector('.load-bar'), 'run');
    },
    hideLoading() { R.loading.classList.add('hidden'); },
    showPause(visible, opts) {
      if (opts) pauseOpts = opts;
      if (visible) quietChat(300);
      R.pause.classList.toggle('hidden', !visible);
      if (visible) R.pause.querySelector('[data-act="resume"]').focus({ preventScroll: true });
      else if (R.pause.contains(document.activeElement)) document.activeElement.blur();
      refreshNav();
    },
  };
  return api;
}
