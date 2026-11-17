import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { TessellateModifier } from 'three/examples/jsm/modifiers/TessellateModifier.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Builder, FoodDetail, Recipe, canvasTexture, clipBelow, glaze, noShadow, noise3, std } from '../food-core';

/**
 * Uramaki card: tall inside-out rolls with a lumpy cream rice coat. The cut top shows a two-ring nori spiral around
 * tuna, striped salmon, avocado and a golden centre piece. Each roll has squeezed "> <" eyes, an open grin with an
 * orange tongue and blushing cheeks, and the rolls stand on a slatted wooden geta.
 * Variant = uramaki icons on the card (3-5); each icon is one roll on the board.
 */

type UramakiCount = 3 | 4 | 5;

interface RollSpot {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
}

interface UramakiLayout {
  readonly scale: number;
  readonly spots: readonly RollSpot[];
}

type Point2 = readonly [number, number];

/** Unit roll, before the layout scale. Height is 1.5 times the radius, as on the card. */
const ROLL_R = 0.2;
const ROLL_H = 0.3;
const FOOT_ROUND = 0.014;
const TOP_ROUND = 0.02;
const BARREL = 0.004;
const LUMP = 0.007;
const FILL_R = 0.125;
const HOLE_R = FILL_R - 0.006;
const NORI_W = 0.014;
const NORI_OUT = 0.168;
const NORI_IN = FILL_R + NORI_W / 2 + 0.001;
const NORI_RISE = 0.0025;
const RICE_TILE = 0.2;

/** The face sits on a smooth window of the rice coat (no lumps), so the decals lie flush. */
const FACE_HALF_ANGLE = 1.12;
const FACE_Y0 = 0.062;
const FACE_Y1 = 0.258;

/** Geta board: two legs along z, two round rails along x, a slab, a raised frame and slats. */
const BOARD_W = 0.92;
const BOARD_D = 0.72;
const FRAME = 0.035;
const FRAME_H = 0.014;
const LEG_R = 0.03;
const LEG_X = 0.25;
const LEG_LEN = 0.78;
const RAIL_R = 0.024;
const RAIL_Y = 0.078;
const RAIL_Z = 0.345;
const RAIL_LEN = 0.98;
const SLAB_Y = 0.092;
const SLAB_T = 0.026;
const SLAT_T = 0.008;
const SLATS = 10;
const BOARD_TOP = SLAB_Y + SLAB_T + SLAT_T;

/**
 * Every scaled roll, including barrel and lumps, stays inside the raised frame (inner half extents 0.425 by 0.325)
 * with at least 0.009 between rolls. Back rolls stand in the gaps or turn outward so their faces peek past the front.
 */
const LAYOUTS: Readonly<Record<UramakiCount, UramakiLayout>> = {
  3: { scale: 0.85, spots: [{ x: 0, z: 0.145, yaw: 0 }, { x: -0.238, z: -0.145, yaw: -0.35 }, { x: 0.238, z: -0.145, yaw: 0.35 }] },
  4: {
    scale: 0.775,
    spots: [{ x: -0.17, z: 0.16, yaw: 0.08 }, { x: 0.17, z: 0.16, yaw: -0.08 }, { x: -0.26, z: -0.16, yaw: -0.5 }, { x: 0.26, z: -0.16, yaw: 0.5 }],
  },
  5: {
    scale: 0.65,
    spots: [
      { x: -0.1425, z: 0.18, yaw: 0.06 }, { x: 0.1425, z: 0.18, yaw: -0.06 },
      { x: -0.285, z: -0.18, yaw: -0.3 }, { x: 0, z: -0.18, yaw: 0 }, { x: 0.285, z: -0.18, yaw: 0.3 },
    ],
  },
};

const uramakiCount = (variant: number | undefined): UramakiCount => (variant === 5 ? 5 : variant === 4 ? 4 : 3);

/**
 * Tessellation per detail level. Decal edges stay short enough that a bent chord never dips below the rice.
 * `fine` adds the sub-pixel-at-distance extras: cheek ticks and glints, the mouth outline, salmon stripes and bevels.
 */
interface DetailSpec {
  readonly riceSegments: number;
  readonly footSteps: number;
  readonly sideRings: number;
  readonly roundSteps: number;
  readonly topRings: number;
  readonly noriSamples: number;
  readonly curveSegments: number;
  readonly decalEdge: number;
  readonly decalCurve: number;
  readonly logSegments: number;
  readonly fine: boolean;
}

const DETAIL: Readonly<Record<FoodDetail, DetailSpec>> = {
  high: {
    riceSegments: 64, footSteps: 4, sideRings: 12, roundSteps: 6, topRings: 4, noriSamples: 110, curveSegments: 8,
    decalEdge: 0.025, decalCurve: 10, logSegments: 24, fine: true,
  },
  low: {
    riceSegments: 32, footSteps: 2, sideRings: 4, roundSteps: 2, topRings: 2, noriSamples: 40, curveSegments: 4,
    decalEdge: 0.035, decalCurve: 5, logSegments: 12, fine: false,
  },
};

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const seeded = (seed: number): (() => number) => {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
};

/** Tileable rice grains: a colour map and a matching height map for the bump. */
function paintRice(ctx: CanvasRenderingContext2D, w: number, h: number, bump: boolean): void {
  ctx.fillStyle = bump ? '#505050' : '#ece5c9';
  ctx.fillRect(0, 0, w, h);
  const rand = seeded(23);
  for (let i = 0; i < 150; i++) {
    const x = rand() * w, y = rand() * h, len = 26 + rand() * 16, wid = 11 + rand() * 6, rot = rand() * Math.PI, tone = rand();
    for (const ox of [-w, 0, w]) {
      for (const oy of [-h, 0, h]) {
        const cx = x + ox, cy = y + oy;
        if (cx < -len || cx > w + len || cy < -len || cy > h + len) continue;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);
        const g = ctx.createRadialGradient(-len * 0.2, -wid * 0.3, 1, 0, 0, len);
        if (bump) {
          g.addColorStop(0, '#ffffff');
          g.addColorStop(0.6, '#b0b0b0');
          g.addColorStop(1, '#505050');
        } else {
          g.addColorStop(0, tone > 0.5 ? '#fffdf1' : '#fcf9ea');
          g.addColorStop(0.6, '#f4eed8');
          g.addColorStop(1, '#e2dabd');
        }
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(0, 0, len, wid, 0, 0, Math.PI * 2);
        ctx.fill();
        if (!bump) {
          ctx.strokeStyle = 'rgba(176, 164, 128, 0.18)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }
}

/** Tileable wood grain running along u; the piece colour comes from vertex colours. */
const woodTexture = (): THREE.Texture =>
  canvasTexture('tex:uramaki-wood', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f7ede1';
    ctx.fillRect(0, 0, w, h);
    const rand = seeded(61);
    for (let i = 0; i < 48; i++) {
      ctx.strokeStyle = ['#e2c9ad', '#fffaf3', '#d6b996'][Math.floor(rand() * 3)] ?? '#e2c9ad';
      ctx.globalAlpha = 0.35 + rand() * 0.45;
      ctx.lineWidth = 0.8 + rand() * 2.4;
      const y = rand() * h, amp = 1 + rand() * 3, phase = rand() * Math.PI * 2, waves = 1 + Math.floor(rand() * 3);
      ctx.beginPath();
      for (let x = 0; x <= w; x += 8) {
        const yy = y + Math.sin((x / w) * Math.PI * 2 * waves + phase) * amp;
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });

const mat = {
  rice: () =>
    std('uramaki-rice', '#ffffff', 0.8, {
      map: canvasTexture('tex:uramaki-rice', 512, 512, (ctx, w, h) => paintRice(ctx, w, h, false)),
      bumpMap: canvasTexture('tex:uramaki-rice-bump', 512, 512, (ctx, w, h) => paintRice(ctx, w, h, true), false),
      bumpScale: 0.3,
      vertexColors: true,
      emissive: '#1e1a12',
      emissiveIntensity: 0.28,
    }),
  nori: () => std('uramaki-nori', '#1f1a26', 0.5),
  filling: () => glaze('uramaki-filling', '#ffffff', { vertexColors: true, roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.3 }),
  face: () => noShadow(std('uramaki-face', '#ffffff', 0.55, { vertexColors: true })),
  wood: () => std('uramaki-wood', '#ffffff', 0.62, { map: woodTexture(), vertexColors: true }),
} as const;

const merge = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('uramaki: pieces with mismatched attributes cannot merge');
  return merged;
};

/** Vertex colour from a position function, so pieces can share one vertex-coloured material and draw. */
function paintBy(geometry: THREE.BufferGeometry, color: (p: THREE.Vector3, n: THREE.Vector3) => THREE.Color): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    if (nor) n.fromBufferAttribute(nor, i);
    color(p, n).toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

const tint = (geometry: THREE.BufferGeometry, hex: THREE.ColorRepresentation): THREE.BufferGeometry => {
  const color = new THREE.Color(hex);
  return paintBy(geometry, () => color);
};

/** Lathe whose seam faces away from the viewer (-z), so texture and normal seams stay hidden. */
const backSeamLathe = (profile: readonly Point2[], segments: number): THREE.LatheGeometry =>
  new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments, Math.PI, Math.PI * 2);

/* ------------------------------------------------------------------------------------------------
 * Rice coat
 * ---------------------------------------------------------------------------------------------- */

const sideRadius = (y: number): number => ROLL_R + BARREL * Math.sin((Math.PI * y) / ROLL_H);

/** Bottom fillet, barrel side, rounded top edge, flat cut top, then a short wall down into the filling hole. */
function riceProfile({ footSteps, sideRings, roundSteps, topRings }: DetailSpec): Point2[] {
  const out: Point2[] = [[0, 0]];
  const footX = sideRadius(FOOT_ROUND) - FOOT_ROUND;
  for (let i = 0; i <= footSteps; i++) {
    const a = -Math.PI / 2 + (i / footSteps) * (Math.PI / 2);
    out.push([footX + FOOT_ROUND * Math.cos(a), FOOT_ROUND + FOOT_ROUND * Math.sin(a)]);
  }
  const sideTop = ROLL_H - TOP_ROUND;
  for (let i = 1; i < sideRings; i++) {
    const y = FOOT_ROUND + ((sideTop - FOOT_ROUND) * i) / sideRings;
    out.push([sideRadius(y), y]);
  }
  const topX = sideRadius(sideTop) - TOP_ROUND;
  for (let i = 0; i <= roundSteps; i++) {
    const a = (i / roundSteps) * (Math.PI / 2);
    out.push([topX + TOP_ROUND * Math.cos(a), sideTop + TOP_ROUND * Math.sin(a)]);
  }
  for (let i = 1; i <= topRings; i++) out.push([topX + ((HOLE_R - topX) * i) / topRings, ROLL_H]);
  out.push([HOLE_R, ROLL_H - 0.04]);
  return out;
}

/** 1 inside the face window, 0 outside, with a soft edge. */
function faceMask(angle: number, y: number): number {
  const across = 1 - smoothstep(FACE_HALF_ANGLE, FACE_HALF_ANGLE + 0.3, Math.abs(angle));
  const up = smoothstep(FACE_Y0 - 0.03, FACE_Y0, y) * (1 - smoothstep(FACE_Y1, FACE_Y1 + 0.03, y));
  return across * up;
}

/**
 * Rice coat with clumpy lumps (seeded per roll, so neighbours differ), arc-length UVs for a constant grain size,
 * and vertex shading: darker at the foot and in the hollows between clumps.
 */
function riceBody(detail: DetailSpec, seed: number): THREE.BufferGeometry {
  const profile = riceProfile(detail);
  const geometry = backSeamLathe(profile, detail.riceSegments);
  const lengths: number[] = [];
  profile.forEach(([r, y], i) => {
    const prev = profile[i - 1];
    lengths.push(prev ? (lengths[i - 1] ?? 0) + Math.hypot(r - prev[0], y - prev[1]) : 0);
  });
  const around = Math.round((Math.PI * 2 * ROLL_R) / RICE_TILE);
  const uv = geometry.getAttribute('uv');
  const pos = geometry.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const topFlat = sideRadius(ROLL_H - TOP_ROUND) - TOP_ROUND + 1e-4;
  const ox = seed * 7.3, oz = seed * 3.1;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, uv.getX(i) * around, (lengths[i % profile.length] ?? 0) / RICE_TILE);
    v.fromBufferAttribute(pos, i);
    const radius = Math.hypot(v.x, v.z);
    const n = (noise3(v.x * 22 + ox, v.y * 22, v.z * 22 + oz) - 0.5) * 0.8 + (noise3(v.x * 55 + oz, v.y * 55, v.z * 55 + ox) - 0.5) * 0.4;
    const cutTop = v.y >= ROLL_H - 1e-4 && radius <= topFlat;
    let shade = 1;
    if (cutTop) {
      // The sliced face stays flat so the nori line reads crisply; only the shading varies.
      shade = radius > FILL_R ? 1 + 0.12 * n : 0.8;
    } else if (v.y > ROLL_H * 0.5 && radius < FILL_R) {
      shade = 0.8;
    } else if (v.y > 1e-4) {
      const amp = LUMP * (1 - faceMask(Math.atan2(v.x, v.z), v.y));
      const k = (radius + amp * n) / radius;
      v.x *= k;
      v.z *= k;
      shade = 1 + 0.3 * n * (amp / LUMP);
    }
    shade *= 0.84 + 0.16 * smoothstep(0, 0.05, v.y);
    pos.setXYZ(i, v.x, v.y, v.z);
    colors[i * 3] = colors[i * 3 + 1] = colors[i * 3 + 2] = Math.min(1, shade);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/* ------------------------------------------------------------------------------------------------
 * Cut top: nori spiral and filling
 * ---------------------------------------------------------------------------------------------- */

/** Quad strip between two matching polylines, wound a[k], b[k], a[k + 1], so the caller's argument order picks the front side. */
function strip(a: readonly THREE.Vector3[], b: readonly THREE.Vector3[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const index: number[] = [];
  a.forEach((p, k) => {
    const q = b[k] ?? p;
    positions.push(p.x, p.y, p.z, q.x, q.y, q.z);
    if (k === 0) return;
    const i = (k - 1) * 2;
    index.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

function quad(p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3): THREE.BufferGeometry {
  return strip([p0, p3], [p1, p2]);
}

/**
 * Card nori: an outer ring and an inner ring hugging the filling, joined by one crossing at the right back.
 * A thin ribbon whose top stands just proud of the cut rice; its walls sink into the rice.
 */
function noriSpiral(samples: number): THREE.BufferGeometry {
  const total = Math.PI * 2 * 1.9;
  const cross = Math.PI * 2 * 0.95;
  const span = 0.9;
  /** Top-view angle of the crossing: right back, where the card's two rings meet. */
  const crossAngle = 1.95;
  const start = crossAngle - cross;
  const top = ROLL_H + NORI_RISE, bottom = ROLL_H - 0.02;
  const centre = (s: number): THREE.Vector2 => {
    const r = THREE.MathUtils.lerp(NORI_OUT, NORI_IN, smoothstep(cross - span / 2, cross + span / 2, s));
    const a = start + s;
    return new THREE.Vector2(r * Math.sin(a), r * Math.cos(a));
  };
  const inTop: THREE.Vector3[] = [], outTop: THREE.Vector3[] = [], inLow: THREE.Vector3[] = [], outLow: THREE.Vector3[] = [];
  for (let k = 0; k <= samples; k++) {
    const s = (k / samples) * total;
    const c = centre(s);
    const tangent = centre(Math.min(total, s + 1e-3)).sub(centre(Math.max(0, s - 1e-3))).normalize();
    const outward = new THREE.Vector2(-tangent.y, tangent.x).multiplyScalar(NORI_W / 2);
    const i = c.clone().sub(outward), o = c.clone().add(outward);
    inTop.push(new THREE.Vector3(i.x, top, i.y));
    outTop.push(new THREE.Vector3(o.x, top, o.y));
    inLow.push(new THREE.Vector3(i.x, bottom, i.y));
    outLow.push(new THREE.Vector3(o.x, bottom, o.y));
  }
  const first = 0, last = samples;
  const at = (list: THREE.Vector3[], k: number): THREE.Vector3 => list[k] ?? new THREE.Vector3();
  // Top faces up, outer wall faces out, inner wall faces the filling.
  return merge([
    strip(inTop, outTop),
    strip(outTop, outLow),
    strip(inLow, inTop),
    quad(at(inTop, first), at(inLow, first), at(outLow, first), at(outTop, first)),
    quad(at(inTop, last), at(outTop, last), at(outLow, last), at(inLow, last)),
  ]);
}

/** Shape-space angle for a top-view angle measured from +z (front) toward +x (right), after rotateX(-pi/2). */
const shapeAngle = (alpha: number): number => alpha - Math.PI / 2;

const deg = (d: number): number => (d * Math.PI) / 180;

function sector(from: number, to: number, inner: number, outer: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outer, shapeAngle(from), shapeAngle(to), false);
  if (inner > 0) shape.absarc(0, 0, inner, shapeAngle(to), shapeAngle(from), true);
  else shape.lineTo(0, 0);
  shape.closePath();
  return shape;
}

/** Extrude a top-view shape between two heights with a soft bevel that keeps the outline in place. */
function slab(shape: THREE.Shape, bottom: number, top: number, softness: number, { curveSegments, fine }: DetailSpec): THREE.BufferGeometry {
  const bevel = fine ? softness : 0;
  const depth = Math.max(1e-4, top - bottom - bevel * 2);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments,
  });
  return geometry.rotateX(-Math.PI / 2).translate(0, bottom + bevel, 0);
}

/** Lighter top, deeper sides, so each piece reads as a rounded chunk. */
const twoTone = (geometry: THREE.BufferGeometry, top: number, upper: string, lower: string): THREE.BufferGeometry => {
  const a = new THREE.Color(lower), b = new THREE.Color(upper), c = new THREE.Color();
  return paintBy(geometry, (p) => c.copy(a).lerp(b, smoothstep(top - 0.01, top, p.y)));
};

/** Card filling: tuna at the back, striped salmon on the right, avocado with its skin front left, a golden piece in front. */
function filling(detail: DetailSpec): THREE.BufferGeometry {
  const r = FILL_R - 0.0015, skin = 0.012, base = ROLL_H - 0.04, h = ROLL_H;
  const tunaTop = h + 0.01, salmonTop = h + 0.014, avocadoTop = h + 0.018, goldTop = h + 0.025;
  const parts = [
    twoTone(slab(sector(deg(115), deg(255), 0, r), base, tunaTop, 0.003, detail), tunaTop, '#ef6b92', '#c9426b'),
    twoTone(slab(sector(deg(-10), deg(115), 0, r), base, salmonTop, 0.003, detail), salmonTop, '#f98b46', '#dc5f28'),
    twoTone(slab(sector(deg(-105), deg(-10), 0, r - skin), base, avocadoTop, 0.003, detail), avocadoTop, '#dcec6e', '#b3cc48'),
    twoTone(slab(sector(deg(-105), deg(-10), r - skin, r), base, avocadoTop - 0.001, 0.002, detail), avocadoTop, '#5a9a30', '#3f7a22'),
  ];
  for (const radius of detail.fine ? [0.062, 0.086, 0.108] : []) {
    parts.push(tint(slab(sector(deg(18), deg(100), radius - 0.002, radius + 0.002), h + 0.006, salmonTop + 0.0008, 0, detail), '#ffe2cc'));
  }
  const oval = new THREE.Shape();
  oval.absellipse(0.03, -0.062, 0.036, 0.025, 0, Math.PI * 2, false, 0);
  parts.push(twoTone(slab(oval, h - 0.005, goldTop, 0.008, detail), goldTop, '#ffc63f', '#f0981a'));
  return merge(parts);
}

/* ------------------------------------------------------------------------------------------------
 * Face decals, drawn flat in (arc length, height) and bent onto the rice coat
 * ---------------------------------------------------------------------------------------------- */

interface DecalSpec {
  readonly shape: THREE.Shape;
  /** Arc position of the shape origin from the front centre line, and its height on the roll. */
  readonly x: number;
  readonly y: number;
  readonly lift: number;
  readonly color: (x: number, y: number) => THREE.Color;
}

function decal(spec: DecalSpec, { decalEdge, decalCurve }: DetailSpec): THREE.BufferGeometry {
  const flat = new THREE.ShapeGeometry(spec.shape, decalCurve);
  const fine = new TessellateModifier(decalEdge, 6).modify(flat);
  flat.dispose();
  fine.deleteAttribute('uv');
  const pos = fine.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const normals = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i), ly = pos.getY(i);
    spec.color(lx, ly).toArray(colors, i * 3);
    const angle = (lx + spec.x) / ROLL_R;
    const y = ly + spec.y;
    const radius = sideRadius(y) + spec.lift;
    pos.setXYZ(i, Math.sin(angle) * radius, y, Math.cos(angle) * radius);
    normals.set([Math.sin(angle), 0, Math.cos(angle)], i * 3);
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

/** Brush stroke along a polyline, full width in the middle and tapering to points. */
function taperedStroke(points: readonly Point2[], width: number): THREE.Shape {
  const left: THREE.Vector2[] = [], right: THREE.Vector2[] = [];
  points.forEach(([x, y], i) => {
    const prev = points[Math.max(0, i - 1)] ?? [x, y];
    const next = points[Math.min(points.length - 1, i + 1)] ?? [x, y];
    const t = new THREE.Vector2(next[0] - prev[0], next[1] - prev[1]).normalize();
    const half = (width / 2) * Math.pow(Math.max(0.12, Math.sin((Math.PI * i) / (points.length - 1))), 0.6);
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

/** Open grin: straight top edge, gently tapering sides, round bottom. Origin at the top centre. */
function mouthShape(halfWidth: number, height: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(-halfWidth, 0);
  shape.lineTo(halfWidth, 0);
  shape.bezierCurveTo(halfWidth, -height * 0.55, halfWidth * 0.72, -height, 0, -height);
  shape.bezierCurveTo(-halfWidth * 0.72, -height, -halfWidth, -height * 0.55, -halfWidth, 0);
  return shape;
}

const MOUTH_W = 0.087;
const MOUTH_H = 0.082;
const MOUTH_TOP = 0.159;
const EYE_X = 0.118;
const EYE_Y = 0.181;
const CHEEK_X = 0.16;
const CHEEK_Y = 0.116;

/** The card face: "> <" squeezed eyes under smile-arc brows, an open grin, blush with three ticks and a white glint. */
function faceGeometry(detail: DetailSpec): THREE.BufferGeometry {
  const solid = (hex: string): (() => THREE.Color) => {
    const c = new THREE.Color(hex);
    return () => c;
  };
  const vertical = (topHex: string, bottomHex: string, top: number, bottom: number): ((x: number, y: number) => THREE.Color) => {
    const a = new THREE.Color(topHex), b = new THREE.Color(bottomHex), c = new THREE.Color();
    return (_x, y) => c.copy(b).lerp(a, smoothstep(bottom, top, y));
  };
  const ink = solid('#6a1a10');
  const tick = solid('#85202e');
  const blushCore = new THREE.Color('#ec7c97'), riceTone = new THREE.Color('#efe8d0'), blushMix = new THREE.Color();
  const blushRx = 0.056, blushRy = 0.031;
  const blush = (x: number, y: number): THREE.Color => blushMix.copy(blushCore).lerp(riceTone, smoothstep(0.4, 1, Math.hypot(x / blushRx, y / blushRy)));
  const eyeW = 0.088, eyeH = 0.063, eyeStroke = 0.0135;
  const browW = 0.056;
  /** Smile arc, its inner end (toward the nose) slightly higher. */
  const brow = (inward: number): Point2[] =>
    Array.from({ length: 9 }, (_, i) => {
      const t = i / 8 - 0.5;
      return [t * browW, -0.007 * (1 - 4 * t * t) + t * inward * 0.011];
    });
  const specs: DecalSpec[] = [];
  for (const side of [-1, 1]) {
    const apex: Point2 = [(-side * eyeW) / 2, 0];
    const outerTop: Point2 = [(side * eyeW) / 2, eyeH / 2];
    const outerBottom: Point2 = [(side * eyeW) / 2, -eyeH / 2];
    specs.push(
      { shape: ellipse(blushRx, blushRy), x: side * CHEEK_X, y: CHEEK_Y, lift: 0.001, color: blush },
      { shape: capsule(outerTop, apex, eyeStroke), x: side * EYE_X, y: EYE_Y, lift: 0.0016, color: ink },
      { shape: capsule(apex, outerBottom, eyeStroke), x: side * EYE_X, y: EYE_Y, lift: 0.0016, color: ink },
      { shape: taperedStroke(brow(-side), 0.0075), x: side * 0.1, y: 0.247, lift: 0.0016, color: ink },
    );
    if (!detail.fine) continue;
    specs.push(
      ...[-0.017, 0, 0.017].map((dx): DecalSpec => ({
        shape: capsule([-0.0012, -0.0075], [0.0012, 0.0075], 0.0048), x: side * CHEEK_X + dx, y: CHEEK_Y - 0.002, lift: 0.002, color: tick,
      })),
      { shape: ellipse(0.0085, 0.0085), x: side * 0.196, y: 0.139, lift: 0.002, color: solid('#fffdf6') },
    );
  }
  const w = MOUTH_W / 2, h = MOUTH_H;
  const mouth = mouthShape(w, h);
  const tongue = new THREE.Shape(clipBelow(mouth.getPoints(24), -h * 0.47).map((p) => new THREE.Vector2(p.x * 0.94, p.y + 0.0015)));
  if (detail.fine) specs.push({ shape: mouthShape(w + 0.003, h + 0.005), x: 0, y: MOUTH_TOP + 0.0025, lift: 0.0012, color: solid('#6e1010') });
  specs.push(
    { shape: mouth, x: 0, y: MOUTH_TOP, lift: 0.0022, color: vertical('#a2000f', '#d81822', 0, -h * 0.5) },
    { shape: tongue, x: 0, y: MOUTH_TOP, lift: 0.0032, color: vertical('#ff9a1c', '#ff6a00', -h * 0.47, -h) },
  );
  return merge(specs.map((spec) => decal(spec, detail)));
}

/* ------------------------------------------------------------------------------------------------
 * Geta board
 * ---------------------------------------------------------------------------------------------- */

/** Round log along +y with softened end edges; lighter end grain; UVs swapped so the grain runs along the log. */
function log(radius: number, length: number, segments: number, side: string, end: string): THREE.BufferGeometry {
  const e = 0.006, hl = length / 2;
  const geometry = new THREE.LatheGeometry(
    [[0, -hl], [radius - e, -hl], [radius, -hl + e], [radius, hl - e], [radius - e, hl], [0, hl]].map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  );
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * 3, uv.getX(i));
  const sideColor = new THREE.Color(side), endColor = new THREE.Color(end), c = new THREE.Color();
  return paintBy(geometry, (_p, n) => c.copy(sideColor).lerp(endColor, smoothstep(0.5, 0.9, Math.abs(n.y))));
}

function board(b: Builder, detail: DetailSpec): void {
  const wood = mat.wood();
  const box = (w: number, h: number, d: number, radius: number, hex: string): THREE.BufferGeometry =>
    tint(detail.fine ? new RoundedBoxGeometry(w, h, d, 1, radius) : new THREE.BoxGeometry(w, h, d), hex);
  const leg = log(LEG_R, LEG_LEN, detail.logSegments, '#c27c45', '#e4ab78').rotateX(Math.PI / 2);
  for (const x of [-LEG_X, LEG_X]) b.add(leg, wood, [x, LEG_R, 0]);
  const rail = log(RAIL_R, RAIL_LEN, detail.logSegments, '#cd8850', '#e8b07c').rotateZ(Math.PI / 2);
  for (const z of [-RAIL_Z, RAIL_Z]) b.add(rail, wood, [0, RAIL_Y, z]);
  b.add(box(BOARD_W, SLAB_T, BOARD_D, 0.007, '#a9653a'), wood, [0, SLAB_Y + SLAB_T / 2, 0]);
  const frameY = SLAB_Y + SLAB_T + FRAME_H / 2;
  const across = box(BOARD_W, FRAME_H, FRAME, 0.004, '#d99b63');
  for (const z of [-1, 1]) b.add(across, wood, [0, frameY, z * (BOARD_D / 2 - FRAME / 2)]);
  const along = box(FRAME, FRAME_H, BOARD_D - FRAME * 2, 0.004, '#d99b63');
  for (const x of [-1, 1]) b.add(along, wood, [x * (BOARD_W / 2 - FRAME / 2), frameY, 0]);
  const innerD = BOARD_D - FRAME * 2;
  const pitch = innerD / SLATS;
  const slat = box(BOARD_W - FRAME * 2 - 0.004, SLAT_T, pitch - 0.012, 0.0028, '#e3a872');
  for (let i = 0; i < SLATS; i++) b.add(slat, wood, [0, SLAB_Y + SLAB_T + SLAT_T / 2, -innerD / 2 + pitch * (i + 0.5)]);
}

export const uramaki: Recipe = (b, variant) => {
  const count = uramakiCount(variant);
  const layout = LAYOUTS[count];
  const detail = DETAIL[b.detail];
  board(b, detail);
  const nori = noriSpiral(detail.noriSamples);
  const centre = filling(detail);
  const face = faceGeometry(detail);
  layout.spots.forEach((spot, i) => {
    const roll = b.group([spot.x, BOARD_TOP, spot.z], [0, spot.yaw, 0], layout.scale);
    b.add(riceBody(detail, count * 10 + i), mat.rice(), [0, 0, 0], [0, 0, 0], [1, 1, 1], roll);
    b.add(nori, mat.nori(), [0, 0, 0], [0, 0, 0], [1, 1, 1], roll);
    b.add(centre, mat.filling(), [0, 0, 0], [0, 0, 0], [1, 1, 1], roll);
    b.add(face, mat.face(), [0, 0, 0], [0, 0, 0], [1, 1, 1], roll);
  });
};
