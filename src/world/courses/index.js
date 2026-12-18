// Course registry: track id (TRACKS in data.js) -> module exporting createCourse(scene, renderer) -> CONTRACT track.
// Static imports so tools/build_single.py follows them into the single-file build.
import * as localhost from './localhost.js';
import * as testbed from './testbed.js';
import * as datacenter from './datacenter/index.js';

export const COURSES = {
  localhost,
  testbed,
  datacenter,
};
