// Synthesized audio: engine, SFX and procedural music.
// Everything is a no-op until resume() has created a running AudioContext.

const mtof = (m) => 440 * 2 ** ((m - 69) / 12);
const clamp01 = (v) => Math.max(0, Math.min(1, v));

// Race theme: D major, I-V-vi-IV (D A Bm G), 150 BPM, 8 bars (4 arp bars, 4 melody bars).
const RACE_PROG = [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]];
const RACE_ROOT = 62; // D4
// Original 8th-note melody, semitones above D5 (null = rest), one row per bar.
const RACE_MELODY = [
  [4, 7, 12, 11, 12, null, 7, 9],
  [11, null, 9, 7, 9, 11, 14, null],
  [12, 11, 9, 7, 9, null, 4, 7],
  [7, 9, 11, 12, 14, 12, 11, 9],
];
// Menu theme: F major, I-vi-IV-V (F Dm Bb C), 96 BPM.
const MENU_PROG = [[0, 4, 7], [9, 12, 16], [5, 9, 12], [7, 11, 14]];
const MENU_ROOT = 65; // F4

export function createAudio(bus) {
  let ctx = null, master, comp, musicBus, sfxBus, noiseBuf;
  let engine = null, rivals = [], screech = null;
  let paused = false, ducked = null;
  let song = null, step = 0, nextT = 0, tempoMul = 1;
  let prevState = null, finishAt = 0, lastPlayer = null;
  let lastDriftLevel = 0, rollTick = 0, rivalTimer = 0, engTimer = 0, lastStorm = 0;
  let engPitch = 0, engCut = 0;
  // course ambience (Cloud Nine Datacenter): `course` = live levels { steam, swarm, stage } from its breakdown, or null
  let course = null, dc = null, courseStage = 0, chatterT = 0;
  // The Context Window: `cw` = live levels { stage, chaos, glitch, typing } from its forgetting module, or null
  let cw = null, cwPad = null, blipT = 0, typeT = 0;
  bus.on('course-audio', (e) => { course = e?.id === 'datacenter' ? e.levels : null; cw = e?.id === 'context' ? e.levels : null; courseStage = 0; });

  const ready = () => ctx && ctx.state === 'running';

  function build() {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
    master = ctx.createGain(); master.gain.value = 0.6;
    comp.connect(master).connect(ctx.destination);
    musicBus = ctx.createGain(); musicBus.gain.value = 0.32; musicBus.connect(comp);
    sfxBus = ctx.createGain(); sfxBus.gain.value = 0.9; sfxBus.connect(comp);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // player engine: 2 detuned saw/square + sub sine + filtered noise -> lowpass
    const eg = ctx.createGain(); eg.gain.value = 0; eg.connect(sfxBus);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 400; lp.Q.value = 3; lp.connect(eg);
    const o1 = osc('sawtooth', 60), o2 = osc('square', 60), sub = osc('sine', 30);
    o2.detune.value = 9; o1.detune.value = -7;
    const g1 = gain(0.5), g2 = gain(0.28), gs = gain(0.8);
    o1.connect(g1).connect(lp); o2.connect(g2).connect(lp); sub.connect(gs).connect(lp);
    const nz = noiseSrc(), bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 1.2;
    const gn = gain(0.12); nz.connect(bp).connect(gn).connect(lp);
    engine = { gain: eg, lp, o1, o2, sub, bp };

    // two quieter rival engines, panned by relative position
    rivals = [0, 1].map(() => {
      const o = osc('sawtooth', 70), f = ctx.createBiquadFilter(), g = gain(0);
      f.type = 'lowpass'; f.frequency.value = 600;
      const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      o.connect(f).connect(g);
      if (pan) g.connect(pan).connect(sfxBus); else g.connect(sfxBus);
      return { o, f, g, pan };
    });

    // drift screech: noise through a resonant bandpass
    const sn = noiseSrc(), sf = ctx.createBiquadFilter(), sg = gain(0);
    sf.type = 'bandpass'; sf.frequency.value = 2400; sf.Q.value = 7;
    sn.connect(sf).connect(sg).connect(sfxBus);
    screech = { f: sf, g: sg };

    // datacenter: server hum (mains drone + fan noise), steam hiss, siren loop (square swept by a slow LFO)
    const hum = gain(0), hlp = ctx.createBiquadFilter(); hlp.type = 'lowpass'; hlp.frequency.value = 420; hlp.connect(hum).connect(sfxBus);
    osc('sine', 60).connect(gain(0.5)).connect(hlp); osc('triangle', 120).connect(gain(0.18)).connect(hlp);
    noiseSrc().connect(gain(0.25)).connect(hlp);
    const hiss = gain(0), hhp = ctx.createBiquadFilter(); hhp.type = 'highpass'; hhp.frequency.value = 2600;
    noiseSrc().connect(hhp).connect(hiss).connect(sfxBus);
    const siren = gain(0), slp = ctx.createBiquadFilter(); slp.type = 'lowpass'; slp.frequency.value = 1800;
    const so = osc('square', 700), lfo = osc('sine', 0.55), depth = gain(260);
    lfo.connect(depth).connect(so.frequency); so.connect(slp).connect(siren).connect(sfxBus);
    // strain: detuned saws that rise in pitch, open up and beat harder as the hall overloads
    const strain = gain(0), stlp = ctx.createBiquadFilter(); stlp.type = 'lowpass'; stlp.frequency.value = 200; stlp.Q.value = 6;
    const sa = osc('sawtooth', 55), sb = osc('sawtooth', 55.4); sa.connect(stlp); sb.connect(stlp); stlp.connect(strain).connect(sfxBus);
    dc = { hum, hlp, hiss, siren, lfo, strain, stlp, sa, sb };

    // context: a calm pad (D minor 9 triangles) -> lowpass, split into a clean path and a staircase waveshaper
    // ("bitcrush" amplitude stepping) that crossfade with chaos; detune and pitch steps grow with the stage
    const pad = gain(0), plp = ctx.createBiquadFilter(); plp.type = 'lowpass'; plp.frequency.value = 1400; plp.Q.value = 0.7;
    const clean = gain(1), crushed = gain(0), crush = ctx.createWaveShaper(), curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) { const x = (i / (curve.length - 1)) * 2 - 1; curve[i] = Math.round(x * 4) / 4; }
    crush.curve = curve;
    plp.connect(clean).connect(pad); plp.connect(crush).connect(crushed).connect(pad); pad.connect(sfxBus);
    const voices = [50, 57, 60, 64, 65].map((m, i) => { const o = osc(i % 2 ? 'sine' : 'triangle', mtof(m)); o.connect(gain(0.16)).connect(plp); return o; });
    const wob = osc('sine', 0.13), wobD = gain(3); wob.connect(wobD); for (const o of voices) wobD.connect(o.detune);
    cwPad = { pad, plp, clean, crushed, voices, wobD };
    return true;
  }
  function osc(type, freq) { const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.start(); return o; }
  function gain(v) { const g = ctx.createGain(); g.gain.value = v; return g; }
  function noiseSrc() { const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; s.start(0, Math.random() * 1.5); return s; }
  const ramp = (param, v, tc = 0.05) => param.setTargetAtTime(v, ctx.currentTime, tc);

  // ---------- one-shot voices ----------
  // tone: oscillator with attack/decay envelope, optional pitch slide and lowpass
  function tone(t, freq, dur, { type = 'square', vol = 0.2, attack = 0.005, slideTo = 0, cutoff = 0, q = 1, dest = sfxBus, detune = 0 } = {}) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); o.detune.value = detune;
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let out = o;
    if (cutoff) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff; f.Q.value = q; o.connect(f); out = f; }
    out.connect(g).connect(dest);
    o.start(t); o.stop(t + dur + 0.02);
  }
  // noise burst through a filter whose frequency can sweep
  function noise(t, dur, { type = 'bandpass', freq = 1000, sweepTo = 0, q = 1, vol = 0.3, attack = 0.003, dest = sfxBus } = {}) {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf; f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(dest);
    s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.02);
  }

  // ---------- drums and instruments (music bus) ----------
  const M = () => musicBus;
  const kick = (t, v = 1) => { tone(t, 160, 0.28, { type: 'sine', vol: 0.9 * v, slideTo: 42, dest: M() }); noise(t, 0.02, { type: 'lowpass', freq: 3000, vol: 0.25 * v, dest: M() }); };
  const snare = (t, v = 1) => { noise(t, 0.16, { type: 'highpass', freq: 1400, vol: 0.45 * v, dest: M() }); tone(t, 210, 0.09, { type: 'triangle', vol: 0.3 * v, slideTo: 150, dest: M() }); };
  const hat = (t, open, v = 1) => noise(t, open ? 0.12 : 0.035, { type: 'highpass', freq: 7500, vol: (open ? 0.16 : 0.09) * v, dest: M() });
  const bass = (t, m, dur, v = 1) => tone(t, mtof(m), dur, { type: 'sawtooth', vol: 0.32 * v, cutoff: 700, q: 4, dest: M() });
  const stab = (t, notes, dur, v = 1) => { for (const m of notes) tone(t, mtof(m), dur, { type: 'square', vol: 0.06 * v, cutoff: 2200, dest: M(), detune: (Math.random() - 0.5) * 8 }); };
  const lead = (t, m, dur, v = 1) => { tone(t, mtof(m), dur, { type: 'square', vol: 0.11 * v, cutoff: 3200, dest: M() }); tone(t, mtof(m), dur, { type: 'sawtooth', vol: 0.06 * v, cutoff: 2600, detune: 12, dest: M() }); };
  const pad = (t, notes, dur, v = 1) => { for (const m of notes) tone(t, mtof(m), dur, { type: 'triangle', vol: 0.07 * v, attack: 0.25, dest: M() }); };
  const pluck = (t, m, dur, v = 1) => tone(t, mtof(m), dur, { type: 'sine', vol: 0.12 * v, dest: M() });

  const SONGS = {
    race: {
      bpm: 150, steps: 16 * 8,
      play(i, t, spb) {
        const bar = Math.floor(i / 16), s = i % 16, ch = RACE_PROG[bar % 4], root = RACE_ROOT + ch[0];
        const fill = bar === 7 && s >= 12;
        if (s % 4 === 0) kick(t);
        if (s === 14 && bar % 2 === 1) kick(t, 0.6);
        if (s === 4 || s === 12) snare(t);
        if (fill) snare(t, 0.35 + (s - 12) * 0.15);
        if (s % 4 === 2) hat(t, true); else if (s % 2 === 1) hat(t, false, 0.7); else hat(t, false, 0.4);
        if (s % 2 === 0) bass(t, root - 24 + (s % 4 === 2 ? 12 : 0), spb * 1.7);
        if (s === 0 || s === 6 || s === 10) stab(t, ch.map((n) => RACE_ROOT + n), spb * (s === 0 ? 3 : 1.6));
        const tones = [...ch, ch[0] + 12, ch[1] + 12, ch[2] + 12];
        const arp = [0, 1, 2, 3, 4, 3, 2, 1, 0, 2, 4, 5, 4, 2, 3, 1][s];
        if (bar < 4) lead(t, RACE_ROOT + tones[arp], spb * 0.9, 0.7);
        else {
          if (s % 2 === 1) pluck(t, RACE_ROOT + tones[arp], spb * 0.9, 0.5);
          const mel = RACE_MELODY[bar - 4][s >> 1];
          if (s % 2 === 0 && mel != null) lead(t, RACE_ROOT + 12 + mel, spb * 1.8, 1.1);
        }
      },
    },
    menu: {
      bpm: 96, steps: 16 * 4,
      play(i, t, spb) {
        const bar = Math.floor(i / 16), s = i % 16, ch = MENU_PROG[bar], root = MENU_ROOT + ch[0];
        if (s === 0) { pad(t, ch.map((n) => MENU_ROOT + n - 12), spb * 16); kick(t, 0.45); }
        if (s === 8) kick(t, 0.35);
        if (s === 12) snare(t, 0.25);
        if (s % 4 === 2) hat(t, false, 0.5);
        if (s === 0 || s === 6 || s === 8) bass(t, root - 24, spb * 3, 0.7);
        if (s % 2 === 0) { const tones = [...ch, ch[0] + 12]; pluck(t, MENU_ROOT + 12 + tones[[0, 1, 2, 3, 2, 1, 2, 1][s >> 1]], spb * 3, 0.8); }
      },
    },
  };

  function setSong(name) {
    const next = name ? SONGS[name] : null;
    if (next === song) return;
    song = next; step = 0; nextT = ctx.currentTime + 0.06;
  }
  function scheduleMusic() {
    if (!song) return;
    const now = ctx.currentTime;
    if (nextT < now - 0.05) nextT = now + 0.02; // tab was hidden: skip instead of flooding
    const spb = 60 / (song.bpm * tempoMul) / 4;
    while (nextT < now + 0.15) { song.play(step, nextT, spb); step = (step + 1) % song.steps; nextT += spb; }
  }

  // ---------- SFX ----------
  const T = () => ctx.currentTime + 0.005;
  function near(kart) {
    if (!kart) return 0;
    if (kart.isPlayer) return 1;
    return nearPos(kart.position) * 0.5;
  }
  function nearPos(p) {
    if (!lastPlayer || !p) return 0;
    const d = Math.hypot(p.x - lastPlayer.position.x, p.z - lastPlayer.position.z);
    return clamp01(1 - d / 50);
  }
  const whoosh = (v = 1, dur = 0.45) => { const t = T(); noise(t, dur, { freq: 350, sweepTo: 3800, q: 1.4, vol: 0.4 * v, attack: 0.05 }); tone(t, 180, dur, { type: 'sawtooth', vol: 0.12 * v, slideTo: 520, cutoff: 1800 }); };
  const thunder = (v = 1) => { const t = T(); noise(t, 1.6, { type: 'lowpass', freq: 1800, sweepTo: 120, vol: 0.7 * v, attack: 0.01 }); noise(t + 0.15, 1.2, { type: 'lowpass', freq: 600, sweepTo: 80, vol: 0.5 * v }); tone(t, 70, 1.2, { type: 'sine', vol: 0.4 * v, slideTo: 35 }); };
  const chime = (notes, gap = 0.08, vol = 0.18, type = 'triangle') => { const t = T(); notes.forEach((m, i) => tone(t + i * gap, mtof(m), 0.35, { type, vol })); };
  const boom = (v) => { const t = T(); noise(t, 0.7, { type: 'lowpass', freq: 2400, sweepTo: 90, vol: 0.8 * v, attack: 0.004 }); tone(t, 90, 0.5, { type: 'sine', vol: 0.6 * v, slideTo: 30 }); };
  const ITEM_SFX = {
    turbo: () => whoosh(1.2, 0.6),
    bolt: () => { const t = T(); tone(t, 1100, 0.22, { type: 'square', vol: 0.18, slideTo: 220, cutoff: 3000 }); noise(t, 0.12, { type: 'highpass', freq: 4000, vol: 0.2 }); },
    seeker: () => { const t = T(); for (let i = 0; i < 3; i++) tone(t + i * 0.07, 400 + i * 220, 0.12, { type: 'sawtooth', vol: 0.12, slideTo: 700 + i * 260, cutoff: 2500 }); },
    slick: () => { const t = T(); noise(t, 0.3, { type: 'lowpass', freq: 900, sweepTo: 200, vol: 0.45 }); tone(t, 220, 0.25, { type: 'sine', vol: 0.3, slideTo: 70 }); },
    shield: () => { const t = T(); tone(t, 523, 0.5, { type: 'triangle', vol: 0.2, slideTo: 1046 }); tone(t + 0.05, 784, 0.6, { type: 'sine', vol: 0.15, slideTo: 1568 }); },
    storm: () => thunder(1),
    forkbomb: () => { const t = T(); for (let i = 0; i < 3; i++) tone(t + i * 0.06, 1200 - i * 150, 0.2, { type: 'square', vol: 0.14, slideTo: 240, cutoff: 3000 }); },
    hallucination: () => { const t = T(); for (let i = 0; i < 5; i++) tone(t + i * 0.04, 600 + ((i * 7) % 5) * 180, 0.05, { type: 'square', vol: 0.09, cutoff: 3500 }); },
    injection: () => { const t = T(); tone(t, 300, 0.35, { type: 'sawtooth', vol: 0.12, slideTo: 1400, cutoff: 2500 }); noise(t, 0.25, { type: 'bandpass', freq: 2500, q: 6, vol: 0.2 }); },
    firewall: () => { const t = T(); tone(t, 110, 0.5, { type: 'sawtooth', vol: 0.2, cutoff: 900 }); noise(t, 0.4, { type: 'lowpass', freq: 1200, sweepTo: 300, vol: 0.3 }); },
    blocker: () => { const t = T(); tone(t, 90, 1.2, { type: 'sawtooth', vol: 0.12, slideTo: 360, cutoff: 1400 }); tone(t, 93, 1.2, { type: 'sawtooth', vol: 0.12, slideTo: 370, cutoff: 1400 }); },
    sudo: () => chime([72, 76, 79, 84, 88, 91], 0.05, 0.16, 'square'),
    autocomplete: () => { whoosh(1.1, 0.6); chime([84, 88], 0.06, 0.1, 'sine'); },
    cachehit: () => chime([88, 95, 100], 0.05, 0.14, 'triangle'),
    gc: () => { const t = T(); noise(t, 0.7, { freq: 3500, sweepTo: 250, q: 1.2, vol: 0.45, attack: 0.02 }); },
  };

  const on = (name, fn) => bus.on(name, (e) => { if (ready()) fn(e || {}); });
  on('hop', (e) => { if (e.kart?.isPlayer) tone(T(), 320, 0.09, { type: 'square', vol: 0.08, slideTo: 640, cutoff: 2000 }); });
  on('land', (e) => { if (e.kart?.isPlayer) { const t = T(); noise(t, 0.08, { type: 'lowpass', freq: 500, vol: 0.18 }); tone(t, 95, 0.1, { type: 'sine', vol: 0.25, slideTo: 50 }); } });
  on('mini-turbo', (e) => { if (e.kart?.isPlayer) whoosh(0.6 + 0.2 * (e.level || 1), 0.3 + 0.1 * (e.level || 1)); });
  on('boost', (e) => { if (e.kart?.isPlayer && e.source !== 'mini-turbo' && e.source !== 'item') whoosh(e.source === 'rocket-start' ? 1.3 : 1, 0.55); });
  on('wall-hit', (e) => {
    const v = near(e.kart) * (0.3 + 0.7 * clamp01(e.strength ?? 0.5)); if (v < 0.03) return;
    const t = T(); tone(t, 130, 0.22, { type: 'sine', vol: 0.55 * v, slideTo: 40 }); noise(t, 0.14, { type: 'lowpass', freq: 900, vol: 0.4 * v });
  });
  on('bump', (e) => {
    const v = Math.max(near(e.a), near(e.b)) * (0.3 + 0.7 * clamp01(e.strength ?? 0.5)); if (v < 0.03) return;
    const t = T(); tone(t, 190, 0.13, { type: 'sine', vol: 0.4 * v, slideTo: 80 }); noise(t, 0.06, { type: 'bandpass', freq: 1200, vol: 0.25 * v });
  });
  on('item-box', (e) => { if (e.kart?.isPlayer) chime([88, 91, 95, 100, 103], 0.035, 0.1, 'sine'); });
  on('item-get', (e) => { if (e.kart?.isPlayer) { const t = T(); tone(t, 1568, 0.4, { type: 'triangle', vol: 0.18 }); tone(t + 0.06, 2093, 0.45, { type: 'triangle', vol: 0.14 }); } });
  on('item-use', (e) => { if (e.kart?.isPlayer) ITEM_SFX[e.item]?.(); });
  on('hit', (e) => {
    if (e.kart?.isPlayer) boom(0.7);
    else if (e.by?.isPlayer) chime([84, 91], 0.06, 0.16, 'square');
  });
  on('explosion', (e) => { const v = lastPlayer ? Math.max(0.15, nearPos(e.position)) : 0.3; boom(v * 0.8); });
  on('blocker-launch', (e) => { // rising swarm buzz for the target
    if (!e.target?.isPlayer) return;
    const t = T(); for (const d of [0, 4, 9]) tone(t, 70 + d, 1.4, { type: 'sawtooth', vol: 0.1, slideTo: 260 + d * 3, cutoff: 1200, attack: 0.3 });
  });
  on('blocker-hit', (e) => { const v = Math.max(near(e.kart), 0.15); boom(v); thunder(0.6 * v); });
  on('injected', (e) => { if (e.kart?.isPlayer) { const t = T(); for (let i = 0; i < 6; i++) tone(t + i * 0.05, 400 + ((i * 5) % 7) * 150, 0.05, { type: 'square', vol: 0.1, cutoff: 3000 }); } });
  on('shield-block', (e) => { if (e.kart?.isPlayer) { const t = T(); tone(t, 1760, 0.3, { type: 'triangle', vol: 0.22, slideTo: 880 }); tone(t, 2637, 0.2, { type: 'sine', vol: 0.1 }); } });
  on('storm', (e) => { const now = ctx.currentTime; if (now - lastStorm > 0.8) { lastStorm = now; thunder(e.kart?.isPlayer ? 1 : 0.5); } });
  on('spin', (e) => { if (e.kart?.isPlayer) { const t = T(); for (let i = 0; i < 4; i++) tone(t + i * 0.12, 900 - i * 140, 0.14, { type: 'square', vol: 0.09, slideTo: 500 - i * 80, cutoff: 2400 }); } });
  on('token', (e) => {
    if (!e.kart?.isPlayer) return;
    const t = T(), m = 84 + Math.min(10, e.count || 0); // pitch climbs as the context window fills
    tone(t, mtof(m), 0.07, { type: 'square', vol: 0.08, cutoff: 5000 }); tone(t + 0.06, mtof(m + 7), 0.16, { type: 'square', vol: 0.08, cutoff: 5000 });
  });
  on('tokens-lost', (e) => {
    if (!e.kart?.isPlayer) return;
    const t = T();
    for (let i = 0; i < (e.count || 1); i++) tone(t + i * 0.07, mtof(91 - i * 3), 0.12, { type: 'triangle', vol: 0.12, slideTo: mtof(79 - i * 3) });
  });
  on('countdown', () => tone(T(), 440, 0.3, { type: 'square', vol: 0.18, cutoff: 3000 }));
  on('go', () => { tone(T(), 880, 0.7, { type: 'square', vol: 0.2, cutoff: 4000 }); tone(T(), 1320, 0.7, { type: 'triangle', vol: 0.1 }); });
  on('lap', (e) => { if (e.kart?.isPlayer) chime([79, 83, 86, 91]); });
  on('final-lap', (e) => {
    if (!e.kart?.isPlayer) return;
    tempoMul = 1.08;
    const t = T();
    [[69, 0, 0.12], [69, 0.13, 0.12], [69, 0.26, 0.12], [74, 0.4, 0.5], [78, 0.4, 0.5], [81, 0.4, 0.6]].forEach(([m, dt, d]) => tone(t + dt, mtof(m), d, { type: 'sawtooth', vol: 0.14, cutoff: 2800 }));
  });
  on('finish', (e) => {
    if (!e.kart?.isPlayer) return;
    finishAt = ctx.currentTime;
    setSong(null);
    const t = T() + 0.05, up = (e.place || 1) <= 3 ? 0 : -3;
    [62, 66, 69, 74, 78].forEach((m, i) => tone(t + i * 0.09, mtof(m + up), 0.25, { type: 'square', vol: 0.12, cutoff: 3500, dest: musicBus }));
    const t2 = t + 0.5;
    [74, 78, 81, 86].forEach((m) => tone(t2, mtof(m + up), 1.4, { type: 'sawtooth', vol: 0.08, cutoff: 3000, attack: 0.02, dest: musicBus }));
    kick(t2); noise(t2, 1.2, { type: 'highpass', freq: 6000, vol: 0.18, dest: musicBus });
  });
  on('dc-zap', (e) => { // failing-rack arc: short electric crackle by distance
    const v = nearPos(e.position) * (e.strength ?? 1); if (v < 0.04) return;
    const t = T(); noise(t, 0.12, { type: 'highpass', freq: 3500, vol: 0.35 * v }); tone(t, 120, 0.1, { type: 'square', vol: 0.12 * v, slideTo: 60, cutoff: 1800 });
  });
  on('dc-impact', (e) => { // falling debris / dropped obstacles landing: a crash scaled by distance to the player
    if (!course || !lastPlayer || !ctx) return;
    const p = lastPlayer.position, d = Math.hypot(e.position.x - p.x, e.position.y - p.y, e.position.z - p.z);
    const v = clamp01(1 - d / 80) * clamp01(0.4 + (e.size || 3) / 8);
    if (v > 0.03) crash(v);
  });
  on('hazard-hit', (e) => {
    if (!(course || cw) || !e.kart?.isPlayer) return;
    const t = T(); // crunch: low thud, gritty noise, a few metal clicks
    tone(t, 110, 0.25, { type: 'sine', vol: 0.5, slideTo: 45 });
    noise(t, 0.3, { type: 'lowpass', freq: 2200, sweepTo: 300, vol: 0.5 });
    for (let i = 0; i < 4; i++) noise(t + 0.02 + i * 0.035, 0.03, { type: 'bandpass', freq: 2500 + Math.random() * 3000, q: 4, vol: 0.25 });
  });
  // alarm klaxon (stage 1): three rising whoops
  function klaxon() {
    const t = T();
    for (let i = 0; i < 3; i++) {
      tone(t + i * 0.7, 380, 0.6, { type: 'sawtooth', vol: 0.12, slideTo: 900, cutoff: 2400, attack: 0.04 });
      tone(t + i * 0.7, 190, 0.6, { type: 'square', vol: 0.06, slideTo: 450, cutoff: 1500, attack: 0.04 });
    }
  }
  const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  function crackle(c) {
    const t = T(), n = 2 + Math.floor(Math.random() * 5 * c);
    for (let i = 0; i < n; i++) noise(t + i * (0.015 + Math.random() * 0.03), 0.02, { type: 'bandpass', freq: 3000 + Math.random() * 5000, q: 6, vol: 0.12 + 0.18 * c });
    if (Math.random() < c) tone(t, 120, 0.12, { type: 'sawtooth', vol: 0.05 * c, cutoff: 1800 }); // mains buzz
  }
  function groan(c) {
    const t = T(), f = 70 + Math.random() * 60;
    tone(t, f, 1.4 + Math.random(), { type: 'sawtooth', vol: 0.06 + 0.06 * c, attack: 0.3, slideTo: f * (0.55 + Math.random() * 0.2), cutoff: 600, q: 8 });
  }
  function crash(c) {
    const t = T();
    tone(t, 70, 0.9, { type: 'sine', vol: 0.5 * c, slideTo: 28 });
    noise(t, 1.2, { type: 'lowpass', freq: 1800, sweepTo: 120, vol: 0.45 * c, attack: 0.01 });
    for (let i = 0; i < 6; i++) noise(t + 0.05 + Math.random() * 0.6, 0.06, { type: 'bandpass', freq: 1500 + Math.random() * 4000, q: 3, vol: 0.15 * c }); // debris
  }
  // context one-shots: assemble chime + whoosh, crumble rumble, compaction whoosh + impact
  on('context-fx', (e) => {
    if (!cw) return;
    const p = lastPlayer?.position, q = e.position;
    const v = p && q ? 0.35 + 0.65 * clamp01(1 - Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) / 160) : 0.6;
    const t = T();
    if (e.kind === 'assemble') {
      whoosh(0.5 * v, 0.9);
      [74, 79, 81, 86].forEach((m, i) => tone(t + 0.9 + i * 0.07, mtof(m), 0.5, { type: 'triangle', vol: 0.13 * v }));
      tone(t + 2.6, mtof(91), 0.25, { type: 'square', vol: 0.06 * v, cutoff: 3000 }); // click into place
    } else if (e.kind === 'crumble') {
      noise(t, 2.6, { type: 'lowpass', freq: 900, sweepTo: 70, vol: 0.45 * v, attack: 0.2 });
      tone(t, 55, 2.2, { type: 'sawtooth', vol: 0.12 * v, slideTo: 30, cutoff: 300, attack: 0.15 });
      for (let i = 0; i < 8; i++) noise(t + 0.2 + Math.random() * 2, 0.05, { type: 'bandpass', freq: 600 + Math.random() * 2500, q: 3, vol: 0.12 * v });
    } else if (e.kind === 'compact') {
      noise(t, 1.1, { freq: 200, sweepTo: 6000, q: 1.2, vol: 0.5, attack: 0.6 }); // rising suck-in
      tone(t, 90, 1.1, { type: 'sawtooth', vol: 0.15, slideTo: 900, cutoff: 2500, attack: 0.5 });
      const t2 = t + 1.1;
      tone(t2, 80, 1.4, { type: 'sine', vol: 0.7, slideTo: 25 });
      noise(t2, 1.8, { type: 'lowpass', freq: 3000, sweepTo: 100, vol: 0.6, attack: 0.005 });
      [62, 65, 69, 74].forEach((m, i) => tone(t2 + i * 0.03, mtof(m), 1.2, { type: 'square', vol: 0.05, cutoff: 1800 }));
    }
  });
  function updateContext(live) {
    if (!cwPad) return;
    const on = live && cw, c = on ? clamp01(cw.chaos || 0) : 0, stg = on ? cw.stage | 0 : 0;
    ramp(cwPad.pad.gain, on ? 0.07 : 0, 0.6);
    ramp(cwPad.plp.frequency, 1400 - 500 * c, 0.5);
    ramp(cwPad.clean.gain, 1 - 0.8 * smooth(0.2, 0.9, c), 0.4);
    ramp(cwPad.crushed.gain, 0.9 * smooth(0.2, 0.9, c), 0.4);
    ramp(cwPad.wobD.gain, 3 + 30 * c, 0.5); // slow detune drift widens
    if (on && stg >= 1 && Math.random() < (0.4 + c) / 30) { // stepped pitch jumps (sample-and-hold), wider on lap 3
      const spread = stg >= 2 ? 60 : 20;
      for (const o of cwPad.voices) o.detune.setValueAtTime(Math.round((Math.random() - 0.5) * spread / 10) * 10, ctx.currentTime);
    }
    const g = on ? clamp01(cw.glitch || 0) : 0;
    blipT -= 1 / 30;
    if (g > 0.05 && blipT <= 0) { // glitch blips near corrupted road
      blipT = (0.05 + Math.random() * 0.25) / g;
      const t = T(), f = 300 + Math.random() * 2400;
      tone(t, f, 0.05, { type: 'square', vol: 0.05 * g, slideTo: f * (Math.random() < 0.5 ? 2 : 0.4), cutoff: 5000 });
      if (Math.random() < 0.3) noise(t + 0.04, 0.03, { type: 'highpass', freq: 5000, vol: 0.08 * g });
    }
    const ty = on ? clamp01(cw.typing || 0) : 0;
    typeT -= 1 / 30;
    if (ty > 0.05 && typeT <= 0) { // soft typing clicks near the bridge
      typeT = 0.06 + Math.random() * 0.14;
      const t = T();
      noise(t, 0.012, { type: 'bandpass', freq: 3000 + Math.random() * 2000, q: 3, vol: 0.07 * ty });
      if (Math.random() < 0.15) noise(t + 0.05, 0.02, { type: 'bandpass', freq: 1500, q: 2, vol: 0.06 * ty }); // space bar
    }
  }
  function updateCourse(live) {
    const on = live && course;
    if (!dc) return;
    const stg = course ? course.stage | 0 : 0; // tracked while paused too, so unpausing doesn't replay the klaxon
    if (on && stg >= 1 && courseStage < 1) klaxon();
    courseStage = stg;
    // destruction ramp: c = 0 calm hum .. 1 full collapse (breakdown levels.chaos, smooth over the whole race)
    const c = on ? clamp01(course.chaos || 0) : 0, k = 1 / 30;
    ramp(dc.hum.gain, on ? 0.07 - 0.03 * c : 0, 0.3);
    ramp(dc.hlp.frequency, 420 + 900 * c, 0.5); // the steady drone gets harsher
    ramp(dc.strain.gain, on ? 0.09 * smooth(0.15, 0.9, c) : 0, 0.5);
    ramp(dc.stlp.frequency, 200 + 1600 * c, 0.5);
    ramp(dc.sa.frequency, 55 * (1 + c), 0.8); ramp(dc.sb.frequency, 55.4 * (1 + c) + 3 * c, 0.8);
    ramp(dc.siren.gain, on ? 0.045 * smooth(0.4, 0.85, c) : 0, 0.4);
    ramp(dc.lfo.frequency, 0.55 + 1.3 * c, 0.5); // siren sweeps faster as things get worse
    if (on && c > 0.12 && Math.random() < 6 * c * c * k) crackle(c);     // electrical sparks
    if (on && c > 0.3 && Math.random() < 0.5 * c * k) groan(c);           // metal straining
    if (on && c > 0.55 && Math.random() < 0.6 * (c - 0.4) * k) crash(c);  // racks and roof coming down
    ramp(dc.hiss.gain, on ? 0.16 * clamp01(course.steam) : 0, 0.08);
    const sw = on ? clamp01(course.swarm) : 0;
    chatterT -= 1 / 30;
    if (sw > 0.05 && chatterT <= 0) { // squeaky sub-agent chatter blips, denser near a swarm
      chatterT = (0.04 + Math.random() * 0.12) / sw;
      const t = T(), f = 1100 + Math.random() * 1500;
      tone(t, f, 0.06, { type: 'square', vol: 0.035 * sw, slideTo: f * (Math.random() < 0.5 ? 1.5 : 0.7), cutoff: 4000 });
      if (Math.random() < 0.4) tone(t + 0.07, f * 1.2, 0.05, { type: 'square', vol: 0.03 * sw, slideTo: f * 0.9, cutoff: 4000 });
    }
  }
  on('place-change', (e) => {
    if (!e.kart?.isPlayer || !e.prev) return;
    tone(T(), e.place < e.prev ? 1320 : 520, 0.08, { type: 'triangle', vol: 0.07, slideTo: e.place < e.prev ? 1760 : 380 });
  });

  // Start menu music from the first user gesture too (main calls resume() on Start).
  const gesture = () => { api.resume(); if (ctx) { removeEventListener('pointerdown', gesture); removeEventListener('keydown', gesture); } };
  if (typeof addEventListener === 'function') { addEventListener('pointerdown', gesture); addEventListener('keydown', gesture); }

  const api = {
    resume() {
      try {
        if (!ctx && !build()) return;
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      } catch { /* audio unavailable: stay silent */ }
    },
    setPaused(b) { paused = !!b; },
    update(dt, { player, karts, state } = {}) {
      if (!ready()) return;
      lastPlayer = player || null;
      const isPaused = paused || state === 'paused';

      if (state !== prevState) {
        if (state === 'countdown') { tempoMul = 1; finishAt = 0; }
        if (state === 'finished' && !finishAt) finishAt = ctx.currentTime;
        if (state !== 'paused') paused = false;
        prevState = state;
      }
      // music selection
      if (state === 'menu') setSong('menu');
      else if (state === 'countdown') setSong(null);
      else if (state === 'racing') setSong('race');
      else if (state === 'finished') setSong(finishAt && ctx.currentTime - finishAt > 3 ? 'menu' : null);
      if (ducked !== isPaused) { ducked = isPaused; ramp(musicBus.gain, isPaused ? 0.08 : 0.32, 0.15); }
      scheduleMusic();

      // engine + screech, refreshed at ~30 Hz to keep automation light
      engTimer -= dt || 0;
      if (engTimer > 0) return;
      engTimer = 1 / 30;
      const live = player && !isPaused && state !== 'menu';
      updateCourse(live);
      updateContext(live);
      if (!live) {
        ramp(engine.gain.gain, 0, 0.08); ramp(screech.g.gain, 0, 0.05);
        for (const r of rivals) ramp(r.g.gain, 0, 0.1);
        lastDriftLevel = 0;
        return;
      }
      const ratio = clamp01(Math.abs(player.speed || 0) / Math.max(1, player.maxSpeed || 38));
      const now = ctx.currentTime;
      let pitch = 48 + ratio * 125 + Math.sin(now * 7) * 1.5;
      let cut = 320 + ratio * 2300;
      if (player.spinTime > 0) pitch *= 0.6 + 0.08 * Math.sin(now * 25);
      if (player.boostTime > 0) { pitch *= 1.22; cut *= 1.6; }
      if (player.airborne) pitch *= 1.08;
      engPitch += (pitch - engPitch) * (engPitch ? 0.35 : 1);
      engCut += (cut - engCut) * (engCut ? 0.35 : 1);
      ramp(engine.o1.frequency, engPitch); ramp(engine.o2.frequency, engPitch); ramp(engine.sub.frequency, engPitch / 2);
      ramp(engine.lp.frequency, engCut); ramp(engine.bp.frequency, 500 + ratio * 1500);
      const thr = Math.max(0, player.input?.throttle || 0);
      ramp(engine.gain.gain, 0.1 + ratio * 0.12 + thr * 0.06 + (player.boostTime > 0 ? 0.06 : 0), 0.08);

      const drifting = player.isDrifting && !player.airborne;
      ramp(screech.g.gain, drifting ? 0.11 + 0.03 * (player.driftLevel || 0) : 0, 0.04);
      if (drifting) ramp(screech.f.frequency, 2100 + 350 * (player.driftLevel || 0) + Math.sin(now * 13) * 150, 0.05);
      const dl = player.isDrifting ? player.driftLevel | 0 : 0;
      if (dl > lastDriftLevel && dl > 0) chime([[0, 81, 86, 93][dl]], 0, 0.12, 'triangle');
      lastDriftLevel = dl;

      // roulette ticking
      if (player.itemRolling) {
        rollTick -= 1 / 30;
        if (rollTick <= 0) { rollTick = 0.07; tone(T(), 1100 + Math.random() * 400, 0.025, { type: 'square', vol: 0.045 }); }
      } else rollTick = 0;

      // rival engines: 2 nearest, every 0.1 s
      rivalTimer -= 1 / 30;
      if (rivalTimer <= 0 && karts) {
        rivalTimer = 0.1;
        const p = player.position, h = player.heading || 0;
        const near2 = karts.filter((k) => k !== player && k.position)
          .map((k) => ({ k, d: Math.hypot(k.position.x - p.x, k.position.z - p.z) }))
          .sort((a, b) => a.d - b.d).slice(0, 2);
        rivals.forEach((r, i) => {
          const n = near2[i];
          if (!n || n.d > 60) { ramp(r.g.gain, 0, 0.1); return; }
          const rr = clamp01(Math.abs(n.k.speed || 0) / Math.max(1, n.k.maxSpeed || 38));
          ramp(r.o.frequency, 55 + rr * 110, 0.08);
          ramp(r.f.frequency, 400 + rr * 1400, 0.08);
          ramp(r.g.gain, 0.06 * (1 - n.d / 60) ** 2, 0.1);
          if (r.pan) {
            const dx = n.k.position.x - p.x, dz = n.k.position.z - p.z;
            ramp(r.pan.pan, Math.max(-1, Math.min(1, (dx * -Math.cos(h) + dz * Math.sin(h)) / Math.max(4, n.d))), 0.1);
          }
        });
      }
    },
  };
  return api;
}
