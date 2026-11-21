import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { buildLighting } from './restaurant';

// The lanterns hanging in the back corners, behind the far seats, light the players there on both quality tiers.
test('the back-corner lanterns are light sources on both tiers', () => {
  for (const quality of ['high', 'low'] as const) {
    const scene = new THREE.Scene();
    buildLighting(scene, quality);
    const points = scene.children.filter((o): o is THREE.PointLight => o instanceof THREE.PointLight);
    for (const x of [-7.2, 7.2]) {
      const light = points.find((p) => Math.hypot(p.position.x - x, p.position.z + 6.5) < 0.01);
      assert.ok(light, `${quality}: no light at the lantern (${x}, -6.5)`);
      assert.ok(light.intensity > 0, `${quality}: lantern (${x}, -6.5) gives no light`);
    }
  }
});
