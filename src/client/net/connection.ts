import { io, type Socket } from 'socket.io-client';
import type { Menu } from '../../game/catalog';
import { EMOTE_DURATION_MS } from '../../shared/emotes';
import type { Ack, Avatar, ClientToServerEvents, EmoteId, ErrorCode, IceServer, Joined, RoomView, SeatLook, ServerToClientEvents, VoiceSignal } from '../../shared/protocol';

/**
 * Client side of the table protocol. One instance per browser tab.
 *
 * ```ts
 * const table = new RoomConnection();
 * table.subscribe((state) => render(state));          // state.view is the latest RoomView
 * const code = new URLSearchParams(location.search).get('room');
 * if (!code || !(await table.resume(code))) await table.join(code, name);  // or table.create(name)
 * await table.act({ type: 'pick', cardIds: [card.id] });  // revision is attached for you
 * ```
 *
 * The identity token lives in sessionStorage under `sushi:session:<CODE>` (never in a URL). After a network
 * drop the socket reconnects and silently reclaims the same seat; `state.link` shows the connection health.
 */

/** A request the server refused (or that never got an answer). `code` is 'offline' or 'timeout' for local failures. */
export class RequestError extends Error {
  constructor(
    message: string,
    readonly code: ErrorCode | 'offline' | 'timeout',
  ) {
    super(message);
    this.name = 'RequestError';
  }
}

export type LinkStatus = 'connecting' | 'online' | 'offline';

export interface ConnectionState {
  link: LinkStatus;
  /** Latest authoritative view, or null when not seated. Render every update; do not dedupe on `revision`. */
  view: RoomView | null;
  /** STUN/TURN servers for voice, from the last join. */
  iceServers: IceServer[];
  /** True while a dropped seat is being reclaimed after a reconnect. */
  resuming: boolean;
  /** Why the seat was lost without the player asking: opened in another tab, table idle-closed, or token rejected. */
  ended: 'replaced' | 'closed' | 'lost' | null;
}

export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface ConnectionOptions {
  /** Server origin. Default: the page's own origin. */
  url?: string;
  /** Public Socket.IO endpoint when a reverse proxy mounts the API under a prefix. */
  path?: string;
  /** Where identity tokens live. Default: sessionStorage (in-memory when unavailable). */
  storage?: KeyValueStorage;
  /** Milliseconds before a request is reported as 'timeout'. */
  requestTimeoutMs?: number;
  /** First reconnect delay in ms (grows to 5s). Default 1000. */
  reconnectDelayMs?: number;
}

interface StoredSession {
  token: string;
  name: string;
}

type Listener = (state: Readonly<ConnectionState>) => void;
type SignalHandler = (from: string, signal: VoiceSignal) => void;
type LookHandler = (from: string, look: SeatLook) => void;
type EmoteHandler = (from: string, emote: EmoteId) => void;
type TableSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const SESSION_PREFIX = 'sushi:session:';
const LAST_ROOM_KEY = 'sushi:last-room';
const RESUME_ATTEMPTS = 5;
/** Longest a new connection waits for an abandoned engine to finish closing. */
const DRAIN_LIMIT_MS = 60_000;

function defaultStorage(): KeyValueStorage {
  try {
    if (typeof sessionStorage !== 'undefined') return sessionStorage;
  } catch {
    // sessionStorage can throw when storage is blocked.
  }
  const memory = new Map<string, string>();
  return { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v), removeItem: (k) => void memory.delete(k) };
}

export const normalizeCode = (code: string): string => code.toUpperCase().replace(/[\s-]/g, '');

export class RoomConnection {
  private current: ConnectionState = { link: 'connecting', view: null, iceServers: [], resuming: false, ended: null };
  private readonly socket: TableSocket;
  private readonly storage: KeyValueStorage;
  private readonly timeoutMs: number;
  private readonly listeners = new Set<Listener>();
  private readonly signalHandlers = new Set<SignalHandler>();
  private readonly lookHandlers = new Set<LookHandler>();
  private readonly emoteHandlers = new Set<EmoteHandler>();
  /** The seat this tab owns; drives automatic reclaiming after a reconnect. */
  private session: { code: string; token: string; name: string } | null = null;
  private everConnected = false;
  /** True while the server holds this seat bound to the current socket (false after a drop, until the reclaim lands). */
  private seated = false;
  private releasing: Promise<{ tokenKept: boolean }> | null = null;
  /** Counts the seats this client was told it lost, so an answer that arrives after such news is not mistaken for a live seat. */
  private ends = 0;
  /** Counts the connections this client has abandoned or lost, so a request can tell whether its connection is still the current one. */
  private epoch = 0;
  private draining: Promise<void> | null = null;
  private disposed = false;
  /** Aborts the connection wait of every create/join/resume started before the last `leave()` or `dispose()`. */
  private pending = new AbortController();
  /** Automatic reclaims in progress (a reconnect can start one while a buffered earlier one is still being answered). */
  private readonly reclaims = new Set<AbortController>();

  constructor(options: ConnectionOptions = {}) {
    this.storage = options.storage ?? defaultStorage();
    this.timeoutMs = options.requestTimeoutMs ?? 10_000;
    const socketOptions = { path: options.path ?? '/socket.io', autoConnect: false, reconnectionDelay: options.reconnectDelayMs ?? 1000, reconnectionDelayMax: 5000 };
    this.socket = options.url ? io(options.url, socketOptions) : io(socketOptions);

    this.socket.on('connect', () => {
      const reconnect = this.everConnected;
      this.everConnected = true;
      this.patch({ link: 'online' });
      if (reconnect && this.session && !this.releasing) void this.reclaim(this.session);
    });
    this.socket.on('disconnect', () => {
      this.epoch += 1;
      this.seated = false;
      this.lookInFlight = false;
      this.lookNext = null;
      this.emoteInFlight = false;
      this.emoteNext = null;
      this.patch({ link: 'offline' });
    });
    this.socket.io.on('reconnect_attempt', () => this.patch({ link: 'connecting' }));
    this.socket.on('room:view', (view) => {
      if (this.session?.code === view.code) this.patch({ view });
      // Before a join or resume is acknowledged, a view pushed in the same batch may already be newer than the
      // acknowledgement's copy (the host ended the game meanwhile): kept for adopt().
      else if (!this.session) this.unclaimedView = view;
    });
    this.socket.on('voice:signal', ({ from, signal }) => this.signalHandlers.forEach((handler) => handler(from, signal)));
    this.socket.on('seat:look', ({ from, look }) => this.lookHandlers.forEach((handler) => handler(from, look)));
    this.socket.on('seat:emote', ({ from, emote }) => this.emoteHandlers.forEach((handler) => handler(from, emote)));
    this.socket.on('room:replaced', () => this.endSession('replaced'));
    this.socket.on('room:closed', () => this.endSession('closed'));
  }

  /** This socket holds its seat: requests that need one (ending the game) can go out now, not after a reclaim. */
  get isSeated(): boolean {
    return this.seated && this.socket.connected;
  }

  /** Current state snapshot. */
  get state(): Readonly<ConnectionState> {
    return this.current;
  }

  /** Calls `listener` on every state change. Returns an unsubscribe function. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** Receives WebRTC signaling relayed from another seat of the same table. */
  onVoiceSignal(handler: SignalHandler): () => void {
    this.signalHandlers.add(handler);
    return () => void this.signalHandlers.delete(handler);
  }

  /** Receives where another seat of the table now looks. */
  onLook(handler: LookHandler): () => void {
    this.lookHandlers.add(handler);
    return () => void this.lookHandlers.delete(handler);
  }

  /** Receives a reaction emote relayed from another seat of this table. */
  onEmote(handler: EmoteHandler): () => void {
    this.emoteHandlers.add(handler);
    return () => void this.emoteHandlers.delete(handler);
  }

  private emoteNext: { emote: EmoteId; at: number } | null = null;
  private emoteInFlight = false;

  /**
   * Sends a reaction emote to every other seat at this table. One emote is in flight at a time and only the latest
   * still-fresh emote waits behind it, so high-latency links never drop a valid second emote while stalled transports
   * never queue a burst into Engine.IO's write buffer.
   */
  sendEmote(emote: EmoteId): void {
    if (!this.seated || !this.socket.connected) return;
    this.emoteNext = { emote, at: performance.now() };
    this.flushEmote();
  }

  private flushEmote(): void {
    const next = this.emoteNext;
    if (this.emoteInFlight || !next || !this.seated || !this.socket.connected) return;
    this.emoteNext = null;
    if (performance.now() - next.at > EMOTE_DURATION_MS) return;
    this.emoteInFlight = true;
    const sentOn = this.epoch;
    this.socket.emit('seat:emote', { emote: next.emote }, () => {
      if (sentOn !== this.epoch) return;
      this.emoteInFlight = false;
      this.flushEmote();
    });
  }

  /**
   * Tells the table where this seat looks. One update is in flight at a time and only the latest waits behind it, so a
   * stalled transport never bursts a backlog into the server's rate limit. Not sent while unseated (a reclaim's view
   * then shows what the table has, see main.ts).
   */
  sendLook(look: SeatLook): void {
    if (!this.seated) return;
    this.lookNext = look;
    this.flushLook();
  }

  private lookNext: SeatLook | null = null;
  private lookInFlight = false;

  private flushLook(): void {
    const look = this.lookNext;
    if (this.lookInFlight || !look || !this.seated) return;
    this.lookNext = null;
    this.lookInFlight = true;
    const sentOn = this.epoch;
    const payload = look.at === undefined ? { yaw: look.yaw, pitch: look.pitch } : { yaw: look.yaw, pitch: look.pitch, at: look.at };
    this.socket.timeout(this.timeoutMs).emit('seat:look', payload, () => {
      // An answer (or timeout) for a connection since dropped says nothing about the current one.
      if (sentOn !== this.epoch) return;
      this.lookInFlight = false;
      this.flushLook();
    });
  }

  /** The room code stored for this tab by the last join/create, for reload recovery. */
  lastRoomCode(): string | null {
    return this.storage.getItem(LAST_ROOM_KEY);
  }

  /** Opens a new table with you as host, seated as `avatar`. */
  async create(name: string, avatar?: Avatar): Promise<RoomView> {
    const { signal } = this.pending;
    await this.releaseSeat();
    await this.ready(signal);
    const ends = this.ends;
    const res = await this.send(() => this.socket.timeout(this.timeoutMs).emitWithAck('room:create', { name, avatar }), signal);
    return this.adopt(res, name, ends);
  }

  /** Joins a table by code as `avatar`. A stored token for the code is reused, so a reload reclaims the same seat (and its avatar). */
  async join(code: string, name: string, avatar?: Avatar): Promise<RoomView> {
    const normalized = normalizeCode(code);
    const { signal } = this.pending;
    await this.releaseSeat();
    await this.ready(signal);
    const token = this.readSession(normalized)?.token;
    const ends = this.ends;
    const res = await this.send(() => this.socket.timeout(this.timeoutMs).emitWithAck('room:join', { code: normalized, name, avatar, token }), signal);
    return this.adopt(res, name, ends);
  }

  /** Reclaims the seat stored for `code` (after a reload). Resolves null when there is nothing to reclaim. */
  async resume(code: string): Promise<RoomView | null> {
    const normalized = normalizeCode(code);
    const stored = this.readSession(normalized);
    if (!stored) return null;
    const { signal } = this.pending;
    await this.releaseSeat();
    await this.ready(signal);
    const ends = this.ends;
    try {
      const res = await this.send(
        () => this.socket.timeout(this.timeoutMs).emitWithAck('room:join', { code: normalized, name: stored.name, token: stored.token }),
        signal,
      );
      return this.adopt(res, stored.name, ends);
    } catch (error) {
      if (error instanceof RequestError && (error.code === 'not-found' || error.code === 'forbidden' || error.code === 'invalid')) {
        this.storage.removeItem(SESSION_PREFIX + normalized);
        return null;
      }
      throw error;
    }
  }

  /** Host only, lobby (or after a finished game). */
  async setMenu(menu: Menu): Promise<void> {
    this.settle(await this.send(() => this.socket.timeout(this.timeoutMs).emitWithAck('room:menu', { menu })));
  }

  /** Host only. */
  async start(): Promise<void> {
    this.settle(await this.send(() => this.socket.timeout(this.timeoutMs).emitWithAck('game:start', {})));
  }

  /**
   * Sends a game action (see docs/rules-result.md for payloads). `revision` defaults to the revision of the view
   * on screen; a table that moved on since then answers with `RequestError.code === 'stale'`.
   */
  async act(action: unknown, revision = this.current.view?.revision): Promise<void> {
    if (revision === undefined) throw new RequestError('You are not seated at a table.', 'invalid');
    this.settle(await this.send(() => this.socket.timeout(this.timeoutMs).emitWithAck('game:action', { action, revision })));
  }

  /** Host only: next round, or back to the lobby once the game has finished. */
  async next(): Promise<void> {
    this.settle(await this.send(() => this.socket.timeout(this.timeoutMs).emitWithAck('game:next', {})));
  }

  /** Host only: ends the game that `revision` (a view of it) belongs to and takes everyone back to the lobby. */
  async endGame(seen: { code: string; revision: number }): Promise<void> {
    // Never into the reconnect buffer: sent before the seat is reclaimed, the server would refuse it as unseated.
    if (!this.isSeated) throw new RequestError('You are offline.', 'offline');
    // A confirmation from another table (the revision alone could match a game here) never ends this one.
    if (this.session?.code !== seen.code) throw new RequestError('The table changed. Try again.', 'stale');
    const { revision } = seen;
    this.settle(await this.send(() => this.socket.timeout(this.timeoutMs).emitWithAck('game:end', { revision })));
  }

  /**
   * Leaves the table. Mid-game the seat stays reserved and the token is kept so you can come back. `keepSeat`: what the
   * player was told when confirming; if the table no longer matches it (the game ended meanwhile), the server refuses
   * the leave as `stale` and the seat stays as it was. Resolves with `tokenKept` for the session it releases: its
   * recovery token was kept, because the table reserved the seat or the outcome is unknown (offline, timed out); false
   * once the table released the seat. With no current session it resolves false and touches no saved token.
   */
  leave(keepSeat?: boolean): Promise<{ tokenKept: boolean }> {
    // Refused before anything is cancelled: a conflicting second leave must not abort a join queued after the first.
    if (this.conflictsWithLeave(keepSeat)) return Promise.reject(new RequestError('Another leave is already on its way.', 'conflict'));
    this.cancelPending();
    return this.release(keepSeat);
  }

  /** A second leave that requires something for the seat other than the leave already out (including one that required
   * nothing) is refused, not merged into it; one without a requirement joins it. */
  private conflictsWithLeave(keepSeat: boolean | undefined): boolean {
    return this.releasing !== null && keepSeat !== undefined && keepSeat !== this.releasingKeep;
  }

  /** One leave at a time: a second caller waits for the first instead of sending its own, which the server would answer as an unseated no-op. */
  private release(keepSeat?: boolean): Promise<{ tokenKept: boolean }> {
    this.abortReclaims();
    if (!this.releasing) this.releasingKeep = keepSeat;
    const releasing = (this.releasing ??= this.doRelease(keepSeat).finally(() => {
      this.releasing = null;
      this.releasingKeep = undefined;
    }));
    return releasing;
  }

  /** What the leave in progress promised for the seat (see release). */
  private releasingKeep: boolean | undefined;

  /** The latest view pushed while no seat was adopted yet (see the room:view handler and adopt()). */
  private unclaimedView: RoomView | null = null;

  /**
   * Disconnects and drops whatever Socket.IO had buffered, so a cancelled request cannot replay on the next connection.
   * Engine.IO still drains writes it already started (a polling POST in flight), so the next connection waits for the
   * old engine to close first (`ready()`): a cancelled request that lands late must not seat, or replace, the new one.
   */
  private abortReclaims(): void {
    this.reclaims.forEach((cancel) => cancel.abort());
    this.reclaims.clear();
  }

  private hangUp(): void {
    this.epoch += 1;
    this.lookInFlight = false;
    this.lookNext = null;
    this.emoteInFlight = false;
    this.emoteNext = null;
    const engine = this.socket.io.engine;
    this.socket.disconnect();
    this.socket.sendBuffer.length = 0;
    if (engine && engine.readyState !== 'closed') this.draining = new Promise<void>((resolve) => engine.once('close', () => resolve()));
  }

  /**
   * Resolves once the engine abandoned by the last `hangUp()` has closed, the request is cancelled, or DRAIN_LIMIT_MS
   * passed (a transport that never closes must not wedge the client for good).
   */
  private async drained(signal: AbortSignal): Promise<void> {
    const draining = this.draining;
    if (!draining) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abort = (): void => {};
    await Promise.race([
      draining,
      new Promise<void>((resolve) => (timer = setTimeout(resolve, DRAIN_LIMIT_MS))),
      new Promise<void>((resolve) => {
        abort = resolve;
        signal.addEventListener('abort', abort, { once: true });
      }),
    ]);
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    if (this.draining === draining) this.draining = null;
  }

  private async doRelease(keep?: boolean): Promise<{ tokenKept: boolean }> {
    const code = this.session?.code;
    const endsBefore = this.ends;
    let seatKept = true;
    // A leave can only be trusted from a socket the server has seated. Otherwise it is an unseated no-op that answers
    // `seatKept: false` for a seat the server may still hold: the socket is down (Socket.IO would buffer the leave and
    // flush it ahead of the automatic reclaim), the reclaim is still being retried, or the heartbeat deadline passed
    // while the socket still reports `connected` (the leave is buffered then too, which the changed socket id gives
    // away). Unknown outcome: keep the token and stop reconnecting.
    if (this.seated && this.socket.connected) {
      const sentOn = this.socket.id;
      try {
        const res = await this.send(() => this.socket.timeout(this.timeoutMs).emitWithAck('room:leave', keep === undefined ? {} : { keep }));
        if (!res.ok) throw new RequestError(res.error, res.code);
        seatKept = res.seatKept || this.socket.id !== sentOn;
        if (this.socket.id !== sentOn) this.hangUp();
      } catch (error) {
        if (error instanceof RequestError && error.code !== 'timeout' && error.code !== 'offline') throw error;
        this.hangUp();
      }
    } else {
      this.hangUp();
    }
    this.seated = false;
    this.emoteNext = null;
    this.abortReclaims();
    if (code && !seatKept) this.storage.removeItem(SESSION_PREFIX + code);
    this.session = null;
    if (!seatKept) this.storage.removeItem(LAST_ROOM_KEY);
    this.patch({ view: null, resuming: false, ended: null });
    // No session, no token; an unknown outcome keeps the token (and so, possibly, the seat).
    // A seat lost meanwhile (another tab reclaimed it: `room:replaced` dropped the token) keeps nothing.
    return { tokenKept: code !== undefined && seatKept && this.ends === endsBefore };
  }

  /** Sends one WebRTC signaling message to another seat. Failures are non-fatal for voice. */
  async signal(to: string, signal: VoiceSignal): Promise<void> {
    if (!this.socket.connected) return;
    this.settle(await this.send(() => this.socket.timeout(this.timeoutMs).emitWithAck('voice:signal', { to, signal })));
  }

  /** Closes the socket and drops all listeners. */
  dispose(): void {
    this.disposed = true;
    this.cancelPending();
    this.listeners.clear();
    this.signalHandlers.clear();
    this.lookHandlers.clear();
    this.emoteHandlers.clear();
    this.emoteNext = null;
    this.emoteInFlight = false;
    this.socket.removeAllListeners();
    this.socket.disconnect();
  }

  /**
   * Resolves once the socket is connected. A request's acknowledgement timeout must only start after this: a slow
   * transport start is not the server failing to answer. Socket.IO bounds each transport attempt itself (default
   * 20 s) and emits `connect_error`. After the transport first opens, reopens included, the namespace has
   * `requestTimeoutMs` to admit the socket. Those failures, a forced close of the attempt (a concurrent `leave()`
   * that times out disconnects the socket), a later `leave()` and dispose all reject as offline.
   */
  private async ready(signal: AbortSignal): Promise<void> {
    if (this.disposed || signal.aborted) throw new RequestError('You are offline.', 'offline');
    if (this.socket.connected) return;
    await this.drained(signal);
    if (this.disposed || signal.aborted) throw new RequestError('You are offline.', 'offline');
    const manager = this.socket.io;
    let admission: ReturnType<typeof setTimeout> | undefined;
    let cleanup = (): void => {};
    const settled = new Promise<void>((resolve, reject) => {
      const arm = (): void => {
        admission ??= setTimeout(offline, this.timeoutMs);
      };
      const onConnect = (): void => {
        cleanup();
        resolve();
      };
      const offline = (): void => {
        cleanup();
        reject(new RequestError('You are offline.', 'offline'));
      };
      const closed = (): void => {
        if (!this.socket.active) offline();
      };
      cleanup = () => {
        clearTimeout(admission);
        this.socket.off('connect', onConnect);
        this.socket.off('connect_error', offline);
        manager.off('open', arm);
        manager.off('close', closed);
        signal.removeEventListener('abort', offline);
      };
      this.socket.on('connect', onConnect);
      this.socket.on('connect_error', offline);
      manager.on('open', arm);
      manager.on('close', closed);
      signal.addEventListener('abort', offline, { once: true });
      if (!this.socket.active) this.socket.connect();
      if (manager.engine?.readyState === 'open') arm();
    });
    try {
      await settled;
    } catch (error) {
      if (!this.session) this.hangUp();
      throw error;
    }
  }

  private patch(change: Partial<ConnectionState>): void {
    if (this.disposed) return;
    this.current = { ...this.current, ...change };
    this.listeners.forEach((listener) => listener(this.current));
  }

  private cancelPending(): void {
    this.abortReclaims();
    this.pending.abort();
    this.pending = new AbortController();
  }

  /** `cancelled` is the signal of a create/join/resume: a leave or dispose after it started must stop the emit. */
  private async send<T extends object>(emit: () => Promise<Ack<T>>, cancelled?: AbortSignal): Promise<Ack<T>> {
    if (this.disposed || cancelled?.aborted) throw new RequestError('You are offline.', 'offline');
    const epoch = this.epoch;
    try {
      return await emit();
    } catch {
      const connected = this.socket.connected;
      // The late timeout of a request that was cancelled, or sent on a connection since abandoned or lost, says
      // nothing about the connection attempt that replaced it. A live seat-establishing request (create, join,
      // resume: it carries a cancellation signal) is the exception: the server may have seated the socket it
      // finally reached, so the unknown outcome must always reset the connection.
      if (!this.session && !cancelled?.aborted && (cancelled !== undefined || this.epoch === epoch)) this.hangUp();
      throw new RequestError(connected ? 'The server did not answer in time.' : 'You are offline.', connected ? 'timeout' : 'offline');
    }
  }

  private settle(res: Ack): void {
    if (!res.ok) throw new RequestError(res.error, res.code);
  }

  /** `endsBefore`: the `ends` count when the request went out; if a seat was lost since, this answer is stale news. */
  private adopt(res: Ack<Joined>, name: string, endsBefore = this.ends): RoomView {
    if (!res.ok) throw new RequestError(res.error, res.code);
    if (this.ends !== endsBefore) throw new RequestError('This seat was taken over by another tab.', 'conflict');
    this.seated = true;
    this.session = { code: res.code, token: res.token, name };
    this.storage.setItem(SESSION_PREFIX + res.code, JSON.stringify({ token: res.token, name } satisfies StoredSession));
    this.storage.setItem(LAST_ROOM_KEY, res.code);
    // A newer view of this same seat already pushed (it raced the acknowledgement, e.g. the host ended the game
    // meanwhile) is kept: the acknowledgement's copy is older.
    const newer = (v: RoomView | null): v is RoomView => v !== null && v.code === res.view.code && v.selfId === res.view.selfId && v.revision > res.view.revision;
    const pushed = this.unclaimedView;
    this.unclaimedView = null;
    const view = newer(this.current.view) ? this.current.view : newer(pushed) ? pushed : res.view;
    this.patch({ view, iceServers: res.iceServers, ended: null, resuming: false });
    return view;
  }

  private readSession(code: string): StoredSession | null {
    const raw = this.storage.getItem(SESSION_PREFIX + code);
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null && 'token' in parsed && 'name' in parsed && typeof parsed.token === 'string' && typeof parsed.name === 'string') {
        return { token: parsed.token, name: parsed.name };
      }
    } catch {
      // fall through: corrupt entries are discarded
    }
    this.storage.removeItem(SESSION_PREFIX + code);
    return null;
  }

  /** Create/join/resume while still seated elsewhere: leave that table first (a started game keeps the seat reserved). */
  private async releaseSeat(): Promise<void> {
    if (this.session) await this.release();
  }

  private endSession(reason: 'replaced' | 'closed' | 'lost'): void {
    this.ends += 1;
    if (this.session) {
      this.storage.removeItem(SESSION_PREFIX + this.session.code);
      if (this.storage.getItem(LAST_ROOM_KEY) === this.session.code) this.storage.removeItem(LAST_ROOM_KEY);
    }
    this.session = null;
    this.seated = false;
    this.emoteNext = null;
    this.patch({ view: null, resuming: false, ended: reason });
  }

  /** After a socket reconnect: reclaim the same seat with the stored token. */
  private async reclaim(session: { code: string; token: string; name: string }): Promise<void> {
    const cancel = new AbortController();
    const { signal } = cancel;
    this.reclaims.add(cancel);
    this.patch({ resuming: true });
    let unanswered = false;
    try {
      for (let attempt = 1; attempt <= RESUME_ATTEMPTS; attempt += 1) {
        if (this.session !== session || this.disposed || signal.aborted) return;
        try {
          const res = await this.send(
            () => this.socket.timeout(this.timeoutMs).emitWithAck('room:join', { code: session.code, name: session.name, token: session.token }),
            signal,
          );
          if (this.session !== session || signal.aborted) return;
          if (res.ok) {
            this.adopt(res, session.name);
            return;
          }
          if (res.code !== 'rate-limited') {
            // The answer may come from a seat the server gave this socket after the request we gave up on: drop the connection.
            this.endSession('lost');
            return this.hangUp();
          }
        } catch (error) {
          if (signal.aborted) return;
          if (!(error instanceof RequestError) || !this.socket.connected) return;
          unanswered = true;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
      }
      // Some attempts got no answer, so the server may have seated this socket in a seat whose token we never received:
      // start over on a fresh connection, which reclaims again.
      if (unanswered && this.session === session && !signal.aborted) {
        this.hangUp();
        await this.drained(signal);
        if (this.session === session && !signal.aborted && !this.disposed) this.socket.connect();
      }
    } finally {
      this.reclaims.delete(cancel);
      if (!signal.aborted && this.reclaims.size === 0) this.patch({ resuming: false });
    }
  }
}
