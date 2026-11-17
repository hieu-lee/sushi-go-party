// Fruit copy of scripts/verify-scene-browser.js, the source of evidence/polish/fruit/verify-scene-fruit.json.
// On the Vite dev server, in a task-owned page: await (await import('/evidence/polish/fruit/verify-scene-fruit.js')).default()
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
  const players = (played = [], count = 2) => Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `Seat ${i}`, played: i === 0 ? played : played.map((c) => ({ ...c, id: `${c.id}-${i}` })) }));
  const update = async (played, hand, count = 2) => {
    scene.setPlates(players(played, count), 'p0');
    scene.setHand(hand);
    await settled();
  };
  const fruit = (id, variant) => ({ id, type: 'fruit', variant });
  try {
    // Every variant on the own plate (opponents get copies) and in the hand. Each dish's rendered model is the food
    // template clone, named by createFood's cache key (type:variant:detail), so the check reads the model each dish shows.
    const variants = [0, 1, 2, 3, 4, 5];
    const plate = variants.map((v) => fruit(`f${v}`, v)), hand = variants.map((v) => fruit(`h${v}`, v));
    await update(plate, hand);
    const shown = (dish) => (dish ? { key: dish.key, model: dish.lifter.name } : null);
    const plated = plate.map((c) => shown(scene.ownItems.get(c.id)));
    const held = hand.map((c) => shown(scene.trayDishes.get(c.id)));
    const showsVariant = (d, v, detail) => d?.key === `fruit:${v}` && d.model === `fruit:${v}:${detail}`;
    results.push({
      name: 'every variant on the plate and in the hand',
      ok: variants.every((v) => showsVariant(plated[v], v, 'high') && showsVariant(held[v], v, 'high'))
        && plate.every((c) => scene.ownItems.get(c.id)?.root.parent === scene.ownPlate),
      plated, held,
    });
    // A card whose variant changes swaps its model.
    await update([fruit('f0', 4)], []);
    results.push({ name: 'variant change swaps the model', ok: showsVariant(shown(scene.ownItems.get('f0')), 4, 'high') });
    scene.setCovered(true);
    await settled();
    scene.setCovered(false);
    await settled();
    results.push({ name: 'reduced-motion dome opens after idle', ok: scene.ownTray().domeOpen > 0.8, open: scene.ownTray().domeOpen });

    const counts = [];
    for (let i = 0; i < 3; i++) {
      scene.setPlates([], ''); scene.setHand([]); await settled();
      await update([fruit('a', i), fruit('b', 5 - i)], [fruit('c', 2)], 2);
      scene.setPlates([], ''); scene.setHand([]); await settled();
      await update([], [], 2);
      counts.push(scene.renderer.info.memory.geometries);
    }
    results.push({ name: 'seat resources stay bounded across matches', ok: counts.every(n => n === counts[0]), geometries: counts });

    for (const count of [2, 6]) {
      await update([], [fruit('n', 2)], count);
      scene.setPlates(players([fruit('n', 2)], count), 'p0');
      scene.setHand([]);
      await wait(() => scene.chopPose.active, 'transfer starts');
      scene.setPlates([], ''); scene.setHand([]); await settled();
      const cleared = scene.transferring.size === 0 && !scene.chopPose.active;
      await update([], [fruit('n', 5)], count);
      await update([fruit('n', 5)], [], count);
      results.push({ name: `leave ${count}-seat transfer then reuse card id`, ok: cleared && scene.ownItems.get('n')?.root.parent === scene.ownPlate && scene.ownItems.get('n')?.key === 'fruit:5' });
    }
    return { ok: results.every(r => r.ok), results };
  } finally { scene.dispose(); container.remove(); }
}
