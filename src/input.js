// Keyboard + Gamepad input. poll() -> { throttle, steer, drift, useItem, lookBack, pause }.
const GAME_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Space', 'KeyE', 'ShiftLeft', 'ShiftRight', 'KeyK', 'KeyC', 'Escape', 'KeyP',
]);
const DEADZONE = 0.15;
const STEER_EASE = 0.1; // seconds for keyboard steering to reach full lock

export function createInput() {
  const keys = new Set();
  let kbSteer = 0;
  let last = performance.now();
  let prevPause = false;

  const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '');
  addEventListener('keydown', (e) => {
    if (typing(e)) return;
    keys.add(e.code);
    // Escape keeps its default so menus/fullscreen still work; other game keys must not scroll the page
    if (GAME_KEYS.has(e.code) && e.code !== 'Escape') e.preventDefault();
  });
  addEventListener('keyup', (e) => { keys.delete(e.code); });
  addEventListener('blur', () => keys.clear());

  const down = (...codes) => codes.some((c) => keys.has(c));

  function poll() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;

    let accel = down('KeyW', 'ArrowUp') ? 1 : 0;
    let brake = down('KeyS', 'ArrowDown') ? 1 : 0;
    const target = (down('KeyD', 'ArrowRight') ? 1 : 0) - (down('KeyA', 'ArrowLeft') ? 1 : 0);
    // ease toward the target; releasing or reversing moves twice as fast so steering never feels sticky
    const rate = (target === 0 || target * kbSteer < 0 ? 2 : 1) * dt / STEER_EASE;
    kbSteer += Math.max(-rate, Math.min(rate, target - kbSteer));
    let steer = kbSteer;
    let drift = down('Space');
    let useItem = down('KeyE', 'ShiftLeft', 'ShiftRight', 'KeyK');
    let lookBack = down('KeyC');
    let pausePressed = down('Escape', 'KeyP');

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp || !gp.connected) continue;
      const b = (i) => gp.buttons[i]?.pressed || false;
      const v = (i) => gp.buttons[i]?.value || 0;
      const ax = gp.axes[0] || 0;
      const stick = Math.abs(ax) > DEADZONE ? Math.sign(ax) * (Math.abs(ax) - DEADZONE) / (1 - DEADZONE) : 0;
      const dpad = (b(15) ? 1 : 0) - (b(14) ? 1 : 0);
      const padSteer = dpad || stick;
      if (Math.abs(padSteer) > Math.abs(steer)) steer = padSteer;
      accel = Math.max(accel, b(0) ? 1 : 0, v(7));
      brake = Math.max(brake, b(1) ? 1 : 0, v(6));
      drift = drift || b(5) || b(2);
      useItem = useItem || b(4) || b(3);
      lookBack = lookBack || b(8);
      pausePressed = pausePressed || b(9);
      break; // first connected pad only
    }

    const pause = pausePressed && !prevPause;
    prevPause = pausePressed;
    return { throttle: Math.max(-1, Math.min(1, accel - brake)), steer, drift, useItem, lookBack, pause };
  }

  return { poll };
}
