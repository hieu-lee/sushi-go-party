// Audit probe: scoreRound's greedy "layer" onigiri scoring equals the best partition into unique-shape sets (brute force, counts 0..4 per shape).
import assert from 'node:assert/strict';
import { scoreRound } from '../../../src/game/scoring';
import type { PlayedCard } from '../../../src/game/types';

const PTS = [0, 1, 4, 9, 16];
const memo = new Map<string, number>();
function best(counts: number[]): number {
  if (counts.every((c) => c === 0)) return 0;
  const key = counts.join(',');
  if (memo.has(key)) return memo.get(key)!;
  let top = 0;
  for (let mask = 1; mask < 16; mask++) {
    const idx = [0, 1, 2, 3].filter((i) => mask & (1 << i));
    if (idx.some((i) => counts[i] === 0)) continue;
    const next = counts.slice();
    for (const i of idx) next[i]!--;
    top = Math.max(top, PTS[idx.length]! + best(next));
  }
  memo.set(key, top);
  return top;
}
let checked = 0;
for (let a = 0; a <= 4; a++) for (let b = 0; b <= 4; b++) for (let c = 0; c <= 4; c++) for (let d = 0; d <= 4; d++) {
  const counts = [a, b, c, d];
  const played: PlayedCard[] = [];
  counts.forEach((n, shape) => { for (let i = 0; i < n; i++) played.push({ id: `${shape}-${i}`, type: 'onigiri', variant: shape, as: { type: 'onigiri', variant: shape }, flipped: false, turn: 1 }); });
  const items = scoreRound([{ id: 'p', played }, { id: 'q', played: [] }], 0, 'maki-roll').get('p')!.filter((i) => i.dish === 'onigiri');
  assert.equal(items.reduce((s, i) => s + i.points, 0), best(counts), `counts ${counts}`);
  checked++;
}
console.log(`ok: ${checked} onigiri multisets match brute force`);
