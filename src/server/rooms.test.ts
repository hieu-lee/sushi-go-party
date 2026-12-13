import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { request, createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, describe, it, mock } from 'node:test';
import { Server as SocketServer } from 'socket.io';
import { RequestError, RoomConnection, type KeyValueStorage } from '../client/net/connection';
import { DEFAULT_MENU } from '../game/catalog';
import type { Card } from '../game/types';
import { EMOTE_DURATION_MS } from '../shared/emotes';
import type { VoiceSignal } from '../shared/protocol';
import { iceConfigFromEnv, iceServersFor } from './ice';
import { Client, closeAll, connect, startServer, table, takeClients, until } from './net-testkit';
import { Room, RoomRegistry, type Seat } from './rooms';
import { assertClientIsClean } from './view-oracle';

// Everything every raw client received, rematch lobby views included, keeps to the published shapes.
afterEach(() => takeClients().forEach(assertClientIsClean));

const connections: RoomConnection[] = [];
const proxies: HttpServer[] = [];

after(async () => {
  connections.forEach((c) => c.dispose());
  proxies.forEach((p) => p.closeAllConnections());
  await closeAll();
  await Promise.all(proxies.map((p) => new Promise((resolve) => p.close(resolve))));
});

/** A lobby of two online seats, 'Host' and 'Guest', bound to sockets `socket-Host` and `socket-Guest`. */
function seatedRoom(): { room: Room; host: Seat; guest: Seat } {
  const room = new Room('ABCDE', 0);
  const [host, guest] = ['Host', 'Guest'].map((name) => {
    const outcome = room.join(name, undefined);
    assert.ok(outcome.ok);
    room.attach(outcome.value.seat, `socket-${name}`);
    return outcome.value.seat;
  }) as [Seat, Seat];
  return { room, host, guest };
}

describe('rooms over real sockets', () => {
  it('creates a table: code, host seat, token kept out of every view', async () => {
    const { url } = await startServer();
    const host = await connect(url);
    const joined = await host.create('  Hana   Sato ');
    assert.match(joined.code, /^[A-HJKMNP-Z2-9]{5}$/);
    assert.equal(joined.view.selfId, joined.selfId);
    assert.equal(joined.view.hostId, joined.selfId);
    assert.deepEqual(joined.view.players, [{ id: joined.selfId, name: 'Hana Sato', avatar: 'nigiri', connected: true, look: { yaw: 0, pitch: 0 } }]);
    assert.equal(joined.view.game, null);
    assert.deepEqual(joined.view.menu, DEFAULT_MENU);
    assert.ok(joined.token.length >= 32);
    await until(() => host.views.length > 0, 'initial view');
    assert.ok(!JSON.stringify(host.views).includes(joined.token), 'token leaked into a public view');
    assert.deepEqual(joined.iceServers, [{ urls: ['stun:stun.l.google.com:19302'] }]);
  });

  it('rejects malformed requests without crashing the room', async () => {
    const { url } = await startServer();
    const a = await connect(url);
    assert.deepEqual(await a.ask('room:create', { name: '' }), { ok: false, error: 'Name must be 1-20 characters.', code: 'invalid' });
    assert.equal((await a.ask('room:create', { name: 'x'.repeat(21) })).ok, false);
    assert.equal((await a.ask('room:create', { name: 'ok', extra: 1 })).ok, false);
    assert.equal((await a.ask('room:create', 'nope')).ok, false);
    assert.equal((await a.ask('room:join', { code: 'zz', name: 'Al' })).ok, false);
    assert.deepEqual(await a.ask('game:start', {}), { ok: false, error: 'You are not seated at a table.', code: 'not-found' });
    assert.equal((await a.create('Ok')).view.players.length, 1);
    a.socket.emit('room:create');
    a.socket.emit('game:action', null);
    assert.equal((await a.ask('game:next', {})).ok, false);
  });

  it('enforces access: unknown code, full table, taken name, started game', async () => {
    const { url } = await startServer();
    const [host] = await table(url, ['Host']);
    const stranger = await connect(url);
    assert.deepEqual(await stranger.join('ABCDE', 'Zed'), { ok: false, error: 'No table with that code.', code: 'not-found' });
    const taken = await stranger.join(host!.code, 'host');
    assert.deepEqual(taken, { ok: false, error: 'That name is already taken at this table.', code: 'conflict' });
    for (let i = 2; i <= 8; i += 1) assert.equal((await (await connect(url)).join(host!.code, `Guest${i}`)).ok, true);
    const ninth = await stranger.join(host!.code, 'Ninth');
    assert.deepEqual(ninth, { ok: false, error: 'This table is full (8 players).', code: 'full' });
    assert.equal((await host!.ask('game:start', {})).ok, true);
    const late = await stranger.join(host!.code, 'Late');
    assert.equal(late.ok, false);
    assert.equal(late.ok === false && late.code, 'forbidden');
  });

  it('seats one table per socket and repeated join with the same token is idempotent', async () => {
    const { url } = await startServer();
    const [host, guest] = await table(url, ['Host', 'Guest']);
    assert.deepEqual(await host!.ask('room:create', { name: 'Again' }), { ok: false, error: 'Leave your current table first.', code: 'conflict' });
    const other = await connect(url);
    const second = await other.create('Other');
    assert.deepEqual(await guest!.join(second.code, 'Guest'), { ok: false, error: 'Leave your current table first.', code: 'conflict' });
    const again = await guest!.join(host!.code, 'Guest', guest!.token);
    assert.equal(again.ok && again.selfId, guest!.selfId);
    assert.equal(again.ok && again.token, guest!.token);
    assert.equal(host!.view.players.length, 2);
  });

  it('only the host can change the menu or start, and menus are validated', async () => {
    const { url } = await startServer();
    const [host, guest] = await table(url, ['Host', 'Guest']);
    const menu = { roll: 'uramaki', appetizers: ['onigiri', 'tofu', 'miso-soup'], specials: ['special-order', 'menu'], dessert: 'fruit' };
    assert.deepEqual(await guest!.ask('room:menu', { menu }), { ok: false, error: 'Only the host can change the menu.', code: 'forbidden' });
    assert.deepEqual(await guest!.ask('game:start', {}), { ok: false, error: 'Only the host can start the game.', code: 'forbidden' });
    const bad = await host!.ask('room:menu', { menu: { ...menu, appetizers: ['tofu'] } });
    assert.deepEqual(bad, { ok: false, error: 'Pick exactly 3 different appetizers.', code: 'invalid' });
    assert.equal((await host!.ask('room:menu', { menu })).ok, true);
    await until(() => guest!.views.at(-1)?.menu.roll === 'uramaki', 'menu broadcast');
    assert.deepEqual(guest!.view.menu, menu);
    const lonely = await connect(url);
    await lonely.create('Solo');
    assert.deepEqual(await lonely.ask('game:start', {}), { ok: false, error: 'Need at least 2 players to start.', code: 'conflict' });
  });

  it('starts a normal game and shows each seat only its own hand', async () => {
    const { url } = await startServer();
    const clients = await table(url, ['Ann', 'Ben', 'Cy']);
    const [ann, ben, cy] = clients as [Client, Client, Client];
    assert.equal((await ann.ask('game:start', {})).ok, true);
    await until(() => clients.every((c) => c.view.game !== null), 'game views');
    for (const c of clients) {
      const game = c.view.game!;
      assert.equal(game.phase, 'draft');
      assert.equal(game.round, 1);
      assert.equal(game.hand.length, 10);
      assert.deepEqual(game.players.map((p) => p.handCount), [10, 10, 10]);
    }
    const ids = (c: Client) => c.view.game!.hand.map((card: Card) => card.id);
    const benCards = ids(ben);
    const annJson = JSON.stringify(ann.view);
    for (const id of benCards) assert.ok(!annJson.includes(`"${id}"`), `ann can see ben's card ${id}`);
    assert.ok(!('deck' in ann.view.game!), 'deck exposed');
    assert.equal(ann.view.game!.players.find((p) => p.id === cy.selfId)!.name, 'Cy');

    const stale = ben.view.revision;
    assert.equal((await ann.pickFirst()).ok, true);
    await until(() => ben.view.game!.players.find((p) => p.id === ann.selfId)!.ready, 'ann ready seen by ben');
    assert.deepEqual(ben.view.game!.myPick, null);
    assert.equal(ann.view.game!.myPick, ann.view.game!.hand[0]!.id);
    assert.ok(ben.view.revision > stale);
    const simultaneous = await Promise.all([
      ben.ask('game:action', { action: { type: 'pick', cardIds: [ben.view.game!.hand[0]!.id] }, revision: stale }),
      cy.ask('game:action', { action: { type: 'pick', cardIds: [cy.view.game!.hand[0]!.id] }, revision: stale }),
    ]);
    assert.deepEqual(simultaneous.map((r) => r.ok), [true, true], 'concurrent picks by different seats must not collide');
    assert.equal(((await ann.ask('game:action', { action: { type: 'unpick' }, revision: stale })) as { code?: string }).code, 'stale', 'ann already acted since that revision');
    await until(() => clients.every((c) => c.view.game!.turn === 2), 'turn 2');
    for (const c of clients) assert.equal(c.view.game!.hand.length, 9);
  });

  it('rejects stale and repeated requests', async () => {
    const { url } = await startServer();
    const [host, guest] = await table(url, ['Host', 'Guest']);
    assert.equal((await host!.ask('game:start', {})).ok, true);
    assert.deepEqual(await host!.ask('game:start', {}), { ok: false, error: 'The game has already started.', code: 'conflict' });
    assert.deepEqual(await host!.ask('room:menu', { menu: DEFAULT_MENU }), { ok: false, error: 'The menu is locked once the game has started.', code: 'conflict' });
    await until(() => guest!.view.game !== null, 'game');
    const card = guest!.view.game!.hand[0]!;
    const revision = guest!.view.revision;
    assert.equal((await guest!.ask('game:action', { action: { type: 'pick', cardIds: [card.id] }, revision })).ok, true);
    const before = guest!.views.length;
    const repeat = await guest!.ask('game:action', { action: { type: 'unpick' }, revision });
    assert.deepEqual(repeat, { ok: false, error: 'The table changed. Try again.', code: 'stale' });
    await until(() => guest!.views.length > before, 'resync view after stale');
    assert.equal(guest!.view.game!.myPick, card.id, 'stale unpick must not have been applied');
    const future = await guest!.ask('game:action', { action: { type: 'unpick' }, revision: revision + 99 });
    assert.equal(future.ok === false && future.code, 'stale');
    const illegal = await guest!.ask('game:action', { action: { type: 'pick', cardIds: ['nope'] }, revision: guest!.view.revision });
    assert.equal(illegal.ok === false && illegal.code, 'invalid');
    assert.deepEqual(await host!.ask('game:next', {}), { ok: false, error: 'The round is not over.', code: 'conflict' });
  });

  it('lets only the host end a game, which takes every seat back to the lobby', async () => {
    const { url } = await startServer();
    const [host, guest] = await table(url, ['Host', 'Guest']);
    assert.deepEqual(await host!.ask('game:end', { revision: host!.view.revision }), { ok: false, error: 'The game has not started.', code: 'conflict' });
    const lobbyRevision = host!.view.revision;
    assert.equal((await host!.ask('game:start', {})).ok, true);
    await until(() => host!.view.game !== null && guest!.view.game !== null, 'game on both seats');
    assert.equal(guest!.view.endedBy, null);
    assert.deepEqual(await guest!.ask('game:end', { revision: guest!.view.revision }), { ok: false, error: 'Only the host can end the game.', code: 'forbidden' });
    const missing = await host!.ask('game:end', {});
    assert.equal(missing.ok === false && missing.code, 'invalid', 'the revision is required');
    assert.deepEqual(await host!.ask('game:end', { revision: lobbyRevision }), { ok: false, error: 'The table changed. Try again.', code: 'stale' }, 'a confirmation from before this game cannot end it');
    assert.deepEqual(await host!.ask('game:end', { revision: host!.view.revision + 1 }), { ok: false, error: 'The table changed. Try again.', code: 'stale' }, 'a revision the table has not reached is refused');
    assert.ok(host!.view.game !== null && guest!.view.game !== null, 'refused ends leave the game running');
    const card = guest!.view.game!.hand[0]!;
    const revision = guest!.view.revision;
    // The confirmation was opened before the turn moved on (the host had picked, then the guest's pick revealed the
    // turn): it still ends this game.
    assert.equal((await host!.pickFirst()).ok, true);
    await until(() => host!.view.game!.myPick !== null, 'host pick seen');
    const opened = host!.view.revision;
    assert.equal((await guest!.pickFirst()).ok, true);
    await until(() => host!.view.game!.turn === 2, 'the turn moved on');
    assert.deepEqual(await host!.ask('game:end', { revision: opened }), { ok: true });
    // The lobby view reaches the host before the answer: the client closes its confirmation on the answer, and a
    // pending choice under it must not flash back meanwhile.
    assert.equal(host!.view.game, null, 'lobby view before the acknowledgement');
    await until(() => guest!.view.game === null, 'guest back in the lobby');
    assert.deepEqual([host!.view.endedBy, guest!.view.endedBy], [host!.selfId, host!.selfId]);
    assert.deepEqual(guest!.view.players.map((p) => p.name), ['Host', 'Guest'], 'both seats stay at the table');
    assert.deepEqual(await guest!.ask('game:action', { action: { type: 'pick', cardIds: [card.id] }, revision }), { ok: false, error: 'The game has not started.', code: 'conflict' });
    assert.equal((await host!.ask('room:menu', { menu: DEFAULT_MENU })).ok, true, 'the menu unlocks again');
    assert.equal((await host!.ask('game:start', {})).ok, true, 'a new game can start');
    await until(() => guest!.view.game?.round === 1 && guest!.view.game.players.every((p) => p.score === 0), 'fresh game');
    assert.equal(guest!.view.endedBy, null, 'a new game clears the early end');
    assert.deepEqual(await host!.ask('game:end', { revision: opened }), { ok: false, error: 'The table changed. Try again.', code: 'stale' }, 'a confirmation from the ended game cannot end the rematch');
    await until(() => host!.view.game?.round === 1, 'host sees the rematch');
    assert.equal((await host!.pickFirst()).ok, true, 'the rematch is still running on the server');
  });

  it('keeps tables isolated from each other', async () => {
    const { url } = await startServer();
    const [a1, a2] = await table(url, ['A1', 'A2']);
    const [b1, b2] = await table(url, ['B1', 'B2']);
    assert.notEqual(a1!.code, b1!.code);
    const bViews = b1!.views.length;
    assert.equal((await a1!.ask('game:start', {})).ok, true);
    await until(() => a2!.view.game !== null, 'a started');
    assert.equal(b1!.views.length, bViews, 'table B received table A traffic');
    assert.equal(b1!.view.game, null);
    assert.deepEqual(await b2!.ask('game:next', {}), { ok: false, error: 'Only the host can continue.', code: 'forbidden' });
    const cross = await a1!.ask('voice:signal', { to: b1!.selfId, signal: { hello: 'abcdefgh' } });
    assert.deepEqual(cross, { ok: false, error: 'That player is not connected.', code: 'not-found' });
    assert.equal(b1!.signals.length, 0);
    assert.ok(!JSON.stringify(a1!.views).includes(b1!.selfId));
  });

  it('reclaims the same seat after a disconnect and replaces duplicate sockets', async () => {
    const { url } = await startServer();
    const [host, guest] = await table(url, ['Host', 'Guest']);
    assert.equal((await host!.ask('game:start', {})).ok, true);
    await until(() => guest!.view.game !== null, 'game');
    const hand = guest!.view.game!.hand.map((c) => c.id);

    guest!.socket.disconnect();
    await until(() => host!.view.players.find((p) => p.id === guest!.selfId)?.connected === false, 'guest offline');
    assert.equal(host!.view.hostId, host!.selfId);

    const stranger = await connect(url);
    assert.equal((await stranger.join(host!.code, 'Guest')).ok, false, 'a seat cannot be claimed without its token');
    assert.equal((await stranger.join(host!.code, 'Guest', 'x'.repeat(43))).ok, false, 'wrong token');

    const back = await connect(url);
    const res = await back.join(host!.code, 'whatever', guest!.token);
    assert.equal(res.ok && res.selfId, guest!.selfId);
    assert.deepEqual(res.ok && res.view.game!.hand.map((c) => c.id), hand);
    await until(() => host!.view.players.find((p) => p.id === guest!.selfId)?.connected === true, 'guest back');

    const duplicate = await connect(url);
    const taken = await duplicate.join(host!.code, 'Guest', guest!.token);
    assert.equal(taken.ok, true);
    await until(() => back.replaced && !back.socket.connected, 'old socket replaced');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(host!.view.players.find((p) => p.id === guest!.selfId)?.connected, true, 'closing the stale socket must not mark the seat offline');
    assert.equal(back.socket.connected, false, 'replaced socket is cut off');
    assert.equal((await duplicate.pickFirst()).ok, true);
  });

  it('keeps the host when a guest reconnects first after an update, then migrates if the host stays offline', async () => {
    const { url, server } = await startServer();
    const [host, guest] = await table(url, ['Host', 'Guest']);
    assert.ok((await host.ask('game:start', {})).ok);
    const restored = new RoomRegistry();
    restored.restore(server.registry.snapshot(1000), 1100);
    const room = restored.get(host.code)!;
    room.attach(room.seat(guest.selfId)!, 'new-guest');
    room.migrateHost();
    assert.equal(room.hostId, host.selfId);
    const { changed } = restored.sweep(31_000);
    assert.equal(changed[0]?.hostId, guest.selfId);
  });

  it('migrates the host in the lobby and drops offline lobby seats after the grace period', async () => {
    // The sweeper timer is parked: the test advances the registry's clock itself, so no delivery delay can race the grace period.
    const { url, server } = await startServer({ registry: { lobbyGraceMs: 30_000 }, sweepMs: 3_600_000 });
    const [host, guest] = await table(url, ['Host', 'Guest', 'Third']);
    host!.socket.disconnect();
    await until(() => guest!.view.hostId === guest!.selfId, 'host migrated');
    assert.equal((await guest!.ask('game:start', {})).ok === false, true, 'host offline seat blocks start until it is dropped');
    const swept = server.registry.sweep(Date.now() + 31_000);
    assert.equal(swept.changed.length, 1, 'the offline host seat expired');
    assert.equal((await guest!.join(host!.code, 'Guest', guest!.token)).ok, true, 'a resumed join republishes the roster');
    await until(() => guest!.view.players.length === 2, 'offline seat dropped');
    assert.deepEqual(guest!.view.players.map((p) => p.name), ['Guest', 'Third']);
    assert.equal((await guest!.ask('game:start', {})).ok, true);
    const stale = await connect(url);
    const res = await stale.join(host!.code, 'Host', host!.token);
    assert.equal(res.ok, false);
    assert.equal(server.registry.size, 1);
  });

  it('seats the table in a random order for every game, without changing the lobby roster', () => {
    const room = new Room('ABCDE', 0);
    const seats = ['A', 'B', 'C', 'D'].map((name) => {
      const outcome = room.join(name, undefined);
      assert.ok(outcome.ok);
      room.attach(outcome.value.seat, `socket-${name}`);
      return outcome.value.seat;
    });
    const orders = new Set<string>();
    for (let i = 0; i < 40; i++) {
      assert.deepEqual(room.start(seats[0]!), { ok: true, value: null });
      const order = room.game!.players.map((p) => p.id);
      assert.deepEqual([...order].sort(), seats.map((s) => s.id).sort(), 'everyone is seated once');
      assert.deepEqual(room.seats, seats, 'lobby order untouched');
      orders.add(order.join());
      room.game = null;
    }
    assert.ok(orders.size > 1, 'seating varies between games');
  });

  it('ends a finished game like Back to the lobby: no early-end notice', () => {
    const { room, host } = seatedRoom();
    assert.deepEqual(room.start(host), { ok: true, value: null });
    room.game = { ...room.game!, phase: 'finished' };
    assert.deepEqual(room.end(host, room.revision, 0), { ok: true, value: null });
    assert.equal(room.game, null);
    assert.equal(room.viewFor(host).endedBy, null);
  });

  it('refuses a leave confirmed for a reserved seat once the game it was promised in has ended', () => {
    const { room, host, guest } = seatedRoom();
    assert.deepEqual(room.start(host), { ok: true, value: null });
    // The host's end is handled before the guest's leave, sent from a view of the game.
    assert.deepEqual(room.end(host, room.revision, 0), { ok: true, value: null });
    assert.deepEqual(room.leave(guest, 'socket-Guest', 0, true), { ok: false, error: 'The game ended. Confirm Leave again to give up your seat.', code: 'stale' });
    assert.equal(room.seat(guest.id), guest, 'the seat is untouched');
    assert.deepEqual(room.leave(guest, 'socket-Guest', 0), { ok: true, value: { seatKept: false } }, 'a leave from the lobby gives it up');
  });

  it('refuses a leave confirmed in the lobby once a game has started, so the seat is not reserved unasked', () => {
    const { room, host, guest } = seatedRoom();
    // The host's start is handled before the guest's leave, confirmed in the lobby.
    assert.deepEqual(room.start(host), { ok: true, value: null });
    assert.deepEqual(room.leave(guest, 'socket-Guest', 0, false), { ok: false, error: 'A game just started. Confirm Leave again to leave it.', code: 'stale' });
    assert.equal(room.seat(guest.id)?.socketId, 'socket-Guest', 'still seated and online');
  });

  it('gives a seat that dropped mid-game the full lobby grace once the host ends the game', async () => {
    // The sweeper timer is parked: the test advances the registry's clock itself.
    const { url, server } = await startServer({ registry: { lobbyGraceMs: 30_000 }, sweepMs: 3_600_000 });
    const [host, guest, third] = await table(url, ['Host', 'Guest', 'Third']);
    assert.equal((await host!.ask('game:start', {})).ok, true);
    guest!.socket.disconnect();
    third!.socket.disconnect();
    await until(() => host!.view.players.filter((p) => !p.connected).length === 2, 'guest and third offline');
    // Both offline for a long game already.
    const room = server.registry.get(host!.code)!;
    for (const c of [guest!, third!]) room.seat(c.selfId)!.disconnectedAt = Date.now() - 600_000;
    assert.deepEqual(await host!.ask('game:end', { revision: host!.view.revision }), { ok: true });
    // The grace runs from the end itself, which is also the table's last activity.
    const endedAt = room.lastActivity;
    assert.equal(server.registry.sweep(endedAt + 29_000).changed.length, 0, 'the dropped seats are kept for the lobby grace');
    const back = await connect(url);
    const res = await back.join(host!.code, 'Guest', guest!.token);
    assert.equal(res.ok && res.selfId, guest!.selfId, 'the same seat is reclaimed');
    assert.equal(back.view.endedBy, host!.selfId);
    assert.equal(server.registry.sweep(endedAt + 30_000).changed.length, 1, 'a seat still away when the grace runs out is dropped');
    assert.deepEqual(room.seats.map((s) => s.name), ['Host', 'Guest']);
  });

  it('leaves: lobby seats are removed, in-game seats are kept', async () => {
    const { url, server } = await startServer();
    const [host, guest, third] = await table(url, ['Host', 'Guest', 'Third']);
    assert.deepEqual(await guest!.ask('room:leave', {}), { ok: true, seatKept: false });
    await until(() => host!.view.players.length === 2, 'guest removed');
    assert.deepEqual(await guest!.ask('room:leave', {}), { ok: true, seatKept: false });
    assert.equal((await guest!.join(host!.code, 'Guest', guest!.token)).ok, true, 'token of a removed seat starts a fresh seat');
    await until(() => host!.view.players.length === 3, 'rejoined');
    assert.equal((await host!.ask('game:start', {})).ok, true);
    const left = await third!.ask('room:leave', {});
    assert.deepEqual(left, { ok: true, seatKept: true });
    await until(() => host!.view.players.find((p) => p.id === third!.selfId)?.connected === false, 'third offline');
    assert.equal(host!.view.players.length, 3);
    const back = await connect(url);
    assert.equal((await back.join(host!.code, 'Third', third!.token)).ok, true);
    const solo = await connect(url);
    const only = await solo.create('Only');
    assert.deepEqual(await solo.ask('room:leave', {}), { ok: true, seatKept: false });
    assert.equal(server.registry.get(only.code), undefined, 'empty table is deleted');
  });

  it('forgets abandoned games', async () => {
    // The sweeper timer is parked and the test advances the registry's clock, so no delivery delay can race the limits.
    const { url, server } = await startServer({ registry: { abandonedMs: 120_000 }, sweepMs: 3_600_000 });
    const [host, guest] = await table(url, ['Host', 'Guest']);
    assert.equal((await host!.ask('game:start', {})).ok, true);
    const code = host!.code;
    host!.socket.disconnect();
    guest!.socket.disconnect();
    await until(() => server.registry.get(code)!.connectedCount === 0, 'both seats offline');
    const quietSince = server.registry.get(code)!.lastActivity;
    assert.equal(server.registry.sweep(quietSince + 119_000).closed.length, 0, 'not abandoned long enough yet');
    assert.equal(server.registry.sweep(quietSince + 121_000).closed.length, 1);
    assert.equal(server.registry.get(code), undefined, 'abandoned room removed');
    const back = await connect(url);
    assert.deepEqual(await back.join(code, 'Host', host!.token), { ok: false, error: 'No table with that code.', code: 'not-found' });
  });

  it('closes tables that stayed idle and tells their seats', async () => {
    const { url, server } = await startServer({ registry: { idleMs: 1500 }, sweepMs: 20 });
    const [live, mate] = await table(url, ['Live', 'Mate']);
    assert.equal((await live!.ask('game:start', {})).ok, true, 'a running game is closed the same way');
    await until(() => live!.closedReasons.length > 0 && mate!.closedReasons.length > 0, 'idle close notices', 4000);
    assert.deepEqual(mate!.closedReasons, ['This table was closed after being idle.']);
    assert.equal(server.registry.get(live!.code), undefined);
    assert.deepEqual(await live!.ask('game:next', {}), { ok: false, error: 'You are not seated at a table.', code: 'not-found' });
  });

  it('rate limits floods and bounds payloads', async () => {
    const { url } = await startServer({ rate: { events: { capacity: 5, perSecond: 0.01 } } });
    const flood = await connect(url);
    const results = await Promise.all(Array.from({ length: 12 }, () => flood.ask('game:next', {})));
    assert.equal(results.filter((r) => r.ok === false && r.code === 'rate-limited').length, 7);

    const { url: url2 } = await startServer();
    const big = await connect(url2);
    await big.create('Big');
    const oversized = { to: 'x', signal: { description: { type: 'offer', sdp: 'v'.repeat(20_000) } } };
    assert.equal((await big.ask('voice:signal', oversized)).ok, false);
    const huge = await big.ask('game:action', { action: { junk: 'z'.repeat(200_000) }, revision: 0 }).catch(() => 'closed');
    assert.equal(huge, 'closed', 'oversized message must close the socket, not be processed');
    assert.equal(big.socket.connected, false);
  });

  it('limits table creation per address', async () => {
    const { url } = await startServer({ rate: { create: { capacity: 2, perSecond: 0.001 } } });
    const outcomes: boolean[] = [];
    for (let i = 0; i < 4; i += 1) {
      const c = await connect(url);
      const res = await c.ask('room:create', { name: `P${i}` });
      outcomes.push(res.ok);
      if (!res.ok) assert.equal(res.code, 'rate-limited');
    }
    assert.deepEqual(outcomes, [true, true, false, false]);
  });

  it('throttles table-code guessing', async () => {
    const { url } = await startServer({ rate: { joinFailure: { capacity: 3, perSecond: 0.001 } } });
    const guesser = await connect(url);
    const codes = [] as string[];
    for (const code of ['AAAAA', 'BBBBB', 'CCCCC', 'DDDDD']) {
      const res = await guesser.join(code, 'Guess');
      codes.push(res.ok ? 'ok' : res.code);
    }
    assert.deepEqual(codes, ['not-found', 'not-found', 'not-found', 'rate-limited']);
  });

  it('refuses cross-origin sockets and serves a health check', async () => {
    const { url } = await startServer({ allowedOrigins: ['https://friend.example'] });
    await assert.rejects(connect(url, { Origin: 'https://evil.example' }));
    await assert.rejects(connect(url, { Origin: 'null' }));
    const sameOrigin = await connect(url, { Origin: url });
    assert.equal(sameOrigin.socket.connected, true);
    const allowed = await connect(url, { Origin: 'https://friend.example' });
    assert.equal(allowed.socket.connected, true);
    const health = await fetch(`${url}/healthz`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true });
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await fetch(`${url}/anything`)).status, 404);
  });

  it('relays voice signals only inside a table, tagged with the real sender', async () => {
    const { url } = await startServer();
    const [a, b, c] = await table(url, ['A', 'B', 'C']);
    const offer: VoiceSignal = { description: { type: 'offer', sdp: 'v=0\r\n' } };
    assert.equal((await a!.ask('voice:signal', { to: b!.selfId, signal: offer })).ok, true);
    await until(() => b!.signals.length === 1, 'signal delivered');
    assert.deepEqual(b!.signals[0], { from: a!.selfId, signal: offer });
    assert.equal(c!.signals.length, 0);
    assert.equal((await a!.ask('voice:signal', { to: b!.selfId, signal: { hello: 'nonce-123' }, from: c!.selfId })).ok, false, 'sender cannot be spoofed');
    assert.equal((await a!.ask('voice:signal', { to: a!.selfId, signal: { bye: true } })).ok, false);
    assert.equal((await a!.ask('voice:signal', { to: b!.selfId, signal: { candidate: { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 } } })).ok, true);
    assert.equal((await a!.ask('voice:signal', { to: b!.selfId, signal: { script: '<x>' } })).ok, false);
    b!.socket.disconnect();
    await until(() => a!.view.players.find((p) => p.id === b!.selfId)?.connected === false, 'b offline');
    assert.deepEqual(await a!.ask('voice:signal', { to: b!.selfId, signal: { bye: true } }), { ok: false, error: 'That player is not connected.', code: 'not-found' });
  });

  it('seats each player as the avatar they chose, kept when the seat is reclaimed', async () => {
    const { url } = await startServer();
    const host = await connect(url);
    const created = await host.create('Mochi', 'miso');
    const guest = await connect(url);
    assert.equal((await guest.join(created.code, 'Kai')).ok, true);
    await until(() => host.view.players.length === 2, 'guest seated');
    assert.deepEqual(host.view.players.map((p) => p.avatar), ['miso', 'nigiri'], 'a guest who chose none sits as the default');
    assert.equal((await guest.ask('room:join', { code: created.code, name: 'Rin', avatar: 'cake' })).ok, false, 'unknown avatars are refused');
    assert.equal((await host.join(created.code, 'Mochi', host.token, 'pudding')).ok, true);
    assert.equal(host.view.players[0]!.avatar, 'miso', 'reclaiming a seat keeps its avatar');
  });

  it('relays where a seat looks only inside its table, and shows it to seats that come in later', async () => {
    const { url } = await startServer();
    const [a, b, c] = await table(url, ['A', 'B', 'C']);
    const elsewhere = await connect(url);
    await elsewhere.create('D');
    assert.deepEqual(await a!.ask('seat:look', { yaw: 1.5, pitch: -0.3 }), { ok: true });
    await until(() => b!.looks.length === 1 && c!.looks.length === 1, 'look relayed');
    assert.deepEqual(b!.looks[0], { from: a!.selfId, look: { yaw: 1.5, pitch: -0.3 } });
    assert.equal(a!.looks.length, 0, 'the sender is not told its own look');
    assert.equal(elsewhere.looks.length, 0, 'another table hears nothing');
    for (const bad of [{ yaw: 4, pitch: 0 }, { yaw: 0, pitch: 1.3 }, { yaw: 0, pitch: -0.7 }, { yaw: 0 }, { yaw: 0, pitch: 0, from: b!.selfId }]) {
      assert.equal((await a!.ask('seat:look', bad)).ok, false, JSON.stringify(bad));
    }
    const revision = a!.view.revision;
    const late = await connect(url);
    assert.equal((await late.join(a!.code, 'E')).ok, true);
    await until(() => late.views.length > 0, 'late view');
    assert.deepEqual(late.view.players.find((p) => p.id === a!.selfId)!.look, { yaw: 1.5, pitch: -0.3 });
    assert.equal(late.view.revision, revision + 1, 'looking around does not count as a table change');
    assert.deepEqual(await a!.ask('seat:look', { yaw: 0.4, pitch: 0, at: c!.selfId }), { ok: true });
    await until(() => b!.looks.length === 2, 'look at a player relayed');
    assert.deepEqual(b!.looks[1], { from: a!.selfId, look: { yaw: 0.4, pitch: 0, at: c!.selfId } }, 'the player looked at rides along');
    for (const at of [a!.selfId, elsewhere.selfId, 'p0000000000']) {
      assert.equal((await a!.ask('seat:look', { yaw: 0.5, pitch: 0, at })).ok, true);
      await until(() => b!.looks.at(-1)?.look.yaw === 0.5, `look with at ${at}`);
      assert.deepEqual(b!.looks.at(-1)!.look, { yaw: 0.5, pitch: 0 }, 'only another seat of the same table can be looked at');
      assert.equal((await a!.ask('seat:look', { yaw: 0.45, pitch: 0 })).ok, true);
      await until(() => b!.looks.at(-1)?.look.yaw === 0.45, 'reset');
    }
    assert.equal((await elsewhere.ask('seat:look', { yaw: 0, pitch: 0 })).ok, true);
    const unseated = await connect(url);
    assert.deepEqual(await unseated.ask('seat:look', { yaw: 0, pitch: 0 }), { ok: false, error: 'You are not seated at a table.', code: 'not-found' });
  });

  it('relays emotes only inside a table, validates payloads, and rate-limits floods', async () => {
    const { url } = await startServer({ rate: { emote: { capacity: 3, perSecond: 0.01 } } });
    const [a, b] = await table(url, ['A', 'B']);
    const [elsewhere] = await table(url, ['C']);
    const unseated = await connect(url);

    assert.deepEqual(await a!.ask('seat:emote', { emote: 'rage' }), { ok: true });
    await until(() => b!.emotes.length === 1, 'emote relayed to peer');
    assert.deepEqual(b!.emotes, [{ from: a!.selfId, emote: 'rage' }]);
    assert.equal(a!.emotes.length, 0, 'sender does not receive its own emote back');
    assert.equal(elsewhere!.emotes.length, 0, 'other tables do not receive emotes');

    // Invalid payloads and unseated sockets are rejected.
    assert.equal((await a!.ask('seat:emote', { emote: 'not-an-emote' })).ok, false);
    assert.equal((await a!.ask('seat:emote', { emote: 'smug', extra: true })).ok, false);
    assert.deepEqual(await unseated.ask('seat:emote', { emote: 'smug' }), {
      ok: false,
      error: 'You are not seated at a table.',
      code: 'not-found',
    });

    // Dedicated emote rate bucket stops floods cleanly.
    const limited = await a!.ask('seat:emote', { emote: 'laugh' });
    assert.equal(limited.ok, false);
    assert.equal(!limited.ok && limited.code, 'rate-limited');
  });

  it('plays a full game to the end, then returns to the lobby for a rematch', async () => {
    const { url } = await startServer({ rate: { events: { capacity: 10_000, perSecond: 10_000 } } });
    const clients = await table(url, ['Host', 'Guest']);
    const [host] = clients as [Client, Client];
    assert.equal((await host.ask('game:start', {})).ok, true);
    for (let guard = 0; guard < 200 && host.view.game?.phase !== 'finished'; guard += 1) {
      await until(() => clients.every((c) => c.view.game !== null), 'views');
      const phase = host.view.game!.phase;
      if (phase === 'round-end') {
        assert.equal((await clients[1]!.ask('game:next', {})).ok, false, 'guest cannot advance the round');
        const round = host.view.game!.round;
        assert.equal((await host.ask('game:next', {})).ok, true);
        await until(() => clients.every((c) => c.view.game!.round === round + 1), 'next round');
      } else if (phase === 'draft') {
        const turn = host.view.game!.turn;
        const round = host.view.game!.round;
        for (const c of clients) {
          const res = await c.pickFirst();
          assert.equal(res.ok, true, `${JSON.stringify(res)} round ${round} turn ${turn} hand ${c.view.game!.hand.length}`);
        }
        await until(() => clients.every((c) => c.view.game!.turn !== turn || c.view.game!.round !== round || c.view.game!.phase !== 'draft'), 'turn advanced');
      } else {
        assert.fail(`unexpected phase ${phase}`);
      }
    }
    assert.equal(host.view.game!.phase, 'finished');
    assert.ok(host.view.game!.winners.length >= 1);
    assert.equal((await clients[1]!.ask('game:next', {})).ok, false);
    assert.equal((await host.ask('game:next', {})).ok, true);
    await until(() => clients.every((c) => c.view.game === null), 'back to lobby');
    assert.deepEqual(clients.map((c) => c.view.endedBy), [null, null], 'a finished game did not end early');
    assert.equal(host.view.players.length, 2);
    assert.equal((await host.ask('game:start', {})).ok, true);
    await until(() => host.view.game?.phase === 'draft' && host.view.game.round === 1, 'rematch');
  });
});

interface Wire {
  onack(packet: unknown): void;
  sendBuffer: unknown[];
  acks: object;
  io: { engine: { id: string; close(): void; _pingTimeoutTime: number } };
}
/** The client's Socket.IO socket, for tests that break the transport underneath it. */
const wireOf = (connection: RoomConnection): Wire => (connection as unknown as { socket: Wire }).socket;

/**
 * An HTTP forwarder that holds every request until `open()` (and again after `hold()`); WebSocket upgrades are
 * refused so polling carries the session. `holdSession(sid)` parks only the requests of one Engine.IO session until
 * `releaseSession()`, to keep a write of an abandoned connection in flight.
 */
async function slowStartProxy(target: string): Promise<{ url: string; open(): void; hold(): void; holdSession(sid: string): void; releaseSession(): void; parked(): number }> {
  let open!: () => void;
  let gate!: Promise<void>;
  const hold = (): void => {
    gate = new Promise<void>((resolve) => (open = resolve));
  };
  hold();
  let heldSid: string | null = null;
  const parked: (() => void)[] = [];
  const { hostname, port } = new URL(target);
  const proxy = createHttpServer((req, res) => {
    const forward = (): void => {
      const upstream = request({ hostname, port, path: req.url, method: req.method, headers: req.headers }, (reply) => {
        res.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(res);
      });
      upstream.on('error', () => res.destroy());
      req.pipe(upstream);
    };
    if (heldSid !== null && new URL(req.url ?? '/', 'http://proxy').searchParams.get('sid') === heldSid) parked.push(forward);
    else void gate.then(forward);
  });
  proxy.on('upgrade', (_req, socket) => socket.destroy());
  proxies.push(proxy);
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`,
    open: () => open(),
    hold,
    holdSession: (sid) => void (heldSid = sid),
    releaseSession: () => {
      heldSid = null;
      parked.splice(0).forEach((forward) => forward());
    },
    parked: () => parked.length,
  };
}

describe('RoomConnection client', () => {
  const memoryStorage = (): KeyValueStorage & { dump(): Record<string, string> } => {
    const map = new Map<string, string>();
    return {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => void map.set(k, v),
      removeItem: (k) => void map.delete(k),
      dump: () => Object.fromEntries(map),
    };
  };
  const connection = (url: string, storage = memoryStorage()): RoomConnection => {
    const c = new RoomConnection({ url, storage, reconnectDelayMs: 20, requestTimeoutMs: 3000 });
    connections.push(c);
    return c;
  };

  it('creates, joins, plays and keeps the token only in storage', async () => {
    const { url } = await startServer();
    const storage = memoryStorage();
    const host = connection(url, storage);
    const authenticatedViews: boolean[] = [];
    host.subscribe((state) => {
      if (state.view) authenticatedViews.push(storage.getItem(`sushi:session:${state.view.code}`) !== null);
    });
    const view = await host.create('Host');
    assert.deepEqual(authenticatedViews, [true], 'a visible seat already has its recovery credential');
    assert.equal(host.state.view?.code, view.code);
    const stored = JSON.parse(storage.dump()[`sushi:session:${view.code}`]!) as { token: string; name: string };
    assert.equal(stored.name, 'Host');
    assert.ok(stored.token.length >= 32);
    assert.equal(host.lastRoomCode(), view.code);
    assert.ok(!JSON.stringify(host.state.view).includes(stored.token));

    const guest = connection(url);
    await guest.join(view.code.toLowerCase(), 'Guest');
    await until(() => host.state.view?.players.length === 2, 'roster');
    await host.start();
    await until(() => guest.state.view?.game?.phase === 'draft', 'guest sees game');
    const card = guest.state.view!.game!.hand[0]!;
    await guest.act({ type: 'pick', cardIds: [card.id] });
    await assert.rejects(guest.act({ type: 'unpick' }, 0), (error: unknown) => error instanceof RequestError && error.code === 'stale');
    await assert.rejects(guest.setMenu(DEFAULT_MENU), (error: unknown) => error instanceof RequestError && error.code === 'forbidden');
  });

  it('keeps one look in flight and only the latest behind it, so a stalled link never bursts into the rate limit', async () => {
    const { url } = await startServer();
    const host = connection(url);
    const view = await host.create('Host');
    const guest = await connect(url);
    assert.equal((await guest.join(view.code, 'Guest')).ok, true);
    await until(() => host.state.view?.players.length === 2, 'guest seated');
    // Hold the server's acknowledgements as a stalled transport would, while the view keeps turning.
    const wire = wireOf(host);
    const acceptAck = wire.onack.bind(wire);
    const held: unknown[] = [];
    wire.onack = (packet) => void held.push(packet);
    for (let i = 1; i <= 120; i += 1) host.sendLook({ yaw: Math.min(3, i * 0.02), pitch: 0, at: guest.selfId });
    await until(() => guest.looks.length === 1, 'first look');
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(guest.looks.length, 1, 'nothing more goes out while the first is unanswered');
    wire.onack = acceptAck;
    held.forEach((packet) => acceptAck(packet));
    await until(() => guest.looks.length === 2, 'latest look');
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(guest.looks.map((l) => l.look.yaw), [0.02, 2.4], 'only the first and the latest were sent');
    assert.equal(host.state.link, 'online');
    assert.ok(host.state.view, 'still seated');
  });

  it('keeps one emote in flight, delivers a fresh queued emote after a delayed ack, and drops stale queued emotes', async () => {
    const { url } = await startServer();
    const host = new RoomConnection({ url, storage: memoryStorage(), requestTimeoutMs: 120 });
    connections.push(host);
    const view = await host.create('Host');
    const guest = await connect(url);
    assert.equal((await guest.join(view.code, 'Guest')).ok, true);
    await until(() => host.state.view?.players.length === 2, 'guest seated');

    const wire = wireOf(host);
    const acceptAck = wire.onack.bind(wire);
    const held: unknown[] = [];
    wire.onack = (packet) => void held.push(packet);

    // Hold ack past requestTimeoutMs: must NOT prematurely release the slot and burst a second packet.
    host.sendEmote('smug');
    host.sendEmote('cry');
    await until(() => guest.emotes.length === 1, 'first emote');
    await new Promise((resolve) => setTimeout(resolve, 220));
    host.sendEmote('rage');
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.deepEqual(guest.emotes.map((e) => e.emote), ['smug'], 'no second emote goes out even after requestTimeoutMs while the first is unanswered');

    // Releasing the ack while the latest queued emote is still fresh delivers only the latest ('rage').
    wire.onack = acceptAck;
    held.splice(0).forEach((packet) => acceptAck(packet));
    await until(() => guest.emotes.length === 2, 'fresh queued emote');
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.deepEqual(guest.emotes.map((e) => e.emote), ['smug', 'rage']);

    // If a queued emote ages past EMOTE_DURATION_MS during a stall, it is discarded instead of replayed stale.
    wire.onack = (packet) => void held.push(packet);
    host.sendEmote('laugh');
    host.sendEmote('shock');
    await until(() => guest.emotes.length === 3, 'third emote');
    await new Promise((resolve) => setTimeout(resolve, EMOTE_DURATION_MS + 60));
    wire.onack = acceptAck;
    held.splice(0).forEach((packet) => acceptAck(packet));
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(guest.emotes.map((e) => e.emote), ['smug', 'rage', 'laugh'], 'expired queued emote is dropped');
  });

  it('can retry seat creation after its initial acknowledgement is lost', async () => {
    const { url } = await startServer();
    const storage = memoryStorage();
    const host = new RoomConnection({ url, storage, requestTimeoutMs: 200 });
    connections.push(host);
    const wire = wireOf(host);
    const acceptAck = wire.onack;
    wire.onack = () => {};
    await assert.rejects(host.create('Host'), (error: unknown) => error instanceof RequestError && error.code === 'timeout');
    wire.onack = acceptAck;
    assert.equal(host.state.view, null);
    assert.deepEqual(storage.dump(), {});
    const view = await host.create('Host');
    assert.deepEqual(host.state.view, view);
    assert.equal(view.players[0]?.name, 'Host');
  });

  it('recovers a saved seat when the transport starts slower than the request timeout', async () => {
    const { url } = await startServer();
    const storage = memoryStorage();
    const host = connection(url);
    await host.create('Host');
    const first = connection(url, storage);
    const joined = await first.join(host.state.view!.code, 'Guest');
    await host.start();
    await until(() => first.state.view?.game != null, 'game');
    const hand = first.state.view!.game!.hand.map((c) => c.id);
    first.dispose();

    const proxy = await slowStartProxy(url);
    const reloaded = new RoomConnection({ url: proxy.url, storage, requestTimeoutMs: 200 });
    connections.push(reloaded);
    const resumed = reloaded.resume(joined.code);
    setTimeout(proxy.open, 800);
    const view = await resumed;
    assert.equal(view?.selfId, joined.selfId);
    assert.deepEqual(view?.game?.hand.map((c) => c.id), hand);
    assert.deepEqual(reloaded.state.view, view);
  });

  it('stops waiting for a connection that never starts when the client is disposed', { timeout: 5000 }, async () => {
    const { url } = await startServer();
    const proxy = await slowStartProxy(url);
    const c = new RoomConnection({ url: proxy.url, storage: memoryStorage(), requestTimeoutMs: 60_000 });
    const pending = assert.rejects(c.create('Host'), (error: unknown) => error instanceof RequestError && error.code === 'offline');
    await new Promise((resolve) => setTimeout(resolve, 300));
    c.dispose();
    await pending;
    await assert.rejects(c.create('Host'), (error: unknown) => error instanceof RequestError && error.code === 'offline');
    proxy.open();
  });

  it('does not send a request after the client is disposed as its connection comes up', { timeout: 5000 }, async () => {
    const { url } = await startServer();
    const c = new RoomConnection({ url, storage: memoryStorage(), requestTimeoutMs: 60_000 });
    connections.push(c);
    c.subscribe((state) => {
      if (state.link === 'online') queueMicrotask(() => c.dispose());
    });
    await assert.rejects(c.create('Host'), (error: unknown) => error instanceof RequestError && error.code === 'offline');
  });

  it('does not seat a create that a later leave overtook while the connection was starting', { timeout: 5000 }, async () => {
    const { url } = await startServer();
    const proxy = await slowStartProxy(url);
    const storage = memoryStorage();
    const c = new RoomConnection({ url: proxy.url, storage, requestTimeoutMs: 2000 });
    connections.push(c);
    const pending = assert.rejects(c.create('Host'), (error: unknown) => error instanceof RequestError && error.code === 'offline');
    const left = c.leave();
    setTimeout(proxy.open, 100);
    await pending;
    await left;
    assert.equal(c.state.view, null);
    assert.deepEqual(storage.dump(), {});
  });

  it('keeps a pending create when it releases its own earlier seat', async () => {
    const { url } = await startServer();
    const c = connection(url);
    const first = await c.create('Host');
    const second = await c.create('Host');
    assert.notEqual(second.code, first.code);
    assert.equal(c.state.view?.code, second.code);
  });

  it('does not seat a create that a leave queued as the connection came up overtook', { timeout: 5000 }, async () => {
    const { url } = await startServer();
    const storage = memoryStorage();
    const c = new RoomConnection({ url, storage, requestTimeoutMs: 2000 });
    connections.push(c);
    let left: Promise<unknown> | undefined;
    c.subscribe((state) => {
      if (state.link === 'online' && !left) queueMicrotask(() => void (left = c.leave()));
    });
    await assert.rejects(c.create('Host'), (error: unknown) => error instanceof RequestError && error.code === 'offline');
    await left;
    assert.equal(c.state.view, null);
    assert.deepEqual(storage.dump(), {});
  });

  const refusals = {
    'never answers': () => {},
    'drops every transport': (socket: { conn: { close(): void } }) => socket.conn.close(),
  };
  for (const [name, refuse] of Object.entries(refusals)) {
    it(`reports offline when the transport opens but the table never admits the socket (${name})`, { timeout: 5000 }, async () => {
      const http = createHttpServer();
      const gate = new SocketServer(http);
      gate.use(refuse);
      proxies.push(http);
      await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
      const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
      const c = new RoomConnection({ url, storage: memoryStorage(), requestTimeoutMs: 200, reconnectDelayMs: 20 });
      connections.push(c);
      await assert.rejects(c.create('Host'), (error: unknown) => error instanceof RequestError && error.code === 'offline');
      gate.close();
    });
  }

  it('survives a network drop and resumes the same seat; reload recovery via resume()', async () => {
    const { url } = await startServer();
    const storage = memoryStorage();
    const host = connection(url);
    await host.create('Host');
    const guest = connection(url, storage);
    const view = await guest.join(host.state.view!.code, 'Guest');
    const seat = view.selfId;
    await host.start();
    await until(() => guest.state.view?.game !== null && guest.state.view?.game !== undefined, 'game');
    const hand = guest.state.view!.game!.hand.map((c) => c.id);

    const engine = wireOf(guest).io.engine;
    engine.close();
    await until(() => host.state.view?.players.find((p) => p.id === seat)?.connected === false, 'guest shown offline');
    await until(() => host.state.view?.players.find((p) => p.id === seat)?.connected === true, 'guest reclaimed seat');
    await until(() => guest.state.link === 'online' && !guest.state.resuming, 'guest settled');
    assert.equal(guest.state.view?.selfId, seat);
    assert.deepEqual(guest.state.view?.game?.hand.map((c) => c.id), hand);

    const reloaded = connection(url, storage);
    assert.equal(await reloaded.resume('ZZZZZ'), null);
    const again = await reloaded.resume(view.code);
    assert.equal(again?.selfId, seat);
    await until(() => guest.state.ended === 'replaced', 'old tab replaced');
    assert.equal(guest.state.view, null);
  });

  it('forgets a token the server no longer honours', async () => {
    const { url } = await startServer();
    const storage = memoryStorage();
    storage.setItem('sushi:session:ABCDE', JSON.stringify({ token: 'x'.repeat(43), name: 'Ghost' }));
    const c = connection(url, storage);
    assert.equal(await c.resume('abcde'), null);
    assert.equal(storage.getItem('sushi:session:ABCDE'), null);
    await assert.rejects(c.join('ABCDE', 'Ghost'), (error: unknown) => error instanceof RequestError && error.code === 'not-found');
  });

  it('preserves the recoverable seat when the server refuses a leave request', async () => {
    const { url } = await startServer({ rate: { events: { capacity: 2, perSecond: 0 } } });
    const storage = memoryStorage();
    const host = connection(url, storage);
    const view = await host.create('Host');
    await host.setMenu(DEFAULT_MENU);
    await assert.rejects(host.leave(), (error: unknown) => error instanceof RequestError && error.code === 'rate-limited');
    assert.equal(host.state.view?.selfId, view.selfId);
    assert.notEqual(storage.getItem(`sushi:session:${view.code}`), null);
    const recovered = connection(url, storage);
    assert.equal((await recovered.resume(view.code))?.selfId, view.selfId);
  });

  it('keeps the token when leaving a running game and drops it from a lobby', async () => {
    const { url } = await startServer();
    const storage = memoryStorage();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = connection(url, storage);
    await guest.join(code, 'Guest');
    // As the UI sends them: confirmed in the lobby (give the seat up), then during a game (keep it reserved).
    assert.deepEqual(await guest.leave(false), { tokenKept: false });
    assert.equal(storage.getItem(`sushi:session:${code}`), null);
    assert.equal(guest.state.view, null);
    await guest.join(code, 'Guest');
    await host.start();
    assert.deepEqual(await guest.leave(true), { tokenKept: true });
    assert.notEqual(storage.getItem(`sushi:session:${code}`), null);
    assert.ok((await guest.resume(code))?.game);
  });

  it('keeps a lobby view pushed before its join acknowledgement is applied, instead of the older game in it', async () => {
    const { url } = await startServer();
    const storage = memoryStorage();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = connection(url, storage);
    const joined = await guest.join(code, 'Guest');
    await host.start();
    await until(() => guest.state.view?.game != null, 'game');
    const inGame = guest.state.view!;
    await host.endGame({ code, revision: host.state.view!.revision });
    await until(() => guest.state.view?.game === null, 'lobby');
    const lobby = guest.state.view!;
    // A tab coming back to the seat: the lobby push and an acknowledgement still carrying the game arrive in one batch.
    const back = connection(url, storage);
    const internals = back as unknown as { socket: { listeners(event: string): ((view: unknown) => void)[] }; adopt(res: unknown, name: string): unknown };
    for (const onView of internals.socket.listeners('room:view')) onView(lobby);
    internals.adopt({ ok: true, code, selfId: joined.selfId, token: 'token', view: inGame, iceServers: [] }, 'Guest');
    assert.equal(back.state.view?.revision, lobby.revision, 'the newer lobby view is shown');
    assert.equal(back.state.view?.game, null);
    // An automatic reclaim of a seat already on screen: the lobby push is the current view when the older
    // acknowledgement is applied.
    const seated = guest as unknown as { adopt(res: unknown, name: string): unknown };
    seated.adopt({ ok: true, code, selfId: joined.selfId, token: 'token', view: inGame, iceServers: [] }, 'Guest');
    assert.equal(guest.state.view?.revision, lobby.revision, 'the reclaimed seat stays in the lobby');
    assert.equal(guest.state.view?.game, null);
  });

  it('refuses a leave promised a reserved seat once the host has ended that game, and keeps the seat', async () => {
    const { url } = await startServer();
    const storage = memoryStorage();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = connection(url, storage);
    const seat = (await guest.join(code, 'Guest')).selfId;
    await host.start();
    await until(() => guest.state.view?.game != null, 'game');
    // The guest confirmed Leave while the game ran; the host's end is handled first.
    // A confirmation captured at another table is refused before it is sent, even with a matching revision.
    const elsewhere = code === 'ZZZZZ' ? 'YYYYY' : 'ZZZZZ';
    await assert.rejects(host.endGame({ code: elsewhere, revision: host.state.view!.revision }), (error: unknown) => error instanceof RequestError && error.code === 'stale');
    assert.ok(host.state.view?.game, 'the game here keeps running');
    await host.endGame({ code, revision: host.state.view!.revision });
    await assert.rejects(guest.leave(true), (error: unknown) => error instanceof RequestError && error.code === 'stale');
    assert.equal(guest.state.view?.selfId, seat, 'still seated');
    // Still bound to the seat on the server: a host-only request is refused as forbidden, not as unseated.
    await assert.rejects(guest.start(), (error: unknown) => error instanceof RequestError && error.code === 'forbidden');
    assert.notEqual(storage.getItem(`sushi:session:${code}`), null, 'the token is kept');
    await guest.leave();
    assert.equal(storage.getItem(`sushi:session:${code}`), null, 'a plain leave from the lobby gives the seat up');
  });

  it('refuses a leave confirmed in the lobby once the host has started a game, and keeps the seat online', async () => {
    const { url } = await startServer();
    const storage = memoryStorage();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = connection(url, storage);
    const seat = (await guest.join(code, 'Guest')).selfId;
    // The guest confirmed Leave in the lobby; the host's start is handled first.
    await host.start();
    await assert.rejects(guest.leave(false), (error: unknown) => error instanceof RequestError && error.code === 'stale');
    assert.equal(guest.state.view?.selfId, seat, 'still seated');
    // Still playing from this socket: a pick goes through.
    await until(() => guest.state.view?.game != null, 'game');
    await guest.act({ type: 'pick', cardIds: [guest.state.view!.game!.hand[0]!.id] });
    await until(() => host.state.view?.players.find((p) => p.id === seat)?.connected === true && host.state.view.game !== null, 'the seat plays on');
  });

  /** Two ways a leave gets buffered by Socket.IO and flushed after the reconnect, ahead of the automatic reclaim. */
  const bufferedLeaves: [string, (engine: { close(): void; _pingTimeoutTime: number }) => void][] = [
    ['the transport is down', (engine) => engine.close()],
    ['the heartbeat deadline has passed but the socket still reports connected', (engine) => void (engine._pingTimeoutTime = Date.now() - 1)],
  ];
  for (const [when, breakTransport] of bufferedLeaves) {
    it(`keeps the recovery token of a running game when leave() is called while ${when}`, async () => {
      const { url } = await startServer();
      const storage = memoryStorage();
      const host = connection(url);
      const code = (await host.create('Host')).code;
      const guest = connection(url, storage);
      const seat = (await guest.join(code, 'Guest')).selfId;
      await host.start();
      await until(() => guest.state.view?.game != null, 'game');
      breakTransport(wireOf(guest).io.engine);
      assert.deepEqual(await guest.leave(), { tokenKept: true }, 'an unknown outcome keeps the token');
      assert.notEqual(storage.getItem(`sushi:session:${code}`), null, 'the leave must not discard the seat token');
      await new Promise((resolve) => setTimeout(resolve, 300));
      const reloaded = connection(url, storage);
      const back = await reloaded.resume(code);
      assert.equal(back?.selfId, seat, 'the reserved seat can still be reclaimed');
      assert.ok(back?.game);
    });
  }

  it('refuses a second leave that promises the seat something else than the leave already on its way', async () => {
    const { url } = await startServer();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = connection(url, memoryStorage());
    await guest.join(code, 'Guest');
    const first = guest.leave(false);
    await assert.rejects(guest.leave(true), (error: unknown) => error instanceof RequestError && error.code === 'conflict');
    assert.deepEqual(await first, { tokenKept: false });
    // Also behind a leave that required nothing: a caller requiring a reserved seat is not merged into it.
    await guest.join(code, 'Guest');
    const plain = guest.leave();
    await assert.rejects(guest.leave(true), (error: unknown) => error instanceof RequestError && error.code === 'conflict');
    assert.deepEqual(await plain, { tokenKept: false });
  });

  it('keeps the recovery token when leave() is called twice at once', async () => {
    const { url } = await startServer();
    const storage = memoryStorage();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = connection(url, storage);
    const seat = (await guest.join(code, 'Guest')).selfId;
    await host.start();
    await Promise.all([guest.leave(), guest.leave()]);
    assert.notEqual(storage.getItem(`sushi:session:${code}`), null, 'the second leave must not read the first one\'s no-op as a removal');
    assert.equal((await connection(url, storage).resume(code))?.selfId, seat);
  });

  it('does not replay a resume that leave() cancelled while Socket.IO still buffered it', async () => {
    const { url } = await startServer();
    const storage = memoryStorage();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = connection(url, storage);
    await guest.join(code, 'Guest');
    await host.start();
    await guest.leave();
    const wire = wireOf(guest);
    wire.io.engine._pingTimeoutTime = Date.now() - 1;
    const cancelled = guest.resume(code).then(
      () => 'resumed',
      () => 'rejected',
    );
    await until(() => wire.sendBuffer.length > 0, 'resume buffered by Socket.IO');
    await guest.leave();
    const created = await guest.create('NewHost');
    assert.notEqual(created.code, code, 'the new table is created, the cancelled resume did not take the old seat back');
    assert.equal(await cancelled, 'rejected');
    assert.equal(guest.state.view?.code, created.code);
  });

  it('lets a create start after a cancelled buffered resume while that resume\'s timer is still running', async () => {
    const { url } = await startServer();
    const proxy = await slowStartProxy(url);
    proxy.open();
    const storage = memoryStorage();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = new RoomConnection({ url: proxy.url, storage, reconnectDelayMs: 20, requestTimeoutMs: 300 });
    connections.push(guest);
    await guest.join(code, 'Guest');
    await host.start();
    await guest.leave();
    const wire = wireOf(guest);
    wire.io.engine._pingTimeoutTime = Date.now() - 1;
    void guest.resume(code).catch(() => undefined);
    await until(() => wire.sendBuffer.length > 0, 'resume buffered by Socket.IO');
    await guest.leave();
    proxy.hold();
    const created = guest.create('NewHost');
    await new Promise((resolve) => setTimeout(resolve, 450));
    proxy.open();
    assert.notEqual((await created).code, code, 'the cancelled resume\'s late timeout must not tear down the newer connection attempt');
  });

  it('does not let a resume that leave() cancelled mid-flight land on top of the next resume', async () => {
    const { url, server } = await startServer();
    const proxy = await slowStartProxy(url);
    proxy.open();
    const storage = memoryStorage();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = new RoomConnection({ url: proxy.url, storage, reconnectDelayMs: 20, requestTimeoutMs: 300 });
    connections.push(guest);
    const seat = (await guest.join(code, 'Guest')).selfId;
    await host.start();
    await guest.leave();
    const wire = wireOf(guest);
    proxy.holdSession(wire.io.engine.id);
    const cancelled = guest.resume(code).then(
      () => 'resumed',
      () => 'rejected',
    );
    await until(() => proxy.parked() > 0, 'the resume request is in flight');
    await guest.leave();
    assert.equal(await cancelled, 'rejected');
    const next = guest.resume(code);
    await new Promise((resolve) => setTimeout(resolve, 900)); // longer than the request timeout: the new resume must keep waiting
    proxy.releaseSession();
    assert.equal((await next)?.selfId, seat);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(guest.state.ended, null, 'the late request must not have replaced the live connection');
    assert.notEqual(storage.getItem(`sushi:session:${code}`), null);
    assert.equal(server.registry.get(code)!.seat(seat)!.socketId !== null, true, 'the seat is bound to the live connection');
  });

  it('lets dispose() cancel a connection attempt that is waiting for an abandoned engine to close', async () => {
    const { url } = await startServer();
    const proxy = await slowStartProxy(url);
    proxy.open();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = new RoomConnection({ url: proxy.url, storage: memoryStorage(), reconnectDelayMs: 20, requestTimeoutMs: 10_000 });
    connections.push(guest);
    await guest.join(code, 'Guest');
    await host.start();
    await guest.leave();
    const wire = wireOf(guest);
    proxy.holdSession(wire.io.engine.id);
    void guest.resume(code).catch(() => undefined);
    await until(() => proxy.parked() > 0, 'the resume request is in flight');
    await guest.leave();
    const waiting = guest.create('NewHost').then(
      () => 'created',
      (error: RequestError) => error.code,
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    const disposedAt = Date.now();
    guest.dispose();
    assert.equal(await waiting, 'offline');
    assert.ok(Date.now() - disposedAt < 1000, 'dispose() rejected the waiting create at once');
    proxy.releaseSession();
  });

  for (const viaLeave of [true, false]) {
    it(`lets a create start over a buffered automatic reclaim retry${viaLeave ? ' abandoned by leave()' : ''} while its timer is still running`, async () => {
      const { url } = await startServer({ rate: { joinFailure: { capacity: 1, perSecond: 0.001 } } });
      const proxy = await slowStartProxy(url);
      proxy.open();
      const storage = memoryStorage();
      const host = connection(url);
      const code = (await host.create('Host')).code;
      const guest = new RoomConnection({ url: proxy.url, storage, reconnectDelayMs: 20, requestTimeoutMs: 300 });
      connections.push(guest);
      await guest.join(code, 'Guest');
      await host.start();
      assert.equal((await (await connect(url)).join('ZZZZZ', 'Nobody')).ok, false, 'uses up the address\'s failed-join allowance');
      const wire = wireOf(guest);
      wire.io.engine.close();
      await until(() => guest.state.link === 'online' && guest.state.resuming, 'first reclaim started');
      await until(() => Object.keys(wire.acks).length === 0, 'the server\'s rate-limited answer arrived; the retry now waits out its backoff');
      proxy.hold();
      wire.io.engine.close();
      await until(() => wire.sendBuffer.length > 0, 'the reclaim retry is buffered', 2500);
      if (viaLeave) await guest.leave();
      const created = guest.create('NewHost');
      await new Promise((resolve) => setTimeout(resolve, 450));
      proxy.open();
      assert.notEqual((await created).code, code, 'the abandoned reclaim\'s late timeout must not tear down the new create');
      if (viaLeave) assert.notEqual(storage.getItem(`sushi:session:${code}`), null);
    });
  }

  it('does not let a resume that timed out land on top of its successful retry', async () => {
    const { url, server } = await startServer();
    const proxy = await slowStartProxy(url);
    proxy.open();
    const storage = memoryStorage();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = new RoomConnection({ url: proxy.url, storage, reconnectDelayMs: 20, requestTimeoutMs: 300 });
    connections.push(guest);
    const seat = (await guest.join(code, 'Guest')).selfId;
    await host.start();
    await guest.leave();
    const wire = wireOf(guest);
    proxy.holdSession(wire.io.engine.id);
    await assert.rejects(guest.resume(code), { code: 'timeout' });
    const retry = guest.resume(code);
    await new Promise((resolve) => setTimeout(resolve, 900));
    proxy.releaseSession();
    assert.equal((await retry)?.selfId, seat);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(guest.state.ended, null, 'the timed-out request must not replace the live connection');
    assert.notEqual(storage.getItem(`sushi:session:${code}`), null);
    assert.equal(server.registry.get(code)!.seat(seat)!.socketId !== null, true);
  });

  it('keeps the fresh token when two automatic reclaims overlap and the first one re-creates the seat', async () => {
    const { url, server } = await startServer();
    const storage = memoryStorage();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = connection(url, storage);
    const first = await guest.join(code, 'Guest');
    const room = server.registry.get(code)!;
    room.remove(room.seat(first.selfId)!); // the lobby seat expired while the guest's socket stayed up
    const internals = guest as unknown as { session: unknown; reclaim(session: unknown): Promise<void> };
    const session = internals.session;
    await Promise.all([internals.reclaim(session), internals.reclaim(session)]); // a buffered retry plus the reconnect's own reclaim
    assert.equal(guest.state.ended, null, 'the second reclaim must not read its stale token\'s conflict as a lost seat');
    assert.equal(guest.state.resuming, false);
    const fresh = guest.state.view!.selfId;
    assert.notEqual(fresh, first.selfId, 'a fresh seat was created');
    await host.start();
    const reloaded = connection(url, storage);
    assert.equal((await reloaded.resume(code))?.selfId, fresh, 'the stored token is the fresh one');
  });

  it('lets a create start while an unrelated request that was buffered before leave() is still timing out', async () => {
    const { url } = await startServer();
    const proxy = await slowStartProxy(url);
    proxy.open();
    const storage = memoryStorage();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = new RoomConnection({ url: proxy.url, storage, reconnectDelayMs: 20, requestTimeoutMs: 300 });
    connections.push(guest);
    await guest.join(code, 'Guest');
    await host.start();
    await until(() => guest.state.view?.game != null, 'game');
    const wire = wireOf(guest);
    proxy.hold();
    wire.io.engine._pingTimeoutTime = Date.now() - 1;
    const late = guest.signal(host.state.view!.selfId, { bye: true }).then(
      () => 'ok',
      (error: RequestError) => error.code,
    );
    await until(() => guest.state.link === 'offline' && wire.sendBuffer.length > 0, 'the request is buffered by an expired connection');
    await guest.leave();
    const created = guest.create('NewHost');
    await new Promise((resolve) => setTimeout(resolve, 450));
    proxy.open();
    assert.notEqual((await created).code, code, 'the buffered request\'s late timeout must not tear down the new create');
    assert.notEqual(await late, 'ok');
  });

  it('settles a pending create when a concurrent leave abandons the connection attempt', { timeout: 5000 }, async () => {
    const { url } = await startServer();
    const proxy = await slowStartProxy(url);
    const c = new RoomConnection({ url: proxy.url, storage: memoryStorage(), requestTimeoutMs: 200 });
    connections.push(c);
    const pending = assert.rejects(c.create('Host'), (error: unknown) => error instanceof RequestError && error.code === 'offline');
    await c.leave();
    await pending;
    proxy.open();
  });

  it('does not send a request disposed between a connected socket and its emit', { timeout: 5000 }, async () => {
    const { url } = await startServer();
    const c = new RoomConnection({ url, storage: memoryStorage(), requestTimeoutMs: 60_000 });
    connections.push(c);
    await assert.rejects(c.join('ZZZZZ', 'Ghost'), (error: unknown) => error instanceof RequestError && error.code === 'not-found');
    const pending = assert.rejects(c.create('Host'), (error: unknown) => error instanceof RequestError && error.code === 'offline');
    queueMicrotask(() => c.dispose());
    await pending;
  });

  it('reclaims both private hands and the pending pick after a managed release', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'sushi-handoff-'));
    const options = { restartFile: join(dir, 'rooms.bin') };
    let active = await startServer(options);
    t.after(async () => {
      await active.server.close();
      rmSync(dir, { recursive: true, force: true });
    });
    const host = connection(active.url), guest = connection(active.url);
    const { code } = await host.create('Host');
    await guest.join(code, 'Guest');
    await host.start();
    await until(() => guest.state.view?.game != null && host.state.view?.game != null, 'dealt');
    const hand = host.state.view!.game!.hand, other = guest.state.view!.game!.hand;
    await host.act({ type: 'pick', cardIds: [hand[0]!.id] });
    await until(() => host.state.view?.game?.myPick === hand[0]!.id, 'picked');
    await active.server.close();
    await until(() => !host.isSeated && !guest.isSeated, 'offline');
    active = await startServer({ ...options, releaseSha: 'second' }, active.port);
    await until(() => host.isSeated && guest.isSeated, 'rejoined', 8000);
    assert.equal(host.state.view?.hostId, host.state.view?.selfId);
    assert.deepEqual(host.state.view?.game?.hand, hand);
    assert.deepEqual(guest.state.view?.game?.hand, other);
    assert.equal(host.state.view?.game?.myPick, hand[0]!.id);
    assert.equal(guest.state.view?.game?.myPick, null);
    assert.deepEqual(await (await fetch(active.url + '/healthz')).json(), { ok: true, releaseSha: 'second' });
  });

  it('keeps reconnecting after a graceful server shutdown and reports the seat lost once the server is back without the table', async () => {
    const first = await startServer();
    const host = connection(first.url);
    const code = (await host.create('Host')).code;
    const guest = connection(first.url);
    await guest.join(code, 'Guest');
    await host.start();
    await until(() => guest.state.view?.game != null, 'game');
    await first.server.close(); // disconnects every socket from the server side, which switches Socket.IO's own reconnection off
    await until(() => guest.state.link !== 'online', 'guest sees the server go away');
    await startServer({}, first.port);
    await until(() => guest.state.ended === 'lost', 'the restarted server does not know the table: the seat is reported lost', 8000);
    assert.equal(guest.state.view, null);
  });

  it('drops the connection when a reclaim learns that the socket was seated by a request it gave up on', async () => {
    const { url, server } = await startServer();
    const storage = memoryStorage();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = connection(url, storage);
    const first = await guest.join(code, 'Guest');
    const room = server.registry.get(code)!;
    const oldToken = (JSON.parse(storage.getItem(`sushi:session:${code}`)!) as { token: string }).token;
    room.remove(room.seat(first.selfId)!); // the lobby seat expired
    const internals = guest as unknown as { session: unknown; reclaim(session: unknown): Promise<void>; socket: { emitWithAck(event: string, payload: unknown): Promise<unknown> } };
    // The request the client gave up on: the server answers it by seating this socket in a new seat the client never hears of.
    await internals.socket.emitWithAck('room:join', { code, name: 'Guest', token: oldToken });
    const stranded = room.seats.find((seat) => seat.id !== host.state.view!.selfId)!;
    assert.notEqual(stranded.socketId, null);
    await internals.reclaim(internals.session);
    assert.equal(guest.state.ended, 'lost');
    await until(() => stranded.socketId === null, 'the connection that holds the unknown seat is dropped');
  });

  it('does not restore a seat that it was told it lost while its resume was still being answered', async () => {
    const { url } = await startServer();
    const proxy = await slowStartProxy(url);
    proxy.open();
    const storage = memoryStorage();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = new RoomConnection({ url: proxy.url, storage, reconnectDelayMs: 20, requestTimeoutMs: 5000 });
    connections.push(guest);
    await guest.join(code, 'Guest');
    await host.start();
    await guest.leave();
    const internals = guest as unknown as { endSession(reason: 'replaced'): void; socket: { io: { engine: { id: string } } } };
    proxy.holdSession(internals.socket.io.engine.id);
    const resumed = guest.resume(code).then(
      () => 'resumed',
      (error: RequestError) => error.code,
    );
    await until(() => proxy.parked() > 0, 'the resume request is in flight');
    internals.endSession('replaced'); // the seat was taken over elsewhere before the answer came back
    proxy.releaseSession();
    assert.equal(await resumed, 'conflict');
    assert.equal(guest.state.ended, 'replaced');
    assert.equal(guest.state.view, null);
    assert.equal((guest as unknown as { seated: boolean }).seated, false, 'and it does not believe it holds the seat');
  });

  it('adopts the fresh token when the reclaim had to create a new seat, so the next drop can still resume', async () => {
    const { url } = await startServer({ registry: { lobbyGraceMs: 50 }, sweepMs: 5 });
    const storage = memoryStorage();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = new RoomConnection({ url, storage, reconnectDelayMs: 300, requestTimeoutMs: 3000 });
    connections.push(guest);
    const first = (await guest.join(code, 'Guest')).selfId;
    const dropGuest = () => wireOf(guest).io.engine.close();
    dropGuest();
    await until(() => host.state.view?.players.length === 1, 'offline lobby seat swept');
    await until(() => host.state.view?.players.length === 2 && guest.state.link === 'online' && !guest.state.resuming, 'guest seated again');
    const second = guest.state.view!.selfId;
    assert.notEqual(second, first, 'the old seat expired, so the server issued a new one');
    await host.start();
    await until(() => guest.state.view?.game != null, 'game');
    dropGuest();
    await until(() => host.state.view?.players.find((p) => p.id === second)?.connected === false, 'guest offline');
    await until(() => host.state.view?.players.find((p) => p.id === second)?.connected === true && !guest.state.resuming, 'guest back');
    assert.equal(guest.state.ended, null);
    assert.equal(guest.state.view?.selfId, second);
  });

  it('keeps the recovery token when leave() runs before the automatic reclaim has re-seated the socket', async () => {
    const { url } = await startServer({ rate: { joinFailure: { capacity: 1, perSecond: 0.001 } } });
    const storage = memoryStorage();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = connection(url, storage);
    await guest.join(code, 'Guest');
    await host.start();
    await until(() => guest.state.view?.game != null, 'game');
    const guesser = await connect(url);
    assert.equal((await guesser.join('ZZZZZ', 'Nobody')).ok, false, 'uses up the address\'s failed-join allowance');
    wireOf(guest).io.engine.close();
    await until(() => guest.state.link === 'online' && guest.state.resuming, 'reclaim is being refused and retried');
    await guest.leave();
    assert.notEqual(storage.getItem(`sushi:session:${code}`), null, 'a socket that never got its seat back proves nothing about the seat');
  });

  it('resets the connection when a seat-establishing request times out, even if the connection changed under it', async () => {
    const { url } = await startServer();
    const guest = connection(url);
    await guest.create('Solo');
    await guest.leave();
    const internals = guest as unknown as { epoch: number; send(emit: () => Promise<unknown>, cancelled?: AbortSignal): Promise<unknown> };
    await until(() => guest.state.link === 'online', 'a live connection to reset');
    const unanswered = (): Promise<never> => {
      internals.epoch += 1; // the socket was dropped and reconnected while the request was buffered
      return Promise.reject(new Error('no answer'));
    };
    await assert.rejects(internals.send(unanswered), { code: 'timeout' });
    assert.equal(guest.state.link, 'online', 'an ordinary request from an earlier connection leaves the current one alone');
    await assert.rejects(internals.send(unanswered, new AbortController().signal), { code: 'timeout' });
    await until(() => guest.state.link === 'offline', 'a stranded establishment request resets the connection');
  });

  it('does not start an automatic reclaim while a leave is in progress', async () => {
    const { url } = await startServer();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = connection(url);
    await guest.join(code, 'Guest');
    await host.start();
    const internals = guest as unknown as { releasing: Promise<void> | null; reclaims: Set<unknown>; socket: { emitReserved(event: string): void } };
    internals.releasing = new Promise(() => undefined); // a leave that has not finished
    internals.socket.emitReserved('connect');
    assert.equal(internals.reclaims.size, 0, 'a reconnect during a leave must not launch a reclaim that outlives it');
    internals.releasing = null;
    internals.socket.emitReserved('connect');
    assert.equal(internals.reclaims.size, 1);
  });

  it('starts over on a fresh connection when every reclaim attempt went unanswered', async () => {
    const { url } = await startServer();
    const host = connection(url);
    const code = (await host.create('Host')).code;
    const guest = connection(url);
    await guest.join(code, 'Guest');
    await host.start();
    const internals = guest as unknown as {
      session: unknown;
      reclaim(session: unknown): Promise<void>;
      send(emit: () => Promise<unknown>, cancelled?: AbortSignal): Promise<unknown>;
      hangUp(): void;
    };
    let resets = 0;
    const hangUp = internals.hangUp.bind(guest);
    internals.hangUp = () => {
      resets += 1;
      hangUp();
    };
    internals.send = () => Promise.reject(new RequestError('The server did not answer in time.', 'timeout'));
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const done = internals.reclaim(internals.session);
      for (let step = 0; step < 12; step += 1) {
        await new Promise((resolve) => setImmediate(resolve));
        mock.timers.tick(6000);
      }
      await done;
    } finally {
      mock.timers.reset();
    }
    assert.equal(resets, 1, 'five unanswered attempts end in a reset of the connection');
    await until(() => guest.state.link === 'online', 'the client reconnects by itself');
  });
});

describe('ice configuration', () => {
  it('builds static and expiring TURN credentials', () => {
    const env = { TURN_URLS: 'turn:t.example:3478, turns:t.example:5349', TURN_USERNAME: 'u', TURN_CREDENTIAL: 'c', STUN_URLS: 'stun:s.example:3478' };
    assert.deepEqual(iceServersFor(iceConfigFromEnv(env), 0, 'p1'), [
      { urls: ['stun:s.example:3478'] },
      { urls: ['turn:t.example:3478', 'turns:t.example:5349'], username: 'u', credential: 'c' },
    ]);
    const [, turn] = iceServersFor(iceConfigFromEnv({ ...env, TURN_SECRET: 'shh', TURN_TTL_SECONDS: '60' }), 1_000_000, 'p1');
    assert.equal(turn?.username, '1060:p1');
    assert.equal(turn?.credential, 'TGQG8CYDpFOpV14ZX9uGYazWmTI=');
  });
});
