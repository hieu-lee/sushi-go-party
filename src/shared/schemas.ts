import { z } from 'zod';
import { AVATARS, LOOK_DOWN, LOOK_UP } from './avatars';
import { EMOTES } from './emotes';
import { CANDIDATE_MAX, NAME_MAX, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, SDP_MAX, TOKEN_MAX, TOKEN_MIN } from './limits';

/** Runtime validation for every client request. Request types are inferred from these schemas. */

const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

const cleanName = (raw: string): string => raw.normalize('NFC').replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim();

export const nameSchema = z
  .string()
  .max(NAME_MAX * 4)
  .transform(cleanName)
  .refine((name) => name.length >= 1 && [...name].length <= NAME_MAX, `Name must be 1-${NAME_MAX} characters.`);

const codeAlphabet = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

/** Accepts "abc-de", " ABCDE "; yields the canonical uppercase code. */
export const codeSchema = z
  .string()
  .max(32)
  .transform((raw) => raw.toUpperCase().replace(/[\s-]/g, ''))
  .refine((code) => codeAlphabet.test(code), 'Invalid table code.');

export const tokenSchema = z
  .string()
  .min(TOKEN_MIN)
  .max(TOKEN_MAX)
  .regex(/^[A-Za-z0-9_-]+$/);

const dishKey = z.string().min(1).max(40);

export const menuSchema = z.strictObject({
  roll: dishKey,
  appetizers: z.array(dishKey).max(8),
  specials: z.array(dishKey).max(8),
  dessert: dishKey,
});

const avatarSchema = z.enum(AVATARS);

export const roomCreateSchema = z.strictObject({ name: nameSchema, avatar: avatarSchema.optional(), token: tokenSchema.optional() });
export const roomJoinSchema = z.strictObject({ code: codeSchema, name: nameSchema, avatar: avatarSchema.optional(), token: tokenSchema.optional() });
export const seatLookSchema = z.strictObject({ yaw: z.number().min(-Math.PI).max(Math.PI), pitch: z.number().min(-LOOK_DOWN).max(LOOK_UP), at: z.string().min(1).max(40).optional() });
export const seatEmoteSchema = z.strictObject({ emote: z.enum(EMOTES) });
export const roomMenuSchema = z.strictObject({ menu: menuSchema });
/** `keep`: what the player was promised when confirming (true: the seat stays reserved), so a game that ended meanwhile turns the leave stale instead of giving the seat up. */
export const roomLeaveSchema = z.strictObject({ keep: z.boolean().optional() });
export const emptySchema = z.strictObject({});
export const gameActionSchema = z.strictObject({ action: z.unknown(), revision: z.number().int().nonnegative() });
/** `revision`: a view of the game to end, so a confirmation left over from an earlier game cannot end a rematch. */
export const gameEndSchema = z.strictObject({ revision: z.number().int().nonnegative() });

const description = z.strictObject({
  type: z.enum(['offer', 'answer', 'pranswer', 'rollback']),
  sdp: z.string().max(SDP_MAX).optional(),
});

const candidate = z.strictObject({
  candidate: z.string().max(CANDIDATE_MAX),
  sdpMid: z.string().max(64).nullish(),
  sdpMLineIndex: z.number().int().min(0).max(255).nullish(),
  usernameFragment: z.string().max(256).nullish(),
});

/**
 * WebRTC signaling payloads relayed between seats. `hello` announces "I am in voice" (value = per-session nonce),
 * `bye` announces leaving voice; the rest are perfect-negotiation messages.
 */
export const voiceSignalSchema = z.union([
  z.strictObject({ description }),
  z.strictObject({ candidate: candidate.nullable() }),
  z.strictObject({ hello: z.string().min(8).max(64) }),
  z.strictObject({ bye: z.literal(true) }),
]);

export const voiceRequestSchema = z.strictObject({ to: z.string().min(1).max(40), signal: voiceSignalSchema });

export type RoomCreateRequest = z.input<typeof roomCreateSchema>;
export type RoomJoinRequest = z.input<typeof roomJoinSchema>;
export type RoomMenuRequest = z.input<typeof roomMenuSchema>;
export type RoomLeaveRequest = z.input<typeof roomLeaveSchema>;
export type SeatLookRequest = z.input<typeof seatLookSchema>;
export type SeatEmoteRequest = z.input<typeof seatEmoteSchema>;
export type GameActionRequest = { action: unknown; revision: number };
export type GameEndRequest = z.input<typeof gameEndSchema>;
export type VoiceSignal = z.infer<typeof voiceSignalSchema>;
export type VoiceRequest = z.input<typeof voiceRequestSchema>;
