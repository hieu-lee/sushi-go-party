import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { weldVertices } from '../weld';

export type FoodDetail = 'high' | 'low';

export interface FoodOptions {
  /** 'low' skips instanced rice grains (for far-away opponent plates). Default 'high'. */
  detail?: FoodDetail;
  /** Just the character, without the plate, tray, saucer or mat it is served on (seat buddies). Default false. */
  bare?: boolean;
}

const materials = new Map<string, THREE.Material>();
const textures = new Map<string, THREE.Texture>();
const grainLayouts = new Map<string, Float32Array>();
let grainGeometry: THREE.BufferGeometry | null = null;

export function cached<T extends THREE.Material>(key: string, make: () => T): T {
  const hit = materials.get(key);
  if (hit) return hit as T;
  const made = make();
  made.name = key;
  materials.set(key, made);
  return made;
}

export function std(key: string, color: THREE.ColorRepresentation, roughness = 0.6, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  return cached(key, () => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, ...extra }));
}

export function glaze(key: string, color: THREE.ColorRepresentation, extra: THREE.MeshPhysicalMaterialParameters = {}): THREE.MeshPhysicalMaterial {
  return cached(key, () => new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.12, metalness: 0, ...extra }));
}

export function flat(key: string, color: THREE.ColorRepresentation, extra: THREE.MeshBasicMaterialParameters = {}): THREE.MeshBasicMaterial {
  return cached(key, () => new THREE.MeshBasicMaterial({ color, ...extra }));
}

export function noShadow<T extends THREE.Material>(material: T): T {
  material.userData.noShadow = true;
  return material;
}

export function canvasTexture(key: string, width: number, height: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, color = true): THREE.Texture {
  const hit = textures.get(key);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  draw(ctx, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  textures.set(key, texture);
  return texture;
}

export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function speckle(ctx: CanvasRenderingContext2D, w: number, h: number, count: number, colors: string[], size: [number, number], seed: number): void {
  const r = rng(seed);
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = colors[Math.floor(r() * colors.length)] ?? '#000';
    const s = size[0] + r() * (size[1] - size[0]);
    ctx.globalAlpha = 0.25 + r() * 0.5;
    ctx.beginPath();
    ctx.ellipse(r() * w, r() * h, s, s * (0.4 + r() * 0.6), r() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

const fishTexture = (key: string, base: [string, string], fat: string, stripes: number, seed: number): THREE.Texture =>
  canvasTexture(key, 512, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, base[0]);
    g.addColorStop(1, base[1]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    const r = rng(seed);
    for (let i = 0; i < stripes; i++) {
      const x0 = (i / stripes) * w * 1.25 - w * 0.12 + r() * 14;
      const width = 5 + r() * 9;
      for (let pass = 0; pass < 3; pass++) {
        ctx.strokeStyle = fat;
        ctx.globalAlpha = pass === 0 ? 0.25 : pass === 1 ? 0.45 : 0.85;
        ctx.lineWidth = width * (pass === 0 ? 2.6 : pass === 1 ? 1.6 : 0.8);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x0, -10);
        ctx.bezierCurveTo(x0 + 40 + r() * 30, h * 0.35, x0 - 30 - r() * 20, h * 0.65, x0 + 30, h + 10);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    speckle(ctx, w, h, 220, ['#ffffff', base[1]], [1, 3], seed + 1);
  });

const riceTexture = (): THREE.Texture =>
  canvasTexture('tex:rice', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f2ecdf';
    ctx.fillRect(0, 0, w, h);
    const r = rng(3);
    for (let i = 0; i < 520; i++) {
      ctx.fillStyle = r() > 0.5 ? '#fffdf7' : '#e4dccb';
      ctx.beginPath();
      ctx.ellipse(r() * w, r() * h, 7, 3, r() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  });

export const M = {
  riceCore: () => std('rice-core', '#e8e0cf', 0.85),
  riceLow: () => std('rice-low', '#ffffff', 0.7, { map: riceTexture(), emissive: '#1e1a12', emissiveIntensity: 0.25 }),
  grain: () => noShadow(std('rice-grain', '#fffcf4', 0.42, { emissive: '#2a2519', emissiveIntensity: 0.3 })),
  salmon: () => glaze('salmon', '#ffffff', { map: fishTexture('tex:salmon', ['#ff9a68', '#f2683f'], '#fff3e6', 7, 5), roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.25, sheen: 0.4, sheenColor: '#ffd0b0' }),
  tuna: () => glaze('tuna', '#ffffff', { map: fishTexture('tex:tuna', ['#e44a5d', '#c22d45'], '#ff9fae', 4, 13), roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.3 }),
  ink: () => noShadow(std('face-ink', '#1b1210', 0.2)),
  shine: () => noShadow(flat('face-shine', '#ffffff')),
  sclera: () => noShadow(flat('face-sclera', '#fffaf0')),
  blush: () => noShadow(flat('face-blush', '#ff7f96', { transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })),
  mouth: () => noShadow(std('face-mouth', '#7b2522', 0.4)),
} as const;

export type V3 = [number, number, number];
export type Point2 = readonly [number, number];

export const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export const lathe = (profile: [number, number][], segments = 36): THREE.LatheGeometry =>
  new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0), y)), segments);

export const ellipsoid = (rx: number, ry: number, rz: number, w = 32, h = 20): THREE.BufferGeometry =>
  new THREE.SphereGeometry(1, w, h).scale(rx, ry, rz);

export function deform(geometry: THREE.BufferGeometry, fn: (v: THREE.Vector3) => void): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    fn(v);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export function paint(geometry: THREE.BufferGeometry, fn: (v: THREE.Vector3) => THREE.Color): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const v = new THREE.Vector3();
  if (pos instanceof THREE.BufferAttribute && pos.itemSize === 3 && !pos.normalized) {
    const arr = pos.array;
    for (let i = 0, o = 0; i < count; i++, o += 3) {
      v.set(arr[o]!, arr[o + 1]!, arr[o + 2]!);
      const c = fn(v);
      colors[o] = c.r;
      colors[o + 1] = c.g;
      colors[o + 2] = c.b;
    }
  } else {
    for (let i = 0, o = 0; i < count; i++, o += 3) {
      v.fromBufferAttribute(pos, i);
      const c = fn(v);
      colors[o] = c.r;
      colors[o + 1] = c.g;
      colors[o + 2] = c.b;
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

export function paintBy(geometry: THREE.BufferGeometry, color: (p: THREE.Vector3, n: THREE.Vector3) => THREE.Color): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  const flatPos = pos instanceof THREE.BufferAttribute && pos.itemSize === 3 && !pos.normalized;
  const flatNor = nor instanceof THREE.BufferAttribute && nor.itemSize === 3 && !nor.normalized;
  if (flatPos && (!nor || flatNor)) {
    const pArr = pos.array;
    const nArr = flatNor ? nor.array : null;
    for (let i = 0, o = 0; i < count; i++, o += 3) {
      p.set(pArr[o]!, pArr[o + 1]!, pArr[o + 2]!);
      if (nArr) n.set(nArr[o]!, nArr[o + 1]!, nArr[o + 2]!);
      const c = color(p, n);
      colors[o] = c.r;
      colors[o + 1] = c.g;
      colors[o + 2] = c.b;
    }
  } else {
    for (let i = 0, o = 0; i < count; i++, o += 3) {
      p.fromBufferAttribute(pos, i);
      if (nor) n.fromBufferAttribute(nor, i);
      const c = color(p, n);
      colors[o] = c.r;
      colors[o + 1] = c.g;
      colors[o + 2] = c.b;
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

export function capsule(a: Point2, b: Point2, width: number): THREE.Shape {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const shape = new THREE.Shape();
  shape.absarc(b[0], b[1], width / 2, ang - Math.PI / 2, ang + Math.PI / 2, false);
  shape.absarc(a[0], a[1], width / 2, ang + Math.PI / 2, ang + Math.PI * 1.5, false);
  shape.closePath();
  return shape;
}

export function ellipse(rx: number, ry: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.absellipse(0, 0, rx, ry, 0, Math.PI * 2, false, 0);
  return shape;
}

function hash3(a: number, b: number, c: number): number {
  const n = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

function fade(t: number): number {
  return t * t * (3 - 2 * t);
}

export function noise3(x: number, y: number, z: number): number {
  const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
  const ux = fade(x - fx), uy = fade(y - fy), uz = fade(z - fz);
  const c00 = lerp(hash3(fx, fy, fz), hash3(fx + 1, fy, fz), ux);
  const c10 = lerp(hash3(fx, fy + 1, fz), hash3(fx + 1, fy + 1, fz), ux);
  const c01 = lerp(hash3(fx, fy, fz + 1), hash3(fx + 1, fy, fz + 1), ux);
  const c11 = lerp(hash3(fx, fy + 1, fz + 1), hash3(fx + 1, fy + 1, fz + 1), ux);
  return lerp(lerp(c00, c10, uy), lerp(c01, c11, uy), uz);
}

export function roundedPolygon(points: [number, number][], radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n] ?? [0, 0];
    const cur = points[i] ?? [0, 0];
    const next = points[(i + 1) % n] ?? [0, 0];
    const toPrev = new THREE.Vector2(prev[0] - cur[0], prev[1] - cur[1]).normalize();
    const toNext = new THREE.Vector2(next[0] - cur[0], next[1] - cur[1]).normalize();
    const a = new THREE.Vector2(cur[0] + toPrev.x * radius, cur[1] + toPrev.y * radius);
    const b = new THREE.Vector2(cur[0] + toNext.x * radius, cur[1] + toNext.y * radius);
    if (i === 0) shape.moveTo(a.x, a.y);
    else shape.lineTo(a.x, a.y);
    shape.quadraticCurveTo(cur[0], cur[1], b.x, b.y);
  }
  shape.closePath();
  return shape;
}

export function clipBelow(points: THREE.Vector2[], maxY: number): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (!a || !b) continue;
    const aIn = a.y <= maxY;
    const bIn = b.y <= maxY;
    if (aIn) out.push(a.clone());
    if (aIn !== bIn) {
      const t = (maxY - a.y) / (b.y - a.y);
      out.push(new THREE.Vector2(a.x + (b.x - a.x) * t, maxY));
    }
  }
  return out;
}

interface FaceSpec {
  at: V3;
  normal: V3;
  size: number;
  expr: 'oh' | 'sleepy';
}

const UP = new THREE.Vector3(0, 1, 0);
const ORIGIN = new THREE.Vector3();

export class Builder {
  readonly root = new THREE.Group();
  readonly random: () => number;

  constructor(
    readonly detail: FoodDetail,
    seed: number,
    /** Leave out what the dish is served on (see FoodOptions.bare). */
    readonly bare = false,
  ) {
    this.random = rng(seed);
  }

  add(geometry: THREE.BufferGeometry, material: THREE.Material, at: V3 = [0, 0, 0], rot: V3 = [0, 0, 0], scale: V3 = [1, 1, 1], parent: THREE.Object3D = this.root): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...at);
    mesh.rotation.set(...rot);
    mesh.scale.set(...scale);
    parent.add(mesh);
    return mesh;
  }

  group(at: V3 = [0, 0, 0], rot: V3 = [0, 0, 0], scale = 1, parent: THREE.Object3D = this.root): THREE.Group {
    const g = new THREE.Group();
    g.position.set(...at);
    g.rotation.set(...rot);
    g.scale.setScalar(scale);
    parent.add(g);
    return g;
  }

  /** Rice body: a slightly shaded core plus instanced grains sampled over its surface. */
  rice(key: string, geometry: THREE.BufferGeometry, density: number, at: V3 = [0, 0, 0], rot: V3 = [0, 0, 0], parent: THREE.Object3D = this.root, skipBelow = -0.55): void {
    if (this.detail === 'low') {
      this.add(geometry, M.riceLow(), at, rot, [1, 1, 1], parent);
      return;
    }
    this.add(geometry, M.riceCore(), at, rot, [1, 1, 1], parent);
    const layout = grainLayout(key, geometry, density, skipBelow);
    const grains = new THREE.InstancedMesh(sharedGrainGeometry(), M.grain(), layout.length / 16);
    grains.instanceMatrix.array.set(layout);
    grains.instanceMatrix.needsUpdate = true;
    grains.computeBoundingSphere();
    grains.position.set(...at);
    grains.rotation.set(...rot);
    grains.castShadow = false;
    grains.receiveShadow = true;
    parent.add(grains);
  }

  face(spec: FaceSpec, parent: THREE.Object3D = this.root): void {
    const s = spec.size;
    const g = new THREE.Group();
    const normal = new THREE.Vector3(...spec.normal).normalize();
    const up = Math.abs(normal.y) > 0.95 ? new THREE.Vector3(0, 0, -1) : UP;
    g.position.set(...spec.at);
    g.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(normal, ORIGIN, up));
    parent.add(g);
    const eyeY = 0.1 * s;
    const eyeX = 0.42 * s;
    const mouthY = -0.13 * s;
    for (const x of [-eyeX, eyeX]) {
      if (spec.expr === 'sleepy') {
        this.add(sharedArc(), M.ink(), [x, eyeY + 0.04 * s, 0.04 * s], [0, 0, Math.PI], [0.13 * s, 0.13 * s, 0.13 * s], g);
      } else {
        this.add(sharedSphere(), M.ink(), [x, eyeY, 0.03 * s], [0, 0, 0], [0.15 * s, 0.19 * s, 0.07 * s], g);
        this.add(sharedLowSphere(), M.shine(), [x + 0.05 * s, eyeY + 0.07 * s, 0.09 * s], [0, 0, 0], [0.055 * s, 0.055 * s, 0.02 * s], g);
        this.add(sharedLowSphere(), M.shine(), [x - 0.05 * s, eyeY - 0.06 * s, 0.09 * s], [0, 0, 0], [0.025 * s, 0.025 * s, 0.01 * s], g);
      }
    }
    if (spec.expr === 'oh') this.add(sharedSphere(), M.mouth(), [0, mouthY, 0.03 * s], [0, 0, 0], [0.06 * s, 0.075 * s, 0.03 * s], g);
    else this.add(sharedArc(), M.ink(), [0, mouthY + 0.06 * s, 0.04 * s], [0, 0, Math.PI], [0.11 * s, 0.1 * s, 0.11 * s], g);
    this.add(sharedCircle(), M.blush(), [-0.66 * s, -0.04 * s, 0.035 * s], [0, 0, 0], [0.12 * s, 0.075 * s, 1], g);
    this.add(sharedCircle(), M.blush(), [0.66 * s, -0.04 * s, 0.035 * s], [0, 0, 0], [0.12 * s, 0.075 * s, 1], g);
  }
}

const primitives = new Map<string, THREE.BufferGeometry>();
const primitiveSet = new Set<THREE.BufferGeometry>();

function primitive(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  const hit = primitives.get(key);
  if (hit) return hit;
  const made = make();
  primitives.set(key, made);
  primitiveSet.add(made);
  return made;
}

const sharedSphere = (): THREE.BufferGeometry => primitive('sphere', () => new THREE.SphereGeometry(1, 14, 10));

const sharedLowSphere = (): THREE.BufferGeometry => primitive('low-sphere', () => new THREE.IcosahedronGeometry(1, 1));

export const sharedTinyBox = (): THREE.BufferGeometry => primitive('tiny-box', () => new THREE.BoxGeometry(1, 1, 1));

const sharedCircle = (): THREE.BufferGeometry => primitive('circle', () => new THREE.CircleGeometry(1, 20));

const sharedArc = (): THREE.BufferGeometry => primitive('arc', () => new THREE.TorusGeometry(1, 0.26, 6, 16, Math.PI));

function sharedGrainGeometry(): THREE.BufferGeometry {
  grainGeometry ??= new THREE.SphereGeometry(0.5, 6, 4).scale(0.068, 0.03, 0.034);
  return grainGeometry;
}

function surfaceSampler(geometry: THREE.BufferGeometry, random: () => number): { draw: (p: THREE.Vector3, n: THREE.Vector3) => void; totalArea: number } {
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const tris = pos.count / 3;
  const cumulative = new Float32Array(tris);
  const flatPos = pos instanceof THREE.BufferAttribute && pos.itemSize === 3 && !pos.normalized;
  const flatNor = nor instanceof THREE.BufferAttribute && nor.itemSize === 3 && !nor.normalized;
  const posArr = flatPos ? pos.array : null;
  const norArr = flatNor ? nor.array : null;
  let total = 0;
  if (posArr) {
    for (let i = 0, o = 0; i < tris; i++, o += 9) {
      const ax = posArr[o]!, ay = posArr[o + 1]!, az = posArr[o + 2]!;
      const bx = posArr[o + 3]! - ax, by = posArr[o + 4]! - ay, bz = posArr[o + 5]! - az;
      const cx = posArr[o + 6]! - ax, cy = posArr[o + 7]! - ay, cz = posArr[o + 8]! - az;
      const crx = by * cz - bz * cy, cry = bz * cx - bx * cz, crz = bx * cy - by * cx;
      total += Math.sqrt(crx * crx + cry * cry + crz * crz) / 2;
      cumulative[i] = total;
    }
  } else {
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < tris; i++) {
      a.fromBufferAttribute(pos, i * 3);
      b.fromBufferAttribute(pos, i * 3 + 1);
      c.fromBufferAttribute(pos, i * 3 + 2);
      total += b.sub(a).cross(c.sub(a)).length() / 2;
      cumulative[i] = total;
    }
  }
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const na = new THREE.Vector3(), nb = new THREE.Vector3(), nc = new THREE.Vector3();
  const draw = (p: THREE.Vector3, n: THREE.Vector3): void => {
    const x = random() * total;
    let lo = 0, hi = tris - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumulative[mid]! < x) lo = mid + 1;
      else hi = mid;
    }
    let u = random(), v = random();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    const w = 1 - u - v;
    if (posArr && norArr) {
      const o = lo * 9;
      p.set(
        posArr[o]! * w + posArr[o + 3]! * u + posArr[o + 6]! * v,
        posArr[o + 1]! * w + posArr[o + 4]! * u + posArr[o + 7]! * v,
        posArr[o + 2]! * w + posArr[o + 5]! * u + posArr[o + 8]! * v,
      );
      n.set(
        norArr[o]! * w + norArr[o + 3]! * u + norArr[o + 6]! * v,
        norArr[o + 1]! * w + norArr[o + 4]! * u + norArr[o + 7]! * v,
        norArr[o + 2]! * w + norArr[o + 5]! * u + norArr[o + 8]! * v,
      ).normalize();
    } else {
      a.fromBufferAttribute(pos, lo * 3);
      b.fromBufferAttribute(pos, lo * 3 + 1);
      c.fromBufferAttribute(pos, lo * 3 + 2);
      p.set(0, 0, 0).addScaledVector(a, w).addScaledVector(b, u).addScaledVector(c, v);
      na.fromBufferAttribute(nor, lo * 3);
      nb.fromBufferAttribute(nor, lo * 3 + 1);
      nc.fromBufferAttribute(nor, lo * 3 + 2);
      n.set(0, 0, 0).addScaledVector(na, w).addScaledVector(nb, u).addScaledVector(nc, v).normalize();
    }
  };
  return { draw, totalArea: total };
}

function grainLayout(key: string, geometry: THREE.BufferGeometry, density: number, skipBelow: number): Float32Array {
  const hit = grainLayouts.get(key);
  if (hit) return hit;
  const sample = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  if (!sample.getAttribute('normal')) sample.computeVertexNormals();
  const random = rng(hashString(key));
  const { draw, totalArea } = surfaceSampler(sample, random);
  const target = Math.round(Math.min(900, totalArea * density));
  const out = new Float32Array(target * 16);
  let written = 0;
  const p = new THREE.Vector3(), n = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), r = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const tilt = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const targetFloats = target * 16;
  for (let tries = 0; written < targetFloats && tries < target * 3; tries++) {
    draw(p, n);
    if (n.y < skipBelow) continue;
    r.set(random() - 0.5, random() - 0.5, random() - 0.5);
    t.crossVectors(n, r);
    if (t.lengthSq() < 1e-6) continue;
    t.normalize();
    b.crossVectors(t, n).normalize();
    basis.makeBasis(t, n, b);
    q.setFromRotationMatrix(basis);
    q.premultiply(tilt.setFromAxisAngle(t, (random() - 0.5) * 0.7));
    const k = 0.8 + random() * 0.4;
    s.set(k, 0.9 + random() * 0.3, k);
    p.addScaledVector(n, 0.004);
    m.compose(p, q, s);
    m.toArray(out, written);
    written += 16;
  }
  sample.dispose();
  const layout = written === out.length ? out : out.slice(0, written);
  grainLayouts.set(key, layout);
  return layout;
}

function prepareForMerge(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, withColor: boolean): THREE.BufferGeometry {
  // copy() skips the default shape clone() builds first; bounds are not merged, so drop the copied ones.
  const g = new THREE.BufferGeometry().copy(geometry);
  g.boundingBox = null;
  g.boundingSphere = null;
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv' && !(withColor && name === 'color')) g.deleteAttribute(name);
  }
  g.morphAttributes = {};
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const count = g.getAttribute('position').count;
  if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  if (withColor && !g.getAttribute('color')) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3));
  if (!g.index) {
    const index = new Uint32Array(count);
    for (let i = 0; i < count; i++) index[i] = i;
    g.setIndex(new THREE.BufferAttribute(index, 1));
  }
  g.clearGroups();
  g.applyMatrix4(matrix);
  return g;
}

export function compact(root: THREE.Group): THREE.Group {
  root.updateMatrixWorld(true);
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const out = new THREE.Group();
  const sources = new Set<THREE.BufferGeometry>();
  root.traverse((object) => {
    if (object instanceof THREE.InstancedMesh) {
      const inst = new THREE.InstancedMesh(object.geometry, object.material, object.count);
      inst.instanceMatrix.array.set(object.instanceMatrix.array);
      inst.applyMatrix4(object.matrixWorld);
      inst.castShadow = false;
      inst.receiveShadow = true;
      inst.computeBoundingBox();
      inst.computeBoundingSphere();
      out.add(inst);
      object.dispose();
      return;
    }
    if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) return;
    const material: THREE.Material = object.material;
    const withColor = material instanceof THREE.MeshStandardMaterial && material.vertexColors;
    const list = buckets.get(material) ?? [];
    list.push(prepareForMerge(object.geometry, object.matrixWorld, withColor));
    buckets.set(material, list);
    sources.add(object.geometry);
  });
  for (const [material, list] of buckets) {
    const joined = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    if (!joined) continue;
    const merged = weldVertices(joined);
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = material.userData.noShadow !== true;
    mesh.receiveShadow = true;
    out.add(mesh);
  }
  for (const g of sources) if (!primitiveSet.has(g)) g.dispose();
  return out;
}

export type Recipe = (b: Builder, variant: number | undefined) => void;

export function disposeCoreResources(): void {
  for (const material of materials.values()) material.dispose();
  materials.clear();
  for (const texture of textures.values()) texture.dispose();
  textures.clear();
  for (const geometry of primitives.values()) geometry.dispose();
  primitives.clear();
  primitiveSet.clear();
  grainGeometry?.dispose();
  grainGeometry = null;
  grainLayouts.clear();
}
