import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as THREE from 'three';
import { Builder, Expression, M, Recipe, V3, ellipsoid, lathe, sharedTinyBox } from '../food-core';

function pod(b: Builder, at: V3, rotY: number, faceExpr: Expression | null): void {
  const g = b.group(at, [0, rotY, 0]);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const x = -0.2 + i * 0.2;
    parts.push(ellipsoid(0.13, 0.105, 0.11, 24, 14).translate(x, 0.1 + 0.02 * Math.sin(i * 1.6), 0));
  }
  parts.push(new THREE.CapsuleGeometry(0.09, 0.4, 6, 16).rotateZ(Math.PI / 2).scale(1, 0.95, 1).translate(0, 0.1, 0));
  const merged = mergeGeometries(parts.map((p) => p.toNonIndexed()), false);
  parts.forEach((p) => p.dispose());
  if (merged) b.add(merged, M.edamame(), [0, 0, 0], [0, 0, 0], [1, 1, 1], g);
  b.add(new THREE.ConeGeometry(0.03, 0.08, 6), M.edamame(), [-0.37, 0.12, 0], [0, 0, Math.PI / 2 + 0.3], [1, 1, 1], g);
  const salt: V3[] = [];
  for (let i = 0; i < 14; i++) salt.push([(b.random() - 0.5) * 0.5, 0.2 + b.random() * 0.02, (b.random() - 0.5) * 0.1]);
  b.sprinkle(sharedTinyBox(), M.salt(), salt, 0.012, g);
  if (faceExpr) {
    const exprs: Expression[] = [faceExpr, 'happy', 'smile'];
    for (let i = 0; i < 3; i++) b.face({ at: [-0.2 + i * 0.2, 0.11, 0.105], normal: [0, 0.1, 1], size: 0.085, expr: exprs[i] ?? 'smile' }, g);
  }
}

export const edamame: Recipe = (b) => {
  b.add(lathe([[0, 0], [0.42, 0], [0.47, 0.04], [0.5, 0.09], [0.47, 0.09], [0.42, 0.04], [0, 0.03]], 44), M.ivory(), [0, 0, 0], [0, 0, 0], [1, 1, 0.8]);
  pod(b, [0.02, 0.04, -0.1], 0.18, null);
  pod(b, [-0.02, 0.06, 0.08], -0.08, 'cat');
};
