/**
 * Restaurant room architecture: walls, shoji windows, back bar, alcove, shelves, doorway,
 * folding screen, front of house, zashiki seating, and hanging lanterns.
 */
import * as THREE from 'three';
import { addLight } from '../post';
import {
  ALL_LANTERNS, BACK_Z, Batch, box, canvasTex, CEILING_Y, FLOOR_Y, FRONT_Z, lathe, mergeParts, paintGeometry,
  rbox, smoothstep, tf, type Axis, type BatchOptions,
} from './geometry';
import { clothWeave, lanternPaperDraw, screenDraw, seigaiha, washiDraw } from './textures';
import { dripGlaze, GLAZE, lanternPaper, RestaurantKit, type MaterialName } from './kit';
import { addBackBarCraft, addKoroLid, addScrollWeights, buildKitchen } from './kitchen';
import { buildSideWalls } from './side-walls';
import {
  bamboo, chochinParts, ikebana, ranma, shoji,
} from './props';
import { buildFrontOfHouse, PAVING_FRACTION } from './front-of-house';

// Room: walls, joinery, window, alcove, back bar, shelves, doorway, lanterns

export interface RoomHandles {
  updateRain: (time: number) => void;
  cullFront: (camera: THREE.Camera) => void;
  frontGroup: THREE.Group;
  lanterns: THREE.Object3D[];
  norenStrips: THREE.Object3D[];
  /** The beckoning cat's raised paw, pivoting at the shoulder about x. */
  beckoning: THREE.Object3D[];
}

export type LoadTexture = (path: string, onLoad: (texture: THREE.Texture) => void) => void;


/** Back-wall posts. The corners stay open so the plaster behind the DOM wordmark (top left) remains light. */
const BACK_POSTS = [-11, -7.6, -4.75, 4.75, 7.6, 11];
const DOOR_X = -9.3, DOOR_W = 2.8, DOOR_H = 6.6;

/** Blender's two cameras share a 48-frame weather atlas: red for the garden, green for the lane. */
function buildExteriors(kit: RestaurantKit, loadTexture: LoadTexture) {
  const { atlas, tile, glassPhase } = kit.rain;
  loadTexture('assets/textures/rain-motion.webp', (texture) => {
    texture.colorSpace = THREE.NoColorSpace;
    texture.format = THREE.RGFormat;
    texture.anisotropy = 1;
    atlas.value = kit.own(texture);
  });

  function pane(path: string, { material, backdrop }: ReturnType<RestaurantKit['rainyPane']>): THREE.ShaderMaterial {
    loadTexture(path, (texture) => { backdrop.value = kit.own(texture); });
    return material;
  }

  pane('assets/textures/rainy-sidelight.webp', kit.windowNight);
  return {
    garden: pane('assets/textures/rainy-garden.webp', kit.rainyPane({ rainChannel: 0 })),
    street: pane('assets/textures/rainy-street.webp', kit.rainyPane({ rainChannel: 1, pavingFraction: PAVING_FRACTION })),
    updateRain(time: number) {
      const frame = Math.floor(time * 24) % 48;
      tile.value.set(frame % 8, 5 - Math.floor(frame / 8));
      glassPhase.value = (time % 8) / 8;
    },
  };
}

export function buildRoom(scene: THREE.Scene, kit: RestaurantKit, loadTexture: LoadTexture): RoomHandles {
  const b = new Batch(false);
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const wallH = CEILING_Y - FLOOR_Y;
  const midY = (CEILING_Y + FLOOR_Y) / 2;
  // Side walls and ceiling run from just behind the back wall to the front wall.
  const roomD = FRONT_Z - (BACK_Z - 1), roomZ = (FRONT_Z + BACK_Z - 1) / 2;
  const backBaseboardZ = BACK_Z + 0.075, backBaseboardDepth = 0.09;
  const sideBaseboardStart = backBaseboardZ + backBaseboardDepth / 2;
  // Floor, ceiling, walls
  b.add(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), K('floor'), tf(0, FLOOR_Y, 0), { uv: { scale: 4, grain: 0 }, cast: false });
  for (const [left, right] of [[-13, DOOR_X - DOOR_W / 2], [DOOR_X + DOOR_W / 2, 13]]) {
    const w = right - left, x = (left + right) / 2;
    b.add(new THREE.PlaneGeometry(w, wallH), K('plaster'), tf(x, midY, BACK_Z), { uv: { scale: 5, grain: 0 } });
    b.add(new THREE.PlaneGeometry(w, 2.5), K('boards'), tf(x, FLOOR_Y + 1.25, BACK_Z + 0.02), { uv: { scale: 2.4, grain: 1 } });
    b.add(rbox(w, 0.12, 0.12, 0.02), K('cedar'), tf(x, FLOOR_Y + 2.52, BACK_Z + 0.08), { uv: { scale: 3, grain: 0 } });
    b.add(box(w, 0.16, backBaseboardDepth), K('walnut'), tf(x, FLOOR_Y + 0.08, backBaseboardZ), { uv: { scale: 3, grain: 0 } });
  }
  b.add(new THREE.PlaneGeometry(DOOR_W, wallH - DOOR_H), K('plaster'), tf(DOOR_X, FLOOR_Y + (wallH + DOOR_H) / 2, BACK_Z), { uv: { scale: 5, grain: 0 } });
  for (const side of [-1, 1]) {
    b.add(new THREE.PlaneGeometry(roomD, wallH), K('plaster'), tf(side * 13, midY, roomZ, 0, -side * Math.PI / 2), { uv: { scale: 5, grain: 2 }, cast: false });
    b.add(new THREE.PlaneGeometry(roomD, 2.5), K('boards'), tf(side * 12.98, FLOOR_Y + 1.25, roomZ, 0, -side * Math.PI / 2), { uv: { scale: 2.4, grain: 1 }, cast: false });
    b.add(box(0.1, 0.12, roomD), K('cedar'), tf(side * 12.95, FLOOR_Y + 2.52, roomZ), { uv: { scale: 3, grain: 2 } });
    b.add(box(0.2, 0.26, roomD), K('cedar'), tf(side * 12.9, 6.15, roomZ), { uv: { scale: 3, grain: 2 } });
    b.add(box(0.11, 0.16, FRONT_Z - sideBaseboardStart), K('walnut'), tf(side * 12.93, FLOOR_Y + 0.08, (FRONT_Z + sideBaseboardStart) / 2), { uv: { scale: 3, grain: 2 } });
    // Side posts start one bay out from the back corner.
    for (const z of [-5.2, 0.2, 5.6]) b.add(rbox(0.3, wallH, 0.32, 0.03), K('cedar'), tf(side * 12.85, midY, z), { uv: { scale: 3, grain: 1 } });
    for (const z of [-9.2, -6.6, -3.8, -1.2]) shoji(b, kit, 2.45, 3.6, tf(side * 12.93, 2.4, z, 0, -side * Math.PI / 2), true);
  }
  b.add(new THREE.PlaneGeometry(26, roomD).rotateX(Math.PI / 2), K('ceiling'), tf(0, CEILING_Y, roomZ), { uv: { scale: 4, grain: 0 }, cast: false });
  for (let z = BACK_Z + 1; z < FRONT_Z - 1; z += 3.6) b.add(rbox(26, 0.36, 0.42, 0.03), K('cedar'), tf(0, CEILING_Y - 0.25, z), { uv: { scale: 3, grain: 0 } });
  for (const x of [-11, -4.75, 4.75, 11]) b.add(rbox(0.3, 0.28, roomD, 0.03), K('cedar'), tf(x, CEILING_Y - 0.4, roomZ), { uv: { scale: 3, grain: 2 } });
  for (let z = BACK_Z + 0.4; z < FRONT_Z - 0.2; z += 0.6) b.add(box(26, 0.04, 0.05), K('walnut'), tf(0, CEILING_Y - 0.03, z), { uv: { scale: 3, grain: 0 }, cast: false });
  // Back wall posts, head rail (nageshi) with wedged joints, and kumiko transoms (ranma)
  for (const x of BACK_POSTS) b.add(rbox(0.32, wallH, 0.28, 0.03), K('cedar'), tf(x, midY, BACK_Z + 0.14), { uv: { scale: 3, grain: 1 } });
  b.add(rbox(26, 0.26, 0.24, 0.02), K('cedar'), tf(0, 6.15, BACK_Z + 0.2), { uv: { scale: 3, grain: 0 } });
  for (const x of BACK_POSTS) {
    b.add(rbox(0.12, 0.1, 0.08, 0.01), K('walnut'), tf(x, 6.15, BACK_Z + 0.36));
    b.add(rbox(0.36, 0.06, 0.1, 0.01), K('walnut'), tf(x, 6.33, BACK_Z + 0.3));
  }
  b.add(new THREE.PlaneGeometry(26, 1.08), K('shade'), tf(0, 6.82, BACK_Z + 0.04), { cast: false });
  for (let i = 0; i < BACK_POSTS.length - 1; i++) {
    const x0 = BACK_POSTS[i] + 0.16, x1 = BACK_POSTS[i + 1] - 0.16;
    ranma(b, kit, x0, x1, 6.28, 7.02, BACK_Z + 0.12);
  }
  const exterior = buildExteriors(kit, loadTexture);
  buildWindow(b, kit, exterior.garden);
  buildBackBar(b, kit);
  buildAlcove(b, kit, loadTexture);
  buildShelves(b, kit);
  buildSideWalls(b, kit);
  const norenStrips = buildDoorway(scene, b, kit);
  buildScreen(b, kit);
  // No planter in the back-left corner: that part of the room sits behind the DOM wordmark and must stay light.
  for (const [x, z] of [[12.1, -10.3], [-11.6, 5.5]] as const) bamboo(b, kit, x, z);
  // Front of house sits behind the seated/landing camera (z >= FRONT_Z - 10): flushing it into its own Batch
  // and culling its world-space AABBs against the active camera frustum removes ~43.5k rear triangles from the
  // forward-facing main pass at the same room draw-call count, while rendering identically when turning back.
  const front = new Batch(false);
  const beckoning = buildFrontOfHouse(scene, front, kit, exterior.street);
  b.flush(scene);
  const frontGroup = new THREE.Group();
  front.flush(frontGroup);
  const frontMeshes: THREE.Mesh[] = [];
  for (const child of frontGroup.children) {
    if (child instanceof THREE.Mesh) {
      child.geometry.computeBoundingBox();
      frontMeshes.push(child);
    }
  }
  scene.add(frontGroup);
  const lanterns = buildLanterns(scene, kit);
  // Cover each lantern's full assembly (tassel, 2.4-unit halo, sway, and cord up to CEILING_Y) so looking up never pops cords.
  const lanternBounds = lanterns.map((g) => new THREE.Box3(
    new THREE.Vector3(g.position.x - 1.4, g.position.y - 1.05, g.position.z - 1.4),
    new THREE.Vector3(g.position.x + 1.4, CEILING_Y + 0.05, g.position.z + 1.4),
  ));
  const cullProj = new THREE.Matrix4();
  const cullFrustum = new THREE.Frustum();
  const cullFront = (camera: THREE.Camera): void => {
    cullProj.copy(camera.matrixWorld).invert().premultiply(camera.projectionMatrix);
    cullFrustum.setFromProjectionMatrix(cullProj);
    for (let i = 0; i < frontMeshes.length; i++) {
      const m = frontMeshes[i]!;
      const box = m.geometry.boundingBox;
      m.visible = box ? cullFrustum.intersectsBox(box) : true;
    }
    for (let i = 0; i < lanterns.length; i++) {
      lanterns[i]!.visible = cullFrustum.intersectsBox(lanternBounds[i]!);
    }
  };
  return { lanterns, norenStrips, beckoning, frontGroup, updateRain: exterior.updateRain, cullFront };
}


function loadArtwork(map: THREE.CanvasTexture, path: string, loadTexture: LoadTexture): void {
  loadTexture(path, (loaded) => {
    const canvas = map.image, image = loaded.image;
    if (canvas instanceof HTMLCanvasElement && image instanceof HTMLImageElement) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        map.needsUpdate = true;
      }
    }
    loaded.dispose();
  });
}

function buildWindow(b: Batch, kit: RestaurantKit, garden: THREE.Material): void {
  const w = 8.6, h = 4.4, cy = 3.9;
  b.add(new THREE.PlaneGeometry(w, h), garden, tf(0, cy, BACK_Z + 0.025), { receive: false });
  const frame = kit.mat('walnut');
  const add = (bw: number, bh: number, x: number, y: number, depth: number, z: number, grain: Axis): void => {
    b.add(box(bw, bh, depth), frame, tf(x, cy + y, BACK_Z + z), { uv: { scale: 2.4, grain } });
  };
  const lintelBottom = h / 2 - 0.025;
  add(w + 0.48, 0.2, 0, lintelBottom + 0.1, 0.24, 0.13, 0);
  for (const x of [-w / 2 - 0.09, w / 2 + 0.09]) add(0.2, h + 0.12, x, 0, 0.22, 0.13, 1);
  b.add(rbox(w + 0.62, 0.105, 0.42, 0.025), kit.mat('cedar'), tf(0, cy - h / 2 - 0.024, BACK_Z + 0.15), { uv: { scale: 2.8, grain: 0 } });
  for (let i = 1; i < 4; i++) add(0.063, h, (i / 4 - 0.5) * w, 0, 0.09, 0.086, 1);
  add(w, 0.064, 0, h / 2 - 0.74, 0.11, 0.085, 0);
  add(w, 0.046, 0, -h / 2 + 0.06, 0.075, 0.08, 0);
  for (const side of [-1, 1]) shoji(b, kit, 1.25, h - 0.05, tf(side * (w / 2 - 0.62), cy, BACK_Z + 0.2));
  const blindW = w - 2.59, blindY = h / 2 - 0.26, blindH = 0.82, blindZ = BACK_Z + 0.31;
  const blindTop = cy + blindY;
  b.add(new THREE.PlaneGeometry(blindW, blindH), kit.mat('sudare'), tf(0, blindTop - blindH / 2, blindZ));
  b.add(new THREE.CylinderGeometry(0.042, 0.042, blindW + 0.05, 12).rotateZ(Math.PI / 2), kit.mat('straw'), tf(0, blindTop - blindH, blindZ));
  b.add(rbox(blindW + 0.07, 0.072, 0.075, 0.015), frame, tf(0, blindTop, blindZ));
  const mountH = lintelBottom - blindY + 0.015;
  for (const x of [-blindW * 0.43, blindW * 0.43]) add(0.085, mountH, x, blindY + mountH / 2, 0.14, 0.26, 1);
  for (const x of [-blindW * 0.32, blindW * 0.32]) {
    b.add(new THREE.CylinderGeometry(0.009, 0.009, blindH + 0.23, 6), kit.mat('rope'), tf(x, blindTop - (blindH + 0.23) / 2, blindZ + 0.038));
    b.add(lathe([[0.01, 0], [0.027, 0.01], [0.019, 0.07], [0.008, 0.084]], 8), kit.mat('rope'), tf(x, blindTop - blindH - 0.29, blindZ + 0.038));
  }
}

/** Chef's back bar under the window: hinoki cupboards with washi doors, sake and ceramics. */
function buildBackBar(b: Batch, kit: RestaurantKit): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const z = BACK_Z + 0.42, top = 1.22;
  const toe = FLOOR_Y + 0.22, underside = top - 0.115, face = z + 0.34;
  const bodyDepth = 0.65, panelBack = z + bodyDepth / 2 - 0.005, drawerFront = face + 0.051;
  b.add(box(8.93, toe - FLOOR_Y, 0.58), K('walnut'), tf(0, (toe + FLOOR_Y) / 2, z - 0.02), { uv: { scale: 2.5, grain: 0 } });
  b.add(rbox(9.1, underside - toe, bodyDepth, 0.02), K('hinoki'), tf(0, (underside + toe) / 2, z), { uv: { scale: 2.5, grain: 1 } });
  b.add(box(9.04, 1.93, 0.026), K('walnut'), tf(0, -0.347, face - 0.008));
  const doorY = -0.347, panelW = 1.48, panelH = 1.875;
  for (let i = 0; i < 6; i++) {
    const x = (i - 2.5) * 1.5;
    const front = face + (i % 2 ? 0.028 : 0.049);
    const doorFace = front + 0.017;
    b.add(box(panelW, panelH, doorFace - panelBack), K('cedar'), tf(x, doorY, (doorFace + panelBack) / 2), { uv: { scale: 2.1, grain: 1 } });
    b.add(new THREE.PlaneGeometry(1.33, 1.42), K('washi'), tf(x, doorY + 0.144, front + 0.02));
    b.add(box(1.36, 0.27, 0.018), K('boards'), tf(x, doorY - 0.72, front + 0.018), { uv: { scale: 2.4, grain: 1 } });
    for (const y of [-0.869, -0.57, 0.863]) b.add(box(1.336, 0.043, 0.027), K('hinoki'), tf(x, doorY + y, front + 0.024), { uv: { scale: 2.3, grain: 0 } });
    for (const dx of [-0.688, 0.688]) b.add(box(0.04, 1.79, 0.032), K('hinoki'), tf(x + dx, doorY, front + 0.023), { uv: { scale: 2.3, grain: 1 } });
    const pullX = x + (i % 2 ? -0.51 : 0.51);
    b.add(rbox(0.09, 0.14, 0.024, 0.011), K('lacquerBlack'), tf(pullX, doorY + 0.28, front + 0.024));
    b.add(box(0.046, 0.104, 0.013), K('brass'), tf(pullX, doorY + 0.28, front + 0.032));
    b.add(rbox(panelW - 0.02, 0.31, drawerFront - panelBack, 0.01), K('hinoki'), tf(x, 0.825, (drawerFront + panelBack) / 2), { uv: { scale: 2.4, grain: 0 } });
    b.add(rbox(0.17, 0.035, 0.035, 0.012), K('brass'), tf(x, 0.825, face + 0.056));
  }
  b.add(rbox(9.19, 0.115, 0.82, 0.026), K('hinoki'), tf(0, top - 0.0575, z + 0.035), { uv: { scale: 3, grain: 0 } });
  b.add(box(9.1, 0.026, 0.035), K('walnut'), tf(0, underside - 0.01, z + 0.419), { uv: { scale: 3, grain: 0 } });
  const bottles = [[-3.92, 0.03, 1.26], [-3.65, -0.038, 0.94], [-3.38, 0.09, 1.11], [-3.1, -0.09, 0.88], [3.08, -0.02, 0.93], [3.4, 0.05, 1.22], [3.71, 0, 1.05]];
  const bottleRadius = 0.09, bottleSides = 20;
  const isshobin = lathe([[0, 0], [0.072, 0], [0.083, 0.01], [bottleRadius, 0.029], [bottleRadius, 0.354], [0.085, 0.399], [0.068, 0.445], [0.037, 0.494], [0.026, 0.535], [0.025, 0.6], [0.031, 0.609], [0.031, 0.629], [0, 0.629]], bottleSides);
  const inner = bottleRadius - 0.001, outer = bottleRadius + 0.0015, halfBand = 0.095;
  const labelBand = lathe([[inner, -halfBand], [outer, -halfBand], [outer, halfBand], [inner, halfBand], [inner, -halfBand]], bottleSides);
  const labelUv = labelBand.getAttribute('uv'), labelPoints = labelBand.getAttribute('position');
  for (let i = 0; i < labelUv.count; i++) labelUv.setY(i, 0.5 + labelPoints.getY(i) / (2 * halfBand));
  const cork = new THREE.CylinderGeometry(0.032, 0.032, 0.026, 12);
  for (const [i, [x, dz, size]] of bottles.entries()) {
    const green = i === 0 || i === 2 || i === 5;
    const turn = i * Math.PI / 2 + 0.78;
    b.add(isshobin, K(green ? 'bottleGreen' : 'bottleAmber'), tf(x, top, z + dz, 0, turn, 0, size));
    b.add(labelBand, K('label'), tf(x, top + 0.213 * size, z + dz, 0, turn, 0, size));
    b.add(cork, K(green ? 'brass' : 'lacquerRed'), tf(x, top + 0.637 * size, z + dz, 0, 0, 0, size));
  }
  const flask = kit.tokkuri().clone();
  const sakeTop = top + 0.065;
  b.add(rbox(1.22, 0.065, 0.47, 0.022), K('lacquerBlack'), tf(0, top + 0.0325, z + 0.07));
  b.add(flask, K('figure'), tf(-0.14, sakeTop, z + 0.024, 0, 0.48, 0, 1.65));
  for (const [x, zz] of [[-2.64, 0.01], [-2.31, -0.07], [2.35, -0.02], [2.61, 0.09]]) b.add(flask, K('figure'), tf(x, top, z + zz, 0, x, 0, 1.25));
  const cup = lathe([[0, 0], [0.041, 0], [0.048, 0.012], [0.058, 0.03], [0.071, 0.077], [0.069, 0.083], [0.06, 0.082], [0.044, 0.021], [0, 0.02]], 16);
  b.add(cup, K('celadon'), tf(-0.416, sakeTop, z + 0.14, 0, 0, 0, 1.18));
  addBackBarCraft(b, kit, top, z, sakeTop);
  for (const [x, zz] of [[-1.95, 0.23], [-1.77, 0.17], [1.91, 0.15], [2.09, 0.2]]) b.add(cup, K('celadon'), tf(x, top, z + zz));
  const bowl = lathe([[0, 0], [0.084, 0], [0.099, 0.01], [0.102, 0.026], [0.139, 0.047], [0.172, 0.079], [0.179, 0.104], [0.174, 0.111], [0.164, 0.109], [0.146, 0.078], [0.091, 0.032], [0, 0.029]], 20);
  for (const [x, count, scale, first, second] of [[-1.3, 4, 1.17, 'emerald', 'ivory'], [1.35, 3, 1.27, 'ivory', 'celadon']] as const) {
    for (let i = 0; i < count; i++) b.add(bowl, K(i % 2 ? second : first), tf(x, top + i * 0.037 * scale, z - 0.02, 0, i, 0, scale));
  }
  const caskSides = 24;
  const wallProfile = [[0.248, 0.095], [0.256, 0.24], [0.246, 0.38]] as const;
  const cask = lathe([[0, 0], [0.196, 0], [0.23, 0.033], ...wallProfile, [0.207, 0.424], [0, 0.424]], caskSides);
  const wrapSides = caskSides / 4;
  const wrap = new THREE.BoxGeometry(2, 2, 0.003, wrapSides, 2, 1);
  const wrapPoints = wrap.getAttribute('position');
  const [bellyRadius, bellyY] = wallProfile[1];
  for (let i = 0; i < wrapPoints.count; i++) {
    const rise = wrapPoints.getY(i), y = bellyY + rise * 0.085;
    const [endRadius, endY] = wallProfile[rise < 0 ? 0 : 2];
    const radius = THREE.MathUtils.mapLinear(y, bellyY, endY, bellyRadius, endRadius) + wrapPoints.getZ(i);
    const angle = wrapPoints.getX(i) * Math.PI / 4;
    wrapPoints.setXYZ(i, radius * Math.sin(angle), y, radius * Math.cos(angle));
  }
  wrap.computeVertexNormals();
  const braid = new THREE.TorusGeometry(0.249, 0.013, 5, 24).rotateX(Math.PI / 2);
  for (const x of [-4.3, 4.3]) {
    const turn = x > 0 ? -0.19 : 0.19;
    b.add(cask, K('straw'), tf(x, top, z - 0.02, 0, turn));
    b.add(wrap, K('label'), tf(x, top, z - 0.02, 0, turn));
    for (const y of [0.087, 0.105, 0.353, 0.37]) b.add(braid, K('rope'), tf(x, top + y, z - 0.02, 0, turn));
  }
}

/** Tokonoma display with a mounted scroll, ikebana, and a celadon incense burner. */
function buildAlcove(b: Batch, kit: RestaurantKit, loadTexture: LoadTexture): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const cx = -6.175, w = 2.52, z = BACK_Z + 0.36;
  const board = FLOOR_Y + 2.68, lintel = 5.55;
  b.add(rbox(w, 0.14, 0.76, 0.025), K('walnut'), tf(cx, board - 0.07, z), { uv: { scale: 2, grain: 0 } });
  b.add(box(w - 0.045, 0.063, 0.065), K('lacquerBlack'), tf(cx, board - 0.105, z + 0.37));
  b.add(rbox(w, 0.19, 0.3, 0.02), K('cedar'), tf(cx, lintel, z), { uv: { scale: 2, grain: 0 } });
  b.add(new THREE.PlaneGeometry(w, lintel - board), K('plaster'), tf(cx, (lintel + board) / 2, BACK_Z + 0.041), { uv: { scale: 3, grain: 0 } });
  for (const side of [-1, 1]) b.add(box(0.055, lintel - board, 0.36), K('cedar'), tf(cx + side * (w / 2 - 0.025), (lintel + board) / 2, BACK_Z + 0.22), { uv: { scale: 2.8, grain: 1 } });

  const scrollY = 3.44, scrollZ = BACK_Z + 0.088;
  const map = kit.own(canvasTex(256, 512, washiDraw));
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  const art = kit.own(new THREE.MeshStandardMaterial({ map, color: '#f4ede0', roughness: 0.95 }));
  loadArtwork(map, 'assets/textures/scroll-wave.jpeg', loadTexture);
  b.add(new THREE.PlaneGeometry(1.45, 3.05), K('cushion'), tf(cx, scrollY, scrollZ), { uv: { scale: 0.75, grain: 0 } });
  b.add(new THREE.PlaneGeometry(1.18, 2.42), art, tf(cx, scrollY + 0.025, scrollZ + 0.012));
  const scrollRod = new THREE.CylinderGeometry(0.036, 0.036, 1.61, 12).rotateZ(Math.PI / 2);
  for (const dy of [-1.52, 1.52]) {
    b.add(scrollRod, K('lacquerBlack'), tf(cx, scrollY + dy, scrollZ + 0.006));
    for (const dx of [-0.815, 0.815]) b.add(new THREE.CylinderGeometry(0.042, 0.042, 0.03, 10).rotateZ(Math.PI / 2), K('brass'), tf(cx + dx, scrollY + dy, scrollZ + 0.006));
  }
  addScrollWeights(b, kit, cx, scrollY - 1.52, scrollZ + 0.006);
  const hanging = new THREE.CatmullRomCurve3([
    new THREE.Vector3(cx - 0.61, scrollY + 1.53, scrollZ),
    new THREE.Vector3(cx, scrollY + 1.86, scrollZ - 0.024),
    new THREE.Vector3(cx + 0.61, scrollY + 1.53, scrollZ),
  ]);
  b.add(new THREE.TubeGeometry(hanging, 10, 0.012, 5), K('rope'));
  b.add(new THREE.CylinderGeometry(0.033, 0.033, 0.07, 10).rotateX(Math.PI / 2), K('brass'), tf(cx, scrollY + 1.85, scrollZ - 0.047));

  b.add(kit.torsoVase().clone(), K('figure'), tf(cx - 0.64, board, z + 0.085, 0, 0.5, 0, 0.74));
  ikebana(b, kit, cx - 0.64, board + 0.658, z + 0.085, 1.07, 7);
  b.add(rbox(0.46, 0.04, 0.33, 0.012), K('lacquerBlack'), tf(cx + 0.72, board + 0.02, z + 0.08));
  const koro = lathe([[0, 0], [0.091, 0], [0.112, 0.014], [0.117, 0.027], [0.152, 0.056], [0.174, 0.1], [0.16, 0.141], [0.134, 0.15]], 24);
  b.add(koro, K('celadon'), tf(cx + 0.72, board + 0.04, z + 0.08));
  addKoroLid(b, kit, cx + 0.72, board + 0.19, z + 0.08);
}

/** Chigaidana display shelves with fitted trays, utensils and stacked ware. */
function buildShelves(b: Batch, kit: RestaurantKit): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const cx = 6.175, z = BACK_Z + 0.28;
  const tall = 5.26, low = 1.27;
  const wood = { uv: { scale: 2.2, grain: 0 } } satisfies BatchOptions;
  const upright = { uv: { scale: 2.2, grain: 1 } } satisfies BatchOptions;
  const cabinetDepth = 0.63, cabinetHeight = 0.76, doorBack = z + cabinetDepth / 2 - 0.004;
  b.add(rbox(2.5, cabinetHeight, cabinetDepth, 0.024), K('walnut'), tf(cx, tall, z), wood);
  for (const x of [-0.593, 0.593]) {
    const front = z + 0.333 + (x > 0 ? 0.009 : 0);
    const doorFace = front + 0.0235;
    b.add(box(1.157, 0.604, doorFace - doorBack), K('hinoki'), tf(cx + x, tall, (doorFace + doorBack) / 2), upright);
    b.add(new THREE.PlaneGeometry(1.047, 0.49), K('washi'), tf(cx + x, tall, front + 0.026));
    b.add(box(1.045, 0.035, 0.015), K('hinoki'), tf(cx + x, tall - 0.13, front + 0.03), wood);
    b.add(rbox(0.05, 0.13, 0.018, 0.008), K('brass'), tf(cx + x * 0.24, tall + 0.032, front + 0.029));
  }
  b.add(rbox(2.5, 0.54, 0.63, 0.02), K('walnut'), tf(cx, low, z), wood);
  for (const x of [-0.59, 0.59]) {
    b.add(box(1.15, 0.34, 0.021), K('cedar'), tf(cx + x, low + 0.022, z + 0.32), wood);
    b.add(rbox(0.13, 0.027, 0.023, 0.006), K('brass'), tf(cx + x, low + 0.035, z + 0.341));
  }
  const ledgeY = low + 0.255, ledgeThickness = 0.084;
  b.add(rbox(2.52, ledgeThickness, 0.665, 0.018), K('hinoki'), tf(cx, ledgeY, z + 0.015), wood);
  const shelfY = [2.26, 2.67, 3.77];
  const shelves = [[-0.76, 1.2], [0.43, 1.68], [0, 2.5]];
  const shelfThickness = 0.082;
  for (const [i, [x, width]] of shelves.entries()) {
    b.add(rbox(width, shelfThickness, 0.56, 0.017), K('hinoki'), tf(cx + x, shelfY[i] - shelfThickness / 2, z), wood);
    b.add(box(width - 0.09, 0.033, 0.07), K('walnut'), tf(cx + x, shelfY[i] - 0.091, z + 0.18), wood);
  }
  const postBottom = ledgeY + ledgeThickness / 2 - 0.007, postTop = tall - cabinetHeight / 2 + 0.02;
  for (const x of [-1.145, 1.145]) b.add(box(0.067, postTop - postBottom, 0.12), K('walnut'), tf(cx + x, (postBottom + postTop) / 2, z - 0.18), upright);
  const dividerBottom = shelfY[0] - 0.004, dividerTop = shelfY[1] - shelfThickness + 0.004;
  b.add(rbox(0.075, dividerTop - dividerBottom, 0.08, 0.012), K('walnut'), tf(cx - 0.275, (dividerTop + dividerBottom) / 2, z + 0.083), upright);

  const flask = kit.tokkuri().clone();
  const crock = lathe([[0, 0], [0.115, 0], [0.13, 0.015], [0.166, 0.066], [0.181, 0.14], [0.173, 0.23], [0.138, 0.27], [0.106, 0.285], [0.104, 0.312], [0.089, 0.318], [0.072, 0.273], [0, 0.26]], 20);
  const localCrock = crock.clone();
  paintGeometry(localCrock, (x, y, z, out) => {
    dripGlaze(x, y, z, 0.108, out.copy(GLAZE.celadon));
    out.lerp(GLAZE.ochre, 1 - smoothstep(0.012, 0.03, y));
  });
  const plate = lathe([[0, 0.006], [0.12, 0.006], [0.133, 0], [0.141, 0.016], [0.2, 0.024], [0.239, 0.06], [0.237, 0.069], [0.219, 0.065], [0.16, 0.039], [0, 0.032]], 28);
  paintGeometry(plate, (x, _y, z, out) => {
    const r = Math.hypot(x, z), t = Math.atan2(z, x);
    out.copy(GLAZE.ivory).lerp(GLAZE.celadon, smoothstep(0.15, 0.223, r + 0.016 * Math.sin(t * 5)));
    out.lerp(GLAZE.emerald, smoothstep(0.226, 0.24, r) * 0.68);
  });
  const standHeight = 0.076;
  const plateStand = rbox(0.23, standHeight, 0.3, 0.017);
  for (const [idx, x] of [[0, -0.94], [2, 0.85]]) {
    const y = shelfY[idx];
    const tilt = Math.PI / 2 - 0.19, scale = idx === 0 ? 0.92 : 1.08;
    const lift = (0.239 * Math.sin(tilt) - 0.06 * Math.cos(tilt)) * scale;
    b.add(plateStand, K('walnut'), tf(cx + x, y + standHeight / 2 - 0.001, z + 0.047));
    b.add(plate, K('figure'), tf(cx + x, y + standHeight - 0.003 + lift, z + 0.056, tilt, 0, 0, scale));
  }
  b.add(flask, K('figure'), tf(cx - 0.51, shelfY[0], z + 0.01, 0, -0.7, 0, 1.21));
  b.add(crock, K('ochre'), tf(cx + 0.05, shelfY[1], z + 0.04));
  b.add(localCrock, K('figure'), tf(cx + 0.69, shelfY[1], z - 0.011, 0, 0.67, 0, 1.18));
  b.add(flask, K('figure'), tf(cx + 0.985, shelfY[1], z + 0.099, 0, 0.7, 0, 0.92));
  b.add(kit.torsoVase().clone(), K('figure'), tf(cx - 0.92, shelfY[2], z, 0, -0.4, 0, 0.68));
  b.add(crock, K('inkGlaze'), tf(cx + 0.24, shelfY[2], z - 0.02, 0, 0, 0, 1.05));
  for (let i = 0; i < 3; i++) b.add(plate, K('figure'), tf(cx - 0.36, shelfY[2] + i * 0.027, z + 0.085, 0, i, 0, 0.73));
  b.add(localCrock, K('figure'), tf(cx - 0.7, low + 0.297, z + 0.019, 0, 0, 0, 1.45));
  for (const x of [0.55, 0.89]) b.add(flask, K('figure'), tf(cx + x, low + 0.297, z + 0.06, 0, x, 0, 1.37));
}

/** Recessed kitchen threshold with a split, indigo-green noren. */
function buildDoorway(scene: THREE.Scene, b: Batch, kit: RestaurantKit): THREE.Object3D[] {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const cx = DOOR_X, z = BACK_Z, mid = FLOOR_Y + DOOR_H / 2;
  const recess = 1.35;
  buildKitchen(b, kit, { x: cx, z, width: DOOR_W, height: DOOR_H, depth: recess });
  b.add(box(DOOR_W, 0.09, recess + 0.06), K('walnut'), tf(cx, FLOOR_Y + DOOR_H - 0.015, z - recess / 2), { uv: { scale: 2, grain: 0 } });
  for (const s of [-1, 1]) {
    b.add(rbox(0.22, DOOR_H + 0.06, 0.34, 0.02), K('cedar'), tf(cx + s * (DOOR_W / 2 + 0.035), mid, z + 0.094), { uv: { scale: 3, grain: 1 } });
    b.add(box(0.11, DOOR_H, recess), K('walnut'), tf(cx + s * (DOOR_W / 2 + 0.032), mid, z - recess / 2), { uv: { scale: 2.4, grain: 1 } });
    b.add(box(0.076, DOOR_H - 0.22, 0.11), K('hinoki'), tf(cx + s * (DOOR_W / 2 - 0.05), mid + 0.065, z + 0.07), { uv: { scale: 2.4, grain: 1 } });
  }
  b.add(rbox(DOOR_W + 0.5, 0.27, 0.34, 0.02), K('cedar'), tf(cx, FLOOR_Y + DOOR_H + 0.08, z + 0.12), { uv: { scale: 3, grain: 0 } });

  const tex = canvasTex(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#29594d';
    ctx.fillRect(0, 0, w, h);
    seigaiha(ctx, 0, h * 0.64, w, h * 0.36, 16, '#396c59', '#29594d');
    const crestY = h * 0.46;
    ctx.strokeStyle = '#e7dcc4';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(w / 2, crestY, 44, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#eadcc2';
    for (const [dx, dy] of [[0, -16], [-15, 6], [15, 6]]) {
      ctx.beginPath();
      ctx.ellipse(w / 2 + dx, crestY + dy, 10, 14, dx * -0.067, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#c97558';
    ctx.beginPath();
    ctx.arc(w / 2, crestY + 19, 4, 0, Math.PI * 2);
    ctx.fill();
    clothWeave(ctx, w, h);
    ctx.fillStyle = 'rgba(16,46,37,0.45)';
    ctx.fillRect(0, h - 9, w, 9);
    for (let i = 0; i < 4; i++) ctx.fillRect(i * w / 4 + 3, 0, 5, h);
    ctx.strokeStyle = 'rgba(228,218,184,0.22)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([3, 2.5]);
    ctx.beginPath();
    ctx.moveTo(0, h - 6);
    ctx.lineTo(w, h - 6);
    ctx.stroke();
    ctx.setLineDash([]);
  });
  const cloth = kit.own(new THREE.MeshStandardMaterial({
    map: tex, roughness: 0.9, side: THREE.DoubleSide,
    emissive: '#e9b77b', emissiveMap: tex, emissiveIntensity: 0.16,
  }));
  kit.own(tex);
  const strips = 4;
  const width = 2.6;
  const g = new THREE.Group();
  g.position.set(cx, 4.95, z + 0.34);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, width + 0.4, 10), K('lacquerBlack'));
  rod.rotation.z = Math.PI / 2;
  g.add(rod);
  for (const x of [-1.42, 1.42]) b.add(rbox(0.09, 0.11, 0.18, 0.015), K('walnut'), tf(cx + x, 4.905, z + 0.29));
  const out: THREE.Object3D[] = [];
  const ring = new THREE.TorusGeometry(0.05, 0.008, 6, 14).rotateY(Math.PI / 2);
  for (let i = 0; i < strips; i++) {
    const geo = new THREE.PlaneGeometry(width / strips - 0.028, 1.9, 8, 12).translate(0, -0.95, 0);
    const uv = geo.getAttribute('uv');
    const p = geo.getAttribute('position');
    for (let k = 0; k < uv.count; k++) {
      const u = uv.getX(k), drop = 1 - uv.getY(k);
      const fold = Math.sin(u * Math.PI * 3 + i * 0.8 + drop * 1.1);
      p.setXYZ(k, p.getX(k) * (1 - drop * 0.015), p.getY(k) + 0.016 * drop ** 3 * fold, fold * (0.018 + drop * 0.023));
      uv.setX(k, (i + 0.018 + u * 0.964) / strips);
    }
    geo.computeVertexNormals();
    const strip = new THREE.Mesh(geo, cloth);
    strip.position.x = -width / 2 + (i + 0.5) * (width / strips);
    for (const dx of [-0.19, 0.19]) b.add(ring, K('brass'), tf(cx + strip.position.x + dx, g.position.y, g.position.z));
    g.add(strip);
    out.push(strip);
  }
  scene.add(g);
  return out;
}

/** Six-panel folding screen with gold leaf, waves and pine, standing in the right bay. */
function buildScreen(b: Batch, kit: RestaurantKit): void {
  const tex = kit.own(canvasTex(512, 512, screenDraw));
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  const paint = kit.own(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.56, metalness: 0.23 }));
  const panels = 6, pw = 0.56, ph = 3.1, cx = 9.3, z = BACK_Z + 0.7, y0 = FLOOR_Y;
  const spacing = pw * Math.cos(0.32);
  const lacquer = kit.mat('lacquerBlack');
  const hinge = new THREE.CylinderGeometry(0.018, 0.018, 0.15, 8);
  for (let i = 0; i < panels; i++) {
    const ang = i % 2 ? -0.32 : 0.32;
    const x = cx + (i + 0.5 - panels / 2) * spacing;
    const m = tf(x, y0 + ph / 2 + 0.042, z, 0, ang);
    const panel = new THREE.PlaneGeometry(pw - 0.038, ph);
    const uv = panel.getAttribute('uv');
    for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / panels);
    b.add(panel, paint, m, { cast: false });
    b.add(box(pw - 0.006, ph + 0.084, 0.039), lacquer, m.clone().multiply(tf(0, 0, -0.024)));
    for (const s of [-1, 1]) {
      b.add(box(0.02, ph, 0.031), lacquer, m.clone().multiply(tf(s * (pw / 2 - 0.012), 0, 0.004)));
      b.add(box(pw - 0.006, 0.044, 0.034), lacquer, m.clone().multiply(tf(0, s * (ph / 2 + 0.018), 0.004)));
    }
    if (i < panels - 1) {
      const jointZ = z - Math.sin(ang) * pw / 2;
      for (const y of [0.51, 2.67]) b.add(hinge, kit.mat('brass'), tf(x + spacing / 2, y0 + y, jointZ + 0.011));
    }
  }
}

/** Emissive gain of lantern paper (linear HDR): the brightest thing in the room, the ivory paper blooms. */
const LANTERN_GLOW = 1.6;

function buildLanterns(scene: THREE.Scene, kit: RestaurantKit): THREE.Object3D[] {
  const { body, cap, cord, tassel } = chochinParts();
  kit.own(body);
  kit.own(tassel);
  const texture = kit.own(canvasTex(512, 256, lanternPaperDraw));
  const paper = lanternPaper(kit, texture, LANTERN_GLOW, LANTERN_GLOW * 1.1);
  const fittings = new Map<number, THREE.BufferGeometry>();
  const haloTex = kit.own(canvasTex(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,214,160,0.55)');
    g.addColorStop(0.35, 'rgba(255,170,100,0.18)');
    g.addColorStop(1, 'rgba(255,150,80,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }));
  const halo = kit.own(addLight(new THREE.MeshBasicMaterial({ map: haloTex, depthWrite: false, transparent: true, side: THREE.DoubleSide, forceSinglePass: true })));
  const haloPlane = kit.own(new THREE.PlaneGeometry(2.4, 2.4));
  const capMat = kit.own(new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.36, clearcoat: 0.8 }));
  const out: THREE.Object3D[] = [];
  ALL_LANTERNS.forEach(([x, y, z, color], i) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    let fitting = fittings.get(y);
    if (!fitting) {
      const pieces = [
        cap.clone().translate(0, 0.55, 0),
        cap.clone().rotateX(Math.PI).translate(0, -0.55, 0),
        cord.clone().scale(1, CEILING_Y - y - 0.65 + 0.025, 1).translate(0, 0.65, 0),
      ];
      const merged = mergeParts(pieces);
      if (!merged) throw new Error('Lantern fitting merge failed');
      fitting = kit.own(merged);
      fittings.set(y, fitting);
    }
    const t = new THREE.Mesh(tassel, kit.mat('rope'));
    t.position.y = -0.91;
    const glow = new THREE.Mesh(haloPlane, halo);
    glow.renderOrder = 3;
    g.add(new THREE.Mesh(body, paper[color]), new THREE.Mesh(fitting, capMat), t, glow);
    g.userData.phase = i * 1.3;
    scene.add(g);
    out.push(g);
  });
  cap.dispose();
  cord.dispose();
  return out;
}

