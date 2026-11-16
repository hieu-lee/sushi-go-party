import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Expression, M, Recipe, deform, ellipsoid } from '../food-core';

export const sashimi: Recipe = (b) => {
  b.add(new RoundedBoxGeometry(0.92, 0.06, 0.52, 2, 0.02), M.wood(), [0, 0.09, 0]);
  b.add(new THREE.BoxGeometry(0.06, 0.07, 0.48), M.darkWood(), [-0.36, 0.035, 0]);
  b.add(new THREE.BoxGeometry(0.06, 0.07, 0.48), M.darkWood(), [0.36, 0.035, 0]);
  const leaf = deform(new THREE.CircleGeometry(0.2, 18).scale(1.5, 1, 1).rotateX(-Math.PI / 2), (v) => (v.y += 0.04 * (v.x * v.x * 6)));
  b.add(leaf, M.leaf(), [-0.12, 0.13, -0.06], [0.2, 0.3, 0]);
  const slice = new RoundedBoxGeometry(0.28, 0.1, 0.17, 3, 0.04);
  const fish = [M.salmon(), M.tuna(), M.salmon()];
  const exprs: Expression[] = ['smile', 'happy', 'wink'];
  for (let i = 0; i < 3; i++) {
    const x = -0.24 + i * 0.24;
    b.add(slice, fish[i] ?? M.salmon(), [x, 0.2, 0.02], [0, 0, -0.42]);
    b.face({ at: [x + 0.01, 0.2, 0.108], normal: [0, 0, 1], size: 0.1, expr: exprs[i] ?? 'smile' });
  }
  b.add(deform(ellipsoid(0.05, 0.04, 0.05, 12, 8), (v) => (v.y += 0.02 * Math.sin(Math.atan2(v.z, v.x) * 3))), M.wasabi(), [0.32, 0.15, -0.16]);
};
