import * as THREE from 'three';
import { ALL_LANTERNS, BACK_Z, CEILING_Y, FLOOR_Y, FRONT_Z } from './geometry';

// An ambient cube at each grid point, stored as positive and negative XYZ irradiance.
// All the paper lanterns emit the same colour, so six scalar channels suffice.
const NX = 81, NY = 33, NZ = 89;
const span = new THREE.Vector3(28, CEILING_Y - FLOOR_Y, FRONT_Z - BACK_Z);
const origin = new THREE.Vector3(-14, FLOOR_Y, BACK_Z);

type Fill = readonly [number, number, number];

export function bakeFill(lamps: readonly Fill[], colour: string, depths: THREE.DepthTexture[]): {
  apply: (material: THREE.MeshStandardMaterial) => void;
  dispose: () => void;
} {
  let lighting = fillShader();
  if (depths.length) {
    const sample = 'getShadow( spotShadowMap';
    if (!lighting.includes(sample)) throw new Error('Update baked lighting for three.js spot shadows');
    lighting = lighting.replace(sample, 'softShadow( softMaps');
  }
  const positive = new Float32Array(NX * NY * NZ * 4);
  const negative = new Float32Array(positive.length);
  for (const [index, power, range] of lamps) {
    const [x, y, z] = ALL_LANTERNS[index];
    const radius2 = range * range;
    for (let k = 0; k < NZ; k++) {
      const dz = z - (origin.z + k * span.z / (NZ - 1));
      for (let j = 0; j < NY; j++) {
        const dy = y - 0.1 - (origin.y + j * span.y / (NY - 1));
        const yz = dy * dy + dz * dz;
        if (radius2 && yz >= radius2) continue;
        for (let i = 0; i < NX; i++) {
          const dx = x - (origin.x + i * span.x / (NX - 1));
          const d2 = dx * dx + yz;
          if (radius2 && d2 >= radius2) continue;
          // three's inverse-square falloff and smooth cutoff, times a unit direction.
          // No receiving surface lies inside the lantern shade.
          const cutoff = radius2 ? 1 - (d2 / radius2) ** 2 : 1;
          const weight = power * cutoff * cutoff / (Math.max(0.16, d2) * Math.sqrt(Math.max(0.16, d2)));
          const at = 4 * ((k * NY + j) * NX + i);
          (dx > 0 ? positive : negative)[at] += Math.abs(dx) * weight;
          (dy > 0 ? positive : negative)[at + 1] += Math.abs(dy) * weight;
          (dz > 0 ? positive : negative)[at + 2] += Math.abs(dz) * weight;
        }
      }
    }
  }
  const texture = (data: Float32Array): THREE.Data3DTexture => {
    const tex = new THREE.Data3DTexture(Uint16Array.from(data, THREE.DataUtils.toHalfFloat), NX, NY, NZ);
    tex.type = THREE.HalfFloatType;
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  };
  const pos = texture(positive), neg = texture(negative);
  const uniforms = {
    fillPos: { value: pos }, fillNeg: { value: neg }, fillColor: { value: new THREE.Color(colour) },
    fillScale: { value: new THREE.Vector3(1 - 1 / NX, 1 - 1 / NY, 1 - 1 / NZ).divide(span) },
    fillOrigin: { value: origin.clone().addScaledVector(span, 0.5) },
  };
  return {
    apply(m) {
      m.customProgramCacheKey = () => depths.length ? 'baked-fill-pcf' : 'baked-fill';
      m.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms);
        if (depths.length) {
          shader.uniforms.softMaps = { value: depths };
          shader.fragmentShader = shader.fragmentShader.replace('#include <shadowmap_pars_fragment>',
            '#include <shadowmap_pars_fragment>\n' + softShadows);
        }
        shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>', lighting)
          .replace('#include <common>', `#include <common>
            uniform highp sampler3D fillPos, fillNeg;
            uniform vec3 fillColor, fillScale, fillOrigin;`);
      };
    },
    dispose() { pos.dispose(); neg.dispose(); },
  };
}

// Keep the live spotlights, their soft shadows and the reflected environment.
// Read after lighting.ts installs its back-facing light test.
function fillShader(): string {
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  const points = chunk.indexOf('#if ( NUM_POINT_LIGHTS > 0 )');
  const spots = chunk.indexOf('#if ( NUM_SPOT_LIGHTS > 0 )');
  if (points < 0 || spots < points) throw new Error('Update baked lighting for three.js lights_fragment_begin');
  return chunk.slice(0, points) + /* glsl */ `
    vec3 xyz = cameraPosition + geometryPosition * mat3(viewMatrix);
    vec3 uvw = (xyz - fillOrigin) * fillScale + 0.5;
    vec3 n = geometryNormal * mat3(viewMatrix);
    vec3 irradianceXYZ = mix(texture(fillNeg, uvw).rgb, texture(fillPos, uvw).rgb, step(0., n));
    reflectedLight.directDiffuse += BRDF_Lambert(material.diffuseColor) * fillColor * dot(n * n, irradianceXYZ);
  ` + chunk.slice(spots);
}

// Three's soft PCF kernel has separable weights [1-f, 1, 1, f] per axis.
// Pair adjacent taps at their weighted centre. Each hardware comparison then
// interpolates four depth tests, reproducing the 4x4 kernel in four reads.
const softShadows = /* glsl */ `
#if defined(USE_SHADOWMAP) && NUM_SPOT_LIGHT_SHADOWS > 0
uniform highp sampler2DShadow softMaps[ NUM_SPOT_LIGHT_SHADOWS ];
float softShadow(highp sampler2DShadow tex, vec2 size, float intensity, float bias, float radius, vec4 coord) {
  vec3 p = coord.xyz / coord.w;
  p.z += bias;
  if (any(lessThan(p.xy, vec2(0.))) || any(greaterThan(p, vec3(1.)))) return 1.;
  vec2 f = fract(p.xy * size + .5);
  vec2 base = p.xy - f / size;
  vec2 a = 2. - f, b = 1. + f;
  vec2 lo = base + (1. / a - 1.) / size;
  vec2 hi = base + (2. - 1. / b) / size;
  float s = a.x * a.y * texture(tex, vec3(lo, p.z))
          + b.x * a.y * texture(tex, vec3(hi.x, lo.y, p.z))
          + a.x * b.y * texture(tex, vec3(lo.x, hi.y, p.z))
          + b.x * b.y * texture(tex, vec3(hi, p.z));
  return mix(1., s / 9., intensity);
}
#endif
`;
