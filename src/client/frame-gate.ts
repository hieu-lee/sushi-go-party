/** The scene draws at most this often (milliseconds): 30 fps, on any display rate. */
export const FRAME_MS = 1000 / 30;
/** Drawn frames are never closer than this (ms): half a slot, less a little for timestamps rounded or jittered. */
const MIN_GAP_MS = FRAME_MS / 2 - 1;
/**
 * A whole number of refreshes this close (ms) to a slot counts as one: rounded timestamps (whole milliseconds) and rates
 * just off a multiple of 30 (59.94, 60.05, 119.88 Hz) still divide it.
 */
const DIVIDES_MS = 1;
/** Two refresh intervals this close (ms) are one cadence: whole-millisecond timestamps make 16 and 17 of 16.7. */
const STEADY_MS = 1.5;
/**
 * The most (ms) a booking may move the next slot: enough to lock onto a rate just off a multiple of 30 (60.05 Hz needs
 * 0.03) and onto a new phase within a few frames, while frames stay between about 29.5 and 30.5 fps whatever the cadence.
 */
const SHIFT_MS = 0.5;

/**
 * 30 Hz frame slots on the rAF clock, each going to the refresh nearest it. Where whole refreshes of a steady display
 * make up a slot (30, 60, 90, 120, 180, 240 Hz and rates just off them) each frame moves the next slot towards the refresh
 * that many on, so frames keep to every 1st, 2nd, 3rd... refresh, and find the phase again soon after a change of rate. Where
 * they do not (72, 144, 165, 194 Hz, VRR, a display missing refreshes) slots keep a fixed timeline, which alternates gaps
 * of whole refreshes and still averages 30 fps; a display at about 30 Hz or slower, jitter and all, draws every refresh.
 * Two frames are never closer than about half a slot (MIN_GAP_MS); one that missed a whole slot (a pause, a restart, a
 * renderer slower than the cap) restarts the timeline.
 */
export class FrameGate {
  private due = -Infinity;
  private drawn = -Infinity;
  private seen = -Infinity;
  private lastGap = 0;
  /** No frame before this (ms): a whole slot after one drawn out of turn (see took). */
  private notBefore = -Infinity;
  /** Rolling refresh interval (ms) of a steady display, 0 while there is none: rounding and jitter evened out. */
  private rate = 0;

  /** Whether a rAF at `now` may draw; if so it takes the slot and books the next one. */
  pass(now: number): boolean {
    // The last two refresh intervals (at most a slot each; the first refresh has none to go by): the next is expected as
    // far off as the longer, since a display that misses refreshes alternates short and long gaps and a short one says
    // little about the next.
    const gap = this.seen === -Infinity ? 0 : Math.min(now - this.seen, FRAME_MS);
    const prev = this.lastGap, longer = Math.max(gap, prev);
    this.seen = now;
    this.lastGap = gap;
    // A steady display (two known intervals alike within rounding) keeps a rolling rate; any other interval drops it.
    const steady = prev > 0 && gap > 0 && Math.abs(gap - prev) < STEADY_MS;
    this.rate = !steady ? 0 : this.rate && Math.abs(gap - this.rate) < STEADY_MS ? this.rate + (gap - this.rate) / 8 : gap;
    if (this.due - now >= longer / 2 || now - this.drawn < MIN_GAP_MS || now < this.notBefore) return false;
    const per = this.rate ? Math.round(FRAME_MS / this.rate) : 0;
    const divides = per >= 1 && Math.abs(per * this.rate - FRAME_MS) < DIVIDES_MS;
    // A booking moves the timeline's next slot by at most SHIFT_MS: whatever the cadence (or a misjudged one), frames
    // average 30 fps within about half a frame a second.
    const shift = divides ? Math.max(-SHIFT_MS, Math.min(SHIFT_MS, now + per * this.rate - this.due - FRAME_MS)) : 0;
    this.due = now - this.due > FRAME_MS ? now + FRAME_MS : this.due + FRAME_MS + shift;
    this.drawn = now;
    return true;
  }

  /**
   * A frame drawn at `now` outside the slots (a canvas a resize cleared): it counts as the slot's frame, so the next
   * comes a whole slot after it at the soonest (less a millisecond for rounded timestamps), on the first refresh then.
   */
  took(now: number): void {
    this.due = now + FRAME_MS;
    this.notBefore = now + FRAME_MS - 1;
    this.drawn = now;
  }
}
