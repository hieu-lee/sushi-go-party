import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { M, Recipe, deform, paint } from '../food-core';

export const dumpling: Recipe = (b) => {
  b.add(new RoundedBoxGeometry(0.86, 0.06, 0.64, 2, 0.025), M.lacquerRed(), [0, 0.03, 0]);
  const lettuce = deform(new THREE.CircleGeometry(0.36, 40, 0, Math.PI * 2).rotateX(-Math.PI / 2), (v) => {
    const a = Math.atan2(v.z, v.x);
    const d = Math.hypot(v.x, v.z);
    v.y += 0.04 * Math.sin(a * 11) * (d / 0.36) + 0.06 * (d / 0.36) * (d / 0.36);
  });
  b.add(lettuce, M.lettuce(), [0, 0.065, 0], [0, 0, 0], [1.15, 1, 0.9]);
  const body = deform(new THREE.SphereGeometry(1, 64, 32), (v) => {
    const up = Math.max(0, v.y);
    const x = v.x, z = v.z;
    v.x = x * 0.4;
    v.z = z * 0.24 * (1 - 0.35 * up * up);
    v.y = v.y > 0 ? v.y * 0.26 + Math.pow(up, 8) * 0.07 : v.y * 0.07;
    v.z += Math.sin(x * 26) * 0.022 * Math.pow(up, 4);
    v.y += Math.abs(Math.sin(x * 26)) * 0.018 * Math.pow(up, 6);
  });
  const skin = new THREE.Color('#f7e8c6'), crisp = new THREE.Color('#c98b3d');
  paint(body, (p) => skin.clone().lerp(crisp, THREE.MathUtils.clamp(1 - (p.y + 0.06) / 0.08, 0, 1) * 0.9));
  b.add(body, M.gyoza(), [0, 0.13, 0]);
  b.face({ at: [0, 0.2, 0.215], normal: [0, 0.35, 1], size: 0.15, expr: 'happy' });
};
