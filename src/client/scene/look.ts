/** First-person look from a seat: pointer-lock mouse movement or a swipe turns the view. */
import { LOOK_DOWN, LOOK_UP, type Look, type SeatLook } from '../../shared/avatars';

export { LOOK_DOWN, LOOK_UP, type Look };

export const sameLook = (a: SeatLook, b: SeatLook): boolean =>
  a.yaw === b.yaw && a.pitch === b.pitch && a.at === b.at;

/** Radians per pixel of locked mouse movement. */
export const MOUSE_TURN = 0.0024;
/** Radians per pixel of a swipe at 1000 px of screen width; narrower screens turn more per pixel. */
const SWIPE_TURN = 0.0028;

/** `look` turned by `yaw` and `pitch` radians: all the way round sideways, tilting only as far as the limits. */
export function turned(look: Look, yaw: number, pitch: number): Look {
  const y = look.yaw + yaw;
  return {
    yaw: y - 2 * Math.PI * Math.round(y / (2 * Math.PI)),
    pitch: Math.min(LOOK_UP, Math.max(-LOOK_DOWN, look.pitch + pitch)),
  };
}

/** Locked mouse movement (pixels, as movementX/Y report it): moving right looks right, moving down looks down. */
export function mouseTurn(look: Look, dx: number, dy: number): Look {
  return turned(look, -dx * MOUSE_TURN, -dy * MOUSE_TURN);
}

/** Radians per pixel of a swipe on a screen `width` pixels wide. */
export function swipeScale(width: number): number {
  return (SWIPE_TURN * 1000) / Math.max(320, width);
}

/** A swipe drags the room with the finger: swiping right turns the view left, swiping down looks up. */
export function swipeTurn(look: Look, dx: number, dy: number, width: number): Look {
  const k = swipeScale(width);
  return turned(look, dx * k, dy * k);
}

/** Radians a shared look is rounded to: enough to see where someone looks, no finer. */
const SHARED_STEP = 0.05;

/**
 * What the table is told of `look`. With the view centre on the own tray (`onTray`) it only learns "looking at their
 * tray" (straight ahead), never which dish of a private hand the dot is on; any other look is rounded to SHARED_STEP.
 */
export function sharedLook(look: Look, onTray: boolean): Look {
  if (onTray) return { yaw: 0, pitch: 0 };
  // Dividing the step count (rather than multiplying by the step) gives the shortest decimal: -1.2, not -1.2000000000000002.
  const round = (v: number): number => Math.round(v / SHARED_STEP) / (1 / SHARED_STEP);
  return { yaw: Math.min(Math.PI, Math.max(-Math.PI, round(look.yaw))), pitch: Math.min(LOOK_UP, Math.max(-LOOK_DOWN, round(look.pitch))) };
}
