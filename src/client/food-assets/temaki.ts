import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { M, Recipe, V3, deform, ellipsoid, sharedLowSphere, slab } from '../food-core';

export const temaki: Recipe = (b) => {
  const g = b.group([0, 0.05, 0], [0.32, 0, 0]);
  const cone = new THREE.ConeGeometry(0.27, 0.78, 40, 1, true).rotateX(Math.PI).translate(0, 0.39, 0);
  b.add(cone, M.nori(), [0, 0, 0], [0, 0, 0], [1, 1, 1], g);
  const cap = deform(ellipsoid(0.25, 0.12, 0.25, 28, 14), (v) => (v.y = Math.max(v.y, -0.02)));
  b.rice('temaki-top', cap, 1200, [0, 0.74, 0], [0, 0, 0], g);
  b.add(slab(0.34, 0.16, 0.06, 0.02), M.salmon(), [-0.07, 0.86, 0.04], [0.2, 0.5, 1.1], [1, 1, 1], g);
  b.add(new RoundedBoxGeometry(0.04, 0.34, 0.04, 2, 0.01), M.cucumber(), [0.1, 0.9, -0.02], [0.2, 0, -0.3], [1, 1, 1], g);
  b.add(new RoundedBoxGeometry(0.04, 0.3, 0.04, 2, 0.01), M.cucumber(), [0.05, 0.9, -0.08], [-0.3, 0, -0.1], [1, 1, 1], g);
  b.add(new THREE.CircleGeometry(0.15, 20).scale(0.65, 1.15, 1), M.leaf(), [0.03, 0.92, -0.14], [-0.3, 0.2, 0.1], [1, 1, 1], g);
  const roe: V3[] = [];
  for (let i = 0; i < 22; i++) roe.push([0.06 + b.random() * 0.12, 0.8 + b.random() * 0.03, 0.02 + b.random() * 0.14]);
  b.sprinkle(sharedLowSphere(), M.tobiko(), roe, 0.022, g);
  b.face({ at: [0, 0.55, 0.205], normal: [0, 0.1, 1], size: 0.15, expr: 'happy', rim: true }, g);
  b.add(new RoundedBoxGeometry(0.62, 0.08, 0.36, 2, 0.03), M.wood(), [0, 0.04, -0.05]);
};
