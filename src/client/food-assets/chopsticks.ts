/**
 * Chopsticks, modelled on the Sushi Go Party card art: a tall terracotta-brown cylinder cup with a pale rounded
 * lip and a golden-orange glazed inside holds a pair of light wood chopsticks. Their feet stand on the cup floor
 * and they rest on the back-right rim, rising to the upper right. Each has a rounded tip and painted red,
 * cream, red, amber, yellow and mint bands below it. The cup laughs: closed arched eyes, a wide open mouth with a
 * cream band of teeth, a red inner mouth and an orange tongue, and red cheeks with three hatch marks and a pink
 * shine dot. The three chopsticks cards differ only in their bonus-action order number, not in their art, and the
 * catalog lists no chopsticks variants, so every variant value builds this one model.
 */
import * as THREE from 'three';
import { cached, canvasTexture, glaze, noShadow } from '../food-core';
import type { Builder, Recipe } from '../food-core';

type Point2 = readonly [number, number];

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Cup: outer radius, wall thickness, height to the top of the lip, inner floor height and base corner radius. */
const CUP = { radius: 0.225, wall: 0.025, height: 0.585, floor: 0.05, foot: 0.04, fillet: 0.02 } as const;

const INNER = CUP.radius - CUP.wall;

/** The lip is a half-round over the wall, so its radius is half the wall thickness. */
const LIP = CUP.wall / 2;

/* ---------------------------------------------------------------------------------------------
 * Surfaces of revolution with analytic normals and per-ring colours. A ring may repeat the
 * previous ring's position with a new colour, which gives a crisp colour edge.
 * ------------------------------------------------------------------------------------------- */

interface Ring {
  /** Radius and height of the ring, and its outward normal in the (radial, up) plane. */
  readonly r: number;
  readonly y: number;
  readonly nr: number;
  readonly ny: number;
  readonly color: THREE.Color;
}

const ring = (r: number, y: number, nr: number, ny: number, color: THREE.ColorRepresentation): Ring => {
  const length = Math.hypot(nr, ny);
  return { r, y, nr: nr / length, ny: ny / length, color: new THREE.Color(color) };
};

/** Revolve rings around the y axis. Rings must run so that the surface's outside lies to the right of travel. */
function revolve(rings: readonly Ring[], segments: number): THREE.BufferGeometry {
  const positions = new Float32Array(rings.length * segments * 3);
  const normals = new Float32Array(rings.length * segments * 3);
  const colors = new Float32Array(rings.length * segments * 3);
  rings.forEach((row, i) => {
    for (let j = 0; j < segments; j++) {
      const a = (j / segments) * Math.PI * 2;
      const s = Math.sin(a), c = Math.cos(a), k = (i * segments + j) * 3;
      positions.set([row.r * s, row.y, row.r * c], k);
      normals.set([row.nr * s, row.ny, row.nr * c], k);
      colors.set([row.color.r, row.color.g, row.color.b], k);
    }
  });
  const index: number[] = [];
  for (let i = 0; i + 1 < rings.length; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * segments + j, b = i * segments + ((j + 1) % segments);
      index.push(a, b, a + segments, b, b + segments, a + segments);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(index);
  return geometry;
}

/** Piecewise-linear colour ramp over stops sorted by position. */
function ramp(stops: readonly (readonly [number, string])[]): (t: number) => THREE.Color {
  const points = stops.map(([at, hex]) => ({ at, color: new THREE.Color(hex) }));
  return (t) => {
    const out = new THREE.Color();
    let previous: (typeof points)[number] | undefined;
    for (const point of points) {
      if (t <= point.at) return previous ? out.lerpColors(previous.color, point.color, (t - previous.at) / (point.at - previous.at)) : out.copy(point.color);
      previous = point;
    }
    return previous ? out.copy(previous.color) : out;
  };
}

/* ---------------------------------------------------------------------------------------------
 * Cup: one revolved profile from the base, up the outer wall, over the pale lip, down the golden
 * inner wall and across the floor. The colours follow the card, darkening toward the base.
 * ------------------------------------------------------------------------------------------- */

const bodyShade = ramp([[0, '#661c00'], [0.08, '#762200'], [0.3, '#822c00'], [0.55, '#883e0c'], [0.8, '#904a1e'], [0.93, '#985229'], [1, '#a05c34']]);

const innerShade = ramp([[0, '#903c00'], [0.12, '#a84a00'], [0.3, '#c45a00'], [0.6, '#d86a00'], [0.88, '#e87800'], [1, '#f08000']]);

const RIM = '#e7c5ad';

/** The dark underside, which the rounded base corner blends into the wall colour. */
const BASE = '#4a1400';

function cupGeometry(high: boolean): THREE.BufferGeometry {
  const { radius: R, height: H, floor, foot, fillet } = CUP;
  const rows: Ring[] = [ring(0, 0, 0, -1, BASE)];
  const arc = (steps: number, at: (t: number) => Ring): void => {
    for (let k = 0; k <= steps; k++) rows.push(at(k / steps));
  };
  const wallTop = H - LIP;
  // Rounded base corner.
  arc(high ? 6 : 3, (t) => {
    const a = -Math.PI / 2 + t * (Math.PI / 2);
    return ring(R - foot + foot * Math.cos(a), foot + foot * Math.sin(a), Math.cos(a), Math.sin(a), new THREE.Color(BASE).lerp(bodyShade(foot / wallTop), t));
  });
  // Straight outer wall, shaded from the dark base to the light band under the lip.
  arc(high ? 14 : 6, (t) => {
    const y = lerp(foot, wallTop, t);
    return ring(R, y, 1, 0, bodyShade(y / wallTop));
  });
  // Rounded pale lip. A repeated ring at its inner edge starts the golden inside with a crisp line.
  const rimColor = new THREE.Color(RIM);
  arc(high ? 12 : 6, (t) => {
    const a = t * Math.PI;
    const color = t < 0.22 ? bodyShade(1).lerp(rimColor, t / 0.22) : rimColor.clone();
    return ring(R - LIP + LIP * Math.cos(a), wallTop + LIP * Math.sin(a), Math.cos(a), Math.sin(a), color);
  });
  const innerTop = wallTop;
  const innerBottom = floor + fillet;
  arc(high ? 8 : 4, (t) => {
    const y = lerp(innerTop, innerBottom, t);
    return ring(INNER, y, -1, 0, innerShade((y - floor) / (innerTop - floor)));
  });
  // Concave fillet into the floor, then the floor itself.
  arc(high ? 4 : 2, (t) => {
    const a = t * (-Math.PI / 2);
    return ring(INNER - fillet + fillet * Math.cos(a), floor + fillet + fillet * Math.sin(a), -Math.cos(a), -Math.sin(a), innerShade(0));
  });
  rows.push(ring(0, floor, 0, 1, innerShade(0)));
  return revolve(rows, high ? 72 : 32);
}

/* ---------------------------------------------------------------------------------------------
 * Chopsticks: light wood, tapering toward the feet, with a rounded tip and the card's painted
 * bands near the top. Each stick's foot stands on the cup floor and its shaft rests on the rounded
 * lip; the pose is derived from those two contacts.
 * ------------------------------------------------------------------------------------------- */

const STICK = { length: 1.04, top: 0.0235, foot: 0.013, handle: 0.2 } as const;

interface Band {
  /** Distances from the tip where the band starts and ends, measured on the card. */
  readonly from: number;
  readonly to: number;
  readonly color: string;
}

/** Painted bands from the tip down. */
const BANDS: readonly Band[] = [
  { from: 0.0256, to: 0.0413, color: '#e2000f' },
  { from: 0.0532, to: 0.0689, color: '#fbf7d6' },
  { from: 0.0728, to: 0.0847, color: '#e2000f' },
  { from: 0.0925, to: 0.1043, color: '#f59a00' },
  { from: 0.1083, to: 0.128, color: '#ffb800' },
  { from: 0.1319, to: 0.1516, color: '#1fd070' },
];

/** The card shows the sticks leaning away from the viewer, so their bands are foreshortened; this undoes that. */
const BAND_SCALE = 1.12;

const WOOD = '#c4844f';

/** Where the taper ends and the straight handle begins, as a distance from the foot. */
const TAPER_END = STICK.length - STICK.handle;

/** Radius gained per unit of length along the taper. */
const TAPER_SLOPE = (STICK.top - STICK.foot) / (TAPER_END - STICK.foot);

/** Shaft radius at distance `s` from the foot, from the end of the foot cap up to the start of the tip cap. */
const stickRadius = (s: number): number => (s >= TAPER_END ? STICK.top : STICK.foot + (s - STICK.foot) * TAPER_SLOPE);

function stickGeometry(high: boolean): THREE.BufferGeometry {
  const { length: L, top, foot } = STICK;
  const woodTop = new THREE.Color(WOOD);
  const woodFoot = new THREE.Color('#a8683a');
  const wood = (s: number): THREE.Color => woodFoot.clone().lerp(woodTop, Math.min(1, s / TAPER_END));
  const rows: Ring[] = [ring(0, 0, 0, -1, woodFoot)];
  const capSteps = high ? 4 : 2;
  for (let k = 1; k <= capSteps; k++) {
    const b = -Math.PI / 2 + (k / capSteps) * (Math.PI / 2);
    rows.push(ring(foot * Math.cos(b), foot + foot * Math.sin(b), Math.cos(b), Math.sin(b), woodFoot));
  }
  const shaft = (s: number, color: THREE.Color): void => {
    rows.push(ring(stickRadius(s), s, 1, s >= TAPER_END ? 0 : -TAPER_SLOPE, color));
  };
  const taperSteps = high ? 6 : 3;
  for (let k = 1; k <= taperSteps; k++) {
    const s = lerp(foot, TAPER_END, k / taperSteps);
    shaft(s, wood(s));
  }
  // Bands from the lowest (mint) up to the tip; each edge is a repeated ring with the new colour.
  for (const band of [...BANDS].reverse()) {
    const paint = new THREE.Color(band.color);
    const lower = L - band.to * BAND_SCALE, upper = L - band.from * BAND_SCALE;
    shaft(lower, woodTop);
    shaft(lower, paint);
    shaft(upper, paint);
    shaft(upper, woodTop);
  }
  for (let k = 0; k <= capSteps; k++) {
    const b = (k / capSteps) * (Math.PI / 2);
    rows.push(ring(top * Math.cos(b), L - top + top * Math.sin(b), Math.cos(b), Math.sin(b), woodTop));
  }
  return revolve(rows, high ? 16 : 8);
}

interface StickRest {
  /** Rim azimuth of the resting point, in degrees from +z toward +x. */
  readonly contact: number;
  /** Floor position of the foot, as [x, z]. */
  readonly foot: Point2;
}

/** The left stick rests further back, the right one further toward the viewer, so the pair never touches. */
const STICK_RESTS: readonly StickRest[] = [
  { contact: 145, foot: [-0.14, -0.04] },
  { contact: 110, foot: [-0.08, 0.06] },
];

const UP = new THREE.Vector3(0, 1, 0);

/** The lip is a tube of radius LIP around this circle. */
const LIP_CORE = { radius: CUP.radius - LIP, y: CUP.height - LIP } as const;

/**
 * Foot position and axis direction of a stick standing on the floor and resting on the lip. The axis tilts from
 * upright toward the resting point, in the vertical plane through the foot, until the shaft (at its local, tapered
 * radius) touches the lip's tube anywhere near that point.
 */
function stickPose(rest: StickRest): { foot: THREE.Vector3; axis: THREE.Vector3 } {
  const a = THREE.MathUtils.degToRad(rest.contact);
  const capCentre = new THREE.Vector3(rest.foot[0], CUP.floor + STICK.foot - 0.001, rest.foot[1]);
  const toward = new THREE.Vector3(Math.sin(a) * LIP_CORE.radius - capCentre.x, 0, Math.cos(a) * LIP_CORE.radius - capCentre.z).normalize();
  const axis = new THREE.Vector3(), offset = new THREE.Vector3(), core = new THREE.Vector3();
  const axisAt = (tilt: number): THREE.Vector3 => axis.copy(toward).multiplyScalar(Math.sin(tilt)).setY(Math.cos(tilt));
  // Smallest gap between the shaft and the lip, over lip points within about 23 degrees of the resting azimuth.
  const gap = (direction: THREE.Vector3): number => {
    let smallest = Infinity;
    for (let k = -40; k <= 40; k++) {
      const b = a + k * 0.01;
      core.set(Math.sin(b) * LIP_CORE.radius, LIP_CORE.y, Math.cos(b) * LIP_CORE.radius);
      offset.subVectors(core, capCentre);
      const along = offset.dot(direction) + STICK.foot;
      smallest = Math.min(smallest, offset.cross(direction).length() - LIP - stickRadius(along));
    }
    return smallest;
  };
  // Upright the shaft clears the lip and at 60 degrees it cuts through it, so bisect the tilt between them.
  let clear = 0, blocked = Math.PI / 3;
  for (let i = 0; i < 40; i++) {
    const tilt = (clear + blocked) / 2;
    if (gap(axisAt(tilt)) > 0) clear = tilt;
    else blocked = tilt;
  }
  axisAt(clear);
  return { foot: capCentre.addScaledVector(axis, -STICK.foot), axis };
}

function chopsticks(b: Builder, high: boolean): void {
  const geometry = stickGeometry(high);
  const material = stickMaterial();
  const turn = new THREE.Quaternion(), euler = new THREE.Euler();
  for (const rest of STICK_RESTS) {
    const { foot, axis } = stickPose(rest);
    euler.setFromQuaternion(turn.setFromUnitVectors(UP, axis));
    b.add(geometry, material, foot.toArray(), [euler.x, euler.y, euler.z]);
  }
}

/* ---------------------------------------------------------------------------------------------
 * Face: decals on the front of the cup. Features are placed in card pixels of the official art
 * (cup centre 95.75, base 240, 177.8 pixels per unit, viewed 19.7 degrees from above) and
 * projected straight back onto the cylinder, so the front view reproduces the card's layout.
 * ------------------------------------------------------------------------------------------- */

const CARD = { cx: 95.75, base: 240, scale: 177.8, elevation: THREE.MathUtils.degToRad(19.7) } as const;

/** A card pixel lifted `lift` off the cup wall, with the wall's outward normal. */
function onCup(px: number, py: number, lift: number): { at: THREE.Vector3; normal: THREE.Vector3 } {
  const x = THREE.MathUtils.clamp((px - CARD.cx) / CARD.scale, -CUP.radius * 0.985, CUP.radius * 0.985);
  const phi = Math.asin(x / CUP.radius);
  const depth = CUP.radius * (1 - Math.cos(phi)) * Math.sin(CARD.elevation);
  const y = ((CARD.base - py) / CARD.scale - depth) / Math.cos(CARD.elevation);
  const normal = new THREE.Vector3(Math.sin(phi), 0, Math.cos(phi));
  return { at: normal.clone().multiplyScalar(CUP.radius + lift).setY(y), normal };
}

interface LatticePoint {
  readonly px: number;
  readonly py: number;
  readonly lift: number;
  readonly color?: THREE.Color;
  readonly uv?: Point2;
}

/** `count` evenly spaced values from 0 to 1. */
const steps = (count: number): number[] => Array.from({ length: count }, (_, i) => i / (count - 1));

const WHITE = new THREE.Color(1, 1, 1);

/**
 * A grid of card points wrapped onto the cup, with the wall's normal. Columns must run left to right and rows
 * top to bottom on the card, so the triangles face out of the wall.
 */
function lattice<Row>(columns: readonly number[], rows: readonly Row[], point: (column: number, row: Row) => LatticePoint): THREE.BufferGeometry {
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], uvs: number[] = [], index: number[] = [];
  for (const row of rows) {
    for (const column of columns) {
      const p = point(column, row);
      const { at, normal } = onCup(p.px, p.py, p.lift);
      const c = p.color ?? WHITE;
      positions.push(at.x, at.y, at.z);
      normals.push(normal.x, normal.y, normal.z);
      colors.push(c.r, c.g, c.b);
      uvs.push(...(p.uv ?? [0, 0]));
    }
  }
  const n = columns.length;
  for (let j = 0; j + 1 < rows.length; j++) {
    for (let i = 0; i + 1 < n; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      index.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  return geometry;
}

/** Smooth normals for a raised decal. Vertices whose faces are all degenerate keep the wall normal. */
function shade(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const wall = geometry.getAttribute('normal').clone();
  geometry.computeVertexNormals();
  const normal = geometry.getAttribute('normal');
  for (let i = 0; i < normal.count; i++) {
    if (Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) < 0.5) normal.setXYZ(i, wall.getX(i), wall.getY(i), wall.getZ(i));
  }
  return geometry;
}

/** Decals sit just off the wall; raised parts dome up to a few millimetres. */
const DECAL_LIFT = 0.0012;

/** One card pixel in model units. */
const PX = 1 / CARD.scale;

/** The left eye in card pixels: its outer end, its peak and its inner end. */
const LEFT_EYE: readonly [Point2, Point2, Point2] = [[63.75, 170.25], [72.5, 164.6], [81.25, 168.1]];

/** One closed, happy eye: a domed stroke that thickens in the middle and rounds off at both ends. */
function eye(mirror: boolean, high: boolean): THREE.BufferGeometry {
  const flip = ([x, y]: Point2): Point2 => [2 * CARD.cx - x, y];
  const [outer, apex, inner] = LEFT_EYE;
  // The stroke runs left to right on the card for both eyes.
  const p0 = mirror ? flip(inner) : outer, peak = mirror ? flip(apex) : apex, p2 = mirror ? flip(outer) : inner;
  const control: Point2 = [2 * peak[0] - (p0[0] + p2[0]) / 2, 2 * peak[1] - (p0[1] + p2[1]) / 2];
  const halfWidth = 1.55;
  const dark = new THREE.Color('#330800');
  const along = steps(high ? 28 : 12).map((k) => (1 - Math.cos(k * Math.PI)) / 2);
  return shade(lattice(along, steps(high ? 7 : 4), (t, k) => {
    const u = 1 - t;
    const x = u * u * p0[0] + 2 * u * t * control[0] + t * t * p2[0];
    const y = u * u * p0[1] + 2 * u * t * control[1] + t * t * p2[1];
    const tx = 2 * u * (control[0] - p0[0]) + 2 * t * (p2[0] - control[0]);
    const ty = 2 * u * (control[1] - p0[1]) + 2 * t * (p2[1] - control[1]);
    const length = Math.hypot(tx, ty);
    // Unit normal pointing down the card; the stroke always runs rightward, so tx > 0.
    const nx = -ty / length, ny = tx / length;
    const w = halfWidth * (0.55 + 0.45 * Math.sin(Math.PI * t)) * Math.sqrt(Math.max(0, 1 - Math.pow(2 * t - 1, 10)));
    const beta = k * Math.PI;
    const offset = -w * Math.cos(beta);
    return { px: x + nx * offset, py: y + ny * offset, lift: DECAL_LIFT + w * PX * 0.6 * Math.sin(beta), color: dark };
  }));
}

type MouthBand = 'teeth' | 'red' | 'tongue';

/** Mouth rows: the band each belongs to and its fraction across that band. Rows repeat at band edges. */
const MOUTH_ROWS: readonly (readonly [MouthBand, number])[] = [
  ['teeth', 0], ['teeth', 0.5], ['teeth', 1], ['red', 0], ['red', 0.5], ['red', 1],
  ['tongue', 0], ['tongue', 0.25], ['tongue', 0.5], ['tongue', 0.75], ['tongue', 1],
];

/**
 * The laughing mouth: a wide bowl with a slightly arched top edge. From the top: a cream band of teeth, the
 * red inner mouth, and an orange tongue filling the bottom.
 */
function mouth(high: boolean): THREE.BufferGeometry {
  const half = 14.25, corner = 174;
  const top = (s: number): number => corner - 2.7 * (1 - s * s);
  const bottom = (s: number): number => corner + 17 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(s), 2.5)), 0.4);
  const teethEnd = (s: number): number => top(s) + 4.2 * (1 - 0.25 * s * s);
  const tongueTop = (s: number): number => 179 + 3.3 * s * s;
  const teeth = new THREE.Color('#f8f3df'), red = new THREE.Color('#b00404');
  const tongueLight = new THREE.Color('#ff6a06'), tongueDeep = new THREE.Color('#f84c00');
  // Columns bunch toward the corners, where the bowl's sides are steep.
  const across = steps(high ? 33 : 15).map((k) => Math.sin((k * 2 - 1) * (Math.PI / 2)));
  return shade(lattice(across, MOUTH_ROWS, (s, [band, f]) => {
    const y0 = top(s), y3 = bottom(s);
    const clampY = (y: number): number => Math.min(y3, Math.max(y0, y));
    const y1 = clampY(teethEnd(s));
    const y2 = Math.max(y1, clampY(tongueTop(s)));
    const px = CARD.cx + s * half;
    // The teeth and tongue dome in proportion to their height, so they flatten where the bowl narrows to a corner.
    const dome = (from: number, to: number, rise: number): number => DECAL_LIFT + rise * (to - from) * PX * Math.sin(Math.PI * f);
    switch (band) {
      case 'teeth':
        return { px, py: lerp(y0, y1, f), lift: dome(y0, y1, 0.08), color: teeth };
      case 'red':
        return { px, py: lerp(y1, y2, f), lift: DECAL_LIFT, color: red };
      case 'tongue':
        return { px, py: lerp(y2, y3, f), lift: dome(y2, y3, 0.045), color: tongueLight.clone().lerp(tongueDeep, f) };
      default: {
        const _exhaustive: never = band;
        return _exhaustive;
      }
    }
  }));
}

/** Half size of a cheek decal in card pixels; the blush, hatch marks and shine dot are painted into its texture. */
const CHEEK_HALF = 12.5;

/** Centre of the left cheek in card pixels. */
const LEFT_CHEEK: Point2 = [67.25, 180];

/** Card x of a wall azimuth, and the wall azimuth of a card x, clamped like `onCup`. */
const cardX = (phi: number): number => CARD.cx + CUP.radius * Math.sin(phi) * CARD.scale;

const wallAzimuth = (px: number): number => Math.asin(THREE.MathUtils.clamp((px - CARD.cx) / CARD.scale / CUP.radius, -0.985, 0.985));

function cheek(mirror: boolean, high: boolean): THREE.BufferGeometry {
  const cx = mirror ? 2 * CARD.cx - LEFT_CHEEK[0] : LEFT_CHEEK[0];
  const left = cx - CHEEK_HALF;
  // Columns are spaced evenly around the wall, so the decal's chords stay above the curved wall near the sides.
  const from = wallAzimuth(left), to = wallAzimuth(cx + CHEEK_HALF);
  const columns = steps(high ? 16 : 10).map((k) => cardX(lerp(from, to, k)));
  return lattice(columns, steps(high ? 12 : 6), (px, v) => {
    const u = (px - left) / (CHEEK_HALF * 2);
    return { px, py: LEFT_CHEEK[1] + (v * 2 - 1) * CHEEK_HALF, lift: 0.0005, uv: [mirror ? 1 - u : u, 1 - v] };
  });
}

function face(b: Builder, high: boolean): void {
  const features = faceMaterial(), cheeks = cheekMaterial();
  b.add(eye(false, high), features);
  b.add(eye(true, high), features);
  b.add(mouth(high), features);
  b.add(cheek(false, high), cheeks);
  b.add(cheek(true, high), cheeks);
}

/* ---------------------------------------------------------------------------------------------
 * Materials and the cheek texture. Every key carries the dish name.
 * ------------------------------------------------------------------------------------------- */

const cupMaterial = (): THREE.MeshPhysicalMaterial =>
  glaze('chopsticks-cup', '#ffffff', { vertexColors: true, roughness: 0.5, specularIntensity: 0.55, clearcoat: 0.2, clearcoatRoughness: 0.35 });

const stickMaterial = (): THREE.MeshPhysicalMaterial =>
  glaze('chopsticks-stick', '#ffffff', { vertexColors: true, roughness: 0.5, specularIntensity: 0.6, clearcoat: 0.25, clearcoatRoughness: 0.35 });

const faceMaterial = (): THREE.MeshPhysicalMaterial =>
  noShadow(glaze('chopsticks-face', '#ffffff', {
    vertexColors: true, roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.15, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  }));

/** The left cheek in card pixels around its centre: soft red blush, three hatch marks and a pink shine dot. */
const cheekTexture = (): THREE.Texture =>
  canvasTexture('tex:chopsticks-cheek', 128, 128, (ctx, w) => {
    const k = w / (CHEEK_HALF * 2), c = w / 2;
    const blush = ctx.createRadialGradient(c, c, 0, c, c, 11 * k);
    blush.addColorStop(0, 'rgba(150, 14, 2, 0.95)');
    blush.addColorStop(0.4, 'rgba(152, 18, 4, 0.78)');
    blush.addColorStop(1, 'rgba(156, 28, 8, 0)');
    ctx.fillStyle = blush;
    ctx.fillRect(0, 0, w, w);
    ctx.strokeStyle = '#580000';
    ctx.lineWidth = 1.05 * k;
    ctx.lineCap = 'round';
    for (const dx of [-3.3, 0, 3.3]) {
      ctx.beginPath();
      ctx.moveTo(c + dx * k, c - 1.9 * k);
      ctx.lineTo(c + dx * k, c + 1.5 * k);
      ctx.stroke();
    }
    ctx.fillStyle = '#ffb6dc';
    ctx.beginPath();
    ctx.ellipse(c - 6.4 * k, c - 5.9 * k, 2.6 * k, 1.8 * k, 0, 0, Math.PI * 2);
    ctx.fill();
  });

const cheekMaterial = (): THREE.MeshStandardMaterial =>
  noShadow(cached('chopsticks-cheek', () => new THREE.MeshStandardMaterial({
    map: cheekTexture(), transparent: true, depthWrite: false, roughness: 0.46, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  })));

export const chopsticksProp: Recipe = (b) => {
  const high = b.detail === 'high';
  b.add(cupGeometry(high), cupMaterial());
  chopsticks(b, high);
  face(b, high);
};

