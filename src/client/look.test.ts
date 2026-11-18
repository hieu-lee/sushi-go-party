import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LOOK_DOWN, LOOK_UP, LOOK_YAW, lookFromCursor } from './look';

describe('lookFromCursor', () => {
  it('leaves the view alone around the centre of the window', () => {
    for (const [x, y] of [[0, 0], [0.2, -0.2], [-0.2, 0.2]] as const) {
      const look = lookFromCursor(x, y);
      assert.equal(Math.abs(look.yaw), 0);
      assert.equal(Math.abs(look.pitch), 0);
    }
  });

  it('turns right with the cursor, left with the opposite side', () => {
    assert.equal(lookFromCursor(1, 0).yaw, -LOOK_YAW);
    assert.equal(lookFromCursor(-1, 0).yaw, LOOK_YAW);
  });

  it('looks up with the cursor and down with less range', () => {
    assert.equal(lookFromCursor(0, 1).pitch, LOOK_UP);
    assert.equal(lookFromCursor(0, -1).pitch, -LOOK_DOWN);
  });

  it('grows smoothly past the dead zone and stops at the window edge', () => {
    const a = lookFromCursor(0.5, 0).yaw, b = lookFromCursor(0.8, 0).yaw;
    assert.ok(a < 0 && b < a && b > -LOOK_YAW);
    assert.equal(lookFromCursor(5, 0).yaw, -LOOK_YAW);
  });
});
