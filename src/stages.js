// Lap stages: per-lap course state shared with track.update(dt, time, focusPos, stage).
// stage = { lap 1..totalLaps, totalLaps, index = lap - 1, blend (eases toward index over ~2 s), intensity 0..1 over
// the whole race }. One reused object: copy it if you keep it. Emits `stage-change {index, lap}` when index changes.
const BLEND_RATE = 1.5; // exponential ease: ~95% of the way in 2 s
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function createStages(bus) {
  const stage = { lap: 1, totalLaps: 1, index: 0, blend: 0, intensity: 0 };

  function setIndex(index, lap) {
    stage.lap = lap;
    if (index === stage.index) return;
    stage.index = index;
    bus.emit('stage-change', { index, lap });
  }

  return {
    stage,
    // Menus and between races: stage index 0, nothing blended in.
    reset(totalLaps = 1) {
      stage.totalLaps = totalLaps;
      setIndex(0, 1);
      stage.blend = 0; stage.intensity = 0;
      return stage;
    },
    // From the focus kart (the player): its lap and progress (race.js fields) along a track of `length`.
    update(dt, kart, totalLaps, length) {
      stage.totalLaps = totalLaps;
      const lap = clamp(kart.lap || 1, 1, totalLaps);
      setIndex(lap - 1, lap);
      stage.blend += (stage.index - stage.blend) * (1 - Math.exp(-BLEND_RATE * dt));
      if (Math.abs(stage.index - stage.blend) < 1e-3) stage.blend = stage.index;
      // 1 on the final stretch (last 10% of the last lap); never goes back down (reversing doesn't un-break a course)
      const t = kart.finished ? 1 : clamp((kart.progress || 0) / ((totalLaps - 0.1) * length), 0, 1);
      stage.intensity = Math.max(stage.intensity, t);
      return stage;
    },
  };
}
