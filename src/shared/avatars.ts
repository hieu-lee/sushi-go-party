/** Seat buddies and where each seat looks. No imports: safe for the browser bundle. */
export const AVATARS = ['nigiri', 'maki', 'onigiri', 'dumpling', 'tofu', 'pudding', 'tea', 'miso'] as const;

export type Avatar = (typeof AVATARS)[number];

export const DEFAULT_AVATAR: Avatar = 'nigiri';

export const isAvatar = (value: unknown): value is Avatar => (AVATARS as readonly unknown[]).includes(value);

/** How far a seat's view tilts from its framing (radians): up to the lanterns, down over the own plate. */
export const LOOK_UP = 1.2;
export const LOOK_DOWN = 0.6;

/** Where a seat looks, as its camera turns (see src/client/scene/look.ts). */
export interface Look {
  /** Radians about the world's vertical axis; positive turns left. Kept within -PI..PI. */
  yaw: number;
  /** Radians about the camera's right axis; positive looks up. */
  pitch: number;
}

/**
 * Where a seat looks as the table is told it: the turn, and the player its view is centred on, if any. Every client
 * lays the oval out from its own seat, so a turn alone points elsewhere on another screen; `at` lets each screen turn
 * the buddy to that player.
 */
export interface SeatLook extends Look {
  at?: string;
}
