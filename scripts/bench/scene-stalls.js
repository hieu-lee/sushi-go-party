// Run in a task-owned /healthz page on the dev server: `(await import('/scripts/bench/scene-stalls.js')).default()`.
// Measures the long single frames of the seated table: the first sit-down, a re-sit after the table cleared, the first
// grip of each recipe, and the per-frame cost of holding a selection. Keep the page in front (rAF must run).
// `root` points at another copy of src/client to measure a baseline the same way.
export default async function sceneStalls({ seats = 6, root = '/src/client', landingMs = 6000 } = {}) {
  const { SushiScene } = await import(/* @vite-ignore */ `${root}/scene.ts`);
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;inset:0';
  document.body.replaceChildren(container);
  const scene = new SushiScene(container, () => {});
  const frame = scene.frame;
  // three skips draws on a lost context, which frames below would still count: such a run throws rather than report.
  let lost = scene.renderer.getContext().isContextLost();
  const onLost = () => { lost = true; };
  scene.renderer.domElement.addEventListener('webglcontextlost', onLost);
  // A sample that throws still frees the renderer and its listeners.
  try {
    // A slow GPU must not shed post effects mid-measurement: that would change the frame cost and drop programs.
    scene.slowFrames = -1;
    const r = scene.renderer;
    const raf = () => new Promise((res) => requestAnimationFrame(() => res()));
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const settle = async () => {
      const t0 = performance.now();
      while (scene.steps.length || scene.moving || scene.pendingPlates || scene.pendingHand) {
        scene.requestFrame();
        await raf();
        if (performance.now() - t0 > 30000) break;
      }
    };
    const frames = [];
    scene.frame = function () {
      const t = performance.now(), p = r.info.programs.length;
      frame.call(this);
      frames.push({ ms: performance.now() - t, newPrograms: r.info.programs.length - p });
    };
    const avatars = ['nigiri', 'maki', 'onigiri', 'dumpling', 'tofu', 'pudding', 'tea', 'miso'];
    const types = [['tempura'], ['tofu'], ['nigiri', 2], ['miso-soup'], ['eel'], ['sashimi'], ['onigiri'], ['wasabi'], ['tea'], ['fruit']];
    const sit = async (tag) => {
      frames.length = 0;
      scene.setPlates(Array.from({ length: seats }, (_, i) => ({ id: `${tag}${i}`, name: `Seat ${i}`, avatar: avatars[i % 8], played: [] })), `${tag}0`);
      scene.setHand(Array.from({ length: 7 }, (_, j) => { const [type, variant] = types[j % types.length]; return { id: `${tag}h${j}`, type, ...(variant ? { variant } : {}) }; }));
      await settle();
      const worst = frames.reduce((a, f) => (f.ms > a.ms ? f : a), { ms: 0, newPrograms: 0 });
      return { worstFrameMs: Math.round(worst.ms), newPrograms: frames.reduce((a, f) => a + f.newPrograms, 0) };
    };
    await sleep(landingMs); // landing, idle prewarm
    const programsAtLanding = r.info.programs.length;
    const out = { programsAtLanding, firstSit: await sit('a') };
    out.memoryAfterSit = { ...r.info.memory };
    // The buddies' contact-shadow textures: how many distinct ones exist, and how many reached the GPU (only drawn,
    // i.e. not frustum-culled, buddies upload theirs).
    const contacts = new Set([...scene.seats.values()].map((s) => s.buddy.shadow.material.map));
    const uploaded = () => [...contacts].filter((t) => r.properties.get(t).__webglTexture).length;
    out.contactTextures = { distinct: contacts.size, uploaded: uploaded() };
    // Then look all the way round (as a player does over a match), so every buddy is drawn at least once.
    for (let i = 1; i <= 24; i++) {
      scene.turn({ yaw: ((i % 24) / 24) * 2 * Math.PI, pitch: 0 });
      // A drawn frame at each heading: at the 30 fps cap most refreshes draw none.
      const drawnBefore = frames.length;
      for (let k = 0; frames.length === drawnBefore && k < 120; k++) { scene.requestFrame(); await raf(); }
      // A heading never drawn uploads nothing: a stalled renderer must not pass for a texture regression.
      if (frames.length === drawnBefore) throw new Error(`no frame drawn at heading ${i} in 120 refreshes`);
    }
    out.afterLookAround = { textures: r.info.memory.textures, contactUploaded: uploaded() };
    scene.setCovered(false);
    scene.setEnabled(true);
    await settle();
    // The hand arrived under the closed dome: the outline prewarm gets the time the dome takes to open.
    await sleep(1500);
    out.firstGrip = [];
    for (const id of [...scene.trayDishes.keys()]) {
      frames.length = 0;
      scene.setSelected(id);
      await settle();
      const d = scene.trayDishes.get(id);
      out.firstGrip.push(`${d.visual.type}:${d.visual.variant ?? '-'} ${Math.round(Math.max(...frames.map((f) => f.ms)))} ms`);
    }
    // Holding the last selection with the table at rest (ambient frames only): right after it settled, while the seated
    // camera still eases in by tiny steps, and once it has come to rest.
    const grip = scene.gripPose;
    const update = scene.updateChopsticks;
    const held = async () => {
      let calls = 0, gripMs = 0, sticksMs = 0;
      scene.gripPose = function (...a) { const t = performance.now(); try { return grip.apply(this, a); } finally { calls++; gripMs += performance.now() - t; } };
      scene.updateChopsticks = function (...a) { const t = performance.now(); try { return update.apply(this, a); } finally { sticksMs += performance.now() - t; } };
      // Per drawn frame: at the 30 fps cap most refreshes draw none.
      const drawnBefore = frames.length;
      for (let i = 0; i < 120; i++) { scene.requestFrame(); await raf(); }
      const drawn = Math.max(1, frames.length - drawnBefore);
      scene.gripPose = grip;
      scene.updateChopsticks = update;
      return { callsPerFrame: calls / drawn, msPerCall: calls ? +(gripMs / calls).toFixed(3) : 0, updateChopsticksMsPerFrame: +(sticksMs / drawn).toFixed(3) };
    };
    out.heldGrip = { settled: await held() };
    const t0 = performance.now();
    while (performance.now() - t0 < 8000) { scene.requestFrame(); await raf(); }
    out.heldGrip.after8s = await held();
    scene.setPlates([], '');
    scene.setHand([]);
    // Back at the landing, at least 40 drawn frames (at the 30 fps cap most refreshes draw none) and the hero fade over
    // (it takes more frames uncapped), so every build sits again from the same landing.
    const landedAt = frames.length;
    const landed = () => frames.length - landedAt >= 40 && scene.heroAmount === (scene.landingFits ? 1 : 0);
    for (let k = 0; !landed() && k < 2000; k++) { scene.requestFrame(); await raf(); }
    if (!landed()) throw new Error(`landing not settled after ${frames.length - landedAt} frames (hero ${scene.heroAmount})`);
    out.reSit = await sit('b');
    if (lost || scene.renderer.getContext().isContextLost()) throw new Error('WebGL context lost during the run');
    return out;
  } finally {
    scene.renderer.domElement.removeEventListener('webglcontextlost', onLost);
    scene.frame = frame;
    scene.dispose();
  }
}
