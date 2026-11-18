import "./style.css";
import {
  DISHES,
  DISH_KEYS,
  PRESET_MENUS,
  DEFAULT_MENU,
  dishName,
  menuDishKeys,
  validateMenu,
} from "../game/catalog";
import type { DishCategory, DishKey, Menu, PresetMenu } from "../game/catalog";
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
  landingPanel,
  paperMenu,
} from "./ui";
import type { MenuDish } from "./ui";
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

function menuKey(menu: Menu): string {
  return JSON.stringify([
    menu.roll,
    [...menu.appetizers].sort(),
    [...menu.specials].sort(),
    menu.dessert,
  ]);
}

function presetFor(menu: Menu): PresetMenu | undefined {
  const key = menuKey(menu);
  return PRESET_MENUS.find((preset) => menuKey(preset.menu) === key);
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
  entryError: string | null;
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
 * locks the mouse again. Esc (the browser's own release) ends it until the next click on the table.
 */
let lookWanted = false;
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
        // Keys go to the table while looking (see lookKeys), not to a button that kept focus.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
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

let toastTimer: number | undefined;
function toast(message: string, kind: "info" | "error" = "info"): void {
  if (kind === "error") sfx.play("error");
  toastEl.textContent = message;
  toastEl.className = `toast show${kind === "error" ? " error" : ""}`;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(
    () => (toastEl.className = "toast"),
    kind === "error" ? 5200 : 3200,
  );
}

function announce(message: string): void {
  announcerEl.textContent = "";
  window.setTimeout(() => (announcerEl.textContent = message), 30);
}

function errorMessage(error: unknown): string {
  if (error instanceof RequestError)
    return error.code === "stale"
      ? "The table just moved on. Try again."
      : error.message;
  return error instanceof Error ? error.message : "Something went wrong.";
}

async function run(task: () => Promise<void>): Promise<boolean> {
  if (ui.busy) return false;
  ui.busy = true;
  render();
  try {
    await task();
    return true;
  } catch (error) {
    toast(errorMessage(error), "error");
    return false;
  } finally {
    ui.busy = false;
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
  if (eventLines.length > 0) toast(eventLines.join(". "));
  if (called.length + eventLines.length > 0)
    announce([...called, ...eventLines].join(". "));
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
}): string {
  return `<button type="button" class="${attrs.cls ?? ""}" data-action="${attrs.action}"${attrs.key === undefined ? "" : ` data-key="${escape(attrs.key)}"`} aria-label="${escape(attrs.label)}"${attrs.disabled ? " disabled" : ""}${attrs.pressed === undefined ? "" : ` aria-pressed="${attrs.pressed}"`}${attrs.autofocus ? " data-autofocus" : ""}>${attrs.body ?? ""}</button>`;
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
  });
}

/** Enter or leave full screen. A table being looked around keeps the mouse locked across the switch. */
async function toggleFullscreen(): Promise<void> {
  if (!canFullscreen) return;
  const relock = scene?.pointerLocked ?? false;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: "hide" });
  } catch {
    toast("Full screen is not available here.", "error");
    return;
  }
  if (relock && scene && !scene.pointerLocked) scene.lockPointer();
}

function moreMenu(voiceState: Readonly<VoiceState>): string {
  const toggle = `<button type="button" class="round-button tip" data-action="toggle-more" aria-label="Table options" aria-expanded="${ui.moreOpen}" aria-controls="more-panel">${icon("more")}</button>`;
  const panel = ui.moreOpen
    ? `<div class="more-panel" id="more-panel" role="group" aria-label="Table options">${soundToggle("", true)}${voiceState.status === "on" ? button({ action: "voice-leave", label: "Leave voice chat", body: `${icon("sound")}<span>Leave voice</span>` }) : ""}${button({ action: "leave", label: "Leave table", body: `${icon("exit")}<span>Leave table</span>` })}</div>`
    : "";
  return `<div class="more">${toggle}${panel}</div>`;
}

/** Landing and lobby: brand on the left. In a match the left corner shows the round instead. */
function topbar(
  left: string,
  inTable: boolean,
  voiceState: Readonly<VoiceState>,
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
  return `<header class="topbar">${left}<div class="top-actions">${inTable ? "" : soundToggle("round-button tip")}${fullscreenToggle()}${menu}${inTable ? `${micButton(voiceState)}${moreMenu(voiceState)}` : ""}</div></header>`;
}

function landing(connectionState: Readonly<ConnectionState>): string {
  const last = connectionState.view ? null : connection.lastRoomCode();
  const resume =
    last && last !== ui.joinCode
      ? `<button class="small-button" type="button" data-action="resume" data-key="${escape(last)}">Back to table ${escape(last)}</button>`
      : "";
  return landingPanel(ui.name, ui.joinCode, ui.avatar, ui.codeDraft).replace(
    "</form>",
    `${ui.entryError ? `<p class="choice-error" role="alert">${escape(ui.entryError)}</p>` : ""}${resume}</form>`,
  );
}

function menuStrip(menu: Menu): string {
  const dishes = menuDishKeys(menu)
    .map(
      (type) =>
        `<li title="${escape(DISHES[type].name)}">${dishChip(type)}<span class="sr-only">${escape(DISHES[type].name)}</span></li>`,
    )
    .join("");
  return `<ul class="menu-strip" aria-label="Tonight's dishes">${dishes}</ul>`;
}

function lobby(room: RoomView): string {
  const isHost = room.hostId === room.selfId;
  const count = room.players.length;
  const seatCount = playerCountForMenu(room);
  const problem = validateMenu(room.menu, seatCount);
  const startProblem =
    count < MIN_PLAYERS
      ? "Waiting for at least one more friend."
      : validateMenu(room.menu, count);
  const preset = presetFor(room.menu);
  const seats = room.players
    .map((p, i) => {
      const host = p.id === room.hostId;
      const label = `${p.name}${p.id === room.selfId ? " (you)" : ""}${host ? ", host" : ""}${p.connected ? "" : ", offline"}`;
      return `<span role="listitem" aria-label="${escape(label)}" title="${escape(label)}"${p.connected ? "" : ' class="offline"'}>${avatar(p.name, i, host ? "host" : "", p.avatar)}</span>`;
    })
    .join("");
  const vacant = Array.from(
    { length: MAX_PLAYERS - count },
    () => `<span class="avatar vacant" aria-hidden="true">+</span>`,
  ).join("");
  const presetOptions = PRESET_MENUS.map((p) => {
    const fits = seatCount >= p.players.min && seatCount <= p.players.max;
    return `<option value="${escape(p.id)}"${preset?.id === p.id ? " selected" : ""}${fits ? "" : " disabled"}>${escape(p.name)}${fits ? "" : ` · ${p.players.min}–${p.players.max}`}</option>`;
  }).join("");
  const picker = isHost
    ? `<div class="preset-picker"><label for="preset-select">Menu</label><div class="lobby-menu-name"><select id="preset-select" data-change="preset"><option value="custom"${preset ? "" : " selected"} disabled>Custom menu</option>${presetOptions}</select>${button({ action: "open-custom", label: "Build a custom menu", cls: "icon-button tip", body: icon("menu") })}</div></div>`
    : `<div class="preset-picker"><label>Menu</label><div class="lobby-menu-name"><strong>${escape(preset?.name ?? "Custom menu")}</strong>${button({ action: "open-menu", label: "Show the menu", cls: "icon-button tip", body: icon("menu") })}</div></div>`;
  const notes = [problem, startProblem !== problem ? startProblem : ""].filter(
    Boolean,
  );
  const startButton = isHost
    ? `<button class="primary coral" type="button" data-action="start"${startProblem ? " disabled" : ""}>${icon("arrow")} Start dinner</button>`
    : `<p class="room-meta" role="status">${icon("crown")} Waiting for ${escape(nameOf(room, room.hostId))} to start</p>`;
  return `<section class="host-panel lobby" aria-label="Table ${escape(room.code)}"><div class="room-code" aria-label="Table code ${escape(room.code.split("").join(" "))}"><small>Table</small>${escape(room.code)}</div><div class="lobby-players" role="list" aria-label="Players, ${count} of ${MAX_PLAYERS}">${seats}${vacant}</div>
  <div class="copy-row">${button({ action: "copy-link", label: "Copy invite link", cls: "secondary", body: `${icon("link")} Invite link` })}</div>${picker}${menuStrip(room.menu)}
  ${notes.map((n) => `<p class="lobby-note" role="status">${escape(n)}</p>`).join("")}<div class="lobby-start">${startButton}</div></section>`;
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
  const open = `<nav class="seatbar" role="list" aria-label="Players">`;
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
    return `<div class="game-dock" role="group" aria-label="Pick placed"><span class="dock-pick">${icon("check")}${escape(picked ? dishName(picked.type, picked.variant) : "Picked")}</span><small class="dock-wait" role="status">${escape(wait)}</small>${button({ action: "unpick", label: "Change my pick", cls: "secondary", body: "Change" })}</div>`;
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

function gameScreen(
  room: RoomView,
  game: GameView,
  voiceState: Readonly<VoiceState>,
): Region[] {
  const me = game.players.find((p) => p.id === room.selfId);
  const dock =
    game.phase === "draft" ? dockDraft(game, me) : dockWaiting(room, game);
  return [
    region(topbar(statusPill(game), true, voiceState)),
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
  "choice" | "leave" | "voice" | "custom" | "menu" | "scores" | "plate";

/** `title` is trusted HTML (callers escape names). `close` makes the shade and an X dismiss it. */
function dialogShell(
  id: DialogId,
  title: string,
  body: string,
  close?: string,
): string {
  const x = close
    ? `<button type="button" class="close-button dialog-close" data-action="${close}" aria-label="Close">${icon("close")}</button>`
    : "";
  return `<div class="modal-shade"${close ? ` data-action="${close}"` : ""}><section class="choice-card" role="dialog" aria-modal="true" aria-labelledby="dlg-title" data-dialog="${id}" data-panel>${x}<h2 id="dlg-title" tabindex="-1"${id === "choice" ? " data-autofocus" : ""}>${title}</h2>${body}</section></div>`;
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
  const grid = (label: string, cells: string) =>
    `<div class="choice-grid" role="group" aria-label="${escape(label)}">${cells}</div>`;
  switch (choice.kind) {
    case "chopsticks":
      return dialogShell(
        "choice",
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
      return dialogShell(
        "choice",
        title("bowl", "Ask for a dish"),
        `<p>The nearest player to your left who has it hands it over.</p><div class="scroll-content">${groups}</div>`,
      );
    }
    case "menu":
      return dialogShell(
        "choice",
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
      return dialogShell(
        "choice",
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
      return dialogShell(
        "choice",
        title("plate", "Box dishes"),
        `<p>Each boxed dish scores 2 instead.</p>${grid("Dishes to box", cells)}<div class="actions"><button class="primary coral" type="button" data-action="confirm-choice">${icon("check")} ${count === 0 ? "Keep all" : `Box ${count}`}</button></div>`,
      );
    }
    case "give":
      return dialogShell(
        "choice",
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

function customDialog(room: RoomView): string {
  const draft = ui.customDraft;
  const count = playerCountForMenu(room);
  const group = (
    title: string,
    size: number,
    category: DishCategory,
    selected: readonly string[],
    action: string,
  ) => {
    const buttons = DISH_KEYS.filter((key) => DISHES[key].category === category)
      .map((key) => {
        const info = DISHES[key];
        const on = selected.includes(key);
        const blocked = (count < info.minPlayers || count > info.maxPlayers) && !on;
        const illegal = count < info.minPlayers || count > info.maxPlayers;
        return `<button type="button" data-action="${action}" data-key="${key}" aria-pressed="${on}" class="${on ? "selected" : ""}"${blocked ? " disabled" : ""} title="${escape(illegal ? `${info.minPlayers}–${info.maxPlayers} players only` : info.scoring)}">${escape(info.name)}</button>`;
      })
      .join("");
    return `<div class="custom-section"><span>${title}</span><span>pick ${size} · ${selected.length}/${size}</span></div><div class="custom-grid" role="group" aria-label="${title}">${buttons}</div>`;
  };
  const problem = validateMenu(draft, count);
  const groups = `${group("Rolls", 1, "roll", [draft.roll], "dish-roll")}${group("Appetizers", 3, "appetizer", draft.appetizers, "dish-appetizer")}${group("Specials", 2, "special", draft.specials, "dish-special")}${group("Dessert", 1, "dessert", [draft.dessert], "dish-dessert")}`;
  const body = `<div class="scroll-content">${groups}</div>${problem ? `<p class="choice-error" role="status">${escape(problem)}</p>` : ""}<div class="actions"><button class="secondary" type="button" data-action="close-custom">Cancel</button><button class="primary coral" type="button" data-action="apply-custom"${problem ? " disabled" : ""}>${icon("check")} Use this menu</button></div>`;
  return `<div class="modal-shade"><section class="choice-card" style="width:520px" role="dialog" aria-modal="true" aria-labelledby="dlg-title" data-dialog="custom" data-panel><h2 id="dlg-title" tabindex="-1">${icon("menu")} Build the menu</h2>${body}</section></div>`;
}

function leaveDialog(room: RoomView): string {
  const inGame = room.game !== null && room.game.phase !== "finished";
  return dialogShell(
    "leave",
    "Leave the table?",
    `${inGame ? "<p>Your seat stays reserved on this device.</p>" : ""}<div class="actions"><button class="secondary" type="button" data-action="cancel-leave" data-autofocus>Stay</button><button class="primary coral" type="button" data-action="confirm-leave">${icon("exit")} Leave</button></div>`,
    "cancel-leave",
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
      return region(room ? leaveDialog(room) : "");
    case "voice":
      return region(voiceDialog());
    case "custom":
      return region(room ? customDialog(room) : "");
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

function revealSeatFocus(event: FocusEvent): void {
  if (event.target instanceof HTMLElement && event.target.matches(".seatbar .seat"))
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

/** The DOM changed outside render (see the more-panel's outside click): the region holding `el` is parsed again. */
function staleRegion(el: Element): void {
  for (const r of shown) if (r.nodes.some((n) => n.contains(el))) r.key = null;
}

/**
 * Brings #ui to the markup of `next`: the same DOM a full `innerHTML` of the joined html gives, but only regions (or
 * seats) whose key changed are parsed again. The others keep their nodes, with focus, scroll, hover and running
 * animations, and cost no new style, layout or paint.
 */
function patchUi(next: readonly Region[]): void {
  const tracked = shown.reduce((n, r) => n + r.nodes.length, 0);
  if (
    next.length !== shown.length ||
    uiEl.childNodes.length !== tracked ||
    shown.some((r) => r.nodes.some((n) => n.parentNode !== uiEl))
  ) {
    uiEl.replaceChildren();
    shown = [];
  }
  const out: ShownRegion[] = [];
  // Back to front: everything after the region in hand is final, so `ref` is where its nodes go.
  let ref: ChildNode | null = null;
  for (let i = next.length - 1; i >= 0; i -= 1) {
    const want = next[i]!;
    const was = shown[i];
    const kept = was !== undefined && was.key !== null && pristine(was.nodes);
    let nodes: ChildNode[];
    if (kept && was.key === want.key) nodes = was.nodes;
    else if (kept && patchSeats(was, want)) nodes = was.nodes;
    else {
      for (const node of was?.nodes ?? []) node.remove();
      nodes = parse(want.html);
      uiEl.insertBefore(parser.content, ref);
    }
    out[i] = { ...want, nodes };
    ref = nodes[0] ?? ref;
  }
  shown = out;
}

/** Same rail and seat count: only the seats whose markup changed are parsed and swapped in place. */
function patchSeats(was: ShownRegion, want: Region): boolean {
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
    return false;
  const seats = [...rail.children];
  after.items.forEach((item, s) => {
    if (item === before.items[s]) return;
    parse(item);
    seats[s]!.replaceWith(parser.content);
  });
  return true;
}

const FOCUSABLE =
  'button:not([disabled]),input:not([disabled]),select:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])';

let lastDialog: DialogId | null = null;
let returnFocusFid: string | null = null;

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

function render(): void {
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
  const seatScroll = railBefore?.scrollLeft ?? 0;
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
  patchUi([...screen, region(banner), dialogRegion(dialog, room)]);
  const seatRail = uiEl.querySelector(".seatbar");
  if (seatRail && seatRail !== railBefore) seatRail.scrollLeft = seatScroll;
  if (dialog !== null && wasOpen === dialog)
    uiEl.querySelector(".modal-shade")?.classList.add("steady");
  const paper = uiEl.querySelector<HTMLElement>(".paper-menu");
  if (paper) {
    // The open menu's nodes outlive renders: its motion is set outright, not only added to a fresh copy.
    paper.classList.toggle("leaving", ui.menuClosing);
    if (ui.menuClosing) paper.removeAttribute("style");
    else if (wasOpen === "menu") paper.style.animation = "none";
  }

  if (wasOpen !== dialog) {
    const cue = dialogCue(wasOpen, dialog);
    if (cue) sfx.play(cue);
  }

  // Focus management: dialogs trap focus, closing returns it, everything else keeps its element.
  const dialogEl = uiEl.querySelector("[role=dialog]");
  if (dialog && dialogEl instanceof HTMLElement) {
    if (wasOpen !== dialog) {
      if (wasOpen === null) returnFocusFid = focus?.fid ?? null;
      firstFocusIn(dialogEl)?.focus({ preventScroll: true });
    } else if (focus) {
      const again = findByFid(dialogEl, focus.fid);
      (again ?? firstFocusIn(dialogEl))?.focus({ preventScroll: true });
    } else firstFocusIn(dialogEl)?.focus({ preventScroll: true });
  } else if (wasOpen !== null) {
    const back = returnFocusFid ? findByFid(uiEl, returnFocusFid) : null;
    back?.focus({ preventScroll: true });
    returnFocusFid = null;
  } else if (focus) {
    const again = findByFid(uiEl, focus.fid);
    if (again) {
      again.focus({ preventScroll: true });
      if (focus.selection && again instanceof HTMLInputElement)
        again.setSelectionRange(focus.selection[0], focus.selection[1]);
    }
  }
  if (ui.focusAfterReveal) {
    ui.focusAfterReveal = false;
    const first = uiEl.querySelector(".a11y-hand button");
    if (first instanceof HTMLElement) first.focus({ preventScroll: true });
  }
  // Restored focus during a peer update must not undo an intentional pan away from that seat.
  if (wasOpen === dialog && seatRail?.contains(document.activeElement))
    seatRail.scrollLeft = seatScroll;
  lastDialog = dialog;

  syncScene(room, game, dialog !== null);
  syncLook(game, dialog !== null);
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
  // Off the table (lobby, left): the next table starts with the cursor until its first click.
  if (game === null) lookWanted = false;
  if (scene.pointerLocked) {
    if (dialogOpen || game === null) scene.releasePointer();
  } else if (lookWanted && game !== null && !dialogOpen && navigator.userActivation?.isActive !== false) {
    // Only right after a click or key press (the one closing a dialog): browsers refuse the lock otherwise.
    scene.lockPointer();
  }
}

/** Keys while looking with a locked mouse: the dock's main button, its numbered extras and the menu. */
function lookKeys(event: KeyboardEvent): void {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  // A control reached with Tab keeps its own keys.
  if (event.target instanceof Element && event.target.closest("button, input, select, textarea, a[href]")) return;
  const key = event.key;
  const target =
    key === " " || key === "Enter"
      ? uiEl.querySelector<HTMLElement>(".tray-access, .game-dock .primary:not(:disabled)")
      : /^[1-9]$/.test(key)
        ? (uiEl.querySelectorAll<HTMLElement>(".game-dock .bonus-toggle")[Number(key) - 1] ?? null)
        : key === "m" || key === "M"
          ? uiEl.querySelector<HTMLElement>('[data-action="open-menu"]')
          : key === "f" || key === "F"
            ? uiEl.querySelector<HTMLElement>('[data-action="fullscreen"]')
            : null;
  if (!target) return;
  event.preventDefault();
  target.click();
}

/** What the keys do while looking, from the dock just rendered (see lookKeys). */
function lookHint(dock: string): string {
  if (!scene) return "";
  if (!scene.pointerLocked)
    return `<p class="look-hint" aria-hidden="true">Click the table to look around</p>`;
  const main = dock.includes('data-action="reveal-tray"')
    ? "open tray"
    : dock.includes('data-action="play"')
      ? "play"
      : dock.includes('data-action="next-round"')
        ? "next round"
        : "";
  const keys: [string, string][] = [["Click", "aim"]];
  if (main) keys.push(["Space", main]);
  if (dock.includes("bonus-toggle")) keys.push(["1–9", "extras"]);
  keys.push(["M", "menu"]);
  if (canFullscreen) keys.push(["F", "full screen"]);
  keys.push(["Esc", "cursor"]);
  return `<p class="look-hint" aria-hidden="true">${keys.map(([k, v]) => `<kbd>${k}</kbd>${v}`).join("")}</p>`;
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
    announce(`${dishName(card.type, card.variant)} selected`);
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
      ui.entryError = "Tell us what to call you.";
      render();
      uiEl.querySelector<HTMLElement>("#player-name")?.focus();
      return;
    }
    if (kind === "join" && !validCode(code)) {
      ui.entryError = "That table code does not look right.";
      render();
      uiEl.querySelector<HTMLElement>("#room-code")?.focus();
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

function resetLocalGameState(): void {
  window.clearTimeout(menuCloseTimer);
  ui.menuClosing = false;
  ui.inspectedPlayer = null;
  ui.menuOpen =
    ui.customOpen =
    ui.voiceAsk =
    ui.leaveAsk =
    ui.scoresOpen =
      false;
  ui.selected = ui.chopsticks = ui.spoon = ui.copyId = null;
  ui.choiceKey = ui.trayKey = ui.scoreKey = "";
  ui.revealMark = null;
  ui.choiceSel = [];
  ui.moreOpen = false;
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
  return run(() => connection.act(action));
}

/** Commits a single-dish choice (chopsticks, menu, copy, give) with the tapped card. */
function chooseCard(cardId: string): Promise<boolean> {
  const choice = currentGame()?.game.choice;
  if (!choice) return Promise.resolve(false);
  switch (choice.kind) {
    case "chopsticks":
      return choice.options.some((c) => c.id === cardId)
        ? run(() => connection.act({ type: "chopsticks", cardId }))
        : Promise.resolve(false);
    case "menu":
      return choice.choosable.includes(cardId)
        ? run(() => connection.act({ type: "menu", cardId }))
        : Promise.resolve(false);
    case "copy":
      return choice.targets.some((t) => t.id === cardId)
        ? run(() => connection.act({ type: "copy", cardId }))
        : Promise.resolve(false);
    case "give":
      return choice.options.some((c) => c.id === cardId)
        ? run(() => connection.act({ type: "give", cardId }))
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
async function confirmed(done: Promise<boolean>): Promise<boolean> {
  const ok = await done;
  if (ok) sfx.play("confirm");
  return ok;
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
  "toggle-more": () => {
    ui.moreOpen = !ui.moreOpen;
    render();
    if (ui.moreOpen)
      uiEl.querySelector<HTMLElement>(".more-panel button")?.focus();
  },
  leave: () => {
    ui.moreOpen = false;
    ui.leaveAsk = true;
    focusMoreToggle();
    render();
  },
  "cancel-leave": () => {
    ui.leaveAsk = false;
    render();
  },
  "confirm-leave": async () => {
    voice.disable();
    const ok = await run(() => connection.leave());
    if (ok) {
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
    announce("Tray open. Choose a dish.");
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
    if (await run(() => connection.act({ type: "unpick" })))
      sfx.play("deselect");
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
    if (ask) void confirmed(run(() => connection.act({ type: "spoon", ask })));
  },
  "confirm-choice": () => {
    const choice = currentGame()?.game.choice;
    const cardIds = [...ui.choiceSel];
    if (choice?.kind === "takeout")
      void confirmed(run(() => connection.act({ type: "takeout", cardIds })));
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
  "next-round": () => void run(() => connection.next()),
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
  "inspect-plate",
  "close-plate",
  "open-custom",
  "close-custom",
  "apply-custom",
  "open-scores",
  "close-scores",
  "leave",
  "cancel-leave",
  "confirm-leave",
  "next-round",
  "back-lobby",
]);

let keyboardUser = false;
document.addEventListener("keydown", () => (keyboardUser = true), true);
document.addEventListener("pointerdown", () => (keyboardUser = false), true);

uiEl.addEventListener("click", (event) => {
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

uiEl.addEventListener("focusin", revealSeatFocus);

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
  if (target instanceof HTMLInputElement && target.id === "player-name")
    ui.name = target.value;
  else if (target instanceof HTMLInputElement && target.id === "room-code" && target.type !== "hidden")
    ui.codeDraft = target.value;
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
  if (kind === "preset") {
    const preset = PRESET_MENUS.find((p) => p.id === target.value);
    if (preset) void run(() => connection.setMenu(preset.menu));
  } else if (kind === "copy-target") {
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
    }
  },
  true,
);

document.addEventListener("keydown", (event) => {
  if (scene?.pointerLocked) {
    lookKeys(event);
    return;
  }
  if (
    (event.key === "f" || event.key === "F") &&
    !event.repeat &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !(event.target instanceof Element && event.target.closest("input, select, textarea, [contenteditable]")) &&
    !uiEl.querySelector("[role=dialog]")
  ) {
    event.preventDefault();
    void toggleFullscreen();
    return;
  }
  if (event.key === "Escape" && ui.moreOpen) {
    event.preventDefault();
    ui.moreOpen = false;
    render();
    focusMoreToggle();
    return;
  }
  const dialog = uiEl.querySelector("[role=dialog]");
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
    else if (id === "leave") ui.leaveAsk = false;
    else if (id === "scores") ui.scoresOpen = false;
    else return;
    event.preventDefault();
    render();
    return;
  }
  if (event.key === "Tab") trapTab(dialog, event);
});

/** Keeps Tab inside an open dialog, including Shift+Tab from its focused title (tabindex -1). */
function trapTab(dialog: HTMLElement, event: KeyboardEvent): void {
  const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const first = items[0];
  const last = items[items.length - 1];
  if (!first || !last) return;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !dialog.contains(active)) {
    event.preventDefault();
    first.focus();
  } else if (event.shiftKey && (active === first || !items.includes(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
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
      resetLocalGameState();
      setUrlRoom(null);
      ui.joinCode = "";
      toast(endedMessages[state.ended], "error");
    }
  }
  if (!state.view && ui.scoresOpen) resetLocalGameState();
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
window.addEventListener("resize", () => {
  scene?.resize();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
window.addEventListener("pagehide", () => {
  voice.dispose();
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
