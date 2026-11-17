/**
 * Fruit, modelled on the Sushi Go Party card art: glossy, squishy fruit characters on a plain cream plate. The card's
 * dish shows a half-round watermelon slice leaning in at the back left (deep red flesh, a pale yellow-green and a lime
 * rind crescent, one dot eye, one winking "<" eye and a white toothy grin), a tall pineapple in front (orange diamond
 * scales with cream highlights, a bright lime crown fanning upward, squeezed "> <" eyes and a little "w" mouth) and a
 * half-round orange wedge leaning in at the back right (smooth orange peel, a winking ">" eye, one dot eye and a small
 * smile). Every face has dark cheek dashes and pink shine marks.
 * Variant = index into FRUIT_CARD_ICONS, the two fruit icons printed at the top of the card. The plate holds exactly
 * those two fruits, each the card's character for that fruit, so the scored icons read at table scale. Each fruit takes
 * its place on the card's dish (watermelon left, orange right, pineapple in front); a second copy of a fruit takes the
 * other side, with its face mirrored so that every wink still points toward the middle of the plate. Missing or
 * unknown variants show the rulebook card's own icons, watermelon and orange.
 */
import * as THREE from 'three';
import { FRUIT_CARD_ICONS } from '../../game/catalog';
import type { FruitType } from '../../game/catalog';
import { cached, canvasTexture } from '../food-core';
import type { Builder, FoodDetail, Recipe } from '../food-core';

type Point2 = readonly [number, number];

type Rgb = readonly [number, number, number];

type FruitPair = readonly [FruitType, FruitType];

type WedgeKind = Exclude<FruitType, 'pineapple'>;

type Side = -1 | 1;

interface DetailSpec {
  /** Wedge segments around the half-round edge, rows from the back face to the front face (even) and cap columns. */
  readonly arc: number;
  readonly rows: number;
  readonly cap: number;
  /** Pineapple columns around and rows up its profile; scale relief in the geometry (the bump map adds the rest). */
  readonly columns: number;
  readonly bodyRows: number;
  readonly relief: number;
  /** Rows along each crown leaf and columns across it (even). */
  readonly leafRows: number;
  readonly leafColumns: number;
  /** Lathe segments of the plate, and samples along its smoothed rim. */
  readonly plateSegments: number;
  readonly plateSamples: number;
}

const DETAIL: Readonly<Record<FoodDetail, DetailSpec>> = {
  high: { arc: 64, rows: 32, cap: 18, columns: 100, bodyRows: 64, relief: 0.0055, leafRows: 12, leafColumns: 8, plateSegments: 64, plateSamples: 22 },
  low: { arc: 22, rows: 12, cap: 6, columns: 30, bodyRows: 18, relief: 0, leafRows: 5, leafColumns: 4, plateSegments: 36, plateSamples: 10 },
};

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

const signedPow = (v: number, e: number): number => Math.sign(v) * Math.abs(v) ** e;

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** An sRGB hex colour as 0-255 channels, for painting canvases. */
const hex = (h: string): Rgb => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** 0-255 sRGB channels as linear-light vertex colour channels. */
const linear = ([r, g, b]: Rgb): Rgb => {
  const c = new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
  return [c.r, c.g, c.b];
};

/** Spline through (radius, height) points, resampled evenly along its length and kept on or above y = 0. */
function smoothProfile(points: readonly Point2[], samples: number): THREE.Vector2[] {
  return new THREE.SplineCurve(points.map(([r, y]) => new THREE.Vector2(r, y)))
    .getSpacedPoints(samples)
    .map((p) => new THREE.Vector2(Math.max(0, p.x), Math.max(0, p.y)));
}

/** Indexed geometry from flat position, normal and uv arrays (and optional colours). */
function meshOf(positions: number[], normals: number[], uvs: number[] | null, colors: number[] | null, index: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  if (uvs) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (colors) geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(index);
  return geometry;
}

/** Area-weighted vertex normals of an indexed triangle list. */
function vertexNormals(positions: readonly number[], index: readonly number[]): Float32Array {
  const out = new Float32Array(positions.length);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t + 2 < index.length; t += 3) {
    const ia = index[t] ?? 0, ib = index[t + 1] ?? 0, ic = index[t + 2] ?? 0;
    a.fromArray(positions, ia * 3);
    b.fromArray(positions, ib * 3).sub(a);
    c.fromArray(positions, ic * 3).sub(a);
    b.cross(c);
    for (const i of [ia, ib, ic]) {
      out[i * 3] = (out[i * 3] ?? 0) + b.x;
      out[i * 3 + 1] = (out[i * 3 + 1] ?? 0) + b.y;
      out[i * 3 + 2] = (out[i * 3 + 2] ?? 0) + b.z;
    }
  }
  const n = new THREE.Vector3();
  for (let i = 0; i < out.length; i += 3) {
    n.fromArray(out, i).normalize();
    n.toArray(out, i);
  }
  return out;
}

/* ---------------------------------------------------------------------------------------------
 * Painting helpers. Textures are painted once with vector canvas drawing and cached.
 * ------------------------------------------------------------------------------------------- */

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const css = ([r, g, b]: Rgb, alpha = 1): string => `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`;

/** Deterministic pseudo-random numbers in [0, 1), for scattered texture detail. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * Run draw inside rect (plus a gutter of `pad` pixels, so mipmaps never blend in a neighbouring region), with the
 * canvas scaled so that x runs from -1 to 1 across the rect and y from y0 to y1 down it.
 */
function inRegion(ctx: CanvasRenderingContext2D, rect: Rect, pad: number, [y0, y1]: Point2, draw: () => void): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x - pad, rect.y - pad, rect.w + 2 * pad, rect.h + 2 * pad);
  ctx.clip();
  ctx.translate(rect.x + rect.w / 2, rect.y - (y0 * rect.h) / (y1 - y0));
  ctx.scale(rect.w / 2, rect.h / (y1 - y0));
  draw();
  ctx.restore();
}

function disc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string | CanvasGradient): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/** A stroke through points with round caps and joins (a polyline, or a smooth curve through quadratic midpoints). */
function stroke(ctx: CanvasRenderingContext2D, points: readonly Point2[], width: number, color: string, curved = false): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  points.forEach(([x, y], i) => {
    if (i === 0) ctx.moveTo(x, y);
    else if (!curved || i === points.length - 1) ctx.lineTo(x, y);
    else {
      const next = points[i + 1] ?? [x, y];
      ctx.quadraticCurveTo(x, y, (x + next[0]) / 2, (y + next[1]) / 2);
    }
  });
  ctx.stroke();
}

function ellipse(ctx: CanvasRenderingContext2D, [x, y]: Point2, rx: number, ry: number, fill: string | CanvasGradient): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** A soft cheek: a radial gradient ellipse fading out at its edge. */
function cheek(ctx: CanvasRenderingContext2D, at: Point2, rx: number, ry: number, color: Rgb, alpha: number): void {
  ctx.save();
  ctx.translate(at[0], at[1]);
  ctx.scale(1, ry / rx);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  const [r, gr, b] = color.map(Math.round);
  g.addColorStop(0, `rgba(${r}, ${gr}, ${b}, ${alpha})`);
  g.addColorStop(0.6, `rgba(${r}, ${gr}, ${b}, ${alpha * 0.85})`);
  g.addColorStop(1, `rgba(${r}, ${gr}, ${b}, 0)`);
  ellipse(ctx, [0, 0], rx, rx, g);
  ctx.restore();
}

/** Three short dark dashes, the card's cheek marks, centred on `at`. */
function dashes(ctx: CanvasRenderingContext2D, [x, y]: Point2, spacing: number, length: number, width: number, color: string): void {
  for (const k of [-1, 0, 1]) stroke(ctx, [[x + k * spacing, y - length / 2], [x + k * spacing, y + length / 2]], width, color);
}

/** A small rounded square, the card's pink shine mark. */
function shineMark(ctx: CanvasRenderingContext2D, [x, y]: Point2, w: number, h: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - h / 2, w, h, Math.min(w, h) * 0.35);
  ctx.fill();
}

/* ---------------------------------------------------------------------------------------------
 * Wedges: half-round slabs (watermelon slice, orange wedge) standing on their round edge with the flat cut on top.
 * Local frame: origin at the middle of the cut (the centre of the half disc), x along the cut, y up, front toward +z.
 * The cross-section of the edge is a superellipse, so the faces are broad and gently domed and the edge is rounded.
 * ------------------------------------------------------------------------------------------- */

interface WedgeSpec {
  readonly radius: number;
  /** Half the thickness, front face to back face. */
  readonly depth: number;
  /** Superellipse exponent of the edge's cross-section: 1 is an ellipse, smaller is flatter faces with a tighter edge. */
  readonly round: number;
}

const WEDGES: Readonly<Record<WedgeKind, WedgeSpec>> = {
  watermelon: { radius: 0.255, depth: 0.078, round: 0.58 },
  orange: { radius: 0.235, depth: 0.092, round: 0.78 },
};

/**
 * The side of the plate each wedge's face is painted for, as on the card: the watermelon stands on the left and winks
 * toward the right, the orange stands on the right and winks toward the left. On the other side the face is mirrored.
 */
const HOME_SIDE: Readonly<Record<WedgeKind, Side>> = { watermelon: -1, orange: 1 };

/** Texture atlas of a wedge: the front face (with the face), the back face and the flat cut on top. */
const WEDGE_ATLAS = {
  width: 1024,
  height: 784,
  pad: 8,
  front: { x: 0, y: 0, w: 1024, h: 512 },
  back: { x: 0, y: 528, w: 512, h: 256 },
  cap: { x: 512, y: 528, w: 512, h: 256 },
} as const;

type WedgeRegion = 'front' | 'back' | 'cap';

/** Atlas texture coordinates of a wedge point: xn from -1 to 1 across the region, yn from 0 to 1 down it. */
function atlasUv(region: WedgeRegion, xn: number, yn: number): [number, number] {
  const rect = WEDGE_ATLAS[region];
  const px = rect.x + ((xn + 1) / 2) * rect.w;
  const py = rect.y + yn * rect.h;
  return [px / WEDGE_ATLAS.width, 1 - py / WEDGE_ATLAS.height];
}

/**
 * Closed wedge mesh. The rounded shell runs over the half-round edge (angle a from the left end of the cut to the right
 * end) and from the back face's centre to the front face's centre (b from -pi/2 to pi/2); both face centres sit at the
 * middle of the cut. The flat cap on top shares the shell's boundary vertices, so the mesh is watertight. The front
 * and back faces and the cap map to their own atlas regions; `mirrored` flips the texture left to right.
 */
function wedgeGeometry(spec: WedgeSpec, detail: DetailSpec, mirrored: boolean): THREE.BufferGeometry {
  const { radius: R, depth: D, round: e } = spec;
  const A = detail.arc, B = detail.rows, K = detail.cap;
  const rho = (j: number): number => (j === 0 || j === B ? 0 : Math.cos(-Math.PI / 2 + (Math.PI * j) / B) ** e);
  const zeta = (j: number): number => (j === 0 ? -1 : j === B ? 1 : signedPow(Math.sin(-Math.PI / 2 + (Math.PI * j) / B), e));
  // Welded shell: a pole at each face centre, rings of A + 1 points between them.
  const shell: number[] = [];
  const ring = (j: number, i: number): number => 1 + (j - 1) * (A + 1) + i;
  shell.push(0, 0, -D);
  for (let j = 1; j < B; j++) {
    for (let i = 0; i <= A; i++) {
      const t = i / A;
      const cos = i === 0 ? -1 : i === A ? 1 : -Math.cos(Math.PI * t);
      const sin = i === 0 || i === A ? 0 : -Math.sin(Math.PI * t);
      shell.push(R * rho(j) * cos, R * rho(j) * sin, D * zeta(j));
    }
  }
  const frontPole = shell.length / 3;
  shell.push(0, 0, D);
  const shellIndex: number[] = [];
  for (let i = 0; i < A; i++) {
    shellIndex.push(0, ring(1, i + 1), ring(1, i));
    for (let j = 1; j + 1 < B; j++) {
      const a = ring(j, i), b = ring(j, i + 1), c = ring(j + 1, i + 1), d = ring(j + 1, i);
      shellIndex.push(a, b, c, a, c, d);
    }
    shellIndex.push(ring(B - 1, i), ring(B - 1, i + 1), frontPole);
  }
  const shellNormals = vertexNormals(shell, shellIndex);
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], index: number[] = [];
  const flip = mirrored ? -1 : 1;
  const emitted = new Map<string, number>();
  const shellVertex = (i: number, region: 'front' | 'back'): number => {
    const key = `${region}:${i}`;
    const hit = emitted.get(key);
    if (hit !== undefined) return hit;
    const x = shell[i * 3] ?? 0, y = shell[i * 3 + 1] ?? 0, z = shell[i * 3 + 2] ?? 0;
    positions.push(x, y, z);
    normals.push(shellNormals[i * 3] ?? 0, shellNormals[i * 3 + 1] ?? 0, shellNormals[i * 3 + 2] ?? 1);
    uvs.push(...atlasUv(region, (flip * x) / R, -y / R));
    const k = positions.length / 3 - 1;
    emitted.set(key, k);
    return k;
  };
  for (let t = 0; t + 2 < shellIndex.length; t += 3) {
    const ids = [shellIndex[t] ?? 0, shellIndex[t + 1] ?? 0, shellIndex[t + 2] ?? 0];
    const z = ids.reduce((sum, i) => sum + (shell[i * 3 + 2] ?? 0), 0);
    const region = z > 0 ? 'front' : 'back';
    for (const i of ids) index.push(shellVertex(i, region));
  }
  // Cap: rows of the cut at each shell row's depth, from its left boundary point to its right one.
  const capVertex = (x: number, z: number): number => {
    positions.push(x, 0, z);
    normals.push(0, 1, 0);
    uvs.push(...atlasUv('cap', (flip * x) / R, (z / D + 1) / 2));
    return positions.length / 3 - 1;
  };
  const backCap = capVertex(0, -D);
  const capRows: number[][] = [];
  for (let j = 1; j < B; j++) {
    const half = R * rho(j);
    capRows.push(Array.from({ length: K + 1 }, (_, k) => capVertex(k === K ? half : -half + (2 * half * k) / K, D * zeta(j))));
  }
  const frontCap = capVertex(0, D);
  const row = (j: number, k: number): number => capRows[j - 1]?.[k] ?? 0;
  for (let k = 0; k < K; k++) {
    index.push(backCap, row(1, k), row(1, k + 1));
    for (let j = 1; j + 1 < B; j++) {
      const a = row(j, k), b = row(j, k + 1), c = row(j + 1, k + 1), d = row(j + 1, k);
      index.push(a, d, c, a, c, b);
    }
    index.push(row(B - 1, k), frontCap, row(B - 1, k + 1));
  }
  return meshOf(positions, normals, uvs, null, index);
}

/* Watermelon: deep red flesh, a pale yellow-green band and a lime rind that is thickest along the bottom. The flesh and
 * the pale band are discs whose centres sit above the cut, so the rind thins toward the ends of the cut. */

const MELON = {
  flesh: hex('#aa0002'),
  fleshDeep: hex('#860002'),
  pale: hex('#d2f02a'),
  rind: hex('#70d000'),
  rindDark: hex('#4aa000'),
  /** Flesh and pale band discs: radius and how far above the cut their centre sits, in slice radii. */
  fleshDisc: { r: 0.86, lift: 0.1 },
  paleDisc: { r: 0.93, lift: 0.075 },
} as const;

/** Fraction of the slice radius where the lime rind starts darkening toward the edge. */
const RIND_FADE = 0.8;

/** Half-width (in slice radii) of a disc of radius r centred `lift` above the cut, along the cut. */
const alongCut = ({ r, lift }: { readonly r: number; readonly lift: number }): number => Math.sqrt(r * r - lift * lift);

/** A wedge face (front or back) in slice radii: x across from the cut's middle, y down from the cut. */
function paintMelonFace(ctx: CanvasRenderingContext2D, random: () => number): void {
  ctx.fillStyle = css(MELON.rindDark);
  ctx.fillRect(-1.2, -0.2, 2.4, 1.4);
  const rind = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  rind.addColorStop(RIND_FADE, css(MELON.rind));
  rind.addColorStop(1, css(MELON.rindDark));
  disc(ctx, 0, 0, 1, rind);
  const { paleDisc: pale, fleshDisc: flesh } = MELON;
  const band = ctx.createRadialGradient(0, -pale.lift, 0, 0, -pale.lift, pale.r);
  band.addColorStop(0.9, css(MELON.pale));
  band.addColorStop(1, css(MELON.pale, 0));
  disc(ctx, 0, -pale.lift, pale.r, band);
  const juice = ctx.createRadialGradient(0, -flesh.lift, 0, 0, -flesh.lift, flesh.r);
  juice.addColorStop(0, css(MELON.flesh));
  juice.addColorStop(0.55, css(MELON.flesh));
  juice.addColorStop(1, css(MELON.fleshDeep));
  disc(ctx, 0, -flesh.lift, flesh.r, juice);
  for (let i = 0; i < 260; i++) {
    const a = Math.PI * random(), d = flesh.r * 0.9 * Math.sqrt(random());
    disc(ctx, Math.cos(a) * d, Math.sin(a) * d - flesh.lift, 0.006 + 0.01 * random(), css([255, 90, 90], 0.12));
  }
}

/**
 * The cut on top, x across and z front to back: flesh in the middle, then the pale band and the rind at each end, with
 * the colours the faces have along the cut, so the cap meets them without a seam.
 */
function paintMelonCut(ctx: CanvasRenderingContext2D): void {
  const fleshEnd = alongCut(MELON.fleshDisc), paleEnd = alongCut(MELON.paleDisc);
  const rindAtPale = mix(MELON.rind, MELON.rindDark, (paleEnd - RIND_FADE) / (1 - RIND_FADE));
  const half: readonly (readonly [number, Rgb])[] = [
    [0, MELON.flesh], [fleshEnd - 0.006, MELON.fleshDeep], [fleshEnd + 0.006, MELON.pale], [paleEnd - 0.01, MELON.pale],
    [paleEnd + 0.004, rindAtPale], [1, MELON.rindDark],
  ];
  const across = ctx.createLinearGradient(-1, 0, 1, 0);
  for (const [x, c] of [...half].reverse()) across.addColorStop((1 - x) / 2, css(c));
  for (const [x, c] of half.slice(1)) across.addColorStop((1 + x) / 2, css(c));
  ctx.fillStyle = across;
  ctx.fillRect(-1.2, -1.2, 2.4, 2.4);
}

/* Orange: smooth peel over the round edge and both faces, juicy flesh with a pale pith edge on the cut. */

const ORANGE = {
  peel: hex('#ff6200'),
  peelLow: hex('#f03c00'),
  pith: hex('#ffd68c'),
  flesh: hex('#ff8a10'),
  fleshLight: hex('#ffaa36'),
} as const;

function paintOrangePeel(ctx: CanvasRenderingContext2D, random: () => number): void {
  ctx.fillStyle = css(ORANGE.peelLow);
  ctx.fillRect(-1.2, -0.2, 2.4, 1.4);
  const peel = ctx.createRadialGradient(0, -0.15, 0, 0, -0.15, 1.15);
  peel.addColorStop(0, css(ORANGE.peel));
  peel.addColorStop(0.55, css(ORANGE.peel));
  peel.addColorStop(1, css(ORANGE.peelLow));
  disc(ctx, 0, -0.15, 1.15, peel);
  for (let i = 0; i < 900; i++) {
    const x = random() * 2 - 1, y = random();
    disc(ctx, x, y, 0.004 + 0.004 * random(), random() > 0.5 ? css([150, 40, 0], 0.08) : css([255, 200, 120], 0.08));
  }
}

/** A superellipse |x|^(2/e) + |z|^(2/e) = q^(2/e), the outline of the wedge's cut at fraction q of its size. */
function superellipse(ctx: CanvasRenderingContext2D, q: number, e: number): void {
  ctx.beginPath();
  for (let i = 0; i <= 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    const x = q * signedPow(Math.cos(a), e), z = q * signedPow(Math.sin(a), e);
    if (i === 0) ctx.moveTo(x, z);
    else ctx.lineTo(x, z);
  }
  ctx.closePath();
}

/** The orange's cut on top, x across and z front to back (both -1 to 1): peel rim, pith band, segmented flesh. */
function paintOrangeCut(ctx: CanvasRenderingContext2D, random: () => number): void {
  const e = WEDGES.orange.round;
  ctx.fillStyle = css(ORANGE.peel);
  ctx.fillRect(-1.2, -1.2, 2.4, 2.4);
  superellipse(ctx, 0.93, e);
  ctx.fillStyle = css(ORANGE.pith);
  ctx.fill();
  superellipse(ctx, 0.86, e);
  const flesh = ctx.createRadialGradient(0, 0, 0, 0, 0, 0.9);
  flesh.addColorStop(0, css(ORANGE.fleshLight));
  flesh.addColorStop(1, css(ORANGE.flesh));
  ctx.fillStyle = flesh;
  ctx.fill();
  ctx.save();
  ctx.clip();
  for (let i = 0; i < 160; i++) {
    const x = random() * 1.8 - 0.9, z = random() * 1.8 - 0.9;
    ctx.fillStyle = css(random() > 0.5 ? ORANGE.fleshLight : [255, 140, 20], 0.35);
    ctx.beginPath();
    ctx.ellipse(x, z, 0.012, 0.05, Math.atan2(z, x) + Math.PI / 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = css(ORANGE.pith, 0.6);
  ctx.lineWidth = 0.012;
  for (let k = 1; k < 8; k++) {
    ctx.beginPath();
    ctx.moveTo(0, -1);
    ctx.lineTo(-1 + (2 * k) / 8, 1);
    ctx.stroke();
  }
  ctx.restore();
}

/* Faces, painted on the front region in slice radii: x across from the cut's middle, y down from the cut. */

const FACE_INK = '#2a0503';

const CHEEK_MARK = '#7a0004';

type PixelOf = (p: Point2) => Point2;

interface WedgeFace {
  /** The open eye, a dot: centre and radii. */
  readonly dot: { readonly at: Point2; readonly rx: number; readonly ry: number };
  /** The winking eye, a chevron: its point and its two arm ends. */
  readonly wink: readonly [Point2, Point2, Point2];
  readonly cheeks: readonly Point2[];
  /** Cheek colour under the dashes (none on the red watermelon), and the colour of the shine marks. */
  readonly cheekColor: Rgb | null;
  readonly shines: readonly Point2[];
  readonly shineColor: string;
  readonly mouth: (ctx: CanvasRenderingContext2D, px: PixelOf, unit: number) => void;
}

const EYE_WIDTH = 0.062;

/** The watermelon's white toothy grin: a flat top and a round bottom, with three grey dots. */
function melonMouth(ctx: CanvasRenderingContext2D, px: PixelOf, unit: number): void {
  const [cx, top] = px([-0.03, 0.235]);
  ctx.fillStyle = '#fdfdf0';
  ctx.beginPath();
  ctx.moveTo(cx - 0.2 * unit, top);
  ctx.lineTo(cx + 0.2 * unit, top);
  ctx.ellipse(cx, top, 0.2 * unit, 0.21 * unit, 0, 0, Math.PI);
  ctx.closePath();
  ctx.fill();
  for (const dx of [-0.075, 0, 0.075]) ellipse(ctx, [cx + dx * unit, top + 0.07 * unit], 0.018 * unit, 0.018 * unit, '#a4a49a');
}

const ORANGE_SMILE: readonly Point2[] = [[-0.07, 0.37], [0.05, 0.455], [0.19, 0.37]];

function orangeMouth(ctx: CanvasRenderingContext2D, px: PixelOf, unit: number): void {
  stroke(ctx, ORANGE_SMILE.map(px), 0.04 * unit, FACE_INK, true);
}

const FACES: Readonly<Record<WedgeKind, WedgeFace>> = {
  watermelon: {
    dot: { at: [-0.4, 0.15], rx: 0.07, ry: 0.085 },
    wink: [[0.24, 0.155], [0.5, 0.06], [0.5, 0.25]],
    cheeks: [[-0.53, 0.37], [0.47, 0.37]],
    cheekColor: null,
    shines: [[-0.63, 0.24], [0.61, 0.24]],
    shineColor: '#ff7cc4',
    mouth: melonMouth,
  },
  orange: {
    dot: { at: [0.38, 0.2], rx: 0.065, ry: 0.08 },
    wink: [[-0.15, 0.215], [-0.43, 0.115], [-0.43, 0.315]],
    cheeks: [[-0.49, 0.44], [0.5, 0.42]],
    cheekColor: hex('#e01800'),
    shines: [[-0.62, 0.33], [0.6, 0.29]],
    shineColor: '#ffc0a0',
    mouth: orangeMouth,
  },
};

function wedgeFace(ctx: CanvasRenderingContext2D, face: WedgeFace): void {
  const rect = WEDGE_ATLAS.front;
  const unit = rect.h;
  const px: PixelOf = ([x, y]) => [rect.x + ((x + 1) / 2) * rect.w, rect.y + y * rect.h];
  for (const at of face.cheeks) {
    if (face.cheekColor) cheek(ctx, px(at), 0.12 * unit, 0.07 * unit, face.cheekColor, 0.95);
    dashes(ctx, px(at), 0.042 * unit, 0.075 * unit, 0.021 * unit, CHEEK_MARK);
  }
  for (const at of face.shines) shineMark(ctx, px(at), 0.085 * unit, 0.06 * unit, face.shineColor);
  ellipse(ctx, px(face.dot.at), face.dot.rx * unit, face.dot.ry * unit, FACE_INK);
  const [tip, upper, lower] = face.wink;
  stroke(ctx, [upper, tip, lower].map(px), EYE_WIDTH * unit, FACE_INK);
  face.mouth(ctx, px, unit);
}

const wedgeTexture = (kind: WedgeKind): THREE.Texture =>
  canvasTexture(`tex:fruit-${kind}`, WEDGE_ATLAS.width, WEDGE_ATLAS.height, (ctx) => {
    const random = seeded(kind === 'watermelon' ? 11 : 23);
    const { front, back, cap, pad } = WEDGE_ATLAS;
    for (const rect of [front, back]) inRegion(ctx, rect, pad, [0, 1], () => (kind === 'watermelon' ? paintMelonFace(ctx, random) : paintOrangePeel(ctx, random)));
    inRegion(ctx, cap, pad, [-1, 1], () => (kind === 'watermelon' ? paintMelonCut(ctx) : paintOrangeCut(ctx, random)));
    wedgeFace(ctx, FACES[kind]);
  });

/* ---------------------------------------------------------------------------------------------
 * Pineapple: an egg-shaped body covered in a diamond lattice of puffy scales, with a fan of broad crown leaves.
 * ------------------------------------------------------------------------------------------- */

const PINEAPPLE = { height: 0.56, faceRadius: 0.195, lattice: { around: 10, rows: 7 } } as const;

/** (radius, height) from the base centre up the egg-shaped body to the top centre; widest a little below the middle. */
const PINEAPPLE_PROFILE: readonly Point2[] = [
  [0, 0], [0.05, 0], [0.095, 0.004], [0.135, 0.018], [0.168, 0.048], [0.19, 0.095], [0.202, 0.16], [0.205, 0.225], [0.2, 0.3],
  [0.188, 0.37], [0.168, 0.43], [0.14, 0.48], [0.104, 0.52], [0.06, 0.548], [0, PINEAPPLE.height],
];

/** Texture of the body: u runs once around (0.5 at the front), v up the body; isotropic at the face's radius. */
const PINEAPPLE_TEX = { width: 1024, height: Math.round((1024 * PINEAPPLE.height) / (2 * Math.PI * PINEAPPLE.faceRadius)) } as const;

interface Scale {
  /** Puffiness of the scale: 1 in its middle, 0 on the lattice lines. */
  readonly height: number;
  /** Position inside the diamond: across (ds) and up (dt), each from -0.5 to 0.5. */
  readonly ds: number;
  readonly dt: number;
}

function scaleAt(u: number, v: number): Scale {
  const s = u * PINEAPPLE.lattice.around, t = v * PINEAPPLE.lattice.rows;
  const a = s + t - Math.floor(s + t) - 0.5, b = s - t - Math.floor(s - t) - 0.5;
  const height = Math.max(0, 1 - Math.abs(2 * a) ** 3) ** 0.55 * Math.max(0, 1 - Math.abs(2 * b) ** 3) ** 0.55;
  return { height, ds: (a + b) / 2, dt: (a - b) / 2 };
}

const PINE = {
  scaleLight: hex('#ff9e00'),
  scaleDark: hex('#ec5200'),
  line: hex('#ffbe10'),
  spot: hex('#fff3a0'),
  bottom: hex('#e03800'),
  top: hex('#f27000'),
} as const;

/* The face, in food units on the body's surface: x is arc length round from the front, y the height above the base. */

const PINEAPPLE_FACE = {
  eyes: [[[-0.176, 0.44], [-0.066, 0.405], [-0.176, 0.37]], [[0.176, 0.44], [0.066, 0.405], [0.176, 0.37]]],
  eyeWidth: 0.02,
  mouth: [[-0.058, 0.36], [-0.034, 0.344], [-0.014, 0.35], [0, 0.357], [0.014, 0.35], [0.034, 0.344], [0.058, 0.36]],
  mouthWidth: 0.0115,
  cheeks: [[-0.158, 0.33], [0.158, 0.33]],
  shines: [[-0.21, 0.405], [0.21, 0.405]],
} as const satisfies { eyes: readonly (readonly Point2[])[]; mouth: readonly Point2[]; cheeks: readonly Point2[]; shines: readonly Point2[]; eyeWidth: number; mouthWidth: number };

/**
 * Every diamond of the lattice that touches the texture: its centre in lattice units (s round, t up). Diamonds lie
 * between the lines s + t = n and s - t = m, so their centres sit on rows half a unit apart, every other row shifted
 * by half a unit.
 */
function latticeCells(): Point2[] {
  const { around, rows } = PINEAPPLE.lattice;
  const cells: Point2[] = [];
  for (let k = -1; k <= rows * 2 + 1; k++) {
    for (let m = -1; m <= around; m++) cells.push([m + (k % 2 === 0 ? 0.5 : 0), k / 2]);
  }
  return cells;
}

/** Path of a diamond with rounded corners, centre (s, t), in lattice units, shrunk by `inset` from the lattice lines. */
function diamond(ctx: CanvasRenderingContext2D, [s, t]: Point2, inset: number): void {
  const h = 0.5 - inset, r = 0.42;
  const corners: readonly Point2[] = [[s - h, t], [s, t + h], [s + h, t], [s, t - h]];
  const mid = (a: Point2, b: Point2, k: number): Point2 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  ctx.beginPath();
  corners.forEach((c, i) => {
    const prev = corners[(i + 3) % 4] ?? c, next = corners[(i + 1) % 4] ?? c;
    const [ax, ay] = mid(c, prev, r / 2), [bx, by] = mid(c, next, r / 2);
    if (i === 0) ctx.moveTo(ax, ay);
    else ctx.lineTo(ax, ay);
    ctx.quadraticCurveTo(c[0], c[1], bx, by);
  });
  ctx.closePath();
}

/** Canvas transform for the lattice: s runs round the texture once per `around`, t up its height per `rows`. */
function latticeFrame(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const { around, rows } = PINEAPPLE.lattice;
  ctx.setTransform(w / around, 0, 0, -h / rows, 0, h);
}

const pineappleTexture = (): THREE.Texture =>
  canvasTexture('tex:fruit-pineapple', PINEAPPLE_TEX.width, PINEAPPLE_TEX.height, (ctx, w, h) => {
    ctx.fillStyle = css(PINE.line);
    ctx.fillRect(0, 0, w, h);
    latticeFrame(ctx, w, h);
    for (const cell of latticeCells()) {
      const [s, t] = cell;
      const shade = ctx.createLinearGradient(s - 0.25, t + 0.35, s + 0.2, t - 0.45);
      shade.addColorStop(0, css(PINE.scaleLight));
      shade.addColorStop(1, css(PINE.scaleDark));
      diamond(ctx, cell, 0.035);
      ctx.fillStyle = shade;
      ctx.fill();
      ctx.save();
      ctx.translate(s - 0.06, t + 0.2);
      ctx.scale(1, PINEAPPLE.lattice.rows / PINEAPPLE.lattice.around * (w / h));
      disc(ctx, 0, 0, 0.045, css(PINE.spot, 0.8));
      ctx.restore();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const tint = ctx.createLinearGradient(0, h, 0, 0);
    tint.addColorStop(0, css(PINE.bottom, 0.75));
    tint.addColorStop(0.5, css(PINE.bottom, 0));
    tint.addColorStop(0.72, css(PINE.top, 0));
    tint.addColorStop(1, css(PINE.top, 0.55));
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, w, h);
    const unit = w / (2 * Math.PI * PINEAPPLE.faceRadius);
    const px = ([x, y]: Point2): Point2 => [w / 2 + x * unit, (1 - y / PINEAPPLE.height) * h];
    const f = PINEAPPLE_FACE;
    for (const at of f.cheeks) {
      cheek(ctx, px(at), 0.045 * unit, 0.025 * unit, hex('#c41200'), 0.95);
      dashes(ctx, px(at), 0.0105 * unit, 0.018 * unit, 0.0055 * unit, '#5a0200');
    }
    for (const at of f.shines) shineMark(ctx, px(at), 0.02 * unit, 0.015 * unit, '#ffc7a0');
    for (const eye of f.eyes) stroke(ctx, eye.map(px), f.eyeWidth * unit, FACE_INK);
    stroke(ctx, f.mouth.map(px), f.mouthWidth * unit, FACE_INK, true);
  });

/** Height of the scales for the bump map: bright in the middle of each diamond, dark on the lattice lines. */
const pineappleBump = (): THREE.Texture =>
  canvasTexture('tex:fruit-pineapple-bump', 512, Math.round(PINEAPPLE_TEX.height / 2), (ctx, w, h) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    latticeFrame(ctx, w, h);
    for (const cell of latticeCells()) {
      const [s, t] = cell;
      const g = ctx.createRadialGradient(s, t, 0, s, t, 0.5);
      g.addColorStop(0, '#fff');
      g.addColorStop(0.6, '#c8c8c8');
      g.addColorStop(1, '#000');
      diamond(ctx, cell, 0.02);
      ctx.fillStyle = g;
      ctx.fill();
    }
  }, false);

/** Body surface: a (column, row) grid round the profile with a duplicated seam column at the back and a pole at each end. */
function pineappleBody(detail: DetailSpec): THREE.BufferGeometry {
  const profile = smoothProfile(PINEAPPLE_PROFILE, detail.bodyRows);
  const N = detail.columns, rows = profile.length;
  const positions: number[] = [], uvs: number[] = [], index: number[] = [];
  const at = (i: number, j: number): number => i * (N + 1) + j;
  const H = PINEAPPLE.height;
  // Tangent of the profile at each row, for pushing the scales out along the surface normal.
  const outward = profile.map((p, i) => {
    const prev = profile[Math.max(0, i - 1)] ?? p, next = profile[Math.min(rows - 1, i + 1)] ?? p;
    return new THREE.Vector2(next.y - prev.y, -(next.x - prev.x)).normalize();
  });
  for (let i = 0; i < rows; i++) {
    const p = profile[i] ?? new THREE.Vector2();
    const n = outward[i] ?? new THREE.Vector2(1, 0);
    const pole = i === 0 || i === rows - 1;
    const v = pole ? (i === 0 ? 0 : 1) : p.y / H;
    const fade = smooth(0.035, 0.1, p.y) * (1 - smooth(H - 0.07, H - 0.02, p.y));
    for (let j = 0; j <= N; j++) {
      const u = pole ? (j + 0.5) / N : j / N;
      const lift = detail.relief * fade * (scaleAt(j / N, p.y / H).height - 0.5);
      const r = pole ? 0 : p.x + lift * n.x;
      const y = pole ? p.y : p.y + lift * n.y;
      const theta = -Math.PI + (2 * Math.PI * j) / N;
      positions.push(r * Math.sin(theta), y, r * Math.cos(theta));
      uvs.push(u, v);
    }
  }
  for (let i = 0; i + 1 < rows; i++) {
    for (let j = 0; j < N; j++) {
      const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j + 1), d = at(i + 1, j);
      if (i === 0) index.push(a, c, d);
      else if (i + 2 === rows) index.push(a, b, c);
      else index.push(a, b, c, a, c, d);
    }
  }
  const normals = vertexNormals(positions, index);
  // Seam columns share positions: give both the summed normal. Poles point straight down and up.
  for (let i = 0; i < rows; i++) {
    const s = at(i, 0) * 3, e = at(i, N) * 3;
    const n = new THREE.Vector3((normals[s] ?? 0) + (normals[e] ?? 0), (normals[s + 1] ?? 0) + (normals[e + 1] ?? 0), (normals[s + 2] ?? 0) + (normals[e + 2] ?? 0)).normalize();
    n.toArray(normals, s);
    n.toArray(normals, e);
  }
  for (let j = 0; j <= N; j++) {
    normals.set([0, -1, 0], at(0, j) * 3);
    normals.set([0, 1, 0], at(rows - 1, j) * 3);
  }
  return meshOf(positions, [...normals], uvs, null, index);
}

/* Crown leaves: closed, lens-thick leaves with pointed tips, curling outward; a front and a back sheet share the outline. */

interface LeafSpec {
  readonly length: number;
  readonly width: number;
  readonly thickness: number;
  /** Outward curl of the tip. */
  readonly curl: number;
}

type LeafKind = 'centre' | 'inner' | 'outer';

const LEAVES: Readonly<Record<LeafKind, LeafSpec>> = {
  centre: { length: 0.23, width: 0.1, thickness: 0.024, curl: 0.016 },
  inner: { length: 0.21, width: 0.094, thickness: 0.023, curl: 0.024 },
  outer: { length: 0.18, width: 0.084, thickness: 0.022, curl: 0.03 },
};

/** Crown layout: leaf kind, azimuth from the front toward +x and outward tilt from vertical (degrees). */
const CROWN: readonly (readonly [LeafKind, number, number])[] = [
  ['centre', 180, 6], ['centre', 0, 14],
  ['inner', -58, 28], ['inner', 58, 28], ['inner', -125, 30], ['inner', 125, 30],
  ['outer', -92, 60], ['outer', 92, 60], ['outer', -28, 52], ['outer', 28, 52], ['outer', -155, 56], ['outer', 155, 56],
];

/** Height of the leaves' common base, just inside the top of the body, and how far out from the axis each leaf starts. */
const CROWN_BASE = PINEAPPLE.height - 0.024;
const LEAF_OFFSET = 0.004;

const LEAF_BASE = hex('#1c5a00');
const LEAF_MID = hex('#4ca200');
const LEAF_TIP = hex('#70c400');
const LEAF_EDGE = hex('#90d800');

function leafGeometry(spec: LeafSpec, detail: DetailSpec): THREE.BufferGeometry {
  const T = detail.leafRows, S = detail.leafColumns;
  const positions: number[] = [], colors: number[] = [], index: number[] = [];
  const width = (t: number): number => (spec.width / 2) * Math.sin(Math.PI * t ** 0.72) ** 0.8;
  const thick = (t: number): number => (spec.thickness / 2) * Math.sin(Math.PI * t) ** 0.5;
  const curl = (t: number): number => spec.curl * t * t;
  const push = (x: number, y: number, z: number, t: number, s: number): number => {
    positions.push(x, y, z);
    const c = mix(mix(LEAF_BASE, LEAF_MID, smooth(0, 0.45, t)), LEAF_TIP, smooth(0.45, 1, t));
    const edged = mix(c, LEAF_EDGE, 0.55 * smooth(0.6, 1, Math.abs(s)) * smooth(0.1, 0.4, t));
    colors.push(...linear(edged));
    return positions.length / 3 - 1;
  };
  const base = push(0, 0, 0, 0, 0);
  const tip = push(0, spec.length, curl(1), 1, 0);
  // Outline points shared by both sheets, and interior points of each sheet.
  const outline: number[][] = [], front: number[][] = [], back: number[][] = [];
  for (let i = 1; i < T; i++) {
    const t = i / T, w = width(t), y = t * spec.length, c = curl(t);
    outline.push([push(-w, y, c, t, -1), push(w, y, c, t, 1)]);
    const f: number[] = [], k: number[] = [];
    for (let j = 1; j < S; j++) {
      const s = -1 + (2 * j) / S;
      const z = thick(t) * Math.sqrt(1 - s * s);
      f.push(push(s * w, y, c + z, t, s));
      k.push(push(s * w, y, c - z, t, s));
    }
    front.push(f);
    back.push(k);
  }
  const point = (sheet: number[][], i: number, j: number): number => {
    if (i === 0) return base;
    if (i === T) return tip;
    if (j === 0) return outline[i - 1]?.[0] ?? base;
    if (j === S) return outline[i - 1]?.[1] ?? base;
    return sheet[i - 1]?.[j - 1] ?? base;
  };
  for (let i = 0; i < T; i++) {
    for (let j = 0; j < S; j++) {
      for (const [sheet, dir] of [[front, 1], [back, -1]] as const) {
        const a = point(sheet, i, j), b = point(sheet, i, j + 1), c = point(sheet, i + 1, j + 1), d = point(sheet, i + 1, j);
        const tris = i === 0 ? [[a, c, d]] : i === T - 1 ? [[a, b, c]] : [[a, b, c], [a, c, d]];
        for (const [p, q, r] of tris) index.push(...(dir === 1 ? [p ?? base, q ?? base, r ?? base] : [p ?? base, r ?? base, q ?? base]));
      }
    }
  }
  return meshOf(positions, [...vertexNormals(positions, index)], null, colors, index);
}

/* ---------------------------------------------------------------------------------------------
 * Plate: a plain cream plate with a foot ring, a flat floor and a low rounded rim.
 * ------------------------------------------------------------------------------------------- */

/** Height of the plate's flat floor, where the fruit stand, and the radius the floor is flat to. */
const PLATE_FLOOR = 0.026;
const PLATE_FLAT = 0.32;

/** (radius, height) of the underside, from the centre out over the foot ring that stands on y = 0. */
const PLATE_UNDERSIDE: readonly Point2[] = [[0, 0.004], [0.255, 0.004], [0.266, 0.001], [0.278, 0], [0.292, 0]];

/** (radius, height) from the foot ring's outer edge up the underside, over the rounded rim and down to the floor. */
const PLATE_RIM: readonly Point2[] = [
  [0.292, 0], [0.31, 0.006], [0.36, 0.017], [0.4, 0.027], [0.421, 0.035], [0.43, 0.042], [0.431, 0.047], [0.424, 0.0515],
  [0.412, 0.053], [0.395, 0.0505], [0.372, 0.044], [0.35, 0.0362], [0.332, 0.0292], [PLATE_FLAT, PLATE_FLOOR],
];

const plateProfile = (samples: number): THREE.Vector2[] => [
  ...PLATE_UNDERSIDE.map(([r, y]) => new THREE.Vector2(r, y)),
  ...smoothProfile(PLATE_RIM, samples).slice(1),
  new THREE.Vector2(0.14, PLATE_FLOOR),
  new THREE.Vector2(0, PLATE_FLOOR),
];

/* ---------------------------------------------------------------------------------------------
 * Layout: where each of the card's two fruits stands on the plate.
 * ------------------------------------------------------------------------------------------- */

/** Fruit sink this far into the plate floor at their contact point, so they never look as if they float. */
const SINK = 0.0015;

const DEG = Math.PI / 180;

/** A wedge leaning in from one side: inner end raised by `tilt`, face turned toward the middle by `yaw`. */
interface WedgePose {
  readonly z: number;
  readonly yaw: number;
  readonly tilt: number;
}

/** Two wedges side by side, their inner ends `gap` apart; one wedge behind a pineapple. */
const PAIRED: WedgePose & { readonly gap: number } = { z: -0.02, yaw: 16 * DEG, tilt: 10 * DEG, gap: 0.03 };
const BEHIND: WedgePose & { readonly x: number } = { x: 0.265, z: -0.085, yaw: 20 * DEG, tilt: 21 * DEG };

/** The pineapple in front, offset to the side away from its wedge; two pineapples stand side by side, smaller. */
const PINEAPPLE_FRONT = { x: 0.12, z: 0.07 } as const;
const PINEAPPLE_PAIR = { x: 0.186, z: 0.02, yaw: 9 * DEG, scale: 0.88 } as const;

type Placement =
  | { readonly kind: WedgeKind; readonly side: Side; readonly x: number; readonly pose: WedgePose }
  | { readonly kind: 'pineapple'; readonly x: number; readonly z: number; readonly yaw: number; readonly scale: number };

/** A wedge at the back on its home side, the pineapple in front, offset the other way. */
function besidePineapple(kind: WedgeKind): readonly Placement[] {
  const side = HOME_SIDE[kind];
  return [
    { kind, side, x: side * BEHIND.x, pose: BEHIND },
    { kind: 'pineapple', x: -side * PINEAPPLE_FRONT.x, z: PINEAPPLE_FRONT.z, yaw: 0, scale: 1 },
  ];
}

/** Two wedges leaning toward each other: a mixed pair on their home sides, a same-fruit pair on both sides. */
function wedgePair(a: WedgeKind, b: WedgeKind): readonly Placement[] {
  const sides: readonly (readonly [WedgeKind, Side])[] = a === b ? [[a, -1], [b, 1]] : [['watermelon', -1], ['orange', 1]];
  return sides.map(([kind, side]) => {
    const reach = WEDGES[kind].radius * Math.cos(PAIRED.tilt) * Math.cos(PAIRED.yaw);
    return { kind, side, x: side * (PAIRED.gap / 2 + reach), pose: PAIRED };
  });
}

function placements([a, b]: FruitPair): readonly Placement[] {
  if (a === 'pineapple') {
    if (b !== 'pineapple') return besidePineapple(b);
    return ([-1, 1] as const).map((side) => ({ kind: 'pineapple', x: side * PINEAPPLE_PAIR.x, z: -side * PINEAPPLE_PAIR.z, yaw: -side * PINEAPPLE_PAIR.yaw, scale: PINEAPPLE_PAIR.scale }));
  }
  return b === 'pineapple' ? besidePineapple(a) : wedgePair(a, b);
}

/** The card's two fruit icons for a variant; missing or unknown variants show the rulebook card's watermelon and orange. */
const pairOf = (variant: number | undefined): FruitPair => FRUIT_CARD_ICONS.find((_, i) => i === variant) ?? ['watermelon', 'orange'];

/* ---------------------------------------------------------------------------------------------
 * Materials (cache keys carry the dish name).
 * ------------------------------------------------------------------------------------------- */

const clamped = (texture: THREE.Texture): THREE.Texture => {
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
};

const wedgeMaterial = (kind: WedgeKind): THREE.MeshPhysicalMaterial =>
  cached(`fruit-${kind}`, () => new THREE.MeshPhysicalMaterial({
    map: clamped(wedgeTexture(kind)), roughness: kind === 'watermelon' ? 0.42 : 0.48, clearcoat: 0.3, clearcoatRoughness: 0.4,
    specularIntensity: 0.4, envMapIntensity: 0.45,
  }));

const pineappleMaterial = (): THREE.MeshPhysicalMaterial =>
  cached('fruit-pineapple', () => {
    const map = pineappleTexture();
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.ClampToEdgeWrapping;
    const bumpMap = pineappleBump();
    bumpMap.wrapS = THREE.RepeatWrapping;
    bumpMap.wrapT = THREE.ClampToEdgeWrapping;
    return new THREE.MeshPhysicalMaterial({ map, bumpMap, bumpScale: 2.2, roughness: 0.55, clearcoat: 0.18, clearcoatRoughness: 0.4, specularIntensity: 0.28, envMapIntensity: 0.38 });
  });

const crownMaterial = (): THREE.MeshPhysicalMaterial =>
  cached('fruit-crown', () => new THREE.MeshPhysicalMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.55, clearcoat: 0.15, clearcoatRoughness: 0.45, specularIntensity: 0.2, envMapIntensity: 0.35 }));

const plateMaterial = (): THREE.MeshPhysicalMaterial =>
  cached('fruit-plate', () => new THREE.MeshPhysicalMaterial({ color: '#f1eda4', roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.12, specularIntensity: 0.5, envMapIntensity: 0.7 }));

/* ---------------------------------------------------------------------------------------------
 * Recipe
 * ------------------------------------------------------------------------------------------- */

interface PineappleParts {
  readonly body: THREE.BufferGeometry;
  readonly leaves: Readonly<Record<LeafKind, THREE.BufferGeometry>>;
}

function addPineapple(b: Builder, parts: PineappleParts, place: Extract<Placement, { kind: 'pineapple' }>): void {
  const g = b.group([place.x, PLATE_FLOOR - SINK, place.z], [0, place.yaw, 0], place.scale);
  b.add(parts.body, pineappleMaterial(), [0, 0, 0], [0, 0, 0], [1, 1, 1], g);
  for (const [kind, azimuth, tilt] of CROWN) {
    const yawed = b.group([0, CROWN_BASE, 0], [0, azimuth * DEG, 0], 1, g);
    b.add(parts.leaves[kind], crownMaterial(), [0, 0, LEAF_OFFSET], [tilt * DEG, 0, 0], [1, 1, 1], yawed);
  }
}

export const fruit: Recipe = (b: Builder, variant) => {
  const detail = DETAIL[b.detail];
  b.add(new THREE.LatheGeometry(plateProfile(detail.plateSamples), detail.plateSegments), plateMaterial());
  let pineapple: PineappleParts | null = null;
  for (const place of placements(pairOf(variant))) {
    if (place.kind === 'pineapple') {
      pineapple ??= {
        body: pineappleBody(detail),
        leaves: { centre: leafGeometry(LEAVES.centre, detail), inner: leafGeometry(LEAVES.inner, detail), outer: leafGeometry(LEAVES.outer, detail) },
      };
      addPineapple(b, pineapple, place);
      continue;
    }
    const spec = WEDGES[place.kind];
    const g = b.group([place.x, PLATE_FLOOR + spec.radius - SINK, place.pose.z], [0, -place.side * place.pose.yaw, 0]);
    const mirrored = place.side !== HOME_SIDE[place.kind];
    b.add(wedgeGeometry(spec, detail, mirrored), wedgeMaterial(place.kind), [0, 0, 0], [0, 0, -place.side * place.pose.tilt], [1, 1, 1], g);
  }
};
