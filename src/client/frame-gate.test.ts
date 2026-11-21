import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FrameGate } from './frame-gate';

/** The rAFs a gate lets draw over `seconds` of a display at `hz` (timestamps jittered by up to `jitter` ms). */
function drawn(hz: number, seconds = 10, jitter = 0, gate = new FrameGate(), from = 0): number[] {
  const frames: number[] = [];
  for (let i = 0; i < hz * seconds; i++) {
    const now = from + (i * 1000) / hz + (i % 2 ? jitter : -jitter);
    if (gate.pass(now)) frames.push(now);
  }
  return frames;
}
const gaps = (frames: number[]): number[] => frames.slice(1).map((t, i) => t - frames[i]!);

describe('FrameGate', () => {
  it('draws every 2nd refresh at 60 Hz and every 4th at 120 Hz, jitter or not', () => {
    for (const [hz, every] of [[60, 2], [120, 4], [90, 3], [240, 8]] as const) {
      for (const jitter of [0, 0.8]) {
        const refresh = 1000 / hz;
        const frames = drawn(hz, 10, jitter);
        assert.ok(Math.abs(frames.length - 300) <= 1, `${hz} Hz: ${frames.length} frames in 10 s`);
        // Jitter a good part of a refresh (240 Hz) may move a frame to the neighbouring refresh, never further.
        const slack = jitter && 2 * jitter > refresh / 4 ? refresh + 2 * jitter : 2 * jitter;
        for (const gap of gaps(frames)) assert.ok(Math.abs(gap - every * refresh) <= slack + 1e-9, `${hz} Hz: gap ${gap}`);
      }
    }
  });

  it('averages 30 fps on display rates that 30 does not divide, never two frames within half a slot', () => {
    for (const hz of [72, 75, 100, 144, 165]) {
      const frames = drawn(hz);
      assert.ok(Math.abs(frames.length - 300) <= 1, `${hz} Hz: ${frames.length} frames in 10 s`);
      assert.ok(Math.min(...gaps(frames)) >= 1000 / 60 - 1, `${hz} Hz`);
    }
  });

  it('holds about 30 fps on displays slower than 60 Hz, never two frames within half a slot', () => {
    for (const hz of [32, 35, 47, 50]) {
      for (const jitter of [0, 0.8]) {
        const frames = drawn(hz, 10, jitter);
        assert.ok(frames.length >= 280 && frames.length <= 301, `${hz} Hz: ${frames.length} frames in 10 s`);
        assert.ok(Math.min(...gaps(frames)) >= 1000 / 60 - 1, `${hz} Hz`);
      }
    }
  });

  it('draws every refresh of a jittery display at about 30 Hz', () => {
    const gate = new FrameGate();
    let now = 0, frames = 0;
    // A 30 Hz power saver whose callbacks come 30 and 37 ms apart by turns.
    for (let i = 0; i < 300; i++, now += i % 2 ? 30 : 37) if (gate.pass(now)) frames++;
    assert.equal(frames, 300);
  });

  it('holds 30 fps on a 60 Hz display that misses every third refresh, timestamps rounded', () => {
    for (const phase of [0, 1, 2]) {
      const gate = new FrameGate();
      const gaps60 = [1000 / 60, 1000 / 60, 2000 / 60];
      let frames = 0;
      for (let t = 0, i = 0; t < 10000; t += gaps60[(i++ + phase) % 3]!) if (gate.pass(Math.round(t * 10) / 10)) frames++;
      assert.ok(Math.abs(frames - 300) <= 1, `phase ${phase}: ${frames} frames in 10 s`);
    }
  });

  it('takes the refresh nearest a slot right after a late frame, rounded timestamps and all', () => {
    const gate = new FrameGate();
    assert.equal(gate.pass(0), true);
    // A missed refresh: drawn late, then the next refresh (16.6 ms on, as rounded) is the one nearest the slot at 66.7.
    assert.equal(gate.pass(50), true);
    assert.equal(gate.pass(66.6), true);
  });

  it('keeps every 2nd refresh of a display just off 60 Hz with whole-millisecond timestamps', () => {
    for (const hz of [59.94, 60.01, 60.05]) {
      const gate = new FrameGate();
      const frames: number[] = [];
      for (let i = 0; i < hz * 60; i++) {
        const now = Math.round((i * 1000) / hz);
        if (gate.pass(now)) frames.push(now);
      }
      assert.ok(Math.max(...gaps(frames)) < 40, `${hz} Hz: longest gap ${Math.max(...gaps(frames))} ms`);
    }
  });

  it('finds the new phase at once when the display switches from 120 to 60 Hz, whole-millisecond timestamps', () => {
    const gate = new FrameGate();
    for (let t = 0; t < 2000; t += 1000 / 120) gate.pass(Math.round(t));
    const frames: number[] = [];
    for (let i = 0; i < 60 * 60; i++) {
      const now = Math.round(2008 + (i * 1000) / 60);
      if (gate.pass(now)) frames.push(now);
    }
    const after = gaps(frames).slice(2);
    assert.ok(Math.max(...after) < 40 && Math.min(...after) > 25, `gaps ${Math.min(...after)}-${Math.max(...after)} ms`);
  });

  it('keeps to the cap, never two frames within half a slot, on random refresh streams', () => {
    // Seeded (mulberry32): the same 1000 streams every run.
    let seed = 7;
    const random = (): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let n = 0; n < 1000; n++) {
      // A display rate, a repeating pattern of whole refreshes between callbacks (missed refreshes), jitter, rounding.
      const hz = [30, 48, 59.94, 60, 61, 72, 75, 90, 100, 120, 144, 165, 194.4, 239.76, 240][Math.floor(random() * 15)]!;
      const pattern = Array.from({ length: 1 + Math.floor(random() * 5) }, () => 1 + Math.floor(random() * 4));
      // Random jitter, or a repeating pattern of timestamp offsets (a compositor's own rhythm).
      const jitter = random() < 0.5 ? 0 : random() * 1.5;
      const offsets = random() < 0.5 ? null : Array.from({ length: 2 + Math.floor(random() * 4) }, () => random() * 1.5);
      const round = random() < 0.5;
      const gate = new FrameGate();
      const frames: number[] = [];
      let t = 0;
      for (let i = 0; t < 10000; i++) {
        const now = t + (offsets ? offsets[i % offsets.length]! : (random() * 2 - 1) * jitter);
        const at = round ? Math.round(now) : now;
        if (gate.pass(at)) frames.push(at);
        t += (pattern[i % pattern.length]! * 1000) / hz;
      }
      const label = `${hz} Hz, every ${pattern.join('/')} refreshes, ${offsets ? `offsets ${offsets.map((o) => o.toFixed(2)).join('/')}` : `jitter ${jitter.toFixed(2)}`}${round ? ', rounded' : ''}`;
      assert.ok(frames.length <= 306, `${label}: ${frames.length} frames in 10 s`);
      // Nor much slower where the display misses nothing and timestamps stray by a millisecond or so.
      if (pattern.every((p) => p === 1) && (offsets || jitter <= 1)) assert.ok(frames.length >= 294, `${label}: ${frames.length} frames in 10 s`);
      assert.ok(Math.min(...gaps(frames)) >= 1000 / 60 - 1 - 1e-9, `${label}: gap ${Math.min(...gaps(frames))} ms`);
    }
  });

  it('keeps one cadence at 180 and 239.76 Hz, and averages 30 fps at 194.4 Hz, whole-millisecond timestamps', () => {
    for (const [hz, every] of [[180, 6], [239.76, 8], [194.4, 0]] as const) {
      const gate = new FrameGate();
      const frames: number[] = [];
      for (let i = 0; i < hz * 60; i++) {
        const now = Math.round((i * 1000) / hz);
        if (gate.pass(now)) frames.push(now);
      }
      assert.ok(Math.abs(frames.length - 1800) <= 3, `${hz} Hz: ${frames.length} frames in 60 s`);
      if (every) for (const gap of gaps(frames)) assert.equal(Math.round((gap * hz) / 1000), every, `${hz} Hz: gap ${gap} ms`);
    }
  });

  it('keeps 30 fps on a 100 Hz display whose timestamps stray in a repeating rhythm', () => {
    // A rhythm that makes 3 refreshes look like a slot now and then: those frames must not push the rest back.
    const gate = new FrameGate();
    const offsets = [0, 0, 1.375, 0.75];
    let frames = 0;
    for (let i = 0; i < 1000; i++) if (gate.pass(i * 10 + offsets[i % 4]!)) frames++;
    assert.ok(Math.abs(frames - 300) <= 3, `${frames} frames in 10 s`);
  });

  it('counts a frame drawn outside the slots as the slot\'s frame: the next comes a whole slot after it', () => {
    // A frame drawn out of turn (a resize cleared the canvas), between slots: the next regular frame is the first refresh
    // a whole slot after it, not the slot the forced one fell into, nor a refresh merely nearest a slot after it.
    for (const hz of [44, 60, 72, 120, 144]) {
      for (let forcedAt = 1; forcedAt < 12; forcedAt++) {
        const gate = new FrameGate();
        const frames: number[] = [];
        let forced = -1;
        for (let i = 0; i < hz; i++) {
          const now = (i * 1000) / hz;
          if (gate.pass(now)) frames.push(now);
          else if (i >= forcedAt && forced < 0) {
            gate.took(now);
            forced = frames.push(now) - 1;
          }
        }
        const label = `${hz} Hz, forced at refresh ${forcedAt}`;
        const next = frames[forced + 1]! - frames[forced]!;
        assert.ok(next >= 1000 / 30 - 1 && next < 1000 / 30 + 1000 / hz, `${label}: next frame ${next.toFixed(1)} ms on`);
        assert.ok(frames.length <= 32, `${label}: ${frames.length} frames in 1 s`);
      }
    }
  });

  it('keeps half a slot after a frame drawn late', () => {
    const gate = new FrameGate();
    assert.equal(gate.pass(0), true);
    assert.equal(gate.pass(60), true);
    assert.equal(gate.pass(75), false);
    assert.equal(gate.pass(77), true);
  });

  it('draws at once after a pause, then keeps to the cap', () => {
    const gate = new FrameGate();
    drawn(120, 1, 0, gate);
    // The last frame drew at 966.7 ms: woken soon after, it waits for its slot; woken later, it draws on the next refresh.
    assert.equal(gate.pass(975), false);
    const frames = drawn(120, 1, 0, gate, 5000);
    assert.equal(frames[0], 5000);
    assert.equal(frames.length, 30);
  });

  it('draws every rAF of a renderer slower than the cap', () => {
    const gate = new FrameGate();
    let now = 0;
    const frames: number[] = [];
    // A 60 Hz display whose renderer needs three refreshes a frame: every rAF comes 50 ms after the last.
    for (let i = 0; i < 100; i++, now += 50) if (gate.pass(now)) frames.push(now);
    assert.equal(frames.length, 100);
  });
});
