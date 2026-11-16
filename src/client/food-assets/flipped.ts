import * as THREE from 'three';
import { M, Recipe, deform } from '../food-core';

export const flipped: Recipe = (b) => {
  const pail = deform(new THREE.BoxGeometry(0.5, 0.46, 0.4, 4, 4, 4), (v) => {
    const t = (v.y + 0.23) / 0.46;
    v.x *= 0.78 + 0.22 * t;
    v.z *= 0.78 + 0.22 * t;
    v.y += 0.23;
  });
  b.add(pail, M.kraft(), [0, 0, 0]);
  b.add(new THREE.BoxGeometry(0.5, 0.012, 0.22), M.kraft(), [0, 0.5, 0.08], [0.45, 0, 0]);
  b.add(new THREE.BoxGeometry(0.5, 0.012, 0.22), M.kraft(), [0, 0.5, -0.08], [-0.45, 0, 0]);
  b.add(new THREE.TorusGeometry(0.26, 0.008, 6, 32, Math.PI), M.metal(), [0, 0.5, 0], [0, Math.PI / 2, 0]);
  b.add(new THREE.CircleGeometry(0.09, 24), M.coral(), [0, 0.22, 0.205], [-0.08, 0, 0]);
  b.face({ at: [0, 0.32, 0.215], normal: [0, -0.1, 1], size: 0.13, expr: 'sleepy', blush: true });
};
