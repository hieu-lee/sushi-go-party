/**
 * Face-down card: a dish packed away by a takeout box. It is the takeout box's pink bento, closed under a frosted
 * lid and sealed with a wide kraft paper sleeve that wears a sleepy face. Nothing inside shows, so every face-down
 * card builds this one model whatever dish it was.
 */
import * as THREE from 'three';
import { std } from '../food-core';
import type { Recipe } from '../food-core';
import { LID_PLAN, bentoLid, bentoTray } from './takeout-box';
import type { LidRow, LidShape } from './takeout-box';

const LID_TOP = 0.34;
/** Half width of the paper sleeve. It stays on the flat front, top and back of the lid (|x| < LID_PLAN.a - LID_PLAN.r). */
const SLEEVE_HALF = 0.19;
/** Gap under the sleeve, so it never fights the lid surface, and the paper thickness above that. */
const SLEEVE_LIFT = 0.0008;
const SLEEVE_THICK = 0.0025;

const MAT = {
  lid: () => std('flipped-lid', '#f3eee6', 0.42),
  kraft: () => std('flipped-kraft', '#c99d6c', 0.86),
} as const;

/** One cross-section point of the sleeve in the (z, y) plane with its outward normal. */
interface SleeveRow {
  readonly z: number;
  readonly y: number;
  readonly nz: number;
  readonly ny: number;
}

const frontRow = (p: LidRow): SleeveRow => ({ z: LID_PLAN.b + p.o, y: p.y, nz: p.no, ny: p.ny });
const backRow = (p: LidRow): SleeveRow => ({ z: -(LID_PLAN.b + p.o), y: p.y, nz: -p.no, ny: p.ny });

/**
 * Paper sleeve from the front wall foot, over the crown and the top, down to the back wall foot. Only its outer face,
 * its two side edges and its two ends are built; the underside lies against the lid.
 */
function sleeve(shape: LidShape): THREE.BufferGeometry {
  const rows = [...shape.upper.map(frontRow), ...[...shape.upper].reverse().map(backRow)];
  const pos: number[] = [];
  const nor: number[] = [];
  const index: number[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, n: THREE.Vector3): void => {
    const base = pos.length / 3;
    for (const p of [a, b, c, d]) {
      pos.push(p.x, p.y, p.z);
      nor.push(n.x, n.y, n.z);
    }
    const facing = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(d, a)).dot(n);
    index.push(...(facing >= 0 ? [base, base + 1, base + 3, base + 3, base + 1, base + 2] : [base, base + 3, base + 1, base + 1, base + 3, base + 2]));
  };
  const at = (row: SleeveRow, x: number, lift: number): THREE.Vector3 => new THREE.Vector3(x, row.y + row.ny * lift, row.z + row.nz * lift);
  const outer = SLEEVE_LIFT + SLEEVE_THICK;
  // Outer face: per-row normals, shared between the two edge columns.
  const first = pos.length / 3;
  rows.forEach((row) => {
    for (const x of [-SLEEVE_HALF, SLEEVE_HALF]) {
      const p = at(row, x, outer);
      pos.push(p.x, p.y, p.z);
      nor.push(0, row.ny, row.nz);
    }
  });
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = first + 2 * i;
    const row = rows[i];
    const next = rows[i + 1];
    if (!row || !next) continue;
    // Keep the winding that faces out of the lid.
    const p0 = at(row, -SLEEVE_HALF, outer), p1 = at(row, SLEEVE_HALF, outer), p2 = at(next, -SLEEVE_HALF, outer);
    const facing = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p2, p0)).dot(new THREE.Vector3(0, row.ny, row.nz));
    index.push(...(facing >= 0 ? [a, a + 1, a + 2, a + 2, a + 1, a + 3] : [a, a + 2, a + 1, a + 1, a + 2, a + 3]));
  }
  // Side edges, one quad per row segment and side.
  for (let i = 0; i + 1 < rows.length; i++) {
    const row = rows[i];
    const next = rows[i + 1];
    if (!row || !next) continue;
    for (const side of [-1, 1]) {
      const x = side * SLEEVE_HALF;
      quad(at(row, x, SLEEVE_LIFT), at(next, x, SLEEVE_LIFT), at(next, x, outer), at(row, x, outer), new THREE.Vector3(side, 0, 0));
    }
  }
  // Ends at the two wall feet, facing down along the wall.
  for (const [row, toward] of [[rows[0], rows[1]], [rows[rows.length - 1], rows[rows.length - 2]]] as const) {
    if (!row || !toward) continue;
    const n = new THREE.Vector3(0, row.y - toward.y, row.z - toward.z).normalize();
    quad(at(row, -SLEEVE_HALF, SLEEVE_LIFT), at(row, SLEEVE_HALF, SLEEVE_LIFT), at(row, SLEEVE_HALF, outer), at(row, -SLEEVE_HALF, outer), n);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(index);
  return g;
}

export const flipped: Recipe = (b) => {
  bentoTray(b);
  const shape = bentoLid(b, LID_TOP, MAT.lid());
  b.add(sleeve(shape), MAT.kraft());
  // The sleepy face sits on the sleeve where it covers the front wall, a straight line through its first two rows.
  const [foot, next] = shape.upper;
  if (!foot || !next) return;
  const y = 0.245;
  const t = (y - foot.y) / (next.y - foot.y);
  const z = LID_PLAN.b + foot.o + (next.o - foot.o) * t + foot.no * (SLEEVE_LIFT + SLEEVE_THICK);
  b.face({ at: [0, y, z], normal: [0, foot.ny, foot.no], size: 0.13, expr: 'sleepy', blush: true });
};
