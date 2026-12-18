// Cloud Nine Datacenter: a towering multi-floor data center that is tidy on lap 1, failing on lap 2 and torn open on
// lap 3. Wires the layout, the shared road set (restyled as an indoor deck), the structure, the indoor lighting and the
// breakdown (steam, sub agents, hazards); every part follows lighting.effectiveStage(stage).
import { buildRoad, makeTrack } from '../../road.js';
import { buildLayout, HAZARD_LANES, CEILING_Y } from './layout.js';
import { createStructure, deckTexture } from './structure.js';
import { createIndoorLighting, OPEN_ROOF_SKY } from './lighting.js';
import { createBreakdown } from './breakdown.js';
import { createMayhem } from './mayhem.js';

export function createCourse(scene, renderer) {
  const before = new Set(scene.children);
  const geo = buildLayout();

  // shared road set (deck, curbs, start line, grid, gantry, boost pads) minus its outdoor parts, which the structure replaces
  const road = buildRoad(scene, renderer, geo, [0, 0], { ...OPEN_ROOF_SKY, name: 'Cloud Nine Datacenter' });
  for (const k of ['shoulders', 'walls', 'deck', 'pillars', 'caps']) {
    const m = road.meshes[k];
    if (!m) continue;
    scene.remove(m);
    m.geometry.dispose(); m.material.map?.dispose(); m.material.dispose();
    if (m.isInstancedMesh) m.dispose();
  }
  const deck = road.meshes.road.material;
  deck.map.dispose();
  deck.map = deckTexture(renderer);
  deck.roughness = 0.55; deck.metalness = 0.1;
  deck.needsUpdate = true;

  const structure = createStructure(scene, renderer, geo);
  const lighting = createIndoorLighting(scene, renderer, {
    bounds: structure.bounds, ceilingY: CEILING_Y, beacons: structure.beacons, shafts: structure.shafts,
  });
  structure.useUniforms(lighting.uniforms);
  const breakdown = createBreakdown(scene, renderer, {
    geo, racks: structure.racks, vents: structure.vents, hazardLanes: HAZARD_LANES, bounds: structure.bounds, ceilingY: CEILING_Y,
  });

  // laps 2-3 escalation: falling debris and road obstacles, kept clear of the breakdown's hazards
  const mayhem = createMayhem(scene, {
    geo, hazardLanes: HAZARD_LANES, ceilingY: CEILING_Y, avoid: breakdown.hazards.map((h) => geo.getClosest(h.position).index),
  });

  const added = scene.children.filter((o) => !before.has(o));
  return makeTrack(scene, geo, added, {
    hazards: [...breakdown.hazards, ...mayhem.hazards],
    update(dt, time, focusPos, stageIn) {
      const stage = lighting.effectiveStage(stageIn);
      lighting.update(dt, time, focusPos, stage);
      structure.update(dt, time, stage);
      breakdown.update(dt, time, focusPos, stage);
      mayhem.update(dt, time, focusPos, stage);
      road.padMat.uniforms.uTime.value = time;
    },
    dispose() {
      breakdown.dispose();
      mayhem.dispose();
      lighting.dispose();
    },
  });
}
