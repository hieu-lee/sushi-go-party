/**
 * Public and internal data shapes for the 3D SushiScene.
 */
import type * as THREE from 'three';
import type { Avatar } from '../../shared/avatars';
import type { FoodOutline } from './food';
import type { Look } from './look';
import type { DishTraits, StickPose } from './motion';
import type { SeatAvatar } from './seat-avatar';

export interface SceneCard {
  id: string;
  type: string;
  variant?: number;
}

export interface ScenePlayedCard extends SceneCard {
  flipped?: boolean;
  onWasabi?: string;
  copying?: string;
  /** Effective dish when this card is a Special Order copy; falls back to type/variant. */
  as?: { type: string; variant?: number };
}

export interface ScenePlayer {
  id: string;
  name: string;
  /** The buddy the player chose; defaults to salmon nigiri when omitted. */
  avatar?: Avatar;
  played: ScenePlayedCard[];
  /** Desserts kept across rounds (public to the whole table). */
  desserts?: SceneCard[];
}

export type SeatPlayer = ScenePlayer & { desserts: SceneCard[] };

export interface SushiSceneOptions {
  /** Percentage of the initial scene preparation completed. */
  onProgress?: (percent: number) => void;
  /** The first live frame is ready to replace the loading screen. */
  onFirstFrame?: () => void;
  /** The next first frame will include the seated restaurant. */
  onPreparingDeal?: () => void;
  onContextLost?: () => void;
  onRenderError?: (error: unknown) => void;
  /** Called when the player taps the closed cloche over their tray to open it. */
  onOpenTray?: () => void;
  /** Called when the player double-clicks (or taps again) a dish that is already selected. */
  onPlaySelected?: (id: string) => void;
  /** Called when first-person mouse look starts or stops. `byPlayer`: the player let it go (Shift / Esc), not us. */
  onLookLock?: (locked: boolean, byPlayer: boolean) => void;
  /**
   * Called when where the player looks changes: their head turn, the opponent player id at the view centre (if any),
   * and whether the view centre lies over their own tray (so the caller can hide which dish they stare at).
   */
  onLook?: (look: Look, at: string | null, onTray: boolean) => void;
}

export type LandingOverlay = { top: number; formTop: number; formLeft: number };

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

type GripPlan =
  | { mode: 'pinch'; alongX: boolean; sign: number }
  | { mode: 'rim'; side: number; room: number };

/**
 * One dish on a tray, plate or dessert board. `root` sits at the slot on the supporting surface (its y is the surface
 * height in the parent); `holder` carries the dish scale (base × pop-in); `food` is the model, resting on the surface
 * by its exact lowest point (`bounds.min.y`), lifted by the chopsticks and squashed by landings.
 */
export interface Dish {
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
  /** Vertical squash factor (wasabi compressed under a nigiri). */
  squash: number;
  squashTarget: number;
  /** Seconds since this dish landed (drives the dish-family response curve); Infinity at rest. */
  impact: number;
  flight: Flight | null;
  /** Hidden while its tray copy is being carried over by the chopsticks. */
  awaiting: boolean;
  leaving: boolean;
  /** Seconds before a leaving dish starts shrinking out (staggered table clear). */
  leaveDelay: number;
  /** Card id of the wasabi this nigiri sits on, if any. */
  restsOn: string | null;
}

export interface Tray {
  root: THREE.Group;
  content: THREE.Group;
  dome: THREE.Group;
  domeOpen: number; // 0 closed .. 1 fully lifted away
  domeTarget: number;
  /** Dome easing from `domeFrom` to `domeTarget` over `domeT` (0..1); smooth even if reversed mid-motion. */
  domeFrom: number;
  domeT: number;
  hover: number;
  /** Whether opening steam has been released for the current lid lift. */
  steamed: boolean;
  seat: number; // seat index the tray rests at (0 = me)
}

export interface Seat {
  playerId: string;
  /** Seat index around the counter (1..n-1); 0 is the local player. */
  index: number;
  root: THREE.Group; // at counter in front of the seat, +z = towards the seat (outward)
  plate: THREE.Group;
  items: Map<string, Dish>;
  /** Dessert shelf at the back of the seat (public kept desserts). */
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
export interface Step {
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

/**
 * One mesh of the idle hero composition, with its opaque material(s) (used while idle so it casts shadows and writes
 * depth normally) and transparent copies (swapped in only during the fade to the seated view, see fadeHero).
 */
export interface HeroLook {
  mesh: THREE.Mesh;
  solid: THREE.Material | THREE.Material[];
  fading: THREE.Material | THREE.Material[];
  casts: boolean;
}

export interface Layout {
  target: THREE.Vector3;
  pitch: number;
  fov: number;
  dist: number;
  halfWidth: number;
  plateAt: THREE.Vector3;
  plateYaw: number;
  plateCols: number;
  /** Scale of the own platter and its dishes (narrow portrait shrinks them so the counter stays uncrowded). */
  plateScale: number;
  restAt: THREE.Vector3;
  /** Rest angle in the counter plane (radians): positive points the chopstick tips slightly away from the player. */
  restYaw: number;
}
