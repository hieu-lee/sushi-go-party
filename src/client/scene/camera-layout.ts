/**
 * Pure camera framing, viewport layout, and landing-hero projection math for the 3D sushi table.
 */
import * as THREE from 'three';
import { DOCK_PX, MAT_TOP } from './constants';
import { BELT_R, BELT_W, CEILING_Y, COUNTER_OUTER, COUNTER_Y, FRONT_Z, PLATTER_WELL_Y } from './restaurant';
import type { LandingOverlay, Layout } from './types';

export function portraitLandingBlend(aspect: number, width: number, height: number): number | null {
  if (aspect > 0.9 && width > 700) return null;
  return THREE.MathUtils.smoothstep(height, 568, 800);
}

export function computeLayout(idle: boolean, aspectIn: number, width: number, height: number): Layout {
  const aspect = aspectIn || 1.6;
  const portrait = aspect <= 0.9;
  const nearZ = BELT_R; // own tray centre line
  const counterZ = BELT_R + BELT_W / 2 + 0.14;
  if (idle) {
    const blend = portraitLandingBlend(aspect, width, height);
    const stacked = blend !== null;
    const compactness = 1 - (blend ?? 1);
    const fov = stacked ? 60 : 50;
    const halfWidth = stacked ? 1.7 : 2.6;
    // Frame the serving counter above the form and below the headline.
    const target = stacked
      ? new THREE.Vector3(0, -0.2 * compactness, BELT_R + COUNTER_OUTER + 0.1 + 0.26 * compactness)
      : new THREE.Vector3(0, 0.75, counterZ + 0.55);
    const framingWidth = THREE.MathUtils.lerp(390, 320, compactness);
    const dist = stacked
      ? Math.max(4.2, (halfWidth * height) / (framingWidth * Math.tan(THREE.MathUtils.degToRad(fov / 2))))
      : 4.6;
    return {
      target,
      pitch: stacked ? 0.72 : 0.3,
      fov,
      dist,
      halfWidth,
      plateAt: new THREE.Vector3(-2.2, 0, counterZ + 1.0),
      plateYaw: 0.1,
      plateCols: 6,
      plateScale: 1,
      restAt: new THREE.Vector3(2.4, 0, counterZ + 1.1),
      restYaw: 0.25,
    };
  }
  if (portrait) {
    return {
      target: new THREE.Vector3(0, 0.25, nearZ + 0.9),
      pitch: 0.48,
      fov: 60,
      dist: 4.6,
      halfWidth: 1.72,
      // Five slim columns at 0.8 scale fit the platter and the dessert column without a fourth row.
      plateAt: new THREE.Vector3(0.22, 0, counterZ + 0.72),
      plateYaw: 0,
      plateCols: 5,
      plateScale: 0.8,
      restAt: new THREE.Vector3(0.55, 0, counterZ + 1.6),
      restYaw: 0,
    };
  }
  return {
    target: new THREE.Vector3(0, 0.4, nearZ + 0.9),
    pitch: 0.4,
    fov: 54,
    dist: 4.3,
    halfWidth: 2.9,
    plateAt: new THREE.Vector3(0, 0, counterZ + 0.62),
    plateYaw: 0.06,
    plateCols: 5,
    plateScale: 1,
    restAt: new THREE.Vector3(1.75, 0, counterZ + 0.8),
    restYaw: 0.25,
  };
}

/**
 * Seated: pull the camera back (same aim and pitch) until the front of the own platter clears the bottom dock, so a
 * third row of dishes is never hidden under the seat bar. Returns `dist` unchanged when idle or when it already fits.
 */
export function frameDistance(
  layout: Layout,
  idle: boolean,
  aspectIn: number,
  viewportHeight: number | (() => number),
  plateFront: number,
  plateRight: number,
  dist: number,
): number {
  // (Also while the platter waits for the hero to fade: the camera settles once, not twice.)
  if (idle) return dist;
  const h = typeof viewportHeight === 'function' ? viewportHeight() : viewportHeight;
  const limit = -1 + (2 * DOCK_PX) / h;
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(layout.fov / 2));
  const nearY = MAT_TOP + PLATTER_WELL_Y;
  const nearZ = plateFront - 0.12;
  const sinPitch = Math.sin(layout.pitch);
  const cosPitch = Math.cos(layout.pitch);
  const ndcY = (d: number): number => {
    const cy = layout.target.y + sinPitch * d;
    const cz = layout.target.z + cosPitch * d;
    // Camera basis for a pitch-only look at the target: forward f = -(0, sin, cos), up u = (0, cos, -sin).
    const dy = nearY - cy;
    const dz = nearZ - cz;
    const forward = -(dy * sinPitch + dz * cosPitch);
    const up = dy * cosPitch - dz * sinPitch;
    return forward > 0 ? up / forward / tanHalf : -Infinity;
  };
  // Keep the platter's right edge in the portrait frame.
  const aspect = aspectIn || 1;
  const ndcX = (d: number): number => {
    const cy = layout.target.y + sinPitch * d;
    const cz = layout.target.z + cosPitch * d;
    const dy = nearY - cy;
    const dz = plateFront - cz;
    const forward = -(dy * sinPitch + dz * cosPitch);
    return forward > 0 ? (plateRight - layout.target.x) / forward / (tanHalf * aspect) : Infinity;
  };
  let d = dist;
  for (let i = 0; i < 24 && (ndcY(d) < limit || ndcX(d) > 0.97); i++) d *= 1.03;
  return d;
}

export function computeLayoutDistance(
  layout: Layout,
  idle: boolean,
  aspectIn: number,
  viewportHeight: number | (() => number),
  plateFront: number,
  plateRight: number,
): number {
  const aspect = aspectIn || 1.6;
  const half = THREE.MathUtils.degToRad(layout.fov / 2);
  const fitDist = layout.halfWidth / (Math.tan(half) * aspect);
  // On a very narrow, tall window the fit would back the camera out through the wall behind the guests or up through
  // the ceiling: it stops a metre inside both (the own tray may then be cropped at the sides). Home and seat framings
  // both stay inside the room, so the glide between them does too.
  const inside = Math.min(
    (FRONT_Z - 1 - layout.target.z) / Math.cos(layout.pitch),
    (CEILING_Y - 1 - layout.target.y) / Math.sin(layout.pitch),
  );
  return Math.min(
    frameDistance(layout, idle, aspect, viewportHeight, plateFront, plateRight, Math.max(layout.dist, fitDist)),
    inside,
  );
}

/** Exact plan extents of a geometry rotated by `yaw`, centre-relative. */
export function geometryFootprint(
  geometry: THREE.BufferGeometry,
  yaw: number,
): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const f = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  const p = geometry.getAttribute('position');
  const c = Math.cos(yaw);
  const sn = Math.sin(yaw);
  for (let i = 0; p && i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const wx = c * x + sn * z;
    f.minX = Math.min(f.minX, wx);
    f.maxX = Math.max(f.maxX, wx);
    const wz = -sn * x + c * z;
    f.minZ = Math.min(f.minZ, wz);
    f.maxZ = Math.max(f.maxZ, wz);
  }
  return f;
}

interface LandingFitInput {
  overlay: LandingOverlay;
  containerRect: { width: number; height: number; x: number; y: number };
  layout: Layout;
  dist: number;
  aspect: number;
  near: number;
  far: number;
  heroBounds: Readonly<THREE.Box3>;
  heroScale: number;
  heroPosition: Readonly<THREE.Vector3>;
}

/** Projects the idle hero platter into screen space and computes the view-offset framing around the DOM landing overlay. */
export function computeLandingFit(
  input: LandingFitInput,
  outTarget: THREE.Vector3,
): boolean {
  outTarget.set(0, 0, 1);
  const { width, height, x, y } = input.containerRect;
  if (width === 0 || height === 0) return true;
  const overlay = input.overlay;
  // Allow room around the platter for the resting camera's pointer parallax.
  const margin = 10 + 0.016 * Math.min(width, height);
  const top = overlay.top - y + margin;
  const above = { right: width - margin, bottom: overlay.formTop - y - margin };
  const beside = { right: overlay.formLeft - x - margin, bottom: height - margin };

  const L = input.layout;
  const camera = new THREE.PerspectiveCamera(L.fov, input.aspect, input.near, input.far);
  camera.position.copy(L.target).add(new THREE.Vector3(0, Math.sin(L.pitch) * input.dist, Math.cos(L.pitch) * input.dist));
  camera.lookAt(L.target);
  camera.updateMatrixWorld();
  const projected = new THREE.Box2();
  const point = new THREE.Vector3();
  const pixel = new THREE.Vector2();
  const { min, max } = input.heroBounds;
  for (const bx of [min.x, max.x]) {
    for (const by of [min.y, max.y]) {
      for (const bz of [min.z, max.z]) {
        point.set(bx, by, bz).multiplyScalar(input.heroScale);
        point.x += input.heroPosition.x;
        point.y += COUNTER_Y;
        point.z += input.heroPosition.z;
        point.project(camera);
        projected.expandByPoint(pixel.set(((1 + point.x) * width) / 2, ((1 - point.y) * height) / 2));
      }
    }
  }
  const size = projected.getSize(new THREE.Vector2());
  const center = projected.getCenter(new THREE.Vector2());
  const zoomAbove = Math.min((above.right - margin) / size.x, (above.bottom - top) / size.y);
  const zoomBeside = Math.min((beside.right - margin) / size.x, (beside.bottom - top) / size.y);
  const available = zoomAbove >= zoomBeside ? above : beside;
  const zoom = Math.min(1, Math.max(zoomAbove, zoomBeside));
  if (zoom < 0.25) return false;
  const halfWidth = (size.x * zoom) / 2;
  const halfHeight = (size.y * zoom) / 2;
  const centerX = THREE.MathUtils.clamp(center.x, margin + halfWidth, available.right - halfWidth);
  const centerY = THREE.MathUtils.clamp(center.y, top + halfHeight, available.bottom - halfHeight);
  outTarget.set((center.x - centerX / zoom) / width, (center.y - centerY / zoom) / height, zoom);
  return true;
}
