// Frame-interval probe for one SushiScene module in a task-owned dev-server page (one GPU scene at a time).
//   (await import('/evidence/scene-animation/perf-probe.js')).default({ module: '/src/client/scene.ts', mode: 'animated' })
// State: 2 seats, 5 dishes on each plate, an open tray of 8, settled first. Modes:
//   animated: every frame is a full frame (shadow map redrawn), as while dishes or sticks move.
//   ambient:  frames keep coming but nothing that casts a shadow moves (lantern sway only).
//   idle:     nobody asks for frames; counts how many the scene renders by itself in the window.
// Returns rendered-frame count, interval median/p90 (ms) and draw calls per frame.
export default async function perfProbe({ module = '/src/client/scene.ts', mode = 'animated', seconds = 5, settle = 8 } = {}) {
  const { SushiScene } = await import(/* @vite-ignore */ module);
  if (!document.querySelector('meta[name=viewport]')) document.head.insertAdjacentHTML('beforeend', '<meta name="viewport" content="width=device-width, initial-scale=1">');
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;inset:0';
  document.body.replaceChildren(container);
  const scene = new SushiScene(container, () => {});
  const canvas = container.querySelector('canvas');
  canvas.style.cssText = 'width:100%;height:100%;display:block';
  const dish = (i) => ({ id: `d${i}`, type: ['nigiri', 'maki-roll', 'tempura', 'miso-soup', 'green-tea-ice-cream'][i % 5], variant: i % 5 === 0 ? 2 : i % 5 === 1 ? 2 : undefined });
  const players = [0, 1].map((p) => ({ id: `p${p}`, name: `Seat ${p}`, played: Array.from({ length: 5 }, (_, i) => ({ ...dish(i), id: `p${p}d${i}` })), desserts: [] }));
  scene.setPlates(players, 'p0');
  scene.setHand(Array.from({ length: 8 }, (_, i) => dish(i + 10)));
  scene.setCovered(false);
  await new Promise((r) => setTimeout(r, settle * 1000));
  const info = scene.renderer.info.render;
  const stamps = [];
  let calls = 0;
  const start = info.frame;
  const t0 = performance.now();
  await new Promise((resolve) => {
    let last = info.frame;
    const tick = (t) => {
      if (mode !== 'idle') {
        if (mode === 'animated' && 'shadowsStale' in scene) scene.shadowsStale = true;
        scene.requestFrame();
      }
      if (info.frame !== last) {
        last = info.frame;
        stamps.push(t);
        calls = info.calls;
      }
      if (performance.now() - t0 < seconds * 1000) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });
  const frames = info.frame - start;
  const d = stamps.slice(1).map((t, i) => t - stamps[i]).sort((a, b) => a - b);
  const pick = (q) => (d.length ? +d[Math.min(d.length - 1, Math.floor(d.length * q))].toFixed(1) : null);
  scene.dispose();
  container.remove();
  return { module, mode, seconds, frames, fps: +(frames / seconds).toFixed(2), medianMs: pick(0.5), p90Ms: pick(0.9), callsPerFrame: calls, canvas: [canvas.width, canvas.height] };
}
