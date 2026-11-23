import { DEFAULT_MENU, DISHES, dishName, type DishKey } from "../../../game/catalog";
import type { ChoiceView, GameView } from "../../../game/types";
import type { RoomView } from "../../../shared/protocol";
import type { SfxName } from "../../audio/sfx";
import {
  LEAVE_NOTE,
  askLabel,
  cardLabel,
  choiceIdentity,
  nameOf,
  playedLabel,
  playerCountForMenu,
} from "../game-view";
import { region, type Region } from "../patcher";
import {
  button,
  cardButton,
  dialogShell,
  dishChip,
  dishImage,
  escape,
  icon,
  menuDishes,
  type DialogId,
  type IconName,
  type MenuDish,
} from "../primitives";
import { tallyMarkup, type ScoreShow, type TallyMarkup } from "../score-animation";
import type { UiState } from "../state";
import { menuPlanner } from "./menu-planner";

export type { DialogId } from "../primitives";

function paperMenu(dishes: MenuDish[]): string {
  return `<div class="modal-shade" data-action="close-menu"><section class="paper-menu" role="dialog" aria-modal="true" aria-label="Tonight's menu" data-panel><header><button type="button" class="close-button" data-action="close-menu" aria-label="Close menu" aria-keyshortcuts="M">${icon("close")}</button><span class="eyebrow">お 品 書 き</span><h2>Tonight’s menu</h2></header>${dishes.map((d) => `<article class="dish-row"><div class="dish-thumb" style="--dish-color:${escape(d.color)}">${dishImage(d.type)}</div><div><h3>${escape(d.name)}</h3><p>${escape(d.description)}</p></div></article>`).join("")}</section></div>`;
}

function plateDialog(
  game: GameView,
  inspectedPlayer: string | null,
): string {
  const player = game.players.find((p) => p.id === inspectedPlayer);
  if (!player) return "";
  const tile = (
    type: DishKey | "flipped",
    variant: number | undefined,
    label: string,
  ) =>
    `<article class="plate-tile">${dishChip(type, variant)}<span>${escape(label)}</span></article>`;
  const dishes = player.played
    .map((card) =>
      card.flipped
        ? tile("flipped", undefined, playedLabel(card))
        : tile(
            card.as.type,
            card.as.variant,
            `${playedLabel(card)}${card.onWasabi ? " ×3" : ""}`,
          ),
    )
    .join("");
  const desserts = player.desserts
    .map((card) =>
      tile(card.type, card.variant, dishName(card.type, card.variant)),
    )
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
function choiceDialog(
  room: RoomView,
  choice: ChoiceView,
  ui: Readonly<UiState>,
  isSeated: boolean,
): string {
  const title = (name: IconName, text: string) =>
    `${icon(name)} ${escape(text)}`;
  // The host can still stop the game from a choice that would otherwise keep the table options out of reach.
  const end =
    room.hostId === room.selfId
      ? `<div class="tally-links">${button({ action: "end-game", label: "End game for everyone", cls: "small-button", body: "End game", disabled: !isSeated })}</div>`
      : "";
  // Keyed by the pending choice: a rebuild of the same one keeps its scroll, the next one starts at the top.
  const scrollKey = room.game ? `choice-${choiceIdentity(room.game)}` : "choice";
  const choiceShell = (heading: string, content: string) =>
    dialogShell("choice", heading, content + end, undefined, undefined, scrollKey);
  const grid = (label: string, cells: string) =>
    `<div class="choice-grid" role="group" aria-label="${escape(label)}">${cells}</div>`;
  switch (choice.kind) {
    case "chopsticks":
      return choiceShell(
        title("chopsticks", "Take a second dish"),
        grid(
          "Second dish",
          choice.options
            .map((c) =>
              cardButton(c, {
                action: "choose",
                label: `Take ${dishName(c.type, c.variant)}`,
              }),
            )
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
                  text: c.onWasabi
                    ? `${dishName(c.as.type, c.as.variant)} on wasabi`
                    : undefined,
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
              text: c.onWasabi
                ? `${dishName(c.as.type, c.as.variant)} on wasabi`
                : undefined,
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
        title(
          "bowl",
          `${nameOf(room, choice.to)} asks for ${askLabel(choice.ask)}`,
        ),
        grid(
          "Choose which dish to hand over",
          choice.options
            .map((c) =>
              cardButton(c, {
                action: "choose",
                label: `Hand over ${dishName(c.type, c.variant)}`,
              }),
            )
            .join(""),
        ),
      );
    default: {
      const exhaustive: never = choice;
      return exhaustive;
    }
  }
}

function scoreDialog(
  room: RoomView,
  game: GameView,
  scoreShow: ScoreShow,
  busy: boolean,
): Region {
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
      ? `<button class="primary coral" type="button" data-action="next-round" data-autofocus${busy ? " disabled" : ""}>${icon("arrow")} Next round</button>`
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

function leaveDialog(
  ui: Readonly<UiState>,
  leavingTable: boolean,
): string {
  const stay = leavingTable ? " disabled" : " data-autofocus";
  return dialogShell(
    "leave",
    leavingTable ? "Leaving the table…" : "Leave the table?",
    `<p id="leave-warning">${LEAVE_NOTE[ui.leavePromise]}</p><div class="actions"><button class="secondary" type="button" data-action="cancel-leave"${stay}>Stay</button><button class="primary coral" type="button" data-action="confirm-leave"${ui.busy || leavingTable ? " disabled" : ""}>${icon("exit")} ${leavingTable ? "Leaving…" : "Leave"}</button></div>`,
    leavingTable ? undefined : "cancel-leave",
    "leave-warning",
  );
}

function endDialog(opts: {
  ending: boolean;
  canConfirmEnd: boolean;
}): string {
  const { ending, canConfirmEnd } = opts;
  const keep = ending ? " disabled" : " data-autofocus";
  return dialogShell(
    "end",
    // While the request is out its heading (which then holds focus) says so too, even scrolled on a short screen.
    ending ? "Ending the game…" : "End the game for everyone?",
    `<p id="end-warning">Scores so far are dropped and the whole table goes back to the lobby.</p><div class="actions"><button class="secondary" type="button" data-action="cancel-end" data-key="keep"${keep}>Keep playing</button><button class="primary coral" type="button" data-action="confirm-end"${canConfirmEnd ? "" : " disabled"}>${icon("stop")} ${ending ? "Ending…" : "End game"}</button></div>`,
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

export function activeDialog(
  room: RoomView | null,
  ui: Readonly<UiState>,
  leavingTable: boolean,
): DialogId | null {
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

/**
 * Sound for a dialog appearing or going away. The menu, the tally's own opening and the voice prompt's end (allow gives
 * voiceOn, cancel a click) have their own cues.
 */
export function dialogCue(
  from: DialogId | null,
  to: DialogId | null,
): SfxName | null {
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

interface DialogRegionContext {
  ui: Readonly<UiState>;
  scoreShow: ScoreShow;
  isSeated: boolean;
  leavingTable: boolean;
  ending: boolean;
  canConfirmEnd: boolean;
}

export function dialogRegion(
  id: DialogId | null,
  room: RoomView | null,
  ctx: DialogRegionContext,
): Region {
  switch (id) {
    case null:
      return region("");
    case "choice":
      return region(
        room?.game?.choice
          ? choiceDialog(room, room.game.choice, ctx.ui, ctx.isSeated)
          : "",
      );
    case "leave":
      return region(room ? leaveDialog(ctx.ui, ctx.leavingTable) : "");
    case "end":
      return region(
        endDialog({ ending: ctx.ending, canConfirmEnd: ctx.canConfirmEnd }),
      );
    case "voice":
      return region(voiceDialog());
    case "custom":
      return region(
        room
          ? menuPlanner(ctx.ui.customDraft, playerCountForMenu(room))
          : "",
      );
    case "menu":
      return region(
        paperMenu(menuDishes(room?.game?.menu ?? room?.menu ?? DEFAULT_MENU)),
      );
    case "scores":
      return room?.game
        ? scoreDialog(room, room.game, ctx.scoreShow, ctx.ui.busy)
        : region("");
    case "plate":
      return region(
        room?.game ? plateDialog(room.game, ctx.ui.inspectedPlayer) : "",
      );
    default: {
      const exhaustive: never = id;
      return exhaustive;
    }
  }
}
