/**
 * Restaurant set dressing for the seated kaiten scene (`scene.ts` owns gameplay, animation and picking).
 *
 * - World constants and the stadium (oval) geometry shared with the belt logic.
 * - Footed stoneware, drawn glazes and hand-shaped tableware.
 * - A static batcher that merges set pieces per material (few draw calls for a richly detailed room).
 * - `RestaurantKit` caches and owns every set-dressing geometry, material and texture; `dispose()` frees them.
 * - Builders for lantern lighting, layered architecture, the counter, belt channel and chef island.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { addLight, type Quality } from './post';
import { weldVertices } from './weld';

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
const FLOOR_Y = -1.6;
const BACK_Z = -12;
/** The wall behind the guests (front of house). */
export const FRONT_Z = 17;
/** Underside of the ceiling boards. */
export const CEILING_Y = 7.45;
const ISLAND_TOP = COUNTER_Y + 0.02;
export const PALETTE = { emerald: '#1f5e4f', ivory: '#f5eedd', coral: '#d9603f', cream: '#efe4cc' } as const;

type PaperColor = typeof PALETTE.ivory | typeof PALETTE.coral;
/** Lantern positions (x, y, z, paper). Those in SHADOW_LANTERNS and FILL_LANTERNS carry real lights. */
const LANTERNS: readonly (readonly [number, number, number, PaperColor])[] = [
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
const ALL_LANTERNS = [...LANTERNS, ...FRONT_LANTERNS];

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

export function woodGrain(base: string, dark: string, light: string, seed: number, planks = 0): (ctx: CanvasRenderingContext2D, w: number, h: number) => void {
  return (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    const r = rng(seed);
    const count = Math.max(1, planks);
    const board = h / count;
    for (let i = 0; i < count; i++) {
      const y0 = i * board;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, y0, w, board);
      ctx.clip();
      ctx.fillStyle = i % 2 ? light : dark;
      ctx.globalAlpha = planks ? r() * 0.15 : 0.03;
      ctx.fillRect(0, y0, w, board);

      const knotX = w * (0.23 + r() * 0.54);
      const knotY = y0 + board * (0.3 + r() * 0.4);
      const knotWidth = w * (0.035 + r() * 0.025);
      const curl = 0.5 + r() * 3;
      const fibers = Math.max(28, Math.round(board * 0.95));
      for (let j = 0; j < fibers; j++) {
        const y = y0 + r() * board;
        const dy = y - knotY;
        const warp = Math.sign(dy) * board * 0.17 * Math.exp(-Math.abs(dy) / (board * 0.13));
        const wave = (0.014 + r() * 0.026) * board;
        ctx.strokeStyle = r() > 0.57 ? light : dark;
        ctx.globalAlpha = 0.08 + r() * 0.19;
        ctx.lineWidth = 0.35 + r() ** 2 * 2.1;
        ctx.beginPath();
        for (let k = 0; k <= 48; k++) {
          const x = (k / 48) * w;
          const theta = (k / 48) * Math.PI * 2;
          const grain = Math.sin(theta + curl + y * 0.085) + 0.28 * Math.sin(theta * 3 - y * 0.12);
          const dx = (x - knotX) / knotWidth;
          ctx.lineTo(x, y + wave * grain + warp * Math.exp(-dx * dx));
        }
        ctx.stroke();
      }
      ctx.strokeStyle = dark;
      for (let j = 1; j <= 3; j++) {
        ctx.globalAlpha = 0.26 - j * 0.04;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.ellipse(knotX, knotY, knotWidth * j * 0.37, board * j * 0.026, -0.055, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
    if (planks > 0) {
      ctx.save();
      ctx.globalAlpha = 0.46;
      ctx.fillStyle = dark;
      for (let i = 0; i < count; i++) ctx.fillRect(0, i * board, w, 1.2);
      ctx.globalAlpha = 0.34;
      ctx.fillStyle = light;
      for (let i = 0; i < count; i++) ctx.fillRect(0, i * board + 1.2, w, 0.8);
      ctx.restore();
    }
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

/** Merge `parts` into one geometry and dispose them (null if the merge fails). */
function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  const merged = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());
  return merged;
}

const lathe = (profile: readonly (readonly [number, number])[], segments = 32): THREE.LatheGeometry =>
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

// Glazed ceramics

const GLAZE = {
  ivory: new THREE.Color('#f3ead6'),
  ivoryWarm: new THREE.Color('#efe0c4'),
  emerald: new THREE.Color('#1d5a4b'),
  emeraldPool: new THREE.Color('#123f35'),
  coral: new THREE.Color('#d9603f'),
  celadon: new THREE.Color('#b4cdbd'),
  ochre: new THREE.Color('#c39b70'),
};

const gauss = (t: number): number => Math.exp(-t * t);

/** Emerald glaze pooled along the foot of a ceramic piece, with irregular drips, over the current colour in `out`. */
function dripGlaze(x: number, y: number, z: number, line: number, out: THREE.Color): void {
  const drip = line + 0.009 * Math.sin(x * 21 + z * 6) + 0.006 * Math.sin(x * 57 + z * 13 + 1.3) + 0.012 * Math.max(0, Math.sin(x * 9 - z * 4)) ** 6;
  const t = smoothstep(drip + 0.007, drip - 0.007, y);
  out.lerp(GLAZE.emerald, t);
  if (t > 0.5) out.lerp(GLAZE.emeraldPool, smoothstep(drip - 0.01, drip - 0.04, y) * 0.6);
}

interface PlatterSize {
  /** Flat serving plateau (x by z) that the dish grid occupies. */
  width: number;
  depth: number;
}

/** Low-frequency glaze mottling so large glazed planes read as ceramic rather than flat paint. */
function mottle(x: number, z: number, out: THREE.Color): void {
  const n = Math.sin(x * 3.1 + Math.sin(z * 2.3) * 1.7) * Math.sin(z * 4.3 - x * 1.3) * 0.5 + 0.5;
  out.lerp(GLAZE.ivoryWarm, n * 0.55);
}

/** Height of the flat well on each serving platter. */
export const PLATTER_WELL_Y = 0.07;

/** Footed stoneware with a flat well and a rolled, hand-glazed lip. */
function sushiPlatter({ width, depth }: PlatterSize): THREE.BufferGeometry {
  const halfX = width / 2, halfZ = depth / 2, well = PLATTER_WELL_Y;
  const positions: number[] = [], index: number[] = [];
  const cornerSteps = 6, edgeSteps = 9;
  const stride = 4 * (cornerSteps + edgeSteps);
  const ring = (pad: number, y: number, scale = 1): void => {
    // The long sides have a slimmer roll, so the rotated three-row platter stays on the counter.
    const hw = halfX + pad, hd = halfZ + (pad <= 0.04 ? pad : 0.04 + (pad - 0.04) * 0.3);
    const r = Math.min(0.118, hw * 0.4, hd * 0.4);
    const corners = [[hw - r, hd - r], [-hw + r, hd - r], [-hw + r, -hd + r], [hw - r, -hd + r]];
    const first = positions.length / 3;
    const vertex = (x: number, z: number): void => {
      const phase = Math.atan2(z / hd, x / hw);
      const cut = 1 + 0.0028 * Math.sin(phase * 3 + 0.7) + 0.0015 * Math.sin(phase * 7);
      const lip = Math.max(0, y - well) * 0.12 * Math.sin(phase * 5 + 0.8);
      positions.push(x * cut * scale, y + lip, z * cut * scale);
    };
    for (const [corner, [cx, cz]] of corners.entries()) {
      const a = corner * Math.PI / 2, b = a + Math.PI / 2;
      for (let i = 0; i <= cornerSteps; i++) {
        const angle = a + (b - a) * i / cornerSteps;
        vertex(cx + r * Math.cos(angle), cz + r * Math.sin(angle));
      }
      const [nx, nz] = corners[(corner + 1) % corners.length];
      for (let i = 1; i < edgeSteps; i++) {
        const t = i / edgeSteps;
        vertex(THREE.MathUtils.lerp(cx, nx, t) + r * Math.cos(b), THREE.MathUtils.lerp(cz, nz, t) + r * Math.sin(b));
      }
    }
    if (first === 0) return;
    const prev = first - stride;
    for (let i = 0; i < stride; i++) {
      const next = (i + 1) % stride;
      index.push(prev + i, first + i, prev + next, prev + next, first + i, first + next);
    }
  };

  const profile = [
    [-0.064, 0.008], [-0.058, 0], [-0.034, 0], [-0.024, 0.013],
    [0.015, 0.023], [0.056, 0.042], [0.084, 0.072], [0.081, 0.089], [0.065, 0.097],
    [0.052, 0.092], [0.044, 0.079], [0.04, well],
  ];
  for (const [pad, y] of profile) ring(pad, y);
  ring(0.04, well, 0.78);
  ring(0.04, well, 0.44);
  const bottom = positions.length / 3, top = bottom + 1, last = bottom - stride;
  positions.push(0, 0.008, 0, 0, well, 0);
  for (let i = 0; i < stride; i++) {
    const next = (i + 1) % stride;
    index.push(bottom, i, next, top, last + next, last + i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  paintGeometry(g, (x, y, z, out) => {
    mottle(x, z, out.copy(GLAZE.ivory));
    const brush = Math.sin(z * 17 + 0.6) * 0.044 + Math.sin(z * 35 + x * 6) * 0.018;
    const end = smoothstep(0.74, 1.03, Math.abs(x) / halfX + brush + (x < 0 ? 0.052 : 0));
    const lip = smoothstep(0.073, 0.096, y);
    out.lerp(GLAZE.celadon, Math.max(end * 0.87, lip * 0.38));
    out.lerp(GLAZE.emerald, end ** 2 * (0.64 + lip * 0.22));
    out.lerp(GLAZE.ochre, (1 - smoothstep(0.012, 0.032, y)) * 0.83);
  });
  return g;
}

/** Glazed bridge rest with a shallow saddle under the sticks. */
function chopstickRest(): THREE.BufferGeometry {
  const profile = [
    [-0.237, 0.03, 0.039, 0.083], [-0.223, 0.052, 0.015, 0.119], [-0.192, 0.072, 0, 0.132],
    [-0.141, 0.079, 0, 0.124], [-0.092, 0.081, 0.011, 0.112], [-0.05, 0.083, 0.017, 0.104],
    [0, 0.085, 0.02, 0.102], [0.05, 0.083, 0.017, 0.104], [0.094, 0.08, 0.012, 0.113],
    [0.146, 0.076, 0, 0.122], [0.187, 0.069, 0, 0.129], [0.219, 0.049, 0.014, 0.114], [0.231, 0.029, 0.036, 0.082],
  ];
  const circle = 16, positions: number[] = [], index: number[] = [];
  for (const [row, [z, width, base, top]] of profile.entries()) {
    for (let i = 0; i < circle; i++) {
      const angle = i * Math.PI * 2 / circle;
      const f = Math.max(0, (Math.cos(angle) + 0.88) / 1.88);
      positions.push(width * Math.sin(angle), THREE.MathUtils.lerp(base, top, f ** 0.69), z);
      if (row === 0) continue;
      const prev = (row - 1) * circle, thisRing = row * circle, next = (i + 1) % circle;
      index.push(prev + i, thisRing + i, prev + next, prev + next, thisRing + i, thisRing + next);
    }
  }
  const bottom = positions.length / 3, last = bottom - circle;
  positions.push(0, 0.063, profile[0][0], 0, 0.06, profile[profile.length - 1][0]);
  for (let i = 0; i < circle; i++) {
    const next = (i + 1) % circle;
    index.push(bottom, i, next, bottom + 1, last + next, last + i);
  }
  const rest = new THREE.BufferGeometry();
  rest.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  rest.setIndex(index);
  rest.computeVertexNormals();
  paintGeometry(rest, (x, y, z, out) => {
    const dip = Math.abs(z) + 0.013 * Math.sin(x * 90 + y * 24) + (z < 0 ? 0.014 : 0);
    out.copy(GLAZE.ivory).lerp(GLAZE.celadon, smoothstep(0.072, 0.16, dip));
    out.lerp(GLAZE.emerald, smoothstep(0.117, 0.226, dip) * 0.85);
    out.lerp(GLAZE.ochre, 1 - smoothstep(0.004, 0.025, y));
  });
  return rest;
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
  recomputeLatheNormals(g);
  return g;
}

// Static batching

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
      u = c[(d + 1) % 3];
      v = c[(d + 2) % 3];
    } else {
      u = c[grain];
      v = c[3 - d - grain];
    }
    uv[i * 2] = u / scale;
    uv[i * 2 + 1] = v / scale;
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

// Materials, textures and cached geometry

const MATERIALS = {
  plaster: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 512, plasterDraw), color: '#fff6e8', roughness: 0.95 }),
  cedar: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, woodGrain('#6a4128', '#432716', '#835638', 61)), roughness: 0.62 }),
  walnut: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, woodGrain('#4d301e', '#2e1b10', '#64412a', 67)), roughness: 0.5 }),
  hinoki: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, woodGrain('#e2c294', '#bd9160', '#f3dab3', 71)), roughness: 0.5 }),
  boards: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 256, woodGrain('#d8ba90', '#9b714d', '#f1d6ac', 107, 5)), roughness: 0.72 }),
  ceiling: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 256, woodGrain('#7d5435', '#54351f', '#93684a', 73, 5)), roughness: 0.8 }),
  floor: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 512, floorDraw), roughness: 0.76 }),
  lacquer: () => new THREE.MeshPhysicalMaterial({ color: '#235849', roughness: 0.32, clearcoat: 0.85, clearcoatRoughness: 0.15 }),
  lacquerBlack: () => new THREE.MeshPhysicalMaterial({ color: '#1d1512', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12 }),
  lacquerRed: () => new THREE.MeshPhysicalMaterial({ color: '#9e2a1d', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12 }),
  brass: () => new THREE.MeshStandardMaterial({ color: '#cba769', metalness: 0.9, roughness: 0.36 }),
  steel: () => new THREE.MeshStandardMaterial({ color: '#c6cbc7', metalness: 0.88, roughness: 0.67, roughnessMap: canvasTex(128, 64, brushedDraw, false) }),
  steelDark: () => new THREE.MeshStandardMaterial({ color: '#56595a', metalness: 0.7, roughness: 0.45 }),
  rubber: () => new THREE.MeshStandardMaterial({ color: '#2b2826', roughness: 0.8 }),
  slat: () => new THREE.MeshStandardMaterial({ color: '#d9d6cb', roughness: 0.46, metalness: 0.2 }),
  washi: () => new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, washiDraw), color: '#f2e9d6', roughness: 0.94 }),
  kitchen: () => new THREE.MeshStandardMaterial({ color: '#2e241b', roughness: 0.98 }),
  windowNight: () => new THREE.MeshBasicMaterial({ map: canvasTex(64, 64, sideWindowDraw), fog: false }),
  shade: () => new THREE.MeshStandardMaterial({ color: '#24170f', roughness: 1 }),
  stone: () => new THREE.MeshStandardMaterial({ color: '#97958c', roughness: 0.9, vertexColors: true }),
  bamboo: () => new THREE.MeshStandardMaterial({ roughness: 0.52, vertexColors: true }),
  sudare: () => new THREE.MeshStandardMaterial({ map: canvasTex(256, 128, sudareDraw), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.72 }),
  leaf: () => new THREE.MeshStandardMaterial({ roughness: 0.58, side: THREE.DoubleSide, vertexColors: true }),
  blossom: () => new THREE.MeshStandardMaterial({ roughness: 0.72, side: THREE.DoubleSide, vertexColors: true }),
  branch: () => new THREE.MeshStandardMaterial({ color: '#4a3020', roughness: 0.8 }),
  glass: () => new THREE.MeshPhysicalMaterial({ color: '#e8f4f2', roughness: 0.04, metalness: 0, transparent: true, opacity: 0.16, depthWrite: false, envMapIntensity: 1.4, side: THREE.DoubleSide }),
  bottleGreen: () => new THREE.MeshPhysicalMaterial({ color: '#284a38', roughness: 0.14, clearcoat: 1 }),
  bottleAmber: () => new THREE.MeshPhysicalMaterial({ color: '#754625', roughness: 0.13, clearcoat: 1 }),
  label: () => new THREE.MeshStandardMaterial({ map: canvasTex(256, 128, labelDraw), roughness: 0.85 }),
  figure: () => new THREE.MeshPhysicalMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.07 }),
  stoneware: () => new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.39, clearcoat: 0.36, clearcoatRoughness: 0.23 }),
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
  ikura: () => new THREE.MeshPhysicalMaterial({ color: '#e65a23', roughness: 0.16, clearcoat: 1 }),
  gari: () => new THREE.MeshPhysicalMaterial({ color: '#f4b3a8', roughness: 0.3, clearcoat: 0.6, side: THREE.DoubleSide }),
  shiso: () => new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, shisoDraw), roughness: 0.55, side: THREE.DoubleSide }),
  lemon: () => new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, lemonDraw), roughness: 0.45 }),
  wasabiRoot: () => new THREE.MeshStandardMaterial({ color: '#7f9e4b', roughness: 0.7 }),
  rice: () => new THREE.MeshStandardMaterial({ color: '#faf6ec', roughness: 0.8 }),
  blade: () => new THREE.MeshStandardMaterial({ color: '#d9dcdc', metalness: 1, roughness: 0.18 }),
  rope: () => new THREE.MeshStandardMaterial({ color: '#c94a32', roughness: 0.8 }),
  straw: () => new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, strawDraw), roughness: 0.9 }),
  towel: () => new THREE.MeshStandardMaterial({ map: canvasTex(128, 64, towelDraw), roughness: 0.95 }),
  cushion: () => new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, cushionDraw), roughness: 0.95 }),
  runner: () => new THREE.MeshStandardMaterial({ map: canvasTex(192, 512, runnerDraw), roughness: 0.95 }),
  tatami: () => new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, tatamiDraw), roughness: 0.85 }),
  tataki: () => new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, tatakiDraw), roughness: 0.9 }),
  street: () => new THREE.MeshBasicMaterial({ map: canvasTex(512, 256, streetDraw), toneMapped: false, fog: false }),
  fuda: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 256, fudaDraw), roughness: 0.75 }),
  kanban: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, kanbanDraw), roughness: 0.55 }),
  norenFront: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, norenDraw), roughness: 0.9, side: THREE.DoubleSide }),
  neko: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 512, nekoDraw), roughness: 0.24 }),
} satisfies Record<string, () => THREE.Material>;

type MaterialName = keyof typeof MATERIALS;

function plasterDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#f3e8d2';
  ctx.fillRect(0, 0, w, h);
  const r = rng(101);
  for (let i = 0; i < 32; i++) {
    const x = r() * w, y = r() * h, radius = 25 + r() * 54;
    const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
    g.addColorStop(0, i % 2 ? 'rgba(180,150,108,0.11)' : 'rgba(255,251,240,0.24)');
    g.addColorStop(1, 'rgba(235,220,193,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  for (let i = 0; i < 4900; i++) {
    ctx.fillStyle = i % 2 ? 'rgba(139,111,77,0.16)' : 'rgba(255,252,243,0.32)';
    const size = 0.5 + r() * 1.45;
    ctx.fillRect(r() * w, r() * h, size * 1.45, size);
  }
}

function floorDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  woodGrain('#754e36', '#472d20', '#966a49', 3, 7)(ctx, w, h);
  const r = rng(79);
  for (let i = 0; i < 7; i++) {
    const x = (0.08 + r() * 0.84) * w;
    const y = i * h / 7;
    ctx.fillStyle = 'rgba(53,35,24,0.52)';
    ctx.fillRect(x, y, 1.7, h / 7);
    ctx.fillStyle = 'rgba(208,152,107,0.21)';
    ctx.fillRect(x + 1.7, y, 1, h / 7);
  }
}

function paperFibres(ctx: CanvasRenderingContext2D, w: number, h: number, count: number, seed: number): void {
  const r = rng(seed);
  for (let i = 0; i < count; i++) {
    ctx.strokeStyle = i % 2 ? 'rgba(141,110,72,0.18)' : 'rgba(255,252,240,0.4)';
    ctx.lineWidth = 0.35 + r() * 0.65;
    ctx.beginPath();
    const x = r() * w, y = r() * h, a = r() * Math.PI, length = 2 + r() ** 2 * 14;
    const dx = Math.cos(a) * length, dy = Math.sin(a) * length;
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + dx * 0.6, y + dy * 0.5 + 2, x + dx, y + dy);
    ctx.stroke();
  }
}

function washiDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const g = ctx.createRadialGradient(w * 0.53, h * 0.42, h * 0.06, w * 0.48, h * 0.46, h * 0.75);
  g.addColorStop(0, '#fffaee');
  g.addColorStop(0.64, '#f0e6ce');
  g.addColorStop(1, '#ded0b2');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  paperFibres(ctx, w, h, 670, 109);
}

function sideWindowDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#172330');
  g.addColorStop(1, '#0c131a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function brushedDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = rng(102);
  for (let y = 0; y < h; y++) {
    const value = 136 + Math.round(r() * 53);
    ctx.fillStyle = `rgb(${value},${value},${value})`;
    ctx.fillRect(0, y, w, 1);
  }
  for (let i = 0; i < 220; i++) {
    ctx.fillStyle = i % 2 ? 'rgba(240,240,240,0.22)' : 'rgba(51,51,51,0.18)';
    ctx.fillRect(r() * w, r() * h, 4 + r() * 28, 0.75);
  }
}

function sudareDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h);
  const r = rng(113);
  for (let y = 0; y < h; y += 8) {
    const g = ctx.createLinearGradient(0, y, 0, y + 6);
    g.addColorStop(0, '#e4c58b');
    g.addColorStop(0.45, r() > 0.5 ? '#b7905a' : '#c4a56b');
    g.addColorStop(1, '#7c6040');
    ctx.fillStyle = g;
    ctx.fillRect(0, y, w, 6);
    ctx.fillStyle = 'rgba(76,55,34,0.16)';
    for (let i = 0; i < 6; i++) ctx.fillRect(r() * w, y + 1 + r() * 4, 18 + r() * 48, 0.6);
  }
  for (const x of [w * 0.18, w * 0.5, w * 0.82]) {
    ctx.fillStyle = '#665039';
    ctx.fillRect(x - 1.5, 0, 3, h);
    ctx.fillStyle = '#c4ac7c';
    for (let y = 2; y < h; y += 8) ctx.fillRect(x - 0.45, y, 1, 4);
  }
}

function labelDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  washiDraw(ctx, w, h);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 36px "Yu Mincho", "Noto Serif CJK JP", serif';
  for (const [i, color] of [PALETTE.emerald, PALETTE.coral, '#404942', '#7b4840'].entries()) {
    const x = (i + 0.5) * w / 4;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.strokeRect(x - 25, 10, 50, h - 20);
    ctx.fillStyle = color;
    ctx.fillText('酒', x, h * 0.4);
    ctx.fillRect(x - 9, h * 0.62, 18, 18);
    ctx.strokeStyle = '#f1dfbf';
    ctx.strokeRect(x - 5, h * 0.62 + 4, 10, 10);
  }
}

function iceDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#c6d4d2';
  ctx.fillRect(0, 0, w, h);
  const r = rng(127);
  for (let i = 0; i < 610; i++) {
    const x = r() * w, y = r() * h, s = 1 + r() ** 1.4 * 7;
    ctx.beginPath();
    ctx.moveTo(x - s, y - s * 0.2);
    ctx.lineTo(x - s * 0.35, y - s * 0.68);
    ctx.lineTo(x + s * (r() + 0.2), y - s * 0.31);
    ctx.lineTo(x + s * 0.78, y + s * 0.32);
    ctx.lineTo(x - s * 0.16, y + s * 0.76);
    ctx.closePath();
    ctx.fillStyle = r() > 0.35 ? 'rgba(242,247,241,0.64)' : 'rgba(91,131,140,0.26)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(248,254,251,0.62)';
    ctx.lineWidth = 0.65;
    ctx.stroke();
  }
}

function fishDraw(base: string, fat: string, lines: number): (ctx: CanvasRenderingContext2D, w: number, h: number) => void {
  return (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    const r = rng(219 + lines);
    const grain = ctx.createLinearGradient(0, 0, 0, h);
    grain.addColorStop(0, 'rgba(118,49,37,0.18)');
    grain.addColorStop(0.45, 'rgba(255,222,193,0.2)');
    grain.addColorStop(1, 'rgba(92,39,34,0.13)');
    ctx.fillStyle = grain;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = fat;
    for (let i = -1; i <= lines; i++) {
      ctx.lineWidth = 1.1 + r() * 2.2;
      ctx.globalAlpha = 0.45 + r() * 0.34;
      ctx.beginPath();
      const x = ((i + 0.5) * w) / lines;
      ctx.moveTo(x - 22, 0);
      ctx.bezierCurveTo(x - 13, h * 0.41, x + 15, h * 0.58, x + 21, h);
      ctx.stroke();
      ctx.globalAlpha *= 0.39;
      ctx.lineWidth *= 0.5;
      ctx.beginPath();
      ctx.moveTo(x - 17, 0);
      ctx.bezierCurveTo(x, h * 0.41, x + 20, h * 0.64, x + 26, h);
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
  ctx.fillStyle = '#b89b62';
  ctx.fillRect(0, 0, w, h);
  const r = rng(131);
  for (let y = 0; y < h; y += 8) {
    for (let x = -6; x < w; x += 6) {
      const at = x + (y % 16 ? 3 : 0);
      ctx.fillStyle = r() > 0.5 ? '#d0b57c' : '#c0a46e';
      ctx.fillRect(at, y, 5, 8);
      ctx.fillStyle = 'rgba(88,61,36,0.38)';
      ctx.fillRect(at, y + 6, 5, 2);
      ctx.fillStyle = 'rgba(255,238,190,0.35)';
      ctx.fillRect(at + 1, y + 1, 1, 5);
    }
  }
}

function clothWeave(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = 'rgba(21,25,19,0.13)';
  for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
  ctx.fillStyle = 'rgba(255,240,210,0.13)';
  for (let x = 0; x < w; x += 3) ctx.fillRect(x, 0, 1, h);
}

function towelDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#eee6d7';
  ctx.fillRect(0, 0, w, h);
  clothWeave(ctx, w, h);
  ctx.fillStyle = 'rgba(89,86,66,0.14)';
  for (const y of [h * 0.08, h * 0.16, h * 0.84, h * 0.92]) ctx.fillRect(0, y, w, 1.3);
}

function cushionDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  seigaiha(ctx, 0, 0, w, h, 16, '#458671', '#24594d');
  clothWeave(ctx, w, h);
}

/** Woven rush with patterned heri binding on the long edges. */
function tatamiDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = rng(151);
  ctx.fillStyle = '#cdc18b';
  ctx.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 2) {
    ctx.fillStyle = r() > 0.5 ? 'rgba(120,108,52,0.26)' : 'rgba(252,242,196,0.31)';
    ctx.fillRect(x, 0, 1, h);
  }
  for (let y = 0; y < h; y += 4) {
    ctx.fillStyle = 'rgba(98,89,40,0.15)';
    ctx.fillRect(0, y, w, 1);
    ctx.fillStyle = 'rgba(243,233,177,0.22)';
    for (let x = (y % 8 ? 1 : 4); x < w; x += 6) ctx.fillRect(x, y + 1, 3, 1);
  }
  for (const x of [0, w - 12]) {
    ctx.fillStyle = '#263b33';
    ctx.fillRect(x, 0, 12, h);
    ctx.fillStyle = '#67816a';
    ctx.fillRect(x + 2, 0, 1, h);
    ctx.fillRect(x + 9, 0, 1, h);
    ctx.fillStyle = '#87927a';
    for (let y = 2; y < h; y += 7) ctx.fillRect(x + 5, y, 2, 2);
  }
}

/** Woven runner from the entrance to the counter: emerald field, ivory and coral borders, wave bands at both ends. */
function runnerDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = PALETTE.emerald;
  ctx.fillRect(0, 0, w, h);
  clothWeave(ctx, w, h);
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
  ctx.strokeStyle = '#53816c';
  ctx.lineWidth = 1;
  ctx.strokeRect(17, 48, w - 34, h - 96);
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

const LANTERN_RIBS = 14;

function lanternPaperDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#dbab74');
  g.addColorStop(0.23, '#fff0d7');
  g.addColorStop(0.52, '#fff9ed');
  g.addColorStop(0.83, '#ffe7c6');
  g.addColorStop(1, '#cb9561');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  paperFibres(ctx, w, h, 750, 89);
  for (const u of [0.25, 0.75]) {
    ctx.save();
    ctx.translate(w * u, h * 0.49);
    ctx.scale(w * 0.057, h * 0.127);
    ctx.strokeStyle = ctx.fillStyle = 'rgba(115,35,25,0.72)';
    ctx.lineWidth = 0.064;
    ctx.beginPath();
    ctx.arc(0, 0, 0.94, 0, Math.PI * 2);
    ctx.stroke();
    for (let petal = 0; petal < 5; petal++) {
      ctx.beginPath();
      ctx.ellipse(0, -0.46, 0.177, 0.277, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.rotate(Math.PI * 2 / 5);
    }
    ctx.beginPath();
    ctx.arc(0, 0, 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const step = h / LANTERN_RIBS;
  for (let i = 0; i < LANTERN_RIBS; i++) {
    const y = i * step;
    const fold = ctx.createLinearGradient(0, y, 0, y + step);
    fold.addColorStop(0, 'rgba(115,54,25,0.34)');
    fold.addColorStop(0.22, 'rgba(115,54,25,0)');
    fold.addColorStop(0.58, 'rgba(255,246,214,0.12)');
    fold.addColorStop(1, 'rgba(115,54,25,0.34)');
    ctx.fillStyle = fold;
    ctx.fillRect(0, y, w, step);
  }
  ctx.fillStyle = 'rgba(160,110,63,0.23)';
  ctx.fillRect(w * 0.51, 0, 2.6, h);
}

function lanternPaper(kit: RestaurantKit, map: THREE.Texture, ivory: number, coral: number): Record<PaperColor, THREE.Material> {
  const make = (color: PaperColor, glow: number): THREE.Material => kit.own(new THREE.MeshStandardMaterial({
    map, color, emissive: color, emissiveMap: map, emissiveIntensity: glow, roughness: 0.8,
  }));
  return { [PALETTE.ivory]: make(PALETTE.ivory, ivory), [PALETTE.coral]: make(PALETTE.coral, coral) };
}

type CacheKey = 'seatPlatter' | 'chopstickRest' | 'knob' | 'torsoVase' | 'tokkuri' | 'slat';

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

  /** Serving platter sized to the current dish grid. */
  ownPlatter(size: PlatterSize): THREE.BufferGeometry {
    const key = `${size.width.toFixed(3)}x${size.depth.toFixed(3)}`;
    let g = this.platters.get(key);
    if (!g) {
      g = sushiPlatter(size);
      this.platters.set(key, g);
    }
    return g;
  }

  seatPlatter(): THREE.BufferGeometry {
    return this.cached('seatPlatter', () => sushiPlatter({ width: 3.56, depth: 1.0 }));
  }

  chopstickRest(): THREE.BufferGeometry {
    return this.cached('chopstickRest', chopstickRest);
  }

  private restSupportHeight = 0;

  /** Height under the resting chopsticks at local z = ±0.05. */
  restSupport(): number {
    if (this.restSupportHeight === 0) {
      const p = this.chopstickRest().getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        if (Math.abs(p.getX(i)) <= 0.07 && Math.abs(Math.abs(p.getZ(i)) - 0.05) <= 0.004) this.restSupportHeight = Math.max(this.restSupportHeight, p.getY(i));
      }
    }
    return this.restSupportHeight;
  }

  /** Turned coral-glazed pull for the tray dome. */
  knob(): THREE.BufferGeometry {
    return this.cached('knob', () => lathe([[0, 0], [0.101, 0], [0.12, 0.012], [0.118, 0.031], [0.09, 0.046],
      [0.061, 0.077], [0.058, 0.111], [0.083, 0.134], [0.111, 0.162], [0.113, 0.19], [0.102, 0.219],
      [0.08, 0.239], [0.043, 0.254], [0, 0.259]], 24));
  }

  /** Tall emerald torso vase with a flared lip (ikebana). Base at y = 0, height 0.92. */
  torsoVase(): THREE.BufferGeometry {
    return this.cached('torsoVase', () => {
      const g = torsoLathe([[0, 0], [0.125, 0], [0.145, 0.012], [0.15, 0.039], [0.178, 0.067], [0.214, 0.172], [0.233, 0.302], [0.222, 0.383], [0.193, 0.49], [0.163, 0.577], [0.184, 0.645], [0.218, 0.725], [0.209, 0.777], [0.166, 0.821], [0.087, 0.863], [0.068, 0.888], [0.088, 0.911], [0.088, 0.922], [0.075, 0.925], [0.059, 0.905], [0.047, 0.87], [0, 0.854]], 0.74, 0.025, 0.3, 28);
      paintGeometry(g, (x, y, z, out) => {
        const theta = Math.atan2(z, x);
        const run = 0.708 - 0.05 * Math.max(0, Math.sin(theta * 7)) ** 3 - 0.026 * Math.sin(theta * 11);
        out.copy(GLAZE.emerald).lerp(GLAZE.ivory, smoothstep(run - 0.015, run + 0.03, y));
        out.lerp(GLAZE.coral, smoothstep(0.889, 0.921, y) * 0.75);
        out.lerp(GLAZE.ochre, 1 - smoothstep(0.028, 0.059, y));
        out.multiplyScalar(0.94 + 0.06 * Math.sin(y * 107 + Math.sin(theta * 3) * 0.19) ** 6);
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

// Environment and lights

/**
 * Lanterns that cast the room's shadows at night: [index into ALL_LANTERNS, luminous intensity (candela), where the pool
 * falls, cone half-angle]. Each shines down as a soft-edged shadowed spot: the one over the belt onto the guest's tray,
 * the two over the curved counter ends across the guests' places (side light that models the food). Touch and small
 * screens keep the first and light the others as shadowless fill.
 */
const SHADOW_LANTERNS: readonly (readonly [number, number, readonly [number, number, number], number])[] = [
  [1, 95, [0, COUNTER_Y, 3], 0.55], [7, 90, [-1.2, COUNTER_Y, 4.6], 0.6], [8, 90, [1.2, COUNTER_Y, 4.6], 0.6],
];
/**
 * Shadowless fill lanterns [index, candela, range (0: unlimited)]: the island's outer pair and the back pair over the
 * chef's bar light the room; the back corners' pair, hanging over the far guests, warms only their corner (walls, seats,
 * the guests' backs), and so do the front four over the front of house (the room behind the guests). Fragments beyond a light's range skip it (LIT_ONLY), so the corners cost little elsewhere.
 */
const FILL_LANTERNS: readonly (readonly [number, number, number])[] = [[0, 12, 0], [2, 12, 0], [5, 10, 0], [6, 10, 0], [3, 24, 9], [4, 24, 9], [9, 8, 9], [10, 8, 9], [11, 8, 9], [12, 8, 9]];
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
 * three shades every light at every fragment, even where the light adds nothing: outside a spot's cone or a light's
 * range, in its shadow, on a surface turned away from it (and from it under the clearcoat too). The spots light only
 * the counter, so most of the room paid for BRDFs that came out black. Skipping those leaves every pixel as it was and
 * takes about a seventh off the scene draw, at the landing and seated alike. The chunk is three's, shared by the whole
 * page: a bench that loads another copy of src/client beside this one (a baseline) draws with the patch too, so a
 * baseline for lighting cost belongs in a page of its own.
 */
const DIRECT_LIGHT = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
const LIT_ONLY = 'if ( directLight.color != vec3( 0.0 ) && ( dot( geometryNormal, directLight.direction ) > 0.0 || dot( geometryClearcoatNormal, directLight.direction ) > 0.0 ) ) ';
if (!THREE.ShaderChunk.lights_fragment_begin.includes(LIT_ONLY)) {
  const loops = THREE.ShaderChunk.lights_fragment_begin.split(DIRECT_LIGHT);
  // Point, spot and directional: a three.js upgrade that reshapes them must not silently bring the cost back.
  if (loops.length !== 4) throw new Error('three.js lights_fragment_begin changed: update LIT_ONLY in restaurant.ts');
  THREE.ShaderChunk.lights_fragment_begin = loops.join(LIT_ONLY + DIRECT_LIGHT);
}

/**
 * The lanterns are the room's only lights: warm pools with inverse-square falloff. The shadow lanterns shine down as
 * soft-edged spots that cast the shadows (one shadow map each), the fill lanterns light the walls and the edges.
 */
export function buildLighting(scene: THREE.Scene, quality: Quality): void {
  const high = quality === 'high';
  const shadowed = high ? SHADOW_LANTERNS : SHADOW_LANTERNS.slice(0, 1);
  // The low tier keeps the island's pair and the back corners' (range-limited, cheap elsewhere), not the chef's bar pair.
  const fill = high ? FILL_LANTERNS : [...SHADOW_LANTERNS.slice(1).map(([i]) => [i, LOW_TIER_SHADOW_FILL, 0] as const), ...FILL_LANTERNS.slice(0, 2), ...FILL_LANTERNS.slice(4)];
  shadowed.forEach(([index, candela, at, angle], i) => {
    const [x, y, z] = ALL_LANTERNS[index];
    const spot = new THREE.SpotLight(LANTERN_LIGHT, candela, 0, angle, 1, 2);
    spot.position.set(x, y - 0.2, z);
    spot.target.position.set(...at);
    spot.castShadow = true;
    const size = high && i === 0 ? 2048 : 1024;
    spot.shadow.mapSize.set(size, size);
    spot.shadow.camera.near = 0.5;
    spot.shadow.camera.far = 16;
    spot.shadow.bias = -0.00005;
    spot.shadow.normalBias = 0.003;
    scene.add(spot, spot.target);
  });
  for (const [index, candela, range] of fill) {
    const [x, y, z] = ALL_LANTERNS[index];
    const light = new THREE.PointLight(LANTERN_LIGHT, candela, range, 2);
    light.position.set(x, y - 0.1, z);
    scene.add(light);
  }
}

// Room: walls, joinery, window, alcove, back bar, shelves, doorway, lanterns

interface RoomHandles {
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
const DOOR_X = -9.3, DOOR_W = 2.8, DOOR_H = 6.6;

export function buildRoom(scene: THREE.Scene, kit: RestaurantKit, loadTexture: LoadTexture): RoomHandles {
  const b = new Batch(false);
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const wallH = CEILING_Y - FLOOR_Y;
  const midY = (CEILING_Y + FLOOR_Y) / 2;
  // Side walls and ceiling run from just behind the back wall to the front wall.
  const roomD = FRONT_Z - (BACK_Z - 1), roomZ = (FRONT_Z + BACK_Z - 1) / 2;
  const backBaseboardZ = BACK_Z + 0.075, backBaseboardDepth = 0.09;
  const sideBaseboardStart = backBaseboardZ + backBaseboardDepth / 2;
  // Floor, ceiling, walls
  b.add(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), K('floor'), tf(0, FLOOR_Y, 0), { uv: { scale: 4, grain: 0 }, cast: false });
  for (const [left, right] of [[-13, DOOR_X - DOOR_W / 2], [DOOR_X + DOOR_W / 2, 13]]) {
    const w = right - left, x = (left + right) / 2;
    b.add(new THREE.PlaneGeometry(w, wallH), K('plaster'), tf(x, midY, BACK_Z), { uv: { scale: 5, grain: 0 } });
    b.add(new THREE.PlaneGeometry(w, 2.5), K('boards'), tf(x, FLOOR_Y + 1.25, BACK_Z + 0.02), { uv: { scale: 2.4, grain: 1 } });
    b.add(rbox(w, 0.12, 0.12, 0.02), K('cedar'), tf(x, FLOOR_Y + 2.52, BACK_Z + 0.08), { uv: { scale: 3, grain: 0 } });
    b.add(box(w, 0.16, backBaseboardDepth), K('walnut'), tf(x, FLOOR_Y + 0.08, backBaseboardZ), { uv: { scale: 3, grain: 0 } });
  }
  b.add(new THREE.PlaneGeometry(DOOR_W, wallH - DOOR_H), K('plaster'), tf(DOOR_X, FLOOR_Y + (wallH + DOOR_H) / 2, BACK_Z), { uv: { scale: 5, grain: 0 } });
  for (const side of [-1, 1]) {
    b.add(new THREE.PlaneGeometry(roomD, wallH), K('plaster'), tf(side * 13, midY, roomZ, 0, -side * Math.PI / 2), { uv: { scale: 5, grain: 2 }, cast: false });
    b.add(new THREE.PlaneGeometry(roomD, 2.5), K('boards'), tf(side * 12.98, FLOOR_Y + 1.25, roomZ, 0, -side * Math.PI / 2), { uv: { scale: 2.4, grain: 1 }, cast: false });
    b.add(box(0.1, 0.12, roomD), K('cedar'), tf(side * 12.95, FLOOR_Y + 2.52, roomZ), { uv: { scale: 3, grain: 2 } });
    b.add(box(0.2, 0.26, roomD), K('cedar'), tf(side * 12.9, 6.15, roomZ), { uv: { scale: 3, grain: 2 } });
    b.add(box(0.11, 0.16, FRONT_Z - sideBaseboardStart), K('walnut'), tf(side * 12.93, FLOOR_Y + 0.08, (FRONT_Z + sideBaseboardStart) / 2), { uv: { scale: 3, grain: 2 } });
    // Side posts start one bay out from the back corner.
    for (const z of [-5.2, 0.2, 5.6]) b.add(rbox(0.3, wallH, 0.32, 0.03), K('cedar'), tf(side * 12.85, midY, z), { uv: { scale: 3, grain: 1 } });
    for (const z of [-9.2, -6.6, -3.8, -1.2]) shoji(b, kit, 2.45, 3.6, tf(side * 12.93, 2.4, z, 0, -side * Math.PI / 2), true);
  }
  b.add(new THREE.PlaneGeometry(26, roomD).rotateX(Math.PI / 2), K('ceiling'), tf(0, CEILING_Y, roomZ), { uv: { scale: 4, grain: 0 }, cast: false });
  for (let z = BACK_Z + 1; z < FRONT_Z - 1; z += 3.6) b.add(rbox(26, 0.36, 0.42, 0.03), K('cedar'), tf(0, CEILING_Y - 0.25, z), { uv: { scale: 3, grain: 0 } });
  for (const x of [-11, -4.75, 4.75, 11]) b.add(rbox(0.3, 0.28, roomD, 0.03), K('cedar'), tf(x, CEILING_Y - 0.4, roomZ), { uv: { scale: 3, grain: 2 } });
  for (let z = BACK_Z + 0.4; z < FRONT_Z - 0.2; z += 0.6) b.add(box(26, 0.04, 0.05), K('walnut'), tf(0, CEILING_Y - 0.03, z), { uv: { scale: 3, grain: 0 }, cast: false });
  // Back wall posts, head rail (nageshi) with wedged joints, and kumiko transoms (ranma)
  for (const x of BACK_POSTS) b.add(rbox(0.32, wallH, 0.28, 0.03), K('cedar'), tf(x, midY, BACK_Z + 0.14), { uv: { scale: 3, grain: 1 } });
  b.add(rbox(26, 0.26, 0.24, 0.02), K('cedar'), tf(0, 6.15, BACK_Z + 0.2), { uv: { scale: 3, grain: 0 } });
  for (const x of BACK_POSTS) {
    b.add(rbox(0.12, 0.1, 0.08, 0.01), K('walnut'), tf(x, 6.15, BACK_Z + 0.36));
    b.add(rbox(0.36, 0.06, 0.1, 0.01), K('walnut'), tf(x, 6.33, BACK_Z + 0.3));
  }
  b.add(new THREE.PlaneGeometry(26, 1.08), K('shade'), tf(0, 6.82, BACK_Z + 0.04), { cast: false });
  for (let i = 0; i < BACK_POSTS.length - 1; i++) {
    const x0 = BACK_POSTS[i] + 0.16, x1 = BACK_POSTS[i + 1] - 0.16;
    ranma(b, kit, x0, x1, 6.28, 7.02, BACK_Z + 0.12);
  }
  buildWindow(b, kit, loadTexture);
  buildBackBar(b, kit);
  buildAlcove(b, kit, loadTexture);
  buildShelves(b, kit);
  const norenStrips = buildDoorway(scene, b, kit);
  buildScreen(b, kit);
  // No planter in the back-left corner: that part of the room sits behind the DOM wordmark and must stay light.
  for (const [x, z] of [[12.1, -10.3], [-11.6, 5.5]] as const) bamboo(b, kit, x, z);
  const beckoning = buildFrontOfHouse(scene, b, kit);
  b.flush(scene);
  return { lanterns: buildLanterns(scene, kit), norenStrips, beckoning };
}

function shoji(b: Batch, kit: RestaurantKit, w: number, h: number, m: THREE.Matrix4, sidelight = false): void {
  const at = (x: number, y: number, z = 0): THREE.Matrix4 => m.clone().multiply(tf(x, y, z));
  const rail = h * 0.31, kick = 0.54;
  const paperTop = sidelight ? rail : h / 2;
  b.add(new THREE.PlaneGeometry(w, h / 2 + paperTop), kit.mat('washi'), at(0, (paperTop - h / 2) / 2), { cast: false });
  if (sidelight) b.add(new THREE.PlaneGeometry(w, h / 2 - rail), kit.mat('windowNight'), at(0, (h / 2 + rail) / 2), { cast: false });
  const wood = kit.mat('hinoki'), trim = kit.mat('walnut');
  for (const x of [-w / 2, w / 2]) b.add(box(0.07, h, 0.07), wood, at(x, 0, 0.023), { uv: { scale: 2.5, grain: 1 } });
  for (const y of [-h / 2, h / 2]) b.add(box(w + 0.07, 0.075, 0.08), wood, at(0, y, 0.025), { uv: { scale: 2.5, grain: 0 } });
  for (let i = 1; i < 4; i++) b.add(box(0.026, h - kick, 0.03), wood, at((i / 4 - 0.5) * w, kick / 2, 0.02), { uv: { scale: 2.5, grain: 1 } });
  for (let j = 1; j < 7; j++) {
    const y = -h / 2 + kick + j * (h - kick) / 7;
    b.add(box(w - 0.058, 0.028, 0.032), wood, at(0, y, 0.025), { uv: { scale: 2.5, grain: 0 } });
  }
  if (sidelight) b.add(box(w - 0.058, 0.055, 0.042), wood, at(0, rail, 0.03), { uv: { scale: 2.5, grain: 0 } });
  b.add(box(w - 0.075, kick - 0.05, 0.032), kit.mat('boards'), at(0, -h / 2 + kick / 2 + 0.014, 0.024), { uv: { scale: 2.2, grain: 1 } });
  b.add(box(w - 0.065, 0.055, 0.054), wood, at(0, -h / 2 + kick, 0.026), { uv: { scale: 2.5, grain: 0 } });
  b.add(rbox(0.065, 0.15, 0.028, 0.01), trim, at(w / 2 - 0.11, -h / 2 + kick + 0.1, 0.022));
}

/** Kumiko transom: square grid with asa-no-ha diagonals between two posts. */
function ranma(b: Batch, kit: RestaurantKit, x0: number, x1: number, y0: number, y1: number, z: number): void {
  const w = x1 - x0, h = y1 - y0;
  const cells = Math.max(2, Math.round(w / 0.42));
  const cw = w / cells;
  const parts: THREE.BufferGeometry[] = [box(w, 0.05, 0.06).translate(0, -h / 2, 0), box(w, 0.05, 0.06).translate(0, h / 2, 0), box(w, 0.02, 0.03).translate(0, 0, -0.005)];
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
  const merged = mergeParts(parts);
  if (merged) b.add(merged, kit.mat('walnut'), tf((x0 + x1) / 2, (y0 + y1) / 2, z), { uv: { scale: 2, grain: 0 } });
}

function loadArtwork(map: THREE.CanvasTexture, path: string, loadTexture: LoadTexture, draw: (ctx: CanvasRenderingContext2D, image: HTMLImageElement, w: number, h: number) => void): void {
  loadTexture(path, (loaded) => {
    const canvas = map.image, image = loaded.image;
    if (canvas instanceof HTMLCanvasElement && image instanceof HTMLImageElement) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        draw(ctx, image, canvas.width, canvas.height);
        map.needsUpdate = true;
      }
    }
    loaded.dispose();
  });
}

/** Reframe the pond below the sunset and grade it to cool night colours. */
function gardenAtNight(ctx: CanvasRenderingContext2D, source: HTMLImageElement, w: number, h: number): void {
  const sw = source.naturalWidth * 0.82, sh = sw * h / w;
  ctx.drawImage(source, source.naturalWidth * 0.17, source.naturalHeight * 0.183, sw, sh, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const r = pixels.data[i], g = pixels.data[i + 1], b = pixels.data[i + 2];
    const value = (r * 0.24 + g * 0.62 + b * 0.14) / 255;
    const blue = Math.max(0, (b - r + 48) / 255);
    const dark = value ** 1.24;
    pixels.data[i] = 8 + 47 * dark + r * 0.038;
    pixels.data[i + 1] = 15 + 64 * dark + g * 0.064;
    pixels.data[i + 2] = 23 + (68 + blue * 28) * dark + b * 0.038;
  }
  ctx.putImageData(pixels, 0, 0);
}

function buildWindow(b: Batch, kit: RestaurantKit, loadTexture: LoadTexture): void {
  const w = 8.6, h = 4.4, cy = 3.9;
  const map = kit.own(canvasTex(1024, 512, sideWindowDraw));
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  const view = kit.own(new THREE.MeshBasicMaterial({ map, fog: false }));
  b.add(new THREE.PlaneGeometry(w, h), view, tf(0, cy, BACK_Z + 0.025), { receive: false });
  loadArtwork(map, 'assets/textures/window-garden.jpeg', loadTexture, gardenAtNight);
  const frame = kit.mat('walnut');
  const add = (bw: number, bh: number, x: number, y: number, depth: number, z: number, grain: Axis): void => {
    b.add(box(bw, bh, depth), frame, tf(x, cy + y, BACK_Z + z), { uv: { scale: 2.4, grain } });
  };
  const lintelBottom = h / 2 - 0.025;
  add(w + 0.48, 0.2, 0, lintelBottom + 0.1, 0.24, 0.13, 0);
  for (const x of [-w / 2 - 0.09, w / 2 + 0.09]) add(0.2, h + 0.12, x, 0, 0.22, 0.13, 1);
  b.add(rbox(w + 0.62, 0.105, 0.42, 0.025), kit.mat('cedar'), tf(0, cy - h / 2 - 0.024, BACK_Z + 0.15), { uv: { scale: 2.8, grain: 0 } });
  for (let i = 1; i < 4; i++) add(0.063, h, (i / 4 - 0.5) * w, 0, 0.09, 0.086, 1);
  add(w, 0.064, 0, h / 2 - 0.74, 0.11, 0.085, 0);
  add(w, 0.046, 0, -h / 2 + 0.06, 0.075, 0.08, 0);
  for (const side of [-1, 1]) shoji(b, kit, 1.25, h - 0.05, tf(side * (w / 2 - 0.62), cy, BACK_Z + 0.2));
  const blindW = w - 2.59, blindY = h / 2 - 0.26, blindH = 0.82, blindZ = BACK_Z + 0.31;
  const blindTop = cy + blindY;
  b.add(new THREE.PlaneGeometry(blindW, blindH), kit.mat('sudare'), tf(0, blindTop - blindH / 2, blindZ));
  b.add(new THREE.CylinderGeometry(0.042, 0.042, blindW + 0.05, 12).rotateZ(Math.PI / 2), kit.mat('straw'), tf(0, blindTop - blindH, blindZ));
  b.add(rbox(blindW + 0.07, 0.072, 0.075, 0.015), frame, tf(0, blindTop, blindZ));
  const mountH = lintelBottom - blindY + 0.015;
  for (const x of [-blindW * 0.43, blindW * 0.43]) add(0.085, mountH, x, blindY + mountH / 2, 0.14, 0.26, 1);
  for (const x of [-blindW * 0.32, blindW * 0.32]) {
    b.add(new THREE.CylinderGeometry(0.009, 0.009, blindH + 0.23, 6), kit.mat('rope'), tf(x, blindTop - (blindH + 0.23) / 2, blindZ + 0.038));
    b.add(lathe([[0.01, 0], [0.027, 0.01], [0.019, 0.07], [0.008, 0.084]], 8), kit.mat('rope'), tf(x, blindTop - blindH - 0.29, blindZ + 0.038));
  }
}

/** Chef's back bar under the window: hinoki cupboards with washi doors, sake and ceramics. */
function buildBackBar(b: Batch, kit: RestaurantKit): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const z = BACK_Z + 0.42, top = 1.22;
  const toe = FLOOR_Y + 0.22, underside = top - 0.115, face = z + 0.34;
  const bodyDepth = 0.65, panelBack = z + bodyDepth / 2 - 0.005, drawerFront = face + 0.051;
  b.add(box(8.93, toe - FLOOR_Y, 0.58), K('walnut'), tf(0, (toe + FLOOR_Y) / 2, z - 0.02), { uv: { scale: 2.5, grain: 0 } });
  b.add(rbox(9.1, underside - toe, bodyDepth, 0.02), K('hinoki'), tf(0, (underside + toe) / 2, z), { uv: { scale: 2.5, grain: 1 } });
  b.add(box(9.04, 1.93, 0.026), K('walnut'), tf(0, -0.347, face - 0.008));
  const doorY = -0.347, panelW = 1.48, panelH = 1.875;
  for (let i = 0; i < 6; i++) {
    const x = (i - 2.5) * 1.5;
    const front = face + (i % 2 ? 0.028 : 0.049);
    const doorFace = front + 0.017;
    b.add(box(panelW, panelH, doorFace - panelBack), K('cedar'), tf(x, doorY, (doorFace + panelBack) / 2), { uv: { scale: 2.1, grain: 1 } });
    b.add(new THREE.PlaneGeometry(1.33, 1.42), K('washi'), tf(x, doorY + 0.144, front + 0.02));
    b.add(box(1.36, 0.27, 0.018), K('boards'), tf(x, doorY - 0.72, front + 0.018), { uv: { scale: 2.4, grain: 1 } });
    for (const y of [-0.869, -0.57, 0.863]) b.add(box(1.336, 0.043, 0.027), K('hinoki'), tf(x, doorY + y, front + 0.024), { uv: { scale: 2.3, grain: 0 } });
    for (const dx of [-0.688, 0.688]) b.add(box(0.04, 1.79, 0.032), K('hinoki'), tf(x + dx, doorY, front + 0.023), { uv: { scale: 2.3, grain: 1 } });
    const pullX = x + (i % 2 ? -0.51 : 0.51);
    b.add(rbox(0.09, 0.14, 0.024, 0.011), K('lacquerBlack'), tf(pullX, doorY + 0.28, front + 0.024));
    b.add(box(0.046, 0.104, 0.013), K('brass'), tf(pullX, doorY + 0.28, front + 0.032));
    b.add(rbox(panelW - 0.02, 0.31, drawerFront - panelBack, 0.01), K('hinoki'), tf(x, 0.825, (drawerFront + panelBack) / 2), { uv: { scale: 2.4, grain: 0 } });
    b.add(rbox(0.17, 0.035, 0.035, 0.012), K('brass'), tf(x, 0.825, face + 0.056));
  }
  b.add(rbox(9.19, 0.115, 0.82, 0.026), K('hinoki'), tf(0, top - 0.0575, z + 0.035), { uv: { scale: 3, grain: 0 } });
  b.add(box(9.1, 0.026, 0.035), K('walnut'), tf(0, underside - 0.01, z + 0.419), { uv: { scale: 3, grain: 0 } });
  const bottles = [[-3.92, 0.03, 1.26], [-3.65, -0.038, 0.94], [-3.38, 0.09, 1.11], [-3.1, -0.09, 0.88], [3.08, -0.02, 0.93], [3.4, 0.05, 1.22], [3.71, 0, 1.05]];
  const bottleRadius = 0.09, bottleSides = 20;
  const isshobin = lathe([[0, 0], [0.072, 0], [0.083, 0.01], [bottleRadius, 0.029], [bottleRadius, 0.354], [0.085, 0.399], [0.068, 0.445], [0.037, 0.494], [0.026, 0.535], [0.025, 0.6], [0.031, 0.609], [0.031, 0.629], [0, 0.629]], bottleSides);
  const inner = bottleRadius - 0.001, outer = bottleRadius + 0.0015, halfBand = 0.095;
  const labelBand = lathe([[inner, -halfBand], [outer, -halfBand], [outer, halfBand], [inner, halfBand], [inner, -halfBand]], bottleSides);
  const labelUv = labelBand.getAttribute('uv'), labelPoints = labelBand.getAttribute('position');
  for (let i = 0; i < labelUv.count; i++) labelUv.setY(i, 0.5 + labelPoints.getY(i) / (2 * halfBand));
  const cork = new THREE.CylinderGeometry(0.032, 0.032, 0.026, 12);
  for (const [i, [x, dz, size]] of bottles.entries()) {
    const green = i === 0 || i === 2 || i === 5;
    const turn = i * Math.PI / 2 + 0.78;
    b.add(isshobin, K(green ? 'bottleGreen' : 'bottleAmber'), tf(x, top, z + dz, 0, turn, 0, size));
    b.add(labelBand, K('label'), tf(x, top + 0.213 * size, z + dz, 0, turn, 0, size));
    b.add(cork, K(green ? 'brass' : 'lacquerRed'), tf(x, top + 0.637 * size, z + dz, 0, 0, 0, size));
  }
  const flask = kit.tokkuri().clone();
  const sakeTop = top + 0.065;
  b.add(rbox(1.22, 0.065, 0.47, 0.022), K('lacquerBlack'), tf(0, top + 0.0325, z + 0.07));
  b.add(flask, K('figure'), tf(-0.14, sakeTop, z + 0.024, 0, 0.48, 0, 1.65));
  for (const [x, zz] of [[-2.64, 0.01], [-2.31, -0.07], [2.35, -0.02], [2.61, 0.09]]) b.add(flask, K('figure'), tf(x, top, z + zz, 0, x, 0, 1.25));
  const cup = lathe([[0, 0], [0.041, 0], [0.048, 0.012], [0.058, 0.03], [0.071, 0.077], [0.069, 0.083], [0.06, 0.082], [0.044, 0.021], [0, 0.02]], 16);
  for (const x of [0.12, 0.37]) b.add(cup, K('celadon'), tf(x, sakeTop, z + 0.12, 0, 0, 0, 1.18));
  for (const [x, zz] of [[-1.95, 0.23], [-1.77, 0.17], [1.91, 0.15], [2.09, 0.2]]) b.add(cup, K('celadon'), tf(x, top, z + zz));
  const bowl = lathe([[0, 0], [0.084, 0], [0.099, 0.01], [0.102, 0.026], [0.139, 0.047], [0.172, 0.079], [0.179, 0.104], [0.174, 0.111], [0.164, 0.109], [0.146, 0.078], [0.091, 0.032], [0, 0.029]], 20);
  for (const [x, count, scale, first, second] of [[-1.3, 4, 1.17, 'emerald', 'ivory'], [1.35, 3, 1.27, 'ivory', 'celadon']] as const) {
    for (let i = 0; i < count; i++) b.add(bowl, K(i % 2 ? second : first), tf(x, top + i * 0.037 * scale, z - 0.02, 0, i, 0, scale));
  }
  const caskSides = 24;
  const wallProfile = [[0.248, 0.095], [0.256, 0.24], [0.246, 0.38]] as const;
  const cask = lathe([[0, 0], [0.196, 0], [0.23, 0.033], ...wallProfile, [0.207, 0.424], [0, 0.424]], caskSides);
  const wrapSides = caskSides / 4;
  const wrap = new THREE.BoxGeometry(2, 2, 0.003, wrapSides, 2, 1);
  const wrapPoints = wrap.getAttribute('position');
  const [bellyRadius, bellyY] = wallProfile[1];
  for (let i = 0; i < wrapPoints.count; i++) {
    const rise = wrapPoints.getY(i), y = bellyY + rise * 0.085;
    const [endRadius, endY] = wallProfile[rise < 0 ? 0 : 2];
    const radius = THREE.MathUtils.mapLinear(y, bellyY, endY, bellyRadius, endRadius) + wrapPoints.getZ(i);
    const angle = wrapPoints.getX(i) * Math.PI / 4;
    wrapPoints.setXYZ(i, radius * Math.sin(angle), y, radius * Math.cos(angle));
  }
  wrap.computeVertexNormals();
  const braid = new THREE.TorusGeometry(0.249, 0.013, 5, 24).rotateX(Math.PI / 2);
  for (const x of [-4.3, 4.3]) {
    const turn = x > 0 ? -0.19 : 0.19;
    b.add(cask, K('straw'), tf(x, top, z - 0.02, 0, turn));
    b.add(wrap, K('label'), tf(x, top, z - 0.02, 0, turn));
    for (const y of [0.087, 0.105, 0.353, 0.37]) b.add(braid, K('rope'), tf(x, top + y, z - 0.02, 0, turn));
  }
}

/** Tokonoma display with a mounted scroll, ikebana, and a celadon incense burner. */
function buildAlcove(b: Batch, kit: RestaurantKit, loadTexture: LoadTexture): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const cx = -6.175, w = 2.52, z = BACK_Z + 0.36;
  const board = FLOOR_Y + 2.68, lintel = 5.55;
  b.add(rbox(w, 0.14, 0.76, 0.025), K('walnut'), tf(cx, board - 0.07, z), { uv: { scale: 2, grain: 0 } });
  b.add(box(w - 0.045, 0.063, 0.065), K('lacquerBlack'), tf(cx, board - 0.105, z + 0.37));
  b.add(rbox(w, 0.19, 0.3, 0.02), K('cedar'), tf(cx, lintel, z), { uv: { scale: 2, grain: 0 } });
  b.add(new THREE.PlaneGeometry(w, lintel - board), K('plaster'), tf(cx, (lintel + board) / 2, BACK_Z + 0.041), { uv: { scale: 3, grain: 0 } });
  for (const side of [-1, 1]) b.add(box(0.055, lintel - board, 0.36), K('cedar'), tf(cx + side * (w / 2 - 0.025), (lintel + board) / 2, BACK_Z + 0.22), { uv: { scale: 2.8, grain: 1 } });

  const scrollY = 3.44, scrollZ = BACK_Z + 0.088;
  const map = kit.own(canvasTex(256, 512, washiDraw));
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  const art = kit.own(new THREE.MeshStandardMaterial({ map, color: '#f4ede0', roughness: 0.95 }));
  loadArtwork(map, 'assets/textures/scroll-wave.jpeg', loadTexture, (ctx, image, width, height) => {
    ctx.drawImage(image, 0, 0, width, height);
  });
  b.add(new THREE.PlaneGeometry(1.45, 3.05), K('cushion'), tf(cx, scrollY, scrollZ), { uv: { scale: 0.75, grain: 0 } });
  b.add(new THREE.PlaneGeometry(1.18, 2.42), art, tf(cx, scrollY + 0.025, scrollZ + 0.012));
  const scrollRod = new THREE.CylinderGeometry(0.036, 0.036, 1.61, 12).rotateZ(Math.PI / 2);
  for (const dy of [-1.52, 1.52]) {
    b.add(scrollRod, K('lacquerBlack'), tf(cx, scrollY + dy, scrollZ + 0.006));
    for (const dx of [-0.815, 0.815]) b.add(new THREE.CylinderGeometry(0.042, 0.042, 0.03, 10).rotateZ(Math.PI / 2), K('brass'), tf(cx + dx, scrollY + dy, scrollZ + 0.006));
  }
  const hanging = new THREE.CatmullRomCurve3([
    new THREE.Vector3(cx - 0.61, scrollY + 1.53, scrollZ),
    new THREE.Vector3(cx, scrollY + 1.86, scrollZ - 0.024),
    new THREE.Vector3(cx + 0.61, scrollY + 1.53, scrollZ),
  ]);
  b.add(new THREE.TubeGeometry(hanging, 10, 0.012, 5), K('rope'));
  b.add(new THREE.CylinderGeometry(0.033, 0.033, 0.07, 10).rotateX(Math.PI / 2), K('brass'), tf(cx, scrollY + 1.85, scrollZ - 0.047));

  b.add(kit.torsoVase().clone(), K('figure'), tf(cx - 0.64, board, z + 0.085, 0, 0.5, 0, 0.74));
  ikebana(b, kit, cx - 0.64, board + 0.658, z + 0.085, 1.07, 7);
  b.add(rbox(0.46, 0.04, 0.33, 0.012), K('lacquerBlack'), tf(cx + 0.72, board + 0.02, z + 0.08));
  const koro = lathe([[0, 0], [0.091, 0], [0.112, 0.014], [0.117, 0.027], [0.152, 0.056], [0.174, 0.1], [0.16, 0.141], [0.134, 0.15]], 24);
  const lid = lathe([[0.134, 0], [0.145, 0.006], [0.139, 0.018], [0.111, 0.03], [0.062, 0.038], [0.027, 0.052], [0.033, 0.065], [0, 0.074]], 24);
  b.add(koro, K('celadon'), tf(cx + 0.72, board + 0.04, z + 0.08));
  b.add(lid, K('celadon'), tf(cx + 0.72, board + 0.19, z + 0.08));
  b.add(new THREE.TorusGeometry(0.136, 0.005, 4, 24).rotateX(Math.PI / 2), K('brass'), tf(cx + 0.72, board + 0.191, z + 0.08));
}

/** Chigaidana display shelves with fitted trays, utensils and stacked ware. */
function buildShelves(b: Batch, kit: RestaurantKit): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const cx = 6.175, z = BACK_Z + 0.28;
  const tall = 5.26, low = 1.27;
  const wood = { uv: { scale: 2.2, grain: 0 } } satisfies BatchOptions;
  const upright = { uv: { scale: 2.2, grain: 1 } } satisfies BatchOptions;
  const cabinetDepth = 0.63, cabinetHeight = 0.76, doorBack = z + cabinetDepth / 2 - 0.004;
  b.add(rbox(2.5, cabinetHeight, cabinetDepth, 0.024), K('walnut'), tf(cx, tall, z), wood);
  for (const x of [-0.593, 0.593]) {
    const front = z + 0.333 + (x > 0 ? 0.009 : 0);
    const doorFace = front + 0.0235;
    b.add(box(1.157, 0.604, doorFace - doorBack), K('hinoki'), tf(cx + x, tall, (doorFace + doorBack) / 2), upright);
    b.add(new THREE.PlaneGeometry(1.047, 0.49), K('washi'), tf(cx + x, tall, front + 0.026));
    b.add(box(1.045, 0.035, 0.015), K('hinoki'), tf(cx + x, tall - 0.13, front + 0.03), wood);
    b.add(rbox(0.05, 0.13, 0.018, 0.008), K('brass'), tf(cx + x * 0.24, tall + 0.032, front + 0.029));
  }
  b.add(rbox(2.5, 0.54, 0.63, 0.02), K('walnut'), tf(cx, low, z), wood);
  for (const x of [-0.59, 0.59]) {
    b.add(box(1.15, 0.34, 0.021), K('cedar'), tf(cx + x, low + 0.022, z + 0.32), wood);
    b.add(rbox(0.13, 0.027, 0.023, 0.006), K('brass'), tf(cx + x, low + 0.035, z + 0.341));
  }
  const ledgeY = low + 0.255, ledgeThickness = 0.084;
  b.add(rbox(2.52, ledgeThickness, 0.665, 0.018), K('hinoki'), tf(cx, ledgeY, z + 0.015), wood);
  const shelfY = [2.26, 2.67, 3.77];
  const shelves = [[-0.76, 1.2], [0.43, 1.68], [0, 2.5]];
  const shelfThickness = 0.082;
  for (const [i, [x, width]] of shelves.entries()) {
    b.add(rbox(width, shelfThickness, 0.56, 0.017), K('hinoki'), tf(cx + x, shelfY[i] - shelfThickness / 2, z), wood);
    b.add(box(width - 0.09, 0.033, 0.07), K('walnut'), tf(cx + x, shelfY[i] - 0.091, z + 0.18), wood);
  }
  const postBottom = ledgeY + ledgeThickness / 2 - 0.007, postTop = tall - cabinetHeight / 2 + 0.02;
  for (const x of [-1.145, 1.145]) b.add(box(0.067, postTop - postBottom, 0.12), K('walnut'), tf(cx + x, (postBottom + postTop) / 2, z - 0.18), upright);
  const dividerBottom = shelfY[0] - 0.004, dividerTop = shelfY[1] - shelfThickness + 0.004;
  b.add(rbox(0.075, dividerTop - dividerBottom, 0.08, 0.012), K('walnut'), tf(cx - 0.275, (dividerTop + dividerBottom) / 2, z + 0.083), upright);

  const flask = kit.tokkuri().clone();
  const crock = lathe([[0, 0], [0.115, 0], [0.13, 0.015], [0.166, 0.066], [0.181, 0.14], [0.173, 0.23], [0.138, 0.27], [0.106, 0.285], [0.104, 0.312], [0.089, 0.318], [0.072, 0.273], [0, 0.26]], 20);
  const localCrock = crock.clone();
  paintGeometry(localCrock, (x, y, z, out) => {
    dripGlaze(x, y, z, 0.108, out.copy(GLAZE.celadon));
    out.lerp(GLAZE.ochre, 1 - smoothstep(0.012, 0.03, y));
  });
  const plate = lathe([[0, 0.006], [0.12, 0.006], [0.133, 0], [0.141, 0.016], [0.2, 0.024], [0.239, 0.06], [0.237, 0.069], [0.219, 0.065], [0.16, 0.039], [0, 0.032]], 28);
  paintGeometry(plate, (x, _y, z, out) => {
    const r = Math.hypot(x, z), t = Math.atan2(z, x);
    out.copy(GLAZE.ivory).lerp(GLAZE.celadon, smoothstep(0.15, 0.223, r + 0.016 * Math.sin(t * 5)));
    out.lerp(GLAZE.emerald, smoothstep(0.226, 0.24, r) * 0.68);
  });
  const standHeight = 0.076;
  const plateStand = rbox(0.23, standHeight, 0.3, 0.017);
  for (const [idx, x] of [[0, -0.94], [2, 0.85]]) {
    const y = shelfY[idx];
    const tilt = Math.PI / 2 - 0.19, scale = idx === 0 ? 0.92 : 1.08;
    const lift = (0.239 * Math.sin(tilt) - 0.06 * Math.cos(tilt)) * scale;
    b.add(plateStand, K('walnut'), tf(cx + x, y + standHeight / 2 - 0.001, z + 0.047));
    b.add(plate, K('figure'), tf(cx + x, y + standHeight - 0.003 + lift, z + 0.056, tilt, 0, 0, scale));
  }
  b.add(flask, K('figure'), tf(cx - 0.51, shelfY[0], z + 0.01, 0, -0.7, 0, 1.21));
  b.add(crock, K('ochre'), tf(cx + 0.05, shelfY[1], z + 0.04));
  b.add(localCrock, K('figure'), tf(cx + 0.69, shelfY[1], z - 0.011, 0, 0.67, 0, 1.18));
  b.add(flask, K('figure'), tf(cx + 0.985, shelfY[1], z + 0.099, 0, 0.7, 0, 0.92));
  b.add(kit.torsoVase().clone(), K('figure'), tf(cx - 0.92, shelfY[2], z, 0, -0.4, 0, 0.68));
  b.add(crock, K('inkGlaze'), tf(cx + 0.24, shelfY[2], z - 0.02, 0, 0, 0, 1.05));
  for (let i = 0; i < 3; i++) b.add(plate, K('figure'), tf(cx - 0.36, shelfY[2] + i * 0.027, z + 0.085, 0, i, 0, 0.73));
  b.add(localCrock, K('figure'), tf(cx - 0.7, low + 0.297, z + 0.019, 0, 0, 0, 1.45));
  for (const x of [0.55, 0.89]) b.add(flask, K('figure'), tf(cx + x, low + 0.297, z + 0.06, 0, x, 0, 1.37));
}

/** Recessed kitchen threshold with a split, indigo-green noren. */
function buildDoorway(scene: THREE.Scene, b: Batch, kit: RestaurantKit): THREE.Object3D[] {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const cx = DOOR_X, z = BACK_Z, mid = FLOOR_Y + DOOR_H / 2;
  const recess = 1.18;
  b.add(box(DOOR_W, DOOR_H, 0.1), K('kitchen'), tf(cx, mid, z - recess));
  b.add(box(DOOR_W, 0.048, recess + 0.23), K('stone'), tf(cx, FLOOR_Y - 0.005, z - recess / 2));
  b.add(box(DOOR_W, 0.09, recess + 0.06), K('walnut'), tf(cx, FLOOR_Y + DOOR_H - 0.015, z - recess / 2), { uv: { scale: 2, grain: 0 } });
  for (const s of [-1, 1]) {
    b.add(rbox(0.22, DOOR_H + 0.06, 0.34, 0.02), K('cedar'), tf(cx + s * (DOOR_W / 2 + 0.035), mid, z + 0.094), { uv: { scale: 3, grain: 1 } });
    b.add(box(0.11, DOOR_H, recess), K('walnut'), tf(cx + s * (DOOR_W / 2 + 0.032), mid, z - recess / 2), { uv: { scale: 2.4, grain: 1 } });
    b.add(box(0.076, DOOR_H - 0.22, 0.11), K('hinoki'), tf(cx + s * (DOOR_W / 2 - 0.05), mid + 0.065, z + 0.07), { uv: { scale: 2.4, grain: 1 } });
  }
  b.add(rbox(DOOR_W + 0.5, 0.27, 0.34, 0.02), K('cedar'), tf(cx, FLOOR_Y + DOOR_H + 0.08, z + 0.12), { uv: { scale: 3, grain: 0 } });
  b.add(rbox(DOOR_W + 0.04, 0.09, 0.43, 0.016), K('stone'), tf(cx, FLOOR_Y + 0.045, z + 0.095));
  b.add(rbox(2.14, 0.1, 0.48, 0.016), K('walnut'), tf(cx - 0.12, FLOOR_Y + 2.26, z - 0.83), { uv: { scale: 2, grain: 0 } });
  b.add(box(2.04, 2.23, 0.39), K('cedar'), tf(cx - 0.12, FLOOR_Y + 1.115, z - 0.87), { uv: { scale: 2, grain: 1 } });
  const crock = lathe([[0, 0], [0.1, 0], [0.145, 0.035], [0.16, 0.2], [0.14, 0.25], [0.09, 0.28], [0.09, 0.3], [0.065, 0.3], [0, 0.24]], 16);
  for (const [x, size] of [[-0.8, 1.13], [-0.43, 0.88], [0.55, 0.94]]) {
    b.add(crock, K(x < 0 ? 'inkGlaze' : 'celadon'), tf(cx + x, FLOOR_Y + 2.31, z - 0.83, 0, 0, 0, size));
  }

  const tex = canvasTex(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#29594d';
    ctx.fillRect(0, 0, w, h);
    seigaiha(ctx, 0, h * 0.64, w, h * 0.36, 16, '#396c59', '#29594d');
    const crestY = h * 0.46;
    ctx.strokeStyle = '#e7dcc4';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(w / 2, crestY, 44, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#eadcc2';
    for (const [dx, dy] of [[0, -16], [-15, 6], [15, 6]]) {
      ctx.beginPath();
      ctx.ellipse(w / 2 + dx, crestY + dy, 10, 14, dx * -0.067, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#c97558';
    ctx.beginPath();
    ctx.arc(w / 2, crestY + 19, 4, 0, Math.PI * 2);
    ctx.fill();
    clothWeave(ctx, w, h);
    ctx.fillStyle = 'rgba(16,46,37,0.45)';
    ctx.fillRect(0, h - 9, w, 9);
    for (let i = 0; i < 4; i++) ctx.fillRect(i * w / 4 + 3, 0, 5, h);
    ctx.strokeStyle = 'rgba(228,218,184,0.22)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([3, 2.5]);
    ctx.beginPath();
    ctx.moveTo(0, h - 6);
    ctx.lineTo(w, h - 6);
    ctx.stroke();
    ctx.setLineDash([]);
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
  for (const x of [-1.42, 1.42]) b.add(rbox(0.09, 0.11, 0.18, 0.015), K('walnut'), tf(cx + x, 4.905, z + 0.29));
  const out: THREE.Object3D[] = [];
  for (let i = 0; i < strips; i++) {
    const geo = new THREE.PlaneGeometry(width / strips - 0.028, 1.9, 8, 12).translate(0, -0.95, 0);
    const uv = geo.getAttribute('uv');
    const p = geo.getAttribute('position');
    for (let k = 0; k < uv.count; k++) {
      const u = uv.getX(k), drop = 1 - uv.getY(k);
      const fold = Math.sin(u * Math.PI * 3 + i * 0.8 + drop * 1.1);
      p.setXYZ(k, p.getX(k) * (1 - drop * 0.015), p.getY(k) + 0.016 * drop ** 3 * fold, fold * (0.018 + drop * 0.023));
      uv.setX(k, (i + 0.018 + u * 0.964) / strips);
    }
    geo.computeVertexNormals();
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
  const tex = kit.own(canvasTex(512, 512, screenDraw));
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  const paint = kit.own(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.56, metalness: 0.23 }));
  const panels = 6, pw = 0.56, ph = 3.1, cx = 9.3, z = BACK_Z + 0.7, y0 = FLOOR_Y;
  const spacing = pw * Math.cos(0.32);
  const lacquer = kit.mat('lacquerBlack');
  const hinge = new THREE.CylinderGeometry(0.018, 0.018, 0.15, 8);
  for (let i = 0; i < panels; i++) {
    const ang = i % 2 ? -0.32 : 0.32;
    const x = cx + (i + 0.5 - panels / 2) * spacing;
    const m = tf(x, y0 + ph / 2 + 0.042, z, 0, ang);
    const panel = new THREE.PlaneGeometry(pw - 0.038, ph);
    const uv = panel.getAttribute('uv');
    for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / panels);
    b.add(panel, paint, m, { cast: false });
    b.add(box(pw - 0.006, ph + 0.084, 0.039), lacquer, m.clone().multiply(tf(0, 0, -0.024)));
    for (const s of [-1, 1]) {
      b.add(box(0.02, ph, 0.031), lacquer, m.clone().multiply(tf(s * (pw / 2 - 0.012), 0, 0.004)));
      b.add(box(pw - 0.006, 0.044, 0.034), lacquer, m.clone().multiply(tf(0, s * (ph / 2 + 0.018), 0.004)));
    }
    if (i < panels - 1) {
      const jointZ = z - Math.sin(ang) * pw / 2;
      for (const y of [0.51, 2.67]) b.add(hinge, kit.mat('brass'), tf(x + spacing / 2, y0 + y, jointZ + 0.011));
    }
  }
}

function screenDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = rng(141);
  const tile = 64;
  for (let y = 0; y < h; y += tile) {
    for (let x = 0; x < w; x += tile) {
      const tone = 0.94 + r() * 0.12;
      const gilding = ctx.createLinearGradient(x, y, x + tile, y + tile);
      gilding.addColorStop(0, `rgb(${Math.round(201 * tone)},${Math.round(165 * tone)},${Math.round(100 * tone)})`);
      gilding.addColorStop(1, `rgb(${Math.round(230 * tone)},${Math.round(194 * tone)},${Math.round(129 * tone)})`);
      ctx.fillStyle = gilding;
      ctx.fillRect(x, y, tile, tile);
      ctx.strokeStyle = 'rgba(136,99,55,0.22)';
      ctx.strokeRect(x, y, tile, tile);
    }
  }
  paperFibres(ctx, w, h, 1100, 59);
  ctx.fillStyle = 'rgba(250,224,172,0.53)';
  for (const [y, x0, x1] of [[0.22, 0.04, 0.54], [0.36, 0.48, 1], [0.54, 0, 0.46], [0.62, 0.13, 0.7]]) {
    ctx.beginPath();
    ctx.roundRect(x0 * w, y * h, (x1 - x0) * w, h * 0.035, h * 0.018);
    ctx.fill();
  }
  seigaiha(ctx, 0, h * 0.81, w, h * 0.19, 19, '#6c8872', '#396451');
  ctx.fillStyle = '#aa5840';
  ctx.beginPath();
  ctx.arc(w * 0.25, h * 0.35, h * 0.079, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineCap = 'round';
  for (const [x0, y0, cx, cy, x1, y1, width] of [
    [0.82, 0.83, 0.59, 0.65, 0.74, 0.53, 16], [0.74, 0.54, 0.83, 0.39, 0.61, 0.21, 9],
    [0.71, 0.59, 0.56, 0.52, 0.39, 0.5, 7], [0.71, 0.41, 0.84, 0.27, 0.95, 0.28, 6],
    [0.66, 0.30, 0.57, 0.25, 0.46, 0.21, 4], [0.76, 0.52, 0.85, 0.44, 0.95, 0.46, 4],
  ]) {
    ctx.beginPath();
    ctx.moveTo(x0 * w, y0 * h);
    ctx.quadraticCurveTo(cx * w, cy * h, x1 * w, y1 * h);
    ctx.lineWidth = width;
    ctx.strokeStyle = '#4c3d2b';
    ctx.stroke();
    ctx.lineWidth = width * 0.28;
    ctx.strokeStyle = '#725840';
    ctx.stroke();
  }
  for (const [x, y, scale] of [[0.42, 0.48, 1.25], [0.53, 0.48, 0.79], [0.86, 0.43, 1.12], [0.91, 0.25, 1], [0.8, 0.278, 0.86], [0.47, 0.202, 0.93], [0.61, 0.192, 1.17]]) {
    for (let i = 0; i < 26; i++) {
      const dx = (r() - 0.5) * 99 * scale;
      const py = y * h - Math.cos(dx / (35 * scale)) * (4 + r() * 11) * scale;
      const px = x * w + dx;
      ctx.fillStyle = ['#385746', '#466b53', '#5c7f5d'][i % 3];
      ctx.beginPath();
      ctx.ellipse(px, py, (4 + r() * 9) * scale, (2.5 + r() * 3.4) * scale, -0.12 + r() * 0.23, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(214,207,143,0.47)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      for (let j = 0; j < 3; j++) {
        ctx.moveTo(px, py + 1.2);
        ctx.lineTo(px + (j - 1) * 4.5 * scale, py - 3.8 * scale);
      }
      ctx.stroke();
    }
  }
}

const PLANT_UP = new THREE.Vector3(0, 1, 0);

/** Tapered stem measured from the point where it branches. */
function stem(b: Batch, mat: THREE.Material, a: THREE.Vector3, tip: THREE.Vector3, baseR: number, tipR: number): void {
  const delta = tip.clone().sub(a);
  const length = delta.length();
  const turn = new THREE.Quaternion().setFromUnitVectors(PLANT_UP, delta.clone().divideScalar(length));
  const m = new THREE.Matrix4().makeRotationFromQuaternion(turn).setPosition(a.clone().addScaledVector(delta, 0.5));
  b.add(new THREE.CylinderGeometry(tipR, baseR, length, 6, 1, true), mat, m);
}

function taperedTube(curve: THREE.Curve<THREE.Vector3>, segments: number, radialSegments: number, baseRadius: number, tipRadius: number): THREE.BufferGeometry {
  const geometry = new THREE.TubeGeometry(curve, segments, baseRadius, radialSegments, false);
  const positions = geometry.getAttribute('position');
  const stride = radialSegments + 1;
  const center = new THREE.Vector3(), vertex = new THREE.Vector3();
  for (let row = 0; row <= segments; row++) {
    const fraction = row / segments;
    curve.getPointAt(fraction, center);
    const taper = THREE.MathUtils.lerp(1, tipRadius / baseRadius, fraction);
    for (let col = 0; col <= radialSegments; col++) {
      const index = row * stride + col;
      vertex.fromBufferAttribute(positions, index).lerp(center, 1 - taper);
      positions.setXYZ(index, vertex.x, vertex.y, vertex.z);
    }
  }
  const normals = geometry.getAttribute('normal');
  const along = new THREE.Vector3(), around = new THREE.Vector3();
  for (let row = 0; row <= segments; row++) {
    const before = Math.max(0, row - 1) * stride, after = Math.min(segments, row + 1) * stride;
    for (let col = 0; col < stride; col++) {
      const index = row * stride + col;
      along.fromBufferAttribute(positions, after + col).sub(vertex.fromBufferAttribute(positions, before + col));
      around.fromBufferAttribute(normals, index).crossVectors(geometry.tangents[row], around).cross(along).normalize();
      normals.setXYZ(index, around.x, around.y, around.z);
    }
  }
  return geometry;
}

/** Thin folded blade with a raised midrib; shared by the bamboo fans and the kitchen's haran leaves. */
function blade(width: number, length: number, bend: number, colors: [string, string, string]): THREE.BufferGeometry {
  const positions = [0, 0, 0];
  const index: number[] = [0, 2, 1, 0, 3, 2];
  for (const [i, t] of [0.19, 0.43, 0.68, 0.88].entries()) {
    const r = Math.sin(Math.PI * t) ** 0.76 * width * (0.65 - 0.21 * t);
    const y = t * length, z = bend * t * t;
    positions.push(-r, y, z, 0, y + 0.006 * length, z + r * 0.25, r, y, z - r * 0.12);
    if (i === 0) continue;
    const a = 1 + (i - 1) * 3;
    for (let j = 0; j < 2; j++) index.push(a + j, a + j + 1, a + j + 3, a + j + 1, a + j + 4, a + j + 3);
  }
  const tip = positions.length / 3;
  positions.push(0, length, bend);
  index.push(tip - 3, tip - 2, tip, tip - 2, tip - 1, tip);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const [base, edge, vein] = colors.map((color) => new THREE.Color(color));
  paintGeometry(g, (x, y, _z, out) => {
    out.copy(base).lerp(edge, Math.min(1, y / length));
    if (x === 0) out.lerp(vein, Math.sin(Math.PI * y / length) * 0.28);
    if (x < 0) out.multiplyScalar(0.9);
  });
  return g;
}

// Front of house: the wall behind the guests, entrance, windows and waiting area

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
    for (const dz of [10, 7.4, 4.6, 2]) shoji(b, kit, 2.45, 3.6, tf(s * 12.93, 2.4, FRONT_Z - dz, 0, -s * Math.PI / 2), true);
    frontWindow(b, kit, s * 4.83);
  }
  b.add(new THREE.PlaneGeometry(jambX * 2, CEILING_Y - lintelTop), K('plaster'), facing(0, (CEILING_Y + lintelTop) / 2, FRONT_Z), { uv: { scale: 5, grain: 0 } });
  // Posts, head rail with wedged joints and kumiko transoms, as on the back wall.
  for (const x of FRONT_POSTS) b.add(rbox(0.32, wallH, 0.28, 0.03), K('cedar'), tf(x, midY, FRONT_Z - 0.14), { uv: { scale: 3, grain: 1 } });
  // The rail stops at the corner posts' inner faces: running into them would put its front face in their front plane.
  b.add(rbox(25.4, 0.26, 0.24, 0.02), K('cedar'), tf(0, 6.15, FRONT_Z - 0.2), { uv: { scale: 3, grain: 0 } });
  for (const x of FRONT_POSTS) {
    b.add(rbox(0.12, 0.1, 0.08, 0.01), K('walnut'), tf(x, 6.15, FRONT_Z - 0.36));
    b.add(rbox(0.36, 0.06, 0.1, 0.01), K('walnut'), tf(x, 6.33, FRONT_Z - 0.3));
  }
  b.add(new THREE.PlaneGeometry(26, 1.08), K('shade'), facing(0, 6.82, FRONT_Z - 0.04));
  for (let i = 0; i < FRONT_POSTS.length - 1; i++) ranma(b, kit, FRONT_POSTS[i] + 0.16, FRONT_POSTS[i + 1] - 0.16, 6.28, 7.02, FRONT_Z - 0.12);
  buildEntrance(b, kit);
  const paw = buildRegister(scene, b, kit, 3.7, FRONT_Z - 0.65);
  niwaki(b, kit, 6.65, FRONT_Z - 0.75, 13);
  umbrellaStand(b, kit, -2.95, FRONT_Z - 0.6);
  bench(b, kit, -5.1, FRONT_Z - 0.62);
  buildZashiki(b, kit);
  const dining = diningFurniture();
  diningTable(b, kit, dining, -9.4, FRONT_Z - 3.6, 2);
  for (const x of [-4.9, 4.9]) diningTable(b, kit, dining, x, FRONT_Z - 4.5, 1);
  bamboo(b, kit, -11.9, FRONT_Z - 1.6);
  menuTags(b, kit, -10.75, -7.85, 2.45, 3);
  menuTags(b, kit, 7.85, 10.75, 2.45, 0);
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
  b.add(rbox(2.0, 0.026, 5.2, 0.012), K('runner'), tf(0, FLOOR_Y + 0.012, FRONT_Z - 4.4));
  // Noren on a lacquered rod just inside the lintel, its ends set into the door posts (front faces at FRONT_Z - 0.28).
  const strips = 3, nw = (DOOR_HALF * 2 + 0.2) / strips, len = 1.0;
  b.add(new THREE.CylinderGeometry(0.035, 0.035, DOOR_HALF * 2 + 0.5, 10).rotateZ(Math.PI / 2), K('lacquerBlack'), tf(0, DOOR_TOP - 0.06, FRONT_Z - 0.27));
  for (let i = 0; i < strips; i++) {
    const g = new THREE.PlaneGeometry(nw - 0.05, len, 8, 4).translate(0, -len / 2, 0);
    const uv = g.getAttribute('uv'), p = g.getAttribute('position');
    for (let k = 0; k < uv.count; k++) {
      const u = uv.getX(k), drop = 1 - uv.getY(k);
      const fold = Math.sin(u * Math.PI * 3 + i * 0.8 + drop);
      p.setZ(k, smoothstep(0, 0.25, drop) * (0.013 + drop * 0.021) * fold);
      uv.setX(k, (i + u) / strips);
    }
    g.computeVertexNormals();
    b.add(g, K('norenFront'), facing((nw * strips) / 2 - (i + 0.5) * nw, DOOR_TOP - 0.08, FRONT_Z - 0.288));
  }
  const ky = DOOR_TOP + 1.25;
  b.add(rbox(3.3, 0.95, 0.12, 0.02), K('walnut'), tf(0, ky, FRONT_Z - 0.05));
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
  const merged = mergeParts(bars);
  if (merged) b.add(merged, kit.mat('cedar'), facing(x, y, z), { uv: { scale: 2, grain: 1 } });
}

/** Front window onto the night lane: walnut frame and koshi lattice over the street picture. */
function frontWindow(b: Batch, kit: RestaurantKit, cx: number): void {
  const w = 4.4, y0 = FLOOR_Y + 2.62, y1 = FLOOR_Y + 6.4, h = y1 - y0, cy = (y0 + y1) / 2;
  b.add(streetPane(w, h, cx, cy), kit.mat('street'), facing(cx, cy, FRONT_Z - 0.02));
  const wood = kit.mat('walnut');
  const at = (x: number, y: number, depth: number): THREE.Matrix4 => tf(cx + x, cy + y, FRONT_Z - depth);
  const stile = rbox(0.26, h + 0.29, 0.22, 0.018);
  b.add(rbox(w - 0.02, 0.24, 0.22, 0.016), wood, at(0, h / 2 + 0.1, 0.07), { uv: { scale: 2.5, grain: 0 } });
  b.add(rbox(w + 0.67, 0.14, 0.32, 0.024), kit.mat('cedar'), at(0, -h / 2 - 0.06, 0.145), { uv: { scale: 2.5, grain: 0 } });
  for (const s of [-1, 1]) b.add(stile, wood, at(s * (w / 2 + 0.12), 0.074, 0.07), { uv: { scale: 2.5, grain: 1 } });
  const bars = box(0.035, h, 0.05), rail = box(w - 0.02, 0.04, 0.04);
  for (let i = 1; i < 28; i++) b.add(bars, wood, at(-w / 2 + (i * w) / 28, 0, 0.1), { uv: { scale: 2.5, grain: 1 } });
  for (const y of [-h / 6, h / 3]) b.add(rail, wood, at(0, y, 0.12), { uv: { scale: 2.5, grain: 0 } });
}

/** Register counter (choba) by the door: walnut with emerald glazed panels, a beckoning cat, a bowl of candies and a desk bell. */
function buildRegister(scene: THREE.Scene, b: Batch, kit: RestaurantKit, x: number, z: number): THREE.Object3D {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const top = FLOOR_Y + 2;
  b.add(box(2.26, 0.164, 0.82), K('lacquerBlack'), tf(x, FLOOR_Y + 0.082, z + 0.014));
  b.add(rbox(2.4, 1.756, 0.9, 0.029), K('walnut'), tf(x, FLOOR_Y + 1.042, z), { uv: { scale: 2, grain: 1 } });
  for (const dx of [-0.58, 0.58]) {
    b.add(new THREE.PlaneGeometry(1.0, 1.3), K('emerald'), facing(x + dx, FLOOR_Y + 1.05, z - 0.455));
    for (const fx of [-0.52, 0.52]) b.add(box(0.05, 1.4, 0.03), K('hinoki'), tf(x + dx + fx, FLOOR_Y + 1.05, z - 0.465), { uv: { scale: 1.5, grain: 1 } });
    // Rails fit between the stiles: overlapping them would leave coplanar faces with crossing grain.
    for (const fy of [-0.67, 0.67]) b.add(box(0.99, 0.05, 0.03), K('hinoki'), tf(x + dx, FLOOR_Y + 1.05 + fy, z - 0.465), { uv: { scale: 1.5, grain: 0 } });
  }
  b.add(rbox(2.6, 0.08, 1.1, 0.025), K('hinoki'), tf(x, top - 0.04, z - 0.04), { uv: { scale: 2, grain: 0 } });
  b.add(box(2.43, 0.025, 0.98), K('walnut'), tf(x, top - 0.089, z - 0.027), { uv: { scale: 2, grain: 0 } });
  const paw = manekiNeko(scene, b, kit, x + 0.72, top, z - 0.05);
  const bowl = lathe([[0, 0], [0.12, 0], [0.14, 0.02], [0.27, 0.13], [0.26, 0.14], [0.12, 0.045], [0, 0.04]], 24);
  b.add(bowl, K('celadon'), tf(x - 0.6, top, z - 0.1));
  const candy = new THREE.IcosahedronGeometry(0.045, 1);
  const colours: MaterialName[] = ['coral', 'ivory', 'emerald', 'ochre'];
  const r = rng(181);
  for (let i = 0; i < 14; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.16;
    b.add(candy, K(colours[i % colours.length]), tf(x - 0.6 + Math.cos(a) * d, top + 0.08 + (0.16 - d) * 0.3 + r() * 0.03, z - 0.1 + Math.sin(a) * d));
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
  ctx.fillStyle = NEKO_SWATCH_COLOURS[0];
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
  const tail = new THREE.CatmullRomCurve3([[-0.02, 0.1, 0.19], [-0.17, 0.1, 0.16], [-0.25, 0.11, 0.05], [-0.25, 0.13, -0.05]].map(([a, bb, c]) => new THREE.Vector3(x + a, y + bb, z + c)));
  b.add(nekoSwatch(new THREE.TubeGeometry(tail, 20, 0.03, 8), 'orange'), glaze);
  const tip = tail.getPointAt(1);
  b.add(ball('black'), glaze, tf(tip.x, tip.y, tip.z, 0, 0, 0, 0.032));
  // Raised right paw (the cat's right is +x): upper arm and padded paw on a shoulder pivot, swung about x.
  const lean = 0.35;
  const upper = nekoSwatch(new THREE.CapsuleGeometry(0.05, 0.13, 4, 12), 'white').rotateZ(-lean).translate(Math.sin(lean) * 0.1, Math.cos(lean) * 0.1, -0.01);
  const paw = nekoRegion(new THREE.SphereGeometry(0.068, 20, 14), 0.5, 0, 0.25, 0.5).scale(1, 0.92, 0.8).rotateZ(-0.15).translate(Math.sin(lean) * 0.21, Math.cos(lean) * 0.21, -0.03);
  const arm = mergeParts([upper, paw]);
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
  const apron = box(2.9, 0.112, 0.07), leg = furnitureLeg(0.83, 0.12), cushion = rbox(1.02, 0.14, 0.72, 0.064);
  b.add(rbox(3.4, 0.1, 0.8, 0.035), K('hinoki'), tf(x, FLOOR_Y + 0.88, z), { uv: { scale: 2, grain: 0 } });
  for (const sz of [-1, 1]) {
    b.add(apron, K('walnut'), tf(x, FLOOR_Y + 0.773, z + sz * 0.27), { uv: { scale: 1.5, grain: 0 } });
    for (const sx of [-1, 1]) b.add(leg, K('walnut'), tf(x + sx * 1.43, FLOOR_Y + 0.415, z + sz * 0.27), { uv: { scale: 1.5, grain: 1 } });
  }
  for (const s of [-1, 1]) b.add(box(0.09, 0.08, 0.56), K('walnut'), tf(x + s * 1.43, FLOOR_Y + 0.37, z), { uv: { scale: 1.5, grain: 2 } });
  b.add(rbox(2.87, 0.075, 0.075, 0.012), K('cedar'), tf(x, FLOOR_Y + 0.37, z), { uv: { scale: 2, grain: 0 } });
  for (const dx of [-0.8, 0.8]) b.add(cushion, K('cushion'), tf(x + dx, FLOOR_Y + 0.988, z - 0.02, 0, dx * 0.04), { uv: { scale: 0.88, grain: 0 } });
}

function furnitureLeg(height: number, width: number, backSweep = 0): THREE.BufferGeometry {
  const g = rbox(width, height, width, 0.018);
  const p = g.getAttribute('position'), normals = g.getAttribute('normal');
  const normal = new THREE.Vector3();
  const taperRate = 0.31 / height, sweepRate = backSweep / height;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), t = y / height + 0.5;
    const taper = 0.69 + 0.31 * t;
    p.setXYZ(i, x * taper, y, z * taper + backSweep * t);
    // Keep the rounded normals aligned with the tapered, leaning faces.
    normal.fromBufferAttribute(normals, i);
    normal.y = normal.y * taper - normal.x * x * taperRate - normal.z * (z * taperRate + sweepRate);
    normal.normalize();
    normals.setXYZ(i, normal.x, normal.y, normal.z);
  }
  return g;
}

function diningFurniture() {
  const trayHeight = 0.035;
  return {
    chairSeat: rbox(0.81, 0.082, 0.77, 0.032),
    chairCushion: rbox(0.724, 0.1, 0.663, 0.044),
    chairFrontLeg: furnitureLeg(0.85, 0.086),
    chairBackLeg: furnitureLeg(1.7, 0.091, 0.12),
    chairBack: rbox(0.766, 0.23, 0.095, 0.032).rotateX(-0.12),
    chairBrace: rbox(0.055, 0.065, 0.65, 0.012),
    tableLeg: furnitureLeg(1.34, 0.127),
    cup: lathe([[0, 0], [0.063, 0], [0.076, 0.014], [0.078, 0.033], [0.088, 0.145], [0.085, 0.155], [0.079, 0.156], [0.07, 0.04], [0, 0.031]], 16),
    plate: lathe([[0, 0.005], [0.127, 0.005], [0.137, 0], [0.146, 0.012], [0.183, 0.021], [0.211, 0.041], [0.21, 0.048], [0.194, 0.048], [0.153, 0.025], [0, 0.023]], 20),
    chopsticks: new THREE.CylinderGeometry(0.006, 0.01, 0.31, 5).rotateZ(Math.PI / 2),
    rest: rbox(0.044, 0.023, 0.07, 0.009),
    tray: rbox(0.46, trayHeight, 0.23, 0.013), trayHeight,
    server: lathe([[0, 0], [0.061, 0], [0.068, 0.041], [0.064, 0.081], [0.044, 0.121],
      [0.036, 0.144], [0.031, 0.154], [0, 0.154]], 16),
  };
}

type DiningFurniture = ReturnType<typeof diningFurniture>;

/** Walnut dining chair facing local -z. */
function chair(b: Batch, kit: RestaurantKit, parts: DiningFurniture, x: number, z: number, yaw: number): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const base = tf(x, FLOOR_Y, z, 0, yaw);
  const at = (lx: number, ly: number, lz: number): THREE.Matrix4 => base.clone().multiply(tf(lx, ly, lz));
  const seat = 0.932;
  b.add(parts.chairSeat, K('walnut'), at(0, seat - 0.041, 0), { uv: { scale: 1.5, grain: 0 } });
  b.add(parts.chairCushion, K('cushion'), at(0, seat + 0.048, -0.029), { uv: { scale: 0.75, grain: 0 } });
  for (const sx of [-1, 1]) {
    b.add(parts.chairFrontLeg, K('walnut'), at(sx * 0.328, 0.425, -0.311), { uv: { scale: 1.5, grain: 1 } });
    b.add(parts.chairBackLeg, K('walnut'), at(sx * 0.328, 0.85, 0.305), { uv: { scale: 1.5, grain: 1 } });
    b.add(parts.chairBrace, K('cedar'), at(sx * 0.328, 0.55, 0), { uv: { scale: 1.5, grain: 2 } });
  }
  b.add(parts.chairBack, K('walnut'), at(0, 1.598, 0.387), { uv: { scale: 1.5, grain: 0 } });
}

/** Hinoki table with a place setting at each chair. */
function diningTable(b: Batch, kit: RestaurantKit, parts: DiningFurniture, x: number, z: number, cols: 1 | 2): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const top = FLOOR_Y + 1.45, w = cols === 2 ? 2.5 : 1.5, lx = w / 2 - 0.16, lz = 0.535;
  b.add(rbox(w, 0.102, 1.4, 0.04), K('hinoki'), tf(x, top - 0.051, z), { uv: { scale: 2, grain: 0 } });
  b.add(rbox(w - 0.098, 0.036, 1.3, 0.015), K('walnut'), tf(x, top - 0.117, z), { uv: { scale: 2, grain: 0 } });
  const longApron = box(2 * lx, 0.103, 0.08), shortApron = box(0.08, 0.103, 2 * lz - 0.12);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) b.add(parts.tableLeg, K('walnut'), tf(x + sx * lx, FLOOR_Y + 0.67, z + sz * lz), { uv: { scale: 1.5, grain: 1 } });
    b.add(shortApron, K('walnut'), tf(x + sx * lx, top - 0.176, z), { uv: { scale: 2, grain: 2 } });
    b.add(longApron, K('cedar'), tf(x, top - 0.176, z + sx * lz), { uv: { scale: 2, grain: 0 } });
  }
  for (const dx of cols === 2 ? [-0.59, 0.59] : [0]) {
    for (const s of [-1, 1]) {
      chair(b, kit, parts, x + dx, z + s * 1.11, s > 0 ? 0 : Math.PI);
      b.add(parts.plate, K(s > 0 ? 'ivory' : 'emerald'), tf(x + dx, top, z + s * 0.317));
      b.add(parts.cup, K('celadon'), tf(x + dx + s * 0.29, top, z + s * 0.18));
      b.add(parts.rest, K('celadon'), tf(x + dx + s * 0.084, top + 0.011, z + s * 0.586));
      for (const dz of [0.573, 0.599]) b.add(parts.chopsticks, K('walnut'), tf(x + dx, top + 0.027, z + s * dz, 0, s > 0 ? 0 : Math.PI));
    }
  }
  const trayY = top + parts.trayHeight / 2;
  b.add(parts.tray, K('lacquerBlack'), tf(x, trayY, z));
  b.add(parts.server, K('inkGlaze'), tf(x, trayY + parts.trayHeight / 2 - 0.001, z));
}

/** Raised tatami room (zashiki) in the left front corner: platform, low table, cushions, a step stone and slippers. */
function buildZashiki(b: Batch, kit: RestaurantKit): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const x0 = 7.95, x1 = 12.9, z0 = FRONT_Z - 5.6, z1 = FRONT_Z - 0.1, top = FLOOR_Y + 0.8;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  b.add(box(x1 - x0, 0.72, z1 - z0), K('cedar'), tf(cx, FLOOR_Y + 0.36, cz), { uv: { scale: 3, grain: 0 } });
  const deckW = x1 - x0 - 0.12, deckD = z1 - z0 - 0.12;
  const deckThickness = 0.076, deckTop = top - 0.004;
  b.add(box(deckW, deckThickness, deckD), K('walnut'), tf(cx + 0.06, deckTop - deckThickness / 2, cz + 0.06), { uv: { scale: 3, grain: 0 } });
  const matW = deckW / 3, matD = deckD / 2;
  const matThickness = top - deckTop + 0.002;
  const mat = box(matW - 0.007, matThickness, matD - 0.007);
  for (const c of [-1, 0, 1]) {
    for (const r of [-0.5, 0.5]) b.add(mat, K('tatami'), tf(cx + 0.06 + c * matW, top - matThickness / 2, cz + 0.06 + r * matD, 0, r > 0 ? Math.PI : 0));
  }
  b.add(rbox(x1 - x0 + 0.06, 0.16, 0.16, 0.02), K('walnut'), tf(cx - 0.03, top - 0.06, z0 + 0.05), { uv: { scale: 3, grain: 0 } });
  // The side trim butts against the front trim instead of overlapping its top face.
  const sideZ0 = z0 + 0.13;
  b.add(rbox(0.16, 0.16, z1 - sideZ0, 0.02), K('walnut'), tf(x0 + 0.05, top - 0.06, (sideZ0 + z1) / 2), { uv: { scale: 3, grain: 2 } });
  const tx = cx + 0.1, tz = cz;
  b.add(rbox(2.4, 0.09, 1.3, 0.03), K('lacquerBlack'), tf(tx, top + 0.62, tz));
  b.add(rbox(2.27, 0.105, 1.17, 0.018), K('walnut'), tf(tx, top + 0.535, tz), { uv: { scale: 2, grain: 0 } });
  const leg = furnitureLeg(0.49, 0.13), cushion = rbox(1.0, 0.16, 1.0, 0.072);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    b.add(leg, K('lacquerBlack'), tf(tx + sx * 0.95, top + 0.245, tz + sz * 0.45));
    b.add(cushion, K('cushion'), tf(tx + sx * 0.6, top + 0.078, tz + sz * 1.15, 0, sx * sz * 0.05), { uv: { scale: 0.86, grain: 0 } });
  }
  const surface = top + 0.665;
  b.add(kit.tokkuri().clone(), K('figure'), tf(tx + 0.25, surface, tz - 0.1, 0, 0.6, 0, 1.2));
  const cup = lathe([[0, 0], [0.035, 0], [0.04, 0.01], [0.055, 0.06], [0.05, 0.062], [0.035, 0.02], [0, 0.018]], 16);
  for (const [dx, dz] of [[-0.35, 0.3], [-0.2, -0.32], [0.65, 0.28]] as const) b.add(cup, K('celadon'), tf(tx + dx, surface, tz + dz));
  b.add(lathe([[0, 0], [0.2, 0], [0.24, 0.02], [0.26, 0.04], [0, 0.035]], 20), K('coral'), tf(tx - 0.55, surface, tz));
  b.add(rbox(1.3, 0.36, 0.75, 0.1), K('stone'), tf(tx, FLOOR_Y + 0.18, z0 - 0.48));
  const sole = rbox(0.19, 0.036, 0.46, 0.015), upper = rbox(0.178, 0.078, 0.235, 0.035);
  for (const s of [-1, 1]) {
    const at = tf(tx + s * 0.15, FLOOR_Y + 0.36, z0 - 0.5, 0, s * 0.1);
    b.add(sole, K('straw'), at.clone().multiply(tf(0, 0.018, 0)));
    b.add(upper, K('lacquerRed'), at.multiply(tf(0, 0.068, 0.07)));
  }
}

function pineShoot(r: () => number): THREE.BufferGeometry {
  const positions: number[] = [], indices: number[] = [];
  for (let i = 0; i < 32; i++) {
    const a = i * Math.PI * 2 / 9 + r() * 0.53;
    const dx = Math.cos(a), dz = Math.sin(a);
    const y = i * 0.003;
    const reach = 0.084 + r() * 0.106;
    const rise = 0.021 + r() * 0.085;
    const width = 0.0065 + r() * 0.007;
    const x = reach * dx * 0.36, z = reach * dz * 0.36, shoulder = y + rise * 0.42;
    const base = positions.length / 3;
    positions.push(
      0, y, 0,
      x - width * dz, shoulder, z + width * dx,
      x, shoulder + width * 0.64, z,
      x + width * dz, shoulder, z - width * dx,
      reach * dx, y + rise, reach * dz,
    );
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3,
      base + 1, base + 4, base + 2, base + 2, base + 4, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  const shade = new THREE.Color('#527e56'), tips = new THREE.Color('#a3c57d');
  paintGeometry(g, (x, y, z, out) => {
    const light = Math.hypot(x, z) / 0.22 + y * 1.08;
    out.copy(shade).lerp(tips, smoothstep(0.03, 0.96, light));
  });
  return g;
}

/** Cloud-pruned pine in an emerald pot. */
function niwaki(b: Batch, kit: RestaurantKit, x: number, z: number, seed: number): void {
  const r = rng(seed);
  const pot = lathe([[0, 0.014], [0.273, 0.014], [0.287, 0], [0.314, 0], [0.332, 0.026], [0.332, 0.071],
    [0.35, 0.087], [0.386, 0.163], [0.419, 0.442], [0.414, 0.556], [0.421, 0.594], [0.448, 0.612],
    [0.451, 0.649], [0.433, 0.674], [0.394, 0.677], [0.377, 0.65], [0.361, 0.586], [0.302, 0.095], [0, 0.091]], 32);
  paintGeometry(pot, (px, y, pz, out) => {
    const glaze = y + 0.022 * Math.sin(Math.atan2(px, pz) * 7 + 9 * y);
    out.copy(GLAZE.emeraldPool).lerp(GLAZE.emerald, smoothstep(0.08, 0.54, glaze));
    out.lerp(GLAZE.celadon, 0.65 * smoothstep(0.558, 0.678, glaze));
    out.lerp(GLAZE.ochre, 1 - smoothstep(0.042, 0.083, y));
  });
  b.add(pot, kit.mat('stoneware'), tf(x, FLOOR_Y, z));
  const soil = new THREE.CircleGeometry(0.378, 28).rotateX(-Math.PI / 2);
  const loam = new THREE.Color('#63513a'), moss = new THREE.Color('#79814f');
  paintGeometry(soil, (px, _y, pz, out) =>
    out.copy(loam).lerp(moss, 0.36 + 0.26 * Math.sin(px * 27 + pz * 21)));
  const ground = kit.mat('stone');
  b.add(soil, ground, tf(x, FLOOR_Y + 0.626, z));
  const grit = new THREE.IcosahedronGeometry(1, 0);
  paintGeometry(grit, (_x, y, _z, out) => out.copy(loam).lerp(moss, (y + 1) * 0.43));
  for (let i = 0; i < 24; i++) {
    const a = r() * Math.PI * 2, radius = 0.115 + Math.sqrt(r()) * 0.211, size = 0.012 + r() * 0.031;
    b.add(grit, ground, tf(x + radius * Math.cos(a), FLOOR_Y + 0.628, z + radius * Math.sin(a),
      0, a, 0, size, size * 0.38, size * 0.73));
  }

  const point = (dx: number, height: number, dz: number): THREE.Vector3 => new THREE.Vector3(x + dx, FLOOR_Y + height, z + dz);
  const trunk = new THREE.CatmullRomCurve3([point(0, 0.59, 0), point(0.12, 0.94, -0.047), point(0.059, 1.22, -0.106),
    point(-0.24, 1.58, -0.012), point(-0.16, 1.91, 0.06), point(0.13, 2.22, 0.06), point(0.19, 2.51, -0.042)]);
  const grain = kit.own(canvasTex(256, 128, woodGrain('#76523a', '#281e16', '#b18a5f', seed)));
  const bark = kit.own(new THREE.MeshStandardMaterial({ map: grain, bumpMap: grain, bumpScale: 0.018, roughness: 0.93 }));
  b.add(taperedTube(trunk, 21, 10, 0.118, 0.019), bark);
  for (const a of [-2.45, -0.72, 0.46, 2.62]) {
    const dx = Math.cos(a), dz = Math.sin(a);
    const root = new THREE.CatmullRomCurve3([trunk.getPointAt(0.10), point(dx * 0.12, 0.68, dz * 0.12), point(dx * 0.29, 0.623, dz * 0.29)]);
    b.add(taperedTube(root, 5, 6, 0.051, 0.012), bark);
  }

  const twig = kit.mat('branch'), leaf = kit.mat('leaf'), shoot = pineShoot(r);
  for (const [t, dx, height, dz, spread] of [
    [0.22, -0.73, 1.02, -0.23, 0.36],
    [0.39, 0.72, 1.40, -0.08, 0.34],
    [0.56, -0.56, 1.66, 0.31, 0.24],
    [0.70, -0.47, 1.94, -0.24, 0.29],
    [0.83, 0.53, 2.19, 0.15, 0.26],
    [0.96, 0.12, 2.50, -0.13, 0.30],
  ]) {
    const start = trunk.getPointAt(t), end = point(dx, height, dz);
    const elbow = start.clone().lerp(end, 0.55);
    elbow.y -= 0.085;
    elbow.z += 0.065;
    const branch = new THREE.CatmullRomCurve3([start, elbow, end]);
    b.add(taperedTube(branch, 8, 7, 0.062 - t * 0.045, 0.012), bark);
    for (const [count, radius, elevation] of [[5, 0.23, 0.13], [7, 0.58, 0.067], [8, 0.93, 0.012]]) {
      const phase = r() * Math.PI * 2;
      for (let i = 0; i < count; i++) {
        const a = phase + i * Math.PI * 2 / count + r() * 0.32;
        const reach = spread * radius * (0.84 + r() * 0.28);
        const cx = Math.cos(a), cz = Math.sin(a);
        const bud = end.clone().add(new THREE.Vector3(cx * reach, elevation + (r() - 0.5) * 0.085, cz * reach * 0.73));
        stem(b, twig, branch.getPointAt(0.66 + r() * 0.32), bud, 0.008, 0.0026);
        const size = 0.81 + r() * 0.34;
        b.add(shoot, leaf, tf(bud.x, bud.y, bud.z, cz * 0.46, a, cx * -0.46, size));
      }
    }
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

function chochinParts(): ChochinParts {
  const rows = LANTERN_RIBS * 5;
  const profile: THREE.Vector2[] = [];
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const belly = 0.482 * Math.sin(Math.PI * (0.08 + t * 0.84)) ** 0.68;
    const fold = 0.0075 * (1 + Math.cos(Math.PI * 2 * LANTERN_RIBS * t));
    profile.push(new THREE.Vector2(belly - fold, -0.6 + t * 1.2));
  }
  const body = new THREE.LatheGeometry(profile, 32).rotateY(-Math.PI / 2);
  const cap = lathe([[0, 0], [0.198, 0], [0.227, 0.014], [0.234, 0.022], [0.234, 0.038], [0.227, 0.046],
    [0.216, 0.054], [0.216, 0.083], [0.206, 0.092], [0.177, 0.104], [0.074, 0.108], [0.055, 0.117],
    [0.038, 0.139], [0, 0.139]], 24);
  const cord = new THREE.CylinderGeometry(0.008, 0.008, 1, 4).translate(0, 0.5, 0);
  const lacquer = new THREE.Color('#2b1815'), gilt = new THREE.Color('#d4a158');
  paintGeometry(cap, (_x, y, _z, out) => {
    const band = smoothstep(0.013, 0.021, y) * (1 - smoothstep(0.039, 0.047, y));
    out.copy(lacquer).lerp(gilt, band);
  });
  paintGeometry(cord, (_x, _y, _z, out) => out.copy(lacquer));

  const tassel = lathe([[0, 0], [0.047, 0], [0.05, 0.008], [0.043, 0.033], [0.035, 0.076], [0.026, 0.136],
    [0.025, 0.16], [0.031, 0.168], [0.03, 0.186], [0.021, 0.198], [0.014, 0.22], [0.013, 0.265], [0, 0.265]], 32);
  const strands = tassel.getAttribute('position');
  for (let i = 0; i < strands.count; i++) {
    const x = strands.getX(i), y = strands.getY(i), z = strands.getZ(i);
    const flutes = 0.14 * (1 - smoothstep(0.08, 0.16, y));
    const r = 1 - flutes * (1 - Math.cos(8 * Math.atan2(x, z)));
    strands.setXYZ(i, x * r, y, z * r);
  }
  recomputeLatheNormals(tassel);
  return { body, cap, cord, tassel };
}

function bamboo(b: Batch, kit: RestaurantKit, x: number, z: number): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const r = rng(Math.round(x * 13 + z * 7) >>> 0);
  const inward = x < 0 ? 1 : -1;
  const soilY = FLOOR_Y + 0.87;
  const pot = lathe([[0, 0], [0.48, 0], [0.51, 0.025], [0.518, 0.085], [0.543, 0.12], [0.586, 0.36], [0.612, 0.69], [0.637, 0.856], [0.65, 0.883], [0.645, 0.91], [0.602, 0.919], [0.58, 0.885], [0.57, 0.80], [0, 0.80]], 32);
  paintGeometry(pot, (px, py, pz, out) => {
    const streak = Math.sin(Math.atan2(pz, px) * 15 + 6 * py) * 0.05;
    const run = 0.72 + 0.024 * Math.sin(px * 19 - pz * 7);
    out.copy(GLAZE.emeraldPool).lerp(GLAZE.emerald, smoothstep(0.17, run, py) + streak);
    out.lerp(GLAZE.celadon, smoothstep(run, 0.917, py) * 0.46);
    out.lerp(GLAZE.ochre, 1 - smoothstep(0.085, 0.123, py));
  });
  b.add(pot, K('figure'), tf(x, FLOOR_Y, z, 0, 0, 0, 1.27, 1, 1));
  const soil = new THREE.CircleGeometry(0.594, 24).rotateX(-Math.PI / 2);
  const loam = new THREE.Color('#584839');
  paintGeometry(soil, (px, _py, pz, out) => out.copy(loam).multiplyScalar(0.88 + 0.12 * Math.sin(px * 65 + pz * 52)));
  b.add(soil, K('stone'), tf(x, soilY, z, 0, 0, 0, 1.27, 1, 1));
  const pebble = new THREE.IcosahedronGeometry(1, 0);
  for (let i = 0; i < 21; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.48, s = 0.029 + r() * 0.042;
    b.add(pebble, K('stone'), tf(x + Math.cos(a) * d * 1.27, soilY, z + Math.sin(a) * d, 0.16, a, 0.13, s, s * 0.58, s * 0.83));
  }

  const leaf = blade(0.108, 0.59, -0.14, ['#355d30', '#638d44', '#a0b777']);
  const culmBase = new THREE.Color('#697b3b'), culmTop = new THREE.Color('#8d9b4e'), nodeColor = new THREE.Color('#aeb377');
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3 + r() * 0.36;
    const sx = Math.cos(a) * (0.24 + r() * 0.15);
    const sz = Math.sin(a) * (0.2 + r() * 0.13);
    const height = 4.65 + r() * 1.97;
    const width = 0.046 + r() * 0.028;
    const lean = inward * (0.19 + r() * 0.6);
    const drift = (r() - 0.48) * 0.67 + (z < -8 ? 0.24 : 0);
    const position = (h: number): THREE.Vector3 => {
      const t = h / height;
      return new THREE.Vector3(
        x + sx + lean * t ** 1.45 + Math.sin(t * 4) * 0.054,
        soilY + h,
        z + sz + drift * t * t,
      );
    };
    const radius = (h: number): number => width * (1 - (h / height) * 0.64);
    const profile: [number, number][] = [[width, 0]];
    const nodes: number[] = [];
    for (let h = 0.62 + r() * 0.43; h < height - 0.13; h += 0.65 + r() * 0.32) {
      nodes.push(h);
      profile.push([radius(h) * 0.96, h - 0.044], [radius(h) * 1.18, h - 0.011],
        [radius(h) * 1.15, h + 0.018], [radius(h), h + 0.053], [radius(h + 0.23), h + 0.1]);
    }
    profile.push([radius(height) * 0.68, height - 0.037], [0, height]);
    const culm = lathe(profile, 9);
    paintGeometry(culm, (px, py, pz, out) => {
      const band = nodes.some(h => Math.abs(py - h) < 0.027);
      const stripe = (Math.sin(Math.atan2(pz, px) * 3 + i) + 1) * 0.043;
      out.copy(culmBase).lerp(culmTop, smoothstep(0, height, py)).multiplyScalar(0.91 + stripe);
      if (band) out.lerp(nodeColor, 0.66);
    });
    const p = culm.getAttribute('position');
    const base = position(0);
    for (let j = 0; j < p.count; j++) {
      const h = p.getY(j), t = h / height;
      p.setXYZ(j, p.getX(j) + lean * t ** 1.45 + Math.sin(t * 4) * 0.054, h, p.getZ(j) + drift * t * t);
    }
    recomputeLatheNormals(culm);
    b.add(culm, K('bamboo'), tf(base.x, base.y, base.z));

    for (const h of nodes) {
      if (h < height * 0.39 || r() < 0.18) continue;
      const a = position(h);
      const theta = (inward < 0 ? Math.PI : 0) + (r() - 0.46) * 2.72;
      const extent = 0.36 + r() * 0.47;
      const dx = Math.cos(theta), dz = Math.sin(theta);
      const middle = a.clone().add(new THREE.Vector3(dx * extent * 0.6, 0.25, dz * extent * 0.6));
      const tip = middle.clone().add(new THREE.Vector3(dx * extent * 0.4, 0.20, dz * extent * 0.4));
      const branch = new THREE.CatmullRomCurve3([a, middle, tip]);
      b.add(taperedTube(branch, 2, 6, 0.014, 0.0035), K('branch'));
      // Match the tube's middle ring and leave wood beyond the last leaf.
      const joint = branch.getPointAt(0.5);
      for (let j = 0; j < 6; j++) {
        const t = 0.19 + (j / 5) * 0.7;
        const p = t < 0.5 ? a.clone().lerp(joint, t * 2) : joint.clone().lerp(tip, t * 2 - 1);
        const fan = theta + (j % 2 ? 0.68 : -0.88) + (r() - 0.5) * 0.47;
        const size = 0.61 + r() * 0.55;
        const pitch = 1.28 + r() * 0.45;
        b.add(leaf, K('leaf'), new THREE.Matrix4().makeRotationY(Math.PI / 2 - fan)
          .multiply(tf(0, 0, 0, pitch, 0.12 * j, 0, size)).setPosition(p));
      }
    }
  }
}

function plumFlower(): THREE.BufferGeometry {
  const petal = blade(0.069, 0.055, 0.008, ['#bd6558', '#f5bdaf', '#ffddc9']);
  const pieces: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) pieces.push(petal.clone().translate(0, 0.006, 0).rotateZ(i * Math.PI * 0.4));
  petal.dispose();
  const heart = new THREE.CircleGeometry(0.014, 9).translate(0, 0, 0.0035);
  heart.deleteAttribute('uv');
  const stamens = new THREE.Color('#ecc08a'), throat = new THREE.Color('#bd5d4c');
  paintGeometry(heart, (x, y, _z, out) => out.copy(Math.hypot(x, y) < 0.008 ? throat : stamens));
  pieces.push(heart);
  const flower = mergeParts(pieces);
  if (!flower) throw new Error('Plum flower merge failed');
  return flower;
}

/** Plum branches and fresh shoots arranged at three different heights. */
function ikebana(b: Batch, kit: RestaurantKit, x: number, y: number, z: number, height: number, seed: number): void {
  const r = rng(seed);
  const flower = plumFlower();
  const leaf = blade(0.095, 0.19, -0.052, ['#3a6343', '#779454', '#a7b777']);
  const bud = new THREE.IcosahedronGeometry(0.026, 0).scale(0.8, 1, 0.74);
  const budColor = new THREE.Color('#cc7d72');
  paintGeometry(bud, (_x, _y, _z, out) => out.copy(budColor));
  const wood = kit.mat('branch'), bloom = kit.mat('blossom');
  const shoots = [
    [[0, 0, 0], [0.045, 0.31, -0.027], [-0.08, 0.56, 0.035], [-0.32, 0.88, 0.035], [-0.44, 1.06, 0.11]],
    [[0, 0, 0], [0.078, 0.29, 0.037], [0.29, 0.48, 0.083], [0.59, 0.52, 0.19]],
    [[0, 0.01, 0], [0.03, 0.18, 0.15], [0.15, 0.32, 0.23]],
  ];
  for (const [i, shoot] of shoots.entries()) {
    const p = shoot.map(([px, py, pz]) => new THREE.Vector3(x + px * height, y + py * height, z + pz * height));
    const curve = new THREE.CatmullRomCurve3(p);
    const count = 5 + (2 - i) * 2;
    const radius = (t: number): number => (0.032 - i * 0.004) * height * (1 - t * 0.92);
    b.add(taperedTube(curve, count, 6, radius(0), radius(1)), wood);
    for (let j = 1; j <= count; j++) {
      const t = j / count;
      const tip = j === count
        ? curve.getPointAt(1).lerp(curve.getPointAt(1 - 1 / count), 0.35)
        : curve.getPointAt(t);
      if (t > 0.27) {
        const sign = j % 2 ? 1 : -1;
        const q = tip.clone().add(new THREE.Vector3(sign * (0.067 + r() * 0.1) * height, (0.04 + r() * 0.13) * height, (r() - 0.42) * 0.17 * height));
        const direction = q.clone().sub(tip).normalize();
        stem(b, wood, tip, q.clone().addScaledVector(direction, 0.014 * height), (0.009 - t * 0.004) * height, 0.002 * height);
        const size = (0.64 + r() * 0.61) * (0.41 + height * 0.63);
        const isBud = j === count && i === 2;
        const pose = tf(q.x, q.y, q.z, r() * 1.1 - 0.55, r() * 1.35 - 0.7, r() * 6, size);
        if (!isBud) pose.multiply(tf(0, 0, -0.0035));
        b.add(isBud ? bud : flower, bloom, pose);
        if (j % 2 || i === 2) b.add(leaf, kit.mat('leaf'), tf(tip.x, tip.y, tip.z, 0.6 + r() * 0.8, r() * 1.3, -sign * 0.8, size));
      }
    }
  }
}

/** Emissive gain of lantern paper (linear HDR): the brightest thing in the room, the ivory paper blooms. */
const LANTERN_GLOW = 1.6;

function buildLanterns(scene: THREE.Scene, kit: RestaurantKit): THREE.Object3D[] {
  const { body, cap, cord, tassel } = chochinParts();
  kit.own(body);
  kit.own(tassel);
  const texture = kit.own(canvasTex(512, 256, lanternPaperDraw));
  const paper = lanternPaper(kit, texture, LANTERN_GLOW, LANTERN_GLOW * 1.1);
  const fittings = new Map<number, THREE.BufferGeometry>();
  const haloTex = kit.own(canvasTex(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,214,160,0.55)');
    g.addColorStop(0.35, 'rgba(255,170,100,0.18)');
    g.addColorStop(1, 'rgba(255,150,80,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }));
  const halo = kit.own(addLight(new THREE.MeshBasicMaterial({ map: haloTex, depthWrite: false, transparent: true, side: THREE.DoubleSide, forceSinglePass: true })));
  const haloPlane = kit.own(new THREE.PlaneGeometry(2.4, 2.4));
  const capMat = kit.own(new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.36, clearcoat: 0.8 }));
  const out: THREE.Object3D[] = [];
  ALL_LANTERNS.forEach(([x, y, z, color], i) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    let fitting = fittings.get(y);
    if (!fitting) {
      const pieces = [
        cap.clone().translate(0, 0.55, 0),
        cap.clone().rotateX(Math.PI).translate(0, -0.55, 0),
        cord.clone().scale(1, CEILING_Y - y - 0.65 + 0.025, 1).translate(0, 0.65, 0),
      ];
      const merged = mergeParts(pieces);
      if (!merged) throw new Error('Lantern fitting merge failed');
      fitting = kit.own(merged);
      fittings.set(y, fitting);
    }
    const t = new THREE.Mesh(tassel, kit.mat('rope'));
    t.position.y = -0.91;
    const glow = new THREE.Mesh(haloPlane, halo);
    glow.renderOrder = 3;
    g.add(new THREE.Mesh(body, paper[color]), new THREE.Mesh(fitting, capMat), t, glow);
    g.userData.phase = i * 1.3;
    scene.add(g);
    out.push(g);
  });
  cap.dispose();
  cord.dispose();
  return out;
}

// Counter, belt channel and chef island

export function buildCounter(scene: THREE.Scene, kit: RestaurantKit): void {
  // Only the larger island pieces cast shadows; trim, rails and small props just receive them.
  const b = new Batch(false);
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const topTex = kit.own(canvasTex(1024, 256, woodGrain('#e1bf95', '#b99163', '#f0d7b0', 11, 3)));
  topTex.wrapS = topTex.wrapT = THREE.MirroredRepeatWrapping;
  topTex.repeat.set(0.12, 0.3);
  topTex.rotation = 0.02;
  const woodTop = kit.own(new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.53 }));
  const counter = new THREE.Mesh(stadiumRing(COUNTER_INNER, COUNTER_OUTER, COUNTER_Y, 0.26, 0.05), woodTop);
  counter.receiveShadow = counter.castShadow = true;
  scene.add(counter);
  const island = new THREE.Mesh(stadiumRing(-BELT_R, -COUNTER_INNER, ISLAND_TOP, 0.4, 0.04), woodTop);
  island.receiveShadow = true;
  scene.add(island);
  b.add(stadiumRing(-BELT_R, -COUNTER_INNER - 0.07, ISLAND_TOP - 0.38, 1.12, 0.018), K('cedar'), undefined, { uv: { scale: 2.8, grain: 1 } });
  b.add(stadiumRing(-BELT_R, -COUNTER_INNER - 0.13, -1.31, -1.31 - FLOOR_Y, 0), K('walnut'), undefined, { uv: { scale: 2, grain: 0 } });
  // Outer nosing, slatted fascia (tategoshi), recessed emerald toe kick and a brass foot rail on brackets.
  b.add(stadiumRing(COUNTER_OUTER - 0.14, COUNTER_OUTER + 0.02, -0.2, 0.08, 0.015), K('walnut'), new THREE.Matrix4(), { uv: { scale: 2, grain: 0 } });
  b.add(stadiumRing(COUNTER_OUTER - 0.4, COUNTER_OUTER - 0.22, COUNTER_Y - 0.3, 1.2, 0), K('walnut'), new THREE.Matrix4(), { uv: { scale: 2, grain: 1 }, cast: false });
  b.add(stadiumRing(COUNTER_OUTER - 0.46, COUNTER_OUTER - 0.3, -1.3, -1.3 - FLOOR_Y, 0), K('lacquer'), new THREE.Matrix4(), { cast: false });
  const slatOffset = COUNTER_OUTER - 0.2;
  const slatLen = ringLength(slatOffset);
  const count = Math.round(slatLen / 0.13);
  const batten = kit.own(box(0.072, 1.08, 0.05));
  worldUv(batten, 0.94, 1);
  const fascia = new THREE.InstancedMesh(batten, K('walnut'), count);
  const shade = new THREE.Color();
  const r = rng(39);
  for (let i = 0; i < count; i++) {
    const p = ringAt((i / count) * slatLen, slatOffset);
    fascia.setMatrixAt(i, tf(p.x, COUNTER_Y - 0.86, p.z, 0, Math.atan2(p.nx, p.nz), 0));
    fascia.setColorAt(i, shade.setScalar(0.86 + r() * 0.22));
  }
  fascia.receiveShadow = true;
  scene.add(fascia);
  const railOffset = COUNTER_OUTER + 0.08;
  const railLen = ringLength(railOffset);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 112; i++) {
    const p = ringAt((i / 112) * railLen, railOffset);
    pts.push(new THREE.Vector3(p.x, -1.02, p.z));
  }
  b.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true, 'centripetal'), 160, 0.035, 6, true), K('brass'));
  const brackets = Math.round(railLen / 1.6);
  const railArm = new THREE.CylinderGeometry(0.017, 0.022, 0.30, 8).rotateX(Math.PI / 2);
  const ferrule = new THREE.CylinderGeometry(0.041, 0.041, 0.028, 10).rotateX(Math.PI / 2);
  for (let i = 0; i < brackets; i++) {
    const p = ringAt((i / brackets) * railLen, railOffset - 0.14);
    const yaw = Math.atan2(p.nx, p.nz);
    b.add(railArm, K('brass'), tf(p.x, -1.02, p.z, 0, yaw));
    b.add(ferrule, K('brass'), tf(p.x - 0.148 * p.nx, -1.02, p.z - 0.148 * p.nz, 0, yaw));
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
  for (const x of [-2.49, 2.49]) for (const z of [-0.495, 0.495]) b.add(box(0.042, 0.05, 0.021), K('walnut'), tf(x, top + 0.061, z));
  // Cutting board with a salmon block, a yanagiba knife and a wasabi root on a sharkskin grater.
  b.add(rbox(1.15, 0.06, 0.55, 0.012), K('hinoki'), tf(-0.95, work + 0.03, 0.05, 0, 0.04, 0), { uv: { scale: 1.5, grain: 0 } });
  b.add(rbox(0.46, 0.11, 0.2, 0.025), K('salmon'), tf(-1.15, work + 0.115, 0.04, 0, 0.1, 0), { uv: { scale: 0.5, grain: 2 } });
  b.add(rbox(0.3, 0.09, 0.16, 0.02), K('tuna'), tf(-0.7, work + 0.105, -0.07, 0, -0.15, 0), { uv: { scale: 0.5, grain: 2 } });
  const bladeShape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.48, 0), new THREE.Vector2(0.65, 0.012), new THREE.Vector2(0.73, 0.023), new THREE.Vector2(0.62, 0.041), new THREE.Vector2(0, 0.065)]);
  const blade = new THREE.ExtrudeGeometry(bladeShape, { depth: 0.006, bevelEnabled: false }).rotateX(-Math.PI / 2);
  b.add(blade, K('blade'), tf(-1.055, work + 0.061, 0.262, 0, 0.06, 0));
  b.add(new THREE.CylinderGeometry(0.022, 0.024, 0.28, 8).rotateZ(Math.PI / 2), K('walnut'), tf(-1.22, work + 0.083, 0.25, 0, 0.06, 0), { uv: { scale: 0.66, grain: 0 } });
  b.add(new THREE.CylinderGeometry(0.0245, 0.0245, 0.052, 8).rotateZ(Math.PI / 2), K('lacquerBlack'), tf(-1.071, work + 0.083, 0.243, 0, 0.06, 0));
  b.add(rbox(0.3, 0.02, 0.14, 0.008), K('walnut'), tf(0.62, work + 0.01, 0.3, 0, -0.3, 0));
  b.add(rbox(0.2, 0.012, 0.11, 0.004), K('ochre'), tf(0.65, work + 0.026, 0.3, 0, -0.3, 0));
  b.add(capsuleGeometry(0.035, 0.18), K('wasabiRoot'), tf(0.78, work + 0.035, 0.12, 0, 0.6, Math.PI / 2));
  // Hangiri rice tub with paddle, tezu water bowl, plate stacks in the dish family colours.
  const tub = lathe([[0, 0], [0.59, 0], [0.631, 0.025], [0.652, 0.058], [0.675, 0.25], [0.682, 0.282], [0.667, 0.3], [0.623, 0.3], [0.603, 0.066], [0, 0.06]], 36);
  const tubUv = tub.getAttribute('uv');
  for (let i = 0; i < tubUv.count; i++) tubUv.setXY(i, tubUv.getY(i) * 0.48, tubUv.getX(i) * 4);
  const tubX = 1.32;
  b.add(tub, K('hinoki'), tf(tubX, work, 0, 0, 0, 0, 0.62, 0.55, 0.62), { cast: true });
  for (const [y, r] of [[0.06, 0.659], [0.133, 0.675]]) b.add(new THREE.TorusGeometry(r, 0.016, 5, 36).rotateX(Math.PI / 2), K('brass'), tf(tubX, work + y, 0, 0, 0, 0, 0.62));
  b.add(new THREE.SphereGeometry(0.605, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.19, 1), K('rice'), tf(tubX, work + 0.142, 0, 0, 0, 0, 0.62));
  const riceGrain = new THREE.IcosahedronGeometry(0.015, 0).scale(0.69, 0.55, 1);
  const random = rng(89);
  for (let i = 0; i < 32; i++) {
    const angle = random() * Math.PI * 2, r = Math.sqrt(random()) * 0.36;
    b.add(riceGrain, K('rice'), tf(tubX + Math.cos(angle) * r, work + 0.143 + Math.sqrt(1 - (r / 0.375) ** 2) * 0.068, Math.sin(angle) * r, 0, angle, 0));
  }
  b.add(rbox(0.146, 0.024, 0.265, 0.011), K('hinoki'), tf(tubX + 0.03, work + 0.213, 0.029, -0.085, 0.52, 0.13), { uv: { scale: 0.55, grain: 2 } });
  b.add(rbox(0.051, 0.024, 0.296, 0.013), K('hinoki'), tf(tubX + 0.133, work + 0.225, 0.208, -0.085, 0.52, 0.13), { uv: { scale: 0.55, grain: 2 } });
  const tezu = lathe([[0, 0], [0.1, 0], [0.16, 0.08], [0.155, 0.085], [0.1, 0.03], [0, 0.025]], 24);
  b.add(tezu, K('celadon'), tf(0.62, work, -0.22));
  // Stacks stay over 0.6 apart and clear of the tub (rim radius 0.42): overlapping stacks would share their plates'
  // top faces and z-fight.
  const plate = lathe([[0, 0.006], [0.193, 0.006], [0.207, 0], [0.223, 0.01], [0.257, 0.016], [0.289, 0.03], [0.3, 0.042], [0.288, 0.047], [0.253, 0.036], [0.205, 0.023], [0, 0.022]], 24);
  const stacks: [number, number, MaterialName][] = [[-2.45, -0.15, 'ivory'], [-1.88, 0.14, 'coral'], [2.04, -0.2, 'emerald'], [2.5, 0.2, 'ochre']];
  for (const [x, z, mat] of stacks) for (let i = 0; i < 4; i++) b.add(plate, K(mat), tf(x, work + i * 0.024, z), { cast: true });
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
  const kettle = lathe([[0, 0], [0.151, 0], [0.169, 0.018], [0.192, 0.023], [0.223, 0.07], [0.246, 0.119], [0.248, 0.157], [0.23, 0.203], [0.197, 0.237], [0.133, 0.263], [0.099, 0.267]], 28);
  b.add(kettle, K('iron'), tf(3.5, top, 0.35), { cast: true });
  const kettleLid = lathe([[0.099, 0], [0.117, 0], [0.115, 0.015], [0.097, 0.023], [0.036, 0.033], [0.026, 0.041], [0.038, 0.057], [0.029, 0.066], [0, 0.07]], 24);
  b.add(kettleLid, K('iron'), tf(3.5, top + 0.267, 0.35));
  b.add(new THREE.TorusGeometry(0.181, 0.013, 6, 23, Math.PI).scale(1, 1.14, 1), K('iron'), tf(3.5, top + 0.221, 0.35));
  const spout = new THREE.CatmullRomCurve3([
    new THREE.Vector3(3.63, top + 0.115, 0.47), new THREE.Vector3(3.734, top + 0.153, 0.53), new THREE.Vector3(3.821, top + 0.246, 0.576),
  ]);
  b.add(taperedTube(spout, 10, 8, 0.048, 0.018), K('iron'));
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
  const frame = tf(x, 0, z, 0, yaw);
  const at = (lx: number, ly: number, lz: number, rx = 0, ry = 0, rz = 0, s = 1): THREE.Matrix4 =>
    frame.clone().multiply(tf(lx, ly, lz, rx, ry, rz, s));
  // Light hinoki base: on phones the landing copy crosses the near case, so it must not read as a dark band.
  b.add(rbox(L, 0.1, D, 0.02), K('hinoki'), at(0, y0 + 0.05, 0), { uv: { scale: 1.5, grain: 0 }, cast: true });
  b.add(rbox(L - 0.08, 0.03, D - 0.1, 0.01), K('ice'), at(0, y0 + 0.11, 0.0), { uv: { scale: 0.8, grain: 0 }, cast: false });
  const leaf = blade(0.19, 0.49, 0.016, ['#254532', '#477353', '#9ca976']).rotateX(-Math.PI / 2).rotateY(-Math.PI / 2).translate(-0.245, 0, 0);
  const pieces: [number, MaterialName, number, number, number][] = [
    [-1.75, 'salmon', 0.42, 0.1, 0.17], [-1.25, 'tuna', 0.38, 0.09, 0.16], [-0.75, 'hamachi', 0.36, 0.08, 0.15], [-0.25, 'whitefish', 0.34, 0.07, 0.15],
    [0.3, 'tamago', 0.3, 0.1, 0.16], [0.8, 'salmon', 0.36, 0.09, 0.15], [1.25, 'tuna', 0.34, 0.09, 0.15],
  ];
  const normal = new THREE.Vector3();
  const wedge = 0.025, rise = 0.031, taper = 0.17;
  for (const [px, mat, w, h, d] of pieces) {
    b.add(leaf, K('leaf'), at(px, y0 + 0.129, 0.02, 0, px * 0.17, 0));
    const cut = rbox(w, h, d, 0.024);
    const p = cut.getAttribute('position');
    if (mat !== 'tamago') {
      const normals = cut.getAttribute('normal');
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const top = y / h + 0.5;
        const lift = wedge * x / w, width = 1 - taper * (0.5 - x / w);
        p.setXYZ(i, x, y + top * lift, z * width + rise * top);
        // Transform the original smooth bevel normals through the wedge and taper.
        normal.fromBufferAttribute(normals, i);
        normal.z /= width;
        normal.y = (normal.y - normal.z * rise / h) / (1 + lift / h);
        normal.x -= (normal.y * top * wedge + normal.z * z * taper) / w;
        normal.normalize();
        normals.setXYZ(i, normal.x, normal.y, normal.z);
      }
    }
    b.add(cut, K(mat), at(px, y0 + 0.148 + h / 2, 0.02, 0, px * 0.17, 0), { uv: { scale: 0.45, grain: 2 } });
  }
  const roeY = y0 + 0.125;
  const bowl = lathe([[0, 0], [0.06, 0], [0.1, 0.06], [0.095, 0.065], [0.06, 0.025], [0, 0.02]], 20);
  b.add(bowl, K('ivory'), at(1.72, roeY, 0.02));
  const roeBed = lathe([[0, 0.019], [0.058, 0.019], [0.075, 0.038], [0.073, 0.041], [0.042, 0.048], [0, 0.05]], 16);
  b.add(roeBed, K('ikura'), at(1.72, roeY, 0.02));
  const roe = new THREE.SphereGeometry(0.018, 8, 5);
  const r = rng(Math.round(z * 10 + 50));
  for (let i = 0; i < 22; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.07;
    const size = 0.87 + r() * 0.22;
    b.add(roe, K('ikura'), at(1.72 + Math.cos(a) * d, y0 + 0.164 + (1 - d / 0.07) * 0.022, 0.02 + Math.sin(a) * d, 0, 0, 0, size));
  }
  // Glass: sloped front, top and ends; steel frame.
  const glass = K('glass');
  const endDepth = 0.029, endInset = 0.015, paneOverlap = 0.0015;
  const paneWidth = L - 2 * (endInset + endDepth / 2 - paneOverlap);
  const frontH = Math.hypot(H - 0.12, 0.16);
  b.add(new THREE.PlaneGeometry(paneWidth, frontH), glass, at(0, y0 + 0.12 + (H - 0.12) / 2, D / 2 - 0.08 - paneOverlap, -Math.atan2(0.16, H - 0.12), 0, 0), { cast: false, receive: false });
  // Seat the lid just below the rim so it can meet the end caps without sharing their top plane.
  b.add(new THREE.PlaneGeometry(paneWidth, D - 0.2).rotateX(-Math.PI / 2), glass, at(0, y0 + H - paneOverlap, -0.06), { cast: false, receive: false });
  const end = new THREE.Shape([
    new THREE.Vector2(-D / 2, 0), new THREE.Vector2(-D / 2, 0.02),
    new THREE.Vector2(-D / 2 + 0.16, H - 0.1), new THREE.Vector2(D / 2 - 0.04, H - 0.1),
    new THREE.Vector2(D / 2 - 0.04, 0),
  ]);
  const endCap = new THREE.ExtrudeGeometry(end, { depth: endDepth, bevelEnabled: false }).rotateY(Math.PI / 2).translate(-endDepth / 2, 0, 0);
  for (const s of [-1, 1]) b.add(endCap, K('steel'), at(s * (L / 2 - endInset), y0 + 0.1, 0), { uv: { scale: 1.4, grain: 2 } });
  b.add(rbox(L, 0.025, 0.03, 0.008), K('steel'), at(0, y0 + H, D / 2 - 0.16));
  b.add(rbox(L, 0.025, 0.03, 0.008), K('steel'), at(0, y0 + H, -D / 2 + 0.04));
  b.add(rbox(L, 0.03, 0.03, 0.008), K('steel'), at(0, y0 + 0.12, D / 2 - 0.004));
}

// Seat fittings shared by the own seat and the opponent seat template

/** Kaiten hot-water tap with push lever over a perforated drip tray. Base at y = 0, faces +z. */
export function addHotWaterTap(b: Batch, kit: RestaurantKit, m: THREE.Matrix4): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Matrix4 => m.clone().multiply(tf(x, y, z, rx, ry, rz));
  b.add(rbox(0.2, 0.018, 0.17, 0.006), K('steel'), at(0, 0.009, 0.02));
  b.add(rbox(0.162, 0.006, 0.095, 0.003), K('steelDark'), at(0, 0.02, 0.047), { cast: false });
  const ribs = box(0.12, 0.003, 0.004);
  for (const z of [0.025, 0.041, 0.057, 0.073]) b.add(ribs, K('steel'), at(0, 0.023, z), { cast: false });
  b.add(rbox(0.14, 0.24, 0.103, 0.024), K('steel'), at(0, 0.138, -0.039));
  const spout = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0.228, 0.006), new THREE.Vector3(0, 0.224, 0.052), new THREE.Vector3(0, 0.199, 0.066)]);
  b.add(new THREE.TubeGeometry(spout, 8, 0.013, 8), K('steel'), m);
  b.add(new THREE.CylinderGeometry(0.016, 0.015, 0.019, 10), K('steelDark'), at(0, 0.197, 0.066));
  b.add(rbox(0.059, 0.027, 0.086, 0.01), K('lacquerBlack'), at(0, 0.259, 0.026, -0.28, 0, 0));
  b.add(new THREE.CylinderGeometry(0.017, 0.017, 0.008, 12).rotateX(Math.PI / 2), K('coral'), at(0, 0.164, 0.015));
}

/** Condiment caddy: lidded gari box, soy cruet, matcha tin and toothpick pot on a small hinoki tray. */
export function addCaddy(b: Batch, kit: RestaurantKit, m: THREE.Matrix4): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const at = (x: number, y: number, z: number, ry = 0, s = 1): THREE.Matrix4 => m.clone().multiply(tf(x, y, z, 0, ry, 0, s));
  b.add(rbox(0.46, 0.025, 0.2, 0.008), K('hinoki'), at(0, 0.0125, 0), { uv: { scale: 0.6, grain: 0 } });
  b.add(box(0.435, 0.016, 0.011), K('walnut'), at(0, 0.029, -0.091));
  b.add(rbox(0.13, 0.091, 0.13, 0.012), K('walnut'), at(-0.145, 0.071, 0), { uv: { scale: 0.6, grain: 1 } });
  b.add(rbox(0.14, 0.021, 0.14, 0.008), K('walnut'), at(-0.145, 0.125, 0), { uv: { scale: 0.6, grain: 0 } });
  b.add(lathe([[0, 0], [0.014, 0], [0.01, 0.008], [0.019, 0.015], [0.017, 0.02], [0, 0.022]], 12), K('brass'), at(-0.145, 0.134, 0));
  b.add(lathe([[0, 0], [0.027, 0], [0.039, 0.013], [0.044, 0.035], [0.042, 0.064], [0.027, 0.094], [0.017, 0.104], [0.017, 0.122], [0, 0.122]], 20), K('ivory'), at(-0.026, 0.025, 0.019));
  b.add(lathe([[0, 0], [0.019, 0], [0.022, 0.007], [0.021, 0.012], [0.014, 0.016], [0, 0.016]], 16), K('lacquerRed'), at(-0.026, 0.146, 0.019));
  b.add(rbox(0.031, 0.009, 0.018, 0.004), K('lacquerRed'), at(-0.007, 0.152, 0.019, 0.42));
  b.add(new THREE.CylinderGeometry(0.036, 0.036, 0.1, 16), K('lacquer'), at(0.086, 0.075, -0.037));
  b.add(new THREE.CylinderGeometry(0.039, 0.039, 0.018, 16), K('brass'), at(0.086, 0.131, -0.037));
  b.add(lathe([[0, 0], [0.019, 0], [0.025, 0.012], [0.029, 0.056], [0.021, 0.057], [0.016, 0.02], [0, 0.018]], 16), K('celadon'), at(0.173, 0.025, 0.042));
  const picks = new THREE.CylinderGeometry(0.0009, 0.0017, 0.074, 4);
  for (const [x, z, h] of [[0.166, 0.034, 0.078], [0.176, 0.05, 0.078], [0.181, 0.037, 0.079], [0.167, 0.048, 0.078]]) {
    b.add(picks, K('hinoki'), m.clone().multiply(tf(x, h, z, (z - 0.042) * 17, 0, (0.173 - x) * 17)), { cast: false });
  }
}

/** Rolled oshibori towel on a small woven tray. */
export function addOshibori(b: Batch, kit: RestaurantKit, m: THREE.Matrix4): void {
  b.add(rbox(0.3, 0.018, 0.13, 0.008), kit.mat('straw'), m.clone().multiply(tf(0, 0.009, 0)), { uv: { scale: 0.4, grain: 0 } });
  const roll = lathe([[0, -0.115], [0.025, -0.115], [0.037, -0.109], [0.04, -0.09], [0.038, 0], [0.04, 0.09], [0.037, 0.109], [0.026, 0.115], [0, 0.115]], 22);
  const uv = roll.getAttribute('uv'), positions = roll.getAttribute('position');
  for (let i = 0; i < uv.count; i++) uv.setY(i, positions.getY(i) / 0.23 + 0.5);
  roll.rotateZ(Math.PI / 2).scale(1, 0.86, 1);
  b.add(roll, kit.mat('towel'), m.clone().multiply(tf(0, 0.052, 0)));
}

// Garnish for composed platters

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
