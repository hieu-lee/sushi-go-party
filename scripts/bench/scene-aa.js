// GPU cost of the post chain's edge smoothing (high tier). In a visible, task-owned /healthz page on the dev server, at
// the viewport to measure (it stops if the tab is hidden or the page is resized during the run):
//   (await import('/scripts/bench/scene-aa.js')).default()
// Builds the landing scene with reduced motion, lets it come to rest with its textures loaded, then times with
// EXT_disjoint_timer_query_webgl2: the scene draw multisampled and single-sampled (drawMsaa, drawSingle); the FXAA pass
// the chain uses without multisampling, over the image the chain hands it and onto the canvas, and three's SMAA pass,
// the alternative it was chosen over, where three places it: over the linear image (the scene draw), into a
// half-float buffer (fxaa, smaa); and
// whole chain frames in both modes (frameMsaa, frameFxaa). Reports min and median ms of `frames` timed runs per part
// and the samples the scene target had (0 for an `Msaa` part means the size cap or the driver kept it single-sampled; a
// list, that rounds differed). Parts run in a fresh random order each round so a GPU that warms up
// or throttles does not favour one. A shared, busy GPU makes the whole-frame numbers noisy; the per-pass ones are short
// enough to stay stable.
export default async function sceneAa({ frames = 20, rounds = 3 } = {}) {
  // A hidden page runs no scene frames (no shadows, no resting pose): there would be nothing real to time.
  if (document.hidden) throw new Error('run the bench in a visible tab');
  const { SushiScene } = await import('/src/client/scene.ts');
  const { MSAA_MAX_PIXELS } = await import('/src/client/post.ts');
  const { SMAAPass } = await import('three/examples/jsm/postprocessing/SMAAPass.js');
  const { TextureLoader } = await import('three');
  const originalMedia = window.matchMedia;
  const motion = { matches: true, addEventListener() {}, removeEventListener() {} };
  window.matchMedia = (q) => (q === '(prefers-reduced-motion: reduce)' ? motion : originalMedia.call(window, q));
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;inset:0';
  document.body.replaceChildren(container);
  // The room's photo textures (garden view, scroll...) load after construction: count them, loaded or failed (the room
  // then keeps its fallback), so timing starts only once every part draws the same, final image.
  let loading = 0;
  const load = TextureLoader.prototype.load;
  TextureLoader.prototype.load = function (url, onLoad, onProgress, onError) {
    loading++;
    const done = (handler) => (arg) => { loading--; handler?.(arg); };
    return load.call(this, url, done(onLoad), onProgress, done(onError));
  };
  let scene;
  try { scene = new SushiScene(container, () => {}); } finally {
    window.matchMedia = originalMedia;
    TextureLoader.prototype.load = load;
  }
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  let smaa = null;
  try {
    const t0 = performance.now();
    while (scene.compiling || scene.running || loading > 0) {
      // Timings of a scene still linking, loading or settling would measure that instead.
      if (performance.now() - t0 > 120000) throw new Error('scene did not come to rest within 120 s');
      await sleep(100);
    }
    // Hidden meanwhile, the scene skipped its frames: it never settled or drew its shadows.
    if (document.hidden) throw new Error('the tab was hidden while the scene started');
    // Never shed effects while measuring.
    scene.slowFrames = -1;
    const post = scene.post;
    if (!post) return { error: 'no post chain (low tier or no half floats)' };
    const gl = scene.renderer.getContext();
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    if (!ext) return { error: 'no EXT_disjoint_timer_query_webgl2' };
    const renderer = scene.renderer;
    smaa = new SMAAPass();
    // SMAA's lookup textures decode asynchronously: each is uploaded once its image has loaded (version > 0).
    const t1 = performance.now();
    while (smaa._areaTexture.version === 0 || smaa._searchTexture.version === 0) {
      if (performance.now() - t1 > 10000) throw new Error('SMAA lookup textures did not load');
      await sleep(20);
    }
    // Every timing at this one resolution (SMAA keeps the size it is given): a resize mid-run would mix workloads.
    smaa.setSize(post.target.width, post.target.height);
    // The canvas too: a clamped target can keep its size while the canvas (FXAA, SMAA, the frames' output) changes.
    // And the pixel ratio: a zoom can keep both sizes while it switches the multisampling rule (MSAA_MAX_RATIO).
    const size = () => `${post.target.width}x${post.target.height}/${gl.drawingBufferWidth}x${gl.drawingBufferHeight}@${renderer.getPixelRatio()}`;
    const buffer = size();
    // Checked after every timed run: a hidden tab stops the scene's frames, a resize changes the workload.
    const stillValid = () => {
      if (document.hidden) throw new Error('the tab was hidden during the bench');
      if (size() !== buffer) throw new Error('the page was resized during the bench');
    };
    // Through the chain once: its first draw after a reallocation checks that the driver took the framebuffer (and
    // drops multisampling if not), so `samples` below is what the draws really use.
    // Multisampled parts take the driver's samples past the pixel-ratio rule, to measure what it saves; the size cap
    // stays (beyond it the samples alone cost hundreds of MB).
    const multisample = (on) => {
      post.msaaDropped = !on;
      post.applySamples();
      if (on && post.target.samples !== post.msaaSupported && post.target.width * post.target.height <= MSAA_MAX_PIXELS) {
        post.target.samples = post.msaaSupported;
        post.target.dispose();
        post.checkTarget = true;
        post.smooth.enabled = false;
      }
      post.render(0);
    };
    const draw = () => { renderer.setRenderTarget(post.target); renderer.render(scene.scene, scene.camera); };
    // A smoothing pass on its own, where it would sit in the chain (both do more work on higher-contrast edges): FXAA
    // over the tone-mapped sRGB image the chain hands it, onto the canvas; SMAA, as three places it (before the output
    // pass), over the linear image, into the other half-float buffer.
    let input = null, output = null;
    const chainInput = () => {
      multisample(false);
      input = [post.target, post.spare].find((t) => t.texture === post.smooth.material.uniforms.tDiffuse.value);
    };
    const beforeOutput = () => {
      multisample(false);
      draw();
      // The chain applies AO and bloom in its output pass: the scene draw stands in for the image after them.
      input = post.target;
      output = post.spare;
    };
    const smooth = (pass, toScreen) => () => {
      pass.renderToScreen = toScreen;
      pass.render(renderer, toScreen ? null : output, input, 0, false);
    };
    // What each costs: the scene draw with and without multisampling, each smoothing pass, and whole chain frames.
    const parts = {
      drawMsaa: [() => multisample(true), draw],
      drawSingle: [() => multisample(false), draw],
      fxaa: [chainInput, smooth(post.smooth, true)],
      smaa: [beforeOutput, smooth(smaa, false)],
      frameMsaa: [() => multisample(true), () => post.render(0)],
      frameFxaa: [() => multisample(false), () => post.render(0)],
    };
    const time = async (run) => {
      const q = gl.createQuery();
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
      run();
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      const deadline = performance.now() + 5000;
      while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
        // A lost (even if since restored) context never makes the result available.
        if (gl.isContextLost() || performance.now() > deadline) throw new Error('GPU timer query never completed (context lost?)');
        await sleep(2);
      }
      const ns = gl.getParameter(ext.GPU_DISJOINT_EXT) ? NaN : gl.getQueryParameter(q, gl.QUERY_RESULT);
      gl.deleteQuery(q);
      return ns / 1e6;
    };
    const samples = Object.fromEntries(Object.keys(parts).map((m) => [m, []]));
    // Fisher-Yates: every order equally likely, so no part is favoured by running first on a cold or cool GPU.
    const shuffled = (xs) => {
      const out = [...xs];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    };
    // The samples each part actually drew with, every round: the size cap or the driver can leave `drawMsaa`
    // single-sampled (more than one value means its timings mix both).
    const drawnWith = Object.fromEntries(Object.keys(parts).map((m) => [m, new Set()]));
    for (let r = 0; r < rounds; r++) {
      for (const m of shuffled(Object.keys(parts))) {
        const [setup, run] = parts[m];
        setup();
        stillValid();
        // The first runs after a switch allocate buffers and may link programs.
        for (let i = 0; i < 3; i++) run();
        drawnWith[m].add(post.target.samples);
        for (let i = 0; i < frames; i++) {
          const ms = await time(run);
          stillValid();
          if (Number.isFinite(ms)) samples[m].push(ms);
        }
      }
    }
    const out = { buffer, msaaSupported: post.msaaSupported };
    for (const [m, xs] of Object.entries(samples)) {
      xs.sort((a, b) => a - b);
      const mid = xs.length / 2;
      const median = xs.length === 0 ? undefined : xs.length % 2 ? xs[Math.floor(mid)] : (xs[mid - 1] + xs[mid]) / 2;
      out[m] = { n: xs.length, min: +xs[0]?.toFixed(2), median: +median?.toFixed(2), samples: drawnWith[m].size === 1 ? [...drawnWith[m]][0] : [...drawnWith[m]] };
    }
    return out;
  } finally {
    smaa?.dispose();
    scene.dispose();
  }
}
