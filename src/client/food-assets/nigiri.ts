/**
 * Nigiri (egg, salmon, squid), modelled on the Sushi Go Party card art: a lumpy rice pillow with a face on
 * its front, under a thick rounded tamago block tied with an off-centre nori band, a heavy salmon slice
 * draped so its ends hang to the base, or a moist squid slice with flared ends and chopped scallions.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { NIGIRI_VARIANTS } from '../../game/catalog';
import { Builder, M, Recipe, canvasTexture, glaze, hashString, noShadow, noise3, std } from '../food-core';

type NigiriKind = keyof typeof NIGIRI_VARIANTS;

const isNigiriKind = (key: string): key is NigiriKind => Object.hasOwn(NIGIRI_VARIANTS, key);

/** Card variant (base points) to topping. Unknown or missing variants fall back to salmon, the card art. */
const kindOf = (variant: number | undefined): NigiriKind =>
  Object.keys(NIGIRI_VARIANTS).filter(isNigiriKind).find((kind) => NIGIRI_VARIANTS[kind] === variant) ?? 'salmon';

const sgnPow = (v: number, e: number): number => Math.sign(v) * Math.pow(Math.abs(v), e);

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/* ---------------------------------------------------------------------------------------------
 * Materials and textures (cache keys carry the dish name)
 * ------------------------------------------------------------------------------------------- */

const salmonTexture = (): THREE.Texture =>
  canvasTexture('tex:nigiri-salmon', 512, 256, (ctx, w, h) => {
    const base = ctx.createLinearGradient(0, 0, 0, h);
    base.addColorStop(0, '#f66a0e');
    base.addColorStop(0.5, '#ff8f2c');
    base.addColorStop(1, '#f66a0e');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    const stripes = 7;
    ctx.lineCap = 'round';
    for (let i = 0; i < stripes; i++) {
      const x = ((i + 0.5) / stripes) * w;
      const passes: [string, number, number][] = [['#ffc996', 0.2, 40], ['#ffcf9f', 0.4, 22], ['#ffe2c2', 0.85, 9]];
      for (const [color, alpha, width] of passes) {
        ctx.strokeStyle = color;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(x - 30, -6);
        ctx.quadraticCurveTo(x + 26, h / 2, x - 30, h + 6);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  });

const squidTexture = (): THREE.Texture =>
  canvasTexture('tex:nigiri-squid', 256, 128, (ctx, w, h) => {
    const base = ctx.createLinearGradient(0, 0, w, 0);
    base.addColorStop(0, '#e4e9ea');
    base.addColorStop(0.3, '#fbfaf5');
    base.addColorStop(0.7, '#fbfaf5');
    base.addColorStop(1, '#e4e9ea');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#c9cfcb';
    ctx.lineWidth = 1.5;
    for (let x = -h; x < w + h; x += 14) {
      ctx.globalAlpha = 0.32;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + h * 0.7, h);
      ctx.stroke();
      ctx.globalAlpha = 0.14;
      ctx.beginPath();
      ctx.moveTo(x + h * 0.7, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });

/** Vertical strip: canvas top is the tamago's top face, then folded omelette layers down the sides. */
const tamagoTexture = (): THREE.Texture =>
  canvasTexture('tex:nigiri-tamago', 64, 256, (ctx, w, h) => {
    const side = ctx.createLinearGradient(0, 0, 0, h);
    side.addColorStop(0, '#ffd85a');
    side.addColorStop(1, '#f6b32f');
    ctx.fillStyle = side;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffe98f';
    ctx.fillRect(0, 0, w, h * 0.07);
    ctx.strokeStyle = '#e39a26';
    ctx.lineWidth = 3;
    for (const t of [0.27, 0.47, 0.66, 0.84]) {
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 4) ctx.lineTo(x, t * h + Math.sin(x * 0.2 + t * 9) * 1.5);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });

const noriTexture = (): THREE.Texture =>
  canvasTexture('tex:nigiri-nori', 128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#131217';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) {
      const n = hashString(`nori-${i}`);
      ctx.fillStyle = i % 3 ? '#24222b' : '#08080a';
      ctx.globalAlpha = 0.6;
      ctx.fillRect(n % w, (n >>> 8) % h, 1 + (n >>> 16) % 3, 1);
    }
    ctx.globalAlpha = 1;
  });

const N = {
  // Raw fish and squid are moist, not lacquered: a broad soft highlight and a velvet sheen, with only a thin rough
  // coat and a water-like IOR, so the lanterns' reflections read as flesh instead of glass. Tamago is a matte omelette.
  salmon: () => glaze('nigiri-salmon', '#ffffff', { map: salmonTexture(), roughness: 0.55, clearcoat: 0.15, clearcoatRoughness: 0.45, sheen: 0.5, sheenColor: '#ffd3ab', ior: 1.35 }),
  squid: () => glaze('nigiri-squid', '#ffffff', { map: squidTexture(), roughness: 0.55, clearcoat: 0.12, clearcoatRoughness: 0.45, sheen: 0.45, sheenColor: '#ffffff', ior: 1.35, emissive: '#1d1d1a', emissiveIntensity: 0.18 }),
  tamago: () => std('nigiri-tamago', '#ffffff', 0.75, { map: tamagoTexture() }),
  nori: () => std('nigiri-nori', '#ffffff', 0.42, { map: noriTexture() }),
  scallion: () => noShadow(std('nigiri-scallion', '#ffffff', 0.45, { vertexColors: true })),
  blushLine: () => noShadow(std('nigiri-blush-line', '#e25a77', 0.6)),
} as const;

/* ---------------------------------------------------------------------------------------------
 * Grid surfaces
 * ------------------------------------------------------------------------------------------- */

interface Grid {
  readonly rows: number;
  readonly cols: number;
  readonly position: Float32Array;
  readonly normal: Float32Array;
  readonly uv: Float32Array;
}

/** Index a (rows + 1) x (cols + 1) vertex grid whose rows advance along the outward-facing winding. */
function gridIndex(rows: number, cols: number): number[] {
  const index: number[] = [];
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const a = i * (cols + 1) + j;
      const up = a + cols + 1;
      index.push(a, up, a + 1, up, up + 1, a + 1);
    }
  }
  return index;
}

/** Smooth normals for a closed grid: the longitude seam is averaged and both pole rows share one normal. */
function gridNormals(position: Float32Array, rows: number, cols: number, firstPole: THREE.Vector3, lastPole: THREE.Vector3): Float32Array {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setIndex(gridIndex(rows, cols));
  g.computeVertexNormals();
  const normal = Float32Array.from(g.getAttribute('normal').array);
  g.dispose();
  const n = new THREE.Vector3();
  for (let i = 0; i <= rows; i++) {
    const a = i * (cols + 1) * 3;
    const b = a + cols * 3;
    if (i === 0 || i === rows) n.copy(i === 0 ? firstPole : lastPole);
    else n.set((normal[a] ?? 0) + (normal[b] ?? 0), (normal[a + 1] ?? 0) + (normal[b + 1] ?? 0), (normal[a + 2] ?? 0) + (normal[b + 2] ?? 0)).normalize();
    for (const k of i === 0 || i === rows ? Array.from({ length: cols + 1 }, (_, j) => a + j * 3) : [a, b]) normal.set([n.x, n.y, n.z], k);
  }
  return normal;
}

function gridSlice(grid: Grid, r0: number, r1: number): THREE.BufferGeometry {
  const stride = grid.cols + 1;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(grid.position.slice(r0 * stride * 3, (r1 + 1) * stride * 3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(grid.normal.slice(r0 * stride * 3, (r1 + 1) * stride * 3), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(grid.uv.slice(r0 * stride * 2, (r1 + 1) * stride * 2), 2));
  g.setIndex(gridIndex(r1 - r0, grid.cols));
  return g;
}

/**
 * A probe over rows r0..r1 and columns c0..c1 of a grid geometry, sharing its vertex attributes. Ray probes
 * only test these triangles, so placing details stays cheap; it is never rendered.
 */
function gridPatch(source: THREE.BufferGeometry, cols: number, r0: number, r1: number, c0: number, c1: number): THREE.BufferGeometry {
  const index: number[] = [];
  for (let i = r0; i < r1; i++) {
    for (let j = c0; j < c1; j++) {
      const a = i * (cols + 1) + j;
      const up = a + cols + 1;
      index.push(a, up, a + 1, up, up + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', source.getAttribute('position'));
  g.setAttribute('normal', source.getAttribute('normal'));
  g.setIndex(index);
  return g;
}

/* ---------------------------------------------------------------------------------------------
 * Rice pillow
 * ------------------------------------------------------------------------------------------- */

interface RiceSpec {
  readonly width: number;
  readonly depth: number;
  readonly height: number;
  /** Plan superellipse exponent: 1 is an ellipse, lower is boxier. */
  readonly plan: number;
  /** Dome exponent: 1 is an ellipsoid top, lower is flatter and squarer. */
  readonly dome: number;
  /** Rows whose normals all point this far up are hidden under the topping and get no grains. */
  readonly capNormalY: number;
}

interface Rice {
  /** Visible sides: receives instanced grains. */
  readonly body: THREE.BufferGeometry;
  /** Top hidden under the topping, or null when the whole pillow is visible. */
  readonly cap: THREE.BufferGeometry | null;
  /** Whole pillow, for surface probing and cross-sections. */
  readonly whole: THREE.BufferGeometry;
  /** Probe patch over the upper front, where the face sits. */
  readonly front: THREE.BufferGeometry;
}

const RICE_RIM = 0.035;
const RICE_LUMP = 0.05;

/** Grains on the bottom rim would sink through the plate; only sample faces pointing at least this far up. */
const GRAIN_SKIP_BELOW = -0.25;

function riceGeometry(spec: RiceSpec, kind: NigiriKind, rows: number, cols: number): Rice {
  const position = new Float32Array((rows + 1) * (cols + 1) * 3);
  const uv = new Float32Array((rows + 1) * (cols + 1) * 2);
  const seed = hashString(`nigiri-rice-${kind}`) % 101;
  for (let i = 0; i <= rows; i++) {
    const phi = -Math.PI / 2 + (Math.PI * i) / rows;
    const s = Math.sin(phi);
    const top = s >= 0;
    const e = top ? spec.dome : 0.3;
    const ring = sgnPow(Math.cos(phi), e);
    const y = i === 0 ? 0 : top ? RICE_RIM + (spec.height - RICE_RIM) * sgnPow(s, e) : RICE_RIM * (1 + sgnPow(s, e));
    for (let j = 0; j <= cols; j++) {
      const lambda = (Math.PI * 2 * (j % cols)) / cols;
      const x0 = (spec.width / 2) * ring * sgnPow(Math.cos(lambda), spec.plan);
      const z0 = (spec.depth / 2) * ring * sgnPow(Math.sin(lambda), spec.plan);
      const lump = (noise3(x0 * 13 + seed, y * 13, z0 * 13) - 0.5) * 2;
      const k = (1 + 0.05 * (1 - y / spec.height)) * (1 + lump * RICE_LUMP * 0.25);
      const v = (i * (cols + 1) + j) * 3;
      position.set([x0 * k, top && i > 0 ? y + lump * 0.006 * ring : y, z0 * k], v);
      uv.set([j / cols, i / rows], (i * (cols + 1) + j) * 2);
    }
  }
  const normal = gridNormals(position, rows, cols, new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 1, 0));
  const grid: Grid = { rows, cols, position, normal, uv };
  let split = rows;
  for (let i = Math.floor(rows / 2); i < rows; i++) {
    let lowest = 1;
    for (let j = 0; j <= cols; j++) lowest = Math.min(lowest, normal[(i * (cols + 1) + j) * 3 + 1] ?? 0);
    if (lowest >= spec.capNormalY) {
      split = i;
      break;
    }
  }
  const whole = gridSlice(grid, 0, rows);
  // Longitude pi/2 faces +z; the face spans well under +-70 degrees of it, above the bottom rim.
  const spread = Math.ceil((cols * 70) / 360);
  const quarter = Math.round(cols / 4);
  const front = gridPatch(whole, cols, Math.floor(rows / 2) - 2, rows, quarter - spread, quarter + spread);
  return { body: gridSlice(grid, 0, split), cap: split < rows ? gridSlice(grid, split, rows) : null, whole, front };
}

/* ---------------------------------------------------------------------------------------------
 * Draped slices (salmon, squid)
 * ------------------------------------------------------------------------------------------- */

interface SliceSpec {
  /** Centreline in the x-y plane for t in [0, 1], running left to right. */
  readonly path: (t: number) => THREE.Vector2;
  readonly halfWidth: (t: number) => number;
  readonly thickness: number;
  /** Extra height along the middle of the top face. */
  readonly bulge: number;
  /** How far the front and back edges sag toward the rice. */
  readonly cup: number;
  /** Arc length over which the slice's plan and profile round off at each end. */
  readonly capWidth: number;
  readonly capThick: number;
  /** Cross-section superellipse exponent: 1 is an ellipse, lower is squarer. */
  readonly round: number;
}

const roundEnd = (d: number, cap: number): number => (d >= cap ? 1 : Math.sqrt(Math.max(0, 1 - (1 - d / cap) ** 2)));

function sliceGeometry(spec: SliceSpec, rows: number, cols: number): THREE.BufferGeometry {
  const samples = 256;
  const lengths = [0];
  let prev = spec.path(0);
  for (let i = 1; i <= samples; i++) {
    const p = spec.path(i / samples);
    lengths.push((lengths[i - 1] ?? 0) + p.distanceTo(prev));
    prev = p;
  }
  const total = lengths[samples] ?? 1;
  const tAt = (s: number): number => {
    let i = 1;
    while (i < samples && (lengths[i] ?? total) < s) i++;
    const a = lengths[i - 1] ?? 0;
    const b = lengths[i] ?? total;
    return (i - 1 + (b > a ? (s - a) / (b - a) : 0)) / samples;
  };
  const position = new Float32Array((rows + 1) * (cols + 1) * 3);
  const uv = new Float32Array((rows + 1) * (cols + 1) * 2);
  const tangent = new THREE.Vector2();
  let firstTangent = new THREE.Vector3(1, 0, 0);
  let lastTangent = new THREE.Vector3(1, 0, 0);
  for (let r = 0; r <= rows; r++) {
    const s = (total * r) / rows;
    const t = tAt(s);
    const p = spec.path(t);
    tangent.subVectors(spec.path(Math.min(1, t + 0.002)), spec.path(Math.max(0, t - 0.002))).normalize();
    if (r === 0) firstTangent = new THREE.Vector3(-tangent.x, -tangent.y, 0);
    if (r === rows) lastTangent = new THREE.Vector3(tangent.x, tangent.y, 0);
    const nx = -tangent.y;
    const ny = tangent.x;
    const end = Math.min(s, total - s);
    const fw = roundEnd(end, spec.capWidth);
    const ft = roundEnd(end, spec.capThick);
    const hw = spec.halfWidth(t) * fw;
    const ht = (spec.thickness / 2) * ft;
    for (let c = 0; c <= cols; c++) {
      const psi = (Math.PI * 2 * (c % cols)) / cols;
      const across = sgnPow(Math.cos(psi), spec.round);
      const up = sgnPow(Math.sin(psi), spec.round);
      let off = ht * up - spec.cup * across * across * fw;
      if (up > 0) off += spec.bulge * ft * (1 - across * across) * up;
      const v = (r * (cols + 1) + c) * 3;
      position.set([p.x + nx * off, p.y + ny * off, hw * across], v);
      uv.set([s / total, 0.5 + 0.5 * across], (r * (cols + 1) + c) * 2);
    }
  }
  const normal = gridNormals(position, rows, cols, firstTangent, lastTangent);
  return gridSlice({ rows, cols, position, normal, uv }, 0, rows);
}

const SALMON_SLICE: SliceSpec = {
  path: (t) => {
    const theta = lerp(-1.86, 1.78, t);
    return new THREE.Vector2(0.39 * Math.sin(theta), 0.09 + 0.265 * Math.cos(theta));
  },
  halfWidth: () => 0.235,
  thickness: 0.13,
  bulge: 0.012,
  cup: 0.025,
  capWidth: 0.1,
  capThick: 0.07,
  round: 0.55,
};

const SQUID_SLICE: SliceSpec = {
  path: (t) => {
    const x = lerp(-0.47, 0.47, t);
    return new THREE.Vector2(x, 0.29 + 0.1 * Math.pow(Math.abs(x) / 0.47, 2.2));
  },
  halfWidth: (t) => 0.21 * (1 + 0.2 * (2 * t - 1) ** 2),
  thickness: 0.085,
  bulge: 0.022,
  cup: 0.045,
  capWidth: 0.12,
  capThick: 0.07,
  round: 0.5,
};

/* ---------------------------------------------------------------------------------------------
 * Surface probing
 * ------------------------------------------------------------------------------------------- */

const raycaster = new THREE.Raycaster();

interface SurfacePoint {
  readonly point: THREE.Vector3;
  readonly normal: THREE.Vector3;
}

function probe(targets: readonly THREE.Object3D[], origin: THREE.Vector3, direction: THREE.Vector3): SurfacePoint | null {
  raycaster.set(origin, direction);
  const hit = raycaster.intersectObjects([...targets], false)[0];
  if (!hit) return null;
  const normal = hit.normal?.clone() ?? hit.face?.normal.clone() ?? direction.clone().negate();
  return { point: hit.point.clone(), normal: normal.normalize() };
}

/** 2D convex hull (monotone chain), counter-clockwise. */
function convexHull(points: THREE.Vector2[]): THREE.Vector2[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: THREE.Vector2[]): THREE.Vector2[] => {
    const out: THREE.Vector2[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2] ?? p, out[out.length - 1] ?? p, p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

/** Keep the part of a polygon at or above y = minY, preserving winding; the cut edge lies on the line. */
function clipAbove(polygon: THREE.Vector2[], minY: number): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length] ?? a;
    if (a.y >= minY) out.push(a);
    if (a.y >= minY !== b.y >= minY) out.push(new THREE.Vector2(a.x + ((b.x - a.x) * (minY - a.y)) / (b.y - a.y), minY));
  });
  return out;
}

/* ---------------------------------------------------------------------------------------------
 * Nori band (egg)
 * ------------------------------------------------------------------------------------------- */

interface BandSpec {
  readonly x: number;
  readonly width: number;
  readonly thickness: number;
  /** Clearance over grained rice and over the bare tamago. */
  readonly riceGap: number;
  readonly toppingGap: number;
  readonly toppingFrom: number;
  readonly bottom: number;
}

/** Where a geometry's edges cross the plane x = at, as (z, y) points; `lift` is the geometry's y offset. */
function crossSection(geometry: THREE.BufferGeometry, lift: number, at: number): THREE.Vector2[] {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : pos.count;
  const vertex = (k: number): number => (index ? index.getX(k) : k);
  const out: THREE.Vector2[] = [];
  for (let t = 0; t < count; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = vertex(t + e);
      const c = vertex(t + ((e + 1) % 3));
      const xa = pos.getX(a) - at;
      const xc = pos.getX(c) - at;
      if (xa < 0 === xc < 0) continue;
      const k = xa / (xa - xc);
      out.push(new THREE.Vector2(lerp(pos.getZ(a), pos.getZ(c), k), lerp(pos.getY(a), pos.getY(c), k) + lift));
    }
  }
  return out;
}

/**
 * A taut strip wrapped over the topping and down the front and back of the rice: the strip follows the convex
 * hull of the dish's cross-section at the band's x, so it bridges the crease between tamago and rice.
 */
function wrapBand(b: Builder, sections: readonly THREE.Vector2[], spec: BandSpec): void {
  const centre = new THREE.Vector2(0, 0.22);
  const hull = clipAbove(convexHull([...sections]), spec.bottom);
  // Walk counter-clockwise (up the front, over the top, down the back) between the two cut points.
  const onCut = (p: THREE.Vector2): boolean => Math.abs(p.y - spec.bottom) < 1e-6;
  let start = -1;
  hull.forEach((p, i) => {
    if (onCut(p) && (start < 0 || p.x > (hull[start]?.x ?? -Infinity))) start = i;
  });
  if (start < 0) return;
  const chain: THREE.Vector2[] = [];
  for (let k = 0; k < hull.length; k++) {
    const p = hull[(start + k) % hull.length];
    if (!p) break;
    chain.push(p);
    if (k > 0 && onCut(p)) break;
  }
  let length = 0;
  for (let i = 1; i < chain.length; i++) length += (chain[i] ?? centre).distanceTo(chain[i - 1] ?? centre);
  const count = 72;
  const path: THREE.Vector2[] = [];
  for (let i = 0, seg = 1, walked = 0; i <= count; i++) {
    const target = (length * i) / count;
    while (seg < chain.length - 1 && walked + (chain[seg] ?? centre).distanceTo(chain[seg - 1] ?? centre) < target) {
      walked += (chain[seg] ?? centre).distanceTo(chain[seg - 1] ?? centre);
      seg++;
    }
    const a = chain[seg - 1] ?? centre;
    const c = chain[seg] ?? centre;
    const piece = a.distanceTo(c);
    path.push(a.clone().lerp(c, piece > 0 ? Math.min(1, (target - walked) / piece) : 0));
  }
  const outer: THREE.Vector2[] = [];
  const inner: THREE.Vector2[] = [];
  path.forEach((p, i) => {
    const before = path[Math.max(0, i - 2)] ?? p;
    const after = path[Math.min(path.length - 1, i + 2)] ?? p;
    const n = new THREE.Vector2(after.y - before.y, before.x - after.x).normalize();
    if (n.dot(p.clone().sub(centre)) < 0) n.negate();
    const gap = lerp(spec.riceGap, spec.toppingGap, THREE.MathUtils.smoothstep(p.y, spec.toppingFrom - 0.03, spec.toppingFrom + 0.03));
    inner.push(new THREE.Vector2(-(p.x + n.x * gap), p.y + n.y * gap));
    outer.push(new THREE.Vector2(-(p.x + n.x * (gap + spec.thickness)), p.y + n.y * (gap + spec.thickness)));
  });
  const shape = new THREE.Shape([...outer, ...inner.reverse()]);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: spec.width, bevelEnabled: false });
  geometry.translate(0, 0, -spec.width / 2);
  geometry.rotateY(Math.PI / 2);
  b.add(toCreasedNormals(geometry, Math.PI / 4), N.nori(), [spec.x, 0, 0]);
}

/* ---------------------------------------------------------------------------------------------
 * Face painted on the rice front
 * ------------------------------------------------------------------------------------------- */

type Eye = 'dot' | 'shut';
type Mouth = 'smile' | 'cat' | 'wobble';

interface FaceSpec {
  readonly x: number;
  readonly eyeY: number;
  readonly eyeGap: number;
  readonly eyes: readonly [Eye, Eye];
  readonly mouth: Mouth;
  readonly mouthX: number;
  readonly mouthY: number;
  readonly blushGap: number;
  readonly blushY: number;
  readonly worried: boolean;
}

type P2 = readonly [number, number];

const MOUTHS: Readonly<Record<Mouth, readonly P2[]>> = {
  smile: [[-0.03, 0.007], [-0.015, -0.003], [0, -0.006], [0.015, -0.003], [0.03, 0.007]],
  cat: [[-0.034, 0.006], [-0.017, -0.009], [0, 0.002], [0.017, -0.009], [0.034, 0.006]],
  wobble: [[-0.03, 0.001], [-0.015, 0.009], [0, -0.005], [0.014, 0.006], [0.027, -0.004]],
};

const FACING = new THREE.Vector3(0, 0.12, 1).normalize();
const UP = new THREE.Vector3(0, 1, 0);
const ORIGIN = new THREE.Vector3();

class FacePainter {
  private readonly sphere = new THREE.SphereGeometry(1, 14, 10);
  private readonly disc = new THREE.CircleGeometry(1, 20);
  /** Lift above the core surface: grains stand about 0.02 proud on high detail. */
  private readonly lift: number;
  private readonly front: THREE.Mesh;
  private readonly whole: THREE.Mesh;

  constructor(private readonly b: Builder, rice: Rice) {
    this.lift = b.detail === 'high' ? 0.019 : 0.004;
    this.front = new THREE.Mesh(rice.front, M.riceCore());
    this.whole = new THREE.Mesh(rice.whole, M.riceCore());
  }

  private at(x: number, y: number, extra = 0): { p: THREE.Vector3; q: THREE.Quaternion } | null {
    const origin = new THREE.Vector3(x, y, 1);
    const toward = new THREE.Vector3(0, 0, -1);
    const hit = probe([this.front], origin, toward) ?? probe([this.whole], origin, toward);
    if (!hit) return null;
    const n = hit.normal.lerp(FACING, 0.35).normalize();
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(n, ORIGIN, UP));
    return { p: hit.point.addScaledVector(n, this.lift + extra), q };
  }

  private place(geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, scale: [number, number, number], extra = 0, spin = 0): void {
    const f = this.at(x, y, extra);
    if (!f) return;
    const mesh = this.b.add(geometry, material, [f.p.x, f.p.y, f.p.z], [0, 0, 0], scale);
    mesh.quaternion.copy(f.q).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), spin));
  }

  private stroke(points: readonly P2[], ox: number, oy: number, radius: number): void {
    const path = points.flatMap(([x, y]) => {
      const f = this.at(ox + x, oy + y);
      return f ? [f.p] : [];
    });
    if (path.length < 2) return;
    const curve = new THREE.CatmullRomCurve3(path);
    this.b.add(new THREE.TubeGeometry(curve, 18, radius, 6, false), M.ink());
    for (const end of [path[0], path[path.length - 1]]) if (end) this.b.add(this.sphere, M.ink(), [end.x, end.y, end.z], [0, 0, 0], [radius, radius, radius]);
  }

  paint(face: FaceSpec): void {
    const high = this.b.detail === 'high';
    const dash = high ? new THREE.BoxGeometry(1, 1, 1) : null;
    face.eyes.forEach((eye, i) => {
      const side = i === 0 ? -1 : 1;
      const x = face.x + side * face.eyeGap;
      if (eye === 'dot') {
        this.place(this.sphere, M.ink(), x, face.eyeY, [0.019, 0.025, 0.009]);
        if (high) this.place(this.sphere, M.shine(), x + 0.006, face.eyeY + 0.009, [0.0065, 0.0065, 0.003], 0.008);
      } else {
        const arc: P2[] = Array.from({ length: 9 }, (_, k) => [-0.024 * Math.cos((Math.PI * k) / 8), -0.008 + 0.02 * Math.sin((Math.PI * k) / 8)]);
        this.stroke(arc, x, face.eyeY, 0.0065);
      }
      // Worried brows: the inner end (toward the face centre) sits highest.
      if (face.worried) this.stroke([[0.02 * side, 0.032], [0, 0.041], [-0.018 * side, 0.05]], x, face.eyeY, 0.005);
      const bx = face.x + side * face.blushGap;
      this.place(this.disc, M.blush(), bx, face.blushY, [0.037, 0.023, 1], 0.002);
      if (dash) for (let k = -1; k <= 1; k++) this.place(dash, N.blushLine(), bx + k * 0.012, face.blushY, [0.0035, 0.014, 0.002], 0.004, -0.45);
    });
    this.stroke(MOUTHS[face.mouth], face.mouthX, face.mouthY, 0.0058);
  }
}

/* ---------------------------------------------------------------------------------------------
 * Per-kind recipes
 * ------------------------------------------------------------------------------------------- */

interface NigiriSpec {
  readonly rice: RiceSpec;
  readonly face: FaceSpec;
  /** Builds the topping; receives the rice so wrapped parts can hug it. */
  readonly topping: (b: Builder, rice: Rice) => void;
}

const TAMAGO = { width: 0.6, height: 0.17, depth: 0.41, y: 0.353 } as const;

function tamago(b: Builder, rice: Rice): void {
  const block = new RoundedBoxGeometry(TAMAGO.width, TAMAGO.height, TAMAGO.depth, 4, 0.045);
  const pos = block.getAttribute('position');
  const uv = block.getAttribute('uv');
  const half = TAMAGO.height / 2;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ux = x / (TAMAGO.width / 2);
    const uz = z / (TAMAGO.depth / 2);
    uv.setXY(i, (x + z) / (TAMAGO.width + TAMAGO.depth) + 0.5, THREE.MathUtils.clamp((y + half) / TAMAGO.height, 0.03, 0.975));
    const sag = y < 0 ? -0.028 * ux * ux * (-y / half) : 0.009 * (1 - ux * ux) * (1 - uz * uz) * (y / half);
    pos.setY(i, y + sag);
  }
  block.computeVertexNormals();
  b.add(block, N.tamago(), [0, TAMAGO.y, 0]);
  const x = 0.09;
  wrapBand(b, [...crossSection(rice.whole, 0, x), ...crossSection(block, TAMAGO.y, x)], {
    x,
    width: 0.12,
    thickness: 0.011,
    riceGap: b.detail === 'high' ? 0.014 : 0.003,
    toppingGap: 0.003,
    toppingFrom: TAMAGO.y - half,
    bottom: 0.018,
  });
}

function salmon(b: Builder): void {
  const high = b.detail === 'high';
  b.add(sliceGeometry(SALMON_SLICE, high ? 64 : 40, high ? 24 : 14), N.salmon());
}

function squid(b: Builder): void {
  const high = b.detail === 'high';
  const rows = high ? 60 : 36;
  const cols = high ? 22 : 12;
  const slice = sliceGeometry(SQUID_SLICE, rows, cols);
  b.add(slice, N.squid());
  // Scallions sit on the middle third of the top face (the first half of the cross-section columns).
  const top = new THREE.Mesh(gridPatch(slice, cols, Math.floor(rows / 3), Math.ceil((rows * 2) / 3), 0, cols / 2), M.riceCore());
  const whole = new THREE.Mesh(slice, M.riceCore());
  const piece = new THREE.CylinderGeometry(1, 1, 1, 10, 1);
  const normals = piece.getAttribute('normal');
  const colors = new Float32Array(normals.count * 3);
  const dark = new THREE.Color('#3f8f1c');
  const light = new THREE.Color('#93d446');
  for (let i = 0; i < normals.count; i++) colors.set((Math.abs(normals.getY(i)) > 0.5 ? light : dark).toArray(), i * 3);
  piece.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const spots: P2[] = [[-0.1, 0.03], [-0.06, -0.05], [-0.045, 0.065], [-0.015, 0.005], [0.025, 0.085], [0.04, -0.045], [0.065, 0.035], [0.1, -0.01], [-0.085, -0.01], [0.0, -0.075], [0.105, 0.075], [-0.115, 0.075], [0.02, 0.04], [-0.04, -0.02], [0.075, -0.06], [-0.075, 0.1]];
  spots.forEach(([x, z], i) => {
    const origin = new THREE.Vector3(x, 1, z + 0.02);
    const down = new THREE.Vector3(0, -1, 0);
    const hit = probe([top], origin, down) ?? probe([whole], origin, down);
    if (!hit) return;
    const r = 0.014 + b.random() * 0.007;
    const q = new THREE.Quaternion().setFromUnitVectors(UP, hit.normal).multiply(new THREE.Quaternion().setFromAxisAngle(UP, i * 1.7 + b.random()));
    const at = hit.point.addScaledVector(hit.normal, 0.006);
    const bit = b.add(piece, N.scallion(), [at.x, at.y, at.z], [0, 0, 0], [r * (1.2 + b.random() * 0.7), 0.016, r]);
    bit.quaternion.copy(q);
  });
  top.geometry.dispose();
}

const SPECS: Readonly<Record<NigiriKind, NigiriSpec>> = {
  egg: {
    rice: { width: 0.56, depth: 0.38, height: 0.28, plan: 0.45, dome: 0.45, capNormalY: 0.75 },
    face: { x: -0.1, eyeY: 0.15, eyeGap: 0.066, eyes: ['dot', 'dot'], mouth: 'cat', mouthX: -0.1, mouthY: 0.118, blushGap: 0.105, blushY: 0.112, worried: false },
    topping: tamago,
  },
  salmon: {
    rice: { width: 0.64, depth: 0.4, height: 0.28, plan: 0.7, dome: 0.7, capNormalY: 0.6 },
    face: { x: 0, eyeY: 0.15, eyeGap: 0.15, eyes: ['dot', 'shut'], mouth: 'smile', mouthX: 0.01, mouthY: 0.122, blushGap: 0.19, blushY: 0.112, worried: false },
    topping: salmon,
  },
  squid: {
    rice: { width: 0.74, depth: 0.38, height: 0.255, plan: 0.6, dome: 0.55, capNormalY: 0.9 },
    face: { x: 0, eyeY: 0.145, eyeGap: 0.165, eyes: ['dot', 'dot'], mouth: 'wobble', mouthX: 0.02, mouthY: 0.115, blushGap: 0.205, blushY: 0.108, worried: true },
    topping: squid,
  },
};

export const nigiri: Recipe = (b, variant) => {
  const kind = kindOf(variant);
  const spec = SPECS[kind];
  const high = b.detail === 'high';
  const rice = riceGeometry(spec.rice, kind, high ? 28 : 18, high ? 48 : 30);
  if (high) {
    b.rice(`nigiri-${kind}-pillow`, rice.body, 1300, [0, 0, 0], [0, 0, 0], b.root, GRAIN_SKIP_BELOW);
    if (rice.cap) b.add(rice.cap, M.riceCore());
  } else {
    b.rice(`nigiri-${kind}-pillow`, rice.whole, 0);
    rice.body.dispose();
    rice.cap?.dispose();
  }
  spec.topping(b, rice);
  new FacePainter(b, rice).paint(spec.face);
  rice.front.dispose();
  // High detail renders body + cap; the whole pillow was only a probe.
  if (high) rice.whole.dispose();
};
