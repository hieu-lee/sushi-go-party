import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import { HAND_OFFSET, STICK_MAX_ELEVATION, STICK_MIN_ELEVATION, STICK_TIP } from './constants';
import { OUTLINE_STEPS, type FoodOutline } from './food';
import { GripSolver, stickElevation, type GripContext } from './grip-solver';
import { HAND_GAP, makePose, traitsOf } from './motion';
import type { Dish, Tray } from './types';

function makeCircleOutline(y: number, radius: number, innerRadius?: number): FoodOutline {
  const points = new Float32Array(OUTLINE_STEPS * 2);
  const inner = new Float32Array(OUTLINE_STEPS * 2);
  const radii = new Float32Array(OUTLINE_STEPS);
  for (let k = 0; k < OUTLINE_STEPS; k++) {
    const a = (k / OUTLINE_STEPS) * Math.PI * 2;
    points[k * 2] = Math.cos(a) * radius;
    points[k * 2 + 1] = Math.sin(a) * radius;
    if (innerRadius !== undefined) {
      inner[k * 2] = Math.cos(a) * innerRadius;
      inner[k * 2 + 1] = Math.sin(a) * innerRadius;
    } else {
      inner[k * 2] = NaN;
      inner[k * 2 + 1] = NaN;
    }
    radii[k] = radius;
  }
  return { x: 0, y, z: 0, points, inner, radius: radii };
}

function makeDishFixture(opts: {
  id: string;
  type: string;
  pos: THREE.Vector3;
  profile: FoodOutline[];
  boxMaxY?: number;
}): Dish {
  const root = new THREE.Group();
  root.position.copy(opts.pos);
  const holder = new THREE.Group();
  const food = new THREE.Group();
  holder.add(food);
  root.add(holder);
  root.updateWorldMatrix(true, true);
  return {
    id: opts.id,
    key: `${opts.type}:`,
    traits: traitsOf(opts.type),
    bounds: new THREE.Box3(new THREE.Vector3(-0.25, 0, -0.25), new THREE.Vector3(0.25, opts.boxMaxY ?? 0.3, 0.25)),
    visual: { type: opts.type, variant: undefined, detail: 'high' },
    profile: opts.profile,
    gripPlan: null,
    root,
    holder,
    food,
    plate: null,
    proxy: null,
    base: 1,
    model: 1,
    restY: 0,
    slot: opts.pos.clone(),
    scale: 1,
    scaleTarget: 1,
    tilt: 0,
    lift: 0,
    squash: 1,
    squashTarget: 1,
    impact: Infinity,
    flight: null,
    awaiting: false,
    leaving: false,
    leaveDelay: 0,
    restsOn: null,
  };
}

function makeContext(opts: { tray?: Tray; obstacles?: Dish[] } = {}): GripContext {
  const camPos = new THREE.Vector3(0, 2.2, 6.0);
  const seatCamera = new THREE.Matrix4().lookAt(camPos, new THREE.Vector3(0, 0.2, 3.3), new THREE.Vector3(0, 1, 0));
  seatCamera.setPosition(camPos);
  return {
    seatCamera,
    camPos,
    ownTray: () => opts.tray,
    obstacles: () => opts.obstacles ?? [],
    restAt: new THREE.Vector3(1.75, 0, 5.2),
    restDir: new THREE.Vector3(1, 0, 0),
  };
}

describe('GripSolver', () => {
  it('clamps stick elevation strictly within min and max angles', () => {
    assert.equal(stickElevation(-10), STICK_MIN_ELEVATION);
    assert.equal(stickElevation(100), STICK_MAX_ELEVATION);
    const mid = stickElevation(Math.tan(0.5));
    assert.ok(Math.abs(mid - 0.5) < 1e-9);
  });

  it('places the hand in seat-camera space relative to camPos', () => {
    const solver = new GripSolver();
    const camPos = new THREE.Vector3(1, 2, 3);
    const seatCamera = new THREE.Matrix4().identity();
    const hand = solver.handPoint({ seatCamera, camPos });
    assert.ok(Math.abs(hand.x - (1 + HAND_OFFSET.x)) < 1e-9);
    assert.ok(Math.abs(hand.y - (2 + HAND_OFFSET.y)) < 1e-9);
    assert.ok(Math.abs(hand.z - (3 - HAND_OFFSET.z)) < 1e-9);
  });

  it('positions the resting chopsticks on the ceramic rest with perpendicular horizontal axis', () => {
    const solver = new GripSolver();
    const restAt = new THREE.Vector3(1.75, 0, 5.2);
    const restDir = new THREE.Vector3(1, 0, 0);
    const pose = solver.restPose({ restAt, restDir }, makePose());
    assert.ok(Math.abs(pose.tip.x - (restAt.x + STICK_TIP.x)) < 1e-9);
    assert.ok(Math.abs(pose.tip.y - STICK_TIP.y) < 1e-9);
    assert.ok(Math.abs(pose.tip.z - (restAt.z + STICK_TIP.z)) < 1e-9);
    assert.equal(pose.gap, 0.05);
    assert.equal(pose.handGap, 0.05);
    assert.ok(Math.abs(pose.axis.dot(pose.back)) < 1e-9);
  });

  it('solves pinch grips with wider open spread, vertical raise, and steeper lift over tall obstacles', () => {
    const solver = new GripSolver();
    const dish = makeDishFixture({
      id: 'd1',
      type: 'nigiri',
      pos: new THREE.Vector3(0, 0.1, 3.3),
      profile: [makeCircleOutline(0.1, 0.16), makeCircleOutline(0.22, 0.18)],
    });
    const ctxClear = makeContext({ obstacles: [dish] });
    const closed = solver.gripPose(ctxClear, dish, false, 0, makePose());
    const opened = solver.gripPose(ctxClear, dish, true, 0.2, makePose());

    assert.equal(dish.gripPlan?.mode, 'pinch');
    assert.equal(closed.handGap, HAND_GAP);
    assert.ok(opened.gap > closed.gap, 'open grip must widen tips');
    assert.ok(Math.abs(opened.tip.y - (closed.tip.y + 0.2)) < 1e-6, 'raise must lift tips by exact delta');
    assert.ok(Math.abs(closed.back.length() - 1) < 1e-6);

    // Place a tall obstacle directly between the gripped dish and the hand; elevation must steepen to clear it.
    const blocker = makeDishFixture({
      id: 'b1',
      type: 'miso-soup',
      pos: new THREE.Vector3(0.45, 0.1, 3.85),
      profile: [makeCircleOutline(0.2, 0.25)],
      boxMaxY: 0.9,
    });
    const dishBlocked = makeDishFixture({
      id: 'd2',
      type: 'nigiri',
      pos: new THREE.Vector3(0, 0.1, 3.3),
      profile: [makeCircleOutline(0.1, 0.16), makeCircleOutline(0.22, 0.18)],
    });
    const ctxBlocked = makeContext({ obstacles: [dishBlocked, blocker] });
    const overObstacle = solver.gripPose(ctxBlocked, dishBlocked, false, 0, makePose());
    assert.ok(overObstacle.back.y > closed.back.y, 'sticks must elevate steeper to clear tall obstacle');
  });

  it('solves rim grips for bowls and raises elevation to clear the own tray rim', () => {
    const solver = new GripSolver();
    const bowl = makeDishFixture({
      id: 'miso1',
      type: 'miso-soup',
      pos: new THREE.Vector3(0, 0.08, 3.3),
      profile: [makeCircleOutline(0.12, 0.24, 0.21), makeCircleOutline(0.2, 0.26, 0.22)],
    });
    const closedNoTray = solver.gripPose(makeContext({ obstacles: [bowl] }), bowl, false, 0, makePose());
    assert.equal(bowl.gripPlan?.mode, 'rim');
    const openedNoTray = solver.gripPose(makeContext({ obstacles: [bowl] }), bowl, true, 0, makePose());
    assert.ok(openedNoTray.gap > closedNoTray.gap, 'open rim grip must widen tips');

    // Place a low dish right behind the tray's raised front rim so the sticks must climb over the rim.
    const lowDish = makeDishFixture({
      id: 'low1',
      type: 'nigiri',
      pos: new THREE.Vector3(0, 0.02, 3.95),
      profile: [makeCircleOutline(0.03, 0.14)],
    });
    const trayRoot = new THREE.Group();
    trayRoot.position.set(0, 0, 3.3);
    trayRoot.updateWorldMatrix(true, true);
    const tray = { root: trayRoot } as Tray;

    const withoutRim = solver.gripPose(makeContext({ obstacles: [lowDish] }), lowDish, false, 0, makePose());
    lowDish.gripPlan = null;
    const withRim = solver.gripPose(makeContext({ tray, obstacles: [lowDish] }), lowDish, false, 0, makePose());
    assert.ok(withRim.back.y > withoutRim.back.y, 'sticks inside tray must elevate steeper to clear the tray rim');
  });
});
