// Contact proof: every dish rests on its supporting surface (kaiten plate well in the tray, the platter plateau on the
// own and opponent plates, the wasabi mound under a stacked nigiri) instead of floating above it or sinking into it.
// Run in a task-owned page on the dev server:
//   (await import('/evidence/scene-animation/contact-proof.js')).default()
// Pass another scene module path to measure a baseline copy.
//
// Method: the real SushiScene is built with every catalog family and variant in the hand and on the plates (reduced
// motion, so it converges quickly). Once idle, each food model's exact lowest vertex in world space (every mesh and
// every rice-grain instance) is compared with the world height of the surface it stands on.
import * as THREE from 'three';
import { DISHES, DISH_KEYS } from '/src/game/catalog.ts';

const TOL = 0.0025; // 2.5 mm in world units (a dish is about 0.5 wide)

/** The food model of a scene dish (baseline 6dfe001 called it `lifter`; `food` was its scaled holder there). */
const model = (dish) => dish.lifter ?? dish.food;

function lowestWorld(root) {
  root.updateWorldMatrix(true, true);
  const m = new THREE.Matrix4(), inst = new THREE.Matrix4(), v = new THREE.Vector3();
  let min = Infinity;
  root.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
    const p = o.geometry.getAttribute('position');
    const n = o.isInstancedMesh ? o.count : 1;
    for (let k = 0; k < n; k++) {
      m.copy(o.matrixWorld);
      if (o.isInstancedMesh) { o.getMatrixAt(k, inst); m.multiply(inst); }
      for (let i = 0; i < p.count; i++) min = Math.min(min, v.fromBufferAttribute(p, i).applyMatrix4(m).y);
    }
  });
  return min;
}

/** Highest world vertex of `root` within `r` (plan distance) of the point (x, z). */
function topNear(root, x, z, r) {
  root.updateWorldMatrix(true, true);
  const m = new THREE.Matrix4(), inst = new THREE.Matrix4(), v = new THREE.Vector3();
  let max = -Infinity;
  root.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
    const p = o.geometry.getAttribute('position');
    const n = o.isInstancedMesh ? o.count : 1;
    for (let k = 0; k < n; k++) {
      m.copy(o.matrixWorld);
      if (o.isInstancedMesh) { o.getMatrixAt(k, inst); m.multiply(inst); }
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m);
        if (Math.hypot(v.x - x, v.z - z) <= r) max = Math.max(max, v.y);
      }
    }
  });
  return max;
}

const cards = () => {
  const out = [];
  for (const key of DISH_KEYS) {
    const variants = DISHES[key].variants.map((v) => v.variant);
    for (const variant of variants.length ? variants : [undefined]) out.push({ id: `${key}-${variant ?? 'x'}`, type: key, variant });
  }
  return out;
};

export default async function contactProof(modulePath = '/src/client/scene.ts') {
  const { SushiScene } = await import(/* @vite-ignore */ modulePath);
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;inset:0';
  document.body.replaceChildren(container);
  const originalMedia = window.matchMedia;
  window.matchMedia = (query) => query === '(prefers-reduced-motion: reduce)'
    ? { matches: true, addEventListener() {}, removeEventListener() {} }
    : originalMedia.call(window, query);
  let scene;
  try { scene = new SushiScene(container, () => {}); } finally { window.matchMedia = originalMedia; }
  const wait = async (predicate, label, ms = 120000) => {
    const deadline = performance.now() + ms;
    while (!predicate()) {
      if (performance.now() > deadline) throw new Error(`Timed out: ${label}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  const idle = () => wait(() => !scene.running, 'scene idle');
  const all = cards();
  const rows = [];
  try {
    // Plates: own and one opponent carry every visual, plus flipped and special-order faces and a wasabi stack.
    const played = [
      { id: 'p-w', type: 'wasabi', as: { type: 'wasabi' }, flipped: false },
      { id: 'p-nw', type: 'nigiri', variant: 2, as: { type: 'nigiri', variant: 2 }, flipped: false, onWasabi: 'p-w' },
      { id: 'p-flip', type: 'tempura', as: { type: 'tempura' }, flipped: true },
      { id: 'p-so', type: 'special-order', as: { type: 'eel' }, flipped: false },
      ...all.map((c) => ({ ...c, id: `p-${c.id}`, as: { type: c.type, variant: c.variant }, flipped: false })),
    ];
    // One plate at a time keeps the grids realistic (11 dishes or fewer per plate).
    const chunks = [];
    for (let i = 0; i < played.length; i += 10) chunks.push(played.slice(i, i + 10));
    for (const chunk of chunks) {
      const hand = all.filter((c) => !chunk.some((p) => p.id === `p-${c.id}`)).slice(0, 10);
      const kept = [{ id: 'k1', type: 'pudding' }, { id: 'k2', type: 'green-tea-ice-cream' }, { id: 'k3', type: 'fruit', variant: 4 }];
      scene.setPlates([{ id: 'me', name: 'Me', played: chunk, desserts: kept }, { id: 'op', name: 'Op', played: chunk, desserts: kept }], 'me');
      scene.setHand(hand);
      scene.setCovered(false);
      await idle();
      const own = scene.ownPlate;
      const ownTop = own.localToWorld(new THREE.Vector3(0, 0.07, 0)).y;
      for (const c of chunk) {
        const dish = scene.ownItems.get(c.id);
        if (!dish) { rows.push({ where: 'own', id: c.id, missing: true, ok: false }); continue; }
        const low = lowestWorld(model(dish));
        let surface = ownTop;
        if (c.onWasabi) {
          const base = scene.ownItems.get(c.onWasabi);
          const p = dish.root.getWorldPosition(new THREE.Vector3());
          surface = topNear(model(base), p.x, p.z, 0.06);
        }
        rows.push({ where: c.onWasabi ? 'own-on-wasabi' : 'own', id: c.id, gap: +(low - surface).toFixed(4) });
      }
      const seat = [...scene.seats.values()][0];
      const seatTop = seat.plate.localToWorld(new THREE.Vector3(0, 0.07, 0)).y;
      for (const c of chunk) {
        const dish = seat.items.get(c.id);
        if (!dish) { rows.push({ where: 'opponent', id: c.id, missing: true, ok: false }); continue; }
        const low = lowestWorld(model(dish));
        let surface = seatTop;
        if (c.onWasabi) {
          const base = seat.items.get(c.onWasabi);
          const p = dish.root.getWorldPosition(new THREE.Vector3());
          surface = topNear(model(base), p.x, p.z, 0.05);
        }
        rows.push({ where: c.onWasabi ? 'opponent-on-wasabi' : 'opponent', id: c.id, gap: +(low - surface).toFixed(4) });
      }
      // Kept desserts stand on their tray (own platter) or placard shelf (opponent); the board tops are at `height`.
      if (scene.ownKept) {
        const boards = [['own-kept', scene.ownKept, scene.ownBoard, 0.035], ['opponent-kept', seat.kept, seat.board, 0.025]];
        for (const [where, map, board, height] of boards) {
          const top = board.localToWorld(new THREE.Vector3(0, height, 0)).y;
          for (const d of map.values()) rows.push({ where, id: d.id, gap: +(lowestWorld(model(d)) - top).toFixed(4) });
        }
      }
      for (const c of hand) {
        const dish = scene.trayDishes.get(c.id);
        if (!dish || !dish.plate) { rows.push({ where: 'tray', id: c.id, missing: true, ok: false }); continue; }
        const well = dish.plate.localToWorld(new THREE.Vector3(0, 0.03, 0)).y;
        rows.push({ where: 'tray', id: c.id, gap: +(lowestWorld(model(dish)) - well).toFixed(4) });
      }
    }
    for (const r of rows) if (r.ok === undefined) {
      // A stacked nigiri may press a little into the soft wasabi; everything else must touch within tolerance.
      r.ok = r.where.endsWith('on-wasabi') ? r.gap <= TOL && r.gap >= -0.03 : Math.abs(r.gap) <= TOL;
    }
    const failed = rows.filter((r) => !r.ok);
    const summary = {};
    for (const r of rows) {
      const s = (summary[r.where] ??= { n: 0, fail: 0, minGap: Infinity, maxGap: -Infinity });
      s.n++;
      if (!r.ok) s.fail++;
      if (typeof r.gap === 'number') { s.minGap = Math.min(s.minGap, r.gap); s.maxGap = Math.max(s.maxGap, r.gap); }
    }
    return { ok: failed.length === 0, toleranceWorld: TOL, summary, failed, rows };
  } finally {
    scene.dispose();
    container.remove();
  }
}
