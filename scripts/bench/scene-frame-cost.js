// Per-frame main-thread cost of the table in its steady states: the landing (idle hero belt), a seated table at rest
// (ambient frames only), a held selection, and a hovering pointer over the tray. Run in a task-owned /healthz page on
// the dev server, at the window size to measure, with the page in front (rAF must run):
//   (await import('/scripts/bench/scene-frame-cost.js')).default()
// Reports, per state: mean and p95 frame() time and the share of each update phase (wrapped instance methods), the
// three.js math objects constructed per frame (Vector2/3, Matrix4, Quaternion, Euler, Color, Box3, Sphere: counted by
// an accessor on each class's `is*` flag, which every constructor assigns; anywhere on the page, so idle work such as
// the prewarm after the first frame counts too unless `landingMs` lets it finish, and by update phase), the draw calls
// and shadow-map redraws per frame, and how many frames the loop ran by itself over `idleMs` without anything asking
// for one. `root` points at another copy
// of src/client to measure a baseline the same way.
import * as THREE from 'three';
import { drawFrames, fakeFocus } from './drawn-frames.js';

export default async function sceneFrameCost({ seats = 6, root = '/src/client', frames = 240, idleMs = 3000, landingMs = 6000 } = {}) {
  const { SushiScene } = await import(/* @vite-ignore */ `${root}/scene.ts`);
  // /healthz has no viewport tag: without one a phone lays the page out 980 px wide, not at its own width.
  if (!document.querySelector('meta[name=viewport]')) document.head.insertAdjacentHTML('beforeend', '<meta name="viewport" content="width=device-width, initial-scale=1">');
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;inset:0';
  document.body.replaceChildren(container);
  const scene = new SushiScene(container, () => {});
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

  let allocs = 0;
  const counted = [THREE.Vector2, THREE.Vector3, THREE.Matrix4, THREE.Quaternion, THREE.Euler, THREE.Color, THREE.Box3, THREE.Sphere];
  const flags = counted.map((C) => {
    const name = Object.keys(new C()).find((k) => k.startsWith('is')) ?? `is${C.name.replace(/^_/, "")}`;
    const saved = Object.getOwnPropertyDescriptor(C.prototype, name);
    Object.defineProperty(C.prototype, name, { configurable: true, get: () => true, set() { allocs++; } });
    return () => (saved ? Object.defineProperty(C.prototype, name, saved) : delete C.prototype[name]);
  });

  const phases = {};
  const phaseAllocs = {};
  const wrap = (obj, key, label = key) => {
    const fn = obj[key];
    obj[key] = function (...a) {
      const t = performance.now(), n = allocs;
      try { return fn.apply(this, a); } finally {
        phases[label] = (phases[label] ?? 0) + performance.now() - t;
        phaseAllocs[label] = (phaseAllocs[label] ?? 0) + allocs - n;
      }
    };
    return () => { obj[key] = fn; };
  };
  const unwrap = [
    ...['reconcile', 'runSteps', 'updateCamera', 'reportLook', 'updateBelt', 'updateDishes', 'updateChopsticks', 'updateAmbient', 'buddyLook', 'updateHover'].map((k) => wrap(scene, k)),
    wrap(scene.fx, 'update', 'fx'),
    wrap(r, 'render', 'renderer.render'),
  ];
  if (scene.post) unwrap.push(wrap(scene.post, 'render', 'post.render'));
  let shadowDraws = 0;
  const shadowRender = r.shadowMap.render;
  r.shadowMap.render = function (...a) {
    if (this.enabled && (this.autoUpdate || this.needsUpdate)) shadowDraws++;
    return shadowRender.apply(this, a);
  };

  const times = [];
  let selfFrames = 0, drawCalls = 0;
  const frame = scene.frame;
  scene.frame = function () {
    selfFrames++;
    // The post chain makes several render() calls and three resets its counts on each: count across the whole frame.
    r.info.autoReset = false;
    r.info.reset();
    const t = performance.now();
    try { frame.call(this); } finally { r.info.autoReset = true; }
    times.push(performance.now() - t);
    drawCalls += r.info.render.calls;
  };

  const measure = async (tag) => {
    // How many frames run by themselves (nothing calls requestFrame): ambient sway only, or none.
    selfFrames = 0;
    await sleep(idleMs);
    const idleFps = +((selfFrames * 1000) / idleMs).toFixed(1);
    for (const k of Object.keys(phases)) delete phases[k];
    for (const k of Object.keys(phaseAllocs)) delete phaseAllocs[k];
    times.length = 0;
    allocs = 0;
    shadowDraws = 0;
    drawCalls = 0;
    const heap0 = performance.memory?.usedJSHeapSize ?? 0;
    // `frames` drawn frames, or an error (see drawFrames).
    await drawFrames(scene, () => times.length, frames);
    const n = times.length;
    const sorted = [...times].sort((a, b) => a - b);
    const per = (x) => +(x / n).toFixed(3);
    const out = {
      tag,
      frames: n,
      frameMs: { mean: per(times.reduce((a, b) => a + b, 0)), p50: +sorted[Math.floor(n / 2)].toFixed(3), p95: +sorted[Math.floor(n * 0.95)].toFixed(3) },
      phaseMs: Object.fromEntries(Object.entries(phases).map(([k, v]) => [k, per(v)])),
      mathAllocsPerFrame: per(allocs),
      mathAllocsByPhase: Object.fromEntries(Object.entries(phaseAllocs).filter(([, v]) => v > 0).map(([k, v]) => [k, per(v)])),
      shadowDrawsPerFrame: per(shadowDraws),
      heapGrowthKBPerFrame: +((((performance.memory?.usedJSHeapSize ?? 0) - heap0) / 1024) / n).toFixed(2),
      idleFps,
      drawCallsPerFrame: per(drawCalls),
    };
    return out;
  };

  let unfocus = () => {};
  // Whatever happens, the page gets back the renderer, scene and classes as they were.
  try {
    unfocus = fakeFocus();
    const out = [];
    // No frame runs until the room's programs have linked (seconds on a cold shader cache): the landing starts after.
    while (scene.compiling) await sleep(100);
    await sleep(landingMs);
    out.push(await measure('landing'));
    const avatars = ['nigiri', 'maki', 'onigiri', 'dumpling', 'tofu', 'pudding', 'tea', 'miso'];
    const types = [['tempura'], ['tofu'], ['nigiri', 2], ['miso-soup'], ['eel'], ['sashimi'], ['onigiri'], ['wasabi'], ['tea'], ['fruit']];
    scene.setPlates(Array.from({ length: seats }, (_, i) => ({ id: `p${i}`, name: `Seat ${i}`, avatar: avatars[i % 8], played: i === 0 ? [] : [{ id: `x${i}`, type: 'tempura' }, { id: `y${i}`, type: 'maki-roll', variant: 2 }] })), 'p0');
    scene.setHand(Array.from({ length: 7 }, (_, j) => { const [type, variant] = types[j % types.length]; return { id: `h${j}`, type, ...(variant ? { variant } : {}) }; }));
    scene.setCovered(false);
    scene.setEnabled(true);
    await settle();
    await sleep(4000);
    out.push(await measure('seated at rest'));
    // A pointer resting over the tray (a mouse player who has not locked): hover raycasts every frame.
    scene.pointerInside = true;
    scene.pointer.set(0, -0.45);
    out.push(await measure('seated, pointer over tray'));
    scene.pointerInside = false;
    const id = [...scene.trayDishes.keys()][2];
    scene.setSelected(id);
    await settle();
    await sleep(2000);
    out.push(await measure('seated, holding a selection'));
    return out;
  } finally {
    unfocus();
    scene.frame = frame;
    r.shadowMap.render = shadowRender;
    for (const u of unwrap) u();
    for (const f of flags) f();
    scene.dispose();
  }
}
