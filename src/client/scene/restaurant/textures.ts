/**
 * Procedural 2D canvas texture painters for restaurant wood, plaster, paper, tatami, fish, street view, and props.
 */
import * as THREE from 'three';
import { PALETTE, rng } from './geometry';

export function woodGrain(base: string, dark: string, light: string, seed: number, planks = 0): (ctx: CanvasRenderingContext2D, w: number, h: number) => void {
  return (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    const r = rng(seed);
    const count = Math.max(1, planks);
    const board = h / count;
    for (let i = 0; i < count; i++) {
      const y0 = i * board;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, y0, w, board);
      ctx.clip();
      ctx.fillStyle = i % 2 ? light : dark;
      ctx.globalAlpha = planks ? r() * 0.15 : 0.03;
      ctx.fillRect(0, y0, w, board);

      const knotX = w * (0.23 + r() * 0.54);
      const knotY = y0 + board * (0.3 + r() * 0.4);
      const knotWidth = w * (0.035 + r() * 0.025);
      const curl = 0.5 + r() * 3;
      const fibers = Math.max(28, Math.round(board * 0.95));
      for (let j = 0; j < fibers; j++) {
        const y = y0 + r() * board;
        const dy = y - knotY;
        const warp = Math.sign(dy) * board * 0.17 * Math.exp(-Math.abs(dy) / (board * 0.13));
        const wave = (0.014 + r() * 0.026) * board;
        ctx.strokeStyle = r() > 0.57 ? light : dark;
        ctx.globalAlpha = 0.08 + r() * 0.19;
        ctx.lineWidth = 0.35 + r() ** 2 * 2.1;
        ctx.beginPath();
        for (let k = 0; k <= 48; k++) {
          const x = (k / 48) * w;
          const theta = (k / 48) * Math.PI * 2;
          const grain = Math.sin(theta + curl + y * 0.085) + 0.28 * Math.sin(theta * 3 - y * 0.12);
          const dx = (x - knotX) / knotWidth;
          ctx.lineTo(x, y + wave * grain + warp * Math.exp(-dx * dx));
        }
        ctx.stroke();
      }
      ctx.strokeStyle = dark;
      for (let j = 1; j <= 3; j++) {
        ctx.globalAlpha = 0.26 - j * 0.04;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.ellipse(knotX, knotY, knotWidth * j * 0.37, board * j * 0.026, -0.055, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
    if (planks > 0) {
      ctx.save();
      ctx.globalAlpha = 0.46;
      ctx.fillStyle = dark;
      for (let i = 0; i < count; i++) ctx.fillRect(0, i * board, w, 1.2);
      ctx.globalAlpha = 0.34;
      ctx.fillStyle = light;
      for (let i = 0; i < count; i++) ctx.fillRect(0, i * board + 1.2, w, 0.8);
      ctx.restore();
    }
  };
}

export function seigaiha(ctx: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, r: number, ink: string, paper: string): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0, w, h);
  ctx.clip();
  ctx.fillStyle = paper;
  ctx.fillRect(x0, y0, w, h);
  for (let row = 0, y = y0 + h + r; y > y0 - r; row++, y -= r / 2) {
    for (let x = x0 + (row % 2 ? r : 0) - r; x < x0 + w + r; x += r * 2) {
      for (let k = 4; k > 0; k--) {
        ctx.beginPath();
        ctx.arc(x, y, (r * k) / 4, Math.PI, 0);
        ctx.fillStyle = k % 2 ? ink : paper;
        ctx.fill();
      }
    }
  }
  ctx.restore();
}


export function plasterDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#f3e8d2';
  ctx.fillRect(0, 0, w, h);
  const r = rng(101);
  for (let i = 0; i < 32; i++) {
    const x = r() * w, y = r() * h, radius = 25 + r() * 54;
    const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
    g.addColorStop(0, i % 2 ? 'rgba(180,150,108,0.11)' : 'rgba(255,251,240,0.24)');
    g.addColorStop(1, 'rgba(235,220,193,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  for (let i = 0; i < 4900; i++) {
    ctx.fillStyle = i % 2 ? 'rgba(139,111,77,0.16)' : 'rgba(255,252,243,0.32)';
    const size = 0.5 + r() * 1.45;
    ctx.fillRect(r() * w, r() * h, size * 1.45, size);
  }
}

export function floorDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  woodGrain('#754e36', '#472d20', '#966a49', 3, 7)(ctx, w, h);
  const r = rng(79);
  for (let i = 0; i < 7; i++) {
    const x = (0.08 + r() * 0.84) * w;
    const y = i * h / 7;
    ctx.fillStyle = 'rgba(53,35,24,0.52)';
    ctx.fillRect(x, y, 1.7, h / 7);
    ctx.fillStyle = 'rgba(208,152,107,0.21)';
    ctx.fillRect(x + 1.7, y, 1, h / 7);
  }
}

function paperFibres(ctx: CanvasRenderingContext2D, w: number, h: number, count: number, seed: number): void {
  const r = rng(seed);
  for (let i = 0; i < count; i++) {
    ctx.strokeStyle = i % 2 ? 'rgba(141,110,72,0.18)' : 'rgba(255,252,240,0.4)';
    ctx.lineWidth = 0.35 + r() * 0.65;
    ctx.beginPath();
    const x = r() * w, y = r() * h, a = r() * Math.PI, length = 2 + r() ** 2 * 14;
    const dx = Math.cos(a) * length, dy = Math.sin(a) * length;
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + dx * 0.6, y + dy * 0.5 + 2, x + dx, y + dy);
    ctx.stroke();
  }
}

export function washiDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const g = ctx.createRadialGradient(w * 0.53, h * 0.42, h * 0.06, w * 0.48, h * 0.46, h * 0.75);
  g.addColorStop(0, '#fffaee');
  g.addColorStop(0.64, '#f0e6ce');
  g.addColorStop(1, '#ded0b2');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  paperFibres(ctx, w, h, 670, 109);
}

export function brushedDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = rng(102);
  for (let y = 0; y < h; y++) {
    const value = 136 + Math.round(r() * 53);
    ctx.fillStyle = `rgb(${value},${value},${value})`;
    ctx.fillRect(0, y, w, 1);
  }
  for (let i = 0; i < 220; i++) {
    ctx.fillStyle = i % 2 ? 'rgba(240,240,240,0.22)' : 'rgba(51,51,51,0.18)';
    ctx.fillRect(r() * w, r() * h, 4 + r() * 28, 0.75);
  }
}

export function sudareDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h);
  const r = rng(113);
  for (let y = 0; y < h; y += 8) {
    // Soft 0.75px feather at the slat top/bottom so blended slats never shimmer or staircase across mip levels.
    const g = ctx.createLinearGradient(0, y, 0, y + 6.5);
    g.addColorStop(0, 'rgba(228,197,139,0.2)');
    g.addColorStop(0.14, '#e4c58b');
    g.addColorStop(0.5, r() > 0.5 ? '#b7905a' : '#c4a56b');
    g.addColorStop(0.88, '#7c6040');
    g.addColorStop(1, 'rgba(124,96,64,0.2)');
    ctx.fillStyle = g;
    ctx.fillRect(0, y, w, 6.5);
    ctx.fillStyle = 'rgba(76,55,34,0.16)';
    for (let i = 0; i < 6; i++) ctx.fillRect(r() * w, y + 1.2 + r() * 3.6, 18 + r() * 48, 0.7);
  }
  for (const x of [w * 0.18, w * 0.5, w * 0.82]) {
    ctx.fillStyle = '#665039';
    ctx.fillRect(x - 1.5, 0, 3, h);
    ctx.fillStyle = '#c4ac7c';
    for (let y = 2; y < h; y += 8) ctx.fillRect(x - 0.45, y, 1, 4);
  }
}

export function labelDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  washiDraw(ctx, w, h);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 36px "Yu Mincho", "Noto Serif CJK JP", serif';
  for (const [i, color] of [PALETTE.emerald, PALETTE.coral, '#404942', '#7b4840'].entries()) {
    const x = (i + 0.5) * w / 4;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.strokeRect(x - 25, 10, 50, h - 20);
    ctx.fillStyle = color;
    ctx.fillText('酒', x, h * 0.4);
    ctx.fillRect(x - 9, h * 0.62, 18, 18);
    ctx.strokeStyle = '#f1dfbf';
    ctx.strokeRect(x - 5, h * 0.62 + 4, 10, 10);
  }
}

export function iceDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#c6d4d2';
  ctx.fillRect(0, 0, w, h);
  const r = rng(127);
  for (let i = 0; i < 610; i++) {
    const x = r() * w, y = r() * h, s = 1 + r() ** 1.4 * 7;
    ctx.beginPath();
    ctx.moveTo(x - s, y - s * 0.2);
    ctx.lineTo(x - s * 0.35, y - s * 0.68);
    ctx.lineTo(x + s * (r() + 0.2), y - s * 0.31);
    ctx.lineTo(x + s * 0.78, y + s * 0.32);
    ctx.lineTo(x - s * 0.16, y + s * 0.76);
    ctx.closePath();
    ctx.fillStyle = r() > 0.35 ? 'rgba(242,247,241,0.64)' : 'rgba(91,131,140,0.26)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(248,254,251,0.62)';
    ctx.lineWidth = 0.65;
    ctx.stroke();
  }
}

export function fishDraw(base: string, fat: string, lines: number): (ctx: CanvasRenderingContext2D, w: number, h: number) => void {
  return (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    const r = rng(219 + lines);
    const grain = ctx.createLinearGradient(0, 0, 0, h);
    grain.addColorStop(0, 'rgba(118,49,37,0.18)');
    grain.addColorStop(0.45, 'rgba(255,222,193,0.2)');
    grain.addColorStop(1, 'rgba(92,39,34,0.13)');
    ctx.fillStyle = grain;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = fat;
    for (let i = -1; i <= lines; i++) {
      ctx.lineWidth = 1.1 + r() * 2.2;
      ctx.globalAlpha = 0.45 + r() * 0.34;
      ctx.beginPath();
      const x = ((i + 0.5) * w) / lines;
      ctx.moveTo(x - 22, 0);
      ctx.bezierCurveTo(x - 13, h * 0.41, x + 15, h * 0.58, x + 21, h);
      ctx.stroke();
      ctx.globalAlpha *= 0.39;
      ctx.lineWidth *= 0.5;
      ctx.beginPath();
      ctx.moveTo(x - 17, 0);
      ctx.bezierCurveTo(x, h * 0.41, x + 20, h * 0.64, x + 26, h);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };
}

export function tamagoDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 ? '#f7d35c' : '#f2c544';
    ctx.fillRect(0, (i * h) / 8, w, h / 8);
  }
  ctx.fillStyle = 'rgba(170,100,20,0.35)';
  ctx.fillRect(0, 0, w, 4);
}

export function shisoDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#3f8a35';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#8cc46a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(w / 2, h);
  ctx.lineTo(w / 2, 0);
  for (let i = 1; i < 6; i++) {
    const y = h - (i * h) / 6;
    ctx.moveTo(w / 2, y + 8);
    ctx.lineTo(w * 0.15, y - 6);
    ctx.moveTo(w / 2, y + 8);
    ctx.lineTo(w * 0.85, y - 6);
  }
  ctx.stroke();
}

export function lemonDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#f2d54a';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#fff6c8';
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, w * 0.43, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f6dc5a';
  for (let i = 0; i < 9; i++) {
    const a0 = (i / 9) * Math.PI * 2 + 0.05, a1 = ((i + 1) / 9) * Math.PI * 2 - 0.05;
    ctx.beginPath();
    ctx.moveTo(w / 2, h / 2);
    ctx.arc(w / 2, h / 2, w * 0.38, a0, a1);
    ctx.closePath();
    ctx.fill();
  }
}

export function strawDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#b89b62';
  ctx.fillRect(0, 0, w, h);
  const r = rng(131);
  for (let y = 0; y < h; y += 8) {
    for (let x = -6; x < w; x += 6) {
      const at = x + (y % 16 ? 3 : 0);
      ctx.fillStyle = r() > 0.5 ? '#d0b57c' : '#c0a46e';
      ctx.fillRect(at, y, 5, 8);
      ctx.fillStyle = 'rgba(88,61,36,0.38)';
      ctx.fillRect(at, y + 6, 5, 2);
      ctx.fillStyle = 'rgba(255,238,190,0.35)';
      ctx.fillRect(at + 1, y + 1, 1, 5);
    }
  }
}

export function clothWeave(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = 'rgba(21,25,19,0.13)';
  for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
  ctx.fillStyle = 'rgba(255,240,210,0.13)';
  for (let x = 0; x < w; x += 3) ctx.fillRect(x, 0, 1, h);
}

export function towelDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#eee6d7';
  ctx.fillRect(0, 0, w, h);
  clothWeave(ctx, w, h);
  ctx.fillStyle = 'rgba(89,86,66,0.14)';
  for (const y of [h * 0.08, h * 0.16, h * 0.84, h * 0.92]) ctx.fillRect(0, y, w, 1.3);
}

export function cushionDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  seigaiha(ctx, 0, 0, w, h, 16, '#458671', '#24594d');
  clothWeave(ctx, w, h);
}

/** Woven rush with patterned heri binding on the long edges. */
export function tatamiDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = rng(151);
  ctx.fillStyle = '#cdc18b';
  ctx.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 2) {
    ctx.fillStyle = r() > 0.5 ? 'rgba(120,108,52,0.26)' : 'rgba(252,242,196,0.31)';
    ctx.fillRect(x, 0, 1, h);
  }
  for (let y = 0; y < h; y += 4) {
    ctx.fillStyle = 'rgba(98,89,40,0.15)';
    ctx.fillRect(0, y, w, 1);
    ctx.fillStyle = 'rgba(243,233,177,0.22)';
    for (let x = (y % 8 ? 1 : 4); x < w; x += 6) ctx.fillRect(x, y + 1, 3, 1);
  }
  for (const x of [0, w - 12]) {
    ctx.fillStyle = '#263b33';
    ctx.fillRect(x, 0, 12, h);
    ctx.fillStyle = '#67816a';
    ctx.fillRect(x + 2, 0, 1, h);
    ctx.fillRect(x + 9, 0, 1, h);
    ctx.fillStyle = '#87927a';
    for (let y = 2; y < h; y += 7) ctx.fillRect(x + 5, y, 2, 2);
  }
}

/** Woven runner from the entrance to the counter: emerald field, ivory and coral borders, wave bands at both ends. */
export function runnerDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = PALETTE.emerald;
  ctx.fillRect(0, 0, w, h);
  clothWeave(ctx, w, h);
  const r = rng(197);
  for (let y = 0; y < h; y += 2) {
    ctx.fillStyle = r() > 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.05)';
    ctx.fillRect(0, y, w, 1);
  }
  for (const y of [0, h - 44]) seigaiha(ctx, 10, y + 6, w - 20, 32, 10, '#2a7262', PALETTE.ivory);
  ctx.strokeStyle = PALETTE.ivory;
  ctx.lineWidth = 4;
  ctx.strokeRect(6, 4, w - 12, h - 8);
  ctx.strokeStyle = PALETTE.coral;
  ctx.lineWidth = 2;
  ctx.strokeRect(13, 46, w - 26, h - 92);
  ctx.strokeStyle = '#53816c';
  ctx.lineWidth = 1;
  ctx.strokeRect(17, 48, w - 34, h - 96);
}

/** Staggered granite flags, with darker damp stone at the lane edge. */
export function tatakiDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#302b28';
  ctx.fillRect(0, 0, w, h);
  const r = rng(157);
  const courses = [
    { y: 0, bottom: 0.32, joints: [0, 0.23, 0.49, 0.69, 1] },
    { y: 0.32, bottom: 0.67, joints: [0, 0.15, 0.36, 0.6, 0.85, 1] },
    { y: 0.67, bottom: 1, joints: [0, 0.28, 0.5, 0.77, 1] },
  ];
  const damp = ctx.createLinearGradient(0, h * 0.5, 0, h);
  damp.addColorStop(0, 'rgba(31,34,43,0)');
  damp.addColorStop(1, 'rgba(37,41,51,0.36)');
  const sheen = ctx.createRadialGradient(w * 0.39, h * 0.94, 0, w * 0.39, h * 0.94, h * 0.44);
  sheen.addColorStop(0, 'rgba(193,181,162,0.37)');
  sheen.addColorStop(1, 'rgba(193,181,162,0)');
  const mineral = ['rgba(37,32,31,0.38)', 'rgba(222,210,194,0.29)', 'rgba(174,111,77,0.18)'];
  for (const course of courses) {
    for (let i = 1; i < course.joints.length; i++) {
      const left = course.joints[i - 1]! * w + 1.2, right = course.joints[i]! * w - 1.2;
      const near = course.y * h + 1.8, far = course.bottom * h - 1.8;
      const chip = () => 1 + r() * 4;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(left + chip(), near + r() * 2);
      ctx.lineTo(right - chip() * 2, near);
      ctx.lineTo(right, near + chip() * 2);
      ctx.lineTo(right - r() * 2, far - chip());
      ctx.lineTo(right - chip(), far);
      ctx.lineTo(left + chip() * 2, far - r() * 2);
      ctx.lineTo(left, far - chip() * 2);
      ctx.lineTo(left + r() * 2, near + chip());
      ctx.closePath();
      ctx.clip();
      const tone = 100 + r() * 59;
      const stone = ctx.createLinearGradient(left, near, right, far);
      stone.addColorStop(0, `rgb(${tone + 21},${tone + 13},${tone + 7})`);
      stone.addColorStop(0.4, `rgb(${tone + 5},${tone + 2},${tone - 3})`);
      stone.addColorStop(1, `rgb(${tone - 10},${tone - 12},${tone - 17})`);
      ctx.fillStyle = stone;
      ctx.fillRect(left, near, right - left, far - near);
      ctx.strokeStyle = 'rgba(231,219,194,0.34)';
      ctx.lineWidth = 2;
      ctx.stroke();
      for (let j = 0; j < 290; j++) {
        ctx.fillStyle = mineral[j % mineral.length]!;
        const size = 0.45 + r() ** 2 * 2.1;
        ctx.fillRect(left + r() * (right - left), near + r() * (far - near), size, size * (0.4 + r()));
      }
      ctx.fillStyle = damp;
      ctx.fillRect(left, near, right - left, far - near);
      ctx.fillStyle = sheen;
      ctx.fillRect(left, near, right - left, far - near);
      ctx.restore();
    }
  }
}

/** A loose brushed character: a few horizontal, vertical, sweeping and dot strokes around (cx, cy). */
function brushGlyph(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, r: () => number, ink: string): void {
  ctx.strokeStyle = ink;
  ctx.lineCap = 'round';
  const strokes = 3 + Math.floor(r() * 3);
  for (let i = 0; i < strokes; i++) {
    const kind = Math.floor(r() * 4);
    ctx.lineWidth = s * (0.08 + r() * 0.06);
    ctx.beginPath();
    if (kind === 0) {
      const y = cy + (r() - 0.5) * s * 0.8;
      ctx.moveTo(cx - s * 0.42 * (0.5 + r() * 0.5), y);
      ctx.quadraticCurveTo(cx, y - s * 0.08, cx + s * 0.42 * (0.5 + r() * 0.5), y + s * 0.04);
    } else if (kind === 1) {
      const x = cx + (r() - 0.5) * s * 0.6;
      ctx.moveTo(x, cy - s * 0.45);
      ctx.lineTo(x + s * 0.03, cy + s * 0.45 * (0.4 + r() * 0.6));
    } else if (kind === 2) {
      ctx.moveTo(cx + (r() - 0.3) * s * 0.3, cy - s * 0.3);
      ctx.quadraticCurveTo(cx - s * 0.1, cy + s * 0.1, cx - s * 0.42, cy + s * 0.4);
    } else {
      const x = cx + (r() - 0.5) * s * 0.6, y = cy + (r() - 0.5) * s * 0.6;
      ctx.moveTo(x, y);
      ctx.lineTo(x + s * 0.1, y + s * 0.12);
    }
    ctx.stroke();
  }
}

/** Eight hinoki menu tags (o-shinagaki fuda) side by side: brushed dish names and a vermilion price. */
export function fudaDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = rng(167);
  const n = 8, tw = w / n;
  for (let i = 0; i < n; i++) {
    const x0 = i * tw;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#f1dfb8');
    g.addColorStop(1, '#ddc190');
    ctx.fillStyle = g;
    ctx.fillRect(x0, 0, tw, h);
    ctx.strokeStyle = 'rgba(120,84,48,0.6)';
    ctx.lineWidth = 2;
    ctx.strokeRect(x0 + 2, 2, tw - 4, h - 4);
    const count = 2 + Math.floor(r() * 2);
    for (let k = 0; k < count; k++) brushGlyph(ctx, x0 + tw / 2, h * (0.13 + (k * 0.6) / count), tw * 0.6, r, '#1d1512');
    ctx.fillStyle = PALETTE.coral;
    for (let k = 0; k < 2; k++) ctx.fillRect(x0 + tw * 0.34, h * (0.84 + k * 0.05), tw * 0.32, 5);
  }
}

/** Shop sign over the entrance: dark walnut, gilt border, ivory and vermilion crest between brushed characters. */
export function kanbanDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  woodGrain('#4a2c1a', '#2e1a0f', '#5e3a24', 173)(ctx, w, h);
  ctx.strokeStyle = '#c9a25b';
  ctx.lineWidth = 3;
  ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.fillStyle = PALETTE.ivory;
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 34, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = PALETTE.coral;
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 22, 0, Math.PI * 2);
  ctx.fill();
  const r = rng(179);
  for (const x of [0.17, 0.32, 0.68, 0.83]) brushGlyph(ctx, x * w, h / 2, 64, r, '#ecd6a2');
}

/** Indigo-dyed linen with a three-petal crest and stitched seigaiha hems. */
export function norenDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const panelW = w / 3, r = rng(186);
  const ink = '#dccc9e', borderY = h * 0.73;
  for (let panel = 0; panel < 3; panel++) {
    const x = panel * panelW;
    const cloth = ctx.createLinearGradient(x, 0, x + panelW, 0);
    cloth.addColorStop(0, '#132c31');
    cloth.addColorStop(0.2, '#235052');
    cloth.addColorStop(0.56, '#22464c');
    cloth.addColorStop(0.84, '#2a5453');
    cloth.addColorStop(1, '#152e34');
    ctx.fillStyle = cloth;
    ctx.fillRect(x, 0, panelW + 1, h);
    seigaiha(ctx, x, borderY, panelW, h - borderY, 17, '#93a995', '#22444a');
    ctx.fillStyle = '#142d31';
    ctx.fillRect(x, 0, panelW, 7);
    ctx.fillRect(x, h - 5, panelW, 5);
    ctx.fillStyle = 'rgba(236,212,161,0.64)';
    ctx.fillRect(x, borderY - 2, panelW, 1.2);
    for (const y of [4, h - 3]) {
      for (let dx = 3; dx < panelW - 3; dx += 5) ctx.fillRect(x + dx, y, 2.5, 0.8);
    }
    for (const dx of [2, panelW - 3]) {
      for (let y = 8; y < h - 6; y += 5) ctx.fillRect(x + dx, y, 0.7, 2.5);
    }
  }
  ctx.save();
  ctx.translate(w / 2, h * 0.402);
  ctx.fillStyle = ctx.strokeStyle = ink;
  for (const [radius, width] of [[36.5, 1.1], [32.5, 1.9], [28.9, 0.65]]) {
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let i = 0; i < 3; i++) {
    ctx.rotate(Math.PI * 2 / 3);
    ctx.beginPath();
    ctx.moveTo(0, -4);
    ctx.bezierCurveTo(-21, -11, -12, -31, -1, -22);
    ctx.lineTo(0, -19);
    ctx.lineTo(1, -22);
    ctx.bezierCurveTo(12, -31, 21, -11, 0, -4);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(0, 15.8, 1.2, 4.1, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(0, 0, 2.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  clothWeave(ctx, w, h);
  for (let i = 0; i < 1900; i++) {
    ctx.fillStyle = i % 2 ? 'rgba(238,225,193,0.14)' : 'rgba(16,29,32,0.19)';
    ctx.fillRect(r() * w, r() * h, 0.65 + r() * 2.5, 0.65);
  }
}

export const LANTERN_RIBS = 14;

export function lanternPaperDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#dbab74');
  g.addColorStop(0.23, '#fff0d7');
  g.addColorStop(0.52, '#fff9ed');
  g.addColorStop(0.83, '#ffe7c6');
  g.addColorStop(1, '#cb9561');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  paperFibres(ctx, w, h, 750, 89);
  for (const u of [0.25, 0.75]) {
    ctx.save();
    ctx.translate(w * u, h * 0.49);
    ctx.scale(w * 0.057, h * 0.127);
    ctx.strokeStyle = ctx.fillStyle = 'rgba(115,35,25,0.72)';
    ctx.lineWidth = 0.064;
    ctx.beginPath();
    ctx.arc(0, 0, 0.94, 0, Math.PI * 2);
    ctx.stroke();
    for (let petal = 0; petal < 5; petal++) {
      ctx.beginPath();
      ctx.ellipse(0, -0.46, 0.177, 0.277, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.rotate(Math.PI * 2 / 5);
    }
    ctx.beginPath();
    ctx.arc(0, 0, 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const step = h / LANTERN_RIBS;
  for (let i = 0; i < LANTERN_RIBS; i++) {
    const y = i * step;
    const fold = ctx.createLinearGradient(0, y, 0, y + step);
    fold.addColorStop(0, 'rgba(115,54,25,0.34)');
    fold.addColorStop(0.22, 'rgba(115,54,25,0)');
    fold.addColorStop(0.58, 'rgba(255,246,214,0.12)');
    fold.addColorStop(1, 'rgba(115,54,25,0.34)');
    ctx.fillStyle = fold;
    ctx.fillRect(0, y, w, step);
  }
  ctx.fillStyle = 'rgba(160,110,63,0.23)';
  ctx.fillRect(w * 0.51, 0, 2.6, h);
}

export function screenDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = rng(141);
  const tile = 64;
  for (let y = 0; y < h; y += tile) {
    for (let x = 0; x < w; x += tile) {
      const tone = 0.94 + r() * 0.12;
      const gilding = ctx.createLinearGradient(x, y, x + tile, y + tile);
      gilding.addColorStop(0, `rgb(${Math.round(201 * tone)},${Math.round(165 * tone)},${Math.round(100 * tone)})`);
      gilding.addColorStop(1, `rgb(${Math.round(230 * tone)},${Math.round(194 * tone)},${Math.round(129 * tone)})`);
      ctx.fillStyle = gilding;
      ctx.fillRect(x, y, tile, tile);
      ctx.strokeStyle = 'rgba(136,99,55,0.22)';
      ctx.strokeRect(x, y, tile, tile);
    }
  }
  paperFibres(ctx, w, h, 1100, 59);
  ctx.fillStyle = 'rgba(250,224,172,0.53)';
  for (const [y, x0, x1] of [[0.22, 0.04, 0.54], [0.36, 0.48, 1], [0.54, 0, 0.46], [0.62, 0.13, 0.7]]) {
    ctx.beginPath();
    ctx.roundRect(x0 * w, y * h, (x1 - x0) * w, h * 0.035, h * 0.018);
    ctx.fill();
  }
  seigaiha(ctx, 0, h * 0.81, w, h * 0.19, 19, '#6c8872', '#396451');
  ctx.fillStyle = '#aa5840';
  ctx.beginPath();
  ctx.arc(w * 0.25, h * 0.35, h * 0.079, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineCap = 'round';
  for (const [x0, y0, cx, cy, x1, y1, width] of [
    [0.82, 0.83, 0.59, 0.65, 0.74, 0.53, 16], [0.74, 0.54, 0.83, 0.39, 0.61, 0.21, 9],
    [0.71, 0.59, 0.56, 0.52, 0.39, 0.5, 7], [0.71, 0.41, 0.84, 0.27, 0.95, 0.28, 6],
    [0.66, 0.30, 0.57, 0.25, 0.46, 0.21, 4], [0.76, 0.52, 0.85, 0.44, 0.95, 0.46, 4],
  ]) {
    ctx.beginPath();
    ctx.moveTo(x0 * w, y0 * h);
    ctx.quadraticCurveTo(cx * w, cy * h, x1 * w, y1 * h);
    ctx.lineWidth = width;
    ctx.strokeStyle = '#4c3d2b';
    ctx.stroke();
    ctx.lineWidth = width * 0.28;
    ctx.strokeStyle = '#725840';
    ctx.stroke();
  }
  for (const [x, y, scale] of [[0.42, 0.48, 1.25], [0.53, 0.48, 0.79], [0.86, 0.43, 1.12], [0.91, 0.25, 1], [0.8, 0.278, 0.86], [0.47, 0.202, 0.93], [0.61, 0.192, 1.17]]) {
    for (let i = 0; i < 26; i++) {
      const dx = (r() - 0.5) * 99 * scale;
      const py = y * h - Math.cos(dx / (35 * scale)) * (4 + r() * 11) * scale;
      const px = x * w + dx;
      ctx.fillStyle = ['#385746', '#466b53', '#5c7f5d'][i % 3];
      ctx.beginPath();
      ctx.ellipse(px, py, (4 + r() * 9) * scale, (2.5 + r() * 3.4) * scale, -0.12 + r() * 0.23, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(214,207,143,0.47)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      for (let j = 0; j < 3; j++) {
        ctx.moveTo(px, py + 1.2);
        ctx.lineTo(px + (j - 1) * 4.5 * scale, py - 3.8 * scale);
      }
      ctx.stroke();
    }
  }
}


/** Flat-colour swatches along the bottom edge of the cat atlas's head band (hidden inside the collar). */
export const NEKO_SWATCH = { white: 0, pink: 1, red: 2, orange: 3, black: 4, gold: 5 } as const;
const NEKO_SWATCH_COLOURS = ['#f7f1e3', '#f2a0a0', '#c8322a', '#e58a3a', '#221a17', '#e0b040'];

/** Point every UV of `g` at one swatch of the cat atlas: a flat glaze colour (constant UVs sample the top mip). */
export function nekoSwatch(g: THREE.BufferGeometry, name: keyof typeof NEKO_SWATCH): THREE.BufferGeometry {
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (16 + 32 * NEKO_SWATCH[name]) / 512, 1 - 250 / 512);
  return g;
}

/** Squeeze the UVs of `g` into the atlas rectangle starting at (u0, v0). */
export function nekoRegion(g: THREE.BufferGeometry, u0: number, v0: number, du: number, dv: number): THREE.BufferGeometry {
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * du, v0 + uv.getY(i) * dv);
  return g;
}

/**
 * Painted glaze of the beckoning cat, one 512 atlas: the top half wraps the head sphere (face at u = 0.75, the front),
 * the bottom quarters hold the body lathe (front at its u = 0.5), the raised paw sphere and the koban coin face.
 */
export function nekoDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = NEKO_SWATCH_COLOURS[0];
  ctx.fillRect(0, 0, w, h);
  const blob = (x: number, y: number, rx: number, ry: number, colour: string, seed: number): void => {
    const r = rng(seed);
    ctx.fillStyle = colour;
    ctx.beginPath();
    for (let i = 0; i <= 12; i++) {
      const a = (i / 12) * Math.PI * 2, k = 0.8 + r() * 0.35;
      const px = x + Math.cos(a) * rx * k, py = y + Math.sin(a) * ry * k;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.quadraticCurveTo(x + Math.cos(a - 0.26) * rx * 1.12 * k, y + Math.sin(a - 0.26) * ry * 1.12 * k, px, py);
    }
    ctx.fill();
  };
  // Head: calico patches on the crown, then the face.
  const fx = 384, fy = 124;
  blob(322, 66, 30, 24, '#221a17', 3);
  blob(446, 58, 26, 20, '#e58a3a', 5);
  blob(150, 70, 40, 30, '#e58a3a', 7);
  blob(214, 50, 22, 18, '#221a17', 9);
  for (const s of [-1, 1]) {
    const blush = ctx.createRadialGradient(fx + s * 50, fy + 24, 0, fx + s * 50, fy + 24, 15);
    blush.addColorStop(0, 'rgba(240,130,130,0.55)');
    blush.addColorStop(1, 'rgba(240,130,130,0)');
    ctx.fillStyle = blush;
    ctx.fillRect(fx + s * 50 - 15, fy + 9, 30, 30);
    ctx.save();
    ctx.translate(fx + s * 30, fy - 8);
    ctx.rotate(s * 0.18);
    ctx.fillStyle = '#221a17';
    ctx.beginPath();
    ctx.ellipse(0, 0, 14, 16, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e9b52c';
    ctx.beginPath();
    ctx.ellipse(0, 1, 11, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#7a9a3a';
    ctx.beginPath();
    ctx.ellipse(0, 4, 8, 8, 0, 0, Math.PI);
    ctx.fill();
    ctx.fillStyle = '#16100d';
    ctx.beginPath();
    ctx.ellipse(0, 1, 3.5, 11, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-4, -5, 3.2, 0, Math.PI * 2);
    ctx.arc(4, 6, 1.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = '#221a17';
    ctx.lineCap = 'round';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(fx + s * 20, fy - 34);
    ctx.quadraticCurveTo(fx + s * 30, fy - 40, fx + s * 40, fy - 35);
    ctx.stroke();
    ctx.lineWidth = 1.6;
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.moveTo(fx + s * 18, fy + 18 + k * 4);
      ctx.quadraticCurveTo(fx + s * 44, fy + 10 + k * 7, fx + s * 72, fy + 4 + k * 13);
      ctx.stroke();
    }
  }
  ctx.fillStyle = '#c8322a';
  ctx.beginPath();
  ctx.ellipse(fx, fy + 30, 8, 6, 0, 0, Math.PI);
  ctx.fill();
  ctx.strokeStyle = '#221a17';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(fx, fy + 18);
  ctx.lineTo(fx, fy + 24);
  ctx.arc(fx - 6, fy + 24, 6, 0, Math.PI);
  ctx.moveTo(fx + 12, fy + 24);
  ctx.arc(fx + 6, fy + 24, 6, 0, Math.PI);
  ctx.stroke();
  NEKO_SWATCH_COLOURS.forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.fillRect(i * 32, 244, 32, 12);
  });
  // Body (x 0-256, y 256-512): calico patches and the red bib with gold waves under the collar.
  blob(52, 360, 30, 40, '#e58a3a', 11);
  blob(196, 380, 24, 30, '#221a17', 13);
  blob(232, 330, 12, 14, '#e58a3a', 15);
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(128, 314, 42, 78, 0, 0, Math.PI);
  ctx.closePath();
  ctx.clip();
  ctx.fillStyle = '#c8322a';
  ctx.fillRect(80, 300, 96, 100);
  ctx.strokeStyle = '#e0b040';
  ctx.lineWidth = 2;
  for (let row = 0; row < 5; row++) {
    for (let col = -1; col < 6; col++) {
      ctx.beginPath();
      ctx.arc(86 + col * 18 + (row % 2) * 9, 330 + row * 14, 7, Math.PI, 0);
      ctx.stroke();
    }
  }
  ctx.restore();
  ctx.strokeStyle = '#e0b040';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(128, 314, 42, 78, 0, 0, Math.PI);
  ctx.stroke();
  // Raised paw (x 256-384): pink pads on the palm, which faces the front (u = 0.75 of its sphere).
  ctx.fillStyle = '#f2a0a0';
  ctx.beginPath();
  ctx.ellipse(352, 398, 12, 9, 0, 0, Math.PI * 2);
  for (const [px, py] of [[339, 377], [352, 371], [365, 377]] as const) {
    ctx.moveTo(px + 5.5, py);
    ctx.arc(px, py, 5.5, 0, Math.PI * 2);
  }
  ctx.fill();
  // Koban face (x 384-512): gold oval with ridges, a brushed inscription and a vermilion seal.
  const gold = ctx.createLinearGradient(384, 256, 512, 512);
  gold.addColorStop(0, '#f7da6a');
  gold.addColorStop(1, '#c48f26');
  ctx.fillStyle = gold;
  ctx.fillRect(384, 256, 128, 256);
  ctx.strokeStyle = 'rgba(140,96,20,0.6)';
  ctx.lineWidth = 2;
  for (let y = 270; y < 500; y += 12) {
    ctx.beginPath();
    ctx.moveTo(392, y);
    ctx.lineTo(504, y);
    ctx.stroke();
  }
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#a87418';
  ctx.beginPath();
  ctx.ellipse(448, 384, 58, 122, 0, 0, Math.PI * 2);
  ctx.stroke();
  const r = rng(199);
  for (let k = 0; k < 3; k++) brushGlyph(ctx, 448, 318 + k * 52, 42, r, '#3a2410');
  ctx.fillStyle = '#c8322a';
  ctx.fillRect(436, 470, 24, 18);
}
