import { M, Recipe, V3, nigiriRice, noriBand, sharedLowSphere, slab } from '../food-core';

export const eel: Recipe = (b) => {
  nigiriRice(b, 'eel');
  const fillet = slab(0.96, 0.5, 0.1, 0.15, 0.3);
  b.add(fillet, M.eel(), [0, 0.33, 0]);
  noriBand(b, 0.11, 0.235, 0.24, [0.08, 0.19, 0]);
  const seeds: V3[] = [];
  for (let i = 0; i < 16; i++) seeds.push([(b.random() - 0.5) * 0.6, 0.4 - 0.02 * b.random(), (b.random() - 0.5) * 0.3]);
  b.sprinkle(sharedLowSphere(), M.sesame(), seeds, 0.012);
  b.face({ at: [0, 0.14, 0.205], normal: [0, 0.15, 1], size: 0.2, expr: 'wink' });
};
