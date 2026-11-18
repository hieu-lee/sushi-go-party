import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LOOK_DOWN, LOOK_UP, mouseTurn, sharedLook, swipeTurn, turned } from './look';

const ahead = { yaw: 0, pitch: 0 };
const close = (actual: number, expected: number): void => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

describe('mouseTurn', () => {
  it('looks right and down as the mouse moves right and down', () => {
    const look = mouseTurn(ahead, 100, 50);
    close(look.yaw, -0.24);
    close(look.pitch, -0.12);
  });

  it('looks left and up as the mouse moves left and up', () => {
    const look = mouseTurn(ahead, -100, -50);
    close(look.yaw, 0.24);
    close(look.pitch, 0.12);
  });
});

describe('swipeTurn', () => {
  it('drags the room with the finger', () => {
    const look = swipeTurn(ahead, 100, 100, 1000);
    close(look.yaw, 0.28);
    close(look.pitch, 0.28);
  });

  it('turns further per pixel on a narrow screen', () => {
    close(swipeTurn(ahead, 100, 0, 500).yaw, 0.56);
  });
});

describe('turned', () => {
  it('stops tilting at the up and down limits', () => {
    assert.equal(turned(ahead, 0, 5).pitch, LOOK_UP);
    assert.equal(turned(ahead, 0, -5).pitch, -LOOK_DOWN);
  });

  it('turns all the way round, keeping the yaw within half a turn either side', () => {
    close(turned({ yaw: 3, pitch: 0 }, 0.5, 0).yaw, 3.5 - 2 * Math.PI);
    close(turned({ yaw: -3, pitch: 0 }, -0.5, 0).yaw, 2 * Math.PI - 3.5);
    close(turned(ahead, 2 * Math.PI, 0).yaw, 0);
  });
});

describe('sharedLook', () => {
  it('tells the table only that the seat looks at its own tray, not which dish', () => {
    assert.deepEqual(sharedLook({ yaw: 0.21, pitch: -0.13 }, true), { yaw: 0, pitch: 0 });
    assert.deepEqual(sharedLook({ yaw: -0.33, pitch: 0.07 }, true), { yaw: 0, pitch: 0 });
  });

  it('shares a look elsewhere rounded to 0.05 rad, within the limits', () => {
    const left = sharedLook({ yaw: 1.234, pitch: 0.311 }, false);
    close(left.yaw, 1.25);
    close(left.pitch, 0.3);
    const near = sharedLook({ yaw: 0.21, pitch: -0.13 }, false);
    close(near.yaw, 0.2);
    close(near.pitch, -0.15);
    const up = sharedLook({ yaw: 0.1, pitch: 0.42 }, false);
    close(up.yaw, 0.1);
    close(up.pitch, 0.4);
    const behind = sharedLook({ yaw: -3.14, pitch: LOOK_UP }, false);
    close(behind.yaw, -Math.PI);
    close(behind.pitch, LOOK_UP);
  });
});
