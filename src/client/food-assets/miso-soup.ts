import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { M, Recipe, deform, lathe } from '../food-core';

export const misoSoup: Recipe = (b) => {
  const bowl = lathe([[0, 0], [0.16, 0], [0.17, 0.04], [0.24, 0.07], [0.36, 0.22], [0.4, 0.42], [0.37, 0.43], [0.33, 0.24], [0.2, 0.1], [0, 0.08]], 48);
  b.add(bowl, M.lacquerRed(), [0, 0, 0]);
  b.add(lathe([[0.34, 0.33], [0.39, 0.38], [0.385, 0.405]], 48), M.lacquerBlack(), [0, 0.008, 0]);
  b.add(new THREE.CircleGeometry(0.35, 48).rotateX(-Math.PI / 2), M.miso(), [0, 0.36, 0]);
  const cube = new RoundedBoxGeometry(0.07, 0.05, 0.07, 2, 0.012);
  for (let i = 0; i < 6; i++) {
    const a = i * 1.1 + 0.3;
    const d = 0.08 + (i % 3) * 0.07;
    b.add(cube, M.tofu(), [Math.cos(a) * d, 0.37, Math.sin(a) * d], [0, a, 0]);
  }
  const wak = deform(new THREE.PlaneGeometry(0.14, 0.07, 6, 2).rotateX(-Math.PI / 2), (v) => (v.y += 0.012 * Math.sin(v.x * 50)));
  for (let i = 0; i < 4; i++) b.add(wak, M.wakame(), [(b.random() - 0.5) * 0.4, 0.365, (b.random() - 0.5) * 0.4], [0, b.random() * 3, 0]);
  const ring = new THREE.TorusGeometry(0.02, 0.008, 6, 12).rotateX(Math.PI / 2);
  for (let i = 0; i < 7; i++) b.add(ring, M.scallion(), [(b.random() - 0.5) * 0.45, 0.367, (b.random() - 0.5) * 0.45]);
  b.face({ at: [0, 0.27, 0.365], normal: [0, -0.15, 1], size: 0.19, expr: 'happy', rim: true });
};
