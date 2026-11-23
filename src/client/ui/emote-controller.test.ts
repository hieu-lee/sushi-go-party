import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import * as THREE from "three";
import { EMOTE_CATALOG, EMOTE_DURATION_MS, EMOTES, isEmote } from "../../shared/emotes";
import { disposeFoodResources } from "../scene/food";
import { ScenePointer } from "../scene/pointer";
import { drawEmoteBubble, SeatAvatar } from "../scene/seat-avatar";
import {
  EMOTE_SOUND,
  WHEEL_DEADZONE_PX,
  emoteFromKeyEvent,
  pickWheelSector,
} from "./emote-controller";

describe("emote domain & radial wheel geometry", () => {
  it("defines 5 distinct emotes with sequential slots 1..5, sounds, and PNG assets on disk", () => {
    assert.equal(EMOTES.length, 5);
    EMOTES.forEach((id, i) => {
      const spec = EMOTE_CATALOG[id];
      assert.equal(spec.id, id);
      assert.equal(spec.slot, i + 1);
      assert.ok(spec.label.length > 0);
      assert.ok(spec.callout.length > 0);
      assert.ok(EMOTE_SOUND[id], `missing sound for ${id}`);
      assert.equal(isEmote(id), true);
      assert.equal(
        existsSync(join(process.cwd(), "public", spec.image)),
        true,
        `missing asset public/${spec.image}`,
      );
    });
    assert.equal(isEmote("nope"), false);
  });

  it("maps radial drag vectors to the 5 GTA V-style wedges and cancels inside the deadzone", () => {
    assert.equal(pickWheelSector(0, 0), null);
    assert.equal(pickWheelSector(WHEEL_DEADZONE_PX - 1, 0), null);
    assert.equal(pickWheelSector(0, -(WHEEL_DEADZONE_PX - 1)), null);
    // Outside optional outer ring radius (transparent corners in click mode) returns null
    assert.equal(pickWheelSector(150, 0, WHEEL_DEADZONE_PX, 138), null);
    assert.equal(pickWheelSector(110, 110, WHEEL_DEADZONE_PX, 138), null);

    // Center angle of each 72-degree wedge starting straight up (-90 deg) clockwise
    for (let i = 0; i < EMOTES.length; i++) {
      const rad = ((-90 + i * 72) * Math.PI) / 180;
      const dx = Math.cos(rad) * 80;
      const dy = Math.sin(rad) * 80;
      assert.equal(pickWheelSector(dx, dy), i, `sector ${i} center must select wedge ${i}`);
      // Check +/-30 deg inside each 72-degree wedge (boundary is at +/-36 deg)
      for (const offset of [-30, 30]) {
        const r2 = ((-90 + i * 72 + offset) * Math.PI) / 180;
        assert.equal(
          pickWheelSector(Math.cos(r2) * 80, Math.sin(r2) * 80),
          i,
          `sector ${i} offset ${offset}deg must stay in wedge ${i}`,
        );
      }
    }
  });

  it("parses Ctrl+1..5 shortcuts and rejects unrelated key combos", () => {
    for (let i = 1; i <= 5; i++) {
      assert.equal(
        emoteFromKeyEvent({ ctrlKey: true, altKey: false, metaKey: false, key: String(i), code: `Digit${i}` }),
        EMOTES[i - 1],
      );
      assert.equal(
        emoteFromKeyEvent({ ctrlKey: true, altKey: false, metaKey: false, key: "!", code: `Digit${i}` }),
        EMOTES[i - 1],
      );
    }
    assert.equal(emoteFromKeyEvent({ ctrlKey: false, altKey: false, metaKey: false, key: "1", code: "Digit1" }), null);
    assert.equal(emoteFromKeyEvent({ ctrlKey: true, altKey: true, metaKey: false, key: "1", code: "Digit1" }), null);
    assert.equal(emoteFromKeyEvent({ ctrlKey: true, altKey: false, metaKey: true, key: "1", code: "Digit1" }), null);
    assert.equal(emoteFromKeyEvent({ ctrlKey: true, altKey: false, metaKey: false, key: "6", code: "Digit6" }), null);
    assert.equal(emoteFromKeyEvent({ ctrlKey: true, altKey: false, metaKey: false, key: "0", code: "Digit0" }), null);
  });

  it("drives 3D SeatAvatar speech bubbles, custom buddy dances, and wall-clock expiry across all 5 emotes", () => {
    const prevDoc = (globalThis as { document?: unknown }).document;
    const drawCalls: string[] = [];
    const stubCtx = new Proxy(
      {},
      {
        get(_, prop) {
          if (prop === "createLinearGradient" || prop === "createRadialGradient") {
            return () => ({ addColorStop() {} });
          }
          if (prop === "measureText") return () => ({ width: 50 });
          if (prop === "fillText") return (text: string) => drawCalls.push(text);
          return () => {};
        },
        set() {
          return true;
        },
      },
    );
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({ width: 0, height: 0, getContext: () => stubCtx }),
    };
    const origNow = performance.now.bind(performance);
    let fakeNow = 10_000;
    performance.now = () => fakeNow;
    try {
      const speaker = new THREE.Texture();
      const buddy = new SeatAvatar("miso", "Kenji", speaker, 0.25);
      const emoteTex = new THREE.Texture();
      // Baseline idle pose (motion = 1, no active emote)
      buddy.update(0.016, 1.0, 1);
      const turn = buddy.root.children.find((c): c is THREE.Group => c instanceof THREE.Group)!;
      const body = turn.children.find((c): c is THREE.Group => c instanceof THREE.Group)!;
      const idlePosY = body.position.y;
      const idleRotX = body.rotation.x;
      const idleRotZ = body.rotation.z;
      const idleScaleY = body.scale.y;

      for (const id of EMOTES) {
        drawCalls.length = 0;
        drawEmoteBubble(stubCtx as unknown as CanvasRenderingContext2D, 320, 360, id, null);
        assert.ok(drawCalls.includes(EMOTE_CATALOG[id].callout), `bubble must draw callout for ${id}`);

        fakeNow += 500;
        buddy.triggerEmote(id, emoteTex);
        fakeNow += 180;
        const moving = buddy.update(0.016, 1.0, 1);
        assert.equal(moving, true, `SeatAvatar must stay animating during ${id} emote`);
        const sprites = turn.children.filter((c): c is THREE.Sprite => c instanceof THREE.Sprite);
        const emoteSprite = sprites.find((s) => s.material.map === emoteTex);
        assert.ok(emoteSprite && emoteSprite.visible, `3D emote sprite must be visible in front of face during ${id}`);
        assert.ok(emoteSprite.position.z > 0.5, `3D emote sprite must sit in front of buddy face (+z in turn space)`);
        const danced =
          Math.abs(body.position.x) > 1e-4 ||
          Math.abs(body.position.y - idlePosY) > 1e-4 ||
          Math.abs(body.rotation.x - idleRotX) > 1e-4 ||
          Math.abs(body.rotation.z - idleRotZ) > 1e-4 ||
          Math.abs(body.scale.y - idleScaleY) > 1e-4;
        assert.equal(danced, true, `3D buddy body must animate custom dance during ${id} emote`);
      }

      // Turning left must rotate the in-face emote sprite in world space along with the buddy's gaze.
      buddy.root.updateMatrixWorld(true);
      const sprites = turn.children.filter((c): c is THREE.Sprite => c instanceof THREE.Sprite);
      const emoteSprite = sprites.find((s) => s.material.map === emoteTex)!;
      const beforeWorld = emoteSprite.getWorldPosition(new THREE.Vector3());
      buddy.setLook(Math.PI / 2, 0);
      buddy.update(1.0, 2.0, 0);
      buddy.root.updateMatrixWorld(true);
      const afterWorld = emoteSprite.getWorldPosition(new THREE.Vector3());
      assert.ok(
        beforeWorld.distanceTo(afterWorld) > 0.8,
        "Turning the buddy's gaze must swing the in-face emote sprite around in 3D world space",
      );

      // Advance wall clock past EMOTE_DURATION_MS (simulating backgrounded tab): expires immediately on next frame.
      fakeNow += EMOTE_DURATION_MS + 200;
      buddy.update(0.016, 4.0, 1);
      assert.equal(emoteSprite.visible, false, "3D emote sprite must expire based on wall-clock time");

      // Replaying a queued emote with an earlier receipt timestamp preserves only its remaining lifetime.
      buddy.triggerEmote("rage", emoteTex, fakeNow - (EMOTE_DURATION_MS - 300));
      buddy.update(0.016, 4.1, 1);
      assert.equal(emoteSprite.visible, true, "Queued emote with 300ms remaining must still be visible");
      fakeNow += 350;
      buddy.update(0.016, 4.5, 1);
      assert.equal(emoteSprite.visible, false, "Queued emote must expire on its original receipt schedule");

      buddy.dispose();
      speaker.dispose();
      emoteTex.dispose();
      disposeFoodResources();
    } finally {
      performance.now = origNow;
      if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = prevDoc;
    }
  });

  it("cancels an active canvas touch drag and suppresses trailing click when handing off to the emote wheel", () => {
    const fakeWin = Object.assign(new EventTarget(), {
      innerWidth: 390,
      innerHeight: 720,
      devicePixelRatio: 1,
    });
    const fakeDoc = Object.assign(new EventTarget(), {
      visibilityState: "visible",
      hidden: false,
      pointerLockElement: null,
      createElement: () => ({
        className: "",
        style: {},
        classList: { toggle() {} },
        setAttribute() {},
        remove() {},
      }),
    });
    const prevWin = (globalThis as { window?: unknown }).window;
    const prevDoc = (globalThis as { document?: unknown }).document;
    const prevRo = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    (globalThis as { window?: unknown }).window = fakeWin;
    (globalThis as { document?: unknown }).document = fakeDoc;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
      observe() {}
      disconnect() {}
    };
    try {
      const container = { appendChild() {}, classList: { toggle() {}, remove() {} } } as unknown as HTMLElement;
      const captured = new Set<number>();
      const canvas = Object.assign(new EventTarget(), {
        style: { cursor: "" },
        setPointerCapture: (id: number) => captured.add(id),
        releasePointerCapture: (id: number) => captured.delete(id),
        hasPointerCapture: (id: number) => captured.has(id),
        getBoundingClientRect: () => ({
          left: 0,
          top: 0,
          width: 390,
          height: 720,
          right: 390,
          bottom: 720,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }),
      }) as unknown as HTMLCanvasElement;
      (fakeDoc as unknown as { elementFromPoint: () => unknown }).elementFromPoint = () => canvas;

      const camera = new THREE.PerspectiveCamera(45, 390 / 720, 0.1, 100);
      camera.position.set(0, 0, 5);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();

      const trayGroup = new THREE.Group();
      const dome = new THREE.Group();
      const domeProxy = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 1), new THREE.MeshBasicMaterial());
      domeProxy.userData.dome = true;
      dome.add(domeProxy);
      const dishProxy = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 1), new THREE.MeshBasicMaterial());
      dishProxy.userData.dishId = "dish-1";
      trayGroup.add(dome, dishProxy);
      trayGroup.updateMatrixWorld(true);

      let domeOpen = 0;
      let turns = 0;
      let trayOpens = 0;
      let picks = 0;
      const pointer = new ScenePointer({
        container,
        domElement: canvas,
        camera,
        reducedMotion: {
          matches: false,
          addEventListener() {},
          removeEventListener() {},
        } as unknown as MediaQueryList,
        options: {
          onOpenTray: () => {
            trayOpens += 1;
          },
        },
        isDisposed: () => false,
        isIdle: () => false,
        isMenuOpen: () => false,
        isCovered: () => domeOpen === 0,
        isEnabled: () => true,
        getSelected: () => null,
        getHeldId: () => null,
        getLook: () => ({ yaw: 0, pitch: 0 }),
        ownTray: () =>
          ({
            group: trayGroup,
            dome,
            domeOpen,
            domeTarget: domeOpen,
          }) as unknown as ReturnType<ConstructorParameters<typeof ScenePointer>[0]["ownTray"]>,
        activeHand: () => [{ id: "dish-1" } as unknown as ReturnType<ConstructorParameters<typeof ScenePointer>[0]["activeHand"]>[number]],
        trayDishes: () => [
          {
            id: "dish-1",
            proxy: dishProxy,
            flight: null,
          } as unknown as ReturnType<ConstructorParameters<typeof ScenePointer>[0]["trayDishes"]> extends Iterable<infer T> ? T : never,
        ],
        isTransferring: () => false,
        onTurn: () => {
          turns += 1;
        },
        onPickDish: () => {
          picks += 1;
        },
        onSelectDish: () => {},
        onRequestFrame: () => {},
        onMarkMoving: () => {},
        onPresence: () => {},
        onWindowFocus: () => {},
        onVisibilityChange: () => {},
        onReducedMotionChange: () => {},
        onResize: () => {},
      });

      const makePointerEvent = (type: string, pointerId: number, clientX: number, clientY: number) =>
        Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
          pointerId,
          pointerType: "touch",
          isPrimary: true,
          button: 0,
          clientX,
          clientY,
        });

      // Touch down on the canvas captures the pointer, then emote wheel opens and hands off via cancelDrag(true).
      canvas.dispatchEvent(makePointerEvent("pointerdown", 11, 195, 360));
      assert.equal(captured.has(11), true, "canvas should capture active touch drag before handoff");
      pointer.cancelDrag(true);
      assert.equal(captured.has(11), false, "cancelDrag must release canvas pointer capture");

      // Dragging the held finger, lifting it, and receiving the browser's trailing click must NOT swipe or open the tray.
      canvas.dispatchEvent(makePointerEvent("pointermove", 11, 130, 440));
      fakeWin.dispatchEvent(makePointerEvent("pointerup", 11, 130, 440));
      canvas.dispatchEvent(
        Object.assign(new Event("click", { bubbles: true }), { clientX: 195, clientY: 360 }),
      );
      assert.equal(turns, 0, "canceled touch hold must not swipe camera");
      assert.equal(trayOpens, 0, "canceled touch hold release must not open the tray");
      assert.equal(picks, 0, "canceled touch hold release must not pick a dish");

      // Next fresh tap on the tray dome works normally.
      canvas.dispatchEvent(makePointerEvent("pointerdown", 12, 195, 360));
      canvas.dispatchEvent(makePointerEvent("pointerup", 12, 195, 360));
      fakeWin.dispatchEvent(makePointerEvent("pointerup", 12, 195, 360));
      canvas.dispatchEvent(
        Object.assign(new Event("click", { bubbles: true }), { clientX: 195, clientY: 360 }),
      );
      assert.equal(trayOpens, 1, "subsequent fresh tap must still open the tray");

      // With the tray open over a selectable dish, a canceled hold must not pick the dish, while a fresh tap does.
      domeOpen = 1;
      canvas.dispatchEvent(makePointerEvent("pointerdown", 13, 195, 360));
      pointer.cancelDrag(true);
      canvas.dispatchEvent(makePointerEvent("pointermove", 13, 130, 440));
      fakeWin.dispatchEvent(makePointerEvent("pointerup", 13, 130, 440));
      canvas.dispatchEvent(
        Object.assign(new Event("click", { bubbles: true }), { clientX: 195, clientY: 360 }),
      );
      assert.equal(picks, 0, "canceled touch hold over an open tray must not pick a dish");

      canvas.dispatchEvent(makePointerEvent("pointerdown", 14, 195, 360));
      canvas.dispatchEvent(makePointerEvent("pointerup", 14, 195, 360));
      fakeWin.dispatchEvent(makePointerEvent("pointerup", 14, 195, 360));
      canvas.dispatchEvent(
        Object.assign(new Event("click", { bubbles: true }), { clientX: 195, clientY: 360 }),
      );
      assert.equal(picks, 1, "subsequent fresh tap over an open tray must pick the dish");

      pointer.dispose();
      domeProxy.geometry.dispose();
      (domeProxy.material as THREE.Material).dispose();
      dishProxy.geometry.dispose();
      (dishProxy.material as THREE.Material).dispose();
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
      if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = prevDoc;
      if (prevRo === undefined) delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
      else (globalThis as { ResizeObserver?: unknown }).ResizeObserver = prevRo;
    }
  });
});
