import * as THREE from 'three';

/** Batch transforms are baked into the vertices. Only the parent (a plate, seat or dish) moves. */
export function batchMesh(joined: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
  const geometry = weldVertices(joined);
  // These built-in shaders only read UVs for maps. Keep them for custom shaders and all textured surfaces.
  if ((material instanceof THREE.MeshStandardMaterial || material instanceof THREE.MeshBasicMaterial)
      && material.onBeforeCompile === THREE.Material.prototype.onBeforeCompile
      && !Object.values(material).some((value) => value instanceof THREE.Texture)) {
    geometry.deleteAttribute('uv');
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.matrixAutoUpdate = false;
  return mesh;
}

const MAX_SCRATCH_ELEMENTS = 600_000;
let scratchRows = new Uint32Array(0);
let scratchTable = new Int32Array(0);
let scratchKept = new Uint32Array(0);
let scratchRemap = new Uint32Array(0);

function dedupeStride8(rows: Uint32Array, count: number, table: Int32Array, mask: number, kept: Uint32Array, remap: Uint32Array): number {
  let unique = 0;
  for (let v = 0, row = 0; v < count; v++, row += 8) {
    const r0 = rows[row]!, r1 = rows[row + 1]!, r2 = rows[row + 2]!, r3 = rows[row + 3]!;
    const r4 = rows[row + 4]!, r5 = rows[row + 5]!, r6 = rows[row + 6]!, r7 = rows[row + 7]!;
    let hash = 0x811c9dc5;
    hash = Math.imul(hash ^ r0, 0x01000193);
    hash = Math.imul(hash ^ r1, 0x01000193);
    hash = Math.imul(hash ^ r2, 0x01000193);
    hash = Math.imul(hash ^ r3, 0x01000193);
    hash = Math.imul(hash ^ r4, 0x01000193);
    hash = Math.imul(hash ^ r5, 0x01000193);
    hash = Math.imul(hash ^ r6, 0x01000193);
    hash = Math.imul(hash ^ r7, 0x01000193);
    for (let slot = hash & mask; ; slot = (slot + 1) & mask) {
      const id = table[slot]!;
      if (id === -1) {
        table[slot] = unique;
        kept[unique] = v;
        remap[v] = unique++;
        break;
      }
      const other = kept[id]! * 8;
      if (
        rows[other] === r0 && rows[other + 1] === r1 && rows[other + 2] === r2 && rows[other + 3] === r3 &&
        rows[other + 4] === r4 && rows[other + 5] === r5 && rows[other + 6] === r6 && rows[other + 7] === r7
      ) {
        remap[v] = id;
        break;
      }
    }
  }
  return unique;
}

function dedupeStride11(rows: Uint32Array, count: number, table: Int32Array, mask: number, kept: Uint32Array, remap: Uint32Array): number {
  let unique = 0;
  for (let v = 0, row = 0; v < count; v++, row += 11) {
    const r0 = rows[row]!, r1 = rows[row + 1]!, r2 = rows[row + 2]!, r3 = rows[row + 3]!;
    const r4 = rows[row + 4]!, r5 = rows[row + 5]!, r6 = rows[row + 6]!, r7 = rows[row + 7]!;
    const r8 = rows[row + 8]!, r9 = rows[row + 9]!, r10 = rows[row + 10]!;
    let hash = 0x811c9dc5;
    hash = Math.imul(hash ^ r0, 0x01000193);
    hash = Math.imul(hash ^ r1, 0x01000193);
    hash = Math.imul(hash ^ r2, 0x01000193);
    hash = Math.imul(hash ^ r3, 0x01000193);
    hash = Math.imul(hash ^ r4, 0x01000193);
    hash = Math.imul(hash ^ r5, 0x01000193);
    hash = Math.imul(hash ^ r6, 0x01000193);
    hash = Math.imul(hash ^ r7, 0x01000193);
    hash = Math.imul(hash ^ r8, 0x01000193);
    hash = Math.imul(hash ^ r9, 0x01000193);
    hash = Math.imul(hash ^ r10, 0x01000193);
    for (let slot = hash & mask; ; slot = (slot + 1) & mask) {
      const id = table[slot]!;
      if (id === -1) {
        table[slot] = unique;
        kept[unique] = v;
        remap[v] = unique++;
        break;
      }
      const other = kept[id]! * 11;
      if (
        rows[other] === r0 && rows[other + 1] === r1 && rows[other + 2] === r2 && rows[other + 3] === r3 &&
        rows[other + 4] === r4 && rows[other + 5] === r5 && rows[other + 6] === r6 && rows[other + 7] === r7 &&
        rows[other + 8] === r8 && rows[other + 9] === r9 && rows[other + 10] === r10
      ) {
        remap[v] = id;
        break;
      }
    }
  }
  return unique;
}

function dedupeGeneric(rows: Uint32Array, count: number, stride: number, table: Int32Array, mask: number, kept: Uint32Array, remap: Uint32Array): number {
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
  return unique;
}

/**
 * Shares the vertices of a geometry that are equal bit for bit (every attribute) behind an index. Every triangle
 * corner keeps exactly its values and triangles keep their order, so the mesh draws identically and measures the same
 * bounds; only the duplicate vertices (memory, GPU buffers, vertex shading) go. The input is disposed. A geometry this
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
  const rowsLen = count * stride;
  let rows: Uint32Array;
  if (rowsLen > MAX_SCRATCH_ELEMENTS) {
    rows = new Uint32Array(rowsLen);
  } else {
    if (scratchRows.length < rowsLen) scratchRows = new Uint32Array(rowsLen);
    rows = scratchRows;
  }
  let offset = 0;
  for (const [, attr] of attributes) {
    const a = attr as THREE.BufferAttribute;
    const size = a.itemSize;
    const bits = new Uint32Array(a.array.buffer, a.array.byteOffset, count * size);
    if (size === 3) {
      for (let v = 0, from = 0, to = offset; v < count; v++, from += 3, to += stride) {
        rows[to] = bits[from]!;
        rows[to + 1] = bits[from + 1]!;
        rows[to + 2] = bits[from + 2]!;
      }
    } else if (size === 2) {
      for (let v = 0, from = 0, to = offset; v < count; v++, from += 2, to += stride) {
        rows[to] = bits[from]!;
        rows[to + 1] = bits[from + 1]!;
      }
    } else {
      for (let v = 0, from = 0, to = offset; v < count; v++, to += stride) {
        for (let c = 0; c < size; c++) rows[to + c] = bits[from++]!;
      }
    }
    offset += size;
  }
  // Open addressing over the vertices kept so far, at most half full; an FNV-1a hash of each row.
  let capacity = 1;
  while (capacity < count * 2) capacity <<= 1;
  const mask = capacity - 1;
  let table: Int32Array;
  if (capacity > MAX_SCRATCH_ELEMENTS) {
    table = new Int32Array(capacity);
  } else {
    if (scratchTable.length < capacity) scratchTable = new Int32Array(capacity);
    table = scratchTable;
  }
  table.fill(-1, 0, capacity);
  let kept: Uint32Array;
  let remap: Uint32Array;
  if (count > MAX_SCRATCH_ELEMENTS) {
    kept = new Uint32Array(count);
    remap = new Uint32Array(count);
  } else {
    if (scratchKept.length < count) scratchKept = new Uint32Array(count);
    if (scratchRemap.length < count) scratchRemap = new Uint32Array(count);
    kept = scratchKept;
    remap = scratchRemap;
  }
  const unique =
    stride === 8 ? dedupeStride8(rows, count, table, mask, kept, remap) :
    stride === 11 ? dedupeStride11(rows, count, table, mask, kept, remap) :
    dedupeGeneric(rows, count, stride, table, mask, kept, remap);
  const out = new THREE.BufferGeometry();
  offset = 0;
  for (const [name, attr] of attributes) {
    const a = attr as THREE.BufferAttribute;
    const size = a.itemSize;
    const copy = new Uint32Array(unique * size);
    if (size === 3) {
      for (let i = 0, to = 0; i < unique; i++, to += 3) {
        const from = kept[i]! * stride + offset;
        copy[to] = rows[from]!;
        copy[to + 1] = rows[from + 1]!;
        copy[to + 2] = rows[from + 2]!;
      }
    } else if (size === 2) {
      for (let i = 0, to = 0; i < unique; i++, to += 2) {
        const from = kept[i]! * stride + offset;
        copy[to] = rows[from]!;
        copy[to + 1] = rows[from + 1]!;
      }
    } else {
      for (let i = 0, to = 0; i < unique; i++) {
        const from = kept[i]! * stride + offset;
        for (let c = 0; c < size; c++) copy[to++] = rows[from + c]!;
      }
    }
    out.setAttribute(name, new THREE.BufferAttribute(new Float32Array(copy.buffer), size, a.normalized));
    offset += size;
  }
  const source = g.index?.array;
  const corners = unique > 65535 ? new Uint32Array(source?.length ?? count) : new Uint16Array(source?.length ?? count);
  if (source) for (let i = 0; i < source.length; i++) corners[i] = remap[source[i]!]!;
  else for (let i = 0; i < count; i++) corners[i] = remap[i]!;
  out.setIndex(new THREE.BufferAttribute(corners, 1));
  for (const group of g.groups) out.addGroup(group.start, group.count, group.materialIndex);
  out.setDrawRange(g.drawRange.start, g.drawRange.count);
  g.dispose();
  return out;
}
