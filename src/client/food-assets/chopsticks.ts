import * as THREE from 'three';
import { M, Recipe, lathe } from '../food-core';

export const chopsticksProp: Recipe = (b) => {
  const cup = lathe([[0, 0], [0.2, 0], [0.215, 0.02], [0.23, 0.48], [0.215, 0.5], [0.2, 0.49], [0.19, 0.06], [0, 0.06]], 40);
  b.add(cup, M.wood(), [0, 0, 0]);
  b.add(new THREE.TorusGeometry(0.222, 0.012, 8, 40).rotateX(Math.PI / 2), M.coral(), [0, 0.38, 0]);
  const stick = new THREE.CylinderGeometry(0.014, 0.024, 0.95, 10);
  b.add(stick, M.lacquerRed(), [0.05, 0.62, -0.04], [0.06, 0, -0.18]);
  b.add(stick, M.lacquerRed(), [0.11, 0.6, 0.02], [-0.04, 0, -0.32]);
  b.add(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 10), M.ivory(), [0.15, 1.04, -0.02], [0, 0, -0.18]);
  b.face({ at: [0, 0.22, 0.225], normal: [0, 0, 1], size: 0.16, expr: 'smile' });
};
