import * as THREE from 'three';
import { Expression, M, Recipe, clipBelow, ellipsoid, extrudeCentered, roundedPolygon } from '../food-core';

const ONIGIRI_OUTLINES: [number, number][][] = [
  [],
  [[0, 0.62], [-0.37, 0], [0.37, 0]],
  [[-0.29, 0], [0.29, 0], [0.29, 0.58], [-0.29, 0.58]],
  [[-0.42, 0], [0.42, 0], [0.42, 0.46], [-0.42, 0.46]],
];

export const onigiri: Recipe = (b, variant) => {
  const shapeIndex = variant === 1 || variant === 2 || variant === 3 ? variant : 0;
  let outline: THREE.Shape;
  if (shapeIndex === 0) {
    outline = new THREE.Shape();
    outline.absarc(0, 0.31, 0.31, 0, Math.PI * 2, false);
  } else {
    outline = roundedPolygon(ONIGIRI_OUTLINES[shapeIndex] ?? [], shapeIndex === 1 ? 0.11 : 0.08);
  }
  const g = b.group([0, 0, 0], [0, 0, 0], 0.86);
  const depth = 0.22, bevel = 0.06;
  const body = extrudeCentered(outline, depth, bevel, 28);
  body.translate(0, bevel, 0);
  b.rice(`onigiri-${shapeIndex}`, body, 900, [0, 0, 0], [0, 0, 0], g, -2);
  const pts = outline.getPoints(48);
  const cut = shapeIndex === 1 ? 0.2 : shapeIndex === 3 ? 0.2 : 0.24;
  const band = clipBelow(pts, cut);
  const noriShape = new THREE.Shape(band);
  const nori = extrudeCentered(noriShape, depth + 0.02, bevel + 0.012, 12);
  nori.translate(0, bevel, 0);
  b.add(nori, M.nori(), [0, 0, 0], [0, 0, 0], [1.012, 1, 1], g);
  const centreY = shapeIndex === 1 ? 0.3 : shapeIndex === 3 ? 0.33 : 0.4;
  const exprs: Expression[] = ['smile', 'happy', 'calm', 'sleepy'];
  b.face({ at: [0, centreY + bevel, depth / 2 + bevel + 0.006], normal: [0, 0, 1], size: shapeIndex === 1 ? 0.15 : 0.18, expr: exprs[shapeIndex] ?? 'smile' }, g);
  if (shapeIndex === 0) {
    const ume = ellipsoid(0.05, 0.045, 0.03, 12, 8);
    b.add(ume, M.strawberry(), [0, 0.6 + bevel, depth / 2 + bevel - 0.01], [0, 0, 0], [1, 1, 1], g);
  }
};
