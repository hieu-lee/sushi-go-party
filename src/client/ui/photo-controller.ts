import { sfx } from "../audio/sfx";
import { NO_INPUT, type WalkInput } from "../scene/photo-walk";
import type { SushiScene } from "../scene/scene";
import type { FeedbackController } from "./feedback";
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
 * Photo mode's controls: keys walk, a drag on the restaurant (mouse, finger or pen) looks around, the on-screen pad
 * walks on touch screens, and the shutter saves what the camera sees as a PNG. Everything is inert outside photo mode.
 */
export class PhotoController {
  private active = false;
  private readonly abort = new AbortController();
  private readonly keys = new Set<string>();
  /** The walking pad's finger (pointer id) and the pad's push (-1..1 each way), or null while it is let go. */
  private pad: { id: number; strafe: number; forward: number; run: boolean } | null = null;
  private look: { id: number; x: number; y: number } | null = null;
  private sent: WalkInput = NO_INPUT;
  /** A photo is being taken: another press waits for it (no strobing flash from a held or hammered shutter). */
  private shooting = false;

  constructor(private readonly deps: PhotoControllerDeps) {
    const { signal } = this.abort;
    window.addEventListener("keydown", (e) => this.onKey(e, true), { signal });
    window.addEventListener("keyup", (e) => this.onKey(e, false), { signal });
    // Keys held while the window loses focus never send their keyup.
    window.addEventListener("blur", () => this.releaseAll(), { signal });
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
      if (!active) this.releaseAll();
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
      // Released keys always count, even with a modifier now held.
      if (axis || running) {
        this.keys.delete(event.code);
        this.push();
      }
      return;
    }
    if (typing(event) || !unmodified(event)) return;
    if (axis || running) {
      // Keys that walk never scroll or move a focused control along.
      if (axis) event.preventDefault();
      this.keys.add(event.code);
      this.push();
    } else if (event.code === "Escape" && !event.repeat) {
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
    this.pad = null;
    this.look = null;
    this.deps.stageEl.classList.remove("dragging");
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

  private onLookDown(e: PointerEvent): void {
    // (Not only the primary pointer: the first finger may already be on the walking pad.)
    if (!this.active || this.look || (e.pointerType === "mouse" && e.button !== 0)) return;
    this.look = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try {
      // Keeps the drag when the pointer runs off the canvas.
      this.deps.stageEl.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone: the drag ends where the canvas does.
    }
    this.deps.stageEl.classList.add("dragging");
  }

  private onLookMove(e: PointerEvent): void {
    const drag = this.look;
    if (!this.active || drag?.id !== e.pointerId) return;
    this.deps.getScene()?.turnPhoto(e.clientX - drag.x, e.clientY - drag.y);
    drag.x = e.clientX;
    drag.y = e.clientY;
  }

  private onLookUp(e: PointerEvent): void {
    if (this.look?.id !== e.pointerId) return;
    this.look = null;
    this.deps.stageEl.classList.remove("dragging");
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
