/** First-person look from a seat: pointer-lock mouse movement or a swipe turns the view. */

/** How far the view tilts from the seat's framing (radians): up to the lanterns, down over the own plate. */
export const LOOK_UP = 1.2;
export const LOOK_DOWN = 0.6;
/** Radians per pixel of locked mouse movement. */
export const MOUSE_TURN = 0.0024;
/** Radians per pixel of a swipe at 1000 px of screen width; narrower screens turn more per pixel. */
export const SWIPE_TURN = 0.0028;

export interface Look {
  /** Radians about the world's vertical axis; positive turns left. Kept within -PI..PI. */
  yaw: number;
  /** Radians about the camera's right axis; positive looks up. */
  pitch: number;
}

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

/** A swipe drags the room with the finger: swiping right turns the view left, swiping down looks up. */
export function swipeTurn(look: Look, dx: number, dy: number, width: number): Look {
  const k = (SWIPE_TURN * 1000) / Math.max(320, width);
  return turned(look, dx * k, dy * k);
}
