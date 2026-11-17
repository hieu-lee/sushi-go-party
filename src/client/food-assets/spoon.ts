/**
 * Spoon, modelled on the Sushi Go Party card art: a glossy, saturated red porcelain soup spoon (a renge) rests on
 * a round black plate. Its deep bowl has a round front and narrows at the back into a long, slightly widening
 * handle with a shallow channel, which rises steeply to the back right past the plate's rim and ends in a rounded
 * paddle. A thick rounded rim runs all the way round. A small content face is painted on the pinker bowl floor:
 * two dark maroon eyes with a white shine at their outer lower edge, dark red cheeks with three dots, and a tiny
 * mouth. The three spoon cards differ only in their bonus-action order number (4, 5, 6), not in their art, and
 * the catalog lists no spoon variants, so every variant value builds this one model.
 */
import * as THREE from 'three';
import { cached, canvasTexture, glaze, lathe, noShadow } from '../food-core';
import type { Builder, FoodDetail, Recipe } from '../food-core';

type Point2 = readonly [number, number];

interface DetailSpec {
  /** Sections across the axis between the caps, and half sections in the bowl-front and handle-end fans. */
  readonly stations: number;
  readonly frontRays: number;
  readonly endRays: number;
  /** Points on the rim's outer quarter round, on the inner fillet, across half the cavity and under half the spoon. */
  readonly round: number;
  readonly fillet: number;
  readonly cavity: number;
  readonly underHalf: number;
  /** Segments around the plate. */
  readonly plate: number;
}

const DETAIL: Readonly<Record<FoodDetail, DetailSpec>> = {
  high: { stations: 84, frontRays: 48, endRays: 24, round: 5, fillet: 4, cavity: 14, underHalf: 14, plate: 72 },
  low: { stations: 30, frontRays: 18, endRays: 10, round: 2, fillet: 2, cavity: 6, underHalf: 6, plate: 36 },
};

const clamp01 = (t: number): number => Math.min(1, Math.max(0, t));
const smooth = (t: number): number => {
  const u = clamp01(t);
  return u * u * (3 - 2 * u);
};
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Spoon dimensions in its own frame: `a` runs along the axis from the bowl tip (0) to the handle end (`length`),
 * `b` runs across it, and heights are measured from the bowl's flat outer bottom. The bowl front is round, an
 * ellipse around the bowl's widest point; the handle end is round, an ellipse around `length - endRound`.
 */
const SPOON = {
  length: 0.72,
  /** Along the axis: the widest point of the bowl and the neck where the handle starts. */
  widest: 0.22,
  neckAt: 0.43,
  /** Outer half-widths: widest bowl, neck, handle before its rounded end, and the end's length. */
  width: 0.198,
  neck: 0.064,
  paddle: 0.08,
  endRound: 0.066,
  /** Rim top over the bowl's outer bottom, and the cavity depth below the rim top. */
  rimHeight: 0.08,
  depth: 0.066,
  /** The handle: channel depth below its edges and its thickness from edge top to underside. */
  channel: 0.011,
  thickness: 0.034,
  /** Rim widths (inner fillet, flat top and outer round together) in the bowl and on the handle. */
  rimBowl: 0.017,
  rimHandle: 0.015,
  /** The back of the cavity rises into the channel between these stations. */
  backWall: [0.3, 0.48],
  /** The underside rises from the bowl's bottom to the handle's between these stations. */
  backUnder: [0.3, 0.5],
  /** The handle rises from `rise[0]`, reaching its full slope at `rise[1]`. */
  rise: [0.33, 0.48],
  slope: 1.0,
} as const;

/** Cross-section shapes: (1 - |u|^p)^(1/q) is 1 in the middle, 0 at the edge and meets the edge vertically. */
const CAVITY_SHAPE = { p: 2.3, q: 1.8 } as const;
const UNDER_SHAPE = { p: 2.8, q: 2.1 } as const;

const shape = (u: number, s: { readonly p: number; readonly q: number }): number =>
  Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, Math.abs(u)), s.p)), 1 / s.q);

const END_START = SPOON.length - SPOON.endRound;

/**
 * Outer half-width between the bowl's widest point and the start of the handle's round end. The round front of
 * the bowl and the round handle end are caps (see `capSection`).
 */
const outerHalfWidth = (a: number): number => {
  const { widest, neckAt, width, neck, paddle } = SPOON;
  if (a < neckAt) return neck + (width - neck) * (0.5 + 0.5 * Math.cos((Math.PI * (a - widest)) / (neckAt - widest)));
  return lerp(neck, paddle, smooth((a - neckAt) / (END_START - neckAt)));
};

const rimWidth = (a: number): number => lerp(SPOON.rimBowl, SPOON.rimHandle, smooth((a - SPOON.backWall[0]) / (SPOON.neckAt - SPOON.backWall[0])));

/** Height of the rim top: flat over the bowl, then rising along an eased slope (closed-form integral of smoothstep). */
const rimTop = (a: number): number => {
  const [r0, r1] = SPOON.rise;
  const span = r1 - r0;
  if (a <= r0) return SPOON.rimHeight;
  const t = Math.min(1, (a - r0) / span);
  const eased = span * (t ** 3 - t ** 4 / 2);
  return SPOON.rimHeight + SPOON.slope * (eased + Math.max(0, a - r1));
};

/** A line across the spoon: its outer and cavity half-extents, rim rounds and middle depths. */
interface Section {
  readonly wo: number;
  readonly wi: number;
  /** Outer edge round radius and inner fillet radius. */
  readonly round: number;
  readonly fillet: number;
  /** Cavity depth below the rim top in the middle, and underside depth below the outer edge in the middle. */
  readonly depth: number;
  readonly under: number;
  /** 1 in the bowl, 0 on the handle; used for colour. */
  readonly bowl: number;
}

/** The section across the axis at station a (between the bowl's widest point and the start of the handle end). */
const sectionAt = (a: number): Section => {
  const { depth, channel, thickness, rimHeight, backWall, backUnder } = SPOON;
  const wo = outerHalfWidth(a);
  const rim = rimWidth(a);
  const round = rim * 0.5;
  const bowl = 1 - smooth((a - backWall[0]) / (backWall[1] - backWall[0]));
  const underBowl = 1 - smooth((a - backUnder[0]) / (backUnder[1] - backUnder[0]));
  return {
    wo, wi: wo - rim, round, fillet: rim * 0.42, depth: lerp(channel, depth, bowl),
    under: lerp(thickness - round, rimHeight - round, underBowl), bowl,
  };
};

const FRONT = sectionAt(SPOON.widest);
const END = sectionAt(END_START);

/**
 * The half section along unit direction (da, db) from the centre of the round bowl front or the round handle end:
 * its extent is the elliptical outline's radius in that direction (semi-axes: the cap's length along the axis and
 * its base section's half-width across it), with the rim and depths of that base section.
 */
const capSection = (front: boolean, da: number, db: number): Section => {
  const base = front ? FRONT : END;
  const wo = 1 / Math.hypot(da / (front ? SPOON.widest : SPOON.endRound), db / base.wo);
  return { ...base, wo, wi: wo - (base.wo - base.wi) };
};

/** How far the top surface lies below the rim top at offset r along a section. */
const topDrop = (s: Section, r: number): number => {
  const edge = s.wo - s.round;
  const outer = r > edge ? s.round - Math.sqrt(Math.max(0, s.round ** 2 - (r - edge) ** 2)) : 0;
  let inner = 0;
  if (r < s.wi) inner = s.fillet + (s.depth - s.fillet) * shape(r / s.wi, CAVITY_SHAPE);
  else if (r < s.wi + s.fillet) inner = s.fillet - Math.sqrt(Math.max(0, s.fillet ** 2 - (s.wi + s.fillet - r) ** 2));
  return Math.max(outer, inner);
};

/** Offsets along a section's top from the middle to the outer edge: half the cavity, the inner fillet, the outer round. */
function topOffsets(s: Section, spec: DetailSpec): number[] {
  const out: number[] = [];
  for (let k = 0; k <= spec.cavity; k++) out.push(s.wi * Math.sin((k / spec.cavity) * (Math.PI / 2)));
  for (let k = 1; k <= spec.fillet; k++) out.push(s.wi + s.fillet * (1 - Math.cos((k / spec.fillet) * (Math.PI / 2))));
  const edge = s.wo - s.round;
  for (let k = 1; k <= spec.round; k++) out.push(edge + s.round * Math.sin((k / spec.round) * (Math.PI / 2)));
  return out;
}

/** Offsets along the underside of half a section from the outer edge to the middle (excluding the edge). */
const underOffsets = (s: Section, spec: DetailSpec): number[] =>
  Array.from({ length: spec.underHalf }, (_, i) => s.wo * Math.cos(((i + 1) / spec.underHalf) * (Math.PI / 2)));

/** Stations between the caps, denser over the bowl's back wall where the cavity rises into the channel. */
function stationPositions(count: number): number[] {
  const { widest, backWall } = SPOON;
  const middle = (backWall[0] + backWall[1]) / 2;
  const density = (a: number): number => 1 + 1.6 * Math.exp(-(((a - middle) / 0.1) ** 2));
  const steps = 2000;
  const cumulative = [0];
  for (let i = 1; i <= steps; i++) cumulative.push((cumulative[i - 1] ?? 0) + density(lerp(widest, END_START, (i - 0.5) / steps)));
  const total = cumulative[steps] ?? 1;
  const out: number[] = [];
  let k = 0;
  for (let i = 0; i < count; i++) {
    const target = (i / (count - 1)) * total;
    while (k < steps - 1 && (cumulative[k + 1] ?? total) < target) k++;
    const lo = cumulative[k] ?? 0, hi = cumulative[k + 1] ?? total;
    out.push(lerp(widest, END_START, (k + clamp01((target - lo) / (hi - lo))) / steps));
  }
  return out;
}

const SPOON_COLORS = {
  rim: new THREE.Color('#e00a2c'),
  wall: new THREE.Color('#b8001a'),
  floor: new THREE.Color('#c80f38'),
  channel: new THREE.Color('#c00016'),
  outer: new THREE.Color('#a80016'),
  bottom: new THREE.Color('#800012'),
} as const;

/** Builds the shell's vertex list; each vertex lies on the top or the underside of a section at offset r. */
class ShellBuilder {
  readonly positions: number[] = [];
  readonly colors: number[] = [];
  /** Whether each vertex lies in the cavity (the bowl's inside or the handle's channel). */
  readonly cavity: boolean[] = [];
  private readonly color = new THREE.Color();

  get count(): number {
    return this.positions.length / 3;
  }

  top(a: number, b: number, s: Section, r: number): void {
    this.positions.push(a, rimTop(a) - topDrop(s, r), b);
    // The vertex on the cavity's edge belongs to both: rim colour, but the face decal may use it.
    this.cavity.push(r <= s.wi);
    if (r < s.wi) {
      const floor = shape(r / s.wi, CAVITY_SHAPE);
      this.color.copy(SPOON_COLORS.wall).lerp(SPOON_COLORS.floor, smooth((floor - 0.55) / 0.4) * s.bowl).lerp(SPOON_COLORS.channel, 1 - s.bowl);
    } else this.color.copy(SPOON_COLORS.rim);
    this.colors.push(this.color.r, this.color.g, this.color.b);
  }

  under(a: number, b: number, s: Section, r: number): void {
    const middle = shape(r / s.wo, UNDER_SHAPE);
    this.positions.push(a, rimTop(a) - s.round - s.under * middle, b);
    this.cavity.push(false);
    this.color.copy(SPOON_COLORS.outer).lerp(SPOON_COLORS.bottom, middle * (1 - s.bowl * 0.2));
    this.colors.push(this.color.r, this.color.g, this.color.b);
  }
}

/** Add the two triangles of each quad between neighbouring rows of vertex indices, skipping collapsed ones. */
function stitch(out: number[], rows: readonly (readonly number[])[], flip: boolean): void {
  const tri = (a: number, b: number, c: number): void => {
    if (a !== b && b !== c && a !== c) out.push(a, b, c);
  };
  for (let i = 0; i + 1 < rows.length; i++) {
    const row = rows[i] ?? [], next = rows[i + 1] ?? [];
    for (let j = 0; j + 1 < row.length; j++) {
      const p = row[j] ?? 0, q = row[j + 1] ?? 0, p2 = next[j] ?? 0, q2 = next[j + 1] ?? 0;
      if (flip) {
        tri(p, p2, q);
        tri(q, p2, q2);
      } else {
        tri(p, q, p2);
        tri(q, q2, p2);
      }
    }
  }
}

/**
 * The spoon as one closed shell. Full sections across the axis run from the bowl's widest point to the start of
 * the handle's round end. Each section's loop goes across the top from -b to +b (outer round, rim, fillet, cavity
 * and back out) and returns along the underside. The round bowl front and the round handle end are fans of half
 * sections around the middle of the first and last section, whose top and underside middles are the fans' poles,
 * so the poles sit on the flat bowl floor, the channel and the undersides. The fans reuse the boundary sections'
 * vertices, so the shell is watertight and smooth across the joins. The face decal is cut from the shell's own
 * cavity triangles, so it follows the faceted floor exactly.
 */
function spoonGeometries(spec: DetailSpec): { readonly spoon: THREE.BufferGeometry; readonly face: THREE.BufferGeometry } {
  const shell = new ShellBuilder();
  const loops: number[][] = [];
  // Points per half section: along the top (see topOffsets) and along the underside (see underOffsets).
  const tops = spec.cavity + 1 + spec.fillet + spec.round, unders = spec.underHalf;
  for (const a of stationPositions(spec.stations)) {
    const s = sectionAt(a);
    const top = topOffsets(s, spec), under = underOffsets(s, spec);
    const first = shell.count;
    for (const r of top.slice(1).reverse()) shell.top(a, -r, s, r);
    for (const r of top) shell.top(a, r, s, r);
    for (const r of under) shell.under(a, r, s, r);
    for (const r of under.slice(0, -1).reverse()) shell.under(a, -r, s, r);
    loops.push(Array.from({ length: shell.count - first }, (_, k) => first + k));
  }
  const index: number[] = [];
  stitch(index, loops.map((loop) => [...loop, loop[0] ?? 0]), false);
  // A half section of a boundary loop as a fan row: out along the top on one side, back along the underside.
  const half = (loop: readonly number[], side: 1 | -1): number[] => {
    const at = (k: number): number => loop[k] ?? 0;
    const top = Array.from({ length: tops }, (_, j) => at(tops - 1 + side * j));
    const middle = 2 * tops - 2 + unders;
    const under = Array.from({ length: unders }, (_, k) =>
      k === unders - 1 ? at(middle) : at(side > 0 ? 2 * tops - 1 + k : middle + unders - 1 - k));
    return [...top, ...under];
  };
  const fan = (front: boolean, rays: number, loop: readonly number[]): void => {
    const a = front ? SPOON.widest : END_START;
    const start = half(loop, 1), end = half(loop, -1);
    const rows = [start];
    for (let i = 1; i < rays; i++) {
      const phi = (i / rays) * Math.PI;
      const da = (front ? -1 : 1) * Math.sin(phi), db = Math.cos(phi);
      const s = capSection(front, da, db);
      const top = topOffsets(s, spec), under = underOffsets(s, spec);
      const row = [start[0] ?? 0];
      const first = shell.count;
      for (const r of top.slice(1)) shell.top(a + da * r, db * r, s, r);
      for (const r of under.slice(0, -1)) shell.under(a + da * r, db * r, s, r);
      for (let k = first; k < shell.count; k++) row.push(k);
      row.push(start[start.length - 1] ?? 0);
      rows.push(row);
    }
    rows.push(end);
    stitch(index, rows, front);
  };
  fan(true, spec.frontRays, loops[0] ?? []);
  fan(false, spec.endRays, loops[loops.length - 1] ?? []);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(shell.positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(shell.colors, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return { spoon: geometry, face: faceGeometry(geometry, index, shell.cavity) };
}

/* ---------------------------------------------------------------------------------------------
 * Face: a decal on the bowl floor, lifted a little along the surface normal.
 * ------------------------------------------------------------------------------------------- */

/**
 * Face frame on the bowl floor: centre (a, b), eye spacing, and the angle of the eye line from the spoon axis.
 * The card's eyes, shines, cheeks and mouth were unprojected from card pixels onto the floor through the card view
 * (see evidence/polish/spoon), then expressed in this frame in eye spacings.
 */
const FACE = { a: 0.235, b: -0.03, eyes: 0.2, angle: -0.095, lift: 0.0012 } as const;

/** Card features in eye spacings: x to the face's right (towards the handle), y up (away from the viewer). */
const FEATURES = {
  eye: { x: 0.5, rx: 0.125, top: 0.098, bottom: 0.035 },
  shine: { dx: 0.115, dy: -0.045, r: 0.029 },
  cheek: { x: 0.6, y: -0.2, rx: 0.1, ry: 0.064, dots: 0.036, dot: 0.015 },
  /** The card's mouth: a short stroke from the left that forks to the right, like a Y on its side. */
  mouth: { tail: [-0.27, -0.265], fork: [-0.06, -0.24], arms: [[0.0, -0.16], [0.0, -0.3]], width: 0.036 },
} as const;

/** Decal extent in eye spacings: across (right) and from the bottom of the mouth to above the eyes (up). */
const DECAL = { right: 0.76, down: 0.36, up: 0.16 } as const;

const FACE_TEX = { width: 1024, height: Math.round((1024 * (DECAL.down + DECAL.up)) / (2 * DECAL.right)) } as const;

/**
 * The face decal: every cavity triangle of the spoon shell that reaches into the face's rectangle, each vertex lifted
 * along its normal and mapped into face units. Outside the rectangle the texture is clamped to its transparent edge.
 */
function faceGeometry(spoon: THREE.BufferGeometry, index: readonly number[], cavity: readonly boolean[]): THREE.BufferGeometry {
  const position = spoon.getAttribute('position'), normal = spoon.getAttribute('normal');
  const cos = Math.cos(FACE.angle), sin = Math.sin(FACE.angle);
  /** Texture coordinates of plan point (a, b): u along the face's right, v along its up. */
  const uvAt = (a: number, b: number): [number, number] => {
    const da = a - FACE.a, db = b - FACE.b;
    const x = (da * cos + db * sin) / FACE.eyes, y = (da * sin - db * cos) / FACE.eyes;
    return [(x / DECAL.right + 1) / 2, (y + DECAL.down) / (DECAL.down + DECAL.up)];
  };
  const inside = (i: number): boolean => {
    const [u, v] = uvAt(position.getX(i), position.getZ(i));
    return u >= 0 && u <= 1 && v >= 0 && v <= 1;
  };
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], out: number[] = [];
  const remap = new Map<number, number>();
  const vertex = (i: number): number => {
    const hit = remap.get(i);
    if (hit !== undefined) return hit;
    const a = position.getX(i), y = position.getY(i), b = position.getZ(i);
    const nx = normal.getX(i), ny = normal.getY(i), nz = normal.getZ(i);
    positions.push(a + nx * FACE.lift, y + ny * FACE.lift, b + nz * FACE.lift);
    normals.push(nx, ny, nz);
    uvs.push(...uvAt(a, b));
    remap.set(i, remap.size);
    return remap.size - 1;
  };
  for (let t = 0; t + 2 < index.length; t += 3) {
    const ids = index.slice(t, t + 3);
    if (ids.every((i) => cavity[i]) && ids.some(inside)) for (const i of ids) out.push(vertex(i));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(out);
  return geometry;
}

const FACE_INK = '#4d0708';

/** The face painted in face units (eye spacings): x to the face's right, y up. */
const faceTexture = (): THREE.Texture =>
  canvasTexture('tex:spoon-face', FACE_TEX.width, FACE_TEX.height, (ctx, w, h) => {
    const scale = w / (2 * DECAL.right);
    const px = (x: number, y: number): [number, number] => [w / 2 + x * scale, h - (y + DECAL.down) * scale];
    const { eye, shine, cheek, mouth } = FEATURES;
    ctx.clearRect(0, 0, w, h);
    for (const side of [-1, 1]) {
      const [cx, cy] = px(side * cheek.x, cheek.y);
      const blush = ctx.createRadialGradient(cx, cy, 0, cx, cy, cheek.rx * scale);
      blush.addColorStop(0, 'rgba(120, 0, 16, 0.75)');
      blush.addColorStop(0.6, 'rgba(130, 0, 18, 0.5)');
      blush.addColorStop(1, 'rgba(140, 0, 20, 0)');
      ctx.fillStyle = blush;
      ctx.beginPath();
      ctx.ellipse(cx, cy, cheek.rx * scale, cheek.ry * scale, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = FACE_INK;
      for (const k of [-1, 0, 1]) {
        const [x, y] = px(side * cheek.x + k * cheek.dots, cheek.y);
        ctx.beginPath();
        ctx.arc(x, y, cheek.dot * scale, 0, Math.PI * 2);
        ctx.fill();
      }
      // Eyes are domes: a full round top over a flatter bottom edge.
      const [ex, ey] = px(side * eye.x, 0);
      ctx.beginPath();
      ctx.ellipse(ex, ey, eye.rx * scale, eye.top * scale, 0, Math.PI, Math.PI * 2);
      ctx.ellipse(ex, ey, eye.rx * scale, eye.bottom * scale, 0, 0, Math.PI);
      ctx.fill();
      const [sx, sy] = px(side * (eye.x + shine.dx), shine.dy);
      ctx.fillStyle = '#fff4f2';
      ctx.beginPath();
      ctx.arc(sx, sy, shine.r * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = FACE_INK;
    ctx.lineWidth = mouth.width * scale;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const at = ([x, y]: Point2): [number, number] => px(x, y);
    ctx.moveTo(...at(mouth.tail));
    ctx.lineTo(...at(mouth.fork));
    for (const arm of mouth.arms) {
      ctx.moveTo(...at(mouth.fork));
      ctx.lineTo(...at(arm));
    }
    ctx.stroke();
  });

/** The face texture, clamped to its transparent border so the decal shows nothing outside the face. */
const clampedFaceTexture = (): THREE.Texture => {
  const texture = faceTexture();
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
};

/* ---------------------------------------------------------------------------------------------
 * Plate and placement.
 * ------------------------------------------------------------------------------------------- */

/** Round black plate: (radius, height) from the underside centre out over the foot and rim and back over the floor. */
const PLATE_PROFILE: readonly [number, number][] = [
  [0, 0.004], [0.215, 0.004], [0.227, 0.001], [0.235, 0], [0.248, 0], [0.256, 0.005], [0.289, 0.019], [0.318, 0.033], [0.329, 0.043],
  [0.331, 0.049], [0.327, 0.0535], [0.321, 0.053], [0.314, 0.049], [0.297, 0.036], [0.276, 0.026], [0.256, 0.0222], [0.165, 0.022], [0, 0.022],
];

const PLATE_FLOOR = 0.022;

/** Spoon placement on the plate: its tip in plan, and its yaw (the handle points to the back right). */
const PLACE = { tip: [-0.155, 0.03] as const, yaw: 0.69 } as const;

export const spoonProp: Recipe = (b: Builder) => {
  const spec = DETAIL[b.detail];
  const ceramic = cached('spoon-ceramic', () =>
    new THREE.MeshPhysicalMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.26, clearcoat: 0.6, clearcoatRoughness: 0.1, specularIntensity: 0.35, envMapIntensity: 0.6 }));
  const face = noShadow(cached('spoon-face', () =>
    new THREE.MeshPhysicalMaterial({
      map: clampedFaceTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      roughness: 0.26, clearcoat: 0.6, clearcoatRoughness: 0.1, specularIntensity: 0.35, envMapIntensity: 0.6,
    })));
  const plate = glaze('spoon-plate', '#030304', { roughness: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.2, specularIntensity: 0.3, envMapIntensity: 0.3 });
  b.add(lathe([...PLATE_PROFILE], spec.plate), plate);
  const spoon = b.group([PLACE.tip[0], PLATE_FLOOR, PLACE.tip[1]], [0, PLACE.yaw, 0]);
  const geometries = spoonGeometries(spec);
  b.add(geometries.spoon, ceramic, [0, 0, 0], [0, 0, 0], [1, 1, 1], spoon);
  b.add(geometries.face, face, [0, 0, 0], [0, 0, 0], [1, 1, 1], spoon);
};
