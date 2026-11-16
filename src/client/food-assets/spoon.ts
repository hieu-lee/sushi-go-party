import * as THREE from 'three';
import { Recipe, cached, deform } from '../food-core';

export const spoonProp: Recipe = (b) => {
  const bowl = deform(new THREE.SphereGeometry(1, 40, 20, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), (v) => {
    v.x *= 0.3;
    v.z *= 0.22;
    v.y *= 0.13;
    v.y += 0.13;
  });
  const g = b.group([-0.1, 0.0, 0.04], [0, 0.5, 0]);
  const shell = bowl.clone();
  const side = THREE.DoubleSide;
  const spoonMat = cached('spoon-glaze', () => new THREE.MeshPhysicalMaterial({ color: '#e0453a', roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1, side }));
  b.add(shell, spoonMat, [0, 0, 0], [0, 0, 0], [1, 1, 1], g);
  b.add(new THREE.TorusGeometry(1, 0.035, 8, 48).rotateX(Math.PI / 2), spoonMat, [0, 0.13, 0], [0, 0, 0], [0.3, 0.3, 0.22], g);
  const handle = new THREE.CylinderGeometry(0.035, 0.05, 0.42, 16).rotateZ(Math.PI / 2).scale(1, 0.55, 1);
  b.add(handle, spoonMat, [0.43, 0.17, 0], [0, 0, 0.3], [1, 1, 1], g);
  b.add(new THREE.SphereGeometry(0.045, 12, 8).scale(1, 0.55, 1), spoonMat, [0.63, 0.235, 0], [0, 0, 0], [1, 1, 1], g);
  b.face({ at: [0, 0.085, 0.212], normal: [0, -0.15, 1], size: 0.13, expr: 'happy' }, g);
};
