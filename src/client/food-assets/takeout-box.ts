import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { M, Recipe, deform, ellipsoid, sharedBox, slab } from '../food-core';

export const takeoutBox: Recipe = (b) => {
  const outer = new RoundedBoxGeometry(0.78, 0.18, 0.56, 2, 0.03);
  b.add(outer, M.lacquerRed(), [0, 0.09, 0]);
  b.add(new THREE.BoxGeometry(0.72, 0.01, 0.5), M.lacquerBlack(), [0, 0.172, 0]);
  b.add(new THREE.BoxGeometry(0.02, 0.05, 0.5), M.lacquerRed(), [0.05, 0.19, 0]);
  b.add(new THREE.BoxGeometry(0.33, 0.05, 0.02), M.lacquerRed(), [0.22, 0.19, 0]);
  b.rice('bento-rice', deform(ellipsoid(0.15, 0.06, 0.2, 20, 12), (v) => (v.y = Math.max(v.y, 0))), 900, [-0.17, 0.17, 0]);
  b.add(sharedBox(), M.strawberry(), [-0.17, 0.235, 0], [0, 0, 0], [0.05, 0.04, 0.05]);
  b.add(new RoundedBoxGeometry(0.12, 0.08, 0.1, 2, 0.02), M.tamago(), [0.15, 0.22, 0.12]);
  b.add(new RoundedBoxGeometry(0.12, 0.08, 0.1, 2, 0.02), M.tamago(), [0.28, 0.22, 0.12]);
  b.add(slab(0.24, 0.12, 0.05, 0.01), M.salmon(), [0.2, 0.21, -0.12], [0, 0.3, 0]);
  b.add(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 20), M.kamaboko(), [0.32, 0.21, -0.1], [Math.PI / 2, 0, 0]);
  b.add(new RoundedBoxGeometry(0.8, 0.05, 0.58, 2, 0.02), M.lacquerRed(), [0, 0.12, -0.36], [-1.25, 0, 0]);
  b.face({ at: [0, 0.09, 0.282], normal: [0, 0, 1], size: 0.15, expr: 'happy', rim: true });
};
