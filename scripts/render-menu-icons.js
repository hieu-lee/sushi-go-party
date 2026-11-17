// On the dev server: await (await import('/scripts/render-menu-icons.js')).default()
// Export the canvas with toDataURL("image/png") to retain alpha, then run crop-menu-icons.py.
export default async function renderMenuIcons({ detail = "high" } = {}) {
  const THREE = await import("three");
  const { DISHES } = await import("/src/game/catalog.ts");
  const { createFood, releaseFood, disposeFoodResources } =
    await import("/src/client/food.ts");
  const entries = Object.values(DISHES).flatMap((dish) => [
    { type: dish.key, variant: undefined, file: dish.key },
    ...dish.variants.map((v) => ({
      type: dish.key,
      variant: v.variant,
      file: `${dish.key}-${v.variant}`,
    })),
  ]);
  entries.push({ type: "flipped", variant: undefined, file: "flipped" });
  const cell = { width: 200, height: 180 };
  const columns = 6;
  const rows = Math.ceil(entries.length / columns);
  const renderer = new THREE.WebGLRenderer({
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: true,
  });
  renderer.setSize(cell.width * columns, cell.height * rows);
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x000000, 0);
  renderer.setScissorTest(true);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  document.body.innerHTML = "";
  document.body.style.cssText = "margin:0;background:#eee5d0";
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight("#fff8e5", "#879e82", 2));
  const light = new THREE.DirectionalLight("#fff1d5", 3);
  light.position.set(3, 5, 4);
  scene.add(light);
  const camera = new THREE.PerspectiveCamera(
    32,
    cell.width / cell.height,
    0.01,
    100,
  );
  entries.forEach((entry, index) => {
    const food = createFood(entry.type, entry.variant, { detail });
    scene.add(food);
    const box = new THREE.Box3().setFromObject(food);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    camera.position
      .copy(center)
      .add(new THREE.Vector3(size * 0.9, size * 0.6, size * 1.3));
    camera.lookAt(center);
    const x = (index % columns) * cell.width;
    const y = (rows - Math.floor(index / columns) - 1) * cell.height;
    renderer.setViewport(x, y, cell.width, cell.height);
    renderer.setScissor(x, y, cell.width, cell.height);
    renderer.render(scene, camera);
    releaseFood(food);
  });
  window.addEventListener(
    "pagehide",
    () => {
      renderer.dispose();
      disposeFoodResources();
    },
    { once: true },
  );
  return { columns, cell, entries, detail };
}
