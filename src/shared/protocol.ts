import type { Menu } from '../game/catalog';
import type { GameView } from '../game/types';
import type { Avatar, SeatLook } from './avatars';
import type { EmoteId } from './emotes';
import type { GameActionRequest, GameEndRequest, RoomCreateRequest, RoomLeaveRequest, RoomJoinRequest, RoomMenuRequest, SeatEmoteRequest, SeatLookRequest, VoiceRequest, VoiceSignal } from './schemas';

export type { GameActionRequest, GameEndRequest, RoomCreateRequest, RoomLeaveRequest, RoomJoinRequest, RoomMenuRequest, SeatEmoteRequest, SeatLookRequest, VoiceRequest, VoiceSignal };
export * from './avatars';
export * from './emotes';
export * from './limits';

/** Everything one seat may see about a table. Never contains tokens, other hands, or the deck. */
export interface RoomView {
  code: string;
  selfId: string;
  hostId: string;
  /** `look`: where the seat last looked (see `seat:look` for live updates between views). */
  players: { id: string; name: string; avatar: Avatar; connected: boolean; look: SeatLook }[];
  game: GameView | null;
  /** In the lobby: the host seat that ended the last game before it finished (null after a finished game or none). */
  endedBy: string | null;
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
  /** Host only: ends the game now and takes the table back to the lobby. `revision` is from a view of that game. */
  'game:end': (req: GameEndRequest, ack: (res: Ack) => void) => void;
  'room:leave': (req: RoomLeaveRequest, ack: (res: Ack<Left>) => void) => void;
  'voice:signal': (req: VoiceRequest, ack: (res: Ack) => void) => void;
  /** Where this seat looks now. The client keeps one in flight (waits for the ack) and sends only the latest. */
  'seat:look': (req: SeatLookRequest, ack: (res: Ack) => void) => void;
  /** Play a reaction emote to every other seat at this table. */
  'seat:emote': (req: SeatEmoteRequest, ack: (res: Ack) => void) => void;
}

export type ClientEventName = keyof ClientToServerEvents;

export interface ServerToClientEvents {
  'room:view': (view: RoomView) => void;
  'voice:signal': (msg: { from: string; signal: VoiceSignal }) => void;
  /** Another seat of the table turned its view. */
  'seat:look': (msg: { from: string; look: SeatLook }) => void;
  /** Another seat of the table triggered an emote reaction. */
  'seat:emote': (msg: { from: string; emote: EmoteId }) => void;
  /** Another socket reclaimed this seat; this socket is about to be closed and must not reconnect. */
  'room:replaced': () => void;
  /** The table was removed (idle). */
  'room:closed': (reason: string) => void;
}
