/**
 * Kaiten counter, conveyor belt channel, chef island, neta cases, seat fittings, and platter garnishes.
 */
import * as THREE from 'three';
import {
  Batch, BELT_R, BELT_W, BELT_Y, box, canvasTex, COUNTER_INNER, COUNTER_OUTER, COUNTER_Y, FLOOR_Y,
  ISLAND_TOP, lathe, paintGeometry, rbox, ringAt, ringLength, rng, stadiumRing, tf, worldUv,
} from './geometry';
import { woodGrain } from './textures';
import { RestaurantKit, type MaterialName } from './kit';
import { blade, ikebana, taperedTube } from './props';

// Counter, belt channel and chef island

export function buildCounter(scene: THREE.Scene, kit: RestaurantKit): void {
  // Only the larger island pieces cast shadows; trim, rails and small props just receive them.
  const b = new Batch(false);
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const topTex = kit.own(canvasTex(1024, 256, woodGrain('#e1bf95', '#b99163', '#f0d7b0', 11, 3)));
  topTex.wrapS = topTex.wrapT = THREE.MirroredRepeatWrapping;
  topTex.repeat.set(0.12, 0.3);
  topTex.rotation = 0.02;
  const woodTop = kit.own(new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.53 }));
  const counter = new THREE.Mesh(stadiumRing(COUNTER_INNER, COUNTER_OUTER, COUNTER_Y, 0.26, 0.05), woodTop);
  counter.receiveShadow = counter.castShadow = true;
  scene.add(counter);
  const island = new THREE.Mesh(stadiumRing(-BELT_R, -COUNTER_INNER, ISLAND_TOP, 0.4, 0.04), woodTop);
  island.receiveShadow = true;
  scene.add(island);
  b.add(stadiumRing(-BELT_R, -COUNTER_INNER - 0.07, ISLAND_TOP - 0.38, 1.12, 0.018), K('cedar'), undefined, { uv: { scale: 2.8, grain: 1 } });
  b.add(stadiumRing(-BELT_R, -COUNTER_INNER - 0.13, -1.31, -1.31 - FLOOR_Y, 0), K('walnut'), undefined, { uv: { scale: 2, grain: 0 } });
  // Outer nosing, slatted fascia (tategoshi), recessed emerald toe kick and a brass foot rail on brackets.
  b.add(stadiumRing(COUNTER_OUTER - 0.14, COUNTER_OUTER + 0.02, -0.2, 0.08, 0.015), K('walnut'), new THREE.Matrix4(), { uv: { scale: 2, grain: 0 } });
  b.add(stadiumRing(COUNTER_OUTER - 0.4, COUNTER_OUTER - 0.22, COUNTER_Y - 0.3, 1.2, 0), K('walnut'), new THREE.Matrix4(), { uv: { scale: 2, grain: 1 }, cast: false });
  b.add(stadiumRing(COUNTER_OUTER - 0.46, COUNTER_OUTER - 0.3, -1.3, -1.3 - FLOOR_Y, 0), K('lacquer'), new THREE.Matrix4(), { cast: false });
  const slatOffset = COUNTER_OUTER - 0.2;
  const slatLen = ringLength(slatOffset);
  const count = Math.round(slatLen / 0.13);
  const batten = kit.own(box(0.072, 1.08, 0.05));
  worldUv(batten, 0.94, 1);
  const fascia = new THREE.InstancedMesh(batten, K('walnut'), count);
  const shade = new THREE.Color();
  const r = rng(39);
  for (let i = 0; i < count; i++) {
    const p = ringAt((i / count) * slatLen, slatOffset);
    fascia.setMatrixAt(i, tf(p.x, COUNTER_Y - 0.86, p.z, 0, Math.atan2(p.nx, p.nz), 0));
    fascia.setColorAt(i, shade.setScalar(0.86 + r() * 0.22));
  }
  fascia.receiveShadow = true;
  scene.add(fascia);
  const railOffset = COUNTER_OUTER + 0.08;
  const railLen = ringLength(railOffset);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 112; i++) {
    const p = ringAt((i / 112) * railLen, railOffset);
    pts.push(new THREE.Vector3(p.x, -1.02, p.z));
  }
  b.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true, 'centripetal'), 160, 0.035, 6, true), K('brass'));
  const brackets = Math.round(railLen / 1.6);
  const railArm = new THREE.CylinderGeometry(0.017, 0.022, 0.30, 8).rotateX(Math.PI / 2);
  const ferrule = new THREE.CylinderGeometry(0.041, 0.041, 0.028, 10).rotateX(Math.PI / 2);
  for (let i = 0; i < brackets; i++) {
    const p = ringAt((i / brackets) * railLen, railOffset - 0.14);
    const yaw = Math.atan2(p.nx, p.nz);
    b.add(railArm, K('brass'), tf(p.x, -1.02, p.z, 0, yaw));
    b.add(ferrule, K('brass'), tf(p.x - 0.148 * p.nx, -1.02, p.z - 0.148 * p.nz, 0, yaw));
  }
  // Belt channel, rails and skirt.
  b.add(stadiumRing(-BELT_W / 2 - 0.1, BELT_W / 2 + 0.1, BELT_Y - 0.06, 0.4, 0), K('steelDark'), new THREE.Matrix4(), { cast: false });
  for (const [a, c] of [[-BELT_W / 2 - 0.14, -BELT_W / 2 - 0.04], [BELT_W / 2 + 0.04, BELT_W / 2 + 0.14]] as const) {
    b.add(stadiumRing(a, c, BELT_Y + 0.1, 0.22, 0.012), K('steel'));
    b.add(stadiumRing(a + 0.01, c - 0.01, BELT_Y + 0.112, 0.012, 0), K('rubber'), new THREE.Matrix4(), { cast: false });
  }
  buildIsland(b, kit);
  b.flush(scene);
}

function buildIsland(b: Batch, kit: RestaurantKit): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const top = ISLAND_TOP;
  // Raised hinoki work counter along the centre line.
  const work = top + 0.12;
  b.add(rbox(5.6, 0.12, 1.0, 0.04), K('hinoki'), tf(0, top + 0.06, 0), { uv: { scale: 2.5, grain: 0 }, cast: true });
  b.add(rbox(5.64, 0.03, 1.04, 0.01), K('lacquerBlack'), tf(0, top + 0.015, 0));
  for (const x of [-2.49, 2.49]) for (const z of [-0.495, 0.495]) b.add(box(0.042, 0.05, 0.021), K('walnut'), tf(x, top + 0.061, z));
  // Cutting board with a salmon block, a yanagiba knife and a wasabi root on a sharkskin grater.
  b.add(rbox(1.15, 0.06, 0.55, 0.012), K('hinoki'), tf(-0.95, work + 0.03, 0.05, 0, 0.04, 0), { uv: { scale: 1.5, grain: 0 } });
  b.add(fishCut(0.46, 0.11, 0.2), K('salmon'), tf(-1.15, work + 0.115, 0.04, 0, 0.1), { uv: { scale: 0.5, grain: 2 } });
  b.add(fishCut(0.3, 0.09, 0.16), K('tuna'), tf(-0.7, work + 0.105, -0.07, 0, -0.15), { uv: { scale: 0.5, grain: 2 } });
  const bladeShape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.48, 0), new THREE.Vector2(0.65, 0.012), new THREE.Vector2(0.73, 0.023), new THREE.Vector2(0.62, 0.041), new THREE.Vector2(0, 0.065)]);
  const blade = new THREE.ExtrudeGeometry(bladeShape, { depth: 0.006, bevelEnabled: false }).rotateX(-Math.PI / 2);
  b.add(blade, K('blade'), tf(-1.055, work + 0.061, 0.262, 0, 0.06, 0));
  b.add(new THREE.CylinderGeometry(0.022, 0.024, 0.28, 8).rotateZ(Math.PI / 2), K('walnut'), tf(-1.22, work + 0.083, 0.25, 0, 0.06, 0), { uv: { scale: 0.66, grain: 0 } });
  b.add(new THREE.CylinderGeometry(0.0245, 0.0245, 0.052, 8).rotateZ(Math.PI / 2), K('lacquerBlack'), tf(-1.071, work + 0.083, 0.243, 0, 0.06, 0));
  b.add(rbox(0.3, 0.02, 0.14, 0.008), K('walnut'), tf(0.62, work + 0.01, 0.3, 0, -0.3, 0));
  b.add(rbox(0.2, 0.012, 0.11, 0.004), K('straw'), tf(0.65, work + 0.026, 0.3, 0, -0.3));
  b.add(new THREE.CapsuleGeometry(0.035, 0.18, 4, 10), K('wasabiRoot'), tf(0.78, work + 0.035, 0.12, 0, 0.6, Math.PI / 2));
  const wasabi = new THREE.IcosahedronGeometry(0.047, 2).scale(1, 0.54, 0.77);
  const paste = wasabi.getAttribute('position');
  for (let i = 0; i < paste.count; i++) {
    const x = paste.getX(i), y = paste.getY(i), z = paste.getZ(i);
    paste.setY(i, Math.max(y, -0.012) + 0.003 * Math.sin(x * 430) * Math.cos(z * 620));
  }
  const paleGreen = new THREE.Color('#cbd898'), herb = new THREE.Color('#92ad63');
  paintGeometry(wasabi, (x, y, z, out) => out.copy(paleGreen).lerp(herb, 0.4 + 0.37 * Math.sin(x * 600 + y * 320) * Math.cos(z * 520)));
  b.add(wasabi, K('stoneware'), tf(0.67, work + 0.04, 0.304));
  buildPrep(b, kit, top);
  // Hangiri rice tub with paddle, tezu water bowl, plate stacks in the dish family colours.
  const tub = lathe([[0, 0], [0.59, 0], [0.631, 0.025], [0.652, 0.058], [0.675, 0.25], [0.682, 0.282], [0.667, 0.3], [0.623, 0.3], [0.603, 0.066], [0, 0.06]], 36);
  const tubUv = tub.getAttribute('uv');
  for (let i = 0; i < tubUv.count; i++) tubUv.setXY(i, tubUv.getY(i) * 0.48, tubUv.getX(i) * 4);
  const tubX = 1.32;
  b.add(tub, K('hinoki'), tf(tubX, work, 0, 0, 0, 0, 0.62, 0.55, 0.62), { cast: true });
  for (const [y, r] of [[0.06, 0.659], [0.133, 0.675]]) b.add(new THREE.TorusGeometry(r, 0.016, 5, 36).rotateX(Math.PI / 2), K('brass'), tf(tubX, work + y, 0, 0, 0, 0, 0.62));
  b.add(new THREE.SphereGeometry(0.605, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.19, 1), K('rice'), tf(tubX, work + 0.142, 0, 0, 0, 0, 0.62));
  const riceGrain = new THREE.IcosahedronGeometry(0.015, 0).scale(0.69, 0.55, 1);
  const random = rng(89);
  for (let i = 0; i < 32; i++) {
    const angle = random() * Math.PI * 2, r = Math.sqrt(random()) * 0.36;
    b.add(riceGrain, K('rice'), tf(tubX + Math.cos(angle) * r, work + 0.143 + Math.sqrt(1 - (r / 0.375) ** 2) * 0.068, Math.sin(angle) * r, 0, angle, 0));
  }
  b.add(rbox(0.146, 0.024, 0.265, 0.011), K('hinoki'), tf(tubX + 0.03, work + 0.213, 0.029, -0.085, 0.52, 0.13), { uv: { scale: 0.55, grain: 2 } });
  b.add(rbox(0.051, 0.024, 0.296, 0.013), K('hinoki'), tf(tubX + 0.133, work + 0.225, 0.208, -0.085, 0.52, 0.13), { uv: { scale: 0.55, grain: 2 } });
  const tezu = lathe([[0, 0], [0.1, 0], [0.16, 0.08], [0.155, 0.085], [0.1, 0.03], [0, 0.025]], 24);
  b.add(tezu, K('celadon'), tf(0.62, work, -0.22));
  // Stacks stay over 0.6 apart and clear of the tub (rim radius 0.42): overlapping stacks would share their plates'
  // top faces and z-fight.
  const plate = lathe([[0, 0.006], [0.193, 0.006], [0.207, 0], [0.223, 0.01], [0.257, 0.016], [0.289, 0.03], [0.3, 0.042], [0.288, 0.047], [0.253, 0.036], [0.205, 0.023], [0, 0.022]], 24);
  const stacks: [number, number, MaterialName][] = [[-2.45, -0.15, 'ivory'], [-1.88, 0.14, 'coral'], [2.04, -0.2, 'emerald'], [2.5, 0.2, 'ochre']];
  for (const [x, z, mat] of stacks) for (let i = 0; i < 4; i++) b.add(plate, K(mat), tf(x, work + i * 0.024, z), { cast: true });
  // Low moribana in a shallow celadon basin (keeps sightlines to far seats clear).
  const basin = lathe([[0, 0], [0.2, 0], [0.26, 0.04], [0.34, 0.08], [0.32, 0.09], [0.24, 0.05], [0, 0.05]], 32);
  b.add(basin, K('celadon'), tf(0.1, work, 0.0));
  ikebana(b, kit, 0.1, work + 0.05, 0, 0.32, 23);
  // Island ends. The left end sits behind the landing headline, so it only holds a low, light hinoki rice chest; the
  // tall torso vase with branches, the iron kettle and cups stand at the right end (behind the landing panel).
  const ohitsu = lathe([[0, 0], [0.3, 0], [0.32, 0.02], [0.32, 0.2], [0.3, 0.22], [0, 0.22]], 32);
  const chestUv = ohitsu.getAttribute('uv');
  for (let i = 0; i < chestUv.count; i++) chestUv.setXY(i, chestUv.getY(i) * 0.48, chestUv.getX(i) * 2.5);
  b.add(ohitsu, K('hinoki'), tf(-4.0, top, 0.05), { cast: true });
  for (const y of [0.05, 0.17]) b.add(new THREE.TorusGeometry(0.322, 0.01, 6, 32).rotateX(Math.PI / 2), K('brass'), tf(-4.0, top + y, 0.05));
  b.add(lathe([[0.309, 0], [0.33, 0.005], [0.33, 0.02], [0.319, 0.028], [0, 0.034]], 32), K('hinoki'), tf(-4.0, top + 0.219, 0.05), { uv: { scale: 1.3, grain: 0 } });
  const lidHandle = rbox(0.17, 0.022, 0.048, 0.009);
  for (const x of [-4.064, -3.936]) b.add(rbox(0.042, 0.024, 0.049, 0.007), K('hinoki'), tf(x, top + 0.261, 0.05));
  b.add(lidHandle, K('hinoki'), tf(-4.0, top + 0.278, 0.05), { uv: { scale: 0.5, grain: 0 } });
  b.add(kit.torsoVase().clone(), K('figure'), tf(4.2, top, 0.0, 0, -0.4, 0, 0.7), { cast: true });
  ikebana(b, kit, 4.2, top + 0.6, 0, 0.62, 29);
  const kettle = lathe([[0, 0], [0.151, 0], [0.169, 0.018], [0.192, 0.023], [0.223, 0.07], [0.246, 0.119], [0.248, 0.157], [0.23, 0.203], [0.197, 0.237], [0.133, 0.263], [0.099, 0.267]], 28);
  const kettleY = top + 0.025;
  b.add(new THREE.TorusGeometry(0.203, 0.016, 8, 28).rotateX(Math.PI / 2), K('iron'), tf(3.5, top + 0.017, 0.35));
  for (const angle of [0, Math.PI / 3, -Math.PI / 3]) b.add(rbox(0.39, 0.018, 0.027, 0.007), K('iron'), tf(3.5, top + 0.02, 0.35, 0, angle));
  b.add(kettle, K('iron'), tf(3.5, kettleY, 0.35), { cast: true });
  const hobnail = new THREE.SphereGeometry(0.01, 6, 4).scale(1, 1, 0.72);
  for (const [row, [height, radius]] of [[0.07, 0.221], [0.102, 0.237], [0.134, 0.245], [0.166, 0.244], [0.198, 0.231]].entries()) {
    for (let i = 0; i < 34; i++) {
      const a = (i + (row % 2) * 0.5) * Math.PI / 17;
      b.add(hobnail, K('iron'), tf(3.5 + radius * Math.sin(a), kettleY + height, 0.35 + radius * Math.cos(a), 0, a));
    }
  }
  const kettleLid = lathe([[0.099, 0], [0.117, 0], [0.115, 0.015], [0.097, 0.023], [0.036, 0.033], [0.026, 0.041], [0.038, 0.057], [0.029, 0.066], [0, 0.07]], 24);
  b.add(kettleLid, K('iron'), tf(3.5, kettleY + 0.267, 0.35));
  b.add(new THREE.TorusGeometry(0.181, 0.013, 6, 23, Math.PI).scale(1, 1.14, 1), K('iron'), tf(3.5, kettleY + 0.221, 0.35));
  const spout = new THREE.CatmullRomCurve3([
    new THREE.Vector3(3.63, kettleY + 0.115, 0.47), new THREE.Vector3(3.734, kettleY + 0.153, 0.53), new THREE.Vector3(3.821, kettleY + 0.246, 0.576),
  ]);
  b.add(taperedTube(spout, 10, 8, 0.048, 0.018), K('iron'));
  const cup = lathe([[0, 0], [0.05, 0], [0.065, 0.02], [0.075, 0.12], [0.07, 0.122], [0.06, 0.03], [0, 0.025]], 20);
  const coaster = lathe([[0, 0], [0.073, 0], [0.091, 0.008], [0.097, 0.018], [0.087, 0.022], [0.063, 0.014], [0, 0.014]], 20);
  for (const [x, z] of [[3.45, -0.38], [3.68, -0.45], [3.9, -0.4]] as const) {
    b.add(coaster, K('inkGlaze'), tf(x, top, z));
    b.add(cup, K(x > 3.6 ? 'celadon' : 'ivory'), tf(x, top + 0.014, z));
  }
  // Neta display cases facing the guests on both long sides.
  const daikon = kit.own(new THREE.MeshStandardMaterial({
    color: '#fffaed', roughness: 0.48, transparent: true, opacity: 0.79, depthWrite: false,
  }));
  netaCase(b, kit, daikon, 0, 1.45, 0);
  netaCase(b, kit, daikon, 0, -1.45, Math.PI);
}

function fishCut(w: number, h: number, d: number): THREE.BufferGeometry {
  const cut = rbox(w, h, d, 0.024);
  const p = cut.getAttribute('position'), normals = cut.getAttribute('normal');
  const normal = new THREE.Vector3();
  const wedge = h * 0.27, rise = d * 0.18, taper = 0.17;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const top = y / h + 0.5;
    const lift = wedge * x / w, width = 1 - taper * (0.5 - x / w);
    p.setXYZ(i, x, y + top * lift, z * width + rise * top);
    normal.fromBufferAttribute(normals, i);
    normal.z /= width;
    normal.y = (normal.y - normal.z * rise / h) / (1 + lift / h);
    normal.x -= (normal.y * top * wedge + normal.z * z * taper) / w;
    normal.normalize();
    normals.setXYZ(i, normal.x, normal.y, normal.z);
  }
  return cut;
}

function shiso(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.15);
  for (const side of [1, -1]) {
    for (let i = 1; i <= 10; i++) {
      const t = side === 1 ? i / 11 : 1 - i / 11;
      shape.lineTo(side * Math.sin(Math.PI * t) ** 0.75 * (i % 2 ? 0.091 : 0.077), t * 0.3 - 0.15);
    }
    shape.lineTo(0, side * 0.15);
  }
  const leaf = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
  const p = leaf.getAttribute('position'), uv = leaf.getAttribute('uv');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    p.setY(i, 0.012 * (z / 0.15) ** 2 + 0.1 * Math.abs(x));
    uv.setXY(i, x / 0.19 + 0.5, z / 0.31 + 0.5);
  }
  leaf.computeVertexNormals();
  return leaf;
}

function buildPrep(b: Batch, kit: RestaurantKit, y: number): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const geta = tf(-0.93, y, 0.795, 0, -0.08);
  const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Matrix4 =>
    geta.clone().multiply(tf(x, y, z, rx, ry, rz));
  const foot = rbox(0.085, 0.042, 0.395, 0.008);
  for (const x of [-0.29, 0.29]) b.add(foot, K('hinoki'), at(x, 0.021, 0), { uv: { scale: 0.65, grain: 2 } });
  b.add(rbox(0.83, 0.039, 0.43, 0.013), K('hinoki'), at(0, 0.061, 0), { uv: { scale: 0.85, grain: 0 } });
  b.add(shiso().scale(1.24, 1, 1.1), K('shiso'), at(0.24, 0.082, -0.021, -0.21, 0.55));
  const sashimi = new THREE.Shape();
  sashimi.moveTo(-0.057, -0.104);
  sashimi.quadraticCurveTo(-0.084, -0.08, -0.076, -0.026);
  sashimi.quadraticCurveTo(-0.075, 0.06, -0.056, 0.109);
  sashimi.quadraticCurveTo(-0.044, 0.128, -0.018, 0.115);
  sashimi.quadraticCurveTo(0.042, 0.101, 0.057, 0.068);
  sashimi.quadraticCurveTo(0.084, 0.003, 0.069, -0.087);
  sashimi.quadraticCurveTo(0.068, -0.125, 0.033, -0.124);
  sashimi.quadraticCurveTo(-0.011, -0.124, -0.057, -0.104);
  const slice = new THREE.ExtrudeGeometry(sashimi, {
    depth: 0.027, bevelThickness: 0.008, bevelSize: 0.009, bevelSegments: 3, curveSegments: 5,
  }).rotateX(-Math.PI / 2).translate(0, -0.0135, 0);
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 0.117;
    b.add(slice, K(i < 3 ? 'salmon' : 'tuna'), at(x, 0.115 + i * 0.002, x * x * 0.85, 0.065, 0.23 - i * 0.13, -0.18), { uv: { scale: 0.31, grain: 2 } });
  }

  // Rolled makisu, with a visible spiral of bamboo ends and two cotton bindings.
  const mat = tf(-0.92, y + 0.08, -0.77, 0, 0.12);
  const rod = new THREE.CylinderGeometry(0.0085, 0.009, 0.49, 7).rotateZ(Math.PI / 2);
  const wrap = new THREE.TorusGeometry(0.064, 0.004, 5, 24).rotateY(Math.PI / 2);
  for (let i = 0; i < 32; i++) {
    const outer = i < 22;
    const angle = i * Math.PI * 2 / (outer ? 22 : 10);
    const r = outer ? 0.055 : 0.029;
    b.add(rod, K('hinoki'), mat.clone().multiply(tf(0, Math.cos(angle) * r, Math.sin(angle) * r)), { uv: { scale: 0.42, grain: 0 } });
  }
  for (const x of [-0.176, 0.176]) b.add(wrap, K('rice'), mat.clone().multiply(tf(x, 0, 0)));

  b.add(rbox(0.48, 0.021, 0.31, 0.012), K('cedar'), tf(-0.28, y + 0.011, -0.78), { uv: { scale: 0.68, grain: 0 } });
  const nori = rbox(0.35, 0.006, 0.21, 0.002);
  const seaweed = new THREE.Color('#253530'), flakes = new THREE.Color('#656849');
  paintGeometry(nori, (x, _y, z, out) => out.copy(seaweed).lerp(flakes, 0.39 + 0.36 * Math.sin(x * 90 + z * 160)));
  for (let i = 0; i < 5; i++) b.add(nori, K('stoneware'), tf(-0.256 - i * 0.012, y + 0.034 + i * 0.007, -0.78 + i * 0.006, 0, -i * 0.047));
  b.add(rbox(0.48, 0.045, 0.021, 0.006), K('lacquerBlack'), tf(-0.28, y + 0.041, -0.93));
  b.add(rbox(0.48, 0.045, 0.021, 0.006), K('lacquerBlack'), tf(-0.28, y + 0.041, -0.63));
  b.add(rbox(0.024, 0.045, 0.286, 0.006), K('lacquerBlack'), tf(-0.507, y + 0.041, -0.78));
  b.add(rbox(0.024, 0.045, 0.286, 0.006), K('lacquerBlack'), tf(-0.053, y + 0.041, -0.78));
  b.add(rbox(0.29, 0.023, 0.32, 0.011), K('lacquerBlack'), tf(-0.439, y + 0.084, -0.79, 0, -0.07));

  for (let i = 0; i < 3; i++) b.add(rbox(0.36 - i * 0.015, 0.025, 0.225, 0.012), K('towel'), tf(0.39 - i * 0.008, y + 0.012 + i * 0.021, 0.78, 0, -0.12));
  const pot = lathe([[0, 0], [0.079, 0], [0.102, 0.027], [0.108, 0.066], [0.088, 0.118], [0.075, 0.119], [0.069, 0.077], [0, 0.068]], 24);
  b.add(pot, K('celadon'), tf(-0.185, y, 0.78));
  b.add(new THREE.CircleGeometry(0.073, 20).rotateX(-Math.PI / 2), K('lacquerBlack'), tf(-0.185, y + 0.086, 0.78));
  const brush = tf(-0.116, y + 0.134, 0.78, 0, -0.44, 0.23);
  b.add(new THREE.CylinderGeometry(0.009, 0.006, 0.228, 7).rotateZ(-Math.PI / 2), K('hinoki'), brush);
  b.add(new THREE.SphereGeometry(0.018, 9, 6).scale(1.9, 0.55, 0.85), K('walnut'), brush.clone().multiply(tf(-0.133, 0, 0)));
}

/** Refrigerated neta case with eight shallow pockets along its crushed-ice bed. */
function netaCase(b: Batch, kit: RestaurantKit, daikon: THREE.Material, x: number, z: number, yaw: number): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const L = 4.3, D = 0.56, H = 0.34, y0 = ISLAND_TOP;
  const frame = tf(x, 0, z, 0, yaw);
  const at = (lx: number, ly: number, lz: number, rx = 0, ry = 0, rz = 0, s = 1): THREE.Matrix4 =>
    frame.clone().multiply(tf(lx, ly, lz, rx, ry, rz, s));
  // Light hinoki base: on phones the landing copy crosses the near case, so it must not read as a dark band.
  b.add(rbox(L, 0.1, D, 0.02), K('hinoki'), at(0, y0 + 0.05, 0), { uv: { scale: 1.5, grain: 0 }, cast: true });
  b.add(rbox(L - 0.08, 0.03, D - 0.1, 0.01), K('ice'), at(0, y0 + 0.11, 0.0), { uv: { scale: 0.8, grain: 0 }, cast: false });
  const rib = rbox(0.022, 0.038, 0.36, 0.008);
  for (let i = 0; i < 7; i++) b.add(rib, K('hinoki'), at(-1.53 + i * 0.5, y0 + 0.131, -0.024), { uv: { scale: 0.76, grain: 2 } });
  const leaf = blade(0.19, 0.44, 0.016, ['#254532', '#477353', '#9ca976']).rotateX(-Math.PI / 2).rotateY(-Math.PI / 2).translate(-0.22, 0, 0);
  const pieces: [number, MaterialName, number, number, number][] = [
    [-1.78, 'salmon', 0.38, 0.1, 0.17], [-1.28, 'tuna', 0.35, 0.09, 0.16], [-0.78, 'hamachi', 0.34, 0.08, 0.15],
    [-0.28, 'whitefish', 0.33, 0.07, 0.15], [0.22, 'tamago', 0.3, 0.1, 0.16],
  ];
  for (const [px, mat, w, h, d] of pieces) {
    b.add(leaf, K('leaf'), at(px, y0 + 0.129, 0.02, 0, px * 0.17, 0));
    const cut = mat === 'tamago' ? rbox(w, h, d, 0.024) : fishCut(w, h, d);
    b.add(cut, K(mat), at(px, y0 + 0.136 + h / 2, 0.045, 0, px * 0.12, 0), { uv: { scale: 0.45, grain: 2 } });
  }
  const herb = shiso().scale(0.69, 1, 0.54);
  for (const px of [-1.85, -0.84, 0.62, 1.54]) b.add(herb, K('shiso'), at(px, y0 + 0.139, -0.103, 0.31, 0.82));
  const strand = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.064, 0.003, -0.017), new THREE.Vector3(-0.034, 0.022, 0.023),
    new THREE.Vector3(0.009, 0.027, -0.022), new THREE.Vector3(0.053, 0.004, -0.015),
  ]), 10, 0.0024, 4);
  const r = rng(Math.round(z * 10 + 50));
  for (const px of [-1.65, -0.66, 0.69, 1.82]) {
    for (let i = 0; i < 16; i++) b.add(strand, daikon, at(
      px + (r() - 0.5) * 0.067, y0 + 0.126 + r() * 0.008, -0.076 + (r() - 0.5) * 0.062, 0, r() * Math.PI, 0, 0.58 + r() * 0.5,
    ));
  }
  const shrimp = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.121, 0.039, -0.016), new THREE.Vector3(-0.072, 0.046, 0.028),
    new THREE.Vector3(0.007, 0.041, 0.035), new THREE.Vector3(0.077, 0.025, 0.011),
    new THREE.Vector3(0.084, 0.018, -0.035),
  ]);
  const ebi = taperedTube(shrimp, 30, 8, 0.036, 0.013);
  const cream = new THREE.Color('#ffe5cf'), pink = new THREE.Color('#e77552');
  const uv = ebi.getAttribute('uv');
  const p = ebi.getAttribute('position');
  const colors = new Float32Array(p.count * 3);
  const color = new THREE.Color(), spine = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const t = uv.getX(i);
    const stripe = THREE.MathUtils.smoothstep(Math.cos(t * Math.PI * 12), -0.28, 0.56);
    shrimp.getPointAt(t, spine);
    const height = THREE.MathUtils.smoothstep(p.getY(i) - spine.y, -0.012, 0.026);
    color.copy(cream).lerp(pink, (stripe * 0.65 + 0.28) * height).toArray(colors, i * 3);
  }
  ebi.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const tail = new THREE.SphereGeometry(1, 8, 5).scale(0.012, 0.006, 0.033);
  paintGeometry(tail, (_x, _y, z, out) => out.copy(pink).lerp(cream, 0.34 + z * 7));
  for (const [px, pz, angle, scale] of [[0.73, 0.104, 0.09, 1], [0.73, -0.025, -0.28, 0.89]]) {
    const pose = at(px, y0 + 0.133, pz, 0, angle, 0, scale);
    b.add(ebi, K('stoneware'), pose);
    for (const side of [-1, 1]) b.add(tail, K('stoneware'), pose.clone().multiply(tf(0.084 + side * 0.011, 0.019, -0.054, 0, side * 0.37)));
    b.add(new THREE.SphereGeometry(0.036, 12, 7).scale(0.83, 1, 1), K('whitefish'), pose.clone().multiply(tf(-0.118, 0.039, -0.011)));
  }
  const trayY = y0 + 0.127;
  b.add(rbox(0.36, 0.032, 0.234, 0.011), K('lacquerRed'), at(1.22, trayY + 0.016, 0.024));
  for (const dz of [-0.103, 0.103]) b.add(rbox(0.36, 0.026, 0.022, 0.006), K('lacquerBlack'), at(1.22, trayY + 0.038, 0.024 + dz));
  for (const dx of [-0.169, 0.169]) b.add(rbox(0.022, 0.026, 0.194, 0.006), K('lacquerBlack'), at(1.22 + dx, trayY + 0.038, 0.024));
  const uni = new THREE.SphereGeometry(1, 14, 8).scale(0.042, 0.025, 0.072);
  const uniSurface = uni.getAttribute('position');
  for (let i = 0; i < uniSurface.count; i++) {
    const x = uniSurface.getX(i), y = uniSurface.getY(i), z = uniSurface.getZ(i);
    const ripple = Math.cos(x * 129 + z * 53) * Math.sin(z * 165);
    uniSurface.setXYZ(i, x * (1 + 0.13 * ripple) + 0.009 * Math.sin(z * 29), y + ripple * 0.004, z);
  }
  uni.computeVertexNormals();
  const honey = new THREE.Color('#efa039'), amber = new THREE.Color('#c75c28');
  paintGeometry(uni, (x, y, z, out) => out.copy(honey).lerp(amber, 0.43 - y * 7 + 0.29 * Math.sin(x * 440 + z * 360)));
  for (let i = 0; i < 4; i++) b.add(uni, K('stoneware'), at(1.107 + i * 0.074, trayY + 0.052, 0.017 + r() * 0.02, 0.1, 0.2 - r() * 0.5));
  const roeY = y0 + 0.125;
  const bowl = lathe([[0, 0], [0.06, 0], [0.1, 0.06], [0.095, 0.065], [0.06, 0.025], [0, 0.02]], 20);
  b.add(bowl, K('ivory'), at(1.72, roeY, 0.02));
  const roeBed = lathe([[0, 0.019], [0.058, 0.019], [0.075, 0.038], [0.073, 0.041], [0.042, 0.048], [0, 0.05]], 16);
  b.add(roeBed, K('ikura'), at(1.72, roeY, 0.02));
  const roe = new THREE.SphereGeometry(0.018, 8, 5);
  for (let i = 0; i < 22; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.07;
    const size = 0.87 + r() * 0.22;
    b.add(roe, K('ikura'), at(1.72 + Math.cos(a) * d, y0 + 0.164 + (1 - d / 0.07) * 0.022, 0.02 + Math.sin(a) * d, 0, 0, 0, size));
  }
  // Glass: sloped front, top and ends; steel frame.
  const glass = K('glass');
  const endDepth = 0.029, endInset = 0.015, paneOverlap = 0.0015;
  const paneWidth = L - 2 * (endInset + endDepth / 2 - paneOverlap);
  const frontH = Math.hypot(H - 0.12, 0.16);
  b.add(new THREE.PlaneGeometry(paneWidth, frontH), glass, at(0, y0 + 0.12 + (H - 0.12) / 2, D / 2 - 0.08 - paneOverlap, -Math.atan2(0.16, H - 0.12), 0, 0), { cast: false, receive: false });
  // Seat the lid just below the rim so it can meet the end caps without sharing their top plane.
  b.add(new THREE.PlaneGeometry(paneWidth, D - 0.2).rotateX(-Math.PI / 2), glass, at(0, y0 + H - paneOverlap, -0.06), { cast: false, receive: false });
  const end = new THREE.Shape([
    new THREE.Vector2(-D / 2, 0), new THREE.Vector2(-D / 2, 0.02),
    new THREE.Vector2(-D / 2 + 0.16, H - 0.1), new THREE.Vector2(D / 2 - 0.04, H - 0.1),
    new THREE.Vector2(D / 2 - 0.04, 0),
  ]);
  const endCap = new THREE.ExtrudeGeometry(end, { depth: endDepth, bevelEnabled: false }).rotateY(Math.PI / 2).translate(-endDepth / 2, 0, 0);
  for (const s of [-1, 1]) b.add(endCap, K('steel'), at(s * (L / 2 - endInset), y0 + 0.1, 0), { uv: { scale: 1.4, grain: 2 } });
  b.add(rbox(L, 0.025, 0.03, 0.008), K('steel'), at(0, y0 + H, D / 2 - 0.16));
  b.add(rbox(L, 0.025, 0.03, 0.008), K('steel'), at(0, y0 + H, -D / 2 + 0.04));
  b.add(rbox(L, 0.03, 0.03, 0.008), K('steel'), at(0, y0 + 0.12, D / 2 - 0.004));
  b.add(rbox(paneWidth, 0.01, 0.014, 0.004), K('steelDark'), at(0, y0 + H - 0.015, D / 2 - 0.179));
  const clip = rbox(0.068, 0.031, 0.044, 0.006);
  for (const sx of [-1, 1]) {
    b.add(clip, K('brass'), at(sx * (L / 2 - 0.045), y0 + H + 0.006, D / 2 - 0.16));
    b.add(clip, K('brass'), at(sx * (L / 2 - 0.045), y0 + H + 0.006, -D / 2 + 0.04));
    b.add(clip, K('steelDark'), at(sx * (L / 2 - 0.045), y0 + 0.128, D / 2 - 0.004));
  }
}

// Seat fittings shared by the own seat and the opponent seat template

/** Kaiten hot-water tap with push lever over a perforated drip tray. Base at y = 0, faces +z. */
export function addHotWaterTap(b: Batch, kit: RestaurantKit, m: THREE.Matrix4): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Matrix4 => m.clone().multiply(tf(x, y, z, rx, ry, rz));
  b.add(rbox(0.2, 0.018, 0.17, 0.006), K('steel'), at(0, 0.009, 0.02));
  b.add(rbox(0.162, 0.006, 0.095, 0.003), K('steelDark'), at(0, 0.02, 0.047), { cast: false });
  const ribs = box(0.12, 0.003, 0.004);
  for (const z of [0.025, 0.041, 0.057, 0.073]) b.add(ribs, K('steel'), at(0, 0.023, z), { cast: false });
  b.add(rbox(0.14, 0.24, 0.103, 0.024), K('steel'), at(0, 0.138, -0.039));
  const spout = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0.228, 0.006), new THREE.Vector3(0, 0.224, 0.052), new THREE.Vector3(0, 0.199, 0.066)]);
  b.add(new THREE.TubeGeometry(spout, 8, 0.013, 8), K('steel'), m);
  b.add(new THREE.CylinderGeometry(0.016, 0.015, 0.019, 10), K('steelDark'), at(0, 0.197, 0.066));
  b.add(rbox(0.059, 0.027, 0.086, 0.01), K('lacquerBlack'), at(0, 0.259, 0.026, -0.28, 0, 0));
  b.add(new THREE.CylinderGeometry(0.017, 0.017, 0.008, 12).rotateX(Math.PI / 2), K('coral'), at(0, 0.164, 0.015));
}

/** Condiment caddy: lidded gari box, soy cruet, matcha tin and toothpick pot on a small hinoki tray. */
export function addCaddy(b: Batch, kit: RestaurantKit, m: THREE.Matrix4): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const at = (x: number, y: number, z: number, ry = 0, s = 1): THREE.Matrix4 => m.clone().multiply(tf(x, y, z, 0, ry, 0, s));
  b.add(rbox(0.46, 0.025, 0.2, 0.008), K('hinoki'), at(0, 0.0125, 0), { uv: { scale: 0.6, grain: 0 } });
  b.add(box(0.435, 0.016, 0.011), K('walnut'), at(0, 0.029, -0.091));
  b.add(rbox(0.13, 0.091, 0.13, 0.012), K('walnut'), at(-0.145, 0.071, 0), { uv: { scale: 0.6, grain: 1 } });
  b.add(rbox(0.14, 0.021, 0.14, 0.008), K('walnut'), at(-0.145, 0.125, 0), { uv: { scale: 0.6, grain: 0 } });
  b.add(lathe([[0, 0], [0.014, 0], [0.01, 0.008], [0.019, 0.015], [0.017, 0.02], [0, 0.022]], 12), K('brass'), at(-0.145, 0.134, 0));
  b.add(lathe([[0, 0], [0.027, 0], [0.039, 0.013], [0.044, 0.035], [0.042, 0.064], [0.027, 0.094], [0.017, 0.104], [0.017, 0.122], [0, 0.122]], 20), K('ivory'), at(-0.026, 0.025, 0.019));
  b.add(lathe([[0, 0], [0.019, 0], [0.022, 0.007], [0.021, 0.012], [0.014, 0.016], [0, 0.016]], 16), K('lacquerRed'), at(-0.026, 0.146, 0.019));
  b.add(rbox(0.031, 0.009, 0.018, 0.004), K('lacquerRed'), at(-0.007, 0.152, 0.019, 0.42));
  b.add(new THREE.CylinderGeometry(0.036, 0.036, 0.1, 16), K('lacquer'), at(0.086, 0.075, -0.037));
  b.add(new THREE.CylinderGeometry(0.039, 0.039, 0.018, 16), K('brass'), at(0.086, 0.131, -0.037));
  b.add(lathe([[0, 0], [0.019, 0], [0.025, 0.012], [0.029, 0.056], [0.021, 0.057], [0.016, 0.02], [0, 0.018]], 16), K('celadon'), at(0.173, 0.025, 0.042));
  const picks = new THREE.CylinderGeometry(0.0009, 0.0017, 0.074, 4);
  for (const [x, z, h] of [[0.166, 0.034, 0.078], [0.176, 0.05, 0.078], [0.181, 0.037, 0.079], [0.167, 0.048, 0.078]]) {
    b.add(picks, K('hinoki'), m.clone().multiply(tf(x, h, z, (z - 0.042) * 17, 0, (0.173 - x) * 17)), { cast: false });
  }
}

/** Rolled oshibori towel on a small woven tray. */
export function addOshibori(b: Batch, kit: RestaurantKit, m: THREE.Matrix4): void {
  b.add(rbox(0.3, 0.018, 0.13, 0.008), kit.mat('straw'), m.clone().multiply(tf(0, 0.009, 0)), { uv: { scale: 0.4, grain: 0 } });
  const roll = lathe([[0, -0.115], [0.025, -0.115], [0.037, -0.109], [0.04, -0.09], [0.038, 0], [0.04, 0.09], [0.037, 0.109], [0.026, 0.115], [0, 0.115]], 22);
  const uv = roll.getAttribute('uv'), positions = roll.getAttribute('position');
  for (let i = 0; i < uv.count; i++) uv.setY(i, positions.getY(i) / 0.23 + 0.5);
  roll.rotateZ(Math.PI / 2).scale(1, 0.86, 1);
  b.add(roll, kit.mat('towel'), m.clone().multiply(tf(0, 0.052, 0)));
}

// Garnish for composed platters

/** Garnish at a point: shiso leaf, a gari (pickled ginger) rose and a lemon wheel. Base at y = 0. */
export function addGarnish(b: Batch, kit: RestaurantKit, m: THREE.Matrix4, seed: number): void {
  const r = rng(seed);
  const leafShape = new THREE.Shape();
  leafShape.moveTo(0, -0.11);
  leafShape.bezierCurveTo(0.09, -0.07, 0.1, 0.05, 0, 0.12);
  leafShape.bezierCurveTo(-0.1, 0.05, -0.09, -0.07, 0, -0.11);
  const leaf = new THREE.ShapeGeometry(leafShape, 10).rotateX(-Math.PI / 2);
  const uv = leaf.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 4 + 0.5, uv.getY(i) * 4 + 0.5);
  const p = leaf.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setY(i, 0.004 + 0.02 * p.getZ(i) ** 2 * 10 + Math.abs(p.getX(i)) * 0.06);
  leaf.computeVertexNormals();
  b.add(leaf, kit.mat('shiso'), m.clone().multiply(tf(0, 0, 0, 0, r() * 6, 0)), { cast: false });
  const petal = new THREE.SphereGeometry(0.05, 12, 6, 0, Math.PI * 1.3, 0, Math.PI / 2).scale(1, 0.55, 1);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const rr = i === 0 ? 0 : 0.025;
    b.add(petal, kit.mat('gari'), m.clone().multiply(tf(0.05 + Math.cos(a) * rr, 0.012, 0.04 + Math.sin(a) * rr, 0, a, 0, i === 0 ? 0.7 : 1)), { cast: false });
  }
  b.add(new THREE.CylinderGeometry(0.06, 0.06, 0.012, 24), kit.mat('lemon'), m.clone().multiply(tf(-0.06, 0.03, -0.03, 0.35, 0, 0.2)));
}

