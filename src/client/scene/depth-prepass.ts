import * as THREE from 'three';

// Reserved for the depth pass. Normal renders, shadow maps and raycasts use layer zero.
const DEPTH_LAYER = 1;

/** Only solid surfaces whose depth the stock depth shader reproduces. In particular,
 * a faded hero, glass dome, sprite or cutout must never occlude the food behind it. */
function markSolid(object: THREE.Object3D): void {
  if (!(object instanceof THREE.Mesh)) return;
  const m = object.material;
  if ((m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshBasicMaterial) &&
      m.visible && !m.transparent && m.depthWrite && m.depthTest && !m.polygonOffset &&
      m.side === THREE.FrontSide && !m.alphaTest && !m.alphaHash && !m.wireframe &&
      !(m instanceof THREE.MeshPhysicalMaterial && m.transmission) &&
      !(m instanceof THREE.MeshStandardMaterial && m.displacementMap) && object.layers.isEnabled(0)) {
    object.layers.enable(DEPTH_LAYER);
  } else {
    object.layers.disable(DEPTH_LAYER);
  }
}

/** Fill the existing depth attachment cheaply before paying for the restaurant's
 * thirteen lights. The colour pass still draws the real materials at native size. */
export class DepthPrepass {
  readonly material = new THREE.MeshDepthMaterial({ colorWrite: false });

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    const mask = camera.layers.mask;
    const shadows = renderer.shadowMap.needsUpdate;
    const override = scene.overrideMaterial;
    const clearDepth = renderer.autoClearDepth;
    const sort = renderer.sortObjects;
    // Recheck on every draw: meshes swap materials as they fade, and dishes are pooled.
    scene.traverseVisible(markSolid);
    try {
      camera.layers.set(DEPTH_LAYER);
      scene.overrideMaterial = this.material;
      renderer.sortObjects = false;
      // Shadow autoUpdate is off. Leave the one requested update for the complete scene.
      renderer.shadowMap.needsUpdate = false;
      renderer.render(scene, camera);
    } finally {
      camera.layers.mask = mask;
      scene.overrideMaterial = override;
      renderer.sortObjects = sort;
      renderer.shadowMap.needsUpdate = shadows;
    }
    try {
      renderer.autoClearDepth = false;
      renderer.render(scene, camera);
    } finally {
      renderer.autoClearDepth = clearDepth;
    }
  }
}
