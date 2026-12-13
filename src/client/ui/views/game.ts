import { DISHES, dishName } from "../../../game/catalog";
import type { GameView, PublicPlayer } from "../../../game/types";
import type { RoomView } from "../../../shared/protocol";
import type { VoiceState } from "../../net/voice";
import {
  CALL_ICON,
  askLabel,
  callAction,
  callText,
  canEndGame,
  cardLabel,
  copyTargets,
  emptyWasabiExists,
  nameOf,
} from "../game-view";
import { region, type Region } from "../patcher";
import { avatar, button, dishImage, escape, icon } from "../primitives";
import type { UiState } from "../state";
import { topbar } from "./chrome";

function seatbar(room: RoomView, game: GameView): Region {
  const seats = game.players.map((p, i) => {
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
  const total = game.totalRounds;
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

function handList(
  ui: Readonly<UiState>,
  game: GameView,
  hasScene: boolean,
): string {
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
  return `<div class="a11y-hand${hasScene ? "" : " visible"}" data-scroll-key="tray-hand" role="group" aria-label="Your tray, pick a dish">${ui.covered ? "" : items}</div>`;
}

function bonusToggles(
  ui: Readonly<UiState>,
  game: GameView,
  me: PublicPlayer | undefined,
): string {
  return (["chopsticks", "spoon"] as const)
    .flatMap((kind) => game.bonuses[kind].map((id) => ({ kind, id })))
    .filter(({ kind }) => kind === "spoon" || game.hand.length >= 2)
    .map(({ kind, id }) => {
      const active = ui[kind] === id;
      const shortcutKey = ui[kind] ?? game.bonuses[kind][0];
      const order = me?.played.find((c) => c.id === id)?.as.order;
      return button({
        action: kind === "chopsticks" ? "toggle-chopsticks" : "toggle-spoon",
        key: id,
        label: `${DISHES[kind].name}${order ? ` ${order}` : ""}`,
        cls: "bonus-toggle tip tip-up",
        pressed: active,
        shortcut:
          id === shortcutKey ? (kind === "chopsticks" ? "H" : "S") : undefined,
        body: `${icon(kind === "chopsticks" ? "chopsticks" : "bowl")}${order ? `<span>${order}</span>` : ""}`,
      });
    })
    .join("");
}

function copySelect(
  ui: Readonly<UiState>,
  me: PublicPlayer | undefined,
): string {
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

function dockDraft(
  ui: Readonly<UiState>,
  game: GameView,
  me: PublicPlayer | undefined,
): string {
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
  return `<div class="game-dock" role="group" aria-label="Your turn">${bonusToggles(ui, game, me)}${selected?.type === "special-order" ? copySelect(ui, me) : ""}${play}</div>`;
}

function dockWaiting(
  ui: Readonly<UiState>,
  room: RoomView,
  game: GameView,
): string {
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

interface GameScreenContext {
  ui: Readonly<UiState>;
  hasScene: boolean;
  isSeated: boolean;
  lookHint: (dock: string) => string;
}

export function gameScreen(
  room: RoomView,
  game: GameView,
  voiceState: Readonly<VoiceState>,
  ctx: GameScreenContext,
): Region[] {
  const me = game.players.find((p) => p.id === room.selfId);
  const dock =
    game.phase === "draft"
      ? dockDraft(ctx.ui, game, me)
      : dockWaiting(ctx.ui, room, game);
  return [
    region(
      topbar(statusPill(game), true, voiceState, {
        moreOpen: ctx.ui.moreOpen,
        canEnd: canEndGame(room, game),
        isSeated: ctx.isSeated,
      }),
    ),
    seatbar(room, game),
    region(dock),
    region(ctx.lookHint(dock)),
    region(handList(ctx.ui, game, ctx.hasScene)),
    region(platesSummary(game)),
  ];
}
