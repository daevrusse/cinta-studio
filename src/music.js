// Música de fondo generada en el navegador (sin licencias ni servicios externos).
// Sintetiza acordes, bajo, arpegios y batería con Web Audio y la exporta en WAV.
import { audioBufferToWav } from './audio.js';

export const MOODS = {
  lofi: { label: 'Lo-fi tranquilo', bpm: 82 },
  alegre: { label: 'Alegre', bpm: 116 },
  corporativo: { label: 'Corporativo', bpm: 104 },
  calma: { label: 'Calma / inspirador', bpm: 70 },
  energia: { label: 'Energía', bpm: 126 },
};

const PROGS = {
  lofi: [[57, 60, 64, 67], [50, 53, 57, 60], [55, 59, 62, 65], [48, 52, 55, 59]],
  alegre: [[60, 64, 67], [55, 59, 62], [57, 60, 64], [53, 57, 60]],
  corporativo: [[53, 57, 60, 64], [60, 64, 67], [55, 59, 62], [57, 60, 64]],
  calma: [[48, 55, 60, 64], [53, 57, 60, 65], [45, 52, 57, 60], [50, 55, 59, 62]],
  energia: [[57, 60, 64], [53, 57, 60], [60, 64, 67], [55, 59, 62]],
};

const hz = (m) => 440 * 2 ** ((m - 69) / 12);

export async function generateMusic({ mood = 'lofi', duration = 30, seed = 1 } = {}) {
  const cfg = MOODS[mood] || MOODS.lofi;
  const prog = PROGS[mood] || PROGS.lofi;
  const sr = 44100;
  const len = Math.max(4, duration + 0.5);
  const ctx = new OfflineAudioContext(2, Math.ceil(sr * len), sr);
  const beat = 60 / cfg.bpm;
  const bar = beat * 4;
  let rnd = seed * 9301 + 49297;
  const rand = () => { rnd = (rnd * 9301 + 49297) % 233280; return rnd / 233280; };

  // bus maestro: filtro, compresor y fundidos
  const master = ctx.createGain();
  master.gain.setValueAtTime(0, 0);
  master.gain.linearRampToValueAtTime(0.9, 1.2);
  master.gain.setValueAtTime(0.9, Math.max(1.3, len - 2.5));
  master.gain.linearRampToValueAtTime(0, len - 0.3);
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = mood === 'lofi' ? 3200 : mood === 'calma' ? 5000 : 12000;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.ratio.value = 3;
  master.connect(tone).connect(comp).connect(ctx.destination);

  const noiseBuf = ctx.createBuffer(1, sr, sr);
  { const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const pan = (p) => { const s = ctx.createStereoPanner(); s.pan.value = p; s.connect(master); return s; };
  const busL = pan(-0.25), busR = pan(0.25), busC = pan(0);

  const pad = (notes, t, d, vol) => {
    for (const [i, n] of notes.entries()) {
      for (const det of [-6, 6]) {
        const o = ctx.createOscillator(); o.type = mood === 'lofi' ? 'triangle' : 'sawtooth';
        o.frequency.value = hz(n); o.detune.value = det;
        const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = mood === 'lofi' ? 900 : 1400;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + Math.min(0.4, d * 0.3));
        g.gain.setValueAtTime(vol, t + d * 0.8); g.gain.linearRampToValueAtTime(0, t + d);
        o.connect(f).connect(g).connect(i % 2 ? busL : busR);
        o.start(t); o.stop(t + d + 0.05);
      }
    }
  };
  const pluck = (n, t, vol, decay = 0.45) => {
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = hz(n);
    const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + decay);
    o.connect(g).connect(n % 2 ? busL : busR); o.start(t); o.stop(t + decay + 0.05);
  };
  const bass = (n, t, d, vol) => {
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = hz(n - 24);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + d);
    o.connect(g).connect(busC); o.start(t); o.stop(t + d + 0.05);
  };
  const kick = (t, vol = 0.9) => {
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.18);
    const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
    o.connect(g).connect(busC); o.start(t); o.stop(t + 0.4);
  };
  const noise = (t, type, freq, dur, vol, bus = busC) => {
    const s = ctx.createBufferSource(); s.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(bus); s.start(t, rand() * 0.5); s.stop(t + dur + 0.02);
  };

  const bars = Math.ceil(len / bar);
  for (let b = 0; b < bars; b++) {
    const t0 = b * bar;
    const ch = prog[b % prog.length];
    const intro = b === 0;
    if (mood === 'calma') {
      pad(ch, t0, bar, 0.035);
      bass(ch[0], t0, bar, 0.18);
      for (let k = 0; k < 4; k += 2) pluck(ch[(k + b) % ch.length] + 12, t0 + k * beat, 0.05, 1.4);
      continue;
    }
    pad(ch, t0, bar, mood === 'lofi' ? 0.03 : 0.018);
    // bajo
    if (mood === 'energia' || mood === 'alegre') for (let k = 0; k < 4; k++) bass(ch[0], t0 + k * beat, beat * 0.9, 0.22);
    else { bass(ch[0], t0, beat * 1.8, 0.24); bass(ch[0], t0 + beat * 2, beat * 1.6, 0.2); }
    // arpegio / rasgueo
    const steps = mood === 'corporativo' ? 16 : 8;
    const step = bar / steps;
    for (let k = 0; k < steps; k++) {
      if (mood === 'lofi' && rand() < 0.45) continue;
      const n = ch[k % ch.length] + (mood === 'lofi' ? 12 : 12);
      const swing = mood === 'lofi' && k % 2 ? step * 0.18 : 0;
      pluck(n, t0 + k * step + swing, mood === 'corporativo' ? 0.045 : 0.06, mood === 'lofi' ? 0.6 : 0.3);
    }
    if (intro && mood !== 'energia') continue; // compás inicial sin batería
    // batería
    const sw = mood === 'lofi' ? beat * 0.09 : 0;
    if (mood === 'energia' || mood === 'alegre') for (let k = 0; k < 4; k++) kick(t0 + k * beat, 0.8);
    else { kick(t0, 0.85); kick(t0 + beat * 2.5, 0.6); }
    for (const k of [1, 3]) noise(t0 + k * beat, 'bandpass', mood === 'lofi' ? 1500 : 2200, mood === 'lofi' ? 0.16 : 0.12, mood === 'lofi' ? 0.22 : 0.3);
    for (let k = 0; k < 8; k++) {
      if (mood !== 'energia' && k % 2 === 0 && mood !== 'lofi') continue;
      noise(t0 + k * beat / 2 + (k % 2 ? sw : 0), 'highpass', 7500, 0.04, mood === 'lofi' ? 0.06 : 0.08, k % 2 ? busL : busR);
    }
  }
  const out = await ctx.startRendering();
  return audioBufferToWav(out);
}
