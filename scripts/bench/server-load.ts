/**
 * Server CPU and memory under a multi-room load over real sockets. The server runs in a child process (with
 * --expose-gc) so the clients' own work is not counted. Every table plays a whole seeded game at the same time as the
 * others (each seat picks its first card as soon as its view asks for it), while every seat also turns its view
 * (`seat:look` at `--looks` per second). Afterwards everybody leaves and disconnects, and the server's heap is
 * measured again after a full GC to show what it still holds.
 *   pnpm exec tsx scripts/bench/server-load.ts [--rooms=20] [--seats=8] [--looks=10] [--look-ms=5000] [--waves=1] [--think-ms=20] [--prof=<dir>]
 * Prints server CPU per accepted game action (including the look relays that ran meanwhile), CPU per look relayed,
 * and heap/RSS: before the tables, at the end of the games, and after they emptied.
 */
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { io, type Socket } from 'socket.io-client';
import { createSushiServer } from '../../src/server/app';
import { createGame } from '../../src/game/engine';
import type { Menu } from '../../src/game/catalog';
import type { RoomView } from '../../src/shared/protocol';

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k!, v ?? '1'];
  }),
);
const menu: Menu = { roll: 'maki-roll', appetizers: ['tempura', 'dumpling', 'miso-soup'], specials: ['chopsticks', 'wasabi'], dessert: 'pudding' };

type ToServer = { type: 'seed'; code: string; seed: number } | { type: 'stats' } | { type: 'close' };
interface Stats {
  type: 'stats';
  cpuMs: number;
  heapKb: number;
  externalKb: number;
  rssKb: number;
  rooms: number;
}
type FromServer = { type: 'listening'; url: string } | { type: 'seeded'; revision: number } | Stats;

if (args.has('child')) {
  const unlimited = { capacity: 1e6, perSecond: 1e6 };
  const server = createSushiServer({ mode: 'api', rate: { events: unlimited, look: unlimited, create: unlimited, maxConnectionsPerIp: 1e6 } });
  const { url } = await server.listen(0, '127.0.0.1');
  const send = (m: FromServer) => process.send!(m);
  const gc = (globalThis as { gc?: () => void }).gc!;
  const cpuNow = (): number => {
    const cpu = process.cpuUsage();
    return (cpu.user + cpu.system) / 1000;
  };
  /** CPU spent in the forced GCs of earlier stats snapshots. */
  let forcedGcMs = 0;
  process.on('message', async (m: ToServer) => {
    if (m.type === 'seed') {
      // Same deal for every run (Room.start draws a random seed).
      const room = server.registry.get(m.code)!;
      room.game = createGame(room.game!.players.map((p) => ({ id: p.id, name: p.name })), menu, { seed: m.seed });
      room.revision += 1;
      room.boundary = room.revision;
      send({ type: 'seeded', revision: room.revision });
    } else if (m.type === 'stats') {
      // The CPU reported leaves out every forced GC, this one and the earlier snapshots' alike, so the difference
      // between two snapshots is only the work in between.
      const cpuMs = cpuNow() - forcedGcMs;
      const start = cpuNow();
      gc();
      const mem = process.memoryUsage();
      forcedGcMs += cpuNow() - start;
      send({ type: 'stats', cpuMs, heapKb: Math.round(mem.heapUsed / 1024), externalKb: Math.round(mem.external / 1024), rssKb: Math.round(mem.rss / 1024), rooms: server.registry.size });
    } else {
      await server.close();
      process.exit(0);
    }
  });
  // A parent that died (a failed run) must not leave this server running.
  process.on('disconnect', () => process.exit(1));
  send({ type: 'listening', url });
} else {
  const ROOMS = Number(args.get('rooms') ?? 20);
  const SEATS = Number(args.get('seats') ?? 8);
  const LOOKS = Number(args.get('looks') ?? 10);
  const LOOK_MS = Number(args.get('look-ms') ?? 5000);
  const WAVES = Number(args.get('waves') ?? 1);
  // How long a seat thinks before it answers a view, so the server is not saturated (which would batch reads and
  // make each action look cheaper or dearer than it is).
  const THINK_MS = Number(args.get('think-ms') ?? 20);
  // --prof=<dir> writes a V8 CPU profile of the server child there.
  const prof = args.get('prof');
  const execArgv = ['--expose-gc', '--import', 'tsx', ...(prof ? ['--cpu-prof', `--cpu-prof-dir=${prof}`] : [])];
  const child = fork(fileURLToPath(import.meta.url), ['--child'], { execArgv });
  const replies: ((m: FromServer) => void)[] = [];
  child.on('message', (m: FromServer) => replies.shift()?.(m));
  const request = <T extends FromServer['type']>(m: ToServer | null): Promise<Extract<FromServer, { type: T }>> =>
    new Promise((resolve) => {
      replies.push(resolve as (m: FromServer) => void);
      if (m) child.send(m);
    });
  const { url } = await request<'listening'>(null);

  interface Seat {
    s: Socket;
    view: RoomView;
    token: string;
    /** The round/turn this seat last asked to move on from, so it asks once per turn. */
    picking: string;
    thinking?: NodeJS.Timeout;
  }
  const seat = async (): Promise<Seat> => {
    const s = io(url, { transports: ['websocket'], forceNew: true, reconnection: false });
    const me = { s, picking: '' } as Seat;
    await new Promise((r) => s.once('connect', () => r(null)));
    return me;
  };
  const ask = async (p: Seat, event: string, payload: unknown): Promise<any> => {
    const res = await p.s.timeout(10_000).emitWithAck(event as never, payload as never);
    if (!res.ok) throw new Error(`${event}: ${JSON.stringify(res)}`);
    return res;
  };

  const empty = await request<'stats'>({ type: 'stats' });
  const results = [];
  for (let wave = 0; wave < WAVES; wave += 1) {
    const tables: Seat[][] = [];
    for (let r = 0; r < ROOMS; r += 1) {
      const host = await seat();
      const created = await ask(host, 'room:create', { name: 'P1' });
      host.token = created.token;
      host.view = created.view;
      const seats = [host];
      for (let i = 1; i < SEATS; i += 1) {
        const p = await seat();
        p.view = (await ask(p, 'room:join', { code: created.code, name: `P${i + 1}` })).view;
        seats.push(p);
      }
      await ask(host, 'room:menu', { menu });
      await ask(host, 'game:start', {});
      await request<'seeded'>({ type: 'seed', code: created.code, seed: 11 + r });
      tables.push(seats);
    }

    let actions = 0;
    let stale = 0;
    const games = tables.map(
      (seats) =>
        new Promise<void>((done) => {
          // Each seat picks its first card once per turn; the host continues at round end.
          const step = (p: Seat) => {
            const g = p.view.game;
            if (!g) return;
            if (g.phase === 'finished') return done();
            if (g.phase === 'round-end') {
              if (p === seats[0] && p.picking !== `end/${g.round}`) {
                p.picking = `end/${g.round}`;
                void ask(p, 'game:next', {}).then(() => (actions += 1));
              }
              return;
            }
            const me = g.players.find((x) => x.id === p.view.selfId)!;
            if (g.phase === 'draft' && !me.ready && g.hand.length > 0 && p.picking !== `${g.round}/${g.turn}`) {
              p.picking = `${g.round}/${g.turn}`;
              // A view of the random deal that game:start announced can still be in flight: the server answers its
              // pick with "stale", after sending a fresh view.
              void p.s
                .timeout(10_000)
                .emitWithAck('game:action' as never, { action: { type: 'pick', cardIds: [g.hand[0]!.id] }, revision: p.view.revision } as never)
                .then((res: { ok: boolean; code?: string }) => {
                  if (res.ok) actions += 1;
                  else if (res.code === 'stale') {
                    // The fresh view came before this answer, while the turn still counted as asked: ask again now.
                    stale += 1;
                    p.picking = '';
                    step(p);
                  } else throw new Error(JSON.stringify(res));
                });
            }
          };
          for (const p of seats) {
            p.s.on('room:view', (v: RoomView) => {
              p.view = v;
              // The seat thinks from its latest view: a newer view restarts the wait.
              clearTimeout(p.thinking);
              p.thinking = setTimeout(() => step(p), THINK_MS);
            });
          }
          // The seeded deal was announced without a view: a reclaim on the host's socket sends it to every seat.
          void ask(seats[0]!, 'room:join', { code: seats[0]!.view.code, name: 'P1', token: seats[0]!.token }).then((res) => {
            seats[0]!.view = res.view;
            for (const p of seats) step(p);
          });
        }),
    );
    const before = await request<'stats'>({ type: 'stats' });
    let t0 = performance.now();
    await Promise.all(games);
    const gameWallMs = performance.now() - t0;
    await new Promise((r) => setTimeout(r, 100));
    const gamesOver = await request<'stats'>({ type: 'stats' });

    // Every seat of the finished tables turns its view for LOOK_MS (each look goes to the other seats of its table).
    let looks = 0;
    const timers = (LOOKS > 0 ? tables.flat() : []).map((p, i) => {
      let yaw = (i % 17) / 10;
      return setInterval(() => {
        yaw = yaw > 3 ? -3 : yaw + 0.05;
        looks += 1;
        p.s.emit('seat:look' as never, { yaw: Math.round(yaw * 100) / 100, pitch: 0.1 } as never);
      }, 1000 / LOOKS);
    });
    t0 = performance.now();
    await new Promise((r) => setTimeout(r, LOOK_MS));
    timers.forEach(clearInterval);
    const lookWallMs = performance.now() - t0;
    await new Promise((r) => setTimeout(r, 200));
    const looked = await request<'stats'>({ type: 'stats' });

    // Everyone gives up their seat (the games finished, so seats are removed) and disconnects.
    await Promise.all(tables.flat().map((p) => ask(p, 'room:leave', {})));
    tables.flat().forEach((p) => p.s.disconnect());
    await new Promise((r) => setTimeout(r, 500));
    const left = await request<'stats'>({ type: 'stats' });
    const gameCpu = gamesOver.cpuMs - before.cpuMs;
    const lookCpu = looked.cpuMs - gamesOver.cpuMs;
    results.push({
      wave,
      actions,
      stale,
      gameWallMs: Math.round(gameWallMs),
      serverCpuMsPerAction: +(gameCpu / actions).toFixed(3),
      gameCpuUtilisation: +(gameCpu / gameWallMs).toFixed(3),
      looks,
      serverCpuUsPerLookRelay: +((lookCpu * 1000) / (looks * (SEATS - 1))).toFixed(2),
      lookCpuUtilisation: +(lookCpu / lookWallMs).toFixed(3),
      heapKb: { tables: before.heapKb, gamesOver: gamesOver.heapKb, everyoneLeft: left.heapKb },
      externalKb: { gamesOver: gamesOver.externalKb, everyoneLeft: left.externalKb },
      rssKb: { gamesOver: gamesOver.rssKb, looked: looked.rssKb, everyoneLeft: left.rssKb },
      roomsLeft: left.rooms,
    });
  }
  console.log(JSON.stringify({ rooms: ROOMS, seats: SEATS, thinkMs: THINK_MS, looksPerSecond: LOOKS, emptyHeapKb: empty.heapKb, emptyRssKb: empty.rssKb, waves: results }));
  child.send({ type: 'close' } satisfies ToServer);
  await new Promise((r) => child.once('exit', r));
  process.exit(0);
}
