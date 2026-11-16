import { Recipe, deform, ellipsoid } from '../food-core';

export const fallback: Recipe = (b) => {
  const ball = deform(ellipsoid(0.3, 0.26, 0.28, 32, 20), (v) => (v.y = Math.max(v.y, -0.2) + 0.2));
  b.rice('fallback', ball, 900);
  b.face({ at: [0, 0.26, 0.27], normal: [0, 0.2, 1], size: 0.2, expr: 'oh' });
};
