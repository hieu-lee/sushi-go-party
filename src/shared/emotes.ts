/**
 * Table emotes shared by server (validation/relay) and client (wheel, shortcuts, 3D buddies, audio).
 * No imports: safe for the browser bundle.
 */
export const EMOTES = ['smug', 'rage', 'cry', 'laugh', 'shock'] as const;

export type EmoteId = (typeof EMOTES)[number];

export const isEmote = (value: unknown): value is EmoteId => (EMOTES as readonly unknown[]).includes(value);

export interface EmoteSpec {
  readonly id: EmoteId;
  /** Desktop Ctrl+1..5 shortcut slot (1-indexed). */
  readonly slot: 1 | 2 | 3 | 4 | 5;
  /** Friendly name shown in the wheel hub and accessibility labels. */
  readonly label: string;
  /** Punchy comic callout shown on reaction popups. */
  readonly callout: string;
  /** Accent tint for the wheel wedge and popup pill. */
  readonly accent: string;
  /** Path to the sticker PNG served from `public/`. */
  readonly image: string;
}

export const EMOTE_CATALOG: Readonly<Record<EmoteId, EmoteSpec>> = {
  smug: {
    id: 'smug',
    slot: 1,
    label: "Chef's Kiss",
    callout: "CHEF'S KISS!",
    accent: '#f2a541',
    image: 'emotes/smug.png',
  },
  rage: {
    id: 'rage',
    slot: 2,
    label: 'Miso Mad',
    callout: 'MISO MAD!!',
    accent: '#e0483e',
    image: 'emotes/rage.png',
  },
  cry: {
    id: 'cry',
    slot: 3,
    label: 'Soy Tears',
    callout: 'NOOOO!!',
    accent: '#4a9fe5',
    image: 'emotes/cry.png',
  },
  laugh: {
    id: 'laugh',
    slot: 4,
    label: 'LMAO',
    callout: 'HAHAHA!!',
    accent: '#e87d4b',
    image: 'emotes/laugh.png',
  },
  shock: {
    id: 'shock',
    slot: 5,
    label: 'Nani?!',
    callout: 'NANI?!',
    accent: '#f4c430',
    image: 'emotes/shock.png',
  },
};

/** How long an emote bubble and buddy reaction stay visible (ms). */
export const EMOTE_DURATION_MS = 2800;

/** Client-side minimum gap between consecutive local emotes (ms). */
export const EMOTE_COOLDOWN_MS = 450;
