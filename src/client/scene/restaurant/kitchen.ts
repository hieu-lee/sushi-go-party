import * as THREE from 'three';
import { box, canvasTex, FLOOR_Y, lathe, rbox, rng, tf, type Batch, type BatchOptions } from './geometry';
import type { MaterialName, RestaurantKit } from './kit';

const wood = { uv: { scale: 1.4, grain: 0 } } satisfies BatchOptions;
const steel = { uv: { scale: 1.15, grain: 0 } } satisfies BatchOptions;

function tileDraw(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const random = rng(89);
  const tileW = w / 6, tileH = h / 15;
  ctx.fillStyle = '#9e8f7c';
  ctx.fillRect(0, 0, w, h);
  for (let row = 0; row < 15; row++) {
    for (let col = -1; col < 6; col++) {
      const x = (col + (row % 2) * 0.5) * tileW + 1.5;
      const y = row * tileH + 1.5;
      const glaze = ctx.createLinearGradient(0, y, 0, y + tileH - 3);
      const tint = 39 + random() * 7;
      glaze.addColorStop(0, '#fff5e1');
      glaze.addColorStop(0.23, `hsl(${tint} 40% ${84 + random() * 6}%)`);
      glaze.addColorStop(1, `hsl(${tint} 30% ${76 + random() * 5}%)`);
      ctx.beginPath();
      ctx.roundRect(x, y, tileW - 3, tileH - 3, 2.5);
      ctx.fillStyle = glaze;
      ctx.fill();
    }
  }
  const falloff = ctx.createRadialGradient(w * 0.46, h * 0.18, 0, w * 0.46, h * 0.18, h * 0.83);
  falloff.addColorStop(0, '#fff1ce');
  falloff.addColorStop(0.4, '#f2dcb7');
  falloff.addColorStop(0.72, '#b99d7f');
  falloff.addColorStop(1, '#7c6856');
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = falloff;
  ctx.fillRect(0, 0, w, h);
}

function thresholdSpill(b: Batch, kit: RestaurantKit, x: number, z: number, width: number, height: number, depth: number): void {
  const spill = kit.own(canvasTex(128, 128, (ctx, w, h) => {
    const pool = ctx.createRadialGradient(w / 2, h * 0.48, 0, w / 2, h * 0.48, w * 0.5);
    pool.addColorStop(0, 'rgba(232,166,105,0.112)');
    pool.addColorStop(0.38, 'rgba(232,166,105,0.085)');
    pool.addColorStop(0.75, 'rgba(232,166,105,0.027)');
    pool.addColorStop(1, 'rgba(232,166,105,0)');
    ctx.fillStyle = pool;
    ctx.fillRect(0, 0, w, h);
  }));
  const paint = kit.own(new THREE.MeshBasicMaterial({ map: spill, transparent: true, depthWrite: false }));
  const slabDepth = depth + 0.31;
  const slabZ = z + 0.31 - slabDepth / 2;
  b.add(rbox(width, 0.09, slabDepth, 0.016), kit.mat('stone'), tf(x, FLOOR_Y + 0.045, slabZ));
  b.add(new THREE.PlaneGeometry(width - 0.06, slabDepth - 0.06), paint, tf(x, FLOOR_Y + 0.092, slabZ, -Math.PI / 2));
  for (const side of [-1, 1]) {
    b.add(new THREE.PlaneGeometry(depth, height), paint, tf(x + side * (width / 2 - 0.025), FLOOR_Y + height / 2, z - depth / 2, 0, -side * Math.PI / 2));
  }
}

export function buildKitchen(
  b: Batch,
  kit: RestaurantKit,
  { x, z, width, height, depth }: { x: number; z: number; width: number; height: number; depth: number },
): void {
  const back = z - depth;
  const tile = kit.own(canvasTex(384, 896, tileDraw));
  tile.wrapS = tile.wrapT = THREE.ClampToEdgeWrapping;
  const glaze = kit.own(new THREE.MeshStandardMaterial({
    color: '#ddd0bb', map: tile, roughness: 0.43,
    emissive: '#fff4df', emissiveMap: tile, emissiveIntensity: 0.53,
  }));
  b.add(new THREE.PlaneGeometry(width, height), glaze, tf(x, FLOOR_Y + height / 2, back));
  thresholdSpill(b, kit, x, z, width, height, depth);

  const copper = kit.own(new THREE.MeshStandardMaterial({
    color: '#be7450', roughness: 0.4, metalness: 0.67, emissive: '#b46035', emissiveIntensity: 0.13,
  }));
  addPendant(b, kit, copper, x - 0.16, back + 0.39, FLOOR_Y + height);
  addPassShelf(b, kit, copper, x, back);
  addPrepCounter(b, kit, copper, x, back);
}

function addPendant(b: Batch, kit: RestaurantKit, copper: THREE.Material, x: number, z: number, ceiling: number): void {
  const bulb = kit.own(new THREE.MeshStandardMaterial({
    color: '#e8c394', roughness: 0.45, emissive: '#ffdfad', emissiveIntensity: 0.74,
  }));
  const rimY = ceiling - 1.19;
  const shade = lathe([[0.24, 0], [0.26, 0], [0.26, 0.029], [0.229, 0.08], [0.189, 0.141], [0.105, 0.203], [0.053, 0.218], [0.045, 0.178], [0.18, 0.09], [0.24, 0]], 28);
  b.add(shade, kit.mat('steelDark'), tf(x, rimY, z));
  b.add(new THREE.CylinderGeometry(0.238, 0.243, 0.024, 28), bulb, tf(x, rimY + 0.012, z));
  b.add(new THREE.TorusGeometry(0.255, 0.011, 6, 28).rotateX(Math.PI / 2), copper, tf(x, rimY + 0.009, z));
  const stemBottom = rimY + 0.21;
  b.add(new THREE.CylinderGeometry(0.023, 0.023, ceiling - stemBottom, 8), kit.mat('lacquerBlack'), tf(x, (stemBottom + ceiling) / 2, z));
  b.add(new THREE.CylinderGeometry(0.084, 0.084, 0.055, 12), copper, tf(x, ceiling - 0.07, z));
}

function addPassShelf(b: Batch, kit: RestaurantKit, copper: THREE.Material, x: number, back: number): void {
  const K = (name: MaterialName) => kit.mat(name);
  const shelf = FLOOR_Y + 4.08;
  b.add(rbox(2.38, 0.07, 0.46, 0.014), K('steel'), tf(x, shelf - 0.035, back + 0.24), steel);
  for (const dx of [-0.96, 0.96]) {
    b.add(box(0.045, 0.19, 0.23), K('steelDark'), tf(x + dx, shelf - 0.145, back + 0.126));
  }
  const bowl = lathe([[0, 0], [0.102, 0], [0.111, 0.016], [0.157, 0.048], [0.203, 0.105], [0.215, 0.151], [0.208, 0.157], [0.197, 0.146], [0.182, 0.105], [0.133, 0.044], [0, 0.025]], 22);
  for (let i = 0; i < 4; i++) {
    b.add(bowl, K(i % 2 === 0 ? 'celadon' : 'ivory'), tf(x - 0.73, shelf + i * 0.048, back + 0.245));
  }
  const pressX = x + 0.61, pressZ = back + 0.245;
  b.add(rbox(0.73, 0.13, 0.34, 0.013), K('cedar'), tf(pressX, shelf + 0.065, pressZ), wood);
  b.add(rbox(0.76, 0.036, 0.36, 0.01), K('hinoki'), tf(pressX, shelf + 0.148, pressZ), wood);
  b.add(rbox(0.64, 0.106, 0.3, 0.01), K('cedar'), tf(pressX - 0.055, shelf + 0.219, pressZ - 0.018), wood);
  b.add(rbox(0.67, 0.031, 0.32, 0.01), K('hinoki'), tf(pressX - 0.055, shelf + 0.286, pressZ - 0.018), wood);
  b.add(rbox(0.32, 0.049, 0.085, 0.016), K('hinoki'), tf(pressX - 0.055, shelf + 0.324, pressZ - 0.018), wood);

  const railY = shelf - 0.32, railZ = back + 0.205;
  b.add(new THREE.CylinderGeometry(0.022, 0.022, 1.77, 10).rotateZ(Math.PI / 2), K('steel'), tf(x, railY, railZ));
  for (const dx of [-0.84, 0.84]) b.add(box(0.05, 0.068, 0.205), K('steelDark'), tf(x + dx, railY, back + 0.105));
  const hook = new THREE.TorusGeometry(0.036, 0.011, 5, 12).rotateY(Math.PI / 2);
  const handle = new THREE.CylinderGeometry(0.018, 0.015, 0.37, 8);
  const ladle = lathe([[0, 0], [0.057, 0.01], [0.092, 0.033], [0.106, 0.064], [0.098, 0.065], [0.082, 0.045], [0.055, 0.02], [0, 0.01]], 18);
  for (const [dx, size, mat] of [[-0.72, 1.0, K('steel')], [-0.38, 0.87, copper]] as const) {
    b.add(hook, mat, tf(x + dx, railY, railZ));
    b.add(handle, mat, tf(x + dx, railY - 0.215, railZ + 0.025, 0, 0, 0, 1, size, 1));
    b.add(ladle, mat, tf(x + dx, railY - 0.363 * size - 0.12, railZ + 0.024, 1.23, 0, 0, size));
  }
  const strainerX = x + 0.05, strainerY = railY - 0.52, strainerZ = railZ + 0.027;
  b.add(hook, K('steel'), tf(strainerX, railY, railZ));
  b.add(handle, K('steel'), tf(strainerX, railY - 0.214, strainerZ));
  b.add(new THREE.TorusGeometry(0.131, 0.016, 6, 20), K('steel'), tf(strainerX, strainerY, strainerZ));
  // Mipmapped wire-mesh disc stays clean at seated distance instead of sub-pixel 3D wire boxes breaking up.
  const meshTex = kit.own(canvasTex(128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, w * 0.48, 0, Math.PI * 2);
    ctx.clip();
    const fill = ctx.createRadialGradient(w * 0.46, h * 0.42, 4, w / 2, h / 2, w * 0.5);
    fill.addColorStop(0, 'rgba(130,136,138,0.22)');
    fill.addColorStop(1, 'rgba(65,70,72,0.42)');
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(58,62,64,0.82)';
    ctx.lineWidth = 3.2;
    for (let i = 1; i < 6; i++) {
      const p = (i / 6) * w;
      ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(w, p); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, h); ctx.stroke();
    }
    ctx.restore();
  }));
  meshTex.wrapS = meshTex.wrapT = THREE.ClampToEdgeWrapping;
  const meshMat = kit.own(new THREE.MeshStandardMaterial({
    map: meshTex, transparent: true, depthWrite: false, roughness: 0.55, metalness: 0.65,
  }));
  b.add(new THREE.CircleGeometry(0.128, 20), meshMat, tf(strainerX, strainerY, strainerZ), { cast: false, receive: false });
}

function addPrepCounter(b: Batch, kit: RestaurantKit, copper: THREE.Material, x: number, back: number): void {
  const K = (name: MaterialName) => kit.mat(name);
  const worktop = FLOOR_Y + 2.57;
  const counterZ = back + 0.39;
  const counterBottom = FLOOR_Y + 0.09;
  const toeHeight = 0.18;
  const caseH = worktop - counterBottom - 0.09 - toeHeight;
  const caseY = worktop - 0.09 - caseH / 2;
  b.add(rbox(2.5, 0.09, 0.73, 0.017), K('steel'), tf(x, worktop - 0.045, counterZ), steel);
  b.add(box(2.38, 0.14, 0.06), K('steel'), tf(x, worktop + 0.07, back + 0.052), steel);
  b.add(rbox(2.32, caseH, 0.61, 0.018), K('steelDark'), tf(x, caseY, counterZ - 0.02), steel);
  b.add(box(2.2, toeHeight, 0.5), K('lacquerBlack'), tf(x, counterBottom + toeHeight / 2, counterZ - 0.07));
  for (const dx of [-0.57, 0.57]) {
    b.add(rbox(1.115, caseH - 0.065, 0.045, 0.014), K('steel'), tf(x + dx, caseY, counterZ + 0.292), steel);
    b.add(rbox(0.38, 0.055, 0.046, 0.012), K('steelDark'), tf(x + dx, caseY + 0.68, counterZ + 0.326));
  }

  const potX = x + 0.56, potZ = counterZ + 0.01;
  const pot = lathe([[0, 0], [0.204, 0], [0.245, 0.03], [0.275, 0.107], [0.274, 0.197], [0.256, 0.238], [0.228, 0.238]], 28);
  const lid = lathe([[0.235, 0], [0.266, 0], [0.268, 0.013], [0.235, 0.033], [0.163, 0.064], [0.081, 0.076], [0, 0.081]], 28);
  b.add(pot, K('inkGlaze'), tf(potX, worktop, potZ));
  b.add(lid, K('inkGlaze'), tf(potX, worktop + 0.237, potZ));
  b.add(new THREE.TorusGeometry(0.263, 0.017, 6, 28).rotateX(Math.PI / 2), copper, tf(potX, worktop + 0.235, potZ));
  b.add(rbox(0.145, 0.052, 0.059, 0.018), copper, tf(potX, worktop + 0.34, potZ));
  const potHandle = new THREE.TorusGeometry(0.077, 0.016, 6, 16).rotateX(-Math.PI / 2);
  for (const side of [-1, 1]) b.add(potHandle, copper, tf(potX + side * 0.292, worktop + 0.185, potZ, 0, 0, 0, 1, 1, 0.69));

  addSteam(b, kit, potX + 0.13, worktop + 0.286, potZ + 0.176);

  const jug = lathe([[0, 0], [0.097, 0], [0.117, 0.025], [0.124, 0.161], [0.114, 0.233], [0.068, 0.271], [0.054, 0.292], [0.059, 0.31], [0.049, 0.317], [0.04, 0.302], [0, 0.284]], 18);
  for (const [dx, dz, size, mat] of [[-0.81, 0.03, 1.11, 'bottleAmber'], [-0.45, -0.035, 0.9, 'ochre']] as const) {
    b.add(jug, K(mat), tf(x + dx, worktop, counterZ + dz, 0, 0, 0, size));
    b.add(new THREE.CylinderGeometry(0.048, 0.043, 0.038, 12), K('cedar'), tf(x + dx, worktop + 0.317 * size, counterZ + dz));
    b.add(new THREE.TorusGeometry(0.066, 0.014, 6, 12), K(mat), tf(x + dx + 0.109 * size, worktop + 0.22 * size, counterZ + dz, 0, 0, 0, 0.72, size, 1));
    b.add(rbox(0.112, 0.079, 0.014, 0.006), K('washi'), tf(x + dx, worktop + 0.141 * size, counterZ + dz + 0.123 * size));
  }
}

function addSteam(b: Batch, kit: RestaurantKit, x: number, y: number, z: number): void {
  const map = kit.own(canvasTex(64, 128, (ctx) => {
    for (const [dx, dy, radius, opacity] of [[29, 115, 7, 0.22], [31, 98, 10, 0.2], [37, 80, 13, 0.14], [39, 62, 15, 0.09], [34, 42, 17, 0.062], [28, 24, 21, 0.035]]) {
      const haze = ctx.createRadialGradient(dx, dy, 0, dx, dy, radius);
      haze.addColorStop(0, `rgba(255,242,225,${opacity})`);
      haze.addColorStop(1, 'rgba(255,242,225,0)');
      ctx.fillStyle = haze;
      ctx.fillRect(dx - radius, dy - radius, radius * 2, radius * 2);
    }
  }));
  const steam = kit.own(new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }));
  const whorl = new THREE.PlaneGeometry(0.18, 0.36);
  b.add(whorl, steam, tf(x, y + 0.16, z, 0, -0.48));
  b.add(whorl, steam, tf(x, y + 0.16, z, 0, 0.67));
}

export function addBackBarCraft(b: Batch, kit: RestaurantKit, top: number, z: number, trayTop: number): void {
  const hinoki = kit.mat('hinoki');
  for (const [x, dz, side] of [[0.14, 0.08, 0.173], [0.365, 0.139, 0.154]]) {
    const cupZ = z + dz, wall = 0.022;
    b.add(box(side, wall, side), hinoki, tf(x, trayTop + wall / 2, cupZ), wood);
    for (const sign of [-1, 1]) {
      const edge = sign * (side - wall) / 2;
      b.add(rbox(side, 0.091, wall, 0.005), hinoki, tf(x, trayTop + 0.065, cupZ + edge), wood);
      b.add(rbox(wall, 0.091, side - 2 * wall, 0.005), hinoki, tf(x + edge, trayTop + 0.065, cupZ), wood);
    }
  }
  const x = 0.87, bentoZ = z + 0.072;
  const lacquer = kit.mat('lacquerBlack'), brass = kit.mat('brass');
  b.add(rbox(0.394, 0.093, 0.29, 0.015), lacquer, tf(x, top + 0.0465, bentoZ));
  b.add(rbox(0.402, 0.024, 0.298, 0.008), kit.mat('lacquerRed'), tf(x, top + 0.105, bentoZ));
  b.add(rbox(0.414, 0.052, 0.309, 0.014), lacquer, tf(x, top + 0.143, bentoZ));
  for (const dx of [-0.168, 0.168]) {
    b.add(rbox(0.044, 0.016, 0.009, 0.004), brass, tf(x + dx, top + 0.142, bentoZ + 0.155));
  }
  b.add(box(1.08, 0.007, 0.007), brass, tf(0, trayTop - 0.023, z + 0.305));
}

export function addKoroLid(b: Batch, kit: RestaurantKit, x: number, y: number, z: number): void {
  const celadon = kit.mat('celadon'), brass = kit.mat('brass');
  const crownRadius = 0.126, crownRise = 0.04;
  const vents = new THREE.Shape();
  vents.absarc(0, 0, crownRadius, 0, Math.PI * 2);
  for (let i = 0; i < 6; i++) {
    const angle = i * Math.PI / 3;
    const hole = new THREE.Path();
    hole.absarc(0.082 * Math.cos(angle), 0.082 * Math.sin(angle), 0.017, 0, Math.PI * 2, true);
    vents.holes.push(hole);
  }
  const crown = new THREE.ShapeGeometry(vents, 10).rotateX(-Math.PI / 2);
  const position = crown.getAttribute('position'), normals = crown.getAttribute('normal');
  const normal = new THREE.Vector3();
  const slope = 2 * crownRise / crownRadius ** 2;
  for (let i = 0; i < position.count; i++) {
    const dx = position.getX(i), dz = position.getZ(i);
    const radiusSquared = dx * dx + dz * dz;
    position.setY(i, 0.032 + crownRise * (1 - radiusSquared / crownRadius ** 2));
    normal.set(dx * slope, 1, dz * slope).normalize();
    normals.setXYZ(i, normal.x, normal.y, normal.z);
  }
  b.add(crown, celadon, tf(x, y, z));
  b.add(lathe([[0.134, 0], [0.145, 0.007], [0.141, 0.019], [0.13, 0.031], [0.119, 0.034]], 24), celadon, tf(x, y, z));
  b.add(new THREE.TorusGeometry(0.136, 0.005, 5, 24).rotateX(Math.PI / 2), brass, tf(x, y + 0.002, z));
  b.add(lathe([[0.024, 0], [0.02, 0.021], [0.025, 0.033], [0.02, 0.049], [0, 0.054]], 16), brass, tf(x, y + 0.057, z));
  b.add(new THREE.CircleGeometry(0.12, 24).rotateX(-Math.PI / 2), kit.mat('inkGlaze'), tf(x, y + 0.008, z));
  const ember = kit.own(new THREE.MeshStandardMaterial({ color: '#723524', emissive: '#b36039', emissiveIntensity: 0.38 }));
  const chip = new THREE.SphereGeometry(0.016, 8, 6).scale(1, 0.31, 0.8);
  for (const [dx, dz] of [[0.072, 0.009], [-0.049, 0.071], [0.029, -0.06]]) b.add(chip, ember, tf(x + dx, y + 0.015, z + dz));
}

export function addScrollWeights(b: Batch, kit: RestaurantKit, x: number, y: number, z: number): void {
  const loop = new THREE.TorusGeometry(0.04, 0.009, 5, 12).rotateY(Math.PI / 2);
  const cord = new THREE.CylinderGeometry(0.009, 0.009, 0.123, 6);
  const pebble = new THREE.SphereGeometry(0.067, 14, 10).scale(0.69, 1.23, 0.62);
  for (const dx of [-0.761, 0.761]) {
    b.add(loop, kit.mat('rope'), tf(x + dx, y, z));
    b.add(cord, kit.mat('rope'), tf(x + dx, y - 0.097, z + 0.012));
    b.add(pebble, kit.mat('inkGlaze'), tf(x + dx, y - 0.215, z + 0.012, 0, 0, Math.sign(dx) * 0.16));
  }
}
