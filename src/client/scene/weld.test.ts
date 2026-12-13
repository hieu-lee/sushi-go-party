import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { batchMesh, weldVertices } from './weld';

/** Every triangle corner's attribute values, in draw order, as raw float bits (so -0 and 0 differ). */
function corners(g: THREE.BufferGeometry): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  const count = g.index ? g.index.count : g.getAttribute('position').count;
  for (const [name, a] of Object.entries(g.attributes)) {
    const bits = new Uint32Array((a.array as Float32Array).buffer, (a.array as Float32Array).byteOffset, a.count * a.itemSize);
    const values: number[] = [];
    for (let i = 0; i < count; i++) {
      const v = g.index ? g.index.getX(i) : i;
      for (let c = 0; c < a.itemSize; c++) values.push(bits[v * a.itemSize + c] ?? -1);
    }
    out[name] = values;
  }
  return out;
}

describe('weldVertices', () => {
  it('draws a split box from its 24 distinct vertices, every corner unchanged', () => {
    const split = new THREE.BoxGeometry(1, 2, 3).toNonIndexed();
    const before = corners(split);
    const welded = weldVertices(split);
    assert.equal(welded.getAttribute('position').count, 24);
    assert.equal(welded.index?.count, 36);
    assert.ok(welded.index?.array instanceof Uint16Array);
    assert.deepEqual(corners(welded), before);
  });

  it('keeps corners apart that differ in any attribute', () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -0, 1, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0.5, 0, 1], 2));
    const before = corners(g);
    const welded = weldVertices(g);
    // The second triangle repeats the first's first corner; its second differs in uv, its third in the sign of x.
    assert.equal(welded.getAttribute('position').count, 5);
    assert.deepEqual(Array.from(welded.index?.array ?? []), [0, 1, 2, 0, 3, 4]);
    assert.deepEqual(corners(welded), before);
  });

  it('remaps an existing index, sharing the vertices two merged parts repeat', () => {
    const joined = mergeGeometries([new THREE.BoxGeometry(1, 1, 1), new THREE.BoxGeometry(1, 1, 1), new THREE.BoxGeometry(2, 1, 1)]);
    assert.ok(joined);
    const before = corners(joined);
    const welded = weldVertices(joined);
    assert.equal(welded.getAttribute('position').count, 48);
    assert.equal(welded.index?.count, 108);
    assert.deepEqual(Array.from(welded.index?.array.slice(36, 42) ?? []), Array.from(welded.index?.array.slice(0, 6) ?? []));
    assert.deepEqual(corners(welded), before);
  });

  it('returns a geometry it cannot rewrite exactly as it is', () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    g.setAttribute('color', new THREE.Uint8BufferAttribute([255, 0, 0, 255, 0, 0, 255, 0, 0], 3, true));
    assert.equal(weldVertices(g), g);
  });

  it('uses a 32-bit index beyond 65536 distinct vertices', () => {
    const n = 70000 * 3;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(Float32Array.from({ length: n * 3 }, (_, i) => i), 3));
    const welded = weldVertices(g);
    assert.ok(welded.index?.array instanceof Uint32Array);
    assert.equal(welded.getAttribute('position').count, n);
  });
});

it('drops unused batch UVs but keeps them for bump maps and custom shaders', () => {
  const batch = (material: THREE.Material) => batchMesh(new THREE.BoxGeometry(), material).geometry;
  assert.equal(batch(new THREE.MeshStandardMaterial()).hasAttribute('uv'), false);
  assert.equal(batch(new THREE.MeshPhysicalMaterial({ bumpMap: new THREE.Texture() })).getAttribute('uv').count, 24);
  assert.equal(batch(new THREE.ShaderMaterial()).getAttribute('uv').count, 24);
});
