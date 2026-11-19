// On the dev server: await (await import('/scripts/render-avatar-icons.js')).default()
// Renders each seat buddy (as it sits at the table, without its name tag) on a transparent 256 x 256 canvas and
// resolves { [avatar]: dataUrl }. Save each PNG to public/avatars/<avatar>.png.
export default async function renderAvatarIcons({ size = 256 } = {}) {
  const THREE = await import("three");
  const { AVATARS } = await import("/src/shared/avatars.ts");
  const { SeatAvatar, speakerTexture } = await import("/src/client/seat-avatar.ts");
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(size, size);
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight("#fff8e5", "#879e82", 2));
  const light = new THREE.DirectionalLight("#fff1d5", 3);
  light.position.set(3, 5, 6);
  scene.add(light);
  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 50);
  const badge = speakerTexture();
  const out = {};
  for (const id of AVATARS) {
    const buddy = new SeatAvatar(id, "", badge, 0);
    // Idle pose at rest: no breathing or hop, facing the camera.
    buddy.update(1, 0, 0);
    buddy.root.rotation.y = Math.PI;
    buddy.root.traverse((o) => {
      if (o instanceof THREE.Sprite) o.visible = false;
    });
    scene.add(buddy.root);
    buddy.root.updateMatrixWorld(true);
    const box = new THREE.Box3();
    buddy.root.traverse((o) => {
      if (o instanceof THREE.Mesh && o.visible && !(o.material instanceof THREE.MeshBasicMaterial)) box.expandByObject(o);
    });
    const center = box.getCenter(new THREE.Vector3());
    const extent = box.getSize(new THREE.Vector3());
    const radius = Math.max(extent.x, extent.y) * 0.74;
    const dist = radius / Math.tan(THREE.MathUtils.degToRad(13));
    camera.position.set(center.x, center.y + dist * 0.22, center.z + dist);
    camera.lookAt(center);
    renderer.render(scene, camera);
    out[id] = renderer.domElement.toDataURL("image/png");
    buddy.dispose();
  }
  badge.dispose();
  renderer.dispose();
  return out;
}
