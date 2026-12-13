import * as THREE from 'three';
import { TessellateModifier } from 'three/examples/jsm/modifiers/TessellateModifier.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { smoothstep, type Point2 } from './core';

type Ink = (x: number, y: number) => THREE.Color;

export interface Decal {
  readonly shape: THREE.Shape;
  readonly lift: number;
  readonly color: Ink | THREE.Color;
}

/** Split the flat shape finely enough to follow the face, then project and lift it along the surface normal. */
export function projectDecal(
  spec: Decal,
  detail: { decalEdge: number; decalCurve: number },
  project: (x: number, y: number, point: THREE.Vector3, normal: THREE.Vector3) => void,
  corners: 'shared' | 'split',
): THREE.BufferGeometry {
  const flat = new THREE.ShapeGeometry(spec.shape, detail.decalCurve);
  let fine: THREE.BufferGeometry = new TessellateModifier(detail.decalEdge, 6).modify(flat);
  flat.dispose();
  fine.deleteAttribute('uv');
  if (corners === 'shared') {
    // Expensive ray projections only need to run once per shared corner.
    fine.deleteAttribute('normal');
    const split = fine;
    fine = mergeVertices(split, 1e-7);
    split.dispose();
  }
  const pos = fine.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const normals = new Float32Array(pos.count * 3);
  const point = new THREE.Vector3(), normal = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i);
    const ink = typeof spec.color === 'function' ? spec.color(x, y) : spec.color;
    ink.toArray(colors, i * 3);
    project(x, y, point, normal);
    point.addScaledVector(normal, spec.lift);
    pos.setXYZ(i, point.x, point.y, point.z);
    normal.toArray(normals, i * 3);
  }
  fine.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  fine.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return fine;
}

export function vertical(topHex: string, bottomHex: string, top: number, bottom: number): Ink {
  const a = new THREE.Color(topHex), b = new THREE.Color(bottomHex), c = new THREE.Color();
  return (_x, y) => c.copy(b).lerp(a, smoothstep(bottom, top, y));
}

/** Brush stroke along a polyline, full width in the middle and tapering toward both ends. */
export function taperedStroke(points: readonly Point2[], width: number, minimum: number, exponent: number): THREE.Shape {
  const left: THREE.Vector2[] = [], right: THREE.Vector2[] = [];
  points.forEach(([x, y], i) => {
    const prev = points[Math.max(0, i - 1)] ?? [x, y];
    const next = points[Math.min(points.length - 1, i + 1)] ?? [x, y];
    const t = new THREE.Vector2(next[0] - prev[0], next[1] - prev[1]).normalize();
    const half = (width / 2) * Math.pow(Math.max(minimum, Math.sin((Math.PI * i) / (points.length - 1))), exponent);
    left.push(new THREE.Vector2(x - t.y * half, y + t.x * half));
    right.push(new THREE.Vector2(x + t.y * half, y - t.x * half));
  });
  return new THREE.Shape([...left, ...right.reverse()]);
}
