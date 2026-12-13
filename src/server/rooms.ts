import { deserialize, serialize } from 'node:v8';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { DEFAULT_MENU, validateMenu, type Menu } from '../game/catalog';
import { GameRuleError, act, createGame, nextRound, projectViews } from '../game/engine';
import type { GameState } from '../game/types';
import { DEFAULT_AVATAR, type Avatar, type SeatLook } from '../shared/avatars';
import { MAX_PLAYERS, MIN_PLAYERS, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '../shared/limits';
import type { ErrorCode, RoomView } from '../shared/protocol';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string; code: ErrorCode };

const fail = (code: ErrorCode, error: string): { ok: false; error: string; code: ErrorCode } => ({ ok: false, error, code });
const ok = <T>(value: T): Result<T> => ({ ok: true, value });

const hashToken = (token: string): Buffer => createHash('sha256').update(token).digest();
const newToken = (): string => randomBytes(32).toString('base64url');
/** Fisher-Yates copy: every game seats the table in a fresh random order (it is also the pass direction). */
function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
const newPlayerId = (): string => `p${randomBytes(5).toString('hex')}`;

export interface Seat {
  readonly id: string;
  readonly name: string;
  readonly avatar: Avatar;
  readonly tokenHash: Buffer;
  /** Where the seat looks: relayed live by `seat:look`, and sent in every view for seats that come in later. */
  look: SeatLook;
  /** Currently bound socket, or null while offline. */
  socketId: string | null;
  disconnectedAt: number | null;
  /** Revision produced by this seat's latest accepted action; older revisions from it are stale. */
  acted: number;
}

interface JoinOutcome {
  seat: Seat;
  token: string;
}

export class Room {
  readonly seats: Seat[] = [];
  hostId = '';
  /** An online host gets the lobby reconnect window to reclaim after a managed restart. */
  hostGraceUntil = 0;
  menu: Menu = structuredClone(DEFAULT_MENU);
  game: GameState | null = null;
  /** Revision at which the current game started: an end request from a view before it is for an earlier game. */
  startedAt = 0;
  /** The seat that ended the last game before it finished (see RoomView.endedBy). */
  endedBy: string | null = null;
  revision = 0;
  /** Revision of the last change that invalidates every seat's pending decision (new turn, round, phase or chooser). */
  boundary = 0;
  lastActivity: number;
  /** Orders the table for a new game; random by default. Tests pin it. */
  seating: (seats: readonly Seat[]) => Seat[] = shuffled;

  constructor(
    readonly code: string,
    now: number,
  ) {
    this.lastActivity = now;
  }

  seat(id: string): Seat | undefined {
    return this.seats.find((s) => s.id === id);
  }

  seatByToken(token: string): Seat | undefined {
    const digest = hashToken(token);
    return this.seats.find((s) => timingSafeEqual(s.tokenHash, digest));
  }

  get connectedCount(): number {
    return this.seats.filter((s) => s.socketId !== null).length;
  }

  touch(now: number): void {
    this.lastActivity = now;
  }

  viewFor(seat: Seat): RoomView {
    return this.viewsFor([seat])[0]!;
  }

  /** `viewFor` for several seats: what every seat sees alike is built once and is the same object in each view. */
  viewsFor(seats: readonly Seat[]): RoomView[] {
    const players = this.seats.map((s) => ({ id: s.id, name: s.name, avatar: s.avatar, connected: s.socketId !== null, look: { ...s.look } }));
    const games = this.game ? projectViews(this.game, seats.map((s) => s.id)) : null;
    return seats.map((seat, i) => ({
      code: this.code,
      selfId: seat.id,
      hostId: this.hostId,
      players,
      game: games ? games[i]! : null,
      endedBy: this.endedBy,
      menu: this.menu,
      revision: this.revision,
    }));
  }

  /** Reclaims the seat that `token` belongs to (keeping its name and avatar), or seats a new player when the table is still open. */
  join(name: string, token: string | undefined, avatar: Avatar = DEFAULT_AVATAR): Result<JoinOutcome> {
    if (token !== undefined) {
      const seat = this.seatByToken(token);
      if (seat) return ok({ seat, token });
    }
    if (this.game) return fail('forbidden', 'That game has already started. Rejoin from the browser tab you used before.');
    if (this.seats.length >= MAX_PLAYERS) return fail('full', `This table is full (${MAX_PLAYERS} players).`);
    const lower = name.toLowerCase();
    if (this.seats.some((s) => s.name.toLowerCase() === lower)) return fail('conflict', 'That name is already taken at this table.');
    const fresh = newToken();
    const seat: Seat = { id: newPlayerId(), name, avatar, tokenHash: hashToken(fresh), look: { yaw: 0, pitch: 0 }, socketId: null, disconnectedAt: null, acted: 0 };
    this.seats.push(seat);
    if (this.seats.length === 1) this.hostId = seat.id;
    this.revision += 1;
    return ok({ seat, token: fresh });
  }

  /** Binds a socket to a seat. Returns the socket id that was displaced, if any. */
  attach(seat: Seat, socketId: string): string | null {
    const previous = seat.socketId !== socketId ? seat.socketId : null;
    seat.socketId = socketId;
    if (seat.id === this.hostId) this.hostGraceUntil = 0;
    seat.disconnectedAt = null;
    return previous;
  }

  /** Marks the seat offline. A stale socket (already replaced) is ignored. Returns true when presence changed. */
  detach(seat: Seat, socketId: string, now: number): boolean {
    if (seat.socketId !== socketId) return false;
    seat.socketId = null;
    seat.disconnectedAt = now;
    this.migrateHost();
    return true;
  }

  /** Hands the host role to the first connected seat when the host is offline. */
  migrateHost(): void {
    const host = this.seat(this.hostId);
    if (host && (host.socketId !== null || this.hostGraceUntil)) return;
    const next = this.seats.find((s) => s.socketId !== null);
    if (next) this.hostId = next.id;
  }

  setMenu(seat: Seat, menu: Menu): Result<null> {
    if (seat.id !== this.hostId) return fail('forbidden', 'Only the host can change the menu.');
    if (this.game) return fail('conflict', 'The menu is locked once the game has started.');
    const clean: Menu = { roll: menu.roll, appetizers: [...menu.appetizers], specials: [...menu.specials], dessert: menu.dessert };
    const problem = validateMenu(clean, Math.max(MIN_PLAYERS, this.seats.length));
    if (problem) return fail('invalid', problem);
    this.menu = clean;
    this.revision += 1;
    return ok(null);
  }

  start(seat: Seat): Result<null> {
    if (seat.id !== this.hostId) return fail('forbidden', 'Only the host can start the game.');
    if (this.game) return fail('conflict', 'The game has already started.');
    if (this.seats.length < MIN_PLAYERS) return fail('conflict', `Need at least ${MIN_PLAYERS} players to start.`);
    const offline = this.seats.find((s) => s.socketId === null);
    if (offline) return fail('conflict', `${offline.name} is offline. Wait for them to come back.`);
    const problem = validateMenu(this.menu, this.seats.length);
    if (problem) return fail('invalid', problem);
    this.game = createGame(this.seating(this.seats).map((s) => ({ id: s.id, name: s.name })), this.menu);
    this.endedBy = null;
    this.revision += 1;
    this.boundary = this.revision;
    this.startedAt = this.revision;
    return ok(null);
  }

  act(seat: Seat, action: unknown, revision: number): Result<null> {
    if (!this.game) return fail('conflict', 'The game has not started.');
    if (revision > this.revision || revision < Math.max(this.boundary, seat.acted)) return fail('stale', 'The table changed. Try again.');
    const before = this.game;
    try {
      this.game = act(before, seat.id, action);
    } catch (error) {
      if (error instanceof GameRuleError) return fail('invalid', error.message);
      throw error;
    }
    this.revision += 1;
    seat.acted = this.revision;
    if (decisionContext(before) !== decisionContext(this.game)) this.boundary = this.revision;
    return ok(null);
  }

  /** Host only: next round at round end, back to the lobby after the game finished. */
  next(seat: Seat): Result<null> {
    if (seat.id !== this.hostId) return fail('forbidden', 'Only the host can continue.');
    if (!this.game) return fail('conflict', 'The game has not started.');
    if (this.game.phase === 'finished') {
      this.game = null;
    } else {
      try {
        this.game = nextRound(this.game);
      } catch (error) {
        if (error instanceof GameRuleError) return fail('conflict', error.message);
        throw error;
      }
    }
    this.revision += 1;
    this.boundary = this.revision;
    return ok(null);
  }

  /**
   * Host only: stops the game in progress (or a finished one) and seats everybody back in the lobby. Seats offline at
   * that moment get the full lobby grace from now, so a player who dropped mid-game can still come back.
   */
  end(seat: Seat, revision: number, now: number): Result<null> {
    if (seat.id !== this.hostId) return fail('forbidden', 'Only the host can end the game.');
    if (!this.game) return fail('conflict', 'The game has not started.');
    if (revision < this.startedAt || revision > this.revision) return fail('stale', 'The table changed. Try again.');
    this.endedBy = this.game.phase === 'finished' ? null : seat.id;
    this.game = null;
    for (const s of this.seats) if (s.disconnectedAt !== null) s.disconnectedAt = now;
    this.revision += 1;
    this.boundary = this.revision;
    return ok(null);
  }

  /** Lobby/finished: the seat is removed. In-game: it stays reserved for its token. */
  leave(seat: Seat, socketId: string, now: number, promised?: boolean): Result<{ seatKept: boolean }> {
    const keep = this.game !== null && this.game.phase !== 'finished';
    // Confirmed for what the table was then (a reserved seat in a game, or giving it up in the lobby), which a game
    // ending or starting since has changed: ask again.
    if (promised === true && !keep) return fail('stale', 'The game ended. Confirm Leave again to give up your seat.');
    if (promised === false && keep) return fail('stale', 'A game just started. Confirm Leave again to leave it.');
    if (keep) {
      this.detach(seat, socketId, now);
      return ok({ seatKept: true });
    }
    this.remove(seat);
    return ok({ seatKept: false });
  }

  remove(seat: Seat): void {
    this.seats.splice(this.seats.indexOf(seat), 1);
    if (this.hostId === seat.id) {
      this.hostId = '';
      this.migrateHost();
      if (!this.hostId && this.seats[0]) this.hostId = this.seats[0].id;
    }
    this.revision += 1;
  }
}

/** Changes whenever previously valid decisions stop being valid for everybody. */
const decisionContext = (game: GameState): string =>
  `${game.phase}/${game.round}/${game.turn}/${game.pending ? `${game.pending.kind}:${game.pending.playerId}` : '-'}`;

export interface RegistryLimits {
  maxRooms: number;
  /** Offline lobby seats are dropped after this long. */
  lobbyGraceMs: number;
  /** A table nobody is connected to is deleted after this long without activity. */
  abandonedMs: number;
  /** Any table without accepted requests for this long is closed. */
  idleMs: number;
}

export const DEFAULT_REGISTRY_LIMITS: RegistryLimits = {
  maxRooms: 500,
  lobbyGraceMs: 30_000,
  abandonedMs: 30 * 60_000,
  idleMs: 4 * 60 * 60_000,
};

interface SweepResult {
  /** Rooms whose roster changed and need a fresh broadcast. */
  changed: Room[];
  closed: Room[];
}

export class RoomRegistry {
  private readonly rooms = new Map<string, Room>();

  constructor(readonly limits: RegistryLimits = DEFAULT_REGISTRY_LIMITS) {}

  /** A private handoff between releases. V8 preserves seat hash Buffers and shared card references. */
  snapshot(now: number): Buffer {
    const rooms = Array.from(this.rooms.values(), ({ seating: _, ...room }) => ({
      ...room,
      hostGraceUntil: room.seats.some((seat) => seat.id === room.hostId && seat.socketId !== null)
        ? now + this.limits.lobbyGraceMs : room.hostGraceUntil,
      // Connected tables can have been talking for longer than the abandoned-table timeout.
      lastActivity: room.seats.some((seat) => seat.socketId !== null) ? now : room.lastActivity,
      seats: room.seats.map((seat) => ({ ...seat, socketId: null, disconnectedAt: seat.disconnectedAt ?? now })),
    }));
    return serialize({ version: 1, rooms });
  }

  restore(bytes: Buffer, now: number): void {
    const saved = deserialize(bytes);
    if (saved?.version !== 1 || !Array.isArray(saved.rooms)) throw new Error('Unsupported room snapshot');
    for (const data of saved.rooms) {
      const room = Object.assign(new Room(data.code, now), data);
      this.rooms.set(room.code, room);
    }
    this.sweep(now);
  }

  get size(): number {
    return this.rooms.size;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  create(now: number): Result<Room> {
    if (this.rooms.size >= this.limits.maxRooms) return fail('limit', 'The server is busy. Try again in a few minutes.');
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const code = randomCode();
      if (this.rooms.has(code)) continue;
      const room = new Room(code, now);
      this.rooms.set(code, room);
      return ok(room);
    }
    return fail('limit', 'Could not allocate a table code.');
  }

  delete(room: Room): void {
    if (this.rooms.get(room.code) === room) this.rooms.delete(room.code);
  }

  /** Deletes a room that holds no seats; returns whether it was deleted. */
  deleteIfEmpty(room: Room): boolean {
    if (room.seats.length > 0) return false;
    this.delete(room);
    return true;
  }

  sweep(now: number): SweepResult {
    const changed: Room[] = [];
    const closed: Room[] = [];
    for (const room of this.rooms.values()) {
      const previousHost = room.hostId;
      if (room.hostGraceUntil && now >= room.hostGraceUntil) {
        room.hostGraceUntil = 0;
        room.migrateHost();
      }
      const previousSize = room.seats.length;
      if (room.game === null) {
        const expired = room.seats.filter((s) => s.disconnectedAt !== null && now - s.disconnectedAt >= this.limits.lobbyGraceMs);
        for (const seat of expired) room.remove(seat);
      }
      if (previousHost !== room.hostId || previousSize !== room.seats.length) changed.push(room);
      const idle = now - room.lastActivity;
      const abandoned = room.connectedCount === 0 && idle >= this.limits.abandonedMs;
      if (room.seats.length === 0 || abandoned || idle >= this.limits.idleMs) {
        this.rooms.delete(room.code);
        closed.push(room);
      }
    }
    return { changed: changed.filter((r) => !closed.includes(r)), closed };
  }
}

function randomCode(): string {
  const size = ROOM_CODE_ALPHABET.length;
  const unbiasedLimit = 256 - (256 % size);
  let code = '';
  while (code.length < ROOM_CODE_LENGTH) {
    for (const byte of randomBytes(ROOM_CODE_LENGTH * 2)) {
      if (byte < unbiasedLimit && code.length < ROOM_CODE_LENGTH) code += ROOM_CODE_ALPHABET[byte % size];
    }
  }
  return code;
}
