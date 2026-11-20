import "./style.css";
import {
  DISHES,
  DISH_KEYS,
  PRESET_MENUS,
  DEFAULT_MENU,
  dishName,
  handSizeFor,
  menuDishKeys,
  TOTAL_ROUNDS,
  validateMenu,
} from "../game/catalog";
import type { DishKey, Menu } from "../game/catalog";
import type { PickAction } from "../game/actions";
import type {
  BonusCall,
  CardAsk,
  ChoiceView,
  GameView,
  Phase,
  PlayedCard,
  PublicPlayer,
  Reveal,
  RevealEvent,
} from "../game/types";
import {
  MAX_PLAYERS,
  MIN_PLAYERS,
  NAME_MAX,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
} from "../shared/limits";
import type { RoomView } from "../shared/protocol";
import { DEFAULT_AVATAR, isAvatar, type Avatar, type Look, type SeatLook } from "../shared/avatars";
import { RequestError, RoomConnection } from "./connection";
import type { ConnectionState } from "./connection";
import { SushiScene } from "./scene";
import { sharedLook } from "./look";
import { AVATAR_LOOKS } from "./avatars";
import { MUSIC_STORAGE_KEY, music, startMusicOnGesture } from "./music";
import { sfx, unlockOnFirstGesture } from "./sfx";
import type { SfxName } from "./sfx";
import {
  ScoreShow,
  TableFx,
  planTally,
  prefersReducedMotion,
  tallyMarkup,
} from "./score-animation";
import type { SeatBadge, TallyMarkup } from "./score-animation";
import {
  avatar,
  brand,
  dishImage,
  escape,
  icon,
  JOIN_DIVIDER,
  landingPanel,
  paperMenu,
} from "./ui";
import type { MenuDish } from "./ui";
import { menuPlanner, tonightsMenu } from "./menu-planner";
import { VoiceChat } from "./voice";
import type { VoiceState } from "./voice";

/* ------------------------------------------------------------------------------------------------
 * Small typed helpers
 * ---------------------------------------------------------------------------------------------- */

const TOTAL_ROUNDS_FALLBACK = 3;
/** After a reconnect or reload the table replays missed motion; its sounds are held back this long. */
const RECOVERY_HUSH_MS = 5000;
const NAME_KEY = "sushi:name";
const AVATAR_KEY = "sushi:avatar";

type Handler = (el: HTMLElement) => void | Promise<void>;

function dishChip(type: DishKey | "flipped", variant?: number): string {
  const color = type === "flipped" ? "#d9b48a" : DISHES[type].color;
  return `<span class="dish-thumb" style="--dish-color:${escape(color)}">${dishImage(type, variant)}</span>`;
}

function menuDishes(menu: Menu): MenuDish[] {
  return menuDishKeys(menu).map((type) => ({
    type,
    name: DISHES[type].name,
    description: DISHES[type].scoring,
    color: DISHES[type].color,
  }));
}

function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[\s-]/g, "");
}

function validCode(code: string): boolean {
  return (
    code.length === ROOM_CODE_LENGTH &&
    [...code].every((char) => ROOM_CODE_ALPHABET.includes(char))
  );
}

function readUrlCode(): string {
  const raw = new URLSearchParams(location.search).get("room");
  const code = raw ? normalizeCode(raw) : "";
  return validCode(code) ? code : "";
}

function readStoredName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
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

function storeAvatar(avatar: Avatar): void {
  try {
    localStorage.setItem(AVATAR_KEY, avatar);
  } catch {
    // Private mode: the buddy just is not remembered.
  }
}

function storeName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // Private mode: the name just is not remembered.
  }
}

function playedLabel(card: PlayedCard): string {
  if (card.flipped) return "Face-down box";
  if (card.copying !== undefined)
    return `${DISHES["special-order"].name}: ${dishName(card.as.type, card.as.variant)}`;
  return dishName(card.type, card.variant);
}

/** A played card as a chooser must tell it apart: identical dishes differ by the wasabi they sit on. */
const cardLabel = (card: PlayedCard): string =>
  `${playedLabel(card)}${card.onWasabi ? " on wasabi" : ""}`;

const askLabel = (ask: CardAsk): string =>
  ask.variant === undefined
    ? `Any ${DISHES[ask.type].name}`
    : dishName(ask.type, ask.variant);

/* ------------------------------------------------------------------------------------------------
 * App state (UI-only; the server view is the single source of truth for the game)
 * ---------------------------------------------------------------------------------------------- */

/** What this page last rendered, so effects only play for changes witnessed live. */
type Seen =
  | { kind: "none" }
  | { kind: "lobby" }
  | { kind: "game"; round: number; phase: Phase };

/** How much of a turn's public reveal has already been narrated. */
interface RevealMark {
  round: number;
  turn: number;
  plays: number;
  events: number;
  /** `callText` of every public bonus call already announced this turn. */
  calls: string[];
}

interface UiState {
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
  inspectedPlayer: string | null;
  customOpen: boolean;
  customDraft: Menu;
  customError: string | null;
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

const ui: UiState = {
  name: readStoredName(),
  avatar: readStoredAvatar(),
  codeDraft: "",
  joinCode: readUrlCode(),
  busy: false,
  menuOpen: false,
  menuClosing: false,
  moreOpen: false,
  inspectedPlayer: null,
  customOpen: false,
  customDraft: structuredClone(DEFAULT_MENU),
  customError: null,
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

/* ------------------------------------------------------------------------------------------------
 * Mount
 * ---------------------------------------------------------------------------------------------- */

const appRoot = document.getElementById("app");
if (!appRoot) throw new Error("Missing #app root.");
appRoot.innerHTML = `<div id="stage"></div><div id="ui"></div><div id="overlay" style="position:fixed;inset:0;pointer-events:none;z-index:60"><div class="toast" role="status" id="toast"></div><div class="sr-only" id="announcer" aria-live="polite"></div></div><div class="loading-state" id="loading"><span>Setting the table…</span></div>`;

function requireEl(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}.`);
  return el;
}
const stageEl = requireEl("stage");
const uiEl = requireEl("ui");
const toastEl = requireEl("toast");
const announcerEl = requireEl("announcer");
const loadingEl = requireEl("loading");
unlockOnFirstGesture();
// The music toggles, Table options that hold one at the table, and the sound-effects toggle decide on their own: a
// player going to turn music or sound off does not hear music start on the way.
startMusicOnGesture(
  document,
  music,
  (event) => event.target instanceof Element && event.target.closest('[data-action="toggle-music"], [data-action="toggle-more"], [data-action="toggle-sound"]') !== null,
);
const fx = new TableFx(requireEl("overlay"));
const scoreShow = new ScoreShow({
  settle: () => render(),
  celebrate: (plan) => fx.celebrate(plan.menu),
});
/** Effects that need the freshly rendered DOM (seat positions). Flushed at the end of render. */
const afterRender: (() => void)[] = [];

const connection = new RoomConnection();
const voice = new VoiceChat(connection, { container: appRoot });

let scene: SushiScene | null = null;
/**
 * The player looks around with a locked mouse: a dialog takes the cursor for a moment, and closing it with a click
 * locks the mouse again. Shift on its own, or Esc (the browser's own release), ends it until the next click on the table
 * (or, after Shift, the next Shift).
 */
let lookWanted = false;
/** The first look around says how to get the cursor back (the hint saying it is not read out by itself). */
let lookExplained = false;
/**
 * The cursor came back with Shift, so Shift looks around again. Not after Esc (browsers want a click then), and never
 * for someone who has not looked yet (a screen reader pausing speech with Shift keeps its cursor and focus).
 */
let shiftLooks = false;
/** A Shift relock is waiting for the browser: once granted, Table options close as for a click on the table. */
let shiftLocking = false;
/** The toast for a refused Shift relock; looking around again, or leaving the table, takes it away. */
const CLICK_TO_LOOK = "Click the table to look around.";
function dropClickToLook(): void {
  if (toastEl.textContent !== CLICK_TO_LOOK) return;
  window.clearTimeout(toastTimer);
  toastEl.className = "toast";
  toastEl.textContent = "";
}
try {
  scene = new SushiScene(stageEl, (id) => onScenePick(id), {
    onOpenTray: () => {
      const game = connection.state.view?.game;
      if (game?.phase === "draft" && game.myPick === null) {
        ui.covered = false;
        render();
      }
    },
    onPlaySelected: (id) => {
      if (ui.selected === id) void confirmed(submitPick());
    },
    onLookLock: (locked, byPlayer) => {
      if (locked) {
        lookWanted = true;
        shiftLooks = false;
        dropClickToLook();
        if (shiftLocking) ui.moreOpen = false;
        shiftLocking = false;
        if (!lookExplained) {
          lookExplained = true;
          announce("Looking around with the mouse. Tap Shift to get the cursor back.", true);
        }
        // Keys go to the table while looking (see lookKeys), not to a button that kept focus.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        // Focus that comes back after looking, even to the same control, arrives afresh (see keyboardFocus).
        focusArrivedOn = "";
      } else if (byPlayer) lookWanted = false;
      appRoot.classList.toggle("looking", locked);
      render();
    },
    onLook: (look, at, onTray) => sendLook(look, at, onTray),
  });
} catch (error) {
  console.error("3D scene unavailable", error);
}

/* ------------------------------------------------------------------------------------------------
 * Feedback
 * ---------------------------------------------------------------------------------------------- */

/**
 * Per table, the seat whose game (in progress or showing its results) this page saw last, so its return to the lobby
 * clears what the game left behind. A seat kept at one table (left mid-game) is remembered while this tab visits another.
 */
const liveGames = new Map<string, string>();
/** The seat of the last view seen, so losing or giving it up can forget its game. */
let seenSeat: { code: string; selfId: string } | null = null;
/** That seat's game is the one remembered for its table (a newer seat there replaces it). */
const holdsLiveGame = (seat: { code: string; selfId: string }): boolean => liveGames.get(seat.code) === seat.selfId;
/** Forgets the game of that seat (not of a newer seat at the same table). */
const forgetLiveGame = (seat: { code: string; selfId: string }): void => {
  if (holdsLiveGame(seat)) liveGames.delete(seat.code);
};
/** Games this page saw go back to the lobby, so a request from an ended game stays quiet after a rematch (see run). */
let gamesEnded = 0;

let toastTimer: number | undefined;
/** The toast on screen is about the game (a reveal, a game request's failure): the end of the game takes it away. */
let toastAboutGame = false;

function toast(message: string, kind: "info" | "error" = "info", aboutGame = false): void {
  toastAboutGame = aboutGame;
  if (kind === "error") sfx.play("error");
  toastEl.textContent = message;
  toastEl.className = `toast show${kind === "error" ? " error" : ""}`;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(
    () => (toastEl.className = "toast"),
    kind === "error" ? 5200 : 3200,
  );
}

/** Announcements about the game on their way to the live region, so the end of a game can drop them. */
const announcingGame = new Set<number>();
/** The live region currently holds a game announcement. */
let announcedGame = false;
/** The announcement whose text the live region holds (see announce). */
let announcer: object | null = null;

/** `aboutGame`: game feedback (a reveal, a selection), dropped if the game ends first; others always arrive. */
/** Game announcements on their way are dropped, and one already in the region is cleared; others (microphone, sound)
 * stay. */
function dropGameAnnouncements(): void {
  for (const timer of announcingGame) window.clearTimeout(timer);
  announcingGame.clear();
  if (announcedGame) announcerEl.textContent = "";
  announcedGame = false;
}

/** Returns a withdrawal: the message is dropped if still on its way, and cleared if it is the one in the region. */
function announce(message: string, aboutGame = false): () => void {
  announcerEl.textContent = "";
  const mine = {};
  const timer = window.setTimeout(() => {
    announcingGame.delete(timer);
    announcerEl.textContent = message;
    announcedGame = aboutGame;
    announcer = mine;
  }, 30);
  if (aboutGame) announcingGame.add(timer);
  return () => {
    window.clearTimeout(timer);
    announcingGame.delete(timer);
    // Only this announcement's own text: a later one with the same words belongs to someone else.
    if (announcer === mine) {
      announcer = null;
      announcerEl.textContent = "";
    }
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof RequestError)
    // The generic refusal of a request based on an outdated view; a specific stale answer (a leave) says what changed.
    return error.code === "stale" && error.message === "The table changed. Try again."
      ? "The table just moved on. Try again."
      : error.message;
  return error instanceof Error ? error.message : "Something went wrong.";
}

/** `run` for a request about the game in progress (a pick, a choice, the next round, ending it). */
function runGame(task: () => Promise<void>): Promise<boolean> {
  return run(task, true);
}

/** The request holding `ui.busy` (see run), so only its own end releases it. */
let busyRequest: { forGame: boolean } | null = null;

async function run(task: () => Promise<void>, forGame = false): Promise<boolean> {
  if (ui.busy) return false;
  ui.busy = true;
  const mine = { forGame };
  busyRequest = mine;
  const inGame = forGame && currentGame() !== null;
  const endsBefore = gamesEnded;
  render();
  try {
    await task();
    return true;
  } catch (error) {
    // A request about a game overtaken by the end of that game (or of the seat), even if a rematch has started since:
    // whatever it failed with no longer matters. Other requests (leaving, the menu) always report their failure.
    if (!(inGame && (currentGame() === null || gamesEnded !== endsBefore))) toast(errorMessage(error), "error", forGame);
    return false;
  } finally {
    if (busyRequest === mine) {
      busyRequest = null;
      ui.busy = false;
    }
    render();
  }
}

/* ------------------------------------------------------------------------------------------------
 * Derived data
 * ---------------------------------------------------------------------------------------------- */

function nameOf(room: RoomView, id: string): string {
  return (
    room.game?.players.find((p) => p.id === id)?.name ??
    room.players.find((p) => p.id === id)?.name ??
    "Someone"
  );
}

function playerCountForMenu(room: RoomView): number {
  return Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, room.players.length));
}

const CALL_ICON = { chopsticks: "chopsticks", spoon: "bowl", menu: "menu", takeout: "plate" } as const;
const CALL_DISH = { chopsticks: "chopsticks", spoon: "spoon", menu: "menu", takeout: "takeout-box" } as const;

/** One public bonus call (p6, p13): the printed number and, once announced, the spoon's ask. Never the gift. */
const callAction = (call: BonusCall): string => {
  const dish = `${DISHES[CALL_DISH[call.kind]].name} ${call.order}`;
  return call.ask === undefined ? `calls ${dish}` : `asks for ${askLabel(call.ask)} with ${dish}`;
};
const callText = (room: RoomView, call: BonusCall): string => `${nameOf(room, call.playerId)} ${callAction(call)}`;

function eventText(room: RoomView, event: RevealEvent): string {
  const who = (id: string) => nameOf(room, id);
  switch (event.kind) {
    case "chopsticks":
      return `${who(event.playerId)} used chopsticks`;
    case "spoon":
      return event.from === null
        ? `${who(event.playerId)} asked for ${askLabel(event.ask)}: nobody had it`
        : `${who(event.playerId)} took ${askLabel(event.ask)} from ${who(event.from)}`;
    case "menu":
      return event.cardId === null
        ? `${who(event.playerId)} ordered off the menu: nothing to pick`
        : `${who(event.playerId)} ordered off the menu`;
    case "takeout":
      return event.flipped.length === 0
        ? `${who(event.playerId)} boxed nothing`
        : `${who(event.playerId)} boxed ${event.flipped.length} dish${event.flipped.length === 1 ? "" : "es"}`;
    case "special-order":
      return event.copied === null
        ? `${who(event.playerId)} special order: nothing to copy`
        : `${who(event.playerId)} copied a dish`;
    case "miso-discard":
      return "Too much miso: all discarded";
    case "uramaki":
      return `${who(event.playerId)} finished uramaki: place ${event.place}, +${event.points}`;
    default: {
      const exhaustive: never = event;
      return exhaustive;
    }
  }
}

function emptyWasabiExists(player: PublicPlayer | undefined): boolean {
  if (!player) return false;
  return player.played.some(
    (c) =>
      !c.flipped &&
      c.as.type === "wasabi" &&
      !player.played.some((n) => n.onWasabi === c.id),
  );
}

function copyTargets(player: PublicPlayer | undefined): PlayedCard[] {
  return (player?.played ?? []).filter(
    (c) => c.as.type !== "menu" && c.as.type !== "takeout-box",
  );
}

function choiceKeyOf(game: GameView): string {
  const choice = game.choice;
  if (!choice) return "";
  const ids = (() => {
    switch (choice.kind) {
      case "chopsticks":
        return choice.options.map((c) => c.id);
      case "spoon":
        return [];
      case "menu":
        return choice.drawn.map((c) => c.id);
      case "copy":
        return [choice.cardId, ...choice.targets.map((c) => c.id)];
      case "takeout":
        return choice.options.map((c) => c.id);
      case "give":
        return choice.options.map((c) => c.id);
      default: {
        const exhaustive: never = choice;
        return exhaustive;
      }
    }
  })();
  return `${game.round}:${game.turn}:${choice.kind}:${ids.join(",")}`;
}

/**
 * Resets per-turn selections whenever the situation they referred to changed. `fresh` is false while
 * the link is down or a seat is being reclaimed: views may be missed then, so effects stay off until
 * the first view after the gap, which is treated like a first view (settled, nothing replayed).
 */
function reconcileGameState(
  room: RoomView,
  game: GameView,
  fresh: boolean,
): void {
  const trayKey =
    game.phase === "draft" ? `${game.round}:${game.turn}` : ui.trayKey;
  const trayChanged = trayKey !== ui.trayKey;
  if (trayChanged) {
    ui.trayKey = trayKey;
    ui.readyOthers = 0;
    ui.covered =
      game.turn === 1 && game.myPick === null && game.hand.length > 0;
    ui.selected = null;
    ui.chopsticks = null;
    ui.spoon = null;
    ui.copyId = null;
    ui.useWasabi = true;
  }
  if (ui.selected !== null && !game.hand.some((c) => c.id === ui.selected))
    ui.selected = null;
  if (
    ui.chopsticks !== null &&
    !game.bonuses.chopsticks.includes(ui.chopsticks)
  )
    ui.chopsticks = null;
  if (ui.spoon !== null && !game.bonuses.spoon.includes(ui.spoon))
    ui.spoon = null;
  if (game.hand.length < 2) ui.chopsticks = null;
  if (ui.chopsticks !== null) ui.spoon = null;

  const key = choiceKeyOf(game);
  if (key !== ui.choiceKey) {
    ui.choiceKey = key;
    ui.choiceSel = [];
  }

  const seen: Seen = fresh ? ui.seen : { kind: "none" };
  if (seen.kind === "none") sfx.hush(RECOVERY_HUSH_MS);
  const watchedPlay =
    seen.kind === "game" && (seen.phase === "draft" || seen.phase === "actions");
  const readyOthers =
    game.phase === "draft"
      ? game.players.filter((p) => p.ready && p.id !== room.selfId).length
      : 0;
  if (watchedPlay && !trayChanged && readyOthers > ui.readyOthers)
    sfx.play("ready", { pitch: readyOthers });
  ui.readyOthers = readyOthers;
  const scoreKey =
    game.phase === "round-end" || game.phase === "finished"
      ? `${game.phase}:${game.round}`
      : "";
  const prevScoreKey = ui.scoreKey;
  if (scoreKey !== ui.scoreKey) {
    ui.scoreKey = scoreKey;
    ui.scoresOpen = scoreKey !== "";
    fx.clear();
  }
  scoreShow.track(
    scoreKey,
    planTally(game),
    watchedPlay && !prefersReducedMotion(),
    watchedPlay,
  );
  if (seen.kind === "none") scoreShow.silence();
  if (scoreKey !== "" && scoreKey !== prevScoreKey && watchedPlay)
    sfx.play("scoreOpen");

  const newRound =
    game.phase === "draft" &&
    (seen.kind === "lobby" ||
      (seen.kind === "game" && seen.round !== game.round));
  if (newRound)
    afterRender.push(() => {
      sfx.play("gong");
      fx.roundBanner(game.round, game.totalRounds || TOTAL_ROUNDS_FALLBACK);
    });
  ui.seen = fresh
    ? { kind: "game", round: game.round, phase: game.phase }
    : { kind: "none" };

  if (fresh) narrateReveal(room, game);
  else ui.revealMark = null;
}

const sameMark = (a: RevealMark, b: RevealMark): boolean =>
  a.round === b.round &&
  a.turn === b.turn &&
  a.plays === b.plays &&
  a.events === b.events &&
  a.calls.join("|") === b.calls.join("|");

function markOf(room: RoomView, game: GameView): RevealMark {
  const reveal = game.lastReveal;
  const calls = game.calls.map((call) => callText(room, call));
  return reveal
    ? {
        round: reveal.round,
        turn: reveal.turn,
        plays: reveal.plays.length,
        events: reveal.events.length,
        calls,
      }
    : { round: 0, turn: 0, plays: 0, events: 0, calls };
}

const EVENT_SOUND: Record<RevealEvent["kind"], SfxName> = {
  chopsticks: "chopsticks",
  spoon: "spoon",
  menu: "menu",
  takeout: "takeout",
  "special-order": "specialOrder",
  "miso-discard": "miso",
  uramaki: "uramaki",
};

/** Dishes flip over one after another, then each bonus action that fired gets its own cue. */
function playRevealSounds(plays: number, events: readonly RevealEvent[]): void {
  const flips = Math.min(plays, 8);
  for (let i = 0; i < flips; i += 1)
    sfx.play("reveal", { delay: i * 0.08, pitch: i % 3 });
  const after = flips * 0.08 + 0.15;
  if (events.length === 0 && plays > 0) sfx.play("ding", { delay: after });
  events.slice(0, 6).forEach((event, i) => {
    sfx.play(EVENT_SOUND[event.kind], { delay: after + i * 0.4 });
  });
}

/** Narrates only the part of the public reveal this page has not shown yet. */
function narrateReveal(room: RoomView, game: GameView): void {
  const reveal = game.lastReveal;
  const mark = markOf(room, game);
  const prev = ui.revealMark;
  ui.revealMark = mark;
  if (prev === null || sameMark(prev, mark) || !reveal) return;
  const sameTurn = prev.round === mark.round && prev.turn === mark.turn;
  const plays = reveal.plays.slice(sameTurn ? prev.plays : 0);
  const events = reveal.events.slice(sameTurn ? prev.events : 0);
  const called = mark.calls.filter((text) => !sameTurn || !prev.calls.includes(text));
  const eventLines = events.map((event) => eventText(room, event));
  playRevealSounds(plays.length, events);
  if (eventLines.length > 0) toast(eventLines.join(". "), "info", true);
  if (called.length + eventLines.length > 0)
    announce([...called, ...eventLines].join(". "), true);
  if (game.phase !== "draft" && game.phase !== "actions") return;
  const points = new Map<string, number>();
  for (const event of events)
    if (event.kind === "uramaki")
      points.set(event.playerId, (points.get(event.playerId) ?? 0) + event.points);
  const players = game.players.filter(
    (p) => plays.some((play) => play.playerId === p.id) || points.has(p.id),
  );
  if (players.length === 0) return;
  afterRender.push(() => {
    const badges = players.flatMap((p): SeatBadge[] => {
      const seat = uiEl.querySelector(
        `.seatbar [data-key="${CSS.escape(p.id)}"]`,
      );
      const anchor = seat?.querySelector(".avatar");
      if (!seat || !anchor) return [];
      return [
        {
          anchor,
          score: seat.querySelector(".score"),
          dishes: plays
            .filter((play) => play.playerId === p.id)
            .map((play) =>
              play.card.flipped
                ? { type: "flipped" }
                : { type: play.card.as.type, variant: play.card.as.variant },
            ),
          points: points.get(p.id) ?? 0,
        },
      ];
    });
    fx.seatBadges(badges);
  });
}

/* ------------------------------------------------------------------------------------------------
 * HTML builders
 * ---------------------------------------------------------------------------------------------- */

function button(attrs: {
  action: string;
  key?: string;
  label: string;
  cls?: string;
  body?: string;
  disabled?: boolean;
  pressed?: boolean;
  autofocus?: boolean;
  /** The key that presses it from anywhere at the table (announced as aria-keyshortcuts). */
  shortcut?: string;
}): string {
  return `<button type="button" class="${attrs.cls ?? ""}" data-action="${attrs.action}"${attrs.key === undefined ? "" : ` data-key="${escape(attrs.key)}"`} aria-label="${escape(attrs.label)}"${attrs.shortcut ? ` aria-keyshortcuts="${attrs.shortcut}"` : ""}${attrs.disabled ? " disabled" : ""}${attrs.pressed === undefined ? "" : ` aria-pressed="${attrs.pressed}"`}${attrs.autofocus ? " data-autofocus" : ""}>${attrs.body ?? ""}</button>`;
}

function micButton(state: Readonly<VoiceState>): string {
  const on = state.status === "on";
  return button({
    action: "mic",
    label: on
      ? state.micEnabled
        ? "Mute microphone"
        : "Unmute microphone"
      : state.status === "requesting"
        ? "Waiting for microphone permission"
        : "Join voice chat",
    cls: `round-button tip${on && state.micEnabled ? " active" : ""}`,
    body: icon(on && !state.micEnabled ? "muted" : "mic"),
    pressed: on ? state.micEnabled : undefined,
    disabled: state.status === "requesting",
  });
}

function soundToggle(cls: string, label = false): string {
  const off = sfx.muted;
  return button({
    action: "toggle-sound",
    label: "Sound effects",
    cls,
    body: `${icon(off ? "speaker-off" : "speaker")}${label ? `<span>${off ? "Sound on" : "Sound off"}</span>` : ""}`,
    pressed: !off,
  });
}

/** `label`: the Table options row, named by what it does ("Turn music off"); the round button is the "Music" switch. */
function musicToggle(cls: string, label = false, off = music.muted): string {
  const action = off ? "Turn music on" : "Turn music off";
  return button({
    action: "toggle-music",
    label: label ? action : "Music",
    cls,
    body: `${icon(off ? "music-off" : "music")}${label ? `<span>${action}</span>` : ""}`,
    pressed: label ? undefined : !off,
  });
}

/** Full screen is offered on computers only: phones and tablets keep their own browser chrome. */
const canFullscreen =
  document.fullscreenEnabled === true &&
  !window.matchMedia("(pointer: coarse)").matches;

function fullscreenToggle(): string {
  if (!canFullscreen) return "";
  const on = document.fullscreenElement !== null;
  return button({
    action: "fullscreen",
    label: on ? "Exit full screen" : "Full screen",
    cls: "round-button tip",
    body: icon(on ? "shrink" : "expand"),
    pressed: on,
    shortcut: "F",
  });
}

/** Enter or leave full screen. A table being looked around keeps the mouse locked across the switch. */
async function toggleFullscreen(): Promise<void> {
  if (!canFullscreen) return;
  const relock = scene?.pointerLocked ?? false;
  const releases = cursorReleases;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: "hide" });
  } catch {
    toast("Full screen is not available here.", "error");
    return;
  }
  if (relock && releases === cursorReleases && scene && !scene.pointerLocked) scene.lockPointer();
}

/** `canEnd`: the host sees End game while a game is in progress. */
function moreMenu(voiceState: Readonly<VoiceState>, canEnd: boolean): string {
  const toggle = `<button type="button" class="round-button tip" data-action="toggle-more" aria-label="Table options" aria-expanded="${ui.moreOpen}" aria-controls="more-panel">${icon("more")}</button>`;
  const panel = ui.moreOpen
    ? `<div class="more-panel" id="more-panel" role="group" aria-label="Table options" data-scroll-key="more-panel">${soundToggle("", true)}${musicToggle("", true)}${voiceState.status === "on" ? button({ action: "voice-leave", label: "Leave voice chat", body: `${icon("sound")}<span>Leave voice</span>` }) : ""}${canEnd ? button({ action: "end-game", label: "End game for everyone", body: `${icon("stop")}<span>End game</span>`, disabled: !connection.isSeated }) : ""}${button({ action: "leave", label: "Leave table", body: `${icon("exit")}<span>Leave table</span>` })}</div>`
    : "";
  return `<div class="more">${toggle}${panel}</div>`;
}

/** Landing and lobby: brand on the left. In a match the left corner shows the round instead. */
function topbar(
  left: string,
  inTable: boolean,
  voiceState: Readonly<VoiceState>,
  canEnd = false,
): string {
  const menu = inTable
    ? button({
        action: "open-menu",
        label: "Show the menu",
        cls: "round-button tip",
        body: icon("menu"),
      })
    : button({
        action: "open-menu",
        label: "Show the menu",
        cls: "round-button menu-button",
        body: `${icon("menu")}<span>MENU</span>`,
      });
  // `with-fullscreen`: a fourth button, which the landing header makes room for at its narrowest (see style.css).
  return `<header class="topbar${canFullscreen ? " with-fullscreen" : ""}">${left}<div class="top-actions">${inTable ? "" : `${soundToggle("round-button tip")}${musicToggle("round-button tip")}`}${fullscreenToggle()}${menu}${inTable ? `${micButton(voiceState)}${moreMenu(voiceState, canEnd)}` : ""}</div></header>`;
}

function landing(connectionState: Readonly<ConnectionState>): string {
  const last = connectionState.view ? null : connection.lastRoomCode();
  return landingPanel(
    ui.name, ui.joinCode, ui.avatar, ui.codeDraft, ui.entryError,
    last && last !== ui.joinCode ? last : null,
  );
}

function lobby(room: RoomView): string {
  const isHost = room.hostId === room.selfId;
  const count = room.players.length;
  const seatCount = playerCountForMenu(room);
  const problem = validateMenu(room.menu, seatCount);
  // The server refuses to deal while a seat is offline (one kept for a player who dropped, e.g. after End game).
  const offline = room.players.find((p) => !p.connected);
  const startProblem =
    count < MIN_PLAYERS
      ? "Waiting for at least one more friend."
      : offline
        ? `Waiting for ${offline.name} to come back.`
        : validateMenu(room.menu, count);
  const seats = room.players
    .map((p, i) => {
      const host = p.id === room.hostId;
      const label = `${p.name}${p.id === room.selfId ? " (you)" : ""}${host ? ", host" : ""}${p.connected ? "" : ", offline"}`;
      return `<li aria-label="${escape(label)}" class="lobby-seat${p.connected ? "" : " offline"}">${avatar(p.name, i, host ? "host" : "", p.avatar)}<span class="lobby-name">${escape(p.name)}</span>${p.id === room.selfId ? `<small>you</small>` : ""}${p.connected ? "" : `<small class="offline-tag">offline</small>`}${host ? `<span class="lobby-host" title="Host">${icon("crown")}</span>` : ""}</li>`;
    })
    .join("");
  const open = MAX_PLAYERS - count;
  const vacant = open > 0 ? `<p class="lobby-open">${open} ${open === 1 ? "seat" : "seats"} open · share the invite link</p>` : "";
  const change = isHost
    ? button({ action: "open-custom", label: "Change the menu", cls: "secondary change-menu", body: `${icon("menu")} Change menu` })
    : `<p class="menu-host-note">${icon("crown")} ${escape(nameOf(room, room.hostId))} chooses the menu</p>`;
  const notes = [problem, startProblem !== problem ? startProblem : ""].filter(
    Boolean,
  );
  const startButton = isHost
    ? `<button class="primary coral" type="button" data-action="start"${startProblem ? " disabled" : ""}>${icon("arrow")} Start dinner</button>`
    : `<p class="room-meta" role="status">${icon("crown")} Waiting for ${escape(nameOf(room, room.hostId))} to start</p>`;
  return `<section class="host-panel lobby" data-scroll-key="lobby" aria-label="Table ${escape(room.code)}"><div class="lobby-side" data-scroll-key="lobby-side"><div class="room-code" aria-label="Table code ${escape(room.code.split("").join(" "))}"><small>Table</small>${escape(room.code)}</div><ul class="lobby-players" aria-label="Players, ${count} of ${MAX_PLAYERS}">${seats}</ul>${vacant}
  <div class="copy-row">${button({ action: "copy-link", label: "Copy invite link", cls: "secondary", body: `${icon("link")} Invite link` })}</div>
  ${notes.map((n) => `<p class="lobby-note" role="status">${escape(n)}</p>`).join("")}<div class="lobby-start"><p class="lobby-facts">${TOTAL_ROUNDS} rounds · ${handSizeFor(seatCount)} cards dealt each round · desserts count at the end</p>${startButton}</div></div>${tonightsMenu(room.menu, change)}</section>`;
}

function seatbar(room: RoomView, game: GameView): Region {
  const seats = game.players
    .map((p, i) => {
      const online =
        room.players.find((r) => r.id === p.id)?.connected !== false;
      const me = p.id === room.selfId;
      const calls = game.calls.filter((c) => c.playerId === p.id);
      const callLabel = calls.map((c) => `, ${callAction(c)}`).join("");
      const badges = calls
        .map(
          (c) =>
            `<span class="seat-call${c === game.calls[0] ? " active" : ""}" title="${escape(callText(room, c))}">${icon(CALL_ICON[c.kind])}<b>${c.order}</b></span>`,
        )
        .join("");
      return `<div role="listitem"><button type="button" data-action="inspect-plate" data-key="${escape(p.id)}" class="seat${p.ready ? " ready" : ""}${online ? "" : " offline"}${me ? " me" : ""}" aria-label="Inspect ${escape(p.name)}${me ? " (you)" : ""}, ${p.score} points${p.ready ? ", ready" : ""}${online ? "" : ", offline"}${escape(callLabel)}">${avatar(p.name, i, "", room.players.find((s) => s.id === p.id)?.avatar)}${badges ? `<span class="seat-calls" aria-hidden="true">${badges}</span>` : ""}<span class="name">${escape(p.name)}</span><span class="score">${p.score}</span><span class="dessert-count" title="${p.desserts.length} desserts kept">${dishImage(game.menu.dessert)}<b>${p.desserts.length}</b></span></button></div>`;
    });
  const open = `<nav class="seatbar" role="list" aria-label="Players" data-scroll-key="seats">`;
  const html = `${open}${seats.join("")}</nav>`;
  return { html, key: html, seats: { open, items: seats } };
}

function statusPill(game: GameView): string {
  const total = game.totalRounds || TOTAL_ROUNDS_FALLBACK;
  const dots = Array.from(
    { length: total },
    (_, i) =>
      `<b class="${i + 1 < game.round || game.phase === "finished" ? "done" : i + 1 === game.round ? "current" : ""}"></b>`,
  ).join("");
  const turn =
    game.phase === "finished"
      ? "Final"
      : game.phase === "round-end"
        ? "Round over"
        : `Turn ${game.turn}`;
  return `<div class="status-pill" role="status"><span class="round-dots" aria-hidden="true">${dots}</span><span class="sr-only">Round ${game.round} of ${total},</span><span>${turn}</span></div>`;
}

function platesSummary(game: GameView): string {
  const rows = game.players
    .map(
      (p) =>
        `<li>${escape(p.name)}: ${p.played.length === 0 ? "nothing yet" : escape(p.played.map(cardLabel).join(", "))}${p.desserts.length ? `; desserts ${p.desserts.length}` : ""}</li>`,
    )
    .join("");
  return `<section class="sr-only" aria-label="Plates on the table"><ul>${rows}</ul></section>`;
}

function handList(game: GameView): string {
  if (game.phase !== "draft" || game.myPick !== null) return "";
  const items = game.hand
    .map((c) =>
      button({
        action: "select-card",
        key: c.id,
        label: `${dishName(c.type, c.variant)}${ui.selected === c.id ? ", selected" : ""}`,
        body: escape(dishName(c.type, c.variant)),
        pressed: ui.selected === c.id,
      }),
    )
    .join("");
  return `<div class="a11y-hand${scene === null ? " visible" : ""}" role="group" aria-label="Your tray, pick a dish">${ui.covered ? "" : items}</div>`;
}

function bonusToggles(game: GameView, me: PublicPlayer | undefined): string {
  // S presses the spoon already chosen, else the first one (see tableKeyTarget).
  const spoonKey = ui.spoon !== null && game.bonuses.spoon.includes(ui.spoon) ? ui.spoon : game.bonuses.spoon[0];
  return (["chopsticks", "spoon"] as const)
    .flatMap((kind) => game.bonuses[kind].map((id) => ({ kind, id })))
    .filter(({ kind }) => kind === "spoon" || game.hand.length >= 2)
    .map(({ kind, id }) => {
      const active =
        kind === "chopsticks" ? ui.chopsticks === id : ui.spoon === id;
      const order = me?.played.find((c) => c.id === id)?.as.order;
      return button({
        action: `toggle-${kind}`,
        key: id,
        label: `${DISHES[kind].name}${order ? ` ${order}` : ""}`,
        cls: "bonus-toggle tip tip-up",
        pressed: active,
        shortcut: kind === "spoon" && id === spoonKey ? "S" : undefined,
        body: `${icon(kind === "chopsticks" ? "chopsticks" : "bowl")}${order ? `<span>${order}</span>` : ""}`,
      });
    })
    .join("");
}

function copySelect(me: PublicPlayer | undefined): string {
  const targets = copyTargets(me);
  if (targets.length === 0) return "";
  const chosen = targets.find((t) => t.id === ui.copyId) ?? targets[0];
  const options = targets
    .map(
      (t) =>
        `<option value="${escape(t.id)}"${t.id === chosen?.id ? " selected" : ""}>${escape(cardLabel(t))}</option>`,
    )
    .join("");
  const wasabi =
    chosen &&
    chosen.as.type === "nigiri" &&
    !chosen.flipped &&
    !chosen.onWasabi &&
    emptyWasabiExists(me)
      ? button({
          action: "toggle-wasabi",
          label: "Copy onto wasabi",
          cls: "bonus-toggle tip tip-up",
          pressed: ui.useWasabi,
          body: icon("leaf"),
        })
      : "";
  return `<div class="dock-slot"><label class="sr-only" for="copy-select">Copy which dish</label><select id="copy-select" data-change="copy-target">${options}</select>${wasabi}</div>`;
}

function dockDraft(game: GameView, me: PublicPlayer | undefined): string {
  if (game.myPick !== null) {
    const picked = game.hand.find((c) => c.id === game.myPick);
    const waiting = game.players.filter((p) => !p.ready).map((p) => p.name);
    const wait =
      waiting.length === 0
        ? "Revealing…"
        : waiting.length <= 2
          ? `Waiting for ${waiting.join(" & ")}`
          : `Waiting for ${waiting.length} players`;
    return `<div class="game-dock" role="group" aria-label="Pick placed"><span class="dock-pick">${icon("check")}${escape(picked ? dishName(picked.type, picked.variant) : "Picked")}</span><small class="dock-wait" role="status">${escape(wait)}</small>${button({ action: "unpick", label: "Change my pick", cls: "secondary", body: "Change", shortcut: "C" })}</div>`;
  }
  if (game.hand.length === 0) return "";
  if (ui.covered) {
    return `<button class="tray-access" type="button" data-action="reveal-tray" data-autofocus aria-label="Open your tray">${icon("plate")}<span>Open tray</span></button>`;
  }
  const selected = game.hand.find((c) => c.id === ui.selected);
  const name = selected ? dishName(selected.type, selected.variant) : "";
  const play = selected
    ? `<button class="primary coral play" type="button" data-action="play" aria-label="Play ${escape(name)}" title="${escape(DISHES[selected.type].scoring)}">${icon("check")}<span>Play <b>${escape(name)}</b></span></button>`
    : `<button class="primary coral play" type="button" data-action="play" disabled>Pick a dish</button>`;
  return `<div class="game-dock" role="group" aria-label="Your turn">${bonusToggles(game, me)}${selected?.type === "special-order" ? copySelect(me) : ""}${play}</div>`;
}

function dockWaiting(room: RoomView, game: GameView): string {
  if (game.phase === "round-end" || game.phase === "finished") {
    const isHost = room.hostId === room.selfId;
    const label =
      game.phase === "finished" ? "Final scores" : `Round ${game.round} scores`;
    const next =
      game.phase !== "round-end"
        ? ""
        : isHost
          ? button({
              action: "next-round",
              label: "Start the next round",
              cls: "primary coral",
              body: `${icon("arrow")} Next round`,
              disabled: ui.busy,
            })
          : `<small class="dock-wait" role="status">Waiting for ${escape(nameOf(room, room.hostId))}</small>`;
    return `<div class="game-dock" role="group" aria-label="${label}">${button({ action: "open-scores", label: `Show ${label}`, cls: "secondary", body: `${icon("crown")} Scores` })}${next}</div>`;
  }
  const waiting = game.waitingFor;
  if (!waiting || waiting === room.selfId) return "";
  const [call] = game.calls;
  const asked =
    call?.kind === "spoon" && call.ask !== undefined && call.playerId !== waiting
      ? `${icon("bowl")} ${escape(nameOf(room, call.playerId))} asks for ${escape(askLabel(call.ask))}. `
      : "";
  return `<div class="game-dock quiet" role="status">${asked}${escape(nameOf(room, waiting))} is choosing…</div>`;
}

/** The host may end a game in progress (a finished one goes back with Back to the lobby). */
function canEndGame(room: RoomView, game: GameView): boolean {
  return room.hostId === room.selfId && game.phase !== "finished";
}

function gameScreen(
  room: RoomView,
  game: GameView,
  voiceState: Readonly<VoiceState>,
): Region[] {
  const me = game.players.find((p) => p.id === room.selfId);
  const dock =
    game.phase === "draft" ? dockDraft(game, me) : dockWaiting(room, game);
  return [
    region(topbar(statusPill(game), true, voiceState, canEndGame(room, game))),
    seatbar(room, game),
    region(dock),
    region(lookHint(dock)),
    region(handList(game)),
    region(platesSummary(game)),
  ];
}

/* ------------------------------------------------------------------------------------------------
 * Dialogs
 * ---------------------------------------------------------------------------------------------- */

type DialogId =
 "choice" | "leave" | "end" | "voice" | "custom" | "menu" | "scores" | "plate";

/** `title` is trusted HTML (callers escape names). `close` makes the shade and an X dismiss it. */
function dialogShell(
  id: DialogId,
  title: string,
  body: string,
  close?: string,
  describedBy?: string,
  scrollKey = `dialog-${id}`,
): string {
  const x = close
    ? `<button type="button" class="close-button dialog-close" data-action="${close}" aria-label="Close">${icon("close")}</button>`
    : "";
  return `<div class="modal-shade"${close ? ` data-action="${close}"` : ""}><section class="choice-card" role="dialog" aria-modal="true" aria-labelledby="dlg-title"${describedBy ? ` aria-describedby="${describedBy}"` : ""} data-dialog="${id}" data-scroll-key="${escape(scrollKey)}" data-panel>${x}<h2 id="dlg-title" tabindex="-1"${id === "choice" ? " data-autofocus" : ""}>${title}</h2>${body}</section></div>`;
}

function cardButton(
  card: { id: string; type: DishKey; variant?: number },
  opts: {
    action: string;
    selected?: boolean;
    disabled?: boolean;
    label?: string;
    text?: string;
  },
): string {
  const name = dishName(card.type, card.variant);
  return `<button type="button" data-action="${opts.action}" data-key="${escape(card.id)}"${opts.selected === undefined ? "" : ` aria-pressed="${opts.selected}"`}${opts.disabled ? " disabled" : ""} aria-label="${escape(opts.label ?? name)}" class="${opts.selected ? "selected" : ""}">${dishChip(card.type, card.variant)}<span>${escape(opts.text ?? name)}</span></button>`;
}

function plateDialog(game: GameView): string {
  const player = game.players.find((p) => p.id === ui.inspectedPlayer);
  if (!player) return "";
  const tile = (type: DishKey | "flipped", variant: number | undefined, label: string) =>
    `<article class="plate-tile">${dishChip(type, variant)}<span>${escape(label)}</span></article>`;
  const dishes = player.played
    .map((card) =>
      card.flipped
        ? tile("flipped", undefined, playedLabel(card))
        : tile(card.as.type, card.as.variant, `${playedLabel(card)}${card.onWasabi ? " ×3" : ""}`),
    )
    .join("");
  const desserts = player.desserts
    .map((card) => tile(card.type, card.variant, dishName(card.type, card.variant)))
    .join("");
  return dialogShell(
    "plate",
    `${escape(player.name)} <span class="dlg-score" aria-label="${player.score} points">${player.score}</span>`,
    `${dishes ? `<div class="choice-grid">${dishes}</div>` : "<p>No dishes yet.</p>"}${desserts ? `<div class="menu-section-title">${icon("star")} Desserts</div><div class="choice-grid">${desserts}</div>` : ""}`,
    "close-plate",
  );
}

/**
 * Pending special choices. Single-dish choices commit on the tap itself; only the
 * multi-select takeout box needs a confirm button. Focus starts on the title so a
 * stray key press cannot commit a dish.
 */
function choiceDialog(room: RoomView, choice: ChoiceView): string {
  const title = (name: string, text: string) => `${icon(name)} ${escape(text)}`;
  // The host can still stop the game from a choice that would otherwise keep the table options out of reach.
  const end =
    room.hostId === room.selfId
      ? `<div class="tally-links">${button({ action: "end-game", label: "End game for everyone", cls: "small-button", body: "End game", disabled: !connection.isSeated })}</div>`
      : "";
  // Keyed by the pending choice: a rebuild of the same one keeps its scroll, the next one starts at the top.
  const scrollKey = room.game ? `choice-${choiceIdentity(room.game)}` : "choice";
  const choiceShell = (heading: string, content: string) => dialogShell("choice", heading, content + end, undefined, undefined, scrollKey);
  const grid = (label: string, cells: string) =>
    `<div class="choice-grid" role="group" aria-label="${escape(label)}">${cells}</div>`;
  switch (choice.kind) {
    case "chopsticks":
      return choiceShell(
        title("chopsticks", "Take a second dish"),
        grid(
          "Second dish",
          choice.options
            .map((c) => cardButton(c, { action: "choose", label: `Take ${dishName(c.type, c.variant)}` }))
            .join(""),
        ),
      );
    case "spoon": {
      const types = [...new Set(choice.asks.map((a) => a.type))];
      const groups = types
        .map((type) => {
          const buttons = choice.asks
            .map((ask, index) => ({ ask, index }))
            .filter(({ ask }) => ask.type === type)
            .map(
              ({ ask, index }) =>
                `<button type="button" data-action="choose-ask" data-key="${index}" aria-label="Ask for ${escape(askLabel(ask))}"><span>${escape(askLabel(ask))}</span></button>`,
            )
            .join("");
          return `<div class="choice-group">${dishChip(type)}<span>${escape(DISHES[type].name)}</span></div><div class="choice-grid ask-grid">${buttons}</div>`;
        })
        .join("");
      return choiceShell(
        title("bowl", "Ask for a dish"),
        `<p>The nearest player to your left who has it hands it over.</p><div class="scroll-content" data-scroll-key="${escape(scrollKey)}-asks">${groups}</div>`,
      );
    }
    case "menu":
      return choiceShell(
        title("menu", "Order one dish"),
        grid(
          "Drawn dishes",
          choice.drawn
            .map((c) => {
              const ok = choice.choosable.includes(c.id);
              const name = dishName(c.type, c.variant);
              return cardButton(c, {
                action: "choose",
                disabled: !ok,
                label: ok ? `Order ${name}` : `${name}, cannot be ordered`,
              });
            })
            .join(""),
        ),
      );
    case "copy":
      return choiceShell(
        title("star", "Copy a dish"),
        grid(
          "Dishes you can copy",
          choice.targets
            .map((c) =>
              cardButton(
                { id: c.id, type: c.as.type, variant: c.as.variant },
                {
                  action: "choose",
                  label: `Copy ${cardLabel(c)}`,
                  text: c.onWasabi ? `${dishName(c.as.type, c.as.variant)} on wasabi` : undefined,
                },
              ),
            )
            .join(""),
        ),
      );
    case "takeout": {
      const cells = choice.options
        .map((c) =>
          cardButton(
            { id: c.id, type: c.as.type, variant: c.as.variant },
            {
              action: "toggle-takeout",
              selected: ui.choiceSel.includes(c.id),
              label: cardLabel(c),
              text: c.onWasabi ? `${dishName(c.as.type, c.as.variant)} on wasabi` : undefined,
            },
          ),
        )
        .join("");
      const count = ui.choiceSel.length;
      return choiceShell(
        title("plate", "Box dishes"),
        `<p>Each boxed dish scores 2 instead.</p>${grid("Dishes to box", cells)}<div class="actions"><button class="primary coral" type="button" data-action="confirm-choice">${icon("check")} ${count === 0 ? "Keep all" : `Box ${count}`}</button></div>`,
      );
    }
    case "give":
      return choiceShell(
        title("bowl", `${nameOf(room, choice.to)} asks for ${askLabel(choice.ask)}`),
        grid(
          "Choose which dish to hand over",
          choice.options
            .map((c) => cardButton(c, { action: "choose", label: `Hand over ${dishName(c.type, c.variant)}` }))
            .join(""),
        ),
      );
    default: {
      const exhaustive: never = choice;
      return exhaustive;
    }
  }
}

function scoreDialog(room: RoomView, game: GameView): Region {
  const plan = scoreShow.plan;
  if (!plan) return region("");
  const isHost = room.hostId === room.selfId;
  const at = (elapsed: number) =>
    tallyMarkup(plan, {
      elapsed,
      selfId: room.selfId,
      avatars: new Map(room.players.map((p) => [p.id, p.avatar])),
    });
  const tally = at(scoreShow.elapsed());
  const host = escape(nameOf(room, room.hostId));
  const action = plan.final
    ? isHost
      ? `<button class="primary coral" type="button" data-action="back-lobby" data-autofocus>${icon("arrow")} Back to the lobby</button>`
      : `<p class="vote-line" role="status">Waiting for ${host} to reset the table.</p>`
    : isHost
      ? `<button class="primary coral" type="button" data-action="next-round" data-autofocus${ui.busy ? " disabled" : ""}>${icon("arrow")} Next round</button>`
      : `<p class="vote-line" role="status">Waiting for ${host} to start round ${game.round + 1}.</p>`;
  const skip = tally.settled
    ? ""
    : `<button class="small-button" type="button" data-action="skip-tally">Skip to totals</button>`;
  const card = (t: TallyMarkup) =>
    `<div class="modal-shade"><section class="score-card tally-card${t.settled ? " settled" : ""}" style="${t.style}" role="dialog" aria-modal="true" aria-labelledby="dlg-title" data-dialog="scores" data-panel>${t.head}${t.board}<div class="tally-actions">${action}</div><div class="tally-links">${skip}<button class="small-button" type="button" data-action="close-scores">Look at the table</button></div></section></div>`;
  const html = card(tally);
  // A live tally's markup only moves with its clock (animation offset, running totals, fills). Keyed without the clock,
  // the open card keeps its nodes: its CSS animations already run on that timeline and paintTally keeps the totals.
  return tally.settled ? region(html) : { html, key: card(at(0)) };
}

/**
 * What leaving does to the seat now: kept (reserved for this device) while a game is in progress, released from the
 * lobby, or held for a while when offline (nothing reaches the table until the lobby grace runs out).
 */
type LeavePromise = "kept" | "released" | "held";

function leavePromise(room: RoomView | null): LeavePromise {
  // Offline, the view may be old (the game could have ended meanwhile): promise only what holds either way.
  if (!connection.isSeated) return "held";
  return room?.game != null && room.game.phase !== "finished" ? "kept" : "released";
}

/** After a refused Leave: what confirming again would do to the seat now. */
const RETRY_LEAVE: Record<LeavePromise, string> = {
  kept: "Leave again to step away; your seat stays reserved.",
  released: "Confirm Leave again to give up your seat.",
  held: "You are offline; try again once you are back.",
};

const LEAVE_NOTE: Record<LeavePromise, string> = {
  kept: "Your seat stays reserved on this device.",
  released: "You give up your seat at this table.",
  held: "You are offline: come back soon and you can try to reclaim your seat.",
};

/** The confirmed leave is out: its dialog cannot be dismissed meanwhile (the player is leaving either way). */
let leavingTable = false;

function leaveDialog(): string {
  const stay = leavingTable ? " disabled" : " data-autofocus";
  return dialogShell(
    "leave",
    leavingTable ? "Leaving the table…" : "Leave the table?",
    `<p id="leave-warning">${LEAVE_NOTE[ui.leavePromise]}</p><div class="actions"><button class="secondary" type="button" data-action="cancel-leave"${stay}>Stay</button><button class="primary coral" type="button" data-action="confirm-leave"${ui.busy || leavingTable ? " disabled" : ""}>${icon("exit")} ${leavingTable ? "Leaving…" : "Leave"}</button></div>`,
    leavingTable ? undefined : "cancel-leave",
    "leave-warning",
  );
}

/** Not while another request is out, nor before a dropped connection has reclaimed the seat (it would go unseated). */
function canConfirmEnd(): boolean {
  return !ui.busy && !ending && connection.isSeated;
}

/** The end request is out: the confirmation cannot be dismissed (the game is about to go). */
let ending = false;
/** The End game request out (see confirm-end), retired by the lobby view or a lost seat before it settles. */
let endRequest: object | null = null;

function endDialog(): string {
  const keep = ending ? " disabled" : " data-autofocus";
  return dialogShell(
    "end",
    // While the request is out its heading (which then holds focus) says so too, even scrolled on a short screen.
    ending ? "Ending the game…" : "End the game for everyone?",
    `<p id="end-warning">Scores so far are dropped and the whole table goes back to the lobby.</p><div class="actions"><button class="secondary" type="button" data-action="cancel-end" data-key="keep"${keep}>Keep playing</button><button class="primary coral" type="button" data-action="confirm-end"${canConfirmEnd() ? "" : " disabled"}>${icon("stop")} ${ending ? "Ending…" : "End game"}</button></div>`,
    ending ? undefined : "cancel-end",
    "end-warning",
  );
}

function voiceDialog(): string {
  return dialogShell(
    "voice",
    `${icon("mic")} Talk with the table?`,
    `<p>Your microphone is shared live only with players at this table. Your browser will ask for permission. Mute or leave any time.</p><div class="actions"><button class="secondary" type="button" data-action="voice-cancel">Not now</button><button class="primary coral" type="button" data-action="voice-allow" data-autofocus>${icon("mic")} Allow microphone</button></div>`,
    "voice-cancel",
  );
}

function activeDialog(room: RoomView | null): DialogId | null {
  const game = room?.game ?? null;
  // A confirmed leave being sent stays on top until it settles (a choice revealed meanwhile waits behind it).
  if (room && ui.leaveAsk && leavingTable) return "leave";
  if (ui.endAsk !== null) return "end";
  if (game?.choice) return "choice";
  if (room && ui.leaveAsk) return "leave";
  if (ui.voiceAsk) return "voice";
  if (room && ui.customOpen) return "custom";
  if (ui.menuOpen) return "menu";
  if (game && ui.inspectedPlayer) return "plate";
  if (
    game &&
    ui.scoresOpen &&
    (game.phase === "round-end" || game.phase === "finished")
  )
    return "scores";
  return null;
}

/** Sound for a dialog appearing or going away. The menu, the tally's own opening and the voice prompt's end (allow gives voiceOn, cancel a click) have their own cues. */
function dialogCue(from: DialogId | null, to: DialogId | null): SfxName | null {
  // End game opened over a pending choice, and cancelled back to it, sound like any confirmation opening and closing.
  if (from === "choice" && to === "end") return "open";
  if (from === "end" && to === "choice") return "close";
  if (from !== null && to !== null) return null;
  const id = to ?? from;
  if (id === "menu" || (id === "scores" && to !== null)) return null;
  if (id === "voice" && to === null) return null;
  if (to === "choice") return "prompt";
  if (to !== null) return "open";
  return id === "choice" ? null : "close";
}

function dialogRegion(id: DialogId | null, room: RoomView | null): Region {
  switch (id) {
    case null:
      return region("");
    case "choice":
      return region(room?.game?.choice ? choiceDialog(room, room.game.choice) : "");
    case "leave":
      return region(room ? leaveDialog() : "");
    case "end":
      return region(endDialog());
    case "voice":
      return region(voiceDialog());
    case "custom":
      return region(room ? menuPlanner(ui.customDraft, playerCountForMenu(room)) : "");
    case "menu":
      return region(
        paperMenu(menuDishes(room?.game?.menu ?? room?.menu ?? DEFAULT_MENU)),
      );
    case "scores":
      return room?.game ? scoreDialog(room, room.game) : region("");
    case "plate":
      return region(room?.game ? plateDialog(room.game) : "");
    default: {
      const exhaustive: never = id;
      return exhaustive;
    }
  }
}

/* ------------------------------------------------------------------------------------------------
 * Render, focus and scene sync
 * ---------------------------------------------------------------------------------------------- */

interface FocusSnapshot {
  fid: string;
  selection: [number, number] | null;
}

/** Finds "the same control" in the next render: a selector for its action and key, or its id. */
function fidOf(el: HTMLElement): string {
  const { action, key } = el.dataset;
  if (action === undefined) return el.id ? `#${CSS.escape(el.id)}` : "";
  return `[data-action="${CSS.escape(action)}"]${key === undefined ? ":not([data-key])" : `[data-key="${CSS.escape(key)}"]`}`;
}

function captureFocus(): FocusSnapshot | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !uiEl.contains(active)) return null;
  const fid = fidOf(active);
  if (!fid) return null;
  const selection: [number, number] | null =
    active instanceof HTMLInputElement &&
    active.selectionStart !== null &&
    active.selectionEnd !== null
      ? [active.selectionStart, active.selectionEnd]
      : null;
  return { fid, selection };
}

function revealControlFocus(event: FocusEvent): void {
  if (event.target instanceof HTMLElement && event.target.matches(".seatbar .seat, .buddy-grid input:focus-visible"))
    event.target.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function findByFid(root: ParentNode, fid: string): HTMLElement | null {
  const found = root.querySelector(fid);
  return found instanceof HTMLElement ? found : null;
}

/**
 * One top-level piece of #ui. Its nodes stay from render to render while `key` is unchanged (normally the html
 * itself); the seat rail also lists its seats, so a peer update swaps only the seats that changed.
 */
interface Region {
  html: string;
  key: string;
  seats?: { open: string; items: readonly string[] };
}

const region = (html: string): Region => ({ html, key: html });

/** What #ui holds, region by region. A null key forces the region to be parsed again. */
interface ShownRegion extends Omit<Region, "key"> {
  key: string | null;
  nodes: ChildNode[];
}

let shown: ShownRegion[] = [];
const parser = document.createElement("template");

/** Parses into `parser.content`, ready to be moved into #ui. */
function parse(html: string): ChildNode[] {
  parser.innerHTML = html;
  return [...parser.content.childNodes];
}

/** A control the player changed differs from its markup, and a render has always reset it: so does a reparse. */
function pristine(nodes: readonly ChildNode[]): boolean {
  for (const node of nodes) {
    if (!(node instanceof Element)) continue;
    for (const el of node.querySelectorAll("input, select, textarea")) {
      if (el instanceof HTMLSelectElement) {
        if ([...el.options].some((o) => o.selected !== o.defaultSelected)) return false;
      } else if (el instanceof HTMLInputElement) {
        if (el.value !== el.defaultValue || el.checked !== el.defaultChecked) return false;
      } else if (el instanceof HTMLTextAreaElement && el.value !== el.defaultValue) return false;
    }
  }
  return true;
}

/**
 * Markup changed outside render, in place, from `from` to `to` (see showMusicChange): the cached key follows (patchUi
 * compares keys only), so the next render keeps those nodes. Says whether every region holding `el` had that markup.
 */
function rekeyRegions(el: Element, from: string, to: string): boolean {
  let all = true;
  for (const r of shown) {
    if (!r.nodes.some((n) => n.contains(el))) continue;
    if (r.key === null || !r.key.includes(from)) {
      all = false;
      continue;
    }
    r.key = r.key.split(from).join(to);
  }
  return all;
}

/** The DOM changed outside render (see the more-panel's outside click): the region holding `el` is parsed again. */
function staleRegion(el: Element): void {
  for (const r of shown) if (r.nodes.some((n) => n.contains(el))) r.key = null;
}

/** Scroll offsets by data-scroll-key, of the scroll areas a patch took out (see restoreScrolls). */
type Scrolls = Map<string, { top: number; left: number }>;

/** A region a patch keeps: its nodes, and the seats to swap in them when only seats changed (see planRegion). */
interface KeptRegion {
  nodes: ChildNode[];
  seats?: { rail: Element; items: readonly string[]; was: readonly string[] };
}

/**
 * What a patch does with one region: keeps its nodes (null: parses it again). Same rail and seat count: only the
 * seats whose markup changed are parsed and swapped in place.
 */
function planRegion(was: ShownRegion | undefined, want: Region): KeptRegion | null {
  if (!was || was.key === null || !pristine(was.nodes)) return null;
  if (was.key === want.key) return { nodes: was.nodes };
  const rail = was.nodes[0];
  const before = was.seats;
  const after = want.seats;
  if (
    !before ||
    !after ||
    was.nodes.length !== 1 ||
    !(rail instanceof Element) ||
    before.open !== after.open ||
    before.items.length !== after.items.length ||
    rail.children.length !== after.items.length
  )
    return null;
  return { nodes: was.nodes, seats: { rail, items: after.items, was: before.items } };
}

/** The scroll areas (data-scroll-key) in `node`, itself included. */
function scrollAreas(node: Element): HTMLElement[] {
  const inside = [...node.querySelectorAll<HTMLElement>("[data-scroll-key]")];
  return node instanceof HTMLElement && node.dataset.scrollKey !== undefined ? [node, ...inside] : inside;
}

/**
 * Brings #ui to the markup of `next`: the same DOM a full `innerHTML` of the joined html gives, but only regions (or
 * seats) whose key changed are parsed again. The others keep their nodes, with focus, scroll, hover and running
 * animations, and cost no new style, layout or paint. Returns the scroll offsets of the areas it took out.
 */
function patchUi(next: readonly Region[]): Scrolls {
  const tracked = shown.reduce((n, r) => n + r.nodes.length, 0);
  const reset =
    next.length !== shown.length ||
    uiEl.childNodes.length !== tracked ||
    shown.some((r) => r.nodes.some((n) => n.parentNode !== uiEl));
  const plan = next.map((want, i) => (reset ? null : planRegion(shown[i], want)));
  // Scroll offsets are read before the first write, and only of the areas about to go: reading one that stays would
  // lay out the previous render's changes on the spot (a click and a socket message often land before one frame),
  // which the frame then lays out again with this render's.
  const scrolls: Scrolls = new Map();
  const going = reset ? [uiEl] : shown.flatMap((r, i) => (plan[i] ? [] : r.nodes));
  for (const node of going)
    if (node instanceof Element)
      for (const el of scrollAreas(node)) scrolls.set(el.dataset.scrollKey ?? "", { top: el.scrollTop, left: el.scrollLeft });
  if (reset) {
    uiEl.replaceChildren();
    shown = [];
  }
  const out: ShownRegion[] = [];
  // Back to front: everything after the region in hand is final, so `ref` is where its nodes go.
  let ref: ChildNode | null = null;
  for (let i = next.length - 1; i >= 0; i -= 1) {
    const want = next[i]!;
    const kept = plan[i];
    let nodes: ChildNode[];
    if (kept) {
      nodes = kept.nodes;
      if (kept.seats) swapSeats(kept.seats);
    } else {
      for (const node of shown[i]?.nodes ?? []) node.remove();
      nodes = parse(want.html);
      uiEl.insertBefore(parser.content, ref);
    }
    out[i] = { ...want, nodes };
    ref = nodes[0] ?? ref;
  }
  shown = out;
  return scrolls;
}

function swapSeats({ rail, items, was }: NonNullable<KeptRegion["seats"]>): void {
  const seats = [...rail.children];
  items.forEach((item, s) => {
    if (item === was[s]) return;
    parse(item);
    seats[s]!.replaceWith(parser.content);
  });
}

/**
 * Scroll areas marked data-scroll-key (the lobby's columns, the menu planner's body and set menus, the seat rail)
 * that a patch parsed again start where the old ones were: they would otherwise jump back to the start on every pick
 * or join.
 */
function restoreScrolls(before: Scrolls): void {
  if (before.size === 0) return;
  for (const el of uiEl.querySelectorAll<HTMLElement>("[data-scroll-key]")) {
    const was = before.get(el.dataset.scrollKey ?? "");
    if (!was) continue;
    el.scrollTop = was.top;
    el.scrollLeft = was.left;
  }
}

function revealSelectedAvatar(): void {
  const picker = uiEl.querySelector<HTMLElement>(".buddy-grid");
  if (!picker || picker.scrollWidth <= picker.clientWidth) return;
  const selected = picker.querySelector("input:checked");
  if (!selected) return;
  const frame = picker.getBoundingClientRect();
  const tile = selected.getBoundingClientRect();
  const left = tile.left - frame.left - 4;
  const right = tile.right - frame.right + 4;
  if (left < 0) picker.scrollLeft += left;
  else if (right > 0) picker.scrollLeft += right;
}

const FOCUSABLE =
  'button:not([disabled]),input:not([disabled]),select:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])';

let lastDialog: DialogId | null = null;
let returnFocusFid: string | null = null;
/** How focus given back to that control arrives (see keyboardFocus): as it had reached it, or as keys or clicks since. */
let returnFocusKeyboard = false;
/** The parts of a choice dialog that scroll: the dialog and its list of asks. */
const choiceScrollers = (dialog: HTMLElement): HTMLElement[] => [dialog, ...dialog.querySelectorAll<HTMLElement>(".scroll-content")];

/** One pending choice: its options and the bonus call under way (two Takeout Boxes can offer the same dishes). */
function choiceIdentity(game: GameView): string {
  return `${choiceKeyOf(game)}#${game.calls[0]?.order ?? ""}`;
}

/** The pending choice the last render showed (see render): a different one gets its own focus start. */
let lastChoiceShown: string | null = null;

/** The control of a pending choice that opened End game over it, and that choice (see render). */
let choiceFocus: { fid: string; choice: string; scrolls: number[] } | null = null;

function firstFocusIn(dialog: HTMLElement): HTMLElement | null {
  const preferred = dialog.querySelector("[data-autofocus]");
  if (preferred instanceof HTMLElement && !preferred.matches(":disabled"))
    return preferred;
  const first = dialog.querySelector(FOCUSABLE);
  const heading = dialog.querySelector("h2");
  return first instanceof HTMLElement
    ? first
    : heading instanceof HTMLElement
      ? heading
      : null;
}

/** The music choice the toggles show (see showMusicChange). */
let renderedMusicMuted = music.muted;

/**
 * The paper menu's header stays put while the dishes scroll (data-head-fixed, see .paper-menu in style.css) whenever
 * every dish still fits below it (the last one with what lies under it at the end: its bottom margin and the dialog's
 * bottom padding) and the dialog does not scroll sideways: measured, since a wrapped title, zoomed text or a short or
 * narrow window all change that. Its height also sets the menu's scroll-padding-top, so keyboard paging steps by the
 * view below it.
 */
function fitMenuHeader(paper: HTMLElement): void {
  const header = paper.querySelector<HTMLElement>("header");
  if (!header) return;
  // Exact layout heights (every box is border-box; offsetHeight would round to whole pixels, and a bounding box would
  // carry the opening animation's scale).
  const height = (el: Element): number => parseFloat(getComputedStyle(el).height);
  const style = getComputedStyle(paper);
  const head = height(header);
  const room = height(paper) - parseFloat(style.borderTopWidth) - parseFloat(style.borderBottomWidth) - head;
  const rows = [...paper.querySelectorAll<HTMLElement>(".dish-row")];
  const last = rows.length - 1;
  // Under the last dish at the end of the scroll: its bottom margin and the dialog's bottom padding.
  const tail = (row: HTMLElement): number =>
    parseFloat(getComputedStyle(row).marginBottom) + parseFloat(style.paddingBottom);
  // A dialog too narrow for its dishes scrolls sideways too: its horizontal scrollbar takes part of that room, and the
  // header scrolls away with the dishes. (Layout rounds sizes to 1/64 px, so a dish that fits can measure a hair over
  // the room: 0.02 px of slack, invisible.)
  const fits =
    paper.scrollWidth <= paper.clientWidth &&
    rows.every((row, i) => height(row) + (i === last ? tail(row) : 0) <= room + 0.02);
  paper.toggleAttribute("data-head-fixed", fits);
  paper.style.setProperty("--menu-head", `${head}px`);
}
// The paper, its header and its dish rows (a font swap can rewrap one) report together: the menu is measured once.
const menuHeaderObserver = new ResizeObserver(() => {
  if (watchedMenu) fitMenuHeader(watchedMenu);
});
let watchedMenu: HTMLElement | null = null;

/** After a render: the menu shown (a new one, or none) is the one measured. */
function watchMenuHeader(paper: HTMLElement | null): void {
  if (paper === watchedMenu) return;
  menuHeaderObserver.disconnect();
  watchedMenu = paper;
  const header = paper?.querySelector("header");
  if (!paper || !header) return;
  // Border boxes: padding changes too (the compact rule's) change what is measured, even where a content box keeps
  // its size.
  const box: ResizeObserverOptions = { box: "border-box" };
  menuHeaderObserver.observe(paper, box);
  menuHeaderObserver.observe(header, box);
  for (const row of paper.querySelectorAll(".dish-row")) menuHeaderObserver.observe(row, box);
}

let watchedLanding: { toolbar: HTMLElement; heading: HTMLElement; form: HTMLFormElement } | null = null;

function measureLandingOverlay() {
  if (!watchedLanding) return null;
  const { toolbar, heading, form } = watchedLanding;
  const formRect = form.getBoundingClientRect();
  const headingRect = heading.getBoundingClientRect();
  const headingRight = headingRect.left + Math.max(headingRect.width, heading.scrollWidth);
  const covered = headingRight > formRect.left && headingRect.left < formRect.right &&
    headingRect.bottom > formRect.top && headingRect.top < formRect.bottom;
  heading.style.opacity = covered ? "0" : "";
  const toolbarBottom = toolbar.getBoundingClientRect().bottom;
  return {
    top: covered ? toolbarBottom : Math.max(toolbarBottom, headingRect.bottom),
    formLeft: formRect.left,
    formTop: formRect.top,
  };
}

function refreshLandingOverlay(): void {
  const overlay = measureLandingOverlay();
  scene?.setLandingOverlay(overlay);
}

const landingObserver = new ResizeObserver(refreshLandingOverlay);

function watchLandingOverlay(active: boolean): void {
  const toolbar = active ? uiEl.querySelector<HTMLElement>(".topbar") : null;
  const heading = active ? uiEl.querySelector<HTMLElement>(".hero-copy h1") : null;
  const form = active ? uiEl.querySelector<HTMLFormElement>("#entry-form") : null;
  if ((watchedLanding?.toolbar ?? null) === toolbar && (watchedLanding?.heading ?? null) === heading &&
      (watchedLanding?.form ?? null) === form) return;
  landingObserver.disconnect();
  watchedLanding = toolbar && heading && form ? { toolbar, heading, form } : null;
  if (watchedLanding) {
    for (const element of Object.values(watchedLanding)) landingObserver.observe(element, { box: "border-box" });
  }
  refreshLandingOverlay();
}

function render(): void {
  renderedMusicMuted = music.muted;
  const state = connection.state;
  const room = state.view;
  const game = room?.game ?? null;
  const voiceState = voice.state;

  const fresh = state.link === "online" && !state.resuming;
  if (room && game) {
    ui.rosterCount = null;
    reconcileGameState(room, game, fresh);
  } else {
    ui.inspectedPlayer = null;
    ui.trayKey = "";
    ui.scoreKey = "";
    ui.revealMark = null;
    ui.seen = room && fresh ? { kind: "lobby" } : { kind: "none" };
    const roster = room && fresh ? room.players.length : null;
    if (roster !== null && ui.rosterCount !== null && roster !== ui.rosterCount)
      sfx.play(roster > ui.rosterCount ? "join" : "leave");
    ui.rosterCount = roster;
    scoreShow.track("", null, false);
    fx.clear();
  }

  if (ui.customOpen && !(room && !game && room.hostId === room.selfId))
    ui.customOpen = false;
  const dialog = activeDialog(room);
  if (dialog) ui.moreOpen = false;
  const focus = captureFocus();
  const railBefore = uiEl.querySelector(".seatbar");
  // Only with focus in the rail: focus given back to a seat pans the rail to it (see revealControlFocus). Read at
  // any other time, it would lay out the previous render's changes on the spot, for nothing.
  const seatScroll = railBefore?.contains(document.activeElement) ? railBefore.scrollLeft : null;
  const wasOpen = lastDialog;

  let screen: Region[];
  let screenClass: string;
  if (!room) {
    screen = [region(topbar(brand, false, voiceState)), region(landing(state))];
    screenClass = "landing-screen";
  } else if (!game) {
    screen = [region(topbar(brand, true, voiceState)), region(lobby(room))];
    screenClass = "lobby-screen";
  } else {
    screen = gameScreen(room, game, voiceState);
    screenClass = "game-screen";
  }
  const banner =
    room && (state.link !== "online" || state.resuming)
      ? `<div class="reconnect-banner" role="status">${state.link === "offline" || state.resuming ? "Reconnecting to the table…" : "Connecting…"}</div>`
      : "";
  const screenClassName = `${screenClass}${ui.busy ? " connecting" : ""}`;
  if (uiEl.className !== screenClassName) uiEl.className = screenClassName;
  const avatarsBefore = uiEl.querySelector('[data-scroll-key="landing-avatars"]');
  const morePanelBefore = uiEl.querySelector("#more-panel");
  const scrolls = patchUi([...screen, region(banner), dialogRegion(dialog, room)]);
  watchLookHint();
  restoreScrolls(scrolls);
  if (!room && !avatarsBefore) revealSelectedAvatar();
  const seatRail = uiEl.querySelector(".seatbar");
  if (dialog !== null && wasOpen === dialog)
    uiEl.querySelector(".modal-shade")?.classList.add("steady");
  const paper = uiEl.querySelector<HTMLElement>(".paper-menu");
  watchMenuHeader(paper);
  if (paper) {
    // The open menu's nodes outlive renders: its motion is set outright, not only added to a fresh copy.
    paper.classList.toggle("leaving", ui.menuClosing);
    // (Only the motion: --menu-head keeps keyboard paging right while it leaves.)
    if (ui.menuClosing) paper.style.removeProperty("animation");
    else if (wasOpen === "menu") paper.style.animation = "none";
  }

  if (wasOpen !== dialog) {
    const cue = dialogCue(wasOpen, dialog);
    if (cue) sfx.play(cue);
  }

  const shownChoice = dialog === "choice" && game ? choiceIdentity(game) : null;
  const choiceChanged = shownChoice !== null && lastChoiceShown !== null && shownChoice !== lastChoiceShown;
  lastChoiceShown = shownChoice;
  // Focus management: dialogs trap focus, closing returns it, everything else keeps its element.
  const dialogEl = uiEl.querySelector("[role=dialog]");
  if (dialog && dialogEl instanceof HTMLElement) {
    if (wasOpen !== dialog) {
      if (wasOpen === null) {
        returnFocusFid = focus?.fid ?? null;
        returnFocusKeyboard = keyboardFocus;
      }
      // End game opened from a pending choice: cancelling it lands back on the control it was opened from.
      // Only into the same choice: a new one that arrived meanwhile starts at its heading, as every choice does.
      const same = wasOpen === "end" && dialog === "choice" && game !== null && choiceFocus?.choice === choiceIdentity(game);
      // A disabled opener (End game while the link is down) cannot hold focus: the choice starts at its heading then.
      const opener = same && choiceFocus ? findByFid(dialogEl, choiceFocus.fid) : null;
      const resume = opener && !opener.matches(":disabled") ? opener : null;
      const scrolls = choiceFocus?.scrolls ?? [];
      if (wasOpen === "end") choiceFocus = null;
      // Back to the same choice: its scroll and the button it was left from. If that button is gone (no longer host)
      // it starts over at its visible heading.
      if (resume) {
        choiceScrollers(dialogEl).forEach((el, i) => (el.scrollTop = scrolls[i] ?? 0));
        // The saved offsets come first; focus still scrolls the button into view if they no longer show it (the
        // screen turned meanwhile).
        resume.focus();
      } else firstFocusIn(dialogEl)?.focus({ preventScroll: true });
    } else if (focus) {
      // A control that became disabled (End game while the link is down) cannot hold focus, and a new pending choice
      // (a second Takeout Box with the same dishes) starts at its heading like any other.
      const again = choiceChanged ? null : findByFid(dialogEl, focus.fid);
      // The control stays where it was (still focused when the patch kept it: a focus call would only recompute
      // styles on the spot); a fallback (its heading) is brought into view, as the old control may have been
      // scrolled far down.
      if (again && !again.matches(":disabled")) {
        if (again !== document.activeElement) again.focus({ preventScroll: true });
      } else firstFocusIn(dialogEl)?.focus();
    } else firstFocusIn(dialogEl)?.focus({ preventScroll: true });
  } else if (wasOpen !== null) {
    const back = returnFocusFid ? findByFid(uiEl, returnFocusFid) : null;
    back?.focus({ preventScroll: true });
    if (back && document.activeElement === back) {
      keyboardFocus = returnFocusKeyboard;
      focusArrivedOn = returnFocusFid ?? "";
    }
    returnFocusFid = null;
  } else if (focus) {
    const again = findByFid(uiEl, focus.fid);
    if (again) {
      // Still focused when the patch kept it: a focus call would only recompute styles on the spot.
      if (again !== document.activeElement) again.focus({ preventScroll: true });
      if (focus.selection && again instanceof HTMLInputElement)
        again.setSelectionRange(focus.selection[0], focus.selection[1]);
      // A rebuilt Table options can push the row out of its scrolled panel (End game appears after a host change);
      // a panel that was only reused keeps the player's own scrolling.
      const panel = again.closest("#more-panel");
      if (panel && panel !== morePanelBefore) again.scrollIntoView({ block: "nearest" });
    }
  }
  // The focused control (or a dialog that just closed, and its opener) went with the game the host ended: land in the
  // lobby, not on the body.
  const lobbyEl = (focus || wasOpen !== null) && room && !game && !dialog && document.activeElement === document.body ? uiEl.querySelector<HTMLElement>(".lobby") : null;
  // Scrolled into view: a long roster can push the first control below a short screen.
  if (lobbyEl) firstFocusIn(lobbyEl)?.focus();
  // An item of the open Table options went away (End game, once the seat is no longer host): stay in the panel.
  else if (focus && ui.moreOpen && !dialog && document.activeElement === document.body)
    uiEl.querySelector<HTMLElement>("#more-panel button")?.focus();
  if (ui.focusAfterReveal) {
    ui.focusAfterReveal = false;
    const first = uiEl.querySelector(".a11y-hand button");
    if (first instanceof HTMLElement) first.focus({ preventScroll: true });
  }
  // Restored focus during a peer update must not undo an intentional pan away from that seat.
  if (wasOpen === dialog && seatScroll !== null && seatRail?.contains(document.activeElement))
    seatRail.scrollLeft = seatScroll;
  lastDialog = dialog;

  watchLandingOverlay(!room);
  syncScene(room, game, dialog !== null);
  syncLook(game, dialog !== null);
  syncShiftBlocked();
  syncMenuOverlay();
  scoreShow.attach(uiEl);
  for (const effect of afterRender.splice(0)) effect();
  loadingEl.classList.add("done");
  window.setTimeout(() => loadingEl.remove(), 700);
}

interface SceneSync {
  handKey: string;
  platesKey: string;
  covered: boolean | null;
  enabled: boolean | null;
}
const sync: SceneSync = {
  handKey: "",
  platesKey: "",
  covered: null,
  enabled: null,
};

function syncScene(
  room: RoomView | null,
  game: GameView | null,
  dialogOpen: boolean,
): void {
  if (!scene) return;
  const hand = game?.hand ?? [];
  const handKey = hand.map((c) => c.id).join(",");
  if (handKey !== sync.handKey) {
    sync.handKey = handKey;
    scene.setHand(
      hand.map((c) => ({ id: c.id, type: c.type, variant: c.variant })),
    );
  }
  const plates = (game?.players ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    avatar: room?.players.find((s) => s.id === p.id)?.avatar,
    played: p.played,
    desserts: p.desserts,
  }));
  const platesKey = JSON.stringify(plates);
  if (platesKey !== sync.platesKey) {
    sync.platesKey = platesKey;
    scene.setPlates(plates, room?.selfId ?? "");
  }
  scene.setSelected(ui.selected);
  const covered = game === null || game.phase !== "draft" ? true : ui.covered;
  if (covered !== sync.covered) {
    sync.covered = covered;
    scene.setCovered(covered);
  }
  const enabled =
    game !== null &&
    game.phase === "draft" &&
    game.myPick === null &&
    !ui.covered &&
    game.hand.length > 0 &&
    !dialogOpen;
  if (enabled !== sync.enabled) {
    sync.enabled = enabled;
    scene.setEnabled(enabled);
  }
}

function syncLook(game: GameView | null, dialogOpen: boolean): void {
  if (!scene) return;
  // Off the table (lobby, left): the next table starts with the cursor until its first click (Shift too).
  if (game === null) lookWanted = shiftLooks = false;
  // Away from the table or behind a dialog (which takes table clicks), the instruction to click the table goes.
  if (game === null || dialogOpen) dropClickToLook();
  if (scene.pointerLocked) {
    if (dialogOpen || game === null) scene.releasePointer();
  } else if (lookWanted && game !== null && !dialogOpen && navigator.userActivation?.isActive !== false) {
    // Only right after a click or key press (the one closing a dialog): browsers refuse the lock otherwise.
    scene.lockPointer();
  }
}

/** Table keys that work with or without the locked mouse: C changes a placed pick, S toggles the spoon. */
function tableKeyTarget(key: string): HTMLElement | null {
  switch (key.toLowerCase()) {
    case "c":
      return uiEl.querySelector<HTMLElement>('.game-dock [data-action="unpick"]:not(:disabled)');
    case "s":
      // The spoon already chosen (so S turns it off again), else the first one.
      return (
        uiEl.querySelector<HTMLElement>('.game-dock [data-action="toggle-spoon"][aria-pressed="true"]:not(:disabled)') ??
        uiEl.querySelector<HTMLElement>('.game-dock [data-action="toggle-spoon"]:not(:disabled)')
      );
    default:
      return null;
  }
}

/** No shortcut modifier held: Ctrl, Cmd, Alt, or AltGr (which Firefox on Linux reports apart from Ctrl and Alt). */
function unmodified(event: KeyboardEvent): boolean {
  return !event.ctrlKey && !event.metaKey && !event.altKey && !event.getModifierState("AltGraph");
}

/** Keys while looking with a locked mouse: the dock's main button, its numbered extras, C, S and the menu. */
function lookKeys(event: KeyboardEvent): void {
  if (event.repeat || !unmodified(event)) return;
  // A dialog just opened (the lock is released a moment later): nothing behind it reacts meanwhile.
  if (uiEl.querySelector("[role=dialog]")) return;
  const key = event.key;
  const inControl = event.target instanceof Element ? event.target.closest("button, input, select, textarea, a[href]") : null;
  // A text field keeps every key, and a button or link reached with Tab keeps Space and Enter: letters and digits mean
  // nothing to one, so they still reach the table.
  if (inControl && (inControl.matches("input, select, textarea") || key === " " || key === "Enter")) return;
  const target =
    key === " " || key === "Enter"
      ? uiEl.querySelector<HTMLElement>(".tray-access, .game-dock .primary:not(:disabled)")
      : /^[1-9]$/.test(key)
        ? (uiEl.querySelectorAll<HTMLElement>(".game-dock .bonus-toggle")[Number(key) - 1] ?? null)
        : key === "m" || key === "M"
          ? uiEl.querySelector<HTMLElement>('[data-action="open-menu"]')
          : key === "f" || key === "F"
            ? uiEl.querySelector<HTMLElement>('[data-action="fullscreen"]')
            : tableKeyTarget(key);
  if (!target) return;
  event.preventDefault();
  shortcutClick(target);
}

/** A shortcut presses its button; the spoon toggle, unfocused, also says what it did (its pressed state is silent). */
function shortcutClick(target: HTMLElement): void {
  // Every shortcut's button is outside Table options, so pressing it closes them (see the outside-click handler):
  // focus moves to their toggle first, which is also where a dialog the key opens (M) gives it back.
  if (document.activeElement instanceof Element && document.activeElement.closest("#more-panel")) focusMoreToggle();
  // A focused toggle keeps focus through the render, and a screen reader reads its new pressed state itself.
  const focused = document.activeElement === target;
  target.click();
  if (focused || target.dataset.action !== "toggle-spoon") return;
  const label = target.getAttribute("aria-label") ?? "Spoon";
  announce(ui.spoon === target.dataset.key ? `${label} on` : `${label} off`, true);
}

/**
 * Shift pressed and released on its own (not Shift+Tab, not a capital letter, not Shift+click) switches between looking
 * and the cursor. Browsers keep Esc as their own release, which in full screen also leaves full screen.
 *
 * Only events between the Shift press and its release count: a held-key set would stick whenever the browser keeps a
 * keyup from the page (Caps Lock, Cmd chords on macOS, a key that opens a native dropdown), and stop every later tap.
 */
/** The Shift key (by its code: left or right) pressed on its own and still down, or null. */
let shiftAlone: string | null = null;
/** Pointers (mouse, fingers, pens) with a button or contact held right now, so Shift during one is a combination. */
const pointersDown = new Set<number>();
/**
 * The focused control was reached with the keyboard or a screen reader (:focus-visible as focus arrived; browsers show
 * any focus once a key is pressed, Shift included), or is a text field or dropdown. Shift then keeps that focus instead
 * of looking around.
 */
let keyboardFocus = false;
/** The control (fidOf) that focus last arrived on, so focus coming back to it is recognised. */
let focusArrivedOn = "";
for (const type of ["focusin", "focusout"] as const)
  document.addEventListener(type, (event) => {
    const fid = type === "focusin" && event.target instanceof HTMLElement ? fidOf(event.target) : "";
    // Focus coming back to the control it last arrived on (a render putting it back, the window being switched back
    // to) keeps how it arrived, where browsers may show it as keyboard focus after any key press; focus arriving on
    // another control (Tab, a click, a render moving it to the tray's first dish) is classified afresh.
    if (type === "focusin" && (fid === "" || fid !== focusArrivedOn)) {
      // A text field or dropdown keeps Shift however it was focused (see typing).
      keyboardFocus = (event.target instanceof Element && event.target.matches(":focus-visible")) || typing(event);
      focusArrivedOn = fid;
    }
    syncShiftBlocked();
  });
// A finished click (detail 0 is one pressed from the keyboard): the latest of a navigation key and a click decides how
// focus given back to a dialog's opener arrives, and clicking the focused control moves no focus but the pointer holds
// it now (a text field or dropdown still keeps Shift; a right-click, or a macOS Ctrl-click, is no click).
document.addEventListener(
  "click",
  (event) => {
    if (event.detail === 0) return;
    returnFocusKeyboard = false;
    if (!keyboardFocus || event.ctrlKey || !onFocusedControl(event)) return;
    keyboardFocus = document.activeElement?.matches("input, select, textarea, [contenteditable]") === true;
    syncShiftBlocked();
  },
  true,
);
/** Keys that move through or press controls: a dialog left with one gives focus back to its opener as keyboard focus. */
const NAVIGATION_KEYS: ReadonlySet<string> = new Set([
  "Tab", "Enter", " ", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown",
]);
document.addEventListener(
  "keydown",
  (event) => {
    if (!NAVIGATION_KEYS.has(event.key)) return;
    returnFocusKeyboard = true;
    // Tab moves focus with the keyboard, even back onto the control it last arrived on.
    if (event.key === "Tab") focusArrivedOn = "";
  },
  true,
);
/** The pointer event's target is inside the focused control (focus on the page itself counts as none). */
function onFocusedControl(event: Event): boolean {
  const active = document.activeElement;
  return active instanceof Element && active !== document.body && event.target instanceof Node && active.contains(event.target);
}
// A press anywhere but the focused control moves focus with it: wherever focus lands next, even the same control,
// arrives afresh.
document.addEventListener(
  "pointerdown",
  (event) => {
    if (!onFocusedControl(event)) focusArrivedOn = "";
  },
  true,
);
/** Keyboard focus is on a control still there (Firefox sends no focusout when a render removes the focused one). */
const keyboardFocused = (): boolean =>
  keyboardFocus && document.activeElement !== null && document.activeElement !== document.body;
/**
 * After focus moves or a render: while a dialog or keyboard focus keeps Shift from looking around (see lookBlocked),
 * the hint stops offering it (see .shift-way) and is measured again.
 */
function syncShiftBlocked(): void {
  const on = lookBlocked();
  if (uiEl.hasAttribute("data-shift-blocked") === on) return;
  uiEl.toggleAttribute("data-shift-blocked", on);
  refitShiftWay();
}
/**
 * The pending Shift tap went down over a dialog or on a control with keyboard focus: that closing or going away before
 * the release does not make it a way back to looking.
 */
let shiftHeldBack = false;
const lookBlocked = (): boolean => uiEl.querySelector("[role=dialog]") !== null || keyboardFocused();
/** Counts cursors given back with Shift, so a full-screen switch still in flight does not lock the mouse again. */
let cursorReleases = 0;
document.addEventListener(
  "keydown",
  (event) => {
    if (event.repeat && event.code === shiftAlone) return;
    // Any other key (or a held key repeating) spoils a pending tap, as does Shift with a modifier or a pointer button.
    const alone = !event.repeat && event.key === "Shift" && pointersDown.size === 0 && unmodified(event);
    shiftAlone = alone ? event.code : null;
    if (alone) shiftHeldBack = lookBlocked();
  },
  true,
);
/** Each pointer reports only its own buttons: a finger lifting says nothing about a mouse still held. */
function trackPointer(event: PointerEvent): void {
  if (event.buttons === 0 || event.type === "pointercancel") pointersDown.delete(event.pointerId);
  else pointersDown.add(event.pointerId);
}
for (const type of ["pointerdown", "pointerup", "pointercancel"] as const)
  document.addEventListener(
    type,
    (event) => {
      trackPointer(event);
      shiftAlone = null;
    },
    true,
  );
// Moving (which looking does all the time) does not spoil a tap, but its buttons correct a release the page missed.
document.addEventListener("pointermove", trackPointer, { capture: true, passive: true });
// Shift with the wheel scrolls sideways: a combination too.
document.addEventListener(
  "wheel",
  () => {
    shiftAlone = null;
  },
  { capture: true, passive: true },
);
// Keys and buttons released outside the page never report it.
window.addEventListener("blur", () => {
  pointersDown.clear();
  shiftAlone = null;
});
document.addEventListener(
  "keyup",
  (event) => {
    // Another key let go (held through the press) spoils it, as do the other Shift (shiftKey) and AltGr still down.
    const tap = event.code === shiftAlone && !event.shiftKey && !event.getModifierState("AltGraph");
    shiftAlone = null;
    if (!tap || !scene) return;
    if (scene.pointerLocked) {
      lookWanted = false;
      cursorReleases += 1;
      shiftLooks = true;
      scene.releasePointer();
      return;
    }
    // Back to looking, from the table itself: not while typing, behind a dialog, away from a game, or from keyboard focus.
    if (!shiftLooks || !currentGame() || shiftHeldBack || lookBlocked() || typing(event)) return;
    // Refused where each lock needs recent user activation, a click or key press (Firefox in a window): it says so,
    // unless the game ended, a dialog opened or focus moved meanwhile, or another notice is showing (the hint says to
    // click the table).
    shiftLocking = true;
    scene.lockPointer(() => {
      shiftLocking = false;
      if (currentGame() && !lookBlocked() && !toastEl.classList.contains("show")) toast(CLICK_TO_LOOK, "info", true);
    });
  },
  true,
);

/** What the keys do while looking, from the dock just rendered (see lookKeys). */
function lookHint(dock: string): string {
  if (!scene) return "";
  if (!scene.pointerLocked)
    return shiftLooks
      ? `<p class="look-hint words" aria-hidden="true"><span>Click the table</span><span data-drop="1" class="shift-way">or tap <kbd>Shift</kbd></span><span>to look around</span></p>`
      : `<p class="look-hint" aria-hidden="true">Click the table to look around</p>`;
  const main = dock.includes('data-action="reveal-tray"')
    ? "open tray"
    : dock.includes('data-action="play"')
      ? "play"
      : dock.includes('data-action="next-round"')
        ? "next round"
        : "";
  // `drop`: the order optional hints give way in when the line is too long for the window (see fitLookHint). Shift,
  // the way out, always stays.
  const keys: [string, string, number][] = [["Click", "aim", 1]];
  if (main) keys.push(["Space", main, 5]);
  if (dock.includes("bonus-toggle")) keys.push(["1–9", "extras", 2]);
  keys.push(["M", "menu", 4]);
  if (canFullscreen) keys.push(["F", "full screen", 3]);
  if (dock.includes('data-action="unpick"')) keys.push(["C", "change", 7]);
  if (dock.includes('data-action="toggle-spoon"')) keys.push(["S", "spoon", 6]);
  // Only the way out is read to a screen reader: the other pairs repeat buttons (F, C and S carry aria-keyshortcuts)
  // or work only while looking with the mouse.
  const pairs = keys.map(([k, v, drop]) => `<span data-drop="${drop}" aria-hidden="true"><kbd>${k}</kbd>${v}</span>`);
  const shift = `<span><span aria-hidden="true"><kbd>Shift</kbd>cursor</span><span class="sr-only">Tap Shift to get the cursor back.</span></span>`;
  return `<p class="look-hint">${pairs.join("")}${shift}</p>`;
}

/**
 * Keeps the look hint on one line inside the window, hiding optional hints in their `data-drop` order. Runs when the
 * window (#ui) or the text size changes: a pair that never hides (see watchLookHint) changes size with the text.
 */
function fitLookHint(hint: HTMLElement): void {
  const optional = [...hint.querySelectorAll<HTMLElement>("[data-drop]")].sort(
    (a, b) => Number(a.dataset.drop) - Number(b.dataset.drop),
  );
  for (const item of optional) item.hidden = false;
  const gap = parseFloat(getComputedStyle(hint).columnGap) || 0;
  const widths = optional.map((item) => item.offsetWidth + gap);
  let over = hint.offsetWidth - (uiEl.clientWidth - 24);
  optional.forEach((item, i) => {
    item.hidden = over > 0;
    over -= widths[i]!;
  });
}

/** A pair of the look hint that never hides (Shift's while looking), watched for text size changes; null with no pairs. */
let hintSteady: HTMLElement | null = null;
const refitLookHint = (): void => {
  if (hintSteady?.isConnected) fitLookHint(hintSteady.parentElement as HTMLElement);
};
const hintFitter = new ResizeObserver(refitLookHint);
let shiftWayRefit = false;
/** "or tap Shift" came or went by CSS (see .shift-way), which no observer sees: one measurement on the next frame. */
function refitShiftWay(): void {
  if (shiftWayRefit || !uiEl.querySelector(".look-hint .shift-way")) return;
  shiftWayRefit = true;
  requestAnimationFrame(() => {
    shiftWayRefit = false;
    refitLookHint();
  });
}
hintFitter.observe(uiEl);

/** After a render: a new look hint is watched, and so fitted before it is painted. */
function watchLookHint(): void {
  const steady = uiEl.querySelector<HTMLElement>(".look-hint > span:not([data-drop])");
  if (steady === hintSteady) return;
  if (hintSteady) hintFitter.unobserve(hintSteady);
  hintSteady = steady;
  if (steady) hintFitter.observe(steady);
}

let menuCloseTimer: number | undefined;

function syncMenuOverlay(): void {
  scene?.setMenuOpen(
    uiEl.querySelector(".paper-menu") !== null && !ui.menuClosing,
  );
}

function closeMenu(): void {
  if (ui.menuClosing) return;
  ui.menuClosing = true;
  sfx.play("paper", { pitch: -3 });
  render();
  window.clearTimeout(menuCloseTimer);
  menuCloseTimer = window.setTimeout(
    () => {
      ui.menuOpen = false;
      ui.menuClosing = false;
      render();
    },
    prefersReducedMotion() ? 0 : 350,
  );
}

function onScenePick(id: string): void {
  const game = connection.state.view?.game;
  if (!game || game.phase !== "draft" || game.myPick !== null || ui.covered)
    return;
  if (!game.hand.some((c) => c.id === id)) return;
  ui.selected = ui.selected === id ? null : id;
  sfx.play(ui.selected ? "select" : "deselect");
  const card = game.hand.find((c) => c.id === id);
  if (card && ui.selected)
    announce(`${dishName(card.type, card.variant)} selected`, true);
  render();
}

/* ------------------------------------------------------------------------------------------------
 * Actions
 * ---------------------------------------------------------------------------------------------- */

function currentGame(): { room: RoomView; game: GameView } | null {
  const room = connection.state.view;
  return room?.game ? { room, game: room.game } : null;
}

function inputValue(id: string): string {
  const el = uiEl.querySelector(`#${id}`);
  return el instanceof HTMLInputElement ? el.value : "";
}

function setUrlRoom(code: string | null): void {
  const next = code ? `/?room=${code}` : "/";
  if (location.pathname + location.search !== next)
    history.replaceState(null, "", next);
}

async function enter(
  kind: "create" | "join" | "resume",
  codeRaw: string,
): Promise<void> {
  const name = inputValue("player-name").trim() || ui.name.trim();
  const code = normalizeCode(codeRaw);
  if (kind !== "resume") {
    if (!name) {
      ui.entryError = { field: "name", message: "Tell us what to call you." };
      render();
      uiEl.querySelector<HTMLElement>("#player-name")?.focus();
      return;
    }
    if (kind === "join" && !validCode(code)) {
      ui.entryError = { field: "code", message: "That table code does not look right." };
      render();
      const field = uiEl.querySelector<HTMLElement>("#room-code");
      field?.focus();
      field?.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }
    ui.name = name.slice(0, NAME_MAX);
    storeName(ui.name);
  }
  ui.entryError = null;
  const ok = await run(async () => {
    const view =
      kind === "create"
        ? await connection.create(ui.name, ui.avatar)
        : kind === "join"
          ? await connection.join(code, ui.name, ui.avatar)
          : await connection.resume(code);
    if (!view)
      throw new Error(
        "That seat is no longer available. Join again with your name.",
      );
    ui.joinCode = "";
    ui.codeDraft = "";
    setUrlRoom(view.code);
  });
  if (!ok && kind !== "create")
    ui.joinCode = validCode(code) ? code : ui.joinCode;
  if (!ok) {
    ui.entryError = null;
    render();
  }
}

/** Forgets the game on screen. `seated`: the seat stays at its table (back in the lobby), so what is about the table
 * rather than the game stays open: the paper menu, Table options, the microphone prompt and a Leave confirmation
 * (checked later). */
function resetLocalGameState(seated = false): void {
  if (!seated) {
    window.clearTimeout(menuCloseTimer);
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

function submitPick(): Promise<boolean> {
  const current = currentGame();
  if (!current) return Promise.resolve(false);
  const { game, room } = current;
  const card = game.hand.find((c) => c.id === ui.selected);
  if (!card) return Promise.resolve(false);
  const me = game.players.find((p) => p.id === room.selfId);
  const action: PickAction = { type: "pick", cardIds: [card.id] };
  if (ui.chopsticks !== null && game.bonuses.chopsticks.includes(ui.chopsticks))
    action.chopsticksId = ui.chopsticks;
  if (ui.spoon !== null && game.bonuses.spoon.includes(ui.spoon))
    action.spoonId = ui.spoon;
  if (card.type === "special-order") {
    const targets = copyTargets(me);
    const target = targets.find((t) => t.id === ui.copyId) ?? targets[0];
    if (target) {
      action.copyId = target.id;
      if (
        target.as.type === "nigiri" &&
        !target.flipped &&
        !target.onWasabi &&
        emptyWasabiExists(me)
      )
        action.useWasabi = ui.useWasabi;
    }
  }
  return runGame(() => connection.act(action));
}

/** Commits a single-dish choice (chopsticks, menu, copy, give) with the tapped card. */
function chooseCard(cardId: string): Promise<boolean> {
  const choice = currentGame()?.game.choice;
  if (!choice) return Promise.resolve(false);
  switch (choice.kind) {
    case "chopsticks":
      return choice.options.some((c) => c.id === cardId)
        ? runGame(() => connection.act({ type: "chopsticks", cardId }))
        : Promise.resolve(false);
    case "menu":
      return choice.choosable.includes(cardId)
        ? runGame(() => connection.act({ type: "menu", cardId }))
        : Promise.resolve(false);
    case "copy":
      return choice.targets.some((t) => t.id === cardId)
        ? runGame(() => connection.act({ type: "copy", cardId }))
        : Promise.resolve(false);
    case "give":
      return choice.options.some((c) => c.id === cardId)
        ? runGame(() => connection.act({ type: "give", cardId }))
        : Promise.resolve(false);
    case "spoon":
    case "takeout":
      return Promise.resolve(false);
    default: {
      const exhaustive: never = choice;
      return exhaustive;
    }
  }
}

/** Chimes once the table accepted the action. */
/** `name` once a game request is accepted, unless its game ended meanwhile (the lobby already went quiet). */
async function cueIfStillPlaying(done: Promise<boolean>, name: SfxName): Promise<boolean> {
  const endsBefore = gamesEnded;
  const ok = await done;
  if (ok && gamesEnded === endsBefore) sfx.play(name);
  return ok;
}

function confirmed(done: Promise<boolean>): Promise<boolean> {
  return cueIfStillPlaying(done, "confirm");
}

function toggleIn<T>(list: readonly T[], value: T): T[] {
  return list.includes(value)
    ? list.filter((v) => v !== value)
    : [...list, value];
}

function toggleDish(
  group: "roll" | "appetizer" | "special" | "dessert",
  key: string,
): void {
  const draft = ui.customDraft;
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

function copyLink(code: string): void {
  const link = `${location.origin}/?room=${code}`;
  const done = () => {
    sfx.play("copied");
    toast("Invite link copied");
    announce("Invite link copied");
  };
  if (navigator.clipboard?.writeText)
    navigator.clipboard.writeText(link).then(done, () => toast(link));
  else toast(link);
}

/** Items in the table-options popover disappear on use; focus goes back to its toggle. */
function focusMoreToggle(): void {
  uiEl.querySelector<HTMLElement>('[data-action="toggle-more"]')?.focus();
}

const handlers = {
  create: () => enter("create", ""),
  join: () => enter("join", ui.joinCode || inputValue("room-code")),
  resume: (el) => enter("resume", el.dataset.key ?? ""),
  home: () => {
    ui.joinCode = "";
    ui.entryError = null;
    setUrlRoom(null);
    render();
  },
  "open-menu": () => {
    sfx.play("paper");
    window.clearTimeout(menuCloseTimer);
    ui.menuClosing = false;
    ui.menuOpen = true;
    render();
  },
  "close-menu": () => closeMenu(),
  "inspect-plate": (el) => {
    ui.inspectedPlayer = el.dataset.key ?? null;
    render();
  },
  "close-plate": () => {
    ui.inspectedPlayer = null;
    render();
  },
  "open-custom": () => {
    const room = connection.state.view;
    if (!room) return;
    ui.customDraft = structuredClone(room.menu);
    ui.customOpen = true;
    render();
  },
  "close-custom": () => {
    ui.customOpen = false;
    render();
  },
  "pick-preset": (el) => {
    const preset = PRESET_MENUS.find((p) => p.id === el.dataset.key);
    if (!preset) return;
    ui.customDraft = structuredClone(preset.menu);
    render();
  },
  "dish-roll": (el) => {
    toggleDish("roll", el.dataset.key ?? "");
    render();
  },
  "dish-appetizer": (el) => {
    toggleDish("appetizer", el.dataset.key ?? "");
    render();
  },
  "dish-special": (el) => {
    toggleDish("special", el.dataset.key ?? "");
    render();
  },
  "dish-dessert": (el) => {
    toggleDish("dessert", el.dataset.key ?? "");
    render();
  },
  "apply-custom": async () => {
    const menu = structuredClone(ui.customDraft);
    const ok = await run(() => connection.setMenu(menu));
    if (ok) {
      ui.customOpen = false;
      render();
    }
  },
  "copy-link": () => {
    const room = connection.state.view;
    if (room) copyLink(room.code);
  },
  start: () => void run(() => connection.start()),
  fullscreen: () => toggleFullscreen(),
  "toggle-sound": () => {
    sfx.setMuted(!sfx.muted);
    announce(sfx.muted ? "Sound effects off" : "Sound effects on");
    sfx.play("click");
    render();
  },
  "toggle-music": () => {
    music.setMuted(!music.muted);
    announce(music.muted ? "Music off" : "Music on");
    sfx.play("click");
    render();
  },
  "toggle-more": () => {
    ui.moreOpen = !ui.moreOpen;
    render();
    if (ui.moreOpen)
      uiEl.querySelector<HTMLElement>(".more-panel button")?.focus();
  },
  leave: () => {
    ui.moreOpen = false;
    ui.leaveAsk = true;
    ui.leaveAskId += 1;
    ui.leavePromise = leavePromise(connection.state.view);
    focusMoreToggle();
    render();
  },
  "end-game": (el) => {
    // Only from a seat the table can hear: offline, the game on screen may already be over.
    if (!connection.isSeated) return;
    // From Table options focus goes back to its toggle; from a pending choice to this button (see render), taken from
    // the click itself since Safari does not focus a clicked button.
    const game = currentGame()?.game;
    const choice = el.closest<HTMLElement>('[data-dialog="choice"]');
    // Its scroll offsets too: the confirmation replaces the choice, so render cannot carry them over.
    choiceFocus = game && choice ? { fid: fidOf(el), choice: choiceIdentity(game), scrolls: choiceScrollers(choice).map((s) => s.scrollTop) } : null;
    if (ui.moreOpen) focusMoreToggle();
    ui.moreOpen = false;
    const view = connection.state.view;
    ui.endAsk = view ? { code: view.code, revision: view.revision } : null;
    render();
  },
  "cancel-end": () => {
    if (ending) return;
    ui.endAsk = null;
    render();
  },
  "confirm-end": async () => {
    const asked = ui.endAsk;
    if (!canConfirmEnd() || asked === null) return;
    // The confirmation stays up, locked, until the table answers: the lobby view (which closes it, see the view
    // handler, so the lobby is usable even if the acknowledgement is slow or lost) or a refusal. It does not hold
    // `ui.busy`: nothing under it can be used meanwhile, and the lobby after it must not wait for the acknowledgement.
    ending = true;
    const mine = {};
    endRequest = mine;
    render();
    // About the game: the lobby view drops it if it has not been read out yet.
    const withdraw = announce("Ending the game…", true);
    const endsBefore = gamesEnded;
    try {
      await connection.endGame(asked);
    } catch (error) {
      // Retired already (answered by the lobby view, or the seat is gone, which has its own notice): a failure of the
      // request itself no longer matters, not even at another table this tab has moved to.
      if (endRequest === mine && gamesEnded === endsBefore && currentGame() !== null) toast(errorMessage(error), "error", true);
    } finally {
      // A progress note is over once the request settles: the lobby view announced the end, a refusal its toast.
      withdraw();
    }
    // Retired by the lobby view or a lost seat already: a late answer leaves a newer confirmation alone.
    if (endRequest !== mine) return;
    endRequest = null;
    ending = false;
    ui.endAsk = null;
    render();
  },
  "cancel-leave": () => {
    if (leavingTable) return;
    ui.leaveAsk = false;
    render();
  },
  "confirm-leave": async () => {
    if (ui.busy) return;
    // What the player confirmed (the dialog closes if that stops being true, see the view handler).
    const keepSeat = ui.leavePromise === "kept";
    const asked = ui.leaveAskId;
    const leaving = seenSeat;
    // Voice says goodbye while the seat can still signal (once the leave is accepted it cannot). In the rare refused
    // leave (the host ended the game first) the seat stays and voice can be turned on again.
    voice.disable();
    let refused = false;
    let tokenKept = true;
    leavingTable = true;
    const ok = await run(async () => {
      try {
        ({ tokenKept } = await connection.leave(keepSeat));
      } catch (error) {
        // The seat is gone meanwhile (another tab took it, the table closed): its own notice stands, nothing to add.
        if (!connection.state.view) return;
        refused = error instanceof RequestError && error.code === "stale";
        if (!refused) throw error;
        // What leaving would do now comes from the latest view (a rematch may have started since the refusal was
        // sent), and an early end is named in the same notice (the refusal would hide the end's own toast).
        const view = connection.state.view;
        const why = view && !view.game && view.endedBy !== null && view.endedBy !== view.selfId ? "The host ended the game." : "The table changed.";
        throw new RequestError(`${why} ${RETRY_LEAVE[leavePromise(view)]}`, "stale");
      }
    });
    leavingTable = false;
    render();
    // Refused because what it promised for the seat changed (a game ended or started), or failed otherwise while that
    // happened (the view handler did not check while it was out): the old confirmation goes.
    const outdated = !ok && ui.leaveAsk && leavePromise(connection.state.view) !== ui.leavePromise;
    if ((refused || outdated) && ui.leaveAskId === asked) {
      ui.leaveAsk = false;
      render();
    }
    if (ok) {
      // Given up for good (the table released it; not reserved, nor held with its token while offline): its game is
      // not waited for any more.
      if (!tokenKept && leaving) forgetLiveGame(leaving);
      resetLocalGameState();
      ui.joinCode = "";
      setUrlRoom(null);
      render();
    }
  },
  mic: () => {
    if (voice.state.status === "on") {
      const live = voice.toggleMic();
      sfx.play(live ? "micOn" : "micOff");
      announce(live ? "Microphone on" : "Microphone muted");
    } else {
      ui.voiceAsk = true;
    }
    render();
  },
  "voice-allow": async () => {
    ui.voiceAsk = false;
    render();
    await voice.enable();
    if (voice.state.status === "on") sfx.play("voiceOn");
  },
  "voice-cancel": () => {
    ui.voiceAsk = false;
    render();
  },
  "voice-leave": () => {
    ui.moreOpen = false;
    voice.disable();
    sfx.play("voiceOff");
    announce("Left voice chat");
    render();
    focusMoreToggle();
  },
  "reveal-tray": () => {
    if (!scene) sfx.play("trayOpen");
    ui.covered = false;
    // Opened with Space while looking: focus stays off the dock so the next Space plays rather than presses a button.
    ui.focusAfterReveal = keyboardUser && !scene?.pointerLocked;
    announce("Tray open. Choose a dish.", true);
    render();
  },
  "select-card": (el) => {
    const game = currentGame()?.game;
    const card = game?.hand.find((c) => c.id === el.dataset.key);
    if (!card) return;
    ui.selected = ui.selected === card.id ? null : card.id;
    sfx.play(ui.selected ? "select" : "deselect");
    announce(
      ui.selected
        ? `${dishName(card.type, card.variant)} selected`
        : "Selection cleared",
      true,
    );
    render();
  },
  "toggle-chopsticks": (el) => {
    const id = el.dataset.key ?? "";
    ui.chopsticks = ui.chopsticks === id ? null : id;
    ui.spoon = null;
    render();
  },
  "toggle-spoon": (el) => {
    const id = el.dataset.key ?? "";
    ui.spoon = ui.spoon === id ? null : id;
    ui.chopsticks = null;
    render();
  },
  "toggle-wasabi": () => {
    ui.useWasabi = !ui.useWasabi;
    render();
  },
  play: () => void confirmed(submitPick()),
  unpick: async () => {
    const endsBefore = gamesEnded;
    const ok = await cueIfStillPlaying(runGame(() => connection.act({ type: "unpick" })), "deselect");
    // Focus may sit elsewhere (C pressed from another control): say that the tray is open again.
    if (ok && gamesEnded === endsBefore && currentGame()?.game.myPick === null) announce("Pick reopened. Choose a dish.", true);
  },
  choose: (el) => void confirmed(chooseCard(el.dataset.key ?? "")),
  "toggle-takeout": (el) => {
    const id = el.dataset.key;
    if (id === undefined) return;
    ui.choiceSel = toggleIn(ui.choiceSel, id);
    render();
  },
  "choose-ask": (el) => {
    const choice = currentGame()?.game.choice;
    if (choice?.kind !== "spoon") return;
    const ask = choice.asks[Number(el.dataset.key)];
    if (ask) void confirmed(runGame(() => connection.act({ type: "spoon", ask })));
  },
  "confirm-choice": () => {
    const choice = currentGame()?.game.choice;
    const cardIds = [...ui.choiceSel];
    if (choice?.kind === "takeout")
      void confirmed(runGame(() => connection.act({ type: "takeout", cardIds })));
  },
  "open-scores": () => {
    sfx.play("open");
    ui.scoresOpen = true;
    render();
  },
  "close-scores": () => {
    ui.scoresOpen = false;
    render();
  },
  "skip-tally": () => {
    scoreShow.skip();
    render();
  },
  "next-round": () => void runGame(() => connection.next()),
  "back-lobby": () => void run(() => connection.next()),
} satisfies Record<string, Handler>;

type ActionName = keyof typeof handlers;
const isAction = (name: string | undefined): name is ActionName =>
  name !== undefined && Object.hasOwn(handlers, name);

/** Actions whose own handler or dialog change plays the cue, so the generic click stays quiet. */
const SOUND_OWNED = new Set<ActionName>([
  "open-menu",
  "close-menu",
  "select-card",
  "reveal-tray",
  "play",
  "unpick",
  "choose",
  "choose-ask",
  "confirm-choice",
  "mic",
  "voice-leave",
  "voice-allow",
  "copy-link",
  "fullscreen",
  "toggle-sound",
  "toggle-music",
  "inspect-plate",
  "close-plate",
  "open-custom",
  "pick-preset",
  "close-custom",
  "apply-custom",
  "open-scores",
  "close-scores",
  "leave",
  "cancel-leave",
  "confirm-leave",
  "end-game",
  "cancel-end",
  "confirm-end",
  "next-round",
  "back-lobby",
]);

let keyboardUser = false;
document.addEventListener("keydown", () => (keyboardUser = true), true);
document.addEventListener("pointerdown", () => (keyboardUser = false), true);

uiEl.addEventListener("click", (event) => {
  // Only the main button presses a control (older Safari also sends a middle press as a click).
  if (event.button !== 0) return;
  const target =
    event.target instanceof Element
      ? event.target.closest<HTMLElement>("[data-action]")
      : null;
  if (
    !target ||
    (target instanceof HTMLButtonElement &&
      (target.disabled || target.type === "submit"))
  )
    return;
  if (target.classList.contains("modal-shade") && event.target !== target)
    return;
  const name = target.dataset.action;
  if (isAction(name) && !SOUND_OWNED.has(name)) sfx.play("click");
  if (isAction(name)) void handlers[name](target);
});

uiEl.addEventListener("focusin", revealControlFocus);

uiEl.addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const submit = form.querySelector<HTMLElement>(
    "button[type=submit][data-action]",
  );
  const codeInput = form.querySelector("input#room-code");
  const joinTyped =
    codeInput instanceof HTMLInputElement &&
    codeInput.type !== "hidden" &&
    codeInput.value.trim() !== "";
  const name = joinTyped ? "join" : submit?.dataset.action;
  if (isAction(name) && submit) {
    sfx.play("click");
    void handlers[name](submit);
  }
});

uiEl.addEventListener("input", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  let field: "name" | "code" | null = null;
  if (target.id === "player-name") {
    ui.name = target.value;
    field = "name";
  } else if (target.id === "room-code" && target.type !== "hidden") {
    ui.codeDraft = target.value;
    field = "code";
  }
  // Editing the field an error is about retires it (its alert, aria-invalid and the description): the next submit
  // judges the new value. Done in place, not by a render, which would replace the field mid-word and break an IME
  // composition; the markup then matches what landingPanel draws without the error.
  if (field !== null && ui.entryError?.field === field) {
    ui.entryError = null;
    target.removeAttribute("aria-invalid");
    target.removeAttribute("aria-describedby");
    const alert = uiEl.querySelector("#entry-error");
    if (field === "code") alert?.insertAdjacentHTML("beforebegin", JOIN_DIVIDER);
    alert?.remove();
    // patchUi compares cached keys only: the form's no longer matches its nodes, so the next render parses it again
    // (and the same error, raised again, is drawn).
    staleRegion(target);
  }
});

uiEl.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || target.name !== "avatar" || !isAvatar(target.value)) return;
  ui.avatar = target.value;
  storeAvatar(ui.avatar);
  sfx.play("click");
  // Updated in place: a render would rebuild the form and drop a table code typed but not yet sent.
  const named = uiEl.querySelector(".buddy-picker legend b");
  if (named) named.textContent = AVATAR_LOOKS[ui.avatar].label;
});

uiEl.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLSelectElement)) return;
  const kind = target.dataset.change;
  if (kind === "copy-target") {
    ui.copyId = target.value;
    render();
  }
});

// Capture-phase click (not pointerdown) so the re-render cannot swallow the click itself.
document.addEventListener(
  "click",
  (event) => {
    if (
      ui.moreOpen &&
      !(event.target instanceof Element && event.target.closest(".more"))
    ) {
      ui.moreOpen = false;
      const panel = uiEl.querySelector(".more-panel");
      if (panel) {
        staleRegion(panel);
        panel.remove();
      }
      uiEl.querySelector('[data-action="toggle-more"]')?.setAttribute("aria-expanded", "false");
      // Focus removed with the panel (no render follows; Firefox sends no focusout) no longer holds Shift back.
      syncShiftBlocked();
    }
  },
  true,
);

document.addEventListener("keydown", (event) => {
  // A plain key press: not typing, no repeat and no shortcut modifier.
  const isPlain = (): boolean => !event.repeat && unmodified(event) && !typing(event);
  // M opens the menu (while looking) and closes it again, also before the browser has let the mouse go.
  if ((event.key === "m" || event.key === "M") && isPlain() && uiEl.querySelector(".paper-menu[role=dialog]")) {
    event.preventDefault();
    closeMenu();
    return;
  }
  if (scene?.pointerLocked) {
    lookKeys(event);
    return;
  }
  const dialog = uiEl.querySelector("[role=dialog]");
  const plain = isPlain();
  if (plain && dialog === null && (event.key === "f" || event.key === "F")) {
    event.preventDefault();
    void toggleFullscreen();
    return;
  }
  const tableTarget = plain && dialog === null ? tableKeyTarget(event.key) : null;
  if (tableTarget) {
    event.preventDefault();
    shortcutClick(tableTarget);
    return;
  }
  if (event.key === "Escape" && ui.moreOpen) {
    event.preventDefault();
    ui.moreOpen = false;
    render();
    focusMoreToggle();
    return;
  }
  if (!(dialog instanceof HTMLElement)) return;
  if (event.key === "Escape") {
    const id = dialog.dataset.dialog;
    if (dialog.classList.contains("paper-menu")) {
      event.preventDefault();
      closeMenu();
      return;
    } else if (id === "plate") ui.inspectedPlayer = null;
    else if (id === "custom") ui.customOpen = false;
    else if (id === "voice") {
      ui.voiceAsk = false;
      sfx.play("close");
    }
    else if (id === "leave") {
      if (leavingTable) return;
      ui.leaveAsk = false;
    }
    else if (id === "end") {
      if (ending) return;
      ui.endAsk = null;
    }
    else if (id === "scores") ui.scoresOpen = false;
    else return;
    event.preventDefault();
    render();
    return;
  }
  if (event.key === "Tab") trapTab(dialog, event);
});

/** Typing in a text field, which keeps every key. */
function typing(event: Event): boolean {
  return event.target instanceof Element && event.target.closest("input, select, textarea, [contenteditable]") !== null;
}

/** Keeps Tab inside an open dialog, including Shift+Tab from its focused title (tabindex -1). */
function trapTab(dialog: HTMLElement, event: KeyboardEvent): void {
  const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const first = items[0];
  const last = items[items.length - 1];
  // Nothing to tab to (every control disabled while a request settles): focus stays in, or returns to, the dialog.
  if (!first || !last) {
    event.preventDefault();
    if (!dialog.contains(document.activeElement)) dialog.querySelector<HTMLElement>("h2")?.focus();
    return;
  }
  // A control in the menu's pinned header is always in view: focusing it must not scroll the dishes back to the top
  // (the header's own place in the scroll is the top, and scroll-padding-top would bring it there).
  const focusIn = (el: HTMLElement): void =>
    el.focus({ preventScroll: el.closest(".paper-menu[data-head-fixed] header") !== null });
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !dialog.contains(active)) {
    event.preventDefault();
    focusIn(first);
  } else if (event.shiftKey && (active === first || !items.includes(active))) {
    event.preventDefault();
    focusIn(last);
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    focusIn(first);
  }
}

/* ------------------------------------------------------------------------------------------------
 * Connection and voice wiring
 * ---------------------------------------------------------------------------------------------- */

const endedMessages: Record<NonNullable<ConnectionState["ended"]>, string> = {
  replaced: "This seat was opened in another tab.",
  closed: "The table closed after sitting idle.",
  lost: "Your seat could not be recovered.",
};

/** Look updates go out at most every LOOK_SEND_MS, the latest one last. */
const LOOK_SEND_MS = 100;
let lookSentAt = -Infinity;
let lookTimer = 0;
let lookPending: SeatLook | null = null;

/** The last look given to the table (or about to be), so an unchanged rounded look is not sent again. */
let lookShared: SeatLook = { yaw: 0, pitch: 0 };

const sameLook = (a: SeatLook, b: SeatLook): boolean => a.yaw === b.yaw && a.pitch === b.pitch && a.at === b.at;

function sendLook(raw: Look, at: string | null, onTray: boolean): void {
  const turn = sharedLook(raw, onTray);
  const look: SeatLook = at === null ? turn : { ...turn, at };
  if (sameLook(look, lookShared)) return;
  queueLook(look);
}

function queueLook(look: SeatLook): void {
  lookShared = look;
  lookPending = look;
  if (lookTimer) return;
  lookTimer = window.setTimeout(() => {
    lookTimer = 0;
    if (!lookPending) return;
    connection.sendLook(lookPending);
    lookPending = null;
    lookSentAt = performance.now();
  }, Math.max(0, lookSentAt + LOOK_SEND_MS - performance.now()));
}

connection.onLook((from, look) => scene?.setSeatLook(from, look));


/** The view whose seat looks were last handed to the scene: a later look relayed for the same view is newer. */
let lookView: RoomView | null = null;

connection.subscribe((state) => {
  if (state.view !== lookView) {
    lookView = state.view;
    for (const p of state.view?.players ?? []) {
      if (p.id !== state.view?.selfId) scene?.setSeatLook(p.id, p.look);
      // The table remembers a different look for this seat (a reload or a reclaimed seat starts facing the tray):
      // tell it where the view is now. One already on its way needs no repeat.
      else if (!lookPending && !sameLook(p.look, lookShared)) queueLook(lookShared);
    }
  }
  if (state.view && state.link !== ui.lastLink) {
    if (state.link === "offline") {
      sfx.play("offline");
      ui.wasOffline = true;
    } else if (state.link === "online" && ui.wasOffline) {
      ui.wasOffline = false;
      sfx.play("online");
    }
  }
  ui.lastLink = state.link;
  voice.update(state.view, state.iceServers);
  if (state.view) setUrlRoom(state.view.code);
  if (state.ended !== ui.lastEnded) {
    ui.lastEnded = state.ended;
    if (state.ended) {
      // The seat is gone for good: nothing of its game is waited for any more.
      if (seenSeat) forgetLiveGame(seenSeat);
      // Nothing about the lost table is still to be said (a pending End game's progress note), nor waited for.
      dropGameAnnouncements();
      ending = false;
      endRequest = null;
      resetLocalGameState();
      setUrlRoom(null);
      ui.joinCode = "";
      toast(endedMessages[state.ended], "error");
    }
  }
  if (!state.view && ui.scoresOpen) resetLocalGameState();
  const game = state.view?.game ?? null;
  if (state.view && !game && holdsLiveGame(state.view)) {
    // Back in the lobby from a game (in progress or at its results): nothing of it stays open or keeps sounding.
    gamesEnded += 1;
    // Only the game is over: the seat stays, and so do the paper menu, an open microphone prompt and a Leave
    // confirmation whose promise still holds (opened at the final scores); one that promised a reserved seat is
    // dismissed below.
    resetLocalGameState(true);
    // A toast about the game (a reveal, an error) is over with it; others (voice, the invite link) stay.
    if (toastAboutGame) {
      window.clearTimeout(toastTimer);
      toastEl.className = "toast";
      toastEl.textContent = "";
    }
    sfx.hush(0);
    // A game announcement still on its way would land after the end notice.
    dropGameAnnouncements();
    if (state.view.endedBy !== null && state.view.endedBy !== state.view.selfId) toast("The host ended the game.");
    // The host who ended it hears so from the lobby view itself, even if the answer to the request is lost.
    // Also when the last pick finished the game just before this host's End game was handled (endedBy stays null).
    else if (state.view.endedBy === state.view.selfId || ending) announce("Game ended. Everyone is back in the lobby.");
    // This view answers a pending End game: its request is retired, whatever its acknowledgement does later. So is a
    // game request still out (a pick): the lobby does not wait for its answer.
    ending = false;
    endRequest = null;
    if (busyRequest?.forGame) {
      busyRequest = null;
      ui.busy = false;
    }
  }
  // Off any table, no seat is current: a later loss (another table's seat replaced) must not touch this one's game.
  seenSeat = state.view ? { code: state.view.code, selfId: state.view.selfId } : null;
  if (state.view) {
    // A finished game still counts: its results can be cut short by End game, with reveal sounds still queued.
    // One entry per table: a new seat there (an old one expired) replaces its predecessor's.
    if (game) liveGames.set(state.view.code, state.view.selfId);
    else liveGames.delete(state.view.code);
  }
  // Only the host may end a game in progress: a confirmation left open by a finish or a host change goes away.
  // A Leave confirmation whose promise for the seat no longer holds (a game started or ended) needs a new one.
  // Not while it is being sent: the table's answer settles it.
  if (ui.leaveAsk && !leavingTable && state.view && leavePromise(state.view) !== ui.leavePromise) ui.leaveAsk = false;
  const inProgress = game !== null && game.phase !== "finished";
  // Not while its request is out: it settles (the lobby view or a refusal) and then closes.
  // Nor across a dropped link: the game it was opened for may be over by the time the seat is back (even replaced by a
  // rematch), so the host asks again.
  if (!ending && (!inProgress || state.view?.hostId !== state.view?.selfId || state.link !== "online")) ui.endAsk = null;
  render();
});

/** The voice state last rendered: who is talking only changes the scene, never the DOM (open dropdowns, clicks). */
let voiceShown: Readonly<VoiceState> = voice.state;

voice.subscribe((state) => {
  scene?.setSpeaking(state.speaking);
  const { speaking: _now, ...rest } = state;
  const { speaking: _before, ...shown } = voiceShown;
  voiceShown = state;
  if (JSON.stringify(rest) === JSON.stringify(shown)) return;
  if (state.message !== ui.lastVoiceMessage) {
    ui.lastVoiceMessage = state.message;
    if (state.message) toast(state.message, "error");
  }
  render();
});

document.addEventListener("fullscreenchange", () => render());
/**
 * Shows a music choice changed outside the toggles (in another tab) on the toggles themselves, in place: a full render
 * could rebuild the landing form and header, losing their focus, text selection, undo history or a press in progress.
 * The render cache is brought along, so the next render keeps those nodes.
 */
function showMusicChange(): void {
  const was = renderedMusicMuted;
  if (music.muted === was) return;
  renderedMusicMuted = music.muted;
  const template = document.createElement("template");
  for (const toggle of uiEl.querySelectorAll<HTMLButtonElement>('[data-action="toggle-music"]')) {
    const labelled = !toggle.hasAttribute("aria-pressed");
    const markup = musicToggle(toggle.className, labelled);
    template.innerHTML = markup;
    const fresh = template.content.firstElementChild;
    if (!fresh) continue;
    for (const name of ["aria-label", "aria-pressed"]) {
      const value = fresh.getAttribute(name);
      if (value !== null) toggle.setAttribute(name, value);
    }
    toggle.innerHTML = fresh.innerHTML;
    // A region whose cached markup does not hold the toggle as rendered is parsed again at the next render instead.
    if (!rekeyRegions(toggle, musicToggle(toggle.className, labelled, was), markup)) staleRegion(toggle);
  }
}
// Music turned on or off in another tab of the game: this one follows, toggle included.
window.addEventListener("storage", (event) => {
  // A null key: the storage was cleared (the choice is back to its default).
  if (event.key !== MUSIC_STORAGE_KEY && event.key !== null) return;
  music.adoptStored();
  showMusicChange();
});
// Back on this tab: music follows a choice made in another tab meanwhile at once (startMusicOnGesture's listener, added
// first, runs before this one), even before that tab's storage event arrives; the toggle shows it in the same task.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) showMusicChange();
});
window.addEventListener("resize", () => {
  const overlay = measureLandingOverlay();
  scene?.resize(overlay);
  if (uiEl.classList.contains("landing-screen")) revealSelectedAvatar();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
window.addEventListener("pagehide", () => {
  music.dispose();
  voice.dispose();
  landingObserver.disconnect();
  scene?.dispose();
  scoreShow.dispose();
  fx.dispose();
});

void (async () => {
  render();
  if (!ui.joinCode) return;
  try {
    const view = await connection.resume(ui.joinCode);
    if (view) {
      ui.joinCode = "";
      setUrlRoom(view.code);
    }
  } catch (error) {
    toast(errorMessage(error), "error");
  }
  render();
})();
