/**
 * Takeout box, after the card art: a pink two-compartment plastic bento under a clear lid. The narrow left tub holds
 * a tamagoyaki topped with a flower-cut carrot and three shiitake on bunched lettuce. The wide right tub holds a
 * smiling shrimp tempura against lettuce with a tomato half, two lemon slices in front, and a large onigiri with two
 * nori stripes and an open-mouthed smile. The three takeout cards differ only in their printed order number (10-12),
 * which the engine keeps apart from the variant, so every variant builds this one model.
 *
 * The tubs, rim and lid are offset surfaces of rounded rectangles with analytic normals. The wall sweeps, the rim faces
 * and the caps are built from the same outline rings, so their seams share exact vertices. `bentoTray` and `bentoLid`
 * are reused by the face-down box in `flipped.ts`.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { cached, canvasTexture, glaze, noise3, noShadow, paint, std } from '../food-core';
import type { Builder, FoodDetail, Recipe, V3 } from '../food-core';

// --- Detail ------------------------------------------------------------------------------------------------------

interface DetailSpec {
  /** Segments per plan corner arc. */
  readonly corner: number;
  /** Segments per quarter round in a wall profile. */
  readonly round: number;
  /** Width and height segments of sphere-based bodies. Width is a multiple of 8 so the onigiri apex is a vertex. */
  readonly sphere: readonly [number, number];
  /** Rings and angular segments of projected discs. Two rings at least, so wide decals follow curved bodies. */
  readonly disc: readonly [number, number];
  /** Small marks that vanish at a distance: eye shines and cheek ticks. */
  readonly extras: boolean;
}

const DETAIL: Readonly<Record<FoodDetail, DetailSpec>> = {
  high: { corner: 8, round: 4, sphere: [48, 24], disc: [3, 22], extras: true },
  low: { corner: 3, round: 2, sphere: [32, 10], disc: [2, 12], extras: false },
};

// --- Rounded-rectangle shells --------------------------------------------------------------------------------------

/** A rounded rectangle in plan (x, z): centre, half sizes and corner radius. */
interface Plan {
  readonly cx: number;
  readonly cz: number;
  readonly a: number;
  readonly b: number;
  readonly r: number;
}

/** A cross-section point: offset `o` from the plan outline, height `y`, and the unit normal (no, ny) in that plane. */
interface ProfilePoint {
  readonly o: number;
  readonly y: number;
  readonly no: number;
  readonly ny: number;
}

interface OutlinePoint {
  readonly x: number;
  readonly z: number;
  readonly nx: number;
  readonly nz: number;
  /** 0 where the outline meets a straight side, 1 in the middle of a corner arc. */
  readonly corner: number;
}

type Rgba = readonly [number, number, number, number];

const grow = (p: Plan, by: number): Plan => ({ cx: p.cx, cz: p.cz, a: p.a + by, b: p.b + by, r: p.r + by });

const CORNER_SIGNS = [[1, 1], [-1, 1], [-1, -1], [1, -1]] as const;

/** Four corner arcs of `segments` steps each, running from +x toward +z. Every plan gives the same point count. */
function outline(p: Plan, segments: number): OutlinePoint[] {
  const out: OutlinePoint[] = [];
  CORNER_SIGNS.forEach(([sx, sz], k) => {
    for (let j = 0; j <= segments; j++) {
      const t = ((k + j / segments) * Math.PI) / 2;
      const nx = Math.cos(t), nz = Math.sin(t);
      out.push({ x: p.cx + sx * (p.a - p.r) + p.r * nx, z: p.cz + sz * (p.b - p.r) + p.r * nz, nx, nz, corner: Math.sin((j / segments) * Math.PI) });
    }
  });
  return out;
}

/** Straight run. Profiles keep the solid on their left, so the normal points to the right of travel. */
function run(o0: number, y0: number, o1: number, y1: number, steps = 1): ProfilePoint[] {
  const len = Math.hypot(o1 - o0, y1 - y0);
  const no = (y1 - y0) / len, ny = -(o1 - o0) / len;
  return Array.from({ length: steps + 1 }, (_, i) => ({ o: o0 + ((o1 - o0) * i) / steps, y: y0 + ((y1 - y0) * i) / steps, no, ny }));
}

/** Arc round (oc, yc). A convex round faces away from its centre, a concave fillet toward it. */
function bend(oc: number, yc: number, radius: number, from: number, to: number, steps: number, convex: boolean): ProfilePoint[] {
  const s = convex ? 1 : -1;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = from + ((to - from) * i) / steps;
    return { o: oc + radius * Math.cos(t), y: yc + radius * Math.sin(t), no: s * Math.cos(t), ny: s * Math.sin(t) };
  });
}

/** Join profile pieces. A shared joint is kept twice only where the pieces meet at a crease. */
function chain<T extends ProfilePoint>(...pieces: readonly T[][]): T[] {
  const out: T[] = [];
  for (const piece of pieces) {
    for (const p of piece) {
      const last = out[out.length - 1];
      const same = last && Math.abs(last.o - p.o) + Math.abs(last.y - p.y) < 1e-7 && Math.abs(last.no - p.no) + Math.abs(last.ny - p.ny) < 1e-4;
      if (!same) out.push(p);
    }
  }
  return out;
}

/** Sweep a profile round a plan: ring i is the plan grown by profile[i].o at height profile[i].y. */
function sweep(plan: Plan, profile: readonly ProfilePoint[], corner: number, tint?: (row: number, corner: number) => Rgba): THREE.BufferGeometry {
  const n = 4 * (corner + 1);
  const pos = new Float32Array(profile.length * n * 3);
  const nor = new Float32Array(profile.length * n * 3);
  const col = tint ? new Float32Array(profile.length * n * 4) : null;
  profile.forEach((p, i) => {
    outline(grow(plan, p.o), corner).forEach((q, j) => {
      const k = i * n + j;
      pos.set([q.x, p.y, q.z], k * 3);
      nor.set([q.nx * p.no, p.ny, q.nz * p.no], k * 3);
      if (col && tint) col.set(tint(i, q.corner), k * 4);
    });
  });
  const index: number[] = [];
  for (let i = 0; i + 1 < profile.length; i++) {
    for (let j = 0; j < n; j++) {
      const a = i * n + j, c = i * n + ((j + 1) % n);
      index.push(a, a + n, c, c, a + n, c + n);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  g.setIndex(index);
  return g;
}

/** Flat horizontal face bounded by `outer` with optional holes, facing up or down. */
function flat(outer: Plan, holes: readonly Plan[], y: number, corner: number, up: boolean, tint?: Rgba): THREE.BufferGeometry {
  const rings = [outer, ...holes].map((p) => outline(p, corner));
  const [contour = [], ...holeRings] = rings.map((ring) => ring.map((q) => new THREE.Vector2(q.x, q.z)));
  const faces = THREE.ShapeUtils.triangulateShape(contour, holeRings);
  const points = rings.flat();
  const pos = new Float32Array(points.length * 3);
  const nor = new Float32Array(points.length * 3);
  points.forEach((q, i) => {
    pos.set([q.x, y, q.z], i * 3);
    nor.set([0, up ? 1 : -1, 0], i * 3);
  });
  const index: number[] = [];
  for (const [a = 0, b = 0, c = 0] of faces) {
    const pa = points[a], pb = points[b], pc = points[c];
    if (!pa || !pb || !pc) continue;
    const ny = (pb.z - pa.z) * (pc.x - pa.x) - (pb.x - pa.x) * (pc.z - pa.z);
    index.push(...(ny > 0 === up ? [a, b, c] : [a, c, b]));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  if (tint) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(points.flatMap(() => [...tint])), 4));
  g.setIndex(index);
  return g;
}

// --- Tray ----------------------------------------------------------------------------------------------------------

/** Outer edge of the rim. The whole model stays inside this footprint. */
const BOX: Plan = { cx: 0, cz: 0, a: 0.4, b: 0.28, r: 0.07 };
const RIM_TOP = 0.162;
const RIM_BOTTOM = 0.13;
/** Rounding of the rim's outer edges. */
const RIM_ROUND = 0.011;
/** Rounding where the rim top turns down into a compartment. */
const LIP_ROUND = 0.005;
/** How far the rim overhangs the tub tops. */
const OVERHANG = 0.018;
/** The tubs narrow by this much toward their base. */
const TAPER = 0.022;
const FOOT_ROUND = 0.016;
const WALL = 0.012;
/** Compartment floor height. The bottom is solid below it. */
const FLOOR = 0.07;
const FILLET = 0.012;
/** Slope of the tub walls (offset per unit height); the inner walls run parallel to the outer ones. */
const SLOPE = TAPER / (RIM_BOTTOM - FOOT_ROUND);
const SLOPE_LEN = Math.hypot(1, SLOPE);

const TUB = grow(BOX, -OVERHANG);
/** The left tub ends and the right tub starts at these x values under the rim; the gap widens toward the base. */
const SPLIT: readonly [number, number] = [-0.118, -0.112];
const COMPARTMENTS: readonly [Plan, Plan] = [
  { ...TUB, cx: (-TUB.a + SPLIT[0]) / 2, a: (SPLIT[0] + TUB.a) / 2 },
  { ...TUB, cx: (SPLIT[1] + TUB.a) / 2, a: (TUB.a - SPLIT[1]) / 2 },
];

/** Outer tub wall from the base round up to the rim underside. Returns the profile and the base cap offset. */
function outerWall(round: number): { profile: ProfilePoint[]; base: number } {
  // Round tangent to the floor plane and to the sloped wall line o = -SLOPE * (RIM_BOTTOM - y).
  const oc = -FOOT_ROUND * SLOPE_LEN + SLOPE * FOOT_ROUND - SLOPE * RIM_BOTTOM;
  const end = -Math.atan(SLOPE);
  const foot = bend(oc, FOOT_ROUND, FOOT_ROUND, -Math.PI / 2, end, round, true);
  const last = foot[foot.length - 1] ?? { o: oc, y: 0 };
  return { profile: chain(foot, run(last.o, last.y, 0, RIM_BOTTOM, 2)), base: oc };
}

/** Inner tub wall from the rim lip down to the floor. Returns the profile, the floor offset and the lip offset. */
function innerWall(round: number): { profile: ProfilePoint[]; floor: number; lip: number } {
  // The inner wall line is o = -WALL - SLOPE * (RIM_TOP - y); the lip round sits on its solid side, the floor fillet on its open side.
  const lipY = RIM_TOP - LIP_ROUND;
  const lipO = LIP_ROUND * SLOPE_LEN - SLOPE * LIP_ROUND - WALL;
  const filletY = FLOOR + FILLET;
  const filletO = -FILLET * SLOPE_LEN + SLOPE * filletY - WALL - SLOPE * RIM_TOP;
  const wallAngle = Math.PI - Math.atan(SLOPE);
  const lip = bend(lipO, lipY, LIP_ROUND, Math.PI / 2, wallAngle, round, true);
  const fillet = bend(filletO, filletY, FILLET, -Math.atan(SLOPE), -Math.PI / 2, round, false);
  const a = lip[lip.length - 1], b = fillet[0];
  const wall = a && b ? run(a.o, a.y, b.o, b.y, 2) : [];
  return { profile: chain(lip, wall, fillet), floor: filletO, lip: lipO };
}

function rimProfile(round: number): ProfilePoint[] {
  const c0 = RIM_BOTTOM + RIM_ROUND, c1 = RIM_TOP - RIM_ROUND;
  return chain(bend(-RIM_ROUND, c0, RIM_ROUND, -Math.PI / 2, 0, round, true), run(0, c0, 0, c1), bend(-RIM_ROUND, c1, RIM_ROUND, 0, Math.PI / 2, round, true));
}

/** The pink two-compartment tray with its rim. Shared with the face-down box. */
export function bentoTray(b: Builder): void {
  const d = DETAIL[b.detail];
  const plastic = MAT.plastic();
  const outer = outerWall(d.round);
  const inner = innerWall(d.round);
  for (const tub of COMPARTMENTS) {
    b.add(sweep(tub, outer.profile, d.corner), plastic);
    b.add(flat(grow(tub, outer.base), [], 0, d.corner, false), plastic);
    b.add(sweep(tub, inner.profile, d.corner), plastic);
    b.add(flat(grow(tub, inner.floor), [], FLOOR, d.corner, true), plastic);
  }
  b.add(sweep(BOX, rimProfile(d.round), d.corner), plastic);
  b.add(flat(grow(BOX, -RIM_ROUND), COMPARTMENTS, RIM_BOTTOM, d.corner, false), plastic);
  b.add(flat(grow(BOX, -RIM_ROUND), COMPARTMENTS.map((tub) => grow(tub, inner.lip)), RIM_TOP, d.corner, true), plastic);
}

// --- Lid -----------------------------------------------------------------------------------------------------------

/** Lid footprint where it sits on the rim. Its round corners keep the plan radius positive up to the top face. */
export const LID_PLAN: Plan = { cx: 0, cz: 0, a: 0.384, b: 0.264, r: 0.115 };
const LID_SKIRT = 0.012;
const LID_BEAD = 0.005;
const LID_SHOULDER = RIM_TOP + 0.028;
const LID_INSET = -0.012;
const LID_SLOPE = 0.15;
const LID_CROWN = 0.05;
const TAKEOUT_LID_TOP = 0.455;

/** Which part of the lid a profile row belongs to. */
export type LidPart = 'skirt' | 'bead' | 'shoulder' | 'wall' | 'crown';

export interface LidRow extends ProfilePoint {
  readonly part: LidPart;
}

export interface LidShape {
  readonly profile: readonly LidRow[];
  /** The sloped wall and the crown: the tail of `profile` above the shoulder, starting at the wall foot. */
  readonly upper: readonly LidRow[];
  /** Offset of the flat top face from LID_PLAN. */
  readonly topOffset: number;
  readonly top: number;
}

/** Lid cross-section: a short skirt, a bead, a shoulder, a sloped wall and a rounded crown. */
function lidShape(top: number, round: number): LidShape {
  const skirtTop = RIM_TOP + LID_SKIRT;
  const k = Math.hypot(1, LID_SLOPE);
  const yc = top - LID_CROWN;
  const oc = LID_INSET - LID_SLOPE * (yc - LID_SHOULDER) - LID_CROWN * k;
  const start = Math.atan(LID_SLOPE);
  const crown = bend(oc, yc, LID_CROWN, start, Math.PI / 2, round * 2, true);
  const crownStart = crown[0] ?? { o: oc, y: yc };
  const tag = (part: LidPart, points: readonly ProfilePoint[]): LidRow[] => points.map((p) => ({ ...p, part }));
  const lower = chain(
    tag('skirt', run(0, RIM_TOP, 0, skirtTop)),
    tag('bead', bend(0, skirtTop + LID_BEAD, LID_BEAD, -Math.PI / 2, Math.PI / 2, round * 2, true)),
    tag('shoulder', run(0, skirtTop + 2 * LID_BEAD, LID_INSET, LID_SHOULDER)),
  );
  // The shoulder meets the wall at a crease, so both pieces keep their own copy of that ring.
  const upper = chain(tag('wall', run(LID_INSET, LID_SHOULDER, crownStart.o, crownStart.y, 3)), tag('crown', crown));
  return { profile: [...lower, ...upper], upper, topOffset: oc, top };
}

/** Sweep a lid onto the rim with a flat top. With `tint`, each vertex carries RGBA (the clear lid fades by alpha). */
export function bentoLid(b: Builder, top: number, material: THREE.Material, tint?: (p: LidRow, corner: number) => Rgba): LidShape {
  const d = DETAIL[b.detail];
  const shape = lidShape(top, d.round);
  const rows = shape.profile;
  const crest: LidRow = { o: shape.topOffset, y: top, no: 0, ny: 1, part: 'crown' };
  b.add(sweep(LID_PLAN, rows, d.corner, tint && ((row, corner) => tint(rows[row] ?? crest, corner))), material);
  b.add(flat(grow(LID_PLAN, shape.topOffset), [], top, d.corner, true, tint?.(crest, 0)), material);
  return shape;
}

/** Clear plastic: faint on the flat faces, brighter along the bead, the crown and the corners, as drawn on the card. */
function clearLidTint(p: LidRow, corner: number): Rgba {
  const edge = 0.2 * corner * (1 - p.ny);
  switch (p.part) {
    case 'skirt':
      return [1, 1, 1, 0.12 + edge];
    case 'bead':
      return [1, 1, 1, 0.5];
    case 'shoulder':
      return [1, 1, 1, 0.24];
    case 'wall':
      return [1, 1, 1, 0.08 + edge];
    case 'crown': {
      const crest = Math.sin(Math.PI * clamp01((p.ny - 0.15) / 0.85));
      return [1, 1, 1, Math.min(0.75, 0.08 + 0.36 * crest + edge)];
    }
    default: {
      const unhandled: never = p.part;
      return unhandled;
    }
  }
}

// --- Materials and textures ----------------------------------------------------------------------------------------

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable cooked rice: overlapping grains, drawn again on each wrapped edge. */
function paintRice(ctx: CanvasRenderingContext2D, w: number, h: number, bump: boolean): void {
  ctx.fillStyle = bump ? '#5a5a5a' : '#ebe3cf';
  ctx.fillRect(0, 0, w, h);
  const rand = seeded(23);
  for (let i = 0; i < 320; i++) {
    const x = rand() * w, y = rand() * h, len = 10 + rand() * 5, wid = 4.2 + rand() * 1.8, rot = rand() * Math.PI, tone = rand();
    for (const [dx, dy] of [[0, 0], [w, 0], [-w, 0], [0, h], [0, -h]] as const) {
      const cx = x + dx, cy = y + dy;
      if (cx < -len || cx > w + len || cy < -len || cy > h + len) continue;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      const g = ctx.createRadialGradient(-len * 0.25, -wid * 0.35, 1, 0, 0, len);
      if (bump) {
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.6, '#bcbcbc');
        g.addColorStop(1, '#606060');
      } else {
        g.addColorStop(0, tone > 0.5 ? '#fffdf4' : '#fbf7ea');
        g.addColorStop(0.6, '#f3ecd9');
        g.addColorStop(1, '#ded3b8');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, len, wid, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}

/** Lemon slice face: rind, pith, eight juicy segments with pale membranes. */
const lemonMap = (): THREE.Texture =>
  canvasTexture('tex:takeout-box-lemon', 256, 256, (ctx, w, h) => {
    const cx = w / 2, cy = h / 2, R = w / 2;
    ctx.fillStyle = '#cc9200';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#eed262';
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.9, 0, Math.PI * 2);
    ctx.fill();
    const rand = seeded(5);
    for (let i = 0; i < 8; i++) {
      const a0 = (i / 8) * Math.PI * 2 + 0.05, a1 = ((i + 1) / 8) * Math.PI * 2 - 0.05;
      const g = ctx.createRadialGradient(cx, cy, R * 0.08, cx, cy, R * 0.82);
      g.addColorStop(0, '#ecca34');
      g.addColorStop(0.5, '#e2b200');
      g.addColorStop(1, '#d8a000');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos((a0 + a1) / 2) * R * 0.1, cy + Math.sin((a0 + a1) / 2) * R * 0.1);
      ctx.arc(cx, cy, R * 0.8, a0, a1);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(250, 228, 150, 0.7)';
      ctx.lineWidth = 1.5;
      for (let k = 0; k < 5; k++) {
        const a = a0 + (a1 - a0) * (0.2 + rand() * 0.6), r0 = R * (0.25 + rand() * 0.2), r1 = r0 + R * (0.15 + rand() * 0.2);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
        ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        ctx.stroke();
      }
    }
    ctx.fillStyle = '#f2d670';
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.09, 0, Math.PI * 2);
    ctx.fill();
  });

/** Rolled omelette seen from the side: wavy pale layers with thin golden seams and a lightly browned skin. */
const tamagoMap = (): THREE.Texture =>
  canvasTexture('tex:takeout-box-tamago', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#ea9a50';
    ctx.fillRect(0, 0, w, h);
    const layers = 6;
    for (let i = 0; i < layers; i++) {
      const y = ((i + 0.5) / layers) * h;
      ctx.fillStyle = i % 2 ? '#f0ae68' : '#e48c42';
      ctx.fillRect(0, y - h / (2 * layers), w, h / layers);
      ctx.strokeStyle = 'rgba(214, 140, 52, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 8) {
        const yy = y + h / (2 * layers) + Math.sin((x / w) * Math.PI * 4 + i * 1.7) * 2.5;
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
    const rand = seeded(41);
    for (let i = 0; i < 140; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(226, 158, 70, 0.35)' : 'rgba(255, 238, 190, 0.5)';
      ctx.beginPath();
      ctx.ellipse(rand() * w, rand() * h, 1 + rand() * 2.5, 0.8 + rand() * 1.5, rand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  });

const MAT = {
  plastic: () => glaze('takeout-box-plastic', '#e9214f', { roughness: 0.3, clearcoat: 0.55, clearcoatRoughness: 0.22 }),
  lid: () =>
    noShadow(
      cached('takeout-box-lid', () => new THREE.MeshPhysicalMaterial({
        color: '#ffffff', vertexColors: true, transparent: true, depthWrite: false, roughness: 0.06, metalness: 0,
        clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.4,
      })),
    ),
  food: () => std('takeout-box-food', '#ffffff', 0.62, { vertexColors: true }),
  gloss: () => glaze('takeout-box-gloss', '#ffffff', { vertexColors: true, roughness: 0.24, clearcoat: 0.8 }),
  lettuce: () => std('takeout-box-lettuce', '#ffffff', 0.52, { vertexColors: true, side: THREE.DoubleSide }),
  rice: () =>
    std('takeout-box-rice', '#ffffff', 0.78, {
      map: canvasTexture('tex:takeout-box-rice', 256, 256, (ctx, w, h) => paintRice(ctx, w, h, false)),
      bumpMap: canvasTexture('tex:takeout-box-rice-bump', 256, 256, (ctx, w, h) => paintRice(ctx, w, h, true), false),
      bumpScale: 0.35,
      emissive: '#201b12',
      emissiveIntensity: 0.3,
    }),
  lemon: () => std('takeout-box-lemon', '#ffffff', 0.42, { map: lemonMap() }),
  tamago: () => std('takeout-box-tamago', '#ffffff', 0.6, { map: tamagoMap() }),
} as const;

// --- Geometry helpers ----------------------------------------------------------------------------------------------

/**
 * Keep only the positions of an indexed sphere and weld its seam and pole duplicates, so deformed normals stay smooth
 * across them. Positions on the unit sphere are matched on a 1e-4 grid packed into one numeric key.
 */
function welded(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  const index = geometry.index;
  const slot = new Map<number, number>();
  const remap = new Uint32Array(pos.count);
  const kept: number[] = [];
  const q = (v: number): number => Math.round(v * 1e4) + 10001;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key = (q(x) * 20003 + q(y)) * 20003 + q(z);
    let at = slot.get(key);
    if (at === undefined) {
      at = kept.length / 3;
      slot.set(key, at);
      kept.push(x, y, z);
    }
    remap[i] = at;
  }
  const triangles: number[] = [];
  const count = index ? index.count : pos.count;
  for (let k = 0; k < count; k += 3) {
    const a = remap[index ? index.getX(k) : k] ?? 0, b = remap[index ? index.getX(k + 1) : k + 1] ?? 0, c = remap[index ? index.getX(k + 2) : k + 2] ?? 0;
    if (a !== b && b !== c && a !== c) triangles.push(a, b, c);
  }
  geometry.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(kept, 3));
  g.setIndex(triangles);
  return g;
}

function solid(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  return paint(geometry, () => c);
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/** Group for a body turned by `rot` and set down at (x, base, z) on its lowest point after the turn. */
function standing(b: Builder, body: THREE.BufferGeometry, x: number, z: number, rot: V3, base = FLOOR): THREE.Group {
  const turn = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rot));
  const pos = body.getAttribute('position');
  const p = new THREE.Vector3();
  let low = Infinity;
  for (let i = 0; i < pos.count; i++) low = Math.min(low, p.fromBufferAttribute(pos, i).applyMatrix4(turn).y);
  return b.group([x, base - low, z], rot);
}

interface SurfaceHit {
  readonly point: THREE.Vector3;
  readonly normal: THREE.Vector3;
}

/**
 * Looks at a body from the front (+z) and finds the surface point under any (x, y), as a ray cast toward -z would.
 * Front-facing triangles are bucketed by their front-view bounds, so each query tests only a few of them.
 */
class FrontView {
  private readonly cells: number[][];
  private readonly x0: number;
  private readonly y0: number;
  private readonly step: number;

  constructor(private readonly geometry: THREE.BufferGeometry, private readonly grid = 24) {
    geometry.computeBoundingBox();
    const box = geometry.boundingBox ?? new THREE.Box3();
    this.x0 = box.min.x;
    this.y0 = box.min.y;
    this.step = Math.max(box.max.x - box.min.x, box.max.y - box.min.y) / grid + 1e-9;
    this.cells = Array.from({ length: grid * grid }, () => []);
    const pos = geometry.getAttribute('position');
    const count = geometry.index ? geometry.index.count : pos.count;
    for (let t = 0; t < count; t += 3) {
      const [a, b, c] = this.corners(t);
      const ax = pos.getX(a), ay = pos.getY(a), bx = pos.getX(b), by = pos.getY(b), cx = pos.getX(c), cy = pos.getY(c);
      // Only triangles facing the viewer (counter-clockwise in the front view) can be the first hit.
      if ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax) <= 1e-12) continue;
      const [i0, j0] = this.cell(Math.min(ax, bx, cx), Math.min(ay, by, cy));
      const [i1, j1] = this.cell(Math.max(ax, bx, cx), Math.max(ay, by, cy));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.cells[j * grid + i]?.push(t);
    }
  }

  private corners(t: number): [number, number, number] {
    const index = this.geometry.index;
    return index ? [index.getX(t), index.getX(t + 1), index.getX(t + 2)] : [t, t + 1, t + 2];
  }

  private cell(x: number, y: number): [number, number] {
    const clamp = (v: number): number => Math.min(this.grid - 1, Math.max(0, Math.floor(v)));
    return [clamp((x - this.x0) / this.step), clamp((y - this.y0) / this.step)];
  }

  /** Front-most surface point under (x, y) with its interpolated normal. Throws when (x, y) is off the body. */
  at(x: number, y: number): SurfaceHit {
    const pos = this.geometry.getAttribute('position');
    const nor = this.geometry.getAttribute('normal');
    const [i, j] = this.cell(x, y);
    let best: SurfaceHit | null = null;
    for (const t of this.cells[j * this.grid + i] ?? []) {
      const [a, b, c] = this.corners(t);
      const ax = pos.getX(a), ay = pos.getY(a), bx = pos.getX(b), by = pos.getY(b), cx = pos.getX(c), cy = pos.getY(c);
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const u = ((bx - x) * (cy - y) - (by - y) * (cx - x)) / area;
      const v = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / area;
      const w = 1 - u - v;
      if (u < -1e-9 || v < -1e-9 || w < -1e-9) continue;
      const z = u * pos.getZ(a) + v * pos.getZ(b) + w * pos.getZ(c);
      if (best && best.point.z >= z) continue;
      const normal = new THREE.Vector3(
        u * nor.getX(a) + v * nor.getX(b) + w * nor.getX(c),
        u * nor.getY(a) + v * nor.getY(b) + w * nor.getY(c),
        u * nor.getZ(a) + v * nor.getZ(b) + w * nor.getZ(c),
      ).normalize();
      best = { point: new THREE.Vector3(x, y, z), normal };
    }
    if (!best) throw new Error(`takeout-box: decal point (${x.toFixed(3)}, ${y.toFixed(3)}) misses its surface`);
    return best;
  }
}

interface DiscSpec {
  readonly x: number;
  readonly y: number;
  readonly rx: number;
  readonly ry: number;
  /** Height above the surface at the edge. */
  readonly lift: number;
  /** Extra height at the centre. */
  readonly dome?: number;
  /** Angular range; a full disc when omitted. Angles run counter-clockwise from +x in the front view. */
  readonly arc?: readonly [number, number];
}

/** A disc (or disc sector) laid onto a surface seen from the front, following its curvature. */
function decal(view: FrontView, s: DiscSpec, d: DetailSpec, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const [rings, segments] = d.disc;
  const full = s.arc === undefined;
  const [from, to] = s.arc ?? [0, Math.PI * 2];
  const cols = full ? segments : Math.max(3, Math.round((segments * (to - from)) / (Math.PI * 2))) + 1;
  const pos: number[] = [];
  const place = (f: number, a: number): void => {
    const hit = view.at(s.x + s.rx * f * Math.cos(a), s.y + s.ry * f * Math.sin(a));
    hit.point.addScaledVector(hit.normal, s.lift + (s.dome ?? 0) * (1 - f * f));
    pos.push(hit.point.x, hit.point.y, hit.point.z);
  };
  place(0, 0);
  for (let k = 1; k <= rings; k++) {
    for (let j = 0; j < cols; j++) place(k / rings, from + ((to - from) * j) / (full ? cols : cols - 1));
  }
  const index: number[] = [];
  const wrap = (j: number): number => (full ? j % cols : j);
  const span = full ? cols : cols - 1;
  for (let j = 0; j < span; j++) index.push(0, 1 + j, 1 + wrap(j + 1));
  for (let k = 1; k < rings; k++) {
    const r0 = 1 + (k - 1) * cols, r1 = r0 + cols;
    for (let j = 0; j < span; j++) {
      const a = r0 + j, c = r0 + wrap(j + 1);
      index.push(a, r1 + j, c, c, r1 + j, r1 + wrap(j + 1));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return solid(g, color);
}

/**
 * A thin band laid onto a surface seen from the front. `edge(t, u)` gives the front-view point at t along the band
 * and u across it, both in [0, 1]. The band is sampled finely both ways so it follows the body's facets instead of
 * cutting under them between samples.
 */
function strip(view: FrontView, edge: (t: number, u: number) => readonly [number, number], cols: number, rows: number, lift: number, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  for (let j = 0; j <= cols; j++) {
    for (let i = 0; i <= rows; i++) {
      const [x, y] = edge(j / cols, i / rows);
      const hit = view.at(x, y);
      hit.point.addScaledVector(hit.normal, lift);
      pos.push(hit.point.x, hit.point.y, hit.point.z);
      nor.push(hit.normal.x, hit.normal.y, hit.normal.z);
    }
  }
  const index: number[] = [];
  const stride = rows + 1;
  for (let j = 0; j < cols; j++) {
    for (let i = 0; i < rows; i++) {
      const a = j * stride + i;
      index.push(a, a + 1, a + stride, a + stride, a + 1, a + stride + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(index);
  return solid(orient(g), color);
}

// --- Onigiri -------------------------------------------------------------------------------------------------------

/** A triangle (base half width, apex height) rounded by `round`, `half` thick each side of z = 0, base resting on y = 0. */
const ONIGIRI = { base: 0.095, apex: 0.225, round: 0.065, half: 0.082 } as const;
const ONIGIRI_HEIGHT = ONIGIRI.apex + 2 * ONIGIRI.round;
const CENTROID_Y = ONIGIRI.apex / 3;
const RICE_TILE = 0.17;

function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const t = clamp01(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** Signed distance from a point to the triangle, negative inside. Coordinates put the triangle base on y = 0. */
function triangleDistance(px: number, py: number): number {
  const { base, apex } = ONIGIRI;
  const d = Math.min(segmentDistance(px, py, -base, 0, base, 0), segmentDistance(px, py, base, 0, 0, apex), segmentDistance(px, py, 0, apex, -base, 0));
  return py >= 0 && py <= apex * (1 - Math.abs(px) / base) ? -d : d;
}

/**
 * Distance from the triangle's centroid, along angle `theta`, to the outline at signed distance `offset` from the
 * triangle. The triangle is convex, so the distance grows steadily along the ray and a bisection finds it.
 */
function reach(theta: number, offset: number): number {
  const c = Math.cos(theta), s = Math.sin(theta);
  let lo = 0, hi = 0.6;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (triangleDistance(mid * c, CENTROID_Y + mid * s) < offset) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Front-view point on the outline `inset` inside the silhouette, in body coordinates (base on y = 0). */
function onigiriEdge(theta: number, inset: number): readonly [number, number] {
  const r = reach(theta, ONIGIRI.round - inset);
  return [r * Math.cos(theta), CENTROID_Y + ONIGIRI.round + r * Math.sin(theta)];
}

/** Pillow-shaped rice triangle: flat faces with well rounded edges, a touch fuller toward the base. */
function onigiriBody(d: DetailSpec): THREE.BufferGeometry {
  const g = welded(new THREE.SphereGeometry(1, d.sphere[0], d.sphere[1]).rotateX(Math.PI / 2));
  const pos = g.getAttribute('position');
  const uv = new Float32Array(pos.count * 2);
  // Every ring of the sphere shares the same few angles, so each outline distance is found once.
  const reachAt = new Map<number, number>();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const s = Math.min(1, Math.hypot(x, y));
    const theta = Math.atan2(y, x);
    const key = Math.round(theta * 1e5);
    const outer = reachAt.get(key) ?? reach(theta, ONIGIRI.round);
    reachAt.set(key, outer);
    const r = s * outer;
    const px = r * Math.cos(theta);
    const py = CENTROID_Y + ONIGIRI.round + r * Math.sin(theta);
    const pz = Math.sign(z) * ONIGIRI.half * Math.pow(Math.abs(z), 0.5) * (1.06 - 0.12 * (py / ONIGIRI_HEIGHT));
    pos.setXYZ(i, px, py, pz);
    uv.set([px / RICE_TILE + 0.5, py / RICE_TILE], i * 2);
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

const NORI = '#1d2131';
const EYE = '#5c2b24';
const SHINE = '#fffaf2';

function onigiri(b: Builder, d: DetailSpec): void {
  const body = onigiriBody(d);
  const group = standing(b, body, 0.195, 0.05, [-0.1, 0, 0]);
  const view = new FrontView(body);
  b.add(body, MAT.rice(), [0, 0, 0], [0, 0, 0], [1, 1, 1], group);
  const food = MAT.food(), gloss = MAT.gloss();
  // Two nori stripes follow the upper edges over the apex, as drawn on the card. Both detail levels sample them
  // finely: the low-detail body has large facets near its rounded edge, and coarse stripes would cut under them.
  for (const [inner, outer] of [[0.026, 0.012], [0.052, 0.038]] as const) {
    const edge = (t: number, u: number): readonly [number, number] => onigiriEdge(lerp(0.18, Math.PI - 0.18, t), lerp(outer, inner, u));
    b.add(strip(view, edge, 72, 3, 0.0024, NORI), food, [0, 0, 0], [0, 0, 0], [1, 1, 1], group);
  }
  for (const side of [-1, 1]) {
    b.add(decal(view, { x: side * 0.064, y: 0.154, rx: 0.0125, ry: 0.0155, lift: 0.0018, dome: 0.006 }, d, EYE), gloss, [0, 0, 0], [0, 0, 0], [1, 1, 1], group);
    if (d.extras) b.add(decal(view, { x: side * 0.064 - 0.004, y: 0.16, rx: 0.004, ry: 0.0045, lift: 0.0085 }, d, SHINE), gloss, [0, 0, 0], [0, 0, 0], [1, 1, 1], group);
    b.add(decal(view, { x: side * 0.1, y: 0.126, rx: 0.024, ry: 0.012, lift: 0.0018 }, d, '#f6a2b6'), food, [0, 0, 0], [0, 0, 0], [1, 1, 1], group);
    if (d.extras) {
      for (const dx of [-0.008, 0.004]) {
        b.add(decal(view, { x: side * 0.1 + dx, y: 0.128, rx: 0.0022, ry: 0.006, lift: 0.0026 }, d, '#fff4f4'), food, [0, 0, 0], [0, 0, 0], [1, 1, 1], group);
      }
    }
  }
  // Open mouth: a round pink rim with a deep red lower half.
  b.add(decal(view, { x: 0, y: 0.118, rx: 0.042, ry: 0.04, lift: 0.002 }, d, '#e8689c'), food, [0, 0, 0], [0, 0, 0], [1, 1, 1], group);
  b.add(decal(view, { x: 0, y: 0.114, rx: 0.032, ry: 0.028, lift: 0.0028, arc: [Math.PI, Math.PI * 2] }, d, '#dc1d3f'), gloss, [0, 0, 0], [0, 0, 0], [1, 1, 1], group);
}

// --- Shrimp tempura ------------------------------------------------------------------------------------------------

const SHRIMP_LENGTH = 0.32;

/** Batter-coated body standing on its rounded base, thick at the bottom and tapering to the tail. */
function shrimpBody(d: DetailSpec): THREE.BufferGeometry {
  const g = welded(new THREE.SphereGeometry(1, Math.round(d.sphere[0] * 0.7), Math.round(d.sphere[1] * 0.9)));
  const pos = g.getAttribute('position');
  const golden = new THREE.Color('#e06a00'), light = new THREE.Color('#f09418'), dark = new THREE.Color('#b84a00');
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const t = (y + 1) / 2;
    const taper = 1 - 0.45 * t;
    const crumb = noise3(x * 6 + 3, y * 9, z * 6) - 0.5 + 0.5 * (noise3(x * 15, y * 22 + 7, z * 15) - 0.5);
    const bump = 1 + 0.16 * crumb * (d.extras ? 1 : 0.6);
    pos.setXYZ(i, x * 0.062 * taper * bump - 0.012 * t * t, t * SHRIMP_LENGTH, z * 0.05 * taper * bump);
    c.lerpColors(golden, crumb > 0 ? light : dark, Math.min(1, Math.abs(crumb) * 2.2));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

/** One tail fin: a flattened lobe with its root at the origin, pointing up, orange fading to a red tip. */
function tailLobe(d: DetailSpec): THREE.BufferGeometry {
  const g = welded(new THREE.SphereGeometry(1, Math.round(d.sphere[0] * 0.4), Math.round(d.sphere[1] * 0.5)));
  const base = new THREE.Color('#f46a22'), tip = new THREE.Color('#d63a10'), c = new THREE.Color();
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const w = 1 - 0.35 * ((y + 1) / 2);
    pos.setXYZ(i, pos.getX(i) * 0.02 * w, (y + 1) * 0.031, pos.getZ(i) * 0.009);
  }
  g.computeVertexNormals();
  return paint(g, (p) => c.lerpColors(base, tip, clamp01(p.y / 0.062)));
}

function shrimp(b: Builder, d: DetailSpec): void {
  const body = shrimpBody(d);
  const group = standing(b, body, -0.022, 0.02, [-0.13, 0, 0.06]);
  const view = new FrontView(body);
  const food = MAT.food(), gloss = MAT.gloss();
  b.add(body, food, [0, 0, 0], [0, 0, 0], [1, 1, 1], group);
  const lobe = tailLobe(d);
  const top = SHRIMP_LENGTH - 0.012;
  b.add(lobe, food, [-0.017, top, -0.004], [-0.18, 0, 0.42], [1, 1, 1], group);
  b.add(lobe.clone(), food, [0.004, top + 0.002, -0.004], [-0.1, 0, -0.18], [1, 1, 1], group);
  // A small happy face on the batter: dark eyes, a white grin and pink cheeks.
  const mid = -0.005;
  for (const side of [-1, 1]) {
    b.add(decal(view, { x: mid + side * 0.015, y: 0.18, rx: 0.006, ry: 0.0072, lift: 0.0035, dome: 0.003 }, d, '#3b1a12'), gloss, [0, 0, 0], [0, 0, 0], [1, 1, 1], group);
    b.add(decal(view, { x: mid + side * 0.024, y: 0.16, rx: 0.0065, ry: 0.0045, lift: 0.003 }, d, '#f08a6a'), food, [0, 0, 0], [0, 0, 0], [1, 1, 1], group);
  }
  b.add(decal(view, { x: mid, y: 0.161, rx: 0.013, ry: 0.011, lift: 0.0035, arc: [Math.PI, Math.PI * 2] }, d, '#fffaf0'), gloss, [0, 0, 0], [0, 0, 0], [1, 1, 1], group);
}

// --- Garnish and sides ---------------------------------------------------------------------------------------------

/** A frilly lettuce leaf: base at the origin, growing up +y, cupped toward +z, ruffled along its sides and top. */
function lettuceLeaf(width: number, height: number, seed: number, d: DetailSpec): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 1, d.extras ? 18 : 7, d.extras ? 14 : 5);
  g.deleteAttribute('uv');
  const pos = g.getAttribute('position');
  const pale = new THREE.Color('#94d414'), mid = new THREE.Color('#52aa00'), deep = new THREE.Color('#3a8a00'), c = new THREE.Color();
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) * 2, v = pos.getY(i) + 0.5;
    const spread = 0.4 + 0.6 * Math.sin((Math.min(1, v * 1.5) * Math.PI) / 2);
    // Ruffles grow toward the free edges and stay calm along the rib.
    const edge = Math.max(Math.abs(u), v) ** 2 * Math.min(1, v * 4);
    const frill = 0.6 * Math.sin(u * 13 + v * 7 + seed * 2.3) + 0.4 * Math.sin(u * 23 - v * 11 + seed);
    pos.setXYZ(i, (u * width * spread) / 2, v * height + 0.012 * frill * v ** 3, 0.055 * u * u * spread + 0.018 * frill * edge);
    const rib = Math.exp(-(u * u) / 0.008) * (1 - v * 0.7);
    c.lerpColors(mid, deep, clamp01(-frill) * edge).lerp(pale, clamp01(frill) * edge * 0.7 + rib * 0.8);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

/** Lettuce cushion size and place in the left tub. */
const MOUND = { rx: 0.085, rz: 0.1, height: 0.24, at: [-0.25, FLOOR, -0.095] as V3 } as const;

/** Bunched lettuce filling the back of the left tub: a crumpled cushion with steep sides and a soft top. */
function lettuceMound(d: DetailSpec): THREE.BufferGeometry {
  const g = welded(new THREE.SphereGeometry(1, d.sphere[0], Math.round(d.sphere[1] * 0.6), 0, Math.PI * 2, 0, Math.PI / 2));
  const pos = g.getAttribute('position');
  const pale = new THREE.Color('#90d212'), mid = new THREE.Color('#4ea800'), deep = new THREE.Color('#368000'), c = new THREE.Color();
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ripple = Math.sin(Math.atan2(z, x) * 9 + y * 11) * 0.5 + (noise3(x * 5, y * 5, z * 5) - 0.5) * 1.2 + Math.sin(Math.atan2(z, x) * 23 - y * 17) * 0.35;
    const side = Math.hypot(x, z);
    // A superellipse profile pushes the dome out into a cushion, so its front stands up behind the carrot flower.
    const swell = 1 / Math.pow(side ** 4 + y ** 4, 0.25);
    // Narrower at the foot, where the tub walls close in toward the floor.
    const k = swell * (1 + 0.1 * ripple * side) * (0.8 + 0.2 * Math.sin((Math.PI / 2) * Math.min(1, y * 2.5)));
    pos.setXYZ(i, x * MOUND.rx * k, y * swell * MOUND.height * (1 + 0.08 * ripple * side), z * MOUND.rz * k);
    c.lerpColors(deep, mid, clamp01(y + 0.4 * ripple)).lerp(pale, clamp01(ripple - 0.2) * 0.8);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

interface MushroomTone {
  readonly top: THREE.ColorRepresentation;
  readonly rim: THREE.ColorRepresentation;
}

/** Shiitake on its stem, foot at the origin and cap up +y. Profile runs foot, stem, gills, rim, crown. */
function mushroom(cap: number, stem: number, tone: MushroomTone, d: DetailSpec): THREE.BufferGeometry {
  const stemR = cap * 0.34;
  const gill = new THREE.Color('#e8d4a8'), stalk = new THREE.Color('#f2e6bc'), top = new THREE.Color(tone.top), rim = new THREE.Color(tone.rim);
  const profile: [number, number, THREE.Color][] = [
    [0, 0, stalk],
    [stemR * 0.9, 0, stalk],
    [stemR * 1.12, stem * 0.12, stalk],
    [stemR, stem * 0.9, stalk],
    [stemR * 1.25, stem + cap * 0.1, gill],
    [cap * 0.72, stem + cap * 0.06, gill],
    [cap * 0.93, stem + cap * 0.02, rim],
    [cap * 1.02, stem + cap * 0.14, rim],
  ];
  const domeSteps = d.extras ? 6 : 3;
  for (let i = 1; i <= domeSteps; i++) {
    const a = (i / domeSteps) * (Math.PI / 2);
    const color = new THREE.Color().lerpColors(rim, top, Math.min(1, (i / domeSteps) * 1.6));
    profile.push([cap * Math.cos(a) * (i === domeSteps ? 0 : 1), stem + cap * 0.14 + cap * 0.46 * Math.sin(a), color]);
  }
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), d.extras ? 24 : 10);
  const pos = g.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const color = profile[i % profile.length]?.[2] ?? stalk;
    colors.set([color.r, color.g, color.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

/** Flip any triangle whose winding disagrees with its vertex normals, so hand-built grids face outward. */
function orient(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const index = g.index;
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  if (!index) return g;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let t = 0; t < index.count; t += 3) {
    const i = index.getX(t), j = index.getX(t + 1), k = index.getX(t + 2);
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, j).sub(a);
    c.fromBufferAttribute(pos, k).sub(a);
    n.fromBufferAttribute(nor, i).add(a.fromBufferAttribute(nor, j)).add(a.fromBufferAttribute(nor, k));
    if (b.cross(c).dot(n) < 0) {
      index.setX(t + 1, k);
      index.setX(t + 2, j);
    }
  }
  return g;
}

/** Flower-cut carrot slice: five round petals, a darker core and softly rounded cut edges, face toward +z. */
function carrotFlower(radius: number, thick: number, d: DetailSpec): THREE.BufferGeometry {
  const steps = d.extras ? 100 : 40;
  const edge = thick * 0.35, half = thick / 2;
  const outlinePts = Array.from({ length: steps }, (_, i) => {
    const t = (i / steps) * Math.PI * 2;
    const r = radius * (0.72 + 0.28 * Math.pow(Math.abs(Math.cos(2.5 * t)), 0.8));
    return new THREE.Vector2(-r * Math.sin(t), r * Math.cos(t));
  });
  // Outward normal at each outline point from its two neighbours.
  const normals = outlinePts.map((p, i) => {
    const prev = outlinePts[(i + steps - 1) % steps] ?? p, next = outlinePts[(i + 1) % steps] ?? p;
    return new THREE.Vector2(next.y - prev.y, prev.x - next.x).normalize();
  });
  const round = d.extras ? 3 : 1;
  // Cross-section of the cut edge from the back face (z = -half) round to the front face, with the slice on the left
  // of travel so every normal points out of it: offset `o` is outward from the outline and the profile's y is z.
  const rows = chain(
    bend(-edge, -(half - edge), edge, -Math.PI / 2, 0, round, true),
    run(0, -(half - edge), 0, half - edge),
    bend(-edge, half - edge, edge, 0, Math.PI / 2, round, true),
  );
  const pos: number[] = [], nor: number[] = [], index: number[] = [];
  rows.forEach((row) => {
    outlinePts.forEach((p, k) => {
      const n = normals[k] ?? new THREE.Vector2(1, 0);
      pos.push(p.x + n.x * row.o, p.y + n.y * row.o, row.y);
      nor.push(n.x * row.no, n.y * row.no, row.ny);
    });
  });
  for (let i = 0; i + 1 < rows.length; i++) {
    for (let k = 0; k < steps; k++) {
      const a = i * steps + k, c = i * steps + ((k + 1) % steps);
      index.push(a, a + steps, c, c, a + steps, c + steps);
    }
  }
  // Back and front faces: fans from the centre to the first and last rows.
  for (const [row, z] of [[0, -half], [rows.length - 1, half]] as const) {
    const centre = pos.length / 3;
    pos.push(0, 0, z);
    nor.push(0, 0, Math.sign(z));
    for (let k = 0; k < steps; k++) index.push(centre, row * steps + k, row * steps + ((k + 1) % steps));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(index);
  orient(g);
  const core = new THREE.Color('#dc4206'), ring = new THREE.Color('#e5520a'), petal = new THREE.Color('#f06e16'), c = new THREE.Color();
  return paint(g, (p) => {
    const f = Math.hypot(p.x, p.y) / radius;
    return f < 0.3 ? c.copy(core) : f < 0.4 ? c.lerpColors(core, ring, (f - 0.3) / 0.1) : c.lerpColors(ring, petal, clamp01((f - 0.4) / 0.3));
  });
}

/** Tomato half: glossy skin dome behind (-z), juicy cut face toward +z. */
function tomatoHalf(radius: number, d: DetailSpec): { skin: THREE.BufferGeometry; face: THREE.BufferGeometry } {
  const skin = new THREE.SphereGeometry(radius, Math.round(d.sphere[0] * 0.5), Math.round(d.sphere[1] * 0.4), 0, Math.PI * 2, 0, Math.PI / 2).rotateX(-Math.PI / 2);
  skin.deleteAttribute('uv');
  const face = new THREE.CircleGeometry(radius, Math.round(d.sphere[0] * 0.5));
  face.deleteAttribute('uv');
  const wall = new THREE.Color('#cc1e1e'), flesh = new THREE.Color('#e03a34'), heart = new THREE.Color('#ee7a6c'), c = new THREE.Color();
  paint(face, (p) => {
    const f = Math.hypot(p.x, p.y) / radius;
    return f > 0.75 ? c.copy(wall) : f > 0.3 ? c.lerpColors(heart, flesh, (f - 0.3) / 0.45) : c.copy(heart);
  });
  return { skin: solid(skin, '#c4101a'), face };
}

/** Lemon slice standing on its rim and leaning back by `tilt`, its lowest point at (x, FLOOR, z). */
function lemonSlice(b: Builder, x: number, z: number, radius: number, tilt: number, yaw: number, d: DetailSpec): void {
  const thick = 0.013;
  const g = new THREE.CylinderGeometry(radius, radius, thick, d.extras ? 36 : 16, 1);
  const nor = g.getAttribute('normal');
  const uv = g.getAttribute('uv');
  // The rind on the side samples the texture's outer ring; the caps keep their round mapping onto the slice face.
  for (let i = 0; i < uv.count; i++) if (Math.abs(nor.getY(i)) < 0.5) uv.setXY(i, 0.5, 0.015);
  const cy = FLOOR + radius * Math.cos(tilt) + (thick / 2) * Math.sin(tilt);
  b.add(g, MAT.lemon(), [x, cy, z - radius * Math.sin(tilt)], [Math.PI / 2 - tilt, yaw, 0]);
}

// --- Recipe --------------------------------------------------------------------------------------------------------

function leftTub(b: Builder, d: DetailSpec): void {
  const food = MAT.food(), lettuce = MAT.lettuce();
  const mound = lettuceMound(d);
  const moundAt = MOUND.at;
  b.add(mound, lettuce, moundAt);
  const probe = new THREE.Mesh(mound);
  const caster = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  /** Height of the lettuce under (x, z), where a mushroom foot rests. */
  const rest = (x: number, z: number): number => {
    caster.set(new THREE.Vector3(x - moundAt[0], 1, z - moundAt[2]), down);
    const hit = caster.intersectObject(probe, false)[0];
    if (!hit) throw new Error(`takeout-box: mushroom foot (${x}, ${z}) is off the lettuce`);
    return FLOOR + hit.point.y;
  };
  const pale: MushroomTone = { top: '#b88a7a', rim: '#74463a' };
  const dark: MushroomTone = { top: '#5c140a', rim: '#3c0a04' };
  const shiitake: readonly [number, number, number, number, MushroomTone, V3][] = [
    [-0.275, -0.13, 0.05, 0.06, pale, [0.3, 0, 0.2]],
    [-0.25, -0.04, 0.048, 0.05, pale, [0.6, 0, 0.3]],
    [-0.2, -0.15, 0.045, 0.058, dark, [0.35, 0, -0.35]],
  ];
  for (const [x, z, cap, stem, tone, rot] of shiitake) b.add(mushroom(cap, stem, tone, d), food, [x, rest(x, z) - 0.008, z], rot);
  const tamagoSize = { w: 0.184, h: 0.135, d: 0.12 };
  b.add(new RoundedBoxGeometry(tamagoSize.w, tamagoSize.h, tamagoSize.d, d.extras ? 3 : 1, 0.032), MAT.tamago(), [-0.25, FLOOR + tamagoSize.h / 2, 0.12], [0, 0.04, 0]);
  // The carrot flower reclines on the tamagoyaki, a petal down, its top resting on the front mushroom's cap.
  const flower = carrotFlower(0.08, 0.022, d);
  b.add(flower, food, [0, 0, 0], [0, 0, 0], [1, 1, 1], standing(b, flower, -0.25, 0.05, [-1.05, 0.05, Math.PI / 5], FLOOR + tamagoSize.h));
}

function rightTub(b: Builder, d: DetailSpec): void {
  const lettuce = MAT.lettuce();
  for (const [width, height, seed, x, z, rot] of [[0.14, 0.25, 1, -0.025, -0.11, [-0.12, 0.12, 0.04]], [0.15, 0.27, 2, 0.26, -0.07, [-0.14, -0.35, 0.04]], [0.17, 0.24, 3, 0.12, -0.15, [-0.16, 0.1, 0]]] as const) {
    const leaf = lettuceLeaf(width, height, seed, d);
    b.add(leaf, lettuce, [0, 0, 0], [0, 0, 0], [1, 1, 1], standing(b, leaf, x, z, [...rot]));
  }
  const tomato = tomatoHalf(0.041, d);
  const tomatoAt: V3 = [-0.06, 0.285, -0.062];
  const tomatoRot: V3 = [-0.45, 0.25, 0.3];
  b.add(tomato.skin, MAT.gloss(), tomatoAt, tomatoRot);
  b.add(tomato.face, MAT.food(), tomatoAt, tomatoRot);
  shrimp(b, d);
  onigiri(b, d);
  lemonSlice(b, -0.012, 0.11, 0.072, 0.45, -0.12, d);
  lemonSlice(b, 0.06, 0.19, 0.078, 0.52, 0.16, d);
}

export const takeoutBox: Recipe = (b) => {
  const d = DETAIL[b.detail];
  bentoTray(b);
  leftTub(b, d);
  rightTub(b, d);
  bentoLid(b, TAKEOUT_LID_TOP, MAT.lid(), clearLidTint);
};
