import * as THREE from 'three';

/**
 * Shares the vertices of a geometry that are equal bit for bit (every attribute), behind an index. Merged set pieces
 * and dish models carry many such copies: corners split per triangle, seams of lathes and spheres, flat-shaded
 * faces meeting at an edge with the same normal. Every triangle corner keeps exactly the values it had and the
 * triangles keep their order, so the mesh draws the same pixels and measures the same bounds; what goes is the copies,
 * held twice (in memory and on the GPU), and the vertex shading they cost in every pass that draws the mesh (colour
 * and each shadow map). The input is disposed and must not be used again. A geometry this
 * cannot rewrite exactly (interleaved or non-float attributes, morph targets) is returned as it is.
 */
export function weldVertices(g: THREE.BufferGeometry): THREE.BufferGeometry {
  if (Object.keys(g.morphAttributes).length > 0) return g;
  const attributes = Object.entries(g.attributes);
  const count = g.getAttribute('position').count;
  let stride = 0;
  for (const [, a] of attributes) {
    if (!(a instanceof THREE.BufferAttribute) || !(a.array instanceof Float32Array) || a.count !== count) return g;
    stride += a.itemSize;
  }
  // Each vertex's bits side by side, so hashing and comparing run over one contiguous row.
  const rows = new Uint32Array(count * stride);
  let offset = 0;
  for (const [, a] of attributes) {
    const size = a.itemSize, bits = new Uint32Array(a.array.buffer, a.array.byteOffset, count * size);
    for (let v = 0, from = 0, to = offset; v < count; v++, to += stride) for (let c = 0; c < size; c++) rows[to + c] = bits[from++]!;
    offset += size;
  }
  // Open addressing over the vertices kept so far, at most half full; an FNV-1a hash of each row.
  let capacity = 1;
  while (capacity < count * 2) capacity <<= 1;
  const mask = capacity - 1;
  const table = new Int32Array(capacity).fill(-1);
  const kept = new Uint32Array(count);
  const remap = new Uint32Array(count);
  let unique = 0;
  for (let v = 0, row = 0; v < count; v++, row += stride) {
    let hash = 0x811c9dc5;
    for (let c = 0; c < stride; c++) hash = Math.imul(hash ^ rows[row + c]!, 0x01000193);
    for (let slot = hash & mask; ; slot = (slot + 1) & mask) {
      const id = table[slot]!;
      if (id === -1) {
        table[slot] = unique;
        kept[unique] = v;
        remap[v] = unique++;
        break;
      }
      const other = kept[id]! * stride;
      let c = 0;
      while (c < stride && rows[other + c] === rows[row + c]) c++;
      if (c === stride) {
        remap[v] = id;
        break;
      }
    }
  }
  const out = new THREE.BufferGeometry();
  offset = 0;
  for (const [name, a] of attributes) {
    const size = a.itemSize, copy = new Uint32Array(unique * size);
    for (let i = 0, to = 0; i < unique; i++) {
      const from = kept[i]! * stride + offset;
      for (let c = 0; c < size; c++) copy[to++] = rows[from + c]!;
    }
    out.setAttribute(name, new THREE.BufferAttribute(new Float32Array(copy.buffer), size, a.normalized));
    offset += size;
  }
  const source = g.index?.array;
  const corners = unique > 65535 ? new Uint32Array(source?.length ?? count) : new Uint16Array(source?.length ?? count);
  if (source) for (let i = 0; i < source.length; i++) corners[i] = remap[source[i]!]!;
  else corners.set(remap);
  out.setIndex(new THREE.BufferAttribute(corners, 1));
  for (const group of g.groups) out.addGroup(group.start, group.count, group.materialIndex);
  out.setDrawRange(g.drawRange.start, g.drawRange.count);
  g.dispose();
  return out;
}
