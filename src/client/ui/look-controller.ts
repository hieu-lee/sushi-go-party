import { DISHES } from "../../game/catalog";
import type { GameView } from "../../game/types";
import type { Look, SeatLook } from "../../shared/avatars";
import type { RoomView } from "../../shared/protocol";
import type { RoomConnection } from "../net/connection";
import { sharedLook } from "../scene/look";
import type { SushiScene } from "../scene/scene";
import { CLICK_TO_LOOK, type FeedbackController } from "./feedback";
import { fidOf } from "./patcher";
import type { UiState } from "./state";
import { canFullscreen } from "./views/chrome";

/** Look updates go out at most every LOOK_SEND_MS, the latest one last. */
const LOOK_SEND_MS = 100;

/** Keys that move through or press controls: a dialog left with one gives focus back to its opener as keyboard focus. */
const NAVIGATION_KEYS: ReadonlySet<string> = new Set([
  "Tab",
  "Enter",
  " ",
  "Escape",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

const sameLook = (a: SeatLook, b: SeatLook): boolean =>
  a.yaw === b.yaw && a.pitch === b.pitch && a.at === b.at;

/** Typing in a text field, which keeps every key. */
export function typing(event: Event): boolean {
  return (
    event.target instanceof Element &&
    event.target.closest("input, select, textarea, [contenteditable]") !== null
  );
}

/** No shortcut modifier held: Ctrl, Cmd, Alt, or AltGr (which Firefox on Linux reports apart from Ctrl and Alt). */
export function unmodified(event: KeyboardEvent): boolean {
  return (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.getModifierState("AltGraph")
  );
}

/** The pointer event's target is inside the focused control (focus on the page itself counts as none). */
function onFocusedControl(event: Event): boolean {
  const active = document.activeElement;
  return (
    active instanceof Element &&
    active !== document.body &&
    event.target instanceof Node &&
    active.contains(event.target)
  );
}

interface LookControllerDeps {
  appRoot: HTMLElement;
  uiEl: HTMLElement;
  ui: UiState;
  connection: RoomConnection;
  feedback: FeedbackController;
  currentGame: () => { room: RoomView; game: GameView } | null;
  isEmoteWheelOpen?: () => boolean;
  render: () => void;
}

export class LookController {
  private scene: SushiScene | null = null;
  private readonly abort = new AbortController();

  /**
   * The player looks around with a locked mouse: a dialog takes the cursor for a moment, and closing it with a click
   * locks the mouse again. Shift on its own, or Esc (the browser's own release), ends it until the next click on the
   * table (or, after Shift, the next Shift).
   */
  private lookWanted = false;
  /** The first look around says how to get the cursor back (the hint saying it is not read out by itself). */
  private lookExplained = false;
  /**
   * The cursor came back with Shift, so Shift looks around again. Not after Esc (browsers want a click then), and never
   * for someone who has not looked yet (a screen reader pausing speech with Shift keeps its cursor and focus).
   */
  private shiftLooks = false;
  /** A Shift relock is waiting for the browser: once granted, Table options close as for a click on the table. */
  private shiftLocking = false;
  /** Counts cursors given back with Shift, so a full-screen switch still in flight does not lock the mouse again. */
  private cursorReleases = 0;

  /**
   * Shift pressed and released on its own (not Shift+Tab, not a capital letter, not Shift+click) switches between
   * looking and the cursor. Browsers keep Esc as their own release, which in full screen also leaves full screen.
   *
   * Only events between the Shift press and its release count: a held-key set would stick whenever the browser keeps a
   * keyup from the page (Caps Lock, Cmd chords on macOS, a key that opens a native dropdown), and stop every later tap.
   */
  /** The Shift key (by its code: left or right) pressed on its own and still down, or null. */
  private shiftAlone: string | null = null;
  /** Pointers (mouse, fingers, pens) with a button or contact held right now, so Shift during one is a combination. */
  private readonly pointersDown = new Set<number>();
  /**
   * The pending Shift tap went down over a dialog or on a control with keyboard focus: that closing or going away
   * before the release does not make it a way back to looking.
   */
  private shiftHeldBack = false;

  /**
   * The focused control was reached with the keyboard or a screen reader (:focus-visible as focus arrived; browsers
   * show any focus once a key is pressed, Shift included), or is a text field or dropdown. Shift then keeps that focus
   * instead of looking around.
   */
  private keyboardFocus = false;
  /** The control (fidOf) that focus last arrived on, so focus coming back to it is recognised. */
  private focusArrivedOn = "";
  /** How focus given back to that control arrives (see keyboardFocus): as it had reached it, or as keys or clicks since. */
  private returnFocusKeyboard = false;
  private _keyboardUser = false;

  /** A pair of the look hint that never hides (Shift's while looking), watched for text size changes; null with no pairs. */
  private hintSteady: HTMLElement | null = null;
  private shiftWayRefit = false;
  private shiftWayFrame = 0;
  private readonly hintFitter: ResizeObserver;

  private lookSentAt = -Infinity;
  private lookTimer = 0;
  private lookPending: SeatLook | null = null;
  /** The last look given to the table (or about to be), so an unchanged rounded look is not sent again. */
  private lookShared: SeatLook = { yaw: 0, pitch: 0 };
  /** The view whose seat looks were last handed to the scene: a later look relayed for the same view is newer. */
  private lookView: RoomView | null = null;

  constructor(private readonly deps: LookControllerDeps) {
    this.hintFitter = new ResizeObserver(() => this.refitLookHint());
    this.hintFitter.observe(deps.uiEl);
    this.bindListeners();
  }

  setScene(scene: SushiScene | null): void {
    this.scene = scene;
  }

  get releases(): number {
    return this.cursorReleases;
  }

  get keyboardUser(): boolean {
    return this._keyboardUser;
  }

  /** Saves how focus had reached the dialog's opener when the first dialog opens. */
  snapshotDialogReturnFocus(): void {
    this.returnFocusKeyboard = this.keyboardFocus;
  }

  /** Restores keyboard-focus classification when focus returns to a dialog's opener. */
  restoreDialogReturnFocus(fid: string): void {
    this.keyboardFocus = this.returnFocusKeyboard;
    this.focusArrivedOn = fid;
  }

  onLookLock(locked: boolean, byPlayer: boolean): void {
    if (locked) {
      this.lookWanted = true;
      this.shiftLooks = false;
      this.deps.feedback.dropClickToLook();
      if (this.shiftLocking) this.deps.ui.moreOpen = false;
      this.shiftLocking = false;
      if (!this.lookExplained) {
        this.lookExplained = true;
        this.deps.feedback.announce(
          "Looking around with the mouse. Tap Shift to get the cursor back.",
          true,
        );
      }
      // Keys go to the table while looking (see lookKeys), not to a button that kept focus.
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
      // Focus that comes back after looking, even to the same control, arrives afresh (see keyboardFocus).
      this.focusArrivedOn = "";
    } else if (byPlayer) {
      this.lookWanted = false;
    }
    this.deps.appRoot.classList.toggle("looking", locked);
    this.deps.render();
  }

  syncLook(game: GameView | null, dialogOpen: boolean): void {
    if (!this.scene) return;
    // Off the table (lobby, left): the next table starts with the cursor until its first click (Shift too).
    if (game === null) this.lookWanted = this.shiftLooks = false;
    // Away from the table or behind a dialog (which takes table clicks), the instruction to click the table goes.
    if (game === null || dialogOpen) this.deps.feedback.dropClickToLook();
    if (this.scene.pointerLocked) {
      if (dialogOpen || game === null) this.scene.releasePointer();
    } else if (
      this.lookWanted &&
      game !== null &&
      !dialogOpen &&
      !this.keyboardFocused() &&
      navigator.userActivation?.isActive !== false
    ) {
      // Only right after a click or key press (the one closing a dialog): browsers refuse the lock otherwise.
      this.scene.lockPointer();
    }
  }

  /** Keyboard focus is on a control still there (Firefox sends no focusout when a render removes the focused one). */
  private keyboardFocused(): boolean {
    return (
      this.keyboardFocus &&
      document.activeElement !== null &&
      document.activeElement !== document.body
    );
  }

  private lookBlocked(): boolean {
    return (
      this.deps.uiEl.querySelector("[role=dialog]") !== null ||
      this.deps.isEmoteWheelOpen?.() === true ||
      this.keyboardFocused()
    );
  }

  /**
   * After focus moves or a render: while a dialog or keyboard focus keeps Shift from looking around (see lookBlocked),
   * the hint stops offering it (see .shift-way) and is measured again.
   */
  syncShiftBlocked(): void {
    const on = this.lookBlocked();
    if (this.deps.uiEl.hasAttribute("data-shift-blocked") === on) return;
    this.deps.uiEl.toggleAttribute("data-shift-blocked", on);
    this.refitShiftWay();
  }

  /** What the keys do while looking, from the dock just rendered (see lookKeys). */
  lookHint(dock: string): string {
    if (!this.scene) return `<p class="look-hint" aria-hidden="true"><span><kbd>E</kbd>emote</span></p>`;
    if (!this.scene.pointerLocked)
      return this.shiftLooks
        ? `<p class="look-hint words" aria-hidden="true"><span>Click the table</span><span data-drop="1" class="shift-way">or tap <kbd>Shift</kbd></span><span>to look around</span><span data-drop="2" class="hint-sep"><kbd>E</kbd>emote</span></p>`
        : `<p class="look-hint" aria-hidden="true"><span>Click the table to look around</span><span data-drop="2"><kbd>E</kbd>emote</span></p>`;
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
    keys.push(["E", "emote", 4]);
    keys.push(["M", "menu", 4]);
    if (canFullscreen) keys.push(["F", "full screen", 3]);
    if (dock.includes('data-action="unpick"')) keys.push(["C", "change", 7]);
    if (dock.includes('data-action="toggle-spoon"')) keys.push(["S", "spoon", 6]);
    if (dock.includes('data-action="toggle-chopsticks"'))
      keys.push(["H", "chopsticks", 7]);
    // Only the way out is read here. The other hints repeat controls or apply only while looking.
    const pairs = keys.map(
      ([k, v, drop]) =>
        `<span data-drop="${drop}" aria-hidden="true"><kbd>${k}</kbd>${v}</span>`,
    );
    const shift = `<span><span aria-hidden="true"><kbd>Shift</kbd>cursor</span><span class="sr-only">Tap Shift to get the cursor back.</span></span>`;
    return `<p class="look-hint">${pairs.join("")}${shift}</p>`;
  }

  /**
   * Keeps the look hint on one line inside the window, hiding optional hints in their `data-drop` order. Runs when the
   * window (#ui) or the text size changes: a pair that never hides (see watchLookHint) changes size with the text.
   */
  fitLookHint(hint: HTMLElement): void {
    const optional = [
      ...hint.querySelectorAll<HTMLElement>("[data-drop]"),
    ].sort((a, b) => Number(a.dataset.drop) - Number(b.dataset.drop));
    for (const item of optional) item.hidden = false;
    const gap = parseFloat(getComputedStyle(hint).columnGap) || 0;
    const widths = optional.map((item) => item.offsetWidth + gap);
    let over = hint.offsetWidth - (this.deps.uiEl.clientWidth - 24);
    optional.forEach((item, i) => {
      item.hidden = over > 0;
      over -= widths[i]!;
    });
  }

  /** After a render: a new look hint is watched, and so fitted before it is painted. */
  watchLookHint(): void {
    const steady = this.deps.uiEl.querySelector<HTMLElement>(
      ".look-hint > span:not([data-drop])",
    );
    if (steady === this.hintSteady) return;
    if (this.hintSteady) this.hintFitter.unobserve(this.hintSteady);
    this.hintSteady = steady;
    if (steady) this.hintFitter.observe(steady);
  }

  /** "or tap Shift" came or went by CSS (see .shift-way), which no observer sees: one measurement on the next frame. */
  refitShiftWay(): void {
    if (this.shiftWayRefit || !this.deps.uiEl.querySelector(".look-hint .shift-way"))
      return;
    this.shiftWayRefit = true;
    this.shiftWayFrame = requestAnimationFrame(() => {
      this.shiftWayRefit = false;
      this.shiftWayFrame = 0;
      this.refitLookHint();
    });
  }

  /** Dock shortcuts work both with the cursor and while looking. */
  tableKeyTarget(key: string): HTMLElement | null {
    const shortcut = key.toLowerCase();
    switch (shortcut) {
      case "c":
      case "h":
      case "s":
        return this.deps.uiEl.querySelector<HTMLElement>(
          `.game-dock [aria-keyshortcuts="${shortcut.toUpperCase()}"]:not(:disabled)`,
        );
      default:
        return null;
    }
  }

  /** Keys while looking with a locked mouse: dock controls, fullscreen and the menu. */
  lookKeys(event: KeyboardEvent): void {
    if (event.repeat || !unmodified(event)) return;
    // A dialog just opened (the lock is released a moment later): nothing behind it reacts meanwhile.
    if (this.deps.uiEl.querySelector("[role=dialog]")) return;
    const key = event.key;
    const inControl =
      event.target instanceof Element
        ? event.target.closest("button, input, select, textarea, a[href]")
        : null;
    // A text field keeps every key, and a button or link reached with Tab keeps Space and Enter: letters and digits mean
    // nothing to one, so they still reach the table.
    if (
      inControl &&
      (inControl.matches("input, select, textarea") ||
        key === " " ||
        key === "Enter")
    )
      return;
    const target =
      key === " " || key === "Enter"
        ? this.deps.uiEl.querySelector<HTMLElement>(
            ".tray-access, .game-dock .primary:not(:disabled)",
          )
        : /^[1-9]$/.test(key)
          ? (this.deps.uiEl.querySelectorAll<HTMLElement>(
              ".game-dock .bonus-toggle",
            )[Number(key) - 1] ?? null)
          : key === "m" || key === "M"
            ? this.deps.uiEl.querySelector<HTMLElement>(
                '[data-action="open-menu"]',
              )
            : key === "f" || key === "F"
              ? this.deps.uiEl.querySelector<HTMLElement>(
                  '[data-action="fullscreen"]',
                )
              : this.tableKeyTarget(key);
    if (!target) return;
    event.preventDefault();
    this.shortcutClick(target);
  }

  /** A shortcut presses its button and announces utensil toggles outside the focused control. */
  shortcutClick(target: HTMLElement): void {
    // Every shortcut's button is outside Table options, so pressing it closes them (see the outside-click handler):
    // focus moves to their toggle first, which is also where a dialog the key opens (M) gives it back.
    if (
      document.activeElement instanceof Element &&
      document.activeElement.closest("#more-panel")
    )
      this.deps.uiEl
        .querySelector<HTMLElement>('[data-action="toggle-more"]')
        ?.focus();
    // A focused toggle keeps focus through the render, and a screen reader reads its new pressed state itself.
    const focused = document.activeElement === target;
    target.click();
    const action = target.dataset.action;
    const kind =
      action === "toggle-chopsticks"
        ? "chopsticks"
        : action === "toggle-spoon"
          ? "spoon"
          : null;
    if (focused || kind === null) return;
    const label = target.getAttribute("aria-label") ?? DISHES[kind].name;
    this.deps.feedback.announce(
      this.deps.ui[kind] === target.dataset.key
        ? `${label} on`
        : `${label} off`,
      true,
    );
  }

  sendLook(raw: Look, at: string | null, onTray: boolean): void {
    const turn = sharedLook(raw, onTray);
    const look: SeatLook = at === null ? turn : { ...turn, at };
    if (sameLook(look, this.lookShared)) return;
    this.queueLook(look);
  }

  queueLook(look: SeatLook): void {
    this.lookShared = look;
    this.lookPending = look;
    if (this.lookTimer) return;
    this.lookTimer = window.setTimeout(
      () => {
        this.lookTimer = 0;
        if (!this.lookPending) return;
        this.deps.connection.sendLook(this.lookPending);
        this.lookPending = null;
        this.lookSentAt = performance.now();
      },
      Math.max(0, this.lookSentAt + LOOK_SEND_MS - performance.now()),
    );
  }

  syncPeerLooks(view: RoomView | null): void {
    if (view === this.lookView) return;
    this.lookView = view;
    for (const p of view?.players ?? []) {
      if (p.id !== view?.selfId) this.scene?.setSeatLook(p.id, p.look);
      // The table remembers a different look for this seat (a reload or a reclaimed seat starts facing the tray):
      // tell it where the view is now. One already on its way needs no repeat.
      else if (!this.lookPending && !sameLook(p.look, this.lookShared))
        this.queueLook(this.lookShared);
    }
  }

  dispose(): void {
    this.abort.abort();
    this.hintFitter.disconnect();
    this.hintSteady = null;
    if (this.shiftWayFrame !== 0) {
      cancelAnimationFrame(this.shiftWayFrame);
      this.shiftWayFrame = 0;
    }
    this.shiftWayRefit = false;
    window.clearTimeout(this.lookTimer);
    this.lookTimer = 0;
    this.lookPending = null;
  }

  private refitLookHint(): void {
    if (this.hintSteady?.isConnected)
      this.fitLookHint(this.hintSteady.parentElement as HTMLElement);
  }

  /** Each pointer reports only its own buttons: a finger lifting says nothing about a mouse still held. */
  private readonly trackPointer = (event: PointerEvent): void => {
    if (event.buttons === 0 || event.type === "pointercancel")
      this.pointersDown.delete(event.pointerId);
    else this.pointersDown.add(event.pointerId);
  };

  private bindListeners(): void {
    const { signal } = this.abort;

    for (const type of ["focusin", "focusout"] as const)
      document.addEventListener(
        type,
        (event) => {
          const fid =
            type === "focusin" && event.target instanceof HTMLElement
              ? fidOf(event.target)
              : "";
          // Focus coming back to the control it last arrived on (a render putting it back, the window being switched back
          // to) keeps how it arrived, where browsers may show it as keyboard focus after any key press; focus arriving on
          // another control (Tab, a click, a render moving it to the tray's first dish) is classified afresh.
          if (type === "focusin" && (fid === "" || fid !== this.focusArrivedOn)) {
            // A text field or dropdown keeps Shift however it was focused (see typing).
            this.keyboardFocus =
              (event.target instanceof Element &&
                event.target.matches(":focus-visible")) ||
              typing(event);
            this.focusArrivedOn = fid;
          }
          this.syncShiftBlocked();
        },
        { signal },
      );

    // A finished click (detail 0 is one pressed from the keyboard): the latest of a navigation key and a click decides
    // how focus given back to a dialog's opener arrives, and clicking the focused control moves no focus but the
    // pointer holds it now (a text field or dropdown still keeps Shift; a right-click, or a macOS Ctrl-click, is no click).
    document.addEventListener(
      "click",
      (event) => {
        if (event.detail === 0) return;
        // Clicking the emote wheel or its backdrop dismisses the wheel; preserve the opener's saved keyboard-focus state.
        if (this.deps.isEmoteWheelOpen?.()) return;
        this.returnFocusKeyboard = false;
        if (!this.keyboardFocus || event.ctrlKey || !onFocusedControl(event))
          return;
        this.keyboardFocus =
          document.activeElement?.matches(
            "input, select, textarea, [contenteditable]",
          ) === true;
        this.syncShiftBlocked();
      },
      { capture: true, signal },
    );

    document.addEventListener(
      "keydown",
      (event) => {
        this._keyboardUser = true;
        if (!NAVIGATION_KEYS.has(event.key)) return;
        this.returnFocusKeyboard = true;
        // Tab moves focus with the keyboard, even back onto the control it last arrived on.
        if (event.key === "Tab") this.focusArrivedOn = "";
      },
      { capture: true, signal },
    );

    // A press anywhere but the focused control moves focus with it: wherever focus lands next, even the same control,
    // arrives afresh.
    document.addEventListener(
      "pointerdown",
      (event) => {
        this._keyboardUser = false;
        if (!onFocusedControl(event)) this.focusArrivedOn = "";
      },
      { capture: true, signal },
    );

    document.addEventListener(
      "keydown",
      (event) => {
        if (event.repeat && event.code === this.shiftAlone) return;
        // Any other key (or a held key repeating) spoils a pending tap, as does Shift with a modifier or a pointer button.
        const alone =
          !event.repeat &&
          event.key === "Shift" &&
          this.pointersDown.size === 0 &&
          unmodified(event);
        this.shiftAlone = alone ? event.code : null;
        if (alone) this.shiftHeldBack = this.lookBlocked();
      },
      { capture: true, signal },
    );

    for (const type of ["pointerdown", "pointerup", "pointercancel"] as const)
      document.addEventListener(
        type,
        (event) => {
          this.trackPointer(event);
          this.shiftAlone = null;
        },
        { capture: true, signal },
      );

    // Moving (which looking does all the time) does not spoil a tap, but its buttons correct a release the page missed.
    document.addEventListener("pointermove", this.trackPointer, {
      capture: true,
      passive: true,
      signal,
    });

    // Shift with the wheel scrolls sideways: a combination too.
    document.addEventListener(
      "wheel",
      () => {
        this.shiftAlone = null;
      },
      { capture: true, passive: true, signal },
    );

    // Keys and buttons released outside the page never report it.
    window.addEventListener(
      "blur",
      () => {
        this.pointersDown.clear();
        this.shiftAlone = null;
      },
      { signal },
    );

    document.addEventListener(
      "keyup",
      (event) => {
        // Another key let go (held through the press) spoils it, as do the other Shift (shiftKey) and AltGr still down.
        const tap =
          event.code === this.shiftAlone &&
          !event.shiftKey &&
          !event.getModifierState("AltGraph");
        this.shiftAlone = null;
        if (!tap || !this.scene) return;
        if (this.scene.pointerLocked) {
          this.lookWanted = false;
          this.cursorReleases += 1;
          this.shiftLooks = true;
          this.scene.releasePointer();
          return;
        }
        // Back to looking, from the table itself: not while typing, behind a dialog, away from a game, or from keyboard focus.
        if (
          !this.shiftLooks ||
          !this.deps.currentGame() ||
          this.shiftHeldBack ||
          this.lookBlocked() ||
          typing(event)
        )
          return;
        // Refused where each lock needs recent user activation, a click or key press (Firefox in a window): it says so,
        // unless the game ended, a dialog opened or focus moved meanwhile, or another notice is showing (the hint says to
        // click the table).
        this.shiftLocking = true;
        this.scene.lockPointer(() => {
          this.shiftLocking = false;
          if (
            this.deps.currentGame() &&
            !this.lookBlocked() &&
            !this.deps.feedback.isToastShowing()
          )
            this.deps.feedback.toast(CLICK_TO_LOOK, "info", true);
        });
      },
      { capture: true, signal },
    );
  }
}
