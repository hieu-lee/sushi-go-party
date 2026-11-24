import { sfx } from "../audio/sfx";
import { LOCK_SETTLE_MS, MAX_MOUSE_STEP } from "../scene/constants";
import { NO_INPUT, dragAngles, mouseAngles, type WalkInput } from "../scene/photo-walk";
import type { SushiScene } from "../scene/scene";
import { CLICK_TO_LOOK_AROUND, type FeedbackController } from "./feedback";
import { typing, unmodified } from "./look-controller";

/** Walk keys by physical position (`event.code`), so they sit under the same fingers on any keyboard layout. */
const KEY_AXES: Readonly<Record<string, readonly ["forward" | "strafe", 1 | -1]>> = {
  KeyW: ["forward", 1],
  ArrowUp: ["forward", 1],
  KeyS: ["forward", -1],
  ArrowDown: ["forward", -1],
  KeyD: ["strafe", 1],
  ArrowRight: ["strafe", 1],
  KeyA: ["strafe", -1],
  ArrowLeft: ["strafe", -1],
};

/** How long a browser (Chromium: 1.25 s) refuses to lock the mouse again after the player let it go with Esc. */
const LOCK_COOLDOWN_MS = 1500;

/** Longest a flash lasts (see .photo-flash): the shutter does not fire again before it is over. */
const SHUTTER_COOLDOWN_MS = 600;

/** Walking pad: a push shorter than this (of the pad's radius) is a resting thumb, one past RUN_AT sprints. */
const PAD_DEAD_ZONE = 0.18;
const PAD_RUN_AT = 0.92;

interface PhotoControllerDeps {
  stageEl: HTMLElement;
  uiEl: HTMLElement;
  feedback: FeedbackController;
  getScene: () => SushiScene | null;
  /** Leave photo mode (Escape). */
  exit: () => void;
}

/**
 * Photo mode's controls: keys walk, the mouse looks around like a first-person game (it is locked to the restaurant;
 * tapping Shift on its own or Esc gives it back, a click (or Shift again, after Shift) takes it again, and a click while
 * it is locked takes a photo, as in the game), a drag looks around with a
 * finger or pen, the on-screen pad walks on touch screens, and the shutter saves what the camera sees as a PNG.
 * Everything is inert outside photo mode.
 */
export class PhotoController {
  private active = false;
  private readonly abort = new AbortController();
  private readonly keys = new Set<string>();
  /** The walking pad's finger (pointer id) and the pad's push (-1..1 each way), or null while it is let go. */
  private pad: { id: number; strafe: number; forward: number; run: boolean } | null = null;
  private look: { id: number; x: number; y: number } | null = null;
  /** The mouse is locked to the stage (see lockMouse), since `lockedAt` (performance.now()). */
  private locked = false;
  private lockedAt = 0;
  /** Lock requests the browser refused since it last granted one: after two the mouse looks by dragging instead. */
  private lockRefusals = 0;
  /** Looking lets go of the mouse by our own doing (Shift, leaving), not the browser's (Esc): see onLockChange. */
  private releasing = false;
  /** The cursor came back with Shift, so Shift takes the mouse again. Not after Esc: browsers want a click then. */
  private shiftLooks = false;
  /** What the last press was made with: a finger or pen's does not look with the mouse, even on a laptop. */
  private lastPointerType = "mouse";
  /** When the mouse was last let go (performance.now()): the browser refuses a lock asked for just after Esc. */
  private lockLostAt = -Infinity;
  /**
   * The click that opened photo mode came from a mouse (a finger, a pen, the keyboard or assistive technology did not):
   * only that takes the mouse.
   */
  private openedWithMouse = false;
  /** A Shift tap asked for the mouse back and the browser has not answered yet. */
  private shiftLocking = false;
  /** The Shift key (by its code) pressed on its own and still down: letting go of it then is a tap, not a run. */
  private shiftAlone: string | null = null;
  /** Pointers with a button or contact held, so Shift during one is a combination. */
  private readonly pointersDown = new Set<number>();
  private sent: WalkInput = NO_INPUT;
  /** A photo is being taken: another press waits for it (no strobing flash from a held or hammered shutter). */
  private shooting = false;

  constructor(private readonly deps: PhotoControllerDeps) {
    const { signal } = this.abort;
    window.addEventListener("keydown", (e) => this.onKey(e, true), { signal });
    window.addEventListener("keyup", (e) => this.onKey(e, false), { signal });
    // Keys held while the window loses focus never send their keyup.
    window.addEventListener("blur", () => this.releaseAll(), { signal });
    // How the click on a control came about, before the control's own handler (and the render it makes) runs: a mouse's
    // click is a pointer event of type mouse, a key's or assistive technology's is not (and has no click count).
    deps.uiEl.addEventListener(
      "click",
      (e) => {
        // (Browsers whose clicks are plain mouse events: a keyboard's has no click count.)
        const pointerType = (e as Partial<PointerEvent>).pointerType;
        this.openedWithMouse = pointerType !== undefined ? pointerType === "mouse" : e.detail > 0;
      },
      { capture: true, signal },
    );
    document.addEventListener("pointerlockchange", () => this.onLockChange(), { signal });
    document.addEventListener("pointerlockerror", () => this.onLockError(), { signal });
    for (const type of ["pointerdown", "pointerup", "pointercancel"] as const)
      document.addEventListener(
        type,
        (e) => {
          if (type === "pointerdown") {
            this.pointersDown.add(e.pointerId);
            this.lastPointerType = e.pointerType;
          } else this.pointersDown.delete(e.pointerId);
          this.shiftAlone = null;
        },
        { capture: true, signal },
      );
    // A mouse moving with no button down: its press was let go unseen (a context menu takes the release).
    document.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerType === "mouse" && e.buttons === 0) this.pointersDown.delete(e.pointerId);
      },
      { capture: true, passive: true, signal },
    );
    // Shift with the wheel scrolls sideways: a combination too.
    document.addEventListener("wheel", () => (this.shiftAlone = null), { capture: true, passive: true, signal });
    const stage = deps.stageEl;
    stage.addEventListener("pointerdown", (e) => this.onLookDown(e), { signal });
    stage.addEventListener("pointermove", (e) => this.onLookMove(e), { signal });
    for (const type of ["pointerup", "pointercancel"] as const)
      stage.addEventListener(type, (e) => this.onLookUp(e), { signal });
    const ui = deps.uiEl;
    ui.addEventListener("pointerdown", (e) => this.onPadDown(e), { signal });
    ui.addEventListener("pointermove", (e) => this.onPadMove(e), { signal });
    for (const type of ["pointerup", "pointercancel"] as const)
      ui.addEventListener(type, (e) => this.onPadUp(e), { signal });
  }

  /** After a render: whether photo mode is showing. The scene follows it. */
  sync(active: boolean): void {
    if (active !== this.active) {
      this.active = active;
      if (active) {
        // A new walk: nothing of the last one's mouse (Shift's way back, refusals) carries over.
        this.lockRefusals = 0;
        this.shiftLooks = false;
        if (this.openedWithMouse) this.lockMouse();
      }
      else {
        this.releaseAll();
        this.releaseMouse();
        this.deps.feedback.dropToast(CLICK_TO_LOOK_AROUND);
      }
    }
    this.deps.getScene()?.setPhotoMode(active);
  }

  /** Save what the camera sees: the shutter sound and flash at once, the PNG as soon as the frame is drawn. */
  async shoot(): Promise<void> {
    const scene = this.deps.getScene();
    if (!this.active || !scene || this.shooting) return;
    this.shooting = true;
    // The next shot is allowed once the flash has died down.
    window.setTimeout(() => (this.shooting = false), SHUTTER_COOLDOWN_MS);
    sfx.play("shutter");
    const flash = this.deps.uiEl.querySelector<HTMLElement>(".photo-flash");
    if (flash) {
      flash.classList.remove("fire");
      // Restarts the animation when the shutter is pressed again before it ended.
      void flash.offsetWidth;
      flash.classList.add("fire");
    }
    const blob = await scene.capturePhoto();
    if (!blob) {
      this.deps.feedback.toast("Could not save the photo.", "error");
      return;
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `sushi-go-photo-${new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-")}.png`;
    link.click();
    // The download has taken the data by the next task.
    window.setTimeout(() => URL.revokeObjectURL(link.href), 4000);
    this.deps.feedback.toast("Photo saved");
  }

  dispose(): void {
    this.abort.abort();
    this.releaseAll();
  }

  private onKey(event: KeyboardEvent, down: boolean): void {
    if (!this.active) return;
    const axis = KEY_AXES[event.code];
    const running = event.code === "ShiftLeft" || event.code === "ShiftRight";
    if (!down) {
      // Shift pressed and released on its own switches between the mouse and the cursor (not with the other Shift or
      // AltGr still down).
      const tap = event.code === this.shiftAlone && !event.shiftKey && !event.getModifierState("AltGraph");
      this.shiftAlone = null;
      // Released keys always count, even with a modifier now held.
      if (axis || running) {
        this.keys.delete(event.code);
        this.push();
      }
      if (tap) this.toggleMouse();
      return;
    }
    // (The pending Shift repeating while it is held is still the same press.)
    if (event.repeat && event.code === this.shiftAlone) return;
    // Any key but a Shift pressed on its own, with nothing else held, spoils a pending tap (Shift held to run is no tap).
    this.shiftAlone =
      !event.repeat && event.key === "Shift" && this.pointersDown.size === 0 && this.keys.size === 0 && unmodified(event)
        ? event.code
        : null;
    if (typing(event) || !unmodified(event)) return;
    if (axis || running) {
      // Keys that walk never scroll or move a focused control along.
      if (axis) event.preventDefault();
      this.keys.add(event.code);
      this.push();
    } else if (event.code === "Escape" && !event.repeat) {
      // (A browser that reports the Esc that gives the mouse back leaves the mouse's release at that.)
      if (this.locked) return;
      event.preventDefault();
      this.deps.exit();
    } else if (event.code === "Space" && !event.repeat && !(event.target instanceof HTMLButtonElement)) {
      // (On a focused button Space presses that button.)
      event.preventDefault();
      void this.shoot();
    }
  }

  private releaseAll(): void {
    this.keys.clear();
    this.shiftAlone = null;
    this.pointersDown.clear();
    this.pad = null;
    this.look = null;
    this.resetKnob();
    this.push();
  }

  /** What the keys and the pad together ask of the walker, handed to the scene when it changed. */
  private push(): void {
    const k = this.keys;
    const keyed = { forward: 0, strafe: 0 };
    for (const code of k) {
      const axis = KEY_AXES[code];
      if (axis) keyed[axis[0]] += axis[1];
    }
    // Opposite keys cancel; two keys on one side (W and the up arrow) count once.
    const keyForward = Math.sign(keyed.forward);
    const keyStrafe = Math.sign(keyed.strafe);
    const pad = this.pad;
    const next: WalkInput = {
      forward: keyForward || (pad?.forward ?? 0),
      strafe: keyStrafe || (pad?.strafe ?? 0),
      run: k.has("ShiftLeft") || k.has("ShiftRight") || (pad?.run ?? false),
    };
    if (next.forward === this.sent.forward && next.strafe === this.sent.strafe && next.run === this.sent.run) return;
    this.sent = next;
    this.deps.getScene()?.setPhotoMove(next);
  }

  /** Whether this device looks with the mouse locked to the page (a computer's mouse, where the browser allows it). */
  private get mouseLooks(): boolean {
    return (
      typeof this.deps.stageEl.requestPointerLock === "function" &&
      !window.matchMedia("(pointer: coarse)").matches &&
      this.lastPointerType === "mouse" &&
      this.lockRefusals < 2
    );
  }

  /** Lock the mouse to the stage: its movement turns the view. Browsers only allow it right after a click or key press. */
  private lockMouse(): void {
    if (this.locked || !this.mouseLooks) return;
    try {
      // (Refusals count by pointerlockerror.)
      const asked: unknown = this.deps.stageEl.requestPointerLock();
      if (asked instanceof Promise) asked.catch(() => undefined);
    } catch {
      this.lockRefusals += 1;
    }
  }

  /** Give the mouse back as the player (Shift) or photo mode asks. */
  private releaseMouse(): void {
    if (!this.locked) return;
    this.releasing = true;
    document.exitPointerLock();
  }

  private toggleMouse(): void {
    if (this.locked) {
      this.shiftLooks = true;
      this.releaseMouse();
    } else if (this.shiftLooks && this.mouseLooks) {
      this.shiftLocking = true;
      this.lockMouse();
    }
  }

  private onLockError(): void {
    // (The game's own mouse lock fails here too: only photo mode's requests count.)
    if (!this.active) return;
    // A key press alone does not always count as a click to the browser: it says so, and a click does it.
    if (this.shiftLocking) {
      this.shiftLocking = false;
      this.deps.feedback.toast(CLICK_TO_LOOK_AROUND);
      return;
    }
    // Nor does a click right after Esc: browsers wait a moment before the mouse can be taken again, and that is no
    // refusal to look with it.
    if (performance.now() - this.lockLostAt < LOCK_COOLDOWN_MS) return;
    this.lockRefusals += 1;
  }

  private onLockChange(): void {
    this.locked = document.pointerLockElement === this.deps.stageEl;
    this.shiftLocking = false;
    if (!this.locked) {
      // The browser's own release (Esc) leaves the cursor until the next click.
      if (!this.releasing) this.shiftLooks = false;
      this.releasing = false;
      this.lockLostAt = performance.now();
      return;
    }
    if (!this.active) {
      document.exitPointerLock();
      return;
    }
    this.lockedAt = performance.now();
    this.lockRefusals = 0;
    // (Looking again: a "click to look" notice still showing is out of date.)
    this.deps.feedback.dropToast(CLICK_TO_LOOK_AROUND);
    this.look = null;
  }

  private onLookDown(e: PointerEvent): void {
    if (!this.active) return;
    if (e.pointerType === "mouse" && this.mouseLooks) {
      // The click that takes the mouse back is not a shot; one with the mouse locked is.
      // (A macOS Ctrl-click is a right click: no lock, no shot.)
      if (e.button !== 0 || e.ctrlKey) return;
      if (this.locked) void this.shoot();
      else this.lockMouse();
      return;
    }
    // (Not only the primary pointer: the first finger may already be on the walking pad.)
    if (this.look || (e.pointerType === "mouse" && e.button !== 0)) return;
    this.look = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try {
      // Keeps the drag when the pointer runs off the canvas.
      this.deps.stageEl.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone: the drag ends where the canvas does.
    }
  }

  private onLookMove(e: PointerEvent): void {
    if (!this.active) return;
    if (this.locked && e.pointerType === "mouse") {
      // Some browsers report one huge jump right after locking: ignored rather than spinning the view.
      const settling = performance.now() - this.lockedAt < LOCK_SETTLE_MS;
      if (settling && (Math.abs(e.movementX) >= MAX_MOUSE_STEP || Math.abs(e.movementY) >= MAX_MOUSE_STEP)) return;
      const turn = mouseAngles(e.movementX, e.movementY);
      this.deps.getScene()?.turnPhoto(turn.yaw, turn.pitch);
      return;
    }
    const drag = this.look;
    if (drag?.id !== e.pointerId) return;
    const turn = dragAngles(e.clientX - drag.x, e.clientY - drag.y, this.deps.stageEl.clientWidth || window.innerWidth);
    this.deps.getScene()?.turnPhoto(turn.yaw, turn.pitch);
    drag.x = e.clientX;
    drag.y = e.clientY;
  }

  private onLookUp(e: PointerEvent): void {
    if (this.look?.id !== e.pointerId) return;
    this.look = null;
  }

  private padEl(target: EventTarget | null): HTMLElement | null {
    return target instanceof Element ? target.closest<HTMLElement>("[data-photo-pad]") : null;
  }

  private onPadDown(e: PointerEvent): void {
    const el = this.padEl(e.target);
    if (!this.active || !el || this.pad) return;
    e.preventDefault();
    this.pad = { id: e.pointerId, strafe: 0, forward: 0, run: false };
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // The finger is already gone: the pad lets go below.
    }
    this.onPadMove(e);
  }

  private onPadMove(e: PointerEvent): void {
    const pad = this.pad;
    const el = this.padEl(e.target);
    if (!this.active || !pad || pad.id !== e.pointerId || !el) return;
    const rect = el.getBoundingClientRect();
    const radius = rect.width / 2;
    let dx = (e.clientX - (rect.left + radius)) / radius;
    let dy = (e.clientY - (rect.top + radius)) / radius;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    const push = Math.min(1, len);
    const live = push >= PAD_DEAD_ZONE;
    pad.strafe = live ? dx : 0;
    pad.forward = live ? -dy : 0;
    pad.run = push >= PAD_RUN_AT;
    const knob = el.querySelector<HTMLElement>(".photo-knob");
    if (knob) knob.style.transform = `translate(${dx * radius * 0.62}px, ${dy * radius * 0.62}px)`;
    this.push();
  }

  private onPadUp(e: PointerEvent): void {
    if (this.pad?.id !== e.pointerId) return;
    this.pad = null;
    this.resetKnob();
    this.push();
  }

  private resetKnob(): void {
    const knob = this.deps.uiEl.querySelector<HTMLElement>(".photo-pad .photo-knob");
    if (knob) knob.style.transform = "";
  }
}
