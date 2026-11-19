// In a task-owned /healthz page on the dev server: `(await import('/scripts/bench/scene-first-frame.js')).default()`.
// From `new SushiScene` to its first frame on the landing: how long the constructor runs, when the first frame ends,
// how long that frame takes, and the longest the main thread went without serving an animation frame (what keeps the
// page from painting its UI meanwhile). `cold` puts a nonce in three's shader source, so the browser's shader cache
// misses as on a first visit: in the colour-space chunk, which three prefixes to every non-raw fragment shader (post
// passes included; not every shader includes `common`). `root` points at another copy of src/client to measure a
// baseline the same way.
export default async function sceneFirstFrame({ root = '/src/client', cold = true } = {}) {
  const THREE = await import('three');
  if (cold) THREE.ShaderChunk.colorspace_pars_fragment += `\n// ${Math.random()}\n`;
  const { SushiScene } = await import(/* @vite-ignore */ `${root}/scene.ts`);
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;inset:0';
  document.body.replaceChildren(container);
  let longest = 0, last = performance.now(), ticking = true;
  const tick = () => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
    if (ticking) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  await new Promise((res) => setTimeout(res, 200));
  const t0 = performance.now();
  last = t0;
  longest = 0;
  const proto = SushiScene.prototype;
  const frame = proto.frame;
  let first = null;
  proto.frame = function () {
    const s = performance.now();
    frame.call(this);
    first ??= { at: performance.now() - t0, ms: performance.now() - s };
  };
  const scene = new SushiScene(container, () => {});
  const constructorMs = performance.now() - t0;
  while (!first && performance.now() - t0 < 120000) await new Promise((res) => setTimeout(res, 20));
  await new Promise((res) => setTimeout(res, 1000));
  ticking = false;
  proto.frame = frame;
  const programs = scene.renderer.info.programs.length;
  scene.dispose();
  return { cold, constructorMs: Math.round(constructorMs), firstFrameEndsAt: Math.round(first?.at ?? -1), firstFrameMs: Math.round(first?.ms ?? -1), longestNoFrameMs: Math.round(longest), programs };
}
