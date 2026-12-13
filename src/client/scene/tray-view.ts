import * as THREE from 'three';

// The primary camera sees layer 0, depth-only meshes also use 1. Layer 2 stays live over the room.
const LIVE = 2;
const STRIPS = 8;
// Bound the HDR colour, mip chain and depth attachment to about 100 MiB.
const MAX_PIXELS = 7_000_000;

/** A seated turn rotates about a fixed eye. Project the surrounding restaurant back onto the
 * same rays, including its depth. The tray, other players and animated decorations stay 3D.
 * Outside the captured frustum the caller draws the entire room normally. */
export class TrayView {
  private readonly backdrop = new THREE.Scene();
  private readonly capture = new THREE.PerspectiveCamera();
  private readonly target: THREE.WebGLRenderTarget;
  private readonly plane: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly live: THREE.Object3D[] = [];
  private readonly projection = new THREE.Matrix4();
  private readonly corner = new THREE.Vector3();
  private strip = 0;
  private failed = false;

  static create(scene: THREE.Scene, camera: THREE.PerspectiveCamera, width: number, height: number): TrayView | null {
    // Overscan the seat's framing to include both ends of the tray, at the original texel density.
    // Fullscreen gets less margin instead of smaller texels. Symmetric whole-pixel margins
    // also align sample centres exactly with the canvas when looking straight ahead.
    const margin = Math.min(1, Math.sqrt(MAX_PIXELS / (1.9 * width * 2.14 * height)));
    const w = width + 2 * Math.floor(width * (1.9 * margin - 1) / 2);
    const h = height + 2 * Math.floor(height * (2.14 * margin - 1) / 2);
    if (width < 1 || height < 1 || w < width * 1.5 || h < height * 1.5) return null;
    return new TrayView(scene, camera, w, h, width, height);
  }

  private constructor(private readonly scene: THREE.Scene, eye: THREE.PerspectiveCamera,
    w: number, h: number, width: number, height: number) {
    const { near, far } = eye;
    const sx = w / (width * eye.projectionMatrix.elements[0]);
    const sy = h / (height * eye.projectionMatrix.elements[5]);
    this.capture.near = near;
    this.capture.far = far;
    this.capture.aspect = sx / sy;
    this.capture.fov = 2 * THREE.MathUtils.radToDeg(Math.atan(sy));
    this.capture.updateProjectionMatrix();
    this.target = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(w, h),
      minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true,
    });
    this.target.scissorTest = true;
    this.plane = new THREE.Mesh(new THREE.PlaneGeometry(2 * sx, 2 * sy), new THREE.ShaderMaterial({
      uniforms: {
        colour: { value: this.target.texture }, depth: { value: this.target.depthTexture },
        intercept: { value: far / (far - near) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D colour, depth;
        uniform float intercept;
        void main() {
          gl_FragColor = texture2D(colour, vUv);
          // Perspective depth = A - B / distance along the camera axis. The plane is
          // one unit away along the original axis and 1 / gl_FragCoord.w along the new.
          float d = texture2D(depth, vUv).r;
          gl_FragDepth = intercept + (d - intercept) * gl_FragCoord.w;
        }`,
    }));
    this.plane.position.z = -1;
    this.backdrop.add(this.plane);
    const casters = scene.children.filter((o): o is THREE.Light => o instanceof THREE.Light && o.castShadow);
    // Three needs an active render state here. Draw shadows with the complete caster set before
    // selecting the live layer, so the cached objects still cast onto the food.
    this.backdrop.onAfterRender = (renderer, _scene, camera) => {
      if (!renderer.shadowMap.needsUpdate) return;
      scene.updateMatrixWorld();
      renderer.shadowMap.render(casters, scene, camera);
    };
  }

  invalidate(): void {
    for (const o of this.live) o.layers.disable(LIVE);
    this.live.length = 0;
    this.strip = 0;
  }

  get ready(): boolean {
    return this.strip === STRIPS;
  }

  /** Rebuild a strip per frame to bound the work on a new deal. Never present a partial view. */
  prepare(renderer: THREE.WebGLRenderer, seat: THREE.Matrix4, roots: THREE.Object3D[],
    cull: (camera: THREE.Camera) => void, eye: THREE.Camera): boolean {
    if (this.failed || this.ready || renderer.getContext().isContextLost()) return false;
    if (!this.strip) {
      this.capture.position.setFromMatrixPosition(seat);
      this.capture.quaternion.setFromRotationMatrix(seat);
      this.capture.updateMatrixWorld();
      for (const root of roots) root.traverse(o => {
        if (!o.layers.isEnabled(LIVE)) {
          o.layers.enable(LIVE);
          this.live.push(o);
        }
      });
    }
    const t = this.target;
    const y = Math.floor(t.height * this.strip / STRIPS);
    t.scissor.set(0, y, t.width, Math.floor(t.height * (this.strip + 1) / STRIPS) - y);
    cull(this.capture);
    const hidden = roots.filter(o => o.visible && !(o instanceof THREE.Light));
    for (const o of hidden) o.visible = false;
    try {
      renderer.setRenderTarget(t);
      if (!this.strip) {
        const gl = renderer.getContext();
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          this.failed = true;
          this.dispose();
          return false;
        }
      }
      // Allocate the full mip chain on first binding, but filter only after the last strip.
      t.texture.generateMipmaps = this.strip + 1 === STRIPS;
      renderer.render(this.scene, this.capture);
      this.strip++;
      return true;
    } finally {
      t.texture.generateMipmaps = true;
      renderer.setRenderTarget(null);
      for (const o of hidden) o.visible = true;
      cull(eye);
    }
  }

  covers(eye: THREE.Camera): boolean {
    if (!this.ready) return false;
    this.projection.multiplyMatrices(this.capture.projectionMatrix, this.capture.matrixWorldInverse)
      .multiply(eye.matrixWorld).multiply(eye.projectionMatrixInverse);
    for (const x of [-1, 1]) for (const y of [-1, 1]) {
      const p = this.corner.set(x, y, 0.99).applyMatrix4(this.projection);
      if (p.z > 1 || Math.abs(p.x) > 0.998 || Math.abs(p.y) > 0.998) return false;
    }
    return true;
  }

  render(renderer: THREE.WebGLRenderer, eye: THREE.Camera): void {
    this.backdrop.position.copy(eye.position);
    this.backdrop.quaternion.copy(this.capture.quaternion);
    renderer.render(this.backdrop, eye);
    const background = this.scene.background;
    const mask = eye.layers.mask;
    const clear = renderer.autoClear;
    try {
      renderer.autoClear = false;
      this.scene.background = null;
      eye.layers.set(LIVE);
      renderer.render(this.scene, eye);
    } finally {
      eye.layers.mask = mask;
      this.scene.background = background;
      renderer.autoClear = clear;
    }
  }

  dispose(): void {
    this.invalidate();
    this.target.dispose();
    this.plane.geometry.dispose();
    this.plane.material.dispose();
  }
}
