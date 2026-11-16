import * as THREE from 'three';
import { M, Recipe, lathe } from '../food-core';

export const soySauce: Recipe = (b) => {
  const bottle = lathe([[0, 0], [0.2, 0], [0.24, 0.05], [0.25, 0.24], [0.22, 0.36], [0.12, 0.47], [0.085, 0.55], [0.085, 0.6], [0, 0.6]], 44);
  b.add(bottle, M.soy(), [0, 0, 0]);
  const cap = lathe([[0, 0.58], [0.11, 0.58], [0.12, 0.62], [0.105, 0.7], [0.05, 0.72], [0.03, 0.76], [0, 0.765]], 36);
  b.add(cap, M.lacquerRed(), [0, 0, 0]);
  b.add(new THREE.CylinderGeometry(0.012, 0.018, 0.09, 8), M.lacquerRed(), [0.07, 0.75, 0], [0, 0, -0.9]);
  b.add(new THREE.CylinderGeometry(0.2, 0.2, 0.12, 40, 1, true), M.ivory(), [0, 0.15, 0], [0, 0, 0], [1.24, 1, 1.24]);
  b.add(new THREE.CircleGeometry(0.07, 24), M.coral(), [0, 0.15, 0.25]);
  b.face({ at: [0, 0.31, 0.243], normal: [0, 0.1, 1], size: 0.15, expr: 'smile', rim: true });
};
