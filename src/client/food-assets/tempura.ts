/**
 * Tempura, modelled on the Sushi Go Party card art: two chunky, lumpy fried shrimp lean together in a Λ with
 * their red two-lobed tails raised at the back. They lie on a square of lattice-printed paper whose edges sag
 * into a round perforated bamboo basket and whose corners ride over the rim. The left shrimp grins with open
 * eyes, raised brows and a white toothy mouth; the right one smiles with its eyes closed.
 */
import * as THREE from 'three';
import { M, canvasTexture, glaze, noShadow, noise3, std } from '../food-core';
import type { Builder, Recipe, V3 } from '../food-core';

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

const smooth = (e0: number, e1: number, x: number): number => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/** Seeded generator, so high and low detail share the same batter lumps and silhouette. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------------------------------------------------------------------------------------
 * Basket: profile from the underside centre, up the outer wall, over the rim bead, down the inner
 * wall and across the floor. UV v follows arc length so the texture bands land on each region.
 * ------------------------------------------------------------------------------------------- */

const BASKET: readonly (readonly [number, number])[] = [
  [0, 0], [0.3, 0], [0.345, 0.004], [0.38, 0.016],
  [0.405, 0.035], [0.425, 0.06], [0.44, 0.085],
  [0.449, 0.1], [0.455, 0.112], [0.454, 0.122], [0.446, 0.129], [0.434, 0.13], [0.424, 0.124], [0.419, 0.112],
  [0.405, 0.088], [0.385, 0.066], [0.355, 0.05],
  [0.3, 0.039], [0.22, 0.032], [0.12, 0.028], [0, 0.027],
];

/** Profile indices where each texture region ends. */
const REGION = { underside: 3, outer: 7, rim: 13, inner: 16 } as const;

/** Index of the rim crest: the paper bridges over the rim from here. */
const CREST = 11;

const BASKET_V: readonly number[] = (() => {
  const cumulative = [0];
  for (let i = 1; i < BASKET.length; i++) {
    const [r0, y0] = BASKET[i - 1] ?? [0, 0];
    const [r1, y1] = BASKET[i] ?? [0, 0];
    cumulative.push((cumulative[i - 1] ?? 0) + Math.hypot(r1 - r0, y1 - y0));
  }
  const total = cumulative[cumulative.length - 1] ?? 1;
  return cumulative.map((c) => c / total);
})();

const vAt = (index: number): number => BASKET_V[index] ?? 0;

/** Height of the basket's inner surface at radius r, from the floor centre up to the rim crest. */
function basketInnerY(r: number): number {
  let [r0, y0] = BASKET[BASKET.length - 1] ?? [0, 0];
  for (let i = BASKET.length - 2; i >= CREST; i--) {
    const [r1, y1] = BASKET[i] ?? [0, 0];
    if (r <= r1) return y0 + ((y1 - y0) * (r - r0)) / Math.max(1e-6, r1 - r0);
    [r0, y0] = [r1, y1];
  }
  return y0;
}

const basketTexture = (): THREE.Texture =>
  canvasTexture('tex:tempura-basket', 1024, 512, (ctx, w, h) => {
    const y = (v: number): number => (1 - v) * h;
    const grad = ctx.createLinearGradient(0, h, 0, 0);
    const stops: [number, string][] = [
      [0, '#5a2e15'], [vAt(REGION.underside), '#78401f'], [vAt(4), '#9c522a'], [vAt(6), '#b56632'],
      [vAt(REGION.outer), '#c47a3e'], [vAt(9), '#dc9a5a'], [vAt(CREST), '#d38c4c'], [vAt(REGION.rim), '#ae6534'],
      [vAt(15), '#a45e30'], [vAt(REGION.inner), '#c09060'], [1, '#d4b07c'],
    ];
    for (const [v, color] of stops) grad.addColorStop(v, color);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    const strips = 96;
    const sw = w / strips;
    const woven: [number, number, number][] = [[0, vAt(REGION.outer), 14], [vAt(REGION.rim), 1, 26]];
    for (const [from, to, rows] of woven) {
      const top = y(to);
      const bottom = y(from);
      const rh = (bottom - top) / rows;
      for (let i = 0; i < strips; i++) {
        for (let k = 0; k < rows; k++) {
          ctx.fillStyle = (i + k) % 2 ? '#2a1408' : '#fff0d0';
          ctx.globalAlpha = 0.07;
          ctx.fillRect(i * sw, top + k * rh, sw, rh);
        }
        ctx.fillStyle = '#3a1c0a';
        ctx.globalAlpha = 0.28;
        ctx.fillRect(i * sw, top, 1.2, bottom - top);
      }
    }
    ctx.globalAlpha = 0.3;
    ctx.strokeStyle = '#6b3415';
    ctx.lineWidth = 2;
    const rimTop = y(vAt(REGION.rim));
    const rimBottom = y(vAt(REGION.outer));
    for (let i = 0; i <= 160; i++) {
      const x = (i / 160) * w;
      ctx.beginPath();
      ctx.moveTo(x, rimBottom);
      ctx.lineTo(x + 14, rimTop);
      ctx.stroke();
    }
    const holes = (v: number, count: number, rx: number, ry: number): void => {
      for (let i = 0; i < count; i++) {
        const cx = ((i + 0.5) / count) * w;
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = '#f1c890';
        ctx.beginPath();
        ctx.ellipse(cx, y(v) + 1.5, rx + 1.5, ry + 1.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#21130b';
        ctx.beginPath();
        ctx.ellipse(cx, y(v), rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    holes((vAt(5) + vAt(6)) / 2, 28, 3, 3.5);
    holes((vAt(14) + vAt(15)) / 2, 28, 3, 3.5);
    holes((vAt(16) + vAt(17)) / 2, 36, 3.5, 3.5);
    ctx.globalAlpha = 1;
  });

function basket(b: Builder, high: boolean): void {
  const geometry = new THREE.LatheGeometry(BASKET.map(([r, y]) => new THREE.Vector2(r, y)), high ? 60 : 36);
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setY(i, vAt(i % BASKET.length));
  b.add(geometry, std('tempura-basket', '#ffffff', 0.72, { map: basketTexture() }));
}

/* ---------------------------------------------------------------------------------------------
 * Paper: a square sheet that rests on the basket floor, sags along its edges, spans the steep
 * inner wall in a straight stiff cone, bridges the rim with its corners, droops over the front and
 * stands up at the back. Every piece of that profile is convex or straight where it meets the
 * basket, so even the coarse low-detail grid never dips into the wall or the rim bead.
 * ------------------------------------------------------------------------------------------- */

const PAPER_HALF = 0.352;
const PAPER_LIFT = 0.004;
const SAG_R = 0.3;
const RIM_CREST_R = BASKET[CREST]?.[0] ?? 0.434;
const RIM_TOP = (BASKET[CREST]?.[1] ?? 0.13) + 3 * PAPER_LIFT;
const RIM_OUTER = 0.456;

/** Resting height of the paper's top surface (without wrinkles), shared by the shrimp placement. */
function paperY(x: number, z: number): number {
  const r = Math.hypot(x, z);
  if (r <= SAG_R) return basketInnerY(r) + PAPER_LIFT;
  if (r <= RIM_CREST_R) {
    const floor = basketInnerY(SAG_R) + PAPER_LIFT;
    return floor + ((RIM_TOP - floor) * (r - SAG_R)) / (RIM_CREST_R - SAG_R);
  }
  if (r <= RIM_OUTER) return RIM_TOP;
  const back = smooth(0.1, -0.2, z);
  return RIM_TOP + (r - RIM_OUTER) * (1.5 * back - 1.25 * (1 - back));
}

const paperTexture = (): THREE.Texture =>
  canvasTexture('tex:tempura-paper', 512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#d8dcb6';
    ctx.fillRect(0, 0, w, h);
    const n = 7;
    const cell = w / n;
    const diamond = (cx: number, cy: number, half: number): void => {
      ctx.beginPath();
      ctx.moveTo(cx, cy - half);
      ctx.lineTo(cx + half, cy);
      ctx.lineTo(cx, cy + half);
      ctx.lineTo(cx - half, cy);
      ctx.closePath();
      ctx.fill();
    };
    ctx.fillStyle = '#f0f2dc';
    ctx.globalAlpha = 0.9;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) diamond((i + 0.5) * cell, (j + 0.5) * cell, cell * 0.33);
    ctx.globalAlpha = 0.6;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) diamond(i * cell, j * cell, cell * 0.11);
    const r = seeded(17);
    ctx.lineWidth = 1;
    for (let i = 0; i < 700; i++) {
      ctx.strokeStyle = r() > 0.5 ? '#cfd3ad' : '#fafbef';
      ctx.globalAlpha = 0.25;
      const x = r() * w, y = r() * h, a = r() * Math.PI, l = 3 + r() * 9;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });

function paper(b: Builder, high: boolean): void {
  const segments = high ? 30 : 24;
  const geometry = new THREE.PlaneGeometry(PAPER_HALF * 2, PAPER_HALF * 2, segments, segments).rotateX(-Math.PI / 2).rotateY(0.05);
  const pos = geometry.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const inside = 1 - smooth(SAG_R - 0.03, SAG_R, Math.hypot(x, z));
    pos.setY(i, paperY(x, z) + inside * 0.0024 * (noise3(x * 13 + 3, 1.7, z * 13) - 0.5));
  }
  geometry.computeVertexNormals();
  b.add(geometry, std('tempura-paper', '#ffffff', 0.88, { map: paperTexture(), side: THREE.DoubleSide }));
}

/* ---------------------------------------------------------------------------------------------
 * Shrimp body: a closed, gently arched surface of revolution around a spine in local x (head tip at
 * x = 0, tail end at x = length), displaced outward by overlapping rounded batter lumps. Face decals
 * are mapped onto the same analytic surface, so they hug the batter without floating or cutting in.
 * ------------------------------------------------------------------------------------------- */

const HEAD_R = 0.134;
const TAIL_R = 0.04;
/** Upward bow of the spine at its middle. */
const ARCH = 0.022;
/** Spine parameter of the face centre, on the wide part just behind the head cap. */
const FACE_S = 0.3;
/** How far each shrimp presses into the paper. */
const SINK = 0.004;

interface Lump {
  readonly at: THREE.Vector3;
  readonly radius: number;
  readonly height: number;
}

class ShrimpBody {
  private readonly lumps: Lump[] = [];
  private readonly faceCenter = new THREE.Vector3();
  private readonly t = new THREE.Vector3();
  private readonly d = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();

  constructor(readonly length: number, readonly arch: number, readonly faceS: number, seed: number) {
    const random = seeded(seed);
    for (let k = 0; k < 190; k++) {
      let s = random();
      while (random() > this.radius(s) / HEAD_R) s = random();
      const size = 0.5 + 0.5 * (this.radius(s) / HEAD_R);
      const radius = (0.02 + 0.026 * random()) * size;
      const at = this.base(s, random() * Math.PI * 2, new THREE.Vector3());
      this.lumps.push({ at, radius, height: radius * (0.38 + 0.36 * random()) });
    }
    this.base(faceS, 0, this.faceCenter);
  }

  radius(s: number): number {
    const head = HEAD_R / this.length;
    const tail = TAIL_R / this.length;
    if (s <= head) {
      const q = 1 - s / head;
      return HEAD_R * Math.sqrt(Math.max(0, 1 - q * q));
    }
    if (s >= 1 - tail) {
      const q = (s - (1 - tail)) / tail;
      return TAIL_R * Math.sqrt(Math.max(0, 1 - q * q));
    }
    const u = (s - head) / (1 - tail - head);
    return TAIL_R + (HEAD_R - TAIL_R) * Math.pow(Math.cos((u * Math.PI) / 2), 1.15);
  }

  /** Undisplaced surface point at spine parameter s and angle theta; leaves its outward normal in `normal`. */
  private base(s: number, theta: number, out: THREE.Vector3): THREE.Vector3 {
    const { length, arch } = this;
    this.t.set(length, 4 * arch * (1 - 2 * s), 0);
    const speed = this.t.length();
    this.t.divideScalar(speed);
    this.d.set(-this.t.y * Math.cos(theta), this.t.x * Math.cos(theta), Math.sin(theta));
    out.set(length * s, 4 * arch * s * (1 - s), 0).addScaledVector(this.d, this.radius(s));
    if (s <= 1e-6) this.normal.copy(this.t).negate();
    else if (s >= 1 - 1e-6) this.normal.copy(this.t);
    else {
      const hi = Math.min(1, s + 1e-4), lo = Math.max(0, s - 1e-4);
      const slope = (this.radius(hi) - this.radius(lo)) / (hi - lo);
      this.normal.copy(this.d).multiplyScalar(speed).addScaledVector(this.t, -slope).normalize();
    }
    return out;
  }

  private displacement(p: THREE.Vector3, s: number): number {
    let best = 0;
    for (const lump of this.lumps) {
      const dx = p.x - lump.at.x;
      if (dx * dx >= lump.radius * lump.radius) continue;
      const q = p.distanceToSquared(lump.at) / (lump.radius * lump.radius);
      if (q < 1) best = Math.max(best, lump.height * Math.pow(1 - q, 0.65));
    }
    const crisp = 0.0035 * (noise3(p.x * 70, p.y * 70, p.z * 70) - 0.5);
    // No lumps under the face: the plain body there is convex, so the rendered mesh stays below the decals.
    const face = smooth(0.115, 0.16, p.distanceTo(this.faceCenter));
    return (best + crisp) * face * (0.75 + 0.25 * smooth(0.98, 0.8, s));
  }

  /** Writes the batter surface point, lifted by `lift` along the normal, and returns the lump height there. */
  point(s: number, theta: number, lift: number, out: THREE.Vector3): number {
    const height = this.displacement(this.base(s, theta, out), s);
    out.addScaledVector(this.normal, height + lift);
    return height;
  }

  /** Spine parameters spaced by arc length along the meridian, so caps and body get even rings. */
  private rings(count: number): number[] {
    const samples = 600;
    const lengths = [0];
    let prevX = 0, prevR = 0;
    for (let i = 1; i <= samples; i++) {
      const s = i / samples;
      const x = s * this.length, r = this.radius(s);
      lengths.push((lengths[i - 1] ?? 0) + Math.hypot(x - prevX, r - prevR));
      prevX = x;
      prevR = r;
    }
    const total = lengths[samples] ?? 1;
    const out: number[] = [];
    let k = 0;
    for (let j = 0; j <= count; j++) {
      const target = (j / count) * total;
      while (k < samples - 1 && (lengths[k + 1] ?? total) < target) k++;
      const a = lengths[k] ?? 0, b = lengths[k + 1] ?? total;
      out.push(Math.min(1, (k + (b > a ? clamp01((target - a) / (b - a)) : 0)) / samples));
    }
    out[0] = 0;
    out[count] = 1;
    return out;
  }

  mesh(ringCount: number, segments: number): THREE.BufferGeometry {
    const ss = this.rings(ringCount);
    const positions: number[] = [];
    const colors: number[] = [];
    const p = new THREE.Vector3();
    const c = new THREE.Color();
    const push = (s: number, theta: number): void => {
      const height = this.point(s, theta, 0, p);
      positions.push(p.x, p.y, p.z);
      batterColor(height, p, s, c);
      colors.push(c.r, c.g, c.b);
    };
    push(0, 0);
    for (let j = 1; j < ringCount; j++) for (let i = 0; i < segments; i++) push(ss[j] ?? 0, (i / segments) * Math.PI * 2);
    push(1, 0);
    const index: number[] = [];
    const ring = (j: number, i: number): number => 1 + (j - 1) * segments + (i % segments);
    const last = 1 + (ringCount - 1) * segments;
    for (let i = 0; i < segments; i++) {
      index.push(0, ring(1, i + 1), ring(1, i));
      for (let j = 1; j < ringCount - 1; j++) {
        const a = ring(j, i), b = ring(j, i + 1), c2 = ring(j + 1, i), d = ring(j + 1, i + 1);
        index.push(a, b, c2, b, d, c2);
      }
      index.push(ring(ringCount - 1, i), ring(ringCount - 1, i + 1), last);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    return geometry;
  }
}

const BATTER = {
  deep: new THREE.Color('#d4520c'),
  base: new THREE.Color('#f26c10'),
  light: new THREE.Color('#ffa026'),
  crumb: new THREE.Color('#ffd066'),
  shell: new THREE.Color('#f26a22'),
} as const;

function batterColor(height: number, p: THREE.Vector3, s: number, out: THREE.Color): THREE.Color {
  const crest = clamp01(height / 0.022);
  out.copy(BATTER.deep).lerp(BATTER.base, smooth(0, 0.25, crest)).lerp(BATTER.light, smooth(0.5, 1, crest) * 0.75);
  const fleck = noise3(p.x * 90 + 7, p.y * 90, p.z * 90);
  if (fleck > 0.72) out.lerp(BATTER.crumb, Math.min(1, (fleck - 0.72) * 2.5));
  return out.lerp(BATTER.shell, smooth(0.86, 1, s) * 0.45);
}

/* ---------------------------------------------------------------------------------------------
 * Face decals, laid out in face units: u to the viewer's right, v up the body toward the tail.
 * ------------------------------------------------------------------------------------------- */

type FaceMood = 'grin' | 'content';

interface Decal {
  readonly uv: number[];
  readonly lift: number[];
  readonly index: number[];
}

function disc(cu: number, cv: number, ru: number, rv: number, lift: number, dome: number, high: boolean, power = 2): Decal {
  const rings = high ? 4 : 2;
  const segments = high ? 20 : 12;
  const uv = [cu, cv];
  const lifts = [lift + dome];
  const index: number[] = [];
  for (let k = 1; k <= rings; k++) {
    const rho = k / rings;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const shape = Math.pow(Math.pow(Math.abs(ca), power) + Math.pow(Math.abs(sa), power), -1 / power);
      uv.push(cu + ca * ru * rho * shape, cv + sa * rv * rho * shape);
      lifts.push(lift + dome * (1 - rho * rho));
    }
  }
  const at = (k: number, i: number): number => (k === 0 ? 0 : 1 + (k - 1) * segments + (i % segments));
  for (let i = 0; i < segments; i++) {
    index.push(0, at(1, i), at(1, i + 1));
    for (let k = 1; k < rings; k++) index.push(at(k, i), at(k + 1, i), at(k + 1, i + 1), at(k, i), at(k + 1, i + 1), at(k, i + 1));
  }
  return { uv, lift: lifts, index };
}

/** A rounded ink stroke of constant width along a polyline. */
function stroke(points: readonly (readonly [number, number])[], width: number, lift: number): Decal {
  const uv: number[] = [];
  const index: number[] = [];
  const half = width / 2;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const [x, y] = points[i] ?? [0, 0];
    const [ax, ay] = points[Math.max(0, i - 1)] ?? [0, 0];
    const [bx, by] = points[Math.min(n - 1, i + 1)] ?? [0, 0];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const lx = (-(by - ay) / len) * half, ly = ((bx - ax) / len) * half;
    uv.push(x - lx, y - ly, x + lx, y + ly);
    if (i > 0) {
      const r0 = (i - 1) * 2, l0 = r0 + 1, r1 = i * 2, l1 = r1 + 1;
      index.push(r0, r1, l1, r0, l1, l0);
    }
  }
  const cap = (end: number, sign: number): void => {
    const [x, y] = points[end] ?? [0, 0];
    const [ox, oy] = points[end - sign] ?? [0, 0];
    const start = Math.atan2(y - oy, x - ox) - Math.PI / 2;
    const center = uv.length / 2;
    uv.push(x, y);
    const steps = 4;
    for (let k = 1; k < steps; k++) {
      const a = start + (k / steps) * Math.PI;
      uv.push(x + Math.cos(a) * half, y + Math.sin(a) * half);
    }
    const right = end * 2, left = right + 1;
    const mids = Array.from({ length: steps - 1 }, (_, k) => center + 1 + k);
    const ring = sign > 0 ? [right, ...mids, left] : [left, ...mids, right];
    for (let k = 0; k < ring.length - 1; k++) index.push(center, ring[k] ?? center, ring[k + 1] ?? center);
  };
  cap(n - 1, 1);
  cap(0, -1);
  return { uv, lift: new Array<number>(uv.length / 2).fill(lift), index };
}

const arc = (cu: number, cv: number, ru: number, rv: number, from: number, to: number, steps = 9): [number, number][] =>
  Array.from({ length: steps }, (_, i) => {
    const a = from + ((to - from) * i) / (steps - 1);
    return [cu + Math.cos(a) * ru, cv + Math.sin(a) * rv];
  });

function decalGeometry(body: ShrimpBody, decal: Decal): THREE.BufferGeometry {
  const positions: number[] = [];
  const p = new THREE.Vector3();
  for (let i = 0; i < decal.lift.length; i++) {
    const u = decal.uv[i * 2] ?? 0, v = decal.uv[i * 2 + 1] ?? 0;
    const s = body.faceS + v / body.length;
    body.point(s, u / body.radius(s), decal.lift[i] ?? 0, p);
    positions.push(p.x, p.y, p.z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(decal.index);
  geometry.computeVertexNormals();
  return geometry;
}

function face(b: Builder, body: ShrimpBody, mood: FaceMood, parent: THREE.Object3D, high: boolean): void {
  const put = (decal: Decal, material: THREE.Material): void => {
    b.add(decalGeometry(body, decal), material, [0, 0, 0], [0, 0, 0], [1, 1, 1], parent);
  };
  for (const side of [-1, 1]) {
    put(disc(side * 0.088, -0.014, 0.02, 0.013, 0.0024, 0, high), M.blush());
    if (high) {
      for (const k of [-1, 0, 1]) {
        const cu = side * 0.088 + k * 0.0078;
        put(stroke([[cu - 0.0025, -0.0195], [cu + 0.0025, -0.0085]], 0.0025, 0.0036), M.mouth());
      }
    }
  }
  switch (mood) {
    case 'grin': {
      for (const side of [-1, 1]) {
        const eu = side * 0.058, ev = 0.012;
        put(disc(eu, ev, 0.0118, 0.0142, 0.003, 0.005, high), M.ink());
        if (high) put(disc(eu + 0.0042, ev + 0.0056, 0.0034, 0.0034, 0.003 + 0.005 * 0.72 + 0.0008, 0, high), M.shine());
        put(stroke([[side * 0.074, 0.037], [side * 0.059, 0.0425], [side * 0.045, 0.0465]], 0.0055, 0.0035), M.ink());
      }
      const mouthLift = 0.003, mouthDome = 0.0024;
      put(disc(0, -0.028, 0.035, 0.0215, mouthLift, mouthDome, high, 2.8), noShadow(std('tempura-grin', '#fffaf2', 0.4)));
      for (const k of [-1, 0, 1]) put(disc(k * 0.0132, -0.0262, 0.0037, 0.0037, mouthLift + mouthDome * 0.9 + 0.0008, 0, high), M.ink());
      return;
    }
    case 'content': {
      for (const side of [-1, 1]) put(stroke(arc(side * 0.055, 0.006, 0.0148, 0.0108, Math.PI, 0), 0.0062, 0.0035), M.ink());
      put(stroke(arc(0, -0.009, 0.0112, 0.0078, Math.PI, Math.PI * 2), 0.0054, 0.0035), M.ink());
      return;
    }
    default: {
      const exhaustive: never = mood;
      return exhaustive;
    }
  }
}

/* ---------------------------------------------------------------------------------------------
 * Tail fan: two glossy red-orange lobes in a V, rising from the batter's end.
 * ------------------------------------------------------------------------------------------- */

const TAIL = { edge: new THREE.Color('#a02006'), base: new THREE.Color('#e0440a'), light: new THREE.Color('#f86a1c') } as const;

/** A rounded lobe along +x from its root at the origin; `cup` curls the edges toward +y. */
function lobeGeometry(high: boolean, length: number, width: number, thick: number, cup: number): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, high ? 16 : 10, high ? 10 : 6).rotateZ(-Math.PI / 2);
  const pos = geometry.getAttribute('position');
  const colors: number[] = [];
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const s = (pos.getX(i) + 1) / 2;
    const shape = 0.5 + 0.5 * Math.sqrt(s);
    const y = pos.getY(i), z = pos.getZ(i);
    pos.setXYZ(i, s * length, y * (thick / 2) * shape + cup * z * z * Math.sin(Math.PI * s), z * (width / 2) * shape);
    const center = 1 - Math.min(1, Math.abs(z) / 0.9);
    c.copy(TAIL.edge).lerp(TAIL.base, smooth(0, 0.5, center)).lerp(TAIL.light, smooth(0.55, 1, center) * (y > 0 ? 0.6 : 0.2));
    colors.push(c.r, c.g, c.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function tail(b: Builder, body: ShrimpBody, parent: THREE.Object3D, high: boolean, spread: number): void {
  const material = glaze('tempura-tail', '#ffffff', { vertexColors: true, roughness: 0.45, clearcoat: 0, specularIntensity: 0.3 });
  const t1 = new THREE.Vector3(body.length, -4 * body.arch, 0).normalize();
  const n1 = new THREE.Vector3(-t1.y, t1.x, 0);
  const side = new THREE.Vector3(0, 0, 1);
  const fan = t1.clone().multiplyScalar(Math.cos(0.75)).addScaledVector(n1, Math.sin(0.75)).normalize();
  const root = new THREE.Vector3(body.length, 0, 0).addScaledVector(t1, -0.016);
  const neck = b.add(lobeGeometry(high, 0.065, 0.06, 0.052, 0), material, [0, 0, 0], [0, 0, 0], [1, 1, 1], parent);
  neck.position.copy(root).addScaledVector(t1, -0.03);
  neck.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), fan.clone().lerp(t1, 0.5).normalize());
  const lobe = lobeGeometry(high, 0.165, 0.095, 0.022, 0.012);
  const basis = new THREE.Matrix4();
  for (const sign of [-1, 1]) {
    const angle = sign * spread;
    const dir = fan.clone().multiplyScalar(Math.cos(angle)).addScaledVector(side, Math.sin(angle)).normalize();
    const across = side.clone().addScaledVector(dir, -side.dot(dir)).normalize();
    const thick = new THREE.Vector3().crossVectors(across, dir);
    const mesh = b.add(lobe, material, [0, 0, 0], [0, 0, 0], [1, 1, 1], parent);
    mesh.position.copy(root);
    mesh.quaternion.setFromRotationMatrix(basis.makeBasis(dir, thick, across));
  }
}

/* ---------------------------------------------------------------------------------------------
 * Assembly
 * ------------------------------------------------------------------------------------------- */

interface ShrimpSpec {
  readonly tip: V3;
  readonly end: V3;
  /** Direction the face looks, before it is made perpendicular to the body. */
  readonly facing: V3;
  readonly mood: FaceMood;
  readonly seed: number;
  readonly spread: number;
}

const SHRIMP: readonly ShrimpSpec[] = [
  { tip: [-0.27, 0.1, 0.3], end: [-0.04, 0.36, -0.215], facing: [0.18, 0.72, 0.66], mood: 'grin', seed: 11, spread: 0.46 },
  { tip: [0.285, 0.1, 0.28], end: [0.055, 0.35, -0.29], facing: [-0.12, 0.72, 0.68], mood: 'content', seed: 29, spread: 0.42 },
];

function shrimp(b: Builder, spec: ShrimpSpec, high: boolean): void {
  const tip = new THREE.Vector3(...spec.tip);
  const axis = new THREE.Vector3(...spec.end).sub(tip);
  const length = axis.length();
  axis.normalize();
  const up = new THREE.Vector3(...spec.facing).normalize();
  up.addScaledVector(axis, -up.dot(axis)).normalize();
  const side = new THREE.Vector3().crossVectors(axis, up);
  const g = b.group(spec.tip);
  g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(axis, up, side));
  const body = new ShrimpBody(length, ARCH, FACE_S, spec.seed);
  const geometry = body.mesh(high ? 66 : 40, high ? 32 : 18);
  b.add(geometry, std('tempura-batter', '#ffffff', 0.6, { vertexColors: true }), [0, 0, 0], [0, 0, 0], [1, 1, 1], g);
  g.updateMatrix();
  const pos = geometry.getAttribute('position');
  const v = new THREE.Vector3();
  let clearance = Infinity;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(g.matrix);
    clearance = Math.min(clearance, v.y - paperY(v.x, v.z));
  }
  g.position.y -= clearance + SINK;
  face(b, body, spec.mood, g, high);
  tail(b, body, g, high, spec.spread);
}

export const tempura: Recipe = (b) => {
  const high = b.detail === 'high';
  basket(b, high);
  paper(b, high);
  for (const spec of SHRIMP) shrimp(b, spec, high);
};
