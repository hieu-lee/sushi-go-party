import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BODY_R, COLLIDERS, PHOTO_PITCH, MAX_STEP, RUN_SPEED, WALK_BOUNDS, WALK_SPEED, dragAngles, isMoving, mouseAngles, makeWalker, settled, stepWalker, turnWalker,
  type WalkInput, type Walker,
} from './photo-walk';
import { BELT_HALF, BELT_R, COUNTER_OUTER } from './restaurant';

const FORWARD: WalkInput = { forward: 1, strafe: 0, run: false };
const COUNTER_R = BELT_R + COUNTER_OUTER;

/** Hold `input` for `seconds` of 60 Hz frames. */
function walk(w: Walker, input: WalkInput, seconds: number): void {
  for (let t = 0; t < seconds; t += 1 / 60) stepWalker(w, input, 1 / 60);
}

describe('photo mode walker', () => {
  it('walks where it faces: forward is -z at yaw 0, and turning left (positive yaw) points it at -x', () => {
    const north = makeWalker(0, 12, 0, 0);
    walk(north, FORWARD, 1);
    assert.ok(north.z < 12 - 2.5 && Math.abs(north.x) < 1e-9, `z ${north.z}`);
    const west = makeWalker(0, 12, Math.PI / 2, 0);
    walk(west, FORWARD, 1);
    assert.ok(west.x < -2.5 && Math.abs(west.z - 12) < 1e-6, `x ${west.x}`);
  });

  it('strafes right of its heading and walks backwards', () => {
    const w = makeWalker(0, 12, 0, 0);
    walk(w, { forward: 0, strafe: 1, run: false }, 1);
    assert.ok(w.x > 2.5 && Math.abs(w.z - 12) < 1e-9);
    const back = makeWalker(0, 12, 0, 0);
    walk(back, { forward: -1, strafe: 0, run: false }, 0.5);
    assert.ok(back.z > 12);
  });

  it('reaches walking pace, running is faster, and a diagonal is no faster than straight on', () => {
    const speed = (input: WalkInput): number => {
      const w = makeWalker(11.5, 14, 0, 0);
      walk(w, input, 1);
      return Math.hypot(w.vx, w.vz);
    };
    assert.ok(Math.abs(speed(FORWARD) - WALK_SPEED) < 0.01);
    assert.ok(Math.abs(speed({ ...FORWARD, run: true }) - RUN_SPEED) < 0.01);
    assert.ok(speed({ forward: 1, strafe: 1, run: false }) <= WALK_SPEED + 0.01);
  });

  it('eases to a stop once the keys are let go, and then asks for no more frames', () => {
    const w = makeWalker(0, 12, 0, 0);
    walk(w, FORWARD, 1);
    assert.ok(isMoving(w));
    walk(w, { forward: 0, strafe: 0, run: false }, 3);
    assert.equal(isMoving(w), false);
  });

  it('is the same walk at any frame rate', () => {
    const slow = makeWalker(0, 12, 0.4, 0), fast = makeWalker(0, 12, 0.4, 0);
    for (let i = 0; i < 20; i += 1) stepWalker(slow, FORWARD, 0.1);
    for (let i = 0; i < 240; i += 1) stepWalker(fast, FORWARD, 1 / 120);
    assert.ok(Math.hypot(slow.x - fast.x, slow.z - fast.z) < 0.05);
  });

  it('cannot walk through the serving counter, from any side, even at a run and through a long frame', () => {
    const clearance = (w: Walker): number => Math.hypot(Math.max(Math.abs(w.x) - BELT_HALF, 0), w.z);
    for (const [x, z, yaw] of [[0, 12, 0], [0, -9, Math.PI], [-11, 0, -Math.PI / 2], [11, 0, Math.PI / 2], [8, 8, Math.PI / 4]] as const) {
      const w = makeWalker(x, z, yaw, 0);
      assert.ok(clearance(w) >= COUNTER_R + BODY_R, `${x},${z} starts clear`);
      // Not only where it ends: it never gets inside on the way (the far side of the room is free floor too).
      for (let i = 0; i < 30; i += 1) {
        stepWalker(w, { ...FORWARD, run: true }, 0.25);
        assert.ok(clearance(w) >= COUNTER_R + BODY_R - 1e-6, `from ${x},${z} inside the counter at ${w.x},${w.z} (step ${i})`);
      }
    }
  });

  it('slides along an obstacle it meets at a slant instead of stopping dead', () => {
    // Heading for the counter's front at an angle: it ends up hugging the counter, carried on sideways round its end.
    const w = makeWalker(0, 10, Math.PI / 6, 0);
    walk(w, FORWARD, 2);
    const hug = Math.hypot(Math.max(Math.abs(w.x) - BELT_HALF, 0), w.z);
    assert.ok(Math.abs(hug - (COUNTER_R + BODY_R)) < 0.05, `hugging at ${hug}`);
    assert.ok(w.x < -3, `x ${w.x}`);
  });

  it('stays inside the room', () => {
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const w = makeWalker(0, 14, yaw, 0);
      walk(w, { ...FORWARD, run: true }, 12);
      assert.ok(w.x >= WALK_BOUNDS.minX && w.x <= WALK_BOUNDS.maxX && w.z >= WALK_BOUNDS.minZ && w.z <= WALK_BOUNDS.maxZ);
    }
  });

  it('cannot walk through a dining table or the register', () => {
    const toTable = makeWalker(-9.4, 8, 0, 0);
    walk(toTable, { ...FORWARD, forward: -1 }, 3);
    assert.ok(toTable.z <= 11.5 - BODY_R + 1e-6, `z ${toTable.z}`);
    const toRegister = makeWalker(3.7, 8, 0, 0);
    walk(toRegister, { ...FORWARD, forward: -1 }, 4);
    assert.ok(toRegister.z <= 15.7 - BODY_R + 1e-6);
  });

  it('puts a start inside furniture or outside the room on the nearest free floor', () => {
    for (const [x, z] of [[0, 0], [0, 6], [-9.4, 13], [100, -100], [3.7, 16.5], [12, 14], [-12, 5.5]] as const) {
      const spot = settled(x, z);
      assert.deepEqual(settled(spot.x, spot.z), spot, `${x},${z} is not stable at ${spot.x},${spot.z}`);
      assert.ok(spot.x >= WALK_BOUNDS.minX && spot.x <= WALK_BOUNDS.maxX && spot.z >= WALK_BOUNDS.minZ && spot.z <= WALK_BOUNDS.maxZ);
    }
  });

  it('takes steps far shorter than the thinnest obstacle, so a run never tunnels through one', () => {
    const thinnest = Math.min(...COLLIDERS.map((c) => (c.kind === 'rect' ? Math.min(c.x1 - c.x0, c.z1 - c.z0) : 2 * c.r)));
    assert.ok(MAX_STEP * RUN_SPEED < thinnest / 2, `${MAX_STEP * RUN_SPEED} vs ${thinnest}`);
  });

  it('turns left and up by positive angles, limits the pitch and wraps the heading', () => {
    const w = makeWalker(0, 12, 0, 0);
    turnWalker(w, 0.3, 0);
    assert.ok(Math.abs(w.yaw - 0.3) < 1e-12);
    turnWalker(w, 0, 0.2);
    assert.ok(Math.abs(w.pitch - 0.2) < 1e-12);
    turnWalker(w, 0, 100);
    assert.equal(w.pitch, PHOTO_PITCH);
    turnWalker(w, 0, -1000);
    assert.equal(w.pitch, -PHOTO_PITCH);
    for (let i = 0; i < 100; i += 1) turnWalker(w, 0.7, 0);
    assert.ok(Math.abs(w.yaw) <= Math.PI);
    // A turn all the way round is the same heading.
    const round = makeWalker(0, 12, 1, 0);
    turnWalker(round, 2 * Math.PI, 0);
    assert.ok(Math.abs(round.yaw - 1) < 1e-9);
  });

  it('looks where the mouse goes (right looks right, down looks down) and where a drag pulls the room (the opposite)', () => {
    const mouse = mouseAngles(100, 50);
    assert.ok(mouse.yaw < 0 && mouse.pitch < 0, 'right is a turn to the right (negative yaw), down is a look down');
    const left = mouseAngles(-100, -50);
    assert.ok(left.yaw > 0 && left.pitch > 0);
    assert.ok(Math.abs(mouseAngles(200, 0).yaw - 2 * mouse.yaw) < 1e-12, 'twice the movement, twice the turn');
    const drag = dragAngles(100, 50, 1000);
    assert.ok(drag.yaw > 0 && drag.pitch > 0, 'a drag to the right pulls the room right: the view turns left');
    assert.ok(dragAngles(100, 0, 500).yaw > dragAngles(100, 0, 2000).yaw, 'narrower screens turn more per pixel');
    // And it is the walker that ends up facing there.
    const w = makeWalker(0, 12, 0, 0);
    const turn = mouseAngles(300, 0);
    turnWalker(w, turn.yaw, turn.pitch);
    assert.ok(w.yaw < -0.5, `${w.yaw}`);
  });
});
