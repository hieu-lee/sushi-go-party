/**
 * Post-processing for the restaurant on capable screens: the scene renders linear HDR into a multisampled half-float
 * target, then screen-space ambient occlusion (half resolution, normals rebuilt from depth), bloom on the lantern paper
 * and its brightest reflections, and a final pass that tone maps and encodes sRGB onto the canvas. Small or touch
 * screens, and renderers that cannot draw half floats, skip all of it and render straight to the canvas.
 */
import * as THREE from 'three';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import type { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

export type Quality = 'high' | 'low';

/** Touch devices and narrow screens (phones, small tablets) take the cheap path: no post, fewer lights. */
export function pickQuality(): Quality {
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  return coarse || Math.min(window.innerWidth, window.screen.width) < 820 ? 'low' : 'high';
}

/**
 * WebGL2 renders to half floats only with this extension. Without it there is no HDR to post-process, and three's PMREM
 * (the environment map) cannot render either.
 */
export function halfFloatTargets(renderer: THREE.WebGLRenderer): boolean {
  return renderer.extensions.has('EXT_color_buffer_float');
}

/** Linear HDR luminance above which a surface blooms: lantern paper and its brightest highlights, nothing else. */
const BLOOM_THRESHOLD = 1.4;
/** Multisampling of the scene draw, where its colour and depth formats both support it. */
const MSAA_SAMPLES = 4;
/**
 * Largest scene buffer (device pixels) that is multisampled: beyond it (hi-DPI and 4K windows) the samples would cost
 * hundreds of MB, and that many pixels leave little aliasing to smooth.
 */
const MSAA_MAX_PIXELS = 2560 * 1600;

/**
 * The tone-mapping curve on both tiers: three's constant for the renderer (the low tier applies it when drawing to the
 * canvas) and the GLSL function OutputShader calls. Neutral keeps the food and the palette true below the highlights;
 * only the lantern paper rolls off.
 */
const TONE_CURVE = { constant: THREE.NeutralToneMapping, glsl: 'NeutralToneMapping' } as const;
export const TONE_MAPPING = TONE_CURVE.constant;

/**
 * Tone mapping (TONE_CURVE at the renderer's exposure) and sRGB encoding, written out whatever the pass draws into, so an
 * effect that wants display-referred input (anti-aliasing, say) can follow it in `passes`. The material is not
 * `toneMapped`, so the renderer adds nothing of its own when this pass draws to the canvas.
 */
const OutputShader = {
  name: 'RestaurantOutput',
  uniforms: { tDiffuse: { value: null as THREE.Texture | null } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    #include <tonemapping_pars_fragment>
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec4 color = texture2D(tDiffuse, vUv);
      gl_FragColor = sRGBTransferOETF(vec4(${TONE_CURVE.glsl}(color.rgb), color.a));
    }`,
};

/** Every material a pass holds; a few only serve its debug outputs, but linking them too keeps any new pass covered. */
function passMaterials(pass: Pass): THREE.Material[] {
  return Object.values(pass)
    .flatMap((value: unknown) => (Array.isArray(value) ? value : [value]))
    .filter((value): value is THREE.Material => value instanceof THREE.Material);
}

/**
 * The effects run as an ordered list of three.js passes over two buffers: the scene's multisampled target (with the
 * depth the AO reads) and one single-sampled spare. Only the scene draw is multisampled, so the chain costs one MSAA
 * buffer, not two. The last enabled pass draws to the canvas; a further effect (anti-aliasing, say) goes into `passes`.
 * Buffers alternate on every pass that writes a new image (needsSwap): with the AO on, the second such pass (the output,
 * if an effect follows it) writes back into the multisampled scene target and costs another full resolve, so a chain
 * that grows past the output should get a second spare.
 */
export class PostChain {
  /** Render target the scene draws into: materials must be compiled against it (see `compile`). */
  readonly target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1, 1) });
  private readonly spare = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly ao: GTAOPass;
  private readonly bloom: UnrealBloomPass;
  private readonly output = new ShaderPass(OutputShader);
  private readonly passes: Pass[];
  /** Samples the GPU allows the scene draw (colour and depth alike), read from a live context. */
  private msaaSupported = 0;
  /** Multisampling was dropped for good: a slow renderer (degrade) or a framebuffer the driver refused. */
  private msaaDropped = false;
  /** The scene target was (re)allocated: check on the next draw that the driver accepted it. */
  private checkTarget = true;
  /** Largest buffer side the GPU takes (texture and renderbuffer); unbounded until read from a live context. */
  private sizeLimit = Infinity;
  /** The last setSize arguments, to size again once the limits are known. */
  private size: readonly [number, number, number] = [1, 1, 1];
  /** A restored context reallocates every buffer (check the scene target again) and may only now report its limits. */
  private readonly onRestored = (): void => {
    this.checkTarget = true;
    this.readLimits();
    this.setSize(...this.size);
  };

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera) {
    this.readLimits();
    renderer.domElement.addEventListener('webglcontextrestored', this.onRestored);
    // GTAOPass draws its denoise noise from Math.random: a fixed sequence instead keeps every frame reproducible (pixel
    // comparisons between builds, scripts/bench/scene-pixels.js).
    const random = Math.random;
    let seed = 1;
    Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    try {
      this.ao = new GTAOPass(scene, camera, 1, 1);
    } finally {
      Math.random = random;
    }
    this.ao.setGBuffer(this.target.depthTexture ?? undefined);
    this.ao.updateGtaoMaterial({ radius: 0.32, distanceExponent: 1.6, thickness: 1.2, scale: 1.15, samples: 8 });
    this.ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 8 });
    this.ao.blendIntensity = 0.85;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.18, 0.25, BLOOM_THRESHOLD);
    // Their full-screen passes never test depth, but three gives every render target a depth buffer by default.
    const flat = [this.ao.gtaoRenderTarget, this.ao.pdRenderTarget, this.bloom.renderTargetBright, ...this.bloom.renderTargetsHorizontal, ...this.bloom.renderTargetsVertical];
    for (const t of flat) t.depthBuffer = false;
    this.output.material.toneMapped = false;
    // The AO reads the scene's depth, so it must stay first.
    this.passes = [this.ao, this.bloom, this.output];
  }

  /**
   * Drop the costliest effect still on for good, for a renderer that cannot keep up: multisampling first (on an
   * integrated GPU it costs several times all the passes together), then AO, then bloom. None of these changes a
   * shader program. Returns false once nothing is left to drop.
   */
  degrade(): boolean {
    // For good, not just the current samples: a resize below MSAA_MAX_PIXELS must not bring them back. If they were off
    // anyway (size, GPU), that saves nothing now, so the next effect goes too.
    if (!this.msaaDropped) {
      const multisampled = this.target.samples > 0;
      this.msaaDropped = true;
      this.applySamples();
      if (multisampled) return true;
    }
    const pass = [this.ao, this.bloom].find((p) => p.enabled);
    if (!pass) return false;
    pass.enabled = false;
    // Free its buffers now; the spare is reallocated on the next draw only if a pass still writes into it.
    this.disposePass(pass);
    this.spare.dispose();
    return true;
  }

  /** A pass's own dispose() misses some of its materials. */
  private disposePass(pass: Pass): void {
    pass.dispose();
    if (pass === this.ao) {
      this.ao.gtaoMaterial.dispose();
      this.ao.blendMaterial.dispose();
    } else if (pass === this.bloom) {
      this.bloom.materialHighPassFilter.dispose();
    }
  }

  /** Multisample the scene target as far as the GPU, `msaaDropped` and its size allow; a change reallocates it. */
  private applySamples(): void {
    const allowed = this.msaaDropped ? 0 : this.msaaSupported;
    const samples = this.target.width * this.target.height <= MSAA_MAX_PIXELS ? allowed : 0;
    if (samples === this.target.samples) return;
    this.target.samples = samples;
    this.target.dispose();
    this.checkTarget = true;
  }

  /** A lost context reports no limits (null, empty): keep the last ones then. */
  private readLimits(): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (gl.isContextLost()) return;
    this.sizeLimit = Math.min(this.renderer.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number);
    // three clamps samples to MAX_SAMPLES alone, but each format lists its own counts (largest first), and colour and
    // depth must get the same one: take the largest both list.
    const counts = (format: GLenum): number[] => [...((gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES) as Int32Array | null) ?? [])];
    const depth = counts(gl.DEPTH_COMPONENT24);
    this.msaaSupported = counts(gl.RGBA16F).find((n) => n <= MSAA_SAMPLES && depth.includes(n)) ?? 0;
  }

  /** Size in CSS pixels; buffers follow the renderer's pixel ratio, the AO runs at half of that. */
  setSize(width: number, height: number, pixelRatio: number): void {
    this.size = [width, height, pixelRatio];
    // Within the GPU's limits (an ultra-wide window can pass them): scaled down, same aspect.
    const limit = this.sizeLimit;
    const scale = pixelRatio * Math.min(1, limit / (width * pixelRatio), limit / (height * pixelRatio));
    const w = Math.max(1, Math.floor(width * scale));
    const h = Math.max(1, Math.floor(height * scale));
    if (w !== this.target.width || h !== this.target.height) this.checkTarget = true;
    this.target.setSize(w, h);
    this.applySamples();
    this.spare.setSize(w, h);
    for (const pass of this.passes) {
      if (pass === this.ao) pass.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
      else pass.setSize(w, h);
    }
  }

  render(dt: number): void {
    const renderer = this.renderer;
    renderer.setRenderTarget(this.target);
    const gl = renderer.getContext();
    // While the context is lost nothing is allocated (and every status reads 0): check once it is back.
    if (this.checkTarget && !gl.isContextLost()) {
      this.checkTarget = false;
      // Binding allocated it. A driver that cannot multisample it (memory, formats) gets it single-sampled instead.
      if (this.target.samples > 0 && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        this.msaaDropped = true;
        this.applySamples();
        renderer.setRenderTarget(this.target);
      }
    }
    renderer.render(this.scene, this.camera);
    let read = this.target;
    let write = this.spare;
    const enabled = this.passes.filter((p) => p.enabled);
    enabled.forEach((pass, i) => {
      pass.renderToScreen = i === enabled.length - 1;
      pass.render(renderer, write, read, dt, false);
      if (pass.needsSwap) [read, write] = [write, read];
    });
    renderer.setRenderTarget(null);
  }

  /**
   * Start linking every pass's programs (in parallel where the browser can), each against the kind of target it draws
   * into, so the first post-processed frame compiles nothing. Returns whether all of them have linked: one material may
   * get two programs (offscreen and canvas), so readiness is tracked per program, not per material.
   */
  compile(): () => boolean {
    const quad = new THREE.PlaneGeometry(2, 2);
    const stage = (materials: THREE.Material[]): THREE.Scene => {
      const s = new THREE.Scene();
      for (const m of materials) s.add(new THREE.Mesh(quad, m));
      return s;
    };
    // three's per-material state is untyped in @types/three; isReady() is null once the context is lost (nothing to wait for).
    type Program = { isReady?: () => boolean | null };
    const programs: Program[] = [];
    const keep = (compiled: Set<THREE.Material>): void => {
      for (const m of compiled) {
        const program = (this.renderer.properties.get(m) as { currentProgram?: Program } | undefined)?.currentProgram;
        if (program) programs.push(program);
      }
    };
    // Every pass may draw offscreen; the last one also draws to the canvas, which selects other programs.
    this.renderer.setRenderTarget(this.target);
    keep(this.renderer.compile(stage(this.passes.flatMap(passMaterials)), this.camera));
    this.renderer.setRenderTarget(null);
    keep(this.renderer.compile(stage(passMaterials(this.passes[this.passes.length - 1]!)), this.camera));
    quad.dispose();
    return () => programs.every((p) => p.isReady?.() !== false);
  }

  dispose(): void {
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onRestored);
    for (const pass of this.passes) this.disposePass(pass);
    this.target.dispose();
    this.spare.dispose();
  }
}
