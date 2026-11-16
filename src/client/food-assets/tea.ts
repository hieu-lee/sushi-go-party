import * as THREE from 'three';
import { M, Recipe, lathe, paint } from '../food-core';

export const tea: Recipe = (b) => {
  const cup = lathe([[0, 0], [0.19, 0], [0.205, 0.02], [0.24, 0.48], [0.225, 0.49], [0.205, 0.07], [0, 0.07]], 48);
  const deep = new THREE.Color('#1b5e4d'), jade = new THREE.Color('#79b79a'), cream = new THREE.Color('#e7ecd6');
  paint(cup, (p) => (p.y < 0.12 ? deep.clone().lerp(jade, p.y / 0.12) : jade.clone().lerp(cream, Math.min(1, (p.y - 0.12) / 0.36) * 0.5)));
  b.add(cup, M.teaGlaze(), [0, 0, 0]);
  b.add(new THREE.CircleGeometry(0.22, 40).rotateX(-Math.PI / 2), M.teaLiquid(), [0, 0.42, 0]);
  b.add(new THREE.TorusGeometry(0.236, 0.01, 8, 48).rotateX(Math.PI / 2), M.emerald(), [0, 0.47, 0]);
  b.face({ at: [0, 0.22, 0.217], normal: [0, -0.08, 1], size: 0.18, expr: 'wink' });
};
