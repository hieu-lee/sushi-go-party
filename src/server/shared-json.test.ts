import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Server } from 'socket.io';
import { PRESET_MENUS, createGame } from '../game/engine';
import { botAction, players, seededRandom } from '../game/testkit';
import { Room } from './rooms';
import { preEncoding, stringifyShared } from './shared-json';

const plain = (values: readonly unknown[]) => values.map((v) => JSON.stringify(v));

describe('stringifyShared', () => {
  it("gives every seat's view of a table exactly the text of that seat's own view, all game long", () => {
    for (const seats of [2, 5, 8]) {
      const menus = PRESET_MENUS.filter((m) => seats >= m.players.min && seats <= m.players.max);
      for (let n = 0; n < 3; n += 1) {
        const room = new Room('SHARE', 0);
        const rnd = seededRandom(seats * 100 + n);
        for (const p of players(seats)) {
          const joined = room.join(p.name, undefined);
          assert.ok(joined.ok);
          room.attach(joined.value.seat, `socket-${p.id}`);
        }
        room.menu = structuredClone(menus[n % menus.length]!.menu);
        const check = (label: string) => {
          // viewFor builds one seat's view alone, so nothing in it can come from another seat's.
          const own = room.seats.map((s) => JSON.stringify(room.viewFor(s)));
          assert.deepEqual(stringifyShared(room.viewsFor(room.seats)), own, label);
          // A publish that skips the seat whose acknowledgement carries its view.
          assert.deepEqual(stringifyShared(room.viewsFor(room.seats.slice(1))), own.slice(1), `${label}, all but the first seat`);
        };
        check('lobby');
        room.game = createGame(room.seats.map((s) => ({ id: s.id, name: s.name })), room.menu, { seed: n });
        while (room.game && room.game.phase !== 'finished') {
          if (room.game.phase === 'round-end') assert.ok(room.next(room.seats[0]!).ok);
          else {
            const moves = room.seats.map((s) => ({ seat: s, action: botAction(room.game!, s.id, rnd) }));
            const move = moves.find((m) => m.action !== null) ?? assert.fail('nobody can act');
            assert.ok(room.act(move.seat, move.action, room.revision).ok);
          }
          check(`${seats} seats, game ${n}, revision ${room.revision}`);
        }
      }
    }
  });

  it('matches JSON.stringify for values that share little, nothing, or text that looks like its own markers', () => {
    const shared = { deep: [1, 2, { three: 'x' }] };
    const cases: [string, unknown[]][] = [
      ['no values', []],
      ['one value', [{ a: 1 }]],
      ['the same object twice', [shared, shared]],
      ['different primitives', [1, 'one', null, true]],
      ['records differing deep down', [{ a: shared, b: { c: 1, d: [1] } }, { a: shared, b: { c: 2, d: [1] } }]],
      ['records with keys in another order', [{ a: 1, b: shared }, { b: shared, a: 2 }]],
      ['a record next to an array', [{ a: 1 }, [1]]],
      ['a key only JSON drops in one value', [{ a: undefined, b: shared }, { a: 1, b: shared }]],
      ['a key JSON drops in every value', [{ a: undefined, b: 1 }, { a: undefined, b: 2 }]],
      ['dates and null-prototype records', [{ at: new Date(0) }, { at: new Date(1) }, Object.assign(Object.create(null) as object, { at: 2 })]],
      ['numbers JSON rewrites', [{ n: Number.NaN, z: -0 }, { n: Number.NaN, z: 0 }]],
      ['a shared string holding a marker', [{ name: '\u0000shared-json-hole-0\u0000', v: 1 }, { name: '\u0000shared-json-hole-0\u0000', v: 2 }]],
      ['a differing string holding a marker', [{ name: '\u0000shared-json-hole-0\u0000', v: shared }, { name: 'x', v: shared }]],
    ];
    for (const [label, values] of cases) assert.deepEqual(stringifyShared(values), plain(values), label);
  });
});

describe('preEncoding', () => {
  it('sends a pre-encoded event exactly as socket.io-parser would, and leaves every other packet to it', () => {
    const stock = new Server().encoder;
    const patched = new Server().encoder;
    const preEncode = preEncoding(patched);
    const view = { code: 'ABCDE', names: ['Hana "H" Sato', 'é '], game: null };
    // Wrong on purpose: only a packet that carries `view` itself as its one argument may use this text.
    preEncode(view, '"pre-encoded"');
    assert.deepEqual(patched.encode({ type: 2, nsp: '/', data: ['room:view', view] }), ['2["room:view","pre-encoded"]']);
    preEncode(view, JSON.stringify(view));
    const packets = [
      { type: 2, nsp: '/', data: ['room:view', view] },
      { type: 2, nsp: '/', data: ['room:view', { ...view }] },
      { type: 2, nsp: '/', data: ['room:view', view, 1] },
      { type: 3, nsp: '/', id: 7, data: [view] },
      { type: 2, nsp: '/', id: 7, data: ['room:view', view] },
      { type: 2, nsp: '/other', data: ['room:view', view] },
      { type: 0, nsp: '/', data: { sid: 'x' } },
    ];
    for (const packet of packets) assert.deepEqual(patched.encode(packet), stock.encode(packet), JSON.stringify(packet));
  });
});
