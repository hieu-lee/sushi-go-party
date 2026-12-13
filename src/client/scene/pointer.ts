/**
 * Pointer, touch-swipe, pointer-lock, raycast picking, hover feedback, and window presence controller
 * for the 3D sushi table canvas.
 */
import * as THREE from 'three';
import { sfx } from '../audio/sfx';
import { DRAG_SLOP, LOCK_SETTLE_MS, MAX_MOUSE_STEP } from './constants';
import { mouseTurn, swipeTurn, type Look } from './look';
import type { Dish, SceneCard, SushiSceneOptions, Tray } from './types';

interface ScenePointerHost {
  readonly container: HTMLElement;
  readonly domElement: HTMLCanvasElement;
  readonly camera: THREE.PerspectiveCamera;
  readonly reducedMotion: MediaQueryList;
  readonly options: SushiSceneOptions;
  isDisposed(): boolean;
  isIdle(): boolean;
  isMenuOpen(): boolean;
  isCovered(): boolean;
  isEnabled(): boolean;
  getSelected(): string | null;
  getHeldId(): string | null;
  getLook(): Look;
  ownTray(): Tray | undefined;
  activeHand(): readonly SceneCard[];
  trayDishes(): Iterable<Dish>;
  isTransferring(id: string): boolean;
  onTurn(next: Look): void;
  onPickDish(id: string): void;
  onSelectDish(id: string | null): void;
  onRequestFrame(): void;
  onMarkMoving(): void;
  onPresence(): void;
  onWindowFocus(): void;
  onVisibilityChange(hidden: boolean): void;
  onReducedMotionChange(): void;
  onResize(): void;
}

export class ScenePointer {
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2(-10, -10);
  private readonly proxies: THREE.Object3D[] = [];
  private readonly activeHandIds = new Set<string>();
  private readonly heldInv = new THREE.Matrix4();
  private readonly heldRay = new THREE.Ray();
  private readonly disposers: (() => void)[] = [];
  readonly parallaxTarget = new THREE.Vector2();
  private readonly dot = Object.assign(document.createElement('div'), { className: 'look-dot' });
  /** Refusal handlers of lock requests that returned no promise, oldest first (see lockPointer). */
  private readonly legacyLockAsks: (() => void)[] = [];

  private pointerInside = false;
  /** The mouse is locked to the table: its movement turns the view and the centre dot aims. */
  private locked = false;
  /** The lock is being let go by us (a dialog needs the cursor, the table emptied), not by the player. */
  private releasing = false;
  /** A press on the table that may become a swipe (touch, pen, or a mouse while not locked). */
  private drag: { id: number; x: number; y: number; moved: boolean } | null = null;
  /** Pointer id whose drag was handed off (e.g. to the touch emote wheel): suppress hover until it lifts. */
  private suppressedPointerId: number | null = null;
  /** The press that just ended was a swipe: its click is not a pick. */
  private swiped = false;
  private pressType = '';
  /** Table clicks the browser answered by refusing the lock, since the last lock it granted. */
  private lockRefusals = 0;
  /** When the current lock was granted (performance.now()). */
  private lockedAt = 0;

  hovered: string | null = null;
  domeHover = false;

  constructor(private readonly host: ScenePointerHost) {
    this.bindEvents();
  }

  /** The mouse is locked to the table (first-person look). */
  get pointerLocked(): boolean {
    return this.locked;
  }

  /** Lock the mouse to the table for first-person look. Browsers only allow it right after a click or key press. */
  lockPointer(onRefused?: () => void): void {
    const el = this.host.domElement;
    if (this.locked || this.host.isDisposed() || this.host.isIdle() || typeof el.requestPointerLock !== 'function') return;
    // Refused without a recent gesture (the next click on the table asks again), or by browser policy.
    const refused = (): void => {
      if (!this.host.isDisposed()) onRefused?.();
    };
    let request: unknown;
    try {
      request = el.requestPointerLock();
    } catch {
      refused();
      return;
    }
    // Each request's own promise answers it; browsers without one answer each with a `pointerlockerror`, in order.
    if (request instanceof Promise) request.catch(refused);
    else this.legacyLockAsks.push(refused);
  }

  /** Give the cursor back, e.g. for a dialog. The player locks again by clicking the table. */
  releasePointer(): void {
    if (!this.locked || this.releasing) return;
    this.releasing = true;
    document.exitPointerLock();
  }

  cancelDrag(suppressClick = false): void {
    const prev = this.drag;
    this.drag = null;
    if (prev) {
      this.suppressedPointerId = prev.id;
      try {
        this.host.domElement.releasePointerCapture(prev.id);
      } catch {
        /* Capture was never acquired or already released. */
      }
    }
    if (suppressClick) this.swiped = true;
    if (this.pointerInside || this.hovered !== null || this.domeHover) {
      this.pointerInside = false;
      this.hovered = null;
      this.domeHover = false;
      this.updateCursor();
      this.host.onRequestFrame();
    }
  }

  updateHover(): void {
    if (!this.pointerInside) return;
    const hit = this.pick();
    const nextHover = hit && hit !== 'dome' ? hit : null;
    const dome = hit === 'dome';
    if (nextHover !== this.hovered || dome !== this.domeHover) {
      if (nextHover !== null && nextHover !== this.hovered) sfx.play('hover');
      this.hovered = nextHover;
      this.domeHover = dome;
      this.updateCursor();
      // Found after this frame's dish and dome updates: keep rendering so the tilt (or dome nudge) plays.
      this.host.onMarkMoving();
    }
  }

  updateCursor(): void {
    const hot = this.hovered !== null || this.domeHover;
    this.host.domElement.style.cursor = hot && !this.locked ? 'pointer' : '';
    this.dot.classList.toggle('hot', hot);
  }

  dispose(): void {
    for (const off of this.disposers.splice(0)) off();
    if (this.locked) document.exitPointerLock();
    this.host.container.classList.remove('looking');
    this.dot.remove();
  }

  /** A mouse click on the table asks for the lock, where the browser has the API. */
  private canLock(pointerType: string): boolean {
    return pointerType === 'mouse' && typeof this.host.domElement.requestPointerLock === 'function';
  }

  /**
   * An unlocked mouse leaves aiming to the centre dot. One refusal can be a cooldown right after Esc; after a second
   * the cursor hovers and aims too (clicks still ask for the lock, and take what the cursor is on when refused).
   */
  private aimsWithLock(pointerType: string): boolean {
    return this.canLock(pointerType) && this.lockRefusals < 2;
  }

  private bindEvents(): void {
    const el = this.host.domElement;
    this.dot.setAttribute('aria-hidden', 'true');
    this.host.container.appendChild(this.dot);
    const listen = <K extends keyof HTMLElementEventMap>(target: HTMLElement, type: K, fn: (e: HTMLElementEventMap[K]) => void): void => {
      target.addEventListener(type, fn);
      this.disposers.push(() => target.removeEventListener(type, fn));
    };
    const setPointer = (e: { clientX: number; clientY: number }): void => {
      const r = el.getBoundingClientRect();
      this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    };
    const clearHover = (): void => {
      if (!this.pointerInside && this.hovered === null && !this.domeHover) return;
      this.pointerInside = false;
      this.hovered = null;
      this.domeHover = false;
      this.updateCursor();
      this.host.onRequestFrame();
    };
    listen(el, 'pointerdown', (e) => {
      if (this.suppressedPointerId === e.pointerId) this.suppressedPointerId = null;
      this.pressType = e.pointerType;
      this.swiped = false;
      if (this.locked || this.host.isIdle() || !e.isPrimary || e.button !== 0) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
      try {
        // Keeps the swipe when the finger runs off the canvas; the pointer may already be gone.
        el.setPointerCapture(e.pointerId);
      } catch {
        // Then the swipe ends where the canvas does.
      }
    });
    listen(el, 'pointermove', (e) => {
      if (this.locked) {
        // Some browsers report one huge jump right after locking: ignore it rather than spin the view.
        const settling = performance.now() - this.lockedAt < LOCK_SETTLE_MS;
        if (!settling || (Math.abs(e.movementX) < MAX_MOUSE_STEP && Math.abs(e.movementY) < MAX_MOUSE_STEP)) {
          this.host.onTurn(mouseTurn(this.host.getLook(), e.movementX, e.movementY));
        }
        return;
      }
      if (this.suppressedPointerId === e.pointerId) return;
      const d = this.drag;
      if (d?.id === e.pointerId) {
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        if (!d.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
        if (!d.moved) clearHover();
        d.moved = true;
        d.x = e.clientX;
        d.y = e.clientY;
        this.host.onTurn(swipeTurn(this.host.getLook(), dx, dy, el.clientWidth || window.innerWidth));
        return;
      }
      // The landing has no picks. Window movement already drives its parallax when motion is enabled.
      if (this.host.isIdle()) return;
      // An unlocked mouse only invites the click that locks it: dishes answer the centre dot, not the cursor.
      if (this.aimsWithLock(e.pointerType)) {
        if (this.pointerInside) clearHover();
        return;
      }
      setPointer(e);
      this.pointerInside = true;
      this.host.onRequestFrame();
    });
    const clearSuppressed = (e: PointerEvent): void => {
      if (this.suppressedPointerId === e.pointerId) this.suppressedPointerId = null;
    };
    const endDrag = (e: PointerEvent): void => {
      clearSuppressed(e);
      if (this.drag?.id !== e.pointerId) return;
      this.swiped = this.drag.moved;
      this.drag = null;
    };
    listen(el, 'pointerup', endDrag);
    listen(el, 'pointercancel', endDrag);
    window.addEventListener('pointerup', clearSuppressed);
    window.addEventListener('pointercancel', clearSuppressed);
    this.disposers.push(() => {
      window.removeEventListener('pointerup', clearSuppressed);
      window.removeEventListener('pointercancel', clearSuppressed);
    });
    listen(el, 'pointerleave', () => {
      if (!this.locked) clearHover();
    });
    const activate = (): void => {
      const hit = this.pick();
      if (hit === 'dome') {
        this.host.options.onOpenTray?.();
      } else if (hit && this.locked && hit === this.host.getSelected() && this.host.options.onPlaySelected) {
        this.host.options.onPlaySelected(hit);
      } else if (hit) {
        this.host.onSelectDish(this.host.getSelected() === hit ? null : hit);
        this.host.onPickDish(hit);
      }
      this.host.onRequestFrame();
    };
    listen(el, 'click', (e) => {
      if (this.swiped) {
        this.swiped = false;
        return;
      }
      if (this.locked) {
        activate();
        return;
      }
      const at = { clientX: e.clientX, clientY: e.clientY };
      const atCursor = (): void => {
        if (document.elementFromPoint(at.clientX, at.clientY) !== el) return;
        setPointer(at);
        activate();
      };
      if (this.canLock(this.pressType) && !this.host.isIdle()) {
        // Refused: this click still takes what the cursor is on.
        this.lockPointer(() => {
          this.lockRefusals++;
          if (!this.locked) atCursor();
        });
        return;
      }
      atCursor();
    });
    const onLockChange = (): void => {
      const locked = document.pointerLockElement === el;
      if (locked === this.locked) return;
      const byPlayer = !locked && !this.releasing;
      this.locked = locked;
      this.releasing = false;
      this.drag = null;
      this.host.container.classList.toggle('looking', locked);
      if (locked) {
        this.lockRefusals = 0;
        this.legacyLockAsks.length = 0;
        this.lockedAt = performance.now();
        this.pointer.set(0, 0);
        this.pointerInside = true;
        this.host.onRequestFrame();
      } else {
        this.pointer.set(-10, -10);
        clearHover();
      }
      this.host.options.onLookLock?.(locked, byPlayer);
    };
    document.addEventListener('pointerlockchange', onLockChange);
    this.disposers.push(() => document.removeEventListener('pointerlockchange', onLockChange));
    const onLockError = (): void => this.legacyLockAsks.shift()?.();
    document.addEventListener('pointerlockerror', onLockError);
    this.disposers.push(() => document.removeEventListener('pointerlockerror', onLockError));
    // Pointer parallax over the DOM UI is ambient motion: where the loop is stopped, the camera takes the latest target on
    // the next frame something else asks for.
    const onWindowMove = (e: PointerEvent): void => {
      this.parallaxTarget.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
      this.host.onPresence();
    };
    window.addEventListener('pointermove', onWindowMove, { passive: true });
    this.disposers.push(() => window.removeEventListener('pointermove', onWindowMove));
    for (const type of ['pointerdown', 'keydown', 'wheel'] as const) {
      const onEvent = (): void => this.host.onPresence();
      window.addEventListener(type, onEvent, { capture: true, passive: true });
      this.disposers.push(() => window.removeEventListener(type, onEvent, { capture: true }));
    }
    const onFocus = (): void => this.host.onWindowFocus();
    window.addEventListener('focus', onFocus);
    this.disposers.push(() => window.removeEventListener('focus', onFocus));
    const onVisibility = (): void => this.host.onVisibilityChange(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    this.disposers.push(() => document.removeEventListener('visibilitychange', onVisibility));
    const onMotion = (): void => this.host.onReducedMotionChange();
    this.host.reducedMotion.addEventListener('change', onMotion);
    this.disposers.push(() => this.host.reducedMotion.removeEventListener('change', onMotion));
    const ro = new ResizeObserver(() => this.host.onResize());
    ro.observe(this.host.container);
    this.disposers.push(() => ro.disconnect());
  }

  private pick(): string | 'dome' | null {
    const own = this.host.ownTray();
    if (!own || this.host.isMenuOpen()) return null;
    this.raycaster.setFromCamera(this.pointer, this.host.camera);
    if (own.domeOpen < 0.2 && own.domeTarget === 0) {
      const proxy = own.dome.children.find((c) => c.userData.dome === true);
      return proxy && this.raycaster.intersectObject(proxy, false).length > 0 && this.host.isCovered() ? 'dome' : null;
    }
    if (!this.host.isEnabled() || own.domeOpen < 0.8) return null;
    // Only cards of the latest hand: the tray may still show the previous one while its pass is queued.
    const hand = this.host.activeHand();
    this.activeHandIds.clear();
    for (let i = 0; i < hand.length; i++) this.activeHandIds.add(hand[i]!.id);
    const proxies = this.proxies;
    proxies.length = 0;
    let held: Dish | null = null;
    const heldId = this.host.getHeldId();
    for (const d of this.host.trayDishes()) {
      if (!d.proxy || this.host.isTransferring(d.id) || d.flight || !this.activeHandIds.has(d.id)) continue;
      proxies.push(d.proxy);
      if (d.id === heldId) held = d;
    }
    const hit = this.raycaster.intersectObjects(proxies, false)[0];
    // The held dish rises above its proxy: aiming at the model in the sticks takes it (to play), not the dish behind.
    // Broadphase against held.bounds first so missing rays skip the expensive 20k-43k triangle mesh intersection.
    let lifted: THREE.Intersection | undefined;
    if (held) {
      held.food.updateWorldMatrix(true, true);
      this.heldRay.copy(this.raycaster.ray).applyMatrix4(this.heldInv.copy(held.food.matrixWorld).invert());
      if (this.heldRay.intersectsBox(held.bounds)) {
        lifted = this.raycaster.intersectObject(held.food, true)[0];
      }
    }
    if (held && lifted && (!hit || lifted.distance < hit.distance)) return held.id;
    const id = hit?.object.userData.dishId;
    return typeof id === 'string' ? id : null;
  }
}
