import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LOOK_DOWN, LOOK_UP, mouseTurn, swipeTurn, turned } from './look';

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
