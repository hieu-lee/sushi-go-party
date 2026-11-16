import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { M, Recipe, V3, deform, ellipsoid, lathe } from '../food-core';

export const tofu: Recipe = (b) => {
  const dish = lathe([[0, 0], [0.4, 0], [0.44, 0.02], [0.47, 0.1], [0.44, 0.1], [0.38, 0.04], [0, 0.04]], 4);
  b.add(dish, M.lacquerRed(), [0, 0, 0], [0, Math.PI / 4, 0]);
  b.add(new THREE.CircleGeometry(0.36, 4).rotateX(-Math.PI / 2), M.soyLiquid(), [0, 0.06, 0], [0, Math.PI / 4, 0]);
  b.add(new RoundedBoxGeometry(0.44, 0.38, 0.42, 4, 0.06), M.tofu(), [0, 0.25, 0]);
  const ring = new THREE.TorusGeometry(0.022, 0.009, 6, 12);
  const rings: V3[] = [];
  for (let i = 0; i < 9; i++) rings.push([(b.random() - 0.5) * 0.24, 0.445, (b.random() - 0.5) * 0.24]);
  for (const p of rings) b.add(ring, M.scallion(), p, [Math.PI / 2 + (b.random() - 0.5) * 0.6, 0, b.random()]);
  b.add(deform(ellipsoid(0.06, 0.03, 0.06, 12, 8), (v) => (v.y += 0.01 * Math.sin(v.x * 60))), M.salmon(), [0.05, 0.45, 0.03]);
  b.face({ at: [0, 0.24, 0.211], normal: [0, 0, 1], size: 0.2, expr: 'calm' });
};
