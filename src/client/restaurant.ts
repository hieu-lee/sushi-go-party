/**
 * Restaurant set dressing for the seated kaiten scene (`scene.ts` owns gameplay, animation and picking).
 *
 * - World constants and the stadium (oval) geometry shared with the belt logic.
 * - Body-form ceramics: stylised reclining adult figures in glazed ceramic, meshed from signed distance fields with
 *   naive surface nets. Serving plateaus are exact planes, so dishes always rest on a flat glazed surface.
 * - A static batcher that merges set pieces per material (few draw calls for a richly detailed room).
 * - `RestaurantKit` caches and owns every set-dressing geometry, material and texture; `dispose()` frees them.
 * - Builders for the warm environment map, lights, layered architecture, counter, belt channel and chef island.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Quality } from './post';

/* ------------------------------------------------------------------------------------------------
 * World constants
 * ---------------------------------------------------------------------------------------------- */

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
const FLOOR_Y = -1.6;
const BACK_Z = -12;
/** The wall behind the guests (front of house). */
export const FRONT_Z = 17;
/** Underside of the ceiling boards. */
export const CEILING_Y = 7.45;
const ISLAND_TOP = COUNTER_Y + 0.02;
export const PALETTE = { emerald: '#1f5e4f', ivory: '#f5eedd', coral: '#d9603f', wood: '#d9b48a', cream: '#efe4cc' } as const;

/** Lantern positions (x, y, z, glaze). Those in SHADOW_LANTERNS and FILL_LANTERNS carry real lights. */
const LANTERNS: readonly (readonly [number, number, number, string])[] = [
  [-4.6, 3.3, -0.8, PALETTE.coral], [0, 3.55, -2.2, PALETTE.ivory], [4.6, 3.3, -0.8, PALETTE.coral],
  [-7.2, 3.9, -6.5, PALETTE.ivory], [7.2, 3.9, -6.5, PALETTE.ivory], [-2.5, 4.1, -7.4, PALETTE.coral], [2.5, 4.1, -7.4, PALETTE.coral],
  [-7.4, 3.6, 3.2, PALETTE.coral], [7.4, 3.6, 3.2, PALETTE.coral],
];

/* ------------------------------------------------------------------------------------------------
 * Small helpers
 * ---------------------------------------------------------------------------------------------- */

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

export function woodGrain(base: string, dark: string, light: string, seed: number, planks = 0): (ctx: CanvasRenderingContext2D, w: number, h: number) => void {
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

export function seigaiha(ctx: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, r: number, ink: string, paper: string): void {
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
function stadiumRing(inner: number, outer: number, top: number, depth: number, bevel = 0.03): THREE.BufferGeometry {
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

const ringLength = (offset: number): number => 4 * BELT_HALF + 2 * Math.PI * (BELT_R + offset);

/** Point at arc length `s` on the stadium offset by `offset` (s = 0 at the near-left end of the near straight). */
function ringAt(sIn: number, offset: number): RingPoint {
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

const smoothstep = (e0: number, e1: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

const tmpEuler = new THREE.Euler();
const tmpQuat = new THREE.Quaternion();

/** Compose a transform: position, Euler rotation (XYZ), scale (uniform or per axis). */
function tf(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): THREE.Matrix4 {
  tmpQuat.setFromEuler(tmpEuler.set(rx, ry, rz));
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), tmpQuat, new THREE.Vector3(sx, sy, sz));
}

const lathe = (profile: readonly (readonly [number, number])[], segments = 32): THREE.LatheGeometry =>
  new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments);

/* ------------------------------------------------------------------------------------------------
 * Signed distance sculpting (naive surface nets)
 * ---------------------------------------------------------------------------------------------- */

type Vec3 = readonly [number, number, number];
type Field = (x: number, y: number, z: number) => number;
/** Vertex glaze: write a linear-space colour for a surface point with unit normal (nx, ny, nz). */
type Paint = (x: number, y: number, z: number, nx: number, ny: number, nz: number, out: THREE.Color) => void;

interface Bounds {
  readonly lo: Vec3;
  readonly hi: Vec3;
}

/** Sculpting primitives with conservative bounds (used to skip far parts when blending). Data, not closures, so the
 * blend loop stays monomorphic. */
type Part =
  | (Bounds & { readonly kind: 'capsule'; readonly a: Vec3; readonly d: Vec3; readonly dd: number; readonly ra: number; readonly rb: number })
  | (Bounds & { readonly kind: 'ellipsoid'; readonly c: Vec3; readonly r: Vec3; readonly cy: number; readonly sy: number; readonly cp: number; readonly sp: number })
  | (Bounds & { readonly kind: 'field'; readonly f: Field });

function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

const smax = (a: number, b: number, k: number): number => -smin(-a, -b, k);

/** Tapered capsule (round cone approximation) from a (radius ra) to b (radius rb). */
function capsule(a: Vec3, b: Vec3, ra: number, rb = ra): Part {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const r = Math.max(ra, rb);
  return {
    kind: 'capsule', a, d, dd: Math.max(1e-9, d[0] * d[0] + d[1] * d[1] + d[2] * d[2]), ra, rb,
    lo: [Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.min(a[2], b[2]) - r],
    hi: [Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r, Math.max(a[2], b[2]) + r],
  };
}

/** Ellipsoid (bound approximation) at c with radii r, rotated by pitch `rotX` then yaw `rotY`. */
function ellipsoid(c: Vec3, r: Vec3, rotX = 0, rotY = 0): Part {
  const m = Math.max(r[0], r[1], r[2]);
  return {
    kind: 'ellipsoid', c, r, cy: Math.cos(rotY), sy: Math.sin(rotY), cp: Math.cos(rotX), sp: Math.sin(rotX),
    lo: [c[0] - m, c[1] - m, c[2] - m],
    hi: [c[0] + m, c[1] + m, c[2] + m],
  };
}

const fieldPart = (f: Field, lo: Vec3, hi: Vec3): Part => ({ kind: 'field', f, lo, hi });

function evalPart(p: Part, x: number, y: number, z: number): number {
  switch (p.kind) {
    case 'capsule': {
      const px = x - p.a[0], py = y - p.a[1], pz = z - p.a[2];
      const h = Math.min(1, Math.max(0, (px * p.d[0] + py * p.d[1] + pz * p.d[2]) / p.dd));
      const dx = px - p.d[0] * h, dy = py - p.d[1] * h, dz = pz - p.d[2] * h;
      return Math.sqrt(dx * dx + dy * dy + dz * dz) - (p.ra + (p.rb - p.ra) * h);
    }
    case 'ellipsoid': {
      const px = x - p.c[0], py = y - p.c[1], pz = z - p.c[2];
      const qx = p.cy * px - p.sy * pz;
      const qz = p.sy * px + p.cy * pz;
      const ax = qx / p.r[0], ay = (p.cp * py + p.sp * qz) / p.r[1], az = (-p.sp * py + p.cp * qz) / p.r[2];
      const k0 = Math.sqrt(ax * ax + ay * ay + az * az);
      const bx = ax / p.r[0], by = ay / p.r[1], bz = az / p.r[2];
      const k1 = Math.sqrt(bx * bx + by * by + bz * bz);
      return k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(p.r[0], p.r[1], p.r[2]);
    }
    case 'field':
      return p.f(x, y, z);
    default: {
      const exhaustive: never = p;
      return exhaustive;
    }
  }
}

/**
 * A sculpture: parts smooth-unioned with blend radius `k`, then `clip` applied to the distance (a flat foot, or a
 * hard-unioned feature that must not blend). `clip` is evaluated everywhere; parts only near their bounds.
 */
interface Sculpt {
  readonly parts: readonly Part[];
  readonly k: number;
  readonly clip: (d: number, x: number, y: number, z: number) => number;
}

const FAR = 1e3;

function evalSculpt(list: readonly Part[], s: Sculpt, x: number, y: number, z: number): number {
  let d = FAR;
  for (let i = 0; i < list.length; i++) {
    const part = list[i];
    if (!part) continue;
    const v = evalPart(part, x, y, z);
    d = i === 0 ? v : smin(d, v, s.k);
  }
  return s.clip(d, x, y, z);
}

/** Parts whose bounds come within `margin` of the box [lo, hi]. */
function partsNear(parts: readonly Part[], lo: Vec3, hi: Vec3, margin: number): Part[] {
  return parts.filter((p) => p.lo[0] <= hi[0] + margin && p.hi[0] >= lo[0] - margin && p.lo[1] <= hi[1] + margin && p.hi[1] >= lo[1] - margin && p.lo[2] <= hi[2] + margin && p.hi[2] >= lo[2] - margin);
}

/** Rounded vertical extrusion of a 2D plan field between y = 0 and y = h (flat top and bottom, edge radius r). */
function extrude(plan: (x: number, z: number) => number, h: number, r: number, footInset: number): Field {
  return (x, y, z) => {
    const d2 = plan(x, z) + footInset * smoothstep(h, 0, y);
    const qx = d2 + r;
    const qy = Math.abs(y - h / 2) - h / 2 + r;
    const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
    return Math.min(Math.max(qx, qy), 0) + Math.sqrt(ox * ox + oy * oy) - r;
  };
}

const EDGE_A = [0, 2, 4, 6, 0, 1, 4, 5, 0, 1, 2, 3];
const EDGE_B = [1, 3, 5, 7, 2, 3, 6, 7, 4, 5, 6, 7];
const BLOCK = 4;
/** Assumed bound on |grad field| for skipping far blocks (smooth blends and the foot taper stay below this). */
const LIPSCHITZ = 2;

/**
 * Mesh the zero set of `field` inside [lo, hi] with cells of size `cell` (naive surface nets). Blocks of nodes far from
 * the surface are filled from one sample. Each vertex takes one Newton step onto the surface and a field-gradient
 * normal; `paint` adds vertex colours.
 */
function meshField(sculpt: Sculpt, lo: Vec3, hi: Vec3, cell: Vec3, paint?: Paint): THREE.BufferGeometry {
  const [sx, sy, sz] = cell;
  const nx = Math.ceil((hi[0] - lo[0]) / sx) + 1;
  const ny = Math.ceil((hi[1] - lo[1]) / sy) + 1;
  const nz = Math.ceil((hi[2] - lo[2]) / sz) + 1;
  const nxy = nx * ny;
  const values = new Float32Array(nxy * nz);
  const half = (BLOCK - 1) / 2;
  const diag = Math.sqrt(sx * sx + sy * sy + sz * sz);
  const skip = LIPSCHITZ * (Math.sqrt((half * sx) ** 2 + (half * sy) ** 2 + (half * sz) ** 2) + Math.max(sx, sy, sz));
  // Each block blends only the parts near it: exact within a few cells of the surface, sign-correct everywhere.
  const margin = sculpt.k + 4 * diag;
  const bnx = Math.ceil(nx / BLOCK), bny = Math.ceil(ny / BLOCK);
  const blockParts: Part[][] = [];
  const blockOf = (i: number, j: number, k: number): Part[] => blockParts[Math.floor(i / BLOCK) + bnx * (Math.floor(j / BLOCK) + bny * Math.floor(k / BLOCK))] ?? [];
  for (let bk = 0; bk < nz; bk += BLOCK) {
    for (let bj = 0; bj < ny; bj += BLOCK) {
      for (let bi = 0; bi < nx; bi += BLOCK) {
        const k1 = Math.min(nz, bk + BLOCK), j1 = Math.min(ny, bj + BLOCK), i1 = Math.min(nx, bi + BLOCK);
        const list = partsNear(sculpt.parts, [lo[0] + bi * sx, lo[1] + bj * sy, lo[2] + bk * sz], [lo[0] + (i1 - 1) * sx, lo[1] + (j1 - 1) * sy, lo[2] + (k1 - 1) * sz], margin);
        blockParts.push(list);
        // Always evaluate (an empty list still applies `clip`, which may add hard-unioned features).
        const centre = evalSculpt(list, sculpt, lo[0] + (bi + half) * sx, lo[1] + (bj + half) * sy, lo[2] + (bk + half) * sz);
        const far = Math.abs(centre) > skip;
        for (let k = bk; k < k1; k++) {
          for (let j = bj; j < j1; j++) {
            const row = nx * j + nxy * k;
            for (let i = bi; i < i1; i++) values[row + i] = far ? centre : evalSculpt(list, sculpt, lo[0] + i * sx, lo[1] + j * sy, lo[2] + k * sz);
          }
        }
      }
    }
  }
  const cnx = nx - 1, cny = ny - 1, cnz = nz - 1;
  const cellVertex = new Int32Array(cnx * cny * cnz).fill(-1);
  const pos: number[] = [];
  const cellBlock: Part[][] = [];
  const corner = new Float32Array(8);
  const offsets = [0, 1, nx, nx + 1, nxy, nxy + 1, nxy + nx, nxy + nx + 1];
  for (let k = 0; k < cnz; k++) {
    for (let j = 0; j < cny; j++) {
      for (let i = 0; i < cnx; i++) {
        const base = i + nx * j + nxy * k;
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const v = values[base + (offsets[c] ?? 0)] ?? 1;
          corner[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let ax = 0, ay = 0, az = 0, n = 0;
        for (let e = 0; e < 12; e++) {
          const c0 = EDGE_A[e] ?? 0, c1 = EDGE_B[e] ?? 0;
          const v0 = corner[c0] ?? 0, v1 = corner[c1] ?? 0;
          if (v0 < 0 === v1 < 0) continue;
          const t = v0 / (v0 - v1);
          const x0 = c0 & 1, y0 = (c0 >> 1) & 1, z0 = (c0 >> 2) & 1;
          ax += x0 + ((c1 & 1) - x0) * t;
          ay += y0 + (((c1 >> 1) & 1) - y0) * t;
          az += z0 + (((c1 >> 2) & 1) - z0) * t;
          n++;
        }
        cellVertex[i + cnx * (j + cny * k)] = pos.length / 3;
        cellBlock.push(blockOf(i, j, k));
        pos.push(lo[0] + (i + ax / n) * sx, lo[1] + (j + ay / n) * sy, lo[2] + (k + az / n) * sz);
      }
    }
  }
  const count = pos.length / 3;
  const positions = new Float32Array(pos);
  const normals = new Float32Array(count * 3);
  const colors = paint ? new Float32Array(count * 3) : null;
  const e = Math.min(sx, sy, sz) * 0.35;
  const maxStep = Math.min(sx, sy, sz) * 0.35;
  const color = new THREE.Color();
  for (let v = 0; v < count; v++) {
    const o = v * 3;
    const list = cellBlock[v] ?? [];
    const field = (fx: number, fy: number, fz: number): number => evalSculpt(list, sculpt, fx, fy, fz);
    let x = positions[o] ?? 0, y = positions[o + 1] ?? 0, z = positions[o + 2] ?? 0;
    const gx = field(x + e, y, z) - field(x - e, y, z);
    const gy = field(x, y + e, z) - field(x, y - e, z);
    const gz = field(x, y, z + e) - field(x, y, z - e);
    const gl = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
    const f = field(x, y, z);
    const grad = gl / (2 * e);
    const step = Math.max(-maxStep, Math.min(maxStep, f / grad));
    x -= (gx / gl) * step;
    y -= (gy / gl) * step;
    z -= (gz / gl) * step;
    positions[o] = x;
    positions[o + 1] = y;
    positions[o + 2] = z;
    normals[o] = gx / gl;
    normals[o + 1] = gy / gl;
    normals[o + 2] = gz / gl;
    if (paint && colors) {
      paint(x, y, z, gx / gl, gy / gl, gz / gl, color);
      colors[o] = color.r;
      colors[o + 1] = color.g;
      colors[o + 2] = color.b;
    }
  }
  const index: number[] = [];
  const cellAt = (i: number, j: number, k: number): number => cellVertex[i + cnx * (j + cny * k)] ?? -1;
  const P = (i: number, c: number): number => positions[i * 3 + c] ?? 0;
  const N = (i: number, c: number): number => normals[i * 3 + c] ?? 0;
  /** Triangle (p, q, r) faces the same way as its vertex normals (not folded by the projection step). */
  const facesOut = (p: number, q: number, r: number): boolean => {
    const ux = P(q, 0) - P(p, 0), uy = P(q, 1) - P(p, 1), uz = P(q, 2) - P(p, 2);
    const vx = P(r, 0) - P(p, 0), vy = P(r, 1) - P(p, 1), vz = P(r, 2) - P(p, 2);
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    return fx * (N(p, 0) + N(q, 0) + N(r, 0)) + fy * (N(p, 1) + N(q, 1) + N(r, 1)) + fz * (N(p, 2) + N(q, 2) + N(r, 2)) > 0;
  };
  // The four cells around a grid edge are passed in an order whose winding faces +axis (checked per axis in the
  // calls below), so orientation comes from the grid topology alone: flip when the inside is on the +axis side.
  // Of the two diagonals, prefer one that leaves neither triangle folded, then the shorter one.
  const quad = (a: number, b: number, c: number, d: number, outwardPositive: boolean): void => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    const q = outwardPositive ? b : d, s = outwardPositive ? d : b;
    const d1x = P(a, 0) - P(c, 0), d1y = P(a, 1) - P(c, 1), d1z = P(a, 2) - P(c, 2);
    const d2x = P(q, 0) - P(s, 0), d2y = P(q, 1) - P(s, 1), d2z = P(q, 2) - P(s, 2);
    const splitAC = facesOut(a, q, c) && facesOut(a, c, s);
    const splitQS = facesOut(a, q, s) && facesOut(q, c, s);
    const shorterAC = d1x * d1x + d1y * d1y + d1z * d1z <= d2x * d2x + d2y * d2y + d2z * d2z;
    if (splitAC === splitQS ? shorterAC : splitAC) index.push(a, q, c, a, c, s);
    else index.push(a, q, s, q, c, s);
  };
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const node = i + nx * j + nxy * k;
        const inside = (values[node] ?? 1) < 0;
        // Cell orders: x edge (j,k),(j-1,k),(j-1,k-1),(j,k-1); y edge (i,k),(i,k-1),(i-1,k-1),(i-1,k);
        // z edge (i,j),(i-1,j),(i-1,j-1),(i,j-1). Each winds counter-clockwise seen from +axis.
        if (i < cnx && j > 0 && k > 0 && j < cny && k < cnz && inside !== (values[node + 1] ?? 1) < 0) {
          quad(cellAt(i, j, k), cellAt(i, j - 1, k), cellAt(i, j - 1, k - 1), cellAt(i, j, k - 1), inside);
        }
        if (j < cny && i > 0 && k > 0 && i < cnx && k < cnz && inside !== (values[node + nx] ?? 1) < 0) {
          quad(cellAt(i, j, k), cellAt(i, j, k - 1), cellAt(i - 1, j, k - 1), cellAt(i - 1, j, k), inside);
        }
        if (k < cnz && i > 0 && j > 0 && i < cnx && j < cny && inside !== (values[node + nxy] ?? 1) < 0) {
          quad(cellAt(i, j, k), cellAt(i - 1, j, k), cellAt(i - 1, j - 1, k), cellAt(i, j - 1, k), inside);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (colors) g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setIndex(index);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/**
 * Resize a platter mesh like a nine-slice: the plateau core scales, the rim, arms and hips translate with the edges,
 * and the head end (left of the plateau) keeps its shape. Normals are corrected for the core scaling.
 */
function stretchPlatter(master: THREE.BufferGeometry, from: PlatterSize, to: PlatterSize): THREE.BufferGeometry {
  const g = master.clone();
  const a0 = from.width / 2, b0 = from.depth / 2;
  const cx0 = a0 - 0.2, cx1 = to.width / 2 - 0.2, cz0 = b0 - 0.15, cz1 = to.depth / 2 - 0.15;
  const sx = cx1 / cx0, sz = cz1 / cz0;
  const remap = (v: number, c0: number, c1: number, scale: number): number => (v < -c0 ? v - (c1 - c0) : v > c0 ? v + (c1 - c0) : v * scale);
  // The head end blends from rigid (w = 0) to the stretched plateau (w = 1) over [w0, w1].
  const w0 = -a0 - 0.2, w1 = -a0;
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const t = Math.min(1, Math.max(0, (x - w0) / (w1 - w0)));
    const w = t * t * (3 - 2 * t);
    const dw = (6 * t * (1 - t)) / (w1 - w0);
    const zc = remap(z, cz0, cz1, sz);
    p.setXYZ(i, remap(x, cx0, cx1, sx), p.getY(i), z + (zc - z) * w);
    // Normals transform by the inverse transpose of the map's Jacobian (x scale, z scale and the x-z shear).
    const jx = Math.abs(x) < cx0 ? sx : 1;
    const jz = 1 + ((Math.abs(z) < cz0 ? sz : 1) - 1) * w;
    const jxz = (zc - z) * dw;
    const nx = n.getX(i), ny = n.getY(i), nz = n.getZ(i);
    const ux = nx / jx - (nz * jxz) / (jx * jz), uz = nz / jz;
    const len = Math.sqrt(ux * ux + ny * ny + uz * uz) || 1;
    n.setXYZ(i, ux / len, ny / len, uz / len);
  }
  p.needsUpdate = true;
  n.needsUpdate = true;
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/* ------------------------------------------------------------------------------------------------
 * Body-form ceramics
 * ---------------------------------------------------------------------------------------------- */

const GLAZE = {
  ivory: new THREE.Color('#f3ead6'),
  ivoryWarm: new THREE.Color('#efe0c4'),
  emerald: new THREE.Color('#1d5a4b'),
  emeraldPool: new THREE.Color('#123f35'),
  coral: new THREE.Color('#d9603f'),
  celadon: new THREE.Color('#b4cdbd'),
};

const gauss = (t: number): number => Math.exp(-t * t);

/** Emerald glaze pooled along the foot of a ceramic piece, with irregular drips, over the current colour in `out`. */
function dripGlaze(x: number, y: number, z: number, line: number, out: THREE.Color): void {
  const drip = line + 0.009 * Math.sin(x * 21 + z * 6) + 0.006 * Math.sin(x * 57 + z * 13 + 1.3) + 0.012 * Math.max(0, Math.sin(x * 9 - z * 4)) ** 6;
  const t = smoothstep(drip + 0.007, drip - 0.007, y);
  out.lerp(GLAZE.emerald, t);
  if (t > 0.5) out.lerp(GLAZE.emeraldPool, smoothstep(drip - 0.01, drip - 0.04, y) * 0.6);
}

export interface PlatterSize {
  /** Flat serving plateau (x by z) that the dish grid occupies. */
  width: number;
  depth: number;
}

/** Low-frequency glaze mottling so large glazed planes read as ceramic rather than flat paint. */
function mottle(x: number, z: number, out: THREE.Color): void {
  const n = Math.sin(x * 3.1 + Math.sin(z * 2.3) * 1.7) * Math.sin(z * 4.3 - x * 1.3) * 0.5 + 0.5;
  out.lerp(GLAZE.ivoryWarm, n * 0.55);
}

/** Emerald hair over the side of a head centred at `c` facing away from `dir`; the face stays ivory. Soft edge. */
function hairGlaze(x: number, y: number, z: number, c: Vec3, r: number, dir: Vec3, out: THREE.Color, color = GLAZE.emerald): void {
  const dx = x - c[0], dy = y - c[1], dz = z - c[2];
  if (dx * dx + dy * dy + dz * dz > r * r * 2.1) return;
  const t = (dx * dir[0] + dy * dir[1] + dz * dir[2]) / r + 0.12 * Math.sin(Math.atan2(dz, dx) * 3 + 1.3);
  out.lerp(color, smoothstep(-0.18, 0.22, t));
}

/** Soft glaze region: lerp towards `color` inside the ellipsoid (c, r), fading over its outer 30%. */
function glazeBlob(x: number, y: number, z: number, c: Vec3, r: Vec3, color: THREE.Color, out: THREE.Color): void {
  const d = Math.sqrt(((x - c[0]) / r[0]) ** 2 + ((y - c[1]) / r[1]) ** 2 + ((z - c[2]) / r[2]) ** 2);
  if (d < 1.3) out.lerp(color, smoothstep(1.3, 0.9, d));
}

/** Wrist bangle: a short coral band across a forearm at `w` (forearm runs along x). */
function bangle(x: number, y: number, z: number, w: Vec3, out: THREE.Color): void {
  if (Math.abs(x - w[0]) < 0.03 && Math.hypot(y - w[1], z - w[2]) < 0.12) out.copy(GLAZE.coral);
}

/**
 * Reclining figure platter: a flat glazed serving plateau (top at `height`) whose outline swells into shoulders, waist
 * and hips. With `head` (the own plate), the head rests on its side on a bed of hair beyond the left (-x) end and the
 * near (+z) side carries the shoulder, arm and hip; the far side stays a nearly straight edge so the plate keeps the
 * old footprint towards the belt. Without `head` the piece is a symmetric torso fragment with a truncated neck. The
 * right (+x) end is a truncated thigh cleft inside the plateau footprint, so nothing reaches past the chopstick rest.
 */
function torsoPlatter(size: PlatterSize, height: number, head: boolean, cell: Vec3): THREE.BufferGeometry {
  const a = size.width / 2, b = size.depth / 2, H = height;
  const bulge = head ? Math.min(0.15, 0.18 * b + 0.03) : 0.09;
  const xs = -a + 0.16, xh = -a + size.width * 0.62;
  const sw = 0.32, hw = Math.max(0.28, size.width * 0.15);
  const farBulge = head ? 0.015 : bulge;
  const plan = (x: number, z: number): number => {
    const ts = (x - xs) / sw, th = (x - xh) / hw;
    const gs = gauss(ts), gh = gauss(th);
    const k = z >= 0 ? bulge : farBulge;
    const half = b + k * 0.8 * gs + k * gh;
    const slope = k * 0.8 * gs * (-2 * ts) / sw + k * gh * (-2 * th) / hw;
    const side = (Math.abs(z) - half) / Math.sqrt(1 + slope * slope);
    const shaped = smax(side, Math.abs(x) - a, 0.2);
    const cx = x - (a + 0.04);
    return smax(shaped, 0.085 - Math.sqrt(cx * cx + z * z), 0.05);
  };
  const reach = b + bulge + 0.12;
  const hipR: Vec3 = [Math.min(0.34, size.width * 0.11), H * 0.5 + 0.028, bulge * 0.9];
  const parts: Part[] = [fieldPart(extrude(plan, H, 0.026, 0.04), [-a - 0.05, -0.01, -reach], [a + 0.05, H + 0.01, reach])];
  const headC: Vec3 = [-a - 0.31, 0.125, 0.03];
  const bun: Vec3 = [-a - 0.47, 0.14, -0.06];
  const comb: Vec3 = [-a - 0.44, 0.215, -0.05];
  const wristNear: Vec3 = [xh - 0.2, 0.038, b + 0.1];
  if (head) {
    parts.push(
      ellipsoid([-a + 0.03, 0.05, b + bulge * 0.45], [0.15, 0.08, 0.12]),
      ellipsoid([xh, H * 0.45, b + bulge * 0.55], hipR),
      // Neck, then the head resting on its side on a bed of flowing hair.
      capsule([-a - 0.04, 0.06, 0], [-a - 0.2, 0.095, 0.02], 0.08, 0.072),
      ellipsoid(headC, [0.17, 0.125, 0.14], 0, 0.25),
      ellipsoid([-a - 0.44, 0.04, -0.06], [0.15, 0.04, 0.13], 0, -0.35),
      ellipsoid(bun, [0.08, 0.075, 0.08]),
      ellipsoid(comb, [0.06, 0.018, 0.024], 0, 0.5),
      // The near arm rests along the front edge with the hand on the hip.
      capsule([-a + 0.06, 0.062, b + 0.07], [-a + size.width * 0.3, 0.045, b + 0.09], 0.05, 0.036),
      capsule([-a + size.width * 0.3, 0.045, b + 0.09], wristNear, 0.036, 0.03),
      ellipsoid([xh - 0.08, 0.036, b + 0.085], [0.095, 0.026, 0.046], 0, -0.1),
    );
  } else {
  }
  // Opponent fragment: a truncated neck rooted inside the slab end below the plateau, joined with a hard union so the
  // junction never lifts the plateau under the outermost opponent dish (3.5 cm from the slab end).
  const neck = capsule([-a + 0.03, 0.03, 0], [-a - 0.24, 0.045, 0], 0.03, 0.07);
  const neckCut = (x: number, y: number, z: number): number => smax(evalPart(neck, x, y, z), -a - 0.2 - x, 0.012);
  const sculpt: Sculpt = { parts, k: 0.055, clip: (d, x, y, z) => smax(head ? d : Math.min(d, neckCut(x, y, z)), -y, 0.006) };
  const hairDir: Vec3 = [-0.8, 0.15, -0.58];
  const paint: Paint = (x, y, z, nx, _ny, _nz, out) => {
    out.copy(GLAZE.ivory);
    mottle(x, z, out);
    dripGlaze(x, y, z, H * 0.42, out);
    if (!head) {
      if (x < -a - 0.18 && nx < -0.7) out.copy(GLAZE.coral);
      return;
    }
    hairGlaze(x, y, z, headC, 0.15, hairDir, out);
    glazeBlob(x, y, z, [-a - 0.44, 0.04, -0.06], [0.16, 0.07, 0.14], GLAZE.emerald, out);
    glazeBlob(x, y, z, bun, [0.085, 0.08, 0.085], GLAZE.emerald, out);
    glazeBlob(x, y, z, comb, [0.065, 0.026, 0.03], GLAZE.coral, out);
    bangle(x, y, z, wristNear, out);
  };
  const lo: Vec3 = [-a - 0.7, -0.02, -reach - 0.04];
  const hi: Vec3 = [a + 0.08, head ? 0.32 : H + 0.08, reach + 0.04];
  return meshField(sculpt, head ? lo : [-a - 0.3, -0.02, -reach], hi, cell, paint);
}

/**
 * Full reclining figure platter for the idle hero shot (unit scale, plateau top at HERO_PLATEAU): upper body propped on
 * the far elbow with the head raised, near arm resting along the front with the hand on the hip, one knee raised.
 */
export const HERO_PLATEAU = 0.18;

function heroFigure(cell: Vec3): THREE.BufferGeometry {
  const H = HERO_PLATEAU;
  const plan = (x: number, z: number): number => {
    const th = (x - 0.5) / 0.38;
    const gh = gauss(th);
    const half = 0.6 + 0.16 * gh;
    const slope = 0.16 * gh * (-2 * th) / 0.38;
    const side = (Math.abs(z) - half) / Math.sqrt(1 + slope * slope);
    const shaped = smax(side, Math.abs(x - 0.05) - 1.3, 0.26);
    const cx = x - 1.42;
    return smax(shaped, 0.12 - Math.sqrt(cx * cx + z * z), 0.06);
  };
  const headC: Vec3 = [-1.71, 0.71, 0.08];
  const bun: Vec3 = [-1.83, 0.84, -0.03];
  const comb: Vec3 = [-1.79, 0.93, 0.0];
  const wristN: Vec3 = [0.2, 0.125, 0.8];
  const wristF: Vec3 = [-0.45, 0.055, -0.82];
  const parts: Part[] = [
    fieldPart(extrude(plan, H, 0.06, 0.08), [-1.45, -0.01, -0.95], [1.55, H + 0.01, 0.95]),
    // Shoulder girdle rising at the head end, propped on the far elbow; one smooth mass, no ball joints.
    ellipsoid([-1.46, 0.25, 0], [0.26, 0.26, 0.66]),
    capsule([-1.5, 0.42, 0.03], [-1.64, 0.56, 0.06], 0.11, 0.096),
    ellipsoid(headC, [0.165, 0.205, 0.165], -0.15, 0.3),
    ellipsoid(bun, [0.085, 0.08, 0.085]),
    ellipsoid(comb, [0.07, 0.022, 0.028], 0, 0.5),
    capsule([-1.48, 0.34, -0.55], [-1.08, 0.08, -0.78], 0.078, 0.058),
    capsule([-1.08, 0.08, -0.78], wristF, 0.058, 0.05),
    ellipsoid([-0.3, 0.045, -0.83], [0.14, 0.045, 0.065], 0, 0.15),
    capsule([-1.48, 0.33, 0.56], [-0.7, 0.13, 0.8], 0.078, 0.058),
    capsule([-0.7, 0.13, 0.8], wristN, 0.058, 0.05),
    ellipsoid([0.37, 0.11, 0.78], [0.15, 0.046, 0.068], 0, -0.25),
    ellipsoid([0.5, 0.1, 0.72], [0.42, 0.14, 0.15]),
    ellipsoid([0.5, 0.1, -0.72], [0.42, 0.14, 0.15]),
    capsule([1.25, 0.14, 0.25], [1.78, 0.5, 0.27], 0.2, 0.135),
    capsule([1.78, 0.5, 0.27], [2.3, 0.085, 0.22], 0.12, 0.07),
    ellipsoid([2.42, 0.055, 0.2], [0.16, 0.055, 0.075], 0, 0.15),
    capsule([1.25, 0.12, -0.24], [1.86, 0.13, -0.28], 0.19, 0.13),
    capsule([1.86, 0.13, -0.28], [2.38, 0.07, -0.22], 0.115, 0.068),
    ellipsoid([2.5, 0.055, -0.2], [0.16, 0.055, 0.075], 0, -0.1),
  ];
  const sculpt: Sculpt = { parts, k: 0.1, clip: (d, _x, y) => smax(d, -y, 0.008) };
  const hairDir: Vec3 = [-0.62, 0.62, -0.48];
  const paint: Paint = (x, y, z, _nx, _ny, _nz, out) => {
    out.copy(GLAZE.ivory);
    mottle(x * 0.8, z * 0.8, out);
    dripGlaze(x, y, z, 0.07, out);
    // An emerald drape falls over the far hip and thigh.
    const drape = -0.52 - 0.05 * Math.sin(x * 4) - 0.04 * Math.sin(x * 9 + 1);
    if (x > 0.05 && x < 1.75 && y > 0.06) out.lerp(GLAZE.emerald, smoothstep(drape + 0.04, drape - 0.04, z));
    // Pale celadon hair: on the landing the raised head sits behind the small DOM copy, which needs a light ground.
    hairGlaze(x, y, z, headC, 0.18, hairDir, out, GLAZE.celadon);
    glazeBlob(x, y, z, bun, [0.09, 0.085, 0.09], GLAZE.celadon, out);
    glazeBlob(x, y, z, comb, [0.075, 0.03, 0.034], GLAZE.coral, out);
    bangle(x, y, z, wristN, out);
    bangle(x, y, z, wristF, out);
  };
  return meshField(sculpt, [-2.0, -0.02, -1.02], [2.72, 1.05, 1.02], cell, paint);
}

/** Tiny reclining figure chopstick rest lying along z: head, torso, a raised hip that carries the sticks, bent knees. */

function figureRest(): THREE.BufferGeometry {
  const parts: Part[] = [
    ellipsoid([0, 0.07, 0], [0.058, 0.07, 0.1]),
    capsule([0, 0.042, -0.13], [0, 0.05, 0.02], 0.042),
    ellipsoid([0, 0.05, -0.19], [0.046, 0.045, 0.052], -0.3),
    capsule([0, 0.05, 0.05], [0, 0.085, 0.13], 0.036, 0.03),
    capsule([0, 0.085, 0.13], [0, 0.028, 0.21], 0.028, 0.022),
  ];
  const sculpt: Sculpt = { parts, k: 0.03, clip: (d, _x, y) => smax(d, -y, 0.004) };
  const paint: Paint = (_x, y, z, _nx, _ny, _nz, out) => {
    out.copy(GLAZE.coral);
    if (z < -0.17 && y > 0.04 + (z + 0.2) * 0.4) out.copy(GLAZE.emerald);
    if (y < 0.012) out.copy(GLAZE.emeraldPool);
  };
  return meshField(sculpt, [-0.08, -0.01, -0.26], [0.08, 0.17, 0.26], [0.009, 0.009, 0.009], paint);
}

/**
 * Lathe of a standing torso silhouette (profile smoothed through a Catmull-Rom spline) with an elliptical
 * cross-section and contrapposto hip shift.
 */
function torsoLathe(profile: readonly (readonly [number, number])[], depthScale: number, hipShift: number, hipY: number, segments = 40): THREE.BufferGeometry {
  const spline = new THREE.SplineCurve(profile.map(([r, y]) => new THREE.Vector2(r, y)));
  const g = new THREE.LatheGeometry(spline.getPoints(profile.length * 2), segments);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    p.setX(i, p.getX(i) + hipShift * gauss((y - hipY) / (hipY * 0.6)));
    p.setZ(i, p.getZ(i) * depthScale);
  }
  g.computeVertexNormals();
  return g;
}

/* ------------------------------------------------------------------------------------------------
 * Static batching
 * ---------------------------------------------------------------------------------------------- */

type Axis = 0 | 1 | 2;

interface BatchOptions {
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

function worldUv(g: THREE.BufferGeometry, scale: number, grain: Axis): void {
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const uv = new Float32Array(p.count * 2);
  const c = [0, 0, 0];
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const d = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
    c[0] = p.getX(i);
    c[1] = p.getY(i);
    c[2] = p.getZ(i);
    let u: number, v: number;
    if (d === grain) {
      u = c[(d + 1) % 3] ?? 0;
      v = c[(d + 2) % 3] ?? 0;
    } else {
      u = c[grain] ?? 0;
      v = c[3 - d - grain] ?? 0;
    }
    uv[i * 2] = u / scale;
    uv[i * 2 + 1] = v / scale;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/**
 * Collects static set pieces and merges them into one mesh per material and shadow flags.
 * The batch owns every geometry passed to `add` and disposes it in `flush`.
 */
export class Batch {
  private readonly pieces: Piece[] = [];

  /** `castDefault`: whether pieces cast shadows unless their options say otherwise (room shells do not). */
  constructor(private readonly castDefault = true) {}

  add(geometry: THREE.BufferGeometry, material: THREE.Material, matrix: THREE.Matrix4 = new THREE.Matrix4(), options: BatchOptions = {}): this {
    this.pieces.push({ geometry, material, matrix, options });
    return this;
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
      const mesh = new THREE.Mesh(merged, group.material);
      mesh.castShadow = group.cast;
      mesh.receiveShadow = group.receive;
      parent.add(mesh);
    }
    for (const g of new Set(this.pieces.map((p) => p.geometry))) g.dispose();
    this.pieces.length = 0;
  }
}

function prepare(piece: Piece): THREE.BufferGeometry {
  const g = piece.geometry.index ? piece.geometry.toNonIndexed() : piece.geometry.clone();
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
  return g;
}

/* ------------------------------------------------------------------------------------------------
 * Materials, textures and cached geometry
 * ---------------------------------------------------------------------------------------------- */

const MATERIALS = {
  plaster: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 512, plasterDraw), color: '#fff6e8', roughness: 0.95 }),
  cedar: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, woodGrain('#6a4128', '#432716', '#835638', 61)), roughness: 0.62 }),
  walnut: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, woodGrain('#4d301e', '#2e1b10', '#64412a', 67)), roughness: 0.5 }),
  hinoki: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, woodGrain('#e2c294', '#bd9160', '#f3dab3', 71)), roughness: 0.5 }),
  boards: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 512, boardsDraw), roughness: 0.7 }),
  ceiling: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 256, woodGrain('#7d5435', '#54351f', '#93684a', 73, 4)), roughness: 0.8 }),
  floor: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 512, woodGrain('#6f4a31', '#47301e', '#86603f', 3, 6)), roughness: 0.72 }),
  lacquer: () => new THREE.MeshPhysicalMaterial({ color: PALETTE.emerald, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.1 }),
  lacquerBlack: () => new THREE.MeshPhysicalMaterial({ color: '#1d1512', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12 }),
  lacquerRed: () => new THREE.MeshPhysicalMaterial({ color: '#9e2a1d', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12 }),
  brass: () => new THREE.MeshStandardMaterial({ color: '#c9a25b', metalness: 1, roughness: 0.32 }),
  steel: () => new THREE.MeshStandardMaterial({ color: '#c8cbc9', metalness: 0.9, roughness: 0.26 }),
  steelDark: () => new THREE.MeshStandardMaterial({ color: '#56595a', metalness: 0.7, roughness: 0.45 }),
  rubber: () => new THREE.MeshStandardMaterial({ color: '#2b2826', roughness: 0.8 }),
  slat: () => new THREE.MeshStandardMaterial({ color: '#e6ded0', roughness: 0.34, metalness: 0.1 }),
  // Night outside: the paper only shows the lanterns' light.
  washi: () => new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, washiDraw), color: '#fff7e6', roughness: 0.9 }),
  // The kitchen beyond the doorway is closed for the night: only a faint spill of the dining room's lanterns.
  kitchen: () => new THREE.MeshBasicMaterial({ map: canvasTex(64, 256, kitchenDraw), color: new THREE.Color(0.12, 0.12, 0.12), fog: false }),
  shade: () => new THREE.MeshStandardMaterial({ color: '#24170f', roughness: 1 }),
  stone: () => new THREE.MeshStandardMaterial({ color: '#8f8a7c', roughness: 0.85 }),
  bamboo: () => new THREE.MeshStandardMaterial({ color: '#86a54f', roughness: 0.45 }),
  sudare: () => new THREE.MeshStandardMaterial({ map: canvasTex(64, 256, sudareDraw), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.7 }),
  leaf: () => new THREE.MeshStandardMaterial({ color: '#4d8a3c', roughness: 0.6, side: THREE.DoubleSide }),
  blossom: () => new THREE.MeshStandardMaterial({ color: '#f08a78', roughness: 0.6, emissive: '#5a1d10', emissiveIntensity: 0.25 }),
  branch: () => new THREE.MeshStandardMaterial({ color: '#4a3020', roughness: 0.8 }),
  glass: () => new THREE.MeshPhysicalMaterial({ color: '#e8f4f2', roughness: 0.04, metalness: 0, transparent: true, opacity: 0.16, depthWrite: false, envMapIntensity: 1.4, side: THREE.DoubleSide }),
  bottleGreen: () => new THREE.MeshPhysicalMaterial({ color: '#2c5b3c', roughness: 0.08, clearcoat: 1, transparent: true, opacity: 0.92 }),
  bottleAmber: () => new THREE.MeshPhysicalMaterial({ color: '#7a3d12', roughness: 0.08, clearcoat: 1, transparent: true, opacity: 0.92 }),
  label: () => new THREE.MeshStandardMaterial({ map: canvasTex(256, 128, labelDraw), roughness: 0.85 }),
  figure: () => new THREE.MeshPhysicalMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.07 }),
  ivory: () => new THREE.MeshPhysicalMaterial({ color: PALETTE.ivory, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.1 }),
  emerald: () => new THREE.MeshPhysicalMaterial({ color: '#1e6352', roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08 }),
  coral: () => new THREE.MeshPhysicalMaterial({ color: PALETTE.coral, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1 }),
  celadon: () => new THREE.MeshPhysicalMaterial({ color: '#9fbfae', roughness: 0.2, clearcoat: 1 }),
  inkGlaze: () => new THREE.MeshPhysicalMaterial({ color: '#2a2a28', roughness: 0.25, clearcoat: 1 }),
  ochre: () => new THREE.MeshPhysicalMaterial({ color: '#c9a46b', roughness: 0.35, clearcoat: 0.8 }),
  iron: () => new THREE.MeshStandardMaterial({ color: '#26221f', roughness: 0.55, metalness: 0.6 }),
  ice: () => new THREE.MeshPhysicalMaterial({ map: canvasTex(256, 256, iceDraw), roughness: 0.15, clearcoat: 1 }),
  salmon: () => new THREE.MeshPhysicalMaterial({ map: canvasTex(256, 128, fishDraw('#f47a4c', '#ffe1cc', 9)), roughness: 0.35, clearcoat: 0.7 }),
  tuna: () => new THREE.MeshPhysicalMaterial({ map: canvasTex(256, 128, fishDraw('#b8203a', '#e45b6c', 5)), roughness: 0.38, clearcoat: 0.6 }),
  hamachi: () => new THREE.MeshPhysicalMaterial({ map: canvasTex(256, 128, fishDraw('#f2d2bf', '#e88f87', 6)), roughness: 0.35, clearcoat: 0.7 }),
  whitefish: () => new THREE.MeshPhysicalMaterial({ map: canvasTex(256, 128, fishDraw('#f7ebe3', '#f0b9b2', 11)), roughness: 0.3, clearcoat: 0.8 }),
  tamago: () => new THREE.MeshStandardMaterial({ map: canvasTex(64, 128, tamagoDraw), roughness: 0.55 }),
  ikura: () => new THREE.MeshPhysicalMaterial({ color: '#f2581e', roughness: 0.05, clearcoat: 1, emissive: '#5a1400', emissiveIntensity: 0.35 }),
  gari: () => new THREE.MeshPhysicalMaterial({ color: '#f4b3a8', roughness: 0.3, clearcoat: 0.6, side: THREE.DoubleSide }),
  shiso: () => new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, shisoDraw), roughness: 0.55, side: THREE.DoubleSide }),
  lemon: () => new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, lemonDraw), roughness: 0.45 }),
  wasabiRoot: () => new THREE.MeshStandardMaterial({ color: '#7f9e4b', roughness: 0.7 }),
  rice: () => new THREE.MeshStandardMaterial({ color: '#faf6ec', roughness: 0.8 }),
  blade: () => new THREE.MeshStandardMaterial({ color: '#d9dcdc', metalness: 1, roughness: 0.18 }),
  rope: () => new THREE.MeshStandardMaterial({ color: '#c94a32', roughness: 0.8 }),
  straw: () => new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, strawDraw), roughness: 0.9 }),
  towel: () => new THREE.MeshStandardMaterial({ color: '#f7f3ea', roughness: 0.95 }),
  cushion: () => new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, cushionDraw), roughness: 0.9 }),
  runner: () => new THREE.MeshStandardMaterial({ map: canvasTex(192, 512, runnerDraw), roughness: 0.95 }),
  tatami: () => new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, tatamiDraw), roughness: 0.85 }),
  tataki: () => new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, tatakiDraw), roughness: 0.9 }),
  street: () => new THREE.MeshBasicMaterial({ map: canvasTex(512, 256, streetDraw), toneMapped: false, fog: false }),
  fuda: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 256, fudaDraw), roughness: 0.75 }),
  kanban: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, kanbanDraw), roughness: 0.55 }),
  norenFront: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, norenDraw), roughness: 0.9, side: THREE.DoubleSide }),
  chochinIvory: () => chochinMaterial(PALETTE.ivory, 0.7),
  chochinCoral: () => chochinMaterial(PALETTE.coral, 0.9),
  neko: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 512, nekoDraw), roughness: 0.24 }),
} satisfies Record<string, () => THREE.Material>;

export type MaterialName = keyof typeof MATERIALS;

function plasterDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#f3e8d2';
  ctx.fillRect(0, 0, w, h);
  const r = rng(101);
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = r() > 0.5 ? 'rgba(160,128,88,0.07)' : 'rgba(255,250,240,0.12)';
    const s = 1 + r() * 7;
    ctx.beginPath();
    ctx.ellipse(r() * w, r() * h, s, s * (0.4 + r() * 0.6), r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(140,100,60,0.18)';
  for (let i = 0; i < 90; i++) {
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    const x = r() * w, y = r() * h;
    ctx.moveTo(x, y);
    ctx.lineTo(x + (r() - 0.5) * 16, y + (r() - 0.5) * 16);
    ctx.stroke();
  }
}

/** Light hinoki wainscot boards: the lower walls sit behind the landing copy and must stay light, as in the baseline. */
function boardsDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = rng(107);
  const boards = 4;
  for (let b = 0; b < boards; b++) {
    const x0 = (b * w) / boards;
    const tone = 0.92 + r() * 0.08;
    ctx.fillStyle = `rgb(${Math.round(232 * tone)},${Math.round(206 * tone)},${Math.round(166 * tone)})`;
    ctx.fillRect(x0, 0, w / boards, h);
    for (let i = 0; i < 26; i++) {
      ctx.strokeStyle = r() > 0.5 ? 'rgba(150,110,70,0.22)' : 'rgba(255,240,215,0.3)';
      ctx.lineWidth = 0.8 + r() * 1.6;
      const x = x0 + r() * (w / boards);
      ctx.beginPath();
      for (let y = 0; y <= h; y += 16) ctx.lineTo(x + Math.sin(y * 0.02 + i) * 3, y);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(110,74,44,0.55)';
    ctx.fillRect(x0, 0, 3, h);
    ctx.fillStyle = 'rgba(255,240,215,0.25)';
    ctx.fillRect(x0 + 3, 0, 2, h);
  }
}

function washiDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#fffaf0';
  ctx.fillRect(0, 0, w, h);
  const r = rng(109);
  ctx.strokeStyle = 'rgba(200,170,120,0.22)';
  for (let i = 0; i < 160; i++) {
    ctx.lineWidth = 0.5 + r();
    ctx.beginPath();
    const x = r() * w, y = r() * h, a = r() * Math.PI;
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + Math.cos(a) * 12, y + Math.sin(a) * 12 + 6, x + Math.cos(a) * 24, y + Math.sin(a) * 24);
    ctx.stroke();
  }
}

/** The kitchen seen through the doorway, lighter towards the floor (dimmed to night by its material). */
function kitchenDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#6b4630');
  g.addColorStop(0.45, '#d4ab7d');
  g.addColorStop(1, '#f4dcb2');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function sudareDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h);
  const r = rng(113);
  for (let y = 0; y < h; y += 8) {
    const tone = 0.85 + r() * 0.2;
    ctx.fillStyle = `rgb(${Math.round(196 * tone)},${Math.round(160 * tone)},${Math.round(98 * tone)})`;
    ctx.fillRect(0, y, w, 5);
  }
  ctx.fillStyle = '#6b4a2a';
  for (const x of [w * 0.25, w * 0.75]) ctx.fillRect(x - 1, 0, 2, h);
}

function labelDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#f2e9d6';
  ctx.fillRect(0, 0, w, h);
  const bands: [string, number][] = [[PALETTE.emerald, 0.12], [PALETTE.coral, 0.37], [PALETTE.emerald, 0.62], ['#2a1d16', 0.87]];
  for (const [color, x] of bands) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x * w, h * 0.42, h * 0.16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(x * w - 3, h * 0.62, 6, h * 0.26);
  }
  ctx.fillStyle = PALETTE.coral;
  ctx.fillRect(0, 0, w, 6);
  ctx.fillRect(0, h - 6, w, 6);
}

function iceDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#dfeff0';
  ctx.fillRect(0, 0, w, h);
  const r = rng(127);
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = r() > 0.5 ? 'rgba(255,255,255,0.85)' : 'rgba(150,190,200,0.35)';
    const s = 2 + r() * 6;
    ctx.beginPath();
    ctx.ellipse(r() * w, r() * h, s, s * 0.7, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

function fishDraw(base: string, fat: string, lines: number): (ctx: CanvasRenderingContext2D, w: number, h: number) => void {
  return (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = fat;
    for (let i = 0; i < lines; i++) {
      ctx.lineWidth = 2 + (i % 3);
      ctx.globalAlpha = 0.75;
      ctx.beginPath();
      const x = ((i + 0.5) * w) / lines;
      ctx.moveTo(x - 18, 0);
      ctx.quadraticCurveTo(x + 14, h / 2, x - 10, h);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };
}

function tamagoDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 ? '#f7d35c' : '#f2c544';
    ctx.fillRect(0, (i * h) / 8, w, h / 8);
  }
  ctx.fillStyle = 'rgba(170,100,20,0.35)';
  ctx.fillRect(0, 0, w, 4);
}

function shisoDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#3f8a35';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#8cc46a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(w / 2, h);
  ctx.lineTo(w / 2, 0);
  for (let i = 1; i < 6; i++) {
    const y = h - (i * h) / 6;
    ctx.moveTo(w / 2, y + 8);
    ctx.lineTo(w * 0.15, y - 6);
    ctx.moveTo(w / 2, y + 8);
    ctx.lineTo(w * 0.85, y - 6);
  }
  ctx.stroke();
}

function lemonDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#f2d54a';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#fff6c8';
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, w * 0.43, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f6dc5a';
  for (let i = 0; i < 9; i++) {
    const a0 = (i / 9) * Math.PI * 2 + 0.05, a1 = ((i + 1) / 9) * Math.PI * 2 - 0.05;
    ctx.beginPath();
    ctx.moveTo(w / 2, h / 2);
    ctx.arc(w / 2, h / 2, w * 0.38, a0, a1);
    ctx.closePath();
    ctx.fill();
  }
}

function strawDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#d8bf86';
  ctx.fillRect(0, 0, w, h);
  const r = rng(131);
  for (let i = 0; i < 400; i++) {
    ctx.strokeStyle = r() > 0.5 ? 'rgba(130,100,50,0.4)' : 'rgba(250,235,190,0.4)';
    ctx.beginPath();
    const x = r() * w;
    ctx.moveTo(x, 0);
    ctx.lineTo(x + (r() - 0.5) * 6, h);
    ctx.stroke();
  }
}

function cushionDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  seigaiha(ctx, 0, 0, w, h, 16, '#2a7262', PALETTE.emerald);
}

/** One tile holds two tatami mats side by side: rush weave along the mat, dark cloth borders on the long edges. */
function tatamiDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = rng(151);
  for (let m = 0; m < 2; m++) {
    const x0 = (m * w) / 2, mw = w / 2;
    ctx.fillStyle = m ? '#cdc185' : '#c7bd80';
    ctx.fillRect(x0, 0, mw, h);
    for (let x = x0; x < x0 + mw; x += 2) {
      ctx.fillStyle = r() > 0.5 ? 'rgba(120,108,52,0.2)' : 'rgba(252,242,196,0.18)';
      ctx.fillRect(x, 0, 1, h);
    }
    ctx.fillStyle = 'rgba(110,98,48,0.12)';
    for (let y = 0; y < h; y += 4) ctx.fillRect(x0, y, mw, 1);
    ctx.fillStyle = '#22382f';
    ctx.fillRect(x0, 0, 6, h);
    ctx.fillRect(x0 + mw - 6, 0, 6, h);
  }
  ctx.fillStyle = 'rgba(80,62,30,0.4)';
  ctx.fillRect(0, 0, w, 1);
}

/** Woven runner from the entrance to the counter: emerald field, ivory and coral borders, wave bands at both ends. */
function runnerDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = PALETTE.emerald;
  ctx.fillRect(0, 0, w, h);
  const r = rng(197);
  for (let y = 0; y < h; y += 2) {
    ctx.fillStyle = r() > 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.05)';
    ctx.fillRect(0, y, w, 1);
  }
  for (const y of [0, h - 44]) seigaiha(ctx, 10, y + 6, w - 20, 32, 10, '#2a7262', PALETTE.ivory);
  ctx.strokeStyle = PALETTE.ivory;
  ctx.lineWidth = 4;
  ctx.strokeRect(6, 4, w - 12, h - 8);
  ctx.strokeStyle = PALETTE.coral;
  ctx.lineWidth = 2;
  ctx.strokeRect(13, 46, w - 26, h - 92);
}

/** Genkan paving: rounded granite setts in dark mortar. */
function tatakiDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#57524b';
  ctx.fillRect(0, 0, w, h);
  const r = rng(157);
  const n = 4, s = w / n;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const t = 0.82 + r() * 0.26;
      ctx.fillStyle = `rgb(${Math.round(160 * t)},${Math.round(152 * t)},${Math.round(138 * t)})`;
      ctx.beginPath();
      ctx.roundRect(i * s + 3 + r() * 3, j * s + 3 + r() * 3, s - 8 - r() * 3, s - 8 - r() * 3, 8 + r() * 10);
      ctx.fill();
    }
  }
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = r() > 0.5 ? 'rgba(40,36,32,0.25)' : 'rgba(255,250,240,0.18)';
    ctx.fillRect(r() * w, r() * h, 1.5, 1.5);
  }
}

/**
 * The lane outside at night, as one picture plane behind every front opening: world x in [-8, 8] maps to
 * u = (8 - x) / 16 (the view faces +z) and world y in [FLOOR_Y, FLOOR_Y + 8] to v. Deep blue-black: rooflines against
 * a faintly moonlit sky, shuttered houses across the lane with a few distant warm specks, a dim sheen on the paving.
 */
function streetDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.3);
  sky.addColorStop(0, '#060912');
  sky.addColorStop(1, '#111a2b');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h * 0.3);
  const r = rng(163);
  for (let i = 0; i < 18; i++) {
    ctx.fillStyle = `rgba(170,185,215,${0.15 + r() * 0.25})`;
    ctx.fillRect(r() * w, r() * h * 0.16, 1, 1);
  }
  const base = h * 0.8;
  for (let x = -24; x < w; ) {
    const bw = 104 + r() * 64;
    const roof = h * (0.12 + r() * 0.09);
    ctx.fillStyle = r() > 0.5 ? '#0b0d15' : '#0e1019';
    ctx.fillRect(x, roof, bw, base - roof);
    ctx.fillStyle = '#05060b';
    ctx.fillRect(x - 6, roof - 5, bw + 12, 9);
    ctx.fillRect(x - 4, h * 0.45, bw + 8, 6);
    ctx.fillStyle = 'rgba(120,140,175,0.12)';
    ctx.fillRect(x - 6, roof - 6, bw + 12, 1.5);
    // Shuttered lattice fronts: just a hint of slats.
    ctx.fillStyle = 'rgba(70,80,105,0.18)';
    for (let lx = x + bw * 0.1; lx < x + bw * 0.6; lx += 4) ctx.fillRect(lx, h * 0.52, 1.5, h * 0.2);
    if (r() > 0.55) {
      ctx.fillStyle = 'rgba(200,140,70,0.55)';
      ctx.fillRect(x + bw * (0.25 + r() * 0.5), roof + 14 + r() * 20, 3, 2);
    }
    x += bw;
  }
  const lane = ctx.createLinearGradient(0, base, 0, h);
  lane.addColorStop(0, '#07080e');
  lane.addColorStop(1, '#10131c');
  ctx.fillStyle = lane;
  ctx.fillRect(0, base, w, h - base);
  ctx.fillStyle = 'rgba(120,140,180,0.06)';
  for (let i = 0; i < 10; i++) {
    ctx.beginPath();
    ctx.ellipse(r() * w, base + 8 + r() * (h - base - 16), 16 + r() * 24, 3, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** A loose brushed character: a few horizontal, vertical, sweeping and dot strokes around (cx, cy). */
function brushGlyph(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, r: () => number, ink: string): void {
  ctx.strokeStyle = ink;
  ctx.lineCap = 'round';
  const strokes = 3 + Math.floor(r() * 3);
  for (let i = 0; i < strokes; i++) {
    const kind = Math.floor(r() * 4);
    ctx.lineWidth = s * (0.08 + r() * 0.06);
    ctx.beginPath();
    if (kind === 0) {
      const y = cy + (r() - 0.5) * s * 0.8;
      ctx.moveTo(cx - s * 0.42 * (0.5 + r() * 0.5), y);
      ctx.quadraticCurveTo(cx, y - s * 0.08, cx + s * 0.42 * (0.5 + r() * 0.5), y + s * 0.04);
    } else if (kind === 1) {
      const x = cx + (r() - 0.5) * s * 0.6;
      ctx.moveTo(x, cy - s * 0.45);
      ctx.lineTo(x + s * 0.03, cy + s * 0.45 * (0.4 + r() * 0.6));
    } else if (kind === 2) {
      ctx.moveTo(cx + (r() - 0.3) * s * 0.3, cy - s * 0.3);
      ctx.quadraticCurveTo(cx - s * 0.1, cy + s * 0.1, cx - s * 0.42, cy + s * 0.4);
    } else {
      const x = cx + (r() - 0.5) * s * 0.6, y = cy + (r() - 0.5) * s * 0.6;
      ctx.moveTo(x, y);
      ctx.lineTo(x + s * 0.1, y + s * 0.12);
    }
    ctx.stroke();
  }
}

/** Eight hinoki menu tags (o-shinagaki fuda) side by side: brushed dish names and a vermilion price. */
function fudaDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = rng(167);
  const n = 8, tw = w / n;
  for (let i = 0; i < n; i++) {
    const x0 = i * tw;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#f1dfb8');
    g.addColorStop(1, '#ddc190');
    ctx.fillStyle = g;
    ctx.fillRect(x0, 0, tw, h);
    ctx.strokeStyle = 'rgba(120,84,48,0.6)';
    ctx.lineWidth = 2;
    ctx.strokeRect(x0 + 2, 2, tw - 4, h - 4);
    const count = 2 + Math.floor(r() * 2);
    for (let k = 0; k < count; k++) brushGlyph(ctx, x0 + tw / 2, h * (0.13 + (k * 0.6) / count), tw * 0.6, r, '#1d1512');
    ctx.fillStyle = PALETTE.coral;
    for (let k = 0; k < 2; k++) ctx.fillRect(x0 + tw * 0.34, h * (0.84 + k * 0.05), tw * 0.32, 5);
  }
}

/** Shop sign over the entrance: dark walnut, gilt border, ivory and vermilion crest between brushed characters. */
function kanbanDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  woodGrain('#4a2c1a', '#2e1a0f', '#5e3a24', 173)(ctx, w, h);
  ctx.strokeStyle = '#c9a25b';
  ctx.lineWidth = 3;
  ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.fillStyle = PALETTE.ivory;
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 34, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = PALETTE.coral;
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 22, 0, Math.PI * 2);
  ctx.fill();
  const r = rng(179);
  for (const x of [0.17, 0.32, 0.68, 0.83]) brushGlyph(ctx, x * w, h / 2, 64, r, '#ecd6a2');
}

/** Entrance noren: cream cloth, vermilion crest and an emerald wave hem (three strips share the picture). */
function norenDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#f2e7cf';
  ctx.fillRect(0, 0, w, h);
  seigaiha(ctx, 0, h * 0.64, w, h * 0.36, 14, '#2a7262', PALETTE.emerald);
  ctx.fillStyle = PALETTE.emerald;
  ctx.fillRect(0, 0, w, 8);
  ctx.fillStyle = PALETTE.coral;
  ctx.beginPath();
  ctx.arc(w / 2, h * 0.36, 24, 0, Math.PI * 2);
  ctx.fill();
}

/** Paper lantern: ribbed washi that glows in its own colour. */
function chochinMaterial(color: string, glow: number): THREE.MeshStandardMaterial {
  const t = canvasTex(64, 128, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#ffe6c0');
    g.addColorStop(0.5, '#ffffff');
    g.addColorStop(1, '#ffdcae');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#a47648';
    for (let i = 0; i < 12; i++) ctx.fillRect(0, (i + 0.5) * (h / 12), w, 2);
  });
  return new THREE.MeshStandardMaterial({ map: t, color, emissive: color, emissiveMap: t, emissiveIntensity: glow, roughness: 0.8 });
}

type CacheKey = 'heroFigure' | 'ownMaster' | 'seatPlatter' | 'figureRest' | 'knob' | 'torsoVase' | 'tokkuri' | 'slat';
const OWN_MASTER: PlatterSize = { width: 3.1, depth: 0.8 };
const OWN_MASTER_KEY = '3.100x0.800';

/** Owns every set-dressing geometry, material and texture it hands out. */
export class RestaurantKit {
  private readonly materials = new Map<MaterialName, THREE.Material>();
  private readonly geometries = new Map<CacheKey, THREE.BufferGeometry>();
  private readonly platters = new Map<string, THREE.BufferGeometry>();
  private readonly extras = new Set<{ dispose(): void }>();

  mat(name: MaterialName): THREE.Material {
    let m = this.materials.get(name);
    if (!m) {
      m = MATERIALS[name]();
      this.materials.set(name, m);
    }
    return m;
  }

  /** Track an extra disposable (sprite materials, textures) owned by set dressing outside the scene graph walk. */
  own<T extends { dispose(): void }>(resource: T): T {
    this.extras.add(resource);
    return resource;
  }

  private cached(key: CacheKey, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let g = this.geometries.get(key);
    if (!g) {
      g = make();
      this.geometries.set(key, g);
    }
    return g;
  }

  /**
   * Own plate: reclining figure platter (head propped on the far hand) whose flat plateau matches a dish grid of the
   * given outline. One master is sculpted; other sizes are nine-slice stretches of it.
   */
  ownPlatter(size: PlatterSize): THREE.BufferGeometry {
    const key = `${size.width.toFixed(3)}x${size.depth.toFixed(3)}`;
    let g = this.platters.get(key);
    if (!g) {
      const master = this.cached('ownMaster', () => torsoPlatter(OWN_MASTER, 0.07, true, [0.028, 0.0115, 0.028]));
      g = key === OWN_MASTER_KEY ? master : stretchPlatter(master, OWN_MASTER, size);
      this.platters.set(key, g);
    }
    return g;
  }

  /**
   * Opponent plate: torso fragment (silhouette and truncated neck, no relief) sized for the 8-column, two-row opponent
   * grid and the 1.2-deep stand it sits on.
   */
  seatPlatter(): THREE.BufferGeometry {
    return this.cached('seatPlatter', () => torsoPlatter({ width: 3.56, depth: 1.0 }, 0.07, false, [0.055, 0.014, 0.055]));
  }

  heroFigure(): THREE.BufferGeometry {
    return this.cached('heroFigure', () => heroFigure([0.04, 0.019, 0.04]));
  }


  figureRest(): THREE.BufferGeometry {
    return this.cached('figureRest', figureRest);
  }

  private restSupportHeight = 0;

  /** Height of the rest (unscaled) under the two resting chopsticks: local lines z = ±0.05 across its hip. */
  restSupport(): number {
    if (this.restSupportHeight === 0) {
      const p = this.figureRest().getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        if (Math.abs(p.getX(i)) <= 0.07 && Math.abs(Math.abs(p.getZ(i)) - 0.05) <= 0.004) this.restSupportHeight = Math.max(this.restSupportHeight, p.getY(i));
      }
    }
    return this.restSupportHeight;
  }

  /** Dome knob: a small standing torso in coral glaze, 0.27 tall, base at y = 0. */
  knob(): THREE.BufferGeometry {
    return this.cached('knob', () => torsoLathe([[0, 0], [0.118, 0], [0.12, 0.014], [0.08, 0.032], [0.07, 0.05], [0.09, 0.1], [0.064, 0.158], [0.086, 0.2], [0.066, 0.226], [0.036, 0.238], [0.046, 0.258], [0.028, 0.278], [0, 0.282]], 0.78, 0.008, 0.11, 20));
  }

  /** Tall emerald torso vase with a flared lip (ikebana). Base at y = 0, height 0.92. */
  torsoVase(): THREE.BufferGeometry {
    return this.cached('torsoVase', () => {
      const g = torsoLathe([[0, 0], [0.15, 0], [0.17, 0.03], [0.2, 0.14], [0.235, 0.3], [0.2, 0.46], [0.16, 0.56], [0.2, 0.68], [0.22, 0.74], [0.17, 0.82], [0.085, 0.86], [0.07, 0.88], [0.09, 0.92], [0.075, 0.925], [0.055, 0.9], [0, 0.88]], 0.74, 0.025, 0.3, 32);
      paintGeometry(g, (x, y, z, out) => {
        out.copy(GLAZE.emerald);
        const run = 0.74 - 0.05 * Math.max(0, Math.sin(Math.atan2(z, x) * 7)) ** 3 - 0.03 * Math.sin(Math.atan2(z, x) * 13);
        if (y > run) out.copy(GLAZE.ivory).lerp(GLAZE.emerald, smoothstep(run + 0.03, run, y));
        out.lerp(GLAZE.coral, smoothstep(0.845, 0.875, y));
      });
      return g;
    });
  }

  /** Sake flask with a torso silhouette: ivory with an emerald pooled base. Height 0.34. */
  tokkuri(): THREE.BufferGeometry {
    return this.cached('tokkuri', () => {
      const g = torsoLathe([[0, 0], [0.07, 0], [0.085, 0.02], [0.1, 0.09], [0.08, 0.16], [0.095, 0.22], [0.07, 0.27], [0.03, 0.3], [0.026, 0.32], [0.034, 0.34], [0, 0.34]], 0.85, 0.006, 0.09, 20);
      paintGeometry(g, (x, y, z, out) => dripGlaze(x, y, z, 0.08, out.copy(GLAZE.ivory)));
      return g;
    });
  }

  /** Crescent conveyor plate: convex leading edge nests into the next plate's concave trailing edge. Top at y = 0. */
  slat(): THREE.BufferGeometry {
    return this.cached('slat', () => {
      const w = BELT_W - 0.05, sag = 0.08, half = 0.172;
      const shape = new THREE.Shape();
      const steps = 8;
      for (let i = 0; i <= steps; i++) {
        const z = -w / 2 + (i / steps) * w;
        const x = half + sag * (1 - (2 * z / w) ** 2);
        if (i === 0) shape.moveTo(x, z);
        else shape.lineTo(x, z);
      }
      for (let i = steps; i >= 0; i--) {
        const z = -w / 2 + (i / steps) * w;
        shape.lineTo(-half + sag * (1 - (2 * z / w) ** 2), z);
      }
      const g = new THREE.ExtrudeGeometry(shape, { depth: 0.035, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 1, curveSegments: 4 });
      g.rotateX(Math.PI / 2);
      g.translate(-sag * 0.5, -0.008, 0);
      // Lift the leading edge a hair so overlapping plates on the curves layer like scales instead of z-fighting.
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + (p.getX(i) - half) * 0.02);
      g.computeVertexNormals();
      return g;
    });
  }

  dispose(): void {
    for (const g of this.geometries.values()) g.dispose();
    for (const g of this.platters.values()) g.dispose();
    for (const m of this.materials.values()) {
      for (const value of Object.values(m)) if (value instanceof THREE.Texture) value.dispose();
      m.dispose();
    }
    for (const r of this.extras) r.dispose();
    this.geometries.clear();
    this.platters.clear();
    this.materials.clear();
    this.extras.clear();
  }
}

function paintGeometry(g: THREE.BufferGeometry, fn: (x: number, y: number, z: number, out: THREE.Color) => void): void {
  const p = g.getAttribute('position');
  const colors = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    fn(p.getX(i), p.getY(i), p.getZ(i), c);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/* ------------------------------------------------------------------------------------------------
 * Environment and lights
 * ---------------------------------------------------------------------------------------------- */

/**
 * Lanterns that cast the room's shadows at night: [index into LANTERNS, luminous intensity (candela), where the pool
 * falls, cone half-angle]. Each shines down as a soft-edged shadowed spot: the one over the belt onto the guest's tray,
 * the two over the curved counter ends across the guests' places (side light that models the food). Touch and small
 * screens keep the first and light the others as shadowless fill.
 */
const SHADOW_LANTERNS: readonly (readonly [number, number, readonly [number, number, number], number])[] = [
  [1, 95, [0, COUNTER_Y, 3], 0.55], [7, 90, [-1.2, COUNTER_Y, 4.6], 0.6], [8, 90, [1.2, COUNTER_Y, 4.6], 0.6],
];
/** Shadowless fill lanterns [index, candela]: the island's outer pair and the back pair over the chef's bar. */
const FILL_LANTERNS: readonly (readonly [number, number])[] = [[0, 12], [2, 12], [5, 10], [6, 10]];
/** Candela of a shadow lantern beyond the first on the low tier, where it is a shadowless point light. */
const LOW_TIER_SHADOW_FILL = 40;
/** Warm lamplight behind washi: warm, but white enough to keep the food's and the glazes' colours. */
const LANTERN_LIGHT = '#ffe2c4';
/** Radiance of the lantern-lit walls in the environment map (linear). */
const ENV_WALLS = 0.32;

/**
 * Image-based lighting for the room at night: dark wood all round, a little lighter on the guests' side where lanterns
 * hang over their places, and the lanterns as the only bright spots, so glaze and lacquer reflect the lanterns and the
 * soft ambient fill comes from them.
 */
export function createEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const env = new THREE.Scene();
  const owned: { dispose(): void }[] = [];
  const glow = (color: string, intensity: number, side: THREE.Side = THREE.DoubleSide): THREE.MeshBasicMaterial => {
    const m = new THREE.MeshBasicMaterial({ side });
    m.color.set(color).multiplyScalar(intensity);
    owned.push(m);
    return m;
  };
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): void => {
    owned.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    env.add(mesh);
  };
  add(new THREE.BoxGeometry(26, 9, 30), glow('#8f8070', ENV_WALLS, THREE.BackSide), 0, 2.9, 2);
  add(new THREE.PlaneGeometry(26, 30).rotateX(Math.PI / 2), glow('#4a3426', ENV_WALLS * 0.4), 0, 7.35, 2);
  add(new THREE.PlaneGeometry(26, 30).rotateX(-Math.PI / 2), glow('#5a4030', ENV_WALLS * 0.6), 0, -1.55, 2);
  // The guests' side of the room, lit by the lanterns over their places: soft fill on whatever faces the guest.
  add(new THREE.PlaneGeometry(26, 9), glow('#a08060', ENV_WALLS * 6), 0, 2.9, 12);
  const lantern = glow(LANTERN_LIGHT, 12);
  for (const [x, y, z] of LANTERNS) add(new THREE.SphereGeometry(0.46, 12, 8), lantern, x, y, z);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(env, 0.035);
  pmrem.dispose();
  for (const r of owned) r.dispose();
  return target;
}

/**
 * Stand-in for createEnvironment's soft fill where half floats cannot be rendered (no environment map): the lanterns'
 * light bounced round the room, flat and warm, so faces turned away from every lantern are not crushed black.
 */
export function nightFill(): THREE.HemisphereLight {
  return new THREE.HemisphereLight('#a08060', '#3a281c', 0.75);
}

/**
 * The lanterns are the room's only lights: warm pools with inverse-square falloff. The shadow lanterns shine down as
 * soft-edged spots that cast the shadows (one shadow map each), the fill lanterns light the walls and the edges.
 */
export function buildLighting(scene: THREE.Scene, quality: Quality): void {
  const high = quality === 'high';
  const shadowed = high ? SHADOW_LANTERNS : SHADOW_LANTERNS.slice(0, 1);
  const fill = high ? FILL_LANTERNS : [...SHADOW_LANTERNS.slice(1).map(([i]) => [i, LOW_TIER_SHADOW_FILL] as const), ...FILL_LANTERNS.slice(0, 2)];
  shadowed.forEach(([index, candela, at, angle], i) => {
    const [x, y, z] = LANTERNS[index] ?? [0, 0, 0];
    const spot = new THREE.SpotLight(LANTERN_LIGHT, candela, 0, angle, 1, 2);
    spot.position.set(x, y - 0.2, z);
    spot.target.position.set(...at);
    spot.castShadow = true;
    const size = high && i === 0 ? 2048 : 1024;
    spot.shadow.mapSize.set(size, size);
    spot.shadow.camera.near = 0.5;
    spot.shadow.camera.far = 16;
    spot.shadow.bias = -0.0004;
    spot.shadow.normalBias = 0.03;
    scene.add(spot, spot.target);
  });
  for (const [index, candela] of fill) {
    const [x, y, z] = LANTERNS[index] ?? [0, 0, 0];
    const light = new THREE.PointLight(LANTERN_LIGHT, candela, 0, 2);
    light.position.set(x, y - 0.1, z);
    scene.add(light);
  }
}

/* ------------------------------------------------------------------------------------------------
 * Room: walls, joinery, window, alcove, back bar, shelves, doorway, lanterns
 * ---------------------------------------------------------------------------------------------- */

export interface RoomHandles {
  lanterns: THREE.Object3D[];
  norenStrips: THREE.Object3D[];
  /** The beckoning cat's raised paw, pivoting at the shoulder about x. */
  beckoning: THREE.Object3D[];
}

type LoadTexture = (path: string, onLoad: (texture: THREE.Texture) => void) => void;

const box = (w: number, h: number, d: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d);
const rbox = (w: number, h: number, d: number, r = 0.02): THREE.BufferGeometry => new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2, h / 2, d / 2));

/** Back-wall posts. The corners stay open so the plaster behind the DOM wordmark (top left) remains light. */
const BACK_POSTS = [-11, -7.6, -4.75, 4.75, 7.6, 11];

export function buildRoom(scene: THREE.Scene, kit: RestaurantKit, loadTexture: LoadTexture): RoomHandles {
  const b = new Batch(false);
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const wallH = CEILING_Y - FLOOR_Y;
  const midY = (CEILING_Y + FLOOR_Y) / 2;
  // Side walls and ceiling run from just behind the back wall to the front wall.
  const roomD = FRONT_Z - (BACK_Z - 1), roomZ = (FRONT_Z + BACK_Z - 1) / 2;
  // Floor, ceiling, walls
  b.add(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), K('floor'), tf(0, FLOOR_Y, 0), { uv: { scale: 4, grain: 0 }, cast: false });
  b.add(new THREE.PlaneGeometry(26, wallH), K('plaster'), tf(0, midY, BACK_Z), { uv: { scale: 5, grain: 0 }, cast: false });
  for (const side of [-1, 1]) {
    b.add(new THREE.PlaneGeometry(roomD, wallH), K('plaster'), tf(side * 13, midY, roomZ, 0, -side * Math.PI / 2), { uv: { scale: 5, grain: 2 }, cast: false });
    b.add(new THREE.PlaneGeometry(roomD, 2.5), K('boards'), tf(side * 12.98, FLOOR_Y + 1.25, roomZ, 0, -side * Math.PI / 2), { uv: { scale: 2.4, grain: 1 }, cast: false });
    b.add(box(0.1, 0.12, roomD), K('cedar'), tf(side * 12.95, FLOOR_Y + 2.52, roomZ), { uv: { scale: 3, grain: 2 } });
    b.add(box(0.2, 0.26, roomD), K('cedar'), tf(side * 12.9, 6.15, roomZ), { uv: { scale: 3, grain: 2 } });
    // Side posts start one bay out from the back corner.
    for (const z of [-5.2, 0.2, 5.6]) b.add(rbox(0.3, wallH, 0.32, 0.03), K('cedar'), tf(side * 12.85, midY, z), { uv: { scale: 3, grain: 1 } });
    for (const z of [-9.2, -6.6, -3.8, -1.2]) shoji(b, kit, 2.45, 3.6, tf(side * 12.93, 2.4, z, 0, -side * Math.PI / 2));
  }
  b.add(new THREE.PlaneGeometry(26, 2.5), K('boards'), tf(0, FLOOR_Y + 1.25, BACK_Z + 0.02), { uv: { scale: 2.4, grain: 1 }, cast: false });
  b.add(rbox(26, 0.12, 0.12, 0.02), K('cedar'), tf(0, FLOOR_Y + 2.52, BACK_Z + 0.08), { uv: { scale: 3, grain: 0 } });
  b.add(new THREE.PlaneGeometry(26, roomD).rotateX(Math.PI / 2), K('ceiling'), tf(0, CEILING_Y, roomZ), { uv: { scale: 4, grain: 0 }, cast: false });
  for (let z = BACK_Z + 1; z < FRONT_Z - 1; z += 3.6) b.add(rbox(26, 0.36, 0.42, 0.03), K('cedar'), tf(0, CEILING_Y - 0.25, z), { uv: { scale: 3, grain: 0 } });
  for (const x of [-11, -4.75, 4.75, 11]) b.add(rbox(0.3, 0.28, roomD, 0.03), K('cedar'), tf(x, CEILING_Y - 0.4, roomZ), { uv: { scale: 3, grain: 2 } });
  for (let z = BACK_Z + 0.4; z < FRONT_Z - 0.2; z += 0.6) b.add(box(26, 0.04, 0.05), K('walnut'), tf(0, CEILING_Y - 0.03, z), { uv: { scale: 3, grain: 0 }, cast: false });
  // Back wall posts, head rail (nageshi) with wedged joints, and kumiko transoms (ranma)
  for (const x of BACK_POSTS) b.add(rbox(0.32, wallH, 0.28, 0.03), K('cedar'), tf(x, midY, BACK_Z + 0.14), { uv: { scale: 3, grain: 1 } });
  b.add(rbox(26, 0.26, 0.24, 0.02), K('cedar'), tf(0, 6.15, BACK_Z + 0.2), { uv: { scale: 3, grain: 0 } });
  for (const x of BACK_POSTS) {
    b.add(rbox(0.12, 0.1, 0.08, 0.01), K('walnut'), tf(x, 6.15, BACK_Z + 0.36));
    b.add(rbox(0.36, 0.06, 0.06, 0.01), K('walnut'), tf(x, 6.33, BACK_Z + 0.32));
  }
  b.add(new THREE.PlaneGeometry(26, 1.08), K('shade'), tf(0, 6.82, BACK_Z + 0.04), { cast: false });
  for (let i = 0; i < BACK_POSTS.length - 1; i++) {
    const x0 = (BACK_POSTS[i] ?? 0) + 0.16, x1 = (BACK_POSTS[i + 1] ?? 0) - 0.16;
    ranma(b, kit, x0, x1, 6.28, 7.02, BACK_Z + 0.12);
  }
  buildWindow(scene, b, kit, loadTexture);
  buildBackBar(scene, b, kit);
  buildAlcove(b, kit, loadTexture, scene);
  buildShelves(b, kit);
  const norenStrips = buildDoorway(scene, b, kit);
  buildScreen(b, kit);
  // No planter in the back-left corner: that part of the room sits behind the DOM wordmark and must stay light.
  for (const [x, z] of [[12.1, -10.9], [-11.6, 5.5]] as const) bamboo(b, kit, x, z);
  const beckoning = buildFrontOfHouse(scene, b, kit);
  b.flush(scene);
  return { lanterns: buildLanterns(scene, kit), norenStrips, beckoning };
}

function shoji(b: Batch, kit: RestaurantKit, w: number, h: number, m: THREE.Matrix4): void {
  b.add(new THREE.PlaneGeometry(w, h), kit.mat('washi'), m, { cast: false });
  const bars: THREE.BufferGeometry[] = [];
  const frame = 0.08;
  for (let i = 0; i <= 4; i++) bars.push(box(0.026, h, 0.035).translate(-w / 2 + (i * w) / 4, 0, 0.02));
  for (let j = 0; j <= 8; j++) bars.push(box(w, 0.026, 0.035).translate(0, -h / 2 + (j * h) / 8, 0.02));
  bars.push(box(w + frame, frame, 0.07).translate(0, h / 2, 0.03), box(w + frame, frame * 1.6, 0.07).translate(0, -h / 2, 0.03));
  bars.push(box(frame, h, 0.07).translate(-w / 2, 0, 0.03), box(frame, h, 0.07).translate(w / 2, 0, 0.03));
  // Kick panel, deep enough to hide the kumiko behind it: bars poking through shimmer as broken dashes.
  bars.push(box(w, 0.6, 0.05).translate(0, -h / 2 + 0.36, 0.025));
  const merged = mergeGeometries(bars);
  bars.forEach((g) => g.dispose());
  if (merged) b.add(merged, kit.mat('hinoki'), m, { uv: { scale: 3, grain: 1 } });
}

/** Kumiko transom: square grid with asa-no-ha diagonals between two posts. */
function ranma(b: Batch, kit: RestaurantKit, x0: number, x1: number, y0: number, y1: number, z: number): void {
  const w = x1 - x0, h = y1 - y0;
  const cells = Math.max(2, Math.round(w / 0.42));
  const cw = w / cells;
  const parts: THREE.BufferGeometry[] = [box(w, 0.05, 0.06).translate(0, -h / 2, 0), box(w, 0.05, 0.06).translate(0, h / 2, 0), box(w, 0.02, 0.03).translate(0, 0, 0)];
  const diag = Math.hypot(cw / 2, h / 2);
  const ang = Math.atan2(h / 2, cw / 2);
  for (let i = 0; i <= cells; i++) parts.push(box(0.02, h, 0.03).translate(-w / 2 + i * cw, 0, 0));
  for (let i = 0; i < cells; i++) {
    const cx = -w / 2 + (i + 0.5) * cw;
    for (const sy of [-1, 1]) {
      for (const sx of [-1, 1]) {
        parts.push(box(diag, 0.014, 0.022).rotateZ(sx * sy * ang).translate(cx + (sx * cw) / 4, (sy * h) / 4, 0));
      }
    }
  }
  const merged = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());
  if (merged) b.add(merged, kit.mat('walnut'), tf((x0 + x1) / 2, (y0 + y1) / 2, z), { uv: { scale: 2, grain: 0 } });
}

/** The garden at night: the photo darkened to a faint cool, moonlit tint (it lights nothing). */
const NIGHT_VIEW = new THREE.Color(0.05, 0.065, 0.1);

function buildWindow(scene: THREE.Scene, b: Batch, kit: RestaurantKit, loadTexture: LoadTexture): void {
  const w = 8.6, h = 4.4, cy = 3.9;
  const view = new THREE.MeshBasicMaterial({ color: new THREE.Color('#0b1018'), fog: false });
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(w, h), view);
  glass.position.set(0, cy, BACK_Z + 0.02);
  scene.add(glass);
  loadTexture('assets/textures/window-garden.jpeg', (t) => {
    view.map = t;
    view.color.copy(NIGHT_VIEW);
    view.needsUpdate = true;
  });
  const bars: THREE.BufferGeometry[] = [];
  const add = (bw: number, bh: number, x: number, y: number, d = 0.12, z = 0.06): void => {
    bars.push(box(bw, bh, d).translate(x, y, z));
  };
  add(w + 0.5, 0.26, 0, h / 2 + 0.1, 0.22);
  add(w + 0.7, 0.14, 0, -h / 2 - 0.06, 0.2, 0.1);
  add(0.26, h + 0.4, -w / 2 - 0.12, 0, 0.22);
  add(0.26, h + 0.4, w / 2 + 0.12, 0, 0.22);
  for (let i = 1; i < 4; i++) add(0.08, h, -w / 2 + (i * w) / 4, 0);
  for (let i = 0; i < 24; i++) add(0.022, 0.7, -w / 2 + (i + 0.5) * (w / 24), h / 2 - 0.35, 0.05);
  add(w, 0.05, 0, h / 2 - 0.7, 0.06);
  const merged = mergeGeometries(bars);
  bars.forEach((g) => g.dispose());
  if (merged) b.add(merged, kit.mat('walnut'), tf(0, cy, BACK_Z), { uv: { scale: 2.5, grain: 0 } });
  // Sliding shoji half drawn over the window edges, and a bamboo blind rolled two thirds up.
  for (const side of [-1, 1]) shoji(b, kit, 1.25, h - 0.05, tf(side * (w / 2 - 0.62), cy, BACK_Z + 0.2));
  const blindH = 1.15;
  b.add(new THREE.PlaneGeometry(w - 2.6, blindH), kit.mat('sudare'), tf(0, cy + h / 2 - 0.78 - blindH / 2 + 0.43, BACK_Z + 0.32), { uv: { scale: 1.2, grain: 0 }, cast: false });
  b.add(new THREE.CylinderGeometry(0.06, 0.06, w - 2.5, 14).rotateZ(Math.PI / 2), kit.mat('straw'), tf(0, cy + h / 2 - 0.78 - blindH + 0.43, BACK_Z + 0.33));
  b.add(rbox(w - 2.4, 0.08, 0.06, 0.02), kit.mat('walnut'), tf(0, cy + h / 2 - 0.3, BACK_Z + 0.32));
  for (const x of [-2.2, 2.2]) {
    b.add(new THREE.CylinderGeometry(0.012, 0.012, 0.9, 6), kit.mat('rope'), tf(x, cy + h / 2 - 0.75, BACK_Z + 0.36));
    b.add(new THREE.SphereGeometry(0.035, 10, 8), kit.mat('rope'), tf(x, cy + h / 2 - 1.22, BACK_Z + 0.36));
  }
}

/** Chef's back bar under the window: hinoki cupboards with washi doors, sake, ceramics and a reclining sculpture. */
function buildBackBar(scene: THREE.Scene, b: Batch, kit: RestaurantKit): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const z = BACK_Z + 0.42, top = 1.22;
  // Light hinoki carcass with washi sliding doors: the back bar sits behind the DOM header on portrait screens, so it
  // stays the lightest thing there (the wordmark's paper glow in style.css does the rest in the lantern-lit room).
  b.add(rbox(9.1, top - FLOOR_Y - 0.08, 0.66, 0.03), K('hinoki'), tf(0, (top - 0.08 + FLOOR_Y) / 2, z), { uv: { scale: 2.5, grain: 0 } });
  const doorY = top - 0.98;
  for (let i = 0; i < 6; i++) {
    const x = -3.9 + i * 1.56;
    b.add(new THREE.PlaneGeometry(1.36, 1.44), K('washi'), tf(x, doorY, z + 0.335));
    for (const dx of [-0.69, 0, 0.69]) b.add(box(0.04, 1.5, 0.03), K('walnut'), tf(x + dx, doorY, z + 0.345), { uv: { scale: 1.5, grain: 1 } });
    for (const dy of [-0.73, 0.73]) b.add(box(1.42, 0.04, 0.03), K('walnut'), tf(x, doorY + dy, z + 0.345), { uv: { scale: 1.5, grain: 0 } });
    b.add(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 16).rotateX(Math.PI / 2), K('brass'), tf(x + (i % 2 ? -0.5 : 0.5), doorY, z + 0.35));
  }
  b.add(rbox(9.15, 0.09, 0.78, 0.025), K('hinoki'), tf(0, top - 0.045, z + 0.04), { uv: { scale: 3, grain: 0 } });
  b.add(rbox(9.1, 0.05, 0.05, 0.02), K('brass'), tf(0, top - 0.12, z + 0.42));
  // Plinth and reclining figure sculpture, silhouetted against the garden.
  b.add(rbox(1.7, 0.16, 0.5, 0.03), K('walnut'), tf(0, top + 0.08, z), { uv: { scale: 1.5, grain: 0 } });
  // The hero figure geometry, shared (not merged), at sculpture scale.
  const sculpture = new THREE.Mesh(kit.heroFigure(), K('figure'));
  sculpture.position.set(0.05, top + 0.16, z);
  sculpture.rotation.y = 0.08;
  sculpture.scale.setScalar(0.32);
  scene.add(sculpture);
  // Sake bottles with blank washi labels, torso flasks and cups.
  const bottles: [number, MaterialName, number][] = [[-3.95, 'bottleGreen', 1], [-3.7, 'bottleAmber', 0.95], [-3.45, 'bottleGreen', 1.04], [-3.2, 'bottleAmber', 0.9], [3.2, 'bottleAmber', 1], [3.45, 'bottleGreen', 0.94], [3.7, 'bottleAmber', 1.05]];
  const isshobin = lathe([[0, 0], [0.075, 0], [0.085, 0.02], [0.085, 0.38], [0.07, 0.45], [0.03, 0.54], [0.026, 0.6], [0.03, 0.63], [0, 0.63]], 24);
  const labelBand = new THREE.CylinderGeometry(0.087, 0.087, 0.17, 24, 1, true);
  for (const [x, mat, s] of bottles) {
    b.add(isshobin, K(mat), tf(x, top, z + 0.05, 0, 0, 0, s));
    b.add(labelBand, K('label'), tf(x, top + 0.2 * s, z + 0.05, 0, x * 2, 0, s));
    b.add(new THREE.CylinderGeometry(0.032, 0.032, 0.035, 12), K('lacquerRed'), tf(x, top + 0.635 * s, z + 0.05));
  }
  for (const [x, zz] of [[-2.55, 0.12], [-2.25, 0.06], [2.3, 0.1], [2.6, 0.04]] as const) b.add(kit.tokkuri().clone(), K('figure'), tf(x, top, z + zz, 0, x, 0, 1.1));
  const cup = lathe([[0, 0], [0.035, 0], [0.04, 0.01], [0.055, 0.06], [0.05, 0.062], [0.035, 0.02], [0, 0.018]], 20);
  for (const [x, zz] of [[-1.95, 0.18], [-1.8, 0.1], [1.9, 0.15], [2.05, 0.2]] as const) b.add(cup, K('celadon'), tf(x, top, z + zz));
  const bowl = lathe([[0, 0], [0.09, 0], [0.1, 0.012], [0.17, 0.08], [0.165, 0.085], [0.09, 0.03], [0, 0.025]], 28);
  for (let i = 0; i < 4; i++) b.add(bowl, K(i % 2 ? 'ivory' : 'emerald'), tf(-1.3, top + i * 0.05, z - 0.02, 0, i, 0, 1 - i * 0.04));
  for (let i = 0; i < 3; i++) b.add(bowl, K(i % 2 ? 'coral' : 'ivory'), tf(1.35, top + i * 0.05, z - 0.02, 0, i, 0, 1 - i * 0.04));
  // Small straw-wrapped sake casks (komodaru) at the ends.
  const cask = new THREE.CylinderGeometry(0.26, 0.26, 0.44, 24);
  for (const x of [-4.3, 4.3]) {
    b.add(cask, K('straw'), tf(x, top + 0.22, z - 0.02));
    b.add(new THREE.CylinderGeometry(0.265, 0.265, 0.16, 24, 1, true), K('label'), tf(x, top + 0.24, z - 0.02, 0, x > 0 ? 0.3 : -0.3, 0));
    for (const y of [0.06, 0.38]) b.add(new THREE.TorusGeometry(0.262, 0.012, 6, 24).rotateX(Math.PI / 2), K('rope'), tf(x, top + y, z - 0.02));
  }
}

/** Tokonoma: raised display board, lintel and natural corner post; hanging scroll and a torso vase with ikebana. */
function buildAlcove(b: Batch, kit: RestaurantKit, loadTexture: LoadTexture, scene: THREE.Scene): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const cx = -6.175, w = 2.52, z = BACK_Z + 0.36;
  b.add(rbox(w, 0.12, 0.72, 0.02), K('walnut'), tf(cx, FLOOR_Y + 2.62, z), { uv: { scale: 2, grain: 0 } });
  b.add(rbox(w, 0.1, 0.07, 0.02), K('lacquerBlack'), tf(cx, FLOOR_Y + 2.57, z + 0.37));
  b.add(rbox(w, 0.34, 0.12, 0.02), K('cedar'), tf(cx, 5.45, z + 0.1), { uv: { scale: 2, grain: 0 } });
  b.add(new THREE.PlaneGeometry(w, 4.4), K('plaster'), tf(cx, 3.35, BACK_Z + 0.04), { uv: { scale: 3, grain: 0 }, cast: false });
  const scroll = new THREE.Group();
  const art = new THREE.MeshStandardMaterial({ color: '#f3ead6', roughness: 0.9 });
  kit.own(art);
  const silk = K('emerald');
  const rod = K('lacquerBlack');
  const back = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 3.4), silk);
  const paperMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 2.5), art);
  paperMesh.position.set(0, -0.05, 0.01);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.7, 12), rod);
  top.rotation.z = Math.PI / 2;
  top.position.y = 1.72;
  const bottom = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.75, 12), rod);
  bottom.rotation.z = Math.PI / 2;
  bottom.position.y = -1.72;
  const cord = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.008, 4, 24, Math.PI), rod);
  cord.position.y = 1.7;
  scroll.add(back, paperMesh, top, bottom, cord);
  scroll.position.set(cx, 3.35, BACK_Z + 0.08);
  scene.add(scroll);
  loadTexture('assets/textures/scroll-wave.jpeg', (t) => {
    art.map = t;
    art.color.set('#ffffff');
    art.needsUpdate = true;
  });
  const board = FLOOR_Y + 2.68;
  b.add(kit.torsoVase().clone(), K('figure'), tf(cx - 0.72, board, z + 0.04, 0, 0.5, 0, 0.62));
  ikebana(b, kit, cx - 0.72, board + 0.56, z + 0.04, 0.85, 7);
  const koro = lathe([[0, 0], [0.12, 0], [0.13, 0.02], [0.17, 0.1], [0.15, 0.16], [0.09, 0.17], [0, 0.16]], 24);
  b.add(koro, K('celadon'), tf(cx + 0.72, board, z + 0.08));
  b.add(rbox(0.5, 0.04, 0.3, 0.012), K('lacquerBlack'), tf(cx + 0.72, board - 0.0, z + 0.08));
}

/** Staggered display shelves (chigaidana) with an upper cupboard, holding torso flasks, bowls and plates. */
function buildShelves(b: Batch, kit: RestaurantKit): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const cx = 6.175, z = BACK_Z + 0.34;
  const r = rng(5);
  b.add(rbox(2.5, 0.7, 0.55, 0.02), K('walnut'), tf(cx, 5.25, z), { uv: { scale: 2, grain: 0 } });
  for (const x of [-0.6, 0.6]) b.add(rbox(1.16, 0.56, 0.02, 0.01), K('washi'), tf(cx + x, 5.25, z + 0.28), { cast: false });
  b.add(rbox(2.5, 0.55, 0.55, 0.02), K('walnut'), tf(cx, FLOOR_Y + 2.9, z), { uv: { scale: 2, grain: 0 } });
  const shelves: [number, number, number][] = [[-0.75, 2.25, 1.0], [0.55, 2.65, 1.4], [0, 3.75, 2.45]];
  for (const [x, y, w] of shelves) b.add(rbox(w, 0.08, 0.5, 0.02), K('hinoki'), tf(cx + x, y, z), { uv: { scale: 2, grain: 0 } });
  b.add(rbox(0.08, 0.4, 0.08, 0.01), K('walnut'), tf(cx - 0.2, 2.45, z));
  const glazes: MaterialName[] = ['emerald', 'ivory', 'coral', 'inkGlaze', 'ochre', 'celadon'];
  const vase = lathe([[0, 0], [0.13, 0], [0.16, 0.08], [0.15, 0.3], [0.07, 0.42], [0.05, 0.5], [0.065, 0.52], [0, 0.52]], 24);
  const jar = lathe([[0, 0], [0.12, 0], [0.18, 0.1], [0.17, 0.22], [0.1, 0.27], [0.1, 0.3], [0, 0.3]], 24);
  const plate = lathe([[0, 0], [0.2, 0], [0.23, 0.02], [0.24, 0.035], [0, 0.03]], 28);
  const place = (x: number, y: number): void => {
    const kind = Math.floor(r() * 4);
    const mat = K(glazes[Math.floor(r() * glazes.length)] ?? 'ivory');
    if (kind === 0) b.add(vase, mat, tf(cx + x, y, z));
    else if (kind === 1) b.add(jar, mat, tf(cx + x, y, z));
    else if (kind === 2) {
      b.add(plate, mat, tf(cx + x, y + 0.2, z - 0.05, Math.PI / 2 - 0.25, 0, 0));
      b.add(rbox(0.12, 0.08, 0.1, 0.01), K('walnut'), tf(cx + x, y + 0.04, z + 0.02));
    } else b.add(kit.tokkuri().clone(), K('figure'), tf(cx + x, y, z, 0, r() * 3, 0, 1.2));
  };
  for (const x of [-1.05, -0.5]) place(x, 2.29);
  for (const x of [0.1, 0.55, 1.0]) place(x, 2.69);
  for (const x of [-1.0, -0.45, 0.05, 0.5, 1.0]) place(x, 3.79);
  b.add(kit.torsoVase().clone(), K('figure'), tf(cx + 0.95, FLOOR_Y + 3.18, z, 0, -0.4, 0, 0.5));
  b.add(jar, K('ochre'), tf(cx - 0.6, FLOOR_Y + 3.18, z, 0, 0, 0, 1.3));
}

/** Kitchen doorway with frame, warm glow beyond, and the emerald seigaiha noren. Returns the swaying strips. */
function buildDoorway(scene: THREE.Scene, b: Batch, kit: RestaurantKit): THREE.Object3D[] {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const cx = -9.3, z = BACK_Z;
  b.add(new THREE.PlaneGeometry(2.8, 6.6), K('kitchen'), tf(cx, FLOOR_Y + 3.3, z + 0.03), { cast: false, receive: false });
  for (const s of [-1, 1]) b.add(rbox(0.2, 6.7, 0.3, 0.02), K('cedar'), tf(cx + s * 1.5, FLOOR_Y + 3.35, z + 0.16), { uv: { scale: 3, grain: 1 } });
  b.add(rbox(3.3, 0.3, 0.34, 0.02), K('cedar'), tf(cx, FLOOR_Y + 6.75, z + 0.18), { uv: { scale: 3, grain: 0 } });
  b.add(rbox(3.0, 0.1, 0.5, 0.02), K('stone'), tf(cx, FLOOR_Y + 0.05, z + 0.3));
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
  const cloth = kit.own(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, side: THREE.DoubleSide }));
  kit.own(tex);
  const strips = 4;
  const width = 2.6;
  const g = new THREE.Group();
  g.position.set(cx, 4.95, z + 0.34);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, width + 0.4, 10), K('lacquerBlack'));
  rod.rotation.z = Math.PI / 2;
  g.add(rod);
  const out: THREE.Object3D[] = [];
  for (let i = 0; i < strips; i++) {
    const geo = new THREE.PlaneGeometry(width / strips - 0.04, 1.9, 2, 6).translate(0, -0.95, 0);
    const uv = geo.getAttribute('uv');
    for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / strips);
    const strip = new THREE.Mesh(geo, cloth);
    strip.position.x = -width / 2 + (i + 0.5) * (width / strips);
    strip.castShadow = true;
    g.add(strip);
    out.push(strip);
  }
  scene.add(g);
  return out;
}

/** Six-panel folding screen with gold leaf, waves and pine, standing in the right bay. */
function buildScreen(b: Batch, kit: RestaurantKit): void {
  const tex = canvasTex(1024, 512, screenDraw);
  const paint = kit.own(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45, metalness: 0.35 }));
  kit.own(tex);
  const panels = 6, pw = 0.56, ph = 3.1, cx = 9.3, z = BACK_Z + 0.7, y0 = FLOOR_Y;
  for (let i = 0; i < panels; i++) {
    const ang = i % 2 ? -0.32 : 0.32;
    const x = cx - (panels * pw * Math.cos(0.32)) / 2 + (i + 0.5) * pw * Math.cos(0.32);
    const panel = new THREE.PlaneGeometry(pw, ph);
    const uv = panel.getAttribute('uv');
    for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / panels);
    const m = tf(x, y0 + ph / 2 + 0.06, z + (i % 2 ? 0.09 : -0.09), 0, ang, 0);
    b.add(panel, paint, m, { cast: false });
    b.add(rbox(pw + 0.04, ph + 0.06, 0.03, 0.01), kit.mat('lacquerBlack'), m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, -0.02)));
  }
}

function screenDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = rng(141);
  const leaf = 32;
  for (let y = 0; y < h; y += leaf) {
    for (let x = 0; x < w; x += leaf) {
      const t = 0.9 + r() * 0.12;
      ctx.fillStyle = `rgb(${Math.round(214 * t)},${Math.round(172 * t)},${Math.round(92 * t)})`;
      ctx.fillRect(x, y, leaf, leaf);
    }
  }
  ctx.globalAlpha = 0.25;
  ctx.strokeStyle = '#8a6a32';
  for (let y = 0; y < h; y += leaf) ctx.strokeRect(0, y, w, leaf);
  ctx.globalAlpha = 1;
  // Bands of mist (suyari-gasumi)
  ctx.fillStyle = 'rgba(255,240,200,0.55)';
  for (const [y, x0, x1] of [[0.18, 0.05, 0.6], [0.3, 0.45, 0.98], [0.5, 0.0, 0.35]] as const) {
    ctx.beginPath();
    ctx.roundRect(x0 * w, y * h, (x1 - x0) * w, h * 0.07, h * 0.035);
    ctx.fill();
  }
  // Emerald waves along the bottom
  seigaiha(ctx, 0, h * 0.74, w, h * 0.26, 28, '#2a7262', PALETTE.emerald);
  ctx.fillStyle = 'rgba(245,238,221,0.9)';
  for (let i = 0; i < 9; i++) {
    ctx.beginPath();
    const x = (i + 0.3) * (w / 9);
    ctx.arc(x, h * 0.75, 18, Math.PI, 0);
    ctx.fill();
  }
  // Pine: trunk and needle clusters
  ctx.strokeStyle = '#4a2f1c';
  ctx.lineCap = 'round';
  ctx.lineWidth = 26;
  ctx.beginPath();
  ctx.moveTo(w * 0.72, h * 0.78);
  ctx.bezierCurveTo(w * 0.66, h * 0.55, w * 0.8, h * 0.42, w * 0.62, h * 0.22);
  ctx.stroke();
  ctx.lineWidth = 12;
  for (const [x0, y0, x1, y1] of [[0.67, 0.45, 0.45, 0.36], [0.7, 0.33, 0.9, 0.24], [0.64, 0.26, 0.5, 0.16]] as const) {
    ctx.beginPath();
    ctx.moveTo(x0 * w, y0 * h);
    ctx.quadraticCurveTo(((x0 + x1) / 2) * w, (y0 - 0.06) * h, x1 * w, y1 * h);
    ctx.stroke();
  }
  for (const [x, y, s] of [[0.45, 0.33, 1], [0.52, 0.29, 0.8], [0.9, 0.21, 1], [0.82, 0.25, 0.8], [0.5, 0.13, 0.9], [0.62, 0.19, 1.1], [0.72, 0.4, 0.8]] as const) {
    ctx.fillStyle = '#1f5e4f';
    ctx.beginPath();
    ctx.ellipse(x * w, y * h, 70 * s, 26 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2e7a64';
    ctx.beginPath();
    ctx.ellipse(x * w, y * h - 8 * s, 52 * s, 14 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // Vermilion sun
  ctx.fillStyle = PALETTE.coral;
  ctx.beginPath();
  ctx.arc(w * 0.22, h * 0.3, 46, 0, Math.PI * 2);
  ctx.fill();
}

/* ------------------------------------------------------------------------------------------------
 * Front of house: the wall behind the guests, entrance, windows and waiting area
 * ---------------------------------------------------------------------------------------------- */

const DOOR_HALF = 1.9;
/** Front-wall posts; the inner pair frames the entrance, their inner faces on the jambs. */
const FRONT_POSTS = [-11, -7.6, -(DOOR_HALF + 0.16), DOOR_HALF + 0.16, 7.6, 11];
/** A door leaf overlaps the middle and its jamb a little, so the pair closes the opening. */
const LEAF_W = DOOR_HALF + 0.08;
const DOOR_TOP = FLOOR_Y + 4.2;

/** A front-wall piece facing into the room (-z). */
const facing = (x: number, y: number, z: number): THREE.Matrix4 => tf(x, y, z, 0, Math.PI);

/** Street picture pane facing into the room, its UVs taken from its world position (see streetDraw). */
function streetPane(w: number, h: number, cx: number, cy: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h);
  const p = g.getAttribute('position'), uv = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++) uv.setXY(i, (8 - cx + p.getX(i)) / 16, (cy + p.getY(i) - FLOOR_Y) / 8);
  return g;
}

/**
 * Front of house behind the guests: the closing wall with a lattice-door entrance onto the night lane, koshi windows,
 * a register with a beckoning cat, a waiting bench, a raised tatami room, tables, menu tags and lanterns. Returns the
 * cat's swinging paw.
 */
function buildFrontOfHouse(scene: THREE.Scene, b: Batch, kit: RestaurantKit): THREE.Object3D[] {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const wallH = CEILING_Y - FLOOR_Y, midY = (CEILING_Y + FLOOR_Y) / 2;
  // The plaster stops at the outer edges of the door jambs and above the lintel: their front faces lie in its plane.
  const jambX = DOOR_HALF + 0.22, lintelTop = DOOR_TOP + 0.2;
  const sideW = 13 - jambX, sideX = (13 + jambX) / 2;
  for (const s of [-1, 1]) {
    b.add(new THREE.PlaneGeometry(sideW, wallH), K('plaster'), facing(s * sideX, midY, FRONT_Z), { uv: { scale: 5, grain: 0 } });
    b.add(new THREE.PlaneGeometry(13 - DOOR_HALF - 0.02, 2.5), K('boards'), facing(s * ((13 + DOOR_HALF) / 2 - 0.01), FLOOR_Y + 1.25, FRONT_Z - 0.02), { uv: { scale: 2.4, grain: 1 } });
    b.add(rbox(13 - DOOR_HALF - 0.1, 0.12, 0.12, 0.02), K('cedar'), tf(s * ((13 + DOOR_HALF) / 2 - 0.05), FLOOR_Y + 2.52, FRONT_Z - 0.08), { uv: { scale: 3, grain: 0 } });
    // Corner posts, and the side walls' posts and shoji carried on to the front.
    for (const z of [FRONT_Z - 6, FRONT_Z - 0.16]) b.add(rbox(0.3, wallH, 0.32, 0.03), K('cedar'), tf(s * 12.85, midY, z), { uv: { scale: 3, grain: 1 } });
    for (const dz of [10, 7.4, 4.6, 2]) shoji(b, kit, 2.45, 3.6, tf(s * 12.93, 2.4, FRONT_Z - dz, 0, -s * Math.PI / 2));
    frontWindow(b, kit, s * 4.83);
  }
  b.add(new THREE.PlaneGeometry(jambX * 2, CEILING_Y - lintelTop), K('plaster'), facing(0, (CEILING_Y + lintelTop) / 2, FRONT_Z), { uv: { scale: 5, grain: 0 } });
  // Posts, head rail with wedged joints and kumiko transoms, as on the back wall.
  for (const x of FRONT_POSTS) b.add(rbox(0.32, wallH, 0.28, 0.03), K('cedar'), tf(x, midY, FRONT_Z - 0.14), { uv: { scale: 3, grain: 1 } });
  // The rail stops at the corner posts' inner faces: running into them would put its front face in their front plane.
  b.add(rbox(25.4, 0.26, 0.24, 0.02), K('cedar'), tf(0, 6.15, FRONT_Z - 0.2), { uv: { scale: 3, grain: 0 } });
  for (const x of FRONT_POSTS) {
    b.add(rbox(0.12, 0.1, 0.08, 0.01), K('walnut'), tf(x, 6.15, FRONT_Z - 0.36));
    b.add(rbox(0.36, 0.06, 0.06, 0.01), K('walnut'), tf(x, 6.33, FRONT_Z - 0.32));
  }
  b.add(new THREE.PlaneGeometry(26, 1.08), K('shade'), facing(0, 6.82, FRONT_Z - 0.04));
  for (let i = 0; i < FRONT_POSTS.length - 1; i++) ranma(b, kit, (FRONT_POSTS[i] ?? 0) + 0.16, (FRONT_POSTS[i + 1] ?? 0) - 0.16, 6.28, 7.02, FRONT_Z - 0.12);
  buildEntrance(b, kit);
  const paw = buildRegister(scene, b, kit, 3.7, FRONT_Z - 0.65);
  niwaki(b, kit, 6.65, FRONT_Z - 0.75, 13);
  umbrellaStand(b, kit, -2.95, FRONT_Z - 0.6);
  bench(b, kit, -5.1, FRONT_Z - 0.62);
  buildZashiki(b, kit);
  diningTable(b, kit, -9.4, FRONT_Z - 3.6, 2);
  for (const x of [-4.9, 4.9]) diningTable(b, kit, x, FRONT_Z - 4.5, 1);
  bamboo(b, kit, -11.9, FRONT_Z - 1.1);
  menuTags(b, kit, -10.75, -7.85, 2.45, 3);
  menuTags(b, kit, 7.85, 10.75, 2.45, 0);
  const lantern = chochinParts();
  for (const [x, y, dz, mat] of [[-9.4, 3.9, 3.6, 'chochinIvory'], [10.4, 3.9, 2.85, 'chochinIvory'], [4.85, 4.5, 2.6, 'chochinCoral'], [-4.85, 4.5, 2.6, 'chochinCoral']] as const) {
    chochin(b, kit, lantern, x, y, FRONT_Z - dz, K(mat));
  }
  return [paw];
}

/** Entrance: cedar reveals through the wall, lintel and threshold, two koshi doors (one slid open onto the lane), noren and sign. */
function buildEntrance(b: Batch, kit: RestaurantKit): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const doorH = DOOR_TOP - FLOOR_Y;
  for (const s of [-1, 1]) b.add(box(0.22, doorH + 0.2, 0.64), K('cedar'), tf(s * (DOOR_HALF + 0.11), FLOOR_Y + (doorH + 0.2) / 2, FRONT_Z + 0.32), { uv: { scale: 3, grain: 1 } });
  b.add(box(DOOR_HALF * 2, 0.2, 0.64), K('cedar'), tf(0, DOOR_TOP + 0.1, FRONT_Z + 0.32), { uv: { scale: 3, grain: 0 } });
  b.add(rbox(DOOR_HALF * 2 + 0.6, 0.3, 0.3, 0.02), K('cedar'), tf(0, DOOR_TOP + 0.15, FRONT_Z - 0.15), { uv: { scale: 3, grain: 0 } });
  b.add(box(DOOR_HALF * 2, 0.06, 0.64), K('walnut'), tf(0, FLOOR_Y + 0.03, FRONT_Z + 0.32), { uv: { scale: 2, grain: 0 } });
  // The right leaf closed (its edge just inside the jamb), the left one slid open behind the wall.
  slidingDoor(b, kit, DOOR_HALF + 0.04 - LEAF_W / 2, FRONT_Z + 0.44);
  slidingDoor(b, kit, -(DOOR_HALF + 0.05), FRONT_Z + 0.22);
  // The lane beyond: paving through the doorway and the night picture plane.
  b.add(box(7.4, 0.06, 1.5), K('tataki'), tf(0, FLOOR_Y + 0.01, FRONT_Z + 0.75), { uv: { scale: 1.6, grain: 0 } });
  b.add(streetPane(7.4, 6.4, 0, FLOOR_Y + 3.2), K('street'), facing(0, FLOOR_Y + 3.2, FRONT_Z + 1.5));
  b.add(box(DOOR_HALF * 2 + 0.4, 0.05, 1.7), K('tataki'), tf(0, FLOOR_Y + 0.015, FRONT_Z - 0.85), { uv: { scale: 1.6, grain: 0 } });
  b.add(box(2.0, 0.02, 5.2), K('runner'), tf(0, FLOOR_Y + 0.01, FRONT_Z - 4.4));
  // Noren on a lacquered rod just inside the lintel, its ends set into the door posts (front faces at FRONT_Z - 0.28).
  const strips = 3, nw = (DOOR_HALF * 2 + 0.2) / strips, len = 1.0;
  b.add(new THREE.CylinderGeometry(0.035, 0.035, DOOR_HALF * 2 + 0.5, 10).rotateZ(Math.PI / 2), K('lacquerBlack'), tf(0, DOOR_TOP - 0.06, FRONT_Z - 0.27));
  for (let i = 0; i < strips; i++) {
    const g = new THREE.PlaneGeometry(nw - 0.05, len).translate(0, -len / 2, 0);
    const uv = g.getAttribute('uv');
    for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / strips);
    b.add(g, K('norenFront'), facing((nw * strips) / 2 - (i + 0.5) * nw, DOOR_TOP - 0.08, FRONT_Z - 0.3));
  }
  const ky = DOOR_TOP + 1.25;
  b.add(rbox(3.3, 0.95, 0.1, 0.02), K('walnut'), tf(0, ky, FRONT_Z - 0.06));
  b.add(new THREE.PlaneGeometry(3.1, 0.78), K('kanban'), facing(0, ky, FRONT_Z - 0.114));
}

/** Koshi door leaf on a track at z: cedar frame and kick board, fine vertical bars open onto the night lane. */
function slidingDoor(b: Batch, kit: RestaurantKit, x: number, z: number): void {
  const w = LEAF_W, h = DOOR_TOP - FLOOR_Y - 0.08, y = FLOOR_Y + 0.06 + h / 2;
  const bars: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) bars.push(box(0.1, h, 0.08).translate(s * (w / 2 - 0.05), 0, 0));
  bars.push(box(w, 0.1, 0.08).translate(0, h / 2 - 0.05, 0), box(w, 0.9, 0.06).translate(0, -h / 2 + 0.45, 0.01));
  for (let i = 1; i < 14; i++) bars.push(box(0.03, h - 1, 0.04).translate(-w / 2 + (i * w) / 14, 0.4, 0.04));
  for (const dy of [0.35, -0.8]) bars.push(box(w - 0.1, 0.04, 0.03).translate(0, dy, 0.03));
  const merged = mergeGeometries(bars);
  bars.forEach((g) => g.dispose());
  if (merged) b.add(merged, kit.mat('cedar'), facing(x, y, z), { uv: { scale: 2, grain: 1 } });
}

/** Front window onto the night lane: walnut frame and koshi lattice over the street picture. */
function frontWindow(b: Batch, kit: RestaurantKit, cx: number): void {
  const w = 4.4, y0 = FLOOR_Y + 2.62, y1 = FLOOR_Y + 6.4, h = y1 - y0, cy = (y0 + y1) / 2;
  b.add(streetPane(w, h, cx, cy), kit.mat('street'), facing(cx, cy, FRONT_Z - 0.02));
  const bars: THREE.BufferGeometry[] = [];
  const add = (bw: number, bh: number, x: number, y: number, d = 0.22, z = 0.07): void => {
    bars.push(box(bw, bh, d).translate(x, y, z));
  };
  add(w + 0.5, 0.26, 0, h / 2 + 0.1);
  add(w + 0.7, 0.14, 0, -h / 2 - 0.06, 0.24, 0.1);
  for (const s of [-1, 1]) add(0.26, h + 0.4, s * (w / 2 + 0.12), 0);
  for (let i = 1; i < 28; i++) add(0.035, h, -w / 2 + (i * w) / 28, 0, 0.05, 0.1);
  for (const y of [-h / 6, h / 3]) add(w, 0.04, 0, y, 0.04, 0.12);
  const merged = mergeGeometries(bars);
  bars.forEach((g) => g.dispose());
  if (merged) b.add(merged, kit.mat('walnut'), facing(cx, cy, FRONT_Z), { uv: { scale: 2.5, grain: 0 } });
}

/** Register counter (choba) by the door: walnut with emerald glazed panels, a beckoning cat, a bowl of candies and a desk bell. */
function buildRegister(scene: THREE.Scene, b: Batch, kit: RestaurantKit, x: number, z: number): THREE.Object3D {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const top = FLOOR_Y + 2;
  b.add(rbox(2.4, 1.92, 0.9, 0.03), K('walnut'), tf(x, FLOOR_Y + 0.96, z), { uv: { scale: 2, grain: 0 } });
  for (const dx of [-0.58, 0.58]) {
    b.add(new THREE.PlaneGeometry(1.0, 1.3), K('emerald'), facing(x + dx, FLOOR_Y + 1.05, z - 0.455));
    for (const fx of [-0.52, 0.52]) b.add(box(0.05, 1.4, 0.03), K('hinoki'), tf(x + dx + fx, FLOOR_Y + 1.05, z - 0.465), { uv: { scale: 1.5, grain: 1 } });
    // Rails fit between the stiles: overlapping them would leave coplanar faces with crossing grain.
    for (const fy of [-0.67, 0.67]) b.add(box(0.99, 0.05, 0.03), K('hinoki'), tf(x + dx, FLOOR_Y + 1.05 + fy, z - 0.465), { uv: { scale: 1.5, grain: 0 } });
  }
  b.add(rbox(2.6, 0.08, 1.1, 0.025), K('hinoki'), tf(x, top - 0.04, z - 0.04), { uv: { scale: 2, grain: 0 } });
  const paw = manekiNeko(scene, b, kit, x + 0.72, top, z - 0.05);
  const bowl = lathe([[0, 0], [0.12, 0], [0.14, 0.02], [0.27, 0.13], [0.26, 0.14], [0.12, 0.045], [0, 0.04]], 24);
  b.add(bowl, K('celadon'), tf(x - 0.6, top, z - 0.1));
  const candy = new THREE.IcosahedronGeometry(0.045, 1);
  const colours: MaterialName[] = ['coral', 'ivory', 'emerald', 'ochre'];
  const r = rng(181);
  for (let i = 0; i < 14; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.16;
    b.add(candy, K(colours[i % colours.length] ?? 'coral'), tf(x - 0.6 + Math.cos(a) * d, top + 0.08 + (0.16 - d) * 0.3 + r() * 0.03, z - 0.1 + Math.sin(a) * d));
  }
  const bell = lathe([[0, 0], [0.09, 0], [0.09, 0.012], [0.07, 0.05], [0.03, 0.08], [0.014, 0.1], [0, 0.1]], 20);
  b.add(bell, K('brass'), tf(x + 0.05, top, z - 0.3));
  return paw;
}

/** Flat-colour swatches along the bottom edge of the cat atlas's head band (hidden inside the collar). */
const NEKO_SWATCH = { white: 0, pink: 1, red: 2, orange: 3, black: 4, gold: 5 } as const;
const NEKO_SWATCH_COLOURS = ['#f7f1e3', '#f2a0a0', '#c8322a', '#e58a3a', '#221a17', '#e0b040'];

/** Point every UV of `g` at one swatch of the cat atlas: a flat glaze colour (constant UVs sample the top mip). */
function nekoSwatch(g: THREE.BufferGeometry, name: keyof typeof NEKO_SWATCH): THREE.BufferGeometry {
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (16 + 32 * NEKO_SWATCH[name]) / 512, 1 - 250 / 512);
  return g;
}

/** Squeeze the UVs of `g` into the atlas rectangle starting at (u0, v0). */
function nekoRegion(g: THREE.BufferGeometry, u0: number, v0: number, du: number, dv: number): THREE.BufferGeometry {
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * du, v0 + uv.getY(i) * dv);
  return g;
}

/**
 * Painted glaze of the beckoning cat, one 512 atlas: the top half wraps the head sphere (face at u = 0.75, the front),
 * the bottom quarters hold the body lathe (front at its u = 0.5), the raised paw sphere and the koban coin face.
 */
function nekoDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = NEKO_SWATCH_COLOURS[0] ?? '#fff';
  ctx.fillRect(0, 0, w, h);
  const blob = (x: number, y: number, rx: number, ry: number, colour: string, seed: number): void => {
    const r = rng(seed);
    ctx.fillStyle = colour;
    ctx.beginPath();
    for (let i = 0; i <= 12; i++) {
      const a = (i / 12) * Math.PI * 2, k = 0.8 + r() * 0.35;
      const px = x + Math.cos(a) * rx * k, py = y + Math.sin(a) * ry * k;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.quadraticCurveTo(x + Math.cos(a - 0.26) * rx * 1.12 * k, y + Math.sin(a - 0.26) * ry * 1.12 * k, px, py);
    }
    ctx.fill();
  };
  // Head: calico patches on the crown, then the face.
  const fx = 384, fy = 124;
  blob(322, 66, 30, 24, '#221a17', 3);
  blob(446, 58, 26, 20, '#e58a3a', 5);
  blob(150, 70, 40, 30, '#e58a3a', 7);
  blob(214, 50, 22, 18, '#221a17', 9);
  for (const s of [-1, 1]) {
    const blush = ctx.createRadialGradient(fx + s * 50, fy + 24, 0, fx + s * 50, fy + 24, 15);
    blush.addColorStop(0, 'rgba(240,130,130,0.55)');
    blush.addColorStop(1, 'rgba(240,130,130,0)');
    ctx.fillStyle = blush;
    ctx.fillRect(fx + s * 50 - 15, fy + 9, 30, 30);
    ctx.save();
    ctx.translate(fx + s * 30, fy - 8);
    ctx.rotate(s * 0.18);
    ctx.fillStyle = '#221a17';
    ctx.beginPath();
    ctx.ellipse(0, 0, 14, 16, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e9b52c';
    ctx.beginPath();
    ctx.ellipse(0, 1, 11, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#7a9a3a';
    ctx.beginPath();
    ctx.ellipse(0, 4, 8, 8, 0, 0, Math.PI);
    ctx.fill();
    ctx.fillStyle = '#16100d';
    ctx.beginPath();
    ctx.ellipse(0, 1, 3.5, 11, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-4, -5, 3.2, 0, Math.PI * 2);
    ctx.arc(4, 6, 1.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = '#221a17';
    ctx.lineCap = 'round';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(fx + s * 20, fy - 34);
    ctx.quadraticCurveTo(fx + s * 30, fy - 40, fx + s * 40, fy - 35);
    ctx.stroke();
    ctx.lineWidth = 1.6;
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.moveTo(fx + s * 18, fy + 18 + k * 4);
      ctx.quadraticCurveTo(fx + s * 44, fy + 10 + k * 7, fx + s * 72, fy + 4 + k * 13);
      ctx.stroke();
    }
  }
  ctx.fillStyle = '#c8322a';
  ctx.beginPath();
  ctx.ellipse(fx, fy + 30, 8, 6, 0, 0, Math.PI);
  ctx.fill();
  ctx.strokeStyle = '#221a17';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(fx, fy + 18);
  ctx.lineTo(fx, fy + 24);
  ctx.arc(fx - 6, fy + 24, 6, 0, Math.PI);
  ctx.moveTo(fx + 12, fy + 24);
  ctx.arc(fx + 6, fy + 24, 6, 0, Math.PI);
  ctx.stroke();
  NEKO_SWATCH_COLOURS.forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.fillRect(i * 32, 244, 32, 12);
  });
  // Body (x 0-256, y 256-512): calico patches and the red bib with gold waves under the collar.
  blob(52, 360, 30, 40, '#e58a3a', 11);
  blob(196, 380, 24, 30, '#221a17', 13);
  blob(232, 330, 12, 14, '#e58a3a', 15);
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(128, 314, 42, 78, 0, 0, Math.PI);
  ctx.closePath();
  ctx.clip();
  ctx.fillStyle = '#c8322a';
  ctx.fillRect(80, 300, 96, 100);
  ctx.strokeStyle = '#e0b040';
  ctx.lineWidth = 2;
  for (let row = 0; row < 5; row++) {
    for (let col = -1; col < 6; col++) {
      ctx.beginPath();
      ctx.arc(86 + col * 18 + (row % 2) * 9, 330 + row * 14, 7, Math.PI, 0);
      ctx.stroke();
    }
  }
  ctx.restore();
  ctx.strokeStyle = '#e0b040';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(128, 314, 42, 78, 0, 0, Math.PI);
  ctx.stroke();
  // Raised paw (x 256-384): pink pads on the palm, which faces the front (u = 0.75 of its sphere).
  ctx.fillStyle = '#f2a0a0';
  ctx.beginPath();
  ctx.ellipse(352, 398, 12, 9, 0, 0, Math.PI * 2);
  for (const [px, py] of [[339, 377], [352, 371], [365, 377]] as const) {
    ctx.moveTo(px + 5.5, py);
    ctx.arc(px, py, 5.5, 0, Math.PI * 2);
  }
  ctx.fill();
  // Koban face (x 384-512): gold oval with ridges, a brushed inscription and a vermilion seal.
  const gold = ctx.createLinearGradient(384, 256, 512, 512);
  gold.addColorStop(0, '#f7da6a');
  gold.addColorStop(1, '#c48f26');
  ctx.fillStyle = gold;
  ctx.fillRect(384, 256, 128, 256);
  ctx.strokeStyle = 'rgba(140,96,20,0.6)';
  ctx.lineWidth = 2;
  for (let y = 270; y < 500; y += 12) {
    ctx.beginPath();
    ctx.moveTo(392, y);
    ctx.lineTo(504, y);
    ctx.stroke();
  }
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#a87418';
  ctx.beginPath();
  ctx.ellipse(448, 384, 58, 122, 0, 0, Math.PI * 2);
  ctx.stroke();
  const r = rng(199);
  for (let k = 0; k < 3; k++) brushGlyph(ctx, 448, 318 + k * 52, 42, r, '#3a2410');
  ctx.fillStyle = '#c8322a';
  ctx.fillRect(436, 470, 24, 18);
}

/**
 * Beckoning cat (maneki-neko) in painted ceramic, facing the room on a red cushion: calico patches, gold-eyed face,
 * ears, bib, collar and bell, a koban held to its chest and a curled tail. Its raised right paw is a separate mesh on
 * a shoulder pivot, returned for the scene to swing.
 */
function manekiNeko(scene: THREE.Scene, b: Batch, kit: RestaurantKit, x: number, y: number, z: number): THREE.Object3D {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const glaze = K('neko');
  const at = (lx: number, ly: number, lz: number, sx = 1, sy = sx, sz = sx, rx = 0, rz = 0): THREE.Matrix4 => tf(x + lx, y + ly, z + lz, rx, 0, rz, sx, sy, sz);
  const ball = (name: keyof typeof NEKO_SWATCH): THREE.BufferGeometry => nekoSwatch(new THREE.SphereGeometry(1, 16, 12), name);
  // Cushion with gold tassels.
  b.add(rbox(0.62, 0.07, 0.56, 0.03), K('lacquerRed'), at(0, 0.035, 0));
  const tassel = new THREE.ConeGeometry(0.022, 0.07, 8).translate(0, -0.035, 0);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.add(new THREE.SphereGeometry(0.018, 8, 6), K('brass'), at(sx * 0.3, 0.05, sz * 0.27));
      b.add(tassel, K('brass'), at(sx * 0.31, 0.04, sz * 0.28));
    }
  }
  // Body, haunches, front feet and the koban arm.
  const body = lathe([[0, 0.07], [0.17, 0.07], [0.2, 0.1], [0.21, 0.16], [0.2, 0.24], [0.17, 0.32], [0.13, 0.38], [0.1, 0.42], [0, 0.43]], 32);
  b.add(nekoRegion(body, 0, 0, 0.5, 0.5), glaze, at(0, 0, 0, 1, 1, 0.85));
  const white = ball('white');
  // Claw marks are a few pixels at most: a coarse sphere does.
  const claw = nekoSwatch(new THREE.SphereGeometry(1, 6, 4), 'black');
  for (const s of [-1, 1]) {
    b.add(white, glaze, at(s * 0.14, 0.14, 0.03, 0.085, 0.08, 0.13));
    b.add(white, glaze, at(s * 0.075, 0.1, -0.14, 0.055, 0.04, 0.075));
    for (const t of [-1, 0, 1]) b.add(claw, glaze, at(s * 0.075 + t * 0.018, 0.115, -0.208 + Math.abs(t) * 0.006, 0.003, 0.012, 0.004));
  }
  b.add(white, glaze, at(0.13, 0.36, -0.03, 0.065));
  b.add(white, glaze, at(-0.13, 0.27, -0.1, 0.05, 0.095, 0.055, 0.4, 0.35));
  b.add(white, glaze, at(-0.085, 0.2, -0.165, 0.05, 0.045, 0.045));
  const koban = tf(x, y + 0.215, z - 0.17, -0.12);
  b.add(new THREE.CylinderGeometry(1, 1, 1, 28).rotateX(Math.PI / 2), K('brass'), koban.clone().scale(new THREE.Vector3(0.068, 0.095, 0.022)));
  b.add(nekoRegion(new THREE.CircleGeometry(1, 28), 0.75, 0, 0.25, 0.5), glaze, koban.clone().multiply(tf(0, 0, -0.0125, 0, Math.PI, 0, 0.062, 0.088, 1)));
  // Collar, bell with its slot, ring and bow.
  b.add(nekoSwatch(new THREE.TorusGeometry(0.135, 0.02, 8, 32), 'red').rotateX(Math.PI / 2), glaze, at(0, 0.385, 0, 1, 1, 0.85));
  b.add(new THREE.SphereGeometry(0.042, 16, 12), K('brass'), at(0, 0.35, -0.135));
  b.add(nekoSwatch(box(0.05, 0.007, 0.01), 'black'), glaze, at(0, 0.335, -0.174, 1, 1, 1, -0.45));
  b.add(new THREE.TorusGeometry(0.012, 0.004, 6, 12), K('brass'), at(0, 0.395, -0.128));
  for (const s of [-1, 1]) b.add(ball('red'), glaze, at(s * 0.03, 0.388, -0.13, 0.026, 0.014, 0.01, 0, s * 0.4));
  // Head with ears and nose.
  const head = nekoRegion(new THREE.SphereGeometry(1, 40, 24), 0, 0.5, 1, 0.5);
  b.add(head, glaze, at(0, 0.53, -0.01, 0.2, 0.17, 0.17));
  const ear = nekoSwatch(new THREE.ConeGeometry(0.07, 0.13, 16), 'white');
  const inner = nekoSwatch(new THREE.ConeGeometry(0.048, 0.09, 16), 'pink');
  for (const s of [-1, 1]) {
    b.add(ear, glaze, at(s * 0.12, 0.67, -0.01, 1, 1, 0.55, 0, -s * 0.38));
    b.add(inner, glaze, at(s * 0.117, 0.658, -0.037, 1, 1, 0.35, 0, -s * 0.38));
  }
  b.add(ball('pink'), glaze, at(0, 0.513, -0.176, 0.02, 0.013, 0.011));
  // Tail curled round the left haunch, black tipped.
  const tail = new THREE.CatmullRomCurve3([[-0.02, 0.1, 0.19], [-0.17, 0.1, 0.16], [-0.25, 0.11, 0.05], [-0.25, 0.13, -0.05]].map(([a, bb, c]) => new THREE.Vector3(x + (a ?? 0), y + (bb ?? 0), z + (c ?? 0))));
  b.add(nekoSwatch(new THREE.TubeGeometry(tail, 20, 0.03, 8), 'orange'), glaze);
  const tip = tail.getPointAt(1);
  b.add(ball('black'), glaze, tf(tip.x, tip.y, tip.z, 0, 0, 0, 0.032));
  // Raised right paw (the cat's right is +x): upper arm and padded paw on a shoulder pivot, swung about x.
  const lean = 0.35;
  const upper = nekoSwatch(new THREE.CapsuleGeometry(0.05, 0.13, 4, 12), 'white').rotateZ(-lean).translate(Math.sin(lean) * 0.1, Math.cos(lean) * 0.1, -0.01);
  const paw = nekoRegion(new THREE.SphereGeometry(0.068, 20, 14), 0.5, 0, 0.25, 0.5).scale(1, 0.92, 0.8).rotateZ(-0.15).translate(Math.sin(lean) * 0.21, Math.cos(lean) * 0.21, -0.03);
  const arm = mergeGeometries([upper, paw]);
  upper.dispose();
  paw.dispose();
  const pivot = new THREE.Group();
  pivot.position.set(x + 0.15, y + 0.38, z - 0.03);
  if (arm) pivot.add(new THREE.Mesh(kit.own(arm), glaze));
  scene.add(pivot);
  return pivot;
}

/** Ceramic umbrella stand with three closed wagasa. */
function umbrellaStand(b: Batch, kit: RestaurantKit, x: number, z: number): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  b.add(lathe([[0, 0], [0.28, 0], [0.3, 0.04], [0.3, 0.9], [0.32, 0.93], [0.27, 0.95], [0.25, 0.9], [0.25, 0.1], [0, 0.1]], 20), K('inkGlaze'), tf(x, FLOOR_Y, z));
  const canopy = new THREE.CylinderGeometry(0.1, 0.025, 1.2, 10).translate(0, 0.6, 0);
  const cap = new THREE.CylinderGeometry(0.06, 0.105, 0.05, 10).translate(0, 1.22, 0);
  const handle = new THREE.CylinderGeometry(0.016, 0.016, 0.4, 6).translate(0, 1.44, 0);
  for (const [dx, dz, rx, rz, mat] of [[0.08, 0.02, 0.06, -0.12, 'coral'], [-0.09, 0.04, 0.08, 0.1, 'emerald'], [0, -0.09, -0.12, 0.02, 'ochre']] as const) {
    const m = tf(x + dx, FLOOR_Y + 0.35, z + dz, rx, 0, rz);
    b.add(canopy, K(mat), m);
    b.add(cap, K('lacquerBlack'), m);
    b.add(handle, K('hinoki'), m);
  }
}

/** Hinoki waiting bench with two seigaiha cushions. */
function bench(b: Batch, kit: RestaurantKit, x: number, z: number): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  b.add(rbox(3.4, 0.1, 0.8, 0.02), K('hinoki'), tf(x, FLOOR_Y + 0.88, z), { uv: { scale: 2, grain: 0 } });
  for (const s of [-1, 1]) b.add(rbox(0.12, 0.83, 0.68, 0.02), K('walnut'), tf(x + s * 1.45, FLOOR_Y + 0.415, z), { uv: { scale: 1.5, grain: 1 } });
  b.add(box(2.8, 0.1, 0.06), K('walnut'), tf(x, FLOOR_Y + 0.3, z), { uv: { scale: 1.5, grain: 0 } });
  for (const dx of [-0.8, 0.8]) b.add(rbox(1.0, 0.12, 0.7, 0.05), K('cushion'), tf(x + dx, FLOOR_Y + 0.985, z - 0.02, 0, dx * 0.04), { uv: { scale: 1, grain: 0 } });
}

/** Walnut dining chair, seat at origin facing -z (back towards +z) before `yaw`. */
function chair(b: Batch, kit: RestaurantKit, x: number, z: number, yaw: number): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const base = tf(x, FLOOR_Y, z, 0, yaw);
  const at = (lx: number, ly: number, lz: number): THREE.Matrix4 => base.clone().multiply(tf(lx, ly, lz));
  const seat = 0.9;
  b.add(rbox(0.8, 0.07, 0.76, 0.02), K('walnut'), at(0, seat - 0.035, 0), { uv: { scale: 1.5, grain: 0 } });
  b.add(rbox(0.7, 0.06, 0.64, 0.03), K('cushion'), at(0, seat + 0.03, -0.03), { uv: { scale: 1, grain: 0 } });
  for (const sx of [-1, 1]) {
    b.add(box(0.07, seat - 0.07, 0.07), K('walnut'), at(sx * 0.34, (seat - 0.07) / 2, -0.32), { uv: { scale: 1.5, grain: 1 } });
    b.add(box(0.07, seat + 0.81, 0.07), K('walnut'), at(sx * 0.34, (seat + 0.81) / 2, 0.32), { uv: { scale: 1.5, grain: 1 } });
  }
  b.add(rbox(0.76, 0.16, 0.06, 0.02), K('walnut'), at(0, seat + 0.74, 0.33), { uv: { scale: 1.5, grain: 0 } });
  b.add(rbox(0.66, 0.07, 0.04, 0.015), K('walnut'), at(0, seat + 0.42, 0.33), { uv: { scale: 1.5, grain: 0 } });
  for (const sz of [-0.32, 0.32]) b.add(box(0.62, 0.04, 0.04), K('walnut'), at(0, 0.25, sz));
}

/** Hinoki table on walnut legs with `cols` chairs along each long side, cups, plates and a chopstick box. */
function diningTable(b: Batch, kit: RestaurantKit, x: number, z: number, cols: 1 | 2): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const top = FLOOR_Y + 1.45, w = cols === 2 ? 2.5 : 1.5, lx = w / 2 - 0.15;
  b.add(rbox(w, 0.08, 1.4, 0.025), K('hinoki'), tf(x, top - 0.04, z), { uv: { scale: 2, grain: 0 } });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) b.add(rbox(0.1, 1.37, 0.1, 0.02), K('walnut'), tf(x + sx * lx, FLOOR_Y + 0.685, z + sz * 0.55), { uv: { scale: 1.5, grain: 1 } });
    b.add(box(0.06, 0.12, 1.0), K('walnut'), tf(x + sx * lx, top - 0.14, z));
  }
  const seats = cols === 2 ? [-0.6, 0.6] : [0];
  for (const dx of seats) for (const s of [-1, 1]) chair(b, kit, x + dx, z + s * 1.05, s > 0 ? 0 : Math.PI);
  const cup = lathe([[0, 0], [0.07, 0], [0.08, 0.02], [0.085, 0.16], [0.078, 0.165], [0.07, 0.03], [0, 0.025]], 16);
  const plate = lathe([[0, 0], [0.16, 0], [0.2, 0.02], [0.22, 0.035], [0, 0.03]], 20);
  for (const s of [-1, 1]) {
    b.add(plate, K(s > 0 ? 'ivory' : 'emerald'), tf(x + s * (lx - 0.35), top, z + s * 0.35));
    b.add(cup, K('celadon'), tf(x + s * (lx - 0.05), top, z + s * 0.4));
  }
  b.add(rbox(0.5, 0.12, 0.16, 0.02), K('lacquerBlack'), tf(x, top + 0.06, z, 0, 0.1));
  b.add(lathe([[0, 0], [0.06, 0], [0.065, 0.1], [0.04, 0.16], [0.02, 0.2], [0, 0.2]], 12), K('inkGlaze'), tf(x + 0.38, top, z - 0.05));
}

/** Raised tatami room (zashiki) in the left front corner: platform, low table, cushions, a step stone and slippers. */
function buildZashiki(b: Batch, kit: RestaurantKit): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const x0 = 7.95, x1 = 12.9, z0 = FRONT_Z - 5.6, z1 = FRONT_Z - 0.1, top = FLOOR_Y + 0.8;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  b.add(box(x1 - x0, 0.72, z1 - z0), K('cedar'), tf(cx, FLOOR_Y + 0.36, cz), { uv: { scale: 3, grain: 0 } });
  b.add(box(x1 - x0 - 0.12, 0.08, z1 - z0 - 0.12), K('tatami'), tf(cx + 0.06, top - 0.04, cz + 0.06), { uv: { scale: 3.6, grain: 0 } });
  b.add(rbox(x1 - x0 + 0.06, 0.16, 0.16, 0.02), K('walnut'), tf(cx - 0.03, top - 0.06, z0 + 0.05), { uv: { scale: 3, grain: 0 } });
  // The side trim butts against the front trim instead of overlapping its top face.
  const sideZ0 = z0 + 0.13;
  b.add(rbox(0.16, 0.16, z1 - sideZ0, 0.02), K('walnut'), tf(x0 + 0.05, top - 0.06, (sideZ0 + z1) / 2), { uv: { scale: 3, grain: 2 } });
  const tx = cx + 0.1, tz = cz;
  b.add(rbox(2.4, 0.09, 1.3, 0.03), K('lacquerBlack'), tf(tx, top + 0.62, tz));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.add(rbox(0.12, 0.58, 0.12, 0.02), K('lacquerBlack'), tf(tx + sx * 0.95, top + 0.29, tz + sz * 0.45));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.add(rbox(1.0, 0.14, 1.0, 0.06), K('cushion'), tf(tx + sx * 0.6, top + 0.07, tz + sz * 1.15, 0, sx * sz * 0.05), { uv: { scale: 1, grain: 0 } });
  const surface = top + 0.665;
  b.add(kit.tokkuri().clone(), K('figure'), tf(tx + 0.25, surface, tz - 0.1, 0, 0.6, 0, 1.2));
  const cup = lathe([[0, 0], [0.035, 0], [0.04, 0.01], [0.055, 0.06], [0.05, 0.062], [0.035, 0.02], [0, 0.018]], 16);
  for (const [dx, dz] of [[-0.35, 0.3], [-0.2, -0.32], [0.65, 0.28]] as const) b.add(cup, K('celadon'), tf(tx + dx, surface, tz + dz));
  b.add(lathe([[0, 0], [0.2, 0], [0.24, 0.02], [0.26, 0.04], [0, 0.035]], 20), K('coral'), tf(tx - 0.55, surface, tz));
  b.add(rbox(1.3, 0.36, 0.75, 0.1), K('stone'), tf(tx, FLOOR_Y + 0.18, z0 - 0.48));
  for (const s of [-1, 1]) b.add(rbox(0.2, 0.06, 0.5, 0.03), K('lacquerRed'), tf(tx + s * 0.16, FLOOR_Y + 0.39, z0 - 0.5, 0, s * 0.08));
}

/** Cloud-pruned pine in an emerald pot. */
function niwaki(b: Batch, kit: RestaurantKit, x: number, z: number, seed: number): void {
  const r = rng(seed);
  b.add(lathe([[0, 0], [0.3, 0], [0.36, 0.08], [0.42, 0.62], [0.45, 0.66], [0.38, 0.68], [0, 0.6]], 20), kit.mat('emerald'), tf(x, FLOOR_Y, z));
  const trunk = new THREE.CatmullRomCurve3([[0, 0.6], [0.12, 1.2], [-0.1, 1.8], [0.05, 2.5]].map(([dx, y]) => new THREE.Vector3(x + (dx ?? 0), FLOOR_Y + (y ?? 0), z)));
  b.add(new THREE.TubeGeometry(trunk, 12, 0.06, 6), kit.mat('branch'));
  const pad = new THREE.IcosahedronGeometry(1, 1);
  for (const [t, dx, s] of [[0.35, 0.4, 0.42], [0.6, -0.42, 0.4], [0.82, 0.3, 0.36], [1, 0, 0.48]] as const) {
    const p = trunk.getPointAt(t);
    // A short branch from the trunk carries each side pad.
    if (dx !== 0) b.add(new THREE.CylinderGeometry(0.03, 0.045, Math.abs(dx), 6).rotateZ(Math.PI / 2), kit.mat('branch'), tf(p.x + dx / 2, p.y, p.z));
    b.add(pad, kit.mat('leaf'), tf(p.x + dx, p.y + 0.08, p.z + (r() - 0.5) * 0.2, 0, r() * 3, 0, s, s * 0.45, s * 0.85));
  }
}

/** A rail of hanging menu tags between x0 and x1 on the front wall, the top at `y`; `seed` picks which tags. */
function menuTags(b: Batch, kit: RestaurantKit, x0: number, x1: number, y: number, seed: number): void {
  const n = Math.floor((x1 - x0) / 0.4);
  const r = rng(191 + seed);
  b.add(rbox(x1 - x0 + 0.2, 0.08, 0.08, 0.02), kit.mat('walnut'), tf((x0 + x1) / 2, y + 0.06, FRONT_Z - 0.08), { uv: { scale: 2, grain: 0 } });
  for (let i = 0; i < n; i++) {
    const col = (i + seed) % 8;
    const g = new THREE.PlaneGeometry(0.3, 1.0).translate(0, -0.5, 0);
    const uv = g.getAttribute('uv');
    for (let k = 0; k < uv.count; k++) uv.setX(k, (col + uv.getX(k)) / 8);
    const x = x1 - 0.2 - (i * (x1 - x0 - 0.4)) / Math.max(1, n - 1);
    b.add(g, kit.mat('fuda'), tf(x, y + 0.02, FRONT_Z - 0.05 - (i % 2) * 0.004, 0, Math.PI, (r() - 0.5) * 0.04));
  }
}

interface ChochinParts {
  body: THREE.BufferGeometry;
  cap: THREE.BufferGeometry;
  cord: THREE.BufferGeometry;
  tassel: THREE.BufferGeometry;
}

/** Low-poly paper lantern pieces (the room's swaying lanterns use finer ones). */
function chochinParts(): ChochinParts {
  const profile: THREE.Vector2[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    profile.push(new THREE.Vector2(0.48 * Math.pow(Math.sin(Math.PI * (0.08 + t * 0.84)), 0.7), -0.6 + t * 1.2));
  }
  return {
    body: new THREE.LatheGeometry(profile, 16),
    cap: lathe([[0, 0], [0.2, 0], [0.23, 0.02], [0.23, 0.08], [0.2, 0.1], [0, 0.1]], 16),
    cord: new THREE.CylinderGeometry(0.008, 0.008, 1, 4).translate(0, 0.5, 0),
    tassel: lathe([[0, 0], [0.03, 0], [0.045, 0.04], [0.04, 0.22], [0.02, 0.26], [0, 0.26]], 8),
  };
}

/** Static paper lantern hanging from the ceiling at (x, y, z). */
function chochin(b: Batch, kit: RestaurantKit, p: ChochinParts, x: number, y: number, z: number, paper: THREE.Material): void {
  const ink = kit.mat('lacquerBlack');
  b.add(p.body, paper, tf(x, y, z));
  b.add(p.cap, ink, tf(x, y + 0.55, z));
  b.add(p.cap, ink, tf(x, y - 0.55, z, Math.PI));
  b.add(p.cord, ink, tf(x, y + 0.65, z, 0, 0, 0, 1, CEILING_Y - y - 0.65, 1));
  // The tassel's top (0.26 up) meets the bottom cap's underside at y - 0.65.
  b.add(p.tassel, kit.mat('rope'), tf(x, y - 0.91, z));
}

function bamboo(b: Batch, kit: RestaurantKit, x: number, z: number): void {
  b.add(rbox(1.6, 1.0, 1.2, 0.08), kit.mat('inkGlaze'), tf(x, -1.1, z));
  const r = rng(Math.round(x * 13 + z * 7) >>> 0);
  const stalks: THREE.BufferGeometry[] = [];
  const leaves: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const sx = (r() - 0.5) * 1.1, sz = (r() - 0.5) * 0.8;
    const h = 6.5 + r() * 1.5;
    const lean = (r() - 0.5) * 0.12;
    for (let y = 0; y < h; y += 0.9) {
      stalks.push(new THREE.CylinderGeometry(0.055, 0.06, 0.88, 10).translate(sx + lean * y, -0.6 + y + 0.45, sz));
      stalks.push(new THREE.CylinderGeometry(0.068, 0.068, 0.03, 10, 1, true).translate(sx + lean * y, -0.6 + y, sz));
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
  const s = mergeGeometries(stalks);
  stalks.forEach((g) => g.dispose());
  const l = mergeGeometries(leaves);
  leaves.forEach((g) => g.dispose());
  if (s) b.add(s, kit.mat('bamboo'), tf(x, 0, z));
  if (l) {
    l.computeVertexNormals();
    b.add(l, kit.mat('leaf'), tf(x, 0, z));
  }
}

/** Branches with blossoms rising from (x, y, z); `height` scales the arrangement. */
function ikebana(b: Batch, kit: RestaurantKit, x: number, y: number, z: number, height: number, seed: number): void {
  const r = rng(seed);
  const blossom = new THREE.IcosahedronGeometry(0.06, 1);
  const curves: [number, number, number][][] = [
    [[0, 0, 0], [-0.15, 0.5, 0.06], [-0.55, 0.95, 0.04], [-0.95, 1.08, -0.08]],
    [[0, 0, 0], [0.15, 0.35, -0.04], [0.45, 0.62, 0.04], [0.7, 0.66, 0.12]],
    [[0, 0, 0], [0.05, 0.25, 0.1], [0.12, 0.42, 0.22]],
  ];
  for (const pts of curves) {
    const c = new THREE.CatmullRomCurve3(pts.map(([a, bb, d]) => new THREE.Vector3(x + a * height, y + bb * height, z + d * height)));
    b.add(new THREE.TubeGeometry(c, 20, 0.018 * height + 0.006, 6), kit.mat('branch'));
    for (let i = 0; i < 8; i++) {
      const p = c.getPointAt(0.3 + r() * 0.7);
      const s = (0.6 + r() * 0.7) * height;
      b.add(blossom, kit.mat('blossom'), tf(p.x + (r() - 0.5) * 0.1 * height, p.y + (r() - 0.5) * 0.08 * height, p.z + (r() - 0.5) * 0.1 * height, r(), r(), 0, s));
    }
  }
}

/** Emissive gain of lantern paper (linear HDR): the brightest thing in the room, the ivory paper blooms. */
const LANTERN_GLOW = 1.6;

function buildLanterns(scene: THREE.Scene, kit: RestaurantKit): THREE.Object3D[] {
  const ribTex = kit.own(canvasTex(64, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#ffe6c0');
    g.addColorStop(0.5, '#ffffff');
    g.addColorStop(1, '#ffdcae');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#a47648';
    for (let i = 0; i < 18; i++) ctx.fillRect(0, (i + 0.5) * (h / 18), w, 2);
  }));
  const profile: THREE.Vector2[] = [];
  for (let i = 0; i <= 30; i++) {
    const t = i / 30;
    const r = 0.48 * Math.pow(Math.sin(Math.PI * (0.08 + t * 0.84)), 0.7) * (1 - 0.03 * Math.abs(Math.sin(t * Math.PI * 18)));
    profile.push(new THREE.Vector2(r, -0.6 + t * 1.2));
  }
  const body = kit.own(new THREE.LatheGeometry(profile, 24));
  const cap = kit.own(lathe([[0, 0], [0.2, 0], [0.23, 0.02], [0.23, 0.08], [0.2, 0.1], [0, 0.1]], 24));
  const cord = kit.own(new THREE.CylinderGeometry(0.008, 0.008, 1, 4).translate(0, 0.5, 0));
  const tassel = kit.own(lathe([[0, 0], [0.03, 0], [0.045, 0.04], [0.04, 0.22], [0.02, 0.26], [0, 0.26]], 12));
  const haloTex = kit.own(canvasTex(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,214,160,0.55)');
    g.addColorStop(0.35, 'rgba(255,170,100,0.18)');
    g.addColorStop(1, 'rgba(255,150,80,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }));
  const halo = kit.own(new THREE.MeshBasicMaterial({ map: haloTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  const haloPlane = kit.own(new THREE.PlaneGeometry(2.4, 2.4));
  const capMat = kit.mat('lacquerBlack');
  const out: THREE.Object3D[] = [];
  LANTERNS.forEach(([x, y, z, color], i) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const mat = kit.own(new THREE.MeshStandardMaterial({ map: ribTex, color, emissive: color, emissiveMap: ribTex, emissiveIntensity: color === PALETTE.coral ? LANTERN_GLOW * 1.1 : LANTERN_GLOW, roughness: 0.8 }));
    const m = new THREE.Mesh(body, mat);
    const top = new THREE.Mesh(cap, capMat);
    top.position.y = 0.55;
    const bottom = new THREE.Mesh(cap, capMat);
    bottom.position.y = -0.55;
    bottom.rotation.x = Math.PI;
    const c = new THREE.Mesh(cord, capMat);
    c.position.y = 0.65;
    c.scale.y = CEILING_Y - y - 0.6;
    const t = new THREE.Mesh(tassel, kit.mat('rope'));
    t.position.y = -0.91; // its top meets the bottom cap
    // The camera always looks down -z from the guest side, so a +z-facing glow card reads as a halo.
    const glow = new THREE.Mesh(haloPlane, halo);
    glow.renderOrder = 3;
    g.add(m, top, bottom, c, t, glow);
    g.userData.phase = i * 1.3;
    scene.add(g);
    out.push(g);
  });
  return out;
}

/* ------------------------------------------------------------------------------------------------
 * Counter, belt channel and chef island
 * ---------------------------------------------------------------------------------------------- */

export function buildCounter(scene: THREE.Scene, kit: RestaurantKit): void {
  // Only the larger island pieces cast shadows; trim, rails and small props just receive them.
  const b = new Batch(false);
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const topTex = kit.own(canvasTex(1024, 256, woodGrain('#e0bf93', '#b98c5c', '#f1d6ae', 11)));
  topTex.wrapS = topTex.wrapT = THREE.MirroredRepeatWrapping;
  topTex.repeat.set(0.12, 0.3);
  topTex.rotation = 0.02;
  const woodTop = kit.own(new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.46 }));
  const counter = new THREE.Mesh(stadiumRing(COUNTER_INNER, COUNTER_OUTER, COUNTER_Y, 0.26, 0.05), woodTop);
  counter.receiveShadow = counter.castShadow = true;
  scene.add(counter);
  const island = new THREE.Mesh(stadiumRing(-BELT_R, -COUNTER_INNER, ISLAND_TOP, 0.4, 0.04), woodTop);
  island.receiveShadow = true;
  scene.add(island);
  // Outer nosing, slatted fascia (tategoshi), recessed emerald toe kick and a brass foot rail on brackets.
  b.add(stadiumRing(COUNTER_OUTER - 0.14, COUNTER_OUTER + 0.02, -0.2, 0.08, 0.015), K('walnut'), new THREE.Matrix4(), { uv: { scale: 2, grain: 0 } });
  b.add(stadiumRing(COUNTER_OUTER - 0.4, COUNTER_OUTER - 0.22, COUNTER_Y - 0.3, 1.2, 0), K('walnut'), new THREE.Matrix4(), { uv: { scale: 2, grain: 1 }, cast: false });
  b.add(stadiumRing(COUNTER_OUTER - 0.46, COUNTER_OUTER - 0.3, -1.3, -1.3 - FLOOR_Y, 0), K('lacquer'), new THREE.Matrix4(), { cast: false });
  const slatOffset = COUNTER_OUTER - 0.2;
  const slatLen = ringLength(slatOffset);
  const count = Math.round(slatLen / 0.13);
  const fascia = new THREE.InstancedMesh(kit.own(new THREE.BoxGeometry(0.07, 1.08, 0.05)), K('walnut'), count);
  for (let i = 0; i < count; i++) {
    const p = ringAt((i / count) * slatLen, slatOffset);
    fascia.setMatrixAt(i, tf(p.x, COUNTER_Y - 0.86, p.z, 0, Math.atan2(p.nx, p.nz), 0));
  }
  fascia.receiveShadow = true;
  scene.add(fascia);
  const railOffset = COUNTER_OUTER + 0.08;
  const railLen = ringLength(railOffset);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 160; i++) {
    const p = ringAt((i / 160) * railLen, railOffset);
    pts.push(new THREE.Vector3(p.x, -1.02, p.z));
  }
  b.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true, 'centripetal'), 320, 0.035, 10, true), K('brass'));
  const brackets = Math.round(railLen / 1.6);
  for (let i = 0; i < brackets; i++) {
    const p = ringAt((i / brackets) * railLen, railOffset - 0.14);
    b.add(new THREE.CylinderGeometry(0.018, 0.018, 0.3, 8).rotateX(Math.PI / 2), K('brass'), tf(p.x, -1.02, p.z, 0, Math.atan2(p.nx, p.nz), 0));
  }
  // Belt channel, rails and skirt.
  b.add(stadiumRing(-BELT_W / 2 - 0.1, BELT_W / 2 + 0.1, BELT_Y - 0.06, 0.4, 0), K('steelDark'), new THREE.Matrix4(), { cast: false });
  for (const [a, c] of [[-BELT_W / 2 - 0.14, -BELT_W / 2 - 0.04], [BELT_W / 2 + 0.04, BELT_W / 2 + 0.14]] as const) {
    b.add(stadiumRing(a, c, BELT_Y + 0.1, 0.22, 0.012), K('steel'));
    b.add(stadiumRing(a + 0.01, c - 0.01, BELT_Y + 0.112, 0.012, 0), K('rubber'), new THREE.Matrix4(), { cast: false });
  }
  buildIsland(b, kit);
  b.flush(scene);
}

function buildIsland(b: Batch, kit: RestaurantKit): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const top = ISLAND_TOP;
  // Raised hinoki work counter along the centre line.
  const work = top + 0.12;
  b.add(rbox(5.6, 0.12, 1.0, 0.04), K('hinoki'), tf(0, top + 0.06, 0), { uv: { scale: 2.5, grain: 0 }, cast: true });
  b.add(rbox(5.64, 0.03, 1.04, 0.01), K('lacquerBlack'), tf(0, top + 0.015, 0));
  // Cutting board with a salmon block, a yanagiba knife and a wasabi root on a sharkskin grater.
  b.add(rbox(1.15, 0.06, 0.55, 0.012), K('hinoki'), tf(-0.95, work + 0.03, 0.05, 0, 0.04, 0), { uv: { scale: 1.5, grain: 0 } });
  b.add(rbox(0.46, 0.11, 0.2, 0.025), K('salmon'), tf(-1.15, work + 0.115, 0.04, 0, 0.1, 0), { uv: { scale: 0.5, grain: 2 } });
  b.add(rbox(0.3, 0.09, 0.16, 0.02), K('tuna'), tf(-0.7, work + 0.105, -0.07, 0, -0.15, 0), { uv: { scale: 0.5, grain: 2 } });
  const bladeShape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.62, 0), new THREE.Vector2(0.7, 0.012), new THREE.Vector2(0.62, 0.045), new THREE.Vector2(0, 0.045)]);
  const blade = new THREE.ExtrudeGeometry(bladeShape, { depth: 0.006, bevelEnabled: false }).rotateX(-Math.PI / 2);
  b.add(blade, K('blade'), tf(-1.05, work + 0.065, 0.26, 0, 0.06, 0));
  b.add(new THREE.CylinderGeometry(0.022, 0.024, 0.28, 10).rotateZ(Math.PI / 2), K('hinoki'), tf(-1.22, work + 0.085, 0.26, 0, 0.06, 0));
  b.add(new THREE.CylinderGeometry(0.025, 0.025, 0.04, 10).rotateZ(Math.PI / 2), K('lacquerBlack'), tf(-1.07, work + 0.085, 0.255, 0, 0.06, 0));
  b.add(rbox(0.3, 0.02, 0.14, 0.008), K('walnut'), tf(0.62, work + 0.01, 0.3, 0, -0.3, 0));
  b.add(rbox(0.2, 0.012, 0.11, 0.004), K('ochre'), tf(0.65, work + 0.026, 0.3, 0, -0.3, 0));
  b.add(capsuleGeometry(0.035, 0.18), K('wasabiRoot'), tf(0.78, work + 0.04, 0.12, 0, 0.6, Math.PI / 2));
  // Hangiri rice tub with paddle, tezu water bowl, plate stacks in the dish family colours.
  const tub = lathe([[0, 0], [0.62, 0], [0.66, 0.05], [0.68, 0.3], [0.62, 0.3], [0.6, 0.06], [0, 0.06]], 40);
  const tubX = 1.32;
  b.add(tub, K('hinoki'), tf(tubX, work, 0, 0, 0, 0, 0.62, 0.55, 0.62), { cast: true });
  for (const y of [0.06, 0.13]) b.add(new THREE.TorusGeometry(0.678, 0.018, 6, 40).rotateX(Math.PI / 2), K('brass'), tf(tubX, work + y, 0, 0, 0, 0, 0.62));
  b.add(new THREE.SphereGeometry(0.6, 32, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.2, 1), K('rice'), tf(tubX, work + 0.14, 0, 0, 0, 0, 0.62));
  b.add(rbox(0.12, 0.025, 0.5, 0.01), K('hinoki'), tf(tubX + 0.1, work + 0.2, 0.08, 0.45, 0.5, 0.15));
  const tezu = lathe([[0, 0], [0.1, 0], [0.16, 0.08], [0.155, 0.085], [0.1, 0.03], [0, 0.025]], 24);
  b.add(tezu, K('celadon'), tf(0.62, work, -0.22));
  // Stacks stay over 0.6 apart and clear of the tub (rim radius 0.42): overlapping stacks would share their plates'
  // top faces and z-fight.
  const plate = new THREE.CylinderGeometry(0.3, 0.24, 0.05, 28);
  const stacks: [number, number, MaterialName][] = [[-2.45, -0.15, 'ivory'], [-1.88, 0.14, 'coral'], [2.04, -0.2, 'emerald'], [2.5, 0.2, 'ochre']];
  for (const [x, z, mat] of stacks) for (let i = 0; i < 4; i++) b.add(plate, K(mat), tf(x, work + 0.03 + i * 0.055, z), { cast: true });
  // Low moribana in a shallow celadon basin (keeps sightlines to far seats clear).
  const basin = lathe([[0, 0], [0.2, 0], [0.26, 0.04], [0.34, 0.08], [0.32, 0.09], [0.24, 0.05], [0, 0.05]], 32);
  b.add(basin, K('celadon'), tf(0.1, work, 0.0));
  ikebana(b, kit, 0.1, work + 0.05, 0, 0.32, 23);
  // Island ends. The left end sits behind the landing headline, so it only holds a low, light hinoki rice chest; the
  // tall torso vase with branches, the iron kettle and cups stand at the right end (behind the landing panel).
  const ohitsu = lathe([[0, 0], [0.3, 0], [0.32, 0.02], [0.32, 0.2], [0.3, 0.22], [0, 0.22]], 32);
  b.add(ohitsu, K('hinoki'), tf(-4.0, top, 0.05), { cast: true });
  for (const y of [0.05, 0.17]) b.add(new THREE.TorusGeometry(0.322, 0.01, 6, 32).rotateX(Math.PI / 2), K('brass'), tf(-4.0, top + y, 0.05));
  b.add(new THREE.CylinderGeometry(0.33, 0.33, 0.03, 32), K('hinoki'), tf(-4.0, top + 0.235, 0.05));
  b.add(kit.torsoVase().clone(), K('figure'), tf(4.2, top, 0.0, 0, -0.4, 0, 0.7), { cast: true });
  ikebana(b, kit, 4.2, top + 0.6, 0, 0.62, 29);
  const kettle = lathe([[0, 0], [0.18, 0], [0.24, 0.08], [0.25, 0.16], [0.2, 0.24], [0.08, 0.27], [0.06, 0.3], [0, 0.3]], 28);
  b.add(kettle, K('iron'), tf(3.5, top, 0.35), { cast: true });
  b.add(new THREE.TorusGeometry(0.17, 0.012, 6, 20, Math.PI), K('iron'), tf(3.5, top + 0.3, 0.35));
  b.add(capsuleGeometry(0.02, 0.18), K('iron'), tf(3.7, top + 0.2, 0.35, 0, 0, -0.9));
  const cup = lathe([[0, 0], [0.05, 0], [0.065, 0.02], [0.075, 0.12], [0.07, 0.122], [0.06, 0.03], [0, 0.025]], 20);
  for (const [x, z] of [[3.45, -0.38], [3.68, -0.45], [3.9, -0.4]] as const) b.add(cup, K(x > 3.6 ? 'celadon' : 'ivory'), tf(x, top, z));
  // Neta display cases facing the guests on both long sides.
  netaCase(b, kit, 0, 1.45, 0);
  netaCase(b, kit, 0, -1.45, Math.PI);
}

const capsuleGeometry = (r: number, l: number): THREE.BufferGeometry => new THREE.CapsuleGeometry(r, l, 4, 10);

/** Refrigerated neta case: hinoki base, ice bed with fish blocks on haran leaves, sloped glass, steel frame. */
function netaCase(b: Batch, kit: RestaurantKit, x: number, z: number, yaw: number): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const L = 4.3, D = 0.56, H = 0.34, y0 = ISLAND_TOP;
  const at = (lx: number, ly: number, lz: number, rx = 0, ry = 0, rz = 0, s = 1): THREE.Matrix4 =>
    new THREE.Matrix4().makeTranslation(x, 0, z).multiply(new THREE.Matrix4().makeRotationY(yaw)).multiply(tf(lx, ly, lz, rx, ry, rz, s));
  // Light hinoki base: on phones the landing copy crosses the near case, so it must not read as a dark band.
  b.add(rbox(L, 0.1, D, 0.02), K('hinoki'), at(0, y0 + 0.05, 0), { uv: { scale: 1.5, grain: 0 }, cast: true });
  b.add(rbox(L - 0.08, 0.03, D - 0.1, 0.01), K('ice'), at(0, y0 + 0.11, 0.0), { uv: { scale: 0.8, grain: 0 }, cast: false });
  const leaf = new THREE.PlaneGeometry(0.5, 0.18, 4, 1).rotateX(-Math.PI / 2);
  const pieces: [number, MaterialName, number, number, number][] = [
    [-1.75, 'salmon', 0.42, 0.1, 0.17], [-1.25, 'tuna', 0.38, 0.09, 0.16], [-0.75, 'hamachi', 0.36, 0.08, 0.15], [-0.25, 'whitefish', 0.34, 0.07, 0.15],
    [0.3, 'tamago', 0.3, 0.1, 0.16], [0.8, 'salmon', 0.36, 0.09, 0.15], [1.25, 'tuna', 0.34, 0.09, 0.15],
  ];
  for (const [px, mat, w, h, d] of pieces) {
    b.add(leaf, K('leaf'), at(px, y0 + 0.128, 0.02, 0, 0.05, 0), { cast: false });
    b.add(rbox(w, h, d, 0.02), K(mat), at(px, y0 + 0.13 + h / 2, 0.02, 0, px * 0.3, 0), { uv: { scale: 0.45, grain: 2 } });
  }
  const bowl = lathe([[0, 0], [0.06, 0], [0.1, 0.06], [0.095, 0.065], [0.06, 0.025], [0, 0.02]], 20);
  b.add(bowl, K('ivory'), at(1.72, y0 + 0.125, 0.02));
  const roe = new THREE.IcosahedronGeometry(0.018, 1);
  const r = rng(Math.round(z * 10 + 50));
  for (let i = 0; i < 22; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.07;
    b.add(roe, K('ikura'), at(1.72 + Math.cos(a) * d, y0 + 0.17 + r() * 0.02, 0.02 + Math.sin(a) * d), { cast: false });
  }
  // Glass: sloped front, top and ends; steel frame.
  const glass = K('glass');
  const frontH = Math.hypot(H - 0.12, 0.16);
  b.add(new THREE.PlaneGeometry(L - 0.04, frontH), glass, at(0, y0 + 0.12 + (H - 0.12) / 2, D / 2 - 0.08, -Math.atan2(0.16, H - 0.12), 0, 0), { cast: false, receive: false });
  // The top pane ends at the end frames' inner faces: running over their tops (also at y0 + H) it would z-fight.
  b.add(new THREE.PlaneGeometry(L - 0.06, D - 0.2).rotateX(-Math.PI / 2), glass, at(0, y0 + H, -0.06), { cast: false, receive: false });
  for (const s of [-1, 1]) {
    b.add(rbox(0.03, H - 0.1, D - 0.04, 0.008), K('steel'), at(s * (L / 2 - 0.015), y0 + 0.1 + (H - 0.1) / 2, 0));
  }
  b.add(rbox(L, 0.025, 0.03, 0.008), K('steel'), at(0, y0 + H, D / 2 - 0.16));
  b.add(rbox(L, 0.025, 0.03, 0.008), K('steel'), at(0, y0 + H, -D / 2 + 0.04));
  b.add(rbox(L, 0.03, 0.03, 0.008), K('steel'), at(0, y0 + 0.12, D / 2 - 0.02));
}

/* ------------------------------------------------------------------------------------------------
 * Seat fittings shared by the own seat and the opponent seat template
 * ---------------------------------------------------------------------------------------------- */

/** Kaiten hot-water tap with push lever over a perforated drip tray. Base at y = 0, faces +z. */
export function addHotWaterTap(b: Batch, kit: RestaurantKit, m: THREE.Matrix4): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Matrix4 => m.clone().multiply(tf(x, y, z, rx, ry, rz));
  b.add(rbox(0.2, 0.018, 0.17, 0.006), K('steel'), at(0, 0.009, 0.02));
  b.add(rbox(0.16, 0.006, 0.12, 0.003), K('steelDark'), at(0, 0.02, 0.03), { cast: false });
  b.add(rbox(0.14, 0.24, 0.1, 0.02), K('steel'), at(0, 0.14, -0.04));
  b.add(new THREE.CylinderGeometry(0.014, 0.012, 0.07, 10), K('steel'), at(0, 0.235, 0.03, 0.4, 0, 0));
  b.add(rbox(0.06, 0.03, 0.09, 0.012), K('lacquerBlack'), at(0, 0.27, 0.035, -0.25, 0, 0));
  b.add(new THREE.CylinderGeometry(0.018, 0.018, 0.012, 14).rotateX(Math.PI / 2), K('coral'), at(0, 0.17, 0.012));
}

/** Condiment caddy: lidded gari box, soy cruet, matcha tin and toothpick pot on a small hinoki tray. */
export function addCaddy(b: Batch, kit: RestaurantKit, m: THREE.Matrix4): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const at = (x: number, y: number, z: number, ry = 0, s = 1): THREE.Matrix4 => m.clone().multiply(tf(x, y, z, 0, ry, 0, s));
  b.add(rbox(0.46, 0.025, 0.2, 0.008), K('hinoki'), at(0, 0.0125, 0), { uv: { scale: 0.6, grain: 0 } });
  b.add(rbox(0.13, 0.1, 0.13, 0.012), K('walnut'), at(-0.14, 0.075, 0), { uv: { scale: 0.6, grain: 1 } });
  b.add(rbox(0.14, 0.022, 0.14, 0.008), K('walnut'), at(-0.14, 0.135, 0));
  b.add(new THREE.SphereGeometry(0.018, 10, 8), K('brass'), at(-0.14, 0.152, 0));
  b.add(lathe([[0, 0], [0.04, 0], [0.045, 0.06], [0.03, 0.1], [0.012, 0.12], [0.016, 0.135], [0, 0.135]], 20), K('ivory'), at(0.04, 0.025, 0.02));
  b.add(new THREE.CylinderGeometry(0.014, 0.014, 0.025, 10), K('lacquerRed'), at(0.04, 0.17, 0.02));
  b.add(new THREE.CylinderGeometry(0.038, 0.038, 0.11, 18), K('lacquer'), at(0.13, 0.08, -0.03));
  b.add(new THREE.CylinderGeometry(0.04, 0.04, 0.02, 18), K('brass'), at(0.13, 0.142, -0.03));
  b.add(new THREE.CylinderGeometry(0.022, 0.026, 0.06, 12), K('celadon'), at(0.18, 0.055, 0.05));
}

/** Rolled oshibori towel on a small woven tray. */
export function addOshibori(b: Batch, kit: RestaurantKit, m: THREE.Matrix4): void {
  b.add(rbox(0.3, 0.018, 0.13, 0.008), kit.mat('straw'), m.clone().multiply(tf(0, 0.009, 0)), { uv: { scale: 0.4, grain: 0 } });
  b.add(capsuleGeometry(0.035, 0.18).rotateZ(Math.PI / 2), kit.mat('towel'), m.clone().multiply(tf(0, 0.052, 0)));
}

/* ------------------------------------------------------------------------------------------------
 * Garnish for composed platters
 * ---------------------------------------------------------------------------------------------- */

/** Garnish at a point: shiso leaf, a gari (pickled ginger) rose and a lemon wheel. Base at y = 0. */
export function addGarnish(b: Batch, kit: RestaurantKit, m: THREE.Matrix4, seed: number): void {
  const r = rng(seed);
  const leafShape = new THREE.Shape();
  leafShape.moveTo(0, -0.11);
  leafShape.bezierCurveTo(0.09, -0.07, 0.1, 0.05, 0, 0.12);
  leafShape.bezierCurveTo(-0.1, 0.05, -0.09, -0.07, 0, -0.11);
  const leaf = new THREE.ShapeGeometry(leafShape, 10).rotateX(-Math.PI / 2);
  const uv = leaf.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 4 + 0.5, uv.getY(i) * 4 + 0.5);
  const p = leaf.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setY(i, 0.004 + 0.02 * p.getZ(i) ** 2 * 10 + Math.abs(p.getX(i)) * 0.06);
  leaf.computeVertexNormals();
  b.add(leaf, kit.mat('shiso'), m.clone().multiply(tf(0, 0, 0, 0, r() * 6, 0)), { cast: false });
  const petal = new THREE.SphereGeometry(0.05, 12, 6, 0, Math.PI * 1.3, 0, Math.PI / 2).scale(1, 0.55, 1);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const rr = i === 0 ? 0 : 0.025;
    b.add(petal, kit.mat('gari'), m.clone().multiply(tf(0.05 + Math.cos(a) * rr, 0.012, 0.04 + Math.sin(a) * rr, 0, a, 0, i === 0 ? 0.7 : 1)), { cast: false });
  }
  b.add(new THREE.CylinderGeometry(0.06, 0.06, 0.012, 24), kit.mat('lemon'), m.clone().multiply(tf(-0.06, 0.03, -0.03, 0.35, 0, 0.2)));
}
