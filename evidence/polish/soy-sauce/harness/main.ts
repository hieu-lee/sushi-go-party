// Dev-only harness for the soy-sauce recipe. On the Vite dev server open /evidence/polish/soy-sauce/harness/index.html
// with mode=views|closeup|card|macro, detail=high|low and optional bg=<hex> (for example bg=f58b4e, the card orange).
// window.harness exposes stats(), timing(), rebuild() and clearance(detail).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createFood, disposeFoodResources, releaseFood } from '../../../../src/client/food';
import type { FoodDetail } from '../../../../src/client/food';

type Vec = [number, number, number];
type View = { name: string; dir: Vec; target?: Vec };

const VIEWS: Record<string, View> = {
  front: { name: 'front', dir: [0, 0.12, 1] },
  card: { name: 'card', dir: [0, 0.56, 1] },
  oblique: { name: 'oblique', dir: [-0.8, 0.6, 1] },
  side: { name: 'side', dir: [1, 0.08, 0] },
  back: { name: 'back-obl', dir: [-0.7, 0.5, -1] },
  top: { name: 'top', dir: [0, 1, 0.02] },
  seat: { name: 'seat', dir: [0, 0.95, 1] },
  low: { name: 'low', dir: [0.25, 0.02, 1] },
  under: { name: 'under', dir: [0.3, -0.6, 1] },
};

const params = new URLSearchParams(location.search);
const W = Number(params.get('w') ?? 1560);
const H = Number(params.get('h') ?? 900);
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.setScissorTest(true);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(`#${params.get('bg') ?? 'e9e4da'}`);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.42;
scene.add(new THREE.HemisphereLight('#fff3dc', '#8f6b4a', 1.05));
const key = new THREE.DirectionalLight('#ffe6c2', 2.3);
key.position.set(-7, 12, 9);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 1, far: 40 });
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.02;
scene.add(key);
const rim = new THREE.DirectionalLight('#d4ecff', 0.7);
rim.position.set(5, 7, -12);
scene.add(rim);
const fill = new THREE.DirectionalLight('#ffd7b0', 0.45);
fill.position.set(8, 3, 8);
scene.add(fill);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.ShadowMaterial({ opacity: 0.18 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const camera = new THREE.PerspectiveCamera(Number(params.get('fov') ?? 30), 1, 0.01, 100);
const labels = document.getElementById('labels')!;

function render(food: THREE.Object3D, view: View, x: number, y: number, w: number, h: number, label: string, size: number): void {
  const box = new THREE.Box3().setFromObject(food);
  const center = view.target ? new THREE.Vector3(...view.target) : box.getCenter(new THREE.Vector3());
  const dir = new THREE.Vector3(...view.dir).normalize();
  const dist = (size * 0.62) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  camera.aspect = w / h;
  camera.position.copy(center).addScaledVector(dir, dist);
  camera.up.set(0, 1, 0);
  if (Math.abs(dir.y) > 0.98) camera.up.set(0, 0, -1);
  camera.lookAt(center);
  camera.updateProjectionMatrix();
  ground.visible = view.dir[1] >= 0;
  renderer.setViewport(x, H - y - h, w, h);
  renderer.setScissor(x, H - y - h, w, h);
  renderer.render(scene, camera);
  const d = document.createElement('div');
  d.style.left = `${x + 4}px`;
  d.style.top = `${y + 4}px`;
  d.textContent = label;
  labels.appendChild(d);
}

function withFood(detail: FoodDetail, draw: (food: THREE.Group) => void): void {
  const food = createFood('soy-sauce', undefined, { detail });
  // hide=<material name> hides that part on this clone only (to inspect what is behind the glass).
  const hide = params.get('hide');
  food.traverse((o) => { if (o instanceof THREE.Mesh && (o.material as THREE.Material).name === hide) o.visible = false; });
  scene.add(food);
  draw(food);
  scene.remove(food);
  releaseFood(food);
}

function image(src: string, x: number, y: number, w: number, h: number): void {
  const img = document.createElement('img');
  img.src = src;
  Object.assign(img.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, objectFit: 'contain' });
  labels.appendChild(img);
}

declare global { interface Window { harness: Record<string, (...a: never[]) => unknown> } }
const mode = params.get('mode') ?? 'views';
const detail: FoodDetail = params.get('detail') === 'low' ? 'low' : 'high';

if (mode === 'views') {
  const names = ['front', 'card', 'oblique', 'side', 'back', 'top', 'seat'];
  const cw = Math.floor(W / names.length), ch = Math.floor(H / 2);
  (['high', 'low'] as const).forEach((d, row) => withFood(d, (food) => {
    names.forEach((name, col) => render(food, VIEWS[name]!, col * cw, row * ch, cw, ch, `${d} ${VIEWS[name]!.name}`, 1.05));
  }));
}
if (mode === 'extra') {
  const names = ['low', 'under', 'top', 'side'];
  const cw = Math.floor(W / names.length), ch = Math.floor(H / 2);
  (['high', 'low'] as const).forEach((d, row) => withFood(d, (food) => {
    names.forEach((name, col) => render(food, VIEWS[name]!, col * cw, row * ch, cw, ch, `${d} ${VIEWS[name]!.name}`, 1.05));
  }));
}
if (mode === 'closeup') {
  // Rows: high, low. Columns: face, card-angle face, cap and tab, surface through the glass.
  const cw = Math.floor(W / 4), ch = Math.floor(H / 2);
  (['high', 'low'] as const).forEach((d, row) => withFood(d, (food) => {
    render(food, { name: 'face', dir: [0, 0.2, 1], target: [0, 0.23, 0.12] }, 0, row * ch, cw, ch, `${d} face`, 0.36);
    render(food, { name: 'face card', dir: [0, 0.56, 1], target: [0, 0.27, 0.08] }, cw, row * ch, cw, ch, `${d} face, card angle`, 0.46);
    render(food, { name: 'cap', dir: [-0.6, 0.6, 1], target: [-0.02, 0.66, 0] }, 2 * cw, row * ch, cw, ch, `${d} cap and tab`, 0.34);
    render(food, { name: 'surface', dir: [0.3, 1.2, 1], target: [0, 0.4, 0] }, 3 * cw, row * ch, cw, ch, `${d} surface`, 0.42);
  }));
}
if (mode === 'card') {
  // Official crop, the card angle (front, about 30 degrees above), and the low-detail model at the same angle.
  const cw = Math.floor(W / 3);
  image('/assets/reference/soy-sauce.png', 0, 0, cw, H);
  camera.fov = Number(params.get('fov') ?? 14);
  (['high', 'low'] as const).forEach((d, i) => withFood(d, (food) => {
    render(food, VIEWS.card!, (i + 1) * cw, 0, cw, H, `${d} card angle`, 0.95);
  }));
}
if (mode === 'macro') {
  // shots=dx,dy,dz|tx,ty,tz|size;...
  const shots = (params.get('shots') ?? '').split(';').filter(Boolean).map((shot) => {
    const [dir, target, size] = shot.split('|');
    return { dir: dir!.split(',').map(Number) as Vec, target: target!.split(',').map(Number) as Vec, size: Number(size) };
  });
  const cols = Math.min(4, shots.length), rows = Math.ceil(shots.length / cols);
  const cw = Math.floor(W / cols), ch = Math.floor(H / rows);
  withFood(detail, (food) => shots.forEach((shot, i) => {
    render(food, { name: 'macro', dir: shot.dir, target: shot.target }, (i % cols) * cw, Math.floor(i / cols) * ch, cw, ch, `${detail} ${i}`, shot.size);
  }));
}

function stats(): unknown {
  const out: Record<string, unknown> = {};
  for (const d of ['high', 'low'] as const) {
    for (const v of [undefined, 0, 1, 7, -1]) {
      const a = createFood('soy-sauce', v, { detail: d });
      const b = createFood(' Soy Sauce ', v, { detail: d });
      const box = new THREE.Box3().setFromObject(a);
      let tris = 0, draws = 0, nan = false, shared = true, maxR = 0;
      const mats = new Set<string>();
      const meshesA: THREE.Mesh[] = [], meshesB: THREE.Mesh[] = [];
      a.traverse((o) => { if (o instanceof THREE.Mesh) meshesA.push(o); });
      b.traverse((o) => { if (o instanceof THREE.Mesh) meshesB.push(o); });
      meshesA.forEach((m, i) => {
        draws++;
        const g = m.geometry;
        const idx = g.index ? g.index.count : g.getAttribute('position').count;
        tris += (idx / 3) * (m instanceof THREE.InstancedMesh ? m.count : 1);
        const p = g.getAttribute('position').array;
        for (let k = 0; k < p.length; k += 3) {
          if (!Number.isFinite(p[k]!) || !Number.isFinite(p[k + 1]!) || !Number.isFinite(p[k + 2]!)) nan = true;
          maxR = Math.max(maxR, Math.hypot(p[k]!, p[k + 2]!));
        }
        mats.add(`${(m.material as THREE.Material).name}${m.castShadow ? '' : ' (no shadow)'}`);
        const mb = meshesB[i];
        if (!mb || mb.geometry !== m.geometry || mb.material !== m.material) shared = false;
      });
      out[`${d}:${v}`] = {
        min: box.min.toArray().map((n) => +n.toFixed(4)), max: box.max.toArray().map((n) => +n.toFixed(4)), maxRadius: +maxR.toFixed(4),
        draws, tris: Math.round(tris), nan, sharedWithAlias: shared, materials: [...mats],
      };
      releaseFood(a);
      releaseFood(b);
    }
  }
  return out;
}

function timing(): unknown {
  disposeFoodResources();
  const out: Record<string, number> = {};
  for (const d of ['high', 'low', 'high', 'low'] as const) {
    const t = performance.now();
    releaseFood(createFood('soy-sauce', undefined, { detail: d }));
    out[out[`first:${d}`] === undefined ? `first:${d}` : `cached:${d}`] = +(performance.now() - t).toFixed(2);
  }
  return out;
}

function rebuild(): unknown {
  disposeFoodResources();
  const a = createFood('soy-sauce');
  let meshes = 0;
  a.traverse((o) => { if (o instanceof THREE.Mesh) meshes++; });
  releaseFood(a);
  return { meshes };
}


/**
 * Clearances measured on the compacted meshes: the radial gap from every sauce side vertex to the first glass surface
 * outside it (the inner wall), the gap from the sauce bottom down to the glass, how far any glass vertex above the cap's
 * bottom edge stays inside the cap's outer radius, and the lowest points.
 */
function clearance(): unknown {
  const out: Record<string, unknown> = {};
  const ray = new THREE.Raycaster();
  const p = new THREE.Vector3(), dir = new THREE.Vector3();
  for (const d of ['high', 'low'] as const) {
    const food = createFood('soy-sauce', undefined, { detail: d });
    food.updateMatrixWorld(true);
    const byName = (name: string): THREE.Mesh => food.children.find((c): c is THREE.Mesh => c instanceof THREE.Mesh && (c.material as THREE.Material).name === name)!;
    const sauce = byName('soy-sauce-sauce'), glass = byName('soy-sauce-glass'), cap = byName('soy-sauce-cap');
    const glassDouble = new THREE.Mesh(glass.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    const capBox = new THREE.Box3().setFromBufferAttribute(cap.geometry.getAttribute('position') as THREE.BufferAttribute);
    const sp = sauce.geometry.getAttribute('position');
    // Side and meniscus-rim vertices are tested outward, flat-bottom vertices downward; the open surface is skipped.
    const level = 1.55 * 0.245, rimY = level + 0.004;
    const sideGaps: number[] = [], rimGaps: number[] = [], bottomGaps: number[] = [];
    const misses: number[][] = [];
    let widestSideGap: [gap: number, y: number] = [0, 0];
    for (let i = 0; i < sp.count; i++) {
      p.fromBufferAttribute(sp, i);
      const r = Math.hypot(p.x, p.z);
      const kind = p.y < 0.0103 ? bottomGaps : Math.abs(p.y - rimY) < 1e-5 ? rimGaps : p.y < level - 1e-5 ? sideGaps : null;
      if (!kind) continue;
      // Turn side rays 0.002 rad off the meridian: sauce and glass share vertex angles, and a ray that runs exactly
      // along a shared meridian edge can slip between two glass triangles.
      if (kind === bottomGaps) dir.set(0, -1, 0); else dir.set(p.x / r, 0, p.z / r).applyAxisAngle(THREE.Object3D.DEFAULT_UP, 0.002);
      ray.set(p, dir);
      ray.far = 0.05;
      const hit = ray.intersectObject(glassDouble, false)[0];
      if (hit) {
        kind.push(hit.distance);
        if (kind === sideGaps && hit.distance > widestSideGap[0]) widestSideGap = [hit.distance, p.y];
      }
      else misses.push([+Math.hypot(p.x, p.z).toFixed(4), +p.y.toFixed(4)]);
    }
    const gp = glass.geometry.getAttribute('position');
    let insideCap = -Infinity, glassTop = -Infinity;
    // Cap outer radius rises linearly from its bottom edge; glass above the bottom edge must stay inside it.
    const capR0 = 0.56 * 0.245, capR1 = 0.585 * 0.245, capY0 = capBox.min.y, capY1 = capBox.max.y;
    for (let i = 0; i < gp.count; i++) {
      p.fromBufferAttribute(gp, i);
      glassTop = Math.max(glassTop, p.y);
      if (p.y < capY0 + 0.004) continue;
      const capR = capR0 + ((capR1 - capR0) * (p.y - capY0)) / (capY1 - capY0);
      insideCap = Math.max(insideCap, Math.hypot(p.x, p.z) - capR);
    }
    const stat = (list: number[]) => ({ n: list.length, min: +Math.min(...list).toFixed(5), max: +Math.max(...list).toFixed(5) });
    const minY = (m: THREE.Mesh) => +new THREE.Box3().setFromBufferAttribute(m.geometry.getAttribute('position') as THREE.BufferAttribute).min.y.toFixed(5);
    out[d] = {
      sauceSideToGlass: { ...stat(sideGaps), widestAtY: +widestSideGap[1].toFixed(4) }, meniscusRimToGlass: stat(rimGaps), sauceBottomToGlass: stat(bottomGaps), raysWithoutGlass: misses.length, missedAt: misses.slice(0, 6),
      glassOutsideCapBy: +insideCap.toFixed(5), glassTop: +glassTop.toFixed(4), capBottom: +capY0.toFixed(4), capTop: +capY1.toFixed(4),
      minY: { sauce: minY(sauce), glass: minY(glass), cap: minY(cap) },
    };
    glassDouble.material.dispose();
    releaseFood(food);
  }
  return out;
}

window.harness = { stats, timing, rebuild, clearance };
document.title = 'ready';
