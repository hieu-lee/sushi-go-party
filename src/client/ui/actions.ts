import type { PickAction } from "../../game/actions";
import { PRESET_MENUS, dishName } from "../../game/catalog";
import type { GameView } from "../../game/types";
import { NAME_MAX } from "../../shared/limits";
import type { RoomView } from "../../shared/protocol";
import { music } from "../audio/music";
import { sfx, type SfxName } from "../audio/sfx";
import {
  RequestError,
  normalizeCode,
  type ConnectionState,
  type RoomConnection,
} from "../net/connection";
import type { VoiceChat } from "../net/voice";
import type { SushiScene } from "../scene/scene";
import { errorMessage, type FeedbackController } from "./feedback";
import {
  RETRY_LEAVE,
  choiceIdentity,
  copyTargets,
  emptyWasabiExists,
  leavePromise,
} from "./game-view";
import type { LookController } from "./look-controller";
import { choiceScrollers, fidOf, type ChoiceFocusState } from "./patcher";
import type { ActionName } from "./primitives";
import { prefersReducedMotion, type ScoreShow } from "./score-animation";
import {
  resetLocalGameState,
  setUrlRoom,
  storeName,
  toggleDish,
  toggleIn,
  validCode,
  type DishGroup,
  type UiState,
} from "./state";
import { canFullscreen } from "./views/chrome";

type Handler = (el: HTMLElement) => void | Promise<void>;

/** Actions whose own handler or dialog change plays the cue, so the generic click stays quiet. */
export const SOUND_OWNED: ReadonlySet<ActionName> = new Set<ActionName>([
  "open-menu",
  "close-menu",
  "open-emotes",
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
  "photo-shutter",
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

const ENDED_MESSAGES: Record<NonNullable<ConnectionState["ended"]>, string> = {
  replaced: "This seat was opened in another tab.",
  closed: "The table closed after sitting idle.",
  lost: "Your seat could not be recovered.",
};

interface ActionControllerDeps {
  uiEl: HTMLElement;
  ui: UiState;
  connection: RoomConnection;
  voice: VoiceChat;
  scoreShow: ScoreShow;
  feedback: FeedbackController;
  look: LookController;
  onToggleEmotes?: () => void;
  /** The shutter was pressed in photo mode. */
  onPhotoShutter: () => void;
  render: () => void;
}

export class ActionController {
  private scene: SushiScene | null = null;
  /** The request holding `ui.busy` (see run), so only its own end releases it. */
  private busyRequest: { forGame: boolean } | null = null;
  /** The confirmed leave is out: its dialog cannot be dismissed meanwhile (the player is leaving either way). */
  private _leavingTable = false;
  /** The end request is out: the confirmation cannot be dismissed (the game is about to go). */
  private _ending = false;
  /** The End game request out (see confirm-end), retired by the lobby view or a lost seat before it settles. */
  private endRequest: object | null = null;
  /** Games this page saw go back to the lobby, so a request from an ended game stays quiet after a rematch (see run). */
  private gamesEnded = 0;
  /**
   * Per table, the seat whose game (in progress or showing its results) this page saw last, so its return to the lobby
   * clears what the game left behind. A seat kept at one table (left mid-game) is remembered while this tab visits another.
   */
  private readonly liveGames = new Map<string, string>();
  /** The seat of the last view seen, so losing or giving it up can forget its game. */
  private seenSeat: { code: string; selfId: string } | null = null;
  private menuCloseTimer: number | undefined;
  /** The control of a pending choice that opened End game over it, and that choice (see render). */
  choiceFocus: ChoiceFocusState | null = null;

  readonly handlers: Record<ActionName, Handler>;

  constructor(private readonly deps: ActionControllerDeps) {
    const dishHandler =
      (group: DishGroup): Handler =>
      (el) => {
        toggleDish(this.deps.ui.customDraft, group, el.dataset.key ?? "");
        this.deps.render();
      };

    this.handlers = {
      create: () => this.enter("create", ""),
      join: () =>
        this.enter("join", this.deps.ui.joinCode || this.inputValue("room-code")),
      resume: (el) => this.enter("resume", el.dataset.key ?? ""),
      home: () => {
        this.deps.ui.joinCode = "";
        this.deps.ui.entryError = null;
        setUrlRoom(null);
        this.deps.render();
      },
      "open-menu": () => {
        sfx.play("paper");
        window.clearTimeout(this.menuCloseTimer);
        this.deps.ui.menuClosing = false;
        this.deps.ui.menuOpen = true;
        this.deps.render();
      },
      "close-menu": () => this.closeMenu(),
      "open-emotes": () => {
        if (this.deps.ui.moreOpen) {
          this.deps.ui.moreOpen = false;
          this.deps.render();
        }
        this.deps.onToggleEmotes?.();
      },
      "inspect-plate": (el) => {
        this.deps.ui.inspectedPlayer = el.dataset.key ?? null;
        this.deps.render();
      },
      "close-plate": () => {
        this.deps.ui.inspectedPlayer = null;
        this.deps.render();
      },
      "open-custom": () => {
        const room = this.deps.connection.state.view;
        if (!room) return;
        this.deps.ui.customDraft = structuredClone(room.menu);
        this.deps.ui.customOpen = true;
        this.deps.render();
      },
      "close-custom": () => {
        this.deps.ui.customOpen = false;
        this.deps.render();
      },
      "pick-preset": (el) => {
        const preset = PRESET_MENUS.find((p) => p.id === el.dataset.key);
        if (!preset) return;
        this.deps.ui.customDraft = structuredClone(preset.menu);
        this.deps.render();
      },
      "dish-roll": dishHandler("roll"),
      "dish-appetizer": dishHandler("appetizer"),
      "dish-special": dishHandler("special"),
      "dish-dessert": dishHandler("dessert"),
      "apply-custom": async () => {
        const menu = structuredClone(this.deps.ui.customDraft);
        const ok = await this.run(() => this.deps.connection.setMenu(menu));
        if (ok) {
          this.deps.ui.customOpen = false;
          this.deps.render();
        }
      },
      "copy-link": () => {
        const room = this.deps.connection.state.view;
        if (room) this.copyLink(room.code);
      },
      start: () => void this.run(() => this.deps.connection.start()),
      fullscreen: () => this.toggleFullscreen(),
      "photo-mode": () => {
        this.deps.ui.photoMode = true;
        this.deps.render();
        this.deps.feedback.announce(
          "Photo mode. Walk with W, A, S and D or the arrow keys, look around with the mouse or by dragging, Space takes a photo. Shift or Escape gives the mouse back, and Escape then leaves photo mode.",
        );
        this.deps.uiEl.querySelector<HTMLElement>('[data-action="photo-shutter"]')?.focus({ preventScroll: true });
      },
      "photo-exit": () => this.exitPhoto(),
      "photo-shutter": () => this.deps.onPhotoShutter(),
      "toggle-sound": () => {
        sfx.setMuted(!sfx.muted);
        this.deps.feedback.announce(
          sfx.muted ? "Sound effects off" : "Sound effects on",
        );
        sfx.play("click");
        this.deps.render();
      },
      "toggle-music": () => {
        music.setMuted(!music.muted);
        this.deps.feedback.announce(music.muted ? "Music off" : "Music on");
        sfx.play("click");
        this.deps.render();
      },
      "toggle-more": () => {
        this.deps.ui.moreOpen = !this.deps.ui.moreOpen;
        this.deps.render();
        if (this.deps.ui.moreOpen)
          this.deps.uiEl
            .querySelector<HTMLElement>(".more-panel button")
            ?.focus();
      },
      leave: () => {
        this.deps.ui.moreOpen = false;
        this.deps.ui.leaveAsk = true;
        this.deps.ui.leaveAskId += 1;
        this.deps.ui.leavePromise = leavePromise(
          this.deps.connection.state.view,
          this.deps.connection.isSeated,
        );
        this.focusMoreToggle();
        this.deps.render();
      },
      "end-game": (el) => {
        // Only from a seat the table can hear: offline, the game on screen may already be over.
        if (!this.deps.connection.isSeated) return;
        // From Table options focus goes back to its toggle; from a pending choice to this button (see render), taken from
        // the click itself since Safari does not focus a clicked button.
        const game = this.currentGame()?.game;
        const choice = el.closest<HTMLElement>('[data-dialog="choice"]');
        // Its scroll offsets too: the confirmation replaces the choice, so render cannot carry them over.
        this.choiceFocus =
          game && choice
            ? {
                fid: fidOf(el),
                choice: choiceIdentity(game),
                scrolls: choiceScrollers(choice).map((s) => s.scrollTop),
              }
            : null;
        if (this.deps.ui.moreOpen) this.focusMoreToggle();
        this.deps.ui.moreOpen = false;
        const view = this.deps.connection.state.view;
        this.deps.ui.endAsk = view
          ? { code: view.code, revision: view.revision }
          : null;
        this.deps.render();
      },
      "cancel-end": () => {
        if (this._ending) return;
        this.deps.ui.endAsk = null;
        this.deps.render();
      },
      "confirm-end": async () => {
        const asked = this.deps.ui.endAsk;
        if (!this.canConfirmEnd() || asked === null) return;
        // The confirmation stays up, locked, until the table answers: the lobby view (which closes it, see the view
        // handler, so the lobby is usable even if the acknowledgement is slow or lost) or a refusal. It does not hold
        // `ui.busy`: nothing under it can be used meanwhile, and the lobby after it must not wait for the acknowledgement.
        this._ending = true;
        const mine = {};
        this.endRequest = mine;
        this.deps.render();
        // About the game: the lobby view drops it if it has not been read out yet.
        const withdraw = this.deps.feedback.announce("Ending the game…", true);
        const endsBefore = this.gamesEnded;
        try {
          await this.deps.connection.endGame(asked);
        } catch (error) {
          // Retired already (answered by the lobby view, or the seat is gone, which has its own notice): a failure of the
          // request itself no longer matters, not even at another table this tab has moved to.
          if (
            this.endRequest === mine &&
            this.gamesEnded === endsBefore &&
            this.currentGame() !== null
          )
            this.deps.feedback.toast(errorMessage(error), "error", true);
        } finally {
          // A progress note is over once the request settles: the lobby view announced the end, a refusal its toast.
          withdraw();
        }
        // Retired by the lobby view or a lost seat already: a late answer leaves a newer confirmation alone.
        if (this.endRequest !== mine) return;
        this.endRequest = null;
        this._ending = false;
        this.deps.ui.endAsk = null;
        this.deps.render();
      },
      "cancel-leave": () => {
        if (this._leavingTable) return;
        this.deps.ui.leaveAsk = false;
        this.deps.render();
      },
      "confirm-leave": async () => {
        if (this.deps.ui.busy) return;
        // What the player confirmed (the dialog closes if that stops being true, see the view handler).
        const keepSeat = this.deps.ui.leavePromise === "kept";
        const asked = this.deps.ui.leaveAskId;
        const leaving = this.seenSeat;
        // Voice says goodbye while the seat can still signal (once the leave is accepted it cannot). In the rare refused
        // leave (the host ended the game first) the seat stays and voice can be turned on again.
        this.deps.voice.disable();
        let refused = false;
        let tokenKept = true;
        this._leavingTable = true;
        const ok = await this.run(async () => {
          try {
            ({ tokenKept } = await this.deps.connection.leave(keepSeat));
          } catch (error) {
            // The seat is gone meanwhile (another tab took it, the table closed): its own notice stands, nothing to add.
            if (!this.deps.connection.state.view) return;
            refused = error instanceof RequestError && error.code === "stale";
            if (!refused) throw error;
            // What leaving would do now comes from the latest view (a rematch may have started since the refusal was
            // sent), and an early end is named in the same notice (the refusal would hide the end's own toast).
            const view = this.deps.connection.state.view;
            const why =
              view &&
              !view.game &&
              view.endedBy !== null &&
              view.endedBy !== view.selfId
                ? "The host ended the game."
                : "The table changed.";
            throw new RequestError(
              `${why} ${RETRY_LEAVE[leavePromise(view, this.deps.connection.isSeated)]}`,
              "stale",
            );
          }
        });
        this._leavingTable = false;
        this.deps.render();
        // Refused because what it promised for the seat changed (a game ended or started), or failed otherwise while that
        // happened (the view handler did not check while it was out): the old confirmation goes.
        const outdated =
          !ok &&
          this.deps.ui.leaveAsk &&
          leavePromise(
            this.deps.connection.state.view,
            this.deps.connection.isSeated,
          ) !== this.deps.ui.leavePromise;
        if ((refused || outdated) && this.deps.ui.leaveAskId === asked) {
          this.deps.ui.leaveAsk = false;
          this.deps.render();
        }
        if (ok) {
          // Given up for good (the table released it; not reserved, nor held with its token while offline): its game is
          // not waited for any more.
          if (!tokenKept && leaving) this.forgetLiveGame(leaving);
          resetLocalGameState(this.deps.ui, false, this.clearMenuTimer);
          this.deps.ui.joinCode = "";
          setUrlRoom(null);
          this.deps.render();
        }
      },
      mic: () => {
        if (this.deps.voice.state.status === "on") {
          const live = this.deps.voice.toggleMic();
          sfx.play(live ? "micOn" : "micOff");
          this.deps.feedback.announce(
            live ? "Microphone on" : "Microphone muted",
          );
        } else {
          this.deps.ui.voiceAsk = true;
        }
        this.deps.render();
      },
      "voice-allow": async () => {
        this.deps.ui.voiceAsk = false;
        this.deps.render();
        await this.deps.voice.enable();
        if (this.deps.voice.state.status === "on") sfx.play("voiceOn");
      },
      "voice-cancel": () => {
        this.deps.ui.voiceAsk = false;
        this.deps.render();
      },
      "voice-leave": () => {
        this.deps.ui.moreOpen = false;
        this.deps.voice.disable();
        sfx.play("voiceOff");
        this.deps.feedback.announce("Left voice chat");
        this.deps.render();
        this.focusMoreToggle();
      },
      "reveal-tray": () => {
        if (!this.scene) sfx.play("trayOpen");
        this.deps.ui.covered = false;
        // Opened with Space while looking: focus stays off the dock so the next Space plays rather than presses a button.
        this.deps.ui.focusAfterReveal =
          this.deps.look.keyboardUser && !this.scene?.pointerLocked;
        this.deps.feedback.announce("Tray open. Choose a dish.", true);
        this.deps.render();
      },
      "select-card": (el) => {
        const game = this.currentGame()?.game;
        const card = game?.hand.find((c) => c.id === el.dataset.key);
        if (!card) return;
        this.deps.ui.selected =
          this.deps.ui.selected === card.id ? null : card.id;
        sfx.play(this.deps.ui.selected ? "select" : "deselect");
        this.deps.feedback.announce(
          this.deps.ui.selected
            ? `${dishName(card.type, card.variant)} selected`
            : "Selection cleared",
          true,
        );
        this.deps.render();
      },
      "toggle-chopsticks": (el) => {
        const id = el.dataset.key ?? "";
        this.deps.ui.chopsticks = this.deps.ui.chopsticks === id ? null : id;
        this.deps.ui.spoon = null;
        this.deps.render();
      },
      "toggle-spoon": (el) => {
        const id = el.dataset.key ?? "";
        this.deps.ui.spoon = this.deps.ui.spoon === id ? null : id;
        this.deps.ui.chopsticks = null;
        this.deps.render();
      },
      "toggle-wasabi": () => {
        this.deps.ui.useWasabi = !this.deps.ui.useWasabi;
        this.deps.render();
      },
      play: () => void this.confirmed(this.submitPick()),
      unpick: async () => {
        const endsBefore = this.gamesEnded;
        const ok = await this.cueIfStillPlaying(
          this.runGame(() => this.deps.connection.act({ type: "unpick" })),
          "deselect",
        );
        // Focus may sit elsewhere (C pressed from another control): say that the tray is open again.
        if (
          ok &&
          this.gamesEnded === endsBefore &&
          this.currentGame()?.game.myPick === null
        )
          this.deps.feedback.announce("Pick reopened. Choose a dish.", true);
      },
      choose: (el) => void this.confirmed(this.chooseCard(el.dataset.key ?? "")),
      "toggle-takeout": (el) => {
        const id = el.dataset.key;
        if (id === undefined) return;
        this.deps.ui.choiceSel = toggleIn(this.deps.ui.choiceSel, id);
        this.deps.render();
      },
      "choose-ask": (el) => {
        const choice = this.currentGame()?.game.choice;
        if (choice?.kind !== "spoon") return;
        const ask = choice.asks[Number(el.dataset.key)];
        if (ask)
          void this.confirmed(
            this.runGame(() => this.deps.connection.act({ type: "spoon", ask })),
          );
      },
      "confirm-choice": () => {
        const choice = this.currentGame()?.game.choice;
        const cardIds = [...this.deps.ui.choiceSel];
        if (choice?.kind === "takeout")
          void this.confirmed(
            this.runGame(() =>
              this.deps.connection.act({ type: "takeout", cardIds }),
            ),
          );
      },
      "open-scores": () => {
        sfx.play("open");
        this.deps.ui.scoresOpen = true;
        this.deps.render();
      },
      "close-scores": () => {
        this.deps.ui.scoresOpen = false;
        this.deps.render();
      },
      "skip-tally": () => {
        this.deps.scoreShow.skip();
        this.deps.render();
      },
      "next-round": () => void this.runGame(() => this.deps.connection.next()),
      "back-lobby": () => void this.run(() => this.deps.connection.next()),
    } satisfies Record<ActionName, Handler>;
  }

  setScene(scene: SushiScene | null): void {
    this.scene = scene;
  }

  get leavingTable(): boolean {
    return this._leavingTable;
  }

  get ending(): boolean {
    return this._ending;
  }

  /** Not while another request is out, nor before a dropped connection has reclaimed the seat (it would go unseated). */
  canConfirmEnd(): boolean {
    return !this.deps.ui.busy && !this._ending && this.deps.connection.isSeated;
  }

  isAction(name: string | undefined): name is ActionName {
    return name !== undefined && Object.hasOwn(this.handlers, name);
  }

  currentGame(): { room: RoomView; game: GameView } | null {
    const room = this.deps.connection.state.view;
    return room?.game ? { room, game: room.game } : null;
  }

  private readonly clearMenuTimer = (): void => {
    window.clearTimeout(this.menuCloseTimer);
  };

  /** That seat's game is the one remembered for its table (a newer seat there replaces it). */
  private holdsLiveGame(seat: { code: string; selfId: string }): boolean {
    return this.liveGames.get(seat.code) === seat.selfId;
  }

  /** Forgets the game of that seat (not of a newer seat at the same table). */
  private forgetLiveGame(seat: { code: string; selfId: string }): void {
    if (this.holdsLiveGame(seat)) this.liveGames.delete(seat.code);
  }

  private inputValue(id: string): string {
    const el = this.deps.uiEl.querySelector(`#${id}`);
    return el instanceof HTMLInputElement ? el.value : "";
  }

  /** `run` for a request about the game in progress (a pick, a choice, the next round, ending it). */
  runGame(task: () => Promise<void>): Promise<boolean> {
    return this.run(task, true);
  }

  async run(task: () => Promise<void>, forGame = false): Promise<boolean> {
    if (this.deps.ui.busy) return false;
    this.deps.ui.busy = true;
    const mine = { forGame };
    this.busyRequest = mine;
    const inGame = forGame && this.currentGame() !== null;
    const endsBefore = this.gamesEnded;
    this.deps.render();
    try {
      await task();
      return true;
    } catch (error) {
      // A request about a game overtaken by the end of that game (or of the seat), even if a rematch has started since:
      // whatever it failed with no longer matters. Other requests (leaving, the menu) always report their failure.
      if (
        !(
          inGame &&
          (this.currentGame() === null || this.gamesEnded !== endsBefore)
        )
      )
        this.deps.feedback.toast(errorMessage(error), "error", forGame);
      return false;
    } finally {
      if (this.busyRequest === mine) {
        this.busyRequest = null;
        this.deps.ui.busy = false;
      }
      this.deps.render();
    }
  }

  async enter(
    kind: "create" | "join" | "resume",
    codeRaw: string,
  ): Promise<void> {
    const name = this.inputValue("player-name").trim() || this.deps.ui.name.trim();
    const code = normalizeCode(codeRaw);
    if (kind !== "resume") {
      if (!name) {
        this.deps.ui.entryError = {
          field: "name",
          message: "Tell us what to call you.",
        };
        this.deps.render();
        this.deps.uiEl.querySelector<HTMLElement>("#player-name")?.focus();
        return;
      }
      if (kind === "join" && !validCode(code)) {
        this.deps.ui.entryError = {
          field: "code",
          message: "That table code does not look right.",
        };
        this.deps.render();
        const field = this.deps.uiEl.querySelector<HTMLElement>("#room-code");
        field?.focus();
        field?.scrollIntoView({ block: "nearest", inline: "nearest" });
        return;
      }
      this.deps.ui.name = name.slice(0, NAME_MAX);
      storeName(this.deps.ui.name);
    }
    this.deps.ui.entryError = null;
    const ok = await this.run(async () => {
      const view =
        kind === "create"
          ? await this.deps.connection.create(
              this.deps.ui.name,
              this.deps.ui.avatar,
            )
          : kind === "join"
            ? await this.deps.connection.join(
                code,
                this.deps.ui.name,
                this.deps.ui.avatar,
              )
            : await this.deps.connection.resume(code);
      if (!view)
        throw new Error(
          "That seat is no longer available. Join again with your name.",
        );
      this.deps.ui.joinCode = "";
      this.deps.ui.codeDraft = "";
      setUrlRoom(view.code);
    });
    if (!ok && kind !== "create")
      this.deps.ui.joinCode = validCode(code) ? code : this.deps.ui.joinCode;
    if (!ok) {
      this.deps.ui.entryError = null;
      this.deps.render();
    }
  }

  submitPick(): Promise<boolean> {
    const current = this.currentGame();
    if (!current) return Promise.resolve(false);
    const { game, room } = current;
    const card = game.hand.find((c) => c.id === this.deps.ui.selected);
    if (!card) return Promise.resolve(false);
    const me = game.players.find((p) => p.id === room.selfId);
    const action: PickAction = { type: "pick", cardIds: [card.id] };
    if (
      this.deps.ui.chopsticks !== null &&
      game.bonuses.chopsticks.includes(this.deps.ui.chopsticks)
    )
      action.chopsticksId = this.deps.ui.chopsticks;
    if (
      this.deps.ui.spoon !== null &&
      game.bonuses.spoon.includes(this.deps.ui.spoon)
    )
      action.spoonId = this.deps.ui.spoon;
    if (card.type === "special-order") {
      const targets = copyTargets(me);
      const target =
        targets.find((t) => t.id === this.deps.ui.copyId) ?? targets[0];
      if (target) {
        action.copyId = target.id;
        if (
          target.as.type === "nigiri" &&
          !target.flipped &&
          !target.onWasabi &&
          emptyWasabiExists(me)
        )
          action.useWasabi = this.deps.ui.useWasabi;
      }
    }
    return this.runGame(() => this.deps.connection.act(action));
  }

  /** Commits a single-dish choice (chopsticks, menu, copy, give) with the tapped card. */
  chooseCard(cardId: string): Promise<boolean> {
    const choice = this.currentGame()?.game.choice;
    if (!choice) return Promise.resolve(false);
    switch (choice.kind) {
      case "chopsticks":
        return choice.options.some((c) => c.id === cardId)
          ? this.runGame(() =>
              this.deps.connection.act({ type: "chopsticks", cardId }),
            )
          : Promise.resolve(false);
      case "menu":
        return choice.choosable.includes(cardId)
          ? this.runGame(() =>
              this.deps.connection.act({ type: "menu", cardId }),
            )
          : Promise.resolve(false);
      case "copy":
        return choice.targets.some((t) => t.id === cardId)
          ? this.runGame(() =>
              this.deps.connection.act({ type: "copy", cardId }),
            )
          : Promise.resolve(false);
      case "give":
        return choice.options.some((c) => c.id === cardId)
          ? this.runGame(() =>
              this.deps.connection.act({ type: "give", cardId }),
            )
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

  /** `name` once a game request is accepted, unless its game ended meanwhile (the lobby already went quiet). */
  async cueIfStillPlaying(
    done: Promise<boolean>,
    name: SfxName,
  ): Promise<boolean> {
    const endsBefore = this.gamesEnded;
    const ok = await done;
    if (ok && this.gamesEnded === endsBefore) sfx.play(name);
    return ok;
  }

  confirmed(done: Promise<boolean>): Promise<boolean> {
    return this.cueIfStillPlaying(done, "confirm");
  }

  /** Back from photo mode to the landing form, focus on the button that opened it. */
  exitPhoto(): void {
    if (!this.deps.ui.photoMode) return;
    this.deps.ui.photoMode = false;
    this.deps.render();
    this.deps.uiEl.querySelector<HTMLElement>('[data-action="photo-mode"]')?.focus({ preventScroll: true });
  }

  /** Enter or leave full screen. A table being looked around keeps the mouse locked across the switch. */
  async toggleFullscreen(): Promise<void> {
    if (!canFullscreen) return;
    const relock = this.scene?.pointerLocked ?? false;
    const releases = this.deps.look.releases;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else
        await document.documentElement.requestFullscreen({
          navigationUI: "hide",
        });
    } catch {
      this.deps.feedback.toast("Full screen is not available here.", "error");
      return;
    }
    if (
      relock &&
      releases === this.deps.look.releases &&
      this.scene &&
      !this.scene.pointerLocked
    )
      this.scene.lockPointer();
  }

  copyLink(code: string): void {
    const link = `${location.origin}${location.pathname}?room=${code}`;
    const done = () => {
      sfx.play("copied");
      this.deps.feedback.toast("Invite link copied");
      this.deps.feedback.announce("Invite link copied");
    };
    if (navigator.clipboard?.writeText)
      navigator.clipboard
        .writeText(link)
        .then(done, () => this.deps.feedback.toast(link));
    else this.deps.feedback.toast(link);
  }

  closeMenu(): void {
    if (this.deps.ui.menuClosing) return;
    this.deps.ui.menuClosing = true;
    sfx.play("paper", { pitch: -3 });
    this.deps.render();
    window.clearTimeout(this.menuCloseTimer);
    this.menuCloseTimer = window.setTimeout(
      () => {
        this.deps.ui.menuOpen = false;
        this.deps.ui.menuClosing = false;
        this.deps.render();
      },
      prefersReducedMotion() ? 0 : 350,
    );
  }

  /** Items in the table-options popover disappear on use; focus goes back to its toggle. */
  focusMoreToggle(): void {
    this.deps.uiEl
      .querySelector<HTMLElement>('[data-action="toggle-more"]')
      ?.focus();
  }

  onScenePick(id: string): void {
    const game = this.deps.connection.state.view?.game;
    if (
      !game ||
      game.phase !== "draft" ||
      game.myPick !== null ||
      this.deps.ui.covered
    )
      return;
    if (!game.hand.some((c) => c.id === id)) return;
    this.deps.ui.selected = this.deps.ui.selected === id ? null : id;
    sfx.play(this.deps.ui.selected ? "select" : "deselect");
    const card = game.hand.find((c) => c.id === id);
    if (card && this.deps.ui.selected)
      this.deps.feedback.announce(
        `${dishName(card.type, card.variant)} selected`,
        true,
      );
    this.deps.render();
  }

  /**
   * Reconciles seat-lost, game-ended-back-to-lobby, and confirmation-validity lifecycle state when the room connection
   * emits a new state snapshot.
   */
  onConnectionState(state: Readonly<ConnectionState>): void {
    const { ui, feedback } = this.deps;
    if (state.ended !== ui.lastEnded) {
      ui.lastEnded = state.ended;
      if (state.ended) {
        // The seat is gone for good: nothing of its game is waited for any more.
        if (this.seenSeat) this.forgetLiveGame(this.seenSeat);
        // Nothing about the lost table is still to be said (a pending End game's progress note), nor waited for.
        feedback.dropGameAnnouncements();
        this._ending = false;
        this.endRequest = null;
        resetLocalGameState(ui, false, this.clearMenuTimer);
        setUrlRoom(null);
        ui.joinCode = "";
        feedback.toast(ENDED_MESSAGES[state.ended], "error");
      }
    }
    if (!state.view && ui.scoresOpen)
      resetLocalGameState(ui, false, this.clearMenuTimer);
    const game = state.view?.game ?? null;
    if (state.view && !game && this.holdsLiveGame(state.view)) {
      // Back in the lobby from a game (in progress or at its results): nothing of it stays open or keeps sounding.
      this.gamesEnded += 1;
      // Only the game is over: the seat stays, and so do the paper menu, an open microphone prompt and a Leave
      // confirmation whose promise still holds (opened at the final scores); one that promised a reserved seat is
      // dismissed below.
      resetLocalGameState(ui, true, this.clearMenuTimer);
      // A toast about the game (a reveal, an error) is over with it; others (voice, the invite link) stay.
      feedback.clearGameToast();
      sfx.hush(0);
      // A game announcement still on its way would land after the end notice.
      feedback.dropGameAnnouncements();
      if (
        state.view.endedBy !== null &&
        state.view.endedBy !== state.view.selfId
      )
        feedback.toast("The host ended the game.");
      // The host who ended it hears so from the lobby view itself, even if the answer to the request is lost.
      // Also when the last pick finished the game just before this host's End game was handled (endedBy stays null).
      else if (state.view.endedBy === state.view.selfId || this._ending)
        feedback.announce("Game ended. Everyone is back in the lobby.");
      // This view answers a pending End game: its request is retired, whatever its acknowledgement does later. So is a
      // game request still out (a pick): the lobby does not wait for its answer.
      this._ending = false;
      this.endRequest = null;
      if (this.busyRequest?.forGame) {
        this.busyRequest = null;
        ui.busy = false;
      }
    }
    // Off any table, no seat is current: a later loss (another table's seat replaced) must not touch this one's game.
    this.seenSeat = state.view
      ? { code: state.view.code, selfId: state.view.selfId }
      : null;
    if (state.view) {
      // A finished game still counts: its results can be cut short by End game, with reveal sounds still queued.
      // One entry per table: a new seat there (an old one expired) replaces its predecessor's.
      if (game) this.liveGames.set(state.view.code, state.view.selfId);
      else this.liveGames.delete(state.view.code);
    }
    // Only the host may end a game in progress: a confirmation left open by a finish or a host change goes away.
    // A Leave confirmation whose promise for the seat no longer holds (a game started or ended) needs a new one.
    // Not while it is being sent: the table's answer settles it.
    if (
      ui.leaveAsk &&
      !this._leavingTable &&
      state.view &&
      leavePromise(state.view, this.deps.connection.isSeated) !== ui.leavePromise
    )
      ui.leaveAsk = false;
    const inProgress = game !== null && game.phase !== "finished";
    // Not while its request is out: it settles (the lobby view or a refusal) and then closes.
    // Nor across a dropped link: the game it was opened for may be over by the time the seat is back (even replaced by a
    // rematch), so the host asks again.
    if (
      !this._ending &&
      (!inProgress ||
        state.view?.hostId !== state.view?.selfId ||
        state.link !== "online")
    )
      ui.endAsk = null;
  }

  dispose(): void {
    window.clearTimeout(this.menuCloseTimer);
    this.menuCloseTimer = undefined;
  }
}
