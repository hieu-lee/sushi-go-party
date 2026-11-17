// Rerun: pnpm exec tsx evidence/restaurant/plateau-proof.ts
// Proof 1: every dish footprint on each body-form platter rests on the flat glazed plateau (no vertex above it).
// Proof 2: every sculpted mesh is one connected piece, closed and consistently wound (front faces outward, no
// inverted triangles), so FrontSide glaze materials show no holes and nothing floats detached.
import { RestaurantKit, HERO_PLATEAU } from '../../src/client/restaurant.ts';
const kit = new RestaurantKit();
type Rect = { x0: number; x1: number; z0: number; z1: number };
const check = (label: string, g: { getAttribute(n: string): { count: number; getX(i: number): number; getY(i: number): number; getZ(i: number): number } }, rects: Rect[], top: number) => {
  const p = g.getAttribute('position');
  let worst = -Infinity, hits = 0, under = 0;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (!rects.some((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1)) continue;
    hits++;
    if (y > top - 0.004) under++;
    worst = Math.max(worst, y - top);
  }
  return { label, vertsInFootprints: hits, topVerts: under, maxAbovePlateau: +worst.toFixed(5), ok: worst <= 0.0005 };
};
const grid = (cols: number, rows: number, dx: number, dz: number, hx: number, hz: number): Rect[] => {
  const out: Rect[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = (c - (cols - 1) / 2) * dx, z = (r - (rows - 1) / 2) * dz;
    out.push({ x0: x - hx, x1: x + hx, z0: z - hz, z1: z + hz });
  }
  return out;
};
const results = [];
// Own plate: slots 0.56 x 0.6, dish scale 0.525 -> largest footprint half extents 0.30 x 0.27.
for (const [cols, rows] of [[5, 1], [5, 2], [4, 1], [4, 2], [4, 3], [6, 1], [5, 3]]) {
  const g = kit.ownPlatter({ width: cols * 0.56 + 0.3, depth: rows * 0.6 + 0.2 });
  results.push(check(`own ${cols}x${rows}`, g, grid(cols, rows, 0.56, 0.6, 0.3, 0.27), 0.07));
}
// Opponent plate: 8 columns 0.43 apart, rows 0.48, dish scale 0.42 -> half extents 0.24 x 0.21.
results.push(check('seat 8x2', kit.seatPlatter(), grid(8, 2, 0.43, 0.48, 0.24, 0.21), 0.07));
// Hero composition footprints (scale 0.62) in figure space.
const hero: Rect[] = [[-0.66, -0.24, 0.30, 0.2], [0.04, -0.24, 0.25, 0.16], [0.64, -0.24, 0.31, 0.15], [-0.38, 0.24, 0.31, 0.3], [0.34, 0.24, 0.29, 0.17], [-0.86, 0.33, 0.12, 0.12], [0.82, 0.3, 0.12, 0.12]]
  .map(([x, z, hx, hz]) => ({ x0: x - hx, x1: x + hx, z0: z - hz, z1: z + hz }));
results.push(check('hero', kit.heroFigure(), hero, HERO_PLATEAU));
type Geo = { getAttribute(n: string): { count: number; getX(i: number): number; getY(i: number): number; getZ(i: number): number }; index: { count: number; getX(i: number): number } | null };
const integrity = (label: string, g: Geo) => {
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), index = g.index;
  if (!index) throw new Error(`${label}: expected indexed geometry`);
  const directed = new Map<string, number>();
  let folded = 0, inverted = 0;
  for (let t = 0; t < index.count; t += 3) {
    const v = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
    for (let e = 0; e < 3; e++) {
      const key = `${v[e]}>${v[(e + 1) % 3]}`;
      directed.set(key, (directed.get(key) ?? 0) + 1);
    }
    const [a, b, c] = v as [number, number, number];
    const ux = p.getX(b) - p.getX(a), uy = p.getY(b) - p.getY(a), uz = p.getZ(b) - p.getZ(a);
    const vx = p.getX(c) - p.getX(a), vy = p.getY(c) - p.getY(a), vz = p.getZ(c) - p.getZ(a);
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    const dot = fx * (n.getX(a) + n.getX(b) + n.getX(c)) + fy * (n.getY(a) + n.getY(b) + n.getY(c)) + fz * (n.getZ(a) + n.getZ(b) + n.getZ(c));
    if (dot < 0) folded++;
    const each = [a, b, c].every((k) => fx * n.getX(k) + fy * n.getY(k) + fz * n.getZ(k) < 0);
    if (each) inverted++;
  }
  // Connected components over shared vertices (a detached piece would float).
  const parent = Array.from({ length: p.count }, (_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i] ?? i)));
  for (let t = 0; t < index.count; t += 3) {
    const r = find(index.getX(t));
    parent[find(index.getX(t + 1))] = r;
    parent[find(index.getX(t + 2))] = r;
  }
  const roots = new Set<number>();
  for (let t = 0; t < index.count; t++) roots.add(find(index.getX(t)));
  let sameDirection = 0, open = 0;
  for (const [key, count] of directed) {
    if (count > 1) sameDirection += count - 1;
    const [x, y] = key.split('>');
    if (!directed.has(`${y}>${x}`)) open++;
  }
  // `invertedTriangles` face away from all three vertex normals (a real flip). `creaseTriangles` only disagree with
  // the summed normal, which happens in tight concave creases where vertex normals diverge.
  return { label, triangles: index.count / 3, components: roots.size, sameDirectionEdges: sameDirection, openEdges: open, invertedTriangles: inverted, creaseTriangles: folded, ok: roots.size === 1 && sameDirection === 0 && open === 0 && inverted === 0 };
};
const meshes = [
  integrity('own master', kit.ownPlatter({ width: 3.1, depth: 0.8 })),
  integrity('own 4x3 (nine-slice)', kit.ownPlatter({ width: 2.54, depth: 2.0 })),
  integrity('seat', kit.seatPlatter()),
  integrity('hero', kit.heroFigure()),
  integrity('chopstick rest', kit.figureRest()),
];
console.log(JSON.stringify({ plateau: results, meshes }, null, 1));
process.exitCode = results.every((r) => r.ok) && meshes.every((m) => m.ok) ? 0 : 1;
