import type { Menu } from '../game/catalog';
import type { GameView } from '../game/types';
import type { GameActionRequest, RoomCreateRequest, RoomJoinRequest, RoomMenuRequest, VoiceRequest, VoiceSignal } from './schemas';

export type { GameActionRequest, RoomCreateRequest, RoomJoinRequest, RoomMenuRequest, VoiceRequest, VoiceSignal };
export * from './limits';

/** Everything one seat may see about a table. Never contains tokens, other hands, or the deck. */
export interface RoomView {
  code: string;
  selfId: string;
  hostId: string;
  players: { id: string; name: string; connected: boolean }[];
  game: GameView | null;
  menu: Menu;
  /**
   * Counts roster, menu and game changes. Send it back with `game:action`. An action is rejected as `stale`
   * only when it was based on an outdated decision: the turn, round, phase or chooser moved on, or you already
   * acted since that revision. Another player's simultaneous pick does not make yours stale.
   * Presence flips (connected true/false) re-emit the view WITHOUT bumping it, so never drop a view because
   * its revision is unchanged.
   */
  revision: number;
}

export type ErrorCode =
  | 'invalid'
  | 'rate-limited'
  | 'not-found'
  | 'forbidden'
  | 'conflict'
  | 'stale'
  | 'full'
  | 'limit';

export type Ack<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string; code: ErrorCode };

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

/** Returned when a seat is created or reclaimed. `token` is the only way to reclaim the seat: keep it per tab. */
export interface Joined {
  code: string;
  selfId: string;
  token: string;
  view: RoomView;
  iceServers: IceServer[];
}

export interface Left {
  /** True when the seat stays reserved (game in progress): keep the token to come back. */
  seatKept: boolean;
}

export interface ClientToServerEvents {
  'room:create': (req: RoomCreateRequest, ack: (res: Ack<Joined>) => void) => void;
  'room:join': (req: RoomJoinRequest, ack: (res: Ack<Joined>) => void) => void;
  'room:menu': (req: RoomMenuRequest, ack: (res: Ack) => void) => void;
  'game:start': (req: Record<string, never>, ack: (res: Ack) => void) => void;
  'game:action': (req: GameActionRequest, ack: (res: Ack) => void) => void;
  'game:next': (req: Record<string, never>, ack: (res: Ack) => void) => void;
  'room:leave': (req: Record<string, never>, ack: (res: Ack<Left>) => void) => void;
  'voice:signal': (req: VoiceRequest, ack: (res: Ack) => void) => void;
}

export type ClientEventName = keyof ClientToServerEvents;

export interface ServerToClientEvents {
  'room:view': (view: RoomView) => void;
  'voice:signal': (msg: { from: string; signal: VoiceSignal }) => void;
  /** Another socket reclaimed this seat; this socket is about to be closed and must not reconnect. */
  'room:replaced': () => void;
  /** The table was removed (idle). */
  'room:closed': (reason: string) => void;
}
