import * as THREE from 'three';
import { TessellateModifier } from 'three/examples/jsm/modifiers/TessellateModifier.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Builder, M, Recipe, canvasTexture, clipBelow, deform, flat, glaze, noShadow, noise3 } from '../food-core';

/**
 * Maki roll card: squat, near-black nori rolls with a bumpy cream rice top, an orange filling with a green
 * cucumber wedge, glowing lime eyes, a fanged grin, all served on a yellow conveyor plate.
 * Variant = maki icons on the card (1-3); each icon is one roll on the plate.
 */

type MakiCount = 1 | 2 | 3;

interface RollSpot {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
}

interface MakiLayout {
  readonly scale: number;
  readonly spots: readonly RollSpot[];
}

/** Unit roll, before the layout scale: radius, nori height and filling radius follow the card proportions. */
const ROLL_R = 0.3;
const ROLL_H = 0.33;
const FILL_R = ROLL_R * 0.4;
const NORI_T = 0.014;

const PLATE_R = 0.49;
const PLATE_TOP = 0.022;

/** Every scaled roll stays on the plate's flat floor (radius 0.44) so no roll intersects the rim. */
const LAYOUTS: Readonly<Record<MakiCount, MakiLayout>> = {
  1: { scale: 1.1, spots: [{ x: 0, z: 0, yaw: 0 }] },
  2: { scale: 0.72, spots: [{ x: -0.22, z: 0, yaw: 0.12 }, { x: 0.22, z: 0, yaw: -0.12 }] },
  3: { scale: 0.67, spots: [{ x: 0, z: 0.238, yaw: 0 }, { x: -0.206, z: -0.119, yaw: -0.3 }, { x: 0.206, z: -0.119, yaw: 0.3 }] },
};

const makiCount = (variant: number | undefined): MakiCount => (variant === 3 ? 3 : variant === 2 ? 2 : 1);

const noriTexture = (): THREE.Texture =>
  canvasTexture('tex:maki-roll-nori', 512, 128, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, h, 0, 0);
    g.addColorStop(0, '#151a17');
    g.addColorStop(0.55, '#0b0e0c');
    g.addColorStop(1, '#101411');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    let seed = 17;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 260; i++) {
      ctx.strokeStyle = rand() > 0.5 ? '#26302a' : '#040605';
      ctx.globalAlpha = 0.18 + rand() * 0.3;
      ctx.lineWidth = 0.6 + rand() * 1.4;
      const x = rand() * w;
      const y = rand() * h;
      const len = 12 + rand() * 46;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + len / 2, y + (rand() - 0.5) * 6, x + len, y + (rand() - 0.5) * 4);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });

const mat = {
  nori: () => glaze('maki-roll-nori', '#ffffff', { map: noriTexture(), roughness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.45, sheen: 0.35, sheenColor: '#4a5a50' }),
  plate: () => glaze('maki-roll-plate', '#ffffff', { vertexColors: true, roughness: 0.38, clearcoat: 0.45, clearcoatRoughness: 0.25 }),
  filling: () => glaze('maki-roll-filling', '#ffffff', { vertexColors: true, roughness: 0.45, clearcoat: 0.4, clearcoatRoughness: 0.3 }),
  eye: () => noShadow(flat('maki-roll-eye', '#9fe22a')),
  cheek: () => noShadow(flat('maki-roll-cheek', '#2e2960')),
  tongue: () => noShadow(flat('maki-roll-tongue', '#e5161d')),
} as const;

/** Lathe whose seam faces away from the viewer (-z), so texture and normal seams stay hidden. */
const backSeamLathe = (profile: readonly (readonly [number, number])[], segments: number): THREE.LatheGeometry =>
  new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments, Math.PI, Math.PI * 2);

/** Resample a polyline so the lathe has enough rings for noise displacement. */
function subdivide(points: readonly (readonly [number, number])[], steps: number): [number, number][] {
  const out: [number, number][] = [];
  points.forEach(([r, y], i) => {
    const next = points[i + 1];
    if (!next) {
      out.push([r, y]);
      return;
    }
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push([r + (next[0] - r) * t, y + (next[1] - y) * t]);
    }
  });
  return out;
}

function noriWrap(segments: number): THREE.BufferGeometry {
  const r = ROLL_R, h = ROLL_H;
  return backSeamLathe([
    [0, 0], [r - 0.016, 0], [r - 0.004, 0.004], [r, 0.018], [r, h * 0.5], [r, h - 0.012], [r - 0.002, h - 0.003],
    [r - NORI_T * 0.5, h], [r - NORI_T + 0.002, h - 0.003], [r - NORI_T, h - 0.05],
  ], segments);
}

/**
 * Rice top from the nori lip to the filling, with clumpy lumps; seeded per roll so neighbours differ.
 * The steep inner crater stays below the grain normal threshold, so grains keep clear of the filling.
 */
function riceTop(segments: number, ringSteps: number, seed: number): THREE.BufferGeometry {
  const r = ROLL_R, h = ROLL_H;
  const profile = subdivide([
    [r - NORI_T + 0.001, h - 0.016], [r - 0.008, h + 0.004], [r - 0.011, h + 0.017], [r - 0.024, h + 0.026],
    [r * 0.78, h + 0.031], [r * 0.62, h + 0.031], [FILL_R + 0.036, h + 0.029], [FILL_R + 0.012, h + 0.009],
    [FILL_R + 0.002, h + 0.004], [FILL_R - 0.002, h - 0.014],
  ], ringSteps);
  const ox = seed * 3.7, oz = seed * 5.3;
  return deform(backSeamLathe(profile, segments), (v) => {
    const radius = Math.hypot(v.x, v.z);
    if (radius < 1e-6) return;
    const clump = noise3(v.x * 26 + ox, v.y * 26, v.z * 26 + oz) - 0.5;
    const grain = noise3(v.x * 70 + oz, v.y * 70, v.z * 70 + ox) - 0.5;
    const n = clump * 0.8 + grain * 0.35;
    if (v.y > h) v.y += 0.014 * n;
    const pushed = Math.min(r - 0.004, Math.max(FILL_R - 0.002, radius + 0.008 * n));
    v.x *= pushed / radius;
    v.z *= pushed / radius;
  });
}

const merge = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('maki-roll: pieces with mismatched attributes cannot merge');
  return merged;
};

/** Constant vertex colour, so several pieces can share one vertex-coloured material and merge into one draw. */
function tint(geometry: THREE.BufferGeometry, hex: THREE.ColorRepresentation): THREE.BufferGeometry {
  const color = new THREE.Color(hex);
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** Pie-slice filling piece; shape angle pi/2 maps to the back of the roll after rotateX. Staggered tops avoid coplanar faces. */
function fillingPiece(start: number, end: number, top: number, hex: string): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.absarc(0, 0, FILL_R, start, end, false);
  shape.lineTo(0, 0);
  const depth = top - (ROLL_H - 0.06);
  const piece = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: Math.max(4, Math.round((end - start) * 4)) })
    .rotateX(-Math.PI / 2)
    .translate(0, ROLL_H - 0.06, 0);
  return tint(piece, hex);
}

/** Card filling: a dark orange and a light orange piece with a lime cucumber wedge at the back. */
const filling = (): THREE.BufferGeometry => {
  const back = Math.PI / 2, wedge = 0.7;
  return merge([
    fillingPiece(back + wedge, back + 3.3, ROLL_H + 0.006, '#f2761c'),
    fillingPiece(back + 3.3, back + Math.PI * 2 - wedge, ROLL_H + 0.009, '#f9a43a'),
    fillingPiece(back - wedge, back + wedge, ROLL_H + 0.013, '#a3c43c'),
  ]);
};

/**
 * Bend a flat XY decal onto the roll's nori at arc position `x`, height `y`, `lift` off the surface.
 * Tessellating first keeps wide flat chords from sinking behind the layer beneath (an untessellated mouth sags 4 mm).
 */
function onNori(geometry: THREE.BufferGeometry, x: number, y: number, lift: number): THREE.BufferGeometry {
  const fine = new TessellateModifier(0.02, 4).modify(geometry);
  geometry.dispose();
  return deform(fine, (v) => {
    const angle = (v.x + x) / ROLL_R;
    const radius = ROLL_R + lift + v.z;
    v.set(Math.sin(angle) * radius, v.y + y, Math.cos(angle) * radius);
  });
}

interface FacePart {
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.Material;
}

const MOUTH_W = 0.104;
const MOUTH_H = 0.058;

/** The card face: lime eyes with white cores, dim indigo cheeks, and an open grin with two fangs and a red tongue. */
function faceParts(): FacePart[] {
  const eyeY = ROLL_H * 0.66, eyeX = ROLL_R * 0.43;
  const mouthTop = ROLL_H * 0.57;
  const disc = (rx: number, ry: number): THREE.BufferGeometry => new THREE.CircleGeometry(1, 16).scale(rx, ry, 1);
  const eyes = merge([onNori(disc(0.022, 0.022), -eyeX, eyeY, 0.0015), onNori(disc(0.022, 0.022), eyeX, eyeY, 0.0015)]);
  const cores = merge([onNori(disc(0.0115, 0.0115), -eyeX, eyeY + 0.002, 0.003), onNori(disc(0.0115, 0.0115), eyeX, eyeY + 0.002, 0.003)]);
  const cheekX = ROLL_R * 0.69, cheekY = ROLL_H * 0.61;
  const cheeks = merge([onNori(disc(0.013, 0.009), -cheekX, cheekY, 0.0015), onNori(disc(0.013, 0.009), cheekX, cheekY, 0.0015)]);

  const w = MOUTH_W / 2, hgt = MOUTH_H;
  const cavity = new THREE.Shape();
  cavity.moveTo(-w, 0.004);
  cavity.quadraticCurveTo(0, -0.004, w, 0.004);
  cavity.bezierCurveTo(w, -hgt * 0.6, w * 0.5, -hgt, 0, -hgt);
  cavity.bezierCurveTo(-w * 0.5, -hgt, -w, -hgt * 0.6, -w, 0.004);

  const teeth = new THREE.Shape();
  teeth.moveTo(-w * 0.9, 0.0015);
  teeth.quadraticCurveTo(0, -0.005, w * 0.9, 0.0015);
  teeth.lineTo(w * 0.86, -hgt * 0.2);
  teeth.lineTo(w * 0.6, -hgt * 0.5);
  teeth.lineTo(w * 0.42, -hgt * 0.27);
  teeth.quadraticCurveTo(0, -hgt * 0.33, -w * 0.42, -hgt * 0.27);
  teeth.lineTo(-w * 0.6, -hgt * 0.5);
  teeth.lineTo(-w * 0.86, -hgt * 0.2);
  teeth.closePath();

  const bottom = clipBelow(cavity.getPoints(24), -hgt * 0.56).map((p) => p.clone().sub(new THREE.Vector2(0, -hgt)).multiplyScalar(0.88).add(new THREE.Vector2(0, -hgt * 0.96)));
  const tongue = new THREE.Shape(bottom);

  return [
    { geometry: eyes, material: mat.eye() },
    { geometry: cores, material: M.sclera() },
    { geometry: cheeks, material: mat.cheek() },
    { geometry: onNori(new THREE.ShapeGeometry(cavity, 16), 0, mouthTop, 0.0015), material: M.mouth() },
    { geometry: onNori(new THREE.ShapeGeometry(teeth, 12), 0, mouthTop, 0.003), material: M.sclera() },
    { geometry: onNori(new THREE.ShapeGeometry(tongue), 0, mouthTop, 0.003), material: mat.tongue() },
  ];
}

/** Yellow conveyor plate from the card: low foot, wide flat floor, a bright rolled rim. */
function plate(b: Builder, segments: number): void {
  const rings: [number, number, string][] = [
    [0, 0.008, '#b86a00'], [0.27, 0.008, '#b86a00'], [0.285, 0, '#a85f00'], [0.315, 0, '#a85f00'], [0.33, 0.01, '#c47300'],
    [0.45, 0.021, '#d88400'], [0.48, 0.03, '#ec9500'], [PLATE_R + 0.002, 0.04, '#ffb81a'], [PLATE_R, 0.047, '#ffc834'],
    [0.478, 0.05, '#ffc22a'], [0.462, 0.046, '#fbab0c'], [0.448, 0.03, '#ef9500'], [0.44, PLATE_TOP + 0.002, '#ee9300'],
    [0.38, PLATE_TOP, '#f09600'], [0, PLATE_TOP, '#f29a02'],
  ];
  const geometry = backSeamLathe(rings.map(([r, y]) => [r, y]), segments);
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  const palette = rings.map(([, , hex]) => new THREE.Color(hex));
  for (let i = 0; i < count; i++) palette[i % palette.length]?.toArray(colors, i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  b.add(geometry, mat.plate());
}

export const makiRoll: Recipe = (b, variant) => {
  const count = makiCount(variant);
  const layout = LAYOUTS[count];
  const high = b.detail === 'high';
  const segments = high ? 72 : 32;
  if (!b.bare) plate(b, segments);

  const nori = noriWrap(segments);
  const center = filling();
  const face = faceParts();
  const riceParts = layout.spots.map((spot, i) => {
    const roll = b.group([spot.x, PLATE_TOP, spot.z], [0, spot.yaw, 0], layout.scale);
    b.add(nori, mat.nori(), [0, 0, 0], [0, 0, 0], [1, 1, 1], roll);
    b.add(center, mat.filling(), [0, 0, 0], [0, 0, 0], [1, 1, 1], roll);
    for (const part of face) b.add(part.geometry, part.material, [0, 0, 0], [0, 0, 0], [1, 1, 1], roll);
    roll.updateMatrix();
    return riceTop(high ? 80 : 32, high ? 3 : 1, i + 1).applyMatrix4(roll.matrix);
  });
  // One rice body and one grain instance set for the whole plate keeps grains to a single draw call.
  b.rice(`maki-roll-rice-${count}`, merge(riceParts), 1500, [0, 0, 0], [0, 0, 0], b.root, 0.75);
};
