import { EMOTE_CATALOG, EMOTE_COOLDOWN_MS, EMOTE_DURATION_MS, EMOTES, type EmoteId } from "../../shared/emotes";
import { sfx, type SfxName } from "../audio/sfx";
import { DRAG_SLOP } from "../scene/constants";
import { fidOf, trapTab } from "./patcher";
import { escape } from "./primitives";

export const EMOTE_SOUND: Readonly<Record<EmoteId, SfxName>> = {
  smug: "emoteSmug",
  rage: "emoteRage",
  cry: "emoteCry",
  laugh: "emoteLaugh",
  shock: "emoteShock",
};

/** Deadzone radius (px) around the center of the GTA V radial emote wheel: releasing inside cancels. */
export const WHEEL_DEADZONE_PX = 52;
/** Minimum movement from the initial touch-down point before a hold drag engages wedge selection. */
const HOLD_COMMIT_SLOP_PX = 12;
/** Press-and-hold duration (ms) before the radial emote wheel snaps open. */
export const WHEEL_HOLD_MS = 280;
/** Delay (ms) before showing the subtle charge ring while holding. */
const CHARGE_SHOW_MS = 95;
/** Pointer movement (px) that cancels a pending hold so swipes/drags stay untouched (matches ScenePointer DRAG_SLOP). */
const HOLD_MOVE_SLOP_PX = DRAG_SLOP;

const WHEEL_SVG_SIZE = 300;
const WHEEL_CX = 150;
const WHEEL_CY = 150;
const WHEEL_R_OUTER = 138;
const WHEEL_R_INNER = 54;
const WHEEL_ICON_R = 96;

/**
 * Maps a pointer offset `(dx, dy)` from the wheel center onto one of the 5 equal 72° radial wedges
 * (index 0 centered straight up at -90°, proceeding clockwise), or `null` inside the cancel hub
 * or outside `maxRadius`.
 */
export function pickWheelSector(
  dx: number,
  dy: number,
  deadzone = WHEEL_DEADZONE_PX,
  maxRadius = Infinity,
): number | null {
  const dist = Math.hypot(dx, dy);
  if (dist < deadzone || dist > maxRadius) return null;
  const tau = Math.PI * 2;
  const angle = Math.atan2(dy, dx) + Math.PI / 2 + Math.PI / EMOTES.length;
  const norm = ((angle % tau) + tau) % tau;
  return Math.floor((norm / tau) * EMOTES.length) % EMOTES.length;
}

/** Parses a desktop `Ctrl + 1..5` keydown into an `EmoteId`, or `null` if not an emote shortcut. */
export function emoteFromKeyEvent(event: {
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  key: string;
  code: string;
}): EmoteId | null {
  if (!event.ctrlKey || event.altKey || event.metaKey) return null;
  let slot = 0;
  if (event.code.startsWith("Digit") && event.code.length === 6) {
    slot = Number(event.code.charCodeAt(5) - 48);
  } else if (event.key.length === 1 && event.key >= "1" && event.key <= "5") {
    slot = Number(event.key);
  }
  if (slot < 1 || slot > EMOTES.length) return null;
  return EMOTES[slot - 1] ?? null;
}

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function wedgePath(index: number): string {
  const step = 360 / EMOTES.length;
  const gap = 2.4;
  const start = -90 + index * step - step / 2 + gap / 2;
  const end = -90 + index * step + step / 2 - gap / 2;
  const [ox1, oy1] = polar(WHEEL_CX, WHEEL_CY, WHEEL_R_OUTER, start);
  const [ox2, oy2] = polar(WHEEL_CX, WHEEL_CY, WHEEL_R_OUTER, end);
  const [ix2, iy2] = polar(WHEEL_CX, WHEEL_CY, WHEEL_R_INNER, end);
  const [ix1, iy1] = polar(WHEEL_CX, WHEEL_CY, WHEEL_R_INNER, start);
  return `M ${ox1.toFixed(1)} ${oy1.toFixed(1)} A ${WHEEL_R_OUTER} ${WHEEL_R_OUTER} 0 0 1 ${ox2.toFixed(1)} ${oy2.toFixed(1)} L ${ix2.toFixed(1)} ${iy2.toFixed(1)} A ${WHEEL_R_INNER} ${WHEEL_R_INNER} 0 0 0 ${ix1.toFixed(1)} ${iy1.toFixed(1)} Z`;
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

const INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, label, [role="dialog"], .lobby, .paper-menu, .more-panel, .seatbar, .dock-card, .emote-wheel';

export interface EmoteControllerHost {
  /** Container outside `#ui` where wheel & floating reactions render (never wiped by DomPatcher). */
  readonly layer: HTMLElement;
  /** Root `#ui` container queried when anchoring floating reaction popups to seat badges / lobby rows. */
  readonly uiRoot: HTMLElement;
  /** True while seated at a table (lobby or active game). */
  canEmote(): boolean;
  /** True when a modal dialog blocks opening the radial wheel (E or click). */
  isDialogOpen(): boolean;
  /** True when pointer-lock blocks touch press-and-hold on the canvas. */
  isPointerLocked(): boolean;
  /** Called when the local player triggers an emote. */
  onTrigger(emote: EmoteId): void;
  /** Called when the emote wheel opens (cancels canvas drag/click and releases pointer lock). */
  onWheelOpen(): void;
  /** Called when the emote wheel closes; `restoredFid` is the focus-id of the control focus returned to, if any. */
  onWheelClose?(restoredFid: string): void;
}

interface PendingHold {
  pointerId: number;
  x: number;
  y: number;
  fromButton: boolean;
  chargeTimer: number;
  openTimer: number;
}

interface ActiveWheel {
  mode: "hold" | "click";
  pointerId: number | null;
  /** Clamped visual center of the wheel in viewport coordinates. */
  cx: number;
  cy: number;
  /** Initial touch-down point in hold mode, so tiny tremors near a clamped screen edge stay canceled. */
  anchorX: number;
  anchorY: number;
  /** True when clamping shifted the wheel center away from the touch-down point (finger starts outside the hub). */
  clamped: boolean;
  /** True once a hold finger has intentionally moved past HOLD_COMMIT_SLOP_PX from touch-down. */
  dragged: boolean;
  /** Visible inner hub and outer ring radii (CSS px) for accurate hit-testing. */
  innerR: number;
  outerR: number;
  active: number | null;
  /** True when the wheel was opened from a UI control (topbar button or focused button) rather than `E` on the table. */
  openedFromControl: boolean;
  returnFocus: HTMLElement | null;
  returnFocusSelector: string | null;
}

interface ActivePop {
  el: HTMLElement;
  timer: number;
}

export class EmoteController {
  private readonly wheelEl: HTMLDivElement;
  private readonly wheelBackdrop: HTMLDivElement;
  private readonly chargeEl: HTMLDivElement;
  private readonly fallbackStackEl: HTMLDivElement;
  private readonly announcerEl: HTMLDivElement;
  private readonly hubEl: HTMLButtonElement;
  private readonly wedgeEls: SVGPathElement[] = [];
  private readonly slotEls: HTMLButtonElement[] = [];
  private readonly hubLabelEl: HTMLElement;
  private readonly hubHintEl: HTMLElement;
  private readonly pops = new Map<string, ActivePop>();
  private readonly disposers: (() => void)[] = [];
  private readonly pendingAnnouncements: string[] = [];
  private announceTimer: number | undefined;
  private hold: PendingHold | null = null;
  private wheel: ActiveWheel | null = null;
  private lastLocalAt = -Infinity;
  /** Pointer id of an Emote-button hold whose trailing click must be suppressed until after its pointerup. */
  private suppressButtonPointerId: number | null = null;
  private suppressButtonClick = false;
  /** Key (`Enter` or ` `) that just closed the wheel: suppress its repeats and `keyup` so restored buttons never activate. */
  private swallowKey: string | null = null;
  private disposed = false;

  constructor(private readonly host: EmoteControllerHost) {
    this.chargeEl = document.createElement("div");
    this.chargeEl.className = "emote-charge";
    this.chargeEl.setAttribute("aria-hidden", "true");

    this.fallbackStackEl = document.createElement("div");
    this.fallbackStackEl.className = "emote-fallback-stack";

    // Dedicated persistent live region so emote announcements never overwrite pending gameplay turn updates.
    this.announcerEl = document.createElement("div");
    this.announcerEl.className = "sr-only";
    this.announcerEl.setAttribute("aria-live", "polite");
    this.announcerEl.setAttribute("aria-atomic", "true");

    this.wheelBackdrop = document.createElement("div");
    this.wheelBackdrop.className = "emote-backdrop";
    this.wheelBackdrop.hidden = true;

    this.wheelEl = document.createElement("div");
    this.wheelEl.className = "emote-wheel";
    this.wheelEl.tabIndex = -1;
    this.wheelEl.setAttribute("role", "menu");
    this.wheelEl.setAttribute("aria-label", "Emote wheel");
    this.wheelEl.hidden = true;

    const wedgesSvg = EMOTES.map((id, i) => {
      const spec = EMOTE_CATALOG[id];
      return `<path class="emote-wedge" data-sector="${i}" d="${wedgePath(i)}" style="--emote-accent:${spec.accent}" />`;
    }).join("");

    const slotsHtml = EMOTES.map((id, i) => {
      const spec = EMOTE_CATALOG[id];
      const deg = -90 + i * (360 / EMOTES.length);
      const [ix, iy] = polar(WHEEL_CX, WHEEL_CY, WHEEL_ICON_R, deg);
      const leftPct = ((ix / WHEEL_SVG_SIZE) * 100).toFixed(2);
      const topPct = ((iy / WHEEL_SVG_SIZE) * 100).toFixed(2);
      return `<button type="button" class="emote-slot" role="menuitem" data-sector="${i}" data-emote="${id}" style="left:${leftPct}%;top:${topPct}%;--emote-accent:${spec.accent}" aria-label="${escape(spec.label)} (${spec.slot})"><img data-src="${escape(spec.image)}" alt="" draggable="false" /><span class="emote-slot-key" aria-hidden="true">${spec.slot}</span></button>`;
    }).join("");

    this.wheelEl.innerHTML = `<svg class="emote-ring" viewBox="0 0 ${WHEEL_SVG_SIZE} ${WHEEL_SVG_SIZE}" aria-hidden="true">${wedgesSvg}</svg>${slotsHtml}<button type="button" class="emote-hub" role="menuitem" aria-label="Close emotes"><strong class="emote-hub-label">Emotes</strong><small class="emote-hub-hint">Drag to pick</small></button>`;

    this.hubEl = this.wheelEl.querySelector<HTMLButtonElement>(".emote-hub")!;
    this.hubLabelEl = this.wheelEl.querySelector<HTMLElement>(".emote-hub-label")!;
    this.hubHintEl = this.wheelEl.querySelector<HTMLElement>(".emote-hub-hint")!;
    for (let i = 0; i < EMOTES.length; i++) {
      this.wedgeEls.push(this.wheelEl.querySelector<SVGPathElement>(`.emote-wedge[data-sector="${i}"]`)!);
      this.slotEls.push(this.wheelEl.querySelector<HTMLButtonElement>(`.emote-slot[data-sector="${i}"]`)!);
    }

    this.host.layer.append(this.fallbackStackEl, this.announcerEl, this.wheelBackdrop, this.chargeEl, this.wheelEl);
    this.bindEvents();
  }

  get isWheelOpen(): boolean {
    return this.wheel !== null;
  }

  /** Toggle click-mode wheel from the topbar Emote button or `E` key (skipped if a hold just handled the press). */
  toggleFromButton(fromButtonClick = true): void {
    if (this.suppressButtonClick) {
      this.suppressButtonClick = false;
      return;
    }
    if (!this.host.canEmote() || this.host.isDialogOpen()) return;
    if (this.wheel) {
      this.closeWheel();
      return;
    }
    const cx = window.innerWidth / 2;
    const cy = Math.min(window.innerHeight * 0.46, window.innerHeight - 170);
    this.openWheel("click", null, cx, cy, fromButtonClick);
  }

  /** Trigger a local emote (with spam cooldown), notify host, and play locally. */
  triggerLocal(emote: EmoteId): boolean {
    if (!this.host.canEmote()) return false;
    const now = performance.now();
    if (now - this.lastLocalAt < EMOTE_COOLDOWN_MS) return false;
    this.lastLocalAt = now;
    this.host.onTrigger(emote);
    return true;
  }

  /** Play the audio cue, announce to screen readers, and (when `showCard` is true) show a 2D card in lobby/fallback mode. */
  showReaction(playerId: string, emote: EmoteId, playerName: string, isSelf: boolean, showCard = true): void {
    if (this.disposed) return;
    const spec = EMOTE_CATALOG[emote];
    const pitch = (Math.random() - 0.5) * 2.4;
    if (isSelf) sfx.playOnGesture(EMOTE_SOUND[emote], { pitch });
    else sfx.play(EMOTE_SOUND[emote], { pitch });
    this.announceReaction(`${isSelf ? "You" : playerName}: ${spec.callout}`);
    // In 3D matches, emotes live directly in front of each player's face in the 3D restaurant (no 2D HUD cards).
    if (!showCard || this.host.isDialogOpen()) return;

    const el = document.createElement("div");
    el.className = `emote-card${isSelf ? " is-self" : ""}`;
    el.dataset.emote = emote;
    el.style.setProperty("--emote-accent", spec.accent);
    el.setAttribute("aria-hidden", "true");
    el.innerHTML = `<img class="emote-card-img" src="${escape(spec.image)}" alt="" draggable="false" /><small class="emote-sender">${escape(isSelf ? "You" : playerName)}</small><span class="emote-callout">${escape(spec.callout)}</span>`;
    this.replacePop(`player:${playerId}`, el);
  }

  /** Remove all visible floating reaction popups (e.g., when a modal dialog opens). */
  clearReactions(): void {
    window.clearTimeout(this.announceTimer);
    this.announceTimer = undefined;
    this.pendingAnnouncements.length = 0;
    this.announcerEl.textContent = "";
    for (const pop of this.pops.values()) {
      window.clearTimeout(pop.timer);
      pop.el.remove();
    }
    this.pops.clear();
  }

  /** Close the wheel if open; returns true when the closed wheel had been opened from a UI control (needs focus recovery). */
  closeWheel(restoreFocus = true, notify = restoreFocus): boolean {
    this.cancelHold();
    if (!this.wheel) return false;
    const prev = this.wheel;
    this.wheel = null;
    this.wheelEl.hidden = true;
    this.wheelBackdrop.hidden = true;
    this.wheelEl.classList.remove("open", "click-mode");
    this.host.uiRoot.inert = false;
    this.setActiveSector(null, false, true);
    let restoredFid = "";
    if (restoreFocus && prev.mode === "click" && prev.openedFromControl) {
      const liveTarget = prev.returnFocus?.isConnected && !prev.returnFocus.matches(":disabled") ? prev.returnFocus : null;
      const savedTarget = prev.returnFocusSelector
        ? this.host.uiRoot.querySelector<HTMLElement>(prev.returnFocusSelector)
        : null;
      const target =
        liveTarget ??
        (savedTarget && !savedTarget.matches(":disabled") ? savedTarget : null) ??
        this.host.uiRoot.querySelector<HTMLElement>(
          '[data-action="open-emotes"]:not(:disabled), .lobby button:not(:disabled)',
        );
      target?.focus({ preventScroll: true });
      if (target && document.activeElement === target) restoredFid = fidOf(target);
    }
    if (notify) this.host.onWheelClose?.(restoredFid);
    return prev.mode === "click" && prev.openedFromControl;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.closeWheel(false);
    this.clearReactions();
    for (const off of this.disposers.splice(0)) off();
    this.fallbackStackEl.remove();
    this.announcerEl.remove();
    this.wheelBackdrop.remove();
    this.chargeEl.remove();
    this.wheelEl.remove();
  }

  private announceReaction(message: string): void {
    this.pendingAnnouncements.push(message);
    if (this.announceTimer !== undefined) return;
    this.announcerEl.textContent = "";
    this.announceTimer = window.setTimeout(() => {
      this.announceTimer = undefined;
      if (this.disposed) return;
      this.announcerEl.textContent = this.pendingAnnouncements.splice(0).join(". ");
    }, 30);
  }

  private bindEvents(): void {
    const listen = <K extends keyof WindowEventMap>(
      target: EventTarget,
      type: K,
      fn: (event: WindowEventMap[K]) => void,
      options?: AddEventListenerOptions | boolean,
    ): void => {
      target.addEventListener(type, fn as EventListener, options);
      this.disposers.push(() => target.removeEventListener(type, fn as EventListener, options));
    };

    // Capture-phase keydown so Ctrl+1..5 and E intercept cleanly before unrelated handlers.
    listen(
      window,
      "keydown",
      (event) => {
        if (this.swallowKey !== null && event.key === this.swallowKey) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (this.wheel && event.key === "Tab" && this.wheel.mode === "click") {
          trapTab(this.wheelEl, event);
          event.stopPropagation();
          return;
        }
        if (event.repeat) {
          if (this.wheel && (event.key === "e" || event.key === "E" || event.key === "Escape")) {
            event.preventDefault();
            event.stopPropagation();
          } else if (!isEditable(event.target) && emoteFromKeyEvent(event) && this.host.canEmote()) {
            // Keep Chrome's Ctrl+1..5 tab switcher suppressed if the player holds down an emote shortcut.
            event.preventDefault();
            event.stopPropagation();
          }
          return;
        }
        if (this.wheel) {
          if (event.key === "Escape" || (!event.ctrlKey && !event.altKey && !event.metaKey && (event.key === "e" || event.key === "E"))) {
            event.preventDefault();
            event.stopPropagation();
            this.closeWheel();
            return;
          }
          if (!event.ctrlKey && !event.altKey && !event.metaKey && event.key >= "1" && event.key <= "5") {
            const emote = EMOTES[Number(event.key) - 1];
            if (emote) {
              event.preventDefault();
              event.stopPropagation();
              this.closeWheel();
              this.triggerLocal(emote);
              return;
            }
          }
          if (
            this.wheel.mode === "click" &&
            (event.key === "ArrowRight" ||
              event.key === "ArrowDown" ||
              event.key === "ArrowLeft" ||
              event.key === "ArrowUp")
          ) {
            event.preventDefault();
            event.stopPropagation();
            const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
            const focusedSlot =
              document.activeElement instanceof HTMLElement
                ? document.activeElement.closest<HTMLElement>(".emote-slot[data-sector]")
                : null;
            const focusedIdx = focusedSlot?.dataset.sector !== undefined ? Number(focusedSlot.dataset.sector) : null;
            const cur = this.wheel.active ?? focusedIdx ?? (step > 0 ? -1 : 0);
            const next = (cur + step + EMOTES.length) % EMOTES.length;
            this.setActiveSector(next, true);
            this.slotEls[next]?.focus({ preventScroll: true });
            return;
          }
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            event.stopPropagation();
            this.swallowKey = event.key;
            // Always fire the currently highlighted wedge (kept synced by hover, focusin, and arrow keys).
            const sector = this.wheel.active;
            const emote = sector !== null ? EMOTES[sector] ?? null : null;
            this.closeWheel();
            if (emote) this.triggerLocal(emote);
            return;
          }
          // Block unmodified table shortcuts (M, F, C, H, S, etc.) from firing behind the open wheel.
          if (!event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
        }
        if (isEditable(event.target)) return;
        const emote = emoteFromKeyEvent(event);
        if (emote && this.host.canEmote()) {
          event.preventDefault();
          event.stopPropagation();
          this.closeWheel();
          this.triggerLocal(emote);
          return;
        }
        if (
          !event.ctrlKey &&
          !event.altKey &&
          !event.metaKey &&
          !event.shiftKey &&
          (event.key === "e" || event.key === "E") &&
          this.host.canEmote() &&
          !this.host.isDialogOpen()
        ) {
          event.preventDefault();
          event.stopPropagation();
          this.toggleFromButton(false);
        }
      },
      true,
    );

    listen(
      window,
      "keyup",
      (event) => {
        if (this.swallowKey !== null && event.key === this.swallowKey) {
          this.swallowKey = null;
          event.preventDefault();
          event.stopPropagation();
        }
      },
      true,
    );

    listen(window, "pointerdown", (event) => {
      if (!event.isPrimary || !this.host.canEmote() || this.host.isDialogOpen() || this.host.isPointerLocked()) return;
      // On desktop mouse, use E, Ctrl+1..5, or a normal click on the Emotes button (never hijack a slow mouse click as hold).
      if (event.pointerType === "mouse") return;
      if (this.wheel?.mode === "click") return;
      const target = event.target instanceof Element ? event.target : null;
      const fromButton = target?.closest('[data-action="open-emotes"]') !== null;
      if (!fromButton && target?.closest(INTERACTIVE_SELECTOR)) return;
      this.startHold(event.pointerId, event.clientX, event.clientY, fromButton);
    });

    listen(window, "pointermove", (event) => {
      if (this.hold && this.hold.pointerId === event.pointerId) {
        if (Math.hypot(event.clientX - this.hold.x, event.clientY - this.hold.y) >= HOLD_MOVE_SLOP_PX) {
          this.cancelHold();
        }
        return;
      }
      if (this.wheel && this.wheel.mode === "hold" && this.wheel.pointerId === event.pointerId) {
        if (!this.wheel.dragged) {
          if (Math.hypot(event.clientX - this.wheel.anchorX, event.clientY - this.wheel.anchorY) < HOLD_COMMIT_SLOP_PX) {
            return;
          }
          this.wheel.dragged = true;
        }
        // Centered holds use unbounded GTA V outward drag; edge-clamped holds require entering the visible ring so a
        // small drag along the screen edge outside the ring never triggers a wedge accidentally.
        const sector = this.wheel.clamped
          ? this.hitRingSector(event.clientX, event.clientY)
          : pickWheelSector(event.clientX - this.wheel.cx, event.clientY - this.wheel.cy, this.wheel.innerR);
        this.setActiveSector(sector, true);
      }
    });

    const finishPointer = (event: PointerEvent, commit: boolean): void => {
      if (this.suppressButtonPointerId === event.pointerId) {
        this.suppressButtonPointerId = null;
        // Clear on the next macrotask after any trailing synthetic button click from this release has fired.
        window.setTimeout(() => {
          this.suppressButtonClick = false;
        }, 0);
      }
      if (this.hold && this.hold.pointerId === event.pointerId) {
        this.cancelHold();
        return;
      }
      if (this.wheel && this.wheel.mode === "hold" && this.wheel.pointerId === event.pointerId) {
        const picked = commit && this.wheel.active !== null ? EMOTES[this.wheel.active] ?? null : null;
        this.closeWheel();
        if (picked) this.triggerLocal(picked);
      }
    };

    listen(window, "pointerup", (event) => finishPointer(event, true));
    listen(window, "pointercancel", (event) => finishPointer(event, false));
    listen(window, "blur", () => {
      this.suppressButtonPointerId = null;
      this.suppressButtonClick = false;
      this.swallowKey = null;
      this.closeWheel();
    });
    listen(window, "resize", () => {
      this.closeWheel(true);
      this.pruneLobbyPops();
    });
    listen(window, "contextmenu", (event) => {
      if (this.hold || this.wheel) event.preventDefault();
    });

    // Click-mode wheel interactions (hover & focus highlight wedge; clicking hub or outer corners closes cleanly).
    listen(this.wheelBackdrop, "click", () => this.closeWheel());
    listen(this.wheelEl, "focusin", (event) => {
      if (this.wheel?.mode !== "click") return;
      const slot = event.target instanceof Element ? event.target.closest<HTMLElement>(".emote-slot[data-sector]") : null;
      if (slot?.dataset.sector !== undefined) this.setActiveSector(Number(slot.dataset.sector), false);
      else if (event.target === this.hubEl) this.setActiveSector(null, false);
    });
    listen(this.wheelEl, "pointermove", (event) => {
      if (this.wheel?.mode !== "click") return;
      const sector = this.hitRingSector(event.clientX, event.clientY);
      if (this.wheel.active === sector) return;
      this.setActiveSector(sector, true);
      // Keep DOM focus aligned with the highlighted wedge so Enter/Space never disagree with hover.
      if (sector !== null) this.slotEls[sector]?.focus({ preventScroll: true });
      else this.wheelEl.focus({ preventScroll: true });
    });
    listen(this.wheelEl, "pointerleave", () => {
      if (this.wheel?.mode !== "click" || this.wheel.active === null) return;
      this.setActiveSector(null, false);
      this.wheelEl.focus({ preventScroll: true });
    });
    listen(this.wheelEl, "click", (event) => {
      if (this.wheel?.mode !== "click") return;
      const slot = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-emote]") : null;
      // Programmatic or keyboard .click() on a slot button has (0, 0) coordinates; real pointer clicks honor the ring.
      const syntheticSlotClick = slot !== null && event.clientX === 0 && event.clientY === 0;
      const sector = syntheticSlotClick
        ? Number(slot.dataset.sector)
        : this.hitRingSector(event.clientX, event.clientY);
      const emote = sector !== null ? EMOTES[sector] ?? null : null;
      this.closeWheel();
      if (emote) this.triggerLocal(emote);
    });
  }

  private hitRingSector(clientX: number, clientY: number): number | null {
    if (!this.wheel) return null;
    const dx = clientX - this.wheel.cx;
    const dy = clientY - this.wheel.cy;
    const base = pickWheelSector(dx, dy, this.wheel.innerR, this.wheel.outerR);
    if (base !== null || this.wheel.active === null) return base;
    // The active wedge scales outward by 1.055; keep its expanded outer rim hit-testable without enlarging inactive wedges.
    const expanded = pickWheelSector(dx, dy, this.wheel.innerR, this.wheel.outerR * 1.06);
    return expanded === this.wheel.active ? expanded : null;
  }

  private startHold(pointerId: number, x: number, y: number, fromButton: boolean): void {
    this.cancelHold();
    const chargeTimer = window.setTimeout(() => {
      if (!this.hold || this.hold.pointerId !== pointerId) return;
      this.chargeEl.style.left = `${x}px`;
      this.chargeEl.style.top = `${y}px`;
      this.chargeEl.classList.add("charging");
    }, CHARGE_SHOW_MS);
    const openTimer = window.setTimeout(() => {
      if (!this.hold || this.hold.pointerId !== pointerId) return;
      const wasFromButton = this.hold.fromButton;
      this.cancelHold();
      if (!this.host.canEmote() || this.host.isDialogOpen() || this.host.isPointerLocked()) return;
      if (wasFromButton) {
        this.suppressButtonClick = true;
        this.suppressButtonPointerId = pointerId;
      }
      this.openWheel("hold", pointerId, x, y);
      try {
        navigator.vibrate?.(12);
      } catch {
        /* Vibration unsupported or blocked. */
      }
    }, WHEEL_HOLD_MS);
    this.hold = { pointerId, x, y, fromButton, chargeTimer, openTimer };
  }

  private cancelHold(): void {
    if (!this.hold) return;
    window.clearTimeout(this.hold.chargeTimer);
    window.clearTimeout(this.hold.openTimer);
    this.hold = null;
    this.chargeEl.classList.remove("charging");
  }

  /** Prefetch wheel sticker art once the player joins a table (keeps landing page at 0 bytes). */
  preloadWheel(): void {
    this.ensureWheelImages();
  }

  private ensureWheelImages(): void {
    for (const slot of this.slotEls) {
      const img = slot.querySelector<HTMLImageElement>("img[data-src]");
      if (!img?.dataset.src) continue;
      // Load initially and retry any sticker whose previous fetch failed during a brief connectivity drop.
      if (!img.getAttribute("src") || (img.complete && img.naturalWidth === 0)) {
        img.src = img.dataset.src;
      }
    }
  }

  private openWheel(
    mode: "hold" | "click",
    pointerId: number | null,
    rawX: number,
    rawY: number,
    fromButtonClick = false,
  ): void {
    this.ensureWheelImages();
    // Only record an opener strictly inside uiRoot (in Safari clicking a button can leave document.body focused).
    const active =
      mode === "click" &&
      document.activeElement instanceof HTMLElement &&
      this.host.uiRoot.contains(document.activeElement)
        ? document.activeElement
        : null;
    // Save both live reference and focus-identity selector so closing restores focus even after header/turn re-renders.
    const fromMore = Boolean(active?.closest("#more-panel"));
    const returnFocus = fromMore ? null : active;
    const returnFocusSelector = fromMore ? '[data-action="toggle-more"]' : active ? fidOf(active) || null : null;
    this.wheelEl.hidden = false;
    this.wheelEl.classList.toggle("click-mode", mode === "click");
    this.wheelBackdrop.hidden = mode !== "click";
    // Measure actual rendered wheel size first so clamping fits both narrow phones and short landscape viewports.
    const measuredHalf = (this.wheelEl.offsetWidth || 260) / 2;
    const padX = Math.min(measuredHalf + 10, window.innerWidth / 2);
    const padY = Math.min(measuredHalf + 10, window.innerHeight / 2);
    const cx = Math.min(Math.max(rawX, padX), Math.max(padX, window.innerWidth - padX));
    const cy = Math.min(Math.max(rawY, padY), Math.max(padY, window.innerHeight - padY));
    this.wheelEl.style.left = `${cx}px`;
    this.wheelEl.style.top = `${cy}px`;
    const scale = measuredHalf / (WHEEL_SVG_SIZE / 2);
    const hubHalf = (this.hubEl.offsetWidth || measuredHalf * 0.7) / 2;
    const innerR = Math.max(hubHalf, WHEEL_R_INNER * scale);
    this.wheel = {
      mode,
      pointerId,
      cx,
      cy,
      anchorX: mode === "hold" ? rawX : cx,
      anchorY: mode === "hold" ? rawY : cy,
      clamped: mode === "hold" && Math.hypot(rawX - cx, rawY - cy) > innerR,
      dragged: false,
      innerR,
      outerR: WHEEL_R_OUTER * scale,
      active: null,
      openedFromControl: fromButtonClick || active !== null,
      returnFocus,
      returnFocusSelector,
    };
    this.setActiveSector(null, false, true);
    // Notify host while `isWheelOpen` is already true and the opener still holds focus so LookController can snapshot
    // keyboard-focus state before the wheel captures focus and marks `uiRoot` inert.
    this.host.onWheelOpen();
    // Restart pop-in animation cleanly.
    this.wheelEl.classList.remove("open");
    void this.wheelEl.offsetWidth;
    this.wheelEl.classList.add("open");
    if (mode === "click") {
      this.host.uiRoot.inert = true;
      this.wheelEl.focus({ preventScroll: true });
    }
    sfx.playOnGesture("open");
  }

  private setActiveSector(sector: number | null, playHover: boolean, force = false): void {
    if (this.wheel) {
      if (!force && this.wheel.active === sector) return;
      this.wheel.active = sector;
    }
    for (let i = 0; i < EMOTES.length; i++) {
      const on = i === sector;
      this.wedgeEls[i]?.classList.toggle("active", on);
      this.slotEls[i]?.classList.toggle("active", on);
    }
    if (sector !== null) {
      const spec = EMOTE_CATALOG[EMOTES[sector]!];
      this.hubLabelEl.textContent = spec.label;
      this.hubHintEl.textContent = spec.callout;
      this.wheelEl.style.setProperty("--hub-accent", spec.accent);
      if (playHover) sfx.play("hover");
    } else {
      const isCoarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
      this.hubLabelEl.textContent = "Emotes";
      this.hubHintEl.textContent =
        this.wheel?.mode === "click" ? (isCoarse ? "Tap to pick" : "1–5 or click") : "Drag to pick";
      this.wheelEl.style.removeProperty("--hub-accent");
    }
  }

  private replacePop(key: string, el: HTMLElement): void {
    const prev = this.pops.get(key);
    if (prev) {
      window.clearTimeout(prev.timer);
      prev.el.remove();
      this.pops.delete(key);
    }
    this.fallbackStackEl.append(el);
    const timer = window.setTimeout(() => {
      el.remove();
      if (this.pops.get(key)?.el === el) this.pops.delete(key);
    }, EMOTE_DURATION_MS);
    this.pops.set(key, { el, timer });
    this.pruneLobbyPops();
  }

  /** Keep the single-row lobby reaction strip unclipped by evicting oldest pills whenever rendered width overflows. */
  private pruneLobbyPops(): void {
    if (!this.host.uiRoot.classList.contains("lobby-screen")) return;
    while (
      this.pops.size > 1 &&
      (this.pops.size > 8 ||
        (this.fallbackStackEl.clientWidth > 0 && this.fallbackStackEl.scrollWidth > this.fallbackStackEl.clientWidth))
    ) {
      const oldestKey = this.pops.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.pops.get(oldestKey);
      if (oldest) {
        window.clearTimeout(oldest.timer);
        oldest.el.remove();
      }
      this.pops.delete(oldestKey);
    }
  }
}
