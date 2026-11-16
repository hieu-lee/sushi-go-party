import * as THREE from 'three';
import { M, Recipe, lathe } from '../food-core';

export const specialOrder: Recipe = (b) => {
  for (let i = 0; i < 6; i++) {
    const r = 0.44 - i * 0.04;
    b.add(new THREE.TorusGeometry(r, 0.022, 8, 40, Math.PI), M.rainbow(i), [0, 0.06, -0.18], [0, 0, 0]);
  }
  b.add(lathe([[0, 0], [0.38, 0], [0.43, 0.03], [0.44, 0.05], [0, 0.05]], 44), M.ivory(), [0, 0, 0]);
  const dome = lathe(Array.from({ length: 14 }, (_, i): [number, number] => {
    const a = (i / 13) * (Math.PI / 2);
    return [Math.cos(a) * 0.33, 0.05 + Math.sin(a) * 0.3];
  }), 44);
  b.add(dome, M.silver(), [0, 0, 0]);
  b.add(new THREE.TorusGeometry(0.33, 0.014, 8, 44).rotateX(Math.PI / 2), M.coral(), [0, 0.06, 0]);
  b.add(new THREE.SphereGeometry(0.05, 16, 10), M.coral(), [0, 0.37, 0]);
  b.face({ at: [0, 0.2, 0.29], normal: [0, 0.45, 1], size: 0.16, expr: 'smile' });
};
