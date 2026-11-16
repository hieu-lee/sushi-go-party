import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_MENU,
  DISHES,
  DISH_KEYS,
  GameRuleError,
  PRESET_MENUS,
  act,
  createGame,
  getView,
  nextRound,
  validateMenu,
  type Menu,
} from './engine';
import { newGame, players } from './testkit';

const menu = (over: Partial<Menu>): Menu => ({ ...DEFAULT_MENU, ...over });

describe('catalog', () => {
  it('has all 23 dish families summing to the 181 cards in the box', () => {
    assert.equal(DISH_KEYS.length, 23);
    const total = DISH_KEYS.reduce((n, k) => n + DISHES[k].copies, 0);
    assert.equal(total, 181, 'family totals');
    for (const key of DISH_KEYS) {
      const variantCopies = DISHES[key].variants.reduce((n, v) => n + v.copies, 0);
      if (DISHES[key].variants.length > 0) assert.equal(variantCopies, DISHES[key].copies, `${key} variants add up`);
    }
  });

  it('lists the eight official menus with their exact cards', () => {
    assert.deepEqual(
      PRESET_MENUS.map((p) => [p.name, p.menu.roll, p.menu.appetizers.join('+'), p.menu.specials.join('+'), p.menu.dessert]),
      [
        ['My First Meal', 'maki-roll', 'tempura+sashimi+miso-soup', 'wasabi+tea', 'green-tea-ice-cream'],
        ['Sushi Go!', 'maki-roll', 'tempura+sashimi+dumpling', 'chopsticks+wasabi', 'pudding'],
        ['Party Sampler', 'temaki', 'tempura+tofu+dumpling', 'menu+wasabi', 'green-tea-ice-cream'],
        ['Master Menu', 'temaki', 'onigiri+tofu+sashimi', 'takeout-box+spoon', 'fruit'],
        ['Points Platter', 'uramaki', 'onigiri+dumpling+edamame', 'tea+special-order', 'green-tea-ice-cream'],
        ['Cutthroat Combo', 'temaki', 'eel+tofu+miso-soup', 'soy-sauce+spoon', 'pudding'],
        ['Big Banquet', 'maki-roll', 'tempura+dumpling+eel', 'chopsticks+spoon', 'green-tea-ice-cream'],
        ['Dinner for Two', 'uramaki', 'onigiri+tofu+miso-soup', 'special-order+menu', 'fruit'],
      ],
    );
  });
});

describe('validateMenu', () => {
  it('declared preset player ranges match the validator for every table size', () => {
    for (const preset of PRESET_MENUS) {
      for (let n = 2; n <= 8; n++) {
        const inRange = n >= preset.players.min && n <= preset.players.max;
        assert.equal(validateMenu(preset.menu, n) === null, inRange, `${preset.name} with ${n} players`);
      }
    }
    assert.deepEqual(PRESET_MENUS.map((p) => [p.players.min, p.players.max]), [[2, 8], [2, 8], [2, 6], [3, 8], [3, 6], [3, 8], [3, 8], [2, 6]]);
  });

  it('default menu works for every legal table size', () => {
    for (let n = 2; n <= 8; n++) assert.equal(validateMenu(DEFAULT_MENU, n), null);
  });

  it('rejects illegal player counts', () => {
    assert.match(validateMenu(DEFAULT_MENU, 1)!, /2 to 8/);
    assert.match(validateMenu(DEFAULT_MENU, 9)!, /2 to 8/);
    assert.match(validateMenu(DEFAULT_MENU, 2.5)!, /2 to 8/);
  });

  it('enforces menu composition: 1 roll, 3 appetizers, 2 specials, 1 dessert', () => {
    assert.match(validateMenu(menu({ roll: 'tempura' }), 4)!, /rolls/);
    assert.match(validateMenu(menu({ appetizers: ['tempura', 'sashimi'] }), 4)!, /3 different appetizers/);
    assert.match(validateMenu(menu({ appetizers: ['tempura', 'tempura', 'sashimi'] }), 4)!, /3 different appetizers/);
    assert.match(validateMenu(menu({ specials: ['wasabi'] }), 4)!, /2 different specials/);
    assert.match(validateMenu(menu({ specials: ['wasabi', 'wasabi'] }), 4)!, /2 different specials/);
    assert.match(validateMenu(menu({ dessert: 'tea' }), 4)!, /dessert/);
    assert.match(validateMenu(menu({ appetizers: ['tempura', 'sashimi', 'wasabi'] }), 4)!, /Appetizer slots/);
    assert.match(validateMenu(menu({ specials: ['wasabi', 'tempura'] }), 4)!, /Special slots/);
    assert.match(validateMenu(menu({ roll: 'nigiri' }), 4)!, /rolls/);
    assert.equal(validateMenu(null as unknown as Menu, 4), 'Menu is missing.');
  });

  it('enforces per-dish player limits', () => {
    assert.match(validateMenu(menu({ specials: ['spoon', 'wasabi'] }), 2)!, /Spoon cannot be used in a 2 player game/);
    assert.match(validateMenu(menu({ appetizers: ['edamame', 'tempura', 'sashimi'] }), 2)!, /Edamame cannot be used in a 2 player game/);
    assert.match(validateMenu(menu({ specials: ['menu', 'wasabi'] }), 7)!, /Menu cannot be used in a 7 player game/);
    assert.match(validateMenu(menu({ specials: ['special-order', 'wasabi'] }), 8)!, /Special Order cannot be used in a 8 player game/);
    assert.equal(validateMenu(menu({ specials: ['menu', 'special-order'] }), 6), null);
    assert.equal(validateMenu(menu({ appetizers: ['edamame', 'tempura', 'sashimi'], specials: ['spoon', 'wasabi'] }), 3), null);
  });

  it('createGame throws GameRuleError for invalid menus or duplicate ids', () => {
    assert.throws(() => createGame(players(7), PRESET_MENUS[2]!.menu), GameRuleError);
    assert.throws(() => createGame([{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }], DEFAULT_MENU), /unique/);
    assert.throws(() => createGame(players(1), DEFAULT_MENU), /2 to 8/);
  });
});

describe('dealing', () => {
  const expectedHand = { 2: 10, 3: 10, 4: 9, 5: 9, 6: 8, 7: 8, 8: 7 } as const;
  const expectedDesserts = { 2: 5, 3: 5, 4: 5, 5: 5, 6: 7, 7: 7, 8: 7 } as const;

  for (const n of [2, 3, 4, 5, 6, 7, 8] as const) {
    it(`${n} players: ${expectedHand[n]} cards each, ${expectedDesserts[n]} desserts in the round 1 deck`, () => {
      const game = newGame(n);
      for (const p of game.players) assert.equal(p.hand.length, expectedHand[n]);
      const all = [...game.deck, ...game.players.flatMap((p) => p.hand)];
      assert.equal(all.filter((c) => c.type === 'green-tea-ice-cream').length, expectedDesserts[n]);
      assert.equal(all.length, 54 + expectedDesserts[n]);
      assert.equal(game.dessertPile.length, 15 - expectedDesserts[n]);
    });
  }

  it('deck composition follows the menu: 12 nigiri, 12 rolls, 8 per appetizer, 3 per special', () => {
    const game = newGame(4, PRESET_MENUS[3]!.menu);
    const all = [...game.deck, ...game.players.flatMap((p) => p.hand)];
    const count = (type: string) => all.filter((c) => c.type === type).length;
    assert.deepEqual(
      ['nigiri', 'temaki', 'onigiri', 'tofu', 'sashimi', 'takeout-box', 'spoon', 'fruit', 'tempura'].map(count),
      [12, 12, 8, 8, 8, 3, 3, 5, 0],
    );
    assert.deepEqual(all.filter((c) => c.type === 'spoon').map((c) => c.order).sort(), [4, 5, 6]);
    assert.deepEqual(all.filter((c) => c.type === 'takeout-box').map((c) => c.order).sort(), [10, 11, 12]);
    assert.equal(new Set(all.map((c) => c.id)).size, all.length);
  });

  it('is reproducible with a seed and does not mutate input state', () => {
    const a = newGame(3, DEFAULT_MENU, 99);
    const b = newGame(3, DEFAULT_MENU, 99);
    assert.deepEqual(a, b);
    const before = structuredClone(a);
    const card = a.players[0]!.hand[0]!;
    act(a, 'p1', { type: 'pick', cardIds: [card.id] });
    assert.deepEqual(a, before);
  });
});

describe('views hide private information', () => {
  it('shows only your own hand and never the deck or uncommitted picks', () => {
    let game = newGame(3);
    const first = game.players[0]!.hand[0]!;
    game = act(game, 'p1', { type: 'pick', cardIds: [first.id] });
    const mine = getView(game, 'p1');
    const theirs = getView(game, 'p2');
    assert.equal(mine.myPick, first.id);
    assert.equal(theirs.myPick, null);
    assert.deepEqual(theirs.players.map((p) => [p.id, p.handCount, p.ready]), [['p1', 10, true], ['p2', 10, false], ['p3', 10, false]]);
    const everyoneElsesCards = game.players.filter((p) => p.id !== 'p2').flatMap((p) => p.hand.map((c) => c.id));
    const json = JSON.stringify(theirs);
    for (const id of [...everyoneElsesCards, ...game.deck.map((c) => c.id)]) assert.ok(!json.includes(`"${id}"`), `leaked ${id}`);
    assert.deepEqual(theirs.hand.map((c) => c.id), game.players[1]!.hand.map((c) => c.id));
    assert.equal(theirs.deckCount, game.deck.length);
  });

  it('refuses unknown players', () => {
    assert.throws(() => getView(newGame(2), 'nobody'), /Unknown player/);
  });
});

describe('act validation', () => {
  it('rejects malformed payloads, foreign cards and wrong phases without changing state', () => {
    const game = newGame(2);
    const before = structuredClone(game);
    const theirCard = game.players[1]!.hand[0]!.id;
    for (const bad of [null, 'pick', { type: 'pick' }, { type: 'pick', cardIds: [] }, { type: 'pick', cardIds: ['a', 'b', 'c'] }, { type: 'fly' }, { type: 'pick', cardIds: ['x'], extra: 1 }]) {
      assert.throws(() => act(game, 'p1', bad), GameRuleError);
    }
    assert.throws(() => act(game, 'p1', { type: 'pick', cardIds: [theirCard] }), /not in your hand/);
    assert.throws(() => act(game, 'p1', { type: 'menu', cardId: 'c1' }), /Nothing to answer/);
    assert.throws(() => act(game, 'p1', { type: 'pick', cardIds: [game.players[0]!.hand[0]!.id], chopsticksId: 'c1' }), /no chopsticks/);
    assert.throws(() => act(game, 'p1', { type: 'pick', cardIds: game.players[0]!.hand.slice(0, 2).map((c) => c.id) }), /Invalid action/);
    assert.throws(() => act(game, 'p1', { type: 'pick', cardIds: [game.players[0]!.hand[0]!.id], spoonId: 'c1' }), /no spoon/);
    assert.throws(() => act(game, 'ghost', { type: 'unpick' }), /Unknown player/);
    assert.throws(() => nextRound(game), /not over/);
    assert.deepEqual(game, before);
  });

  it('lets a player retract and change a pick before the turn resolves', () => {
    let game = newGame(2);
    const [a, b] = game.players[0]!.hand;
    game = act(game, 'p1', { type: 'pick', cardIds: [a!.id] });
    game = act(game, 'p1', { type: 'unpick' });
    assert.equal(getView(game, 'p1').myPick, null);
    game = act(game, 'p1', { type: 'pick', cardIds: [a!.id] });
    game = act(game, 'p1', { type: 'pick', cardIds: [b!.id] });
    assert.equal(getView(game, 'p1').myPick, b!.id);
    assert.equal(game.turn, 1);
  });
});
