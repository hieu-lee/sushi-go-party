/**
 * Wasabi, modelled on the Sushi Go Party card art: a soft, tall gumdrop of bright chartreuse paste with a broad,
 * slightly sagging base and a rounded top, sitting in the well of a glossy hot-pink plate. It has a contented face:
 * thick closed eyes curved like smiles, a small wavy mouth, orange-red cheeks with three dark dashes each, and a
 * cream shine dot beside each cheek. The card has no variants, so every variant value builds this model.
 */
import * as THREE from 'three';
import { cached, canvasTexture, noShadow, noise3 } from '../food-core';
import type { Builder, FoodDetail, Recipe } from '../food-core';

type Point2 = readonly [number, number];

interface DetailSpec {
  /** Columns around the paste and rows along its profile. */
  readonly columns: number;
  readonly rows: number;
  /** Lathe segments of the plate, and samples along its smoothed rim. */
  readonly plateSegments: number;
  readonly plateSamples: number;
}

const DETAIL: Readonly<Record<FoodDetail, DetailSpec>> = {
  high: { columns: 112, rows: 64, plateSegments: 80, plateSamples: 32 },
  low: { columns: 36, rows: 18, plateSegments: 40, plateSamples: 14 },
};

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Spline through (radius, height) points, resampled evenly along its length and kept on or above y = 0. */
function smoothProfile(points: readonly Point2[], samples: number): THREE.Vector2[] {
  return new THREE.SplineCurve(points.map(([r, y]) => new THREE.Vector2(r, y)))
    .getSpacedPoints(samples)
    .map((p) => new THREE.Vector2(Math.max(0, p.x), Math.max(0, p.y)));
}

/* ---------------------------------------------------------------------------------------------
 * Plate: a glossy hot-pink disc with a foot ring, a rounded raised rim and a flat inner well.
 * ------------------------------------------------------------------------------------------- */

/** Height of the plate's flat well floor, where the paste sits. */
const PLATE_FLOOR = 0.031;

/** (radius, height) of the underside, from the centre out over the foot ring that stands on y = 0. */
const PLATE_UNDERSIDE: readonly Point2[] = [[0, 0.004], [0.205, 0.004], [0.218, 0.001], [0.232, 0], [0.262, 0]];

/** (radius, height) from the foot ring's outer edge up the underside, over the rounded rim and down into the well. */
const PLATE_RIM: readonly Point2[] = [
  [0.262, 0], [0.276, 0.005], [0.33, 0.014], [0.385, 0.022], [0.414, 0.028], [0.428, 0.035], [0.43, 0.041], [0.425, 0.0465],
  [0.412, 0.049], [0.39, 0.0485], [0.355, 0.0445], [0.318, 0.037], [0.296, 0.0322], [0.278, PLATE_FLOOR],
];

/** The plate's lathe profile: the underside and foot as given, the rim smoothed, and an exactly flat well floor. */
const plateProfile = (samples: number): THREE.Vector2[] => [
  ...PLATE_UNDERSIDE.map(([r, y]) => new THREE.Vector2(r, y)),
  ...smoothProfile(PLATE_RIM, samples).slice(1),
  new THREE.Vector2(0.14, PLATE_FLOOR),
  new THREE.Vector2(0, PLATE_FLOOR),
];

/* ---------------------------------------------------------------------------------------------
 * Paste: rings of a (radius, height) profile with superellipse cross-sections, leaning a little to
 * the left near the top and bulging a little on the lower right, as on the card. Vertex colours
 * shade it from a light chartreuse top to a deeper olive base.
 * ------------------------------------------------------------------------------------------- */

/** Height of the paste above the plate floor, the leftward lean of its top and the bulge of its lower right side. */
const PASTE = { height: 0.475, lean: -0.012, bulge: 0.025 } as const;

/** (radius, height above the floor) from the base centre out under the sagging base and up to the rounded top. */
const PASTE_PROFILE: readonly Point2[] = [
  [0, 0], [0.1, 0], [0.185, 0], [0.224, 0.006], [0.248, 0.024], [0.263, 0.052], [0.268, 0.085], [0.263, 0.13], [0.248, 0.18],
  [0.227, 0.23], [0.205, 0.275], [0.19, 0.315], [0.177, 0.352], [0.165, 0.388], [0.152, 0.416], [0.133, 0.442], [0.1, 0.463],
  [0.055, 0.473], [0, PASTE.height],
];

const PASTE_TOP = new THREE.Color('#93a706');
const PASTE_MID = new THREE.Color('#859302');
const PASTE_BASE = new THREE.Color('#717d00');

function pastePoint(r: number, y: number, angle: number): THREE.Vector3 {
  const t = y / PASTE.height;
  const c = Math.cos(angle), s = Math.sin(angle);
  // Cross-sections are squarish, shallow superellipses near the base. The front stays broad and flat up through the
  // face, as on the card, so the eyes and cheeks near its edges are not wrapped round a narrow curve; the back rounds
  // into an oval and flattens above the middle, so the paste stays inside the rice of a nigiri the scene stacks on it
  // (the stacked nigiri sits 0.038 further forward).
  const n = s > 0 ? 2.6 + 0.3 * smooth(0.3, 0.75, t) : 2 + 0.6 * (1 - smooth(0.15, 0.6, t));
  const depth = s > 0 ? 0.84 + 0.06 * smooth(0.2, 0.8, t) : 0.84 - 0.18 * smooth(0.3, 0.55, t);
  const shape = (Math.abs(c) ** n + Math.abs(s / depth) ** n) ** (-1 / n);
  const bulge = 1 + PASTE.bulge * Math.max(0, c) * Math.sin(Math.PI * Math.min(1, t * 1.4));
  const lump = 1 + 0.012 * (noise3(c * 2.2 + 3, y * 7, s * 2.2) - 0.5);
  const k = r * shape * bulge * lump;
  return new THREE.Vector3(k * c + PASTE.lean * smooth(0.35, 0.85, t), y, k * s);
}

function pasteColor(p: THREE.Vector3, out: THREE.Color): THREE.Color {
  const t = p.y / PASTE.height;
  out.copy(PASTE_BASE).lerp(PASTE_MID, smooth(0, 0.45, t)).lerp(PASTE_TOP, smooth(0.45, 1, t));
  const mottle = noise3(p.x * 14, p.y * 14, p.z * 14) - 0.5;
  out.multiplyScalar(1 + 0.08 * mottle - 0.18 * (1 - smooth(0, 0.035, p.y)));
  return out;
}

interface Paste {
  readonly geometry: THREE.BufferGeometry;
  /** The shell's triangle list (the geometry's index), for cutting the face decal from it. */
  readonly index: readonly number[];
}

/** Closed paste shell with its base on y = 0: a pole at the base centre and at the top, rings in between. */
function pasteGeometry(spec: DetailSpec): Paste {
  const profile = smoothProfile(PASTE_PROFILE, spec.rows);
  const rings = profile.slice(1, -1);
  const positions: number[] = [];
  const colors: number[] = [];
  const color = new THREE.Color();
  const push = (p: THREE.Vector3): void => {
    positions.push(p.x, p.y, p.z);
    pasteColor(p, color);
    colors.push(color.r, color.g, color.b);
  };
  push(pastePoint(0, 0, 0));
  for (const ring of rings) {
    for (let j = 0; j < spec.columns; j++) push(pastePoint(ring.x, ring.y, (j / spec.columns) * Math.PI * 2));
  }
  push(pastePoint(0, PASTE.height, 0));
  const top = 1 + rings.length * spec.columns;
  const at = (i: number, j: number): number => 1 + i * spec.columns + (j % spec.columns);
  const index: number[] = [];
  for (let j = 0; j < spec.columns; j++) {
    index.push(0, at(0, j), at(0, j + 1));
    for (let i = 0; i + 1 < rings.length; i++) {
      const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j + 1), d = at(i + 1, j);
      index.push(a, d, b, b, d, c);
    }
    index.push(top, at(rings.length - 1, j + 1), at(rings.length - 1, j));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return { geometry, index };
}

/* ---------------------------------------------------------------------------------------------
 * Face: a decal cut from the paste's own front triangles. Its texture coordinates are a parallel
 * projection seen from 20 degrees above the front (about the in-game plate and hand-tray views):
 * u is x, and v is the height on that view's screen. Feature positions come from the card: each
 * card pixel was unprojected onto the paste through the harness's card camera (registered on the
 * card's plate, about 31 degrees up) and re-expressed in this projection. The eyes are then drawn
 * as level smiles in this projection, so they read as the card's contented closed eyes from the
 * game's lower views as well as from the card's angle; the card's slight head tilt (right side up)
 * is kept.
 * ------------------------------------------------------------------------------------------- */

const FACE_VIEW = THREE.MathUtils.degToRad(20);

const VIEW = new THREE.Vector3(0, Math.sin(FACE_VIEW), Math.cos(FACE_VIEW));

/** The face rectangle in projected units (paste frame, base at y = 0) that the texture covers. */
const FACE_RECT = { u0: -0.24, u1: 0.24, v0: 0.17, v1: 0.41 } as const;

const FACE_TEX = { width: 1024, height: 512 } as const;

/** Lift of the decal along the paste's normals. */
const DECAL_LIFT = 0.0012;

const FACE_INK = '#3d0603';

const MOUTH_INK = '#530803';

/** Face features in projected units: strokes are cubic Béziers; tilt is counter-clockwise seen from the front. */
const FEATURES = {
  eyes: [
    [[-0.172, 0.309], [-0.15, 0.283], [-0.083, 0.281], [-0.045, 0.307]],
    [[0.034, 0.318], [0.062, 0.299], [0.124, 0.297], [0.156, 0.332]],
  ],
  eyeWidth: 0.0185,
  mouth: [[-0.0606, 0.2618], [-0.0418, 0.2497], [-0.0238, 0.2619], [0.0057, 0.2568], [0.0385, 0.2594], [0.0582, 0.2717]],
  mouthWidth: 0.0105,
  cheeks: [
    { x: -0.14, y: 0.222, rx: 0.041, ry: 0.0265, tilt: 0.06 },
    { x: 0.125, y: 0.244, rx: 0.041, ry: 0.0265, tilt: 0.1 },
  ],
  dashes: { dx: 0.0195, length: 0.021, width: 0.0085 },
  shines: [[-0.178, 0.26], [0.163, 0.2825]],
  shineRadius: 0.0105,
} as const;

type Stroke = readonly (readonly [number, number])[];

/** A tapered stroke along a cubic Bézier: full width in the middle, a little thinner toward both ends. */
function taperedStroke(ctx: CanvasRenderingContext2D, curve: Stroke, width: number, px: (p: Point2) => [number, number]): void {
  const [p0, p1, p2, p3] = curve.map(px);
  if (!p0 || !p1 || !p2 || !p3) return;
  const steps = 48;
  const at = (t: number): [number, number] => {
    const u = 1 - t;
    return [
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ];
  };
  for (let i = 0; i < steps; i++) {
    const [ax, ay] = at(i / steps), [bx, by] = at((i + 1) / steps);
    const t = (i + 0.5) / steps;
    ctx.lineWidth = width * (0.7 + 0.3 * Math.sin(Math.PI * t) ** 0.5);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
  }
}

const faceTexture = (): THREE.Texture =>
  canvasTexture('tex:wasabi-face', FACE_TEX.width, FACE_TEX.height, (ctx, w, h) => {
    const scale = w / (FACE_RECT.u1 - FACE_RECT.u0);
    const px = ([u, v]: Point2): [number, number] => [(u - FACE_RECT.u0) * scale, (FACE_RECT.v1 - v) * scale];
    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const cheek of FEATURES.cheeks) {
      const [cx, cy] = px([cheek.x, cheek.y]);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-cheek.tilt);
      ctx.scale(1, cheek.ry / cheek.rx);
      const r = cheek.rx * scale;
      const blush = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
      blush.addColorStop(0, 'rgba(118, 32, 2, 1)');
      blush.addColorStop(0.55, 'rgba(128, 42, 4, 0.95)');
      blush.addColorStop(0.8, 'rgba(140, 80, 4, 0.55)');
      blush.addColorStop(1, 'rgba(146, 96, 0, 0)');
      ctx.fillStyle = blush;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = FACE_INK;
      ctx.lineWidth = FEATURES.dashes.width * scale;
      const { dx, length } = FEATURES.dashes;
      const c = Math.cos(cheek.tilt), s = Math.sin(cheek.tilt);
      for (const k of [-1, 0, 1]) {
        const x = cheek.x + k * dx * c, y = cheek.y + k * dx * s;
        ctx.beginPath();
        ctx.moveTo(...px([x + (s * length) / 2, y - (c * length) / 2]));
        ctx.lineTo(...px([x - (s * length) / 2, y + (c * length) / 2]));
        ctx.stroke();
      }
    }
    ctx.strokeStyle = FACE_INK;
    for (const eye of FEATURES.eyes) taperedStroke(ctx, eye, FEATURES.eyeWidth * scale, px);
    ctx.strokeStyle = MOUTH_INK;
    ctx.lineWidth = FEATURES.mouthWidth * scale;
    ctx.beginPath();
    FEATURES.mouth.forEach((p, i) => (i === 0 ? ctx.moveTo(...px(p)) : ctx.lineTo(...px(p))));
    ctx.stroke();
    ctx.fillStyle = '#fde6c8';
    for (const shine of FEATURES.shines) {
      const [x, y] = px(shine);
      ctx.beginPath();
      ctx.arc(x, y, FEATURES.shineRadius * scale, 0, Math.PI * 2);
      ctx.fill();
    }
  });

/** The face texture, clamped to its transparent border so the decal shows nothing outside the face. */
const clampedFaceTexture = (): THREE.Texture => {
  const texture = faceTexture();
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
};

/** Face texture coordinates of a point on the paste (paste frame, base at y = 0). */
function faceUv(p: THREE.Vector3): [number, number] {
  const v = p.y * Math.cos(FACE_VIEW) - p.z * Math.sin(FACE_VIEW);
  return [(p.x - FACE_RECT.u0) / (FACE_RECT.u1 - FACE_RECT.u0), (v - FACE_RECT.v0) / (FACE_RECT.v1 - FACE_RECT.v0)];
}

/** The paste's own front triangles that reach into the face rectangle, lifted along their normals. */
function faceDecal({ geometry: paste, index }: Paste): THREE.BufferGeometry {
  const pos = paste.getAttribute('position'), nor = paste.getAttribute('normal');
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  const uvOf = new Map<number, [number, number]>();
  const uv = (i: number): [number, number] => {
    const hit = uvOf.get(i);
    if (hit) return hit;
    const made = faceUv(p.fromBufferAttribute(pos, i));
    uvOf.set(i, made);
    return made;
  };
  const facing = (i: number): boolean => n.fromBufferAttribute(nor, i).dot(VIEW) > 0.05;
  const inside = ([u, v]: [number, number]): boolean => u > 0 && u < 1 && v > 0 && v < 1;
  const remap = new Map<number, number>();
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], out: number[] = [];
  for (let t = 0; t + 2 < index.length; t += 3) {
    const ids = index.slice(t, t + 3);
    if (!ids.every(facing) || !ids.some((i) => inside(uv(i)))) continue;
    for (const i of ids) {
      let k = remap.get(i);
      if (k === undefined) {
        k = remap.size;
        remap.set(i, k);
        n.fromBufferAttribute(nor, i);
        p.fromBufferAttribute(pos, i).addScaledVector(n, DECAL_LIFT);
        positions.push(p.x, p.y, p.z);
        normals.push(n.x, n.y, n.z);
        uvs.push(...uv(i));
      }
      out.push(k);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(out);
  return geometry;
}

/* ---------------------------------------------------------------------------------------------
 * Materials (cache keys carry the dish name).
 * ------------------------------------------------------------------------------------------- */

const PASTE_SURFACE = {
  roughness: 0.62, sheen: 0.3, sheenColor: new THREE.Color('#c8dc30'), sheenRoughness: 0.45, specularIntensity: 0.15, envMapIntensity: 0.3,
} as const;

const pasteMaterial = (): THREE.MeshPhysicalMaterial =>
  cached('wasabi-paste', () => new THREE.MeshPhysicalMaterial({ color: '#ffffff', vertexColors: true, ...PASTE_SURFACE }));

const faceMaterial = (): THREE.MeshPhysicalMaterial =>
  noShadow(cached('wasabi-face', () => new THREE.MeshPhysicalMaterial({
    map: clampedFaceTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    ...PASTE_SURFACE,
  })));

const plateMaterial = (): THREE.MeshPhysicalMaterial =>
  cached('wasabi-plate', () => new THREE.MeshPhysicalMaterial({
    color: '#f03a8a', roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.12, specularIntensity: 0.5, envMapIntensity: 0.7,
  }));

export const wasabi: Recipe = (b: Builder) => {
  const spec = DETAIL[b.detail];
  b.add(new THREE.LatheGeometry(plateProfile(spec.plateSamples), spec.plateSegments), plateMaterial());
  const paste = pasteGeometry(spec);
  b.add(paste.geometry, pasteMaterial(), [0, PLATE_FLOOR, 0]);
  b.add(faceDecal(paste), faceMaterial(), [0, PLATE_FLOOR, 0]);
};
