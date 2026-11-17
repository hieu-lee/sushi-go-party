/**
 * Eel card: one long glazed unagi fillet over a rice pillow on a slatted wooden geta. The fillet's left end curls up
 * and its right end droops toward the board; its red-orange glaze sits over a tan flesh edge and a dark skin
 * underside. A wide nori band, tilted slightly, ties fillet and rice together right of centre. Left of the band the
 * rice dozes: closed eyes under thin brows, a small mouth with a green tongue at its corner, and blushing cheeks.
 * Eel has no card variants, so the variant argument is ignored.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { TessellateModifier } from 'three/examples/jsm/modifiers/TessellateModifier.js';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Builder, FoodDetail, Recipe, canvasTexture, glaze, noShadow, noise3, std } from '../food-core';

type Point2 = readonly [number, number];

/* ------------------------------------------------------------------------------------------------
 * Dimensions
 * ---------------------------------------------------------------------------------------------- */

/** Geta, from the floor up: two round feet along z, a round-ended bar under the front and back edges, then a tray. */
const FOOT_R = 0.05;
const FOOT_X = 0.31;
const FOOT_LEN = 0.5;
const BAR_LEN = 0.94;
const BAR_H = 0.08;
const BAR_D = 0.062;
const BAR_Y = 0.05;
const BAR_Z = 0.205;
const TRAY_W = 0.84;
const TRAY_D = 0.48;
const SLAB_Y = BAR_Y + BAR_H;
const SLAB_T = 0.022;
const SLAT_T = 0.008;
const FRAME = 0.032;
const FRAME_H = 0.018;
const SLATS = 7;
const BOARD_TOP = SLAB_Y + SLAB_T + SLAT_T;

/** Rice pillow in its own frame (base at y = 0), placed on the slats. */
const RICE = { halfW: 0.31, halfD: 0.182, height: 0.18, rim: 0.035, plan: 0.85, dome: 0.72, flare: 0.04, lump: 0.022 } as const;
const RICE_TILE_U = 8;
const RICE_TILE_V = 3;

/** Face window on the rice front, in the rice frame. The coat stays smooth inside it so the decals lie flush. */
const FACE = { x: -0.11, y: 0.105, roll: -0.07, halfW: 0.18, halfH: 0.085 } as const;

/** Fillet centreline, left curl tip to right drooping tip. The droop swings slightly forward, as on the card. */
const FILLET_POINTS: readonly (readonly [number, number, number])[] = [
  [-0.4, 0.6, -0.01], [-0.445, 0.53, -0.008], [-0.44, 0.465, -0.005], [-0.395, 0.42, 0], [-0.31, 0.395, 0],
  [-0.19, 0.387, 0], [-0.06, 0.39, 0], [0.06, 0.392, 0], [0.17, 0.382, 0], [0.26, 0.35, 0.004], [0.33, 0.302, 0.014],
  [0.39, 0.25, 0.028], [0.435, 0.214, 0.042], [0.47, 0.192, 0.054],
];
const FILLET = { halfWidth: 0.172, thickness: 0.1, topShare: 0.5, bulge: 0.012, cup: 0.02, capWidth: 0.06, capThick: 0.04, round: 0.45 } as const;

/** Nori band: a plane through `at`, tilted about z so the band leans right toward the bottom, as on the card. */
const BAND = { at: [0.1, 0.39], tilt: 0.14, width: 0.15, thickness: 0.009, gap: 0.0025, bottom: BOARD_TOP + 0.012 } as const;

/* ------------------------------------------------------------------------------------------------
 * Detail levels
 * ---------------------------------------------------------------------------------------------- */

interface DetailSpec {
  readonly riceRows: number;
  readonly riceCols: number;
  readonly filletRows: number;
  readonly filletCols: number;
  readonly bandSamples: number;
  readonly decalEdge: number;
  readonly decalCurve: number;
  readonly logSegments: number;
  /** Extras that vanish at opponent-plate scale: brows, blush marks, the tongue outline and wood bevels. */
  readonly fine: boolean;
}

const DETAIL: Readonly<Record<FoodDetail, DetailSpec>> = {
  high: { riceRows: 36, riceCols: 72, filletRows: 112, filletCols: 32, bandSamples: 72, decalEdge: 0.012, decalCurve: 10, logSegments: 24, fine: true },
  low: { riceRows: 18, riceCols: 36, filletRows: 52, filletCols: 16, bandSamples: 32, decalEdge: 0.02, decalCurve: 8, logSegments: 12, fine: false },
};

/* ------------------------------------------------------------------------------------------------
 * Small helpers
 * ---------------------------------------------------------------------------------------------- */

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const sgnPow = (v: number, e: number): number => Math.sign(v) * Math.pow(Math.abs(v), e);

const seeded = (seed: number): (() => number) => {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
};

const merge = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('eel: pieces with mismatched attributes cannot merge');
  return merged;
};

/** Vertex colour from a position and normal function, so pieces share one vertex-coloured material. */
function paintBy(geometry: THREE.BufferGeometry, color: (p: THREE.Vector3, n: THREE.Vector3) => THREE.Color): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(nor, i);
    color(p, n).toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** Index a (rows + 1) x (cols + 1) vertex grid; rows advance so that (row step x column step) faces outward. */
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

/**
 * Closed grid surface: the duplicated seam column shares one averaged normal, and the first and last rows (which
 * collapse to a point) take the given pole normals.
 */
function gridGeometry(rows: number, cols: number, position: Float32Array, uv: Float32Array, firstPole: THREE.Vector3, lastPole: THREE.Vector3): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(gridIndex(rows, cols));
  geometry.computeVertexNormals();
  const normal = geometry.getAttribute('normal');
  const n = new THREE.Vector3(), m = new THREE.Vector3();
  for (let i = 0; i <= rows; i++) {
    const a = i * (cols + 1);
    const b = a + cols;
    if (i === 0 || i === rows) {
      const pole = i === 0 ? firstPole : lastPole;
      for (let j = 0; j <= cols; j++) normal.setXYZ(a + j, pole.x, pole.y, pole.z);
      continue;
    }
    n.fromBufferAttribute(normal, a).add(m.fromBufferAttribute(normal, b)).normalize();
    normal.setXYZ(a, n.x, n.y, n.z);
    normal.setXYZ(b, n.x, n.y, n.z);
  }
  return geometry;
}

/* ------------------------------------------------------------------------------------------------
 * Textures and materials (cache keys carry the dish name)
 * ---------------------------------------------------------------------------------------------- */

/** Tileable rice grains: a colour map and a matching height map for the bump. */
function paintRice(ctx: CanvasRenderingContext2D, w: number, h: number, bump: boolean): void {
  ctx.fillStyle = bump ? '#505050' : '#ebe6cf';
  ctx.fillRect(0, 0, w, h);
  const rand = seeded(47);
  for (let i = 0; i < 170; i++) {
    const x = rand() * w, y = rand() * h, len = 22 + rand() * 14, wid = 10 + rand() * 5, rot = rand() * Math.PI, tone = rand();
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
          g.addColorStop(0, tone > 0.5 ? '#fffdf3' : '#fbf9ee');
          g.addColorStop(0.6, '#f3efdc');
          g.addColorStop(1, '#ddd7bd');
        }
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(0, 0, len, wid, 0, 0, Math.PI * 2);
        ctx.fill();
        if (!bump) {
          ctx.strokeStyle = 'rgba(160, 156, 120, 0.2)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }
}

/** Height of the fillet cross-section at ring angle psi: +1 on top, -1 underneath. */
const ringUp = (psi: number): number => sgnPow(Math.sin(psi), FILLET.round);

/** Cross-section layers by ring height: glaze above GLAZE_UP, dark skin below SKIN_UP, tan flesh between. */
const GLAZE_UP = 0.6;
const SKIN_UP = -0.48;
const BLEND = 0.07;

/**
 * Fillet strip: u runs along the fillet, v around its cross-section (v = 0 at the front edge, 0.25 on top, 0.5 at
 * the back edge, 0.75 underneath). Glaze on top, tan flesh along both edges, dark skin underneath. The glaze is
 * mottled with darker patches and caramelised orange flecks, with soft white gloss dashes along its front edge.
 */
function paintFillet(ctx: CanvasRenderingContext2D, w: number, h: number, bump: boolean): void {
  const rowOfPsi = (psi: number): number => (1 - psi / (Math.PI * 2)) * h;
  const glazeTop = new THREE.Color('#d03400'), glazeEdge = new THREE.Color('#981400');
  const cream = new THREE.Color('#f3d4b0'), tan = new THREE.Color('#dca37c'), tanLow = new THREE.Color('#b9805a');
  const skin = new THREE.Color('#30241d'), sheen = new THREE.Color('#62544d');
  const c = new THREE.Color(), t = new THREE.Color();
  for (let y = 0; y < h; y++) {
    const up = ringUp((1 - (y + 0.5) / h) * Math.PI * 2);
    const glazeAmount = smoothstep(GLAZE_UP - BLEND, GLAZE_UP + BLEND, up);
    const skinAmount = 1 - smoothstep(SKIN_UP - BLEND, SKIN_UP + BLEND, up);
    if (bump) {
      const level = Math.round(128 - 50 * (1 - glazeAmount) * (1 - skinAmount));
      ctx.fillStyle = `rgb(${level}, ${level}, ${level})`;
    } else {
      t.copy(tanLow).lerp(tan, smoothstep(SKIN_UP, 0, up)).lerp(cream, smoothstep(GLAZE_UP - 0.3, GLAZE_UP, up));
      c.copy(glazeEdge).lerp(glazeTop, smoothstep(GLAZE_UP, 0.97, up));
      t.lerp(c, glazeAmount);
      c.copy(skin).lerp(sheen, Math.max(0, 1 - Math.abs(up + 0.8) / 0.12) * 0.7);
      t.lerp(c, skinAmount);
      ctx.fillStyle = `#${t.getHexString()}`;
    }
    ctx.fillRect(0, y, w, 1);
  }
  // The glaze spans psi from its front edge to its back edge (psi = pi minus the same angle).
  const glazeEdgePsi = Math.asin(Math.pow(GLAZE_UP - BLEND, 1 / FILLET.round));
  const top = Math.floor(rowOfPsi(Math.PI - glazeEdgePsi)), bottom = Math.ceil(rowOfPsi(glazeEdgePsi));
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, w, bottom - top);
  ctx.clip();
  const rand = seeded(73);
  const blob = (x: number, y: number, rx: number, ry: number, color: string, alpha: number): void => {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  };
  for (let i = 0; i < 90; i++) {
    const r = 10 + rand() * 26;
    blob(rand() * w, top + rand() * (bottom - top), r, r * 0.6, bump ? '#3c3c3c' : rand() > 0.5 ? '#7c0800' : '#a81400', bump ? 0.25 : 0.34);
  }
  for (let i = 0; i < 1300; i++) {
    const r = 1.5 + rand() * 4.5;
    const tone = rand();
    blob(rand() * w, top + rand() * (bottom - top), r, r * (0.5 + rand() * 0.4), bump ? '#ffffff' : tone > 0.7 ? '#ff7a12' : tone > 0.3 ? '#f05410' : '#dc3a08', bump ? 0.35 : 0.3 + rand() * 0.45);
  }
  if (!bump) {
    // Gloss dashes just inside the front edge of the glaze, plus sparse flecks over the top.
    for (let i = 0; i < 34; i++) {
      const y = rowOfPsi(glazeEdgePsi + 0.08 + rand() * 0.14);
      blob(0.06 * w + rand() * 0.9 * w, y, 5 + rand() * 11, 1.6 + rand() * 1.6, '#fff4e6', 0.6 + rand() * 0.3);
    }
    for (let i = 0; i < 14; i++) {
      const y = rowOfPsi(glazeEdgePsi + 0.3 + rand() * 1.9);
      blob(0.06 * w + rand() * 0.9 * w, y, 1.5 + rand() * 2.5, 1 + rand() * 1.2, '#fff1e0', 0.5);
    }
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

const noriTexture = (): THREE.Texture =>
  canvasTexture('tex:eel-nori', 128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#121116';
    ctx.fillRect(0, 0, w, h);
    const rand = seeded(19);
    for (let i = 0; i < 320; i++) {
      ctx.fillStyle = rand() > 0.35 ? '#25232c' : '#060608';
      ctx.globalAlpha = 0.6;
      ctx.fillRect(Math.floor(rand() * w), Math.floor(rand() * h), 1 + Math.floor(rand() * 3), 1);
    }
    ctx.globalAlpha = 1;
  });

/** Tileable wood grain running along u; the piece colour comes from vertex colours. */
const woodTexture = (): THREE.Texture =>
  canvasTexture('tex:eel-wood', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f8eee2';
    ctx.fillRect(0, 0, w, h);
    const rand = seeded(29);
    for (let i = 0; i < 46; i++) {
      ctx.strokeStyle = ['#e3caae', '#fffaf3', '#d7ba98'][Math.floor(rand() * 3)] ?? '#e3caae';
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
    std('eel-rice', '#ffffff', 0.8, {
      map: canvasTexture('tex:eel-rice', 512, 512, (ctx, w, h) => paintRice(ctx, w, h, false)),
      bumpMap: canvasTexture('tex:eel-rice-bump', 512, 512, (ctx, w, h) => paintRice(ctx, w, h, true), false),
      bumpScale: 0.3,
      vertexColors: true,
      emissive: '#1e1a12',
      emissiveIntensity: 0.28,
    }),
  fillet: () =>
    glaze('eel-fillet', '#ffffff', {
      map: canvasTexture('tex:eel-fillet', 1024, 512, (ctx, w, h) => paintFillet(ctx, w, h, false)),
      bumpMap: canvasTexture('tex:eel-fillet-bump', 1024, 512, (ctx, w, h) => paintFillet(ctx, w, h, true), false),
      bumpScale: 0.4,
      roughness: 0.38,
      clearcoat: 0.8,
      clearcoatRoughness: 0.16,
      envMapIntensity: 0.7,
    }),
  nori: () => std('eel-nori', '#ffffff', 0.45, { map: noriTexture() }),
  face: () => noShadow(std('eel-face', '#ffffff', 0.55, { vertexColors: true })),
  wood: () => std('eel-wood', '#ffffff', 0.62, { map: woodTexture(), vertexColors: true }),
} as const;

/* ------------------------------------------------------------------------------------------------
 * Geta board
 * ---------------------------------------------------------------------------------------------- */

/** Round log along +y with softened end edges and lighter end grain; UVs swapped so the grain runs along it. */
function log(radius: number, length: number, segments: number, side: string, end: string): THREE.BufferGeometry {
  const e = 0.007, hl = length / 2;
  const geometry = new THREE.LatheGeometry(
    [[0, -hl], [radius - e, -hl], [radius, -hl + e], [radius, hl - e], [radius - e, hl], [0, hl]].map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  );
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * 2, uv.getX(i));
  const sideColor = new THREE.Color(side), endColor = new THREE.Color(end), c = new THREE.Color();
  return paintBy(geometry, (_p, n) => c.copy(sideColor).lerp(endColor, smoothstep(0.5, 0.9, Math.abs(n.y))));
}

/** Box with lighter ends (faces pointing along x), so the bar ends read as rounded caps. */
function bar(detail: DetailSpec): THREE.BufferGeometry {
  const geometry = new RoundedBoxGeometry(BAR_LEN, BAR_H, BAR_D, detail.fine ? 4 : 2, 0.03);
  const body = new THREE.Color('#a9592a'), end = new THREE.Color('#cf8a58'), c = new THREE.Color();
  return paintBy(geometry, (_p, n) => c.copy(body).lerp(end, smoothstep(0.4, 0.85, Math.abs(n.x))));
}

function board(b: Builder, detail: DetailSpec): void {
  const wood = mat.wood();
  const box = (w: number, h: number, d: number, radius: number, hex: string): THREE.BufferGeometry => {
    const color = new THREE.Color(hex);
    return paintBy(detail.fine ? new RoundedBoxGeometry(w, h, d, 1, radius) : new THREE.BoxGeometry(w, h, d), () => color);
  };
  const foot = log(FOOT_R, FOOT_LEN, detail.logSegments, '#bf7442', '#df9e6e').rotateX(Math.PI / 2);
  for (const x of [-FOOT_X, FOOT_X]) b.add(foot, wood, [x, FOOT_R, 0]);
  const rail = bar(detail);
  for (const z of [-BAR_Z, BAR_Z]) b.add(rail, wood, [0, BAR_Y + BAR_H / 2, z]);
  b.add(box(TRAY_W, SLAB_T, TRAY_D, 0.007, '#a25a2e'), wood, [0, SLAB_Y + SLAB_T / 2, 0]);
  const frameY = SLAB_Y + SLAB_T + FRAME_H / 2;
  const across = box(TRAY_W, FRAME_H, FRAME, 0.005, '#d69466');
  for (const z of [-1, 1]) b.add(across, wood, [0, frameY, z * (TRAY_D / 2 - FRAME / 2)]);
  const along = box(FRAME, FRAME_H, TRAY_D - FRAME * 2, 0.005, '#d69466');
  for (const x of [-1, 1]) b.add(along, wood, [x * (TRAY_W / 2 - FRAME / 2), frameY, 0]);
  const innerD = TRAY_D - FRAME * 2;
  const pitch = innerD / SLATS;
  const slat = box(TRAY_W - FRAME * 2 - 0.004, SLAT_T, pitch - 0.012, 0.003, '#e2a77c');
  for (let i = 0; i < SLATS; i++) b.add(slat, wood, [0, SLAB_Y + SLAB_T + SLAT_T / 2, -innerD / 2 + pitch * (i + 0.5)]);
}

/* ------------------------------------------------------------------------------------------------
 * Rice pillow
 * ---------------------------------------------------------------------------------------------- */

/** Ring scale and height for latitude phi in [-pi/2, pi/2]: a rounded foot rim, then a pillow dome. */
function riceRing(phi: number): { readonly ring: number; readonly y: number } {
  const s = Math.sin(phi);
  if (s < 0) return { ring: sgnPow(Math.cos(phi), 0.3), y: RICE.rim * (1 + sgnPow(s, 0.3)) };
  return { ring: sgnPow(Math.cos(phi), RICE.dome), y: RICE.rim + (RICE.height - RICE.rim) * sgnPow(s, RICE.dome) };
}

const flare = (y: number): number => 1 + RICE.flare * (1 - y / RICE.height);

/** Ring scale of the smooth pillow at height y, for y above the foot rim (the inverse of riceRing's dome). */
function domeRing(y: number): number {
  const s = Math.pow(Math.min(1, Math.max(0, (y - RICE.rim) / (RICE.height - RICE.rim))), 1 / RICE.dome);
  return Math.pow(Math.max(0, 1 - s * s), RICE.dome / 2) * flare(y);
}

/** Front surface depth of the smooth pillow at (x, y), for y above the foot rim. */
function frontZ(x: number, y: number): number {
  const ring = domeRing(y);
  const n = 2 / RICE.plan;
  const across = Math.min(1, Math.abs(x) / (RICE.halfW * ring));
  return RICE.halfD * ring * Math.pow(Math.max(0, 1 - Math.pow(across, n)), 1 / n);
}

function frontNormal(x: number, y: number, out: THREE.Vector3): THREE.Vector3 {
  const e = 1e-4;
  const dzdx = (frontZ(x + e, y) - frontZ(x - e, y)) / (2 * e);
  const dzdy = (frontZ(x, y + e) - frontZ(x, y - e)) / (2 * e);
  return out.set(-dzdx, -dzdy, 1).normalize();
}

/** Face-local point (before roll) to the rice frame. */
function facePoint(lx: number, ly: number): Point2 {
  const c = Math.cos(FACE.roll), s = Math.sin(FACE.roll);
  return [FACE.x + lx * c - ly * s, FACE.y + lx * s + ly * c];
}

/** 1 inside the face window on the front, 0 elsewhere, with a soft edge. */
function faceMask(x: number, y: number, z: number): number {
  const across = 1 - smoothstep(FACE.halfW, FACE.halfW + 0.035, Math.abs(x - FACE.x));
  const up = 1 - smoothstep(FACE.halfH, FACE.halfH + 0.03, Math.abs(y - FACE.y));
  return across * up * smoothstep(0.01, 0.05, z);
}

/**
 * True where (x, y) lies on the lump-free part of the face window, above the foot rim and clear of the pillow's
 * silhouette (where frontZ would clamp to zero and a decal would float beside the rice).
 */
function onFaceWindow(x: number, y: number): boolean {
  return y > RICE.rim && Math.abs(x) < 0.95 * RICE.halfW * domeRing(y) && faceMask(x, y, frontZ(x, y)) === 1;
}

/**
 * Rice pillow with clumpy lumps outside the face window, grain UVs (seam at the back) and vertex shading: darker at
 * the foot and under the fillet's overhang.
 */
function riceGeometry({ riceRows: rows, riceCols: cols }: DetailSpec): THREE.BufferGeometry {
  const stride = cols + 1;
  const position = new Float32Array((rows + 1) * stride * 3);
  const uv = new Float32Array((rows + 1) * stride * 2);
  const colors = new Float32Array((rows + 1) * stride * 3);
  const n = RICE.plan;
  for (let i = 0; i <= rows; i++) {
    const { ring, y } = riceRing(-Math.PI / 2 + (Math.PI * i) / rows);
    const k0 = ring * flare(y);
    for (let j = 0; j <= cols; j++) {
      const theta = Math.PI - (Math.PI * 2 * (j % cols)) / cols;
      const x0 = RICE.halfW * k0 * sgnPow(Math.sin(theta), n);
      const z0 = RICE.halfD * k0 * sgnPow(Math.cos(theta), n);
      const lump = (noise3(x0 * 18 + 3.1, y * 18, z0 * 18) - 0.5) * 0.8 + (noise3(x0 * 46, y * 46 + 1.7, z0 * 46) - 0.5) * 0.45;
      const amp = RICE.lump * (1 - faceMask(x0, y, z0)) * smoothstep(0.004, RICE.rim, y);
      const k = 1 + amp * lump;
      const v = i * stride + j;
      position.set([x0 * k, y, z0 * k], v * 3);
      uv.set([(j / cols) * RICE_TILE_U, (i / rows) * RICE_TILE_V], v * 2);
      const foot = 0.82 + 0.18 * smoothstep(0, 0.05, y);
      const overhang = 1 - 0.18 * smoothstep(RICE.height - 0.05, RICE.height - 0.012, y);
      const shade = Math.min(1, (1 + 3.5 * amp * lump) * foot * overhang);
      colors.set([shade, shade, shade * 0.98], v * 3);
    }
  }
  const geometry = gridGeometry(rows, cols, position, uv, new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 1, 0));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/* ------------------------------------------------------------------------------------------------
 * Fillet
 * ---------------------------------------------------------------------------------------------- */

const roundEnd = (d: number, cap: number): number => (d >= cap ? 1 : Math.sqrt(Math.max(0, 1 - (1 - d / cap) ** 2)));

/**
 * The fillet as a closed tube around a spline: a squarish cross-section, domed on top, whose front and back edges
 * sag onto the rice. It is widest over the rice, stays broad into the left curl and tapers to a point on the right.
 * The cross-section's across axis is world z made perpendicular to the tangent, and its up axis completes the frame.
 */
function filletGeometry({ filletRows: rows, filletCols: cols }: DetailSpec): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(FILLET_POINTS.map(([x, y, z]) => new THREE.Vector3(x, y, z)), false, 'centripetal');
  curve.arcLengthDivisions = 400;
  const total = curve.getLength();
  const stride = cols + 1;
  const position = new Float32Array((rows + 1) * stride * 3);
  const uv = new Float32Array((rows + 1) * stride * 2);
  const p = new THREE.Vector3(), t = new THREE.Vector3(), side = new THREE.Vector3(), normal = new THREE.Vector3();
  const first = new THREE.Vector3(), last = new THREE.Vector3();
  for (let r = 0; r <= rows; r++) {
    const u = r / rows;
    curve.getPointAt(u, p);
    curve.getTangentAt(u, t);
    if (r === 0) first.copy(t).negate();
    if (r === rows) last.copy(t);
    side.set(0, 0, 1).addScaledVector(t, -t.z).normalize();
    normal.crossVectors(side, t);
    const end = Math.min(u, 1 - u) * total;
    const fw = roundEnd(end, FILLET.capWidth);
    const ft = roundEnd(end, FILLET.capThick);
    const curl = 1 - smoothstep(0, 0.2, u), droop = smoothstep(0.6, 1, u);
    const hw = FILLET.halfWidth * (1 - 0.38 * curl) * (1 - 0.72 * droop) * fw;
    const th = FILLET.thickness * (1 - 0.55 * curl * curl) * (1 - 0.45 * droop) * ft;
    for (let c = 0; c <= cols; c++) {
      const psi = (Math.PI * 2 * (c % cols)) / cols;
      const across = sgnPow(Math.cos(psi), FILLET.round);
      const up = ringUp(psi);
      let off = (up > 0 ? th * FILLET.topShare : th * (1 - FILLET.topShare)) * up - FILLET.cup * across * across * fw;
      if (up > 0) off += FILLET.bulge * ft * (1 - across * across) * up;
      const v = r * stride + c;
      const w = hw * across;
      position.set([p.x + normal.x * off + side.x * w, p.y + normal.y * off + side.y * w, p.z + normal.z * off + side.z * w], v * 3);
      uv.set([u, c / cols], v * 2);
    }
  }
  return gridGeometry(rows, cols, position, uv, first, last);
}

/* ------------------------------------------------------------------------------------------------
 * Nori band
 * ---------------------------------------------------------------------------------------------- */

/** Band frame to world: the band plane is x = 0 in the band frame. */
const bandMatrix = (): THREE.Matrix4 =>
  new THREE.Matrix4().makeRotationZ(BAND.tilt).setPosition(BAND.at[0], BAND.at[1], 0);

/**
 * The part of a geometry inside the band's slab (|x| <= half the band width in the band frame), projected onto the
 * band plane as (z, y) points: every vertex inside the slab plus every edge crossing of its two faces. Their convex
 * hull bounds the surface across the whole band width, so nothing pokes through the band at its edges.
 */
function bandSection(geometry: THREE.BufferGeometry, toBand: THREE.Matrix4): THREE.Vector2[] {
  const half = BAND.width / 2;
  const pos = geometry.getAttribute('position');
  const local = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  const out: THREE.Vector2[] = [];
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(toBand).toArray(local, i * 3);
    if (Math.abs(v.x) <= half) out.push(new THREE.Vector2(v.z, v.y));
  }
  const index = geometry.getIndex();
  const count = index ? index.count : pos.count;
  const vertex = (k: number): number => (index ? index.getX(k) : k);
  for (let tri = 0; tri < count; tri += 3) {
    for (let e = 0; e < 3; e++) {
      const a = vertex(tri + e) * 3;
      const c = vertex(tri + ((e + 1) % 3)) * 3;
      for (const face of [-half, half]) {
        const xa = (local[a] ?? 0) - face, xc = (local[c] ?? 0) - face;
        if (xa < 0 === xc < 0) continue;
        const k = xa / (xa - xc);
        const lerp = (o: number): number => (local[a + o] ?? 0) + ((local[c + o] ?? 0) - (local[a + o] ?? 0)) * k;
        out.push(new THREE.Vector2(lerp(2), lerp(1)));
      }
    }
  }
  return out;
}

/** 2D convex hull (monotone chain), counter-clockwise. */
function convexHull(points: readonly THREE.Vector2[]): THREE.Vector2[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: readonly THREE.Vector2[]): THREE.Vector2[] => {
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
function clipAbove(polygon: readonly THREE.Vector2[], minY: number): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length] ?? a;
    if (a.y >= minY) out.push(a);
    if (a.y >= minY !== b.y >= minY) out.push(new THREE.Vector2(a.x + ((b.x - a.x) * (minY - a.y)) / (b.y - a.y), minY));
  });
  return out;
}

/**
 * A taut strip in the tilted band plane, wrapped up the rice front, over the fillet and down the rice back. It follows
 * the convex hull of the dish within the band's width, so it bridges the crease under the fillet's edges.
 */
function bandGeometry(sections: readonly THREE.Vector2[], samples: number): THREE.BufferGeometry {
  const cut = (BAND.bottom - BAND.at[1]) / Math.cos(BAND.tilt);
  const hull = clipAbove(convexHull(sections), cut);
  const onCut = (p: THREE.Vector2): boolean => Math.abs(p.y - cut) < 1e-6;
  // Walk counter-clockwise from the front cut point: up the front, over the top, down the back.
  let start = -1;
  hull.forEach((p, i) => {
    if (onCut(p) && (start < 0 || p.x > (hull[start]?.x ?? -Infinity))) start = i;
  });
  const front = hull[start];
  if (!front) throw new Error('eel: nori band plane misses the dish');
  const chain = [front];
  for (let k = 1; k < hull.length; k++) {
    const p = hull[(start + k) % hull.length] ?? front;
    chain.push(p);
    if (onCut(p)) break;
  }
  const path = new THREE.Path().setFromPoints(chain).getSpacedPoints(samples);
  const centre = hull.reduce((sum, p) => sum.add(p), new THREE.Vector2()).divideScalar(hull.length);
  const outer: THREE.Vector2[] = [], inner: THREE.Vector2[] = [];
  path.forEach((p, i) => {
    const before = path[Math.max(0, i - 2)] ?? p;
    const after = path[Math.min(path.length - 1, i + 2)] ?? p;
    const n = new THREE.Vector2(after.y - before.y, before.x - after.x).normalize();
    if (n.dot(p.clone().sub(centre)) < 0) n.negate();
    inner.push(new THREE.Vector2(-(p.x + n.x * BAND.gap), p.y + n.y * BAND.gap));
    outer.push(new THREE.Vector2(-(p.x + n.x * (BAND.gap + BAND.thickness)), p.y + n.y * (BAND.gap + BAND.thickness)));
  });
  const shape = new THREE.Shape([...outer, ...inner.reverse()]);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: BAND.width, bevelEnabled: false });
  geometry.translate(0, 0, -BAND.width / 2).rotateY(Math.PI / 2).applyMatrix4(bandMatrix());
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 4, uv.getY(i) * 4);
  return toCreasedNormals(geometry, Math.PI / 4);
}

/* ------------------------------------------------------------------------------------------------
 * Face decals, drawn flat in face coordinates and laid onto the rice front
 * ---------------------------------------------------------------------------------------------- */

interface DecalSpec {
  readonly shape: THREE.Shape;
  /** Shape origin in face coordinates (before the face roll). */
  readonly at: Point2;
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
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i), ly = pos.getY(i);
    spec.color(lx, ly).toArray(colors, i * 3);
    const [x, y] = facePoint(spec.at[0] + lx, spec.at[1] + ly);
    if (!onFaceWindow(x, y)) throw new Error(`eel: face decal leaves the smooth rice front at (${x.toFixed(3)}, ${y.toFixed(3)})`);
    frontNormal(x, y, n);
    pos.setXYZ(i, x + n.x * spec.lift, y + n.y * spec.lift, frontZ(x, y) + n.z * spec.lift);
    n.toArray(normals, i * 3);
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

/** Brush stroke along a polyline, full width in the middle and tapering toward both ends. */
function taperedStroke(points: readonly Point2[], width: number): THREE.Shape {
  const left: THREE.Vector2[] = [], right: THREE.Vector2[] = [];
  points.forEach(([x, y], i) => {
    const prev = points[Math.max(0, i - 1)] ?? [x, y];
    const next = points[Math.min(points.length - 1, i + 1)] ?? [x, y];
    const t = new THREE.Vector2(next[0] - prev[0], next[1] - prev[1]).normalize();
    const half = (width / 2) * Math.pow(Math.max(0.2, Math.sin((Math.PI * i) / (points.length - 1))), 0.55);
    left.push(new THREE.Vector2(x - t.y * half, y + t.x * half));
    right.push(new THREE.Vector2(x + t.y * half, y - t.x * half));
  });
  return new THREE.Shape([...left, ...right.reverse()]);
}

function ellipse(rx: number, ry: number, rotation = 0): THREE.Shape {
  const shape = new THREE.Shape();
  shape.absellipse(0, 0, rx, ry, 0, Math.PI * 2, false, rotation);
  return shape;
}

/** Arc of `count + 1` points across `width`, sagging by `dip` in the middle (negative dip arches up). */
const arc = (width: number, dip: number, count = 10): Point2[] =>
  Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count - 0.5;
    return [t * width, -dip * (1 - 4 * t * t)];
  });

const EYE_X = 0.078;
const EYE_Y = 0.014;
const BLUSH_X = 0.108;
const BLUSH_Y = -0.017;
const MOUTH: Point2 = [-0.013, -0.024];
const TONGUE: Point2 = [0.021, -0.04];

/** The card face: closed sleepy eyes under thin brows, a small smile with a green tongue at its corner, pink cheeks. */
function faceGeometry(detail: DetailSpec): THREE.BufferGeometry {
  const solid = (hex: string): (() => THREE.Color) => {
    const c = new THREE.Color(hex);
    return () => c;
  };
  const ink = solid('#7a1c17');
  const blushRx = 0.03, blushRy = 0.019;
  const blushCore = new THREE.Color('#e9677b'), riceTone = new THREE.Color('#efe9d4'), blushMix = new THREE.Color();
  const blush = (x: number, y: number): THREE.Color => blushMix.copy(blushCore).lerp(riceTone, smoothstep(0.35, 1, Math.hypot(x / blushRx, y / blushRy)));
  const tongueTop = new THREE.Color('#b6e45c'), tongueLow = new THREE.Color('#79b832'), tongueMix = new THREE.Color();
  const tongue = (_x: number, y: number): THREE.Color => tongueMix.copy(tongueLow).lerp(tongueTop, smoothstep(-0.012, 0.01, y));
  const specs: DecalSpec[] = [];
  for (const side of [-1, 1]) {
    specs.push(
      { shape: ellipse(blushRx, blushRy), at: [side * BLUSH_X, BLUSH_Y], lift: 0.001, color: blush },
      { shape: taperedStroke(arc(0.076, 0.013), 0.0138), at: [side * EYE_X, EYE_Y], lift: 0.0022, color: ink },
    );
    if (!detail.fine) continue;
    specs.push(
      { shape: taperedStroke(arc(0.048, -0.005), 0.0072), at: [side * (EYE_X - 0.006), EYE_Y + 0.024], lift: 0.0022, color: ink },
      { shape: capsule([-0.009, 0.001], [0.009, -0.001], 0.0068), at: [side * BLUSH_X, BLUSH_Y], lift: 0.002, color: solid('#b4323f') },
    );
  }
  specs.push({ shape: taperedStroke(arc(0.04, 0.008), 0.0086), at: MOUTH, lift: 0.0022, color: ink });
  if (detail.fine) specs.push({ shape: ellipse(0.0246, 0.0142, -0.78), at: TONGUE, lift: 0.0024, color: solid('#4f8c25') });
  specs.push({ shape: ellipse(0.0218, 0.0114, -0.78), at: TONGUE, lift: 0.0032, color: tongue });
  return merge(specs.map((spec) => decal(spec, detail)));
}

/* ------------------------------------------------------------------------------------------------
 * Recipe
 * ---------------------------------------------------------------------------------------------- */

export const eel: Recipe = (b) => {
  const detail = DETAIL[b.detail];
  board(b, detail);
  const rice = riceGeometry(detail);
  b.add(rice, mat.rice(), [0, BOARD_TOP, 0]);
  b.add(faceGeometry(detail), mat.face(), [0, BOARD_TOP, 0]);
  const fillet = filletGeometry(detail);
  b.add(fillet, mat.fillet());
  const toBand = bandMatrix().invert();
  const riceToBand = toBand.clone().multiply(new THREE.Matrix4().makeTranslation(0, BOARD_TOP, 0));
  b.add(bandGeometry([...bandSection(rice, riceToBand), ...bandSection(fillet, toBand)], detail.bandSamples), mat.nori());
};
