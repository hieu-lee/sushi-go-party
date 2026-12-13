import { DEFAULT_MENU, DISH_KEYS, type Menu } from "../../game/catalog";
import type { Phase } from "../../game/types";
import { DEFAULT_AVATAR, isAvatar, type Avatar } from "../../shared/avatars";
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from "../../shared/limits";
import { normalizeCode, type ConnectionState } from "../net/connection";

const NAME_KEY = "sushi:name";
const AVATAR_KEY = "sushi:avatar";

/** What this page last rendered, so effects only play for changes witnessed live. */
export type Seen =
  | { kind: "none" }
  | { kind: "lobby" }
  | { kind: "game"; round: number; phase: Phase };

/** How much of a turn's public reveal has already been narrated. */
export interface RevealMark {
  round: number;
  turn: number;
  plays: number;
  events: number;
  /** `callText` of every public bonus call already announced this turn. */
  calls: string[];
}

/**
 * What leaving does to the seat now: kept (reserved for this device) while a game is in progress, released from the
 * lobby, or held for a while when offline (nothing reaches the table until the lobby grace runs out).
 */
export type LeavePromise = "kept" | "released" | "held";

export type DishGroup = "roll" | "appetizer" | "special" | "dessert";

export interface UiState {
  name: string;
  /** Seat buddy picked on the landing form (remembered between visits). */
  avatar: Avatar;
  /** Table code typed into the landing form's join row, kept when the form is rendered again. */
  codeDraft: string;
  joinCode: string;
  busy: boolean;
  menuOpen: boolean;
  menuClosing: boolean;
  moreOpen: boolean;
  /** Photo mode on the landing screen: the form gives way to a walk around the restaurant. */
  photoMode: boolean;
  inspectedPlayer: string | null;
  customOpen: boolean;
  customDraft: Menu;
  voiceAsk: boolean;
  leaveAsk: boolean;
  /** Counts Leave confirmations opened, so the answer to one never closes a later one. */
  leaveAskId: number;
  /** What the open Leave confirmation promised for the seat (see leavePromise). */
  leavePromise: LeavePromise;
  /** The table and revision of the view End game was asked from (that game is the one it ends), or null. */
  endAsk: { code: string; revision: number } | null;
  scoresOpen: boolean;
  scoreKey: string;
  trayKey: string;
  covered: boolean;
  selected: string | null;
  chopsticks: string | null;
  spoon: string | null;
  copyId: string | null;
  useWasabi: boolean;
  choiceKey: string;
  choiceSel: string[];
  entryError: { field: "name" | "code"; message: string } | null;
  lastEnded: ConnectionState["ended"];
  lastVoiceMessage: string | null;
  /** Null until the first game view, so a reload or reconnect never replays old reveals. */
  revealMark: RevealMark | null;
  seen: Seen;
  focusAfterReveal: boolean;
  /** Seats already ready this turn, so only a new one chimes. */
  readyOthers: number;
  /** Lobby seat count last seen live, for join and leave sounds. */
  rosterCount: number | null;
  lastLink: ConnectionState["link"];
  /** The link dropped since the last online cue (it reconnects through "connecting"). */
  wasOffline: boolean;
}

export function validCode(code: string): boolean {
  return (
    code.length === ROOM_CODE_LENGTH &&
    [...code].every((char) => ROOM_CODE_ALPHABET.includes(char))
  );
}

function readUrlCode(search = typeof location === "undefined" ? "" : location.search): string {
  const raw = new URLSearchParams(search).get("room");
  const code = raw ? normalizeCode(raw) : "";
  return validCode(code) ? code : "";
}

export function setUrlRoom(code: string | null): void {
  if (typeof location === "undefined" || typeof history === "undefined") return;
  const next = location.pathname + (code ? `?room=${code}` : "");
  if (location.pathname + location.search !== next)
    history.replaceState(null, "", next);
}

function readStoredName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

export function storeName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // Private mode: the name just is not remembered.
  }
}

function readStoredAvatar(): Avatar {
  try {
    const stored = localStorage.getItem(AVATAR_KEY);
    return isAvatar(stored) ? stored : DEFAULT_AVATAR;
  } catch {
    return DEFAULT_AVATAR;
  }
}

export function storeAvatar(avatar: Avatar): void {
  try {
    localStorage.setItem(AVATAR_KEY, avatar);
  } catch {
    // Private mode: the buddy just is not remembered.
  }
}

export function createUiState(): UiState {
  return {
    name: readStoredName(),
    avatar: readStoredAvatar(),
    codeDraft: "",
    joinCode: readUrlCode(),
    busy: false,
    menuOpen: false,
    menuClosing: false,
    moreOpen: false,
    photoMode: false,
    inspectedPlayer: null,
    customOpen: false,
    customDraft: structuredClone(DEFAULT_MENU),
    voiceAsk: false,
    leaveAsk: false,
    leaveAskId: 0,
    leavePromise: "released",
    endAsk: null,
    scoresOpen: false,
    scoreKey: "",
    trayKey: "",
    covered: true,
    selected: null,
    chopsticks: null,
    spoon: null,
    copyId: null,
    useWasabi: true,
    choiceKey: "",
    choiceSel: [],
    entryError: null,
    lastEnded: null,
    lastVoiceMessage: null,
    revealMark: null,
    seen: { kind: "none" },
    focusAfterReveal: false,
    readyOthers: 0,
    rosterCount: null,
    lastLink: "connecting",
    wasOffline: false,
  };
}

/**
 * Forgets the game on screen. `seated`: the seat stays at its table (back in the lobby), so what is about the table
 * rather than the game stays open: the paper menu, Table options, the microphone prompt and a Leave confirmation
 * (checked later).
 */
export function resetLocalGameState(
  ui: UiState,
  seated = false,
  onClearMenuTimer?: () => void,
): void {
  if (!seated) {
    onClearMenuTimer?.();
    ui.menuClosing = ui.menuOpen = ui.voiceAsk = ui.leaveAsk = ui.moreOpen = false;
  }
  ui.inspectedPlayer = null;
  ui.customOpen = ui.scoresOpen = false;
  // The game is over: an End game confirmation (even one whose request is still out) has its answer.
  ui.endAsk = null;
  ui.selected = ui.chopsticks = ui.spoon = ui.copyId = null;
  ui.choiceKey = ui.trayKey = ui.scoreKey = "";
  ui.revealMark = null;
  ui.choiceSel = [];
}

export function toggleIn<T>(list: readonly T[], value: T): T[] {
  return list.includes(value)
    ? list.filter((v) => v !== value)
    : [...list, value];
}

export function toggleDish(draft: Menu, group: DishGroup, key: string): void {
  const info = DISH_KEYS.find((k) => k === key);
  if (!info) return;
  if (group === "roll") draft.roll = info;
  else if (group === "dessert") draft.dessert = info;
  else {
    const list = group === "appetizer" ? draft.appetizers : draft.specials;
    const max = group === "appetizer" ? 3 : 2;
    const next = list.includes(info)
      ? list.filter((k) => k !== info)
      : [...list, info].slice(-max);
    if (group === "appetizer") draft.appetizers = next;
    else draft.specials = next;
  }
}
