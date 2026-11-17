import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { canvasTexture, deform, glaze, hashString, noShadow, paint, std } from '../food-core';
import type { Builder, FoodDetail, Recipe, V3 } from '../food-core';

/*
 * Sashimi from the card: three chunky, glossy slices shingled from front-left to back-right on a tall wooden geta,
 * with two serrated shiso leaves standing behind them on the left. The hot pink front slice laughs with squeezed
 * "> <" eyes and an open mouth with an orange tongue, the orange salmon slice behind it smiles with closed "^ ^"
 * eyes, and the pale pink slice at the back looks on with dot eyes. Each has hatched blush marks on its cheeks.
 * Base at y = 0, facing +z.
 */

/** The geta: a top of three planks on two leg blocks. Its footprint stays inside the previous board's. */
const GETA = { width: 0.86, depth: 0.5, thick: 0.085, gap: 0.004, legWidth: 0.1, legDepth: 0.44, legInset: 0.06, height: 0.125 } as const;

/** Standing height for slices and leaves, a little below the plank tops so nothing rests on a rounded plank edge. */
const TOP_Y = GETA.height + GETA.thick - 0.005;

/** Slices sink this far into the planks so their rounded bases never float. */
const SINK = 0.006;

type Fish = 'tuna' | 'salmon' | 'whitefish';

type Mood = 'laugh' | 'content' | 'curious';

type Size = readonly [width: number, height: number, depth: number];

interface Slice {
  readonly fish: Fish;
  readonly mood: Mood;
  readonly size: Size;
  /** Base centre on the geta (x, z). */
  readonly x: number;
  readonly z: number;
  /** Backward lean and turn, in radians. */
  readonly lean: number;
  readonly yaw: number;
}

/** Front to back, as on the card: each slice steps right, back and taller, leaning on the one behind it. */
const SLICES: readonly Slice[] = [
  { fish: 'tuna', mood: 'laugh', size: [0.46, 0.215, 0.14], x: -0.11, z: 0.115, lean: 0.26, yaw: 0.05 },
  { fish: 'salmon', mood: 'content', size: [0.44, 0.27, 0.14], x: 0, z: -0.02, lean: 0.16, yaw: 0.02 },
  { fish: 'whitefish', mood: 'curious', size: [0.37, 0.31, 0.14], x: 0.135, z: -0.15, lean: 0.08, yaw: -0.2 },
];

/** Corner radius of every slice, and the depth of the front, back and top shaping. */
const SLAB = { radius: 0.042, bulge: 0.012, lip: 0.016, inset: 0.012, dome: 0.006 } as const;

interface Leaf {
  readonly length: number;
  readonly width: number;
  /** Stem point on the geta. */
  readonly at: V3;
  /** Midrib elevation above the geta, sideways tilt (positive leans left) and turn, in radians. */
  readonly rise: number;
  readonly tilt: number;
  readonly yaw: number;
}

const LEAVES: readonly Leaf[] = [
  { length: 0.36, width: 0.25, at: [-0.25, TOP_Y - 0.004, -0.12], rise: 1.2, tilt: 0.45, yaw: 0.25 },
  { length: 0.3, width: 0.2, at: [-0.16, TOP_Y - 0.004, -0.13], rise: 1.15, tilt: 0.08, yaw: 0 },
];

/** Mesh resolution per detail level. Low detail serves far-away opponent plates. */
interface Quality {
  /** Target edge length of the slice grid. */
  readonly sliceStep: number;
  readonly leafGrid: readonly [along: number, across: number];
  readonly plankSegments: number;
  /** Hatched blush lines and eye catch-lights, which vanish at opponent-plate scale. */
  readonly fineFace: boolean;
}

const QUALITY: Readonly<Record<FoodDetail, Quality>> = {
  high: { sliceStep: 0.015, leafGrid: [40, 8], plankSegments: 3, fineFace: true },
  low: { sliceStep: 0.026, leafGrid: [22, 5], plankSegments: 2, fineFace: false },
};

/* ------------------------------------------------------------------------------------------------
 * Textures and materials. Every key carries the dish name.
 * ---------------------------------------------------------------------------------------------- */

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface FishLook {
  /** Base gradient, from the top of the slice (canvas top) to its base. */
  readonly top: string;
  readonly base: string;
  /** Optional diagonal gradient towards a paler lower-right corner. */
  readonly pale?: string;
  /** Soft fat bands drawn across the face. */
  readonly band: string;
  readonly bands: number;
  readonly bandAlpha: number;
}

const FISH_LOOK: Readonly<Record<Fish, FishLook>> = {
  tuna: { top: '#ff5d9e', base: '#e8337a', band: '#ff8cbc', bands: 3, bandAlpha: 0.14 },
  salmon: { top: '#ff7f24', base: '#e8500a', band: '#ffb070', bands: 3, bandAlpha: 0.34 },
  whitefish: { top: '#f48fb1', base: '#f9bccd', pale: '#fde6ea', band: '#ffffff', bands: 2, bandAlpha: 0.25 },
};

const fishTexture = (fish: Fish): THREE.Texture =>
  canvasTexture(`tex:sashimi-${fish}`, 256, 256, (ctx, w, h) => {
    const look = FISH_LOOK[fish];
    const random = seeded(hashString(`sashimi-${fish}`));
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, look.top);
    g.addColorStop(1, look.base);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    if (look.pale) {
      const d = ctx.createLinearGradient(0, 0, w, h);
      d.addColorStop(0.3, 'rgba(255,255,255,0)');
      d.addColorStop(1, look.pale);
      ctx.fillStyle = d;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.filter = 'blur(7px)';
    ctx.strokeStyle = look.band;
    ctx.lineCap = 'round';
    for (let i = 0; i < look.bands; i++) {
      const x = w * (0.18 + (0.7 * (i + 0.5)) / look.bands) + (random() - 0.5) * 20;
      ctx.globalAlpha = look.bandAlpha * (0.7 + random() * 0.3);
      ctx.lineWidth = 12 + random() * 12;
      ctx.beginPath();
      ctx.moveTo(x - 46, -20);
      ctx.bezierCurveTo(x - 10, h * 0.35, x + 4, h * 0.65, x + 40, h + 20);
      ctx.stroke();
    }
    ctx.filter = 'none';
    ctx.globalAlpha = 1;
  });

const getaTexture = (): THREE.Texture =>
  canvasTexture('tex:sashimi-geta', 512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#9c4016';
    ctx.fillRect(0, 0, w, h);
    const random = seeded(hashString('sashimi-geta'));
    for (let i = 0; i < 70; i++) {
      ctx.strokeStyle = random() > 0.45 ? '#7f3110' : '#c9682e';
      ctx.globalAlpha = 0.25 + random() * 0.4;
      ctx.lineWidth = 1 + random() * 3;
      const y = random() * h;
      const phase = random() * 6;
      ctx.beginPath();
      // Lines repeat exactly across the tile (2 pi per width) so the wrapped grain has no seam.
      for (let x = 0; x <= w; x += 8) {
        const yy = y + Math.sin((x / w) * Math.PI * 2 + phase) * 4 + Math.sin((x / w) * Math.PI * 6 + i) * 1.5;
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });

const shisoTexture = (): THREE.Texture =>
  canvasTexture('tex:sashimi-shiso', 256, 256, (ctx, w, h) => {
    // u runs across the leaf (0 left edge, 1 right edge), v from the stem (canvas bottom) to the tip.
    const across = ctx.createLinearGradient(0, 0, w, 0);
    across.addColorStop(0, '#4c8410');
    across.addColorStop(0.5, '#74ab17');
    across.addColorStop(1, '#4c8410');
    ctx.fillStyle = across;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#3c6c0c';
    ctx.lineCap = 'round';
    for (let i = 0; i < 7; i++) {
      const y = h * (0.9 - i * 0.12);
      ctx.globalAlpha = 0.75;
      ctx.lineWidth = 3;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(w / 2, y);
        ctx.quadraticCurveTo(w / 2 + side * w * 0.22, y - h * 0.05, w / 2 + side * w * 0.46, y - h * 0.13);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#9ccd45';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(w / 2, h);
    ctx.lineTo(w / 2, 0);
    ctx.stroke();
  });

const MAT = {
  geta: () => std('sashimi-geta', '#ffffff', 0.62, { map: getaTexture() }),
  fish: (fish: Fish) =>
    glaze(`sashimi-${fish}`, '#ffffff', { map: fishTexture(fish), roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.22, sheen: 0.12, sheenColor: '#fff0f4' }),
  shiso: () => std('sashimi-shiso', '#ffffff', 0.55, { map: shisoTexture(), side: THREE.DoubleSide }),
  /** Every face part shares one vertex-coloured, shadowless material. */
  face: () => noShadow(std('sashimi-face', '#ffffff', 0.35, { vertexColors: true })),
} as const;

/** Face part colours (sRGB), taken from the card. */
const INK = {
  stroke: '#2b1512',
  hatch: '#8c1d2e',
  mouth: '#9c1f2a',
  tongue: '#f26a00',
  shine: '#ffffff',
  cheek: { tuna: '#ffd3e3', salmon: '#f2583c', whitefish: '#f88fae' } satisfies Record<Fish, string>,
} as const;

/* ------------------------------------------------------------------------------------------------
 * Geometry helpers.
 * ---------------------------------------------------------------------------------------------- */

/** Box-projected UVs (one texture tile per half unit) so wood grain keeps its scale on every board. */
function boxUv(geometry: THREE.BufferGeometry, offset: V3): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + offset[0], y = pos.getY(i) + offset[1], z = pos.getZ(i) + offset[2];
    const ax = Math.abs(nor.getX(i)), ay = Math.abs(nor.getY(i)), az = Math.abs(nor.getZ(i));
    const [u, v] = ay >= ax && ay >= az ? [x, z] : az >= ax ? [x, y] : [z, y];
    uv[i * 2] = u * 2;
    uv[i * 2 + 1] = v * 2;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Front-face relief of a slice in normalised coordinates (u across, t up, both -1..1): a pillowy bulge, a raised
 * lower lip and a shallow inset panel above it, which together give the card's soft "tub" look.
 */
function frontRelief(u: number, t: number): number {
  const pillow = SLAB.bulge * (1 - u * u) * (1 - t * t);
  const lip = SLAB.lip * smooth(-0.3, -0.62, t);
  // The panel edges stay outside the face area, where the coarse low-detail grid would cut under the face parts.
  const panel = SLAB.inset * smooth(0.94, 0.8, Math.abs(u)) * smooth(0.96, 0.8, t) * smooth(-0.56, -0.36, t);
  return pillow + lip - panel;
}

/**
 * Maps a point on the surface of a w x h x d box, in place, onto the slice surface: rounded edges, then the front
 * relief, a slight bulge on the back and a low dome on top. The mesh and the face placement both use it, so face
 * parts sit exactly on the rendered surface.
 */
function slabShaper(size: Size): (v: THREE.Vector3) => void {
  const [w, h, d] = size;
  const r = SLAB.radius;
  const inner = new THREE.Vector3(w / 2 - r, h / 2 - r, d / 2 - r);
  const lower = inner.clone().negate();
  const core = new THREE.Vector3();
  const out = new THREE.Vector3();
  return (v) => {
    core.copy(v).clamp(lower, inner);
    out.subVectors(v, core);
    if (out.lengthSq() > 1e-12) out.normalize();
    v.copy(core).addScaledVector(out, r);
    const u = v.x / (w / 2), t = v.y / (h / 2);
    if (out.z > 0) v.z += frontRelief(u, t) * out.z;
    else v.z += SLAB.bulge * (1 - u * u) * (1 - t * t) * out.z;
    if (out.y > 0) v.y += SLAB.dome * (1 - u * u) * out.y;
  };
}

/** A rounded, gently pillowed fish block centred at the origin, with planar front-projected UVs. */
function sliceGeometry(size: Size, step: number): THREE.BufferGeometry {
  const [w, h, d] = size;
  const seg = (length: number): number => Math.max(4, Math.round(length / step));
  const box = new THREE.BoxGeometry(w, h, d, seg(w), seg(h), seg(d));
  box.deleteAttribute('uv');
  box.deleteAttribute('normal');
  const geometry = mergeVertices(box);
  box.dispose();
  const shape = slabShaper(size);
  const uv: number[] = [];
  deform(geometry, (v) => {
    // Kept inside the tile: the shared texture repeats, so v = 1 on the top face would blend in the base colour.
    uv.push(THREE.MathUtils.clamp(v.x / w + 0.5, 0.02, 0.98), THREE.MathUtils.clamp(v.y / h + 0.5, 0.02, 0.98));
    shape(v);
  });
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return geometry;
}

/**
 * Serrated shiso leaf on a grid: base at the origin, midrib along +y, upper side facing +z. The blade cups
 * slightly, has a soft groove along the midrib and curls back towards its tip.
 */
function shisoGeometry(length: number, width: number, grid: readonly [number, number], seed: number): THREE.BufferGeometry {
  const [along, across] = grid;
  const random = seeded(seed);
  const teeth = 9;
  const jitter = Array.from({ length: teeth + 1 }, () => 0.85 + random() * 0.3);
  const positions: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= along; i++) {
    const s = i / along;
    const blade = Math.pow(Math.sin(Math.PI * Math.pow(s, 0.72)), 0.85) * (1 - 0.12 * s);
    const k = Math.min(teeth - 1, Math.floor(s * teeth));
    const phase = s * teeth - k;
    // Saw teeth that lean towards the tip, fading out near the stem and the point.
    const tooth = 1 + 0.085 * (1 - phase) * (jitter[k] ?? 1) * smooth(0.06, 0.2, s) * smooth(0.98, 0.85, s);
    const half = (width / 2) * blade * tooth;
    for (let j = 0; j <= across; j++) {
      const t = (j / across) * 2 - 1;
      const x = t * half;
      const y = s * length;
      const z = 0.06 * width * t * t * blade - 0.004 * Math.exp(-t * t * 30) * blade - 0.22 * length * s * s * s;
      positions.push(x, y, z);
      uvs.push(t * 0.5 + 0.5, s);
    }
  }
  const row = across + 1;
  for (let i = 0; i < along; i++) {
    for (let j = 0; j < across; j++) {
      const a = i * row + j, b = a + 1, c = a + row, e = c + 1;
      index.push(a, b, e, a, e, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/* ------------------------------------------------------------------------------------------------
 * Faces: small raised ink strokes, flat mouth parts and blush, all painted into the shared face material.
 * ---------------------------------------------------------------------------------------------- */

type Ink = keyof Omit<typeof INK, 'cheek'>;

/** A point on a slice's front face, in the slice's local frame, and the surface orientation there. */
interface Spot {
  readonly at: THREE.Vector3;
  readonly rot: V3;
}

const FORWARD = new THREE.Vector3(0, 0, 1);

/**
 * Places face parts on the real front surface of one slice. Layout is given in normalised face coordinates
 * (u across, t up, both -1..1) so the card proportions carry over between slice sizes; sizes are in model units.
 */
class FaceWriter {
  private readonly shape: (v: THREE.Vector3) => void;
  private readonly w: number;
  private readonly h: number;
  private readonly d: number;

  constructor(private readonly b: Builder, private readonly slice: Slice, private readonly parent: THREE.Object3D) {
    [this.w, this.h, this.d] = slice.size;
    this.shape = slabShaper(slice.size);
  }

  private onFace(u: number, t: number): THREE.Vector3 {
    const v = new THREE.Vector3((u * this.w) / 2, (t * this.h) / 2, this.d / 2);
    this.shape(v);
    return v;
  }

  /** Surface point at (u, t), lifted along the surface normal. */
  spot(u: number, t: number, lift: number): Spot {
    const at = this.onFace(u, t);
    const across = this.onFace(u + this.du(0.002), t).sub(at);
    const up = this.onFace(u, t + this.dt(0.002)).sub(at);
    const normal = across.cross(up).normalize();
    at.addScaledVector(normal, lift);
    const turn = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(FORWARD, normal));
    return { at, rot: [turn.x, turn.y, turn.z] };
  }

  /** Model-unit offsets converted to normalised face coordinates. */
  du(units: number): number {
    return (units * 2) / this.w;
  }

  dt(units: number): number {
    return (units * 2) / this.h;
  }

  /** Place a feature built in its own XY plane (facing +z) at a face spot, turned `spin` in that plane. */
  put(geometry: THREE.BufferGeometry, color: string, u: number, t: number, lift: number, spin = 0): void {
    const { at, rot } = this.spot(u, t, lift);
    geometry.rotateZ(spin);
    const c = new THREE.Color(color);
    paint(geometry, () => c);
    this.b.add(geometry, MAT.face(), [at.x, at.y, at.z], rot, [1, 1, 1], this.parent);
  }

  /** Raised, flattened ink stroke between two face points. */
  stroke(from: readonly [number, number], to: readonly [number, number], radius: number, ink: Ink = 'stroke'): void {
    const dx = ((to[0] - from[0]) * this.w) / 2, dy = ((to[1] - from[1]) * this.h) / 2;
    const geometry = new THREE.CapsuleGeometry(radius, Math.hypot(dx, dy), 2, 6).scale(1, 1, 0.42);
    this.put(geometry, INK[ink], (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, radius * 0.2, Math.atan2(dy, dx) - Math.PI / 2);
  }

  /** Raised half-ring stroke: an upward arc (a closed happy eye) or, with `cup`, a downward one (a lip). */
  arc(u: number, t: number, radius: number, tube: number, cup: boolean, shift = 0): void {
    const geometry = new THREE.TorusGeometry(radius, tube, 5, 12, Math.PI).scale(1, 1, 0.42);
    if (cup) geometry.rotateZ(Math.PI);
    geometry.translate(shift, cup ? 0 : -radius * 0.45, 0);
    this.put(geometry, INK.stroke, u, t, tube * 0.2);
  }

  /** Squeezed "<" or ">" eye: two strokes meeting at a tip that points towards the nose. */
  chevron(u: number, t: number, span: number, rise: number, radius: number): void {
    const half = this.du(span) / 2;
    const tip = u < 0 ? u + half : u - half;
    const back = u < 0 ? u - half : u + half;
    this.stroke([tip, t], [back, t + this.dt(rise)], radius);
    this.stroke([tip, t], [back, t - this.dt(rise)], radius);
  }

  dot(u: number, t: number, rx: number, ry: number, color: string, lift: number): void {
    this.put(new THREE.SphereGeometry(1, 10, 6).scale(rx, ry, Math.min(rx, ry) * 0.45), color, u, t, lift);
  }

  /** Card cheek: an optional blush oval, three short hatch lines and a small white highlight above them. */
  cheek(u: number, t: number, fine: boolean, oval: boolean): void {
    if (oval) this.put(new THREE.CircleGeometry(1, 18).scale(0.03, 0.02, 1), INK.cheek[this.slice.fish], u, t, 0.0012);
    if (!fine) return;
    for (let i = -1; i <= 1; i++) {
      const hu = u + this.du(i * 0.012);
      this.stroke([hu - this.du(0.002), t - this.dt(0.006)], [hu + this.du(0.002), t - this.dt(0.024)], 0.0036, 'hatch');
    }
    this.dot(u + this.du(u > 0 ? 0.004 : -0.004), t + this.dt(0.016), 0.009, 0.007, INK.shine, 0.002);
  }

  /** Open laughing mouth: a cat-lip "w" over a dark red opening with an orange tongue at its base. */
  laughMouth(u: number, t: number, width: number): void {
    const r = width / 4;
    const opening = new THREE.Shape();
    opening.moveTo(-2 * r, 0);
    opening.absarc(-r, 0, r, Math.PI, 2 * Math.PI, false);
    opening.absarc(r, 0, r, Math.PI, 2 * Math.PI, false);
    opening.bezierCurveTo(2 * r, -2.7 * r, -2 * r, -2.7 * r, -2 * r, 0);
    this.put(new THREE.ShapeGeometry(opening, 10), INK.mouth, u, t, 0.001);
    const tongue = new THREE.Shape();
    tongue.moveTo(-1.1 * r, -1.35 * r);
    tongue.quadraticCurveTo(0, -1.0 * r, 1.1 * r, -1.35 * r);
    tongue.bezierCurveTo(0.85 * r, -2.2 * r, -0.85 * r, -2.2 * r, -1.1 * r, -1.35 * r);
    this.put(new THREE.ShapeGeometry(tongue, 8), INK.tongue, u, t, 0.0018);
    this.arc(u, t, r, 0.0048, true, -r);
    this.arc(u, t, r, 0.0048, true, r);
  }
}

function drawFace(b: Builder, slice: Slice, parent: THREE.Object3D, fine: boolean): void {
  const face = new FaceWriter(b, slice, parent);
  switch (slice.mood) {
    case 'laugh':
      face.chevron(-0.44, 0.5, 0.052, 0.019, 0.0068);
      face.chevron(0.44, 0.5, 0.052, 0.019, 0.0068);
      face.laughMouth(0, 0.4, 0.106);
      face.cheek(-0.66, 0.28, fine, false);
      face.cheek(0.66, 0.28, fine, false);
      return;
    case 'content':
      face.arc(-0.48, 0.66, 0.03, 0.0068, false);
      face.arc(0.48, 0.66, 0.03, 0.0068, false);
      face.cheek(-0.64, 0.46, fine, true);
      face.cheek(0.64, 0.46, fine, true);
      return;
    case 'curious':
      for (const u of [-0.5, 0.5]) {
        face.dot(u, 0.66, 0.014, 0.016, INK.stroke, 0.002);
        if (fine) face.dot(u + face.du(0.005), 0.66 + face.dt(0.006), 0.0045, 0.0045, INK.shine, 0.0068);
      }
      face.cheek(-0.62, 0.48, fine, true);
      face.cheek(0.62, 0.48, fine, true);
      return;
    default: {
      const exhaustive: never = slice.mood;
      throw new Error(`unknown sashimi mood ${String(exhaustive)}`);
    }
  }
}

/* ------------------------------------------------------------------------------------------------
 * Recipe.
 * ---------------------------------------------------------------------------------------------- */

function buildGeta(b: Builder, q: Quality): void {
  const plankDepth = (GETA.depth - 2 * GETA.gap) / 3;
  for (let i = 0; i < 3; i++) {
    const z = (i - 1) * (plankDepth + GETA.gap);
    const at: V3 = [0, GETA.height + GETA.thick / 2, z];
    const plank = new RoundedBoxGeometry(GETA.width, GETA.thick, plankDepth, q.plankSegments, 0.014);
    // The UV offset shifts each board to a different stretch of grain.
    b.add(boxUv(plank, [0.37 * i, at[1], z]), MAT.geta(), at);
  }
  // Legs reach 0.01 into the planks so no seam shows under the top.
  const legHeight = GETA.height + 0.01;
  for (const side of [-1, 1]) {
    const at: V3 = [side * (GETA.width / 2 - GETA.legInset - GETA.legWidth / 2), legHeight / 2, 0];
    const leg = new RoundedBoxGeometry(GETA.legWidth, legHeight, GETA.legDepth, q.plankSegments, 0.016);
    b.add(boxUv(leg, [at[0] + 0.21, at[1], 0]), MAT.geta(), at);
  }
}

function buildSlice(b: Builder, slice: Slice, q: Quality): void {
  const geometry = sliceGeometry(slice.size, q.sliceStep);
  const turn = new THREE.Euler(-slice.lean, slice.yaw, 0, 'YXZ');
  // Rest the leaned block on the geta: its lowest point sits just inside the planks.
  const rotation = new THREE.Matrix4().makeRotationFromEuler(turn);
  const pos = geometry.getAttribute('position');
  const p = new THREE.Vector3();
  let low = Infinity;
  for (let i = 0; i < pos.count; i++) low = Math.min(low, p.fromBufferAttribute(pos, i).applyMatrix4(rotation).y);
  const group = b.group([slice.x, TOP_Y - low - SINK, slice.z]);
  group.rotation.copy(turn);
  b.add(geometry, MAT.fish(slice.fish), [0, 0, 0], [0, 0, 0], [1, 1, 1], group);
  drawFace(b, slice, group, q.fineFace);
}

function buildLeaf(b: Builder, leaf: Leaf, q: Quality, seed: number): void {
  const geometry = shisoGeometry(leaf.length, leaf.width, q.leafGrid, seed);
  const group = b.group(leaf.at);
  group.rotation.set(-(Math.PI / 2 - leaf.rise), leaf.yaw, leaf.tilt, 'YXZ');
  b.add(geometry, MAT.shiso(), [0, 0, 0], [0, 0, 0], [1, 1, 1], group);
}

export const sashimi: Recipe = (b) => {
  const q = QUALITY[b.detail];
  buildGeta(b, q);
  LEAVES.forEach((leaf, i) => buildLeaf(b, leaf, q, hashString(`sashimi-shiso-${i}`)));
  for (const slice of SLICES) buildSlice(b, slice, q);
};
