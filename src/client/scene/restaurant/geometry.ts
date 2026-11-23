/**
 * Shared world constants, stadium/ring geometry math, procedural helpers, and static mesh batching
 * for the kaiten sushi restaurant.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { weldVertices } from '../weld';

// World constants

export const BELT_HALF = 2.7; // half length of the straight sections (x)
export const BELT_R = 3.3; // centre-line radius of the curved ends
export const BELT_W = 2.2; // belt width
export const BELT_Y = 0.0; // belt slat top
export const COUNTER_Y = 0.12; // counter top
const COUNTER_DEPTH = 2.35; // counter width outside the belt
export const PERIMETER = 4 * BELT_HALF + 2 * Math.PI * BELT_R;
/** Offset of the guest counter's inner edge from the belt centre line (outer edge of the belt rail). */
export const COUNTER_INNER = BELT_W / 2 + 0.14;
/** Offset of the guest counter's outer (front) edge from the belt centre line. */
export const COUNTER_OUTER = COUNTER_INNER + COUNTER_DEPTH;
export const FLOOR_Y = -1.6;
export const BACK_Z = -12;
/** The wall behind the guests (front of house). */
export const FRONT_Z = 17;
/** Underside of the ceiling boards. */
export const CEILING_Y = 7.45;
export const ISLAND_TOP = COUNTER_Y + 0.02;
export const PALETTE = { emerald: '#1f5e4f', ivory: '#f5eedd', coral: '#d9603f', cream: '#efe4cc' } as const;

export type PaperColor = typeof PALETTE.ivory | typeof PALETTE.coral;
/** Lantern positions (x, y, z, paper). Those in SHADOW_LANTERNS and FILL_LANTERNS carry real lights. */
export const LANTERNS: readonly (readonly [number, number, number, PaperColor])[] = [
  [-4.6, 3.3, -0.8, PALETTE.coral], [0, 3.55, -2.2, PALETTE.ivory], [4.6, 3.3, -0.8, PALETTE.coral],
  [-7.2, 3.9, -6.5, PALETTE.ivory], [7.2, 3.9, -6.5, PALETTE.ivory], [-2.5, 4.1, -7.4, PALETTE.coral], [2.5, 4.1, -7.4, PALETTE.coral],
  [-7.4, 3.6, 3.2, PALETTE.coral], [7.4, 3.6, 3.2, PALETTE.coral],
];

/** Lanterns behind the guests, over the front of house: the same glowing, swaying paper and fill light as LANTERNS. */
const FRONT_LANTERNS: readonly (readonly [number, number, number, PaperColor])[] = [
  [-9.4, 3.9, FRONT_Z - 3.6, PALETTE.ivory], [10.4, 3.9, FRONT_Z - 2.85, PALETTE.ivory],
  [4.85, 4.5, FRONT_Z - 2.6, PALETTE.coral], [-4.85, 4.5, FRONT_Z - 2.6, PALETTE.coral],
];
/** Every lantern; SHADOW_LANTERNS and FILL_LANTERNS index into it (the front four follow the table's nine). */
export const ALL_LANTERNS = [...LANTERNS, ...FRONT_LANTERNS];

// Small helpers

export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function canvasTex(width: number, height: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, srgb = true): THREE.CanvasTexture {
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

/** Stadium outline offset from the belt centre line, as points in (x, -z) shape coordinates. */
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
export function stadiumRing(inner: number, outer: number, top: number, depth: number, bevel = 0.03): THREE.BufferGeometry {
  const shape = new THREE.Shape(stadium(outer));
  if (inner > -BELT_R) shape.holes.push(new THREE.Path(stadium(inner).reverse()));
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 8 });
  g.rotateX(Math.PI / 2);
  g.translate(0, top - (bevel > 0 ? bevel : 0), 0);
  return g;
}

interface RingPoint {
  x: number;
  z: number;
  /** Outward unit normal. */
  nx: number;
  nz: number;
}

export const ringLength = (offset: number): number => 4 * BELT_HALF + 2 * Math.PI * (BELT_R + offset);

/** Point at arc length `s` on the stadium offset by `offset` (s = 0 at the near-left end of the near straight). */
export function ringAt(sIn: number, offset: number): RingPoint {
  const r = BELT_R + offset;
  const straight = 2 * BELT_HALF;
  const arc = Math.PI * r;
  const total = 2 * straight + 2 * arc;
  let s = ((sIn % total) + total) % total;
  if (s < straight) return { x: -BELT_HALF + s, z: r, nx: 0, nz: 1 };
  s -= straight;
  if (s < arc) {
    const a = s / r;
    return { x: BELT_HALF + Math.sin(a) * r, z: Math.cos(a) * r, nx: Math.sin(a), nz: Math.cos(a) };
  }
  s -= arc;
  if (s < straight) return { x: BELT_HALF - s, z: -r, nx: 0, nz: -1 };
  s -= straight;
  const a = s / r;
  return { x: -BELT_HALF - Math.sin(a) * r, z: -Math.cos(a) * r, nx: -Math.sin(a), nz: -Math.cos(a) };
}

export const smoothstep = (e0: number, e1: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

const tmpEuler = new THREE.Euler();
const tmpQuat = new THREE.Quaternion();

/** Compose a transform: position, Euler rotation (XYZ), scale (uniform or per axis). */
export function tf(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): THREE.Matrix4 {
  tmpQuat.setFromEuler(tmpEuler.set(rx, ry, rz));
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), tmpQuat, new THREE.Vector3(sx, sy, sz));
}

/** Merge `parts` into one geometry and dispose them (null if the merge fails). */
export function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  const merged = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());
  return merged;
}

export const lathe = (profile: readonly (readonly [number, number])[], segments = 32): THREE.LatheGeometry =>
  new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments);

/** Smooth over the duplicate vertices at a full lathe's texture seam. */
export function recomputeLatheNormals(geometry: THREE.LatheGeometry): void {
  geometry.computeVertexNormals();
  const normals = geometry.getAttribute('normal');
  const rows = geometry.parameters.points.length;
  const seam = normals.count - rows;
  const normal = new THREE.Vector3(), last = new THREE.Vector3();
  for (let i = 0; i < rows; i++) {
    normal.fromBufferAttribute(normals, i).add(last.fromBufferAttribute(normals, seam + i)).normalize();
    normals.setXYZ(i, normal.x, normal.y, normal.z);
    normals.setXYZ(seam + i, normal.x, normal.y, normal.z);
  }
}

export const box = (w: number, h: number, d: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d);
export const rbox = (w: number, h: number, d: number, r = 0.02): THREE.BufferGeometry => new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2, h / 2, d / 2));

// Static batching

export type Axis = 0 | 1 | 2;

export interface BatchOptions {
  /** Recompute UVs as world-space box projection: `scale` world units per texture tile, wood grain along `grain`. */
  uv?: { scale: number; grain: Axis };
  cast?: boolean;
  receive?: boolean;
}

interface Piece {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  matrix: THREE.Matrix4;
  options: BatchOptions;
}

export function worldUv(g: THREE.BufferGeometry, scale: number, grain: Axis): void {
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const count = p.count;
  const uv = new Float32Array(count * 2);
  const flat =
    p instanceof THREE.BufferAttribute && p.itemSize === 3 && !p.normalized &&
    n instanceof THREE.BufferAttribute && n.itemSize === 3 && !n.normalized;
  const pArr = flat ? p.array : null;
  const nArr = flat ? n.array : null;
  for (let i = 0, o = 0, uo = 0; i < count; i++, o += 3, uo += 2) {
    let px: number, py: number, pz: number, nx: number, ny: number, nz: number;
    if (pArr && nArr) {
      px = pArr[o]!; py = pArr[o + 1]!; pz = pArr[o + 2]!;
      nx = nArr[o]!; ny = nArr[o + 1]!; nz = nArr[o + 2]!;
    } else {
      px = p.getX(i); py = p.getY(i); pz = p.getZ(i);
      nx = n.getX(i); ny = n.getY(i); nz = n.getZ(i);
    }
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    const d = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
    let u: number, v: number;
    if (grain === 0) {
      if (d === 0) { u = py; v = pz; }
      else if (d === 1) { u = px; v = pz; }
      else { u = px; v = py; }
    } else if (grain === 1) {
      if (d === 0) { u = py; v = pz; }
      else if (d === 1) { u = pz; v = px; }
      else { u = py; v = px; }
    } else {
      if (d === 0) { u = pz; v = py; }
      else if (d === 1) { u = pz; v = px; }
      else { u = px; v = py; }
    }
    uv[uo] = u / scale;
    uv[uo + 1] = v / scale;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/**
 * Collects static set pieces and merges them into one mesh per material and shadow flags, its repeated vertices
 * shared (see weldVertices). The batch owns every geometry passed to `add` and disposes it in `flush`.
 */
export class Batch {
  private readonly pieces: Piece[] = [];

  /** `castDefault`: whether pieces cast shadows unless their options say otherwise (room shells do not). */
  constructor(private readonly castDefault = true) {}

  add(geometry: THREE.BufferGeometry, material: THREE.Material, matrix: THREE.Matrix4 = new THREE.Matrix4(), options: BatchOptions = {}): void {
    this.pieces.push({ geometry, material, matrix, options });
  }

  flush(parent: THREE.Object3D): void {
    const groups = new Map<string, { material: THREE.Material; cast: boolean; receive: boolean; geos: THREE.BufferGeometry[] }>();
    for (const piece of this.pieces) {
      const cast = piece.options.cast ?? this.castDefault;
      const receive = piece.options.receive ?? true;
      const key = `${piece.material.uuid}:${cast}:${receive}`;
      let group = groups.get(key);
      if (!group) {
        group = { material: piece.material, cast, receive, geos: [] };
        groups.set(key, group);
      }
      group.geos.push(prepare(piece));
    }
    for (const group of groups.values()) {
      const merged = mergeGeometries(group.geos);
      group.geos.forEach((g) => g.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(weldVertices(merged), group.material);
      mesh.castShadow = group.cast;
      mesh.receiveShadow = group.receive;
      parent.add(mesh);
    }
    for (const g of new Set(this.pieces.map((p) => p.geometry))) g.dispose();
    this.pieces.length = 0;
  }
}

/**
 * A piece in world space with the attributes its batch shares. It keeps its index (the batch is welded after merging),
 * except a piece without normals: it is split into triangle corners first, so the normals computed here stay flat.
 */
function prepare(piece: Piece): THREE.BufferGeometry {
  const source = piece.geometry;
  // A plain copy: clone() would first build a default shape of the source's class, only to overwrite it.
  const g = source.index && !source.getAttribute('normal') ? source.toNonIndexed() : new THREE.BufferGeometry().copy(source);
  // Bounds are not merged: applyMatrix4 need not recompute copied ones.
  g.boundingBox = null;
  g.boundingSphere = null;
  for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(name)) g.deleteAttribute(name);
  g.morphAttributes = {};
  g.clearGroups();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  g.applyMatrix4(piece.matrix);
  const count = g.getAttribute('position').count;
  if (piece.options.uv) worldUv(g, piece.options.uv.scale, piece.options.uv.grain);
  else if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  const wantsColor = piece.material instanceof THREE.MeshStandardMaterial && piece.material.vertexColors;
  if (wantsColor && !g.getAttribute('color')) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3));
  if (!wantsColor && g.getAttribute('color')) g.deleteAttribute('color');
  // mergeGeometries joins indexed pieces only with indexed ones.
  if (!g.index) {
    const index = new Uint32Array(count);
    for (let i = 0; i < count; i++) index[i] = i;
    g.setIndex(new THREE.BufferAttribute(index, 1));
  }
  return g;
}


export function paintGeometry(g: THREE.BufferGeometry, fn: (x: number, y: number, z: number, out: THREE.Color) => void): void {
  const p = g.getAttribute('position');
  const count = p.count;
  const colors = new Float32Array(count * 3);
  const c = new THREE.Color();
  if (p instanceof THREE.BufferAttribute && p.itemSize === 3 && !p.normalized) {
    const arr = p.array;
    for (let i = 0, o = 0; i < count; i++, o += 3) {
      fn(arr[o]!, arr[o + 1]!, arr[o + 2]!, c);
      colors[o] = c.r;
      colors[o + 1] = c.g;
      colors[o + 2] = c.b;
    }
  } else {
    for (let i = 0, o = 0; i < count; i++, o += 3) {
      fn(p.getX(i), p.getY(i), p.getZ(i), c);
      colors[o] = c.r;
      colors[o + 1] = c.g;
      colors[o + 2] = c.b;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

