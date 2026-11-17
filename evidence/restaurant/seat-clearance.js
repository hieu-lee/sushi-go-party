// Seat clearance proof: no counter object of one seat intersects a counter object of another seat, for 2-8 seats on
// desktop (1440x900) and portrait (390x844), with a one-row and a three-row own plate.
// Run in a task-owned page on the dev server: `(await import('/evidence/restaurant/seat-clearance.js')).default()`.
// Pass `'/path/to/scene.ts'` to measure another scene module (for example a baseline copy).
//
// Method: every triangle of every counter object is rasterised into a 1 cm plan grid (cell centres, plus its edges
// sampled at <= 8 mm) that keeps the height range per cell. Two objects clash where they share a cell and their
// height ranges overlap by more than 1 mm.
// Placemats are coplanar slabs, so mat-against-mat overlap is reported separately: at 8 seats the neighbours' mats run
// under the own mat (as in the baseline layout), which is resolved only when the own mat draws with a depth offset.
import * as THREE from 'three';

const CELL = 0.01;
const STEP = 0.008;
const TOL = 0.001;

function columns(objects) {
  const map = new Map();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), p = new THREE.Vector3();
  const im = new THREE.Matrix4(), wm = new THREE.Matrix4();
  const put = (ix, iz, y) => {
    const key = (ix + 50000) * 100000 + iz + 50000;
    const r = map.get(key);
    if (!r) map.set(key, [y, y]);
    else { if (y < r[0]) r[0] = y; if (y > r[1]) r[1] = y; }
  };
  const edge = (u, v) => {
    const steps = Math.max(1, Math.ceil(u.distanceTo(v) / STEP));
    for (let i = 0; i <= steps; i++) {
      p.lerpVectors(u, v, i / steps);
      put(Math.floor(p.x / CELL), Math.floor(p.z / CELL), p.y);
    }
  };
  for (const root of objects) {
    root.traverseVisible((o) => {
      if (!o.isMesh) return;
      const pos = o.geometry.getAttribute('position');
      const idx = o.geometry.index;
      const tris = idx ? idx.count / 3 : pos.count / 3;
      const n = o.isInstancedMesh ? o.count : 1;
      for (let k = 0; k < n; k++) {
        wm.copy(o.matrixWorld);
        if (o.isInstancedMesh) { o.getMatrixAt(k, im); wm.multiply(im); }
        for (let t = 0; t < tris; t++) {
          a.fromBufferAttribute(pos, idx ? idx.getX(t * 3) : t * 3).applyMatrix4(wm);
          b.fromBufferAttribute(pos, idx ? idx.getX(t * 3 + 1) : t * 3 + 1).applyMatrix4(wm);
          c.fromBufferAttribute(pos, idx ? idx.getX(t * 3 + 2) : t * 3 + 2).applyMatrix4(wm);
          // Edges carry the height range of steep faces; plan-covering faces are rasterised at cell centres.
          edge(a, b); edge(b, c); edge(c, a);
          const det = (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z);
          if (Math.abs(det) < CELL * CELL * 0.5) continue;
          const x0 = Math.floor(Math.min(a.x, b.x, c.x) / CELL), x1 = Math.floor(Math.max(a.x, b.x, c.x) / CELL);
          const z0 = Math.floor(Math.min(a.z, b.z, c.z) / CELL), z1 = Math.floor(Math.max(a.z, b.z, c.z) / CELL);
          for (let ix = x0; ix <= x1; ix++) {
            for (let iz = z0; iz <= z1; iz++) {
              const px = (ix + 0.5) * CELL, pz = (iz + 0.5) * CELL;
              const u = ((px - a.x) * (c.z - a.z) - (c.x - a.x) * (pz - a.z)) / det;
              const v = ((b.x - a.x) * (pz - a.z) - (px - a.x) * (b.z - a.z)) / det;
              if (u < 0 || v < 0 || u + v > 1) continue;
              put(ix, iz, a.y + (b.y - a.y) * u + (c.y - a.y) * v);
            }
          }
        }
      }
    });
  }
  return map;
}

function clash(A, B) {
  let cells = 0, depth = 0, at = null;
  const [small, big] = A.size < B.size ? [A, B] : [B, A];
  for (const [key, r] of small) {
    const s = big.get(key);
    if (!s) continue;
    const o = Math.min(r[1], s[1]) - Math.max(r[0], s[0]);
    if (o > TOL) {
      cells++;
      if (o > depth) { depth = o; at = [Math.floor(key / 100000) - 50000, (key % 100000) - 50000].map((x) => (x + 0.5) * CELL); }
    }
  }
  return cells ? { cells, depthMm: +(depth * 1000).toFixed(1), at: at && { x: +at[0].toFixed(2), z: +at[1].toFixed(2) } } : null;
}

export default async function seatClearance(modulePath = '/src/client/scene.ts') {
  const { SushiScene } = await import(/* @vite-ignore */ modulePath);
  const container = document.createElement('div');
  document.body.replaceChildren(container);
  const wait = async (predicate) => {
    const deadline = performance.now() + 240000;
    while (!predicate()) {
      if (performance.now() > deadline) throw new Error('Timed out waiting for the scene to settle');
      await new Promise((r) => setTimeout(r, 30));
    }
  };
  const dish = (i) => ({ id: `d${i}`, type: 'nigiri', variant: 1 + (i % 3) });
  const results = [];
  window.seatClearanceProgress = results;
  const viewports = [['desktop', 1440, 900], ['portrait', 390, 844]];
  for (const [view, w, h] of viewports) {
    container.style.cssText = `position:fixed;left:0;top:0;width:${w}px;height:${h}px`;
    // Reduced motion lets the scene come to rest between updates (as in scripts/verify-scene-browser.js).
    const originalMedia = window.matchMedia;
    window.matchMedia = (query) => query === '(prefers-reduced-motion: reduce)'
      ? { matches: true, addEventListener() {}, removeEventListener() {} }
      : originalMedia.call(window, query);
    let scene;
    try { scene = new SushiScene(container, () => {}); }
    finally { window.matchMedia = originalMedia; }
    try {
      window.dispatchEvent(new Event('resize'));
      for (const dishes of [1, 11]) {
        for (let n = 2; n <= 8; n++) {
          // With a full own plate every seat also keeps two desserts, so the placard shelves and the own dessert tray are
          // part of the check.
          const kept = (i) => (dishes > 1 ? [{ id: `k${i}a`, type: 'pudding' }, { id: `k${i}b`, type: 'fruit', variant: 3 }] : []);
          const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Seat ${i}`, played: i === 0 ? Array.from({ length: dishes }, (_, k) => dish(k)) : [], desserts: kept(i) }));
          scene.setPlates(players, 'p0');
          scene.setHand([]);
          await wait(() => !scene.running);
          scene.scene.updateMatrixWorld(true);
          const named = (name) => scene.scene.getObjectByName(name);
          const own = {
            mat: named('own-mat'), fittings: named('own-fittings'), rest: named('chopstick-rest'), tea: named('own-tea'),
            soy: named('own-soy'), chopsticks: scene.chopsticks ?? scene.sticks?.root, platter: scene.ownPlateMesh,
          };
          const groups = [];
          for (const [part, o] of Object.entries(own)) if (o) groups.push({ seat: 'own', part, cols: columns([o]), mat: part === 'mat', offset: part === 'mat' && o.material.polygonOffset && o.material.polygonOffsetUnits < 0 });
          for (const seat of scene.seats.values()) {
            const label = seat.label;
            const served = new Set(seat.plate.children.slice(1)); // dishes on the seat platter
            const parts = seat.root.children.filter((o) => o !== label && o !== seat.plate);
            const mats = parts.filter((o) => o.isMesh && o.material === scene.matMaterial);
            const rest = parts.filter((o) => !mats.includes(o));
            groups.push({ seat: seat.playerId, part: 'mat', cols: columns(mats), mat: true });
            groups.push({ seat: seat.playerId, part: 'furniture', cols: columns([...rest, ...seat.plate.children.filter((o) => !served.has(o))]), mat: false });
          }
          const clashes = [], matOverlaps = [];
          for (let i = 0; i < groups.length; i++) {
            for (let j = i + 1; j < groups.length; j++) {
              const A = groups[i], B = groups[j];
              if (A.seat === B.seat && A.seat !== 'own') continue;
              if (A.seat === 'own' && B.seat === 'own' && (A.part === 'chopsticks' || B.part === 'chopsticks')) continue;
              const c = clash(A.cols, B.cols);
              if (!c) continue;
              const entry = { a: `${A.seat}:${A.part}`, b: `${B.seat}:${B.part}`, ...c };
              if (A.mat && B.mat) matOverlaps.push({ ...entry, resolved: !!(A.offset || B.offset) });
              else clashes.push(entry);
            }
          }
          results.push({ view, seats: n, ownDishes: dishes, ok: clashes.length === 0 && matOverlaps.every((m) => m.resolved), clashes, matOverlaps });
        }
      }
    } finally {
      scene.dispose();
    }
  }
  container.remove();
  return { ok: results.every((r) => r.ok), results };
}
