// Soft synthesised sound effects (Web Audio, no files): quiet clicks, bloops, thuds, whirrs and whooshes.
// Everything runs through one bus: a gentle low-pass (nothing sharp), a touch of room reverb, and a soft limiter.

type Ctx = AudioContext;
let ctx: Ctx | null = null, bus: GainNode, dry: GainNode, wet: GainNode, noiseBuf: AudioBuffer, brownBuf: AudioBuffer;
let volume = 0.7, muted = false, reverbOn = true;

function init(): Ctx {
  if (ctx) return ctx;
  ctx = new AudioContext();
  const c = ctx;
  bus = c.createGain();
  const tone = c.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 7000; tone.Q.value = 0.5;
  const lim = c.createDynamicsCompressor(); lim.threshold.value = -18; lim.knee.value = 12; lim.ratio.value = 4; lim.attack.value = 0.003; lim.release.value = 0.2;
  const out = c.createGain(); out.gain.value = muted ? 0 : volume;
  dry = c.createGain(); wet = c.createGain(); wet.gain.value = reverbOn ? 0.22 : 0;
  const verb = c.createConvolver(); verb.buffer = impulse(c, 1.1);
  bus.connect(tone); tone.connect(dry); tone.connect(verb); verb.connect(wet);
  dry.connect(lim); wet.connect(lim); lim.connect(out); out.connect(c.destination);
  (bus as GainNode & { out?: GainNode }).out = out;
  // white and brown noise, 2 s each
  noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
  brownBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
  const w = noiseBuf.getChannelData(0), b = brownBuf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < w.length; i++) { w[i] = Math.random() * 2 - 1; last = (last + 0.02 * w[i]) / 1.02; b[i] = last * 3.5; }
  return c;
}
function impulse(c: Ctx, secs: number): AudioBuffer {
  const n = Math.floor(c.sampleRate * secs), buf = c.createBuffer(2, n, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3); }
  return buf;
}

/** browsers only allow sound after a tap or key press: call this from the first one */
export function unlock(): void { const c = init(); if (c.state === 'suspended') c.resume(); }
export function setVolume(v: number): void { volume = v; if (ctx) (bus as GainNode & { out: GainNode }).out.gain.value = muted ? 0 : v; }
export function setMuted(m: boolean): void { muted = m; setVolume(volume); }
export function setReverb(on: boolean): void { reverbOn = on; if (ctx) wet.gain.value = on ? 0.22 : 0; }

/* ---------- building blocks ---------- */
const now = (): number => init().currentTime;
/** an attack/decay envelope on a fresh gain node feeding dest */
function env(t: number, peak: number, a: number, d: number, dest: AudioNode = bus, hold = 0): GainNode {
  const g = ctx!.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  if (hold) g.gain.setValueAtTime(peak, t + a + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + hold + d);
  g.connect(dest);
  return g;
}
/** a sine (or other) tone gliding f0 -> f1 */
function tone(t: number, f0: number, f1: number, dur: number, peak: number, { type = 'sine' as OscillatorType, a = 0.008, dest = bus as AudioNode, glide = dur } = {}): void {
  const o = ctx!.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + glide);
  o.connect(env(t, peak, a, Math.max(0.01, dur - a), dest));
  o.start(t); o.stop(t + dur + 0.05);
}
/** filtered noise: the filter's frequency sweeps f0 -> f1 */
function noise(t: number, dur: number, peak: number, { type = 'bandpass' as BiquadFilterType, f0 = 1000, f1 = undefined as number | undefined, q = 1, a = 0.005, hold = 0, brown = false, dest = bus as AudioNode } = {}): void {
  const s = ctx!.createBufferSource(); s.buffer = brown ? brownBuf : noiseBuf;
  const f = ctx!.createBiquadFilter(); f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(f0, t);
  if (f1 !== undefined && f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  s.connect(f); f.connect(env(t, peak, a, Math.max(0.01, dur - a - hold), dest, hold));
  s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
}
/** a soft motor: a muffled buzz with a slow wobble, gliding f0 -> f1, fading in and out over dur */
function whirr(t: number, dur: number, f0: number, f1: number, peak: number, { mid = 0 } = {}): void {
  const c = ctx!, o = c.createOscillator(), o2 = c.createOscillator(), lp = c.createBiquadFilter();
  o.type = 'sawtooth'; o2.type = 'triangle';
  lp.type = 'lowpass'; lp.Q.value = 0.7; lp.frequency.setValueAtTime(f0 * 3, t); lp.frequency.linearRampToValueAtTime(f1 * 3, t + dur);
  for (const [osc, k] of [[o, 1], [o2, 2.01]] as const) {
    osc.frequency.setValueAtTime(f0 * k, t);
    if (mid) { osc.frequency.linearRampToValueAtTime(mid * k, t + dur / 2); osc.frequency.linearRampToValueAtTime(f1 * k, t + dur); }
    else osc.frequency.linearRampToValueAtTime(f1 * k, t + dur);
  }
  const wob = c.createOscillator(), wg = c.createGain(); wob.frequency.value = 23; wg.gain.value = f0 * 0.015; wob.connect(wg); wg.connect(o.frequency);
  const g = c.createGain(), a = Math.min(0.05, dur * 0.3);
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.setValueAtTime(peak, t + dur - a); g.gain.linearRampToValueAtTime(0.0001, t + dur);
  const g2 = c.createGain(); g2.gain.value = 0.35;
  o.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(g); g.connect(bus);
  for (const osc of [o, o2, wob]) { osc.start(t); osc.stop(t + dur + 0.05); }
  // a whisper of air from the fan
  noise(t, dur, peak * 0.35, { f0: f0 * 12, f1: f1 * 12, q: 2, a, hold: Math.max(0, dur - 2 * a) });
}
/** a tiny soft click */
function click(t: number, peak = 0.12, f = 2600): void {
  noise(t, 0.018, peak, { f0: f, q: 2.5, a: 0.001 });
  tone(t, f * 0.7, f * 0.5, 0.012, peak * 0.4, { a: 0.001 });
}
/** a muffled thud */
function thud(t: number, peak = 0.5, f = 110): void {
  tone(t, f, f * 0.42, 0.2, peak, { a: 0.004, glide: 0.12 });
  noise(t, 0.07, peak * 0.5, { type: 'lowpass', f0: 420, f1: 160, q: 0.7, a: 0.002, brown: true });
}
/** a round bloop gliding f0 -> f1 */
function bloop(t: number, f0: number, f1: number, dur = 0.16, peak = 0.22): void {
  tone(t, f0, f1, dur, peak, { a: 0.012, glide: dur * 0.6 });
  tone(t, f0 * 2, f1 * 2, dur * 0.6, peak * 0.12, { a: 0.012 });
}
/** a soft glassy note that rings out */
function chime(t: number, f: number, peak = 0.14, dur = 1.1): void {
  tone(t, f, f, dur, peak, { a: 0.006 });
  tone(t, f * 2.002, f * 2.002, dur * 0.5, peak * 0.25, { a: 0.004 });
  tone(t, f * 3.01, f * 3.01, dur * 0.25, peak * 0.08, { a: 0.003 });
}

// a major pentatonic run for the pads, so any order of notes sounds fine together
const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
const note = (i: number, base = 523.25): number => base * Math.pow(2, PENTA[Math.min(i, PENTA.length - 1)] / 12);

/* ---------- game sounds ---------- */
// durations follow the animation timings in view.ts (drive 190 ms, turn 230, lift 170, reach 170, grab 150, drop 170)
export const SFX = {
  /** one step forward or back (each step of a held drive plays it again; the whirrs join up) */
  drive(back = false, ms = 190): void { const t = now(), d = ms / 1000; whirr(t, d, back ? 92 : 100, back ? 88 : 108, 0.11); noise(t, d, 0.05, { type: 'lowpass', f0: 260, brown: true, a: 0.03, hold: d * 0.4 }); },
  /** driving up or down a ramp: the motor works a little harder going up */
  driveRamp(up: boolean, ms = 190): void { const t = now(), d = ms / 1000; whirr(t, d, up ? 100 : 110, up ? 135 : 85, 0.13); },
  /** a quarter turn: the side light ticks, a servo swings */
  turn(left: boolean, ms = 230): void { const t = now(), d = ms / 1000; click(t, 0.07, left ? 2300 : 2700); whirr(t + 0.01, d, 130, 130, 0.09, { mid: 175 }); },
  /** the light blades slide out under a box */
  reach(ms = 170): void { const t = now(), d = ms / 1000; noise(t, d, 0.16, { f0: 700, f1: 2600, q: 1.2, a: d * 0.5 }); tone(t, 1100, 1500, d, 0.015, { a: d * 0.5 }); },
  /** the box lifts onto the blades: a rising bloop and a little latch */
  pickup(ms = 150): void { const t = now(), d = ms / 1000; bloop(t, 260, 470, d + 0.05, 0.2); click(t + d, 0.06, 3200); },
  /** the box settles: a soft thud (heavier when it drops further) */
  putdown(fall = 0): void { const t = now() + 0.15; thud(t, 0.36 + Math.min(0.25, fall * 0.12), 115 - Math.min(30, fall * 10)); click(t + 0.005, 0.04, 1800); },
  /** the blades shrink back */
  retract(): void { const t = now(); noise(t, 0.2, 0.1, { f0: 2400, f1: 650, q: 1.2, a: 0.03 }); },
  /** forks up or down a level */
  raise(): void { const t = now(); whirr(t, 0.17, 150, 230, 0.1); },
  lower(): void { const t = now(); whirr(t, 0.17, 230, 150, 0.09); },
  /** a box lands on its pad and lights up: a chime, higher for each pad filled */
  padOn(filled = 0, flicker = false): void {
    const t = now();
    if (flicker) for (const k of [0, 0.06, 0.1, 0.19]) click(t + k, 0.035, 3800 + Math.random() * 800);
    chime(t + (flicker ? 0.22 : 0.02), note(filled));
  },
  /** a box leaves its pad: a little falling bloop */
  padOff(): void { const t = now(); bloop(t, 520, 330, 0.18, 0.07); },
  /** a refused move: the bot bumps into something - a soft bonk */
  bump(): void { const t = now(); thud(t, 0.22, 150); bloop(t + 0.01, 210, 160, 0.1, 0.06); },
  /** a refused lift: the forks judder */
  judder(): void { const t = now(); for (const k of [0, 0.09, 0.18]) tone(t + k, 170, 150, 0.06, 0.08, { type: 'triangle', a: 0.004 }); },
  /** a refused put-down: the bot shakes its head, "mm-mm" */
  shake(): void { const t = now(); bloop(t, 240, 200, 0.12, 0.1); bloop(t + 0.17, 220, 175, 0.15, 0.09); },
  /** undo: a short whoosh backwards */
  undo(): void { const t = now(); noise(t, 0.16, 0.12, { f0: 600, f1: 1800, q: 1, a: 0.13 }); bloop(t + 0.05, 420, 300, 0.12, 0.05); },
  /** the view swings round */
  view(): void { const t = now(); noise(t, 0.32, 0.13, { f0: 350, f1: 1100, q: 0.8, a: 0.14 }); },
  /** any button or menu tap */
  ui(): void { click(now(), 0.09, 2200); },
  /** holding Reset: a whirr winds up over the hold; release early and it winds down */
  resetHold(ms = 1200): () => void {
    const c = init(), t = c.currentTime, d = ms / 1000;
    const o = c.createOscillator(), lp = c.createBiquadFilter(), g = c.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(80, t); o.frequency.linearRampToValueAtTime(260, t + d);
    lp.type = 'lowpass'; lp.frequency.setValueAtTime(200, t); lp.frequency.linearRampToValueAtTime(900, t + d);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.07, t + 0.15); g.gain.linearRampToValueAtTime(0.1, t + d);
    o.connect(lp); lp.connect(g); g.connect(bus); o.start(t); o.stop(t + d + 0.3);
    return () => { const t2 = c.currentTime; o.frequency.cancelScheduledValues(t2); o.frequency.setValueAtTime(o.frequency.value, t2); o.frequency.linearRampToValueAtTime(60, t2 + 0.2); g.gain.cancelScheduledValues(t2); g.gain.setValueAtTime(g.gain.value, t2); g.gain.linearRampToValueAtTime(0.0001, t2 + 0.2); };
  },
  /** the level resets */
  reset(): void { const t = now(); noise(t, 0.45, 0.08, { f0: 2500, f1: 300, q: 0.9, a: 0.02 }); bloop(t + 0.1, 400, 200, 0.3, 0.06); },
  /** level complete: a box opens and sends up its beam (i counts the boxes) */
  burst(i = 0): void { const t = now(); noise(t, 0.5, 0.05, { f0: 500, f1: 3500, q: 1.5, a: 0.25 }); chime(t + 0.02, note(i + 3), 0.1, 1.4); },
  /** level complete: the bot's hop and spin, then a soft chord */
  win(): void {
    const t = now();
    whirr(t, 0.7, 140, 140, 0.08, { mid: 260 });
    for (const [k, i] of [[0.75, 0], [0.75, 2], [0.75, 4], [0.9, 7]] as const) chime(t + k + i * 0.012, note(i, 261.63), 0.08, 2.2);
  },
};
