import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createFood, disposeFoodResources, releaseFood } from '../../../../src/client/food';
import type { FoodDetail } from '../../../../src/client/food';

type View = { name: string; dir: [number, number, number]; zoom?: number; target?: [number, number, number] };

const VIEWS: Record<string, View> = {
  front: { name: 'front', dir: [0, 0.12, 1] },
  card: { name: 'card', dir: [0.8, 0.42, 1] },
  oblique: { name: 'oblique', dir: [-0.8, 0.6, 1] },
  side: { name: 'side', dir: [1, 0.08, 0] },
  back: { name: 'back-obl', dir: [-0.7, 0.5, -1] },
  top: { name: 'top', dir: [0, 1, 0.02] },
  low: { name: 'low', dir: [0.25, 0.02, 1] },
  seat: { name: 'seat', dir: [0, 0.95, 1] },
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
const bg = new THREE.Color('#e9e4da');
scene.background = bg;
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
const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
const labels = document.getElementById('labels')!;

function prepare(food: THREE.Object3D): void {
  food.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = o.castShadow;
    }
  });
}

function render(food: THREE.Object3D, view: View, x: number, y: number, w: number, h: number, label: string, fixedSize?: number): void {
  const box = new THREE.Box3().setFromObject(food);
  const center = view.target ? new THREE.Vector3(...view.target) : box.getCenter(new THREE.Vector3());
  const size = fixedSize ?? box.getSize(new THREE.Vector3()).length();
  const dir = new THREE.Vector3(...view.dir).normalize();
  const dist = (size * 0.62) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * (view.zoom ?? 1);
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

function grid(detail: FoodDetail, viewNames: string[], variants: (number | undefined)[]): void {
  const cw = Math.floor(W / viewNames.length), ch = Math.floor(H / variants.length);
  variants.forEach((v, row) => {
    const food = createFood('onigiri', v, { detail });
    prepare(food);
    scene.add(food);
    viewNames.forEach((name, col) => {
      const view = VIEWS[name]!;
      render(food, view, col * cw, row * ch, cw, ch, `v${v ?? '-'} ${detail} ${view.name}`, 1.15);
    });
    scene.remove(food);
    releaseFood(food);
  });
}

function closeup(detail: FoodDetail): void {
  const variants = [0, 1, 2, 3];
  const cw = Math.floor(W / 4), ch = Math.floor(H / 2);
  variants.forEach((v, col) => {
    const food = createFood('onigiri', v, { detail });
    scene.add(food);
    const box = new THREE.Box3().setFromObject(food);
    const c = box.getCenter(new THREE.Vector3());
    render(food, { name: 'face', dir: [0, 0.15, 1], target: [c.x, c.y + 0.03, c.z] }, col * cw, 0, cw, ch, `v${v} ${detail} face`, 0.62);
    render(food, { name: 'card', dir: [0.8, 0.42, 1], target: [c.x, c.y, c.z] }, col * cw, ch, cw, ch, `v${v} ${detail} card close`, 0.8);
    scene.remove(food);
    releaseFood(food);
  });
}

function stats(): unknown {
  const out: Record<string, unknown> = {};
  for (const detail of ['high', 'low'] as const) {
    for (const v of [undefined, 0, 1, 2, 3, 7, -1]) {
      const a = createFood('onigiri', v, { detail });
      const b = createFood(' ONIGIRI ', v, { detail });
      const box = new THREE.Box3().setFromObject(a);
      let tris = 0, draws = 0, nan = false, shared = true;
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
        for (let k = 0; k < p.length; k++) if (!Number.isFinite(p[k]!)) { nan = true; break; }
        mats.add((m.material as THREE.Material).name);
        const mb = meshesB[i];
        if (!mb || mb.geometry !== m.geometry || mb.material !== m.material) shared = false;
      });
      out[`${detail}:${v}`] = {
        min: box.min.toArray().map((n) => +n.toFixed(4)), max: box.max.toArray().map((n) => +n.toFixed(4)),
        draws, tris: Math.round(tris), nan, shared, materials: [...mats].sort(),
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
  for (const detail of ['high', 'low'] as const) for (const v of [0, 1, 2, 3]) {
    const t = performance.now();
    releaseFood(createFood('onigiri', v, { detail }));
    out[`${detail}:${v}`] = +(performance.now() - t).toFixed(1);
  }
  return out;
}

declare global { interface Window { harness: Record<string, (...a: never[]) => unknown> } }
const mode = params.get('mode') ?? 'views';
const detail: FoodDetail = params.get('detail') === 'low' ? 'low' : 'high';
if (mode === 'views') grid(detail, ['front', 'card', 'oblique', 'side', 'back', 'top', 'seat'], [0, 1, 2, 3]);
if (mode === 'extra') grid(detail, ['low', 'under', 'top', 'side'], [0, 1, 2, 3]);
if (mode === 'closeup') closeup(detail);
if (mode === 'card') {
  const cw = Math.floor(W / 4);
  [3, 0, 1, 2].forEach((v, col) => {
    const food = createFood('onigiri', v, { detail });
    scene.add(food);
    const c = new THREE.Box3().setFromObject(food).getCenter(new THREE.Vector3());
    render(food, { name: 'card', dir: [0.85, 0.42, 1], target: [c.x, c.y, c.z] }, col * cw, 0, cw, H, `v${v} ${detail} card angle`, 0.9);
    scene.remove(food);
    releaseFood(food);
  });
}
if (mode === 'macro') {
  // shots=v|dx,dy,dz|tx,ty,tz|size;...
  const shots = (params.get('shots') ?? '').split(';').filter(Boolean).map((shot) => {
    const [v, dir, target, size] = shot.split('|');
    return { v: Number(v), dir: dir!.split(',').map(Number) as [number, number, number], target: target!.split(',').map(Number) as [number, number, number], size: Number(size) };
  });
  const cols = Math.min(4, shots.length), rows = Math.ceil(shots.length / cols);
  const cw = Math.floor(W / cols), ch = Math.floor(H / rows);
  shots.forEach((shot, i) => {
    const food = createFood('onigiri', shot.v, { detail });
    scene.add(food);
    render(food, { name: 'macro', dir: shot.dir, target: shot.target }, (i % cols) * cw, Math.floor(i / cols) * ch, cw, ch, `v${shot.v} ${detail} ${i}`, shot.size);
    scene.remove(food);
    releaseFood(food);
  });
}
function clearance(only: string): unknown {
  const out: Record<string, unknown> = {};
  const ray = new THREE.Raycaster();
  const p = new THREE.Vector3(), n = new THREE.Vector3(), q = new THREE.Vector3();
  for (const detail of ['high', 'low'] as const) for (const v of [0, 1, 2, 3]) {
    if (`${detail}:${v}` !== only) continue;
    const food = createFood('onigiri', v, { detail });
    food.updateMatrixWorld(true);
    const byName = (name: string): THREE.Mesh => food.children.find((c): c is THREE.Mesh => c instanceof THREE.Mesh && (c.material as THREE.Material).name === name)!;
    const rice = byName('onigiri-rice'), face = byName('onigiri-face'), nori = byName('onigiri-nori'), tk = byName('onigiri-takuan');
    const riceDouble = new THREE.Mesh(rice.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    const gaps = (mesh: THREE.Mesh, filter: (p: THREE.Vector3, n: THREE.Vector3) => boolean, step = 1): number[] => {
      const pos = mesh.geometry.getAttribute('position'), nor = mesh.geometry.getAttribute('normal');
      const list: number[] = [];
      for (let i = 0; i < pos.count; i += step) {
        p.fromBufferAttribute(pos, i); n.fromBufferAttribute(nor, i).normalize();
        if (!filter(p, n)) continue;
        ray.set(q.copy(p).addScaledVector(n, 0.03), n.clone().negate());
        ray.far = 0.08;
        const hit = ray.intersectObject(riceDouble, false)[0];
        if (hit) list.push(hit.distance - 0.03);
      }
      return list;
    };
    const stat = (list: number[]) => list.length ? { n: list.length, min: +Math.min(...list).toFixed(4), max: +Math.max(...list).toFixed(4) } : { n: 0 };
    // Face decal: rice-face vertices only (the takuan face sits on the takuan, not the rice).
    const tkBox = new THREE.Box3().setFromBufferAttribute(tk.geometry.getAttribute('position') as THREE.BufferAttribute).expandByScalar(0.006);
    const faceGaps = gaps(face, (pp) => !tkBox.containsPoint(pp));
    // Nori: lifted vertices only (the skirt bottoms sit below the surface by design).
    const noriGaps = gaps(nori, (pp) => pp.y > 0.03, detail === 'high' ? 7 : 1);
    // Takuan inside rice: parity count of rice hits along +x.
    const tpos = tk.geometry.getAttribute('position');
    let inside = 0;
    for (let i = 0; i < tpos.count; i += 3) {
      p.fromBufferAttribute(tpos, i);
      ray.set(p, new THREE.Vector3(-1, 0.0001, 0.0002).normalize());
      ray.far = 5;
      if (ray.intersectObject(riceDouble, false).length % 2 === 1) inside++;
    }
    // Lowest rice and takuan points vs mat top.
    const lo = (mesh: THREE.Mesh) => +new THREE.Box3().setFromBufferAttribute(mesh.geometry.getAttribute('position') as THREE.BufferAttribute).min.y.toFixed(4);
    out[`${detail}:${v}`] = { face: stat(faceGaps), nori: stat(noriGaps), takuanInsideRice: inside, riceMinY: lo(rice), takuanMinY: lo(tk) };
    riceDouble.material.dispose();
    releaseFood(food);
  }
  return out;
}

function rebuild(): unknown {
  disposeFoodResources();
  const a = createFood('onigiri', 2);
  let meshes = 0;
  a.traverse((o) => { if (o instanceof THREE.Mesh) meshes++; });
  releaseFood(a);
  return { meshes };
}
window.harness = { stats, timing, clearance, rebuild };
document.title = 'ready';
