import "./styles/index.css";
import "./ui/score-animation.css";
import type { Card, GameView, PlayedCard, PublicPlayer } from "../game/types";
import { isAvatar, type Avatar } from "../shared/avatars";
import type { RoomView } from "../shared/protocol";
import { AVATAR_LOOKS } from "./avatars";
import { MUSIC_STORAGE_KEY, music, startMusicOnGesture } from "./audio/music";
import { sfx, unlockOnFirstGesture } from "./audio/sfx";
import { RoomConnection } from "./net/connection";
import { VoiceChat, type VoiceState } from "./net/voice";
import { SushiScene } from "./scene/scene";
import { ActionController, SOUND_OWNED } from "./ui/actions";
import { EmoteController } from "./ui/emote-controller";
import { FeedbackController, errorMessage } from "./ui/feedback";
import { choiceIdentity, reconcileGameState } from "./ui/game-view";
import { LandingOverlayWatcher, MenuHeaderWatcher } from "./ui/layout-watchers";
import { LookController, typing, unmodified } from "./ui/look-controller";
import { PhotoController } from "./ui/photo-controller";
import {
  DomPatcher,
  FocusRestorer,
  captureFocus,
  region,
  revealControlFocus,
  revealSelectedAvatar,
  trapTab,
  type Region,
} from "./ui/patcher";
import { brand } from "./ui/primitives";
import { ScoreShow, TableFx } from "./ui/score-animation";
import { createUiState, setUrlRoom, storeAvatar } from "./ui/state";
import { musicToggle, topbar } from "./ui/views/chrome";
import { activeDialog, dialogCue, dialogRegion, type DialogId } from "./ui/views/dialogs";
import { gameScreen } from "./ui/views/game";
import { JOIN_DIVIDER, landing } from "./ui/views/landing";
import { lobby } from "./ui/views/lobby";
import { photoHud } from "./ui/views/photo";

/* ------------------------------------------------------------------------------------------------
 * Mount & controllers
 * ---------------------------------------------------------------------------------------------- */

const appRoot = requireEl("app");
appRoot.innerHTML = `<div id="stage"></div><div class="table-touch" aria-hidden="true"></div><div id="ui"></div><div id="emote-layer" class="emote-layer"></div><div id="overlay" style="position:fixed;inset:0;pointer-events:none;z-index:60"><div class="toast" role="status" id="toast"></div><div class="sr-only" id="announcer" aria-live="polite"></div></div>`;

function requireEl(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}.`);
  return el;
}

const stageEl = requireEl("stage");
const uiEl = requireEl("ui");
const emoteLayerEl = requireEl("emote-layer");
const loadingEl = requireEl("loading");
const loadingProgress = requireEl("loading-progress") as HTMLProgressElement;
appRoot.inert = true;
loadingProgress.value = 12;
// A driver that stops making progress must not strand players in a resumed game.
// Keep syncing the scene behind the keyboard/touch hand until it actually draws.
const LOADING_STALL_MS = 15_000;
let loadingTimeout = window.setTimeout(useFallback, LOADING_STALL_MS);
function useFallback(): void {
  ui.photoMode = false;
  scene?.cancelCanvasDrag();
  scene?.releasePointer();
  stageEl.inert = true;
  look.setScene(null);
  actions.setScene(null);
  if (appRoot.inert) showTable();
  else render();
}
function onProgress(percent: number): void {
  if (!appRoot.inert || percent <= loadingProgress.value) return;
  loadingProgress.value = percent;
  window.clearTimeout(loadingTimeout);
  loadingTimeout = window.setTimeout(useFallback, LOADING_STALL_MS);
}
let removeLoading: number | undefined;
function prepareDeal(): void {
  // The integrated renderer switches from the landing capture to the seated
  // one once per match. Use the same timeout and accessible fallback as startup.
  window.clearTimeout(removeLoading);
  feedback.beginLoading();
  appRoot.inert = true;
  loadingEl.classList.remove("done");
  loadingProgress.value = 0;
  document.body.append(loadingEl);
  onProgress(40);
}
function showTable(): void {
  window.clearTimeout(loadingTimeout);
  appRoot.inert = false;
  feedback.finishLoading();
  loadingProgress.value = 100;
  loadingEl.classList.add("done");
  removeLoading = window.setTimeout(() => loadingEl.remove(), 550);
  // A pending choice may have mounted while inert, when the browser ignores focus().
  if ((stageEl.inert && uiEl.childElementCount) || uiEl.querySelector("[role=dialog]")) render();
}
function onFirstFrame(): void {
  if (!stageEl.inert) return showTable();
  stageEl.inert = false;
  look.setScene(scene);
  actions.setScene(scene);
  render();
}

unlockOnFirstGesture(
  document,
  sfx,
  (event) => event.target instanceof Element && event.target.closest('[data-action="toggle-sound"]') !== null,
);
// The music toggles, Table options that hold one at the table, and the sound-effects toggle decide on their own: a
// player going to turn music or sound off does not hear music start on the way.
startMusicOnGesture(
  document,
  music,
  (event) =>
    event.target instanceof Element &&
    event.target.closest('[data-action="toggle-music"], [data-action="toggle-more"], [data-action="toggle-sound"]') !== null,
);

const ui = createUiState();
const patcher = new DomPatcher(uiEl);
const focusRestorer = new FocusRestorer(uiEl);
const feedback = new FeedbackController(requireEl("toast"), requireEl("announcer"), appRoot.inert);
const fx = new TableFx(requireEl("overlay"));
const scoreShow = new ScoreShow({
  settle: () => render(),
  celebrate: (plan) => fx.celebrate(plan.menu),
});
/** Effects that need the freshly rendered DOM (seat positions). Flushed at the end of render. */
const afterRender: (() => void)[] = [];

const serverOrigin = import.meta.env.VITE_SERVER_ORIGIN;
const connection = new RoomConnection(serverOrigin ? { url: serverOrigin, path: "/sushi-go-party/socket.io" } : {});
const voice = new VoiceChat(connection, { container: appRoot });
const menuHeaderWatcher = new MenuHeaderWatcher();
let scene: SushiScene | null = null;
const landingOverlayWatcher = new LandingOverlayWatcher(uiEl, (overlay) => scene?.setLandingOverlay(overlay));

const currentGame = (): { room: RoomView; game: GameView } | null => {
  const room = connection.state.view;
  return room?.game ? { room, game: room.game } : null;
};

const look = new LookController({
  appRoot,
  uiEl,
  ui,
  connection,
  feedback,
  currentGame,
  isEmoteWheelOpen: () => emotes.isWheelOpen,
  render: () => render(),
});

const emotes = new EmoteController({
  layer: emoteLayerEl,
  uiRoot: uiEl,
  canEmote: () => !appRoot.inert && connection.state.view !== null && connection.isSeated,
  isDialogOpen: () => lastDialog !== null,
  isPointerLocked: () => scene?.pointerLocked === true,
  onTrigger: (emote) => {
    const room = connection.state.view;
    if (!room || !connection.isSeated) return;
    const selfName = room.players.find((p) => p.id === room.selfId)?.name ?? "You";
    // During a 3D match, emotes render immersively in front of each player's face in-world (no top-left 2D cards).
    const show2d = stageEl.inert || !room.game;
    emotes.showReaction(room.selfId, emote, selfName, true, show2d);
    if (room.game) scene?.showSeatEmote(room.selfId, emote);
    connection.sendEmote(emote);
  },
  onWheelOpen: () => {
    look.snapshotDialogReturnFocus();
    if (ui.moreOpen) {
      ui.moreOpen = false;
      render();
    }
    scene?.cancelCanvasDrag(true);
    scene?.releasePointer();
    look.syncLook(connection.state.view?.game ?? null, true);
    look.syncShiftBlocked();
  },
  onWheelClose: (restoredFid) => {
    if (restoredFid) look.restoreDialogReturnFocus(restoredFid);
    look.syncLook(connection.state.view?.game ?? null, lastDialog !== null);
    look.syncShiftBlocked();
  },
});

const actions = new ActionController({
  uiEl,
  ui,
  connection,
  voice,
  scoreShow,
  feedback,
  look,
  onToggleEmotes: () => emotes.toggleFromButton(),
  onPhotoShutter: () => void photo.shoot(),
  render: () => render(),
});

const photo = new PhotoController({
  stageEl,
  uiEl,
  feedback,
  getScene: () => scene,
  exit: () => actions.exitPhoto(),
});

try {
  scene = new SushiScene(stageEl, (id) => actions.onScenePick(id), {
    onProgress,
    onFirstFrame,
    onPreparingDeal: prepareDeal,
    onContextLost: useFallback,
    onRenderError: (error) => {
      console.error("3D scene unavailable", error);
      const failed = scene;
      scene = null;
      useFallback();
      failed?.dispose();
    },
    onOpenTray: () => {
      const game = connection.state.view?.game;
      if (game?.phase === "draft" && game.myPick === null) {
        ui.covered = false;
        render();
      }
    },
    onPlaySelected: (id) => {
      if (ui.selected === id) void actions.confirmed(actions.submitPick());
    },
    onLookLock: (locked, byPlayer) => look.onLookLock(locked, byPlayer),
    onLook: (raw, at, onTray) => look.sendLook(raw, at, onTray),
  });
} catch (error) {
  console.error("3D scene unavailable", error);
  useFallback();
}
look.setScene(scene);
actions.setScene(scene);

/* ------------------------------------------------------------------------------------------------
 * Render & scene sync
 * ---------------------------------------------------------------------------------------------- */

let lastDialog: DialogId | null = null;
let lastRosterLayout = "";
/** The pending choice the last render showed (see render): a different one gets its own focus start. */
let lastChoiceShown: string | null = null;
/** The music choice the toggles show (see showMusicChange). */
let renderedMusicMuted = music.muted;

interface PlateSnapshot {
  id: string;
  name: string;
  avatar: Avatar | undefined;
  played: PlayedCard[];
  desserts: Card[];
}

const EMPTY_CARDS: readonly Card[] = [];
const EMPTY_PLAYERS: readonly PublicPlayer[] = [];

function sameHand(a: readonly Card[], b: readonly Card[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const ca = a[i]!;
    const cb = b[i]!;
    if (ca.id !== cb.id || ca.type !== cb.type || ca.variant !== cb.variant) return false;
  }
  return true;
}

function sameCards(a: readonly Card[], b: readonly Card[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const ca = a[i]!;
    const cb = b[i]!;
    if (ca.id !== cb.id || ca.type !== cb.type || ca.variant !== cb.variant || ca.order !== cb.order) return false;
  }
  return true;
}

function samePlayed(a: readonly PlayedCard[], b: readonly PlayedCard[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const ca = a[i]!;
    const cb = b[i]!;
    if (
      ca.id !== cb.id ||
      ca.type !== cb.type ||
      ca.variant !== cb.variant ||
      ca.order !== cb.order ||
      ca.flipped !== cb.flipped ||
      ca.onWasabi !== cb.onWasabi ||
      ca.copying !== cb.copying ||
      ca.turn !== cb.turn ||
      ca.as.type !== cb.as.type ||
      ca.as.variant !== cb.as.variant ||
      ca.as.order !== cb.as.order
    )
      return false;
  }
  return true;
}

function samePlates(
  prev: readonly PlateSnapshot[],
  players: readonly PublicPlayer[],
  avatars: ReadonlyMap<string, Avatar> | null,
): boolean {
  if (prev.length !== players.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i]!;
    const b = players[i]!;
    if (
      a.id !== b.id ||
      a.name !== b.name ||
      a.avatar !== avatars?.get(b.id) ||
      !samePlayed(a.played, b.played) ||
      !sameCards(a.desserts, b.desserts)
    )
      return false;
  }
  return true;
}

const sync = {
  lastRoom: undefined as RoomView | null | undefined,
  lastGame: undefined as GameView | null | undefined,
  lastHand: EMPTY_CARDS,
  lastPlates: null as PlateSnapshot[] | null,
  lastSelfId: "",
  covered: null as boolean | null,
  enabled: null as boolean | null,
};

function syncScene(room: RoomView | null, game: GameView | null, dialogOpen: boolean): void {
  if (!scene) return;
  if (room !== sync.lastRoom || game !== sync.lastGame) {
    sync.lastRoom = room;
    sync.lastGame = game;
    const hand = game?.hand ?? EMPTY_CARDS;
    if (!sameHand(hand, sync.lastHand)) {
      sync.lastHand = hand;
      scene.setHand(hand.map((c) => ({ id: c.id, type: c.type, variant: c.variant })));
    }
    const players = game?.players ?? EMPTY_PLAYERS;
    const selfId = room?.selfId ?? "";
    let avatars: Map<string, Avatar> | null = null;
    if (players.length > 0 && room) {
      avatars = new Map();
      for (let i = 0; i < room.players.length; i += 1) {
        const s = room.players[i]!;
        avatars.set(s.id, s.avatar);
      }
    }
    if (sync.lastPlates === null || selfId !== sync.lastSelfId || !samePlates(sync.lastPlates, players, avatars)) {
      const plates: PlateSnapshot[] = players.map((p) => ({
        id: p.id,
        name: p.name,
        avatar: avatars?.get(p.id),
        played: p.played,
        desserts: p.desserts,
      }));
      sync.lastPlates = plates;
      sync.lastSelfId = selfId;
      scene.setPlates(plates, selfId);
    }
  }
  scene.setSelected(ui.selected);
  const covered = game === null || game.phase !== "draft" ? true : ui.covered;
  if (covered !== sync.covered) {
    sync.covered = covered;
    scene.setCovered(covered);
  }
  const enabled =
    game !== null && game.phase === "draft" && game.myPick === null && !ui.covered && game.hand.length > 0 && !dialogOpen;
  if (enabled !== sync.enabled) {
    sync.enabled = enabled;
    scene.setEnabled(enabled);
  }
}

const reconcileDeps = {
  uiEl,
  fx,
  afterRender,
  scoreShow,
  toast: (message: string, kind?: "info" | "error", aboutGame?: boolean) => feedback.toast(message, kind, aboutGame),
  announce: (message: string, aboutGame?: boolean) => {
    feedback.announce(message, aboutGame);
  },
};

function render(): void {
  renderedMusicMuted = music.muted;
  const state = connection.state;
  const room = state.view;
  const game = room?.game ?? null;
  const voiceState = voice.state;

  const fresh = state.link === "online" && !state.resuming;
  if (room && game) {
    ui.rosterCount = null;
    reconcileGameState(ui, room, game, fresh, reconcileDeps);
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

  // A table (an invite resumed, or a seat reclaimed) ends the walk: the lobby takes the camera back.
  if (room) ui.photoMode = false;
  // (Without the 3D scene there is nothing to walk around in.)
  const hasScene = !stageEl.inert;
  const photoMode = ui.photoMode && hasScene;
  if (ui.customOpen && !(room && !game && room.hostId === room.selfId)) ui.customOpen = false;
  const dialog = activeDialog(room, ui, actions.leavingTable);
  if (dialog) ui.moreOpen = false;
  // Close the emote wheel BEFORE captureFocus(uiEl) so an incoming modal dialog snapshots the wheel's opener as its
  // return focus (skipping onWheelClose pointer re-lock when a modal is opening).
  const closedWheelFromControl =
    emotes.isWheelOpen && (dialog !== null || !room || !connection.isSeated)
      ? emotes.closeWheel(true, dialog === null)
      : false;
  const focus = captureFocus(uiEl);
  const railBefore = uiEl.querySelector(".seatbar");
  // Only with focus in the rail: focus given back to a seat pans the rail to it (see revealControlFocus). Read at
  // any other time, it would lay out the previous render's changes on the spot, for nothing.
  const seatScroll = railBefore?.contains(document.activeElement) ? railBefore.scrollLeft : null;
  const wasOpen = lastDialog;

  let screen: Region[];
  let screenClass: string;
  if (photoMode) {
    screen = [region(photoHud())];
    screenClass = "photo-screen";
  } else if (!room) {
    screen = [region(topbar(brand, false, voiceState, { photo: hasScene })), region(landing(ui, state, connection.lastRoomCode()))];
    screenClass = "landing-screen";
  } else if (!game) {
    screen = [
      region(topbar(brand, true, voiceState, { moreOpen: ui.moreOpen, isSeated: connection.isSeated })),
      region(lobby(room)),
    ];
    screenClass = "lobby-screen";
  } else {
    screen = gameScreen(room, game, voiceState, {
      ui,
      hasScene,
      isSeated: connection.isSeated,
      lookHint: (dock) => look.lookHint(dock),
    });
    screenClass = "game-screen";
  }
  const banner =
    room && (state.link !== "online" || state.resuming)
      ? `<div class="reconnect-banner" role="status">${state.link === "offline" || state.resuming ? "Reconnecting to the table…" : "Connecting…"}</div>`
      : "";
  const screenClassName = `${screenClass}${ui.busy ? " connecting" : ""}`;
  if (uiEl.className !== screenClassName) uiEl.className = screenClassName;
  const avatarsBefore = uiEl.querySelector('[data-scroll-key="landing-avatars"]');
  if (room) emotes.preloadWheel();
  const rosterLayout = room ? `${game ? "game" : "lobby"}:${room.players.map((p) => p.id).join(",")}` : "";
  if (dialog !== null || !room || rosterLayout !== lastRosterLayout) emotes.clearReactions();
  lastRosterLayout = rosterLayout;
  const morePanelBefore = uiEl.querySelector("#more-panel");
  const scrolls = patcher.patch([
    ...screen,
    region(banner),
    dialogRegion(dialog, room, {
      ui,
      scoreShow,
      isSeated: connection.isSeated,
      leavingTable: actions.leavingTable,
      ending: actions.ending,
      canConfirmEnd: actions.canConfirmEnd(),
    }),
  ]);
  look.watchLookHint();
  patcher.restoreScrolls(scrolls);
  if (!room && !avatarsBefore) revealSelectedAvatar(uiEl);
  const seatRail = uiEl.querySelector(".seatbar");
  if (dialog !== null && wasOpen === dialog) uiEl.querySelector(".modal-shade")?.classList.add("steady");
  const paper = uiEl.querySelector<HTMLElement>(".paper-menu");
  menuHeaderWatcher.watch(paper);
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
  if (
    focusRestorer.restore({
      dialog,
      wasOpen,
      focus,
      choiceChanged,
      currentChoice: game ? choiceIdentity(game) : null,
      inLobby: room !== null && game === null,
      moreOpen: ui.moreOpen,
      focusAfterReveal: ui.focusAfterReveal,
      seatScroll,
      seatRail,
      morePanelBefore,
      choiceFocus: actions.choiceFocus,
      clearChoiceFocus: () => {
        actions.choiceFocus = null;
      },
      onDialogOpenedFromNone: () => look.snapshotDialogReturnFocus(),
      onDialogFocusReturned: (fid) => look.restoreDialogReturnFocus(fid),
    })
  ) {
    ui.focusAfterReveal = false;
  }
  // If render() closed a control-opened emote wheel because a disconnect disabled its opener, keep focus on an enabled control.
  if (closedWheelFromControl && dialog === null && document.activeElement === document.body) {
    uiEl.querySelector<HTMLElement>(".topbar button:not(:disabled), button:not(:disabled)")?.focus({
      preventScroll: true,
    });
  }
  lastDialog = dialog;

  // The landing panels leave the picture in photo mode: the table is framed for the whole screen.
  landingOverlayWatcher.watch(!room && !photoMode);
  photo.sync(photoMode);
  syncScene(room, game, dialog !== null);
  look.syncLook(game, dialog !== null || emotes.isWheelOpen);
  look.syncShiftBlocked();
  scene?.setMenuOpen(paper !== null && !ui.menuClosing);
  scoreShow.attach(uiEl);
  for (const effect of afterRender.splice(0)) effect();
}

/* ------------------------------------------------------------------------------------------------
 * DOM event wiring
 * ---------------------------------------------------------------------------------------------- */

uiEl.addEventListener("click", (event) => {
  // Only the main button presses a control (older Safari also sends a middle press as a click).
  if (event.button !== 0) return;
  const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-action]") : null;
  if (!target || (target instanceof HTMLButtonElement && (target.disabled || target.type === "submit"))) return;
  if (target.classList.contains("modal-shade") && event.target !== target) return;
  const name = target.dataset.action;
  if (actions.isAction(name) && !SOUND_OWNED.has(name)) sfx.play("click");
  if (actions.isAction(name)) void actions.handlers[name](target);
});

uiEl.addEventListener("focusin", revealControlFocus);

uiEl.addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const submit = form.querySelector<HTMLElement>("button[type=submit][data-action]");
  const codeInput = form.querySelector("input#room-code");
  const joinTyped =
    codeInput instanceof HTMLInputElement && codeInput.type !== "hidden" && codeInput.value.trim() !== "";
  const name = joinTyped ? "join" : submit?.dataset.action;
  if (actions.isAction(name) && submit) {
    sfx.play("click");
    void actions.handlers[name](submit);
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
    patcher.stale(target);
  }
});

uiEl.addEventListener("change", (event) => {
  const target = event.target;
  if (target instanceof HTMLSelectElement) {
    if (target.dataset.change === "copy-target") {
      ui.copyId = target.value;
      render();
    }
  } else if (target instanceof HTMLInputElement && target.name === "avatar" && isAvatar(target.value)) {
    ui.avatar = target.value;
    storeAvatar(ui.avatar);
    sfx.play("click");
    // Updated in place: a render would rebuild the form and drop a table code typed but not yet sent.
    const named = uiEl.querySelector(".buddy-picker legend b");
    if (named) named.textContent = AVATAR_LOOKS[ui.avatar].label;
  }
});

// Capture-phase click (not pointerdown) so the re-render cannot swallow the click itself.
document.addEventListener(
  "click",
  (event) => {
    if (ui.moreOpen && !(event.target instanceof Element && event.target.closest(".more"))) {
      ui.moreOpen = false;
      const panel = uiEl.querySelector(".more-panel");
      if (panel) {
        patcher.stale(panel);
        panel.remove();
      }
      uiEl.querySelector('[data-action="toggle-more"]')?.setAttribute("aria-expanded", "false");
      // Focus removed with the panel (no render follows; Firefox sends no focusout) no longer holds Shift back.
      look.syncShiftBlocked();
    }
  },
  true,
);

document.addEventListener("keydown", (event) => {
  if (appRoot.inert) return;
  // A plain key press: not typing, no repeat and no shortcut modifier.
  const isPlain = (): boolean => !event.repeat && unmodified(event) && !typing(event);
  // M opens the menu (while looking) and closes it again, also before the browser has let the mouse go.
  if ((event.key === "m" || event.key === "M") && isPlain() && uiEl.querySelector(".paper-menu[role=dialog]")) {
    event.preventDefault();
    actions.closeMenu();
    return;
  }
  if (scene?.pointerLocked) {
    look.lookKeys(event);
    return;
  }
  const dialog = uiEl.querySelector("[role=dialog]");
  const plain = isPlain();
  if (plain && dialog === null && (event.key === "f" || event.key === "F")) {
    event.preventDefault();
    void actions.toggleFullscreen();
    return;
  }
  const tableTarget = plain && dialog === null ? look.tableKeyTarget(event.key) : null;
  if (tableTarget) {
    event.preventDefault();
    look.shortcutClick(tableTarget);
    return;
  }
  if (event.key === "Escape" && ui.moreOpen) {
    event.preventDefault();
    ui.moreOpen = false;
    render();
    actions.focusMoreToggle();
    return;
  }
  if (!(dialog instanceof HTMLElement)) return;
  if (event.key === "Escape") {
    const id = dialog.dataset.dialog;
    if (dialog.classList.contains("paper-menu")) {
      event.preventDefault();
      actions.closeMenu();
      return;
    } else if (id === "plate") ui.inspectedPlayer = null;
    else if (id === "custom") ui.customOpen = false;
    else if (id === "voice") {
      ui.voiceAsk = false;
      sfx.play("close");
    } else if (id === "leave") {
      if (actions.leavingTable) return;
      ui.leaveAsk = false;
    } else if (id === "end") {
      if (actions.ending) return;
      ui.endAsk = null;
    } else if (id === "scores") ui.scoresOpen = false;
    else return;
    event.preventDefault();
    render();
    return;
  }
  if (event.key === "Tab") trapTab(dialog, event);
});

/* ------------------------------------------------------------------------------------------------
 * Connection, voice & window wiring
 * ---------------------------------------------------------------------------------------------- */

connection.onLook((from, seatLook) => scene?.setSeatLook(from, seatLook));
connection.onEmote((from, emote) => {
  const room = connection.state.view;
  if (!room) return;
  const sender = room.players.find((p) => p.id === from);
  if (!sender) return;
  const show2d = stageEl.inert || !room.game;
  if (room.game) scene?.showSeatEmote(from, emote);
  emotes.showReaction(from, emote, sender.name, false, show2d);
});

connection.subscribe((state) => {
  // The scene keeps receiving snapshots even when its input is detached during a startup stall.
  look.syncPeerLooks(state.view, scene);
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
  actions.onConnectionState(state);
  render();
});

/** The voice state last rendered: who is talking only changes the scene, never the DOM (open dropdowns, clicks). */
let voiceShown: Readonly<VoiceState> = voice.state;

function sameVoiceUi(a: Readonly<VoiceState>, b: Readonly<VoiceState>): boolean {
  if (a.status !== b.status || a.micEnabled !== b.micEnabled || a.message !== b.message) return false;
  const ap = a.peers;
  const bp = b.peers;
  if (ap === bp) return true;
  let countA = 0;
  for (const key in ap) {
    if (!Object.hasOwn(ap, key)) continue;
    countA += 1;
    if (!Object.hasOwn(bp, key) || bp[key] !== ap[key]) return false;
  }
  let countB = 0;
  for (const key in bp) {
    if (Object.hasOwn(bp, key)) countB += 1;
  }
  return countA === countB;
}

voice.subscribe((state) => {
  scene?.setSpeaking(state.speaking);
  const shown = voiceShown;
  voiceShown = state;
  if (sameVoiceUi(state, shown)) return;
  if (state.message !== ui.lastVoiceMessage) {
    ui.lastVoiceMessage = state.message;
    if (state.message) feedback.toast(state.message, "error");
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
    if (!patcher.rekey(toggle, musicToggle(toggle.className, labelled, was), markup)) patcher.stale(toggle);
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
  sfx.syncRain();
  if (!document.hidden) showMusicChange();
});

window.addEventListener("resize", () => {
  const overlay = landingOverlayWatcher.measure();
  scene?.resize(overlay);
  if (uiEl.classList.contains("landing-screen")) revealSelectedAvatar(uiEl);
});

window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});

window.addEventListener("pagehide", () => {
  sfx.dispose();
  music.dispose();
  voice.dispose();
  menuHeaderWatcher.dispose();
  landingOverlayWatcher.dispose();
  look.dispose();
  photo.dispose();
  emotes.dispose();
  actions.dispose();
  feedback.dispose();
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
    feedback.toast(errorMessage(error), "error");
  }
  render();
})();
