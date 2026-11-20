/**
 * Server CPU for one accepted game action at a full table, without sockets: Room.act, then what publish() does
 * for every seat (Room.viewsFor, stringifyShared and the socket.io packet encoding of 'room:view' through the same
 * pre-encoding hook the server installs). `--plain` measures the way it was done before: Room.viewFor per seat and
 * the stock encoder, so both can be compared on one checkout. Plays seeded games with the testkit bot on every preset
 * menu valid for the seat count, and prints digests over every encoded packet and every engine state so a refactor
 * can prove the bytes did not change (same seeds -> same digests, with or without `--plain`).
 *   pnpm exec tsx scripts/bench/publish-cost.ts [games=20] [seats=8] [--plain]
 */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { PerformanceObserver, constants } from 'node:perf_hooks';
import { PRESET_MENUS } from '../../src/game/catalog';
import { createGame } from '../../src/game/engine';
import { botAction, players, seededRandom } from '../../src/game/testkit';
import { Room } from '../../src/server/rooms';
import { preEncoding, stringifyShared } from '../../src/server/shared-json';

const PLAIN = process.argv.includes('--plain');
const positional = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const GAMES = Number(positional[0] ?? 20);
const SEATS = Number(positional[1] ?? 8);
const require = createRequire(createRequire(import.meta.url).resolve('socket.io'));
const { Encoder } = require('socket.io-parser') as { Encoder: new () => { encode(packet: object): (string | Buffer)[] } };
const encoder = new Encoder();
const preEncode = PLAIN ? null : preEncoding(encoder as unknown as Parameters<typeof preEncoding>[0]);
const menus = PRESET_MENUS.filter((m) => SEATS >= m.players.min && SEATS <= m.players.max).map((m) => m.menu);

const gc = { minor: 0, major: 0, ms: 0 };
const observer = new PerformanceObserver((list) => {
  for (const e of list.getEntries()) {
    if ((e as unknown as { detail: { kind: number } }).detail.kind === constants.NODE_PERFORMANCE_GC_MINOR) gc.minor++;
    else gc.major++;
    gc.ms += e.duration;
  }
});
observer.observe({ entryTypes: ['gc'] });
const packetDigest = createHash('sha256');
const stateDigest = createHash('sha256');
let actMs = 0;
let viewMs = 0;
let encodeMs = 0;
let steps = 0;
let bytes = 0;
for (let n = 0; n < GAMES; n++) {
  const room = new Room('BENCH', 0);
  const rnd = seededRandom(1000 + n);
  for (const p of players(SEATS)) {
    const joined = room.join(p.name, undefined);
    if (!joined.ok) throw new Error(joined.error);
    room.attach(joined.value.seat, `socket-${p.id}`);
  }
  room.menu = structuredClone(menus[n % menus.length]!);
  // Seeded deal (Room.start draws a random seed) so the digests are reproducible.
  room.game = createGame(room.seats.map((s) => ({ id: s.id, name: s.name })), room.menu, { seed: 77 + n });
  room.revision += 1;
  room.boundary = room.revision;
  const ids = room.seats.map((s) => s.id).join(',');
  // Player ids are random per Room: normalise them so the digests only depend on seeds.
  const normalise = (s: string) => s.replaceAll(/p[0-9a-f]{10}/g, (id) => `#${ids.indexOf(id)}`);
  while (room.game && room.game.phase !== 'finished') {
    let start = performance.now();
    if (room.game.phase === 'round-end') {
      if (!room.next(room.seats[0]!).ok) throw new Error('next');
    } else {
      let seat = room.seats[0]!;
      let action = null;
      for (const s of room.seats.slice().sort(() => rnd() - 0.5)) {
        action = botAction(room.game, s.id, rnd);
        if (action) {
          seat = s;
          break;
        }
      }
      if (!action) throw new Error('stuck');
      start = performance.now();
      const res = room.act(seat, action, room.revision);
      if (!res.ok) throw new Error(res.error);
    }
    actMs += performance.now() - start;
    start = performance.now();
    const views = PLAIN ? room.seats.map((s) => room.viewFor(s)) : room.viewsFor(room.seats);
    viewMs += performance.now() - start;
    start = performance.now();
    if (preEncode) stringifyShared(views).forEach((text, i) => preEncode(views[i]!, text));
    const packets = views.map((view) => encoder.encode({ type: 2, nsp: '/', data: ['room:view', view] })[0] as string);
    encodeMs += performance.now() - start;
    for (const p of packets) {
      bytes += Buffer.byteLength(p);
      packetDigest.update(normalise(p));
    }
    stateDigest.update(normalise(JSON.stringify(room.game)));
    steps++;
  }
}
const us = (ms: number) => ((ms / steps) * 1000).toFixed(0).padStart(6);
console.log(`${PLAIN ? 'plain' : 'shared'}: ${GAMES} games x ${SEATS} seats, ${steps} published steps, ${(bytes / steps / SEATS / 1024).toFixed(1)} KB per view`);
console.log(`act or next        ${us(actMs)} us / step`);
console.log(`${SEATS} views          ${us(viewMs)} us / step`);
console.log(`${SEATS} x encode        ${us(encodeMs)} us / step`);
console.log(`total              ${us(actMs + viewMs + encodeMs)} us / step`);
await new Promise((r) => setTimeout(r, 50));
observer.disconnect();
console.log(`GC                 ${((gc.ms / steps) * 1000).toFixed(0).padStart(6)} us / step (${gc.minor} minor, ${gc.major} major)`);
console.log(`packet digest      ${packetDigest.digest('hex').slice(0, 16)}`);
console.log(`state digest       ${stateDigest.digest('hex').slice(0, 16)}`);
