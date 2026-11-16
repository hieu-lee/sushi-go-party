import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { M, Recipe } from '../food-core';

export const menuProp: Recipe = (b) => {
  const page = new THREE.PlaneGeometry(0.42, 0.56);
  const coverGeo = new RoundedBoxGeometry(0.44, 0.58, 0.02, 2, 0.008);
  const hinge = b.group([0, 0.02, -0.05], [0, 0, 0]);
  const left = b.group([0, 0, 0], [0, -0.5, 0], 1, hinge);
  const right = b.group([0, 0, 0], [0, 0.5, 0], 1, hinge);
  b.add(coverGeo, M.menuCover(), [-0.22, 0.29, -0.012], [-0.15, 0, 0], [1, 1, 1], left);
  b.add(coverGeo, M.menuCover(), [0.22, 0.29, -0.012], [-0.15, 0, 0], [1, 1, 1], right);
  const leftPage = page.clone();
  const uv = leftPage.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 0.5);
  const rightPage = page.clone();
  const uv2 = rightPage.getAttribute('uv');
  for (let i = 0; i < uv2.count; i++) uv2.setX(i, 0.5 + uv2.getX(i) * 0.5);
  b.add(leftPage, M.menuPage(), [-0.22, 0.29, 0.002], [-0.15, 0, 0], [1, 1, 1], left);
  b.add(rightPage, M.menuPage(), [0.22, 0.29, 0.002], [-0.15, 0, 0], [1, 1, 1], right);
  b.add(new THREE.CylinderGeometry(0.014, 0.014, 0.58, 8), M.lacquerBlack(), [0, 0.29, -0.02], [-0.15, 0, 0], [1, 1, 1], hinge);
};
