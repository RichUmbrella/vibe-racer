// Node resolve hook: maps the browser import map ('three', 'three/addons/') to node_modules for tests.
const ROOT = new URL('../../node_modules/three/', import.meta.url).href;
export async function resolve(spec, ctx, next) {
  if (spec === 'three') return { url: ROOT + 'build/three.module.js', shortCircuit: true };
  if (spec.startsWith('three/addons/')) return { url: ROOT + 'examples/jsm/' + spec.slice(13), shortCircuit: true };
  return next(spec, ctx);
}
