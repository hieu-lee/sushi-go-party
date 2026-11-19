import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { DISHES, menuDishKeys } from '../game/catalog';
import type { GameState, GameView } from '../game/types';
import { AVATARS, type RoomView } from '../shared/protocol';
import type { Room } from './rooms';
import { snapshotOf } from './net-testkit';
import type { Client } from './net-testkit';

/**
 * Test support: what a seat may be told, written from the server's raw game state and not from `getView`, so a
 * defect in `getView` cannot hide behind itself.
 */

export const norm = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** What a seat may be shown for `state`, written from the server's raw state and not from `getView`. */
export function expectedGame(state: GameState, seatId: string): unknown {
  const me = state.players.find((p) => p.id === seatId)!;
  const drafting = state.phase === 'draft';
  const usable = (type: string): string[] =>
    me.played
      .filter((c) => !c.flipped && c.as.type === type && c.turn < state.turn)
      .sort((a, b) => (a.as.order ?? 0) - (b.as.order ?? 0))
      .map((c) => c.id);
  return norm({
    phase: state.phase,
    round: state.round,
    turn: state.turn,
    totalRounds: 3,
    menu: state.menu,
    hand: me.hand,
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      played: p.played,
      desserts: p.desserts,
      score: p.score,
      handCount: p.hand.length,
      ready: drafting ? p.pick !== null : state.phase === 'actions' ? p.id !== state.pending?.playerId : true,
    })),
    waitingFor: state.pending?.playerId ?? null,
    // The bonus actions called out in the reveal and the spoon's announced card are public (p6, p13); the called card's id is not.
    calls: [...(state.active ? [state.active] : []), ...state.queue].map((call) => ({
      kind: call.kind,
      playerId: call.playerId,
      order: call.order,
      ...(call.kind === 'spoon' && call.ask ? { ask: call.ask } : {}),
    })),
    myPick: me.pick?.cardId ?? null,
    bonuses: drafting ? { chopsticks: usable('chopsticks'), spoon: usable('spoon') } : { chopsticks: [], spoon: [] },
    deckCount: state.deck.length,
    lastReveal: state.reveal,
    roundScores: state.roundScores,
    dessertScores: state.dessertScores,
    winners: state.winners,
  });
}

/** The private choice `seatId` is owed, written from the server's pending decision and not from `getView`. */
export function expectedChoice(state: GameState, seatId: string): unknown {
  const pending = state.pending;
  if (!pending || pending.playerId !== seatId) return null;
  const me = state.players.find((p) => p.id === seatId)!;
  const played = (ids: readonly string[]) => ids.map((id) => me.played.find((c) => c.id === id));
  switch (pending.kind) {
    case 'chopsticks':
      return norm({ kind: 'chopsticks', options: me.hand });
    case 'spoon':
      return norm({ kind: 'spoon', asks: menuDishKeys(state.menu).flatMap((type) => [{ type }, ...DISHES[type].variants.map((v) => ({ type, variant: v.variant }))]) });
    case 'menu':
      return norm({ kind: 'menu', drawn: pending.drawn, choosable: pending.drawn.filter((c) => c.type !== 'menu').map((c) => c.id) });
    case 'copy':
      return norm({
        kind: 'copy',
        cardId: pending.card.id,
        targets: played(pending.targets),
        emptyWasabi: me.played.some((c) => !c.flipped && c.as.type === 'wasabi' && !me.played.some((n) => n.onWasabi === c.id)),
      });
    case 'takeout':
      return norm({ kind: 'takeout', options: played(pending.options) });
    case 'give':
      return norm({ kind: 'give', ask: pending.ask, to: pending.spoonUserId, options: pending.options });
  }
}


const PLAYS = ['pick', 'chopsticks', 'spoon', 'menu'];
const CARD = /^c\d+$/;

/** The raw reveal of `state` names only players of the table, card ids and known play kinds, never free text. */
export function revealProblems(state: GameState): string[] {
  const reveal = state.reveal;
  if (!reveal) return [];
  const players = new Set(state.players.map((p) => p.id));
  const problems: string[] = [];
  const player = (id: unknown, where: string): void => void (players.has(id as string) || problems.push(`${where}: ${String(id).slice(0, 40)} is not a player`));
  const card = (id: unknown, where: string): void => void (CARD.test(id as string) || problems.push(`${where}: ${String(id).slice(0, 40)} is not a card id`));
  for (const play of reveal.plays) {
    player(play.playerId, 'play');
    card(play.card.id, 'play card');
    if (!PLAYS.includes(play.via)) problems.push(`play via ${play.via}`);
  }
  for (const event of reveal.events) {
    if ('playerId' in event) player(event.playerId, event.kind);
    if (event.kind === 'spoon' && event.from !== null) player(event.from, 'spoon from');
    if (event.kind === 'menu' && event.cardId !== null) card(event.cardId, 'menu');
    if (event.kind === 'takeout') event.flipped.forEach((id) => card(id, 'takeout'));
    if (event.kind === 'special-order' && event.copied !== null) card(event.copied, 'special order');
    if (event.kind === 'miso-discard') {
      event.cardIds.forEach((id) => card(id, 'miso'));
      event.playerIds.forEach((id) => player(id, 'miso'));
    }
  }
  return problems;
}

const face = { type: z.string(), variant: z.number().optional(), order: z.number().optional() };
const playedCard = z.strictObject({ id: z.string(), ...face, as: z.strictObject(face), flipped: z.boolean(), onWasabi: z.string().optional(), copying: z.string().optional(), turn: z.number() });
const plainCard = z.strictObject({ id: z.string(), ...face });
const scoreLine = z.strictObject({ playerId: z.string(), total: z.number(), items: z.array(z.strictObject({ dish: z.string(), label: z.string(), points: z.number() })) });
const ask = z.strictObject({ type: z.string(), variant: z.number().optional() });
const revealEvent = z.union([
  z.strictObject({ kind: z.literal('chopsticks'), playerId: z.string() }),
  z.strictObject({ kind: z.literal('spoon'), playerId: z.string(), ask, from: z.string().nullable() }),
  z.strictObject({ kind: z.literal('menu'), playerId: z.string(), cardId: z.string().nullable() }),
  z.strictObject({ kind: z.literal('takeout'), playerId: z.string(), flipped: z.array(z.string()) }),
  z.strictObject({ kind: z.literal('special-order'), playerId: z.string(), copied: z.string().nullable() }),
  z.strictObject({ kind: z.literal('miso-discard'), cardIds: z.array(z.string()), playerIds: z.array(z.string()) }),
  z.strictObject({ kind: z.literal('uramaki'), playerId: z.string(), place: z.number(), points: z.number() }),
]);
const choiceView = z.union([
  z.strictObject({ kind: z.literal('chopsticks'), options: z.array(plainCard) }),
  z.strictObject({ kind: z.literal('spoon'), asks: z.array(ask) }),
  z.strictObject({ kind: z.literal('menu'), drawn: z.array(plainCard), choosable: z.array(z.string()) }),
  z.strictObject({ kind: z.literal('copy'), cardId: z.string(), targets: z.array(playedCard), emptyWasabi: z.boolean() }),
  z.strictObject({ kind: z.literal('takeout'), options: z.array(playedCard) }),
  z.strictObject({ kind: z.literal('give'), ask, to: z.string(), options: z.array(plainCard) }),
]);
/** Everything a seat may be told, down to every nested field; a private choice is held to the same shapes. */
const publicGame = z.strictObject({
  phase: z.string(),
  round: z.number(),
  turn: z.number(),
  totalRounds: z.number(),
  menu: z.strictObject({ roll: z.string(), appetizers: z.array(z.string()), specials: z.array(z.string()), dessert: z.string() }),
  hand: z.array(plainCard),
  players: z.array(z.strictObject({ id: z.string(), name: z.string(), played: z.array(playedCard), desserts: z.array(plainCard), score: z.number(), handCount: z.number(), ready: z.boolean() })),
  choice: choiceView.nullable(),
  waitingFor: z.string().nullable(),
  calls: z.array(z.strictObject({ kind: z.string(), playerId: z.string(), order: z.number(), ask: ask.optional() })),
  myPick: z.string().nullable(),
  bonuses: z.strictObject({ chopsticks: z.array(z.string()), spoon: z.array(z.string()) }),
  deckCount: z.number(),
  lastReveal: z.strictObject({ round: z.number(), turn: z.number(), plays: z.array(z.strictObject({ playerId: z.string(), via: z.string(), card: playedCard })), events: z.array(revealEvent) }).nullable(),
  roundScores: z.array(z.strictObject({ round: z.number(), players: z.array(scoreLine) })),
  dessertScores: z.array(scoreLine).nullable(),
  winners: z.array(z.string()),
});

const roomView = z.strictObject({
  code: z.string(),
  selfId: z.string(),
  hostId: z.string(),
  players: z.array(z.strictObject({ id: z.string(), name: z.string(), avatar: z.enum(AVATARS), connected: z.boolean(), look: z.strictObject({ yaw: z.number(), pitch: z.number(), at: z.string().optional() }) })),
  game: publicGame.nullable(),
  endedBy: z.string().nullable(),
  menu: z.strictObject({ roll: z.string(), appetizers: z.array(z.string()), specials: z.array(z.string()), dessert: z.string() }),
  revision: z.number(),
});

/**
 * Checks every room view a seat ever received, not just the latest: the exact published shape at every depth, lobby included (so no extra
 * field such as a deck or another seat's pick can ride along), a private choice only for the active chooser, and
 * utensils and the pick drawn from the seat's own cards.
 */
export function assertClientIsClean(client: Client): void {
  for (const ack of client.joined) {
    assert.deepEqual(Object.keys(ack).sort(), ['code', 'iceServers', 'ok', 'selfId', 'token', 'view'], `${client.selfId}: unexpected fields in a join acknowledgement`);
    assert.deepEqual(ack.iceServers, [{ urls: ['stun:stun.l.google.com:19302'] }]);
  }
  for (const { event, res } of client.accepted) {
    assert.deepEqual(res, event === 'room:leave' ? { ok: true, seatKept: (res as { seatKept?: boolean }).seatKept } : { ok: true }, `${client.selfId}: ${event} was answered with more than it should`);
    if (event === 'room:leave') assert.equal(typeof (res as { seatKept?: unknown }).seatKept, 'boolean');
  }
  for (const reason of client.closedReasons) assert.equal(reason, 'This table was closed after being idle.', `${client.selfId}: unexpected room:closed reason`);
  assert.deepEqual(client.extraAckArguments, [], `${client.selfId}: an acknowledgement carried more than its answer`);
  assert.ok(!client.replaced || !client.socket.connected, `${client.selfId}: told its seat was taken over while its connection stayed up`);
  assert.deepEqual(client.unexpectedEvents, [], `${client.selfId}: the server sent an event the protocol does not have, or one with the wrong arguments`);
  for (const failure of client.failures) {
    assert.deepEqual(Object.keys(failure).sort(), ['code', 'error', 'ok'], `${client.selfId}: unexpected fields in a refusal`);
    assert.ok(isKnownError(failure.error), `${client.selfId}: an error answer is not one of the server's messages: ${failure.error.slice(0, 120)}`);
  }
  for (const ack of client.joined) {
    assert.match(ack.token, /^[A-Za-z0-9_-]{43}$/, `${client.selfId}: the acknowledged token is not a plain 32-byte token`);
    assert.match(ack.code, /^[A-HJKMNP-Z2-9]{5}$/);
    assert.match(ack.selfId, /^p[0-9a-f]{10}$/);
  }
  [...client.joined.map((ack) => ack.view), ...client.views].forEach((room, index) => {
    const label = `${room.selfId} view #${index} (revision ${room.revision})`;
    assert.ok(client.joined.some((ack) => ack.selfId === room.selfId), `${label}: a view built for a seat this client never held`);
    // Whatever the path it took (push, acknowledgement, resync), the view equals what the room's state owed that seat when it was built.
    const built = snapshotOf(room.code, room.revision, room.hostId);
    assert.ok(built, `${label}: the room never built this view`);
    assert.deepEqual(room.players.map(({ id, name, avatar }) => ({ id, name, avatar })), built.seats, `${label}: roster`);
    assert.deepEqual(room.menu, norm(built.menu), `${label}: menu`);
    assert.equal(room.game === null, built.game === null, `${label}: game presence`);
    if (room.game && built.game) assertGameViewMatches(built.game, room.selfId, room.game, label);
    const shape = roomView.safeParse(room);
    assert.ok(shape.success, `${label}: ${shape.success ? '' : JSON.stringify(shape.error.issues[0])}`);
    const game = room.game;
    if (!game) return;
    assert.ok(game.choice === null || (game.phase === 'actions' && game.waitingFor === room.selfId), `${label}: holds a private choice without being the chooser`);
    const myPlayed = new Set(game.players.find((p) => p.id === room.selfId)!.played.map((c) => c.id));
    for (const id of [...game.bonuses.chopsticks, ...game.bonuses.spoon]) assert.ok(myPlayed.has(id), `${label}: utensil ${id} is not one of the seat's own played cards`);
    assert.ok(game.myPick === null || game.hand.some((c) => c.id === game.myPick), `${label}: myPick is not in the seat's own hand`);
  });
}

const SOURCES = ['../game/engine.ts', '../game/catalog.ts', './rooms.ts', './app.ts', '../shared/schemas.ts'];
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
let patterns: RegExp[] | null = null;

/** The sentences the server can answer with: its own message literals (a `${}` hole matches any text) plus the generic schema complaints. */
function isKnownError(text: string): boolean {
  patterns ??= SOURCES.flatMap((file) => {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    return [...source.matchAll(/(['`])((?:\\.|(?!\1)[^\\\n])*)\1/g)]
      .map((match) => match[2]!)
      .filter((literal) => /^(?:[A-Za-z]|\$\{)[^\n]* [^\n]*[.?)]$/.test(literal) && literal.length >= 12)
      .map((literal) => new RegExp(`^${literal.split(/\$\{[^}]*\}/).map(escape).join('.+')}$`));
  });
  return (text.length <= 200 && patterns.some((pattern) => pattern.test(text))) || /^(Invalid|Too (small|big)|Unrecognized keys?)[^\n]*$/.test(text);
}

/** A seat's game view, whichever way it arrived, equals what the server's state owes that seat, choice included. */
export function assertGameViewMatches(state: GameState, seatId: string, view: GameView, label: string): void {
  const { choice, ...rest } = view;
  assert.deepEqual(rest, expectedGame(state, seatId), `${label}: differs from the server's state`);
  assert.deepEqual(choice, expectedChoice(state, seatId), `${label}: private choice differs from the server's`);
}

/** The room around the game: code, roster, host and menu equal the server's own (presence only when `presence` is set, as it can change without a new revision). */
export function assertRoomMatches(room: Room, view: RoomView, presence: boolean, label: string): void {
  assert.equal(view.code, room.code, label);
  assert.equal(view.hostId, room.hostId, `${label}: host`);
  assert.deepEqual(view.menu, norm(room.menu), `${label}: menu`);
  assert.deepEqual(
    view.players.map(({ id, name }) => ({ id, name })),
    room.seats.map(({ id, name }) => ({ id, name })),
    `${label}: roster`,
  );
  if (presence) assert.deepEqual(view.players.map((p) => p.connected), room.seats.map((seat) => seat.socketId !== null), `${label}: presence`);
}
