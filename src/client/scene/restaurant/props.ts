/**
 * Architectural joinery, furniture, plants, lanterns, and decorative props placed around the restaurant.
 */
import * as THREE from 'three';
import {
  Batch, box, canvasTex, FLOOR_Y, FRONT_Z, lathe, mergeParts, paintGeometry, rbox, recomputeLatheNormals, rng,
  smoothstep, tf,
} from './geometry';
import { LANTERN_RIBS, NEKO_SWATCH, nekoRegion, nekoSwatch, woodGrain } from './textures';
import { GLAZE, RestaurantKit, type MaterialName } from './kit';

export function shoji(b: Batch, kit: RestaurantKit, w: number, h: number, m: THREE.Matrix4, sidelight = false): void {
  const at = (x: number, y: number, z = 0): THREE.Matrix4 => m.clone().multiply(tf(x, y, z));
  const rail = h * 0.31, kick = 0.54;
  const paperTop = sidelight ? rail : h / 2;
  b.add(new THREE.PlaneGeometry(w, h / 2 + paperTop), kit.mat('washi'), at(0, (paperTop - h / 2) / 2), { cast: false });
  if (sidelight) {
    const glass = new THREE.PlaneGeometry(w, h / 2 - rail);
    const uv = glass.getAttribute('uv');
    const span = Math.min(1, w / ((h / 2 - rail) * 5));
    const z = m.elements[14] ?? 0;
    const offset = (1 - span) * (0.5 + 0.5 * Math.sin(z * 2.1));
    const reverse = (m.elements[8] ?? 0) > 0;
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i);
      uv.setX(i, offset + span * (reverse ? 1 - u : u));
    }
    b.add(glass, kit.windowNight.material, at(0, (h / 2 + rail) / 2), { cast: false, receive: false });
  }
  const wood = kit.mat('hinoki'), trim = kit.mat('walnut');
  for (const x of [-w / 2, w / 2]) b.add(box(0.07, h, 0.055), wood, at(x, 0, 0.02), { uv: { scale: 2.5, grain: 1 } });
  for (const y of [-h / 2, h / 2]) b.add(box(w + 0.07, 0.075, 0.06), wood, at(0, y, 0.022), { uv: { scale: 2.5, grain: 0 } });
  // Shallow kumiko muntins (wider face than depth) keep their undersides from aliasing into dark dashes across washi.
  for (let i = 1; i < 4; i++) b.add(box(0.032, h - kick, 0.015), wood, at((i / 4 - 0.5) * w, kick / 2, 0.012), { uv: { scale: 2.5, grain: 1 } });
  for (let j = 1; j < 7; j++) {
    const y = -h / 2 + kick + j * (h - kick) / 7;
    b.add(box(w - 0.058, 0.034, 0.014), wood, at(0, y, 0.016), { uv: { scale: 2.5, grain: 0 } });
  }
  if (sidelight) b.add(box(w - 0.058, 0.058, 0.032), wood, at(0, rail, 0.022), { uv: { scale: 2.5, grain: 0 } });
  b.add(box(w - 0.075, kick - 0.05, 0.032), kit.mat('boards'), at(0, -h / 2 + kick / 2 + 0.014, 0.024), { uv: { scale: 2.2, grain: 1 } });
  b.add(box(w - 0.065, 0.055, 0.054), wood, at(0, -h / 2 + kick, 0.026), { uv: { scale: 2.5, grain: 0 } });
  b.add(rbox(0.065, 0.15, 0.028, 0.01), trim, at(w / 2 - 0.11, -h / 2 + kick + 0.1, 0.022));
}

/** Kumiko transom: square grid with asa-no-ha diagonals between two posts. */
export function ranma(b: Batch, kit: RestaurantKit, x0: number, x1: number, y0: number, y1: number, z: number): void {
  const w = x1 - x0, h = y1 - y0;
  const cells = Math.max(2, Math.round(w / 0.42));
  const cw = w / cells;
  const parts: THREE.BufferGeometry[] = [box(w, 0.05, 0.06).translate(0, -h / 2, 0), box(w, 0.05, 0.06).translate(0, h / 2, 0), box(w, 0.02, 0.03).translate(0, 0, -0.005)];
  const diag = Math.hypot(cw / 2, h / 2);
  const ang = Math.atan2(h / 2, cw / 2);
  for (let i = 0; i <= cells; i++) parts.push(box(0.02, h, 0.03).translate(-w / 2 + i * cw, 0, 0));
  for (let i = 0; i < cells; i++) {
    const cx = -w / 2 + (i + 0.5) * cw;
    for (const sy of [-1, 1]) {
      for (const sx of [-1, 1]) {
        parts.push(box(diag, 0.02, 0.02).rotateZ(sx * sy * ang).translate(cx + (sx * cw) / 4, (sy * h) / 4, 0));
      }
    }
  }
  const merged = mergeParts(parts);
  if (merged) b.add(merged, kit.mat('walnut'), tf((x0 + x1) / 2, (y0 + y1) / 2, z), { uv: { scale: 2, grain: 0 } });
}

const PLANT_UP = new THREE.Vector3(0, 1, 0);

/** Tapered stem measured from the point where it branches. */
function stem(b: Batch, mat: THREE.Material, a: THREE.Vector3, tip: THREE.Vector3, baseR: number, tipR: number): void {
  const delta = tip.clone().sub(a);
  const length = delta.length();
  const turn = new THREE.Quaternion().setFromUnitVectors(PLANT_UP, delta.clone().divideScalar(length));
  const m = new THREE.Matrix4().makeRotationFromQuaternion(turn).setPosition(a.clone().addScaledVector(delta, 0.5));
  b.add(new THREE.CylinderGeometry(tipR, baseR, length, 6, 1, true), mat, m);
}

export function taperedTube(curve: THREE.Curve<THREE.Vector3>, segments: number, radialSegments: number, baseRadius: number, tipRadius: number): THREE.BufferGeometry {
  const geometry = new THREE.TubeGeometry(curve, segments, baseRadius, radialSegments, false);
  const positions = geometry.getAttribute('position');
  const stride = radialSegments + 1;
  const center = new THREE.Vector3(), vertex = new THREE.Vector3();
  for (let row = 0; row <= segments; row++) {
    const fraction = row / segments;
    curve.getPointAt(fraction, center);
    const taper = THREE.MathUtils.lerp(1, tipRadius / baseRadius, fraction);
    for (let col = 0; col <= radialSegments; col++) {
      const index = row * stride + col;
      vertex.fromBufferAttribute(positions, index).lerp(center, 1 - taper);
      positions.setXYZ(index, vertex.x, vertex.y, vertex.z);
    }
  }
  const normals = geometry.getAttribute('normal');
  const along = new THREE.Vector3(), around = new THREE.Vector3();
  for (let row = 0; row <= segments; row++) {
    const before = Math.max(0, row - 1) * stride, after = Math.min(segments, row + 1) * stride;
    for (let col = 0; col < stride; col++) {
      const index = row * stride + col;
      along.fromBufferAttribute(positions, after + col).sub(vertex.fromBufferAttribute(positions, before + col));
      around.fromBufferAttribute(normals, index).crossVectors(geometry.tangents[row], around).cross(along).normalize();
      normals.setXYZ(index, around.x, around.y, around.z);
    }
  }
  return geometry;
}

/** Thin folded blade with a raised midrib; shared by the bamboo fans and the kitchen's haran leaves. */
export function blade(width: number, length: number, bend: number, colors: [string, string, string]): THREE.BufferGeometry {
  const positions = [0, 0, 0];
  const index: number[] = [0, 2, 1, 0, 3, 2];
  for (const [i, t] of [0.19, 0.43, 0.68, 0.88].entries()) {
    const r = Math.sin(Math.PI * t) ** 0.76 * width * (0.65 - 0.21 * t);
    const y = t * length, z = bend * t * t;
    positions.push(-r, y, z, 0, y + 0.006 * length, z + r * 0.25, r, y, z - r * 0.12);
    if (i === 0) continue;
    const a = 1 + (i - 1) * 3;
    for (let j = 0; j < 2; j++) index.push(a + j, a + j + 1, a + j + 3, a + j + 1, a + j + 4, a + j + 3);
  }
  const tip = positions.length / 3;
  positions.push(0, length, bend);
  index.push(tip - 3, tip - 2, tip, tip - 2, tip - 1, tip);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const [base, edge, vein] = colors.map((color) => new THREE.Color(color));
  paintGeometry(g, (x, y, _z, out) => {
    out.copy(base).lerp(edge, Math.min(1, y / length));
    if (x === 0) out.lerp(vein, Math.sin(Math.PI * y / length) * 0.28);
    if (x < 0) out.multiplyScalar(0.9);
  });
  return g;
}


/**
 * Beckoning cat (maneki-neko) in painted ceramic, facing the room on a red cushion: calico patches, gold-eyed face,
 * ears, bib, collar and bell, a koban held to its chest and a curled tail. Its raised right paw is a separate mesh on
 * a shoulder pivot, returned for the scene to swing.
 */
export function manekiNeko(scene: THREE.Scene, b: Batch, kit: RestaurantKit, x: number, y: number, z: number): THREE.Object3D {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const glaze = K('neko');
  const at = (lx: number, ly: number, lz: number, sx = 1, sy = sx, sz = sx, rx = 0, rz = 0): THREE.Matrix4 => tf(x + lx, y + ly, z + lz, rx, 0, rz, sx, sy, sz);
  const ball = (name: keyof typeof NEKO_SWATCH): THREE.BufferGeometry => nekoSwatch(new THREE.SphereGeometry(1, 16, 12), name);
  // Cushion with gold tassels.
  b.add(rbox(0.62, 0.07, 0.56, 0.03), K('lacquerRed'), at(0, 0.035, 0));
  const tassel = new THREE.ConeGeometry(0.022, 0.07, 8).translate(0, -0.035, 0);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.add(new THREE.SphereGeometry(0.018, 8, 6), K('brass'), at(sx * 0.3, 0.05, sz * 0.27));
      b.add(tassel, K('brass'), at(sx * 0.31, 0.04, sz * 0.28));
    }
  }
  // Body, haunches, front feet and the koban arm.
  const body = lathe([[0, 0.07], [0.17, 0.07], [0.2, 0.1], [0.21, 0.16], [0.2, 0.24], [0.17, 0.32], [0.13, 0.38], [0.1, 0.42], [0, 0.43]], 32);
  b.add(nekoRegion(body, 0, 0, 0.5, 0.5), glaze, at(0, 0, 0, 1, 1, 0.85));
  const white = ball('white');
  // Claw marks are a few pixels at most: a coarse sphere does.
  const claw = nekoSwatch(new THREE.SphereGeometry(1, 6, 4), 'black');
  for (const s of [-1, 1]) {
    b.add(white, glaze, at(s * 0.14, 0.14, 0.03, 0.085, 0.08, 0.13));
    b.add(white, glaze, at(s * 0.075, 0.1, -0.14, 0.055, 0.04, 0.075));
    for (const t of [-1, 0, 1]) b.add(claw, glaze, at(s * 0.075 + t * 0.018, 0.115, -0.208 + Math.abs(t) * 0.006, 0.003, 0.012, 0.004));
  }
  b.add(white, glaze, at(0.13, 0.36, -0.03, 0.065));
  b.add(white, glaze, at(-0.13, 0.27, -0.1, 0.05, 0.095, 0.055, 0.4, 0.35));
  b.add(white, glaze, at(-0.085, 0.2, -0.165, 0.05, 0.045, 0.045));
  const koban = tf(x, y + 0.215, z - 0.17, -0.12);
  b.add(new THREE.CylinderGeometry(1, 1, 1, 28).rotateX(Math.PI / 2), K('brass'), koban.clone().scale(new THREE.Vector3(0.068, 0.095, 0.022)));
  b.add(nekoRegion(new THREE.CircleGeometry(1, 28), 0.75, 0, 0.25, 0.5), glaze, koban.clone().multiply(tf(0, 0, -0.0125, 0, Math.PI, 0, 0.062, 0.088, 1)));
  // Collar, bell with its slot, ring and bow.
  b.add(nekoSwatch(new THREE.TorusGeometry(0.135, 0.02, 8, 32), 'red').rotateX(Math.PI / 2), glaze, at(0, 0.385, 0, 1, 1, 0.85));
  b.add(new THREE.SphereGeometry(0.042, 16, 12), K('brass'), at(0, 0.35, -0.135));
  b.add(nekoSwatch(box(0.05, 0.007, 0.01), 'black'), glaze, at(0, 0.335, -0.174, 1, 1, 1, -0.45));
  b.add(new THREE.TorusGeometry(0.012, 0.004, 6, 12), K('brass'), at(0, 0.395, -0.128));
  for (const s of [-1, 1]) b.add(ball('red'), glaze, at(s * 0.03, 0.388, -0.13, 0.026, 0.014, 0.01, 0, s * 0.4));
  // Head with ears and nose.
  const head = nekoRegion(new THREE.SphereGeometry(1, 28, 18), 0, 0.5, 1, 0.5);
  b.add(head, glaze, at(0, 0.53, -0.01, 0.2, 0.17, 0.17));
  const ear = nekoSwatch(new THREE.ConeGeometry(0.07, 0.13, 16), 'white');
  const inner = nekoSwatch(new THREE.ConeGeometry(0.048, 0.09, 16), 'pink');
  for (const s of [-1, 1]) {
    b.add(ear, glaze, at(s * 0.12, 0.67, -0.01, 1, 1, 0.55, 0, -s * 0.38));
    b.add(inner, glaze, at(s * 0.117, 0.658, -0.037, 1, 1, 0.35, 0, -s * 0.38));
  }
  b.add(ball('pink'), glaze, at(0, 0.513, -0.176, 0.02, 0.013, 0.011));
  // Tail curled round the left haunch, black tipped.
  const tail = new THREE.CatmullRomCurve3([[-0.02, 0.1, 0.19], [-0.17, 0.1, 0.16], [-0.25, 0.11, 0.05], [-0.25, 0.13, -0.05]].map(([a, bb, c]) => new THREE.Vector3(x + a, y + bb, z + c)));
  b.add(nekoSwatch(new THREE.TubeGeometry(tail, 20, 0.03, 8), 'orange'), glaze);
  const tip = tail.getPointAt(1);
  b.add(ball('black'), glaze, tf(tip.x, tip.y, tip.z, 0, 0, 0, 0.032));
  // Raised right paw (the cat's right is +x): upper arm and padded paw on a shoulder pivot, swung about x.
  const lean = 0.35;
  const upper = nekoSwatch(new THREE.CapsuleGeometry(0.05, 0.13, 4, 12), 'white').rotateZ(-lean).translate(Math.sin(lean) * 0.1, Math.cos(lean) * 0.1, -0.01);
  const paw = nekoRegion(new THREE.SphereGeometry(0.068, 20, 14), 0.5, 0, 0.25, 0.5).scale(1, 0.92, 0.8).rotateZ(-0.15).translate(Math.sin(lean) * 0.21, Math.cos(lean) * 0.21, -0.03);
  const arm = mergeParts([upper, paw]);
  const pivot = new THREE.Group();
  pivot.position.set(x + 0.15, y + 0.38, z - 0.03);
  if (arm) pivot.add(new THREE.Mesh(kit.own(arm), glaze));
  scene.add(pivot);
  return pivot;
}

/** Ceramic umbrella stand with three closed wagasa. */
export function umbrellaStand(b: Batch, kit: RestaurantKit, x: number, z: number): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  b.add(lathe([[0, 0], [0.28, 0], [0.3, 0.04], [0.3, 0.9], [0.32, 0.93], [0.27, 0.95], [0.25, 0.9], [0.25, 0.1], [0, 0.1]], 20), K('inkGlaze'), tf(x, FLOOR_Y, z));
  const canopy = new THREE.CylinderGeometry(0.1, 0.025, 1.2, 10).translate(0, 0.6, 0);
  const cap = new THREE.CylinderGeometry(0.06, 0.105, 0.05, 10).translate(0, 1.22, 0);
  const handle = new THREE.CylinderGeometry(0.016, 0.016, 0.4, 6).translate(0, 1.44, 0);
  for (const [dx, dz, rx, rz, mat] of [[0.08, 0.02, 0.06, -0.12, 'coral'], [-0.09, 0.04, 0.08, 0.1, 'emerald'], [0, -0.09, -0.12, 0.02, 'ochre']] as const) {
    const m = tf(x + dx, FLOOR_Y + 0.35, z + dz, rx, 0, rz);
    b.add(canopy, K(mat), m);
    b.add(cap, K('lacquerBlack'), m);
    b.add(handle, K('hinoki'), m);
  }
}

/** Hinoki waiting bench with two seigaiha cushions. */
export function bench(b: Batch, kit: RestaurantKit, x: number, z: number): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const apron = box(2.9, 0.112, 0.07), leg = furnitureLeg(0.83, 0.12), cushion = rbox(1.02, 0.14, 0.72, 0.064);
  b.add(rbox(3.4, 0.1, 0.8, 0.035), K('hinoki'), tf(x, FLOOR_Y + 0.88, z), { uv: { scale: 2, grain: 0 } });
  for (const sz of [-1, 1]) {
    b.add(apron, K('walnut'), tf(x, FLOOR_Y + 0.773, z + sz * 0.27), { uv: { scale: 1.5, grain: 0 } });
    for (const sx of [-1, 1]) b.add(leg, K('walnut'), tf(x + sx * 1.43, FLOOR_Y + 0.415, z + sz * 0.27), { uv: { scale: 1.5, grain: 1 } });
  }
  for (const s of [-1, 1]) b.add(box(0.09, 0.08, 0.56), K('walnut'), tf(x + s * 1.43, FLOOR_Y + 0.37, z), { uv: { scale: 1.5, grain: 2 } });
  b.add(rbox(2.87, 0.075, 0.075, 0.012), K('cedar'), tf(x, FLOOR_Y + 0.37, z), { uv: { scale: 2, grain: 0 } });
  for (const dx of [-0.8, 0.8]) b.add(cushion, K('cushion'), tf(x + dx, FLOOR_Y + 0.988, z - 0.02, 0, dx * 0.04), { uv: { scale: 0.88, grain: 0 } });
}

export function furnitureLeg(height: number, width: number, backSweep = 0): THREE.BufferGeometry {
  const g = rbox(width, height, width, 0.018);
  const p = g.getAttribute('position'), normals = g.getAttribute('normal');
  const normal = new THREE.Vector3();
  const taperRate = 0.31 / height, sweepRate = backSweep / height;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), t = y / height + 0.5;
    const taper = 0.69 + 0.31 * t;
    p.setXYZ(i, x * taper, y, z * taper + backSweep * t);
    // Keep the rounded normals aligned with the tapered, leaning faces.
    normal.fromBufferAttribute(normals, i);
    normal.y = normal.y * taper - normal.x * x * taperRate - normal.z * (z * taperRate + sweepRate);
    normal.normalize();
    normals.setXYZ(i, normal.x, normal.y, normal.z);
  }
  return g;
}

export function diningFurniture() {
  const trayHeight = 0.035;
  return {
    chairSeat: rbox(0.81, 0.082, 0.77, 0.032),
    chairCushion: rbox(0.724, 0.1, 0.663, 0.044),
    chairFrontLeg: furnitureLeg(0.85, 0.086),
    chairBackLeg: furnitureLeg(1.7, 0.091, 0.12),
    chairBack: rbox(0.766, 0.23, 0.095, 0.032).rotateX(-0.12),
    chairBrace: rbox(0.055, 0.065, 0.65, 0.012),
    tableLeg: furnitureLeg(1.34, 0.127),
    cup: lathe([[0, 0], [0.063, 0], [0.076, 0.014], [0.078, 0.033], [0.088, 0.145], [0.085, 0.155], [0.079, 0.156], [0.07, 0.04], [0, 0.031]], 16),
    plate: lathe([[0, 0.005], [0.127, 0.005], [0.137, 0], [0.146, 0.012], [0.183, 0.021], [0.211, 0.041], [0.21, 0.048], [0.194, 0.048], [0.153, 0.025], [0, 0.023]], 20),
    chopsticks: new THREE.CylinderGeometry(0.006, 0.01, 0.31, 5).rotateZ(Math.PI / 2),
    rest: rbox(0.044, 0.023, 0.07, 0.009),
    tray: rbox(0.46, trayHeight, 0.23, 0.013), trayHeight,
    server: lathe([[0, 0], [0.061, 0], [0.068, 0.041], [0.064, 0.081], [0.044, 0.121],
      [0.036, 0.144], [0.031, 0.154], [0, 0.154]], 16),
  };
}

type DiningFurniture = ReturnType<typeof diningFurniture>;

/** Walnut dining chair facing local -z. */
function chair(b: Batch, kit: RestaurantKit, parts: DiningFurniture, x: number, z: number, yaw: number): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const base = tf(x, FLOOR_Y, z, 0, yaw);
  const at = (lx: number, ly: number, lz: number): THREE.Matrix4 => base.clone().multiply(tf(lx, ly, lz));
  const seat = 0.932;
  b.add(parts.chairSeat, K('walnut'), at(0, seat - 0.041, 0), { uv: { scale: 1.5, grain: 0 } });
  b.add(parts.chairCushion, K('cushion'), at(0, seat + 0.048, -0.029), { uv: { scale: 0.75, grain: 0 } });
  for (const sx of [-1, 1]) {
    b.add(parts.chairFrontLeg, K('walnut'), at(sx * 0.328, 0.425, -0.311), { uv: { scale: 1.5, grain: 1 } });
    b.add(parts.chairBackLeg, K('walnut'), at(sx * 0.328, 0.85, 0.305), { uv: { scale: 1.5, grain: 1 } });
    b.add(parts.chairBrace, K('cedar'), at(sx * 0.328, 0.55, 0), { uv: { scale: 1.5, grain: 2 } });
  }
  b.add(parts.chairBack, K('walnut'), at(0, 1.598, 0.387), { uv: { scale: 1.5, grain: 0 } });
}

/** Hinoki table with a place setting at each chair. */
export function diningTable(b: Batch, kit: RestaurantKit, parts: DiningFurniture, x: number, z: number, cols: 1 | 2): number {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const top = FLOOR_Y + 1.45, w = cols === 2 ? 2.5 : 1.5, lx = w / 2 - 0.16, lz = 0.535;
  b.add(rbox(w, 0.102, 1.4, 0.04), K('hinoki'), tf(x, top - 0.051, z), { uv: { scale: 2, grain: 0 } });
  b.add(rbox(w - 0.098, 0.036, 1.3, 0.015), K('walnut'), tf(x, top - 0.117, z), { uv: { scale: 2, grain: 0 } });
  const longApron = box(2 * lx, 0.103, 0.08), shortApron = box(0.08, 0.103, 2 * lz - 0.12);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) b.add(parts.tableLeg, K('walnut'), tf(x + sx * lx, FLOOR_Y + 0.67, z + sz * lz), { uv: { scale: 1.5, grain: 1 } });
    b.add(shortApron, K('walnut'), tf(x + sx * lx, top - 0.176, z), { uv: { scale: 2, grain: 2 } });
    b.add(longApron, K('cedar'), tf(x, top - 0.176, z + sx * lz), { uv: { scale: 2, grain: 0 } });
  }
  for (const dx of cols === 2 ? [-0.59, 0.59] : [0]) {
    for (const s of [-1, 1]) {
      chair(b, kit, parts, x + dx, z + s * 1.11, s > 0 ? 0 : Math.PI);
      b.add(parts.plate, K(s > 0 ? 'ivory' : 'emerald'), tf(x + dx, top, z + s * 0.317));
      b.add(parts.cup, K('celadon'), tf(x + dx + s * 0.29, top, z + s * 0.18));
      b.add(parts.rest, K('celadon'), tf(x + dx + s * 0.084, top + 0.011, z + s * 0.586));
      for (const dz of [0.573, 0.599]) b.add(parts.chopsticks, K('walnut'), tf(x + dx, top + 0.027, z + s * dz, 0, s > 0 ? 0 : Math.PI));
    }
  }
  const trayY = top + parts.trayHeight / 2;
  b.add(parts.tray, K('lacquerBlack'), tf(x, trayY, z));
  b.add(parts.server, K('inkGlaze'), tf(x, trayY + parts.trayHeight / 2 - 0.001, z));
  return top;
}


function pineShoot(r: () => number): THREE.BufferGeometry {
  const positions: number[] = [], indices: number[] = [];
  for (let i = 0; i < 18; i++) {
    const a = i * Math.PI * 2 / 7 + r() * 0.58;
    const dx = Math.cos(a), dz = Math.sin(a);
    const y = i * 0.0052;
    const reach = 0.088 + r() * 0.11;
    const rise = 0.022 + r() * 0.088;
    const width = 0.009 + r() * 0.0085;
    const x = reach * dx * 0.36, z = reach * dz * 0.36, shoulder = y + rise * 0.42;
    const base = positions.length / 3;
    positions.push(
      0, y, 0,
      x - width * dz, shoulder, z + width * dx,
      x, shoulder + width * 0.64, z,
      x + width * dz, shoulder, z - width * dx,
      reach * dx, y + rise, reach * dz,
    );
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3,
      base + 1, base + 4, base + 2, base + 2, base + 4, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  const shade = new THREE.Color('#527e56'), tips = new THREE.Color('#a3c57d');
  paintGeometry(g, (x, y, z, out) => {
    const light = Math.hypot(x, z) / 0.22 + y * 1.08;
    out.copy(shade).lerp(tips, smoothstep(0.03, 0.96, light));
  });
  return g;
}

/** Cloud-pruned pine in an emerald pot. */
export function niwaki(b: Batch, kit: RestaurantKit, x: number, z: number, seed: number): void {
  const r = rng(seed);
  const pot = lathe([[0, 0.014], [0.273, 0.014], [0.287, 0], [0.314, 0], [0.332, 0.026], [0.332, 0.071],
    [0.35, 0.087], [0.386, 0.163], [0.419, 0.442], [0.414, 0.556], [0.421, 0.594], [0.448, 0.612],
    [0.451, 0.649], [0.433, 0.674], [0.394, 0.677], [0.377, 0.65], [0.361, 0.586], [0.302, 0.095], [0, 0.091]], 32);
  paintGeometry(pot, (px, y, pz, out) => {
    const glaze = y + 0.022 * Math.sin(Math.atan2(px, pz) * 7 + 9 * y);
    out.copy(GLAZE.emeraldPool).lerp(GLAZE.emerald, smoothstep(0.08, 0.54, glaze));
    out.lerp(GLAZE.celadon, 0.65 * smoothstep(0.558, 0.678, glaze));
    out.lerp(GLAZE.ochre, 1 - smoothstep(0.042, 0.083, y));
  });
  b.add(pot, kit.mat('stoneware'), tf(x, FLOOR_Y, z));
  const soil = new THREE.CircleGeometry(0.378, 28).rotateX(-Math.PI / 2);
  const loam = new THREE.Color('#63513a'), moss = new THREE.Color('#79814f');
  paintGeometry(soil, (px, _y, pz, out) =>
    out.copy(loam).lerp(moss, 0.36 + 0.26 * Math.sin(px * 27 + pz * 21)));
  const ground = kit.mat('stone');
  b.add(soil, ground, tf(x, FLOOR_Y + 0.626, z));
  const grit = new THREE.IcosahedronGeometry(1, 0);
  paintGeometry(grit, (_x, y, _z, out) => out.copy(loam).lerp(moss, (y + 1) * 0.43));
  for (let i = 0; i < 24; i++) {
    const a = r() * Math.PI * 2, radius = 0.115 + Math.sqrt(r()) * 0.211, size = 0.012 + r() * 0.031;
    b.add(grit, ground, tf(x + radius * Math.cos(a), FLOOR_Y + 0.628, z + radius * Math.sin(a),
      0, a, 0, size, size * 0.38, size * 0.73));
  }

  const point = (dx: number, height: number, dz: number): THREE.Vector3 => new THREE.Vector3(x + dx, FLOOR_Y + height, z + dz);
  const trunk = new THREE.CatmullRomCurve3([point(0, 0.59, 0), point(0.12, 0.94, -0.047), point(0.059, 1.22, -0.106),
    point(-0.24, 1.58, -0.012), point(-0.16, 1.91, 0.06), point(0.13, 2.22, 0.06), point(0.19, 2.51, -0.042)]);
  const grain = kit.own(canvasTex(256, 128, woodGrain('#76523a', '#281e16', '#b18a5f', seed)));
  const bark = kit.own(new THREE.MeshStandardMaterial({ map: grain, bumpMap: grain, bumpScale: 0.018, roughness: 0.93 }));
  b.add(taperedTube(trunk, 21, 10, 0.118, 0.019), bark);
  for (const a of [-2.45, -0.72, 0.46, 2.62]) {
    const dx = Math.cos(a), dz = Math.sin(a);
    const root = new THREE.CatmullRomCurve3([trunk.getPointAt(0.10), point(dx * 0.12, 0.68, dz * 0.12), point(dx * 0.29, 0.623, dz * 0.29)]);
    b.add(taperedTube(root, 5, 6, 0.051, 0.012), bark);
  }

  const twig = kit.mat('branch'), leaf = kit.mat('leaf'), shoot = pineShoot(r);
  for (const [t, dx, height, dz, spread] of [
    [0.22, -0.73, 1.02, -0.23, 0.36],
    [0.39, 0.72, 1.40, -0.08, 0.34],
    [0.56, -0.56, 1.66, 0.31, 0.24],
    [0.70, -0.47, 1.94, -0.24, 0.29],
    [0.83, 0.53, 2.19, 0.15, 0.26],
    [0.96, 0.12, 2.50, -0.13, 0.30],
  ]) {
    const start = trunk.getPointAt(t), end = point(dx, height, dz);
    const elbow = start.clone().lerp(end, 0.55);
    elbow.y -= 0.085;
    elbow.z += 0.065;
    const branch = new THREE.CatmullRomCurve3([start, elbow, end]);
    b.add(taperedTube(branch, 8, 7, 0.062 - t * 0.045, 0.012), bark);
    for (const [count, radius, elevation] of [[5, 0.23, 0.13], [7, 0.58, 0.067], [8, 0.93, 0.012]]) {
      const phase = r() * Math.PI * 2;
      for (let i = 0; i < count; i++) {
        const a = phase + i * Math.PI * 2 / count + r() * 0.32;
        const reach = spread * radius * (0.84 + r() * 0.28);
        const cx = Math.cos(a), cz = Math.sin(a);
        const bud = end.clone().add(new THREE.Vector3(cx * reach, elevation + (r() - 0.5) * 0.085, cz * reach * 0.73));
        stem(b, twig, branch.getPointAt(0.66 + r() * 0.32), bud, 0.008, 0.0026);
        const size = 0.81 + r() * 0.34;
        b.add(shoot, leaf, tf(bud.x, bud.y, bud.z, cz * 0.46, a, cx * -0.46, size));
      }
    }
  }
}

/** A rail of hanging menu tags between x0 and x1 on the front wall, the top at `y`; `seed` picks which tags. */
export function menuTags(b: Batch, kit: RestaurantKit, x0: number, x1: number, y: number, seed: number): void {
  const n = Math.floor((x1 - x0) / 0.4);
  const r = rng(191 + seed);
  b.add(rbox(x1 - x0 + 0.2, 0.08, 0.08, 0.02), kit.mat('walnut'), tf((x0 + x1) / 2, y + 0.06, FRONT_Z - 0.08), { uv: { scale: 2, grain: 0 } });
  for (let i = 0; i < n; i++) {
    const col = (i + seed) % 8;
    const g = new THREE.PlaneGeometry(0.3, 1.0).translate(0, -0.5, 0);
    const uv = g.getAttribute('uv');
    for (let k = 0; k < uv.count; k++) uv.setX(k, (col + uv.getX(k)) / 8);
    const x = x1 - 0.2 - (i * (x1 - x0 - 0.4)) / Math.max(1, n - 1);
    b.add(g, kit.mat('fuda'), tf(x, y + 0.02, FRONT_Z - 0.05 - (i % 2) * 0.004, 0, Math.PI, (r() - 0.5) * 0.04));
  }
}

interface ChochinParts {
  body: THREE.BufferGeometry;
  cap: THREE.BufferGeometry;
  cord: THREE.BufferGeometry;
  tassel: THREE.BufferGeometry;
}

export function chochinParts(): ChochinParts {
  const rows = LANTERN_RIBS * 3;
  const profile: THREE.Vector2[] = [];
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const belly = 0.482 * Math.sin(Math.PI * (0.08 + t * 0.84)) ** 0.68;
    const fold = 0.0075 * (1 + Math.cos(Math.PI * 2 * LANTERN_RIBS * t));
    profile.push(new THREE.Vector2(belly - fold, -0.6 + t * 1.2));
  }
  const body = new THREE.LatheGeometry(profile, 24).rotateY(-Math.PI / 2);
  const cap = lathe([[0, 0], [0.198, 0], [0.227, 0.014], [0.234, 0.022], [0.234, 0.038], [0.227, 0.046],
    [0.216, 0.054], [0.216, 0.083], [0.206, 0.092], [0.177, 0.104], [0.074, 0.108], [0.055, 0.117],
    [0.038, 0.139], [0, 0.139]], 16);
  const cord = new THREE.CylinderGeometry(0.008, 0.008, 1, 4).translate(0, 0.5, 0);
  const lacquer = new THREE.Color('#2b1815'), gilt = new THREE.Color('#d4a158');
  paintGeometry(cap, (_x, y, _z, out) => {
    const band = smoothstep(0.013, 0.021, y) * (1 - smoothstep(0.039, 0.047, y));
    out.copy(lacquer).lerp(gilt, band);
  });
  paintGeometry(cord, (_x, _y, _z, out) => out.copy(lacquer));

  const tassel = lathe([[0, 0], [0.047, 0], [0.05, 0.008], [0.043, 0.033], [0.035, 0.076], [0.026, 0.136],
    [0.025, 0.16], [0.031, 0.168], [0.03, 0.186], [0.021, 0.198], [0.014, 0.22], [0.013, 0.265], [0, 0.265]], 14);
  const strands = tassel.getAttribute('position');
  for (let i = 0; i < strands.count; i++) {
    const x = strands.getX(i), y = strands.getY(i), z = strands.getZ(i);
    const flutes = 0.14 * (1 - smoothstep(0.08, 0.16, y));
    const r = 1 - flutes * (1 - Math.cos(8 * Math.atan2(x, z)));
    strands.setXYZ(i, x * r, y, z * r);
  }
  recomputeLatheNormals(tassel);
  return { body, cap, cord, tassel };
}

export function bamboo(b: Batch, kit: RestaurantKit, x: number, z: number): void {
  const K = (n: MaterialName): THREE.Material => kit.mat(n);
  const r = rng(Math.round(x * 13 + z * 7) >>> 0);
  const inward = x < 0 ? 1 : -1;
  const soilY = FLOOR_Y + 0.87;
  const pot = lathe([[0, 0], [0.48, 0], [0.51, 0.025], [0.518, 0.085], [0.543, 0.12], [0.586, 0.36], [0.612, 0.69], [0.637, 0.856], [0.65, 0.883], [0.645, 0.91], [0.602, 0.919], [0.58, 0.885], [0.57, 0.80], [0, 0.80]], 32);
  paintGeometry(pot, (px, py, pz, out) => {
    const streak = Math.sin(Math.atan2(pz, px) * 15 + 6 * py) * 0.05;
    const run = 0.72 + 0.024 * Math.sin(px * 19 - pz * 7);
    out.copy(GLAZE.emeraldPool).lerp(GLAZE.emerald, smoothstep(0.17, run, py) + streak);
    out.lerp(GLAZE.celadon, smoothstep(run, 0.917, py) * 0.46);
    out.lerp(GLAZE.ochre, 1 - smoothstep(0.085, 0.123, py));
  });
  b.add(pot, K('figure'), tf(x, FLOOR_Y, z, 0, 0, 0, 1.27, 1, 1));
  const soil = new THREE.CircleGeometry(0.594, 24).rotateX(-Math.PI / 2);
  const loam = new THREE.Color('#584839');
  paintGeometry(soil, (px, _py, pz, out) => out.copy(loam).multiplyScalar(0.88 + 0.12 * Math.sin(px * 65 + pz * 52)));
  b.add(soil, K('stone'), tf(x, soilY, z, 0, 0, 0, 1.27, 1, 1));
  const pebble = new THREE.IcosahedronGeometry(1, 0);
  for (let i = 0; i < 21; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.48, s = 0.029 + r() * 0.042;
    b.add(pebble, K('stone'), tf(x + Math.cos(a) * d * 1.27, soilY, z + Math.sin(a) * d, 0.16, a, 0.13, s, s * 0.58, s * 0.83));
  }

  const leaf = blade(0.108, 0.59, -0.14, ['#355d30', '#638d44', '#a0b777']);
  const culmBase = new THREE.Color('#697b3b'), culmTop = new THREE.Color('#8d9b4e'), nodeColor = new THREE.Color('#aeb377');
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3 + r() * 0.36;
    const sx = Math.cos(a) * (0.24 + r() * 0.15);
    const sz = Math.sin(a) * (0.2 + r() * 0.13);
    const height = 4.65 + r() * 1.97;
    const width = 0.046 + r() * 0.028;
    const lean = inward * (0.19 + r() * 0.6);
    const drift = (r() - 0.48) * 0.67 + (z < -8 ? 0.24 : 0);
    const position = (h: number): THREE.Vector3 => {
      const t = h / height;
      return new THREE.Vector3(
        x + sx + lean * t ** 1.45 + Math.sin(t * 4) * 0.054,
        soilY + h,
        z + sz + drift * t * t,
      );
    };
    const radius = (h: number): number => width * (1 - (h / height) * 0.64);
    const profile: [number, number][] = [[width, 0]];
    const nodes: number[] = [];
    for (let h = 0.62 + r() * 0.43; h < height - 0.13; h += 0.65 + r() * 0.32) {
      nodes.push(h);
      profile.push([radius(h) * 0.96, h - 0.044], [radius(h) * 1.18, h - 0.011],
        [radius(h) * 1.15, h + 0.018], [radius(h), h + 0.053], [radius(h + 0.23), h + 0.1]);
    }
    profile.push([radius(height) * 0.68, height - 0.037], [0, height]);
    const culm = lathe(profile, 9);
    paintGeometry(culm, (px, py, pz, out) => {
      const band = nodes.some(h => Math.abs(py - h) < 0.027);
      const stripe = (Math.sin(Math.atan2(pz, px) * 3 + i) + 1) * 0.043;
      out.copy(culmBase).lerp(culmTop, smoothstep(0, height, py)).multiplyScalar(0.91 + stripe);
      if (band) out.lerp(nodeColor, 0.66);
    });
    const p = culm.getAttribute('position');
    const base = position(0);
    for (let j = 0; j < p.count; j++) {
      const h = p.getY(j), t = h / height;
      p.setXYZ(j, p.getX(j) + lean * t ** 1.45 + Math.sin(t * 4) * 0.054, h, p.getZ(j) + drift * t * t);
    }
    recomputeLatheNormals(culm);
    b.add(culm, K('bamboo'), tf(base.x, base.y, base.z));

    for (const h of nodes) {
      if (h < height * 0.39 || r() < 0.18) continue;
      const a = position(h);
      const theta = (inward < 0 ? Math.PI : 0) + (r() - 0.46) * 2.72;
      const extent = 0.36 + r() * 0.47;
      const dx = Math.cos(theta), dz = Math.sin(theta);
      const middle = a.clone().add(new THREE.Vector3(dx * extent * 0.6, 0.25, dz * extent * 0.6));
      const tip = middle.clone().add(new THREE.Vector3(dx * extent * 0.4, 0.20, dz * extent * 0.4));
      const branch = new THREE.CatmullRomCurve3([a, middle, tip]);
      b.add(taperedTube(branch, 2, 6, 0.014, 0.0035), K('branch'));
      // Match the tube's middle ring and leave wood beyond the last leaf.
      const joint = branch.getPointAt(0.5);
      for (let j = 0; j < 6; j++) {
        const t = 0.19 + (j / 5) * 0.7;
        const p = t < 0.5 ? a.clone().lerp(joint, t * 2) : joint.clone().lerp(tip, t * 2 - 1);
        const fan = theta + (j % 2 ? 0.68 : -0.88) + (r() - 0.5) * 0.47;
        const size = 0.61 + r() * 0.55;
        const pitch = 1.28 + r() * 0.45;
        b.add(leaf, K('leaf'), new THREE.Matrix4().makeRotationY(Math.PI / 2 - fan)
          .multiply(tf(0, 0, 0, pitch, 0.12 * j, 0, size)).setPosition(p));
      }
    }
  }
}

function plumFlower(): THREE.BufferGeometry {
  const petal = blade(0.069, 0.055, 0.008, ['#bd6558', '#f5bdaf', '#ffddc9']);
  const pieces: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) pieces.push(petal.clone().translate(0, 0.006, 0).rotateZ(i * Math.PI * 0.4));
  petal.dispose();
  const heart = new THREE.CircleGeometry(0.014, 9).translate(0, 0, 0.0035);
  heart.deleteAttribute('uv');
  const stamens = new THREE.Color('#ecc08a'), throat = new THREE.Color('#bd5d4c');
  paintGeometry(heart, (x, y, _z, out) => out.copy(Math.hypot(x, y) < 0.008 ? throat : stamens));
  pieces.push(heart);
  const flower = mergeParts(pieces);
  if (!flower) throw new Error('Plum flower merge failed');
  return flower;
}

/** Plum branches and fresh shoots arranged at three different heights. */
export function ikebana(b: Batch, kit: RestaurantKit, x: number, y: number, z: number, height: number, seed: number): void {
  const r = rng(seed);
  const flower = plumFlower();
  const leaf = blade(0.095, 0.19, -0.052, ['#3a6343', '#779454', '#a7b777']);
  const bud = new THREE.IcosahedronGeometry(0.026, 0).scale(0.8, 1, 0.74);
  const budColor = new THREE.Color('#cc7d72');
  paintGeometry(bud, (_x, _y, _z, out) => out.copy(budColor));
  const wood = kit.mat('branch'), bloom = kit.mat('blossom');
  const shoots = [
    [[0, 0, 0], [0.045, 0.31, -0.027], [-0.08, 0.56, 0.035], [-0.32, 0.88, 0.035], [-0.44, 1.06, 0.11]],
    [[0, 0, 0], [0.078, 0.29, 0.037], [0.29, 0.48, 0.083], [0.59, 0.52, 0.19]],
    [[0, 0.01, 0], [0.03, 0.18, 0.15], [0.15, 0.32, 0.23]],
  ];
  for (const [i, shoot] of shoots.entries()) {
    const p = shoot.map(([px, py, pz]) => new THREE.Vector3(x + px * height, y + py * height, z + pz * height));
    const curve = new THREE.CatmullRomCurve3(p);
    const count = 5 + (2 - i) * 2;
    const radius = (t: number): number => (0.032 - i * 0.004) * height * (1 - t * 0.92);
    b.add(taperedTube(curve, count, 6, radius(0), radius(1)), wood);
    for (let j = 1; j <= count; j++) {
      const t = j / count;
      const tip = j === count
        ? curve.getPointAt(1).lerp(curve.getPointAt(1 - 1 / count), 0.35)
        : curve.getPointAt(t);
      if (t > 0.27) {
        const sign = j % 2 ? 1 : -1;
        const q = tip.clone().add(new THREE.Vector3(sign * (0.067 + r() * 0.1) * height, (0.04 + r() * 0.13) * height, (r() - 0.42) * 0.17 * height));
        const direction = q.clone().sub(tip).normalize();
        stem(b, wood, tip, q.clone().addScaledVector(direction, 0.014 * height), (0.009 - t * 0.004) * height, 0.002 * height);
        const size = (0.64 + r() * 0.61) * (0.41 + height * 0.63);
        const isBud = j === count && i === 2;
        const pose = tf(q.x, q.y, q.z, r() * 1.1 - 0.55, r() * 1.35 - 0.7, r() * 6, size);
        if (!isBud) pose.multiply(tf(0, 0, -0.0035));
        b.add(isBud ? bud : flower, bloom, pose);
        if (j % 2 || i === 2) b.add(leaf, kit.mat('leaf'), tf(tip.x, tip.y, tip.z, 0.6 + r() * 0.8, r() * 1.3, -sign * 0.8, size));
      }
    }
  }
}

