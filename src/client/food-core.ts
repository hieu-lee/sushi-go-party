import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { weldVertices } from './weld';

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

function rng(seed: number): () => number {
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

const noriTexture = (): THREE.Texture =>
  canvasTexture('tex:nori', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#1d2a1c';
    ctx.fillRect(0, 0, w, h);
    speckle(ctx, w, h, 900, ['#2f4a2c', '#0f160f', '#3c5a33'], [1, 4], 7);
    const r = rng(9);
    ctx.strokeStyle = '#33502f';
    for (let i = 0; i < 40; i++) {
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const y = r() * h;
      ctx.moveTo(0, y);
      ctx.lineTo(w, y + (r() - 0.5) * 30);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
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

const tamagoTexture = (): THREE.Texture =>
  canvasTexture('tex:tamago', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#ffd34d';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 7; i++) {
      const y = (i + 0.5) * (h / 7);
      ctx.fillStyle = i % 2 ? '#ffc93a' : '#ffe27a';
      ctx.fillRect(0, y - h / 14, w, h / 7);
      ctx.strokeStyle = '#e59a2c';
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, y + h / 14);
      for (let x = 0; x <= w; x += 16) ctx.lineTo(x, y + h / 14 + Math.sin(x * 0.07 + i) * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    speckle(ctx, w, h, 120, ['#d98a2a', '#fff2a8'], [1, 3], 11);
  });

const eelTexture = (): THREE.Texture =>
  canvasTexture('tex:eel', 512, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#7a3814');
    g.addColorStop(0.5, '#5c2a10');
    g.addColorStop(1, '#8b4519');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 7; i++) {
      ctx.fillStyle = '#2a1206';
      ctx.globalAlpha = 0.55;
      const x = 30 + i * 70;
      ctx.beginPath();
      ctx.ellipse(x, h / 2, 9, h * 0.55, 0.25, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    speckle(ctx, w, h, 160, ['#b9682e', '#341405'], [1, 4], 21);
  });

const squidTexture = (): THREE.Texture =>
  canvasTexture('tex:squid', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f7f3ea';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#d9d1c1';
    ctx.lineWidth = 2;
    for (let i = -h; i < w + h; i += 22) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + h * 0.6, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(i, h);
      ctx.lineTo(i + h * 0.6, 0);
      ctx.stroke();
    }
  });

const pineappleTexture = (): THREE.Texture =>
  canvasTexture('tex:pineapple', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f3b134';
    ctx.fillRect(0, 0, w, h);
    const step = 32;
    for (let y = 0; y <= h; y += step) {
      for (let x = 0; x <= w; x += step) {
        const ox = (y / step) % 2 ? step / 2 : 0;
        const g = ctx.createRadialGradient(x + ox, y, 2, x + ox, y, step * 0.62);
        g.addColorStop(0, '#ffd56b');
        g.addColorStop(1, '#c97d1d');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(x + ox, y - step / 2);
        ctx.lineTo(x + ox + step / 2, y);
        ctx.lineTo(x + ox, y + step / 2);
        ctx.lineTo(x + ox - step / 2, y);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#8a5214';
        ctx.fillRect(x + ox - 1.5, y - 1.5, 3, 3);
      }
    }
  });

const menuTexture = (): THREE.Texture =>
  canvasTexture('tex:menu', 512, 384, (ctx, w, h) => {
    ctx.fillStyle = '#fbf3df';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#d8c9a3';
    ctx.lineWidth = 4;
    ctx.strokeRect(14, 14, w / 2 - 28, h - 28);
    ctx.strokeRect(w / 2 + 14, 14, w / 2 - 28, h - 28);
    ctx.fillStyle = '#d65e42';
    ctx.font = '700 46px Outfit, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('MENU', w / 4, 78);
    const dots = ['#ff8a5c', '#1f6f5c', '#ffd34d', '#e5121f', '#6fb2ff', '#f7a1c4', '#5bd30f', '#c39e6f', '#4b0096'];
    dots.forEach((c, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const x = w / 2 + 60 + col * 72;
      const y = 76 + row * 100;
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(x, y, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#173d35';
      ctx.fillRect(x - 24, y + 36, 48, 5);
    });
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = '#173d3555';
      ctx.fillRect(48, 130 + i * 36, 130 - (i % 3) * 20, 6);
      ctx.fillStyle = '#d65e42aa';
      ctx.fillRect(196, 130 + i * 36, 22, 6);
    }
  });

const woodTexture = (): THREE.Texture =>
  canvasTexture('tex:food-wood', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#d6ad7b';
    ctx.fillRect(0, 0, w, h);
    const r = rng(41);
    for (let i = 0; i < 60; i++) {
      ctx.strokeStyle = r() > 0.5 ? '#b98a57' : '#e7c697';
      ctx.globalAlpha = 0.35 + r() * 0.4;
      ctx.lineWidth = 1 + r() * 2.5;
      const y = r() * h;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= w; x += 16) ctx.lineTo(x, y + Math.sin(x * 0.03 + i) * 3);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });

export const M = {
  rice: () => std('rice', '#fbf7ee', 0.6, { emissive: '#1e1a12', emissiveIntensity: 0.25 }),
  riceCore: () => std('rice-core', '#e8e0cf', 0.85),
  riceLow: () => std('rice-low', '#ffffff', 0.7, { map: riceTexture(), emissive: '#1e1a12', emissiveIntensity: 0.25 }),
  grain: () => noShadow(std('rice-grain', '#fffcf4', 0.42, { emissive: '#2a2519', emissiveIntensity: 0.3 })),
  nori: () => std('nori', '#ffffff', 0.5, { map: noriTexture() }),
  salmon: () => glaze('salmon', '#ffffff', { map: fishTexture('tex:salmon', ['#ff9a68', '#f2683f'], '#fff3e6', 7, 5), roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.25, sheen: 0.4, sheenColor: '#ffd0b0' }),
  tuna: () => glaze('tuna', '#ffffff', { map: fishTexture('tex:tuna', ['#e44a5d', '#c22d45'], '#ff9fae', 4, 13), roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.3 }),
  squid: () => glaze('squid', '#ffffff', { map: squidTexture(), roughness: 0.28, clearcoat: 0.9, sheen: 0.6, sheenColor: '#ffffff' }),
  tamago: () => std('tamago', '#ffffff', 0.55, { map: tamagoTexture() }),
  eel: () => glaze('eel', '#ffffff', { map: eelTexture(), roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 }),
  ink: () => noShadow(std('face-ink', '#1b1210', 0.2)),
  shine: () => noShadow(flat('face-shine', '#ffffff')),
  sclera: () => noShadow(flat('face-sclera', '#fffaf0')),
  blush: () => noShadow(flat('face-blush', '#ff7f96', { transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })),
  mouth: () => noShadow(std('face-mouth', '#7b2522', 0.4)),
  tongue: () => noShadow(std('face-tongue', '#ff8c8c', 0.5)),
  ivory: () => glaze('glaze-ivory', '#f6f0e2'),
  coral: () => glaze('glaze-coral', '#df5f45'),
  emerald: () => glaze('glaze-emerald', '#1e6b58'),
  lacquerRed: () => glaze('lacquer-red', '#b3281f', { roughness: 0.22 }),
  lacquerBlack: () => glaze('lacquer-black', '#191312', { roughness: 0.2 }),
  pinkDish: () => glaze('glaze-pink', '#f39bb4'),
  wood: () => std('food-wood', '#ffffff', 0.7, { map: woodTexture() }),
  darkWood: () => std('food-dark-wood', '#8a5a33', 0.6),
  cucumber: () => std('cucumber', '#4f9a35', 0.5),
  cucumberIn: () => std('cucumber-in', '#cfe59a', 0.5),
  avocado: () => std('avocado', '#b5cf62', 0.5),
  crab: () => std('crab', '#ff7b62', 0.55),
  tobiko: () => noShadow(glaze('tobiko', '#ff7426', { roughness: 0.2 })),
  sesame: () => noShadow(std('sesame', '#f3e5bd', 0.6)),
  scallion: () => noShadow(std('scallion', '#7cbd4f', 0.55)),
  leaf: () => std('leaf', '#3d8c3a', 0.5, { side: THREE.DoubleSide }),
  lettuce: () => std('lettuce', '#97cf5e', 0.55, { side: THREE.DoubleSide }),
  batter: () => std('batter', '#ffffff', 0.75, { vertexColors: true }),
  tail: () => glaze('shrimp-tail', '#ff5d3a', { roughness: 0.35 }),
  gyoza: () => std('gyoza', '#ffffff', 0.55, { vertexColors: true }),
  tofu: () => std('tofu', '#fbf6e9', 0.72, { emissive: '#211d14', emissiveIntensity: 0.15 }),
  edamame: () => std('edamame', '#84c43b', 0.48, { emissive: '#14200a', emissiveIntensity: 0.2 }),
  salt: () => noShadow(flat('salt', '#ffffff')),
  miso: () => glaze('miso', '#c48339', { roughness: 0.1, clearcoat: 1 }),
  wakame: () => noShadow(std('wakame', '#2b4a22', 0.4, { side: THREE.DoubleSide })),
  soy: () => glaze('soy-glass', '#3a1a0c', { roughness: 0.05, transparent: true, opacity: 0.94 }),
  soyLiquid: () => glaze('soy-liquid', '#1c0c05', { roughness: 0.04 }),
  teaGlaze: () => glaze('tea-glaze', '#ffffff', { vertexColors: true, roughness: 0.25 }),
  teaLiquid: () => glaze('tea-liquid', '#b9c95c', { roughness: 0.05 }),
  menuCover: () => std('menu-cover', '#c9402f', 0.55),
  menuPage: () => std('menu-page', '#ffffff', 0.8, { map: menuTexture() }),
  wasabi: () => std('wasabi', '#9fc943', 0.62, { emissive: '#131c06', emissiveIntensity: 0.3 }),
  custard: () => std('custard', '#f9d47c', 0.45, { emissive: '#2b1c04', emissiveIntensity: 0.15 }),
  caramel: () => glaze('caramel', '#8f3f12', { roughness: 0.08 }),
  cream: () => std('cream', '#fffaf0', 0.5),
  strawberry: () => glaze('strawberry', '#e4313a', { roughness: 0.3 }),
  seed: () => noShadow(std('seed', '#f5d36a', 0.5)),
  matcha: () => std('matcha', '#a3c25d', 0.82, { emissive: '#10180a', emissiveIntensity: 0.2 }),
  sakura: () => noShadow(std('sakura', '#ffc4d2', 0.6, { side: THREE.DoubleSide })),
  melonFlesh: () => std('melon-flesh', '#ff4d5e', 0.45),
  melonRind: () => std('melon-rind', '#f1f6d3', 0.5),
  melonSkin: () => glaze('melon-skin', '#2e8a3c', { roughness: 0.3 }),
  melonSeed: () => noShadow(std('melon-seed', '#1b1210', 0.2)),
  orange: () => std('orange-peel', '#ff9625', 0.45),
  orangeFlesh: () => glaze('orange-flesh', '#ff9a2e', { roughness: 0.3, clearcoat: 0.5 }),
  pith: () => std('orange-pith', '#ffe3b8', 0.6),
  pineapple: () => std('pineapple', '#ffffff', 0.6, { map: pineappleTexture() }),
  crown: () => std('pineapple-crown', '#4f9b3c', 0.5, { side: THREE.DoubleSide }),
  kraft: () => std('kraft', '#c69b69', 0.85),
  metal: () => std('handle-metal', '#c9c6bd', 0.3, { metalness: 0.9 }),
  silver: () => glaze('cloche', '#f3f1ec', { roughness: 0.18 }),
  kamaboko: () => std('kamaboko', '#ff9fb3', 0.6),
  rainbow: (i: number) => std(`rainbow-${i}`, ['#ff5d5d', '#ff9f43', '#ffd84d', '#62c46b', '#4fa3ff', '#9b6bff'][i] ?? '#fff', 0.55),
} as const;

export type V3 = [number, number, number];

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
  const colors = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const c = fn(v);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

export function noise3(x: number, y: number, z: number): number {
  const h = (a: number, b: number, c: number): number => {
    const n = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
  const tx = x - fx, ty = y - fy, tz = z - fz;
  const s = (t: number): number => t * t * (3 - 2 * t);
  const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
  const ux = s(tx), uy = s(ty), uz = s(tz);
  const c00 = lerp(h(fx, fy, fz), h(fx + 1, fy, fz), ux);
  const c10 = lerp(h(fx, fy + 1, fz), h(fx + 1, fy + 1, fz), ux);
  const c01 = lerp(h(fx, fy, fz + 1), h(fx + 1, fy, fz + 1), ux);
  const c11 = lerp(h(fx, fy + 1, fz + 1), h(fx + 1, fy + 1, fz + 1), ux);
  return lerp(lerp(c00, c10, uy), lerp(c01, c11, uy), uz);
}

export function slab(length: number, width: number, thick: number, drape: number, bulge = 0.4): THREE.BufferGeometry {
  return deform(new THREE.BoxGeometry(length, thick, width, 28, 3, 12), (v) => {
    const u = v.x / (length / 2);
    const w = v.z / (width / 2);
    v.z *= Math.sqrt(Math.max(0.08, 1 - Math.pow(Math.abs(u), 3.2)));
    const taper = 0.55 + 0.45 * (1 - u * u);
    v.y *= taper;
    if (v.y > 0) v.y += thick * bulge * (1 - w * w) * (1 - u * u);
    v.y -= drape * u * u + drape * 0.4 * w * w;
  });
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

export function extrudeCentered(shape: THREE.Shape, depth: number, bevel: number, curveSegments = 24): THREE.BufferGeometry {
  const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 5, curveSegments });
  geometry.translate(0, 0, -depth / 2);
  return geometry;
}

export type Expression = 'smile' | 'open' | 'happy' | 'wink' | 'calm' | 'cat' | 'oh' | 'sleepy';

interface FaceSpec {
  at: V3;
  normal: V3;
  size: number;
  expr?: Expression;
  /** White rims behind the eyes for faces on dark surfaces. */
  rim?: boolean;
  blush?: boolean;
  /** Up hint for the face plane (defaults to world up). */
  up?: V3;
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

  /** Scatter small instanced bits (sesame, tobiko, seeds) over a surface patch. */
  sprinkle(geometry: THREE.BufferGeometry, material: THREE.Material, points: V3[], scale: number, parent: THREE.Object3D = this.root): void {
    for (const p of points) {
      const mesh = this.add(geometry, material, p, [this.random() * 3, this.random() * 3, this.random() * 3], [scale, scale, scale], parent);
      mesh.userData.detail = true;
    }
  }

  face(spec: FaceSpec, parent: THREE.Object3D = this.root): void {
    const s = spec.size;
    const g = new THREE.Group();
    const normal = new THREE.Vector3(...spec.normal).normalize();
    const up = spec.up ? new THREE.Vector3(...spec.up) : Math.abs(normal.y) > 0.95 ? new THREE.Vector3(0, 0, -1) : UP;
    g.position.set(...spec.at);
    g.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(normal, ORIGIN, up));
    parent.add(g);
    const expr = spec.expr ?? 'smile';
    const eyeY = 0.1 * s;
    const eyeX = 0.42 * s;
    const openEye = (x: number): void => {
      if (spec.rim) this.add(sharedCircle(), M.sclera(), [x, eyeY, 0.02 * s], [0, 0, 0], [0.24 * s, 0.27 * s, 1], g);
      this.add(sharedSphere(), M.ink(), [x, eyeY, 0.03 * s], [0, 0, 0], [0.15 * s, 0.19 * s, 0.07 * s], g);
      this.add(sharedLowSphere(), M.shine(), [x + 0.05 * s, eyeY + 0.07 * s, 0.09 * s], [0, 0, 0], [0.055 * s, 0.055 * s, 0.02 * s], g);
      this.add(sharedLowSphere(), M.shine(), [x - 0.05 * s, eyeY - 0.06 * s, 0.09 * s], [0, 0, 0], [0.025 * s, 0.025 * s, 0.01 * s], g);
    };
    const arcEye = (x: number, down = false): void => {
      if (spec.rim) this.add(sharedCircle(), M.sclera(), [x, eyeY, 0.02 * s], [0, 0, 0], [0.22 * s, 0.16 * s, 1], g);
      this.add(sharedArc(), M.ink(), [x, eyeY - (down ? -0.04 : 0.05) * s, 0.04 * s], [0, 0, down ? Math.PI : 0], [0.13 * s, 0.13 * s, 0.13 * s], g);
    };
    if (expr === 'happy' || expr === 'cat') {
      arcEye(-eyeX);
      arcEye(eyeX);
    } else if (expr === 'wink') {
      openEye(-eyeX);
      arcEye(eyeX);
    } else if (expr === 'sleepy' || expr === 'calm') {
      arcEye(-eyeX, true);
      arcEye(eyeX, true);
    } else {
      openEye(-eyeX);
      openEye(eyeX);
    }
    const mouthY = -0.13 * s;
    if (expr === 'open' || expr === 'happy') {
      this.add(sharedHalfDisc(), M.mouth(), [0, mouthY + 0.03 * s, 0.035 * s], [0, 0, 0], [0.14 * s, 0.14 * s, 1], g);
      this.add(sharedHalfDisc(), M.tongue(), [0, mouthY - 0.04 * s, 0.04 * s], [0, 0, 0], [0.08 * s, 0.06 * s, 1], g);
    } else if (expr === 'cat') {
      this.add(sharedArc(), M.ink(), [-0.06 * s, mouthY + 0.04 * s, 0.04 * s], [0, 0, Math.PI], [0.065 * s, 0.065 * s, 0.065 * s], g);
      this.add(sharedArc(), M.ink(), [0.06 * s, mouthY + 0.04 * s, 0.04 * s], [0, 0, Math.PI], [0.065 * s, 0.065 * s, 0.065 * s], g);
    } else if (expr === 'oh') {
      this.add(sharedSphere(), M.mouth(), [0, mouthY, 0.03 * s], [0, 0, 0], [0.06 * s, 0.075 * s, 0.03 * s], g);
    } else {
      this.add(sharedArc(), M.ink(), [0, mouthY + 0.06 * s, 0.04 * s], [0, 0, Math.PI], [0.11 * s, 0.1 * s, 0.11 * s], g);
    }
    if (spec.blush !== false) {
      this.add(sharedCircle(), M.blush(), [-0.66 * s, -0.04 * s, 0.035 * s], [0, 0, 0], [0.12 * s, 0.075 * s, 1], g);
      this.add(sharedCircle(), M.blush(), [0.66 * s, -0.04 * s, 0.035 * s], [0, 0, 0], [0.12 * s, 0.075 * s, 1], g);
    }
  }
}

const primitives = new Map<string, THREE.BufferGeometry>();

function primitive(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  const hit = primitives.get(key);
  if (hit) return hit;
  const made = make();
  primitives.set(key, made);
  return made;
}

const sharedSphere = (): THREE.BufferGeometry => primitive('sphere', () => new THREE.SphereGeometry(1, 14, 10));

export const sharedLowSphere = (): THREE.BufferGeometry => primitive('low-sphere', () => new THREE.IcosahedronGeometry(1, 1));

export const sharedTinyBox = (): THREE.BufferGeometry => primitive('tiny-box', () => new THREE.BoxGeometry(1, 1, 1));

const sharedCircle = (): THREE.BufferGeometry => primitive('circle', () => new THREE.CircleGeometry(1, 20));

const sharedHalfDisc = (): THREE.BufferGeometry => primitive('half-disc', () => new THREE.CircleGeometry(1, 16, Math.PI, Math.PI));

const sharedArc = (): THREE.BufferGeometry => primitive('arc', () => new THREE.TorusGeometry(1, 0.26, 6, 16, Math.PI));

export const sharedBox = (): THREE.BufferGeometry => primitive('box', () => new RoundedBoxGeometry(1, 1, 1, 2, 0.18));

const sharedCylinder = (): THREE.BufferGeometry => primitive('cylinder', () => new THREE.CylinderGeometry(1, 1, 1, 16, 1));

function sharedGrainGeometry(): THREE.BufferGeometry {
  grainGeometry ??= new THREE.SphereGeometry(0.5, 6, 4).scale(0.068, 0.03, 0.034);
  return grainGeometry;
}

function triangleArea(geometry: THREE.BufferGeometry): number {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = g.getAttribute('position');
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let area = 0;
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    area += b.sub(a).cross(c.sub(a)).length() / 2;
  }
  if (g !== geometry) g.dispose();
  return area;
}

function surfaceSampler(geometry: THREE.BufferGeometry, random: () => number): (p: THREE.Vector3, n: THREE.Vector3) => void {
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const tris = pos.count / 3;
  const cumulative = new Float32Array(tris);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let total = 0;
  for (let i = 0; i < tris; i++) {
    a.fromBufferAttribute(pos, i * 3);
    b.fromBufferAttribute(pos, i * 3 + 1);
    c.fromBufferAttribute(pos, i * 3 + 2);
    total += b.sub(a).cross(c.sub(a)).length() / 2;
    cumulative[i] = total;
  }
  const na = new THREE.Vector3(), nb = new THREE.Vector3(), nc = new THREE.Vector3();
  return (p, n) => {
    const x = random() * total;
    let lo = 0, hi = tris - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((cumulative[mid] ?? 0) < x) lo = mid + 1;
      else hi = mid;
    }
    let u = random(), v = random();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    const w = 1 - u - v;
    a.fromBufferAttribute(pos, lo * 3);
    b.fromBufferAttribute(pos, lo * 3 + 1);
    c.fromBufferAttribute(pos, lo * 3 + 2);
    p.set(0, 0, 0).addScaledVector(a, w).addScaledVector(b, u).addScaledVector(c, v);
    na.fromBufferAttribute(nor, lo * 3);
    nb.fromBufferAttribute(nor, lo * 3 + 1);
    nc.fromBufferAttribute(nor, lo * 3 + 2);
    n.set(0, 0, 0).addScaledVector(na, w).addScaledVector(nb, u).addScaledVector(nc, v).normalize();
  };
}

function grainLayout(key: string, geometry: THREE.BufferGeometry, density: number, skipBelow: number): Float32Array {
  const hit = grainLayouts.get(key);
  if (hit) return hit;
  const sample = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  if (!sample.getAttribute('normal')) sample.computeVertexNormals();
  const random = rng(hashString(key));
  const draw = surfaceSampler(sample, random);
  const target = Math.round(Math.min(900, triangleArea(sample) * density));
  const out: number[] = [];
  const p = new THREE.Vector3(), n = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), r = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const tilt = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  for (let tries = 0; out.length / 16 < target && tries < target * 3; tries++) {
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
    out.push(...m.elements);
  }
  sample.dispose();
  const layout = new Float32Array(out);
  grainLayouts.set(key, layout);
  return layout;
}

function prepareForMerge(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, withColor: boolean): THREE.BufferGeometry {
  // A plain copy: clone() would first build a default shape of the source's class, only to overwrite it. Bounds are not
  // merged, so applyMatrix4 need not recompute copied ones.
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
  for (const g of sources) if (![...primitives.values()].includes(g)) g.dispose();
  return out;
}

export type Recipe = (b: Builder, variant: number | undefined) => void;

export function nigiriRice(b: Builder, key: string, parent?: THREE.Object3D, at: V3 = [0, 0, 0]): void {
  const body = deform(ellipsoid(0.36, 0.17, 0.2, 40, 24), (v) => {
    v.y = Math.max(v.y, -0.09) + 0.09;
    v.y *= 1 + 0.15 * Math.cos((v.x / 0.36) * Math.PI * 0.5);
  });
  b.rice(`nigiri-rice-${key}`, body, 900, at, [0, 0, 0], parent ?? b.root);
}

export function noriBand(b: Builder, width: number, rx: number, ry: number, at: V3, parent?: THREE.Object3D): void {
  const shape = new THREE.Shape();
  shape.absellipse(0, 0, rx + 0.022, ry + 0.022, Math.PI * 1.08, -Math.PI * 0.08, true, 0);
  shape.absellipse(0, 0, rx, ry, -Math.PI * 0.08, Math.PI * 1.08, false, 0);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false, curveSegments: 32 });
  geometry.translate(0, 0, -width / 2);
  b.add(geometry, M.nori(), at, [0, Math.PI / 2, 0], [1, 1, 1], parent ?? b.root);
}

export function disposeCoreResources(): void {
  for (const material of materials.values()) material.dispose();
  materials.clear();
  for (const texture of textures.values()) texture.dispose();
  textures.clear();
  for (const geometry of primitives.values()) geometry.dispose();
  primitives.clear();
  grainGeometry?.dispose();
  grainGeometry = null;
  grainLayouts.clear();
}
