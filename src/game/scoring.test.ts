import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { scoreDesserts, scoreRound } from './scoring';
import type { PlayedCard } from './types';
import { mkCard } from './testkit';

interface Opts {
  onWasabi?: string;
  flipped?: boolean;
  id?: string;
}

const pc = (spec: string, o: Opts = {}): PlayedCard => {
  const base = mkCard(spec, o.id);
  return {
    ...base,
    as: { type: base.type, ...(base.variant === undefined ? {} : { variant: base.variant }) },
    flipped: o.flipped ?? false,
    turn: 1,
    ...(o.onWasabi ? { onWasabi: o.onWasabi } : {}),
  };
};
const many = (spec: string, n: number) => Array.from({ length: n }, () => pc(spec));

const totals = (hands: Record<string, PlayedCard[]>, claimed = 0, roll = 'maki-roll') => {
  const result = scoreRound(Object.entries(hands).map(([id, played]) => ({ id, played })), claimed, roll);
  return Object.fromEntries([...result].map(([id, items]) => [id, items.reduce((n, i) => n + i.points, 0)]));
};

describe('nigiri and wasabi', () => {
  it('scores 1/2/3 and triples nigiri sitting on wasabi', () => {
    const hand = [pc('nigiri:1'), pc('nigiri:2'), pc('nigiri:3'), pc('wasabi', { id: 'w' }), pc('nigiri:3', { onWasabi: 'w' }), pc('wasabi')];
    assert.deepEqual(totals({ a: hand, b: [] }), { a: 1 + 2 + 3 + 9, b: 0 });
    assert.deepEqual(totals({ a: [pc('wasabi', { id: 'w' }), pc('nigiri:1', { onWasabi: 'w' })], b: [] }).a, 3);
    assert.deepEqual(totals({ a: [pc('wasabi', { id: 'w' }), pc('nigiri:2', { onWasabi: 'w' })], b: [] }).a, 6);
  });
});

describe('maki rolls', () => {
  it('official example: 5,5,3,1 icons scores 6,6,3,0 (tied first does not hide second)', () => {
    const maki = (...icons: number[]) => icons.map((n) => pc(`maki-roll:${n}`));
    assert.deepEqual(
      totals({ chris: maki(3, 2), meredith: maki(2, 2, 1), kerry: maki(3), andrew: maki(1) }),
      { chris: 6, meredith: 6, kerry: 3, andrew: 0 },
    );
  });

  it('scores 6/4/2 in 6-8 player games with ties sharing full points', () => {
    const maki = (...icons: number[]) => icons.map((n) => pc(`maki-roll:${n}`));
    const hands = { a: maki(3, 3), b: maki(3, 1), c: maki(2, 2), d: maki(2), e: maki(1), f: [] as PlayedCard[] };
    assert.deepEqual(totals(hands), { a: 6, b: 4, c: 4, d: 2, e: 0, f: 0 });
  });

  it('gives nothing to players with no maki', () => {
    assert.deepEqual(totals({ a: [], b: [] }), { a: 0, b: 0 });
  });
});

describe('temaki', () => {
  it('official example: most +4, fewest (including 0) -4, ties share', () => {
    assert.deepEqual(totals({ chris: many('temaki', 3), meredith: many('temaki', 2), kerry: [], andrew: [] }, 0, 'temaki'), { chris: 4, meredith: 0, kerry: -4, andrew: -4 });
  });

  it('two player game has no fewest penalty', () => {
    assert.deepEqual(totals({ a: many('temaki', 2), b: many('temaki', 1) }, 0, 'temaki'), { a: 4, b: 0 });
    assert.deepEqual(totals({ a: many('temaki', 1), b: [] }, 0, 'temaki'), { a: 4, b: 0 });
    assert.deepEqual(totals({ a: many('temaki', 1), b: many('temaki', 1) }, 0, 'temaki'), { a: 4, b: 4 });
    assert.deepEqual(totals({ a: [], b: [] }, 0, 'temaki'), { a: 4, b: 4 });
  });

  it('three or more tied players gain and lose the same points', () => {
    assert.deepEqual(totals({ a: many('temaki', 2), b: many('temaki', 2), c: many('temaki', 2) }, 0, 'temaki'), { a: 0, b: 0, c: 0 });
    assert.deepEqual(totals({ a: [], b: [], c: [] }, 0, 'temaki'), { a: 0, b: 0, c: 0 });
  });
});

describe('uramaki end of round', () => {
  it('leader scores the next unclaimed place; ties share it; none when all three are claimed', () => {
    const u = (n: number) => pc(`uramaki:${n}`);
    assert.deepEqual(totals({ a: [u(5), u(4)], b: [u(3)] }), { a: 8, b: 0 });
    assert.deepEqual(totals({ a: [u(5), u(4)], b: [u(5), u(4)], c: [u(3)] }, 0), { a: 8, b: 8, c: 0 });
    assert.deepEqual(totals({ a: [u(5)], b: [u(4)] }, 2), { a: 2, b: 0 });
    assert.deepEqual(totals({ a: [u(5)], b: [u(4)] }, 3), { a: 0, b: 0 });
    assert.deepEqual(totals({ a: [], b: [] }, 0), { a: 0, b: 0 });
  });
});

describe('appetizers', () => {
  it('tempura: pairs score 5 and a single scores 0', () => {
    assert.deepEqual(totals({ a: many('tempura', 5), b: many('tempura', 1) }).a, 10);
    assert.deepEqual(totals({ a: many('tempura', 1), b: [] }).a, 0);
  });

  it('sashimi: sets of three score 10', () => {
    assert.equal(totals({ a: many('sashimi', 2), b: [] }).a, 0);
    assert.equal(totals({ a: many('sashimi', 3), b: [] }).a, 10);
    assert.equal(totals({ a: many('sashimi', 7), b: [] }).a, 20);
  });

  it('dumpling: 1/3/6/10/15 capped at five', () => {
    const scores = [1, 2, 3, 4, 5, 6, 8].map((n) => totals({ a: many('dumpling', n), b: [] }).a);
    assert.deepEqual(scores, [1, 3, 6, 10, 15, 15, 15]);
  });

  it('eel: one costs 3, two or more total 7', () => {
    assert.deepEqual([1, 2, 3, 5].map((n) => totals({ a: many('eel', n), b: [] }).a), [-3, 7, 7, 7]);
  });

  it('tofu: 2, 6, then everything is worth 0', () => {
    assert.deepEqual([1, 2, 3, 4].map((n) => totals({ a: many('tofu', n), b: [] }).a), [2, 6, 0, 0]);
  });

  it('miso soup: 3 each', () => {
    assert.equal(totals({ a: many('miso-soup', 3), b: [] }).a, 9);
  });

  it('onigiri official example: circle, triangle, 2 square = 9 + 1', () => {
    const hand = [pc('onigiri:0'), pc('onigiri:1'), pc('onigiri:2'), pc('onigiri:2')];
    assert.equal(totals({ a: hand, b: [] }).a, 10);
    const full = [0, 1, 2, 3].map((s) => pc(`onigiri:${s}`));
    assert.equal(totals({ a: full, b: [] }).a, 16);
    assert.equal(totals({ a: [...full, ...full], b: [] }).a, 32);
    assert.equal(totals({ a: [pc('onigiri:3'), pc('onigiri:3'), pc('onigiri:3')], b: [] }).a, 3);
  });

  it('edamame official example: 3/2/1 edamame score 6/4/2; lone holder scores 0; max 4 per card', () => {
    assert.deepEqual(totals({ chris: many('edamame', 3), kerry: many('edamame', 2), andrew: many('edamame', 1), d: [] }), { chris: 6, kerry: 4, andrew: 2, d: 0 });
    assert.deepEqual(totals({ a: many('edamame', 4), b: [], c: [] }), { a: 0, b: 0, c: 0 });
    const crowd = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => [id, many('edamame', 1)]));
    assert.equal(totals(crowd).a, 4);
  });
});

describe('specials', () => {
  it('tea scores each tea card at the size of your biggest same-color set (official example)', () => {
    const hand = [pc('wasabi'), pc('nigiri:3'), pc('nigiri:2'), pc('nigiri:2'), pc('tea')];
    assert.equal(totals({ chris: hand, b: [] }).chris, 3 + 2 + 2 + 4);
    assert.equal(totals({ a: [pc('tea'), pc('tea'), pc('tempura')], b: [] }).a, 2 * 2);
  });

  it('flipped cards form one separate color for tea and soy sauce', () => {
    const hand = [pc('nigiri:1', { flipped: true }), pc('sashimi', { flipped: true }), pc('tea')];
    assert.equal(totals({ a: hand, b: [] }).a, 4 + 2);
    assert.deepEqual(totals({ a: [pc('soy-sauce'), pc('nigiri:1', { flipped: true })], b: [pc('tempura'), pc('sashimi')] }), { a: 6, b: 0 });
  });

  it('soy sauce: 4 each for the most different colors, ties included, soy itself counts', () => {
    const rich = [pc('soy-sauce'), pc('nigiri:1'), pc('tempura'), pc('sashimi')];
    const tied = [pc('soy-sauce'), pc('soy-sauce'), pc('nigiri:1'), pc('tempura'), pc('sashimi')];
    const poor = [pc('soy-sauce'), pc('nigiri:1')];
    assert.deepEqual(totals({ rich, tied, poor }), { rich: 1 + 4, tied: 1 + 8, poor: 1 });
    assert.deepEqual(totals({ a: [pc('soy-sauce'), pc('wasabi'), pc('nigiri:1')], b: [pc('tempura'), pc('sashimi')] }), { a: 1 + 4, b: 0 });
  });

  it('wasabi and nigiri share a color, but tempura and sashimi do not', () => {
    const a = [pc('wasabi'), pc('nigiri:1'), pc('soy-sauce')];
    assert.equal(totals({ a, b: [pc('tempura')] }).a, 1 + 4);
  });

  it('unused chopsticks and spoons score nothing', () => {
    assert.deepEqual(totals({ a: [pc('chopsticks'), pc('spoon')], b: [] }), { a: 0, b: 0 });
  });

  it('every flipped card is worth exactly 2 and loses its dish', () => {
    const hand = [pc('sashimi', { flipped: true }), pc('sashimi', { flipped: true }), pc('sashimi', { flipped: true }), pc('nigiri:3', { flipped: true })];
    assert.equal(totals({ a: hand, b: [] }).a, 8);
  });
});

describe('desserts', () => {
  const kept = (...specs: string[]) => specs.map((s) => mkCard(s));
  const scores = (hands: Record<string, string[]>, dessert: 'pudding' | 'green-tea-ice-cream' | 'fruit') => {
    const result = scoreDesserts(Object.entries(hands).map(([id, specs]) => ({ id, desserts: kept(...specs) })), dessert);
    return Object.fromEntries([...result].map(([id, items]) => [id, items.reduce((n, i) => n + i.points, 0)]));
  };
  const puddings = (n: number) => Array.from({ length: n }, () => 'pudding');

  it('pudding official example: 4,2,1,1 gives +6, 0, -6, -6', () => {
    assert.deepEqual(scores({ chris: puddings(4), meredith: puddings(2), kerry: puddings(1), andrew: puddings(1) }, 'pudding'), { chris: 6, meredith: 0, kerry: -6, andrew: -6 });
  });

  it('pudding: zero counts as fewest, ties share, 2 players have no penalty including tied leaders', () => {
    assert.deepEqual(scores({ a: puddings(2), b: puddings(2), c: [] }, 'pudding'), { a: 6, b: 6, c: -6 });
    assert.deepEqual(scores({ a: puddings(3), b: [] }, 'pudding'), { a: 6, b: 0 });
    assert.deepEqual(scores({ a: [], b: [], c: [] }, 'pudding'), { a: 0, b: 0, c: 0 });
    assert.deepEqual(scores({ a: puddings(1), b: puddings(1) }, 'pudding'), { a: 6, b: 6 });
    assert.deepEqual(scores({ a: [], b: [] }, 'pudding'), { a: 6, b: 6 });
  });

  it('green tea ice cream: only full sets of 4 score 12', () => {
    const gtic = (n: number) => Array.from({ length: n }, () => 'green-tea-ice-cream');
    assert.deepEqual([3, 4, 7, 8, 9].map((n) => scores({ a: gtic(n), b: [] }, 'green-tea-ice-cream').a), [0, 12, 12, 24, 24]);
  });

  it('fruit: each type scores on its own icons; a player with no fruit loses 6', () => {
    // fruit:5 = orange + pineapple, fruit:2 = pineapple x2 -> 0 watermelon, 1 orange, 5 pineapple
    const kerry = ['fruit:5', 'fruit:2', 'fruit:2'];
    assert.deepEqual(scores({ kerry, meredith: [] }, 'fruit'), { kerry: -2 + 0 + 10, meredith: -6 });
  });

  it('fruit table: 0:-2 1:0 2:1 3:3 4:6 5+:10 per type', () => {
    const only = (n: number) => Array.from({ length: n }, () => 'fruit:0');
    // n cards of watermelon pairs => 2n watermelon icons, orange/pineapple stay at 0 (-2 each)
    assert.deepEqual([0, 1, 2, 3].map((n) => scores({ a: only(n), b: [] }, 'fruit').a), [-6, 1 - 4, 6 - 4, 10 - 4]);
  });
});
