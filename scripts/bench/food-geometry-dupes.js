// Food template geometry audit. In a page on the dev server: `(await import('/scripts/bench/food-geometry-dupes.js')).default()`.
// Builds every food template (each catalog key and variant at 'high' and 'low', plus each seat-buddy avatar 'high' bare)
// and reports total vertex/index bytes, how many of them are byte-identical copies of another template's geometry, and
// how long the builds took. `root` points at another copy of src/client to measure a baseline the same way.
const VARIANTS = { nigiri: [1, 2, 3], 'maki-roll': [1, 2, 3], uramaki: [3, 4, 5], onigiri: [0, 1, 2, 3], fruit: [0, 1, 2, 3, 4, 5] };
const hash = (a) => {
  const u = new Uint32Array(a.buffer, a.byteOffset, a.byteLength >> 2);
  let h = 0x811c9dc5 ^ u.length;
  for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i], 0x01000193);
  return h >>> 0;
};
const same = (a, b) => a.constructor === b.constructor && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

export default async function foodGeometryDupes({ root = '/src/client' } = {}) {
  const { createFood, FOOD_KEYS } = await import(/* @vite-ignore */ `${root}/food.ts`);
  const { AVATAR_LOOKS } = await import(/* @vite-ignore */ `${root}/avatars.ts`);
  const specs = [];
  for (const key of FOOD_KEYS) for (const v of VARIANTS[key] ?? [undefined]) for (const detail of ['high', 'low']) specs.push([key, v, { detail }]);
  for (const a of Object.values(AVATAR_LOOKS)) specs.push([a.type, a.variant, { detail: 'high', bare: true }]);
  const geometries = new Set();
  const t0 = performance.now();
  for (const [key, variant, options] of specs) {
    const copy = createFood(key, variant, options);
    copy.traverse((o) => { if (o.isInstancedMesh) o.dispose(); else if (o.geometry) geometries.add(o.geometry); });
  }
  const buildMs = performance.now() - t0;
  const bytesOf = (g) => Object.values(g.attributes).reduce((t, a) => t + a.array.byteLength, g.index?.array.byteLength ?? 0);
  const byKey = new Map();
  let total = 0, duplicate = 0, copies = 0;
  for (const g of geometries) {
    const bytes = bytesOf(g);
    total += bytes;
    const parts = Object.entries(g.attributes).sort(([x], [y]) => (x < y ? -1 : 1));
    const key = parts.map(([n, a]) => `${n}/${a.itemSize}/${hash(a.array)}`).join('|') + (g.index ? `|i/${hash(g.index.array)}` : '');
    const hit = byKey.get(key);
    if (hit && parts.every(([n, a]) => same(a.array, hit.attributes[n].array)) && (!g.index || same(g.index.array, hit.index.array))) { duplicate += bytes; copies++; }
    else byKey.set(key, g);
  }
  return { templates: specs.length, geometries: geometries.size, totalMB: +(total / 1e6).toFixed(2), duplicateCopies: copies, duplicateMB: +(duplicate / 1e6).toFixed(2), buildMs: Math.round(buildMs) };
}
