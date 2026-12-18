// All asset bytes are local. Offline builds inject compressed GLBs before the module graph starts.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CHARACTERS } from './data.js';

const packs = ['hall', 'props', 'lagoon', 'context'];
const library = new Map();
const loader = new GLTFLoader();
const paints = new Map();
const unbase64 = (text) => Uint8Array.from(atob(text), ch => ch.charCodeAt(0)).buffer;
// The single-file build embeds the Draco decoder too: hand DRACOLoader its files from memory instead of fetching them.
const decoder = globalThis.__vrDraco;
const draco = decoder && new DRACOLoader();
if (draco) {
  draco._loadLibrary = async (url) => (url.endsWith('.wasm') ? unbase64(decoder.wasm) : decoder.wrapper);
  loader.setDRACOLoader(draco);
}
async function readModel(id) {
  const embedded = globalThis.__vrModels?.[id];
  if (embedded) return unbase64(embedded); // single-file build: Draco-compressed GLBs from models/web/
  const url = new URL('../models/' + id + '.glb', import.meta.url);
  if (url.protocol === 'file:') {
    const { readFile } = await import('node:fs/promises');
    const data = await readFile(url);
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(url.pathname + ' ' + response.status);
  return response.arrayBuffer();
}

// Bake material tints into the geometry so repeated props and wheel parts can share draw calls.
function tinted(mesh, matrix, keepUV = false) {
  const g = mesh.geometry.clone().applyMatrix4(matrix);
  const { position, color } = g.attributes;
  const rgb = new THREE.BufferAttribute(new Float32Array(position.count * 3), 3);
  const base = mesh.material.color;
  for (let j = 0; j < position.count; j++) {
    if (color) rgb.setXYZ(j, base.r * color.getX(j), base.g * color.getY(j), base.b * color.getZ(j));
    else rgb.setXYZ(j, base.r, base.g, base.b);
  }
  for (const k of Object.keys(g.attributes)) {
    if (k !== 'position' && k !== 'normal' && !(keepUV && k === 'uv')) g.deleteAttribute(k);
  }
  g.setAttribute('color', rgb);
  if (!g.index) g.setIndex(Array.from({length: position.count}, (_,i) => i));
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}

function optimize(scene) {
  const groups = [];
  scene.traverse(o => { if (o.children.some(c => c.isMesh)) groups.push(o); });
  for (const parent of groups) {
    const buckets = new Map();
    for (const child of [...parent.children]) {
      if (!child.isMesh) continue;
      const m = child.material;
      const key = m.emissive?.getHex() ? 'light' : m.roughness > .55 ? 'rubber' : 'paint';
      if (!buckets.has(key)) buckets.set(key, []);
      child.updateMatrix();
      buckets.get(key).push(tinted(child, child.matrix));
      parent.remove(child);
    }
    for (const [key, parts] of buckets) {
      if (!paints.has(key)) paints.set(key, key === 'light'
        ? new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false })
        : new THREE.MeshStandardMaterial({vertexColors:true, roughness: key === 'paint' ? .33 : .78, metalness: key === 'paint' ? .12 : 0}));
      const mesh = new THREE.Mesh(mergeGeometries(parts), paints.get(key));
      mesh.castShadow = mesh.receiveShadow = true;
      parent.add(mesh);
    }
  }
}

const ids = [...CHARACTERS.map(c => c.id), ...packs];
let done = 0;
const splash = globalThis.document?.querySelector?.('#splash span');
await Promise.all(ids.map(async id => {
  try {
    const {scene} = await loader.parseAsync(await readModel(id), '');
    if (!packs.includes(id)) optimize(scene);
    scene.updateMatrixWorld(true);
    library.set(id, scene);
    if (splash) splash.textContent = 'VIBE RACER · ' + Math.round(++done * 100 / ids.length) + '%';
  } catch (error) {
    if (splash) splash.textContent = 'Could not load ' + id + '. Reload to retry.';
    throw new Error('Loading '+id+': '+error.message, {cause:error});
  }
}));
delete globalThis.__vrModels; delete globalThis.__vrDraco;
draco?.dispose(); // frees the decoder workers once every model is in

export function racer(id) { return library.get(id).clone(true); }
export function assetGeometry(pack, name) {
  const node = library.get(pack)?.getObjectByName(name);
  if (!node) throw new Error('Missing asset '+pack+'/'+name);
  const parts = [];
  node.traverse(o => { if (o.isMesh) parts.push(tinted(o, o.matrixWorld, true)); });
  if (!parts.length) throw new Error('Empty asset '+pack+'/'+name);
  if (parts.some(g => !g.attributes.uv)) for (const g of parts) g.deleteAttribute('uv');
  return parts.length === 1 ? parts[0] : mergeGeometries(parts);
}
