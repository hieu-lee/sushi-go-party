import * as THREE from 'three';
import { M, Recipe, deform, lathe } from '../food-core';

export const wasabi: Recipe = (b) => {
  const leafDish = deform(new THREE.CircleGeometry(0.42, 40).rotateX(-Math.PI / 2), (v) => {
    const d = Math.hypot(v.x / 1.2, v.z);
    v.y += 0.07 * d * d * 5;
  });
  leafDish.scale(1.2, 1, 0.9);
  b.add(new THREE.CylinderGeometry(0.44, 0.38, 0.04, 40), M.pinkDish(), [0, 0.02, 0], [0, 0, 0], [1.15, 1, 0.95]);
  b.add(leafDish, M.pinkDish(), [0, 0.04, 0]);
  const blob = lathe(Array.from({ length: 16 }, (_, i): [number, number] => {
    const t = i / 15;
    return [0.27 * Math.pow(1 - t, 0.7) * (1 + 0.1 * Math.sin(t * 9)), t * 0.36];
  }), 48);
  deform(blob, (v) => {
    const a = Math.atan2(v.z, v.x);
    const k = 1 + 0.08 * Math.sin(a * 3 + v.y * 16);
    v.x *= k;
    v.z *= k;
  });
  b.add(blob, M.wasabi(), [0, 0.05, 0]);
  b.face({ at: [0, 0.15, 0.24], normal: [0, 0.4, 1], size: 0.15, expr: 'calm' });
};
