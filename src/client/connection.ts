import { io, type Socket } from 'socket.io-client';
import type { Menu } from '../game/catalog';
import type { Ack, ClientToServerEvents, ErrorCode, IceServer, Joined, RoomView, ServerToClientEvents, VoiceSignal } from '../shared/protocol';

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
type TableSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const SESSION_PREFIX = 'sushi:session:';
const LAST_ROOM_KEY = 'sushi:last-room';
const RESUME_ATTEMPTS = 5;

function defaultStorage(): KeyValueStorage {
  try {
    if (typeof sessionStorage !== 'undefined') return sessionStorage;
  } catch {
    // sessionStorage can throw when storage is blocked.
  }
  const memory = new Map<string, string>();
  return { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v), removeItem: (k) => void memory.delete(k) };
}

const normalizeCode = (code: string): string => code.toUpperCase().replace(/[\s-]/g, '');

export class RoomConnection {
  private current: ConnectionState = { link: 'connecting', view: null, iceServers: [], resuming: false, ended: null };
  private readonly socket: TableSocket;
  private readonly storage: KeyValueStorage;
  private readonly timeoutMs: number;
  private readonly listeners = new Set<Listener>();
  private readonly signalHandlers = new Set<SignalHandler>();
  /** The seat this tab owns; drives automatic reclaiming after a reconnect. */
  private session: { code: string; token: string; name: string } | null = null;
  private everConnected = false;
  private disposed = false;
  /** Aborts the connection wait of every create/join/resume started before the last `leave()` or `dispose()`. */
  private pending = new AbortController();

  constructor(options: ConnectionOptions = {}) {
    this.storage = options.storage ?? defaultStorage();
    this.timeoutMs = options.requestTimeoutMs ?? 10_000;
    const socketOptions = { autoConnect: false, reconnectionDelay: options.reconnectDelayMs ?? 1000, reconnectionDelayMax: 5000 };
    this.socket = options.url ? io(options.url, socketOptions) : io(socketOptions);

    this.socket.on('connect', () => {
      const reconnect = this.everConnected;
      this.everConnected = true;
      this.patch({ link: 'online' });
      if (reconnect && this.session) void this.reclaim(this.session);
    });
    this.socket.on('disconnect', () => this.patch({ link: 'offline' }));
    this.socket.io.on('reconnect_attempt', () => this.patch({ link: 'connecting' }));
    this.socket.on('room:view', (view) => {
      if (this.session?.code === view.code) this.patch({ view });
    });
    this.socket.on('voice:signal', ({ from, signal }) => this.signalHandlers.forEach((handler) => handler(from, signal)));
    this.socket.on('room:replaced', () => this.endSession('replaced'));
    this.socket.on('room:closed', () => this.endSession('closed'));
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

  /** The room code stored for this tab by the last join/create, for reload recovery. */
  lastRoomCode(): string | null {
    return this.storage.getItem(LAST_ROOM_KEY);
  }

  /** Opens a new table with you as host. */
  async create(name: string): Promise<RoomView> {
    const { signal } = this.pending;
    await this.releaseSeat();
    await this.ready(signal);
    const res = await this.send(() => this.socket.timeout(this.timeoutMs).emitWithAck('room:create', { name }), signal);
    return this.adopt(res, name);
  }

  /** Joins a table by code. A stored token for the code is reused, so a reload reclaims the same seat. */
  async join(code: string, name: string): Promise<RoomView> {
    const normalized = normalizeCode(code);
    const { signal } = this.pending;
    await this.releaseSeat();
    await this.ready(signal);
    const token = this.readSession(normalized)?.token;
    const res = await this.send(() => this.socket.timeout(this.timeoutMs).emitWithAck('room:join', { code: normalized, name, token }), signal);
    return this.adopt(res, name);
  }

  /** Reclaims the seat stored for `code` (after a reload). Resolves null when there is nothing to reclaim. */
  async resume(code: string): Promise<RoomView | null> {
    const normalized = normalizeCode(code);
    const stored = this.readSession(normalized);
    if (!stored) return null;
    const { signal } = this.pending;
    await this.releaseSeat();
    await this.ready(signal);
    try {
      const res = await this.send(
        () => this.socket.timeout(this.timeoutMs).emitWithAck('room:join', { code: normalized, name: stored.name, token: stored.token }),
        signal,
      );
      return this.adopt(res, stored.name);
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

  /** Leaves the table. Mid-game the seat stays reserved and the token is kept so you can come back. */
  leave(): Promise<void> {
    this.cancelPending();
    return this.release();
  }

  private async release(): Promise<void> {
    const code = this.session?.code;
    let seatKept = false;
    try {
      const res = await this.send(() => this.socket.timeout(this.timeoutMs).emitWithAck('room:leave', {}));
      if (!res.ok) throw new RequestError(res.error, res.code);
      seatKept = res.seatKept;
    } catch (error) {
      if (error instanceof RequestError && error.code !== 'timeout' && error.code !== 'offline') throw error;
      this.socket.disconnect();
      seatKept = true;
    }
    if (code && !seatKept) this.storage.removeItem(SESSION_PREFIX + code);
    this.session = null;
    if (!seatKept) this.storage.removeItem(LAST_ROOM_KEY);
    this.patch({ view: null, resuming: false, ended: null });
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
      if (!this.session) this.socket.disconnect();
      throw error;
    }
  }

  private patch(change: Partial<ConnectionState>): void {
    if (this.disposed) return;
    this.current = { ...this.current, ...change };
    this.listeners.forEach((listener) => listener(this.current));
  }

  private cancelPending(): void {
    this.pending.abort();
    this.pending = new AbortController();
  }

  /** `cancelled` is the signal of a create/join/resume: a leave or dispose after it started must stop the emit. */
  private async send<T extends object>(emit: () => Promise<Ack<T>>, cancelled?: AbortSignal): Promise<Ack<T>> {
    if (this.disposed || cancelled?.aborted) throw new RequestError('You are offline.', 'offline');
    try {
      return await emit();
    } catch {
      const connected = this.socket.connected;
      if (!this.session) this.socket.disconnect();
      throw new RequestError(connected ? 'The server did not answer in time.' : 'You are offline.', connected ? 'timeout' : 'offline');
    }
  }

  private settle(res: Ack): void {
    if (!res.ok) throw new RequestError(res.error, res.code);
  }

  private adopt(res: Ack<Joined>, name: string): RoomView {
    if (!res.ok) throw new RequestError(res.error, res.code);
    this.session = { code: res.code, token: res.token, name };
    this.storage.setItem(SESSION_PREFIX + res.code, JSON.stringify({ token: res.token, name } satisfies StoredSession));
    this.storage.setItem(LAST_ROOM_KEY, res.code);
    this.patch({ view: res.view, iceServers: res.iceServers, ended: null, resuming: false });
    return res.view;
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
    if (this.session) {
      this.storage.removeItem(SESSION_PREFIX + this.session.code);
      if (this.storage.getItem(LAST_ROOM_KEY) === this.session.code) this.storage.removeItem(LAST_ROOM_KEY);
    }
    this.session = null;
    this.patch({ view: null, resuming: false, ended: reason });
  }

  /** After a socket reconnect: reclaim the same seat with the stored token. */
  private async reclaim(session: { code: string; token: string; name: string }): Promise<void> {
    this.patch({ resuming: true });
    for (let attempt = 1; attempt <= RESUME_ATTEMPTS; attempt += 1) {
      if (this.session !== session || this.disposed) return;
      try {
        const res = await this.send(() =>
          this.socket.timeout(this.timeoutMs).emitWithAck('room:join', { code: session.code, name: session.name, token: session.token }),
        );
        if (this.session !== session) return;
        if (res.ok) {
          this.patch({ view: res.view, iceServers: res.iceServers, resuming: false });
          return;
        }
        if (res.code !== 'rate-limited') return this.endSession('lost');
      } catch (error) {
        if (!(error instanceof RequestError) || !this.socket.connected) return this.patch({ resuming: false });
      }
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
    this.patch({ resuming: false });
  }
}
