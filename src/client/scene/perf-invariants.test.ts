import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as THREE from "three";
import { createFood, disposeFoodResources, releaseFood } from "./food";
import { buildRoom, RestaurantKit } from "./restaurant";

function withMockCanvas<T>(fn: () => T): T {
  const prevDoc = (globalThis as { document?: unknown }).document;
  const stubCtx = new Proxy(
    {},
    {
      get(_, prop) {
        if (prop === "createLinearGradient" || prop === "createRadialGradient") {
          return () => ({ addColorStop() {} });
        }
        if (prop === "measureText") return () => ({ width: 50 });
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
  try {
    return fn();
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  }
}

describe("scene performance invariants", () => {
  it("shares immutable InstancedMesh buffers across food clones without disposing them on releaseFood", () => {
    withMockCanvas(() => {
      disposeFoodResources();
      const first = createFood("nigiri", 2, { detail: "high" });
      const second = createFood("nigiri", 2, { detail: "high" });
      const instFirst: THREE.InstancedMesh[] = [];
      const instSecond: THREE.InstancedMesh[] = [];
      first.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) instFirst.push(o);
      });
      second.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) instSecond.push(o);
      });
      assert.ok(instFirst.length > 0, "nigiri high detail should have instanced rice grains");
      assert.equal(instFirst.length, instSecond.length);
      for (let i = 0; i < instFirst.length; i++) {
        assert.equal(instFirst[i]!.instanceMatrix, instSecond[i]!.instanceMatrix);
        assert.ok(instFirst[i]!.boundingSphere !== null, "template InstancedMesh must precompute boundingSphere");
      }

      const buddy = createFood("nigiri", 2, { bare: true });
      const grains = buddy.children.find((o) => o instanceof THREE.InstancedMesh);
      assert.equal(grains?.instanceMatrix, instFirst[0]!.instanceMatrix, "the buddy uses the dish's rice layout");

      const parent = new THREE.Group();
      parent.add(first, second);
      let cloneDisposeEvents = 0;
      instFirst[0]!.addEventListener("dispose", () => {
        cloneDisposeEvents += 1;
      });

      releaseFood(first);
      assert.equal(first.parent, null, "releaseFood detaches the clone from its parent");
      assert.equal(second.parent, parent, "releasing one clone leaves sibling clones attached");
      assert.equal(cloneDisposeEvents, 0, "releaseFood must not dispose shared InstancedMesh buffers");

      disposeFoodResources();
    });
  });

  it("culls the far side of the room in both directions without losing overhead lanterns", () => {
    withMockCanvas(() => {
      const scene = new THREE.Scene();
      const kit = new RestaurantKit();
      const { cullRoom, lanterns, staticRoom } = buildRoom(scene, kit, () => {});
      scene.updateMatrixWorld(true);

      const cam = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 80);
      cam.position.set(0, 2.35, 6.15);
      cam.lookAt(0, 0.3, 1.3);
      cam.updateMatrixWorld();
      cullRoom(cam);

      const meshes = staticRoom.children.filter((m): m is THREE.Mesh => m instanceof THREE.Mesh);
      const rear = meshes.filter((m) => m.geometry.boundingBox && m.geometry.boundingBox.min.z > cam.position.z);
      const back = meshes.filter((m) => m.geometry.boundingBox && m.geometry.boundingBox.max.z < -8 && m.visible);
      assert.ok(rear.length > 0 && rear.every((m) => !m.visible));
      assert.ok(back.length > 0);
      assert.ok(lanterns.slice(9).every((l) => !l.visible), "rear front-of-house lanterns must be culled when facing forward");

      // Looking up at the maximum permitted pitch keeps hanging lanterns whose cords remain onscreen visible.
      cam.lookAt(0, 0.3, 1.3);
      cam.rotateX(1.2);
      cam.updateMatrixWorld();
      cullRoom(cam);
      assert.ok(lanterns[0]!.visible && lanterns[1]!.visible && lanterns[2]!.visible, "lanterns with visible suspension cords must not be culled when looking upward");

      // Turn 180 degrees to face the front wall behind the guests.
      cam.lookAt(0, 2.35, 17);
      cam.updateMatrixWorld();
      cullRoom(cam);

      assert.ok(rear.some((m) => m.visible));
      assert.ok(back.every((m) => !m.visible));
      kit.dispose();
    });
  });
});
