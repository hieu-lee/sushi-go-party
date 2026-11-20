import { actionSchema, type Action, type PickAction } from './actions';
import {
  ACTION_ORDER_NUMBERS,
  DISHES,
  TOTAL_ROUNDS,
  dessertsForRound,
  handSizeFor,
  isDessertKey,
  menuDishKeys,
  validateMenu,
  type DishKey,
  type Menu,
} from './catalog';
import { scoreDesserts, scoreRound } from './scoring';
import type {
  BonusAction,
  BonusCall,
  Card,
  CardAsk,
  ChoiceView,
  Face,
  GameState,
  GameView,
  PendingChoice,
  PlayedCard,
  PlayerScore,
  PlayerState,
  PlayVia,
  RevealEvent,
  ScoreItem,
} from './types';

export * from './catalog';
export * from './actions';
export type * from './types';

export class GameRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GameRuleError';
  }
}

function fail(message: string): never {
  throw new GameRuleError(message);
}

// --- Small helpers ---------------------------------------------------------------------------------

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

/**
 * Deep copy of plain JSON-shaped game data (objects, arrays, primitives, undefined), several times cheaper than
 * structuredClone. Unlike it, a value reachable twice becomes two copies: the engine matches cards by id, never by
 * identity across zones, so that sharing carries no meaning.
 */
function copyState<T>(value: T): T {
  if (Array.isArray(value)) return value.map(copyState) as T;
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key in value) out[key] = copyState((value as Record<string, unknown>)[key]);
    return out as T;
  }
  return value;
}

function nextRandom(state: GameState): number {
  state.rng = (state.rng + 0x6d2b79f5) >>> 0;
  let t = state.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function shuffle<T>(state: GameState, items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(state) * (i + 1));
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
  return items;
}

const card = (id: string, type: DishKey, variant?: number, order?: number): Card => ({
  id,
  type,
  ...(variant === undefined ? {} : { variant }),
  ...(order === undefined ? {} : { order }),
});

/** Strip play-area fields so a played card can go back into a zone. */
const plain = (c: Card): Card => card(c.id, c.type, c.variant, c.order);
const baseFace = (c: Card): Face => ({ type: c.type, ...(c.variant === undefined ? {} : { variant: c.variant }), ...(c.order === undefined ? {} : { order: c.order }) });
const isDessert = (type: DishKey) => DISHES[type].category === 'dessert';

const playerOf = (state: GameState, id: string): PlayerState => state.players.find((p) => p.id === id) ?? fail(`Unknown player ${id}.`);
const seatOf = (state: GameState, id: string) => state.players.findIndex((p) => p.id === id);

const matchesAsk = (c: Card, ask: CardAsk) => c.type === ask.type && (ask.variant === undefined || c.variant === ask.variant);

function emit(state: GameState, event: RevealEvent) {
  state.reveal!.events.push(event);
}

// --- Setup -------------------------------------------------------------------------------------------

function buildCards(menu: Menu): Card[] {
  const cards: Card[] = [];
  let n = 0;
  for (const key of menuDishKeys(menu)) {
    const info = DISHES[key];
    const orders = ACTION_ORDER_NUMBERS[key];
    if (info.variants.length > 0) {
      for (const v of info.variants) for (let i = 0; i < v.copies; i++) cards.push(card(`c${++n}`, key, v.variant));
    } else {
      for (let i = 0; i < info.copies; i++) cards.push(card(`c${++n}`, key, undefined, orders?.[i]));
    }
  }
  return cards;
}

function startRound(state: GameState, round: number) {
  const playerCount = state.players.length;
  shuffle(state, state.dessertPile);
  const desserts = state.dessertPile.splice(0, dessertsForRound(playerCount, round));
  const deck = shuffle(state, [...state.discard, ...desserts]);
  state.discard = [];
  const handSize = handSizeFor(playerCount);
  for (const p of state.players) {
    p.hand = deck.splice(0, handSize);
    p.played = [];
    p.pick = null;
    p.roundItems = [];
  }
  state.deck = deck;
  state.round = round;
  state.turn = 1;
  state.phase = 'draft';
  state.queue = [];
  state.active = null;
  state.pending = null;
  state.uramakiPlaces = 0;
  state.reveal = null;
}

function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0]!;
}

/**
 * Starts a new game and deals round 1. Throws GameRuleError for bad players or an invalid menu.
 * `options.seed` makes shuffles reproducible (tests); by default it is random.
 */
export function createGame(players: { id: string; name: string }[], menu: Menu, options: { seed?: number } = {}): GameState {
  const problem = validateMenu(menu, players.length);
  if (problem) fail(problem);
  if (new Set(players.map((p) => p.id)).size !== players.length || players.some((p) => !p.id)) fail('Player ids must be unique and non-empty.');
  const cards = buildCards(menu);
  const state: GameState = {
    menu: { roll: menu.roll, appetizers: [...menu.appetizers], specials: [...menu.specials], dessert: menu.dessert },
    phase: 'draft',
    round: 1,
    turn: 1,
    players: players.map((p) => ({ id: p.id, name: p.name, hand: [], played: [], desserts: [], score: 0, pick: null, roundItems: [] })),
    deck: [],
    discard: cards.filter((c) => !isDessert(c.type)),
    dessertPile: cards.filter((c) => isDessert(c.type)),
    rng: (options.seed ?? randomSeed()) >>> 0,
    queue: [],
    active: null,
    pending: null,
    uramakiPlaces: 0,
    reveal: null,
    roundScores: [],
    dessertScores: null,
    winners: [],
  };
  startRound(state, 1);
  return state;
}

// --- Play area queries ---------------------------------------------------------------------------------

/** First live wasabi without a nigiri on it. */
function emptyWasabi(p: PlayerState): PlayedCard | undefined {
  return p.played.find((c) => !c.flipped && c.as.type === 'wasabi' && !p.played.some((n) => n.onWasabi === c.id));
}

/** Bonus cards face-up since an earlier turn, lowest priority number first. */
function usableBonus(state: GameState, p: PlayerState, type: 'chopsticks' | 'spoon'): PlayedCard[] {
  return p.played
    .filter((c) => !c.flipped && c.as.type === type && c.turn < state.turn)
    .sort((a, b) => (a.as.order ?? 0) - (b.as.order ?? 0));
}

/** A special order cannot copy a menu / takeout box that is still waiting to resolve this turn. */
const specialOrderTargets = (p: PlayerState) => p.played.filter((c) => c.as.type !== 'menu' && c.as.type !== 'takeout-box').map((c) => c.id);

function takePlayed(p: PlayerState, id: string): PlayedCard | undefined {
  const i = p.played.findIndex((c) => c.id === id);
  return i < 0 ? undefined : p.played.splice(i, 1)[0];
}

function takeFromHand(p: PlayerState, id: string): Card | undefined {
  const i = p.hand.findIndex((c) => c.id === id);
  return i < 0 ? undefined : p.hand.splice(i, 1)[0];
}

// --- Playing cards -------------------------------------------------------------------------------------

function place(
  state: GameState,
  p: PlayerState,
  c: Card,
  as: Face,
  via: PlayVia,
  opts: { flipped?: boolean; copying?: string; wasabi?: boolean },
): PlayedCard {
  const played: PlayedCard = { ...plain(c), as, flipped: opts.flipped ?? false, turn: state.turn };
  if (opts.copying !== undefined) played.copying = opts.copying;
  if (as.type === 'nigiri' && !played.flipped && opts.wasabi) {
    const wasabi = emptyWasabi(p);
    if (wasabi) played.onWasabi = wasabi.id;
  }
  p.played.push(played);
  state.reveal!.plays.push({ playerId: p.id, via, card: copyState(played) });
  return played;
}

function enqueue(state: GameState, action: BonusAction) {
  state.queue.push(action);
  state.queue.sort((a, b) => a.order - b.order || seatOf(state, a.playerId) - seatOf(state, b.playerId));
}

function copyCard(state: GameState, p: PlayerState, so: Card, targetId: string, useWasabi: boolean, via: PlayVia) {
  const target = p.played.find((c) => c.id === targetId);
  if (!target || !specialOrderTargets(p).includes(targetId)) fail('Special order cannot copy that card.');
  place(state, p, so, { ...target!.as }, via, { flipped: target!.flipped, copying: targetId, wasabi: useWasabi && !target!.onWasabi });
  emit(state, { kind: 'special-order', playerId: p.id, copied: targetId });
}

/** Plays a card from hand into the play area. Returns a pending choice when the player must decide. */
function playCard(state: GameState, p: PlayerState, c: Card, via: PlayVia, preset?: { copyId?: string; useWasabi: boolean }): PendingChoice | null {
  if (c.type === 'special-order') {
    const targets = specialOrderTargets(p);
    if (targets.length === 0) {
      state.discard.push(plain(c));
      emit(state, { kind: 'special-order', playerId: p.id, copied: null });
      return null;
    }
    if (preset?.copyId !== undefined) {
      copyCard(state, p, c, preset.copyId, preset.useWasabi, via);
      return null;
    }
    return { kind: 'copy', playerId: p.id, card: plain(c), targets, via };
  }
  place(state, p, c, baseFace(c), via, { wasabi: true });
  if (c.type === 'menu' || c.type === 'takeout-box') {
    enqueue(state, { kind: c.type === 'menu' ? 'menu' : 'takeout', playerId: p.id, cardId: c.id, order: c.order ?? 0 });
  }
  return null;
}

// --- Instant scoring and discards ------------------------------------------------------------------------

function checkMiso(state: GameState) {
  // Discarded soups still count when another soup arrives later in the same turn.
  const soupsPlayed = state.reveal!.plays.filter(({ card }) => !card.flipped && card.as.type === 'miso-soup');
  if (soupsPlayed.length < 2) return;
  const misos = state.players.flatMap((p) => p.played.filter((c) => !c.flipped && c.as.type === 'miso-soup' && c.turn === state.turn).map((c) => ({ p, c })));
  if (misos.length === 0) return;
  for (const { p, c } of misos) {
    takePlayed(p, c.id);
    state.discard.push(plain(c));
  }
  emit(state, { kind: 'miso-discard', cardIds: misos.map((m) => m.c.id), playerIds: [...new Set(misos.map((m) => m.p.id))] });
}

const URAMAKI_PLACES = [8, 5, 2] as const;
const uramakiCards = (p: PlayerState) => p.played.filter((c) => !c.flipped && c.as.type === 'uramaki');
const uramakiIcons = (p: PlayerState) => sum(uramakiCards(p).map((c) => c.as.variant ?? 0));

/** Awards 8/5/2 immediately to players at 10+ icons; simultaneous finishers rank by icons, ties share a place. */
function checkUramaki(state: GameState) {
  const finishers = state.players.filter((p) => uramakiIcons(p) >= 10);
  const iconTotals = [...new Set(finishers.map(uramakiIcons))].sort((a, b) => b - a);
  for (const icons of iconTotals) {
    if (state.uramakiPlaces >= URAMAKI_PLACES.length) return;
    const group = finishers.filter((p) => uramakiIcons(p) === icons);
    const place = state.uramakiPlaces;
    const points = URAMAKI_PLACES[place]!;
    for (const p of group) {
      p.score += points;
      p.roundItems.push({ dish: 'uramaki', label: `Uramaki race, place ${place + 1}`, points });
      for (const c of uramakiCards(p)) {
        takePlayed(p, c.id);
        state.discard.push(plain(c));
      }
      emit(state, { kind: 'uramaki', playerId: p.id, place: place + 1, points });
    }
    state.uramakiPlaces += group.length;
  }
}

// --- Bonus actions -------------------------------------------------------------------------------------------

function completeSpoon(state: GameState, user: PlayerState, giver: PlayerState, spoon: Card, ask: CardAsk, given: Card): PendingChoice | null {
  takeFromHand(giver, given.id);
  giver.hand.push(spoon);
  emit(state, { kind: 'spoon', playerId: user.id, ask, from: giver.id });
  return playCard(state, user, given, 'spoon');
}

/** Spoon announced: the first player to the left holding the card gives it (choosing the variant for a general ask). */
function resolveSpoon(state: GameState, user: PlayerState, spoonCardId: string, ask: CardAsk): PendingChoice | null {
  const spoon = plain(takePlayed(user, spoonCardId) ?? fail('Spoon action lost its card.'));
  const seat = seatOf(state, user.id);
  for (let step = 1; step < state.players.length; step++) {
    const giver = state.players[(seat + step) % state.players.length]!;
    const matches = giver.hand.filter((c) => matchesAsk(c, ask));
    if (matches.length === 0) continue;
    const distinct = matches.filter((c, i) => matches.findIndex((m) => m.variant === c.variant) === i);
    if (distinct.length === 1) return completeSpoon(state, user, giver, spoon, ask, distinct[0]!);
    return { kind: 'give', playerId: giver.id, spoonUserId: user.id, spoon, ask, options: distinct };
  }
  state.discard.push(spoon);
  emit(state, { kind: 'spoon', playerId: user.id, ask, from: null });
  return null;
}

function execute(state: GameState, action: BonusAction): PendingChoice | null {
  const p = playerOf(state, action.playerId);
  switch (action.kind) {
    case 'chopsticks':
      return p.hand.length === 0 ? null : { kind: 'chopsticks', playerId: p.id, cardId: action.cardId };
    case 'spoon':
      return { kind: 'spoon', playerId: p.id, cardId: action.cardId };
    case 'menu': {
      state.discard.push(plain(takePlayed(p, action.cardId) ?? fail('Menu action lost its card.')));
      const drawn = state.deck.splice(0, 4);
      if (drawn.every((c) => c.type === 'menu')) {
        state.deck.push(...drawn);
        shuffle(state, state.deck);
        emit(state, { kind: 'menu', playerId: p.id, cardId: null });
        return null;
      }
      return { kind: 'menu', playerId: p.id, drawn };
    }
    case 'takeout': {
      state.discard.push(plain(takePlayed(p, action.cardId) ?? fail('Takeout box action lost its card.')));
      const options = p.played.filter((c) => c.turn < state.turn && !c.flipped).map((c) => c.id);
      if (options.length === 0) {
        emit(state, { kind: 'takeout', playerId: p.id, flipped: [] });
        return null;
      }
      return { kind: 'takeout', playerId: p.id, options };
    }
  }
}

function flipCards(p: PlayerState, ids: readonly string[]) {
  for (const id of ids) {
    const c = p.played.find((x) => x.id === id)!;
    c.flipped = true;
    delete c.onWasabi;
    for (const other of p.played) if (other.onWasabi === id) delete other.onWasabi;
  }
}

function answerPending(state: GameState, p: PlayerState, action: Action) {
  const pending = state.pending ?? fail('Nothing to answer right now.');
  if (pending.playerId !== p.id) fail('It is not your decision.');
  let next: PendingChoice | null = null;
  if (pending.kind === 'chopsticks' && action.type === 'chopsticks') {
    const second = p.hand.find((c) => c.id === action.cardId) ?? fail('Choose a second card from your hand.');
    const used = takePlayed(p, pending.cardId) ?? fail('Chopsticks action lost its card.');
    takeFromHand(p, second.id);
    p.hand.push(plain(used));
    emit(state, { kind: 'chopsticks', playerId: p.id });
    state.pending = null;
    next = playCard(state, p, second, 'chopsticks');
  } else if (pending.kind === 'spoon' && action.type === 'spoon') {
    checkAsk(state, action.ask);
    if (state.active?.kind === 'spoon') state.active.ask = action.ask;
    state.pending = null;
    next = resolveSpoon(state, p, pending.cardId, action.ask);
  } else if (pending.kind === 'menu' && action.type === 'menu') {
    const chosen = pending.drawn.find((c) => c.id === action.cardId);
    if (!chosen || chosen.type === 'menu') fail('Choose one of the drawn cards (not a menu).');
    const picked = chosen!;
    state.deck.push(...pending.drawn.filter((c) => c !== picked));
    shuffle(state, state.deck);
    emit(state, { kind: 'menu', playerId: p.id, cardId: picked.id });
    state.pending = null;
    next = playCard(state, p, picked, 'menu');
  } else if (pending.kind === 'copy' && action.type === 'copy') {
    if (!pending.targets.includes(action.cardId)) fail('Special order cannot copy that card.');
    state.pending = null;
    copyCard(state, p, pending.card, action.cardId, action.useWasabi ?? true, pending.via);
  } else if (pending.kind === 'takeout' && action.type === 'takeout') {
    const ids = action.cardIds;
    if (new Set(ids).size !== ids.length || ids.some((id) => !pending.options.includes(id))) fail('Choose each eligible card at most once.');
    state.pending = null;
    flipCards(p, ids);
    emit(state, { kind: 'takeout', playerId: p.id, flipped: [...ids] });
  } else if (pending.kind === 'give' && action.type === 'give') {
    const given = pending.options.find((c) => c.id === action.cardId) ?? fail('Give one of the offered cards.');
    state.pending = null;
    next = completeSpoon(state, playerOf(state, pending.spoonUserId), p, pending.spoon, pending.ask, given);
  } else {
    fail(`Expected a ${pending.kind} answer.`);
  }
  state.pending = next;
  checkMiso(state);
  if (!next) {
    checkUramaki(state);
    advance(state);
  }
}

/** Runs queued bonus actions in printed-number order until one needs a decision or the turn ends. */
function advance(state: GameState) {
  while (state.pending === null) {
    const next = state.queue.shift() ?? null;
    state.active = next;
    if (!next) return finishTurn(state);
    state.pending = execute(state, next);
    if (state.pending === null) checkUramaki(state);
  }
}

function checkAsk(state: GameState, ask: CardAsk) {
  const info = DISHES[ask.type];
  if (!menuDishKeys(state.menu).includes(ask.type)) fail(`${info.name} is not on this menu.`);
  if (ask.variant !== undefined && !info.variants.some((v) => v.variant === ask.variant)) fail(`${info.name} has no such variant.`);
}

// --- Turn flow -------------------------------------------------------------------------------------------------

function submitPick(state: GameState, p: PlayerState, a: PickAction) {
  if (state.phase !== 'draft') fail('Picks are only possible while drafting.');
  const [cardId] = a.cardIds;
  const first = p.hand.find((c) => c.id === cardId) ?? fail('That card is not in your hand.');

  if (a.chopsticksId !== undefined && a.spoonId !== undefined) fail('Use only one bonus action card per turn.');

  if (a.chopsticksId !== undefined) {
    if (!usableBonus(state, p, 'chopsticks').some((c) => c.id === a.chopsticksId)) fail('You have no chopsticks to use this turn.');
    if (p.hand.length < 2) fail('Chopsticks need a second card in your hand.');
  }
  if (a.spoonId !== undefined && !usableBonus(state, p, 'spoon').some((c) => c.id === a.spoonId)) fail('You have no spoon to use this turn.');

  if (first.type === 'special-order') {
    const targets = specialOrderTargets(p);
    if (targets.length > 0 && (a.copyId === undefined || !targets.includes(a.copyId))) fail('Choose which played card the special order copies (copyId).');
    if (targets.length === 0 && a.copyId !== undefined) fail('Special order has nothing to copy.');
  } else if (a.copyId !== undefined || a.useWasabi !== undefined) {
    fail('copyId and useWasabi only apply to a special order.');
  }

  p.pick = {
    cardId: first.id,
    ...(a.chopsticksId === undefined ? {} : { chopsticksId: a.chopsticksId }),
    ...(a.spoonId === undefined ? {} : { spoonId: a.spoonId }),
    ...(a.copyId === undefined ? {} : { copyId: a.copyId }),
    useWasabi: a.useWasabi ?? true,
  };
  if (state.players.every((x) => x.pick !== null)) resolveTurn(state);
}

/** Simultaneous reveal and instant effects, then bonus actions by printed number and hand passing. */
function resolveTurn(state: GameState) {
  state.phase = 'actions';
  state.reveal = { round: state.round, turn: state.turn, plays: [], events: [] };
  for (const p of state.players) {
    const pick = p.pick!;
    p.pick = null;
    const first = takeFromHand(p, pick.cardId)!;
    playCard(state, p, first, 'pick', { ...(pick.copyId === undefined ? {} : { copyId: pick.copyId }), useWasabi: pick.useWasabi });
    if (pick.chopsticksId !== undefined) {
      const used = p.played.find((c) => c.id === pick.chopsticksId)!;
      enqueue(state, { kind: 'chopsticks', playerId: p.id, cardId: used.id, order: used.as.order ?? 0 });
    }
    if (pick.spoonId !== undefined) {
      const used = p.played.find((c) => c.id === pick.spoonId)!;
      enqueue(state, { kind: 'spoon', playerId: p.id, cardId: used.id, order: used.as.order ?? 0 });
    }
  }
  checkMiso(state);
  checkUramaki(state);
  advance(state);
}

function finishTurn(state: GameState) {
  const hands = state.players.map((p) => p.hand);
  state.players.forEach((p, i) => {
    p.hand = hands[(i - 1 + hands.length) % hands.length]!;
  });
  if (state.players.every((p) => p.hand.length === 0)) return endRound(state);
  state.turn += 1;
  state.phase = 'draft';
}

function endRound(state: GameState) {
  const scored = scoreRound(state.players, state.uramakiPlaces, state.menu.roll);
  state.roundScores.push({
    round: state.round,
    players: state.players.map((p) => {
      const computed = scored.get(p.id)!;
      p.score += sum(computed.map((i) => i.points));
      const items = [...p.roundItems, ...computed];
      return { playerId: p.id, total: sum(items.map((i) => i.points)), items };
    }),
  });
  for (const p of state.players) {
    const kept = p.played.filter((c) => !c.flipped && isDessert(c.as.type));
    p.desserts.push(...kept.map((c) => card(c.id, c.as.type, c.as.variant)));
    p.played = p.played.filter((c) => !kept.includes(c));
  }
  if (state.round < TOTAL_ROUNDS) {
    state.phase = 'round-end';
    return;
  }
  const dessert = state.menu.dessert;
  if (!isDessertKey(dessert)) return fail('Menu dessert is invalid.');
  const dessertItems = scoreDesserts(state.players, dessert);
  state.dessertScores = state.players.map((p): PlayerScore => {
    const items: ScoreItem[] = dessertItems.get(p.id)!;
    const total = sum(items.map((i) => i.points));
    p.score += total;
    return { playerId: p.id, total, items };
  });
  const best = Math.max(...state.players.map((p) => p.score));
  const leaders = state.players.filter((p) => p.score === best);
  const mostDesserts = Math.max(...leaders.map((p) => p.desserts.length));
  state.winners = leaders.filter((p) => p.desserts.length === mostDesserts).map((p) => p.id);
  state.phase = 'finished';
}

// --- Public API -------------------------------------------------------------------------------------------------

/** Applies a player's action and returns the next state. The input state is never mutated; throws GameRuleError when illegal. */
export function act(game: GameState, playerId: string, action: unknown): GameState {
  const parsed = actionSchema.safeParse(action);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail(`Invalid action${issue ? ` (${issue.path.join('.') || 'payload'}: ${issue.message})` : ''}.`);
  }
  const state = copyState(game);
  const p = playerOf(state, playerId);
  const a = parsed.data;
  switch (a.type) {
    case 'pick':
      submitPick(state, p, a);
      break;
    case 'unpick':
      if (state.phase !== 'draft') fail('Picks are only possible while drafting.');
      p.pick = null;
      break;
    default:
      if (state.phase !== 'actions') fail('Nothing to answer right now.');
      answerPending(state, p, a);
  }
  return state;
}

/** Host-driven: collect cards, deal the next round's hands and desserts. Only legal in 'round-end'. */
export function nextRound(game: GameState): GameState {
  if (game.phase !== 'round-end') fail('The round is not over.');
  const state = copyState(game);
  // "All cards, except for played dessert cards, are collected and re-shuffled together": unplayed
  // desserts stay in the main deck; only the dessert pile supplies each round's new set.
  state.discard = [...state.discard, ...state.deck, ...state.players.flatMap((p) => [...p.played, ...p.hand])].map(plain);
  state.deck = [];
  for (const p of state.players) {
    p.played = [];
    p.hand = [];
  }
  startRound(state, state.round + 1);
  return state;
}

const publicCall = (a: BonusAction): BonusCall => ({
  kind: a.kind,
  playerId: a.playerId,
  order: a.order,
  ...(a.kind === 'spoon' && a.ask ? { ask: a.ask } : {}),
});

function choiceView(state: GameState, p: PlayerState): ChoiceView | null {
  const pending = state.pending;
  if (!pending || pending.playerId !== p.id) return null;
  const playedById = (ids: readonly string[]) => ids.map((id) => p.played.find((c) => c.id === id)!);
  switch (pending.kind) {
    case 'chopsticks':
      return { kind: 'chopsticks', options: p.hand };
    case 'spoon':
      return {
        kind: 'spoon',
        asks: menuDishKeys(state.menu).flatMap((type) => [{ type }, ...DISHES[type].variants.map((v) => ({ type, variant: v.variant }))]),
      };
    case 'menu':
      return { kind: 'menu', drawn: pending.drawn, choosable: pending.drawn.filter((c) => c.type !== 'menu').map((c) => c.id) };
    case 'copy':
      return { kind: 'copy', cardId: pending.card.id, targets: playedById(pending.targets), emptyWasabi: emptyWasabi(p) !== undefined };
    case 'takeout':
      return { kind: 'takeout', options: playedById(pending.options) };
    case 'give':
      return { kind: 'give', ask: pending.ask, to: pending.spoonUserId, options: pending.options };
  }
}

/** Everything `playerId` may see: own hand and private choice, public play areas, no deck or other hands. */
export const getView = (game: GameState, playerId: string): GameView => structuredClone(projectView(game, playerId));

/**
 * `getView` without the copy: the result shares arrays and objects with `game`, which is never mutated once
 * returned by the engine. Serialize it (as socket.io does synchronously on emit) or clone it before mutating.
 */
export const projectView = (game: GameState, playerId: string): GameView => projectViews(game, [playerId])[0]!;

/**
 * `projectView` for several players at once. What does not depend on the viewer is built once, so those values are
 * the same objects in every view; the server serialises them once for the whole table (see stringifyShared).
 */
export function projectViews(game: GameState, playerIds: readonly string[]): GameView[] {
  const waitingFor = game.pending?.playerId ?? null;
  const drafting = game.phase === 'draft';
  const players = game.players.map((p) => ({
    id: p.id,
    name: p.name,
    played: p.played,
    desserts: p.desserts,
    score: p.score,
    handCount: p.hand.length,
    ready: drafting ? p.pick !== null : game.phase === 'actions' ? p.id !== waitingFor : true,
  }));
  const calls = [...(game.active ? [game.active] : []), ...game.queue].map(publicCall);
  return playerIds.map((playerId) => {
    const me = playerOf(game, playerId);
    return {
      phase: game.phase,
      round: game.round,
      turn: game.turn,
      totalRounds: TOTAL_ROUNDS,
      menu: game.menu,
      hand: me.hand,
      players,
      choice: choiceView(game, me),
      waitingFor,
      calls,
      myPick: me.pick?.cardId ?? null,
      bonuses: drafting
        ? { chopsticks: usableBonus(game, me, 'chopsticks').map((c) => c.id), spoon: usableBonus(game, me, 'spoon').map((c) => c.id) }
        : { chopsticks: [], spoon: [] },
      deckCount: game.deck.length,
      lastReveal: game.reveal,
      roundScores: game.roundScores,
      dessertScores: game.dessertScores,
      winners: game.winners,
    };
  });
}
