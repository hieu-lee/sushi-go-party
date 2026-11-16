import * as THREE from 'three';
import { Builder, Expression, M, Recipe, V3, sharedBox, sharedLowSphere } from '../food-core';

function uramakiPiece(b: Builder, at: V3, expr: Expression, scale: number, tilt = 0): void {
  const g = b.group(at, [tilt, 0, 0], scale);
  const r = 0.24, h = 0.3;
  const side = new THREE.CylinderGeometry(r, r, h, 40, 6, true);
  b.rice('uramaki-side', side, 1100, [0, h / 2, 0], [0, 0, 0], g, -2);
  const top = new THREE.CylinderGeometry(r, r, 0.01, 40);
  b.add(top, M.riceCore(), [0, h, 0], [0, 0, 0], [1, 1, 1], g);
  b.rice('uramaki-top', new THREE.RingGeometry(0.15, r, 36, 1).rotateX(-Math.PI / 2), 1400, [0, h + 0.006, 0], [0, 0, 0], g, 0.5);
  b.add(new THREE.CylinderGeometry(0.15, 0.15, h + 0.016, 32, 1, true), M.nori(), [0, h / 2, 0], [0, 0, 0], [1, 1, 1], g);
  b.add(new THREE.CylinderGeometry(0.135, 0.135, h + 0.018, 32), M.riceCore(), [0, h / 2, 0], [0, 0, 0], [1, 1, 1], g);
  b.add(sharedBox(), M.avocado(), [-0.05, h + 0.01, 0.02], [0, 0.3, 0], [0.09, 0.02, 0.1], g);
  b.add(sharedBox(), M.crab(), [0.05, h + 0.012, -0.02], [0, -0.2, 0], [0.08, 0.02, 0.12], g);
  b.add(sharedBox(), M.cucumber(), [0.0, h + 0.011, 0.075], [0, 0, 0], [0.12, 0.018, 0.04], g);
  const dots: V3[] = [];
  for (let i = 0; i < 26; i++) {
    const a = b.random() * Math.PI * 2;
    const y = 0.03 + b.random() * (h - 0.05);
    dots.push([Math.cos(a) * (r + 0.012), y, Math.sin(a) * (r + 0.012)]);
  }
  b.sprinkle(sharedLowSphere(), M.tobiko(), dots, 0.016, g);
  const seeds: V3[] = [];
  for (let i = 0; i < 18; i++) {
    const a = b.random() * Math.PI * 2;
    seeds.push([Math.cos(a) * (r + 0.014), 0.03 + b.random() * (h - 0.05), Math.sin(a) * (r + 0.014)]);
  }
  b.sprinkle(sharedLowSphere(), M.sesame(), seeds, 0.012, g);
  b.face({ at: [0, h * 0.5, r + 0.02], normal: [0, 0, 1], size: 0.16, expr, rim: false }, g);
}

export const uramaki: Recipe = (b, variant) => {
  const count = variant === 5 ? 5 : variant === 4 ? 4 : 3;
  const exprs: Expression[] = ['happy', 'smile', 'wink', 'open', 'cat'];
  const layouts: Record<number, V3[]> = {
    3: [[-0.25, 0, 0.16], [0.25, 0, 0.16], [0, 0, -0.24]],
    4: [[-0.22, 0, 0.22], [0.22, 0, 0.22], [-0.22, 0, -0.22], [0.22, 0, -0.22]],
    5: [[-0.36, 0, 0.24], [0, 0, 0.3], [0.36, 0, 0.24], [-0.18, 0, -0.18], [0.18, 0, -0.18]],
  };
  const scale = count === 3 ? 0.92 : count === 4 ? 0.84 : 0.72;
  (layouts[count] ?? []).forEach((p, i) => uramakiPiece(b, p, exprs[i] ?? 'smile', scale));
};
