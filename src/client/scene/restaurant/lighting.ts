/**
 * Nighttime lantern lighting, environment map (PMREM), and Three.js direct-light culling patch.
 */
import * as THREE from 'three';
import { bakeFill } from './fill-light';
import type { Quality } from '../post';
import { ALL_LANTERNS, COUNTER_Y, LANTERNS } from './geometry';

// Environment and lights

/**
 * Lanterns that cast the room's shadows at night: [index into ALL_LANTERNS, luminous intensity (candela), where the pool
 * falls, cone half-angle]. Each shines down as a soft-edged shadowed spot: the one over the belt onto the guest's tray,
 * the two over the curved counter ends across the guests' places (side light that models the food). Touch and small
 * screens keep the first and light the others as shadowless fill.
 */
const SHADOW_LANTERNS: readonly (readonly [number, number, readonly [number, number, number], number])[] = [
  [1, 95, [0, COUNTER_Y, 3], 0.55], [7, 90, [-1.2, COUNTER_Y, 4.6], 0.6], [8, 90, [1.2, COUNTER_Y, 4.6], 0.6],
];
/**
 * Shadowless fill lanterns [index, candela, range (0: unlimited)]: the island's outer pair and the back pair over the
 * chef's bar light the room; the back corners' pair, hanging over the far guests, warms only their corner (walls, seats,
 * the guests' backs), and so do the front four over the front of house (the room behind the guests). Fragments beyond a light's range skip it (LIT_ONLY), so the corners cost little elsewhere.
 */
const FILL_LANTERNS: readonly (readonly [number, number, number])[] = [[0, 12, 0], [2, 12, 0], [5, 10, 0], [6, 10, 0], [3, 24, 9], [4, 24, 9], [9, 8, 9], [10, 8, 9], [11, 8, 9], [12, 8, 9]];
/** Candela of a shadow lantern beyond the first on the low tier, where it is a shadowless point light. */
const LOW_TIER_SHADOW_FILL = 40;
/** Warm lamplight behind washi: warm, but white enough to keep the food's and the glazes' colours. */
const LANTERN_LIGHT = '#ffe2c4';
/** Radiance of the lantern-lit walls in the environment map (linear). */
const ENV_WALLS = 0.32;

/**
 * Image-based lighting for the room at night: dark wood all round, a little lighter on the guests' side where lanterns
 * hang over their places, and the lanterns as the only bright spots, so glaze and lacquer reflect the lanterns and the
 * soft ambient fill comes from them.
 */
export function createEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const env = new THREE.Scene();
  const owned: { dispose(): void }[] = [];
  const glow = (color: string, intensity: number, side: THREE.Side = THREE.DoubleSide): THREE.MeshBasicMaterial => {
    const m = new THREE.MeshBasicMaterial({ side });
    m.color.set(color).multiplyScalar(intensity);
    owned.push(m);
    return m;
  };
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): void => {
    owned.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    env.add(mesh);
  };
  add(new THREE.BoxGeometry(26, 9, 30), glow('#8f8070', ENV_WALLS, THREE.BackSide), 0, 2.9, 2);
  add(new THREE.PlaneGeometry(26, 30).rotateX(Math.PI / 2), glow('#4a3426', ENV_WALLS * 0.4), 0, 7.35, 2);
  add(new THREE.PlaneGeometry(26, 30).rotateX(-Math.PI / 2), glow('#5a4030', ENV_WALLS * 0.6), 0, -1.55, 2);
  // The guests' side of the room, lit by the lanterns over their places: soft fill on whatever faces the guest.
  add(new THREE.PlaneGeometry(26, 9), glow('#a08060', ENV_WALLS * 6), 0, 2.9, 12);
  const lantern = glow(LANTERN_LIGHT, 12);
  const lanternGeo = new THREE.SphereGeometry(0.46, 12, 8);
  owned.push(lanternGeo);
  for (const [x, y, z] of LANTERNS) {
    const mesh = new THREE.Mesh(lanternGeo, lantern);
    mesh.position.set(x, y, z);
    env.add(mesh);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(env, 0.035);
  pmrem.dispose();
  for (const r of owned) r.dispose();
  return target;
}

/**
 * Stand-in for createEnvironment's soft fill where half floats cannot be rendered (no environment map): the lanterns'
 * light bounced round the room, flat and warm, so faces turned away from every lantern are not crushed black.
 */
export function nightFill(): THREE.HemisphereLight {
  return new THREE.HemisphereLight('#a08060', '#3a281c', 0.75);
}

/**
 * three shades every light at every fragment, even where the light adds nothing: outside a spot's cone or a light's
 * range, in its shadow, on a surface turned away from it (and from it under the clearcoat too). The spots light only
 * the counter, so most of the room paid for BRDFs that came out black. Skipping those leaves every pixel as it was and
 * takes about a seventh off the scene draw, at the landing and seated alike. The chunk is three's, shared by the whole
 * page: a bench that loads another copy of src/client beside this one (a baseline) draws with the patch too, so a
 * baseline for lighting cost belongs in a page of its own.
 */
const DIRECT_LIGHT = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
const LIT_ONLY = 'if ( directLight.color != vec3( 0.0 ) && ( dot( geometryNormal, directLight.direction ) > 0.0 || dot( geometryClearcoatNormal, directLight.direction ) > 0.0 ) ) ';
if (!THREE.ShaderChunk.lights_fragment_begin.includes(LIT_ONLY)) {
  const loops = THREE.ShaderChunk.lights_fragment_begin.split(DIRECT_LIGHT);
  // Point, spot and directional: a three.js upgrade that reshapes them must not silently bring the cost back.
  if (loops.length !== 4) throw new Error('three.js lights_fragment_begin changed: update LIT_ONLY in lighting.ts');
  THREE.ShaderChunk.lights_fragment_begin = loops.join(LIT_ONLY + DIRECT_LIGHT);
}

/**
 * The lanterns are the room's only lights: warm pools with inverse-square falloff. The shadow lanterns shine down as
 * soft-edged spots that cast the shadows (one shadow map each), the fill lanterns light the walls and the edges.
 */
export function buildLighting(scene: THREE.Scene, quality: Quality): void {
  const high = quality === 'high';
  const shadowed = high ? SHADOW_LANTERNS : SHADOW_LANTERNS.slice(0, 1);
  // The low tier keeps the island's pair and the back corners' (range-limited, cheap elsewhere), not the chef's bar pair.
  const fill = high ? FILL_LANTERNS : [...SHADOW_LANTERNS.slice(1).map(([i]) => [i, LOW_TIER_SHADOW_FILL, 0] as const), ...FILL_LANTERNS.slice(0, 2), ...FILL_LANTERNS.slice(4)];
  shadowed.forEach(([index, candela, at, angle], i) => {
    const [x, y, z] = ALL_LANTERNS[index];
    const spot = new THREE.SpotLight(LANTERN_LIGHT, candela, 0, angle, 1, 2);
    spot.position.set(x, y - 0.2, z);
    spot.target.position.set(...at);
    spot.castShadow = true;
    const size = high && i === 0 ? 2048 : 1024;
    spot.shadow.mapSize.set(size, size);
    spot.shadow.camera.near = 0.5;
    spot.shadow.camera.far = 16;
    spot.shadow.bias = -0.00005;
    spot.shadow.normalBias = 0.003;
    scene.add(spot, spot.target);
  });
  for (const [index, candela, range] of fill) {
    const [x, y, z] = ALL_LANTERNS[index];
    const light = new THREE.PointLight(LANTERN_LIGHT, candela, range, 2);
    light.position.set(x, y - 0.1, z);
    scene.add(light);
  }
}


/** Bake diffuse fill on the set only. Leave metal, glass, glossy glazes and the
 * food on the full shader, where the individual lantern reflections matter. */
export function lightRestaurant(scene: THREE.Scene, hardwareShadows = false) {
  // Three sorts shadowed spots first, stably. All our spots cast shadows and
  // have no cookie, so their uniform order is the order they joined the scene.
  const spots = scene.children.filter((o): o is THREE.SpotLight => o instanceof THREE.SpotLight && o.castShadow);
  const depths = hardwareShadows ? spots.map(({ shadow }) => {
    const { x, y } = shadow.mapSize;
    const depthTexture = new THREE.DepthTexture(x, y);
    depthTexture.compareFunction = THREE.LessEqualCompare;
    depthTexture.minFilter = depthTexture.magFilter = THREE.LinearFilter;
    // Keep Three's packed colour attachment for materials with custom shaders.
    shadow.map = new THREE.WebGLRenderTarget(x, y, {
      depthTexture, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    });
    shadow.camera.updateProjectionMatrix();
    return depthTexture;
  }) : [];
  const fill = bakeFill(FILL_LANTERNS, LANTERN_LIGHT, depths);
  const apply = (o: THREE.Object3D): void => {
    if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial &&
        !o.material.transparent && o.material.metalness < 0.5 && o.material.roughness >= 0.3) fill.apply(o.material);
  };
  scene.traverse(apply);
  // The integrated GPU also uses the volume on the moving dishes. The three key
  // lights, including their clearcoat highlights, and the environment remain live.
  const lightDish = (root: THREE.Object3D): void => {
    root.traverse(o => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial &&
          !o.material.transparent && o.material.metalness < 0.5 &&
          o.material.onBeforeCompile === THREE.Material.prototype.onBeforeCompile) fill.apply(o.material);
    });
  };
  return {
    lightDish,
    dispose() {
      fill.dispose();
      for (const spot of spots) spot.shadow.dispose();
    },
  };
}
