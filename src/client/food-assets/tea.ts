/**
 * Tea, modelled on the Sushi Go Party card art: a tall, gently barrelled yunomi teacup with a broad flat cream lip,
 * filled almost to the top with bright lime green tea. The glaze is pale cream-mint at the top, turns jade below the
 * face, then deep green with darker streaks, and ends in a near-black band above a dark foot ring. A column of small
 * raised glaze dots runs down the left side. The cup is a cheeky face: a round open eye on the left, a "<" wink on the
 * right, a light pink blush and a darker cheek patch with three hatch marks on each side, and a smirk with a red
 * tongue poking out. The card has no variants, so every variant value builds this model.
 */
import * as THREE from 'three';
import { canvasTexture, glaze, noShadow } from '../food-core';
import type { FoodDetail, Recipe } from '../food-core';

/** A profile point (radius, height), or a face point (angle round the cup in degrees, height). */
type Point2 = readonly [number, number];

const DEG = Math.PI / 180;

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

const smooth = (e0: number, e1: number, x: number): number => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/* ---------------------------------------------------------------------------------------------
 * Cup profile. The cup stands on a foot ring; a rounded heel turns out into a gently barrelled
 * wall that rises to a broad flat lip with rounded edges, and the inner wall runs down into the tea.
 * ------------------------------------------------------------------------------------------- */

/** Top of the cup: a broad flat lip with a rounded outer and inner edge. */
const TOP = 0.515;
const LIP = { outer: 0.2332, inner: 0.2112, outerRadius: 0.007, innerRadius: 0.006 } as const;

/** The outer wall runs from the top of the foot ring to where the lip's outer edge starts to round over. */
const FOOT_TOP: Point2 = [0.197, 0.016];
const WALL_BOTTOM = FOOT_TOP[1];
const WALL_TOP = TOP - LIP.outerRadius;

const UNDERSIDE: readonly Point2[] = [[0, 0.008], [0.158, 0.008]];

const FOOT: readonly Point2[] = [[0.158, 0.008], [0.161, 0.004], [0.166, 0.0005], [0.17, 0], [0.188, 0], [0.193, 0.002], [0.196, 0.007], FOOT_TOP];

/** Outer wall control points, from the top of the foot ring round the heel to the start of the lip. */
const WALL: readonly Point2[] = [
  FOOT_TOP, [0.211, 0.018], [0.223, 0.023], [0.2305, 0.031], [0.2348, 0.043], [0.237, 0.06], [0.2381, 0.09],
  [0.2386, 0.13], [0.2388, 0.18], [0.2384, 0.23], [0.2376, 0.27], [0.2362, 0.31], [0.235, 0.35], [0.2337, 0.4],
  [0.233, 0.45], [0.2331, 0.48], [LIP.outer, WALL_TOP],
];

const INNER: readonly Point2[] = [[LIP.inner, TOP - LIP.innerRadius], [0.2098, 0.495], [0.2078, 0.475], [0.2055, 0.455], [0.203, 0.435]];

/**
 * Tea surface height, and the radius its polygon edge must clear everywhere, including the middle of each edge
 * chord: a little past the inner wall at the top of the meniscus (0.2065), so the tea meets the wall without a gap.
 */
const TEA_Y = 0.461;
const TEA_R = 0.2072;

/** Texture rows run along the profile: underside, foot ring, outer wall, lip, then inner wall. */
const V = { underside: 0, foot: 0.015, wall: 0.05, lip: 0.92, inner: 0.96, end: 1 } as const;

/** Texture row of a height on the outer wall. */
const wallV = (y: number): number => V.wall + ((V.lip - V.wall) * (y - WALL_BOTTOM)) / (WALL_TOP - WALL_BOTTOM);

const wallCurve = (): THREE.CatmullRomCurve3 =>
  new THREE.CatmullRomCurve3(WALL.map(([r, y]) => new THREE.Vector3(r, y, 0)), false, 'centripetal');

interface WallTable {
  readonly y: Float64Array;
  readonly r: Float64Array;
}

let wallTable: WallTable | null = null;

/** The wall radius sampled densely by height. Built on first use; it holds plain numbers, not GPU resources. */
function wall(): WallTable {
  if (wallTable) return wallTable;
  const points = wallCurve().getPoints(400);
  wallTable = { y: Float64Array.from(points, (p) => p.y), r: Float64Array.from(points, (p) => p.x) };
  return wallTable;
}

/** Outer wall radius at a height, held constant beyond the wall's ends. */
function wallRadius(y: number): number {
  const table = wall();
  const last = table.y.length - 1;
  if (y <= (table.y[0] ?? 0)) return table.r[0] ?? 0;
  if (y >= (table.y[last] ?? 0)) return table.r[last] ?? 0;
  let lo = 0, hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((table.y[mid] ?? 0) <= y) lo = mid;
    else hi = mid;
  }
  const y0 = table.y[lo] ?? 0, y1 = table.y[hi] ?? 1;
  return THREE.MathUtils.lerp(table.r[lo] ?? 0, table.r[hi] ?? 0, (y - y0) / (y1 - y0));
}

/** Point on the outer wall at angle `theta` (0 at the front, toward +x) and height `y`, lifted along the wall normal. */
function onWall(theta: number, y: number, lift: number, out: THREE.Vector3): THREE.Vector3 {
  const e = 0.002;
  const slope = (wallRadius(y + e) - wallRadius(y - e)) / (2 * e);
  const k = lift / Math.hypot(1, slope);
  const r = wallRadius(y) + k;
  return out.set(r * Math.sin(theta), y - slope * k, r * Math.cos(theta));
}

/* ---------------------------------------------------------------------------------------------
 * Surface of revolution with per-run normals and texture coordinates. Runs meet at hard edges;
 * inside a run the normals follow the profile. The seam is at the back, so u = 0.5 is the front.
 * ------------------------------------------------------------------------------------------- */

interface Row {
  readonly r: number;
  readonly y: number;
  readonly nr: number;
  readonly ny: number;
  readonly v: number;
}

/** Rows of one smooth run. Normals face left of the profile's direction, so a profile running up the outside faces out. */
function runRows(points: readonly Point2[], v: (point: Point2, along: number) => number): Row[] {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    const [r0, y0] = points[i - 1] ?? [0, 0], [r1, y1] = points[i] ?? [0, 0];
    lengths.push((lengths[i - 1] ?? 0) + Math.hypot(r1 - r0, y1 - y0));
  }
  const total = lengths[lengths.length - 1] || 1;
  return points.map((point, i) => {
    const [r, y] = point;
    const [r0, y0] = points[Math.max(0, i - 1)] ?? point;
    const [r1, y1] = points[Math.min(points.length - 1, i + 1)] ?? point;
    const dr = r1 - r0, dy = y1 - y0;
    const length = Math.hypot(dr, dy) || 1;
    return { r, y, nr: dy / length, ny: -dr / length, v: v(point, (lengths[i] ?? 0) / total) };
  });
}

const spanV = (v0: number, v1: number) => (_: Point2, along: number): number => THREE.MathUtils.lerp(v0, v1, along);

function cupRows(spec: DetailSpec): Row[] {
  const wallPoints: Point2[] = wallCurve().getSpacedPoints(spec.wallRows).map((p) => [p.x, p.y]);
  const edgeSteps = spec.lipSteps;
  const lip: Point2[] = [];
  const corner = (r: number, radius: number, from: number): void => {
    for (let k = 0; k <= edgeSteps; k++) {
      const a = from + (k / edgeSteps) * (Math.PI / 2);
      lip.push([r + radius * Math.cos(a), TOP - radius + radius * Math.sin(a)]);
    }
  };
  corner(LIP.outer - LIP.outerRadius, LIP.outerRadius, 0);
  corner(LIP.inner + LIP.innerRadius, LIP.innerRadius, Math.PI / 2);
  return [
    ...runRows(UNDERSIDE, spanV(V.underside, V.foot)),
    ...runRows(FOOT, spanV(V.foot, V.wall)),
    ...runRows(wallPoints, ([, y]) => wallV(y)),
    ...runRows(lip, spanV(V.lip, V.inner)),
    ...runRows(INNER, spanV(V.inner, V.end)),
  ];
}

function revolve(rows: readonly Row[], segments: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const theta = Math.PI + u * Math.PI * 2;
    const s = Math.sin(theta), c = Math.cos(theta);
    for (const row of rows) {
      positions.push(row.r * s, row.y, row.r * c);
      normals.push(row.nr * s, row.ny, row.nr * c);
      uvs.push(u, row.v);
    }
  }
  const n = rows.length;
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < n - 1; j++) {
      const a = i * n + j, b = a + n, d = a + 1, c = b + 1;
      index.push(a, b, d, c, d, b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  return geometry;
}

/* ---------------------------------------------------------------------------------------------
 * Face and glaze dots, laid on the outer wall. Positions were measured on the card's front view
 * (seen from about 30 degrees above) and mapped onto the wall, so they read as on the card from
 * the raised card and table views. The viewer's left is -x.
 * ------------------------------------------------------------------------------------------- */

/** Arc positions on the face are measured at this radius. */
const ARC_R = 0.235;

const arc = (degrees: number): number => degrees * DEG * ARC_R;

/** A raised line: a tube whose cross-section is an ellipse, sunk halfway into the surface under it, with round ends. */
interface Stroke {
  readonly path: readonly Point2[];
  readonly width: number;
  readonly height: number;
}

/** A raised bead whose outline is two half superellipses: exponent 2 is round, larger is squarer. */
interface Dome {
  readonly at: Point2;
  /** Half width along the wall and half height. */
  readonly rx: number;
  readonly ry: number;
  readonly height: number;
  readonly upper: number;
  readonly lower: number;
}

const OPEN_EYE: Dome = { at: [-31.5, 0.4], rx: 0.0275, ry: 0.0295, height: 0.0055, upper: 2, lower: 2 };

const TONGUE: Dome = { at: [2, 0.3365], rx: 0.032, ry: 0.0295, height: 0.0085, upper: 4, lower: 2.2 };

/** Wink arms meet at the inner point; the card draws it from above, so the lower arm drops more than the upper one rises. */
const WINK: readonly Stroke[] = [
  { path: [[19.5, 0.409], [29, 0.4115], [38.5, 0.4135]], width: 0.0125, height: 0.0032 },
  { path: [[19.5, 0.409], [29, 0.386], [38, 0.36]], width: 0.0125, height: 0.0032 },
];

/** A smirk: flat on the left, rising on the right. */
const MOUTH: Stroke = { path: [[-10.5, 0.3635], [-4, 0.3625], [4, 0.364], [8.2, 0.3725], [12, 0.384]], width: 0.011, height: 0.003 };

const TONGUE_LINE: Stroke = { path: [[3.4, 0.3615], [3.1, 0.341], [2.7, 0.3235]], width: 0.0055, height: 0.0014 };

/**
 * Three short vertical hatch marks on each cheek patch. They are raised strokes on high detail and are also painted
 * in the glaze, a quarter narrower, so the strokes hide the paint and low detail, which skips the strokes, keeps them.
 */
const HATCH = { angles: [-47, -41, -35, 35, 41, 47], top: 0.336, bottom: 0.307, width: 0.011, painted: 0.75 } as const;
const HATCHES: readonly Stroke[] = HATCH.angles.map((a): Stroke => ({
  path: [[a, HATCH.top], [a, HATCH.bottom]],
  width: HATCH.width,
  height: 0.0028,
}));

/** Painted cheek patches under the hatches, and the light blush above and outside them. */
const CHEEK = { angle: 41, y: 0.3215, rx: 0.045, ry: 0.021 } as const;
const BLUSH = { angle: 49, y: 0.351, rx: 0.021, ry: 0.0125 } as const;

/** Raised glaze dots in one column down the viewer's left side, as on the card. */
const DOT_ANGLE = -60;
const DOT_HEIGHTS: readonly number[] = [0.37, 0.329, 0.288, 0.247, 0.206, 0.165, 0.124, 0.083];
const DOTS: readonly Dome[] = DOT_HEIGHTS.map((y) => ({ at: [DOT_ANGLE, y], rx: 0.0085, ry: 0.0085, height: 0.0032, upper: 2, lower: 2 }));

/** Radius of a dome's outline at angle `phi` in its unit frame. */
function outline(dome: Dome, phi: number): number {
  const n = Math.sin(phi) >= 0 ? dome.upper : dome.lower;
  return (Math.abs(Math.cos(phi)) ** n + Math.abs(Math.sin(phi)) ** n) ** (-1 / n);
}

/** Lift of a dome's surface at fraction `t` of the way from its centre to its outline; its outline sinks by `sink`. */
const domeLift = (dome: Dome, t: number, sink: number): number => (dome.height + sink) * Math.sqrt(Math.max(0, 1 - t * t)) - sink;

/** Height of the tongue above the wall at an arc position and height, or 0 off the tongue. */
function tongueTop(s: number, y: number, sink: number): number {
  const nx = (s - arc(TONGUE.at[0])) / TONGUE.rx, ny = (y - TONGUE.at[1]) / TONGUE.ry;
  const t = Math.hypot(nx, ny) / outline(TONGUE, Math.atan2(ny, nx));
  return t >= 1 ? 0 : Math.max(0, domeLift(TONGUE, t, sink));
}

/** All strokes of one material in one geometry. `base` lifts them onto a raised surface, such as the tongue. */
function strokesGeometry(strokes: readonly Stroke[], spec: DetailSpec, base: (s: number, y: number) => number): THREE.BufferGeometry {
  const { around, step, minSamples } = spec.stroke;
  const positions: number[] = [];
  const index: number[] = [];
  const point = new THREE.Vector3();
  for (const stroke of strokes) {
    const curve = new THREE.SplineCurve(stroke.path.map(([a, y]) => new THREE.Vector2(arc(a), y)));
    const length = curve.getLength();
    const samples = Math.max(minSamples, Math.ceil(length / step));
    const cap = Math.min(0.5, stroke.width / 2 / length);
    const first = positions.length / 3;
    for (let i = 0; i <= samples; i++) {
      // Samples bunch up toward both ends, so the round caps keep their shape.
      const t = (1 - Math.cos((i / samples) * Math.PI)) / 2;
      const centre = curve.getPointAt(t), tangent = curve.getTangentAt(t);
      const e = Math.max(0, cap - t, t - (1 - cap)) / cap;
      const k = Math.sqrt(Math.max(0, 1 - e * e));
      for (let j = 0; j < around; j++) {
        const phi = (j / around) * Math.PI * 2;
        // Across the stroke toward its right-hand side, as seen from outside the cup.
        const across = (stroke.width / 2) * k * Math.cos(phi);
        const s = centre.x + tangent.y * across, y = centre.y - tangent.x * across;
        onWall(s / ARC_R, y, base(s, y) - spec.sink + stroke.height * k * Math.sin(phi), point);
        positions.push(point.x, point.y, point.z);
      }
    }
    for (let i = 0; i < samples; i++) {
      for (let j = 0; j < around; j++) {
        const a = first + i * around + j, b = a + around;
        const a1 = first + i * around + ((j + 1) % around), b1 = a1 + around;
        index.push(a, b, a1, b, b1, a1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

interface DomeOptions {
  readonly tessellation: Tessellation;
  readonly sink: number;
  /** Give each vertex the cup texture's coordinates under it, so the domes can share the cup's glaze. */
  readonly mapped: boolean;
}

/** All domes of one material in one geometry. */
function domesGeometry(domes: readonly Dome[], { tessellation: { rings, around }, sink, mapped }: DomeOptions): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  const point = new THREE.Vector3();
  const vertex = (dome: Dome, t: number, phi: number): void => {
    const rho = t * outline(dome, phi);
    const theta = (arc(dome.at[0]) + dome.rx * rho * Math.cos(phi)) / ARC_R, y = dome.at[1] + dome.ry * rho * Math.sin(phi);
    onWall(theta, y, domeLift(dome, t, sink), point);
    positions.push(point.x, point.y, point.z);
    if (mapped) uvs.push(theta / (Math.PI * 2) + 0.5, wallV(y));
  };
  for (const dome of domes) {
    const centre = positions.length / 3;
    vertex(dome, 0, 0);
    for (let k = 1; k <= rings; k++) {
      // Rings bunch up toward the outline, where the bead turns down into the wall.
      const t = Math.sin((k / rings) * (Math.PI / 2));
      for (let j = 0; j < around; j++) vertex(dome, t, (j / around) * Math.PI * 2);
    }
    const at = (k: number, j: number): number => centre + 1 + (k - 1) * around + (j % around);
    for (let j = 0; j < around; j++) index.push(centre, at(1, j), at(1, j + 1));
    for (let k = 1; k < rings; k++) {
      for (let j = 0; j < around; j++) index.push(at(k, j), at(k + 1, j), at(k + 1, j + 1), at(k, j), at(k + 1, j + 1), at(k, j + 1));
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (mapped) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/* ---------------------------------------------------------------------------------------------
 * Glaze texture, painted once. The card's colours: cream on the lip, pale cream-mint round the
 * face, jade under it, then deep green with darker streaks rising from a near-black band, and a
 * dark green foot ring. The cheek patches, the blush, the hatch marks and a lighter spot under each glaze dot
 * are painted.
 * ------------------------------------------------------------------------------------------- */

const TEX_W = 1024, TEX_H = 512;

/** Height on the outer wall and the colour there, from the top of the foot ring to the lip. */
const GLAZE: readonly (readonly [number, string])[] = [
  [WALL_BOTTOM, '#08200f'], [0.04, '#020c06'], [0.1, '#010804'], [0.135, '#04321a'], [0.17, '#094d29'],
  [0.215, '#0c592f'], [0.25, '#1e6f42'], [0.272, '#338454'], [0.29, '#529b69'], [0.304, '#7aba83'],
  [0.324, '#93d38b'], [0.4, '#98da8f'], [0.47, '#a9e299'], [WALL_TOP, '#b7e8a4'],
];

/** Seeded generator for the painted streaks and speckles, so the texture is the same on every run. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const texX = (theta: number): number => ((((theta / (Math.PI * 2) + 0.5) % 1) + 1) % 1) * TEX_W;
const texY = (v: number): number => (1 - v) * TEX_H;
const wallY = (y: number): number => texY(wallV(y));
const pxPerArc = (y: number): number => TEX_W / (Math.PI * 2 * wallRadius(y));
const PX_PER_HEIGHT = ((V.lip - V.wall) * TEX_H) / (WALL_TOP - WALL_BOTTOM);

/** Draw at a texture x and again one texture width either side, so shapes that cross the back seam wrap round. */
function wrapped(ctx: CanvasRenderingContext2D, x: number, draw: (x: number) => void): void {
  for (const shift of [-TEX_W, 0, TEX_W]) {
    if (x + shift > -64 && x + shift < TEX_W + 64) {
      ctx.save();
      draw(x + shift);
      ctx.restore();
    }
  }
}

/** A soft-edged ellipse painted on the wall. */
interface Blot {
  /** Angle round the cup in degrees and height. */
  readonly angle: number;
  readonly y: number;
  /** Half width along the wall and half height, in model units. */
  readonly rx: number;
  readonly ry: number;
  /** A six-digit hex colour. */
  readonly color: string;
  readonly alpha: number;
  /** Fraction of the radius painted solid before the edge fades out. */
  readonly hold: number;
}

function softEllipse(ctx: CanvasRenderingContext2D, { angle, y, rx, ry, color, alpha, hold }: Blot): void {
  wrapped(ctx, texX(angle * DEG), (x) => {
    ctx.translate(x, wallY(y));
    ctx.scale(rx * pxPerArc(y), ry * PX_PER_HEIGHT);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, color);
    g.addColorStop(hold, color);
    g.addColorStop(1, `${color}00`);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
  });
}

function paintCup(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const random = seeded(0x7ea);
  const band = (v0: number, v1: number, stops: readonly string[]): void => {
    const g = ctx.createLinearGradient(0, texY(v0), 0, texY(v1));
    stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
    ctx.fillStyle = g;
    ctx.fillRect(0, texY(v1), w, texY(v0) - texY(v1));
  };
  ctx.fillStyle = '#03100a';
  ctx.fillRect(0, 0, w, h);
  band(V.underside, V.foot, ['#0a2015', '#0c2618']);
  band(V.foot, V.wall, ['#0c2618', '#1b4a31', '#1f5236', '#0f2c1b']);
  const glazeGradient = ctx.createLinearGradient(0, wallY(WALL_BOTTOM), 0, wallY(WALL_TOP));
  for (const [y, c] of GLAZE) glazeGradient.addColorStop((y - WALL_BOTTOM) / (WALL_TOP - WALL_BOTTOM), c);
  ctx.fillStyle = glazeGradient;
  ctx.fillRect(0, wallY(WALL_TOP), w, wallY(WALL_BOTTOM) - wallY(WALL_TOP));
  band(V.lip, V.inner, ['#b7e8a4', '#cdeebb', '#d8f2c6', '#c9ebb4', '#ade09a']);
  band(V.inner, V.end, ['#a9cf98', '#5f8a62', '#173a24', '#06170d', '#03100a']);

  // The near-black band's top edge rises and falls in soft dark clouds. Above it the green is mottled, with thin
  // darker reeds rising from the band, as on the card.
  for (let i = 0; i < 90; i++) {
    const angle = random() * 360, y = 0.112 + random() * 0.022, rx = 0.015 + random() * 0.03, ry = 0.012 + random() * 0.018;
    softEllipse(ctx, { angle, y, rx, ry, color: '#021009', alpha: 0.6, hold: 0.35 });
  }
  for (let i = 0; i < 150; i++) {
    const angle = random() * 360, y = 0.14 + random() * 0.14, rx = 0.008 + random() * 0.022, ry = 0.012 + random() * 0.03;
    const color = random() > 0.45 ? '#08462a' : '#5aa878';
    softEllipse(ctx, { angle, y, rx, ry, color, alpha: 0.12 + random() * 0.14, hold: 0.2 });
  }
  ctx.lineCap = 'round';
  for (let i = 0; i < 80; i++) {
    const theta = random() * Math.PI * 2, y0 = 0.1, y1 = 0.17 + random() * 0.1;
    const lean = (random() - 0.5) * 0.05, bow = (random() - 0.5) * 0.02, width = 1.2 + random() * 1.6, alpha = 0.25 + random() * 0.3;
    const scale = pxPerArc((y0 + y1) / 2);
    wrapped(ctx, texX(theta), (x) => {
      const g = ctx.createLinearGradient(0, wallY(y0), 0, wallY(y1));
      g.addColorStop(0, '#04341800');
      g.addColorStop(0.3, '#043418');
      g.addColorStop(0.6, '#043418');
      g.addColorStop(1, '#04341800');
      ctx.strokeStyle = g;
      ctx.lineWidth = width;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.moveTo(x, wallY(y0));
      ctx.quadraticCurveTo(x + (lean / 2 + bow) * scale, wallY((y0 + y1) / 2), x + lean * scale, wallY(y1));
      ctx.stroke();
    });
  }

  // Fine speckle in the glaze.
  for (let i = 0; i < 1600; i++) {
    const y = WALL_BOTTOM + random() * (WALL_TOP - WALL_BOTTOM);
    // Light flecks only on the lighter glaze; on the near-black band they would read as stars.
    const light = random() > 0.4 && y > 0.15;
    ctx.globalAlpha = light ? 0.05 + random() * 0.07 : 0.04 + random() * 0.06;
    ctx.fillStyle = light ? '#ffffff' : '#123d24';
    ctx.beginPath();
    ctx.arc(random() * w, wallY(y), 0.6 + random() * 1.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Each glaze dot is a lighter green than the glaze round it: pale on the cream, bright jade on the green.
  const dotColor = new THREE.Color();
  const dotLow = new THREE.Color('#58c08f'), dotHigh = new THREE.Color('#c0e9bd');
  for (const dot of DOTS) {
    dotColor.copy(dotLow).lerp(dotHigh, smooth(0.27, 0.33, dot.at[1]));
    const [angle, y] = dot.at;
    softEllipse(ctx, { angle, y, rx: dot.rx * 1.15, ry: dot.ry * 1.15, color: `#${dotColor.getHexString()}`, alpha: 0.9, hold: 0.75 });
  }

  for (const side of [-1, 1]) {
    softEllipse(ctx, { ...CHEEK, angle: side * CHEEK.angle, color: '#8a4f4e', alpha: 0.85, hold: 0.6 });
    softEllipse(ctx, { ...BLUSH, angle: side * BLUSH.angle, color: '#ffb4bd', alpha: 1, hold: 0.6 });
  }

  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#2a0304';
  ctx.lineCap = 'round';
  ctx.lineWidth = HATCH.width * HATCH.painted * pxPerArc((HATCH.top + HATCH.bottom) / 2);
  for (const angle of HATCH.angles) {
    const x = texX(angle * DEG);
    ctx.beginPath();
    ctx.moveTo(x, wallY(HATCH.top));
    ctx.lineTo(x, wallY(HATCH.bottom));
    ctx.stroke();
  }
}

const cupTexture = (): THREE.Texture => canvasTexture('tex:tea-cup', TEX_W, TEX_H, paintCup);

/**
 * Finish of the glaze along the profile: red is the clearcoat and green the roughness. The near-black foot and the
 * inside are rougher, with little clearcoat, so they stay dark instead of mirroring the room at grazing angles.
 */
function paintFinish(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const finish = (clearcoat: number, roughness: number): string => `rgb(${Math.round(clearcoat * 255)}, ${Math.round(roughness * 255)}, 0)`;
  const glossy = finish(0.9, 0.3), satin = finish(0.12, 0.55), inside = finish(0.3, 0.45);
  const g = ctx.createLinearGradient(0, h, 0, 0);
  const stop = (v: number, color: string): void => g.addColorStop(v, color);
  stop(V.underside, satin);
  stop(wallV(0.12), satin);
  stop(wallV(0.18), glossy);
  stop(V.inner, glossy);
  stop(V.inner + 0.012, inside);
  stop(V.end, inside);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

const finishTexture = (): THREE.Texture => canvasTexture('tex:tea-cup-finish', 4, 256, paintFinish, false);

/* ---------------------------------------------------------------------------------------------
 * Tea: a disc of rings with a slight meniscus at the wall, bright lime in the middle and darker
 * green toward the wall.
 * ------------------------------------------------------------------------------------------- */

const TEA_COLORS = {
  centre: new THREE.Color('#4c9a00'),
  mid: new THREE.Color('#3b8000'),
  edge: new THREE.Color('#245c00'),
  meniscus: new THREE.Color('#133400'),
} as const;

function teaGeometry({ rings, segments }: DetailSpec['tea']): THREE.BufferGeometry {
  // Vertices sit far enough out that the chords between them still reach TEA_R.
  const edge = TEA_R / Math.cos(Math.PI / segments);
  const positions: number[] = [0, TEA_Y, 0];
  const colors: number[] = [];
  const index: number[] = [];
  const color = new THREE.Color();
  const tint = (t: number): void => {
    color.copy(TEA_COLORS.centre).lerp(TEA_COLORS.mid, smooth(0.25, 0.75, t)).lerp(TEA_COLORS.edge, smooth(0.75, 0.95, t));
    color.lerp(TEA_COLORS.meniscus, smooth(0.95, 1, t)).toArray(colors, colors.length);
  };
  tint(0);
  for (let i = 1; i <= rings; i++) {
    const t = 1 - (1 - i / rings) ** 1.6;
    const lift = 0.003 * smooth(0.9, 1, t) ** 2;
    for (let j = 0; j < segments; j++) {
      const a = (j / segments) * Math.PI * 2;
      positions.push(edge * t * Math.sin(a), TEA_Y + lift, edge * t * Math.cos(a));
      tint(t);
    }
  }
  const at = (ring: number, j: number): number => 1 + (ring - 1) * segments + (j % segments);
  for (let j = 0; j < segments; j++) index.push(0, at(1, j), at(1, j + 1));
  for (let i = 1; i < rings; i++) {
    for (let j = 0; j < segments; j++) index.push(at(i, j), at(i + 1, j), at(i, j + 1), at(i, j + 1), at(i + 1, j), at(i + 1, j + 1));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/* ---------------------------------------------------------------------------------------------
 * Materials. Every key carries the dish name.
 * ------------------------------------------------------------------------------------------- */

const cupMaterial = (): THREE.MeshPhysicalMaterial =>
  glaze('tea-cup', '#ffffff', { map: cupTexture(), roughness: 1, roughnessMap: finishTexture(), clearcoat: 1, clearcoatMap: finishTexture(), clearcoatRoughness: 0.1 });

const brewMaterial = (): THREE.MeshPhysicalMaterial =>
  noShadow(glaze('tea-brew', '#ffffff', { vertexColors: true, roughness: 0.12, specularIntensity: 0.35, clearcoat: 0.1, clearcoatRoughness: 0.05 }));

const inkMaterial = (): THREE.MeshPhysicalMaterial => noShadow(glaze('tea-ink', '#3d0405', { roughness: 0.25, clearcoat: 0.8 }));

const tongueMaterial = (): THREE.MeshPhysicalMaterial =>
  noShadow(glaze('tea-tongue', '#f2330f', { roughness: 0.38, clearcoat: 0.5, emissive: '#6a0c00', emissiveIntensity: 0.35 }));

/* ---------------------------------------------------------------------------------------------
 * Detail levels. Low detail is for far opponent plates and the seat cups: a coarser cup, and the
 * glaze dots and hatch marks stay painted in the glaze without their raised beads and strokes.
 * ------------------------------------------------------------------------------------------- */

/** Rings from a dome's centre to its outline, and vertices round each ring. */
interface Tessellation {
  readonly rings: number;
  readonly around: number;
}

interface DetailSpec {
  /** Segments round the cup, rows up its outer wall, and steps round each rounded edge of the lip. */
  readonly segments: number;
  readonly wallRows: number;
  readonly lipSteps: number;
  readonly tea: { readonly rings: number; readonly segments: number };
  /** Vertices round a stroke's cross-section, the longest step along it, and the fewest samples along a stroke. */
  readonly stroke: { readonly around: number; readonly step: number; readonly minSamples: number };
  readonly bead: Tessellation;
  /** Tessellation of the raised glaze dots, or null to leave them painted only. */
  readonly dots: Tessellation | null;
  /** Raise the hatch marks as strokes over their paint. */
  readonly hatches: boolean;
  /**
   * Depth the edges of strokes and domes sink below the true wall. It is more than the cup's facets cut inside the
   * true wall between segments, so no edge stands proud of the faceted surface.
   */
  readonly sink: number;
}

const DETAIL: Readonly<Record<FoodDetail, DetailSpec>> = {
  high: {
    segments: 96, wallRows: 36, lipSteps: 6, tea: { rings: 10, segments: 80 }, stroke: { around: 10, step: 0.003, minSamples: 12 },
    bead: { rings: 6, around: 28 }, dots: { rings: 4, around: 16 }, hatches: true, sink: 0.0006,
  },
  low: {
    segments: 40, wallRows: 14, lipSteps: 2, tea: { rings: 4, segments: 32 }, stroke: { around: 6, step: 0.008, minSamples: 6 },
    bead: { rings: 3, around: 14 }, dots: null, hatches: false, sink: 0.0013,
  },
};

export const tea: Recipe = (b) => {
  const spec = DETAIL[b.detail];
  b.add(revolve(cupRows(spec), spec.segments), cupMaterial());
  if (spec.dots) b.add(domesGeometry(DOTS, { tessellation: spec.dots, sink: spec.sink, mapped: true }), cupMaterial());
  b.add(teaGeometry(spec.tea), brewMaterial());
  const bead: DomeOptions = { tessellation: spec.bead, sink: spec.sink, mapped: false };
  b.add(domesGeometry([TONGUE], bead), tongueMaterial());
  const strokes = spec.hatches ? [...WINK, MOUTH, TONGUE_LINE, ...HATCHES] : [...WINK, MOUTH, TONGUE_LINE];
  b.add(strokesGeometry(strokes, spec, (s, y) => tongueTop(s, y, spec.sink)), inkMaterial());
  b.add(domesGeometry([OPEN_EYE], bead), inkMaterial());
};
