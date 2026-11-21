// What the table's opaque draw order (SushiScene.opaqueOrder: materials grouped by shader program) saves over three's
// default order (by material id), in one page: the same scene alternates between the two orders `rounds` times,
// `frames` frames each, so other load on the machine falls on both alike. Reports per order the main-thread time of
// the scene's own renderer.render() (shadow maps included; not the post chain's full-screen passes) and the program
// switches (gl.useProgram calls) per frame, for the landing and for a seated table holding a selection.
// In a task-owned /healthz page on the dev server, page in front: `(await import('/scripts/bench/scene-draw-order.js')).default()`.
import { drawFrames, fakeFocus } from './drawn-frames.js';

export default async function sceneDrawOrder({ seats = 6, rounds = 6, frames = 45 } = {}) {
  const { SushiScene } = await import('/src/client/scene.ts');
  // /healthz has no viewport tag: without one a phone lays the page out 980 px wide, not at its own width.
  if (!document.querySelector('meta[name=viewport]')) document.head.insertAdjacentHTML('beforeend', '<meta name="viewport" content="width=device-width, initial-scale=1">');
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;inset:0';
  document.body.replaceChildren(container);
  const scene = new SushiScene(container, () => {});
  scene.slowFrames = -1;
  const r = scene.renderer;
  const gl = r.getContext();
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  let programs = 0;
  const useProgram = gl.useProgram;
  gl.useProgram = function (p) { programs++; return useProgram.call(this, p); };
  const render = r.render;
  let ms = 0, draws = 0;
  r.render = function (target) {
    const t = performance.now();
    try { return render.apply(this, arguments); } finally { if (target === scene.scene) { ms += performance.now() - t; draws++; } }
  };
  const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return +s[s.length >> 1].toFixed(2); };
  const measure = async (state) => {
    const runs = { three: { ms: [], programs: [] }, table: { ms: [], programs: [] } };
    for (let i = 0; i < rounds * 2; i++) {
      const order = i % 2 ? 'three' : 'table';
      r.setOpaqueSort(order === 'three' ? null : scene.opaqueOrder);
      // Five drawn frames in the new order before the timed ones (the first after a switch relinks state).
      draws = 0;
      await drawFrames(scene, () => draws, 5);
      ms = 0; draws = 0; programs = 0;
      // `frames` drawn frames, or an error (see drawFrames).
      await drawFrames(scene, () => draws, frames);
      runs[order].ms.push(ms / draws);
      runs[order].programs.push(programs / draws);
    }
    r.setOpaqueSort(scene.opaqueOrder);
    return { state, threeOrder: { renderMs: median(runs.three.ms), useProgram: median(runs.three.programs) }, tableOrder: { renderMs: median(runs.table.ms), useProgram: median(runs.table.programs) }, renderMsRanges: { three: [Math.min(...runs.three.ms), Math.max(...runs.three.ms)].map((x) => +x.toFixed(2)), table: [Math.min(...runs.table.ms), Math.max(...runs.table.ms)].map((x) => +x.toFixed(2)) } };
  };
  let unfocus = () => {};
  // Whatever happens, the page gets back the renderer, scene and classes as they were.
  try {
    unfocus = fakeFocus();
    const out = [];
    // No frame runs until the room's programs have linked (seconds on a cold shader cache): the landing starts after.
    while (scene.compiling) await sleep(100);
    await sleep(6000);
    out.push(await measure('landing'));
    const avatars = ['nigiri', 'maki', 'onigiri', 'dumpling', 'tofu', 'pudding', 'tea', 'miso'];
    const types = [['tempura'], ['tofu'], ['nigiri', 2], ['miso-soup'], ['eel'], ['sashimi'], ['onigiri'], ['wasabi']];
    scene.setPlates(Array.from({ length: seats }, (_, i) => ({ id: `p${i}`, name: `Seat ${i}`, avatar: avatars[i % 8], played: i === 0 ? [] : [{ id: `x${i}`, type: 'tempura' }, { id: `y${i}`, type: 'maki-roll', variant: 2 }] })), 'p0');
    scene.setHand(Array.from({ length: 7 }, (_, j) => { const [type, variant] = types[j % types.length]; return { id: `h${j}`, type, ...(variant ? { variant } : {}) }; }));
    scene.setCovered(false);
    scene.setEnabled(true);
    await sleep(6000);
    scene.setSelected('h2');
    await sleep(3000);
    out.push(await measure('seated, holding a selection'));
    return out;
  } finally {
    unfocus();
    r.render = render;
    gl.useProgram = useProgram;
    scene.dispose();
  }
}
