// Shared by the frame benches (scene-frame-cost.js, scene-draw-order.js), which time drawn frames under the scene's 30 fps
// cap: most refreshes draw none, so a sample is counted in frames drawn, not refreshes.

/**
 * Asks the scene for frames, one wait per refresh as its own loop runs, until `drawn()` reaches `count`. Throws rather
 * than hand back a sample that took longer than 10 s + 100 ms a frame (under 10 fps; one timer, so a browser holding
 * refreshes back cannot stall it, and no allocations per refresh beyond the wait itself), or that a lost WebGL context
 * touched (three skips draws on one, and a restored one relinks every shader).
 */
export async function drawFrames(scene, drawn, count) {
  const canvas = scene.renderer.domElement;
  // A context already lost when the sample starts would miss the listener below, and could be back by its end.
  let lost = scene.renderer.getContext().isContextLost(), expired = false, wake = null;
  const onLost = () => { lost = true; };
  canvas.addEventListener('webglcontextlost', onLost);
  const limit = 10000 + count * 100, t0 = performance.now();
  const timer = setTimeout(() => { expired = true; wake?.(); }, limit);
  try {
    while (drawn() < count && !expired && !lost) {
      scene.requestFrame();
      await new Promise((resolve) => { wake = resolve; requestAnimationFrame(() => resolve()); });
    }
  } finally {
    clearTimeout(timer);
    canvas.removeEventListener('webglcontextlost', onLost);
  }
  if (lost || scene.renderer.getContext().isContextLost()) throw new Error('WebGL context lost during the sample');
  // Also when the last frame came in just past the deadline, before the timer had its turn.
  if (expired || performance.now() - t0 > limit) throw new Error(`${drawn()} of ${count} frames drawn, under 10 fps`);
}

/**
 * Ambient motion runs only in a focused window (ambientRuns in scene.ts): run from DevTools the page has no focus, and a
 * scene from before that rule would still do the ambient work a current one skips. Both are timed doing it. Returns the
 * undo, which puts back whatever `document.hasFocus` was before (a caller's own override included).
 */
export function fakeFocus() {
  const own = Object.getOwnPropertyDescriptor(document, 'hasFocus');
  // Defined rather than assigned: a caller's own override may be read-only (configurable, as one it can undo is).
  Object.defineProperty(document, 'hasFocus', { configurable: true, writable: true, value: () => true });
  return () => {
    if (own) Object.defineProperty(document, 'hasFocus', own);
    else delete document.hasFocus;
  };
}
