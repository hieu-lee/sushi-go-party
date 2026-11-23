import assert from 'node:assert/strict';
import { io, type Socket } from 'socket.io-client';
import type { GameState } from '../game/types';
import type { Ack, Avatar, EmoteId, Joined, RoomView, SeatLook, VoiceSignal } from '../shared/protocol';
import { createSushiServer, type ServerOptions, type SushiServer } from './app';
import type { Menu } from '../game/catalog';
import { iceConfigFromEnv } from './ice';
import { Room } from './rooms';

/** Real-socket test helpers shared by the server test files. Call `closeAll` from an `after` hook. */

const servers: SushiServer[] = [];
const sockets: Socket[] = [];
const clients: Client[] = [];

export async function closeAll(): Promise<void> {
  sockets.forEach((s) => s.disconnect());
  await Promise.all(servers.map((s) => s.close()));
}

/** What a room's state was when it built a view: the game, roster, host and menu. */
export interface ServerSnapshot {
  game: GameState | null;
  hostId: string;
  seats: { id: string; name: string; avatar: Avatar }[];
  menu: Menu;
}

const snapshots = new Map<string, ServerSnapshot>();
let auditing = false;

/**
 * Records the room's own state at every view it builds, keyed by table, revision and host (the host can change
 * without a new revision), so a test can compare any view a client ever received with the state it was built from.
 */
function auditViews(): void {
  if (auditing) return;
  auditing = true;
  const build = Room.prototype.viewsFor;
  Room.prototype.viewsFor = function (this: Room, seats) {
    snapshots.set(`${this.code}:${this.revision}:${this.hostId}`, {
      game: this.game && structuredClone(this.game),
      hostId: this.hostId,
      seats: this.seats.map(({ id, name, avatar }) => ({ id, name, avatar })),
      menu: structuredClone(this.menu),
    });
    return build.call(this, seats);
  };
}

export const snapshotOf = (code: string, revision: number, hostId: string): ServerSnapshot | undefined => snapshots.get(`${code}:${revision}:${hostId}`);

export async function startServer(options: ServerOptions = {}, port = 0): Promise<{ server: SushiServer; url: string; port: number }> {
  auditViews();
  const server = createSushiServer({ ice: iceConfigFromEnv({}), ...options });
  servers.push(server);
  const { url, port: bound } = await server.listen(port, '127.0.0.1');
  return { server, url, port: bound };
}

const SERVER_EVENT_ARITY: Record<string, number> = { 'room:view': 1, 'room:replaced': 0, 'room:closed': 1, 'voice:signal': 1, 'seat:look': 1, 'seat:emote': 1 };

/** A raw protocol client that records every event it receives. */
export class Client {
  readonly views: RoomView[] = [];
  /** Every successful acknowledgement other than create/join, whole, with the request it answered. */
  readonly accepted: { event: string; res: Ack }[] = [];
  /** Every refusal this client was answered with, whole. */
  readonly failures: Extract<Ack, { ok: false }>[] = [];
  /** Every create/join acknowledgement, whole. */
  readonly joined: Joined[] = [];
  readonly signals: { from: string; signal: VoiceSignal }[] = [];
  readonly looks: { from: string; look: SeatLook }[] = [];
  readonly emotes: { from: string; emote: EmoteId }[] = [];
  replaced = false;
  /** Every room:closed notice received. */
  readonly closedReasons: string[] = [];
  /** Anything an acknowledgement carried beyond its answer. */
  readonly extraAckArguments: unknown[][] = [];
  /** Server events of an unknown kind, or with more or fewer arguments than the protocol gives them. */
  readonly unexpectedEvents: { event: string; args: unknown[] }[] = [];
  token = '';
  selfId = '';
  code = '';

  constructor(readonly socket: Socket) {
    socket.on('room:view', (view: RoomView) => this.views.push(view));
    socket.on('voice:signal', (msg: { from: string; signal: VoiceSignal }) => this.signals.push(msg));
    socket.on('seat:look', (msg: { from: string; look: SeatLook }) => this.looks.push(msg));
    socket.on('seat:emote', (msg: { from: string; emote: EmoteId }) => this.emotes.push(msg));
    socket.on('room:replaced', () => (this.replaced = true));
    socket.on('room:closed', (reason: string) => this.closedReasons.push(reason));
    socket.onAny((event: string, ...args: unknown[]) => {
      if (SERVER_EVENT_ARITY[event] !== args.length) this.unexpectedEvents.push({ event, args });
    });
  }

  get view(): RoomView {
    const last = this.views.at(-1);
    assert.ok(last, 'no room:view received yet');
    return last;
  }

  ask<T extends object = object>(event: string, payload: unknown): Promise<Ack<T>> {
    return new Promise<Ack<T>>((resolve, reject) => {
      this.socket.timeout(3000).emit(event, payload, (error: Error | null, res: Ack<T>, ...extra: unknown[]) => {
        if (error) return reject(error);
        if (extra.length > 0) this.extraAckArguments.push(extra);
        if (!res.ok) this.failures.push(res);
        else if (event === 'room:create' || event === 'room:join') this.joined.push(res as unknown as Joined);
        else this.accepted.push({ event, res });
        resolve(res);
      });
    });
  }

  async create(name: string, avatar?: Avatar): Promise<Joined> {
    const res = await this.ask<Joined>('room:create', { name, avatar });
    if (!res.ok) throw new Error(JSON.stringify(res));
    this.remember(res);
    return res;
  }

  async join(code: string, name: string, token?: string, avatar?: Avatar): Promise<Ack<Joined>> {
    const res = await this.ask<Joined>('room:join', { code, name, token, avatar });
    if (res.ok) this.remember(res);
    return res;
  }

  private remember(res: Joined): void {
    // The server sends the joiner its view in this answer only, not again as a room:view.
    this.views.push(res.view);
    this.token = res.token;
    this.selfId = res.selfId;
    this.code = res.code;
  }

  /** Sends a game action stamped with this client's latest view revision unless one is given. */
  act(action: unknown, revision: number = this.view.revision): Promise<Ack> {
    return this.ask('game:action', { action, revision });
  }

  pickFirst(): Promise<Ack> {
    const card = this.view.game?.hand[0];
    assert.ok(card, 'no card to pick');
    return this.act({ type: 'pick', cardIds: [card.id] });
  }
}

export async function connect(url: string, headers: Record<string, string> = {}): Promise<Client> {
  const socket = io(url, { transports: ['websocket'], forceNew: true, reconnection: false, extraHeaders: headers });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  const client = new Client(socket);
  clients.push(client);
  return client;
}

/** The clients opened since the last call, for an `afterEach` that checks everything they received. */
export function takeClients(): Client[] {
  return clients.splice(0);
}

export async function until(condition: () => boolean, label: string, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** The first name creates the table and is the host; the rest join in order. Resolves once everyone sees the full roster. */
export async function table(url: string, names: string[]): Promise<Client[]> {
  const host = await connect(url);
  const created = await host.create(names[0]!);
  const guests: Client[] = [];
  for (const name of names.slice(1)) {
    const guest = await connect(url);
    const res = await guest.join(created.code, name);
    assert.equal(res.ok, true, JSON.stringify(res));
    guests.push(guest);
  }
  const all = [host, ...guests];
  await until(() => all.every((c) => c.views.at(-1)?.players.length === names.length), 'full roster');
  return all;
}

/**
 * Swaps the live game of the clients' table for `rigger(current)`, then has the first seat re-announce itself (a
 * resumed join on its own socket) so every seat receives a fresh view. Only the engine state is replaced; every
 * request after it is real. Tests only: it reaches the room through the server's registry.
 */
export async function replaceGame(server: SushiServer, clients: Client[], rigger: (state: GameState) => GameState): Promise<void> {
  const first = clients[0]!;
  const room = server.registry.get(first.code)!;
  room.game = rigger(room.game!);
  room.revision += 1;
  room.boundary = room.revision;
  assert.equal((await first.join(first.code, 'rejoin', first.token)).ok, true);
  await until(() => clients.every((c) => c.view.revision === room.revision), 'replaced game views');
}
