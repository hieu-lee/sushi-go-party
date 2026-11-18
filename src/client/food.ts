/** Cached procedural food models, backed by independently editable dish recipes. */
import * as THREE from 'three';
import { Builder, compact, hashString, disposeCoreResources } from './food-core';
import type { FoodDetail, FoodOptions, Recipe } from './food-core';
export type { FoodOptions, FoodDetail } from './food-core';
import { nigiri } from './food-assets/nigiri';
import { makiRoll } from './food-assets/maki-roll';
import { uramaki } from './food-assets/uramaki';
import { temaki } from './food-assets/temaki';
import { tempura } from './food-assets/tempura';
import { sashimi } from './food-assets/sashimi';
import { dumpling } from './food-assets/dumpling';
import { eel } from './food-assets/eel';
import { tofu } from './food-assets/tofu';
import { onigiri } from './food-assets/onigiri';
import { edamame } from './food-assets/edamame';
import { misoSoup } from './food-assets/miso-soup';
import { chopsticksProp } from './food-assets/chopsticks';
import { soySauce } from './food-assets/soy-sauce';
import { tea } from './food-assets/tea';
import { menuProp } from './food-assets/menu';
import { spoonProp } from './food-assets/spoon';
import { specialOrder } from './food-assets/special-order';
import { takeoutBox } from './food-assets/takeout-box';
import { flipped } from './food-assets/flipped';
import { wasabi } from './food-assets/wasabi';
import { pudding } from './food-assets/pudding';
import { greenTeaIceCream } from './food-assets/green-tea-ice-cream';
import { fruit } from './food-assets/fruit';
import { fallback } from './food-assets/fallback';

export const FOOD_KEYS = [
  'nigiri', 'maki-roll', 'temaki', 'uramaki', 'tempura', 'sashimi', 'dumpling', 'eel', 'tofu', 'onigiri', 'edamame',
  'miso-soup', 'chopsticks', 'soy-sauce', 'tea', 'menu', 'spoon', 'special-order', 'takeout-box', 'wasabi', 'pudding',
  'green-tea-ice-cream', 'fruit', 'flipped',
] as const;

export type FoodKey = (typeof FOOD_KEYS)[number];

const isFoodKey = (value: string): value is FoodKey => (FOOD_KEYS as readonly string[]).includes(value);

const ALIASES: Readonly<Record<string, FoodKey>> = {
  maki: 'maki-roll', makiroll: 'maki-roll', 'miso': 'miso-soup', misosoup: 'miso-soup', soysauce: 'soy-sauce', soy: 'soy-sauce',
  specialorder: 'special-order', takeout: 'takeout-box', takeoutbox: 'takeout-box', 'take-out-box': 'takeout-box',
  greentea: 'green-tea-ice-cream', 'green-tea': 'green-tea-ice-cream', greenteaicecream: 'green-tea-ice-cream', 'ice-cream': 'green-tea-ice-cream',
  'face-down': 'flipped', facedown: 'flipped', back: 'flipped', 'card-back': 'flipped', dumplings: 'dumpling', gyoza: 'dumpling',
  'egg-nigiri': 'nigiri', 'salmon-nigiri': 'nigiri', 'squid-nigiri': 'nigiri',
};

export function normalizeFoodKey(type: string): FoodKey | null {
  const kebab = type.trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (isFoodKey(kebab)) return kebab;
  return ALIASES[kebab] ?? ALIASES[kebab.replace(/-/g, '')] ?? null;
}

const NIGIRI_FROM_NAME: Readonly<Record<string, number>> = { 'egg-nigiri': 1, 'salmon-nigiri': 2, 'squid-nigiri': 3 };

const templates = new Map<string, THREE.Group>();
const bounds = new Map<string, THREE.Box3>();

const RECIPES: Readonly<Record<FoodKey, Recipe>> = {
  nigiri, 'maki-roll': makiRoll, temaki, uramaki, tempura, sashimi, dumpling, eel, tofu, onigiri, edamame,
  'miso-soup': misoSoup, chopsticks: chopsticksProp, 'soy-sauce': soySauce, tea, menu: menuProp, spoon: spoonProp,
  'special-order': specialOrder, 'takeout-box': takeoutBox, wasabi, pudding, 'green-tea-ice-cream': greenTeaIceCream, fruit, flipped,
};

function template(type: string, variant: number | undefined, options: FoodOptions): THREE.Group {
  const detail = options.detail ?? 'high';
  const bare = options.bare ?? false;
  const key = normalizeFoodKey(type);
  const kebab = type.trim().toLowerCase().replace(/[\s_]+/g, '-');
  const v = key === 'nigiri' && variant === undefined ? NIGIRI_FROM_NAME[kebab] : variant;
  const cacheKey = `${key ?? 'fallback'}:${v ?? '-'}:${detail}${bare ? ':bare' : ''}`;
  let made = templates.get(cacheKey);
  if (!made) {
    const builder = new Builder(detail, hashString(cacheKey), bare);
    (key ? RECIPES[key] : fallback)(builder, v);
    made = compact(builder.root);
    shareGeometry(made);
    made.name = cacheKey;
    made.userData.foodKey = key ?? 'fallback';
    templates.set(cacheKey, made);
  }
  return made;
}

/**
 * Template meshes by geometry signature (see signatureOf). Recipes that differ only in what is left out (a seat buddy
 * drawn without its plate) or in a garnish (variants on one body) build byte-identical merged meshes: those keep one
 * geometry between them, so its arrays and GPU buffers exist once. Nothing changes a template's geometry once built.
 */
const sharedGeometry = new Map<string, THREE.BufferGeometry[]>();

function shareGeometry(model: THREE.Group): void {
  for (const mesh of model.children) {
    if (!(mesh instanceof THREE.Mesh) || mesh instanceof THREE.InstancedMesh) continue;
    const geometry: THREE.BufferGeometry = mesh.geometry;
    const signature = signatureOf(geometry);
    if (signature === null) continue;
    const list = sharedGeometry.get(signature) ?? [];
    const hit = list.find((other) => sameGeometry(geometry, other));
    if (hit) {
      mesh.geometry = hit;
      geometry.dispose();
    } else {
      list.push(geometry);
      sharedGeometry.set(signature, list);
    }
  }
}

/** An array's bytes, four at a time where they align (an odd-length 16-bit index does not). */
const wordsOf = (a: THREE.TypedArray): Uint32Array | Uint8Array =>
  a.byteOffset % 4 === 0 && a.byteLength % 4 === 0 ? new Uint32Array(a.buffer, a.byteOffset, a.byteLength / 4) : new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

/** Attribute layout and an FNV-1a hash of every array's bytes; null for a geometry that is not shared. */
function signatureOf(g: THREE.BufferGeometry): string | null {
  if (g.groups.length > 0 || Object.keys(g.morphAttributes).length > 0) return null;
  const parts: string[] = [];
  const add = (name: string, a: THREE.BufferAttribute): void => {
    const words = wordsOf(a.array);
    let h = 0x811c9dc5;
    for (let i = 0; i < words.length; i++) h = Math.imul(h ^ (words[i] ?? 0), 0x01000193);
    parts.push(`${name}/${a.itemSize}/${a.normalized ? 1 : 0}/${a.array.constructor.name}/${a.array.length}/${h >>> 0}`);
  };
  for (const name of Object.keys(g.attributes).sort()) {
    const a = g.getAttribute(name);
    if (!(a instanceof THREE.BufferAttribute)) return null;
    add(name, a);
  }
  if (g.index) add('index', g.index);
  return parts.join('|');
}

/** Same layout and the same bytes in every array (the signatures matched; a hash collision must not share). */
function sameGeometry(a: THREE.BufferGeometry, b: THREE.BufferGeometry): boolean {
  const sameArray = (x: THREE.BufferAttribute | null, y: THREE.BufferAttribute | null): boolean => {
    if (!x || !y) return x === y;
    const p = wordsOf(x.array), q = wordsOf(y.array);
    if (p.length !== q.length || x.array.constructor !== y.array.constructor || x.itemSize !== y.itemSize || x.normalized !== y.normalized) return false;
    for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) return false;
    return true;
  };
  const names = Object.keys(a.attributes);
  if (names.length !== Object.keys(b.attributes).length) return false;
  for (const name of names) {
    const x = a.getAttribute(name), y = b.getAttribute(name);
    if (!(x instanceof THREE.BufferAttribute) || !(y instanceof THREE.BufferAttribute) || !sameArray(x, y)) return false;
  }
  return sameArray(a.index, b.index);
}

/**
 * Build (or clone from cache) the model for a dish. `type` is a catalog key such as 'nigiri' or 'maki-roll';
 * `variant` follows the rules lane (nigiri 1/2/3, maki 1-3, uramaki 3-5, onigiri 0-3, fruit 0-5).
 * Unknown keys return a generic rice ball so the table never shows a hole.
 */
export function createFood(type: string, variant?: number, options: FoodOptions = {}): THREE.Group {
  const source = template(type, variant, options);
  const copy = source.clone(true);
  copy.userData.foodKey = source.userData.foodKey;
  return copy;
}

/**
 * Exact model-space bounds of a dish model (every vertex of every mesh and of every rice-grain instance), measured
 * once per recipe, variant and detail. Callers rest a model on a surface by its `min.y` and grip it by its extents.
 * The returned box is shared: do not modify it.
 */
export function foodBounds(type: string, variant?: number, options: FoodOptions = {}): Readonly<THREE.Box3> {
  const source = template(type, variant, options);
  let box = bounds.get(source.name);
  if (!box) {
    const measured = new THREE.Box3();
    eachVertex(source, (v) => measured.expandByPoint(v));
    box = measured;
    bounds.set(source.name, box);
  }
  return box;
}

/** Calls `visit` with each mesh geometry of a model and its model-space matrix (once per instance of instanced meshes). */
function eachPart(source: THREE.Group, visit: (geometry: THREE.BufferGeometry, matrix: THREE.Matrix4) => void): void {
  const world = new THREE.Matrix4(), instance = new THREE.Matrix4();
  source.updateMatrixWorld(true);
  source.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const count = object instanceof THREE.InstancedMesh ? object.count : 1;
    for (let k = 0; k < count; k++) {
      world.copy(object.matrixWorld);
      if (object instanceof THREE.InstancedMesh) {
        object.getMatrixAt(k, instance);
        world.multiply(instance);
      }
      visit(object.geometry, world);
    }
  });
}

/** Calls `visit` with every vertex of a model in model space (every mesh, and every instance of instanced meshes). */
function eachVertex(source: THREE.Group, visit: (v: THREE.Vector3) => void): void {
  const v = new THREE.Vector3();
  eachPart(source, (geometry, matrix) => {
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) visit(v.fromBufferAttribute(position, i).applyMatrix4(matrix));
  });
}

/** Directions sampled by `foodOutlines`: sector k is centred on (cos θk, 0, sin θk), θk = k · 360° / OUTLINE_STEPS. */
export const OUTLINE_STEPS = 180;

/** Horizontal cross-section of a dish model at one height (see foodOutlines). Model units. */
export interface FoodOutline {
  /** Centre of the slice: the middle of its plan extents. */
  x: number;
  z: number;
  /** Height of the slice. */
  y: number;
  /** Distance from the centre to the model's outermost surface in each sector (empty sectors take a neighbour's). */
  radius: Float32Array;
  /** That outermost surface point per sector, as x, z pairs; NaN where the sector is empty. */
  points: Float32Array;
  /** The innermost cut point per sector (a bowl's inner wall), as x, z pairs; NaN where the sector is empty. */
  inner: Float32Array;
}

const outlines = new Map<string, FoodOutline>();

/**
 * Horizontal cross-sections of a dish model at heights `ats` (fractions of the model height above its lowest point):
 * every triangle of every mesh and rice grain is cut by each plane, and in each sector around the slice centre the
 * outermost and innermost points of the cut are kept. A chopstick tip on a line through the centre touches the dish there, whatever
 * the shape (a leaning temaki, a nigiri's rice under its fish). Measured once per recipe, variant, detail and height
 * (one pass over the triangles for all heights not yet measured); the results are shared.
 */
export function foodOutlines(type: string, variant: number | undefined, options: FoodOptions, ats: readonly number[]): readonly Readonly<FoodOutline>[] {
  const source = template(type, variant, options);
  const keyOf = (at: number): string => `${source.name}@${at.toFixed(3)}`;
  const missing = ats.filter((at) => !outlines.has(keyOf(at)));
  if (missing.length > 0) {
    const made = sliceModel(source, foodBounds(type, variant, options), missing);
    missing.forEach((at, j) => {
      const outline = made[j];
      if (outline) outlines.set(keyOf(at), outline);
    });
  }
  return ats.map((at) => outlines.get(keyOf(at)) ?? EMPTY_OUTLINE);
}

const EMPTY_OUTLINE: Readonly<FoodOutline> = {
  x: 0, z: 0, y: 0, radius: new Float32Array(OUTLINE_STEPS), points: new Float32Array(OUTLINE_STEPS * 2).fill(NaN), inner: new Float32Array(OUTLINE_STEPS * 2).fill(NaN),
};

function sliceModel(source: THREE.Group, box: Readonly<THREE.Box3>, ats: readonly number[]): FoodOutline[] {
  const ys = ats.map((at) => box.min.y + at * (box.max.y - box.min.y));
  // Heights in ascending order, so each triangle only visits the planes within its own height range.
  const byHeight = ys.map((y, j) => ({ y, j })).sort((a, b) => a.y - b.y);
  // Cut segments are sampled this finely, so a long straight edge lands in every sector it crosses.
  const step = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 256;
  const cuts = ys.map((): number[] => []);
  const v = new THREE.Vector3();
  let xyz = new Float32Array(0);
  // Where edge p-q crosses height y (p, q index xyz): push x, z.
  const cut = (p: number, q: number, y: number, out: number[]): void => {
    const yp = xyz[p + 1] ?? 0, yq = xyz[q + 1] ?? 0;
    if ((yp < y) === (yq < y)) return;
    const t = (y - yp) / (yq - yp);
    const xp = xyz[p] ?? 0, zp = xyz[p + 2] ?? 0;
    out.push(xp + ((xyz[q] ?? 0) - xp) * t, zp + ((xyz[q + 2] ?? 0) - zp) * t);
  };
  eachPart(source, (geometry, matrix) => {
    const position = geometry.getAttribute('position');
    if (xyz.length < position.count * 3) xyz = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) v.fromBufferAttribute(position, i).applyMatrix4(matrix).toArray(xyz, i * 3);
    const index = geometry.getIndex();
    const corners = index ? index.count : position.count;
    for (let i = 0; i + 2 < corners; i += 3) {
      const a = 3 * (index ? index.getX(i) : i), b = 3 * (index ? index.getX(i + 1) : i + 1), c = 3 * (index ? index.getX(i + 2) : i + 2);
      const ya = xyz[a + 1] ?? 0, yb = xyz[b + 1] ?? 0, yc = xyz[c + 1] ?? 0;
      const lo = Math.min(ya, yb, yc), hi = Math.max(ya, yb, yc);
      if (lo === hi) continue;
      let first = 0, last = byHeight.length;
      while (first < last) {
        const mid = (first + last) >> 1;
        if ((byHeight[mid]?.y ?? 0) < lo) first = mid + 1;
        else last = mid;
      }
      for (let h = first; h < byHeight.length; h++) {
        const plane = byHeight[h];
        if (!plane || plane.y > hi) break;
        const out = cuts[plane.j];
        if (!out) continue;
        const from = out.length;
        cut(a, b, plane.y, out);
        cut(b, c, plane.y, out);
        cut(c, a, plane.y, out);
        if (out.length - from !== 4) continue;
        const x0 = out[from] ?? 0, z0 = out[from + 1] ?? 0, x1 = out[from + 2] ?? 0, z1 = out[from + 3] ?? 0;
        const parts = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / step);
        for (let s = 1; s < parts; s++) out.push(x0 + ((x1 - x0) * s) / parts, z0 + ((z1 - z0) * s) / parts);
      }
    }
  });
  return cuts.map((pts, j) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      const x = pts[i] ?? 0, z = pts[i + 1] ?? 0;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    const empty = pts.length === 0;
    const cx = empty ? (box.min.x + box.max.x) / 2 : (minX + maxX) / 2, cz = empty ? (box.min.z + box.max.z) / 2 : (minZ + maxZ) / 2;
    const radius = new Float32Array(OUTLINE_STEPS).fill(-1), nearest = new Float32Array(OUTLINE_STEPS).fill(Infinity);
    const points = new Float32Array(OUTLINE_STEPS * 2).fill(NaN), inner = new Float32Array(OUTLINE_STEPS * 2).fill(NaN);
    for (let i = 0; i < pts.length; i += 2) {
      const x = pts[i] ?? 0, z = pts[i + 1] ?? 0;
      const d = Math.hypot(x - cx, z - cz);
      const k = ((Math.round((Math.atan2(z - cz, x - cx) / (Math.PI * 2)) * OUTLINE_STEPS) % OUTLINE_STEPS) + OUTLINE_STEPS) % OUTLINE_STEPS;
      if (d > (radius[k] ?? -1)) {
        radius[k] = d;
        points[k * 2] = x;
        points[k * 2 + 1] = z;
      }
      if (d < (nearest[k] ?? Infinity)) {
        nearest[k] = d;
        inner[k * 2] = x;
        inner[k * 2 + 1] = z;
      }
    }
    // Empty sectors (gaps between pieces, a slice through a small garnish) take the nearer neighbour's distance.
    const filled = Float32Array.from(radius);
    for (let k = 0; k < OUTLINE_STEPS; k++) {
      if ((radius[k] ?? -1) >= 0) continue;
      let value = -1;
      for (let d = 1; d <= OUTLINE_STEPS / 2 && value < 0; d++) {
        const p = radius[(k + d) % OUTLINE_STEPS] ?? -1, q = radius[(k - d + OUTLINE_STEPS) % OUTLINE_STEPS] ?? -1;
        value = p >= 0 && q >= 0 ? Math.min(p, q) : Math.max(p, q);
      }
      filled[k] = Math.max(0, value);
    }
    return { x: cx, z: cz, y: ys[j] ?? 0, radius: filled, points, inner };
  });
}

/** Free per-copy GPU buffers of a food clone (instanced grain matrices). Shared geometry stays cached. */
export function releaseFood(food: THREE.Object3D): void {
  food.traverse((object) => {
    if (object instanceof THREE.InstancedMesh) object.dispose();
  });
  food.removeFromParent();
}

/** Dispose every cached template, material and texture. Safe to call more than once. */
export function disposeFoodResources(): void {
  for (const template of templates.values()) {
    template.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) object.dispose();
      else if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
  }
  templates.clear();
  sharedGeometry.clear();
  bounds.clear();
  outlines.clear();
  disposeCoreResources();
}
