import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { POST_PATIENCE } from './constants';
import { DepthPrepass } from './depth-prepass';
import { PostBudget, rendererProfile } from './post-budget';
import { TrayView } from './tray-view';
import { RestaurantView } from './restaurant-view';
import { buildLighting, lightRestaurant } from './restaurant/lighting';

test('slow rendering needs sustained misses, with a fresh window after each change', () => {
  const budget = new PostBudget();
  for (const gap of [1, ...Array<number>(POST_PATIENCE - 1).fill(1 / 30)]) assert.equal(budget.overBudget(gap), false);
  for (let i = 0; i < POST_PATIENCE - 1; i++) assert.equal(budget.overBudget(0.1), false);
  budget.reset();
  for (let i = 0; i < POST_PATIENCE * 2; i++) assert.equal(budget.overBudget(0.1), (i + 1) % POST_PATIENCE === 0);
  budget.stop();
  for (let i = 0; i < POST_PATIENCE; i++) assert.equal(budget.overBudget(0.1), false);
});

test('a reload only resumes a recent fallback for this drawing size, with storage optional', () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const budget = new PostBudget();
  let record = '';
  try {
    const storage = { getItem: () => record, setItem: (_: string, value: string) => { record = value; } };
    Object.defineProperty(globalThis, 'sessionStorage', { value: storage, configurable: true });
    budget.remember('1920x877', 2);
    assert.equal(new PostBudget().restore('1920x877'), 2);
    assert.equal(budget.restore('1280x585'), 0);
    record = '1920x877:1:3';
    assert.equal(budget.restore('1920x877'), 0);
    record = '1920x877:' + Date.now() + ':999';
    assert.equal(budget.restore('1920x877'), 0);
    Object.defineProperty(globalThis, 'sessionStorage', { get() { throw new Error('blocked'); } });
    budget.remember('1920x877', 1);
    assert.equal(budget.restore('1920x877'), 0);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'sessionStorage', saved);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});

test('only solid surfaces write early depth, even across material changes, with a single full shadow pass', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), pass = new DepthPrepass();
  const solid = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  const hidden = new THREE.Mesh(solid.geometry, new THREE.MeshBasicMaterial({ visible: false }));
  const glass = new THREE.Mesh(solid.geometry, new THREE.MeshPhysicalMaterial({ transparent: true }));
  const cutout = new THREE.Mesh(solid.geometry, new THREE.MeshStandardMaterial({ alphaTest: 0.5 }));
  const mat = new THREE.Mesh(solid.geometry, new THREE.MeshStandardMaterial({ polygonOffset: true }));
  scene.add(solid, glass, hidden, cutout, mat);
  let passes = 0;
  const renderer = {
    shadowMap: { needsUpdate: true }, autoClearDepth: true, sortObjects: true,
    render() {
      passes++;
      if (scene.overrideMaterial) {
        assert.equal(scene.overrideMaterial, pass.material);
        assert.equal(this.shadowMap.needsUpdate, false);
        assert.equal(camera.layers.test(solid.layers), !solid.material.transparent);
        for (const mesh of [glass, hidden, cutout, mat]) assert.equal(camera.layers.test(mesh.layers), false);
      } else {
        assert.equal(this.shadowMap.needsUpdate, true);
        assert.equal(this.autoClearDepth, false);
        assert.equal(this.sortObjects, true);
        assert.equal(camera.layers.mask, 1);
      }
    },
  };
  pass.render(renderer as unknown as THREE.WebGLRenderer, scene, camera);
  solid.material.transparent = true;
  pass.render(renderer as unknown as THREE.WebGLRenderer, scene, camera);
  assert.equal(passes, 4);
  assert.equal(renderer.autoClearDepth, true);
  renderer.render = () => { throw new Error('driver'); };
  assert.throws(() => pass.render(renderer as unknown as THREE.WebGLRenderer, scene, camera), /driver/);
  assert.equal(camera.layers.mask, 1);
  assert.equal(scene.overrideMaterial, null);
  assert.equal(renderer.shadowMap.needsUpdate, true);
  assert.equal(renderer.sortObjects, true);
});

test('baked fill replaces only diffuse set lighting, preserving the live spots and reflections', () => {
  const room = new THREE.Scene();
  const wood = new THREE.MeshStandardMaterial({ roughness: 0.6 });
  const metal = new THREE.MeshStandardMaterial({ metalness: 1 });
  const glass = new THREE.MeshPhysicalMaterial({ transparent: true });
  const box = new THREE.BoxGeometry();
  for (const m of [wood, metal, glass]) room.add(new THREE.Mesh(box, m));
  buildLighting(room, 'high');
  const { lightDish, dispose: release } = lightRestaurant(room, true);
  const glaze = new THREE.MeshPhysicalMaterial({ roughness: 0.22, clearcoat: 1 });
  room.add(new THREE.Mesh(box, glaze));
  lightDish(room);
  assert.equal(glaze.customProgramCacheKey(), 'baked-fill-pcf');
  for (const m of [glass, metal]) assert.equal(m.onBeforeCompile, THREE.Material.prototype.onBeforeCompile);
  const shader = { uniforms: {}, fragmentShader: THREE.ShaderLib.standard.fragmentShader } as Parameters<typeof wood.onBeforeCompile>[0];
  wood.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  const depths = shader.uniforms.softMaps.value as THREE.DepthTexture[];
  assert.deepEqual(depths.map(d => d.image.width), [2048, 1024, 1024]);
  assert.ok(depths.every(d => d.compareFunction === THREE.LessEqualCompare && d.minFilter === THREE.LinearFilter));
  assert.match(shader.fragmentShader, /softShadow\( softMaps/);
  assert.match(shader.fragmentShader, /spotLights\[/);
  assert.doesNotMatch(shader.fragmentShader, /pointLights\[/);
  assert.match(shader.fragmentShader, /lights_fragment_maps/);
  let disposed = 0;
  for (const name of ['fillPos', 'fillNeg']) {
    const tex = shader.uniforms[name].value as THREE.Data3DTexture;
    assert.ok(tex.image.data?.some((v: number) => v > 0));
    tex.addEventListener('dispose', () => disposed++);
  }
  release();
  assert.equal(disposed, 2);
});

for (const height of [877, 1080]) test('tray view excludes private food, rejects partial or out-of-bounds views, and releases the live layer at 1920x' + height, () => {
  const scene = new THREE.Scene(), eye = new THREE.PerspectiveCamera(54, 1920 / height, 0.1, 60);
  const tray = new THREE.Group(), dish = new THREE.Mesh(), room = new THREE.Mesh();
  tray.add(dish);
  scene.add(tray, room);
  const seat = eye.matrixWorld.clone();
  assert.equal(TrayView.create(scene, eye, 3840, 2160), null);
  const view = TrayView.create(scene, eye, 1920, height);
  assert.ok(view);
  let target: THREE.WebGLRenderTarget | null = null;
  let strips = 0;
  const renderer = {
    autoClear: true,
    getContext: () => ({ isContextLost: () => false, checkFramebufferStatus: () => 1, FRAMEBUFFER_COMPLETE: 1 }),
    setRenderTarget(t: THREE.WebGLRenderTarget | null) { target = t; },
    render(root: THREE.Scene, camera: THREE.Camera) {
      if (target) {
        assert.ok(target.width * target.height <= 7_000_000);
        assert.equal(tray.visible, false);
        assert.equal(room.visible, true);
        strips++;
      } else if (root === scene) {
        assert.equal(camera.layers.test(dish.layers), true);
        assert.equal(camera.layers.test(room.layers), false);
        assert.equal(this.autoClear, false);
      }
    },
  };
  const gl = renderer as unknown as THREE.WebGLRenderer;
  while (!view.ready && strips < 32) {
    assert.equal(view.covers(eye), false);
    assert.ok(view.prepare(gl, seat, [tray], () => {}, eye));
    assert.equal(tray.visible, true);
    assert.equal(target, null);
  }
  assert.ok(strips > 1 && view.covers(eye));
  eye.rotation.y = 0.2;
  eye.updateMatrixWorld();
  assert.equal(view.covers(eye), true);
  view.render(gl, eye);
  assert.equal(eye.layers.mask, 1);
  assert.equal(renderer.autoClear, true);
  eye.rotation.y = Math.PI;
  eye.updateMatrixWorld();
  assert.equal(view.covers(eye), false);
  view.invalidate();
  assert.equal(dish.layers.mask, 1);
  assert.equal(view.ready, false);
  renderer.render = () => { throw new Error('driver'); };
  assert.throws(() => view.prepare(gl, seat, [tray], () => {}, eye), /driver/);
  assert.equal(tray.visible, true);
  assert.equal(target, null);
  view.dispose();
  assert.equal(dish.layers.mask, 1);
});

test('software renderers skip post, while hardware keeps its measured budget', () => {
  const profile = (name: string | null) => rendererProfile({
    getExtension: () => name && { UNMASKED_RENDERER_WEBGL: 1 },
    getParameter: () => name,
  } as unknown as WebGLRenderingContext);
  assert.equal(profile('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)'), 'software');
  assert.equal(profile('llvmpipe (LLVM 17.0.6, 256 bits)'), 'software');
  assert.equal(profile('ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00003EA0) Direct3D11 vs_5_0 ps_5_0, D3D11)'), 'fxaa');
  assert.equal(profile('Intel(R) UHD Graphics 620 OpenGL'), 'default');
  assert.equal(profile('ANGLE (Intel, Intel(R) UHD Graphics 770 Direct3D11)'), 'default');
  assert.equal(profile(null), 'default');
});

for (const seated of [false, true]) test('restaurant exposure stays public across motion and re-deals, seated=' + seated, () => {
  const scene = new THREE.Scene(), eye = new THREE.PerspectiveCamera(seated ? 54 : 50, 1920 / 877, 0.1, 80);
  const centre = new THREE.Vector3(0, 2.1, seated ? 8.16 : 9.48);
  const look = new THREE.Vector3(0, seated ? 0.4 : 0.75, seated ? 4.2 : 5.09);
  eye.position.copy(centre);
  eye.lookAt(look);
  if (!seated) eye.setViewOffset(1920, 877, 160, 0, 1920, 877);
  eye.updateMatrixWorld();
  const wall = new THREE.Mesh(), plate = new THREE.Mesh(), hand = new THREE.Group(), culled = new THREE.Mesh();
  culled.visible = false;
  const lights = [new THREE.SpotLight(), new THREE.SpotLight(), new THREE.SpotLight()];
  for (const l of lights) l.castShadow = true;
  hand.add(new THREE.Mesh());
  scene.add(wall, culled, plate, hand, ...lights);
  const exposures = new Set<THREE.WebGLRenderTarget>();
  const updated: number[] = [];
  let target: THREE.WebGLRenderTarget | null = null;
  let fail = false, complete = true;
  const renderer = {
    domElement: { width: 1920, height: 877 }, capabilities: { maxTextureSize: 8192 },
    autoClear: true, getRenderTarget: () => target,
    setRenderTarget(t: THREE.WebGLRenderTarget | null) { target = t; },
    getContext: () => ({ isContextLost: () => false, checkFramebufferStatus: () => Number(complete), FRAMEBUFFER_COMPLETE: 1 }),
    shadowMap: {
      needsUpdate: true,
      render(_lights: THREE.Light[], _scene: THREE.Scene, camera: THREE.Camera) {
        assert.ok(camera.layers.test(plate.layers));
        assert.ok(!camera.layers.test(hand.children[0].layers));
      },
    },
    render(root: THREE.Scene, camera: THREE.Camera) {
      if (root !== scene) {
        if (target) root.onAfterRender(gl, root, camera, null as never, null as never, null as never);
        return;
      }
      if (target) {
        exposures.add(target);
        assert.ok(camera.layers.test(wall.layers));
        assert.ok(!camera.layers.test(plate.layers));
        assert.ok(!camera.layers.test(hand.children[0].layers));
      } else {
        assert.equal(this.autoClear, false);
        assert.equal(wall.visible, false);
        assert.ok(camera.layers.test(hand.children[0].layers));
        assert.equal(hand.visible, true);
        updated.push(lights.findIndex(l => l.shadow.autoUpdate));
      }
      if (fail) throw new Error('driver');
    },
  };
  const gl = renderer as unknown as THREE.WebGLRenderer;
  const view = RestaurantView.create(gl, scene, eye, [wall, culled], seated);
  assert.ok(view);
  const prepare = () => view.prepare(gl, centre, look, [plate], () => {});
  assert.equal(view.covers(eye), false);
  complete = false;
  assert.equal(prepare(), false);
  assert.equal(target, null);
  complete = true;
  assert.ok(prepare() && view.covers(eye));
  if (seated) {
    eye.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), 0.3);
    eye.rotateX(-0.14);
  } else {
    eye.position.add(new THREE.Vector3(0.25, -0.12, 0));
    eye.lookAt(look);
  }
  eye.updateMatrixWorld();
  assert.ok(view.covers(eye));
  hand.clear().add(new THREE.Mesh());
  view.dirty = true;
  assert.equal(view.covers(eye), false);
  assert.ok(prepare() && view.covers(eye));
  assert.equal(exposures.size, 1);
  view.stagger = true;
  for (let i = 0; i < 3; i++) view.render(gl, eye);
  assert.deepEqual(updated, [0, 1, 2]);
  fail = true;
  assert.throws(() => view.render(gl, eye), /driver/);
  assert.ok(lights.every(l => l.shadow.autoUpdate));
  assert.ok(renderer.autoClear && wall.visible && !culled.visible);
  assert.throws(prepare, /driver/);
  assert.equal(target, null);
  for (const o of scene.children) assert.equal(o.layers.mask, 1);
  eye.rotateY(Math.PI);
  eye.updateMatrixWorld();
  assert.equal(view.covers(eye), false);
  view.dispose();
  renderer.domElement.width = 7680;
  assert.equal(RestaurantView.create(gl, scene, eye, [wall], seated), null);
});
