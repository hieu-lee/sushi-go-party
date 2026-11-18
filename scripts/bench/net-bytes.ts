/**
 * Socket.IO traffic of one seeded game over real sockets: messages and bytes per action, view size, the TCP bytes the
 * server actually wrote, and the server's own CPU per action (it runs in a child process, so the clients' inflate and
 * bookkeeping are not counted). `joinPhaseTcpBytes` covers the joins, the menu, the start and one reclaim.
 *   pnpm exec tsx scripts/bench/net-bytes.ts --seats=8 [--games=1]
 */
import { fork } from 'node:child_process';
import type { Socket as TcpSocket } from 'node:net';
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

type ToServer = { type: 'seed'; code: string } | { type: 'stats' } | { type: 'close' };
type FromServer = { type: 'listening'; url: string } | { type: 'seeded'; revision: number } | { type: 'stats'; cpuMs: number; wire: number; rssKb: number };

if (args.has('child')) {
  const server = createSushiServer({ mode: 'api', rate: { events: { capacity: 1e5, perSecond: 1e5 } } });
  const tcp: TcpSocket[] = [];
  server.httpServer.on('connection', (s: TcpSocket) => tcp.push(s));
  const { url } = await server.listen(0, '127.0.0.1');
  const send = (m: FromServer) => process.send!(m);
  process.on('message', async (m: ToServer) => {
    if (m.type === 'seed') {
      const room = server.registry.get(m.code)!;
      room.game = createGame(
        room.game!.players.map((p) => ({ id: p.id, name: p.name })),
        menu,
        { seed: 3 },
      );
      room.revision += 1;
      room.boundary = room.revision;
      send({ type: 'seeded', revision: room.revision });
    } else if (m.type === 'stats') {
      const cpu = process.cpuUsage();
      send({ type: 'stats', cpuMs: (cpu.user + cpu.system) / 1000, wire: tcp.reduce((s, t) => s + t.bytesWritten, 0), rssKb: Math.round(process.memoryUsage().rss / 1024) });
    } else {
      await server.close();
      process.exit(0);
    }
  });
  send({ type: 'listening', url });
} else {
  const SEATS = Number(args.get('seats') ?? 8);
  const GAMES = Number(args.get('games') ?? 1);
  const child = fork(fileURLToPath(import.meta.url), ['--child'], { execArgv: ['--import', 'tsx'] });
  const replies: ((m: FromServer) => void)[] = [];
  child.on('message', (m: FromServer) => replies.shift()?.(m));
  const request = <T extends FromServer['type']>(m: ToServer | null): Promise<Extract<FromServer, { type: T }>> =>
    new Promise((resolve) => {
      replies.push(resolve as (m: FromServer) => void);
      if (m) child.send(m);
    });
  const { url } = await request<'listening'>(null);

  const traffic = { msgs: 0, bytes: 0, views: [] as number[] };
  interface Seat {
    s: Socket;
    view: RoomView;
    token: string;
  }
  const seat = async (): Promise<Seat> => {
    const s = io(url, { transports: ['websocket'], forceNew: true, reconnection: false });
    const me = { s } as Seat;
    s.on('room:view', (v: RoomView) => (me.view = v));
    s.io.on('open', () =>
      s.io.engine.on('packet', (p: { data?: unknown }) => {
        const data = typeof p.data === 'string' ? p.data : '';
        traffic.msgs += 1;
        traffic.bytes += 1 + Buffer.byteLength(data);
        if (data.startsWith('2["room:view"')) traffic.views.push(Buffer.byteLength(data));
      }),
    );
    await new Promise((r) => s.once('connect', () => r(null)));
    return me;
  };
  const ask = async (p: Seat, event: string, payload: unknown): Promise<any> => {
    const res = await p.s.timeout(5000).emitWithAck(event as never, payload as never);
    if (!res.ok) throw new Error(`${event}: ${JSON.stringify(res)}`);
    return res;
  };
  const settle = async (all: Seat[], revision: number) => {
    while (!all.every((p) => p.view?.revision === revision)) await new Promise((r) => setTimeout(r, 1));
  };

  const start = await request<'stats'>({ type: 'stats' });
  const seats: Seat[] = [];
  const host = await seat();
  seats.push(host);
  const created = await ask(host, 'room:create', { name: 'P1' });
  host.token = created.token;
  host.view = created.view;
  for (let i = 1; i < SEATS; i += 1) {
    const p = await seat();
    p.view = (await ask(p, 'room:join', { code: created.code, name: `P${i + 1}` })).view;
    seats.push(p);
  }
  await ask(host, 'room:menu', { menu });
  let actions = 0;
  let before = start;
  let views = 0;
  let msgs = 0;
  let bytes = 0;
  let wire = 0;
  let cpuMs = 0;
  let joinPhase = 0;
  for (let game = 0; game < GAMES; game += 1) {
    await ask(host, 'game:start', {});
    const { revision } = await request<'seeded'>({ type: 'seed', code: created.code });
    // A reclaim on the host's own socket: every seat gets the seeded game.
    host.view = (await ask(host, 'room:join', { code: created.code, name: 'P1', token: host.token })).view;
    await settle(seats, revision);
    before = await request<'stats'>({ type: 'stats' });
    if (game === 0) joinPhase = before.wire - start.wire;
    const counted = { msgs: traffic.msgs, bytes: traffic.bytes, views: traffic.views.length };
    while (host.view.game!.phase !== 'finished') {
      const g = host.view.game!;
      let actor = host;
      if (g.phase === 'round-end') await ask(host, 'game:next', {});
      else if (g.phase === 'draft') {
        actor = seats.find((x) => !x.view.game!.players.find((pl) => pl.id === x.view.selfId)!.ready)!;
        await ask(actor, 'game:action', { action: { type: 'pick', cardIds: [actor.view.game!.hand[0]!.id] }, revision: actor.view.revision });
      } else {
        actor = seats.find((x) => x.view.selfId === g.waitingFor)!;
        const choice = actor.view.game!.choice as { options: { id: string }[] };
        await ask(actor, 'game:action', { action: { type: 'chopsticks', cardId: choice.options[0]!.id }, revision: actor.view.revision });
      }
      actions += 1;
      // The actor's own view arrives before its acknowledgement, so it already holds the new revision.
      await settle(seats, actor.view.revision);
    }
    await new Promise((r) => setTimeout(r, 50));
    const after = await request<'stats'>({ type: 'stats' });
    cpuMs += after.cpuMs - before.cpuMs;
    wire += after.wire - before.wire;
    views += traffic.views.length - counted.views;
    msgs += traffic.msgs - counted.msgs;
    bytes += traffic.bytes - counted.bytes;
    await ask(host, 'game:next', {});
  }
  const viewSizes = traffic.views.slice(-views);
  const end = await request<'stats'>({ type: 'stats' });
  console.log(
    JSON.stringify({
      seats: SEATS,
      games: GAMES,
      actions,
      joinPhaseTcpBytes: joinPhase,
      serverToClient: {
        msgsPerAction: +(msgs / actions).toFixed(2),
        payloadBytesPerGame: Math.round(bytes / GAMES),
        tcpBytesPerGame: Math.round(wire / GAMES),
        tcpBytesPerAction: Math.round(wire / actions),
      },
      viewBytes: { mean: Math.round(viewSizes.reduce((a, b) => a + b, 0) / viewSizes.length), max: Math.max(...viewSizes) },
      serverCpuMsPerAction: +(cpuMs / actions).toFixed(3),
      serverRssKb: end.rssKb,
    }),
  );
  seats.forEach((p) => p.s.disconnect());
  child.send({ type: 'close' } satisfies ToServer);
  await new Promise((r) => child.once('exit', r));
  process.exit(0);
}
