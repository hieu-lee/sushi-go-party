import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { TessellateModifier } from 'three/examples/jsm/modifiers/TessellateModifier.js';
import { M, canvasTexture, deform, glaze, noShadow, noise3, paint, roundedPolygon, std } from '../food-core';
import type { Builder, FoodDetail, Recipe, V3 } from '../food-core';

/*
 * Temaki from the card: a chunky black nori cone standing in a small wooden table. The cone rises to a pointed
 * flap behind a heap of rice topped with tuna, salmon, cucumber batons and a lime leaf. Its face is a winking
 * pair of dark red eyes, violet cheek dots and a wide open mouth with white teeth and an orange tongue.
 * Base at y = 0, facing +z.
 */

/** Legs are tall enough that the cone tip stays visible under the tabletop from the 20-35 degree seated views. */
const STAND = { width: 0.84, depth: 0.5, corner: 0.07, bevel: 0.014, bottom: 0.25, top: 0.325, legX: 0.27, legZ: 0.15 } as const;

/** Every height above the table is measured from the tabletop the cone sits in. */
const SEAT = STAND.top;

const LIP = { front: SEAT + 0.265, back: SEAT + 0.36, flap: 0.19, flapFrom: 0.36 } as const;

/** The cone tip pokes out under the tabletop but stays clear of the floor, as on the card. */
const TIP_Y = 0.03;

const NORI_THICKNESS = 0.008;

/** The inner wall starts below the rice, so its open lower edge is never visible. */
const INNER_FROM = SEAT + 0.19;

/** Forward tilt of the rice heap, following the cut from the low front lip to the high back. */
const RICE_TILT = 0.2;

/** Mesh resolution per detail level. Low detail serves far-away opponent plates. */
interface Quality {
  readonly shell: { readonly segments: number; readonly rows: number; readonly innerRows: number };
  readonly rice: readonly [widthSegments: number, heightSegments: number];
  readonly fish: readonly [widthSegments: number, heightSegments: number];
  readonly roundSegments: number;
  readonly curveSegments: number;
  readonly bevelSegments: number;
}

const QUALITY: Readonly<Record<FoodDetail, Quality>> = {
  high: { shell: { segments: 72, rows: 40, innerRows: 12 }, rice: [44, 22], fish: [30, 18], roundSegments: 2, curveSegments: 12, bevelSegments: 3 },
  low: { shell: { segments: 40, rows: 22, innerRows: 6 }, rice: [28, 14], fish: [18, 12], roundSegments: 1, curveSegments: 6, bevelSegments: 2 },
};

/** Cone radius by height: a pointed tip under the table, flaring inside the tabletop into a near-cylindrical body. */
const BODY_KNOTS: readonly (readonly [y: number, r: number])[] = [
  [TIP_Y, 0], [0.06, 0.022], [0.1, 0.045], [0.15, 0.066], [0.2, 0.083], [STAND.bottom, 0.098], [SEAT - 0.055, 0.14], [SEAT - 0.025, 0.2],
  [SEAT, 0.229], [SEAT + 0.03, 0.241], [SEAT + 0.09, 0.247], [SEAT + 0.16, 0.246], [SEAT + 0.24, 0.241], [SEAT + 0.32, 0.232],
  [SEAT + 0.4, 0.215], [SEAT + 0.48, 0.185], [SEAT + 0.56, 0.14],
];

interface Profile {
  radius(y: number): number;
  slope(y: number): number;
}

/** Fritsch-Carlson monotone cubic through (y, r) knots, so the silhouette never overshoots between knots. */
function monotoneProfile(knots: readonly (readonly [number, number])[]): Profile {
  const n = knots.length;
  const ys = knots.map(([y]) => y);
  const rs = knots.map(([, r]) => r);
  const secant = ys.slice(0, -1).map((y, i) => (rs[i + 1] - rs[i]) / (ys[i + 1] - y));
  const m = ys.map((_, i) => {
    if (i === 0) return secant[0];
    if (i === n - 1) return secant[n - 2];
    return secant[i - 1] * secant[i] <= 0 ? 0 : (secant[i - 1] + secant[i]) / 2;
  });
  for (let i = 0; i < n - 1; i++) {
    if (secant[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / secant[i];
    const b = m[i + 1] / secant[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * secant[i];
      m[i + 1] = t * b * secant[i];
    }
  }
  const locate = (y: number): { i: number; h: number; t: number } => {
    let i = 0;
    while (i < n - 2 && y > ys[i + 1]) i++;
    const h = ys[i + 1] - ys[i];
    return { i, h, t: THREE.MathUtils.clamp((y - ys[i]) / h, 0, 1) };
  };
  return {
    radius(y) {
      const { i, h, t } = locate(y);
      const t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * rs[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * rs[i + 1] + (t3 - t2) * h * m[i + 1];
    },
    slope(y) {
      const { i, h, t } = locate(y);
      const t2 = t * t;
      return ((6 * t2 - 6 * t) * rs[i] + (3 * t2 - 4 * t + 1) * h * m[i] + (6 * t - 6 * t2) * rs[i + 1] + (3 * t2 - 2 * t) * h * m[i + 1]) / h;
    },
  };
}

const body = monotoneProfile(BODY_KNOTS);

/** Height of the nori edge around the cone: low at the front lip, rising to a pointed flap at the back. theta 0 = front. */
function lipHeight(theta: number): number {
  const a = Math.abs(theta) / Math.PI;
  const cut = LIP.front + ((LIP.back - LIP.front) * (1 - Math.cos(Math.PI * a))) / 2;
  return cut + (a > LIP.flapFrom ? LIP.flap * ((a - LIP.flapFrom) / (1 - LIP.flapFrom)) ** 1.5 : 0);
}

const bodyNormal = (theta: number, y: number, out: THREE.Vector3): THREE.Vector3 =>
  out.set(Math.sin(theta), -body.slope(y), Math.cos(theta)).normalize();

/** Closed nori sheet: outer cone, the visible inner wall above the rice, and the cut rim joining them. Seam at the back. */
function noriShell({ segments, rows, innerRows }: Quality['shell']): THREE.BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const ring = segments + 1;
  const n = new THREE.Vector3();
  const thetaAt = (j: number): number => -Math.PI + (2 * Math.PI * j) / segments;
  const surface = (from: number, rowCount: number, inset: number, outward: boolean): void => {
    const base = position.length / 3;
    for (let i = 0; i <= rowCount; i++) {
      for (let j = 0; j <= segments; j++) {
        const theta = thetaAt(j);
        const y = from + (lipHeight(theta) - from) * (i / rowCount);
        const r = Math.max(0, body.radius(y) - inset);
        bodyNormal(theta, y, n);
        if (!outward) n.negate();
        position.push(r * Math.sin(theta), y, r * Math.cos(theta));
        normal.push(n.x, n.y, n.z);
        uv.push((3 * j) / segments, y * 2.4);
      }
    }
    for (let i = 0; i < rowCount; i++) {
      for (let j = 0; j < segments; j++) {
        const a = base + i * ring + j, b = a + 1, c = a + ring, d = c + 1;
        if (outward) index.push(a, b, c, b, d, c);
        else index.push(a, c, b, b, c, d);
      }
    }
  };
  surface(TIP_Y, rows, 0, true);
  surface(INNER_FROM, innerRows, NORI_THICKNESS, false);
  const rim = position.length / 3;
  for (let j = 0; j <= segments; j++) {
    const theta = thetaAt(j);
    const y = lipHeight(theta);
    const r = body.radius(y);
    n.set(0.35 * Math.sin(theta), 1, 0.35 * Math.cos(theta)).normalize();
    for (const radius of [r, r - NORI_THICKNESS]) {
      position.push(radius * Math.sin(theta), y, radius * Math.cos(theta));
      normal.push(n.x, n.y, n.z);
      uv.push((3 * j) / segments, y * 2.4);
    }
  }
  for (let j = 0; j < segments; j++) {
    const o0 = rim + 2 * j, i0 = o0 + 1, o1 = o0 + 2, i1 = o0 + 3;
    index.push(o0, o1, i0, o1, i1, i0);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

/** Deterministic texture noise (mulberry32), so the cached canvases are identical on every load. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Near-black nori with faint fibres; every mark is drawn with wrap-around copies so the sheet tiles without a seam. */
const noriTexture = (): THREE.Texture =>
  canvasTexture('tex:temaki-nori', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#0d100d';
    ctx.fillRect(0, 0, w, h);
    const r = seeded(71);
    const wrapped = (draw: (dx: number, dy: number) => void): void => {
      for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) draw(dx, dy);
    };
    for (let i = 0; i < 46; i++) {
      const y = r() * h, phase = r() * Math.PI * 2, wobble = r() * Math.PI * 2;
      ctx.strokeStyle = r() > 0.4 ? '#223020' : '#050705';
      ctx.globalAlpha = 0.25 + r() * 0.3;
      ctx.lineWidth = 0.8 + r() * 1.4;
      wrapped((dx, dy) => {
        ctx.beginPath();
        for (let x = 0; x <= w; x += 8) {
          const yy = y + dy + 2 * Math.sin((2 * Math.PI * x) / w + phase) + 1.2 * Math.sin((6 * Math.PI * x) / w + wobble);
          if (x === 0) ctx.moveTo(x + dx, yy);
          else ctx.lineTo(x + dx, yy);
        }
        ctx.stroke();
      });
    }
    for (let i = 0; i < 700; i++) {
      const x = r() * w, y = r() * h, s = 0.6 + r() * 2.2, rot = r() * Math.PI;
      ctx.fillStyle = r() < 0.4 ? '#1c261b' : r() < 0.5 ? '#040504' : '#273526';
      ctx.globalAlpha = 0.3 + r() * 0.45;
      wrapped((dx, dy) => {
        ctx.beginPath();
        ctx.ellipse(x + dx, y + dy, s, s * 0.6, rot, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    ctx.globalAlpha = 1;
  });

/**
 * Warm orange boards running left to right like the card's table. One UV unit is one world unit; board seams sit
 * every 1/8 unit and grain lines are periodic in u, so the tiled top has no visible wrap seam.
 */
const standTexture = (): THREE.Texture =>
  canvasTexture('tex:temaki-stand', 256, 256, (ctx, w, h) => {
    const boards = 8;
    const bh = h / boards;
    const tones = ['#c9681f', '#bf5f1d', '#d07226', '#c4651d'];
    const r = seeded(29);
    for (let i = 0; i < boards; i++) {
      ctx.fillStyle = tones[i % tones.length];
      ctx.fillRect(0, i * bh, w, bh);
      for (let k = 0; k < 9; k++) {
        const y = i * bh + 4 + r() * (bh - 8), amp = 0.6 + r() * 1.6, freq = 1 + Math.floor(r() * 3), phase = r() * Math.PI * 2;
        ctx.strokeStyle = r() > 0.5 ? '#e8924a' : '#933f10';
        ctx.globalAlpha = 0.16 + r() * 0.28;
        ctx.lineWidth = 0.7 + r() * 1.5;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 8) {
          const yy = y + amp * Math.sin((2 * Math.PI * freq * x) / w + phase);
          if (x === 0) ctx.moveTo(x, yy);
          else ctx.lineTo(x, yy);
        }
        ctx.stroke();
      }
      if (i % 3 === 1) {
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = '#8a3a0e';
        ctx.beginPath();
        ctx.ellipse(40 + r() * 170, i * bh + bh / 2, 3.2, 1.8, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    for (let i = 0; i < boards; i++) {
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = '#6a2a08';
      ctx.fillRect(0, i * bh, w, 1.6);
      ctx.globalAlpha = 0.4;
      ctx.fillStyle = '#eea05a';
      ctx.fillRect(0, i * bh + 1.6, w, 1.2);
    }
    ctx.globalAlpha = 1;
  });

const mat = {
  nori: () => std('temaki-nori', '#ffffff', 0.42, { map: noriTexture() }),
  salmon: () => {
    const base = M.salmon();
    return glaze('temaki-salmon', '#ffb866', { map: base.map, roughness: 0.36, clearcoat: 0.7, clearcoatRoughness: 0.25, sheen: 0.35, sheenColor: '#ffc08a' });
  },
  leaf: () => std('temaki-leaf', '#ffffff', 0.48, { vertexColors: true, side: THREE.DoubleSide }),
  cucumber: () => std('temaki-cucumber', '#ffffff', 0.45, { vertexColors: true }),
  stand: () => std('temaki-stand', '#ffffff', 0.55, { map: standTexture() }),
  face: () => noShadow(std('temaki-face', '#ffffff', 0.36, { vertexColors: true })),
};

const PALETTE = {
  eye: '#a8241a', cheek: '#5d4fc4', lip: '#c7290c', teeth: '#fff8ee', tongue: '#fc6a12',
  leafVein: '#a9ec3c', leafEdge: '#58b40c', cucumberFlesh: '#d9ef6c', cucumberSide: '#8ccb2c', cucumberSkin: '#3f8a22',
} as const;

const tint = (geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry => {
  const c = new THREE.Color(color);
  return paint(geometry, () => c);
};

/**
 * Bend a flat decal drawn in face units (x across, y up, origin at the anchor) onto the cone surface, so face
 * details hug the body instead of floating on a tangent plane. `lift` raises the decal along the surface normal.
 */
function wrapOnBody(geometry: THREE.BufferGeometry, anchor: { theta: number; y: number }, lift: (x: number, y: number) => number): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  const normals = new Float32Array(pos.count * 3);
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i), ly = pos.getY(i);
    const y = anchor.y + ly;
    const r = body.radius(y);
    const theta = anchor.theta + lx / r;
    bodyNormal(theta, y, n);
    const k = lift(lx, ly);
    pos.setXYZ(i, r * Math.sin(theta) + n.x * k, y + n.y * k, r * Math.cos(theta) + n.z * k);
    normals.set([n.x, n.y, n.z], i * 3);
  }
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return geometry;
}

const shapeFrom = (points: readonly (readonly [number, number])[]): THREE.Shape =>
  new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));

const ellipsePoints = (rx: number, ry: number, from: number, to: number, steps: number): [number, number][] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / steps;
    return [rx * Math.cos(a), -ry * Math.sin(a)];
  });

/** Splits decal triangles finely enough that their interiors follow the cone instead of cutting under it as chords. */
const DECAL_TESSELLATOR = new TessellateModifier(0.016, 6);

/** Card face: open left eye, "<" winking right eye, violet cheek dots and a D-shaped open mouth. */
function temakiFace(b: Builder): void {
  const eyeY = SEAT + 0.175;
  const eyeTheta = 0.45;
  const flat = (): number => 0.0016;
  const parts: THREE.BufferGeometry[] = [];
  const decal = (shape: THREE.Shape, at: { theta: number; y: number }, color: string, lift: (x: number, y: number) => number = flat): void => {
    const outline = new THREE.ShapeGeometry(shape, 12);
    parts.push(wrapOnBody(tint(DECAL_TESSELLATOR.modify(outline), color), at, lift));
    outline.dispose();
  };

  const eye = new THREE.Shape();
  const eyeRx = 0.017, eyeRy = 0.022;
  eye.absellipse(0, 0, eyeRx, eyeRy, 0, Math.PI * 2, false, 0);
  decal(eye, { theta: -eyeTheta, y: eyeY }, PALETTE.eye, (x, y) => 0.0016 + 0.004 * Math.max(0, 1 - (x / eyeRx) ** 2 - (y / eyeRy) ** 2));

  const arm = 0.0095, reach = 0.016, spread = 0.02;
  decal(
    shapeFrom([[reach, spread], [-reach - arm * 0.5, 0], [reach, -spread], [reach, -spread + arm], [-reach + arm * 0.9, 0], [reach, spread - arm]]),
    { theta: eyeTheta, y: eyeY },
    PALETTE.eye,
    () => 0.0026,
  );

  if (b.detail === 'high') {
    for (const side of [-1, 1]) {
      const cheek = new THREE.Shape();
      cheek.absellipse(0, 0, 0.0095, 0.0075, 0, Math.PI * 2, false, 0);
      decal(cheek, { theta: side * 0.67, y: eyeY - 0.008 }, PALETTE.cheek);
    }
  }

  const mouthAt = { theta: 0, y: SEAT + 0.125 };
  const halfW = 0.066, depth = 0.074;
  decal(shapeFrom(ellipsePoints(halfW, depth, 0, Math.PI, 28)), mouthAt, PALETTE.lip);
  const teethDrop = 0.021;
  const teethArc = Math.asin(teethDrop / depth);
  const teeth = ellipsePoints(halfW * 0.95, depth, 0, teethArc, 6).map(([x, y]): [number, number] => [x, y - 0.002]);
  decal(shapeFrom([...teeth, ...teeth.map(([x, y]): [number, number] => [-x, y]).reverse()]), mouthAt, PALETTE.teeth, () => 0.0028);
  const tongueTop = 0.04, bump = 0.012, ti = 0.88;
  const tongueArc = Math.asin(tongueTop / (depth * ti));
  const tongueBottom = ellipsePoints(halfW * ti, depth * ti, tongueArc, Math.PI - tongueArc, 22);
  const tongueHalfW = halfW * ti * Math.cos(tongueArc);
  const tongueCap = Array.from({ length: 9 }, (_, i): [number, number] => {
    const s = (i + 1) / 10;
    return [tongueHalfW * (2 * s - 1), -tongueTop + bump * 4 * s * (1 - s)];
  });
  decal(shapeFrom([...tongueBottom, ...tongueCap]), mouthAt, PALETTE.tongue, () => 0.0028);

  for (const part of parts) b.add(part, mat.face());
}

/** Heaped rice filling the opening, tilted with the cut and spilling a little over the front lip. */
function riceMound([widthSegments, heightSegments]: Quality['rice']): THREE.BufferGeometry {
  return deform(new THREE.SphereGeometry(1, widthSegments, heightSegments), (v) => {
    const lump = noise3(v.x * 4.2 + 1.3, v.y * 4.2, v.z * 4.2 + 0.7) - 0.5;
    const spill = Math.max(0, v.z) ** 3 * THREE.MathUtils.smoothstep(v.y, -0.55, 0.15);
    // Inset at the sides and back, where grains lying flat near the edge would otherwise poke through the nori wall.
    const front = THREE.MathUtils.smoothstep(v.z, -0.2, 0.7);
    const radial = 0.188 + 0.027 * front + 0.035 * spill + 0.008 * lump;
    const y = Math.max(v.y, -0.7);
    v.set(v.x * radial, y * (y > 0 ? 0.06 : 0.07) + (y > 0 ? 0.012 * lump : 0), v.z * radial);
  });
}

/** Soft, slightly lumpy fish block. The sphere's poles sit on the left and right, so the fat stripes wrap around it. */
function fishChunk(size: V3, seed: number, [widthSegments, heightSegments]: Quality['fish']): THREE.BufferGeometry {
  const [w, h, d] = size;
  return deform(new THREE.SphereGeometry(1, widthSegments, heightSegments).rotateZ(Math.PI / 2), (v) => {
    const box = (c: number): number => Math.sign(c) * Math.abs(c) ** 0.6;
    const lump = noise3(v.x * 3 + seed, v.y * 3, v.z * 3 - seed) - 0.5;
    const y = box(v.y);
    v.set(box(v.x) * (w / 2) * (1 + 0.08 * lump), (y < 0 ? y * 0.8 : y) * (h / 2), box(v.z) * (d / 2) * (1 + 0.08 * lump));
  });
}

/** Serrated, ruffled lettuce leaf along +x with a pale midrib, facing +z before placement. */
function leafGeometry(length: number, width: number, ruffle: number): THREE.BufferGeometry {
  const along = 26, across = 6;
  const g = new THREE.PlaneGeometry(1, 1, along, across).translate(0.5, 0, 0);
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getX(i);
    const s = pos.getY(i) * 2;
    const teeth = 1 + 0.16 * Math.abs(Math.sin(t * Math.PI * 7.5));
    const half = (width / 2) * Math.sin(Math.PI * Math.min(1, t ** 0.75 * 1.02)) * teeth;
    const x = t * length;
    const y = s * Math.max(half, 0.004);
    const z = ruffle * Math.sin(t * 31 + s * 2) * s * s + 0.045 * s * s * t - 0.03 * t * t;
    pos.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  const vein = new THREE.Color(PALETTE.leafVein), edge = new THREE.Color(PALETTE.leafEdge), c = new THREE.Color();
  return paint(g, (v) => c.copy(vein).lerp(edge, Math.min(1, Math.abs(v.y) / (width * 0.3))));
}

/** Cucumber baton: pale flesh on the cut end, green sides and a dark skin face toward +z. */
function cucumberBaton(roundSegments: number): THREE.BufferGeometry {
  const w = 0.034, h = 0.11;
  const flesh = new THREE.Color(PALETTE.cucumberFlesh), side = new THREE.Color(PALETTE.cucumberSide), skin = new THREE.Color(PALETTE.cucumberSkin);
  return paint(new RoundedBoxGeometry(w, h, w, roundSegments, 0.006), (v) => (Math.abs(v.y) > h / 2 - 0.0035 ? flesh : v.z > w / 2 - 0.002 ? skin : side));
}

/** Rounded tabletop with a hole sized to the cone where it leaves the underside. */
function standTop({ curveSegments, bevelSegments }: Quality): THREE.BufferGeometry {
  const { width, depth, corner, bevel, bottom, top } = STAND;
  const hw = width / 2 - bevel, hd = depth / 2 - bevel;
  const shape = roundedPolygon([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]], corner);
  const hole = new THREE.Path();
  hole.absarc(0, 0, body.radius(bottom) + 0.003, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const wallUV: THREE.UVGenerator = {
    generateTopUV: (_g, v, a, b, c) => [a, b, c].map((i) => new THREE.Vector2(v[i * 3], v[i * 3 + 1])),
    generateSideWallUV: (_g, v, a, b, c, d) => {
      const alongX = Math.abs(v[a * 3] - v[b * 3]) >= Math.abs(v[a * 3 + 1] - v[b * 3 + 1]);
      return [a, b, c, d].map((i) => new THREE.Vector2(v[i * 3 + (alongX ? 0 : 1)], 0.03 + 0.55 * (v[i * 3 + 2] + bevel)));
    },
  };
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: top - bottom - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments, curveSegments, UVGenerator: wallUV,
  });
  return g.rotateX(-Math.PI / 2).translate(0, bottom + bevel, 0);
}

/** Chunky leg whose grain runs down its length and stays inside one board of the shared wood texture. */
function standLeg(roundSegments: number): THREE.BufferGeometry {
  // Runs 0.04 into the tabletop so the rounded top edge is hidden inside the slab.
  const height = STAND.bottom + 0.04;
  const g = new RoundedBoxGeometry(0.085, height, 0.075, roundSegments, 0.022).translate(0, height / 2, 0);
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.62 + uv.getY(i) * 0.3, 0.03 + uv.getX(i) * 0.07);
  return g;
}

export const temaki: Recipe = (b) => {
  const q = QUALITY[b.detail];
  b.add(noriShell(q.shell), mat.nori());

  b.rice('temaki-rice', riceMound(q.rice), 1800, [0, SEAT + 0.314, -0.004], [RICE_TILT, 0, 0], b.root, 0.1);

  b.add(fishChunk([0.15, 0.085, 0.125], 2, q.fish), M.tuna(), [-0.078, SEAT + 0.372, 0.05], [RICE_TILT + 0.05, 0.38, 0.1]);
  b.add(fishChunk([0.16, 0.09, 0.13], 5, q.fish), mat.salmon(), [0.048, SEAT + 0.38, 0.032], [RICE_TILT, -0.32, -0.26]);

  const baton = cucumberBaton(q.roundSegments);
  const batons: readonly (readonly [V3, V3])[] = [
    [[-0.07, SEAT + 0.42, -0.085], [-0.18, 0.25, 0.12]],
    [[-0.022, SEAT + 0.434, -0.11], [-0.1, -0.15, 0.02]],
    [[0.026, SEAT + 0.426, -0.09], [-0.16, 0.4, -0.12]],
  ];
  for (const [at, rot] of batons) b.add(baton, mat.cucumber(), at, rot);

  b.add(leafGeometry(0.19, 0.12, 0.012), mat.leaf(), [0.1, SEAT + 0.365, 0.01], [-0.5, -0.15, 0.32]);

  temakiFace(b);

  b.add(standTop(q), mat.stand());
  const leg = standLeg(q.roundSegments);
  for (const x of [-STAND.legX, STAND.legX]) for (const z of [-STAND.legZ, STAND.legZ]) b.add(leg, mat.stand(), [x, 0, z]);
};
