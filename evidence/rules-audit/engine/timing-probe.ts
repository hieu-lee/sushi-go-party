// Audit probe: advanced timing sequences, each asserted against the rulebook (page refs in comments).
import assert from 'node:assert/strict';
import { act, getView, type GameState, type Menu } from '../../../src/game/engine';
import { ask, chop, newGame, pick, rig, rigPlayed, rigTurn } from '../../../src/game/testkit';

const M: Menu = { roll: 'uramaki', appetizers: ['tempura', 'miso-soup', 'tofu'], specials: ['chopsticks', 'spoon'], dessert: 'pudding' };
const S: Menu = { roll: 'maki-roll', appetizers: ['tempura', 'miso-soup', 'tofu'], specials: ['special-order', 'chopsticks'], dessert: 'pudding' };
const played = (g: GameState, id: string) => g.players.find((p) => p.id === id)!.played;

// T1 (p13 SPECIAL ORDER via chopsticks: "immediately choose which of your already played cards you want to copy"; p14 copies any card previously played this round, incl. this turn's first card)
{
  let g = rig(newGame(2, S), { p1: ['tempura', 'special-order', 'tofu'], p2: ['tofu', 'tofu', 'tofu'] });
  g = rigPlayed(g, 'p1', [{ spec: 'chopsticks', id: 'ch', turn: 1 }]);
  g = pick(rigTurn(g, 2), 'p1', 'tempura', { chopsticks: 'ch' });
  g = pick(g, 'p2', 'tofu');
  g = chop(g, 'p1', 'special-order');
  const tempura = played(g, 'p1').find((c) => c.type === 'tempura')!;
  const choice = getView(g, 'p1').choice;
  assert.equal(choice?.kind, 'copy');
  assert.ok(choice!.kind === 'copy' && choice!.targets.some((c) => c.id === tempura.id), "this turn's pick is a legal copy target");
  g = act(g, 'p1', { type: 'copy', cardId: tempura.id });
  assert.equal(played(g, 'p1').find((c) => c.type === 'special-order')?.as.type, 'tempura');
}

// T2 (p13 spoon + p6 "any turn after the turn in which the card is originally played"): a spoon obtained with a spoon is playable only on a LATER turn; the used spoon changes hands.
{
  let g = rig(newGame(3, M), { p1: ['tempura', 'tofu', 'tofu'], p2: ['spoon', 'tofu', 'tofu'], p3: ['tofu', 'tofu', 'tofu'] });
  g = rigPlayed(g, 'p1', [{ spec: 'spoon', id: 'sp', turn: 1 }]);
  g = pick(rigTurn(g, 2), 'p1', 'tempura', { spoon: 'sp' });
  g = pick(pick(g, 'p2', 'tofu'), 'p3', 'tofu');
  g = ask(g, 'p1', { type: 'spoon' });
  assert.equal(g.phase, 'draft');
  const gained = played(g, 'p1').find((c) => c.type === 'spoon')!;
  assert.equal(gained.turn, 2);
  assert.deepEqual(getView(g, 'p1').bonuses.spoon, [gained.id], 'usable from the next turn on (turn 3), not the turn it was played');
  assert.equal(g.turn, 3);
  assert.equal(played(g, 'p1').some((c) => c.id === 'sp'), false, 'the used spoon left p1');
  assert.ok(g.players[1]!.hand.some((c) => c.id === 'sp') || g.players[2]!.hand.some((c) => c.id === 'sp'), 'used spoon sits in a hand');
}

// T3 (p9 uramaki + p13 EXTRA RULES): reveal finishers score before a chopsticks finisher in the same turn (sequential, documented ambiguity).
{
  let g = rig(newGame(3, M), { p1: ['uramaki:5', 'tofu', 'tofu'], p2: ['tofu', 'uramaki:5', 'tofu'], p3: ['tofu', 'tofu', 'tofu'] });
  g = rigPlayed(g, 'p1', [{ spec: 'uramaki:5', id: 'u1', turn: 1 }]);
  g = rigPlayed(g, 'p2', [{ spec: 'uramaki:5', id: 'u2', turn: 1 }, { spec: 'chopsticks', id: 'ch', turn: 1 }]);
  g = pick(rigTurn(g, 2), 'p1', 'uramaki:5');
  g = pick(g, 'p2', 'tofu', { chopsticks: 'ch' });
  g = pick(g, 'p3', 'tofu');
  g = chop(g, 'p2', 'uramaki:5');
  assert.deepEqual([g.players[0]!.score, g.players[1]!.score], [8, 5]);
}
console.log('ok: timing probes');
