import * as THREE from 'three';
import { addLight } from '../post';
import { type Batch, box, canvasTex, CEILING_Y, FLOOR_Y, FRONT_Z, lathe, mergeParts, rbox, rng, smoothstep, tf } from './geometry';
import { type RestaurantKit, type MaterialName } from './kit';
import {
  bamboo, bench, diningFurniture, diningTable, furnitureLeg, manekiNeko, menuTags, niwaki, ranma, shoji, taperedTube,
  umbrellaStand,
} from './props';
import { washiDraw } from './textures';

const DOOR_HALF = 1.9;
/** Front-wall posts; the inner pair frames the entrance, their inner faces on the jambs. */
const FRONT_POSTS = [-11, -7.6, -(DOOR_HALF + 0.16), DOOR_HALF + 0.16, 7.6, 11];
/** A door leaf overlaps the middle and its jamb a little, so the pair closes the opening. */
const LEAF_W = DOOR_HALF + 0.08;
const DOOR_TOP = FLOOR_Y + 4.2;

/** A front-wall piece facing into the room (-z). */
const facing = (x: number, y: number, z: number): THREE.Matrix4 => tf(x, y, z, 0, Math.PI);

/** The near strip of the street render lies flat outside the threshold. Its far edge meets the upright panorama. */
export const PAVING_FRACTION = 0.08;
const LANE_Y = FLOOR_Y + 0.035;

/** All front openings sample the same view across the 16-unit frontage. */
function streetPane(w: number, h: number, cx: number, cy: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h);
  const p = g.getAttribute('position'), uv = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++) {
    const height = (cy + p.getY(i) - LANE_Y) / 8;
    uv.setXY(i, (8 - cx + p.getX(i)) / 16, PAVING_FRACTION + height * (1 - PAVING_FRACTION));
  }
  return g;
}

/**
 * Front of house behind the guests: the closing wall with a lattice-door entrance onto the night lane, koshi windows,
 * a register with a beckoning cat, a waiting bench, a raised tatami room, tables, menu tags and lanterns. Returns the
 * cat's swinging paw.
 */
export function buildFrontOfHouse(scene: THREE.Scene, b: Batch, kit: RestaurantKit, street: THREE.Material): THREE.Object3D[] {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const wallH = CEILING_Y - FLOOR_Y, midY = (CEILING_Y + FLOOR_Y) / 2;
  // The plaster stops at the outer edges of the door jambs and above the lintel: their front faces lie in its plane.
  const jambX = DOOR_HALF + 0.22, lintelTop = DOOR_TOP + 0.2;
  const sideW = 13 - jambX, sideX = (13 + jambX) / 2;
  for (const s of [-1, 1]) {
    b.add(new THREE.PlaneGeometry(sideW, wallH), K('plaster'), facing(s * sideX, midY, FRONT_Z), { uv: { scale: 5, grain: 0 } });
    b.add(new THREE.PlaneGeometry(13 - DOOR_HALF - 0.02, 2.5), K('boards'), facing(s * ((13 + DOOR_HALF) / 2 - 0.01), FLOOR_Y + 1.25, FRONT_Z - 0.02), { uv: { scale: 2.4, grain: 1 } });
    b.add(rbox(13 - DOOR_HALF - 0.1, 0.12, 0.12, 0.02), K('cedar'), tf(s * ((13 + DOOR_HALF) / 2 - 0.05), FLOOR_Y + 2.52, FRONT_Z - 0.08), { uv: { scale: 3, grain: 0 } });
    // Corner posts, and the side walls' posts and shoji carried on to the front.
    for (const z of [FRONT_Z - 6, FRONT_Z - 0.16]) b.add(rbox(0.3, wallH, 0.32, 0.03), K('cedar'), tf(s * 12.85, midY, z), { uv: { scale: 3, grain: 1 } });
    for (const dz of [10, 7.4, 4.6, 2]) shoji(b, kit, 2.45, 3.6, tf(s * 12.93, 2.4, FRONT_Z - dz, 0, -s * Math.PI / 2), true);
    frontWindow(b, kit, s * 4.83, street);
  }
  b.add(new THREE.PlaneGeometry(jambX * 2, CEILING_Y - lintelTop), K('plaster'), facing(0, (CEILING_Y + lintelTop) / 2, FRONT_Z), { uv: { scale: 5, grain: 0 } });
  // Posts, head rail with wedged joints and kumiko transoms, as on the back wall.
  for (const x of FRONT_POSTS) b.add(rbox(0.32, wallH, 0.28, 0.03), K('cedar'), tf(x, midY, FRONT_Z - 0.14), { uv: { scale: 3, grain: 1 } });
  // The rail stops at the corner posts' inner faces: running into them would put its front face in their front plane.
  b.add(rbox(25.4, 0.26, 0.24, 0.02), K('cedar'), tf(0, 6.15, FRONT_Z - 0.2), { uv: { scale: 3, grain: 0 } });
  for (const x of FRONT_POSTS) {
    b.add(rbox(0.12, 0.1, 0.08, 0.01), K('walnut'), tf(x, 6.15, FRONT_Z - 0.36));
    b.add(rbox(0.36, 0.06, 0.1, 0.01), K('walnut'), tf(x, 6.33, FRONT_Z - 0.3));
  }
  b.add(new THREE.PlaneGeometry(26, 1.08), K('shade'), facing(0, 6.82, FRONT_Z - 0.04));
  for (let i = 0; i < FRONT_POSTS.length - 1; i++) ranma(b, kit, FRONT_POSTS[i] + 0.16, FRONT_POSTS[i + 1] - 0.16, 6.28, 7.02, FRONT_Z - 0.12);
  const paperMap = kit.own(canvasTex(128, 128, washiDraw));
  paperMap.repeat.x = 4;
  const andonPaper = kit.own(new THREE.MeshStandardMaterial({
    map: paperMap, emissiveMap: paperMap, emissive: '#ffbf74', emissiveIntensity: 1.1, roughness: 0.84,
  }));
  const glowMap = kit.own(canvasTex(64, 64, (ctx, w, h) => {
    const falloff = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2 - 1);
    falloff.addColorStop(0, 'rgba(255,161,77,0.48)');
    falloff.addColorStop(0.4, 'rgba(255,161,77,0.19)');
    falloff.addColorStop(1, 'rgba(255,161,77,0)');
    ctx.fillStyle = falloff;
    ctx.fillRect(0, 0, w, h);
  }));
  const glow = kit.own(addLight(new THREE.MeshBasicMaterial({
    map: glowMap, transparent: true, depthWrite: false, toneMapped: false,
  })));
  buildEntrance(b, kit, street);
  const paw = buildRegister(scene, b, kit, 3.7, FRONT_Z - 0.65, andonPaper, glow);
  niwaki(b, kit, 6.65, FRONT_Z - 0.75, 13);
  umbrellaStand(b, kit, -2.95, FRONT_Z - 0.6);
  bench(b, kit, -5.1, FRONT_Z - 0.62);
  const dining = diningFurniture();
  buildZashiki(b, kit, dining, andonPaper, glow);
  const menu = buildMenuFace(kit);
  for (const [x, z, cols] of [[-9.4, FRONT_Z - 3.6, 2], [-4.9, FRONT_Z - 4.5, 1], [4.9, FRONT_Z - 4.5, 1]] as const) {
    const top = diningTable(b, kit, dining, x, z, cols);
    andon(b, kit, andonPaper, { x: x - 0.4, y: top, z, scale: 0.23, trim: 'cedar' });
    menuTent(b, kit, menu, x + 0.41, top, z);
    b.add(new THREE.PlaneGeometry(0.55, 0.47), glow, tf(x - 0.4, top + 0.003, z, -Math.PI / 2));
  }
  bamboo(b, kit, -11.9, FRONT_Z - 1.6);
  menuTags(b, kit, -10.75, -7.85, 2.45, 3);
  menuTags(b, kit, 7.85, 10.75, 2.45, 0);
  return [paw];
}

/** Entrance: cedar reveals through the wall, lintel and threshold, two koshi doors (one slid open onto the lane), noren and sign. */
function buildEntrance(b: Batch, kit: RestaurantKit, street: THREE.Material): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const doorH = DOOR_TOP - FLOOR_Y;
  for (const s of [-1, 1]) b.add(box(0.22, doorH + 0.2, 0.64), K('cedar'), tf(s * (DOOR_HALF + 0.11), FLOOR_Y + (doorH + 0.2) / 2, FRONT_Z + 0.32), { uv: { scale: 3, grain: 1 } });
  b.add(box(DOOR_HALF * 2, 0.2, 0.64), K('cedar'), tf(0, DOOR_TOP + 0.1, FRONT_Z + 0.32), { uv: { scale: 3, grain: 0 } });
  b.add(rbox(DOOR_HALF * 2 + 0.6, 0.3, 0.3, 0.02), K('cedar'), tf(0, DOOR_TOP + 0.15, FRONT_Z - 0.15), { uv: { scale: 3, grain: 0 } });
  b.add(box(DOOR_HALF * 2, 0.06, 0.64), K('walnut'), tf(0, FLOOR_Y + 0.03, FRONT_Z + 0.32), { uv: { scale: 2, grain: 0 } });
  // The right leaf closed (its edge just inside the jamb), the left one slid open behind the wall.
  slidingDoor(b, kit, DOOR_HALF + 0.04 - LEAF_W / 2, FRONT_Z + 0.44);
  slidingDoor(b, kit, -(DOOR_HALF + 0.05), FRONT_Z + 0.22);
  // The lane beyond: paving through the doorway and the night picture plane.
  const paving = new THREE.PlaneGeometry(7.4, 1.5);
  const p = paving.getAttribute('position'), uv = paving.getAttribute('uv');
  for (let i = 0; i < p.count; i++) uv.setXY(i, (8 - p.getX(i)) / 16, (0.5 - p.getY(i) / 1.5) * PAVING_FRACTION);
  b.add(paving, street, tf(0, LANE_Y, FRONT_Z + 0.75, -Math.PI / 2), { receive: false });
  b.add(streetPane(7.4, 6.4, 0, FLOOR_Y + 3.2), street, facing(0, FLOOR_Y + 3.2, FRONT_Z + 1.5), { receive: false });
  b.add(box(DOOR_HALF * 2 + 0.4, 0.05, 1.7), K('tataki'), tf(0, FLOOR_Y + 0.015, FRONT_Z - 0.85));
  b.add(rbox(2.0, 0.026, 5.2, 0.012), K('runner'), tf(0, FLOOR_Y + 0.012, FRONT_Z - 4.4));
  // Noren on a lacquered rod just inside the lintel, its ends set into the door posts (front faces at FRONT_Z - 0.28).
  const strips = 3, nw = (DOOR_HALF * 2 + 0.2) / strips, len = 1.08;
  b.add(new THREE.CylinderGeometry(0.035, 0.035, DOOR_HALF * 2 + 0.5, 10).rotateZ(Math.PI / 2), K('lacquerBlack'), tf(0, DOOR_TOP - 0.06, FRONT_Z - 0.27));
  for (let i = 0; i < strips; i++) {
    const g = new THREE.PlaneGeometry(nw - 0.05, len, 16, 8).translate(0, -len / 2, 0);
    const uv = g.getAttribute('uv'), p = g.getAttribute('position');
    for (let k = 0; k < uv.count; k++) {
      const u = uv.getX(k), drop = 1 - uv.getY(k);
      const fold = Math.sin(u * Math.PI * 3 + i * 0.8 + drop);
      p.setY(k, p.getY(k) + drop ** 3 * (0.012 * Math.cos(u * Math.PI * 2 + i * 0.8) + (u - 0.5) * 0.015));
      p.setZ(k, smoothstep(0, 0.25, drop) * (0.018 + drop * 0.028) * fold);
      uv.setX(k, (i + u) / strips);
    }
    g.computeVertexNormals();
    b.add(g, K('norenFront'), facing((nw * strips) / 2 - (i + 0.5) * nw, DOOR_TOP - 0.08, FRONT_Z - 0.288));
  }
  const ky = DOOR_TOP + 1.25;
  b.add(rbox(3.3, 0.95, 0.12, 0.02), K('walnut'), tf(0, ky, FRONT_Z - 0.05));
  b.add(new THREE.PlaneGeometry(3.1, 0.78), K('kanban'), facing(0, ky, FRONT_Z - 0.114));
}

/** Koshi door leaf on a track at z: cedar frame and kick board, fine vertical bars open onto the night lane. */
function slidingDoor(b: Batch, kit: RestaurantKit, x: number, z: number): void {
  const w = LEAF_W, h = DOOR_TOP - FLOOR_Y - 0.08, y = FLOOR_Y + 0.06 + h / 2;
  const bars: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) bars.push(box(0.1, h, 0.08).translate(s * (w / 2 - 0.05), 0, 0));
  bars.push(box(w, 0.1, 0.08).translate(0, h / 2 - 0.05, 0), box(w, 0.9, 0.06).translate(0, -h / 2 + 0.45, 0.01));
  for (let i = 1; i < 14; i++) bars.push(box(0.03, h - 1, 0.04).translate(-w / 2 + (i * w) / 14, 0.4, 0.04));
  for (const dy of [0.35, -0.8]) bars.push(box(w - 0.1, 0.04, 0.03).translate(0, dy, 0.03));
  const merged = mergeParts(bars);
  if (merged) b.add(merged, kit.mat('cedar'), facing(x, y, z), { uv: { scale: 2, grain: 1 } });
}

/** Front window onto the night lane: walnut frame and koshi lattice over the street picture. */
function frontWindow(b: Batch, kit: RestaurantKit, cx: number, street: THREE.Material): void {
  const w = 4.4, y0 = FLOOR_Y + 2.62, y1 = FLOOR_Y + 6.4, h = y1 - y0, cy = (y0 + y1) / 2;
  b.add(streetPane(w, h, cx, cy), street, facing(cx, cy, FRONT_Z - 0.02), { receive: false });
  const wood = kit.mat('walnut');
  const at = (x: number, y: number, depth: number): THREE.Matrix4 => tf(cx + x, cy + y, FRONT_Z - depth);
  const stile = rbox(0.26, h + 0.29, 0.22, 0.018);
  b.add(rbox(w - 0.02, 0.24, 0.22, 0.016), wood, at(0, h / 2 + 0.1, 0.07), { uv: { scale: 2.5, grain: 0 } });
  b.add(rbox(w + 0.67, 0.14, 0.32, 0.024), kit.mat('cedar'), at(0, -h / 2 - 0.06, 0.145), { uv: { scale: 2.5, grain: 0 } });
  for (const s of [-1, 1]) b.add(stile, wood, at(s * (w / 2 + 0.12), 0.074, 0.07), { uv: { scale: 2.5, grain: 1 } });
  const bars = box(0.035, h, 0.05), rail = box(w - 0.02, 0.04, 0.04);
  for (let i = 1; i < 28; i++) b.add(bars, wood, at(-w / 2 + (i * w) / 28, 0, 0.1), { uv: { scale: 2.5, grain: 1 } });
  for (const y of [-h / 6, h / 3]) b.add(rail, wood, at(0, y, 0.12), { uv: { scale: 2.5, grain: 0 } });
}

/** Register counter (choba) by the door: walnut with emerald glazed panels, a beckoning cat, a bowl of candies and a desk bell. */
function buildRegister(
  scene: THREE.Scene, b: Batch, kit: RestaurantKit, x: number, z: number, paper: THREE.Material, glow: THREE.Material,
): THREE.Object3D {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const top = FLOOR_Y + 2;
  b.add(box(2.26, 0.164, 0.82), K('lacquerBlack'), tf(x, FLOOR_Y + 0.082, z + 0.014));
  b.add(rbox(2.4, 1.756, 0.9, 0.029), K('walnut'), tf(x, FLOOR_Y + 1.042, z), { uv: { scale: 2, grain: 1 } });
  for (const dx of [-0.58, 0.58]) {
    b.add(new THREE.PlaneGeometry(1.0, 1.3), K('emerald'), facing(x + dx, FLOOR_Y + 1.05, z - 0.455));
    for (const fx of [-0.52, 0.52]) b.add(box(0.05, 1.4, 0.03), K('hinoki'), tf(x + dx + fx, FLOOR_Y + 1.05, z - 0.465), { uv: { scale: 1.5, grain: 1 } });
    // Rails fit between the stiles: overlapping them would leave coplanar faces with crossing grain.
    for (const fy of [-0.67, 0.67]) b.add(box(0.99, 0.05, 0.03), K('hinoki'), tf(x + dx, FLOOR_Y + 1.05 + fy, z - 0.465), { uv: { scale: 1.5, grain: 0 } });
    const slat = box(0.025, 1.29, 0.036);
    for (let i = -5; i <= 5; i++) {
      b.add(slat, K('hinoki'), tf(x + dx + i * 0.083, FLOOR_Y + 1.05, z - 0.469), { uv: { scale: 1.25, grain: 1 } });
    }
    for (const dy of [-0.34, 0.34]) {
      b.add(box(0.98, 0.02, 0.019), K('cedar'), tf(x + dx, FLOOR_Y + 1.05 + dy, z - 0.46), { uv: { scale: 1.5, grain: 0 } });
    }
  }
  b.add(rbox(2.6, 0.08, 1.1, 0.025), K('hinoki'), tf(x, top - 0.04, z - 0.04), { uv: { scale: 2, grain: 0 } });
  b.add(box(2.43, 0.025, 0.98), K('walnut'), tf(x, top - 0.089, z - 0.027), { uv: { scale: 2, grain: 0 } });
  const paw = manekiNeko(scene, b, kit, x + 0.64, top, z - 0.05);
  const bowl = lathe([[0, 0], [0.12, 0], [0.14, 0.02], [0.27, 0.13], [0.26, 0.14], [0.12, 0.045], [0, 0.04]], 24);
  b.add(bowl, K('celadon'), tf(x - 0.6, top, z - 0.1));
  const candy = new THREE.IcosahedronGeometry(0.045, 1);
  const colours: MaterialName[] = ['coral', 'ivory', 'emerald', 'ochre'];
  const r = rng(181);
  for (let i = 0; i < 14; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.16;
    b.add(candy, K(colours[i % colours.length]), tf(x - 0.6 + Math.cos(a) * d, top + 0.08 + (0.16 - d) * 0.3 + r() * 0.03, z - 0.1 + Math.sin(a) * d));
  }
  const bell = lathe([[0, 0], [0.09, 0], [0.09, 0.012], [0.07, 0.05], [0.03, 0.08], [0.014, 0.1], [0, 0.1]], 20);
  b.add(bell, K('brass'), tf(x + 0.05, top, z - 0.3));
  soroban(b, kit, x, top, z + 0.11);
  billTray(b, kit, x - 0.84, top, z - 0.41);
  const holderX = x - 0.92, holderZ = z + 0.18;
  b.add(rbox(0.17, 0.11, 0.13, 0.014), K('cedar'), tf(holderX, top + 0.055, holderZ));
  const toothpick = new THREE.CylinderGeometry(0.004, 0.006, 0.105, 5);
  for (const i of [-2, -1, 0, 1, 2]) {
    b.add(toothpick, K('hinoki'), tf(holderX + i * 0.018, top + 0.139 + Math.abs(i) * 0.01, holderZ, i * 0.045, 0, i * 0.1));
  }
  andon(b, kit, paper, { x: x + 1.13, y: top, z: z + 0.18, scale: 0.45, trim: 'brass' });
  b.add(new THREE.PlaneGeometry(0.82, 0.63), glow, tf(x + 0.86, top + 0.003, z + 0.11, -Math.PI / 2));
  return paw;
}


/** Raised tatami room (zashiki) with a low table, cushions, and a step stone. */
function buildZashiki(
  b: Batch, kit: RestaurantKit, dining: ReturnType<typeof diningFurniture>, paper: THREE.Material, glow: THREE.Material,
): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const x0 = 7.95, x1 = 12.9, z0 = FRONT_Z - 5.6, z1 = FRONT_Z - 0.1, top = FLOOR_Y + 0.8;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  b.add(box(x1 - x0, 0.72, z1 - z0), K('cedar'), tf(cx, FLOOR_Y + 0.36, cz), { uv: { scale: 3, grain: 0 } });
  const deckW = x1 - x0 - 0.12, deckD = z1 - z0 - 0.12;
  const deckThickness = 0.076, deckTop = top - 0.004;
  b.add(box(deckW, deckThickness, deckD), K('walnut'), tf(cx + 0.06, deckTop - deckThickness / 2, cz + 0.06), { uv: { scale: 3, grain: 0 } });
  const matW = deckW / 3, matD = deckD / 2;
  const matThickness = top - deckTop + 0.002;
  const mat = box(matW - 0.007, matThickness, matD - 0.007);
  for (const c of [-1, 0, 1]) {
    for (const r of [-0.5, 0.5]) b.add(mat, K('tatami'), tf(cx + 0.06 + c * matW, top - matThickness / 2, cz + 0.06 + r * matD, 0, r > 0 ? Math.PI : 0));
  }
  b.add(rbox(x1 - x0 + 0.06, 0.16, 0.16, 0.02), K('walnut'), tf(cx - 0.03, top - 0.06, z0 + 0.05), { uv: { scale: 3, grain: 0 } });
  // The side trim butts against the front trim instead of overlapping its top face.
  const sideZ0 = z0 + 0.13;
  b.add(rbox(0.16, 0.16, z1 - sideZ0, 0.02), K('walnut'), tf(x0 + 0.05, top - 0.06, (sideZ0 + z1) / 2), { uv: { scale: 3, grain: 2 } });
  const tx = cx + 0.1, tz = cz;
  b.add(rbox(2.4, 0.09, 1.3, 0.03), K('lacquerBlack'), tf(tx, top + 0.62, tz));
  b.add(rbox(2.27, 0.105, 1.17, 0.018), K('walnut'), tf(tx, top + 0.535, tz), { uv: { scale: 2, grain: 0 } });
  const leg = furnitureLeg(0.49, 0.13), cushion = rbox(1.0, 0.16, 1.0, 0.072);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    b.add(leg, K('lacquerBlack'), tf(tx + sx * 0.95, top + 0.245, tz + sz * 0.45));
    b.add(cushion, K('cushion'), tf(tx + sx * 0.6, top + 0.078, tz + sz * 1.15, 0, sx * sz * 0.05), { uv: { scale: 0.86, grain: 0 } });
  }
  const surface = top + 0.665;
  b.add(kit.tokkuri().clone(), K('figure'), tf(tx + 0.25, surface, tz - 0.1, 0, 0.6, 0, 1.2));
  teaService(b, kit, dining, tx, surface, tz);
  marumado(b, kit, 9.3, FLOOR_Y + 5.12);
  const lampX = 8.46, lampZ = z1 - 0.41;
  andon(b, kit, paper, { x: lampX, y: top, z: lampZ, scale: 1.22, trim: 'cedar' });
  b.add(new THREE.PlaneGeometry(2.9, 3.75), glow, facing(lampX, top + 0.92, FRONT_Z - 0.052));
  b.add(new THREE.PlaneGeometry(1.55, 1.38), glow, tf(lampX + 0.45, top + 0.003, lampZ - 0.32, -Math.PI / 2));
  b.add(rbox(1.3, 0.36, 0.75, 0.1), K('stone'), tf(tx, FLOOR_Y + 0.18, z0 - 0.48));
  const sole = rbox(0.19, 0.036, 0.46, 0.015), upper = rbox(0.178, 0.078, 0.235, 0.035);
  for (const s of [-1, 1]) {
    const at = tf(tx + s * 0.15, FLOOR_Y + 0.36, z0 - 0.5, 0, s * 0.1);
    b.add(sole, K('straw'), at.clone().multiply(tf(0, 0.018, 0)));
    b.add(upper, K('lacquerRed'), at.multiply(tf(0, 0.068, 0.07)));
  }
}

function andon(
  b: Batch, kit: RestaurantKit, paper: THREE.Material,
  { x, y, z, scale, trim }: { x: number; y: number; z: number; scale: number; trim: 'cedar' | 'brass' },
): void {
  const frame = kit.mat(trim), base = kit.mat('lacquerBlack');
  const at = (dx: number, dy: number, dz: number): THREE.Matrix4 => tf(x + dx * scale, y + dy * scale, z + dz * scale, 0, 0, 0, scale);
  b.add(rbox(0.52, 0.068, 0.52, 0.019), base, at(0, 0.034, 0));
  b.add(rbox(0.455, 0.056, 0.455, 0.012), frame, at(0, 0.096, 0));
  b.add(rbox(0.414, 0.038, 0.414, 0.009), frame, at(0, 0.349, 0));
  const shade = new THREE.CylinderGeometry(Math.SQRT2 * 0.142, Math.SQRT2 * 0.184, 0.768, 4, 1, true).rotateY(Math.PI / 4);
  b.add(shade, paper, at(0, 0.75, 0), { receive: false });
  b.add(rbox(0.362, 0.062, 0.362, 0.015), frame, at(0, 1.159, 0));
  b.add(rbox(0.314, 0.031, 0.314, 0.01), base, at(0, 1.204, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const stile = box(0.038, 1.03, 0.038);
    const positions = stile.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      const lean = (positions.getY(i) + 0.515) * 0.066;
      positions.setX(i, positions.getX(i) - sx * lean);
      positions.setZ(i, positions.getZ(i) - sz * lean);
    }
    stile.computeVertexNormals();
    b.add(stile, frame, at(sx * 0.215, 0.634, sz * 0.215), { uv: { scale: 1, grain: 1 } });
  }
}

function buildMenuFace(kit: RestaurantKit): THREE.Material {
  const map = kit.own(canvasTex(128, 96, (ctx, w, h) => {
    washiDraw(ctx, w, h);
    ctx.strokeStyle = '#a6753d';
    ctx.lineWidth = 2;
    ctx.strokeRect(5, 5, w - 10, h - 10);
    ctx.fillStyle = '#31594b';
    ctx.textAlign = 'center';
    ctx.font = 'bold 23px serif';
    ctx.fillText('MENU', w / 2, 33);
    ctx.fillStyle = '#976450';
    for (const [i, line] of [50, 65, 44].entries()) ctx.fillRect((w - line) / 2, 48 + 11 * i, line, 2);
  }));
  return kit.own(new THREE.MeshStandardMaterial({ map, roughness: 0.9 }));
}

function menuTent(b: Batch, kit: RestaurantKit, menu: THREE.Material, x: number, top: number, z: number): void {
  const stand = box(0.29, 0.235, 0.025);
  const face = new THREE.PlaneGeometry(0.25, 0.194);
  for (const side of [-1, 1]) {
    const at = tf(x, top + 0.11, z + side * 0.038, 0, side === -1 ? Math.PI : 0).multiply(tf(0, 0, 0, -0.32));
    b.add(stand, kit.mat('walnut'), at);
    b.add(face, menu, at.clone().multiply(tf(0, 0, 0.0135)));
  }
}

/** Soroban with one upper bead and four lower beads on each rod. */
function soroban(b: Batch, kit: RestaurantKit, x: number, y: number, z: number): void {
  const origin = tf(x, y, z, 0, -0.12);
  const at = (dx: number, dy: number, dz: number): THREE.Matrix4 => origin.clone().multiply(tf(dx, dy, dz));
  const wood = kit.mat('walnut'), divider = kit.mat('hinoki');
  b.add(rbox(0.56, 0.024, 0.29, 0.007), wood, at(0, 0.012, 0));
  for (const s of [-1, 1]) {
    b.add(box(0.022, 0.046, 0.29), wood, at(s * 0.269, 0.041, 0));
    b.add(box(0.516, 0.046, 0.022), wood, at(0, 0.041, s * 0.134));
  }
  b.add(box(0.516, 0.031, 0.018), divider, at(0, 0.041, 0.05));
  const rod = new THREE.CylinderGeometry(0.003, 0.003, 0.25, 5).rotateX(Math.PI / 2);
  const bead = lathe([[0, -0.012], [0.013, -0.012], [0.022, 0], [0.013, 0.012], [0, 0.012]], 10).rotateX(Math.PI / 2);
  for (let i = 0; i < 10; i++) {
    const dx = (i - 4.5) * 0.05;
    b.add(rod, divider, at(dx, 0.044, 0));
    b.add(bead, kit.mat('inkGlaze'), at(dx, 0.044, i % 3 ? 0.105 : 0.076));
    for (let j = 0; j < 4; j++) {
      const dz = -0.105 + j * 0.025 + (j >= i % 5 ? 0.042 : 0);
      b.add(bead, kit.mat('inkGlaze'), at(dx, 0.044, dz));
    }
  }
}

function billTray(b: Batch, kit: RestaurantKit, x: number, y: number, z: number): void {
  const lacquer = kit.mat('lacquerRed');
  b.add(rbox(0.42, 0.02, 0.22, 0.009), lacquer, tf(x, y + 0.01, z));
  for (const s of [-1, 1]) {
    b.add(box(0.42, 0.027, 0.016), lacquer, tf(x, y + 0.028, z + s * 0.102));
    b.add(box(0.016, 0.027, 0.188), lacquer, tf(x + s * 0.202, y + 0.028, z));
  }
  const receipt = new THREE.PlaneGeometry(0.24, 0.12, 5, 1).rotateX(-Math.PI / 2);
  const folds = [0, 0, 0, 0, 0.026, 0.01];
  const positions = receipt.getAttribute('position');
  for (let i = 0; i < positions.count; i++) positions.setY(i, folds[i % folds.length]!);
  receipt.computeVertexNormals();
  b.add(receipt, kit.mat('ivory'), tf(x - 0.021, y + 0.021, z, 0, -0.12));
}

/** A shallow decorative round window mounted in front of the plaster. */
function marumado(b: Batch, kit: RestaurantKit, x: number, y: number): void {
  const z = FRONT_Z - 0.055, inner = 0.758;
  b.add(new THREE.CylinderGeometry(0.851, 0.851, 0.084, 56).rotateX(Math.PI / 2), kit.mat('walnut'), tf(x, y, z + 0.017));
  b.add(new THREE.CircleGeometry(inner + 0.011, 56), kit.mat('washi'), facing(x, y, z - 0.026));
  b.add(new THREE.TorusGeometry(0.807, 0.052, 8, 56), kit.mat('cedar'), tf(x, y, z - 0.049));
  b.add(new THREE.TorusGeometry(0.754, 0.014, 6, 56), kit.mat('walnut'), tf(x, y, z - 0.059));
  const lattice = kit.mat('hinoki');
  for (const dx of [-0.57, -0.36, -0.14, 0.14, 0.36, 0.57]) {
    const height = 2 * Math.sqrt(inner ** 2 - (Math.abs(dx) + 0.014) ** 2);
    b.add(box(0.027, height, 0.034), lattice, tf(x + dx, y, z - 0.05), { uv: { scale: 1, grain: 1 } });
  }
  for (const dy of [-0.44, -0.1, 0.17, 0.43]) {
    const width = 2 * Math.sqrt(inner ** 2 - (Math.abs(dy) + 0.011) ** 2);
    b.add(box(width, 0.021, 0.031), lattice, tf(x, y + dy, z - 0.045), { uv: { scale: 1, grain: 0 } });
  }
}

function teaService(
  b: Batch, kit: RestaurantKit, dining: ReturnType<typeof diningFurniture>, x: number, y: number, z: number,
): void {
  const pot = tf(x - 0.36, y + 0.04, z + 0.045, 0, 0.38);
  const at = (dx: number, dy: number, dz: number): THREE.Matrix4 => pot.clone().multiply(tf(dx, dy, dz));
  const iron = kit.mat('iron');
  b.add(new THREE.CylinderGeometry(0.247, 0.222, 0.04, 24), kit.mat('hinoki'), at(0, -0.02, 0), { uv: { scale: 1, grain: 0 } });
  b.add(lathe([[0, 0], [0.104, 0], [0.108, 0.025], [0.162, 0.05], [0.183, 0.102], [0.185, 0.143],
    [0.162, 0.187], [0.121, 0.212], [0.111, 0.21], [0, 0.21]], 28), iron, pot);
  b.add(lathe([[0, 0.213], [0.109, 0.213], [0.109, 0.224], [0.064, 0.245], [0.025, 0.249],
    [0.017, 0.269], [0.028, 0.275], [0.029, 0.285], [0, 0.289]], 20), iron, pot);
  const stud = new THREE.OctahedronGeometry(0.0085, 0);
  for (const dy of [0.107, 0.137]) {
    for (let i = 0; i < 18; i++) {
      const a = (i + (dy > 0.12 ? 0.5 : 0)) * Math.PI / 9;
      b.add(stud, iron, at(0.182 * Math.cos(a), dy, 0.182 * Math.sin(a)));
    }
  }
  const spout = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.13, 0.083, -0.02), new THREE.Vector3(-0.219, 0.116, -0.033),
    new THREE.Vector3(-0.264, 0.183, -0.048), new THREE.Vector3(-0.294, 0.219, -0.076),
  ]);
  b.add(taperedTube(spout, 10, 10, 0.05, 0.028), iron, pot);
  b.add(new THREE.TorusGeometry(0.157, 0.013, 8, 24, Math.PI).rotateY(-0.26), iron, at(0, 0.184, 0));

  const saucer = lathe([[0, 0], [0.085, 0], [0.103, 0.006], [0.128, 0.021], [0.125, 0.028], [0.082, 0.014], [0, 0.014]], 16);
  for (const dx of [-0.63, 0.62]) for (const s of [-1, 1]) {
    b.add(saucer, kit.mat('lacquerRed'), tf(x + dx, y, z + s * 0.384));
    b.add(dining.cup, kit.mat('celadon'), tf(x + dx, y + 0.014, z + s * 0.384, 0, 0, 0, 0.86));
    b.add(dining.rest, kit.mat('celadon'), tf(x + dx + s * 0.087, y + 0.0115, z + s * 0.554));
    for (const dz of [0.541, 0.567]) {
      b.add(dining.chopsticks, kit.mat('hinoki'), tf(x + dx, y + 0.031, z + s * dz, 0, s > 0 ? 0 : Math.PI));
    }
  }
  const dishX = x + 0.76;
  b.add(rbox(0.57, 0.027, 0.33, 0.012), kit.mat('lacquerRed'), tf(dishX, y + 0.0135, z + 0.025));
  const plate = lathe([[0, 0], [0.107, 0], [0.126, 0.014], [0.137, 0.035], [0.135, 0.037], [0.104, 0.022], [0, 0.022]], 16);
  const sweet = lathe([[0, 0], [0.033, 0], [0.043, 0.017], [0.041, 0.038], [0.023, 0.054], [0, 0.056]], 12);
  for (const [dx, color] of [[-0.14, 'coral'], [0.14, 'ochre']] as const) {
    b.add(plate, kit.mat('ivory'), tf(dishX + dx, y + 0.027, z + 0.025));
    b.add(sweet, kit.mat(color), tf(dishX + dx - 0.035, y + 0.049, z + 0.01));
    b.add(sweet, kit.mat(dx < 0 ? 'ivory' : 'celadon'), tf(dishX + dx + 0.04, y + 0.049, z + 0.064));
  }
}
