import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PRESET_MENUS, createGame, getView, nextRound, type GameState, type Menu } from './engine';
import { players, playRound, seededRandom } from './testkit';

const allCards = (g: GameState) => [
  ...g.deck, ...g.discard, ...g.dessertPile,
  ...g.players.flatMap((p) => [...p.hand, ...p.desserts, ...p.played]),
  ...(g.pending?.kind === 'menu' ? g.pending.drawn : []),
  ...(g.pending?.kind === 'copy' ? [g.pending.card] : []),
  ...(g.pending?.kind === 'give' ? [g.pending.spoon] : []),
];

/** Cards nobody but their holder may see, keyed by who may see them. */
function hiddenFrom(g: GameState, viewerId: string): string[] {
  const hidden = [...g.deck.map((c) => c.id), ...g.players.filter((p) => p.id !== viewerId).flatMap((p) => p.hand.map((c) => c.id))];
  if (g.pending?.kind === 'menu' && g.pending.playerId !== viewerId) hidden.push(...g.pending.drawn.map((c) => c.id));
  return hidden;
}

function checkInvariants(g: GameState, initialIds: readonly string[], label: string) {
  assert.deepEqual(allCards(g).map((c) => c.id).sort(), initialIds, `${label}: cards conserved`);
  if (g.phase === 'draft') {
    const sizes = new Set(g.players.map((p) => p.hand.length));
    assert.equal(sizes.size, 1, `${label}: hands stay equal size`);
  }
  for (const p of g.players) {
    const viewer = getView(g, p.id);
    const json = JSON.stringify(viewer);
    for (const id of hiddenFrom(g, p.id)) assert.ok(!json.includes(`"${id}"`), `${label}: ${p.id} can see hidden card ${id}`);
    assert.deepEqual(viewer.hand.map((c) => c.id), p.hand.map((c) => c.id));
  }
}

const seenEvents = new Set<string>();

const fuzzMenus: Menu[] = [
  ...PRESET_MENUS.map((p) => p.menu),
  { roll: 'uramaki', appetizers: ['edamame', 'miso-soup', 'eel'], specials: ['menu', 'special-order'], dessert: 'pudding' },
  { roll: 'maki-roll', appetizers: ['tofu', 'onigiri', 'tempura'], specials: ['takeout-box', 'spoon'], dessert: 'fruit' },
  { roll: 'temaki', appetizers: ['sashimi', 'dumpling', 'miso-soup'], specials: ['soy-sauce', 'tea'], dessert: 'green-tea-ice-cream' },
];

describe('randomized full games', () => {
  for (const [index, menu] of fuzzMenus.entries()) {
    it(`menu #${index} plays to the end at every legal table size with consistent scores and no leaks`, () => {
      for (let n = 2; n <= 8; n++) {
        let game: GameState;
        try {
          game = createGame(players(n), menu, { seed: 1000 * index + n });
        } catch {
          continue;
        }
        const initialIds = allCards(game).map((c) => c.id).sort();
        const rnd = seededRandom(index * 31 + n);
        let steps = 0;
        for (let round = 1; round <= 3; round++) {
          game = playRound(game, rnd, (g) => {
            for (const e of g.reveal?.events ?? []) seenEvents.add(e.kind === 'spoon' && e.from === null ? 'spoon-miss' : e.kind === 'menu' && e.cardId === null ? 'menu-none' : e.kind === 'takeout' && e.flipped.length > 0 ? 'takeout-flip' : e.kind);
            if (++steps % 5 === 0 || g.phase === 'round-end' || g.phase === 'finished') checkInvariants(g, initialIds, `menu #${index}, ${n}p, round ${round}`);
          });
          assert.equal(game.phase, round < 3 ? 'round-end' : 'finished');
          assert.ok(game.players.every((p) => p.hand.length === 0));
          if (round < 3) game = nextRound(game);
        }
        for (const p of game.players) {
          assert.ok(Number.isInteger(p.score));
          const total = game.roundScores.reduce((sum, r) => sum + r.players.find((x) => x.playerId === p.id)!.total, 0) + game.dessertScores!.find((d) => d.playerId === p.id)!.total;
          assert.equal(p.score, total, `score of ${p.id} equals the sum of its breakdown`);
        }
        assert.ok(game.winners.length > 0);
      }
    });
  }

  it('the bots actually exercised the bonus actions', () => {
    for (const kind of ['chopsticks', 'spoon', 'menu', 'takeout-flip', 'special-order', 'miso-discard', 'uramaki']) {
      assert.ok(seenEvents.has(kind), `no ${kind} event happened in any random game: ${[...seenEvents].join(', ')}`);
    }
  });
});
