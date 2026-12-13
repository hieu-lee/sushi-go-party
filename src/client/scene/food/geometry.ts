import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Point2 } from './core';

export const merge = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('Food pieces with mismatched attributes cannot merge');
  return merged;
};

export const sgnPow = (v: number, e: number): number => Math.sign(v) * Math.pow(Math.abs(v), e);

/** Index a (rows + 1) x (cols + 1) vertex grid; rows advance so that (row step x column step) faces outward. */
export function gridIndex(rows: number, cols: number): number[] {
  const index: number[] = [];
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const a = i * (cols + 1) + j;
      const up = a + cols + 1;
      index.push(a, up, a + 1, up, up + 1, a + 1);
    }
  }
  return index;
}

/**
 * Closed grid surface: the duplicated seam column shares one averaged normal, and the first and last rows (which
 * collapse to a point) take the given pole normals.
 */
export function gridGeometry(rows: number, cols: number, position: Float32Array, uv: Float32Array | null, firstPole: THREE.Vector3, lastPole: THREE.Vector3): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  if (uv) geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(gridIndex(rows, cols));
  geometry.computeVertexNormals();
  const normal = geometry.getAttribute('normal');
  const n = new THREE.Vector3(), m = new THREE.Vector3();
  for (let i = 0; i <= rows; i++) {
    const a = i * (cols + 1);
    const b = a + cols;
    if (i === 0 || i === rows) {
      const pole = i === 0 ? firstPole : lastPole;
      for (let j = 0; j <= cols; j++) normal.setXYZ(a + j, pole.x, pole.y, pole.z);
      continue;
    }
    n.fromBufferAttribute(normal, a).add(m.fromBufferAttribute(normal, b)).normalize();
    normal.setXYZ(a, n.x, n.y, n.z);
    normal.setXYZ(b, n.x, n.y, n.z);
  }
  return geometry;
}

/** 2D convex hull (monotone chain), counter-clockwise. */
export function convexHull(points: readonly THREE.Vector2[]): THREE.Vector2[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: readonly THREE.Vector2[]): THREE.Vector2[] => {
    const out: THREE.Vector2[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2] ?? p, out[out.length - 1] ?? p, p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

/** Keep the part of a polygon at or above y = minY, preserving winding; the cut edge lies on the line. */
export function clipAbove(polygon: readonly THREE.Vector2[], minY: number): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length] ?? a;
    if (a.y >= minY) out.push(a);
    if (a.y >= minY !== b.y >= minY) out.push(new THREE.Vector2(a.x + ((b.x - a.x) * (minY - a.y)) / (b.y - a.y), minY));
  });
  return out;
}

/** The same curved wall drives both the vessel mesh and its decorations. Sample it on first use. */
export function vesselWall(profile: readonly Point2[], samples: number) {
  const wallCurve = () => new THREE.CatmullRomCurve3(profile.map(([r, y]) => new THREE.Vector3(r, y, 0)), false, 'centripetal');
  let heights: Float64Array, radii: Float64Array;
  function wallRadius(y: number): number {
    if (!heights) {
      const points = wallCurve().getPoints(samples);
      heights = Float64Array.from(points, (p) => p.y);
      radii = Float64Array.from(points, (p) => p.x);
    }
    let lo = 0, hi = samples;
    if (y <= heights[lo]) return radii[lo];
    if (y >= heights[hi]) return radii[hi];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (heights[mid] <= y) lo = mid;
      else hi = mid;
    }
    return THREE.MathUtils.lerp(radii[lo], radii[hi], (y - heights[lo]) / (heights[hi] - heights[lo]));
  }
  return { wallCurve, wallRadius };
}

/** Spline through (radius, height) points, resampled evenly along its length and kept on or above y = 0. */
export function smoothProfile(points: readonly Point2[], samples: number): THREE.Vector2[] {
  return new THREE.SplineCurve(points.map(([r, y]) => new THREE.Vector2(r, y)))
    .getSpacedPoints(samples)
    .map((p) => new THREE.Vector2(Math.max(0, p.x), Math.max(0, p.y)));
}

export function plateProfile(underside: readonly Point2[], rim: readonly Point2[], floor: number, samples: number): THREE.Vector2[] {
  return [
    ...underside.map(([r, y]) => new THREE.Vector2(r, y)),
    ...smoothProfile(rim, samples).slice(1),
    new THREE.Vector2(0.14, floor), new THREE.Vector2(0, floor),
  ];
}

export const seeded = (seed: number): (() => number) => {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
};
