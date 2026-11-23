import { DISHES, dishName } from "../../game/catalog";
import type {
  BonusCall,
  CardAsk,
  GameView,
  PlayedCard,
  PublicPlayer,
  RevealEvent,
} from "../../game/types";
import { MAX_PLAYERS, MIN_PLAYERS } from "../../shared/limits";
import type { RoomView } from "../../shared/protocol";
import { sfx, type SfxName } from "../audio/sfx";
import type { IconName } from "./primitives";
import {
  planTally,
  prefersReducedMotion,
  type ScoreShow,
  type SeatBadge,
  type TableFx,
} from "./score-animation";
import type { LeavePromise, RevealMark, Seen, UiState } from "./state";

/** After a reconnect or reload the table replays missed motion; its sounds are held back this long. */
const RECOVERY_HUSH_MS = 5000;

export function nameOf(room: RoomView, id: string): string {
  return (
    room.game?.players.find((p) => p.id === id)?.name ??
    room.players.find((p) => p.id === id)?.name ??
    "Someone"
  );
}

export function playerCountForMenu(room: RoomView): number {
  return Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, room.players.length));
}

export const CALL_ICON = {
  chopsticks: "chopsticks",
  spoon: "bowl",
  menu: "menu",
  takeout: "plate",
} as const satisfies Record<BonusCall["kind"], IconName>;

const CALL_DISH = {
  chopsticks: "chopsticks",
  spoon: "spoon",
  menu: "menu",
  takeout: "takeout-box",
} as const;

export function playedLabel(card: PlayedCard): string {
  if (card.flipped) return "Face-down box";
  if (card.copying !== undefined)
    return `${DISHES["special-order"].name}: ${dishName(card.as.type, card.as.variant)}`;
  return dishName(card.type, card.variant);
}

/** A played card as a chooser must tell it apart: identical dishes differ by the wasabi they sit on. */
export const cardLabel = (card: PlayedCard): string =>
  `${playedLabel(card)}${card.onWasabi ? " on wasabi" : ""}`;

export const askLabel = (ask: CardAsk): string =>
  ask.variant === undefined
    ? `Any ${DISHES[ask.type].name}`
    : dishName(ask.type, ask.variant);

/** One public bonus call (p6, p13): the printed number and, once announced, the spoon's ask. Never the gift. */
export const callAction = (call: BonusCall): string => {
  const dish = `${DISHES[CALL_DISH[call.kind]].name} ${call.order}`;
  return call.ask === undefined
    ? `calls ${dish}`
    : `asks for ${askLabel(call.ask)} with ${dish}`;
};

export const callText = (room: RoomView, call: BonusCall): string =>
  `${nameOf(room, call.playerId)} ${callAction(call)}`;

export function eventText(room: RoomView, event: RevealEvent): string {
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

export function emptyWasabiExists(player: PublicPlayer | undefined): boolean {
  if (!player) return false;
  return player.played.some(
    (c) =>
      !c.flipped &&
      c.as.type === "wasabi" &&
      !player.played.some((n) => n.onWasabi === c.id),
  );
}

export function copyTargets(player: PublicPlayer | undefined): PlayedCard[] {
  return (player?.played ?? []).filter(
    (c) => c.as.type !== "menu" && c.as.type !== "takeout-box",
  );
}

export function choiceKeyOf(game: GameView): string {
  const choice = game.choice;
  if (!choice) return "";
  const ids = (() => {
    switch (choice.kind) {
      case "chopsticks":
      case "takeout":
      case "give":
        return choice.options.map((c) => c.id);
      case "spoon":
        return [];
      case "menu":
        return choice.drawn.map((c) => c.id);
      case "copy":
        return [choice.cardId, ...choice.targets.map((c) => c.id)];
      default: {
        const exhaustive: never = choice;
        return exhaustive;
      }
    }
  })();
  return `${game.round}:${game.turn}:${choice.kind}:${ids.join(",")}`;
}

/** One pending choice: its options and the bonus call under way (two Takeout Boxes can offer the same dishes). */
export function choiceIdentity(game: GameView): string {
  return `${choiceKeyOf(game)}#${game.calls[0]?.order ?? ""}`;
}

/** The host may end a game in progress (a finished one goes back with Back to the lobby). */
export function canEndGame(room: RoomView, game: GameView): boolean {
  return room.hostId === room.selfId && game.phase !== "finished";
}

export function leavePromise(
  room: RoomView | null,
  isSeated: boolean,
): LeavePromise {
  // Offline, the view may be old (the game could have ended meanwhile): promise only what holds either way.
  if (!isSeated) return "held";
  return room?.game != null && room.game.phase !== "finished"
    ? "kept"
    : "released";
}

/** After a refused Leave: what confirming again would do to the seat now. */
export const RETRY_LEAVE: Readonly<Record<LeavePromise, string>> = {
  kept: "Leave again to step away; your seat stays reserved.",
  released: "Confirm Leave again to give up your seat.",
  held: "You are offline; try again once you are back.",
};

export const LEAVE_NOTE: Readonly<Record<LeavePromise, string>> = {
  kept: "Your seat stays reserved on this device.",
  released: "You give up your seat at this table.",
  held: "You are offline: come back soon and you can try to reclaim your seat.",
};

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
function playRevealSounds(
  plays: number,
  events: readonly RevealEvent[],
): void {
  const flips = Math.min(plays, 8);
  for (let i = 0; i < flips; i += 1)
    sfx.play("reveal", { delay: i * 0.08, pitch: i % 3 });
  const after = flips * 0.08 + 0.15;
  if (events.length === 0 && plays > 0) sfx.play("ding", { delay: after });
  events.slice(0, 6).forEach((event, i) => {
    sfx.play(EVENT_SOUND[event.kind], { delay: after + i * 0.4 });
  });
}

interface NarrateDeps {
  uiEl: HTMLElement;
  fx: TableFx;
  afterRender: (() => void)[];
  toast: (message: string, kind?: "info" | "error", aboutGame?: boolean) => void;
  announce: (message: string, aboutGame?: boolean) => void;
}

interface ReconcileDeps extends NarrateDeps {
  scoreShow: ScoreShow;
}

/** Narrates only the part of the public reveal this page has not shown yet. */
function narrateReveal(
  ui: UiState,
  room: RoomView,
  game: GameView,
  deps: NarrateDeps,
): void {
  const reveal = game.lastReveal;
  const mark = markOf(room, game);
  const prev = ui.revealMark;
  ui.revealMark = mark;
  if (prev === null || sameMark(prev, mark) || !reveal) return;
  const sameTurn = prev.round === mark.round && prev.turn === mark.turn;
  const plays = reveal.plays.slice(sameTurn ? prev.plays : 0);
  const events = reveal.events.slice(sameTurn ? prev.events : 0);
  const called = mark.calls.filter(
    (text) => !sameTurn || !prev.calls.includes(text),
  );
  const eventLines = events.map((event) => eventText(room, event));
  playRevealSounds(plays.length, events);
  if (eventLines.length > 0) deps.toast(eventLines.join(". "), "info", true);
  if (called.length + eventLines.length > 0)
    deps.announce([...called, ...eventLines].join(". "), true);
  if (game.phase !== "draft" && game.phase !== "actions") return;
  const points = new Map<string, number>();
  for (const event of events)
    if (event.kind === "uramaki")
      points.set(
        event.playerId,
        (points.get(event.playerId) ?? 0) + event.points,
      );
  const players = game.players.filter(
    (p) => plays.some((play) => play.playerId === p.id) || points.has(p.id),
  );
  if (players.length === 0) return;
  deps.afterRender.push(() => {
    const badges = players.flatMap((p): SeatBadge[] => {
      const seat = deps.uiEl.querySelector(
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
    deps.fx.seatBadges(badges);
  });
}

/**
 * Resets per-turn selections whenever the situation they referred to changed. `fresh` is false while
 * the link is down or a seat is being reclaimed: views may be missed then, so effects stay off until
 * the first view after the gap, which is treated like a first view (settled, nothing replayed).
 */
export function reconcileGameState(
  ui: UiState,
  room: RoomView,
  game: GameView,
  fresh: boolean,
  deps: ReconcileDeps,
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
    deps.fx.clear();
  }
  deps.scoreShow.track(
    scoreKey,
    planTally(game),
    watchedPlay && !prefersReducedMotion(),
    watchedPlay,
  );
  if (seen.kind === "none") deps.scoreShow.silence();
  if (scoreKey !== "" && scoreKey !== prevScoreKey && watchedPlay)
    sfx.play("scoreOpen");

  const newRound =
    game.phase === "draft" &&
    (seen.kind === "lobby" ||
      (seen.kind === "game" && seen.round !== game.round));
  if (newRound)
    deps.afterRender.push(() => {
      sfx.play("gong");
      deps.fx.roundBanner(game.round, game.totalRounds);
    });
  ui.seen = fresh
    ? { kind: "game", round: game.round, phase: game.phase }
    : { kind: "none" };

  if (fresh) narrateReveal(ui, room, game, deps);
  else ui.revealMark = null;
}
