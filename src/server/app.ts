import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import sirv from 'sirv';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import type { ViteDevServer } from 'vite';
import { MAX_MESSAGE_BYTES } from '../shared/limits';
import type { Ack, ClientEventName, ErrorCode, Joined, Left, ServerToClientEvents } from '../shared/protocol';
import {
  emptySchema,
  gameEndSchema,
  roomLeaveSchema,
  gameActionSchema,
  roomCreateSchema,
  roomJoinSchema,
  roomMenuSchema,
  seatEmoteSchema,
  seatLookSchema,
  voiceRequestSchema,
} from '../shared/schemas';
import { iceConfigFromEnv, iceServersFor, type IceConfig } from './ice';
import { DEFAULT_REGISTRY_LIMITS, RoomRegistry, type RegistryLimits, type Result, type Room, type Seat } from './rooms';
import { preEncoding, stringifyShared } from './shared-json';

export interface BucketSpec {
  capacity: number;
  perSecond: number;
}

export interface RateLimits {
  /** Per socket, every request except voice. */
  events: BucketSpec;
  /** Per socket, voice signaling (ICE candidates arrive in bursts). */
  voice: BucketSpec;
  /** Per socket, look updates (the client sends at most about ten a second while its view turns). */
  look: BucketSpec;
  /** Per socket, reaction emotes (allows playful bursts while stopping floods). */
  emote: BucketSpec;
  /** Per client address, table creation. */
  create: BucketSpec;
  /** Per client address, failed joins (table code guessing). */
  joinFailure: BucketSpec;
  /** A socket that is rate limited this many times is disconnected. */
  maxViolations: number;
  maxConnections: number;
  maxConnectionsPerIp: number;
}

export const DEFAULT_RATE_LIMITS: RateLimits = {
  events: { capacity: 40, perSecond: 20 },
  voice: { capacity: 200, perSecond: 100 },
  look: { capacity: 30, perSecond: 15 },
  emote: { capacity: 8, perSecond: 2.5 },
  create: { capacity: 5, perSecond: 1 / 12 },
  joinFailure: { capacity: 20, perSecond: 1 / 3 },
  maxViolations: 200,
  maxConnections: 2000,
  maxConnectionsPerIp: 40,
};

export interface ServerOptions {
  /** `api`: sockets and /healthz only. `production`: also serves `dist/`. `dev`: also serves Vite middleware. */
  mode?: 'api' | 'production' | 'dev';
  /** Project root holding `dist/` and the Vite config. */
  root?: string;
  releaseSha?: string;
  /** Private, one-use handoff file outside the served directory, for managed restarts. */
  restartFile?: string;
  /** Extra browser origins allowed to open a socket. Same-origin is always allowed. */
  allowedOrigins?: string[];
  registry?: Partial<RegistryLimits>;
  rate?: Partial<RateLimits>;
  ice?: IceConfig;
  /** How often idle tables and offline lobby seats are swept. */
  sweepMs?: number;
  log?: (message: string) => void;
}

export interface SushiServer {
  readonly registry: RoomRegistry;
  listen(port: number, host: string): Promise<{ port: number; host: string; url: string }>;
  close(): Promise<void>;
}

class TokenBucket {
  private tokens: number;
  private last: number;
  constructor(
    private readonly spec: BucketSpec,
    now: number,
  ) {
    this.tokens = spec.capacity;
    this.last = now;
  }
  private refill(now: number): number {
    this.tokens = Math.min(this.spec.capacity, this.tokens + ((now - this.last) / 1000) * this.spec.perSecond);
    this.last = now;
    return this.tokens;
  }
  canTake(now: number): boolean {
    return this.refill(now) >= 1;
  }
  take(now: number): boolean {
    if (!this.canTake(now)) return false;
    this.tokens -= 1;
    return true;
  }
  isFull(now: number): boolean {
    return this.refill(now) >= this.spec.capacity;
  }
}

/** Server-side listener shape: every payload is `unknown` until a schema parses it. */
type UntrustedListeners = Record<ClientEventName, (raw: unknown, ack?: unknown) => void>;

interface SocketData {
  code?: string;
  playerId?: string;
  events: TokenBucket;
  voice: TokenBucket;
  look: TokenBucket;
  emote: TokenBucket;
  violations: number;
}

type GameSocket = Socket<UntrustedListeners, ServerToClientEvents, Record<string, never>, SocketData>;

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** Only a loopback peer (the local reverse proxy) is trusted to name the real client. */
export function clientIp(remote: string | undefined, headers: IncomingMessage['headers']): string {
  const address = remote ?? 'unknown';
  if (!LOOPBACK.has(address)) return address;
  const forwarded = headers['x-forwarded-for'];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim();
  return first ? first.slice(0, 64) : address;
}

const failure = (code: ErrorCode, error: string): { ok: false; error: string; code: ErrorCode } => ({ ok: false, error, code });

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
};

/**
 * The precompressed encodings a request accepts, by its Accept-Encoding qualities ("br;q=0" refuses brotli, "*" covers
 * the unlisted). sirv only looks for the names, so the header it sees is rewritten to these.
 */
function acceptedEncodings(header: string | undefined): ('br' | 'gzip')[] {
  const q = new Map<string, number>();
  for (const part of (header ?? '').split(',')) {
    const [name, ...params] = part.trim().toLowerCase().split(';');
    if (!name) continue;
    const quality = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    const value = quality === undefined ? 1 : Number(quality.slice(2));
    q.set(name, Number.isFinite(value) ? value : 0);
  }
  return (['br', 'gzip'] as const).filter((name) => (q.get(name) ?? q.get('*') ?? 0) > 0);
}

/** Vite's content-hashed bundles (`/assets/index-aTb2F8xl.js`); files copied from public/ (`/assets/textures/...`) keep their names. */
const HASHED_ASSET = /^\/assets\/[^/]+-[\w-]{8}\.(?:js|css)$/;

const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: data:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss: blob: data:",
  "worker-src 'self' blob:",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function createSushiServer(options: ServerOptions = {}): SushiServer {
  const mode = options.mode ?? 'api';
  const root = options.root ?? process.cwd();
  const log = options.log ?? (() => undefined);
  const rate: RateLimits = { ...DEFAULT_RATE_LIMITS, ...options.rate };
  const registry = new RoomRegistry({ ...DEFAULT_REGISTRY_LIMITS, ...options.registry });
  const restartFile = options.restartFile;
  if (restartFile && existsSync(restartFile)) registry.restore(readFileSync(restartFile), Date.now());
  const ice = options.ice ?? iceConfigFromEnv(process.env);
  const allowedOrigins = new Set(options.allowedOrigins ?? []);

  let vite: ViteDevServer | null = null;
  const distDir = join(root, 'dist');
  const staticHandler =
    mode === 'production' && existsSync(distDir)
      ? sirv(distDir, {
          single: true,
          etag: true,
          // Serves the .br/.gz siblings written at build time (precompress.ts) to browsers that accept them.
          brotli: true,
          gzip: true,
          // Only Vite's content-hashed output can be cached for good; every other name survives a deploy with new bytes.
          setHeaders: (res, pathname) => res.setHeader('Cache-Control', HASHED_ASSET.test(pathname) ? 'public, max-age=31536000, immutable' : 'no-cache'),
        })
      : null;

  const httpServer = createServer((req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    if (mode === 'production') res.setHeader('Content-Security-Policy', PRODUCTION_CSP);
    if (req.url === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, releaseSha: options.releaseSha }));
      return;
    }
    if (mode === 'dev' && vite) {
      vite.middlewares(req, res, () => notFound(res));
    } else if (staticHandler) {
      const encodings = acceptedEncodings(req.headers['accept-encoding']);
      if (encodings.length > 0) req.headers['accept-encoding'] = encodings.join(', ');
      else delete req.headers['accept-encoding'];
      staticHandler(req, res, () => notFound(res));
    } else if (mode === 'production') {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('The client is not built yet. Run `pnpm build` first.');
    } else {
      notFound(res);
    }
  });

  const connectionsPerIp = new Map<string, number>();
  const createBuckets = new Map<string, TokenBucket>();
  const joinFailureBuckets = new Map<string, TokenBucket>();

  const io = new Server<UntrustedListeners, ServerToClientEvents, Record<string, never>, SocketData>(httpServer, {
    serveClient: false,
    maxHttpBufferSize: MAX_MESSAGE_BYTES,
    cors: allowedOrigins.size > 0 ? { origin: [...allowedOrigins] } : undefined,
    pingInterval: 20_000,
    pingTimeout: 20_000,
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      const sameOrigin = origin === undefined || originHost(origin) === req.headers.host || allowedOrigins.has(origin);
      callback(null, sameOrigin && io.engine.clientsCount < rate.maxConnections);
    },
  });

  const bucketFor = (map: Map<string, TokenBucket>, spec: BucketSpec, ip: string, now: number): TokenBucket => {
    let bucket = map.get(ip);
    if (!bucket) {
      bucket = new TokenBucket(spec, now);
      map.set(ip, bucket);
    }
    return bucket;
  };

  const socketById = (id: string): GameSocket | undefined => io.sockets.sockets.get(id) as GameSocket | undefined;

  const preEncode = preEncoding(io.encoder);

  /** Sends every connected seat its view. `except` skips a socket whose acknowledgement already carries its view. */
  const publish = (room: Room, except?: string): void => {
    const seats = room.seats.filter((seat) => seat.socketId !== null && seat.socketId !== except);
    const views = room.viewsFor(seats);
    const texts = stringifyShared(views);
    seats.forEach((seat, i) => {
      preEncode(views[i]!, texts[i]!);
      socketById(seat.socketId!)?.emit('room:view', views[i]!);
    });
  };

  /** The room and seat this socket currently owns, or null if it is not (or no longer) seated. */
  const seatOf = (socket: GameSocket): { room: Room; seat: Seat } | null => {
    const { code, playerId } = socket.data;
    if (!code || !playerId) return null;
    const room = registry.get(code);
    const seat = room?.seat(playerId);
    return room && seat && seat.socketId === socket.id ? { room, seat } : null;
  };

  const bind = (socket: GameSocket, room: Room, seat: Seat): void => {
    const displaced = room.attach(seat, socket.id);
    socket.data.code = room.code;
    socket.data.playerId = seat.id;
    if (displaced) {
      const old = socketById(displaced);
      if (old) {
        old.data.code = undefined;
        old.data.playerId = undefined;
        old.emit('room:replaced');
        old.disconnect(true);
      }
    }
  };

  const joined = (room: Room, seat: Seat, token: string): Joined => ({
    code: room.code,
    selfId: seat.id,
    token,
    view: room.viewFor(seat),
    iceServers: iceServersFor(ice, Date.now(), seat.id),
  });

  const ok = <T extends object>(value: T): Result<T> => ({ ok: true, value });
  const done = ok({});

  /**
   * Registers one request type: rate limit, schema parse, run, acknowledge. Handlers are synchronous so a
   * request is applied atomically; nothing awaits between the revision check and the state change.
   */
  function handle<S extends z.ZodType, T extends object>(
    socket: GameSocket,
    event: ClientEventName,
    schema: S,
    run: (req: z.output<S>, now: number) => Result<T>,
  ): void {
    socket.on(event, (raw, ack) => {
      const reply = (res: Ack<T>): void => {
        if (typeof ack === 'function') ack(res);
      };
      const now = Date.now();
      const bucket =
        event === 'voice:signal'
          ? socket.data.voice
          : event === 'seat:look'
            ? socket.data.look
            : event === 'seat:emote'
              ? socket.data.emote
              : socket.data.events;
      if (!bucket.take(now)) {
        socket.data.violations += 1;
        if (socket.data.violations >= rate.maxViolations) socket.disconnect(true);
        reply(failure('rate-limited', 'Too many requests. Slow down.'));
        return;
      }
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        reply(failure('invalid', parsed.error.issues[0]?.message ?? 'Invalid request.'));
        return;
      }
      let result: Result<T>;
      try {
        result = run(parsed.data, now);
      } catch (error) {
        log(`internal error in ${event}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
        reply(failure('invalid', 'Something went wrong on the server.'));
        return;
      }
      if (!result.ok) {
        if (result.code === 'stale') {
          const owned = seatOf(socket);
          if (owned) socket.emit('room:view', owned.room.viewFor(owned.seat));
        }
        reply(failure(result.code, result.error));
        return;
      }
      reply({ ok: true, ...result.value });
    });
  }

  io.on('connection', (rawSocket) => {
    const socket = rawSocket as GameSocket;
    const now = Date.now();
    const ip = clientIp(socket.handshake.address, socket.request.headers);
    const count = (connectionsPerIp.get(ip) ?? 0) + 1;
    connectionsPerIp.set(ip, count);
    socket.data.events = new TokenBucket(rate.events, now);
    socket.data.voice = new TokenBucket(rate.voice, now);
    socket.data.look = new TokenBucket(rate.look, now);
    socket.data.emote = new TokenBucket(rate.emote, now);
    socket.data.violations = 0;

    socket.on('disconnect', () => {
      const remaining = (connectionsPerIp.get(ip) ?? 1) - 1;
      if (remaining <= 0) connectionsPerIp.delete(ip);
      else connectionsPerIp.set(ip, remaining);
      const owned = seatOf(socket);
      if (owned && owned.room.detach(owned.seat, socket.id, Date.now())) publish(owned.room);
    });
    if (count > rate.maxConnectionsPerIp) {
      socket.disconnect(true);
      return;
    }

    handle(socket, 'room:create', roomCreateSchema, (req, at) => {
      if (seatOf(socket)) return failure('conflict', 'Leave your current table first.');
      if (!bucketFor(createBuckets, rate.create, ip, at).take(at)) return failure('rate-limited', 'You are creating tables too quickly.');
      const created = registry.create(at);
      if (!created.ok) return created;
      const room = created.value;
      const seated = room.join(req.name, undefined, req.avatar);
      if (!seated.ok) {
        registry.delete(room);
        return seated;
      }
      bind(socket, room, seated.value.seat);
      publish(room, socket.id);
      return ok(joined(room, seated.value.seat, seated.value.token));
    });

    handle(socket, 'room:join', roomJoinSchema, (req, at) => {
      const failures = bucketFor(joinFailureBuckets, rate.joinFailure, ip, at);
      if (!failures.canTake(at)) return failure('rate-limited', 'Too many failed attempts. Wait a moment.');
      const room = registry.get(req.code);
      if (!room) {
        failures.take(at);
        return failure('not-found', 'No table with that code.');
      }
      const current = seatOf(socket);
      if (current && (current.room !== room || req.token === undefined || room.seatByToken(req.token) !== current.seat)) {
        return failure('conflict', 'Leave your current table first.');
      }
      const outcome = room.join(req.name, req.token, req.avatar);
      if (!outcome.ok) {
        if (outcome.code === 'forbidden') failures.take(at);
        return outcome;
      }
      const { seat, token } = outcome.value;
      bind(socket, room, seat);
      room.touch(at);
      room.migrateHost();
      publish(room, socket.id);
      return ok(joined(room, seat, token));
    });

    handle(socket, 'room:menu', roomMenuSchema, (req, at) => {
      const owned = seatOf(socket);
      if (!owned) return notSeated();
      const result = owned.room.setMenu(owned.seat, req.menu);
      if (!result.ok) return result;
      owned.room.touch(at);
      publish(owned.room);
      return done;
    });

    handle(socket, 'game:start', emptySchema, (_req, at) => {
      const owned = seatOf(socket);
      if (!owned) return notSeated();
      const result = owned.room.start(owned.seat);
      if (!result.ok) return result;
      owned.room.touch(at);
      publish(owned.room);
      return done;
    });

    handle(socket, 'game:action', gameActionSchema, (req, at) => {
      const owned = seatOf(socket);
      if (!owned) return notSeated();
      const result = owned.room.act(owned.seat, req.action, req.revision);
      if (!result.ok) return result;
      owned.room.touch(at);
      publish(owned.room);
      return done;
    });

    handle(socket, 'game:next', emptySchema, (_req, at) => {
      const owned = seatOf(socket);
      if (!owned) return notSeated();
      const result = owned.room.next(owned.seat);
      if (!result.ok) return result;
      owned.room.touch(at);
      publish(owned.room);
      return done;
    });

    handle(socket, 'game:end', gameEndSchema, (req, at) => {
      const owned = seatOf(socket);
      if (!owned) return notSeated();
      const result = owned.room.end(owned.seat, req.revision, at);
      if (!result.ok) return result;
      owned.room.touch(at);
      publish(owned.room);
      return done;
    });

    handle(socket, 'room:leave', roomLeaveSchema, (req, at): Result<Left> => {
      const owned = seatOf(socket);
      if (!owned) return ok({ seatKept: false });
      const left = owned.room.leave(owned.seat, socket.id, at, req.keep);
      if (!left.ok) return left;
      const outcome = left.value;
      socket.data.code = undefined;
      socket.data.playerId = undefined;
      owned.room.touch(at);
      if (!registry.deleteIfEmpty(owned.room)) publish(owned.room);
      return ok(outcome);
    });

    handle(socket, 'voice:signal', voiceRequestSchema, (req) => {
      const owned = seatOf(socket);
      if (!owned) return notSeated();
      const target = owned.room.seat(req.to);
      if (!target || target.id === owned.seat.id || target.socketId === null) return failure('not-found', 'That player is not connected.');
      socketById(target.socketId)?.emit('voice:signal', { from: owned.seat.id, signal: req.signal });
      return done;
    });

    // Not table activity: a table where people only look around still closes when idle.
    handle(socket, 'seat:look', seatLookSchema, (req) => {
      const owned = seatOf(socket);
      if (!owned) return notSeated();
      // `at` names another seat of this table, or nothing.
      const at = req.at !== undefined && req.at !== owned.seat.id && owned.room.seat(req.at) ? req.at : undefined;
      owned.seat.look = at === undefined ? { yaw: req.yaw, pitch: req.pitch } : { yaw: req.yaw, pitch: req.pitch, at };
      for (const seat of owned.room.seats) {
        if (seat !== owned.seat && seat.socketId !== null) socketById(seat.socketId)?.emit('seat:look', { from: owned.seat.id, look: owned.seat.look });
      }
      return done;
    });

    // Not table activity: a table where people only spam emotes still closes when idle.
    handle(socket, 'seat:emote', seatEmoteSchema, (req) => {
      const owned = seatOf(socket);
      if (!owned) return notSeated();
      for (const seat of owned.room.seats) {
        if (seat !== owned.seat && seat.socketId !== null) socketById(seat.socketId)?.emit('seat:emote', { from: owned.seat.id, emote: req.emote });
      }
      return done;
    });
  });

  const sweeper = setInterval(() => {
    const { changed, closed } = registry.sweep(Date.now());
    for (const room of closed) {
      for (const seat of room.seats) {
        if (seat.socketId === null) continue;
        const socket = socketById(seat.socketId);
        socket?.emit('room:closed', 'This table was closed after being idle.');
        if (socket) {
          socket.data.code = undefined;
          socket.data.playerId = undefined;
        }
      }
    }
    for (const room of changed) publish(room);
    prune(createBuckets);
    prune(joinFailureBuckets);
  }, options.sweepMs ?? 5000);
  sweeper.unref();

  function prune(map: Map<string, TokenBucket>): void {
    const now = Date.now();
    for (const [ip, bucket] of map) {
      if (bucket.isFull(now)) map.delete(ip);
    }
  }

  return {
    registry,
    async listen(port, host) {
      if (mode === 'dev') {
        const { createServer: createVite } = await import('vite');
        vite = await createVite({
          root,
          appType: 'spa',
          server: { middlewareMode: true, hmr: { server: httpServer }, allowedHosts: true },
        });
      }
      await new Promise<void>((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(port, host, () => {
          httpServer.off('error', reject);
          resolve();
        });
      });
      if (restartFile && existsSync(restartFile)) unlinkSync(restartFile);
      const address = httpServer.address() as AddressInfo;
      const shown = address.address === '::' || address.address === '0.0.0.0' ? 'localhost' : address.address;
      return { port: address.port, host: address.address, url: `http://${shown.includes(':') ? `[${shown}]` : shown}:${address.port}` };
    },
    async close() {
      if (restartFile && httpServer.listening && registry.size > 0) {
        writeFileSync(restartFile + '.next', registry.snapshot(Date.now()), { mode: 0o600 });
        renameSync(restartFile + '.next', restartFile);
      }
      clearInterval(sweeper);
      // A server-side disconnect disables automatic reconnect. A release only closes the transport.
      if (!restartFile) io.disconnectSockets(true);
      await vite?.close();
      await new Promise<void>((resolve) => {
        void io.close(() => resolve());
      });
    },
  };
}

const notSeated = () => failure('not-found', 'You are not seated at a table.');

function notFound(res: ServerResponse): void {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
}

function originHost(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}
