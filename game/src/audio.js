// Sound effects synthesised with Web Audio: no sample files.

let ctx = null, master = null, noiseBuf = null;
let muted = false;
try { muted = localStorage.getItem('psycho.next.muted') === '1'; } catch (e) { /* storage off */ }

export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp); comp.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
}

export function setMuted(m) {
  muted = m;
  try { localStorage.setItem('psycho.next.muted', m ? '1' : '0'); } catch (e) { /* ignore */ }
  if (master) master.gain.value = m ? 0 : 0.5;
}
export function isMuted() { return muted; }

function noise(dur, { freq = 1000, q = 0.8, type = 'lowpass', gain = 1, attack = 0.002, sweep = null, pan = 0 } = {}) {
  if (!ctx) return;
  const t = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.playbackRate.value = 0.8 + Math.random() * 0.4;
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  src.connect(f); f.connect(g);
  if (p) { p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p); p.connect(master); } else g.connect(master);
  src.start(t, Math.random() * 1.5, dur + 0.05);
}

function tone(f0, f1, dur, { type = 'sine', gain = 0.5, pan = 0 } = {}) {
  if (!ctx) return;
  const t = ctx.currentTime;
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g);
  const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  if (p) { p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p); p.connect(master); } else g.connect(master);
  o.start(t); o.stop(t + dur + 0.02);
}

// vol: 0..1 by distance, pan: -1..1
export const sfx = {
  gun(vol = 1, pan = 0) {
    noise(0.12, { freq: 2600, sweep: 500, gain: 0.7 * vol, pan });
    tone(160, 50, 0.08, { type: 'square', gain: 0.25 * vol, pan });
  },
  pistol(vol = 1, pan = 0) {
    noise(0.1, { freq: 3200, sweep: 700, gain: 0.55 * vol, pan });
    tone(220, 70, 0.06, { type: 'square', gain: 0.18 * vol, pan });
  },
  shotgun(vol = 1, pan = 0) {
    noise(0.35, { freq: 1800, sweep: 200, gain: 1.0 * vol, pan });
    tone(110, 35, 0.2, { type: 'sawtooth', gain: 0.35 * vol, pan });
  },
  boom(vol = 1, pan = 0) {
    noise(1.2, { freq: 900, sweep: 60, gain: 1.3 * vol, attack: 0.005, pan });
    tone(70, 25, 0.9, { type: 'sine', gain: 0.9 * vol, pan });
  },
  rocket(vol = 1) { noise(0.6, { freq: 400, type: 'bandpass', q: 0.7, sweep: 1600, gain: 0.35 * vol, attack: 0.02 }); },
  flame(vol = 1) { noise(0.3, { freq: 700, type: 'lowpass', q: 0.5, gain: 0.22 * vol, attack: 0.03 }); },
  throw(vol = 1) { noise(0.15, { freq: 900, type: 'bandpass', q: 2, sweep: 2400, gain: 0.25 * vol }); },
  clink(vol = 1, pan = 0) { tone(1800 + Math.random() * 600, 1400, 0.08, { type: 'triangle', gain: 0.2 * vol, pan }); },
  hit(vol = 1, pan = 0) { noise(0.08, { freq: 500, type: 'lowpass', gain: 0.5 * vol, pan }); },
  ric(vol = 1, pan = 0) { tone(2600 + Math.random() * 1200, 900, 0.12, { type: 'sine', gain: 0.08 * vol, pan }); },
  pickup() { tone(660, 990, 0.09, { type: 'square', gain: 0.12 }); setTimeout(() => tone(990, 1320, 0.1, { type: 'square', gain: 0.1 }), 70); },
  empty() { tone(900, 700, 0.04, { type: 'square', gain: 0.08 }); },
  hurt() { tone(220, 120, 0.18, { type: 'sawtooth', gain: 0.18 }); },
  scream(vol = 1, pan = 0) {
    const f = 380 + Math.random() * 300;
    tone(f, f * 0.55, 0.45, { type: 'sawtooth', gain: 0.07 * vol, pan });
  },
};
