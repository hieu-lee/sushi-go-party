/**
 * Menu, modelled on the Sushi Go Party card art: a red bifold menu stands open on its bottom edges, both
 * halves angled toward the viewer around a round red spine. Each cover has soft lacquered edges and a raised
 * red frame round a cream page whose corners are cut in small concave arcs. The left page carries the red
 * and yellow "MENU" sign over uramaki, maki, tofu and temaki. The right page carries eel nigiri, onigiri,
 * tea, miso soup, the fruit trio and a dessert panel with green tea ice cream. Every dish has the card's cute
 * face, and each sits over a short brown price line. The sign and the dessert panel are raised plaques.
 * The card has no variants, so every variant value builds this model.
 */
import * as THREE from 'three';
import { canvasTexture, glaze, std } from '../food-core';
import type { Builder, Recipe } from '../food-core';
import { keepSharp } from '../post';

type Ctx = CanvasRenderingContext2D;

/** Cover size, page frame and opening, in model units. The covers stand on y = 0. */
const COVER = {
  width: 0.32,
  height: 0.6,
  thick: 0.022,
  bevel: 0.005,
  corner: 0.03,
  /** Red border between the cover edge and the visible page. */
  border: 0.026,
  /** Radius of the concave cut at each page corner. */
  notch: 0.012,
  /** Gap between the spine axis and the inner cover edge. */
  gap: 0.006,
  /** Angle of each half from the front plane. */
  open: 0.68,
  spine: 0.017,
} as const;

/** Raised frame round the page: flat height, bevel, and how far its outer edge sits inside the cover face. */
const FRAME = { depth: 0.002, bevel: 0.0016, inset: 0.0035, sink: 0.0004 } as const;

/** Raised sign and dessert panel: flat height, bevel, and the gap between their red top and the printed cap. */
const PLAQUE = { depth: 0.0026, bevel: 0.0008, lift: 0.0003 } as const;

/** The printed page sheet sits just above the cover face and tucks under the frame on every side. */
const SHEET = { lift: 0.0008, tuck: 0.006 } as const;

const PAGE_W = COVER.width - 2 * COVER.border;
const PAGE_H = COVER.height - 2 * COVER.border;

/* ---------------------------------------------------------------------------------------------
 * Page art: one canvas holds both pages side by side. Drawing happens in page units, where the
 * visible page is 100 units wide and PAGE_UNITS_H tall, with y pointing down from its top edge.
 * ------------------------------------------------------------------------------------------- */

const UNIT = PAGE_W / 100;
const PAGE_UNITS_H = PAGE_H / UNIT;
const TUCK_UNITS = SHEET.tuck / UNIT;
const ATLAS_PAGE_W = 512;
const ATLAS_W = ATLAS_PAGE_W * 2;
const ATLAS_H = Math.round((ATLAS_PAGE_W * (PAGE_UNITS_H + 2 * TUCK_UNITS)) / (100 + 2 * TUCK_UNITS));
const SCALE_X = ATLAS_PAGE_W / (100 + 2 * TUCK_UNITS);
const SCALE_Y = ATLAS_H / (PAGE_UNITS_H + 2 * TUCK_UNITS);

type Page = 'left' | 'right';

const PAGE_INDEX: Readonly<Record<Page, number>> = { left: 0, right: 1 };

/** A rectangle in page units. */
interface PageRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly r: number;
}

/** The raised "MENU" sign on the left page and the raised dessert panel on the right page. */
const PLAQUES: Readonly<Record<Page, PageRect>> = {
  left: { x: 4, y: 10, w: 92, h: 35, r: 5 },
  right: { x: 4, y: 166, w: 92, h: 35, r: 5 },
};

const TAU = Math.PI * 2;

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const oval = (ctx: Ctx, x: number, y: number, rx: number, ry: number, fill: string | CanvasGradient, rot = 0): void => {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rot, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
};

const vertical = (ctx: Ctx, y0: number, y1: number, stops: readonly (readonly [number, string])[]): CanvasGradient => {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  for (const [at, color] of stops) g.addColorStop(at, color);
  return g;
};

const horizontal = (ctx: Ctx, x0: number, x1: number, stops: readonly (readonly [number, string])[]): CanvasGradient => {
  const g = ctx.createLinearGradient(x0, 0, x1, 0);
  for (const [at, color] of stops) g.addColorStop(at, color);
  return g;
};

const radial = (ctx: Ctx, x: number, y: number, r: number, inner: string, outer: string): CanvasGradient => {
  const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  return g;
};

const stroke = (ctx: Ctx, color: string, width: number): void => {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
};

/** Draw `art` in a 100-unit box centred on (x, y) and `size` page units wide. */
const place = (ctx: Ctx, x: number, y: number, size: number, art: (ctx: Ctx) => void): void => {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 100, size / 100);
  art(ctx);
  ctx.restore();
};

type Eyes = 'dot' | 'happy' | 'squint';

interface FaceStyle {
  readonly eyes: Eyes;
  readonly mouth: 'open' | 'smile' | 'none';
  readonly ink?: string;
  /** Pink cheeks; `hatch` adds the card's three little marks on each cheek. */
  readonly cheeks?: 'plain' | 'hatch' | 'none';
  readonly mouthColor?: string;
}

/** A card face centred on (x, y): eyes `0.28 * s` either side, cheeks below and outside them. */
function face(ctx: Ctx, x: number, y: number, s: number, style: FaceStyle): void {
  const ink = style.ink ?? '#3b2420';
  const cheeks = style.cheeks ?? 'plain';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (cheeks !== 'none') {
    for (const side of [-1, 1]) {
      oval(ctx, x + side * 0.5 * s, y + 0.14 * s, 0.13 * s, 0.075 * s, 'rgba(255, 120, 140, 0.62)');
      if (cheeks === 'hatch') {
        for (let i = -1; i <= 1; i++) {
          ctx.beginPath();
          ctx.moveTo(x + side * 0.5 * s + i * 0.06 * s + 0.02 * s, y + 0.1 * s);
          ctx.lineTo(x + side * 0.5 * s + i * 0.06 * s - 0.02 * s, y + 0.18 * s);
          stroke(ctx, 'rgba(180, 40, 60, 0.75)', 0.025 * s);
        }
      }
    }
  }
  for (const side of [-1, 1]) {
    const ex = x + side * 0.28 * s;
    if (style.eyes === 'dot') {
      oval(ctx, ex, y, 0.075 * s, 0.095 * s, ink);
      oval(ctx, ex + 0.025 * s, y - 0.035 * s, 0.028 * s, 0.028 * s, '#ffffff');
    } else if (style.eyes === 'happy') {
      ctx.beginPath();
      ctx.arc(ex, y + 0.04 * s, 0.08 * s, Math.PI * 1.1, Math.PI * 1.9);
      stroke(ctx, ink, 0.045 * s);
    } else {
      // Squeezed "> <" eyes pointing in toward the nose.
      ctx.beginPath();
      ctx.moveTo(ex + side * 0.07 * s, y - 0.07 * s);
      ctx.lineTo(ex - side * 0.05 * s, y);
      ctx.lineTo(ex + side * 0.07 * s, y + 0.07 * s);
      stroke(ctx, ink, 0.045 * s);
    }
  }
  const my = y + 0.15 * s;
  if (style.mouth === 'open') {
    ctx.beginPath();
    ctx.moveTo(x - 0.08 * s, my - 0.02 * s);
    ctx.quadraticCurveTo(x, my - 0.04 * s, x + 0.08 * s, my - 0.02 * s);
    ctx.quadraticCurveTo(x + 0.07 * s, my + 0.11 * s, x, my + 0.11 * s);
    ctx.quadraticCurveTo(x - 0.07 * s, my + 0.11 * s, x - 0.08 * s, my - 0.02 * s);
    ctx.fillStyle = style.mouthColor ?? '#c8352d';
    ctx.fill();
    oval(ctx, x, my + 0.07 * s, 0.045 * s, 0.025 * s, 'rgba(255, 160, 150, 0.9)');
  } else if (style.mouth === 'smile') {
    ctx.beginPath();
    ctx.arc(x, my - 0.05 * s, 0.07 * s, Math.PI * 0.2, Math.PI * 0.8);
    stroke(ctx, style.mouthColor ?? ink, 0.035 * s);
  }
}

/**
 * Rectangle with a concave quarter-circle cut of radius `n` at each corner, as on the card's page and sign
 * corners. It runs along the top edge first and then clockwise as seen on the page. Canvas paths use y down,
 * so (x0, y0) is the top-left corner; THREE paths use y up, so (x0, y0) is the bottom-left corner.
 */
function notchedRect(path: CanvasPath | THREE.Path, x0: number, y0: number, x1: number, y1: number, n: number): void {
  const yUp = path instanceof THREE.Path;
  const flip = yUp ? -1 : 1;
  const [top, bottom] = yUp ? [y1, y0] : [y0, y1];
  // Centre and canvas-space start and end angle of each cut; every cut sweeps a quarter turn into the shape.
  const cuts = [[x1, top, Math.PI, Math.PI / 2], [x1, bottom, Math.PI * 1.5, Math.PI], [x0, bottom, 0, -Math.PI / 2], [x0, top, Math.PI / 2, 0]] as const;
  path.moveTo(x0 + n, top);
  for (const [cx, cy, a0, a1] of cuts) {
    path.lineTo(cx + n * Math.cos(a0), cy + flip * n * Math.sin(a0));
    if (path instanceof THREE.Path) path.absarc(cx, cy, n, -a0, -a1, false);
    else path.arc(cx, cy, n, a0, a1, true);
  }
}

function paper(ctx: Ctx, seed: number): void {
  const t = TUCK_UNITS;
  const g = ctx.createRadialGradient(50, PAGE_UNITS_H * 0.45, 8, 50, PAGE_UNITS_H * 0.45, 110);
  g.addColorStop(0, '#fdfbd0');
  g.addColorStop(1, '#f4edb6');
  ctx.fillStyle = g;
  ctx.fillRect(-t, -t, 100 + 2 * t, PAGE_UNITS_H + 2 * t);
  const r = seeded(seed);
  // Faint white blossom sketches, as printed behind the card's dishes.
  ctx.lineCap = 'round';
  for (let i = 0; i < 9; i++) {
    const x = 8 + r() * 84;
    const y = 10 + r() * (PAGE_UNITS_H - 20);
    const size = 3 + r() * 4;
    ctx.beginPath();
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * TAU + r() * 0.2;
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + Math.cos(a - 0.5) * size * 1.2, y + Math.sin(a - 0.5) * size * 1.2, x + Math.cos(a) * size, y + Math.sin(a) * size);
      ctx.quadraticCurveTo(x + Math.cos(a + 0.5) * size * 1.2, y + Math.sin(a + 0.5) * size * 1.2, x, y);
    }
    stroke(ctx, 'rgba(255, 255, 255, 0.9)', 0.55);
    ctx.beginPath();
    ctx.moveTo(x + size, y + size * 0.6);
    ctx.bezierCurveTo(x + size * 3, y + size * 1.5, x + size * 2, y + size * 4, x + size * 4.5, y + size * 4.6);
    stroke(ctx, 'rgba(255, 255, 255, 0.75)', 0.5);
  }
  for (let i = 0; i < 260; i++) {
    oval(ctx, -t + r() * (100 + 2 * t), -t + r() * (PAGE_UNITS_H + 2 * t), 0.18 + r() * 0.3, 0.12 + r() * 0.2, r() > 0.5 ? 'rgba(214, 196, 150, 0.22)' : 'rgba(255, 255, 255, 0.5)', r() * 3);
  }
}

function priceLine(ctx: Ctx, x: number, y: number, length: number): void {
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - length / 2, y);
  ctx.lineTo(x + length / 2, y);
  stroke(ctx, '#b6604b', 2.2);
  ctx.beginPath();
  ctx.moveTo(x - length / 2 + 1, y - 0.45);
  ctx.lineTo(x + length / 2 - 1, y - 0.45);
  stroke(ctx, 'rgba(225, 140, 110, 0.7)', 0.6);
}

function signArt(ctx: Ctx, p: PageRect): void {
  ctx.beginPath();
  ctx.roundRect(p.x, p.y, p.w, p.h, p.r);
  ctx.fillStyle = vertical(ctx, p.y, p.y + p.h, [[0, '#f0294a'], [1, '#d3102f']]);
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(p.x + 2, p.y + 2, p.w - 4, p.h - 4, p.r - 1.5);
  ctx.fillStyle = '#f5735f';
  ctx.fill();
  const [x0, y0, x1, y1] = [p.x + 4.2, p.y + 4.2, p.x + p.w - 4.2, p.y + p.h - 4.2];
  ctx.beginPath();
  notchedRect(ctx, x0, y0, x1, y1, 2.6);
  ctx.closePath();
  ctx.fillStyle = '#e8173c';
  ctx.fill();
  ctx.beginPath();
  notchedRect(ctx, x0 + 1, y0 + 1, x1 - 1, y1 - 1, 2.2);
  ctx.closePath();
  ctx.fillStyle = vertical(ctx, y0, y1, [[0, '#fff7a6'], [1, '#fde77c']]);
  ctx.fill();
  for (const [cx, cy] of [[p.x + 2.4, p.y + p.h / 2], [p.x + p.w - 2.4, p.y + p.h / 2]] as const) oval(ctx, cx, cy, 1.4, 1.4, '#e8173c');
  // Bold letters stroked along their centre lines, over a darker copy for depth.
  const height = p.h * 0.42;
  const top = p.y + (p.h - height) / 2, bottom = top + height, lw = height * 0.29, half = lw / 2;
  const widths = [height * 1.07, height * 0.76, height * 0.9, height * 0.9] as const;
  const spacing = height * 0.25;
  const start = p.x + p.w / 2 - (widths.reduce((a, b) => a + b, 0) + spacing * 3) / 2;
  const letters = [
    (x: number, w: number): void => {
      ctx.moveTo(x + half, bottom);
      ctx.lineTo(x + half, top + half);
      ctx.lineTo(x + w / 2, bottom - (bottom - top) * 0.38);
      ctx.lineTo(x + w - half, top + half);
      ctx.lineTo(x + w - half, bottom);
    },
    (x: number, w: number): void => {
      ctx.moveTo(x + w, top + half);
      ctx.lineTo(x + half, top + half);
      ctx.lineTo(x + half, bottom - half);
      ctx.lineTo(x + w, bottom - half);
      ctx.moveTo(x + half, (top + bottom) / 2);
      ctx.lineTo(x + w * 0.86, (top + bottom) / 2);
    },
    (x: number, w: number): void => {
      ctx.moveTo(x + half, bottom);
      ctx.lineTo(x + half, top + half);
      ctx.lineTo(x + w - half, bottom - half);
      ctx.lineTo(x + w - half, top);
    },
    (x: number, w: number): void => {
      const r = w / 2 - half;
      ctx.moveTo(x + half, top);
      ctx.lineTo(x + half, bottom - half - r);
      ctx.arc(x + w / 2, bottom - half - r, r, Math.PI, 0, true);
      ctx.lineTo(x + w - half, top);
    },
  ];
  ctx.lineJoin = 'round';
  ctx.lineCap = 'butt';
  for (const [shift, color] of [[height * 0.06, '#a10d22'], [0, '#e2232f']] as const) {
    ctx.save();
    ctx.translate(0, shift);
    ctx.beginPath();
    let x = start;
    letters.forEach((draw, i) => {
      const w = widths[i];
      draw(x, w);
      x += w + spacing;
    });
    stroke(ctx, color, lw);
    ctx.restore();
  }
}

/* ---- Left page dishes, each drawn in a 100-unit box centred on the origin. ---- */

function uramaki(ctx: Ctx): void {
  const top = -14, bottom = 26, rx = 40, ry = 13;
  oval(ctx, 0, bottom + 8, 44, 8, 'rgba(120, 90, 60, 0.16)');
  ctx.beginPath();
  ctx.moveTo(-rx, top);
  ctx.lineTo(-rx, bottom);
  ctx.ellipse(0, bottom, rx, ry, 0, Math.PI, 0, true);
  ctx.lineTo(rx, top);
  ctx.ellipse(0, top, rx, ry, 0, 0, Math.PI, true);
  ctx.closePath();
  ctx.fillStyle = horizontal(ctx, -rx, rx, [[0, '#cfcac0'], [0.3, '#fbfaf5'], [0.62, '#f1eee7'], [1, '#beb8ad']]);
  ctx.fill();
  stroke(ctx, '#9f998e', 1.8);
  const r = seeded(31);
  for (let i = 0; i < 70; i++) oval(ctx, -36 + r() * 72, top + 4 + r() * 34, 2.6, 1.3, r() > 0.5 ? 'rgba(255,255,255,0.9)' : 'rgba(196,190,178,0.55)', r() * 3);
  oval(ctx, 0, top, rx, ry, '#f8f6f0');
  ctx.beginPath();
  ctx.ellipse(0, top, rx, ry, 0, 0, TAU);
  stroke(ctx, '#b3ada2', 1.4);
  oval(ctx, 0, top, 29, 9, '#3f4641');
  oval(ctx, 0, top, 26, 7.6, '#f7f3ea');
  oval(ctx, -9, top - 0.5, 9, 5.2, '#ff9784');
  oval(ctx, 3, top + 1, 7, 4.6, '#cfe36a');
  oval(ctx, 13, top - 1, 7, 4.2, '#ff8a3d');
  oval(ctx, -9, top - 2, 4, 1.4, 'rgba(255,255,255,0.65)');
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    oval(ctx, Math.cos(a) * 34, top + Math.sin(a) * 11, 1.5, 0.8, '#fff6d8', a);
  }
  face(ctx, 0, 8, 38, { eyes: 'squint', mouth: 'open', ink: '#5a2c2c', mouthColor: '#ff6b3d' });
}

function maki(ctx: Ctx): void {
  oval(ctx, 0, 40, 44, 7, 'rgba(120, 90, 60, 0.16)');
  for (const side of [-1, 1]) {
    oval(ctx, side * 15, -38, 11, 17, '#6fae35', side * 0.35);
    oval(ctx, side * 15, -38, 9, 14.5, '#d9efa0', side * 0.35);
    oval(ctx, side * 15.5, -39, 5, 9, '#eef8c9', side * 0.35);
  }
  ctx.beginPath();
  ctx.roundRect(-38, -22, 76, 58, 11);
  ctx.fillStyle = horizontal(ctx, -38, 38, [[0, '#0f1112'], [0.25, '#2f3a33'], [0.45, '#1b201d'], [1, '#0c0d0e']]);
  ctx.fill();
  const r = seeded(17);
  ctx.lineCap = 'round';
  for (let i = 0; i < 14; i++) {
    const y = -16 + r() * 48;
    ctx.beginPath();
    ctx.moveTo(-34, y);
    ctx.lineTo(34, y + (r() - 0.5) * 4);
    stroke(ctx, 'rgba(70, 95, 75, 0.35)', 0.6);
  }
  oval(ctx, 0, -22, 38, 11, '#1d2220');
  ctx.beginPath();
  ctx.ellipse(0, -27, 33, 13, 0, 0, TAU);
  ctx.fillStyle = radial(ctx, 0, -27, 33, '#ff8a4a', '#d9361a');
  ctx.fill();
  for (let i = 0; i < 60; i++) {
    const a = r() * TAU, d = Math.sqrt(r());
    const x = Math.cos(a) * d * 30, y = -27 + Math.sin(a) * d * 11;
    oval(ctx, x, y, 2.4, 2.2, r() > 0.4 ? '#ff6a2c' : '#f04a1c');
    oval(ctx, x - 0.7, y - 0.7, 0.8, 0.8, 'rgba(255, 230, 200, 0.9)');
  }
  face(ctx, 0, 10, 34, { eyes: 'dot', mouth: 'smile', ink: '#ffe23a', mouthColor: '#ff9aa6', cheeks: 'none' });
}

function tofu(ctx: Ctx): void {
  // Red lacquer tray seen from above the front, with a darker front lip.
  ctx.beginPath();
  ctx.moveTo(-46, 8);
  ctx.lineTo(46, 8);
  ctx.lineTo(54, 31);
  ctx.lineTo(-54, 31);
  ctx.closePath();
  ctx.fillStyle = vertical(ctx, 8, 31, [[0, '#9c0f17'], [1, '#c91f26']]);
  ctx.fill();
  stroke(ctx, '#e8504f', 1.4);
  ctx.beginPath();
  ctx.moveTo(-54, 31);
  ctx.lineTo(54, 31);
  ctx.lineTo(52, 39);
  ctx.lineTo(-52, 39);
  ctx.closePath();
  ctx.fillStyle = '#760910';
  ctx.fill();
  // Tofu block: lit top face, then the front face that carries the face.
  ctx.beginPath();
  ctx.moveTo(-36, -13);
  ctx.lineTo(36, -13);
  ctx.lineTo(30, -25);
  ctx.lineTo(-30, -25);
  ctx.closePath();
  ctx.fillStyle = '#fff8f5';
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(-36, -13, 72, 37, 3);
  ctx.fillStyle = vertical(ctx, -13, 24, [[0, '#fff0ee'], [1, '#f0c3c6']]);
  ctx.fill();
  stroke(ctx, '#dca6aa', 1);
  const r = seeded(5);
  for (let i = 0; i < 11; i++) {
    oval(ctx, -14 + r() * 28, -26 + r() * 7, 4 + r() * 3, 1.6 + r(), r() > 0.5 ? '#c26e3c' : '#e0955c', r() * 3);
  }
  for (let i = 0; i < 10; i++) {
    const x = -12 + r() * 24, y = -29 + r() * 7;
    oval(ctx, x, y, 2.6, 1.9, '#68b73a');
    oval(ctx, x, y, 1.2, 0.9, '#c6ec8e');
  }
  face(ctx, 0, 4, 40, { eyes: 'dot', mouth: 'smile', ink: '#5a2a2a', cheeks: 'hatch', mouthColor: '#b5323a' });
}

function temaki(ctx: Ctx): void {
  ctx.beginPath();
  ctx.moveTo(-31, -22);
  ctx.quadraticCurveTo(-25, 22, 0, 49);
  ctx.quadraticCurveTo(25, 22, 31, -22);
  ctx.closePath();
  ctx.fillStyle = horizontal(ctx, -31, 31, [[0, '#0e1011'], [0.3, '#2e3832'], [0.5, '#1a1f1c'], [1, '#0b0c0d']]);
  ctx.fill();
  const r = seeded(23);
  for (let i = 0; i < 10; i++) {
    const y = -16 + r() * 50;
    const half = 28 * (1 - (y + 22) / 72);
    ctx.beginPath();
    ctx.moveTo(-half, y);
    ctx.lineTo(half, y + (r() - 0.5) * 3);
    stroke(ctx, 'rgba(70, 95, 75, 0.35)', 0.6);
  }
  oval(ctx, 0, -22, 31, 11, '#141716');
  oval(ctx, 0, -22.5, 27, 8.5, '#f7f4ec');
  oval(ctx, -8, -25, 11, 6, '#ff8a5c');
  oval(ctx, 9, -26, 9.5, 5.5, '#e2334a');
  oval(ctx, -8, -27, 5, 1.6, 'rgba(255, 255, 255, 0.6)');
  oval(ctx, 1, -20, 4, 2.4, '#7cc24a');
  oval(ctx, 17, -21, 3.4, 2.2, '#7cc24a');
  ctx.beginPath();
  ctx.ellipse(0, -22, 30, 10.5, 0, 0.05, Math.PI - 0.05);
  stroke(ctx, '#0c0d0e', 3.2);
  face(ctx, 0, 6, 30, { eyes: 'dot', mouth: 'open', ink: '#f4eee0', mouthColor: '#ff7a33', cheeks: 'none' });
}

/* ---- Right page dishes. ---- */

function eel(ctx: Ctx): void {
  oval(ctx, 0, 27, 44, 6, 'rgba(120, 90, 60, 0.16)');
  ctx.beginPath();
  ctx.roundRect(-40, -2, 80, 27, 12);
  ctx.fillStyle = vertical(ctx, -2, 25, [[0, '#ffffff'], [1, '#d6d1c6']]);
  ctx.fill();
  stroke(ctx, '#8e887d', 1.4);
  const slab = (dy: number, tilt: number): void => {
    ctx.beginPath();
    ctx.moveTo(-46, 2 + dy);
    ctx.bezierCurveTo(-46, -10 + dy, -36, -16 + dy + tilt, -20, -17 + dy + tilt);
    ctx.lineTo(40, -22 + dy - tilt);
    ctx.bezierCurveTo(48, -22 + dy - tilt, 50, -8 + dy, 46, -2 + dy);
    ctx.bezierCurveTo(20, 2 + dy, -20, 4 + dy, -46, 2 + dy);
    ctx.closePath();
  };
  for (const [dy, tilt, top, bottom] of [[-6, 1.5, '#d06a3a', '#8a3314'], [2, 0, '#c9582a', '#7a2a10']] as const) {
    slab(dy, tilt);
    ctx.fillStyle = vertical(ctx, -24 + dy, 4 + dy, [[0, top], [1, bottom]]);
    ctx.fill();
    ctx.save();
    slab(dy, tilt);
    ctx.clip();
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.moveTo(-34 + i * 14, -26 + dy);
      ctx.lineTo(-40 + i * 14, 6 + dy);
      stroke(ctx, 'rgba(45, 16, 6, 0.75)', 3);
    }
    ctx.restore();
    slab(dy, tilt);
    stroke(ctx, '#2a1208', 1.6);
    ctx.beginPath();
    ctx.moveTo(-36, -12 + dy + tilt);
    ctx.lineTo(36, -18 + dy - tilt);
    stroke(ctx, 'rgba(255, 196, 140, 0.7)', 1.1);
  }
  ctx.beginPath();
  ctx.roundRect(6, -26, 15, 52, 2);
  ctx.fillStyle = horizontal(ctx, 6, 21, [[0, '#101213'], [0.4, '#36423a'], [1, '#0c0d0e']]);
  ctx.fill();
}

type Point = readonly [number, number];

/** Triangle path with every corner rounded to `radius`, starting from the middle of its last edge. */
function roundedTriangle(ctx: Ctx, points: readonly [Point, Point, Point], radius: number): void {
  ctx.beginPath();
  const [, , last] = points;
  ctx.moveTo((points[0][0] + last[0]) / 2, (points[0][1] + last[1]) / 2);
  points.forEach((p, i) => {
    const q = points[(i + 1) % 3];
    ctx.arcTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2, radius);
  });
  ctx.closePath();
}

function onigiri(ctx: Ctx): void {
  oval(ctx, 0, 36, 40, 6, 'rgba(120, 90, 60, 0.16)');
  roundedTriangle(ctx, [[0, -42], [44, 33], [-44, 33]], 17);
  ctx.fillStyle = radial(ctx, -4, 0, 48, '#ffffff', '#e3dfd5');
  ctx.fill();
  stroke(ctx, '#a39e93', 1.9);
  // The card's dark nori rim runs over the top and down the upper sides, fading out above the base.
  ctx.lineJoin = 'round';
  ctx.strokeStyle = vertical(ctx, -45, 33, [[0, '#15161b'], [0.5, '#25262c'], [0.72, 'rgba(37, 38, 44, 0)'], [1, 'rgba(37, 38, 44, 0)']]);
  ctx.lineWidth = 5.5;
  ctx.stroke();
  const r = seeded(41);
  for (let i = 0; i < 40; i++) {
    const x = -26 + r() * 52, y = -18 + r() * 44;
    if (Math.abs(x) > (y + 42) * 0.5) continue;
    oval(ctx, x, y, 2.4, 1.2, 'rgba(205, 200, 188, 0.55)', r() * 3);
  }
  ctx.beginPath();
  ctx.arc(0, 10, 8.5, 0, TAU);
  ctx.fillStyle = radial(ctx, 0, 10, 8.5, '#ff5868', '#c30f2a');
  ctx.fill();
  oval(ctx, -2.6, 7, 2.2, 1.6, 'rgba(255, 255, 255, 0.8)');
  face(ctx, 0, -3, 52, { eyes: 'dot', mouth: 'none', ink: '#3a2626' });
}

function tea(ctx: Ctx): void {
  oval(ctx, 0, 36, 32, 6, 'rgba(120, 90, 60, 0.16)');
  ctx.beginPath();
  ctx.moveTo(-28, -26);
  ctx.lineTo(-26, 22);
  ctx.quadraticCurveTo(-25, 34, -12, 34);
  ctx.lineTo(12, 34);
  ctx.quadraticCurveTo(25, 34, 26, 22);
  ctx.lineTo(28, -26);
  ctx.closePath();
  ctx.fillStyle = vertical(ctx, -26, 34, [[0, '#cfe8c8'], [0.42, '#5aa77c'], [1, '#174d36']]);
  ctx.fill();
  ctx.fillStyle = horizontal(ctx, -28, 28, [[0, 'rgba(10, 40, 25, 0.45)'], [0.3, 'rgba(255, 255, 255, 0.12)'], [0.7, 'rgba(0, 0, 0, 0)'], [1, 'rgba(10, 40, 25, 0.5)']]);
  ctx.fill();
  oval(ctx, 0, -26, 28, 8.5, '#2e7752');
  ctx.beginPath();
  ctx.ellipse(0, -25.5, 24.5, 6.3, 0, 0, TAU);
  ctx.fillStyle = radial(ctx, 0, -25.5, 24, '#d5ec6a', '#93bb2a');
  ctx.fill();
  face(ctx, 0, 2, 34, { eyes: 'dot', mouth: 'smile', ink: '#3c2a22', mouthColor: '#c8352d' });
}

function miso(ctx: Ctx): void {
  oval(ctx, 0, 30, 47, 12.5, '#141110');
  ctx.beginPath();
  ctx.ellipse(0, 29, 45, 11, 0, Math.PI * 1.05, Math.PI * 1.95);
  stroke(ctx, 'rgba(120, 105, 100, 0.8)', 1.2);
  ctx.beginPath();
  ctx.moveTo(-37, -14);
  ctx.bezierCurveTo(-37, 18, -20, 31, 0, 31);
  ctx.bezierCurveTo(20, 31, 37, 18, 37, -14);
  ctx.closePath();
  ctx.fillStyle = vertical(ctx, -14, 31, [[0, '#f03241'], [1, '#a00f1b']]);
  ctx.fill();
  oval(ctx, 0, -14, 37, 10, '#df2534');
  oval(ctx, 0, -13, 32, 7.4, '#9c4b23');
  const r = seeded(13);
  for (const [x, y] of [[-12, -14], [6, -16], [15, -11]] as const) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(r() - 0.5);
    ctx.fillStyle = '#fff4e6';
    ctx.fillRect(-3.6, -3, 7.2, 6);
    ctx.restore();
  }
  for (let i = 0; i < 6; i++) oval(ctx, -20 + r() * 40, -15 + r() * 5, 2, 1.4, '#78c443');
  ctx.lineCap = 'round';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 5, 0);
    ctx.lineTo(side * 17, 1.5);
    stroke(ctx, '#3a0d10', 3.4);
    oval(ctx, side * 21, 2.5, 2.2, 2.2, '#ff6f9a');
    ctx.beginPath();
    ctx.moveTo(side * 4, -6);
    ctx.quadraticCurveTo(side * 22, -8, side * 33, 4);
    stroke(ctx, '#fffaf0', 2.4);
    ctx.beginPath();
    ctx.moveTo(side * 2, 9);
    ctx.quadraticCurveTo(side * 22, 8, side * 28, 26);
    stroke(ctx, '#fffaf0', 3);
  }
}

function fruit(ctx: Ctx): void {
  // Watermelon wedge, back left.
  ctx.save();
  ctx.translate(-33, -4);
  ctx.rotate(-0.12);
  for (const [radius, color] of [[22, '#2f9443'], [19, '#eef6cd'], [17, '#f0434a']] as const) {
    ctx.beginPath();
    ctx.moveTo(-radius, 0);
    ctx.arc(0, 0, radius, Math.PI, 0, true);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.beginPath();
  ctx.moveTo(-17, 0);
  ctx.lineTo(17, 0);
  stroke(ctx, '#ff7a80', 1);
  for (const [x, y] of [[-11, 6], [-4, 11], [6, 12], [12, 6]] as const) oval(ctx, x, y, 1.1, 1.8, '#1b1210', 0.3);
  face(ctx, 0, 4, 20, { eyes: 'dot', mouth: 'open', ink: '#2b1510', cheeks: 'none', mouthColor: '#7d1414' });
  ctx.restore();
  // Orange, back right.
  ctx.beginPath();
  ctx.arc(33, 5, 17, 0, TAU);
  ctx.fillStyle = radial(ctx, 33, 5, 17, '#ffbe55', '#ef7a12');
  ctx.fill();
  const r = seeded(29);
  for (let i = 0; i < 26; i++) {
    const a = r() * TAU, d = Math.sqrt(r()) * 14;
    oval(ctx, 33 + Math.cos(a) * d, 5 + Math.sin(a) * d, 0.7, 0.7, 'rgba(200, 90, 10, 0.5)');
  }
  face(ctx, 35, 6, 21, { eyes: 'dot', mouth: 'smile', ink: '#4a2010' });
  // Pineapple in front, centre.
  for (const [angle, len] of [[-0.75, 18], [-0.38, 22], [0, 25], [0.38, 22], [0.75, 18]] as const) {
    ctx.save();
    ctx.translate(0, -17);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(-4.5, 0);
    ctx.quadraticCurveTo(-3, -len * 0.6, 0, -len);
    ctx.quadraticCurveTo(3, -len * 0.6, 4.5, 0);
    ctx.closePath();
    ctx.fillStyle = vertical(ctx, -len, 0, [[0, '#8fd34e'], [1, '#3f8f2a']]);
    ctx.fill();
    ctx.restore();
  }
  ctx.beginPath();
  ctx.ellipse(0, 5, 20, 23, 0, 0, TAU);
  ctx.fillStyle = radial(ctx, 0, 5, 24, '#ffc93e', '#ee8612');
  ctx.fill();
  ctx.save();
  ctx.clip();
  for (let i = -6; i <= 6; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 8 - 30, -22);
    ctx.lineTo(i * 8 + 30, 34);
    ctx.moveTo(i * 8 + 30, -22);
    ctx.lineTo(i * 8 - 30, 34);
    stroke(ctx, 'rgba(205, 110, 10, 0.55)', 0.9);
  }
  ctx.restore();
  face(ctx, 0, 7, 26, { eyes: 'happy', mouth: 'open', ink: '#5a2a10', mouthColor: '#c8352d' });
}

function dessertArt(ctx: Ctx, p: PageRect): void {
  ctx.beginPath();
  ctx.roundRect(p.x, p.y, p.w, p.h, p.r);
  ctx.fillStyle = '#e8173c';
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(p.x + 1.8, p.y + 1.8, p.w - 3.6, p.h - 3.6, p.r - 1.2);
  ctx.clip();
  ctx.fillStyle = '#fffdf3';
  ctx.fillRect(p.x, p.y, p.w, p.h);
  ctx.beginPath();
  ctx.moveTo(p.x, p.y + p.h * 0.72);
  ctx.quadraticCurveTo(p.x + p.w * 0.45, p.y + p.h * 0.62, p.x + p.w * 0.62, p.y + p.h * 0.2);
  ctx.lineTo(p.x + p.w, p.y);
  ctx.lineTo(p.x + p.w, p.y + p.h);
  ctx.lineTo(p.x, p.y + p.h);
  ctx.closePath();
  ctx.fillStyle = '#ffd84a';
  ctx.fill();
  ctx.fillStyle = '#ffae2c';
  ctx.fillRect(p.x, p.y + p.h - 5, p.w, 5);
  ctx.restore();
  // Pink badge with three white lines, right.
  const bx = p.x + p.w * 0.78, by = p.y + p.h * 0.47;
  ctx.beginPath();
  ctx.arc(bx, by, 11, 0, TAU);
  ctx.fillStyle = radial(ctx, bx, by, 11, '#f56e8c', '#d9325a');
  ctx.fill();
  ctx.lineCap = 'round';
  for (const [dy, len] of [[-3.6, 11], [0.4, 11], [4.4, 7]] as const) {
    ctx.beginPath();
    ctx.moveTo(bx - 5.5, by + dy);
    ctx.lineTo(bx - 5.5 + len, by + dy);
    stroke(ctx, '#fff6f8', 1.5);
  }
  // Green tea ice cream in a white bowl, left, with a sakura flower and a wooden spoon.
  ctx.save();
  ctx.translate(p.x + p.w * 0.28, p.y + p.h * 0.53);
  ctx.scale(1.3, 1.3);
  ctx.beginPath();
  ctx.moveTo(7, -4);
  ctx.lineTo(16, -13);
  stroke(ctx, '#c4955a', 2.2);
  ctx.beginPath();
  ctx.ellipse(0, -2, 14, 8.5, 0, Math.PI, 0);
  ctx.fillStyle = radial(ctx, 0, -4, 14, '#c4dc6a', '#86a83a');
  ctx.fill();
  const r = seeded(37);
  for (let i = 0; i < 14; i++) oval(ctx, -11 + r() * 22, -8 + r() * 6, 0.9, 0.6, '#6b4e2a', r() * 3);
  ctx.beginPath();
  ctx.moveTo(-17, -2);
  ctx.bezierCurveTo(-16, 10, -8, 12.5, 0, 12.5);
  ctx.bezierCurveTo(8, 12.5, 16, 10, 17, -2);
  ctx.closePath();
  ctx.fillStyle = vertical(ctx, -2, 12.5, [[0, '#ffffff'], [1, '#d8d4c9']]);
  ctx.fill();
  stroke(ctx, '#b9b3a6', 0.8);
  oval(ctx, 0, -2, 17, 2.4, '#f4f1e8');
  face(ctx, 0, 4, 14, { eyes: 'dot', mouth: 'smile', ink: '#3c2a22' });
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU - Math.PI / 2;
    oval(ctx, -6 + Math.cos(a) * 2.6, -9 + Math.sin(a) * 2.6, 2.2, 1.6, '#ff9fc8', a);
  }
  oval(ctx, -6, -9, 1, 1, '#ffe066');
  ctx.restore();
}

/** Each dish: drawing, centre and size in page units, placed as on the card. */
type Placed = readonly [art: (ctx: Ctx) => void, x: number, y: number, size: number];

const LEFT_DISHES: readonly Placed[] = [
  [uramaki, 24, 94, 48],
  [maki, 71, 88, 54],
  [tofu, 35, 164, 62],
  [temaki, 77, 156, 60],
];

const RIGHT_DISHES: readonly Placed[] = [
  [eel, 29, 33, 58],
  [onigiri, 76, 33, 48],
  [tea, 27, 83, 54],
  [miso, 74, 85, 52],
  [fruit, 51, 135, 80],
];

/** Price lines under the dishes, in page units. */
const LEFT_PRICES: readonly (readonly [number, number])[] = [[24, 121], [71, 119], [31, 191], [77, 191]];

const RIGHT_PRICES: readonly (readonly [number, number])[] = [[29, 54], [76, 56], [27, 110], [74, 111], [51, 161]];

const pageArt = (): THREE.Texture =>
  canvasTexture('tex:menu-pages', ATLAS_W, ATLAS_H, (ctx) => {
    for (const page of ['left', 'right'] as const) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(PAGE_INDEX[page] * ATLAS_PAGE_W, 0, ATLAS_PAGE_W, ATLAS_H);
      ctx.clip();
      ctx.setTransform(SCALE_X, 0, 0, SCALE_Y, PAGE_INDEX[page] * ATLAS_PAGE_W + TUCK_UNITS * SCALE_X, TUCK_UNITS * SCALE_Y);
      paper(ctx, page === 'left' ? 3 : 8);
      const dishes = page === 'left' ? LEFT_DISHES : RIGHT_DISHES;
      for (const [x, y] of page === 'left' ? LEFT_PRICES : RIGHT_PRICES) priceLine(ctx, x, y, 24);
      for (const [art, x, y, size] of dishes) place(ctx, x, y, size, art);
      if (page === 'left') signArt(ctx, PLAQUES.left);
      else dessertArt(ctx, PLAQUES.right);
      ctx.restore();
    }
  });

/* ---------------------------------------------------------------------------------------------
 * Geometry
 * ------------------------------------------------------------------------------------------- */

const lacquer = (): THREE.MeshPhysicalMaterial =>
  glaze('menu-lacquer', '#d4112f', { roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.26 });

// The printed sign and dish details: FXAA would smear them (see keepSharp).
const artMaterial = (): THREE.MeshStandardMaterial => {
  const map = pageArt();
  return keepSharp(std('menu-art', '#ffffff', 0.5, { map, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.32 }));
};

function roundedRect(path: THREE.Path, hx: number, hy: number, r: number, cx = 0, cy = 0): void {
  path.moveTo(cx - hx + r, cy - hy);
  path.lineTo(cx + hx - r, cy - hy);
  path.absarc(cx + hx - r, cy - hy + r, r, -Math.PI / 2, 0, false);
  path.lineTo(cx + hx, cy + hy - r);
  path.absarc(cx + hx - r, cy + hy - r, r, 0, Math.PI / 2, false);
  path.lineTo(cx - hx + r, cy + hy);
  path.absarc(cx - hx + r, cy + hy - r, r, Math.PI / 2, Math.PI, false);
  path.lineTo(cx - hx, cy - hy + r);
  path.absarc(cx - hx + r, cy - hy + r, r, Math.PI, Math.PI * 1.5, false);
}

interface Extrusion {
  readonly depth: number;
  readonly bevel: number;
  readonly curve: number;
  readonly bevelSegments: number;
}

/** Normals are averaged across edges flatter than this, so bevels and rounded corners shade smoothly. */
const CREASE = Math.cos(Math.PI / 3.5);

/**
 * Vertices closer than this count as one position when normals are averaged. Every cover piece lies within
 * 0.65 of its half's origin, so each welded coordinate fits in 17 bits and a position packs exactly into one
 * number key.
 */
const WELD = 1e-5;
const WELD_SPAN = 1 << 17;

const weldKey = (x: number, y: number, z: number): number =>
  ((Math.round(x / WELD) + WELD_SPAN / 2) * WELD_SPAN + Math.round(y / WELD) + WELD_SPAN / 2) * WELD_SPAN + Math.round(z / WELD) + WELD_SPAN / 2;

/**
 * Replace the faceted normals of a non-indexed geometry: each corner takes the mean normal of the triangles
 * meeting at its position whose faces turn less than the crease angle away from its own face. Flat faces keep
 * crisp edges where they meet a bevel at a sharper angle.
 */
function creaseNormals(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  const tris = pos.count / 3;
  const face = new Float32Array(tris * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < tris; t++) {
    a.fromBufferAttribute(pos, t * 3);
    b.fromBufferAttribute(pos, t * 3 + 1);
    c.fromBufferAttribute(pos, t * 3 + 2);
    c.sub(b).cross(a.sub(b)).normalize();
    face[t * 3] = c.x;
    face[t * 3 + 1] = c.y;
    face[t * 3 + 2] = c.z;
  }
  const shared = new Map<number, number[]>();
  const lists: number[][] = [];
  for (let i = 0; i < pos.count; i++) {
    const key = weldKey(pos.getX(i), pos.getY(i), pos.getZ(i));
    let list = shared.get(key);
    if (!list) {
      list = [];
      shared.set(key, list);
    }
    list.push(Math.floor(i / 3));
    lists.push(list);
  }
  const normals = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const own = Math.floor(i / 3) * 3;
    const ox = face[own], oy = face[own + 1], oz = face[own + 2];
    let x = 0, y = 0, z = 0;
    for (const t of lists[i]) {
      const fx = face[t * 3], fy = face[t * 3 + 1], fz = face[t * 3 + 2];
      if (fx * ox + fy * oy + fz * oz < CREASE) continue;
      x += fx;
      y += fy;
      z += fz;
    }
    const length = Math.hypot(x, y, z) || 1;
    normals[i * 3] = x / length;
    normals[i * 3 + 1] = y / length;
    normals[i * 3 + 2] = z / length;
  }
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return geometry;
}

/**
 * Extrude along +z so the solid, bevels included, spans z0 to z0 + depth + 2 * bevel, with normals smoothed
 * across the bevel and the rounded corners.
 */
function extrude(shape: THREE.Shape, spec: Extrusion, z0: number): THREE.BufferGeometry {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: spec.depth,
    bevelEnabled: true,
    bevelThickness: spec.bevel,
    bevelSize: spec.bevel,
    bevelSegments: spec.bevelSegments,
    curveSegments: spec.curve,
  });
  geometry.deleteAttribute('uv');
  geometry.translate(0, 0, z0 + spec.bevel);
  return creaseNormals(geometry);
}

/** Which page a cover half carries, and where its visible window sits in the half's local frame. */
interface PageFrame {
  readonly page: Page;
  /** Centre of the visible page window. */
  readonly cx: number;
  readonly cy: number;
}

/** Set uv from local x, y so the geometry samples the page art printed at that spot. */
function mapToPage(geometry: THREE.BufferGeometry, frame: PageFrame): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  const uv = new Float32Array(pos.count * 2);
  const left = frame.cx - PAGE_W / 2;
  const top = frame.cy + PAGE_H / 2;
  for (let i = 0; i < pos.count; i++) {
    const u = (pos.getX(i) - left) / UNIT;
    const v = (top - pos.getY(i)) / UNIT;
    uv[i * 2] = (PAGE_INDEX[frame.page] * ATLAS_PAGE_W + (u + TUCK_UNITS) * SCALE_X) / ATLAS_W;
    uv[i * 2 + 1] = 1 - ((v + TUCK_UNITS) * SCALE_Y) / ATLAS_H;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}

/** Page units (y down from the window top) to the half's local x, y. */
const toLocal = (frame: PageFrame, u: number, v: number): [number, number] =>
  [frame.cx - PAGE_W / 2 + u * UNIT, frame.cy + PAGE_H / 2 - v * UNIT];

function coverHalf(b: Builder, page: Page, parent: THREE.Object3D): void {
  const high = b.detail === 'high';
  const side = page === 'left' ? -1 : 1;
  // Each half turns about the spine so its outer edge comes forward and its page faces in toward +z.
  const half = b.group([0, 0, 0], [0, -side * COVER.open, 0], 1, parent);
  const cx = side * (COVER.gap + COVER.width / 2);
  const cy = COVER.height / 2;
  const frame: PageFrame = { page, cx, cy };
  const curve = high ? 6 : 3;
  const bevelSegments = high ? 3 : 1;
  const front = COVER.thick / 2;
  const put = (geometry: THREE.BufferGeometry, material: THREE.Material): void => {
    b.add(geometry, material, [0, 0, 0], [0, 0, 0], [1, 1, 1], half);
  };

  const board = new THREE.Shape();
  roundedRect(board, COVER.width / 2 - COVER.bevel, COVER.height / 2 - COVER.bevel, COVER.corner - COVER.bevel, cx, cy);
  put(extrude(board, { depth: COVER.thick - 2 * COVER.bevel, bevel: COVER.bevel, curve, bevelSegments }, -front), lacquer());

  // Raised frame: its bevel grows the solid by FRAME.bevel, so the hole is cut that much wider than the page.
  const ring = new THREE.Shape();
  const outerInset = COVER.bevel + FRAME.inset;
  roundedRect(ring, COVER.width / 2 - outerInset, COVER.height / 2 - outerInset, COVER.corner - outerInset, cx, cy);
  const hole = new THREE.Path();
  const grow = FRAME.bevel;
  notchedRect(hole, cx - PAGE_W / 2 - grow, cy - PAGE_H / 2 - grow, cx + PAGE_W / 2 + grow, cy + PAGE_H / 2 + grow, COVER.notch + grow);
  ring.holes.push(hole);
  put(extrude(ring, { depth: FRAME.depth, bevel: FRAME.bevel, curve, bevelSegments }, front - FRAME.sink), lacquer());

  const sheet = new THREE.PlaneGeometry(PAGE_W + 2 * SHEET.tuck, PAGE_H + 2 * SHEET.tuck).translate(cx, cy, front + SHEET.lift);
  put(mapToPage(sheet, frame), artMaterial());

  if (!high) return;
  // The sign and the dessert panel stand a little proud of the page on red lacquer edges. Low detail keeps them printed flat.
  const p = PLAQUES[page];
  const [x0, y1] = toLocal(frame, p.x, p.y);
  const [x1, y0] = toLocal(frame, p.x + p.w, p.y + p.h);
  const outline = (): THREE.Shape => {
    const shape = new THREE.Shape();
    roundedRect(shape, (x1 - x0) / 2 - PLAQUE.bevel, (y1 - y0) / 2 - PLAQUE.bevel, p.r * UNIT - PLAQUE.bevel, (x0 + x1) / 2, (y0 + y1) / 2);
    return shape;
  };
  put(extrude(outline(), { depth: PLAQUE.depth, bevel: PLAQUE.bevel, curve, bevelSegments: 2 }, front), lacquer());
  const capZ = front + PLAQUE.depth + 2 * PLAQUE.bevel + PLAQUE.lift;
  put(mapToPage(new THREE.ShapeGeometry(outline(), curve).translate(0, 0, capZ), frame), artMaterial());
}

export const menuProp: Recipe = (b) => {
  const high = b.detail === 'high';
  const body = b.group();
  coverHalf(b, 'left', body);
  coverHalf(b, 'right', body);
  const spineLength = COVER.height - 2 * COVER.spine - 0.004;
  b.add(new THREE.CapsuleGeometry(COVER.spine, spineLength, high ? 4 : 2, high ? 16 : 8), lacquer(), [0, COVER.height / 2, 0], [0, 0, 0], [1, 1, 1], body);
  // Centre the open menu on z = 0: the spine is at the back and the outer cover edges come forward.
  const box = new THREE.Box3().setFromObject(body, true);
  body.position.z = -(box.min.z + box.max.z) / 2;
};
