import * as THREE from 'three';
import { Builder, Expression, M, Recipe, V3, deform, sharedBox } from '../food-core';

function makiPiece(b: Builder, at: V3, filling: 'salmon' | 'tuna' | 'cucumber', expr: Expression, face = true, scale = 1): void {
  const g = b.group(at, [0, 0, 0], scale);
  const r = 0.25, h = 0.34;
  b.add(new THREE.CylinderGeometry(r, r, h, 40, 1, true), M.nori(), [0, h / 2, 0], [0, 0, 0], [1, 1, 1], g);
  const ring = new THREE.RingGeometry(0.105, r - 0.012, 40, 1).rotateX(-Math.PI / 2);
  b.rice('maki-top', deform(ring.clone(), (v) => (v.y += 0.012 * Math.sin(v.x * 40) * Math.cos(v.z * 40))), 1400, [0, h + 0.002, 0], [0, 0, 0], g, 0.5);
  b.add(new THREE.CylinderGeometry(r - 0.006, r - 0.006, 0.01, 40), M.riceCore(), [0, h - 0.004, 0], [0, 0, 0], [1, 1, 1], g);
  const fillMat = filling === 'salmon' ? M.salmon() : filling === 'tuna' ? M.tuna() : M.cucumberIn();
  b.add(new THREE.CylinderGeometry(0.105, 0.105, h + 0.02, 24), fillMat, [0, h / 2 + 0.005, 0], [0, 0, 0], [1, 1, 1], g);
  if (filling !== 'cucumber') b.add(sharedBox(), M.cucumber(), [0.045, h + 0.012, -0.03], [0, 0.4, 0], [0.06, 0.02, 0.05], g);
  if (face) b.face({ at: [0, h * 0.48, r], normal: [0, 0, 1], size: 0.14, expr, rim: true }, g);
}

export const makiRoll: Recipe = (b, variant) => {
  const count = variant === 3 ? 3 : variant === 2 ? 2 : 1;
  const fillings = ['salmon', 'tuna', 'cucumber'] as const;
  const exprs: Expression[] = ['smile', 'happy', 'wink'];
  const spots: V3[][] = [[[0, 0, 0]], [[-0.22, 0, 0.04], [0.22, 0, -0.04]], [[-0.3, 0, 0.12], [0.3, 0, 0.12], [0, 0, -0.22]]];
  (spots[count - 1] ?? []).forEach((p, i) => makiPiece(b, p, fillings[i % 3] ?? 'salmon', exprs[i % 3] ?? 'smile', true, count === 1 ? 1.25 : count === 2 ? 1.05 : 0.95));
};
