/** Mouse look from a seat: where the cursor sits in the window decides where the player faces. */

/** Furthest the view turns (radians): sideways to the neighbours and across the belt, up to the lanterns, down to the plate. */
export const LOOK_YAW = 1.9;
export const LOOK_UP = 0.75;
export const LOOK_DOWN = 0.22;
/** Share of each half-window around the centre where the cursor leaves the view alone (so dishes there can be picked). */
const DEAD_ZONE = 0.22;

export interface Look {
  /** Radians about the world's vertical axis; positive turns left. */
  yaw: number;
  /** Radians about the camera's right axis; positive looks up. */
  pitch: number;
}

const shape = (n: number): number => {
  const v = Math.min(1, Math.max(-1, n));
  const m = Math.max(0, Math.abs(v) - DEAD_ZONE) / (1 - DEAD_ZONE);
  return Math.sign(v) * m * m * (3 - 2 * m);
};

/** Cursor in normalised window coordinates (x right, y up, both -1..1) to the view it asks for. */
export function lookFromCursor(x: number, y: number): Look {
  const sy = shape(y);
  return { yaw: -shape(x) * LOOK_YAW, pitch: sy * (sy > 0 ? LOOK_UP : LOOK_DOWN) };
}
