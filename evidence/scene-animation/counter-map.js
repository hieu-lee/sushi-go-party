// Plan map of the own counter as the seated camera sees it: which counter cells are on screen (and not under the
// bottom dock), and where the own counter pieces stand. Run in a task-owned dev-server page:
//   (await import('/evidence/scene-animation/counter-map.js')).default({ width: 1440, height: 900, dishes: 11 })
// Draws the map into the page and returns the free on-screen rectangles near the own seat.
import * as THREE from 'three';

export default async function counterMap({ width = 1440, height = 900, dishes = 11, seats = 2, dock = 120 } = {}) {
  const { SushiScene } = await import('/src/client/scene.ts');
  const container = document.createElement('div');
  container.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px`;
  document.body.replaceChildren(container);
  const originalMedia = window.matchMedia;
  window.matchMedia = (q) => q === '(prefers-reduced-motion: reduce)' ? { matches: true, addEventListener() {}, removeEventListener() {} } : originalMedia.call(window, q);
  let scene;
  try { scene = new SushiScene(container, () => {}); } finally { window.matchMedia = originalMedia; }
  window.dispatchEvent(new Event('resize'));
  const players = Array.from({ length: seats }, (_, i) => ({ id: `p${i}`, name: `S${i}`, played: i === 0 ? Array.from({ length: dishes }, (_, k) => ({ id: `d${k}`, type: 'nigiri', variant: 2 })) : [], desserts: [] }));
  scene.setPlates(players, 'p0');
  scene.setHand([]);
  const deadline = performance.now() + 60000;
  while (scene.running && performance.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  scene.scene.updateMatrixWorld(true);
  const cam = scene.camera;
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.12);
  const ray = new THREE.Raycaster();
  const cell = 0.1;
  const x0 = -3.5, x1 = 3.5, z0 = 4.4, z1 = 7.0;
  const nx = Math.round((x1 - x0) / cell), nz = Math.round((z1 - z0) / cell);
  const visible = new Uint8Array(nx * nz);
  for (let py = 0; py < height - dock; py += 4) for (let px = 0; px < width; px += 4) {
    ray.setFromCamera(new THREE.Vector2((px / width) * 2 - 1, -(py / height) * 2 + 1), cam);
    const hit = ray.ray.intersectPlane(plane, new THREE.Vector3());
    if (!hit) continue;
    const ix = Math.floor((hit.x - x0) / cell), iz = Math.floor((hit.z - z0) / cell);
    if (ix >= 0 && ix < nx && iz >= 0 && iz < nz) visible[iz * nx + ix] = 1;
  }
  const occupied = new Uint8Array(nx * nz);
  const names = ['own-mat', 'own-fittings', 'chopstick-rest', 'own-tea', 'own-soy', 'own-chopsticks'];
  const objs = names.map((n) => [n, scene.scene.getObjectByName(n)]).filter(([, o]) => o && o.visible);
  objs.push(['platter', scene.ownPlateMesh]);
  const box = new THREE.Box3();
  const marks = [];
  for (const [n, o] of objs) {
    if (n === 'own-mat') continue;
    box.setFromObject(o, true);
    marks.push({ n, x0: +box.min.x.toFixed(2), x1: +box.max.x.toFixed(2), z0: +box.min.z.toFixed(2), z1: +box.max.z.toFixed(2) });
    for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
      const x = x0 + (ix + 0.5) * cell, z = z0 + (iz + 0.5) * cell;
      if (x >= box.min.x - 0.05 && x <= box.max.x + 0.05 && z >= box.min.z - 0.05 && z <= box.max.z + 0.05) occupied[iz * nx + ix] = 1;
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = nx * 12; canvas.height = nz * 12;
  canvas.style.cssText = 'position:fixed;left:0;top:0;z-index:9;background:#fff;image-rendering:pixelated';
  const ctx = canvas.getContext('2d');
  for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
    const v = visible[iz * nx + ix], o = occupied[iz * nx + ix];
    ctx.fillStyle = o ? (v ? '#c55' : '#e9b') : v ? '#6b6' : '#ddd';
    ctx.fillRect(ix * 12, iz * 12, 11, 11);
  }
  ctx.fillStyle = '#000';
  ctx.font = '10px sans-serif';
  for (const m of marks) ctx.fillText(m.n, (m.x0 - x0) / cell * 12, (m.z0 - z0) / cell * 12 + 10);
  document.body.appendChild(canvas);
  // Free visible cells grouped by row for a quick read.
  const free = [];
  for (let iz = 0; iz < nz; iz++) {
    let run = null;
    for (let ix = 0; ix <= nx; ix++) {
      const ok = ix < nx && visible[iz * nx + ix] && !occupied[iz * nx + ix];
      if (ok && !run) run = { z: +(z0 + iz * cell).toFixed(1), x0: +(x0 + ix * cell).toFixed(1) };
      if (!ok && run) { run.x1 = +(x0 + ix * cell).toFixed(1); if (run.x1 - run.x0 >= 0.5) free.push(run); run = null; }
    }
  }
  const out = { width, height, dishes, marks, free };
  scene.dispose();
  container.remove();
  return out;
}
