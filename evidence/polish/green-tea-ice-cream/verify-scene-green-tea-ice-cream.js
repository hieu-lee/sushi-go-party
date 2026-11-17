// Green tea ice cream copy of scripts/verify-scene-browser.js, the source of evidence/polish/green-tea-ice-cream/verify-scene-green-tea-ice-cream.json.
// On the Vite dev server, in a task-owned page: await (await import('/evidence/polish/green-tea-ice-cream/verify-scene-green-tea-ice-cream.js')).default()
export default async function verifyScene(modulePath = '/src/client/scene.ts') {
  const { SushiScene } = await import(/* @vite-ignore */ modulePath);
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;inset:0';
  document.body.replaceChildren(container);
  const originalMedia = window.matchMedia;
  window.matchMedia = (query) => query === '(prefers-reduced-motion: reduce)'
    ? { matches: true, addEventListener() {}, removeEventListener() {} }
    : originalMedia.call(window, query);
  let scene;
  try { scene = new SushiScene(container, () => {}); }
  finally { window.matchMedia = originalMedia; }
  const results = [];
  window.sceneProofProgress = results;
  const wait = async (predicate, label) => {
    const deadline = performance.now() + 20000;
    while (!predicate()) {
      if (performance.now() > deadline) throw new Error(`Timed out: ${label}`);
      await new Promise(resolve => setTimeout(resolve, 30));
    }
  };
  const settled = () => wait(() => !scene.running, 'scene idle');
  const players = (played = [], count = 2) => Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `Seat ${i}`, played: i === 0 ? played : [] }));
  const update = async (played, hand, count = 2) => {
    scene.setPlates(players(played, count), 'p0');
    scene.setHand(hand);
    await settled();
  };
  try {
    await update([{ id: 'a', type: 'green-tea-ice-cream' }], [{ id: 'n', type: 'green-tea-ice-cream' }]);
    results.push({ name: 'green tea ice cream on plate and in hand', ok: scene.ownItems.get('a')?.root.parent === scene.ownPlate });
    scene.setCovered(true);
    await settled();
    scene.setCovered(false);
    await settled();
    results.push({ name: 'reduced-motion dome opens after idle', ok: scene.ownTray().domeOpen > 0.8, open: scene.ownTray().domeOpen });

    const counts = [];
    for (let i = 0; i < 3; i++) {
      scene.setPlates([], ''); scene.setHand([]); await settled();
      await update([], [], 2);
      counts.push(scene.renderer.info.memory.geometries);
    }
    results.push({ name: 'seat resources stay bounded across matches', ok: counts.every(n => n === counts[0]), geometries: counts });

    for (const count of [2, 6]) {
      await update([], [{ id: 'n', type: 'green-tea-ice-cream' }], count);
      scene.setPlates(players([{ id: 'n', type: 'green-tea-ice-cream' }], count), 'p0');
      scene.setHand([]);
      await wait(() => !scene.pendingPlates, 'transfer starts');
      scene.setPlates([], ''); scene.setHand([]); await settled();
      const cleared = scene.transferring.size === 0 && scene.carried.size === 0;
      await update([], [{ id: 'n', type: 'green-tea-ice-cream' }], count);
      await update([{ id: 'n', type: 'green-tea-ice-cream' }], [], count);
      results.push({ name: `leave ${count}-seat transfer then reuse card id`, ok: cleared && scene.ownItems.get('n')?.root.parent === scene.ownPlate });
    }
    return { ok: results.every(r => r.ok), results };
  } finally { scene.dispose(); container.remove(); }
}
