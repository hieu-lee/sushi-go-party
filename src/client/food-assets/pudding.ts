/**
 * Pudding, modelled on the Sushi Go Party card art: a soft custard flan on a glossy red plate, slumping out into a
 * wobbly foot, with a thick glossy caramel cap that runs down its sides in uneven drips and a large strawberry resting
 * on top, tilted so its tip points down to the left and its spiky green calyx faces up and to the right. The face sits
 * on the custard below the caramel: two small
 * dark eyes set wide apart under short brows that tilt up toward the middle, a wide thin smile, and a pink blush with
 * three little dashes and a white glint below each eye. The card has no variants, so every variant value builds this
 * model.
 */
import * as THREE from 'three';
import { canvasTexture, glaze, noShadow, std } from '../food-core';
import type { Builder, FoodDetail, Recipe } from '../food-core';

/** A profile point: radius, height. */
type Point2 = readonly [number, number];

/** A profile point with its vertex colour: radius, height, colour. */
type ColoredPoint = readonly [number, number, string];

const DEG = Math.PI / 180;

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Signed difference a - b wrapped into [-PI, PI]. */
const angleDelta = (a: number, b: number): number => Math.atan2(Math.sin(a - b), Math.cos(a - b));

/* ---------------------------------------------------------------------------------------------
 * Level of detail. Every tessellation choice lives here; 'low' is used on far opponent plates.
 * ------------------------------------------------------------------------------------------- */

interface DetailSettings {
  /** Segments round the plate, custard and caramel. */
  readonly segments: number;
  /** Rows per plate profile span. */
  readonly plateRows: number;
  readonly custardRows: number;
  /** Arc-length distances of the caramel rows nearest its drip edge, which shape the rounded bead. */
  readonly beadRows: readonly number[];
  /**
   * Longest arc-length step between caramel rows above the bead. It keeps the shell's chords over the custard's
   * rounded shoulder well inside the caramel's thickness, so the custard never shows through.
   */
  readonly caramelStep: number;
  readonly berrySegments: number;
  readonly berryRows: number;
  readonly seeds: boolean;
  readonly leafRows: number;
  readonly leafAcross: number;
  readonly patchSegments: number;
  readonly patchRings: number;
  /** Samples per round stroke cap and along the straight run of a stroke. */
  readonly strokeCap: number;
  readonly strokeRun: number;
  readonly strokeAcross: number;
}

const DETAIL: Readonly<Record<FoodDetail, DetailSettings>> = {
  high: {
    segments: 72, plateRows: 2, custardRows: 52, beadRows: [0, 0.0012, 0.0032, 0.006, 0.0095, 0.014], caramelStep: 0.014,
    berrySegments: 28, berryRows: 22, seeds: true, leafRows: 8, leafAcross: 4, patchSegments: 18, patchRings: 4,
    strokeCap: 4, strokeRun: 8, strokeAcross: 4,
  },
  low: {
    segments: 48, plateRows: 1, custardRows: 26, beadRows: [0, 0.0025, 0.007, 0.014], caramelStep: 0.03,
    berrySegments: 14, berryRows: 12, seeds: false, leafRows: 4, leafAcross: 2, patchSegments: 10, patchRings: 2,
    strokeCap: 2, strokeRun: 3, strokeAcross: 2,
  },
};

/* ---------------------------------------------------------------------------------------------
 * Materials and the blush texture. Every key carries the dish name.
 * ------------------------------------------------------------------------------------------- */

const MAT = {
  plate: () => glaze('pudding-plate', '#ffffff', { vertexColors: true, roughness: 0.14, clearcoat: 0.35, clearcoatRoughness: 0.1, envMapIntensity: 0.2 }),
  custard: () => glaze('pudding-custard', '#ffffff', {
    vertexColors: true, roughness: 0.38, clearcoat: 0.3, clearcoatRoughness: 0.25, emissive: '#6a3a00', emissiveIntensity: 0.2,
  }),
  caramel: () => glaze('pudding-caramel', '#ffffff', { vertexColors: true, roughness: 0.2, clearcoat: 0.8, clearcoatRoughness: 0.08, envMapIntensity: 0.6 }),
  berry: () => glaze('pudding-strawberry', '#ffffff', { vertexColors: true, roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.2, envMapIntensity: 0.5 }),
  seed: () => noShadow(std('pudding-seed', '#f6dc7c', 0.45, { emissive: '#3a2c00', emissiveIntensity: 0.35 })),
  calyx: () => std('pudding-calyx', '#ffffff', 0.5, { vertexColors: true }),
  ink: () => noShadow(glaze('pudding-face-ink', '#2c1108', { roughness: 0.22, clearcoat: 0.7, clearcoatRoughness: 0.15 })),
  blush: () => noShadow(std('pudding-blush', '#ffffff', 0.55, {
    map: blushTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
  })),
} as const;

/** The card's cheek: a soft pink oval with three short dark dashes and a white glint at its upper outer edge (+u). */
const blushTexture = (): THREE.Texture =>
  canvasTexture('tex:pudding-blush', 128, 96, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(1, h / w);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, w * 0.47);
    glow.addColorStop(0, 'rgba(255, 112, 132, 0.95)');
    glow.addColorStop(0.6, 'rgba(255, 122, 140, 0.8)');
    glow.addColorStop(1, 'rgba(255, 140, 156, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-w / 2, -w / 2, w, w);
    ctx.restore();
    ctx.strokeStyle = 'rgba(176, 38, 50, 0.92)';
    ctx.lineCap = 'round';
    ctx.lineWidth = 7;
    for (const x of [-20, 0, 20]) {
      ctx.beginPath();
      ctx.moveTo(w / 2 + x - 2, h * 0.43);
      ctx.lineTo(w / 2 + x + 2, h * 0.64);
      ctx.stroke();
    }
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(w * 0.8, h * 0.25, 7, 6, 0, 0, Math.PI * 2);
    ctx.fill();
  });

/* ---------------------------------------------------------------------------------------------
 * Mesh assembly. Every part is a grid of vertices in (u, v) with smooth normals. Triangles are
 * wound so they face along du x dv, rows can collapse to a single pole vertex at either end, and
 * u can wrap round so a surface of revolution has no seam.
 * ------------------------------------------------------------------------------------------- */

interface GridSpec {
  /** Spans along u. A wrapped grid has this many columns of vertices, an open one has one more. */
  readonly cols: number;
  /** Spans along v; there are rows + 1 rows of vertices. */
  readonly rows: number;
  readonly wrap?: boolean;
  readonly poleStart?: boolean;
  readonly poleEnd?: boolean;
  /** Writes vertex (i, j). Pole rows are sampled once, with i = 0. */
  readonly vertex: (i: number, j: number, p: THREE.Vector3, c: THREE.Color) => void;
  readonly uv?: (i: number, j: number) => Point2;
}

function grid(spec: GridSpec): THREE.BufferGeometry {
  const { cols, rows, wrap = false, poleStart = false, poleEnd = false } = spec;
  const perRow = wrap ? cols : cols + 1;
  const position: number[] = [], color: number[] = [], uv: number[] = [];
  const rowStart: number[] = [];
  const isPole = (j: number): boolean => (j === 0 && poleStart) || (j === rows && poleEnd);
  const p = new THREE.Vector3(), c = new THREE.Color();
  for (let j = 0; j <= rows; j++) {
    rowStart.push(position.length / 3);
    for (let i = 0; i < (isPole(j) ? 1 : perRow); i++) {
      c.setRGB(1, 1, 1);
      spec.vertex(i, j, p, c);
      position.push(p.x, p.y, p.z);
      color.push(c.r, c.g, c.b);
      if (spec.uv) uv.push(...spec.uv(i, j));
    }
  }
  const at = (i: number, j: number): number => (isPole(j) ? rowStart[j] : rowStart[j] + (wrap ? i % cols : i));
  const index: number[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = at(i, j), b = at(i + 1, j), c0 = at(i, j + 1), d = at(i + 1, j + 1);
      if (a !== b) index.push(a, b, c0);
      if (c0 !== d) index.push(b, d, c0);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  if (spec.uv) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Angle of column i of n round the y axis. The seam is at the back; angle 0 faces +z. */
const columnAngle = (i: number, n: number): number => Math.PI + (i / n) * Math.PI * 2;

/* ---------------------------------------------------------------------------------------------
 * Profiles. A smooth curve through control points, tabulated by arc length so lookups by arc
 * fraction, height or radius are cheap. Plain numbers only, built once and kept.
 * ------------------------------------------------------------------------------------------- */

interface ProfileSample {
  r: number;
  y: number;
}

class Profile {
  readonly r: number[] = [];
  readonly y: number[] = [];
  readonly arc: number[] = [];
  readonly length: number;

  constructor(points: readonly Point2[], samples: number) {
    const curve = new THREE.CatmullRomCurve3(points.map(([r, y]) => new THREE.Vector3(r, y, 0)), false, 'centripetal');
    const p = new THREE.Vector3();
    let total = 0;
    for (let k = 0; k <= samples; k++) {
      curve.getPoint(k / samples, p);
      if (k > 0) total += Math.hypot(p.x - this.r[k - 1], p.y - this.y[k - 1]);
      this.r.push(Math.max(0, p.x));
      this.y.push(p.y);
      this.arc.push(total);
    }
    this.length = total;
  }

  /** Radius and height at arc fraction s, from 0 at the first control point to 1 at the last. */
  at(s: number, out: ProfileSample): ProfileSample {
    const target = Math.min(1, Math.max(0, s)) * this.length;
    const k = Math.max(1, this.firstAtLeast(this.arc, target));
    const t = (target - this.arc[k - 1]) / (this.arc[k] - this.arc[k - 1] || 1);
    out.r = THREE.MathUtils.lerp(this.r[k - 1], this.r[k], t);
    out.y = THREE.MathUtils.lerp(this.y[k - 1], this.y[k], t);
    return out;
  }

  /**
   * Arc fraction where the profile first rises to height y. Used on the custard's side, where the height only rises;
   * the small dip at the rounded bottom corner lies below every height asked for.
   */
  sAtY(y: number): number {
    const k = Math.max(1, this.firstAtLeast(this.y, y));
    const t = (y - this.y[k - 1]) / (this.y[k] - this.y[k - 1] || 1);
    return THREE.MathUtils.lerp(this.arc[k - 1], this.arc[k], Math.min(1, Math.max(0, t))) / this.length;
  }

  private firstAtLeast(column: readonly number[], value: number): number {
    let lo = 0, hi = column.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (column[mid] < value) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
}

/** Revolves a coloured profile, given from the bottom centre round the outside, into a closed surface. */
function revolveColored(points: readonly ColoredPoint[], segments: number, rowsPerSpan: number): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map(([r, y]) => new THREE.Vector3(r, y, 0)), false, 'centripetal');
  const colors = points.map(([, , hex]) => new THREE.Color(hex));
  const spans = points.length - 1;
  const rows = spans * rowsPerSpan;
  const ring = Array.from({ length: rows + 1 }, (_, j) => {
    const q = curve.getPoint(j / rows);
    const span = Math.min(spans - 1, Math.floor(j / rowsPerSpan));
    return { r: Math.max(0, q.x), y: Math.max(0, q.y), color: new THREE.Color().lerpColors(colors[span], colors[span + 1], j / rowsPerSpan - span) };
  });
  return grid({
    cols: segments, rows, wrap: true, poleStart: points[0][0] === 0, poleEnd: points[spans][0] === 0,
    vertex: (i, j, p, c) => {
      const { r, y, color } = ring[j];
      const theta = columnAngle(i, segments);
      p.set(r * Math.sin(theta), y, r * Math.cos(theta));
      c.copy(color);
    },
  });
}

/* ---------------------------------------------------------------------------------------------
 * Plate. A glossy red plate on a foot ring with a broad raised rim whose outer edge catches a
 * lighter red line, and a darker red well under the pudding, as on the card.
 * ------------------------------------------------------------------------------------------- */

/** Height of the plate's floor, where the custard stands. */
const FLOOR = 0.022;

const PLATE: readonly ColoredPoint[] = [
  [0, 0.006, '#360000'], [0.2, 0.006, '#360000'], [0.226, 0, '#420000'], [0.262, 0, '#420000'], [0.282, 0.006, '#500000'],
  [0.36, 0.016, '#6c0000'], [0.425, 0.025, '#900000'], [0.441, 0.033, '#a80200'], [0.436, 0.04, '#d81a10'],
  [0.418, 0.0425, '#a80200'], [0.388, 0.0405, '#9c0000'], [0.37, 0.034, '#840000'], [0.357, 0.025, '#6c0000'],
  [0.34, FLOOR, '#5e0000'], [0.17, FLOOR, '#5e0000'], [0, FLOOR, '#5e0000'],
];

/* ---------------------------------------------------------------------------------------------
 * Custard. A flan that slumps out into a soft foot just above the plate and tapers gently to a
 * rounded shoulder and a flat top. Gentle lobes round the foot make it look soft rather than
 * turned, as on the card.
 * ------------------------------------------------------------------------------------------- */

/** Height of the custard's flat top. */
const CUSTARD_TOP = FLOOR + 0.318;

const CUSTARD: readonly Point2[] = [
  [0, FLOOR - 0.002], [0.27, FLOOR - 0.002], [0.298, FLOOR + 0.002], [0.318, FLOOR + 0.012], [0.328, FLOOR + 0.027],
  [0.326, FLOOR + 0.044], [0.315, FLOOR + 0.066], [0.304, FLOOR + 0.1], [0.295, FLOOR + 0.145], [0.286, FLOOR + 0.19],
  [0.277, FLOOR + 0.235], [0.27, CUSTARD_TOP - 0.048], [0.262, CUSTARD_TOP - 0.025], [0.248, CUSTARD_TOP - 0.011],
  [0.226, CUSTARD_TOP - 0.004], [0.15, CUSTARD_TOP - 0.001], [0, CUSTARD_TOP],
];

/** Custard colour by height: deeper amber where it meets the plate, warm butter yellow toward the top. */
const CUSTARD_COLORS: readonly (readonly [number, string])[] = [
  [FLOOR - 0.002, '#c86806'], [FLOOR + 0.012, '#d88010'], [FLOOR + 0.03, '#e8981c'], [FLOOR + 0.1, '#eca222'],
  [FLOOR + 0.22, '#f0ac2e'], [CUSTARD_TOP, '#f4b640'],
];

let custardProfile: Profile | null = null;
const custard = (): Profile => (custardProfile ??= new Profile(CUSTARD, 900));

/** Relative radial lobing, strongest at the soft foot and fading toward the top. */
function wobble(theta: number, y: number): number {
  const k = 1 - 0.8 * smoothstep(FLOOR + 0.01, FLOOR + 0.2, y);
  return k * 0.05 * (0.55 * Math.sin(3 * theta + 0.6) + 0.3 * Math.sin(5 * theta + 2.2) + 0.15 * Math.sin(8 * theta + 4.1));
}

/** Scratch sample shared by the profile lookups below; read it before the next lookup overwrites it. */
const sample: ProfileSample = { r: 0, y: 0 };

/** The custard's surface at angle theta on the profile ring of radius r0 and height y, lobes included. */
function onRing(theta: number, r0: number, y: number, out: THREE.Vector3): THREE.Vector3 {
  const r = r0 * (1 + wobble(theta, y));
  return out.set(r * Math.sin(theta), y, r * Math.cos(theta));
}

function custardPoint(theta: number, s: number, out: THREE.Vector3): THREE.Vector3 {
  custard().at(s, sample);
  return onRing(theta, sample.r, sample.y, out);
}

const du = new THREE.Vector3(), dv = new THREE.Vector3(), tmp = new THREE.Vector3();

/** Outward unit normal of the custard at (theta, s), by central differences. The flat bottom and top use the axis. */
function custardNormal(theta: number, s: number, out: THREE.Vector3): THREE.Vector3 {
  if (custard().at(s, sample).r < 0.002) return out.set(0, s > 0.5 ? 1 : -1, 0);
  const e = 1e-4;
  custardPoint(theta + e, s, du).sub(custardPoint(theta - e, s, tmp));
  custardPoint(theta, Math.min(1, s + e), dv).sub(custardPoint(theta, Math.max(0, s - e), tmp));
  return out.crossVectors(du, dv).normalize();
}

function custardGeometry(t: DetailSettings): THREE.BufferGeometry {
  const stops = CUSTARD_COLORS.map(([y, hex]) => [y, new THREE.Color(hex)] as const);
  const ring = Array.from({ length: t.custardRows + 1 }, (_, j) => {
    const { r, y } = custard().at(j / t.custardRows, sample);
    const k = stops.findIndex(([h]) => h >= y);
    const color = k <= 0 ? stops[k === 0 ? 0 : stops.length - 1][1].clone()
      : new THREE.Color().lerpColors(stops[k - 1][1], stops[k][1], (y - stops[k - 1][0]) / (stops[k][0] - stops[k - 1][0]));
    return { r, y, color };
  });
  return grid({
    cols: t.segments, rows: t.custardRows, wrap: true, poleStart: true, poleEnd: true,
    vertex: (i, j, p, c) => {
      const { r, y, color } = ring[j];
      onRing(columnAngle(i, t.segments), r, y, p);
      c.copy(color);
    },
  });
}

/* ---------------------------------------------------------------------------------------------
 * Caramel. A thick glossy shell over the custard's top that runs down its sides in uneven
 * drips. Its lower edge is a rounded bead that dives just under the custard, so it never shows a
 * gap or a raw edge. It thins and lightens toward the edge and darkens on the cap. The drips
 * keep clear of the face.
 * ------------------------------------------------------------------------------------------- */

interface Drip {
  /** Centre angle in degrees from the front (+z), positive toward +x. */
  readonly at: number;
  /** Half-width in degrees. */
  readonly width: number;
  /** How far the drip runs below the caramel's general edge. */
  readonly depth: number;
}

/** General height of the caramel's lower edge, before drips. */
const CARAMEL_EDGE = 0.228;

const DRIPS: readonly Drip[] = [
  { at: -8, width: 15, depth: 0.026 }, { at: 17, width: 9, depth: 0.014 }, { at: 57, width: 12, depth: 0.062 },
  { at: 84, width: 15, depth: 0.03 }, { at: 124, width: 17, depth: 0.046 }, { at: 163, width: 11, depth: 0.028 },
  { at: -152, width: 19, depth: 0.05 }, { at: -112, width: 13, depth: 0.03 }, { at: -80, width: 10, depth: 0.034 },
  { at: -58, width: 11, depth: 0.02 },
];

const CARAMEL_SIDE = 0.0095;
const CARAMEL_CAP = 0.012;
const CARAMEL_SINK = 0.0025;
const CARAMEL_BEAD = 0.014;

const CARAMEL_TOP_COLOR = new THREE.Color('#784010');
const CARAMEL_SIDE_COLOR = new THREE.Color('#a05a08');
const CARAMEL_EDGE_COLOR = new THREE.Color('#c8801e');

/** Height of the caramel's lower edge at angle theta. */
function dripY(theta: number): number {
  let y = CARAMEL_EDGE + 0.004 * Math.sin(11 * theta + 0.8);
  for (const d of DRIPS) {
    const x = angleDelta(theta, d.at * DEG) / (d.width * DEG);
    if (Math.abs(x) < 1) y -= d.depth * (1 - x * x) ** 2;
  }
  return y;
}

/** Shell thickness at arc distance d above the edge: a quarter-round bead rising from just under the custard. */
function caramelThickness(d: number, y: number): number {
  const body = THREE.MathUtils.lerp(CARAMEL_SIDE, CARAMEL_CAP, smoothstep(CUSTARD_TOP - 0.035, CUSTARD_TOP - 0.004, y));
  if (d >= CARAMEL_BEAD) return body;
  const x = 1 - d / CARAMEL_BEAD;
  return (body + CARAMEL_SINK) * Math.sqrt(1 - x * x) - CARAMEL_SINK;
}

/** Height of the middle of the caramel cap. */
const caramelTopY = (): number => custard().at(1, sample).y + CARAMEL_CAP;

function caramelGeometry(t: DetailSettings): THREE.BufferGeometry {
  const profile = custard();
  const bead = t.beadRows;
  const last = bead[bead.length - 1];
  const edges = Array.from({ length: t.segments }, (_, i) => profile.sAtY(dripY(columnAngle(i, t.segments))));
  const longest = Math.max(...edges.map((s0) => (1 - s0) * profile.length));
  const steps = Math.ceil((longest - last) / t.caramelStep);
  const n = new THREE.Vector3();
  return grid({
    cols: t.segments, rows: bead.length - 1 + steps, wrap: true, poleEnd: true,
    vertex: (i, j, p, c) => {
      const theta = columnAngle(i, t.segments);
      const s0 = edges[i];
      const run = (1 - s0) * profile.length;
      const d = j < bead.length ? bead[j] : last + ((j - bead.length + 1) / steps) * (run - last);
      const s = s0 + d / profile.length;
      custardPoint(theta, s, p);
      custardNormal(theta, s, n);
      p.addScaledVector(n, caramelThickness(d, p.y));
      c.lerpColors(CARAMEL_EDGE_COLOR, CARAMEL_SIDE_COLOR, smoothstep(0, 0.03, d));
      c.lerp(CARAMEL_TOP_COLOR, smoothstep(CUSTARD_TOP - 0.022, CUSTARD_TOP, p.y));
    },
  });
}

/* ---------------------------------------------------------------------------------------------
 * Face. Every feature is a small patch laid on the custard in tangent coordinates round the
 * face centre (u along the surface toward +x, v up) and lifted along the custard's normal.
 * Raised features sink just under the custard at their outline, so no edge stands proud.
 * ------------------------------------------------------------------------------------------- */

/** Height of the eyes' centres, the face's origin. */
const FACE_Y = 0.15;

const FACE_SINK = 0.0008;

const EYE = { u: 0.19, rx: 0.0172, ry: 0.0194, height: 0.0048 } as const;

/** Short brows above the eyes, tilted up toward the middle of the face. */
const BROW = { u: 0.19, v: 0.04, length: 0.04, halfWidth: 0.0042, tilt: 14 * DEG, height: 0.003 } as const;

/** A wide, thin, gently curved smile a little below the eyes. */
const MOUTH = { v: -0.018, halfLength: 0.066, sag: 0.008, halfWidth: 0.0048, height: 0.0032 } as const;

const BLUSH = { u: 0.2, v: -0.042, rx: 0.033, ry: 0.022, lift: 0.0018 } as const;

const faceNormal = new THREE.Vector3();

/** Writes the custard point at tangent coordinates (u, v) round the face centre, lifted by `lift` along the normal. */
function onCustard(u: number, v: number, lift: number, out: THREE.Vector3): THREE.Vector3 {
  const profile = custard();
  const s = profile.sAtY(FACE_Y + v);
  const theta = u / profile.at(s, sample).r;
  custardPoint(theta, s, out);
  return out.addScaledVector(custardNormal(theta, s, faceNormal), lift);
}

interface Oval {
  readonly u: number;
  readonly v: number;
  readonly rx: number;
  readonly ry: number;
  /** Lift above the custard at normalised radius rho (0 at the centre, 1 at the outline). */
  readonly lift: (rho: number) => number;
  /** Mirror the texture across u, for the left cheek. */
  readonly mirror?: boolean;
}

function oval(spec: Oval, t: DetailSettings, withUv: boolean): THREE.BufferGeometry {
  const angle = (i: number): number => (i / t.patchSegments) * Math.PI * 2;
  const rho = (j: number): number => 1 - j / t.patchRings;
  return grid({
    cols: t.patchSegments, rows: t.patchRings, wrap: true, poleEnd: true,
    vertex: (i, j, p) => {
      const a = angle(i), r = rho(j);
      onCustard(spec.u + r * Math.cos(a) * spec.rx, spec.v + r * Math.sin(a) * spec.ry, spec.lift(r), p);
    },
    uv: withUv ? (i, j) => [0.5 + 0.5 * rho(j) * Math.cos(angle(i)) * (spec.mirror ? -1 : 1), 0.5 + 0.5 * rho(j) * Math.sin(angle(i))] : undefined,
  });
}

interface Stroke {
  /** Path in tangent coordinates, parameterised close to evenly by length over [0, 1]. */
  readonly path: (k: number) => Point2;
  readonly halfWidth: number;
  readonly height: number;
}

/** A domed ink stroke with round caps, following its path over the custard. */
function stroke(spec: Stroke, t: DetailSettings): THREE.BufferGeometry {
  let length = 0;
  for (let k = 1; k <= 64; k++) {
    const [u0, v0] = spec.path((k - 1) / 64), [u1, v1] = spec.path(k / 64);
    length += Math.hypot(u1 - u0, v1 - v0);
  }
  const w = Math.min(spec.halfWidth, length / 2);
  const along: number[] = [];
  for (let q = 0; q < t.strokeCap; q++) along.push(w * (1 - Math.cos((Math.PI / 2) * (q / t.strokeCap))));
  for (let q = 0; q < t.strokeRun; q++) along.push(w + ((length - 2 * w) * q) / t.strokeRun);
  for (let q = t.strokeCap; q >= 0; q--) along.push(length - w * (1 - Math.cos((Math.PI / 2) * (q / t.strokeCap))));
  const point = new THREE.Vector2(), ahead = new THREE.Vector2(), behind = new THREE.Vector2();
  return grid({
    cols: along.length - 1, rows: t.strokeAcross,
    vertex: (i, j, p) => {
      const d = along[i];
      const k = d / length;
      point.set(...spec.path(k));
      ahead.set(...spec.path(Math.min(1, k + 1e-3))).sub(behind.set(...spec.path(Math.max(0, k - 1e-3)))).normalize();
      const end = Math.min(d, length - d);
      const half = end >= w ? w : Math.sqrt(Math.max(0, w * w - (w - end) * (w - end)));
      const a = -1 + (2 * j) / t.strokeAcross;
      const lift = (spec.height + FACE_SINK) * Math.sqrt(half / w) * (1 - a * a) - FACE_SINK;
      onCustard(point.x - ahead.y * a * half, point.y + ahead.x * a * half, lift, p);
    },
  });
}

function face(b: Builder, t: DetailSettings): void {
  const ink = MAT.ink(), blush = MAT.blush();
  const dome = (height: number) => (rho: number): number => (height + FACE_SINK) * (1 - rho * rho) - FACE_SINK;
  for (const side of [-1, 1] as const) {
    b.add(oval({ u: side * EYE.u, v: 0, rx: EYE.rx, ry: EYE.ry, lift: dome(EYE.height) }, t, false), ink);
    const dx = (BROW.length / 2) * Math.cos(BROW.tilt), dy = (BROW.length / 2) * Math.sin(BROW.tilt);
    const inner: Point2 = [side * (BROW.u - dx), BROW.v + dy], outer: Point2 = [side * (BROW.u + dx), BROW.v - dy];
    b.add(stroke({
      path: (k) => [THREE.MathUtils.lerp(inner[0], outer[0], k), THREE.MathUtils.lerp(inner[1], outer[1], k) + 0.0012 * Math.sin(Math.PI * k)],
      halfWidth: BROW.halfWidth, height: BROW.height,
    }, t), ink);
    b.add(oval({ u: side * BLUSH.u, v: BLUSH.v, rx: BLUSH.rx, ry: BLUSH.ry, lift: () => BLUSH.lift, mirror: side < 0 }, t, true), blush);
  }
  b.add(stroke({
    path: (k) => [MOUTH.halfLength * (2 * k - 1), MOUTH.v + MOUTH.sag * (2 * k - 1) ** 2],
    halfWidth: MOUTH.halfWidth, height: MOUTH.height,
  }, t), ink);
}

/* ---------------------------------------------------------------------------------------------
 * Strawberry. A large berry resting on the caramel cap, tilted about 40 degrees toward +x so its
 * tip points down to the left and its calyx faces up and to the right, as on the card. It is
 * built along its own axis (tip at the origin, calyx up +y), dotted with pale seeds, and crowned
 * with spiky sepals that hug its shoulders and curl up at their tips. The whole berry is set
 * down so its lowest point settles into the caramel.
 * ------------------------------------------------------------------------------------------- */

const BERRY: readonly Point2[] = [
  [0, 0], [0.018, 0.004], [0.036, 0.018], [0.052, 0.038], [0.066, 0.064], [0.077, 0.094], [0.084, 0.124], [0.085, 0.148],
  [0.08, 0.168], [0.068, 0.184], [0.048, 0.194], [0.026, 0.197], [0.01, 0.194], [0, 0.192],
];

/** Direction from the tip to the calyx: up and toward +x, about 40 degrees from upright, so the calyx faces up and right. */
const BERRY_AXIS = new THREE.Vector3(0.64, 0.76, 0.06).normalize();

/** Where the berry's middle sits over the cap (x, z). */
const BERRY_AT: Point2 = [-0.012, 0.03];

/** How far the berry settles into the caramel. */
const BERRY_SINK = 0.006;

const BERRY_COLORS = { tip: new THREE.Color('#900006'), body: new THREE.Color('#b00008'), top: new THREE.Color('#bc0a08') } as const;

/** Sepal lengths round the calyx. */
const SEPALS: readonly number[] = [0.1, 0.084, 0.108, 0.086, 0.098, 0.082, 0.094];

const SEPAL = { width: 0.013, thickness: 0.0035, curl: 0.75 } as const;

const LEAF_BASE = new THREE.Color('#3c8a27');
const LEAF_TIP = new THREE.Color('#9bd54c');

let berryProfile: Profile | null = null;
const berry = (): Profile => (berryProfile ??= new Profile(BERRY, 600));

let widestRing = -1;
/** Index of the berry profile's widest sample. */
const berryWidest = (): number => {
  if (widestRing < 0) widestRing = berry().r.indexOf(Math.max(...berry().r));
  return widestRing;
};

/** Relative radial lobing of the berry, so it is not perfectly round; none at the tip and the calyx. */
const berryLobes = (phi: number, s: number): number => 1 + 0.035 * Math.sin(3 * phi + 0.4) * Math.sin(Math.PI * s);

function berryPoint(phi: number, s: number, out: THREE.Vector3): THREE.Vector3 {
  berry().at(s, sample);
  const r = sample.r * berryLobes(phi, s);
  return out.set(r * Math.sin(phi), sample.y, r * Math.cos(phi));
}

/**
 * Height of the berry's upper surface over the point (x, z) of its own frame, lobes included, for laying the sepals
 * on its shoulders. Past the widest ring it falls away gently, so the sepal tips stand clear of the berry.
 */
function berryTopAt(x: number, z: number): number {
  const p = berry();
  const phi = Math.atan2(x, z), rho = Math.hypot(x, z);
  const radius = (k: number): number => p.r[k] * berryLobes(phi, p.arc[k] / p.length);
  // Above the widest ring the radius only shrinks toward the calyx, so the ring at rho is found by bisection.
  let lo = berryWidest(), hi = p.r.length - 1;
  if (rho >= radius(lo)) return p.y[lo] - (rho - radius(lo)) * 0.4;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (radius(mid) >= rho) lo = mid;
    else hi = mid;
  }
  return THREE.MathUtils.lerp(p.y[lo], p.y[hi], (radius(lo) - rho) / (radius(lo) - radius(hi) || 1));
}

function berryBody(t: DetailSettings): THREE.BufferGeometry {
  return grid({
    cols: t.berrySegments, rows: t.berryRows, wrap: true, poleStart: true, poleEnd: true,
    vertex: (i, j, p, c) => {
      const s = j / t.berryRows;
      berryPoint(columnAngle(i, t.berrySegments), s, p);
      c.lerpColors(BERRY_COLORS.tip, BERRY_COLORS.body, smoothstep(0, 0.35, s)).lerp(BERRY_COLORS.top, smoothstep(0.75, 1, s));
    },
  });
}

/** How far each seed's centre stands off the berry; its base stays sunk below the faceted surface. */
const SEED_LIFT = 0.0006;

/** Pale seeds in staggered rings, each a tiny oval half sunk into the berry with its long axis along the berry. */
function seeds(b: Builder, parent: THREE.Object3D): void {
  const geometry = new THREE.IcosahedronGeometry(1, 0);
  const material = MAT.seed();
  const p = new THREE.Vector3(), n = new THREE.Vector3(), along = new THREE.Vector3(), across = new THREE.Vector3();
  const ahead = new THREE.Vector3(), behind = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const rings = 7;
  for (let k = 0; k < rings; k++) {
    const s = 0.14 + (k * (0.84 - 0.14)) / (rings - 1);
    const count = Math.max(4, Math.round((Math.PI * 2 * berry().at(s, sample).r) / 0.036));
    for (let m = 0; m < count; m++) {
      const phi = ((m + (k % 2) * 0.5) / count) * Math.PI * 2;
      const e = 1e-3;
      berryPoint(phi, s, p);
      along.subVectors(berryPoint(phi, s + e, ahead), berryPoint(phi, s - e, behind)).normalize();
      across.subVectors(berryPoint(phi + e, s, ahead), berryPoint(phi - e, s, behind)).normalize();
      n.crossVectors(across, along).normalize();
      across.crossVectors(along, n);
      const seed = b.add(geometry, material, [p.x + n.x * SEED_LIFT, p.y + n.y * SEED_LIFT, p.z + n.z * SEED_LIFT], [0, 0, 0], [0.0032, 0.005, 0.0022], parent);
      seed.quaternion.setFromRotationMatrix(basis.makeBasis(across, along, n));
    }
  }
}

/** One sepal: a thin pointed leaf from the calyx's middle out over the shoulder, curling up at its tip. */
function sepal(phi: number, length: number, t: DetailSettings): THREE.BufferGeometry[] {
  const radial = new THREE.Vector3(Math.sin(phi), 0, Math.cos(phi));
  const lateral = new THREE.Vector3(-Math.cos(phi), 0, Math.sin(phi));
  const half = (k: number): number => SEPAL.width * (k < 0.3 ? 0.45 + 0.55 * Math.sin((Math.PI / 2) * (k / 0.3)) : Math.pow((1 - k) / 0.7, 0.85));
  const surface = (sign: 1 | -1) => (k: number, a: number, p: THREE.Vector3, c: THREE.Color): void => {
    p.copy(radial).multiplyScalar(0.003 + length * k).addScaledVector(lateral, a * half(k));
    const lift = length * SEPAL.curl * smoothstep(0.3, 1, k) ** 1.6;
    p.y = berryTopAt(p.x, p.z) + SEPAL.thickness * 0.6 + lift + sign * (SEPAL.thickness / 2) * (1 - a * a) * (1 - k * 0.7);
    c.lerpColors(LEAF_BASE, LEAF_TIP, smoothstep(0.1, 1, k));
  };
  const top = surface(1), bottom = surface(-1);
  return [
    grid({ cols: t.leafAcross, rows: t.leafRows, vertex: (i, j, p, c) => top(j / t.leafRows, -1 + (2 * i) / t.leafAcross, p, c) }),
    grid({ cols: t.leafRows, rows: t.leafAcross, vertex: (i, j, p, c) => bottom(i / t.leafRows, -1 + (2 * j) / t.leafAcross, p, c) }),
  ];
}

function strawberry(b: Builder, t: DetailSettings): void {
  const tilt = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), BERRY_AXIS);
  const body = berryBody(t);
  const pos = body.getAttribute('position');
  let lowest = Infinity;
  const v = new THREE.Vector3();
  for (let k = 0; k < pos.count; k++) lowest = Math.min(lowest, v.fromBufferAttribute(pos, k).applyQuaternion(tilt).y);
  const mid = new THREE.Vector3(0, berry().at(0.5, sample).y, 0).applyQuaternion(tilt);
  const group = b.group([BERRY_AT[0] - mid.x, caramelTopY() - BERRY_SINK - lowest, BERRY_AT[1] - mid.z]);
  group.quaternion.copy(tilt);
  b.add(body, MAT.berry(), [0, 0, 0], [0, 0, 0], [1, 1, 1], group);
  if (t.seeds) seeds(b, group);
  const calyx = MAT.calyx();
  SEPALS.forEach((length, k) => {
    for (const leaf of sepal((k / SEPALS.length) * Math.PI * 2 + 0.3, length, t)) b.add(leaf, calyx, [0, 0, 0], [0, 0, 0], [1, 1, 1], group);
  });
  const top = berryTopAt(0, 0);
  const stem = new THREE.CylinderGeometry(0.0042, 0.0058, 0.026, 6);
  const green = Array.from({ length: stem.getAttribute('position').count }, () => LEAF_BASE.toArray()).flat();
  stem.setAttribute('color', new THREE.Float32BufferAttribute(green, 3));
  b.add(stem, calyx, [0.002, top + 0.012, 0], [0, 0, -0.25], [1, 1, 1], group);
}

/* ---------------------------------------------------------------------------------------------
 * Assembly.
 * ------------------------------------------------------------------------------------------- */

export const pudding: Recipe = (b) => {
  const t = DETAIL[b.detail];
  if (!b.bare) b.add(revolveColored(PLATE, t.segments, t.plateRows), MAT.plate());
  b.add(custardGeometry(t), MAT.custard());
  b.add(caramelGeometry(t), MAT.caramel());
  face(b, t);
  strawberry(b, t);
};
