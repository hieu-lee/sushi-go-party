/**
 * Table sound effects and outdoor rain, synthesized with Web Audio.
 *
 * ```ts
 * sfx.play('select');            // fire and forget; silent until the first user gesture, or while muted
 * sfx.play('tally', { pitch: 3 }); // `pitch` is semitones, `delay` seconds, `gain` a multiplier
 * ```
 *
 * Each table cue is a short recipe of tones, bells and filtered noise (wood, ceramic, paper, steam). `renderSound`
 * draws a recipe into any AudioContext, so a test or an OfflineAudioContext can inspect the result.
 */

export type SfxName =
  | 'click' | 'hover' | 'select' | 'deselect' | 'confirm' | 'prompt' | 'open' | 'close' | 'paper'
  | 'trayOpen' | 'trayClose' | 'clack' | 'settle' | 'jiggle' | 'steam' | 'grasp' | 'carry' | 'dissolve' | 'belt'
  | 'reveal' | 'ding' | 'ready'
  | 'chopsticks' | 'spoon' | 'menu' | 'takeout' | 'specialOrder' | 'miso' | 'uramaki'
  | 'penalty' | 'tally' | 'dessertTally' | 'swoosh' | 'scoreOpen'
  | 'gong' | 'fanfare' | 'join' | 'leave' | 'copied' | 'error' | 'shutter'
  | 'micOn' | 'micOff' | 'voiceOn' | 'voiceOff' | 'offline' | 'online'
  | 'emoteSmug' | 'emoteRage' | 'emoteCry' | 'emoteLaugh' | 'emoteShock';

interface PlayOptions {
  /** Seconds before the sound starts. */
  delay?: number;
  /** Volume multiplier. */
  gain?: number;
  /** Semitones above the recipe's own pitch. */
  pitch?: number;
}

/** The slice of the Web Audio API the recipes use (AudioContext and OfflineAudioContext both satisfy it). */
export type AudioLike = Pick<
  BaseAudioContext,
  'currentTime' | 'sampleRate' | 'createOscillator' | 'createGain' | 'createBiquadFilter' | 'createBufferSource' | 'createBuffer'
>;

const MASTER_GAIN = 1.3;
/** Soft cap on scheduled sources, including ones queued for a later reveal beat. Checked per sound, so a burst can overshoot by one recipe (under 40 sources). */
const MAX_VOICES = 96;
const FLOOR = 0.0001;
const hz = (base: number, semitones: number): number => base * 2 ** (semitones / 12);
/** Major pentatonic steps, so a run of tally ticks climbs like a tune instead of a siren. */
const PENTATONIC = [0, 2, 4, 7, 9];
const scaleStep = (index: number): number => PENTATONIC[index % 5]! + 12 * Math.floor(index / 5);

interface ToneSpec {
  f: number;
  to?: number;
  type?: OscillatorType;
  at?: number;
  dur: number;
  gain: number;
  attack?: number;
  /** Vibrato: `rate` Hz, `depth` Hz. */
  vibrato?: { rate: number; depth: number };
}

interface NoiseSpec {
  at?: number;
  dur: number;
  gain: number;
  filter: BiquadFilterType;
  f: number;
  to?: number;
  q?: number;
  attack?: number;
}

/** Schedules the nodes of one sound; `onVoice` is told about each source so the engine can cap concurrency. */
class Voice {
  constructor(
    private readonly ctx: AudioLike,
    private readonly out: AudioNode,
    private readonly noiseBuffer: AudioBuffer,
    private readonly t0: number,
    private readonly volume: number,
    private readonly onSource: (source: AudioScheduledSourceNode) => void,
  ) {}

  private envelope(gain: number, at: number, attack: number, dur: number): GainNode {
    const node = this.ctx.createGain();
    const peak = Math.max(FLOOR * 2, gain * this.volume);
    node.gain.setValueAtTime(FLOOR, at);
    node.gain.linearRampToValueAtTime(peak, at + attack);
    node.gain.exponentialRampToValueAtTime(FLOOR, at + dur);
    node.connect(this.out);
    return node;
  }

  tone(spec: ToneSpec): void {
    const at = this.t0 + (spec.at ?? 0);
    const osc = this.ctx.createOscillator();
    osc.type = spec.type ?? 'sine';
    osc.frequency.setValueAtTime(spec.f, at);
    if (spec.to !== undefined) osc.frequency.exponentialRampToValueAtTime(spec.to, at + spec.dur);
    if (spec.vibrato) {
      const lfo = this.ctx.createOscillator();
      const depth = this.ctx.createGain();
      lfo.frequency.value = spec.vibrato.rate;
      depth.gain.value = spec.vibrato.depth;
      lfo.connect(depth);
      depth.connect(osc.frequency);
      lfo.start(at);
      lfo.stop(at + spec.dur + 0.03);
      this.onSource(lfo);
    }
    osc.connect(this.envelope(spec.gain, at, spec.attack ?? 0.004, spec.dur));
    osc.start(at);
    osc.stop(at + spec.dur + 0.03);
    this.onSource(osc);
  }

  noise(spec: NoiseSpec): void {
    const at = this.t0 + (spec.at ?? 0);
    const source = this.ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = spec.filter;
    filter.Q.value = spec.q ?? 1;
    filter.frequency.setValueAtTime(spec.f, at);
    if (spec.to !== undefined) filter.frequency.exponentialRampToValueAtTime(spec.to, at + spec.dur);
    source.connect(filter);
    filter.connect(this.envelope(spec.gain, at, spec.attack ?? 0.004, spec.dur));
    source.start(at, (at * 7.31) % 0.6);
    source.stop(at + spec.dur + 0.03);
    this.onSource(source);
  }

  /** A struck bell or glass: a fundamental with inharmonic partials that die away faster than it does. */
  bell(f: number, gain: number, dur: number, at = 0): void {
    const partials: readonly (readonly [number, number, number])[] = [
      [1, 1, 1],
      [2.76, 0.42, 0.55],
      [5.4, 0.2, 0.32],
      [8.93, 0.08, 0.2],
    ];
    for (const [ratio, level, life] of partials)
      if (f * ratio < 14000) this.tone({ f: f * ratio, at, dur: dur * life, gain: gain * level, attack: 0.002 });
  }

  /** A hard wooden knock: a short filtered click on top of a falling body tone. */
  knock(f: number, gain: number, at = 0): void {
    this.noise({ at, dur: 0.03, gain: gain * 0.9, filter: 'bandpass', f: f * 3, q: 5, attack: 0.001 });
    this.tone({ f, to: f * 0.55, at, dur: 0.075, gain, attack: 0.001 });
  }

  /** A soft felt thud, for heavy things set down. */
  thud(f: number, gain: number, at = 0): void {
    this.tone({ f, to: f * 0.5, at, dur: 0.14, gain, attack: 0.003 });
    this.noise({ at, dur: 0.07, gain: gain * 0.45, filter: 'lowpass', f: f * 4, attack: 0.002 });
  }

  /** Paper or cloth: a band of noise that brightens and fades with a flutter. */
  rustle(at: number, dur: number, gain: number, f = 4200): void {
    this.noise({ at, dur, gain, filter: 'bandpass', f, to: f * 0.6, q: 0.9, attack: dur * 0.2 });
    this.noise({ at: at + dur * 0.35, dur: dur * 0.6, gain: gain * 0.7, filter: 'highpass', f: f * 0.8, attack: dur * 0.1 });
  }
}

type Recipe = (v: Voice, pitch: number) => void;

const RECIPES: Readonly<Record<SfxName, Recipe>> = {
  click: (v, p) => {
    v.tone({ f: hz(1500, p), to: hz(1000, p), dur: 0.045, gain: 0.2, type: 'triangle', attack: 0.001 });
    v.noise({ dur: 0.02, gain: 0.12, filter: 'highpass', f: 3000, attack: 0.001 });
  },
  hover: (v, p) => v.tone({ f: hz(2300, p), to: hz(2100, p), dur: 0.03, gain: 0.05, type: 'triangle', attack: 0.002 }),
  select: (v, p) => {
    v.knock(hz(560, p), 0.3);
    v.bell(hz(1320, p), 0.07, 0.35, 0.02);
  },
  deselect: (v, p) => v.knock(hz(380, p), 0.22),
  confirm: (v, p) => {
    v.knock(hz(520, p), 0.28);
    v.bell(hz(1175, p), 0.16, 0.5, 0.06);
    v.bell(hz(1568, p), 0.15, 0.7, 0.16);
  },
  prompt: (v, p) => {
    v.bell(hz(880, p), 0.17, 0.6);
    v.bell(hz(1319, p), 0.15, 0.8, 0.13);
  },
  open: (v, p) => {
    v.rustle(0, 0.16, 0.07, 3500);
    v.tone({ f: hz(420, p), to: hz(640, p), dur: 0.14, gain: 0.1, attack: 0.02 });
  },
  close: (v, p) => {
    v.rustle(0, 0.13, 0.05, 2800);
    v.tone({ f: hz(560, p), to: hz(330, p), dur: 0.12, gain: 0.09, attack: 0.01 });
  },
  paper: (v, p) => {
    v.rustle(0, 0.26, 0.11, hz(3800, p));
    v.rustle(0.09, 0.2, 0.07, hz(5200, p));
    v.tone({ f: hz(300, p), to: hz(220, p), dur: 0.1, gain: 0.05, attack: 0.02, at: 0.18 });
  },
  trayOpen: (v) => {
    v.noise({ dur: 0.38, gain: 0.13, filter: 'bandpass', f: 500, to: 2600, q: 1.4, attack: 0.12 });
    v.thud(110, 0.18);
    v.bell(1568, 0.1, 0.9, 0.24);
    v.bell(2349, 0.06, 0.9, 0.3);
  },
  trayClose: (v) => {
    v.noise({ dur: 0.3, gain: 0.11, filter: 'bandpass', f: 2200, to: 380, q: 1.4, attack: 0.04 });
    v.thud(130, 0.24, 0.26);
    v.tone({ f: 2000, to: 1500, dur: 0.06, gain: 0.05, at: 0.27, type: 'triangle' });
  },
  clack: (v, p) => {
    v.knock(hz(900, p), 0.3);
    v.knock(hz(1250, p), 0.2, 0.055);
  },
  settle: (v, p) => {
    v.thud(hz(240, p), 0.28);
    v.tone({ f: hz(1800, p), to: hz(1500, p), dur: 0.035, gain: 0.06, type: 'triangle', at: 0.01 });
  },
  jiggle: (v, p) => {
    v.thud(hz(200, p), 0.2);
    v.tone({ f: hz(330, p), to: hz(290, p), dur: 0.26, gain: 0.13, at: 0.03, vibrato: { rate: 26, depth: 38 } });
  },
  steam: (v, p) => {
    v.thud(hz(260, p), 0.16);
    v.noise({ dur: 0.6, gain: 0.07, filter: 'highpass', f: 4500, to: 7000, attack: 0.12, at: 0.04 });
    for (let i = 0; i < 3; i += 1)
      v.tone({ f: hz(560 + i * 130, p), to: hz(980 + i * 160, p), dur: 0.07, gain: 0.07, at: 0.1 + i * 0.1, attack: 0.005 });
  },
  grasp: (v, p) => {
    v.knock(hz(1000, p), 0.16);
    v.noise({ at: 0.03, dur: 0.05, gain: 0.05, filter: 'highpass', f: 5000 });
  },
  carry: (v) => {
    v.noise({ dur: 0.55, gain: 0.08, filter: 'bandpass', f: 500, to: 1500, q: 0.9, attack: 0.18 });
    v.noise({ at: 0.3, dur: 0.4, gain: 0.05, filter: 'bandpass', f: 1500, to: 600, q: 0.9, attack: 0.05 });
  },
  dissolve: (v) => {
    v.tone({ f: 900, to: 240, dur: 0.45, gain: 0.1, type: 'triangle', attack: 0.02 });
    v.noise({ dur: 0.4, gain: 0.05, filter: 'highpass', f: 6000, to: 2500, attack: 0.05 });
  },
  belt: (v) => {
    v.noise({ dur: 1.35, gain: 0.16, filter: 'lowpass', f: 170, to: 120, attack: 0.35 });
    v.noise({ dur: 1.2, gain: 0.04, filter: 'bandpass', f: 900, to: 1500, q: 1.2, attack: 0.4 });
    for (let i = 0; i < 6; i += 1) v.tone({ f: 1900 + (i % 3) * 330, to: 1700 + (i % 3) * 300, dur: 0.05, gain: 0.04, at: 0.18 + i * 0.19, type: 'triangle' });
  },
  reveal: (v, p) => {
    v.noise({ dur: 0.1, gain: 0.1, filter: 'highpass', f: 2500, to: 6500, attack: 0.02 });
    v.knock(hz(700, p), 0.2, 0.05);
  },
  ding: (v, p) => v.bell(hz(988, p), 0.18, 1.1),
  ready: (v, p) => {
    v.tone({ f: hz(1100, p), to: hz(1500, p), dur: 0.07, gain: 0.07, type: 'triangle' });
  },
  chopsticks: (v) => {
    v.knock(900, 0.28);
    v.knock(1100, 0.26, 0.09);
    v.bell(1760, 0.1, 0.5, 0.14);
  },
  spoon: (v) => {
    v.bell(2093, 0.14, 0.7);
    v.bell(1760, 0.12, 0.8, 0.11);
    v.bell(2349, 0.08, 0.7, 0.2);
  },
  menu: (v) => {
    v.rustle(0, 0.22, 0.12, 3600);
    v.rustle(0.14, 0.2, 0.09, 4800);
    v.bell(1175, 0.1, 0.7, 0.3);
  },
  takeout: (v) => {
    v.noise({ dur: 0.05, gain: 0.2, filter: 'bandpass', f: 2400, q: 3, attack: 0.001 });
    v.thud(180, 0.24, 0.02);
    v.rustle(0.1, 0.22, 0.07, 3000);
    v.knock(760, 0.18, 0.34);
  },
  specialOrder: (v) => {
    [0, 4, 7, 12, 16].forEach((semi, i) => v.bell(hz(1046, semi), 0.1, 0.55, i * 0.065));
    v.noise({ dur: 0.4, gain: 0.04, filter: 'highpass', f: 7000, attack: 0.15 });
  },
  miso: (v) => {
    v.tone({ f: 520, to: 140, dur: 0.38, gain: 0.17, attack: 0.01 });
    v.tone({ f: 380, to: 110, dur: 0.3, gain: 0.1, at: 0.08, type: 'triangle' });
    v.noise({ dur: 0.35, gain: 0.05, filter: 'highpass', f: 5000, attack: 0.08, at: 0.05 });
  },
  uramaki: (v) => {
    v.knock(620, 0.22);
    v.bell(1319, 0.13, 0.6, 0.07);
    v.bell(1760, 0.14, 0.8, 0.15);
  },
  penalty: (v) => {
    v.tone({ f: 190, to: 110, dur: 0.34, gain: 0.13, type: 'sawtooth', attack: 0.01 });
    v.tone({ f: 285, to: 160, dur: 0.3, gain: 0.07, type: 'square', attack: 0.01 });
  },
  tally: (v, p) => {
    const f = hz(659, scaleStep(Math.max(0, Math.round(p))));
    v.knock(f * 0.5, 0.12);
    v.bell(f, 0.16, 0.5, 0.01);
  },
  dessertTally: (v, p) => {
    const f = hz(784, scaleStep(Math.max(0, Math.round(p))));
    v.bell(f, 0.14, 0.7);
    v.bell(f * 1.5, 0.08, 0.7, 0.05);
    v.noise({ dur: 0.18, gain: 0.03, filter: 'highpass', f: 8000, attack: 0.05 });
  },
  swoosh: (v) => {
    v.noise({ dur: 0.5, gain: 0.12, filter: 'bandpass', f: 400, to: 3800, q: 1.2, attack: 0.15 });
    v.bell(1175, 0.06, 0.5, 0.35);
  },
  scoreOpen: (v) => {
    v.rustle(0, 0.2, 0.08, 3600);
    v.bell(784, 0.12, 0.9, 0.08);
    v.bell(1175, 0.1, 0.9, 0.2);
  },
  gong: (v) => {
    for (const [ratio, level, life] of [[1, 1, 1], [1.5, 0.5, 0.8], [2.01, 0.45, 0.6], [2.74, 0.3, 0.45], [4.1, 0.14, 0.3]] as const)
      v.tone({ f: 164.8 * ratio, to: 164.8 * ratio * 0.985, dur: 2.2 * life, gain: 0.2 * level, attack: 0.012 });
    v.noise({ dur: 0.5, gain: 0.07, filter: 'bandpass', f: 900, to: 300, q: 0.8, attack: 0.01 });
    v.bell(1319, 0.06, 1.2, 0.5);
  },
  fanfare: (v) => {
    const line: readonly (readonly [number, number])[] = [[0, 0], [4, 0.13], [7, 0.26], [12, 0.39], [7, 0.58], [12, 0.71], [16, 0.84]];
    for (const [semi, at] of line) {
      v.tone({ f: hz(523, semi), dur: 0.4, gain: 0.1, type: 'triangle', at, attack: 0.01 });
      v.bell(hz(1046, semi), 0.09, 0.8, at);
    }
    for (const semi of [0, 4, 7, 12]) v.tone({ f: hz(523, semi), dur: 1.3, gain: 0.07, type: 'triangle', at: 1.05, attack: 0.02 });
    v.noise({ dur: 0.9, gain: 0.05, filter: 'highpass', f: 6500, attack: 0.3, at: 1.05 });
  },
  join: (v) => {
    v.bell(880, 0.12, 0.5);
    v.bell(1319, 0.12, 0.7, 0.09);
  },
  leave: (v) => {
    v.bell(1319, 0.1, 0.4);
    v.bell(880, 0.1, 0.6, 0.09);
  },
  copied: (v) => {
    v.knock(800, 0.16);
    v.bell(1760, 0.1, 0.5, 0.05);
  },
  // A camera shutter: two quick mechanical clicks, the curtains opening and closing.
  shutter: (v) => {
    v.knock(1500, 0.14);
    v.noise({ dur: 0.05, gain: 0.07, filter: 'highpass', f: 3500, to: 1800 });
    v.knock(1000, 0.1, 0.07);
  },
  error: (v) => {
    v.tone({ f: 220, dur: 0.11, gain: 0.12, type: 'square', attack: 0.004 });
    v.tone({ f: 165, dur: 0.18, gain: 0.12, type: 'square', at: 0.12, attack: 0.004 });
  },
  micOn: (v) => {
    v.tone({ f: 700, to: 1100, dur: 0.09, gain: 0.1, type: 'triangle' });
    v.bell(1568, 0.08, 0.3, 0.06);
  },
  micOff: (v) => v.tone({ f: 800, to: 420, dur: 0.12, gain: 0.1, type: 'triangle' }),
  voiceOn: (v) => {
    v.bell(784, 0.1, 0.4);
    v.bell(1047, 0.1, 0.4, 0.08);
    v.bell(1568, 0.1, 0.7, 0.16);
  },
  voiceOff: (v) => {
    v.bell(1568, 0.09, 0.3);
    v.bell(1047, 0.09, 0.3, 0.08);
    v.bell(784, 0.09, 0.6, 0.16);
  },
  offline: (v) => {
    v.tone({ f: 520, to: 380, dur: 0.18, gain: 0.1, type: 'triangle' });
    v.tone({ f: 380, to: 260, dur: 0.24, gain: 0.1, type: 'triangle', at: 0.16 });
  },
  online: (v) => {
    v.tone({ f: 380, to: 520, dur: 0.14, gain: 0.1, type: 'triangle' });
    v.bell(1175, 0.1, 0.5, 0.1);
  },
  emoteSmug: (v, p) => {
    // Cheeky jazzy flourish + golden sparkle chime ("Chef's Kiss!").
    v.tone({ f: hz(523, p), dur: 0.11, gain: 0.12, type: 'triangle' });
    v.tone({ f: hz(659, p), dur: 0.11, gain: 0.13, type: 'triangle', at: 0.065 });
    v.tone({ f: hz(784, p), dur: 0.13, gain: 0.14, type: 'triangle', at: 0.13 });
    v.bell(hz(1175, p), 0.16, 0.42, 0.19);
    v.bell(hz(1568, p), 0.11, 0.36, 0.25);
  },
  emoteRage: (v, p) => {
    // Boiling tea-kettle steam hiss + rising whistle -> comedic low salty grumble pop.
    v.noise({ dur: 0.28, gain: 0.16, filter: 'highpass', f: 2200, to: 4200, q: 2.5 });
    v.tone({ f: hz(440, p), to: hz(1180, p), dur: 0.22, gain: 0.11, type: 'sawtooth', vibrato: { rate: 28, depth: 36 } });
    v.tone({ f: hz(190, p), to: hz(86, p), dur: 0.24, gain: 0.2, type: 'sawtooth', at: 0.21 });
    v.noise({ at: 0.21, dur: 0.12, gain: 0.18, filter: 'lowpass', f: 520, to: 140, q: 1.5 });
  },
  emoteCry: (v, p) => {
    // Classic comedic sad trombone ("wah-wah-wah-waaaaah") with wobbly vibrato.
    v.tone({ f: hz(392, p), to: hz(376, p), dur: 0.17, gain: 0.14, type: 'triangle' });
    v.tone({ f: hz(370, p), to: hz(355, p), dur: 0.17, gain: 0.14, type: 'triangle', at: 0.18 });
    v.tone({ f: hz(349, p), to: hz(335, p), dur: 0.17, gain: 0.14, type: 'triangle', at: 0.36 });
    v.tone({ f: hz(330, p), to: hz(294, p), dur: 0.44, gain: 0.16, type: 'triangle', at: 0.54, vibrato: { rate: 6.5, depth: 11 } });
  },
  emoteLaugh: (v, p) => {
    // Contagious bouncy cartoon giggle arpeggio ("he-he-he-HA!").
    const hops = [0, 3, 2, 5, 4, 7];
    hops.forEach((semi, i) => {
      const at = i * 0.068;
      v.tone({ f: hz(520, p + semi), to: hz(690, p + semi), dur: 0.062, gain: 0.12 + (i === hops.length - 1 ? 0.04 : 0), type: 'triangle', at });
    });
    v.bell(hz(1046, p), 0.1, 0.24, 0.38);
  },
  emoteShock: (v, p) => {
    // Dramatic anime "DUN-DUN!" hit + startled comic boing.
    v.tone({ f: hz(220, p), to: hz(146, p), dur: 0.14, gain: 0.2, type: 'sawtooth' });
    v.tone({ f: hz(311, p), to: hz(208, p), dur: 0.14, gain: 0.15, type: 'sawtooth' });
    v.tone({ f: hz(280, p), to: hz(920, p), dur: 0.26, gain: 0.15, type: 'sine', at: 0.12, vibrato: { rate: 22, depth: 45 } });
    v.bell(hz(1318, p), 0.12, 0.32, 0.13);
  },
};

export const SFX_NAMES = Object.keys(RECIPES) as SfxName[];

/** Shortest gap between two plays of one sound, in ms. Bursts (a tray filling) read as rain, not a buzz. */
const MIN_GAP: Partial<Record<SfxName, number>> = {
  hover: 90,
  click: 30,
  clack: 55,
  settle: 55,
  jiggle: 70,
  steam: 120,
  grasp: 60,
  reveal: 40,
  belt: 600,
  emoteSmug: 110,
  emoteRage: 110,
  emoteCry: 110,
  emoteLaugh: 110,
  emoteShock: 110,
};
const DEFAULT_GAP = 25;

/** Draws one sound into `ctx`, starting at `at` seconds (default: now). */
export function renderSound(
  ctx: AudioLike,
  out: AudioNode,
  name: SfxName,
  options: PlayOptions & { at?: number; noise?: AudioBuffer; onSource?: (s: AudioScheduledSourceNode) => void } = {},
): void {
  const noise = options.noise ?? makeNoise(ctx);
  const voice = new Voice(ctx, out, noise, options.at ?? ctx.currentTime + (options.delay ?? 0), options.gain ?? 1, options.onSource ?? (() => undefined));
  RECIPES[name](voice, options.pitch ?? 0);
}

function makeNoise(ctx: AudioLike): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * 1.2);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 0x9e3779b9;
  for (let i = 0; i < length; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = seed / 0x80000000 - 1;
  }
  return buffer;
}

/** Distant, muffled rain with scattered closer drops striking the eaves, mixed into one seamless loop. */
function makeRain(ctx: AudioContext): AudioBuffer {
  const rate = 16000;
  const buffer = ctx.createBuffer(2, rate * 11, rate);
  const tap = new Float32Array(700);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    const totalSamples = samples.length;
    let wash = 0;
    for (let i = 0; i < totalSamples; i++) {
      const noise = Math.random() * 2 - 1;
      wash += 0.22 * (noise - wash);
      samples[i] = wash * 0.055 + noise * 0.005;
    }
    // Scatter a few different impacts across the bed; tails wrap into the start of the loop.
    for (let timbre = 0; timbre < 12; timbre++) {
      const len = 120 + timbre * 50;
      const frequency = 650 + Math.random() * 1900;
      const omega = (frequency * 2 * Math.PI) / rate;
      const cosStep = Math.cos(omega);
      const sinStep = Math.sin(omega);
      const decay = Math.exp(-6 / len);
      let s = 0;
      let c = 1;
      let env = 1;
      for (let j = 0; j < len; j++) {
        const hit = s * 0.55 + Math.random() - 0.5;
        tap[j] = hit * env;
        const nextS = s * cosStep + c * sinStep;
        c = c * cosStep - s * sinStep;
        s = nextS;
        env *= decay;
      }
      for (let drop = 0; drop < 60; drop++) {
        const start = Math.floor(Math.random() * totalSamples);
        const level = 0.012 + Math.random() ** 3 * 0.074;
        if (start + len <= totalSamples) {
          for (let j = 0; j < len; j++) samples[start + j] += tap[j] * level;
        } else {
          for (let j = 0; j < len; j++) samples[(start + j) % totalSamples] += tap[j] * level;
        }
      }
    }
  }
  return buffer;
}

interface Engine {
  ctx: AudioContext;
  /** Mute switch: everything passes through it. */
  master: GainNode;
  noise: AudioBuffer;
}

/** Connection, error, interface, voice, microphone, and live emote cues answer the player, not replayed table motion: a hush lets them finish. */
const UNHUSHED: ReadonlySet<SfxName> = new Set<SfxName>([
  'offline', 'online', 'error', 'click', 'open', 'close', 'paper',
  'micOn', 'micOff', 'voiceOn', 'voiceOff',
  'emoteSmug', 'emoteRage', 'emoteCry', 'emoteLaugh', 'emoteShock',
]);

const STORAGE_KEY = 'sushi-go-sfx-muted';

/** Browser audio engine: created on the first user gesture, shared by every sound, mutable. */
export class Sfx {
  private engine: Engine | null = null;
  private rainBuffer: AudioBuffer | null = null;
  private rain: AudioBufferSourceNode | null = null;
  private lastPlayed = new Map<SfxName, number>();
  private voices = 0;
  private quiet = 0;
  private hushedUntil = 0;
  /** Table sources not yet ended, so `hush` can retire the ones queued for a later beat. */
  private live = new Set<AudioScheduledSourceNode>();
  private mutedFlag: boolean;

  constructor(private readonly host: { createContext(): AudioContext | null; now(): number; hidden(): boolean; storage: Pick<Storage, 'getItem' | 'setItem'> | null }) {
    this.mutedFlag = readFlag(host.storage);
  }

  /** True once the browser lets sounds out (the context is running). */
  get running(): boolean {
    return this.engine?.ctx.state === 'running';
  }

  get muted(): boolean {
    return this.mutedFlag;
  }

  setMuted(muted: boolean): void {
    this.mutedFlag = muted;
    try {
      this.host.storage?.setItem(STORAGE_KEY, muted ? '1' : '0');
    } catch {
      /* Storage blocked: the choice lasts for this page only. */
    }
    if (this.engine) {
      this.engine.master.gain.cancelScheduledValues(0);
      this.engine.master.gain.value = muted ? 0 : MASTER_GAIN;
    }
    if (muted) this.syncRain();
    else this.unlock();
  }

  /** Call from a user gesture: browsers only let audio start from one. */
  unlock(): void {
    if (this.engine === null) {
      const ctx = this.host.createContext();
      if (ctx === null) return;
      const master = ctx.createGain();
      master.gain.value = this.mutedFlag ? 0 : MASTER_GAIN;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -14;
      limiter.ratio.value = 6;
      master.connect(limiter);
      limiter.connect(ctx.destination);
      this.engine = { ctx, master, noise: makeNoise(ctx) };
    }
    this.syncRain();
  }

  syncRain(): void {
    const engine = this.engine;
    if (!engine) return;
    if (this.mutedFlag || this.host.hidden()) {
      this.rain?.stop();
      this.rain = null;
      return;
    }
    // A mobile browser may leave the context suspended or interrupted after the tab comes back.
    if (engine.ctx.state !== 'running' && engine.ctx.state !== 'closed') void engine.ctx.resume().catch(() => undefined);
    if (this.rain) return;
    const source = engine.ctx.createBufferSource();
    source.buffer = this.rainBuffer ??= makeRain(engine.ctx);
    source.loop = true;
    source.connect(engine.master);
    source.start();
    this.rain = source;
  }

  dispose(): void {
    this.rain?.stop();
    this.rain = null;
    this.rainBuffer = null;
    if (this.engine) void this.engine.ctx.close().catch(() => undefined);
    this.engine = null;
  }

  /** Silences every `play` made while `fn` runs (a state jump replays many beats at once). */
  quietly<T>(fn: () => T): T {
    this.quiet += 1;
    try {
      return fn();
    } finally {
      this.quiet -= 1;
    }
  }

  /** Drops every sound for the next `ms`: a recovered view replays old motion that nobody should hear again. */
  hush(ms: number): void {
    this.hushedUntil = Math.max(this.hushedUntil, this.host.now() + ms);
    // Cues already queued for a later beat must not sound once the hush is over.
    for (const source of this.live) {
      try {
        source.stop(0);
      } catch {
        /* Already stopped. */
      }
    }
    this.live.clear();
  }

  /** Unlocks audio on a direct user gesture and plays `name` once the AudioContext finishes resuming. */
  playOnGesture(name: SfxName, options: PlayOptions = {}): void {
    this.unlock();
    const engine = this.engine;
    if (!engine || this.mutedFlag || this.quiet > 0 || this.host.hidden()) return;
    if (engine.ctx.state === 'running') {
      this.play(name, options);
      return;
    }
    if (engine.ctx.state !== 'closed') {
      void engine.ctx.resume().then(() => {
        if (this.engine === engine && engine.ctx.state === 'running') this.play(name, options);
      }).catch(() => undefined);
    }
  }

  play(name: SfxName, options: PlayOptions = {}): void {
    const engine = this.engine;
    if (!engine || this.mutedFlag || this.quiet > 0 || this.host.hidden()) return;
    if (this.host.now() < this.hushedUntil && !UNHUSHED.has(name)) return;
    if (engine.ctx.state !== 'running') {
      void engine.ctx.resume().catch(() => undefined);
      return;
    }
    const now = this.host.now();
    const at = now + (options.delay ?? 0) * 1000;
    const last = this.lastPlayed.get(name);
    if (last !== undefined && Math.abs(at - last) < (MIN_GAP[name] ?? DEFAULT_GAP)) return;
    if (this.voices >= MAX_VOICES) return;
    this.lastPlayed.set(name, at);
    const hushable = !UNHUSHED.has(name);
    renderSound(engine.ctx, engine.master, name, {
      ...options,
      noise: engine.noise,
      onSource: (source) => {
        this.voices += 1;
        if (hushable) this.live.add(source);
        source.addEventListener('ended', () => {
          this.voices -= 1;
          this.live.delete(source);
        });
      },
    });
  }
}

function readFlag(storage: Pick<Storage, 'getItem'> | null): boolean {
  try {
    return storage?.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function browserHost(): ConstructorParameters<typeof Sfx>[0] {
  return {
    createContext: () => {
      const Ctor: typeof AudioContext | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        return new Ctor({ latencyHint: 'interactive' });
      } catch {
        return null;
      }
    },
    now: () => performance.now(),
    hidden: () => document.hidden,
    storage: (() => {
      try {
        return window.localStorage;
      } catch {
        return null;
      }
    })(),
  };
}

export const sfx = new Sfx(browserHost());

/**
 * Browsers refuse audio until an activating gesture. Some (touch `pointerdown` on Safari) do not count, so the
 * listeners stay until the context is really running, not just until the first event.
 */
export function unlockOnFirstGesture(
  target: EventTarget = document,
  engine: Pick<Sfx, 'running' | 'unlock'> = sfx,
  skip: (event: Event) => boolean = () => false,
): void {
  const events = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const;
  const unlock = (event: Event): void => {
    if (engine.running) {
      for (const type of events) target.removeEventListener(type, unlock, true);
      return;
    }
    if (!skip(event)) engine.unlock();
  };
  for (const type of events) target.addEventListener(type, unlock, { capture: true });
}
