/**
 * Motion vocabulary for the restaurant scene: easing curves, how each dish family is gripped and how it responds when
 * it lands, the chopstick rig, and short-lived food effects (steam, ripples). scene.ts decides when things happen;
 * this module decides how they look.
 */
import * as THREE from 'three';
import { normalizeFoodKey, type FoodKey } from './food';
import { canvasTex } from './restaurant';

export const ease = {
  inOut: (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  out: (t: number): number => 1 - Math.pow(1 - t, 3),
  in: (t: number): number => t * t * t,
  sine: (t: number): number => 0.5 - 0.5 * Math.cos(Math.PI * t),
};

/* ------------------------------------------------------------------------------------------------
 * Dish traits
 * ---------------------------------------------------------------------------------------------- */

/**
 * `pinch`: the tips close on both sides of the food, across it (a dish served on a plate or board is taken by its food).
 * `rim`: one tip inside and one outside the rim of a bowl or cup, at its side, with the sticks along the rim towards the
 * hand. `at` is the grip height as a fraction of the model height (from its lowest point); for `rim` it sits just under
 * the rim, so the sticks only need to tilt a little to clear the lip.
 */
interface Grip {
  mode: 'pinch' | 'rim';
  at: number;
}

/** How a dish answers being set down: soups steam with a ripple, soft desserts wobble, pieces settle, props clack. */
export type Landing = 'steam' | 'jiggle' | 'settle' | 'clack';

export interface DishTraits {
  grip: Grip;
  landing: Landing;
  /** Liquid surface height as a fraction of the model height (ripples), when the dish holds a liquid. */
  liquid?: number;
}

const piece = (at = 0.5, landing: Landing = 'settle'): DishTraits => ({ grip: { mode: 'pinch', at }, landing });
const vessel = (at: number, landing: Landing): DishTraits => ({ grip: { mode: 'rim', at }, landing });

const TRAITS: Readonly<Record<FoodKey, DishTraits>> = {
  // Nigiri is taken by the rice, below the drooping ends of the fish; eel by its fillet, which overhangs the rice.
  nigiri: piece(0.3),
  'maki-roll': piece(0.5),
  temaki: piece(0.42),
  uramaki: piece(0.5),
  // Several shrimp in a basket: taken by the basket.
  tempura: piece(0.24),
  // Slices on a geta board, a bean heap in a bowl: taken by the board and the bowl.
  sashimi: piece(0.36),
  dumpling: piece(0.55),
  eel: piece(0.72),
  tofu: piece(0.55, 'jiggle'),
  onigiri: piece(0.4),
  edamame: piece(0.2),
  'miso-soup': { ...vessel(0.97, 'steam'), liquid: 0.84 },
  // A cup full of standing chopsticks: pinched across the cup, below where the sticks lean out of it.
  chopsticks: piece(0.3, 'clack'),
  'soy-sauce': piece(0.42, 'clack'),
  tea: { ...vessel(0.97, 'steam'), liquid: 0.86 },
  menu: piece(0.45, 'clack'),
  spoon: piece(0.5, 'clack'),
  'special-order': piece(0.45, 'clack'),
  'takeout-box': piece(0.5, 'clack'),
  wasabi: piece(0.45, 'jiggle'),
  pudding: piece(0.4, 'jiggle'),
  'green-tea-ice-cream': vessel(0.55, 'jiggle'),
  fruit: piece(0.45),
  flipped: piece(0.45, 'clack'),
};

export function traitsOf(type: string): DishTraits {
  const key = normalizeFoodKey(type);
  return key ? TRAITS[key] : piece();
}

/* ------------------------------------------------------------------------------------------------
 * Chopsticks
 * ---------------------------------------------------------------------------------------------- */

export const STICK_LEN = 2.2;
const STICK_R0 = 0.014;
export const STICK_R1 = 0.03;
const TIP_LEN = 0.3;
export const TIP_R1 = 0.019;
/** Half the spread of a closed pair at the hand end. */
export const HAND_GAP = 0.022;

/** Radius of a stick `s` world units from its point: the ivory tip sleeve is the wider part near the point. */
export const stickRadius = (s: number): number =>
  Math.max(STICK_R0 + ((STICK_R1 - STICK_R0) * s) / STICK_LEN, s <= TIP_LEN ? STICK_R0 + ((TIP_R1 - STICK_R0) * s) / TIP_LEN : 0);

/**
 * Pose of the pair: `tip` is the midpoint between the two tips, which sit at tip ± axis·gap; the sticks run from there
 * towards the hand along `back`, where they are handGap either side of the centre line. The pair pivots near the hand,
 * so opening the tips (gap) leaves the hand end in place, as with real chopsticks.
 */
export interface StickPose {
  tip: THREE.Vector3;
  axis: THREE.Vector3;
  back: THREE.Vector3;
  gap: number;
  handGap: number;
}

export const makePose = (): StickPose => ({ tip: new THREE.Vector3(), axis: new THREE.Vector3(1, 0, 0), back: new THREE.Vector3(0, 1, 0), gap: 0.03, handGap: 0.03 });

export function copyPose(out: StickPose, from: StickPose): StickPose {
  out.tip.copy(from.tip);
  out.axis.copy(from.axis);
  out.back.copy(from.back);
  out.gap = from.gap;
  out.handGap = from.handGap;
  return out;
}

export function lerpPose(out: StickPose, a: StickPose, b: StickPose, t: number): StickPose {
  out.tip.lerpVectors(a.tip, b.tip, t);
  out.axis.lerpVectors(a.axis, b.axis, t).normalize();
  out.back.lerpVectors(a.back, b.back, t).normalize();
  out.gap = THREE.MathUtils.lerp(a.gap, b.gap, t);
  out.handGap = THREE.MathUtils.lerp(a.handGap, b.handGap, t);
  return out;
}

const UP = new THREE.Vector3(0, 1, 0);

/** Lacquered pair with ivory tip sleeves and a coral band. `apply` places both sticks for a pose. */
export class ChopstickRig {
  readonly root = new THREE.Group();
  private readonly sticks: THREE.Group[];
  private readonly owned: { dispose(): void }[] = [];
  private readonly tipV = new THREE.Vector3();
  private readonly handV = new THREE.Vector3();

  constructor() {
    const stickMat = new THREE.MeshPhysicalMaterial({ color: '#3a2218', roughness: 0.3, clearcoat: 1 });
    const tipMat = new THREE.MeshPhysicalMaterial({ color: '#f5eedd', roughness: 0.3, clearcoat: 1 });
    const bandMat = new THREE.MeshPhysicalMaterial({ color: '#d9603f', roughness: 0.3, clearcoat: 1 });
    const stick = new THREE.CylinderGeometry(STICK_R1, STICK_R0, STICK_LEN, 10).translate(0, STICK_LEN / 2, 0);
    const tip = new THREE.CylinderGeometry(TIP_R1, STICK_R0, TIP_LEN, 10).translate(0, TIP_LEN / 2, 0);
    const band = new THREE.CylinderGeometry(0.032, 0.031, 0.14, 10).translate(0, 1.6, 0);
    this.owned.push(stickMat, tipMat, bandMat, stick, tip, band);
    this.sticks = [0, 1].map(() => {
      const s = new THREE.Group();
      for (const [g, m] of [[stick, stickMat], [tip, tipMat], [band, bandMat]] as const) {
        const mesh = new THREE.Mesh(g, m);
        mesh.castShadow = true;
        s.add(mesh);
      }
      this.root.add(s);
      return s;
    });
  }

  apply(pose: StickPose): void {
    this.sticks.forEach((s, i) => {
      const side = i === 0 ? 1 : -1;
      this.tipV.copy(pose.tip).addScaledVector(pose.axis, pose.gap * side);
      this.handV.copy(pose.tip).addScaledVector(pose.back, STICK_LEN).addScaledVector(pose.axis, pose.handGap * side).sub(this.tipV).normalize();
      s.position.copy(this.tipV);
      s.quaternion.setFromUnitVectors(UP, this.handV);
    });
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    this.root.removeFromParent();
  }
}

/* ------------------------------------------------------------------------------------------------
 * Food effects
 * ---------------------------------------------------------------------------------------------- */

interface Wisp {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  anchor: THREE.Object3D | null;
  offset: THREE.Vector3;
  age: number;
  life: number;
  size: number;
  phase: number;
  alive: () => boolean;
}

interface Ripple {
  mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  age: number;
  delay: number;
  radius: number;
  alive: () => boolean;
}

const WISPS = 10;
const RIPPLES = 4;

/**
 * Pooled, short-lived effects. Steam: a few soft wisps rising from a bowl for about two seconds after it is set down or
 * uncovered. Ripples: two thin rings spreading across a soup surface. Every effect carries an `alive` test (its dish is
 * still on the table and visible), so effects end with their dish and never show under a closed dome.
 */
export class FoodFx {
  private readonly wisps: Wisp[] = [];
  private readonly ripples: Ripple[] = [];
  private readonly owned: { dispose(): void }[] = [];
  private readonly v = new THREE.Vector3();
  private readonly scaleV = new THREE.Vector3();
  private rippleGeo: THREE.RingGeometry | null = null;

  constructor(private readonly scene: THREE.Scene, private readonly camera: THREE.Camera) {}

  private wisp(): Wisp {
    let w = this.wisps.find((x) => x.anchor === null);
    if (!w) {
      if (this.wisps.length >= WISPS) {
        w = this.wisps.reduce((a, b) => (a.age / a.life > b.age / b.life ? a : b));
      } else {
        const tex = this.wispTexture();
        const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0, color: '#fffaf2', fog: true, toneMapped: false });
        const geo = this.wispGeometry();
        const mesh = new THREE.Mesh(geo, mat);
        mesh.renderOrder = 5;
        mesh.visible = false;
        this.owned.push(mat);
        this.scene.add(mesh);
        w = { mesh, anchor: null, offset: new THREE.Vector3(), age: 0, life: 1, size: 1, phase: 0, alive: () => false };
        this.wisps.push(w);
      }
    }
    return w;
  }

  private wispTex: THREE.Texture | null = null;
  private wispGeo: THREE.PlaneGeometry | null = null;

  private wispTexture(): THREE.Texture {
    if (this.wispTex) return this.wispTex;
    const tex = canvasTex(64, 128, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < 18; i++) {
        const t = i / 17;
        const x = w / 2 + Math.sin(t * Math.PI * 1.6) * w * 0.16;
        const y = h * (0.92 - t * 0.84);
        const r = w * (0.1 + 0.16 * Math.sin(t * Math.PI));
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, `rgba(255,255,255,${0.5 * Math.sin(t * Math.PI)})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }
    });
    this.owned.push(tex);
    this.wispTex = tex;
    return tex;
  }

  private wispGeometry(): THREE.PlaneGeometry {
    if (!this.wispGeo) {
      this.wispGeo = new THREE.PlaneGeometry(0.5, 1).translate(0, 0.5, 0);
      this.owned.push(this.wispGeo);
    }
    return this.wispGeo;
  }

  /** Steam from the liquid surface of a bowl. `anchor` is the dish model; `top` its liquid height in anchor space. */
  steam(anchor: THREE.Object3D, top: number, radius: number, alive: () => boolean): void {
    for (let i = 0; i < 3; i++) {
      const w = this.wisp();
      const a = i * 2.1 + Math.random();
      w.anchor = anchor;
      w.offset.set(Math.cos(a) * radius * 0.35, top, Math.sin(a) * radius * 0.35);
      w.age = -i * 0.28;
      w.life = 1.7 + Math.random() * 0.4;
      w.size = 0.75 + Math.random() * 0.3;
      w.phase = Math.random() * 6;
      w.alive = alive;
    }
  }

  /** Two rings spreading over a liquid surface (`y` in `parent` space). */
  ripple(parent: THREE.Object3D, y: number, radius: number, alive: () => boolean): void {
    for (let i = 0; i < 2; i++) {
      let r = this.ripples.find((x) => x.mesh.parent === null);
      if (!r) {
        if (this.ripples.length >= RIPPLES) return;
        const mat = new THREE.MeshBasicMaterial({ color: '#fff2d8', transparent: true, depthWrite: false, opacity: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        if (!this.rippleGeo) {
          this.rippleGeo = new THREE.RingGeometry(0.9, 1, 40).rotateX(-Math.PI / 2);
          this.owned.push(this.rippleGeo);
        }
        this.owned.push(mat);
        r = { mesh: new THREE.Mesh(this.rippleGeo, mat), age: 0, delay: 0, radius: 1, alive };
        this.ripples.push(r);
      }
      r.mesh.position.set(0, y, 0);
      r.mesh.scale.setScalar(0.001);
      r.mesh.material.opacity = 0;
      parent.add(r.mesh);
      r.age = 0;
      r.delay = i * 0.32;
      r.radius = radius;
      r.alive = alive;
    }
  }

  /** Steam is drawn independently in world space. Ripples are attached to a dish. */
  get steamMeshes(): THREE.Object3D[] {
    return this.wisps.map(w => w.mesh);
  }

  get rippling(): boolean {
    return this.ripples.some(r => r.mesh.parent !== null);
  }

  get active(): boolean {
    return this.wisps.some((w) => w.anchor !== null) || this.rippling;
  }

  update(dt: number): void {
    for (const w of this.wisps) {
      if (!w.anchor) continue;
      w.age += dt;
      if (w.age >= w.life || !w.alive() || !w.anchor.parent) {
        this.endWisp(w);
        continue;
      }
      if (w.age < 0) {
        w.mesh.visible = false;
        continue;
      }
      const k = w.age / w.life;
      w.anchor.updateWorldMatrix(true, false);
      this.v.copy(w.offset);
      w.anchor.localToWorld(this.v);
      const s = w.anchor.getWorldScale(this.scaleV).y * w.size;
      w.mesh.position.set(this.v.x + Math.sin(w.phase + k * 3) * 0.04 * s, this.v.y + k * 0.32 * s, this.v.z);
      w.mesh.quaternion.copy(this.camera.quaternion);
      w.mesh.scale.set(s * (0.6 + k * 0.7), s * (0.5 + k * 0.6), 1);
      w.mesh.material.opacity = Math.sin(Math.PI * k) * 0.8;
      w.mesh.visible = true;
    }
    for (const r of this.ripples) {
      if (!r.mesh.parent) continue;
      r.age += dt;
      const k = (r.age - r.delay) / 1.1;
      if (k >= 1 || !r.alive()) {
        r.mesh.removeFromParent();
        continue;
      }
      const e = Math.max(0, k);
      r.mesh.scale.setScalar(Math.max(0.001, r.radius * (0.25 + 0.7 * ease.out(e))));
      r.mesh.material.opacity = k < 0 ? 0 : 0.32 * (1 - e) * Math.min(1, e * 6);
    }
  }

  private endWisp(w: Wisp): void {
    w.anchor = null;
    w.mesh.visible = false;
    w.mesh.material.opacity = 0;
  }

  /** End every effect at once (new match, reset). */
  clear(): void {
    for (const w of this.wisps) this.endWisp(w);
    for (const r of this.ripples) r.mesh.removeFromParent();
  }

  dispose(): void {
    this.clear();
    for (const w of this.wisps) w.mesh.removeFromParent();
    for (const o of this.owned) o.dispose();
  }
}
