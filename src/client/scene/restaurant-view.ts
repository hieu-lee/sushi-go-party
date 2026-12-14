import * as THREE from 'three';
import { BACK_Z, COUNTER_Y } from './restaurant/geometry';

// Layer 3 belongs only to the capture. Nothing attached later (hands, seats,
// returned cards, effects) can become part of the photograph.
const FIXED = 3;
const MAX_PIXELS = 11_100_000; // Up to 1080p with overscan, ~127 MiB of HDR and depth.

/** A native-density HDR view of the fixed room. Only the restaurant and the
 * explicitly listed table fittings are cached. Everything else draws normally
 * against its depth, including newly attached meshes during a pass or reconnect. */
export class RestaurantView {
  private readonly room = new THREE.Scene();
  private readonly capture = new THREE.PerspectiveCamera();
  private readonly target: THREE.WebGLRenderTarget;
  private readonly display: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly lights: THREE.Light[];
  private readonly casters: THREE.Light[];
  private readonly hidden: THREE.Object3D[] = [];
  private readonly corner = new THREE.Vector3();
  private readonly projected = new THREE.Matrix4();
  private nextLight = 0;
  stagger = false;
  dirty = true;

  static create(renderer: THREE.WebGLRenderer, scene: THREE.Scene, eye: THREE.PerspectiveCamera,
    fixed: THREE.Object3D[], seated: boolean): RestaurantView | null {
    const { width, height } = renderer.domElement;
    const w = width + 2 * Math.ceil(width * (seated ? 0.65 : 0.1));
    const h = height + 2 * Math.ceil(height * (seated ? 0.65 : 0.1));
    if (!width || !height || w * h > MAX_PIXELS || Math.max(w, h) > renderer.capabilities.maxTextureSize) return null;
    return new RestaurantView(scene, eye, fixed, seated, w, h, width, height);
  }

  private constructor(private readonly scene: THREE.Scene, eye: THREE.PerspectiveCamera,
    private readonly fixed: THREE.Object3D[],
    seated: boolean, w: number, h: number, width: number, height: number) {
    this.lights = scene.children.filter((o): o is THREE.Light => o instanceof THREE.Light);
    this.casters = this.lights.filter(o => o.castShadow && o.shadow?.autoUpdate);
    const c = this.capture;
    c.copy(eye);
    const e = c.projectionMatrix.elements;
    e[0] *= width / w;
    e[5] *= height / h;
    e[8] *= width / w;
    e[9] *= height / h;
    // A turn over the tray sweeps out more of the floor than the ceiling.
    // Allocate the extra rows below centre, keeping whole-texel alignment.
    if (seated) e[9] -= 2 * Math.floor(height * 0.22) / h;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    this.target = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(w, h),
    });
    this.display = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: {
        colour: { value: this.target.texture }, depth: { value: this.target.depthTexture },
        farWall: { value: BACK_Z }, counter: { value: COUNTER_Y },
        unproject: { value: this.projected },
        project: { value: new THREE.Matrix4() },
        origin: { value: c.position }, intercept: { value: c.far / (c.far - c.near) },
      },
      vertexShader: /* glsl */ `
        uniform mat4 unproject;
        varying vec3 ray;
        void main() {
          gl_Position = vec4(position.xy, 0., 1.);
          ray = (unproject * gl_Position).xyz;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D colour, depth;
        uniform mat4 project;
        uniform vec3 origin;
        uniform float counter, farWall, intercept;
        varying vec3 ray;
        void main() {
          float invT = max(ray.y / (counter - cameraPosition.y), ray.z / (farWall - cameraPosition.z));
          vec4 p = project * vec4(ray + (cameraPosition - origin) * invT, 0.);
          vec2 uv = 0.5 + 0.5 * p.xy / p.w;
          gl_FragColor = texture2D(colour, uv);
          gl_FragDepth = intercept + (texture2D(depth, uv).r - intercept) * p.w;
        }`,
    }));
    this.display.frustumCulled = false;
    this.room.add(this.display);
  }

  prepare(renderer: THREE.WebGLRenderer, centre: THREE.Vector3, look: THREE.Vector3,
    shadows: THREE.Object3D[], cull: (eye: THREE.Camera) => void): boolean {
    const gl = renderer.getContext();
    if (gl.isContextLost()) return false;
    const c = this.capture;
    c.position.copy(centre);
    c.lookAt(look);
    c.updateMatrixWorld();
    this.display.material.uniforms.project.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    const previous = renderer.getRenderTarget();
    const fixed = [...this.fixed, ...this.lights];
    cull(this.capture);
    this.capture.layers.set(FIXED);
    try {
      renderer.setRenderTarget(this.target);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return false;
      for (const root of [...fixed, ...shadows]) root.traverse(o => o.layers.enable(FIXED));
      // Keep the sushi's contact shadows on the platter, without a still copy of
      // the breathing food. Three needs an active render state for shadow maps.
      this.scene.updateMatrixWorld();
      this.display.visible = false;
      this.room.onAfterRender = () => renderer.shadowMap.render(this.casters, this.scene, this.capture);
      renderer.shadowMap.needsUpdate = true;
      renderer.render(this.room, this.capture);
      for (const root of shadows) root.traverse(o => o.layers.disable(FIXED));
      renderer.render(this.scene, this.capture);
    } finally {
      this.display.visible = true;
      this.room.onAfterRender = THREE.Scene.prototype.onAfterRender;
      for (const root of [...fixed, ...shadows]) root.traverse(o => o.layers.disable(FIXED));
      renderer.setRenderTarget(previous);
      renderer.shadowMap.needsUpdate = true;
    }
    this.dirty = false;
    return true;
  }

  /** Check the projected corners before drawing. The intersection used by the shader
   * lies on the counter or the back wall, whichever the ray meets first. */
  covers(eye: THREE.PerspectiveCamera): boolean {
    if (this.dirty) return false;
    this.projected.copy(eye.matrixWorld).setPosition(0, 0, 0).multiply(eye.projectionMatrixInverse);
    for (const x of [-1, 1]) for (const y of [-1, 1]) {
      const p = this.corner.set(x, y, 0).applyMatrix4(this.projected);
      const invT = Math.max(p.y / (COUNTER_Y - eye.position.y), p.z / (BACK_Z - eye.position.z));
      if (invT <= 0) return false;
      p.multiplyScalar(1 / invT).add(eye.position).project(this.capture);
      if (p.z > 1 || Math.abs(p.x) > 0.998 || Math.abs(p.y) > 0.998) return false;
    }
    return true;
  }

  render(renderer: THREE.WebGLRenderer, eye: THREE.PerspectiveCamera): void {
    renderer.render(this.room, eye);
    const background = this.scene.background;
    const clear = renderer.autoClear;
    try {
      this.scene.background = null;
      renderer.autoClear = false;
      for (const root of this.fixed) {
        if (!root.visible) continue;
        this.hidden.push(root);
        root.visible = false;
      }
      // Alternate the full-size shadow maps during continuous motion. Changes
      // of scene and the final pose refresh the entire set together.
      if (this.stagger && renderer.shadowMap.needsUpdate && this.casters.length) {
        for (let i = 0; i < this.casters.length; i++) {
          this.casters[i].shadow!.autoUpdate = i === this.nextLight;
        }
        this.nextLight = (this.nextLight + 1) % this.casters.length;
      }
      renderer.render(this.scene, eye);
    } finally {
      for (const light of this.casters) light.shadow!.autoUpdate = true;
      for (const root of this.hidden) root.visible = true;
      this.hidden.length = 0;
      this.scene.background = background;
      renderer.autoClear = clear;
    }
  }

  dispose(): void {
    this.target.dispose();
    this.display.geometry.dispose();
    this.display.material.dispose();
  }
}
