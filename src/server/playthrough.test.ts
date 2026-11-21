import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { DEFAULT_MENU, type Menu } from '../game/catalog';
import { createGame } from '../game/engine';
import type { GameState, GameView } from '../game/types';
import { Client, closeAll, replaceGame, startServer, table, until } from './net-testkit';
import { assertClientIsClean, expectedChoice, expectedGame, revealProblems } from './view-oracle';

/**
 * Plays whole games through the socket protocol with seeded random but rule-legal decisions, exercising every
 * bonus action (chopsticks, spoon, menu, takeout box, special order) in realistic order. Each decision is derived
 * only from the deciding seat's own view, so a legal move the view does not allow is a protocol bug.
 */

after(closeAll);

const mulberry32 = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const MENUS: Record<string, Menu> = {
  'chopsticks+spoon': { roll: 'maki-roll', appetizers: ['tempura', 'dumpling', 'miso-soup'], specials: ['chopsticks', 'spoon'], dessert: 'pudding' },
  'menu+takeout': { roll: 'uramaki', appetizers: ['onigiri', 'tofu', 'miso-soup'], specials: ['menu', 'takeout-box'], dessert: 'fruit' },
  'special-order+wasabi': { roll: 'temaki', appetizers: ['eel', 'sashimi', 'miso-soup'], specials: ['special-order', 'wasabi'], dessert: 'green-tea-ice-cream' },
  'spoon+takeout': { roll: 'uramaki', appetizers: ['edamame', 'dumpling', 'miso-soup'], specials: ['spoon', 'takeout-box'], dessert: 'pudding' },
  'chopsticks+special-order': { roll: 'maki-roll', appetizers: ['tempura', 'tofu', 'miso-soup'], specials: ['chopsticks', 'special-order'], dessert: 'fruit' },
};

type Rand = () => number;
const oneOf = <T>(rand: Rand, items: readonly T[]): T => items[Math.floor(rand() * items.length)]!;

/** The seat's next pick, built from its own view: a random card, with a utensil or special order target when possible. */
function decidePick(view: GameView, selfId: string, rand: Rand): unknown {
  const card = oneOf(rand, view.hand);
  const mine = view.players.find((p) => p.id === selfId)!;
  const pick: Record<string, unknown> = { type: 'pick', cardIds: [card.id] };
  const targets = mine.played.filter((c) => c.as.type !== 'menu' && c.as.type !== 'takeout-box').map((c) => c.id);
  if (card.type === 'special-order' && targets.length > 0) {
    pick.copyId = oneOf(rand, targets);
    if (rand() < 0.5) pick.useWasabi = false;
  }
  if (rand() < 0.7) {
    if (view.bonuses.chopsticks.length > 0 && view.hand.length >= 2) pick.chopsticksId = view.bonuses.chopsticks[0];
    else if (view.bonuses.spoon.length > 0) pick.spoonId = view.bonuses.spoon[0];
  }
  return pick;
}

function decideAnswer(view: GameView, rand: Rand): unknown {
  const choice = view.choice!;
  switch (choice.kind) {
    case 'chopsticks':
      // Prefer a special order so its copy choice (only asked when it is played by a bonus action) gets exercised.
      return { type: 'chopsticks', cardId: (choice.options.find((c) => c.type === 'special-order') ?? oneOf(rand, choice.options)).id };
    case 'spoon':
    {
      // Asking for a whole family with several variants makes the giver choose, which exercises the `give` choice.
      const families = choice.asks.filter((a) => a.variant === undefined && ['nigiri', 'maki-roll', 'uramaki', 'onigiri', 'fruit'].includes(a.type));
      return { type: 'spoon', ask: oneOf(rand, families.length > 0 && rand() < 0.8 ? families : choice.asks) };
    }
    case 'menu':
      return { type: 'menu', cardId: oneOf(rand, choice.choosable) };
    case 'copy':
      return { type: 'copy', cardId: oneOf(rand, choice.targets).id, ...(choice.emptyWasabi ? { useWasabi: rand() < 0.5 } : {}) };
    case 'takeout':
      return { type: 'takeout', cardIds: choice.options.filter(() => rand() < 0.5).map((c) => c.id) };
    case 'give':
      return { type: 'give', cardId: oneOf(rand, choice.options).id };
  }
}

/** What the server knew when a revision was current: the game plus the room around it. */
interface Snapshot {
  game: GameState;
  hostId: string;
  players: { id: string; name: string; avatar: string; connected: boolean; look: { yaw: number; pitch: number; at?: string } }[];
  menu: Menu;
}

/** Every room view a seat received (pushed or acknowledged) equals what the server's state at that revision allows it to see. */
function assertViewsMatchState(client: Client, snapshots: Map<number, Snapshot>, lobbyNames: string[], menus: Menu[]): void {
  let checked = 0;
  for (const ack of client.joined) {
    assert.deepEqual(Object.keys(ack).sort(), ['code', 'iceServers', 'ok', 'selfId', 'token', 'view'], `${client.selfId}: unexpected fields in a join acknowledgement`);
    assert.deepEqual(ack.iceServers, [{ urls: ['stun:stun.l.google.com:19302'] }]);
  }
  for (const room of [...client.joined.map((ack) => ack.view), ...client.views]) {
    const label = `${client.selfId} view at revision ${room.revision}`;
    assert.equal(room.selfId, client.selfId, label);
    assert.equal(room.code, client.code, label);
    if (!room.game) {
      assert.ok(room.players.every((p) => lobbyNames.includes(p.name)), `${label}: unexpected lobby player names`);
      assert.ok(room.players.some((p) => p.id === room.hostId), `${label}: host is not seated`);
      assert.ok(menus.some((m) => JSON.stringify(m) === JSON.stringify(room.menu)), `${label}: unexpected menu`);
      continue;
    }
    const snapshot = snapshots.get(room.revision);
    assert.ok(snapshot, `${client.selfId}: no server snapshot for revision ${room.revision}`);
    assert.equal(room.hostId, snapshot.hostId, label);
    assert.deepEqual(room.players, snapshot.players, `${label}: roster differs from the server's`);
    assert.deepEqual(room.menu, snapshot.menu, `${label}: menu differs from the server's`);
    const { choice, ...rest } = room.game;
    assert.deepEqual(rest, expectedGame(snapshot.game, client.selfId), `${label}: differs from the server's state`);
    assert.deepEqual(choice, expectedChoice(snapshot.game, client.selfId), `${label}: private choice differs from the server's`);
    checked += 1;
  }
  assert.ok(checked > 0);
}

async function playThrough(names: string[], menu: Menu, seed: number): Promise<void> {
  const logs: string[] = [];
  const { server, url } = await startServer({ log: (m) => logs.push(m), rate: { events: { capacity: 100_000, perSecond: 100_000 }, create: { capacity: 100, perSecond: 100 }, maxConnectionsPerIp: 200 } });
  const clients = await table(url, names);
  const [host] = clients as [Client];
  const room = server.registry.get(host.code)!;
  const rand = mulberry32(seed);
  // The server seats the table at random; seat it from the seed instead so a failing seed replays exactly.
  room.seating = (seats) => {
    const out = [...seats];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
  const synced = (): boolean => clients.every((c) => c.views.length > 0 && c.view.revision === room.revision);
  // One snapshot per revision of the server's own state. Requests go out one at a time, so each revision is exactly one state.
  const snapshots = new Map<number, Snapshot>();
  const record = async (): Promise<void> => {
    await until(synced, 'every seat to receive the latest revision');
    assert.deepEqual(revealProblems(room.game!), [], 'the server\'s own reveal names only players and cards');
    snapshots.set(room.revision, {
      game: structuredClone(room.game!),
      hostId: room.hostId,
      players: room.seats.map((seat) => ({ id: seat.id, name: seat.name, avatar: seat.avatar, connected: seat.socketId !== null, look: { ...seat.look } })),
      menu: structuredClone(room.menu),
    });
  };

  assert.equal((await host.ask('room:menu', { menu })).ok, true, JSON.stringify(menu));
  assert.equal((await host.ask('game:start', {})).ok, true);
  await until(() => clients.every((c) => c.view.game !== null), 'game views');
  await record();
  // The server deals from a random seed; replace the deal with a seeded one so a failing seed replays exactly.
  await replaceGame(server, clients, (state) => createGame(state.players.map((p) => ({ id: p.id, name: p.name })), menu, { seed }));
  await record();

  for (let step = 0; step < 2000 && room.game?.phase !== 'finished'; step += 1) {
    const game = host.view.game!;
    if (game.phase === 'round-end') {
      assert.deepEqual(await host.ask('game:next', {}), { ok: true });
      await record();
    } else if (game.phase === 'draft') {
      for (const c of clients.filter((x) => !x.view.game!.players.find((p) => p.id === x.selfId)!.ready)) {
        const res = await c.act(decidePick(c.view.game!, c.selfId, rand));
        assert.deepEqual(res, { ok: true }, `${c.selfId} pick refused (seed ${seed}, round ${game.round} turn ${game.turn})`);
        await record();
      }
    } else if (game.phase === 'actions') {
      const chooser = clients.find((c) => c.selfId === game.waitingFor);
      assert.ok(chooser, 'actions phase always waits for a seated chooser');
      const res = await chooser.act(decideAnswer(chooser.view.game!, rand));
      assert.deepEqual(res, { ok: true }, `${chooser.selfId} answer refused for ${JSON.stringify(chooser.view.game!.choice)} (seed ${seed})`);
      await record();
    } else {
      assert.fail(`unexpected phase ${game.phase}`);
    }
  }
  assert.equal(room.game?.phase, 'finished', `game did not finish (seed ${seed})`);
  assert.ok(host.view.game!.winners.length >= 1);
  clients.forEach((c) => assertViewsMatchState(c, snapshots, names, [DEFAULT_MENU, menu]));
  clients.forEach(assertClientIsClean);
  assert.deepEqual(logs, [], 'the server logged an internal error');
}

describe('whole games over real sockets', () => {
  for (const [label, menu] of Object.entries(MENUS)) {
    for (const seats of [3, 5]) {
      it(`${label} with ${seats} seats reaches the final scores with only legal moves`, { timeout: 60_000 }, async () => {
        const names = Array.from({ length: seats }, (_, i) => `P${i + 1}`);
        await playThrough(names, menu, seats * 1000 + label.length);
      });
    }
  }
});
