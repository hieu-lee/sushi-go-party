import * as THREE from 'three';
import { canvasTex, ISLAND_TOP, LANTERNS, rng } from './geometry';
import type { RestaurantKit } from './kit';

export function createAtmosphere(scene: THREE.Scene, kit: RestaurantKit, tea?: THREE.Object3D): { objects: THREE.Object3D[]; update(time: number, motion: number): void; dispose(): void } {
  const time = { value: 0 };
  const kettleSource = new THREE.Vector3(3.5, ISLAND_TOP + 0.35, 0.35);
  const teaSource = { value: new THREE.Vector3() };
  const teaVisible = { value: 0 };
  const smoke = canvasTex(64, 64, (ctx, w, h) => {
    for (const [x, y, radius, strength] of [[0.44, 0.63, 0.34, 0.67], [0.54, 0.49, 0.43, 0.65], [0.61, 0.34, 0.3, 0.53]]) {
      const gradient = ctx.createRadialGradient(x * w, y * h, 0, x * w, y * h, radius * w);
      gradient.addColorStop(0, `rgba(255,255,255,${strength})`);
      gradient.addColorStop(0.52, `rgba(255,255,255,${strength * 0.34})`);
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, w, h);
    }
  });
  smoke.wrapS = smoke.wrapT = THREE.ClampToEdgeWrapping;
  const wisps = new THREE.InstancedBufferGeometry();
  wisps.setIndex([0, 1, 2, 0, 2, 3]);
  wisps.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  wisps.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  wisps.setAttribute('wisp', new THREE.InstancedBufferAttribute(new Float32Array([
    0.01, 0, 0.19, 0, 0.36, 0, 0.53, 0, 0.71, 0, 0.86, 0,
    0.08, 1, 0.42, 1, 0.77, 1,
  ]), 2));
  wisps.instanceCount = tea ? 9 : 6;
  const steamMaterial = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { time, smoke: { value: smoke }, kettleSource: { value: kettleSource }, teaSource, teaVisible },
    vertexShader: /* glsl */`
      attribute vec2 wisp;
      uniform float time, teaVisible;
      uniform vec3 kettleSource, teaSource;
      varying vec2 vUv;
      varying float opacity, age;
      void main() {
        float seat = wisp.y;
        age = fract(time * mix(0.23, 0.19, seat) + wisp.x);
        float curl = age * 5.5 + wisp.x * 8.0;
        vec3 center = mix(kettleSource, teaSource, seat);
        center += vec3(sin(curl) * age * 0.16, age * mix(0.78, 0.39, seat), cos(curl) * age * 0.11);
        vec4 mv = viewMatrix * vec4(center, 1.0);
        float turn = sin(curl) * 0.38;
        mat2 rotation = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
        mv.xy += rotation * (position.xy * vec2(0.10 + age * 0.31, 0.19 + age * 0.40)) * mix(1.0, 0.67, seat);
        gl_Position = projectionMatrix * mv;
        opacity = smoothstep(0.0, 0.15, age) * (1.0 - smoothstep(0.25, 1.0, age)) * mix(0.31, 0.12 * teaVisible, seat);
        vUv = uv;
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D smoke;
      varying vec2 vUv;
      varying float opacity, age;
      void main() {
        vec2 uv = vUv;
        uv.x += sin(uv.y * 7.0 + age * 6.0) * 0.09;
        gl_FragColor = vec4(0.78, 0.73, 0.67, texture2D(smoke, uv).a * opacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const steam = new THREE.Mesh(wisps, steamMaterial);
  steam.name = 'restaurant-steam';
  // The vertex shader lays out the billboards in world space around their two emitters.
  steam.frustumCulled = false;
  steam.renderOrder = 1;

  const random = rng(289);
  const positions: number[] = [], seeds: number[] = [];
  for (const [x, y, z] of LANTERNS) {
    for (let i = 0; i < 6; i++) {
      positions.push(x + (random() - 0.5) * 3.1, y - 0.44 - random() * 2.15, z + (random() - 0.5) * 2.3);
      seeds.push(random());
    }
  }
  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  dustGeometry.setAttribute('seed', new THREE.Float32BufferAttribute(seeds, 1));
  dustGeometry.computeBoundingSphere();
  if (dustGeometry.boundingSphere) dustGeometry.boundingSphere.radius += 0.36;
  const dustMaterial = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { time, gold: { value: new THREE.Color('#ffe4b8') } },
    vertexShader: /* glsl */`
      attribute float seed;
      uniform float time;
      varying float opacity;
      void main() {
        float phase = seed * 31.4;
        vec3 drift = vec3(sin(time * 0.19 + phase) * 0.22, sin(time * 0.29 + phase) * 0.16, cos(time * 0.23 + phase) * 0.17);
        vec4 mv = modelViewMatrix * vec4(position + drift, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((15.0 + 8.0 * seed) / max(1.0, -mv.z), 1.3, 3.6);
        opacity = (0.25 + 0.10 * sin(time * 0.41 + phase)) * (1.0 - smoothstep(15.0, 27.0, -mv.z));
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 gold;
      varying float opacity;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float halo = 1.0 - smoothstep(0.04, 1.0, r);
        gl_FragColor = vec4(gold, opacity * halo * halo);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const dust = new THREE.Points(dustGeometry, dustMaterial);
  dust.name = 'restaurant-motes';
  scene.add(steam, dust);

  let disposed = false;
  const resources = kit.own({
    dispose() {
      if (disposed) return;
      disposed = true;
      scene.remove(steam, dust);
      wisps.dispose();
      steamMaterial.dispose();
      smoke.dispose();
      dustGeometry.dispose();
      dustMaterial.dispose();
    },
  });
  return {
    objects: [steam, dust],
    update(seconds, motion) {
      steam.visible = dust.visible = !disposed && motion > 0;
      if (!steam.visible) return;
      time.value = seconds;
      teaVisible.value = tea?.visible ? 1 : 0;
      if (teaVisible.value && tea) tea.localToWorld(teaSource.value.set(0, 0.51, 0));
    },
    dispose: resources.dispose,
  };
}
