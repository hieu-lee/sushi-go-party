/** Cached procedural food models, backed by independently editable dish recipes. */
import * as THREE from 'three';
import { Builder, compact, hashString, disposeCoreResources } from './core';
import type { FoodOptions, Recipe } from './core';
export type { FoodOptions, FoodDetail } from './core';
export { hashString } from './core';
import { nigiri } from './assets/nigiri';
import { makiRoll } from './assets/maki-roll';
import { uramaki } from './assets/uramaki';
import { temaki } from './assets/temaki';
import { tempura } from './assets/tempura';
import { sashimi } from './assets/sashimi';
import { dumpling } from './assets/dumpling';
import { eel } from './assets/eel';
import { tofu } from './assets/tofu';
import { onigiri } from './assets/onigiri';
import { edamame } from './assets/edamame';
import { misoSoup } from './assets/miso-soup';
import { chopsticksProp } from './assets/chopsticks';
import { soySauce } from './assets/soy-sauce';
import { tea } from './assets/tea';
import { menuProp } from './assets/menu';
import { spoonProp } from './assets/spoon';
import { specialOrder } from './assets/special-order';
import { takeoutBox } from './assets/takeout-box';
import { flipped } from './assets/flipped';
import { wasabi } from './assets/wasabi';
import { pudding } from './assets/pudding';
import { greenTeaIceCream } from './assets/green-tea-ice-cream';
import { fruit } from './assets/fruit';
import { fallback } from './assets/fallback';

const RECIPES = {
  nigiri, 'maki-roll': makiRoll, temaki, uramaki, tempura, sashimi, dumpling, eel, tofu, onigiri, edamame,
  'miso-soup': misoSoup, chopsticks: chopsticksProp, 'soy-sauce': soySauce, tea, menu: menuProp, spoon: spoonProp,
  'special-order': specialOrder, 'takeout-box': takeoutBox, wasabi, pudding, 'green-tea-ice-cream': greenTeaIceCream, fruit, flipped,
} satisfies Record<string, Recipe>;

export type FoodKey = keyof typeof RECIPES;

const isFoodKey = (value: string): value is FoodKey => Object.hasOwn(RECIPES, value);

const ALIASES: Readonly<Record<string, FoodKey>> = {
  maki: 'maki-roll', makiroll: 'maki-roll', 'miso': 'miso-soup', misosoup: 'miso-soup', soysauce: 'soy-sauce', soy: 'soy-sauce',
  specialorder: 'special-order', takeout: 'takeout-box', takeoutbox: 'takeout-box', 'take-out-box': 'takeout-box',
  greentea: 'green-tea-ice-cream', 'green-tea': 'green-tea-ice-cream', greenteaicecream: 'green-tea-ice-cream', 'ice-cream': 'green-tea-ice-cream',
  'face-down': 'flipped', facedown: 'flipped', back: 'flipped', 'card-back': 'flipped', dumplings: 'dumpling', gyoza: 'dumpling',
  'egg-nigiri': 'nigiri', 'salmon-nigiri': 'nigiri', 'squid-nigiri': 'nigiri',
};

const kebabCase = (type: string) => type.trim().toLowerCase().replace(/[\s_]+/g, '-');

export function normalizeFoodKey(type: string): FoodKey | null {
  const kebab = kebabCase(type);
  if (isFoodKey(kebab)) return kebab;
  return ALIASES[kebab] ?? ALIASES[kebab.replace(/-/g, '')] ?? null;
}

const NIGIRI_FROM_NAME: Readonly<Record<string, number>> = { 'egg-nigiri': 1, 'salmon-nigiri': 2, 'squid-nigiri': 3 };

const templates = new Map<string, THREE.Group>();
const bounds = new Map<string, THREE.Box3>();

function template(type: string, variant: number | undefined, options: FoodOptions): THREE.Group {
  const detail = options.detail ?? 'high';
  const bare = options.bare ?? false;
  const key = normalizeFoodKey(type);
  const v = key === 'nigiri' && variant === undefined ? NIGIRI_FROM_NAME[kebabCase(type)] : variant;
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
 * Clone a cached food template while sharing immutable `InstancedMesh` buffers (`instanceMatrix`, `instanceColor`,
 * bounding volumes) instead of allocating and uploading a fresh 35–58 KB matrix VBO per dish copy.
 */
function cloneFoodObject(source: THREE.Object3D): THREE.Object3D {
  if (source instanceof THREE.InstancedMesh) {
    const copy = new THREE.InstancedMesh(source.geometry, source.material, 0);
    THREE.Mesh.prototype.copy.call(copy, source, false);
    copy.count = source.count;
    copy.instanceMatrix = source.instanceMatrix;
    copy.instanceColor = source.instanceColor;
    copy.boundingBox = source.boundingBox;
    copy.boundingSphere = source.boundingSphere;
    for (let i = 0; i < source.children.length; i++) copy.add(cloneFoodObject(source.children[i]!));
    return copy;
  }
  const copy = source.clone(false);
  for (let i = 0; i < source.children.length; i++) copy.add(cloneFoodObject(source.children[i]!));
  return copy;
}

/**
 * Build (or clone from cache) the model for a dish. `type` is a catalog key such as 'nigiri' or 'maki-roll';
 * `variant` follows the rules lane (nigiri 1/2/3, maki 1-3, uramaki 3-5, onigiri 0-3, fruit 0-5).
 * Unknown keys return a generic rice ball so the table never shows a hole.
 */
export function createFood(type: string, variant?: number, options: FoodOptions = {}): THREE.Group {
  const source = template(type, variant, options);
  const copy = cloneFoodObject(source) as THREE.Group;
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
    box = measureBounds(source);
    bounds.set(source.name, box);
  }
  return box;
}

/** compact() bakes every ordinary mesh into model coordinates. Only the rice grains have instance transforms. */
function measureBounds(source: THREE.Group): THREE.Box3 {
  const box = new THREE.Box3();
  const matrix = new THREE.Matrix4();
  const point = new THREE.Vector3();
  for (const mesh of source.children) {
    if (!(mesh instanceof THREE.Mesh)) continue;
    const geometry: THREE.BufferGeometry = mesh.geometry;
    if (!(mesh instanceof THREE.InstancedMesh)) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      if (geometry.boundingBox) box.union(geometry.boundingBox);
      continue;
    }
    // A transformed box would overestimate the rotated grains. Measure their actual vertices.
    const position = geometry.getAttribute('position');
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      matrix.premultiply(mesh.matrix);
      for (let v = 0; v < position.count; v++) {
        box.expandByPoint(point.fromBufferAttribute(position, v).applyMatrix4(matrix));
      }
    }
  }
  return box;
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

/** Where edge p-q crosses height y (p, q index xyz): push x, z. */
function cutEdge(xyz: Float32Array, p: number, q: number, y: number, out: number[]): void {
  const yp = xyz[p + 1]!, yq = xyz[q + 1]!;
  if ((yp < y) === (yq < y)) return;
  const t = (y - yp) / (yq - yp);
  const xp = xyz[p]!, zp = xyz[p + 2]!;
  out.push(xp + (xyz[q]! - xp) * t, zp + (xyz[q + 2]! - zp) * t);
}

/** Intersect triangles in model coordinates with the slice planes in [sliceStart, sliceEnd). */
function slicePartTriangles(
  xyz: Float32Array, indexArr: THREE.TypedArray | undefined, corners: number,
  sortedY: Float64Array, sortedIdx: Int32Array, sliceStart: number, sliceEnd: number,
  step: number, cuts: number[][],
): void {
  const rangeMinY = sortedY[sliceStart]!, rangeMaxY = sortedY[sliceEnd - 1]!;
  for (let i = 0; i + 2 < corners; i += 3) {
    const a = 3 * (indexArr ? indexArr[i]! : i);
    const b = 3 * (indexArr ? indexArr[i + 1]! : i + 1);
    const c = 3 * (indexArr ? indexArr[i + 2]! : i + 2);
    const ya = xyz[a + 1]!, yb = xyz[b + 1]!, yc = xyz[c + 1]!;
    let lo = ya < yb ? ya : yb;
    if (yc < lo) lo = yc;
    let hi = ya > yb ? ya : yb;
    if (yc > hi) hi = yc;
    if (lo === hi || hi < rangeMinY || lo > rangeMaxY) continue;
    let first = sliceStart, last = sliceEnd;
    while (first < last) {
      const mid = (first + last) >> 1;
      if (sortedY[mid]! < lo) first = mid + 1;
      else last = mid;
    }
    for (let h = first; h < sliceEnd; h++) {
      const py = sortedY[h]!;
      if (py > hi) break;
      const out = cuts[sortedIdx[h]!]!;
      const from = out.length;
      cutEdge(xyz, a, b, py, out);
      cutEdge(xyz, b, c, py, out);
      cutEdge(xyz, c, a, py, out);
      if (out.length - from !== 4) continue;
      const x0 = out[from]!, z0 = out[from + 1]!, x1 = out[from + 2]!, z1 = out[from + 3]!;
      const parts = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / step);
      for (let s = 1; s < parts; s++) out.push(x0 + ((x1 - x0) * s) / parts, z0 + ((z1 - z0) * s) / parts);
    }
  }
}

function sliceModel(source: THREE.Group, box: Readonly<THREE.Box3>, ats: readonly number[]): FoodOutline[] {
  const nSlices = ats.length;
  if (nSlices === 0) return [];
  const ys = new Float64Array(nSlices);
  // Heights in ascending order in flat arrays, so each triangle only visits the planes within its own height range.
  const sortedY = new Float64Array(nSlices);
  const sortedIdx = new Int32Array(nSlices);
  const boxMinY = box.min.y, boxSpanY = box.max.y - boxMinY;
  for (let j = 0; j < nSlices; j++) {
    const y = boxMinY + ats[j]! * boxSpanY;
    ys[j] = y;
    let pos = j;
    while (pos > 0 && sortedY[pos - 1]! > y) {
      sortedY[pos] = sortedY[pos - 1]!;
      sortedIdx[pos] = sortedIdx[pos - 1]!;
      pos--;
    }
    sortedY[pos] = y;
    sortedIdx[pos] = j;
  }
  const minSliceY = sortedY[0]!, maxSliceY = sortedY[nSlices - 1]!;
  // Cut segments are sampled this finely, so a long straight edge lands in every sector it crosses.
  const step = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 256;
  const cuts: number[][] = Array.from({ length: nSlices }, () => []);
  const matrix = new THREE.Matrix4();
  const center = new THREE.Vector3(), half = new THREE.Vector3();
  let transformed = new Float32Array(0);
  for (const mesh of source.children) {
    if (!(mesh instanceof THREE.Mesh)) continue;
    const geometry: THREE.BufferGeometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (!box || box.isEmpty()) continue;
    // compact() outputs packed Float32 positions for both merged surfaces and grain spheres.
    const position = geometry.getAttribute('position');
    const src = position.array;
    if (!(src instanceof Float32Array)) throw new Error('Food positions must be packed floats');
    const index = geometry.index?.array;
    const corners = index?.length ?? position.count;
    const instances = mesh instanceof THREE.InstancedMesh ? mesh : null;
    if (instances) {
      box.getCenter(center);
      box.getSize(half).multiplyScalar(0.5);
    }
    for (let k = 0; k < (instances?.count ?? 1); k++) {
      let lo = box.min.y, hi = box.max.y;
      if (instances) {
        instances.getMatrixAt(k, matrix);
        matrix.premultiply(instances.matrix);
        const e = matrix.elements;
        const y = e[1] * center.x + e[5] * center.y + e[9] * center.z + e[13];
        const radius = Math.abs(e[1]) * half.x + Math.abs(e[5]) * half.y + Math.abs(e[9]) * half.z;
        lo = y - radius;
        hi = y + radius;
      }
      lo -= 1e-6;
      hi += 1e-6;
      if (hi < minSliceY || lo > maxSliceY) continue;
      let start = 0, end = nSlices;
      while (start < end) {
        const mid = (start + end) >> 1;
        if (sortedY[mid] < lo) start = mid + 1;
        else end = mid;
      }
      // A grain can sit entirely in the gap between two planes.
      while (end < nSlices && sortedY[end] <= hi) end++;
      if (start === end) continue;
      if (instances) {
        if (transformed.length < src.length) transformed = new Float32Array(src.length);
        const e = matrix.elements;
        for (let i = 0; i < src.length; i += 3) {
          const x = src[i], y = src[i + 1], z = src[i + 2];
          transformed[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
          transformed[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
          transformed[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        }
      }
      slicePartTriangles(instances ? transformed : src, index, corners, sortedY, sortedIdx, start, end, step, cuts);
    }
  }
  return cuts.map((pts, j) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      const x = pts[i]!, z = pts[i + 1]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const empty = pts.length === 0;
    const cx = empty ? (box.min.x + box.max.x) / 2 : (minX + maxX) / 2, cz = empty ? (box.min.z + box.max.z) / 2 : (minZ + maxZ) / 2;
    const radius = new Float32Array(OUTLINE_STEPS).fill(-1), nearest = new Float32Array(OUTLINE_STEPS).fill(Infinity);
    const points = new Float32Array(OUTLINE_STEPS * 2).fill(NaN), inner = new Float32Array(OUTLINE_STEPS * 2).fill(NaN);
    for (let i = 0; i < pts.length; i += 2) {
      const x = pts[i]!, z = pts[i + 1]!;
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
    return { x: cx, z: cz, y: ys[j]!, radius: filled, points, inner };
  });
}

/** Detach a food clone from the scene graph. Shared geometry and instanced grain matrices stay cached on the template. */
export function releaseFood(food: THREE.Object3D): void {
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
