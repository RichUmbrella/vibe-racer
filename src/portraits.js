// Racer portraits: each racer's real 3D mascot (and the top of its kart) rendered once with studio lighting, framed on
// the head, with an ink outline matching the HUD's sticker style. Used by the character cards and the minimap icons.
// One offscreen renderer draws them all and is freed straight after; null means "no WebGL, draw your own fallback".
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildModel } from './kart.js';

export const PORTRAIT_SIZE = 256;
const INK = '#1a1030', OUTLINE = 6;
const cache = new Map();
const keyOf = (c) => c.id || c.name;

// Portrait canvases for these characters (rendered on first request, cached after).
export function portraitsFor(characters) {
  const todo = characters.filter((c) => !cache.has(keyOf(c)));
  if (todo.length) renderAll(todo);
  return characters.map((c) => cache.get(keyOf(c)) ?? null);
}
export const portraitOf = (character) => portraitsFor([character])[0];

function renderAll(chars) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  } catch {
    for (const c of chars) cache.set(keyOf(c), null);
    return;
  }
  const S = PORTRAIT_SIZE;
  renderer.setPixelRatio(1);
  renderer.setSize(S, S, false);
  renderer.toneMapping = THREE.NeutralToneMapping; // same look as the race
  renderer.toneMappingExposure = 1.1;
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
  pmrem.dispose();
  scene.environment = env.texture;
  scene.environmentIntensity = 0.55;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6b5a8a, 1.1));
  const keyLight = new THREE.DirectionalLight(0xfff2e0, 2.4);
  keyLight.position.set(3, 5, 4);
  const rim = new THREE.DirectionalLight(0x9fd0ff, 1.8); // cool rim so dark mascots separate from the card
  rim.position.set(-4, 3, -3);
  scene.add(keyLight, rim);
  const camera = new THREE.PerspectiveCamera(26, 1, 0.05, 100);
  const box = new THREE.Box3(), size = new THREE.Vector3(), target = new THREE.Vector3();
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  for (const c of chars) {
    const m = buildModel(c);
    m.root.rotation.y = -0.38; // three-quarter view
    scene.add(m.root);
    m.root.updateMatrixWorld(true);
    box.setFromObject(m.head).getSize(size);
    const r = Math.max(size.x, size.y, size.z) * 0.5;
    box.getCenter(target).y -= r * 0.05; // a sliver of the kart below the head
    const dist = (r * 1.55) / tanHalf;
    camera.position.set(target.x, target.y + dist * 0.34, target.z + dist); // high enough to see over the wheel
    camera.lookAt(target);
    renderer.render(scene, camera);
    cache.set(keyOf(c), outlined(renderer.domElement, S));
    scene.remove(m.root);
  }
  env.dispose();
  renderer.dispose();
  renderer.forceContextLoss(); // geometry/materials are the game's shared caches: never disposed here
}

// Copy with an ink outline: the silhouette tinted ink, stamped in a ring under the colour image.
function outlined(src, S) {
  const sil = document.createElement('canvas');
  sil.width = sil.height = S;
  const s = sil.getContext('2d');
  s.drawImage(src, 0, 0);
  s.globalCompositeOperation = 'source-in';
  s.fillStyle = INK;
  s.fillRect(0, 0, S, S);
  const out = document.createElement('canvas');
  out.width = out.height = S;
  const g = out.getContext('2d');
  for (let a = 0; a < 16; a++) g.drawImage(sil, Math.cos((a / 16) * Math.PI * 2) * OUTLINE, Math.sin((a / 16) * Math.PI * 2) * OUTLINE);
  g.drawImage(src, 0, 0);
  return out;
}
