import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PRESET_MENUS, act, getView, type GameState, type Menu } from './engine';
import { ask, chop, newGame, pick, rig, rigPlayed, rigTurn, roundTotal, scoreOf, turn } from './testkit';

const played = (g: GameState, id: string) => g.players.find((p) => p.id === id)!.played;
const label = (c: { type: string; variant?: number }) => c.type + (c.variant === undefined ? '' : `:${c.variant}`);
const handLabels = (g: GameState, id: string) => g.players.find((p) => p.id === id)!.hand.map(label);
const playedLabels = (g: GameState, id: string) => played(g, id).map((c) => label(c.as));
const discardTypes = (g: GameState) => g.discard.map((c) => c.type).sort();
const BANQUET = PRESET_MENUS[6]!.menu; // chopsticks + spoon, 3-8 players
const PARTY = PRESET_MENUS[2]!.menu; // menu, 2-6 players
/** 2-player menu with special order and takeout box. */
const LAB: Menu = { roll: 'uramaki', appetizers: ['tempura', 'sashimi', 'dumpling'], specials: ['special-order', 'takeout-box'], dessert: 'green-tea-ice-cream' };
/** Filler card: a lone sashimi scores 0 and has no effect. */
const F = 'sashimi';

describe('simultaneous turns', () => {
  it('reveals every pick together, then passes remaining hands to the left', () => {
    let g = rig(newGame(3), { p1: ['tempura', 'sashimi'], p2: ['nigiri:1', 'tofu'], p3: ['wasabi', 'tea'] });
    g = pick(g, 'p1', 'tempura');
    g = pick(g, 'p2', 'nigiri:1');
    assert.equal(g.turn, 1, 'still waiting for p3');
    assert.deepEqual(playedLabels(g, 'p1'), [], 'picks stay hidden until everyone committed');
    g = pick(g, 'p3', 'wasabi');
    assert.equal(g.phase, 'draft');
    assert.equal(g.turn, 2);
    assert.deepEqual([playedLabels(g, 'p1'), playedLabels(g, 'p2'), playedLabels(g, 'p3')], [['tempura'], ['nigiri:1'], ['wasabi']]);
    assert.deepEqual([handLabels(g, 'p1'), handLabels(g, 'p2'), handLabels(g, 'p3')], [['tea'], ['sashimi'], ['tofu']]);
    const reveal = getView(g, 'p2').lastReveal!;
    assert.deepEqual(reveal.plays.map((p) => [p.playerId, p.card.type, p.via]), [['p1', 'tempura', 'pick'], ['p2', 'nigiri', 'pick'], ['p3', 'wasabi', 'pick']]);
    assert.equal(reveal.turn, 1);
  });

  it('wasabi triples the next nigiri and empty wasabi scores nothing (full round to scoring)', () => {
    let g = rig(newGame(2), { p1: ['wasabi', 'tempura'], p2: ['nigiri:3', 'tempura'] });
    g = turn(g, { p1: 'wasabi', p2: 'tempura' });
    g = turn(g, { p1: 'nigiri:3', p2: 'tempura' });
    assert.equal(g.phase, 'round-end');
    assert.equal(played(g, 'p1').find((c) => c.type === 'nigiri')!.onWasabi, played(g, 'p1').find((c) => c.type === 'wasabi')!.id);
    assert.deepEqual([roundTotal(g, 1, 'p1'), roundTotal(g, 1, 'p2')], [9, 5]);
    assert.deepEqual([scoreOf(g, 'p1'), scoreOf(g, 'p2')], [9, 5]);
  });

  it('a nigiri goes on an empty wasabi, a second nigiri does not', () => {
    let g = rig(newGame(2), { p1: ['wasabi', 'nigiri:1', 'nigiri:2'], p2: [F, F, F] });
    g = turn(g, { p1: 'wasabi', p2: F });
    g = rig(g, { p1: ['nigiri:1', 'nigiri:2'], p2: [F, F] });
    g = turn(g, { p1: 'nigiri:1', p2: F });
    g = rig(g, { p1: ['nigiri:2'], p2: [F] });
    g = turn(g, { p1: 'nigiri:2', p2: F });
    assert.deepEqual(played(g, 'p1').filter((c) => c.type === 'nigiri').map((c) => c.onWasabi !== undefined), [true, false]);
    assert.equal(roundTotal(g, 1, 'p1'), 3 + 2);
  });
});

describe('chopsticks', () => {
  const setup = () => rig(newGame(2), { p1: ['chopsticks', 'tempura', 'tempura', 'sashimi'], p2: ['nigiri:1', 'nigiri:2', 'nigiri:3', 'tea'] });

  it('cannot be used the turn it is played; later the second card is chosen after everyone has revealed', () => {
    let g = setup();
    assert.throws(() => pick(g, 'p1', 'tempura', { chopsticks: 'whatever' }), /no chopsticks/);
    g = turn(g, { p1: 'chopsticks', p2: 'nigiri:1' });
    const chopsticksId = played(g, 'p1')[0]!.id;
    assert.deepEqual(getView(g, 'p1').bonuses, { chopsticks: [chopsticksId], spoon: [] });
    assert.throws(() => act(g, 'p1', { type: 'pick', cardIds: [g.players[0]!.hand[0]!.id, g.players[0]!.hand[1]!.id] }), /Invalid action/);
    g = pick(g, 'p1', 'nigiri:3', { chopsticks: true });
    g = pick(g, 'p2', 'tempura');
    assert.equal(g.phase, 'actions', 'waiting for the second card');
    assert.deepEqual(playedLabels(g, 'p2'), ['nigiri:1', 'tempura'], 'p2 reveal is already public when p1 picks the second card');
    const choice = getView(g, 'p1').choice;
    assert.deepEqual(choice?.kind === 'chopsticks' ? choice.options.map((c) => c.type + ':' + c.variant).sort() : null, ['nigiri:2', 'tea:undefined']);
    assert.equal(getView(g, 'p2').choice, null);
    assert.throws(() => act(g, 'p2', { type: 'chopsticks', cardId: g.players[1]!.hand[0]!.id }), /not your decision/);
    assert.throws(() => act(g, 'p1', { type: 'chopsticks', cardId: 'ghost' }), /second card/);
    g = chop(g, 'p1', 'nigiri:2');
    assert.equal(g.phase, 'draft');
    assert.equal(g.turn, 3);
    assert.deepEqual(playedLabels(g, 'p1'), ['nigiri:3', 'nigiri:2']);
    const reveal = getView(g, 'p2').lastReveal!;
    assert.deepEqual(reveal.plays.map((p) => [p.playerId, p.card.type, p.via]), [['p1', 'nigiri', 'pick'], ['p2', 'tempura', 'pick'], ['p1', 'nigiri', 'chopsticks']]);
    assert.deepEqual(reveal.events, [{ kind: 'chopsticks', playerId: 'p1' }]);
  });

  it('goes back into the hand and is passed on, so the neighbor can play it', () => {
    let g = setup();
    g = turn(g, { p1: 'chopsticks', p2: 'nigiri:1' });
    g = pick(g, 'p1', 'nigiri:3', { chopsticks: true });
    g = chop(pick(g, 'p2', 'tempura'), 'p1', 'nigiri:2');
    assert.deepEqual(handLabels(g, 'p2').sort(), ['chopsticks', 'tea']);
    assert.deepEqual(handLabels(g, 'p1').sort(), ['sashimi', 'tempura']);
    g = turn(g, { p1: 'tempura', p2: 'chopsticks' });
    assert.deepEqual(playedLabels(g, 'p2'), ['nigiri:1', 'tempura', 'chopsticks']);
    assert.equal(played(g, 'p2').at(-1)!.turn, 3);
    assert.deepEqual(getView(g, 'p2').bonuses.chopsticks, [played(g, 'p2').at(-1)!.id], 'usable again from the next turn');
  });

  it('needs a second card in hand, and unused chopsticks score nothing', () => {
    let g = setup();
    g = turn(g, { p1: 'chopsticks', p2: 'nigiri:1' });
    g = turn(g, { p1: 'nigiri:2', p2: 'tempura' });
    g = turn(g, { p1: 'tempura', p2: 'nigiri:3' });
    assert.throws(() => pick(g, 'p1', 'tea', { chopsticks: true }), /second card/);
    g = turn(g, { p1: 'tea', p2: F });
    assert.equal(g.phase, 'round-end');
    const items = g.roundScores[0]!.players.find((p) => p.playerId === 'p1')!.items;
    assert.equal(items.some((i) => i.dish === 'chopsticks'), false);
    assert.deepEqual([roundTotal(g, 1, 'p1'), roundTotal(g, 1, 'p2')], [2 + 1, 1 + 3]);
  });

  it('face-down (flipped) chopsticks are no longer chopsticks', () => {
    let g = rig(newGame(2), { p1: ['tea', 'tea'], p2: ['tea', 'tea'] });
    g = rigPlayed(g, 'p1', [{ spec: 'chopsticks', id: 'ch', flipped: true }]);
    g = rigTurn(g, 2);
    assert.deepEqual(getView(g, 'p1').bonuses.chopsticks, []);
    assert.throws(() => pick(g, 'p1', 'tea', { chopsticks: 'ch' }), /no chopsticks/);
  });
});

describe('bonus action limit', () => {
  it('rejects two utensils together while allowing either one independently', () => {
    let g = rig(newGame(3, BANQUET), { p1: ['tempura', 'nigiri:3'], p2: ['tempura', 'nigiri:2'], p3: ['tempura', 'nigiri:1'] });
    g = rigPlayed(g, 'p1', ['chopsticks', 'spoon']);
    assert.throws(() => pick(g, 'p1', 'tempura', { chopsticks: true, spoon: true }), /one bonus action/);
    assert.equal(getView(pick(g, 'p1', 'tempura', { chopsticks: true }), 'p1').myPick, getView(g, 'p1').hand[0]!.id);
    assert.equal(getView(pick(g, 'p1', 'tempura', { spoon: true }), 'p1').myPick, getView(g, 'p1').hand[0]!.id);
  });
});

describe('spoon', () => {
  const base = () => {
    let g = newGame(3, BANQUET);
    g = rig(g, { p1: ['tempura', 'tea', F], p2: ['nigiri:1', 'nigiri:3', 'tofu'], p3: ['nigiri:2', 'wasabi', 'tofu'] });
    g = rigPlayed(g, 'p1', [{ spec: 'spoon', id: 'sp' }]);
    return rigTurn(g, 2);
  };
  const reveal = (g: GameState) => pick(pick(pick(g, 'p1', 'tempura', { spoon: true }), 'p3', 'wasabi'), 'p2', 'tofu');

  it('the card is announced after everyone has revealed, from the menu (nothing off-menu)', () => {
    const g = reveal(base());
    assert.equal(g.phase, 'actions');
    assert.deepEqual(playedLabels(g, 'p3'), ['wasabi'], 'the reveal is already public');
    assert.equal(g.pending?.kind, 'spoon');
    const choice = getView(g, 'p1').choice;
    const asks = choice?.kind === 'spoon' ? choice.asks : [];
    assert.ok(asks.some((a) => a.type === 'nigiri' && a.variant === undefined));
    assert.ok(asks.some((a) => a.type === 'nigiri' && a.variant === 3));
    assert.ok(asks.some((a) => a.type === 'tempura'));
    assert.equal(asks.some((a) => a.type === 'tofu'), false);
    assert.equal(getView(g, 'p2').choice, null);
    assert.throws(() => ask(g, 'p1', { type: 'tofu' }), /not on this menu/);
    assert.throws(() => ask(g, 'p1', { type: 'nigiri', variant: 9 }), /no such variant/);
    assert.throws(() => ask(g, 'p1', { type: 'tempura', variant: 1 }), /no such variant/);
    assert.throws(() => ask(g, 'p2', { type: 'nigiri' }), /not your decision/);
  });

  it('asking for a general type lets the first player to the left choose which variant to give', () => {
    let g = ask(reveal(base()), 'p1', { type: 'nigiri' });
    assert.equal(g.phase, 'actions');
    assert.equal(g.pending?.playerId, 'p2');
    const v2 = getView(g, 'p2');
    assert.equal(v2.waitingFor, 'p2');
    assert.deepEqual(v2.players.map((p) => p.ready), [true, false, true]);
    assert.equal(v2.choice?.kind, 'give');
    const choice = v2.choice as Extract<NonNullable<typeof v2.choice>, { kind: 'give' }>;
    assert.deepEqual(choice.options.map((c) => c.variant).sort(), [1, 3]);
    assert.equal(choice.to, 'p1');
    assert.equal(getView(g, 'p1').choice, null);
    assert.equal(getView(g, 'p1').waitingFor, 'p2');
    assert.throws(() => act(g, 'p1', { type: 'give', cardId: choice.options[0]!.id }), /not your decision/);
    assert.throws(() => act(g, 'p2', { type: 'give', cardId: 'zzz' }), /offered/);
    assert.throws(() => act(g, 'p2', { type: 'pick', cardIds: ['x'] }), /Picks are only possible/);
    const squid = choice.options.find((c) => c.variant === 3)!;
    g = act(g, 'p2', { type: 'give', cardId: squid.id });
    assert.equal(g.phase, 'draft');
    assert.deepEqual(playedLabels(g, 'p1'), ['tempura', 'nigiri:3']);
    assert.equal(played(g, 'p1').some((c) => c.type === 'spoon'), false);
    assert.deepEqual(getView(g, 'p3').lastReveal!.events, [{ kind: 'spoon', playerId: 'p1', ask: { type: 'nigiri' }, from: 'p2' }]);
    // rotation: p3 received p2's remaining hand, which now holds the spoon; p1 received p3's hand
    assert.deepEqual(handLabels(g, 'p3').sort(), ['nigiri:1', 'spoon']);
    assert.deepEqual(handLabels(g, 'p1').sort(), ['nigiri:2', 'tofu']);
    assert.deepEqual(handLabels(g, 'p2').sort(), ['sashimi', 'tea']);
  });

  it('an exact variant ask needs exactly that card; the first holder to the left gives it automatically', () => {
    const g = ask(reveal(base()), 'p1', { type: 'nigiri', variant: 2 });
    assert.equal(g.phase, 'draft');
    assert.deepEqual(playedLabels(g, 'p1'), ['tempura', 'nigiri:2']);
    assert.deepEqual(handLabels(g, 'p1').sort(), ['spoon', 'tofu'], 'p1 received p3 hand: spoon swapped in for the nigiri');
    assert.deepEqual(handLabels(g, 'p2').sort(), ['sashimi', 'tea']);
    assert.deepEqual(handLabels(g, 'p3').sort(), ['nigiri:1', 'nigiri:3']);
  });

  it('plays the taken card immediately, e.g. nigiri onto an empty wasabi', () => {
    const g = ask(reveal(rigPlayed(base(), 'p1', [{ spec: 'wasabi', id: 'w' }])), 'p1', { type: 'nigiri', variant: 3 });
    assert.equal(played(g, 'p1').find((c) => c.type === 'nigiri')!.onWasabi, 'w');
  });

  it('discards the spoon when no opponent holds the card', () => {
    const g = ask(reveal(base()), 'p1', { type: 'tempura' });
    assert.equal(g.phase, 'draft');
    assert.ok(discardTypes(g).includes('spoon'));
    assert.deepEqual(getView(g, 'p2').lastReveal!.events, [{ kind: 'spoon', playerId: 'p1', ask: { type: 'tempura' }, from: null }]);
    assert.equal([...handLabels(g, 'p1'), ...handLabels(g, 'p2'), ...handLabels(g, 'p3')].includes('spoon'), false);
  });

  it('ignores the spoon user own hand and cards already played this turn', () => {
    let g = rig(base(), { p1: ['tempura', 'nigiri:1', F] });
    g = pick(pick(pick(g, 'p1', 'tempura', { spoon: true }), 'p2', 'nigiri:1'), 'p3', 'tofu');
    g = ask(g, 'p1', { type: 'nigiri', variant: 1 });
    assert.ok(discardTypes(g).includes('spoon'));
  });

  it('can only be called with a spoon played on an earlier turn', () => {
    const g = base();
    assert.throws(() => pick(g, 'p2', 'nigiri:1', { spoon: 'sp' }), /no spoon/);
    assert.throws(() => pick(g, 'p1', 'tempura', { spoon: 'nope' }), /no spoon/);
    const sameTurn = rigPlayed(rigTurn(rig(newGame(3, BANQUET), { p1: ['tempura', 'tea'] }), 2), 'p1', [{ spec: 'spoon', id: 'late', turn: 2 }]);
    assert.throws(() => pick(sameTurn, 'p1', 'tempura', { spoon: 'late' }), /no spoon/);
  });
});

describe('menu', () => {
  const setup = () => rig(newGame(3, PARTY), { p1: ['menu#9', 'tea'], p2: ['tea', 'tea'], p3: ['tea', 'tea'] }, ['menu#7', 'nigiri:3', 'tea', F, 'tofu', 'tempura']);

  it('draws 4 privately, plays one non-menu card, returns the rest and discards the menu', () => {
    let g = setup();
    const deckBefore = g.deck.map((c) => c.id);
    g = turn(g, { p1: 'menu', p2: 'tea', p3: 'tea' });
    assert.equal(g.phase, 'actions');
    const v1 = getView(g, 'p1');
    assert.equal(v1.choice?.kind, 'menu');
    const choice = v1.choice as Extract<NonNullable<typeof v1.choice>, { kind: 'menu' }>;
    assert.deepEqual(choice.drawn.map((c) => c.type), ['menu', 'nigiri', 'tea', 'sashimi']);
    assert.deepEqual(choice.choosable, choice.drawn.slice(1).map((c) => c.id));
    const drawnIds = choice.drawn.map((c) => c.id);
    const spy = JSON.stringify(getView(g, 'p2'));
    for (const id of drawnIds) assert.ok(!spy.includes(`"${id}"`), 'opponents never see the drawn cards');
    assert.equal(getView(g, 'p2').choice, null);
    assert.equal(getView(g, 'p2').deckCount, 2, 'drawn cards are out of the deck while choosing');
    assert.throws(() => act(g, 'p1', { type: 'menu', cardId: drawnIds[0]! }), /not a menu/);
    assert.throws(() => act(g, 'p2', { type: 'menu', cardId: drawnIds[1]! }), /not your decision/);
    assert.throws(() => act(g, 'p1', { type: 'copy', cardId: drawnIds[1]! }), /Expected a menu/);
    g = act(g, 'p1', { type: 'menu', cardId: drawnIds[1]! });
    assert.equal(g.phase, 'draft');
    assert.deepEqual(playedLabels(g, 'p1'), ['nigiri:3']);
    assert.deepEqual(g.deck.map((c) => c.id).sort(), [...deckBefore.slice(4), drawnIds[0]!, drawnIds[2]!, drawnIds[3]!].sort());
    assert.ok(discardTypes(g).includes('menu'));
    assert.deepEqual(getView(g, 'p3').lastReveal!.plays.map((p) => [p.playerId, p.card.type, p.via]), [['p1', 'menu', 'pick'], ['p2', 'tea', 'pick'], ['p3', 'tea', 'pick'], ['p1', 'nigiri', 'menu']]);
  });

  it('skips the choice when only menus are drawn, and draws fewer than four from a short deck', () => {
    let g = rig(newGame(3, PARTY), { p1: ['menu', 'tea'], p2: ['tea', 'tea'], p3: ['tea', 'tea'] }, ['menu#7', 'menu#8']);
    g = turn(g, { p1: 'menu', p2: 'tea', p3: 'tea' });
    assert.equal(g.phase, 'draft');
    assert.equal(g.deck.length, 2);
    assert.deepEqual(getView(g, 'p1').lastReveal!.events, [{ kind: 'menu', playerId: 'p1', cardId: null }]);

    let short = rig(newGame(3, PARTY), { p1: ['menu', 'tea'], p2: ['tea', 'tea'], p3: ['tea', 'tea'] }, [F]);
    short = turn(short, { p1: 'menu', p2: 'tea', p3: 'tea' });
    assert.equal(short.pending?.kind, 'menu');
    const drawn = short.pending?.kind === 'menu' ? short.pending.drawn : [];
    assert.equal(drawn.length, 1);
    short = act(short, 'p1', { type: 'menu', cardId: drawn[0]!.id });
    assert.deepEqual(playedLabels(short, 'p1'), ['sashimi']);
  });

  it('a card played through a menu counts as played this turn (miso soup)', () => {
    let g = rig(newGame(3, PARTY), { p1: ['menu', 'tea'], p2: ['miso-soup', 'tea'], p3: ['tea', 'tea'] }, ['miso-soup', 'tea']);
    g = turn(g, { p1: 'menu', p2: 'miso-soup', p3: 'tea' });
    const drawn = g.pending?.kind === 'menu' ? g.pending.drawn : [];
    g = act(g, 'p1', { type: 'menu', cardId: drawn.find((c) => c.type === 'miso-soup')!.id });
    assert.deepEqual(playedLabels(g, 'p2'), [], 'p2 miso soup was discarded');
    assert.deepEqual(playedLabels(g, 'p1'), [], 'the soup taken through the menu was discarded too');
    assert.equal(discardTypes(g).filter((t) => t === 'miso-soup').length, 2);
  });
});

describe('takeout box', () => {
  const setup = () => {
    const g = rig(newGame(2, LAB), { p1: ['takeout-box', F], p2: [F, F] });
    return rigTurn(
      rigPlayed(g, 'p1', [
        { spec: 'wasabi', id: 'w', turn: 1 },
        { spec: 'nigiri:3', id: 'n', turn: 1, onWasabi: 'w' },
        { spec: 'sashimi', id: 's', turn: 1 },
      ]),
      2,
    );
  };

  it('flips chosen earlier cards face-down, worth 2 each, and discards the box', () => {
    let g = setup();
    g = turn(g, { p1: 'takeout-box', p2: F });
    const v = getView(g, 'p1');
    assert.equal(v.choice?.kind, 'takeout');
    const options = v.choice?.kind === 'takeout' ? v.choice.options.map((c) => c.id).sort() : [];
    assert.deepEqual(options, ['n', 's', 'w'], 'the takeout box itself is not an option');
    assert.throws(() => act(g, 'p1', { type: 'takeout', cardIds: ['n', 'n'] }), /at most once/);
    assert.throws(() => act(g, 'p1', { type: 'takeout', cardIds: ['ghost'] }), /eligible/);
    g = act(g, 'p1', { type: 'takeout', cardIds: ['n', 's'] });
    assert.equal(g.phase, 'draft');
    const n = played(g, 'p1').find((c) => c.id === 'n')!;
    assert.equal(n.flipped, true);
    assert.equal(n.onWasabi, undefined, 'a flipped nigiri leaves the wasabi empty');
    assert.ok(discardTypes(g).includes('takeout-box'));
    assert.deepEqual(getView(g, 'p2').lastReveal!.events, [{ kind: 'takeout', playerId: 'p1', flipped: ['n', 's'] }]);
    g = turn(g, { p1: F, p2: F });
    assert.equal(g.phase, 'round-end');
    assert.equal(roundTotal(g, 1, 'p1'), 4, 'two flipped cards; empty wasabi 0; lone sashimi 0');
  });

  it('flipping a wasabi leaves its nigiri worth the base value; flipping nothing is allowed', () => {
    let g = setup();
    g = turn(g, { p1: 'takeout-box', p2: F });
    g = act(g, 'p1', { type: 'takeout', cardIds: ['w'] });
    assert.equal(played(g, 'p1').find((c) => c.id === 'n')!.onWasabi, undefined);
    g = turn(g, { p1: F, p2: F });
    assert.equal(roundTotal(g, 1, 'p1'), 2 + 3 + 0, 'face-down wasabi 2, squid 3, two sashimi 0');

    let none = setup();
    none = turn(none, { p1: 'takeout-box', p2: F });
    none = act(none, 'p1', { type: 'takeout', cardIds: [] });
    assert.equal(none.phase, 'draft');
  });

  it('does nothing when there are no cards from earlier turns', () => {
    let g = rig(newGame(2, LAB), { p1: ['takeout-box', F], p2: [F, F] });
    g = turn(g, { p1: 'takeout-box', p2: F });
    assert.equal(g.phase, 'draft');
    assert.deepEqual(getView(g, 'p2').lastReveal!.events, [{ kind: 'takeout', playerId: 'p1', flipped: [] }]);
    assert.ok(discardTypes(g).includes('takeout-box'));
  });
});

describe('special order', () => {
  const lab = (playedCards: Parameters<typeof rigPlayed>[2], p1Hand: string[] = ['special-order', F]) =>
    rigTurn(rigPlayed(rig(newGame(2, LAB), { p1: p1Hand, p2: [F, F] }), 'p1', playedCards), 2);
  const soCard = (g: GameState) => played(g, 'p1').find((c) => c.type === 'special-order')!;
  const copyPick = (g: GameState, copyId: string, useWasabi?: boolean) =>
    pick(pick(g, 'p1', 'special-order', { copyId, ...(useWasabi === undefined ? {} : { useWasabi }) }), 'p2', F);
  const finish = (g: GameState) => turn(g, { p1: F, p2: F });

  it('is discarded when there is nothing to copy, and refuses a copy target then', () => {
    const g = rig(newGame(2, LAB), { p1: ['special-order', F], p2: [F, F] });
    assert.throws(() => pick(g, 'p1', 'special-order', { copyId: 'x' }), /nothing to copy/);
    const after = turn(g, { p1: 'special-order', p2: F });
    assert.ok(discardTypes(after).includes('special-order'));
    assert.equal(played(after, 'p1').length, 0);
    assert.deepEqual(getView(after, 'p2').lastReveal!.events, [{ kind: 'special-order', playerId: 'p1', copied: null }]);
  });

  it('must name one of your own played cards as copy target when played from hand', () => {
    const g = lab([{ spec: 'tempura', id: 't1', turn: 1 }]);
    assert.throws(() => pick(g, 'p1', 'special-order'), /copyId/);
    assert.throws(() => pick(g, 'p1', 'special-order', { copyId: 'ghost' }), /copyId/);
    assert.throws(() => pick(g, 'p1', F, { copyId: 't1' }), /only apply to a special order/);
  });

  it('scores as the card it copies (second tempura makes a pair)', () => {
    let g = copyPick(lab([{ spec: 'tempura', id: 't1', turn: 1 }]), 't1');
    assert.deepEqual(soCard(g).as, { type: 'tempura' });
    assert.equal(soCard(g).copying, 't1');
    assert.deepEqual(getView(g, 'p2').lastReveal!.events, [{ kind: 'special-order', playerId: 'p1', copied: 't1' }]);
    g = finish(g);
    assert.equal(g.phase, 'round-end');
    assert.equal(roundTotal(g, 1, 'p1'), 5);
  });

  it('nigiri copy may use an empty wasabi only when its target is bare (rulebook p14)', () => {
    const menu: Menu = { ...LAB, specials: ['special-order', 'wasabi'] };
    for (const paired of [false, true]) {
      for (const useWasabi of [undefined, true, false]) {
        let g = rig(newGame(2, menu), { p1: ['special-order', F], p2: [F, F] });
        const earlier: Parameters<typeof rigPlayed>[2] = paired ? [
          { spec: 'wasabi', id: 'w', turn: 1 },
          { spec: 'nigiri:3', id: 'n', turn: 2, onWasabi: 'w' },
        ] : [
          { spec: 'nigiri:3', id: 'n', turn: 1 },
          { spec: 'wasabi', id: 'w', turn: 2 },
        ];
        g = rigPlayed(g, 'p1', [
          ...earlier,
          { spec: 'wasabi', id: 'spare', turn: 3 },
        ]);
        g = copyPick(rigTurn(g, 4), 'n', useWasabi);
        const usesWasabi = !paired && useWasabi !== false;
        assert.equal(soCard(g).onWasabi, usesWasabi ? 'w' : undefined, `paired=${paired}, useWasabi=${useWasabi}`);
        assert.equal(roundTotal(finish(g), 1, 'p1'), paired || usesWasabi ? 12 : 6);
      }
    }
  });

  it('copying a wasabi gives a second empty wasabi for a later nigiri', () => {
    let g = lab([{ spec: 'wasabi', id: 'w', turn: 1 }, { spec: 'nigiri:1', id: 'n', turn: 1, onWasabi: 'w' }]);
    g = copyPick(g, 'w');
    assert.deepEqual(soCard(g).as, { type: 'wasabi' });
    assert.equal(soCard(g).onWasabi, undefined);
    g = rig(g, { p1: ['nigiri:2'], p2: [F] });
    g = turn(g, { p1: 'nigiri:2', p2: F });
    assert.equal(played(g, 'p1').find((c) => c.type === 'nigiri' && c.variant === 2)!.onWasabi, soCard(g).id);
    assert.equal(roundTotal(g, 1, 'p1'), 3 + 6);
  });

  it('copying a flipped card flips the special order too', () => {
    let g = copyPick(lab([{ spec: 'sashimi', id: 's', turn: 1, flipped: true }]), 's');
    assert.equal(soCard(g).flipped, true);
    assert.deepEqual(soCard(g).as, { type: 'sashimi' });
    g = finish(g);
    assert.equal(roundTotal(g, 1, 'p1'), 2 + 2 + 0, 'two face-down cards, one lone sashimi');
  });

  it('keeps copying its original even after Takeout Box flips that original later', () => {
    let g = rig(newGame(2, LAB), { p1: ['takeout-box', F], p2: [F, F] });
    g = rigPlayed(g, 'p1', [{ spec: 'tempura', id: 't1', turn: 1 }, { spec: 'special-order', id: 'so', turn: 1, as: { type: 'tempura' } }]);
    g = turn(rigTurn(g, 2), { p1: 'takeout-box', p2: F });
    g = act(g, 'p1', { type: 'takeout', cardIds: ['t1'] });
    assert.deepEqual(played(g, 'p1').map((c) => [c.id, c.flipped, c.as.type]), [['t1', true, 'tempura'], ['so', false, 'tempura']]);
    g = finish(g);
    assert.equal(roundTotal(g, 1, 'p1'), 2 + 0, 'flipped tempura 2; the copy alone is a lone tempura');
  });

  it('copying another special order inherits what that order copies', () => {
    let g = copyPick(lab([{ spec: 'dumpling', id: 'd', turn: 1 }, { spec: 'special-order', id: 'so1', turn: 1, as: { type: 'dumpling' }, }]), 'so1');
    assert.equal(played(g, 'p1').filter((c) => c.as.type === 'dumpling').length, 3);
    g = finish(g);
    assert.equal(roundTotal(g, 1, 'p1'), 6);
  });

  it('is chosen at play time when it comes in through chopsticks', () => {
    let g = rig(newGame(2, LAB), { p1: [F, 'special-order'], p2: [F, F] });
    g = rigPlayed(g, 'p1', [{ spec: 'tempura', id: 't1', turn: 1 }, { spec: 'chopsticks', id: 'ch', turn: 1 }]);
    g = pick(rigTurn(g, 2), 'p1', F, { chopsticks: true });
    g = pick(g, 'p2', F);
    g = chop(g, 'p1', 'special-order');
    assert.equal(g.phase, 'actions');
    const choice = getView(g, 'p1').choice;
    assert.equal(choice?.kind, 'copy');
    const targets = choice?.kind === 'copy' ? choice.targets.map((c) => c.id) : [];
    assert.deepEqual(targets.sort(), [played(g, 'p1').find((c) => c.type === 'sashimi')!.id, 't1'].sort(), 'chopsticks left play when used');
    assert.throws(() => act(g, 'p1', { type: 'copy', cardId: 'ghost' }), /cannot copy/);
    g = act(g, 'p1', { type: 'copy', cardId: 't1' });
    assert.equal(g.phase, 'draft');
    assert.deepEqual(playedLabels(g, 'p1').sort(), ['sashimi', 'tempura', 'tempura']);
  });

  it('copying chopsticks carries its number, can be used later, and returns to hand as a special order', () => {
    let g = lab([{ spec: 'chopsticks#2', id: 'ch', turn: 1 }], ['special-order', F, F]);
    g = rig(g, { p2: [F, F, F] });
    g = pick(pick(g, 'p1', 'special-order', { copyId: 'ch' }), 'p2', F);
    assert.deepEqual(soCard(g).as, { type: 'chopsticks', order: 2 });
    g = rigTurn(g, 3);
    g = pick(g, 'p1', F, { chopsticks: soCard(g).id });
    g = chop(pick(g, 'p2', F), 'p1', F);
    assert.equal(played(g, 'p1').some((c) => c.type === 'special-order'), false);
    assert.deepEqual(handLabels(g, 'p2').includes('special-order'), true);
  });

  it('a copied dessert goes aside with the other desserts at round end and is not reshuffled', () => {
    const copied = copyPick(lab([{ spec: 'green-tea-ice-cream', id: 'ic', turn: 1 }]), 'ic');
    const soId = soCard(copied).id;
    const g = finish(copied);
    assert.equal(g.phase, 'round-end');
    assert.deepEqual(g.players[0]!.desserts.map((c) => [c.id, c.type]), [['ic', 'green-tea-ice-cream'], [soId, 'green-tea-ice-cream']]);
    assert.equal(played(g, 'p1').some((c) => c.type === 'special-order' || c.type === 'green-tea-ice-cream'), false);
  });
});
