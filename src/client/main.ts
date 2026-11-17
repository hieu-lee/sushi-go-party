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
import { RequestError, RoomConnection } from "./connection";
import type { ConnectionState } from "./connection";
import { SushiScene } from "./scene";
import {
  ScoreShow,
  TableFx,
  planTally,
  prefersReducedMotion,
  tallyMarkup,
} from "./score-animation";
import type { SeatBadge } from "./score-animation";
import {
  avatar,
  brand,
  dishImage,
  escape,
  footer,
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
const NAME_KEY = "sushi:name";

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

const askLabel = (ask: CardAsk): string =>
  ask.variant === undefined
    ? `Any ${DISHES[ask.type].name}`
    : dishName(ask.type, ask.variant);

const sameAsk = (a: CardAsk, b: CardAsk): boolean =>
  a.type === b.type && a.variant === b.variant;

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
}

interface UiState {
  name: string;
  joinCode: string;
  busy: boolean;
  menuOpen: boolean;
  menuClosing: boolean;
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
  askSel: CardAsk | null;
  entryError: string | null;
  lastEnded: ConnectionState["ended"];
  lastVoiceMessage: string | null;
  /** Null until the first game view, so a reload or reconnect never replays old reveals. */
  revealMark: RevealMark | null;
  seen: Seen;
  focusAfterReveal: boolean;
}

const ui: UiState = {
  name: readStoredName(),
  joinCode: readUrlCode(),
  busy: false,
  menuOpen: false,
  menuClosing: false,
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
  askSel: null,
  entryError: null,
  lastEnded: null,
  lastVoiceMessage: null,
  revealMark: null,
  seen: { kind: "none" },
  focusAfterReveal: false,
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
try {
  scene = new SushiScene(stageEl, (id) => onScenePick(id), {
    onOpenTray: () => {
      const game = connection.state.view?.game;
      if (game?.phase === "draft" && game.myPick === null) {
        ui.covered = false;
        render();
      }
    },
  });
} catch (error) {
  console.error("3D scene unavailable", error);
}

/* ------------------------------------------------------------------------------------------------
 * Feedback
 * ---------------------------------------------------------------------------------------------- */

let toastTimer: number | undefined;
function toast(message: string, kind: "info" | "error" = "info"): void {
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
  if (trayKey !== ui.trayKey) {
    ui.trayKey = trayKey;
    ui.covered = game.myPick === null && game.hand.length > 0;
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
    ui.askSel = null;
    ui.useWasabi = true;
  }

  const seen: Seen = fresh ? ui.seen : { kind: "none" };
  const watchedPlay =
    seen.kind === "game" && (seen.phase === "draft" || seen.phase === "actions");
  const scoreKey =
    game.phase === "round-end" || game.phase === "finished"
      ? `${game.phase}:${game.round}`
      : "";
  if (scoreKey !== ui.scoreKey) {
    ui.scoreKey = scoreKey;
    ui.scoresOpen = scoreKey !== "";
    fx.clear();
  }
  scoreShow.track(
    scoreKey,
    planTally(game),
    watchedPlay && !prefersReducedMotion(),
  );

  const newRound =
    game.phase === "draft" &&
    (seen.kind === "lobby" ||
      (seen.kind === "game" && seen.round !== game.round));
  if (newRound)
    afterRender.push(() =>
      fx.roundBanner(game.round, game.totalRounds || TOTAL_ROUNDS_FALLBACK),
    );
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
  a.events === b.events;

function markOf(reveal: Reveal | null): RevealMark {
  return reveal
    ? {
        round: reveal.round,
        turn: reveal.turn,
        plays: reveal.plays.length,
        events: reveal.events.length,
      }
    : { round: 0, turn: 0, plays: 0, events: 0 };
}

/** Narrates only the part of the public reveal this page has not shown yet. */
function narrateReveal(room: RoomView, game: GameView): void {
  const reveal = game.lastReveal;
  const mark = markOf(reveal);
  const prev = ui.revealMark;
  ui.revealMark = mark;
  if (prev === null || sameMark(prev, mark) || !reveal) return;
  const sameTurn = prev.round === mark.round && prev.turn === mark.turn;
  const plays = reveal.plays.slice(sameTurn ? prev.plays : 0);
  const events = reveal.events.slice(sameTurn ? prev.events : 0);
  if (events.length > 0) {
    const text = events.map((event) => eventText(room, event)).join(". ");
    toast(text);
    announce(text);
  }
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
  if (state.status === "on") {
    return `${button({ action: "mic", label: state.micEnabled ? "Mute microphone" : "Unmute microphone", cls: `round-button${state.micEnabled ? " active" : ""}`, body: icon(state.micEnabled ? "mic" : "muted"), pressed: state.micEnabled })}${button({ action: "voice-leave", label: "Leave voice chat", cls: "round-button", body: icon("sound") })}`;
  }
  return button({
    action: "mic",
    label:
      state.status === "requesting"
        ? "Waiting for microphone permission"
        : "Join voice chat",
    cls: "round-button",
    body: icon("mic"),
    disabled: state.status === "requesting",
  });
}

function topbar(inTable: boolean, voiceState: Readonly<VoiceState>): string {
  return `<header class="topbar">${brand}<div class="top-actions">${button({ action: "open-menu", label: "Show the menu", cls: "round-button menu-button", body: `${icon("menu")}<span>MENU</span>` })}${inTable ? `${micButton(voiceState)}${button({ action: "leave", label: "Leave table", cls: "round-button", body: icon("exit") })}` : ""}</div></header>`;
}

function landing(connectionState: Readonly<ConnectionState>): string {
  const last = connectionState.view ? null : connection.lastRoomCode();
  const resume =
    last && last !== ui.joinCode
      ? `<button class="small-button" type="button" data-action="resume" data-key="${escape(last)}">Back to table ${escape(last)}</button>`
      : "";
  const panel = landingPanel(ui.name, ui.joinCode).replace(
    "</form>",
    `${ui.entryError ? `<p class="choice-error" role="alert">${escape(ui.entryError)}</p>` : ""}${resume}</form>`,
  );
  return panel;
}

function lobby(room: RoomView, voiceState: Readonly<VoiceState>): string {
  const isHost = room.hostId === room.selfId;
  const count = room.players.length;
  const problem = validateMenu(room.menu, playerCountForMenu(room));
  const startProblem =
    count < MIN_PLAYERS
      ? "Waiting for at least one more friend."
      : validateMenu(room.menu, count);
  const preset = presetFor(room.menu);
  const link = `${location.origin}/?room=${room.code}`;
  const seats = room.players
    .map(
      (p, i) =>
        `<span title="${escape(p.name)}${p.connected ? "" : " (offline)"}" style="${p.connected ? "" : "opacity:.4"}">${avatar(p.name, i, p.id === room.hostId ? "host" : "")}</span>`,
    )
    .join("");
  const vacant = Array.from(
    { length: MAX_PLAYERS - count },
    () => `<span class="avatar vacant" aria-hidden="true">+</span>`,
  ).join("");
  const presetOptions = PRESET_MENUS.map((p) => {
    const fits =
      count < MIN_PLAYERS || (count >= p.players.min && count <= p.players.max);
    return `<option value="${escape(p.id)}"${preset?.id === p.id ? " selected" : ""}${fits ? "" : " disabled"}>${escape(p.name)}${fits ? "" : ` · ${p.players.min}–${p.players.max}`}</option>`;
  }).join("");
  const picker = isHost
    ? `<div class="preset-picker"><label for="preset-select">Menu</label><div class="lobby-menu-name"><select id="preset-select" data-change="preset"><option value="custom"${preset ? "" : " selected"} disabled>Custom menu</option>${presetOptions}</select>${button({ action: "open-custom", label: "Build a custom menu", cls: "icon-button", body: icon("menu") })}</div></div>`
    : `<div class="preset-picker"><label>Menu</label><div class="lobby-menu-name"><strong>${escape(preset?.name ?? "Custom menu")}</strong>${button({ action: "open-menu", label: "Show the menu", cls: "icon-button", body: icon("menu") })}</div></div>`;
  const notes = [
    problem && isHost ? problem : "",
    isHost && startProblem && startProblem !== problem ? startProblem : "",
    voiceState.message ?? "",
  ].filter(Boolean);
  const startButton = isHost
    ? `<button class="primary coral" type="button" data-action="start"${startProblem ? " disabled" : ""} aria-label="Start the game">${icon("arrow")} Start dinner</button>`
    : `<p class="room-meta" role="status">${icon("crown")} ${escape(nameOf(room, room.hostId))} will start the game.</p>`;
  return `<section class="host-panel lobby" aria-label="Table ${escape(room.code)}"><div class="panel-label">TABLE CODE</div><div class="room-code" aria-label="Table code ${escape(room.code.split("").join(" "))}">${escape(room.code)}</div><div class="room-meta">${count} of ${MAX_PLAYERS} seated</div><div class="lobby-players" role="list" aria-label="Players">${seats}${vacant}</div>
  <div class="copy-row">${button({ action: "copy-link", label: "Copy invite link", cls: "secondary", body: `${icon("link")} Invite link` })}</div><p class="link-text">${escape(link)}</p>${picker}
  ${notes.map((n) => `<p class="lobby-note" role="status">${escape(n)}</p>`).join("")}<div style="margin-top:18px">${startButton}</div></section>`;
}

function seatbar(room: RoomView, game: GameView): string {
  const seats = game.players
    .map((p, i) => {
      const online =
        room.players.find((r) => r.id === p.id)?.connected !== false;
      const me = p.id === room.selfId;
      return `<div role="listitem"><button type="button" data-action="inspect-plate" data-key="${escape(p.id)}" class="seat${p.ready ? " ready" : ""}${online ? "" : " offline"}${me ? " me" : ""}" aria-label="Inspect ${escape(p.name)}${me ? " (you)" : ""}, ${p.score} points${p.ready ? ", ready" : ""}${online ? "" : ", offline"}">${avatar(p.name, i)}<span class="name">${escape(p.name)}</span><span class="score">${p.score}</span><span class="dessert-count" title="${p.desserts.length} desserts kept">${dishImage(game.menu.dessert)}<b>${p.desserts.length}</b></span></button></div>`;
    })
    .join("");
  return `<nav class="seatbar" role="list" aria-label="Players">${seats}</nav>`;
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
  return `<div class="status-pill" role="status"><span class="round-dots" aria-hidden="true">${dots}</span><span>Round ${game.round} of ${total}</span><span>·</span><span>${turn}</span><span aria-label="${game.deckCount} cards in the deck">${icon("plate")} ${game.deckCount}</span></div>`;
}

function platesSummary(game: GameView): string {
  const rows = game.players
    .map(
      (p) =>
        `<li>${escape(p.name)}: ${p.played.length === 0 ? "nothing yet" : escape(p.played.map((c) => playedLabel(c) + (c.onWasabi ? " on wasabi" : "")).join(", "))}${p.desserts.length ? `; desserts ${p.desserts.length}` : ""}</li>`,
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

function dockDraft(
  room: RoomView,
  game: GameView,
  me: PublicPlayer | undefined,
): string {
  if (game.myPick !== null) {
    const picked = game.hand.find((c) => c.id === game.myPick);
    const waiting = game.players.filter((p) => !p.ready).map((p) => p.name);
    return `<div class="game-dock" role="group" aria-label="Pick placed"><div class="dock-copy"><strong>${icon("check")} ${escape(picked ? dishName(picked.type, picked.variant) : "Picked")}</strong><small>${waiting.length ? `Waiting for ${escape(waiting.join(", "))}` : "Revealing…"}</small></div>${button({ action: "unpick", label: "Change my pick", cls: "secondary", body: `${icon("close")} Change` })}</div>`;
  }
  if (game.hand.length === 0) return "";
  if (ui.covered) {
    return `<button class="tray-access" type="button" data-action="reveal-tray" data-autofocus aria-label="Open your tray to see your dishes" style="border:0">${icon("plate")} <span>Open your tray</span></button>`;
  }
  const selected = game.hand.find((c) => c.id === ui.selected);
  const toggles = (["chopsticks", "spoon"] as const)
    .flatMap((kind) => game.bonuses[kind].map((id) => ({ kind, id })))
    .filter(({ kind }) => kind === "spoon" || game.hand.length >= 2)
    .map(({ kind, id }) => {
      const active =
        kind === "chopsticks" ? ui.chopsticks === id : ui.spoon === id;
      const order = room.game?.players
        .find((p) => p.id === room.selfId)
        ?.played.find((c) => c.id === id)?.as.order;
      const name = DISHES[kind].name;
      return button({
        action: `toggle-${kind}`,
        key: id,
        label: `${active ? "Stop using" : "Use"} ${name}${order ? ` number ${order}` : ""}`,
        cls: "bonus-toggle",
        pressed: active,
        body: `${icon(kind === "chopsticks" ? "chopsticks" : "bowl")}<span>${name}${order ? ` ${order}` : ""}</span>`,
      });
    })
    .join("");
  let special = "";
  if (selected?.type === "special-order") {
    const targets = copyTargets(me);
    if (targets.length > 0) {
      const chosen = targets.find((t) => t.id === ui.copyId) ?? targets[0];
      const options = targets
        .map(
          (t) =>
            `<option value="${escape(t.id)}"${t.id === chosen?.id ? " selected" : ""}>${escape(playedLabel(t))}</option>`,
        )
        .join("");
      const wasabi =
        chosen &&
        chosen.as.type === "nigiri" &&
        !chosen.flipped &&
        emptyWasabiExists(me)
          ? button({
              action: "toggle-wasabi",
              label: "Put the copy on your wasabi",
              cls: "bonus-toggle",
              pressed: ui.useWasabi,
              body: `${icon("leaf")}<span>Wasabi</span>`,
            })
          : "";
      special = `<div class="dock-slot"><label class="sr-only" for="copy-select">Copy which dish</label><select id="copy-select" data-change="copy-target">${options}</select>${wasabi}</div>`;
    }
  }
  const hint = selected
    ? escape(dishName(selected.type, selected.variant))
    : "Choose a dish";
  const sub = selected
    ? DISHES[selected.type].scoring
    : "Click a dish on your tray";
  return `<div class="game-dock" role="group" aria-label="Play a dish"><div class="dock-copy"><strong>${hint}</strong><small>${escape(sub)}</small></div>${toggles}${special}<button class="primary coral" type="button" data-action="play" aria-label="Play this dish"${selected ? "" : " disabled"} style="width:auto">${icon("check")} Play</button></div>${selected ? `<div class="selected-name" aria-hidden="true">${escape(dishName(selected.type, selected.variant))}</div>` : ""}`;
}

function dockWaiting(room: RoomView, game: GameView): string {
  if (game.phase === "round-end" || game.phase === "finished") {
    const isHost = room.hostId === room.selfId;
    const label =
      game.phase === "finished" ? "Final scores" : `Round ${game.round} scores`;
    const next =
      game.phase === "round-end" && isHost
        ? button({
            action: "next-round",
            label: "Start the next round",
            cls: "primary coral",
            body: `${icon("arrow")} Next round`,
            disabled: ui.busy,
          })
        : "";
    return `<div class="game-dock" role="group" aria-label="${label}"><div class="dock-copy"><strong>${label}</strong><small>${game.phase === "round-end" && !isHost ? `Waiting for ${escape(nameOf(room, room.hostId))}` : " "}</small></div>${button({ action: "open-scores", label: `Show ${label}`, cls: "secondary", body: `${icon("crown")} Scores` })}${next}</div>`;
  }
  const waiting = game.waitingFor;
  const text = waiting
    ? `${waiting === room.selfId ? "Your" : escape(nameOf(room, waiting)) + "'s"} choice`
    : "Dishes revealed";
  return `<div class="game-dock" role="status"><div class="dock-copy"><strong>${text}</strong><small>Special dishes at work…</small></div></div>`;
}

function gameScreen(
  room: RoomView,
  game: GameView,
  voiceState: Readonly<VoiceState>,
): string {
  const me = game.players.find((p) => p.id === room.selfId);
  const dock =
    game.phase === "draft"
      ? dockDraft(room, game, me)
      : dockWaiting(room, game);
  return `${topbar(true, voiceState)}${statusPill(game)}${seatbar(room, game)}${dock}${handList(game)}${platesSummary(game)}`;
}

/* ------------------------------------------------------------------------------------------------
 * Dialogs
 * ---------------------------------------------------------------------------------------------- */

type DialogId =
  "choice" | "leave" | "voice" | "custom" | "menu" | "scores" | "plate";

function dialogShell(
  id: string,
  title: string,
  eyebrow: string,
  body: string,
): string {
  return `<div class="modal-shade"><section class="choice-card" role="dialog" aria-modal="true" aria-labelledby="dlg-title" data-dialog="${id}" data-panel><div class="eyebrow">${eyebrow}</div><h2 id="dlg-title" tabindex="-1">${escape(title)}</h2>${body}</section></div>`;
}

function cardButton(
  card: { id: string; type: DishKey; variant?: number },
  opts: {
    action: string;
    selected: boolean;
    disabled?: boolean;
    label?: string;
  },
): string {
  const name = dishName(card.type, card.variant);
  return `<button type="button" data-action="${opts.action}" data-key="${escape(card.id)}" aria-pressed="${opts.selected}"${opts.disabled ? " disabled" : ""} aria-label="${escape(opts.label ?? name)}" class="${opts.selected ? "selected" : ""}">${dishChip(card.type, card.variant)}<span>${escape(name)}</span></button>`;
}

function plateDialog(game: GameView): string {
  const player = game.players.find((p) => p.id === ui.inspectedPlayer);
  if (!player) return "";
  const dishes = player.played
    .map(
      (card) =>
        `<article class="plate-tile">${dishChip(card.flipped ? "flipped" : card.as.type, card.flipped ? undefined : card.as.variant)}<span>${escape(playedLabel(card))}${card.onWasabi ? " ×3" : ""}</span></article>`,
    )
    .join("");
  const desserts = player.desserts
    .map(
      (card) =>
        `<article class="plate-tile">${dishChip(card.type, card.variant)}<span>${escape(dishName(card.type, card.variant))}</span></article>`,
    )
    .join("");
  return dialogShell(
    "plate",
    player.name,
    `${player.score} POINTS`,
    `${dishes ? `<div class="choice-grid">${dishes}</div>` : "<p>The plate is waiting for its first dish.</p>"}${desserts ? `<div class="menu-section-title">DESSERTS KEPT</div><div class="choice-grid">${desserts}</div>` : ""}<div class="actions"><button class="primary" data-action="close-plate">${icon("arrow")} Back to the table</button></div>`,
  );
}

function choiceDialog(
  room: RoomView,
  game: GameView,
  choice: ChoiceView,
): string {
  const confirm = (label: string, enabled: boolean) =>
    `<div class="actions"><button class="primary coral" type="button" data-action="confirm-choice"${enabled ? "" : " disabled"}>${icon("check")} ${label}</button></div>`;
  switch (choice.kind) {
    case "chopsticks": {
      const grid = choice.options
        .map((c) =>
          cardButton(c, {
            action: "choose",
            selected: ui.choiceSel[0] === c.id,
          }),
        )
        .join("");
      return dialogShell(
        "choice",
        "Chopsticks! Second dish",
        `${icon("chopsticks")} BONUS`,
        `<div class="choice-grid" role="group" aria-label="Pick a second dish">${grid}</div>${confirm("Take it", ui.choiceSel.length === 1)}`,
      );
    }
    case "spoon": {
      const types = [...new Set(choice.asks.map((a) => a.type))];
      const groups = types
        .map((type) => {
          const buttons = choice.asks
            .map((ask, index) => ({ ask, index }))
            .filter(({ ask }) => ask.type === type)
            .map(
              ({ ask, index }) =>
                `<button type="button" data-action="choose-ask" data-key="${index}" aria-pressed="${ui.askSel !== null && sameAsk(ui.askSel, ask)}" class="${ui.askSel !== null && sameAsk(ui.askSel, ask) ? "selected" : ""}"><span>${escape(askLabel(ask))}</span></button>`,
            )
            .join("");
          return `<div class="choice-group">${dishChip(type)}<span>${escape(DISHES[type].name)}</span></div><div class="choice-grid">${buttons}</div>`;
        })
        .join("");
      return dialogShell(
        "choice",
        "Spoon! Ask for a dish",
        `${icon("bowl")} BONUS`,
        `<p>The first friend to your left holding it hands it over.</p><div class="scroll-content">${groups}</div>${confirm("Ask", ui.askSel !== null)}`,
      );
    }
    case "menu": {
      const grid = choice.drawn
        .map((c) =>
          cardButton(c, {
            action: "choose",
            selected: ui.choiceSel[0] === c.id,
            disabled: !choice.choosable.includes(c.id),
          }),
        )
        .join("");
      return dialogShell(
        "choice",
        "Menu! Order one dish",
        `${icon("menu")} FOUR DRAWN`,
        `<div class="choice-grid" role="group" aria-label="Drawn dishes">${grid}</div><p>Menus cannot be ordered again.</p>${confirm("Order it", ui.choiceSel.length === 1)}`,
      );
    }
    case "copy": {
      const target = choice.targets.find((t) => t.id === ui.choiceSel[0]);
      const grid = choice.targets
        .map((c) =>
          cardButton(
            { id: c.id, type: c.as.type, variant: c.as.variant },
            {
              action: "choose",
              selected: ui.choiceSel[0] === c.id,
              label: playedLabel(c),
            },
          ),
        )
        .join("");
      const wasabi =
        target &&
        target.as.type === "nigiri" &&
        !target.flipped &&
        choice.emptyWasabi
          ? `<div class="actions">${button({ action: "toggle-wasabi", label: "Put the copy on your wasabi", cls: "bonus-toggle", pressed: ui.useWasabi, body: `${icon("leaf")}<span>On my wasabi</span>` })}</div>`
          : "";
      return dialogShell(
        "choice",
        "Special order! Copy a dish",
        `${icon("star")} COPY`,
        `<div class="choice-grid" role="group" aria-label="Dishes you can copy">${grid}</div>${wasabi}${confirm("Copy it", target !== undefined)}`,
      );
    }
    case "takeout": {
      const grid = choice.options
        .map((c) =>
          cardButton(
            { id: c.id, type: c.as.type, variant: c.as.variant },
            {
              action: "toggle-takeout",
              selected: ui.choiceSel.includes(c.id),
              label: playedLabel(c),
            },
          ),
        )
        .join("");
      return dialogShell(
        "choice",
        "Takeout box! Flip dishes",
        `${icon("plate")} EACH WORTH 2`,
        `<p>Boxed dishes are worth 2 each and stop counting as their dish.</p><div class="choice-grid" role="group" aria-label="Dishes to box">${grid}</div>${confirm(ui.choiceSel.length === 0 ? "Keep all" : `Box ${ui.choiceSel.length}`, true)}`,
      );
    }
    case "give": {
      const grid = choice.options
        .map((c) =>
          cardButton(c, {
            action: "choose",
            selected: ui.choiceSel[0] === c.id,
          }),
        )
        .join("");
      return dialogShell(
        "choice",
        `${nameOf(room, choice.to)} used a spoon`,
        `${icon("bowl")} ASKED FOR ${escape(askLabel(choice.ask)).toUpperCase()}`,
        `<div class="choice-grid" role="group" aria-label="Choose which dish to hand over">${grid}</div>${confirm("Hand it over", ui.choiceSel.length === 1)}`,
      );
    }
    default: {
      const exhaustive: never = choice;
      return exhaustive;
    }
  }
}

function scoreDialog(room: RoomView, game: GameView): string {
  const plan = scoreShow.plan;
  if (!plan) return "";
  const isHost = room.hostId === room.selfId;
  const tally = tallyMarkup(plan, {
    elapsed: scoreShow.elapsed(),
    selfId: room.selfId,
  });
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
  return `<div class="modal-shade"><section class="score-card tally-card${tally.settled ? " settled" : ""}" style="${tally.style}" role="dialog" aria-modal="true" aria-labelledby="dlg-title" data-dialog="scores" data-panel>${tally.head}${tally.board}<div class="tally-actions">${action}</div><div class="tally-links">${skip}<button class="small-button" type="button" data-action="close-scores">Look at the table</button></div></section></div>`;
}

function customDialog(room: RoomView): string {
  const draft = ui.customDraft;
  const count = playerCountForMenu(room);
  const group = (
    title: string,
    hint: string,
    category: DishCategory,
    selected: readonly string[],
    action: string,
  ) => {
    const buttons = DISH_KEYS.filter((key) => DISHES[key].category === category)
      .map((key) => {
        const info = DISHES[key];
        const blocked = count < info.minPlayers || count > info.maxPlayers;
        const on = selected.includes(key);
        return `<button type="button" data-action="${action}" data-key="${key}" aria-pressed="${on}" class="${on ? "selected" : ""}"${blocked ? " disabled" : ""} title="${escape(blocked ? `${info.minPlayers}–${info.maxPlayers} players only` : info.scoring)}">${escape(info.name)}</button>`;
      })
      .join("");
    return `<div class="custom-section"><span>${title}</span><span>${hint}</span></div><div class="custom-grid" role="group" aria-label="${title}">${buttons}</div>`;
  };
  const problem = validateMenu(draft, count);
  const body = `${group("Rolls", "pick 1", "roll", [draft.roll], "dish-roll")}${group("Appetizers", `pick 3 · ${draft.appetizers.length}/3`, "appetizer", draft.appetizers, "dish-appetizer")}${group("Specials", `pick 2 · ${draft.specials.length}/2`, "special", draft.specials, "dish-special")}${group("Dessert", "pick 1", "dessert", [draft.dessert], "dish-dessert")}${problem ? `<p class="choice-error" role="status">${escape(problem)}</p>` : ""}<div class="actions"><button class="secondary" type="button" data-action="close-custom">Cancel</button><button class="primary coral" type="button" data-action="apply-custom"${problem ? " disabled" : ""}>${icon("check")} Use this menu</button></div>`;
  return `<div class="modal-shade"><section class="choice-card" style="width:520px" role="dialog" aria-modal="true" aria-labelledby="dlg-title" data-dialog="custom" data-panel><div class="eyebrow">${icon("menu")} YOUR OWN MENU</div><h2 id="dlg-title" tabindex="-1">Build the menu</h2><div class="scroll-content">${body}</div></section></div>`;
}

function leaveDialog(room: RoomView): string {
  const inGame = room.game !== null && room.game.phase !== "finished";
  return dialogShell(
    "leave",
    "Leave the table?",
    `${icon("exit")} TABLE ${escape(room.code)}`,
    `<p>${inGame ? "Your seat stays reserved. Come back with the same link on this device." : "You can rejoin with the invite link."}</p><div class="actions"><button class="secondary" type="button" data-action="cancel-leave" data-autofocus>Stay</button><button class="primary coral" type="button" data-action="confirm-leave">${icon("exit")} Leave</button></div>`,
  );
}

function voiceDialog(): string {
  return dialogShell(
    "voice",
    "Talk with the table?",
    `${icon("mic")} VOICE CHAT`,
    `<p>Your microphone is only used for live voice chat with players at this table. Your browser will ask for permission. You can mute or leave at any time.</p><div class="actions"><button class="secondary" type="button" data-action="voice-cancel">Not now</button><button class="primary coral" type="button" data-action="voice-allow" data-autofocus>${icon("mic")} Allow microphone</button></div>`,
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

function dialogHtml(id: DialogId | null, room: RoomView | null): string {
  if (!id) return "";
  switch (id) {
    case "choice":
      return room?.game?.choice
        ? choiceDialog(room, room.game, room.game.choice)
        : "";
    case "leave":
      return room ? leaveDialog(room) : "";
    case "voice":
      return voiceDialog();
    case "custom":
      return room ? customDialog(room) : "";
    case "menu":
      return paperMenu(
        menuDishes(room?.game?.menu ?? room?.menu ?? DEFAULT_MENU),
      );
    case "scores":
      return room?.game ? scoreDialog(room, room.game) : "";
    case "plate":
      return room?.game ? plateDialog(room.game) : "";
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

function fidOf(el: HTMLElement): string {
  return el.dataset.fid ?? el.id;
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

function findByFid(root: ParentNode, fid: string): HTMLElement | null {
  const found =
    root.querySelector(`[data-fid="${CSS.escape(fid)}"]`) ??
    (fid ? root.querySelector(`#${CSS.escape(fid)}`) : null);
  return found instanceof HTMLElement ? found : null;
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
  if (room && game) reconcileGameState(room, game, fresh);
  else {
    ui.inspectedPlayer = null;
    ui.trayKey = "";
    ui.scoreKey = "";
    ui.revealMark = null;
    ui.seen = room && fresh ? { kind: "lobby" } : { kind: "none" };
    scoreShow.track("", null, false);
    fx.clear();
  }

  const dialog = activeDialog(room);
  const focus = captureFocus();
  const wasOpen = lastDialog;

  let screen: string;
  let screenClass: string;
  if (!room) {
    screen = `${topbar(false, voiceState)}${landing(state)}${footer}`;
    screenClass = "landing-screen";
  } else if (!game) {
    screen = `${topbar(true, voiceState)}${lobby(room, voiceState)}${footer}`;
    screenClass = "lobby-screen";
  } else {
    screen = gameScreen(room, game, voiceState);
    screenClass = "game-screen";
  }
  const banner =
    room && (state.link !== "online" || state.resuming)
      ? `<div class="reconnect-banner" role="status">${state.link === "offline" || state.resuming ? "Reconnecting to the table…" : "Connecting…"}</div>`
      : "";
  const dlg = dialogHtml(dialog, room);
  uiEl.className = `${screenClass}${ui.busy ? " connecting" : ""}`;
  uiEl.innerHTML = `${screen}${banner}${dlg}`;
  if (dialog !== null && wasOpen === dialog)
    uiEl.querySelector(".modal-shade")?.classList.add("steady");
  const paper = uiEl.querySelector<HTMLElement>(".paper-menu");
  if (paper) {
    if (ui.menuClosing) paper.classList.add("leaving");
    else if (wasOpen === "menu") paper.style.animation = "none";
  }
  uiEl.querySelectorAll<HTMLElement>("[data-action]").forEach((el) => {
    el.dataset.fid ??= `${el.dataset.action ?? ""}:${el.dataset.key ?? ""}`;
  });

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
  lastDialog = dialog;

  syncScene(room, game, dialog !== null);
  syncHeldMenu();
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
    played: p.played,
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

let menuCloseTimer: number | undefined;

function syncHeldMenu(): void {
  const paper = uiEl.querySelector<HTMLElement>(".paper-menu");
  scene?.setMenuOpen(
    paper !== null && !ui.menuClosing,
    paper
      ? {
          left: paper.offsetLeft,
          top: paper.offsetTop,
          width: paper.offsetWidth,
          height: paper.offsetHeight,
        }
      : undefined,
  );
}

function closeMenu(): void {
  if (ui.menuClosing) return;
  ui.menuClosing = true;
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
        ? await connection.create(ui.name)
        : kind === "join"
          ? await connection.join(code, ui.name)
          : await connection.resume(code);
    if (!view)
      throw new Error(
        "That seat is no longer available. Join again with your name.",
      );
    ui.joinCode = "";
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
  ui.askSel = null;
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
        emptyWasabiExists(me)
      )
        action.useWasabi = ui.useWasabi;
    }
  }
  return run(() => connection.act(action));
}

function submitChoice(): Promise<boolean> {
  const current = currentGame();
  const choice = current?.game.choice;
  if (!current || !choice) return Promise.resolve(false);
  const first = ui.choiceSel[0];
  switch (choice.kind) {
    case "chopsticks":
      return first === undefined
        ? Promise.resolve(false)
        : run(() => connection.act({ type: "chopsticks", cardId: first }));
    case "spoon": {
      const ask = ui.askSel;
      return ask === null
        ? Promise.resolve(false)
        : run(() => connection.act({ type: "spoon", ask }));
    }
    case "menu":
      return first === undefined
        ? Promise.resolve(false)
        : run(() => connection.act({ type: "menu", cardId: first }));
    case "copy": {
      if (first === undefined) return Promise.resolve(false);
      const target = choice.targets.find((t) => t.id === first);
      const wasabi =
        target !== undefined &&
        target.as.type === "nigiri" &&
        !target.flipped &&
        choice.emptyWasabi;
      return run(() =>
        connection.act(
          wasabi
            ? { type: "copy", cardId: first, useWasabi: ui.useWasabi }
            : { type: "copy", cardId: first },
        ),
      );
    }
    case "takeout": {
      const cardIds = [...ui.choiceSel];
      return run(() => connection.act({ type: "takeout", cardIds }));
    }
    case "give":
      return first === undefined
        ? Promise.resolve(false)
        : run(() => connection.act({ type: "give", cardId: first }));
    default: {
      const exhaustive: never = choice;
      return exhaustive;
    }
  }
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
    toast("Invite link copied");
    announce("Invite link copied");
  };
  if (navigator.clipboard?.writeText)
    navigator.clipboard.writeText(link).then(done, () => toast(link));
  else toast(link);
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
  leave: () => {
    ui.leaveAsk = true;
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
  },
  "voice-cancel": () => {
    ui.voiceAsk = false;
    render();
  },
  "voice-leave": () => {
    voice.disable();
    announce("Left voice chat");
  },
  "reveal-tray": () => {
    ui.covered = false;
    ui.focusAfterReveal = keyboardUser;
    announce("Tray open. Choose a dish.");
    render();
  },
  "select-card": (el) => {
    const game = currentGame()?.game;
    const card = game?.hand.find((c) => c.id === el.dataset.key);
    if (!card) return;
    ui.selected = ui.selected === card.id ? null : card.id;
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
  play: () => void submitPick(),
  unpick: () => void run(() => connection.act({ type: "unpick" })),
  choose: (el) => {
    const id = el.dataset.key;
    if (id === undefined) return;
    ui.choiceSel = ui.choiceSel[0] === id ? [] : [id];
    render();
  },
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
    if (!ask) return;
    ui.askSel = ask;
    render();
  },
  "confirm-choice": () => void submitChoice(),
  "open-scores": () => {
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
  if (isAction(name)) void handlers[name](target);
});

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
  if (isAction(name) && submit) void handlers[name](submit);
});

uiEl.addEventListener("input", (event) => {
  const target = event.target;
  if (target instanceof HTMLInputElement && target.id === "player-name")
    ui.name = target.value;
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

document.addEventListener("keydown", (event) => {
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
    else if (id === "voice") ui.voiceAsk = false;
    else if (id === "leave") ui.leaveAsk = false;
    else if (id === "scores") ui.scoresOpen = false;
    else return;
    event.preventDefault();
    render();
    return;
  }
  if (event.key !== "Tab") return;
  const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const first = items[0];
  const last = items[items.length - 1];
  if (!first || !last) return;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !dialog.contains(active)) {
    event.preventDefault();
    first.focus();
  } else if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
});

/* ------------------------------------------------------------------------------------------------
 * Connection and voice wiring
 * ---------------------------------------------------------------------------------------------- */

const endedMessages: Record<NonNullable<ConnectionState["ended"]>, string> = {
  replaced: "This seat was opened in another tab.",
  closed: "The table closed after sitting idle.",
  lost: "Your seat could not be recovered.",
};

connection.subscribe((state) => {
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

voice.subscribe((state) => {
  if (state.message !== ui.lastVoiceMessage) {
    ui.lastVoiceMessage = state.message;
    if (state.message) toast(state.message, "error");
  }
  render();
});

window.addEventListener("resize", () => {
  scene?.resize();
  syncHeldMenu();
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
