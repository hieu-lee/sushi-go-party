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

function expandPartBounds(
  position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  posArr: THREE.TypedArray | null,
  vCount: number,
  m0: number, m1: number, m2: number,
  m4: number, m5: number, m6: number,
  m8: number, m9: number, m10: number,
  m12: number, m13: number, m14: number,
  boundsOut: Float64Array,
): void {
  let minX = boundsOut[0]!, minY = boundsOut[1]!, minZ = boundsOut[2]!;
  let maxX = boundsOut[3]!, maxY = boundsOut[4]!, maxZ = boundsOut[5]!;
  if (posArr) {
    const len = vCount * 3;
    for (let i = 0; i < len; i += 3) {
      const vx = posArr[i]!, vy = posArr[i + 1]!, vz = posArr[i + 2]!;
      const x = m0 * vx + m4 * vy + m8 * vz + m12;
      const y = m1 * vx + m5 * vy + m9 * vz + m13;
      const z = m2 * vx + m6 * vy + m10 * vz + m14;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  } else {
    for (let i = 0; i < vCount; i++) {
      const vx = position.getX(i), vy = position.getY(i), vz = position.getZ(i);
      const x = m0 * vx + m4 * vy + m8 * vz + m12;
      const y = m1 * vx + m5 * vy + m9 * vz + m13;
      const z = m2 * vx + m6 * vy + m10 * vz + m14;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  }
  boundsOut[0] = minX; boundsOut[1] = minY; boundsOut[2] = minZ;
  boundsOut[3] = maxX; boundsOut[4] = maxY; boundsOut[5] = maxZ;
}

const scratchBounds = new Float64Array(6);

/** Exact model-space AABB over every vertex of every mesh and instanced mesh in `source`. */
function measureBounds(source: THREE.Group): THREE.Box3 {
  scratchBounds[0] = Infinity; scratchBounds[1] = Infinity; scratchBounds[2] = Infinity;
  scratchBounds[3] = -Infinity; scratchBounds[4] = -Infinity; scratchBounds[5] = -Infinity;
  source.updateMatrixWorld(true);
  source.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const position = object.geometry.getAttribute('position');
    if (!position || position.count === 0) return;
    const vCount = position.count;
    const flatPos = position instanceof THREE.BufferAttribute && position.itemSize === 3 && !position.normalized;
    const posArr = flatPos ? position.array : null;
    const we = object.matrixWorld.elements;
    const w0 = we[0]!, w1 = we[1]!, w2 = we[2]!;
    const w4 = we[4]!, w5 = we[5]!, w6 = we[6]!;
    const w8 = we[8]!, w9 = we[9]!, w10 = we[10]!;
    const w12 = we[12]!, w13 = we[13]!, w14 = we[14]!;

    if (object instanceof THREE.InstancedMesh) {
      const im = object.instanceMatrix.array;
      const count = object.count;
      for (let k = 0; k < count; k++) {
        const o = k * 16;
        const i0 = im[o]!, i1 = im[o + 1]!, i2 = im[o + 2]!;
        const i4 = im[o + 4]!, i5 = im[o + 5]!, i6 = im[o + 6]!;
        const i8 = im[o + 8]!, i9 = im[o + 9]!, i10 = im[o + 10]!;
        const i12 = im[o + 12]!, i13 = im[o + 13]!, i14 = im[o + 14]!;
        expandPartBounds(
          position, posArr, vCount,
          w0 * i0 + w4 * i1 + w8 * i2,
          w1 * i0 + w5 * i1 + w9 * i2,
          w2 * i0 + w6 * i1 + w10 * i2,
          w0 * i4 + w4 * i5 + w8 * i6,
          w1 * i4 + w5 * i5 + w9 * i6,
          w2 * i4 + w6 * i5 + w10 * i6,
          w0 * i8 + w4 * i9 + w8 * i10,
          w1 * i8 + w5 * i9 + w9 * i10,
          w2 * i8 + w6 * i9 + w10 * i10,
          w0 * i12 + w4 * i13 + w8 * i14 + w12,
          w1 * i12 + w5 * i13 + w9 * i14 + w13,
          w2 * i12 + w6 * i13 + w10 * i14 + w14,
          scratchBounds,
        );
      }
    } else {
      expandPartBounds(position, posArr, vCount, w0, w1, w2, w4, w5, w6, w8, w9, w10, w12, w13, w14, scratchBounds);
    }
  });
  return new THREE.Box3(
    new THREE.Vector3(scratchBounds[0]!, scratchBounds[1]!, scratchBounds[2]!),
    new THREE.Vector3(scratchBounds[3]!, scratchBounds[4]!, scratchBounds[5]!),
  );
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

/** Transform vertices of one mesh/instance and intersect its triangles with slice planes `[sliceStart, sliceEnd)`. */
function slicePartTriangles(
  position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  posArr: THREE.TypedArray | null,
  vCount: number,
  indexArr: THREE.TypedArray | null,
  corners: number,
  xyz: Float32Array,
  m0: number, m1: number, m2: number,
  m4: number, m5: number, m6: number,
  m8: number, m9: number, m10: number,
  m12: number, m13: number, m14: number,
  sortedY: Float64Array,
  sortedIdx: Int32Array,
  sliceStart: number,
  sliceEnd: number,
  step: number,
  cuts: number[][],
): void {
  if (posArr) {
    const len = vCount * 3;
    for (let i = 0; i < len; i += 3) {
      const vx = posArr[i]!, vy = posArr[i + 1]!, vz = posArr[i + 2]!;
      xyz[i] = m0 * vx + m4 * vy + m8 * vz + m12;
      xyz[i + 1] = m1 * vx + m5 * vy + m9 * vz + m13;
      xyz[i + 2] = m2 * vx + m6 * vy + m10 * vz + m14;
    }
  } else {
    for (let i = 0, o = 0; i < vCount; i++, o += 3) {
      const vx = position.getX(i), vy = position.getY(i), vz = position.getZ(i);
      xyz[o] = m0 * vx + m4 * vy + m8 * vz + m12;
      xyz[o + 1] = m1 * vx + m5 * vy + m9 * vz + m13;
      xyz[o + 2] = m2 * vx + m6 * vy + m10 * vz + m14;
    }
  }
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
  let xyz = new Float32Array(0);

  source.updateMatrixWorld(true);
  source.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const geometry: THREE.BufferGeometry = object.geometry;
    const position = geometry.getAttribute('position');
    if (!position || position.count === 0) return;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const bb = geometry.boundingBox;
    if (!bb || bb.isEmpty()) return;
    const cx = (bb.min.x + bb.max.x) * 0.5;
    const cy = (bb.min.y + bb.max.y) * 0.5;
    const cz = (bb.min.z + bb.max.z) * 0.5;
    const hx = (bb.max.x - bb.min.x) * 0.5;
    const hy = (bb.max.y - bb.min.y) * 0.5;
    const hz = (bb.max.z - bb.min.z) * 0.5;

    const vCount = position.count;
    const flatPos = position instanceof THREE.BufferAttribute && position.itemSize === 3 && !position.normalized;
    const posArr = flatPos ? position.array : null;
    const index = geometry.getIndex();
    const indexArr = index ? index.array : null;
    const corners = index ? index.count : vCount;
    const we = object.matrixWorld.elements;
    const w0 = we[0]!, w1 = we[1]!, w2 = we[2]!;
    const w4 = we[4]!, w5 = we[5]!, w6 = we[6]!;
    const w8 = we[8]!, w9 = we[9]!, w10 = we[10]!;
    const w12 = we[12]!, w13 = we[13]!, w14 = we[14]!;

    if (object instanceof THREE.InstancedMesh) {
      const im = object.instanceMatrix.array;
      const count = object.count;
      for (let k = 0; k < count; k++) {
        const o = k * 16;
        const i0 = im[o]!, i1 = im[o + 1]!, i2 = im[o + 2]!;
        const i4 = im[o + 4]!, i5 = im[o + 5]!, i6 = im[o + 6]!;
        const i8 = im[o + 8]!, i9 = im[o + 9]!, i10 = im[o + 10]!;
        const i12 = im[o + 12]!, i13 = im[o + 13]!, i14 = im[o + 14]!;
        const m1 = w1 * i0 + w5 * i1 + w9 * i2;
        const m5 = w1 * i4 + w5 * i5 + w9 * i6;
        const m9 = w1 * i8 + w5 * i9 + w9 * i10;
        const m13 = w1 * i12 + w5 * i13 + w9 * i14 + w13;
        const centerY = m1 * cx + m5 * cy + m9 * cz + m13;
        const halfY = Math.abs(m1) * hx + Math.abs(m5) * hy + Math.abs(m9) * hz;
        const instMinY = centerY - halfY - 1e-6;
        const instMaxY = centerY + halfY + 1e-6;
        if (instMaxY < minSliceY || instMinY > maxSliceY) continue;
        // Skip instances that sit entirely in a gap between adjacent slice planes.
        let sStart = 0, sHi = nSlices;
        while (sStart < sHi) {
          const mid = (sStart + sHi) >> 1;
          if (sortedY[mid]! < instMinY) sStart = mid + 1;
          else sHi = mid;
        }
        if (sStart >= nSlices || sortedY[sStart]! > instMaxY) continue;
        let sEnd = sStart + 1;
        while (sEnd < nSlices && sortedY[sEnd]! <= instMaxY) sEnd++;
        if (xyz.length < vCount * 3) xyz = new Float32Array(vCount * 3);
        slicePartTriangles(
          position, posArr, vCount, indexArr, corners, xyz,
          w0 * i0 + w4 * i1 + w8 * i2,
          m1,
          w2 * i0 + w6 * i1 + w10 * i2,
          w0 * i4 + w4 * i5 + w8 * i6,
          m5,
          w2 * i4 + w6 * i5 + w10 * i6,
          w0 * i8 + w4 * i9 + w8 * i10,
          m9,
          w2 * i8 + w6 * i9 + w10 * i10,
          w0 * i12 + w4 * i13 + w8 * i14 + w12,
          m13,
          w2 * i12 + w6 * i13 + w10 * i14 + w14,
          sortedY, sortedIdx, sStart, sEnd, step, cuts,
        );
      }
    } else {
      const centerY = w1 * cx + w5 * cy + w9 * cz + w13;
      const halfY = Math.abs(w1) * hx + Math.abs(w5) * hy + Math.abs(w9) * hz;
      const meshMinY = centerY - halfY - 1e-6;
      const meshMaxY = centerY + halfY + 1e-6;
      if (meshMaxY < minSliceY || meshMinY > maxSliceY) return;
      let sStart = 0, sHi = nSlices;
      while (sStart < sHi) {
        const mid = (sStart + sHi) >> 1;
        if (sortedY[mid]! < meshMinY) sStart = mid + 1;
        else sHi = mid;
      }
      if (sStart >= nSlices || sortedY[sStart]! > meshMaxY) return;
      let sEnd = sStart + 1;
      while (sEnd < nSlices && sortedY[sEnd]! <= meshMaxY) sEnd++;
      if (xyz.length < vCount * 3) xyz = new Float32Array(vCount * 3);
      slicePartTriangles(
        position, posArr, vCount, indexArr, corners, xyz,
        w0, w1, w2, w4, w5, w6, w8, w9, w10, w12, w13, w14,
        sortedY, sortedIdx, sStart, sEnd, step, cuts,
      );
    }
  });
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
