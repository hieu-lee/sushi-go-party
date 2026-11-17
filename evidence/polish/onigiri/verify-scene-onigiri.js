// Onigiri copy of scripts/verify-scene-browser.js, the source of evidence/polish/onigiri/verify-scene-onigiri.json.
// On the Vite dev server, in a task-owned page: await (await import('/evidence/polish/onigiri/verify-scene-onigiri.js')).default()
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
  const card = (id, variant) => ({ id, type: 'onigiri', variant });
  const shapes = (prefix) => [0, 1, 2, 3].map((v) => card(`${prefix}${v}`, v));
  try {
    await update([], shapes('h'));
    await update([card('h3', 3)], shapes('h').slice(0, 3));
    results.push({ name: 'rectangle onigiri moves from the hand to the plate', ok: scene.ownItems.get('h3')?.root.parent === scene.ownPlate && !scene.trayDishes.has('h3') });

    scene.setCovered(true);
    await settled();
    scene.setCovered(false);
    await settled();
    results.push({ name: 'reduced-motion dome opens after idle', ok: scene.ownTray().domeOpen > 0.8, open: scene.ownTray().domeOpen });

    const counts = [];
    for (let i = 0; i < 3; i++) {
      scene.setPlates([], ''); scene.setHand([]); await settled();
      await update(shapes('p'), shapes('h'), 2);
      counts.push(scene.renderer.info.memory.geometries);
    }
    results.push({ name: 'seat resources stay bounded across matches with every onigiri shape', ok: counts.every(n => n === counts[0]), geometries: counts });

    for (const count of [2, 6]) {
      scene.setPlates([], ''); scene.setHand([]); await settled();
      await update([], [card('n', 1)], count);
      scene.setPlates(players([card('n', 1)], count), 'p0');
      scene.setHand([]);
      await wait(() => !scene.pendingPlates, 'transfer starts');
      scene.setPlates([], ''); scene.setHand([]); await settled();
      const cleared = scene.transferring.size === 0 && scene.carried.size === 0;
      await update([], [card('n', 1)], count);
      await update([card('n', 1)], [], count);
      results.push({ name: `leave ${count}-seat transfer then reuse card id`, ok: cleared && scene.ownItems.get('n')?.root.parent === scene.ownPlate });
    }
    return { ok: results.every(r => r.ok), results };
  } finally { scene.dispose(); container.remove(); }
}
