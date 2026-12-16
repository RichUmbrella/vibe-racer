// Integration: owns renderer, game loop and race session lifecycle.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { bus } from './bus.js';
import { CHARACTERS, DIFFICULTIES, TOTAL_LAPS, TRACKS, CUPS, POINTS } from './data.js';
import { createTrack } from './track.js';
import { Kart, resolveKartCollisions } from './kart.js';
import { createChaseCamera } from './camera.js';
import { createInput } from './input.js';
import { createAI } from './ai.js';
import { createRace } from './race.js';
import { createItemSystem } from './items.js';
import { createEffects } from './effects.js';
import { createHUD } from './hud.js';
import { createAudio } from './audio.js';

// antialias off on the canvas: the composer's MSAA render target does the anti-aliasing
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping; // keeps saturated toy colours punchy (ACES/AgX wash them out)
renderer.toneMappingExposure = 1.05;
document.getElementById('game').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 4000);

// HDR (half float) 8x MSAA target (or the GPU max); composer.setSize below scales it by the pixel ratio.
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: Math.min(8, renderer.capabilities.maxSamples) }));
composer.addPass(new RenderPass(scene, camera));
// gentle bloom: high threshold so only emissives, sparkles and sun glints glow
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.22, 0.45, 1.0);
// one NaN/Inf scene pixel (pow(<0) in an MSAA edge sample) would blur across every bloom mip and black out the frame: drop it here
bloom.materialHighPassFilter.fragmentShader = bloom.materialHighPassFilter.fragmentShader.replace(
  'vec4 texel = texture2D( tDiffuse, vUv );',
  'vec4 texel = texture2D( tDiffuse, vUv ); texel = any(isnan(texel)) || any(isinf(texel)) ? vec4(0.0) : min(texel, vec4(64.0));');
composer.addPass(bloom);
composer.addPass(new OutputPass());
// SMAA in display space: MSAA resolves before tone mapping, so high-contrast edges (karts against the bright sky) still stair-step
composer.addPass(new SMAAPass());
// final grade in display space: vibrance (lifts muted colours more than already-saturated ones) + soft vignette
composer.addPass(new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uVibrance: { value: 0.22 }, uVignette: { value: 0.28 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uVibrance; uniform float uVignette; varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
      float luma = dot(c.rgb, vec3(0.299, 0.587, 0.114));
      c.rgb = mix(vec3(luma), c.rgb, 1.0 + uVibrance * (1.0 - (mx - mn)));
      vec2 d = vUv - 0.5;
      c.rgb *= 1.0 - uVignette * smoothstep(0.3, 0.85, length(d * vec2(1.25, 1.0)));
      gl_FragColor = vec4(clamp(c.rgb, 0.0, 1.0), c.a);
    }`,
}));
// GTAOPass skipped: it re-renders the scene for normals/depth and costs far too much for 60 fps on a mid laptop.

// Render quality: [pixel ratio, MSAA samples], best first. Internal resolution is also capped at ~1440p worth of
// pixels (fullscreen on a big monitor at 1.5x would otherwise render 4K with 8x MSAA). Steps down when frames run long.
const QUALITY = [[1.5, 8], [1.25, 4], [1, 4], [0.85, 2], [0.7, 0]];
const MAX_PIXELS = 2560 * 1440;
let qLevel = 0, qAvg = 0, qSlow = 0, qPrevTs = 0;
function applyQuality() {
  const [pr, samples] = QUALITY[qLevel];
  const ratio = Math.min(devicePixelRatio, pr, Math.sqrt(MAX_PIXELS / (innerWidth * innerHeight)));
  const n = Math.min(samples, renderer.capabilities.maxSamples);
  for (const rt of [composer.renderTarget1, composer.renderTarget2]) if (rt.samples !== n) { rt.samples = n; rt.dispose(); }
  renderer.setPixelRatio(ratio);
  renderer.setSize(innerWidth, innerHeight);
  composer.setPixelRatio(ratio);
  composer.setSize(innerWidth, innerHeight);
}
// shortcut: only ever steps down (no step-up, so no oscillation); a slow moment early in a session costs quality until reload.
function governQuality(ts, dt) {
  const d = ts - qPrevTs; qPrevTs = ts;
  if (!session || session.state !== 'racing' || paused || document.hidden || !(d > 0 && d < 200)) { qSlow = Math.min(qSlow, 0); return; }
  qAvg = qAvg ? qAvg + (d - qAvg) * 0.05 : d;
  qSlow = qAvg > 18.5 ? qSlow + dt : Math.min(qSlow, 0); // under ~54 fps
  if (qSlow > 2 && qLevel < QUALITY.length - 1) { qLevel++; applyQuality(); qSlow = -3; qAvg = 0; } // give the new level 3 s
}
applyQuality();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  applyQuality();
});

const track = createTrack(scene, renderer);
const input = createInput();
const hud = createHUD(document.getElementById('ui'));
const audio = createAudio(bus);
const fx = createEffects(scene, bus);
const chase = createChaseCamera(camera);

let session = null; // current race
let paused = false;
let lastSetup = null;
let cup = null; // Grand Prix state: { def, raceNo (1-based), rivals, points: Map(characterId -> pts), setup }
let loadTimer = 0;
const timer = new THREE.Timer();
let time = 0;

function disposeSession() {
  if (!session) return;
  for (const k of session.karts) { scene.remove(k.mesh); k.dispose?.(); }
  session.items.dispose();
  session.race.dispose?.();
  fx.reset();
  session = null;
}

// Menu choice -> Grand Prix or single race.
function onMenuStart(choice) {
  if (choice.mode === 'gp') {
    const def = CUPS.find((c) => c.id === choice.cupId) ?? CUPS[0];
    const playerChar = CHARACTERS[choice.characterIndex] ?? CHARACTERS[0];
    const rivals = CHARACTERS.filter((c) => c !== playerChar).sort(() => Math.random() - 0.5).slice(0, track.startGrid.length - 1);
    cup = { def, raceNo: 1, rivals, points: new Map(), setup: choice };
    beginRace({ characterIndex: choice.characterIndex, difficultyIndex: choice.difficultyIndex, trackId: def.tracks[0], mode: 'gp' });
  } else {
    cup = null;
    beginRace({ characterIndex: choice.characterIndex, difficultyIndex: choice.difficultyIndex, trackId: choice.trackId ?? TRACKS[0].id, mode: 'single' });
  }
}

// Loading card with the track name and a tip, then the race.
function beginRace(setup) {
  disposeSession();
  paused = false;
  audio.resume();
  hud.hideMenu();
  hud.showPause(false);
  hud.showRaceUI(false);
  const t = TRACKS.find((x) => x.id === setup.trackId) ?? TRACKS[0];
  hud.showLoading({ kicker: cup && setup.mode === 'gp' ? `${cup.def.name} · Heat ${cup.raceNo}/${cup.def.tracks.length}` : 'Single Race', name: t.name, desc: t.desc });
  clearTimeout(loadTimer);
  loadTimer = setTimeout(() => { hud.hideLoading(); startRace(setup); }, 1700);
}

function startRace(setup) {
  lastSetup = setup;
  // Single track for now: every heat restarts on the same track, so setup.trackId is not used to rebuild it.
  disposeSession();
  paused = false;
  audio.resume();
  const diff = DIFFICULTIES[setup.difficultyIndex] ?? DIFFICULTIES[1];
  const playerChar = CHARACTERS[setup.characterIndex] ?? CHARACTERS[0];
  // Grand Prix keeps the same 7 rivals for every heat
  const rivals = cup && setup.mode === 'gp' ? cup.rivals
    : CHARACTERS.filter((c) => c !== playerChar).sort(() => Math.random() - 0.5).slice(0, track.startGrid.length - 1);
  const playerSlot = 5; // start mid-back of the grid
  const karts = [];
  const order = [playerChar, ...rivals];
  order.forEach((character, i) => {
    const kart = new Kart({ character, isPlayer: i === 0, speedMul: diff.speedMul });
    scene.add(kart.mesh);
    karts.push(kart);
  });
  // grid: player at playerSlot, rivals fill the rest in order
  const slots = track.startGrid.map((_, i) => i).filter((i) => i !== playerSlot);
  karts.forEach((k, i) => {
    const s = track.startGrid[i === 0 ? playerSlot : slots[i - 1]];
    k.reset(s.position, s.heading);
    k.frozen = true;
  });
  const player = karts[0];
  const ais = karts.slice(1).map((k, i) =>
    createAI(k, track, { skill: Math.min(1, diff.aiSkill * (0.9 + 0.1 * Math.random()) + (i < 2 ? 0.05 : 0)) }));
  const race = createRace({ track, karts, totalLaps: TOTAL_LAPS, bus });
  const items = createItemSystem({ scene, track, karts, bus });
  session = { mode: setup.mode, karts, player, ais, race, items, state: 'countdown', stateTime: 0, countdownStep: 4, playerAI: null, resultsShown: false };
  chase.snap(player);
  hud.hideMenu();
  hud.showPause(false);
  hud.showRaceUI(true);
}

function quitToMenu() {
  clearTimeout(loadTimer);
  hud.hideLoading();
  cup = null;
  disposeSession();
  paused = false;
  hud.showPause(false);
  hud.showRaceUI(false);
  hud.showMenu({ characters: CHARACTERS, difficulties: DIFFICULTIES, tracks: TRACKS, cups: CUPS, onStart: onMenuStart });
}

function updateSession(dt, inp) {
  const s = session;
  s.stateTime += dt;

  if (s.state === 'countdown') {
    // 1s of intro, then 3, 2, 1, GO
    const step = Math.max(0, 4 - Math.floor(s.stateTime - 0.0));
    if (s.stateTime >= 1 && step < s.countdownStep) {
      s.countdownStep = step;
      if (step >= 1) { bus.emit('countdown', { n: step }); hud.showCountdown(step); }
    }
    if (s.stateTime >= 4) {
      s.state = 'racing'; s.stateTime = 0;
      for (const k of s.karts) k.frozen = false;
      bus.emit('go', {});
      hud.showCountdown(0);
    }
  }

  // controls
  if (s.player.finished) {
    if (!s.playerAI) s.playerAI = createAI(s.player, track, { skill: 0.8 });
    s.playerAI.update(dt, { karts: s.karts, race: s.race, items: s.items, player: s.player });
  } else {
    s.player.input.throttle = inp.throttle;
    s.player.input.steer = inp.steer;
    s.player.input.drift = inp.drift;
    s.player.input.useItem = inp.useItem;
  }
  const ctx = { karts: s.karts, race: s.race, items: s.items, player: s.player };
  for (const ai of s.ais) ai.update(dt, ctx);

  for (const k of s.karts) k.update(dt, track);
  resolveKartCollisions(s.karts, bus);
  s.items.update(dt);
  s.race.update(dt);

  if (s.state === 'racing' && s.player.finished) {
    s.state = 'finished'; s.stateTime = 0;
  }
  if (s.state === 'finished' && !s.resultsShown && (s.stateTime > 5 || s.karts.every((k) => k.finished))) {
    s.resultsShown = true;
    const standings = s.race.standings();
    if (s.mode === 'gp' && cup) showCupResults(standings);
    else hud.showResults(standings, { onRestart: () => beginRace(lastSetup), onMenu: quitToMenu });
  }

  chase.update(dt, s.player, { lookBack: inp.lookBack, intro: s.state === 'countdown' ? Math.max(0, 1 - s.stateTime / 3) : 0 });
  hud.update({ player: s.player, karts: s.karts, race: s.race, track, totalLaps: TOTAL_LAPS, state: s.state });
}

// Award points for the heat, then show heat results + animated cup standings.
function showCupResults(standings) {
  const rows = standings.map((st) => {
    const id = st.kart.character.id, before = cup.points.get(id) ?? 0, after = before + (POINTS[st.place - 1] ?? 0);
    cup.points.set(id, after);
    return { name: st.name, color: st.kart.character.body, isPlayer: st.kart.isPlayer, before, after, place: st.place };
  }).sort((a, b) => b.after - a.after || a.place - b.place);
  const total = cup.def.tracks.length;
  hud.showResults(standings, {
    cup: { name: cup.def.name, raceNo: cup.raceNo, total, rows },
    onMenu: quitToMenu,
    onNext: () => {
      if (cup.raceNo >= total) {
        disposeSession();
        hud.showRaceUI(false);
        hud.showTrophy({ cupName: cup.def.name, rows, onMenu: quitToMenu });
        return;
      }
      cup.raceNo++;
      beginRace({ ...lastSetup, trackId: cup.def.tracks[cup.raceNo - 1] });
    },
  });
}

// Menu attract camera: glide along the track.
function updateMenuCamera() {
  const t = (time * 0.012) % 1;
  const p = track.curve.getPointAt(t);
  const ahead = track.curve.getPointAt((t + 0.02) % 1);
  camera.position.set(p.x, p.y + 14, p.z).addScaledVector(new THREE.Vector3(ahead.z - p.z, 0, p.x - ahead.x).normalize(), 18);
  camera.lookAt(ahead.x, ahead.y + 2, ahead.z);
}

function frame(ts) {
  timer.update(ts);
  const dt = Math.max(0, Math.min(timer.getDelta(), 1 / 20)); // rAF timestamp can precede the Timer start on frame 1
  time += dt;
  governQuality(ts, dt);
  const inp = input.poll();

  if (session && inp.pause && session.state !== 'finished') {
    paused = !paused;
    hud.showPause(paused, { onResume: () => { paused = false; hud.showPause(false); audio.setPaused?.(false); }, onQuit: quitToMenu });
    audio.setPaused?.(paused);
  }

  if (session && !paused) updateSession(dt, inp);
  else if (!session) updateMenuCamera();

  if (!paused) {
    track.update(dt, time, session ? session.player.position : camera.position);
    fx.update(dt, session ? session.karts : []);
  }
  audio.update(dt, { player: session?.player ?? null, karts: session?.karts ?? [], state: session ? (paused ? 'paused' : session.state) : 'menu' });
  // cursor: hidden while racing; in menus shown for mouse/keyboard, hidden once a controller is being used
  if (padActive()) padMode = true;
  document.body.classList.toggle('playing', !!session && !paused && session.state !== 'finished');
  document.body.classList.toggle('pad-mode', padMode);
  composer.render();
  requestAnimationFrame(frame);
}

let padMode = false;
addEventListener('mousemove', () => { padMode = false; });
function padActive() {
  for (const gp of navigator.getGamepads ? navigator.getGamepads() : []) {
    if (gp?.connected && (gp.buttons.some((b) => b.pressed) || gp.axes.some((a) => Math.abs(a) > 0.5))) return true;
  }
  return false;
}

// Fullscreen on the first click or key press (browsers need a user gesture; controller buttons don't count).
// In fullscreen, Esc is locked to the game (pause) where supported; hold Esc to leave fullscreen.
function goFullscreen() {
  if (document.fullscreenElement || !document.documentElement.requestFullscreen) return;
  document.documentElement.requestFullscreen({ navigationUI: 'hide' })
    .then(() => navigator.keyboard?.lock?.(['Escape']))
    .catch(() => {}); // refused (no gesture / not allowed): keep playing windowed
}
addEventListener('pointerdown', goFullscreen);
addEventListener('keydown', (e) => { if (e.key !== 'F11') goFullscreen(); });

quitToMenu();
requestAnimationFrame(frame);

// debug handle for testing in the console
window.__game = { get session() { return session; }, get cup() { return cup; }, startRace, onMenuStart, quitToMenu, get quality() { return qLevel; }, track, bus, scene, camera, renderer };
