import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import { BELT_HALF, BELT_R, CEILING_Y, FRONT_Z, PERIMETER, PLATTER_WELL_Y } from './restaurant';
import { DOCK_PX, DOME_RISE, DOME_RX, DOME_RZ, DOME_Y, MAT_TOP, TRAY_FLOOR, domeHeight, pathAt } from './constants';
import { computeLayout, computeLayoutDistance, frameDistance, geometryFootprint, portraitLandingBlend } from './camera-layout';

function projectPlatterFrontY(layout: ReturnType<typeof computeLayout>, plateFront: number, dist: number): number {
  const cy = layout.target.y + Math.sin(layout.pitch) * dist;
  const cz = layout.target.z + Math.cos(layout.pitch) * dist;
  const dy = MAT_TOP + PLATTER_WELL_Y - cy;
  const dz = plateFront - 0.12 - cz;
  const forward = -(dy * Math.sin(layout.pitch) + dz * Math.cos(layout.pitch));
  const up = dy * Math.cos(layout.pitch) - dz * Math.sin(layout.pitch);
  return up / forward / Math.tan(THREE.MathUtils.degToRad(layout.fov / 2));
}

describe('belt pathAt', () => {
  it('places s = 0 at the near-centre seat facing +x with outward normal +z', () => {
    const p = pathAt(0);
    assert.ok(Math.abs(p.x) < 1e-9);
    assert.ok(Math.abs(p.z - BELT_R) < 1e-9);
    assert.ok(Math.abs(p.nx) < 1e-9);
    assert.ok(Math.abs(p.nz - 1) < 1e-9);
    assert.ok(Math.abs(p.yaw) < 1e-9);
  });

  it('wraps seamlessly around the oval perimeter for negative and >PERIMETER arc lengths', () => {
    for (const s of [0, 1.5, BELT_HALF + 2, PERIMETER / 2, PERIMETER - 0.5]) {
      const a = pathAt(s);
      const b = pathAt(s + PERIMETER);
      const c = pathAt(s - PERIMETER);
      assert.ok(Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.z - b.z) < 1e-9);
      assert.ok(Math.abs(a.x - c.x) < 1e-9 && Math.abs(a.z - c.z) < 1e-9);
      assert.ok(Math.abs(Math.hypot(a.nx, a.nz) - 1) < 1e-9);
    }
  });
});

describe('domeHeight', () => {
  it('peaks at the centre and drops to rim height at the superellipse boundary', () => {
    const peak = domeHeight(0, 0);
    const rim = DOME_Y - TRAY_FLOOR + 0.02;
    assert.ok(Math.abs(peak - (rim + DOME_RISE)) < 1e-9);
    assert.ok(Math.abs(domeHeight(DOME_RX, 0) - rim) < 1e-9);
    assert.ok(Math.abs(domeHeight(0, DOME_RZ) - rim) < 1e-9);
    assert.ok(domeHeight(DOME_RX * 0.5, DOME_RZ * 0.5) > rim);
    assert.ok(domeHeight(DOME_RX * 0.5, DOME_RZ * 0.5) < peak);
  });
});

describe('camera layout', () => {
  it('uses desktop unstacked landing only when wide and landscape', () => {
    assert.equal(portraitLandingBlend(1.6, 1280, 800), null);
    assert.equal(portraitLandingBlend(0.6, 390, 844), 1);
    assert.equal(portraitLandingBlend(0.6, 375, 568), 0);
  });

  it('switches to 0.8 plate scale on narrow portrait screens when seated', () => {
    const desktop = computeLayout(false, 16 / 9, 1440, 810);
    const portrait = computeLayout(false, 9 / 16, 390, 693);
    assert.equal(desktop.plateScale, 1);
    assert.equal(portrait.plateScale, 0.8);
    assert.equal(portrait.restYaw, 0);
  });

  it('skips reading viewport height on idle frames and backs seated cameras out until the platter clears the dock', () => {
    const layout = computeLayout(false, 16 / 9, 1280, 720);
    let heightReads = 0;
    const idleDist = computeLayoutDistance(layout, true, 16 / 9, () => {
      heightReads += 1;
      return 720;
    }, 6.8, 2.0);
    assert.equal(heightReads, 0);
    assert.ok(idleDist >= layout.dist);

    const viewportHeight = 500;
    const plateFront = 6.8;
    const dockLimit = -1 + (2 * DOCK_PX) / viewportHeight;
    assert.ok(projectPlatterFrontY(layout, plateFront, layout.dist) < dockLimit, 'fixture must start occluded by dock');

    const pushed = frameDistance(layout, false, 16 / 9, viewportHeight, plateFront, 1.5, layout.dist);
    assert.ok(pushed > layout.dist, 'camera must pull back past starting distance');
    assert.ok(projectPlatterFrontY(layout, plateFront, pushed) >= dockLimit, 'pulled-back camera must clear the dock');

    // Extreme narrow viewport: must stay at least 1 m inside the front wall and ceiling.
    const clamped = computeLayoutDistance(layout, false, 0.25, 1000, 6.8, 2.0);
    assert.ok(layout.target.z + Math.cos(layout.pitch) * clamped <= FRONT_Z - 1 + 1e-6);
    assert.ok(layout.target.y + Math.sin(layout.pitch) * clamped <= CEILING_Y - 1 + 1e-6);
  });

  it('measures rotated geometry plan extents accurately', () => {
    const box = new THREE.BoxGeometry(4, 1, 2);
    const axis = geometryFootprint(box, 0);
    assert.ok(Math.abs(axis.maxX - 2) < 1e-6 && Math.abs(axis.maxZ - 1) < 1e-6);
    const turned = geometryFootprint(box, Math.PI / 2);
    assert.ok(Math.abs(turned.maxX - 1) < 1e-6 && Math.abs(turned.maxZ - 2) < 1e-6);
    box.dispose();
  });
});
