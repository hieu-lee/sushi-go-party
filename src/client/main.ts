import "./styles/index.css";
import "./ui/score-animation.css";
import type { GameView } from "../game/types";
import { isAvatar } from "../shared/avatars";
import type { RoomView } from "../shared/protocol";
import { AVATAR_LOOKS } from "./avatars";
import { MUSIC_STORAGE_KEY, music, startMusicOnGesture } from "./audio/music";
import { sfx, unlockOnFirstGesture } from "./audio/sfx";
import { RoomConnection } from "./net/connection";
import { VoiceChat, type VoiceState } from "./net/voice";
import { SushiScene } from "./scene/scene";
import { ActionController, SOUND_OWNED } from "./ui/actions";
import { FeedbackController, errorMessage } from "./ui/feedback";
import { choiceIdentity, reconcileGameState } from "./ui/game-view";
import { LandingOverlayWatcher, MenuHeaderWatcher } from "./ui/layout-watchers";
import { LookController, typing, unmodified } from "./ui/look-controller";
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

/* ------------------------------------------------------------------------------------------------
 * Mount & controllers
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
const loadingEl = requireEl("loading");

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
const feedback = new FeedbackController(requireEl("toast"), requireEl("announcer"));
const fx = new TableFx(requireEl("overlay"));
const scoreShow = new ScoreShow({
  settle: () => render(),
  celebrate: (plan) => fx.celebrate(plan.menu),
});
/** Effects that need the freshly rendered DOM (seat positions). Flushed at the end of render. */
const afterRender: (() => void)[] = [];

const connection = new RoomConnection();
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
  render: () => render(),
});

const actions = new ActionController({
  uiEl,
  ui,
  connection,
  voice,
  scoreShow,
  feedback,
  look,
  render: () => render(),
});

try {
  scene = new SushiScene(stageEl, (id) => actions.onScenePick(id), {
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
}
look.setScene(scene);
actions.setScene(scene);

/* ------------------------------------------------------------------------------------------------
 * Render & scene sync
 * ---------------------------------------------------------------------------------------------- */

let lastDialog: DialogId | null = null;
/** The pending choice the last render showed (see render): a different one gets its own focus start. */
let lastChoiceShown: string | null = null;
/** The music choice the toggles show (see showMusicChange). */
let renderedMusicMuted = music.muted;

const sync = { handKey: "", platesKey: "", covered: null as boolean | null, enabled: null as boolean | null };

function syncScene(room: RoomView | null, game: GameView | null, dialogOpen: boolean): void {
  if (!scene) return;
  const hand = game?.hand ?? [];
  const handKey = hand.map((c) => c.id).join(",");
  if (handKey !== sync.handKey) {
    sync.handKey = handKey;
    scene.setHand(hand.map((c) => ({ id: c.id, type: c.type, variant: c.variant })));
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

  if (ui.customOpen && !(room && !game && room.hostId === room.selfId)) ui.customOpen = false;
  const dialog = activeDialog(room, ui, actions.leavingTable);
  if (dialog) ui.moreOpen = false;
  const focus = captureFocus(uiEl);
  const railBefore = uiEl.querySelector(".seatbar");
  // Only with focus in the rail: focus given back to a seat pans the rail to it (see revealControlFocus). Read at
  // any other time, it would lay out the previous render's changes on the spot, for nothing.
  const seatScroll = railBefore?.contains(document.activeElement) ? railBefore.scrollLeft : null;
  const wasOpen = lastDialog;

  let screen: Region[];
  let screenClass: string;
  if (!room) {
    screen = [region(topbar(brand, false, voiceState)), region(landing(ui, state, connection.lastRoomCode()))];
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
      hasScene: scene !== null,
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
  lastDialog = dialog;

  landingOverlayWatcher.watch(!room);
  syncScene(room, game, dialog !== null);
  look.syncLook(game, dialog !== null);
  look.syncShiftBlocked();
  scene?.setMenuOpen(uiEl.querySelector(".paper-menu") !== null && !ui.menuClosing);
  scoreShow.attach(uiEl);
  for (const effect of afterRender.splice(0)) effect();
  loadingEl.classList.add("done");
  window.setTimeout(() => loadingEl.remove(), 700);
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

connection.subscribe((state) => {
  look.syncPeerLooks(state.view);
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

voice.subscribe((state) => {
  scene?.setSpeaking(state.speaking);
  const { speaking: _now, ...rest } = state;
  const { speaking: _before, ...shown } = voiceShown;
  voiceShown = state;
  if (JSON.stringify(rest) === JSON.stringify(shown)) return;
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
