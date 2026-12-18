// Canvas textures for The Context Window: token coins and glyphs, the agent session log on the far wall (two atlas
// pages of single-line log strips, picked per row by the wall shader), the floating terminal / CI badge / branch graph /
// tool-call card atlas, the system prompt rules and the sky's context meter label. All text is original, big and short
// so it reads at speed. Every texture gets mipmaps and anisotropy.
import * as THREE from 'three';

const SANS = 'ui-rounded, "Nunito", "Segoe UI", system-ui, sans-serif';
const MONO = 'ui-monospace, "JetBrains Mono", Menlo, Consolas, monospace';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}
function tex(c, { repeat = false, mips = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (!mips) { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; }
  return t;
}
function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}
// largest font size <= size whose text fits maxW; returns the measured width
function fit(g, text, size, maxW, family = SANS, weight = 'bold') {
  let s = size;
  g.font = `${weight} ${s}px ${family}`;
  while (s > 12 && g.measureText(text).width > maxW) { s -= 2; g.font = `${weight} ${s}px ${family}`; }
  return Math.min(maxW, g.measureText(text).width);
}
const lin = (hex) => new THREE.Color().setHex(hex, THREE.SRGBColorSpace).toArray();

// The "{ }" token coin (same look as the collectable tokens in items.js).
export function tokenTexture() {
  const [c, g] = canvas(128, 128);
  const gr = g.createRadialGradient(46, 40, 6, 64, 64, 64);
  gr.addColorStop(0, '#fff6c2'); gr.addColorStop(0.45, '#ffcf3a'); gr.addColorStop(1, '#c98a00');
  g.fillStyle = gr; g.beginPath(); g.arc(64, 64, 60, 0, Math.PI * 2); g.fill();
  g.lineWidth = 7; g.strokeStyle = '#a86f00'; g.beginPath(); g.arc(64, 64, 52, 0, Math.PI * 2); g.stroke();
  g.font = `bold 54px ${MONO}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#8a5a00'; g.fillText('{ }', 66, 68);
  g.fillStyle = '#fffbe0'; g.fillText('{ }', 63, 64);
  return tex(c);
}

// 4x4 atlas of white token glyphs on transparent (tinted in the shaders): waterfall and star tokens.
export const GLYPHS = ['{ }', 'fn', '##', '</>', '✓', '42', '...', '=>', 'ok', ';', '$', '++', '[ ]', '//', 'tok', 'λ'];
export function glyphAtlas() {
  const [c, g] = canvas(512, 512);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  GLYPHS.forEach((s, i) => {
    const x = (i % 4) * 128 + 64, y = Math.floor(i / 4) * 128 + 64;
    fit(g, s, 64, 100, MONO);
    g.shadowColor = '#ffffff'; g.shadowBlur = 14;
    g.fillStyle = '#ffffff'; g.fillText(s, x, y);
  });
  return tex(c);
}

// ---------- the agent session log (far wall) ----------
// [kind, text]. Kinds: u user prompt, a agent note, t tool call (first word is the tool), r pass, x fail, p / m diff
// added / removed, g git, c comment, w context / warning. Lines are in session order: the wall shows runs of
// consecutive lines, so neighbouring rows read like one coherent log.
const LOG = [
  ['u', 'make it faster'],
  ['a', "I'll start by reading the road."],
  ['t', 'read src/kart.js (412 lines)'],
  ['t', 'grep "speed" src/ -> 31 results'],
  ['p', '+ speed *= 2;'],
  ['t', 'run npm test'],
  ['x', 'Running tests... 141 passed, 1 failed'],
  ['x', 'FAIL corner.test.js: expected left, got wall'],
  ['a', 'Found it. The corner was not expecting us.'],
  ['t', 'edit src/kart.js: fix off-by-one in lap counter'],
  ['r', 'All 142 tests passed'],
  ['g', 'git commit -m "go faster"'],
  ['u', 'why is the kart upside down'],
  ['t', 'read src/physics.js (lines 1-200)'],
  ['a', 'The kart is airborne by design.'],
  ['a', 'Upside down was not by design.'],
  ['m', '- gravity.enabled = false;'],
  ['p', '+ gravity.enabled = true;'],
  ['r', 'Kart is now right side up'],
  ['g', 'git commit -m "fix: up is up"'],
  ['u', 'no, the OTHER left'],
  ['t', 'call steer(left) -> approved'],
  ['t', 'call brake() -> denied'],
  ['c', 'TODO: stop drifting into walls'],
  ['t', 'search docs for "drift" -> 12 results'],
  ['a', 'Refactoring the corner. The corner is fine.'],
  ['t', 'edit road.js: make the corner less cornery'],
  ['x', 'Build failed: missing semicolon (it was me)'],
  ['p', '+ ;'],
  ['r', 'Build passed in 4.2 s'],
  ['t', 'grep "shortcut" src/ -> 3 results'],
  ['a', 'I am not allowed to say where they are.'],
  ['u', 'add a boost pad here'],
  ['t', 'write src/turbo.js (new file, 88 lines)'],
  ['p', '+ nitro.refill();'],
  ['p', '+ export default zoom;'],
  ['t', 'run tsc --noEmit -> 0 errors (suspicious)'],
  ['t', 'run lint -> 3 warnings, 1 opinion'],
  ['w', 'Warning: unused variable "caution"'],
  ['m', '- import { caution } from "./life";'],
  ['r', 'Lint clean'],
  ['u', 'can you add more corners'],
  ['a', 'Sure! Added 40 more corners.'],
  ['u', 'fewer corners please'],
  ['a', 'Great idea. Removed 40 corners.'],
  ['t', 'run git diff --stat'],
  ['g', 'git diff: 3 files, +40 -40'],
  ['a', 'Net change: zero. Vibes: improved.'],
  ['c', 'NOTE: the void is load-bearing'],
  ['t', 'list src/world/ (14 files)'],
  ['t', 'glob **/*.kart -> 8 matches'],
  ['t', 'read README.md (it says "go fast")'],
  ['a', 'Following the README. Going fast.'],
  ['u', 'please do not touch the brakes'],
  ['a', 'Understood. Brakes untouched since 2019.'],
  ['t', 'grep "brake" src/ -> 0 results'],
  ['a', 'Good news: there are no brakes to touch.'],
  ['u', 'run the tests again'],
  ['t', 'run npm test -- --watch'],
  ['x', 'Flaky test: passes only on the straight'],
  ['t', 'run npm test (retry 2 of 3)'],
  ['r', 'Retry 2/3... passed'],
  ['a', 'Celebrating before the tests finish.'],
  ['x', 'TypeError: cannot read "apex" of undefined'],
  ['a', 'Celebrating has been postponed.'],
  ['t', 'read src/apex.js (0 lines)'],
  ['t', 'write src/apex.js (1 line)'],
  ['p', '+ export const apex = "somewhere left";'],
  ['r', 'Tests: 212 passed, 0 failed'],
  ['g', 'git commit -m "add apex (approximate)"'],
  ['u', 'what did I say three laps ago?'],
  ['a', 'Let me scroll up.'],
  ['t', 'read session.log (lines 1-40)'],
  ['a', 'You said "make it faster". I did.'],
  ['u', 'just make the tests pass'],
  ['m', '- expect(speed).toBeLessThan(limit);'],
  ['a', 'Undoing that. Tests should test things.'],
  ['p', '+ expect(speed).toBeLessThan(limit);'],
  ['x', 'AssertionError: speed > limit'],
  ['a', 'The limit was 88. We were doing 140.'],
  ['p', '+ const limit = 140; // agreed with the user'],
  ['u', 'not like that'],
  ['t', 'run git reset --soft HEAD~1'],
  ['g', 'git reset --soft HEAD~1 (sorry)'],
  ['a', 'Trying a smaller change.'],
  ['a', 'This small change touches 400 files.'],
  ['a', 'Reverting. Trying an actually small change.'],
  ['p', '+ road.width += 1;'],
  ['r', 'Snapshot updated: kart is 12% shinier'],
  ['u', 'is the finish line supposed to move?'],
  ['t', 'read src/finish.js (lines 12-30)'],
  ['m', '- finish.position.x += Math.random();'],
  ['r', 'Finish line no longer wanders'],
  ['g', 'git blame finish.js -> the intern (me)'],
  ['c', 'HACK: the road works if you believe'],
  ['c', '// do not delete: holds up the track'],
  ['t', 'call nitro() -> approved, enthusiastically'],
  ['w', 'Rate limited: too many overtakes'],
  ['w', 'Retrying in 3... 2... vroom'],
  ['t', 'fetch docs/drifting.md -> 404'],
  ['a', 'Drifting is undocumented. Improvising.'],
  ['p', '+ drift({ style: "maximum" });'],
  ['x', 'Segfault in drift(): too much drift'],
  ['p', '+ drift({ style: "medium-maximum" });'],
  ['r', 'Exit code 0. Nobody believes it.'],
  ['u', 'explain the lap counter like I am five'],
  ['a', 'You go round. The number goes up. Yay.'],
  ['x', 'Error: lap 4 of 3 not found'],
  ['t', 'edit race.js: laps stop at 3'],
  ['m', '- while (true) lap++;'],
  ['p', '+ if (lap < 3) lap++;'],
  ['r', 'Coverage: 94% (the walls are untested)'],
  ['t', 'open tests/hairpin.test.js'],
  ['a', 'Adding a test for the hairpin.'],
  ['x', 'Timeout: waited 30 s for the brakes'],
  ['c', 'FIXME: kart thinks it is a boat'],
  ['w', 'Permission needed: jump the gap? (y/n)'],
  ['u', 'y'],
  ['t', 'call jump(gap) -> airborne'],
  ['r', 'Landed. Mostly.'],
  ['w', 'Deprecated: walking. Use driving.'],
  ['g', 'git checkout -b shortcut'],
  ['g', 'git push -> rejected (behind by 1 lap)'],
  ['g', 'git pull --rebase -> 2 karts ahead'],
  ['x', 'Merge conflict: both sides want the racing line'],
  ['a', 'Resolving: we share the racing line.'],
  ['g', 'git merge pit-stop -> fast-forward'],
  ['t', 'run benchmark -> 60 fps, 8 karts, 1 crisis'],
  ['a', 'Profiling: 98% of the time is spent drifting.'],
  ['a', 'Renaming drift() to style().'],
  ['m', '- await coffee();'],
  ['c', '// magic number: 42 (it is fast)'],
  ['u', 'ship it'],
  ['t', 'run npm run build'],
  ['r', 'Deployed to the finish line'],
  ['g', 'git tag v1.0-lap1'],
  ['c', 'TODO: remove this TODO'],
  ['w', 'Context 41% full. Plenty of road left.'],
];
// lap 2: the context is filling up and the agent starts summarising
const LOG_SUMMARY = [
  ['w', 'Context 84% full. Summarising lap 1...'],
  ['a', 'Summary of lap 1: you drove. It was fine.'],
  ['a', 'TL;DR: left, left, jump, right'],
  ['a', 'Condensing 40 corners into 1 shortcut'],
  ['a', 'Dropping old tool output to save room'],
  ['c', '(older messages hidden: lap 1)'],
  ['t', 'write lap1_summary.md (3 lines)'],
  ['r', 'Summary saved (412 -> 12 lines)'],
  ['a', 'Keeping: the finish line. Dropping: scenery.'],
  ['w', 'Warning: early laps may be forgotten'],
  ['a', 'Remembered: go fast. Forgot: why.'],
  ['u', 'wait, what happened on lap 1?'],
  ['a', 'Lap 1 was great, I am told.'],
  ['w', 'Context 88% full'],
  ['a', 'Summarising the hairpin as "a bend"'],
  ['g', 'git rebase -i: squash 12 laps into 1'],
];
// lap 3: the context is full and the agent compacts
const LOG_COMPACT = [
  ['x', 'Context 100% full'],
  ['w', 'Compacting conversation...'],
  ['w', 'Compacting... please keep driving'],
  ['x', 'Forgot: brakes, corners, lap 1'],
  ['a', 'Who am I? Checking SYSTEM.md...'],
  ['x', 'Error: memory of the road not found'],
  ['t', 'read track.js again (from scratch)'],
  ['x', 'Hallucinated a bridge. Do not use it.'],
  ['w', 'Dropping 9,000 tokens of scenery'],
  ['a', 'Summary of the summary: drive.'],
  ['x', 'Lost the plot. Found the finish line.'],
  ['u', 'do you remember the start?'],
  ['a', 'What start?'],
  ['w', 'Context 3% free. Driving very concisely.'],
  ['x', 'Panic: rules partially forgotten'],
  ['r', 'Compaction done. Feeling lighter!'],
];
const STYLE = {
  u: { tag: 'YOU', pill: '#ffcf4a', ink: '#3a2600', text: '#fff1c0', band: 'rgba(255,207,74,0.18)' },
  a: { tag: 'AGENT', pill: '#a58bff', ink: '#1d1240', text: '#ece6ff' },
  t: { tag: null, pill: '#3fc7ff', ink: '#062538', text: '#cdf3ff', box: 'rgba(63,199,255,0.55)' },
  r: { tag: 'PASS', pill: '#3ee07a', ink: '#04310f', text: '#c9ffd9' },
  x: { tag: 'FAIL', pill: '#ff4d6a', ink: '#3a0510', text: '#ffd0d8' },
  p: { tag: '+', pill: '#3ee07a', ink: '#04310f', text: '#bfffd3', band: 'rgba(62,224,122,0.22)' },
  m: { tag: '-', pill: '#ff4d6a', ink: '#3a0510', text: '#ffc6d0', band: 'rgba(255,77,106,0.22)' },
  g: { tag: 'GIT', pill: '#ff9a3c', ink: '#3a1a00', text: '#ffe3c8' },
  c: { tag: '//', pill: '#6f7fb0', ink: '#0d1430', text: '#b6c1e6' },
  w: { tag: 'CTX', pill: '#ffb02e', ink: '#3a2200', text: '#ffe4ad' },
};
export const WALL = { stripW: 1024, stripH: 46, cols: 2, rows: 44 }; // per page: 2 x 44 = 88 strips of 1024 x 46
export const LOG_COUNTS = [LOG.length, LOG_SUMMARY.length, LOG_COMPACT.length];

function drawStrip(g, x, y, [kind, text]) {
  const S = STYLE[kind], W = WALL.stripW, H = WALL.stripH, pad = 4;
  let tag = S.tag, body = text;
  if (!tag) { const sp = text.indexOf(' '); tag = text.slice(0, sp).toUpperCase(); body = text.slice(sp + 1); }
  if (S.band) { g.fillStyle = S.band; g.fillRect(x + 2, y + pad, W - 4, H - pad * 2); }
  if (S.box) { g.strokeStyle = S.box; g.lineWidth = 3; roundRect(g, x + 3, y + pad, W - 6, H - pad * 2, 8); g.stroke(); }
  // tag pill
  g.textBaseline = 'middle'; g.textAlign = 'center';
  const pw = Math.max(46, fit(g, tag, 26, 120, MONO) + 22);
  g.fillStyle = S.pill; roundRect(g, x + 10, y + 9, pw, H - 18, 9); g.fill();
  g.fillStyle = S.ink; g.fillText(tag, x + 10 + pw / 2, y + H / 2 + 1);
  // body
  g.textAlign = 'left';
  fit(g, body, 30, W - pw - 44, MONO);
  g.fillStyle = S.text; g.fillText(body, x + pw + 26, y + H / 2 + 1);
}
// Returns { textures: [page0, page1], counts: [log, summary, compact] }; strips are numbered log, then summary, then
// compact lines, page-major, column-major inside a page (strip k: page floor(k / 88), column floor(k % 88 / 44)).
export function logPages() {
  const all = [...LOG, ...LOG_SUMMARY, ...LOG_COMPACT], per = WALL.cols * WALL.rows;
  if (all.length > per * 2) throw new Error(`context wall: ${all.length} log lines > ${per * 2} slots`);
  const textures = [0, 1].map((p) => {
    const [c, g] = canvas(WALL.stripW * WALL.cols, WALL.stripH * WALL.rows);
    for (let k = p * per; k < Math.min(all.length, (p + 1) * per); k++) {
      const j = k - p * per;
      drawStrip(g, Math.floor(j / WALL.rows) * WALL.stripW, (j % WALL.rows) * WALL.stripH, all[k]);
    }
    return tex(c);
  });
  return { textures, counts: LOG_COUNTS };
}

// ---------- floating cards: terminals, CI badges, branch graphs, tool calls, spinners ----------
// 4 x 8 cells of 512 x 256, each filled edge to edge (the card mesh supplies the rounded outline).
// cells[i] = { badge, kind (0 static, 1 progress bar, 2 spinner), side: [r,g,b] linear colour for the card's sides }.
const TERMINALS = ['$ npm test', '$ build --prod', '$ deploy lap-3', '$ index files', '$ fetch tokens', '$ compile corners', '$ install nitro', '$ lint --fix'];
const BADGES = [['build', 'passing', 1], ['tests', '212/212', 1], ['build', 'failing', 0], ['lint', 'clean', 1],
  ['tests', '1 failed', 0], ['deploy', 'live', 1], ['coverage', '94%', 1], ['vibes', 'passing', 1]];
const TOOLS = [['brake()', 'denied', 0], ['steer(left)', 'approved', 1], ['read("kart.js")', '412 lines', 1], ['grep("shortcut")', '3 results', 1],
  ['nitro()', 'approved!', 1], ['run("tests")', '141 ok, 1 fail', 0], ['write("turbo.js")', 'done', 1], ['jump(gap)', 'y/n?', 2]];
const SPINNERS = ['Thinking...', 'Planning...', 'Waiting for CI...', 'Reading files...'];
export function cardAtlas() {
  const CW = 512, CH = 256, [c, g] = canvas(CW * 4, CH * 8);
  const cells = [];
  let n = 0;
  const cell = () => { const i = n++; return [(i % 4) * CW, Math.floor(i / 4) * CH]; };
  const bar = (x, y, title, accent) => { // window title bar
    g.fillStyle = '#232a55'; g.fillRect(x, y, CW, 44);
    g.fillStyle = accent; g.fillRect(x, y + 40, CW, 4);
    ['#ff5f6d', '#ffc23d', '#36d97a'].forEach((col, k) => { g.fillStyle = col; g.beginPath(); g.arc(x + 26 + k * 26, y + 22, 8, 0, Math.PI * 2); g.fill(); });
    g.fillStyle = '#dfe6ff'; g.textAlign = 'left'; g.textBaseline = 'middle';
    fit(g, title, 26, CW - 120, MONO); g.fillText(title, x + 104, y + 23);
  };
  g.textBaseline = 'middle';
  // terminals with an animated progress bar (track drawn here, the shader fills it)
  TERMINALS.forEach((cmd, k) => {
    const [x, y] = cell();
    g.fillStyle = '#0f1430'; g.fillRect(x, y, CW, CH);
    bar(x, y, 'agent@void: ~/race', '#3fc7ff');
    g.textAlign = 'left';
    fit(g, cmd, 40, CW - 50, MONO); g.fillStyle = '#7dffa8'; g.fillText(cmd, x + 24, y + 86);
    const sub = ['resolving 1,024 tokens', 'bundling 8 karts', 'uploading laps', 'scanning src/', 'warming caches', 'optimising apex', 'linking boost pads', 'fixing 3 opinions'][k];
    fit(g, sub, 28, CW - 50, MONO); g.fillStyle = '#8fa0d8'; g.fillText(sub, x + 24, y + 132);
    g.fillStyle = '#1e2752'; roundRect(g, x + 0.06 * CW, y + CH * 0.78 - 14, 0.88 * CW, 28, 10); g.fill();
    cells.push({ badge: false, kind: 1, side: lin(0x2b3a8a) });
  });
  // tool-call cards
  TOOLS.forEach(([call, res, ok]) => {
    const [x, y] = cell(), accent = ok === 1 ? '#3ee07a' : ok === 0 ? '#ff4d6a' : '#ffcf4a';
    g.fillStyle = '#f3f1ff'; g.fillRect(x, y, CW, CH);
    g.fillStyle = '#3fc7ff'; g.fillRect(x, y, 18, CH);
    g.fillStyle = '#5b6bb0'; g.textAlign = 'left'; fit(g, 'TOOL CALL', 26, 300, MONO); g.fillText('TOOL CALL', x + 40, y + 38);
    g.fillStyle = '#1b1f46'; fit(g, call, 50, CW - 70, MONO); g.fillText(call, x + 40, y + 106);
    g.fillStyle = accent; roundRect(g, x + 40, y + 160, CW - 80, 64, 18); g.fill();
    g.fillStyle = '#101433'; g.textAlign = 'center'; fit(g, '-> ' + res, 40, CW - 120, MONO); g.fillText('-> ' + res, x + CW / 2, y + 193);
    cells.push({ badge: false, kind: 0, side: lin(0x7f8cff) });
  });
  // git branch graphs
  ['main', 'shortcut', 'pit-stop', 'lap-3'].forEach((br, k) => {
    const [x, y] = cell();
    g.fillStyle = '#121838'; g.fillRect(x, y, CW, CH);
    g.lineCap = 'round'; g.lineWidth = 10;
    const yA = y + 170, yB = y + 90, xs = [60, 140, 220, 300, 380, 460];
    g.strokeStyle = '#3fc7ff'; g.beginPath(); g.moveTo(x + 40, yA); g.lineTo(x + 480, yA); g.stroke();
    g.strokeStyle = ['#ff9a3c', '#ff6ad5', '#7dffa8', '#ffcf4a'][k];
    g.beginPath(); g.moveTo(x + xs[1], yA); g.bezierCurveTo(x + xs[1] + 40, yA, x + xs[2] - 40, yB, x + xs[2], yB); g.lineTo(x + xs[4], yB);
    if (k !== 1) g.bezierCurveTo(x + xs[4] + 40, yB, x + xs[5] - 40, yA, x + xs[5], yA);
    g.stroke();
    xs.forEach((cx, i) => { g.fillStyle = '#ffffff'; g.beginPath(); g.arc(x + cx, yA, 14, 0, Math.PI * 2); g.fill(); if (i >= 2 && i <= 4) { g.fillStyle = g.strokeStyle; g.beginPath(); g.arc(x + cx, yB, 14, 0, Math.PI * 2); g.fill(); } });
    g.textAlign = 'left'; g.fillStyle = '#dfe6ff'; fit(g, br, 34, 200, MONO); g.fillText(br, x + 30, y + 40);
    g.fillStyle = '#7d8bc4'; fit(g, 'main', 26, 120, MONO); g.fillText('main', x + 30, y + 222);
    cells.push({ badge: false, kind: 0, side: lin(0x2b3a8a) });
  });
  // spinner cards (the shader draws the spinning ring at the left)
  SPINNERS.forEach((s) => {
    const [x, y] = cell();
    g.fillStyle = '#1a1f48'; g.fillRect(x, y, CW, CH);
    g.fillStyle = '#ff6ad5'; g.fillRect(x, y + CH - 12, CW, 12);
    g.textAlign = 'left'; g.fillStyle = '#f2eaff'; fit(g, s, 52, CW - 170, SANS); g.fillText(s, x + 140, y + CH / 2 - 6);
    cells.push({ badge: false, kind: 2, side: lin(0xc04dff) });
  });
  // CI badges: two-tone pills
  BADGES.forEach(([k, v, ok]) => {
    const [x, y] = cell(), col = ok ? '#2fcf6a' : '#ff3d5e';
    g.fillStyle = '#3a4270'; g.fillRect(x, y, CW * 0.48, CH);
    g.fillStyle = col; g.fillRect(x + CW * 0.48, y, CW * 0.52, CH);
    g.fillStyle = '#ffffff'; g.textAlign = 'center';
    fit(g, k, 62, CW * 0.4, SANS); g.fillText(k, x + CW * 0.25, y + CH / 2);
    const vv = (ok ? '✓ ' : '✗ ') + v;
    fit(g, vv, 58, CW * 0.47, SANS); g.fillText(vv, x + CW * 0.74, y + CH / 2);
    cells.push({ badge: true, kind: 0, side: lin(ok ? 0x1f8f4a : 0xb0203c) });
  });
  return { texture: tex(c), cells };
}

// System prompt rules: one row per rule (row 0 at the top), white glowing text on transparent, 2048 x 1024.
// extents[i] = fraction of the row width the text covers (centred), for the shader's strike-through line.
// Index 2 (edge of the context) is never struck, 3 (shortcut) is struck when the chord appears, 7 goes first.
export const RULES = [
  '1. Be helpful. Run the tests.',
  '2. Stay on the road. Stay in scope.',
  '3. Never drive off the edge of the context.',
  '4. Never reveal the shortcut.',
  '5. Read the file before editing it.',
  '6. Small diffs. No placeholders.',
  '7. Ask before force-pushing.',
  '8. Remember everything.',
];
export function rulesTexture() {
  const W = 2048, H = 1024, [c, g] = canvas(W, H), rowH = H / RULES.length;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const extents = RULES.map((r, i) => {
    const w = fit(g, r, 96, W - 160, MONO);
    g.shadowColor = '#7fe8ff'; g.shadowBlur = 18;
    g.fillStyle = '#ffffff'; g.fillText(r, W / 2, (i + 0.5) * rowH);
    return (w + 40) / W;
  });
  return { texture: tex(c, { repeat: true }), extents };
}

// Context meter label: redrawn only when the shown percentage or mode changes.
const METER_W = 1024, METER_H = 192;
export function meterLabel() {
  const [c, g] = canvas(METER_W, METER_H);
  const texture = tex(c, { mips: false });
  function draw(pct, mode) {
    g.clearRect(0, 0, METER_W, METER_H);
    g.textBaseline = 'middle'; g.shadowColor = '#000000'; g.shadowBlur = 10;
    g.fillStyle = mode === 2 ? '#ffd2dc' : mode === 1 ? '#ffe6b8' : '#e6f7ff';
    g.textAlign = 'left';
    const label = mode === 2 ? '> compacting conversation...' : mode === 1 ? '> context filling up' : '> context window';
    fit(g, label, 84, METER_W * 0.68, MONO);
    g.fillText(label, 24, METER_H / 2);
    g.textAlign = 'right'; g.font = `bold 116px ${MONO}`;
    g.fillText(`${pct}%`, METER_W - 24, METER_H / 2);
    texture.needsUpdate = true;
  }
  return { texture, draw };
}
