/**
 * Miso soup, modelled on the Sushi Go Party card art: a tall red lacquer soup bowl with a black inside stands on a
 * wide black lacquer saucer. Brown miso fills it to just under the rim, with three large pale pink tofu cubes and
 * seven bright green scallion chips floating on top. The bowl is a contented old man: closed bar eyes, a pink dot
 * and three dark hatch marks on each darker cheek, long white eyebrows that sweep from under the rim down the
 * sides, and a long white mustache whose tips hang off the belly and rest on the saucer.
 * The card has no variants, so every variant value builds this model.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { glaze, noShadow, noise3, std } from '../food-core';
import type { Builder, Recipe, V3 } from '../food-core';

type Point2 = readonly [number, number];

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

const smooth = (e0: number, e1: number, x: number): number => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

const DEG = Math.PI / 180;

/** World heights of the saucer floor and of the bowl base, which sits a hair into the floor. */
const SAUCER_FLOOR = 0.026;
const BOWL_BASE = 0.025;

/** Broth surface height above the bowl base. */
const BROTH_Y = 0.408;

/* ---------------------------------------------------------------------------------------------
 * Bowl profile. Bowl-local heights start at the bowl base. The outer wall is a spline from the
 * groove above the foot, round the belly and up the gently tapered side to the rounded lip. The
 * wall table maps a height to the wall radius, so the face can be laid exactly on the wall.
 * ------------------------------------------------------------------------------------------- */

/** Outer wall control points (radius, height), from the groove above the foot to the start of the lip. */
const WALL: readonly Point2[] = [
  [0.199, 0.031], [0.214, 0.036], [0.24, 0.047], [0.266, 0.064], [0.287, 0.088], [0.3, 0.113], [0.308, 0.142],
  [0.313, 0.175], [0.318, 0.225], [0.324, 0.285], [0.33, 0.345], [0.335, 0.395], [0.339, 0.43], [0.341, 0.455],
];

/** The lip is a half circle from the outer wall over to the inner wall. */
const LIP = { r: 0.3335, y: 0.455, radius: 0.0075 } as const;

/** Black inner wall from the lip down to just below the broth. */
const INNER: readonly Point2[] = [[LIP.r - LIP.radius, LIP.y], [0.3255, 0.443], [0.3225, 0.428], [0.318, 0.413], [0.311, 0.395]];

/** Broth radius: a little past the inner wall at the broth height, so the broth meets the wall without a gap. */
const BROTH_R = 0.319;

const BOWL_UNDERSIDE: readonly Point2[] = [[0, 0.014], [0.168, 0.014]];

const BOWL_FOOT: readonly Point2[] = [[0.168, 0.014], [0.176, 0.004], [0.186, 0], [0.197, 0], [0.204, 0.005], [0.205, 0.016], [0.203, 0.027], [0.199, 0.031]];

const SAUCER_UNDERSIDE: readonly Point2[] = [[0, 0.008], [0.282, 0.008]];

const SAUCER_FOOT: readonly Point2[] = [[0.282, 0.008], [0.288, 0.002], [0.295, 0], [0.316, 0], [0.323, 0.003]];

/** Saucer from the outer underside, round the edge and over the low rim, down to the flat floor. */
const SAUCER_TOP: readonly Point2[] = [
  [0.323, 0.003], [0.38, 0.012], [0.424, 0.02], [0.435, 0.026], [0.438, 0.034], [0.434, 0.041], [0.426, 0.0435],
  [0.415, 0.041], [0.39, 0.034], [0.36, 0.0285], [0.33, SAUCER_FLOOR + 0.0005], [0.28, SAUCER_FLOOR], [0, SAUCER_FLOOR],
];

/** Height of the saucer's upper surface at a radius inside its rim. */
function saucerHeight(r: number): number {
  const crest = SAUCER_TOP.reduce((best, p, i) => (p[1] > (SAUCER_TOP[best]?.[1] ?? 0) ? i : best), 0);
  for (let i = crest; i + 1 < SAUCER_TOP.length; i++) {
    const [r0, y0] = SAUCER_TOP[i] ?? [0, 0], [r1, y1] = SAUCER_TOP[i + 1] ?? [0, 0];
    if (r <= r0 && r >= r1) return THREE.MathUtils.lerp(y0, y1, (r0 - r) / (r0 - r1));
  }
  return SAUCER_FLOOR;
}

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
  const points = wallCurve().getPoints(480);
  wallTable = { y: Float64Array.from(points, (p) => p.y), r: Float64Array.from(points, (p) => p.x) };
  return wallTable;
}

/** Outer wall radius at a bowl-local height, held constant beyond the wall's ends. */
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

/** Outward unit normal of the outer wall at angle `theta` (0 at the front, toward +x) and height `y`. */
function wallNormal(theta: number, y: number, out: THREE.Vector3): THREE.Vector3 {
  const e = 0.002;
  const slope = (wallRadius(y + e) - wallRadius(y - e)) / (2 * e);
  return out.set(Math.sin(theta), -slope, Math.cos(theta)).normalize();
}

/** Point on the outer wall at angle `theta` and height `y`. */
function wallPoint(theta: number, y: number, out: THREE.Vector3): THREE.Vector3 {
  const r = wallRadius(y);
  return out.set(r * Math.sin(theta), y, r * Math.cos(theta));
}

/* ---------------------------------------------------------------------------------------------
 * Surfaces of revolution with per-run normals. Runs meet at hard edges; inside a run the normals
 * follow the profile. Angle 0 faces +z, matching the face layout.
 * ------------------------------------------------------------------------------------------- */

interface Row {
  readonly r: number;
  readonly y: number;
  readonly nr: number;
  readonly ny: number;
}

/** Rows of one smooth run, with normals from the profile's direction (outward for a profile running up the outside). */
function runRows(points: readonly Point2[]): Row[] {
  return points.map(([r, y], i) => {
    const [r0, y0] = points[Math.max(0, i - 1)] ?? [r, y];
    const [r1, y1] = points[Math.min(points.length - 1, i + 1)] ?? [r, y];
    const dr = r1 - r0, dy = y1 - y0;
    const length = Math.hypot(dr, dy) || 1;
    return { r, y, nr: dy / length, ny: -dr / length };
  });
}

type Shade = (row: Row, theta: number, out: THREE.Color) => THREE.Color;

function revolve(rows: readonly Row[], segments: number, shade?: Shade): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  const color = new THREE.Color();
  for (let i = 0; i <= segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const s = Math.sin(theta), c = Math.cos(theta);
    for (const row of rows) {
      positions.push(row.r * s, row.y, row.r * c);
      normals.push(row.nr * s, row.ny, row.nr * c);
      if (shade) shade(row, theta, color).toArray(colors, colors.length);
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
  if (shade) geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(index);
  return geometry;
}

/* ---------------------------------------------------------------------------------------------
 * Bowl: red outside, black inside. Vertex colours follow the card: bright red under the rim, a
 * pink-red highlight on the lip, a deeper red belly, a near-black red foot and darker cheeks.
 * ------------------------------------------------------------------------------------------- */

const BOWL_COLORS = {
  rim: new THREE.Color('#c00007'),
  body: new THREE.Color('#b00004'),
  belly: new THREE.Color('#8c0205'),
  foot: new THREE.Color('#4a0204'),
  lip: new THREE.Color('#ff2f4c'),
  cheek: new THREE.Color('#780104'),
} as const;

/** Centre (angle, height) and radius of the darker cheek patches, one each side. */
const CHEEK = { angle: 42.8 * DEG, y: 0.242, radius: 0.048 } as const;

const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

const bowlShade: Shade = (row, theta, out) => {
  if (row.y < 0.031 || row.ny < -0.7) return out.copy(BOWL_COLORS.foot);
  out.copy(BOWL_COLORS.belly).lerp(BOWL_COLORS.body, smooth(0.04, 0.19, row.y));
  out.lerp(BOWL_COLORS.rim, smooth(0.32, 0.45, row.y));
  out.lerp(BOWL_COLORS.lip, 0.75 * smooth(LIP.y, LIP.y + LIP.radius, row.y));
  for (const side of [-1, 1]) {
    const du = wrapAngle(theta - side * CHEEK.angle) * row.r, dy = row.y - CHEEK.y;
    out.lerp(BOWL_COLORS.cheek, 0.5 * Math.exp(-(du * du + dy * dy) / CHEEK.radius ** 2));
  }
  return out;
};

function bowlOuterRows(high: boolean): Row[] {
  const wallPoints: Point2[] = wallCurve().getSpacedPoints(high ? 32 : 14).map((p) => [p.x, p.y]);
  const lipSteps = high ? 8 : 4;
  for (let k = 1; k <= lipSteps; k++) {
    const a = (k / lipSteps) * Math.PI;
    wallPoints.push([LIP.r + LIP.radius * Math.cos(a), LIP.y + LIP.radius * Math.sin(a)]);
  }
  return [...runRows(BOWL_UNDERSIDE), ...runRows(BOWL_FOOT), ...runRows(wallPoints)];
}

/* ---------------------------------------------------------------------------------------------
 * Broth: a disc of rings with a slight meniscus where it meets the wall. The colour is a warm miso
 * brown, darker toward the wall, with soft lighter clouds.
 * ------------------------------------------------------------------------------------------- */

const BROTH_COLORS = {
  centre: new THREE.Color('#7c3200'),
  edge: new THREE.Color('#3e1500'),
  cloud: new THREE.Color('#924004'),
} as const;

function brothGeometry(high: boolean): THREE.BufferGeometry {
  const rings = high ? 10 : 4, segments = high ? 80 : 32;
  const positions: number[] = [0, BROTH_Y, 0];
  const colors: number[] = [];
  const index: number[] = [];
  const color = new THREE.Color();
  const tint = (x: number, z: number, t: number): void => {
    color.copy(BROTH_COLORS.centre).lerp(BROTH_COLORS.cloud, 0.45 * smooth(0.5, 0.85, noise3(x * 22 + 4, 1.5, z * 22)));
    color.lerp(BROTH_COLORS.edge, smooth(0.55, 1, t));
    color.toArray(colors, colors.length);
  };
  tint(0, 0, 0);
  for (let i = 1; i <= rings; i++) {
    const t = 1 - (1 - i / rings) ** 1.6;
    const lift = 0.0035 * smooth(0.9, 1, t) ** 2;
    for (let j = 0; j < segments; j++) {
      const a = (j / segments) * Math.PI * 2;
      const x = BROTH_R * t * Math.sin(a), z = BROTH_R * t * Math.cos(a);
      positions.push(x, BROTH_Y + lift, z);
      tint(x, z, t);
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
 * Toppings, placed as on the card: three large tofu cubes, one at the back and one each side, and
 * seven scallion chips between and in front of them. Every piece floats partly sunk in the broth.
 * ------------------------------------------------------------------------------------------- */

interface Cube {
  readonly x: number;
  readonly z: number;
  /** Width, height and depth. */
  readonly size: readonly [number, number, number];
  /** Turn about the vertical, then the small tilts of a floating piece. */
  readonly yaw: number;
  readonly tiltX: number;
  readonly tiltZ: number;
}

const TOFU: readonly Cube[] = [
  { x: 0.004, z: -0.118, size: [0.118, 0.084, 0.104], yaw: -0.18, tiltX: 0.05, tiltZ: -0.04 },
  { x: 0.154, z: 0.023, size: [0.128, 0.088, 0.112], yaw: 0.42, tiltX: 0.07, tiltZ: 0.05 },
  { x: -0.149, z: 0.025, size: [0.12, 0.086, 0.106], yaw: -0.52, tiltX: 0.06, tiltZ: -0.06 },
];

/** Height of a tofu cube's top above the broth. */
const TOFU_FREEBOARD = 0.042;

const TOFU_COLORS = {
  top: new THREE.Color('#ffbcc2'),
  side: new THREE.Color('#ee9ca0'),
  soaked: new THREE.Color('#c86c6c'),
} as const;

function tofuCube(high: boolean): THREE.BufferGeometry {
  const geometry = new RoundedBoxGeometry(1, 1, 1, high ? 3 : 1, 0.1);
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  const color = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    color.copy(TOFU_COLORS.side).lerp(TOFU_COLORS.top, smooth(0.35, 0.9, nor.getY(i)));
    color.lerp(TOFU_COLORS.soaked, 0.5 * smooth(0.05, -0.4, pos.getY(i)));
    color.toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

interface Chip {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly tiltX: number;
  readonly tiltZ: number;
  readonly shade: 0 | 1;
}

const SCALLIONS: readonly Chip[] = [
  { x: -0.1, z: -0.082, yaw: 0.5, tiltX: 0.08, tiltZ: -0.1, shade: 0 },
  { x: 0.091, z: -0.069, yaw: -0.3, tiltX: -0.06, tiltZ: 0.09, shade: 0 },
  { x: -0.013, z: 0.025, yaw: 0.2, tiltX: 0.1, tiltZ: 0.05, shade: 1 },
  { x: 0.05, z: 0.071, yaw: 0.75, tiltX: -0.08, tiltZ: -0.06, shade: 1 },
  { x: -0.095, z: 0.112, yaw: -0.4, tiltX: 0.06, tiltZ: 0.1, shade: 0 },
  { x: -0.003, z: 0.148, yaw: 0.1, tiltX: -0.1, tiltZ: -0.05, shade: 0 },
  { x: 0.101, z: 0.154, yaw: -0.65, tiltX: 0.09, tiltZ: -0.08, shade: 1 },
];

const CHIP_SIZE: readonly [number, number, number] = [0.042, 0.013, 0.039];

/** The card's two scallion greens, a lime and a yellower green, set dark because the lights lift flat tops a lot. Each chip is lighter on top. */
const SCALLION_SHADES: readonly (readonly [string, string])[] = [['#3a8c00', '#1c5400'], ['#62a800', '#347000']];

function scallionChips(high: boolean): THREE.BufferGeometry[] {
  const tint = new THREE.Color();
  return SCALLION_SHADES.map(([top, bottom]) => {
    const geometry = high ? new RoundedBoxGeometry(1, 1, 1, 1, 0.25) : new THREE.BoxGeometry(1, 1, 1);
    const pos = geometry.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    const a = new THREE.Color(top), c = new THREE.Color(bottom);
    for (let i = 0; i < pos.count; i++) tint.copy(c).lerp(a, smooth(-0.3, 0.5, pos.getY(i))).toArray(colors, i * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geometry;
  });
}

function toppings(b: Builder, high: boolean): void {
  const cube = tofuCube(high);
  for (const t of TOFU) {
    const [w, h, d] = t.size;
    b.add(cube, tofuMaterial(), [t.x, BOWL_BASE + BROTH_Y + TOFU_FREEBOARD - h / 2, t.z], [t.tiltX, t.yaw, t.tiltZ], [w, h, d]);
  }
  const chips = scallionChips(high);
  const [w, h, d] = CHIP_SIZE;
  for (const s of SCALLIONS) {
    const chip = chips[s.shade];
    if (chip) b.add(chip, scallionMaterial(), [s.x, BOWL_BASE + BROTH_Y + 0.003, s.z], [s.tiltX, s.yaw, s.tiltZ], [w, h, d]);
  }
}

/* ---------------------------------------------------------------------------------------------
 * Face: raised strands laid on the outer wall. A strand follows a path of (angle, height, offset)
 * points; its cross-section is an ellipse whose lower half sinks into the wall. Where the path
 * leaves the wall (the eyebrow tips and the hanging mustache) the strand becomes a free ribbon.
 * Measured from the card's front view, mirrored for the right side.
 * ------------------------------------------------------------------------------------------- */

/**
 * A path point: angle round the bowl in degrees (0 at the front, positive toward +x), height, and offset out from
 * the strand base. The base is the wall down to the belly; below it the base curves gently to a near-vertical
 * skirt instead of turning in under the bowl, so hanging strands stay smooth.
 */
type PathPoint = readonly [number, number, number];

type Ends =
  | { readonly kind: 'capsule' }
  | { readonly kind: 'oval' }
  /** A round root, full width up to `hold` of the length, then tapering to a sharp point. */
  | { readonly kind: 'whisker'; readonly hold: number };

interface Strand {
  readonly path: readonly PathPoint[];
  readonly width: number;
  readonly height: number;
  readonly ends: Ends;
}

/** Angles map to arc length at this radius, so path sampling is about even along the wall. */
const ARC_RADIUS = 0.32;

/** Strand base radius at a bowl-local height: the wall above the belly, a smooth near-vertical skirt below it. */
function strandBase(y: number): number {
  const y0 = 0.14, k = 0.03;
  if (y >= y0) return wallRadius(y);
  const slope = (wallRadius(y0 + 0.002) - wallRadius(y0 - 0.002)) / 0.004;
  return wallRadius(y0) - slope * k * (1 - Math.exp(-(y0 - y) / k));
}

/** A free-hanging path point at a given radius from the bowl's axis. */
const hang = (angle: number, y: number, radius: number): PathPoint => [angle, y, radius - strandBase(y)];

const mirror = (s: Strand): Strand => ({ ...s, path: s.path.map(([a, y, out]): PathPoint => [-a, y, out]) });

/** Scale of a strand's width and height at `t` along it (0 at the root, 1 at the tip). */
function profile(ends: Ends, t: number, length: number, width: number): number {
  const cap = Math.min(0.5, width / 2 / length);
  const round = (e: number): number => Math.sqrt(Math.max(0, 1 - e * e));
  switch (ends.kind) {
    case 'capsule':
      return round(Math.max(0, cap - t, t - (1 - cap)) / cap);
    case 'oval':
      return round(2 * t - 1);
    case 'whisker': {
      const root = round(Math.max(0, cap - t) / cap);
      return root * (t <= ends.hold ? 1 : ((1 - t) / (1 - ends.hold)) ** 0.85);
    }
    default: {
      const exhaustive: never = ends;
      return exhaustive;
    }
  }
}

const LEFT_EYEBROW: Strand = {
  path: [[-14, 0.419, 0], [-24, 0.414, 0], [-36, 0.398, 0], [-46, 0.375, 0], [-53, 0.343, 0], [-57, 0.3, 0], [-58.5, 0.245, 0], [-59.5, 0.19, 0.002], [-60, 0.13, 0.01]],
  width: 0.05,
  height: 0.01,
  ends: { kind: 'whisker', hold: 0.7 },
};

const LEFT_MUSTACHE: Strand = {
  path: [
    [-10.5, 0.273, 0], [-17, 0.247, 0], [-23.5, 0.213, 0], [-29, 0.172, 0], [-32.5, 0.13, 0],
    hang(-34.5, 0.095, 0.308), hang(-36, 0.062, 0.322), hang(-37, 0.034, 0.345), hang(-37.5, saucerHeight(0.372) - BOWL_BASE - 0.0002, 0.372),
  ],
  width: 0.058,
  height: 0.012,
  ends: { kind: 'whisker', hold: 0.55 },
};

/** The eyes rise a little toward the middle, so they read level from the raised table and card views. */
const LEFT_EYE: Strand = { path: [[-45, 0.329, 0], [-31.5, 0.336, 0], [-18, 0.34, 0]], width: 0.026, height: 0.0048, ends: { kind: 'capsule' } };

const LEFT_DOT: Strand = { path: [[-51.5, 0.285, 0], [-45.1, 0.285, 0]], width: 0.028, height: 0.0034, ends: { kind: 'oval' } };

const LEFT_HATCHES: readonly Strand[] = [-48.5, -42.8, -37.1].map((a, i) => ({
  path: [[a + 0.6 * (i - 1), 0.257, 0], [a - 0.6 * (i - 1), 0.227, 0]],
  width: 0.0105,
  height: 0.0026,
  ends: { kind: 'capsule' },
}));

const bothSides = (strands: readonly Strand[]): Strand[] => [...strands, ...strands.map(mirror)];

const WHISKERS = bothSides([LEFT_EYEBROW, LEFT_MUSTACHE]);
const EYES = bothSides([LEFT_EYE]);
const HATCHES = bothSides(LEFT_HATCHES);
const DOTS = bothSides([LEFT_DOT]);

/** All strands of one material in one geometry, in bowl-local coordinates. */
function strandsGeometry(strands: readonly Strand[], high: boolean): THREE.BufferGeometry {
  const around = high ? 10 : 6;
  const step = high ? 0.009 : 0.02;
  const sink = high ? 0.0008 : 0.0018;
  const positions: number[] = [];
  const index: number[] = [];
  const spine: THREE.Vector3[] = [];
  const tangent = new THREE.Vector3(), normal = new THREE.Vector3(), side = new THREE.Vector3(), radial = new THREE.Vector3();
  const foot = new THREE.Vector3(), free = new THREE.Vector3(), onWall = new THREE.Vector3(), footNormal = new THREE.Vector3();
  for (const strand of strands) {
    const curve = new THREE.CatmullRomCurve3(strand.path.map(([a, y, out]) => new THREE.Vector3(a * DEG * ARC_RADIUS, y, out)), false, 'centripetal');
    const length = curve.getLength();
    const samples = Math.max(high ? 8 : 4, Math.ceil(length / step));
    const params = curve.getSpacedPoints(samples);
    spine.length = 0;
    for (const p of params) {
      const r = strandBase(p.y) + p.z, theta = p.x / ARC_RADIUS;
      spine.push(new THREE.Vector3(r * Math.sin(theta), p.y, r * Math.cos(theta)));
    }
    const first = positions.length / 3;
    params.forEach((p, i) => {
      const theta = p.x / ARC_RADIUS;
      const hug = 1 - smooth(0.0015, 0.01, strandBase(p.y) + p.z - wallRadius(p.y));
      const s = profile(strand.ends, i / samples, length, strand.width);
      const halfWidth = (strand.width / 2) * s, halfHeight = strand.height * s;
      const centre = -sink * hug;
      const prev = spine[Math.max(0, i - 1)] ?? spine[i], next = spine[Math.min(samples, i + 1)] ?? spine[i], base = spine[i];
      if (!prev || !next || !base) return;
      tangent.subVectors(next, prev).normalize();
      wallNormal(theta, p.y, normal);
      radial.set(Math.sin(theta), 0, Math.cos(theta));
      normal.lerp(radial, 1 - hug).normalize();
      side.crossVectors(tangent, normal).normalize();
      normal.crossVectors(side, tangent).normalize();
      for (let k = 0; k < around; k++) {
        const phi = (k / around) * Math.PI * 2;
        const lift = centre + halfHeight * Math.sin(phi);
        foot.copy(base).addScaledVector(side, halfWidth * Math.cos(phi));
        free.copy(foot).addScaledVector(normal, lift);
        if (hug > 0) {
          // Lay the cross-section on the curved wall itself, so its sunk edges never stand proud of the wall.
          const footTheta = Math.atan2(foot.x, foot.z);
          wallPoint(footTheta, foot.y, onWall).addScaledVector(wallNormal(footTheta, foot.y, footNormal), lift);
          free.lerp(onWall, hug);
        }
        positions.push(free.x, free.y, free.z);
      }
    });
    for (let i = 0; i < samples; i++) {
      for (let k = 0; k < around; k++) {
        const a = first + i * around + k, b = first + (i + 1) * around + k;
        const a1 = first + i * around + ((k + 1) % around), b1 = first + (i + 1) * around + ((k + 1) % around);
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

function face(b: Builder, high: boolean): void {
  const at: V3 = [0, BOWL_BASE, 0];
  b.add(strandsGeometry(WHISKERS, high), whiskerMaterial(), at);
  b.add(strandsGeometry(high ? [...EYES, ...HATCHES] : EYES, high), eyeMaterial(), at);
  b.add(strandsGeometry(DOTS, high), dotMaterial(), at);
}

/* ---------------------------------------------------------------------------------------------
 * Materials. Every key carries the dish name.
 * ------------------------------------------------------------------------------------------- */

const bowlMaterial = (): THREE.MeshPhysicalMaterial =>
  glaze('miso-soup-bowl', '#ffffff', { vertexColors: true, roughness: 0.28, specularIntensity: 0.6, clearcoat: 0.7, clearcoatRoughness: 0.12 });

const blackMaterial = (): THREE.MeshPhysicalMaterial =>
  glaze('miso-soup-black', '#0d0a0a', { roughness: 0.6, specularIntensity: 0.18, clearcoat: 0.2, clearcoatRoughness: 0.3 });

const brothMaterial = (): THREE.MeshPhysicalMaterial =>
  glaze('miso-soup-broth', '#ffffff', { vertexColors: true, roughness: 0.16, specularIntensity: 0.3, clearcoat: 0 });

const tofuMaterial = (): THREE.MeshStandardMaterial =>
  std('miso-soup-tofu', '#ffffff', 0.62, { vertexColors: true, emissive: '#2a1414', emissiveIntensity: 0.12 });

const scallionMaterial = (): THREE.MeshPhysicalMaterial =>
  noShadow(glaze('miso-soup-scallion', '#ffffff', { vertexColors: true, roughness: 0.6, specularIntensity: 0.25, clearcoat: 0 }));

const whiskerMaterial = (): THREE.MeshPhysicalMaterial =>
  glaze('miso-soup-whisker', '#f4ecd6', { roughness: 0.42, clearcoat: 0.3, clearcoatRoughness: 0.3, sheen: 0.3, sheenColor: '#fffaf0' });

const eyeMaterial = (): THREE.MeshPhysicalMaterial => noShadow(glaze('miso-soup-eye', '#1d0607', { roughness: 0.22 }));

const dotMaterial = (): THREE.MeshPhysicalMaterial =>
  noShadow(glaze('miso-soup-dot', '#ff3fae', { roughness: 0.3, clearcoat: 0.5, emissive: '#ff3fae', emissiveIntensity: 0.3 }));

export const misoSoup: Recipe = (b) => {
  const high = b.detail === 'high';
  const segments = high ? 80 : 36;
  if (!b.bare) b.add(revolve([...runRows(SAUCER_UNDERSIDE), ...runRows(SAUCER_FOOT), ...runRows(SAUCER_TOP)], high ? 72 : 32), blackMaterial());
  b.add(revolve(bowlOuterRows(high), segments, bowlShade), bowlMaterial(), [0, BOWL_BASE, 0]);
  b.add(revolve(runRows(INNER), segments), blackMaterial(), [0, BOWL_BASE, 0]);
  b.add(brothGeometry(high), brothMaterial(), [0, BOWL_BASE, 0]);
  toppings(b, high);
  face(b, high);
};
