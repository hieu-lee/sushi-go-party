import type { TrayView } from './tray-view';
/**
 * Post-processing for the restaurant on capable screens: the scene renders linear HDR into a multisampled half-float
 * target, then screen-space ambient occlusion (half resolution, normals rebuilt from depth), bloom on the lantern paper
 * and its brightest reflections, and a final pass that applies both, tone maps and encodes sRGB onto the canvas. Where
 * the scene draw is not multisampled (hi-DPI screen, slow GPU, huge window, driver), FXAA smooths the edges of that
 * final image instead. Small or touch screens, and renderers that cannot draw half floats, skip all of it and render
 * straight to a multisampled canvas.
 */
import * as THREE from 'three';
import { DepthPrepass } from './depth-prepass';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { FullScreenQuad, type Pass } from 'three/examples/jsm/postprocessing/Pass.js';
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

/**
 * The canvas's renderer. Wherever the scene draws straight to the canvas (low tier, no half floats) the canvas is
 * multisampled; with a post chain it only takes full-screen quads, and the chain smooths edges itself.
 */
export function createRenderer(quality: Quality): THREE.WebGLRenderer {
  const make = (antialias: boolean): THREE.WebGLRenderer => new THREE.WebGLRenderer({ antialias, powerPreference: 'high-performance' });
  if (quality === 'low') return make(true);
  const renderer = make(false);
  if (halfFloatTargets(renderer)) return renderer;
  // No post chain after all, and a context's multisampling is fixed when it is created: start over with it.
  renderer.dispose();
  renderer.forceContextLoss();
  return make(true);
}

/** Check the canvas in the drawing task, before WebGL discards its contents. Only at
 * startup or after context restoration: even a tiny read can wait for GPU work. */
export function blankFrame(canvas: HTMLCanvasElement): boolean {
  const sample = document.createElement('canvas');
  sample.width = 16;
  sample.height = 9;
  if (canvas.width < sample.width || canvas.height < sample.height) return false;
  const ctx = sample.getContext('2d');
  if (!ctx) return false;
  try {
    ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
    const pixels = ctx.getImageData(0, 0, sample.width, sample.height).data;
    // A clear colour (including white or black) is uniform across the entire view.
    return pixels.every((value, i) => Math.abs(value - pixels[i % 4]) <= 2);
  } catch {
    // A browser that blocks canvas inspection can still present the scene.
    return false;
  }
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
 * Pixel ratio ceiling for multisampling: Retina screens (capped at 1.75 in scene.ts) still benefit visibly from MSAA on
 * thin shoji kumiko, lantern ribs and kitchen utensils, while `MSAA_MAX_PIXELS` bounds VRAM and `degrade()` drops MSAA
 * to FXAA automatically if a GPU cannot keep up.
 */
const MSAA_MAX_RATIO = 2.0;

/**
 * The tone-mapping curve on both tiers: three's constant for the renderer (the low tier applies it when drawing to the
 * canvas) and the GLSL function OutputShader calls. Neutral keeps the food and the palette true below the highlights;
 * only the lantern paper rolls off.
 */
const TONE_CURVE = { constant: THREE.NeutralToneMapping, glsl: 'NeutralToneMapping' } as const;
export const TONE_MAPPING = TONE_CURVE.constant;

/** How far the AO darkens what it occludes (1: as computed). */
const AO_INTENSITY = 0.85;

/**
 * The one full-size pass over the scene draw: the AO darkens it and the bloom adds to it (both computed at half
 * resolution beforehand), then tone mapping (TONE_CURVE at the renderer's exposure) and sRGB encoding, written out
 * whatever the pass draws into, so an effect that wants display-referred input (FXAA) can follow it. Each effect
 * blending into a full-size copy of the image instead costs three more full-size passes, as much as the effects. The
 * material is not `toneMapped`, so the renderer adds nothing of its own when this pass draws to the canvas.
 */
const OutputShader = {
  name: 'RestaurantOutput',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tAO: { value: null as THREE.Texture | null },
    aoIntensity: { value: 0 },
    tBloom: { value: null as THREE.Texture | null },
    encodeSharp: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    #include <tonemapping_pars_fragment>
    uniform sampler2D tDiffuse;
    uniform sampler2D tAO;
    uniform float aoIntensity;
    uniform sampler2D tBloom;
    uniform float encodeSharp;
    varying vec2 vUv;
    void main() {
      vec4 color = texture2D(tDiffuse, vUv);
      // Added as three's additive blending adds it, weighted by its alpha: the glow falls off faster than its colour.
      vec4 bloom = texture2D(tBloom, vUv);
      vec3 lit = color.rgb * mix(vec3(1.0), texture2D(tAO, vUv).rgb, aoIntensity) + bloom.rgb * bloom.a;
      // Encode keepSharp's excess alpha (1..2 -> 0..1) only into the RGBA8 FXAA spare target; keep canvas output opaque.
      float alpha = mix(1.0, clamp(color.a - 1.0, 0.0, 1.0), encodeSharp);
      gl_FragColor = vec4(sRGBTransferOETF(vec4(${TONE_CURVE.glsl}(lit), 1.0)).rgb, alpha);
    }`,
};

/**
 * Draw `material` so FXAA leaves what it covers alone: lettering (name tags, the menu card's printing) has the hard,
 * high-contrast edges FXAA mistakes for aliasing, and comes out smeared. Colours come out as three draws them
 * (NormalBlending for a transparent material, straight or premultiplied, replaced for an opaque one); the material's coverage is added to the
 * alpha, 1 wherever the scene drew, so the half-float scene target holds up to 2 there and the FXAA pass keeps the
 * sharp pixel in proportion to the excess. An 8-bit canvas (the last pass, or a scene drawn straight to it) clamps that
 * alpha back to 1, so nothing else sees the mark. Decide `transparent` first: the colour factors follow it.
 */
export function keepSharp<M extends THREE.Material>(material: M): M {
  // An opaque material loses three's OPAQUE define under custom blending: its alpha then reaches the output, which a
  // cut-out or premultiplied texture would turn into darker colours and a partial mark.
  if (!material.transparent && (material.alphaTest > 0 || material.premultipliedAlpha)) throw new Error('keepSharp: an opaque material must not use alphaTest or premultipliedAlpha');
  material.blending = THREE.CustomBlending;
  material.blendSrc = material.transparent && !material.premultipliedAlpha ? THREE.SrcAlphaFactor : THREE.OneFactor;
  material.blendDst = material.transparent ? THREE.OneMinusSrcAlphaFactor : THREE.ZeroFactor;
  material.blendSrcAlpha = THREE.OneFactor;
  material.blendDstAlpha = THREE.OneFactor;
  return material;
}

/**
 * AdditiveBlending for `material`, except that the alpha under it stays as it was: three's additive blending adds the
 * material's alpha too, which would mark what it covers for keepSharp (a lantern's halo, its outline).
 */
export function addLight<M extends THREE.Material>(material: M): M {
  material.blending = THREE.CustomBlending;
  material.blendSrc = material.premultipliedAlpha ? THREE.OneFactor : THREE.SrcAlphaFactor;
  material.blendDst = THREE.OneFactor;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.OneFactor;
  return material;
}

/** three's FXAA, except where keepSharp marked the image (alpha above 1): it blends back to the sharp pixel there. */
function sharpAwareFxaa(): FXAAPass {
  const pass = new FXAAPass();
  const shader = pass.material.fragmentShader;
  const call = 'gl_FragColor = ApplyFXAA( tDiffuse, resolution.xy, vUv );';
  // A three upgrade that renames this would silently smear the name tags again.
  if (!shader.includes(call)) throw new Error('FXAAShader changed: update sharpAwareFxaa');
  pass.material.fragmentShader = shader.replace(
    call,
    `vec4 sharp = texture2D( tDiffuse, vUv );
    if ( sharp.a >= 0.999 ) {
      gl_FragColor = vec4( sharp.rgb, 1.0 );
    } else {
      gl_FragColor = vec4( mix( ApplyFXAA( tDiffuse, resolution.xy, vUv ).rgb, sharp.rgb, sharp.a ), 1.0 );
    }`,
  );
  return pass;
}

const BLUR_X = new THREE.Vector2(1, 0);
const BLUR_Y = new THREE.Vector2(0, 1);

/**
 * The scene draws into its multisampled target (with the depth the AO reads); the AO (three's GTAOPass) and the bloom
 * (UnrealBloomPass's shaders) only fill their own half-size buffers from it, and the output pass composes all three
 * onto the canvas, or, under FXAA, into a single-sampled spare that FXAA reads. Only the scene draw is multisampled, so
 * the chain costs one MSAA buffer, not two.
 */
export class PostChain {
  /** Render target the scene draws into: materials must be compiled against it (see `compile`). */
  readonly target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1, 1) });
  /** The output under FXAA: display-referred RGBA8 with sharpness mask in alpha, allocated only when FXAA is active. */
  private readonly spare = new THREE.WebGLRenderTarget(1, 1, { type: THREE.UnsignedByteType, depthBuffer: false });
  private readonly ao: GTAOPass;
  private readonly bloom: UnrealBloomPass;
  private readonly quad = new FullScreenQuad();
  private readonly output = new ShaderPass(OutputShader);
  /** Edge smoothing on the display-referred image, only while the scene draw is not multisampled (see applySamples). */
  private readonly depth = new DepthPrepass();
  private readonly smooth = sharpAwareFxaa();
  private readonly passes: Pass[];
  /**
   * What the output pass reads for an effect that is off: black, i.e. no bloom, and AO at no intensity. The chain's own:
   * three ties an uploaded texture to the renderer that uploaded it until the texture is disposed.
   */
  private readonly nothing = Object.assign(new THREE.DataTexture(new Uint8Array(4), 1, 1), { needsUpdate: true });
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
    // The restored context lost every program: link the passes' again now, so switching to FXAA later (degrade, a
    // resize past the size cap) does not link one mid-frame.
    this.compile();
  };

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera) {
    this.readLimits();
    renderer.domElement.addEventListener('webglcontextrestored', this.onRestored);
    // GTAOPass draws its denoise noise from Math.random: a fixed sequence instead keeps every frame reproducible.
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
    // The output pass applies the denoised AO itself.
    this.ao.output = GTAOPass.OUTPUT.Off;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.18, 0.25, BLOOM_THRESHOLD);
    // UnrealBloomPass sets the radius on each of its own renders, which renderBloom replaces.
    this.bloom.compositeMaterial.uniforms.bloomRadius.value = this.bloom.radius;
    // Their full-screen passes never test depth, but three gives every render target a depth buffer by default.
    // AO output is a smooth grayscale scalar in [0, 1], so UnsignedByteType halves GTAO/denoise VRAM & bandwidth.
    this.ao.gtaoRenderTarget.texture.type = THREE.UnsignedByteType;
    this.ao.pdRenderTarget.texture.type = THREE.UnsignedByteType;
    const flat = [this.ao.gtaoRenderTarget, this.ao.pdRenderTarget, this.bloom.renderTargetBright, ...this.bloom.renderTargetsHorizontal, ...this.bloom.renderTargetsVertical];
    for (const t of flat) t.depthBuffer = false;
    this.output.material.toneMapped = false;
    this.passes = [this.ao, this.bloom, this.output, this.smooth];
  }

  /**
   * Drop the costliest effect still on for good, for a renderer that cannot keep up: multisampling first (on an
   * integrated GPU it costs several times all the passes together; FXAA, a small fraction of that, takes over), then AO,
   * then bloom. None of these changes a shader program. Returns false once nothing is left to drop.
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
    this.disposePass(pass);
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

  /**
   * Multisample the scene target as far as the GPU, `msaaDropped`, its size and its pixel ratio allow; a change
   * reallocates it.
   */
  private applySamples(): void {
    const allowed = this.msaaDropped ? 0 : this.msaaSupported;
    const samples = this.target.width * this.target.height <= MSAA_MAX_PIXELS && this.size[2] <= MSAA_MAX_RATIO ? allowed : 0;
    this.smooth.enabled = samples === 0;
    // Reallocated on the next draw only if FXAA comes back.
    if (!this.smooth.enabled) this.spare.dispose();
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
    // A single sample is listed by some drivers but smooths nothing: FXAA then.
    this.msaaSupported = counts(gl.RGBA16F).find((n) => n >= 2 && n <= MSAA_SAMPLES && depth.includes(n)) ?? 0;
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

  /** Restore only the measured cuts, even if multisampling is unavailable this time. */
  resume(level: number): void {
    if (level < 1) return;
    this.msaaDropped = true;
    this.applySamples();
    while (this.fallback < level && this.degrade()) { /* AO, then bloom */ }
  }

  /** Explicit level, since some devices start without multisampling. */
  get fallback(): number {
    return !this.bloom.enabled ? 3 : !this.ao.enabled ? 2 : this.msaaDropped ? 1 : 0;
  }

  render(dt: number, view?: Pick<TrayView, 'render'>): void {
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
    // Only on a measured slow GPU: the extra geometry pass can cost more than it saves elsewhere.
    if (view) view.render(renderer, this.camera);
    else if (this.msaaDropped) this.depth.render(renderer, this.scene, this.camera);
    else renderer.render(this.scene, this.camera);
    const uniforms = this.output.material.uniforms;
    // GTAOPass with its output off writes only its own buffers: the buffer arguments go unread.
    if (this.ao.enabled) this.ao.render(renderer, this.spare, this.target, dt, false);
    uniforms.tAO.value = this.ao.enabled ? this.ao.pdRenderTarget.texture : this.nothing;
    uniforms.aoIntensity.value = this.ao.enabled ? AO_INTENSITY : 0;
    if (this.bloom.enabled) this.renderBloom();
    uniforms.tBloom.value = this.bloom.enabled ? this.bloom.renderTargetsHorizontal[0].texture : this.nothing;
    uniforms.encodeSharp.value = this.smooth.enabled ? 1 : 0;
    this.output.renderToScreen = !this.smooth.enabled;
    this.output.render(renderer, this.spare, this.target, dt, false);
    if (this.smooth.enabled) {
      this.smooth.renderToScreen = true;
      this.smooth.render(renderer, this.target, this.spare, dt, false);
    }
    renderer.setRenderTarget(null);
  }

  private drawQuad(material: THREE.Material, target: THREE.WebGLRenderTarget): void {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.quad.render(this.renderer);
  }

  /**
   * UnrealBloomPass's render without its last step, which adds the bloom onto a full-size copy of the image (the output
   * pass adds it instead): the bright parts at half size, blurred at five sizes and composed into its first buffer.
   */
  private renderBloom(): void {
    const { bloom } = this;
    bloom.materialHighPassFilter.uniforms.tDiffuse.value = this.target.texture;
    let input = bloom.renderTargetBright;
    this.drawQuad(bloom.materialHighPassFilter, input);
    const blurs = bloom.separableBlurMaterials;
    for (let i = 0; i < blurs.length; i++) {
      const blur = blurs[i]!;
      blur.uniforms.colorTexture.value = input.texture;
      blur.uniforms.direction.value = BLUR_X;
      this.drawQuad(blur, bloom.renderTargetsHorizontal[i]!);
      blur.uniforms.colorTexture.value = bloom.renderTargetsHorizontal[i]!.texture;
      blur.uniforms.direction.value = BLUR_Y;
      input = bloom.renderTargetsVertical[i]!;
      this.drawQuad(blur, input);
    }
    this.drawQuad(bloom.compositeMaterial, bloom.renderTargetsHorizontal[0]!);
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
    // The effects still in use draw offscreen (one degrade() dropped never comes back), and so does the output under
    // FXAA; the output and FXAA, which turns on and off with multisampling, may end the chain on the canvas, which
    // selects other programs.
    const offscreen: THREE.Material[] = [this.output.material, this.depth.material];
    if (this.ao.enabled) offscreen.push(this.ao.gtaoMaterial, this.ao.pdMaterial);
    if (this.bloom.enabled) offscreen.push(this.bloom.materialHighPassFilter, ...this.bloom.separableBlurMaterials, this.bloom.compositeMaterial);
    this.renderer.setRenderTarget(this.target);
    keep(this.renderer.compile(stage(offscreen), this.camera));
    this.renderer.setRenderTarget(null);
    keep(this.renderer.compile(stage([this.output.material, this.smooth.material]), this.camera));
    quad.dispose();
    return () => programs.every((p) => p.isReady?.() !== false);
  }

  dispose(): void {
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onRestored);
    for (const pass of this.passes) this.disposePass(pass);
    this.depth.material.dispose();
    this.nothing.dispose();
    this.quad.dispose();
    this.target.dispose();
    this.spare.dispose();
  }
}
