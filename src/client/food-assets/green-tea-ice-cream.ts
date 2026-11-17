/**
 * Green tea ice cream, modelled on the Sushi Go Party card art: two bright chartreuse matcha scoops pressed together
 * in a deep, glossy cream bowl whose rim is pinched into a pouring lip at the back left. The big scoop at the back
 * sleeps contentedly (thick closed eyes curved like smiles, a small smile, red-brown cheeks with three dark dashes
 * and a cream shine dot) under a pink cherry blossom on its crown. The small scoop in front looks out with round
 * black eyes and a small smile, has a wooden ice-cream spoon stuck in its top and a fallen blossom petal lying
 * beside the spoon. The card has no variants, so every variant value builds this model.
 */
import * as THREE from 'three';
import { cached, noShadow, noise3 } from '../food-core';
import type { Builder, FoodDetail, Recipe, V3 } from '../food-core';

type Point2 = readonly [number, number];

interface DetailSpec {
  /** Columns around the bowl, and samples per curve of its profile. */
  readonly bowlColumns: number;
  readonly bowlDivisions: number;
  /** Rings and columns of the big scoop (the small scoop scales both by its radius). */
  readonly scoopRings: number;
  readonly scoopColumns: number;
  /** Samples along and across a face stroke; rings and outline segments of a face patch. */
  readonly strokeSamples: number;
  readonly strokeAcross: number;
  readonly patchRings: number;
  readonly patchSegments: number;
  /** Rings and outline samples of a blossom petal. */
  readonly petalRings: number;
  readonly petalOutline: number;
  /** Lift of face details above the scoop's exact surface (clears the facets of the coarser low-detail scoops). */
  readonly lift: number;
  /** Stamen dots in the blossom's centre. */
  readonly stamens: boolean;
}

const DETAIL: Readonly<Record<FoodDetail, DetailSpec>> = {
  high: { bowlColumns: 80, bowlDivisions: 8, scoopRings: 40, scoopColumns: 80, strokeSamples: 18, strokeAcross: 4, patchRings: 3, patchSegments: 18, petalRings: 4, petalOutline: 24, lift: 0.0012, stamens: true },
  low: { bowlColumns: 36, bowlDivisions: 4, scoopRings: 14, scoopColumns: 28, strokeSamples: 10, strokeAcross: 2, patchRings: 1, patchSegments: 10, petalRings: 2, petalOutline: 14, lift: 0.0026, stamens: false },
};

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

const hex = (value: string): THREE.Color => new THREE.Color(value);

/** Constant vertex colour, for parts merged under a vertex-coloured material. */
function tint(geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) colors.set([color.r, color.g, color.b], i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** Indexed geometry from flat position and colour lists, with smooth normals. */
function meshFrom(positions: readonly number[], colors: readonly number[], index: readonly number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex([...index]);
  geometry.computeVertexNormals();
  return geometry;
}

/* ---------------------------------------------------------------------------------------------
 * Bowl: a deep, glossy cream bowl on a low foot ring, with a rolled lip. One closed shell revolved
 * from a (radius, height) profile that runs from the centre of the underside out over the foot, up
 * the outer wall, over the lip and down the inner wall to the centre of the inner floor. The rim is
 * pinched into a pouring lip at the back left, as on the card.
 * ------------------------------------------------------------------------------------------- */

/** Height of the top of the rim. */
const RIM_Y = 0.36;
/** The rolled lip: a half circle whose outer side is the bowl's widest radius, 0.4. */
const LIP = { r: 0.0125, x: 0.4 - 0.0125, y: RIM_Y - 0.0125 } as const;
/** Inner radius just under the lip. */
const LIP_INNER = LIP.x - LIP.r;
/** Height of the flat inner floor. */
const FLOOR_Y = 0.062;
/** Outer radius of the foot ring the bowl stands on. */
const FOOT_R = 0.175;

/**
 * The pouring lip (card: its tip at (250, 41)): plan angle (back left), angular half-widths toward the bowl's left side,
 * where the rim rises gently toward it, and toward the back, where it drops away sharply; how far it reaches out and up,
 * and how far down the wall the pinch starts.
 */
const SPOUT = { angle: Math.atan2(-0.94, -0.35), left: 0.34, right: 0.15, out: 0.04, up: 0.05, depth: 0.16 } as const;

const BOWL_OUTER = hex('#f4f8c0');
const BOWL_INNER = hex('#f2f5b8');
const BOWL_DEEP = hex('#dfe39a');
const BOWL_FOOT = hex('#d6c9a2');

interface Profile {
  readonly points: THREE.Vector2[];
  /** Index of the first point of the inner wall (the end of the lip). */
  readonly innerStart: number;
}

/** Points along a curve, without its first point (the previous curve's last). */
const curvePoints = (curve: THREE.Curve<THREE.Vector2>, samples: number): THREE.Vector2[] => curve.getPoints(samples).slice(1);

function bowlProfile(divisions: number): Profile {
  const v = (x: number, y: number): THREE.Vector2 => new THREE.Vector2(x, y);
  const foot = Math.max(2, Math.round(divisions / 3));
  const outer = [
    v(0, 0),
    v(FOOT_R - 0.01, 0),
    ...curvePoints(new THREE.EllipseCurve(FOOT_R - 0.01, 0.01, 0.01, 0.01, -Math.PI / 2, 0, false), foot),
    v(FOOT_R, 0.016),
    ...curvePoints(new THREE.QuadraticBezierCurve(v(FOOT_R, 0.016), v(FOOT_R, 0.03), v(0.2, 0.031)), foot),
    ...curvePoints(new THREE.CubicBezierCurve(v(0.2, 0.031), v(0.27, 0.036), v(0.336, 0.104), v(LIP.x + LIP.r, LIP.y)), divisions * 2),
    ...curvePoints(new THREE.EllipseCurve(LIP.x, LIP.y, LIP.r, LIP.r, 0, Math.PI, false), divisions),
  ];
  const inner = [
    ...curvePoints(new THREE.CubicBezierCurve(v(LIP_INNER, LIP.y), v(0.322, LIP.y - 0.16), v(0.27, FLOOR_Y), v(0.16, FLOOR_Y)), divisions * 2),
    v(0, FLOOR_Y),
  ];
  return { points: [...outer, ...inner], innerStart: outer.length - 1 };
}

/** Radius of the (faceted) inner wall at a height, interpolated from the profile; LIP_INNER above the lip. */
function innerWall(profile: Profile): (y: number) => number {
  const wall = profile.points.slice(profile.innerStart);
  return (y) => {
    if (y >= LIP.y) return LIP_INNER;
    for (let i = 1; i < wall.length; i++) {
      const a = wall[i - 1], b = wall[i];
      if (!a || !b || y < b.y) continue;
      const t = a.y === b.y ? 1 : (y - b.y) / (a.y - b.y);
      return b.x + (a.x - b.x) * t;
    }
    return 0;
  };
}

/** Pulls the rim out and up around the spout's plan angle. */
function pinchSpout(p: THREE.Vector3): void {
  const r = Math.hypot(p.x, p.z);
  if (r < 1e-9) return;
  const a = Math.atan2(p.z, p.x) - SPOUT.angle;
  const delta = Math.atan2(Math.sin(a), Math.cos(a));
  const w = Math.exp(-((delta / (delta < 0 ? SPOUT.left : SPOUT.right)) ** 2));
  const s = smooth(RIM_Y - SPOUT.depth, RIM_Y, p.y);
  const k = (r + SPOUT.out * w * w * s * s) / r;
  p.x *= k;
  p.z *= k;
  p.y += SPOUT.up * w * s;
}

/** Closed bowl shell: a pole at the centre of the underside and of the inner floor, rings in between. */
function bowlGeometry(profile: Profile, columns: number): THREE.BufferGeometry {
  const { points, innerStart } = profile;
  const positions: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  const p = new THREE.Vector3();
  const color = new THREE.Color();
  const push = (j: number): void => {
    pinchSpout(p);
    positions.push(p.x, p.y, p.z);
    const pr = points[j] ?? new THREE.Vector2();
    if (j >= innerStart) color.copy(BOWL_DEEP).lerp(BOWL_INNER, smooth(FLOOR_Y, RIM_Y - 0.06, pr.y));
    else if (pr.y < 0.017 && pr.x <= FOOT_R) color.copy(BOWL_FOOT);
    else color.copy(BOWL_OUTER).multiplyScalar(0.94 + 0.06 * smooth(0.02, 0.2, pr.y));
    colors.push(color.r, color.g, color.b);
  };
  const last = points.length - 1;
  p.set(0, points[0]?.y ?? 0, 0);
  push(0);
  for (let j = 1; j < last; j++) {
    const pr = points[j] ?? new THREE.Vector2();
    for (let i = 0; i < columns; i++) {
      const a = (i / columns) * Math.PI * 2;
      p.set(pr.x * Math.cos(a), pr.y, pr.x * Math.sin(a));
      push(j);
    }
  }
  p.set(0, points[last]?.y ?? 0, 0);
  push(last);
  const ring = (j: number, i: number): number => 1 + (j - 1) * columns + (i % columns);
  const bottom = 0, top = 1 + (last - 1) * columns;
  for (let i = 0; i < columns; i++) {
    index.push(ring(1, i), ring(1, i + 1), bottom);
    for (let j = 1; j < last - 1; j++) {
      index.push(ring(j, i), ring(j + 1, i), ring(j, i + 1));
      index.push(ring(j + 1, i), ring(j + 1, i + 1), ring(j, i + 1));
    }
    index.push(ring(last - 1, i), top, ring(last - 1, i + 1));
  }
  return meshFrom(positions, colors, index);
}

/* ---------------------------------------------------------------------------------------------
 * Scoops: soft ellipsoids with gentle lumps, flatter above the centre than below (the hidden lower
 * half reaches down into the bowl), and pressed against the bowl's inner wall and floor so they never
 * poke through it. Vertex colours shade them from a bright chartreuse top to a deeper base, darker
 * where the two scoops meet and where they touch the bowl.
 * ------------------------------------------------------------------------------------------- */

interface ScoopSpec {
  readonly center: V3;
  /** Horizontal radius, and vertical radii above and below the centre. */
  readonly radius: number;
  readonly top: number;
  readonly bottom: number;
  /** Extra width low on the scoop, where it slumps into the bowl. */
  readonly slump: number;
  readonly seed: number;
}

/**
 * Centres and sizes are registered on the card (see CARD): the big scoop's outline is centred at (288, 268) in the crop
 * and 158 pixels across its radius, the small scoop's at about (462, 340), 128 pixels wide and much flatter on top.
 */
const BIG: ScoopSpec = { center: [-0.073, 0.272, -0.075], radius: 0.214, top: 0.196, bottom: 0.215, slump: 0.05, seed: 3 };
const SMALL: ScoopSpec = { center: [0.172, 0.295, 0.1], radius: 0.17, top: 0.127, bottom: 0.24, slump: 0.03, seed: 11 };

/** Gap kept between a scoop and the bowl's inner wall and floor. */
const WALL_GAP = 0.004;

const MATCHA_TOP = hex('#80a400');
const MATCHA_MID = hex('#6e8f00');
const MATCHA_BASE = hex('#587400');

class Scoop {
  readonly center: THREE.Vector3;
  private readonly d = new THREE.Vector3();
  private readonly probe = new THREE.Vector3();

  constructor(readonly spec: ScoopSpec, private readonly wall: (y: number) => number) {
    this.center = new THREE.Vector3(...spec.center);
  }

  /**
   * The surface point in a unit direction from the centre. Where the soft ellipsoid would reach past the bowl's inner
   * wall or floor, the point is drawn back toward the centre to where it meets them, so the scoop stays a radial graph
   * around its centre (no folds) and presses flat against the bowl.
   */
  point(dir: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const { radius, top, bottom, slump, seed } = this.spec;
    const vertical = dir.y > 0 ? top : bottom;
    const horizontal = radius * (1 + slump * smooth(0.2, -0.6, dir.y));
    const lumps = 1 + 0.022 * (noise3(dir.x * 2.4 + seed, dir.y * 2.4, dir.z * 2.4) - 0.5) + 0.008 * (noise3(dir.x * 7 + seed, dir.y * 7, dir.z * 7) - 0.5);
    let t = lumps / Math.hypot(dir.x / horizontal, dir.y / vertical, dir.z / horizontal);
    if (!this.inCavity(out.copy(this.center).addScaledVector(dir, t))) {
      let lo = 0;
      for (let k = 0; k < 14; k++) {
        const mid = (lo + t) / 2;
        if (this.inCavity(out.copy(this.center).addScaledVector(dir, mid))) lo = mid;
        else t = mid;
      }
      t = lo;
    }
    return out.copy(this.center).addScaledVector(dir, t);
  }

  /** Inside the bowl's cavity, keeping WALL_GAP from its inner wall and floor (anything above the rim is free). */
  private inCavity(p: THREE.Vector3): boolean {
    if (p.y < FLOOR_Y + WALL_GAP) return false;
    return p.y >= RIM_Y || Math.hypot(p.x, p.z) <= this.wall(p.y) - WALL_GAP;
  }

  /** Outward surface normal in a unit direction, by central differences over the surface. */
  normal(dir: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const t1 = new THREE.Vector3(0, 1, 0).cross(dir);
    if (t1.lengthSq() < 1e-6) t1.set(1, 0, 0);
    t1.normalize();
    const t2 = new THREE.Vector3().crossVectors(dir, t1);
    const e = 0.004;
    const at = (a: THREE.Vector3, s: number): THREE.Vector3 => this.point(this.d.copy(dir).addScaledVector(a, s).normalize(), new THREE.Vector3());
    const du = at(t1, e).sub(at(t1, -e));
    const dv = at(t2, e).sub(at(t2, -e));
    out.crossVectors(du, dv).normalize();
    if (out.dot(dir) < 0) out.negate();
    return out;
  }

  /** Whether a point lies inside the scoop. */
  contains(p: THREE.Vector3): boolean {
    const rel = this.d.copy(p).sub(this.center);
    const distance = rel.length();
    if (distance < 1e-9) return true;
    return distance <= this.point(rel.divideScalar(distance), this.probe).distanceTo(this.center);
  }

  /** First point where a ray (unit direction) meets the scoop, or null if it misses: marched through the scoop's bounding sphere, then bisected. */
  hit(origin: THREE.Vector3, dir: THREE.Vector3): THREE.Vector3 | null {
    const { radius, slump, top, bottom } = this.spec;
    const bound = 1.02 * Math.max(radius * (1 + slump), top, bottom);
    const toCentre = new THREE.Vector3().subVectors(this.center, origin);
    const closest = toCentre.dot(dir), miss = toCentre.lengthSq() - closest * closest;
    if (miss > bound * bound) return null;
    const reach = Math.sqrt(bound * bound - miss);
    const p = new THREE.Vector3();
    const step = 0.01;
    for (let t = Math.max(0, closest - reach); t < closest + reach; t += step) {
      if (!this.contains(p.copy(origin).addScaledVector(dir, t))) continue;
      let lo = Math.max(0, t - step), hi = t;
      for (let k = 0; k < 14; k++) {
        const mid = (lo + hi) / 2;
        if (this.contains(p.copy(origin).addScaledVector(dir, mid))) hi = mid;
        else lo = mid;
      }
      return p.copy(origin).addScaledVector(dir, hi);
    }
    return null;
  }

  /** Direction from the centre to a point. */
  direction(p: THREE.Vector3): THREE.Vector3 {
    return new THREE.Vector3().subVectors(p, this.center).normalize();
  }
}

/**
 * Closed scoop shell: rings of latitude around the vertical between a pole at the crown (under the blossom or the fallen
 * petal) and one at the base (inside the bowl), each vertex placed on the scoop's surface in its direction.
 */
function scoopGeometry(scoop: Scoop, other: Scoop, wall: (y: number) => number, rings: number, columns: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  const dir = new THREE.Vector3(), p = new THREE.Vector3(), color = new THREE.Color();
  const { center } = scoop;
  const { top, bottom } = scoop.spec;
  const push = (): void => {
    scoop.point(dir, p);
    positions.push(p.x, p.y, p.z);
    const h = (p.y - center.y) / (p.y > center.y ? top : bottom);
    color.copy(MATCHA_BASE).lerp(MATCHA_MID, smooth(-0.7, 0.1, h)).lerp(MATCHA_TOP, smooth(0.1, 0.9, h));
    const toOther = other.center.distanceTo(p) - other.spec.radius;
    const toWall = p.y < RIM_Y ? wall(p.y) - Math.hypot(p.x, p.z) : 1;
    const mottle = noise3(p.x * 40, p.y * 40, p.z * 40) - 0.5;
    color.multiplyScalar((1 + 0.05 * mottle) * (1 - 0.2 * (1 - smooth(-0.02, 0.05, toOther))) * (1 - 0.22 * (1 - smooth(WALL_GAP, 0.04, toWall))));
    colors.push(color.r, color.g, color.b);
  };
  dir.set(0, 1, 0);
  push();
  for (let j = 1; j < rings; j++) {
    const theta = (Math.PI * j) / rings;
    for (let i = 0; i < columns; i++) {
      const phi = (Math.PI * 2 * i) / columns;
      dir.set(Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi));
      push();
    }
  }
  dir.set(0, -1, 0);
  push();
  const at = (j: number, i: number): number => 1 + (j - 1) * columns + (i % columns);
  const base = 1 + (rings - 1) * columns;
  for (let i = 0; i < columns; i++) {
    index.push(0, at(1, i + 1), at(1, i));
    for (let j = 1; j < rings - 1; j++) {
      index.push(at(j, i), at(j, i + 1), at(j + 1, i));
      index.push(at(j, i + 1), at(j + 1, i + 1), at(j + 1, i));
    }
    index.push(at(rings - 1, i), at(rings - 1, i + 1), base);
  }
  return meshFrom(positions, colors, index);
}

/* ---------------------------------------------------------------------------------------------
 * Faces: every eye, mouth, cheek and shine dot is a thin domed patch that follows the scoop's
 * surface. Its outline is taken from the card: card pixels are turned into offsets from the scoop's
 * centre in the card's view, then projected onto the scoop along a slightly lower design view, nearer
 * the angle of the game's table cameras, so the faces read from the table and from the card's angle.
 * ------------------------------------------------------------------------------------------- */

/**
 * Card registration on evidence/polish/green-tea-ice-cream/official-card-dish.png (700 by 580 pixels, cut from the 900 dpi
 * render of the card): the rim's centre (0, RIM_Y, 0) sits at pixel (344, 248), the rim radius 0.4 spans 295 pixels, the
 * card views the bowl from 32 degrees above the table and draws it rolled 5.8 degrees clockwise.
 */
const CARD = { x: 344, y: 248, pxPerUnit: 737.5, roll: THREE.MathUtils.degToRad(5.8), elevation: THREE.MathUtils.degToRad(32) } as const;

/** Elevation of the view the face details are projected along. */
const DESIGN_ELEVATION = THREE.MathUtils.degToRad(28);

interface Stroke {
  readonly from: Point2;
  readonly via: Point2;
  readonly to: Point2;
  /** Width in card pixels. */
  readonly width: number;
  readonly color: THREE.Color;
}

interface Spot {
  readonly at: Point2;
  /** Half-axes in card pixels. */
  readonly radius: Point2;
  /** Rotation in degrees, counter-clockwise on the card. */
  readonly tilt?: number;
  /** Ink spots (eyes) are glossy, paint spots (cheeks, shine dots) matte. */
  readonly layer: 'ink' | 'paint';
  readonly color: THREE.Color;
  /** Height of the patch's dome, and its extra lift (to sit on top of another patch). */
  readonly dome: number;
  readonly raise?: number;
}

const BROWN_INK = hex('#3e0703');
const BLACK_INK = hex('#100504');
const CHEEK = hex('#c8582a');
const CHEEK_DASH = hex('#7c1404');
const CREAM_SHINE = hex('#fff4d2');
const PEACH_SHINE = hex('#ffc9ad');

/** A cheek: an orange-red oval with three dark dashes inside, as on the card. */
function cheek(at: Point2, radius: Point2, tilt: number): Spot[] {
  const a = THREE.MathUtils.degToRad(tilt);
  const dashes = [-0.5, 0, 0.5].map((f): Spot => ({
    at: [at[0] + f * radius[0] * Math.cos(a), at[1] - f * radius[0] * Math.sin(a)],
    radius: [radius[0] * 0.17, radius[1] * 0.58],
    tilt,
    layer: 'paint',
    color: CHEEK_DASH,
    dome: 0.0006,
    raise: 0.0009,
  }));
  return [{ at, radius, tilt, layer: 'paint', color: CHEEK, dome: 0.0012 }, ...dashes];
}

interface Face {
  readonly strokes: readonly Stroke[];
  readonly spots: readonly Spot[];
}

/** The big scoop sleeps: closed eyes curved like smiles, a small smile, a cheek and a shine dot. */
const BIG_FACE: Face = {
  strokes: [
    { from: [176, 265], via: [205, 273], to: [243, 243], width: 18, color: BROWN_INK },
    // Drawn 5 pixels higher than on the card, so its right end stays clear of the small scoop pressed against it.
    { from: [340, 221], via: [380, 246], to: [420, 220], width: 18, color: BROWN_INK },
    { from: [273, 250], via: [298, 266], to: [324, 245], width: 14, color: BROWN_INK },
  ],
  spots: [
    // Only the left cheek: the right one would sit inside the small scoop, which hides it on the card too.
    ...cheek([176.5, 303], [21, 13], 8),
    { at: [147, 283.5], radius: [8.5, 6.5], layer: 'paint', color: CREAM_SHINE, dome: 0.0012 },
  ],
};

/** The small scoop looks out with round black eyes, a small smile, cheeks and peach shine dots. */
const SMALL_FACE: Face = {
  strokes: [{ from: [412, 334], via: [430, 351], to: [451, 339], width: 10, color: BROWN_INK }],
  spots: [
    { at: [382.4, 323.5], radius: [11.5, 13], layer: 'ink', color: BLACK_INK, dome: 0.0055 },
    { at: [486.6, 338.6], radius: [11.5, 13], layer: 'ink', color: BLACK_INK, dome: 0.0055 },
    ...cheek([371.4, 347.2], [16.5, 11], -7),
    ...cheek([500.6, 361.4], [16.5, 10.5], -7),
    { at: [360.5, 326], radius: [4, 4], layer: 'paint', color: PEACH_SHINE, dome: 0.001 },
    { at: [515.5, 347], radius: [3.5, 3.5], layer: 'paint', color: PEACH_SHINE, dome: 0.001 },
  ],
};

/** Projects card pixels onto a scoop along the design view. */
class FaceProjector {
  private readonly x = new THREE.Vector3(1, 0, 0);
  private readonly up = new THREE.Vector3(0, Math.cos(DESIGN_ELEVATION), -Math.sin(DESIGN_ELEVATION));
  private readonly view = new THREE.Vector3(0, Math.sin(DESIGN_ELEVATION), Math.cos(DESIGN_ELEVATION));
  private readonly centre: THREE.Vector2;

  constructor(private readonly scoop: Scoop) {
    const c = scoop.center;
    this.centre = new THREE.Vector2(
      CARD.x + CARD.pxPerUnit * c.x,
      CARD.y - CARD.pxPerUnit * ((c.y - RIM_Y) * Math.cos(CARD.elevation) - c.z * Math.sin(CARD.elevation)),
    );
  }

  /** Offset of a card pixel from the scoop's centre, in model units, x right and y up, with the card's roll undone. */
  offset(q: Point2): THREE.Vector2 {
    const dx = q[0] - CARD.x, dy = q[1] - CARD.y;
    const c = Math.cos(CARD.roll), s = Math.sin(CARD.roll);
    const ux = CARD.x + dx * c + dy * s, uy = CARD.y - dx * s + dy * c;
    return new THREE.Vector2((ux - this.centre.x) / CARD.pxPerUnit, (this.centre.y - uy) / CARD.pxPerUnit);
  }

  /** Surface point and normal under an offset, lifted along the normal. */
  place(o: THREE.Vector2, lift: number, out: THREE.Vector3): THREE.Vector3 {
    const origin = this.scoop.center.clone().addScaledVector(this.x, o.x).addScaledVector(this.up, o.y).addScaledVector(this.view, 0.6);
    const hit = this.scoop.hit(origin, this.view.clone().negate());
    if (!hit) throw new Error('green-tea-ice-cream: face detail lies off its scoop');
    const n = this.scoop.normal(this.scoop.direction(hit), new THREE.Vector3());
    return out.copy(hit).addScaledVector(n, lift);
  }
}

/**
 * A stroke of even width along a quadratic curve, with round, slightly narrower ends: rows along the curve (closer
 * together toward the ends, where the caps turn), columns across it, domed across, closed by a point at each end.
 */
function strokeGeometry(face: FaceProjector, stroke: Stroke, spec: DetailSpec): THREE.BufferGeometry {
  const curve = new THREE.QuadraticBezierCurve(face.offset(stroke.from), face.offset(stroke.via), face.offset(stroke.to));
  const half = stroke.width / 2 / CARD.pxPerUnit;
  const length = curve.getLength();
  const dome = Math.min(0.0028, half * 0.22);
  const rows = spec.strokeSamples, cols = spec.strokeAcross;
  const positions: number[] = [];
  const index: number[] = [];
  const p = new THREE.Vector3();
  const push = (o: THREE.Vector2, lift: number): void => {
    face.place(o, lift, p);
    positions.push(p.x, p.y, p.z);
  };
  push(curve.getPointAt(0), spec.lift);
  for (let i = 1; i < rows; i++) {
    const u = (1 - Math.cos((Math.PI * i) / rows)) / 2;
    const fromEnd = Math.min(u, 1 - u) * length;
    const cap = Math.sqrt(1 - (1 - Math.min(1, fromEnd / half)) ** 2);
    const width = half * cap * (0.78 + 0.22 * Math.sin(Math.PI * u));
    const centre = curve.getPointAt(u), tangent = curve.getTangentAt(u);
    const across = new THREE.Vector2(-tangent.y, tangent.x);
    for (let j = 0; j <= cols; j++) {
      const s = (j / cols) * 2 - 1;
      push(centre.clone().addScaledVector(across, s * width), spec.lift + dome * cap * Math.sqrt(1 - s * s));
    }
  }
  push(curve.getPointAt(1), spec.lift);
  const at = (i: number, j: number): number => 1 + (i - 1) * (cols + 1) + j;
  const end = 1 + (rows - 1) * (cols + 1);
  for (let j = 0; j < cols; j++) {
    index.push(0, at(1, j), at(1, j + 1));
    for (let i = 1; i < rows - 1; i++) {
      index.push(at(i, j), at(i + 1, j), at(i + 1, j + 1));
      index.push(at(i, j), at(i + 1, j + 1), at(i, j + 1));
    }
    index.push(at(rows - 1, j), end, at(rows - 1, j + 1));
  }
  const colors: number[] = [];
  for (let i = 0; i < positions.length; i += 3) colors.push(stroke.color.r, stroke.color.g, stroke.color.b);
  return meshFrom(positions, colors, index);
}

/** A spot: an elliptical domed patch, rings around a centre vertex. */
function spotGeometry(face: FaceProjector, spot: Spot, spec: DetailSpec): THREE.BufferGeometry {
  const centre = face.offset(spot.at);
  const tilt = THREE.MathUtils.degToRad(spot.tilt ?? 0) + CARD.roll;
  const rx = spot.radius[0] / CARD.pxPerUnit, ry = spot.radius[1] / CARD.pxPerUnit;
  // Small spots need fewer rings and outline segments.
  const size = Math.max(spot.radius[0], spot.radius[1]);
  const rings = Math.max(1, Math.min(spec.patchRings, Math.round(size / 5))), segments = Math.max(8, Math.min(spec.patchSegments, Math.round(size * 1.3)));
  const base = spec.lift + (spot.raise ?? 0);
  const positions: number[] = [];
  const index: number[] = [];
  const p = new THREE.Vector3();
  const push = (o: THREE.Vector2, lift: number): void => {
    face.place(o, lift, p);
    positions.push(p.x, p.y, p.z);
  };
  push(centre, base + spot.dome);
  for (let j = 1; j <= rings; j++) {
    const q = j / rings;
    for (let k = 0; k < segments; k++) {
      const a = (k / segments) * Math.PI * 2;
      const local = new THREE.Vector2(rx * q * Math.cos(a), ry * q * Math.sin(a)).rotateAround(new THREE.Vector2(), tilt);
      push(local.add(centre), base + spot.dome * Math.sqrt(1 - q * q));
    }
  }
  const at = (j: number, k: number): number => 1 + (j - 1) * segments + (k % segments);
  for (let k = 0; k < segments; k++) {
    index.push(0, at(1, k), at(1, k + 1));
    for (let j = 1; j < rings; j++) {
      index.push(at(j, k), at(j + 1, k), at(j + 1, k + 1));
      index.push(at(j, k), at(j + 1, k + 1), at(j, k + 1));
    }
  }
  const colors: number[] = [];
  for (let i = 0; i < positions.length; i += 3) colors.push(spot.color.r, spot.color.g, spot.color.b);
  return meshFrom(positions, colors, index);
}

/* ---------------------------------------------------------------------------------------------
 * Cherry blossom: five notched petals around a golden centre, cupped a little, resting on the big
 * scoop's crown and tilted toward the front. A fallen petal lies on the small scoop by the spoon.
 * Each petal is a closed lens: a top and a bottom surface sharing the outline.
 * ------------------------------------------------------------------------------------------- */

const PETAL = { length: 0.1, width: 0.082 } as const;
const PETAL_BASE = hex('#c41865');
const PETAL_MID = hex('#e8479b');
const PETAL_TIP = hex('#f46bb4');
const STAMEN_PAD = hex('#f2a21e');
const STAMEN = hex('#e2761c');

/** Petal outline pointing along +y from its base at the origin, notched at the tip. */
function petalOutline(samples: number): THREE.Vector2[] {
  const L = PETAL.length, W = PETAL.width;
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.bezierCurveTo(-0.3 * W, 0.08 * L, -0.62 * W, 0.55 * L, -0.4 * W, 0.92 * L);
  shape.quadraticCurveTo(-0.2 * W, 1.05 * L, 0, 0.86 * L);
  shape.quadraticCurveTo(0.2 * W, 1.05 * L, 0.4 * W, 0.92 * L);
  shape.bezierCurveTo(0.62 * W, 0.55 * L, 0.3 * W, 0.08 * L, 0, 0);
  const points = shape.getSpacedPoints(samples);
  points.pop();
  // Clockwise as drawn (left side first); reverse so the outline runs counter-clockwise.
  return points.reverse();
}

/** Where a lens grid point (on its mid-surface) goes, and the direction its top surface faces. */
type LensPlacer = (local: THREE.Vector2) => { readonly mid: THREE.Vector3; readonly normal: THREE.Vector3 };

/**
 * Closed lens around an outline: rings scale the outline about a centre, the top and bottom surfaces part by
 * `thickness` at the centre and meet on the outline. `place` puts each grid point in the model; `color` colours it.
 */
function lensGeometry(outline: readonly THREE.Vector2[], centre: THREE.Vector2, rings: number, thickness: number, place: LensPlacer, color: (local: THREE.Vector2) => THREE.Color): THREE.BufferGeometry {
  const n = outline.length;
  const positions: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  const vertex = (local: THREE.Vector2, q: number, side: number): void => {
    const { mid, normal } = place(local);
    const p = mid.clone().addScaledVector(normal, side * (thickness / 2) * Math.sqrt(Math.max(0, 1 - q * q)));
    positions.push(p.x, p.y, p.z);
    const c = color(local);
    colors.push(c.r, c.g, c.b);
  };
  const ringPoint = (j: number, k: number): THREE.Vector2 => {
    const o = outline[k % n] ?? centre;
    return centre.clone().lerp(o, j / rings);
  };
  // Top: centre 0, rings 1..rings (the last is the shared outline). Bottom: centre, rings 1..rings-1.
  vertex(centre, 0, 1);
  for (let j = 1; j <= rings; j++) for (let k = 0; k < n; k++) vertex(ringPoint(j, k), j / rings, 1);
  const bottomCentre = positions.length / 3;
  vertex(centre, 0, -1);
  for (let j = 1; j < rings; j++) for (let k = 0; k < n; k++) vertex(ringPoint(j, k), j / rings, -1);
  const top = (j: number, k: number): number => 1 + (j - 1) * n + (k % n);
  const bottom = (j: number, k: number): number => (j === rings ? top(rings, k) : bottomCentre + 1 + (j - 1) * n + (k % n));
  for (let k = 0; k < n; k++) {
    index.push(0, top(1, k), top(1, k + 1));
    index.push(bottomCentre, bottom(1, k + 1), bottom(1, k));
    for (let j = 1; j < rings; j++) {
      index.push(top(j, k), top(j + 1, k), top(j + 1, k + 1));
      index.push(top(j, k), top(j + 1, k + 1), top(j, k + 1));
      index.push(bottom(j, k), bottom(j + 1, k + 1), bottom(j + 1, k));
      index.push(bottom(j, k), bottom(j, k + 1), bottom(j + 1, k + 1));
    }
  }
  return meshFrom(positions, colors, index);
}

const petalColor = (local: THREE.Vector2): THREE.Color => {
  const t = local.y / PETAL.length;
  return PETAL_BASE.clone().lerp(PETAL_MID, smooth(0.02, 0.4, t)).lerp(PETAL_TIP, smooth(0.45, 1, t));
};

/** Frame on a surface: origin, and in-plane axes x and y with normal z. */
interface Frame {
  readonly origin: THREE.Vector3;
  readonly x: THREE.Vector3;
  readonly y: THREE.Vector3;
  readonly z: THREE.Vector3;
}

function frameAt(origin: THREE.Vector3, normal: THREE.Vector3, heading: THREE.Vector3): Frame {
  const z = normal.clone().normalize();
  const y = heading.clone().addScaledVector(z, -heading.dot(z)).normalize();
  return { origin, x: new THREE.Vector3().crossVectors(y, z), y, z };
}

/** Radial height of a point above a scoop's surface. */
function heightAbove(scoop: Scoop, p: THREE.Vector3): number {
  const dir = scoop.direction(p);
  return p.distanceTo(scoop.center) - scoop.point(dir, new THREE.Vector3()).distanceTo(scoop.center);
}

/**
 * The blossom on the big scoop's crown (card: centred at (287, 144), about 170 pixels across). Its petals rest on
 * the scoop where they would dip into it and lift free toward their tips elsewhere, cupped a little.
 */
const BLOSSOM = { dir: new THREE.Vector3(-0.09, 1, 0.08).normalize(), tilt: 0.2, turn: 0.35, embed: 0.002, cup: 1.4, twist: 0.11, clearance: 0.0028 } as const;

function blossom(b: Builder, scoop: Scoop, spec: DetailSpec, material: THREE.Material): void {
  const surface = scoop.point(BLOSSOM.dir, new THREE.Vector3());
  const normal = scoop.normal(BLOSSOM.dir, new THREE.Vector3()).lerp(new THREE.Vector3(0, 0, 1), BLOSSOM.tilt).normalize();
  const frame = frameAt(surface.addScaledVector(normal, -BLOSSOM.embed), normal, new THREE.Vector3(0, 0, -1));
  const outline = petalOutline(spec.petalOutline);
  const thickness = 0.005;
  for (let k = 0; k < 5; k++) {
    const angle = BLOSSOM.turn + (k / 5) * Math.PI * 2;
    const c = Math.cos(angle), s = Math.sin(angle);
    const place: LensPlacer = (local) => {
      // Petal-local (across, along) to blossom-plane coordinates, starting 0.006 out from the centre.
      const along = local.y + 0.006;
      const u = local.x * c - along * s, v = local.x * s + along * c;
      // Cupped toward the tip and across, and twisted so each petal's right edge overlaps the next petal's left edge.
      const lift = BLOSSOM.cup * along * along + 0.6 * (local.x / PETAL.width) ** 2 * along + BLOSSOM.twist * local.x;
      const mid = frame.origin.clone().addScaledVector(frame.x, u).addScaledVector(frame.y, v).addScaledVector(frame.z, lift);
      const under = heightAbove(scoop, mid.clone().addScaledVector(frame.z, -thickness / 2)) - BLOSSOM.clearance;
      if (under < 0) mid.add(scoop.direction(mid).multiplyScalar(-under));
      return { mid, normal: frame.z };
    };
    b.add(lensGeometry(outline, new THREE.Vector2(0, PETAL.length * 0.5), spec.petalRings, thickness, place, petalColor), material);
  }
  // Golden centre pad with a ring of stamen dots.
  const pad = new THREE.Vector2(0, 0);
  const padOutline = Array.from({ length: spec.petalOutline }, (_, i) => {
    const a = (i / spec.petalOutline) * Math.PI * 2;
    return new THREE.Vector2(0.017 * Math.cos(a), 0.017 * Math.sin(a));
  });
  const padPlace: LensPlacer = (local) => ({
    mid: frame.origin.clone().addScaledVector(frame.x, local.x).addScaledVector(frame.y, local.y).addScaledVector(frame.z, 0.004),
    normal: frame.z,
  });
  b.add(lensGeometry(padOutline, pad, spec.petalRings, 0.009, padPlace, () => STAMEN_PAD), material);
  if (!spec.stamens) return;
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.3;
    const at = frame.origin.clone().addScaledVector(frame.x, 0.011 * Math.cos(a)).addScaledVector(frame.y, 0.011 * Math.sin(a)).addScaledVector(frame.z, 0.0085);
    b.add(tint(new THREE.IcosahedronGeometry(0.0034, 1), STAMEN), material, [at.x, at.y, at.z]);
  }
}

/**
 * The fallen petal on the small scoop's top (card: centred at (455, 252), about 77 by 40 pixels, so it lies nearly flat),
 * with its notched tip toward the spoon behind it. It follows the scoop's surface closely.
 */
const FALLEN_PETAL = { dir: new THREE.Vector3(-0.1, 1, 0.05).normalize(), heading: new THREE.Vector3(0.55, 0, -1), scale: 1.1, gap: 0.0016 } as const;

function fallenPetal(b: Builder, scoop: Scoop, spec: DetailSpec, material: THREE.Material): void {
  const centre = scoop.point(FALLEN_PETAL.dir, new THREE.Vector3());
  const frame = frameAt(centre, scoop.normal(FALLEN_PETAL.dir, new THREE.Vector3()), FALLEN_PETAL.heading);
  const thickness = 0.0035;
  const mid = PETAL.length * 0.5;
  const place: LensPlacer = (local) => {
    const u = local.x * FALLEN_PETAL.scale, v = (local.y - mid) * FALLEN_PETAL.scale;
    const planar = frame.origin.clone().addScaledVector(frame.x, u).addScaledVector(frame.y, v);
    const dir = scoop.direction(planar);
    const normal = scoop.normal(dir, new THREE.Vector3());
    return { mid: scoop.point(dir, new THREE.Vector3()).addScaledVector(normal, thickness / 2 + FALLEN_PETAL.gap), normal };
  };
  b.add(lensGeometry(petalOutline(spec.petalOutline), new THREE.Vector2(0, mid), spec.petalRings, thickness, place, petalColor), material);
}

/* ---------------------------------------------------------------------------------------------
 * Spoon: a flat wooden ice-cream spoon with rounded ends, stuck into the small scoop's top and
 * leaning back a little, its broad face toward the front (card: from (480, 250) up to (515, 105)).
 * ------------------------------------------------------------------------------------------- */

const SPOON = { base: [0.184, 0.398, 0.03], top: [0.211, 0.59, -0.04], width: 0.056, thickness: 0.011, buried: 0.075 } as const;

function spoonGeometry(): THREE.BufferGeometry {
  const half = SPOON.width / 2 - 0.002;
  const base = new THREE.Vector3(...SPOON.base), top = new THREE.Vector3(...SPOON.top);
  const length = base.distanceTo(top);
  const y0 = -SPOON.buried + half, y1 = length - half;
  const shape = new THREE.Shape();
  shape.moveTo(-half, y0);
  shape.lineTo(-half, y1);
  shape.absarc(0, y1, half, Math.PI, 0, true);
  shape.lineTo(half, y0);
  shape.absarc(0, y0, half, 0, -Math.PI, true);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: SPOON.thickness - 0.004, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2, curveSegments: 10 });
  geometry.translate(0, 0, -(SPOON.thickness - 0.004) / 2);
  const along = top.clone().sub(base).normalize();
  const face = new THREE.Vector3(0, 0, 1).addScaledVector(along, -along.z).normalize();
  const across = new THREE.Vector3().crossVectors(along, face);
  geometry.applyMatrix4(new THREE.Matrix4().makeBasis(across, along, face).setPosition(base));
  return geometry;
}

/* ---------------------------------------------------------------------------------------------
 * Materials (cache keys carry the dish name).
 * ------------------------------------------------------------------------------------------- */

const bowlMaterial = (): THREE.MeshPhysicalMaterial =>
  cached('green-tea-ice-cream-bowl', () => new THREE.MeshPhysicalMaterial({
    color: '#ffffff', vertexColors: true, roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.14, specularIntensity: 0.55, envMapIntensity: 0.75,
    emissive: '#4a4c22', emissiveIntensity: 0.45,
  }));

const matchaMaterial = (): THREE.MeshPhysicalMaterial =>
  cached('green-tea-ice-cream-matcha', () => new THREE.MeshPhysicalMaterial({
    color: '#ffffff', vertexColors: true, roughness: 0.62, sheen: 0.12, sheenColor: new THREE.Color('#b8e000'), sheenRoughness: 0.45, specularIntensity: 0.12, envMapIntensity: 0.22,
  }));

const inkMaterial = (): THREE.MeshStandardMaterial =>
  noShadow(cached('green-tea-ice-cream-ink', () => new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.3 })));

const paintMaterial = (): THREE.MeshStandardMaterial =>
  noShadow(cached('green-tea-ice-cream-paint', () => new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.72 })));

const blossomMaterial = (): THREE.MeshStandardMaterial =>
  cached('green-tea-ice-cream-blossom', () => new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.55 }));

const spoonMaterial = (): THREE.MeshStandardMaterial =>
  cached('green-tea-ice-cream-spoon', () => new THREE.MeshStandardMaterial({ color: '#834420', roughness: 0.62 }));

function face(b: Builder, scoop: Scoop, spec: DetailSpec, design: Face): void {
  const projector = new FaceProjector(scoop);
  for (const stroke of design.strokes) b.add(strokeGeometry(projector, stroke, spec), inkMaterial());
  for (const spot of design.spots) b.add(spotGeometry(projector, spot, spec), spot.layer === 'ink' ? inkMaterial() : paintMaterial());
}

export const greenTeaIceCream: Recipe = (b: Builder) => {
  const spec = DETAIL[b.detail];
  const profile = bowlProfile(spec.bowlDivisions);
  const wall = innerWall(profile);
  b.add(bowlGeometry(profile, spec.bowlColumns), bowlMaterial());
  const big = new Scoop(BIG, wall), small = new Scoop(SMALL, wall);
  const scale = SMALL.radius / BIG.radius;
  b.add(scoopGeometry(big, small, wall, spec.scoopRings, spec.scoopColumns), matchaMaterial());
  b.add(scoopGeometry(small, big, wall, Math.round(spec.scoopRings * scale), Math.round(spec.scoopColumns * scale)), matchaMaterial());
  face(b, big, spec, BIG_FACE);
  face(b, small, spec, SMALL_FACE);
  blossom(b, big, spec, blossomMaterial());
  fallenPetal(b, small, spec, blossomMaterial());
  b.add(spoonGeometry(), spoonMaterial());
};
