/**
 * Tofu (hiyayakko), modelled on the Sushi Go Party card art: a wide, soft-edged block of silken tofu sits in the
 * well of a glossy red lacquer tray. Red-brown soy sauce pools over its top and runs over the front edge in two
 * short drips. A heap of curled pink bonito flakes rises from the middle, crowned with diced bright green scallion.
 * The front face has round dark eyes, a wide smile with the tongue poking out, pink cheeks with three hatch marks
 * and a white shine dot beside each cheek. The card has no variants, so every variant value builds this model.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { cached, canvasTexture, ellipsoid, glaze, hashString, noShadow, noise3, paint, sharedTinyBox, std } from '../food-core';
import type { Builder, Recipe, V3 } from '../food-core';

type Point2 = readonly [number, number];

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

const smooth = (e0: number, e1: number, x: number): number => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/** Seeded generator, so every variant and both detail levels share one layout. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The tofu block: half extents in x and z, bottom and top heights, and the radius of every rounded edge. */
const BLOCK = { hx: 0.29, hz: 0.23, bottom: 0.008, top: 0.322, round: 0.042 } as const;

/** Depth where the flat top ends and the rounded front edge begins. */
const EDGE_Z = BLOCK.hz - BLOCK.round;

/** Arc length of the rounded front edge. */
const EDGE_ARC = (BLOCK.round * Math.PI) / 2;

/** Soy pool thickness at its centre, and the lift of its outline above the tofu. */
const SOY = { thick: 0.005, edge: 0.0007 } as const;

/* ---------------------------------------------------------------------------------------------
 * Lacquer tray: rounded-rectangle rings swept along a profile from the foot up the flared outer
 * wall, over the rounded lip, down the inner wall and into the well floor. The glossy lip and the
 * satin well are separate materials. The block sits sunk into the well floor.
 * ------------------------------------------------------------------------------------------- */

const TRAY = { hx: 0.403, hz: 0.343, corner: 0.075 } as const;

interface TrayRow {
  /** Inset from the outer rim, height, and corner radius of this ring. */
  readonly inset: number;
  readonly y: number;
  readonly corner: number;
  readonly shade: string;
}

/**
 * The foot rows get extra corner rounding. It keeps the base corners within radius 0.39, so on the scene's
 * small plates (dish scale 0.92) they stay where the plate floor is still below the dish base.
 */
const trayRow = (inset: number, y: number, shade: string, footRounding = 0): TrayRow =>
  ({ inset, y, shade, corner: Math.max(0.006, TRAY.corner - inset) + footRounding });

/** Profile from the underside, up the flared outer wall, over the lip, down the inner wall into the well. */
const TRAY_ROWS: readonly TrayRow[] = [
  trayRow(0.075, 0, '#5e0704', 0.14), trayRow(0.062, 0, '#6e0805', 0.14), trayRow(0.052, 0.003, '#8a0d07', 0.125),
  trayRow(0.044, 0.01, '#a3110a', 0.115), trayRow(0.024, 0.03, '#b8150c', 0.045), trayRow(0.01, 0.045, '#c71a0f', 0.004),
  trayRow(0.003, 0.054, '#d21f12'), trayRow(0, 0.059, '#dc2616'), trayRow(0.003, 0.0635, '#e22c19'), trayRow(0.01, 0.066, '#e4301b'),
  trayRow(0.019, 0.0655, '#de2a17'), trayRow(0.026, 0.0625, '#cf2213'), trayRow(0.033, 0.054, '#b8180d'), trayRow(0.041, 0.04, '#a5120a'),
  trayRow(0.048, 0.028, '#960f08'), trayRow(0.054, 0.0225, '#8c0d07'), trayRow(0.064, 0.0205, '#860c07'), trayRow(0.08, 0.02, '#820b06'),
];

/** Row where the glossy lip gives way to the satin well. */
const TRAY_WELL = 12;

/** One rounded-rectangle ring, counter-clockwise from +x toward +z, with `corner + 1` points per corner. */
function rectRing(hx: number, hz: number, radius: number, cornerSegments: number): Point2[] {
  const out: Point2[] = [];
  const signs: readonly Point2[] = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  signs.forEach(([sx, sz], c) => {
    for (let k = 0; k <= cornerSegments; k++) {
      const a = (c + k / cornerSegments) * (Math.PI / 2);
      out.push([sx * (hx - radius) + radius * Math.cos(a), sz * (hz - radius) + radius * Math.sin(a)]);
    }
  });
  return out;
}

/** Sweep tray rows `first..last`. The underside and the well floor are capped when their rows are included. */
function traySweep(high: boolean, first: number, last: number): THREE.BufferGeometry {
  const cornerSegments = high ? 8 : 4;
  const perRing = 4 * (cornerSegments + 1);
  const rows = TRAY_ROWS.slice(first, last + 1);
  const positions: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  const color = new THREE.Color();
  for (const row of rows) {
    color.set(row.shade);
    for (const [x, z] of rectRing(TRAY.hx - row.inset, TRAY.hz - row.inset, row.corner, cornerSegments)) {
      positions.push(x, row.y, z);
      colors.push(color.r, color.g, color.b);
    }
  }
  for (let i = 0; i + 1 < rows.length; i++) {
    for (let j = 0; j < perRing; j++) {
      const a = i * perRing + j, b = i * perRing + ((j + 1) % perRing);
      const c = a + perRing, d = b + perRing;
      index.push(a, c, b, b, c, d);
    }
  }
  const cap = (ring: number, up: boolean): void => {
    const centre = positions.length / 3;
    positions.push(0, rows[ring]?.y ?? 0, 0);
    colors.push(...colors.slice(ring * perRing * 3, ring * perRing * 3 + 3));
    for (let j = 0; j < perRing; j++) {
      const a = ring * perRing + j, b = ring * perRing + ((j + 1) % perRing);
      if (up) index.push(centre, b, a);
      else index.push(centre, a, b);
    }
  };
  if (first === 0) cap(0, false);
  if (last === TRAY_ROWS.length - 1) cap(rows.length - 1, true);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/* ---------------------------------------------------------------------------------------------
 * Tofu block: a box lattice whose edge bands are spaced evenly in angle, then pushed onto the
 * rounded box. Normals are analytic. Vertex colours give the card's warm cream with a pink glow
 * across the face and a red reflection from the tray near the base.
 * ------------------------------------------------------------------------------------------- */

/** Lattice along one axis: `band` steps around each rounded edge, evenly in angle, and `flat` steps between. */
function axisLattice(half: number, radius: number, band: number, flat: number): number[] {
  const out: number[] = [];
  for (let j = band; j > 0; j--) out.push(-half + radius - radius * Math.tan(((j / band) * Math.PI) / 4));
  for (let i = 0; i <= flat; i++) out.push(-half + radius + (2 * (half - radius) * i) / flat);
  for (let j = 1; j <= band; j++) out.push(half - radius + radius * Math.tan(((j / band) * Math.PI) / 4));
  return out;
}

const BLOCK_COLORS = {
  cream: new THREE.Color('#ffeec4'),
  top: new THREE.Color('#fff6d8'),
  side: new THREE.Color('#fbe7bf'),
  pink: new THREE.Color('#ff8670'),
  reflect: new THREE.Color('#ff9884'),
} as const;

function blockColor(p: THREE.Vector3, n: THREE.Vector3, out: THREE.Color): THREE.Color {
  out.copy(BLOCK_COLORS.cream).lerp(BLOCK_COLORS.side, smooth(0.4, 0.95, Math.abs(n.x)) + smooth(0.4, 0.95, -n.z) * 0.6);
  out.lerp(BLOCK_COLORS.top, smooth(0.3, 0.95, n.y));
  const glow = smooth(0.1, 0.9, n.z) * Math.exp(-((p.x / 0.3) ** 2) - ((p.y - 0.11) / 0.16) ** 2);
  out.lerp(BLOCK_COLORS.pink, glow);
  out.lerp(BLOCK_COLORS.reflect, 0.42 * smooth(0.095, 0.02, p.y) * (1 - smooth(0.2, 0.9, -n.y)));
  return out;
}

function blockGeometry(high: boolean): THREE.BufferGeometry {
  const r = BLOCK.round;
  const hy = (BLOCK.top - BLOCK.bottom) / 2;
  const cy = (BLOCK.top + BLOCK.bottom) / 2;
  const band = high ? 4 : 3;
  const lx = axisLattice(BLOCK.hx, r, band, high ? 11 : 6);
  const ly = axisLattice(hy, r, band, high ? 7 : 4);
  const lz = axisLattice(BLOCK.hz, r, band, high ? 8 : 5);
  const geometry = new THREE.BoxGeometry(1, 1, 1, lx.length - 1, ly.length - 1, lz.length - 1);
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  const pick = (lattice: readonly number[], s: number): number => lattice[Math.round((s + 0.5) * (lattice.length - 1))] ?? 0;
  const p = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  const color = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    p.set(pick(lx, pos.getX(i)), pick(ly, pos.getY(i)), pick(lz, pos.getZ(i)));
    c.set(
      THREE.MathUtils.clamp(p.x, -BLOCK.hx + r, BLOCK.hx - r),
      THREE.MathUtils.clamp(p.y, -hy + r, hy - r),
      THREE.MathUtils.clamp(p.z, -BLOCK.hz + r, BLOCK.hz - r),
    );
    n.subVectors(p, c).normalize();
    p.copy(c).addScaledVector(n, r);
    p.y += cy;
    pos.setXYZ(i, p.x, p.y, p.z);
    nor.setXYZ(i, n.x, n.y, n.z);
    blockColor(p, n, color).toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/* ---------------------------------------------------------------------------------------------
 * Soy sauce: closed outlines in "unrolled" block coordinates (x, s). s runs across the top from
 * the back, over the rounded front edge and down the front face, so a drip can flow over the edge.
 * Each outline is filled with rings toward its centroid and lifted along the surface normal.
 * ------------------------------------------------------------------------------------------- */

/** Point on the block's top, rounded front edge or front face at (x, s), lifted along the surface normal. */
function onBlock(x: number, s: number, lift: number, out: THREE.Vector3): THREE.Vector3 {
  const r = BLOCK.round;
  if (s <= EDGE_Z) return out.set(x, BLOCK.top + lift, s);
  if (s <= EDGE_Z + EDGE_ARC) {
    const a = (s - EDGE_Z) / r;
    return out.set(x, BLOCK.top - r + (r + lift) * Math.cos(a), EDGE_Z + (r + lift) * Math.sin(a));
  }
  return out.set(x, BLOCK.top - r - (s - EDGE_Z - EDGE_ARC), BLOCK.hz + lift);
}

/** The pool: cream margins at the back and sides, two lobes that reach over the front edge. */
const POOL: readonly Point2[] = [
  [0, 0.138], [0.08, 0.152], [0.15, 0.196], [0.2, 0.194], [0.232, 0.13], [0.228, 0.03], [0.222, -0.07],
  [0.19, -0.14], [0.11, -0.163], [0, -0.158], [-0.1, -0.166], [-0.18, -0.146], [-0.226, -0.08],
  [-0.236, 0.02], [-0.236, 0.12], [-0.215, 0.2], [-0.16, 0.206], [-0.085, 0.154],
];

interface Drip {
  readonly x: number;
  /** Unrolled depth where the drip leaves the pool and where its bead ends. */
  readonly from: number;
  readonly to: number;
  readonly width: number;
}

/** The card's two drips: a longer one at the front left, a short one at the front right. */
const DRIPS: readonly Drip[] = [
  { x: -0.19, from: 0.15, to: EDGE_Z + EDGE_ARC + 0.006, width: 0.036 },
  { x: 0.176, from: 0.15, to: EDGE_Z + EDGE_ARC * 0.7, width: 0.032 },
];

/** A drip outline: wide where it leaves the pool, narrowing over the edge, ending in a round bead. */
function dripOutline(d: Drip): Point2[] {
  const w = d.width / 2;
  const neck = d.to - w * 1.6;
  const side: Point2[] = [[w * 2.2, d.from], [w * 1.5, d.from + 0.03], [w * 0.95, EDGE_Z + 0.01], [w * 0.85, neck - 0.008], [w * 1.08, neck], [w * 0.8, d.to - w * 0.45]];
  return [
    ...side.map(([dx, s]): Point2 => [d.x - dx, s]),
    [d.x, d.to],
    ...side.reverse().map(([dx, s]): Point2 => [d.x + dx, s]),
    [d.x, d.from - 0.008],
  ];
}

/** Evenly spaced points (x, 0, s) on the closed curve through an outline, and their centroid. */
function outlineRim(outline: readonly Point2[], segments: number): { rim: THREE.Vector3[]; centre: THREE.Vector3 } {
  const curve = new THREE.CatmullRomCurve3(outline.map(([x, s]) => new THREE.Vector3(x, 0, s)), true, 'centripetal');
  const rim = curve.getSpacedPoints(segments).slice(0, segments);
  return { rim, centre: rim.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(rim.length) };
}

const poolLift = (t: number): number => SOY.edge + SOY.thick * Math.sqrt(Math.max(0, 1 - t ** 6));

interface PolarOutline {
  readonly centre: THREE.Vector3;
  readonly radius: Float32Array;
}

let poolPolar: PolarOutline | null = null;

/** The pool outline as a table of radii around its centroid, so toppings can find the soy height. Built on first use. */
function poolOutline(): PolarOutline {
  if (poolPolar) return poolPolar;
  const bins = 360;
  const { rim, centre } = outlineRim(POOL, 180);
  const radius = new Float32Array(bins);
  for (let k = 0; k < bins; k++) {
    const dx = Math.cos((k / bins) * Math.PI * 2), dz = Math.sin((k / bins) * Math.PI * 2);
    let best = Infinity;
    rim.forEach((p, j) => {
      const q = rim[(j + 1) % rim.length] ?? p;
      const ex = q.x - p.x, ez = q.z - p.z, wx = p.x - centre.x, wz = p.z - centre.z;
      const det = dx * ez - dz * ex;
      if (Math.abs(det) < 1e-12) return;
      const t = (wx * ez - wz * ex) / det, u = (wx * dz - wz * dx) / det;
      if (t > 0 && u >= 0 && u <= 1) best = Math.min(best, t);
    });
    radius[k] = best;
  }
  poolPolar = { centre, radius };
  return poolPolar;
}

/** Height of the soy surface above the flat top at (x, z), or 0 outside the pool. */
function soyLift(x: number, z: number): number {
  const { centre, radius } = poolOutline();
  const bins = radius.length;
  const dx = x - centre.x, dz = z - centre.z;
  const turn = (Math.atan2(dz, dx) / (Math.PI * 2) + 1) % 1;
  const k = turn * bins, k0 = Math.floor(k) % bins, k1 = (k0 + 1) % bins;
  const r = THREE.MathUtils.lerp(radius[k0] ?? 0, radius[k1] ?? 0, k - Math.floor(k));
  const t = Math.hypot(dx, dz) / r;
  return t < 1 ? poolLift(t) : 0;
}

function puddle(outline: readonly Point2[], rings: number, segments: number, lift: (t: number, s: number) => number): THREE.BufferGeometry {
  const { rim, centre } = outlineRim(outline, segments);
  const positions: number[] = [];
  const index: number[] = [];
  const p = new THREE.Vector3();
  onBlock(centre.x, centre.z, lift(0, centre.z), p).toArray(positions, 0);
  for (let i = 1; i <= rings; i++) {
    const t = 1 - (1 - i / rings) ** 1.7;
    for (const q of rim) {
      const x = centre.x + (q.x - centre.x) * t, s = centre.z + (q.z - centre.z) * t;
      positions.push(...onBlock(x, s, lift(t, s), p).toArray());
    }
  }
  // Wind every triangle to face outward whichever way the outline runs.
  const area = rim.reduce((sum, q, j) => {
    const n = rim[(j + 1) % segments] ?? q;
    return sum + q.x * n.z - n.x * q.z;
  }, 0);
  const tri = (a: number, b: number, c: number): void => {
    if (area > 0) index.push(a, b, c);
    else index.push(a, c, b);
  };
  const at = (ring: number, j: number): number => 1 + (ring - 1) * segments + (j % segments);
  for (let j = 0; j < segments; j++) tri(0, at(1, j + 1), at(1, j));
  for (let i = 1; i < rings; i++) {
    for (let j = 0; j < segments; j++) {
      tri(at(i, j), at(i, j + 1), at(i + 1, j));
      tri(at(i, j + 1), at(i + 1, j + 1), at(i + 1, j));
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

function sauce(b: Builder, high: boolean): void {
  const material = soyMaterial();
  b.add(puddle(POOL, high ? 8 : 5, high ? 120 : 64, poolLift), material);
  for (const d of DRIPS) {
    // Inside the pool the drip stays below the pool surface; it rises where the pool thins at its outline.
    const lift = (t: number, s: number): number => {
      const body = 0.0014 + 0.003 * smooth(d.from + 0.02, d.from + 0.05, s);
      return 0.0008 + body * Math.sqrt(Math.max(0, 1 - t ** 4));
    };
    b.add(puddle(dripOutline(d), high ? 6 : 4, high ? 48 : 24, lift), material);
  }
}

/* ---------------------------------------------------------------------------------------------
 * Bonito flakes: a lumpy pink core mound, covered by curled, twisted thin shavings. Each shaving
 * is laid along the mound and then lowered or raised until its lowest point rests on the mound or
 * the soy, so none float and none sink into the tofu.
 * ------------------------------------------------------------------------------------------- */

const CORE = { x: -0.005, z: 0.015, rx: 0.16, ry: 0.078, rz: 0.13 } as const;

const CORE_BASE = BLOCK.top + 0.0015;

function coreHeight(x: number, z: number): number {
  const q = ((x - CORE.x) / CORE.rx) ** 2 + ((z - CORE.z) / CORE.rz) ** 2;
  return q >= 1 ? -Infinity : CORE_BASE + CORE.ry * Math.sqrt(1 - q);
}

/** Height of the tofu's top, including its rounded edges, or -Infinity beyond the block. */
function blockTop(x: number, z: number): number {
  const r = BLOCK.round;
  const dx = Math.max(0, Math.abs(x) - (BLOCK.hx - r)), dz = Math.max(0, Math.abs(z) - (BLOCK.hz - r));
  const d2 = dx * dx + dz * dz;
  return d2 > r * r ? -Infinity : BLOCK.top - r + Math.sqrt(r * r - d2);
}

/** Height a topping rests on at (x, z): the mound, the soy pool or the bare tofu, whichever is highest. */
const restHeight = (x: number, z: number): number =>
  Math.max(coreHeight(x, z), blockTop(x, z) + (z <= EDGE_Z ? soyLift(x, z) : 0));

function coreNormal(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
  const y = coreHeight(x, z) - CORE_BASE;
  if (!(y > 0.008)) return out.set(0, 1, 0);
  return out.set((x - CORE.x) / CORE.rx ** 2, y / CORE.ry ** 2, (z - CORE.z) / CORE.rz ** 2).normalize();
}

function coreGeometry(high: boolean): THREE.BufferGeometry {
  const geometry = ellipsoid(CORE.rx, CORE.ry, CORE.rz, high ? 28 : 16, high ? 14 : 8);
  const pos = geometry.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    v.y = Math.max(v.y, 0);
    // Lumps only push outward, so the analytic mound under the flakes never sits above the real one.
    const bump = 1 + 0.09 * noise3(v.x * 60 + 3, v.y * 60, v.z * 60);
    pos.setXYZ(i, CORE.x + v.x * bump, CORE_BASE + v.y * bump, CORE.z + v.z * bump);
  }
  geometry.computeVertexNormals();
  // Streaked like a mass of packed shavings: dark in the folds, flake pink on the ridges.
  const deep = new THREE.Color('#6e2d23'), crest = new THREE.Color('#a4594a'), c = new THREE.Color();
  return paint(geometry, (p) => c.copy(deep).lerp(crest, smooth(CORE_BASE, CORE_BASE + CORE.ry, p.y))
    .lerp(FLAKE_SHADES[0] ?? FLAKE_EDGE, 0.55 * smooth(0.45, 0.8, noise3(p.x * 70, p.y * 140, p.z * 70))));
}

interface Flake {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly tilt: number;
  readonly tiltAxis: number;
  readonly length: number;
  readonly width: number;
  readonly curl: number;
  readonly offset: number;
  readonly twist: number;
  readonly shade: number;
  readonly phase: number;
}

const FLAKE_SHADES = ['#e38b78', '#eb9f8b', '#d67a66', '#f0b09f', '#cc6c5a'].map((hex) => new THREE.Color(hex));

const FLAKE_EDGE = new THREE.Color('#f6c2b4');

const FLAKE_COUNT = 130;

/**
 * Flake layout on a jittered sunflower spiral over a ring of the pile, from 45 % of the mound's radius to a
 * little past its edge. The crown stays clear for the scallion, which sits on the mound as on the card.
 */
function flakeLayout(): Flake[] {
  const random = seeded(hashString('tofu-bonito'));
  const golden = Math.PI * (3 - Math.sqrt(5));
  const out: Flake[] = [];
  for (let i = 0; i < FLAKE_COUNT; i++) {
    const rho = Math.min(1.12, Math.sqrt(0.45 ** 2 + (1.14 ** 2 - 0.45 ** 2) * ((i + 0.5) / FLAKE_COUNT)) + (random() - 0.5) * 0.08);
    const angle = i * golden + (random() - 0.5) * 0.5;
    const wisp = rho < 0.75 && random() < 0.25;
    out.push({
      x: CORE.x + Math.cos(angle) * rho * CORE.rx * 1.05,
      z: CORE.z + Math.sin(angle) * rho * CORE.rz * 1.05,
      yaw: random() * Math.PI * 2,
      tilt: wisp ? 0.55 + random() * 0.35 : random() * 0.4,
      tiltAxis: random() * Math.PI * 2,
      length: 0.055 + random() * 0.045,
      width: 0.018 + random() * 0.015,
      curl: 22 + random() * 34,
      offset: (random() - 0.5) * 0.5,
      twist: (random() - 0.5) * 1.6,
      shade: Math.floor(random() * FLAKE_SHADES.length),
      phase: random() * Math.PI * 2,
    });
  }
  return out;
}

/** All flakes in one geometry. Low detail keeps every other flake, a little larger, so the pile keeps its silhouette. */
function flakesGeometry(high: boolean): THREE.BufferGeometry {
  const nu = high ? 7 : 4, row = 3;
  const grow = high ? 1 : 1.22;
  const positions: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  const color = new THREE.Color();
  const p = new THREE.Vector3(), normal = new THREE.Vector3(), along = new THREE.Vector3(), side = new THREE.Vector3(), axis = new THREE.Vector3();
  const basis = new THREE.Matrix4(), rotation = new THREE.Matrix4();
  const local: THREE.Vector3[] = Array.from({ length: (nu + 1) * row }, () => new THREE.Vector3());
  flakeLayout().forEach((f, n) => {
    if (!high && n % 2 === 1) return;
    const length = f.length * grow, width = f.width * grow;
    const base = FLAKE_SHADES[f.shade] ?? FLAKE_EDGE;
    // A curled strip: bent along its length, twisted, and cupped slightly across its width.
    for (let i = 0; i <= nu; i++) {
      const u = i / nu;
      const a = f.curl * length * (u - 0.5 + f.offset);
      const cx = Math.sin(a) / f.curl, cy = (1 - Math.cos(a)) / f.curl;
      const half = (width / 2) * (0.4 + 0.6 * Math.sin(Math.PI * u) ** 0.6) * (1 + 0.12 * Math.sin(u * 13 + f.phase));
      const tw = f.twist * (u - 0.5);
      for (let j = 0; j < row; j++) {
        const v = j - 1;
        const lift = v * half * Math.sin(tw) + v * v * half * 0.3;
        local[i * row + j]?.set(cx - Math.sin(a) * lift, cy + Math.cos(a) * lift, v * half * Math.cos(tw));
        color.copy(base).multiplyScalar(0.94 + 0.06 * Math.sin(v * 7 + f.phase + u * 2));
        color.lerp(FLAKE_EDGE, 0.35 * v * v + 0.25 * smooth(0.7, 1, Math.abs(2 * u - 1)));
        colors.push(color.r, color.g, color.b);
      }
    }
    // Lay it along the mound, tip it, then settle it so its lowest point rests just above what lies beneath.
    coreNormal(f.x, f.z, normal);
    along.set(Math.cos(f.yaw), 0, Math.sin(f.yaw)).projectOnPlane(normal).normalize();
    side.crossVectors(along, normal).normalize();
    axis.copy(along).multiplyScalar(Math.cos(f.tiltAxis)).addScaledVector(side, Math.sin(f.tiltAxis)).normalize();
    rotation.makeRotationAxis(axis, f.tilt).multiply(basis.makeBasis(along, normal, side));
    let settle = -Infinity;
    for (const q of local) {
      q.applyMatrix4(rotation);
      settle = Math.max(settle, restHeight(q.x + f.x, q.z + f.z) + 0.0012 - q.y);
    }
    const first = positions.length / 3;
    for (const q of local) positions.push(...p.set(q.x + f.x, q.y + settle, q.z + f.z).toArray());
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < row - 1; j++) {
        const a = first + i * row + j, b = a + row;
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

function bonito(b: Builder, high: boolean): void {
  const material = bonitoMaterial();
  b.add(coreGeometry(high), material);
  b.add(flakesGeometry(high), material);
}

/* ---------------------------------------------------------------------------------------------
 * Scallion: small diced cubes in three greens heaped on the crown of the pile, as on the card.
 * ------------------------------------------------------------------------------------------- */

const SCALLION_COUNT = 40;

const UP = new THREE.Vector3(0, 1, 0);

const SCALLION_SHADES: readonly (readonly [string, string])[] = [['#58b80c', '#357f05'], ['#46a008', '#2a7004'], ['#66c210', '#3f9406']];

function scallions(b: Builder, high: boolean): void {
  const random = seeded(hashString('tofu-scallion'));
  const unit = high ? new RoundedBoxGeometry(1, 1, 1, 1, 0.2) : sharedTinyBox();
  const tint = new THREE.Color();
  const cubes = SCALLION_SHADES.map(([top, bottom]) => {
    const a = new THREE.Color(top), c = new THREE.Color(bottom);
    return paint(unit.clone(), (v) => tint.copy(c).lerp(a, smooth(-0.5, 0.5, v.y)));
  });
  const material = scallionMaterial();
  const golden = Math.PI * (3 - Math.sqrt(5));
  const normal = new THREE.Vector3(), turn = new THREE.Quaternion(), tip = new THREE.Quaternion(), euler = new THREE.Euler();
  for (let i = 0; i < SCALLION_COUNT; i++) {
    const rho = Math.sqrt((i + 0.5) / SCALLION_COUNT) + (random() - 0.5) * 0.12;
    const angle = i * golden + (random() - 0.5) * 0.6;
    const size = 0.025 + random() * 0.01;
    const yaw = random() * Math.PI, tiltX = (random() - 0.5) * 0.5, tiltZ = (random() - 0.5) * 0.5;
    const shade = Math.floor(random() * cubes.length);
    // Low detail keeps every other piece, a little larger.
    if (!high && i % 2 === 1) continue;
    const x = CORE.x - 0.015 + Math.cos(angle) * rho * 0.11;
    const z = CORE.z - 0.004 + Math.sin(angle) * rho * 0.09;
    const s = high ? size : size * 1.15;
    // Sit each cube on the mound's tangent plane, a quarter of its height sunk into the mound.
    coreNormal(x, z, normal);
    tip.setFromUnitVectors(UP, normal).multiply(turn.setFromEuler(euler.set(tiltX, yaw, tiltZ)));
    const lift = s * 0.85 * 0.25, y = restHeight(x, z);
    euler.setFromQuaternion(tip);
    const cube = cubes[shade];
    if (cube) b.add(cube, material, [x + normal.x * lift, y + normal.y * lift, z + normal.z * lift], [euler.x, euler.y, euler.z], [s, s * 0.85, s]);
  }
}

/* ---------------------------------------------------------------------------------------------
 * Face: decals on the flat front face, scaled up slightly from the card so they read at table
 * scale. `facePoint` maps card-measured positions (block units) to the face plane.
 * ------------------------------------------------------------------------------------------- */

const FACE = { cy: 0.135, scale: 1.12 } as const;

const facePoint = (x: number, y: number, dz: number): V3 => [x * FACE.scale, FACE.cy + (y - FACE.cy) * FACE.scale, BLOCK.hz + dz];

function face(b: Builder, high: boolean): void {
  const k = FACE.scale;
  const eye = ellipsoid(1, 1, 1, high ? 16 : 10, high ? 12 : 8);
  for (const x of [-0.171, 0.171]) b.add(eye, eyeMaterial(), facePoint(x, 0.169, 0.0004), [0, 0, 0], [0.0215 * k, 0.024 * k, 0.0075]);

  const line = lineMaterial();
  const smile: Point2[] = [[-0.047, 0.142], [-0.041, 0.1355], [-0.024, 0.1315], [0, 0.1302], [0.024, 0.1315], [0.041, 0.1355], [0.047, 0.142]];
  const curve = new THREE.CatmullRomCurve3(smile.map(([x, y]) => new THREE.Vector3(...facePoint(x, y, 0.0016))));
  const mouthRadius = 0.0034 * k;
  b.add(new THREE.TubeGeometry(curve, high ? 40 : 16, mouthRadius, high ? 8 : 5, false), line);
  const end = ellipsoid(mouthRadius, mouthRadius, mouthRadius, 8, 6);
  for (const t of [0, 1]) b.add(end, line, curve.getPoint(t).toArray());

  // Tongue: a rounded U hanging from under the smile, tipped slightly out of the face.
  const shape = new THREE.Shape();
  shape.moveTo(-0.022, 0);
  shape.lineTo(-0.027, -0.03);
  shape.absarc(0, -0.03, 0.027, Math.PI, 0, false);
  shape.lineTo(0.022, 0);
  shape.closePath();
  const bevel = 0.0012;
  const tongue = new THREE.ExtrudeGeometry(shape, { depth: 0.002, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: high ? 3 : 1, curveSegments: high ? 14 : 6 });
  tongue.translate(0, 0, bevel);
  const hinge = b.group(facePoint(0, 0.1295, 0), [-0.1, 0, 0], k);
  b.add(tongue, tongueMaterial(), [0, 0, 0], [0, 0, 0], [1, 1, 1], hinge);
  if (high) b.add(sharedTinyBox(), line, [0, -0.0135, 0.002 + bevel * 2 + 0.0003], [0, 0, 0], [0.0034, 0.024, 0.0012], hinge);

  // Cheeks: soft pink blush, three hatch marks, and a white shine dot above the outer side.
  const disc = new THREE.CircleGeometry(1, high ? 24 : 14);
  for (const side of [-1, 1]) {
    b.add(disc, blushMaterial(), facePoint(side * 0.181, 0.112, 0.0008), [0, 0, 0], [0.04 * k, 0.024 * k, 1]);
    b.add(disc, shineMaterial(), facePoint(side * 0.204, 0.15, 0.0012), [0, 0, 0], [0.0115 * k, 0.0082 * k, 1]);
    if (!high) continue;
    const marks: readonly Point2[] = [[-0.012, 0.0006], [-0.004, -0.0004], [0.0095, 0.0005]];
    for (const [dx, dy] of marks) {
      b.add(sharedTinyBox(), line, facePoint(side * 0.181 + side * dx, 0.112 + dy, 0.0011), [0, 0, side * 0.08], [0.0052 * k, 0.0135 * k, 0.0016]);
    }
  }
}

/* ---------------------------------------------------------------------------------------------
 * Materials. Every key carries the dish name.
 * ------------------------------------------------------------------------------------------- */

const blockMaterial = (): THREE.MeshPhysicalMaterial =>
  glaze('tofu-block', '#ffffff', { vertexColors: true, roughness: 0.55, clearcoat: 0.12, clearcoatRoughness: 0.5, sheen: 0.2, sheenColor: '#fff2dc', sheenRoughness: 0.6 });

const trayMaterial = (): THREE.MeshPhysicalMaterial =>
  glaze('tofu-tray', '#ffffff', { vertexColors: true, roughness: 0.32, specularIntensity: 0.5, clearcoat: 0.45, clearcoatRoughness: 0.18 });

const wellMaterial = (): THREE.MeshPhysicalMaterial =>
  glaze('tofu-tray-well', '#ffffff', { vertexColors: true, roughness: 0.6, specularIntensity: 0.3, clearcoat: 0 });

const soyMaterial = (): THREE.MeshPhysicalMaterial =>
  glaze('tofu-soy', '#a01508', { roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.04, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });

const bonitoMaterial = (): THREE.MeshStandardMaterial =>
  std('tofu-bonito', '#ffffff', 0.72, { vertexColors: true, side: THREE.DoubleSide });

const scallionMaterial = (): THREE.MeshStandardMaterial =>
  std('tofu-scallion', '#ffffff', 0.55, { vertexColors: true });

const eyeMaterial = (): THREE.MeshPhysicalMaterial => noShadow(glaze('tofu-eye', '#3a0c07', { roughness: 0.2 }));

const lineMaterial = (): THREE.MeshStandardMaterial => noShadow(std('tofu-line', '#5a1209', 0.45));

const tongueMaterial = (): THREE.MeshPhysicalMaterial => noShadow(glaze('tofu-tongue', '#e8401c', { roughness: 0.35, clearcoat: 0.6 }));

const shineMaterial = (): THREE.MeshBasicMaterial => noShadow(cached('tofu-shine', () => new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false })));

const blushTexture = (): THREE.Texture =>
  canvasTexture('tex:tofu-blush', 64, 64, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.62, 'rgba(255,255,255,0.8)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });

const blushMaterial = (): THREE.MeshBasicMaterial =>
  noShadow(cached('tofu-blush', () => new THREE.MeshBasicMaterial({ color: '#ff7088', map: blushTexture(), transparent: true, depthWrite: false })));

export const tofu: Recipe = (b) => {
  const high = b.detail === 'high';
  if (!b.bare) {
    b.add(traySweep(high, 0, TRAY_WELL), trayMaterial());
    b.add(traySweep(high, TRAY_WELL, TRAY_ROWS.length - 1), wellMaterial());
  }
  b.add(blockGeometry(high), blockMaterial());
  sauce(b, high);
  bonito(b, high);
  scallions(b, high);
  face(b, high);
};
