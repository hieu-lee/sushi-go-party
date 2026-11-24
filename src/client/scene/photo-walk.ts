/**
 * Photo mode's walker: a first-person body that strolls the restaurant floor. Pure state and math (no three.js scene,
 * no DOM), so the movement and collision rules are testable; scene.ts places the camera at the walker's eye.
 *
 * Heading follows look.ts: yaw 0 faces the back wall (-z) and turning left is positive; pitch up is positive.
 */
import { MOUSE_TURN, swipeScale } from './look';
import { BACK_Z, BELT_HALF, BELT_R, COUNTER_OUTER, FLOOR_Y, FRONT_Z } from './restaurant';

/** Eye height: a standing guest, a little over the shoji sills. */
export const EYE_Y = FLOOR_Y + 4.2;
export const WALK_SPEED = 4;
export const RUN_SPEED = 8.5;
/** How fast the walker's velocity follows the keys (1/s): a stroll eases in and out rather than snapping. */
const ACCEL = 9;
/** Body radius against furniture and walls. */
export const BODY_R = 0.45;
export const PHOTO_PITCH = 1.15;
/** The walk starts looking no steeper than this up or down. */
export const PHOTO_START_PITCH = 0.3;
/** Vertical field of view while walking (the landing's is 50 to 60), and seconds the camera takes to settle into it. */
export const PHOTO_FOV = 58;
export const PHOTO_GLIDE_S = 1.1;
/** Longest step integrated at once, so a hitch never carries the walker through a thin obstacle. */
export const MAX_STEP = 0.05;

export const WALK_BOUNDS = {
  minX: -12.2,
  maxX: 12.2,
  minZ: BACK_Z + 1.5,
  maxZ: FRONT_Z - 0.7,
} as const;

export type Collider =
  /** A stadium: every point within `r` of the segment a-b (the serving counter around the belt). */
  | { kind: 'capsule'; ax: number; az: number; bx: number; bz: number; r: number }
  | { kind: 'circle'; x: number; z: number; r: number }
  | { kind: 'rect'; x0: number; x1: number; z0: number; z1: number };

/** What stands on the floor (plan view), measured from room.ts and props.ts. The back bar is behind WALK_BOUNDS.minZ. */
export const COLLIDERS: readonly Collider[] = [
  { kind: 'capsule', ax: -BELT_HALF, az: 0, bx: BELT_HALF, bz: 0, r: BELT_R + COUNTER_OUTER },
  // Dining tables with their chairs.
  { kind: 'rect', x0: -11.1, x1: -7.7, z0: 11.5, z1: 15.3 },
  { kind: 'rect', x0: -6.05, x1: -3.75, z0: 10.6, z1: 14.4 },
  { kind: 'rect', x0: 3.75, x1: 6.05, z0: 10.6, z1: 14.4 },
  // Register counter, umbrella stand, bench and the tree by the door.
  { kind: 'rect', x0: 2.4, x1: 5.0, z0: 15.7, z1: 17 },
  { kind: 'circle', x: -2.95, z: 16.4, r: 0.5 },
  { kind: 'rect', x0: -6.9, x1: -3.3, z0: 15.8, z1: 17 },
  { kind: 'circle', x: 6.65, z: 16.25, r: 1 },
  // Raised tatami room in the front right corner.
  { kind: 'rect', x0: 7.65, x1: 13, z0: 11.1, z1: 17 },
  // Bamboo planters.
  { kind: 'circle', x: 12.1, z: -10.3, r: 1 },
  { kind: 'circle', x: -11.6, z: 5.5, r: 0.9 },
  { kind: 'circle', x: -11.9, z: 15.4, r: 0.9 },
];

export interface Walker {
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  pitch: number;
}

/** Held movement: `forward` and `strafe` run -1..1 (strafe right is positive), `run` is the sprint key. */
export interface WalkInput {
  forward: number;
  strafe: number;
  run: boolean;
}

export const NO_INPUT: Readonly<WalkInput> = { forward: 0, strafe: 0, run: false };

export function makeWalker(x: number, z: number, yaw: number, pitch: number): Walker {
  const spot = settled(x, z);
  return { x: spot.x, z: spot.z, vx: 0, vz: 0, yaw, pitch: clampPitch(pitch) };
}

export const clampPitch = (pitch: number): number => Math.min(PHOTO_PITCH, Math.max(-PHOTO_PITCH, pitch));

/** The nearest legal floor spot to (x, z). */
export function settled(x: number, z: number): { x: number; z: number } {
  const p = { x, z };
  // Pushing out of one obstacle can nudge into a neighbour: a few passes settle any arrangement this room has.
  for (let pass = 0; pass < 4; pass += 1) {
    clampToBounds(p);
    let moved = false;
    for (const c of COLLIDERS) moved = pushOut(p, c) || moved;
    if (!moved) break;
  }
  clampToBounds(p);
  return p;
}

function clampToBounds(p: { x: number; z: number }): void {
  p.x = Math.min(WALK_BOUNDS.maxX, Math.max(WALK_BOUNDS.minX, p.x));
  p.z = Math.min(WALK_BOUNDS.maxZ, Math.max(WALK_BOUNDS.minZ, p.z));
}

/** Moves `p` out of `c` (padded by the body's radius); whether it had to. */
function pushOut(p: { x: number; z: number }, c: Collider): boolean {
  let cx: number, cz: number, r: number;
  if (c.kind === 'rect') {
    cx = Math.min(c.x1, Math.max(c.x0, p.x));
    cz = Math.min(c.z1, Math.max(c.z0, p.z));
    r = BODY_R;
    if (cx === p.x && cz === p.z) {
      // Inside the rectangle: leave by the nearest side.
      const exits = [
        [p.x - c.x0, -1, 0],
        [c.x1 - p.x, 1, 0],
        [p.z - c.z0, 0, -1],
        [c.z1 - p.z, 0, 1],
      ] as const;
      const [depth, dx, dz] = exits.reduce((best, e) => (e[0] < best[0] ? e : best));
      p.x += dx * (depth + r);
      p.z += dz * (depth + r);
      return true;
    }
  } else if (c.kind === 'circle') {
    cx = c.x;
    cz = c.z;
    r = c.r + BODY_R;
  } else {
    const abx = c.bx - c.ax, abz = c.bz - c.az;
    const t = Math.min(1, Math.max(0, ((p.x - c.ax) * abx + (p.z - c.az) * abz) / (abx * abx + abz * abz)));
    cx = c.ax + abx * t;
    cz = c.az + abz * t;
    r = c.r + BODY_R;
  }
  const dx = p.x - cx, dz = p.z - cz;
  const dist = Math.hypot(dx, dz);
  if (dist >= r) return false;
  // Exactly on the centre (a capsule's axis): any way out will do.
  const nx = dist > 1e-6 ? dx / dist : 0, nz = dist > 1e-6 ? dz / dist : 1;
  p.x = cx + nx * r;
  p.z = cz + nz * r;
  return true;
}

/**
 * Advance the walker by `dt` seconds with the movement held in `input`. Obstacles push the body out along their
 * surface, so walking into one slides along it instead of stopping dead.
 */
export function stepWalker(w: Walker, input: Readonly<WalkInput>, dt: number): void {
  let left = Math.max(0, dt);
  while (left > 0) {
    const h = Math.min(left, MAX_STEP);
    left -= h;
    // Heading's forward is (-sin yaw, -cos yaw); right is (cos yaw, -sin yaw).
    const sin = Math.sin(w.yaw), cos = Math.cos(w.yaw);
    let mx = -sin * input.forward + cos * input.strafe;
    let mz = -cos * input.forward - sin * input.strafe;
    // Diagonals are no faster than straight lines; a half-pushed stick walks slower.
    const len = Math.hypot(mx, mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
    }
    const speed = input.run ? RUN_SPEED : WALK_SPEED;
    const follow = 1 - Math.exp(-ACCEL * h);
    w.vx += (mx * speed - w.vx) * follow;
    w.vz += (mz * speed - w.vz) * follow;
    w.x += w.vx * h;
    w.z += w.vz * h;
    const before = { x: w.x, z: w.z };
    const spot = settled(w.x, w.z);
    w.x = spot.x;
    w.z = spot.z;
    // What a wall took away of the velocity is gone: no pressing against it, and no lunge when the stick is let go.
    if (spot.x !== before.x || spot.z !== before.z) {
      const nx = spot.x - before.x, nz = spot.z - before.z;
      const n = Math.hypot(nx, nz);
      const into = (w.vx * nx + w.vz * nz) / n;
      if (into < 0) {
        w.vx -= (into * nx) / n;
        w.vz -= (into * nz) / n;
      }
    }
  }
}

/** Whether the walker is still moving noticeably (the scene keeps drawing frames while it is). */
export function isMoving(w: Readonly<Walker>): boolean {
  return Math.abs(w.vx) > 1e-3 || Math.abs(w.vz) > 1e-3;
}

/** The turn a locked mouse moving (dx, dy) pixels makes: moving right looks right, moving down looks down. */
export function mouseAngles(dx: number, dy: number): { yaw: number; pitch: number } {
  return { yaw: -dx * MOUSE_TURN, pitch: -dy * MOUSE_TURN };
}

/** The turn a drag of (dx, dy) pixels on a screen `width` wide makes: it pulls the room along, so right turns the view left. */
export function dragAngles(dx: number, dy: number, width: number): { yaw: number; pitch: number } {
  const k = swipeScale(width);
  return { yaw: dx * k, pitch: dy * k };
}

/** Turns the view by `yaw` radians (positive: left) and `pitch` radians (positive: up), all the way round sideways. */
export function turnWalker(w: Walker, yaw: number, pitch: number): void {
  w.yaw += yaw;
  w.yaw -= 2 * Math.PI * Math.round(w.yaw / (2 * Math.PI));
  w.pitch = clampPitch(w.pitch + pitch);
}
