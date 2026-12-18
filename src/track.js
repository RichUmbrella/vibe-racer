// Course dispatcher: createTrack builds the course registered under trackId (src/world/courses/index.js).
// Shared road builders live in src/world/road.js (re-exported here for older imports).
import { COURSES } from './world/courses/index.js';
export { buildRoad, ribbon, mirror, makeTrack } from './world/road.js';

export function createTrack(scene, renderer, trackId = 'localhost') {
  const course = COURSES[trackId];
  if (!course) throw new Error(`Unknown track "${trackId}"`);
  return course.createCourse(scene, renderer);
}
