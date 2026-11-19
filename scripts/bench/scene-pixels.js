// Render-equality proof. In a task-owned /healthz page on the dev server:
//   const px = (await import('/scripts/bench/scene-pixels.js'));
//   const a = await px.default({ root: '/some/baseline/src/client' }), b = await px.default();
//   px.compare(a, b)
// Drives the same table states (landing; 8 seats with every avatar, plates, a speaker, a turned buddy and a held
// dish; then a cleared table re-seated with 6 others and another held dish) with reduced motion and a fixed frame
// step, so two builds of src/client reach the same state, and reads back the canvas pixels at rest for each state.
export default async function scenePixels({ root = '/src/client' } = {}) {
  const originalMedia = window.matchMedia;
  const motion = { matches: true, addEventListener() {}, removeEventListener() {} };
  window.matchMedia = (q) => (q === '(prefers-reduced-motion: reduce)' ? motion : originalMedia.call(window, q));
  const { SushiScene } = await import(/* @vite-ignore */ `${root}/scene.ts`);
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;left:0;top:0;width:1200px;height:760px';
  document.body.replaceChildren(container);
  let scene;
  try { scene = new SushiScene(container, () => {}); } finally { window.matchMedia = originalMedia; }
  scene.clock.getDelta = () => 1 / 60;
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  const rest = async () => {
    let still = 0;
    const t0 = performance.now();
    while (still < 3 && performance.now() - t0 < 60000) {
      await sleep(60);
      still = !scene.running && !scene.wake && scene.steps.length === 0 && !scene.pendingHand && !scene.pendingPlates ? still + 1 : 0;
    }
    // Idle prewarm work (if any) must not be what differs: let it finish too.
    await sleep(400);
  };
  const shots = {};
  const shoot = (name) => {
    const r = scene.renderer;
    // As the scene draws it: the high tier through its post chain, the low tier (and builds without one) to the canvas.
    // The chain makes several render() calls and three resets its draw counts on each, so count across the whole frame.
    r.info.autoReset = false;
    r.info.reset();
    if (scene.post) scene.post.render(0);
    else r.render(scene.scene, scene.camera);
    r.info.autoReset = true;
    const gl = r.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let hash = 0x811c9dc5;
    for (let i = 0; i < px.length; i++) hash = Math.imul(hash ^ px[i], 0x01000193);
    shots[name] = { w, h, hash: (hash >>> 0).toString(16), px, calls: r.info.render.calls };
  };
  await rest();
  shoot('landing');
  const avatars = ['nigiri', 'maki', 'onigiri', 'dumpling', 'tofu', 'pudding', 'tea', 'miso'];
  const played = [
    [{ id: 'q1', type: 'maki-roll', variant: 2 }, { id: 'q2', type: 'wasabi' }, { id: 'q3', type: 'nigiri', variant: 3, onWasabi: 'q2' }],
    [{ id: 'q4', type: 'tempura' }, { id: 'q5', type: 'takeout-box', flipped: true }],
    [{ id: 'q6', type: 'uramaki', variant: 4 }, { id: 'q7', type: 'special-order', as: { type: 'eel' } }],
    [{ id: 'q8', type: 'soy-sauce' }, { id: 'q9', type: 'edamame' }, { id: 'q10', type: 'onigiri', variant: 2 }],
  ];
  const players = (tag, n, offset) => Array.from({ length: n }, (_, i) => ({
    id: `${tag}${i}`, name: `Seat ${tag}${i}`, avatar: avatars[(i + offset) % 8],
    played: (played[(i + offset) % played.length] ?? []).map((c) => ({ ...c, id: `${tag}${c.id}`, ...(c.onWasabi ? { onWasabi: `${tag}${c.onWasabi}` } : {}) })),
    desserts: i % 3 === 1 ? [{ id: `${tag}d${i}`, type: 'pudding' }] : [],
  }));
  const hand = (tag, types) => types.map(([type, variant], j) => ({ id: `${tag}h${j}`, type, ...(variant !== undefined ? { variant } : {}) }));
  scene.setPlates(players('a', 8, 0), 'a0');
  scene.setHand(hand('a', [['tempura'], ['tofu'], ['nigiri', 2], ['miso-soup'], ['eel'], ['sashimi'], ['onigiri', 1], ['wasabi']]));
  scene.setCovered(false);
  scene.setEnabled(true);
  scene.setSpeaking(['a3']);
  scene.setSeatLook('a2', { yaw: 0.4, pitch: 0.1 });
  await rest();
  scene.setSelected('ah2');
  await rest();
  shoot('seated8');
  scene.setSelected('ah3');
  await rest();
  shoot('seated8bowl');
  scene.setPlates([], '');
  scene.setHand([]);
  await rest();
  scene.setPlates(players('b', 6, 3), 'b0');
  scene.setHand(hand('b', [['fruit', 3], ['tea'], ['uramaki', 5], ['dumpling'], ['pudding'], ['green-tea-ice-cream'], ['temaki']]));
  scene.setCovered(false);
  scene.setEnabled(true);
  scene.setSpeaking(['b1', 'b4']);
  await rest();
  scene.setSelected('bh1');
  await rest();
  shoot('seated6');
  scene.dispose();
  return shots;
}

/** Per state: whether the two runs' pixels are identical, and how many pixels differ (and by how much at most). */
export function compare(a, b) {
  const out = {};
  for (const name of Object.keys(a)) {
    const x = a[name], y = b[name];
    if (!y || x.w !== y.w || x.h !== y.h) { out[name] = 'size differs'; continue; }
    let pixels = 0, max = 0;
    for (let i = 0; i < x.px.length; i += 4) {
      let d = 0;
      for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs(x.px[i + c] - y.px[i + c]));
      if (d) { pixels++; max = Math.max(max, d); }
    }
    out[name] = { identical: pixels === 0, pixels, max, hashes: [x.hash, y.hash], calls: [x.calls, y.calls] };
  }
  return out;
}
