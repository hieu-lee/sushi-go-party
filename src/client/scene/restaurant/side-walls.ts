import * as THREE from 'three';
import { addLight } from '../post';
import { box, canvasTex, FLOOR_Y, lathe, paintGeometry, rbox, rng, tf, type Batch } from './geometry';
import type { MaterialName, RestaurantKit } from './kit';
import { blade, taperedTube } from './props';
import { washiDraw } from './textures';

type WallPosition = [wallZ: number, y: number, inset: number];
type Size = [width: number, height: number, depth: number];

function wallBatch(b: Batch, kit: RestaurantKit, side: -1 | 1) {
  const across = -side * Math.PI / 2;
  const pose = ([z, y, inset]: WallPosition, roll = 0) => tf(side * (13 - inset), y, z, 0, across, roll);
  return {
    add(g: THREE.BufferGeometry, material: THREE.Material, at: WallPosition, roll = 0) {
      b.add(g, material, pose(at, roll));
    },
    wood(name: MaterialName, [w, h, d]: Size, at: WallPosition, bevel = 0.018) {
      b.add(rbox(w, h, d, bevel), kit.mat(name), pose(at), { uv: { scale: 2.35, grain: h > w ? 1 : 2 } });
    },
    plane(g: THREE.PlaneGeometry, material: THREE.Material, at: WallPosition) {
      b.add(g, material, pose(at), { receive: false });
    },
  };
}
type WallBatch = ReturnType<typeof wallBatch>;

function buildAndon(wall: WallBatch, kit: RestaurantKit, paper: THREE.Material, halo: THREE.Material): void {
  const brass = kit.mat('brass');
  const pin = new THREE.CylinderGeometry(0.028, 0.028, 0.018, 12).rotateX(Math.PI / 2);
  const shade = box(0.48, 0.94, 0.32);
  const wash = new THREE.PlaneGeometry(2.65, 2.7);
  const postWidth = 0.268;
  const postWash = new THREE.PlaneGeometry(postWidth, 2.7);
  const postUv = postWash.getAttribute('uv');
  for (let i = 0; i < postUv.count; i++) postUv.setX(i, 0.5 + (postUv.getX(i) - 0.5) * postWidth / 2.65);
  const y = 3.35;
  for (const z of [-5.2, 0.2, 5.6]) {
    // The broad wash sits behind the shoji panes, with its central strip repeated on the cedar face.
    wall.plane(wash, halo, [z, y, 0.049]);
    wall.plane(postWash, halo, [z, y, 0.306]);
    wall.wood('walnut', [0.39, 1.33, 0.08], [z, y, 0.333]);
    wall.add(shade, paper, [z, y, 0.535]);
    for (const sign of [-1, 1]) {
      wall.add(pin, brass, [z, y + sign * 0.602, 0.379]);
      wall.wood('walnut', [0.58, 0.077, 0.407], [z, y + sign * 0.501, 0.558]);
      wall.wood('cedar', [0.63, 0.047, 0.445], [z, y + sign * 0.548, 0.557]);
      wall.wood('cedar', [0.045, 0.945, 0.038], [z + sign * 0.24, y, 0.693], 0.008);
      wall.wood('cedar', [0.038, 0.945, 0.038], [z + sign * 0.24, y, 0.388], 0.008);
      wall.wood('cedar', [0.023, 0.926, 0.027], [z + sign * 0.242, y, 0.536], 0.004);
    }
    for (const offset of [-0.12, 0, 0.12]) {
      wall.wood('cedar', [0.023, 0.943, 0.028], [z + offset, y, 0.705], 0.004);
    }
    for (const height of [-0.27, 0.27]) {
      wall.wood('cedar', [0.48, 0.024, 0.018], [z, y + height, 0.711], 0.004);
      for (const offset of [-0.244, 0.244]) {
        wall.wood('cedar', [0.021, 0.024, 0.315], [z + offset, y + height, 0.539], 0.004);
      }
    }
  }
}

const PRINTS = [
  { title: '月桂', note: '純米酒', ink: '#234c40', seal: 'plum' },
  { title: '琥珀', note: '熟成酒', ink: '#873d28', seal: 'sun' },
  { title: '雪舟', note: '吟醸酒', ink: '#293845', seal: 'mountain' },
  { title: '青海', note: '純米吟醸', ink: '#244c5b', seal: 'waves' },
  { title: '鰆寿司', note: '春', ink: '#222b25', seal: 'plum' },
  { title: '桜海老', note: '春', ink: '#7d3029', seal: 'plum' },
  { title: '筍焼き', note: '春', ink: '#222b25', seal: 'plum' },
  { title: '蛤吸物', note: '春', ink: '#222b25', seal: 'plum' },
  { title: '菜の花', note: '春', ink: '#7d3029', seal: 'plum' },
  { title: '一期一会', note: '茶', ink: '#2f3b35', seal: 'sun' },
  { title: '寿', note: '清酒', ink: '#80372a', seal: 'waves' },
] satisfies readonly { title: string; note: string; ink: string; seal: 'plum' | 'sun' | 'mountain' | 'waves' }[];

const PRINT_TILE = 128;
const PRINT_GUTTER = 6;
const MINCHO = '"Yu Mincho", "Hiragino Mincho ProN", "Noto Serif CJK JP", serif';

function printedPaper(ctx: CanvasRenderingContext2D, _width: number, height: number): void {
  for (const [i, { title, note, ink, seal }] of PRINTS.entries()) {
    ctx.save();
    ctx.translate(i * PRINT_TILE, 0);
    ctx.beginPath();
    ctx.rect(0, 0, PRINT_TILE, height);
    ctx.clip();
    washiDraw(ctx, PRINT_TILE, height);
    ctx.lineWidth = 2;
    ctx.strokeStyle = ink;
    ctx.strokeRect(14, 15, 100, height - 30);
    ctx.lineWidth = 0.8;
    ctx.strokeRect(19, 20, 90, height - 40);
    const cx = PRINT_TILE / 2, cy = 45;
    ctx.fillStyle = ctx.strokeStyle = ink;
    ctx.beginPath();
    ctx.arc(cx, cy, 16, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    switch (seal) {
      case 'plum':
        for (let k = 0; k < 5; k++) {
          const theta = k * Math.PI * 0.4;
          const x = cx + 7 * Math.sin(theta), y = cy - 7 * Math.cos(theta);
          ctx.moveTo(x + 4, y);
          ctx.arc(x, y, 4, 0, Math.PI * 2);
        }
        break;
      case 'sun':
        ctx.arc(cx, cy, 9, 0, Math.PI * 2);
        break;
      case 'mountain':
        ctx.moveTo(cx - 12, cy + 8);
        ctx.lineTo(cx, cy - 10);
        ctx.lineTo(cx + 12, cy + 8);
        ctx.closePath();
        break;
      case 'waves':
        for (const x of [cx - 6, cx + 6]) {
          ctx.moveTo(x - 5, cy + 4);
          ctx.quadraticCurveTo(x, cy - 7, x + 5, cy + 4);
        }
        ctx.stroke();
        break;
    }
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${title.length >= 4 ? 30 : 38}px ${MINCHO}`;
    for (const [j, char] of [...title].entries()) {
      ctx.fillText(char, cx - (note.length > 1 ? 6 : 0), 124 + (j - (title.length - 1) / 2) * 32);
    }
    ctx.font = `12px ${MINCHO}`;
    for (const [j, char] of [...note].entries()) ctx.fillText(char, 94, 89 + j * 14);
    ctx.fillStyle = '#a63f2d';
    ctx.fillRect(cx - 10, 205, 20, 19);
    ctx.fillStyle = '#f9e6c3';
    ctx.fillText(note.charAt(0), cx, 215);
    ctx.restore();
  }
}

function printTile(g: THREE.BufferGeometry, index: number): THREE.BufferGeometry {
  const uv = g.getAttribute('uv');
  const start = index * PRINT_TILE + PRINT_GUTTER;
  for (let i = 0; i < uv.count; i++) {
    uv.setX(i, (start + uv.getX(i) * (PRINT_TILE - 2 * PRINT_GUTTER)) / (PRINTS.length * PRINT_TILE));
  }
  return g;
}

function sakeBottle(wall: WallBatch, kit: RestaurantKit, paper: THREE.Material, {
  at: [z, y, inset], width, height, glass, label, cap,
}: { at: WallPosition; width: number; height: number; glass: MaterialName; label: number; cap: MaterialName }): void {
  const r = width / 2;
  const body: [number, number][] = [
    [0, 0], [0.82, 0], [0.96, 0.018], [1, 0.053], [1, 0.62],
    [0.98, 0.67], [0.88, 0.712], [0.67, 0.752], [0.4, 0.8], [0.32, 0.86], [0.31, 0.982], [0, 0.982],
  ];
  wall.add(lathe(body).scale(r, height, r), kit.mat(glass), [z, y, inset]);
  wall.add(lathe([[0.31, 0.939], [0.37, 0.944], [0.37, 0.99], [0.33, 1], [0, 1]], 16)
    .scale(r, height, r), kit.mat(cap), [z, y, inset]);
  const radius = r + 0.004;
  const labelGeo = new THREE.CylinderGeometry(radius, radius, height * 0.49, 12, 1, true, -0.96, 1.92);
  wall.add(printTile(labelGeo, label), paper, [z, y + height * 0.343, inset]);
}

function masu(wall: WallBatch, z: number, y: number, inset: number, width: number): void {
  const lip = 0.033, h = 0.135;
  const inside = width - 2 * lip + 0.008;
  wall.wood('cedar', [inside, lip, inside], [z, y + lip / 2, inset], 0.006);
  for (const sign of [-1, 1]) {
    wall.wood('hinoki', [width, h, lip], [z, y + h / 2, inset + sign * (width - lip) / 2], 0.007);
    wall.wood('hinoki', [lip, h, width - 2 * lip], [z + sign * (width - lip) / 2, y + h / 2, inset], 0.006);
    for (const dy of [0.029, 0.091]) {
      wall.wood('cedar', [0.039, 0.018, 0.006], [z + sign * (width / 2 - 0.024), y + dy, inset + width / 2], 0.002);
    }
  }
}

function teaCaddy(wall: WallBatch, kit: RestaurantKit, at: WallPosition, scale: number, glaze: 'celadon' | 'ochre'): void {
  const jar = lathe([[0, 0], [0.135, 0], [0.152, 0.029], [0.181, 0.17], [0.175, 0.28],
    [0.146, 0.357], [0.106, 0.384], [0, 0.384]], 22).scale(scale, scale, scale);
  wall.add(jar, kit.mat(glaze), at);
  const lid = lathe([[0, 0.361], [0.124, 0.361], [0.131, 0.386], [0.104, 0.413], [0.043, 0.42],
    [0.035, 0.452], [0.026, 0.461], [0, 0.461]], 22).scale(scale, scale, scale);
  wall.add(lid, kit.mat(glaze === 'ochre' ? 'lacquerBlack' : 'emerald'), at);
}

function buildGallery(wall: WallBatch, kit: RestaurantKit, paper: THREE.Material): void {
  const center = 2.9, width = 4.34;
  const bottom = 1.4, low = bottom + 0.06, mid = 2.588, high = 3.754, top = 4.96;
  wall.wood('walnut', [width, 3.63, 0.085], [center, 3.18, 0.096]);
  wall.wood('boards', [width - 0.19, 3.46, 0.042], [center, 3.18, 0.158]);
  for (const y of [bottom, mid - 0.06, high - 0.06, top]) {
    wall.wood('cedar', [width + 0.06, 0.12, 0.76], [center, y, 0.509]);
    wall.wood('walnut', [width + 0.065, 0.08, 0.055], [center, y - 0.015, 0.89], 0.011);
  }
  for (const z of [0.76, 5.04]) wall.wood('walnut', [0.13, 3.54, 0.72], [z, 3.18, 0.475]);
  for (const [z, y0, y1] of [[3.36, low - 0.02, mid - 0.11], [2.31, mid - 0.006, high - 0.11], [3.54, high - 0.006, top - 0.05]]) {
    wall.wood('cedar', [0.105, y1 - y0, 0.7], [z, (y0 + y1) / 2, 0.471]);
  }

  const pin = new THREE.CylinderGeometry(0.036, 0.025, 0.035, 12).rotateX(Math.PI / 2);
  for (const z of [0.8, 2.9, 5]) {
    for (const y of [bottom, mid - 0.072, high - 0.072, top]) wall.add(pin, kit.mat('brass'), [z, y, 0.919]);
  }

  for (const bottle of [
    { at: [1.2, low, 0.52], width: 0.42, height: 0.942, glass: 'bottleGreen', cap: 'brass', label: 0 },
    { at: [1.84, low, 0.57], width: 0.385, height: 0.883, glass: 'bottleAmber', cap: 'lacquerBlack', label: 1 },
    { at: [2.46, low, 0.48], width: 0.426, height: 0.967, glass: 'inkGlaze', cap: 'brass', label: 2 },
    { at: [2.95, low, 0.56], width: 0.32, height: 0.762, glass: 'bottleGreen', cap: 'lacquerRed', label: 3 },
    { at: [3.95, high, 0.57], width: 0.36, height: 0.853, glass: 'bottleAmber', cap: 'lacquerBlack', label: 1 },
    { at: [4.46, high, 0.51], width: 0.41, height: 1.009, glass: 'bottleGreen', cap: 'brass', label: 3 },
  ] satisfies Parameters<typeof sakeBottle>[3][]) sakeBottle(wall, kit, paper, bottle);
  for (const [z, scale, y, inset] of [[3.86, 1.88, low, 0.55], [4.47, 1.55, low, 0.62], [1.29, 2.26, high, 0.51]]) {
    wall.add(kit.tokkuri().clone().scale(scale, scale, scale), kit.mat('stoneware'), [z, y, inset]);
  }
  for (const [z, y, inset, scale] of [[1.05, mid, 0.61, 0.92], [1.54, mid, 0.52, 1.28], [2.08, high, 0.57, 1]]) {
    teaCaddy(wall, kit, [z, y, inset], scale, 'celadon');
  }
  teaCaddy(wall, kit, [2.57, high, 0.49], 1.15, 'ochre');
  teaCaddy(wall, kit, [4.69, mid, 0.61], 1.31, 'ochre');

  for (const [z, count] of [[2.68, 2], [3.18, 3], [3.7, 1]]) {
    for (let i = 0; i < count; i++) masu(wall, z, mid + i * 0.135, 0.56 - i * 0.023, 0.39 - i * 0.017);
  }

  wall.wood('walnut', [0.53, 0.83, 0.084], [4.11, mid + 0.42, 0.25]);
  wall.wood('brass', [0.437, 0.745, 0.022], [4.11, mid + 0.42, 0.292], 0.008);
  wall.add(printTile(new THREE.PlaneGeometry(0.405, 0.713), 9), paper, [4.11, mid + 0.42, 0.305]);

  // Komodaru on a railed plinth, with a straw jacket and two raised bindings.
  const base = FLOOR_Y + 0.115, barrelZ = 2.92, barrelInset = 0.764;
  wall.wood('walnut', [1.45, 0.112, 1.17], [barrelZ, FLOOR_Y + 0.056, 0.666]);
  const barrel = lathe([[0, 0], [0.408, 0], [0.469, 0.115], [0.502, 0.37], [0.512, 0.66],
    [0.49, 0.98], [0.44, 1.125], [0.384, 1.162], [0, 1.162]]);
  wall.add(barrel, kit.mat('straw'), [barrelZ, base, barrelInset]);
  for (const [y, radius] of [[0.18, 0.481], [0.963, 0.493]]) {
    for (const coil of [-0.019, 0.019]) {
      wall.add(new THREE.TorusGeometry(radius, 0.023, 6, 32).rotateX(Math.PI / 2), kit.mat('cedar'),
        [barrelZ, base + y + coil, barrelInset]);
    }
  }
  wall.add(new THREE.CylinderGeometry(0.372, 0.375, 0.027, 32), kit.mat('hinoki'), [barrelZ, base + 1.167, barrelInset]);
  wall.add(printTile(new THREE.CylinderGeometry(0.519, 0.519, 0.655, 14, 1, true, -0.62, 1.24), 10),
    paper, [barrelZ, base + 0.57, barrelInset]);
}

function inkShape(ctx: CanvasRenderingContext2D, color: string, points: readonly (readonly [number, number])[]): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (const [x, y] of points) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fill();
}

/** One coastal landscape printed across three sheets, with a clear silhouette on each panel. */
function coastalPrint(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = rng(482);
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#7a9690');
  sky.addColorStop(0.45, '#e8d9af');
  sky.addColorStop(0.64, '#edc99c');
  sky.addColorStop(1, '#f5e9c9');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#ca624b';
  ctx.beginPath();
  ctx.arc(688, 128, 52, 0, Math.PI * 2);
  ctx.fill();

  inkShape(ctx, '#79978e', [[0, 289], [70, 253], [137, 270], [209, 239], [267, 246], [334, 200], [412, 228],
    [505, 222], [674, 260], [755, 230], [840, 208], [920, 250], [1010, 222], [1086, 248], [1152, 246], [1152, 364], [0, 364]]);
  inkShape(ctx, '#455f69', [[200, 340], [353, 295], [431, 252], [485, 206], [523, 151], [556, 104],
    [578, 110], [599, 105], [622, 147], [654, 192], [699, 239], [767, 279], [935, 337]]);
  inkShape(ctx, '#36545c', [[566, 115], [534, 202], [485, 262], [425, 294], [322, 330], [200, 340],
    [353, 295], [431, 252], [485, 206], [523, 151], [556, 104]]);
  inkShape(ctx, '#f4e7c8', [[493, 195], [523, 151], [556, 104], [578, 110], [599, 105], [622, 147], [644, 177],
    [622, 166], [617, 187], [602, 171], [589, 184], [579, 151], [565, 180], [555, 165], [539, 198], [532, 183], [512, 204], [513, 178]]);

  ctx.lineCap = 'round';
  for (let i = 0; i < 45; i++) {
    const x = r() * w, y = 222 + 108 * r();
    ctx.strokeStyle = i % 3 ? 'rgba(248,235,206,.4)' : 'rgba(241,223,191,.2)';
    ctx.lineWidth = 0.6 + r() * 3.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 18 + r() * 144, y);
    ctx.stroke();
  }

  const sea = ctx.createLinearGradient(0, 315, 0, h);
  sea.addColorStop(0, '#719084');
  sea.addColorStop(0.4, '#2e6b69');
  sea.addColorStop(1, '#233e54');
  ctx.fillStyle = sea;
  ctx.fillRect(0, 315, w, h - 315);
  for (let i = 0; i < 180; i++) {
    const x = r() * w, y = 317 + r() * 196, length = 5 + r() * (y - 310) * 0.6;
    ctx.strokeStyle = i % 3 ? 'rgba(208,224,193,.47)' : 'rgba(19,55,59,.37)';
    ctx.lineWidth = 0.6 + (y - 315) / 95;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + length * 0.56, y - length * 0.05, x + length, y);
    ctx.stroke();
  }
  ctx.fillStyle = '#274f59';
  ctx.beginPath();
  ctx.moveTo(536, 512);
  ctx.bezierCurveTo(657, 451, 781, 545, 854, 394);
  ctx.bezierCurveTo(898, 308, 976, 286, 1042, 320);
  ctx.bezierCurveTo(982, 319, 964, 348, 982, 375);
  ctx.bezierCurveTo(1026, 442, 1104, 364, 1152, 359);
  ctx.lineTo(1152, 512);
  ctx.closePath();
  ctx.fill();

  const foamBands = ['#ece2bc', '#94ad97', '#5a9b89', '#94ad97', '#ece2bc', '#5a9b89', '#94ad97', '#5a9b89'];
  for (const [i, color] of foamBands.entries()) {
    const offset = i * 8;
    ctx.strokeStyle = color;
    ctx.lineWidth = i === 0 ? 6 : 2.4;
    ctx.beginPath();
    ctx.moveTo(571 + 14 * i, 500 + offset);
    ctx.bezierCurveTo(663, 455 + offset, 807 + offset, 533, 862 + offset, 389 + offset);
    ctx.bezierCurveTo(913 + offset, 308 + offset, 977 + offset, 293 + offset, 1042 + offset, 320 + offset);
    ctx.stroke();
  }
  for (let i = 0; i < 120; i++) {
    const t = r() * Math.PI * 0.83;
    const x = 970 - Math.cos(t) * (103 + r() * 44), y = 427 - Math.sin(t) * (96 + r() * 43);
    ctx.fillStyle = i % 4 ? '#d4d6b1' : '#faf0d0';
    ctx.beginPath();
    ctx.ellipse(x, y, 1.1 + r() * 3, 0.8 + r() * 1.1, r(), 0, 2 * Math.PI);
    ctx.fill();
  }

  inkShape(ctx, '#243d35', [[0, 419], [74, 399], [108, 406], [158, 386], [179, 393], [237, 383],
    [279, 401], [312, 405], [348, 440], [421, 475], [450, 512], [0, 512]]);
  ctx.strokeStyle = '#49392f';
  ctx.lineWidth = 30;
  ctx.beginPath();
  ctx.moveTo(26, 482);
  ctx.bezierCurveTo(110, 382, 88, 263, 186, 187);
  ctx.bezierCurveTo(231, 156, 253, 152, 293, 128);
  ctx.stroke();
  for (const [x, y, anchorX, anchorY] of [[42, 272, 108, 309], [139, 248, 145, 239], [221, 211, 125, 269],
    [112, 183, 180, 192], [297, 161, 221, 165], [333, 131, 266, 145], [219, 117, 249, 151]]) {
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(anchorX, anchorY);
    ctx.quadraticCurveTo((anchorX + x) / 2, y, x, y - 16);
    ctx.stroke();
    for (let i = 0; i < 39; i++) {
      const distance = Math.sqrt(r()), angle = r() * Math.PI * 2;
      const px = x + Math.cos(angle) * distance * 54, py = y - 18 + Math.sin(angle) * distance * 20;
      ctx.fillStyle = i % 7 === 0 ? '#67836c' : i % 3 === 0 ? '#385f4d' : '#294b40';
      ctx.beginPath();
      ctx.ellipse(px, py, 7 + 13 * r(), 3.1 + r() * 3.7, -0.15, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.strokeStyle = '#9e8760';
  ctx.lineWidth = 1.8;
  for (const i of [-4, 0, 6]) {
    ctx.beginPath();
    ctx.moveTo(32 + i, 460);
    ctx.bezierCurveTo(113 + i, 369, 92 + i, 267, 182 + i, 192);
    ctx.stroke();
  }

  for (const [x, y, size] of [[900, 178, 1], [979, 212, 0.68]]) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    ctx.fillStyle = '#f5e9c9';
    ctx.beginPath();
    ctx.moveTo(-38, -11);
    ctx.bezierCurveTo(-19, -13, -9, -2, 0, 0);
    ctx.bezierCurveTo(8, -2, 32, -27, 42, -17);
    ctx.lineTo(25, -7);
    ctx.bezierCurveTo(26, 5, 7, 11, 1, 7);
    ctx.lineTo(-25, 5);
    ctx.bezierCurveTo(-17, 1, -24, -4, -38, -11);
    ctx.fill();
    ctx.strokeStyle = '#304942';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(-15, 3);
    ctx.quadraticCurveTo(4, 8, 19, 2);
    ctx.lineTo(36, 1);
    ctx.stroke();
    ctx.restore();
  }
  ctx.fillStyle = '#a94233';
  ctx.fillRect(1090, 450, 29, 32);
  ctx.strokeStyle = '#efcb9b';
  ctx.strokeRect(1093.5, 453.5, 22, 25);
  ctx.font = `bold 16px ${MINCHO}`;
  ctx.fillStyle = '#efcb9b';
  ctx.fillText('海', 1097, 472);

  for (let i = 0; i < 14000; i++) {
    ctx.fillStyle = i % 2 ? 'rgba(252,231,188,.18)' : 'rgba(34,30,22,.09)';
    ctx.fillRect(r() * w, r() * h, 0.5 + 1.6 * r(), 0.45 + r());
  }
}

function bambooPocket(wall: WallBatch, kit: RestaurantKit): void {
  const z = 1.06, base = 1.55, inset = 0.55;
  wall.wood('walnut', [0.23, 0.57, 0.1], [z, base + 0.28, 0.105], 0.026);
  wall.wood('cedar', [0.23, 0.08, 0.43], [z, base + 0.115, 0.3]);
  const cup = lathe([[0, 0], [0.11, 0], [0.15, 0.04], [0.145, 0.09], [0.151, 0.38],
    [0.158, 0.48], [0.148, 0.51], [0.118, 0.515], [0.111, 0.49], [0.111, 0.35], [0, 0.35]]);
  const green = new THREE.Color('#738453'), node = new THREE.Color('#b1a56b'), inside = new THREE.Color('#413a20');
  paintGeometry(cup, (x, y, depth, out) => {
    const groove = Math.sin(Math.atan2(depth, x) * 19 + y * 0.7) * 0.1;
    const rim = Math.max(Math.exp(-(((y - 0.05) * 48) ** 2)), Math.exp(-(((y - 0.475) * 55) ** 2)));
    out.copy(green).lerp(node, 0.26 + groove + rim * 0.55);
    if (y >= 0.35 && Math.hypot(x, depth) < 0.119) out.lerp(inside, 0.72);
  });
  wall.add(cup, kit.mat('bamboo'), [z, base, inset]);
  for (const dy of [0.114, 0.141]) {
    wall.add(new THREE.TorusGeometry(0.145, 0.015, 6, 24).rotateX(Math.PI / 2), kit.mat('rope'), [z, base + dy, inset]);
  }

  const leaf = blade(0.07, 0.16, -0.033, ['#31583d', '#829551', '#b0b575']);
  const petal = new THREE.SphereGeometry(1, 7, 5).scale(0.024, 0.038, 0.009);
  const blush = new THREE.Color('#da8d83'), ivory = new THREE.Color('#f4d6bd');
  paintGeometry(petal, (_x, y, _z, out) => out.copy(blush).lerp(ivory, THREE.MathUtils.clamp((y + 0.028) / 0.06, 0, 1)));
  const bud = new THREE.IcosahedronGeometry(0.027, 1);
  paintGeometry(bud, (_x, _y, _z, out) => out.copy(blush));
  const r = rng(241);
  for (const [reach, height, bend] of [[-0.46, 0.72, 0.03], [0.29, 0.9, -0.065], [0.42, 0.42, 0.1]]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(reach * 0.18, height * 0.37, bend * 0.7),
      new THREE.Vector3(reach * 0.6, height * 0.73, -bend * 0.4),
      new THREE.Vector3(reach, height, bend),
    ]);
    const originY = base + 0.42;
    wall.add(taperedTube(curve, 9, 6, 0.019, 0.0035), kit.mat('branch'), [z, originY, inset]);
    for (const t of [0.39, 0.58, 0.79, 0.99]) {
      const p = curve.getPoint(t);
      const at: WallPosition = [z - p.x, originY + p.y, inset + p.z];
      wall.add(leaf, kit.mat('leaf'), at, (r() - 0.5) * 2.6);
      if (t > 0.95) {
        wall.add(bud, kit.mat('blossom'), at);
        continue;
      }
      const phase = r() * Math.PI, centerY = at[1] + 0.037;
      for (let i = 0; i < 5; i++) {
        const a = phase + i * Math.PI * 0.4;
        wall.add(petal, kit.mat('blossom'), [at[0] + Math.sin(a) * 0.03, centerY + Math.cos(a) * 0.03, at[2] + 0.017], a);
      }
      wall.add(bud, kit.mat('ochre'), [at[0], centerY, at[2] + 0.019]);
    }
  }
}

function buildArtAndMenu(wall: WallBatch, kit: RestaurantKit, paper: THREE.Material): void {
  const print = kit.own(canvasTex(1152, 512, coastalPrint));
  print.wrapS = print.wrapT = THREE.ClampToEdgeWrapping;
  const ink = kit.own(new THREE.MeshStandardMaterial({
    map: print, roughness: 0.88, emissive: '#fff0d5', emissiveMap: print, emissiveIntensity: 0.19,
  }));
  const artY = 4.25;
  for (const [i, z] of [4.31, 2.9, 1.49].entries()) {
    wall.wood('walnut', [1.33, 2.0, 0.129], [z, artY, 0.119], 0.028);
    wall.wood('brass', [1.204, 1.87, 0.032], [z, artY, 0.184], 0.01);
    wall.wood('hinoki', [1.16, 1.82, 0.025], [z, artY, 0.2], 0.006);
    const picture = new THREE.PlaneGeometry(1.079, 1.715);
    const uv = picture.getAttribute('uv');
    for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / 3);
    wall.add(picture, ink, [z, artY, 0.215]);
  }

  const railZ = 3.12, railY = 2.72;
  wall.wood('walnut', [2.83, 0.185, 0.135], [railZ, railY, 0.126]);
  wall.wood('cedar', [2.74, 0.067, 0.075], [railZ, railY + 0.036, 0.183]);
  const peg = new THREE.CylinderGeometry(0.024, 0.019, 0.045, 10).rotateX(Math.PI / 2);
  for (let i = 0; i < 5; i++) {
    const z = railZ + (2 - i) * 0.514, y = railY - 0.435 + (i % 2) * 0.022;
    wall.wood(i % 3 === 1 ? 'cedar' : 'hinoki', [0.429, 0.88, 0.057], [z, y, 0.232], 0.014);
    wall.add(printTile(new THREE.PlaneGeometry(0.378, 0.799), 4 + i), paper, [z, y, 0.262]);
    wall.add(peg, kit.mat('brass'), [z, y + 0.405, 0.276]);
  }
  bambooPocket(wall, kit);
}

export function buildSideWalls(b: Batch, kit: RestaurantKit): void {
  const paperMap = kit.own(canvasTex(128, 256, washiDraw));
  const shade = kit.own(new THREE.MeshStandardMaterial({
    map: paperMap, color: '#fff1d4', emissiveMap: paperMap, emissive: '#ffd59a', emissiveIntensity: 1.02, roughness: 0.85,
  }));
  const haloMap = kit.own(canvasTex(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,198,119,0.47)');
    g.addColorStop(0.27, 'rgba(255,173,90,0.23)');
    g.addColorStop(0.63, 'rgba(255,145,66,0.075)');
    g.addColorStop(1, 'rgba(255,145,66,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }));
  const halo = kit.own(addLight(new THREE.MeshBasicMaterial({ map: haloMap, transparent: true, depthWrite: false })));
  const printMap = kit.own(canvasTex(PRINTS.length * PRINT_TILE, 256, printedPaper));
  const print = kit.own(new THREE.MeshStandardMaterial({
    map: printMap, roughness: 0.86, emissive: '#fff0d5', emissiveMap: printMap, emissiveIntensity: 0.1,
  }));
  const left = wallBatch(b, kit, -1), right = wallBatch(b, kit, 1);
  buildAndon(left, kit, shade, halo);
  buildAndon(right, kit, shade, halo);
  buildArtAndMenu(left, kit, print);
  buildGallery(right, kit, print);
}
