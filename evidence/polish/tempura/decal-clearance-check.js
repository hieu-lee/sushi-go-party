// Rerunnable proof for evidence/polish/tempura/decal-clearance.json. On the Vite dev server (pnpm exec vite), in a
// browser page: await (await import('/evidence/polish/tempura/decal-clearance-check.js')).default(4)
// It samples points across every merged face-decal triangle at both detail levels, steps out along the decal's
// face normal and raycasts back onto the merged batter mesh. A negative clearance means the batter covers the decal;
// `floating` counts samples with no batter within 0.02 below them.
const DECALS = ['face-ink', 'face-shine', 'face-blush', 'face-mouth', 'tempura-grin'];

export default async function decalClearance(perEdge = 4) {
  const THREE = await import('/node_modules/three/build/three.module.js');
  const { createFood, releaseFood } = await import('/src/client/food.ts');
  const out = {};
  for (const detail of ['high', 'low']) {
    const food = createFood('tempura', undefined, { detail });
    food.updateMatrixWorld(true);
    const meshes = {};
    food.traverse((o) => { if (o.isMesh) meshes[o.material.name] = o; });
    const probe = new THREE.Mesh(meshes['tempura-batter'].geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    probe.matrixWorld.copy(meshes['tempura-batter'].matrixWorld);
    const ray = new THREE.Raycaster();
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), p = new THREE.Vector3(), n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
    const back = 0.03;
    out[detail] = {};
    for (const name of DECALS) {
      const mesh = meshes[name];
      if (!mesh) continue;
      const pos = mesh.geometry.getAttribute('position');
      const index = mesh.geometry.index;
      let worst = { clearance: Infinity }, highest = -Infinity, samples = 0, covered = 0, floating = 0;
      for (let t = 0; t < index.count; t += 3) {
        a.fromBufferAttribute(pos, index.getX(t)); b.fromBufferAttribute(pos, index.getX(t + 1)); c.fromBufferAttribute(pos, index.getX(t + 2));
        n.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
        if (n.lengthSq() < 1e-14) continue;
        n.normalize();
        for (let i = 0; i <= perEdge; i++) for (let j = 0; j <= perEdge - i; j++) {
          const u = i / perEdge, v = j / perEdge;
          p.set(0, 0, 0).addScaledVector(a, 1 - u - v).addScaledVector(b, u).addScaledVector(c, v);
          ray.set(p.clone().addScaledVector(n, back), n.clone().negate());
          ray.far = back + 0.02;
          const hit = ray.intersectObject(probe, false)[0];
          samples++;
          if (!hit) { floating++; continue; }
          const clearance = hit.distance - back;
          if (clearance < 0) covered++;
          highest = Math.max(highest, clearance);
          if (clearance < worst.clearance) worst = { clearance: +clearance.toFixed(5), x: +p.x.toFixed(4), y: +p.y.toFixed(4), z: +p.z.toFixed(4) };
        }
      }
      out[detail][name] = { samples, covered, floating, maxClearance: +highest.toFixed(5), worst };
    }
    probe.material.dispose();
    releaseFood(food);
  }
  return out;
}
