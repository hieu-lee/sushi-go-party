/**
 * Seated-POV kaiten sushi restaurant behind the DOM UI.
 *
 * Layout: an oval conveyor carries one rectangular tray per seat. The local player's tray stops in front of the
 * camera under a ceramic dome; every other tray stays domed (hidden information never reaches this module anyway).
 * Passing a hand = the belt advancing one seat to the left. Played dishes sit on a long ceramic plate on the counter
 * in front of each seat. With no players the scene is an idle hero shot: a plated sushi set, domed trays circling.
 *
 * Public API (see SushiScene): setHand, setPlates, setCovered, setEnabled, setSelected, setMenuOpen, resize, dispose.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DISHES, isDishKey } from '../game/catalog';
import { createFood, disposeFoodResources, normalizeFoodKey, releaseFood } from './food';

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
  played: ScenePlayedCard[];
}

/** Viewport pixel rect (as from getBoundingClientRect) of the DOM paper menu. */
export interface MenuRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SushiSceneOptions {
  /** Called when the player clicks the closed dome over their own tray. */
  onOpenTray?: () => void;
}

/* ------------------------------------------------------------------------------------------------
 * World constants
 * ---------------------------------------------------------------------------------------------- */

const BELT_HALF = 2.7; // half length of the straight sections (x)
const BELT_R = 3.3; // centre-line radius of the curved ends
const BELT_W = 2.2; // belt width
const BELT_Y = 0.0; // belt slat top
const COUNTER_Y = 0.12; // counter top
const COUNTER_DEPTH = 2.35; // counter width outside the belt
const PERIMETER = 4 * BELT_HALF + 2 * Math.PI * BELT_R;
const TRAY_L = 3.2;
const TRAY_D = 1.72;
const DISH_SCALE = 0.5;
const DOME_Y = BELT_Y + 0.2; // dome rim rests on the tray rim
const PALETTE = { emerald: '#1f5e4f', ivory: '#f5eedd', coral: '#d9603f', wood: '#d9b48a', cream: '#efe4cc' } as const;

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

/** Stadium outline offset from the belt centre line, as a THREE.Shape in (x, -z) plane coordinates. */
function stadium(offset: number, segments = 40): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  const r = BELT_R + offset;
  for (let i = 0; i <= segments; i++) {
    const a = -Math.PI / 2 + (i / segments) * Math.PI;
    pts.push(new THREE.Vector2(BELT_HALF + Math.cos(a) * r, Math.sin(a) * r));
  }
  for (let i = 0; i <= segments; i++) {
    const a = Math.PI / 2 + (i / segments) * Math.PI;
    pts.push(new THREE.Vector2(-BELT_HALF + Math.cos(a) * r, Math.sin(a) * r));
  }
  return pts;
}

/** Flat ring between two stadium offsets, extruded downwards from y = top. */
function stadiumRing(inner: number, outer: number, top: number, depth: number, bevel = 0.03): THREE.BufferGeometry {
  const shape = new THREE.Shape(stadium(outer));
  if (inner > -BELT_R) shape.holes.push(new THREE.Path(stadium(inner).reverse()));
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 8 });
  g.rotateX(Math.PI / 2);
  g.translate(0, top - (bevel > 0 ? bevel : 0), 0);
  return g;
}

/* ------------------------------------------------------------------------------------------------
 * Small helpers
 * ---------------------------------------------------------------------------------------------- */

const ease = {
  inOut: (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  out: (t: number): number => 1 - Math.pow(1 - t, 3),
  in: (t: number): number => t * t * t,
  back: (t: number): number => {
    const c = 1.70158;
    return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
  },
};

const damp = (current: number, target: number, lambda: number, dt: number): number => THREE.MathUtils.damp(current, target, lambda, dt);

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTex(width: number, height: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, srgb = true): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  draw(ctx, width, height);
  const t = new THREE.CanvasTexture(canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function woodGrain(base: string, dark: string, light: string, seed: number, planks = 0): (ctx: CanvasRenderingContext2D, w: number, h: number) => void {
  return (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    const r = rng(seed);
    for (let i = 0; i < 140; i++) {
      ctx.strokeStyle = r() > 0.5 ? dark : light;
      ctx.globalAlpha = 0.18 + r() * 0.3;
      ctx.lineWidth = 0.8 + r() * 2.4;
      const y = r() * h;
      const amp = 2 + r() * 6;
      const f = 0.004 + r() * 0.01;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 8) {
        const yy = y + Math.sin(x * f + i) * amp + Math.sin(x * f * 3.1) * amp * 0.3;
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
    for (let i = 0; i < 6; i++) {
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = dark;
      ctx.beginPath();
      ctx.ellipse(r() * w, r() * h, 6 + r() * 10, 2 + r() * 3, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (planks > 0) {
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = dark;
      for (let i = 1; i < planks; i++) ctx.fillRect(0, (i * h) / planks - 1, w, 2);
    }
    ctx.globalAlpha = 1;
  };
}

function seigaiha(ctx: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, r: number, ink: string, paper: string): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0, w, h);
  ctx.clip();
  ctx.fillStyle = paper;
  ctx.fillRect(x0, y0, w, h);
  for (let row = 0, y = y0 + h + r; y > y0 - r; row++, y -= r / 2) {
    for (let x = x0 + (row % 2 ? r : 0) - r; x < x0 + w + r; x += r * 2) {
      for (let k = 4; k > 0; k--) {
        ctx.beginPath();
        ctx.arc(x, y, (r * k) / 4, Math.PI, 0);
        ctx.fillStyle = k % 2 ? ink : paper;
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

/* ------------------------------------------------------------------------------------------------
 * Scene objects
 * ---------------------------------------------------------------------------------------------- */

interface Dish {
  id: string;
  key: string;
  root: THREE.Group; // positioned in tray/plate space; lifts on hover
  food: THREE.Group; // scaled holder (plate + food)
  lifter: THREE.Object3D; // the food itself, lifted by hover/selection
  baseY: number;
  plate: THREE.Object3D | null;
  proxy: THREE.Mesh | null;
  slot: THREE.Vector3;
  lift: number;
  liftTarget: number;
  scale: number;
  scaleTarget: number;
  phase: number;
  leaving: boolean;
}

interface Tray {
  root: THREE.Group;
  content: THREE.Group;
  dome: THREE.Group;
  domeOpen: number; // 0 closed .. 1 fully lifted away
  domeTarget: number;
  seat: number; // seat index the tray rests at (0 = me)
}

interface Seat {
  playerId: string;
  name: string;
  root: THREE.Group; // at counter in front of the seat, +z = towards the seat (outward)
  plate: THREE.Group;
  items: Map<string, Dish>;
  label: THREE.Mesh | null;
  extras: THREE.Object3D[];
}

type Step = { duration: number; start?: () => void; update?: (t: number) => void; end?: () => void };

interface Layout {
  target: THREE.Vector3;
  pitch: number;
  fov: number;
  dist: number;
  halfWidth: number;
  plateAt: THREE.Vector3;
  plateYaw: number;
  plateCols: number;
  restAt: THREE.Vector3;
}

const MENU_DEFAULT_RATIO = { width: 430, maxVw: 0.92, height: 0.8 };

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
  private envTarget: THREE.WebGLRenderTarget | null = null;

  private raf = 0;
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
  private players: ScenePlayer[] = [];
  private selfId = '';
  private selfIndex = 0;
  private readonly seats = new Map<string, Seat>();
  private ownPlate!: THREE.Group;
  private ownPlateMesh!: THREE.Mesh;
  private readonly ownItems = new Map<string, Dish>();
  private ownPlayedIds = new Set<string>();

  // Hand
  private hand: SceneCard[] = [];
  private readonly trayDishes = new Map<string, Dish>();
  private pendingHand: SceneCard[] | null = null;
  private pendingPlates = false;
  private covered = true;
  private enabled = false;
  private selected: string | null = null;
  private hovered: string | null = null;
  private domeHover = false;
  private readonly steps: Step[] = [];
  private stepT = 0;
  private stepStarted = false;
  private readonly transferring = new Map<string, Dish>();

  // Props
  private chopsticks!: THREE.Group;
  private chopA!: THREE.Group;
  private chopB!: THREE.Group;
  private readonly chopPose = { pos: new THREE.Vector3(), target: new THREE.Vector3(), open: 0.08, openTarget: 0.08, active: false, held: 0 };
  private readonly restQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.25, -Math.PI / 2 + 0.02));
  private readonly heldQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0.55, 0.4, 0.75).normalize());
  private heroGroup!: THREE.Group;
  private heroAmount = 1;
  private readonly heroItems: THREE.Group[] = [];
  private readonly lanterns: THREE.Object3D[] = [];
  private readonly norenStrips: THREE.Object3D[] = [];

  // Camera
  private layout!: Layout;
  private readonly camPos = new THREE.Vector3(0, 2.5, 9);
  private readonly camLook = new THREE.Vector3(0, 0, 4);
  private readonly parallax = new THREE.Vector2();

  // Menu hands
  private hands!: THREE.Group;
  private handL!: THREE.Group;
  private handR!: THREE.Group;
  private menuOpen = false;
  private menuAmount = 0;
  private menuRect: MenuRect | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly onPick: (id: string) => void,
    private readonly options: SushiSceneOptions = {},
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(PALETTE.cream);
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.setAttribute('aria-hidden', 'true');

    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.slatCount = Math.round(PERIMETER / 0.36);

    this.scene.background = new THREE.Color(PALETTE.cream);
    this.scene.fog = new THREE.Fog('#eadcc2', 18, 42);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.envTarget = pmrem.fromScene(room, 0.04);
    room.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        if (o.material instanceof THREE.Material) o.material.dispose();
      }
    });
    pmrem.dispose();
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.42;

    this.buildLights();
    this.buildRoom();
    this.buildCounterAndBelt();
    this.buildIsland();
    this.buildOwnSeat();
    this.buildHero();
    this.buildHands();
    this.scene.add(this.camera);
    this.rebuildTrays(6);
    this.buildDecor();

    this.layout = this.computeLayout();
    this.applyCamera(1);
    this.bindEvents();
    this.resize();
    this.start();
  }

  /* ---------------------------------------------------------------------------------------------
   * Public API
   * ------------------------------------------------------------------------------------------- */

  /** Own hand (private). Changing it animates: chopsticks plate the picked dish, the belt passes trays left. */
  setHand(cards: SceneCard[]): void {
    this.pendingHand = cards.map((c) => ({ id: c.id, type: c.type, variant: c.variant }));
    this.requestFrame();
  }

  /** Public played dishes for every seat, in seating order. `selfId` is the local player. */
  setPlates(players: ScenePlayer[], selfId: string): void {
    this.players = players.map((p) => ({ id: p.id, name: p.name, played: p.played.map((c) => ({ ...c })) }));
    this.selfId = selfId;
    this.pendingPlates = true;
    this.requestFrame();
  }

  /** Dome over the own tray: true = sealed. */
  setCovered(covered: boolean): void {
    this.covered = covered;
    if (covered) this.setSelected(null);
    const own = this.ownTray();
    if (own && this.steps.length === 0) own.domeTarget = covered ? 0 : 1;
    this.requestFrame();
  }

  /** Allow picking dishes from the own tray. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.hovered = null;
    this.updateCursor();
    this.requestFrame();
  }

  /** Optional: drive the lifted (chopstick-held) dish from outside. The scene also toggles it on click. */
  setSelected(id: string | null): void {
    this.selected = id !== null && this.trayDishes.has(id) ? id : null;
    this.requestFrame();
  }

  /**
   * Raise (open) or lower the player's hands holding the DOM paper menu. `rect` is the menu's viewport rect
   * (getBoundingClientRect); omit it to assume a centred paper 430px wide (max 92vw) and 80vh tall.
   * Call again with the new rect on resize.
   */
  setMenuOpen(open: boolean, rect?: MenuRect): void {
    this.menuOpen = open;
    if (rect) this.menuRect = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    this.placeHands();
    this.requestFrame();
  }

  resize(): void {
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarse || w < 820 ? 1.5 : 1.75));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.layout = this.computeLayout();
    this.camera.fov = this.layout.fov;
    this.camera.updateProjectionMatrix();
    this.placeOwnPlate();
    this.placeHands();
    this.requestFrame();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.running = false;
    cancelAnimationFrame(this.raf);
    for (const off of this.disposers.splice(0)) off();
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
    for (const g of geometries) g.dispose();
    for (const m of mats) {
      for (const value of Object.values(m)) if (value instanceof THREE.Texture) value.dispose();
      m.dispose();
    }
    this.hidden.dispose();
    this.envTarget?.dispose();
    disposeFoodResources();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  /* ---------------------------------------------------------------------------------------------
   * Loop
   * ------------------------------------------------------------------------------------------- */

  private start(): void {
    if (this.running || this.disposed || document.hidden) return;
    this.running = true;
    this.clock.getDelta();
    const tick = (): void => {
      if (!this.running) return;
      this.frame();
      if (this.needsContinuous()) this.raf = requestAnimationFrame(tick);
      else this.running = false;
    };
    this.raf = requestAnimationFrame(tick);
  }

  private requestFrame(): void {
    this.settleFrames = 90;
    if (!this.running) this.start();
  }

  private settleFrames = 0;

  private needsContinuous(): boolean {
    if (!this.reducedMotion.matches) return true;
    // Reduced motion: render while something is still converging, then idle.
    if (this.steps.length > 0 || this.pendingHand || this.pendingPlates) {
      this.settleFrames = 90;
      return true;
    }
    return this.settleFrames-- > 0;
  }

  private frame(): void {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    const motion = this.reducedMotion.matches ? 0 : 1;
    this.time += dt * motion;
    if (this.pendingPlates || this.pendingHand) this.reconcile();
    this.runSteps(dt);
    this.updateBelt(dt, motion);
    this.updateDishes(dt);
    this.updateChopsticks(dt);
    this.updateAmbient(dt, motion);
    this.updateCamera(dt, motion);
    this.updateHands(dt, motion);
    this.updateHover();
    this.renderer.render(this.scene, this.camera);
  }

  private runSteps(dt: number): void {
    const speed = this.reducedMotion.matches ? 8 : 1;
    // Collapse a backlog so the table never lags far behind the game state.
    const hurry = this.steps.length > 6 ? 4 : 1;
    let budget = dt * speed * hurry;
    while (budget > 0 && this.steps.length > 0) {
      const step = this.steps[0];
      if (!step) break;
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
        step.end?.();
        this.steps.shift();
        this.stepStarted = false;
      } else break;
    }
  }

  /* ---------------------------------------------------------------------------------------------
   * Lighting and room
   * ------------------------------------------------------------------------------------------- */

  private buildLights(): void {
    this.scene.add(new THREE.HemisphereLight('#fff3dc', '#8f6b4a', 1.05));
    const key = new THREE.DirectionalLight('#ffe6c2', 2.3);
    key.position.set(-7, 12, 9);
    key.target.position.set(0, 0, 2);
    key.castShadow = true;
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    key.shadow.mapSize.set(coarse ? 1024 : 2048, coarse ? 1024 : 2048);
    const sc = key.shadow.camera;
    sc.left = -9;
    sc.right = 9;
    sc.top = 9;
    sc.bottom = -7;
    sc.near = 2;
    sc.far = 34;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 4;
    this.scene.add(key, key.target);
    const rim = new THREE.DirectionalLight('#d4ecff', 0.7);
    rim.position.set(5, 7, -12);
    this.scene.add(rim);
    const fill = new THREE.DirectionalLight('#ffd7b0', 0.45);
    fill.position.set(8, 3, 8);
    this.scene.add(fill);
  }

  private buildRoom(): void {
    const floorTex = canvasTex(512, 512, woodGrain('#7b5236', '#4e321f', '#94684a', 3, 6));
    floorTex.repeat.set(6, 6);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.75 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1.6;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const plaster = new THREE.MeshStandardMaterial({ color: '#f1e7d3', roughness: 0.95 });
    const post = new THREE.MeshStandardMaterial({ color: '#6b4329', roughness: 0.6 });
    const paper = new THREE.MeshStandardMaterial({ color: '#fff8e8', roughness: 0.9, emissive: '#ffefd2', emissiveIntensity: 0.55 });
    const lattice = new THREE.MeshStandardMaterial({ color: '#5c3a24', roughness: 0.55 });
    const backZ = -12;
    const back = new THREE.Mesh(new THREE.PlaneGeometry(34, 12), plaster);
    back.position.set(0, 4.4, backZ);
    this.scene.add(back);
    for (const side of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(34, 12), plaster);
      wall.position.set(side * 13, 4.4, 2);
      wall.rotation.y = -side * Math.PI / 2;
      this.scene.add(wall);
      // Shoji panels on the side walls
      for (let i = 0; i < 4; i++) {
        const panel = this.shoji(2.2, 3.6, paper, lattice);
        panel.position.set(side * 12.95, 2.4, -8 + i * 2.5);
        panel.rotation.y = -side * Math.PI / 2;
        this.scene.add(panel);
      }
    }
    // Wainscot rail and posts
    const rail = new THREE.Mesh(new THREE.BoxGeometry(34, 0.14, 0.12), post);
    rail.position.set(0, 0.9, backZ + 0.06);
    this.scene.add(rail);
    for (const x of [-11, -7.6, 7.6, 11]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.34, 12, 0.3), post);
      p.position.set(x, 4.4, backZ + 0.15);
      this.scene.add(p);
    }
    const beamGeo = new THREE.BoxGeometry(34, 0.36, 0.42);
    for (let i = 0; i < 6; i++) {
      const beam = new THREE.Mesh(beamGeo, post);
      beam.position.set(0, 7.2, backZ + 1 + i * 3.6);
      this.scene.add(beam);
    }
    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(34, 30), new THREE.MeshStandardMaterial({ color: '#c79c6d', roughness: 0.8 }));
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, 7.45, 2);
    this.scene.add(ceiling);

    this.buildWindow(backZ);
    this.buildScroll(backZ);
    this.buildShelf(backZ);
    this.buildNoren(backZ);
    this.buildLanterns();
    for (const [x, z] of [[-9.6, -10.6], [9.9, -10.4], [-11.6, 5.5]] as const) this.buildBamboo(x, z);
  }

  private shoji(w: number, h: number, paper: THREE.Material, lattice: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), paper);
    g.add(p);
    const bars: THREE.BufferGeometry[] = [];
    const frame = 0.08;
    for (let i = 0; i <= 3; i++) bars.push(new THREE.BoxGeometry(0.035, h, 0.04).translate(-w / 2 + (i * w) / 3, 0, 0.02));
    for (let j = 0; j <= 6; j++) bars.push(new THREE.BoxGeometry(w, 0.035, 0.04).translate(0, -h / 2 + (j * h) / 6, 0.02));
    bars.push(new THREE.BoxGeometry(w + frame, frame, 0.07).translate(0, h / 2, 0.03), new THREE.BoxGeometry(w + frame, frame, 0.07).translate(0, -h / 2, 0.03));
    bars.push(new THREE.BoxGeometry(frame, h, 0.07).translate(-w / 2, 0, 0.03), new THREE.BoxGeometry(frame, h, 0.07).translate(w / 2, 0, 0.03));
    const merged = mergeGeometries(bars);
    bars.forEach((b) => b.dispose());
    if (merged) g.add(new THREE.Mesh(merged, lattice));
    return g;
  }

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

  private buildWindow(backZ: number): void {
    const w = 8.6, h = 4.4;
    const view = new THREE.MeshBasicMaterial({ color: '#cfe0c9', toneMapped: false, fog: false });
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(w, h), view);
    glass.position.set(0, 3.9, backZ + 0.02);
    this.scene.add(glass);
    this.loadTexture('assets/textures/window-garden.jpeg', (t) => {
      view.map = t;
      view.color.set('#f4ece0');
      view.needsUpdate = true;
    });
    const wood = new THREE.MeshStandardMaterial({ color: '#5d3a22', roughness: 0.5 });
    const bars: THREE.BufferGeometry[] = [];
    const add = (bw: number, bh: number, x: number, y: number, d = 0.12): void => {
      bars.push(new THREE.BoxGeometry(bw, bh, d).translate(x, y, 0.06));
    };
    add(w + 0.5, 0.26, 0, h / 2 + 0.1, 0.22);
    add(w + 0.5, 0.3, 0, -h / 2 - 0.1, 0.4);
    add(0.26, h + 0.4, -w / 2 - 0.12, 0, 0.22);
    add(0.26, h + 0.4, w / 2 + 0.12, 0, 0.22);
    for (let i = 1; i < 4; i++) add(0.09, h, -w / 2 + (i * w) / 4, 0);
    // kumiko transom band
    for (let i = 0; i < 24; i++) add(0.025, 0.7, -w / 2 + (i + 0.5) * (w / 24), h / 2 - 0.35, 0.05);
    add(w, 0.05, 0, h / 2 - 0.7, 0.06);
    const merged = mergeGeometries(bars);
    bars.forEach((b) => b.dispose());
    if (merged) {
      const frame = new THREE.Mesh(merged, wood);
      frame.position.set(0, 3.9, backZ);
      this.scene.add(frame);
    }
    // Low planter under the window with moss stones
    const planter = new THREE.Mesh(new RoundedBoxGeometry(w + 0.4, 0.5, 0.8, 2, 0.06), wood);
    planter.position.set(0, 1.1, backZ + 0.5);
    this.scene.add(planter);
    const moss = new THREE.MeshStandardMaterial({ color: '#4f7a3a', roughness: 0.9 });
    const stone = new THREE.MeshStandardMaterial({ color: '#8f8a7c', roughness: 0.85 });
    const r = rng(17);
    for (let i = 0; i < 16; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.22 + r() * 0.18, 12, 8), i % 3 ? moss : stone);
      m.scale.y = 0.55;
      m.position.set(-w / 2 + 0.4 + r() * (w - 0.8), 1.38, backZ + 0.45 + (r() - 0.5) * 0.3);
      this.scene.add(m);
    }
  }

  private buildScroll(backZ: number): void {
    const g = new THREE.Group();
    const art = new THREE.MeshStandardMaterial({ color: '#f3ead6', roughness: 0.9 });
    const silk = new THREE.MeshStandardMaterial({ color: PALETTE.emerald, roughness: 0.8 });
    const rod = new THREE.MeshStandardMaterial({ color: '#2a1a12', roughness: 0.4 });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 4.0), silk);
    const paperMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 2.9), art);
    paperMesh.position.set(0, -0.05, 0.01);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.9, 12), rod);
    top.rotation.z = Math.PI / 2;
    top.position.y = 2.02;
    const bottom = top.clone();
    bottom.position.y = -2.02;
    const cord = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.008, 4, 24, Math.PI), rod);
    cord.position.y = 2.0;
    g.add(back, paperMesh, top, bottom, cord);
    g.position.set(-5.7, 4.0, backZ + 0.04);
    this.scene.add(g);
    this.loadTexture('assets/textures/scroll-wave.jpeg', (t) => {
      art.map = t;
      art.color.set('#ffffff');
      art.needsUpdate = true;
    });
  }

  private buildShelf(backZ: number): void {
    const wood = new THREE.MeshStandardMaterial({ map: canvasTex(256, 64, woodGrain('#8a5a35', '#5c3820', '#a6744a', 5)), roughness: 0.6 });
    const r = rng(5);
    const glazes = ['#1f5e4f', '#f5eedd', '#d9603f', '#2f3b36', '#c9a56b', '#89b3a4'].map((c) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.15 }));
    for (let level = 0; level < 3; level++) {
      const y = 2.0 + level * 1.25;
      const board = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.1, 0.6), wood);
      board.position.set(5.8, y, backZ + 0.32);
      board.castShadow = true;
      this.scene.add(board);
      let x = 3.8;
      while (x < 7.8) {
        const kind = Math.floor(r() * 3);
        const mat = glazes[Math.floor(r() * glazes.length)] ?? glazes[0];
        let mesh: THREE.Mesh;
        if (kind === 0) {
          const h = 0.5 + r() * 0.35;
          mesh = new THREE.Mesh(new THREE.LatheGeometry([[0, 0], [0.16, 0], [0.2, 0.1], [0.19, h * 0.6], [0.08, h * 0.85], [0.06, h], [0, h]].map(([a, b]) => new THREE.Vector2(a, b)), 24), mat);
        } else if (kind === 1) {
          mesh = new THREE.Mesh(new THREE.LatheGeometry([[0, 0], [0.1, 0], [0.26, 0.16], [0.24, 0.17], [0, 0.06]].map(([a, b]) => new THREE.Vector2(a, b)), 28), mat);
        } else {
          mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.13, 0.32, 20), mat);
          mesh.position.y = 0.16;
        }
        mesh.position.x = x;
        mesh.position.y += y + 0.05;
        mesh.position.z = backZ + 0.32;
        mesh.castShadow = true;
        this.scene.add(mesh);
        x += 0.5 + r() * 0.25;
      }
    }
    // Small potted plant on the top shelf
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.17, 0.3, 20), glazes[2] ?? wood);
    pot.position.set(7.9, 4.65, backZ + 0.32);
    this.scene.add(pot);
    const leafMat = new THREE.MeshStandardMaterial({ color: '#3f7f3a', roughness: 0.6, side: THREE.DoubleSide });
    const leaf = new THREE.PlaneGeometry(0.16, 0.5).translate(0, 0.25, 0);
    for (let i = 0; i < 9; i++) {
      const l = new THREE.Mesh(leaf, leafMat);
      l.position.set(7.9, 4.78, backZ + 0.32);
      l.rotation.set(-0.5 + r() * 0.3, (i / 9) * Math.PI * 2, 0.3);
      this.scene.add(l);
    }
  }

  private buildNoren(backZ: number): void {
    const tex = canvasTex(512, 256, (ctx, w, h) => {
      seigaiha(ctx, 0, 0, w, h, 32, '#2a7262', PALETTE.emerald);
      ctx.fillStyle = PALETTE.ivory;
      ctx.beginPath();
      ctx.arc(w / 2, h * 0.42, 46, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.coral;
      ctx.beginPath();
      ctx.arc(w / 2, h * 0.42, 30, 0, Math.PI * 2);
      ctx.fill();
    });
    const strips = 4;
    const width = 2.6;
    const g = new THREE.Group();
    g.position.set(-9.4, 5.2, backZ + 0.3);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, width + 0.4, 10), new THREE.MeshStandardMaterial({ color: '#3a2618' }));
    rod.rotation.z = Math.PI / 2;
    g.add(rod);
    for (let i = 0; i < strips; i++) {
      const geo = new THREE.PlaneGeometry(width / strips - 0.04, 1.9, 2, 6).translate(0, -0.95, 0);
      const uv = geo.getAttribute('uv');
      for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / strips);
      const strip = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, side: THREE.DoubleSide }));
      strip.position.x = -width / 2 + (i + 0.5) * (width / strips);
      g.add(strip);
      this.norenStrips.push(strip);
    }
    this.scene.add(g);
    // dark doorway behind the noren
    const door = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 5), new THREE.MeshStandardMaterial({ color: '#3b2a1e', roughness: 1 }));
    door.position.set(-9.4, 2.6, backZ + 0.03);
    this.scene.add(door);
  }

  private buildLanterns(): void {
    const ribTex = canvasTex(64, 256, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#fff0d2');
      g.addColorStop(0.5, '#ffffff');
      g.addColorStop(1, '#ffe7c0');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#c49a6a';
      for (let i = 0; i < 18; i++) ctx.fillRect(0, (i + 0.5) * (h / 18), w, 1.5);
    });
    const profile: THREE.Vector2[] = [];
    for (let i = 0; i <= 36; i++) {
      const t = i / 36;
      const r = 0.48 * Math.pow(Math.sin(Math.PI * (0.08 + t * 0.84)), 0.7) * (1 - 0.025 * Math.abs(Math.sin(t * Math.PI * 18)));
      profile.push(new THREE.Vector2(r, -0.6 + t * 1.2));
    }
    const body = new THREE.LatheGeometry(profile, 32);
    const cap = new THREE.CylinderGeometry(0.2, 0.22, 0.1, 20);
    const capMat = new THREE.MeshStandardMaterial({ color: '#1f1512', roughness: 0.4 });
    const cord = new THREE.CylinderGeometry(0.008, 0.008, 1, 4).translate(0, 0.5, 0);
    const spots: [number, number, number, string][] = [
      [-4.6, 3.3, -0.8, PALETTE.coral], [0, 3.55, -2.2, PALETTE.ivory], [4.6, 3.3, -0.8, PALETTE.coral],
      [-7.2, 3.9, -6.5, PALETTE.ivory], [7.2, 3.9, -6.5, PALETTE.ivory], [-2.5, 4.1, -7.4, PALETTE.coral], [2.5, 4.1, -7.4, PALETTE.coral],
      [-7.4, 3.6, 3.2, PALETTE.coral], [7.4, 3.6, 3.2, PALETTE.coral],
    ];
    spots.forEach(([x, y, z, color], i) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      const mat = new THREE.MeshStandardMaterial({ map: ribTex, color, emissive: color, emissiveMap: ribTex, emissiveIntensity: color === PALETTE.coral ? 0.85 : 0.65, roughness: 0.8 });
      const m = new THREE.Mesh(body, mat);
      const top = new THREE.Mesh(cap, capMat);
      top.position.y = 0.6;
      const bottom = new THREE.Mesh(cap, capMat);
      bottom.position.y = -0.6;
      const c = new THREE.Mesh(cord, capMat);
      c.position.y = 0.65;
      c.scale.y = 7.45 - y - 0.6;
      g.add(m, top, bottom, c);
      g.userData.phase = i * 1.3;
      this.scene.add(g);
      this.lanterns.push(g);
      if (i < 3) {
        const light = new THREE.PointLight('#ffb978', 5, 9, 2);
        light.position.set(x, y - 0.1, z);
        this.scene.add(light);
      }
    });
  }

  private buildBamboo(x: number, z: number): void {
    const stalk = new THREE.MeshStandardMaterial({ color: '#7fa04a', roughness: 0.45 });
    const leafMat = new THREE.MeshStandardMaterial({ color: '#4d8a3c', roughness: 0.6, side: THREE.DoubleSide });
    const box = new THREE.Mesh(new RoundedBoxGeometry(1.6, 1.0, 1.2, 2, 0.08), new THREE.MeshStandardMaterial({ color: '#2f3b36', roughness: 0.5 }));
    box.position.set(x, -1.1, z);
    this.scene.add(box);
    const r = rng(Math.round(x * 13 + z * 7) >>> 0);
    const parts: THREE.BufferGeometry[] = [];
    const leaves: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 6; i++) {
      const sx = (r() - 0.5) * 1.1, sz = (r() - 0.5) * 0.8;
      const h = 6.5 + r() * 1.5;
      const lean = (r() - 0.5) * 0.12;
      for (let y = 0; y < h; y += 0.9) {
        parts.push(new THREE.CylinderGeometry(0.055, 0.06, 0.88, 10).translate(sx + lean * y, -0.6 + y + 0.45, sz));
        parts.push(new THREE.TorusGeometry(0.06, 0.014, 6, 12).rotateX(Math.PI / 2).translate(sx + lean * y, -0.6 + y, sz));
        if (y > 2.5 && r() > 0.3) {
          for (let k = 0; k < 4; k++) {
            const leaf = new THREE.PlaneGeometry(0.12, 0.62, 1, 3).translate(0, 0.31, 0);
            const pos = leaf.getAttribute('position');
            for (let v = 0; v < pos.count; v++) {
              const ly = pos.getY(v);
              pos.setX(v, pos.getX(v) * (1 - Math.pow(ly / 0.62, 2)));
              pos.setZ(v, ly * ly * 0.4);
            }
            leaf.rotateX(-0.9 - r() * 0.5).rotateY(r() * Math.PI * 2).translate(sx + lean * y, -0.6 + y, sz);
            leaves.push(leaf);
          }
        }
      }
    }
    const s = mergeGeometries(parts);
    parts.forEach((p) => p.dispose());
    const l = mergeGeometries(leaves);
    leaves.forEach((p) => p.dispose());
    if (s) {
      const mesh = new THREE.Mesh(s, stalk);
      mesh.position.set(x, 0, z);
      this.scene.add(mesh);
    }
    if (l) {
      l.computeVertexNormals();
      const mesh = new THREE.Mesh(l, leafMat);
      mesh.position.set(x, 0, z);
      this.scene.add(mesh);
    }
  }

  /* ---------------------------------------------------------------------------------------------
   * Counter, belt, island
   * ------------------------------------------------------------------------------------------- */

  private woodTop!: THREE.MeshStandardMaterial;

  private buildCounterAndBelt(): void {
    const topTex = canvasTex(1024, 256, woodGrain('#e0bf93', '#b98c5c', '#f1d6ae', 11));
    topTex.wrapS = topTex.wrapT = THREE.MirroredRepeatWrapping;
    topTex.repeat.set(0.12, 0.3);
    topTex.rotation = 0.02;
    this.woodTop = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.48 });
    const outerEdge = BELT_W / 2 + 0.14;
    const counter = new THREE.Mesh(stadiumRing(outerEdge, outerEdge + COUNTER_DEPTH, COUNTER_Y, 0.28, 0.04), this.woodTop);
    counter.receiveShadow = true;
    counter.castShadow = true;
    this.scene.add(counter);
    const fascia = new THREE.Mesh(stadiumRing(outerEdge + COUNTER_DEPTH - 0.25, outerEdge + COUNTER_DEPTH - 0.05, COUNTER_Y - 0.32, 1.3, 0), new THREE.MeshStandardMaterial({ color: '#6e452b', roughness: 0.6 }));
    this.scene.add(fascia);
    const trim = new THREE.Mesh(stadiumRing(outerEdge + COUNTER_DEPTH - 0.08, outerEdge + COUNTER_DEPTH + 0.02, COUNTER_Y - 0.36, 0.08, 0), new THREE.MeshPhysicalMaterial({ color: PALETTE.emerald, roughness: 0.35, clearcoat: 1 }));
    this.scene.add(trim);

    const steel = new THREE.MeshStandardMaterial({ color: '#c3c6c4', metalness: 0.85, roughness: 0.28 });
    const channel = new THREE.Mesh(stadiumRing(-BELT_W / 2 - 0.1, BELT_W / 2 + 0.1, BELT_Y - 0.06, 0.4, 0), new THREE.MeshStandardMaterial({ color: '#4c4f4e', metalness: 0.6, roughness: 0.5 }));
    channel.receiveShadow = true;
    this.scene.add(channel);
    for (const [a, b] of [[-BELT_W / 2 - 0.14, -BELT_W / 2 - 0.04], [BELT_W / 2 + 0.04, BELT_W / 2 + 0.14]] as const) {
      const railMesh = new THREE.Mesh(stadiumRing(a, b, BELT_Y + 0.1, 0.22, 0.012), steel);
      railMesh.castShadow = true;
      railMesh.receiveShadow = true;
      this.scene.add(railMesh);
    }
    const slatGeo = new RoundedBoxGeometry(0.33, 0.05, BELT_W - 0.04, 2, 0.015).translate(0, -0.025, 0);
    const slatMat = new THREE.MeshStandardMaterial({ color: '#d8d2c4', roughness: 0.32, metalness: 0.15 });
    this.slats = new THREE.InstancedMesh(slatGeo, slatMat, this.slatCount);
    this.slats.receiveShadow = true;
    this.slats.frustumCulled = false;
    this.scene.add(this.slats);
  }

  private buildIsland(): void {
    const inner = -BELT_W / 2 - 0.14;
    const island = new THREE.Mesh(stadiumRing(-BELT_R, inner, COUNTER_Y + 0.02, 0.4, 0.04), this.woodTop);
    island.receiveShadow = true;
    this.scene.add(island);
    const top = COUNTER_Y + 0.06;
    const r = rng(23);
    // Raised chef shelf along the centre
    const shelfMat = new THREE.MeshStandardMaterial({ color: '#7a4c2e', roughness: 0.55 });
    const shelf = new THREE.Mesh(new RoundedBoxGeometry(2 * BELT_HALF + 1.2, 0.22, 0.9, 2, 0.05), shelfMat);
    shelf.position.set(0, top + 0.11, 0);
    shelf.castShadow = shelf.receiveShadow = true;
    this.scene.add(shelf);
    // Stacked kaiten plates in family colours
    const plateGeo = new THREE.CylinderGeometry(0.3, 0.24, 0.05, 28);
    const colors = ['#f5eedd', PALETTE.coral, PALETTE.emerald, '#f2c14e', '#89b3a4'];
    for (let s = 0; s < 4; s++) {
      const mat = new THREE.MeshPhysicalMaterial({ color: colors[s % colors.length], roughness: 0.3, clearcoat: 1 });
      const stack = new THREE.InstancedMesh(plateGeo, mat, 4);
      const m = new THREE.Matrix4();
      for (let i = 0; i < 4; i++) {
        m.makeTranslation((r() - 0.5) * 0.02, top + 0.22 + 0.03 + i * 0.055, (r() - 0.5) * 0.02);
        stack.setMatrixAt(i, m);
      }
      stack.position.set(s < 2 ? -3.55 + s * 0.62 : 2.93 + (s - 2) * 0.62, 0, 0.05);
      stack.castShadow = true;
      this.scene.add(stack);
    }
    // Hangiri rice tub
    const tub = new THREE.Mesh(new THREE.LatheGeometry([[0, 0], [0.62, 0], [0.66, 0.05], [0.68, 0.3], [0.62, 0.3], [0.6, 0.06], [0, 0.06]].map(([a, b]) => new THREE.Vector2(a, b)), 40), new THREE.MeshStandardMaterial({ color: '#d7aa72', roughness: 0.55 }));
    tub.position.set(1.4, top + 0.22, 0);
    tub.scale.set(0.8, 0.6, 0.8);
    tub.castShadow = true;
    this.scene.add(tub);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.675, 0.02, 6, 40).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#b76b3a', metalness: 0.8, roughness: 0.3 }));
    band.position.set(1.4, top + 0.29, 0);
    band.scale.set(0.8, 0.8, 0.8);
    this.scene.add(band);
    const riceFill = new THREE.Mesh(new THREE.SphereGeometry(0.6, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.25, 1), new THREE.MeshStandardMaterial({ color: '#faf6ec', roughness: 0.8 }));
    riceFill.position.set(1.4, top + 0.36, 0);
    riceFill.scale.set(0.8, 1, 0.8);
    this.scene.add(riceFill);
    const paddle = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.03, 0.7, 2, 0.01), new THREE.MeshStandardMaterial({ color: '#e7cfa6' }));
    paddle.position.set(1.5, top + 0.46, 0.1);
    paddle.rotation.set(0.5, 0.4, 0.2);
    this.scene.add(paddle);
    // Ikebana: tall vase with branches and coral blossoms
    const vase = new THREE.Mesh(new THREE.LatheGeometry([[0, 0], [0.2, 0], [0.26, 0.2], [0.18, 0.62], [0.13, 0.78], [0.15, 0.82], [0, 0.82]].map(([a, b]) => new THREE.Vector2(a, b)), 32), new THREE.MeshPhysicalMaterial({ color: '#1b3f37', roughness: 0.2, clearcoat: 1 }));
    vase.position.set(-0.2, top + 0.22, 0);
    vase.castShadow = true;
    this.scene.add(vase);
    const branchMat = new THREE.MeshStandardMaterial({ color: '#4a3020', roughness: 0.8 });
    const blossom = new THREE.MeshStandardMaterial({ color: '#f08a78', roughness: 0.6, emissive: '#5a1d10', emissiveIntensity: 0.25 });
    const blossomGeo = new THREE.IcosahedronGeometry(0.07, 1);
    const curve = (pts: [number, number, number][]): void => {
      const c = new THREE.CatmullRomCurve3(pts.map(([a, b, d]) => new THREE.Vector3(a - 0.2, top + 0.92 + b, d)));
      this.scene.add(new THREE.Mesh(new THREE.TubeGeometry(c, 24, 0.022, 6), branchMat));
      for (let i = 0; i < 9; i++) {
        const p = c.getPointAt(0.3 + r() * 0.7);
        const b = new THREE.Mesh(blossomGeo, blossom);
        b.position.copy(p).add(new THREE.Vector3((r() - 0.5) * 0.12, (r() - 0.5) * 0.1, (r() - 0.5) * 0.12));
        b.scale.setScalar(0.7 + r() * 0.6);
        this.scene.add(b);
      }
    };
    curve([[0, 0, 0], [-0.2, 0.6, 0.1], [-0.7, 1.1, 0.05], [-1.2, 1.25, -0.1]]);
    curve([[0, 0, 0], [0.2, 0.4, -0.05], [0.6, 0.75, 0.05], [0.9, 0.8, 0.15]]);
    // Teapot and cups
    const teapot = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 16).scale(1, 0.8, 1), new THREE.MeshPhysicalMaterial({ color: '#2f3b36', roughness: 0.25, clearcoat: 1 }));
    teapot.position.set(2.6, top + 0.38, 0.1);
    this.scene.add(teapot);
  }

  /* ---------------------------------------------------------------------------------------------
   * Own seat: plate, chopsticks, tea, soy dish
   * ------------------------------------------------------------------------------------------- */

  private plateGlaze = new THREE.MeshPhysicalMaterial({ color: PALETTE.ivory, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.1 });
  private plateRim = new THREE.MeshPhysicalMaterial({ color: PALETTE.emerald, roughness: 0.3, clearcoat: 1 });

  private longPlate(width: number, depth: number): THREE.Group {
    const g = new THREE.Group();
    const base = new THREE.Mesh(new RoundedBoxGeometry(width, 0.07, depth, 3, 0.03), this.plateGlaze);
    base.position.y = 0.035;
    base.castShadow = base.receiveShadow = true;
    const rimGeo = new RoundedBoxGeometry(width + 0.04, 0.05, depth + 0.04, 3, 0.02);
    const rim = new THREE.Mesh(rimGeo, this.plateRim);
    rim.position.y = 0.012;
    g.add(base, rim);
    return g;
  }

  private matMaterial: THREE.MeshStandardMaterial | null = null;

  /** Woven bamboo placemat (sudare) for a seat. */
  private placemat(width: number, depth: number): THREE.Mesh {
    this.matMaterial ??= new THREE.MeshStandardMaterial({
      map: canvasTex(256, 512, (ctx, w, h) => {
        ctx.fillStyle = '#cdbb84';
        ctx.fillRect(0, 0, w, h);
        const r = rng(91);
        const slat = 14;
        for (let y = 0; y < h; y += slat) {
          const g = ctx.createLinearGradient(0, y, 0, y + slat);
          const tone = 0.92 + r() * 0.1;
          g.addColorStop(0, `rgba(120,98,52,0.55)`);
          g.addColorStop(0.25, `rgba(${Math.round(232 * tone)},${Math.round(214 * tone)},${Math.round(160 * tone)},1)`);
          g.addColorStop(0.8, `rgba(${Math.round(214 * tone)},${Math.round(192 * tone)},${Math.round(136 * tone)},1)`);
          g.addColorStop(1, 'rgba(110,88,46,0.7)');
          ctx.fillStyle = g;
          ctx.fillRect(0, y, w, slat);
        }
        ctx.fillStyle = PALETTE.emerald;
        for (const x of [w * 0.18, w * 0.82]) ctx.fillRect(x - 2, 0, 4, h);
        ctx.fillRect(0, 0, 8, h);
        ctx.fillRect(w - 8, 0, 8, h);
      }),
      roughness: 0.7,
    });
    const mat = new THREE.Mesh(new RoundedBoxGeometry(width, 0.025, depth, 2, 0.01), this.matMaterial);
    mat.receiveShadow = true;
    return mat;
  }

  private buildOwnSeat(): void {
    const mat = this.placemat(6.4, 1.25);
    mat.name = 'own-mat';
    mat.position.y = COUNTER_Y + 0.012;
    this.scene.add(mat);
    this.ownPlate = new THREE.Group();
    this.ownPlateMesh = new THREE.Mesh(new RoundedBoxGeometry(1, 0.07, 1, 3, 0.03), this.plateGlaze);
    this.ownPlateMesh.position.y = 0.035;
    this.ownPlateMesh.castShadow = this.ownPlateMesh.receiveShadow = true;
    const rim = new THREE.Mesh(new RoundedBoxGeometry(1, 0.05, 1, 3, 0.02), this.plateRim);
    rim.position.y = 0.012;
    rim.name = 'rim';
    this.ownPlate.add(this.ownPlateMesh, rim);
    this.ownPlate.position.y = COUNTER_Y;
    this.ownPlate.visible = false;
    this.scene.add(this.ownPlate);

    // Chopsticks on a ceramic rest
    const restMat = new THREE.MeshPhysicalMaterial({ color: PALETTE.coral, roughness: 0.3, clearcoat: 1 });
    const rest = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.26, 6, 14).rotateZ(Math.PI / 2), restMat);
    rest.name = 'chopstick-rest';
    rest.castShadow = true;
    this.scene.add(rest);
    this.chopsticks = new THREE.Group();
    const stickMat = new THREE.MeshPhysicalMaterial({ color: '#3a2218', roughness: 0.3, clearcoat: 1 });
    const tipMat = new THREE.MeshPhysicalMaterial({ color: PALETTE.ivory, roughness: 0.3, clearcoat: 1 });
    const bandMat = new THREE.MeshPhysicalMaterial({ color: PALETTE.coral, roughness: 0.3, clearcoat: 1 });
    const stick = new THREE.CylinderGeometry(0.03, 0.014, 2.2, 10).translate(0, 1.1, 0);
    const tip = new THREE.CylinderGeometry(0.019, 0.014, 0.3, 10).translate(0, 0.15, 0);
    const band = new THREE.CylinderGeometry(0.032, 0.031, 0.14, 10).translate(0, 1.6, 0);
    const makeStick = (): THREE.Group => {
      const s = new THREE.Group();
      const a = new THREE.Mesh(stick, stickMat);
      const b = new THREE.Mesh(tip, tipMat);
      const c = new THREE.Mesh(band, bandMat);
      a.castShadow = b.castShadow = c.castShadow = true;
      s.add(a, b, c);
      return s;
    };
    this.chopA = makeStick();
    this.chopB = makeStick();
    this.chopsticks.add(this.chopA, this.chopB);
    this.scene.add(this.chopsticks);

    // Teacup and soy dish for atmosphere
    const tea = createFood('tea');
    tea.scale.setScalar(0.62);
    tea.name = 'own-tea';
    this.scene.add(tea);
    const soy = new THREE.Mesh(new THREE.LatheGeometry([[0, 0], [0.24, 0], [0.3, 0.06], [0.28, 0.07], [0.22, 0.03], [0, 0.03]].map(([a, b]) => new THREE.Vector2(a, b)), 32), new THREE.MeshPhysicalMaterial({ color: PALETTE.ivory, roughness: 0.25, clearcoat: 1 }));
    soy.name = 'own-soy';
    soy.castShadow = soy.receiveShadow = true;
    const soyPool = new THREE.Mesh(new THREE.CircleGeometry(0.22, 28).rotateX(-Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: '#2a1206', roughness: 0.05, clearcoat: 1 }));
    soyPool.position.y = 0.035;
    soy.add(soyPool);
    this.scene.add(soy);
  }

  private placeOwnPlate(): void {
    const L = this.layout;
    const cols = L.plateCols;
    const n = Math.max(this.ownItems.size, 1);
    const rows = Math.max(1, Math.ceil(n / cols));
    const width = cols * 0.56 + 0.3;
    const depth = rows * 0.6 + 0.2;
    this.ownPlate.position.set(L.plateAt.x, COUNTER_Y, L.plateAt.z + (rows - 1) * 0.12);
    this.ownPlate.rotation.y = L.plateYaw;
    this.ownPlateMesh.scale.set(width, 1, depth);
    const rim = this.ownPlate.getObjectByName('rim');
    if (rim) rim.scale.set(width + 0.05, 1, depth + 0.05);
    this.ownPlate.userData.cols = cols;
    this.ownPlate.userData.width = width;
    this.ownPlate.userData.depth = depth;
    const mat = this.scene.getObjectByName('own-mat');
    if (mat) {
      mat.position.set(0, COUNTER_Y + 0.012, L.plateAt.z + 0.05);
      mat.visible = !this.idle();
    }
    const rest = this.scene.getObjectByName('chopstick-rest');
    if (rest) rest.position.set(L.restAt.x, COUNTER_Y + 0.06, L.restAt.z);
    const tea = this.scene.getObjectByName('own-tea');
    if (tea) tea.position.set(L.restAt.x + 0.9, COUNTER_Y, L.restAt.z - 0.5);
    const soy = this.scene.getObjectByName('own-soy');
    if (soy) soy.position.set(L.restAt.x + 0.25, COUNTER_Y, L.restAt.z + 0.55);
    this.layoutItems(this.ownItems, this.ownPlate, cols, 0.56, 0.6);
  }

  /* ---------------------------------------------------------------------------------------------
   * Idle hero composition
   * ------------------------------------------------------------------------------------------- */

  private buildHero(): void {
    this.heroGroup = new THREE.Group();
    const platter = new THREE.Mesh(new THREE.LatheGeometry([[0, 0], [1.25, 0], [1.42, 0.04], [1.5, 0.12], [1.46, 0.13], [1.3, 0.07], [0, 0.06]].map(([a, b]) => new THREE.Vector2(a, b)), 64), this.plateGlaze);
    platter.scale.set(1.2, 1, 0.78);
    platter.castShadow = platter.receiveShadow = true;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.47, 0.025, 8, 80).rotateX(Math.PI / 2), this.plateRim);
    rim.scale.set(1.2, 1, 0.78);
    rim.position.y = 0.12;
    this.heroGroup.add(platter, rim);
    const items: [string, number | undefined, number, number, number, number][] = [
      ['nigiri', 2, -0.55, 0.1, 0.92, -0.2],
      ['nigiri', 1, 0.42, -0.36, 0.78, 0.25],
      ['uramaki', 3, 0.98, 0.25, 0.72, -0.3],
      ['maki-roll', 2, -1.25, -0.25, 0.7, 0.3],
      ['wasabi', undefined, 1.38, -0.35, 0.42, -0.5],
      ['nigiri', 3, 0.35, 0.48, 0.7, -0.15],
    ];
    for (const [type, variant, x, z, s, yaw] of items) {
      const f = createFood(type, variant);
      f.position.set(x, 0.07, z);
      f.scale.setScalar(s);
      f.rotation.y = yaw;
      f.userData.baseScale = s;
      f.userData.phase = x * 3;
      this.heroGroup.add(f);
      this.heroItems.push(f);
    }
    this.heroGroup.position.set(0, COUNTER_Y, BELT_R + BELT_W / 2 + 1.25);
    this.scene.add(this.heroGroup);
  }

  /* ---------------------------------------------------------------------------------------------
   * Trays and belt decor
   * ------------------------------------------------------------------------------------------- */

  private domeMaterial: THREE.MeshPhysicalMaterial | null = null;

  private makeDomeMaterial(): THREE.MeshPhysicalMaterial {
    if (this.domeMaterial) return this.domeMaterial;
    // Lathe UV: v = 0 at the rim, v = 1 at the apex; canvas y runs the other way (flipY).
    const tex = canvasTex(1024, 512, (ctx, w, h) => {
      ctx.fillStyle = PALETTE.ivory;
      ctx.fillRect(0, 0, w, h);
      const r = rng(77);
      for (let i = 0; i < 1600; i++) {
        ctx.fillStyle = r() > 0.5 ? '#ddd2bb' : '#fffaf0';
        ctx.globalAlpha = 0.35;
        ctx.fillRect(r() * w, r() * h, 1.5, 1.5);
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = PALETTE.emerald;
      ctx.fillRect(0, h * 0.955, w, h * 0.045);
      seigaiha(ctx, 0, h * 0.73, w, h * 0.22, 26, '#2a7262', PALETTE.ivory);
      ctx.fillStyle = PALETTE.coral;
      ctx.fillRect(0, h * 0.715, w, h * 0.012);
      ctx.fillStyle = PALETTE.emerald;
      ctx.fillRect(0, h * 0.04, w, h * 0.01);
    });
    tex.wrapT = THREE.ClampToEdgeWrapping;
    this.domeMaterial = new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06 });
    return this.domeMaterial;
  }

  private trayGeometries: { base: THREE.BufferGeometry; rim: THREE.BufferGeometry; inner: THREE.BufferGeometry; dome: THREE.BufferGeometry; knob: THREE.BufferGeometry; proxy: THREE.BufferGeometry } | null = null;
  private trayMaterials: { lacquer: THREE.Material; inner: THREE.Material; knob: THREE.Material } | null = null;

  private makeTray(): Tray {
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
      rounded(hole, w - 0.09, d - 0.09, r * 0.6);
      frame.holes.push(hole);
      const rim = new THREE.ExtrudeGeometry(frame, { depth: 0.12, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 2 }).rotateX(-Math.PI / 2);
      const baseShape = new THREE.Shape();
      rounded(baseShape, w, d, r);
      const base = new THREE.ExtrudeGeometry(baseShape, { depth: 0.06, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2 }).rotateX(-Math.PI / 2);
      const inner = new THREE.PlaneGeometry(TRAY_L - 0.16, TRAY_D - 0.16).rotateX(-Math.PI / 2);
      const profile: THREE.Vector2[] = [];
      for (let i = 0; i <= 24; i++) {
        const a = (i / 24) * (Math.PI / 2);
        profile.push(new THREE.Vector2(Math.cos(a) * 1, 0.02 + Math.pow(Math.sin(a), 0.85) * 0.46));
      }
      profile.unshift(new THREE.Vector2(1.02, 0.02));
      profile.unshift(new THREE.Vector2(1.02, -0.01));
      // Superellipse plan so the dome covers the rectangular tray corners without poking through.
      const dome = new THREE.LatheGeometry(profile, 96);
      const rx = TRAY_L / 2 - 0.035, rz = TRAY_D / 2 - 0.035;
      const dp = dome.getAttribute('position');
      for (let i = 0; i < dp.count; i++) {
        const x = dp.getX(i), z = dp.getZ(i);
        const a = Math.atan2(z, x);
        const k = Math.pow(Math.pow(Math.abs(Math.cos(a)), 3.2) + Math.pow(Math.abs(Math.sin(a)), 3.2), -1 / 3.2);
        dp.setXYZ(i, x * k * rx, dp.getY(i), z * k * rz);
      }
      dome.computeVertexNormals();
      const knob = new THREE.LatheGeometry([[0, 0], [0.12, 0], [0.07, 0.06], [0.1, 0.12], [0.13, 0.18], [0.1, 0.24], [0, 0.26]].map(([a, b]) => new THREE.Vector2(a, b)), 28);
      const proxy = new THREE.BoxGeometry(TRAY_L, 0.7, TRAY_D).translate(0, 0.35, 0);
      this.trayGeometries = { base, rim, inner, dome, knob, proxy };
      const innerTex = canvasTex(512, 256, woodGrain('#e6c89c', '#c39b6a', '#f6e2c2', 31));
      this.trayMaterials = {
        lacquer: new THREE.MeshPhysicalMaterial({ color: PALETTE.emerald, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.1 }),
        inner: new THREE.MeshStandardMaterial({ map: innerTex, roughness: 0.55 }),
        knob: new THREE.MeshPhysicalMaterial({ color: PALETTE.coral, roughness: 0.25, clearcoat: 1 }),
      };
    }
    const G = this.trayGeometries;
    const Mt = this.trayMaterials;
    if (!Mt) throw new Error('tray materials missing');
    const root = new THREE.Group();
    const base = new THREE.Mesh(G.base, Mt.lacquer);
    base.position.y = BELT_Y;
    const rim = new THREE.Mesh(G.rim, Mt.lacquer);
    rim.position.y = BELT_Y + 0.06;
    const inner = new THREE.Mesh(G.inner, Mt.inner);
    inner.position.y = BELT_Y + 0.08;
    for (const m of [base, rim]) m.castShadow = m.receiveShadow = true;
    inner.receiveShadow = true;
    const content = new THREE.Group();
    content.position.y = BELT_Y + 0.08;
    const dome = new THREE.Group();
    const shell = new THREE.Mesh(G.dome, this.makeDomeMaterial());
    shell.castShadow = shell.receiveShadow = true;
    const knob = new THREE.Mesh(G.knob, Mt.knob);
    knob.position.y = 0.47;
    knob.castShadow = true;
    const proxy = new THREE.Mesh(G.proxy, this.hidden);
    proxy.userData.dome = true;
    dome.add(shell, knob, proxy);
    dome.position.y = DOME_Y;
    root.add(base, rim, inner, content, dome);
    this.scene.add(root);
    return { root, content, dome, domeOpen: 0, domeTarget: 0, seat: 0 };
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

  private smallPlateGeo: { base: THREE.BufferGeometry; band: THREE.BufferGeometry } | null = null;
  private readonly plateBandMats = new Map<string, THREE.Material>();

  private smallPlate(color: string): THREE.Group {
    this.smallPlateGeo ??= {
      base: new THREE.LatheGeometry([[0, 0], [0.22, 0], [0.27, 0.025], [0.31, 0.06], [0.29, 0.065], [0.24, 0.035], [0, 0.03]].map(([a, b]) => new THREE.Vector2(a, b)), 40),
      band: new THREE.TorusGeometry(0.3, 0.012, 6, 40).rotateX(Math.PI / 2).translate(0, 0.062, 0),
    };
    let band = this.plateBandMats.get(color);
    if (!band) {
      band = new THREE.MeshPhysicalMaterial({ color, roughness: 0.3, clearcoat: 1 });
      this.plateBandMats.set(color, band);
    }
    const g = new THREE.Group();
    const base = new THREE.Mesh(this.smallPlateGeo.base, this.plateGlaze);
    base.castShadow = base.receiveShadow = true;
    g.add(base, new THREE.Mesh(this.smallPlateGeo.band, band));
    return g;
  }

  /* ---------------------------------------------------------------------------------------------
   * Reconciliation of hand and plates
   * ------------------------------------------------------------------------------------------- */

  private dishColor(type: string): string {
    const key = normalizeFoodKey(type);
    if (key && isDishKey(key)) {
      const c = new THREE.Color(DISHES[key].color).lerp(new THREE.Color(PALETTE.ivory), 0.25);
      return `#${c.getHexString()}`;
    }
    return PALETTE.coral;
  }

  private makeDish(id: string, type: string, variant: number | undefined, scale: number, withPlate: boolean, detail: 'high' | 'low', pickable: boolean): Dish {
    const root = new THREE.Group();
    const food = createFood(type, variant, { detail });
    const holder = new THREE.Group();
    holder.add(food);
    let plate: THREE.Object3D | null = null;
    if (withPlate) {
      plate = this.smallPlate(this.dishColor(type));
      plate.scale.setScalar(1.75);
      holder.add(plate);
      food.position.y = 0.06;
      food.scale.setScalar(0.92);
    }
    holder.scale.setScalar(scale);
    root.add(holder);
    let proxy: THREE.Mesh | null = null;
    if (pickable) {
      proxy = new THREE.Mesh(this.dishProxyGeo(), this.hidden);
      proxy.userData.dishId = id;
      proxy.scale.setScalar(scale);
      root.add(proxy);
    }
    return { id, key: `${type}:${variant ?? ''}`, root, food: holder, lifter: food, baseY: food.position.y, plate, proxy, slot: new THREE.Vector3(), lift: 0, liftTarget: 0, scale: 0, scaleTarget: 1, phase: Math.random() * 6, leaving: false };
  }

  private proxyGeo: THREE.BufferGeometry | null = null;
  private dishProxyGeo(): THREE.BufferGeometry {
    this.proxyGeo ??= new THREE.BoxGeometry(1.05, 0.62, 1.0).translate(0, 0.31, 0);
    return this.proxyGeo;
  }

  private dropDish(d: Dish): void {
    d.root.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
    });
    d.root.removeFromParent();
  }

  private playedVisual(c: ScenePlayedCard): { type: string; variant: number | undefined; special: boolean } {
    if (c.flipped) return { type: 'flipped', variant: undefined, special: false };
    const face = c.as ?? { type: c.type, variant: c.variant };
    const special = normalizeFoodKey(c.type) === 'special-order' && normalizeFoodKey(face.type) !== 'special-order';
    return { type: face.type, variant: face.variant, special };
  }

  private reconcile(): void {
    const platesChanged = this.pendingPlates;
    this.pendingPlates = false;
    if (platesChanged) this.syncSeats();
    const nextHand = this.pendingHand;
    this.pendingHand = null;

    const self = this.players.find((p) => p.id === this.selfId);
    const selfPlayed = self?.played ?? [];
    if (platesChanged && this.ownPlayedIds.size > 0 && selfPlayed.length === 0) this.resetDraft();
    const newIds = new Set(selfPlayed.map((c) => c.id));
    const pickedFromTray = [...newIds].filter((id) => !this.ownPlayedIds.has(id) && this.trayDishes.has(id));
    for (const id of pickedFromTray) this.queueTransfer(id);
    if (platesChanged) this.ownPlayedIds = newIds;

    if (nextHand) this.applyHand(nextHand);
    if (platesChanged) this.syncOwnPlate(selfPlayed);
  }

  private seatOrder = '';

  private resetDraft(): void {
    this.steps.length = 0;
    this.stepStarted = false;
    this.stepT = 0;
    for (const dish of new Set([...this.trayDishes.values(), ...this.transferring.values(), ...this.ownItems.values(), ...this.leavingDishes])) this.dropDish(dish);
    this.trayDishes.clear();
    this.transferring.clear();
    this.ownItems.clear();
    this.leavingDishes.clear();
    this.ownPlayedIds.clear();
    this.hand = [];
    this.selected = this.hovered = null;
    this.chopPose.active = false;
    this.chopPose.held = 0;
    this.chopPose.pos.set(0, 0, 0);
    this.trayShift = 0;
    this.placeTrays();
    for (const tray of this.trays) tray.domeTarget = tray.seat === 0 && !this.covered ? 1 : 0;
  }

  private syncSeats(): void {
    const n = this.players.length;
    const selfIdx = this.players.findIndex((p) => p.id === this.selfId);
    this.selfIndex = selfIdx >= 0 ? selfIdx : 0;
    const wanted = n === 0 ? 6 : n;
    const seatOrder = JSON.stringify([this.selfId, this.players.map((p) => p.id)]);
    if (seatOrder !== this.seatOrder) {
      this.resetDraft();
      this.seatOrder = seatOrder;
    }
    if (wanted !== this.trays.length) {
      this.rebuildTrays(wanted);
      const own = this.ownTray();
      if (own) own.domeOpen = own.domeTarget = this.covered ? 0 : 1;
    }
    // Opponent seats
    const keep = new Set<string>();
    this.players.forEach((p, i) => {
      if (p.id === this.selfId || (selfIdx < 0 && i === 0)) return;
      keep.add(p.id);
      const seatIndex = (i - this.selfIndex + n) % n;
      let seat = this.seats.get(p.id);
      if (!seat) {
        seat = this.makeSeat(p);
        this.seats.set(p.id, seat);
      }
      if (seat.name !== p.name) this.updateLabel(seat, p.name);
      this.positionSeat(seat, seatIndex);
      this.syncItems(seat.items, seat.plate, p.played, 0.42, 'low', 8, 0.43, 0.48);
    });
    for (const [id, seat] of this.seats) {
      if (keep.has(id)) continue;
      for (const d of seat.items.values()) this.dropDish(d);
      this.disposeLabel(seat);
      for (const extra of seat.extras) releaseFood(extra);
      seat.root.removeFromParent();
      this.seats.delete(id);
    }
    this.ownPlate.visible = n > 0;
    this.placeOwnPlate();
  }

  private riserMat: THREE.Material | null = null;
  private riserMaterial(): THREE.Material {
    this.riserMat ??= new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, woodGrain('#a06a3e', '#734524', '#bb8657', 51)), roughness: 0.55 });
    return this.riserMat;
  }

  private seatFurniture: THREE.Group | null = null;

  private makeSeatFurniture(): THREE.Group {
    if (this.seatFurniture) return this.seatFurniture.clone(true);
    const root = new THREE.Group();
    const mat = this.placemat(4.2, 1.3);
    mat.position.set(0, COUNTER_Y + 0.012, 0.15);
    root.add(mat);
    // A low wooden display riser lifts each opponent's dishes above the domed trays in front of it.
    const riser = new THREE.Mesh(new RoundedBoxGeometry(3.8, 0.3, 1.2, 2, 0.04), this.riserMaterial());
    riser.position.set(0, COUNTER_Y + 0.15, 0.05);
    riser.castShadow = riser.receiveShadow = true;
    root.add(riser);
    const plate = this.longPlate(3.5, 1.05);
    plate.name = 'seat-plate';
    plate.position.set(0, COUNTER_Y + 0.3, 0.05);
    plate.rotation.y = Math.PI; // dishes face the middle of the restaurant (towards the camera)
    root.add(plate);
    const stoolTop = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.5, 0.16, 28), new THREE.MeshStandardMaterial({ color: '#8a5a35', roughness: 0.6 }));
    stoolTop.position.set(0, -0.7, 2.6);
    const cushion = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.52, 0.12, 28), new THREE.MeshStandardMaterial({ color: PALETTE.emerald, roughness: 0.85 }));
    cushion.position.set(0, -0.56, 2.6);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.0, 12), new THREE.MeshStandardMaterial({ color: '#4a3020' }));
    leg.position.set(0, -1.2, 2.6);
    root.add(stoolTop, cushion, leg);
    this.seatFurniture = root;
    return root.clone(true);
  }

  private makeSeat(p: ScenePlayer): Seat {
    const root = this.makeSeatFurniture();
    const plate = root.getObjectByName('seat-plate');
    if (!(plate instanceof THREE.Group)) throw new Error('Seat plate missing');
    const cup = createFood('tea', undefined, { detail: 'low' });
    cup.scale.setScalar(0.5);
    cup.position.set(1.95, COUNTER_Y, 0.4);
    root.add(cup);
    const seat: Seat = { playerId: p.id, name: '', root, plate, items: new Map(), label: null, extras: [cup] };
    this.updateLabel(seat, p.name);
    this.scene.add(root);
    return seat;
  }

  private disposeLabel(seat: Seat): void {
    if (!seat.label) return;
    seat.label.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (material instanceof THREE.MeshStandardMaterial) material.map?.dispose();
        material.dispose();
      }
    });
    seat.label.removeFromParent();
    seat.label = null;
  }

  private updateLabel(seat: Seat, name: string): void {
    seat.name = name;
    this.disposeLabel(seat);
    const tex = canvasTex(512, 160, (ctx, w, h) => {
      ctx.fillStyle = PALETTE.ivory;
      ctx.beginPath();
      ctx.roundRect(4, 4, w - 8, h - 8, 26);
      ctx.fill();
      ctx.strokeStyle = PALETTE.emerald;
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.fillStyle = PALETTE.coral;
      ctx.beginPath();
      ctx.arc(64, h / 2, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.emerald;
      ctx.font = '600 64px Outfit, "DM Sans", Arial, sans-serif';
      ctx.textBaseline = 'middle';
      let label = name;
      while (ctx.measureText(label).width > w - 140 && label.length > 1) label = label.slice(0, -1);
      if (label !== name) label = `${label.slice(0, -1)}…`;
      ctx.fillText(label, 104, h / 2 + 4);
    });
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.47), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.25 }));
    mesh.position.set(0, COUNTER_Y + 0.75, 0.9);
    mesh.rotation.x = -0.15;
    mesh.rotation.y = Math.PI;
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.55, 0.06), new THREE.MeshStandardMaterial({ color: '#4a3020' }));
    stand.position.set(0, -0.45, 0);
    mesh.add(stand);
    seat.label = mesh;
    seat.root.add(mesh);
  }

  /** Seat root sits on the counter just outside the belt, local +z pointing away from the oval centre. */
  private positionSeat(seat: Seat, seatIndex: number): void {
    const p = pathAt(this.seatS(seatIndex), BELT_W / 2 + 0.95);
    seat.root.position.set(p.x, 0, p.z);
    seat.root.rotation.y = Math.atan2(p.nx, p.nz);
  }

  private syncOwnPlate(played: ScenePlayedCard[]): void {
    this.syncItems(this.ownItems, this.ownPlate, played, DISH_SCALE * 1.05, 'high', this.layout.plateCols, 0.56, 0.6);
    this.placeOwnPlate();
  }

  /** Diff a played list into a plate: keep, swap, pop in, shrink out. Nigiri on wasabi stack on their wasabi. */
  private syncItems(items: Map<string, Dish>, parent: THREE.Group, played: ScenePlayedCard[], scale: number, detail: 'high' | 'low', cols: number, dx: number, dz: number): void {
    const live = new Set<string>();
    for (const c of played) {
      live.add(c.id);
      const v = this.playedVisual(c);
      const key = `${v.type}:${v.variant ?? ''}${v.special ? ':so' : ''}`;
      const existing = items.get(c.id);
      if (existing && existing.key === key) {
        existing.root.userData.onWasabi = c.onWasabi;
        continue;
      }
      if (existing) {
        existing.leaving = true;
        existing.scaleTarget = 0;
        items.delete(c.id);
        this.leavingDishes.add(existing);
      }
      const adopted = items === this.ownItems ? this.transferring.get(c.id) : undefined;
      if (adopted) {
        // Chopsticks are carrying this dish; it lands later and replaces its model only if the face changed.
        adopted.key = key;
        adopted.root.userData.onWasabi = c.onWasabi;
        items.set(c.id, adopted);
        continue;
      }
      const dish = this.makeDish(c.id, v.type, v.variant, scale, false, detail, false);
      dish.key = key;
      dish.root.userData.onWasabi = c.onWasabi;
      if (v.special) dish.food.add(this.specialFlag());
      dish.root.position.y = 0.6;
      parent.add(dish.root);
      items.set(c.id, dish);
    }
    for (const [id, d] of items) {
      if (!live.has(id)) {
        d.leaving = true;
        d.scaleTarget = 0;
        items.delete(id);
        this.leavingDishes.add(d);
      }
    }
    this.layoutItems(items, parent, cols, dx, dz);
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

  private layoutItems(items: Map<string, Dish>, parent: THREE.Group, cols: number, dx: number, dz: number): void {
    const list = [...items.values()];
    const ids = new Set(list.map((d) => d.id));
    const stacked = list.filter((d) => typeof d.root.userData.onWasabi === 'string' && ids.has(d.root.userData.onWasabi));
    const flatList = list.filter((d) => !stacked.includes(d));
    const n = flatList.length;
    const rows = Math.max(1, Math.ceil(n / cols));
    flatList.forEach((d, i) => {
      const row = Math.floor(i / cols);
      const inRow = Math.min(cols, n - row * cols);
      const col = i % cols;
      d.slot.set((col - (inRow - 1) / 2) * dx, 0.07, (row - (rows - 1) / 2) * dz);
    });
    for (const d of stacked) {
      const base = items.get(String(d.root.userData.onWasabi));
      if (base) d.slot.copy(base.slot).add(new THREE.Vector3(0.02, 0.13 * (parent === this.ownPlate ? 1 : 0.8), 0.02));
    }
    for (const d of list) if (d.root.parent !== parent && !this.transferring.has(d.id)) parent.add(d.root);
  }

  private applyHand(next: SceneCard[]): void {
    const prev = this.hand;
    this.hand = next;
    const own = this.ownTray();
    if (!own) return;
    const prevIds = new Set(prev.map((c) => c.id));
    const overlap = next.some((c) => prevIds.has(c.id));
    const fullPass = prev.length > 0 && next.length > 0 && !overlap && this.trays.length > 1;
    if (this.selected && !next.some((c) => c.id === this.selected)) this.selected = null;
    if (fullPass) {
      this.queuePass(next);
      return;
    }
    if (prev.length > 0 && next.length > 0 && !overlap) {
      // Solo table: swap contents under the dome.
      this.steps.push(...this.closeOpenSteps(() => this.fillTray(next, true)));
      return;
    }
    const steps: Step[] = [];
    steps.push({ duration: 0.01, end: () => this.fillTray(next, false) });
    this.steps.push(...steps);
  }

  /** Fill the own tray. `instant` places dishes without pop-in (used under a closed dome). */
  private fillTray(cards: SceneCard[], instant: boolean): void {
    const own = this.ownTray();
    if (!own) return;
    const keep = new Set(cards.map((c) => c.id));
    for (const [id, d] of this.trayDishes) {
      if (keep.has(id) || this.transferring.has(id)) continue;
      d.leaving = true;
      d.scaleTarget = 0;
      this.leavingDishes.add(d);
      this.trayDishes.delete(id);
    }
    for (const c of cards) {
      if (this.trayDishes.has(c.id)) continue;
      const dish = this.makeDish(c.id, c.type, c.variant, DISH_SCALE, true, 'high', true);
      if (instant) dish.scale = 1;
      else dish.root.position.y = 0.5;
      own.content.add(dish.root);
      this.trayDishes.set(c.id, dish);
    }
    this.layoutTray();
    for (const d of this.trayDishes.values()) {
      if (instant) d.root.position.copy(d.slot);
      else if (d.scale === 0) d.root.position.set(d.slot.x, d.root.position.y, d.slot.z);
    }
  }

  private layoutTray(): void {
    const list = [...this.trayDishes.values()].filter((d) => !this.transferring.has(d.id));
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
    });
  }

  private closeOpenSteps(whileClosed: () => void): Step[] {
    return [
      { duration: 0.45, start: () => this.setDomeTarget(0) },
      { duration: 0.05, end: whileClosed },
      { duration: 0.5, start: () => this.setDomeTarget(this.covered ? 0 : 1) },
    ];
  }

  private setDomeTarget(v: number): void {
    const own = this.ownTray();
    if (own) own.domeTarget = v;
  }

  private queuePass(next: SceneCard[]): void {
    const n = this.trays.length;
    const shift = -PERIMETER / n;
    this.steps.push(
      { duration: 0.15 },
      { duration: 0.42, start: () => this.setDomeTarget(0) },
      {
        duration: 0.05,
        end: () => {
          for (const d of this.trayDishes.values()) this.dropDish(d);
          this.trayDishes.clear();
          this.selected = null;
        },
      },
      {
        duration: 1.45,
        update: (t) => {
          this.trayShift = shift * ease.inOut(t);
          this.beltOffset = this.passBase + shift * ease.inOut(t);
        },
        start: () => {
          this.passBase = this.beltOffset;
        },
        end: () => {
          this.trayShift = 0;
          this.beltOffset = this.passBase + shift;
          for (const t of this.trays) t.seat = (t.seat + 1) % n;
          this.placeTrays();
          this.fillTray(next, true);
        },
      },
      { duration: 0.35, start: () => this.setDomeTarget(this.covered ? 0 : 1) },
    );
  }

  private passBase = 0;

  /** Chopsticks lift a dish from the tray and carry it to its slot on the own plate. */
  private queueTransfer(id: string): void {
    const dish = this.trayDishes.get(id);
    const own = this.ownTray();
    if (!dish || !own || this.transferring.has(id)) return;
    this.transferring.set(id, dish);
    const from = new THREE.Vector3();
    const to = new THREE.Vector3();
    const carry = 1.05;
    const step: Step = {
      duration: 1.35,
      start: () => {
        dish.root.getWorldPosition(from);
        this.scene.attach(dish.root);
        dish.root.rotation.set(0, 0, 0);
        this.chopPose.active = true;
      },
      update: (t) => {
        // 0-.25 reach, .25-.35 grip, .35-.8 carry, .8-.9 release, .9-1 return
        this.layoutItems(this.ownItems, this.ownPlate, this.layout.plateCols, 0.56, 0.6);
        this.ownPlate.updateMatrixWorld();
        to.copy(dish.slot);
        this.ownPlate.localToWorld(to);
        const top = (v: THREE.Vector3): THREE.Vector3 => v.clone().add(new THREE.Vector3(0, 0.32, 0));
        if (t < 0.25) {
          const k = ease.inOut(t / 0.25);
          this.chopPose.target.copy(this.restPoint()).lerp(top(from), k);
          this.chopPose.openTarget = 0.16;
        } else if (t < 0.35) {
          this.chopPose.target.copy(top(from));
          this.chopPose.openTarget = 0.03;
        } else if (t < 0.8) {
          const k = ease.inOut((t - 0.35) / 0.45);
          const p = from.clone().lerp(to, k);
          p.y += Math.sin(k * Math.PI) * carry;
          dish.root.position.copy(p);
          dish.root.rotation.y = Math.sin(k * Math.PI) * 0.4;
          this.chopPose.target.copy(top(p));
          this.chopPose.openTarget = 0.03;
        } else if (t < 0.9) {
          dish.root.position.copy(to);
          dish.root.rotation.y = 0;
          this.chopPose.target.copy(top(to));
          this.chopPose.openTarget = 0.16;
        } else {
          const k = ease.inOut((t - 0.9) / 0.1);
          this.chopPose.target.copy(top(to)).lerp(this.restPoint(), k);
          this.chopPose.openTarget = 0.08;
        }
      },
      end: () => {
        this.chopPose.active = false;
        this.transferring.delete(id);
        this.trayDishes.delete(id);
        this.selected = this.selected === id ? null : this.selected;
        const landed = this.ownItems.get(id);
        if (landed === dish) {
          // Replace the tray version (with its small plate) by the plate version of the dish.
          const [type, variant] = dish.key.split(':');
          const fresh = this.makeDish(id, type ?? 'fallback', variant ? Number(variant) : undefined, DISH_SCALE * 1.05, false, 'high', false);
          fresh.key = dish.key;
          fresh.root.userData.onWasabi = dish.root.userData.onWasabi;
          if (dish.key.endsWith(':so')) fresh.food.add(this.specialFlag());
          fresh.scale = 1;
          this.dropDish(dish);
          this.ownItems.set(id, fresh);
          this.ownPlate.add(fresh.root);
          this.layoutItems(this.ownItems, this.ownPlate, this.layout.plateCols, 0.56, 0.6);
          fresh.root.position.copy(fresh.slot);
        } else {
          this.dropDish(dish);
        }
        this.layoutTray();
      },
    };
    this.steps.push(step);
  }

  /* ---------------------------------------------------------------------------------------------
   * Per-frame updates
   * ------------------------------------------------------------------------------------------- */

  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpS = new THREE.Vector3(1, 1, 1);
  private readonly yAxis = new THREE.Vector3(0, 1, 0);

  private updateBelt(dt: number, motion: number): void {
    if (this.idle()) this.beltOffset -= dt * 0.32 * motion;
    for (let i = 0; i < this.slatCount; i++) {
      const p = pathAt(i * (PERIMETER / this.slatCount) + this.beltOffset);
      this.tmpQ.setFromAxisAngle(this.yAxis, p.yaw);
      this.tmpV.set(p.x, BELT_Y, p.z);
      this.tmpM.compose(this.tmpV, this.tmpQ, this.tmpS);
      this.slats.setMatrixAt(i, this.tmpM);
    }
    this.slats.instanceMatrix.needsUpdate = true;
    this.placeTrays();
    const showDecor = this.idle();
    for (const d of this.decor) {
      d.obj.visible = showDecor;
      if (!showDecor) continue;
      const p = pathAt(d.s + this.beltOffset);
      d.obj.position.set(p.x, BELT_Y, p.z);
      d.obj.rotation.y = p.yaw + Math.PI / 2;
    }
    for (const t of this.trays) {
      t.domeOpen = damp(t.domeOpen, t.domeTarget, t.domeTarget > t.domeOpen ? 3.2 : 5, dt);
      const k = t.domeOpen;
      const hover = t.seat === 0 && this.domeHover && t.domeTarget === 0 ? 1 : 0;
      t.dome.userData.hover = damp(Number(t.dome.userData.hover ?? 0), hover, 10, dt);
      const h = Number(t.dome.userData.hover);
      t.dome.position.set(0, DOME_Y + ease.in(k) * 5.5 + k * 0.4 + h * 0.08, -k * 1.2);
      t.dome.rotation.set(-k * 0.5, 0, Math.sin(this.time * 6) * 0.01 * h);
      t.dome.visible = k < 0.995;
    }
  }

  private updateDishes(dt: number): void {
    for (const d of this.trayDishes.values()) {
      if (this.transferring.has(d.id)) continue;
      const isSel = d.id === this.selected;
      const isHover = d.id === this.hovered && this.enabled;
      d.liftTarget = isSel ? 0.34 : isHover ? 0.14 : 0;
      d.lift = damp(d.lift, d.liftTarget, 9, dt);
      d.scale = damp(d.scale, d.scaleTarget * (isHover && !isSel ? 1.06 : 1), 10, dt);
      d.root.position.x = damp(d.root.position.x, d.slot.x, 8, dt);
      d.root.position.z = damp(d.root.position.z, d.slot.z, 8, dt);
      d.root.position.y = damp(d.root.position.y, d.slot.y, 8, dt);
      d.lifter.position.y = d.baseY + (d.lift + (isSel ? Math.sin(this.time * 3) * 0.025 : 0)) / DISH_SCALE;
      d.lifter.rotation.y = isSel ? Math.sin(this.time * 1.6) * 0.15 : 0;
      const breathe = 1 + Math.sin(this.time * 2 + d.phase) * 0.012;
      d.food.scale.set(DISH_SCALE * d.scale, DISH_SCALE * d.scale * breathe, DISH_SCALE * d.scale);
    }
    const settle = (items: Map<string, Dish>): void => {
      for (const d of items.values()) {
        if (this.transferring.has(d.id)) continue;
        d.scale = damp(d.scale, d.scaleTarget, 9, dt);
        d.root.position.lerp(d.slot, 1 - Math.exp(-8 * dt));
        d.root.scale.setScalar(Math.max(0.001, d.scale));
      }
    };
    settle(this.ownItems);
    for (const seat of this.seats.values()) settle(seat.items);
    for (const d of this.leavingDishes) {
      d.scale = damp(d.scale, 0, 12, dt);
      d.root.scale.setScalar(Math.max(0.001, d.scale));
      if (d.scale < 0.02) {
        this.dropDish(d);
        this.leavingDishes.delete(d);
      }
    }
  }

  private restPoint(): THREE.Vector3 {
    return new THREE.Vector3(this.layout.restAt.x, COUNTER_Y + 0.12, this.layout.restAt.z);
  }

  private updateChopsticks(dt: number): void {
    const P = this.chopPose;
    const selectedDish = this.selected ? this.trayDishes.get(this.selected) : undefined;
    const holding = !P.active && selectedDish !== undefined && !this.idle();
    if (holding) {
      selectedDish.lifter.getWorldPosition(this.tmpV);
      P.target.copy(this.tmpV).add(new THREE.Vector3(0, 0.2, 0));
      P.openTarget = 0.035;
    } else if (!P.active) {
      P.target.copy(this.restPoint());
      P.openTarget = 0.05;
    }
    if (P.pos.lengthSq() === 0) P.pos.copy(P.target);
    const lambda = P.active ? 18 : 7;
    P.pos.x = damp(P.pos.x, P.target.x, lambda, dt);
    P.pos.y = damp(P.pos.y, P.target.y, lambda, dt);
    P.pos.z = damp(P.pos.z, P.target.z, lambda, dt);
    P.open = damp(P.open, P.openTarget, 14, dt);
    P.held = damp(P.held, P.active || holding ? 1 : 0, P.active ? 16 : 6, dt);
    // Resting: tips just left of the ceramic rest, sticks running right. Held: sticks rise towards the camera.
    const rest = this.tmpV.set(this.layout.restAt.x - 0.35, COUNTER_Y + 0.15, this.layout.restAt.z + 0.05);
    this.chopsticks.position.copy(rest).lerp(P.pos, P.held);
    this.chopsticks.quaternion.slerpQuaternions(this.restQuat, this.heldQuat, P.held);
    this.chopA.position.set(0, 0, -0.05 * (1 - P.held));
    this.chopB.position.set(0, 0, 0.05 * (1 - P.held));
    this.chopA.rotation.set(0, 0, P.open * P.held);
    this.chopB.rotation.set(0, 0, -P.open * 0.4 * P.held);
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
    const game = this.idle() ? 0 : 1;
    this.heroAmount = damp(this.heroAmount, 1 - game, 4, dt);
    this.heroGroup.visible = this.heroAmount > 0.01;
    this.heroGroup.scale.setScalar(0.6 + 0.4 * this.heroAmount);
    this.heroGroup.position.y = COUNTER_Y - (1 - this.heroAmount) * 0.4;
    this.heroItems.forEach((f) => {
      const s = Number(f.userData.baseScale ?? 1);
      const ph = Number(f.userData.phase ?? 0);
      f.scale.set(s, s * (1 + Math.sin(this.time * 2.1 + ph) * 0.02 * motion), s);
    });
  }

  /* ---------------------------------------------------------------------------------------------
   * Camera
   * ------------------------------------------------------------------------------------------- */

  private computeLayout(): Layout {
    const aspect = this.camera.aspect || 1.6;
    const portrait = aspect < 0.9;
    const nearZ = BELT_R; // own tray centre line
    const counterZ = BELT_R + BELT_W / 2 + 0.14;
    if (this.idle()) {
      return {
        target: new THREE.Vector3(0, portrait ? 0.45 : 0.75, counterZ + 0.55),
        pitch: portrait ? 0.72 : 0.3,
        fov: portrait ? 60 : 50,
        dist: portrait ? 4.2 : 4.6,
        halfWidth: portrait ? 1.7 : 2.6,
        plateAt: new THREE.Vector3(-2.2, 0, counterZ + 1.0),
        plateYaw: 0.1,
        plateCols: 6,
        restAt: new THREE.Vector3(2.4, 0, counterZ + 1.1),
      };
    }
    if (portrait) {
      return {
        target: new THREE.Vector3(0, 0.25, nearZ + 0.9),
        pitch: 0.48,
        fov: 60,
        dist: 4.6,
        halfWidth: 1.72,
        plateAt: new THREE.Vector3(0, 0, counterZ + 0.72),
        plateYaw: 0,
        plateCols: 4,
        restAt: new THREE.Vector3(1.05, 0, counterZ + 1.6),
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
      restAt: new THREE.Vector3(1.75, 0, counterZ + 0.8),
    };
  }

  private applyCamera(blend: number): void {
    const L = this.layout;
    const aspect = this.camera.aspect || 1.6;
    const half = THREE.MathUtils.degToRad(L.fov / 2);
    const fitDist = L.halfWidth / (Math.tan(half) * aspect);
    const dist = Math.max(L.dist, fitDist);
    const pos = new THREE.Vector3(L.target.x + this.parallax.x * 0.25, L.target.y + Math.sin(L.pitch) * dist + this.parallax.y * 0.12, L.target.z + Math.cos(L.pitch) * dist);
    this.camPos.lerp(pos, blend);
    this.camLook.lerp(L.target, blend);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  private wasIdle = true;

  private updateCamera(dt: number, motion: number): void {
    const idleNow = this.idle();
    if (idleNow !== this.wasIdle) {
      this.wasIdle = idleNow;
      this.layout = this.computeLayout();
      this.camera.fov = this.layout.fov;
      this.camera.updateProjectionMatrix();
      this.placeOwnPlate();
    }
    const targetPx = this.parallaxTarget.clone().multiplyScalar(motion * (idleNow ? 1 : 0.35));
    this.parallax.lerp(targetPx, 1 - Math.exp(-3 * dt));
    const sway = idleNow ? Math.sin(this.time * 0.25) * 0.08 * motion : 0;
    this.parallax.x += sway * dt;
    this.applyCamera(1 - Math.exp(-(motion ? 2.6 : 30) * dt));
  }

  /* ---------------------------------------------------------------------------------------------
   * Menu hands
   * ------------------------------------------------------------------------------------------- */

  private buildHands(): void {
    const skin = new THREE.MeshPhysicalMaterial({ color: '#df9f78', roughness: 0.5, sheen: 0.3, sheenColor: '#ffc9a8', sheenRoughness: 0.6, emissive: '#5a2410', emissiveIntensity: 0.1 });
    const nail = new THREE.MeshPhysicalMaterial({ color: '#f6d3c6', roughness: 0.22, clearcoat: 1 });
    const sleeve = new THREE.MeshStandardMaterial({ color: PALETTE.emerald, roughness: 0.82 });
    const cuff = new THREE.MeshStandardMaterial({ color: PALETTE.ivory, roughness: 0.75 });
    const capsule = (r: number, l: number): THREE.BufferGeometry => new THREE.CapsuleGeometry(r, l, 8, 16).rotateZ(-Math.PI / 2).translate(l / 2, 0, 0);
    const build = (): THREE.Group => {
      // Hand space (left hand): the paper edge is the plane x = 0 and the paper extends towards +x; the camera
      // looks down -z. The back of the hand faces the camera, fingers reach over the edge and curl behind the
      // paper, the thumb crosses the edge in front of it.
      const hand = new THREE.Group();
      const palm = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), skin);
      palm.scale.set(0.3, 0.37, 0.15);
      palm.position.set(-0.36, -0.02, -0.04);
      palm.rotation.z = -0.12;
      hand.add(palm);
      const fingers: [number, number, number][] = [[0.24, 0.074, 0.3], [0.08, 0.078, 0.33], [-0.08, 0.075, 0.31], [-0.23, 0.066, 0.26]];
      fingers.forEach(([y, r, len], i) => {
        const base = new THREE.Group();
        base.position.set(-0.2 + Math.abs(i - 1.2) * -0.025, y, 0.02);
        base.rotation.set(0, 0.25, 0.05 * (1.5 - i));
        hand.add(base);
        let parent: THREE.Object3D = base;
        const segs = [len * 0.5, len * 0.32, len * 0.25];
        const curls = [0.15, 1.25, 0.95];
        segs.forEach((l, k) => {
          const seg = new THREE.Group();
          seg.rotation.y = curls[k] ?? 0;
          seg.add(new THREE.Mesh(capsule(r * (1 - k * 0.12), l), skin));
          parent.add(seg);
          if (k === 0) {
            const knuckle = new THREE.Mesh(new THREE.SphereGeometry(r * 1.05, 14, 10), skin);
            knuckle.scale.set(1, 0.95, 0.8);
            seg.add(knuckle);
          }
          if (k === segs.length - 1) {
            const n = new THREE.Mesh(new THREE.SphereGeometry(r * 0.72, 12, 8).scale(1, 0.5, 0.9), nail);
            n.position.set(l * 0.9, 0, -r * 0.55);
            seg.add(n);
          } else {
            const next = new THREE.Group();
            next.position.x = l;
            seg.add(next);
            parent = next;
          }
        });
      });
      // Thumb: rooted low on the palm, rises across the edge on the camera side.
      const thumb = new THREE.Group();
      thumb.position.set(-0.3, -0.24, 0.1);
      thumb.rotation.set(0, -0.35, 0.75);
      hand.add(thumb);
      thumb.add(new THREE.Mesh(capsule(0.1, 0.24), skin));
      const tip = new THREE.Group();
      tip.position.x = 0.24;
      tip.rotation.set(0, -0.1, -0.45);
      thumb.add(tip);
      tip.add(new THREE.Mesh(capsule(0.088, 0.17), skin));
      const tn = new THREE.Mesh(new THREE.SphereGeometry(0.062, 12, 8).scale(1, 0.8, 0.45), nail);
      tn.position.set(0.19, 0.01, 0.06);
      tip.add(tn);
      const mound = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), skin);
      mound.scale.set(0.17, 0.15, 0.12);
      mound.position.set(-0.3, -0.24, 0.06);
      hand.add(mound);
      // Wrist, ivory cuff and emerald sleeve run down and out towards the screen corner.
      const arm = new THREE.Group();
      arm.position.set(-0.42, -0.3, -0.06);
      arm.rotation.set(0.25, 0, -0.45);
      hand.add(arm);
      const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 0.5, 24).translate(0, -0.25, 0), skin);
      wrist.scale.z = 0.7;
      arm.add(wrist);
      const c = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.075, 12, 32).rotateX(Math.PI / 2), cuff);
      c.position.y = -0.46;
      c.scale.z = 0.78;
      arm.add(c);
      const s = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.42, 2.6, 28).translate(0, -1.8, 0), sleeve);
      s.scale.z = 0.78;
      arm.add(s);
      hand.traverse((o) => {
        if (o instanceof THREE.Mesh) o.renderOrder = 10;
      });
      return hand;
    };
    this.handL = build();
    this.handR = build();
    this.hands = new THREE.Group();
    this.hands.add(this.handL, this.handR);
    this.hands.visible = false;
    this.camera.add(this.hands);
  }

  private menuRectOrDefault(): MenuRect {
    if (this.menuRect) return this.menuRect;
    const w = window.innerWidth, h = window.innerHeight;
    const width = Math.min(MENU_DEFAULT_RATIO.width, w * MENU_DEFAULT_RATIO.maxVw);
    const height = h * MENU_DEFAULT_RATIO.height;
    return { left: (w - width) / 2, top: (h - height) / 2, width, height };
  }

  /** Map the paper's left/right edges to camera space at a fixed depth and size the hands to the paper. */
  private placeHands(): void {
    if (!this.hands) return;
    const rect = this.menuRectOrDefault();
    const bounds = this.renderer.domElement.getBoundingClientRect();
    const vw = bounds.width || window.innerWidth;
    const vh = bounds.height || window.innerHeight;
    const depth = 3;
    const half = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * depth;
    const toCam = (px: number, py: number): THREE.Vector3 => new THREE.Vector3((((px - bounds.left) / vw) * 2 - 1) * half * this.camera.aspect, -(((py - bounds.top) / vh) * 2 - 1) * half, -depth);
    const gripY = rect.top + rect.height * 0.62;
    const left = toCam(rect.left, gripY);
    const right = toCam(rect.left + rect.width, gripY);
    const unitPerPx = (2 * half) / vh;
    const handPx = THREE.MathUtils.clamp(Math.min(rect.height * 0.3, vw * 0.2), 80, 240);
    const scale = handPx * unitPerPx;
    this.handL.position.copy(left);
    this.handR.position.copy(right);
    this.handL.userData.base = left.clone();
    this.handR.userData.base = right.clone();
    this.handL.userData.scale = scale;
    this.handR.userData.scale = scale;
    this.handL.userData.drop = (vh - gripY + handPx * 2) * unitPerPx;
  }

  private updateHands(dt: number, motion: number): void {
    this.menuAmount = damp(this.menuAmount, this.menuOpen ? 1 : 0, motion ? 6 : 40, dt);
    const k = this.menuAmount;
    this.hands.visible = k > 0.005;
    if (!this.hands.visible) return;
    const drop = Number(this.handL.userData.drop ?? 2);
    const scale = Number(this.handL.userData.scale ?? 0.3);
    const e = ease.out(k);
    [this.handL, this.handR].forEach((hand, i) => {
      const base = hand.userData.base instanceof THREE.Vector3 ? hand.userData.base : new THREE.Vector3();
      const sway = Math.sin(this.time * 1.3 + i * 1.7) * 0.012 * motion;
      hand.position.set(base.x + (i ? 1 : -1) * (1 - e) * scale * 0.8, base.y - (1 - e) * drop + sway, base.z);
      hand.rotation.z = (i ? 1 : -1) * (1 - e) * 0.5;
      hand.scale.set(i ? -scale : scale, scale, scale);
    });
  }

  /* ---------------------------------------------------------------------------------------------
   * Pointer
   * ------------------------------------------------------------------------------------------- */

  private readonly parallaxTarget = new THREE.Vector2();
  private pointerInside = false;

  private bindEvents(): void {
    const el = this.renderer.domElement;
    const listen = <K extends keyof HTMLElementEventMap>(target: HTMLElement, type: K, fn: (e: HTMLElementEventMap[K]) => void): void => {
      target.addEventListener(type, fn);
      this.disposers.push(() => target.removeEventListener(type, fn));
    };
    const setPointer = (e: PointerEvent): void => {
      const r = el.getBoundingClientRect();
      this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    };
    listen(el, 'pointermove', (e) => {
      setPointer(e);
      this.pointerInside = true;
      this.requestFrame();
    });
    listen(el, 'pointerleave', () => {
      this.pointerInside = false;
      this.hovered = null;
      this.domeHover = false;
      this.updateCursor();
    });
    listen(el, 'click', (e) => {
      if (document.elementFromPoint(e.clientX, e.clientY) !== el) return;
      setPointer(e);
      const hit = this.pick();
      if (hit === 'dome') {
        this.options.onOpenTray?.();
      } else if (hit) {
        this.selected = this.selected === hit ? null : hit;
        this.onPick(hit);
      }
      this.requestFrame();
    });
    const onWindowMove = (e: PointerEvent): void => {
      this.parallaxTarget.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    };
    window.addEventListener('pointermove', onWindowMove, { passive: true });
    this.disposers.push(() => window.removeEventListener('pointermove', onWindowMove));
    const onVisibility = (): void => {
      if (document.hidden) {
        this.running = false;
        cancelAnimationFrame(this.raf);
      } else this.requestFrame();
    };
    document.addEventListener('visibilitychange', onVisibility);
    this.disposers.push(() => document.removeEventListener('visibilitychange', onVisibility));
    const onMotion = (): void => this.requestFrame();
    this.reducedMotion.addEventListener('change', onMotion);
    this.disposers.push(() => this.reducedMotion.removeEventListener('change', onMotion));
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(this.container);
    this.disposers.push(() => ro.disconnect());
  }

  private pick(): string | 'dome' | null {
    const own = this.ownTray();
    if (!own || this.steps.length > 0 || this.menuOpen) return null;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    if (own.domeOpen < 0.2 && own.domeTarget === 0) {
      const proxy = own.dome.children.find((c) => c.userData.dome === true);
      return proxy && this.raycaster.intersectObject(proxy, false).length > 0 && this.covered ? 'dome' : null;
    }
    if (!this.enabled || own.domeOpen < 0.8) return null;
    const proxies: THREE.Object3D[] = [];
    for (const d of this.trayDishes.values()) if (d.proxy && !this.transferring.has(d.id)) proxies.push(d.proxy);
    const hit = this.raycaster.intersectObjects(proxies, false)[0];
    const id = hit?.object.userData.dishId;
    return typeof id === 'string' ? id : null;
  }

  private updateHover(): void {
    if (!this.pointerInside) return;
    const hit = this.pick();
    const nextHover = hit && hit !== 'dome' ? hit : null;
    const dome = hit === 'dome';
    if (nextHover !== this.hovered || dome !== this.domeHover) {
      this.hovered = nextHover;
      this.domeHover = dome;
      this.updateCursor();
    }
  }

  private updateCursor(): void {
    this.renderer.domElement.style.cursor = this.hovered || this.domeHover ? 'pointer' : '';
  }
}
