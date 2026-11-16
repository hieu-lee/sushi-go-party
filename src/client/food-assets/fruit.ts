import * as THREE from 'three';
import { Builder, Expression, M, Recipe, V3, ellipsoid, extrudeCentered, lathe } from '../food-core';

type FruitKind = 'watermelon' | 'orange' | 'pineapple';

const FRUIT_PAIRS: readonly (readonly [FruitKind, FruitKind])[] = [
  ['watermelon', 'watermelon'], ['orange', 'orange'], ['pineapple', 'pineapple'], ['watermelon', 'orange'], ['watermelon', 'pineapple'], ['orange', 'pineapple'],
];

function fruitPiece(b: Builder, kind: FruitKind, at: V3, rotY: number, expr: Expression): void {
  const g = b.group(at, [0, rotY, 0]);
  if (kind === 'watermelon') {
    const arc = (r0: number, r1: number): THREE.Shape => {
      const s = new THREE.Shape();
      s.absarc(0, 0.46, r1, -Math.PI * 0.76, -Math.PI * 0.24, false);
      if (r0 <= 0) s.lineTo(0, 0.46);
      else s.absarc(0, 0.46, r0, -Math.PI * 0.24, -Math.PI * 0.76, true);
      s.closePath();
      return s;
    };
    b.add(extrudeCentered(arc(0, 0.4), 0.12, 0.014, 24), M.melonFlesh(), [0, 0, 0], [0, 0, 0], [1, 1, 1], g);
    b.add(extrudeCentered(arc(0.395, 0.425), 0.13, 0.01, 28), M.melonRind(), [0, 0, 0], [0, 0, 0], [1, 1, 1], g);
    b.add(extrudeCentered(arc(0.42, 0.455), 0.14, 0.01, 28), M.melonSkin(), [0, 0, 0], [0, 0, 0], [1, 1, 1], g);
    const seedGeo = ellipsoid(0.014, 0.024, 0.008, 8, 6);
    for (const [x, y] of [[-0.11, 0.25], [0.11, 0.25], [-0.17, 0.14], [0.17, 0.14], [0, 0.12]] as const) b.add(seedGeo, M.melonSeed(), [x, y, 0.076], [0, 0, x * 2]);
    b.face({ at: [0, 0.32, 0.076], normal: [0, 0, 1], size: 0.1, expr }, g);
  } else if (kind === 'orange') {
    const og = b.group([0, 0.21, 0], [-0.25, 0, 0], 1, g);
    b.add(new THREE.SphereGeometry(0.21, 36, 24, Math.PI, Math.PI), M.orange(), [0, 0, 0], [0, 0, 0], [1, 1, 1], og);
    b.add(new THREE.CircleGeometry(0.21, 40), M.pith(), [0, 0, 0.002], [0, 0, 0], [1, 1, 1], og);
    for (let i = 0; i < 8; i++) {
      const seg = new THREE.CircleGeometry(0.175, 8, (i / 8) * Math.PI * 2 + 0.05, Math.PI / 4 - 0.1);
      b.add(seg, M.orangeFlesh(), [0, 0, 0.006], [0, 0, 0], [1, 1, 1], og);
    }
    b.face({ at: [0, 0.0, 0.01], normal: [0, 0, 1], size: 0.1, expr, blush: true }, og);
  } else {
    b.add(ellipsoid(0.17, 0.25, 0.17, 32, 20), M.pineapple(), [0, 0.25, 0], [0, 0, 0], [1, 1, 1], g);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      b.add(new THREE.ConeGeometry(0.035, 0.26 + (i % 3) * 0.06, 4), M.crown(), [Math.cos(a) * 0.03, 0.56, Math.sin(a) * 0.03], [Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35], [1, 1, 0.35], g);
    }
    b.face({ at: [0, 0.24, 0.168], normal: [0, 0, 1], size: 0.12, expr, rim: false }, g);
  }
}

export const fruit: Recipe = (b, variant) => {
  const pair = FRUIT_PAIRS[variant !== undefined && variant >= 0 && variant < FRUIT_PAIRS.length ? variant : 3] ?? FRUIT_PAIRS[3] ?? ['watermelon', 'orange'];
  b.add(lathe([[0, 0], [0.43, 0], [0.48, 0.03], [0.5, 0.06], [0, 0.04]], 48), M.ivory(), [0, 0, 0]);
  b.add(new THREE.TorusGeometry(0.47, 0.012, 8, 48).rotateX(Math.PI / 2), M.coral(), [0, 0.045, 0]);
  fruitPiece(b, pair[0], [-0.21, 0.04, 0.02], 0.25, 'happy');
  fruitPiece(b, pair[1], [0.21, 0.04, -0.02], -0.25, 'smile');
};
