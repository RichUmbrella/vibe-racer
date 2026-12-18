// The Context Window: a long chat floating in a void that runs out of room. Wires the route-graph layout (layout.js),
// the per-segment message-bubble road and set pieces (setpieces.js), the world visuals (world.js) and the forgetting
// effects, hazards and audio (forgetting.js). window.__forceStage (number) overrides the stage for screenshots.
import { buildRoad, makeTrack } from '../../road.js';
import { buildLayout, waterfallTokens, segmentView, boundsOf, TOWER_BODY, WATERFALL, HALFPIPE, BRIDGE, HAZARD_LANES } from './layout.js';
import { createSetPieces } from './setpieces.js';
import { createContextWorld } from './world.js';
import { createForgetting } from './forgetting.js';
import { createLandmarks } from './landmarks.js';
import { createSpectacle } from './spectacle.js';

const forced = { lap: 1, totalLaps: 3, index: 0, blend: 0, intensity: 0 };
function effectiveStage(stage) {
  const f = typeof window !== 'undefined' ? window.__forceStage : undefined;
  if (typeof f !== 'number' || !Number.isFinite(f)) return stage ?? forced;
  forced.index = Math.round(f); forced.lap = forced.index + 1; forced.blend = f; forced.intensity = Math.min(1, f / 2);
  return forced;
}

export function createCourse(scene, renderer) {
  const before = new Set(scene.children);
  const geo = buildLayout();

  // shared road set: keep only the start line, grid slots and gantry (+ the boost-pad shader); the segments draw the rest
  const road = buildRoad(scene, renderer, geo, [0, 0], { name: 'The Context Window' });
  for (const k of ['road', 'shoulders', 'deck', 'pillars', 'caps', 'walls', 'curbs', 'boostPads']) {
    const m = road.meshes[k];
    if (!m) continue;
    scene.remove(m);
    m.geometry.dispose(); m.material.map?.dispose(); if (m.material !== road.padMat) m.material.dispose();
    if (m.isInstancedMesh) m.dispose();
  }

  const pieces = createSetPieces(scene, renderer, geo, road.padMat);
  const wf = segmentView(geo, WATERFALL.segment);
  const ctx = {
    graph: geo.graph,
    segments: pieces.segments,
    tower: { center: TOWER_BODY.base.clone(), radius: TOWER_BODY.radius, height: TOWER_BODY.height },
    waterfall: { top: wf.at(WATERFALL.d0).pos.clone(), bottom: wf.at(WATERFALL.d1).pos.clone(), width: WATERFALL.width },
    halfpipe: { segment: HALFPIPE.segment, d0: HALFPIPE.d0, d1: HALFPIPE.d1 },
    bridge: { segment: BRIDGE.segment, d0: BRIDGE.d0, d1: BRIDGE.d1, pads: pieces.pads },
    hazardLanes: HAZARD_LANES,
    bounds: boundsOf(geo),
  };
  const world = createContextWorld(scene, renderer, ctx);
  const forgetting = createForgetting(scene, renderer, ctx);
  ctx.geo = geo; // for landmarks/spectacle: per-variant samples (geo.routes) and segmentView
  const landmarks = createLandmarks(scene, renderer, ctx);
  const spectacle = createSpectacle(scene, renderer, ctx);

  const added = scene.children.filter((o) => !before.has(o));
  const track = makeTrack(scene, geo, added, {
    hazards: forgetting.hazards,
    update(dt, time, focusPos, stageIn) {
      const stage = effectiveStage(stageIn);
      pieces.update(time);
      world.update(dt, time, focusPos, stage);
      forgetting.update(dt, time, focusPos, stage);
      landmarks.update(dt, time, focusPos, stage);
      spectacle.update(dt, time, focusPos, stage);
      road.padMat.uniforms.uTime.value = time;
    },
    dispose() { world.dispose(); forgetting.dispose(); landmarks.dispose(); spectacle.dispose(); },
  });
  track.tokenSpots = waterfallTokens(geo); // items.js adds these to its token lines: a dense run down the waterfall
  return track;
}
