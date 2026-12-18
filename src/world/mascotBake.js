// Racer mascots baked for instancing: the grandstand crowd (scenery.js) and the Datacenter sub agents share these.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { SimplifyModifier } from 'three/addons/modifiers/SimplifyModifier.js';
import { buildMascot } from '../kart.js';

// A racer's mascot (no kart) baked into one indexed, vertex-coloured geometry standing on y = 0.
export function mascotGeometry(ch) {
  const root = buildMascot(ch), parts = [], c = new THREE.Color();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrixWorld);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
    const n = g.attributes.position.count, col = g.attributes.color ?? new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3);
    const mat = o.material, glow = mat.isMeshBasicMaterial ? 2.5 : 1; // unlit glow parts (Codex ">_", Grok eyes) stay bright when lit
    for (let i = 0; i < n; i++) {
      c.fromBufferAttribute(col, i).multiply(mat.color).multiplyScalar(glow);
      if (mat.emissive) c.add(mat.emissive);
      col.setXYZ(i, c.r, c.g, c.b);
    }
    g.setAttribute('color', col);
    parts.push(g);
  });
  const g = mergeVertices(mergeGeometries(parts));
  g.computeBoundingBox();
  return g.translate(0, -g.boundingBox.min.y, 0);
}

const simplifier = new SimplifyModifier();
// Swaps `mesh.geometry` (a baked mascot) for a simplified copy once meshopt has made it, removing `removeFraction` of
// the vertices; the full mesh stays if it fails. `alive()` = false skips the swap (the owner was disposed meanwhile).
export function simplifyMascot(mesh, removeFraction, label, alive = () => true) {
  const g = mesh.geometry;
  return simplifier.modify(g, Math.floor(g.attributes.position.count * removeFraction))
    .then((sg) => { if (!alive()) { sg.dispose(); return; } mesh.geometry = sg; g.dispose(); })
    .catch((e) => console.warn(`${label} simplify failed, keeping full mesh`, e));
}
