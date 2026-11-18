import * as THREE from 'three';
import { TessellateModifier } from 'three/examples/jsm/modifiers/TessellateModifier.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FoodDetail, Recipe, clipBelow, glaze, noShadow, std } from '../food-core';

/**
 * Dumpling card: a plump pan-fried gyoza with a pleated crest, a drooping right ear and an orange fried glow on its
 * lower belly. It wears a blissful face (closed smile-arc eyes, an open red mouth with an orange tongue, blushing
 * cheeks with three ticks and a white glint), sits on a smooth lime leaf whose right tip curls up behind it, and the
 * leaf rests on a square red lacquer tray with a raised rim. The card has no variants.
 */

type Point2 = readonly [number, number];

/** Square red tray: a bevelled rim ring (outer wall and raised border) around a flat floor. */
const TRAY_W = 0.84;
const TRAY_D = 0.72;
const TRAY_R = 0.075;
const FLOOR = 0.034;
const RIM_W = 0.05;
const RIM_TOP = 0.07;

/** Leaf: lies on the floor, its left tip toward the front, its right tip rising behind the dumpling. */
const LEAF_Y = FLOOR + 0.006;
const LEAF_LEFT: Point2 = [-0.355, 0.12];
const LEAF_RIGHT: Point2 = [0.37, -0.235];
const LEAF_HALF_W = 0.2;
const LEAF_BOW = 0.045;
const LEAF_CURL = 0.17;

/**
 * Gyoza body: a unit sphere (poles along x) bent into the dumpling. The lower half is squashed flat, the upper half
 * narrows toward a ridge, a soft fin with six scalloped pleats runs along the crest arc, and the crest ends in a small
 * left ear and a larger drooping right ear. The body leans back a little so the face looks up toward the table camera.
 */
const BODY_AT: readonly [number, number, number] = [-0.012, FLOOR + 0.0015, 0.025];
const LX = 0.275;
const HD = 0.1;
const HU = 0.25;
const DZ = 0.17;
const PINCH = 0.32;
const ASYM = 0.12;
const FIN = 0.055;
const SCALLOP = 0.024;
const FIN_SIGMA = 0.22;
const PLEATS = 6;
const EAR_R_ANGLE = 0.4;
const EAR_L_ANGLE = 0.55;
const EAR_R = 0.05;
const EAR_L = 0.018;
const EAR_DROOP = 0.02;
const BEND = 0.06;
const LEAN = 0.12;
const CREASE_DEPTH = 0.12;
const CREASE_LEAN = 0.15;

/** Face plane: decals are drawn in this plane and projected onto the belly along the card's viewing direction. */
const FACE_DIR = new THREE.Vector3(0, -0.25, -1).normalize();
const FACE_E1 = new THREE.Vector3(1, 0, 0);
const FACE_E2 = new THREE.Vector3(0, 1, 0).addScaledVector(FACE_DIR, -FACE_DIR.y).normalize();
const FACE_ORIGIN = new THREE.Vector3(0, 0.2, 0);
/** The card face tilts clockwise with the dumpling's jaunty pose. */
const FACE_ROT = -0.18;
const FACE_COS = Math.cos(FACE_ROT);
const FACE_SIN = Math.sin(FACE_ROT);
const EYE_X = 0.13;
const CHEEK: readonly Point2[] = [[-0.19, -0.07], [0.18, -0.078]];
const CHEEK_RX = 0.044;
const CHEEK_RY = 0.03;

interface DetailSpec {
  /** Sphere segments around the cross-section and along the length. */
  readonly around: number;
  readonly along: number;
  readonly leafU: number;
  readonly leafV: number;
  readonly curveSegments: number;
  readonly bevelSegments: number;
  readonly decalEdge: number;
  readonly decalCurve: number;
  /** Sub-pixel-at-distance extras: mouth outline, cheek ticks and the glint. */
  readonly fine: boolean;
}

const DETAIL: Readonly<Record<FoodDetail, DetailSpec>> = {
  high: { around: 80, along: 80, leafU: 48, leafV: 12, curveSegments: 10, bevelSegments: 3, decalEdge: 0.016, decalCurve: 12, fine: true },
  low: { around: 44, along: 40, leafU: 20, leafV: 6, curveSegments: 4, bevelSegments: 1, decalEdge: 0.028, decalCurve: 6, fine: false },
};

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const fract = (v: number): number => v - Math.floor(v);

const gauss = (d: number, sigma: number): number => Math.exp(-((d / sigma) ** 2));

const mat = {
  skin: () =>
    glaze('dumpling-skin', '#ffffff', {
      vertexColors: true, roughness: 0.5, clearcoat: 0.2, clearcoatRoughness: 0.4,
      sheen: 0.6, sheenColor: '#fff1d6', sheenRoughness: 0.5, emissive: '#2a1a08', emissiveIntensity: 0.18,
    }),
  face: () => noShadow(std('dumpling-face', '#ffffff', 0.75, { vertexColors: true })),
  leaf: () => std('dumpling-leaf', '#ffffff', 0.48, { vertexColors: true, side: THREE.DoubleSide }),
  tray: () => glaze('dumpling-tray', '#ffffff', { vertexColors: true, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.14 }),
} as const;

const merge = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('dumpling: pieces with mismatched attributes cannot merge');
  return merged;
};

function paintBy(geometry: THREE.BufferGeometry, color: (p: THREE.Vector3, n: THREE.Vector3) => THREE.Color): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(nor, i);
    color(p, n).toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/* ------------------------------------------------------------------------------------------------
 * Gyoza body
 * ---------------------------------------------------------------------------------------------- */

/** Shading weights that come out of the shape: lit scallop tops and shaded pleat creases. */
interface BodyTone {
  bump: number;
  crease: number;
}

/** Map a unit-sphere direction to the gyoza surface. Optionally reports the shading weights at that point. */
function sampleBody(n: THREE.Vector3, out: THREE.Vector3, tone?: BodyTone): THREE.Vector3 {
  const { x: nx, y: ny, z: nz } = n;
  const rho = Math.hypot(nx, ny);
  const alpha = Math.atan2(ny, nx);
  let x = nx * LX;
  let y = ny >= 0 ? HD + ny * HU * (1 - ASYM * nx) : HD * (1 + ny);
  let z = nz * DZ * (1 - PINCH * smoothstep(-0.2, 1, ny));
  // Crest arc between the ears; c runs 0 at the left ear to 1 at the right ear.
  const arc = ny > 0 ? smoothstep(EAR_R_ANGLE - 0.3, EAR_R_ANGLE + 0.06, alpha) * smoothstep(EAR_L_ANGLE - 0.3, EAR_L_ANGLE + 0.06, Math.PI - alpha) : 0;
  const c = (Math.PI - EAR_L_ANGLE - alpha) / (Math.PI - EAR_L_ANGLE - EAR_R_ANGLE);
  const ridge = Math.exp(-((nz / FIN_SIGMA) ** 2));
  const bump = Math.pow(Math.sin(Math.PI * fract(PLEATS * c)), 0.7);
  const earR = gauss(alpha - EAR_R_ANGLE, 0.13);
  const earL = gauss(Math.PI - alpha - EAR_L_ANGLE, 0.13);
  const fin = ridge * (arc * (FIN + SCALLOP * bump) + EAR_R * earR + EAR_L * earL);
  const rx = rho > 1e-6 ? nx / rho : 0;
  const ry = rho > 1e-6 ? ny / rho : 1;
  x += fin * rx;
  y += fin * ry - EAR_DROOP * ridge * earR;
  // Pleat creases run down and slightly sideways from each scallop valley on both faces.
  const valley = 1 - Math.sin(Math.PI * fract(PLEATS * (c + CREASE_LEAN * (1 - ny))));
  const crease = Math.pow(valley, 5) * smoothstep(0.72, 0.95, ny) * (1 - ridge * 0.6) * arc;
  z *= 1 - CREASE_DEPTH * crease;
  z -= BEND * (x / LX) ** 2 + LEAN * Math.max(0, y - HD);
  if (tone) {
    tone.bump = bump * ridge * arc;
    tone.crease = crease + ridge * arc * (1 - bump) * 0.6;
  }
  return out.set(x, y, z);
}

/** Face-plane coordinates of a body point, rotated into the tilted face frame. */
function facePlane(p: THREE.Vector3): Point2 {
  const u = p.dot(FACE_E1) - FACE_ORIGIN.dot(FACE_E1);
  const v = p.dot(FACE_E2) - FACE_ORIGIN.dot(FACE_E2);
  return [u * FACE_COS + v * FACE_SIN, v * FACE_COS - u * FACE_SIN];
}

const SKIN = {
  cream: new THREE.Color('#f7edd4'),
  light: new THREE.Color('#fffaee'),
  crease: new THREE.Color('#d6b98c'),
  glow: new THREE.Color('#f28a22'),
  deep: new THREE.Color('#d9530a'),
  blush: new THREE.Color('#ff6b8e'),
} as const;

/** Cream skin with pleat shading, blushing cheeks and the card's orange fried glow on the lower belly. */
function skinColor(p: THREE.Vector3, tone: BodyTone, out: THREE.Color): THREE.Color {
  out.copy(SKIN.cream).lerp(SKIN.light, Math.min(1, tone.bump * 0.9));
  out.lerp(SKIN.crease, Math.min(0.75, tone.crease * 0.85));
  const bx = (p.x + 0.02) / 0.32, by = p.y / 0.23;
  const fried = Math.pow(Math.max(0, 1 - bx * bx - by * by), 0.7);
  out.lerp(SKIN.glow, smoothstep(0, 0.45, fried)).lerp(SKIN.deep, smoothstep(0.4, 1, fried));
  if (p.z > 0) {
    const [fu, fv] = facePlane(p);
    for (const [cx, cy] of CHEEK) {
      const d = Math.hypot((fu - cx) / CHEEK_RX, (fv - cy) / CHEEK_RY);
      out.lerp(SKIN.blush, 1 - smoothstep(0.45, 1.1, d));
    }
  }
  return out;
}

/**
 * Welded sphere grid with its poles on the x axis (the dumpling's ends): `along` rings from end to end, `around`
 * vertices per ring without a duplicated seam, so the crest, the ends and the bottom all shade smoothly.
 */
function bodyGeometry({ around, along }: DetailSpec): THREE.BufferGeometry {
  const count = (along - 1) * around + 2;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const n = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
  const tone: BodyTone = { bump: 0, crease: 0 };
  const put = (k: number): void => {
    sampleBody(n, p, tone);
    p.toArray(positions, k * 3);
    skinColor(p, tone, c).toArray(colors, k * 3);
  };
  n.set(1, 0, 0);
  put(0);
  for (let i = 1; i < along; i++) {
    const theta = (Math.PI * i) / along;
    for (let j = 0; j < around; j++) {
      const phi = (Math.PI * 2 * j) / around;
      n.set(Math.cos(theta), -Math.sin(theta) * Math.cos(phi), Math.sin(theta) * Math.sin(phi));
      put(1 + (i - 1) * around + j);
    }
  }
  n.set(-1, 0, 0);
  put(count - 1);
  const index: number[] = [];
  const at = (i: number, j: number): number => 1 + (i - 1) * around + (j % around);
  for (let j = 0; j < around; j++) {
    index.push(0, at(1, j + 1), at(1, j));
    index.push(count - 1, at(along - 1, j), at(along - 1, j + 1));
    for (let i = 1; i < along - 1; i++) {
      const a = at(i, j), b = at(i + 1, j), c2 = at(i + 1, j + 1), d = at(i, j + 1);
      index.push(a, d, b, d, c2, b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/* ------------------------------------------------------------------------------------------------
 * Face decals, drawn in the face plane and projected onto the belly
 * ---------------------------------------------------------------------------------------------- */

/** Front-hemisphere direction from gnomonic coordinates (s, t), smooth and pole-free over the face. */
const frontDir = (s: number, t: number, out: THREE.Vector3): THREE.Vector3 => out.set(s, t, 1).normalize();

/** Writes the body point and outward normal whose untilted face-plane coordinates are (u, v). */
type Projector = (u: number, v: number, point: THREE.Vector3, normal: THREE.Vector3) => void;

function makeProjector(): Projector {
  const n = new THREE.Vector3(), p = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  const o1 = FACE_ORIGIN.dot(FACE_E1), o2 = FACE_ORIGIN.dot(FACE_E2);
  const plane = (s: number, t: number): Point2 => {
    sampleBody(frontDir(s, t, n), p);
    return [p.dot(FACE_E1) - o1, p.dot(FACE_E2) - o2];
  };
  // Coarse lookup for the Newton start.
  const seeds: [number, number, number, number][] = [];
  for (let i = 0; i <= 24; i++) {
    for (let j = 0; j <= 24; j++) {
      const s = -2 + (4 * i) / 24, t = -1.6 + (3.2 * j) / 24;
      const [u, v] = plane(s, t);
      seeds.push([s, t, u, v]);
    }
  }
  const h = 1e-4;
  /** Newton steps on (s, t); returns the final residual and leaves the root in `root`. */
  const root = { s: 0, t: 0 };
  const solve = (u: number, v: number, iterations: number): number => {
    let { s, t } = root;
    let [fu, fv] = plane(s, t);
    let residual = Math.hypot(fu - u, fv - v);
    for (let k = 0; k < iterations && residual > 1e-7; k++) {
      const [su, sv] = plane(s + h, t);
      const [tu, tv] = plane(s, t + h);
      const j11 = (su - fu) / h, j21 = (sv - fv) / h, j12 = (tu - fu) / h, j22 = (tv - fv) / h;
      const det = j11 * j22 - j12 * j21;
      if (Math.abs(det) < 1e-12) break;
      const ru = fu - u, rv = fv - v;
      let ds = (j22 * ru - j12 * rv) / det, dt = (j11 * rv - j21 * ru) / det;
      const step = Math.hypot(ds, dt);
      if (step > 0.3) {
        ds *= 0.3 / step;
        dt *= 0.3 / step;
      }
      s -= ds;
      t -= dt;
      [fu, fv] = plane(s, t);
      residual = Math.hypot(fu - u, fv - v);
    }
    root.s = s;
    root.t = t;
    return residual;
  };
  return (u, v, point, normal) => {
    // Decal vertices arrive in neighbouring order, so the previous root is usually a good start.
    if (solve(u, v, 6) > 1e-6) {
      let bestD = Infinity;
      for (const [s, t, su, sv] of seeds) {
        const d = (su - u) ** 2 + (sv - v) ** 2;
        if (d < bestD) {
          bestD = d;
          root.s = s;
          root.t = t;
        }
      }
      if (solve(u, v, 40) > 1e-6) throw new Error(`dumpling: face decal at (${u.toFixed(3)}, ${v.toFixed(3)}) misses the body`);
    }
    sampleBody(frontDir(root.s + h, root.t, n), a);
    sampleBody(frontDir(root.s, root.t + h, n), b);
    sampleBody(frontDir(root.s, root.t, n), point);
    normal.crossVectors(a.sub(point), b.sub(point)).normalize();
    if (normal.dot(FACE_DIR) > 0) normal.negate();
  };
}

interface DecalSpec {
  readonly shape: THREE.Shape;
  /** Shape origin in the face frame, and the shape's own extra tilt. */
  readonly x: number;
  readonly y: number;
  readonly rot: number;
  readonly lift: number;
  readonly color: (x: number, y: number) => THREE.Color;
}

function decal(spec: DecalSpec, project: Projector, { decalEdge, decalCurve }: DetailSpec): THREE.BufferGeometry {
  const flat = new THREE.ShapeGeometry(spec.shape, decalCurve);
  const split = new TessellateModifier(decalEdge, 6).modify(flat);
  flat.dispose();
  split.deleteAttribute('uv');
  split.deleteAttribute('normal');
  // Weld the split triangles so each shared corner is projected once.
  const fine = mergeVertices(split, 1e-7);
  split.dispose();
  const pos = fine.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const normals = new Float32Array(pos.count * 3);
  const point = new THREE.Vector3(), normal = new THREE.Vector3();
  const cr = Math.cos(spec.rot), sr = Math.sin(spec.rot);
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i), ly = pos.getY(i);
    spec.color(lx, ly).toArray(colors, i * 3);
    const fx = spec.x + lx * cr - ly * sr, fy = spec.y + lx * sr + ly * cr;
    project(fx * FACE_COS - fy * FACE_SIN, fx * FACE_SIN + fy * FACE_COS, point, normal);
    point.addScaledVector(normal, spec.lift);
    pos.setXYZ(i, point.x, point.y, point.z);
    normal.toArray(normals, i * 3);
  }
  fine.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  fine.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return fine;
}

function capsule(a: Point2, b: Point2, width: number): THREE.Shape {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const shape = new THREE.Shape();
  shape.absarc(b[0], b[1], width / 2, ang - Math.PI / 2, ang + Math.PI / 2, false);
  shape.absarc(a[0], a[1], width / 2, ang + Math.PI / 2, ang + Math.PI * 1.5, false);
  shape.closePath();
  return shape;
}

/** Brush stroke along a polyline, full width in the middle and tapering to rounded points. */
function taperedStroke(points: readonly Point2[], width: number): THREE.Shape {
  const left: THREE.Vector2[] = [], right: THREE.Vector2[] = [];
  points.forEach(([x, y], i) => {
    const prev = points[Math.max(0, i - 1)] ?? [x, y];
    const next = points[Math.min(points.length - 1, i + 1)] ?? [x, y];
    const t = new THREE.Vector2(next[0] - prev[0], next[1] - prev[1]).normalize();
    const half = (width / 2) * Math.pow(Math.max(0.22, Math.sin((Math.PI * i) / (points.length - 1))), 0.5);
    left.push(new THREE.Vector2(x - t.y * half, y + t.x * half));
    right.push(new THREE.Vector2(x + t.y * half, y - t.x * half));
  });
  return new THREE.Shape([...left, ...right.reverse()]);
}

function ellipse(rx: number, ry: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.absellipse(0, 0, rx, ry, 0, Math.PI * 2, false, 0);
  return shape;
}

/** Open mouth: a nearly straight top edge and a round bowl below. Origin at the top centre. */
function mouthShape(halfWidth: number, height: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(-halfWidth, 0);
  shape.quadraticCurveTo(0, height * 0.06, halfWidth, 0);
  shape.bezierCurveTo(halfWidth * 1.02, -height * 0.6, halfWidth * 0.62, -height, 0, -height);
  shape.bezierCurveTo(-halfWidth * 0.62, -height, -halfWidth * 1.02, -height * 0.6, -halfWidth, 0);
  return shape;
}

/** Closed, contented eye: a smile arc whose ends turn up, the outer end a little more. */
function eyeArc(side: number): Point2[] {
  const w = 0.114, sag = 0.017;
  return Array.from({ length: 13 }, (_, i) => {
    const t = i / 12 - 0.5;
    const outer = Math.max(0, t * side);
    return [t * w, sag * (4 * t * t - 1) + 0.016 * outer * outer * 4];
  });
}

const MOUTH_HALF_W = 0.042;
const MOUTH_H = 0.052;
const MOUTH_AT: Point2 = [0.004, 0.006];

/** The card face: closed smile-arc eyes, an open red mouth with an orange tongue, cheek ticks and a white glint. */
function faceGeometry(detail: DetailSpec): THREE.BufferGeometry {
  const project = makeProjector();
  const solid = (hex: string): (() => THREE.Color) => {
    const c = new THREE.Color(hex);
    return () => c;
  };
  const vertical = (topHex: string, bottomHex: string, top: number, bottom: number): ((x: number, y: number) => THREE.Color) => {
    const a = new THREE.Color(topHex), b = new THREE.Color(bottomHex), c = new THREE.Color();
    return (_x, y) => c.copy(b).lerp(a, smoothstep(bottom, top, y));
  };
  const ink = solid('#5a1414');
  const specs: DecalSpec[] = [
    // The left eye reads level and the right eye droops outward, as on the card.
    { shape: taperedStroke(eyeArc(-1), 0.0125), x: -EYE_X, y: 0, rot: 0.14, lift: 0.0018, color: ink },
    { shape: taperedStroke(eyeArc(1), 0.0125), x: EYE_X, y: -0.004, rot: -0.24, lift: 0.0018, color: ink },
  ];
  const mouth = mouthShape(MOUTH_HALF_W, MOUTH_H);
  const tongue = new THREE.Shape(clipBelow(mouth.getPoints(24), -MOUTH_H * 0.38).map((p) => new THREE.Vector2(p.x * 0.94, p.y + 0.0012)));
  if (detail.fine) specs.push({ shape: mouthShape(MOUTH_HALF_W + 0.004, MOUTH_H + 0.006), x: MOUTH_AT[0], y: MOUTH_AT[1] + 0.003, rot: 0, lift: 0.0014, color: solid('#7a0d12') });
  specs.push(
    { shape: mouth, x: MOUTH_AT[0], y: MOUTH_AT[1], rot: 0, lift: 0.0024, color: vertical('#8a0012', '#b5091a', 0, -MOUTH_H * 0.4) },
    { shape: tongue, x: MOUTH_AT[0], y: MOUTH_AT[1], rot: 0, lift: 0.0034, color: vertical('#f26a00', '#e04a00', -MOUTH_H * 0.38, -MOUTH_H) },
  );
  if (detail.fine) {
    const tick = solid('#8c2236');
    for (const [cx, cy] of CHEEK) {
      for (const dx of [-0.0125, 0, 0.0125]) {
        specs.push({ shape: capsule([-0.003, -0.0075], [0.003, 0.0075], 0.0048), x: cx + dx, y: cy, rot: 0, lift: 0.002, color: tick });
      }
    }
    specs.push({ shape: ellipse(0.0085, 0.0085), x: 0.19, y: -0.043, rot: 0, lift: 0.002, color: solid('#fffdf6') });
  }
  return merge(specs.map((spec) => decal(spec, project, detail)));
}

/* ------------------------------------------------------------------------------------------------
 * Leaf
 * ---------------------------------------------------------------------------------------------- */

/** A smooth lime leaf with pointed tips, a lighter midrib and gently raised edges; the right tip curls up. */
function leafGeometry({ leafU, leafV }: DetailSpec): THREE.BufferGeometry {
  const [lx0, lz0] = LEAF_LEFT, [lx1, lz1] = LEAF_RIGHT;
  const ax = lx1 - lx0, az = lz1 - lz0;
  const len = Math.hypot(ax, az);
  const px = az / len, pz = -ax / len;
  const positions: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  const edge = new THREE.Color('#84bd18'), mid = new THREE.Color('#b0db2a'), rib = new THREE.Color('#d0ed66'), tip = new THREE.Color('#78ad14');
  const c = new THREE.Color();
  for (let i = 0; i <= leafU; i++) {
    const u = -1 + (2 * i) / leafU;
    const half = LEAF_HALF_W * Math.pow(Math.max(0, 1 - Math.abs(u) ** 1.9), 0.8);
    const k = (u + 1) / 2;
    const bow = LEAF_BOW * (1 - u * u);
    const cx = lx0 + ax * k - px * bow, cz = lz0 + az * k - pz * bow;
    const curl = LEAF_CURL * Math.pow(smoothstep(0.5, 1, u), 1.6) + 0.012 * Math.pow(smoothstep(0.7, 1, -u), 2);
    // Cross-leaf height offsets fade out with the width, so each tip closes to a single point.
    const taper = smoothstep(0, 0.35, half / LEAF_HALF_W);
    for (let j = 0; j <= leafV; j++) {
      const v = -1 + (2 * j) / leafV;
      const w = v * half;
      const across = 0.03 * v * v * (0.4 + 0.6 * Math.abs(u)) + 0.004 * Math.max(0, 1 - Math.abs(v) * 6) + 0.004 * Math.sin(u * 9) * v * v;
      const y = LEAF_Y + curl + across * taper;
      positions.push(cx - px * w, y, cz - pz * w);
      c.copy(mid).lerp(edge, smoothstep(0.3, 1, Math.abs(v))).lerp(rib, Math.max(0, 1 - Math.abs(v) * 7) * 0.8).lerp(tip, smoothstep(0.75, 1, Math.abs(u)) * 0.5);
      colors.push(c.r, c.g, c.b);
    }
  }
  const row = leafV + 1;
  for (let i = 0; i < leafU; i++) {
    for (let j = 0; j < leafV; j++) {
      const a = i * row + j, b = a + row;
      index.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/* ------------------------------------------------------------------------------------------------
 * Tray
 * ---------------------------------------------------------------------------------------------- */

function roundedRect(w: number, d: number, r: number): THREE.Shape {
  const x = w / 2, y = d / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-x + r, -y);
  shape.lineTo(x - r, -y);
  shape.absarc(x - r, -y + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(x, y - r);
  shape.absarc(x - r, y - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-x + r, y);
  shape.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-x, -y + r);
  shape.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false);
  return shape;
}

/** Extrude a top-view shape between two heights with a soft bevel that keeps the outline in place. */
function extrudeY(shape: THREE.Shape, bottom: number, top: number, bevel: number, { curveSegments, bevelSegments }: DetailSpec): THREE.BufferGeometry {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: top - bottom - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments, curveSegments,
  });
  return geometry.rotateX(-Math.PI / 2).translate(0, bottom + bevel, 0);
}

/** One bevelled rim ring for the outer wall and raised border, and a floor slab tucked under it. */
function trayGeometry(detail: DetailSpec): THREE.BufferGeometry {
  const ring = roundedRect(TRAY_W, TRAY_D, TRAY_R);
  ring.holes.push(roundedRect(TRAY_W - RIM_W * 2, TRAY_D - RIM_W * 2, TRAY_R - RIM_W * 0.6));
  const rim = extrudeY(ring, 0, RIM_TOP, 0.01, detail);
  const floor = extrudeY(roundedRect(TRAY_W - RIM_W * 2 + 0.03, TRAY_D - RIM_W * 2 + 0.03, TRAY_R - RIM_W * 0.4), 0.002, FLOOR, 0.004, detail);
  const top = new THREE.Color('#cc111a'), inside = new THREE.Color('#b30c14'), sideLow = new THREE.Color('#7a080c'), sideHigh = new THREE.Color('#a80f16');
  const under = new THREE.Color('#6a080b'), c = new THREE.Color();
  return paintBy(merge([rim, floor]), (p, n) => {
    if (n.y > 0.5) return c.copy(p.y > FLOOR + 0.01 ? top : inside);
    if (n.y < -0.5) return c.copy(under);
    return c.copy(sideLow).lerp(sideHigh, smoothstep(0, RIM_TOP, p.y));
  });
}

export const dumpling: Recipe = (b) => {
  const detail = DETAIL[b.detail];
  if (!b.bare) {
    b.add(trayGeometry(detail), mat.tray());
    b.add(leafGeometry(detail), mat.leaf());
  }
  const body = b.group([...BODY_AT]);
  b.add(bodyGeometry(detail), mat.skin(), [0, 0, 0], [0, 0, 0], [1, 1, 1], body);
  b.add(faceGeometry(detail), mat.face(), [0, 0, 0], [0, 0, 0], [1, 1, 1], body);
};
