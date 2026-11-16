import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { M, Recipe, deform, lathe, noise3 } from '../food-core';

export const greenTeaIceCream: Recipe = (b) => {
  const bowl = lathe([[0, 0], [0.14, 0], [0.15, 0.03], [0.32, 0.12], [0.4, 0.26], [0.38, 0.27], [0.3, 0.14], [0, 0.07]], 48);
  b.add(bowl, M.ivory(), [0, 0, 0]);
  b.add(new THREE.TorusGeometry(0.39, 0.012, 8, 48).rotateX(Math.PI / 2), M.emerald(), [0, 0.265, 0]);
  const scoop = deform(new THREE.SphereGeometry(0.17, 36, 24), (v) => {
    if (v.y < -0.02) {
      const a = Math.atan2(v.z, v.x);
      v.x *= 1.06 + 0.06 * Math.sin(a * 9);
      v.z *= 1.06 + 0.06 * Math.sin(a * 9);
      v.y = -0.02 - (v.y + 0.02) * -0.25;
    }
    const n = noise3(v.x * 30, v.y * 30, v.z * 30) - 0.5;
    v.multiplyScalar(1 + n * 0.06);
  });
  b.add(scoop, M.matcha(), [-0.1, 0.27, 0.05]);
  b.add(scoop, M.matcha(), [0.12, 0.26, -0.04], [0, 1, 0], [0.92, 0.92, 0.92]);
  const petal = new THREE.CircleGeometry(0.05, 12).scale(0.6, 1, 1).translate(0, 0.045, 0);
  const flower = b.group([0.14, 0.43, 0.04], [-1.1, 0, 0.3]);
  for (let i = 0; i < 5; i++) b.add(petal, M.sakura(), [0, 0, 0], [0, 0, (i / 5) * Math.PI * 2], [1, 1, 1], flower);
  b.add(new THREE.SphereGeometry(0.018, 8, 6), M.seed(), [0, 0, 0.01], [0, 0, 0], [1, 1, 1], flower);
  b.add(new RoundedBoxGeometry(0.04, 0.012, 0.36, 2, 0.005), M.wood(), [0.24, 0.36, -0.05], [0.5, 0.6, 0.3]);
  b.face({ at: [-0.1, 0.28, 0.215], normal: [0, 0.1, 1], size: 0.15, expr: 'happy' });
};
