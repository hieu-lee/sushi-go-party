import * as THREE from 'three';
import { Builder, Expression, M, Recipe, V3, deform, lathe, noise3, paint } from '../food-core';

function shrimp(b: Builder, at: V3, rotY: number, expr: Expression): void {
  const g = b.group(at, [0, rotY, 0]);
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.34, 0.11, 0), new THREE.Vector3(-0.16, 0.2, 0), new THREE.Vector3(0.06, 0.2, 0), new THREE.Vector3(0.22, 0.14, 0), new THREE.Vector3(0.3, 0.08, 0),
  ]);
  const tubular = 48, radial = 20;
  const body = new THREE.TubeGeometry(curve, tubular, 1, radial, false);
  const pos = body.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const seg = Math.floor(i / (radial + 1));
    const t = seg / tubular;
    const c = curve.getPointAt(Math.min(1, t));
    v.fromBufferAttribute(pos, i).sub(c);
    const radius = 0.11 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.1 + t * 0.85)), 0.55) * (1 - 0.35 * t) + 0.018;
    const n = noise3((c.x + v.x) * 34, (c.y + v.y) * 34, v.z * 34);
    const n2 = noise3((c.x + v.x) * 90, (c.y + v.y) * 90, v.z * 90);
    const bump = 1 + 0.38 * Math.max(0, n - 0.42) + 0.12 * (n2 - 0.5);
    v.multiplyScalar(radius * bump).add(c);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  body.computeVertexNormals();
  const golden = new THREE.Color('#f2b24a'), brown = new THREE.Color('#c4741f'), pale = new THREE.Color('#ffe09a');
  paint(body, (p) => {
    const n = noise3(p.x * 40, p.y * 40, p.z * 40);
    return golden.clone().lerp(n > 0.55 ? brown : pale, Math.min(1, Math.abs(n - 0.5) * 2.2));
  });
  b.add(body, M.batter(), [0, 0, 0], [0, 0, 0], [1, 1, 1], g);
  const fin = new THREE.SphereGeometry(1, 12, 8).scale(0.1, 0.05, 0.035);
  b.add(new THREE.ConeGeometry(0.035, 0.08, 10), M.tail(), [0.33, 0.07, 0], [0, 0, -1.2], [1, 1, 1], g);
  b.add(fin, M.tail(), [0.41, 0.1, 0.03], [0.3, 0.4, 0.7], [1, 1, 1], g);
  b.add(fin, M.tail(), [0.41, 0.08, -0.03], [-0.3, -0.4, 0.4], [1, 1, 1], g);
  b.add(fin, M.tail(), [0.43, 0.04, 0], [0, 0, 0.05], [0.8, 1, 1], g);
  b.face({ at: [-0.17, 0.2, 0.12], normal: [0, 0.15, 1], size: 0.12, expr }, g);
}

export const tempura: Recipe = (b) => {
  const basket = lathe([[0, 0], [0.38, 0], [0.42, 0.03], [0.46, 0.1], [0.44, 0.11], [0.4, 0.05], [0, 0.04]], 40);
  b.add(basket, M.darkWood(), [0, 0, 0]);
  const paper = deform(new THREE.CircleGeometry(0.42, 6, 0.3).rotateX(-Math.PI / 2), (v) => (v.y += 0.03 * Math.sin(v.x * 9) * Math.cos(v.z * 9)));
  b.add(paper, M.cream(), [0, 0.06, 0]);
  shrimp(b, [-0.02, 0.05, 0.12], 0.15, 'happy');
  shrimp(b, [0.04, 0.1, -0.1], -0.22, 'smile');
};
