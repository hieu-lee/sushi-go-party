import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GameRuleError, PRESET_MENUS, act, dessertsForRound, getView, nextRound, type GameState, type Menu } from './engine';
import { ask, chop, newGame, pick, playRound, rig, rigPlayed, rigTurn, roundTotal, scoreOf, seededRandom, turn } from './testkit';

const played = (g: GameState, id: string) => g.players.find((p) => p.id === id)!.played;
const discardTypes = (g: GameState) => g.discard.map((c) => c.type).sort();
const LAB: Menu = { roll: 'uramaki', appetizers: ['tempura', 'sashimi', 'miso-soup'], specials: ['special-order', 'takeout-box'], dessert: 'green-tea-ice-cream' };
const F = 'sashimi';

describe('miso soup', () => {
  it('discards revealed soups before bonus copy choices in a complete legal round', () => {
    const menu: Menu = { roll: 'uramaki', appetizers: ['miso-soup', 'eel', 'tofu'], specials: ['special-order', 'chopsticks'], dessert: 'pudding' };
    let g = newGame(2, menu);
    const ids = (state: GameState) => [...state.deck, ...state.discard, ...state.dessertPile,
      ...state.players.flatMap((p) => [...p.hand, ...p.played, ...p.desserts])].map((c) => c.id).sort();
    const originalIds = ids(g);
    assert.equal(originalIds.length, 69);
    const pool = [...g.deck, ...g.players.flatMap((p) => p.hand)];
    const take = (spec: string) => {
      const [type, variant] = spec.split(':');
      const index = pool.findIndex((c) => c.type === type && (variant === undefined || c.variant === Number(variant)));
      assert.ok(index >= 0, `missing physical card ${spec}`);
      return pool.splice(index, 1)[0]!;
    };
    g.players[0]!.hand = ['tofu', 'chopsticks', 'uramaki:5', 'uramaki:3', 'miso-soup', 'nigiri:1', 'nigiri:1', 'nigiri:2', 'nigiri:3', 'special-order'].map(take);
    g.players[1]!.hand = ['tofu', 'uramaki:5', 'uramaki:3', 'uramaki:4', 'nigiri:1', 'nigiri:1', 'nigiri:2', 'nigiri:2', 'miso-soup', 'nigiri:3'].map(take);
    g.deck = pool;
    assert.deepEqual(ids(g), originalIds);
    for (const [p1, p2] of [['tofu', 'nigiri:1'], ['tofu', 'nigiri:1'], ['chopsticks', 'nigiri:1'],
      ['uramaki:5', 'nigiri:1'], ['uramaki:5', 'nigiri:2'], ['uramaki:3', 'nigiri:2'],
      ['uramaki:3', 'nigiri:2'], ['uramaki:4', 'nigiri:3']]) {
      g = turn(g, { p1: p1!, p2: p2! });
    }
    const clashedId = getView(g, 'p1').hand.find((c) => c.type === 'miso-soup')!.id;
    g = pick(g, 'p1', 'miso-soup', { chopsticks: true });
    g = pick(g, 'p2', 'miso-soup');
    assert.equal(getView(g, 'p1').choice?.kind, 'chopsticks');
    assert.ok(g.players.every((p) => p.played.every((c) => c.as.type !== 'miso-soup')));
    g = chop(g, 'p1', 'special-order');
    const choice = getView(g, 'p1').choice;
    assert.ok(choice?.kind === 'copy');
    assert.deepEqual(choice.targets.map((c) => c.as.type), ['tofu', 'tofu']);
    const before = structuredClone(g);
    assert.throws(() => act(g, 'p1', { type: 'copy', cardId: clashedId }), GameRuleError);
    assert.deepEqual(g, before, 'rejecting the discarded target leaves the choice intact');
    g = act(g, 'p1', { type: 'copy', cardId: choice.targets[0]!.id });
    g = turn(g, { p1: 'nigiri:3', p2: 'chopsticks' });
    assert.equal(g.phase, 'round-end');
    assert.equal(roundTotal(g, 1, 'p1'), 16, '13 uramaki + 3 nigiri; forced third tofu scores zero');
    assert.deepEqual(ids(g), originalIds, 'all 69 selected cards remain conserved');
  });

  it('discards later soups after an earlier clash while another bonus is still pending', () => {
    const menu: Menu = { roll: 'maki-roll', appetizers: ['miso-soup', 'eel', 'tofu'], specials: ['chopsticks', 'spoon'], dessert: 'pudding' };
    let g = rig(newGame(3, menu), { p1: ['miso-soup', 'miso-soup', 'nigiri:1'], p2: ['miso-soup', 'nigiri:2', 'nigiri:1'], p3: ['eel', 'nigiri:3', 'nigiri:2'] });
    g = rigPlayed(g, 'p1', [{ spec: 'chopsticks#1', turn: 1 }]);
    g = rigPlayed(g, 'p3', [{ spec: 'spoon#4', turn: 1 }]);
    g = pick(rigTurn(g, 2), 'p1', 'miso-soup', { chopsticks: true });
    g = pick(g, 'p2', 'miso-soup');
    g = pick(g, 'p3', 'eel', { spoon: true });
    assert.equal(getView(g, 'p1').choice?.kind, 'chopsticks');
    assert.equal(discardTypes(g).filter((t) => t === 'miso-soup').length, 2);
    g = chop(g, 'p1', 'miso-soup');
    assert.equal(getView(g, 'p3').choice?.kind, 'spoon');
    assert.ok(g.players.every((p) => p.played.every((c) => c.as.type !== 'miso-soup')));
    assert.equal(discardTypes(g).filter((t) => t === 'miso-soup').length, 3);
    assert.deepEqual(getView(g, 'p3').lastReveal!.events.filter((e) => e.kind === 'miso-discard').map((e) => e.cardIds.length), [2, 1]);
  });

  it('discards a Special Order soup immediately but keeps its earlier-turn original', () => {
    const menu: Menu = { roll: 'maki-roll', appetizers: ['miso-soup', 'eel', 'tofu'], specials: ['special-order', 'spoon'], dessert: 'pudding' };
    let g = rig(newGame(3, menu), { p1: ['special-order', 'nigiri:1'], p2: ['miso-soup', 'nigiri:2'], p3: ['tofu', 'nigiri:3'] });
    g = rigPlayed(g, 'p1', [{ spec: 'miso-soup', id: 'earlier-miso', turn: 1 }]);
    g = rigPlayed(g, 'p3', [{ spec: 'spoon#4', turn: 1 }]);
    g = pick(rigTurn(g, 2), 'p1', 'special-order', { copyId: 'earlier-miso' });
    g = pick(g, 'p2', 'miso-soup');
    g = pick(g, 'p3', 'tofu', { spoon: true });
    assert.equal(getView(g, 'p3').choice?.kind, 'spoon');
    assert.deepEqual(played(g, 'p1').map((c) => c.id), ['earlier-miso']);
    assert.equal(played(g, 'p2').length, 0);
    assert.deepEqual(discardTypes(g), ['miso-soup', 'special-order']);
  });

  it('a lone miso soup stays and scores 3; soups on different turns both stay', () => {
    let g = rig(newGame(2, LAB), { p1: ['miso-soup', 'miso-soup'], p2: [F, F] });
    g = turn(g, { p1: 'miso-soup', p2: F });
    g = rig(g, { p1: ['miso-soup'], p2: [F] });
    assert.equal(played(g, 'p1').length, 1);
    g = turn(g, { p1: 'miso-soup', p2: F });
    assert.equal(roundTotal(g, 1, 'p1'), 6);
  });

  it('two miso soups revealed on the same turn are both discarded for the round', () => {
    let g = rig(newGame(2, LAB), { p1: ['miso-soup', F], p2: ['miso-soup', F] });
    g = turn(g, { p1: 'miso-soup', p2: 'miso-soup' });
    assert.deepEqual([played(g, 'p1').length, played(g, 'p2').length], [0, 0]);
    assert.deepEqual(discardTypes(g), ['miso-soup', 'miso-soup']);
    assert.deepEqual(getView(g, 'p1').lastReveal!.events, [{ kind: 'miso-discard', cardIds: g.discard.map((c) => c.id), playerIds: ['p1', 'p2'] }]);
    g = turn(g, { p1: F, p2: F });
    assert.deepEqual([roundTotal(g, 1, 'p1'), roundTotal(g, 1, 'p2')], [0, 0]);
  });

  it('a soup played through chopsticks counts for the same turn, even when both are yours', () => {
    let g = rig(newGame(2, LAB), { p1: ['miso-soup', 'miso-soup', F], p2: [F, F, F] });
    g = rigPlayed(g, 'p1', [{ spec: 'chopsticks', turn: 1 }]);
    g = pick(rigTurn(g, 2), 'p1', 'miso-soup', { chopsticks: true });
    g = chop(pick(g, 'p2', F), 'p1', 'miso-soup');
    assert.equal(played(g, 'p1').filter((c) => c.type === 'miso-soup').length, 0);
    assert.equal(discardTypes(g).filter((t) => t === 'miso-soup').length, 2);
  });

  it('a special order copying a soup counts as a soup played this turn and goes with the other soups', () => {
    let g = rig(newGame(2, LAB), { p1: ['special-order', F], p2: ['miso-soup', F] });
    g = rigPlayed(g, 'p1', [{ spec: 'miso-soup', id: 'm', turn: 1 }]);
    g = pick(rigTurn(g, 2), 'p1', 'special-order', { copyId: 'm' });
    g = pick(g, 'p2', 'miso-soup');
    assert.deepEqual(played(g, 'p1').map((c) => c.id), ['m'], 'only the earlier original stays');
    assert.deepEqual(discardTypes(g), ['miso-soup', 'special-order']);
  });
});

describe('uramaki', () => {
  const race = (hands: Record<string, string[]>, playedBefore: Record<string, string[]>, menu: Menu = LAB, players = 3) => {
    let g = newGame(players, menu);
    g = rig(g, hands);
    for (const [id, specs] of Object.entries(playedBefore)) g = rigPlayed(g, id, specs.map((spec) => ({ spec, turn: 1 })));
    return rigTurn(g, 2);
  };

  it('official example: simultaneous finishers both get 8, next place is skipped, leader of the rest takes the 2', () => {
    let g = race(
      { p1: ['uramaki:5', F], p2: ['uramaki:5', F], p3: [F, F] },
      { p1: ['uramaki:4', 'uramaki:3'], p2: ['uramaki:4', 'uramaki:3'], p3: ['uramaki:5', 'uramaki:3'] },
    );
    g = turn(g, { p1: 'uramaki:5', p2: 'uramaki:5', p3: F });
    assert.deepEqual([scoreOf(g, 'p1'), scoreOf(g, 'p2'), scoreOf(g, 'p3')], [8, 8, 0], 'scored immediately, mid-round');
    assert.deepEqual([played(g, 'p1').length, played(g, 'p2').length], [0, 0], 'finishers discard their uramaki');
    assert.equal(g.discard.filter((c) => c.type === 'uramaki').length, 6);
    assert.deepEqual(getView(g, 'p3').lastReveal!.events, [
      { kind: 'uramaki', playerId: 'p1', place: 1, points: 8 },
      { kind: 'uramaki', playerId: 'p2', place: 1, points: 8 },
    ]);
    g = turn(g, { p1: F, p2: F, p3: F });
    assert.equal(g.phase, 'round-end');
    assert.deepEqual([scoreOf(g, 'p1'), scoreOf(g, 'p2'), scoreOf(g, 'p3')], [8, 8, 2]);
    assert.deepEqual(g.roundScores[0]!.players.map((p) => p.items.filter((i) => i.dish === 'uramaki').map((i) => i.points)), [[8], [8], [2]]);
  });

  it('simultaneous finishers are ranked by total icons: 12 beats 10', () => {
    let g = race(
      { p1: ['uramaki:3', F], p2: ['uramaki:3', F] },
      { p1: ['uramaki:4', 'uramaki:5'], p2: ['uramaki:3', 'uramaki:4'] },
      LAB,
      2,
    );
    g = turn(g, { p1: 'uramaki:3', p2: 'uramaki:3' });
    assert.deepEqual([scoreOf(g, 'p1'), scoreOf(g, 'p2')], [8, 5]);
  });

  it('9 icons do not score; exactly 10 does', () => {
    let g = race({ p1: ['uramaki:3', F], p2: [F, F] }, { p1: ['uramaki:3', 'uramaki:3'] }, LAB, 2);
    g = turn(g, { p1: 'uramaki:3', p2: F });
    assert.equal(scoreOf(g, 'p1'), 0);
    assert.equal(played(g, 'p1').length, 3);
    let h = race({ p1: ['uramaki:4', F], p2: [F, F] }, { p1: ['uramaki:3', 'uramaki:3'] }, LAB, 2);
    h = turn(h, { p1: 'uramaki:4', p2: F });
    assert.equal(scoreOf(h, 'p1'), 8);
  });

  it('a player can claim several places in one round; once all three are gone later finishers get nothing and keep their cards', () => {
    let g = race({ p1: ['uramaki:5', F], p2: [F, F] }, { p1: ['uramaki:5', 'uramaki:5'] }, LAB, 2);
    const step = () => {
      g = rig(g, { p1: ['uramaki:5', F], p2: [F, F] });
      g = turn(g, { p1: 'uramaki:5', p2: F });
      return scoreOf(g, 'p1');
    };
    assert.deepEqual([step(), step(), step(), step(), step(), step(), step()], [8, 8, 13, 13, 15, 15, 15]);
    assert.equal(played(g, 'p1').filter((c) => c.type === 'uramaki').length, 2, 'no place left, so nothing is discarded');
  });

  it('a special order copying uramaki that completes 10 is discarded with the uramaki', () => {
    let g = rig(newGame(2, LAB), { p1: ['special-order', F], p2: [F, F] });
    g = rigPlayed(g, 'p1', [{ spec: 'uramaki:4', id: 'u1', turn: 1 }, { spec: 'uramaki:3', id: 'u2', turn: 1 }]);
    g = pick(rigTurn(g, 2), 'p1', 'special-order', { copyId: 'u1' });
    g = pick(g, 'p2', F);
    assert.equal(scoreOf(g, 'p1'), 8);
    assert.equal(played(g, 'p1').length, 0);
    assert.deepEqual(discardTypes(g), ['special-order', 'uramaki', 'uramaki']);
  });
});

describe('bonus action priority', () => {
  it('chopsticks (1-3), spoon (4-6), menu (7-9), takeout box (10-12) resolve by printed number, not seat', () => {
    let g = newGame(3, PRESET_MENUS[6]!.menu);
    g = rig(
      g,
      { p1: ['tea', 'takeout-box#10', F], p2: ['tofu', 'nigiri:2', 'nigiri:1'], p3: ['menu#7', 'nigiri:3', 'tofu'] },
      ['tempura', 'dumpling', 'eel', 'tea', 'tempura'],
    );
    g = rigPlayed(g, 'p1', [{ spec: 'chopsticks#1', id: 'ch', turn: 1 }, { spec: 'tempura', id: 'tp', turn: 1 }]);
    g = rigPlayed(g, 'p2', [{ spec: 'spoon#5', id: 'sp', turn: 1 }]);
    g = rigTurn(g, 2);
    g = pick(g, 'p1', 'tea', { chopsticks: true });
    g = pick(g, 'p2', 'tofu', { spoon: true });
    g = pick(g, 'p3', 'menu');
    assert.deepEqual([g.pending?.kind, g.pending?.playerId], ['chopsticks', 'p1'], 'chopsticks (1) first although seat order would start the same');
    g = chop(g, 'p1', 'takeout-box');
    assert.deepEqual([g.pending?.kind, g.pending?.playerId], ['spoon', 'p2'], 'spoon (5) next');
    g = ask(g, 'p2', { type: 'nigiri', variant: 3 });
    assert.equal(g.phase, 'actions');
    assert.equal(g.pending?.kind, 'menu', 'menu (7) comes after chopsticks (1) and spoon (5) but before the takeout box (10)');
    assert.equal(g.pending?.playerId, 'p3');
    assert.deepEqual(getView(g, 'p1').lastReveal!.events.map((e) => e.kind), ['chopsticks', 'spoon']);
    const drawn = g.pending?.kind === 'menu' ? g.pending.drawn : [];
    g = act(g, 'p3', { type: 'menu', cardId: drawn.find((c) => c.type === 'eel')!.id });
    assert.equal(g.pending?.kind, 'takeout');
    assert.equal(g.pending?.playerId, 'p1');
    g = act(g, 'p1', { type: 'takeout', cardIds: ['tp'] });
    assert.equal(g.phase, 'draft');
    assert.deepEqual(getView(g, 'p2').lastReveal!.events.map((e) => e.kind), ['chopsticks', 'spoon', 'menu', 'takeout']);
    assert.deepEqual(getView(g, 'p2').lastReveal!.plays.map((p) => [p.playerId, p.via, p.card.type]), [
      ['p1', 'pick', 'tea'], ['p2', 'pick', 'tofu'], ['p3', 'pick', 'menu'],
      ['p1', 'chopsticks', 'takeout-box'], ['p2', 'spoon', 'nigiri'], ['p3', 'menu', 'eel'],
    ]);
  });

  it('a takeout box found through a menu is ordered by its own number among queued takeouts', () => {
    let g = rig(newGame(2, LAB), { p1: ['menu#9', F], p2: ['takeout-box#11', F] }, ['takeout-box#10', 'tea', 'tofu', 'tempura']);
    g = rigPlayed(g, 'p1', [{ spec: 'tempura', id: 'a', turn: 1 }]);
    g = rigPlayed(g, 'p2', [{ spec: 'tempura', id: 'b', turn: 1 }]);
    g = turn(rigTurn(g, 2), { p1: 'menu', p2: 'takeout-box' });
    assert.deepEqual([g.pending?.kind, g.pending?.playerId], ['menu', 'p1']);
    const drawn = g.pending?.kind === 'menu' ? g.pending.drawn : [];
    g = act(g, 'p1', { type: 'menu', cardId: drawn.find((c) => c.type === 'takeout-box')!.id });
    assert.deepEqual([g.pending?.kind, g.pending?.playerId], ['takeout', 'p1'], '#10 before #11');
    g = act(g, 'p1', { type: 'takeout', cardIds: [] });
    assert.deepEqual([g.pending?.kind, g.pending?.playerId], ['takeout', 'p2']);
    g = act(g, 'p2', { type: 'takeout', cardIds: ['b'] });
    assert.equal(g.phase, 'draft');
  });
});

describe('rounds and game end', () => {
  const cardIds = (g: GameState) =>
    [
      ...g.deck, ...g.discard, ...g.dessertPile,
      ...g.players.flatMap((p) => [...p.hand, ...p.desserts, ...p.played]),
      ...(g.pending?.kind === 'menu' ? g.pending.drawn : []),
    ].map((c) => c.id);

  it('collects everything for the next round, keeps played desserts aside, and reshuffles unplayed desserts into the deck', () => {
    const rnd = seededRandom(5);
    let g = newGame(3, PRESET_MENUS[0]!.menu, 21);
    const all = cardIds(g).sort();
    assert.equal(all.length, 54 + 15);
    g = playRound(g, rnd);
    assert.equal(g.phase, 'round-end');
    assert.deepEqual(cardIds(g).sort(), all, 'no card lost or duplicated at round end');
    assert.deepEqual(g.players.map((p) => p.hand.length), [0, 0, 0]);
    const kept = g.players.flatMap((p) => p.desserts).length;
    assert.ok(g.players.every((p) => p.played.every((c) => c.type !== 'green-tea-ice-cream')), 'desserts moved aside');
    const roundOneScores = g.players.map((p) => p.score);

    g = nextRound(g);
    assert.deepEqual([g.round, g.turn, g.phase], [2, 1, 'draft']);
    assert.deepEqual(cardIds(g).sort(), all);
    assert.deepEqual(g.players.map((p) => p.hand.length), [10, 10, 10]);
    assert.deepEqual(g.players.map((p) => p.score), roundOneScores, 'scores persist');
    assert.equal(g.players.flatMap((p) => p.desserts).length, kept, 'kept desserts are not reshuffled');
    const dessertsInPlay = [...g.deck, ...g.players.flatMap((p) => p.hand)].filter((c) => c.type === 'green-tea-ice-cream').length;
    assert.equal(dessertsInPlay, dessertsForRound(3, 1) - kept + dessertsForRound(3, 2), 'round 1 leftovers stay in the deck, plus 3 new desserts');
    assert.equal(g.dessertPile.length, 15 - 5 - 3, 'the pile only supplies new sets; 2-5 players leave 5 unused after round 3');
    assert.ok(g.players.every((p) => p.played.length === 0));
  });

  it('refuses to start the next round before the round is over or after the game is over', () => {
    const g = newGame(2);
    assert.throws(() => nextRound(g), GameRuleError);
    let done = g;
    const rnd = seededRandom(9);
    for (let round = 1; round <= 3; round++) {
      done = playRound(done, rnd);
      if (round < 3) done = nextRound(done);
    }
    assert.equal(done.phase, 'finished');
    assert.throws(() => nextRound(done), /not over/);
    assert.throws(() => act(done, 'p1', { type: 'unpick' }), /only possible while drafting/);
  });

  it('plays three rounds, scores desserts at the end and declares winners', () => {
    const rnd = seededRandom(33);
    let g = newGame(4, PRESET_MENUS[1]!.menu, 3);
    for (let round = 1; round <= 3; round++) {
      g = playRound(g, rnd);
      assert.equal(g.roundScores.length, round);
      if (round < 3) {
        assert.equal(g.phase, 'round-end');
        g = nextRound(g);
      }
    }
    assert.equal(g.phase, 'finished');
    const view = getView(g, 'p1');
    assert.equal(view.roundScores.length, 3);
    assert.ok(view.dessertScores);
    for (const p of view.players) {
      const rounds = view.roundScores.reduce((n, r) => n + r.players.find((x) => x.playerId === p.id)!.total, 0);
      assert.equal(p.score, rounds + view.dessertScores!.find((d) => d.playerId === p.id)!.total);
    }
    const best = Math.max(...view.players.map((p) => p.score));
    assert.ok(view.winners.length >= 1 && view.winners.every((id) => view.players.find((p) => p.id === id)!.score === best));
  });

  describe('winner', () => {
    const finalTurn = (scores: [number, number], desserts: [number, number]) => {
      let g = rig(newGame(2, LAB), { p1: [F], p2: [F] });
      g = { ...g, round: 3, players: g.players.map((p, i) => ({ ...p, score: scores[i]!, desserts: Array.from({ length: desserts[i]! }, (_, k) => ({ id: `d${i}${k}`, type: 'green-tea-ice-cream' as const })) })) };
      return turn(g, { p1: F, p2: F });
    };

    it('highest total wins', () => {
      assert.deepEqual(finalTurn([20, 10], [0, 3]).winners, ['p1']);
    });

    it('a tie goes to the player with the most dessert cards', () => {
      assert.deepEqual(finalTurn([10, 10], [1, 3]).winners, ['p2']);
    });

    it('still tied after the dessert tiebreak: both win', () => {
      assert.deepEqual(finalTurn([10, 10], [2, 2]).winners, ['p1', 'p2']);
    });

    it('game-end dessert points are part of the total (4 ice creams = 12)', () => {
      const g = finalTurn([0, 5], [4, 0]);
      assert.deepEqual(g.players.map((p) => p.score), [12, 5]);
      assert.deepEqual(g.winners, ['p1']);
    });
  });
});
