/**
 * Seated-POV kaiten sushi restaurant behind the DOM UI.
 *
 * Layout: an oval conveyor carries one rectangular tray per seat. The local player's tray stops in front of the
 * camera under a ceramic dome; every other tray stays domed (hidden information never reaches this module anyway).
 * Passing a hand = the belt advancing one seat to the left. Played dishes sit on a long ceramic plate on the counter
 * in front of each seat. With no players the scene is an idle hero shot: a plated sushi set, domed trays circling.
 *
 * Public API (see SushiScene): setHand, setPlates, setCovered, setEnabled, setSelected, setMenuOpen, resize, dispose.
 * Kept desserts (public) wait on a small lacquer board per seat for the whole game.
 *
 * Choreography runs on one queue of timed beats (see Step). Beats never gate the game: the queue speeds up when it
 * falls behind the authoritative state, and every beat must tolerate being completed in a single frame.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DISHES, isDishKey } from '../game/catalog';
import { createFood, disposeFoodResources, foodBounds, foodOutlines, normalizeFoodKey, OUTLINE_STEPS, releaseFood, type FoodOptions, type FoodOutline } from './food';
import { AVATAR_LOOKS } from './avatars';
import { DEFAULT_AVATAR, type Avatar, type SeatLook } from '../shared/avatars';
import { hashString } from './food-core';
import { mouseTurn, swipeTurn, type Look } from './look';
import { buddyProgramKeepers, SeatAvatar, speakerTexture } from './seat-avatar';
import { createRenderer, halfFloatTargets, pickQuality, PostChain, TONE_MAPPING, type Quality } from './post';
import { sfx, type SfxName } from './sfx';
import {
  addCaddy, addGarnish, addHotWaterTap, addOshibori, Batch, BELT_HALF, BELT_R, BELT_W, BELT_Y, buildCounter, buildLighting, buildRoom,
  canvasTex, COUNTER_INNER, COUNTER_OUTER, COUNTER_Y, CEILING_Y, createEnvironment, FRONT_Z, nightFill, PALETTE, PERIMETER, PLATTER_WELL_Y, recomputeLatheNormals, RestaurantKit, rng, seigaiha, woodGrain,
} from './restaurant';
import {
  ChopstickRig, copyPose, ease, FoodFx, HAND_GAP, lerpPose, makePose, STICK_LEN, STICK_R1, stickRadius, TIP_R1, traitsOf,
  type DishTraits, type Landing, type StickPose,
} from './scene-motion';
import { FrameGate } from './frame-gate';

export interface SceneCard {
  id: string;
  type: string;
  variant?: number;
}

export interface ScenePlayedCard extends SceneCard {
  /** What the card counts as (special order). Rendered instead of `type` when present. */
  as?: { type: string; variant?: number };
  /** Face-down (takeout box): drawn as a closed kraft takeout pail. */
  flipped?: boolean;
  /** Id of the wasabi this nigiri sits on: the nigiri is drawn on top of it. */
  onWasabi?: string;
}

export interface ScenePlayer {
  id: string;
  name: string;
  /** Seat buddy drawn on the opponent's stool (default: the default avatar). */
  avatar?: Avatar;
  played: ScenePlayedCard[];
  /**
   * Desserts kept from finished rounds (public). A card moving from `played` to here is carried to the board. Missing
   * means none (callers that only show plates).
   */
  desserts?: SceneCard[];
}

/** A seat as the scene keeps it: its own copies, desserts always present. */
type SeatPlayer = ScenePlayer & { desserts: SceneCard[] };

export interface SushiSceneOptions {
  /** Called when the player clicks the closed dome over their own tray. */
  onOpenTray?: () => void;
  /** Called when the player, looking with a locked mouse, clicks the dish they already hold up: play it. */
  onPlaySelected?: (id: string) => void;
  /** The mouse was locked to the table or let go; `byPlayer` when the player let it go (Esc, switching away). */
  onLookLock?: (locked: boolean, byPlayer: boolean) => void;
  /**
   * The player turned their view (also back to the tray when a match starts): tell the table. `at`: the opponent the
   * view is centred on, if any; `onTray`: the view centre is on the own (private) tray.
   */
  onLook?: (look: Look, at: string | null, onTray: boolean) => void;
}

/* ------------------------------------------------------------------------------------------------
 * World constants
 * ---------------------------------------------------------------------------------------------- */

const TRAY_L = 3.2;
const TRAY_D = 1.72;
/** Tray rim: band width in from the outer edge, and its top (above BELT_Y, bevel and brass fittings included). */
const TRAY_RIM_W = 0.09;
const TRAY_RIM_TOP = 0.205;
const DISH_SCALE = 0.5;
const HERO_PLATTER_HEIGHT_SCALE = 1.4;
const HERO_WELL_Y = PLATTER_WELL_Y * HERO_PLATTER_HEIGHT_SCALE;
const DOME_Y = BELT_Y + 0.2; // dome rim rests on the tray rim
/** Tray floor (where the kaiten plates stand) above BELT_Y. */
const TRAY_FLOOR = 0.08;
/** Cloche shape (see makeTray): superellipse plan half-axes and exponent, crown rise above its rim, profile exponent. */
const DOME_RX = TRAY_L / 2 - 0.035;
const DOME_RZ = TRAY_D / 2 - 0.035;
const DOME_SE = 3.2;
const DOME_RISE = 0.46;
const DOME_CURVE = 0.85;
/** Room kept between a tray dish's top and the closed cloche above it. */
const DOME_ROOM = 0.02;
/** Cross-sections near the top of a tray dish checked against the cloche (fractions of the model's height). */
const DOME_SLICES = [0.5, 0.65, 0.8, 0.9, 0.98];
/** Placemat: centre height, thickness and top. Seated plates, rest, tea and soy stand on MAT_TOP when on the mat. */
const MAT_Y = COUNTER_Y + 0.012;
const MAT_TOP = MAT_Y + 0.0125;
const OWN_MAT_DEPTH = 1.25;
/** Resting chopsticks (see placeOwnPlate/restPose): tip midpoint offset from restAt. Stick radii live in scene-motion. */
const STICK_TIP = new THREE.Vector3(-0.35, COUNTER_Y + 0.15, 0.05);
/** The rest never slides closer than this to the stick points. */
const REST_S_MIN = 0.15;
/** Clearance left between the ceramic rest and the resting sticks. */
const REST_GAP = 0.002;
/** Conservative half extents (x, z) of the ceramic rest once turned to cross the sticks. */
const REST_HALF_X = 0.12, REST_HALF_Z = 0.25;
const SOY_R = 0.31, TEA_R = 0.16;
/** Opponent dessert shelf on its stand: top height above the counter and seat-space depth. */
const SHELF_Y = 0.62, SHELF_Z = 0.9;
/**
 * Opponent bar stool: seat centre (seat space) and the top of its cushion, where the seat buddy sits, high enough for
 * the buddy to show over the counter from across the restaurant. Its legs stand on the floor (STOOL_FLOOR).
 */
const STOOL_Y = 0.45, STOOL_Z = 2.3, CUSHION_TOP = STOOL_Y + 0.18, STOOL_FLOOR = -1.62;
/** Kaiten plate in the tray: its scale, the well height (holder units) and the food scale on it. */
const KAITEN_SCALE = 1.75;
const KAITEN_WELL = 0.03 * KAITEN_SCALE;
const KAITEN_FOOD = 0.92;
/** Outer radius of the kaiten plate's foot ring (holder units): what it stands on. */
const KAITEN_FOOT_R = 0.2 * KAITEN_SCALE;
/** A nigiri presses its wasabi mound down to this height and sinks this far (model units) into it. */
const WASABI_SQUASH = 0.82;
const WASABI_SINK = 0.025;
/** How far back on its wasabi a nigiri sits (fraction of the wasabi's depth). */
const WASABI_BACK = 0.18;
/**
 * Kept-dessert trays. Own: a lacquer tray filling the leftmost column of the own platter (one slot wide, as deep as the
 * dish grid) while desserts are kept. Opponents: a walnut shelf on a stand behind the platter, above domes and dishes.
 * Sizes, top height and the largest dessert scale on them.
 */
const DESSERT_BOARD = { width: 0.5, depth: 0.54, height: 0.035 };
const SEAT_BOARD = { width: 1.5, depth: 0.28, height: 0.025 };
const OWN_KEPT_BASE = 0.42;
const SEAT_KEPT_BASE = 0.26;
/** Own grid slot pitch (x, z). */
const SLOT_X = 0.56, SLOT_Z = 0.6;
/** Chopstick choreography: lifts, clearances (world units) and durations (seconds). */
const HOLD_LIFT = 0.2;
const REACH_CLEAR = 0.26;
const CARRY_CLEAR = 0.42;
const CARRY = 0.95;
/** The hand holding the sticks, in camera space: right, up and forward of the camera (world units). */
const HAND_OFFSET = { x: 1.15, y: -0.95, z: 1.7 };
const STICK_MIN_ELEVATION = 0.12;
/** Clearance (world units) between a rim grip's sticks and the lip and contents they pass over. */
const RIM_LIP = 0.003;
/** Room (world units) a rim grip may leave between its inner tip and the vessel's inner wall (see gripPose). */
const RIM_ROOMS = [0.003, 0.008];
/** Wall thickness of bowls and cups at the rim, model units. */
const RIM_WALL = 0.03;
const STICK_MAX_ELEVATION = 1.1;
/** Highest hop (world units) of the sticks on a move across the table (see updateChopsticks). */
const STICK_HOP = 0.3;
/** Cross-sections above the grip that the sticks keep clear of: fractions of the way from the grip height to the top. */
const PROFILE_SLICES = [0, 0.03, 0.06, 0.1, 0.15, 0.22, 0.3, 0.4, 0.55, 0.7, 0.85, 1];
/** Cross-sections below the grip, as fractions of the model's height (about 4-20 mm on a tray dish). */
const PROFILE_BELOW = [0.025, 0.05, 0.075, 0.1, 0.125, 0.15];
/**
 * How far (world units, matrix entries) the inputs of a held grip may drift before it is computed again (see heldGrip):
 * a seated camera eases into place for seconds by ever smaller steps. A thousandth of what float32, which draws the
 * sticks, resolves at these distances (about 1e-6), so the reused pose draws the same.
 */
const GRIP_STILL = 1e-9;
/** Heights (fractions of the model) a dish gripped at `at` is sliced at (see gripPose): PROFILE_SLICES, then PROFILE_BELOW. */
const gripSlices = (at: number): number[] => [...PROFILE_SLICES.map((k) => at + (0.98 - at) * k), ...PROFILE_BELOW.map((k) => Math.max(0.005, at - k))];

/**
 * Whether three's renderer state for a material (untyped in @types/three) says its program is linked. Without the
 * parallel-compile extension, or once the context is lost or the material disposed, there is nothing to wait for.
 */
function programLinked(state: unknown): boolean {
  const program = (state as { currentProgram?: { isReady?: () => boolean | null } } | undefined)?.currentProgram;
  return program?.isReady?.() !== false;
}
/** three numbers materials in the order they are made (`id`, which @types/three leaves out); its draw order uses it. */
const materialId = (material: THREE.Material): number => (material as THREE.Material & { readonly id: number }).id;
const DOME_OPEN = 0.85;
const DOME_CLOSE = 0.45;
/** Tray effects (steam, ripples) exist only while the cloche is lifted at least this far and staying up. */
const DOME_FX_OPEN = 0.5;
/** Beats run this much faster with reduced motion; the queue never trails the game by more than MAX_LAG seconds. */
const REDUCED_SPEED = 10;
const MAX_LAG = 4;
const MAX_DT = 0.25;
/**
 * Frame budgets judge the renderer by the browser's refreshes (see timeRefresh), as render cost itself cannot be read
 * (the GPU works asynchronously). Ambient-only frames (lantern sway) stop once AMBIENT_PATIENCE refreshes in a row came
 * slower than this (seconds): a renderer that falls that far behind the 30 fps cap is short of time for the UI, while a
 * single stall (a collection, a dragged window) stops nothing.
 */
const AMBIENT_BUDGET = 1 / 24;
const AMBIENT_PATIENCE = 15;
/**
 * Refresh interval (seconds) above which the high tier sheds post effects, one per POST_PATIENCE slow refreshes. Under 24 fps:
 * well below the cap, which (as a display or power saver at 30 Hz) must not count as a slow renderer.
 */
const POST_BUDGET = 1 / 24;
const POST_PATIENCE = 40;
/** Ambient motion rests this long (ms) after anything last asked for a frame or the player last moved (see ambientRuns). */
const AMBIENT_REST = 60_000;
/** Height of the bottom dock (seat bar and action) that the own plate must stay above, in CSS pixels. */
const DOCK_PX = 128;
/** Pixels a press travels before it turns the view instead of picking. */
const DRAG_SLOP = 8;
/** Right after locking, mouse movement beyond this (pixels per event) is a browser glitch, not the player. */
const MAX_MOUSE_STEP = 300;
const LOCK_SETTLE_MS = 150;

interface PathPoint {
  x: number;
  z: number;
  /** Outward unit normal (away from the oval centre). */
  nx: number;
  nz: number;
  /** Yaw that aligns local +x with the travel direction (increasing s). */
  yaw: number;
}

/** Point on the belt centre line. s = 0 is the near-centre seat; s grows towards +x along the near side. */
function pathAt(sIn: number, offset = 0): PathPoint {
  let s = ((sIn % PERIMETER) + PERIMETER) % PERIMETER;
  const r = BELT_R + offset;
  const arc = Math.PI * BELT_R;
  const make = (x: number, z: number, nx: number, nz: number, tx: number, tz: number): PathPoint => ({ x, z, nx, nz, yaw: -Math.atan2(tz, tx) });
  if (s < BELT_HALF) return make(s, r, 0, 1, 1, 0);
  s -= BELT_HALF;
  if (s < arc) {
    const a = s / BELT_R; // 0..PI, from +z through +x to -z
    const nx = Math.sin(a), nz = Math.cos(a);
    return make(BELT_HALF + nx * r, nz * r, nx, nz, nz, -nx);
  }
  s -= arc;
  if (s < 2 * BELT_HALF) return make(BELT_HALF - s, -r, 0, -1, -1, 0);
  s -= 2 * BELT_HALF;
  if (s < arc) {
    const a = s / BELT_R;
    const nx = -Math.sin(a), nz = -Math.cos(a);
    return make(-BELT_HALF + nx * r, nz * r, nx, nz, -nz, nx);
  }
  s -= arc;
  return make(-BELT_HALF + s, r, 0, 1, 1, 0);
}

/* ------------------------------------------------------------------------------------------------
 * Small helpers
 * ---------------------------------------------------------------------------------------------- */

const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
/** The centre of the view in normalised device coordinates (where the look dot sits). */
const SCREEN_CENTRE = new THREE.Vector2(0, 0);
/** A view centred within this angle (radians) of an opponent's buddy is looking at that player. */
const GAZE_CONE = 0.2;
/** The own tray's extent in its own frame, with room for the dome and a lifted dish: the view centre there is private. */
const TRAY_PRIVATE = new THREE.Box3(new THREE.Vector3(-TRAY_L / 2 - 0.3, -0.3, -TRAY_D / 2 - 0.3), new THREE.Vector3(TRAY_L / 2 + 0.3, DOME_Y + DOME_RISE + 0.5, TRAY_D / 2 + 0.3));

const damp = (current: number, target: number, lambda: number, dt: number): number => THREE.MathUtils.damp(current, target, lambda, dt);

/* ------------------------------------------------------------------------------------------------
 * Scene objects
 * ---------------------------------------------------------------------------------------------- */

/** A flight from `from` (parent space of the dish root) to the dish slot: hops, kept desserts, dishes not from the tray. */
interface Flight {
  from: THREE.Vector3;
  t: number;
  duration: number;
  /** Peak height above the straight path. */
  arc: number;
  /** Seconds to wait before taking off (staggered hops). */
  delay: number;
  /** Scale at take-off relative to the dish's resting scale (a dessert shrinking from plate to board). */
  fromScale: number;
}

/**
 * One dish on a tray, plate or dessert board. `root` sits at the slot on the supporting surface (its y is the surface
 * height in the parent); `holder` carries the dish scale (base × pop-in); `food` is the model, resting on the surface
 * by its exact lowest point (`bounds.min.y`), lifted by the chopsticks and squashed by landings.
 */
interface Dish {
  id: string;
  /** Visual key: type:variant plus ':so' for a special-order copy. A different key means a different model. */
  key: string;
  traits: DishTraits;
  bounds: Readonly<THREE.Box3>;
  /** The recipe drawn, for measurements taken on demand (grip outline). */
  visual: { type: string; variant: number | undefined; detail: 'high' | 'low' };
  /** Cross-sections of the model (see foodOutlines) around and above its grip height; measured on the first grip. */
  profile: readonly Readonly<FoodOutline>[] | null;
  /** How the sticks take this dish, chosen when a grasp starts and kept until the next one (see gripPose). */
  gripPlan: GripPlan | null;
  root: THREE.Group;
  holder: THREE.Group;
  food: THREE.Group;
  plate: THREE.Object3D | null;
  proxy: THREE.Mesh | null;
  /** Holder scale at rest, and the model scale inside the holder. */
  base: number;
  model: number;
  /** food.position.y at rest (holder space): the model's lowest point touches the plate well or the slot surface. */
  restY: number;
  slot: THREE.Vector3;
  scale: number;
  scaleTarget: number;
  /** Hover "present" tilt (tray), 0..1. */
  tilt: number;
  /** Food lift above rest in holder units (held by the chopsticks). */
  lift: number;
  /** Vertical squash of a soft dish carrying another (wasabi under a nigiri). */
  squash: number;
  squashTarget: number;
  /** Seconds since the dish was set down (landing response); Infinity once settled. */
  impact: number;
  flight: Flight | null;
  /** On the plate but invisible until the carried tray model lands (transfer). */
  awaiting: boolean;
  leaving: boolean;
  /** Seconds a leaving dish waits before it shrinks (covered first, or part of a clearing ripple). */
  leaveDelay: number;
  /** Card id of the dish this one is stacked on (nigiri on wasabi). */
  restsOn: string | null;
}

interface Tray {
  root: THREE.Group;
  content: THREE.Group;
  dome: THREE.Group;
  domeOpen: number; // 0 closed .. 1 fully lifted away
  domeTarget: number;
  /** Timed lift: value at the start of the current lift and its progress 0..1. */
  domeFrom: number;
  domeT: number;
  hover: number;
  /** Steam already released for the current opening. */
  steamed: boolean;
  seat: number; // seat index the tray rests at (0 = me)
}

interface Seat {
  playerId: string;
  /** Seat index relative to the local player (0 = me), for the tray position the seat's dishes come from. */
  index: number;
  root: THREE.Group; // at counter in front of the seat, +z = towards the seat (outward)
  plate: THREE.Group;
  items: Map<string, Dish>;
  /** Kept desserts on the seat's board, persisting across rounds. */
  board: THREE.Group;
  kept: Map<string, Dish>;
  buddy: SeatAvatar;
  extras: THREE.Object3D[];
}

/**
 * A timed beat. `update` receives eased-free progress 0..1. Beats can be completed in one frame (backlog, reduced
 * motion), so `end` must leave the final state on its own. `sticks`: the beat poses the chopsticks itself.
 * `tag: 'select'` marks a superseded-on-change selection gesture.
 */
interface Step {
  duration: number;
  start?: () => void;
  update?: (t: number) => void;
  end?: () => void;
  /** A chopstick gesture: posed in updateChopsticks (after the dishes moved), easing from the pose at the beat's start. */
  sticks?: { goal: (out: StickPose) => StickPose; hold: boolean };
  tag?: 'select';
  /** Plan the concrete beats when this one is reached (from the state at that moment) and run them in its place. */
  expand?: () => Step[];
  /** Expected seconds of the planned beats, for the backlog estimate. */
  estimate?: number;
}

/** A hero mesh: the materials it wears fully there, the transparent copies it wears fading, whether it casts. */
interface HeroLook {
  mesh: THREE.Mesh;
  solid: THREE.Material | THREE.Material[];
  fading: THREE.Material | THREE.Material[];
  casts: boolean;
}

/**
 * A pinch comes in along the model's x (`alongX`) or z axis from its `sign` end; a rim grip takes the wall on `side`
 * (+1 or -1) of the line to the hand, its inner tip `room` off the inner wall.
 */
type GripPlan = { mode: 'pinch'; alongX: boolean; sign: number } | { mode: 'rim'; side: number; room: number };

interface Layout {
  target: THREE.Vector3;
  pitch: number;
  fov: number;
  dist: number;
  halfWidth: number;
  plateAt: THREE.Vector3;
  plateYaw: number;
  plateCols: number;
  /** Own platter scale in the current viewport. */
  plateScale: number;
  restAt: THREE.Vector3;
  /** Yaw of the resting chopsticks: 0 runs them along the counter edge (portrait), 0.25 angles them back (desktop). */
  restYaw: number;
}

type LandingOverlay = { top: number; formTop: number; formLeft: number };

const LANDING_SOUND: Readonly<Record<Landing, SfxName>> = { steam: 'steam', jiggle: 'jiggle', settle: 'settle', clack: 'clack' };

export class SushiScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(42, 1, 0.1, 80);
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2(-10, -10);
  private readonly clock = new THREE.Clock();
  private readonly disposers: (() => void)[] = [];
  private readonly reducedMotion: MediaQueryList;
  private readonly hidden = new THREE.MeshBasicMaterial({ visible: false });
  private readonly kit = new RestaurantKit();
  private envTarget: THREE.WebGLRenderTarget | null = null;
  /** Rendering tier, fixed for the scene's life (lights and post select shader programs). */
  private readonly quality: Quality = pickQuality();
  /**
   * Post-processing on the high tier, when the renderer can draw half floats; otherwise the scene renders straight to
   * the (then multisampled) canvas.
   */
  private readonly post: PostChain | null;
  /** Consecutive refreshes over POST_BUDGET (see timeRefresh); -1 once the post chain has nothing left to drop. */
  private slowFrames = 0;

  private raf = 0;
  private readonly gate = new FrameGate();
  private running = false;
  private disposed = false;
  private time = 0;

  // Belt
  private beltOffset = 0; // arc-length shift applied to slats and trays
  private trayShift = 0; // extra shift for trays during a pass
  private slats!: THREE.InstancedMesh;
  private readonly slatCount: number;
  private readonly trays: Tray[] = [];
  private readonly decor: { obj: THREE.Group; s: number }[] = [];

  // Players
  private players: SeatPlayer[] = [];
  private selfId = '';
  private selfIndex = 0;
  private readonly seats = new Map<string, Seat>();
  /** Latest look and talking of every seat, also for seats not built yet. */
  private readonly seatLooks = new Map<string, SeatLook>();
  /** The own look changed since it was last reported (onLook, after the camera has turned). */
  private lookDirty = false;
  private speaking = new Set<string>();
  /** Shared by every seat buddy's speaker. */
  private readonly speakerBadge = speakerTexture();
  /** Hold the buddies' shader programs for the scene's lifetime (see buddyProgramKeepers); never drawn. */
  private readonly buddyKeepers = buddyProgramKeepers(this.speakerBadge);
  /** A seat buddy is still turning towards its look (or its speaker easing): frames continue. */
  private buddiesMoving = false;
  private ownPlate!: THREE.Group;
  /**
   * What lies at the own seat, each with whether it shows only once seated (see showOwnPlate): the platter, the mat and
   * the fittings; the rest, the chopsticks, the teacup and the soy dish also show on the idle table.
   */
  private readonly ownSetting: [THREE.Object3D, boolean][] = [];
  private ownPlateMesh!: THREE.Mesh;
  private readonly ownItems = new Map<string, Dish>();
  private ownPlayedIds = new Set<string>();
  private ownBoard!: THREE.Group;
  private readonly ownKept = new Map<string, Dish>();

  // Hand
  private hand: SceneCard[] = [];
  private readonly trayDishes = new Map<string, Dish>();
  private pendingHand: SceneCard[] | null = null;
  private pendingPlates = false;
  /** setPlates was given no players (lobby, left the room) since the last syncSeats: what follows is a new match. */
  private tableCleared = false;
  private covered = true;
  private enabled = false;
  private selected: string | null = null;
  /**
   * The dish most recently selected (the pick the player plays: the UI needs a selection to play). At the reveal the
   * UI has already cleared the selection, so this tells the dish that was played from one merely still in the sticks.
   */
  private lastPick: string | null = null;
  private hovered: string | null = null;
  private domeHover = false;
  private readonly steps: Step[] = [];
  private stepT = 0;
  private stepStarted = false;
  /** Card ids whose tray model is (or will be) carried to the own plate by a queued transfer. */
  private readonly transferring = new Set<string>();
  /** Food models in flight between the tray and the plate, owned by their transfer beat. */
  private readonly carried = new Set<THREE.Object3D>();

  // Chopsticks
  private sticks!: ChopstickRig;
  private readonly stickPose = makePose();
  private readonly stickFrom = makePose();
  private readonly stickGoal = makePose();
  /** Tray dish the chopsticks are holding up (selection), if any. */
  private heldId: string | null = null;
  /** Resting chopsticks: tip-midpoint anchor (see STICK_TIP) and direction tip → hand end, set by placeOwnPlate. */
  private readonly restAt = new THREE.Vector3();
  private readonly restDir = new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(0, 0.25, -Math.PI / 2 + 0.02));
  private readonly fx: FoodFx;
  private heroGroup!: THREE.Group;
  private heroAmount = 1;
  private readonly heroItems: THREE.Group[] = [];
  private readonly lanterns: THREE.Object3D[] = [];
  private readonly norenStrips: THREE.Object3D[] = [];
  private readonly beckoning: THREE.Object3D[] = [];

  // Camera
  private layout!: Layout;
  private readonly camPos = new THREE.Vector3(0, 2.5, 9);
  private readonly camLook = new THREE.Vector3(0, 0, 4);
  private readonly parallax = new THREE.Vector2();
  /** Where the player looks from the seat (see look.ts). */
  private look: Look = { yaw: 0, pitch: 0 };
  /** The camera's pose before the look turn: the hand holding the sticks stays at the seat while the view turns. */
  private readonly seatCamera = new THREE.Matrix4();
  private readonly lookQ = new THREE.Quaternion();
  private readonly lookP = new THREE.Quaternion();

  /** The DOM paper menu is open over the table: nothing on it can be picked or hovered. */
  private menuOpen = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly onPick: (id: string) => void,
    private readonly options: SushiSceneOptions = {},
  ) {
    this.renderer = createRenderer(this.quality);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = TONE_MAPPING;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Redrawn only on frames where a shadow caster moved (see frame()).
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.setOpaqueSort(this.opaqueOrder);
    this.renderer.setClearColor(PALETTE.cream);
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    // No frame until the scene's programs are linked (see below): set before anything in here can request one.
    this.compiling = true;

    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.slatCount = Math.round(PERIMETER / 0.36);

    this.scene.background = new THREE.Color('#2a1c13');
    this.scene.fog = new THREE.Fog('#2a1c13', 19, 46);
    const halfFloat = halfFloatTargets(this.renderer);
    if (halfFloat) {
      this.buildEnvironment();
      this.scene.environmentIntensity = 0.25;
    } else {
      this.scene.add(nightFill());
    }
    // The environment and shadow maps live only on the GPU: a restored context needs them drawn again, or the room loses
    // its shadows and the faces turned away from the lanterns go black.
    const restore = (): void => {
      this.shadowsStale = true;
      // Like a pause: the interval up to the next frame includes the rebuild, not a measure of the renderer.
      this.loopStarted = true;
      // The old map's GPU objects died with the old context: disposing it would delete handles the new one never made.
      this.envTarget = null;
      if (halfFloat) this.buildEnvironment();
      else this.requestFrame();
    };
    this.renderer.domElement.addEventListener('webglcontextrestored', restore);
    this.disposers.push(() => this.renderer.domElement.removeEventListener('webglcontextrestored', restore));
    this.post = this.quality === 'high' && halfFloat ? new PostChain(this.renderer, this.scene, this.camera) : null;

    buildLighting(this.scene, this.quality);
    const room = buildRoom(this.scene, this.kit, (path, onLoad) => this.loadTexture(path, onLoad));
    this.lanterns.push(...room.lanterns);
    this.norenStrips.push(...room.norenStrips);
    this.beckoning.push(...room.beckoning);
    this.fx = new FoodFx(this.scene, this.camera);
    this.buildCounterAndBelt();
    this.buildOwnSeat();
    this.buildHero();
    this.rebuildTrays(6);
    this.buildDecor();

    this.bindEvents();
    // Places the camera too (the table starts idle).
    this.resize();
    copyPose(this.stickPose, this.restPose(this.stickGoal));
    // The first frame would link every program of the room in one long task (seconds on a cold shader cache), and the
    // page cannot paint its UI before that frame ends. Linking in parallel first keeps the main thread free meanwhile.
    this.compileThen(this.scene, () => {
      this.compiling = false;
      this.start();
      this.prewarm();
    }, this.post?.compile());
  }

  /** (Re)build the environment map, the room's soft bounce light and the lanterns' reflections. */
  private buildEnvironment(): void {
    this.envTarget?.dispose();
    this.envTarget = createEnvironment(this.renderer);
    this.scene.environment = this.envTarget.texture;
    this.requestFrame();
  }

  /** Waiting for the scene's first program compile: no frames yet (see start()). */
  private compiling = false;

  /**
   * Compile the materials under `root` as this scene draws them (its lights, fog and shadows select the programs), and
   * run `then` once the browser has linked them (and `alsoReady` holds: other programs started alongside, see
   * PostChain.compile), which it does in parallel (KHR_parallel_shader_compile), off the main thread. Unlike
   * renderer.compileAsync, it stops polling when the scene is disposed.
   */
  private compileThen(root: THREE.Object3D, then: () => void, alsoReady: () => boolean = () => true): void {
    // Programs depend on the target: the high tier draws the scene into the post chain's HDR target.
    this.renderer.setRenderTarget(this.post?.target ?? null);
    const pending = this.renderer.compile(root, this.camera, this.scene);
    this.renderer.setRenderTarget(null);
    const poll = (): void => {
      if (this.disposed) return;
      for (const m of pending) if (programLinked(this.renderer.properties.get(m))) pending.delete(m);
      if (pending.size > 0 || !alsoReady()) window.setTimeout(poll, 10);
      else then();
    };
    poll();
  }

  /** Work done ahead of need, one job per idle slot (see whenIdle). */
  private readonly idleJobs: (() => void)[] = [];
  private cancelIdle: (() => void) | null = null;

  /** Run `jobs` one per idle slot, after those already queued. Each is one model or one compile: tens of ms at most. */
  private whenIdle(jobs: (() => void)[]): void {
    this.idleJobs.push(...jobs);
    if (this.cancelIdle || this.idleJobs.length === 0) return;
    const run = (): void => {
      this.cancelIdle = null;
      if (this.disposed) return;
      this.idleJobs.shift()?.();
      if (this.idleJobs.length > 0) schedule();
    };
    const schedule = (): void => {
      if (typeof window.requestIdleCallback === 'function') {
        const id = window.requestIdleCallback(run, { timeout: 5000 });
        this.cancelIdle = () => window.cancelIdleCallback(id);
      } else {
        const id = window.setTimeout(run, 400);
        this.cancelIdle = () => window.clearTimeout(id);
      }
    };
    schedule();
  }

  /**
   * Build what the first seated frame needs while the landing page and the lobby idle, so sitting down does not stall:
   * the platters, every seat buddy's model, the opponents' tea cups and nigiri (every menu deals nigiri), and the seat
   * furniture; then their shader programs and the buddies' (see buddyProgramKeepers); last, the hero's fading copies.
   */
  private prewarm(): void {
    const foods: [string, number | undefined, FoodOptions][] = [
      ...Object.values(AVATAR_LOOKS).map((a): [string, number | undefined, FoodOptions] => [a.type, a.variant, { detail: 'high', bare: true }]),
      ['tea', undefined, { detail: 'low' }], ['nigiri', 1, { detail: 'low' }], ['nigiri', 2, { detail: 'low' }], ['nigiri', 3, { detail: 'low' }],
    ];
    this.whenIdle([
      () => this.kit.ownPlatter({ width: 3.1, depth: 0.8 }),
      () => this.kit.seatPlatter(),
      ...foods.map(([type, variant, options]) => () => foodBounds(type, variant, options)),
      () => {
        const staging = new THREE.Group();
        const clones = foods.map(([type, variant, options]) => createFood(type, variant, options));
        staging.add(this.makeSeatFurniture(), ...clones, ...this.buddyKeepers);
        // Clones share their templates' materials, which keep the programs; the keepers stay with the scene.
        this.compileThen(staging, () => {
          for (const clone of clones) releaseFood(clone);
          staging.clear();
        });
      },
      () => this.compileHeroFade(),
    ]);
  }

  /* ---------------------------------------------------------------------------------------------
   * Public API
   * ------------------------------------------------------------------------------------------- */

  /** Own hand (private). Changing it animates: chopsticks plate the picked dish, the belt passes trays left. */
  setHand(cards: SceneCard[]): void {
    this.pendingHand = cards.map((c) => ({ id: c.id, type: c.type, variant: c.variant }));
    this.requestFrame();
  }

  /** Public played dishes and kept desserts for every seat, in seating order. `selfId` is the local player. */
  setPlates(players: ScenePlayer[], selfId: string): void {
    const wasIdle = this.idle();
    this.players = players.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, played: p.played.map((c) => ({ ...c })), desserts: (p.desserts ?? []).map((c) => ({ id: c.id, type: c.type, variant: c.variant })) }));
    this.selfId = selfId;
    // The landing fit only applies to the idle table: measured again as soon as the table empties or fills, not when a
    // frame next notices (a game left before its first frame would otherwise keep the fit measured while seated).
    if (this.idle() !== wasIdle) this.fitLandingView();
    if (players.length === 0) this.tableCleared = true;
    this.pendingPlates = true;
    this.requestFrame();
  }

  /** Where another seat looks (its camera turn): its buddy turns to face the same way. */
  setSeatLook(id: string, look: SeatLook): void {
    this.seatLooks.set(id, { ...look });
    this.requestFrame();
  }

  /** Seats heard talking right now: a speaker pops up over their buddies. */
  setSpeaking(ids: readonly string[]): void {
    const next = new Set(ids);
    if (next.size === this.speaking.size && ids.every((id) => this.speaking.has(id))) return;
    this.speaking = next;
    for (const seat of this.seats.values()) seat.buddy.setSpeaking(next.has(seat.playerId));
    this.requestFrame();
  }

  /** Dome over the own tray: true = sealed. */
  setCovered(covered: boolean): void {
    this.covered = covered;
    // The dome follows once the queued beats are done (frame()), so it never comes down on the sticks or a pass.
    if (covered) this.setSelected(null);
    else if (this.selected !== null && this.selected !== this.heldId) this.planSelection();
    this.requestFrame();
  }

  /** Allow picking dishes from the own tray. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.hovered = null;
    this.updateCursor();
    this.requestFrame();
  }

  /** The dish the chopsticks should hold up (the player's current choice), or null. The scene also toggles it on click. */
  setSelected(id: string | null): void {
    const next = id !== null && this.trayDishes.has(id) ? id : null;
    if (next === this.selected) return;
    this.selected = next;
    if (next !== null) this.lastPick = next;
    this.planSelection();
    this.requestFrame();
  }

  /** The DOM paper menu is open over the table (or closed again): while it is, the table takes no picks or hover. */
  setMenuOpen(open: boolean): void {
    // main.ts calls this on every UI render: only an actual change costs a frame.
    if (open === this.menuOpen) return;
    this.menuOpen = open;
    this.requestFrame();
  }

  resize(overlay: LandingOverlay | null = this.landingOverlay): void {
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const ratio = Math.min(window.devicePixelRatio || 1, coarse || w < 820 ? 1.5 : 1.75);
    if (ratio !== this.renderer.getPixelRatio() || `${w}x${h}` !== this.sizedAs) {
      this.renderer.setPixelRatio(ratio);
      this.renderer.setSize(w, h, false);
      this.post?.setSize(w, h, ratio);
      // Resizing the buffers cleared the canvas: even at the same view (only the pixel ratio changed) it needs a frame, and
      // on the next refresh rather than the next 30 Hz slot, or a window being dragged would show blank in between.
      this.cleared = true;
      this.requestFrame();
    }
    // The same size again (the window's handler and the stage's observer both report one change, or only the pixel
    // ratio changed: the view is the same): nothing jumped, so nothing is reframed (a glide begun since goes on); only
    // the landing panels' bounds are taken.
    if (`${w}x${h}` === this.sizedAs) {
      this.setLandingOverlay(overlay);
      return;
    }
    this.sizedAs = `${w}x${h}`;
    this.camera.aspect = w / h;
    // The layout is computed for the table as it is now: updateCamera then knows whether it still has to switch it.
    this.wasIdle = this.idle();
    this.layout = this.computeLayout();
    // The new aspect applies at once; the lens follows the new layout with the camera (below).
    this.camera.updateProjectionMatrix();
    // A pair lying on its rest goes with it (a reach starting before the next frame sets off from the moved rest); one
    // still easing back to it (after setting a dish down) eases on to the new place.
    this.restingAtResize ||= this.sticksOnRest();
    this.placeOwnPlate();
    if (this.restingAtResize) this.restSticks();
    this.landingOverlay = overlay;
    this.fitLandingView();
    // The view itself jumped (a rotation, a resized window, a browser bar): the lens, the camera and the landing framing
    // take the new layout at once, as the platter and the hero's size do, rather than easing from the old one through
    // views that put the hero or the seat's dishes off screen or behind the panels; the next frame does so again once the
    // table has caught up with a pending view (its platter may grow then), and the look is reported from the new view. A
    // glide under way ends there. A hero left no room by the panels, or still fading out at the seat (it belonged to the
    // view before), goes at once.
    this.applyCamera(1);
    this.reframe = true;
    this.lookDirty = true;
    if (this.heroAmount > 0 && (!this.idle() || !this.landingFits)) this.clearHero();
    this.shadowsStale = true;
    this.requestFrame();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.cancelIdle?.();
    for (const off of this.disposers.splice(0)) off();
    this.landingOverlay = null;
    if (this.locked) document.exitPointerLock();
    this.container.classList.remove('looking');
    this.dot.remove();
    const geometries = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    const collect = (o: THREE.Object3D): void => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
      if (o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.Line) {
        geometries.add(o.geometry);
        const m: THREE.Material | THREE.Material[] = o.material;
        for (const mm of Array.isArray(m) ? m : [m]) mats.add(mm);
      }
    };
    this.scene.traverse(collect);
    this.seatFurniture?.traverse(collect);
    this.flagTemplate?.traverse(collect);
    for (const keeper of this.buddyKeepers) keeper.traverse(collect);
    for (const { solid, copy } of this.heroFades) mats.add(solid).add(copy); // the hero wears one of the two
    if (this.matMaterial) mats.add(this.matMaterial); // only seat mats use it once the own mat has its offset copy
    for (const g of geometries) g.dispose();
    for (const m of mats) {
      for (const value of Object.values(m)) if (value instanceof THREE.Texture) value.dispose();
      m.dispose();
    }
    this.hidden.dispose();
    this.speakerBadge.dispose();
    this.fx.dispose();
    this.sticks.dispose();
    this.kit.dispose();
    this.envTarget?.dispose();
    this.post?.dispose();
    disposeFoodResources();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  /* ---------------------------------------------------------------------------------------------
   * Loop
   * ------------------------------------------------------------------------------------------- */

  private start(): void {
    if (this.running || this.disposed || this.compiling || document.hidden) return;
    this.running = true;
    this.clock.getDelta();
    this.loopStarted = true;
    const tick = (now: number): void => {
      if (!this.running) return;
      this.timeRefresh(now);
      // Refreshes between 30 Hz slots do nothing else (but redraw a canvas a resize cleared); a request waits at most for
      // the next slot.
      if (!this.gate.pass(now)) {
        if (!this.cleared) {
          this.raf = requestAnimationFrame(tick);
          return;
        }
        // Drawn now all the same, and counted as the slot's frame: no regular one follows it within the slot.
        this.gate.took(now);
      }
      this.cleared = false;
      this.frame();
      if (this.needsContinuous()) this.raf = requestAnimationFrame(tick);
      else this.running = false;
    };
    this.raf = requestAnimationFrame(tick);
  }

  private requestFrame(): void {
    this.wake = true;
    this.activeAt = performance.now();
    if (!this.running) this.start();
  }

  /** A resize cleared the canvas since the last frame: the next refresh draws, slot or not (see resize). */
  private cleared = false;

  /** When something last asked for a frame or the player last moved (see AMBIENT_REST). */
  private activeAt = performance.now();

  /** Something asked for a frame (state change, pointer, resize) since the last one. */
  private wake = true;
  /** Set by the per-frame updates whenever something that casts a shadow moved this frame (motion still converging). */
  private moving = false;
  /** The camera is still easing (parallax, framing): frames continue, but shadows stay as they are. */
  private cameraMoving = false;
  /** Rolling interval (seconds) between recent refreshes, for the post budget (see timeRefresh). */
  private frameAvg = 1 / 60;
  /** Refreshes in a row slower than AMBIENT_BUDGET (see timeRefresh). */
  private slowRefreshes = 0;
  /** The loop has just started: its first interval runs from start() to the first refresh, not refresh to refresh. */
  private loopStarted = false;
  private lastRefresh = 0;

  /**
   * The renderer's pace, from every refresh the loop sees, drawn or skipped by the frame gate: while the renderer keeps up
   * with the cap, the skipped refreshes come at the display's rate; once it falls behind, every refresh draws, and they
   * come as slowly as it renders. Drawn frames alone would also count the gate's own skips. Not the first refresh after a
   * start (the pause before it), nor while the context is lost (nothing is drawn then).
   */
  private timeRefresh(now: number): void {
    const gap = (now - this.lastRefresh) / 1000;
    this.lastRefresh = now;
    if (this.loopStarted || this.renderer.getContext().isContextLost()) {
      this.loopStarted = false;
      return;
    }
    this.frameAvg += (Math.min(gap, 0.5) - this.frameAvg) * 0.1;
    this.slowRefreshes = gap > AMBIENT_BUDGET ? this.slowRefreshes + 1 : 0;
    if (this.post && this.slowFrames >= 0) this.slowFrames = this.frameAvg > POST_BUDGET ? this.slowFrames + 1 : 0;
  }

  /**
   * Render while anything moves: queued beats, converging dishes, domes, sticks, effects, camera. Once everything has
   * come to rest the loop stops, except for ambient motion (see ambientRuns).
   */
  private needsContinuous(): boolean {
    if (this.steps.length > 0 || this.pendingHand || this.pendingPlates || this.wake || this.moving || this.cameraMoving || this.buddiesMoving || this.fx.active) return true;
    return this.ambientRuns();
  }

  /**
   * Ambient motion (lantern and noren sway, pointer parallax, the idle hero belt) is the table's steady state, so it only
   * runs while someone is likely watching: motion allowed, the window focused, and something asked for a frame or the
   * player moved within AMBIENT_REST. Resting freezes it where it is; the next request or movement resumes it, and moves
   * from the server render either way. Seated, it also needs a renderer that keeps up (on a slow GPU it would only steal
   * frames from the UI): one judged slow is judged again by the frames anything else asks for, or on refocus. The
   * landing's hero belt runs regardless.
   */
  private ambientRuns(): boolean {
    if (this.reducedMotion.matches || !document.hasFocus() || performance.now() - this.activeAt > AMBIENT_REST) return false;
    return this.idle() || this.slowRefreshes < AMBIENT_PATIENCE;
  }

  private frame(): void {
    const raw = this.clock.getDelta();
    // Real time since the last drawn frame (refreshes the frame gate skips run no frame), so motion keeps its pace under
    // the cap and on a slow renderer; a long stall (tab switch) is clamped instead of skipped.
    const dt = Math.min(raw, MAX_DT);
    const motion = this.reducedMotion.matches ? 0 : 1;
    this.wake = false;
    this.moving = false;
    this.cameraMoving = false;
    // Ambient motion keeps its own clock (lanterns, noren, buddies' breathing, the landing's sway and belt drift): where it
    // rests (see ambientRuns), frames drawn for anything else (a move from the server) leave it where it stopped.
    const ambient = this.ambientRuns() ? motion : 0;
    this.time += dt * ambient;
    if (this.pendingPlates || this.pendingHand) this.reconcile();
    this.runSteps(dt);
    const own = this.ownTray();
    if (own && this.steps.length === 0 && own.domeTarget !== (this.covered ? 0 : 1)) {
      sfx.play(this.covered ? 'trayClose' : 'trayOpen');
      this.setTrayDome(own, this.covered ? 0 : 1);
    }
    // Reduced motion: everything that eases towards a target converges ten times faster, so the loop can stop soon.
    const settle = this.reducedMotion.matches ? dt * REDUCED_SPEED : dt;
    // The camera first: the sticks reach for a hand placed relative to it.
    this.updateCamera(dt, motion, ambient);
    // Also when the framing moved the camera (resize, seat changes): the view centre may rest on someone else now.
    if (this.lookDirty || this.cameraMoving) {
      this.lookDirty = false;
      this.reportLook();
    }
    this.updateBelt(settle, ambient);
    this.updateDishes(settle);
    this.updateChopsticks(settle);
    this.fx.update(dt);
    this.updateAmbient(settle, motion);
    this.buddiesMoving = false;
    for (const seat of this.seats.values()) {
      seat.buddy.setLook(this.buddyLook(seat));
      if (seat.buddy.update(dt, this.time, motion)) this.buddiesMoving = true;
    }
    this.updateHover();
    // Shadows only change when something that casts one moved (ambient sway and camera parallax do not).
    this.renderer.shadowMap.needsUpdate = this.moving || this.shadowsStale;
    this.shadowsStale = false;
    if (this.post) {
      // A renderer that cannot hold POST_BUDGET for POST_PATIENCE refreshes sheds effects for good, costliest first (see
      // degrade() and timeRefresh).
      if (this.slowFrames >= POST_PATIENCE) this.slowFrames = this.post.degrade() ? 0 : -1;
      this.post.render(dt);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    if (!this.drawn) this.drawn = !this.renderer.getContext().isContextLost();
  }

  /**
   * Opaque draw order: three's own (render order, then material, then front to back), except that materials sharing a
   * shader program are drawn one after another. three orders materials by id, i.e. by when they were made, so the
   * food, the room and the seats interleave programs, and every switch sends the lights and the camera to the new
   * program again: grouped, a seated frame switches programs about 50 times instead of 130, and the scene draw takes a
   * tenth to a quarter less main-thread time (scripts/bench/scene-draw-order.js). Opaque surfaces are depth-tested and
   * three's order is no less arbitrary, so nothing may rely on it: only a sample exactly level with two surfaces where
   * they meet can come out the other way (a few isolated pixels per frame).
   */
  private readonly opaqueOrder = (a: THREE.RenderItem, b: THREE.RenderItem): number => {
    if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
    if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
    if (a.material !== b.material) {
      const pa = this.programOf(a.material), pb = this.programOf(b.material);
      return pa !== pb ? pa - pb : materialId(a.material) - materialId(b.material);
    }
    return a.z !== b.z ? a.z - b.z : a.id - b.id;
  };

  /** Id of the program three last drew `material` with (untyped in @types/three); 0 before its first draw. */
  private programOf(material: THREE.Material): number {
    return (this.renderer.properties.get(material) as { currentProgram?: { id: number } } | undefined)?.currentProgram?.id ?? 0;
  }

  /** A frame has been drawn (see updateAmbient: before it, the hero has nothing to fade from). */
  private drawn = false;

  private shadowsStale = true;

  /**
   * Advance the beat queue by `dt` seconds. Reduced motion runs beats about ten times faster. A backlog (views arriving
   * faster than beats play) first speeds the queue up (up to 3x); beyond twice MAX_LAG the oldest beats are completed at
   * once, so the table never trails the game by much more than MAX_LAG. `expand` beats are replaced by the beats they
   * plan, from the state at that moment.
   */
  private runSteps(dt: number): void {
    const pending = (): number => this.steps.reduce((sum, s) => sum + (s.expand ? s.estimate ?? 0 : s.duration), 0) - (this.stepStarted ? this.stepT : 0);
    let backlog = pending();
    let guard = 0;
    if (backlog > MAX_LAG * 2) {
      sfx.quietly(() => {
        while (backlog > MAX_LAG && this.steps.length > 1 && guard++ < 200) {
          this.advance(Infinity);
          backlog = pending();
        }
      });
    }
    const speed = (this.reducedMotion.matches ? REDUCED_SPEED : 1) * THREE.MathUtils.clamp(backlog / MAX_LAG, 1, 3);
    this.advance(dt * speed);
  }

  /** Run beats for `budget` seconds; Infinity completes the current beat (and, with `count`, that many more). */
  private advance(budget: number, count = 1): void {
    if (this.steps.length > 0) this.moving = true;
    let done = 0;
    let guard = 0;
    while (budget > 0 && this.steps.length > 0 && guard++ < 200) {
      const step = this.steps[0];
      if (!step) break;
      if (!this.stepStarted && step.expand) {
        this.steps.splice(0, 1, ...step.expand());
        continue;
      }
      // A chopstick gesture never runs while the seat's setting, the sticks included, waits for the fading hero (see
      // showOwnPlate): the hero, all but gone by the time a dish can be picked, leaves at once.
      if (!this.stepStarted && step.sticks && !this.idle() && !this.ownPlate.visible) this.clearHero();
      if (!this.stepStarted) {
        step.start?.();
        this.stepStarted = true;
        this.stepT = 0;
      }
      const remaining = step.duration - this.stepT;
      const use = Math.min(remaining, budget);
      this.stepT += use;
      budget -= use;
      step.update?.(step.duration > 0 ? Math.min(1, this.stepT / step.duration) : 1);
      if (this.stepT >= step.duration - 1e-6) {
        // A gesture that ends between frames leaves the sticks where it ends, not where the last frame showed them.
        if (step.sticks) copyPose(this.stickPose, step.sticks.goal(this.stickGoal));
        step.end?.();
        this.steps.shift();
        this.stepStarted = false;
        if (!Number.isFinite(budget) && ++done >= count) break;
      } else break;
    }
  }

  /* ---------------------------------------------------------------------------------------------
   * Lighting and room
   * ------------------------------------------------------------------------------------------- */

  private loadTexture(path: string, onLoad: (t: THREE.Texture) => void): void {
    const loader = new THREE.TextureLoader();
    const url = new URL(path, document.baseURI).href;
    loader.load(url, (t) => {
      if (this.disposed) {
        t.dispose();
        return;
      }
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      onLoad(t);
      this.requestFrame();
    }, undefined, () => undefined);
  }

  /* ---------------------------------------------------------------------------------------------
   * Counter, belt, island
   * ------------------------------------------------------------------------------------------- */

  private buildCounterAndBelt(): void {
    buildCounter(this.scene, this.kit);
    this.slats = new THREE.InstancedMesh(this.kit.slat(), this.kit.mat('slat'), this.slatCount);
    this.slats.receiveShadow = true;
    this.slats.frustumCulled = false;
    this.scene.add(this.slats);
  }

  /* ---------------------------------------------------------------------------------------------
   * Own seat: plate, chopsticks, tea, soy dish
   * ------------------------------------------------------------------------------------------- */

  private matMaterial: THREE.MeshStandardMaterial | null = null;

  /** Woven rush placemat with a stitched fabric binding. */
  private placemat(width: number, depth: number): THREE.Mesh<RoundedBoxGeometry, THREE.MeshStandardMaterial> {
    this.matMaterial ??= new THREE.MeshStandardMaterial({
      map: canvasTex(256, 512, (ctx, w, h) => {
        ctx.fillStyle = '#b8a279';
        ctx.fillRect(0, 0, w, h);
        const r = rng(91);
        for (let y = 0; y < h; y += 8) {
          const g = ctx.createLinearGradient(0, y, 0, y + 8);
          g.addColorStop(0, '#9e8c63');
          g.addColorStop(0.26, r() > 0.5 ? '#d9c593' : '#d1bd8c');
          g.addColorStop(0.66, '#c7b380');
          g.addColorStop(1, '#ae986b');
          ctx.fillStyle = g;
          ctx.fillRect(0, y, w, 8);
          for (let x = (y % 16 ? -5 : 0); x < w; x += 10) {
            ctx.fillStyle = 'rgba(98,87,60,0.24)';
            ctx.fillRect(x, y + 4 + r() * 1.5, 4 + r() * 4, 1);
            ctx.fillStyle = 'rgba(244,232,185,0.31)';
            ctx.fillRect(x + 1, y + 3, 3 + r() * 3, 0.8);
          }
        }
        for (const x of [0, w * 0.165, w * 0.835 - 9, w - 9]) {
          ctx.fillStyle = '#315b4b';
          ctx.fillRect(x, 0, 9, h);
          ctx.fillStyle = '#557360';
          ctx.fillRect(x + 1.5, 0, 1, h);
          ctx.fillRect(x + 6.5, 0, 1, h);
          ctx.fillStyle = '#9d9b77';
          for (let y = 2; y < h; y += 7) ctx.fillRect(x + 4, y, 1, 3);
        }
      }),
      roughness: 0.89,
    });
    const mat = new THREE.Mesh(new RoundedBoxGeometry(width, 0.025, depth, 2, 0.01), this.matMaterial);
    mat.receiveShadow = true;
    return mat;
  }

  private buildOwnSeat(): void {
    const mat = this.placemat(6.4, OWN_MAT_DEPTH);
    // At 8 seats the neighbours' mats run under its ends; a depth offset keeps it over their coplanar tops.
    mat.material = mat.material.clone();
    mat.material.polygonOffset = true;
    mat.material.polygonOffsetFactor = mat.material.polygonOffsetUnits = -1;
    mat.name = 'own-mat';
    mat.position.y = MAT_Y;
    this.ownMatUv = Float32Array.from(mat.geometry.getAttribute('uv').array);
    this.scene.add(mat);
    // The platter's well is sized to the active dish grid at the first seated layout.
    this.ownPlate = new THREE.Group();
    this.ownPlateMesh = new THREE.Mesh(this.kit.own(new THREE.BufferGeometry()), this.kit.mat('stoneware'));
    this.ownPlateMesh.castShadow = this.ownPlateMesh.receiveShadow = true;
    this.ownPlate.add(this.ownPlateMesh);
    this.ownPlate.position.y = COUNTER_Y;
    this.ownPlate.visible = false;
    this.scene.add(this.ownPlate);

    // placeOwnPlate scales the ceramic saddle to meet the chopsticks.
    const rest = new THREE.Mesh(this.kit.chopstickRest(), this.kit.mat('stoneware'));
    rest.name = 'chopstick-rest';
    rest.castShadow = true;
    this.scene.add(rest);
    this.sticks = new ChopstickRig();
    this.sticks.root.name = 'own-chopsticks';
    this.scene.add(this.sticks.root);

    // Teacup and soy dish for atmosphere
    const tea = createFood('tea');
    tea.scale.setScalar(0.62);
    tea.name = 'own-tea';
    this.scene.add(tea);
    const soyGeo = new THREE.LatheGeometry([
      [0, 0.007], [0.166, 0.007], [0.176, 0], [0.196, 0], [0.208, 0.012], [0.235, 0.018],
      [0.267, 0.042], [0.296, 0.065], [0.299, 0.073], [0.29, 0.081], [0.278, 0.076],
      [0.255, 0.059], [0.214, 0.034], [0.174, 0.027], [0, 0.027],
    ].map(([r, y]) => new THREE.Vector2(r, y)), 40);
    const p = soyGeo.getAttribute('position');
    const colors = new Float32Array(p.count * 3);
    const glaze = new THREE.Color(), ivory = new THREE.Color('#f2e9d6'), green = new THREE.Color('#3a6d59'), clay = new THREE.Color('#c19769');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const theta = Math.atan2(x, z);
      const wave = 1 + 0.022 * Math.cos(theta * 5) * Math.min(1, y / 0.062);
      p.setXYZ(i, x * wave, y + Math.max(0, y - 0.063) * 0.19 * Math.cos(theta * 5), z * wave);
      const ring = THREE.MathUtils.smoothstep(y + 0.002 * Math.cos(theta * 7), 0.062, 0.076);
      glaze.copy(ivory).lerp(green, ring).lerp(clay, 1 - THREE.MathUtils.smoothstep(y, 0.002, 0.017));
      colors.set([glaze.r, glaze.g, glaze.b], i * 3);
    }
    soyGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    recomputeLatheNormals(soyGeo);
    const soy = new THREE.Mesh(soyGeo, this.kit.mat('figure'));
    soy.name = 'own-soy';
    soy.castShadow = soy.receiveShadow = true;
    const pool = new THREE.LatheGeometry([new THREE.Vector2(0.232, 0.043), new THREE.Vector2(0.206, 0.039), new THREE.Vector2(0, 0.038)], 32);
    soy.add(new THREE.Mesh(pool, new THREE.MeshPhysicalMaterial({ color: '#381b0d', roughness: 0.14, clearcoat: 0.8 })));
    this.scene.add(soy);

    // Kept desserts: a lacquer tray on the left end of the platter (see placeOwnPlate).
    this.ownBoard = this.dessertBoard(DESSERT_BOARD, true);
    this.ownBoard.name = 'own-desserts';
    this.ownBoard.visible = false;
    this.ownPlate.add(this.ownBoard);

    // Counter fittings left of the plate, on the placemat: hot-water tap at the belt edge, caddy, rolled oshibori.
    const fittings = new THREE.Group();
    fittings.name = 'own-fittings';
    const b = new Batch();
    const at = (x: number, z: number, yaw = 0): THREE.Matrix4 => new THREE.Matrix4().makeRotationY(yaw).setPosition(x, 0.025, z);
    addHotWaterTap(b, this.kit, at(-2.45, 0.2));
    addCaddy(b, this.kit, at(-2.95, 0.26, 0.15));
    addOshibori(b, this.kit, at(-2.6, 1.02, 0.35));
    b.flush(fittings);
    fittings.position.y = COUNTER_Y;
    this.scene.add(fittings);
    this.ownSetting.push([this.ownPlate, true], [mat, true], [fittings, true], [rest, false], [this.sticks.root, false], [tea, false], [soy, false]);
  }

  /**
   * Board for kept desserts: a low emerald-lacquer tray with a hinoki inset (own seat, with brass corner fittings) or a
   * slim hinoki tray at the belt edge (opponents). Its top is at `height`; kept desserts are its children.
   */
  private dessertBoard(size: { width: number; depth: number; height: number }, own: boolean): THREE.Group {
    const g = new THREE.Group();
    const b = new Batch(false);
    const K = this.kit;
    const { width: w, depth: d, height: h } = size;
    const m = (x: number, y: number, z: number): THREE.Matrix4 => new THREE.Matrix4().makeTranslation(x, y, z);
    b.add(new RoundedBoxGeometry(w, h, d, 2, Math.min(0.015, h / 2)), K.mat(own ? 'lacquer' : 'walnut'), m(0, h / 2, 0), { uv: { scale: 1, grain: 0 }, cast: true });
    b.add(new THREE.BoxGeometry(w - 0.06, 0.004, d - 0.06), K.mat('hinoki'), m(0, h + 0.0005 - 0.002, 0), { uv: { scale: 1.2, grain: 0 }, cast: false });
    if (own) {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.add(new THREE.BoxGeometry(0.07, 0.006, 0.07), K.mat('brass'), m(sx * (w / 2 - 0.035), h + 0.001, sz * (d / 2 - 0.035)), { cast: false });
    }
    const shell = new THREE.Group();
    shell.name = 'board-shell';
    shell.scale.setScalar(0.001);
    shell.visible = false;
    b.flush(shell);
    g.add(shell);
    return g;
  }

  /** A dessert board appears (grows from the counter) with its first kept dessert and goes when the last one leaves. */
  private updateBoard(board: THREE.Group, kept: Map<string, Dish>, dt: number): void {
    const shell = board.children[0];
    if (!shell) return;
    const target = kept.size > 0 ? 1 : 0;
    const depth = Number(board.userData.depthScale ?? 1);
    const now = Number(board.userData.amount ?? 0);
    const next = Math.abs(now - target) < 1e-3 ? target : damp(now, target, 9, dt);
    if (next !== target) this.moving = true;
    board.userData.amount = next;
    shell.visible = next > 0.01;
    const w = 0.6 + 0.4 * next;
    shell.scale.set(w, Math.max(0.001, next), w * depth);
  }

  private ownMatUv: Float32Array | null = null;
  private readonly footprints = new Map<string, { minX: number; maxX: number; minZ: number; maxZ: number }>();

  /** Exact plan extents of the current own platter (its rim included) rotated by `yaw`, centre-relative. */
  private platterFootprint(yaw: number): { minX: number; maxX: number; minZ: number; maxZ: number } {
    const g = this.ownPlateMesh.geometry;
    const key = `${g.uuid}:${yaw}`;
    let f = this.footprints.get(key);
    if (!f) {
      f = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
      const p = g.getAttribute('position');
      const c = Math.cos(yaw), sn = Math.sin(yaw);
      for (let i = 0; p && i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i);
        const wx = c * x + sn * z;
        f.minX = Math.min(f.minX, wx);
        f.maxX = Math.max(f.maxX, wx);
        const wz = -sn * x + c * z;
        f.minZ = Math.min(f.minZ, wz);
        f.maxZ = Math.max(f.maxZ, wz);
      }
      this.footprints.set(key, f);
    }
    return f;
  }

  private placeOwnPlate(): void {
    const L = this.layout;
    const seated = !this.idle();
    const cols = L.plateCols;
    // While desserts are kept, the leftmost column holds their tray and the dishes of the round use the others.
    const keptCols = this.ownKept.size > 0 ? 1 : 0;
    const n = Math.max(1, [...this.ownItems.values()].filter((d) => !this.stackBase(this.ownItems, d)).length);
    const rows = Math.min(3, Math.max(1, Math.ceil(n / (cols - keptCols)), Math.ceil(this.ownKept.size / 3)));
    // The plateau keeps a 0.14 margin around every slot footprint.
    const width = cols * SLOT_X + 0.3;
    const depth = rows * SLOT_Z + 0.2;
    // Size the platter for the seated layout: on the first seated frame reconcile runs before updateCamera swaps
    // the idle layout out, and updateCamera calls this again once it has.
    if (seated && !this.wasIdle) this.ownPlateMesh.geometry = this.kit.ownPlatter({ width, depth });
    const counterZ = BELT_R + COUNTER_INNER;
    const counterFront = BELT_R + COUNTER_OUTER;
    const k = L.plateScale;
    const raw = this.platterFootprint(L.plateYaw);
    const foot = { minX: raw.minX * k, maxX: raw.maxX * k, minZ: raw.minZ * k, maxZ: raw.maxZ * k };
    // Extra rows grow the plate towards the guest; it slides forward only as far as needed to keep its back edge on the
    // counter (never past the counter front).
    const plateZ = Math.min(Math.max(L.plateAt.z + (rows - 1) * 0.12, counterZ + 0.02 - foot.minZ), counterFront - 0.02 - foot.maxZ);
    this.ownPlate.position.set(L.plateAt.x, seated ? MAT_TOP : COUNTER_Y, plateZ);
    this.ownPlate.rotation.y = L.plateYaw;
    this.ownPlate.scale.setScalar(k);
    this.ownPlate.userData.cols = cols;
    this.ownPlate.userData.width = width;
    this.ownPlate.userData.depth = depth;
    const plateRight = L.plateAt.x + foot.maxX;
    const plateBack = plateZ + foot.minZ;
    const plateFront = plateZ + foot.maxZ;

    // Ceramic rest: under the resting sticks at restAt, or slid along them to the nearest spot clear of the platter;
    // its height is scaled to meet the sticks with REST_GAP to spare.
    // Desktop: the pair rests diagonally to the right of the platter. Portrait: parallel to the counter edge, in front of
    // the platter (pushed forward as rows are added), so it never lies over the rightmost dishes.
    const dir = this.restDir.set(0, 1, 0).applyEuler(new THREE.Euler(0, L.restYaw, -Math.PI / 2 + 0.02));
    this.layoutItems(this.ownItems, cols - keptCols, SLOT_X, SLOT_Z, PLATTER_WELL_Y, (keptCols * SLOT_X) / 2);
    const restAt = this.restAt.copy(L.restAt);
    if (L.restYaw === 0) restAt.z = Math.max(restAt.z, plateFront + 0.1 - STICK_TIP.z);
    else {
      // The diagonal rest starts right of the platter's dishes: the tips never lie over the rightmost piece.
      let dishRight = -Infinity;
      for (const d of this.ownItems.values()) dishRight = Math.max(dishRight, d.slot.x + d.bounds.max.x * d.model * d.base);
      if (Number.isFinite(dishRight)) restAt.x = Math.max(restAt.x, L.plateAt.x + dishRight * k + 0.08 - STICK_TIP.x);
    }
    const s0 = -STICK_TIP.x / dir.x;
    const alongSticks = (t: number): { x: number; z: number } => ({ x: restAt.x + STICK_TIP.x + dir.x * t, z: restAt.z + STICK_TIP.z + dir.z * t });
    const clear = (t: number): boolean => {
      const r = alongSticks(t);
      return r.x - REST_HALF_X >= plateRight + 0.02 || r.z - REST_HALF_Z >= plateFront + 0.02 || r.z + REST_HALF_Z <= plateBack - 0.02 || r.x + REST_HALF_X <= L.plateAt.x + foot.minX - 0.02;
    };
    let s = s0;
    if (seated) {
      for (let d = 0; d <= STICK_LEN; d += 0.01) {
        if (clear(s0 - d) && s0 - d >= REST_S_MIN) { s = s0 - d; break; }
        if (clear(s0 + d) && s0 + d <= STICK_LEN - 0.4) { s = s0 + d; break; }
      }
    }
    const { x: restX, z: restZ } = alongSticks(s);
    // Underside of the sticks there.
    const stickBottom = STICK_TIP.y + dir.y * s - stickRadius(s);

    // Own placemat: grows forward from its default size to cover the platter and the rest, so nothing straddles it.
    const matBack = Math.max(counterZ + 0.005, Math.min(L.plateAt.z + 0.05 - OWN_MAT_DEPTH / 2, plateBack - 0.03));
    let matFront = Math.max(L.plateAt.z + 0.05 + OWN_MAT_DEPTH / 2, plateFront + 0.03, restZ + REST_HALF_Z + 0.03);
    // Soy dish: fully in front of the mat when there is room, otherwise on the mat with the mat extended under it.
    let soyZ = restAt.z + 0.55;
    const soyMax = counterFront - 0.04 - SOY_R;
    if (seated && soyZ - SOY_R < matFront && soyZ + SOY_R + 0.03 > matFront) {
      if (matFront + SOY_R <= soyMax) soyZ = matFront + SOY_R;
      else {
        soyZ = Math.min(soyZ, soyMax);
        matFront = Math.max(matFront, soyZ + SOY_R + 0.03);
      }
    }
    matFront = Math.min(matFront, counterFront - 0.01);
    const onMat = (z: number, r: number): boolean => seated && z - r >= matBack && z + r <= matFront;

    const mat = this.scene.getObjectByName('own-mat');
    if (mat instanceof THREE.Mesh) {
      const scaleZ = (matFront - matBack) / OWN_MAT_DEPTH;
      mat.position.set(0, MAT_Y, (matBack + matFront) / 2);
      mat.scale.z = scaleZ;
      // Keep the woven slats at their printed density on a longer mat.
      const uv = mat.geometry.getAttribute('uv');
      if (this.ownMatUv) for (let i = 0; i < uv.count; i++) uv.setY(i, (this.ownMatUv[i * 2 + 1] ?? 0) * scaleZ);
      uv.needsUpdate = true;
    }
    const fittings = this.scene.getObjectByName('own-fittings');
    if (fittings) {
      fittings.position.z = matBack - 0.045;
    }
    const rest = this.scene.getObjectByName('chopstick-rest');
    if (rest) {
      const base = onMat(restZ, REST_HALF_Z) ? MAT_TOP : COUNTER_Y;
      rest.position.set(restX, base, restZ);
      rest.rotation.y = Math.atan2(-dir.z, dir.x); // local x follows the chopsticks
      rest.scale.set(1, (stickBottom - base - REST_GAP) / this.kit.restSupport(), 1);
    }
    const tea = this.scene.getObjectByName('own-tea');
    if (tea) {
      const teaZ = L.restAt.z - 0.5;
      const teaX = Math.max(L.restAt.x + 0.9, plateRight + TEA_R + 0.06);
      tea.position.set(teaX, onMat(teaZ, TEA_R) ? MAT_TOP : COUNTER_Y, teaZ);
    }
    const soy = this.scene.getObjectByName('own-soy');
    if (soy) {
      // Keep clear of a rest that slid towards the soy dish.
      const soyX = soyZ - SOY_R < restZ + REST_HALF_Z ? Math.max(restAt.x + 0.25, restX + REST_HALF_X + SOY_R) : restAt.x + 0.25;
      soy.position.set(soyX, onMat(soyZ, SOY_R) ? MAT_TOP : COUNTER_Y, soyZ);
    }
    // The landing's size for the hero; seated, a hero still fading out keeps the size it left with (a rotation then would
    // pop it).
    if (this.heroDisplay && !seated) {
      const blend = this.portraitLandingBlend();
      this.heroDisplay.scale.setScalar(blend === null ? 1 : THREE.MathUtils.lerp(0.54, 0.74, blend));
    }
    // Dessert tray: the leftmost grid column, as deep as the dish rows.
    const trayDepth = rows * SLOT_Z - 0.06;
    this.ownBoard.position.set((-(cols - 1) / 2) * SLOT_X, PLATTER_WELL_Y, 0);
    this.ownBoard.userData.depthScale = trayDepth / DESSERT_BOARD.depth;
    this.ownBoard.visible = seated;
    this.layoutKept(this.ownKept, { ...DESSERT_BOARD, depth: trayDepth }, OWN_KEPT_BASE);
    this.plateFront = plateFront;
    this.plateRight = plateRight;
  }

  /** World z of the own platter's front edge and x of its right end (camera framing). */
  private plateFront = 0;
  private plateRight = 0;

  /* ---------------------------------------------------------------------------------------------
   * Idle hero composition
   * ------------------------------------------------------------------------------------------- */

  private heroDisplay: THREE.Group | null = null;
  private readonly heroBounds = new THREE.Box3();

  /** Every hero mesh (see HeroLook). */
  private readonly heroLooks: HeroLook[] = [];
  /** Each transparent copy (see heroLooks) with the material it copies, whose opacity it fades from. */
  private readonly heroFades: { solid: THREE.Material; copy: THREE.Material }[] = [];

  /** Stoneware sushi service on the landing counter. */
  private buildHero(): void {
    this.heroGroup = new THREE.Group();
    const display = new THREE.Group();
    const platter = new THREE.Mesh(this.kit.ownPlatter({ width: 3.52, depth: 1.5 }), this.kit.mat('stoneware'));
    platter.scale.y = HERO_PLATTER_HEIGHT_SCALE;
    platter.castShadow = platter.receiveShadow = true;
    display.add(platter);
    const wellY = HERO_WELL_Y;
    const items: [string, number, number, number, number][] = [
      ['maki-roll', 2, -0.88, -0.34, 0.13],
      ['nigiri', 1, -0.04, -0.35, -0.24],
      ['nigiri', 3, 0.85, -0.31, 0.13],
      ['uramaki', 3, -0.58, 0.31, -0.38],
      ['nigiri', 2, 0.43, 0.31, -0.17],
    ];
    const scale = 0.68;
    for (const [type, variant, x, z, yaw] of items) {
      const food = createFood(type, variant);
      food.scale.setScalar(scale);
      food.rotation.y = yaw;
      display.add(food);
      const foot = foodBounds(type, variant).min.y;
      food.position.set(x, wellY - foot * scale, z);
      food.userData.baseScale = scale;
      food.userData.phase = x * 3;
      food.userData.foot = foot;
      this.heroItems.push(food);
    }
    const garnish = new Batch();
    addGarnish(garnish, this.kit, new THREE.Matrix4().makeTranslation(-1.28, wellY, 0.31), 3);
    addGarnish(garnish, this.kit, new THREE.Matrix4().makeRotationY(2.4).setPosition(1.25, wellY, 0.26), 9);
    garnish.flush(display);
    // Transparency is part of a material's shader program, so the fade swaps in copies that are always transparent
    // (see compileHeroFade) rather than flipping the shared materials, which the table's dishes use too.
    const copies = new Map<THREE.Material, THREE.Material>();
    const fading = (solid: THREE.Material): THREE.Material => {
      let copy = copies.get(solid);
      if (!copy) {
        copy = solid.clone();
        copy.transparent = true;
        copies.set(solid, copy);
        this.heroFades.push({ solid, copy });
      }
      return copy;
    };
    display.traverse((o) => {
      if (o instanceof THREE.Mesh) this.heroLooks.push({ mesh: o, solid: o.material, fading: Array.isArray(o.material) ? o.material.map(fading) : fading(o.material), casts: o.castShadow });
    });
    display.rotation.y = 0.2;
    this.heroBounds.setFromObject(display).expandByScalar(0.025);
    this.heroDisplay = display;
    this.heroGroup.add(display);
    this.heroGroup.position.set(-0.1, COUNTER_Y, BELT_R + BELT_W / 2 + 1.25);
    this.scene.add(this.heroGroup);
  }

  /* ---------------------------------------------------------------------------------------------
   * Trays and belt decor
   * ------------------------------------------------------------------------------------------- */

  private domeMaterial: THREE.MeshPhysicalMaterial | null = null;

  private makeDomeMaterial(): THREE.MeshPhysicalMaterial {
    if (this.domeMaterial) return this.domeMaterial;
    // Lathe UV: v = 0 at the rim, v = 1 at the apex; canvas y runs the other way (flipY).
    const tex = canvasTex(1024, 256, (ctx, w, h) => {
      const slip = ctx.createLinearGradient(0, 0, 0, h);
      slip.addColorStop(0, '#e7d9bc');
      slip.addColorStop(0.31, '#f8efdf');
      slip.addColorStop(0.63, '#f1e5cd');
      slip.addColorStop(1, '#f5ead2');
      ctx.fillStyle = slip;
      ctx.fillRect(0, 0, w, h);
      const r = rng(77);
      for (let i = 0; i < 2080; i++) {
        ctx.fillStyle = i % 2 ? 'rgba(169,140,102,0.21)' : 'rgba(255,252,231,0.36)';
        ctx.fillRect(r() * w, r() * h, 0.6 + r(), 0.6 + r());
      }
      seigaiha(ctx, 0, h * 0.785, w, h * 0.17, 16, '#466e5b', '#ebdfc7');
      ctx.fillStyle = '#2d5949';
      ctx.fillRect(0, h * 0.95, w, h * 0.05);
      ctx.fillRect(0, h * 0.78, w, h * 0.013);
      ctx.fillStyle = '#ad7955';
      ctx.fillRect(0, h * 0.757, w, h * 0.009);
      ctx.fillStyle = '#ae6650';
      ctx.fillRect(0, 0, w, h * 0.035);
    });
    tex.wrapT = THREE.ClampToEdgeWrapping;
    this.domeMaterial = this.kit.own(new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06 }));
    this.kit.own(tex);
    return this.domeMaterial;
  }

  private trayGeometries: { base: THREE.BufferGeometry; rim: THREE.BufferGeometry; inner: THREE.BufferGeometry; trim: THREE.BufferGeometry; dome: THREE.BufferGeometry; band: THREE.BufferGeometry; proxy: THREE.BufferGeometry } | null = null;
  private trayMaterials: { lacquer: THREE.Material; inner: THREE.Material } | null = null;

  /** Superellipse plan used by the dome so it covers the rectangular tray corners without poking through. */
  private static domePlan(x: number, z: number, rx: number, rz: number): [number, number] {
    const a = Math.atan2(z, x);
    const k = Math.pow(Math.pow(Math.abs(Math.cos(a)), DOME_SE) + Math.pow(Math.abs(Math.sin(a)), DOME_SE), -1 / DOME_SE);
    return [x * k * rx, z * k * rz];
  }

  /** Height of the closed cloche's shell above the tray floor at tray point (x, z). */
  private static domeHeight(x: number, z: number): number {
    const rho = Math.pow(Math.pow(Math.abs(x / DOME_RX), DOME_SE) + Math.pow(Math.abs(z / DOME_RZ), DOME_SE), 1 / DOME_SE);
    const rim = DOME_Y - BELT_Y - TRAY_FLOOR + 0.02;
    return rho >= 1 ? rim : rim + DOME_RISE * Math.pow(1 - rho * rho, DOME_CURVE / 2);
  }

  private makeTray(): Tray {
    const baseDepth = 0.06;
    if (!this.trayGeometries) {
      const frame = new THREE.Shape();
      const w = TRAY_L / 2, d = TRAY_D / 2, r = 0.14;
      const rounded = (s: THREE.Shape | THREE.Path, hw: number, hd: number, rr: number): void => {
        s.moveTo(-hw + rr, -hd);
        s.lineTo(hw - rr, -hd);
        s.quadraticCurveTo(hw, -hd, hw, -hd + rr);
        s.lineTo(hw, hd - rr);
        s.quadraticCurveTo(hw, hd, hw - rr, hd);
        s.lineTo(-hw + rr, hd);
        s.quadraticCurveTo(-hw, hd, -hw, hd - rr);
        s.lineTo(-hw, -hd + rr);
        s.quadraticCurveTo(-hw, -hd, -hw + rr, -hd);
      };
      rounded(frame, w, d, r);
      const hole = new THREE.Path();
      rounded(hole, w - TRAY_RIM_W, d - TRAY_RIM_W, r * 0.6);
      frame.holes.push(hole);
      const rimDepth = 0.12, rimBevel = 0.015;
      const rim = new THREE.ExtrudeGeometry(frame, { depth: rimDepth, bevelEnabled: true, bevelSize: rimBevel, bevelThickness: rimBevel, bevelSegments: 2 }).rotateX(-Math.PI / 2);
      const baseShape = new THREE.Shape();
      rounded(baseShape, w, d, r);
      const base = new THREE.ExtrudeGeometry(baseShape, { depth: baseDepth, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2 }).rotateX(-Math.PI / 2);
      const inner = new THREE.PlaneGeometry(TRAY_L - 0.16, TRAY_D - 0.16).rotateX(-Math.PI / 2);
      // Brass corner fittings (kanagu) wrapping each rim corner, plus two small carrying grips on the short ends.
      const trimParts: THREE.BufferGeometry[] = [];
      const corner = new THREE.Shape();
      corner.absarc(0, 0, r - 0.008, 0, Math.PI / 2, false);
      corner.absarc(0, 0, r - 0.047, Math.PI / 2, 0, true);
      corner.closePath();
      const brassCorner = new THREE.ExtrudeGeometry(corner, { depth: 0.006, bevelEnabled: false, curveSegments: 5 });
      const cornerY = baseDepth + rimDepth + rimBevel - 0.003;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const quadrant = sz < 0 ? (sx > 0 ? 0 : 1) : (sx < 0 ? 2 : 3);
          trimParts.push(brassCorner.clone().rotateZ(quadrant * Math.PI / 2)
            .rotateX(-Math.PI / 2).translate(sx * (w - r), cornerY, sz * (d - r)));
          trimParts.push(new THREE.BoxGeometry(0.012, 0.1, 0.16).translate(sx * (w + 0.016), 0.13, sz * (d - 0.12)));
          trimParts.push(new THREE.CylinderGeometry(0.012, 0.012, 0.006, 10).rotateZ(Math.PI / 2).translate(sx * (w + 0.024), 0.13, sz * (d - 0.12)));
        }
        trimParts.push(new THREE.TorusGeometry(0.09, 0.012, 6, 16, Math.PI).rotateY(Math.PI / 2).translate(sx * (w + 0.02), 0.13, 0));
      }
      brassCorner.dispose();
      const unindexedTrim = trimParts.map((geometry) => {
        if (!geometry.index) return geometry;
        const unindexed = geometry.toNonIndexed();
        geometry.dispose();
        return unindexed;
      });
      const trim = mergeGeometries(unindexedTrim);
      unindexedTrim.forEach((geometry) => geometry.dispose());
      const profile: THREE.Vector2[] = [];
      for (let i = 0; i <= 24; i++) {
        const a = (i / 24) * (Math.PI / 2);
        profile.push(new THREE.Vector2(Math.cos(a) * 1, 0.02 + Math.pow(Math.sin(a), DOME_CURVE) * DOME_RISE));
      }
      const skirtRadius = 1.02;
      profile.unshift(new THREE.Vector2(skirtRadius, -0.01), new THREE.Vector2(skirtRadius, 0.02));
      const latheCloche = (points: THREE.Vector2[]): THREE.LatheGeometry => {
        const geometry = new THREE.LatheGeometry(points, 64);
        const positions = geometry.getAttribute('position');
        for (let i = 0; i < positions.count; i++) {
          const [x, z] = SushiScene.domePlan(positions.getX(i), positions.getZ(i), DOME_RX, DOME_RZ);
          positions.setXYZ(i, x, positions.getY(i), z);
        }
        recomputeLatheNormals(geometry);
        return geometry;
      };
      const dome = latheCloche(profile);
      // Share the skirt's angular samples so the band overlaps it along each facet.
      const band = latheCloche([
        [-0.006, -0.008], [0.006, -0.008], [0.018, -0.002], [0.018, 0.01],
        [0.006, 0.016], [-0.006, 0.016], [-0.006, -0.008],
      ].map(([offset, y]) => new THREE.Vector2(skirtRadius + offset, y)));
      const proxy = new THREE.BoxGeometry(TRAY_L, 0.7, TRAY_D).translate(0, 0.35, 0);
      if (!trim) throw new Error('tray trim merge failed');
      this.trayGeometries = { base, rim, inner, trim, dome, band, proxy };
      for (const g of Object.values(this.trayGeometries)) this.kit.own(g);
      const innerTex = canvasTex(512, 256, (ctx, cw, ch) => {
        woodGrain('#e6c89c', '#c39b6a', '#f6e2c2', 31)(ctx, cw, ch);
        ctx.strokeStyle = '#b8914f';
        ctx.lineWidth = 3;
        ctx.strokeRect(10, 10, cw - 20, ch - 20);
        ctx.strokeStyle = 'rgba(31,94,79,0.55)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(17, 17, cw - 34, ch - 34);
      });
      innerTex.wrapS = innerTex.wrapT = THREE.ClampToEdgeWrapping;
      this.trayMaterials = {
        lacquer: this.kit.own(new THREE.MeshPhysicalMaterial({ color: PALETTE.emerald, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.1 })),
        inner: this.kit.own(new THREE.MeshStandardMaterial({ map: this.kit.own(innerTex), roughness: 0.55 })),
      };
    }
    const G = this.trayGeometries;
    const Mt = this.trayMaterials;
    if (!Mt) throw new Error('tray materials missing');
    const root = new THREE.Group();
    const base = new THREE.Mesh(G.base, Mt.lacquer);
    base.position.y = BELT_Y;
    const rim = new THREE.Mesh(G.rim, Mt.lacquer);
    rim.position.y = BELT_Y + baseDepth;
    const inner = new THREE.Mesh(G.inner, Mt.inner);
    inner.position.y = BELT_Y + TRAY_FLOOR;
    const trim = new THREE.Mesh(G.trim, this.kit.mat('brass'));
    trim.position.y = BELT_Y;
    trim.castShadow = true;
    for (const m of [base, rim]) m.castShadow = m.receiveShadow = true;
    inner.receiveShadow = true;
    const content = new THREE.Group();
    content.position.y = BELT_Y + TRAY_FLOOR;
    const dome = new THREE.Group();
    const shell = new THREE.Mesh(G.dome, this.makeDomeMaterial());
    shell.castShadow = shell.receiveShadow = true;
    const footRing = new THREE.Mesh(G.band, this.kit.mat('brass'));
    const knob = new THREE.Mesh(this.kit.knob(), this.kit.mat('coral'));
    knob.position.y = 0.468;
    knob.castShadow = true;
    const proxy = new THREE.Mesh(G.proxy, this.hidden);
    proxy.userData.dome = true;
    dome.add(shell, footRing, knob, proxy);
    dome.position.y = DOME_Y;
    root.add(base, rim, inner, trim, content, dome);
    this.scene.add(root);
    return { root, content, dome, domeOpen: 0, domeTarget: 0, domeFrom: 0, domeT: 1, hover: 0, steamed: false, seat: 0 };
  }

  private rebuildTrays(count: number): void {
    for (const t of this.trays.splice(0)) {
      t.content.children.slice().forEach((c) => releaseFood(c));
      t.root.removeFromParent();
    }
    for (const d of this.trayDishes.values()) this.dropDish(d);
    this.trayDishes.clear();
    for (let i = 0; i < count; i++) {
      const t = this.makeTray();
      t.seat = i;
      this.trays.push(t);
    }
    this.trayShift = 0;
    this.placeTrays();
  }

  private seatS(seat: number): number {
    const n = Math.max(1, this.trays.length);
    return -seat * (PERIMETER / n);
  }

  private placeTrays(): void {
    for (const t of this.trays) {
      const p = pathAt(this.seatS(t.seat) + this.trayShift + (this.idle() ? this.beltOffset : 0));
      t.root.position.set(p.x, 0, p.z);
      t.root.rotation.y = p.yaw;
    }
  }

  private ownTray(): Tray | undefined {
    return this.idle() ? undefined : this.trays.find((t) => t.seat === 0);
  }

  private idle(): boolean {
    return this.players.length === 0;
  }

  private buildDecor(): void {
    const kinds: [string, number | undefined][] = [['nigiri', 2], ['dumpling', undefined], ['pudding', undefined], ['tempura', undefined], ['maki-roll', 3], ['fruit', 4]];
    kinds.forEach(([type, variant], i) => {
      const g = new THREE.Group();
      const plate = this.smallPlate(['#f2c14e', PALETTE.coral, '#89b3a4', PALETTE.emerald, '#e87f8f', '#6f8f5d'][i] ?? PALETTE.coral);
      plate.scale.setScalar(1.6);
      g.add(plate);
      const food = createFood(type, variant);
      food.scale.setScalar(0.62);
      food.position.y = 0.06;
      g.add(food);
      this.scene.add(g);
      this.decor.push({ obj: g, s: (i + 0.5) * (PERIMETER / 6) });
    });
  }

  private smallPlateGeo: THREE.BufferGeometry | null = null;
  private readonly smallPlateMats = new Map<string, THREE.Material>();

  /** Kaiten plate: footed ivory porcelain with a raised rim and a band in the dish family colour. Well at y = 0.03. */
  private smallPlate(color: string): THREE.Mesh {
    this.smallPlateGeo ??= this.kit.own(new THREE.LatheGeometry([
      [0, 0.004], [0.162, 0.004], [0.173, 0], [0.2, 0], [0.21, 0.01], [0.241, 0.02],
      [0.276, 0.031], [0.299, 0.047], [0.31, 0.057], [0.309, 0.065], [0.302, 0.071], [0.29, 0.071],
      [0.279, 0.063], [0.258, 0.047], [0.225, 0.033], [0.2, 0.03], [0, 0.03],
    ].map(([r, y]) => new THREE.Vector2(r, y)), 36));
    let mat = this.smallPlateMats.get(color);
    if (!mat) {
      const tex = this.kit.own(canvasTex(64, 32, (ctx, w, h) => {
        ctx.fillStyle = '#f3ebd8';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#bd966d';
        ctx.fillRect(0, h * 0.76, w, h * 0.18);
        ctx.fillStyle = color;
        ctx.fillRect(0, h * 0.274, w, h * 0.246);
        ctx.globalAlpha = 0.54;
        ctx.fillRect(0, h * 0.216, w, h * 0.035);
      }));
      tex.wrapT = THREE.ClampToEdgeWrapping;
      mat = this.kit.own(new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.1 }));
      this.smallPlateMats.set(color, mat);
    }
    const ceramic = new THREE.Mesh(this.smallPlateGeo, mat);
    ceramic.castShadow = ceramic.receiveShadow = true;
    return ceramic;
  }

  /* ---------------------------------------------------------------------------------------------
   * Dishes
   * ------------------------------------------------------------------------------------------- */

  private dishColor(type: string): string {
    const key = normalizeFoodKey(type);
    if (key && isDishKey(key)) {
      const c = new THREE.Color(DISHES[key].color).lerp(new THREE.Color(PALETTE.ivory), 0.25);
      return `#${c.getHexString()}`;
    }
    return PALETTE.coral;
  }

  /**
   * A dish model resting on its surface: on a kaiten plate (`plate`, tray) or directly on a platter or board. The model
   * stands on its exact lowest point, so recipes that reach below their origin (rice grains) neither float nor sink.
   */
  private makeDish(o: { id: string; type: string; variant: number | undefined; base: number; plate: boolean; detail: 'high' | 'low'; pickable: boolean; special?: boolean }): Dish {
    const root = new THREE.Group();
    const holder = new THREE.Group();
    const food = createFood(o.type, o.variant, { detail: o.detail });
    const bounds = foodBounds(o.type, o.variant, { detail: o.detail });
    let plate: THREE.Object3D | null = null;
    let model = 1;
    let restY = -bounds.min.y;
    if (o.plate) {
      plate = this.smallPlate(this.dishColor(o.type));
      plate.scale.setScalar(KAITEN_SCALE);
      holder.add(plate);
      model = KAITEN_FOOD;
      restY = KAITEN_WELL - model * bounds.min.y;
    }
    food.scale.setScalar(model);
    food.position.y = restY;
    holder.add(food);
    if (o.special) holder.add(this.specialFlag());
    holder.scale.setScalar(0.001);
    root.add(holder);
    let proxy: THREE.Mesh | null = null;
    if (o.pickable) {
      proxy = new THREE.Mesh(this.dishProxyGeo(), this.hidden);
      proxy.userData.dishId = o.id;
      proxy.scale.setScalar(o.base);
      root.add(proxy);
    }
    return {
      id: o.id, key: `${o.type}:${o.variant ?? ''}${o.special ? ':so' : ''}`, traits: traitsOf(o.type), bounds, visual: { type: o.type, variant: o.variant, detail: o.detail }, profile: null, gripPlan: null, root, holder, food, plate, proxy,
      base: o.base, model, restY, slot: new THREE.Vector3(), scale: 0, scaleTarget: 1, tilt: 0, lift: 0, squash: 1, squashTarget: 1,
      impact: Infinity, flight: null, awaiting: false, leaving: false, restsOn: null, leaveDelay: 0,
    };
  }

  private proxyGeo: THREE.BufferGeometry | null = null;
  private dishProxyGeo(): THREE.BufferGeometry {
    this.proxyGeo ??= this.kit.own(new THREE.BoxGeometry(1.05, 0.62, 1.0).translate(0, 0.31, 0));
    return this.proxyGeo;
  }

  private dropDish(d: Dish): void {
    d.root.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
    });
    d.root.removeFromParent();
  }

  /** Shrink a dish out (after `delay` seconds) and forget it once it is gone. */
  private retire(d: Dish, delay = 0): void {
    d.leaving = true;
    d.leaveDelay = delay;
    d.scaleTarget = 0;
    this.leavingDishes.add(d);
  }

  private playedVisual(c: ScenePlayedCard): { type: string; variant: number | undefined; special: boolean } {
    if (c.flipped) return { type: 'flipped', variant: undefined, special: false };
    const face = c.as ?? { type: c.type, variant: c.variant };
    const special = normalizeFoodKey(c.type) === 'special-order' && normalizeFoodKey(face.type) !== 'special-order';
    return { type: face.type, variant: face.variant, special };
  }

  /** Dish this one is stacked on (a nigiri on its wasabi), when both are on the same plate. */
  private stackBase(items: Map<string, Dish>, d: Dish): Dish | undefined {
    return d.restsOn === null ? undefined : items.get(d.restsOn);
  }

  /** Height of a dish's top above its slot, in its parent's units, at a given squash. */
  private topOf(d: Dish, squash = d.squash): number {
    return d.base * d.model * (d.bounds.max.y - d.bounds.min.y) * squash;
  }

  /* ---------------------------------------------------------------------------------------------
   * Reconciliation of hand and plates
   * ------------------------------------------------------------------------------------------- */

  private reconcile(): void {
    this.shadowsStale = true;
    const platesChanged = this.pendingPlates;
    this.pendingPlates = false;
    this.passQueued = false;
    if (platesChanged) this.syncSeats();
    const nextHand = this.pendingHand;
    this.pendingHand = null;

    const self = this.players.find((p) => p.id === this.selfId);
    const selfPlayed = self?.played ?? [];
    if (platesChanged) {
      const newIds = new Set(selfPlayed.map((c) => c.id));
      for (const id of newIds) if (!this.ownPlayedIds.has(id) && this.trayDishes.has(id)) this.queueTransfer(id);
      this.ownPlayedIds = newIds;
      // A dessert played on the round's last turn goes straight to the kept desserts: it is carried there instead.
      for (const c of self?.desserts ?? []) if (!this.ownKept.has(c.id) && this.trayDishes.has(c.id)) this.queueTransfer(c.id);
    }
    if (nextHand) this.applyHand(nextHand);
    if (platesChanged) {
      this.syncKept(this.ownKept, this.ownBoard, self?.desserts ?? [], this.ownItems, 'high', this.ownSynced);
      this.syncItems(this.ownItems, this.ownPlate, selfPlayed, DISH_SCALE * 1.05, 'high', this.ownSynced);
      this.ownSynced = true;
      this.placeOwnPlate();
    }
  }

  private seatOrder = '';
  /** False until the first plate sync after a reset: that sync places dishes without hops (reload, rejoin). */
  private ownSynced = false;

  /** Forget the draft in progress: a different match, seat order or local player. Kept desserts go with it. */
  private resetDraft(): void {
    // Each match starts facing the tray, also when the next one replaced the empty table before a frame ran.
    this.turn({ yaw: 0, pitch: 0 });
    this.steps.length = 0;
    this.stepStarted = false;
    this.stepT = 0;
    for (const dish of new Set([...this.trayDishes.values(), ...this.ownItems.values(), ...this.ownKept.values(), ...this.leavingDishes, ...this.returning.values(), ...this.outgoing])) this.dropDish(dish);
    this.returning.clear();
    this.outgoing.length = 0;
    for (const food of this.carried) releaseFood(food);
    this.carried.clear();
    this.trayDishes.clear();
    this.transferring.clear();
    this.ownItems.clear();
    this.ownKept.clear();
    this.leavingDishes.clear();
    this.ownPlayedIds.clear();
    this.ownSynced = false;
    // The tray refills from the hand on show unless a newer one is pending: main.ts only resends a hand whose cards
    // changed, and a new seat order alone does not change them.
    if (this.hand.length > 0) this.pendingHand ??= this.hand;
    this.hand = [];
    this.selected = this.hovered = this.lastPick = null;
    this.heldId = null;
    copyPose(this.stickPose, this.restPose(this.stickGoal));
    this.fx.clear();
    this.trayShift = 0;
    this.placeTrays();
    for (const tray of this.trays) this.setTrayDome(tray, tray.seat === 0 && !this.covered ? 1 : 0, true);
  }

  private syncSeats(): void {
    const n = this.players.length;
    const selfIdx = this.players.findIndex((p) => p.id === this.selfId);
    this.selfIndex = selfIdx >= 0 ? selfIdx : 0;
    const wanted = n === 0 ? 6 : n;
    const seatOrder = JSON.stringify([this.selfId, this.players.map((p) => p.id)]);
    // A table emptied since the last sync (the lobby between two matches, leaving) ends the match, also when the next
    // view replaced the empty one before a frame ran (a rematch with the same seats while the tab is hidden).
    if (seatOrder !== this.seatOrder || this.tableCleared) {
      this.resetDraft();
      this.seatOrder = seatOrder;
    }
    // The emptied table took the opponents' seats with it: they are built again from this view, plates and kept desserts
    // placed directly, as after a frame in the lobby (a recycled card id must not keep the previous match's model).
    if (this.tableCleared) for (const id of [...this.seats.keys()]) this.removeSeat(id);
    this.tableCleared = false;
    if (wanted !== this.trays.length) {
      this.rebuildTrays(wanted);
      const own = this.ownTray();
      if (own) this.setTrayDome(own, this.covered ? 0 : 1, true);
    }
    // Opponent seats
    const keep = new Set<string>();
    this.players.forEach((p, i) => {
      if (p.id === this.selfId || (selfIdx < 0 && i === 0)) return;
      keep.add(p.id);
      const seatIndex = (i - this.selfIndex + n) % n;
      let seat = this.seats.get(p.id);
      const fresh = !seat;
      if (!seat) {
        seat = this.makeSeat(p);
        this.seats.set(p.id, seat);
      }
      if (seat.buddy.avatar !== (p.avatar ?? DEFAULT_AVATAR)) {
        seat.buddy.dispose();
        seat.buddy = this.makeBuddy(p, seat.root);
      }
      seat.buddy.setName(p.name);
      seat.index = seatIndex;
      this.positionSeat(seat, seatIndex);
      this.syncKept(seat.kept, seat.board, p.desserts, seat.items, 'low', !fresh);
      this.syncItems(seat.items, seat.plate, p.played, 0.42, 'low', !fresh, seat);
      this.layoutItems(seat.items, 8, 0.43, 0.48, PLATTER_WELL_Y);
      this.layoutKept(seat.kept, SEAT_BOARD, SEAT_KEPT_BASE);
    });
    for (const id of [...this.seats.keys()]) if (!keep.has(id)) this.removeSeat(id);
    this.lookDirty = true;
    this.placeOwnPlate();
  }

  /** Take an opponent's seat off the table: its dishes, kept desserts, buddy and furniture. */
  private removeSeat(id: string): void {
    const seat = this.seats.get(id);
    if (!seat) return;
    for (const d of [...seat.items.values(), ...seat.kept.values()]) this.dropDish(d);
    seat.buddy.dispose();
    for (const extra of seat.extras) releaseFood(extra);
    seat.root.removeFromParent();
    this.seats.delete(id);
  }

  private seatFurniture: THREE.Group | null = null;

  /**
   * Opponent seat template (cloned per seat): placemat, a joined hinoki stand lifting its stoneware platter above
   * the domed trays, a hot-water tap and condiment caddy at the belt edge, and a stool with a seigaiha cushion.
   */
  private makeSeatFurniture(): THREE.Group {
    if (this.seatFurniture) return this.seatFurniture.clone(true);
    const root = new THREE.Group();
    const mat = this.placemat(4.2, 1.3);
    mat.position.set(0, MAT_Y, 0.15);
    root.add(mat);
    // Only the stand casts: fittings and the stool sit in the counter's shadow anyway.
    const b = new Batch(false);
    const K = this.kit;
    const top = COUNTER_Y + 0.3;
    const at = (x: number, y: number, z: number, yaw = 0): THREE.Matrix4 => new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z);
    const shelfThickness = 0.055, legHeight = top - shelfThickness - MAT_TOP;
    b.add(new RoundedBoxGeometry(3.8, shelfThickness, 1.2, 1, 0.02), K.mat('hinoki'), at(0, top - shelfThickness / 2, 0.05), { uv: { scale: 1.6, grain: 0 }, cast: true });
    for (const x of [-1.5, 1.5]) {
      b.add(new RoundedBoxGeometry(0.17, legHeight, 0.8, 1, 0.022), K.mat('walnut'), at(x, MAT_TOP + legHeight / 2, 0.05), { uv: { scale: 1, grain: 1 }, cast: true });
      for (const z of [-0.35, 0.45]) b.add(new THREE.BoxGeometry(0.086, 0.045, 0.022), K.mat('hinoki'), at(x, COUNTER_Y + 0.127, z));
    }
    // Fittings stay near the seat centre: at 8 seats the neighbours' ends reach into the own seat's counter.
    addHotWaterTap(b, K, at(0.95, COUNTER_Y, -0.68));
    addCaddy(b, K, at(-0.95, COUNTER_Y, -0.68));
    const stoolProfile = (pts: [number, number][]): THREE.LatheGeometry => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 28);
    const shell = stoolProfile([[0, -0.096], [0.37, -0.096], [0.443, -0.081], [0.498, -0.043], [0.534, -0.02],
      [0.552, 0.017], [0.549, 0.045], [0.528, 0.064], [0.496, 0.07], [0, 0.07]]);
    const cushion = stoolProfile([[0, 0.058], [0.48, 0.058], [0.513, 0.07], [0.527, 0.091], [0.518, 0.114],
      [0.523, 0.122], [0.514, 0.133], [0.482, 0.154], [0.39, 0.172], [0.29, 0.18], [0, 0.18]]);
    b.add(shell, K.mat('walnut'), at(0, STOOL_Y, STOOL_Z), { uv: { scale: 0.95, grain: 0 } });
    b.add(cushion, K.mat('cushion'), at(0, STOOL_Y, STOOL_Z), { uv: { scale: 0.73, grain: 0 } });
    const heelY = STOOL_FLOOR + 0.06, seatY = STOOL_Y - 0.044;
    const heelR = 0.468, mortiseR = 0.329;
    const railY = STOOL_FLOOR + 0.58;
    const railR = THREE.MathUtils.lerp(heelR, mortiseR, (railY - heelY) / (seatY - heelY));
    const foot = new THREE.CylinderGeometry(0.044, 0.049, 0.04, 10);
    const leg = new THREE.CylinderGeometry(0.06, 0.038, 1, 10);
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      const x = Math.cos(a), z = Math.sin(a);
      const bottom = new THREE.Vector3(x * heelR, heelY, STOOL_Z + z * heelR);
      const end = new THREE.Vector3(x * mortiseR, seatY, STOOL_Z + z * mortiseR);
      const d = end.clone().sub(bottom);
      const rotation = new THREE.Quaternion().setFromUnitVectors(up, d.clone().normalize());
      const m = new THREE.Matrix4().compose(bottom.clone().lerp(end, 0.5), rotation, new THREE.Vector3(1, d.length(), 1));
      b.add(leg, K.mat('walnut'), m, { uv: { scale: 1, grain: 1 } });
      b.add(foot, K.mat('steelDark'), at(bottom.x, heelY - 0.02, bottom.z));
    }
    b.add(new THREE.TorusGeometry(railR, 0.022, 7, 32).rotateX(Math.PI / 2), K.mat('brass'), at(0, railY, STOOL_Z));
    // Dessert shelf stand: two walnut posts on the counter behind the platter.
    for (const x of [-0.62, 0.62]) b.add(new RoundedBoxGeometry(0.05, SHELF_Y, 0.05, 1, 0.01), K.mat('walnut'), at(x, COUNTER_Y + SHELF_Y / 2, SHELF_Z), { uv: { scale: 1, grain: 1 } });
    b.flush(root);
    // Kept desserts wait on a shelf on its stand, where domes and dishes never hide them.
    const desserts = this.dessertBoard(SEAT_BOARD, false);
    desserts.name = 'seat-desserts';
    desserts.position.set(0, COUNTER_Y + SHELF_Y, SHELF_Z);
    root.add(desserts);
    const plate = new THREE.Group();
    plate.name = 'seat-plate';
    plate.position.set(0, top, 0.05);
    plate.rotation.y = Math.PI; // dishes face the middle of the restaurant (towards the camera)
    const platter = new THREE.Mesh(K.seatPlatter(), K.mat('stoneware'));
    platter.receiveShadow = true;
    plate.add(platter);
    root.add(plate);
    this.seatFurniture = root;
    return root.clone(true);
  }

  private makeSeat(p: ScenePlayer): Seat {
    const root = this.makeSeatFurniture();
    const plate = root.getObjectByName('seat-plate');
    if (!(plate instanceof THREE.Group)) throw new Error('Seat plate missing');
    const cup = createFood('tea', undefined, { detail: 'low' });
    cup.scale.setScalar(0.5);
    cup.position.set(1.95, MAT_TOP, 0.4);
    root.add(cup);
    const board = root.getObjectByName('seat-desserts');
    if (!(board instanceof THREE.Group)) throw new Error('Seat dessert board missing');
    const seat: Seat = { playerId: p.id, index: 0, root, plate, items: new Map(), board, kept: new Map(), buddy: this.makeBuddy(p, root), extras: [cup] };
    this.scene.add(root);
    return seat;
  }

  /** The seat's buddy on its stool, already turned and talking as the seat last was. */
  private makeBuddy(p: ScenePlayer, root: THREE.Group): SeatAvatar {
    const buddy = new SeatAvatar(p.avatar ?? DEFAULT_AVATAR, p.name, this.speakerBadge, (hashString(p.id) % 1000) / 1000);
    buddy.root.position.set(0, CUSHION_TOP, STOOL_Z);
    buddy.setSpeaking(this.speaking.has(p.id));
    root.add(buddy.root);
    return buddy;
  }

  /** Seat root sits on the counter just outside the belt, local +z pointing away from the oval centre. */
  private positionSeat(seat: Seat, seatIndex: number): void {
    const p = pathAt(this.seatS(seatIndex), BELT_W / 2 + 0.95);
    seat.root.position.set(p.x, 0, p.z);
    seat.root.rotation.y = Math.atan2(p.nx, p.nz);
  }

  /**
   * Diff a played list into a plate: keep, swap the model when the face changes (a takeout box dropping over a flipped
   * dish), or add. New dishes hop from the seat's tray (opponents), arrive by chopsticks (own picks from the tray), come
   * back from the plate into the tray (utensils), or settle from above (dishes from elsewhere). `animate` is false for
   * the first sync of a plate (reload, rejoin): dishes then appear in place.
   */
  private syncItems(items: Map<string, Dish>, parent: THREE.Group, played: ScenePlayedCard[], base: number, detail: 'high' | 'low', animate: boolean, seat?: Seat): void {
    const live = new Set<string>();
    for (const c of played) {
      live.add(c.id);
      const v = this.playedVisual(c);
      const key = `${v.type}:${v.variant ?? ''}${v.special ? ':so' : ''}`;
      const existing = items.get(c.id);
      if (existing && existing.key === key) {
        existing.restsOn = c.onWasabi ?? null;
        continue;
      }
      const dish = this.makeDish({ id: c.id, type: v.type, variant: v.variant, base, plate: false, detail, pickable: false, special: v.special });
      dish.restsOn = c.onWasabi ?? null;
      parent.add(dish.root);
      items.set(c.id, dish);
      if (existing) {
        // Face change (takeout box, copy): the new model drops over the old one, which goes once it is covered.
        dish.slot.copy(existing.slot);
        dish.flight = { from: existing.slot.clone().add(new THREE.Vector3(0, 0.55, 0)), t: 0, duration: 0.42, arc: 0, delay: 0, fromScale: 1 };
        dish.scale = 1;
        this.retire(existing, 0.32);
      } else if (items === this.ownItems && this.transferring.has(c.id)) {
        dish.awaiting = true;
        dish.scale = 1;
      } else if (!animate) {
        dish.scale = 1;
      } else if (seat) {
        // Opponent reveal: the dish hops out from under the seat's dome onto its platter.
        const from = this.trayPoint(seat.index, parent);
        dish.flight = { from, t: 0, duration: 0.62, arc: 0.55, delay: 0, fromScale: 0.7 };
        dish.scale = 1;
      } else {
        dish.flight = { from: new THREE.Vector3(0, 0.8, -0.35), t: 0, duration: 0.5, arc: 0, delay: 0, fromScale: 1 };
        dish.scale = 1;
      }
    }
    for (const [id, d] of items) {
      if (live.has(id)) continue;
      items.delete(id);
      // Chopsticks used as a bonus go back into the hand: into the open tray (fillTray), or with the hand being passed
      // into the outgoing tray before its dome closes (queuePass). Everything else clears with a sink.
      if (items === this.ownItems && this.hand.some((c) => c.id === id) && !this.trayDishes.has(id)) this.returning.set(id, d);
      else if (items === this.ownItems && animate && this.passQueued && d.key.startsWith('chopsticks:')) this.outgoing.push(d);
      else this.retire(d, animate ? this.clearDelay(items.size) : 0);
    }
  }

  /** Dishes leaving together (end of round) clear in a quick ripple instead of all at once. */
  private clearDelay(remaining: number): number {
    return Math.min(0.5, remaining * 0.035);
  }

  /** Own plate dishes whose card went back into the hand (chopsticks, spoon): fillTray carries them to the tray. */
  private readonly returning = new Map<string, Dish>();

  /** Chopsticks returning into a hand that is passed in the same view (see syncItems and queuePass). */
  private readonly outgoing: Dish[] = [];
  /** A pass was queued by the hand change being reconciled now. */
  private passQueued = false;

  /** Carry returning chopsticks from the plate into the tray that is about to leave. */
  private sendOutgoing(): void {
    const own = this.ownTray();
    for (const d of this.outgoing.splice(0)) {
      if (!own || d.root.parent === null) {
        this.retire(d);
        continue;
      }
      own.content.updateWorldMatrix(true, false);
      const from = own.content.worldToLocal(d.root.getWorldPosition(new THREE.Vector3()));
      own.content.add(d.root);
      d.base = DISH_SCALE;
      d.flight = { from, t: 0, duration: 0.6, arc: 0.4, delay: 0, fromScale: 1.05 };
      this.trayDishes.set(d.id, d);
    }
    this.layoutTray();
  }

  /**
   * Utensils on their way back into the hand go once the tray shows them (an instant fill under the dome) or the hand no
   * longer holds them. One the tray does not show yet but the latest hand holds stays for the fill that shows it: with
   * several fills queued (a bonus answered mid-choreography) an older one runs first.
   */
  private flushReturns(): void {
    for (const [id, d] of this.returning) {
      if (this.hand.some((c) => c.id === id) && !this.trayDishes.has(id)) continue;
      this.retire(d);
      this.returning.delete(id);
    }
  }

  /** Where seat `index`'s tray rests, in `space` (an object's local frame). */
  private trayPoint(index: number, space: THREE.Object3D): THREE.Vector3 {
    const p = pathAt(this.seatS(index));
    const v = new THREE.Vector3(p.x, BELT_Y + 0.12, p.z);
    space.updateWorldMatrix(true, false);
    return space.worldToLocal(v);
  }

  /**
   * Kept desserts: a dessert moving from `played` to `desserts` (round end) leaves its plate and hops to the board;
   * desserts that are already kept stay; ones that vanish (rematch) clear.
   */
  private syncKept(kept: Map<string, Dish>, board: THREE.Group, desserts: SceneCard[], played: Map<string, Dish>, detail: 'high' | 'low', animate: boolean): void {
    const live = new Set(desserts.map((c) => c.id));
    for (const [id, d] of kept) {
      if (live.has(id)) continue;
      kept.delete(id);
      this.retire(d, animate ? this.clearDelay(kept.size) : 0);
    }
    let order = 0;
    for (const c of desserts) {
      if (kept.has(c.id)) continue;
      const dish = this.makeDish({ id: c.id, type: c.type, variant: c.variant, base: board === this.ownBoard ? OWN_KEPT_BASE : SEAT_KEPT_BASE, plate: false, detail, pickable: false });
      board.add(dish.root);
      kept.set(c.id, dish);
      const from = played.get(c.id);
      if (kept === this.ownKept && this.transferring.has(c.id)) {
        // Carried from the tray (played on the last turn): it appears when the sticks set it down.
        dish.awaiting = true;
        dish.scale = 1;
      } else if (from && animate) {
        if (from.awaiting) this.flushSteps();
        board.updateWorldMatrix(true, false);
        const start = board.worldToLocal(from.root.getWorldPosition(new THREE.Vector3()));
        const scale = from.holder.getWorldScale(new THREE.Vector3()).x / (dish.base * board.getWorldScale(new THREE.Vector3()).x);
        dish.flight = { from: start, t: 0, duration: 0.72, arc: 0.5, delay: order * 0.16, fromScale: scale };
        dish.scale = 1;
        played.delete(c.id);
        this.dropDish(from);
        order++;
      } else {
        dish.scale = animate ? 0 : 1;
        if (from) {
          played.delete(c.id);
          this.dropDish(from);
        }
      }
    }
  }

  private readonly leavingDishes = new Set<Dish>();
  private flagMat: THREE.Material | null = null;
  private flagTemplate: THREE.Group | null = null;

  private specialFlag(): THREE.Group {
    if (this.flagTemplate) return this.flagTemplate.clone(true);
    this.flagMat ??= new THREE.MeshStandardMaterial({
      map: canvasTex(128, 64, (ctx, w, h) => {
        ['#ff5d5d', '#ff9f43', '#ffd84d', '#62c46b', '#4fa3ff', '#9b6bff'].forEach((c, i) => {
          ctx.fillStyle = c;
          ctx.fillRect(0, (i * h) / 6, w, h / 6 + 1);
        });
      }),
      side: THREE.DoubleSide,
      roughness: 0.6,
    });
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.9, 6), new THREE.MeshStandardMaterial({ color: '#e7cfa6' }));
    pole.position.y = 0.45;
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.2), this.flagMat);
    flag.position.set(0.17, 0.78, 0);
    g.add(pole, flag);
    g.position.set(0.42, 0, -0.2);
    g.rotation.z = -0.1;
    this.flagTemplate = g;
    return g.clone(true);
  }

  /** Grid slots on a plate surface at height `y`; a nigiri on wasabi sits on the (gently squashed) wasabi mound. */
  private layoutItems(items: Map<string, Dish>, cols: number, dx: number, dz: number, y: number, offsetX = 0): void {
    const list = [...items.values()];
    const flat = list.filter((d) => !this.stackBase(items, d));
    const n = flat.length;
    const rows = Math.max(1, Math.ceil(n / cols));
    flat.forEach((d, i) => {
      const row = Math.floor(i / cols);
      const inRow = Math.min(cols, n - row * cols);
      const col = i % cols;
      d.slot.set((col - (inRow - 1) / 2) * dx + offsetX, y, (row - (rows - 1) / 2) * dz);
      d.squashTarget = 1;
    });
    for (const d of list) {
      const base = this.stackBase(items, d);
      if (!base) continue;
      base.squashTarget = WASABI_SQUASH;
      // On the back of the mound, so the wasabi's face at its front stays in view under the nigiri's overhang.
      const back = WASABI_BACK * (base.bounds.max.z - base.bounds.min.z) * base.model * base.base;
      d.slot.set(base.slot.x + 0.04 * base.base, base.slot.y + this.topOf(base, WASABI_SQUASH) - WASABI_SINK * base.base, base.slot.z - back);
    }
  }

  /** Kept desserts in rows on a board top; they only shrink below their base size when the board is crowded. */
  private layoutKept(items: Map<string, Dish>, board: { width: number; depth: number; height: number }, maxBase: number): void {
    const list = [...items.values()];
    const n = list.length;
    if (n === 0) return;
    const foot = Math.max(...list.map((d) => Math.max(d.bounds.max.x - d.bounds.min.x, d.bounds.max.z - d.bounds.min.z)));
    let best = { rows: 1, cols: n, cell: 0 };
    for (let rows = 1; rows <= 4; rows++) {
      const cols = Math.ceil(n / rows);
      const cell = Math.min((board.width - 0.05) / cols, (board.depth - 0.03) / rows);
      if (cell > best.cell + 1e-6) best = { rows, cols, cell };
    }
    const base = Math.min(maxBase, (best.cell * 0.94) / foot);
    const rows = Math.ceil(n / best.cols);
    list.forEach((d, i) => {
      const row = Math.floor(i / best.cols);
      const inRow = Math.min(best.cols, n - row * best.cols);
      d.slot.set(((i % best.cols) - (inRow - 1) / 2) * best.cell, board.height, (row - (rows - 1) / 2) * best.cell);
      d.base = base;
    });
  }

  /* ---------------------------------------------------------------------------------------------
   * Hand and tray
   * ------------------------------------------------------------------------------------------- */

  private applyHand(next: SceneCard[]): void {
    const prev = this.hand;
    this.hand = next;
    const own = this.ownTray();
    if (!own) return;
    const prevIds = new Set(prev.map((c) => c.id));
    const overlap = next.some((c) => prevIds.has(c.id));
    if (this.selected && !next.some((c) => c.id === this.selected)) this.selected = null;
    if (prev.length > 0 && next.length > 0 && !overlap) {
      if (this.trays.length > 1) {
        this.passQueued = true;
        this.queuePass(next);
      }
      // Solo table: swap contents under the dome.
      else this.steps.push(this.discardPlayed(), ...this.domeSteps(() => this.fillTray(next, true)));
      return;
    }
    this.steps.push(this.discardPlayed(), { duration: 0, end: () => this.fillTray(next, false) }, this.trayLanding());
  }

  /**
   * Waits in the queue until the dishes dropping into the tray (and utensils flying back from the plate) have landed, so
   * the cloche never comes down over them: neither its own closing once the queue drains nor a pass right after. A
   * backlog that completes the beat lands them at once.
   */
  private trayLanding(): Step {
    return {
      duration: 0,
      expand: () => {
        let left = 0;
        for (const d of this.trayDishes.values()) if (d.flight) left = Math.max(left, Math.max(0, d.flight.delay) + (1 - d.flight.t) * d.flight.duration);
        if (left === 0) return [];
        return [{
          duration: left,
          end: () => {
            for (const d of this.trayDishes.values()) {
              if (!d.flight) continue;
              d.flight = null;
              d.root.position.copy(d.slot);
              this.land(d);
            }
          },
        }];
      },
    };
  }

  /**
   * The held pick (see lastPick) whose card has left the hand without reaching the plate was played and discarded (a
   * miso that clashed): it dissolves in the sticks. Any other dish still in the sticks was not played.
   */
  private discardPlayed(): Step {
    return {
      duration: 0,
      expand: () => {
        const id = this.heldId;
        const played = id !== null && id === this.lastPick && !this.transferring.has(id) && !this.hand.some((c) => c.id === id);
        this.lastPick = null;
        return played ? this.discardMoves(id) : [];
      },
    };
  }

  /** Fill the own tray. `instant` places dishes without arrival motion (under a closed dome). */
  private fillTray(cards: SceneCard[], instant: boolean): void {
    const own = this.ownTray();
    if (!own) return;
    const keep = new Set(cards.map((c) => c.id));
    for (const [id, d] of this.trayDishes) {
      if (keep.has(id) || this.transferring.has(id)) continue;
      if (this.heldId === id) this.heldId = null;
      this.retire(d);
      this.trayDishes.delete(id);
    }
    // New dishes drop in (a utensil flies back from the plate) only while the cloche is fully up: under a closed or
    // moving one they are simply in place when it lifts, since the way down would pass through its shell.
    const visible = !instant && own.domeTarget === 1 && own.domeOpen >= 0.999;
    const arrivals: Dish[] = [];
    const placed: Dish[] = [];
    for (const c of cards) {
      if (this.trayDishes.has(c.id)) continue;
      const dish = this.makeDish({ id: c.id, type: c.type, variant: c.variant, base: DISH_SCALE, plate: true, detail: 'high', pickable: true });
      own.content.add(dish.root);
      this.trayDishes.set(c.id, dish);
      (visible ? arrivals : placed).push(dish);
      // Slice each new recipe for its grip now, while the player reads the hand, not in the frame the sticks reach for it.
      const { type, variant, detail } = dish.visual, at = dish.traits.grip.at;
      this.whenIdle([() => foodOutlines(type, variant, { detail }, gripSlices(at))]);
    }
    this.layoutTray();
    for (const d of placed) {
      d.scale = 1;
      d.root.position.copy(d.slot);
    }
    for (const d of arrivals) {
      const back = this.returning.get(d.id);
      d.scale = 1;
      if (back) {
        // A utensil returning to the hand: from its place on the plate back onto a kaiten plate in the tray.
        own.content.updateWorldMatrix(true, false);
        const from = own.content.worldToLocal(back.root.getWorldPosition(new THREE.Vector3()));
        d.flight = { from, t: 0, duration: 0.7, arc: 0.45, delay: 0, fromScale: 1 };
        this.returning.delete(d.id);
        this.dropDish(back);
      } else {
        d.flight = { from: d.slot.clone().add(new THREE.Vector3(0, 0.5, 0)), t: 0, duration: 0.4, arc: 0, delay: 0, fromScale: 1 };
      }
    }
    if (instant) {
      for (const d of this.trayDishes.values()) {
        d.scale = 1;
        d.root.position.copy(d.slot);
      }
    }
    this.flushReturns();
  }

  private layoutTray(): void {
    const list = [...this.trayDishes.values()].filter((d) => !this.transferring.has(d.id) || d.food.parent === d.holder);
    const n = list.length;
    const cols = n <= 5 ? Math.max(n, 1) : Math.ceil(n / 2);
    const rows = n <= 5 ? 1 : 2;
    const dx = Math.min(0.62, (TRAY_L - 0.35) / cols);
    const dz = 0.7;
    list.forEach((d, i) => {
      const row = Math.floor(i / cols);
      const inRow = Math.min(cols, n - row * cols);
      const col = i % cols;
      d.slot.set((col - (inRow - 1) / 2) * dx, 0, rows === 1 ? 0.02 : (row - 0.5) * dz);
      this.fitUnderDome(d);
    });
  }

  /**
   * A tray dish that would reach through the closed cloche where it stands (a tall prop at an end of the tray, where
   * the dome is low) is drawn smaller about its base, just enough to clear it: its cross-sections near the top are
   * checked against the dome above them, only when its bounds say it might reach it.
   */
  private fitUnderDome(d: Dish): void {
    // On its kaiten plate, or (a utensil from the plate going back into the hand) straight on the tray floor.
    const food = d.plate ? KAITEN_FOOD : 1, wellY = d.plate ? KAITEN_WELL : 0;
    const b = d.bounds, unit = d.base * food, well = d.base * wellY;
    const room = (x: number, z: number): number => SushiScene.domeHeight(d.slot.x + unit * x, d.slot.z + unit * z) - DOME_ROOM - well;
    const top = unit * (b.max.y - b.min.y);
    let fit = 1;
    if ([b.min.x, b.max.x].some((x) => [b.min.z, b.max.z].some((z) => top > room(x, z)))) {
      for (const o of foodOutlines(d.visual.type, d.visual.variant, { detail: d.visual.detail }, DOME_SLICES)) {
        const h = unit * (o.y - b.min.y);
        for (let k = 0; k < OUTLINE_STEPS; k++) {
          const x = o.points[k * 2] ?? NaN, z = o.points[k * 2 + 1] ?? NaN;
          if (Number.isNaN(x) || Number.isNaN(z)) continue;
          const r = room(x, z);
          if (h > r) fit = Math.min(fit, Math.max(0.5, r / h));
        }
      }
    }
    d.model = food * fit;
    d.restY = wellY - d.model * b.min.y;
  }

  /* ---------------------------------------------------------------------------------------------
   * Beats: dome, pass, chopstick gestures, transfer
   * ------------------------------------------------------------------------------------------- */

  /** Close the own dome, run `whileClosed`, open it again (unless the tray should stay covered). */
  private domeSteps(whileClosed: () => void): Step[] {
    return [this.domeBeat(() => 0), { duration: 0, end: whileClosed }, this.domeBeat(() => (this.covered ? 0 : 1))];
  }

  /**
   * Lift or lower the own dome as a beat: the dome follows the beat's own clock, so a sped-up or fast-forwarded queue
   * never runs ahead of it (dishes are only swapped once it is really down). `to` is read when the beat starts.
   */
  private domeBeat(to: () => number): Step {
    let from = 0, target = 0;
    const beat: Step = {
      // Estimate for the backlog until the direction is known at start.
      duration: DOME_OPEN,
      start: () => {
        const own = this.ownTray();
        target = to();
        from = own?.domeOpen ?? target;
        beat.duration = from === target ? 0 : target > from ? DOME_OPEN : DOME_CLOSE;
        if (from !== target) sfx.play(target > from ? 'trayOpen' : 'trayClose');
        if (own) {
          this.setTrayDome(own, from, true);
          own.domeTarget = target;
        }
      },
      update: (t) => {
        const own = this.ownTray();
        if (own) own.domeOpen = THREE.MathUtils.lerp(from, target, target > from ? ease.inOut(t) : ease.sine(t));
      },
      end: () => {
        const own = this.ownTray();
        if (own) this.setTrayDome(own, target, true);
      },
    };
    return beat;
  }

  /** Start a timed dome lift (or lowering) towards `v` from wherever the dome is now. */
  private setTrayDome(tray: Tray, v: number, instant = false): void {
    // The dome casts a big shadow: any change, even an instant one, needs a shadow-map redraw.
    this.shadowsStale = true;
    if (instant || this.reducedMotion.matches) {
      tray.domeOpen = tray.domeFrom = tray.domeTarget = v;
      tray.domeT = 1;
      return;
    }
    if (tray.domeTarget === v) return;
    tray.domeFrom = tray.domeOpen;
    tray.domeTarget = v;
    tray.domeT = 0;
  }

  /** Hands pass: release whatever the sticks hold, close the dome, the belt carries every tray one seat on. */
  private queuePass(next: SceneCard[]): void {
    const n = this.trays.length;
    const shift = -PERIMETER / n;
    this.steps.push(
      this.discardPlayed(),
      {
        duration: 0,
        expand: () => {
          if (this.outgoing.length === 0) return [];
          // The utensil flies into the leaving tray: under a closed (or closing) cloche it would pass through the shell,
          // so the cloche lifts for it first (a choice had covered the tray) and closes for the pass after.
          const own = this.ownTray();
          const lift = own && (own.domeTarget !== 1 || own.domeOpen < 0.999) ? [this.domeBeat(() => 1)] : [];
          return [...lift, { duration: 0.6, start: () => this.sendOutgoing() }];
        },
      },
      this.domeBeat(() => 0),
      {
        duration: 0,
        end: () => {
          for (const d of this.trayDishes.values()) this.dropDish(d);
          this.trayDishes.clear();
          this.selected = this.hovered = null;
          this.heldId = null;
        },
      },
      {
        duration: 1.3,
        start: () => {
          sfx.play('belt');
          this.passBase = this.beltOffset;
        },
        update: (t) => {
          const k = ease.inOut(t);
          this.trayShift = shift * k;
          this.beltOffset = this.passBase + shift * k;
        },
        end: () => {
          this.trayShift = 0;
          this.beltOffset = this.passBase + shift;
          for (const t of this.trays) t.seat = (t.seat + 1) % n;
          this.placeTrays();
          this.fillTray(next, true);
        },
      },
      this.domeBeat(() => (this.covered ? 0 : 1)),
    );
  }

  private passBase = 0;

  /**
   * Chopstick gesture: ease the pair from wherever it is to `goal` (re-evaluated every frame). With `hold` the pair is
   * gripping something that moves (lift, lower, carry): it stays exactly on `goal` instead of easing towards it.
   */
  private stickMove(duration: number, goal: (out: StickPose) => StickPose, hooks: Pick<Step, 'start' | 'update' | 'end'> & { hold?: boolean } = {}): Step {
    return {
      duration,
      sticks: { goal, hold: hooks.hold ?? false },
      start: () => {
        copyPose(this.stickFrom, this.stickPose);
        hooks.start?.();
      },
      update: hooks.update,
      end: hooks.end,
    };
  }

  /**
   * Tray dish `id`, or (when it has gone) a goal that leaves the sticks where they are. The dish's model is posed first:
   * a beat that ends between frames reads its goal before the dish update has applied the beat's last lift.
   */
  private gripGoal(id: string, open: boolean, raise: number): (out: StickPose) => StickPose {
    return (out) => {
      const d = this.trayDishes.get(id);
      if (!d) return copyPose(out, this.stickPose);
      this.poseFood(d);
      return this.gripPose(d, open, raise, out);
    };
  }

  /** The sticks hold dish `id` while it rises (or sinks) to `lift` world units above its plate. */
  private liftMove(id: string, lift: number, duration: number, end?: () => void): Step {
    let from = 0;
    return this.stickMove(duration, this.gripGoal(id, false, 0), {
      hold: true,
      start: () => {
        from = this.trayDishes.get(id)?.lift ?? 0;
      },
      update: (t) => {
        const d = this.trayDishes.get(id);
        if (d) d.lift = THREE.MathUtils.lerp(from, lift / d.base, ease.inOut(t));
      },
      end,
    });
  }

  /** Reach over the dish, open, come down around it, close on it and (optionally) lift it off its plate. */
  private graspMoves(id: string, lift: number): Step[] {
    const dish = (): Dish | undefined => this.trayDishes.get(id);
    return [
      // A new grasp plans afresh how to take the dish (the hand may be elsewhere since the last one).
      this.stickMove(0.34, this.gripGoal(id, true, REACH_CLEAR), { start: () => {
        const d = dish();
        if (d) d.gripPlan = null;
      } }),
      this.stickMove(0.16, this.gripGoal(id, true, 0)),
      this.stickMove(0.12, this.gripGoal(id, false, 0), { end: () => {
        if (dish()) {
          this.heldId = id;
          sfx.play('grasp');
        }
      } }),
      this.liftMove(id, lift, lift > 0 ? 0.24 : 0),
    ];
  }

  /** Lower the held dish back onto its plate (unless it never left it), open, rise clear. Planned when reached. */
  private releaseMoves(id: string): Step[] {
    const lifted = (this.trayDishes.get(id)?.lift ?? 0) > 0;
    return [
      ...(lifted ? [this.liftMove(id, 0, 0.2, () => {
        const d = this.trayDishes.get(id);
        if (d) this.land(d);
      })] : []),
      this.stickMove(0.1, this.gripGoal(id, true, 0), { end: () => {
        if (this.heldId === id) this.heldId = null;
      } }),
      this.stickMove(0.16, this.gripGoal(id, true, REACH_CLEAR)),
    ];
  }

  /** The held dish lifts a little and dissolves between the sticks (soups with a last wisp of steam), then they open. */
  private discardMoves(id: string): Step[] {
    const dish = (): Dish | undefined => this.trayDishes.get(id);
    let from = 0;
    return [
      this.stickMove(0.42, this.gripGoal(id, false, 0), {
        hold: true,
        start: () => {
          const d = dish();
          if (!d) return;
          from = d.lift;
          d.scaleTarget = 0;
          sfx.play('dissolve');
          if (d.traits.landing === 'steam' && !this.reducedMotion.matches && this.fxVisible(d)) this.steamFrom(d, () => this.fxVisible(d));
        },
        update: (t) => {
          const d = dish();
          if (d) d.lift = from + (0.08 * ease.out(t)) / d.base;
        },
        end: () => {
          const d = dish();
          if (d) {
            this.trayDishes.delete(id);
            this.retire(d);
          }
          if (this.heldId === id) this.heldId = null;
        },
      }),
      this.stickMove(0.12, (out) => {
        copyPose(out, this.stickFrom).gap = 0.06;
        return out;
      }),
      // Then home, rising out of the tray first (a stick move hops), unless a selection takes them on: easing straight back
      // they would drag across the tray's rim, and the cloche may be about to close (a pass).
      { duration: 0, expand: () => (this.heldId === null && this.selected === null ? [this.stickMove(0.36, (out) => this.restPose(out))] : []) },
    ];
  }

  /** Supersede queued selection gestures and plan towards the current selection from wherever the sticks end up. */
  private planSelection(): void {
    while (this.steps.length > 0) {
      const last = this.steps[this.steps.length - 1];
      if (!last || last.tag !== 'select' || (this.steps.length === 1 && this.stepStarted)) break;
      this.steps.pop();
    }
    this.steps.push({ duration: 0, tag: 'select', estimate: 0.9, expand: () => this.selectionMoves().map((m) => ({ ...m, tag: 'select' as const })) });
  }

  private selectionMoves(): Step[] {
    // At the reveal the UI clears its selection before this plans: the held pick that was just played (its card has left
    // the hand) stays in the sticks for its transfer, or for its discard (a miso that clashed never reaches the plate),
    // instead of being set down first. A dish still in the sticks that was not the pick is set down.
    const held = this.heldId;
    if (held !== null && (this.transferring.has(held) || (held === this.lastPick && !this.hand.some((c) => c.id === held)))) return [];
    const want = this.selected !== null && this.trayDishes.has(this.selected) && !this.transferring.has(this.selected) ? this.selected : null;
    if (want === this.heldId) {
      // Picked again while it was being set down: raise it back up.
      const d = want === null ? undefined : this.trayDishes.get(want);
      return d && Math.abs(d.lift * d.base - HOLD_LIFT) > 1e-4 ? [this.liftMove(d.id, HOLD_LIFT, 0.24)] : [];
    }
    const moves: Step[] = [];
    if (this.heldId) moves.push(...this.releaseMoves(this.heldId));
    // The sticks only reach in under a lifted cloche: just revealed (the cloche follows once the queue drains), it is
    // lifted first; while the tray is covered they wait at the rest, and uncovering plans the grasp again.
    const own = this.ownTray();
    const up = !own || (own.domeTarget === 1 && own.domeOpen >= 0.9);
    if (want && (up || !this.covered)) {
      if (!up) moves.push(this.domeBeat(() => 1));
      moves.push(...this.graspMoves(want, HOLD_LIFT));
    } else moves.push(this.stickMove(0.36, (out) => this.restPose(out)));
    return moves;
  }

  /** Chopsticks lift a dish off its kaiten plate and set it down in its slot on the own plate. */
  private queueTransfer(id: string): void {
    const source = this.trayDishes.get(id);
    if (!source || this.transferring.has(id)) return;
    this.transferring.add(id);
    this.steps.push({ duration: 0, estimate: 1.9, expand: () => this.transferMoves(id, source) });
  }

  private transferMoves(id: string, source: Dish): Step[] {
    if (this.trayDishes.get(id) !== source) {
      this.finishTransfer(id, null);
      return [];
    }
    const moves: Step[] = [];
    // The sticks never reach through the cloche: lift it first if the tray is covered (reload, late view) or the cloche
    // is on its way down (a bonus answered just as it started closing after the previous transfer).
    const own = this.ownTray();
    if (own && (own.domeTarget !== 1 || own.domeOpen < 0.9)) moves.push(this.domeBeat(() => 1));
    if (this.heldId && this.heldId !== id) moves.push(...this.releaseMoves(this.heldId));
    if (this.heldId !== id) moves.push(...this.graspMoves(id, 0));
    // Decide on the carry once the dish is in the sticks: if its card left the plate meanwhile (a miso discarded after
    // the bonus choices), it dissolves where it is instead of flying to a slot that no longer exists.
    moves.push({ duration: 0, expand: () => (this.transferTarget(id) && this.trayDishes.get(id) === source ? this.carryMoves(id, source) : this.abandonTransfer(id)) });
    return moves;
  }

  private abandonTransfer(id: string): Step[] {
    this.transferring.delete(id);
    return this.heldId === id ? this.discardMoves(id) : [];
  }

  private carryMoves(id: string, source: Dish): Step[] {
    const moves: Step[] = [];
    const from = new THREE.Vector3(), to = new THREE.Vector3(), p = new THREE.Vector3();
    const fromQ = new THREE.Quaternion(), toQ = new THREE.Quaternion();
    let fromS = 1;
    let toS = 1;
    let height = 0.5;
    const aim = (): void => {
      const t = this.transferTarget(id);
      if (!t) return;
      t.root.position.copy(t.slot);
      t.holder.scale.setScalar(t.base);
      t.food.position.y = t.restY;
      // Its plate or dessert tray may still be moving (a dessert tray grows in with its first dessert).
      t.root.updateWorldMatrix(true, true);
      t.food.getWorldPosition(to);
      t.food.getWorldQuaternion(toQ);
      toS = t.food.getWorldScale(p).x;
    };
    moves.push(this.stickMove(0, (out) => copyPose(out, this.stickPose), {
      end: () => {
        // Lift the model off its kaiten plate into the world; the empty plate clears from the tray.
        this.scene.attach(source.food);
        this.carried.add(source.food);
        sfx.play('carry');
        source.food.getWorldPosition(from);
        source.food.getWorldQuaternion(fromQ);
        fromS = source.food.getWorldScale(p).x;
        aim();
        height = Math.max(from.y, to.y) + CARRY_CLEAR + from.distanceTo(to) * 0.08 - Math.min(from.y, to.y);
        this.trayDishes.delete(id);
        this.retire(source);
        if (this.heldId === id) this.heldId = null;
      },
    }));
    const carry = (t: number): void => {
      aim();
      const k = ease.inOut(t);
      // Up off the plate, across above everything, down onto the slot (cubic Bézier through raised control points).
      const u = 1 - k;
      p.set(0, 0, 0)
        .addScaledVector(from, u * u * u)
        .addScaledVector(from.clone().setY(from.y + height), 3 * u * u * k)
        .addScaledVector(to.clone().setY(to.y + height * 0.8), 3 * u * k * k)
        .addScaledVector(to, k * k * k);
      source.food.position.copy(p);
      source.food.quaternion.slerpQuaternions(fromQ, toQ, k);
      source.food.scale.setScalar(THREE.MathUtils.lerp(fromS, toS, k));
    };
    moves.push(this.stickMove(CARRY, (out) => this.gripPose(source, false, 0, out), { hold: true, update: carry, end: () => carry(1) }));
    moves.push(this.stickMove(0.1, (out) => this.gripPose(source, true, 0, out), { end: () => this.finishTransfer(id, source) }));
    moves.push(this.stickMove(0.16, (out) => {
      const t = this.ownItems.get(id) ?? this.ownKept.get(id);
      return t ? this.gripPose(t, true, REACH_CLEAR, out) : copyPose(out, this.stickPose);
    }));
    return moves;
  }

  /** Where a transfer sets its dish down: the own plate dish (or kept dessert) still waiting for it. */
  private transferTarget(id: string): Dish | undefined {
    const t = this.ownItems.get(id) ?? this.ownKept.get(id);
    return t && t.awaiting ? t : undefined;
  }

  /** The carried model is down: the plate dish takes its place (same transform), with the dish's landing response. */
  private finishTransfer(id: string, source: Dish | null): void {
    this.transferring.delete(id);
    if (source) {
      releaseFood(source.food);
      this.carried.delete(source.food);
    }
    const t = this.transferTarget(id);
    if (t) {
      // The sticks let go of it the way they held the carried model.
      if (source) t.gripPlan = source.gripPlan;
      t.awaiting = false;
      // Shown now (not only at the next dish update), so its landing effects see it.
      t.holder.visible = true;
      t.scale = source && source.key.split(':')[0] === t.key.split(':')[0] ? 1 : 0.6;
      this.land(t);
    }
    if (this.selected === id) this.selected = null;
    this.layoutTray();
  }

  /** Run every queued beat to its end now (state jump). */
  private flushSteps(): void {
    let guard = 0;
    sfx.quietly(() => {
      while (this.steps.length > 0 && guard++ < 50) this.advance(Infinity, 200);
    });
  }

  /* ---------------------------------------------------------------------------------------------
   * Per-frame updates
   * ------------------------------------------------------------------------------------------- */

  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpW = new THREE.Vector3();
  private readonly tmpS = new THREE.Vector3(1, 1, 1);
  private readonly yAxis = new THREE.Vector3(0, 1, 0);

  private updateBelt(dt: number, ambient: number): void {
    const idle = this.idle();
    if (idle) this.beltOffset -= dt * 0.32 * ambient;
    if (this.beltOffset !== this.slatOffset) {
      this.slatOffset = this.beltOffset;
      for (let i = 0; i < this.slatCount; i++) {
        const p = pathAt(i * (PERIMETER / this.slatCount) + this.beltOffset);
        this.tmpQ.setFromAxisAngle(this.yAxis, p.yaw);
        this.tmpV.set(p.x, BELT_Y, p.z);
        this.tmpM.compose(this.tmpV, this.tmpQ, this.tmpS);
        this.slats.setMatrixAt(i, this.tmpM);
      }
      this.slats.instanceMatrix.needsUpdate = true;
      this.placeTrays();
      this.moving = true;
    }
    for (const d of this.decor) {
      d.obj.visible = idle;
      if (!idle) continue;
      const p = pathAt(d.s + this.beltOffset);
      d.obj.position.set(p.x, BELT_Y, p.z);
      d.obj.rotation.y = p.yaw + Math.PI / 2;
    }
    const own = this.ownTray();
    for (const t of this.trays) {
      if (t.domeT < 1) {
        const opening = t.domeTarget > t.domeFrom;
        t.domeT = Math.min(1, t.domeT + dt / (opening ? DOME_OPEN : DOME_CLOSE));
        const k = opening ? ease.inOut(t.domeT) : ease.sine(t.domeT);
        t.domeOpen = THREE.MathUtils.lerp(t.domeFrom, t.domeTarget, k);
        this.moving = true;
      }
      if (t === own && t.domeTarget === 1 && t.domeOpen > DOME_FX_OPEN && !t.steamed) {
        t.steamed = true;
        this.releaseTraySteam();
      }
      if (t.domeTarget === 0) t.steamed = false;
      const hover = t === own && this.domeHover && t.domeTarget === 0 ? 1 : 0;
      const h0 = t.hover;
      t.hover = damp(t.hover, hover, 10, dt);
      if (Math.abs(t.hover - h0) > 1e-4) this.moving = true;
      const k = t.domeOpen;
      // Lift straight up off the rim first, then swing back and away over the belt.
      const up = Math.min(1, k / 0.35);
      t.dome.position.set(0, DOME_Y + ease.out(up) * 0.32 + ease.in(k) * 5.2 + t.hover * 0.06, -ease.inOut(k) * 1.3);
      t.dome.rotation.set(-ease.inOut(k) * 0.55, 0, 0);
      t.dome.visible = k < 0.995;
    }
  }

  private slatOffset = NaN;

  /** Steam from soups and tea when the cloche comes off the own tray. */
  private releaseTraySteam(): void {
    const own = this.ownTray();
    if (!own || this.reducedMotion.matches) return;
    for (const d of this.trayDishes.values()) {
      if (d.traits.landing !== 'steam' || d.traits.liquid === undefined) continue;
      this.steamFrom(d, () => this.trayDishes.get(d.id) === d && this.fxVisible(d));
    }
  }

  private steamFrom(d: Dish, alive: () => boolean): void {
    const b = d.bounds;
    const liquid = b.min.y + (b.max.y - b.min.y) * (d.traits.liquid ?? 0.9);
    const radius = Math.min(b.max.x - b.min.x, b.max.z - b.min.z) / 2;
    this.fx.steam(d.food, liquid, radius, alive);
  }

  /**
   * Whether effects on this dish can be seen: it is on the table and, for a tray dish (it stands on a kaiten plate), the
   * own cloche is lifted and staying up. Effects end as soon as this turns false, so nothing shows through a dome.
   */
  private fxVisible(d: Dish): boolean {
    if (d.root.parent === null || d.food.parent !== d.holder) return false;
    // Hidden anywhere up the graph (the own platter waits for the fading hero, see showOwnPlate): not drawn, so no fx.
    for (let o: THREE.Object3D | null = d.holder; o; o = o.parent) if (!o.visible) return false;
    if (d.plate === null) return !d.leaving;
    const own = this.ownTray();
    return own !== undefined && own.domeTarget === 1 && own.domeOpen > DOME_FX_OPEN;
  }

  /** A dish was set down: start its landing response (wobble, settle, clack) and, for soups, a ripple and steam. */
  private land(d: Dish): void {
    d.impact = 0;
    if (!this.fxVisible(d)) return;
    sfx.play(LANDING_SOUND[d.traits.landing], { pitch: (Math.random() - 0.5) * 2 });
    if (d.traits.landing !== 'steam' || this.reducedMotion.matches) return;
    const b = d.bounds;
    const liquid = b.min.y + (b.max.y - b.min.y) * (d.traits.liquid ?? 0.9);
    const radius = Math.min(b.max.x - b.min.x, b.max.z - b.min.z) / 2;
    const alive = (): boolean => this.fxVisible(d);
    this.fx.ripple(d.food, liquid + 0.004, radius * 0.78, alive);
    this.fx.steam(d.food, liquid, radius, alive);
  }

  /** Landing response at `t` seconds: [vertical squash amount, vertical hop in model units]. */
  private response(d: Dish, t: number): [number, number] {
    if (!Number.isFinite(t) || t > 1.4) return [0, 0];
    switch (d.traits.landing) {
      case 'jiggle':
        return [0.13 * Math.exp(-4.2 * t) * Math.sin(17 * t), 0];
      case 'steam':
      case 'settle':
        return [0.05 * Math.exp(-9 * t) * Math.sin(19 * t), 0];
      case 'clack':
        return [0.025 * Math.exp(-10 * t) * Math.sin(24 * t), 0.06 * Math.exp(-9 * t) * Math.abs(Math.sin(15 * t))];
      default: {
        const _exhaustive: never = d.traits.landing;
        return _exhaustive;
      }
    }
  }

  /** Model transform inside its holder: resting by its lowest point, lifted, squashed about its base. */
  private poseFood(d: Dish): void {
    const [a, hop] = this.response(d, d.impact);
    const sy = d.model * d.squash * (1 - a);
    const sxz = d.model * (1 + a * 0.5);
    d.food.scale.set(sxz, sy, sxz);
    // Keep the lowest point where it rests: restY places it for the plain model scale.
    d.food.position.y = d.restY + d.bounds.min.y * (d.model - sy) + d.lift + hop;
  }

  private updateDishes(dt: number): void {
    const own = this.ownTray();
    const hoverable = this.enabled && own !== undefined && own.domeOpen > 0.8;
    for (const d of this.trayDishes.values()) {
      if (d.food.parent !== d.holder) continue;
      // A dish being picked up (selected, held or played) lies flat for the sticks.
      const picked = d.id === this.selected || d.id === this.heldId || this.transferring.has(d.id) || d.lift !== 0;
      const tiltTo = hoverable && d.id === this.hovered && !picked ? 1 : 0;
      d.tilt = damp(d.tilt, tiltTo, 12, dt);
      this.settleDish(d, dt);
      // Present the hovered dish: its kaiten plate tips up towards the guest, pivoting on its far rim.
      // The plate stands on its foot ring: pivot on the ring's far edge so it keeps touching the tray.
      const angle = d.tilt * 0.2;
      const grow = 1 + 0.04 * d.tilt;
      d.holder.rotation.x = -angle;
      d.holder.position.y = Math.sin(angle) * KAITEN_FOOT_R * d.base * grow;
      d.holder.scale.multiplyScalar(grow);
      if (d.tilt > 1e-3 && d.tilt < 0.999) this.moving = true;
    }
    for (const d of this.ownItems.values()) this.settleDish(d, dt);
    for (const d of this.ownKept.values()) this.settleDish(d, dt);
    this.updateBoard(this.ownBoard, this.ownKept, dt);
    for (const seat of this.seats.values()) {
      for (const d of seat.items.values()) this.settleDish(d, dt);
      for (const d of seat.kept.values()) this.settleDish(d, dt);
      this.updateBoard(seat.board, seat.kept, dt);
    }
    for (const d of this.leavingDishes) {
      if (d.leaveDelay > 0) {
        d.leaveDelay -= dt;
        this.moving = true;
        continue;
      }
      d.scale = damp(d.scale, 0, 11, dt);
      d.holder.scale.setScalar(Math.max(0.001, d.base * d.scale));
      d.root.position.y -= dt * 0.08 * d.base;
      this.moving = true;
      if (d.scale < 0.02) {
        this.dropDish(d);
        this.leavingDishes.delete(d);
      }
    }
  }

  /** Flights, pop-in scale, squash and landing response for one dish. */
  private settleDish(d: Dish, dt: number): void {
    if (d.awaiting) {
      d.holder.visible = false;
      d.root.position.copy(d.slot);
      d.holder.scale.setScalar(d.base);
      return;
    }
    d.holder.visible = true;
    const f = d.flight;
    let flyScale = 1;
    if (f) {
      if (f.delay > 0) {
        f.delay -= dt;
        d.root.position.copy(f.from);
        flyScale = f.fromScale;
      } else {
        f.t = Math.min(1, f.t + dt / f.duration);
        const k = f.arc > 0 ? ease.inOut(f.t) : ease.out(f.t);
        d.root.position.lerpVectors(f.from, d.slot, k);
        d.root.position.y += Math.sin(Math.PI * k) * f.arc;
        flyScale = THREE.MathUtils.lerp(f.fromScale, 1, k);
        if (f.t >= 1) {
          d.flight = null;
          d.root.position.copy(d.slot);
          this.land(d);
        }
      }
      this.moving = true;
    } else if (d.root.position.distanceToSquared(d.slot) > 1e-8) {
      d.root.position.lerp(d.slot, 1 - Math.exp(-12 * dt));
      this.moving = true;
    } else d.root.position.copy(d.slot);
    const s0 = d.scale, q0 = d.squash;
    d.scale = damp(d.scale, d.scaleTarget, 10, dt);
    d.squash = damp(d.squash, d.squashTarget, 12, dt);
    if (Math.abs(d.scale - s0) > 1e-4 || Math.abs(d.squash - q0) > 1e-4) this.moving = true;
    if (Number.isFinite(d.impact)) {
      d.impact += dt;
      this.moving = true;
      if (d.impact > 1.4) d.impact = Infinity;
    }
    d.holder.scale.setScalar(Math.max(0.001, d.base * d.scale * flyScale));
    this.poseFood(d);
  }

  /**
   * Pose that grips a dish: tips closed on it (or `open` around it), `raise` world units above the grip. The sticks run
   * towards the hand, which sits low and to the right just in front of the camera, so they reach in from the viewer's
   * lower right; they tilt up only as far as needed to pass over the dishes around the one they hold. `pinch` closes
   * across the piece, perpendicular to the sticks; `rim` takes the near rim of its bowl, cup or plate, one tip inside
   * and one outside.
   */
  private gripPose(d: Dish, open: boolean, raise: number, out: StickPose): StickPose {
    const food = d.food;
    food.updateWorldMatrix(true, false);
    const b = d.bounds;
    const s = food.getWorldScale(this.gripS).x;
    const e = food.matrixWorld.elements;
    const ex = this.gripX.set(e[0] ?? 1, 0, e[2] ?? 0).normalize();
    const ez = this.gripZ.set(e[8] ?? 0, 0, e[10] ?? 1).normalize();
    const grip = d.traits.grip;
    // Grip through the centre of the model's slice at the grip height; its outline says where the surface is. Further
    // slices up to the top, and down to 15% of the model's height below the grip (where the sticks' undersides reach),
    // keep them clear. Fractions of the model, so a recipe is measured once whatever its dish's scale at the time.
    d.profile ??= foodOutlines(d.visual.type, d.visual.variant, { detail: d.visual.detail }, gripSlices(grip.at));
    const profile = d.profile;
    const outline = profile[0];
    if (!outline) return out;
    const centre = this.gripC.set(outline.x, outline.y, outline.z).applyMatrix4(food.matrixWorld);
    const handAt = this.handPoint();
    const hand = this.gripH.set(handAt.x - centre.x, 0, handAt.z - centre.z);
    const handReach = hand.length();
    hand.divideScalar(handReach || 1);
    let slope: number;
    if (grip.mode === 'pinch') {
      // Come in along the piece's own axis nearest to the hand, so the sticks run along its sides instead of cutting
      // across a corner; the tips close on its surface either side, across the sticks. The axis is kept through the
      // grasp: a carried dish turning towards its slot turns the sticks with it.
      if (d.gripPlan?.mode !== 'pinch') {
        const alongX = Math.abs(hand.dot(ex)) >= Math.abs(hand.dot(ez));
        d.gripPlan = { mode: 'pinch', alongX, sign: Math.sign((alongX ? hand.dot(ex) : hand.dot(ez)) || 1) };
      }
      hand.copy(d.gripPlan.alongX ? ex : ez).multiplyScalar(d.gripPlan.sign);
      out.axis.set(hand.z, 0, -hand.x);
      // Which parts of the piece the closed pair passes beside depends on its rise (a steeper pair meets a draped fish
      // that a shallower one passes under), and the rise on the neighbours it must clear: place the closed tips for a
      // rise, steepen it for the neighbours, and place them again until it holds. Open or raised poses use the same
      // tips, so the pair comes straight down onto its grip.
      let rise = Math.tan(this.stickElevation((handAt.y - centre.y) / Math.max(0.5, handReach)));
      let [plus, minus] = this.pinchSides(profile, hand, out.axis, ex, ez, s, rise);
      for (let pass = 0; pass < 4; pass++) {
        const tip = this.gripT.copy(centre).addScaledVector(out.axis, (plus - minus) / 2);
        const need = Math.tan(this.stickElevation(Math.max(rise, this.obstacleSlope(d, tip, (plus + minus) / 2 + TIP_R1, hand))));
        if (need <= rise + 1e-4) break;
        rise = need;
        [plus, minus] = this.pinchSides(profile, hand, out.axis, ex, ez, s, rise);
      }
      out.tip.copy(centre).addScaledVector(out.axis, (plus - minus) / 2);
      out.gap = (plus + minus) / 2 + (open ? 0.07 : TIP_R1);
      out.tip.y += raise;
      slope = Math.max((handAt.y - out.tip.y) / Math.max(0.5, handReach), raise === 0 ? rise : -Infinity);
    } else {
      // Take the wall at the side, where it runs towards the hand: one tip just inside it, one just outside, and the
      // sticks lie along the rim, so the inner one clears the lip a little way along instead of having to climb over it
      // at once. The side, and how far the inner tip stands off the inner wall (further off, the wall curves into its
      // path later and the pair need not climb as steeply), are chosen as the closed pair clears most easily, and kept
      // through the grasp, so the pair never swaps sides mid-gesture.
      const wall = RIM_WALL * s;
      const wallAt = (side: number, room: number): number => {
        const n = this.gripN.set(hand.z * side, 0, -hand.x * side);
        const k = ((Math.atan2(n.dot(ez), n.dot(ex)) / (Math.PI * 2)) * OUTLINE_STEPS + OUTLINE_STEPS) % OUTLINE_STEPS;
        const i = Math.floor(k);
        return THREE.MathUtils.lerp(outline.radius[i % OUTLINE_STEPS] ?? 0, outline.radius[(i + 1) % OUTLINE_STEPS] ?? 0, k - i) * s - (wall + room) / 2;
      };
      let plan = d.gripPlan?.mode === 'rim' ? d.gripPlan : null;
      if (!plan) {
        let best = Infinity;
        for (const room of RIM_ROOMS) {
          for (const side of [1, -1]) {
            const at = wallAt(side, room);
            const rise = this.rimRise(profile, hand, this.gripN, ex, ez, s, at, TIP_R1 + (wall + room) / 2, 0);
            if (rise < best - 1e-6) {
              best = rise;
              plan = { mode: 'rim', side, room };
            }
          }
        }
        d.gripPlan = plan;
      }
      const { side, room } = plan ?? { side: 1, room: RIM_ROOMS[0] ?? 0 };
      const at = wallAt(side, room);
      out.axis.copy(this.gripN);
      out.tip.copy(centre).addScaledVector(out.axis, at);
      out.gap = open ? 0.06 : TIP_R1 + (wall + room) / 2;
      out.tip.y += raise;
      slope = Math.max((handAt.y - out.tip.y) / Math.max(0.5, handReach), this.rimRise(profile, hand, out.axis, ex, ez, s, at, out.gap, raise));
    }
    // Steeper where needed to clear every other dish the sticks pass over on the way.
    const elevation = this.stickElevation(Math.max(slope, this.obstacleSlope(d, out.tip, out.gap, hand)));
    out.back.copy(hand).multiplyScalar(Math.cos(elevation)).addScaledVector(this.yAxis, Math.sin(elevation)).normalize();
    out.handGap = HAND_GAP;
    return out;
  }

  /**
   * Slope at which both sticks of a rim grip (tips `gap` either side of the wall, which is `wallAt` out from the slice
   * centre along `axis`) run towards the hand with their undersides clear of the vessel and what is in it: every cut
   * point from the grip height up that a stick passes over, its inner wall included, stays under it (its tip `raise`
   * above the grip).
   */
  private rimRise(profile: readonly Readonly<FoodOutline>[], hand: THREE.Vector3, axis: THREE.Vector3, ex: THREE.Vector3, ez: THREE.Vector3, s: number, wallAt: number, gap: number, raise: number): number {
    const base = profile[0];
    if (!base) return 0;
    let rise = 0;
    for (const o of profile) {
      // Below the grip is the wall the tips straddle.
      if (o.y < base.y) continue;
      const above = (o.y - base.y) * s - raise;
      for (const pts of [o.points, o.inner]) {
        for (let k = 0; k < OUTLINE_STEPS; k++) {
          const px = (pts[k * 2] ?? NaN) - base.x, pz = (pts[k * 2 + 1] ?? NaN) - base.z;
          if (Number.isNaN(px) || Number.isNaN(pz)) continue;
          const wx = (ex.x * px + ez.x * pz) * s, wz = (ex.z * px + ez.z * pz) * s;
          const u = wx * hand.x + wz * hand.z;
          if (u <= 0) continue;
          // Across from the wall between the tips; each stick closes in towards the other on its way to the hand.
          const w = wx * axis.x + wz * axis.z - wallAt, r = stickRadius(u), spread = gap - ((gap - HAND_GAP) * u) / STICK_LEN;
          if (Math.abs(w - spread) < r || Math.abs(w + spread) < r) rise = Math.max(rise, (above + RIM_LIP + r) / u);
        }
      }
    }
    return rise;
  }

  private stickElevation(slope: number): number {
    return THREE.MathUtils.clamp(Math.atan(slope), STICK_MIN_ELEVATION, STICK_MAX_ELEVATION);
  }

  /**
   * How far a closed pinch reaches out either side of the grip slice's centre, across the sticks (`axis`), as the tip
   * offsets [plus, minus] less one tip radius. Each stick lies against the piece and clear of every part of it at the
   * height the stick passes there on its way to the hand (the profile around and above the grip: a nigiri's fish
   * overhanging its rice, a roll's topping), allowing for its round section, for the pair closing in towards the hand
   * and for the pair's slope `rise`.
   */
  private pinchSides(profile: readonly Readonly<FoodOutline>[], hand: THREE.Vector3, axis: THREE.Vector3, ex: THREE.Vector3, ez: THREE.Vector3, s: number, rise: number): [number, number] {
    const base = profile[0];
    if (!base) return [0, 0];
    const cos = Math.cos(Math.atan(rise)), run = STICK_LEN * cos;
    // Each slice's outline in the sticks' frame (u towards the hand, w across, height above the grip): the points along
    // the sticks (u >= 0) and, where the outline crosses the tip line, the crossing (nothing beyond the tips counts).
    const c = this.pinchPoints;
    c.length = 0;
    for (const o of profile) {
      const above = (o.y - base.y) * s;
      let prevU = NaN, prevW = NaN;
      for (let k = 0; k <= OUTLINE_STEPS; k++) {
        const j = k % OUTLINE_STEPS;
        const px = (o.points[j * 2] ?? NaN) - base.x, pz = (o.points[j * 2 + 1] ?? NaN) - base.z;
        const wx = (ex.x * px + ez.x * pz) * s, wz = (ex.z * px + ez.z * pz) * s;
        const u = wx * hand.x + wz * hand.z, w = wx * axis.x + wz * axis.z;
        if (k < OUTLINE_STEPS && u >= 0) c.push(u, w, above);
        if ((u < 0) !== (prevU < 0) && !Number.isNaN(u) && !Number.isNaN(prevU)) c.push(0, prevW + ((w - prevW) * -prevU) / (u - prevU), above);
        prevU = u;
        prevW = w;
      }
    }
    let plus = 0, minus = 0;
    // The spread sets how fast the pair closes in; two refinements settle it.
    for (let pass = 0; pass < 3; pass++) {
      const closing = (plus + minus) / 2 + TIP_R1 - HAND_GAP;
      let p = 0, m = 0;
      for (let i = 0; i < c.length; i += 3) {
        const along = c[i] ?? 0, w = c[i + 1] ?? 0, above = c[i + 2] ?? 0;
        // The stick's round section where it passes that point: none if it passes under it (an overhang) or over it.
        const r = stickRadius(along / cos), dy = rise * along - above;
        if (Math.abs(dy) >= r) continue;
        const inward = (closing * along) / run + Math.sqrt(r * r - dy * dy) - TIP_R1;
        p = Math.max(p, w + inward);
        m = Math.max(m, -w + inward);
      }
      plus = p;
      minus = m;
    }
    return [plus, minus];
  }

  /**
   * Slope at which a pair with tips around `tip` (spread `gap`, across `hand`) running along `hand` passes over the other
   * dishes and, when the tips are inside the own tray, over its rim.
   */
  private obstacleSlope(d: Dish, tip: THREE.Vector3, gap: number, hand: THREE.Vector3): number {
    let slope = this.trayRimSlope(tip, gap, hand);
    for (const other of this.obstacles()) {
      if (other === d || other.awaiting || !other.holder.visible) continue;
      const o = other.food;
      o.updateWorldMatrix(true, false);
      const oe = o.matrixWorld.elements;
      const os = o.getWorldScale(this.gripS).x;
      const r = (Math.max(other.bounds.max.x - other.bounds.min.x, other.bounds.max.z - other.bounds.min.z) / 2) * os;
      const dx = (oe[12] ?? 0) - tip.x, dz = (oe[14] ?? 0) - tip.z;
      const along = dx * hand.x + dz * hand.z;
      const side = Math.abs(dx * hand.z - dz * hand.x);
      if (along <= 0 || side > r + gap + STICK_R1) continue;
      const top = (oe[13] ?? 0) + other.bounds.max.y * os + STICK_R1 + 0.02;
      slope = Math.max(slope, (top - tip.y) / Math.max(0.05, along - r));
    }
    return slope;
  }

  /** Slope at which both sticks, from tips inside the own tray, clear its rim where they leave it (underside over its top). */
  private trayRimSlope(tip: THREE.Vector3, gap: number, hand: THREE.Vector3): number {
    const own = this.ownTray();
    if (!own) return -Infinity;
    own.root.updateWorldMatrix(true, false);
    const inv = this.rimM.copy(own.root.matrixWorld).invert();
    const p = this.rimP.copy(tip).applyMatrix4(inv);
    const h = this.rimH.copy(hand).transformDirection(inv);
    const ix = TRAY_L / 2 - TRAY_RIM_W, iz = TRAY_D / 2 - TRAY_RIM_W;
    if (Math.abs(p.x) >= ix || Math.abs(p.z) >= iz) return -Infinity;
    let slope = -Infinity;
    for (const side of [1, -1]) {
      // This stick's start, across the pair from the tip midpoint; where it leaves the rim's inner edge.
      const x = p.x + h.z * gap * side, z = p.z - h.x * gap * side;
      const tx = h.x > 1e-6 ? (ix - x) / h.x : h.x < -1e-6 ? (-ix - x) / h.x : Infinity;
      const tz = h.z > 1e-6 ? (iz - z) / h.z : h.z < -1e-6 ? (-iz - z) / h.z : Infinity;
      const t = Math.max(0.02, Math.min(tx, tz));
      if (!Number.isFinite(t)) continue;
      slope = Math.max(slope, (BELT_Y + TRAY_RIM_TOP + RIM_LIP + stickRadius(t) - p.y) / t);
    }
    return slope;
  }

  /** Dishes the sticks must not pass through: everything in the open tray, on the own plate and on its dessert tray. */
  private *obstacles(): Iterable<Dish> {
    yield* this.trayDishes.values();
    yield* this.ownItems.values();
    yield* this.ownKept.values();
  }

  /** Where the hand holding the sticks is: low and right, just in front of the camera. */
  private handPoint(): THREE.Vector3 {
    const m = this.seatCamera.elements;
    const right = this.handR3.set(m[0] ?? 1, m[1] ?? 0, m[2] ?? 0);
    const up = this.handU3.set(m[4] ?? 0, m[5] ?? 1, m[6] ?? 0);
    const back = this.handB3.set(m[8] ?? 0, m[9] ?? 0, m[10] ?? 1);
    return this.handP3.copy(this.camPos).addScaledVector(right, HAND_OFFSET.x).addScaledVector(up, HAND_OFFSET.y).addScaledVector(back, -HAND_OFFSET.z);
  }

  private readonly handR3 = new THREE.Vector3();
  private readonly handU3 = new THREE.Vector3();
  private readonly handB3 = new THREE.Vector3();
  private readonly handP3 = new THREE.Vector3();

  private readonly gripS = new THREE.Vector3();
  private readonly gripX = new THREE.Vector3();
  private readonly gripZ = new THREE.Vector3();
  private readonly gripC = new THREE.Vector3();
  private readonly gripH = new THREE.Vector3();
  private readonly gripN = new THREE.Vector3();
  private readonly gripT = new THREE.Vector3();
  private readonly rimM = new THREE.Matrix4();
  private readonly rimP = new THREE.Vector3();
  private readonly rimH = new THREE.Vector3();
  private readonly pinchPoints: number[] = [];

  /** The pair lying across the ceramic rest. */
  private restPose(out: StickPose): StickPose {
    out.tip.set(this.restAt.x + STICK_TIP.x, STICK_TIP.y, this.restAt.z + STICK_TIP.z);
    out.axis.set(this.restDir.z, 0, -this.restDir.x).normalize().negate();
    out.back.copy(this.restDir);
    out.gap = out.handGap = 0.05;
    return out;
  }

  /**
   * Pose the sticks after the dishes have moved this frame, so a grip follows its dish exactly. During a gesture they
   * follow its beat; otherwise they hold the selected dish or drift back to the rest.
   */
  private updateChopsticks(dt: number): void {
    // Hidden until the seat's setting is laid (see showOwnPlate; their first beat lays it), the pair lies on its rest,
    // wherever a resize moves that meanwhile.
    if (!this.idle() && !this.ownPlate.visible) {
      this.sticks.apply(this.restPose(this.stickPose));
      return;
    }
    const current = this.steps[0];
    const gesture = current && this.stepStarted ? current.sticks : undefined;
    if (current && !this.stepStarted) {
      // A beat just ended with the frame's time and the next starts next frame: hold the pose it ended in.
      this.moving = true;
    } else if (current && gesture) {
      const goal = gesture.goal(this.stickGoal);
      if (gesture.hold) copyPose(this.stickPose, goal);
      else {
        const t = current.duration > 0 ? Math.min(1, this.stepT / current.duration) : 1;
        lerpPose(this.stickPose, this.stickFrom, goal, ease.inOut(t));
        // A move across the table hops: the pair rises straight up off where it was, travels and turns only while it is
        // up (its far end does not sweep through the tea cup beside the rest or dishes on the way), and comes straight
        // down onto its goal. Opening, closing and straight up or down moves stay as they are.
        const travel = Math.hypot(goal.tip.x - this.stickFrom.tip.x, goal.tip.z - this.stickFrom.tip.z);
        const hop = Math.min(STICK_HOP, travel * 0.15);
        if (hop > 0.02) {
          const across = ease.inOut(THREE.MathUtils.clamp((t - 0.2) / 0.6, 0, 1));
          this.stickPose.tip.x = THREE.MathUtils.lerp(this.stickFrom.tip.x, goal.tip.x, across);
          this.stickPose.tip.z = THREE.MathUtils.lerp(this.stickFrom.tip.z, goal.tip.z, across);
          this.stickPose.axis.lerpVectors(this.stickFrom.axis, goal.axis, across).normalize();
          this.stickPose.back.lerpVectors(this.stickFrom.back, goal.back, across).normalize();
        }
        this.stickPose.tip.y += hop * Math.sin(Math.PI * t);
      }
      this.moving = true;
    } else {
      const held = this.heldId ? this.trayDishes.get(this.heldId) : undefined;
      if (held) this.heldGrip(held);
      else this.restPose(this.stickGoal);
      const k = 1 - Math.exp(-(held ? 30 : 7) * dt);
      const moved = this.stickPose.tip.distanceToSquared(this.stickGoal.tip) + Math.abs(this.stickPose.gap - this.stickGoal.gap);
      // Turning counts too, however slowly (a held pair re-aims as the camera eases), so its shadow follows.
      const turned = this.stickPose.back.distanceToSquared(this.stickGoal.back) + this.stickPose.axis.distanceToSquared(this.stickGoal.axis);
      lerpPose(this.stickPose, this.stickPose, this.stickGoal, k);
      if (moved > 1e-7 || turned > 1e-10) this.moving = true;
    }
    this.sticks.apply(this.stickPose);
  }

  /** The inputs of the held grip when it was last computed (numbers; objects and flags), and the pose it gave. */
  private heldKey = new Float64Array(512);
  private heldNext = new Float64Array(512);
  private heldKeyLength = -1;
  private heldRefs: unknown[] = [];
  private heldRefsNext: unknown[] = [];
  private readonly heldPose = makePose();

  /**
   * The grip on the held dish, into stickGoal. gripPose depends only on the world matrices of that dish, the own tray
   * and the dishes around it, and on the hand (seat camera): while none of them has moved by more than GRIP_STILL since
   * it last ran (a dish held over a table at rest), its pose is reused instead of being worked out again every frame.
   */
  private heldGrip(d: Dish): void {
    let n = 0;
    const num = (v: number): void => {
      if (n === this.heldNext.length) {
        const grown = new Float64Array(n * 2);
        grown.set(this.heldNext);
        this.heldNext = grown;
      }
      this.heldNext[n++] = v;
    };
    const matrix = (o: THREE.Object3D): void => {
      o.updateWorldMatrix(true, false);
      for (const e of o.matrixWorld.elements) num(e);
    };
    const refs = this.heldRefsNext;
    refs.length = 0;
    const own = this.ownTray();
    refs.push(d, d.gripPlan, d.profile, own);
    matrix(d.food);
    for (const e of this.seatCamera.elements) num(e);
    num(this.camPos.x);
    num(this.camPos.y);
    num(this.camPos.z);
    if (own) matrix(own.root);
    for (const other of this.obstacles()) {
      refs.push(other, other.awaiting, other.holder.visible);
      matrix(other.food);
    }
    let same = n === this.heldKeyLength && refs.length === this.heldRefs.length;
    for (let i = 0; same && i < refs.length; i++) same = refs[i] === this.heldRefs[i];
    for (let i = 0; same && i < n; i++) same = Math.abs((this.heldNext[i] ?? 0) - (this.heldKey[i] ?? 0)) <= GRIP_STILL;
    if (same) {
      copyPose(this.stickGoal, this.heldPose);
      return;
    }
    const key = this.heldKey;
    this.heldKey = this.heldNext;
    this.heldNext = key;
    this.heldRefsNext = this.heldRefs;
    this.heldRefs = refs;
    this.heldKeyLength = n;
    copyPose(this.heldPose, this.gripPose(d, false, 0, this.stickGoal));
  }

  /**
   * The seat's setting (the platter and what lies around it at a game) takes the place where the landing hero stands:
   * it is laid once the fading hero has gone, so the two never show through each other at the first deal. The idle
   * table keeps its rest, chopsticks, teacup and soy dish.
   */
  private showOwnPlate(): void {
    const idle = this.idle();
    const laid = !idle && this.heroAmount === 0;
    for (const [object, seatedOnly] of this.ownSetting) {
      const visible = seatedOnly ? laid : idle || laid;
      if (object.visible === visible) continue;
      object.visible = visible;
      this.shadowsStale = true;
    }
  }

  /**
   * End the landing hero's fade now and lay the seat's setting, the hidden pair on its rest as it is now (a resize may
   * have moved it since the last frame posed them), so a reach starting next starts there.
   */
  private clearHero(): void {
    this.restPose(this.stickPose);
    const from = this.heroAmount;
    this.heroAmount = 0;
    this.fadeHero(from);
    this.heroGroup.visible = false;
    this.showOwnPlate();
  }

  private updateAmbient(dt: number, motion: number): void {
    for (const l of this.lanterns) {
      const ph = Number(l.userData.phase ?? 0);
      l.rotation.z = Math.sin(this.time * 0.7 + ph) * 0.025 * motion;
      l.rotation.x = Math.cos(this.time * 0.55 + ph) * 0.02 * motion;
    }
    this.norenStrips.forEach((s, i) => {
      s.rotation.x = Math.sin(this.time * 0.9 + i * 0.7) * 0.05 * motion;
    });
    // The beckoning cat's paw dips forward and back up, about once a second.
    for (const p of this.beckoning) p.rotation.x = -0.36 * (1 - Math.cos(this.time * 6)) * motion;
    const h0 = this.heroAmount;
    // Shown on the idle table, while the landing panels leave it room (see setLandingOverlay).
    const heroGoal = this.idle() && this.landingFits ? 1 : 0;
    // Before the first frame nobody saw the hero (a page opened mid-game): nothing to fade.
    this.heroAmount = this.drawn ? damp(this.heroAmount, heroGoal, 4, dt) : heroGoal;
    // The last hundredth is invisible either way; snapping it ends the fade there.
    if (Math.abs(this.heroAmount - heroGoal) < 0.01) this.heroAmount = heroGoal;
    if (this.heroAmount !== h0) this.fadeHero(h0);
    this.showOwnPlate();
    this.heroGroup.visible = this.heroAmount > 0;
    if (!this.heroGroup.visible) return;
    this.heroItems.forEach((f) => {
      const s = Number(f.userData.baseScale ?? 1);
      const ph = Number(f.userData.phase ?? 0);
      const stretch = s * (1 + Math.sin(this.time * 2.1 + ph) * 0.02 * motion);
      const foot = Number(f.userData.foot ?? 0);
      f.position.y = HERO_WELL_Y - foot * stretch;
      f.scale.set(s, stretch, s);
    });
  }

  /**
   * The hero lifts a little and dissolves, never sinking through the counter; fully there it wears its own materials.
   * `from` is the amount of the previous step.
   */
  private fadeHero(from: number): void {
    const h = this.heroAmount;
    const ease = THREE.MathUtils.smoothstep(h, 0, 1);
    this.heroGroup.position.y = COUNTER_Y + (1 - ease) * 0.12;
    this.heroGroup.scale.setScalar(0.94 + 0.06 * ease);
    if (h < 1 !== from < 1) this.dressHero(h < 1);
    // A shadow cannot fade: a faint hero would still darken the counter and the own platter under it.
    const casts = ease > 0.5, casted = THREE.MathUtils.smoothstep(from, 0, 1) > 0.5;
    if (casts !== casted) for (const look of this.heroLooks) look.mesh.castShadow = look.casts && casts;
    // Shadows redraw while it casts one and once more to drop it; after that the fade only needs frames.
    if (casts || casted) this.moving = true;
    else this.wake = true;
    for (const { solid, copy } of this.heroFades) {
      copy.opacity = solid.opacity * ease;
      // Faint, it shows its own far side rather than holes where nearer parts drew first.
      copy.depthWrite = solid.depthWrite && ease > 0.5;
    }
  }

  /**
   * Compile the hero's fading copies (worn only for the compile), which keep their programs from then on: one idle job
   * after the seat's (sitting down needs those more). A fade drawn before it links them on its first frame.
   */
  private compileHeroFade(): void {
    if (this.renderer.getContext().isContextLost()) return;
    this.dressHero(true);
    try {
      this.renderer.compile(this.heroGroup, this.camera, this.scene);
    } catch (error) {
      // Lost mid-compile, the copies compile when first drawn and the idle queue goes on; anything else is a real fault.
      if (!this.renderer.getContext().isContextLost()) throw error;
    } finally {
      // three turns a two-sided transparent material one-sided per pass while compiling it.
      for (const { solid, copy } of this.heroFades) copy.side = solid.side;
      this.dressHero(this.heroAmount < 1);
    }
  }

  /** The hero wears its transparent copies while fading and the shared materials fully there (see heroLooks). */
  private dressHero(fading: boolean): void {
    for (const look of this.heroLooks) look.mesh.material = fading ? look.fading : look.solid;
  }

  /* ---------------------------------------------------------------------------------------------
   * Camera
   * ------------------------------------------------------------------------------------------- */

  private portraitLandingBlend(): number | null {
    const width = this.container.clientWidth || window.innerWidth;
    if (this.camera.aspect > 0.9 && width > 700) return null;
    return THREE.MathUtils.smoothstep(this.container.clientHeight || window.innerHeight, 568, 800);
  }

  private landingOverlay: LandingOverlay | null = null;
  private landingFits = true;
  // Normalized projection X and Y offsets and a zoom factor. The seat view uses the identity values.
  private readonly landingView = new THREE.Vector3(0, 0, 1);
  private readonly landingTarget = new THREE.Vector3(0, 0, 1);

  setLandingOverlay(overlay: LandingOverlay | null): void {
    const current = this.landingOverlay;
    if (this.disposed || (current?.top === overlay?.top && current?.formTop === overlay?.formTop && current?.formLeft === overlay?.formLeft)) return;
    this.landingOverlay = overlay;
    this.refreshLandingView();
  }

  private refreshLandingView(): void {
    const fitted = this.landingFits;
    this.fitLandingView();
    if (fitted === this.landingFits && this.landingView.equals(this.landingTarget)) return;
    if (this.compiling) this.applyLandingView(1);
    this.requestFrame();
  }

  private fitLandingView(): void {
    this.landingFits = true;
    this.landingTarget.set(0, 0, 1);
    if (!this.landingOverlay || !this.heroDisplay || !this.idle()) return;
    const { width, height, x, y } = this.container.getBoundingClientRect();
    if (width === 0 || height === 0) return;
    const overlay = this.landingOverlay;
    // Allow room around the platter for the resting camera's pointer parallax.
    const margin = 10 + 0.016 * Math.min(width, height);
    const top = overlay.top - y + margin;
    const above = { right: width - margin, bottom: overlay.formTop - y - margin };
    const beside = { right: overlay.formLeft - x - margin, bottom: height - margin };

    const L = this.layout;
    const camera = new THREE.PerspectiveCamera(L.fov, this.camera.aspect, this.camera.near, this.camera.far);
    const dist = this.layoutDistance();
    camera.position.copy(L.target).add(new THREE.Vector3(0, Math.sin(L.pitch) * dist, Math.cos(L.pitch) * dist));
    camera.lookAt(L.target);
    camera.updateMatrixWorld();
    const projected = new THREE.Box2();
    const point = new THREE.Vector3(), pixel = new THREE.Vector2();
    const { min, max } = this.heroBounds;
    for (const bx of [min.x, max.x]) for (const by of [min.y, max.y]) for (const bz of [min.z, max.z]) {
      point.set(bx, by, bz).multiplyScalar(this.heroDisplay.scale.x);
      point.x += this.heroGroup.position.x;
      point.y += COUNTER_Y;
      point.z += this.heroGroup.position.z;
      point.project(camera);
      projected.expandByPoint(pixel.set((1 + point.x) * width / 2, (1 - point.y) * height / 2));
    }
    const size = projected.getSize(new THREE.Vector2());
    const center = projected.getCenter(new THREE.Vector2());
    const zoomAbove = Math.min((above.right - margin) / size.x, (above.bottom - top) / size.y);
    const zoomBeside = Math.min((beside.right - margin) / size.x, (beside.bottom - top) / size.y);
    const available = zoomAbove >= zoomBeside ? above : beside;
    const zoom = Math.min(1, Math.max(zoomAbove, zoomBeside));
    this.landingFits = zoom >= 0.25;
    if (!this.landingFits) return;
    const halfWidth = size.x * zoom / 2, halfHeight = size.y * zoom / 2;
    const centerX = THREE.MathUtils.clamp(center.x, margin + halfWidth, available.right - halfWidth);
    const centerY = THREE.MathUtils.clamp(center.y, top + halfHeight, available.bottom - halfHeight);
    this.landingTarget.set((center.x - centerX / zoom) / width, (center.y - centerY / zoom) / height, zoom);
  }

  /** Ease the landing framing towards its target; whether it changed (and so rebuilt the projection). */
  private applyLandingView(blend: number): boolean {
    const view = this.landingView, target = this.landingTarget;
    if (view.equals(target)) return false;
    view.lerp(target, blend);
    if (view.distanceToSquared(target) < 1e-8) view.copy(target);
    // The projection changed this frame, the last step too: the look is reported again (reportLook follows the drawn
    // centre ray, which the tray redaction relies on).
    this.cameraMoving = true;
    if (view.x === 0 && view.y === 0 && view.z === 1) this.camera.clearViewOffset();
    else {
      const aspect = this.camera.aspect;
      this.camera.setViewOffset(aspect, 1, view.x * aspect, view.y, aspect / view.z, 1 / view.z);
    }
    return true;
  }

  private computeLayout(): Layout {
    const aspect = this.camera.aspect || 1.6;
    const portrait = aspect <= 0.9;
    const nearZ = BELT_R; // own tray centre line
    const counterZ = BELT_R + BELT_W / 2 + 0.14;
    if (this.idle()) {
      const blend = this.portraitLandingBlend();
      const stacked = blend !== null;
      const compactness = 1 - (blend ?? 1);
      const fov = stacked ? 60 : 50, halfWidth = stacked ? 1.7 : 2.6;
      // Frame the serving counter above the form and below the headline.
      const target = stacked
        ? new THREE.Vector3(0, -0.2 * compactness, BELT_R + COUNTER_OUTER + 0.1 + 0.26 * compactness)
        : new THREE.Vector3(0, 0.75, counterZ + 0.55);
      const height = this.container.clientHeight || window.innerHeight;
      const framingWidth = THREE.MathUtils.lerp(390, 320, compactness);
      const dist = stacked ? Math.max(4.2, halfWidth * height / (framingWidth * Math.tan(THREE.MathUtils.degToRad(fov / 2)))) : 4.6;
      return {
        target,
        pitch: stacked ? 0.72 : 0.3,
        fov,
        dist,
        halfWidth,
        plateAt: new THREE.Vector3(-2.2, 0, counterZ + 1.0),
        plateYaw: 0.1,
        plateCols: 6,
        plateScale: 1,
        restAt: new THREE.Vector3(2.4, 0, counterZ + 1.1),
        restYaw: 0.25,
      };
    }
    if (portrait) {
      return {
        target: new THREE.Vector3(0, 0.25, nearZ + 0.9),
        pitch: 0.48,
        fov: 60,
        dist: 4.6,
        halfWidth: 1.72,
        // Five slim columns at 0.8 scale fit the platter and the dessert column without a fourth row.
        plateAt: new THREE.Vector3(0.22, 0, counterZ + 0.72),
        plateYaw: 0,
        plateCols: 5,
        plateScale: 0.8,
        restAt: new THREE.Vector3(0.55, 0, counterZ + 1.6),
        restYaw: 0,
      };
    }
    return {
      target: new THREE.Vector3(0, 0.4, nearZ + 0.9),
      pitch: 0.4,
      fov: 54,
      dist: 4.3,
      halfWidth: 2.9,
      plateAt: new THREE.Vector3(0, 0, counterZ + 0.62),
      plateYaw: 0.06,
      plateCols: 5,
      plateScale: 1,
      restAt: new THREE.Vector3(1.75, 0, counterZ + 0.8),
      restYaw: 0.25,
    };
  }

  private layoutDistance(): number {
    const L = this.layout;
    const aspect = this.camera.aspect || 1.6;
    const half = THREE.MathUtils.degToRad(L.fov / 2);
    const fitDist = L.halfWidth / (Math.tan(half) * aspect);
    // On a very narrow, tall window the fit would back the camera out through the wall behind the guests or up through
    // the ceiling: it stops a metre inside both (the own tray may then be cropped at the sides). Home and seat framings
    // both stay inside the room, so the glide between them does too.
    const inside = Math.min((FRONT_Z - 1 - L.target.z) / Math.cos(L.pitch), (CEILING_Y - 1 - L.target.y) / Math.sin(L.pitch));
    return Math.min(this.frameDistance(Math.max(L.dist, fitDist)), inside);
  }

  private applyCamera(blend: number): void {
    const L = this.layout;
    const dist = this.layoutDistance();
    const lens = this.camera.fov !== L.fov;
    if (lens) {
      const fov = THREE.MathUtils.lerp(this.camera.fov, L.fov, blend);
      this.camera.fov = Math.abs(fov - L.fov) < 1e-3 ? L.fov : fov;
      this.cameraMoving = true;
    }
    // A framing step rebuilds the projection (with the new lens too); a lens step alone rebuilds it here.
    if (!this.applyLandingView(blend) && lens) this.camera.updateProjectionMatrix();
    const pos = new THREE.Vector3(L.target.x + this.parallax.x * 0.25, L.target.y + Math.sin(L.pitch) * dist + this.parallax.y * 0.12, L.target.z + Math.cos(L.pitch) * dist);
    if (this.camPos.distanceToSquared(pos) > 1e-7 || this.camLook.distanceToSquared(L.target) > 1e-7) this.cameraMoving = true;
    this.camPos.lerp(pos, blend);
    this.camLook.lerp(L.target, blend);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    this.camera.updateMatrixWorld();
    this.seatCamera.copy(this.camera.matrixWorld);
    if (this.look.yaw !== 0 || this.look.pitch !== 0) {
      this.lookQ.setFromAxisAngle(AXIS_Y, this.look.yaw);
      this.lookP.setFromAxisAngle(AXIS_X, this.look.pitch);
      this.camera.quaternion.premultiply(this.lookQ).multiply(this.lookP);
      this.camera.updateMatrixWorld();
    }
  }

  /**
   * Seated: pull the camera back (same aim and pitch) until the front of the own platter clears the bottom dock, so a
   * third row of dishes is never hidden under the seat bar. Returns `dist` unchanged when idle or when it already fits.
   */
  private frameDistance(dist: number): number {
    // (Also while the platter waits for the hero to fade: the camera settles once, not twice.)
    if (this.idle()) return dist;
    const L = this.layout;
    const h = this.renderer.domElement.clientHeight || window.innerHeight;
    const limit = -1 + (2 * DOCK_PX) / h;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(L.fov / 2));
    const near = this.frameV.set(L.plateAt.x, MAT_TOP + PLATTER_WELL_Y, this.plateFront - 0.12);
    const ndcY = (d: number): number => {
      const cy = L.target.y + Math.sin(L.pitch) * d, cz = L.target.z + Math.cos(L.pitch) * d;
      // Camera basis for a pitch-only look at the target: forward f = -(0, sin, cos), up u = (0, cos, -sin).
      const dy = near.y - cy, dz = near.z - cz;
      const forward = -(dy * Math.sin(L.pitch) + dz * Math.cos(L.pitch));
      const up = dy * Math.cos(L.pitch) - dz * Math.sin(L.pitch);
      return forward > 0 ? up / forward / tanHalf : -Infinity;
    };
    // Keep the platter's right edge in the portrait frame.
    const right = this.frameR.set(this.plateRight, MAT_TOP + PLATTER_WELL_Y, this.plateFront);
    const aspect = this.camera.aspect || 1;
    const ndcX = (d: number): number => {
      const cy = L.target.y + Math.sin(L.pitch) * d, cz = L.target.z + Math.cos(L.pitch) * d;
      const dy = right.y - cy, dz = right.z - cz;
      const forward = -(dy * Math.sin(L.pitch) + dz * Math.cos(L.pitch));
      return forward > 0 ? (right.x - L.target.x) / forward / (tanHalf * aspect) : Infinity;
    };
    let d = dist;
    for (let i = 0; i < 24 && (ndcY(d) < limit || ndcX(d) > 0.97); i++) d *= 1.03;
    return d;
  }

  private readonly frameR = new THREE.Vector3();

  private readonly frameV = new THREE.Vector3();
  private wasIdle = true;
  /** The size (in CSS pixels) the table was last laid out for (see resize). */
  private sizedAs = '';
  /** A resize since the last frame: the next frame takes the camera's new framing at once (see resize). */
  private reframe = false;

  private updateCamera(dt: number, motion: number, ambient: number): void {
    const idleNow = this.idle();
    if (idleNow !== this.wasIdle) {
      this.wasIdle = idleNow;
      // Its lens (fov) eases with the glide too (applyCamera), rather than switching in one frame.
      this.layout = this.computeLayout();
      this.placeOwnPlate();
      // Sitting down (or leaving) right after a resize glides as ever: the resize reframed the view it left.
      this.reframe = false;
      this.restingAtResize = false;
      this.restSticks();
      this.fitLandingView();
      // The landing framing eases out with the camera's glide to the seat (applyCamera), rather than in one frame while
      // the hero is still fading.
      this.shadowsStale = true;
    }
    // Seated, the player looks around themselves (see look.ts): the pointer no longer sways the camera. On the landing
    // the sway is ambient motion: where that rests (see ambientRuns) the view holds still rather than easing after it,
    // except under reduced motion, which takes it back to the centre.
    if (!idleNow || ambient || !motion) {
      const targetPx = this.parallaxTarget.clone().multiplyScalar(idleNow ? motion : 0);
      this.parallax.lerp(targetPx, 1 - Math.exp(-3 * dt));
    }
    if (idleNow) {
      this.drag = null;
      this.releasePointer();
    }
    const sway = idleNow ? Math.sin(this.time * 0.25) * 0.08 * ambient : 0;
    this.parallax.x += sway * dt;
    if (this.reframe && this.restingAtResize) this.restSticks();
    this.applyCamera(this.reframe ? 1 : 1 - Math.exp(-(motion ? 2.6 : 30) * dt));
    this.reframe = false;
    this.restingAtResize = false;
  }

  /** Whether the pair lies on its rest: nothing held, no chopstick beat running, and posed there. */
  private sticksOnRest(): boolean {
    if (this.heldId !== null || (this.stepStarted && this.steps[0]?.sticks)) return false;
    const rest = this.restPose(this.restScratch), p = this.stickPose;
    return p.tip.distanceTo(rest.tip) < 1e-3 && p.back.angleTo(rest.back) < 1e-3 && Math.abs(p.gap - rest.gap) < 1e-3;
  }

  private readonly restScratch = makePose();
  /** The pair lay on its rest when a resize since the last frame moved it (see resize). */
  private restingAtResize = false;

  /**
   * The pair, unless held or in a gesture, goes onto its rest when the layout moves it (between the lobby and the seat,
   * and after a resize when it lay there) rather than sliding across the table to it (through the hero fading back in
   * at the lobby, or over the platter).
   */
  private restSticks(): void {
    if (this.heldId === null && !(this.stepStarted && this.steps[0]?.sticks)) copyPose(this.stickPose, this.restPose(this.stickGoal));
  }

  /* ---------------------------------------------------------------------------------------------
   * Pointer
   * ------------------------------------------------------------------------------------------- */

  private readonly parallaxTarget = new THREE.Vector2();
  private pointerInside = false;
  /** The mouse is locked to the table: its movement turns the view and the centre dot aims. */
  private locked = false;
  /** The lock is being let go by us (a dialog needs the cursor, the table emptied), not by the player. */
  private releasing = false;
  /** A press on the table that may become a swipe (touch, pen, or a mouse while not locked). */
  private drag: { id: number; x: number; y: number; moved: boolean } | null = null;
  /** The press that just ended was a swipe: its click is not a pick. */
  private swiped = false;
  private pressType = '';
  private readonly dot = Object.assign(document.createElement('div'), { className: 'look-dot' });

  /** The mouse is locked to the table (first-person look). */
  get pointerLocked(): boolean {
    return this.locked;
  }

  /** Lock the mouse to the table for first-person look. Browsers only allow it right after a click or key press. */
  lockPointer(onRefused?: () => void): void {
    const el = this.renderer.domElement;
    if (this.locked || this.disposed || this.idle() || typeof el.requestPointerLock !== 'function') return;
    // Refused without a recent gesture (the next click on the table asks again), or by browser policy.
    const refused = (): void => {
      if (!this.disposed) onRefused?.();
    };
    let request: unknown;
    try {
      request = el.requestPointerLock();
    } catch {
      refused();
      return;
    }
    // Each request's own promise answers it; browsers without one answer each with a `pointerlockerror`, in order.
    if (request instanceof Promise) request.catch(refused);
    else this.legacyLockAsks.push(refused);
  }

  /** Refusal handlers of lock requests that returned no promise, oldest first (see lockPointer). */
  private readonly legacyLockAsks: (() => void)[] = [];

  /** Give the cursor back, e.g. for a dialog. The player locks again by clicking the table. */
  releasePointer(): void {
    if (!this.locked || this.releasing) return;
    this.releasing = true;
    document.exitPointerLock();
  }

  private turn(next: Look): void {
    if (next.yaw === this.look.yaw && next.pitch === this.look.pitch) return;
    this.look = next;
    this.lookDirty = true;
    this.requestFrame();
  }

  /** Tell the table where the view centre is: the opponent it rests on, or the own tray (private), or neither. */
  private reportLook(): void {
    // The ray through the centre dot as drawn: while the landing framing eases out (an off-centre projection), the
    // camera's forward axis points elsewhere, and the tray check must judge where the player actually aims. updateCamera
    // has just updated the camera's matrices.
    this.lookCaster.setFromCamera(SCREEN_CENTRE, this.camera);
    const ray = this.lookRay.copy(this.lookCaster.ray);
    let at: string | null = null;
    let best = GAZE_CONE;
    for (const seat of this.seats.values()) {
      const angle = ray.direction.angleTo(seat.buddy.head(this.lookW).sub(ray.origin));
      if (angle < best) {
        best = angle;
        at = seat.playerId;
      }
    }
    const tray = this.ownTray();
    let onTray = false;
    if (tray) {
      tray.root.updateWorldMatrix(true, false);
      onTray = this.lookRay.clone().applyMatrix4(this.lookM.copy(tray.root.matrixWorld).invert()).intersectsBox(TRAY_PRIVATE);
    }
    this.options.onLook?.(this.look, onTray ? null : at, onTray);
  }

  private readonly lookRay = new THREE.Ray();
  private readonly lookCaster = new THREE.Raycaster();
  private readonly lookV = new THREE.Vector3();
  private readonly lookW = new THREE.Vector3();
  private readonly lookM = new THREE.Matrix4();

  /**
   * Where a seat's buddy turns: at the player its seat looks at (this camera, or that player's buddy) when the table
   * was told one, else by the seat's own turn.
   */
  private buddyLook(seat: Seat): Look {
    const look = this.seatLooks.get(seat.playerId) ?? { yaw: 0, pitch: 0 };
    const target = look.at === undefined ? null : look.at === this.selfId ? this.lookW.copy(this.camera.position) : (this.seats.get(look.at)?.buddy.head(this.lookW) ?? null);
    if (!target) return look;
    const from = seat.buddy.head(this.lookV);
    seat.root.updateWorldMatrix(true, false);
    const m = this.lookM.copy(seat.root.matrixWorld).invert();
    const d = target.applyMatrix4(m).sub(from.applyMatrix4(m));
    // The buddy faces seat-local -z turned by yaw (see SeatAvatar).
    return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) };
  }

  /** Table clicks the browser answered by refusing the lock, since the last lock it granted. */
  private lockRefusals = 0;
  /** When the current lock was granted (performance.now()). */
  private lockedAt = 0;

  /** A mouse click on the table asks for the lock, where the browser has the API. */
  private canLock(pointerType: string): boolean {
    return pointerType === 'mouse' && typeof this.renderer.domElement.requestPointerLock === 'function';
  }

  /**
   * An unlocked mouse leaves aiming to the centre dot. One refusal can be a cooldown right after Esc; after a second
   * the cursor hovers and aims too (clicks still ask for the lock, and take what the cursor is on when refused).
   */
  private aimsWithLock(pointerType: string): boolean {
    return this.canLock(pointerType) && this.lockRefusals < 2;
  }

  private bindEvents(): void {
    const el = this.renderer.domElement;
    this.dot.setAttribute('aria-hidden', 'true');
    this.container.appendChild(this.dot);
    const listen = <K extends keyof HTMLElementEventMap>(target: HTMLElement, type: K, fn: (e: HTMLElementEventMap[K]) => void): void => {
      target.addEventListener(type, fn);
      this.disposers.push(() => target.removeEventListener(type, fn));
    };
    const setPointer = (e: { clientX: number; clientY: number }): void => {
      const r = el.getBoundingClientRect();
      this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    };
    const clearHover = (): void => {
      this.pointerInside = false;
      this.hovered = null;
      this.domeHover = false;
      this.updateCursor();
      this.requestFrame();
    };
    listen(el, 'pointerdown', (e) => {
      this.pressType = e.pointerType;
      this.swiped = false;
      if (this.locked || this.idle() || !e.isPrimary || e.button !== 0) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
      try {
        // Keeps the swipe when the finger runs off the canvas; the pointer may already be gone.
        el.setPointerCapture(e.pointerId);
      } catch {
        // Then the swipe ends where the canvas does.
      }
    });
    listen(el, 'pointermove', (e) => {
      if (this.locked) {
        // Some browsers report one huge jump right after locking: ignore it rather than spin the view.
        const settling = performance.now() - this.lockedAt < LOCK_SETTLE_MS;
        if (!settling || (Math.abs(e.movementX) < MAX_MOUSE_STEP && Math.abs(e.movementY) < MAX_MOUSE_STEP)) this.turn(mouseTurn(this.look, e.movementX, e.movementY));
        return;
      }
      const d = this.drag;
      if (d?.id === e.pointerId) {
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        if (!d.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
        if (!d.moved) clearHover();
        d.moved = true;
        d.x = e.clientX;
        d.y = e.clientY;
        this.turn(swipeTurn(this.look, dx, dy, el.clientWidth || window.innerWidth));
        return;
      }
      // An unlocked mouse only invites the click that locks it: dishes answer the centre dot, not the cursor.
      if (this.aimsWithLock(e.pointerType) && !this.idle()) {
        if (this.pointerInside) clearHover();
        return;
      }
      setPointer(e);
      this.pointerInside = true;
      this.requestFrame();
    });
    const endDrag = (e: PointerEvent): void => {
      if (this.drag?.id !== e.pointerId) return;
      this.swiped = this.drag.moved;
      this.drag = null;
    };
    listen(el, 'pointerup', endDrag);
    listen(el, 'pointercancel', endDrag);
    listen(el, 'pointerleave', () => {
      if (!this.locked) clearHover();
    });
    listen(el, 'click', (e) => {
      if (this.swiped) {
        this.swiped = false;
        return;
      }
      if (this.locked) {
        activate();
        return;
      }
      const at = { clientX: e.clientX, clientY: e.clientY };
      const atCursor = (): void => {
        if (document.elementFromPoint(at.clientX, at.clientY) !== el) return;
        setPointer(at);
        activate();
      };
      if (this.canLock(this.pressType) && !this.idle()) {
        // Refused: this click still takes what the cursor is on.
        this.lockPointer(() => {
          this.lockRefusals++;
          if (!this.locked) atCursor();
        });
        return;
      }
      atCursor();
    });
    const activate = (): void => {
      const hit = this.pick();
      if (hit === 'dome') {
        this.options.onOpenTray?.();
      } else if (hit && this.locked && hit === this.selected && this.options.onPlaySelected) {
        this.options.onPlaySelected(hit);
      } else if (hit) {
        this.setSelected(this.selected === hit ? null : hit);
        this.onPick(hit);
      }
      this.requestFrame();
    };
    const onLockChange = (): void => {
      const locked = document.pointerLockElement === el;
      if (locked === this.locked) return;
      const byPlayer = !locked && !this.releasing;
      this.locked = locked;
      this.releasing = false;
      this.drag = null;
      this.container.classList.toggle('looking', locked);
      if (locked) {
        this.lockRefusals = 0;
        this.legacyLockAsks.length = 0;
        this.lockedAt = performance.now();
        this.pointer.set(0, 0);
        this.pointerInside = true;
        this.requestFrame();
      } else {
        this.pointer.set(-10, -10);
        clearHover();
      }
      this.options.onLookLock?.(locked, byPlayer);
    };
    document.addEventListener('pointerlockchange', onLockChange);
    this.disposers.push(() => document.removeEventListener('pointerlockchange', onLockChange));
    const onLockError = (): void => this.legacyLockAsks.shift()?.();
    document.addEventListener('pointerlockerror', onLockError);
    this.disposers.push(() => document.removeEventListener('pointerlockerror', onLockError));
    // The player is about (anywhere on the page, the focus back): resting ambient motion resumes. It is no request for a
    // frame otherwise, so where ambient motion may not run (see ambientRuns) the loop stays stopped.
    const onPresence = (): void => {
      this.activeAt = performance.now();
      if (!this.running && this.ambientRuns()) this.start();
    };
    // Pointer parallax over the DOM UI is ambient motion: where the loop is stopped, the camera takes the latest target on
    // the next frame something else asks for.
    const onWindowMove = (e: PointerEvent): void => {
      this.parallaxTarget.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
      onPresence();
    };
    window.addEventListener('pointermove', onWindowMove, { passive: true });
    this.disposers.push(() => window.removeEventListener('pointermove', onWindowMove));
    for (const type of ['pointerdown', 'keydown', 'wheel'] as const) {
      window.addEventListener(type, onPresence, { capture: true, passive: true });
      this.disposers.push(() => window.removeEventListener(type, onPresence, { capture: true }));
    }
    // Back in the window: a renderer judged too slow for ambient motion is given another look (see ambientRuns).
    const onFocus = (): void => {
      this.slowRefreshes = 0;
      onPresence();
    };
    window.addEventListener('focus', onFocus);
    this.disposers.push(() => window.removeEventListener('focus', onFocus));
    const onVisibility = (): void => {
      if (document.hidden) {
        this.running = false;
        cancelAnimationFrame(this.raf);
      } else this.requestFrame();
    };
    document.addEventListener('visibilitychange', onVisibility);
    this.disposers.push(() => document.removeEventListener('visibilitychange', onVisibility));
    const onMotion = (): void => {
      // Switched to reduced motion: effects in progress stop now rather than playing out.
      if (this.reducedMotion.matches) this.fx.clear();
      this.requestFrame();
    };
    this.reducedMotion.addEventListener('change', onMotion);
    this.disposers.push(() => this.reducedMotion.removeEventListener('change', onMotion));
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(this.container);
    this.disposers.push(() => ro.disconnect());
  }

  private pick(): string | 'dome' | null {
    const own = this.ownTray();
    if (!own || this.menuOpen) return null;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    if (own.domeOpen < 0.2 && own.domeTarget === 0) {
      const proxy = own.dome.children.find((c) => c.userData.dome === true);
      return proxy && this.raycaster.intersectObject(proxy, false).length > 0 && this.covered ? 'dome' : null;
    }
    if (!this.enabled || own.domeOpen < 0.8) return null;
    // Only cards of the latest hand: the tray may still show the previous one while its pass is queued.
    const hand = this.pendingHand ?? this.hand;
    const proxies: THREE.Object3D[] = [];
    let held: Dish | null = null;
    for (const d of this.trayDishes.values()) {
      if (!d.proxy || this.transferring.has(d.id) || d.flight || !hand.some((c) => c.id === d.id)) continue;
      proxies.push(d.proxy);
      if (d.id === this.heldId) held = d;
    }
    const hit = this.raycaster.intersectObjects(proxies, false)[0];
    // The held dish rises above its proxy: aiming at the model in the sticks takes it (to play), not the dish behind.
    const lifted = held ? this.raycaster.intersectObject(held.food, true)[0] : undefined;
    if (held && lifted && (!hit || lifted.distance < hit.distance)) return held.id;
    const id = hit?.object.userData.dishId;
    return typeof id === 'string' ? id : null;
  }

  private updateHover(): void {
    if (!this.pointerInside) return;
    const hit = this.pick();
    const nextHover = hit && hit !== 'dome' ? hit : null;
    const dome = hit === 'dome';
    if (nextHover !== this.hovered || dome !== this.domeHover) {
      if (nextHover !== null && nextHover !== this.hovered) sfx.play('hover');
      this.hovered = nextHover;
      this.domeHover = dome;
      this.updateCursor();
      // Found after this frame's dish and dome updates: keep rendering so the tilt (or dome nudge) plays.
      this.moving = true;
    }
  }

  private updateCursor(): void {
    const hot = this.hovered !== null || this.domeHover;
    this.renderer.domElement.style.cursor = hot && !this.locked ? 'pointer' : '';
    this.dot.classList.toggle('hot', hot);
  }
}
