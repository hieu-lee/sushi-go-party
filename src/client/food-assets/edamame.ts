import * as THREE from 'three';
import { TessellateModifier } from 'three/examples/jsm/modifiers/TessellateModifier.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FoodDetail, Recipe, glaze, noShadow, std } from '../food-core';

/**
 * Edamame card: one glossy lime pod lying across a round red plate with a thin pink rim. The pod's upper shell swells
 * into three humps, one per bean, with a short pointed tip at the left end and a longer tail at the right. Under the
 * shell's front edge the three beans peek out as lighter lobes, each wearing the card's face: dark maroon dot eyes
 * with a white glint beside each, a pink smile and amber-glowing cheeks with brown tick marks. The right bean sits
 * lower, so the shell hides its eyes and only its smile and cheeks show. The card has no variants.
 */

type Point2 = readonly [number, number];

/* ------------------------------------------------------------------------------------------------
 * Layout
 * ---------------------------------------------------------------------------------------------- */

/** Plate: a round red dish with a low rim; its top surface (the floor) is flat out to the inner wall. */
const FLOOR = 0.028;
const PLATE_R = 0.41;

/** Pod spine: the tips, a slight backward bend at both ends, and the tip rise and tail droop. */
const POD_X0 = -0.505;
const POD_X1 = 0.505;
const POD_Z = -0.012;
const BEND = 0.07;
const ARCH = 0.006;
const TIP_RISE = 0.035;
const TAIL_DROP = 0.04;
const TIP_R = 0.12;
const TAIL_R = 0.105;
/** Shell cross-section: a little flatter than round (height over depth). */
const KY = 0.93;
/** Width of the smooth blend between neighbouring humps. */
const BLEND = 0.035;
/** How far the pod's lowest point sinks into the floor, so it rests on the plate without a gap. */
const SINK = 0.003;

interface FaceSpec {
  /** Bean lobe radii along the pod, up and forward. */
  readonly a: number;
  readonly b: number;
  readonly c: number;
  /** Lobe centre below and in front of the shell's spine. */
  readonly drop: number;
  readonly forward: number;
  /** The face's tilt in its plane (negative turns it clockwise, following the pod's slope on the card). */
  readonly roll: number;
  /** The right bean's eyes are hidden under the shell on the card. */
  readonly eyes: boolean;
}

interface Bean {
  /** Hump centre along the pod, hump radius, and its reach to the left and right. */
  readonly x: number;
  readonly radius: number;
  readonly reach: Point2;
  readonly face: FaceSpec;
}

/** Left, middle and right bean. */
const BEANS: readonly [Bean, Bean, Bean] = [
  { x: -0.315, radius: 0.15, reach: [0.155, 0.2], face: { a: 0.15, b: 0.09, c: 0.1, drop: 0.04, forward: 0.078, roll: -0.12, eyes: true } },
  { x: -0.025, radius: 0.16, reach: [0.2, 0.2], face: { a: 0.16, b: 0.094, c: 0.105, drop: 0.047, forward: 0.083, roll: -0.07, eyes: true } },
  { x: 0.265, radius: 0.14, reach: [0.19, 0.15], face: { a: 0.145, b: 0.084, c: 0.095, drop: 0.06, forward: 0.068, roll: 0, eyes: false } },
];

/** Card viewing direction (from the front, 25 degrees above): face decals are projected along it. */
const CARD_ELEVATION = 0.44;
const VIEW = new THREE.Vector3(0, -Math.sin(CARD_ELEVATION), -Math.cos(CARD_ELEVATION));
const FACE_E1 = new THREE.Vector3(1, 0, 0);
const FACE_E2 = new THREE.Vector3(0, Math.cos(CARD_ELEVATION), -Math.sin(CARD_ELEVATION));

/** Face layout in the face plane (s across, t up), relative to the eye line, which sits this far above a lobe's centre. */
const EYE_LINE = 0.006;
const EYE_S = 0.066;
const EYE_RX = 0.0145;
const EYE_RY = 0.016;
const GLINT: Point2 = [0.097, -0.009];
const GLINT_R = 0.0055;
const CHEEK: Point2 = [0.088, -0.038];
const CHEEK_RX = 0.016;
const CHEEK_RY = 0.0105;
const HALO_RX = 0.034;
const HALO_RY = 0.025;
const MOUTH_T = -0.027;
const MOUTH_HALF_W = 0.036;
const MOUTH_SAG = 0.009;
const MOUTH_W = 0.011;

interface DetailSpec {
  /** Shell grid: rings along the pod and segments around each ring. */
  readonly along: number;
  readonly around: number;
  /** Bean lobe sphere segments. */
  readonly beanW: number;
  readonly beanH: number;
  readonly plateSegments: number;
  readonly decalEdge: number;
  readonly decalCurve: number;
  /** Sub-pixel-at-distance extras: eye glints and cheek ticks. */
  readonly fine: boolean;
}

const DETAIL: Readonly<Record<FoodDetail, DetailSpec>> = {
  high: { along: 112, around: 44, beanW: 40, beanH: 26, plateSegments: 64, decalEdge: 0.007, decalCurve: 10, fine: true },
  low: { along: 52, around: 22, beanW: 22, beanH: 14, plateSegments: 36, decalEdge: 0.012, decalCurve: 6, fine: false },
};

const mat = {
  pod: () =>
    glaze('edamame-pod', '#ffffff', {
      vertexColors: true, roughness: 0.42, clearcoat: 0.32, clearcoatRoughness: 0.26, specularIntensity: 0.55, emissive: '#4a8a00', emissiveIntensity: 0.3,
    }),
  face: () => noShadow(std('edamame-face', '#ffffff', 0.55, { vertexColors: true })),
  plate: () => glaze('edamame-plate', '#ffffff', { vertexColors: true, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.1 }),
} as const;

/* ------------------------------------------------------------------------------------------------
 * Helpers
 * ---------------------------------------------------------------------------------------------- */

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Polynomial smooth maximum. The blend narrows as both values approach zero, so the pod's tips stay pointed. */
function smax(a: number, b: number, k: number): number {
  const width = Math.min(k, 0.5 * Math.max(a, b));
  if (width <= 0) return Math.max(a, b);
  const h = Math.max(width - Math.abs(a - b), 0) / width;
  return Math.max(a, b) + (h * h * width) / 4;
}

const merge = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('edamame: pieces with mismatched attributes cannot merge');
  return merged;
};

/* ------------------------------------------------------------------------------------------------
 * Pod shell
 * ---------------------------------------------------------------------------------------------- */

/** One hump's half-profile: an ellipse arc, longer toward the neighbouring beans so the valleys stay shallow. */
function hump(bean: Bean, x: number): number {
  const d = x - bean.x;
  const q = d / (d < 0 ? bean.reach[0] : bean.reach[1]);
  return q * q < 1 ? bean.radius * Math.sqrt(1 - q * q) : 0;
}

const [FIRST, MIDDLE, LAST] = BEANS;

/** Shell radius along the pod: three humps blended smoothly, a short pointed tip on the left and a tail on the right. */
function podRadius(x: number): number {
  let r = 0;
  for (const bean of BEANS) r = smax(r, hump(bean, x), BLEND);
  if (x < FIRST.x) r = smax(r, TIP_R * Math.pow(Math.max(0, (x - POD_X0) / (FIRST.x - POD_X0)), 0.75), BLEND);
  if (x > LAST.x) r = smax(r, TAIL_R * Math.pow(Math.max(0, (POD_X1 - x) / (POD_X1 - LAST.x)), 0.9), BLEND);
  return r;
}

const spineY = (x: number): number =>
  ARCH * (x / 0.5) ** 2 + TIP_RISE * smoothstep(FIRST.x - 0.05, POD_X0, x) ** 2 - TAIL_DROP * smoothstep(LAST.x + 0.05, POD_X1, x) ** 2;

const spineZ = (x: number): number => POD_Z - BEND * (x / 0.5) ** 2;

const spineSlopeZ = (x: number): number => (-2 * BEND * x) / 0.25;

/** How strongly two neighbouring humps overlap at x (0 outside the valleys, about 0.7 at the deepest point). */
function valley(x: number): number {
  const overlap = (left: Bean, right: Bean): number => Math.min(hump(left, x) / left.radius, hump(right, x) / right.radius);
  return Math.max(overlap(FIRST, MIDDLE), overlap(MIDDLE, LAST));
}

const SHELL = new THREE.Color('#5ac400');
const SHELL_TOP = new THREE.Color('#7ce800');
const SHELL_UNDER = new THREE.Color('#3a8000');
const SHELL_VALLEY = new THREE.Color('#4ea000');

/**
 * A bean lobe: an ellipsoid whose centre sits below and in front of the spine, turned to follow the bent spine. The
 * frame maps the unit sphere onto the lobe. Built once at module load and never mutated.
 */
interface Lobe {
  readonly bean: Bean;
  readonly center: THREE.Vector3;
  readonly matrix: THREE.Matrix4;
  readonly inverse: THREE.Matrix4;
  readonly normalMatrix: THREE.Matrix3;
  /** The card view direction in the lobe's unit-sphere space. */
  readonly view: THREE.Vector3;
}

function makeLobe(bean: Bean): Lobe {
  const { face } = bean;
  const center = new THREE.Vector3(bean.x, spineY(bean.x) - face.drop, spineZ(bean.x) + face.forward);
  const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.atan(spineSlopeZ(bean.x)));
  const matrix = new THREE.Matrix4().compose(center, yaw, new THREE.Vector3(face.a, face.b, face.c));
  const inverse = matrix.clone().invert();
  const view = VIEW.clone().applyMatrix3(new THREE.Matrix3().setFromMatrix4(inverse));
  return { bean, center, matrix, inverse, normalMatrix: new THREE.Matrix3().getNormalMatrix(matrix), view };
}

const LOBES: readonly Lobe[] = BEANS.map(makeLobe);

/**
 * The pod is modelled around its spine. This drop lowers it so its lowest point (the shell's underside or a lobe's
 * bottom) sinks just into the plate's floor.
 */
const REST = ((): number => {
  let bottom = Math.min(...LOBES.map((lobe) => lobe.center.y - lobe.bean.face.b));
  for (let i = 0; i <= 400; i++) {
    const x = POD_X0 + ((POD_X1 - POD_X0) * i) / 400;
    bottom = Math.min(bottom, spineY(x) - KY * podRadius(x));
  }
  return FLOOR - SINK - bottom;
})();

/** Squared distance in unit-sphere space: below 1 inside the lobe. */
function lobeField(lobe: Lobe, p: THREE.Vector3, scratch: THREE.Vector3): number {
  return scratch.copy(p).applyMatrix4(lobe.inverse).lengthSq();
}

/**
 * The shell is one welded grid: rings of an ellipse cross-section along the spine, closed by a pole vertex at each
 * tip. Vertex colours: lime, lighter on top, deep green underneath, a little darker in the valleys between humps and
 * in the crease where the bean lobes come out.
 */
function shellGeometry({ along, around }: DetailSpec): THREE.BufferGeometry {
  const count = (along - 1) * around + 2;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const p = new THREE.Vector3(), scratch = new THREE.Vector3(), c = new THREE.Color();
  const put = (k: number, x: number, y: number, z: number, up: number): void => {
    p.set(x, y, z);
    c.copy(SHELL).lerp(SHELL_TOP, smoothstep(0.35, 0.95, up) * 0.55).lerp(SHELL_UNDER, smoothstep(-0.25, -0.85, up));
    c.lerp(SHELL_VALLEY, smoothstep(0.25, 0.7, valley(x)) * 0.45 * Math.max(0, up + 0.2));
    let crease = 0;
    for (const lobe of LOBES) crease = Math.max(crease, 1 - smoothstep(1, 1.35, lobeField(lobe, p, scratch)));
    c.lerp(SHELL_UNDER, crease * 0.35);
    positions.set([x, y, z], k * 3);
    colors.set([c.r, c.g, c.b], k * 3);
  };
  put(0, POD_X0, spineY(POD_X0), spineZ(POD_X0), 0);
  for (let i = 1; i < along; i++) {
    const x = POD_X0 + ((POD_X1 - POD_X0) * i) / along;
    const r = podRadius(x), yc = spineY(x), zc = spineZ(x);
    for (let j = 0; j < around; j++) {
      const phi = (Math.PI * 2 * j) / around;
      put(1 + (i - 1) * around + j, x, yc + r * KY * Math.sin(phi), zc + r * Math.cos(phi), Math.sin(phi));
    }
  }
  put(count - 1, POD_X1, spineY(POD_X1), spineZ(POD_X1), 0);
  const ring = (i: number, j: number): number => 1 + (i - 1) * around + (j % around);
  const index: number[] = [];
  for (let j = 0; j < around; j++) {
    index.push(0, ring(1, j), ring(1, j + 1));
    for (let i = 1; i + 1 < along; i++) index.push(ring(i, j), ring(i + 1, j), ring(i + 1, j + 1), ring(i, j), ring(i + 1, j + 1), ring(i, j + 1));
    index.push(ring(along - 1, j), count - 1, ring(along - 1, j + 1));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/* ------------------------------------------------------------------------------------------------
 * Bean lobes
 * ---------------------------------------------------------------------------------------------- */

const LOBE = new THREE.Color('#86e800');
const LOBE_RIM = new THREE.Color('#3c8c00');
const HALO = new THREE.Color('#f09000');

/** Face-plane offset from a lobe's centre of a feature placed at (s, t) from the eye line, tilted by the face roll. */
function faceOffset(face: FaceSpec, [s, t]: Point2): Point2 {
  const y = EYE_LINE + t;
  const cr = Math.cos(face.roll), sr = Math.sin(face.roll);
  return [s * cr - y * sr, s * sr + y * cr];
}

/**
 * A bean lobe: an ellipsoid along the bent spine, its pole toward the front so the face area is finely tessellated.
 * Vertex colours: light lime, a deep green rim underneath, and an amber glow around each cheek.
 */
function lobeGeometry(lobe: Lobe, { beanW, beanH }: DetailSpec): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, beanW, beanH).rotateX(Math.PI / 2);
  geometry.deleteAttribute('uv');
  geometry.applyMatrix4(lobe.matrix);
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  const p = new THREE.Vector3(), local = new THREE.Vector3(), n = new THREE.Vector3(), c = new THREE.Color();
  const cheeks = [faceOffset(lobe.bean.face, [-CHEEK[0], CHEEK[1]]), faceOffset(lobe.bean.face, CHEEK)];
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(nor, i);
    local.copy(p).applyMatrix4(lobe.inverse);
    c.copy(LOBE).lerp(LOBE_RIM, smoothstep(-0.3, -0.8, local.y));
    const facing = -n.dot(VIEW);
    if (facing > 0) {
      p.sub(lobe.center);
      const s = p.dot(FACE_E1), t = p.dot(FACE_E2);
      let glow = 0;
      for (const [cs, ct] of cheeks) glow = Math.max(glow, Math.exp(-(((s - cs) / HALO_RX) ** 2 + ((t - ct) / HALO_RY) ** 2)));
      c.lerp(HALO, glow * 0.7 * smoothstep(0, 0.4, facing));
    }
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/* ------------------------------------------------------------------------------------------------
 * Face decals: drawn in each bean's face plane and projected onto its lobe along the card view
 * ---------------------------------------------------------------------------------------------- */

interface DecalSpec {
  readonly shape: THREE.Shape;
  /** Shape origin in the face plane (before the face roll), relative to the eye line. */
  readonly at: Point2;
  readonly lift: number;
  readonly color: THREE.Color;
}

/**
 * Cast a ray along the card view through face-plane point (s, t) of a lobe and write the first surface hit and its
 * normal. The lobe is an exact ellipsoid, so the hit solves a quadratic in the lobe's unit-sphere space.
 */
function projectOnLobe(lobe: Lobe, s: number, t: number, point: THREE.Vector3, normal: THREE.Vector3): void {
  point.copy(lobe.center).addScaledVector(FACE_E1, s).addScaledVector(FACE_E2, t).addScaledVector(VIEW, -1);
  const o = normal.copy(point).applyMatrix4(lobe.inverse);
  const d = lobe.view;
  const a = d.lengthSq(), b = 2 * o.dot(d), c = o.lengthSq() - 1;
  const disc = b * b - 4 * a * c;
  if (disc < 0) throw new Error(`edamame: face decal at (${s.toFixed(3)}, ${t.toFixed(3)}) misses its bean`);
  const hit = (-b - Math.sqrt(disc)) / (2 * a);
  point.addScaledVector(VIEW, hit);
  o.addScaledVector(d, hit).applyMatrix3(lobe.normalMatrix).normalize();
}

function decal(spec: DecalSpec, lobe: Lobe, { decalEdge, decalCurve }: DetailSpec): THREE.BufferGeometry {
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
  for (let i = 0; i < pos.count; i++) {
    const [s, t] = faceOffset(lobe.bean.face, [spec.at[0] + pos.getX(i), spec.at[1] + pos.getY(i)]);
    projectOnLobe(lobe, s, t, point, normal);
    point.addScaledVector(normal, spec.lift);
    pos.setXYZ(i, point.x, point.y, point.z);
    normal.toArray(normals, i * 3);
    spec.color.toArray(colors, i * 3);
  }
  fine.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  fine.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return fine;
}

function ellipse(rx: number, ry: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.absellipse(0, 0, rx, ry, 0, Math.PI * 2, false, 0);
  return shape;
}

function capsule(a: Point2, b: Point2, width: number): THREE.Shape {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const shape = new THREE.Shape();
  shape.absarc(b[0], b[1], width / 2, ang - Math.PI / 2, ang + Math.PI / 2, false);
  shape.absarc(a[0], a[1], width / 2, ang + Math.PI / 2, ang + Math.PI * 1.5, false);
  shape.closePath();
  return shape;
}

/** The pink smile: an even-width arc with round ends, its ends turned up. */
function smileShape(segments: number): THREE.Shape {
  const centre = (u: number): Point2 => [u * MOUTH_HALF_W, MOUTH_SAG * (u * u - 1)];
  const top: THREE.Vector2[] = [], bottom: THREE.Vector2[] = [];
  for (let i = 0; i <= segments; i++) {
    const u = (2 * i) / segments - 1;
    const [x, y] = centre(u);
    const dx = MOUTH_HALF_W, dy = 2 * MOUTH_SAG * u;
    const len = Math.hypot(dx, dy);
    const nx = -dy / len, ny = dx / len;
    top.push(new THREE.Vector2(x + nx * MOUTH_W * 0.5, y + ny * MOUTH_W * 0.5));
    bottom.push(new THREE.Vector2(x - nx * MOUTH_W * 0.5, y - ny * MOUTH_W * 0.5));
  }
  const shape = new THREE.Shape();
  shape.setFromPoints(bottom);
  const [ex, ey] = centre(1);
  const endAngle = Math.atan2(2 * MOUTH_SAG, MOUTH_HALF_W);
  shape.absarc(ex, ey, MOUTH_W / 2, endAngle - Math.PI / 2, endAngle + Math.PI / 2, false);
  for (let i = top.length - 1; i >= 0; i--) {
    const v = top[i];
    if (v) shape.lineTo(v.x, v.y);
  }
  const [sx, sy] = centre(-1);
  shape.absarc(sx, sy, MOUTH_W / 2, Math.PI / 2 - endAngle, Math.PI * 1.5 - endAngle, false);
  shape.closePath();
  return shape;
}

const EYE = new THREE.Color('#3e0605');
const GLINT_COLOR = new THREE.Color('#fffdf0');
const CHEEK_COLOR = new THREE.Color('#b0560c');
/** Without ticks (low detail) the cheek mark takes the darker tone the ticks give it from afar. */
const CHEEK_PLAIN = new THREE.Color('#8a3c08');
const TICK = new THREE.Color('#4c0c04');
const SMILE = new THREE.Color('#ff3c7c');

/** One bean's card face: dot eyes and glints (unless the shell hides them), cheek marks with ticks, and the smile. */
function faceGeometry(lobe: Lobe, detail: DetailSpec): THREE.BufferGeometry {
  const specs: DecalSpec[] = [];
  for (const side of [-1, 1]) {
    if (lobe.bean.face.eyes) {
      specs.push({ shape: ellipse(EYE_RX, EYE_RY), at: [side * EYE_S, 0], lift: 0.0014, color: EYE });
      if (detail.fine) specs.push({ shape: ellipse(GLINT_R, GLINT_R), at: [side * GLINT[0], GLINT[1]], lift: 0.0022, color: GLINT_COLOR });
    }
    specs.push({ shape: ellipse(CHEEK_RX, CHEEK_RY), at: [side * CHEEK[0], CHEEK[1]], lift: 0.0012, color: detail.fine ? CHEEK_COLOR : CHEEK_PLAIN });
    if (detail.fine) {
      for (const dx of [-0.0075, 0, 0.0075]) {
        specs.push({ shape: capsule([0, -0.0045], [0, 0.0045], 0.0034), at: [side * CHEEK[0] + dx, CHEEK[1]], lift: 0.0018, color: TICK });
      }
    }
  }
  specs.push({ shape: smileShape(detail.decalCurve * 2), at: [0, MOUTH_T], lift: 0.0014, color: SMILE });
  return merge(specs.map((spec) => decal(spec, lobe, detail)));
}

/* ------------------------------------------------------------------------------------------------
 * Plate
 * ---------------------------------------------------------------------------------------------- */

type PlateTone = 'foot' | 'wall' | 'rim' | 'inner' | 'floor';

const PLATE_TONES: Readonly<Record<PlateTone, THREE.Color>> = {
  foot: new THREE.Color('#8a0608'),
  wall: new THREE.Color('#bc0a0c'),
  rim: new THREE.Color('#ff5c90'),
  inner: new THREE.Color('#c80c0c'),
  floor: new THREE.Color('#e01414'),
};

/** Lathe profile from the centre of the foot, up the outer wall, over the pink rim and back along the floor. */
const PLATE_PROFILE: readonly (readonly [r: number, y: number, tone: PlateTone])[] = [
  [0, 0, 'foot'], [0.3, 0, 'foot'], [0.318, 0.003, 'foot'], [0.33, 0.009, 'wall'], [0.365, 0.022, 'wall'], [0.39, 0.033, 'wall'],
  [0.402, 0.04, 'wall'], [0.408, 0.046, 'rim'], [PLATE_R, 0.05, 'rim'], [0.406, 0.0535, 'rim'], [0.399, 0.0542, 'rim'],
  [0.392, 0.053, 'inner'], [0.384, 0.049, 'inner'], [0.374, 0.042, 'inner'], [0.363, 0.035, 'inner'], [0.352, 0.0305, 'inner'],
  [0.338, 0.0284, 'floor'], [0.3, FLOOR, 'floor'], [0, FLOOR, 'floor'],
];

/** LatheGeometry lays out one vertex per profile point per segment, so each vertex takes its profile point's tone. */
function plateGeometry({ plateSegments }: DetailSpec): THREE.BufferGeometry {
  const geometry = new THREE.LatheGeometry(PLATE_PROFILE.map(([r, y]) => new THREE.Vector2(r, y)), plateSegments);
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const point = PLATE_PROFILE[i % PLATE_PROFILE.length];
    if (point) PLATE_TONES[point[2]].toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/* ------------------------------------------------------------------------------------------------
 * Recipe
 * ---------------------------------------------------------------------------------------------- */

export const edamame: Recipe = (b) => {
  const detail = DETAIL[b.detail];
  const pod = merge([shellGeometry(detail), ...LOBES.map((lobe) => lobeGeometry(lobe, detail))]);
  const faces = merge(LOBES.map((lobe) => faceGeometry(lobe, detail)));
  pod.translate(0, REST, 0);
  faces.translate(0, REST, 0);
  b.add(plateGeometry(detail), mat.plate());
  b.add(pod, mat.pod());
  b.add(faces, mat.face());
};
