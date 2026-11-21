import assert from 'node:assert/strict';
import { after, afterEach, describe, it } from 'node:test';
import { DEFAULT_MENU, PRESET_MENUS, handSizeFor, type Menu } from '../game/catalog';
import { rig, rigPlayed } from '../game/testkit';
import type { Card, GameState, GameView } from '../game/types';
import type { Ack, Joined, RoomView } from '../shared/protocol';
import type { SushiServer } from './app';
import { Client, closeAll, connect, replaceGame, startServer, table, takeClients, until } from './net-testkit';
import { assertClientIsClean, assertGameViewMatches, assertRoomMatches, expectedChoice } from './view-oracle';

/**
 * Rule timing and privacy over the real Socket.IO protocol. Rulebook references are to
 * references/official-rules-revised.txt ("Playing a turn" p5, "Special card actions" p6, Card Guide p12-15).
 */

after(closeAll);
// Every client a test opened: all views, join acknowledgements and error answers it received keep to the published shape.
afterEach(() => takeClients().forEach(assertClientIsClean));

const SPOON_ORDER: Menu = { roll: 'maki-roll', appetizers: ['tempura', 'sashimi', 'miso-soup'], specials: ['spoon', 'special-order'], dessert: 'pudding' };
const SPOON_MENU: Menu = { roll: 'maki-roll', appetizers: ['tempura', 'sashimi', 'miso-soup'], specials: ['spoon', 'menu'], dessert: 'pudding' };

interface Game {
  server: SushiServer;
  url: string;
  clients: Client[];
  code: string;
}

async function startGame(names: string[], menu?: Menu): Promise<Game> {
  const { server, url } = await startServer();
  const clients = await table(url, names);
  const host = clients[0]!;
  server.registry.get(host.code)!.seating = (seats) => [...seats]; // tests name seats by join order
  if (menu) assert.equal((await host.ask('room:menu', { menu })).ok, true);
  assert.equal((await host.ask('game:start', {})).ok, true);
  await until(() => clients.every((c) => c.view.game !== null), 'game views');
  return { server, url, clients, code: host.code };
}

/** Waits until every connected seat has received the table's latest revision, so cross-seat reads are not racing delivery. */
const settle = (game: Game): Promise<void> => {
  const room = game.server.registry.get(game.code)!;
  const current = (c: Client): boolean =>
    c.view.revision === room.revision && c.view.hostId === room.hostId && c.view.players.map((p) => p.id).join() === room.seats.map((seat) => seat.id).join();
  return until(() => game.clients.filter((c) => c.socket.connected).every(current), 'every seat to catch up').then(() => {
    for (const c of game.clients.filter((x) => x.socket.connected && x.view.game)) {
      assertGameViewMatches(room.game!, c.selfId, c.view.game!, `${c.selfId} at revision ${room.revision}`);
      assertRoomMatches(room, c.view, false, `${c.selfId} at revision ${room.revision}`);
    }
  });
};

const rigGame = (game: Game, rigger: (state: GameState) => GameState): Promise<void> => replaceGame(game.server, game.clients, rigger);

const ids = (...clients: Client[]): string[] => clients.flatMap((c) => c.view.game!.hand.map((card) => card.id));
const gameOf = (c: Client): GameView => c.view.game!;
/** A private choice carries exactly these fields, none of them a hidden value. */
const fieldsOf = (choice: unknown): string[] => Object.keys(choice as object).sort();
/** The seat's private choice equals, field for field, what the server's own pending decision owes it. */
const assertChoiceIsServers = (game: Game, client: Client): void =>
  assert.deepEqual(client.view.game!.choice, expectedChoice(game.server.registry.get(game.code)!.game!, client.selfId));
/** A join acknowledgement carries exactly the game view the server's state owes that seat. */
const assertAckMatches = (game: Game, res: Ack<Joined>): void => {
  assert.ok(res.ok);
  const room = game.server.registry.get(game.code)!;
  assertGameViewMatches(room.game!, res.selfId, res.view.game!, 'join acknowledgement');
  assertRoomMatches(room, res.view, true, 'join acknowledgement');
};
/**
 * Reclaims `owner`'s seat on a new socket: the acknowledgement must be for that very seat and equal what the server owes it;
 * the new client then takes part in every later `settle`, so what it is pushed afterwards is checked as well.
 */
async function reclaimAs(game: Game, owner: Client): Promise<{ client: Client; res: Ack<Joined> }> {
  const client = await connect(game.url);
  const res = await client.join(game.code, 'x', owner.token);
  assert.ok(res.ok);
  assert.equal(res.selfId, owner.selfId, 'the token reclaims its own seat and no other');
  assertAckMatches(game, res);
  game.clients.push(client);
  await settle(game);
  return { client, res };
}
const refused = (res: Ack): string => (res.ok ? 'ok' : res.code);

describe('lobby: menu and start rules', () => {
  it('shows every legal preset and a custom menu to all seats; only the host may change it', async () => {
    const { url } = await startServer();
    const [host, ann, ben] = await table(url, ['Host', 'Ann', 'Ben']);
    for (const preset of PRESET_MENUS) {
      assert.equal((await host!.ask('room:menu', { menu: preset.menu })).ok, true, preset.id);
      await until(() => [ann!, ben!].every((c) => JSON.stringify(c.view.menu) === JSON.stringify(preset.menu)), preset.id);
      assert.deepEqual(ann!.view.menu, preset.menu);
      assert.deepEqual(ben!.view.menu, preset.menu);
    }
    const custom: Menu = { roll: 'uramaki', appetizers: ['edamame', 'eel', 'dumpling'], specials: ['spoon', 'takeout-box'], dessert: 'fruit' };
    assert.equal((await host!.ask('room:menu', { menu: custom })).ok, true);
    await until(() => [ann!, ben!].every((c) => JSON.stringify(c.view.menu) === JSON.stringify(custom)), 'custom menu');
    const before = ann!.view.revision;
    assert.equal(refused(await ann!.ask('room:menu', { menu: DEFAULT_MENU })), 'forbidden');
    assert.equal(refused(await ann!.ask('game:start', {})), 'forbidden');
    assert.equal(refused(await ann!.ask('game:next', {})), 'forbidden');
    assert.deepEqual(host!.view.menu, custom, 'a rejected request leaves the menu alone');
    assert.equal(host!.view.revision, before);
  });

  it('refuses to start a menu that a join or leave made illegal, and recovers once the host fixes it', async () => {
    const { url } = await startServer();
    const crowd = ['Host', 'B', 'C', 'D', 'E', 'F'];
    const clients = await table(url, crowd);
    const [host] = clients as [Client];
    assert.equal((await host.ask('room:menu', { menu: SPOON_MENU })).ok, true, 'Menu is legal at 6 players');
    const seventh = await connect(url);
    assert.equal((await seventh.join(host.code, 'G')).ok, true);
    await until(() => host.view.players.length === 7, 'seventh seat');
    const start = await host.ask('game:start', {});
    assert.equal(refused(start), 'invalid');
    assert.match(start.ok ? '' : start.error, /Menu cannot be used in a 7 player game/);
    assert.equal(host.view.game, null, 'a refused start deals nothing');
    assert.deepEqual(host.view.menu, SPOON_MENU, 'the menu is kept for the host to fix');
    assert.equal(refused(await host.ask('room:menu', { menu: SPOON_MENU })), 'invalid', 'cannot re-pick it while 7 are seated');
    assert.equal((await host.ask('room:menu', { menu: { ...SPOON_MENU, specials: ['spoon', 'tea'] } })).ok, true, 'Spoon and Tea are legal at 7');
    assert.equal((await host.ask('game:start', {})).ok, true);
    await until(() => seventh.view.game !== null, 'seven-player game');
    assert.equal(gameOf(seventh).hand.length, 8);
  });

  it('refuses spoon and edamame menus at two seats, and a table of one', async () => {
    const { url } = await startServer();
    const solo = await connect(url);
    await solo.create('Solo');
    const lonely = await solo.ask('room:menu', { menu: SPOON_MENU });
    assert.equal(refused(lonely), 'invalid', 'a table of one is validated as a table of two');
    assert.equal(solo.view.menu.specials.includes('spoon'), false);
    const [host, guest] = await table(url, ['Host', 'Guest']);
    const start = { menu: SPOON_MENU };
    const problem = await host!.ask('room:menu', start);
    assert.equal(refused(problem), 'invalid');
    assert.match(problem.ok ? '' : problem.error, /Spoon cannot be used in a 2 player game/);
    const third = await connect(url);
    assert.equal((await third.join(host!.code, 'Third')).ok, true);
    assert.equal((await host!.ask('room:menu', start)).ok, true);
    await until(() => guest!.view.menu.specials.includes('spoon'), 'spoon menu visible to guest');
    assert.deepEqual(await third.ask('room:leave', {}), { ok: true, seatKept: false });
    await until(() => host!.view.players.length === 2, 'third left');
    const refusedStart = await host!.ask('game:start', {});
    assert.equal(refused(refusedStart), 'invalid');
    assert.equal(host!.view.game, null);
    assert.equal((await host!.ask('room:menu', { menu: DEFAULT_MENU })).ok, true);
    assert.equal((await host!.ask('game:start', {})).ok, true);
  });

  it('deals the printed hand sizes and dessert counts for every table size from 2 to 8', async () => {
    // Rulebook p5: 10/10/9/9/8/8/7 cards for 2-8 players; round 1 adds 5 desserts (2-5 players) or 7 (6-8 players).
    // Default menu: nigiri 12 + maki 12 + tempura/sashimi/miso 24 + wasabi/tea 6 = 54 non-dessert cards.
    const { url } = await startServer({ rate: { create: { capacity: 100, perSecond: 100 }, maxConnectionsPerIp: 200 } });
    for (let seats = 2; seats <= 8; seats += 1) {
      const names = Array.from({ length: seats }, (_, i) => `P${i + 1}`);
      const clients = await table(url, names);
      assert.equal((await clients[0]!.ask('game:start', {})).ok, true, `${seats} seats`);
      await until(() => clients.every((c) => c.view.game !== null), `${seats} game views`);
      const desserts = seats >= 6 ? 7 : 5;
      for (const c of clients) {
        assert.equal(gameOf(c).hand.length, handSizeFor(seats), `${seats} seats: hand`);
        assert.equal(gameOf(c).deckCount, 54 + desserts - seats * handSizeFor(seats), `${seats} seats: deck`);
      }
      assert.deepEqual(clients.map((c) => gameOf(c).hand.length), Array(seats).fill([10, 10, 9, 9, 8, 8, 7][seats - 2]));
    }
    const full = await table(url, Array.from({ length: 8 }, (_, i) => `Q${i + 1}`));
    const ninth = await connect(url);
    assert.equal(refused(await ninth.join(full[0]!.code, 'Ninth')), 'full');
    assert.equal(full[0]!.view.players.length, 8);
  });

  it('does not start with an offline seat and keeps the game closed to newcomers after the deal', async () => {
    const { url } = await startServer();
    const [host, ann, ben] = await table(url, ['Host', 'Ann', 'Ben']);
    ben!.socket.disconnect();
    await until(() => host!.view.players.find((p) => p.id === ben!.selfId)?.connected === false, 'ben offline');
    const blocked = await host!.ask('game:start', {});
    assert.equal(refused(blocked), 'conflict');
    assert.equal(host!.view.game, null);
    const back = await connect(url);
    assert.equal((await back.join(host!.code, 'Ben', ben!.token)).ok, true);
    assert.equal((await host!.ask('game:start', {})).ok, true);
    const late = await connect(url);
    assert.equal(refused(await late.join(host!.code, 'Late')), 'forbidden');
    assert.equal(refused(await ann!.ask('room:menu', { menu: DEFAULT_MENU })), 'forbidden');
    assert.equal(refused(await host!.ask('room:menu', { menu: DEFAULT_MENU })), 'conflict');
  });
});

describe('draft: simultaneous hidden choices (rulebook p5 "Playing a turn")', () => {
  it('shows observers nothing but a ready flag until the last seat commits, then reveals everything at once', async () => {
    const game = await startGame(['Ann', 'Ben', 'Cy']);
    const [ann, ben, cy] = game.clients as [Client, Client, Client];
    const annHand = ids(ann);
    const privateToAnn = (view: RoomView): string[] => annHand.filter((id) => JSON.stringify(view).includes(`"${id}"`));
    assert.deepEqual(privateToAnn(ben.view), [], 'ben never sees ann\'s hand');
    const before = structuredClone(gameOf(ben));

    const picked = gameOf(ann).hand[3]!;
    assert.equal((await ann.act({ type: 'pick', cardIds: [picked.id] })).ok, true);
    await until(() => gameOf(ben).players.find((p) => p.id === ann.selfId)!.ready, 'ann ready');
    await until(() => gameOf(cy).players.find((p) => p.id === ann.selfId)!.ready, 'ann ready (cy)');
    assert.deepEqual(privateToAnn(ben.view), [], 'picked card id not disclosed to ben');
    assert.deepEqual(privateToAnn(cy.view), [], 'picked card id not disclosed to cy');
    const after = structuredClone(gameOf(ben));
    after.players.find((p) => p.id === ann.selfId)!.ready = false;
    assert.deepEqual(after, before, 'ben only gained the ready flag');
    assert.equal(gameOf(ann).hand.length, 10, 'the committed card is still in the hand until the reveal');
    assert.deepEqual(gameOf(ben).players.map((p) => p.played), [[], [], []]);

    assert.equal((await ben.pickFirst()).ok, true);
    await until(() => gameOf(cy).players.find((p) => p.id === ben.selfId)!.ready, 'ben ready');
    assert.equal(gameOf(cy).phase, 'draft', 'nothing is revealed while one seat is still deciding');
    assert.deepEqual(gameOf(cy).players.map((p) => p.played), [[], [], []]);
    assert.equal(gameOf(cy).lastReveal, null);

    const cyPick = gameOf(cy).hand[0]!;
    assert.equal((await cy.act({ type: 'pick', cardIds: [cyPick.id] })).ok, true);
    await until(() => game.clients.every((c) => gameOf(c).turn === 2), 'turn 2');
    for (const c of game.clients) {
      const view = gameOf(c);
      assert.equal(view.phase, 'draft');
      assert.equal(view.myPick, null);
      assert.deepEqual(view.lastReveal!.plays.map((p) => p.playerId), [ann.selfId, ben.selfId, cy.selfId]);
      assert.equal(view.lastReveal!.plays.find((p) => p.playerId === ann.selfId)!.card.id, picked.id);
    }
  });

  it('keeps utensil, wasabi and special order details hidden, and lets a seat revise them before the reveal', async () => {
    const game = await startGame(['Ann', 'Ben', 'Cy'], SPOON_ORDER);
    const [ann, ben, cy] = game.clients as [Client, Client, Client];
    await rigGame(game, (state) => {
      const [a, b, c] = state.players.map((p) => p.id) as [string, string, string];
      let next = rig(state, { [a]: ['special-order', 'tempura', 'sashimi'], [b]: ['nigiri:1', 'nigiri:3', 'sashimi'], [c]: ['tempura', 'tempura', 'sashimi'] });
      next = rigPlayed(next, a, [{ spec: 'tempura', id: 'a-tempura' }, { spec: 'spoon#4', id: 'a-spoon' }]);
      return next;
    });
    const snapshot = structuredClone(gameOf(ben));
    const hidden = async (): Promise<void> => {
      await settle(game);
      const seen = structuredClone(gameOf(ben));
      seen.players.find((p) => p.id === ann.selfId)!.ready = false;
      assert.deepEqual(seen, snapshot, 'ben learns nothing about ann\'s pick beyond ready');
      assert.equal(gameOf(cy).myPick, null);
    };
    const specialOrder = gameOf(ann).hand.find((c) => c.type === 'special-order')!;
    const tempura = gameOf(ann).hand.find((c) => c.type === 'tempura')!;
    const sashimi = gameOf(ann).hand.find((c) => c.type === 'sashimi')!;

    assert.equal((await ann.act({ type: 'pick', cardIds: [specialOrder.id], copyId: 'a-tempura', useWasabi: false })).ok, true);
    await until(() => gameOf(ben).players.find((p) => p.id === ann.selfId)!.ready, 'ready');
    await hidden();
    assert.equal((await ann.act({ type: 'unpick' })).ok, true);
    await until(() => !gameOf(ben).players.find((p) => p.id === ann.selfId)!.ready, 'unready');
    assert.deepEqual(gameOf(ben), snapshot, 'unpick restores ben\'s view exactly');
    assert.equal((await ann.act({ type: 'pick', cardIds: [sashimi.id], spoonId: 'a-spoon' })).ok, true);
    await until(() => gameOf(ben).players.find((p) => p.id === ann.selfId)!.ready, 'ready again');
    await hidden();
    assert.equal((await ann.act({ type: 'pick', cardIds: [tempura.id] })).ok, true, 'a plain re-pick replaces the utensil call');
    assert.equal(gameOf(ann).myPick, tempura.id);
    await hidden();

    assert.equal((await ben.pickFirst()).ok, true);
    assert.equal((await cy.pickFirst()).ok, true);
    await until(() => gameOf(ann).phase === 'draft' && gameOf(ann).turn === 2, 'reveal');
    await settle(game);
    const reveal = gameOf(ben).lastReveal!;
    assert.deepEqual(reveal.plays.find((p) => p.playerId === ann.selfId)!.card.id, tempura.id, 'the final revision is what gets played');
    assert.equal(reveal.events.length, 0, 'the retracted spoon and special order never fired');
    assert.equal(gameOf(ann).players.find((p) => p.id === ann.selfId)!.played.some((c) => c.id === 'a-spoon'), true, 'unused spoon stays in play');
  });

  it('applies simultaneous picks of different seats at the same revision, and a duplicate of one seat only once', async () => {
    const game = await startGame(['Ann', 'Ben', 'Cy', 'Di']);
    const [ann, ben, cy, di] = game.clients as [Client, Client, Client, Client];
    const revision = ann.view.revision;
    const pick = (c: Client) => c.act({ type: 'pick', cardIds: [gameOf(c).hand[0]!.id] }, revision);
    const first = await Promise.all([pick(ann), pick(ben), pick(cy)]);
    assert.deepEqual(first.map(refused), ['ok', 'ok', 'ok']);
    const twice = await Promise.all([pick(di), pick(di), pick(di)]);
    assert.deepEqual(twice.map(refused).sort(), ['ok', 'stale', 'stale']);
    await settle(game);
    await until(() => game.clients.every((c) => gameOf(c).turn === 2), 'turn 2 after exactly four picks');
    for (const c of game.clients) assert.equal(gameOf(c).hand.length, 8, 'nine cards dealt, one played');
    assert.deepEqual(gameOf(ann).lastReveal!.plays.map((p) => p.playerId), game.clients.map((c) => c.selfId), 'exactly one play per seat (miso soups may then discard themselves)');

    const replay = await Promise.all(game.clients.map((c) => c.act({ type: 'pick', cardIds: [gameOf(c).hand[0]!.id] }, revision)));
    assert.deepEqual(replay.map(refused), ['stale', 'stale', 'stale', 'stale'], 'last turn\'s requests cannot be replayed into this turn');
    await settle(game);
    assert.deepEqual(gameOf(ann).players.map((p) => p.ready), [false, false, false, false]);
  });

  it('refuses a repeated or pipelined request from a seat that already acted, and one from an earlier turn', async () => {
    const game = await startGame(['Ann', 'Ben', 'Cy']);
    const [ann, ben, cy] = game.clients as [Client, Client, Client];
    const revision = ann.view.revision;
    const card = gameOf(ann).hand[0]!.id;
    const pick = { type: 'pick', cardIds: [card] };
    const doubled = await Promise.all([ann.act(pick, revision), ann.act(pick, revision), ann.act({ type: 'unpick' }, revision)]);
    assert.deepEqual(doubled.map(refused), ['ok', 'stale', 'stale'], 'the first request wins; the rest of the burst is dropped, not re-applied');
    await settle(game);
    assert.equal(gameOf(ann).myPick, card);
    const afterOwnPick = ann.view.revision;
    assert.equal((await ben.pickFirst()).ok, true);
    assert.equal((await cy.pickFirst()).ok, true);
    await until(() => gameOf(ann).turn === 2, 'turn 2');
    await settle(game);
    const late = await ann.act({ type: 'pick', cardIds: [gameOf(ann).hand[0]!.id] }, afterOwnPick);
    assert.equal(refused(late), 'stale', 'a request built on last turn\'s table is not applied to this turn');
    await settle(game);
    assert.equal(gameOf(ann).myPick, null);
  });

  it('refuses an unpick that races the final pick instead of hiding the already-revealed card again', async () => {
    const game = await startGame(['Ann', 'Ben']);
    const [ann, ben] = game.clients as [Client, Client];
    assert.equal((await ann.pickFirst()).ok, true);
    const revision = ann.view.revision;
    const [unpick, last] = await Promise.all([ann.act({ type: 'unpick' }, revision), ben.pickFirst()]);
    assert.equal(refused(last), 'ok');
    if (refused(unpick) === 'ok') {
      assert.equal(gameOf(ann).phase, 'draft', 'unpick won the race, so the turn must still be open');
      assert.equal(gameOf(ann).turn, 1);
    } else {
      assert.equal(refused(unpick), 'stale');
      await until(() => gameOf(ann).turn === 2, 'reveal');
      await settle(game);
    }
  });
});

describe('draft: offline seats', () => {
  it('keeps a committed pick across a reconnect and waits for an offline seat instead of playing for it', async () => {
    const game = await startGame(['Ann', 'Ben', 'Cy']);
    const [ann, ben, cy] = game.clients as [Client, Client, Client];
    assert.equal((await ann.pickFirst()).ok, true);
    assert.equal((await ben.pickFirst()).ok, true);
    const pick = gameOf(ann).myPick;
    const hand = gameOf(ann).hand.map((c) => c.id);
    ann.socket.disconnect();
    cy.socket.disconnect();
    await until(() => ben.view.players.filter((p) => !p.connected).length === 2, 'two seats offline');
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(gameOf(ben).phase, 'draft', 'the last seat is offline, so nothing is picked or revealed for it');
    assert.equal(gameOf(ben).turn, 1);
    assert.equal(gameOf(ben).lastReveal, null);

    const { client: annBack, res: rejoined } = await reclaimAs(game, ann);
    assert.equal(rejoined.ok && rejoined.view.game!.myPick, pick, 'the committed pick survives the reconnect');
    assert.deepEqual(rejoined.ok && rejoined.view.game!.hand.map((c) => c.id), hand);
    assert.equal((await annBack.act({ type: 'unpick' })).ok, true, 'and can still be revised');
    assert.equal((await annBack.pickFirst()).ok, true);

    const { client: cyBack, res: cyJoined } = await reclaimAs(game, cy);
    assert.equal(cyJoined.ok && cyJoined.view.game!.myPick, null, 'a seat that never committed is not committed for it');
    assert.equal((await cyBack.pickFirst()).ok, true);
    await until(() => gameOf(ben).turn === 2, 'turn 2 only after the last seat picked');
    await settle(game);
  });

  it('answers a foreign or invented card id with the same error, so ids cannot be probed', async () => {
    const game = await startGame(['Ann', 'Ben']);
    const [ann, ben] = game.clients as [Client, Client];
    const foreign = await ben.act({ type: 'pick', cardIds: [gameOf(ann).hand[0]!.id] });
    const invented = await ben.act({ type: 'pick', cardIds: ['c99999'] });
    assert.deepEqual(foreign, invented);
    assert.equal(gameOf(ben).myPick, null);
  });
});

describe('actions: private choices and public bonus actions (rulebook p6, p13)', () => {
  it('runs spoon, give and the played card as a chain only the rightful seat can answer or see', async () => {
    const game = await startGame(['Ann', 'Ben', 'Cy'], SPOON_ORDER);
    const [ann, ben, cy] = game.clients as [Client, Client, Client];
    await rigGame(game, (state) => {
      const [a, b, c] = state.players.map((p) => p.id) as [string, string, string];
      const next = rig(state, {
        [a]: ['tempura', 'tempura', 'tempura'],
        [b]: ['nigiri:1', 'nigiri:3', 'sashimi'],
        [c]: ['nigiri:2', 'sashimi', 'sashimi'],
      });
      return rigPlayed(next, a, [{ spec: 'spoon#4', id: 'a-spoon' }]);
    });
    const [benEgg, benSquid] = [gameOf(ben).hand[0]!, gameOf(ben).hand[1]!];
    const cySalmon = gameOf(cy).hand[0]!;
    assert.deepEqual(gameOf(ann).bonuses.spoon, ['a-spoon']);
    assert.deepEqual(gameOf(ben).bonuses.spoon, []);

    const spoonStartRevision = ben.view.revision;
    assert.equal((await ann.act({ type: 'pick', cardIds: [gameOf(ann).hand[0]!.id], spoonId: 'a-spoon' })).ok, true);
    assert.equal((await ben.act({ type: 'pick', cardIds: [gameOf(ben).hand[2]!.id] })).ok, true);
    assert.equal((await cy.act({ type: 'pick', cardIds: [gameOf(cy).hand[1]!.id] })).ok, true);
    await until(() => game.clients.every((c) => gameOf(c).waitingFor === ann.selfId), 'spoon announcement pending');

    for (const c of game.clients) assert.deepEqual(gameOf(c).calls, [{ kind: 'spoon', playerId: ann.selfId, order: 4 }], 'the called spoon is public, its card id and ask are not yet');
    assert.equal(gameOf(ann).choice?.kind, 'spoon');
    assert.deepEqual(fieldsOf(gameOf(ann).choice), ['asks', 'kind']);
    assertChoiceIsServers(game, ann);
    assert.equal(gameOf(ben).choice, null);
    assert.equal(gameOf(cy).choice, null);
    const asks = (gameOf(ann).choice as { asks: { type: string }[] }).asks.map((a) => a.type);
    assert.ok(asks.includes('nigiri') && !asks.includes('menu'), 'asks are limited to the menu in play');
    assert.equal(refused(await ben.act({ type: 'spoon', ask: { type: 'nigiri' } })), 'invalid', 'only the spoon user may announce');
    assert.equal(refused(await cy.act({ type: 'give', cardId: cySalmon.id })), 'invalid');
    assert.equal(refused(await ann.act({ type: 'spoon', ask: { type: 'wasabi' } })), 'invalid', 'wasabi is not on this menu');
    assert.equal(gameOf(ann).waitingFor, ann.selfId, 'a refused ask changes nothing');

    assert.equal((await ann.act({ type: 'spoon', ask: { type: 'nigiri' } })).ok, true);
    await until(() => game.clients.every((c) => gameOf(c).waitingFor === ben.selfId), 'give pending');
    for (const c of game.clients) assert.deepEqual(gameOf(c).calls, [{ kind: 'spoon', playerId: ann.selfId, order: 4, ask: { type: 'nigiri' } }], 'the announced card is public to every seat');
    assert.equal(gameOf(ben).choice?.kind, 'give');
    assert.deepEqual(fieldsOf(gameOf(ben).choice), ['ask', 'kind', 'options', 'to']);
    assertChoiceIsServers(game, ben);
    assert.deepEqual([(gameOf(ben).choice as { ask: unknown }).ask, (gameOf(ben).choice as { to: string }).to], [{ type: 'nigiri' }, ann.selfId]);
    assert.deepEqual((gameOf(ben).choice as { options: { id: string }[] }).options.map((c) => c.id).sort(), [benEgg.id, benSquid.id].sort());
    for (const watcher of [ann, cy]) {
      assert.equal(gameOf(watcher).choice, null, 'the giver\'s options are private');
      const seen = JSON.stringify(watcher.view);
      assert.ok(!seen.includes(`"${benSquid.id}"`) && !seen.includes(`"${benEgg.id}"`), 'ben\'s hand stays hidden from the other seats');
    }
    assert.equal(refused(await ann.act({ type: 'give', cardId: benSquid.id })), 'invalid', 'the spoon user cannot choose for the giver');
    assert.equal(refused(await cy.act({ type: 'give', cardId: benSquid.id })), 'invalid');
    assert.equal(refused(await ben.act({ type: 'give', cardId: cySalmon.id })), 'invalid', 'only offered cards can be given');
    assert.equal(refused(await ben.act({ type: 'give', cardId: benSquid.id }, spoonStartRevision)), 'stale', 'ben\'s decision did not exist at that revision');
    await settle(game); // the view re-sent with the refusal is the seat's own
    assert.equal(gameOf(ben).waitingFor, ben.selfId);

    assert.equal((await ben.act({ type: 'give', cardId: benSquid.id })).ok, true);
    await until(() => game.clients.every((c) => gameOf(c).phase === 'draft' && gameOf(c).turn === 2), 'turn 2');
    const reveal = gameOf(cy).lastReveal!;
    assert.deepEqual(
      reveal.plays.map((p) => [p.playerId, p.via]),
      [[ann.selfId, 'pick'], [ben.selfId, 'pick'], [cy.selfId, 'pick'], [ann.selfId, 'spoon']],
      'the spoon play is public and comes after the simultaneous reveal',
    );
    assert.equal(reveal.plays[3]!.card.id, benSquid.id);
    assert.deepEqual(reveal.events, [{ kind: 'spoon', playerId: ann.selfId, ask: { type: 'nigiri' }, from: ben.selfId }]);
    assert.ok(gameOf(cy).hand.some((c) => c.id === 'a-spoon'), 'the spoon sits in the giver\'s hand, which was then passed on to cy');
    assert.ok(!gameOf(ann).hand.some((c) => c.id === benSquid.id));
  });

  it('asks the chopsticks user for a second card, then for the special order target, and keeps both private', async () => {
    const game = await startGame(['Ann', 'Ben', 'Cy'], { ...SPOON_ORDER, specials: ['chopsticks', 'special-order'] });
    const [ann, ben, cy] = game.clients as [Client, Client, Client];
    await rigGame(game, (state) => {
      const [a, b, c] = state.players.map((p) => p.id) as [string, string, string];
      const next = rig(state, { [a]: ['sashimi', 'special-order', 'tempura'], [b]: ['nigiri:1', 'nigiri:3', 'sashimi'], [c]: ['sashimi', 'tempura', 'nigiri:1'] });
      return rigPlayed(next, a, [{ spec: 'tempura', id: 'a-tempura' }, { spec: 'chopsticks#2', id: 'a-chop' }]);
    });
    const [sashimi, order, spare] = [gameOf(ann).hand[0]!, gameOf(ann).hand[1]!, gameOf(ann).hand[2]!];
    assert.deepEqual(gameOf(ann).bonuses.chopsticks, ['a-chop']);
    assert.equal((await ann.act({ type: 'pick', cardIds: [sashimi.id], chopsticksId: 'a-chop' })).ok, true);
    assert.equal((await ben.pickFirst()).ok, true);
    assert.equal((await cy.pickFirst()).ok, true);
    await until(() => gameOf(cy).waitingFor === ann.selfId, 'chopsticks pending');
    await settle(game);
    assert.equal(gameOf(ann).choice?.kind, 'chopsticks');
    assert.deepEqual(fieldsOf(gameOf(ann).choice), ['kind', 'options']);
    assertChoiceIsServers(game, ann);
    assert.deepEqual((gameOf(ann).choice as { options: Card[] }).options, gameOf(ann).hand, 'the options are exactly the seat\'s own hand');
    assert.deepEqual((gameOf(ann).choice as { options: Card[] }).options.map((c) => c.id).sort(), [order.id, spare.id].sort());
    assert.equal(gameOf(ben).choice, null);
    assert.ok(!JSON.stringify(cy.view).includes(`"${order.id}"`), 'the second card stays hidden until it is played');
    assert.equal(refused(await ann.act({ type: 'chopsticks', cardId: sashimi.id })), 'invalid', 'the first card is already on the table');

    assert.equal((await ann.act({ type: 'chopsticks', cardId: order.id })).ok, true);
    await until(() => gameOf(cy).waitingFor === ann.selfId && gameOf(ann).choice?.kind === 'copy', 'copy pending');
    await settle(game);
    const targets = (gameOf(ann).choice as { targets: { id: string }[] }).targets.map((c) => c.id);
    assert.deepEqual([...targets].sort(), ['a-tempura', sashimi.id].sort(), 'the card played a moment ago is already a target');
    assert.deepEqual(fieldsOf(gameOf(ann).choice), ['cardId', 'emptyWasabi', 'kind', 'targets']);
    assertChoiceIsServers(game, ann);
    assert.deepEqual([(gameOf(ann).choice as { cardId: string }).cardId, (gameOf(ann).choice as { emptyWasabi: boolean }).emptyWasabi], [order.id, false]);
    assert.equal(gameOf(cy).choice, null);
    assert.equal(refused(await ann.act({ type: 'copy', cardId: 'not-played' })), 'invalid');
    assert.equal((await ann.act({ type: 'copy', cardId: 'a-tempura' })).ok, true);
    await until(() => game.clients.every((c) => gameOf(c).turn === 2), 'turn 2');
    const reveal = gameOf(ben).lastReveal!;
    assert.deepEqual(reveal.plays.map((p) => p.via), ['pick', 'pick', 'pick', 'chopsticks']);
    assert.equal(reveal.plays[3]!.card.copying, 'a-tempura');
    assert.deepEqual(reveal.events, [{ kind: 'chopsticks', playerId: ann.selfId }, { kind: 'special-order', playerId: ann.selfId, copied: 'a-tempura' }]);
    assert.ok(gameOf(ben).hand.some((c) => c.id === 'a-chop'), 'the chopsticks went back into ann\'s hand, which was then passed to ben');
  });

  // p11 Miso Soup: two soups played in one turn are discarded at once, so a later bonus play cannot copy them
  // (red on dae673c, fixed by 3ecdf45).
  it('does not offer a clashed miso soup as a special order target', async () => {
    const game = await startGame(['Ann', 'Ben', 'Cy'], { ...SPOON_ORDER, specials: ['chopsticks', 'special-order'] });
    const [ann, ben, cy] = game.clients as [Client, Client, Client];
    await rigGame(game, (state) => {
      const [a, b, c] = state.players.map((p) => p.id) as [string, string, string];
      const next = rig(state, { [a]: ['miso-soup', 'special-order', 'tempura'], [b]: ['miso-soup', 'nigiri:1', 'sashimi'], [c]: ['sashimi', 'tempura', 'nigiri:1'] });
      return rigPlayed(next, a, [{ spec: 'tempura', id: 'a-tempura' }, { spec: 'chopsticks#2', id: 'a-chop' }]);
    });
    const [annMiso, order] = [gameOf(ann).hand[0]!, gameOf(ann).hand[1]!];
    const benMiso = gameOf(ben).hand[0]!;
    assert.equal((await ann.act({ type: 'pick', cardIds: [annMiso.id], chopsticksId: 'a-chop' })).ok, true);
    assert.equal((await ben.act({ type: 'pick', cardIds: [benMiso.id] })).ok, true);
    assert.equal((await cy.pickFirst()).ok, true);
    await until(() => gameOf(ann).choice?.kind === 'chopsticks', 'chopsticks pending');
    await settle(game);
    assert.ok(game.clients.every((c) => gameOf(c).players.every((p) => p.played.every((card) => card.type !== 'miso-soup'))), 'both soups are already discarded');
    assert.equal((await ann.act({ type: 'chopsticks', cardId: order.id })).ok, true);
    await until(() => gameOf(ann).choice?.kind === 'copy', 'copy pending');
    await settle(game);
    const targets = (gameOf(ann).choice as { targets: { id: string }[] }).targets.map((c) => c.id);
    assert.ok(!targets.includes(annMiso.id) && !targets.includes(benMiso.id), 'a discarded soup is not a target');
    const waiting = ann.view.revision;
    assert.equal(refused(await ann.act({ type: 'copy', cardId: annMiso.id })), 'invalid');
    assert.equal(ann.view.revision, waiting, 'the refused copy changed nothing');
    assert.equal((await ann.act({ type: 'copy', cardId: 'a-tempura' })).ok, true);
  });

  it('shows a menu draw only to its chooser and accepts only a drawn non-menu card from that seat', async () => {
    const game = await startGame(['Ann', 'Ben', 'Cy'], SPOON_MENU);
    const [ann, ben, cy] = game.clients as [Client, Client, Client];
    await rigGame(game, (state) => {
      const [a, b, c] = state.players.map((p) => p.id) as [string, string, string];
      const next = rig(
        state,
        { [a]: ['menu', 'tempura', 'tempura'], [b]: ['sashimi', 'sashimi', 'nigiri:1'], [c]: ['sashimi', 'tempura', 'nigiri:1'] },
        ['menu', 'nigiri:3', 'tempura', 'sashimi', 'pudding', 'pudding'],
      );
      return next;
    });
    const menuCard = gameOf(ann).hand.find((c) => c.type === 'menu')!;
    for (const c of [ann, ben, cy]) assert.equal((await c.pickFirst()).ok, true);
    await until(() => game.clients.every((c) => gameOf(c).waitingFor === ann.selfId), 'menu pending');
    const choice = gameOf(ann).choice as { kind: string; drawn: { id: string; type: string }[]; choosable: string[] };
    assert.equal(choice.kind, 'menu');
    assert.deepEqual(choice.drawn.map((c) => c.type), ['menu', 'nigiri', 'tempura', 'sashimi']);
    assert.deepEqual(fieldsOf(choice), ['choosable', 'drawn', 'kind']);
    assertChoiceIsServers(game, ann);
    const [drawnMenu, drawnNigiri] = [choice.drawn[0]!, choice.drawn[1]!];
    assert.deepEqual(choice.choosable, choice.drawn.slice(1).map((c) => c.id));
    for (const watcher of [ben, cy]) {
      const seen = JSON.stringify(watcher.view);
      assert.equal(gameOf(watcher).choice, null);
      for (const card of choice.drawn) assert.ok(!seen.includes(`"${card.id}"`), `drawn card ${card.type} leaked to ${watcher.selfId}`);
    }
    assert.equal(refused(await ben.act({ type: 'menu', cardId: drawnNigiri.id })), 'invalid', 'another seat cannot pick for the chooser');
    assert.equal(refused(await ann.act({ type: 'menu', cardId: drawnMenu.id })), 'invalid', 'a second menu may not be chosen');
    assert.equal(refused(await ann.act({ type: 'menu', cardId: menuCard.id })), 'invalid', 'only drawn cards are choosable');
    assert.equal(gameOf(ann).waitingFor, ann.selfId);
    const remaining = gameOf(ann).deckCount;

    const answeredAt = ann.view.revision;
    assert.equal((await ann.act({ type: 'menu', cardId: drawnNigiri.id })).ok, true);
    await until(() => game.clients.every((c) => gameOf(c).turn === 2), 'turn 2');
    assert.equal(refused(await ann.act({ type: 'menu', cardId: drawnNigiri.id }, answeredAt)), 'stale', 'a replay of the answer is refused');
    await settle(game);
    assert.equal(refused(await ann.act({ type: 'menu', cardId: drawnNigiri.id })), 'invalid', 'and so is one stamped with the current revision');
    assert.equal(gameOf(cy).deckCount, remaining + 3, 'three unchosen cards went back into the deck');
    assert.deepEqual(gameOf(cy).lastReveal!.events, [{ kind: 'menu', playerId: ann.selfId, cardId: drawnNigiri.id }]);
    const annPlays = gameOf(cy).lastReveal!.plays.filter((p) => p.playerId === ann.selfId);
    assert.deepEqual(annPlays.map((p) => [p.via, p.card.type]), [['pick', 'menu'], ['menu', 'nigiri']]);
  });
});

describe('refusals', () => {
  it('give the same answers whatever the undealt deck and the other seats\' hands hold', async () => {
    const refusalsFor = async (hands: [string[], string[], string[]], deck: string[]): Promise<string[]> => {
      const game = await startGame(['Ann', 'Ben', 'Cy'], SPOON_MENU);
      const [ann, ben, cy] = game.clients as [Client, Client, Client];
      await rigGame(game, (state) => {
        const [a, b, c] = state.players.map((p) => p.id) as [string, string, string];
        return rig(state, { [a]: hands[0], [b]: hands[1], [c]: hands[2] }, deck);
      });
      const menuCard = gameOf(ann).hand[0]!.id;
      await ben.act({ type: 'pick', cardIds: ['c99999'] });
      await ben.act({ type: 'pick', cardIds: [menuCard] });
      for (const c of [ann, ben, cy]) assert.equal((await c.pickFirst()).ok, true);
      await until(() => gameOf(ann).choice?.kind === 'menu', 'menu pending');
      await settle(game);
      const drawn = (gameOf(ann).choice as { drawn: { id: string; type: string }[] }).drawn;
      const menuAt = drawn.findIndex((c) => c.type === 'menu'); // its place in the draw differs from table to table
      const other = drawn[(menuAt + 1) % drawn.length]!;
      await ben.act({ type: 'menu', cardId: other.id });
      await ann.act({ type: 'menu', cardId: drawn[menuAt]!.id });
      await ann.act({ type: 'menu', cardId: menuCard });
      await ann.act({ type: 'give', cardId: other.id });
      await ann.act({ type: 'spoon', ask: { type: 'nigiri' } });
      await ann.act({ type: 'takeout', cardIds: [] });
      await ben.act({ type: 'pick', cardIds: [other.id] });
      await ann.ask('game:next', {});
      await ann.ask('room:menu', { menu: SPOON_MENU });
      await ann.ask('game:start', {});
      await ben.ask('game:action', { action: { type: 'unpick' } });
      return game.clients.flatMap((c) => c.failures.map((f) => `${f.code}: ${f.error}`));
    };
    // Every table draws a menu card (so choosing it is refused) at a different place. Each table changes the cards of at least one seat the others see only as a hand count, and the undealt deck.
    const first = await refusalsFor([['menu', 'tempura', 'tempura'], ['sashimi', 'sashimi', 'nigiri:1'], ['sashimi', 'tempura', 'nigiri:1']], ['menu', 'nigiri:3', 'tempura', 'sashimi', 'pudding', 'pudding']);
    const second = await refusalsFor([['menu', 'tempura', 'tempura'], ['tempura', 'nigiri:2', 'miso-soup'], ['nigiri:3', 'miso-soup', 'wasabi']], ['pudding', 'tempura', 'menu', 'nigiri:1', 'miso-soup', 'sashimi']);
    const third = await refusalsFor([['menu', 'sashimi', 'nigiri:3'], ['sashimi', 'sashimi', 'nigiri:1'], ['sashimi', 'tempura', 'nigiri:1']], ['sashimi', 'menu', 'pudding', 'nigiri:2', 'tempura', 'miso-soup']);
    assert.ok(first.length >= 10, `provoked ${first.length} refusals`);
    assert.deepEqual(second, first);
    assert.deepEqual(third, first);
  });
});

describe('refusals during a pending give', () => {
  it('give the same answers whatever the undealt deck and the other seats\' hands hold', async () => {
    const refusalsFor = async (annHand: string[], benHand: string[], cyHand: string[], deck: string[]): Promise<string[]> => {
      const game = await startGame(['Ann', 'Ben', 'Cy'], SPOON_ORDER);
      const [ann, ben, cy] = game.clients as [Client, Client, Client];
      await rigGame(game, (state) => {
        const [a, b, c] = state.players.map((p) => p.id) as [string, string, string];
        const next = rig(state, { [a]: annHand, [b]: benHand, [c]: cyHand }, deck);
        return rigPlayed(next, a, [{ spec: 'spoon#4', id: 'a-spoon' }]);
      });
      assert.equal((await ann.act({ type: 'pick', cardIds: [gameOf(ann).hand[0]!.id], spoonId: 'a-spoon' })).ok, true);
      assert.equal((await ben.act({ type: 'pick', cardIds: [gameOf(ben).hand[2]!.id] })).ok, true);
      assert.equal((await cy.act({ type: 'pick', cardIds: [gameOf(cy).hand[1]!.id] })).ok, true);
      await until(() => gameOf(ann).choice?.kind === 'spoon', 'spoon pending');
      assert.equal((await ann.act({ type: 'spoon', ask: { type: 'nigiri' } })).ok, true);
      await until(() => gameOf(ben).choice?.kind === 'give', 'give pending');
      await settle(game);
      const offered = (gameOf(ben).choice as { options: { id: string }[] }).options;
      await ann.act({ type: 'give', cardId: offered[0]!.id });
      await cy.act({ type: 'give', cardId: offered[0]!.id });
      await ben.act({ type: 'give', cardId: gameOf(cy).hand[0]!.id });
      await ben.act({ type: 'give', cardId: gameOf(ann).hand[0]!.id });
      await ben.act({ type: 'give', cardId: 'c99999' });
      await ben.act({ type: 'menu', cardId: offered[0]!.id });
      await ann.act({ type: 'spoon', ask: { type: 'sashimi' } });
      await cy.act({ type: 'pick', cardIds: [gameOf(cy).hand[0]!.id] });
      await ann.ask('game:next', {});
      return game.clients.flatMap((c) => c.failures.map((f) => `${f.code}: ${f.error}`));
    };
    // The giver's own offered variants differ too, as do the other seats' hands and the deck.
    const first = await refusalsFor(['tempura', 'tempura', 'tempura'], ['nigiri:1', 'nigiri:3', 'sashimi'], ['nigiri:2', 'sashimi', 'sashimi'], ['nigiri:3', 'menu', 'pudding']);
    const second = await refusalsFor(['tempura', 'tempura', 'tempura'], ['nigiri:2', 'nigiri:3', 'sashimi'], ['sashimi', 'tempura', 'miso-soup'], ['pudding', 'tempura', 'nigiri:1']);
    const third = await refusalsFor(['tempura', 'sashimi', 'miso-soup'], ['nigiri:1', 'nigiri:2', 'sashimi'], ['nigiri:2', 'sashimi', 'sashimi'], ['sashimi', 'miso-soup', 'tempura']);
    assert.ok(first.length >= 7, `provoked ${first.length} refusals`);
    assert.deepEqual(second, first);
    assert.deepEqual(third, first);
  });
});

describe('reconnect, duplicate sockets and host migration during a pending choice', () => {
  async function pendingMenu(): Promise<{ game: Game; chooser: Client; others: [Client, Client]; drawn: string[] }> {
    const game = await startGame(['Ann', 'Ben', 'Cy'], SPOON_MENU);
    const [ann, ben, cy] = game.clients as [Client, Client, Client];
    await rigGame(game, (state) => {
      const [a, b, c] = state.players.map((p) => p.id) as [string, string, string];
      return rig(state, { [a]: ['menu', 'tempura', 'tempura'], [b]: ['sashimi', 'sashimi', 'nigiri:1'], [c]: ['sashimi', 'tempura', 'nigiri:1'] }, ['nigiri:3', 'tempura', 'sashimi', 'menu', 'pudding']);
    });
    for (const c of [ann, ben, cy]) assert.equal((await c.pickFirst()).ok, true);
    await until(() => gameOf(ann).choice?.kind === 'menu', 'menu pending');
    await settle(game);
    return { game, chooser: ann, others: [ben, cy], drawn: (gameOf(ann).choice as { drawn: { id: string }[] }).drawn.map((c) => c.id) };
  }

  it('holds the game while the chooser is offline and hands the same private choice back on reclaim', async () => {
    const { game, chooser, others, drawn } = await pendingMenu();
    const [ben, cy] = others;
    const revision = ben.view.revision;
    chooser.socket.disconnect();
    await until(() => gameOf(ben).players.find((p) => p.id === chooser.selfId) !== undefined && ben.view.players.find((p) => p.id === chooser.selfId)!.connected === false, 'ann offline');
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(gameOf(ben).waitingFor, chooser.selfId, 'nobody plays the chooser\'s turn for them');
    assert.equal(gameOf(ben).phase, 'actions');
    assert.equal(ben.view.revision, revision, 'presence changes are not game changes');
    assert.equal(gameOf(cy).turn, 1);
    assert.equal(refused(await ben.act({ type: 'menu', cardId: drawn[1]! })), 'invalid');

    const stranger = await connect(game.url);
    assert.equal(refused(await stranger.join(game.code, 'Ann')), 'forbidden', 'a name is not an identity');
    assert.equal(refused(await stranger.join(game.code, 'Ann', 'x'.repeat(43))), 'forbidden', 'a guessed token is not an identity either');

    const { client: back, res: rejoined } = await reclaimAs(game, chooser);
    const choice = rejoined.ok ? rejoined.view.game!.choice : null;
    assert.equal(rejoined.ok && rejoined.selfId, chooser.selfId);
    assert.deepEqual((choice as { drawn: { id: string }[] }).drawn.map((c) => c.id), drawn, 'the same four cards, not a fresh draw');
    await until(() => ben.view.players.find((p) => p.id === chooser.selfId)!.connected, 'ann back');
    assert.equal(gameOf(ben).choice, null);

    assert.equal((await back.act({ type: 'menu', cardId: drawn[0]! })).ok, true);
    await until(() => gameOf(cy).turn === 2, 'turn 2');
    await settle(game);
  });

  it('gives a seat that is not the chooser its own hand and no choice when it reclaims mid-choice', async () => {
    const { game, chooser, others, drawn } = await pendingMenu();
    const [ben] = others;
    ben.socket.disconnect();
    await until(() => chooser.view.players.find((p) => p.id === ben.selfId)?.connected === false, 'ben offline');
    const { res: rejoined } = await reclaimAs(game, ben);
    assert.equal(rejoined.ok && rejoined.view.game!.choice, null, 'only the chooser holds the draw');
    const seen = JSON.stringify(rejoined);
    for (const id of [...drawn, ...gameOf(chooser).hand.map((c) => c.id)]) assert.ok(!seen.includes(`"${id}"`), `the chooser's card ${id} reached a different seat`);
    assert.equal((await chooser.act({ type: 'menu', cardId: drawn[1]! })).ok, true);
  });

  it('gives a duplicate socket the same choice, silences the old one, and never lends it to another identity', async () => {
    const { game, chooser, others, drawn } = await pendingMenu();
    const [ben] = others;
    const { client: second, res: taken } = await reclaimAs(game, chooser);
    await until(() => chooser.replaced && !chooser.socket.connected, 'first socket replaced');
    assert.deepEqual(((taken.ok ? taken.view.game!.choice : null) as { drawn: { id: string }[] }).drawn.map((c) => c.id), drawn);
    assert.equal(chooser.socket.connected, false, 'the replaced socket is cut off and cannot act');
    assert.equal(gameOf(second).waitingFor, chooser.selfId, 'the replaced socket changed nothing');
    assert.equal(ben.view.players.find((p) => p.id === chooser.selfId)!.connected, true);
    assert.equal(refused(await ben.act({ type: 'menu', cardId: drawn[1]! })), 'invalid');
    assert.equal((await second.act({ type: 'menu', cardId: drawn[1]! })).ok, true);
  });

  it('migrates the host away from an offline chooser without breaking the choice or granting host powers', async () => {
    const { game, chooser, others, drawn } = await pendingMenu();
    const [ben, cy] = others;
    assert.equal(chooser.view.hostId, chooser.selfId);
    chooser.socket.disconnect();
    await until(() => ben.view.hostId === ben.selfId, 'host moved to ben');
    assert.equal(refused(await cy.ask('game:next', {})), 'forbidden');
    assert.equal(refused(await cy.ask('room:menu', { menu: DEFAULT_MENU })), 'forbidden');
    assert.equal(refused(await ben.ask('game:next', {})), 'conflict', 'the new host cannot skip the round');
    assert.equal(refused(await ben.ask('room:menu', { menu: DEFAULT_MENU })), 'conflict');
    assert.equal(refused(await ben.ask('game:start', {})), 'conflict');
    assert.equal(refused(await ben.act({ type: 'menu', cardId: drawn[1]! })), 'invalid', 'being host does not let ben answer');

    const { client: back } = await reclaimAs(game, chooser);
    await until(() => ben.view.players.find((p) => p.id === chooser.selfId)!.connected, 'ann back');
    assert.equal(ben.view.hostId, ben.selfId, 'the old host does not take the role back');
    assert.equal(refused(await back.ask('game:next', {})), 'forbidden');
    assert.equal((await back.act({ type: 'menu', cardId: drawn[1]! })).ok, true);
    await until(() => gameOf(cy).turn === 2, 'turn 2');
    await settle(game);
  });
});

describe('a client that changes tables', () => {
  it('keeps passing the cleanliness checks for the tables it left', async () => {
    const game = await startGame(['Ann', 'Ben']);
    const [ann] = game.clients as [Client, Client];
    assert.deepEqual(await ann.ask('room:leave', {}), { ok: true, seatKept: true });
    const oldSeat = ann.selfId;
    const created = await ann.create('Ann again');
    assert.notEqual(created.selfId, oldSeat);
    assert.ok(ann.joined.length === 2 && ann.views.some((v) => v.game !== null), 'the old table\'s game views are still in its history');
    assert.equal(ann.view.game, null, 'and it now sits in a fresh lobby');
  });
});

describe('request integrity', () => {
  it('ignores identities in the payload and refuses unseated, malformed or out-of-phase requests', async () => {
    const game = await startGame(['Ann', 'Ben']);
    const [ann, ben] = game.clients as [Client, Client];
    const outsider = await connect(game.url);
    const hand = gameOf(ann).hand[0]!;
    const revision = ann.view.revision;
    const payload = { action: { type: 'pick', cardIds: [hand.id] }, revision };
    assert.equal(refused(await outsider.ask('game:action', payload)), 'not-found');
    assert.equal(refused(await outsider.ask('game:next', {})), 'not-found');
    assert.equal(refused(await outsider.ask('game:start', {})), 'not-found');
    assert.equal(refused(await ben.ask('game:action', { ...payload, playerId: ann.selfId })), 'invalid', 'extra fields are rejected');
    assert.equal(refused(await ben.ask('game:action', { action: { ...payload.action, playerId: ann.selfId }, revision })), 'invalid');
    assert.equal(refused(await ben.act({ type: 'pick', cardIds: [hand.id] })), 'invalid', 'ann\'s card id is not in ben\'s hand');
    assert.equal(gameOf(ann).myPick, null);
    for (const bad of [null, 'pick', { type: 'pick' }, { type: 'pick', cardIds: [] }, { type: 'pick', cardIds: [hand.id, hand.id] }, { type: 'menu', cardId: hand.id }, { type: 'give', cardId: hand.id }, { type: 'takeout', cardIds: [] }]) {
      assert.notEqual(refused(await ann.act(bad)), 'ok', JSON.stringify(bad));
    }
    assert.equal(refused(await ann.act({ type: 'pick', cardIds: [hand.id], copyId: hand.id })), 'invalid', 'a copy target only applies to a special order');
    assert.equal(refused(await ann.act({ type: 'spoon', ask: { type: 'not-a-dish' } })), 'invalid', 'a long schema complaint is still an acceptable answer');
    assert.equal(refused(await ann.ask('game:action', { action: { type: 'unpick' }, revision: -1 })), 'invalid');
    assert.equal(refused(await ann.ask('game:action', { action: { type: 'unpick' }, revision: 1.5 })), 'invalid');
    assert.equal(refused(await ann.ask('game:action', { action: { type: 'unpick' } })), 'invalid');
    assert.equal(refused(await ann.act({ type: 'unpick' })), 'ok', 'unpick with nothing picked is harmless');
    assert.equal(gameOf(ann).myPick, null);
    assert.equal((await ann.act({ type: 'pick', cardIds: [hand.id] })).ok, true);
  });
});
