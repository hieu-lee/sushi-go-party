// Stage a deterministic table for close inspection and screenshots (the real SushiScene, public API only).
// Run in a task-owned dev-server page sized to the viewport you want:
//   await (await import('/evidence/scene-animation/stage.js')).default({ seats: 2, rows: 3, kept: 3, select: 'h3' })
// Leaves the scene running so it can be screenshotted; call window.stageScene.dispose() afterwards.
const DISHES = [
  ['nigiri', 2], ['miso-soup'], ['maki-roll', 2], ['green-tea-ice-cream'], ['tempura'], ['uramaki', 4], ['sashimi'], ['dumpling'], ['tofu'], ['onigiri', 1], ['eel'], ['temaki'],
];

export default async function stage({ seats = 2, rows = 1, kept = 0, oppKept = 2, hand = 8, select = null, reduced = true, open = true, wasabi = true } = {}) {
  window.stageScene?.dispose();
  const { SushiScene } = await import('/src/client/scene.ts');
  // /healthz is a bare document: give it the app's viewport so phone emulation lays out at device width.
  if (!document.querySelector('meta[name=viewport]')) document.head.insertAdjacentHTML('beforeend', '<meta name="viewport" content="width=device-width, initial-scale=1">');
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;inset:0';
  document.body.replaceChildren(container);
  const originalMedia = window.matchMedia;
  window.matchMedia = (q) => q === '(prefers-reduced-motion: reduce)' ? { matches: reduced, addEventListener() {}, removeEventListener() {} } : originalMedia.call(window, q);
  let scene;
  try { scene = new SushiScene(container, () => {}); } finally { window.matchMedia = originalMedia; }
  window.stageScene = scene;
  // As #stage canvas in style.css: the drawing buffer is device pixels, the element fills the viewport.
  const canvas = container.querySelector('canvas');
  if (canvas) canvas.style.cssText = 'width:100%;height:100%;display:block';
  // Flat dishes for 1, 2 or 3 rows on the own platter (a nigiri stacked on its wasabi shares the wasabi's slot).
  const count = [4, 8, 11][Math.min(3, Math.max(1, rows)) - 1];
  const played = wasabi ? [{ id: 'w', type: 'wasabi' }, { id: 'nw', type: 'nigiri', variant: 2, onWasabi: 'w' }] : [];
  for (let i = 0; played.length - (wasabi ? 1 : 0) < count; i++) played.push({ id: `p${i}`, type: DISHES[i % DISHES.length][0], variant: DISHES[i % DISHES.length][1] });
  const desserts = Array.from({ length: kept }, (_, i) => ({ id: `k${i}`, type: ['pudding', 'green-tea-ice-cream', 'fruit'][i % 3], variant: i % 3 === 2 ? 3 : undefined }));
  const others = (i) => Array.from({ length: 3 + (i % 3) }, (_, k) => ({ id: `o${i}-${k}`, type: DISHES[(k + i) % DISHES.length][0], variant: DISHES[(k + i) % DISHES.length][1] }));
  const players = Array.from({ length: seats }, (_, i) => ({
    id: `p${i}`, name: i === 0 ? 'Me' : `Guest ${i}`, played: i === 0 ? played : others(i),
    desserts: i === 0 ? desserts : Array.from({ length: oppKept }, (_, k) => ({ id: `ok${i}-${k}`, type: 'pudding' })),
  }));
  scene.setPlates(players, 'p0');
  scene.setHand(Array.from({ length: hand }, (_, i) => ({ id: `h${i}`, type: DISHES[(i + 3) % DISHES.length][0], variant: DISHES[(i + 3) % DISHES.length][1] })));
  scene.setCovered(!open);
  scene.setEnabled(open);
  const wait = async (p, ms = 60000) => { const t = performance.now() + ms; while (!p() && performance.now() < t) await new Promise((r) => setTimeout(r, 50)); };
  await wait(() => scene.steps.length === 0 && !scene.moving && !scene.pendingPlates);
  if (select) {
    scene.setSelected(select);
    await wait(() => scene.steps.length === 0 && !scene.moving);
  }
  await new Promise((r) => setTimeout(r, 300));
  return { calls: scene.renderer.info.render.calls, triangles: scene.renderer.info.render.triangles, own: scene.ownItems.size, kept: scene.ownKept.size };
}
