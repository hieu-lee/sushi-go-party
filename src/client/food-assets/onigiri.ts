/**
 * Onigiri card: a soft rice block under a nori sheet. The sheet covers the top, folds over the top edges, runs down
 * the front-right edge as a narrowing strip and lies flat under the rice, peeking out at the front left. The rice
 * wears a happy face (closed arch eyes, a smile line over a little red tongue, pink cheeks with three dots and a
 * white glint). A sleepy yellow takuan slice stands at its right, and both sit on a slatted bamboo mat.
 * Variant = index into ONIGIRI_SHAPES. The card art shows the rectangle; the circle, triangle and square reuse its
 * nori, face, takuan and mat, so each shape reads as the same character.
 */
import * as THREE from 'three';
import { ONIGIRI_SHAPES } from '../../game/catalog';
import { Builder, FoodDetail, Recipe, canvasTexture, glaze, noShadow, roundedPolygon, std } from '../food-core';

type OnigiriShape = (typeof ONIGIRI_SHAPES)[number];

type Point2 = readonly [number, number];

/** Front silhouette of the rice before the edge rounding; the rounded silhouette is EDGE larger on every side. */
type Profile =
  | { readonly kind: 'circle'; readonly radius: number; readonly flat: number }
  | { readonly kind: 'polygon'; readonly points: readonly Point2[]; readonly corner: number };

interface ShapeSpec {
  readonly profile: Profile;
  readonly depth: number;
  /** Rounded-silhouette points higher than this above the base carry the nori cap. */
  readonly capFrom: number;
  /** Face centre height above the base, and face width. */
  readonly faceY: number;
  readonly faceW: number;
}

const SHAPES: Readonly<Record<OnigiriShape, ShapeSpec>> = {
  circle: { profile: { kind: 'circle', radius: 0.22, flat: 0.026 }, depth: 0.3, capFrom: 0.37, faceY: 0.225, faceW: 0.4 },
  triangle: { profile: { kind: 'polygon', points: [[0, 0.47], [-0.255, 0], [0.255, 0]], corner: 0.085 }, depth: 0.3, capFrom: 0.33, faceY: 0.13, faceW: 0.33 },
  square: { profile: { kind: 'polygon', points: [[-0.18, 0], [0.18, 0], [0.18, 0.36], [-0.18, 0.36]], corner: 0.06 }, depth: 0.36, capFrom: 0.39, faceY: 0.2, faceW: 0.4 },
  rectangle: { profile: { kind: 'polygon', points: [[-0.245, 0], [0.245, 0], [0.245, 0.235], [-0.245, 0.235]], corner: 0.05 }, depth: 0.42, capFrom: 0.265, faceY: 0.135, faceW: 0.46 },
};

/** Unknown or missing variants fall back to the first shape. */
const shapeOf = (variant: number | undefined): OnigiriShape => ONIGIRI_SHAPES.find((_, i) => i === variant) ?? ONIGIRI_SHAPES[0];

/** Bamboo mat: slats run along x, two binding strings run along z near the ends. */
const MAT_W = 0.88;
const MAT_TOP = 0.024;
const SLATS = 7;
const SLAT_W = 0.064;
const SLAT_GAP = 0.008;
const MAT_D = SLATS * SLAT_W + (SLATS - 1) * SLAT_GAP;
const STRING_X = 0.37;
const STRING_R = 0.0045;

const slatZ = (k: number): number => -MAT_D / 2 + SLAT_W / 2 + k * (SLAT_W + SLAT_GAP);

/** Nori sheet under the rice; the rice base sits just above it. */
const SHEET_Y = MAT_TOP + 0.0015;
const BASE = SHEET_Y + 0.001;

/** Rice body: rounded edges, a slight pillow on the front and back, and soft clumps. */
const EDGE = 0.045;
const BULGE = 0.012;
const RICE_TILE = 0.26;

/** Nori cap and front-right fold. */
const NORI_TILE = 0.3;
const NORI_LIFT = 0.0045;
const NORI_SINK = 0.0015;
const CAP_MARGIN = 0.04;
const FOLD_HALF = 0.045;
const NORI_WOBBLE = 0.007;

/** Face decals lie this far above the rice; the nori lies higher, so it always covers them. */
const FACE_LIFT = 0.0022;

/** Takuan slice: stands right of the rice, turned toward the front right (the card's camera), leaning back, face tilted. */
const TK_R = 0.106;
const TK_T = 0.034;
const TK_EDGE = 0.011;
const TK_YAW = 0.35;
const TK_TILT = -0.12;
const TK_SPIN = 0.42;
const TK_GAP = 0.008;
const TK_FACE_LIFT = 0.0012;

interface DetailSpec {
  /** Profile columns around the rice and rows across it. */
  readonly columns: number;
  readonly rings: number;
  readonly edgeRows: number;
  readonly rimRows: number;
  /** Clump displacement amplitude. */
  readonly lump: number;
  readonly decalCells: readonly [columns: number, rows: number];
  readonly takuanSegments: number;
  readonly slatCurve: number;
  readonly stringSegments: number;
}

const DETAIL: Readonly<Record<FoodDetail, DetailSpec>> = {
  high: { columns: 128, rings: 18, edgeRows: 6, rimRows: 8, lump: 0.0045, decalCells: [56, 28], takuanSegments: 48, slatCurve: 3, stringSegments: 64 },
  low: { columns: 56, rings: 6, edgeRows: 2, rimRows: 3, lump: 0, decalCells: [20, 10], takuanSegments: 20, slatCurve: 1, stringSegments: 14 },
};

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

const latticeHash = (x: number, y: number, z: number): number => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/**
 * Smooth value noise in [0, 1] on an integer lattice. The body samples it a few times per vertex, so it uses an
 * integer hash; the shared noise3 costs about ten times more per call.
 */
function valueNoise(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  const plane = (zz: number): number =>
    lerp(lerp(latticeHash(ix, iy, zz), latticeHash(ix + 1, iy, zz), ux), lerp(latticeHash(ix, iy + 1, zz), latticeHash(ix + 1, iy + 1, zz), ux), uy);
  return lerp(plane(iz), plane(iz + 1), uz);
}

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

/* ------------------------------------------------------------------------------------------------
 * Textures and materials (cache keys carry the dish name)
 * ---------------------------------------------------------------------------------------------- */

/** Tileable rice: soft clumps with faint outlines (as on the card) covered in grains. Same layout for colour and bump. */
function paintRice(ctx: CanvasRenderingContext2D, w: number, h: number, bump: boolean): void {
  ctx.fillStyle = bump ? '#606060' : '#f3eddc';
  ctx.fillRect(0, 0, w, h);
  const rand = seeded(71);
  const tiled = (x: number, y: number, reach: number, draw: (cx: number, cy: number) => void): void => {
    for (const ox of [-w, 0, w]) {
      for (const oy of [-h, 0, h]) {
        const cx = x + ox, cy = y + oy;
        if (cx > -reach && cx < w + reach && cy > -reach && cy < h + reach) draw(cx, cy);
      }
    }
  };
  for (let i = 0; i < 18; i++) {
    const x = rand() * w, y = rand() * h, r = 48 + rand() * 30, from = rand() * Math.PI * 2, span = Math.PI * (0.9 + rand());
    tiled(x, y, r, (cx, cy) => {
      const g = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.3, 2, cx, cy, r);
      g.addColorStop(0, bump ? '#d8d8d8' : '#fffdf7');
      g.addColorStop(0.75, bump ? '#9a9a9a' : '#f7f2e4');
      g.addColorStop(1, bump ? 'rgba(96,96,96,0)' : 'rgba(243,237,220,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = bump ? 'rgba(40,40,40,0.5)' : 'rgba(170,160,128,0.28)';
      ctx.lineWidth = bump ? 5 : 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.96, from, from + span);
      ctx.stroke();
    });
  }
  for (let i = 0; i < 300; i++) {
    const x = rand() * w, y = rand() * h, len = 11 + rand() * 6, wid = 4.5 + rand() * 2, rot = rand() * Math.PI, tone = rand();
    tiled(x, y, len, (cx, cy) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      const g = ctx.createRadialGradient(-len * 0.25, -wid * 0.3, 0.5, 0, 0, len);
      if (bump) {
        g.addColorStop(0, '#ffffff');
        g.addColorStop(1, '#8c8c8c');
      } else {
        g.addColorStop(0, tone > 0.5 ? '#fffefa' : '#fdfbf2');
        g.addColorStop(1, '#ebe4cf');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, len, wid, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = bump ? 'rgba(60,60,60,0.6)' : 'rgba(160,150,118,0.2)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    });
  }
}

const riceMap = (): THREE.Texture => canvasTexture('tex:onigiri-rice', 512, 512, (ctx, w, h) => paintRice(ctx, w, h, false));

const riceBump = (): THREE.Texture => canvasTexture('tex:onigiri-rice-bump', 512, 512, (ctx, w, h) => paintRice(ctx, w, h, true), false);

const noriMap = (): THREE.Texture =>
  canvasTexture('tex:onigiri-nori', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#0b110b';
    ctx.fillRect(0, 0, w, h);
    const rand = seeded(13);
    // Fibres: whole sine periods across the width and copies above and below, so the texture tiles.
    for (let i = 0; i < 70; i++) {
      const y = rand() * h, waves = 1 + Math.floor(rand() * 3);
      ctx.strokeStyle = rand() > 0.5 ? 'rgba(38,56,34,0.28)' : 'rgba(2,5,2,0.4)';
      ctx.lineWidth = 1 + rand() * 2;
      for (const oy of [-h, 0, h]) {
        ctx.beginPath();
        for (let x = 0; x <= w; x += 8) ctx.lineTo(x, y + oy + Math.sin((x / w) * Math.PI * 2 * waves + i) * 2.5);
        ctx.stroke();
      }
    }
    for (let i = 0; i < 700; i++) {
      ctx.fillStyle = ['#1c2a1b', '#070b07', '#2a3e26'][Math.floor(rand() * 3)] ?? '#101711';
      ctx.globalAlpha = 0.3 + rand() * 0.4;
      ctx.fillRect(rand() * w, rand() * h, 1 + rand() * 2.5, 1 + rand() * 1.5);
    }
    ctx.globalAlpha = 1;
  });

/** Tapered brush stroke through `pts` (canvas pixels); `width` gives the full width along the stroke. */
function brush(ctx: CanvasRenderingContext2D, pts: readonly Point2[], width: (t: number) => number): void {
  const left: Point2[] = [], right: Point2[] = [];
  const last = pts.length - 1;
  pts.forEach(([x, y], i) => {
    const [ax, ay] = pts[Math.max(0, i - 1)] ?? [x, y];
    const [bx, by] = pts[Math.min(last, i + 1)] ?? [x, y];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const half = width(i / last) / 2;
    left.push([x - ((by - ay) / len) * half, y + ((bx - ax) / len) * half]);
    right.push([x + ((by - ay) / len) * half, y - ((bx - ax) / len) * half]);
  });
  ctx.beginPath();
  left.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  for (let i = last; i >= 0; i--) {
    const [x, y] = right[i] ?? [0, 0];
    ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  for (const i of [0, last]) {
    const [x, y] = pts[i] ?? [0, 0];
    ctx.beginPath();
    ctx.arc(x, y, width(i / last) / 2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function softSpot(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, stops: readonly (readonly [number, string])[]): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, ry / rx);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  for (const [at, color] of stops) g.addColorStop(at, color);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

const INK = '#3b1309';

/**
 * Face atlas. Top half: the rice face, x in [-0.5, 0.5] and y in [-0.25, 0.25] face widths. Bottom-left quarter:
 * the takuan face, x and y in [-1, 1] takuan radii.
 */
function paintFaces(ctx: CanvasRenderingContext2D, w: number): void {
  const S = w;
  const fx = (x: number): number => (x + 0.5) * S;
  const fy = (y: number): number => (0.25 - y) * S;
  const curve = (n: number, f: (t: number) => Point2): Point2[] => Array.from({ length: n + 1 }, (_, i) => f(i / n));
  // A faint white veil over the whole atlas: texels around the strokes keep a light colour instead of black, so
  // filtering does not draw dark fringes around the soft blush.
  ctx.fillStyle = 'rgba(255,255,255,0.004)';
  ctx.fillRect(0, 0, w, w);

  for (const side of [-1, 1]) {
    const bx = side * 0.34, by = -0.075;
    softSpot(ctx, fx(bx), fy(by), 0.115 * S, 0.085 * S, [[0, 'rgba(244,96,132,0.9)'], [0.55, 'rgba(246,114,146,0.6)'], [1, 'rgba(248,140,166,0)']]);
    ctx.fillStyle = '#a3193a';
    for (let k = -1; k <= 1; k++) {
      ctx.beginPath();
      ctx.ellipse(fx(bx + k * 0.032), fy(by + k * side * 0.004), 0.0095 * S, 0.0105 * S, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.beginPath();
    ctx.ellipse(fx(bx + side * 0.088), fy(by + 0.036), 0.016 * S, 0.012 * S, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = INK;
  for (const side of [-1, 1]) {
    const ex = side * 0.29, ey = 0.068, half = 0.132;
    const arch = curve(28, (t) => {
      const outer = side < 0 ? t : 1 - t;
      return [fx(ex - half + 2 * half * t), fy(ey + 0.044 * 4 * t * (1 - t) - 0.016 * (1 - smoothstep(0, 0.22, outer)))];
    });
    brush(ctx, arch, (t) => S * (0.011 + 0.024 * Math.pow(Math.sin(Math.PI * t), 0.8)));
  }

  const mouth = (t: number): Point2 => {
    const x = -0.12 + 0.24 * t;
    const y = (1 - t) * (1 - t) * 0.018 + 2 * t * (1 - t) * -0.036 + t * t * 0.018;
    return [fx(x), fy(y)];
  };
  const line = curve(24, mouth);
  ctx.save();
  ctx.beginPath();
  line.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.lineTo(fx(0.12), fy(-0.12));
  ctx.lineTo(fx(-0.12), fy(-0.12));
  ctx.closePath();
  ctx.clip();
  const tongue = ctx.createRadialGradient(fx(-0.014), fy(-0.026), 0, fx(0.004), fy(-0.034), 0.064 * S);
  tongue.addColorStop(0, '#ff7d3c');
  tongue.addColorStop(0.7, '#f4461a');
  tongue.addColorStop(1, '#d8310f');
  ctx.fillStyle = tongue;
  ctx.beginPath();
  ctx.ellipse(fx(0.004), fy(-0.034), 0.058 * S, 0.052 * S, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#a8240b';
  ctx.lineWidth = 0.006 * S;
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = INK;
  brush(ctx, line, (t) => S * (0.01 + 0.014 * Math.sin(Math.PI * t)));

  const T = S / 4;
  const tx = (x: number): number => (x + 1) * T;
  const ty = (y: number): number => S / 2 + (1 - y) * T;
  for (const side of [-1, 1]) {
    const bx = side * 0.47, by = -0.18;
    softSpot(ctx, tx(bx), ty(by), 0.2 * T, 0.17 * T, [[0, 'rgba(232,62,56,0.85)'], [0.5, 'rgba(240,92,80,0.55)'], [1, 'rgba(245,120,100,0)']]);
    softSpot(ctx, tx(bx), ty(by), 0.06 * T, 0.05 * T, [[0, 'rgba(178,24,24,0.9)'], [1, 'rgba(190,40,34,0)']]);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.beginPath();
    ctx.arc(tx(bx + side * 0.13), ty(by + 0.1), 0.035 * T, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#4a170b';
  for (const side of [-1, 1]) {
    const ex = side * 0.36, ey = 0.07, half = 0.2;
    brush(ctx, curve(20, (t) => [tx(ex - half + 2 * half * t), ty(ey - 0.06 * 4 * t * (1 - t))]), (t) => T * (0.026 + 0.044 * Math.sin(Math.PI * t)));
    brush(ctx, [[tx(ex + side * half), ty(ey)], [tx(ex + side * (half + 0.08)), ty(ey + 0.06)]], () => T * 0.038);
  }
  brush(ctx, curve(14, (t) => [tx(-0.09 + 0.18 * t), ty(-0.1 - 0.06 * 4 * t * (1 - t))]), (t) => T * (0.026 + 0.03 * Math.sin(Math.PI * t)));
}

function faceAtlas(): THREE.Texture {
  const texture = canvasTexture('tex:onigiri-faces', 1024, 1024, (ctx, w) => paintFaces(ctx, w));
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

const materials = {
  rice: () =>
    std('onigiri-rice', '#ffffff', 0.78, {
      vertexColors: true, map: riceMap(), bumpMap: riceBump(), bumpScale: 1.4, emissive: '#1e1a12', emissiveIntensity: 0.18,
    }),
  nori: () =>
    glaze('onigiri-nori', '#ffffff', { map: noriMap(), roughness: 0.62, clearcoat: 0.12, clearcoatRoughness: 0.5, side: THREE.DoubleSide }),
  face: () =>
    noShadow(std('onigiri-face', '#ffffff', 0.65, {
      map: faceAtlas(), transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    })),
  takuan: () => glaze('onigiri-takuan', '#ffffff', { vertexColors: true, roughness: 0.34, clearcoat: 0.55, clearcoatRoughness: 0.25 }),
  bamboo: () => glaze('onigiri-bamboo', '#ffffff', { vertexColors: true, roughness: 0.48, clearcoat: 0.35, clearcoatRoughness: 0.35 }),
} as const;

/* ------------------------------------------------------------------------------------------------
 * Front profile
 * ---------------------------------------------------------------------------------------------- */

interface Outline {
  /** Inner profile (the flat front face boundary), counter-clockwise, `columns` points. */
  readonly q: THREE.Vector2[];
  /** Outward profile normals. */
  readonly n: THREE.Vector2[];
  /** Rounded silhouette: q + EDGE * n. */
  readonly p: THREE.Vector2[];
  /** Arc length of p at each column, and the whole perimeter. */
  readonly arc: number[];
  readonly perimeter: number;
  readonly center: THREE.Vector2;
}

function innerProfile(profile: Profile, columns: number): { points: THREE.Vector2[]; center: THREE.Vector2 } {
  switch (profile.kind) {
    case 'circle': {
      const { radius, flat } = profile;
      const points = Array.from({ length: columns }, (_, i) => {
        const a = -Math.PI / 2 + (i / columns) * Math.PI * 2;
        return new THREE.Vector2(radius * Math.cos(a), radius + radius * Math.sin(a));
      });
      for (const p of points) p.y = Math.max(p.y, flat);
      // Spread the bend where the flat bottom meets the arc over a few columns, so the offset silhouette stays smooth.
      for (let pass = 0; pass < 8; pass++) {
        const prev = points.map((p) => p.clone());
        points.forEach((p, i) => {
          if (p.y > flat + 0.05) return;
          const a = prev[(i - 1 + columns) % columns] ?? p, b = prev[(i + 1) % columns] ?? p;
          p.set((a.x + b.x) / 4 + p.x / 2, Math.max(flat, (a.y + b.y) / 4 + p.y / 2));
        });
      }
      return { points, center: new THREE.Vector2(0, radius) };
    }
    case 'polygon': {
      const spaced = roundedPolygon(profile.points.map(([x, y]): [number, number] => [x, y]), profile.corner).getSpacedPoints(columns).slice(0, columns);
      const area = spaced.reduce((sum, a, i) => {
        const b = spaced[(i + 1) % columns] ?? a;
        return sum + a.x * b.y - b.x * a.y;
      }, 0);
      if (area < 0) spaced.reverse();
      const center = profile.points.reduce((c, [x, y]) => c.add(new THREE.Vector2(x, y)), new THREE.Vector2()).divideScalar(profile.points.length);
      return { points: spaced, center };
    }
    default: {
      const unreachable: never = profile;
      return unreachable;
    }
  }
}

/** Builds the profile and moves it so the rounded silhouette's bottom sits on BASE, centred at x = shiftX. */
function outline(profile: Profile, columns: number, shiftX: number): Outline {
  const { points, center } = innerProfile(profile, columns);
  const minY = Math.min(...points.map((p) => p.y));
  const shift = new THREE.Vector2(shiftX, BASE + EDGE - minY);
  const q = points.map((p) => p.clone().add(shift));
  const n = q.map((_, i) => {
    const a = q[(i - 1 + columns) % columns] ?? q[i], b = q[(i + 1) % columns] ?? q[i];
    if (!a || !b) return new THREE.Vector2(0, 1);
    return new THREE.Vector2(b.y - a.y, a.x - b.x).normalize();
  });
  const p = q.map((v, i) => v.clone().addScaledVector(n[i] ?? new THREE.Vector2(), EDGE));
  const arc: number[] = [];
  let perimeter = 0;
  p.forEach((v, i) => {
    arc.push(perimeter);
    perimeter += v.distanceTo(p[(i + 1) % columns] ?? v);
  });
  return { q, n, p, arc, perimeter, center: center.clone().add(shift) };
}

/** Polar table of the inner profile around its centre, so any front-face point can be mapped to its ring radius. */
function gauge(o: Outline): (x: number, y: number) => number {
  const steps = 720;
  const radius = new Float32Array(steps + 1);
  for (let k = 0; k <= steps; k++) {
    const a = (k / steps) * Math.PI * 2;
    const dx = Math.cos(a), dy = Math.sin(a);
    let best = 0;
    o.q.forEach((s0, i) => {
      const s1 = o.q[(i + 1) % o.q.length] ?? s0;
      const ex = s1.x - s0.x, ey = s1.y - s0.y;
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) return;
      const ox = s0.x - o.center.x, oy = s0.y - o.center.y;
      const t = (ox * ey - oy * ex) / den;
      const u = (ox * dy - oy * dx) / den;
      if (t > 0 && u >= -1e-6 && u <= 1 + 1e-6) best = Math.max(best, t);
    });
    radius[k] = best;
  }
  return (x, y) => {
    const dx = x - o.center.x, dy = y - o.center.y;
    const f = (((Math.atan2(dy, dx) / (Math.PI * 2)) % 1) + 1) % 1 * steps;
    const k = Math.floor(f);
    const r = lerp(radius[k] ?? 1, radius[k + 1] ?? 1, f - k);
    return Math.hypot(dx, dy) / Math.max(r, 1e-6);
  };
}

/** Rightmost silhouette x at height y (−Infinity above or below the rice). */
function rightAt(o: Outline, y: number): number {
  let best = -Infinity;
  o.p.forEach((a, i) => {
    const b = o.p[(i + 1) % o.p.length] ?? a;
    if ((a.y - y) * (b.y - y) > 0 || a.y === b.y) return;
    best = Math.max(best, a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
  });
  return best;
}

/* ------------------------------------------------------------------------------------------------
 * Rice body
 * ---------------------------------------------------------------------------------------------- */

type Row =
  | { readonly kind: 'face'; readonly side: 1 | -1; readonly r: number }
  | { readonly kind: 'edge'; readonly side: 1 | -1; readonly phi: number }
  | { readonly kind: 'rim'; readonly z: number };

type UvMode = 'front' | 'rim' | 'back';

interface BodyFrame {
  readonly o: Outline;
  readonly depth: number;
  readonly lump: number;
  /** Ring radius of a front-face point. */
  readonly ring: (x: number, y: number) => number;
  /** Face centre and width, where the clumps flatten so the decals lie flush. */
  readonly face: THREE.Vector2;
  readonly faceW: number;
}

const clump = (x: number, y: number, z: number): number =>
  valueNoise(x * 16 + 3.1, y * 16, z * 16) - 0.5 + 0.4 * (valueNoise(x * 37, y * 37 + 7.7, z * 37) - 0.5);

/** Clump displacement scale: none at the base (it rests flat), little around the face. */
function lumpScale(f: BodyFrame, x: number, y: number, z: number): number {
  const bottom = smoothstep(BASE, BASE + 0.035, y);
  if (z <= 0) return bottom;
  const q = ((x - f.face.x) / (0.6 * f.faceW)) ** 2 + ((y - f.face.y) / (0.32 * f.faceW)) ** 2;
  return bottom * (0.2 + 0.8 * smoothstep(0.8, 1.6, q));
}

const bulge = (r: number): number => BULGE * (1 - r * r) ** 2;

/** Height of the front face at (x, y), matching the body's front vertices; used to lay the face decals. */
function frontZ(f: BodyFrame, x: number, y: number): number {
  const z0 = f.depth / 2 + bulge(Math.min(1, f.ring(x, y)));
  return f.lump === 0 ? z0 : z0 + f.lump * clump(x, y, z0) * lumpScale(f, x, y, z0);
}

interface Surface {
  readonly pos: Float32Array;
  readonly nor: Float32Array;
  readonly field: Float32Array;
  readonly index: Uint32Array;
}

interface Body {
  readonly geometry: THREE.BufferGeometry;
  /** Welded rice surface with the nori coverage field (positive under the nori). */
  readonly surface: Surface;
}

/**
 * Rows from the front pole to the back pole, each with the UV mappings it is emitted with. The front faces and the
 * face halves of the rounded edges use planar UVs, the rest uses rim UVs. The edge row where they meet is emitted
 * once for each mapping, so no strip interpolates between the two.
 */
function bodyRows(d: DetailSpec, depth: number): { readonly row: Row; readonly modes: readonly UvMode[] }[] {
  const rows: { row: Row; modes: readonly UvMode[] }[] = [];
  const zr = depth / 2 - EDGE;
  const seam = Math.ceil(d.edgeRows / 2);
  const edgeModes = (j: number, facing: UvMode): readonly UvMode[] => (j < seam ? [facing] : j === seam ? [facing, 'rim'] : ['rim']);
  for (let i = 1; i <= d.rings; i++) rows.push({ row: { kind: 'face', side: 1, r: i / d.rings }, modes: ['front'] });
  for (let j = 1; j <= d.edgeRows; j++) rows.push({ row: { kind: 'edge', side: 1, phi: (j / d.edgeRows) * (Math.PI / 2) }, modes: edgeModes(j, 'front') });
  for (let k = 1; k < d.rimRows; k++) rows.push({ row: { kind: 'rim', z: zr * (1 - (2 * k) / d.rimRows) }, modes: ['rim'] });
  for (let j = d.edgeRows; j >= 1; j--) {
    rows.push({ row: { kind: 'edge', side: -1, phi: (j / d.edgeRows) * (Math.PI / 2) }, modes: [...edgeModes(j, 'back')].reverse() });
  }
  for (let i = d.rings; i >= 1; i--) rows.push({ row: { kind: 'face', side: -1, r: i / d.rings }, modes: ['back'] });
  return rows;
}

function buildBody(spec: ShapeSpec, f: BodyFrame, d: DetailSpec): Body {
  const { o, depth } = f;
  const cols = o.q.length;
  const rows = bodyRows(d, depth);
  const zr = depth / 2 - EDGE;
  const count = rows.length * cols + 2;
  const pos = new Float32Array(count * 3);
  const base = new Float32Array(count * 3);
  /** Per welded vertex: depth onto the nearest flat face from the rim (u), and signed distance from the front rim (eF). */
  const u = new Float32Array(count);
  const eF = new Float32Array(count);
  const colOf = new Int32Array(count).fill(-1);
  const v = new THREE.Vector3(), n = new THREE.Vector3();

  const place = (i: number, col: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, depthU: number, signed: number): void => {
    const k = f.lump === 0 ? 0 : f.lump * clump(x, y, z) * lumpScale(f, x, y, z);
    base[i * 3] = x;
    base[i * 3 + 1] = y;
    base[i * 3 + 2] = z;
    pos[i * 3] = x + nx * k;
    pos[i * 3 + 1] = y + ny * k;
    pos[i * 3 + 2] = z + nz * k;
    u[i] = depthU;
    eF[i] = signed;
    colOf[i] = col;
  };
  const front = 0, back = count - 1;
  place(front, -1, o.center.x, o.center.y, depth / 2 + bulge(0), 0, 0, 1, Infinity, Infinity);
  place(back, -1, o.center.x, o.center.y, -depth / 2 - bulge(0), 0, 0, -1, Infinity, -Infinity);
  rows.forEach(({ row }, ri) => {
    for (let c = 0; c < cols; c++) {
      const i = 1 + ri * cols + c;
      const q = o.q[c] ?? new THREE.Vector2(), nn = o.n[c] ?? new THREE.Vector2();
      switch (row.kind) {
        case 'face': {
          const x = o.center.x + row.r * (q.x - o.center.x), y = o.center.y + row.r * (q.y - o.center.y);
          const depthU = (EDGE * Math.PI) / 2 + (1 - row.r) * q.distanceTo(o.center);
          place(i, c, x, y, row.side * (depth / 2 + bulge(row.r)), 0, 0, row.side, depthU, row.side > 0 ? depthU : -(2 * zr) - depthU);
          break;
        }
        case 'edge': {
          const s = Math.sin(row.phi), cz = Math.cos(row.phi);
          const depthU = EDGE * (Math.PI / 2 - row.phi);
          place(i, c, q.x + EDGE * s * nn.x, q.y + EDGE * s * nn.y, row.side * (zr + EDGE * cz), s * nn.x, s * nn.y, row.side * cz, depthU, row.side > 0 ? depthU : -(2 * zr) - depthU);
          break;
        }
        case 'rim': {
          const p = o.p[c] ?? q;
          place(i, c, p.x, p.y, row.z, nn.x, nn.y, 0, 0, row.z - zr);
          break;
        }
        default: {
          const unreachable: never = row;
          return unreachable;
        }
      }
    }
  });

  const welded = (ri: number, c: number): number => 1 + ri * cols + (((c % cols) + cols) % cols);
  const tris: number[] = [];
  for (let c = 0; c < cols; c++) tris.push(front, welded(0, c), welded(0, c + 1));
  for (let ri = 0; ri + 1 < rows.length; ri++) {
    for (let c = 0; c < cols; c++) {
      const a0 = welded(ri, c), a1 = welded(ri, c + 1), b0 = welded(ri + 1, c), b1 = welded(ri + 1, c + 1);
      tris.push(a0, b0, b1, a0, b1, a1);
    }
  }
  for (let c = 0; c < cols; c++) tris.push(welded(rows.length - 1, c), back, welded(rows.length - 1, c + 1));
  const index = new Uint32Array(tris);

  const nor = new Float32Array(count * 3);
  const pa = new THREE.Vector3(), pb = new THREE.Vector3(), pc = new THREE.Vector3();
  for (let t = 0; t < index.length; t += 3) {
    const ia = index[t] ?? 0, ib = index[t + 1] ?? 0, ic = index[t + 2] ?? 0;
    pa.fromArray(pos, ia * 3);
    pb.fromArray(pos, ib * 3).sub(pa);
    pc.fromArray(pos, ic * 3).sub(pa);
    n.crossVectors(pb, pc);
    for (const i of [ia, ib, ic]) {
      nor[i * 3] = (nor[i * 3] ?? 0) + n.x;
      nor[i * 3 + 1] = (nor[i * 3 + 1] ?? 0) + n.y;
      nor[i * 3 + 2] = (nor[i * 3 + 2] ?? 0) + n.z;
    }
  }
  for (let i = 0; i < count; i++) {
    n.fromArray(nor, i * 3).normalize();
    n.toArray(nor, i * 3);
  }

  // Nori coverage: the cap over the top (folding CAP_MARGIN onto the front and back) joined with the narrowing
  // fold down the front-right edge. Positive inside; a little noise makes the torn-paper edge irregular.
  const top = Math.max(...o.p.map((p) => p.y));
  const capY = BASE + spec.capFrom;
  const field = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    v.fromArray(base, i * 3);
    const c = colOf[i] ?? -1;
    const pRim = o.p[c], nRim = o.n[c];
    let value = -1;
    if (pRim && nRim) {
      const depthU = u[i] ?? 0, signed = eF[i] ?? 0;
      const cap = Math.min(pRim.y - capY, (EDGE * Math.PI) / 2 + CAP_MARGIN - depthU);
      const width = FOLD_HALF * Math.pow(clamp01((v.y - BASE - 0.012) / (top - BASE - 0.012)), 0.9);
      const fold = Math.min(width - Math.abs(signed - (EDGE * Math.PI) / 4), (nRim.x - 0.3) * 0.6);
      value = Math.max(cap, fold);
    } else if (i === front || i === back) {
      value = o.center.y - capY;
    }
    field[i] = value + NORI_WOBBLE * 2 * (valueNoise(v.x * 22 + 5, v.y * 22, v.z * 22) - 0.5);
  }

  // Emit the rice with seam copies: one extra column for the wrapped rim UV and doubled rows where the UV mapping
  // switches between the planar faces and the rim. Positions and normals are copied, so shading stays seamless.
  const tiles = Math.max(1, Math.round(o.perimeter / RICE_TILE));
  const outPos: number[] = [], outNor: number[] = [], outUv: number[] = [], outColor: number[] = [];
  const cream = new THREE.Color('#fdfaf1'), sage = new THREE.Color('#e1e7cc'), color = new THREE.Color();
  const emit = (i: number, mode: UvMode, column: number): number => {
    v.fromArray(pos, i * 3);
    n.fromArray(nor, i * 3);
    outPos.push(v.x, v.y, v.z);
    outNor.push(n.x, n.y, n.z);
    if (mode === 'rim') outUv.push(column >= cols ? tiles : ((o.arc[column] ?? 0) / o.perimeter) * tiles, v.z / RICE_TILE);
    else outUv.push((mode === 'front' ? v.x : -v.x) / RICE_TILE, v.y / RICE_TILE);
    const y0 = base[i * 3 + 1] ?? v.y;
    color.copy(cream).lerp(sage, 0.32 * smoothstep(0.35, 0.95, Math.abs(n.x)) + 0.18 * smoothstep(0.3, 0.9, -n.z));
    const under = field[i] ?? -1;
    const shade = (0.9 + 0.1 * smoothstep(BASE, BASE + 0.045, y0)) * (under < 0 ? 1 - 0.1 * clamp01(1 + under / 0.025) : 0.9);
    outColor.push(color.r * shade, color.g * shade, color.b * shade);
    return outPos.length / 3 - 1;
  };
  const frontPole = emit(front, 'front', 0);
  const copies: number[][][] = rows.map(({ modes }, ri) =>
    modes.map((mode) => Array.from({ length: cols + 1 }, (_, c) => emit(welded(ri, c), mode, c))),
  );
  const backPole = emit(back, 'back', 0);
  const outIndex: number[] = [];
  const firstRow = copies[0]?.[0] ?? [];
  for (let c = 0; c < cols; c++) outIndex.push(frontPole, firstRow[c] ?? 0, firstRow[c + 1] ?? 0);
  for (let ri = 0; ri + 1 < rows.length; ri++) {
    const here = copies[ri] ?? [], next = copies[ri + 1] ?? [];
    const a = here[here.length - 1] ?? [], b = next[0] ?? [];
    for (let c = 0; c < cols; c++) {
      const a0 = a[c] ?? 0, a1 = a[c + 1] ?? 0, b0 = b[c] ?? 0, b1 = b[c + 1] ?? 0;
      outIndex.push(a0, b0, b1, a0, b1, a1);
    }
  }
  const lastCopies = copies[rows.length - 1] ?? [];
  const lastRow = lastCopies[lastCopies.length - 1] ?? [];
  for (let c = 0; c < cols; c++) outIndex.push(lastRow[c] ?? 0, backPole, lastRow[c + 1] ?? 0);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(outNor, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(outUv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(outColor, 3));
  geometry.setIndex(outIndex);
  return { geometry, surface: { pos, nor, field, index } };
}

/* ------------------------------------------------------------------------------------------------
 * Nori
 * ---------------------------------------------------------------------------------------------- */

interface Cut {
  readonly p: THREE.Vector3;
  readonly n: THREE.Vector3;
}

/** The part of the rice surface where the field is positive, lifted off the rice, with a skirt down its cut edge. */
function noriSheet(s: Surface): THREE.BufferGeometry {
  const out: number[] = [], outN: number[] = [], outUv: number[] = [];
  const face = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), lifted = new THREE.Vector3();
  const pa = new THREE.Vector3(), pb = new THREE.Vector3(), pc = new THREE.Vector3();
  const tri = (a: Cut, b: Cut, c: Cut, liftA: number, liftB: number, liftC: number): void => {
    pa.copy(a.p).addScaledVector(a.n, liftA);
    pb.copy(b.p).addScaledVector(b.n, liftB);
    pc.copy(c.p).addScaledVector(c.n, liftC);
    face.crossVectors(e1.subVectors(pb, pa), e2.subVectors(pc, pa));
    const ax = Math.abs(face.x), ay = Math.abs(face.y), az = Math.abs(face.z);
    for (const [p, nn] of [[pa, a.n], [pb, b.n], [pc, c.n]] as const) {
      out.push(p.x, p.y, p.z);
      outN.push(nn.x, nn.y, nn.z);
      lifted.copy(p).divideScalar(NORI_TILE);
      if (ay >= ax && ay >= az) outUv.push(lifted.x, lifted.z);
      else if (ax >= az) outUv.push(lifted.z, lifted.y);
      else outUv.push(lifted.x, lifted.y);
    }
  };
  const mix = (a: Cut, b: Cut, t: number): Cut => ({ p: a.p.clone().lerp(b.p, t), n: a.n.clone().lerp(b.n, t).normalize() });
  const blank = (): Cut => ({ p: new THREE.Vector3(), n: new THREE.Vector3() });
  const c0 = blank(), c1 = blank(), c2 = blank();
  const corners = [c0, c1, c2];
  const load = (c: Cut, i: number): void => {
    c.p.fromArray(s.pos, i * 3);
    c.n.fromArray(s.nor, i * 3);
  };
  for (let t = 0; t < s.index.length; t += 3) {
    const i0 = s.index[t] ?? 0, i1 = s.index[t + 1] ?? 0, i2 = s.index[t + 2] ?? 0;
    const f = [s.field[i0] ?? -1, s.field[i1] ?? -1, s.field[i2] ?? -1];
    const inside = f.filter((x) => x > 0).length;
    if (inside === 0) continue;
    load(c0, i0);
    load(c1, i1);
    load(c2, i2);
    if (inside === 3) {
      tri(c0, c1, c2, NORI_LIFT, NORI_LIFT, NORI_LIFT);
      continue;
    }
    const poly: Cut[] = [];
    const cut: Cut[] = [];
    for (let k = 0; k < 3; k++) {
      const fa = f[k] ?? 0, fb = f[(k + 1) % 3] ?? 0;
      const a = corners[k], b = corners[(k + 1) % 3];
      if (!a || !b) continue;
      if (fa > 0) poly.push(a);
      if (fa > 0 !== fb > 0) {
        const x = mix(a, b, fa / (fa - fb));
        poly.push(x);
        cut.push(x);
      }
    }
    const first = poly[0];
    if (!first) continue;
    for (let k = 1; k + 1 < poly.length; k++) {
      const b = poly[k], c = poly[k + 1];
      if (b && c) tri(first, b, c, NORI_LIFT, NORI_LIFT, NORI_LIFT);
    }
    const [x0, x1] = cut;
    if (x0 && x1) {
      tri(x0, x1, x1, NORI_LIFT, NORI_LIFT, -NORI_SINK);
      tri(x0, x1, x0, NORI_LIFT, -NORI_SINK, -NORI_SINK);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(outN, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(outUv, 2));
  return geometry;
}

/** Flat sheet under the rice, larger than its footprint and peeking out most at the front left, as on the card. */
function bottomSheet(o: Outline, depth: number): THREE.BufferGeometry {
  const foot = o.p.filter((p) => p.y < BASE + 0.01).map((p) => p.x);
  const x0 = Math.min(...foot) - 0.035, x1 = Math.max(...foot) + 0.012;
  const z0 = -depth / 2 - 0.012, z1 = depth / 2 + 0.03;
  // Shape y maps to world -z after the rotation below.
  const shape = roundedPolygon([[x0, -z1], [x1, -z1], [x1, -z0], [x0, -z0]], 0.02);
  const geometry = new THREE.ShapeGeometry(shape, 6).rotateX(-Math.PI / 2);
  geometry.rotateY(0.04).translate(0, SHEET_Y, 0);
  const pos = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / NORI_TILE, pos.getZ(i) / NORI_TILE);
  return geometry;
}

/* ------------------------------------------------------------------------------------------------
 * Face decals
 * ---------------------------------------------------------------------------------------------- */

/**
 * Rice face: a grid over the face rectangle laid on the front face, mapped to the top half of the face atlas. Cells
 * that reach past the flat front face are dropped, and only vertices of kept cells are emitted. Normals come from
 * central differences over the grid.
 */
function riceFace(f: BodyFrame, d: DetailSpec): THREE.BufferGeometry {
  const [nx, ny] = d.decalCells;
  const stride = nx + 1;
  const xs = new Float32Array(stride * (ny + 1)), ys = new Float32Array(xs.length), zs = new Float32Array(xs.length);
  const onFace = new Uint8Array(xs.length);
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const k = j * stride + i;
      const x = f.face.x + (i / nx - 0.5) * f.faceW, y = f.face.y + (j / ny - 0.5) * 0.5 * f.faceW;
      xs[k] = x;
      ys[k] = y;
      zs[k] = frontZ(f, x, y);
      onFace[k] = f.ring(x, y) < 0.985 ? 1 : 0;
    }
  }
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], index: number[] = [];
  const emitted = new Map<number, number>();
  const n = new THREE.Vector3();
  const vertex = (i: number, j: number): number => {
    const k = j * stride + i;
    const hit = emitted.get(k);
    if (hit !== undefined) return hit;
    const i0 = Math.max(0, i - 1), i1 = Math.min(nx, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(ny, j + 1);
    const dx = (xs[j * stride + i1] ?? 0) - (xs[j * stride + i0] ?? 0), dy = (ys[j1 * stride + i] ?? 0) - (ys[j0 * stride + i] ?? 0);
    const dzx = (zs[j * stride + i1] ?? 0) - (zs[j * stride + i0] ?? 0), dzy = (zs[j1 * stride + i] ?? 0) - (zs[j0 * stride + i] ?? 0);
    n.set(-dzx / dx, -dzy / dy, 1).normalize();
    pos.push((xs[k] ?? 0) + n.x * FACE_LIFT, (ys[k] ?? 0) + n.y * FACE_LIFT, (zs[k] ?? 0) + n.z * FACE_LIFT);
    nor.push(n.x, n.y, n.z);
    uv.push(i / nx, 0.5 + (j / ny) * 0.5);
    emitted.set(k, emitted.size);
    return emitted.size - 1;
  };
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * stride + i;
      if (!(onFace[k] && onFace[k + 1] && onFace[k + stride] && onFace[k + stride + 1])) continue;
      const a = vertex(i, j), b = vertex(i + 1, j), c = vertex(i + 1, j + 1), e = vertex(i, j + 1);
      index.push(a, b, c, a, c, e);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

/* ------------------------------------------------------------------------------------------------
 * Takuan slice
 * ---------------------------------------------------------------------------------------------- */

/** Disc facing +z with rounded edges: yellow in the middle, orange toward the rim, a deeper orange side band. */
function takuanBody(d: DetailSpec): THREE.BufferGeometry {
  const profile: [number, number][] = [[0, TK_T / 2]];
  for (const r of [0.35, 0.62, 0.8]) profile.push([TK_R * r, TK_T / 2]);
  const arc = 5;
  for (let k = 0; k <= arc * 2; k++) {
    const a = Math.PI / 2 - (k / (arc * 2)) * Math.PI;
    profile.push([TK_R - TK_EDGE + TK_EDGE * Math.cos(a), (TK_T / 2 - TK_EDGE) * Math.sign(Math.sin(a)) + TK_EDGE * Math.sin(a)]);
  }
  profile.push([TK_R * 0.6, -TK_T / 2], [0, -TK_T / 2]);
  // Lathe normals face outward when the profile runs from the bottom pole to the top pole.
  const points = profile.reverse().map(([r, y]) => new THREE.Vector2(r, y));
  const geometry = new THREE.LatheGeometry(points, d.takuanSegments).rotateX(Math.PI / 2);
  const pos = geometry.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const yolk = new THREE.Color('#ffd94e'), gold = new THREE.Color('#ffc62e'), rim = new THREE.Color('#f59a17'), band = new THREE.Color('#e6820f');
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getY(i)) / TK_R;
    const z = pos.getZ(i);
    if (Math.abs(z) < TK_T / 2 - 1e-5) c.copy(rim).lerp(band, smoothstep(TK_T / 2, 0, Math.abs(z)));
    else c.copy(yolk).lerp(gold, smoothstep(0.3, 0.8, r)).lerp(rim, smoothstep(0.78, 0.92, r));
    c.toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function takuanFace(d: DetailSpec): THREE.BufferGeometry {
  const geometry = new THREE.CircleGeometry(TK_R * 0.92, d.takuanSegments).translate(0, 0, TK_T / 2 + TK_FACE_LIFT);
  const pos = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) / TK_R + 1) / 4, (pos.getY(i) / TK_R + 1) / 4);
  return geometry;
}

/** Spin about its own axis, then the lean back, then the turn toward the front right. */
const TK_POSE = new THREE.Euler(TK_TILT, TK_YAW, TK_SPIN, 'YXZ');

/** Height of the takuan centre that rests its lowest vertex just inside the mat top. */
function takuanY(geometry: THREE.BufferGeometry): number {
  const pos = geometry.getAttribute('position');
  const v = new THREE.Vector3();
  let low = Infinity;
  for (let i = 0; i < pos.count; i++) low = Math.min(low, v.fromBufferAttribute(pos, i).applyEuler(TK_POSE).y);
  return MAT_TOP - 0.0015 - low;
}

/** Takuan centre x relative to an un-shifted rice silhouette, so its left edge clears the rice by TK_GAP. */
function takuanX(o: Outline, cy: number): number {
  const across = Math.cos(TK_YAW), thick = (TK_T / 2) * Math.abs(Math.sin(TK_YAW));
  let x = -Infinity;
  for (let k = 0; k <= 32; k++) {
    const y = cy - TK_R + (2 * TK_R * k) / 32;
    x = Math.max(x, rightAt(o, y) + TK_GAP + Math.sqrt(Math.max(0, TK_R * TK_R - (y - cy) ** 2)) * across + thick);
  }
  return x;
}

/* ------------------------------------------------------------------------------------------------
 * Bamboo mat
 * ---------------------------------------------------------------------------------------------- */

function matSlats(d: DetailSpec): THREE.BufferGeometry[] {
  const random = seeded(29);
  const top = new THREE.Color('#8f4f26'), hi = new THREE.Color('#e0a362'), edge = new THREE.Color('#4e1d0b'), side = new THREE.Color('#3e1a0a');
  const c = new THREE.Color();
  return Array.from({ length: SLATS }, (_, k) => {
    const zc = slatZ(k);
    const section = roundedPolygon([[-SLAT_W / 2, 0], [SLAT_W / 2, 0], [SLAT_W / 2, MAT_TOP], [-SLAT_W / 2, MAT_TOP]], 0.008);
    const geometry = new THREE.ExtrudeGeometry(section, { depth: MAT_W, bevelEnabled: false, curveSegments: d.slatCurve })
      .translate(0, 0, -MAT_W / 2)
      .rotateY(Math.PI / 2)
      .translate(0, 0, zc);
    const tint = 0.93 + random() * 0.12;
    const pos = geometry.getAttribute('position'), nor = geometry.getAttribute('normal');
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const across = Math.abs(pos.getZ(i) - zc) / (SLAT_W / 2);
      if (nor.getY(i) > 0.5) c.copy(hi).lerp(top, smoothstep(0.2, 0.5, across)).lerp(edge, smoothstep(0.7, 1, across));
      else c.copy(side);
      c.multiplyScalar(tint).toArray(colors, i * 3);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geometry;
  });
}

/**
 * Cream binding string weaving over each slat near one end of the mat. It wraps round the outer edge of each end
 * slat and its open ends hide inside the slat, near its underside.
 */
function matString(d: DetailSpec, x: number): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [new THREE.Vector3(x, 0.006, -MAT_D / 2 + 0.016), new THREE.Vector3(x, MAT_TOP * 0.5, -MAT_D / 2 - 0.0035)];
  for (let k = 0; k < SLATS; k++) {
    const zc = slatZ(k);
    pts.push(new THREE.Vector3(x, MAT_TOP + 0.0012, zc - SLAT_W * 0.3), new THREE.Vector3(x, MAT_TOP + 0.0012, zc + SLAT_W * 0.3));
  }
  pts.push(new THREE.Vector3(x, MAT_TOP * 0.5, MAT_D / 2 + 0.0035), new THREE.Vector3(x, 0.006, MAT_D / 2 - 0.016));
  const geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), d.stringSegments, STRING_R, d.stringSegments > 20 ? 6 : 4, false);
  const colors = new Float32Array(geometry.getAttribute('position').count * 3);
  const cream = new THREE.Color('#f1e3c1');
  for (let i = 0; i < colors.length; i += 3) cream.toArray(colors, i);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/* ------------------------------------------------------------------------------------------------
 * Recipe
 * ---------------------------------------------------------------------------------------------- */

export const onigiri: Recipe = (b: Builder, variant) => {
  const spec = SHAPES[shapeOf(variant)];
  const d = DETAIL[b.detail];
  const tkBody = takuanBody(d);
  const tkY = takuanY(tkBody);
  const probe = outline(spec.profile, d.columns, 0);
  const tkX = takuanX(probe, tkY);
  const left = Math.min(...probe.p.map((p) => p.x));
  const shiftX = -(left + tkX + TK_R * Math.cos(TK_YAW)) / 2;
  const o = outline(spec.profile, d.columns, shiftX);
  const frame: BodyFrame = {
    o, depth: spec.depth, lump: d.lump, ring: gauge(o),
    face: new THREE.Vector2(shiftX, BASE + spec.faceY), faceW: spec.faceW,
  };

  const body = buildBody(spec, frame, d);
  b.add(body.geometry, materials.rice());
  b.add(noriSheet(body.surface), materials.nori());
  b.add(bottomSheet(o, spec.depth), materials.nori());
  b.add(riceFace(frame, d), materials.face());

  // Bare: the rice ball alone, without its takuan companion and bamboo mat.
  if (b.bare) return;
  const tk = b.group([tkX + shiftX, tkY, spec.depth / 2 - TK_R * 0.55]);
  tk.rotation.copy(TK_POSE);
  b.add(tkBody, materials.takuan(), [0, 0, 0], [0, 0, 0], [1, 1, 1], tk);
  b.add(takuanFace(d), materials.face(), [0, 0, 0], [0, 0, 0], [1, 1, 1], tk);

  for (const slat of matSlats(d)) b.add(slat, materials.bamboo());
  for (const x of [-STRING_X, STRING_X]) b.add(matString(d, x), materials.bamboo());
};
