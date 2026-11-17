/**
 * Special Order, modelled on the Sushi Go Party card art: a broad cream glazed cloche on a terracotta saucer, with a
 * round brown knob on a short neck rising from a red-brown collar. The cloche is the face: two olive dot eyes, a sage
 * green D-shaped smile, and a soft pink blush with a small white glint on each cheek. The card's rainbow background is
 * kept as eight nested bands on a wall that stands on the saucer floor and wraps round the back of the cloche, so from
 * the front and the card's raised view the bands ring the dome, with the knob in front of the inner bands, as on the
 * card. The card has no variants, so every
 * variant value builds this model.
 */
import * as THREE from 'three';
import { cached, canvasTexture, glaze, noShadow } from '../food-core';
import type { FoodDetail, Recipe } from '../food-core';

/** A profile point: radius, height. */
type Point2 = readonly [number, number];

/** A profile point with its vertex colour: radius, height, colour. */
type ColoredPoint = readonly [number, number, string];

const DEG = Math.PI / 180;

const color = (hex: string): THREE.Color => new THREE.Color(hex);

const WHITE = new THREE.Color('#ffffff');

/* ---------------------------------------------------------------------------------------------
 * Mesh assembly. Every custom part is written through MeshData, which winds each triangle to face
 * along its vertex normals, so no part depends on hand-ordered indices.
 * ------------------------------------------------------------------------------------------- */

class MeshData {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly colors: number[] = [];
  private readonly uvs: number[] = [];
  private readonly index: number[] = [];

  vertex(p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color = WHITE, u = 0, v = 0): number {
    this.position.push(p.x, p.y, p.z);
    this.normal.push(n.x, n.y, n.z);
    this.colors.push(c.r, c.g, c.b);
    this.uvs.push(u, v);
    return this.position.length / 3 - 1;
  }

  /** Adds a triangle wound so its face points along its vertex normals. Degenerate triangles are dropped. */
  tri(a: number, b: number, c: number): void {
    const p = this.position, n = this.normal;
    const e1x = p[b * 3] - p[a * 3], e1y = p[b * 3 + 1] - p[a * 3 + 1], e1z = p[b * 3 + 2] - p[a * 3 + 2];
    const e2x = p[c * 3] - p[a * 3], e2y = p[c * 3 + 1] - p[a * 3 + 1], e2z = p[c * 3 + 2] - p[a * 3 + 2];
    const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
    if (cx * cx + cy * cy + cz * cz < 1e-20) return;
    const hx = n[a * 3] + n[b * 3] + n[c * 3], hy = n[a * 3 + 1] + n[b * 3 + 1] + n[c * 3 + 1], hz = n[a * 3 + 2] + n[b * 3 + 2] + n[c * 3 + 2];
    if (cx * hx + cy * hy + cz * hz < 0) this.index.push(a, c, b);
    else this.index.push(a, b, c);
  }

  /** Two triangles over the quad a-b-c-d, given in order round its edge. */
  quad(a: number, b: number, c: number, d: number): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /** `smooth` replaces the given normals with ones averaged over the triangles; otherwise they are kept. */
  build(smooth = false): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setIndex(this.index);
    if (smooth) geometry.computeVertexNormals();
    return geometry;
  }
}

/* ---------------------------------------------------------------------------------------------
 * Surfaces of revolution built from runs of profile points. Normals follow the profile inside a
 * run, and runs meet at hard edges. The seam is at the back, so texture u = 0.5 is the front (+z).
 * ------------------------------------------------------------------------------------------- */

interface Row {
  readonly r: number;
  readonly y: number;
  readonly nr: number;
  readonly ny: number;
  readonly v: number;
  readonly color: THREE.Color;
}

/** Rows of one smooth run. Normals face right of the profile's direction, so a profile running up the outside faces out. */
function runRows(points: readonly ColoredPoint[], v0 = 0, v1 = 0): Row[] {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    const [r0, y0] = points[i - 1], [r1, y1] = points[i];
    lengths.push(lengths[i - 1] + Math.hypot(r1 - r0, y1 - y0));
  }
  const total = lengths[lengths.length - 1] || 1;
  return points.map(([r, y, hex], i) => {
    const [r0, y0] = points[Math.max(0, i - 1)], [r1, y1] = points[Math.min(points.length - 1, i + 1)];
    const length = Math.hypot(r1 - r0, y1 - y0) || 1;
    return { r, y, nr: (y1 - y0) / length, ny: -(r1 - r0) / length, v: THREE.MathUtils.lerp(v0, v1, lengths[i] / total), color: color(hex) };
  });
}

function revolve(rows: readonly Row[], segments: number): THREE.BufferGeometry {
  const mesh = new MeshData();
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const theta = Math.PI + u * Math.PI * 2;
    const s = Math.sin(theta), c = Math.cos(theta);
    for (const row of rows) mesh.vertex(p.set(row.r * s, row.y, row.r * c), n.set(row.nr * s, row.ny, row.nr * c), row.color, u, row.v);
  }
  const count = rows.length;
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < count - 1; j++) {
      const a = i * count + j, b = a + count;
      mesh.quad(a, b, b + 1, a + 1);
    }
  }
  return mesh.build();
}

/* ---------------------------------------------------------------------------------------------
 * Saucer. A shallow terracotta saucer on a foot ring, with a flat floor, a raised rim and a rounded
 * outer edge that catches a lighter orange line, as on the card.
 * ------------------------------------------------------------------------------------------- */

const SAUCER_FLOOR = 0.022;

/** Outer radius of the saucer's rounded edge, the widest point of the dish. */
const SAUCER_RADIUS = 0.441;

const SAUCER_UNDERSIDE: readonly ColoredPoint[] = [[0, 0.007, '#4d1c09'], [0.24, 0.007, '#4d1c09']];

const SAUCER_FOOT: readonly ColoredPoint[] = [
  [0.24, 0.007, '#5c240b'], [0.247, 0.003, '#5c240b'], [0.256, 0, '#5c240b'], [0.284, 0, '#5c240b'], [0.292, 0.003, '#5c240b'], [0.298, 0.007, '#5c240b'],
];

/** From the foot ring out under the rim, round the outer edge and down the inside of the rim to the floor. */
const SAUCER_RIM: readonly ColoredPoint[] = [
  [0.298, 0.007, '#66280b'], [0.37, 0.012, '#6f2c0b'], [0.415, 0.02, '#7a300c'], [0.432, 0.027, '#8a3a10'],
  [0.4385, 0.0315, '#aa5d2c'], [SAUCER_RADIUS, 0.0365, '#c27a45'], [0.4405, 0.0412, '#bb703b'], [0.437, 0.0446, '#a65522'],
  [0.431, 0.0462, '#9c4b1c'], [0.422, 0.0456, '#944418'], [0.41, 0.0408, '#8d3d13'], [0.397, 0.0315, '#8a3b12'],
  [0.389, 0.0245, '#8b3c12'], [0.385, SAUCER_FLOOR, '#8b3c12'],
];

const SAUCER_TOP: readonly ColoredPoint[] = [[0.385, SAUCER_FLOOR, '#8b3c12'], [0.2, SAUCER_FLOOR, '#8e3e12'], [0, SAUCER_FLOOR, '#8e3e12']];

const saucerGeometry = (segments: number): THREE.BufferGeometry =>
  revolve([...runRows(SAUCER_UNDERSIDE), ...runRows(SAUCER_FOOT), ...runRows(SAUCER_RIM), ...runRows(SAUCER_TOP)], segments);

/* ---------------------------------------------------------------------------------------------
 * Cloche. A small rolled lip at the base, near-vertical lower walls that bulge slightly to their
 * widest at the equator, then a full rounded cap with broad shoulders. Proportions are measured from
 * the card: the dome is 0.78 as wide as the saucer and about 1.14 times as tall as its radius.
 * ------------------------------------------------------------------------------------------- */

/** The cloche base sits a little below the saucer floor so it meets the saucer without a gap. */
const DOME_BASE = SAUCER_FLOOR - 0.002;

const DOME = { radius: 0.343, equator: 0.09, cap: 0.3, exponent: 2.45 } as const;

/** The rolled lip at the base, as (radius, height above the base). */
const DOME_LIP: readonly Point2[] = [[0.322, 0], [0.332, 0.0005], [0.3375, 0.004], [0.339, 0.0095], [0.337, 0.015], [0.3345, 0.0195]];

function domeBodyCurve(): THREE.CatmullRomCurve3 {
  const points: THREE.Vector3[] = [[0.3345, 0.0195], [0.3365, 0.032], [0.3405, 0.058]].map(([r, h]) => new THREE.Vector3(r, h, 0));
  const steps = 14;
  for (let k = 0; k <= steps; k++) {
    const t = (k / steps) * (Math.PI / 2);
    const e = 2 / DOME.exponent;
    points.push(new THREE.Vector3(DOME.radius * Math.cos(t) ** e, DOME.equator + DOME.cap * Math.sin(t) ** e, 0));
  }
  points[points.length - 1].x = 0;
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  curve.arcLengthDivisions = 2000;
  return curve;
}

interface DomeTable {
  /** Arc length along the body from the top of the lip, with the radius and height (above the base) there. */
  readonly s: Float64Array;
  readonly r: Float64Array;
  readonly h: Float64Array;
  readonly lipLength: number;
  readonly bodyLength: number;
}

let domeTable: DomeTable | null = null;

/** The cloche body sampled densely by arc length. Built on first use; it holds plain numbers, not GPU resources. */
function dome(): DomeTable {
  if (domeTable) return domeTable;
  const curve = domeBodyCurve();
  const points = curve.getSpacedPoints(1200);
  const bodyLength = curve.getLength();
  let lipLength = 0;
  for (let i = 1; i < DOME_LIP.length; i++) lipLength += Math.hypot(DOME_LIP[i][0] - DOME_LIP[i - 1][0], DOME_LIP[i][1] - DOME_LIP[i - 1][1]);
  domeTable = {
    s: Float64Array.from(points, (_, i) => (i / (points.length - 1)) * bodyLength),
    r: Float64Array.from(points, (p) => p.x),
    h: Float64Array.from(points, (p) => p.y),
    lipLength,
    bodyLength,
  };
  return domeTable;
}

/** Fraction of the texture's height taken by the lip; the body fills the rest. */
const lipV = (): number => dome().lipLength / (dome().lipLength + dome().bodyLength);

/** Texture row of an arc length along the body. */
const bodyV = (s: number): number => lipV() + (1 - lipV()) * (s / dome().bodyLength);

/** Index of the last table entry at or below `value` in a rising column. */
function search(column: Float64Array, value: number): number {
  let lo = 0, hi = column.length - 1;
  if (value <= column[0]) return 0;
  if (value >= column[hi]) return hi - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (column[mid] <= value) lo = mid;
    else hi = mid;
  }
  return lo;
}

interface DomeSample {
  r: number;
  h: number;
  /** Unit tangent up the profile. */
  dr: number;
  dh: number;
}

const sample: DomeSample = { r: 0, h: 0, dr: 0, dh: 1 };

/** Radius, height and profile tangent at arc length `s` along the body. Reuses one result object. */
function domeAt(s: number): DomeSample {
  const t = dome();
  const i = search(t.s, s);
  const f = THREE.MathUtils.clamp((s - t.s[i]) / (t.s[i + 1] - t.s[i]), 0, 1);
  const dr = t.r[i + 1] - t.r[i], dh = t.h[i + 1] - t.h[i];
  const length = Math.hypot(dr, dh) || 1;
  sample.r = t.r[i] + dr * f;
  sample.h = t.h[i] + dh * f;
  sample.dr = dr / length;
  sample.dh = dh / length;
  return sample;
}

/** Arc length along the body at a height above the base. The body rises the whole way, so heights are unique. */
function sAtHeight(h: number): number {
  const t = dome();
  const i = search(t.h, h);
  return THREE.MathUtils.lerp(t.s[i], t.s[i + 1], THREE.MathUtils.clamp((h - t.h[i]) / (t.h[i + 1] - t.h[i]), 0, 1));
}

/** Height above the base where the cap has radius `r` (for r up to the equator radius). */
function capHeightAt(r: number): number {
  const t = dome();
  for (let i = t.r.length - 1; i > 0; i--) {
    if (t.r[i - 1] >= r) return THREE.MathUtils.lerp(t.h[i], t.h[i - 1], (r - t.r[i]) / (t.r[i - 1] - t.r[i]));
  }
  return t.h[0];
}

/** Point on the cloche at angle `alpha` (0 at the front, toward +x) and body arc length `s`, lifted along the normal. */
function onDome(alpha: number, s: number, lift: number, out: THREE.Vector3, normal?: THREE.Vector3): THREE.Vector3 {
  const { r, h, dr, dh } = domeAt(s);
  const sa = Math.sin(alpha), ca = Math.cos(alpha);
  const nx = dh * sa, ny = -dr, nz = dh * ca;
  normal?.set(nx, ny, nz);
  return out.set(r * sa + nx * lift, DOME_BASE + h + ny * lift, r * ca + nz * lift);
}

/** The cloche takes its colour from the glaze texture, so its rows carry plain white. */
function domeGeometry(rows: number, segments: number): THREE.BufferGeometry {
  const lip: ColoredPoint[] = DOME_LIP.map(([r, h]) => [r, DOME_BASE + h, '#ffffff']);
  const body: ColoredPoint[] = Array.from({ length: rows + 1 }, (_, k) => {
    const { r, h } = domeAt((k / rows) * dome().bodyLength);
    return [r, DOME_BASE + h, '#ffffff'];
  });
  return revolve([...runRows(lip, 0, lipV()), ...runRows(body, lipV(), 1)], segments);
}

/* ---------------------------------------------------------------------------------------------
 * Face. Positions and sizes were measured on the card and tuned side by side with it from the card's
 * raised view: eyes 0.25 apart just above the middle of the cloche, a smile 0.08 wide between them,
 * and blush and glints just outside and below the eyes. All features are painted in the glaze; on high detail the eyes and
 * smile are also raised as low glossy inlays over their paint. The viewer's left is -x.
 * ------------------------------------------------------------------------------------------- */

interface Feature {
  /** Angle round the cloche from the front (positive toward +x) and height above the base of its local origin. */
  readonly alpha: number;
  readonly h: number;
  /** Outline in local surface units (along the wall, up the wall), for angle phi round the outline. */
  readonly outline: (phi: number) => Point2;
  /** A point inside the outline that the inlay's rings shrink toward. */
  readonly centre: Point2;
  /** Colour of the paint and of the raised inlay over it. */
  readonly ink: string;
  /** How far the inlay's middle stands off the wall. */
  readonly height: number;
}

const ellipse = (rx: number, ry: number) => (phi: number): Point2 => [rx * Math.cos(phi), ry * Math.sin(phi)];

/** The card's smile: a flat top edge with a round bottom, as a half disc. The local origin is the middle of the top edge. */
const smile = (halfWidth: number, depth: number, crown: number) => (phi: number): Point2 => {
  const s = Math.sin(phi);
  return [halfWidth * Math.cos(phi), s >= 0 ? crown * s : depth * s];
};

const EYE_ALPHA = 23.5 * DEG;
const EYE_H = 0.25;

const eye = (side: -1 | 1): Feature => ({
  alpha: side * EYE_ALPHA, h: EYE_H, outline: ellipse(0.0245, 0.0255), centre: [0, 0], ink: '#96924e', height: 0.0045,
});

const FEATURES: readonly Feature[] = [
  eye(-1),
  eye(1),
  { alpha: 0, h: 0.234, outline: smile(0.0405, 0.05, 0.004), centre: [0, -0.021], ink: '#89a651', height: 0.0038 },
];

/** Soft pink cheeks, centred below and outside the eyes, each with a small white glint at its upper outer edge. */
const BLUSH = { alpha: 26.5 * DEG, h: 0.207, rx: 0.052, ry: 0.031, core: '#e15e78', edge: 'rgba(240, 140, 156, 0)' } as const;
const GLINT = { alpha: 31 * DEG, h: 0.236, r: 0.0085, paint: '#fffbef' } as const;

/** Local surface offsets to an angle round the cloche and an arc length along it. */
function featureAt(f: Pick<Feature, 'alpha' | 'h'>, [lx, ly]: Point2): [number, number] {
  const s0 = sAtHeight(f.h);
  return [f.alpha + lx / domeAt(s0).r, s0 + ly];
}

/** A raised inlay: rings shrinking from the outline to the centre, domed in the middle and sunk below the wall at the edge. */
function inlayGeometry(features: readonly Feature[], { rings: ringCount, around, sink }: InlaySpec): THREE.BufferGeometry {
  const mesh = new MeshData();
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (const f of features) {
    const tint = color(f.ink);
    const vertexAt = (rho: number, phi: number): number => {
      const [ox, oy] = f.outline(phi);
      const [cx, cy] = f.centre;
      const [alpha, s] = featureAt(f, [cx + (ox - cx) * rho, cy + (oy - cy) * rho]);
      const lift = (f.height + sink) * Math.sqrt(Math.max(0, 1 - rho * rho)) - sink;
      onDome(alpha, s, lift, p, n);
      return mesh.vertex(p, n, tint);
    };
    const centre = vertexAt(0, 0);
    const rings: number[][] = [];
    for (let i = 1; i <= ringCount; i++) {
      const rho = Math.sin(((i / ringCount) * Math.PI) / 2);
      rings.push(Array.from({ length: around }, (_, j) => vertexAt(rho, (j / around) * Math.PI * 2)));
    }
    for (let j = 0; j < around; j++) {
      const k = (j + 1) % around;
      mesh.tri(centre, rings[0][j], rings[0][k]);
      for (let i = 1; i < ringCount; i++) mesh.quad(rings[i - 1][j], rings[i][j], rings[i][k], rings[i - 1][k]);
    }
  }
  return mesh.build(true);
}

/* ---------------------------------------------------------------------------------------------
 * Cloche glaze: one canvas texture holding the cream body (whiter rolled lip, a slightly greener
 * band just above it, a paler crown), the blush, the glints, and the painted eyes and smile.
 * ------------------------------------------------------------------------------------------- */

const TEXTURE = { width: 1024, height: 512 } as const;

/** Glaze colour by height above the base, sampled from the card and tuned against renders under the scene lights. */
const BODY_STOPS: readonly (readonly [number, string])[] = [
  [0.019, '#cdd57d'], [0.045, '#d6dc8f'], [0.1, '#dce19a'], [0.28, '#e2e6a6'], [0.35, '#e8eab4'], [0.4, '#ecedbe'],
];

const LIP_COLOR = '#f8f8e6';

const scratchColor = new THREE.Color();

function bodyColor(h: number, out: THREE.Color): THREE.Color {
  const last = BODY_STOPS.length - 1;
  if (h <= BODY_STOPS[0][0]) return out.set(BODY_STOPS[0][1]);
  for (let i = 0; i < last; i++) {
    const [h0, c0] = BODY_STOPS[i], [h1, c1] = BODY_STOPS[i + 1];
    if (h <= h1) return out.set(c0).lerp(scratchColor.set(c1), (h - h0) / (h1 - h0));
  }
  return out.set(BODY_STOPS[last][1]);
}

function clocheTexture(): THREE.Texture {
  return canvasTexture('tex:special-order-cloche', TEXTURE.width, TEXTURE.height, (ctx, w, h) => {
    const t = dome();
    const total = t.lipLength + t.bodyLength;
    const c = new THREE.Color();
    for (let y = 0; y < h; y++) {
      const along = (1 - (y + 0.5) / h) * total - t.lipLength;
      ctx.fillStyle = along < 0 ? LIP_COLOR : `#${bodyColor(domeAt(along).h, c).getHexString(THREE.SRGBColorSpace)}`;
      ctx.fillRect(0, y, w, 1);
    }
    /** Canvas position of a local offset on a feature. */
    const toCanvas = (f: Pick<Feature, 'alpha' | 'h'>, local: Point2): Point2 => {
      const [alpha, s] = featureAt(f, local);
      return [(0.5 + alpha / (Math.PI * 2)) * w, (1 - bodyV(s)) * h];
    };
    /** Canvas pixels per surface unit, round the cloche and along it, at a feature. */
    const scale = (f: Pick<Feature, 'h'>): Point2 => [w / (Math.PI * 2 * domeAt(sAtHeight(f.h)).r), (h * (1 - lipV())) / t.bodyLength];
    for (const side of [-1, 1] as const) {
      const blush = { alpha: side * BLUSH.alpha, h: BLUSH.h };
      const [bx, by] = toCanvas(blush, [0, 0]);
      const [sx, sy] = scale(blush);
      ctx.save();
      ctx.translate(bx, by);
      ctx.scale(1, (BLUSH.ry * sy) / (BLUSH.rx * sx));
      const radius = BLUSH.rx * sx;
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
      g.addColorStop(0, BLUSH.core);
      g.addColorStop(0.26, BLUSH.core);
      g.addColorStop(1, BLUSH.edge);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      const glint = { alpha: side * GLINT.alpha, h: GLINT.h };
      const [gx, gy] = toCanvas(glint, [0, 0]);
      const [gsx, gsy] = scale(glint);
      ctx.fillStyle = GLINT.paint;
      ctx.beginPath();
      ctx.ellipse(gx, gy, GLINT.r * gsx, GLINT.r * gsy, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const f of FEATURES) {
      ctx.fillStyle = f.ink;
      ctx.beginPath();
      for (let j = 0; j < 64; j++) {
        const [x, y] = toCanvas(f, f.outline((j / 64) * Math.PI * 2));
        if (j === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
    }
  });
}

/* ---------------------------------------------------------------------------------------------
 * Knob, neck and collar: a red-brown collar following the crown, darker toward its middle with a
 * lighter outer ring, a short dark neck, and a round glossy brown knob, as on the card.
 * ------------------------------------------------------------------------------------------- */

const COLLAR = { radius: 0.1065, thickness: 0.011 } as const;
const NECK = { radius: 0.017, height: 0.03 } as const;
const KNOB_RADIUS = 0.05;

/** Height of the collar's top surface at the middle, where the neck rises. */
const collarTop = (): number => DOME_BASE + capHeightAt(0) + COLLAR.thickness;

function collarGeometry(segments: number): THREE.BufferGeometry {
  const on = (r: number, lift: number): number => DOME_BASE + capHeightAt(r) + lift;
  const top = collarTop();
  const ring: ColoredPoint[] = [
    [COLLAR.radius - 0.004, on(COLLAR.radius - 0.004, -0.002), '#8a4320'],
    [COLLAR.radius, on(COLLAR.radius, 0.003), '#9a4f24'],
    [COLLAR.radius - 0.0025, on(COLLAR.radius - 0.0025, 0.0078), '#9e5226'],
    [COLLAR.radius - 0.009, on(COLLAR.radius - 0.009, 0.0098), '#8f4219'],
    [0.074, on(0.074, 0.0106), '#7e300d'],
    [0.046, on(0.046, COLLAR.thickness), '#6c2108'],
    [0.026, top, '#621a05'],
  ];
  const neck: ColoredPoint[] = [
    [0.026, top, '#621a05'], [0.021, top + 0.0025, '#5e1d07'], [NECK.radius + 0.0012, top + 0.008, '#5c1f09'], [NECK.radius, top + NECK.height, '#62240c'],
  ];
  return revolve([...runRows(ring), ...runRows(neck)], segments);
}

function knobGeometry([widthSegments, heightSegments]: readonly [number, number]): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(KNOB_RADIUS, widthSegments, heightSegments);
  // The ball sits over the top of the neck, swallowing it, so the neck shows only just above the collar, as on the card.
  const centreY = collarTop() + NECK.height + KNOB_RADIUS * 0.72;
  geometry.translate(0, centreY, 0);
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const top = color('#a9693f'), bottom = color('#733619'), c = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    c.copy(bottom).lerp(top, THREE.MathUtils.clamp((position.getY(i) - centreY) / KNOB_RADIUS * 0.5 + 0.5, 0, 1));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/* ---------------------------------------------------------------------------------------------
 * Rainbow. The card's background rainbow has eight equal bands, violet innermost:
 * violet, mint, blue, green, lime, yellow, orange, red. Here the bands are nested arches on a thin
 * wall that wraps round the back of the cloche, standing on the saucer floor between the cloche and
 * the rim and leaning gently outward as it rises, so the bands face the raised card and table views.
 * The arches are low with full shoulders, so from the card's raised view the bands ring the crown,
 * the knob sits in front of the mint and blue bands as on the card, and the violet band stays behind
 * the cloche, showing at its shoulders from higher and oblique views. The wall is always outside the
 * cloche, so the two never meet.
 * ------------------------------------------------------------------------------------------- */

const RAINBOW = ['#b675e9', '#9bfcb5', '#63a9ff', '#3ef8a4', '#c3ff1f', '#f5ff48', '#feb92d', '#fe3420'] as const;

/**
 * `radius` is the middle of the wall at the saucer floor, and the wall's radius grows by `lean` per unit of height.
 * Band k runs between the half superellipses (span + k band, rise + k band) and the next, measured from the back as
 * an arc along the wall at the floor and up from the floor; `exponent` above 2 fills out their shoulders. The feet
 * sink `sink` into the floor.
 */
const ARCH = { radius: 0.37, lean: 0.2, thickness: 0.016, band: 0.03, span: 0.317, rise: 0.2, exponent: 2.8, sink: 0.004 } as const;

function archGeometry(samples: number): THREE.BufferGeometry {
  const mesh = new MeshData();
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  const slant = Math.hypot(1, ARCH.lean);
  /** Point at arc `u` from the back (positive toward +x), height `y`, and depth `d` out from the wall's middle. */
  const at = (u: number, y: number, d: number): THREE.Vector3 => {
    const phi = u / ARCH.radius, r = ARCH.radius + ARCH.lean * (y - SAUCER_FLOOR) + d;
    return p.set(r * Math.sin(phi), y, -r * Math.cos(phi));
  };
  /** The wall's normal at arc `u`, facing out from the cloche (side 1) or toward it (side -1). */
  const across = (u: number, side: -1 | 1): THREE.Vector3 => {
    const phi = u / ARCH.radius;
    return n.set(Math.sin(phi), -ARCH.lean, -Math.cos(phi)).multiplyScalar(side / slant);
  };
  /** In-wall direction for a direction (nu along the wall, ny up the wall) at arc `u`. */
  const inWall = (u: number, nu: number, ny: number): THREE.Vector3 => {
    const phi = u / ARCH.radius, sp = Math.sin(phi), cp = Math.cos(phi);
    return n.set(nu * cp + (ny * ARCH.lean * sp) / slant, ny / slant, nu * sp - (ny * ARCH.lean * cp) / slant).normalize();
  };
  /** Point on band edge k at step i: the half superellipse from foot to foot, with a straight drop into the floor at each end. */
  const last = samples + 2;
  const edge = (k: number, i: number): Point2 => {
    const a = ARCH.span + k * ARCH.band, b = ARCH.rise + k * ARCH.band;
    if (i === 0) return [a, SAUCER_FLOOR - ARCH.sink];
    if (i === last) return [-a, SAUCER_FLOOR - ARCH.sink];
    const t = ((i - 1) / samples) * Math.PI;
    const c = Math.cos(t), e = 2 / ARCH.exponent;
    return [a * Math.sign(c) * Math.abs(c) ** e, SAUCER_FLOOR + b * Math.sin(t) ** e];
  };
  const half = ARCH.thickness / 2;
  const bandU = (k: number): number => (k + 0.5) / RAINBOW.length;
  RAINBOW.forEach((_, k) => {
    for (const side of [-1, 1] as const) {
      const inner: number[] = [], outer: number[] = [];
      for (let i = 0; i <= last; i++) {
        const [ui, yi] = edge(k, i), [uo, yo] = edge(k + 1, i);
        inner.push(mesh.vertex(at(ui, yi, side * half), across(ui, side), WHITE, bandU(k), 0.5));
        outer.push(mesh.vertex(at(uo, yo, side * half), across(uo, side), WHITE, bandU(k), 0.5));
      }
      for (let i = 0; i < last; i++) mesh.quad(inner[i], outer[i], outer[i + 1], inner[i + 1]);
    }
  });
  /** The rim along band edge k, facing away from the ellipse centre (1, the outer edge of band k - 1) or toward it (-1, the inner edge of band k). */
  const rim = (k: number, facing: -1 | 1): void => {
    const band = facing > 0 ? k - 1 : k;
    const back: number[] = [], front: number[] = [];
    for (let i = 0; i <= last; i++) {
      const [u, y] = edge(k, i);
      const [u0, y0] = edge(k, Math.max(0, i - 1)), [u1, y1] = edge(k, Math.min(last, i + 1));
      // The edge runs foot to foot over the top, so away from the centre is to its right.
      const normal = inWall(u, facing * (y1 - y0), -facing * (u1 - u0));
      back.push(mesh.vertex(at(u, y, -half), normal, WHITE, bandU(band), 0.5));
      front.push(mesh.vertex(at(u, y, half), normal, WHITE, bandU(band), 0.5));
    }
    for (let i = 0; i < last; i++) mesh.quad(back[i], front[i], front[i + 1], back[i + 1]);
  };
  rim(0, -1);
  rim(RAINBOW.length, 1);
  return mesh.build();
}

/** One texel per band. Nearest filtering without mipmaps keeps each band its exact colour at every distance. */
function rainbowTexture(): THREE.Texture {
  const texture = canvasTexture('tex:special-order-rainbow', RAINBOW.length, 1, (ctx) => {
    RAINBOW.forEach((hex, k) => {
      ctx.fillStyle = hex;
      ctx.fillRect(k, 0, 1, 1);
    });
  });
  texture.generateMipmaps = false;
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  return texture;
}

/* ---------------------------------------------------------------------------------------------
 * Materials. Keys carry the dish name. Every variant and detail level shares them.
 * ------------------------------------------------------------------------------------------- */

const clocheMaterial = (): THREE.MeshPhysicalMaterial =>
  glaze('special-order-cloche', '#ffffff', { map: clocheTexture(), roughness: 0.32, clearcoat: 0.55, clearcoatRoughness: 0.2 });

const saucerMaterial = (): THREE.MeshPhysicalMaterial =>
  glaze('special-order-saucer', '#ffffff', { vertexColors: true, roughness: 0.48, clearcoat: 0.2, clearcoatRoughness: 0.35, specularIntensity: 0.55, envMapIntensity: 0.5 });

const woodMaterial = (): THREE.MeshPhysicalMaterial =>
  glaze('special-order-wood', '#ffffff', { vertexColors: true, roughness: 0.32, clearcoat: 0.6, clearcoatRoughness: 0.2 });

const rainbowMaterial = (): THREE.MeshStandardMaterial =>
  cached('special-order-rainbow', () => {
    const map = rainbowTexture();
    return new THREE.MeshStandardMaterial({ color: '#c4c4c4', map, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.26, roughness: 0.62, metalness: 0, envMapIntensity: 0.35 });
  });

const faceMaterial = (): THREE.MeshPhysicalMaterial =>
  noShadow(glaze('special-order-face', '#ffffff', { vertexColors: true, roughness: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.35 }));

/* ---------------------------------------------------------------------------------------------
 * Detail levels. Low detail is for far opponent plates: coarser surfaces, and the eyes and smile
 * stay painted in the glaze without their raised inlays.
 * ------------------------------------------------------------------------------------------- */

interface InlaySpec {
  /** Rings from the outline in to the middle, and vertices round each ring. */
  readonly rings: number;
  readonly around: number;
  /** Depth the outline sinks below the true wall: more than the cloche's facets cut inside it, so no edge stands proud. */
  readonly sink: number;
}

interface DetailSpec {
  readonly domeSegments: number;
  readonly domeRows: number;
  readonly saucerSegments: number;
  readonly collarSegments: number;
  readonly knob: readonly [number, number];
  /** Steps along each rainbow band from foot to foot. */
  readonly archSamples: number;
  /** The raised eyes and smile, or null to leave them painted only. */
  readonly inlay: InlaySpec | null;
}

const DETAIL: Readonly<Record<FoodDetail, DetailSpec>> = {
  high: { domeSegments: 96, domeRows: 44, saucerSegments: 80, collarSegments: 48, knob: [24, 16], archSamples: 48, inlay: { rings: 5, around: 28, sink: 0.0007 } },
  low: { domeSegments: 40, domeRows: 16, saucerSegments: 40, collarSegments: 20, knob: [12, 8], archSamples: 24, inlay: null },
};

export const specialOrder: Recipe = (b) => {
  const spec = DETAIL[b.detail];
  b.add(saucerGeometry(spec.saucerSegments), saucerMaterial());
  b.add(domeGeometry(spec.domeRows, spec.domeSegments), clocheMaterial());
  b.add(collarGeometry(spec.collarSegments), woodMaterial());
  b.add(knobGeometry(spec.knob), woodMaterial());
  b.add(archGeometry(spec.archSamples), rainbowMaterial());
  if (spec.inlay) b.add(inlayGeometry(FEATURES, spec.inlay), faceMaterial());
};
