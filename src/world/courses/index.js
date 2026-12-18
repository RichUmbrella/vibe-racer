// Course registry: track id (TRACKS in data.js) -> module exporting createCourse(scene, renderer) -> CONTRACT track.
// Static imports so tools/build_single.py follows them into the single-file build.
import * as localhost from './localhost.js';
import * as testbed from './testbed.js';
import * as testbed2 from './testbed2.js';
import * as datacenter from './datacenter/index.js';
import * as context from './context/index.js';

export const COURSES = {
  localhost,
  testbed,
  testbed2, // route-graph / banking / moving-road engine testbed (not in TRACKS)
  datacenter,
  context,
};
