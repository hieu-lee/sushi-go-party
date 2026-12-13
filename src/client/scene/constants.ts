/**
 * Shared geometric dimensions, animation timing, frame budgets, and belt-path math for the 3D sushi table.
 */
import * as THREE from 'three';
import { BELT_HALF, BELT_R, BELT_Y, COUNTER_Y, PERIMETER, PLATTER_WELL_Y } from './restaurant';

/** Conveyor tray dimensions (world units). */
export const TRAY_L = 3.2;
export const TRAY_D = 1.72;
/** Outer wall thickness of the tray's raised rim (world units) and its top above the belt. */
export const TRAY_RIM_W = 0.09;
export const TRAY_RIM_TOP = 0.205;
export const DISH_SCALE = 0.5;
export const HERO_PLATTER_HEIGHT_SCALE = 1.4;
export const HERO_WELL_Y = PLATTER_WELL_Y * HERO_PLATTER_HEIGHT_SCALE;
export const DOME_Y = BELT_Y + 0.2; // dome rim rests on the tray rim
/** Height of the tray's wooden bed above the belt. */
export const TRAY_FLOOR = 0.08;
/** Superellipse cloche plan (semi-axes and exponent) and dome profile. */
export const DOME_RX = TRAY_L / 2 - 0.035;
export const DOME_RZ = TRAY_D / 2 - 0.035;
const DOME_SE = 3.2;
export const DOME_RISE = 0.46;
export const DOME_CURVE = 0.85;
/** Clearance between a dish inside the closed tray and the cloche's inner shell. */
export const DOME_ROOM = 0.02;
/** Cross-sections from mid-height to the top where a tray dish's footprint is checked against the dome. */
export const DOME_SLICES = [0.5, 0.65, 0.8, 0.9, 0.98];
/** Woven placemat centre height and top surface. */
export const MAT_Y = COUNTER_Y + 0.012;
export const MAT_TOP = MAT_Y + 0.0125;
export const OWN_MAT_DEPTH = 1.25;
/** Offset from the chopstick rest's centre to the resting tip midpoint; y sits the tapered shafts on the saddle. */
export const STICK_TIP = new THREE.Vector3(-0.35, COUNTER_Y + 0.15, 0.05);
/** Narrowest part of the resting shafts across the saddle (rest centre at s ≈ 0.35), for fitting the saddle to them. */
export const REST_S_MIN = 0.15;
/** Clearance between the resting shafts and the saddle surface so the tapers never clip it. */
export const REST_GAP = 0.002;
/** Plan footprints (world units) used by placeOwnPlate to lay the rest, soy saucer and teacup clear of the platter. */
export const REST_HALF_X = 0.12;
export const REST_HALF_Z = 0.25;
export const SOY_R = 0.31;
export const TEA_R = 0.16;
/** Opponent dessert shelf: walnut posts rise SHELF_Y from the counter, SHELF_Z past the seat centre (behind the plate). */
export const SHELF_Y = 0.62;
export const SHELF_Z = 0.9;
/**
 * Opponent seat stool: seat base at STOOL_Y, STOOL_Z past the counter centre (out from the counter's front lip). The
 * cushion top is where the seat buddy sits; the legs run down to STOOL_FLOOR (embedded a hair into the floor plane).
 */
export const STOOL_Y = 0.45;
export const STOOL_Z = 2.3;
export const CUSHION_TOP = STOOL_Y + 0.18;
export const STOOL_FLOOR = -1.62;
/** Kaiten plate scale on a tray dish, the plate well height at that scale, and the food scale inside it. */
export const KAITEN_SCALE = 1.75;
export const KAITEN_WELL = 0.03 * KAITEN_SCALE;
export const KAITEN_FOOD = 0.92;
/** Radius of a tray dish's plate foot (holder units), to fit the whole rim inside the dome. */
export const KAITEN_FOOT_R = 0.2 * KAITEN_SCALE;
/** Wasabi mound compresses to this Y scale when a nigiri sits on it, and the nigiri sinks into the paste by this much. */
export const WASABI_SQUASH = 0.82;
export const WASABI_SINK = 0.025;
/** A nigiri on wasabi stands on the paste mound at the back of the leaf, not the leaf's centre (model units, +z). */
export const WASABI_BACK = 0.18;
/**
 * Dessert boards for kept desserts (public across rounds): emerald lacquer beside the own platter, slim hinoki behind
 * each opponent's platter. Width is fixed (columns); depth grows with the row count as desserts accumulate.
 * Sizes, top height and the largest dessert scale on them.
 */
export const DESSERT_BOARD = { width: 0.5, depth: 0.54, height: 0.035 };
export const SEAT_BOARD = { width: 1.5, depth: 0.28, height: 0.025 };
export const OWN_KEPT_BASE = 0.42;
export const SEAT_KEPT_BASE = 0.26;
/** Own grid slot pitch (x, z). */
export const SLOT_X = 0.56;
export const SLOT_Z = 0.6;
/** Chopstick choreography: lifts, clearances (world units) and durations (seconds). */
export const HOLD_LIFT = 0.2;
export const REACH_CLEAR = 0.26;
export const CARRY_CLEAR = 0.42;
export const CARRY = 0.95;
/** The hand holding the sticks, in camera space: right, up and forward of the camera (world units). */
export const HAND_OFFSET = { x: 1.15, y: -0.95, z: 1.7 };
export const STICK_MIN_ELEVATION = 0.12;
/** Clearance (world units) between a rim grip's sticks and the lip and contents they pass over. */
export const RIM_LIP = 0.003;
/** Room (world units) a rim grip may leave between its inner tip and the vessel's inner wall (see gripPose). */
export const RIM_ROOMS = [0.003, 0.008];
/** Wall thickness of bowls and cups at the rim, model units. */
export const RIM_WALL = 0.03;
export const STICK_MAX_ELEVATION = 1.1;
/** Highest hop (world units) of the sticks on a move across the table (see updateChopsticks). */
export const STICK_HOP = 0.3;
/** Cross-sections above the grip that the sticks keep clear of: fractions of the way from the grip height to the top. */
const PROFILE_SLICES = [0, 0.03, 0.06, 0.1, 0.15, 0.22, 0.3, 0.4, 0.55, 0.7, 0.85, 1];
/** Cross-sections below the grip, as fractions of the model's height (about 4-20 mm on a tray dish). */
const PROFILE_BELOW = [0.025, 0.05, 0.075, 0.1, 0.125, 0.15];
/**
 * How far (world units, matrix entries) the inputs of a held grip may drift before it is computed again (see heldGrip):
 * a seated camera eases into place for seconds by ever smaller steps. A thousandth of what float32, which draws the
 * sticks, resolves at these distances (about 1e-6), so the reused pose draws the same.
 */
export const GRIP_STILL = 1e-9;

/** Heights (fractions of the model) a dish gripped at `at` is sliced at (see gripPose): PROFILE_SLICES, then PROFILE_BELOW. */
export const gripSlices = (at: number): number[] => [
  ...PROFILE_SLICES.map((k) => at + (0.98 - at) * k),
  ...PROFILE_BELOW.map((k) => Math.max(0.005, at - k)),
];

/**
 * Whether three's renderer state for a material (untyped in @types/three) says its program is linked. Without the
 * parallel-compile extension, or once the context is lost or the material disposed, there is nothing to wait for.
 */
export function programLinked(state: unknown): boolean {
  const program = (state as { currentProgram?: { isReady?: () => boolean | null } } | undefined)?.currentProgram;
  return program?.isReady?.() !== false;
}

/** three numbers materials in the order they are made (`id`, which @types/three leaves out); its draw order uses it. */
export const materialId = (material: THREE.Material): number => (material as THREE.Material & { readonly id: number }).id;

export const DOME_OPEN = 0.85;
export const DOME_CLOSE = 0.45;
/** Tray effects (steam, ripples) exist only while the cloche is lifted at least this far and staying up. */
export const DOME_FX_OPEN = 0.5;
/** Beats run this much faster with reduced motion; the queue never trails the game by more than MAX_LAG seconds. */
export const REDUCED_SPEED = 10;
export const MAX_LAG = 4;
export const MAX_DT = 0.25;
/**
 * Frame budgets judge the renderer by the browser's refreshes (see timeRefresh), as render cost itself cannot be read
 * (the GPU works asynchronously). Ambient-only frames (lantern sway) stop once AMBIENT_PATIENCE refreshes in a row came
 * slower than this (seconds): a renderer that falls that far behind the 60 fps cap is short of time for the UI, while a
 * single stall (a collection, a dragged window) stops nothing.
 */
export const AMBIENT_BUDGET = 1 / 24;
export const AMBIENT_PATIENCE = 15;
/**
 * Refresh interval (seconds) above which the high tier sheds post effects, measured over POST_PATIENCE refreshes. Under 24 fps:
 * well below the cap, which (as a power saver or display at 30 Hz) must not count as a slow renderer.
 */
export const POST_BUDGET = 1 / 24;
export const POST_PATIENCE = 12;
/** Ambient motion rests this long (ms) after anything last asked for a frame or the player last moved (see ambientRuns). */
export const AMBIENT_REST = 60_000;
/** Height of the bottom dock (seat bar and action) that the own plate must stay above, in CSS pixels. */
export const DOCK_PX = 128;
/** Pixels a press travels before it turns the view instead of picking. */
export const DRAG_SLOP = 8;
/** Right after locking, mouse movement beyond this (pixels per event) is a browser glitch, not the player. */
export const MAX_MOUSE_STEP = 300;
export const LOCK_SETTLE_MS = 150;

export const AXIS_X = new THREE.Vector3(1, 0, 0);
export const AXIS_Y = new THREE.Vector3(0, 1, 0);
/** The centre of the view in normalised device coordinates (where the look dot sits). */
export const SCREEN_CENTRE = new THREE.Vector2(0, 0);
/** A view centred within this angle (radians) of an opponent's buddy is looking at that player. */
export const GAZE_CONE = 0.2;
/** The own tray's extent in its own frame, with room for the dome and a lifted dish: the view centre there is private. */
export const TRAY_PRIVATE = new THREE.Box3(
  new THREE.Vector3(-TRAY_L / 2 - 0.3, -0.3, -TRAY_D / 2 - 0.3),
  new THREE.Vector3(TRAY_L / 2 + 0.3, DOME_Y + DOME_RISE + 0.5, TRAY_D / 2 + 0.3),
);

export interface PathPoint {
  x: number;
  z: number;
  /** Outward unit normal (away from the oval centre). */
  nx: number;
  nz: number;
  /** Yaw that aligns local +x with the travel direction (increasing s). */
  yaw: number;
}

function writePathPoint(
  out: PathPoint | undefined,
  x: number,
  z: number,
  nx: number,
  nz: number,
  tx: number,
  tz: number,
): PathPoint {
  const yaw = -Math.atan2(tz, tx);
  if (out) {
    out.x = x;
    out.z = z;
    out.nx = nx;
    out.nz = nz;
    out.yaw = yaw;
    return out;
  }
  return { x, z, nx, nz, yaw };
}

/** Point on the belt centre line. s = 0 is the near-centre seat; s grows towards +x along the near side. */
export function pathAt(sIn: number, offset = 0, out?: PathPoint): PathPoint {
  let s = ((sIn % PERIMETER) + PERIMETER) % PERIMETER;
  const r = BELT_R + offset;
  const arc = Math.PI * BELT_R;
  if (s < BELT_HALF) return writePathPoint(out, s, r, 0, 1, 1, 0);
  s -= BELT_HALF;
  if (s < arc) {
    const a = s / BELT_R; // 0..PI, from +z through +x to -z
    const nx = Math.sin(a), nz = Math.cos(a);
    return writePathPoint(out, BELT_HALF + nx * r, nz * r, nx, nz, nz, -nx);
  }
  s -= arc;
  if (s < 2 * BELT_HALF) return writePathPoint(out, BELT_HALF - s, -r, 0, -1, -1, 0);
  s -= 2 * BELT_HALF;
  if (s < arc) {
    const a = s / BELT_R;
    const nx = -Math.sin(a), nz = -Math.cos(a);
    return writePathPoint(out, -BELT_HALF + nx * r, nz * r, nx, nz, -nz, nx);
  }
  s -= arc;
  return writePathPoint(out, -BELT_HALF + s, r, 0, 1, 1, 0);
}

/** Superellipse plan used by the dome so it covers the rectangular tray corners without poking through. */
export function domePlan(x: number, z: number, rx: number, rz: number): [number, number] {
  const a = Math.atan2(z, x);
  const k = Math.pow(Math.pow(Math.abs(Math.cos(a)), DOME_SE) + Math.pow(Math.abs(Math.sin(a)), DOME_SE), -1 / DOME_SE);
  return [x * k * rx, z * k * rz];
}

/** Height of the closed cloche's shell above the tray floor at tray point (x, z). */
export function domeHeight(x: number, z: number): number {
  const rho = Math.pow(Math.pow(Math.abs(x / DOME_RX), DOME_SE) + Math.pow(Math.abs(z / DOME_RZ), DOME_SE), 1 / DOME_SE);
  const rim = DOME_Y - BELT_Y - TRAY_FLOOR + 0.02;
  return rho >= 1 ? rim : rim + DOME_RISE * Math.pow(1 - rho * rho, DOME_CURVE / 2);
}
