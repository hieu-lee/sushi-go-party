import { ACTION_ORDER_NUMBERS, DEFAULT_MENU, isDishKey, type DishKey, type Menu } from './catalog';
import { act, createGame, getView } from './engine';
import type { Action } from './actions';
import type { Card, Face, GameState, PlayedCard } from './types';

/** Test helpers: build rigged states and drive the real engine through its public API. */

let counter = 0;

/** "nigiri:3" = type:variant, "chopsticks#2" = explicit action priority number. */
export function mkCard(spec: string, id = `t${++counter}`): Card {
  const [head = '', order] = spec.split('#');
  const [type = '', variant] = head.split(':');
  if (!isDishKey(type)) throw new Error(`bad spec ${spec}`);
  const orders = ACTION_ORDER_NUMBERS[type];
  const o = order !== undefined ? Number(order) : orders?.[0];
  return { id, type, ...(variant === undefined ? {} : { variant: Number(variant) }), ...(o === undefined ? {} : { order: o }) };
}

export const players = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `Player ${i + 1}` }));

export const newGame = (n: number, menu: Menu = DEFAULT_MENU, seed = 7) => createGame(players(n), menu, { seed });

/** Replace hands (and optionally the deck) with exact cards. Unlisted players keep their hand. */
export function rig(game: GameState, hands: Record<string, string[]>, deck?: string[]): GameState {
  const g = structuredClone(game);
  for (const p of g.players) if (hands[p.id]) p.hand = hands[p.id]!.map((s) => mkCard(s));
  if (deck) g.deck = deck.map((s) => mkCard(s));
  return g;
}

export interface PlayedSpec {
  spec: string;
  id?: string;
  turn?: number;
  as?: Face;
  flipped?: boolean;
  onWasabi?: string;
}

/** Put cards into a player's play area as if played on earlier turns. */
export function rigPlayed(game: GameState, playerId: string, specs: (string | PlayedSpec)[]): GameState {
  const g = structuredClone(game);
  const p = g.players.find((x) => x.id === playerId)!;
  for (const s of specs) {
    const o: PlayedSpec = typeof s === 'string' ? { spec: s } : s;
    const base = mkCard(o.spec, o.id);
    const played: PlayedCard = {
      ...base,
      as: o.as ?? { type: base.type, ...(base.variant === undefined ? {} : { variant: base.variant }), ...(base.order === undefined ? {} : { order: base.order }) },
      flipped: o.flipped ?? false,
      turn: o.turn ?? 0,
    };
    if (o.onWasabi) played.onWasabi = o.onWasabi;
    p.played.push(played);
  }
  return g;
}

export const rigTurn = (game: GameState, turn: number): GameState => ({ ...structuredClone(game), turn });

const matches = (c: Card, spec: string) => {
  const target = mkCard(spec, 'x');
  return c.type === target.type && (target.variant === undefined || c.variant === target.variant);
};

export const handCard = (game: GameState, playerId: string, spec: string): Card => {
  const found = getView(game, playerId).hand.find((c) => matches(c, spec));
  if (!found) throw new Error(`${playerId} has no ${spec} in hand`);
  return found;
};

interface PickExtras {
  /** true = use the first usable chopsticks, or a specific chopsticks card id. The second card is chosen later via `chop`. */
  chopsticks?: true | string;
  /** true = use the first usable spoon, or a specific spoon card id. The ask is made later via `ask`. */
  spoon?: true | string;
  copyId?: string;
  useWasabi?: boolean;
}

/** Pick one card by spec from the player's current hand. */
export function pick(game: GameState, playerId: string, spec: string, extras: PickExtras = {}): GameState {
  const view = getView(game, playerId);
  const card = view.hand.find((h) => matches(h, spec));
  if (!card) throw new Error(`${playerId} has no ${spec} in hand`);
  const { chopsticks, spoon, ...rest } = extras;
  return act(game, playerId, {
    type: 'pick',
    cardIds: [card.id],
    ...(chopsticks === undefined ? {} : { chopsticksId: chopsticks === true ? view.bonuses.chopsticks[0]! : chopsticks }),
    ...(spoon === undefined ? {} : { spoonId: spoon === true ? view.bonuses.spoon[0]! : spoon }),
    ...rest,
  });
}

/** Answer a pending chopsticks choice with a card spec from hand. */
export const chop = (game: GameState, playerId: string, spec: string): GameState =>
  act(game, playerId, { type: 'chopsticks', cardId: handCard(game, playerId, spec).id });

/** Answer a pending spoon choice. */
export const ask = (game: GameState, playerId: string, card: { type: DishKey; variant?: number }): GameState =>
  act(game, playerId, { type: 'spoon', ask: card });

/** Everyone picks one card spec (or spec list) in seat order; the last pick resolves the turn. */
export function turn(game: GameState, picks: Record<string, string>): GameState {
  let g = game;
  for (const [id, spec] of Object.entries(picks)) g = pick(g, id, spec);
  return g;
}

export const scoreOf = (game: GameState, playerId: string) => game.players.find((p) => p.id === playerId)!.score;
export const roundTotal = (game: GameState, round: number, playerId: string) =>
  game.roundScores.find((r) => r.round === round)!.players.find((p) => p.playerId === playerId)!.total;

// --- Random legal bot (uses only getView + act, like a real client) -------------------------------------

export type Rnd = () => number;

export function seededRandom(seed: number): Rnd {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const choose = <T>(rnd: Rnd, items: readonly T[]): T => items[Math.floor(rnd() * items.length)]!;

/** The action `playerId` would legally send now, or null when it is not their move. */
export function botAction(game: GameState, playerId: string, rnd: Rnd): Action | null {
  const v = getView(game, playerId);
  const me = v.players.find((p) => p.id === playerId)!;
  if (v.phase === 'draft') {
    if (v.myPick) return null;
    const first = choose(rnd, v.hand);
    const pickAction: Extract<Action, { type: 'pick' }> = { type: 'pick', cardIds: [first.id] };
    if (v.bonuses.chopsticks.length > 0 && v.hand.length > 1 && rnd() < 0.7) pickAction.chopsticksId = choose(rnd, v.bonuses.chopsticks);
    if (!pickAction.chopsticksId && v.bonuses.spoon.length > 0 && rnd() < 0.7) pickAction.spoonId = choose(rnd, v.bonuses.spoon);
    if (first.type === 'special-order') {
      const targets = me.played.filter((c) => c.as.type !== 'menu' && c.as.type !== 'takeout-box');
      if (targets.length > 0) pickAction.copyId = choose(rnd, targets).id;
      if (rnd() < 0.3) pickAction.useWasabi = false;
    }
    return pickAction;
  }
  const choice = v.choice;
  if (!choice) return null;
  switch (choice.kind) {
    case 'chopsticks':
      return { type: 'chopsticks', cardId: choose(rnd, choice.options).id };
    case 'spoon':
      return { type: 'spoon', ask: choose(rnd, choice.asks) };
    case 'menu':
      return { type: 'menu', cardId: choose(rnd, choice.choosable) };
    case 'copy':
      return { type: 'copy', cardId: choose(rnd, choice.targets).id, useWasabi: rnd() < 0.7 };
    case 'takeout':
      return { type: 'takeout', cardIds: choice.options.filter(() => rnd() < 0.5).map((c) => c.id) };
    case 'give':
      return { type: 'give', cardId: choose(rnd, choice.options).id };
  }
}

/** Drive the game to the end of the current round (or the game), applying bot actions in random seat order. */
export function playRound(game: GameState, rnd: Rnd, onStep?: (g: GameState) => void): GameState {
  let g = game;
  for (let guard = 0; guard < 5000 && (g.phase === 'draft' || g.phase === 'actions'); guard++) {
    const order = g.players.map((p) => p.id).sort(() => rnd() - 0.5);
    for (const id of order) {
      const action = botAction(g, id, rnd);
      if (action) {
        g = act(g, id, action);
        onStep?.(g);
        break;
      }
    }
  }
  return g;
}
