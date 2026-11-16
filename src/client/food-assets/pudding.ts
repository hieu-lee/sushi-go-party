import * as THREE from 'three';
import { Builder, M, Recipe, V3, deform, lathe, sharedLowSphere } from '../food-core';

function strawberry(b: Builder, at: V3, scale: number): void {
  const g = b.group(at, [0.2, 0, 0.15], scale);
  const berry = lathe(Array.from({ length: 14 }, (_, i): [number, number] => {
    const t = i / 13;
    return [Math.sin(t * Math.PI) * 0.09 * (0.6 + 0.4 * t), t * 0.17];
  }), 24);
  b.add(berry, M.strawberry(), [0, 0, 0], [0, 0, 0], [1, 1, 1], g);
  const seeds: V3[] = [];
  for (let i = 0; i < 12; i++) {
    const a = b.random() * Math.PI * 2;
    const t = 0.2 + b.random() * 0.6;
    const r = Math.sin(t * Math.PI) * 0.09 * (0.6 + 0.4 * t) + 0.002;
    seeds.push([Math.cos(a) * r, t * 0.17, Math.sin(a) * r]);
  }
  b.sprinkle(sharedLowSphere(), M.seed(), seeds, 0.008, g);
  for (let i = 0; i < 5; i++) b.add(new THREE.ConeGeometry(0.02, 0.07, 4), M.crown(), [0, 0.17, 0], [Math.PI / 2 - 0.5, (i / 5) * Math.PI * 2, 0], [1, 1, 0.4], g);
}

export const pudding: Recipe = (b) => {
  b.add(lathe([[0, 0], [0.38, 0], [0.42, 0.03], [0.43, 0.05], [0, 0.04]], 48), M.coral(), [0, 0, 0]);
  const flan = lathe([[0, 0.04], [0.3, 0.04], [0.31, 0.06], [0.25, 0.36], [0.23, 0.38], [0, 0.385]], 48);
  b.add(flan, M.custard(), [0, 0, 0]);
  const top = lathe([[0, 0.39], [0.235, 0.385], [0.25, 0.36], [0.26, 0.33], [0.25, 0.32], [0.23, 0.34], [0, 0.365]], 48);
  deform(top, (v) => {
    const a = Math.atan2(v.z, v.x);
    if (v.y < 0.37) v.y -= Math.max(0, Math.sin(a * 5)) * 0.06 * (0.37 - v.y) / 0.05;
  });
  b.add(top, M.caramel(), [0, 0, 0]);
  const swirl = lathe(Array.from({ length: 12 }, (_, i): [number, number] => {
    const t = i / 11;
    return [0.11 * (1 - t) * (1 + 0.15 * Math.sin(t * 12)), t * 0.12];
  }), 32);
  b.add(swirl, M.cream(), [0, 0.38, 0]);
  strawberry(b, [0, 0.46, 0], 0.9);
  b.add(new THREE.PlaneGeometry(0.1, 0.05), M.crown(), [0.1, 0.46, 0.02], [-0.8, 0.4, 0]);
  b.face({ at: [0, 0.18, 0.28], normal: [0, 0.18, 1], size: 0.17, expr: 'sleepy' });
};
