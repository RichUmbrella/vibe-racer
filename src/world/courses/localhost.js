// Localhost Lagoon: sunny coast course (sky, terrain, cove bridge, scenery) on the shared road builders.
import { buildCenterline, bridgeRange } from '../centerline.js';
import { buildRoad, makeTrack } from '../road.js';
import { createSky } from '../sky.js';
import { createTerrain } from '../terrain.js';
import { createScenery } from '../scenery.js';
import { SUNNY_COVE } from '../themes.js';

export const LOCALHOST = {
  // Control points [x, y, z]. Driving order: start straight north (boost pads), sweeping left onto the ridge,
  // cliff-top S-curves, a dive to the eastern hairpin, the coastal run west over the cove bridge, a crest,
  // and a final sweeper back onto the straight. Start/finish is the first point (u = 0).
  points: [
    [0, 2, -40],
    [0, 3, 90],
    [0, 5, 200],
    [16, 7.5, 285],
    [75, 10, 335],
    [155, 12, 338],
    [215, 13, 300],
    [262, 13.5, 252],
    [325, 13, 238],
    [385, 12, 250],
    [432, 11, 220],
    [444, 10, 165],
    [424, 9, 112],
    [420, 8, 62],
    [421, 7.5, 34],
    [433, 7, 8],
    [460, 7, -4],
    [484, 7, -5],
    [515, 7, -18],
    [529, 7, -50],
    [515, 7, -83],
    [482, 7, -97],
    [440, 7, -102],
    [390, 7.5, -106],
    [325, 8, -114],
    [262, 8, -122],
    [196, 8.5, -132],
    [138, 10.5, -150],
    [84, 9, -170],
    [36, 6, -168],
    [4, 3.5, -132],
  ],
  scale: 0.93,
  smoothPoints: 360,
  smoothIterations: 40,
  bridge: [0.765, 0.81],
  grid: { first: 9, row: 8, stagger: 4, lat: 4.5 },
  // down the start straight plus one on the coastal run
  boostPads: [{ d: 70, lat: -5 }, { d: 130, lat: 5 }, { d: 190, lat: 0 }, { u: 0.7, lat: -4 }],
  // rows of 4 spread around the lap, clear of the pads
  itemRows: [0.17, 0.36, 0.53, 0.77, 0.9],
  itemLanes: [-7.5, -2.5, 2.5, 7.5],
};

export function createCourse(scene, renderer) {
  const theme = SUNNY_COVE;
  const before = new Set(scene.children);
  const geo = buildCenterline(LOCALHOST);
  const bridge = bridgeRange(geo);
  const sky = createSky(scene, renderer, theme);
  const terrain = createTerrain(scene, renderer, geo, bridge, theme);
  sky.clouds.position.set(terrain.layout.center.x, 0, terrain.layout.center.y);
  const road = buildRoad(scene, renderer, geo, bridge, theme);
  const scenery = createScenery(scene, geo, terrain, bridge, renderer, theme);
  const added = scene.children.filter((o) => !before.has(o));
  return makeTrack(scene, geo, added, {
    update(dt, time, focusPos) {
      sky.update(time, focusPos);
      terrain.update(time);
      scenery.update(time);
      road.padMat.uniforms.uTime.value = time;
    },
    dispose: () => sky.dispose(),
  });
}
