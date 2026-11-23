import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderSound, Sfx, SFX_NAMES, unlockOnFirstGesture, type AudioLike } from './sfx';

interface Param {
  value: number;
  cancelScheduledValues(t: number): void;
  setValueAtTime(v: number, t: number): void;
  linearRampToValueAtTime(v: number, t: number): void;
  exponentialRampToValueAtTime(v: number, t: number): void;
}

class FakeAudio {
  currentTime = 1;
  sampleRate = 8000;
  state = 'running';
  destination = {};
  sources: { kind: string; start: number; stop: number; node?: { loop?: boolean } }[] = [];
  peaks: number[] = [];
  freqs: number[] = [];

  private param(onValue?: (v: number) => void): Param {
    const record = (v: number): void => onValue?.(v);
    return {
      value: 0,
      cancelScheduledValues: () => undefined,
      setValueAtTime: (v) => record(v),
      linearRampToValueAtTime: (v) => record(v),
      exponentialRampToValueAtTime: (v) => record(v),
    };
  }

  private node<T extends object>(extra: T): T & { connect(n: unknown): unknown } {
    return { connect: (n: unknown) => n, ...extra };
  }

  private source(kind: string, extra: object) {
    const entry = { kind, start: NaN, stop: NaN };
    this.sources.push(entry);
    const node = this.node({
      ...extra,
      start: (t = this.currentTime) => (entry.start = t),
      stop: (t = 0) => (entry.stop = t),
      addEventListener: () => undefined,
    });
    Object.assign(entry, { node });
    return node;
  }

  createOscillator() {
    return this.source('osc', { type: 'sine', frequency: this.param((v) => this.freqs.push(v)) });
  }
  createBufferSource() {
    return this.source('noise', { buffer: null, loop: false });
  }
  gains: { value: number }[] = [];
  createGain() {
    const gain = this.param((v) => this.peaks.push(v));
    this.gains.push(gain);
    return this.node({ gain });
  }
  createBiquadFilter() {
    return this.node({ type: 'lowpass', Q: { value: 0 }, frequency: this.param((v) => this.freqs.push(v)) });
  }
  createDynamicsCompressor() {
    return this.node({ threshold: { value: 0 }, ratio: { value: 0 } });
  }
  createBuffer(channels: number, length: number) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, getChannelData: (channel: number) => data[channel] };
  }
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
  get playingLoops(): number {
    return this.sources.filter(s => s.node?.loop && Number.isFinite(s.start) && !Number.isFinite(s.stop)).length;
  }
  masterGain(): number {
    return this.gains[0]?.value ?? NaN;
  }
}

const asAudio = (fake: FakeAudio): AudioLike => fake as unknown as AudioLike;

function engine(fake: FakeAudio, stored: Record<string, string> = {}, clock = { now: 1000 }, hidden = () => false) {
  const storage = { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => void (stored[k] = v) };
  const sfx = new Sfx({ createContext: () => fake as unknown as AudioContext, now: () => clock.now, hidden, storage });
  return { sfx, clock, stored };
}

describe('sound recipes', () => {
  for (const name of SFX_NAMES) {
    it(`${name} schedules finite, bounded, audible nodes`, () => {
      const fake = new FakeAudio();
      renderSound(asAudio(fake), fake.destination as AudioNode, name, { pitch: 2 });
      assert.ok(fake.sources.length > 0, 'no sources scheduled');
      for (const s of fake.sources) {
        assert.ok(Number.isFinite(s.start) && Number.isFinite(s.stop), 'non-finite time');
        assert.ok(s.start >= fake.currentTime && s.stop > s.start, 'bad window');
        assert.ok(s.stop - fake.currentTime < 3.2, 'sound runs too long');
      }
      for (const s of fake.sources) if (s.kind === 'noise') assert.equal(s.node?.loop, true, 'noise must loop so long sounds never run dry');
      assert.ok(fake.freqs.every((f) => Number.isFinite(f) && f > 0 && f < 20000), 'bad frequency');
      assert.ok(fake.peaks.every((g) => Number.isFinite(g) && g > 0 && g <= 0.4), 'gain out of range');
      assert.ok(fake.peaks.some((g) => g >= 0.04), 'inaudible');
    });
  }

  it('applies the gain multiplier and delay', () => {
    const quiet = new FakeAudio();
    const loud = new FakeAudio();
    renderSound(asAudio(quiet), quiet.destination as AudioNode, 'select', { gain: 0.5, delay: 0.25 });
    renderSound(asAudio(loud), loud.destination as AudioNode, 'select');
    assert.ok(Math.max(...quiet.peaks) < Math.max(...loud.peaks));
    assert.ok(Math.min(...quiet.sources.map((s) => s.start)) >= quiet.currentTime + 0.25);
  });

  it('raises tally pitch with the step', () => {
    const low = new FakeAudio();
    const high = new FakeAudio();
    renderSound(asAudio(low), low.destination as AudioNode, 'tally', { pitch: 0 });
    renderSound(asAudio(high), high.destination as AudioNode, 'tally', { pitch: 4 });
    assert.ok(Math.max(...high.freqs) > Math.max(...low.freqs));
  });
});

describe('engine', () => {
  it('stays silent until unlocked and while muted', () => {
    const fake = new FakeAudio();
    const { sfx } = engine(fake);
    sfx.play('click');
    assert.equal(fake.sources.length, 0);
    sfx.unlock();
    const ambient = fake.sources.length;
    sfx.play('click');
    assert.ok(fake.sources.length > ambient);
    const before = fake.sources.length;
    sfx.setMuted(true);
    assert.equal(fake.masterGain(), 0, 'scheduled sounds must go silent too');
    sfx.play('confirm');
    assert.equal(fake.sources.length, before);
  });

  it('plays one rain loop only while unlocked, visible and unmuted, including across recovery', () => {
    const fake = new FakeAudio();
    let hidden = false;
    const { sfx } = engine(fake, { 'sushi-go-sfx-muted': '1' }, undefined, () => hidden);
    sfx.syncRain();
    sfx.unlock();
    assert.equal(fake.playingLoops, 0);
    sfx.setMuted(false);
    sfx.unlock();
    sfx.hush(5000);
    assert.equal(fake.playingLoops, 1);
    hidden = true;
    sfx.syncRain();
    assert.equal(fake.playingLoops, 0);
    fake.state = 'suspended';
    hidden = false;
    sfx.syncRain();
    assert.equal(sfx.running, true);
    assert.equal(fake.playingLoops, 1);
    sfx.setMuted(true);
    assert.equal(fake.playingLoops, 0);
    sfx.setMuted(false);
    sfx.dispose();
    sfx.syncRain();
    assert.equal(fake.playingLoops, 0);
    assert.equal(fake.state, 'closed');
  });

  it('remembers the mute choice', () => {
    const stored: Record<string, string> = {};
    engine(new FakeAudio(), stored).sfx.setMuted(true);
    assert.equal(engine(new FakeAudio(), stored).sfx.muted, true);
    engine(new FakeAudio(), stored).sfx.setMuted(false);
    assert.equal(engine(new FakeAudio(), stored).sfx.muted, false);
  });

  it('throttles bursts of one sound but keeps spaced delays', () => {
    const fake = new FakeAudio();
    const { sfx } = engine(fake);
    sfx.unlock();
    sfx.play('clack');
    const one = fake.sources.length;
    sfx.play('clack');
    assert.equal(fake.sources.length, one, 'immediate repeat should drop');
    sfx.play('reveal', { delay: 0 });
    const afterFirst = fake.sources.length;
    sfx.play('reveal', { delay: 0.08 });
    assert.ok(fake.sources.length > afterFirst, 'delayed repeat should play');
  });

  it('plays nothing inside quietly()', () => {
    const fake = new FakeAudio();
    const { sfx } = engine(fake);
    sfx.unlock();
    const before = fake.sources.length;
    sfx.quietly(() => sfx.play('settle'));
    assert.equal(fake.sources.length, before);
    sfx.play('settle');
    assert.ok(fake.sources.length > before);
  });

  it('hush retires queued table sounds and drops new ones until it expires', () => {
    const fake = new FakeAudio();
    const { sfx, clock } = engine(fake);
    sfx.unlock();
    sfx.play('reveal', { delay: 0.5 });
    sfx.play('offline', { delay: 0.5 });
    const queued = fake.sources.filter((s) => s.stop > 0.5);
    sfx.hush(5000);
    const retired = fake.sources.filter((s) => s.stop === 0);
    assert.ok(retired.length > 0 && retired.length < queued.length, 'table cues stopped, connection cue kept');
    const before = fake.sources.length;
    sfx.play('settle');
    assert.equal(fake.sources.length, before);
    sfx.play('error');
    assert.ok(fake.sources.length > before, 'connection and error cues are never hushed');
    clock.now += 5001;
    const afterHush = fake.sources.length;
    sfx.play('settle');
    assert.ok(fake.sources.length > afterHush, 'plays again once the hush expires');
  });

  it('hush(0) at the end of a game stops the queued reveal but lets the player\'s own interface and voice cues finish', () => {
    const fake = new FakeAudio();
    const { sfx } = engine(fake);
    sfx.unlock();
    const beforeReveal = fake.sources.length;
    sfx.play('reveal', { delay: 0.5 });
    const revealSources = fake.sources.length;
    assert.ok(revealSources > beforeReveal);
    for (const name of ['micOn', 'voiceOff', 'paper', 'click'] as const) {
      const before = fake.sources.length;
      sfx.play(name, { delay: 0.5 });
      assert.ok(fake.sources.length > before, `${name} is scheduled`);
    }
    sfx.hush(0);
    const stopped = fake.sources.map((s, i) => ({ i, stopped: s.stop === 0 }));
    assert.ok(stopped.slice(beforeReveal, revealSources).every((s) => s.stopped), 'the reveal is cut');
    assert.ok(stopped.slice(revealSources).every((s) => !s.stopped), 'microphone, voice, menu paper and click cues play on');
  });

  it('hush also retires cues queued before a mute', () => {
    const fake = new FakeAudio();
    const { sfx } = engine(fake);
    sfx.unlock();
    sfx.play('reveal', { delay: 0.5 });
    sfx.setMuted(true);
    sfx.hush(5000);
    assert.ok(fake.sources.every((s) => s.stop === 0));
  });

  it('drops sounds while the context is suspended', () => {
    const fake = new FakeAudio();
    const { sfx } = engine(fake);
    sfx.unlock();
    const before = fake.sources.length;
    fake.state = 'suspended';
    sfx.play('click');
    assert.equal(fake.sources.length, before);
  });
});

describe('unlockOnFirstGesture', () => {
  it('lets the sound toggle mute on first press without starting rain before release', () => {
    const toggle = new EventTarget();
    const fake = new FakeAudio();
    const { sfx } = engine(fake);
    unlockOnFirstGesture(toggle, sfx, (event) => event.target === toggle);
    toggle.addEventListener('click', () => sfx.setMuted(!sfx.muted));
    for (const type of ['pointerdown', 'keydown', 'pointerup', 'touchend', 'click']) {
      toggle.dispatchEvent(new Event(type));
      assert.equal(fake.sources.length, 0, type);
    }
    assert.equal(sfx.muted, true);
    toggle.dispatchEvent(new Event('click'));
    assert.equal(fake.playingLoops, 1, 'turning sound back on unlocks the rain');
  });

  it('keeps listening until the context is really running (touch pointerdown may not activate)', () => {
    const target = new EventTarget();
    let running = false;
    let unlocks = 0;
    unlockOnFirstGesture(target, { get running() { return running; }, unlock: () => void unlocks++ });
    target.dispatchEvent(new Event('pointerdown'));
    assert.equal(unlocks, 1);
    target.dispatchEvent(new Event('touchend'));
    assert.equal(unlocks, 2, 'still trying after a gesture that did not unlock');
    running = true;
    target.dispatchEvent(new Event('click'));
    target.dispatchEvent(new Event('keydown'));
    assert.equal(unlocks, 2, 'stops once running');
  });
});
