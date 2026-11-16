import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { M, Recipe, deform, nigiriRice, noriBand, slab } from '../food-core';

export const nigiri: Recipe = (b, variant) => {
  const kind = variant === 1 ? 'egg' : variant === 3 ? 'squid' : 'salmon';
  nigiriRice(b, kind);
  if (kind === 'egg') {
    const egg = new RoundedBoxGeometry(0.8, 0.17, 0.44, 3, 0.05);
    deform(egg, (v) => (v.y -= 0.18 * Math.pow(v.x / 0.4, 2)));
    b.add(egg, M.tamago(), [0, 0.34, 0], [0, 0, 0]);
    noriBand(b, 0.13, 0.235, 0.25, [0, 0.19, 0]);
  } else if (kind === 'salmon') {
    b.add(slab(0.92, 0.5, 0.11, 0.16), M.salmon(), [0, 0.33, 0], [0, 0.18, 0]);
  } else {
    b.add(slab(0.9, 0.48, 0.08, 0.15, 0.25), M.squid(), [0, 0.32, 0]);
    const tentacle = new THREE.CapsuleGeometry(0.025, 0.12, 4, 8);
    for (let i = 0; i < 3; i++) b.add(tentacle, M.squid(), [0.42, 0.16, -0.1 + i * 0.1], [0, 0, 1.2 + i * 0.1]);
  }
  b.face({ at: [0, 0.14, 0.205], normal: [0, 0.15, 1], size: 0.2, expr: kind === 'squid' ? 'oh' : kind === 'egg' ? 'happy' : 'smile' });
};
