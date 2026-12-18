// The two thumbs have separate origins. Any point on the corresponding half
// of the screen can start a gesture, even over the illustrated guides.
export const touchPrefs = { auto: true, chat: true };
const prefKey = 'vibe-racer.controls.v2';
try {
  const saved = JSON.parse(localStorage.getItem(prefKey));
  for (const k of Object.keys(touchPrefs)) if (typeof saved?.[k] === 'boolean') touchPrefs[k] = saved[k];
} catch { /* Storage may be unavailable for a standalone file. */ }

export function bindTouchPrefs(root) {
  const switches = [...root.querySelectorAll('[data-option]')];
  function refresh() {
    for (const b of switches) b.setAttribute('aria-checked', String(touchPrefs[b.dataset.option]));
    root.classList.toggle('manual-gas', !touchPrefs.auto);
    root.classList.toggle('chat-off', !touchPrefs.chat);
    if (!touchPrefs.chat) root.querySelector('.ticker')?.classList.remove('show');
  }
  for (const b of switches) b.addEventListener('click', () => {
    const key = b.dataset.option;
    touchPrefs[key] = !touchPrefs[key];
    refresh();
    try { localStorage.setItem(prefKey, JSON.stringify(touchPrefs)); } catch {}
  });
  refresh();
}

const guides = `
  <div class="wheel-guide" aria-hidden="true">
    <div class="steer-arc">
      <svg viewBox="0 0 120 120" fill="none" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 51 4 60l8 9M108 51l8 9-8 9" stroke="#150e30" stroke-width="10"/>
        <path d="M12 51 4 60l8 9M108 51l8 9-8 9" stroke="#a8f6ff" stroke-width="5"/>
        <g class="wheel">
          <path d="M22 51 60 58 98 51 97 63 71 71 66 100H54L49 71 23 63Z" fill="#d8ecff" stroke="#1a1030" stroke-width="4"/>
          <circle cx="60" cy="60" r="39" stroke="#1a1030" stroke-width="16"/>
          <circle cx="60" cy="60" r="39" stroke="#44dcff" stroke-width="10"/>
          <path d="M26 41A39 39 0 0 0 26 79M94 41A39 39 0 0 1 94 79" stroke="#332962" stroke-width="10"/>
          <path d="M34 31Q59 9 86 31" stroke="#d5ffff" stroke-width="2.8"/>
          <path d="M60 16V26" stroke="#1a1030" stroke-width="10"/><path d="M60 16V26" stroke="#ffd23f" stroke-width="6"/>
          <circle cx="60" cy="60" r="14" fill="#332962" stroke="#1a1030" stroke-width="4"/>
          <path d="M52 55 59 66 68 55" stroke="#ffd23f" stroke-width="5"/>
        </g>
      </svg>
    </div>
    <span>Drag to steer</span>
  </div>
  <div class="gesture-guide" aria-hidden="true">
    <div class="glide-axis">
      <svg viewBox="0 0 24 16"><path d="m3 13 9-9 9 9"/></svg>
      <div class="glide-line"><i></i></div>
      <svg viewBox="0 0 24 16"><path d="m3 3 9 9 9-9"/></svg>
    </div>
    <span class="drift-hint">Drift</span>
    <span class="item-hint"></span>
    <span class="brake-hint">Brake</span>
  </div>
  <div class="drag-trace trace-steer" aria-hidden="true"></div>
  <div class="drag-trace trace-pedal" aria-hidden="true"></div>
  <span class="rear-hint" aria-hidden="true">Rear view</span>
  <button class="drive-pause" type="button" aria-label="Pause race">
    <svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><rect x="7" y="5" width="6.5" height="22" rx="2"/><rect x="18.5" y="5" width="6.5" height="22" rx="2"/></svg>
  </button>`;

export function createTouch() {
  const panel = document.createElement('div');
  panel.className = 'touch-controls';
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', 'Drag on the left to steer. Swipe up on the right to drift, down to brake, or tap to use your item. Hold the map to look back.');
  panel.innerHTML = guides;
  document.body.appendChild(panel);
  const wheel = panel.querySelector('.wheel');
  const tip = panel.querySelector('.item-hint');
  const pause = panel.querySelector('.drive-pause');
  const traces = { steer: panel.querySelector('.trace-steer'), pedal: panel.querySelector('.trace-pedal') };
  const pointers = new Map();
  const screen = document.documentElement;
  const compact = matchMedia('(pointer: coarse), (max-width: 640px), (max-width: 1000px) and (max-height: 540px)');
  let touched = navigator.maxTouchPoints > 0 && matchMedia('(any-pointer: coarse)').matches;
  let physical = false, active = false, steer = 0, pedal = 'idle', looking = false;
  let useItem = false, hop = false, paused = false;
  let itemIcon = '', lastHint = '';

  function drawPedal() {
    const hint = itemIcon ? itemIcon + ' Tap' : touchPrefs.auto && !physical ? 'Auto gas' : 'Hold gas';
    if (hint !== lastHint) {
      tip.textContent = lastHint = hint;
      tip.classList.toggle('ready', !!itemIcon);
    }
  }
  function center() {
    steer = 0;
    wheel.style.transform = '';
    traces.steer.hidden = true;
  }
  function lift() {
    traces.pedal.hidden = true;
    panel.dataset.pedal = pedal = 'idle';
  }
  function reset() {
    pointers.clear();
    paused = useItem = hop = looking = false;
    panel.classList.remove('rear-view');
    center(); lift();
  }
  function layout() {
    const mobile = touched || compact.matches;
    if (active !== mobile) reset();
    active = mobile;
    screen.classList.toggle('touch', active);
  }
  reset();
  layout();
  addEventListener('resize', layout);
  matchMedia('(orientation: portrait)').addEventListener?.('change', reset);
  addEventListener('pointerdown', e => {
    if (!touched && e.pointerType === 'touch') { touched = true; layout(); }
    if (active) physical = false;
  }, {capture:true, passive:true});

  const travel = () => Math.min(84, Math.max(43, Math.min(innerWidth, innerHeight) * .158));
  function trace(p, dx, dy) {
    const line = traces[p.role];
    line.hidden = false;
    line.style.left = p.x + 'px';
    line.style.top = p.y + 'px';
    line.style.width = Math.hypot(dx, dy) + 'px';
    line.style.transform = 'rotate(' + Math.atan2(dy, dx) + 'rad)';
  }
  function move(p, e) {
    let dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (p.role === 'steer') {
      // A little thumb jitter should stay straight. Slide the origin on overtravel
      // so the player can turn back immediately after a long swipe.
      if (Math.abs(dx) > p.range) {
        dx = Math.sign(dx) * p.range;
        p.x = e.clientX - dx;
      }
      const fraction = Math.max(0, (Math.abs(dx) - 4) / (p.range - 4));
      steer = Math.sign(dx) * fraction * (0.72 + 0.28 * fraction);
      wheel.style.transform = 'rotate(' + (steer * 108) + 'deg)';
      trace(p, dx, 0);
    } else if (p.role === 'pedal') {
      if (Math.hypot(dx, dy) > 10) p.tap = false;
      // Hysteresis lets a thumb relax a little while holding a brake or a drift.
      const edge = p.range * .38;
      const next = dy < -(pedal === 'drift' ? edge * .46 : edge) ? 'drift'
        : dy > (pedal === 'brake' ? edge * .46 : edge) ? 'brake' : 'gas';
      if (next === 'drift' && pedal !== next) hop = true;
      panel.dataset.pedal = pedal = next;
      trace(p, 0, Math.min(p.range, Math.max(-p.range, dy)));
    }
  }
  panel.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button')) return;
    e.preventDefault();
    const mm = document.querySelector('.minimap')?.getBoundingClientRect();
    const onMap = mm && e.clientX >= mm.left && e.clientX <= mm.right && e.clientY >= mm.top && e.clientY <= mm.bottom;
    const role = onMap ? 'rear' : e.clientX < innerWidth / 2 ? 'steer' : 'pedal';
    if ([...pointers.values()].some(p => p.role === role)) return;
    const p = { role, x:e.clientX, y:e.clientY, range:travel(), start:performance.now(), tap:!!itemIcon };
    pointers.set(e.pointerId,p);
    try { panel.setPointerCapture(e.pointerId); } catch { /* window also receives releases */ }
    if (role === 'rear') {
      looking = true;
      panel.classList.add('rear-view');
    } else move(p,e);
  });
  addEventListener('pointermove', e => {
    const p = pointers.get(e.pointerId);
    if (p) move(p,e);
  }, {passive:true});
  function release(e) {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    pointers.delete(e.pointerId);
    if (p.role === 'steer') center();
    if (p.role === 'rear') {
      looking = false;
      panel.classList.remove('rear-view');
    }
    if (p.role === 'pedal') {
      if (e.type === 'pointerup') {
        // Some OSes coalesce the last move of a quick swipe into pointerup.
        move(p,e);
        if (p.tap && itemIcon && performance.now() - p.start < 260) useItem = true;
      } else hop = false;
      lift();
    }
  }
  for (const event of ['pointerup','pointercancel','lostpointercapture']) addEventListener(event, release, true);
  for (const event of ['blur','pagehide','orientationchange']) addEventListener(event, reset);
  document.addEventListener('visibilitychange', reset);
  panel.addEventListener('contextmenu', e => e.preventDefault());
  pause.addEventListener('click', () => { paused = true; });

  return {
    reset,
    physical() { physical = true; },
    setItem(icon) { itemIcon = icon; drawPedal(); },
    read(racing) {
      if (active) drawPedal();
      const brake = pedal === 'brake';
      const auto = active && !physical && touchPrefs.auto && racing && !document.hidden;
      const gas = !brake && (auto || pedal === 'gas' || pedal === 'drift');
      const state = { steer, gas, brake, drift:hop || pedal === 'drift', useItem, lookBack:looking, pause:paused };
      useItem = hop = paused = false;
      return state;
    },
  };
}
