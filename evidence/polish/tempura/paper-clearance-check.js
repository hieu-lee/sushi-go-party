// Rerunnable proof for evidence/polish/tempura/paper-clearance.json. On the Vite dev server (pnpm exec vite), in a
// browser page: await (await import('/evidence/polish/tempura/paper-clearance-check.js')).default(9)
// It samples points across every merged paper triangle at both detail levels and raycasts straight down onto the
// basket mesh; a negative clearance means the basket shows through the paper.
export default async function paperClearance(perEdge = 4) {
  const THREE = await import('/node_modules/three/build/three.module.js');
  const { createFood, releaseFood } = await import('/src/client/food.ts');
  const out = {};
  for (const detail of ['high', 'low']) {
    const food = createFood('tempura', undefined, { detail });
    food.updateMatrixWorld(true);
    let paper = null, basket = null;
    food.traverse((o) => { if (o.isMesh && o.material.name === 'tempura-paper') paper = o; if (o.isMesh && o.material.name === 'tempura-basket') basket = o; });
    const probe = new THREE.Mesh(basket.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    probe.matrixWorld.copy(basket.matrixWorld);
    const ray = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const pos = paper.geometry.getAttribute('position');
    const index = paper.geometry.index;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), p = new THREE.Vector3();
    let worst = { clearance: Infinity }, samples = 0, below = 0;
    for (let t = 0; t < index.count; t += 3) {
      a.fromBufferAttribute(pos, index.getX(t)); b.fromBufferAttribute(pos, index.getX(t + 1)); c.fromBufferAttribute(pos, index.getX(t + 2));
      for (let i = 0; i <= perEdge; i++) for (let j = 0; j <= perEdge - i; j++) {
        const u = i / perEdge, v = j / perEdge;
        p.set(0, 0, 0).addScaledVector(a, 1 - u - v).addScaledVector(b, u).addScaledVector(c, v);
        ray.set(new THREE.Vector3(p.x, 2, p.z), down);
        const hit = ray.intersectObject(probe, false)[0];
        if (!hit) continue;
        samples++;
        const clearance = p.y - hit.point.y;
        if (clearance < 0) below++;
        if (clearance < worst.clearance) worst = { clearance: +clearance.toFixed(5), x: +p.x.toFixed(4), z: +p.z.toFixed(4), r: +Math.hypot(p.x, p.z).toFixed(4), paperY: +p.y.toFixed(5), basketY: +hit.point.y.toFixed(5) };
      }
    }
    out[detail] = { triangles: index.count / 3, samples, below, worst };
    probe.material.dispose();
    releaseFood(food);
  }
  return out;
}
