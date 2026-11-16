/** Wire-level bounds shared by the server (enforcement) and the client (UI hints). No imports: safe for the browser bundle. */
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const NAME_MAX = 20;
export const ROOM_CODE_LENGTH = 5;
/** Unambiguous uppercase alphabet (no 0/O, 1/I/L). */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const TOKEN_MIN = 16;
export const TOKEN_MAX = 128;
export const SDP_MAX = 16_384;
export const CANDIDATE_MAX = 2_048;
/** Largest socket.io message the server accepts (bytes). */
export const MAX_MESSAGE_BYTES = 65_536;
