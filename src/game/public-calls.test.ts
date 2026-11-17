import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PRESET_MENUS, act, createGame, getView, nextRound, type GameState, type Menu } from './engine';
import { ask, chop, newGame, pick, playRound, players, rig, rigPlayed, rigTurn, seededRandom } from './testkit';

const BANQUET = PRESET_MENUS[6]!.menu; // chopsticks + spoon, 3-8 players
/** Menu and takeout box, 2-6 players. */
const ORDERS: Menu = { roll: 'maki-roll', appetizers: ['tempura', 'sashimi', 'dumpling'], specials: ['menu', 'takeout-box'], dessert: 'pudding' };
/** Chopsticks next to menu: a menu played as the second card joins the line. */
const STICKS_MENU: Menu = { roll: 'maki-roll', appetizers: ['tempura', 'sashimi', 'dumpling'], specials: ['chopsticks', 'menu'], dessert: 'pudding' };
/** Special order next to spoon so a utensil can be a copy. */
const COPY: Menu = { roll: 'maki-roll', appetizers: ['tempura', 'sashimi', 'dumpling'], specials: ['special-order', 'spoon'], dessert: 'pudding' };

const callsOf = (g: GameState, id: string) => getView(g, id).calls;
const everyone = (g: GameState) => g.players.map((p) => p.id);
const sameForAll = (g: GameState) => {
  const [first, ...rest] = everyone(g).map((id) => callsOf(g, id));
  for (const calls of rest) assert.deepEqual(calls, first, 'all seats see the same calls');
  return first!;
};

/** 4 seats; chopsticks #3 (p1), chopsticks #1 (p3), spoon #5 (p2); p4 plays plainly. Turn 2. */
function utensilTurn(): GameState {
  let g = rig(newGame(4, BANQUET), {
    p1: ['tempura', 'tea', 'sashimi'],
    p2: ['nigiri:1', 'nigiri:3', 'tofu'],
    p3: ['wasabi', 'tea', 'dumpling'],
    p4: ['nigiri:2', 'nigiri:1', 'nigiri:3'],
  });
  g = rigPlayed(g, 'p1', [{ spec: 'chopsticks#3', id: 'c3' }]);
  g = rigPlayed(g, 'p2', [{ spec: 'spoon#5', id: 's5' }]);
  g = rigPlayed(g, 'p3', [{ spec: 'chopsticks#1', id: 'c1' }]);
  return rigTurn(g, 2);
}

const declare = (g: GameState) => {
  let s = pick(g, 'p1', 'tempura', { chopsticks: true });
  s = pick(s, 'p2', 'tofu', { spoon: true });
  s = pick(s, 'p3', 'wasabi', { chopsticks: true });
  return s;
};

describe('public bonus calls (p6 utensils are called out at the reveal, p13 the spoon ask is announced)', () => {
  it('shows no call, and no difference between seats, while any pick is still uncommitted', () => {
    const base = utensilTurn();
    const declared = declare(base);
    assert.equal(declared.phase, 'draft');
    for (const id of everyone(declared)) assert.deepEqual(callsOf(declared, id), []);

    // What p1 hides (a utensil call or not) must not change what the other seats see.
    const plain = pick(pick(pick(base, 'p1', 'tempura'), 'p2', 'tofu', { spoon: true }), 'p3', 'wasabi', { chopsticks: true });
    for (const id of ['p2', 'p3', 'p4']) assert.deepEqual(getView(plain, id), getView(declared, id));
  });

  it('publishes every declared utensil in printed order to all seats the moment the turn reveals', () => {
    const g = pick(declare(utensilTurn()), 'p4', 'nigiri:2');
    assert.equal(g.phase, 'actions');
    assert.equal(g.pending?.playerId, 'p3');
    assert.deepEqual(sameForAll(g), [
      { kind: 'chopsticks', playerId: 'p3', order: 1 },
      { kind: 'chopsticks', playerId: 'p1', order: 3 },
      { kind: 'spoon', playerId: 'p2', order: 5 },
    ]);
    // Only the call is public: no card ids, no second card, no ask yet.
    assert.deepEqual(Object.keys(callsOf(g, 'p4')[2]!).sort(), ['kind', 'order', 'playerId']);
  });

  it('keeps the remaining order correct as calls resolve, then clears it when the turn ends', () => {
    let g = pick(declare(utensilTurn()), 'p4', 'nigiri:2');
    g = chop(g, 'p3', 'tea');
    assert.deepEqual(sameForAll(g).map((c) => [c.playerId, c.order]), [['p1', 3], ['p2', 5]]);
    g = chop(g, 'p1', 'tea');
    assert.deepEqual(sameForAll(g), [{ kind: 'spoon', playerId: 'p2', order: 5 }]);
    assert.equal(g.pending?.kind, 'spoon');
    g = ask(g, 'p2', { type: 'tempura' });
    assert.equal(g.phase, 'draft');
    for (const id of everyone(g)) assert.deepEqual(callsOf(g, id), []);
    assert.deepEqual(getView(g, 'p1').lastReveal!.events.at(-1), { kind: 'spoon', playerId: 'p2', ask: { type: 'tempura' }, from: null });
  });

  it('makes the spoon request public to every seat while the holder picks the variant, and keeps the options private', () => {
    let g = pick(declare(utensilTurn()), 'p4', 'nigiri:2');
    g = chop(g, 'p3', 'tea');
    g = chop(g, 'p1', 'tea');
    assert.deepEqual(callsOf(g, 'p4'), [{ kind: 'spoon', playerId: 'p2', order: 5 }], 'asker choosing: nothing announced yet');
    g = ask(g, 'p2', { type: 'nigiri' });
    assert.equal(g.pending?.kind, 'give');
    const holder = g.pending!.playerId;
    const options = g.pending!.kind === 'give' ? g.pending!.options : [];
    assert.equal(holder, 'p4', 'first seat to the left of the asker holding nigiri');
    const expected = [{ kind: 'spoon', playerId: 'p2', order: 5, ask: { type: 'nigiri' } }];
    assert.deepEqual(sameForAll(g), expected);
    for (const id of everyone(g).filter((x) => x !== holder)) {
      const view = getView(g, id);
      assert.equal(view.choice, null);
      assert.equal(view.waitingFor, holder);
      for (const card of options) assert.equal(JSON.stringify(view).includes(`"${card.id}"`), false, `${id} must not see the give options`);
    }
    // No gift is claimed before the gift happens.
    assert.equal(getView(g, 'p4').lastReveal!.events.some((e) => e.kind === 'spoon'), false);
    g = act(g, holder, { type: 'give', cardId: options[0]!.id });
    assert.equal(g.phase, 'draft');
    assert.deepEqual(callsOf(g, 'p4'), []);
  });

  it('announces whatever type was asked, not only nigiri', () => {
    let g = rig(newGame(3, BANQUET), { p1: ['tempura', 'tea'], p2: ['tea', 'maki-roll:1', 'maki-roll:3'], p3: ['tea', 'tea'] });
    g = rigTurn(rigPlayed(g, 'p1', [{ spec: 'spoon#4', id: 'sp4' }]), 2);
    g = ask(pick(pick(pick(g, 'p1', 'tempura', { spoon: true }), 'p2', 'tea'), 'p3', 'tea'), 'p1', { type: 'maki-roll' });
    assert.equal(g.pending?.playerId, 'p2');
    assert.deepEqual(sameForAll(g), [{ kind: 'spoon', playerId: 'p1', order: 4, ask: { type: 'maki-roll' } }]);
  });

  it('numbers a copied utensil by the card it copies', () => {
    let g = rig(newGame(3, COPY), { p1: ['dumpling', 'tea'], p2: ['tea', 'tea'], p3: ['nigiri:1', 'tea'] });
    g = rigPlayed(g, 'p1', [
      { spec: 'spoon#6', id: 'sp6' },
      { spec: 'special-order', id: 'so', as: { type: 'spoon', order: 6 } },
    ]);
    g = rigPlayed(g, 'p2', [{ spec: 'spoon#4', id: 'sp4' }]);
    g = pick(pick(pick(rigTurn(g, 2), 'p1', 'dumpling', { spoon: 'so' }), 'p2', 'tea', { spoon: 'sp4' }), 'p3', 'tea');
    assert.deepEqual(sameForAll(g), [
      { kind: 'spoon', playerId: 'p2', order: 4 },
      { kind: 'spoon', playerId: 'p1', order: 6 },
    ]);
    g = ask(g, 'p2', { type: 'nigiri', variant: 1 });
    assert.deepEqual(sameForAll(g), [{ kind: 'spoon', playerId: 'p1', order: 6 }]);
  });

  it('lists menus and takeout boxes with their own kind and printed number, in resolve order', () => {
    const deck = ['nigiri:1', 'tea', 'tofu', 'sashimi', 'nigiri:2', 'tea', 'tofu', 'sashimi'];
    let g = rig(newGame(4, ORDERS), { p1: ['menu#9', 'tea'], p2: ['takeout-box#11', 'tea'], p3: ['menu#7', 'tea'], p4: ['takeout-box#10', 'tea'] }, deck);
    g = pick(pick(pick(pick(g, 'p1', 'menu'), 'p2', 'takeout-box'), 'p3', 'menu'), 'p4', 'takeout-box');
    assert.deepEqual(sameForAll(g), [
      { kind: 'menu', playerId: 'p3', order: 7 },
      { kind: 'menu', playerId: 'p1', order: 9 },
      { kind: 'takeout', playerId: 'p4', order: 10 },
      { kind: 'takeout', playerId: 'p2', order: 11 },
    ]);
    const drawn = (s: GameState) => (s.pending?.kind === 'menu' ? s.pending.drawn : []);
    g = act(g, 'p3', { type: 'menu', cardId: drawn(g)[0]!.id });
    assert.deepEqual(sameForAll(g).map((c) => [c.kind, c.playerId, c.order]), [['menu', 'p1', 9], ['takeout', 'p4', 10], ['takeout', 'p2', 11]]);
    g = act(g, 'p1', { type: 'menu', cardId: drawn(g).find((c) => c.type !== 'menu')!.id });
    assert.equal(g.phase, 'draft', 'both takeout boxes had nothing to box and finished by themselves');
    assert.deepEqual(callsOf(g, 'p2'), []);
  });

  it('adds a menu played as the second card of chopsticks at its own number once it is played', () => {
    let g = rig(newGame(3, STICKS_MENU), { p1: ['tea', 'menu#8'], p2: ['tea', 'tea'], p3: ['tea', 'tea'] }, ['nigiri:1', 'tea', 'tofu', 'sashimi']);
    g = rigTurn(rigPlayed(g, 'p1', [{ spec: 'chopsticks#2', id: 'sticks' }]), 2);
    g = pick(pick(pick(g, 'p1', 'tea', { chopsticks: true }), 'p2', 'tea'), 'p3', 'tea');
    assert.deepEqual(sameForAll(g), [{ kind: 'chopsticks', playerId: 'p1', order: 2 }]);
    g = chop(g, 'p1', 'menu');
    assert.equal(g.pending?.kind, 'menu');
    assert.deepEqual(sameForAll(g), [{ kind: 'menu', playerId: 'p1', order: 8 }]);
  });

  it('only ever lists the bonus actions that really run next, whatever the round does', () => {
    let steps = 0;
    for (const [index, preset] of PRESET_MENUS.entries()) {
      const count = Math.max(3, preset.players.min);
      let g = createGame(players(count), preset.menu, { seed: 100 + index });
      const rnd = seededRandom(index + 1);
      for (let round = 1; round <= 3; round++) {
        g = playRound(g, rnd, (s) => {
          steps++;
          const seen = sameForAll(s);
          if (s.phase !== 'actions') return assert.deepEqual(seen, []);
          assert.ok(seen.length > 0);
          const [head] = seen;
          assert.equal(s.pending!.kind === 'give' ? s.pending!.spoonUserId : s.pending!.playerId, head!.playerId, 'first call belongs to the chooser');
          assert.deepEqual(getView(structuredClone(s), 'p1').calls, seen, 'a reload sees the same calls');
        });
        if (round < 3 && g.phase === 'round-end') {
          g = nextRound(g);
          for (const id of everyone(g)) assert.deepEqual(callsOf(g, id), []);
        }
      }
    }
    assert.ok(steps > 100);
  });
});
