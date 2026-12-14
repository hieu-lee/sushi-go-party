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
import { DISHES, isDishKey } from '../../game/catalog';
import { createFood, disposeFoodResources, foodBounds, foodOutlines, hashString, normalizeFoodKey, OUTLINE_STEPS, releaseFood, type FoodOptions } from './food';
import { AVATAR_LOOKS } from '../avatars';
import { DEFAULT_AVATAR, type SeatLook } from '../../shared/avatars';
import { EMOTE_DURATION_MS, type EmoteId } from '../../shared/emotes';
import { sameLook, type Look } from './look';
import { buddyProgramKeepers, createEmoteTexture, SeatAvatar, speakerTexture } from './seat-avatar';
import { blankFrame, createRenderer, halfFloatTargets, keepSharp, pickQuality, PostChain, TONE_MAPPING } from './post';
import { sfx } from '../audio/sfx';
import {
  addCaddy, addGarnish, addHotWaterTap, addOshibori, Batch, BELT_R, BELT_W, BELT_Y, buildCounter, buildLighting, buildRoom,
  COUNTER_INNER, COUNTER_OUTER, COUNTER_Y, createAtmosphere, createEnvironment, nightFill, PALETTE, PERIMETER, PLATTER_WELL_Y,
  recomputeLatheNormals, RestaurantKit,
} from './restaurant';
import {
  ChopstickRig, copyPose, ease, FoodFx, lerpPose, makePose, STICK_LEN, stickRadius, traitsOf,
  type StickPose,
} from './motion';
import { lightRestaurant } from './restaurant/lighting';
import { RestaurantView } from './restaurant-view';
import { TrayView } from './tray-view';
import { PostBudget, rendererProfile } from './post-budget';
import { FrameGate } from './frame-gate';
import {
  AMBIENT_BUDGET, AMBIENT_PATIENCE, AMBIENT_REST, AXIS_X, AXIS_Y, CARRY, CARRY_CLEAR, CUSHION_TOP,
  DESSERT_BOARD, DISH_SCALE, DOME_CLOSE, DOME_FX_OPEN, DOME_OPEN, DOME_ROOM, DOME_SLICES, DOME_Y,
  GAZE_CONE, GRIP_STILL, HERO_PLATTER_HEIGHT_SCALE, HERO_WELL_Y, HOLD_LIFT, KAITEN_FOOD, KAITEN_FOOT_R,
  KAITEN_SCALE, KAITEN_WELL, MAT_TOP, MAT_Y, MAX_DT, MAX_LAG, OWN_KEPT_BASE, OWN_MAT_DEPTH,
  REACH_CLEAR, REDUCED_SPEED, REST_GAP, REST_HALF_X, REST_HALF_Z, REST_S_MIN, SCREEN_CENTRE,
  SEAT_BOARD, SEAT_KEPT_BASE, SLOT_X, SLOT_Z, SOY_R, STICK_HOP, STICK_TIP, STOOL_Z, TEA_R, TRAY_L,
  TRAY_PRIVATE, WASABI_BACK, WASABI_SINK, WASABI_SQUASH, domeHeight, gripSlices, materialId, pathAt, programLinked,
  type PathPoint,
} from './constants';
import {
  computeLandingFit, computeLayout, computeLayoutDistance, geometryFootprint, portraitLandingBlend,
} from './camera-layout';
import { GripSolver, type GripContext } from './grip-solver';
import { TablePropKit } from './table-props';
import { ScenePointer } from './pointer';
import {
  EYE_Y, NO_INPUT, PHOTO_FOV, PHOTO_GLIDE_S, PHOTO_START_PITCH, isMoving, makeWalker, stepWalker, turnWalker, type WalkInput, type Walker,
} from './photo-walk';
import type {
  Dish, HeroLook, LandingOverlay, Layout, SceneCard, ScenePlayedCard, ScenePlayer, Seat, SeatPlayer,
  Step, SushiSceneOptions, Tray,
} from './types';

export type { LandingOverlay, SceneCard, ScenePlayedCard, ScenePlayer, SushiSceneOptions } from './types';

const { damp } = THREE.MathUtils;

export class SushiScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(42, 1, 0.1, 80);
  private readonly clock = new THREE.Clock();
  private readonly disposers: (() => void)[] = [];
  private readonly reducedMotion: MediaQueryList;
  private readonly hidden = new THREE.MeshBasicMaterial({ visible: false });
  private readonly kit = new RestaurantKit();
  private readonly atmosphere: ReturnType<typeof createAtmosphere>;
  private readonly props = new TablePropKit(this.kit, this.hidden);
  private readonly gripSolver = new GripSolver();
  private readonly pointerInput: ScenePointer;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private readonly software: boolean;
  private post: PostChain | null;
  private readonly postBudget = new PostBudget();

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
  /** Cached floating emote textures per emote, created on first use and disposed on scene teardown. */
  private readonly emoteTextures = new Map<EmoteId, { tex: THREE.CanvasTexture; retryIfFailed: () => void }>();
  /** Opponent emotes received after match start before `syncSeats()` instantiates their `SeatAvatar`. */
  private readonly pendingSeatEmotes = new Map<string, { emote: EmoteId; at: number }>();
  /** Local player's own 3D emote floating in front of their face and turning smoothly with their gaze. */
  private readonly selfEmoteSprite = new THREE.Sprite(
    keepSharp(
      new THREE.SpriteMaterial({
        map: null,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      }),
    ),
  );
  private selfEmote: EmoteId | null = null;
  private selfEmoteStartedAt = 0;
  private selfEmoteYaw = 0;
  private selfEmotePitch = 0;
  private readonly selfEmoteQ = new THREE.Quaternion();
  private readonly selfEmoteYawQ = new THREE.Quaternion();
  private readonly selfEmotePitchQ = new THREE.Quaternion();
  private readonly selfEmoteFwd = new THREE.Vector3();
  private readonly selfEmoteRight = new THREE.Vector3();
  private readonly selfEmoteUp = new THREE.Vector3();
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
  private readonly updateRain: (time: number) => void;
  private readonly cullRoom: (camera: THREE.Camera) => void;
  private readonly staticRoom: THREE.Group;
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

  /** Photo mode: the camera is the walker's eye. Kept while the glide back to the landing view plays out. */
  private photoWalker: Walker | null = null;
  private photoWanted = false;
  /** 0 = the landing view, 1 = the walker's eye; moves towards `photoWanted` over PHOTO_GLIDE_S. */
  private photoBlend = 0;
  private photoInput: WalkInput = NO_INPUT;
  private readonly photoPos = new THREE.Vector3();
  private readonly photoQ = new THREE.Quaternion();
  private readonly photoEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly captures: ((blob: Blob | null) => void)[] = [];

  constructor(
    private readonly container: HTMLElement,
    private readonly onPick: (id: string) => void,
    private readonly options: SushiSceneOptions = {},
  ) {
    const quality = pickQuality();
    this.renderer = createRenderer(quality);
    const profile = rendererProfile(this.renderer.getContext());
    this.software = profile === 'software';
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

    this.scene.matrixAutoUpdate = false; // Its identity transform never changes.
    this.scene.background = new THREE.Color('#2a1c13');
    this.scene.fog = new THREE.Fog('#2a1c13', 19, 46);
    const halfFloat = !this.software && halfFloatTargets(this.renderer);
    if (halfFloat) {
      this.buildEnvironment();
      this.scene.environmentIntensity = 0.25;
    } else {
      this.scene.add(nightFill());
    }
    // The environment and shadow maps live only on the GPU: a restored context needs them drawn again, or the room loses
    // its shadows and the faces turned away from the lanterns go black.
    const lost = (): void => {
      this.running = false;
      cancelAnimationFrame(this.raf);
      this.drawn = false;
      this.options.onContextLost?.();
    };
    const restore = (): void => {
      this.releaseRoom();
      this.trayView?.dispose();
      this.trayView = undefined;
      this.shadowsStale = true;
      this.programCacheGen++;
      // Like a pause: the interval up to the next frame includes the rebuild, not a measure of the renderer.
      this.loopStarted = true;
      this.postBudget.reset();
      // The old map's GPU objects died with the old context: disposing it would delete handles the new one never made.
      this.envTarget = null;
      if (halfFloat) this.buildEnvironment();
      else this.requestFrame();
    };
    this.renderer.domElement.addEventListener('webglcontextlost', lost);
    this.disposers.push(() => this.renderer.domElement.removeEventListener('webglcontextlost', lost));
    this.renderer.domElement.addEventListener('webglcontextrestored', restore);
    this.disposers.push(() => this.renderer.domElement.removeEventListener('webglcontextrestored', restore));
    this.post = quality === 'high' && halfFloat ? new PostChain(this.renderer, this.scene, this.camera) : null;

    this.compactFood = profile === 'fxaa' && !!this.post;
    buildLighting(this.scene, this.software ? 'low' : quality);
    this.options.onProgress?.(20);
    const textures: Promise<void>[] = [];
    const room = buildRoom(this.scene, this.kit, (path, onLoad) => textures.push(this.loadTexture(path, onLoad)));
    this.updateRain = room.updateRain;
    this.cullRoom = room.cullRoom;
    this.staticRoom = room.staticRoom;
    this.lanterns.push(...room.lanterns);
    this.norenStrips.push(...room.norenStrips);
    this.beckoning.push(...room.beckoning);
    this.fx = new FoodFx(this.scene, this.camera);
    this.buildCounterAndBelt();
    this.buildOwnSeat();
    this.atmosphere = createAtmosphere(this.scene, this.kit, this.ownProps.tea);
    this.disposers.push(this.atmosphere.dispose);
    this.buildHero();
    this.rebuildTrays(6);
    this.buildDecor();

    this.pointerInput = this.createPointerInput();
    // Places the camera too (the table starts idle).
    this.resize();
    this.post?.resume(profile === 'fxaa' ? 3 : this.postBudget.restore(this.bufferSize()));
    this.selfEmoteSprite.center.set(0.5, 0.5);
    this.selfEmoteSprite.renderOrder = 10;
    this.selfEmoteSprite.visible = false;
    this.scene.add(this.selfEmoteSprite);
    copyPose(this.stickPose, this.restPose(this.stickGoal));
    // The first frame would link every program of the room in one long task (seconds on a cold shader cache), and the
    // page cannot paint its UI before that frame ends. Linking in parallel first keeps the main thread free meanwhile.
    this.options.onProgress?.(40);
    const postReady = this.post?.compile();
    // Build the seated models while the room links. Count completed jobs and linked materials
    // independently, so progress never runs backwards if one finishes well before the other.
    let linked = 0, prepared = 0;
    const progress = (): void => this.options.onProgress?.(40 + Math.round(30 * linked + 20 * prepared));
    const warm = this.prewarm(textures, (fraction) => { prepared = fraction; progress(); });
    this.compileThen(this.scene, () => {
      this.options.onProgress?.(95);
      this.compiling = false;
      this.start();
    }, () => warm() && (postReady?.() ?? true), (fraction) => { linked = fraction; progress(); });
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
  private compileThen(
    root: THREE.Object3D, then: () => void, alsoReady: () => boolean = () => true,
    progress?: (fraction: number) => void,
  ): void {
    // Programs depend on the target: the high tier draws the scene into the post chain's HDR target.
    this.renderer.setRenderTarget(this.post?.target ?? null);
    let pending: Set<THREE.Material>;
    try {
      pending = this.renderer.compile(root, this.camera, this.scene);
    } finally {
      this.renderer.setRenderTarget(null);
    }
    const total = pending.size;
    const poll = (): void => {
      if (this.disposed) return;
      const before = pending.size;
      for (const m of pending) if (programLinked(this.renderer.properties.get(m))) pending.delete(m);
      if (pending.size !== before) progress?.(1 - pending.size / total);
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
      if (this.disposed) return;
      // Keep the current slot marked busy while a job enqueues more work.
      this.idleJobs.shift()?.();
      this.cancelIdle = null;
      if (this.idleJobs.length > 0) schedule();
    };
    const schedule = (): void => {
      if (this.compiling) {
        // A busy browser must still advance the loading screen. Yield between models.
        const id = window.setTimeout(run, 0);
        this.cancelIdle = () => window.clearTimeout(id);
      } else if (typeof window.requestIdleCallback === 'function') {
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
  private prewarm(textures: Promise<void>[], progress: (fraction: number) => void): () => boolean {
    let seatsReady = false, fadeReady = false, texturesReady = false;
    const foods: [string, number | undefined, FoodOptions][] = [
      ...Object.values(AVATAR_LOOKS).map((a): [string, number | undefined, FoodOptions] => [a.type, a.variant, { detail: 'high', bare: true }]),
    ];
    // All deals use the same compact models on the UHD 620. Build them from the
    // public catalogue, never from a player's hand, before the loading bar clears.
    const dishes = this.compactFood ? Object.values(DISHES) : [DISHES.tea, DISHES.nigiri];
    for (const dish of dishes) {
      const variants = dish.variants.length ? dish.variants.map(v => v.variant) : [undefined];
      for (const v of variants) foods.push([dish.key, v, { detail: 'low' }]);
    }
    this.whenIdle([
      () => this.kit.ownPlatter({ width: 3.1, depth: 0.8 }),
      () => this.kit.seatPlatter(),
      ...foods.map(([type, variant, options], i) => () => {
        if (this.compactFood && !options.bare) {
          foodOutlines(type, variant, options, [...DOME_SLICES, ...gripSlices(traitsOf(type).grip.at)]);
        } else foodBounds(type, variant, options);
        progress((i + 1) / foods.length);
      }),
      () => {
        const staging = new THREE.Scene();
        const clones = foods.map(([type, variant, options]) => {
          const food = createFood(type, variant, options);
          if (!options.bare) this.lightDish?.(food);
          return food;
        });
        staging.add(this.props.makeSeatFurniture(), ...clones, ...this.buddyKeepers);
        // Clones share their templates' materials, which keep the programs; the keepers stay with the scene.
        this.compileThen(staging, () => {
          if (this.compactFood) {
            this.warmTextures(staging);
            this.whenIdle([() => this.uploadModels(staging)]);
          }
          this.whenIdle([() => {
            for (const clone of clones) releaseFood(clone);
            staging.clear();
            seatsReady = true;
          }]);
        });
      },
      () => this.compileHeroFade(() => { fadeReady = true; }),
    ]);
    // Scan after the downloads and decodes have settled, so even culled windows
    // have their final textures uploaded before the first camera turn.
    // Missing artwork keeps the room's built-in placeholder.
    void Promise.allSettled(textures).then(() => {
      if (this.disposed) return;
      this.warmTextures(this.staticRoom);
      this.whenIdle([() => { texturesReady = true; }]);
    });
    return () => seatsReady && fadeReady && texturesReady;
  }

  /** compile() links programs but never submits vertex or index buffers. A one-pixel
   * draw uploads the shared catalogue geometry without rendering any player data. */
  private uploadModels(staging: THREE.Scene): void {
    const eye = new THREE.OrthographicCamera(-8, 8, 8, -8, 0.1, 32);
    eye.position.z = 16;
    const target = new THREE.WebGLRenderTarget(1, 1);
    const previous = this.renderer.getRenderTarget();
    const material = new THREE.MeshBasicMaterial();
    staging.overrideMaterial = material;
    try {
      this.renderer.setRenderTarget(target);
      this.renderer.render(staging, eye);
    } finally {
      this.renderer.setRenderTarget(previous);
      staging.overrideMaterial = null;
      material.dispose();
      target.dispose();
    }
  }

  private isTextureUploaded(tex: THREE.Texture): boolean {
    return Boolean((this.renderer.properties.get(tex) as { __webglTexture?: unknown } | undefined)?.__webglTexture);
  }

  /**
   * Upload textures on currently-culled room meshes during idle slots after prewarm completes,
   * so turning the camera never stalls on synchronous GPU texture upload / mipmap generation.
   */
  private warmTextures(root: THREE.Object3D): void {
    const seen = new Set<THREE.Texture>();
    const scan = (mat: THREE.Material): void => {
      for (const val of Object.values(mat)) {
        if (val instanceof THREE.Texture && val.image && !this.isTextureUploaded(val)) seen.add(val);
      }
      if (mat instanceof THREE.ShaderMaterial) {
        for (const u of Object.values(mat.uniforms)) {
          if (u?.value instanceof THREE.Texture && u.value.image && !this.isTextureUploaded(u.value)) seen.add(u.value);
        }
      }
    };
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.Sprite)) return;
      if (Array.isArray(o.material)) o.material.forEach(scan);
      else if (o.material) scan(o.material);
    });
    const jobs: (() => void)[] = [];
    for (const tex of seen) {
      jobs.push(() => {
        if (!this.disposed && tex.image && !this.isTextureUploaded(tex)) this.renderer.initTexture(tex);
      });
    }
    this.whenIdle(jobs);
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
    if (wasIdle && players.length > 0 && this.compactFood && this.post && this.drawn && this.options.onPreparingDeal) {
      this.options.onPreparingDeal();
      this.drawn = false;
      this.dealPending = true;
    }
    if (this.idle() !== wasIdle) {
      this.fitLandingView();
      this.releaseRoom();
    }
    if (players.length === 0) {
      this.trayView?.dispose();
      this.trayView = undefined;
      this.tableCleared = true;
      this.selfEmote = null;
      this.selfEmoteSprite.visible = false;
      this.pendingSeatEmotes.clear();
    }
    this.pendingPlates = true;
    this.requestFrame();
  }

  /** Where another seat looks (its camera turn): its buddy turns to face the same way. */
  setSeatLook(id: string, look: SeatLook): void {
    const previous = this.seatLooks.get(id);
    if (previous && sameLook(previous, look)) return;
    this.seatLooks.set(id, { ...look });
    // A lobby view can arrive before its seats. Their first frame already applies the latest look.
    if (this.seats.has(id)) this.requestFrame();
  }

  /** Seats heard talking right now: a speaker pops up over their buddies. */
  setSpeaking(ids: readonly string[]): void {
    const next = new Set(ids);
    if (next.size === this.speaking.size && ids.every((id) => this.speaking.has(id))) return;
    this.speaking = next;
    for (const seat of this.seats.values()) seat.buddy.setSpeaking(next.has(seat.playerId));
    this.requestFrame();
  }

  private emoteTexture(emote: EmoteId): THREE.CanvasTexture {
    let entry = this.emoteTextures.get(emote);
    if (!entry) {
      entry = createEmoteTexture(emote, () => {
        if (!this.disposed) this.requestFrame();
      });
      this.emoteTextures.set(emote, entry);
    } else {
      entry.retryIfFailed();
    }
    return entry.tex;
  }

  /** Shows a 3D emote in front of a player's face (either another seat's buddy or the local player's first-person view). */
  showSeatEmote(playerId: string, emote: EmoteId): void {
    const isSelf = playerId === this.selfId && this.selfId !== '';
    const seat = isSelf ? null : this.seats.get(playerId) ?? null;
    if (isSelf) {
      if (this.idle()) return;
      const tex = this.emoteTexture(emote);
      this.selfEmote = emote;
      this.selfEmoteStartedAt = performance.now();
      this.selfEmoteYaw = this.look.yaw;
      this.selfEmotePitch = this.look.pitch;
      const mat = this.selfEmoteSprite.material;
      if (mat.map !== tex) {
        mat.map = tex;
        mat.needsUpdate = true;
      }
      this.selfEmoteSprite.visible = true;
    } else if (seat && !this.tableCleared) {
      this.pendingSeatEmotes.delete(playerId);
      seat.buddy.triggerEmote(emote, this.emoteTexture(emote));
    } else if (this.players.some((p) => p.id === playerId)) {
      this.emoteTexture(emote);
      this.pendingSeatEmotes.set(playerId, { emote, at: performance.now() });
    } else {
      return;
    }
    this.buddiesMoving = true;
    this.requestFrame();
  }

  /** Cancels any in-progress canvas swipe drag (e.g., when a press-and-hold radial emote wheel opens). */
  cancelCanvasDrag(suppressClick = true): void {
    this.pointerInput.cancelDrag(suppressClick);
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
    if (!enabled) this.pointerInput.hovered = null;
    this.pointerInput.updateCursor();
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
    // Bound CPU rasterization to the pixel count of a 540p frame, keeping the camera and UI at CSS size.
    const limit = this.software ? Math.min(1, Math.sqrt(960 * 540 / (w * h))) : coarse || w < 820 ? 1.5 : 1.75;
    const ratio = Math.min(window.devicePixelRatio || 1, limit);
    if (ratio !== this.renderer.getPixelRatio() || `${w}x${h}` !== this.sizedAs) {
      this.releaseRoom();
      this.trayView?.dispose();
      this.trayView = undefined;
      this.renderer.setDrawingBufferSize(w, h, ratio);
      this.post?.setSize(w, h, ratio);
      this.postBudget.reset();
      // Resizing the buffers cleared the canvas: even at the same view (only the pixel ratio changed) it needs a frame, and
      // on the next refresh rather than the next 60 Hz slot, or a window being dragged would show blank in between.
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
    this.layoutDistDirty = true;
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
    for (const done of this.captures.splice(0)) done(null);
    cancelAnimationFrame(this.raf);
    this.cancelIdle?.();
    for (const off of this.disposers.splice(0)) off();
    this.landingOverlay = null;
    this.pointerInput.dispose();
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
    this.props.collectDisposables(collect, mats);
    for (const keeper of this.buddyKeepers) keeper.traverse(collect);
    for (const { solid, copy } of this.heroFades) mats.add(solid).add(copy); // the hero wears one of the two
    for (const g of geometries) g.dispose();
    for (const m of mats) {
      for (const value of Object.values(m)) if (value instanceof THREE.Texture) value.dispose();
      m.dispose();
    }
    this.hidden.dispose();
    this.speakerBadge.dispose();
    this.selfEmoteSprite.material.dispose();
    for (const { tex } of this.emoteTextures.values()) tex.dispose();
    this.emoteTextures.clear();
    this.fx.dispose();
    this.sticks.dispose();
    this.kit.dispose();
    this.envTarget?.dispose();
    this.trayView?.dispose();
    this.releaseRoom();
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
    if (this.running || this.disposed || this.compiling || document.hidden || this.renderer.getContext().isContextLost()) return;
    this.running = true;
    this.clock.getDelta();
    this.loopStarted = true;
    const tick = (now: number): void => {
      if (!this.running) return;
      this.timeRefresh(now);
      // Refreshes between 60 Hz slots do nothing else (but redraw a canvas a resize cleared); a request waits at most for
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
      if (this.disposed) return;
      if (!this.compiling && this.needsContinuous()) this.raf = requestAnimationFrame(tick);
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

  private bufferSize(): string {
    const { width, height } = this.renderer.domElement;
    return `${width}x${height}`;
  }

  /** Refreshes in a row slower than AMBIENT_BUDGET (see timeRefresh). */
  private slowRefreshes = 0;
  private readonly compactFood: boolean;
  private lightDish?: (root: THREE.Object3D) => void;
  private restaurant?: RestaurantView | null;
  private readonly fixedRoom: THREE.Object3D[] = [];
  private usingRoom = false;
  private dealPending = false;
  private shadowMotion = false;
  private trayView?: TrayView | null;
  private tilting = false;
  private lastShadow = 0;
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
    this.slowRefreshes = gap > AMBIENT_BUDGET ? this.slowRefreshes + 1 : 0;
    if (this.post && this.postBudget.overBudget(gap)) {
      if (this.post.degrade()) this.postBudget.remember(this.bufferSize(), this.post.fallback);
      else this.postBudget.stop();
    }
  }

  /**
   * Render while anything moves: queued beats, converging dishes, domes, sticks, effects, camera. Once everything has
   * come to rest the loop stops, except for ambient motion (see ambientRuns).
   */
  private needsContinuous(): boolean {
    if (this.shadowMotion || this.steps.length > 0 || this.pendingHand || this.pendingPlates || this.wake || this.moving || this.cameraMoving || this.buddiesMoving || this.fx.active) return true;
    return this.ambientRuns();
  }

  /** The landing belt keeps moving in a visible tab. Hidden tabs stop the entire loop.
   * Once seated, save GPU time for input on a slow, unfocused or unattended table. */
  private ambientRuns(): boolean {
    if (this.reducedMotion.matches) return false;
    return this.idle() || (document.hasFocus() && performance.now() - this.activeAt <= AMBIENT_REST &&
      this.slowRefreshes < AMBIENT_PATIENCE);
  }

  /** Private dishes and everything animated are excluded from the restaurant image. */
  private prepareTrayView(own: Tray): void {
    if (this.trayView === undefined) {
      const { width, height } = this.renderer.domElement;
      this.trayView = TrayView.create(this.scene, this.camera, width, height);
    }
    if (!this.trayView) return;
    const live = [
      own.root, this.selfEmoteSprite, ...this.atmosphere.objects, ...this.fx.steamMeshes,
      ...this.lanterns, ...this.norenStrips, ...this.beckoning,
      ...this.staticRoom.children.filter(o => o instanceof THREE.Mesh &&
        (o.material instanceof THREE.ShaderMaterial || o.material.transparent)),
      ...this.scene.children.filter(o => o instanceof THREE.Light),
    ];
    for (const seat of this.seats.values()) live.push(seat.buddy.root);
    if (this.trayView.prepare(this.renderer, this.seatCamera, live, this.cullRoom, this.camera)) this.wake = true;
  }

  private releaseRoom(): void {
    if (this.restaurant) {
      this.restaurant.dispose();
      this.shadowsStale = true;
    }
    this.restaurant = undefined;
  }

  private prepareRoom(): RestaurantView | null {
    const seated = !this.idle();
    const { mat, fittings, tea, rest, soy } = this.ownProps;
    const fixed = [...this.fixedRoom, mat, fittings, tea];
    const shadows: THREE.Object3D[] = [];
    if (seated) {
      // The fifth dish can push the rest and soy dish sideways without
      // changing the number of rows. Keep them live with the sticks.
      shadows.push(this.ownPlateMesh);
    } else {
      fixed.push(this.sticks.root, rest, soy);
      for (const child of this.heroDisplay!.children) {
        if (!this.heroItems.some(food => food === child)) fixed.push(child);
      }
      shadows.push(...this.heroItems);
    }
    const centre = this.layout.target.clone();
    const dist = this.layoutDistance();
    centre.y += Math.sin(this.layout.pitch) * dist;
    centre.z += Math.cos(this.layout.pitch) * dist;
    // Use the final lens even during a glide out of a match or photo mode.
    // Preserve the landing offset so texels line up with the resting camera.
    const eye = this.camera.clone();
    eye.fov = this.layout.fov;
    if (seated) eye.clearViewOffset();
    else eye.updateProjectionMatrix();
    const view = this.restaurant ?? RestaurantView.create(this.renderer, this.scene, eye, fixed, seated);
    if (!view) return null;
    let ready = false;
    try {
      ready = view.prepare(this.renderer, centre, this.layout.target, shadows, this.cullRoom);
      return ready ? view : null;
    } finally {
      if (!ready) view.dispose();
      this.cullRoom(this.camera);
    }
  }

  private frame(): void {
    // Let Chrome paint the progress bar before allocating the seated buffers.
    if (this.dealPending) {
      this.dealPending = false;
      this.options.onProgress?.(65);
      this.wake = true;
      return;
    }
    const raw = this.clock.getDelta();
    // Real time since the last drawn frame (refreshes the frame gate skips run no frame), so motion keeps its pace under
    // the cap and on a slow renderer; a long stall (tab switch) is clamped instead of skipped.
    const dt = Math.min(raw, MAX_DT);
    const motion = this.reducedMotion.matches ? 0 : 1;
    this.wake = false;
    this.moving = false;
    const wasTilting = this.tilting;
    this.tilting = false;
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
    this.atmosphere.update(this.time, motion);
    this.buddiesMoving = false;
    for (const seat of this.seats.values()) {
      this.applyBuddyLook(seat);
      if (seat.buddy.update(dt, this.time, motion)) this.buddiesMoving = true;
    }
    if (this.updateSelfEmote(dt, motion)) this.buddiesMoving = true;
    this.pointerInput.updateHover();
    // Shadows only change when something that casts one moved (ambient sway and camera parallax do not).
    // Retain the smaller tray cache if the overscan allocation was declined.
    const stable = own && (!this.compactFood || this.restaurant === null) && this.post?.fallback === 3 && !this.moving && !this.cameraMoving &&
      !this.shadowsStale && !this.steps.length && !this.fx.rippling && !this.photoWalker && this.heroAmount === 0 &&
      !this.covered && own.domeOpen === 1 && !this.heldId && !this.selected;
    if (!stable) this.trayView?.invalidate();
    const cacheRoom = this.compactFood && this.post?.fallback === 3 && !this.photoWalker &&
      (!this.idle() || (this.heroAmount === 1 && this.landingFits && this.landingView.equals(this.landingTarget)));
    if (!cacheRoom) this.releaseRoom();
    this.cullRoom(this.camera);
    try {
      if (cacheRoom && (this.restaurant === undefined || this.restaurant?.dirty)) {
        this.restaurant = this.prepareRoom();
        this.shadowsStale = true;
      }
      const room = this.restaurant?.covers(this.camera) ? this.restaurant : undefined;
      if (this.usingRoom !== !!room) this.shadowsStale = true;
      this.usingRoom = !!room;
      const view = room ?? (this.trayView?.covers(this.camera) ? this.trayView : undefined);
      // Update small plate tilts at 15 Hz on slow GPUs while tracking food at display rate.
      const now = performance.now();
      // The final pose refreshes all three maps, even if no more frames are requested.
      const settled = this.shadowMotion && !this.moving;
      if (room) room.stagger = this.moving && !this.shadowsStale;
      this.shadowMotion = !!room && this.moving;
      this.renderer.shadowMap.needsUpdate = this.moving || settled || this.shadowsStale ||
        (this.tilting && (!view || now - this.lastShadow >= 1000 / 15)) || (wasTilting && !this.tilting);
      if (this.renderer.shadowMap.needsUpdate) this.lastShadow = now;
      this.moving ||= this.tilting;
      this.shadowsStale = false;
      if (this.post) this.post.render(dt, view);
      else this.renderer.render(this.scene, this.camera);
      if (!this.drawn && !this.renderer.getContext().isContextLost() && blankFrame(this.renderer.domElement)) {
        // A linked post program can still produce a solid canvas. Retry the room directly once.
        if (!this.post) throw new Error('Blank WebGL frame');
        this.releaseRoom();
        this.post.dispose();
        this.post = null;
        this.programCacheGen++;
        this.shadowsStale = true;
        // The canvas uses different shader programs. Link them off the drawing path too.
        this.compiling = true;
        this.compileThen(this.scene, () => {
          this.compiling = false;
          this.requestFrame();
        }, undefined, (fraction) => this.options.onProgress?.(95 + Math.round(4 * fraction)));
        return;
      }
    } catch (error) {
      if (this.renderer.getContext().isContextLost()) return;
      if (!this.options.onRenderError) throw error;
      this.options.onRenderError(error);
      return;
    }
    if (stable && !this.trayView?.ready) this.prepareTrayView(own);
    if (!this.drawn && !this.renderer.getContext().isContextLost()) {
      this.drawn = true;
      this.options.onFirstFrame?.();
    }
    // Encoded in the task that drew it: the canvas is only readable until the browser presents it.
    if (this.captures.length > 0) {
      const waiting = this.captures.splice(0);
      // No photo rather than a blank one (a lost context drew nothing) or the wrong view (photo mode ended since the press).
      if (!this.photoWanted || this.renderer.getContext().isContextLost()) {
        for (const done of waiting) done(null);
        return;
      }
      this.renderer.domElement.toBlob((blob) => {
        for (const done of waiting) done(blob);
      }, 'image/png');
    }
  }

  /**
   * Opaque draw order: three's own (render order, then material, then front to back), except that materials sharing a
   * shader program are drawn one after another. three orders materials by id, i.e. by when they were made, so the
   * food, the room and the seats interleave programs, and every switch sends the lights and the camera to the new
   * program again: grouped, a seated frame switches programs about 50 times instead of 130. Opaque surfaces are depth-tested and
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

  private programCacheGen = 1;

  /** Id of the program three last drew `material` with (untyped in @types/three); 0 before its first draw. */
  private programOf(material: THREE.Material): number {
    const ud = material.userData;
    if (ud._progGen === this.programCacheGen && typeof ud._progId === 'number' && ud._progId !== 0) {
      return ud._progId;
    }
    const id = (this.renderer.properties.get(material) as { currentProgram?: { id: number } } | undefined)?.currentProgram?.id ?? 0;
    if (id !== 0) {
      ud._progId = id;
      ud._progGen = this.programCacheGen;
    }
    return id;
  }

  /** A frame has been drawn (see updateAmbient: before it, the hero has nothing to fade from). */
  private drawn = false;

  private shadowsStale = true;

  private pendingDuration(): number {
    let sum = 0;
    const steps = this.steps;
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i]!;
      sum += s.expand ? s.estimate ?? 0 : s.duration;
    }
    return sum - (this.stepStarted ? this.stepT : 0);
  }

  /**
   * Advance the beat queue by `dt` seconds. Reduced motion runs beats about ten times faster. A backlog (views arriving
   * faster than beats play) first speeds the queue up (up to 3x); beyond twice MAX_LAG the oldest beats are completed at
   * once, so the table never trails the game by much more than MAX_LAG. `expand` beats are replaced by the beats they
   * plan, from the state at that moment.
   */
  private runSteps(dt: number): void {
    if (this.steps.length === 0) return;
    let backlog = this.pendingDuration();
    let guard = 0;
    if (backlog > MAX_LAG * 2) {
      sfx.quietly(() => {
        while (backlog > MAX_LAG && this.steps.length > 1 && guard++ < 200) {
          this.advance(Infinity);
          backlog = this.pendingDuration();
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

  private readonly textureLoader = new THREE.TextureLoader();

  private async loadTexture(path: string, onLoad: (t: THREE.Texture) => void): Promise<void> {
    const url = new URL(path, document.baseURI).href;
    const texture = await this.textureLoader.loadAsync(url);
    const image: unknown = texture.image;
    if (image instanceof HTMLImageElement && typeof image.decode === 'function') await image.decode().catch(() => undefined);
    if (this.disposed) {
      texture.dispose();
      return;
    }
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    onLoad(texture);
  }

  /* ---------------------------------------------------------------------------------------------
   * Counter, belt, island
   * ------------------------------------------------------------------------------------------- */

  private buildCounterAndBelt(): void {
    buildCounter(this.scene, this.kit);
    // Capture the opaque restaurant and island only. The rain, glass, lanterns,
    // noren, steam, belt and all player objects are drawn at display rate.
    this.fixedRoom.push(...this.scene.children.filter(o => o instanceof THREE.Mesh),
      ...this.staticRoom.children.filter(o => o instanceof THREE.Mesh &&
        !(o.material instanceof THREE.ShaderMaterial) && !o.material.transparent));
    this.slats = new THREE.InstancedMesh(this.kit.slat(), this.kit.mat('slat'), this.slatCount);
    this.slats.receiveShadow = true;
    this.slats.renderOrder = 4; // Let the dishes and opaque trays reject covered wood before shading it.
    this.slats.frustumCulled = false;
    this.scene.add(this.slats);
  }

  /* ---------------------------------------------------------------------------------------------
   * Own seat: plate, chopsticks, tea, soy dish
   * ------------------------------------------------------------------------------------------- */

  private buildOwnSeat(): void {
    const mat = this.props.placemat(6.4, OWN_MAT_DEPTH);
    // At 8 seats the neighbours' mats run under its ends; a depth offset keeps it over their coplanar tops.
    mat.material = mat.material.clone();
    mat.material.polygonOffset = true;
    mat.material.polygonOffsetFactor = mat.material.polygonOffsetUnits = -1;
    mat.position.y = MAT_Y;
    this.ownMatUv = Float32Array.from(mat.geometry.getAttribute('uv').array);
    this.scene.add(mat);
    // The platter's well is sized to the active dish grid at the first seated layout.
    this.ownPlate = new THREE.Group();
    this.ownPlateMesh = new THREE.Mesh(this.kit.own(new THREE.BufferGeometry()), this.kit.mat('stoneware'));
    this.ownPlateMesh.castShadow = this.ownPlateMesh.receiveShadow = true;
    this.ownPlateMesh.renderOrder = 3; // Shade only the porcelain left exposed between dishes.
    this.ownPlate.add(this.ownPlateMesh);
    this.ownPlate.position.y = COUNTER_Y;
    this.ownPlate.visible = false;
    this.scene.add(this.ownPlate);
    if (this.post) {
      const fill = lightRestaurant(this.scene, this.compactFood);
      this.disposers.push(fill.dispose);
      if (this.compactFood) this.lightDish = fill.lightDish;
    }

    // placeOwnPlate scales the ceramic saddle to meet the chopsticks.
    const rest = new THREE.Mesh(this.kit.chopstickRest(), this.kit.mat('stoneware'));
    rest.castShadow = true;
    this.scene.add(rest);
    this.sticks = new ChopstickRig();
    this.scene.add(this.sticks.root);

    // Teacup and soy dish for atmosphere
    const tea = createFood('tea');
    tea.scale.setScalar(0.62);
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
    soy.castShadow = soy.receiveShadow = true;
    const pool = new THREE.LatheGeometry([new THREE.Vector2(0.232, 0.043), new THREE.Vector2(0.206, 0.039), new THREE.Vector2(0, 0.038)], 32);
    soy.add(new THREE.Mesh(pool, new THREE.MeshPhysicalMaterial({ color: '#381b0d', roughness: 0.14, clearcoat: 0.8 })));
    this.scene.add(soy);

    // Kept desserts: a lacquer tray on the left end of the platter (see placeOwnPlate).
    this.ownBoard = this.props.dessertBoard(DESSERT_BOARD, true);
    this.ownBoard.name = 'own-desserts';
    this.ownBoard.visible = false;
    this.ownPlate.add(this.ownBoard);

    // Counter fittings left of the plate, on the placemat: hot-water tap at the belt edge, caddy, rolled oshibori.
    const fittings = new THREE.Group();
    const b = new Batch();
    const at = (x: number, z: number, yaw = 0): THREE.Matrix4 => new THREE.Matrix4().makeRotationY(yaw).setPosition(x, 0.025, z);
    addHotWaterTap(b, this.kit, at(-2.45, 0.2));
    addCaddy(b, this.kit, at(-2.95, 0.26, 0.15));
    addOshibori(b, this.kit, at(-2.6, 1.02, 0.35));
    b.flush(fittings);
    fittings.position.y = COUNTER_Y;
    this.scene.add(fittings);
    this.ownProps = { mat, fittings, rest, tea, soy };
    this.ownSetting.push([this.ownPlate, true], [mat, true], [fittings, true], [rest, false], [this.sticks.root, false], [tea, false], [soy, false]);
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

  private ownMatUv!: Float32Array;
  /** What the own seat places around the platter (see placeOwnPlate). */
  private ownProps!: { mat: THREE.Mesh; fittings: THREE.Object3D; rest: THREE.Mesh; tea: THREE.Object3D; soy: THREE.Object3D };
  private readonly footprints = new Map<string, { minX: number; maxX: number; minZ: number; maxZ: number }>();

  /** Exact plan extents of the current own platter (its rim included) rotated by `yaw`, centre-relative. */
  /** Exact plan extents of the current own platter (its rim included) rotated by `yaw`, centre-relative. */
  private platterFootprint(yaw: number): { minX: number; maxX: number; minZ: number; maxZ: number } {
    const g = this.ownPlateMesh.geometry;
    const key = `${g.uuid}:${yaw}`;
    let f = this.footprints.get(key);
    if (!f) {
      f = geometryFootprint(g, yaw);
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
    // Reuse the GPU allocation when an extra row moves the setting.
    if (this.restaurant && seated && (this.ownPlate.userData.width !== width || this.ownPlate.userData.depth !== depth)) {
      this.restaurant.dirty = true;
    }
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

    const { mat, fittings, rest, tea, soy } = this.ownProps;
    const scaleZ = (matFront - matBack) / OWN_MAT_DEPTH;
    const matZ = (matBack + matFront) / 2;
    if (this.restaurant && seated && (mat.position.z !== matZ || mat.scale.z !== scaleZ)) this.restaurant.dirty = true;
    mat.position.set(0, MAT_Y, matZ);
    mat.scale.z = scaleZ;
    // Keep the woven slats at their printed density on a longer mat.
    const uv = mat.geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setY(i, this.ownMatUv[i * 2 + 1] * scaleZ);
    uv.needsUpdate = true;
    fittings.position.z = matBack - 0.045;
    const restBase = onMat(restZ, REST_HALF_Z) ? MAT_TOP : COUNTER_Y;
    rest.position.set(restX, restBase, restZ);
    rest.rotation.y = Math.atan2(-dir.z, dir.x); // local x follows the chopsticks
    rest.scale.set(1, (stickBottom - restBase - REST_GAP) / this.kit.restSupport(), 1);
    const teaZ = L.restAt.z - 0.5;
    const teaX = Math.max(L.restAt.x + 0.9, plateRight + TEA_R + 0.06);
    tea.position.set(teaX, onMat(teaZ, TEA_R) ? MAT_TOP : COUNTER_Y, teaZ);
    // Keep clear of a rest that slid towards the soy dish.
    const soyX = soyZ - SOY_R < restZ + REST_HALF_Z ? Math.max(restAt.x + 0.25, restX + REST_HALF_X + SOY_R) : restAt.x + 0.25;
    soy.position.set(soyX, onMat(soyZ, SOY_R) ? MAT_TOP : COUNTER_Y, soyZ);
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
    this.layoutDistDirty = true;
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
      const detail = this.compactFood ? 'low' : 'high';
      const food = createFood(type, variant, { detail });
      food.scale.setScalar(scale);
      food.rotation.y = yaw;
      display.add(food);
      const foot = foodBounds(type, variant, { detail }).min.y;
      food.position.set(x, wellY - foot * scale, z);
      food.userData.baseScale = scale;
      food.userData.phase = x * 3;
      food.userData.foot = foot;
      this.lightDish?.(food);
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
        // Three's clone omits shader hooks. The hero must keep its lighting while fading.
        copy.onBeforeCompile = solid.onBeforeCompile;
        copy.customProgramCacheKey = solid.customProgramCacheKey;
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

  private rebuildTrays(count: number): void {
    for (const t of this.trays.splice(0)) {
      t.content.children.slice().forEach((c) => releaseFood(c));
      t.root.removeFromParent();
    }
    for (const d of this.trayDishes.values()) this.dropDish(d);
    this.trayDishes.clear();
    for (let i = 0; i < count; i++) {
      const t = this.props.makeTray(this.scene);
      t.seat = i;
      this.lightDish?.(t.root);
      this.trays.push(t);
    }
    this.trayShift = 0;
    this.placeTrays();
  }

  private seatS(seat: number): number {
    const n = Math.max(1, this.trays.length);
    return -seat * (PERIMETER / n);
  }

  private readonly pathScratch: PathPoint = { x: 0, z: 0, nx: 0, nz: 1, yaw: 0 };

  private placeTrays(): void {
    const p = this.pathScratch;
    const shift = this.trayShift + (this.idle() ? this.beltOffset : 0);
    for (const t of this.trays) {
      pathAt(this.seatS(t.seat) + shift, 0, p);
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
      const plate = this.props.smallPlate(['#f2c14e', PALETTE.coral, '#89b3a4', PALETTE.emerald, '#e87f8f', '#6f8f5d'][i] ?? PALETTE.coral);
      plate.scale.setScalar(1.6);
      g.add(plate);
      const detail = this.compactFood ? 'low' : 'high';
      const food = createFood(type, variant, { detail });
      food.scale.setScalar(0.62);
      food.position.y = 0.06;
      g.add(food);
      this.scene.add(g);
      this.lightDish?.(g);
      this.decor.push({ obj: g, s: (i + 0.5) * (PERIMETER / 6) });
    });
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
    const detail = this.compactFood ? 'low' : o.detail;
    const food = createFood(o.type, o.variant, { detail });
    const bounds = foodBounds(o.type, o.variant, { detail });
    let plate: THREE.Object3D | null = null;
    let model = 1;
    let restY = -bounds.min.y;
    if (o.plate) {
      plate = this.props.smallPlate(this.dishColor(o.type));
      plate.scale.setScalar(KAITEN_SCALE);
      holder.add(plate);
      model = KAITEN_FOOD;
      restY = KAITEN_WELL - model * bounds.min.y;
    }
    food.scale.setScalar(model);
    food.position.y = restY;
    holder.add(food);
    this.lightDish?.(holder);
    if (o.special) holder.add(this.props.specialFlag());
    holder.scale.setScalar(0.001);
    root.add(holder);
    let proxy: THREE.Mesh | null = null;
    if (o.pickable) {
      proxy = new THREE.Mesh(this.props.dishProxyGeo(), this.hidden);
      proxy.userData.dishId = o.id;
      proxy.scale.setScalar(o.base);
      root.add(proxy);
    }
    return {
      id: o.id, key: `${o.type}:${o.variant ?? ''}${o.special ? ':so' : ''}`, traits: traitsOf(o.type), bounds, visual: { type: o.type, variant: o.variant, detail }, profile: null, gripPlan: null, root, holder, food, plate, proxy,
      base: o.base, model, restY, slot: new THREE.Vector3(), scale: 0, scaleTarget: 1, tilt: 0, lift: 0, squash: 1, squashTarget: 1,
      impact: Infinity, flight: null, awaiting: false, leaving: false, restsOn: null, leaveDelay: 0,
    };
  }

  private dropDish(d: Dish): void {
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
    this.selected = this.lastPick = null;
    this.pointerInput.hovered = null;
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

  private makeSeat(p: ScenePlayer): Seat {
    const root = this.props.makeSeatFurniture();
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
    const pending = this.pendingSeatEmotes.get(p.id);
    if (pending) {
      this.pendingSeatEmotes.delete(p.id);
      if (performance.now() - pending.at < EMOTE_DURATION_MS) {
        buddy.triggerEmote(pending.emote, this.emoteTexture(pending.emote), pending.at);
        this.buddiesMoving = true;
      }
    }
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
    const room = (x: number, z: number): number => domeHeight(d.slot.x + unit * x, d.slot.z + unit * z) - DOME_ROOM - well;
    const top = unit * (b.max.y - b.min.y);
    let fit = 1;
    if ([b.min.x, b.max.x].some((x) => [b.min.z, b.max.z].some((z) => top > room(x, z)))) {
      for (const o of foodOutlines(d.visual.type, d.visual.variant, { detail: d.visual.detail }, DOME_SLICES)) {
        const h = unit * (o.y - b.min.y);
        for (let k = 0; k < OUTLINE_STEPS; k++) {
          const x = o.points[k * 2], z = o.points[k * 2 + 1];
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
          this.selected = null;
          this.pointerInput.hovered = null;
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

  private updateBelt(dt: number, ambient: number): void {
    const idle = this.idle();
    const p = this.pathScratch;
    if (idle) this.beltOffset -= dt * 0.32 * ambient;
    if (this.beltOffset !== this.slatOffset) {
      this.slatOffset = this.beltOffset;
      const step = PERIMETER / this.slatCount;
      const arr = this.slats.instanceMatrix.array;
      for (let i = 0; i < this.slatCount; i++) {
        pathAt(i * step + this.beltOffset, 0, p);
        const c = Math.cos(p.yaw);
        const s = Math.sin(p.yaw);
        const o = i * 16;
        arr[o] = c;
        arr[o + 1] = 0;
        arr[o + 2] = -s;
        arr[o + 3] = 0;
        arr[o + 4] = 0;
        arr[o + 5] = 1;
        arr[o + 6] = 0;
        arr[o + 7] = 0;
        arr[o + 8] = s;
        arr[o + 9] = 0;
        arr[o + 10] = c;
        arr[o + 11] = 0;
        arr[o + 12] = p.x;
        arr[o + 13] = BELT_Y;
        arr[o + 14] = p.z;
        arr[o + 15] = 1;
      }
      this.slats.instanceMatrix.needsUpdate = true;
      this.placeTrays();
      this.moving = true;
    }
    for (const d of this.decor) {
      d.obj.visible = idle;
      if (!idle) continue;
      pathAt(d.s + this.beltOffset, 0, p);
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
      const hover = t === own && this.pointerInput.domeHover && t.domeTarget === 0 ? 1 : 0;
      const h0 = t.hover;
      t.hover = damp(t.hover, hover, 10, dt);
      if (Math.abs(t.hover - h0) > 1e-4) this.moving = true;
      const k = t.domeOpen;
      // Lift straight up off the rim first, then swing back and away over the belt.
      const up = Math.min(1, k / 0.35);
      t.dome.position.set(0, DOME_Y + ease.out(up) * 0.32 + ease.in(k) * 5.2 + t.hover * 0.06, -ease.inOut(k) * 1.3);
      t.dome.rotation.set(-ease.inOut(k) * 0.55, 0, 0);
      t.dome.visible = k < 0.995;
      t.content.visible = k > 0.001 || t.hover > 0.001 || (t === own && (this.transferring.size > 0 || this.heldId !== null));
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
    const { liquid, radius } = this.liquidOf(d);
    this.fx.steam(d.food, liquid, radius, alive);
  }

  /** Liquid surface height (model space) and half the narrower side of a dish's bounds. */
  private liquidOf(d: Dish): { liquid: number; radius: number } {
    const b = d.bounds;
    return { liquid: b.min.y + (b.max.y - b.min.y) * (d.traits.liquid ?? 0.9), radius: Math.min(b.max.x - b.min.x, b.max.z - b.min.z) / 2 };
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
    sfx.play(d.traits.landing, { pitch: (Math.random() - 0.5) * 2 });
    if (d.traits.landing !== 'steam' || this.reducedMotion.matches) return;
    const { liquid, radius } = this.liquidOf(d);
    const alive = (): boolean => this.fxVisible(d);
    this.fx.ripple(d.food, liquid + 0.004, radius * 0.78, alive);
    this.fx.steam(d.food, liquid, radius, alive);
  }

  /** Model transform inside its holder: resting by its lowest point, lifted, squashed about its base. */
  private poseFood(d: Dish): void {
    const t = d.impact;
    let a = 0;
    let hop = 0;
    if (Number.isFinite(t) && t <= 1.4) {
      switch (d.traits.landing) {
        case 'jiggle':
          a = 0.13 * Math.exp(-4.2 * t) * Math.sin(17 * t);
          break;
        case 'steam':
        case 'settle':
          a = 0.05 * Math.exp(-9 * t) * Math.sin(19 * t);
          break;
        case 'clack':
          a = 0.025 * Math.exp(-10 * t) * Math.sin(24 * t);
          hop = 0.06 * Math.exp(-9 * t) * Math.abs(Math.sin(15 * t));
          break;
        default: {
          const _exhaustive: never = d.traits.landing;
          return _exhaustive;
        }
      }
    }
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
      const tiltTo = hoverable && d.id === this.pointerInput.hovered && !picked ? 1 : 0;
      d.tilt = damp(d.tilt, tiltTo, 12, dt);
      this.settleDish(d, dt);
      // Present the hovered dish: its kaiten plate tips up towards the guest, pivoting on its far rim.
      // The plate stands on its foot ring: pivot on the ring's far edge so it keeps touching the tray.
      const angle = d.tilt * 0.2;
      const grow = 1 + 0.04 * d.tilt;
      d.holder.rotation.x = -angle;
      d.holder.position.y = Math.sin(angle) * KAITEN_FOOT_R * d.base * grow;
      d.holder.scale.multiplyScalar(grow);
      if (d.tilt > 1e-3 && d.tilt < 0.999) this.tilting = true;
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

  private readonly gripCtx: GripContext = {
    seatCamera: this.seatCamera,
    camPos: this.camPos,
    ownTray: () => this.ownTray(),
    obstacles: () => this.obstacles(),
    restAt: this.restAt,
    restDir: this.restDir,
  };

  private gripPose(d: Dish, open: boolean, raise: number, out: StickPose): StickPose {
    return this.gripSolver.gripPose(this.gripCtx, d, open, raise, out);
  }

  /** Dishes the sticks must not pass through: everything in the open tray, on the own plate and on its dessert tray. */
  private *obstacles(): Iterable<Dish> {
    yield* this.trayDishes.values();
    yield* this.ownItems.values();
    yield* this.ownKept.values();
  }

  /** The pair lying across the ceramic rest. */
  private restPose(out: StickPose): StickPose {
    return this.gripSolver.restPose(this.gripCtx, out);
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
    for (let i = 0; same && i < n; i++) same = Math.abs(this.heldNext[i] - this.heldKey[i]) <= GRIP_STILL;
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
      this.releaseRoom();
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
    this.updateRain(this.time);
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
  private compileHeroFade(ready: () => void): void {
    if (this.renderer.getContext().isContextLost()) return ready();
    this.dressHero(true);
    try {
      this.compileThen(this.heroGroup, ready);
    } catch (error) {
      // Lost mid-compile, the copies compile when first drawn and the idle queue goes on; anything else is a real fault.
      if (!this.renderer.getContext().isContextLost()) throw error;
      ready();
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
    return portraitLandingBlend(
      this.camera.aspect,
      this.container.clientWidth || window.innerWidth,
      this.container.clientHeight || window.innerHeight,
    );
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
    this.landingFits = computeLandingFit({
      overlay: this.landingOverlay,
      containerRect: this.container.getBoundingClientRect(),
      layout: this.layout,
      dist: this.layoutDistance(),
      aspect: this.camera.aspect,
      near: this.camera.near,
      far: this.camera.far,
      heroBounds: this.heroBounds,
      heroScale: this.heroDisplay.scale.x,
      heroPosition: this.heroGroup.position,
    }, this.landingTarget);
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
    return computeLayout(
      this.idle(),
      this.camera.aspect,
      this.container.clientWidth || window.innerWidth,
      this.container.clientHeight || window.innerHeight,
    );
  }

  private cachedLayoutDist = 0;
  private layoutDistDirty = true;

  private layoutDistance(): number {
    if (this.layoutDistDirty) {
      this.cachedLayoutDist = computeLayoutDistance(
        this.layout,
        this.idle(),
        this.camera.aspect,
        () => this.renderer.domElement.clientHeight || window.innerHeight,
        this.plateFront,
        this.plateRight,
      );
      this.layoutDistDirty = false;
    }
    return this.cachedLayoutDist;
  }

  private applyCamera(blend: number): void {
    const L = this.layout;
    const dist = this.layoutDistance();
    const fovGoal = this.photoBlend > 0 ? THREE.MathUtils.lerp(L.fov, PHOTO_FOV, this.photoBlend) : L.fov;
    const lens = this.camera.fov !== fovGoal;
    if (lens) {
      const fov = THREE.MathUtils.lerp(this.camera.fov, fovGoal, blend);
      this.camera.fov = Math.abs(fov - fovGoal) < 1e-3 ? fovGoal : fov;
      this.cameraMoving = true;
    }
    // A framing step rebuilds the projection (with the new lens too); a lens step alone rebuilds it here.
    if (!this.applyLandingView(blend) && lens) this.camera.updateProjectionMatrix();
    const pos = this.camTargetPos.set(
      L.target.x + this.parallax.x * 0.25,
      L.target.y + Math.sin(L.pitch) * dist + this.parallax.y * 0.12,
      L.target.z + Math.cos(L.pitch) * dist,
    );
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
    if (this.photoWalker && this.photoBlend > 0) this.applyPhotoPose(this.photoWalker);
  }

  /** The camera, `photoBlend` of the way from the landing view (already set) to the walker's eye. */
  private applyPhotoPose(w: Walker): void {
    const e = this.photoBlend;
    this.photoPos.set(w.x, EYE_Y, w.z);
    this.photoQ.setFromEuler(this.photoEuler.set(w.pitch, w.yaw, 0));
    if (e >= 1) {
      this.camera.position.copy(this.photoPos);
      this.camera.quaternion.copy(this.photoQ);
    } else {
      const eased = e * e * (3 - 2 * e);
      this.camera.position.lerp(this.photoPos, eased);
      this.camera.quaternion.slerp(this.photoQ, eased);
    }
    this.camera.updateMatrixWorld();
  }

  /**
   * Photo mode: leave the landing view and walk the restaurant on foot (setPhotoMove, turnPhoto), starting where the
   * landing camera stands. Only the empty table offers it: a table with players ends it.
   */
  setPhotoMode(on: boolean): void {
    if (this.disposed || on === this.photoWanted) return;
    if (on && !this.idle()) return;
    this.photoWanted = on;
    this.photoInput = NO_INPUT;
    // A shot still waiting belongs to the walk it was taken in.
    for (const done of this.captures.splice(0)) done(null);
    if (on && !this.photoWalker) {
      // From the landing camera's own spot and heading, so the glide only lowers and widens the view.
      const dir = this.camera.getWorldDirection(this.photoPos);
      const pos = this.camera.position;
      // (A phone's landing view looks steeply down at the counter: the walk starts nearer to level.)
      const pitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)), -PHOTO_START_PITCH, PHOTO_START_PITCH);
      this.photoWalker = makeWalker(pos.x, pos.z, Math.atan2(-dir.x, -dir.z), pitch);
    }
    this.shadowsStale = true;
    this.requestFrame();
  }

  /** Held movement for the walker: forward and strafe run -1..1 (strafe right is positive). */
  setPhotoMove(input: Readonly<WalkInput>): void {
    this.photoInput = input;
    this.requestFrame();
  }

  /** Turns the walker's view by `yaw` radians (left is positive) and `pitch` radians (up is positive). */
  turnPhoto(yaw: number, pitch: number): void {
    if (!this.photoWanted || !this.photoWalker) return;
    turnWalker(this.photoWalker, yaw, pitch);
    this.requestFrame();
  }

  /** The view as it is drawn next, as a PNG (null where the browser cannot encode it). */
  capturePhoto(): Promise<Blob | null> {
    if (this.disposed) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.captures.push(resolve);
      this.requestFrame();
    });
  }

  /** The walker's step and the glide between the landing view and the walker's eye. */
  private stepPhoto(dt: number, motion: number): void {
    const w = this.photoWalker;
    if (!w) return;
    if (this.photoWanted && !this.idle()) this.photoWanted = false;
    if (this.photoWanted) {
      stepWalker(w, this.photoInput, dt);
      if (isMoving(w)) this.cameraMoving = true;
    } else {
      w.vx = w.vz = 0;
    }
    const goal = this.photoWanted ? 1 : 0;
    if (this.photoBlend !== goal) {
      this.photoBlend = motion ? THREE.MathUtils.clamp(this.photoBlend + Math.sign(goal - this.photoBlend) * dt / PHOTO_GLIDE_S, 0, 1) : goal;
      this.cameraMoving = true;
    }
    if (!this.photoWanted && this.photoBlend === 0) {
      this.photoWalker = null;
      // The seat view is back: its gaze is told to the table again (see reportLook).
      this.lookDirty = true;
    }
  }

  private readonly camTargetPos = new THREE.Vector3();
  private readonly parallaxScratch = new THREE.Vector2();
  private wasIdle = true;
  /** The size (in CSS pixels) the table was last laid out for (see resize). */
  private sizedAs = '';
  /** A resize since the last frame: the next frame takes the camera's new framing at once (see resize). */
  private reframe = false;

  private updateCamera(dt: number, motion: number, ambient: number): void {
    const idleNow = this.idle();
    if (idleNow !== this.wasIdle) {
      this.wasIdle = idleNow;
      this.layoutDistDirty = true;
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
      const targetPx = this.parallaxScratch.copy(this.pointerInput.parallaxTarget).multiplyScalar(idleNow ? motion : 0);
      this.parallax.lerp(targetPx, 1 - Math.exp(-3 * dt));
    }
    if (idleNow) {
      this.pointerInput.cancelDrag();
      this.releasePointer();
    }
    const sway = idleNow ? Math.sin(this.time * 0.25) * 0.08 * ambient : 0;
    this.parallax.x += sway * dt;
    if (this.reframe && this.restingAtResize) this.restSticks();
    this.stepPhoto(dt, motion);
    this.applyCamera(!this.drawn || this.reframe ? 1 : 1 - Math.exp(-(motion ? 2.6 : 30) * dt));
    this.reframe = false;
    this.restingAtResize = false;
  }

  /** Updates the local player's in-face 3D emote so it floats in front of them and turns smoothly as they look around. */
  private updateSelfEmote(dt: number, motion: number): boolean {
    if (this.selfEmote === null || this.idle()) {
      this.selfEmote = null;
      this.selfEmoteSprite.visible = false;
      return false;
    }
    const durationSec = EMOTE_DURATION_MS / 1000;
    const a = Math.max(0, (performance.now() - this.selfEmoteStartedAt) / 1000);
    if (a >= durationSec) {
      this.selfEmote = null;
      this.selfEmoteSprite.visible = false;
      this.selfEmoteSprite.material.opacity = 1;
      this.selfEmoteSprite.material.rotation = 0;
      return false;
    }
    const left = durationSec - a;
    const followRate = motion ? 14 : 60;
    const rawDiff = (this.look.yaw - this.selfEmoteYaw) % (2 * Math.PI);
    const dYaw = rawDiff > Math.PI ? rawDiff - 2 * Math.PI : rawDiff < -Math.PI ? rawDiff + 2 * Math.PI : rawDiff;
    this.selfEmoteYaw += dYaw * (1 - Math.exp(-followRate * dt));
    // Clamp angular spring lag so a fast swipe on a narrow portrait phone never pushes the self-emote offscreen.
    const lagRaw = (this.selfEmoteYaw - this.look.yaw) % (2 * Math.PI);
    const lagYaw = lagRaw > Math.PI ? lagRaw - 2 * Math.PI : lagRaw < -Math.PI ? lagRaw + 2 * Math.PI : lagRaw;
    if (Math.abs(lagYaw) > 0.14) this.selfEmoteYaw = this.look.yaw + Math.sign(lagYaw) * 0.14;
    this.selfEmotePitch = THREE.MathUtils.damp(this.selfEmotePitch, this.look.pitch, followRate, dt);
    this.selfEmotePitch = THREE.MathUtils.clamp(this.selfEmotePitch, this.look.pitch - 0.1, this.look.pitch + 0.1);

    let popScale = 1;
    let opacity = 1;
    if (motion) {
      if (a < 0.14) popScale = (a / 0.14) * 1.18;
      else if (a < 0.26) popScale = 1.18 - ((a - 0.14) / 0.12) * 0.18;
      else if (left < 0.35) {
        const k = left / 0.35;
        popScale = 0.72 + 0.28 * k;
        opacity = k;
      }
    } else if (left < 0.25) {
      opacity = left / 0.25;
    }

    const dance = motion * Math.min(1, left / 0.35);
    let shakeX = 0;
    let floatY = Math.sin(a * 6.5) * 0.016 * motion;
    let roll = Math.sin(a * 6.8) * 0.05 * motion;
    switch (this.selfEmote) {
      case 'rage':
        shakeX = Math.sin(a * 48) * 0.022 * dance;
        floatY += Math.abs(Math.sin(a * 16)) * 0.016 * dance;
        roll = Math.sin(a * 34) * 0.1 * dance;
        break;
      case 'laugh':
        floatY += Math.abs(Math.sin(a * 13)) * 0.03 * dance;
        roll = Math.sin(a * 13) * 0.11 * dance;
        break;
      case 'cry':
        shakeX = Math.sin(a * 28) * 0.01 * dance;
        floatY -= 0.014 * dance;
        roll = Math.sin(a * 16) * 0.05 * dance;
        break;
      case 'smug':
        roll = Math.sin(a * 3.8) * 0.09 * dance;
        break;
      case 'shock': {
        const recoil = Math.exp(-a * 3.2);
        floatY += recoil * 0.045 * dance;
        roll = Math.sin(a * 24) * 0.13 * recoil * dance;
        break;
      }
    }

    this.selfEmoteQ.setFromRotationMatrix(this.seatCamera);
    if (this.selfEmoteYaw !== 0 || this.selfEmotePitch !== 0) {
      this.selfEmoteYawQ.setFromAxisAngle(AXIS_Y, this.selfEmoteYaw);
      this.selfEmotePitchQ.setFromAxisAngle(AXIS_X, this.selfEmotePitch);
      this.selfEmoteQ.premultiply(this.selfEmoteYawQ).multiply(this.selfEmotePitchQ);
    }
    this.selfEmoteFwd.set(0, 0, -1).applyQuaternion(this.selfEmoteQ);
    this.selfEmoteRight.set(1, 0, 0).applyQuaternion(this.selfEmoteQ);
    this.selfEmoteUp.set(0, 1, 0).applyQuaternion(this.selfEmoteQ);

    const dist = 1.45;
    const fit = this.camera.aspect < 0.75 ? 0.82 : 1;
    // Place upper-center in front of the player's brow so it turns smoothly with their gaze without blocking the face
    // or emote of the friend they turned to look at.
    this.selfEmoteSprite.position
      .copy(this.camera.position)
      .addScaledVector(this.selfEmoteFwd, dist)
      .addScaledVector(this.selfEmoteUp, 0.32 + floatY)
      .addScaledVector(this.selfEmoteRight, shakeX);
    this.selfEmoteSprite.scale.set(0.36 * fit * popScale, 0.4 * fit * popScale, 1);
    this.selfEmoteSprite.material.opacity = opacity;
    this.selfEmoteSprite.material.rotation = roll;
    this.selfEmoteSprite.visible = true;
    return true;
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
  /* ---------------------------------------------------------------------------------------------
   * Pointer and look reporting
   * ------------------------------------------------------------------------------------------- */

  /** The mouse is locked to the table (first-person look). */
  get pointerLocked(): boolean {
    return this.pointerInput.pointerLocked;
  }

  /** Lock the mouse to the table for first-person look. Browsers only allow it right after a click or key press. */
  lockPointer(onRefused?: () => void): void {
    this.pointerInput.lockPointer(onRefused);
  }

  /** Give the cursor back, e.g. for a dialog. The player locks again by clicking the table. */
  releasePointer(): void {
    this.pointerInput.releasePointer();
  }

  private createPointerInput(): ScenePointer {
    return new ScenePointer({
      container: this.container,
      domElement: this.renderer.domElement,
      camera: this.camera,
      reducedMotion: this.reducedMotion,
      options: this.options,
      isDisposed: () => this.disposed,
      isIdle: () => this.idle(),
      isMenuOpen: () => this.menuOpen,
      isCovered: () => this.covered,
      isEnabled: () => this.enabled,
      getSelected: () => this.selected,
      getHeldId: () => this.heldId,
      getLook: () => this.look,
      ownTray: () => this.ownTray(),
      activeHand: () => this.pendingHand ?? this.hand,
      trayDishes: () => this.trayDishes.values(),
      isTransferring: (id) => this.transferring.has(id),
      onTurn: (next) => this.turn(next),
      onPickDish: (id) => this.onPick(id),
      onSelectDish: (id) => this.setSelected(id),
      onRequestFrame: () => this.requestFrame(),
      onMarkMoving: () => { this.tilting = true; },
      onPresence: () => {
        this.activeAt = performance.now();
        if (!this.running && this.ambientRuns()) this.start();
      },
      onWindowFocus: () => {
        this.slowRefreshes = 0;
        this.activeAt = performance.now();
        if (!this.running && this.ambientRuns()) this.start();
      },
      onVisibilityChange: (hidden) => {
        if (hidden) {
          this.running = false;
          cancelAnimationFrame(this.raf);
        } else this.requestFrame();
      },
      onReducedMotionChange: () => {
        // Switched to reduced motion: effects in progress stop now rather than playing out.
        if (this.reducedMotion.matches) this.fx.clear();
        this.requestFrame();
      },
      onResize: () => this.resize(),
    });
  }

  private turn(next: Look): void {
    if (next.yaw === this.look.yaw && next.pitch === this.look.pitch) return;
    this.look = next;
    this.lookDirty = true;
    this.requestFrame();
  }

  /** Tell the table where the view centre is: the opponent it rests on, or the own tray (private), or neither. */
  private reportLook(): void {
    // The walker's camera (also while it glides back, a table resumed meanwhile) says nothing of where the seat looks.
    if (this.photoWalker) return;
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
      onTray = this.lookRay.applyMatrix4(this.lookM.copy(tray.root.matrixWorld).invert()).intersectsBox(TRAY_PRIVATE);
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
  private applyBuddyLook(seat: Seat): void {
    const look = this.seatLooks.get(seat.playerId);
    if (!look) {
      seat.buddy.setLook(0, 0);
      return;
    }
    const target = look.at === undefined ? null : look.at === this.selfId ? this.lookW.copy(this.camera.position) : (this.seats.get(look.at)?.buddy.head(this.lookW) ?? null);
    if (!target) {
      seat.buddy.setLook(look.yaw, look.pitch);
      return;
    }
    const from = seat.buddy.head(this.lookV);
    seat.root.updateWorldMatrix(true, false);
    const m = this.lookM.copy(seat.root.matrixWorld).invert();
    const d = target.applyMatrix4(m).sub(from.applyMatrix4(m));
    // The buddy faces seat-local -z turned by yaw (see SeatAvatar).
    seat.buddy.setLook(Math.atan2(-d.x, -d.z), Math.atan2(d.y, Math.hypot(d.x, d.z)));
  }
}
